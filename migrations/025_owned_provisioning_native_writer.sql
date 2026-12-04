-- 025 LOCAL CANDIDATE (CR-B02-MC-CLAUDE-025-01). Not independently reviewed, not applied
-- to any hosted database. Narrow, proof-bound replacement of exactly three holds, for the
-- authorized initial OWNED_EMPIRE ProvisionTenant path ONLY:
--   (A) sas.tenant_class_history CHECK(false)         -> relational native-review rule
--   (B) ops.command_receipt b01_receipt_evidence      -> + typed COMPLETED ProvisionTenant receipt
--   (C) sas.entitlement held_entitlement_writer(INSERT) -> OWNED_FULL inside that same transaction
-- Everything else stays held: INDEPENDENT class, PLAN / APPROVED_OVERRIDE entitlements, subscriptions,
-- entitlement UPDATE, the four activation lanes, pol.* writer holds (022), scope_decision producer (021),
-- policy publication (013). There is NO bypass flag/GUC: each rule is checked against real rows, and
-- every table remains REVOKEd from PUBLIC (no client-accessible write path).
-- LIMIT: the database proves relational facts only. Signature verification of the native authority
-- decision, source release and handler certification stay in the server qualification layer.

-- ---------------------------------------------------------------- (A) classification
CREATE FUNCTION sas.require_native_owned_classification() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE final pol.review_decision; req pol.action_request; bind pol.review_intent_binding; subject jsonb;
BEGIN
    IF NEW.tenant_class IS DISTINCT FROM 'OWNED_EMPIRE' THEN
        RAISE EXCEPTION 'qualified native class writer unavailable for this class' USING ERRCODE='55000';
    END IF;
    SELECT * INTO final FROM pol.review_decision d WHERE (d.tenant_id,d.id)=(NEW.tenant_id,NEW.review_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'classification requires a native same-tenant review decision' USING ERRCODE='23514'; END IF;
    -- Serialize competing consumers of this approval; the loser re-reads the committed class row.
    SELECT * INTO req FROM pol.action_request r WHERE (r.tenant_id,r.id)=(final.tenant_id,final.request_id) FOR UPDATE;
    SELECT * INTO bind FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(req.tenant_id,req.id);
    subject:=req.payload->'payload';
    IF req.action_key<>'initial_owned_empire_classification' OR req.state<>'APPROVED' OR bind.mode<>'REVIEW_ONLY'
       OR bind.intent_version<>'CR-B02-INITIAL-CLASSIFICATION-DECISION-01/A/v1' OR bind.valid_until<=statement_timestamp()
       OR req.payload->>'action_key'<>'initial_owned_empire_classification'
       OR subject->>'tenant_id' IS DISTINCT FROM NEW.tenant_id::text OR subject->>'root_scope_id' IS DISTINCT FROM req.scope_id::text
       OR subject->>'tenant_class' IS DISTINCT FROM 'OWNED_EMPIRE'
       OR subject->>'portfolio_id' IS DISTINCT FROM NEW.certified_portfolio_id::text
       OR subject->>'membership_id' IS DISTINCT FROM NEW.owned_membership_id::text
       OR final.decision<>'APPROVE'
       OR final.version<>(SELECT max(version) FROM pol.review_decision x WHERE (x.tenant_id,x.request_id)=(req.tenant_id,req.id))
       OR final.request_payload_digest<>bind.intent_payload_digest OR final.route_policy_digest<>bind.route_policy_digest THEN
        RAISE EXCEPTION 'classification does not match its exact approved A/v1 subject' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(req.tenant_id,req.scope_id) AND s.scope_kind='TENANT'
                   AND s.valid_from<=statement_timestamp() AND (s.valid_to IS NULL OR statement_timestamp()<s.valid_to)) THEN
        RAISE EXCEPTION 'classification root scope is not current' USING ERRCODE='23514';
    END IF;
    -- Complete quorum: every stage APPROVED with enough DISTINCT approving reviewers; no rejection or return.
    IF EXISTS (SELECT FROM pol.approval_stage_assignment s WHERE (s.tenant_id,s.request_id)=(req.tenant_id,req.id)
         AND (s.state<>'APPROVED' OR (SELECT count(DISTINCT d.reviewer_id) FROM pol.review_decision d
              WHERE (d.tenant_id,d.request_id,d.stage_assignment_id)=(s.tenant_id,s.request_id,s.id) AND d.decision='APPROVE')<s.required_reviewer_count))
       OR NOT EXISTS (SELECT FROM pol.approval_stage_assignment s WHERE (s.tenant_id,s.request_id)=(req.tenant_id,req.id))
       OR EXISTS (SELECT FROM pol.review_decision d WHERE (d.tenant_id,d.request_id)=(req.tenant_id,req.id) AND d.decision IN ('REJECT','RETURN')) THEN
        RAISE EXCEPTION 'classification review quorum incomplete' USING ERRCODE='23514';
    END IF;
    -- Current authority and revocation for EVERY approving reviewer, never the requester, never a platform grant.
    IF EXISTS (SELECT FROM pol.review_decision d WHERE (d.tenant_id,d.request_id)=(req.tenant_id,req.id) AND d.decision='APPROVE' AND (
         d.reviewer_id=req.requested_by
         OR NOT EXISTS (SELECT FROM iam.scope_decision a JOIN iam.membership m ON (m.tenant_id,m.id)=(a.tenant_id,a.membership_id)
              JOIN iam.principal p ON p.id=m.principal_id
              WHERE (a.tenant_id,a.id)=(d.tenant_id,d.review_authority_decision_id) AND a.allowed AND a.action_key='ReviewAction'
                AND a.principal_id=d.reviewer_id AND m.principal_id=d.reviewer_id AND a.scope_id=req.scope_id AND m.scope_id=req.scope_id
                AND p.state='ACTIVE' AND m.state='ACTIVE' AND m.valid_from<=statement_timestamp()
                AND (m.valid_to IS NULL OR statement_timestamp()<m.valid_to))
         OR NOT EXISTS (SELECT FROM iam.authority_grant g JOIN iam.membership m ON (m.tenant_id,m.id)=(g.tenant_id,g.membership_id)
              WHERE g.tenant_id=d.tenant_id AND m.principal_id=d.reviewer_id AND g.scope_id=req.scope_id AND g.action_key='ReviewAction'
                AND g.effect='ALLOW' AND g.revoked_at IS NULL AND g.valid_from<=statement_timestamp()
                AND (g.valid_to IS NULL OR statement_timestamp()<g.valid_to))
         OR EXISTS (SELECT FROM iam.authority_grant g JOIN iam.membership m ON (m.tenant_id,m.id)=(g.tenant_id,g.membership_id)
              WHERE g.tenant_id=d.tenant_id AND m.principal_id=d.reviewer_id AND g.scope_id=req.scope_id AND g.action_key='ReviewAction'
                AND g.effect='DENY' AND g.revoked_at IS NULL AND g.valid_from<=statement_timestamp()
                AND (g.valid_to IS NULL OR statement_timestamp()<g.valid_to)))) THEN
        RAISE EXCEPTION 'classification review authority not current' USING ERRCODE='23514';
    END IF;
    -- Certified custody, current.
    IF NOT EXISTS (SELECT FROM sas.owned_portfolio_membership m JOIN sas.owned_portfolio o ON o.id=m.portfolio_id
         WHERE (m.tenant_id,m.id,m.portfolio_id)=(NEW.tenant_id,NEW.owned_membership_id,NEW.certified_portfolio_id)
           AND m.state='CERTIFIED' AND o.state='CERTIFIED' AND m.effective_from<=statement_timestamp()
           AND (m.effective_to IS NULL OR statement_timestamp()<m.effective_to)) THEN
        RAISE EXCEPTION 'owned custody is not certified and current' USING ERRCODE='23514';
    END IF;
    -- Single consumption: no class row may already rest on ANY decision of this request.
    IF EXISTS (SELECT FROM sas.tenant_class_history h JOIN pol.review_decision d ON (d.tenant_id,d.id)=(h.tenant_id,h.review_id)
               WHERE (d.tenant_id,d.request_id)=(req.tenant_id,req.id)) THEN
        RAISE EXCEPTION 'approval already consumed' USING ERRCODE='23505';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_native_owned_classification() FROM PUBLIC;
