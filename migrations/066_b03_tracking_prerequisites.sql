-- B03 held work HW2, migration 066 (final number; K-3 slice HW2), integrated by the Lead (CLAUDE-B02-LEAD-01) on claude/b03-hw2-066 from the
-- b03/held-work HW2 handoff (e494251). NOT admitted. Item 2 of the Owner instruction 2026-12-11: TR-01..TR-08 of the EnableTracking re-entry.
-- Sources: MC04 tracking ruling 2026-12-08 10:14 (Drive 1rXInFhC9ohs5ET6yeDNuGQ9dK2WuXhzJiLzUVluhKco) s7 / 7.2 TR-01..TR-08; MC04 combined
-- ruling MC04-COMBINED-B03EXIT-B04-20261211 (Drive 1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY) s5.1 / 5.3 / 5.4; re-entry record
-- B03-PRE-B04-E2-TR (governance/B03-PRE-B04-E2-TR.json; FND-B02-23 / C029 / AP03).
-- Exact source (verified by the HW2 builder from the unpacked archives, not re-verified by the Lead: the archives are not in this lane; R02 a5fc3760..., CP0025 c9539f0b...):
--   selected formula  cp0025/master/integration/BLC02F/CP0023/g03/CP0023_G03_39_EnableTracking.json (sha256 0fcdb612...) /selected_native_formula
--                     RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023, record sha256 57a60c90... (sorted keys, compact, UTF-8)
--   model contract    cp0025/master/experience/07E40R/03_SIM_MODEL_AND_CONTEXT_CONTRACTS.json (sha256 89f0fd32...): family formula_version_ref,
--                     17 model_manifest_fields, publication_status HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW, /models/10 RULE_PROFILE_IMPACT
--   binding           master/effective/work/detached/no_loss/evidence/G03_VERSIONED_READ_ONLY_BINDINGS.json (sha256 4c67b2c0...) /original_contexts/39
--   native command    master/current/02_COMMAND_DESIGN_CANDIDATE.json (sha256 e2870d32...) /commands/8 EnableTracking, record sha256 57b456fc...
--
-- What HW2 builds (no write path, no effect, no grant):
--   * TR-01 pol.tracking_model_source(): the immutable pins, the selected formula record itself (its canonical sha256 is the source record
--     hash), the source fixtures, and the disposition of each of the 17 manifest fields: SOURCE_DEFINED (value from the selected source),
--     SOURCE_DERIVED (a reading of the source, not its bytes), SOURCE_NOT_PINNED (named by the source, bytes not pinned here), SOURCE_PROSE_ONLY,
--     CHAIN_BOUND (bound by the C/301 -> C/299 -> POL -> C/278 chain), NOT_IN_SOURCE (no value anywhere in the selected source). A source
--     without member_sha256 says pin_status NOT_PINNED (review round 1 S3/S4).
--   * TR-01 / TR-05 pol.tracking_coverage_outcome(): the pure finite evaluator of exactly the selected formula (case evaluator, ordered 3x3
--     matrix, comparable / changed / unknown, exact unreduced share, typed refusals). It reads no table and writes nothing; definer-only.
--   * TR-02 hold: pol.typed_definition_admission (K-3 HW1 -> HW2) gains formula_version_ref, HELD 55000
--     TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED before any write (readiness_rules, supported_profile_pack_versions, constraint_spec and
--     runtime_compute_limits have no value in the selected source; the model contract itself is HELD for independent model/schema and
--     evidence-pair review). No manifest value is invented (combined ruling s5.3: "no invented formula parameter, fallback or broad
--     registration").
-- NOT built, with the holds that already stand (unchanged): TR-03 T/366 rpt.source_snapshot (059 EVIDENCE_PAIR_NOT_ADMITTED: its required
-- metric_version_id needs a T/363 metric definition, whose formula_ref schema the Master does not have); TR-04 C/78 / C/300 (055
-- PREVIEW_CHAIN_HELD); TR-06 C/8 EnableTracking commit (055 PREVIEW_CHAIN_HELD); TR-07 B04 lot interface (contract record only:
-- governance/B03-PRE-B04-E2-TR.json tr.TR-07); TR-08 release evidence (governance/B03-PRE-B04-E2-TR.json tr).
-- K-3 (slice HW2): replaces pol.typed_definition_admission (HW1, 065; may_replace.HW2); creates pol.tracking_model_source and
-- pol.tracking_case_outcome and pol.tracking_coverage_outcome. The evaluator lives in pol beside the other pure validators, not in G's sim
-- schema, which stays function-free (tests/postgres.py sim inventory: functions = 0).

DO $$ BEGIN
    IF to_regprocedure('pol.typed_definition_admission(text)') IS NULL OR to_regnamespace('sim') IS NULL
       OR to_regclass('pol.tracking_version') IS NULL THEN
        RAISE EXCEPTION '066 requires 055 and 065' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('pol.tracking_model_source()') IS NOT NULL OR to_regprocedure('pol.tracking_coverage_outcome(text,jsonb,jsonb,jsonb)') IS NOT NULL THEN
        RAISE EXCEPTION '066 expects no tracking model source before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. TR-01 source pins (immutable code, not data)
CREATE FUNCTION pol.tracking_model_source() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object(
        'record', 'B03-PRE-B04-E2-TR',
        'context', jsonb_build_object('ordinal', 39, 'action', 'EnableTracking', 'native_version', '0.4-semantic-audit-candidate', 'context_family', 'RULE_PROFILE_IMPACT'),
        'family_key', 'formula_version_ref',
        'formula_version', 'RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023',
        'publication_status', 'HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW',
        'model_status', 'MODEL_SCHEMA_AND_FORMULA_CERTIFICATION_DESIGN_OPEN',
        'sources', jsonb_build_array(
            jsonb_build_object('role','selected_formula','member','cp0025/master/integration/BLC02F/CP0023/g03/CP0023_G03_39_EnableTracking.json',
                'member_sha256','0fcdb6121e53f60fa4cb5469a762429efd13664626bed0ce327ef1eadf092fda','pointer','/selected_native_formula',
                'record_sha256','57a60c904e29b28b6443a85f6bda2f8986a5131872c5bda17f37357678814c02','canonical','sorted keys, compact, UTF-8'),
            jsonb_build_object('role','fixtures','member','cp0025/master/integration/BLC02F/CP0023/g03/CP0023_G03_39_EnableTracking.json',
                'member_sha256','0fcdb6121e53f60fa4cb5469a762429efd13664626bed0ce327ef1eadf092fda','pointer','/fixtures','record_sha256','69917c825dba136ebc3fd09765f9057a8e4d27c05403a0d9a71546860c05a1bb'),
            jsonb_build_object('role','model_contract','member','cp0025/master/experience/07E40R/03_SIM_MODEL_AND_CONTEXT_CONTRACTS.json',
                'member_sha256','89f0fd32a3a63d1a3866683834be80820381438df3ee1827d7ac007c38808c02',
                'pointers', jsonb_build_array('/family_key','/model_manifest_fields','/publication_status','/models/10','/context_bindings/39')),
            jsonb_build_object('role','binding','member','master/effective/work/detached/no_loss/evidence/G03_VERSIONED_READ_ONLY_BINDINGS.json',
                'member_sha256','4c67b2c0bf7f3a596b97101ea804c8b1f2ef309f8d680260abd8884fbaf0fa19','pointer','/original_contexts/39'),
            jsonb_build_object('role','native_command','member','master/current/02_COMMAND_DESIGN_CANDIDATE.json',
                'member_sha256','e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897','pointer','/commands/8',
                'record_sha256','57b456fce3f3422ad51e69eeb3882be9c0e9fd118c10296ecc1ef4fc60e5f176','wire','EnableTracking@0.4-semantic-audit-candidate'),
            jsonb_build_object('role','native_table','member','master/current/01_TABLE_DESIGN_CANDIDATE.json','pointer','/tables/317','table','pol.tracking_version',
                'pin_status','NOT_PINNED: the member hash is not available in this lane; named for the B04 interface only')),
        'selected_native_formula', $f${"case_evaluator":"Required mode needs complete evidence (true → POSITIVE, false → NEGATIVE, unknown → UNKNOWN). For mandatory dimensions, OPTIONAL and UNTRACKED are always NEGATIVE under the native mandatory policy. For a proved nonmandatory dimension OPTIONAL and UNTRACKED are POSITIVE without requiring optional evidence. Unknown mandatory policy on OPTIONAL or UNTRACKED yields UNKNOWN. A case dimension outside the selected dimension is UNSUPPORTED.","inputs":{"base_rule_or_trial_rule":"exact REQUIRED, OPTIONAL or UNTRACKED mode and covered dimension under matching tracking policy","case_facts":"dimension, mandatory Boolean from native legal/stock policy, complete_evidence Boolean for this dimension"},"ir":"Pure finite types, typed same-unit comparisons EQ/NE/LT/LE/GT/GE (ordered types only), enumerated membership and Boolean AND/OR/NOT with strong Kleene three-valued semantics. Invalid/unknown handler or undeclared operator is refused at admission. Boolean attestation and graphs are data, never callable. TypedFieldMatch uses exact declared primitive without coercion; approved enum tests canonical same-type value; decimals require registered dimension, exact unit or the separately authorized exact ratio, allowed scale and no silent rounding. Missing is distinct from explicit typed null. Check suppression, role and grant epoch before and after computation.","order":["Authenticate/authorize the source and response first; pin selector, case set, read watermark, evidence digests, declared types/units and both rule versions. Refuse callbacks, effect opcodes and operational handlers.","Evaluate identical distinct case IDs on base and trial, each under the original qualified input. Exact duplicate bytes count once. Conflicting duplicate key is UNSUPPORTED. Empty case set gives zero counts and null share, with explanation.","Choose the ordered pair of base and trial outcomes from POSITIVE, NEGATIVE or UNKNOWN.","Build the 3×3 ordered outcome matrix. Comparable is the sum of four determinate cells. Changed is POSITIVE→NEGATIVE + NEGATIVE→POSITIVE. Unknown is number of cases outside the determinate cells. Share is the exact pair (changed, comparable) when comparable > 0 and null otherwise.","Return only within authorized result mask. All native mutation/effect counts are zero."],"positive_label":"tracking requirement met","status_precedence":"Apply dimension and mandatory invariants first, then eligible coverage. Expose only the corresponding tracking status.","version":"RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023"}$f$::jsonb,
        'fixtures', $f${"common_negatives":[{"case":"unauthorized recipient or wrong business/site","expected":"DENIED","native_effects":0,"result":null},{"case":"foreign family, changed duplicate, unregistered handler or unsupported type","expected":"UNSUPPORTED","native_effects":0,"result":null},{"case":"stale source/watermark or changed exact version","expected":"STALE","native_effects":0,"result":null},{"case":"missing authoritative native source","expected":"UNAVAILABLE","native_effects":0,"result":null},{"case":"zero determinate pairs from admitted explicit hypotheses","changed_share":null,"expected":"PARTIAL","native_effects":0},{"case":"same entitled immutable replay","expected":"same scenario and exact counts and ratio","native_effects":0}],"new_exact_synthetic_case":{"base":{"dimension":"LOT","mode":"REQUIRED"},"cases":[{"case_id":"A","complete_evidence":true,"dimension":"LOT","mandatory":true},{"case_id":"B","complete_evidence":true,"dimension":"LOT","mandatory":false},{"case_id":"C","complete_evidence":null,"dimension":"LOT","mandatory":true}],"expected_by_case":[{"base":"POSITIVE","base_detail":"REQUIRED_EVIDENCE_COMPLETE","case_id":"A","trial":"NEGATIVE","trial_detail":"MANDATORY_MODE_INELIGIBLE"},{"base":"POSITIVE","base_detail":"REQUIRED_EVIDENCE_COMPLETE","case_id":"B","trial":"POSITIVE","trial_detail":"OPTIONAL_MODE_ELIGIBLE"},{"base":"UNKNOWN","base_detail":"UNKNOWN","case_id":"C","trial":"NEGATIVE","trial_detail":"MANDATORY_MODE_INELIGIBLE"}],"expected_native_effects":0,"expected_state":"PARTIAL","expected_summary":{"changed":1,"changed_share":{"denominator":2,"numerator":1},"comparable":2,"counts":{"NEGATIVE":{"NEGATIVE":0,"POSITIVE":0,"UNKNOWN":0},"POSITIVE":{"NEGATIVE":1,"POSITIVE":1,"UNKNOWN":0},"UNKNOWN":{"NEGATIVE":1,"POSITIVE":0,"UNKNOWN":0}},"unknown":1},"trial":{"dimension":"LOT","mode":"UNTRACKED"}}}$f$::jsonb,
        'manifest', jsonb_build_array(
            jsonb_build_object('field','model_key','disposition','SOURCE_DEFINED','value','RuleProfileDifference.TrackingCoverageOutcome','source','/selected_native_formula/version'),
            jsonb_build_object('field','revision','disposition','SOURCE_DEFINED','value','1.0-cp0023','source','/selected_native_formula/version'),
            jsonb_build_object('field','family_key','disposition','SOURCE_DEFINED','value','formula_version_ref','source','07E40R/03 /family_key'),
            jsonb_build_object('field','model_input_schema','disposition','SOURCE_PROSE_ONLY','value',NULL,'source','/selected_native_formula/inputs (prose; the typed shape is read from /fixtures and needs the independent model/schema review)'),
            jsonb_build_object('field','output_schema','disposition','SOURCE_NOT_PINNED','value',NULL,'source','G03_39 /output_schema (bytes not pinned here; the evaluator envelope is an evaluator choice put to MC04)'),
            jsonb_build_object('field','unit_and_currency_basis','disposition','SOURCE_DERIVED','value','case; changed_share dimensionless; no money or quantity','source','G03_39 /output_schema/results and /null_policy'),
            jsonb_build_object('field','source_projection_keys_and_versions','disposition','SOURCE_DERIVED','value','pol.tracking_version (T/317) dimension_key, mode, policy_version_id; EnableTracking@0.4-semantic-audit-candidate','source','G03_39 /exact_projection/binding'),
            jsonb_build_object('field','readiness_rules','disposition','NOT_IN_SOURCE','value',NULL,'source',NULL),
            jsonb_build_object('field','supported_profile_pack_versions','disposition','NOT_IN_SOURCE','value',NULL,'source',NULL),
            jsonb_build_object('field','deterministic_algorithm_key_and_version','disposition','SOURCE_DEFINED','value','RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023','source','/selected_native_formula/version'),
            jsonb_build_object('field','formula_digest','disposition','SOURCE_DEFINED','value','57a60c904e29b28b6443a85f6bda2f8986a5131872c5bda17f37357678814c02','source','G03 bindings /original_contexts/39 record hash'),
            jsonb_build_object('field','constraint_spec','disposition','NOT_IN_SOURCE','value',NULL,'source',NULL),
            jsonb_build_object('field','fixture_evidence_id','disposition','CHAIN_BOUND','value',NULL,'source','the C/299 artifact of the /fixtures bytes'),
            jsonb_build_object('field','independent_review_id','disposition','CHAIN_BOUND','value',NULL,'source','the POL independent non-author review decision (reviewer not available to this thread)'),
            jsonb_build_object('field','runtime_compute_limits','disposition','NOT_IN_SOURCE','value',NULL,'source',NULL),
            jsonb_build_object('field','effective_scope','disposition','CHAIN_BOUND','value',NULL,'source','the C/278 request scope'),
            jsonb_build_object('field','effective_interval','disposition','CHAIN_BOUND','value',NULL,'source','the C/278 registration interval'))
    )
$$;

-- ---------------------------------------------------------------- 2. the pure evaluator (RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023)
-- the case evaluator of the selected formula (/selected_native_formula/case_evaluator), mode x mandatory x complete_evidence
CREATE FUNCTION pol.tracking_case_outcome(p_mode text, c jsonb, OUT oc text, OUT det text)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE WHEN p_mode = 'REQUIRED' THEN
                CASE jsonb_typeof(c->'complete_evidence') WHEN 'null' THEN 'UNKNOWN' ELSE CASE WHEN (c->>'complete_evidence')::boolean THEN 'POSITIVE' ELSE 'NEGATIVE' END END
           ELSE CASE jsonb_typeof(c->'mandatory') WHEN 'null' THEN 'UNKNOWN' ELSE CASE WHEN (c->>'mandatory')::boolean THEN 'NEGATIVE' ELSE 'POSITIVE' END END END,
           CASE WHEN p_mode = 'REQUIRED' THEN
                CASE jsonb_typeof(c->'complete_evidence') WHEN 'null' THEN 'UNKNOWN' ELSE CASE WHEN (c->>'complete_evidence')::boolean THEN 'REQUIRED_EVIDENCE_COMPLETE' ELSE 'REQUIRED_EVIDENCE_MISSING' END END
           ELSE CASE jsonb_typeof(c->'mandatory') WHEN 'null' THEN 'UNKNOWN' ELSE CASE WHEN (c->>'mandatory')::boolean THEN 'MANDATORY_MODE_INELIGIBLE' ELSE 'OPTIONAL_MODE_ELIGIBLE' END END END
$$;

-- p_dimension: the selected dimension; p_base / p_trial: exactly {dimension, mode}; p_cases: array of exactly {case_id, dimension, mandatory,
-- complete_evidence} (mandatory / complete_evidence: boolean or explicit null = unknown; a missing key is not null). Any other input, a case
-- outside the selected dimension, or a conflicting duplicate case_id is UNSUPPORTED with results null; an identical duplicate counts once.
-- State: AVAILABLE when every case is determinate and at least one is comparable; otherwise PARTIAL (unknown cases, zero comparable or an
-- empty case set), with exact counts and a null share when comparable = 0. The reason codes are the proposed enumeration of this delta
-- (the source asks for "privacy-safe enumerated status reason or null" without listing them).
CREATE FUNCTION pol.tracking_coverage_outcome(p_dimension text, p_base jsonb, p_trial jsonb, p_cases jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE fv constant text := 'RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023';
        modes constant text[] := ARRAY['REQUIRED','OPTIONAL','UNTRACKED'];
        o constant text[] := ARRAY['POSITIVE','NEGATIVE','UNKNOWN'];
        c jsonb; prev jsonb; seen jsonb := '{}'::jsonb; n int[] := ARRAY[0,0,0,0,0,0,0,0,0]; total int := 0;
        bo text; bd text; tr text; td text; detail jsonb := '[]'::jsonb; cmp int; chg int; unk int; counts jsonb := '{}'::jsonb;
        i int; j int; k text;
BEGIN
    IF p_dimension IS NULL OR p_dimension COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','INVALID_INPUT','results',NULL); END IF;
    FOREACH k IN ARRAY ARRAY['base','trial'] LOOP
        c := CASE k WHEN 'base' THEN p_base ELSE p_trial END;
        IF c IS NULL OR jsonb_typeof(c) <> 'object' OR (SELECT array_agg(x ORDER BY x COLLATE "C") FROM jsonb_object_keys(c) x) IS DISTINCT FROM ARRAY['dimension','mode']
           OR jsonb_typeof(c->'dimension') <> 'string' OR jsonb_typeof(c->'mode') <> 'string' OR NOT ((c->>'mode') = ANY (modes)) THEN
            RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','INVALID_RULE','results',NULL); END IF;
        IF (c->>'dimension') <> p_dimension THEN
            RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','DIMENSION_OUTSIDE_SELECTED','results',NULL); END IF;
    END LOOP;
    IF p_cases IS NULL OR jsonb_typeof(p_cases) <> 'array' THEN
        RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','INVALID_INPUT','results',NULL); END IF;
    FOR c IN SELECT e FROM jsonb_array_elements(p_cases) e LOOP
        IF jsonb_typeof(c) <> 'object' OR (SELECT array_agg(x ORDER BY x COLLATE "C") FROM jsonb_object_keys(c) x) IS DISTINCT FROM ARRAY['case_id','complete_evidence','dimension','mandatory']
           OR jsonb_typeof(c->'case_id') <> 'string' OR char_length(c->>'case_id') NOT BETWEEN 1 AND 160 OR jsonb_typeof(c->'dimension') <> 'string'
           OR jsonb_typeof(c->'mandatory') NOT IN ('boolean','null') OR jsonb_typeof(c->'complete_evidence') NOT IN ('boolean','null') THEN
            RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','UNSUPPORTED_TYPE','results',NULL); END IF;
        IF (c->>'dimension') <> p_dimension THEN
            RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','DIMENSION_OUTSIDE_SELECTED','results',NULL); END IF;
        prev := seen->(c->>'case_id');
        IF prev IS NOT NULL THEN
            IF prev <> c THEN
                RETURN jsonb_build_object('formula_version',fv,'state','UNSUPPORTED','reason_code','CONFLICTING_DUPLICATE_CASE','results',NULL); END IF;
            CONTINUE;   -- exact duplicate counts once
        END IF;
        seen := seen || jsonb_build_object(c->>'case_id', c);
    END LOOP;
    FOR c IN SELECT v FROM jsonb_each(seen) e(k2, v) ORDER BY k2 COLLATE "C" LOOP
        SELECT x.oc, x.det INTO bo, bd FROM pol.tracking_case_outcome(p_base->>'mode', c) x;
        SELECT x.oc, x.det INTO tr, td FROM pol.tracking_case_outcome(p_trial->>'mode', c) x;
        i := array_position(o, bo); j := array_position(o, tr);
        n[(i-1)*3+j] := n[(i-1)*3+j] + 1; total := total + 1;
        detail := detail || jsonb_build_array(jsonb_build_object('case_id',c->>'case_id','base',bo,'trial',tr,'base_detail',bd,'trial_detail',td));
    END LOOP;
    cmp := n[1] + n[2] + n[4] + n[5]; chg := n[2] + n[4]; unk := total - cmp;
    FOR i IN 1..3 LOOP
        counts := counts || jsonb_build_object(o[i], jsonb_build_object(o[1], n[(i-1)*3+1], o[2], n[(i-1)*3+2], o[3], n[(i-1)*3+3]));
    END LOOP;
    RETURN jsonb_build_object('formula_version', fv,
        'state', CASE WHEN unk = 0 AND cmp > 0 THEN 'AVAILABLE' ELSE 'PARTIAL' END,
        'reason_code', CASE WHEN total = 0 THEN 'EMPTY_CASE_SET' WHEN cmp = 0 THEN 'NO_DETERMINATE_PAIR' ELSE NULL END,
        'results', jsonb_build_object('counts', counts, 'comparable', cmp, 'changed', chg, 'unknown', unk,
            'changed_share', CASE WHEN cmp > 0 THEN jsonb_build_object('numerator', chg, 'denominator', cmp) ELSE NULL END,
            'case_metadata', detail),
        'native_effects', 0);
END $$;

-- ---------------------------------------------------------------- 3. TR-02 hold: formula_version_ref joins the single admission point HELD
CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family
        WHEN 'formula_version_ref' THEN 'TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED: the tracking-only formula_version_ref (RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023, '
            || 'G03 context39) needs the 17 07E40R model_manifest_fields; readiness_rules, supported_profile_pack_versions, constraint_spec and runtime_compute_limits have '
            || 'no value in the selected source and model_input_schema is prose only (pol.tracking_model_source()); 07E40R publication_status '
            || 'HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW; re-entry combined ruling s5.3 / TR-01 / TR-02: Lane C source values for those fields, the '
            || 'independent model/schema and evidence-pair review, the exact RULE_DEFINITION C/299 pair recovery, then one forward migration admits this family alone '
            || '(K-3 HW2 handover of pol.typed_definition_admission)'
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

-- ---------------------------------------------------------------- 4. owners and grants (definer-only; nothing for the app roles)
REVOKE ALL ON FUNCTION pol.tracking_model_source(), pol.tracking_coverage_outcome(text,jsonb,jsonb,jsonb), pol.tracking_case_outcome(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.tracking_model_source(), pol.tracking_coverage_outcome(text,jsonb,jsonb,jsonb), pol.tracking_case_outcome(text,jsonb) TO c10_definer;
