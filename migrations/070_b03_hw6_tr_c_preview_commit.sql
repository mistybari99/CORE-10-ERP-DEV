-- B03 held work HW6 (PROVISIONAL migration number; the Lead assigns the final one; K-3 slice HW6): TR-C of the MC04 final ruling
-- MC04-FINAL-B03EXIT-B04-20261211 (CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11, Drive 1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI)
-- TR-04 / TR-05 / TR-06, under CR-OWNER-SYNTHETIC-COMPLETE-20261211. Synthetic only: every writer below refuses outside a live synthetic
-- isolation context (B-2); real facts (R5), real qualified reviewers (R1) and statutory mandatory values (R7) stay REAL-ONLY (OA).
--   1. pol.tracking_authority_epoch(tenant, scope): the current authority epoch of a scope, a monotonic count of its authority facts
--      (iam.authority_revision epochs + grant facts + revocations). A preview pins it; C/8 refuses a preview of an older epoch.
--   2. C/78 api.run_scenario (T/398 sim.scenario, T/390 sim.assumption_set, T/399 sim.simulation_run): the minimal selected model route only:
--      the raw model input (JSON text) of RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023 is evaluated by the 068 r1 adapter over the
--      066 evaluator, bound to an effective registered formula_version_ref version (HW4); input / result hashes; zero business mutations.
--   3. C/300 api.create_impact_preview (T/395 sim.impact_preview): from a run of this scope, for exactly one EnableTracking target payload,
--      under the current policy version and authority epoch; the run is re-evaluated and must reproduce its result hash; coverage
--      AVAILABLE -> COMPLETE, PARTIAL -> PARTIAL (advisory, no effect), anything else UNKNOWN. The preview evidence is a SERVER-DERIVED
--      artifact of its own pair IMPACT_PREVIEW_EVIDENCE / SERVER_DERIVED (its own receipt wire, never a C/299 upload).
--   4. C/8 api.enable_tracking (067 body): the chain admission point admits EnableTracking; the preview must be COMPLETE (PARTIAL is advisory
--      only), of the current authority epoch and not yet consumed (consumed once: one tracking version per preview).
-- K-3 (slice HW6): replaces pol.guard_configuration_insert, api.enable_tracking (HW3, 067), pol.tracking_chain_admission (067),
-- api.create_impact_preview (055), ops.bind_evidence_source and ops.evidence_result_hash (HW5, 069).

DO $$ BEGIN
    IF to_regprocedure('pol.tracking_coverage_outcome_r1(text)') IS NULL OR to_regprocedure('api.refresh_scoped_projection(text,uuid,jsonb,text)') IS NULL
       OR to_regprocedure('pol.tracking_chain_admission(text)') IS NULL THEN
        RAISE EXCEPTION '070 (HW6) requires 067, 068 and 069' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api.run_scenario(text,uuid,jsonb,text)') IS NOT NULL OR to_regprocedure('pol.tracking_authority_epoch(uuid,uuid)') IS NOT NULL THEN
        RAISE EXCEPTION '070 (HW6) expects no HW6 object before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the authority epoch of a scope
CREATE FUNCTION pol.tracking_authority_epoch(p_tenant uuid, p_scope uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT coalesce((SELECT max(r.epoch) FROM iam.authority_revision r WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope), 0)
         + (SELECT count(*) + count(g.revoked_at) FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.scope_id=p_scope)
$$;

-- ---------------------------------------------------------------- 2. the server-derived preview evidence pair
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
    ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),('RPT_SOURCE_MANIFEST','SERVER_DERIVED'),
    ('IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED')));
