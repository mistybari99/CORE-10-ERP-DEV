-- C192. Return current formula identifiers and metric history without source documents.
CREATE FUNCTION api.ui_metric_definitions(p_subject text,p_tenant uuid,p_scope uuid)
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
        PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,'PublishMetricDefinition');
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO selected FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    root_owner:=owner_read AND selected.scope_kind='TENANT';
    WITH formulas AS (
        SELECT d.id,d.version_key,d.effective_from,d.effective_to,
               pol.typed_definition_key(d.family_key,convert_from(a.object_bytes,'UTF8')::jsonb) AS metric_key
          FROM pol.registered_definition d JOIN ops.evidence_artifact a
            ON a.tenant_id=d.tenant_id AND a.id=d.definition_artifact_id AND a.content_hash=d.definition_hash
         WHERE d.tenant_id=p_tenant AND d.scope_id=p_scope AND d.family_key='formula_ref'
           AND d.effective_from<=stamp AND (d.effective_to IS NULL OR d.effective_to>stamp)
         ORDER BY d.effective_from DESC,d.id LIMIT 201
    ), history AS (
        SELECT m.id,m.metric_key,m.revision,m.formula_ref,m.created_at,m.units,
               m.coverage_rule->>'registration_scope_id' AS scope_id
          FROM rpt.metric_definition m
         WHERE m.tenant_id=p_tenant AND m.state='PUBLISHED' AND m.created_at<=stamp
           AND (root_owner OR m.coverage_rule->>'registration_scope_id'=p_scope::text)
         ORDER BY m.created_at DESC,m.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM formulas) AND (SELECT count(*)<=200 FROM history),
        'formulas',(SELECT coalesce(jsonb_agg(jsonb_build_object('formula_definition_id',id,'metric_key',metric_key,
            'version_key',version_key,'effective_from',effective_from,'effective_to',effective_to,
            -- 081 allocates revisions by tenant and metric key. No other scope's formula or history is returned.
            'expected_revision',(SELECT count(*) FROM rpt.metric_definition x
                WHERE x.tenant_id=p_tenant AND x.metric_key=f.metric_key AND x.created_at<=stamp))
            ORDER BY effective_from DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM formulas ORDER BY effective_from DESC,id LIMIT 200) f),
        'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('metric_version_id',id,'scope_id',scope_id,'metric_key',metric_key,
            'formula_definition_id',formula_ref,'revision',revision,'units',units,'published_at',created_at)
            ORDER BY created_at DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM history ORDER BY created_at DESC,id LIMIT 200) h)) INTO result;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_metric_definitions(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_metric_definitions(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_metric_definitions(text,uuid,uuid) TO c10_app_writer;
