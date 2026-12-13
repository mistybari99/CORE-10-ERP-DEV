-- G-TR-01 / TR-001, provisional 071. MC04_CORRECTION TR-AUTH-SCOPE-r1.
-- FROM_MASTER 051, 055, 067, 069 and 070. No table, grantable action or receipt format change.
-- Only the two HW6 commands below are replaced. No historic preview is backfilled.
DO $$ BEGIN
    IF to_regprocedure('pol.tracking_authority_epoch(uuid,uuid)') IS NULL
       OR to_regprocedure('api.run_scenario(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION 'TR-001 requires HW6' USING ERRCODE='55000';
    END IF;
END $$;

-- The command has already minted exact authority. Take the shared barrier before
-- sampling time. VOLATILE ensures a fresh snapshot after a possible wait (036).
-- All timestamp fields use the 038 epoch-microsecond wire, independent of TimeZone.
CREATE FUNCTION pol.tracking_scope_fingerprint(p_tenant uuid, p_scope uuid) RETURNS char(64)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE at_time timestamptz;
        chain jsonb;
BEGIN
    IF p_tenant IS NULL OR p_scope IS NULL THEN RETURN NULL; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    at_time := clock_timestamp();

    SELECT jsonb_agg(jsonb_build_array(
        c.depth, s.id, s.scope_kind, s.entity_id, s.business_id, s.site_id, s.location_id,
        api._instant(s.valid_from), api._instant(s.valid_to),
        coalesce(revisions.epoch,0), coalesce(revisions.ids,'[]'::jsonb), coalesce(grants.facts,'[]'::jsonb)
    ) ORDER BY c.depth,s.id) INTO chain
    FROM iam.scope_chain(p_tenant,p_scope) c
    JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(p_tenant,c.scope_id)
    CROSS JOIN LATERAL (
        SELECT max(r.epoch) epoch, jsonb_agg(jsonb_build_array(r.id,r.epoch) ORDER BY r.id) ids
        FROM iam.authority_revision r WHERE (r.tenant_id,r.scope_id)=(p_tenant,c.scope_id)
    ) revisions
    CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_array(
            g.id,g.membership_id,g.action_key,g.effect,g.parent_grant_id,
            api._instant(g.valid_from),api._instant(g.valid_to),api._instant(g.revoked_at),g.version,
            g.revoked_at IS NULL AND g.valid_from<=at_time AND (g.valid_to IS NULL OR at_time<g.valid_to),
            m.id,m.principal_id,m.scope_id,m.state,m.version,api._instant(m.valid_from),api._instant(m.valid_to),
            m.state='ACTIVE' AND m.valid_from<=at_time AND (m.valid_to IS NULL OR at_time<m.valid_to)
        ) ORDER BY g.id) facts
        FROM iam.authority_grant g
        JOIN iam.membership m ON (m.tenant_id,m.id)=(g.tenant_id,g.membership_id)
        WHERE (g.tenant_id,g.scope_id)=(p_tenant,c.scope_id)
    ) grants
    HAVING bool_and(s.valid_from<=at_time AND (s.valid_to IS NULL OR at_time<s.valid_to));

    IF chain IS NULL THEN RETURN NULL; END IF;
    RETURN encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,chain)::text,'UTF8')),'hex')::char(64);
END $$;

