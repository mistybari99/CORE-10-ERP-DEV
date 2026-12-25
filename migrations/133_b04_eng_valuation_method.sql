-- 133 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): K-158 (4), K-159 (1) and K-160 (1) (2) (3),
-- ruled 2026-12-25: the stock valuation method goes through the native 053 route, from the paper to the definition, without a database fixture.
-- Until now an opening needed a definition of family method_version_ref, but C/299 refused the family's paper, no selected schema named a
-- valuation method, 053 found no review route in a workspace without an approval setting, and RecordEvidence could not be granted on screen.
-- Sources: Center K-158, K-159, K-160, H-20.3, H-21.28, H-21.34, Q-077; 049, 053, 080, 085, 105, 115, 119, 132.
--
-- (1) THE PAPER. C/299 (api.register_evidence_artifact) takes a RULE_DEFINITION document for method_version_ref: only inside a live synthetic
--     isolation context (step 2, unchanged) and only when its content is exactly what 053 asks of a method document, for the version its intent
--     names. APPROVAL and every other family stay as they were.
-- (2) THE TYPED SCHEMA 'c10.stock-valuation-method.r1', selected for ApproveOpening (C/22). Its document has one field more than the others,
--     method, and the only admitted value is MOVING_AVERAGE; another one is HELD (VALUATION_METHOD_HELD, Q-077). The document check is one
--     function (pol.method_document_violation) for the paper and for the request, so both read the same rule. It reads the selected schema, not
--     the registered capability: the paper can be written first, and the same paper can carry the capability's proof.
--     pol.stock_valuation_method answers which definitions of this schema are in force at a time. Every stock command reads the method there;
--     here the opening does. A definition of another schema (an approval method, a site method) is not a valuation method and no longer counts.
--     None in force: OPENING_METHOD_NOT_REGISTERED; two in force: OPENING_METHOD_AMBIGUOUS, as before. 053 already refuses two overlapping
--     versions of one action. Which items use the method stays the item's business profile (115).
-- (3) RecordEvidence joins iam.grantable_action (NONMONETARY, 049), so it can be granted on screen. It has no row in sas.action_work_class,
--     because api.record_evidence asks for no resource admission.
-- (4) THE REVIEW. 053 sends a method definition to the reviewers of the setting in force. In a workspace that never adopted any setting it now
--     takes the default route of 132: one independent reviewer. An approval is still required. An approval given on the default route no longer
--     registers a definition once a setting was adopted (METHOD_APPROVAL_ROUTE_SUPERSEDED): a new request goes to the setting's reviewers.
-- (5) api.ui_method_definitions: one read of the whole path for the console: the selected schema with the next version key and the state of its
--     capability, the papers with their intent, the current release, its passed proofs with the digest a reviewer signs, their reviews, the
--     requests and the definitions. It never shows a document's content.
--
-- NOT HERE: no definition, capability, proof or review is written by this migration (K-159 (1)). The release identity (aud.release_identity) and
-- the two platform grants (RegisterCapability, ReviewCapabilityRegistration) belong to the deployment.
-- TO KNOW: once a capability for ApproveOpening is registered, a later migration that gives ApproveOpening another handler or HOLDS it turns the
-- action into REGISTRY_DRIFT (053), so it fails closed until the capability is registered again.
-- K-3: replaces api.register_evidence_artifact (105), api.request_method_definition and api.register_method_definition (053, the 11 and 7
-- argument forms; the typed forms of 065 and 084 are not touched) and api._opening_posting_plan (119), each checked by hash first; the bodies are the present
-- ones with only the changes above. Renumbering: the file name only.
-- Tests: tests/b04-eng-valuation-method-postgres.mjs (receipt key b04_vm_postgres).

DO $check$ DECLARE f record; BEGIN
    IF to_regprocedure('pol.method_document_violation(bytea,text)') IS NOT NULL OR to_regprocedure('pol.stock_valuation_method(uuid,timestamptz)') IS NOT NULL
       OR to_regprocedure('pol.default_route_serves(uuid,uuid,text,jsonb)') IS NULL OR (SELECT count(*) FROM pol.capability_handler_schema) <> 16
       OR EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'RecordEvidence') THEN
        RAISE EXCEPTION '133 expects 132, the 16 selected schemas of 053 and none of its own objects' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('api.register_evidence_artifact(text,uuid,jsonb,text)', 'e10d4c5f1e9cad18bc9b054d2115f72de0630d57c94e5b355dc9ac4b9bba67be'),
        ('api.request_method_definition(text,uuid,uuid,text,text,text,uuid,text,uuid,timestamptz,text)', 'c7f057c6f9be4f1ceb7c6a453aaf866ae23fa15bc464529d747fa4829bf1cf58'),
        ('api.register_method_definition(text,uuid,uuid,uuid,timestamptz,timestamptz,text)', 'f2b012c297f43b2bd9eb18d94dc65241398ae8f0d55623e94cac7ba6d5c1164d'),
        ('api._opening_posting_plan(uuid,uuid)', 'bb4636b03d1452b5bf6e83af0c9817acf37f288eee452d58ce7673541728e3e5')
        ) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL
           OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '133 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. registry: the grantable evidence action and the selected schema
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RecordEvidence','NONMONETARY','record_evidence','049','SUPPORTED',false);

