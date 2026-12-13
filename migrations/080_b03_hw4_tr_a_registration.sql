-- B03 held work HW4, migration 068 (PROVISIONAL number and file name: the Lead assigns the final one). K-3 slice HW4. TR-A of
-- MC04-FINAL-B03EXIT-B04-20261211 (CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11, Drive 1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI)
-- under the standing rule CR-OWNER-SYNTHETIC-COMPLETE-20261211: TR-01 (versioned manifest supplement, schemas, limits) and TR-02 (the actual
-- formula_version_ref registration through the native C/301 -> C/299 -> POL review -> C/278 chain).
--
-- 1. MC04-TR-MANIFEST-SYN-20261211-r1 (ruling s3 E-1): the six values the selected source does not give arrive through the 067 plug point
--    pol.tracking_manifest_supplied() with provenance MC04_CORRECTION (a new MC04 technical correction, never recovered original bytes). The
--    17-field provenance of the 066 source manifest, the source formula key and digest and CP0023 G03_39 are unchanged. The supplement has its
--    own id, schema id, digest and ancestry (pol.tracking_manifest_supplement()). runtime_compute_limits are conservative SYNTHETIC engineering
--    defaults under reviewed hard ceilings. supported_profile_pack_versions is an exact allow-list: default [] = refuse; the registration
--    document binds the actual ids of an immutable registered profile and pack (validated against pro.*), never a wildcard or a guessed id.
-- 2. The r1 adapter pol.tracking_coverage_outcome_r1(raw text): ingress (duplicate member names, control characters, limits) and the native
--    wrapper envelope (REFUSED / EVALUATED) around the unchanged 066 pure evaluator; the r1 output adds native_effects 0 to the 066 UNSUPPORTED
--    envelope and nothing else (ruling E-1 output_schema, E-5 choices 1, 8, 9, 10, 12). pol.tracking_output_violation pins the output schema.
-- 3. C/299 RegisterEvidenceArtifact for the RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT pair (ruling s3 E-3): the archived byte-identical
--    pair is not available to this thread, so this is the separately versioned SYNTHETIC-ONLY pair schema mc04.rule-definition-pair.synthetic.r1
--    (NOT the recovered 0.24r original pair). It keeps the former receipt/hash wire (receipt RegisterEvidenceArtifact / 0.24r-evidence-pair-design,
--    the 011 source payload and bind trigger), one artifact per intent, inside a live synthetic isolation context only. The K-1 row
--    RegisterEvidenceArtifact stays HELD (K-1 rows are immutable): authority is minted under the narrowly versioned successor key
--    RegisterRuleDefinitionEvidence (K-1 SUPPORTED, K-5 MANDATORY). Every other pair keeps its exact 058 hold.
-- 4. pol.typed_definition_admission (K-3 HW2 -> HW4): formula_version_ref is admitted; the manifest validator still refuses every document
--    unless the resolved manifest is COMPLETE. formula_ref and the four HW1 families keep their exact 066 holds.
-- R1 (ruling s1, E-4): the POL review is cast by separately authenticated synthetic role-holders and recorded SYNTHETIC_ACCEPTANCE, labelled NOT
-- QUALIFIED / NOT OPERATIONAL; the real qualified reviewer is REAL-ONLY OA-R1. No real data, credential or provider is used.
-- K-3 (slice HW4): replaces pol.tracking_manifest_supplied, pol.tracking_manifest_resolved, pol.tracking_manifest_violation (HW3, 067),
-- pol.typed_definition_admission (HW2, 066), api.register_evidence_artifact (058); creates pol.tracking_manifest_supplement,
-- pol.tracking_compute_limits, pol.json_duplicate_member, pol.tracking_coverage_outcome_r1, pol.tracking_output_violation,
-- pol.tracking_pack_binding_violation, ops.rule_definition_pair_schema. None names a G object (H09).

