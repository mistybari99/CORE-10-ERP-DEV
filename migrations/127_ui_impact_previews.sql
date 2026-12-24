-- C300. Current scope policies and advisory history. Expiry never establishes eligibility.
CREATE FUNCTION api.ui_impact_previews(p_subject text,p_tenant uuid,p_scope uuid)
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
        SELECT a.principal_id INTO actor FROM api._prove_scoped(p_subject,p_tenant,p_scope,'CreateImpactPreview') a;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO selected FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    root_owner:=owner_read AND selected.scope_kind='TENANT';
    WITH policies AS (
        SELECT p.id,p.policy_kind,p.effective_from,p.effective_to
          FROM pol.policy_version p
         WHERE p.tenant_id=p_tenant AND p.scope_id=p_scope AND p.effective_from<=stamp
           AND (p.effective_to IS NULL OR stamp<p.effective_to)
         ORDER BY p.effective_from DESC,p.id LIMIT 201
    ), history AS (
        SELECT p.id,p.scope_id,p.run_id,p.coverage_state,p.created_at,p.expires_at
          FROM sim.impact_preview p
          JOIN ops.artifact_provenance a ON a.tenant_id=p.tenant_id AND a.artifact_id=p.preview_evidence_id
            AND a.kind='IMPACT_PREVIEW_EVIDENCE' AND a.scope_id=p.scope_id
          JOIN ops.command_receipt c ON c.tenant_id=p.tenant_id AND c.id=a.producer_receipt_id
            AND c.scope_id=p.scope_id AND c.action_key='CreateImpactPreview'
         WHERE p.tenant_id=p_tenant AND p.created_at<=stamp AND p.target_action_key='EnableTracking'
           AND (root_owner OR p.scope_id=p_scope) AND (owner_read OR c.actor_id=actor)
         ORDER BY p.created_at DESC,p.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM policies) AND (SELECT count(*)<=200 FROM history),
        'policies',(SELECT coalesce(jsonb_agg(jsonb_build_object('policy_version_id',id,'policy_kind',policy_kind,
            'effective_from',effective_from,'effective_to',effective_to) ORDER BY effective_from DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM policies ORDER BY effective_from DESC,id LIMIT 200) f),
        'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('preview_id',id,'scope_id',scope_id,'run_id',run_id,
            'coverage_state',coverage_state,'created_at',created_at,'expires_at',expires_at,'expired',expires_at<=stamp)
            ORDER BY created_at DESC,id),'[]'::jsonb)
            FROM (SELECT * FROM history ORDER BY created_at DESC,id LIMIT 200) h)) INTO result;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_impact_previews(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_impact_previews(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_impact_previews(text,uuid,uuid) TO c10_app_writer;