-- Private configuration read for an owning command. The tenant GUC by itself
-- proves nothing. Require a bound subject and an ALLOW minted in this transaction
-- for this exact scope, and re-prove its action under the current shared barrier.
-- No new public read surface, inferred parent, or authorization for inventory.
CREATE FUNCTION pol.read_tracking_requirement(p_tenant uuid, p_scope uuid, p_dimension text, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE ctx record; who record; selected record; mandatory text;
        unknown_result jsonb := jsonb_build_object('state','UNKNOWN','mode',NULL,
            'tracking_version_id',NULL,'policy_version_id',NULL,'reason_key',NULL);
BEGIN
    IF current_user<>'c10_definer' OR p_tenant IS NULL OR p_scope IS NULL
       OR aud.rls_tenant() IS DISTINCT FROM p_tenant THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT b.subject,d.action_key,d.principal_id,d.membership_id INTO ctx
    FROM iam.subject_binding b
    JOIN iam.principal p ON p.auth_subject=b.subject
    JOIN iam.scope_decision d ON d.principal_id=p.id
    WHERE b.xact_id=pg_current_xact_id_if_assigned() AND d.xmin=b.xact_id::xid
      AND (d.tenant_id,d.scope_id)=(p_tenant,p_scope) AND d.allowed
      AND d.decided_at>=b.bound_at AND d.decided_at>=transaction_timestamp()
    ORDER BY d.decided_at DESC,d.id LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO who FROM api._prove_scoped(ctx.subject,p_tenant,p_scope,ctx.action_key);
    IF (who.principal_id,who.membership_id) IS DISTINCT FROM (ctx.principal_id,ctx.membership_id) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RETURN unknown_result || jsonb_build_object('reason_key','TRACKING_SYNTHETIC_ONLY');
    END IF;
    IF p_at IS NULL OR NOT isfinite(p_at) OR p_dimension IS NULL OR p_dimension NOT IN ('LOT','SERIAL','EXPIRY') THEN
        RETURN unknown_result || jsonb_build_object('reason_key','TRACKING_INPUT_INVALID');
    END IF;
    IF NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant,p_scope) c
                   WHERE c.depth=0 AND c.scope_id=p_scope AND c.scope_kind IN ('BUSINESS','SITE')) THEN
        RETURN unknown_result || jsonb_build_object('reason_key','TRACKING_SCOPE_UNSUPPORTED');
    END IF;
    mandatory := pol.tracking_mandatory_source(p_tenant,p_scope,p_dimension,p_at);
    IF mandatory IS NULL OR mandatory NOT IN ('MANDATORY','NOT_MANDATORY') THEN
        RETURN unknown_result || jsonb_build_object('reason_key','TRACKING_MANDATORY_SOURCE_ABSENT');
    END IF;

    -- T317 is append-only. A successor supersedes an earlier open interval.
    -- Select before checking policy, so a bad successor cannot expose its predecessor.
    SELECT t.id,t.mode,t.policy_version_id,t.version,max(t.version) OVER () highest_version,
           count(*) OVER (PARTITION BY t.effective_from) peers INTO selected
    FROM pol.tracking_version t
    WHERE (t.tenant_id,t.scope_id,t.dimension_key,t.selector_kind)=(p_tenant,p_scope,p_dimension,'SCOPE')
      AND t.effective_from<=p_at AND (t.effective_to IS NULL OR p_at<t.effective_to)
    ORDER BY t.effective_from DESC,t.version DESC LIMIT 1;
    IF NOT FOUND THEN
        RETURN unknown_result || jsonb_build_object('reason_key','TRACKING_VERSION_ABSENT');
    END IF;
    IF selected.peers<>1 OR selected.version<>selected.highest_version
       OR (mandatory='MANDATORY' AND selected.mode<>'REQUIRED') THEN
        RETURN unknown_result || jsonb_build_object('state','CONFLICT','reason_key','TRACKING_VERSION_CONFLICT');
    END IF;
    IF NOT EXISTS (SELECT FROM pol.policy_version v
                   WHERE (v.tenant_id,v.scope_id,v.id)=(p_tenant,p_scope,selected.policy_version_id)
                     AND v.effective_from<=p_at AND (v.effective_to IS NULL OR p_at<v.effective_to)) THEN
        RETURN unknown_result || jsonb_build_object('reason_key','TRACKING_POLICY_NOT_EFFECTIVE');
    END IF;
    RETURN jsonb_build_object('state','KNOWN','mode',selected.mode,'tracking_version_id',selected.id,
                              'policy_version_id',selected.policy_version_id,'reason_key',NULL);
END $$;

REVOKE ALL ON FUNCTION pol.tracking_scope_fingerprint(uuid,uuid),
    pol.read_tracking_requirement(uuid,uuid,text,timestamptz) FROM PUBLIC, c10_app_writer, c10_app_reader;
GRANT EXECUTE ON FUNCTION pol.tracking_scope_fingerprint(uuid,uuid),
    pol.read_tracking_requirement(uuid,uuid,text,timestamptz) TO c10_definer;


