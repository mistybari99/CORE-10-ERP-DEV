-- O20/B46. Root is a discovery entry point only. Grants are checked at each published scope.
-- H-21.12: the tenant's root Owner sees every published projection of the scopes under where he stands; each row says whether he may open
-- it (can_read), because the native read behind read_scoped_projection (C-190) still asks for ReadScopedProjection at that scope. Anyone
-- else sees only the scopes where he holds that grant, and is refused when he holds it nowhere. A caller with a place and nothing
-- published there gets an empty list, not a refusal.
CREATE FUNCTION api.ui_projection_choices(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    prior text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    member record;
    owner_read boolean;
    places bigint;
    result jsonb;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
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
    WITH scoped AS MATERIALIZED (
        SELECT s.id,s.scope_kind,s.business_id,s.site_id,s.entity_id,s.location_id,
               EXISTS (SELECT FROM iam.resolve_scope_fact(p_subject,p_tenant,s.id,'ReadScopedProjection') f
                       WHERE f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')) AS can_read
        FROM iam.scope_registry s
        WHERE s.tenant_id=p_tenant AND (p_scope=member.root_id OR p_scope=s.id)
    ), allowed AS MATERIALIZED (
        SELECT * FROM scoped WHERE owner_read OR can_read
    ), latest AS (
        SELECT DISTINCT ON (r.scope_id,r.report_key) r.scope_id,r.report_key,r.revision,r.created_at,
               r.definition->>'dimension_key' AS dimension
        FROM rpt.report_definition r JOIN allowed a ON a.id=r.scope_id
        WHERE r.tenant_id=p_tenant AND r.state='PUBLISHED' AND r.created_at<=stamp
        ORDER BY r.scope_id,r.report_key,r.revision DESC LIMIT 201
    )
    SELECT (SELECT count(*) FROM allowed),jsonb_agg(jsonb_build_object('scope_id',a.id,'scope_kind',a.scope_kind,
        'label',CASE a.scope_kind
          WHEN 'BUSINESS' THEN (SELECT b.name FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=a.business_id)
          WHEN 'ENTITY' THEN (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=a.entity_id)
          WHEN 'SITE' THEN (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=a.site_id)
          WHEN 'LOCATION' THEN (SELECT l.location_code FROM org.location l WHERE l.tenant_id=p_tenant AND l.id=a.location_id)
          ELSE 'TENANT' END,
        'projection_key',r.report_key,'dimension',r.dimension,'revision',r.revision,'published_at',r.created_at,'can_read',a.can_read)
        ORDER BY r.scope_id,r.report_key) INTO places,result
      FROM latest r JOIN allowed a ON a.id=r.scope_id;
    IF places=0 AND NOT owner_read THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    result:=coalesce(result,'[]'::jsonb);
    PERFORM set_config('c10.aud_tenant',coalesce(prior,''),true);
    RETURN jsonb_build_object('as_of',stamp,'rows',result-200,'complete',jsonb_array_length(result)<=200);
END $$;
ALTER FUNCTION api.ui_projection_choices(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_projection_choices(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_projection_choices(text,uuid,uuid) TO c10_app_writer;

-- 081 can refresh the prior definition while a new publication is in flight.
-- A recent cutoff alone is insufficient. Verify the manifest's exact report ID.
CREATE FUNCTION api.ui_current_projection(p_subject text,p_tenant uuid,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    prior text:=current_setting('c10.aud_tenant',true);
    report jsonb;
    selected uuid;
    key_name text;
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    report:=api.read_scoped_projection(p_subject,p_tenant,p_request);
    IF report->>'snapshot_id' IS NULL THEN RETURN report; END IF;
    selected:=(report->>'scope_id')::uuid;
    key_name:=report->>'projection_key';
    PERFORM api._aud_context(p_tenant);
    IF NOT EXISTS (
        SELECT FROM rpt.source_snapshot sn
        JOIN ops.artifact_provenance a ON a.tenant_id=sn.tenant_id AND a.artifact_id=sn.source_manifest_ref
            AND a.scope_id=sn.scope_id AND a.kind='RPT_SOURCE_MANIFEST' AND a.subject_kind='SERVER_DERIVED'
        WHERE sn.tenant_id=p_tenant AND sn.scope_id=selected AND sn.projection_key=key_name
          AND sn.id=(report->>'snapshot_id')::uuid
          AND a.subject_ref=(SELECT d.id FROM rpt.report_definition d
               WHERE d.tenant_id=p_tenant AND d.scope_id=selected AND d.report_key=key_name AND d.state='PUBLISHED'
               ORDER BY d.revision DESC LIMIT 1)
    ) THEN
        report:=jsonb_build_object('scope_id',selected,'projection_key',key_name,'coverage_state','UNKNOWN',
            'reason_key','NO_SNAPSHOT','rows','[]'::jsonb,'next_cursor',NULL);
    END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(prior,''),true);
    RETURN report;
END $$;
ALTER FUNCTION api.ui_current_projection(text,uuid,jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_current_projection(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_current_projection(text,uuid,jsonb) TO c10_app_writer;
