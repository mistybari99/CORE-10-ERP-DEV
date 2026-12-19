-- 111 B03 catch-up Q-D-063-D37 (K-3 slice B03-D37; H-17.2, card #115). MC04 final ruling 2026-12-11 section 3 Q-D, D37 ACCEPT-MODIFIED:
-- "do authorization before any field/existence-specific refusal, return indistinguishable 42501/denial to unauthorized tenant member and
-- outsider; fix disclosed member-without-grant leakage now ... Fix grace supersession, enums, unindexed lookup and outstanding NITs with
-- tests". Synthetic-only; no table, FK, grant, policy, registry or hold change. Sensitive and REFERENCE values stay refused (55000).
--   1. api.capture_occurrence (104): the sensitive-value hold moves after api._mint_scoped, so a tenant member without the CaptureOccurrence
--      grant gets the same 42501 as an outsider, for a known and an unknown form. The request-only refusals (shape 23514, evidence_ids and
--      REFERENCE 55000, tenant not ACTIVE 55000) stay before authority: they read nothing of the tenant's forms. Step 5 takes the form's
--      revision lock shared before the supersession check.
--   2. api._publish_synthetic_form_version (063): the 5 s grace cannot supersede a committed capture: a revision whose effective_from is at
--      or before the occurred_at of a capture on an earlier revision of the same form is refused 23514 form_effective_from_before_capture.
--   3. ops._form_schema_valid (063): allowed_values on ENUM fields only; an ENUM field lists 1..1000 distinct values, each of the ENUM fact
--      pattern ^[A-Za-z0-9_.:/-]{1,160}$ (063 accepted an ENUM without values and values no ENUM fact could match). Forms already stored
--      are not re-validated (a disposable synthetic database has none that 063's tests did not make).
--   4. ops.command_receipt gets the partial index of the CaptureOccurrence duplicate lookup (tenant, form version, identity hash, first by
--      created_at, id), which 063 / 104 answered by a scan of the tenant's receipts.
-- Disclosed (not closed here):
--   a. An unknown form fixes no scope, so it meets authority at the tenant root (the C21-FF-16 rule of 106). An actor allowed there
--      therefore tells an unknown form (23503) from a known form at a leaf where it holds no ALLOW (42501): with R-08 inheritance OFF that
--      is every root-only grantee, not only one refused by a DENY. An actor without root authority learns nothing (42501 for both).
--   b. The tenant-state refusal (55000 tenant not ACTIVE) stays before authority, as in every writer since 043: an outsider tells a tenant
--      id that is not ACTIVE or does not exist (55000) from an ACTIVE one (42501). It reads nothing of the tenant's forms.
--   c. 42501 carries _prove_scoped's DETAIL (NOT_A_MEMBER for an outsider, NO_CURRENT_GRANT for a member); the route forwards only the
--      code and message, so the two refusals match for a user, not for a database-level caller.
--   d. An ENUM form stored before 111 without allowed_values still accepts any value of the ENUM pattern (ops._form_facts_valid keeps that
--      branch). The publisher's new check reads every capture of the form's revisions under the form lock (no occurred_at index).
-- Fail closed if an intervening delivery changed any of the three bodies.
DO $check$
BEGIN
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api.capture_occurrence(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM 'd023c5ef9670dc98daaf4fa2d64f10b1f87d029b90eb1c395db8ff4d23df23bc'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api._publish_synthetic_form_version(uuid,jsonb)'::regprocedure)
        IS DISTINCT FROM '5a64f38d424ef1084b3d319bfb9cb7ac4b30279b2ac33e340b7c98b5b0ddad23'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='ops._form_schema_valid(jsonb)'::regprocedure)
        IS DISTINCT FROM '450adcbe106d641556099f843a03bb96a33d18917eee81317d7f3016270221cf'
    THEN RAISE EXCEPTION 'D37 base differs from 104 / 063'; END IF;
END $check$;

-- 1. CaptureOccurrence: authority before the sensitive-value hold; the form revision lock shared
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
    sc := coalesce(f.scope_id, mdm._tenant_root(p_tenant));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CaptureOccurrence');
    -- 111 (MC04 final 3 Q-D, D37 ACCEPT-MODIFIED): authority before any field-specific refusal. A member without the grant and an outsider
    -- both met 42501 above, for a known and an unknown form alike; only an authorized actor learns that a field of this form is sensitive.
    IF f.id IS NOT NULL AND EXISTS (SELECT FROM jsonb_array_elements(af->'values') v JOIN jsonb_array_elements(f.field_schema->'fields') x ON x->>'key' = v->>'key'
               WHERE (x->>'sensitive')::boolean) THEN
        RAISE EXCEPTION 'HELD: CAPTURE_SENSITIVE_FACT_HELD: CaptureOccurrence value of a sensitive field (no reviewed privacy / retention rule for captured facts); re-entry: an Owner-approved privacy and retention rule (OD-A8 candidate)'
            USING ERRCODE='55000'; END IF;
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
    -- 111: hold this form's revision lock shared, so a later revision is published either before this check (and seen by it) or after
    -- this capture commits (and refused by the publisher if it would start at or before this occurred_at)
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('ops.paper_form_version:'||p_tenant::text||':'||f.scope_id::text||':'||f.form_key, 0));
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

-- 2. the private synthetic form publisher: no supersession of a committed capture
CREATE OR REPLACE FUNCTION api._publish_synthetic_form_version(p_tenant uuid, p_request jsonb)
RETURNS TABLE (form_version_id uuid, revision bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; mk uuid; ef timestamptz; sc uuid; fk text; at timestamptz;
        last ops.paper_form_version; rev bigint; fid uuid := gen_random_uuid();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR NOT ops._form_request_valid(q) THEN RAISE EXCEPTION 'form_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: FORM_PRINT_MAPPING_HELD: a paper form version outside a live synthetic isolation context (field_schema.print_template_version_id is required and no print template registry is admitted); re-entry C049 closed: a CP0023 form-contract reuse proof or a narrow AP07 delta'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant) THEN RAISE EXCEPTION 'form_tenant_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ef := (q->>'effective_from')::timestamptz; sc := (q->>'scope_id')::uuid; fk := q->>'form_id';
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = sc) THEN RAISE EXCEPTION 'form_scope_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF ef < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.paper_form_version:'||p_tenant::text||':'||sc::text||':'||fk, 0));
    -- 111: the clock again after the lock, so a publish that waited on a capture neither stretches the 5 s grace nor back-dates created_at
    at := clock_timestamp();
    IF ef < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    SELECT * INTO last FROM ops.paper_form_version f WHERE f.tenant_id = p_tenant AND f.scope_id = sc AND f.form_key = fk ORDER BY f.revision DESC LIMIT 1;
    IF FOUND AND ef <= last.effective_from THEN RAISE EXCEPTION 'form_effective_from_not_later' USING ERRCODE='23514'; END IF;
    -- 111 (D-37 NIT, the 5 s grace): a later revision never takes effect at or before a capture already made on an earlier revision of this
    -- form, so no committed capture is superseded after the fact. Captures hold this form's lock shared (api.capture_occurrence step 5).
    IF FOUND AND EXISTS (SELECT FROM ops.paper_form_version x JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.origin_namespace = 'b03.capture:'||x.id::text
               WHERE x.tenant_id = p_tenant AND x.scope_id = sc AND x.form_key = fk AND o.occurred_at >= ef) THEN
        RAISE EXCEPTION 'form_effective_from_before_capture' USING ERRCODE='23514'; END IF;
    rev := coalesce(last.revision, 0) + 1;
    INSERT INTO ops.paper_form_version (id,tenant_id,version,created_at,updated_at,scope_id,form_key,revision,field_schema,effective_from,state,synthetic_marker_id)
      VALUES (fid,p_tenant,1,at,at,sc,fk,rev,q->'field_schema',ef,'PUBLISHED',mk);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT fid, rev;
