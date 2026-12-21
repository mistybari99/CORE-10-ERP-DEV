-- Exact release PASS references for the root activation screen. Never return evidence bytes.
CREATE FUNCTION api.ui_activation_status(p_subject text,p_tenant uuid,p_scope uuid,p_plan uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    rel uuid;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT EXISTS (SELECT FROM iam.scope_registry WHERE tenant_id=p_tenant AND id=p_scope AND scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF NOT api._ui_owner_reads(p_subject,p_tenant,p_scope) THEN
        PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,'ActivateProfile');
    END IF;
    PERFORM api._aud_context(p_tenant);
    rel:=aud.activation_release(p_tenant);
    WITH proofs AS (
        SELECT e.id AS evidence_receipt_id,e.created_at
          FROM aud.evidence_receipt e
         WHERE e.tenant_id=p_tenant AND e.scope_id=p_scope AND e.release_identity_id=rel
           AND e.created_at<=stamp AND pro.is_release_pass(p_tenant,e.id,rel)
         ORDER BY e.created_at DESC,e.id LIMIT 201
    ), plans AS (
        SELECT a.id AS activation_plan_id,a.business_id,a.profile_version_id,a.state,a.preview_hash,
               a.release_identity_id,a.effective_from,a.created_at
          FROM pro.activation_plan a
         WHERE a.tenant_id=p_tenant AND a.scope_id=p_scope AND a.created_at<=stamp
           AND (p_plan IS NULL OR a.id=p_plan) AND a.state IN ('PREVIEWED','ACTIVE','RETIRED')
         ORDER BY a.created_at DESC,a.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM proofs) AND (SELECT count(*)<=200 FROM plans),
        'release_identity_id',rel,
        'proofs',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY created_at DESC,evidence_receipt_id),'[]'::jsonb)
          FROM (SELECT * FROM proofs ORDER BY created_at DESC,evidence_receipt_id LIMIT 200) e),
        'rows',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY created_at DESC,activation_plan_id),'[]'::jsonb)
          FROM (SELECT * FROM plans ORDER BY created_at DESC,activation_plan_id LIMIT 200) p)) INTO result;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_activation_status(text,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_activation_status(text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_activation_status(text,uuid,uuid,uuid) TO c10_app_writer;
