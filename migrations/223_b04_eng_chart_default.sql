-- 223 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): a workspace that never adopted an approval
-- setting can get its chart of accounts and its first fiscal period. K-196.
-- Sources: Center K-196 (ruled 2026-12-26), K-158 (1), K-165, K-166 (4), K-189 (2), H-20.3, H-21.39 (5); 084, 099, 132, 133, 164, 216, 222.
--
-- THE GAP. Three steps ask for a review: the chart itself (RegisterRuleDefinition, family account_definition_ref), its publication for a legal entity
-- (PublishChartOfAccounts) and a fiscal period (DefineFiscalPeriod). Without a setting nobody could be asked, so a new workspace could not start.
-- THE RULE. The default route of 132, one independent reviewer, also serves exactly these three, at the tenant's root, while the workspace never adopted
--     a setting. An approval by another person is still required, and whoever asks never reviews.
--     * A setting decides as soon as one is adopted, for any action. An approval given on the default route is then no longer used
--       (APPROVAL_ROUTE_SUPERSEDED), and nothing goes back to the default when that setting ends.
--     * An approval on the default route stands for 24 hours (K-166 (4)), for the chart too; after that review_window_closed.
--     * The reviewer reads every account before voting: api.chart_definitions (222), also for the publication, whose request names the registered chart.
-- NOT SERVED: approval settings and policies (they stay on the Owner's first route), the other definition families, any place below the root.
-- The publication and the period go through 052 and 164, which ask pol.default_route_serves; only the chart has a request and a registration of its own.
-- K-3: replaces pol.default_route_serves (216), fin._request_chart_definition and fin._register_chart_definition (084), checked by hash. No new object.
-- Renumbering: the file name and the '223' in the messages and comments below.
-- Tests: tests/b04-eng-chart-paper-postgres.mjs (receipt key b04_cp_postgres), CP-08 and CP-10 to CP-12.

DO $check$ DECLARE f record; BEGIN
    IF to_regprocedure('api.chart_definitions(text,uuid,uuid,uuid)') IS NULL THEN RAISE EXCEPTION '223 requires 222' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('pol.default_route_serves(uuid,uuid,text,jsonb)', '574cc78b9859621802bdae811339ea1f91f1bba2e0b9612de0aeadad8a0cd451'),
        ('fin._request_chart_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text)', '9a31b6168334300fd2fded2d04e865db141371ed2bdc19ecb5857493118c226f'),
        ('fin._register_chart_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text)', '3b73b2858511b77e2531cf8bcb173562c717d27b260e92c25d9e2ce93bf27607')
        ) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '223 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. which requests the default route serves
