-- 105 successor grants remain distinct. No bytes, object paths, descriptions or hashes.
CREATE FUNCTION api.ui_registered_evidence(p_subject text,p_tenant uuid,p_scope uuid,p_pair text)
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
    IF p_pair IS NULL OR p_pair NOT IN ('RULE_DEFINITION','OPENING_IMPORT') THEN
        RAISE EXCEPTION 'invalid pair' USING ERRCODE='23514';
    END IF;
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    IF owner_read THEN
        -- Closed scopes have no current chain. Their history still belongs to the tenant.
        root_owner:=EXISTS (SELECT FROM iam.scope_registry s
            WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT');
    ELSE
        SELECT a.principal_id INTO actor FROM api._prove_scoped(p_subject,p_tenant,p_scope,CASE p_pair WHEN 'OPENING_IMPORT'
            THEN 'RegisterOpeningSourceEvidence' ELSE 'RegisterRuleDefinitionEvidence' END) a;
    END IF;
    PERFORM api._aud_context(p_tenant);
    WITH recent AS (
        SELECT a.id,a.state,a.captured_at,p.scope_id,p.subject_ref,p.kind,a.created_at,
               row_number() OVER (ORDER BY a.created_at DESC,a.id) AS n
          FROM ops.artifact_provenance p
          JOIN ops.evidence_artifact a ON a.tenant_id=p.tenant_id AND a.id=p.artifact_id
          JOIN ops.command_receipt c ON c.tenant_id=p.tenant_id AND c.id=p.producer_receipt_id
            AND c.scope_id=p.scope_id AND c.action_key='RegisterEvidenceArtifact'
         WHERE p.tenant_id=p_tenant AND a.created_at<=stamp
           AND p.kind=CASE p_pair WHEN 'OPENING_IMPORT' THEN 'OPENING_SOURCE_DOCUMENT' ELSE 'RULE_DEFINITION_DOCUMENT' END
           AND (root_owner OR p.scope_id=p_scope) AND (owner_read OR c.actor_id=actor)
         ORDER BY a.created_at DESC,a.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',count(*)<=200,
        'rows',coalesce(jsonb_agg(jsonb_build_object('artifact_id',id,'scope_id',scope_id,'intent_id',subject_ref,
            'kind',kind,'state',state,'captured_at',captured_at,'registered_at',created_at)
            ORDER BY n) FILTER (WHERE n<=200),'[]'::jsonb)) INTO result FROM recent;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_registered_evidence(text,uuid,uuid,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_registered_evidence(text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_registered_evidence(text,uuid,uuid,text) TO c10_app_writer;