ALTER TABLE sas.tenant_class_history DROP CONSTRAINT class_requires_native_tenant_pol_review;
CREATE UNIQUE INDEX tenant_class_single_review ON sas.tenant_class_history(tenant_id,review_id);
CREATE TRIGGER native_owned_classification BEFORE INSERT ON sas.tenant_class_history
    FOR EACH ROW EXECUTE FUNCTION sas.require_native_owned_classification();
-- Existing class rows are immutable history.
CREATE TRIGGER immutable_tenant_class BEFORE UPDATE ON sas.tenant_class_history
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
-- Atomicity: a class row cannot commit without its completed provisioning receipt.
CREATE FUNCTION sas.require_class_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM ops.command_receipt r WHERE r.tenant_id=NEW.tenant_id AND r.action_key='ProvisionTenant'
        AND r.state='COMPLETED' AND r.result_projection->>'class_id'=NEW.id::text) THEN
        RAISE EXCEPTION 'class transition committed without completed provisioning receipt' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.require_class_completion() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER class_requires_completion AFTER INSERT ON sas.tenant_class_history
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sas.require_class_completion();

-- ---------------------------------------------------------------- (C) owned entitlement
DROP TRIGGER held_entitlement_writer ON sas.entitlement;
CREATE TRIGGER held_entitlement_update BEFORE UPDATE ON sas.entitlement
    FOR EACH STATEMENT EXECUTE FUNCTION sas.hold_entitlement_writer();