DO $$ BEGIN
    IF to_regprocedure('pol.tracking_manifest_supplied()') IS NULL OR to_regprocedure('pol.tracking_coverage_outcome(text,jsonb,jsonb,jsonb)') IS NULL
       OR to_regprocedure('api.register_evidence_artifact(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION '068 (HW4) requires 058, 066 and 067' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('pol.tracking_manifest_supplement()') IS NOT NULL OR to_regprocedure('ops.rule_definition_pair_schema()') IS NOT NULL THEN
        RAISE EXCEPTION '068 (HW4) expects no HW4 object before it' USING ERRCODE='55000'; END IF;
    IF pg_catalog.getdatabaseencoding() <> 'UTF8' THEN
        RAISE EXCEPTION '068 (HW4): the ingress relies on a UTF8 server encoding (invalid UTF-8 never reaches text)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. TR-01 manifest supplement MC04-TR-MANIFEST-SYN-20261211-r1
-- The values are the ruling's (s3 E-1) as typed JSON. STABLE (the HW3 volatility lesson). digest = sha256 of the jsonb text of "values"
-- (PostgreSQL jsonb normalization: member order and whitespace irrelevant, duplicate members impossible).
CREATE FUNCTION pol.tracking_manifest_supplement() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT s || jsonb_build_object('digest', encode(sha256(convert_to((s->'values')::text, 'UTF8')), 'hex'))
    FROM (SELECT jsonb_build_object(
        'supplement_id', 'MC04-TR-MANIFEST-SYN-20261211-r1',
        'schema_id', 'mc04.tracking.manifest-supplement.synthetic.r1',
        'provenance', 'MC04_CORRECTION',
        'label', 'SYNTHETIC technical correction (MC04); not recovered original G03 / 07E40R bytes',
        'ruling', jsonb_build_object('record', 'MC04-FINAL-B03EXIT-B04-20261211', 'section', 's3 E-1, E-5',
            'document', 'CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11', 'drive_id', '1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI'),
        'ancestry', jsonb_build_object('source_manifest', 'pol.tracking_model_source() /manifest (066, 17 fields; provenance preserved)',
            'formula_version', 'RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023',
            'formula_digest', '57a60c904e29b28b6443a85f6bda2f8986a5131872c5bda17f37357678814c02',
            'fixtures_digest', '69917c825dba136ebc3fd09765f9057a8e4d27c05403a0d9a71546860c05a1bb'),
        'values', $v${"model_input_schema":{"$id":"mc04.tracking.model-input.synthetic.r1","type":"object","additionalProperties":false,"required":["dimension","base","trial","cases"],"properties":{"dimension":{"type":"string","pattern":"^[A-Za-z0-9_.:/-]{1,160}$","x-binding":"the selected registered dimension"},"base":{"type":"object","additionalProperties":false,"required":["dimension","mode"],"properties":{"dimension":{"type":"string","x-equal":"/dimension"},"mode":{"enum":["REQUIRED","OPTIONAL","UNTRACKED"]}}},"trial":{"type":"object","additionalProperties":false,"required":["dimension","mode"],"properties":{"dimension":{"type":"string","x-equal":"/dimension"},"mode":{"enum":["REQUIRED","OPTIONAL","UNTRACKED"]}}},"cases":{"type":"array","maxItems":1000,"items":{"type":"object","additionalProperties":false,"required":["case_id","dimension","mandatory","complete_evidence"],"properties":{"case_id":{"type":"string","minLength":1,"maxLength":160,"x-no-control-characters":true},"dimension":{"type":"string","x-equal":"/dimension"},"mandatory":{"type":["boolean","null"]},"complete_evidence":{"type":["boolean","null"]}}}}},"x-rules":["null means unknown; a missing key is not null","duplicate JSON object member names are rejected at ingress","invalid UTF-8 and control characters in identifiers are rejected","no caller assertion of coverage","validation order: ingress malformed/limits, shape/key/types, rule enum/selected dimension, case dimension/types, duplicates, compute"]},"output_schema":{"$id":"mc04.tracking.output.synthetic.r1","type":"object","additionalProperties":false,"required":["formula_version","state","reason_code","results","native_effects"],"properties":{"formula_version":{"const":"RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023"},"state":{"enum":["AVAILABLE","PARTIAL","UNSUPPORTED"]},"reason_code":{"enum":[null,"INVALID_INPUT","INVALID_RULE","DIMENSION_OUTSIDE_SELECTED","UNSUPPORTED_TYPE","CONFLICTING_DUPLICATE_CASE","EMPTY_CASE_SET","NO_DETERMINATE_PAIR"]},"results":{"oneOf":[{"type":"null"},{"type":"object","additionalProperties":false,"required":["counts","comparable","changed","unknown","changed_share","case_metadata"],"properties":{"counts":{"type":"object","additionalProperties":false,"required":["POSITIVE","NEGATIVE","UNKNOWN"],"x-row":{"type":"object","additionalProperties":false,"required":["POSITIVE","NEGATIVE","UNKNOWN"],"x-cell":{"type":"integer","minimum":0}}},"comparable":{"type":"integer","minimum":0},"changed":{"type":"integer","minimum":0},"unknown":{"type":"integer","minimum":0},"changed_share":{"oneOf":[{"type":"null"},{"type":"object","additionalProperties":false,"required":["numerator","denominator"],"properties":{"numerator":{"type":"integer","minimum":0},"denominator":{"type":"integer","minimum":1}}}]},"case_metadata":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["case_id","base","base_detail","trial","trial_detail"],"properties":{"case_id":{"type":"string"},"base":{"enum":["POSITIVE","NEGATIVE","UNKNOWN"]},"trial":{"enum":["POSITIVE","NEGATIVE","UNKNOWN"]},"base_detail":{"enum":["REQUIRED_EVIDENCE_COMPLETE","REQUIRED_EVIDENCE_MISSING","MANDATORY_MODE_INELIGIBLE","OPTIONAL_MODE_ELIGIBLE","UNKNOWN"]},"trial_detail":{"enum":["REQUIRED_EVIDENCE_COMPLETE","REQUIRED_EVIDENCE_MISSING","MANDATORY_MODE_INELIGIBLE","OPTIONAL_MODE_ELIGIBLE","UNKNOWN"]}}}}}}]},"native_effects":{"const":0}},"x-rules":["comparable = sum of the 4 determinate cells","changed = off-diagonal determinate sum","unknown = total - comparable","changed_share exact unreduced pair, null when comparable = 0","total = distinct case_id","UNSUPPORTED: results null","the 066 evaluator is the source; the r1 adapter pol.tracking_coverage_outcome_r1 adds native_effects 0 to its UNSUPPORTED envelope, nothing else","LIMIT_EXCEEDED, DENIED, STALE, UNAVAILABLE are native wrapper reasons in a separate envelope"]},"readiness_rules":{"scope":"BUSINESS_OR_SITE","exact_native_version":true,"current_authority_epoch":true,"source_watermark_pinned":true,"mandatory_policy_source_required":true,"optional_inheritance":false,"if_inheritance_enabled":"SITE_THEN_BUSINESS","equal_rank":"CONFLICT","missing_mandatory_source":"TRACKING_MANDATORY_SOURCE_ABSENT","preview_eligible":"COMPLETE_ONLY","partial_or_unknown":"ADVISORY_NO_EFFECT","native_effects":0},"supported_profile_pack_versions":{"kind":"EXACT_ALLOW_LIST","item":["profile_version_id","pack_version_id"],"default":[],"rule":"default [] = no qualified pair, refuse; the registration binds the actual returned ids of an immutable registered SYNTHETIC profile and pack; no wildcard, latest fallback or fake id; a change is a new registered version"},"constraint_spec":{"input_schema":"mc04.tracking.model-input.synthetic.r1","output_schema":"mc04.tracking.output.synthetic.r1","exact_enums":true,"null_only_for_unknown_boolean":true,"binding":["tenant","business","site","epoch","version","interval"],"no_callback_or_operator_injection":true,"no_coercion":true,"no_nonfinite_or_float_rounding":true,"no_mutation_or_effect":true,"reject_ambiguous_or_unsupported_pair":true,"prospective_only":true,"no_mandatory_policy_downgrade":true,"no_expiry_inference":true},"runtime_compute_limits":{"max_cases":1000,"max_input_utf8_bytes":1048576,"max_case_id_chars":160,"max_dimension_chars":160,"max_response_utf8_bytes":1048576,"statement_timeout_ms":2000,"hard_ceilings":{"max_cases":10000,"max_input_utf8_bytes":4194304,"max_response_utf8_bytes":4194304,"statement_timeout_ms":5000},"on_limit":"LIMIT_EXCEEDED, no result, no write, no silent truncation","provenance":"conservative SYNTHETIC engineering defaults (MC04), not source facts"}}$v$::jsonb) AS s) x
