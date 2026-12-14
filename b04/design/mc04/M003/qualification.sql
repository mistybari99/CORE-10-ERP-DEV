-- MC06 E / R2. Private contract candidate only. The OPS producer, 073 holds
-- and public function signatures are unchanged. There is no client grant.
BEGIN;
CREATE FUNCTION pur._qualification_intent(q jsonb, applying boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE keys text[] := ARRAY['supplier_id','scope_id','qualification','valid_to','evidence_id'];
        uu constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
        deadline timestamptz;
BEGIN
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR applying IS NULL THEN
        RAISE EXCEPTION 'qualification_wire_invalid' USING ERRCODE='23514';
    END IF;
    IF applying THEN keys:=array_append(keys,'review_id'); END IF;
    IF NOT coalesce(q ?& keys AND q-keys='{}'
        AND NOT EXISTS (SELECT FROM jsonb_each(q) WHERE jsonb_typeof(value)<>'string')
        AND (q->>'supplier_id') COLLATE "C" ~ uu AND (q->>'scope_id') COLLATE "C" ~ uu
        AND (q->>'evidence_id') COLLATE "C" ~ uu AND (NOT applying OR (q->>'review_id') COLLATE "C" ~ uu)
        AND (q->>'qualification') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
        AND (q->>'valid_to') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-5][0-9])$',false) THEN
        RAISE EXCEPTION 'qualification_wire_invalid' USING ERRCODE='23514';
    END IF;
    BEGIN
        deadline := (q->>'valid_to')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_time_zone_displacement_value THEN
        RAISE EXCEPTION 'qualification_wire_invalid' USING ERRCODE='23514';
    END;
    RETURN q-'review_id';
END $$;
REVOKE ALL ON FUNCTION pur._qualification_intent(jsonb,boolean) FROM PUBLIC;