CREATE FUNCTION pol.stock_valuation_schema() RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog, pg_temp AS $$ SELECT 'c10.stock-valuation-method.r1' $$;
INSERT INTO pol.capability_handler_schema (action_key, handler_key, schema_version, master_ref)
SELECT g.action_key, 'api.'||g.handler, pol.stock_valuation_schema(), 'C/22' FROM iam.grantable_action g WHERE g.action_key = 'ApproveOpening' AND g.state = 'SUPPORTED';
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pol.capability_handler_schema h WHERE h.action_key = 'ApproveOpening' AND h.handler_key = 'api.approve_opening') THEN
        RAISE EXCEPTION '133 expects ApproveOpening SUPPORTED with its handler' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 2. the method document and the method in force
-- NULL: the document is the one its version key calls for. Otherwise INVALID, or HELD for a valuation method that is not admitted.
CREATE FUNCTION pol.method_document_violation(p_bytes bytea, p_version_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE body jsonb; act text; h pol.capability_handler_schema; want jsonb;
BEGIN
    BEGIN body := convert_from(p_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN RETURN 'INVALID'; END;
    act := body->>'action_key';
    SELECT * INTO h FROM pol.capability_handler_schema x WHERE x.action_key = act;
    IF h.action_key IS NULL OR p_version_key IS NULL OR left(p_version_key, char_length(act)+1) COLLATE "C" <> (act||'/') COLLATE "C"
       OR substr(p_version_key, char_length(act)+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$' THEN RETURN 'INVALID'; END IF;
    want := jsonb_build_object('family_key','method_version_ref','action_key',act,'version_key',p_version_key,'handler_key',h.handler_key,'schema_version',h.schema_version);
    IF h.schema_version = pol.stock_valuation_schema() THEN
        IF jsonb_typeof(body->'method') IS DISTINCT FROM 'string' OR body - 'method' IS DISTINCT FROM want THEN RETURN 'INVALID'; END IF;
        RETURN CASE WHEN body->>'method' <> 'MOVING_AVERAGE' THEN 'HELD' END;
    END IF;
    RETURN CASE WHEN body IS DISTINCT FROM want THEN 'INVALID' END;
END $$;

-- The valuation method definitions in force at a time, oldest first; NULL when there is none. The caller refuses none and more than one.
CREATE FUNCTION pol.stock_valuation_method(p_tenant uuid, p_at timestamptz) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT array_agg(d.id ORDER BY d.effective_from, d.id) FROM pol.registered_definition d
     WHERE d.tenant_id = p_tenant AND d.family_key = 'method_version_ref' AND d.schema_version = pol.stock_valuation_schema()
       AND d.effective_from <= p_at AND (d.effective_to IS NULL OR d.effective_to > p_at)
$$;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['pol.stock_valuation_schema()','pol.method_document_violation(bytea,text)','pol.stock_valuation_method(uuid,timestamptz)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 3. the paper (C/299)
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
 RETURNS TABLE(artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; pk text; psk text;
        ik text; act text; v text;
        sc uuid; aid uuid; b bytea; cap timestamptz; it ops.evidence_intent; w record; prior ops.command_receipt; src jsonb; h text; res jsonb;
        at timestamptz; s bigint; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'kind') COLLATE "C" ~ '^[A-Z_]{1,64}$' AND (q->>'subject_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND (q->>'subject_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'expected_content_hash') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    IF (q->>'kind', q->>'subject_kind') IN (('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / % is a 0.24r original pair; no native producer is admitted in B02 or B03 (only synthetic fixtures write it); re-entry MC04 19:53 Q-1: one native writer per admitted pair, in its own slice with its K-3 handover',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT';
    ps := CASE WHEN opening THEN ops.opening_source_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' ELSE 'RULE_DEFINITION' END;
    -- HW4 / 105: 1. structure: exactly the eight flat strings and content_base64
    ok := (SELECT count(*) FROM jsonb_object_keys(q)) = 9
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','kind','subject_kind','subject_id','quarantined_object_ref',
                          'expected_content_hash','captured_at','source_description','content_base64') OR jsonb_typeof(e.value) <> 'string')
          AND char_length(q->>'source_description') BETWEEN 1 AND 4000
          AND (q->>'quarantined_object_ref') COLLATE "C" ~ ('^'||p_tenant::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    IF ok THEN
        BEGIN
            cap := (q->>'captured_at')::timestamptz; b := decode(q->>'content_base64', 'base64');
            ok := isfinite(cap) AND ops.evidence_time_matches(q->>'captured_at', cap) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; aid := split_part(q->>'quarantined_object_ref', '/', 2)::uuid;
    -- 2. hold before authority: synthetic only
    IF sas.live_synthetic_marker() IS NULL THEN
        IF opening THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (c21.opening-source.synthetic.r1) is synthetic-only; a real opening source document stays HELD (RD-082 opening pair admitted synthetic-only, Control CORE10_Q_BATON_CONTROL_3 C3-08 D1)'
                USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT (mc04.rule-definition-pair.synthetic.r1) is synthetic-only; real evidence bytes are OA-R5'
            USING ERRCODE='55000'; END IF;
    -- 3. content: size, media, digest (no caller-generated review or evidence id); the opening pair: the r1 format (Q4)
    IF octet_length(b) NOT BETWEEN 1 AND (ps->>'max_bytes')::int THEN RAISE EXCEPTION 'evidence_artifact_size_invalid' USING ERRCODE='23514'; END IF;
    IF encode(sha256(b), 'hex') <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_artifact_content_mismatch' USING ERRCODE='23514'; END IF;
    IF opening THEN
        v := ops.opening_source_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'opening_source_document_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSE
        BEGIN ok := jsonb_typeof(convert_from(b, 'UTF8')::jsonb) = 'object'; EXCEPTION WHEN OTHERS THEN ok := false; END;
        IF NOT ok THEN RAISE EXCEPTION 'evidence_artifact_media_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- 4. authority at the scope (successor key per pair; the K-1 RegisterEvidenceArtifact row stays HELD), context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    src := jsonb_build_object('scope_id',sc,'kind',pk,'subject_kind',psk,'subject_id',q->>'subject_id',
        'quarantined_object_ref',q->>'quarantined_object_ref','expected_content_hash',q->>'expected_content_hash','captured_at',q->>'captured_at',
        'source_description',q->>'source_description');
    h := ops.flat_evidence_hash(src);
    -- 5. key lock and replay (same actor, same payload)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_artifact.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterEvidenceArtifact',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'artifact_id')::uuid, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_artifact'
               AND r.subject_id=(prior.result_projection->>'artifact_id')::uuid AND r.action_key='RegisterEvidenceArtifact'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 6. the intent: same tenant and scope, the pair's intent kind, live, digest bound, (RULE_DEFINITION) family admitted, not yet consumed
    --    (one artifact per intent)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.consume:'||p_tenant::text||':'||(q->>'subject_id'), 0));
    SELECT * INTO it FROM ops.evidence_intent i WHERE (i.tenant_id,i.id,i.scope_id)=(p_tenant,(q->>'subject_id')::uuid,sc) AND i.intent_kind=ik;
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_intent_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF it.expires_at <= at THEN RAISE EXCEPTION 'evidence_intent_expired' USING ERRCODE='23514'; END IF;
    IF it.target_digest <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_intent_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT opening AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterEvidenceArtifact for target %; %', it.target_key,
            coalesce(pol.typed_definition_admission(it.target_key), 'the 053 chain keeps its own evidence') USING ERRCODE='55000'; END IF;
    IF NOT opening AND it.target_key = 'method_version_ref' THEN   -- K-160 (1): exactly the document its version calls for
        v := pol.method_document_violation(b, it.version_key);
        IF v = 'HELD' THEN
            RAISE EXCEPTION 'HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE is admitted as the stock valuation method; re-entry Q-077 (another method with its reviewed engine)' USING ERRCODE='55000'; END IF;
        IF v IS NOT NULL THEN RAISE EXCEPTION 'method_definition_parameters_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    IF EXISTS (SELECT FROM ops.artifact_provenance p WHERE p.tenant_id=p_tenant AND p.subject_ref=it.id) THEN
        RAISE EXCEPTION 'evidence_intent_already_consumed' USING ERRCODE='23505'; END IF;
    IF cap > at OR cap < it.recorded_at - interval '1 day' THEN RAISE EXCEPTION 'evidence_artifact_capture_time_invalid' USING ERRCODE='23514'; END IF;
    -- 7. write: occurrence, receipt (0.24r wire), artifact, provenance, typed subject, audit
    res := jsonb_build_object('artifact_id', aid, 'content_hash', q->>'expected_content_hash', 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_artifact',aid::text,h,w.actor_id,cap,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterEvidenceArtifact',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.24r-evidence-pair-design',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,q->>'quarantined_object_ref',q->>'expected_content_hash','application/json',cap,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,pk,psk,it.id,q->>'expected_content_hash','QUARANTINED',src);
    IF opening THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,opening_import_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. the request and the registration (C/278)
CREATE OR REPLACE FUNCTION api.request_method_definition(p_subject text, p_tenant uuid, p_scope uuid, p_action_key text, p_version_key text, p_schema_version text, p_definition_artifact_id uuid, p_definition_hash text, p_evidence_intent_id uuid, p_review_until timestamp with time zone, p_idempotency_key text)
 RETURNS TABLE(request_id uuid, stage_id uuid, required_reviewers integer, audit_seq bigint, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; pl jsonb; h char(64); prior pol.method_definition_command; ps pol.approval_stage_assignment; cap pol.capability;
        it ops.evidence_intent; ar ops.evidence_artifact; v text; dr pol.default_approval_route; rt record; q integer; o record; occ uuid; s bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10 (049): the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_action_key IS NULL OR p_action_key COLLATE "C" !~ pat
       OR p_version_key IS NULL OR p_version_key COLLATE "C" !~ pat
       OR left(p_version_key, char_length(p_action_key)+1) COLLATE "C" <> (p_action_key||'/') COLLATE "C"
       OR substr(p_version_key, char_length(p_action_key)+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
       OR p_schema_version IS NULL OR p_schema_version COLLATE "C" !~ pat OR p_definition_artifact_id IS NULL
       OR p_definition_hash IS NULL OR p_definition_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_evidence_intent_id IS NULL
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'method_definition_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');   -- actor first: nothing stored is disclosed without authority
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterRuleDefinition' USING ERRCODE='55000'; END IF;
    pl := jsonb_build_object('family_key','method_version_ref','action_key',p_action_key,'version_key',p_version_key,'schema_version',p_schema_version,
            'definition_artifact_id',p_definition_artifact_id::text,'definition_hash',p_definition_hash,'evidence_intent_id',p_evidence_intent_id::text);
    h := api._payload_hash(jsonb_build_object('command','RequestMethodDefinition','scope_id',p_scope,'payload',pl,'review_until',api._instant(p_review_until)));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.method_definition_command:'||p_tenant::text||':RequestMethodDefinition:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.method_definition_command c WHERE (c.tenant_id,c.command,c.idempotency_key)=(p_tenant,'RequestMethodDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO ps FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.request_id)=(p_tenant,prior.request_id) ORDER BY x.stage_order LIMIT 1;
        RETURN QUERY SELECT prior.request_id, ps.id, ps.required_reviewer_count::integer,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.action_request',prior.request_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF pol.capability_reconciliation(p_action_key)<>'RECONCILED' THEN
        RAISE EXCEPTION 'HELD: action % has no reconciled synthetic capability; a method version needs one', p_action_key USING ERRCODE='55000'; END IF;
    SELECT * INTO cap FROM pol.capability c WHERE c.action_key=p_action_key;
    IF p_schema_version<>cap.schema_version THEN RAISE EXCEPTION 'method_definition_schema_not_selected' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.method_version:'||p_tenant::text||':'||p_action_key, 0));
    IF EXISTS (SELECT FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key,d.version_key)=(p_tenant,p_scope,'method_version_ref',p_version_key)) THEN
        RAISE EXCEPTION 'method_version_already_registered' USING ERRCODE='23505'; END IF;
    SELECT * INTO it FROM ops.evidence_intent x WHERE (x.tenant_id,x.id)=(p_tenant,p_evidence_intent_id);
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_definition_artifact_id);
    IF it.id IS NULL OR ar.id IS NULL THEN RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF it.scope_id<>p_scope OR it.intent_kind<>'RULE_DEFINITION' OR it.target_key<>'method_version_ref' OR it.version_key IS DISTINCT FROM p_version_key
       OR it.target_digest::text<>p_definition_hash OR it.expires_at<=clock_timestamp()
       OR ar.content_hash::text<>p_definition_hash OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>p_definition_hash
       OR NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                       WHERE pv.tenant_id=p_tenant AND pv.artifact_id=ar.id AND pv.subject_ref=it.id AND ts.rule_definition_intent_id=it.id) THEN
        RAISE EXCEPTION 'method_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    v := pol.method_document_violation(ar.object_bytes, p_version_key);
    IF v = 'HELD' THEN
        RAISE EXCEPTION 'HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE is admitted as the stock valuation method; re-entry Q-077 (another method with its reviewed engine)' USING ERRCODE='55000'; END IF;
    IF v IS NOT NULL THEN RAISE EXCEPTION 'method_definition_parameters_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, p_definition_hash, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL OR rt.genesis_route_id IS NOT NULL THEN   -- a method version is never reviewed on an Owner genesis route
        -- K-158 (1), K-159 (1): a workspace that never adopted any setting has the default route, one independent reviewer
        IF NOT pol.default_route_serves(p_tenant, p_scope, 'RegisterRuleDefinition', pl) THEN
            RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
        dr := api._default_approval_route(p_tenant);
        q := pol.require_quorum(pol.quorum_of(dr.parameters), NULL);
    ELSE
        q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);   -- M041: derived from the policy, never stated by the client
    END IF;
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    SELECT * INTO o FROM api._open_request(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition', pl, p_review_until, q,
        CASE WHEN dr.id IS NULL THEN rt.policy_version_id END, dr.id, CASE WHEN dr.id IS NULL THEN rt.route_digest ELSE dr.route_digest::text END);
    SELECT c.occurrence_id INTO occ FROM pol.review_intent_binding b JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(b.tenant_id,b.creation_receipt_id)
     WHERE (b.tenant_id,b.request_id)=(p_tenant,o.request_id);
    INSERT INTO pol.method_definition_command (id,tenant_id,command,idempotency_key,payload_hash,actor_id,marker_id,request_id,definition_id,recorded_at)
      VALUES (gen_random_uuid(),p_tenant,'RequestMethodDefinition',p_idempotency_key,h,w.actor_id,mk,o.request_id,NULL,clock_timestamp());
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.action_request', o.request_id, h);
    RETURN QUERY SELECT o.request_id, o.stage_id, q, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.register_method_definition(p_subject text, p_tenant uuid, p_scope uuid, p_approval_id uuid, p_effective_from timestamp with time zone, p_effective_to timestamp with time zone, p_idempotency_key text)
 RETURNS TABLE(definition_id uuid, state text, audit_seq bigint, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; h char(64); prior pol.method_definition_command; d pol.review_decision; r pol.action_request; cap pol.capability;
        act text; did uuid:=gen_random_uuid(); s bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_approval_id IS NULL OR p_effective_from IS NULL OR NOT isfinite(p_effective_from)
       OR (p_effective_to IS NOT NULL AND (NOT isfinite(p_effective_to) OR p_effective_to<=p_effective_from))
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'method_definition_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterRuleDefinition' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('command','RegisterMethodDefinition','scope_id',p_scope,'approval_id',p_approval_id,
            'effective_from',api._instant(p_effective_from),'effective_to',CASE WHEN p_effective_to IS NULL THEN NULL ELSE api._instant(p_effective_to) END));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.method_definition_command:'||p_tenant::text||':RegisterMethodDefinition:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.method_definition_command c WHERE (c.tenant_id,c.command,c.idempotency_key)=(p_tenant,'RegisterMethodDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.definition_id, 'REGISTERED'::text,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.registered_definition',prior.definition_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_approval_id);
    SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,d.request_id);
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.payload->>'family_key' IS DISTINCT FROM 'method_version_ref'
       OR r.scope_id<>p_scope OR d.decision<>'APPROVE' OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT pol.default_route_serves(p_tenant, p_scope, 'RegisterRuleDefinition', r.payload)
       AND EXISTS (SELECT FROM pol.approval_stage_assignment g WHERE g.tenant_id=p_tenant AND g.id=d.stage_assignment_id AND g.default_route_id IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: METHOD_APPROVAL_ROUTE_SUPERSEDED: this approval was given on the default route and an approval setting was adopted since; re-entry a new request, reviewed under the setting' USING ERRCODE='55000'; END IF;
    act := r.payload->>'action_key';
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.method_version:'||p_tenant::text||':'||act, 0));
    IF EXISTS (SELECT FROM pol.registered_definition x JOIN pol.review_decision xd ON (xd.tenant_id,xd.id)=(x.tenant_id,x.approval_id)
                WHERE x.tenant_id=p_tenant AND (x.approval_id=p_approval_id OR xd.request_id=r.id)) THEN
        RAISE EXCEPTION 'approval_already_consumed' USING ERRCODE='23505'; END IF;
    IF p_effective_from<d.reviewed_at OR p_effective_from<clock_timestamp() THEN
        RAISE EXCEPTION 'method_definition_effective_window_invalid' USING ERRCODE='23514'; END IF;
    IF pol.capability_reconciliation(act)<>'RECONCILED' THEN
        RAISE EXCEPTION 'HELD: action % has no reconciled synthetic capability; a method version needs one', act USING ERRCODE='55000'; END IF;
    SELECT * INTO cap FROM pol.capability c WHERE c.action_key=act;
    IF r.payload->>'schema_version' IS DISTINCT FROM cap.schema_version THEN RAISE EXCEPTION 'method_definition_schema_not_selected' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_intent x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'evidence_intent_id' AND x.expires_at>clock_timestamp()) THEN
        RAISE EXCEPTION 'method_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pol.registered_definition x WHERE x.tenant_id=p_tenant AND x.family_key='method_version_ref'
                 AND left(x.version_key, char_length(act)+1) COLLATE "C" = (act||'/') COLLATE "C"
                 AND substr(x.version_key, char_length(act)+2) COLLATE "C" ~ '^[1-9][0-9]{0,8}$'
                 AND tstzrange(x.effective_from, x.effective_to, '[)') && tstzrange(p_effective_from, p_effective_to, '[)')) THEN
        RAISE EXCEPTION 'method_version_overlaps_an_applicable_version' USING ERRCODE='23514'; END IF;
    INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (did,p_tenant,'method_version_ref',r.payload->>'version_key',p_scope,r.payload->>'schema_version',(r.payload->>'definition_artifact_id')::uuid,
              r.payload->>'definition_hash',p_approval_id,p_effective_from,p_effective_to);
    INSERT INTO pol.method_definition_command (id,tenant_id,command,idempotency_key,payload_hash,actor_id,marker_id,request_id,definition_id,recorded_at)
      VALUES (gen_random_uuid(),p_tenant,'RegisterMethodDefinition',p_idempotency_key,h,w.actor_id,mk,r.id,did,clock_timestamp());
    s := api._append_audit(p_tenant, p_scope, w.actor_id, NULL, 'RegisterRuleDefinition', 'pol.registered_definition', did, h);
    RETURN QUERY SELECT did, 'REGISTERED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. the opening reads the valuation method, not any method
CREATE OR REPLACE FUNCTION api._opening_posting_plan(p_tenant uuid, p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
        keys constant text[] := ARRAY['stock.inventory_account_code','stock.item_code','stock.location_code','stock.offset_account_code','stock.qty',
                                      'stock.site_code','stock.uom_code','stock.value'];
        b mdm.opening_batch; cur text; mrefs uuid[]; r record; f jsonb; got text[]; lines jsonb := '[]'::jsonb; total numeric := 0; tt text;
        st record; loc uuid; itm uuid; un record; inv record; off record; pr record; ts timestamptz; at timestamptz := clock_timestamp();
        q numeric; v numeric; n int := 0;
BEGIN
    IF p_tenant IS NULL OR p_batch IS NULL THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO b FROM mdm.opening_batch x WHERE x.tenant_id = p_tenant AND x.id = p_batch;
    IF NOT FOUND THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    IF b.state <> 'VALIDATED' THEN RAISE EXCEPTION 'opening_batch_not_validated' USING ERRCODE='23514'; END IF;
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = b.entity_id AND e.state = 'ACTIVE';
    IF cur IS NULL THEN RAISE EXCEPTION 'opening_entity_not_active' USING ERRCODE='23514'; END IF;
    mrefs := pol.stock_valuation_method(p_tenant, b.as_of);   -- K-160 (2): only definitions of the stock valuation schema
    IF mrefs IS NULL THEN
        RAISE EXCEPTION 'HELD: OPENING_METHOD_NOT_REGISTERED: no valuation method definition (family method_version_ref) is in force at the opening date; re-entry a registered moving-average method definition for the tenant'
            USING ERRCODE='55000'; END IF;
    IF cardinality(mrefs) <> 1 THEN
        RAISE EXCEPTION 'HELD: OPENING_METHOD_AMBIGUOUS: more than one valuation method definition is in force at the opening date and the command never picks; re-entry one method in force, or a reviewed method choice per business'
            USING ERRCODE='55000'; END IF;
    FOR r IN SELECT x.row_key, x.typed_facts, x.coverage, x.state FROM mdm.import_row x WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch
             ORDER BY substring(x.row_key from '^row:([0-9]{1,9})$')::int NULLS LAST, x.row_key LOOP
        n := n + 1;
        IF n > 1000 THEN
            RAISE EXCEPTION 'HELD: OPENING_SIZE_HELD: an opening posting of more than 1000 rows is not admitted in r1 (one transaction holds every pool lock); re-entry a reviewed size bound, or stage the stock in several batches'
                USING ERRCODE='55000'; END IF;
        IF r.state <> 'VALIDATED' OR r.coverage <> 'COMPLETE' THEN
            RAISE EXCEPTION 'opening_row_incomplete' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT coalesce(jsonb_object_agg(e->>'key', e), '{}'::jsonb), coalesce(array_agg(e->>'key' ORDER BY e->>'key'), '{}') INTO f, got
          FROM jsonb_array_elements(r.typed_facts->'values') e;
        IF got IS DISTINCT FROM keys
           OR EXISTS (SELECT FROM unnest(keys) k WHERE f->k->>'kind' <> CASE WHEN k IN ('stock.qty','stock.value') THEN 'DECIMAL' ELSE 'KEY' END) THEN
            RAISE EXCEPTION 'opening_row_not_stock' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        IF (f->'stock.qty'->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' OR (f->'stock.value'->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,6})?$' THEN
            RAISE EXCEPTION 'opening_row_amount_invalid' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        q := (f->'stock.qty'->>'value')::numeric; v := (f->'stock.value'->>'value')::numeric;
        IF q <= 0 OR v <= 0 THEN RAISE EXCEPTION 'opening_row_amount_invalid' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT s.id, s.business_id INTO st FROM org.site s WHERE s.tenant_id = p_tenant AND s.site_code = f->'stock.site_code'->>'value';
        IF NOT FOUND THEN RAISE EXCEPTION 'opening_site_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        IF org.site_state(p_tenant, st.id, b.as_of) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, st.id, at) IS DISTINCT FROM 'ACTIVE' THEN
            RAISE EXCEPTION 'opening_site_not_active' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT l.id INTO loc FROM org.location l WHERE l.tenant_id = p_tenant AND l.site_id = st.id
           AND l.location_code = f->'stock.location_code'->>'value' AND l.state = 'ACTIVE' AND l.effective_from <= b.as_of;
        IF loc IS NULL THEN RAISE EXCEPTION 'opening_location_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        SELECT i.id INTO itm FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.item_code = f->'stock.item_code'->>'value';
        IF itm IS NULL THEN RAISE EXCEPTION 'opening_item_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        SELECT u.id, u.precision INTO un FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.unit_code = f->'stock.uom_code'->>'value';
        IF NOT FOUND THEN RAISE EXCEPTION 'opening_unit_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        IF scale(trim_scale(q)) > un.precision THEN RAISE EXCEPTION 'opening_qty_precision' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        SELECT a.id, a.account_kind INTO inv FROM fin.account a WHERE a.tenant_id = p_tenant AND a.entity_id = b.entity_id
           AND a.account_code = f->'stock.inventory_account_code'->>'value' AND a.state = 'ACTIVE';
        SELECT a.id, a.account_kind INTO off FROM fin.account a WHERE a.tenant_id = p_tenant AND a.entity_id = b.entity_id
           AND a.account_code = f->'stock.offset_account_code'->>'value' AND a.state = 'ACTIVE';
        IF inv.id IS NULL OR off.id IS NULL THEN RAISE EXCEPTION 'opening_account_unknown' USING ERRCODE='23503', DETAIL=r.row_key; END IF;
        IF off.account_kind <> 'EQUITY' THEN RAISE EXCEPTION 'opening_offset_not_equity' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        IF inv.account_kind <> 'ASSET' THEN RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        -- the engine's own rules on business and profile, asked here first with the row named; the profile also as it stands now
        IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = st.business_id AND be.entity_id = b.entity_id
                       AND be.association_period @> b.as_of) THEN
            RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        FOREACH ts IN ARRAY ARRAY[b.as_of, at] LOOP
            SELECT x.state, x.can_stock INTO pr FROM mdm.business_item_profile x
             WHERE x.tenant_id = p_tenant AND x.business_id = st.business_id AND x.item_id = itm AND x.effective_from <= ts
             ORDER BY x.effective_from DESC, x.revision DESC LIMIT 1;
            IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_PROFILE_MISSING' USING ERRCODE='55000', DETAIL=r.row_key; END IF;
            IF pr.state = 'SUSPENDED' THEN RAISE EXCEPTION 'ITEM_PROFILE_SUSPENDED' USING ERRCODE='55000', DETAIL=r.row_key; END IF;
            IF NOT pr.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514', DETAIL=r.row_key; END IF;
        END LOOP;
        total := total + v;
        lines := lines || jsonb_build_array(jsonb_build_object('row_key', r.row_key, 'slot', 'opening:' || r.row_key, 'business_id', st.business_id,
                   'site_id', st.id, 'location_id', loc, 'item_id', itm, 'uom_id', un.id, 'qty', trim_scale(q)::text, 'value', trim_scale(v)::text,
                   'inventory_account_id', inv.id, 'offset_account_id', off.id));
    END LOOP;
    IF n = 0 THEN RAISE EXCEPTION 'opening_batch_empty' USING ERRCODE='23514'; END IF;
    tt := trim_scale(total)::text;
    -- the approval route (056) holds an amount of at most 18 digits and 6 decimal places
    IF tt COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' THEN RAISE EXCEPTION 'opening_total_not_enforceable' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('batch_id', b.id, 'entity_id', b.entity_id, 'as_of', b.as_of, 'currency', cur, 'method_version_ref', mrefs[1],
        'total', tt, 'lines', lines,
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'ApproveOpening', 'contract', 'c22.approve-opening.synthetic.r1',
            'tenant_id', p_tenant, 'batch_id', b.id, 'entity_id', b.entity_id, 'as_of', api._instant(b.as_of), 'currency', cur,
            'method_version_ref', mrefs[1], 'total', tt, 'lines', lines)));