$$;

-- the 067 plug point, now carrying the supplement (K-3 HW3 -> HW4)
CREATE OR REPLACE FUNCTION pol.tracking_manifest_supplied() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_object_agg(e.key, jsonb_build_object('value', e.value, 'provenance', 'MC04_CORRECTION', 'source', s->>'supplement_id'))
    FROM (SELECT pol.tracking_manifest_supplement() AS s) x, jsonb_each(x.s->'values') e
$$;

-- the 067 resolver (K-3 HW3 -> HW4) with one change: MC04_CORRECTION is accepted beside MC04_SUPPLIED (an MC04 technical correction may
-- also correct a SOURCE_DERIVED reading; a SYNTHETIC_SETTING still may not)
CREATE OR REPLACE FUNCTION pol.tracking_manifest_resolved() RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE src jsonb := pol.tracking_model_source(); sup jsonb := pol.tracking_manifest_supplied(); m jsonb; s jsonb; f text;
        fields jsonb := '{}'::jsonb; missing jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; names text[] := '{}'; syn boolean := false;
BEGIN
    IF sup IS NULL OR jsonb_typeof(sup) <> 'object' THEN sup := '{}'::jsonb; conflicts := conflicts || to_jsonb('supplied_not_object'::text); END IF;
    FOR m IN SELECT e FROM jsonb_array_elements(src->'manifest') WITH ORDINALITY x(e, i) ORDER BY i LOOP
        f := m->>'field'; names := names || f; s := sup->f;
        IF s IS NOT NULL AND (jsonb_typeof(s) <> 'object'
              OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(s) k) IS DISTINCT FROM ARRAY['provenance','source','value']
              OR jsonb_typeof(s->'provenance') IS DISTINCT FROM 'string' OR (s->>'provenance') NOT IN ('MC04_SUPPLIED','MC04_CORRECTION','SYNTHETIC_SETTING')
              OR jsonb_typeof(s->'source') IS DISTINCT FROM 'string' OR char_length(s->>'source') NOT BETWEEN 1 AND 400
              OR jsonb_typeof(s->'value') = 'null') THEN
            conflicts := conflicts || to_jsonb('supplied_shape:'||f); s := NULL;
        END IF;
        IF m->>'disposition' = 'SOURCE_DEFINED' THEN
            -- a source-defined value is never replaced; restating it identically is allowed
            IF s IS NOT NULL AND s->'value' IS DISTINCT FROM m->'value' THEN conflicts := conflicts || to_jsonb('source_value_replaced:'||f); END IF;
            fields := fields || jsonb_build_object(f, jsonb_build_object('disposition',m->>'disposition','value',m->'value','provenance','SOURCE','source',m->'source'));
        ELSIF m->>'disposition' = 'SOURCE_DERIVED' THEN
            -- a reading of the source: MC04 may correct it, a synthetic setting may not
            IF s IS NOT NULL AND s->>'provenance' NOT IN ('MC04_SUPPLIED','MC04_CORRECTION') AND s->'value' IS DISTINCT FROM m->'value' THEN
                conflicts := conflicts || to_jsonb('source_value_replaced:'||f); END IF;
            fields := fields || jsonb_build_object(f, CASE WHEN s IS NOT NULL AND s->>'provenance' IN ('MC04_SUPPLIED','MC04_CORRECTION')
                THEN jsonb_build_object('disposition',m->>'disposition','value',s->'value','provenance',s->>'provenance','source',s->'source')
                ELSE jsonb_build_object('disposition',m->>'disposition','value',m->'value','provenance','SOURCE','source',m->'source') END);
        ELSIF m->>'disposition' = 'CHAIN_BOUND' THEN
            IF s IS NOT NULL THEN conflicts := conflicts || to_jsonb('chain_bound_supplied:'||f); END IF;
            fields := fields || jsonb_build_object(f, jsonb_build_object('disposition','CHAIN_BOUND','value',NULL,'provenance','CHAIN_BOUND','source',m->'source'));
        ELSE   -- NOT_IN_SOURCE, SOURCE_PROSE_ONLY, SOURCE_NOT_PINNED: only the plug point gives a value
            IF s IS NULL THEN
                missing := missing || to_jsonb(f);
                fields := fields || jsonb_build_object(f, jsonb_build_object('disposition',m->>'disposition','value',NULL,'provenance',NULL,'source',NULL));
            ELSE
                syn := syn OR s->>'provenance' = 'SYNTHETIC_SETTING';
                fields := fields || jsonb_build_object(f, jsonb_build_object('disposition',m->>'disposition','value',s->'value','provenance',s->>'provenance','source',s->'source'));
            END IF;
        END IF;
    END LOOP;
    conflicts := conflicts || coalesce((SELECT jsonb_agg('unknown_field:'||k ORDER BY k COLLATE "C") FROM jsonb_object_keys(sup) k WHERE NOT (k = ANY (names))), '[]'::jsonb);
    RETURN jsonb_build_object('formula_version', src->>'formula_version', 'family_key', src->>'family_key',
        'state', CASE WHEN jsonb_array_length(conflicts) > 0 THEN 'CONFLICT' WHEN jsonb_array_length(missing) > 0 THEN 'INCOMPLETE' ELSE 'COMPLETE' END,
        'synthetic', syn, 'missing', missing, 'conflicts', conflicts, 'order', to_jsonb(names), 'fields', fields);
