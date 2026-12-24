-- 043 is a tenant-root setting. No row means no configured mode, with initial sequence zero.
CREATE FUNCTION api.ui_business_reactivation(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
        THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT api._ui_owner_reads(p_subject,p_tenant,p_scope) THEN
        PERFORM api._prove(p_subject,p_tenant,p_scope,'ConfigureBusinessReactivation');
    END IF;
    PERFORM api._aud_context(p_tenant);
    WITH businesses AS (
        SELECT b.id,b.name,c.id AS setting_id,c.mode,coalesce(c.seq,0) AS seq,c.recorded_at,
               row_number() OVER (ORDER BY b.name,b.id) AS n
          FROM org.business b LEFT JOIN LATERAL (
             SELECT s.id,s.seq,s.mode,s.recorded_at FROM pro.business_reactivation_setting s
              WHERE s.tenant_id=b.tenant_id AND s.business_id=b.id AND s.recorded_at<=stamp
              ORDER BY s.seq DESC LIMIT 1
          ) c ON true
         WHERE b.tenant_id=p_tenant AND b.created_at<=stamp
         ORDER BY b.name,b.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',count(*)<=200,
        'rows',coalesce(jsonb_agg(jsonb_build_object('business_id',id,'business_label',name,'mode',mode,
            'setting_id',setting_id,'expected_seq',seq,'recorded_at',recorded_at) ORDER BY n)
            FILTER (WHERE n<=200),'[]'::jsonb)) INTO result FROM businesses;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_business_reactivation(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_business_reactivation(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_business_reactivation(text,uuid,uuid) TO c10_app_writer;
