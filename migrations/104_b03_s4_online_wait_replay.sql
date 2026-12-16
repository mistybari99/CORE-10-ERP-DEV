-- MC06-WRITE-0013-20261215. Detached S4 successor for the Lead's ordered transaction.
-- Replace only the two 063 bodies. Fail closed if an intervening delivery changed either.
-- Never mint a second decision on replay. Re-prove the bound actor and grant after
-- each wait. 008 and 051 evaluate membership and scope at statement start, so
-- also enforce their windows (including ambiguous memberships) at the live clock.
DO $check$
BEGIN
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api.capture_occurrence(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM 'a1bf58775356b09620def5f55080bd3e87b040018704f24e50cfd9f1da721160'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api.resolve_duplicate(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '9ce01fb7ca4c60565bac4ce8dde1fcc4718a5350f94559909a71f33d7be933b8'
    THEN RAISE EXCEPTION 'S4 base differs from reviewed 063'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.capture_occurrence(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (occurrence_id uuid, receipt_id uuid, state text, dedup_case_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; af jsonb; ok boolean; oa timestamptz; h char(64); fp char(64); idh char(64); w record; prior ops.command_receipt;
        f ops.paper_form_version; sc uuid; ns text; at timestamptz; s bigint; same ops.occurrence; firstocc uuid; st text := 'CAPTURED'; dc uuid;
        vals jsonb; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    -- 1. structural (C/81 request schema)
    af := q->'actual_facts';
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['actual_facts','evidence_ids','form_version_id','occurred_at','origin_id']
          AND ops._s4_uuid(q->'form_version_id') AND ops._s4_key(q->'origin_id') AND jsonb_typeof(q->'occurred_at') = 'string'
          AND (q->>'occurred_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') <= 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') e WHERE NOT ops._s4_uuid(e))
          AND (SELECT count(DISTINCT e) FROM jsonb_array_elements(q->'evidence_ids') e) = jsonb_array_length(q->'evidence_ids')
          AND jsonb_typeof(af) = 'object' AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(af) k) = ARRAY['form_hash','form_schema_version_id','values']
          AND ops._s4_uuid(af->'form_schema_version_id') AND jsonb_typeof(af->'form_hash') = 'string' AND (af->>'form_hash') COLLATE "C" ~ '^[0-9a-f]{64}$'
          AND jsonb_typeof(af->'values') = 'array' AND jsonb_array_length(af->'values') BETWEEN 1 AND 200
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(af->'values') v WHERE NOT ops._fact_value_valid(v));
    IF coalesce(ok, false) THEN BEGIN oa := (q->>'occurred_at')::timestamptz; ok := isfinite(oa); EXCEPTION WHEN OTHERS THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'capture_request_invalid' USING ERRCODE='23514'; END IF;
    -- 2. hold, before authority and admission
    IF jsonb_array_length(q->'evidence_ids') > 0 THEN
        RAISE EXCEPTION 'HELD: CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED: CaptureOccurrence evidence_ids (no admitted capture evidence pair; physical evidence stays with the client); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer; a non-empty array is refused, never discarded'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(af->'values') v WHERE v->>'kind' = 'REFERENCE') THEN
        RAISE EXCEPTION 'HELD: CAPTURE_REFERENCE_NOT_ADMITTED: CaptureOccurrence REFERENCE value (no reference-kind registry dispatch admitted in B03); re-entry: a reviewed reference-kind resolution per reference_kind'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','CaptureOccurrence','tenant_id',p_tenant,'request',q - 'occurred_at','occurred_at',api._instant(oa)));
    -- 3. the form fixes the scope; an unknown form meets authority at the tenant root first (no existence oracle)
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT * INTO f FROM ops.paper_form_version x WHERE x.tenant_id = p_tenant AND x.id = (q->>'form_version_id')::uuid;
    PERFORM set_config('c10.aud_tenant', '', true);
    -- D-37 before authority, for members of the tenant only: a non-member meets authority (42501) whether the form exists or not
    IF f.id IS NOT NULL AND EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) m WHERE m.principal_id IS NOT NULL)
       AND EXISTS (SELECT FROM jsonb_array_elements(af->'values') v JOIN jsonb_array_elements(f.field_schema->'fields') x ON x->>'key' = v->>'key'
               WHERE (x->>'sensitive')::boolean) THEN
        RAISE EXCEPTION 'HELD: CAPTURE_SENSITIVE_FACT_HELD: CaptureOccurrence value of a sensitive field (no reviewed privacy / retention rule for captured facts); re-entry: an Owner-approved privacy and retention rule (OD-A8 candidate)'
            USING ERRCODE='55000'; END IF;
    sc := coalesce(f.scope_id, mdm._tenant_root(p_tenant));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CaptureOccurrence');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('CaptureOccurrence');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.capture.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key) = (p_tenant,'CaptureOccurrence',p_idempotency_key);
    IF FOUND THEN
        -- Current authority before comparing or returning a stored result.
        IF NOT EXISTS (
            SELECT FROM api._prove_scoped(p_subject, p_tenant, sc, 'CaptureOccurrence') a
            WHERE (a.principal_id,a.membership_id)=(w.actor_id,w.membership_id)
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        at := clock_timestamp();
        IF NOT EXISTS (
            SELECT FROM iam.scope_chain(p_tenant,sc) c
            JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(p_tenant,c.scope_id)
            HAVING bool_and(r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to))
               AND bool_or(c.scope_id=sc) AND bool_or(c.scope_kind='TENANT')
        ) OR NOT EXISTS (
            SELECT FROM iam.membership m
            WHERE m.tenant_id=p_tenant AND m.principal_id=w.actor_id
              AND m.scope_id=(SELECT c.scope_id FROM iam.scope_chain(p_tenant,sc) c WHERE c.scope_kind='TENANT')
              AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to)
            HAVING count(*)=1 AND bool_and(m.id=w.membership_id AND m.state='ACTIVE')
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.occurrence_id, prior.id, prior.result_projection->>'state', (prior.result_projection->>'dedup_case_id')::uuid,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='ops.occurrence' AND a.subject_id=prior.occurrence_id AND a.action_key='CaptureOccurrence'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. the form, time, agreement, typed facts
    IF f.id IS NULL THEN RAISE EXCEPTION 'form_version_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF oa > at + interval '5 seconds' THEN RAISE EXCEPTION 'occurred_at_in_future' USING ERRCODE='23514'; END IF;
    IF oa < f.effective_from THEN RAISE EXCEPTION 'form_not_in_force' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM ops.paper_form_version x WHERE x.tenant_id = p_tenant AND x.scope_id = f.scope_id AND x.form_key = f.form_key
               AND x.revision > f.revision AND x.effective_from <= oa) THEN RAISE EXCEPTION 'form_superseded' USING ERRCODE='23514'; END IF;
    IF (af->>'form_schema_version_id')::uuid <> f.id OR af->>'form_hash' <> api._payload_hash(f.field_schema) THEN
        RAISE EXCEPTION 'capture_form_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT (f.field_schema->'allowed_action_keys') ? 'CaptureOccurrence' THEN RAISE EXCEPTION 'form_action_not_allowed' USING ERRCODE='23514'; END IF;
    IF NOT ops._form_facts_valid(f.field_schema, af->'values') THEN RAISE EXCEPTION 'capture_facts_invalid' USING ERRCODE='23514'; END IF;
    -- 6. origin and duplicate, serialized per form version
    ns := 'b03.capture:'||f.id::text;
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', v->>'key', 'kind', v->>'kind', 'value', CASE v->>'kind'
               WHEN 'DECIMAL' THEN to_jsonb(trim_scale((v->>'value')::numeric)::text)
               WHEN 'DATETIME' THEN to_jsonb(api._instant((v->>'value')::timestamptz))
               ELSE v->'value' END) ORDER BY v->>'key'), '[]'::jsonb) INTO vals FROM jsonb_array_elements(af->'values') v;
    fp := api._payload_hash(jsonb_build_object('form_version_id', f.id, 'occurred_at', api._instant(oa), 'values', vals));
    idh := api._payload_hash(jsonb_build_object('form_version_id', f.id, 'identity',
        (SELECT coalesce(jsonb_agg(v ORDER BY v->>'key'), '[]'::jsonb) FROM jsonb_array_elements(vals) v WHERE (f.field_schema->'identity_keys') ? (v->>'key'))));
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.capture:'||p_tenant::text||':'||f.id::text, 0));
    SELECT * INTO same FROM ops.occurrence o WHERE o.tenant_id = p_tenant AND o.origin_namespace = ns AND o.origin_id = q->>'origin_id';
    IF FOUND THEN
        -- Current authority before comparing or returning a stored result.
        IF NOT EXISTS (
            SELECT FROM api._prove_scoped(p_subject, p_tenant, sc, 'CaptureOccurrence') a
            WHERE (a.principal_id,a.membership_id)=(w.actor_id,w.membership_id)
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        at := clock_timestamp();
        IF NOT EXISTS (
            SELECT FROM iam.scope_chain(p_tenant,sc) c
            JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(p_tenant,c.scope_id)
            HAVING bool_and(r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to))
               AND bool_or(c.scope_id=sc) AND bool_or(c.scope_kind='TENANT')
        ) OR NOT EXISTS (
            SELECT FROM iam.membership m
            WHERE m.tenant_id=p_tenant AND m.principal_id=w.actor_id
              AND m.scope_id=(SELECT c.scope_id FROM iam.scope_chain(p_tenant,sc) c WHERE c.scope_kind='TENANT')
              AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to)
            HAVING count(*)=1 AND bool_and(m.id=w.membership_id AND m.state='ACTIVE')
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        IF same.actor_id <> w.actor_id THEN RAISE EXCEPTION 'occurrence_origin_captured_by_another_actor' USING ERRCODE='23505'; END IF;
        IF same.payload_hash <> fp THEN RAISE EXCEPTION 'occurrence_origin_conflict' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.occurrence_id, c.id, c.result_projection->>'state', (c.result_projection->>'dedup_case_id')::uuid,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='ops.occurrence' AND a.subject_id=c.occurrence_id AND a.action_key='CaptureOccurrence'), true
          FROM ops.command_receipt c WHERE c.tenant_id = p_tenant AND c.occurrence_id = same.id AND c.action_key = 'CaptureOccurrence';
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT c.occurrence_id INTO firstocc FROM ops.command_receipt c
      WHERE c.tenant_id = p_tenant AND c.action_key = 'CaptureOccurrence' AND c.result_projection->>'form_version_id' = f.id::text
        AND c.result_projection->>'identity_hash' = idh ORDER BY c.created_at, c.id LIMIT 1;
    IF firstocc IS NOT NULL THEN st := 'CONFLICT'; dc := gen_random_uuid(); END IF;
    res := jsonb_build_object('occurrence_id', occ, 'receipt_id', rcp, 'state', st, 'dedup_case_id', dc, 'form_version_id', f.id,
        'origin_id', q->>'origin_id', 'occurred_at', api._instant(oa), 'actual_facts', af, 'identity_hash', idh);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,ns,q->>'origin_id',fp,w.actor_id,oa,at,'CAPTURED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CaptureOccurrence',p_idempotency_key,h,'CAPTURED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    IF dc IS NOT NULL THEN
        INSERT INTO ops.dedup_case (id,tenant_id,version,created_at,updated_at,first_occurrence_id,second_occurrence_id,decision,evidence_ref,state,reason,opened_receipt_id,resolution_receipt_id)
          VALUES (dc,p_tenant,1,at,at,least(firstocc,occ),greatest(firstocc,occ),'UNRESOLVED',NULL,'OPEN',NULL,rcp,NULL);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'CaptureOccurrence', 'ops.occurrence', occ, h);
    RETURN QUERY SELECT occ, rcp, st, dc, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.resolve_duplicate(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (dedup_case_id uuid, occurrence_ids uuid[], state text, decision text, version bigint, receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; k ops.dedup_case; sc uuid; at timestamptz; s bigint; n int;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(q) x) = ARRAY['decision','dedup_case_id','evidence_ids','reason']
          AND ops._s4_uuid(q->'dedup_case_id')
          AND jsonb_typeof(q->'decision') = 'string' AND q->>'decision' IN ('SAME_OCCURRENCE','DISTINCT_OCCURRENCE','UNRESOLVED')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') <= 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') e WHERE NOT ops._s4_uuid(e))
          AND (SELECT count(DISTINCT e) FROM jsonb_array_elements(q->'evidence_ids') e) = jsonb_array_length(q->'evidence_ids');
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'dedup_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 0 THEN
        RAISE EXCEPTION 'HELD: DEDUP_EVIDENCE_PAIR_NOT_ADMITTED: ResolveDuplicate evidence_ids (evidence-backed decision; no admitted evidence pair); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer; a non-empty array is refused, never discarded'
            USING ERRCODE='55000'; END IF;
    IF q->>'decision' = 'UNRESOLVED' THEN RAISE EXCEPTION 'dedup_decision_not_resolving' USING ERRCODE='23514'; END IF;
    IF q->>'decision' = 'DISTINCT_OCCURRENCE' THEN
        RAISE EXCEPTION 'HELD: DEDUP_DECISION_NOT_PROVEN: ResolveDuplicate % with no evidence (the typed identity facts prove only SAME_OCCURRENCE); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer',
            q->>'decision' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ResolveDuplicate','tenant_id',p_tenant,'request',q));
    -- the case fixes the scope (its opening receipt's scope); an unknown case meets authority at the tenant root first
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT * INTO k FROM ops.dedup_case x WHERE x.tenant_id = p_tenant AND x.id = (q->>'dedup_case_id')::uuid;
    SELECT c.scope_id INTO sc FROM ops.command_receipt c WHERE c.tenant_id = p_tenant AND c.id = k.opened_receipt_id;
    PERFORM set_config('c10.aud_tenant', '', true);
    sc := coalesce(sc, mdm._tenant_root(p_tenant));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ResolveDuplicate');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ResolveDuplicate');
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.dedup_case.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key) = (p_tenant,'ResolveDuplicate',p_idempotency_key);
    IF FOUND THEN
        -- Current authority before comparing or returning a stored result.
        IF NOT EXISTS (
            SELECT FROM api._prove_scoped(p_subject, p_tenant, sc, 'ResolveDuplicate') a
            WHERE (a.principal_id,a.membership_id)=(w.actor_id,w.membership_id)
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        at := clock_timestamp();
        IF NOT EXISTS (
            SELECT FROM iam.scope_chain(p_tenant,sc) c
            JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(p_tenant,c.scope_id)
            HAVING bool_and(r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to))
               AND bool_or(c.scope_id=sc) AND bool_or(c.scope_kind='TENANT')
        ) OR NOT EXISTS (
            SELECT FROM iam.membership m
            WHERE m.tenant_id=p_tenant AND m.principal_id=w.actor_id
              AND m.scope_id=(SELECT c.scope_id FROM iam.scope_chain(p_tenant,sc) c WHERE c.scope_kind='TENANT')
              AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to)
            HAVING count(*)=1 AND bool_and(m.id=w.membership_id AND m.state='ACTIVE')
        ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'dedup_case_id')::uuid,
            ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(prior.result_projection->'occurrence_ids') x), prior.result_projection->>'state',
            prior.result_projection->>'decision', (prior.result_projection->>'version')::bigint, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='ops.dedup_case' AND a.subject_id=(prior.result_projection->>'dedup_case_id')::uuid AND a.action_key='ResolveDuplicate'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF k.id IS NULL THEN RAISE EXCEPTION 'dedup_case_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.dedup_case:'||p_tenant::text||':'||k.id::text, 0));
    IF NOT EXISTS (SELECT FROM ops.dedup_case x WHERE x.tenant_id = p_tenant AND x.id = k.id AND x.state = 'OPEN' AND x.version = 1) THEN
        RAISE EXCEPTION 'dedup_case_not_open' USING ERRCODE='23514'; END IF;
    -- MC04 19:53 Q-1 (C/83): an empty evidence_ids never manufactures a resolution. Only the original typed facts may prove it: the form's
    -- identity facts of both captures agree, which proves SAME_OCCURRENCE; nothing typed proves DISTINCT_OCCURRENCE, so it waits for evidence.
    IF (SELECT count(*) <> 2 OR count(DISTINCT c.result_projection->>'identity_hash') <> 1
            FROM ops.command_receipt c WHERE c.tenant_id = p_tenant AND c.action_key = 'CaptureOccurrence'
              AND c.occurrence_id IN (k.first_occurrence_id, k.second_occurrence_id)) THEN
        RAISE EXCEPTION 'HELD: DEDUP_DECISION_NOT_PROVEN: ResolveDuplicate % with no evidence (the typed identity facts prove only SAME_OCCURRENCE); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer',
            q->>'decision' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('dedup_case_id', k.id, 'occurrence_ids', jsonb_build_array(k.first_occurrence_id, k.second_occurrence_id),
        'state', 'RESOLVED', 'decision', q->>'decision', 'version', 2);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.dedup_case',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ResolveDuplicate',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    UPDATE ops.dedup_case x SET version = 2, updated_at = at, decision = q->>'decision', state = 'RESOLVED', reason = q->>'reason', resolution_receipt_id = rcp
      WHERE x.tenant_id = p_tenant AND x.id = k.id AND x.state = 'OPEN' AND x.version = 1;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'dedup_case_not_open' USING ERRCODE='23514'; END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ResolveDuplicate', 'ops.dedup_case', k.id, h);
    RETURN QUERY SELECT k.id, ARRAY[k.first_occurrence_id, k.second_occurrence_id], 'RESOLVED'::text, q->>'decision', 2::bigint, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
