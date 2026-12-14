-- G-TR-02A / TR-002A. Provisional 072 after TR-001.
-- FROM_MASTER: 011/058 evidence facts, 069 HW5 C/74 and C/190.
-- MC04_CORRECTION: check the immutable projection selected by the trusted caller.
-- No backfill, new request field, change to a stored receipt, or new public API.
CREATE FUNCTION rpt.qualified_source_snapshot(
    p_tenant uuid, p_scope uuid, p_key text, p_snapshot uuid, p_receipt uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
    sn rpt.source_snapshot;
    link record;
    formula jsonb;
    watermark text;
    event_seq text;
    calc jsonb;
    expected jsonb;
    core jsonb;
    result jsonb;
    wire constant text := 'mc04.rpt-source-manifest.synthetic.r1';
BEGIN
    IF sas.live_synthetic_marker() IS NULL THEN RAISE no_data_found; END IF;
    -- A replay supplies its own prior receipt. A latest read takes the unique
    -- receipt from provenance. Neither path accepts an artifact ID from a client.
    SELECT s.* INTO STRICT sn
      FROM rpt.source_snapshot s
     WHERE (s.tenant_id,s.scope_id,s.projection_key,s.id)=(p_tenant,p_scope,p_key,p_snapshot);
    IF EXISTS (SELECT FROM rpt.source_snapshot other
                WHERE (other.tenant_id,other.source_manifest_ref)=(p_tenant,sn.source_manifest_ref)
                  AND other.id<>sn.id) THEN
        RAISE no_data_found;
    END IF;

    SELECT a.object_bytes, a.content_hash AS digest, g.source_payload, rd.id AS report_id,
           rd.definition, m.coverage_rule, m.metric_key, d.scope_id AS registration_scope,
           d.definition_hash, doc.object_bytes AS formula_bytes
      INTO STRICT link
      FROM ops.evidence_artifact a
      JOIN ops.artifact_provenance g ON (g.tenant_id,g.artifact_id,g.content_hash)=(a.tenant_id,a.id,a.content_hash)
      JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id,ts.report_definition_id)=(g.tenant_id,g.id,g.subject_ref)
      JOIN ops.command_receipt r ON (r.tenant_id,r.id,r.scope_id)=(g.tenant_id,g.producer_receipt_id,g.scope_id)
      JOIN ops.occurrence o ON (o.tenant_id,o.id,o.actor_id,o.payload_hash)=(r.tenant_id,r.occurrence_id,r.actor_id,r.payload_hash)
      JOIN rpt.report_definition rd ON (rd.tenant_id,rd.id,rd.scope_id,rd.report_key)=(g.tenant_id,g.subject_ref,p_scope,p_key)
      JOIN rpt.metric_definition m ON (m.tenant_id,m.id)=(rd.tenant_id,rd.metric_version_ref)
      JOIN pol.registered_definition d ON (d.tenant_id,d.id,d.family_key)=(m.tenant_id,m.formula_ref,'formula_ref')
      JOIN ops.evidence_artifact doc ON (doc.tenant_id,doc.id,doc.content_hash)=(d.tenant_id,d.definition_artifact_id,d.definition_hash)
      JOIN iam.scope_registry rs ON (rs.tenant_id,rs.id)=(rd.tenant_id,rd.scope_id)
      JOIN iam.scope_registry ds ON (ds.tenant_id,ds.id)=(d.tenant_id,d.scope_id)
     WHERE (a.tenant_id,a.id)=(p_tenant,sn.source_manifest_ref)
       AND a.content_hash=encode(sha256(a.object_bytes),'hex')
       AND a.object_ref=p_tenant::text||'/'||a.id::text AND a.media_type='application/json'
       AND a.state='QUARANTINED' AND a.captured_at=sn.source_cutoff
       AND (g.scope_id,g.kind,g.subject_kind,g.verification_state)=(p_scope,'RPT_SOURCE_MANIFEST','SERVER_DERIVED',a.state)
       AND (g.origin_namespace,g.origin_id)=('rpt.source_snapshot',sn.id::text)
       AND (g.occurrence_id,g.origin_actor_id,g.origin_namespace,g.origin_id)=(o.id,o.actor_id,o.origin_namespace,o.origin_id)
       AND (g.origin_occurred_at,g.origin_submitted_at,g.recorded_at)=(o.occurred_at,o.submitted_at,r.created_at)
       AND o.state='RECORDED' AND o.occurred_at=sn.source_cutoff AND o.submitted_at=sn.source_cutoff
       AND (p_receipt IS NULL OR r.id=p_receipt)
       AND (r.action_key,r.contract_version,r.state)=('RefreshProjection',wire,'RECORDED')
       AND r.created_at=sn.source_cutoff AND r.committed_at IS NULL AND r.effect_refs='[]'::jsonb
       AND r.aggregate_versions='{}'::jsonb AND r.error_code IS NULL AND r.safe_next_action IS NULL
       AND r.payload_hash=ops.flat_evidence_hash(g.source_payload) AND r.payload_hash=g.source_hash
       AND r.result_projection=jsonb_build_object('artifact_id',a.id,'content_hash',a.content_hash,'status',a.state)
       AND r.result_hash=ops.flat_evidence_hash(r.result_projection)
       AND r.native_evidence_result=g.source_result
       AND g.source_payload=jsonb_build_object('scope_id',p_scope,'kind',g.kind,'subject_kind',g.subject_kind,
           'subject_id',rd.id,'quarantined_object_ref',a.object_ref,'expected_content_hash',a.content_hash,
           'projection_key',p_key,'source_watermark',g.source_payload->>'source_watermark')
       AND rd.state='PUBLISHED' AND m.state='PUBLISHED' AND m.id=sn.metric_version_id
       AND d.schema_version='mc04.metric-coverage.synthetic.r1'
       AND m.units='CASE' AND m.basis='EXACT_ELIGIBLE_CASE_SET'
       AND doc.content_hash=encode(sha256(doc.object_bytes),'hex')
       AND d.effective_from<=m.created_at AND (d.effective_to IS NULL OR m.created_at<d.effective_to)
       AND rs.scope_kind=m.coverage_rule->>'scope_kind'
       AND (ds.scope_kind='TENANT' OR (ds.scope_kind='BUSINESS' AND rs.business_id=ds.business_id) OR ds.id=rs.id);

    -- Use only the original reviewed formula and its exact registered sources.
    formula := convert_from(link.formula_bytes,'UTF8')::jsonb;
    IF pol.metric_coverage_violation(formula) IS NOT NULL
       OR formula->>'scope_id' IS DISTINCT FROM link.registration_scope::text
       OR link.metric_key IS DISTINCT FROM (formula->>'metric_key')||':'||(formula->>'dimension_key')
       OR link.coverage_rule IS DISTINCT FROM ((formula-'scope_id') || jsonb_build_object(
           'family','METRIC_COVERAGE','definition_hash',link.definition_hash,'registration_scope_id',link.registration_scope))
       OR link.definition IS DISTINCT FROM jsonb_build_object('kind','METRIC_COVERAGE_PROJECTION',
           'schema_version','mc04.rpt-report.synthetic.r1','projection_key',p_key,'dimension_key',formula->>'dimension_key')
       OR sn.filter_digest IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_object(
           'scope_id',p_scope,'projection_key',p_key,'dimension_key',link.definition->>'dimension_key')::text,'UTF8')),'hex')
       OR EXISTS (
           SELECT FROM jsonb_array_elements_text(formula->'required_source_version_ids') source(id)
            WHERE NOT EXISTS (
                SELECT FROM pol.registered_definition x
                JOIN ops.evidence_artifact b ON (b.tenant_id,b.id,b.content_hash)=(x.tenant_id,x.definition_artifact_id,x.definition_hash)
                WHERE (x.tenant_id,x.id,x.scope_id,x.family_key)=(p_tenant,source.id::uuid,link.registration_scope,'formula_version_ref')
                  AND b.content_hash=encode(sha256(b.object_bytes),'hex'))) THEN
        RAISE no_data_found;
    END IF;

    -- The event high-water mark belongs to this occurrence, not today's cursor.
    watermark := link.source_payload->>'source_watermark';
    event_seq := split_part(watermark,'#',2);
    IF watermark IS DISTINCT FROM api._instant(sn.source_cutoff)||'#'||event_seq
       OR event_seq IS NULL OR event_seq COLLATE "C" !~ '^(0|[1-9][0-9]{0,18})$'
       -- Zero is the historical empty-stream sentinel. A nonzero pin must
       -- resolve to one event within this tenant, even after the head advances.
       OR (event_seq<>'0' AND (SELECT count(*) FROM int.canonical_event e
                                WHERE e.tenant_id=p_tenant AND e.sequence=event_seq::bigint)<>1) THEN
        RAISE no_data_found;
    END IF;

    -- Reconstruct 069 bytes at the immutable version and cutoff, never the
    -- latest definition. This also checks source order, coverage flags, NULL
    -- counts for UNKNOWN, the reason, and the exact closed output shape.
    calc := rpt.metric_coverage_output(p_tenant,p_scope,sn.metric_version_id,sn.source_cutoff);
    core := jsonb_build_object('eligible_count',calc->'eligible_count','covered_count',calc->'covered_count',
        'unknown_count',calc->'unknown_count','coverage_state',calc->'coverage_state',
        'coverage_ratio',calc->'coverage_ratio','source_watermark',watermark);
    expected := jsonb_build_object('schema',wire,
        'label','SERVER-DERIVED by C/74 RefreshProjection from native rows (MC04 final ruling E-2, TR-03); synthetic',
        'tenant_id',p_tenant,'scope_id',p_scope,'projection_key',p_key,'report_definition_id',link.report_id,
        'metric_version_id',sn.metric_version_id,'source_watermark',watermark,'mandatory_source',calc->'mandatory_source',
        'reason_key',calc->'reason_key','sources',calc->'sources','output',core);
    result := core || jsonb_build_object('manifest_digest',link.digest);
    IF link.object_bytes IS DISTINCT FROM convert_to(expected::text,'UTF8')
       OR sn.coverage_state IS DISTINCT FROM core->>'coverage_state'
       OR sn.snapshot_hash IS DISTINCT FROM encode(sha256(convert_to(result::text,'UTF8')),'hex') THEN
        RAISE no_data_found;
    END IF;
    RETURN jsonb_build_object('output',result,'reason_key',expected->'reason_key');
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN
    RAISE EXCEPTION 'HELD: RPT_SOURCE_MANIFEST_UNQUALIFIED: snapshot evidence does not match its producer' USING ERRCODE='55000';