ALTER TABLE ops.artifact_typed_subject ADD COLUMN simulation_run_id uuid;
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one
    CHECK (num_nonnulls(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id)=1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' WHEN report_definition_id IS NOT NULL OR simulation_run_id IS NOT NULL THEN 'SERVER_DERIVED'
          ELSE 'RULE_DEFINITION_INTENT' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS
    (coalesce(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id));
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_run FOREIGN KEY (tenant_id,simulation_run_id)
    REFERENCES sim.simulation_run(tenant_id,id) ON DELETE RESTRICT;

-- 069 body + the CreateImpactPreview evidence wire
CREATE OR REPLACE FUNCTION ops.evidence_result_hash(action text, revision text, state text, projection jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN state='RECORDED' AND (action,revision) IN
   (('OpenEvidenceIntent','0.11-part02-e10-design-candidate'),
    ('RegisterEvidenceArtifact','0.24r-evidence-pair-design'),
    ('RecordEvidence','0.4-semantic-audit-candidate'),
    ('RefreshProjection','mc04.rpt-source-manifest.synthetic.r1'),
    ('CreateImpactPreview','mc04.impact-preview.synthetic.r1'))
   THEN encode(sha256(convert_to(action||'|'||revision||'|'||ops.flat_evidence_hash(projection),'UTF8')),'hex') END
$$;

-- 069 body (K-3 HW5 -> HW6) + the IMPACT_PREVIEW_EVIDENCE / SERVER_DERIVED branch (the other branches unchanged)
CREATE OR REPLACE FUNCTION ops.bind_evidence_source() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $function$
DECLARE
 source_id uuid; r ops.command_receipt; o ops.occurrence; a ops.evidence_artifact; intent ops.evidence_intent;
 action text; revision text; payload jsonb; result jsonb; ts text; d text;
BEGIN
 IF TG_TABLE_NAME='artifact_provenance' THEN source_id:=NEW.producer_receipt_id; ELSE source_id:=NEW.source_receipt_id; END IF;
 SELECT * INTO r FROM ops.command_receipt WHERE (tenant_id,id)=(NEW.tenant_id,source_id);
 IF NOT FOUND OR r.scope_id<>NEW.scope_id OR r.native_evidence_result IS NULL OR r.effect_refs<>'[]'::jsonb OR
    r.error_code IS NOT NULL OR r.safe_next_action IS NOT NULL OR NOT EXISTS(
    SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(r.tenant_id,r.scope_id)
      AND s.valid_from<=r.created_at AND (s.valid_to IS NULL OR r.created_at<s.valid_to))
 THEN RAISE EXCEPTION 'missing scoped no-effect evidence source' USING ERRCODE='23514'; END IF;
 SELECT * INTO o FROM ops.occurrence WHERE (tenant_id,id,actor_id,payload_hash)=(r.tenant_id,r.occurrence_id,r.actor_id,r.payload_hash);
 IF NOT FOUND THEN RAISE EXCEPTION 'unmatched evidence occurrence' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='evidence_intent' THEN
  action:='OpenEvidenceIntent'; revision:='0.11-part02-e10-design-candidate'; ts:=NEW.source_payload->>'expires_at';
  IF ops.evidence_time_matches(ts,NEW.expires_at) IS NOT TRUE THEN
     RAISE EXCEPTION 'invalid intent expiry' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'intent_kind',NEW.intent_kind,'intent_key',NEW.intent_key,
      'target_key',NEW.target_key,'version_key',NEW.version_key,'target_digest',NEW.target_digest,'expires_at',ts);
  result:=jsonb_build_object('intent_id',NEW.id);
 ELSIF TG_TABLE_NAME='artifact_provenance' AND to_jsonb(NEW)->>'kind'='IMPACT_PREVIEW_EVIDENCE' THEN
  -- HW6 (070): the server-derived preview evidence of C/300 CreateImpactPreview, its own wire (never a C/299 upload pair); the run is
  -- bound by the typed subject's foreign key (ops.artifact_typed_subject.simulation_run_id)
  action:='CreateImpactPreview'; revision:='mc04.impact-preview.synthetic.r1';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  IF a.id IS NULL OR NEW.subject_kind<>'SERVER_DERIVED' OR a.captured_at>r.created_at OR a.state<>NEW.verification_state
     OR a.content_hash<>NEW.content_hash OR NEW.source_payload->>'target_action_key' IS DISTINCT FROM 'EnableTracking' THEN
    RAISE EXCEPTION 'server-derived preview evidence content, scope or target mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'target_action_key',NEW.source_payload->>'target_action_key',
      'target_payload_hash',NEW.source_payload->>'target_payload_hash');
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSIF TG_TABLE_NAME='artifact_provenance' AND to_jsonb(NEW)->>'kind'='RPT_SOURCE_MANIFEST' THEN
  -- HW5 (069): the server-derived RPT source manifest of C/74 RefreshProjection, its own wire (never a C/299 upload pair)
  action:='RefreshProjection'; revision:='mc04.rpt-source-manifest.synthetic.r1';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  IF a.id IS NULL OR NEW.subject_kind<>'SERVER_DERIVED' OR a.captured_at>r.created_at OR a.state<>NEW.verification_state
     OR a.content_hash<>NEW.content_hash OR NOT EXISTS (SELECT FROM rpt.report_definition x
        WHERE (x.tenant_id,x.id,x.scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id)) THEN
    RAISE EXCEPTION 'server-derived manifest content, scope or report mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'projection_key',NEW.source_payload->>'projection_key',
      'source_watermark',NEW.source_payload->>'source_watermark');
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSIF TG_TABLE_NAME='artifact_provenance' THEN
  action:='RegisterEvidenceArtifact'; revision:='0.24r-evidence-pair-design';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  SELECT * INTO intent FROM ops.evidence_intent WHERE (tenant_id,id,scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id);
  ts:=NEW.source_payload->>'captured_at'; d:=NEW.source_payload->>'source_description';
  IF a.id IS NULL OR intent.id IS NULL OR NOT (intent.recorded_at<=r.created_at AND r.created_at<intent.expires_at)
     OR a.captured_at>r.created_at OR a.state<>NEW.verification_state OR a.content_hash<>NEW.content_hash
     OR (NEW.kind IN ('RULE_DEFINITION_DOCUMENT','CAPABILITY_SCHEMA') AND NEW.content_hash<>intent.target_digest)
     OR d IS NULL OR length(d) NOT BETWEEN 1 AND 4000
     OR ops.evidence_time_matches(ts,a.captured_at) IS NOT TRUE THEN
    RAISE EXCEPTION 'artifact content, scope, intent or time mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'captured_at',ts,'source_description',d);
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSE
  action:='RecordEvidence'; revision:='0.4-semantic-audit-candidate';
  IF NOT EXISTS(SELECT FROM ops.artifact_provenance p WHERE (p.tenant_id,p.artifact_id,p.scope_id,p.content_hash)=
    (NEW.tenant_id,NEW.artifact_ref,NEW.scope_id,NEW.artifact_hash) AND p.recorded_at<=r.created_at) THEN
   RAISE EXCEPTION 'AUD receipt requires existing scoped provenance' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('subject_kind',NEW.subject_ref_kind,'subject_id',NEW.subject_ref,'environment',NEW.environment,
     'test_id',NEW.test_id,'artifact_hash',NEW.artifact_hash,'result',NEW.result,'artifact_ref',NEW.artifact_ref);
  result:=jsonb_build_object('evidence_receipt_id',NEW.id);
 END IF;
 IF NEW.source_payload IS DISTINCT FROM payload OR ops.flat_evidence_hash(payload) IS DISTINCT FROM r.payload_hash
    OR (r.action_key,r.contract_version,r.result_projection) IS DISTINCT FROM (action,revision,result)
    OR (r.result_hash IS NOT NULL AND r.result_hash IS DISTINCT FROM ops.flat_evidence_hash(result))
 THEN RAISE EXCEPTION 'evidence source request or result mismatch' USING ERRCODE='23514'; END IF;
 NEW.occurrence_id:=o.id; NEW.origin_actor_id:=o.actor_id; NEW.origin_namespace:=o.origin_namespace; NEW.origin_id:=o.origin_id;
 NEW.origin_occurred_at:=o.occurred_at; NEW.origin_submitted_at:=o.submitted_at;
 NEW.recorded_at:=r.created_at; NEW.source_result:=r.native_evidence_result;
 RETURN NEW;