END $$;

-- the reviewed hard ceilings bound the configured limits; above a ceiling nothing is evaluated (fail closed)
CREATE FUNCTION pol.tracking_compute_limits() RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE l jsonb := pol.tracking_manifest_resolved()->'fields'->'runtime_compute_limits'->'value'; k text;
BEGIN
    IF l IS NULL OR jsonb_typeof(l) <> 'object' THEN RAISE EXCEPTION 'HELD: TRACKING_LIMITS_ABSENT: runtime_compute_limits unresolved' USING ERRCODE='55000'; END IF;
    FOREACH k IN ARRAY ARRAY['max_cases','max_input_utf8_bytes','max_response_utf8_bytes','statement_timeout_ms'] LOOP
        IF jsonb_typeof(l->k) <> 'number' OR (l->>k)::numeric <> trunc((l->>k)::numeric) OR (l->>k)::numeric < 1
           OR (l->>k)::numeric > (l->'hard_ceilings'->>k)::numeric THEN
            RAISE EXCEPTION 'HELD: TRACKING_LIMITS_ABOVE_CEILING: %', k USING ERRCODE='55000'; END IF;
    END LOOP;
    IF (l->>'max_case_id_chars')::int > 160 OR (l->>'max_dimension_chars')::int > 160 THEN
        RAISE EXCEPTION 'HELD: TRACKING_LIMITS_ABOVE_CEILING: identifier length' USING ERRCODE='55000'; END IF;
    RETURN l;
END $$;