END $$;

-- Initialize only the new private routine, in the creating transaction (069).
REVOKE ALL ON FUNCTION rpt.qualified_source_snapshot(uuid,uuid,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rpt.qualified_source_snapshot(uuid,uuid,text,uuid,uuid) TO c10_definer;


-- HW5 → TR-002A. Preserve the native writer and both API contracts.
CREATE OR REPLACE FUNCTION api.refresh_scoped_projection(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (snapshot_id uuid, coverage_state text, reason_key text, output jsonb, command_receipt_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; pk text; w record; prior ops.command_receipt;
    who record; checked_at timestamptz;
    rd rpt.report_definition; at timestamptz; seq bigint; ev uuid; wm text; calc jsonb; core jsonb; man jsonb; b bytea; dg text; outp jsonb;
    srcp jsonb; h text; res jsonb; s bigint; cur rpt.projection_cursor; sn rpt.source_snapshot;
    sid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); prov uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['projection_key','scope_id']
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'projection_key') = 'string' AND (q->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'projection_refresh_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; pk := q->>'projection_key';
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RefreshProjection over a synthetic-only METRIC_COVERAGE metric' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RefreshProjection');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RefreshProjection');
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.projection.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    -- Reuse the 051 proof after the idempotency wait, before reading any receipt.
    SELECT * INTO who FROM api._prove_scoped(p_subject,p_tenant,sc,'RefreshProjection');
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RefreshProjection',p_idempotency_key);
    IF NOT FOUND THEN
        -- Only a new refresh waits for the cursor. Check the grant again
        -- after that second wait, before selecting the report or writing.
        PERFORM pg_advisory_xact_lock(hashtextextended('rpt.projection.cursor:'||p_tenant::text||':'||sc::text||':'||pk, 0));
        SELECT * INTO who FROM api._prove_scoped(p_subject,p_tenant,sc,'RefreshProjection');
    END IF;
    IF (who.principal_id,who.membership_id) IS DISTINCT FROM (w.actor_id,w.membership_id) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- 008 and 051 resolve root membership and the scope chain at statement
    -- start. A lock wait can cross an interval boundary without a row change.
    -- Check the same membership (including ambiguity) and every ancestor at
    -- one live instant, under the shared barrier already held by _prove_scoped.
    checked_at := clock_timestamp();
    IF NOT (SELECT count(*)=1 AND bool_and(m.id=who.membership_id AND m.state='ACTIVE')
              FROM iam.membership m JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(m.tenant_id,m.scope_id)
             WHERE (m.tenant_id,m.principal_id,r.scope_kind)=(p_tenant,who.principal_id,'TENANT')
               AND m.valid_from<=checked_at AND (m.valid_to IS NULL OR checked_at<m.valid_to))
       OR (SELECT bool_and(r.valid_from<=checked_at AND (r.valid_to IS NULL OR checked_at<r.valid_to))
             FROM iam.scope_chain(p_tenant,sc) chain
             JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(p_tenant,chain.scope_id)) IS NOT TRUE THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF prior.id IS NOT NULL THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        -- Resolve only the original producer's snapshot. Do not cast unverified result JSON or look up a successor.
        SELECT x.* INTO sn FROM ops.artifact_provenance g
          JOIN rpt.source_snapshot x ON (x.tenant_id,x.source_manifest_ref)=(g.tenant_id,g.artifact_id) AND x.id::text=g.origin_id
           AND g.scope_id=x.scope_id AND g.source_payload->>'projection_key'=x.projection_key
         WHERE (g.tenant_id,g.producer_receipt_id)=(p_tenant,prior.id);
        IF prior.scope_id<>sc OR (sn.id IS NOT NULL AND sn.projection_key<>pk) THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505';
        END IF;
        man := rpt.qualified_source_snapshot(p_tenant,sc,pk,sn.id,prior.id);
        RETURN QUERY SELECT sn.id, sn.coverage_state, man->>'reason_key', man->'output', prior.id, true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO rd FROM rpt.report_definition r WHERE (r.tenant_id,r.scope_id,r.report_key)=(p_tenant,sc,pk) ORDER BY r.revision DESC LIMIT 1;
    IF NOT FOUND THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN QUERY SELECT NULL::uuid, 'UNKNOWN'::text, 'NO_METRIC_DEFINITION'::text, NULL::jsonb, NULL::uuid, false; RETURN;
    END IF;
    -- the pinned watermark: the cutoff instant and the tenant's canonical event high-water mark
    at := clock_timestamp();
    -- The cursor records an event ID but the manifest records only its
    -- sequence. Select and check the maximum in a single statement snapshot.
    BEGIN
        SELECT e.id, e.sequence INTO STRICT ev, seq FROM int.canonical_event e
         WHERE e.tenant_id=p_tenant ORDER BY e.sequence DESC FETCH FIRST 1 ROW WITH TIES;
    EXCEPTION WHEN no_data_found THEN
        ev := NULL;
        seq := 0;
    WHEN too_many_rows THEN
        RAISE EXCEPTION 'HELD: RPT_SOURCE_MANIFEST_UNQUALIFIED: ambiguous source watermark' USING ERRCODE='55000';
    END;
    wm := api._instant(at)||'#'||seq::text;
    calc := rpt.metric_coverage_output(p_tenant, sc, rd.metric_version_ref, at);
    core := jsonb_build_object('eligible_count',calc->'eligible_count','covered_count',calc->'covered_count','unknown_count',calc->'unknown_count',
        'coverage_state',calc->'coverage_state','coverage_ratio',calc->'coverage_ratio','source_watermark',wm);
    man := jsonb_build_object('schema','mc04.rpt-source-manifest.synthetic.r1','label','SERVER-DERIVED by C/74 RefreshProjection from native rows (MC04 final ruling E-2, TR-03); synthetic',
        'tenant_id',p_tenant,'scope_id',sc,'projection_key',pk,'report_definition_id',rd.id,'metric_version_id',rd.metric_version_ref,
        'source_watermark',wm,'mandatory_source',calc->'mandatory_source','reason_key',calc->'reason_key','sources',calc->'sources','output',core);
    b := convert_to(man::text, 'UTF8'); dg := encode(sha256(b), 'hex');
    outp := core || jsonb_build_object('manifest_digest', dg);
    srcp := jsonb_build_object('scope_id',sc,'kind','RPT_SOURCE_MANIFEST','subject_kind','SERVER_DERIVED','subject_id',rd.id,
        'quarantined_object_ref',p_tenant::text||'/'||aid::text,'expected_content_hash',dg,'projection_key',pk,'source_watermark',wm);
    h := ops.flat_evidence_hash(srcp);
    res := jsonb_build_object('artifact_id', aid, 'content_hash', dg, 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'rpt.source_snapshot',sid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RefreshProjection',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'mc04.rpt-source-manifest.synthetic.r1',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,p_tenant::text||'/'||aid::text,dg,'application/json',at,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,'RPT_SOURCE_MANIFEST','SERVER_DERIVED',rd.id,dg,'QUARANTINED',srcp);
    INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,report_definition_id) VALUES (gen_random_uuid(),p_tenant,prov,rd.id);
    INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (sid,p_tenant,sc,pk,rd.metric_version_ref,at,
        encode(sha256(convert_to(jsonb_build_object('scope_id',sc,'projection_key',pk,'dimension_key',rd.definition->>'dimension_key')::text,'UTF8')),'hex'),
        aid,encode(sha256(convert_to(outp::text,'UTF8')),'hex'),calc->>'coverage_state');
    SELECT * INTO cur FROM rpt.projection_cursor x WHERE (x.tenant_id,x.scope_id,x.projection_key)=(p_tenant,sc,pk);
    IF FOUND THEN
        UPDATE rpt.projection_cursor x SET version=cur.version+1, updated_at=at, last_event_id=ev, last_sequence=seq, updated_through=at, state='CURRENT'
         WHERE x.tenant_id=p_tenant AND x.id=cur.id;
    ELSE
        INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,sc,pk,ev,seq,at,'CURRENT');
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RefreshProjection', 'rpt.source_snapshot', sid, h::char(64));
    RETURN QUERY SELECT sid, calc->>'coverage_state', calc->>'reason_key', outp, rcp, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.read_scoped_projection(p_subject text, p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; ps integer; c jsonb; pk text;
    sn rpt.source_snapshot; qualified jsonb; why text; who record; checked_at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('scope_id','projection_key','page_size','cursor'))
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'projection_key') = 'string' AND (q->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND jsonb_typeof(q->'page_size') = 'number' AND (q->>'page_size') ~ '^[0-9]{1,3}$';
    IF ok THEN ps := (q->>'page_size')::integer; ok := ps BETWEEN 1 AND 500; END IF;
    c := q->'cursor';
    IF ok AND c IS NOT NULL AND jsonb_typeof(c) <> 'null' THEN
        ok := jsonb_typeof(c) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(c) k WHERE k NOT IN ('scope_id','projection_key','sequence'))
              AND jsonb_typeof(c->'scope_id') = 'string'
              AND (c->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND jsonb_typeof(c->'projection_key') = 'string' AND (c->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
              AND jsonb_typeof(c->'sequence') = 'number' AND (c->>'sequence') COLLATE "C" ~ '^[0-9]{1,18}$';
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'projection_read_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; pk := q->>'projection_key';
    -- MC04 A5: with no metric definition the only answer is UNKNOWN, so the action is not opened to real tenants before its producer exists
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReadScopedProjection has no qualified metric definition to read outside a live synthetic isolation context (AP-06 binding trigger: no metric definitions without E-2 or qualified coverage); re-entry MC04 19:53 Q-2 (formula_ref and an actual qualified METRIC_COVERAGE definition) and its own non-synthetic admission'
            USING ERRCODE='55000'; END IF;
    -- live authority at the scope (inserts nothing), context, admission
    SELECT * INTO who FROM api._prove_scoped(p_subject, p_tenant, sc, 'ReadScopedProjection');
    -- 008 and 051 resolve root membership and the scope chain at statement
    -- start. A lock wait can cross an interval boundary without a row change.
    -- Check the same membership (including ambiguity) and every ancestor at
    -- one live instant, under the shared barrier already held by _prove_scoped.
    checked_at := clock_timestamp();
    IF NOT (SELECT count(*)=1 AND bool_and(m.id=who.membership_id AND m.state='ACTIVE')
              FROM iam.membership m JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(m.tenant_id,m.scope_id)
             WHERE (m.tenant_id,m.principal_id,r.scope_kind)=(p_tenant,who.principal_id,'TENANT')
               AND m.valid_from<=checked_at AND (m.valid_to IS NULL OR checked_at<m.valid_to))
       OR (SELECT bool_and(r.valid_from<=checked_at AND (r.valid_to IS NULL OR checked_at<r.valid_to))
             FROM iam.scope_chain(p_tenant,sc) chain
             JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(p_tenant,chain.scope_id)) IS NOT TRUE THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReadScopedProjection');
    IF c IS NOT NULL AND jsonb_typeof(c) <> 'null' AND ((c->>'scope_id')::uuid <> sc OR c->>'projection_key' <> pk) THEN
        RAISE EXCEPTION 'projection_cursor_scope_mismatch' USING ERRCODE='23514'; END IF;
    -- Choose exactly one snapshot before validation. An incomplete evidence
    -- chain must never hide the latest row or promote an older version.
    SELECT * INTO sn FROM rpt.source_snapshot x WHERE (x.tenant_id,x.scope_id,x.projection_key)=(p_tenant,sc,pk)
     ORDER BY x.source_cutoff DESC,x.id LIMIT 1;
    IF NOT FOUND THEN
        IF EXISTS (SELECT FROM rpt.report_definition r WHERE (r.tenant_id,r.scope_id,r.report_key)=(p_tenant,sc,pk)) THEN
            why := 'NO_SNAPSHOT';
        ELSE
            why := 'NO_METRIC_DEFINITION';
        END IF;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('scope_id',sc,'projection_key',pk,'coverage_state','UNKNOWN','reason_key',why,
                                  'rows','[]'::jsonb,'next_cursor',NULL);
    END IF;
    qualified := rpt.qualified_source_snapshot(p_tenant,sc,pk,sn.id,NULL);
    -- Bind the optional sequence to this qualified snapshot, never to a
    -- separately sampled live cursor. Compare canonical digits losslessly.
    IF c IS NOT NULL AND jsonb_typeof(c)<>'null'
       AND (c->>'sequence') IS DISTINCT FROM split_part(qualified#>>'{output,source_watermark}', '#', 2) THEN
        RAISE EXCEPTION 'projection_cursor_sequence_mismatch' USING ERRCODE='23514',
            HINT='Request a fresh projection without a cursor.';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'coverage_state', sn.coverage_state, 'reason_key', qualified->>'reason_key',
        'snapshot_id', sn.id, 'rows', jsonb_build_array(qualified->'output'), 'next_cursor', NULL);
END $$;
