-- #350. A selector for ENTITY grants, not a directory or an alternative to writer admission.
CREATE FUNCTION api.ui_evidence_places(p_subject text,p_tenant uuid,p_scope uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    prior text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    member record;
    owner_read boolean;
    places jsonb;
    candidates jsonb:='[]';
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    PERFORM set_config('c10.aud_tenant','',true);
    SELECT * INTO member FROM iam._tenant_actor(p_subject,p_tenant);
    IF member.principal_id IS NULL OR p_scope IS NULL THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    PERFORM api._aud_context(p_tenant);
    WITH allowed AS (
        SELECT s.id,e.legal_name,auth.operations
        FROM iam.scope_registry s
        JOIN org.legal_entity e ON e.tenant_id=s.tenant_id AND e.id=s.entity_id
        CROSS JOIN LATERAL (
            SELECT array_agg(a.op ORDER BY a.op) AS operations
            FROM (VALUES ('OpenEvidenceIntent','open_evidence_intent'),
                         ('RegisterOpeningSourceEvidence','register_opening_source_evidence'),
                         ('RegisterRuleDefinitionEvidence','register_rule_definition_evidence')) a(action,op)
            JOIN LATERAL iam.resolve_scope_fact(p_subject,p_tenant,s.id,a.action) f
                ON f.fact IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')
        ) auth
        WHERE s.tenant_id=p_tenant AND s.scope_kind='ENTITY'
          AND (p_scope=member.root_id OR p_scope=s.id)
          AND EXISTS (SELECT FROM iam.scope_chain(p_tenant,s.id) c WHERE c.scope_id=s.id)
          AND auth.operations IS NOT NULL
        ORDER BY e.legal_name COLLATE "C",s.id LIMIT 201
    )
    SELECT jsonb_agg(jsonb_build_object('scope_id',id,'label',legal_name,'ops',operations)
                     ORDER BY legal_name COLLATE "C",id) INTO places FROM allowed;
    -- H-21.12: the tenant's root Owner is never refused his own read. Where he holds none of the three evidence actions he has no place
    -- to act in, and the answer is an empty list; reading never gives the action. Anyone else without a place is refused.
    IF places IS NULL THEN
        IF NOT owner_read THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        places:='[]'::jsonb;
    END IF;

    -- Only after the caller selects an entity. 105 permits a different registrar,
    -- checks the exact scope, expiry, digest and absence of provenance under lock.
    IF p_scope<>member.root_id AND (places->0->'ops') ? 'register_opening_source_evidence'
       AND sas.live_synthetic_marker() IS NOT NULL THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('intent_id',id,'intent_key',intent_key,
            'version_key',version_key,'expires_at',expires_at) ORDER BY expires_at,id),'[]'::jsonb)
        INTO candidates FROM (
            SELECT i.id,i.intent_key,i.version_key,i.expires_at
            FROM ops.evidence_intent i
            WHERE i.tenant_id=p_tenant AND i.scope_id=p_scope AND i.intent_kind='OPENING_IMPORT'
              AND i.recorded_at<=stamp AND i.expires_at>clock_timestamp()
              AND NOT EXISTS (SELECT FROM ops.artifact_provenance p WHERE p.tenant_id=i.tenant_id AND p.subject_ref=i.id)
            ORDER BY i.expires_at,i.id LIMIT 201
        ) pending;
    END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(prior,''),true);
    RETURN jsonb_build_object('as_of',stamp,'rows',places-200,'opening_intents',candidates-200,
        'complete',jsonb_array_length(places)<=200 AND jsonb_array_length(candidates)<=200);
END $$;
ALTER FUNCTION api.ui_evidence_places(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_evidence_places(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_evidence_places(text,uuid,uuid) TO c10_app_writer;