-- TR-02 document validator (K-3 HW3 -> HW4): as 067, except supported_profile_pack_versions, which is the binding of actual registered ids
-- (pol.tracking_pack_binding_violation) and not a constant.
CREATE OR REPLACE FUNCTION pol.tracking_manifest_violation(d jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb := pol.tracking_manifest_resolved(); want text[]; f text; v text;
BEGIN
    IF r->>'state' = 'CONFLICT' THEN RETURN 'manifest_conflict:'||(r->'conflicts'->>0); END IF;
    IF r->>'state' <> 'COMPLETE' THEN RETURN 'manifest_incomplete:'||(r->'missing'->>0); END IF;
    IF d IS NULL OR jsonb_typeof(d) <> 'object' THEN RETURN 'type:'; END IF;
    want := ARRAY['scope_id'] || (SELECT array_agg(x ORDER BY i) FROM jsonb_array_elements_text(r->'order') WITH ORDINALITY y(x, i)
                                  WHERE r->'fields'->x->>'provenance' IS DISTINCT FROM 'CHAIN_BOUND');
    SELECT min(k COLLATE "C") INTO f FROM jsonb_object_keys(d) k WHERE NOT (k = ANY (want));
    IF f IS NOT NULL THEN RETURN 'unknown_property:'||f; END IF;
    FOREACH f IN ARRAY want LOOP IF NOT d ? f THEN RETURN 'required:'||f; END IF; END LOOP;
    IF jsonb_typeof(d->'scope_id') <> 'string' OR (d->>'scope_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN 'format:scope_id'; END IF;
    FOREACH f IN ARRAY want[2:] LOOP
        IF f = 'supported_profile_pack_versions' THEN
            v := pol.tracking_pack_binding_violation((d->>'scope_id')::uuid, d->f);
            IF v IS NOT NULL THEN RETURN v||':'||f; END IF;
        ELSIF d->f IS DISTINCT FROM r->'fields'->f->'value' THEN RETURN 'const:'||f; END IF;
    END LOOP;
    RETURN NULL;
END $$;

-- the exact allow-list: a non-empty array (at most 64) of exactly {profile_version_id, pack_version_id}, lower-case uuids, strictly ascending
-- and unique; each profile version READY or PUBLISHED, each pack version PUBLISHED in the tenant of the scope, each pair an ACTIVE COMPATIBLE
-- rule. [] (the default) is refused: no qualified pair.
CREATE FUNCTION pol.tracking_pack_binding_violation(p_scope uuid, b jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE u constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; e jsonb; prev text := ''; cur text; t uuid;
BEGIN
    IF b IS NULL OR jsonb_typeof(b) <> 'array' THEN RETURN 'binding_type'; END IF;
    IF jsonb_array_length(b) = 0 THEN RETURN 'binding_empty'; END IF;
    IF jsonb_array_length(b) > 64 THEN RETURN 'binding_too_long'; END IF;
    SELECT s.tenant_id INTO t FROM iam.scope_registry s WHERE s.id = p_scope;
    IF t IS NULL THEN RETURN 'binding_scope_unknown'; END IF;
    FOR e IN SELECT x FROM jsonb_array_elements(b) x LOOP
        IF jsonb_typeof(e) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(e) k) IS DISTINCT FROM ARRAY['pack_version_id','profile_version_id']
           OR jsonb_typeof(e->'profile_version_id') <> 'string' OR jsonb_typeof(e->'pack_version_id') <> 'string'
           OR (e->>'profile_version_id') COLLATE "C" !~ u OR (e->>'pack_version_id') COLLATE "C" !~ u THEN RETURN 'binding_item'; END IF;
        cur := (e->>'profile_version_id')||'/'||(e->>'pack_version_id');
        IF cur COLLATE "C" <= prev COLLATE "C" THEN RETURN 'binding_order'; END IF;
        prev := cur;
        IF NOT EXISTS (SELECT FROM pro.profile_version p WHERE p.id = (e->>'profile_version_id')::uuid AND p.state IN ('READY','PUBLISHED'))
           OR NOT EXISTS (SELECT FROM pro.pack_version k WHERE (k.tenant_id, k.id) = (t, (e->>'pack_version_id')::uuid) AND k.state = 'PUBLISHED')
           OR NOT EXISTS (SELECT FROM pro.compatibility_rule c WHERE c.tenant_id = t AND c.profile_version_id = (e->>'profile_version_id')::uuid
                            AND c.pack_version_id = (e->>'pack_version_id')::uuid AND c.rule_kind = 'COMPATIBLE' AND c.state = 'ACTIVE') THEN
            RETURN 'binding_unqualified'; END IF;
    END LOOP;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. TR-01 ingress, r1 adapter, output schema (ruling E-1, E-5)
-- the first duplicated object member name anywhere in a json value (json keeps duplicates; jsonb would silently collapse them)
CREATE FUNCTION pol.json_duplicate_member(j json) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text; v json; r text;
BEGIN
    IF json_typeof(j) = 'object' THEN
        SELECT x INTO k FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1 ORDER BY x COLLATE "C" LIMIT 1;
        IF k IS NOT NULL THEN RETURN k; END IF;
        FOR v IN SELECT e.value FROM json_each(j) e LOOP r := pol.json_duplicate_member(v); IF r IS NOT NULL THEN RETURN r; END IF; END LOOP;
    ELSIF json_typeof(j) = 'array' THEN
        FOR v IN SELECT e FROM json_array_elements(j) e LOOP r := pol.json_duplicate_member(v); IF r IS NOT NULL THEN RETURN r; END IF; END LOOP;
    END IF;
    RETURN NULL;
END $$;

-- The native wrapper envelope (separate from the pure evaluator envelope, ruling E-1 / E-5 choice 12):
--   {wrapper, outcome REFUSED, reason_code INVALID_INPUT | LIMIT_EXCEEDED, result null, native_effects 0}  or
--   {wrapper, outcome EVALUATED, reason_code null, result <r1 output>, native_effects 0}.
-- Order (choice 9): ingress malformed / duplicate members / control characters / limits, then the 066 evaluator unchanged (shape, rule enum,
-- selected dimension, case dimension and types, duplicates, compute), then the response cap and the time cap. No write, no truncation.
CREATE FUNCTION pol.tracking_coverage_outcome_r1(p_raw text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE w constant text := 'mc04.tracking.native-wrapper.synthetic.r1'; l jsonb := pol.tracking_compute_limits(); t0 timestamptz := clock_timestamp();
        j json; d jsonb; o jsonb;
BEGIN
    IF p_raw IS NULL THEN RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','INVALID_INPUT','result',NULL,'native_effects',0); END IF;
    IF octet_length(p_raw) > (l->>'max_input_utf8_bytes')::int THEN
        RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','LIMIT_EXCEEDED','result',NULL,'native_effects',0); END IF;
    BEGIN j := p_raw::json; EXCEPTION WHEN OTHERS THEN
        RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','INVALID_INPUT','result',NULL,'native_effects',0); END;
    IF pol.json_duplicate_member(j) IS NOT NULL OR p_raw ~ '\\u00[01][0-9a-fA-F]|\\u007[fF]' OR p_raw ~ '[\x01-\x1f\x7f]' THEN
        -- JSON escapes of control characters and raw control characters outside the JSON whitespace are both refused at ingress
        IF pol.json_duplicate_member(j) IS NOT NULL OR p_raw ~ '\\u00[01][0-9a-fA-F]|\\u007[fF]' OR regexp_replace(p_raw, '[\t\n\r]', '', 'g') ~ '[\x01-\x1f\x7f]' THEN
            RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','INVALID_INPUT','result',NULL,'native_effects',0); END IF;
    END IF;
    d := j::jsonb;
    IF jsonb_typeof(d) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(d) k) IS DISTINCT FROM ARRAY['base','cases','dimension','trial'] THEN
        RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','INVALID_INPUT','result',NULL,'native_effects',0); END IF;
    IF jsonb_typeof(d->'cases') = 'array' AND jsonb_array_length(d->'cases') > (l->>'max_cases')::int THEN
        RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','LIMIT_EXCEEDED','result',NULL,'native_effects',0); END IF;
    o := pol.tracking_coverage_outcome(CASE WHEN jsonb_typeof(d->'dimension') = 'string' THEN d->>'dimension' END, d->'base', d->'trial', d->'cases');
    IF NOT o ? 'native_effects' THEN o := o || jsonb_build_object('native_effects', 0); END IF;   -- the only r1 adaptation of the 066 envelope
    IF octet_length(o::text) > (l->>'max_response_utf8_bytes')::int
       OR extract(epoch FROM clock_timestamp() - t0) * 1000 > (l->>'statement_timeout_ms')::numeric THEN
        RETURN jsonb_build_object('wrapper',w,'outcome','REFUSED','reason_code','LIMIT_EXCEEDED','result',NULL,'native_effects',0); END IF;
    RETURN jsonb_build_object('wrapper',w,'outcome','EVALUATED','reason_code',NULL,'result',o,'native_effects',0);
END $$;

-- the r1 output_schema as code (ruling E-1 output_schema correction): returns the first violation or NULL
CREATE FUNCTION pol.tracking_output_violation(o jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb; oc constant text[] := ARRAY['POSITIVE','NEGATIVE','UNKNOWN'];
        dets constant text[] := ARRAY['REQUIRED_EVIDENCE_COMPLETE','REQUIRED_EVIDENCE_MISSING','MANDATORY_MODE_INELIGIBLE','OPTIONAL_MODE_ELIGIBLE','UNKNOWN'];
        a text; b text; n int; tot int := 0; cmp int := 0; chg int := 0; m jsonb; prev text := NULL;
BEGIN
    IF jsonb_typeof(o) IS DISTINCT FROM 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(o) k)
       IS DISTINCT FROM ARRAY['formula_version','native_effects','reason_code','results','state'] THEN RETURN 'keys'; END IF;
    IF o->'formula_version' <> to_jsonb('RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023'::text) THEN RETURN 'formula_version'; END IF;
    IF o->'native_effects' <> '0'::jsonb THEN RETURN 'native_effects'; END IF;
    IF NOT (o->>'state') = ANY (ARRAY['AVAILABLE','PARTIAL','UNSUPPORTED']) THEN RETURN 'state'; END IF;
    IF jsonb_typeof(o->'reason_code') <> 'null' AND NOT (o->>'reason_code') = ANY (ARRAY['INVALID_INPUT','INVALID_RULE','DIMENSION_OUTSIDE_SELECTED',
       'UNSUPPORTED_TYPE','CONFLICTING_DUPLICATE_CASE','EMPTY_CASE_SET','NO_DETERMINATE_PAIR']) THEN RETURN 'reason_code'; END IF;
    r := o->'results';
    IF o->>'state' = 'UNSUPPORTED' THEN RETURN CASE WHEN jsonb_typeof(r) = 'null' THEN NULL ELSE 'results_not_null' END; END IF;
    IF jsonb_typeof(r) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(r) k)
       IS DISTINCT FROM ARRAY['case_metadata','changed','changed_share','comparable','counts','unknown'] THEN RETURN 'results_keys'; END IF;
    IF jsonb_typeof(r->'counts') <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(r->'counts') k) IS DISTINCT FROM ARRAY['NEGATIVE','POSITIVE','UNKNOWN'] THEN RETURN 'counts'; END IF;
    FOREACH a IN ARRAY oc LOOP
        IF jsonb_typeof(r->'counts'->a) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(r->'counts'->a) k) IS DISTINCT FROM ARRAY['NEGATIVE','POSITIVE','UNKNOWN'] THEN RETURN 'counts_row'; END IF;
        FOREACH b IN ARRAY oc LOOP
            IF jsonb_typeof(r->'counts'->a->b) <> 'number' OR (r->'counts'->a->>b)::numeric < 0 OR (r->'counts'->a->>b)::numeric <> trunc((r->'counts'->a->>b)::numeric) THEN RETURN 'counts_cell'; END IF;
            n := (r->'counts'->a->>b)::int; tot := tot + n;
            IF a <> 'UNKNOWN' AND b <> 'UNKNOWN' THEN cmp := cmp + n; IF a <> b THEN chg := chg + n; END IF; END IF;
        END LOOP;
    END LOOP;
    IF r->'comparable' <> to_jsonb(cmp) THEN RETURN 'comparable'; END IF;
    IF r->'changed' <> to_jsonb(chg) THEN RETURN 'changed'; END IF;
    IF r->'unknown' <> to_jsonb(tot - cmp) THEN RETURN 'unknown'; END IF;
    IF cmp = 0 AND jsonb_typeof(r->'changed_share') <> 'null' THEN RETURN 'changed_share'; END IF;
    IF cmp > 0 AND r->'changed_share' IS DISTINCT FROM jsonb_build_object('numerator', chg, 'denominator', cmp) THEN RETURN 'changed_share'; END IF;
    IF jsonb_typeof(r->'case_metadata') <> 'array' OR jsonb_array_length(r->'case_metadata') <> tot THEN RETURN 'case_metadata'; END IF;
    FOR m IN SELECT x FROM jsonb_array_elements(r->'case_metadata') x LOOP
        IF jsonb_typeof(m) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(m) k) IS DISTINCT FROM ARRAY['base','base_detail','case_id','trial','trial_detail']
           OR jsonb_typeof(m->'case_id') <> 'string' OR NOT (m->>'base') = ANY (oc) OR NOT (m->>'trial') = ANY (oc)
           OR NOT (m->>'base_detail') = ANY (dets) OR NOT (m->>'trial_detail') = ANY (dets) THEN RETURN 'case_metadata_item'; END IF;
        IF prev IS NOT NULL AND (m->>'case_id') COLLATE "C" <= prev COLLATE "C" THEN RETURN 'case_metadata_order'; END IF;
        prev := m->>'case_id';
    END LOOP;
    IF o->>'state' = 'AVAILABLE' AND NOT (tot - cmp = 0 AND cmp > 0) THEN RETURN 'state_rule'; END IF;
    IF o->>'state' = 'PARTIAL' AND (tot - cmp = 0 AND cmp > 0) THEN RETURN 'state_rule'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 3. TR-02 admission (K-3 HW2 -> HW4)
CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family
        -- HW4 (TR-02, MC04 final ruling s3 E-1): admitted; pol.tracking_manifest_violation still refuses every document unless the
        -- resolved manifest (066 pins + MC04-TR-MANIFEST-SYN-20261211-r1) is COMPLETE and the pack binding is qualified
        WHEN 'formula_version_ref' THEN NULL
        WHEN 'formula_ref' THEN 'FORMULA_REF_SCHEMA_ABSENT: the Master report.metric record (CP0025 configuration/02 /records/37) has parameter_schema null; '
            || 'formula_ref is the RPT metric family, not the tracking formula_version_ref (combined ruling s5.3); re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: the exact selected AP06-D2 '
            || 'schema, its deterministic handler and a proven RPT metric consumer and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'TRADE_SCAN_SCHEME' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: schema 0.1-cp0024-r2-design-trade_scan_scheme pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'the first selected C81/C84/C169 branch that actually uses it, with issuer/version/digest/collision and unknown denial proof, before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'TRADE_MEASUREMENT_METHOD' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: schema 0.1-cp0024-r2-design-trade_measurement_method pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'the first selected C81/C84/C169 measured branch that actually uses it, with dimension/precision/unknown denial proof, before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'UNIT_AND_ALIASES' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: CP0021 UNIT_PUBLISH oneOf/0 pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'C032, the first measured unit consumer (B04 first measured use) with its native publisher, before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        WHEN 'UNIT_ROLE_AND_PACKAGE' THEN 'TYPED_FAMILY_CONSUMER_NOT_PROVEN: CP0021 UNIT_PUBLISH oneOf/1 pinned and validated; re-entry MC04 19:53 Q-2 ACCEPT-MODIFIED, bounded by the combined ruling s5.2: '
            || 'C032, the pack/variant measured consumer (CP0021 UNIT_PACK / CP0023 CommitVariantPreviewSet), before that consumer, and the C/299 RULE_DEFINITION evidence pair successor (MC04 Q-E1 / combined ruling s5.3; C/299 stays K-1 HELD until then), then one forward migration admits this family alone (K-3 HW1 handover of pol.typed_definition_admission)'
        ELSE 'UNKNOWN_TYPED_FAMILY: no B03 re-entry; only APPROVAL, method_version_ref and the six typed families formula_ref, formula_version_ref, TRADE_SCAN_SCHEME, '
            || 'TRADE_MEASUREMENT_METHOD, UNIT_AND_ALIASES and UNIT_ROLE_AND_PACKAGE are known here' END
