-- M047 platform-owner support branch (DRAFT; CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01 left the platform-owner branch of
-- GrantSupport/RevokeSupport to this migration; CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01; CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01).
-- Sources (CP0025 02_COMMAND_DESIGN_CANDIDATE.json): /commands/101 GrantSupport, actor "platform owner or consented tenant administrator per
-- action", guard "Least privilege and expiry; audit every access; no magic admin bypass"; RevokeSupport (042 tenant branch, explicit,
-- immediate, final). Depends on 038 (support grant, access audit), 039 (isolation marker), 040 (verified subject), 042 (D1 support
-- lifecycle, revocation history, site close/pause revocation, support_access body) and 046 (synthetic platform authority resolver).
--
-- Branches of GrantSupport / RevokeSupport after this migration:
--   * Tenant-administrator branch (038/042): unchanged. api.grant_support / api.revoke_support, iam root authority grant + scope decision.
--   * Platform-owner branch (this migration): api.platform_grant_support / api.platform_revoke_support. The verified subject must hold an
--     ACTIVE, finite platform authority grant for the exact capability (GrantSupport / RevokeSupport) scoped to EXACTLY that tenant
--     (scope_kind TENANT, tenant_id = the target; a PLATFORM-wide grant is not enough: tenant-specific explicit authorization), issued under
--     the current head root ceremony, with root, key and grant classified SYNTHETIC under this database's live M039 marker. Without a live
--     marker (Protected DEV, production, a restored copy) the branch refuses uniformly and every platform-branch grant stops answering:
--     operational platform root trust stays HELD.
-- Floors kept for the platform branch exactly as for the tenant branch: D1 must be configured (no default), the grant binds the D1 version
-- in force, 72-hour maximum, no self-grant, ACTIVE support principal, current scope of THIS tenant, ACTIVE site, the tenant's own consent
-- evidence, idempotency per tenant key + payload hash, every access audited, revocation explicit/immediate/final, site close/pause revoke it.
-- Use-time: a platform-branch grant answers only while ITS platform grant is still current for that tenant (revoked, expired, superseded head
-- ceremony, dead marker, inactive principal -> GRANTER_AUTHORITY_ENDED); a later re-grant does not revive it.
-- Uniform refusal: any failure to resolve platform authority for the named tenant is the same 42501 'authority held', judged before anything
-- about the tenant is read, so nothing distinguishes an unknown tenant, another tenant, a missing grant or a dead marker.
-- Mutual revocation (disclosed): the tenant branch (api.revoke_support) can revoke a platform-branch grant of its tenant (consent withdrawal),
-- and the platform branch can revoke any support grant of the ONE tenant its RevokeSupport grant names.
-- No configurable decision is added: the branch has no switch of its own (D1 governs both branches); no default is introduced.

