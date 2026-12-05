-- CR-B02-MC-OWNER-PREVIEW-USABILITY-01 / CR-B02-MC-DEMO-READY-HANDOFF-02: read-only discoverability contracts for the Owner preview.
-- Nothing here writes, grants or widens authority. Each function answers only for the verified subject (the server passes the subject it
-- verified from the provider session) and only about tenants/scopes where that subject already holds a CURRENT root membership.

-- The subject's current workspaces with display labels: the same rows as api.workspaces plus the tenant's own name and scope kind.
CREATE FUNCTION api.workspace_overview(p_subject text) RETURNS TABLE (tenant_id uuid, scope_id uuid, tenant_name text, scope_kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    RETURN QUERY SELECT w.tenant_id, w.scope_id, t.name::text, s.scope_kind::text
      FROM api.workspaces(p_subject) w
      JOIN sas.tenant t ON t.id=w.tenant_id
      JOIN iam.scope_registry s ON s.tenant_id=w.tenant_id AND s.id=w.scope_id
     ORDER BY t.name, w.scope_id;
END $$;

-- Registered approval-settings actions of one workspace. Gated exactly like api.action_subject_kind: any current settings authority.
-- VOLATILE like every live reader since migration 036 (B1): the query sees the snapshot taken after the authority barrier.
CREATE FUNCTION api.settings_actions(p_subject text, p_tenant uuid, p_scope uuid) RETURNS TABLE (action_key text, subject_kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT k.action_key::text, k.subject_kind::text FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant ORDER BY k.action_key;
END $$;

-- Which settings/workflow actions the subject itself currently holds in this workspace (to show or hide controls only; every write is
-- still re-authorized by its own api.* function). Same gate as above; reports only the caller's own facts.
CREATE FUNCTION api.settings_capabilities(p_subject text, p_tenant uuid, p_scope uuid) RETURNS TABLE (action_key text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT a FROM unnest(ARRAY['approval_settings.read','approval_settings.propose','approval_settings.withdraw','approval_settings.publish',
        'approval_settings.adopt','approval_settings.register_action','approval_settings.revoke','approval_settings.resume',
        'RegisterRuleDefinition','PublishPolicy','ReviewAction']) AS a
      WHERE iam.root_grant_fact(p_subject,p_tenant,p_scope,a)='ROOT_ALLOW_FACT' ORDER BY a;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('workspace_overview','settings_actions','settings_capabilities') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer',r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer, c10_app_reader',r.sig);
    END LOOP;
END $$;
