-- B03 pre-build slice S1 (provisional number 058; branch b03/workspace; NOT admitted, delivered through b03/handoff/S1).
-- Sources: Lead B03 design-only bundle §S1, §3.15, §3.16, AP05; R02 table design T/273, T/412, T/457; MC04 07:43 handoff P3;
-- b03/reports/READINESS_CHECK.md; b03/DECISIONS.md D-04..D-07, D-14..D-16.
--
-- What S1 builds:
--   * T/273 ops.committed_effect_slot, T/412 ops.effect_binding (slot + the 15 typed target columns, nullable, no FK: forward link F-S1-1)
--     and T/457 ops.configuration_consumption_effect. In B03 NO effect kind is admitted (T/412 "Unsupported kinds HOLD"): the producer guard
--     refuses every insert into the three tables with 55000 HELD EFFECT_KIND_NOT_ADMITTED, so no committed effect slot, binding or resulting
--     effect can exist and no receipt can claim one (B03 exit gate "no false committed receipt"; D-04).
--   * C/301 OpenEvidenceIntent 0.11-part02-e10 (api.open_evidence_intent): the native writer for the two B02 intent kinds. It writes the
--     occurrence, the RECORDED no-effect receipt and the intent row that ops.bind_evidence_source (011) binds to it. HELD parts (D-15):
--       - an OPENING_* intent kind: 55000 OPENING_INTENT_KIND_NOT_ADMITTED (E-1, MC04 Q-1 b);
--       - a RULE_DEFINITION intent for a family that pol.require_native_definition (053) does not admit: 55000
--         RULE_DEFINITION_FAMILY_NOT_ADMITTED (E-2, MC04 Q-2). Only APPROVAL and method_version_ref open.
--   * C/299 RegisterEvidenceArtifact (api.register_evidence_artifact): K-1 HELD. Every request is validated and refused 55000
--     EVIDENCE_PAIR_NOT_ADMITTED before authority, admission or any write: B03 pairs wait for E-1 (Q-1); the three B02 pairs keep their
--     B02 producers (no second writer is opened for them before the pair admission settles one writer for all pairs) (D-14).
--   * AP05-D1: no schema change. ops.evidence_artifact.retention_policy_id stays CHECK IS NULL (011); NULL means RETAIN; no delete path.
--     Proved by the S1 suite, not by DDL.
--   * Registry: K-1 OpenEvidenceIntent SUPPORTED, RegisterEvidenceArtifact HELD; K-5 OpenEvidenceIntent OPTIONAL (bundle §3.16).
-- Replaces no function created before 058 (K-3 slice S1).

DO $$ BEGIN
    IF to_regclass('ops.configuration_consumption_receipt') IS NULL OR to_regprocedure('ops.bind_evidence_source()') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('sas.resource_admission(text)') IS NULL
       OR to_regprocedure('api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)') IS NULL
       OR to_regprocedure('pol.require_native_definition()') IS NULL THEN
        RAISE EXCEPTION '058 requires 011, 051, 053, 054 and 055' USING ERRCODE='55000'; END IF;
    IF to_regclass('ops.committed_effect_slot') IS NOT NULL OR to_regclass('ops.effect_binding') IS NOT NULL
       OR to_regclass('ops.configuration_consumption_effect') IS NOT NULL THEN
        RAISE EXCEPTION '058 expects no S1 table before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. T/273 ops.committed_effect_slot
