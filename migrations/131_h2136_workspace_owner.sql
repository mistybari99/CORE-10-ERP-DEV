-- 131 (PROVISIONAL file number; Center H-21.36 (1), H-21.37 (1); Owner E-123; K-3 slice B02-H2136-WORKSPACE-OWNER): who the Owner of a workspace is.
-- Found by control on canonical 5c8bd08: 114 api._ui_owner_reads takes the principal a workspace was set up for (sas.tenant.bootstrap_principal_id)
-- as its Owner. A workspace of the Owner's account that was set up under another principal therefore refuses him ('authority held', HTTP 403).
-- Now the Owner of a workspace is written down:
--   * iam.workspace_owner: append-only, one row per statement "this principal owns this workspace", with the reason, the database login and the time.
--     The newest row of a workspace counts. Without a row it is the first owner named when the workspace was provisioned, as until now.
--   * a workspace with a row knows one Owner only: whoever set it up no longer reads as its Owner.
--   * nothing is worked out from membership: staff are members at the root too, and the Owner of one workspace can be staff in another.
-- The support read (047 api.support_grants) gets the same rule; it had been left out of 114, so the Owner was refused there in every workspace.
-- Unchanged: the Owner still needs his own current root membership (048 iam._tenant_actor) and a current scope of this workspace (051); a read
-- gives no right to write; iam.first_owner_choice, provisioning and every command keep bootstrap_principal_id and their own action proofs.
-- Who writes a row: iam.record_workspace_owner, which no application role may execute; the database owner calls it (a migration or a reviewed
-- operator unit). It is for the synthetic environment only: without the live synthetic marker it is HELD, because a real customer's change of
-- owner needs a command with an approval, which does not exist yet.
-- The one-time fix of H-21.37 (1): on the armed Protected DEV preview the Owner is the principal of the one workspace 'demo-preview-owner'
-- (deploy/supabase/preview/bootstrap-owner.sql, which admits his sign-in only). Every other ACTIVE workspace where he is a current root member is
-- recorded as his. On any other database this step finds no such workspace and writes nothing.
-- Not solved here: a read that fails for another reason (HTTP 503). ui_my_requests already admits every root member.
DO $$ BEGIN
    IF to_regclass('iam.workspace_owner') IS NOT NULL OR to_regprocedure('iam.workspace_owner(uuid)') IS NOT NULL THEN
        RAISE EXCEPTION '131 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('api._ui_owner_reads(text,uuid,uuid)'))
       IS DISTINCT FROM '15f3e60f67d75d15fd477883e93b8a1eb6e0eb10810df3af2ffa440e9a8425ee' THEN
        RAISE EXCEPTION '131 base differs from the reviewed 114 body of api._ui_owner_reads' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('api.support_grants(text,uuid,uuid)'))
       IS DISTINCT FROM 'd80d343f1973e66f4ea50ea5bd4bf21b1ccdd1354eb2a3711df3d0413da57487' THEN
        RAISE EXCEPTION '131 base differs from the reviewed 047 body of api.support_grants' USING ERRCODE='55000'; END IF;
END $$;

CREATE TABLE iam.workspace_owner (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    seq integer NOT NULL CHECK (seq >= 1),
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    recorded_by text NOT NULL DEFAULT session_user,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (tenant_id, seq)
);
CREATE INDEX workspace_owner_principal ON iam.workspace_owner(principal_id);
ALTER TABLE iam.workspace_owner ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON iam.workspace_owner FROM PUBLIC;
CREATE TRIGGER preserve_row BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.workspace_owner FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
GRANT SELECT ON iam.workspace_owner TO c10_definer;
CREATE POLICY c10_definer_select ON iam.workspace_owner FOR SELECT TO c10_definer USING (true);

-- The one answer to "who owns this workspace"; NULL for an unknown one.
CREATE FUNCTION iam.workspace_owner(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT o.principal_id FROM iam.workspace_owner o WHERE o.tenant_id=t.id ORDER BY o.seq DESC LIMIT 1), t.bootstrap_principal_id)
      FROM sas.tenant t WHERE t.id=p_tenant