$$;

-- ---------------------------------------------------------------- 4. C/299 RULE_DEFINITION pair, synthetic-only versioned successor (E-3)
CREATE FUNCTION ops.rule_definition_pair_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','mc04.rule-definition-pair.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY versioned pair schema (MC04-FINAL-B03EXIT-B04-20261211 s3 E-3); NOT the recovered 0.24r original pair',
        'kind','RULE_DEFINITION_DOCUMENT','subject_kind','RULE_DEFINITION_INTENT','wire','0.24r-evidence-pair-design',
        'authority_action','RegisterRuleDefinitionEvidence','media_types',jsonb_build_array('application/json'),'max_bytes',1048576,
        'content','UTF-8 JSON object; sha256(bytes) = expected_content_hash = intent target_digest','one_artifact_per_intent',true,
        'synthetic_context_required',true)
$$;

GRANT INSERT ON ops.evidence_artifact, ops.artifact_provenance, ops.artifact_typed_subject TO c10_definer;
CREATE POLICY c10_definer_insert ON ops.evidence_artifact FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON ops.artifact_provenance FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON ops.artifact_typed_subject FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

-- 058 body + the RULE_DEFINITION native branch. Request: the eight 011 source-payload fields (flat strings) and content_base64 for this pair.
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb := ops.rule_definition_pair_schema();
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
    IF (q->>'kind', q->>'subject_kind') IS DISTINCT FROM ('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT') THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    -- HW4: the RULE_DEFINITION pair, mc04.rule-definition-pair.synthetic.r1. 1. structure: exactly the eight flat strings and content_base64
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
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT (mc04.rule-definition-pair.synthetic.r1) is synthetic-only; real evidence bytes are OA-R5'
            USING ERRCODE='55000'; END IF;
    -- 3. content: size, media, digest (no caller-generated review or evidence id)
    IF octet_length(b) NOT BETWEEN 1 AND (ps->>'max_bytes')::int THEN RAISE EXCEPTION 'evidence_artifact_size_invalid' USING ERRCODE='23514'; END IF;
    IF encode(sha256(b), 'hex') <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_artifact_content_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN ok := jsonb_typeof(convert_from(b, 'UTF8')::jsonb) = 'object'; EXCEPTION WHEN OTHERS THEN ok := false; END;
    IF NOT ok THEN RAISE EXCEPTION 'evidence_artifact_media_invalid' USING ERRCODE='23514'; END IF;
    -- 4. authority at the scope (successor key; the K-1 RegisterEvidenceArtifact row stays HELD), context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RegisterRuleDefinitionEvidence');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterRuleDefinitionEvidence');
    src := jsonb_build_object('scope_id',sc,'kind','RULE_DEFINITION_DOCUMENT','subject_kind','RULE_DEFINITION_INTENT','subject_id',q->>'subject_id',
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
    -- 6. the intent: same tenant and scope, RULE_DEFINITION, live, digest bound, family admitted, not yet consumed (one artifact per intent)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.consume:'||p_tenant::text||':'||(q->>'subject_id'), 0));
    SELECT * INTO it FROM ops.evidence_intent i WHERE (i.tenant_id,i.id,i.scope_id)=(p_tenant,(q->>'subject_id')::uuid,sc) AND i.intent_kind='RULE_DEFINITION';
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_intent_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF it.expires_at <= at THEN RAISE EXCEPTION 'evidence_intent_expired' USING ERRCODE='23514'; END IF;
    IF it.target_digest <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_intent_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF it.target_key IN ('APPROVAL','method_version_ref') OR pol.typed_definition_admission(it.target_key) IS NOT NULL THEN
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
      VALUES (prov,p_tenant,aid,sc,rcp,'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',it.id,q->>'expected_content_hash','QUARANTINED',src);
    INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. registry (K-1 successor key, K-5) and grants
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterRuleDefinitionEvidence','NONMONETARY','register_evidence_artifact','068','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterRuleDefinitionEvidence','MANDATORY','{register_evidence_artifact}','068',
     'B03 HW4 (TR-A): C/299 RULE_DEFINITION pair, synthetic-only successor mc04.rule-definition-pair.synthetic.r1 (MC04 final ruling s3 E-3)');

REVOKE ALL ON FUNCTION pol.tracking_manifest_supplement(), pol.tracking_compute_limits(), pol.json_duplicate_member(json),
    pol.tracking_coverage_outcome_r1(text), pol.tracking_output_violation(jsonb), pol.tracking_pack_binding_violation(uuid,jsonb),
    ops.rule_definition_pair_schema() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.tracking_manifest_supplement(), pol.tracking_compute_limits(), pol.json_duplicate_member(json),
    pol.tracking_coverage_outcome_r1(text), pol.tracking_output_violation(jsonb), pol.tracking_pack_binding_violation(uuid,jsonb),
    ops.rule_definition_pair_schema() TO c10_definer;