CREATE TABLE ops.committed_effect_slot (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid NOT NULL,
    source_line_key text NOT NULL CHECK (source_line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    effect_kind text NOT NULL CHECK (effect_kind IN ('FIN_JOURNAL','INV_MOVEMENT','PAY_TENDER','PAY_ALLOCATION','FIN_OPEN_ITEM_ALLOCATION',
        'FIN_OPEN_ITEM','PAY_CLEARING','PAY_SETTLEMENT','INV_RESERVATION','TRE_COMMITMENT','HR_PAYROLL_SNAPSHOT','INV_RECALL_OPEN',
        'INV_RECALL_SCOPE_REVISION','INV_RECALL_DISPOSITION','INV_RECALL_CLOSURE')),
    ordinal bigint NOT NULL CHECK (ordinal >= 1),
    writer_domain text NOT NULL CHECK (writer_domain IN ('FIN','INV','PAY','TRE','HR')),
    effect_ref uuid NOT NULL,
    commit_hash char(64) NOT NULL CHECK (commit_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    reversal_of_slot_id uuid,
    typed_binding_id uuid NOT NULL,
    CHECK (reversal_of_slot_id IS DISTINCT FROM id),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, occurrence_id, source_line_key, effect_kind, ordinal),
    UNIQUE (tenant_id, reversal_of_slot_id),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, reversal_of_slot_id) REFERENCES ops.committed_effect_slot(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 2. T/412 ops.effect_binding (15 typed targets: F-S1-1, no FK in B03)
CREATE TABLE ops.effect_binding (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    slot_id uuid NOT NULL,
    target_kind text NOT NULL CHECK (target_kind IN ('FIN_JOURNAL','INV_MOVEMENT','PAY_TENDER','PAY_ALLOCATION','FIN_OPEN_ITEM_ALLOCATION',
        'FIN_OPEN_ITEM','PAY_CLEARING','PAY_SETTLEMENT','INV_RESERVATION','TRE_COMMITMENT','HR_PAYROLL_SNAPSHOT','INV_RECALL_OPEN',
        'INV_RECALL_SCOPE_REVISION','INV_RECALL_DISPOSITION','INV_RECALL_CLOSURE')),
    journal_id uuid, movement_id uuid, tender_id uuid, tender_allocation_line_id uuid, open_item_allocation_id uuid, open_item_id uuid,
    clearing_item_id uuid, settlement_id uuid, reservation_event_id uuid, commitment_event_id uuid, payrun_snapshot_event_id uuid,
    recall_open_event_id uuid, recall_scope_revision_id uuid, recall_disposition_event_id uuid, recall_closure_event_id uuid,
    target_digest char(64) NOT NULL CHECK (target_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT effect_binding_one_target CHECK (num_nonnulls(journal_id, movement_id, tender_id, tender_allocation_line_id, open_item_allocation_id,
        open_item_id, clearing_item_id, settlement_id, reservation_event_id, commitment_event_id, payrun_snapshot_event_id, recall_open_event_id,
        recall_scope_revision_id, recall_disposition_event_id, recall_closure_event_id) = 1),
    CONSTRAINT effect_binding_target_matches_kind CHECK (CASE target_kind
        WHEN 'FIN_JOURNAL' THEN journal_id IS NOT NULL WHEN 'INV_MOVEMENT' THEN movement_id IS NOT NULL
        WHEN 'PAY_TENDER' THEN tender_id IS NOT NULL WHEN 'PAY_ALLOCATION' THEN tender_allocation_line_id IS NOT NULL
        WHEN 'FIN_OPEN_ITEM_ALLOCATION' THEN open_item_allocation_id IS NOT NULL WHEN 'FIN_OPEN_ITEM' THEN open_item_id IS NOT NULL
        WHEN 'PAY_CLEARING' THEN clearing_item_id IS NOT NULL WHEN 'PAY_SETTLEMENT' THEN settlement_id IS NOT NULL
        WHEN 'INV_RESERVATION' THEN reservation_event_id IS NOT NULL WHEN 'TRE_COMMITMENT' THEN commitment_event_id IS NOT NULL
        WHEN 'HR_PAYROLL_SNAPSHOT' THEN payrun_snapshot_event_id IS NOT NULL WHEN 'INV_RECALL_OPEN' THEN recall_open_event_id IS NOT NULL
        WHEN 'INV_RECALL_SCOPE_REVISION' THEN recall_scope_revision_id IS NOT NULL
        WHEN 'INV_RECALL_DISPOSITION' THEN recall_disposition_event_id IS NOT NULL
        WHEN 'INV_RECALL_CLOSURE' THEN recall_closure_event_id IS NOT NULL END),
    -- MC04 C1 (FE-067..077, FE-118): every typed target is physically NULL-only, also with triggers off, until its owner's package
    -- (B04, or B06 for payrun_snapshot_event_id) admits its writer and exact native FK: that package drops only its own CHECK below.
    -- Named effect_binding_unadmitted_* so that, in PostgreSQL's name order, the shape checks above report first.
    CONSTRAINT effect_binding_unadmitted_journal_id CHECK (journal_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_movement_id CHECK (movement_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_tender_id CHECK (tender_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_tender_allocation_line_id CHECK (tender_allocation_line_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_open_item_allocation_id CHECK (open_item_allocation_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_open_item_id CHECK (open_item_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_clearing_item_id CHECK (clearing_item_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_settlement_id CHECK (settlement_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_reservation_event_id CHECK (reservation_event_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_commitment_event_id CHECK (commitment_event_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_payrun_snapshot_event_id CHECK (payrun_snapshot_event_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_recall_open_event_id CHECK (recall_open_event_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_recall_scope_revision_id CHECK (recall_scope_revision_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_recall_disposition_event_id CHECK (recall_disposition_event_id IS NULL),
    CONSTRAINT effect_binding_unadmitted_recall_closure_event_id CHECK (recall_closure_event_id IS NULL),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, slot_id),
    UNIQUE (tenant_id, id, slot_id, target_kind),
    FOREIGN KEY (tenant_id, slot_id) REFERENCES ops.committed_effect_slot(tenant_id, id) ON DELETE RESTRICT
);
-- the slot names its binding and the binding its slot (atomic slot -> binding -> finalize in one transaction; the cycle closes at commit)
ALTER TABLE ops.committed_effect_slot ADD CONSTRAINT committed_effect_slot_binding
    FOREIGN KEY (tenant_id, typed_binding_id, id, effect_kind) REFERENCES ops.effect_binding(tenant_id, id, slot_id, target_kind)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX effect_binding_slot ON ops.effect_binding(tenant_id, slot_id);
CREATE INDEX committed_effect_slot_binding ON ops.committed_effect_slot(tenant_id, typed_binding_id);

-- ---------------------------------------------------------------- 3. T/457 ops.configuration_consumption_effect
CREATE TABLE ops.configuration_consumption_effect (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    consumption_receipt_id uuid NOT NULL,
    effect_slot_id uuid NOT NULL,
    link_kind text NOT NULL CHECK (link_kind IN ('RESULTING_EFFECT','VERIFIED_EXISTING_EFFECT')),
    effect_digest char(64) NOT NULL CHECK (effect_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, consumption_receipt_id, effect_slot_id),
    FOREIGN KEY (tenant_id, consumption_receipt_id) REFERENCES ops.configuration_consumption_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, effect_slot_id) REFERENCES ops.committed_effect_slot(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX consumption_effect_slot ON ops.configuration_consumption_effect(tenant_id, effect_slot_id);

-- ---------------------------------------------------------------- 4. producer guard (every kind HELD) and append-only
CREATE FUNCTION ops.guard_b03_effect_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'HELD: EFFECT_KIND_NOT_ADMITTED: %.%: no effect kind is admitted in B03; re-entry the owning package (B04 FIN/INV/PAY, B05, B06) admits the kind with its owning writer (T/412 F-S1-1)',
        TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000';
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['ops.committed_effect_slot','ops.effect_binding','ops.configuration_consumption_effect'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b03_effect_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION ops.guard_b03_effect_insert()', t);
        EXECUTE format('CREATE TRIGGER preserve_b03_effect_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 5. C/301 OpenEvidenceIntent 0.11-part02-e10 (native writer, B02 kinds)
-- Request (flat strings, the 011 source payload): scope_id, intent_kind, intent_key, target_key, version_key, target_digest, expires_at
-- (RFC 3339). Result: intent_id. payload_hash = ops.flat_evidence_hash(request) (the 011 binding), not api._payload_hash.
GRANT INSERT ON ops.evidence_intent TO c10_definer;
CREATE POLICY c10_definer_insert ON ops.evidence_intent FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

CREATE FUNCTION api.open_evidence_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; ok boolean; h text; w record; prior ops.command_receipt; pi ops.evidence_intent;
        at timestamptz; s bigint; iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural: exactly the seven flat string fields of the 011 source payload
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 7
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','intent_kind','intent_key','target_key','version_key',
                          'target_digest','expires_at') OR jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'intent_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND char_length(q->>'intent_key') BETWEEN 1 AND 160 AND char_length(q->>'target_key') BETWEEN 1 AND 160
          AND char_length(q->>'version_key') BETWEEN 1 AND 160 AND (q->>'target_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex) AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_intent_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    -- 2. holds, before authority and admission (D-05)
    IF (q->>'intent_kind') LIKE 'OPENING%' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref')
       AND (q->>'target_key') NOT IN ('formula_ref','TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; no B03 re-entry: only APPROVAL and method_version_ref are qualified here',
            q->>'target_key' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref') THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED: only formula_ref, TRADE_SCAN_SCHEME, TRADE_MEASUREMENT_METHOD, UNIT_AND_ALIASES, UNIT_ROLE_AND_PACKAGE, each after its source-certified schema, handler, consumer, proof and admission, the B03 foundation-style re-entry item and the K-3 handover of pol.require_native_request / pol.require_native_definition',
            q->>'target_key' USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT and method_version_ref are consumed only inside a live synthetic isolation context (053 B-2); outside it an
    -- intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD before authority, like its consumer.
    IF ((q->>'intent_kind') = 'CAPABILITY_BLUEPRINT' OR (q->>'target_key') = 'method_version_ref') AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent % / % has no admitted consumer outside a live synthetic isolation context (B-2); re-entry: the consumer''s own non-synthetic admission',
            q->>'intent_kind', q->>'target_key' USING ERRCODE='55000'; END IF;
    h := ops.flat_evidence_hash(q);
    -- 3. authority at the intent scope, context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':'||(q->>'intent_kind')||':'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind=q->>'intent_kind'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,q->>'intent_kind',q->>'intent_key',q->>'target_key',q->>'version_key',q->>'target_digest',ex,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,q,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. C/299 RegisterEvidenceArtifact (K-1 HELD; D-14)
-- Request: scope_id, kind, subject_kind, subject_id, quarantined_object_ref, expected_content_hash, captured_at, source_description.
CREATE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'kind') COLLATE "C" ~ '^[A-Z_]{1,64}$' AND (q->>'subject_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND (q->>'subject_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'expected_content_hash') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    IF (q->>'kind', q->>'subject_kind') IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),
                                            ('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / % is a 0.24r original pair; no native producer is admitted in B02 or B03 (only synthetic fixtures write it); re-entry MC04 19:53 Q-1: one native writer per admitted pair, in its own slice with its K-3 handover',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
        q->>'kind', q->>'subject_kind' USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 7. registry (K-1, K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('OpenEvidenceIntent','NONMONETARY','open_evidence_intent','058','SUPPORTED',false),
    ('RegisterEvidenceArtifact','NONMONETARY','register_evidence_artifact','058','HELD',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('OpenEvidenceIntent','OPTIONAL','{open_evidence_intent}','058','B03 S1: C/301 evidence intent (bundle 3.16 OPTIONAL candidate)');

-- ---------------------------------------------------------------- 8. ownership and privileges
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='ops' AND p.proname IN ('guard_b03_effect_insert'))
                OR (n.nspname='api' AND p.proname IN ('open_evidence_intent','register_evidence_artifact')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