CREATE FUNCTION sas.require_owned_full_entitlement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.entitlement_source IS DISTINCT FROM 'OWNED_FULL' THEN
        RAISE EXCEPTION 'qualified native entitlement writer unavailable for this source' USING ERRCODE='55000';
    END IF;
    IF NEW.capability_key IN ('A-01.01','E-10.02','G-02.05','I-06.07') OR NEW.state<>'ACTIVE' OR NEW.valid_to IS NOT NULL THEN
        RAISE EXCEPTION 'held capability or non-active owned entitlement' USING ERRCODE='55000';
    END IF;
    -- Only inside the SAME transaction that wrote the matching class row (row xmin = this xact).
    IF NOT EXISTS (SELECT FROM sas.tenant_class_history h JOIN pol.review_decision d ON (d.tenant_id,d.id)=(h.tenant_id,h.review_id)
         JOIN pol.action_request r ON (r.tenant_id,r.id)=(d.tenant_id,d.request_id)
         WHERE h.tenant_id=NEW.tenant_id AND h.tenant_class='OWNED_EMPIRE' AND h.owned_membership_id=NEW.owned_membership_id
           AND r.scope_id=NEW.scope_id AND h.effective_to IS NULL AND h.effective_from<=NEW.valid_from
           AND h.xmin::text=(txid_current() % 4294967296)::text) THEN
        RAISE EXCEPTION 'owned entitlement requires the same-transaction OWNED_EMPIRE classification' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_owned_full_entitlement() FROM PUBLIC;
CREATE TRIGGER native_owned_full_entitlement BEFORE INSERT ON sas.entitlement
    FOR EACH ROW EXECUTE FUNCTION sas.require_owned_full_entitlement();
CREATE FUNCTION sas.require_entitlement_effect_ref() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM ops.command_receipt r, jsonb_array_elements(r.effect_refs) e
        WHERE r.tenant_id=NEW.tenant_id AND r.action_key='ProvisionTenant' AND r.state='COMPLETED'
          AND e->>'kind'='sas.entitlement' AND e->>'id'=NEW.id::text) THEN
        RAISE EXCEPTION 'entitlement is not an effect of a completed provisioning receipt' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.require_entitlement_effect_ref() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER entitlement_requires_effect_ref AFTER INSERT ON sas.entitlement
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sas.require_entitlement_effect_ref();

-- ---------------------------------------------------------------- (B) completed receipt
ALTER TABLE ops.command_receipt DROP CONSTRAINT b01_receipt_evidence;
ALTER TABLE ops.command_receipt ADD CONSTRAINT b01_receipt_evidence CHECK (
    -- Unchanged B01 evidence-only contract.
    ((committed_at IS NULL) AND (effect_refs = '[]'::jsonb) AND ((state = ANY (ARRAY['CAPTURED','RECORDED']))
        OR ((state = ANY (ARRAY['HELD','CONFLICT','REJECTED','RETRYABLE_FAILURE','NOT_APPLICABLE'])) AND error_code IS NOT NULL AND safe_next_action IS NOT NULL)))
    -- Narrow typed completed path: ProvisionTenant only.
    OR (state='COMPLETED' AND action_key='ProvisionTenant' AND committed_at IS NOT NULL AND occurrence_id IS NOT NULL
        AND jsonb_typeof(effect_refs)='array' AND jsonb_array_length(effect_refs)>0 AND result_hash IS NOT NULL
        AND error_code IS NULL AND safe_next_action IS NULL));
