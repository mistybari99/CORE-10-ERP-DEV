-- B03 RD-082 opening evidence pair, synthetic-only (K-3 slice B03-RD082-R1). Control CORE10_Q_BATON_CONTROL_3 C3-08 (Lead 5, 18 Dec 2026):
-- D1 admits RD-082 for the OPENING pair ONLY: C/301 OpenEvidenceIntent intent_kind OPENING_IMPORT and the C/299 pair
-- OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT. The PARTY_CONSENT_EVIDENCE / PARTY pair, every other OPENING_* intent kind and every real
-- (non-synthetic) opening document stay HELD exactly as before. D5: this is migration 105 (the opening pair); StageOpening r1 is 106. D6:
-- built from canonical f602b67. Fail-first suites: tests/b03-c21ff-postgres.mjs (FF-01, FF-02 green here; FF-04, FF-05 stay green) and
-- tests/b03-c21ne-postgres.mjs (PR #97 by CLAUDE-DUET-mb, head 822b26b, brought in verbatim and then adapted).
--
-- Q4 (opening source document format; the Lead's choice under C3-08) -- schema id c21.opening-source.synthetic.r1:
--   * the artifact bytes are ONE UTF-8 JSON object (media application/json, 1 byte .. 1 MiB) with exactly the members schema, label, header
--     and rows, no duplicate member anywhere (a duplicate is refused, never resolved last-wins);
--   * schema = "c21.opening-source.synthetic.r1"; label = a string of 1..200 characters (free text, never parsed);
--   * header = 1..300 objects {column, kind}: column a key (^[A-Za-z0-9_.:/-]{1,160}$), distinct across the header; kind one of TEXT, KEY,
--     INTEGER, DECIMAL, DATE, DATETIME (the T/240 fact kinds that a source cell can carry as text; ID, REFERENCE, ENUM and BOOLEAN are not
--     opening source kinds in r1);
--   * rows = 1..10000 arrays of exactly header-length cells; every cell a JSON string of 0..4000 characters; "" is a BLANK cell (unknown,
--     never zero); a cell is converted only by StageOpening r1 (106), by its header kind, and never rounded or truncated (Q6);
--   * sha256(bytes) = the artifact's expected_content_hash = the OPENING_IMPORT intent's target_digest (digest bound, as the 0.24r pair).
-- Q5 (K-1 key names; the Lead's choice): the C/299 opening pair is authorised by the NEW successor key RegisterOpeningSourceEvidence
-- (NONMONETARY, handler register_evidence_artifact, label 105, SUPPORTED, K-5 MANDATORY) -- the builder's provisional name, kept. K-1 rows are
-- immutable (048): the RegisterEvidenceArtifact row stays HELD, as RegisterRuleDefinitionEvidence did for the RULE_DEFINITION pair (080).
-- C/301 keeps its own key OpenEvidenceIntent. (106 adds StageOpeningR1.)
--
-- What 105 changes (synthetic-only; every path below refuses 55000 SYNTHETIC_CONTEXT_REQUIRED outside a live synthetic isolation context):
--   1. ops.opening_source_schema() (the pair descriptor) and ops.opening_source_violation(bytea) (the r1 format check, NULL when valid).
--   2. ops.evidence_intent admits intent_kind OPENING_IMPORT, only with target_key 'opening_batch'; ops.artifact_provenance admits the pair
--      (OPENING_SOURCE_DOCUMENT, OPENING_IMPORT_INTENT) whose intent_kind is OPENING_IMPORT; ops.artifact_typed_subject gets the typed subject
--      column opening_import_intent_id (FK to the intent, +1 FK database-wide, led by an index).
--   3. C/301 api.open_evidence_intent (084 body): OPENING_IMPORT is admitted, synthetic-only, target_key opening_batch, at a current ENTITY
--      scope (checked after authority, 23514 evidence_intent_opening_scope_not_entity: the batch's legal entity is the intent's entity);
--      every other OPENING_* kind keeps the exact 084 OPENING_INTENT_KIND_NOT_ADMITTED hold.
--   4. C/299 api.register_evidence_artifact (080 body): the opening pair on the 0.24r wire, synthetic-only, the r1 format checked
--      (23514 opening_source_document_invalid), bound to an unexpired OPENING_IMPORT intent of the same tenant and scope with the same digest,
--      one artifact per intent (23505 evidence_intent_already_consumed), QUARANTINED; every other pair keeps its exact 080 hold.
-- No economic effect: no fin / inv row, no committed effect slot, no receipt other than the two RECORDED evidence receipts.
-- K-3 (slice B03-RD082-R1): replaces api.open_evidence_intent (handover HW1 -> B04-S1 -> B03-RD082-R1) and api.register_evidence_artifact
-- (handover HW4 -> B03-RD082-R1); both installed bodies are checked by hash first. Creates ops.opening_source_schema and
-- ops.opening_source_violation. 001-104 untouched.

DO $check$
BEGIN
    IF to_regprocedure('pol.json_duplicate_member(json)') IS NULL OR to_regprocedure('ops.rule_definition_pair_schema()') IS NULL
       OR to_regclass('mdm.opening_batch') IS NULL OR to_regprocedure('api._prove_scoped(text,uuid,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '105 requires 051, 064, 080 and 084' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('ops.opening_source_schema()') IS NOT NULL OR to_regprocedure('ops.opening_source_violation(bytea)') IS NOT NULL THEN
        RAISE EXCEPTION '105 expects no opening pair object before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api.open_evidence_intent(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '06b82c558ede56ae6d5406e2b87fa56adaa7851a0cb4d302ede2ab325636e26d'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='api.register_evidence_artifact(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '920667f81d5589492f01084fd77d60513fb926028a45584b482bd16ade7f9f2c'
    THEN RAISE EXCEPTION '105 base differs from the reviewed 084 / 080 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the pair descriptor and the r1 format check (Q4)
CREATE FUNCTION ops.opening_source_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','c21.opening-source.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY opening source document (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1, RD-082 opening pair); Lead 5 Q4 format r1',
        'kind','OPENING_SOURCE_DOCUMENT','subject_kind','OPENING_IMPORT_INTENT','intent_kind','OPENING_IMPORT','target_key','opening_batch',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterOpeningSourceEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',1048576,'max_header',300,'max_rows',10000,'max_cell_chars',4000,
        'cell_kinds',jsonb_build_array('TEXT','KEY','INTEGER','DECIMAL','DATE','DATETIME'),
        'content','UTF-8 JSON object {schema, label, header[{column, kind}], rows[[cell]]}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;

-- NULL when the bytes are a valid r1 opening source document, else the first violated rule (no truncation, no repair)
CREATE FUNCTION ops.opening_source_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; h jsonb; r jsonb; n int;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 1048576 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    -- duplicate members: the top level and the header objects are the only objects an r1 document can hold (rows are arrays of strings)
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['header','label','rows','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('c21.opening-source.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    h := d->'header';
    IF jsonb_typeof(h) IS DISTINCT FROM 'array' OR jsonb_array_length(h) NOT BETWEEN 1 AND 300 THEN RETURN 'header'; END IF;
    IF EXISTS (SELECT FROM json_array_elements(j->'header') e WHERE json_typeof(e) = 'object'
               AND EXISTS (SELECT FROM json_object_keys(e) x GROUP BY x HAVING count(*) > 1)) THEN RETURN 'duplicate_member'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(h) e
               WHERE NOT coalesce(jsonb_typeof(e) = 'object' AND (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(e) x) = ARRAY['column','kind']
                     AND ops._s4_key(e->'column') AND jsonb_typeof(e->'kind') = 'string'
                     AND e->>'kind' IN ('TEXT','KEY','INTEGER','DECIMAL','DATE','DATETIME'), false)) THEN RETURN 'header_entry'; END IF;
    IF (SELECT count(DISTINCT e->>'column') FROM jsonb_array_elements(h) e) <> jsonb_array_length(h) THEN RETURN 'header_column_repeated'; END IF;
    r := d->'rows'; n := jsonb_array_length(h);
    IF jsonb_typeof(r) IS DISTINCT FROM 'array' OR jsonb_array_length(r) NOT BETWEEN 1 AND 10000 THEN RETURN 'rows'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(r) x
               WHERE NOT coalesce(jsonb_typeof(x) = 'array' AND jsonb_array_length(x) = n
                     AND NOT EXISTS (SELECT FROM jsonb_array_elements(x) c WHERE jsonb_typeof(c) <> 'string' OR char_length(c #>> '{}') > 4000), false)) THEN
        RETURN 'row_shape'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. the opening pair in the evidence tables
ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check CHECK (intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT'));
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_opening_target CHECK (intent_kind <> 'OPENING_IMPORT' OR target_key = 'opening_batch');
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
    ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),('RPT_SOURCE_MANIFEST','SERVER_DERIVED'),
    ('IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT')));
-- the opening pair's intent is an OPENING_IMPORT intent (the provenance FK binds tenant, scope, intent and kind)
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS
    (CASE WHEN subject_kind='RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' WHEN subject_kind='OPENING_IMPORT_INTENT' THEN 'OPENING_IMPORT'
          WHEN subject_kind='SERVER_DERIVED' THEN NULL ELSE subject_kind END);
ALTER TABLE ops.artifact_typed_subject ADD COLUMN opening_import_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one
    CHECK (num_nonnulls(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id)=1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' WHEN report_definition_id IS NOT NULL OR simulation_run_id IS NOT NULL THEN 'SERVER_DERIVED'
          WHEN opening_import_intent_id IS NOT NULL THEN 'OPENING_IMPORT_INTENT' ELSE 'RULE_DEFINITION_INTENT' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS
    (coalesce(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id));
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_opening FOREIGN KEY (tenant_id,opening_import_intent_id)
    REFERENCES ops.evidence_intent(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_opening ON ops.artifact_typed_subject(tenant_id, opening_import_intent_id) WHERE opening_import_intent_id IS NOT NULL;

-- ---------------------------------------------------------------- 3. C/301 OpenEvidenceIntent: OPENING_IMPORT, synthetic-only
-- K-3 (B03-RD082-R1, handover HW1 -> B04-S1 -> B03-RD082-R1): 084 body + the OPENING_IMPORT intent kind; every other kind and hold unchanged
CREATE OR REPLACE FUNCTION api.open_evidence_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; ok boolean; h text; w record; prior ops.command_receipt; pi ops.evidence_intent;
        at timestamptz; s bigint; iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural: exactly the seven flat string fields of the 011 source payload
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 7
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','intent_kind','intent_key','target_key','version_key',
                          'target_digest','expires_at') OR jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'intent_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND char_length(q->>'intent_key') BETWEEN 1 AND 160 AND char_length(q->>'target_key') BETWEEN 1 AND 160
          AND char_length(q->>'version_key') BETWEEN 1 AND 160 AND (q->>'target_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex) AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_intent_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    -- 2. holds, before authority and admission (D-05); 105: OPENING_IMPORT alone is admitted (RD-082 opening pair, C3-08 D1)
    IF (q->>'intent_kind') LIKE 'OPENING%' AND (q->>'intent_kind') <> 'OPENING_IMPORT' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    IF (q->>'intent_kind') = 'OPENING_IMPORT' AND (q->>'target_key') <> 'opening_batch' THEN
        RAISE EXCEPTION 'evidence_intent_opening_target_invalid' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref, the four HW1 families and (105) OPENING_IMPORT are consumed only inside a live synthetic
    -- isolation context (053 B-2, 065 HW1, 106 StageOpening r1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD
    -- before authority, like its consumer.
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
       AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent % / % has no admitted consumer outside a live synthetic isolation context (B-2); re-entry: the consumer''s own non-synthetic admission',
            q->>'intent_kind', q->>'target_key' USING ERRCODE='55000'; END IF;
    h := ops.flat_evidence_hash(q);
    -- 3. authority at the intent scope, context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry; an OPENING_IMPORT intent sits at a current ENTITY scope (its
    --    legal entity is the opening batch's entity, 106)
    IF (q->>'intent_kind') = 'OPENING_IMPORT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_opening_scope_not_entity' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':'||(q->>'intent_kind')||':'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind=q->>'intent_kind'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,q->>'intent_kind',q->>'intent_key',q->>'target_key',q->>'version_key',q->>'target_digest',ex,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,q,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. C/299 RegisterEvidenceArtifact: the opening pair, synthetic-only
-- K-3 (B03-RD082-R1, handover HW4 -> B03-RD082-R1): 080 body + the OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT branch on the same 0.24r
-- wire. Request: the eight 011 source-payload fields (flat strings) and content_base64, as the RULE_DEFINITION pair.
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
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
    IF NOT opening AND (it.target_key IN ('APPROVAL','method_version_ref') OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterEvidenceArtifact for target %; %', it.target_key,
            coalesce(pol.typed_definition_admission(it.target_key), 'the 053 chain keeps its own evidence') USING ERRCODE='55000'; END IF;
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

-- ---------------------------------------------------------------- 5. registry (K-1 successor key, K-5) and grants
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterOpeningSourceEvidence','NONMONETARY','register_evidence_artifact','105','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterOpeningSourceEvidence','MANDATORY','{register_evidence_artifact}','105',
     'B03 RD-082 opening pair (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1): C/299 OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT, synthetic-only c21.opening-source.synthetic.r1');

REVOKE ALL ON FUNCTION ops.opening_source_schema(), ops.opening_source_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.opening_source_schema(), ops.opening_source_violation(bytea) TO c10_definer;