-- A consumer-side binding only. All references must exist in their owning
-- domains. In particular, no evidence UUID can substitute for a C299 subject.
CREATE TABLE pur.qualification_source (
    tenant_id uuid NOT NULL, evidence_id uuid NOT NULL, scope_id uuid NOT NULL, supplier_id uuid NOT NULL,
    role_id uuid NOT NULL, role_version bigint NOT NULL CHECK (role_version>0), role_receipt_id uuid NOT NULL,
    issuer_id uuid NOT NULL REFERENCES iam.principal(id), source_receipt_id uuid NOT NULL,
    definition_id uuid NOT NULL, source_version bigint NOT NULL CHECK (source_version>0),
    content_hash text NOT NULL, intent_hash char(64) NOT NULL CHECK (intent_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    request_id uuid NOT NULL, actual_at timestamptz NOT NULL, valid_to timestamptz NOT NULL,
    CHECK (isfinite(actual_at) AND isfinite(valid_to) AND actual_at<valid_to),
    PRIMARY KEY(tenant_id,evidence_id), UNIQUE(tenant_id,request_id), UNIQUE(tenant_id,source_receipt_id),
    FOREIGN KEY(tenant_id,supplier_id) REFERENCES mdm.party(tenant_id,id),
    FOREIGN KEY(tenant_id,role_id) REFERENCES mdm.party_role(tenant_id,id),
    FOREIGN KEY(tenant_id,role_receipt_id) REFERENCES ops.command_receipt(tenant_id,id),
    FOREIGN KEY(tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id),
    FOREIGN KEY(tenant_id,source_receipt_id) REFERENCES ops.command_receipt(tenant_id,id),
    FOREIGN KEY(tenant_id,definition_id) REFERENCES pol.registered_definition(tenant_id,id),
    FOREIGN KEY(tenant_id,request_id) REFERENCES pol.action_request(tenant_id,id),
    FOREIGN KEY(tenant_id,evidence_id,scope_id,content_hash)
        REFERENCES ops.artifact_provenance(tenant_id,artifact_id,scope_id,content_hash)
);
CREATE INDEX qualification_source_party ON pur.qualification_source(tenant_id,supplier_id);
CREATE INDEX qualification_source_scope ON pur.qualification_source(tenant_id,scope_id);
CREATE INDEX qualification_source_role ON pur.qualification_source(tenant_id,role_id);
CREATE INDEX qualification_role_receipt ON pur.qualification_source(tenant_id,role_receipt_id);
CREATE INDEX qualification_source_issuer ON pur.qualification_source(issuer_id);
CREATE INDEX qualification_source_definition ON pur.qualification_source(tenant_id,definition_id);
CREATE INDEX qualification_source_proof ON pur.qualification_source(tenant_id,evidence_id,scope_id,content_hash);
ALTER TABLE pur.qualification_source ENABLE ROW LEVEL SECURITY;
ALTER TABLE pur.qualification_source FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pur.qualification_source FROM PUBLIC;
CREATE TRIGGER qualification_source_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.qualification_source
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Prove a current supplier role back to its original RegisterParty result.
-- A positive result identifies that receipt only. It never qualifies a party.
CREATE FUNCTION pur._qualification_party(t uuid, sc uuid, supplier uuid, role_id uuid,
                                         role_version bigint, deadline timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE moment timestamptz; rid uuid;
BEGIN
    PERFORM pol.authority_barrier_shared(t);
    PERFORM 1 FROM mdm.party p WHERE p.tenant_id=t AND p.id=supplier FOR UPDATE;
    PERFORM 1 FROM mdm.party_role r WHERE r.tenant_id=t AND r.id=role_id FOR SHARE;
    PERFORM 1 FROM iam.scope_registry s WHERE s.tenant_id=t AND s.id=sc FOR SHARE;
    moment := clock_timestamp();
    SELECT c.id INTO rid FROM mdm.party p
      JOIN mdm.party_role r ON r.tenant_id=p.tenant_id AND r.party_id=p.id
      JOIN iam.scope_registry s ON s.tenant_id=t AND s.id=r.scope_id
      JOIN ops.command_receipt c ON c.tenant_id=t AND c.id=p.command_receipt_id AND c.id=r.command_receipt_id
     WHERE p.tenant_id=t AND p.id=supplier AND p.state='ACTIVE'
       AND r.id=role_id AND r.version=role_version AND r.role_key='supplier' AND r.scope_id=sc
       AND isfinite(deadline) AND moment<deadline AND r.valid_from<=moment
       AND (r.valid_to IS NULL OR deadline<=r.valid_to)
       AND s.valid_from<=moment AND (s.valid_to IS NULL OR deadline<=s.valid_to)
       AND c.action_key='RegisterParty' AND c.state='RECORDED'
       AND c.result_hash=api._payload_hash(c.result_projection)
       AND c.result_projection->>'party_id'=supplier::text
       AND c.result_projection->'role_ids' @> jsonb_build_array(role_id);
    IF rid IS NULL THEN RAISE EXCEPTION 'supplier_scope_held' USING ERRCODE='55000'; END IF;
    RETURN rid;
END $$;
REVOKE ALL ON FUNCTION pur._qualification_party(uuid,uuid,uuid,uuid,bigint,timestamptz) FROM PUBLIC;

-- Private candidate predicate. Actor must come from the owning writer's
-- verified session. No permission is conferred by supplying that argument.
CREATE FUNCTION pur._qualification_source(t uuid, actor uuid, q jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE intent jsonb := pur._qualification_intent(q,true); proof pur.qualification_source;
        req pol.action_request; moment timestamptz; deadline timestamptz := (q->>'valid_to')::timestamptz;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM pol.authority_barrier_shared(t);
    SELECT * INTO proof FROM pur.qualification_source s
        WHERE s.tenant_id=t AND s.evidence_id=(intent->>'evidence_id')::uuid FOR UPDATE;
    IF NOT FOUND OR proof.scope_id<>(intent->>'scope_id')::uuid OR proof.supplier_id<>(intent->>'supplier_id')::uuid
        OR proof.intent_hash<>api._payload_hash(intent) THEN
        RAISE EXCEPTION 'supplier_evidence_held' USING ERRCODE='55000'; END IF;
    -- Serialize even when competing requests use different documents.
    PERFORM pur._qualification_party(t,proof.scope_id,proof.supplier_id,proof.role_id,proof.role_version,deadline);
    SELECT * INTO STRICT req FROM pol.action_request WHERE tenant_id=t AND id=proof.request_id FOR UPDATE;
    IF pur._qualification_party(t,proof.scope_id,proof.supplier_id,proof.role_id,proof.role_version,deadline)
       IS DISTINCT FROM proof.role_receipt_id THEN
        RAISE EXCEPTION 'supplier_scope_held' USING ERRCODE='55000'; END IF;
    moment := clock_timestamp();
    IF actor IS NULL OR actor=proof.issuer_id OR proof.actual_at>moment OR deadline<=moment OR deadline>proof.valid_to
       OR NOT EXISTS (SELECT FROM pol.registered_definition d
          WHERE d.tenant_id=t AND d.scope_id=proof.scope_id AND d.id=proof.definition_id AND d.effective_from<=moment
            AND (d.effective_to IS NULL OR deadline<=d.effective_to))
       OR EXISTS (SELECT FROM pur.supplier_qualification old
          WHERE old.tenant_id=t AND old.supplier_id=proof.supplier_id AND old.scope_id=proof.scope_id
            AND old.qualification=intent->>'qualification' AND old.valid_to>moment) THEN
        RAISE EXCEPTION 'supplier_scope_held' USING ERRCODE='55000'; END IF;
    -- FWD-0003 candidate only. 011 currently cannot satisfy either the
    -- proposed PARTY binding or independent verification. Never reopen it here.
    IF NOT EXISTS (SELECT FROM ops.artifact_provenance v
        JOIN ops.artifact_typed_subject h ON h.tenant_id=v.tenant_id AND h.provenance_id=v.id
        JOIN ops.evidence_artifact a ON a.tenant_id=v.tenant_id AND a.id=v.artifact_id
        JOIN ops.command_receipt r ON r.tenant_id=v.tenant_id AND r.id=v.producer_receipt_id
        JOIN iam.principal issuer ON issuer.id=v.origin_actor_id
       WHERE v.tenant_id=t AND v.artifact_id=proof.evidence_id AND r.id=proof.source_receipt_id
         AND r.action_key='RegisterEvidenceArtifact' AND r.occurrence_id=v.occurrence_id
         AND v.scope_id=proof.scope_id AND v.content_hash=encode(sha256(a.object_bytes),'hex')
         AND issuer.id=proof.issuer_id AND issuer.state='ACTIVE' AND a.version=proof.source_version
         AND v.kind='SUPPLIER_QUALIFICATION_DOCUMENT' AND h.subject_kind='PARTY'
         AND h.subject_ref=proof.supplier_id AND v.origin_occurred_at=proof.actual_at
         AND v.verification_state<>'QUARANTINED' AND a.state<>'QUARANTINED') THEN
        RAISE EXCEPTION 'supplier_evidence_held' USING ERRCODE='55000'; END IF;
    IF req.action_key<>'ApproveSupplierQualification' OR req.scope_id<>proof.scope_id OR req.state<>'APPROVED'
       OR req.requested_by IS DISTINCT FROM actor OR req.payload->'requested_payload' IS DISTINCT FROM intent
       OR NOT pol.request_fully_approved(t,req.id)
       OR EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=t AND d.request_id=req.id
                    AND d.decision='APPROVE' AND (d.reviewer_id IN (actor,proof.issuer_id)
                      OR NOT pol.authorized_at(t,d.reviewer_id,proof.scope_id,'ReviewAction',clock_timestamp())))
       OR NOT EXISTS (SELECT FROM pol.review_decision d JOIN pol.review_intent_binding b
          ON b.tenant_id=d.tenant_id AND b.request_id=d.request_id
         WHERE d.tenant_id=t AND d.id=(q->>'review_id')::uuid AND d.request_id=req.id AND d.decision='APPROVE'
           AND d.reviewer_id NOT IN (actor,req.requested_by,proof.issuer_id) AND b.valid_until>clock_timestamp()
           AND b.mode='APPLY_AFTER_REVIEW' AND b.intent_version='0.4-semantic-audit-candidate-pol-intent-1'
           AND b.target_direct_version='0.4-semantic-audit-candidate'
           AND d.request_payload_digest=req.payload_hash)
       OR EXISTS (SELECT FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b
            ON b.tenant_id=c.tenant_id AND b.id=c.binding_id WHERE b.tenant_id=t AND b.request_id=req.id) THEN
        RAISE EXCEPTION 'supplier_review_held' USING ERRCODE='55000'; END IF;
    -- The qualification key registry, issuer mandate and current independent
    -- procurement-reviewer resolver are not admitted in the lane.
    RAISE EXCEPTION 'supplier_definition_held' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION pur._qualification_source(uuid,uuid,jsonb) FROM PUBLIC;
COMMIT;
