-- C301 records an intent only. Expiry alone does not establish usability or consumption.
CREATE FUNCTION api.ui_evidence_intents(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    owner_read boolean;
    root_owner boolean:=false;
    actor uuid;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    IF owner_read THEN
        -- Closed scopes have no current chain. Their history still belongs to the tenant.
        root_owner:=EXISTS (SELECT FROM iam.scope_registry s
            WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT');
    ELSE
        SELECT a.principal_id INTO actor FROM api._prove_scoped(p_subject,p_tenant,p_scope,'OpenEvidenceIntent') a;
    END IF;
    PERFORM api._aud_context(p_tenant);
    WITH recent AS (
        SELECT i.id,i.scope_id,i.intent_kind,i.intent_key,i.target_key,i.version_key,i.expires_at,i.recorded_at
          FROM ops.evidence_intent i
         WHERE i.tenant_id=p_tenant AND i.recorded_at<=stamp
           AND CASE WHEN root_owner THEN true WHEN owner_read THEN EXISTS (
               SELECT FROM iam.scope_chain(p_tenant,i.scope_id) c WHERE c.scope_id=p_scope)
             ELSE i.origin_actor_id=actor AND i.scope_id=p_scope END
         ORDER BY i.recorded_at DESC,i.id LIMIT 201
    ), ranked AS (
        SELECT *,row_number() OVER (ORDER BY recorded_at DESC,id) AS n FROM recent
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',count(*)<=200,
        'rows',coalesce(jsonb_agg(jsonb_build_object('intent_id',id,'scope_id',scope_id,
            'intent_kind',intent_kind,'intent_key',intent_key,'target_key',target_key,'version_key',version_key,
            'recorded_at',recorded_at,'expires_at',expires_at,'expired',expires_at<=stamp)
            ORDER BY n) FILTER (WHERE n<=200),'[]'::jsonb)) INTO result FROM ranked;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_evidence_intents(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_evidence_intents(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_evidence_intents(text,uuid,uuid) TO c10_app_writer;