$$;
REVOKE ALL ON FUNCTION iam.workspace_owner(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION iam.workspace_owner(uuid) TO c10_definer;

-- true: a row was written; false: he already is the Owner.
CREATE FUNCTION iam.record_workspace_owner(p_tenant uuid, p_principal uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: WORKSPACE_OWNER_SYNTHETIC_ONLY: the owner of a workspace is recorded in the synthetic environment only' USING ERRCODE='55000'; END IF;
    PERFORM pol.take_authority_barrier(p_tenant);
    IF NOT EXISTS (SELECT FROM iam.principal p JOIN sas.tenant t ON t.id=p_tenant AND t.state='ACTIVE'
                     JOIN iam.scope_registry r ON r.tenant_id=t.id AND r.scope_kind='TENANT'
                    CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,t.id,r.id) m
                    WHERE p.id=p_principal AND m.principal_id=p.id) THEN
        RAISE EXCEPTION 'workspace_owner_not_a_current_member' USING ERRCODE='23514'; END IF;
    IF iam.workspace_owner(p_tenant)=p_principal THEN RETURN false; END IF;
    INSERT INTO iam.workspace_owner (id,tenant_id,seq,principal_id,reason)
      SELECT gen_random_uuid(), p_tenant, coalesce(max(o.seq),0)+1, p_principal, p_reason FROM iam.workspace_owner o WHERE o.tenant_id=p_tenant;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION iam.record_workspace_owner(uuid,uuid,text) FROM PUBLIC;

-- 114's rule with one change: the Owner is iam.workspace_owner, not the principal the workspace was set up for.
CREATE OR REPLACE FUNCTION api._ui_owner_reads(p_subject text, p_tenant uuid, p_scope uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL THEN RETURN false; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    RETURN EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a WHERE a.principal_id = iam.workspace_owner(p_tenant))
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, p_scope));
END $$;

-- api.support_grants (the support screen): the 047 body, plus the Owner. It is not named ui_*, so 114 left it out and it refused him everywhere.
CREATE OR REPLACE FUNCTION api.support_grants(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, branch text, support_principal_id uuid, scope_id uuid, actor_id uuid, created_at timestamptz, expires_at timestamptz,
               suspension_mode text, consent_id uuid, state text, ended_at timestamptz, end_cause text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ok boolean:=false; a text; at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    FOREACH a IN ARRAY ARRAY['GrantSupport','RevokeSupport'] LOOP
        BEGIN PERFORM api._prove(p_subject,p_tenant,p_scope,a); ok:=true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok AND iam.subject_verification_required() THEN ok := api._ui_owner_reads(p_subject, p_tenant, p_scope); END IF;
    IF NOT ok OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'GRANT'::text, g.id, CASE WHEN g.platform_grant_id IS NULL THEN 'TENANT' ELSE 'PLATFORM' END, g.support_principal_id, g.scope_id, g.granted_by,
             g.created_at, g.expires_at, g.suspension_mode, g.platform_consent_id,
             CASE WHEN v.id IS NOT NULL THEN 'REVOKED' WHEN g.expires_at <= at THEN 'EXPIRED' ELSE 'ACTIVE' END, v.revoked_at, v.cause
        FROM sas.support_grant g LEFT JOIN sas.support_revocation v ON v.tenant_id=g.tenant_id AND v.support_grant_id=g.id
       WHERE g.tenant_id=p_tenant
      UNION ALL
      SELECT 'CONSENT'::text, c.id, 'PLATFORM'::text, c.support_principal_id, c.support_scope_id, c.issued_by, c.created_at, c.max_expires_at, NULL::text, c.id,
             CASE WHEN x.id IS NOT NULL THEN 'WITHDRAWN' WHEN u.id IS NOT NULL THEN 'USED' WHEN c.max_expires_at <= at THEN 'EXPIRED'
                  WHEN NOT api._support_granter_current(c.tenant_id, c.issued_by, c.issuer_authority_grant_id, c.root_scope_id) THEN 'ISSUER_AUTHORITY_ENDED'
                  ELSE 'OPEN' END,
             x.withdrawn_at, CASE WHEN x.id IS NOT NULL THEN 'WITHDRAWN' END
        FROM sas.platform_support_consent c
        LEFT JOIN sas.platform_support_consent_withdrawal x ON x.tenant_id=c.tenant_id AND x.consent_id=c.id
        LEFT JOIN sas.support_grant u ON u.tenant_id=c.tenant_id AND u.platform_consent_id=c.id
       WHERE c.tenant_id=p_tenant
      ORDER BY 1 DESC, 7, 2;
END $$;

-- The one-time fix (H-21.37 (1)), kept as a function so that its test runs exactly these statements. Returns how many workspaces it recorded.
CREATE FUNCTION iam.record_preview_owner_workspaces() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE me uuid; t uuid; n integer := 0;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL OR (SELECT count(*) FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE')<>1 THEN RETURN 0; END IF;
    SELECT iam.workspace_owner(x.id) INTO me FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE';
    FOR t IN SELECT x.id FROM iam.principal p JOIN sas.tenant x ON x.state='ACTIVE' JOIN iam.scope_registry r ON r.tenant_id=x.id AND r.scope_kind='TENANT'
              CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,x.id,r.id) m WHERE p.id=me AND m.principal_id=p.id ORDER BY x.id LOOP
        IF iam.record_workspace_owner(t, me, 'Center H-21.37 (1): the Owner of the preview owns every workspace of his account') THEN n := n+1; END IF;
    END LOOP;
    RETURN n;
END $$;
REVOKE ALL ON FUNCTION iam.record_preview_owner_workspaces() FROM PUBLIC;
DO $$ BEGIN RAISE NOTICE '131: % workspace(s) recorded for the Owner of the preview', iam.record_preview_owner_workspaces(); END $$;