END $$;

-- 3. ENUM allowed_values
CREATE OR REPLACE FUNCTION ops._form_schema_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(jsonb_typeof(p) = 'object'
       AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k) = ARRAY['allowed_action_keys','fields','identity_keys','print_template_version_id','schema_version']
       AND ops._s4_key(p->'schema_version') AND ops._s4_uuid(p->'print_template_version_id')
       AND ops._s4_keys(p->'allowed_action_keys', 1, 100) AND ops._s4_keys(p->'identity_keys', 1, 30)
       AND jsonb_typeof(p->'fields') = 'array' AND jsonb_array_length(p->'fields') BETWEEN 1 AND 200
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p->'fields') f
            WHERE jsonb_typeof(f) <> 'object'
               OR EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE k NOT IN ('key','kind','label_key','required','sensitive','reference_kind','allowed_values','precision','unit_key'))
               OR NOT (f ?& ARRAY['key','kind','label_key','required','sensitive'])
               OR NOT ops._s4_key(f->'key') OR NOT ops._s4_key(f->'label_key')
               OR jsonb_typeof(f->'kind') <> 'string' OR f->>'kind' NOT IN ('TEXT','KEY','ID','DECIMAL','INTEGER','BOOLEAN','DATE','DATETIME','ENUM','REFERENCE')
               OR jsonb_typeof(f->'required') <> 'boolean' OR jsonb_typeof(f->'sensitive') <> 'boolean'
               OR (f ? 'reference_kind' AND NOT ops._s4_key(f->'reference_kind'))
               OR (f ? 'unit_key' AND NOT ops._s4_key(f->'unit_key'))
               OR (f ? 'precision' AND NOT (jsonb_typeof(f->'precision') = 'number' AND (f->>'precision') ~ '^[0-9]{1,9}$'))
               -- 111 (D-37 NIT): allowed_values belongs to ENUM only; an ENUM field lists 1..1000 distinct values, each of the ENUM fact pattern
               OR (f ? 'allowed_values' AND f->>'kind' <> 'ENUM')
               OR (f->>'kind' = 'ENUM' AND NOT coalesce(ops._s4_keys(f->'allowed_values', 1, 1000)
                    AND (SELECT count(DISTINCT v) FROM jsonb_array_elements(f->'allowed_values') v) = jsonb_array_length(f->'allowed_values'), false)))
       AND (SELECT count(DISTINCT f->>'key') FROM jsonb_array_elements(p->'fields') f) = jsonb_array_length(p->'fields')
       AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(p->'identity_keys') i
            WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(p->'fields') f WHERE f->>'key' = i AND f->'required' = 'true'::jsonb)), false)
$$;

-- 4. the CaptureOccurrence duplicate lookup
CREATE INDEX command_receipt_capture_identity_idx ON ops.command_receipt
    (tenant_id, (result_projection->>'form_version_id'), (result_projection->>'identity_hash'), created_at, id)
    WHERE action_key = 'CaptureOccurrence';
