-- C8 synthetic scope history only. Scheduled versions do not prove current configuration.
CREATE FUNCTION api.ui_tracking_versions(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    owner_read boolean;
    root_owner boolean;
    selected iam.scope_registry;

    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    IF NOT owner_read THEN
        PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,'EnableTracking');
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO selected FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    root_owner:=owner_read AND selected.scope_kind='TENANT';
    WITH history AS (
        SELECT v.id AS tracking_version_id,v.scope_id,v.dimension_key AS dimension,v.mode,v.version,
               v.policy_version_id,v.preview_id,v.effective_from,v.effective_to,v.created_at
          FROM pol.tracking_version v
         WHERE v.tenant_id=p_tenant AND (root_owner OR v.scope_id=p_scope)
           AND v.selector_kind='SCOPE' AND v.created_at<=stamp
         ORDER BY v.created_at DESC,v.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM history),
        'rows',coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC,h.tracking_version_id),'[]'::jsonb))
      INTO result FROM (SELECT * FROM history ORDER BY created_at DESC,tracking_version_id LIMIT 200) h;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_tracking_versions(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_tracking_versions(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_tracking_versions(text,uuid,uuid) TO c10_app_writer;
