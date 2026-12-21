-- O20/B46. Root is a discovery entry point only. Grants are checked at each published scope.
CREATE FUNCTION api.ui_projection_choices(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    prior text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    member record;
    result jsonb;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api.ui_require_demo_environment();
    IF sas.live_synthetic_marker() IS NULL THEN RAISE EXCEPTION 'synthetic only' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant','',true);
    SELECT * INTO member FROM iam._tenant_actor(p_subject,p_tenant);
    IF member.principal_id IS NULL OR p_scope IS NULL THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReadScopedProjection');
    WITH allowed AS MATERIALIZED (
        SELECT s.id,s.scope_kind,s.business_id,s.site_id,s.entity_id,s.location_id
        FROM iam.scope_registry s
        WHERE s.tenant_id=p_tenant AND (p_scope=member.root_id OR p_scope=s.id)
          AND EXISTS (SELECT FROM iam.resolve_scope_fact(p_subject,p_tenant,s.id,'ReadScopedProjection') f
                      WHERE f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'))
    ), latest AS (
        SELECT DISTINCT ON (r.scope_id,r.report_key) r.scope_id,r.report_key,r.revision,r.created_at,
               r.definition->>'dimension_key' AS dimension
        FROM rpt.report_definition r JOIN allowed a ON a.id=r.scope_id
        WHERE r.tenant_id=p_tenant AND r.state='PUBLISHED' AND r.created_at<=stamp
        ORDER BY r.scope_id,r.report_key,r.revision DESC LIMIT 201
    )
    SELECT jsonb_agg(jsonb_build_object('scope_id',a.id,'scope_kind',a.scope_kind,
        'label',CASE a.scope_kind
          WHEN 'BUSINESS' THEN (SELECT b.name FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=a.business_id)
          WHEN 'ENTITY' THEN (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=a.entity_id)
          WHEN 'SITE' THEN (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=a.site_id)
          WHEN 'LOCATION' THEN (SELECT l.location_code FROM org.location l WHERE l.tenant_id=p_tenant AND l.id=a.location_id)
          ELSE 'TENANT' END,
        'projection_key',r.report_key,'dimension',r.dimension,'revision',r.revision,'published_at',r.created_at)
        ORDER BY r.scope_id,r.report_key) INTO result
      FROM latest r JOIN allowed a ON a.id=r.scope_id;
    IF result IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(prior,''),true);
    RETURN jsonb_build_object('as_of',stamp,'rows',result-200,'complete',jsonb_array_length(result)<=200);
END $$;
ALTER FUNCTION api.ui_projection_choices(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_projection_choices(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_projection_choices(text,uuid,uuid) TO c10_app_writer;
