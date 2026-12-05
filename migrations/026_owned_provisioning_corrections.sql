-- 026 LOCAL CANDIDATE (CR-B02-MC-CLAUDE-ORIGIN-026-01 item 2). Corrections to 025 review findings F1-F3.
-- Not independently reviewed, not applied to any hosted database. No hold is removed here.
-- F1: the COMPLETED ProvisionTenant receipt is bound to the approved subject's provisioning_request_digest, the exact root
--     reservation (tenant row + TENANT scope + bootstrap fingerprint) and the exact capability list of the actual effects.
-- F2: a receipt can never ENTER COMPLETED (or change a ProvisionTenant receipt) through UPDATE; delete/truncate are guarded.
-- F3: the xmin same-transaction test is removed. Atomicity is already enforced relationally by two DEFERRED constraint triggers
--     (class_requires_completion, entitlement_requires_effect_ref) over an immutable, uniquely-keyed receipt; the replacement
--     early check refuses any owned entitlement once the tenant already has a completed ProvisionTenant receipt. No dependence on
--     transaction ids, subtransactions, wraparound or restore semantics remains.

-- ---------------------------------------------------------------- F3
CREATE OR REPLACE FUNCTION sas.require_owned_full_entitlement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.entitlement_source IS DISTINCT FROM 'OWNED_FULL' THEN
        RAISE EXCEPTION 'qualified native entitlement writer unavailable for this source' USING ERRCODE='55000';
    END IF;
    IF NEW.capability_key IN ('A-01.01','E-10.02','G-02.05','I-06.07') OR NEW.state<>'ACTIVE' OR NEW.valid_to IS NOT NULL THEN
        RAISE EXCEPTION 'held capability or non-active owned entitlement' USING ERRCODE='55000';
    END IF;
    -- Initial provisioning only: the tenant must already have its OWNED_EMPIRE class row for this exact custody and NO completed
    -- receipt yet. The commit-time receipt/effect-ref constraints (deferred) prove the entitlement belongs to that one receipt.
    IF NOT EXISTS (SELECT FROM sas.tenant_class_history h JOIN pol.review_decision d ON (d.tenant_id,d.id)=(h.tenant_id,h.review_id)
         JOIN pol.action_request r ON (r.tenant_id,r.id)=(d.tenant_id,d.request_id)
         WHERE h.tenant_id=NEW.tenant_id AND h.tenant_class='OWNED_EMPIRE' AND h.owned_membership_id=NEW.owned_membership_id
           AND r.scope_id=NEW.scope_id AND h.effective_to IS NULL AND h.effective_from<=NEW.valid_from)
       OR EXISTS (SELECT FROM ops.command_receipt c WHERE c.tenant_id=NEW.tenant_id AND c.action_key='ProvisionTenant' AND c.state='COMPLETED') THEN
        RAISE EXCEPTION 'owned entitlement requires an uncompleted OWNED_EMPIRE classification' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- F1
CREATE OR REPLACE FUNCTION ops.require_provision_tenant_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p jsonb:=NEW.result_projection; cls sas.tenant_class_history; expected jsonb; n int; subject jsonb; caps jsonb; t sas.tenant;
BEGIN
    SELECT * INTO cls FROM sas.tenant_class_history h WHERE (h.tenant_id,h.id)=(NEW.tenant_id,(p->>'class_id')::uuid);
    IF NOT FOUND OR cls.tenant_class<>'OWNED_EMPIRE' OR cls.review_id::text IS DISTINCT FROM p->>'review_decision_id'
       OR NEW.committed_at>statement_timestamp()
       OR p IS NULL OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k) IS DISTINCT FROM ARRAY['capabilities','class_id','review_decision_id']
       OR jsonb_typeof(p->'capabilities')<>'array' THEN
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
    -- F1: exact request binding. The approved subject carries the canonical provisioning_request_digest; the receipt payload,
    -- the occurrence and the tenant reservation fingerprint must all equal it, and the reservation must be the exact root.
    SELECT r.payload->'payload' INTO subject FROM pol.review_decision d JOIN pol.action_request r ON (r.tenant_id,r.id)=(d.tenant_id,d.request_id)
        WHERE (d.tenant_id,d.id)=(cls.tenant_id,cls.review_id);
    SELECT * INTO t FROM sas.tenant x WHERE x.id=NEW.tenant_id;
    IF subject->>'provisioning_request_digest' IS DISTINCT FROM NEW.payload_hash::text
       OR t.bootstrap_fingerprint IS DISTINCT FROM subject->>'provisioning_request_digest'
       OR t.state<>'RESERVED' OR t.bootstrap_principal_id IS NULL OR t.setup_key IS NULL
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.scope_id) AND s.scope_kind='TENANT')
       OR subject->>'membership_id' IS DISTINCT FROM cls.owned_membership_id::text
       OR subject->>'portfolio_id' IS DISTINCT FROM cls.certified_portfolio_id::text THEN
        RAISE EXCEPTION 'completed receipt is not bound to the approved provisioning request and reservation' USING ERRCODE='23514';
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
    -- F1: the recorded capability list is exactly the sorted, distinct, non-held capability keys of the actual entitlements.
    SELECT coalesce(jsonb_agg(to_jsonb(e.capability_key) ORDER BY e.capability_key),'[]'::jsonb) INTO caps
        FROM sas.entitlement e WHERE e.tenant_id=NEW.tenant_id AND e.entitlement_source='OWNED_FULL';
    IF p->'capabilities' IS DISTINCT FROM caps OR EXISTS (SELECT FROM jsonb_array_elements_text(caps) k WHERE k IN ('A-01.01','E-10.02','G-02.05','I-06.07')) THEN
        RAISE EXCEPTION 'completed receipt capabilities do not match the actual entitlements or include a held capability' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- F2
DROP TRIGGER immutable_native_receipt ON ops.command_receipt;
CREATE TRIGGER immutable_native_receipt_update BEFORE UPDATE ON ops.command_receipt
    FOR EACH ROW WHEN (OLD.state='COMPLETED' OR NEW.state='COMPLETED'
                       OR OLD.action_key IN ('RequestAction','ReviewAction','ProvisionTenant')
                       OR NEW.action_key IN ('RequestAction','ReviewAction','ProvisionTenant'))
    EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_native_receipt_delete BEFORE DELETE ON ops.command_receipt
    FOR EACH ROW WHEN (OLD.state='COMPLETED' OR OLD.action_key IN ('RequestAction','ReviewAction','ProvisionTenant'))
    EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_command_receipt_history BEFORE TRUNCATE ON ops.command_receipt
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_occurrence_history BEFORE TRUNCATE ON ops.occurrence
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