-- 1. Branch columns. The tenant branch keeps both of its references NOT NULL through the branch check, so no tenant floor is weakened.
ALTER TABLE sas.support_grant
    ALTER COLUMN granter_authority_grant_id DROP NOT NULL,
    ALTER COLUMN authority_decision_id DROP NOT NULL,
    ADD COLUMN platform_grant_id uuid,
    ADD CONSTRAINT support_grant_one_branch CHECK (
        (platform_grant_id IS NULL AND granter_authority_grant_id IS NOT NULL AND authority_decision_id IS NOT NULL)
     OR (platform_grant_id IS NOT NULL AND granter_authority_grant_id IS NULL AND authority_decision_id IS NULL)),
    -- a platform-branch grant names a platform authority grant of the SAME tenant (TENANT scope: (tenant_id, id) is unique there)
    ADD CONSTRAINT support_grant_platform_fk FOREIGN KEY (tenant_id, platform_grant_id) REFERENCES sas.platform_authority_grant(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX support_grant_platform_fk ON sas.support_grant (tenant_id, platform_grant_id);

ALTER TABLE sas.support_revocation
    ALTER COLUMN authority_decision_id DROP NOT NULL,
    ADD COLUMN platform_grant_id uuid,
    ADD CONSTRAINT support_revocation_one_branch CHECK (
        (platform_grant_id IS NULL AND authority_decision_id IS NOT NULL)
     OR (platform_grant_id IS NOT NULL AND authority_decision_id IS NULL AND cause = 'CONSENT_WITHDRAWN')),
    ADD CONSTRAINT support_revocation_platform_fk FOREIGN KEY (tenant_id, platform_grant_id) REFERENCES sas.platform_authority_grant(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX support_revocation_platform_fk ON sas.support_revocation (tenant_id, platform_grant_id);

-- 2. Every writer: a platform-branch row is made by the holder of that exact, current, synthetic, tenant-scoped platform grant, now.
CREATE FUNCTION sas.require_platform_support_branch() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE actor uuid; at timestamptz; cap text;
BEGIN
    IF NEW.platform_grant_id IS NULL THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME = 'support_grant' THEN
        actor := to_jsonb(NEW)->>'granted_by'; at := (to_jsonb(NEW)->>'created_at')::timestamptz; cap := 'GrantSupport';
    ELSE
        actor := to_jsonb(NEW)->>'actor_id'; at := (to_jsonb(NEW)->>'revoked_at')::timestamptz; cap := 'RevokeSupport';
    END IF;
    IF at IS NULL OR at > clock_timestamp() OR at < clock_timestamp() - interval '5 seconds'
       OR NOT sas.synthetic_platform_grant_current(NEW.platform_grant_id, actor, cap, NEW.tenant_id, at) THEN
        RAISE EXCEPTION 'a platform-branch support record needs the current synthetic platform % grant for this tenant', cap USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_platform_support_branch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.require_platform_support_branch() TO c10_definer;
CREATE TRIGGER support_platform_branch BEFORE INSERT ON sas.support_grant FOR EACH ROW EXECUTE FUNCTION sas.require_platform_support_branch();
CREATE TRIGGER support_platform_branch BEFORE INSERT ON sas.support_revocation FOR EACH ROW EXECUTE FUNCTION sas.require_platform_support_branch();

-- 3. GrantSupport, platform-owner branch. Order: verified subject, READ COMMITTED, tenant-specific synthetic platform authority (uniform
-- refusal), shared authority barrier of the tenant, then exactly the 042 floors.
CREATE FUNCTION api.platform_grant_support(p_subject text, p_tenant uuid, p_support_principal uuid, p_support_scope uuid,
                                           p_expires_at timestamptz, p_consent_evidence uuid, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.support_grant; gid uuid:=gen_random_uuid(); at timestamptz; mode sas.support_lifecycle_setting; sc iam.scope_registry;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'GrantSupport', p_tenant);
    PERFORM pol.authority_barrier_shared(p_tenant);
    h := api._payload_hash(jsonb_build_object('action','GrantSupport','branch','PLATFORM','tenant_id',p_tenant,'support_principal_id',p_support_principal,
                                              'scope_id',p_support_scope,'expires_at',api._instant(p_expires_at),'consent_evidence_id',p_consent_evidence));
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_grant:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.granted_by <> a.actor_id OR prior.platform_grant_id IS NULL THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= at OR p_expires_at > at + interval '72 hours' THEN
        RAISE EXCEPTION 'support_expiry_outside_policy' USING ERRCODE='23514'; END IF;
    IF p_support_principal = a.actor_id THEN RAISE EXCEPTION 'support_self_grant' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=p_support_principal AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'support_principal_not_active' USING ERRCODE='23503'; END IF;
    IF NOT api._support_scope_current(p_tenant, p_support_scope) THEN
        RAISE EXCEPTION 'support_scope_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_support_scope;
    IF sc.scope_kind='SITE' AND org.site_state(p_tenant, sc.site_id, at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'support_site_not_active' USING ERRCODE='23514'; END IF;
    PERFORM api._tenant_artifact(p_tenant, p_consent_evidence);
    mode := sas.support_lifecycle_at(p_tenant, at);
    IF mode.id IS NULL THEN RAISE EXCEPTION 'support_lifecycle_not_configured' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
                                   granter_authority_grant_id,authority_decision_id,platform_grant_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
      VALUES (gid,p_tenant,1,at,at,p_support_principal,p_support_scope,p_consent_evidence,p_expires_at,'ACTIVE',a.actor_id,NULL,NULL,a.grant_id,
              p_idempotency_key,h,mode.id,mode.suspension_mode);
    RETURN QUERY SELECT gid, false;
END $$;

-- 4. RevokeSupport, platform-owner branch: explicit, immediate (exclusive barrier before any shared one), final, idempotent.
CREATE FUNCTION api.platform_revoke_support(p_subject text, p_tenant uuid, p_support_grant uuid, p_reason text, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, revocation_id uuid, revoked_at timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); rs text; prior sas.support_revocation; rid uuid:=gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- authority first (uniform refusal; an unauthorized caller never takes the tenant's barrier), then the exclusive barrier, then authority
    -- again: judged after any wait behind in-flight readers.
    PERFORM api._synthetic_platform_actor(p_subject, 'RevokeSupport', p_tenant);
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO a FROM api._synthetic_platform_actor(p_subject, 'RevokeSupport', p_tenant);
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','RevokeSupport','branch','PLATFORM','tenant_id',p_tenant,'support_grant_id',p_support_grant,'reason',rs));
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_revocation:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_revocation v WHERE v.tenant_id=p_tenant AND v.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> a.actor_id OR prior.platform_grant_id IS NULL THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.support_grant_id, prior.id, prior.revoked_at, true; RETURN;
    END IF;
    IF p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE='23514'; END IF;
    IF rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'support_revocation_reason_required' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.id=p_support_grant) THEN
        RAISE EXCEPTION 'support_grant_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=p_tenant AND v.support_grant_id=p_support_grant) THEN
        RAISE EXCEPTION 'support_grant_already_revoked' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,reason,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,platform_grant_id,
                                        revoked_at,idempotency_key,payload_hash)
      VALUES (rid,p_tenant,p_support_grant,'CONSENT_WITHDRAWN',rs,NULL,NULL,a.actor_id,NULL,a.grant_id,at,p_idempotency_key,h);
    RETURN QUERY SELECT p_support_grant, rid, at, false;
END $$;

-- 5. support_access (042 body): a platform-branch grant answers only while its own platform grant is current for this tenant.
CREATE OR REPLACE FUNCTION api.support_access(p_subject text, p_tenant uuid, p_scope uuid, p_purpose text)
 RETURNS TABLE(allowed boolean, support_grant_id uuid, audit_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE pid uuid; sc uuid; gr sas.support_grant; first_id uuid; revoked_id uuid; allowed_id uuid; code text; groot uuid; site uuid;
        aid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_purpose IS NULL OR char_length(p_purpose) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'support_purpose_required' USING ERRCODE='23514'; END IF;
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.authority_barrier_shared(p_tenant);
    at := clock_timestamp();
    SELECT p.id INTO pid FROM iam.principal p WHERE p.auth_subject=p_subject AND p.state='ACTIVE';
    IF pid IS NULL OR NOT EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.support_principal_id=pid) THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    SELECT r.id, CASE WHEN r.scope_kind='SITE' THEN r.site_id END INTO sc, site FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    SELECT x.id INTO first_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
       AND x.state='ACTIVE' AND x.expires_at > at
       AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
     ORDER BY x.expires_at DESC, x.id LIMIT 1;
    IF first_id IS NULL THEN
        SELECT x.id INTO revoked_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
           AND x.expires_at > at AND EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
         ORDER BY x.expires_at DESC, x.id LIMIT 1;
        code := CASE WHEN revoked_id IS NOT NULL THEN 'REVOKED'
                     WHEN EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid) THEN 'EXPIRED'
                     ELSE 'OUT_OF_SCOPE' END;
    ELSIF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN code := 'TENANT_NOT_ACTIVE';
    ELSIF NOT api._support_scope_current(p_tenant, sc) THEN code := 'SCOPE_NOT_CURRENT';
    ELSIF site IS NOT NULL AND org.site_state(p_tenant, site, at) IS DISTINCT FROM 'ACTIVE' THEN code := 'SITE_PAUSED';
    ELSE
        code := 'GRANTER_AUTHORITY_ENDED';
        FOR gr IN SELECT x.* FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
                     AND x.state='ACTIVE' AND x.expires_at > at
                     AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
                   ORDER BY x.expires_at DESC, x.id LOOP
            IF gr.platform_grant_id IS NOT NULL THEN
                IF sas.synthetic_platform_grant_current(gr.platform_grant_id, gr.granted_by, 'GrantSupport', p_tenant, at) THEN
                    code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
                END IF;
            ELSE
                SELECT d.scope_id INTO groot FROM iam.scope_decision d WHERE d.tenant_id=gr.tenant_id AND d.id=gr.authority_decision_id;
                IF groot IS NOT NULL AND api._support_granter_current(p_tenant, gr.granted_by, gr.granter_authority_grant_id, groot) THEN
                    code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
                END IF;
            END IF;
        END LOOP;
    END IF;
    INSERT INTO sas.support_access_audit (id,tenant_id,scope_id,support_principal_id,support_grant_id,purpose,allowed,reason_code,observed_at)
      VALUES (aid,p_tenant,sc,pid,coalesce(allowed_id, first_id, revoked_id),p_purpose,code='ACTIVE_GRANT',code,at);
    RETURN QUERY SELECT code='ACTIVE_GRANT', allowed_id, aid;
END $$;

-- 6. Ownership and grants (support_access keeps its ACL; the new writers get exactly theirs).
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('platform_grant_support','platform_revoke_support') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