CREATE OR REPLACE FUNCTION pol.default_route_serves(p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_action='RegisterRuleDefinition'
                THEN coalesce(p_payload->>'family_key' IN ('method_version_ref','account_definition_ref'), false)   -- K-159 (1); K-196: the chart of accounts
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                WHEN p_action IN ('SetAccountRole','RegisterBankAccount','SetBusinessOption','CorrectLotExpiry','CancelWorkOrder',
                                  'PublishChartOfAccounts','DefineFiscalPeriod')   -- K-165, K-176 (2), K-179 (1), K-183 (3), K-196
                     AND p_payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
                THEN pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'NONMONETARY'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                ELSE pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'MONETARY' AND pol.default_route_applies(p_tenant,p_action) END
$$;

-- ---------------------------------------------------------------- 2. the request for a chart
CREATE OR REPLACE FUNCTION fin._request_chart_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_definition_key text, p_version_key text,
    p_schema_version text, p_definition_artifact_id uuid, p_definition_hash text, p_evidence_intent_id uuid, p_review_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, stage_id uuid, required_reviewers integer, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; pl jsonb; h char(64); prior ops.command_receipt; it ops.evidence_intent; ar ops.evidence_artifact; body jsonb; v text;
        dh text; rt record; q integer; o record; at timestamptz; s bigint; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb; dr pol.default_approval_route;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL
       OR p_definition_key IS NULL OR p_definition_key COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
       OR p_version_key IS NULL OR p_version_key COLLATE "C" !~ pat
       OR left(p_version_key, char_length(p_definition_key)+1) COLLATE "C" <> (p_definition_key||'/') COLLATE "C"
       OR substr(p_version_key, char_length(p_definition_key)+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
       OR p_schema_version IS DISTINCT FROM 'b04.chart_of_accounts.r1' OR p_definition_artifact_id IS NULL
       OR p_definition_hash IS NULL OR p_definition_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_evidence_intent_id IS NULL
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'chart_definition_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_family_key <> 'account_definition_ref' THEN RAISE EXCEPTION 'chart_definition_family_only' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterRuleDefinition');
    h := api._payload_hash(jsonb_build_object('command','RequestChartDefinition','scope_id',p_scope,'family_key',p_family_key,'definition_key',p_definition_key,
            'version_key',p_version_key,'schema_version',p_schema_version,'definition_artifact_id',p_definition_artifact_id,'definition_hash',p_definition_hash,
            'evidence_intent_id',p_evidence_intent_id,'review_until',api._instant(p_review_until)));
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterRuleDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.result_projection->>'command' IS DISTINCT FROM 'RequestChartDefinition' THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.request_id, x.id, x.required_reviewer_count::integer,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id,a.action_key)=(p_tenant,'pol.action_request',x.request_id,'RegisterRuleDefinition')), true
          FROM pol.approval_stage_assignment x WHERE x.tenant_id=p_tenant AND x.request_id=(prior.result_projection->>'request_id')::uuid ORDER BY x.stage_order LIMIT 1;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition:'||p_tenant::text||':'||p_definition_key, 0));
    IF EXISTS (SELECT FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key,d.version_key)=(p_tenant,p_scope,p_family_key,p_version_key)) THEN
        RAISE EXCEPTION 'chart_definition_version_already_registered' USING ERRCODE='23505'; END IF;
    SELECT * INTO it FROM ops.evidence_intent x WHERE (x.tenant_id,x.id)=(p_tenant,p_evidence_intent_id);
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_definition_artifact_id);
    IF it.id IS NULL OR ar.id IS NULL THEN RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    dh := ar.content_hash::text;
    IF dh <> p_definition_hash THEN RAISE EXCEPTION 'chart_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    IF it.scope_id<>p_scope OR it.intent_kind<>'RULE_DEFINITION' OR it.target_key<>p_family_key OR it.version_key IS DISTINCT FROM p_version_key
       OR it.target_digest::text<>dh OR it.expires_at<=clock_timestamp() OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>dh
       OR NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                       WHERE pv.tenant_id=p_tenant AND pv.artifact_id=ar.id AND pv.subject_ref=it.id AND ts.rule_definition_intent_id=it.id) THEN
        RAISE EXCEPTION 'chart_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    v := fin.chart_definition_violation(body);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'chart_definition_invalid: %', v USING ERRCODE='23514'; END IF;
    IF body->>'chart_key' <> p_definition_key THEN RAISE EXCEPTION 'chart_definition_key_mismatch' USING ERRCODE='23514'; END IF;
    IF body->>'scope_id' <> p_scope::text THEN RAISE EXCEPTION 'chart_definition_scope_mismatch' USING ERRCODE='23514'; END IF;
    pl := jsonb_build_object('family_key',p_family_key,'definition_key',p_definition_key,'version_key',p_version_key,'schema_version','b04.chart_of_accounts.r1',
            'definition_artifact_id',p_definition_artifact_id::text,'definition_hash',dh,'evidence_intent_id',p_evidence_intent_id::text);
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, dh, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL OR rt.genesis_route_id IS NOT NULL THEN   -- a chart is never reviewed on an Owner genesis route
        -- 223 (K-196): a workspace that never adopted any setting has the default route, one independent reviewer
        IF NOT pol.default_route_serves(p_tenant, p_scope, 'RegisterRuleDefinition', pl) THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
        dr := api._default_approval_route(p_tenant);
        q := pol.require_quorum(pol.quorum_of(dr.parameters), NULL);
    ELSE
        q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);
    END IF;
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    SELECT * INTO o FROM api._open_request(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition', pl, p_review_until, q,
        CASE WHEN dr.id IS NULL THEN rt.policy_version_id END, dr.id, CASE WHEN dr.id IS NULL THEN rt.route_digest ELSE dr.route_digest::text END);
    at := clock_timestamp();
    res := jsonb_build_object('command','RequestChartDefinition','request_id',o.request_id,'definition_hash',dh);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.action_request',o.request_id::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterRuleDefinition',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.action_request', o.request_id, h);
    RETURN QUERY SELECT o.request_id, o.stage_id, q, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. its registration