-- HW6 → TR-001. Extend the server-derived bytes before hashing and insertion.
CREATE OR REPLACE FUNCTION api.create_impact_preview(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (preview_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; tp jsonb; ok boolean; sc uuid; t timestamptz; w record;
    up text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    prior ops.command_receipt; run sim.simulation_run; asn sim.assumption_set; scn sim.scenario; d pol.registered_definition; pv pol.policy_version;
    o jsonb; cur text; th char(64); ep bigint; cov text; at timestamptz; ex timestamptz; ev jsonb; b bytea; dg text; srcp jsonb; h text; res jsonb; s bigint; old uuid;
    scope_digest char(64);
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
    PERFORM api._prove_scoped(p_subject,p_tenant,sc,'CreateImpactPreview');   -- recheck after a key wait, including replay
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
    scope_digest := pol.tracking_scope_fingerprint(p_tenant,sc);
    IF scope_digest IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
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
        'authority_scope_digest',scope_digest,'fingerprint_version','MC04-TR-AUTH-SCOPE-r1',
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

-- HW6 → TR-001. Replay before new-commit validation, after current authorization.
CREATE OR REPLACE FUNCTION api.enable_tracking(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (tracking_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE up text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'; q jsonb := p_request; s jsonb; t timestamptz; ok boolean;
        ctx0 text := current_setting('c10.aud_tenant', true); why text; sc uuid; dim text; md text; ev bigint; w record; th char(64); h char(64);
        prior ops.command_receipt; pv pol.policy_version; pr record; latest record; ms text; nv bigint; at timestamptz; s2 bigint;
        evidence_bytes bytea; evidence jsonb; scope_digest char(64);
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
    -- The existing chain admission and synthetic-only checks precede authority.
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
    PERFORM api._prove_scoped(p_subject,p_tenant,sc,'EnableTracking');   -- recheck after a key wait, including replay
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'EnableTracking',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id FROM pol.tracking_version x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- domain lock: one (scope, dimension, SCOPE selector) serializes here; expected version for an existing version
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.tracking_version:'||p_tenant::text||':'||sc::text||':'||dim||':SCOPE', 0));
    PERFORM api._prove_scoped(p_subject,p_tenant,sc,'EnableTracking');
    IF t < clock_timestamp() - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- the policy version: same tenant, exactly this scope, effective now (revalidated at commit)
    SELECT * INTO pv FROM pol.policy_version x WHERE x.tenant_id=p_tenant AND x.id=lower(q->>'policy_version_id')::uuid;
    IF pv.id IS NULL OR pv.scope_id<>sc OR pv.effective_from>clock_timestamp() OR (pv.effective_to IS NOT NULL AND pv.effective_to<=clock_timestamp()) THEN
        RAISE EXCEPTION 'tracking_policy_not_current' USING ERRCODE='23514'; END IF;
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
    SELECT x.* INTO pr FROM sim.impact_preview x
     WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.target_action_key='EnableTracking' AND x.target_payload_hash=th AND x.expires_at>clock_timestamp()
     ORDER BY x.created_at DESC, x.id LIMIT 1;
    IF pr.id IS NULL THEN RAISE EXCEPTION 'tracking_preview_required' USING ERRCODE='23514'; END IF;
    IF pr.policy_digest::text IS DISTINCT FROM pv.definition_hash THEN RAISE EXCEPTION 'tracking_preview_policy_mismatch' USING ERRCODE='23514'; END IF;
    IF pr.coverage_state = 'UNKNOWN' THEN RAISE EXCEPTION 'tracking_preview_coverage_unknown' USING ERRCODE='23514'; END IF;
    -- HW6 (MC04 final ruling readiness_rules preview_eligible COMPLETE_ONLY; partial_or_unknown ADVISORY_NO_EFFECT)
    IF pr.coverage_state <> 'COMPLETE' THEN RAISE EXCEPTION 'tracking_preview_not_complete' USING ERRCODE='23514'; END IF;
    -- HW6 (readiness_rules current_authority_epoch): an authority change of the scope after the preview makes it stale
    IF pr.authority_epoch <> pol.tracking_authority_epoch(p_tenant, sc) THEN RAISE EXCEPTION 'tracking_preview_stale' USING ERRCODE='40001'; END IF;
    -- MC04_CORRECTION TR-AUTH-SCOPE-r1. A new commit must match the actual C/300
    -- bytes, typed run, source receipt and current scope. Never upgrade a legacy pin.
    SELECT a.object_bytes INTO evidence_bytes
    FROM ops.evidence_artifact a
    JOIN ops.artifact_provenance g ON (g.tenant_id,g.artifact_id,g.content_hash)=(a.tenant_id,a.id,a.content_hash)
    JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(g.tenant_id,g.id)
    JOIN ops.command_receipt r ON (r.tenant_id,r.id,r.scope_id)=(g.tenant_id,g.producer_receipt_id,g.scope_id)
    JOIN sim.simulation_run sr ON (sr.tenant_id,sr.id)=(ts.tenant_id,ts.simulation_run_id)
    JOIN sim.scenario sn ON (sn.tenant_id,sn.id)=(sr.tenant_id,sr.scenario_id)
    WHERE (a.tenant_id,a.id)=(p_tenant,pr.preview_evidence_id)
      AND a.content_hash=encode(sha256(a.object_bytes),'hex')
      AND (g.scope_id,g.kind,g.subject_kind,g.subject_ref)=(sc,'IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED',pr.run_id)
      AND (sn.scope_id,sr.id,sr.input_hash)=(sc,pr.run_id,pr.input_snapshot_hash)
      AND g.source_payload->>'target_action_key'='EnableTracking'
      AND g.source_payload->>'target_payload_hash'=th::text
      AND g.source_payload->>'expected_content_hash'=a.content_hash
      AND g.origin_namespace='sim.impact_preview' AND g.origin_id=pr.id::text
      AND r.action_key='CreateImpactPreview' AND r.contract_version='mc04.impact-preview.synthetic.r1'
      AND r.result_projection->>'artifact_id'=a.id::text AND r.result_projection->>'content_hash'=a.content_hash;
    IF evidence_bytes IS NULL THEN RAISE EXCEPTION 'tracking_preview_stale' USING ERRCODE='40001'; END IF;
    BEGIN
        evidence := convert_from(evidence_bytes,'UTF8')::jsonb;
    EXCEPTION WHEN data_exception THEN
        RAISE EXCEPTION 'tracking_preview_stale' USING ERRCODE='40001';
    END;
    scope_digest := pol.tracking_scope_fingerprint(p_tenant,sc);
    IF scope_digest IS NULL OR (evidence @> jsonb_build_object(
        'schema','mc04.impact-preview.synthetic.r1','tenant_id',p_tenant,'scope_id',sc,'run_id',pr.run_id,
        'target_action_key','EnableTracking','target_payload_hash',th,'input_snapshot_hash',pr.input_snapshot_hash,
        'policy_version_id',pv.id,'policy_digest',pv.definition_hash,'authority_epoch',pr.authority_epoch,
        'authority_scope_digest',scope_digest,'fingerprint_version','MC04-TR-AUTH-SCOPE-r1',
        'coverage_state','COMPLETE','preview_eligible',true,'expires_at',api._instant(pr.expires_at))) IS NOT TRUE THEN
        RAISE EXCEPTION 'tracking_preview_stale' USING ERRCODE='40001';
    END IF;
    -- HW6 (TR-06 consume once): one tracking version per preview
    IF EXISTS (SELECT FROM pol.tracking_version x WHERE x.tenant_id=p_tenant AND x.preview_id=pr.id) THEN
        RAISE EXCEPTION 'tracking_preview_consumed' USING ERRCODE='23505'; END IF;
    -- "Mandatory posting/custody cannot disable"
    ms := pol.tracking_mandatory_source(p_tenant, sc, dim, t);
    IF ms = 'MANDATORY' AND md <> 'REQUIRED' THEN
        RAISE EXCEPTION 'tracking_mandatory_cannot_disable' USING ERRCODE='23514';
    END IF;
    IF ms IS NULL OR ms NOT IN ('MANDATORY','NOT_MANDATORY') THEN
        RAISE EXCEPTION 'HELD: TRACKING_MANDATORY_SOURCE_ABSENT: EnableTracking mode % for dimension %: the native legal / stock mandatory policy source is not admitted (pol.tracking_mandatory_source); re-entry: the MC04-supplied source or a SYNTHETIC-default setting (CR-OWNER-SYNTHETIC-COMPLETE-20261211)', md, dim
            USING ERRCODE='55000';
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