END $function$;

-- ---------------------------------------------------------------- 3. the producer guard (067 body): the four sim tables are written only by C/78 / C/300
-- 067 body (K-3 HW3 -> HW6)
CREATE OR REPLACE FUNCTION pol.guard_configuration_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_SCHEMA = 'pol' AND TG_TABLE_NAME = 'attribute_schema' THEN
        IF current_user <> 'c10_definer' THEN
            RAISE EXCEPTION 'HELD: an attribute schema is produced only by api.define_attribute' USING ERRCODE='55000'; END IF;
        RETURN NEW;
    END IF;
    IF TG_TABLE_SCHEMA = 'pol' AND TG_TABLE_NAME = 'tracking_version' THEN
        IF current_user <> 'c10_definer' THEN
            RAISE EXCEPTION 'HELD: a tracking version is produced only by api.enable_tracking' USING ERRCODE='55000'; END IF;
        RETURN NEW;
    END IF;
    -- HW6 (070, MC04 final ruling TR-04): the scenario, assumption set and run are produced only by api.run_scenario (C/78), the preview
    -- only by api.create_impact_preview (C/300)
    IF TG_TABLE_SCHEMA = 'sim' AND TG_TABLE_NAME IN ('scenario','assumption_set','simulation_run','impact_preview') THEN
        IF current_user <> 'c10_definer' THEN
            RAISE EXCEPTION 'HELD: a simulation row is produced only by api.run_scenario / api.create_impact_preview' USING ERRCODE='55000'; END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'HELD: %.% has no producer in 055 (slice G); its writer opens only with its own re-entry', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE='55000';
END $$;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['sim.scenario','sim.assumption_set','sim.simulation_run','sim.impact_preview'] LOOP
        EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;
-- consumed once: one tracking version per preview
CREATE UNIQUE INDEX tracking_version_preview_once ON pol.tracking_version (tenant_id, preview_id);

