-- #364. The exact effective_from was not retained by 083. A display choice cannot authorize a change.
CREATE FUNCTION api.ui_preview_targets(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    prior text:=current_setting('c10.aud_tenant',true);
    history jsonb;
    result jsonb;
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api.ui_require_demo_environment();
    IF sas.live_synthetic_marker() IS NULL THEN RAISE EXCEPTION 'synthetic only' USING ERRCODE='55000'; END IF;
    -- Reuse the exact actor, Owner and scope predicate and the same 200-preview boundary.
    history:=api.ui_impact_previews(p_subject,p_tenant,p_scope);
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(jsonb_agg(jsonb_build_object('preview_id',p.id,'scope_id',p.scope_id,
        'run_id',r.id,'scenario_key',s.scenario_key,'policy_version_id',v.id,'policy_kind',v.policy_kind,
        'dimension',a.typed_inputs->>'dimension','mode',a.typed_inputs#>>'{trial,mode}',
        'effective_from',NULL,'expires_at',p.expires_at,'coverage_state',p.coverage_state)
        ORDER BY p.created_at DESC,p.id),'[]'::jsonb) INTO result
    FROM jsonb_to_recordset(history->'rows') h(preview_id uuid,scope_id uuid,run_id uuid)
    JOIN sim.impact_preview p ON p.tenant_id=p_tenant AND p.id=h.preview_id AND p.scope_id=h.scope_id AND p.run_id=h.run_id
    JOIN sim.simulation_run r ON r.tenant_id=p_tenant AND r.id=p.run_id
    JOIN sim.scenario s ON s.tenant_id=p_tenant AND s.id=r.scenario_id AND s.scope_id=p.scope_id
    JOIN sim.assumption_set a ON a.tenant_id=p_tenant AND a.id=r.assumption_set_id AND a.scenario_id=s.id
    JOIN ops.evidence_artifact e ON e.tenant_id=p_tenant AND e.id=p.preview_evidence_id
    JOIN pol.policy_version v ON v.tenant_id=p_tenant AND v.scope_id=p.scope_id AND v.definition_hash=p.policy_digest::text
       AND v.id=(convert_from(e.object_bytes,'UTF8')::jsonb->>'policy_version_id')::uuid
    WHERE p.expires_at>clock_timestamp() AND p.target_action_key='EnableTracking';
    PERFORM set_config('c10.aud_tenant',coalesce(prior,''),true);
    RETURN jsonb_build_object('as_of',history->'as_of','complete',history->'complete','rows',result);
END $$;
ALTER FUNCTION api.ui_preview_targets(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_preview_targets(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_preview_targets(text,uuid,uuid) TO c10_app_writer;
