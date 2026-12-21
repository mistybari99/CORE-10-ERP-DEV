-- Root approval settings. No invitation, grant, approval or promotion is implied by registration.
CREATE FUNCTION api.ui_approval_subjects(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS TABLE(action_key text,subject_kind text,registered boolean,as_of timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE old_context text:=current_setting('c10.aud_tenant',true);
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF NOT api._ui_owner_reads(p_subject,p_tenant,p_scope) THEN
        PERFORM api._prove(p_subject,p_tenant,p_scope,'approval_settings.register_action');
    END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT g.action_key,g.subject_kind,k.action_key IS NOT NULL,statement_timestamp()
        FROM iam.grantable_action g
        LEFT JOIN pol.action_subject_kind k ON k.tenant_id=p_tenant AND k.action_key=g.action_key
       WHERE g.state='SUPPORTED' AND (k.action_key IS NULL OR k.subject_kind=g.subject_kind)
         AND EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                     WHERE n.nspname='api' AND p.proname=g.handler)
       ORDER BY g.action_key;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
END $$;
ALTER FUNCTION api.ui_approval_subjects(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_approval_subjects(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_approval_subjects(text,uuid,uuid) TO c10_app_writer;
