-- Read pack membership before and after retirement. Required methods are never pack members.
-- Returns {as_of, complete, rows}: the read's own time (H-21.5), at most 500 rows, and whether that is all of them.
CREATE FUNCTION api.ui_pack_assignments(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    previous text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF NOT coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false) THEN
        PERFORM api._prove(p_subject,p_tenant,p_scope,'RetirePack');
    END IF;
    PERFORM api._aud_context(p_tenant);
    WITH found AS (
      SELECT a.id AS assignment_id,a.business_id,m.pack_member_id,k.pack_key,m.action_key,
             pro.assignment_state(p_tenant,a.id) AS assignment_state,a.valid_from,a.valid_to
      FROM pro.capability_assignment a
      JOIN pro.activation_method_member m ON (m.tenant_id,m.id)=(a.tenant_id,a.activation_method_member_id)
      JOIN pro.activation_pack_member pm ON (pm.tenant_id,pm.id)=(a.tenant_id,m.pack_member_id)
      JOIN pro.pack_version k ON (k.tenant_id,k.id)=(pm.tenant_id,pm.pack_version_id)
      WHERE a.tenant_id=p_tenant
      ORDER BY a.business_id,m.pack_member_id,m.action_key,a.id LIMIT 501
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=500 FROM found),
        'rows',coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.business_id,f.pack_member_id,f.action_key,f.assignment_id),'[]'::jsonb))
      INTO result
      FROM (SELECT * FROM found ORDER BY business_id,pack_member_id,action_key,assignment_id LIMIT 500) f;
    PERFORM set_config('c10.aud_tenant',coalesce(previous,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_pack_assignments(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_pack_assignments(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_pack_assignments(text,uuid,uuid) TO c10_app_writer;