-- ---------------------------------------------------------------- 4. C/78 RunScenario
CREATE FUNCTION api.run_scenario(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (run_id uuid, scenario_id uuid, assumption_set_id uuid, outcome jsonb, command_receipt_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; sk text; raw text; w record;
    prior ops.command_receipt; d pol.registered_definition; o jsonb; ti jsonb; ih text; rh text; h text; at timestamptz; s bigint;
    scn sim.scenario; asn sim.assumption_set; run sim.simulation_run; rev bigint;
    rid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); sid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['formula_version_id','model_input','scenario_key','scope_id']
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'formula_version_id') = 'string' AND (q->>'formula_version_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'scenario_key') = 'string' AND (q->>'scenario_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND jsonb_typeof(q->'model_input') = 'string'
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'scenario_run_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; sk := q->>'scenario_key'; raw := q->>'model_input';
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RunScenario evaluates a synthetic-only registered model version (MC04 final ruling TR-04); re-entry: its non-synthetic admission (OA-R5 real facts)'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RunScenario');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RunScenario');
    PERFORM pg_advisory_xact_lock(hashtextextended('sim.simulation_run.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    ih := encode(sha256(convert_to(raw, 'UTF8')), 'hex');
    h := api._payload_hash(jsonb_build_object('action','RunScenario','scope_id',sc,'scenario_key',sk,'formula_version_id',q->>'formula_version_id','input_hash',ih));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RunScenario',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO run FROM sim.simulation_run x WHERE (x.tenant_id,x.id)=(p_tenant,(prior.result_projection->>'run_id')::uuid);
        RETURN QUERY SELECT run.id, run.scenario_id, run.assumption_set_id, prior.result_projection->'outcome', prior.id, true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    -- the exact registered model version (HW4 TR-02): this tenant, family formula_version_ref, effective now, registered at this scope or
    -- at the tenant root
    SELECT * INTO d FROM pol.registered_definition x WHERE (x.tenant_id,x.id)=(p_tenant,(q->>'formula_version_id')::uuid) AND x.family_key='formula_version_ref';
    IF d.id IS NULL THEN RAISE EXCEPTION 'scenario_formula_version_unknown' USING ERRCODE='23503'; END IF;
    IF d.effective_from>at OR (d.effective_to IS NOT NULL AND d.effective_to<=at) THEN
        RAISE EXCEPTION 'scenario_formula_version_not_effective' USING ERRCODE='23514'; END IF;
    IF d.scope_id<>sc AND NOT EXISTS (SELECT FROM iam.scope_registry x WHERE (x.tenant_id,x.id)=(p_tenant,d.scope_id) AND x.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'scenario_formula_version_outside_scope' USING ERRCODE='23514'; END IF;
    -- the r1 adapter: ingress, limits and the unchanged 066 evaluator; a REFUSED input writes nothing
    o := pol.tracking_coverage_outcome_r1(raw);
    IF o->>'outcome' <> 'EVALUATED' THEN
        RAISE EXCEPTION 'scenario_input_refused: %', o->>'reason_code' USING ERRCODE='23514'; END IF;
    ti := raw::jsonb;
    rh := encode(sha256(convert_to((o->'result')::text, 'UTF8')), 'hex');
    PERFORM pg_advisory_xact_lock(hashtextextended('sim.scenario:'||p_tenant::text||':'||sc::text||':'||sk, 0));
    SELECT * INTO scn FROM sim.scenario x WHERE (x.tenant_id,x.scope_id,x.scenario_key)=(p_tenant,sc,sk);
    IF FOUND THEN
        -- the same entitled immutable input of a scenario is one run: the same counts and ratio (G03_39 /fixtures common_negatives)
        SELECT * INTO run FROM sim.simulation_run x WHERE (x.tenant_id,x.scenario_id,x.input_hash)=(p_tenant,scn.id,ih);
        IF FOUND THEN
            IF run.result_hash<>rh THEN RAISE EXCEPTION 'scenario_result_drift' USING ERRCODE='23514'; END IF;
            PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
            RETURN QUERY SELECT run.id, run.scenario_id, run.assumption_set_id, o, NULL::uuid, true; RETURN;
        END IF;
    ELSE
        INSERT INTO sim.scenario (id,tenant_id,version,created_at,updated_at,scope_id,scenario_key,owner_principal_id,baseline_hash,cutoff,state)
          VALUES (sid,p_tenant,1,at,at,sc,sk,w.actor_id,
            encode(sha256(convert_to(jsonb_build_object('dimension',ti->'dimension','base',ti->'base')::text,'UTF8')),'hex'),at,'OPEN')
          RETURNING * INTO scn;
    END IF;
    SELECT coalesce(max(x.revision),0)+1 INTO rev FROM sim.assumption_set x WHERE (x.tenant_id,x.scenario_id)=(p_tenant,scn.id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'sim.simulation_run',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RunScenario',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'mc04.run-scenario.synthetic.r1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('run_id',rid,'result_hash',rh)),
        jsonb_build_object('run_id',rid,'scenario_id',scn.id,'assumption_set_id',aid,'input_hash',ih,'result_hash',rh,'outcome',o),'[]','{}');
    INSERT INTO sim.assumption_set (id,tenant_id,version,created_at,updated_at,scenario_id,revision,typed_inputs,formula_version_ref,coverage)
      VALUES (aid,p_tenant,1,at,at,scn.id,rev,ti,d.id,o->'result'->>'state');
    INSERT INTO sim.simulation_run (id,tenant_id,version,created_at,updated_at,scenario_id,assumption_set_id,input_hash,result_hash,state)
      VALUES (rid,p_tenant,1,at,at,scn.id,aid,ih,rh,'EVALUATED');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RunScenario', 'sim.simulation_run', rid, h::char(64));
    RETURN QUERY SELECT rid, scn.id, aid, o, rcp, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. C/300 CreateImpactPreview (replaces the 055 stub)
CREATE OR REPLACE FUNCTION api.create_impact_preview(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (preview_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; tp jsonb; ok boolean; sc uuid; t timestamptz; w record;
    up text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    prior ops.command_receipt; run sim.simulation_run; asn sim.assumption_set; scn sim.scenario; d pol.registered_definition; pv pol.policy_version;
    o jsonb; cur text; th char(64); ep bigint; cov text; at timestamptz; ex timestamptz; ev jsonb; b bytea; dg text; srcp jsonb; h text; res jsonb; s bigint; old uuid;
    pid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); prov uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_request IS NULL OR jsonb_typeof(p_request) <> 'object'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'impact_preview_request_invalid' USING ERRCODE='23514'; END IF;
    tp := q->'target_payload';
    ok := (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['run_id','scope_id','target_action_key','target_payload']
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ up
          AND jsonb_typeof(q->'run_id') = 'string' AND (q->>'run_id') COLLATE "C" ~ up
          AND q->'target_action_key' = '"EnableTracking"'::jsonb
          AND jsonb_typeof(tp) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(tp) k) = ARRAY['dimension','effective_from','mode','policy_version_id','scope_id']
          AND tp->'scope_id' = q->'scope_id'
          AND jsonb_typeof(tp->'policy_version_id') = 'string' AND (tp->>'policy_version_id') COLLATE "C" ~ up
          AND jsonb_typeof(tp->'dimension') = 'string' AND (tp->>'dimension') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND jsonb_typeof(tp->'mode') = 'string' AND (tp->>'mode') IN ('REQUIRED','OPTIONAL','UNTRACKED')
          AND jsonb_typeof(tp->'effective_from') = 'string';
    IF coalesce(ok, false) THEN
        BEGIN t := (tp->>'effective_from')::timestamptz; ok := isfinite(t); EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'impact_preview_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: CreateImpactPreview previews a synthetic-only model run (MC04 final ruling TR-04); re-entry: its non-synthetic admission (OA-R5 real facts)'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CreateImpactPreview');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('CreateImpactPreview');
    PERFORM pg_advisory_xact_lock(hashtextextended('sim.impact_preview.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    th := pol.enable_tracking_target_hash(p_tenant, tp);
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'CreateImpactPreview',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT x.id INTO old FROM sim.impact_preview x WHERE (x.tenant_id,x.preview_evidence_id)=(p_tenant,(prior.result_projection->>'artifact_id')::uuid)
           AND x.scope_id=sc AND x.run_id=(q->>'run_id')::uuid AND x.target_payload_hash=th;
        IF old IS NULL THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT old;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    -- the run, of this scope
    SELECT * INTO run FROM sim.simulation_run x WHERE (x.tenant_id,x.id)=(p_tenant,(q->>'run_id')::uuid);
    SELECT * INTO scn FROM sim.scenario x WHERE (x.tenant_id,x.id)=(p_tenant,run.scenario_id);
    IF run.id IS NULL OR scn.scope_id IS DISTINCT FROM sc THEN RAISE EXCEPTION 'impact_preview_run_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO asn FROM sim.assumption_set x WHERE (x.tenant_id,x.id)=(p_tenant,run.assumption_set_id);
    -- the exact native model version is still effective (a changed version is stale)
    SELECT * INTO d FROM pol.registered_definition x WHERE (x.tenant_id,x.id)=(p_tenant,asn.formula_version_ref);
    IF d.effective_from>at OR (d.effective_to IS NOT NULL AND d.effective_to<=at) THEN
        RAISE EXCEPTION 'impact_preview_model_version_not_effective' USING ERRCODE='23514'; END IF;
    -- the run models exactly this target: the dimension, the trial mode = the requested mode, the base mode = the current tracking mode
    SELECT x.mode INTO cur FROM pol.tracking_version x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.dimension_key=tp->>'dimension'
       AND x.selector_kind='SCOPE' ORDER BY x.version DESC LIMIT 1;
    IF asn.typed_inputs->>'dimension' IS DISTINCT FROM tp->>'dimension' OR asn.typed_inputs->'trial'->>'mode' IS DISTINCT FROM tp->>'mode'
       OR asn.typed_inputs->'base'->>'mode' IS DISTINCT FROM coalesce(cur,'UNTRACKED') THEN
        RAISE EXCEPTION 'impact_preview_run_target_mismatch' USING ERRCODE='23514'; END IF;
    -- re-evaluated: the run must reproduce its pinned result
    o := pol.tracking_coverage_outcome_r1(asn.typed_inputs::text);
    IF o->>'outcome' <> 'EVALUATED' OR encode(sha256(convert_to((o->'result')::text,'UTF8')),'hex') <> run.result_hash THEN
        RAISE EXCEPTION 'impact_preview_run_result_drift' USING ERRCODE='23514'; END IF;
    -- the current policy version of exactly this scope
    SELECT * INTO pv FROM pol.policy_version x WHERE x.tenant_id=p_tenant AND x.id=(tp->>'policy_version_id')::uuid;
    IF pv.id IS NULL OR pv.scope_id<>sc OR pv.effective_from>at OR (pv.effective_to IS NOT NULL AND pv.effective_to<=at) THEN
        RAISE EXCEPTION 'impact_preview_policy_not_current' USING ERRCODE='23514'; END IF;
    ep := pol.tracking_authority_epoch(p_tenant, sc);
    cov := CASE o->'result'->>'state' WHEN 'AVAILABLE' THEN 'COMPLETE' WHEN 'PARTIAL' THEN 'PARTIAL' ELSE 'UNKNOWN' END;
    ex := at + interval '15 minutes';   -- SYNTHETIC engineering default (MC04 runtime limits family), not a source fact
    IF EXISTS (SELECT FROM sim.impact_preview x WHERE (x.tenant_id,x.scope_id,x.run_id,x.target_action_key,x.target_payload_hash,x.input_snapshot_hash,x.policy_digest,x.authority_epoch)
               =(p_tenant,sc,run.id,'EnableTracking',th,run.input_hash,pv.definition_hash::char(64),ep)) THEN
        RAISE EXCEPTION 'impact_preview_exists' USING ERRCODE='23505'; END IF;
    ev := jsonb_build_object('schema','mc04.impact-preview.synthetic.r1',
        'label','SERVER-DERIVED by C/300 CreateImpactPreview from a native C/78 run (MC04 final ruling TR-04); synthetic; PARTIAL / UNKNOWN are advisory, no effect',
        'tenant_id',p_tenant,'scope_id',sc,'run_id',run.id,'scenario_id',scn.id,'assumption_set_id',asn.id,'formula_version_id',d.id,
        'target_action_key','EnableTracking','target_payload_hash',th,'input_snapshot_hash',run.input_hash,'result_hash',run.result_hash,
        'policy_version_id',pv.id,'policy_digest',pv.definition_hash,'authority_epoch',ep,'coverage_state',cov,'preview_eligible',cov='COMPLETE',
        'base_mode',coalesce(cur,'UNTRACKED'),'outcome',o,'native_effects',0,'expires_at',api._instant(ex));
    b := convert_to(ev::text, 'UTF8'); dg := encode(sha256(b), 'hex');
    srcp := jsonb_build_object('scope_id',sc,'kind','IMPACT_PREVIEW_EVIDENCE','subject_kind','SERVER_DERIVED','subject_id',run.id,
        'quarantined_object_ref',p_tenant::text||'/'||aid::text,'expected_content_hash',dg,'target_action_key','EnableTracking','target_payload_hash',th);
    h := ops.flat_evidence_hash(srcp);
    res := jsonb_build_object('artifact_id', aid, 'content_hash', dg, 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'sim.impact_preview',pid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CreateImpactPreview',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'mc04.impact-preview.synthetic.r1',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,p_tenant::text||'/'||aid::text,dg,'application/json',at,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,'IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED',run.id,dg,'QUARANTINED',srcp);
    INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,simulation_run_id) VALUES (gen_random_uuid(),p_tenant,prov,run.id);
    INSERT INTO sim.impact_preview (id,tenant_id,scope_id,run_id,target_action_key,target_payload_hash,input_snapshot_hash,policy_digest,authority_epoch,
        preview_evidence_id,created_at,expires_at,coverage_state)
      VALUES (pid,p_tenant,sc,run.id,'EnableTracking',th,run.input_hash,pv.definition_hash::char(64),ep,aid,at,ex,cov);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'CreateImpactPreview', 'sim.impact_preview', pid, h::char(64));
    RETURN QUERY SELECT pid;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. C/8 EnableTracking: admitted (067 bodies)
CREATE OR REPLACE FUNCTION pol.tracking_chain_admission(p_step text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    -- HW6 (MC04 final ruling TR-06): EnableTracking is admitted (synthetic only: the commit refuses outside a live synthetic isolation context)
    SELECT CASE p_step
        WHEN 'EnableTracking' THEN NULL
        ELSE 'UNKNOWN_TRACKING_CHAIN_STEP: only EnableTracking has a commit path here' END
$$;

-- 067 body (K-3 HW3 -> HW6) + COMPLETE only, the current authority epoch, consumed once
CREATE OR REPLACE FUNCTION api.enable_tracking(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (tracking_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE up text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'; q jsonb := p_request; s jsonb; t timestamptz; ok boolean;
        ctx0 text := current_setting('c10.aud_tenant', true); why text; sc uuid; dim text; md text; ev bigint; w record; th char(64); h char(64);
        prior ops.command_receipt; pv pol.policy_version; pr record; latest record; ms text; nv bigint; at timestamptz; s2 bigint;
        tid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 0.4 / 0.5 request shape (C/8 fields; 0.5 selector oneOf and expected_version); no table is read
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND q IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('scope_id','dimension','mode','effective_from','policy_version_id','selector','expected_version'))
          AND jsonb_typeof(q->'scope_id') IS NOT DISTINCT FROM 'string' AND (q->>'scope_id') ~ up
          AND jsonb_typeof(q->'policy_version_id') IS NOT DISTINCT FROM 'string' AND (q->>'policy_version_id') ~ up
          AND jsonb_typeof(q->'dimension') IS NOT DISTINCT FROM 'string' AND (q->>'dimension') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND jsonb_typeof(q->'mode') IS NOT DISTINCT FROM 'string' AND (q->>'mode') IN ('REQUIRED','OPTIONAL','UNTRACKED')
          AND jsonb_typeof(q->'effective_from') IS NOT DISTINCT FROM 'string'
          AND (NOT q ? 'expected_version' OR (jsonb_typeof(q->'expected_version') = 'number' AND (q->>'expected_version') ~ '^[0-9]+$'));
    IF ok THEN
        BEGIN t := (q->>'effective_from')::timestamptz; ok := isfinite(t); EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF ok AND q ? 'selector' THEN
        s := q->'selector';
        ok := jsonb_typeof(s) = 'object' AND CASE s->>'kind'
            WHEN 'SCOPE' THEN NOT EXISTS (SELECT FROM jsonb_object_keys(s) k WHERE k <> 'kind')
            WHEN 'ITEM' THEN NOT EXISTS (SELECT FROM jsonb_object_keys(s) k WHERE k NOT IN ('kind','item_id'))
                             AND jsonb_typeof(s->'item_id') IS NOT DISTINCT FROM 'string' AND (s->>'item_id') ~ up
            WHEN 'ITEM_CLASS' THEN NOT EXISTS (SELECT FROM jsonb_object_keys(s) k WHERE k NOT IN ('kind','item_class_version_ref'))
                             AND jsonb_typeof(s->'item_class_version_ref') IS NOT DISTINCT FROM 'string' AND (s->>'item_class_version_ref') ~ up
            ELSE false END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'tracking_request_invalid' USING ERRCODE='23514'; END IF;
    -- design-held selectors, before any target is read
    IF s->>'kind' = 'ITEM' THEN
        RAISE EXCEPTION 'HELD: TRACKING_SELECTOR_ITEM_PARENT_NOT_ADMITTED: EnableTracking selector ITEM; re-entry with the B03 item writer (T/241 mdm.item) and a reviewed typed_binding delta'
            USING ERRCODE='55000'; END IF;
    IF s->>'kind' = 'ITEM_CLASS' THEN
        RAISE EXCEPTION 'HELD: TRACKING_SELECTOR_ITEM_CLASS_PARENT_NOT_ADMITTED: EnableTracking selector ITEM_CLASS; re-entry with an admitted typed CATEGORY/KNOWLEDGE parent and a reviewed typed_binding delta'
            USING ERRCODE='55000'; END IF;
    -- the single chain admission point (shipped: the 055 Owner hold, held_with_reentry/0, exactly as before; nothing read or written)
    why := pol.tracking_chain_admission('EnableTracking');
    IF why IS NOT NULL THEN RAISE EXCEPTION 'HELD: %', why USING ERRCODE='55000'; END IF;
    -- ---- the commit (reached only once the chain admission point admits EnableTracking)
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: TRACKING_SYNTHETIC_ONLY: EnableTracking has no admitted producer outside a live synthetic isolation context (B-2); re-entry: its non-synthetic admission (CR-OWNER-SYNTHETIC-COMPLETE-20261211 REAL-ONLY R5 / R6)'
            USING ERRCODE='55000'; END IF;
    sc := lower(q->>'scope_id')::uuid; dim := q->>'dimension'; md := q->>'mode';
    ev := CASE WHEN q ? 'expected_version' THEN (q->>'expected_version')::bigint END;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'EnableTracking');   -- exact-scope authority first: nothing is disclosed without it
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('EnableTracking');
    th := pol.enable_tracking_target_hash(p_tenant, q);
    h := api._payload_hash(jsonb_build_object('action','EnableTracking','target_payload_hash',th)
              || CASE WHEN ev IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('expected_version',ev) END);
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.tracking_version.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'EnableTracking',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id FROM pol.tracking_version x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF t < clock_timestamp() - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- the policy version: same tenant, exactly this scope, effective now (revalidated at commit)
    SELECT * INTO pv FROM pol.policy_version x WHERE x.tenant_id=p_tenant AND x.id=lower(q->>'policy_version_id')::uuid;
    IF pv.id IS NULL OR pv.scope_id<>sc OR pv.effective_from>clock_timestamp() OR (pv.effective_to IS NOT NULL AND pv.effective_to<=clock_timestamp()) THEN
        RAISE EXCEPTION 'tracking_policy_not_current' USING ERRCODE='23514'; END IF;
    -- domain lock: one (scope, dimension, SCOPE selector) serializes here; expected version for an existing version
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.tracking_version:'||p_tenant::text||':'||sc::text||':'||dim||':SCOPE', 0));
    SELECT x.version, x.effective_from INTO latest FROM pol.tracking_version x
     WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.dimension_key=dim AND x.selector_kind='SCOPE' ORDER BY x.version DESC LIMIT 1;
    IF latest.version IS NULL THEN
        IF coalesce(ev, 0) <> 0 THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
        nv := 1;
    ELSE
        IF ev IS NULL THEN RAISE EXCEPTION 'expected_version_required' USING ERRCODE='23514'; END IF;
        IF ev <> latest.version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
        IF t <= latest.effective_from THEN RAISE EXCEPTION 'tracking_version_effective_from_not_later' USING ERRCODE='23514'; END IF;
        nv := latest.version + 1;
    END IF;
    -- pre_state PREVIEWED: an unexpired preview of exactly this target under exactly this policy
    SELECT x.id, x.coverage_state, x.policy_digest, x.authority_epoch INTO pr FROM sim.impact_preview x
     WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.target_action_key='EnableTracking' AND x.target_payload_hash=th AND x.expires_at>clock_timestamp()
     ORDER BY x.created_at DESC, x.id LIMIT 1;
    IF pr.id IS NULL THEN RAISE EXCEPTION 'tracking_preview_required' USING ERRCODE='23514'; END IF;
    IF pr.policy_digest::text IS DISTINCT FROM pv.definition_hash THEN RAISE EXCEPTION 'tracking_preview_policy_mismatch' USING ERRCODE='23514'; END IF;
    IF pr.coverage_state = 'UNKNOWN' THEN RAISE EXCEPTION 'tracking_preview_coverage_unknown' USING ERRCODE='23514'; END IF;
    -- HW6 (MC04 final ruling readiness_rules preview_eligible COMPLETE_ONLY; partial_or_unknown ADVISORY_NO_EFFECT)
    IF pr.coverage_state <> 'COMPLETE' THEN RAISE EXCEPTION 'tracking_preview_not_complete' USING ERRCODE='23514'; END IF;
    -- HW6 (readiness_rules current_authority_epoch): an authority change of the scope after the preview makes it stale
    IF pr.authority_epoch <> pol.tracking_authority_epoch(p_tenant, sc) THEN RAISE EXCEPTION 'tracking_preview_stale' USING ERRCODE='40001'; END IF;
    -- HW6 (TR-06 consume once): one tracking version per preview
    IF EXISTS (SELECT FROM pol.tracking_version x WHERE x.tenant_id=p_tenant AND x.preview_id=pr.id) THEN
        RAISE EXCEPTION 'tracking_preview_consumed' USING ERRCODE='23505'; END IF;
    -- "Mandatory posting/custody cannot disable"
    IF md <> 'REQUIRED' THEN
        ms := pol.tracking_mandatory_source(p_tenant, sc, dim, t);
        IF ms = 'MANDATORY' THEN RAISE EXCEPTION 'tracking_mandatory_cannot_disable' USING ERRCODE='23514'; END IF;
        IF ms IS DISTINCT FROM 'NOT_MANDATORY' THEN
            RAISE EXCEPTION 'HELD: TRACKING_MANDATORY_SOURCE_ABSENT: EnableTracking mode % for dimension %: the native legal / stock mandatory policy source is not admitted (pol.tracking_mandatory_source); re-entry: the MC04-supplied source or a SYNTHETIC-default setting (CR-OWNER-SYNTHETIC-COMPLETE-20261211)', md, dim
                USING ERRCODE='55000'; END IF;
    END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.tracking_version',tid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'EnableTracking',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'EnableTracking/0.4-semantic-audit-candidate',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('tracking_version_id',tid)),
        jsonb_build_object('tracking_version_id',tid,'version',nv,'preview_id',pr.id,'coverage_state',pr.coverage_state),'[]','{}');
    INSERT INTO pol.tracking_version (id,tenant_id,version,created_at,updated_at,scope_id,dimension_key,mode,effective_from,effective_to,policy_version_id,
        selector_kind,preview_id,command_receipt_id)
      VALUES (tid,p_tenant,nv,at,at,sc,dim,md,t,NULL,pv.id,'SCOPE',pr.id,rcp);
    s2 := api._append_audit(p_tenant, sc, w.actor_id, occ, 'EnableTracking', 'pol.tracking_version', tid, h);
    RETURN QUERY SELECT tid;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. registry (K-1 / K-5), owners, grants
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RunScenario','NONMONETARY','run_scenario','070','SUPPORTED',false),
    ('CreateImpactPreview','NONMONETARY','create_impact_preview','070','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RunScenario','MANDATORY','{run_scenario}','070','B03 HW6 (TR-04): C/78 T/398 / T/390 / T/399 over the registered model version (MC04 final ruling TR-04)'),
    ('CreateImpactPreview','MANDATORY','{create_impact_preview}','070','B03 HW6 (TR-04): C/300 T/395 preview, COMPLETE only eligible, PARTIAL advisory (MC04 final ruling TR-04)');
REVOKE ALL ON FUNCTION pol.tracking_authority_epoch(uuid,uuid), api.run_scenario(text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.tracking_authority_epoch(uuid,uuid) TO c10_definer;
ALTER FUNCTION api.run_scenario(text,uuid,jsonb,text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.run_scenario(text,uuid,jsonb,text) TO c10_definer, c10_app_writer;
