-- 132 (PROVISIONAL file number; lane L4, C10-CONNECT; K-3 slice B02-H2136-OWNER-STEP-NAMED). The one-time step of 131 names its workspaces.
-- Found by C10-REVIEW-2 on #436 (8058186628): iam.record_preview_owner_workspaces takes every ACTIVE workspace where the Owner of the preview is a
-- current root member. Another customer's workspace where he is only staff would be recorded as his, and that customer would lose the reads of his own
-- workspace. On Protected DEV this was right, because only three workspaces existed. From here on the step knows exactly the two it was written for,
-- by the key they were set up with: setup-demo-foods and setup-demo-traders. Nothing is recorded, changed or removed by this migration.
-- A workspace that is set up later under another principal is not inferred: whatever sets it up calls iam.record_workspace_owner(tenant, principal,
-- reason) itself, as the database owner.
-- The rule of 131 (iam.workspace_owner, api._ui_owner_reads, api.support_grants) stays as it is. The prior body is checked by its hash first.
DO $$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('iam.record_preview_owner_workspaces()'))
       IS DISTINCT FROM 'bf4aaf0be25c5b3725b2f297025250f0a8aea9ceeac98567201b611e6b266db5' THEN
        RAISE EXCEPTION '132 base differs from the reviewed 131 body of iam.record_preview_owner_workspaces' USING ERRCODE='55000'; END IF;
END $$;

CREATE OR REPLACE FUNCTION iam.record_preview_owner_workspaces() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE me uuid; t uuid; n integer := 0;
BEGIN
    IF foundation.live_synthetic_marker() IS NULL OR (SELECT count(*) FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE')<>1 THEN RETURN 0; END IF;
    SELECT iam.workspace_owner(x.id) INTO me FROM sas.tenant x WHERE x.setup_key='demo-preview-owner' AND x.state='ACTIVE';
    FOR t IN SELECT x.id FROM iam.principal p JOIN sas.tenant x ON x.state='ACTIVE' JOIN iam.scope_registry r ON r.tenant_id=x.id AND r.scope_kind='TENANT'
              CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,x.id,r.id) m WHERE p.id=me AND m.principal_id=p.id
               AND x.setup_key IN ('setup-demo-foods','setup-demo-traders') ORDER BY x.id LOOP
        IF iam.record_workspace_owner(t, me, 'Center H-21.37 (1): the Owner of the preview owns every workspace of his account') THEN n := n+1; END IF;
    END LOOP;
    RETURN n;
END $$;
