-- 112: B03 catch-up Q-D-060-C168 (MC04 final ruling 2026-12-11 section 3 Q-D: 060 C/168 ACCEPT-MODIFIED, BUILD-NOW S2-C168; card #117,
-- audit #114, H-17.2). C/168 PublishMasterAttribute 0.4 through the ACTUAL native 052 review-bound request; no _adopt_request bypass.
--   * api.publish_master_attribute (060 stub: validate, then 55000 ATTRIBUTE_PUBLICATION_HELD) is replaced by the writer, built the way 084
--     api.define_fiscal_period is: the approval is the B02 typed request route (C/5 RequestAction with requested_payload = the request without
--     review_id, C/7 ReviewAction by independent reviewers to the policy quorum); the writer names the final APPROVE decision (review_id) and
--     adopts that request inside its own transaction (api._adopt_request: the requester only, the exact approved payload digest, once), then
--     writes ONE immutable mdm.attribute_version. Receipt (COMMITTED, the adoption), consumption and audit are one transaction with the row.
--   * Immutable attribute / version / effective interval: a publication never changes an earlier one. For one (attribute schema, scope) the
--     versions are numbered 1, 2, ... in publication order and each later one starts strictly after the one before it, so each version is in
--     force over [effective_from, the next version's effective_from). 060's UNIQUE (tenant_id, attribute_schema_id, scope_id) (one version
--     ever) becomes UNIQUE (tenant_id, attribute_schema_id, scope_id, version) plus UNIQUE (..., effective_from); effective_from is not
--     back-dated (23514 effective_time_not_live, as RegisterParty).
--   * Supported branch only: the schema must be ACTIVE in the tenant, its entity_kind must be the request's subject_kind, the request scope
--     must be the schema's own scope and the typed request's scope (the authority is minted there), and effective_from must not precede the
--     schema's effective_from. Anything else refuses with nothing written.
--   * DEMO (live synthetic marker) only, as every B03/B04 catch-up producer (084 s13, s8 DEMO-ENV-r1): 060's re-entry list names "a consumer
--     of mdm.attribute_version outside the synthetic context", and none exists, so a row is written only under a live synthetic isolation
--     context (55000 ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY otherwise) and carries synthetic_marker_id; the definer sees rows only while that
--     marker is live (as fin.fiscal_period). A real attribute publication is Operational Activation.
--   * 060's physical hold CHECK attribute_version_unadmitted is dropped; the producer guard now admits mdm.attribute_version only for
--     c10_definer under the live marker (direct owner inserts stay 55000).
--   * Registry: K-1 PublishMasterAttribute HELD (060) -> SUPPORTED (handler_migration 112), K-5 MANDATORY. iam.grantable_action is append-only
--     (048 preserve_grantable_action). Control ruling K-130 (2026-12-20, D-04): this first migration that needs the move adds the ONE
--     standard path every later engine migration (E1-E8, W1-W4) calls; no migration disables the trigger directly:
--       iam._promote_grantable_action(action, expected handler, from migration, to migration) moves exactly one row from HELD to SUPPORTED
--       (never back, never a handler or subject_kind change), checks the row count is 1, disables preserve_grantable_action only around
--       that one UPDATE and enables it again in the same transaction, and appends one row to iam.grantable_action_history. SECURITY
--       INVOKER, owned by the migration owner, EXECUTE revoked from PUBLIC and every c10_ role but its owner (none grants anon, authenticated or service_role; only the table owner
--       can run its ALTER).
--       iam.grantable_action_history is append-only (its own preserve trigger), REVOKE ALL FROM PUBLIC, SELECT to c10_definer; forced row
--       security with one definer read policy (tests/database.sql: every data table; K-130 said RLS-free, this is the stricter form).
--   * Not built here (disclosed): the e21r changed branch keyed by attribute key (060 re-entry text) stays with its package, so a schema
--     row that a later revision of the same (tenant, scope, entity_kind, attribute_key) has superseded at the publication's effective_from
--     is still accepted (DEMO only; versions are numbered per schema row); no reader of mdm.attribute_version is added.
-- Replaces api.publish_master_attribute (060; CREATE OR REPLACE, same signature, owner and grants) and mdm.guard_b03_mdm_insert (060), each from
-- its latest definition, every other branch kept.

DO $$ BEGIN
    IF to_regclass('mdm.attribute_version') IS NULL OR to_regclass('pol.attribute_schema') IS NULL OR to_regclass('pol.review_decision') IS NULL
       OR to_regprocedure('api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regclass('foundation.synthetic_isolation_marker') IS NULL OR to_regprocedure('api.publish_master_attribute(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION '112 requires 044, 052, 055, 060 and 084' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM mdm.attribute_version) THEN
        RAISE EXCEPTION '112 expects mdm.attribute_version empty (060 held it physically)' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.grantable_action WHERE action_key='PublishMasterAttribute' AND state='HELD' AND handler_migration='060') THEN
        RAISE EXCEPTION '112 expects K-1 PublishMasterAttribute HELD from 060' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. T/236 mdm.attribute_version: admitted (DEMO), versioned
ALTER TABLE mdm.attribute_version DROP CONSTRAINT attribute_version_unadmitted;
ALTER TABLE mdm.attribute_version DROP CONSTRAINT attribute_version_tenant_id_attribute_schema_id_scope_id_key;
ALTER TABLE mdm.attribute_version
    ADD COLUMN synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    ADD CONSTRAINT attribute_version_first_is_one CHECK (version >= 1),
    ADD CONSTRAINT attribute_version_number UNIQUE (tenant_id, attribute_schema_id, scope_id, version),
    ADD CONSTRAINT attribute_version_start UNIQUE (tenant_id, attribute_schema_id, scope_id, effective_from);
CREATE INDEX attribute_version_marker ON mdm.attribute_version(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. producer guard (060 body, attribute_version branch changed)
CREATE OR REPLACE FUNCTION mdm.guard_b03_mdm_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME = 'party_contact' THEN
        RAISE EXCEPTION 'HELD: CONTACT_CONSENT_HELD: mdm.party_contact has no producer in B03 (MC04 C1 FE-081: consent-required contact processing); re-entry B05 canonical consent and policy, or a lawful policy proving consent not required for a minimized internal contact (OD-A4)'
            USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'attribute_version' AND current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_VERSION_PRODUCER_ONLY: mdm.attribute_version is produced only by the native PublishMasterAttribute writer (api.publish_master_attribute, an adopted 052 typed request) under the live synthetic marker (112, MC04 final ruling 2026-12-11 Q-D)'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B03 S2 writer api.register_party', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mdm.guard_b03_mdm_insert() FROM PUBLIC;

-- ---------------------------------------------------------------- 3. RLS: the definer writes and reads only under the live marker
GRANT INSERT ON mdm.attribute_version TO c10_definer;
DROP POLICY c10_definer_select ON mdm.attribute_version;
CREATE POLICY c10_definer_select ON mdm.attribute_version FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON mdm.attribute_version FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());

-- ---------------------------------------------------------------- 4. C/168 PublishMasterAttribute 0.4 (the writer)
-- Request: attribute_schema_id, subject_kind, scope_id, effective_from (strict ISO-8601 with an explicit offset), review_id (the final
-- APPROVE of a typed PublishMasterAttribute request whose requested_payload is exactly the request without review_id). Result: subject_ref
-- (the attribute version id), state ACTIVE, evidence_ids [] (no evidence is bound by C/168), the COMMITTED receipt, the audit seq, replayed.
CREATE OR REPLACE FUNCTION api.publish_master_attribute(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, evidence_ids jsonb, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ts constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        q jsonb := p_request; ok boolean; ef timestamptz; mk uuid; eff jsonb; dg char(64); h char(64); d pol.review_decision; r pol.action_request;
        sch pol.attribute_schema; w record; prior ops.command_receipt; a record; s bigint; at timestamptz; nv bigint; last_from timestamptz;
        vid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND q ?& ARRAY['attribute_schema_id','subject_kind','scope_id','effective_from','review_id']
          AND q - ARRAY['attribute_schema_id','subject_kind','scope_id','effective_from','review_id'] = '{}'::jsonb
          AND NOT EXISTS (SELECT FROM jsonb_each(q) x WHERE jsonb_typeof(x.value) <> 'string')
          AND (q->>'attribute_schema_id') COLLATE "C" ~ uu AND (q->>'scope_id') COLLATE "C" ~ uu AND (q->>'review_id') COLLATE "C" ~ uu
          AND q->>'subject_kind' IN ('mdm.party','mdm.item_variant') AND (q->>'effective_from') COLLATE "C" ~ ts;
    IF ok THEN BEGIN ef := (q->>'effective_from')::timestamptz; ok := isfinite(ef); EXCEPTION WHEN OTHERS THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'attribute_publication_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY: PublishMasterAttribute writes mdm.attribute_version only under a live synthetic isolation context (DEMO, 112; no consumer of mdm.attribute_version exists outside the synthetic context, 060 re-entry); a real attribute publication is Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    eff := q - 'review_id';
    dg := api._payload_hash(eff);
    h := api._payload_hash(jsonb_build_object('action','PublishMasterAttribute','tenant_id',p_tenant,'request',q));
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=(q->>'review_id')::uuid;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=d.request_id;
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- unknown = not adoptable by this caller
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, r.scope_id, 'PublishMasterAttribute');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishMasterAttribute');
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.attribute_version.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishMasterAttribute',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.request_ref IS DISTINCT FROM r.id OR prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'attribute_version_id')::uuid, 'ACTIVE'::text, '[]'::jsonb, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE (x.tenant_id,x.subject_table,x.subject_id,x.action_key)
                 =(p_tenant,'mdm.attribute_version',(prior.result_projection->>'attribute_version_id')::uuid,'PublishMasterAttribute')), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
    -- An adopted approval is spent: refuse it before any domain check, so a reuse reads as a reuse.
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    -- supported branch only
    SELECT * INTO sch FROM pol.attribute_schema x WHERE x.tenant_id = p_tenant AND x.id = (q->>'attribute_schema_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'attribute_schema_unknown' USING ERRCODE='23503'; END IF;
    IF sch.state <> 'ACTIVE' OR sch.entity_kind <> q->>'subject_kind' OR sch.scope_id <> (q->>'scope_id')::uuid OR r.scope_id <> (q->>'scope_id')::uuid
       OR ef < sch.effective_from THEN
        RAISE EXCEPTION 'attribute_publication_branch_unsupported' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    IF ef < date_trunc('second', at) THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.attribute_version:'||p_tenant::text||':'||sch.id::text||':'||(q->>'scope_id'), 0));
    SELECT max(x.version), max(x.effective_from) INTO nv, last_from FROM mdm.attribute_version x
     WHERE x.tenant_id = p_tenant AND x.attribute_schema_id = sch.id AND x.scope_id = (q->>'scope_id')::uuid;
    IF last_from IS NOT NULL AND ef <= last_from THEN RAISE EXCEPTION 'attribute_version_not_after_previous' USING ERRCODE='23514'; END IF;
    nv := coalesce(nv, 0) + 1;
    -- the adoption: the requester only, the exact approved payload, once (receipt COMMITTED, consumption, request ADOPTED, audit)
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'PublishMasterAttribute', r.version, r.payload_hash::text, dg, ARRAY[vid],
        jsonb_build_object('attribute_version_id',vid,'request_hash',h,'effect_digest',dg,'version',nv), p_idempotency_key);
    INSERT INTO mdm.attribute_version (id,tenant_id,occurrence_id,version,created_at,state,attribute_schema_id,subject_kind,scope_id,effective_from,
                                       review_id,synthetic_marker_id)
      VALUES (vid,p_tenant,NULL,nv,at,'ACTIVE',sch.id,q->>'subject_kind',(q->>'scope_id')::uuid,ef,d.id,mk);
    s := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'PublishMasterAttribute', 'mdm.attribute_version', vid, h);
    RETURN QUERY SELECT vid, 'ACTIVE'::text, '[]'::jsonb, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. registry: the standard HELD -> SUPPORTED path (K-130), then K-1 and K-5
