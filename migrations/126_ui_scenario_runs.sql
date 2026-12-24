-- C78. Show aggregate counts only, never case data or assumption payloads.
CREATE FUNCTION api.ui_scenario_runs(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    owner_read boolean;
    root_owner boolean;
    selected iam.scope_registry;
    actor uuid;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    IF NOT owner_read THEN
        SELECT a.principal_id INTO actor FROM api._prove_scoped(p_subject,p_tenant,p_scope,'RunScenario') a;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO selected FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    root_owner:=owner_read AND selected.scope_kind='TENANT';
    WITH models AS (
        SELECT d.id,d.version_key,d.effective_from,d.effective_to
          FROM pol.registered_definition d JOIN iam.scope_registry s ON s.tenant_id=d.tenant_id AND s.id=d.scope_id
         WHERE d.tenant_id=p_tenant AND d.family_key='formula_version_ref' AND (d.scope_id=p_scope OR s.scope_kind='TENANT')
           AND d.effective_from<=stamp AND (d.effective_to IS NULL OR stamp<d.effective_to)
         ORDER BY d.effective_from DESC,d.id LIMIT 201
    ), history AS (
        SELECT r.id,r.created_at,s.scope_id,s.scenario_key,a.revision,a.formula_version_ref,a.coverage,
               c.result_projection#>'{outcome,result,results}' AS counts
          FROM sim.simulation_run r
          JOIN sim.scenario s ON s.tenant_id=r.tenant_id AND s.id=r.scenario_id
          JOIN sim.assumption_set a ON a.tenant_id=r.tenant_id AND a.id=r.assumption_set_id AND a.scenario_id=s.id
          JOIN ops.command_receipt c ON c.tenant_id=r.tenant_id AND c.scope_id=s.scope_id AND c.action_key='RunScenario'
            AND c.result_projection->>'run_id'=r.id::text
         WHERE r.tenant_id=p_tenant AND r.created_at<=stamp AND (root_owner OR s.scope_id=p_scope)
           AND (owner_read OR c.actor_id=actor)
         ORDER BY r.created_at DESC,r.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM models) AND (SELECT count(*)<=200 FROM history),
        'models',(SELECT coalesce(jsonb_agg(jsonb_build_object('formula_version_id',id,'version_key',version_key,
            'effective_from',effective_from,'effective_to',effective_to) ORDER BY effective_from DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM models ORDER BY effective_from DESC,id LIMIT 200) f),
        'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('run_id',id,'scope_id',scope_id,'scenario_key',scenario_key,
            'formula_version_id',formula_version_ref,'revision',revision,'coverage',coverage,'recorded_at',created_at,
            'comparable',counts->'comparable','changed',counts->'changed','unknown',counts->'unknown',
            'changed_share',counts->'changed_share') ORDER BY created_at DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM history ORDER BY created_at DESC,id LIMIT 200) h)) INTO result;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_scenario_runs(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_scenario_runs(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_scenario_runs(text,uuid,uuid) TO c10_app_writer;