CREATE UNIQUE INDEX one_completed_provisioning ON ops.command_receipt(tenant_id)
    WHERE state='COMPLETED' AND action_key='ProvisionTenant';
CREATE FUNCTION ops.require_provision_tenant_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p jsonb:=NEW.result_projection; cls sas.tenant_class_history; expected jsonb; n int;
BEGIN
    SELECT * INTO cls FROM sas.tenant_class_history h WHERE (h.tenant_id,h.id)=(NEW.tenant_id,(p->>'class_id')::uuid);
    IF NOT FOUND OR cls.tenant_class<>'OWNED_EMPIRE' OR cls.review_id::text IS DISTINCT FROM p->>'review_decision_id'
       OR NEW.committed_at>statement_timestamp()
       OR p IS NULL OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k) IS DISTINCT FROM ARRAY['class_id','review_decision_id'] THEN
        RAISE EXCEPTION 'completed receipt not bound to the exact classification and approval' USING ERRCODE='23514';
    END IF;
    -- Receipt scope is the reserved tenant root; actor is active and never an approving reviewer.
    IF NOT EXISTS (SELECT FROM pol.review_decision d JOIN pol.action_request r ON (r.tenant_id,r.id)=(d.tenant_id,d.request_id)
                   WHERE (d.tenant_id,d.id)=(cls.tenant_id,cls.review_id) AND r.scope_id=NEW.scope_id)
       OR NOT EXISTS (SELECT FROM iam.principal a WHERE a.id=NEW.actor_id AND a.state='ACTIVE')
       OR EXISTS (SELECT FROM pol.review_decision x JOIN pol.review_decision f ON (f.tenant_id,f.request_id)=(x.tenant_id,x.request_id)
                  WHERE (f.tenant_id,f.id)=(cls.tenant_id,cls.review_id) AND x.reviewer_id=NEW.actor_id) THEN
        RAISE EXCEPTION 'completed receipt actor or scope not exact and independent' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id,o.id)=(NEW.tenant_id,NEW.occurrence_id)
                   AND o.actor_id=NEW.actor_id AND o.payload_hash=NEW.payload_hash) THEN
        RAISE EXCEPTION 'completed receipt occurrence does not match command, actor and payload' USING ERRCODE='23514';
    END IF;
    -- Effects: exactly the class row plus every OWNED_FULL entitlement of this tenant, each real and same-tenant.
    SELECT jsonb_agg(jsonb_build_object('kind','sas.tenant_class_history','id',cls.id)) ||
           coalesce((SELECT jsonb_agg(jsonb_build_object('kind','sas.entitlement','id',e.id)) FROM sas.entitlement e
                     WHERE e.tenant_id=NEW.tenant_id AND e.entitlement_source='OWNED_FULL'),'[]'::jsonb) INTO expected;
    SELECT count(*) INTO n FROM jsonb_array_elements(NEW.effect_refs);
    IF n<>jsonb_array_length(expected) OR EXISTS (SELECT FROM jsonb_array_elements(NEW.effect_refs) e
         WHERE NOT (expected @> jsonb_build_array(e))) OR EXISTS (SELECT FROM jsonb_array_elements(expected) e
         WHERE NOT (NEW.effect_refs @> jsonb_build_array(e))) THEN
        RAISE EXCEPTION 'completed receipt effect references are fabricated or incomplete' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.require_provision_tenant_completion() FROM PUBLIC;
CREATE TRIGGER provision_tenant_completion BEFORE INSERT ON ops.command_receipt
    FOR EACH ROW WHEN (NEW.state='COMPLETED') EXECUTE FUNCTION ops.require_provision_tenant_completion();
-- Completed and review receipts are append-only (the 011 guard only covers evidence-hash receipts).
CREATE TRIGGER immutable_native_receipt BEFORE UPDATE OR DELETE ON ops.command_receipt
    FOR EACH ROW WHEN (OLD.state='COMPLETED' OR OLD.action_key IN ('RequestAction','ReviewAction'))
    EXECUTE FUNCTION iam.reject_identity_retarget();