END $$;

-- ---------------------------------------------------------------- 6. the console's read
-- Rows by kind. SCHEMA: the selected schema, the next version key and the capability's state. RELEASE: the release a proof must pass.
-- PROOF: a PASS of that release, with the digest of the registration it would carry. REVIEW: a review of such a digest. REQUEST: a definition
-- request, with the approval to register it on. DEFINITION: a registered definition, with its window.
CREATE FUNCTION api.ui_method_definitions(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, action_key text, version_key text, handler_key text, schema_version text, state text, digest text, environment text,
               intent_id uuid, approval_id uuid, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean; a text; m record; at timestamptz; h pol.capability_handler_schema; rel uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['RegisterRuleDefinition','RecordEvidence'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN   -- a member of this workspace who holds one of the two platform actions sees what they review or register
        SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
        ok := m.principal_id IS NOT NULL AND m.root_id = p_scope AND (EXISTS (SELECT FROM api._platform_authority(p_subject, 'ReviewCapabilityRegistration'))
              OR EXISTS (SELECT FROM api._platform_authority(p_subject, 'RegisterCapability')));
    END IF;
    IF ok IS NOT TRUE THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    SELECT * INTO h FROM pol.capability_handler_schema x WHERE x.schema_version = pol.stock_valuation_schema();
    rel := aud.activation_release(p_tenant);
    RETURN QUERY
      WITH def AS (
        SELECT d.* FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version=h.schema_version),
      proof AS (
        SELECT e.id, e.environment, e.created_at, api._capability_request_digest(h.action_key, h.handler_key, h.schema_version, '{}'::uuid[], e.id, p_tenant)::text AS dg
          FROM aud.evidence_receipt e WHERE e.tenant_id=p_tenant AND e.release_identity_id=rel AND pro.is_release_pass(p_tenant, e.id, rel))
      SELECT 'SCHEMA'::text, NULL::uuid, h.action_key,
             h.action_key||'/'||(1+coalesce((SELECT max(substr(d.version_key, char_length(h.action_key)+2)::integer) FROM def d), 0))::text,
             h.handler_key, h.schema_version, pol.capability_reconciliation(h.action_key), NULL::text, NULL::text, NULL::uuid, NULL::uuid, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz
      UNION ALL
      SELECT 'PAPER', ar.id, h.action_key, it.version_key, NULL, h.schema_version,
             CASE WHEN EXISTS (SELECT FROM def d WHERE d.version_key=it.version_key) THEN 'REGISTERED' WHEN it.expires_at<=at THEN 'EXPIRED' ELSE 'READY' END,
             ar.content_hash::text, NULL, it.id, NULL, NULL, it.expires_at, ar.created_at
        FROM ops.evidence_intent it JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.rule_definition_intent_id)=(it.tenant_id,it.id)
        JOIN ops.artifact_provenance pv ON (pv.tenant_id,pv.id)=(ts.tenant_id,ts.provenance_id) JOIN ops.evidence_artifact ar ON (ar.tenant_id,ar.id)=(pv.tenant_id,pv.artifact_id)
       WHERE it.tenant_id=p_tenant AND it.scope_id=p_scope AND it.intent_kind='RULE_DEFINITION' AND it.target_key='method_version_ref'
         AND left(it.version_key, char_length(h.action_key)+1)=h.action_key||'/'
      UNION ALL
      SELECT 'RELEASE', r.id, NULL, r.release_key, NULL, NULL, 'CURRENT', NULL, r.environment, NULL, NULL, NULL, NULL, r.created_at
        FROM aud.release_identity r WHERE r.tenant_id=p_tenant AND r.id=rel
      UNION ALL
      SELECT 'PROOF', p.id, h.action_key, NULL, h.handler_key, h.schema_version, 'PASS', p.dg, p.environment, NULL, NULL, NULL, NULL, p.created_at FROM proof p
      UNION ALL
      SELECT 'REVIEW', v.id, h.action_key, NULL, NULL, NULL, v.decision, v.request_digest::text, NULL, NULL, NULL, v.reviewed_at, v.valid_until, v.reviewed_at
        FROM pol.capability_registration_review v WHERE v.request_digest::text IN (SELECT p.dg FROM proof p)
      UNION ALL
      SELECT 'REQUEST', q.id, q.payload->>'action_key', q.payload->>'version_key', NULL, q.payload->>'schema_version', q.state, q.payload->>'definition_hash', NULL, (q.payload->>'evidence_intent_id')::uuid,
             CASE WHEN q.state='APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON (y.tenant_id,y.id)=(d.tenant_id,d.approval_id)
                                                           WHERE d.tenant_id=p_tenant AND y.request_id=q.id)
                  THEN (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id=p_tenant AND y.request_id=q.id AND y.decision='APPROVE' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) END,
             NULL, b.valid_until, q.created_at
        FROM pol.action_request q JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(q.tenant_id,q.id)
       WHERE q.tenant_id=p_tenant AND q.scope_id=p_scope AND q.action_key='RegisterRuleDefinition' AND q.payload->>'family_key'='method_version_ref'
         AND q.payload->>'schema_version'=h.schema_version
      UNION ALL
      SELECT 'DEFINITION', d.id, h.action_key, d.version_key, NULL, d.schema_version,
             CASE WHEN d.effective_from>at THEN 'FUTURE' WHEN d.effective_to<=at THEN 'ENDED' ELSE 'IN_FORCE' END, d.definition_hash::text, NULL, NULL, d.approval_id, d.effective_from, d.effective_to, NULL
        FROM def d
      ORDER BY 1, 14 DESC NULLS LAST, 12 DESC LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.ui_method_definitions(text, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.ui_method_definitions(text, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.ui_method_definitions(text, uuid, uuid) TO c10_app_writer;