CREATE OR REPLACE FUNCTION fin._register_chart_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_approval_id uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_idempotency_key text)
RETURNS TABLE (definition_id uuid, state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; h char(64); prior ops.command_receipt; d pol.review_decision; r pol.action_request; ar ops.evidence_artifact; body jsonb; v text;
        at timestamptz; s bigint; did uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL OR p_approval_id IS NULL OR p_effective_from IS NULL OR NOT isfinite(p_effective_from) OR p_effective_to IS NOT NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'chart_definition_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_family_key <> 'account_definition_ref' THEN RAISE EXCEPTION 'chart_definition_family_only' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterRuleDefinition');
    h := api._payload_hash(jsonb_build_object('command','RegisterChartDefinition','scope_id',p_scope,'family_key',p_family_key,'approval_id',p_approval_id,
            'effective_from',api._instant(p_effective_from)));
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterRuleDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.result_projection->>'command' IS DISTINCT FROM 'RegisterChartDefinition' THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'definition_id')::uuid, 'REGISTERED'::text,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.registered_definition',(prior.result_projection->>'definition_id')::uuid)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_approval_id);
    SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,d.request_id);
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.payload->>'family_key' IS DISTINCT FROM p_family_key
       OR r.scope_id<>p_scope OR d.decision<>'APPROVE' OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT FROM pol.approval_stage_assignment g WHERE g.tenant_id=p_tenant AND g.id=d.stage_assignment_id AND g.default_route_id IS NOT NULL) THEN   -- 223 (K-196)
        IF NOT pol.default_route_serves(p_tenant, p_scope, 'RegisterRuleDefinition', r.payload) THEN
            RAISE EXCEPTION 'HELD: APPROVAL_ROUTE_SUPERSEDED: this approval was given on the default route and an approval setting was adopted since; re-entry a new request, reviewed under the setting' USING ERRCODE='55000'; END IF;
        IF clock_timestamp() >= d.reviewed_at + make_interval(mins => ((api._default_approval_route(p_tenant)).parameters->>'expiry_minutes')::integer) THEN
            RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.chart_definition:'||p_tenant::text||':'||(r.payload->>'definition_key'), 0));
    IF EXISTS (SELECT FROM pol.registered_definition x JOIN pol.review_decision xd ON (xd.tenant_id,xd.id)=(x.tenant_id,x.approval_id)
                WHERE x.tenant_id=p_tenant AND (x.approval_id=p_approval_id OR xd.request_id=r.id)) THEN
        RAISE EXCEPTION 'approval_already_consumed' USING ERRCODE='23505'; END IF;
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'definition_artifact_id';
    IF ar.id IS NULL OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>r.payload->>'definition_hash'
       OR NOT EXISTS (SELECT FROM ops.evidence_intent x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'evidence_intent_id' AND x.expires_at>clock_timestamp()) THEN
        RAISE EXCEPTION 'chart_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    v := fin.chart_definition_violation(body);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'chart_definition_invalid: %', v USING ERRCODE='23514'; END IF;
    IF p_effective_from < d.reviewed_at OR p_effective_from < clock_timestamp() - interval '5 seconds' THEN
        RAISE EXCEPTION 'chart_definition_effective_window_invalid' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (did,p_tenant,p_family_key,r.payload->>'version_key',p_scope,r.payload->>'schema_version',ar.id,r.payload->>'definition_hash',p_approval_id,p_effective_from,NULL);
    res := jsonb_build_object('command','RegisterChartDefinition','definition_id',did,'request_id',r.id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.registered_definition',did::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterRuleDefinition',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.registered_definition', did, h);
    RETURN QUERY SELECT did, 'REGISTERED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
