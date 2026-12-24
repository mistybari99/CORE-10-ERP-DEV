-- Only the caller's approved, unspent publication drafts and the versions visible at this scope.
-- Returns {as_of, complete, rows}: the read's own time (H-21.5), at most 500 rows, and whether that is all of them. With the writer flag it
-- only proves PublishMasterAttribute for the caller and returns no row.
CREATE FUNCTION api.ui_attribute_publications(p_subject text,p_tenant uuid,p_scope uuid,p_require_writer boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE previous text:=current_setting('c10.aud_tenant',true); actor uuid; marker uuid; stamp timestamptz:=statement_timestamp(); result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_require_writer IS TRUE OR NOT coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false) THEN
        SELECT p.principal_id INTO actor FROM api._prove(p_subject,p_tenant,p_scope,'PublishMasterAttribute') p;
    ELSE
        SELECT m.principal_id INTO actor FROM iam._tenant_actor(p_subject,p_tenant) m;
    END IF;
    PERFORM api._aud_context(p_tenant);
    marker:=sas.live_synthetic_marker();
    IF marker IS NULL THEN RAISE EXCEPTION 'synthetic only' USING ERRCODE='55000'; END IF;
    IF p_require_writer IS TRUE THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous,''),true);
        RETURN jsonb_build_object('as_of',stamp,'complete',true,'rows','[]'::jsonb);
    END IF;
    WITH found AS (
      SELECT a.id AS attribute_schema_id,a.attribute_key::text AS attribute_key,a.entity_kind::text AS subject_kind,a.scope_id,
             to_char(a.effective_from AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_from,
             NULL::uuid AS review_id,NULL::bigint AS version,'SCHEMA'::text AS state,a.id
        FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.scope_id=p_scope
         AND a.entity_kind IN ('mdm.party','mdm.item_variant') AND a.state='ACTIVE'
      UNION ALL
      SELECT a.id,a.attribute_key::text,v.subject_kind::text,v.scope_id,
             to_char(v.effective_from AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
             NULL::uuid,v.version::bigint,v.state::text,v.id
        FROM mdm.attribute_version v JOIN pol.attribute_schema a ON (a.tenant_id,a.id)=(v.tenant_id,v.attribute_schema_id)
       WHERE v.tenant_id=p_tenant AND v.scope_id=p_scope AND v.synthetic_marker_id=marker
      UNION ALL
      SELECT a.id,a.attribute_key::text,a.entity_kind::text,r.scope_id,
             r.payload->'requested_payload'->>'effective_from',d.id,NULL::bigint,'APPROVED'::text,r.id
        FROM pol.action_request r
        JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(r.tenant_id,r.id)
        JOIN pol.attribute_schema a ON (a.tenant_id,a.scope_id)=(r.tenant_id,r.scope_id)
          AND a.id::text=r.payload->'requested_payload'->>'attribute_schema_id'
          AND a.entity_kind=r.payload->'requested_payload'->>'subject_kind'
        CROSS JOIN LATERAL (SELECT r.payload->'requested_payload' AS body) q
        CROSS JOIN LATERAL (SELECT CASE WHEN (q.body->>'effective_from') COLLATE "C"
          ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND pg_input_is_valid(q.body->>'effective_from','timestamptz')
          THEN (q.body->>'effective_from')::timestamptz END AS ef) candidate
        JOIN LATERAL (SELECT x.id FROM pol.review_decision x
                       WHERE x.tenant_id=r.tenant_id AND x.request_id=r.id AND x.decision='APPROVE'
                       ORDER BY x.created_at DESC,x.id LIMIT 1) d ON true
       WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.requested_by=actor
         AND r.action_key='PublishMasterAttribute' AND r.state='APPROVED' AND a.state='ACTIVE'
         AND r.scope_id::text=r.payload->'requested_payload'->>'scope_id'
         AND a.entity_kind IN ('mdm.party','mdm.item_variant')
         AND q.body - ARRAY['attribute_schema_id','subject_kind','scope_id','effective_from']='{}'::jsonb
         AND candidate.ef>=greatest(a.effective_from,date_trunc('second',statement_timestamp()))
         AND NOT EXISTS (SELECT FROM mdm.attribute_version v WHERE v.tenant_id=p_tenant AND v.scope_id=p_scope
                         AND v.attribute_schema_id=a.id AND v.synthetic_marker_id=marker AND v.effective_from>=candidate.ef)
         AND b.valid_until>statement_timestamp() AND b.mode='APPLY_AFTER_REVIEW'
         AND NOT EXISTS (SELECT FROM pol.review_intent_consumption c WHERE c.tenant_id=p_tenant AND c.binding_id=b.id)
    ), page AS (
      SELECT * FROM found ORDER BY state DESC,attribute_key,attribute_schema_id,version DESC,id LIMIT 501
    )
    SELECT jsonb_build_object('as_of',stamp,'complete',(SELECT count(*)<=500 FROM page),
        'rows',coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.state DESC,p.attribute_key,p.attribute_schema_id,p.version DESC,p.id),'[]'::jsonb))
      INTO result
      FROM (SELECT * FROM page ORDER BY state DESC,attribute_key,attribute_schema_id,version DESC,id LIMIT 500) p;
    PERFORM set_config('c10.aud_tenant',coalesce(previous,''),true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_attribute_publications(text,uuid,uuid,boolean) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_attribute_publications(text,uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_attribute_publications(text,uuid,uuid,boolean) TO c10_app_writer;