CREATE TABLE iam.grantable_action_history (
    action_key text PRIMARY KEY REFERENCES iam.grantable_action(action_key) ON DELETE RESTRICT,
    from_state text NOT NULL CHECK (from_state = 'HELD'),
    to_state text NOT NULL CHECK (to_state = 'SUPPORTED'),
    from_migration text NOT NULL CHECK (from_migration COLLATE "C" ~ '^[0-9]{3}$'),
    to_migration text NOT NULL CHECK (to_migration COLLATE "C" ~ '^[0-9]{3}$'),
    promoted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (to_migration > from_migration)
);
REVOKE ALL ON iam.grantable_action_history FROM PUBLIC;
GRANT SELECT ON iam.grantable_action_history TO c10_definer;
-- tests/database.sql: every data table has forced row security; the history is tenant-free, so the definer reads every row
ALTER TABLE iam.grantable_action_history ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY c10_definer_select ON iam.grantable_action_history FOR SELECT TO c10_definer USING (true);
CREATE TRIGGER preserve_grantable_action_history BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.grantable_action_history
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

CREATE FUNCTION iam._promote_grantable_action(p_action text, p_expected_handler text, p_from_migration text, p_to_migration text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
    IF p_action IS NULL OR p_expected_handler IS NULL OR p_from_migration IS NULL OR p_to_migration IS NULL
       OR p_from_migration COLLATE "C" !~ '^[0-9]{3}$' OR p_to_migration COLLATE "C" !~ '^[0-9]{3}$' OR p_to_migration <= p_from_migration THEN
        RAISE EXCEPTION 'grantable_action_promotion_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid='iam.grantable_action'::regclass AND t.tgname='preserve_grantable_action' AND t.tgenabled='O') THEN
        RAISE EXCEPTION 'grantable_action_guard_not_enabled' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=p_action AND g.state='HELD' AND g.handler=p_expected_handler
                   AND g.handler_migration=p_from_migration) THEN
        RAISE EXCEPTION 'grantable_action_not_held: %', p_action USING ERRCODE='55000'; END IF;
    ALTER TABLE iam.grantable_action DISABLE TRIGGER preserve_grantable_action;
    UPDATE iam.grantable_action SET state='SUPPORTED', handler_migration=p_to_migration
     WHERE action_key=p_action AND state='HELD' AND handler=p_expected_handler AND handler_migration=p_from_migration;
    GET DIAGNOSTICS n = ROW_COUNT;
    ALTER TABLE iam.grantable_action ENABLE TRIGGER preserve_grantable_action;
    IF n <> 1 THEN RAISE EXCEPTION 'grantable_action_promotion_count: expected 1, moved %', n USING ERRCODE='55000'; END IF;
    INSERT INTO iam.grantable_action_history (action_key, from_state, to_state, from_migration, to_migration)
         VALUES (p_action, 'HELD', 'SUPPORTED', p_from_migration, p_to_migration);
END $$;
REVOKE ALL ON FUNCTION iam._promote_grantable_action(text,text,text,text) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
    FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'c10\_%' AND oid <> (SELECT proowner FROM pg_proc WHERE oid = 'iam._promote_grantable_action(text,text,text,text)'::regprocedure) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION iam._promote_grantable_action(text,text,text,text) FROM %I', r);
    END LOOP;
END $$;

SELECT iam._promote_grantable_action('PublishMasterAttribute', 'publish_master_attribute', '060', '112');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('PublishMasterAttribute','MANDATORY','{publish_master_attribute}','112','B03 catch-up C/168: an adopted typed NONMONETARY request (052), DEMO (live synthetic marker) only (MC04 final ruling 2026-12-11 Q-D)');
