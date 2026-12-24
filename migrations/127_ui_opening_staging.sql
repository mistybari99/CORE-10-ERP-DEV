-- 106 obtains its scope from the source. Require an exact selection before invoking the writer.
CREATE FUNCTION api.ui_opening_staging(p_subject text,p_tenant uuid,p_scope uuid,p_artifact uuid,p_for_stage boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    old_context text:=current_setting('c10.aud_tenant',true);
    stamp timestamptz:=statement_timestamp();
    owner_read boolean;
    root_owner boolean;
    actor uuid;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    owner_read:=api._ui_owner_reads(p_subject,p_tenant,p_scope);
    root_owner:=owner_read AND EXISTS (SELECT FROM iam.scope_registry s
        WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT');
    IF NOT root_owner AND NOT EXISTS (SELECT FROM iam.scope_registry s
        WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='ENTITY') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF NOT owner_read THEN
        SELECT a.principal_id INTO actor FROM api._prove_scoped(p_subject,p_tenant,p_scope,'StageOpeningR1') a;
    END IF;
    PERFORM api._aud_context(p_tenant);
    -- Filtering the Owner's tenant-wide history is independent of the exact-scope write guard.
    IF p_for_stage AND (p_artifact IS NULL OR NOT EXISTS (SELECT FROM ops.artifact_provenance p
        WHERE p.tenant_id=p_tenant AND p.scope_id=p_scope AND p.kind='OPENING_SOURCE_DOCUMENT'
          AND p.artifact_id=p_artifact)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    WITH sources AS (
        SELECT p.artifact_id,p.scope_id,a.created_at FROM ops.artifact_provenance p
          JOIN ops.evidence_artifact a ON a.tenant_id=p.tenant_id AND a.id=p.artifact_id
         WHERE p.tenant_id=p_tenant AND p.kind='OPENING_SOURCE_DOCUMENT' AND a.created_at<=stamp
           AND (root_owner OR p.scope_id=p_scope) AND (p_artifact IS NULL OR p.artifact_id=p_artifact)
    ), recent AS (
        SELECT b.id,b.artifact_id,s.scope_id,b.as_of,b.state,b.created_at
          FROM mdm.opening_batch b JOIN sources s ON s.artifact_id=b.artifact_id
         WHERE b.tenant_id=p_tenant AND b.created_at<=stamp AND (owner_read OR EXISTS (
           SELECT FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.scope_id=s.scope_id AND c.actor_id=actor
             AND c.action_key='StageOpening' AND c.result_projection->>'batch_id'=b.id::text))
         ORDER BY b.created_at DESC,b.id LIMIT 201
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=200 FROM sources) AND (SELECT count(*)<=200 FROM recent),
        'sources',(SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY created_at DESC,artifact_id),'[]'::jsonb)
            FROM (SELECT * FROM sources ORDER BY created_at DESC,artifact_id LIMIT 200) f),
        'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('batch_id',h.id,'scope_id',h.scope_id,'artifact_id',h.artifact_id,
            'as_of',h.as_of,'state',h.state,'row_count',n.total,'quarantined_rows',n.held)
            ORDER BY h.created_at DESC,h.id),'[]'::jsonb)
            FROM (SELECT * FROM recent ORDER BY created_at DESC,id LIMIT 200) h
            CROSS JOIN LATERAL (SELECT count(*) AS total,count(*) FILTER (WHERE r.state='QUARANTINED') AS held
                FROM mdm.import_row r WHERE r.tenant_id=p_tenant AND r.batch_id=h.id) n)) INTO result;
    PERFORM set_config('c10.aud_tenant',coalesce(old_context,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_opening_staging(text,uuid,uuid,uuid,boolean) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_opening_staging(text,uuid,uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_opening_staging(text,uuid,uuid,uuid,boolean) TO c10_app_writer;
