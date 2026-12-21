-- C75. Expose published versions and scope-compatible choices, never formula or manifest content.
CREATE FUNCTION api.ui_report_definitions(p_subject text,p_tenant uuid,p_scope uuid)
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
        PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,'PublishReport');
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO selected FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    root_owner:=owner_read AND selected.scope_kind='TENANT';
    WITH candidates AS (
        SELECT m.id,m.metric_key,m.revision,m.coverage_rule->>'scope_kind' AS scope_kind,
            (selected.scope_kind=m.coverage_rule->>'scope_kind' AND
              (d.scope_kind='TENANT' OR (d.scope_kind='BUSINESS' AND selected.business_id=d.business_id)
               OR d.id=p_scope)) IS TRUE AS compatible
          FROM rpt.metric_definition m JOIN iam.scope_registry d
            ON d.tenant_id=m.tenant_id AND d.id=(m.coverage_rule->>'registration_scope_id')::uuid
         WHERE m.tenant_id=p_tenant AND m.state='PUBLISHED' AND m.created_at<=stamp
    ), options AS (
        SELECT * FROM candidates WHERE root_owner OR compatible ORDER BY metric_key,revision DESC,id LIMIT 201
    ), history AS (
        SELECT r.id,r.scope_id,r.report_key,r.metric_version_ref,r.revision,r.created_at
          FROM rpt.report_definition r
         WHERE r.tenant_id=p_tenant AND r.state='PUBLISHED' AND r.created_at<=stamp
           AND (root_owner OR r.scope_id=p_scope)
         ORDER BY r.created_at DESC,r.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM options) AND (SELECT count(*)<=200 FROM history),
        'metrics',(SELECT coalesce(jsonb_agg(jsonb_build_object('metric_version_id',id,'metric_key',metric_key,
            'revision',revision,'scope_kind',scope_kind,'compatible',compatible) ORDER BY metric_key,revision DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM options ORDER BY metric_key,revision DESC,id LIMIT 200) m),
        'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('report_definition_id',id,'scope_id',scope_id,'report_key',report_key,
            'metric_version_id',metric_version_ref,'revision',revision,'published_at',created_at)
            ORDER BY created_at DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM history ORDER BY created_at DESC,id LIMIT 200) r)) INTO result;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_report_definitions(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_report_definitions(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_report_definitions(text,uuid,uuid) TO c10_app_writer;
