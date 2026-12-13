-- B03 held work HW3, migration 067 (PROVISIONAL number and file name: the Lead assigns the final one; B04 S1 is planned at 067, so this file is
-- renumbered at integration). K-3 slice HW3. NOT admitted. Owner instruction 2026-12-11 under CR-OWNER-SYNTHETIC-COMPLETE-20261211, step 4:
-- "If the ruling is not there yet, prepare the code paths and tests that do not depend on the missing values." The MC04 ruling
-- CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 was not on Drive when this was built; until it is, the combined ruling 2026-12-11
-- (MC04-COMBINED-B03EXIT-B04-20261211, incl. s5.3 / s5.4 TR) binds, and every hold below keeps its exact text.
--
-- What HW3 builds (every write path stays HELD at one single admission point; no value is invented):
--   1. TR-01 / TR-02 manifest plug point. pol.tracking_manifest_supplied() is the ONE place where the values the selected source does not give
--      (the four NOT_IN_SOURCE fields, model_input_schema SOURCE_PROSE_ONLY, output_schema SOURCE_NOT_PINNED) arrive: as MC04_SUPPLIED values
--      from the MC04 ruling, or as SYNTHETIC_SETTING defaults (CR-OWNER-SYNTHETIC-COMPLETE: business choices become settings with SYNTHETIC
--      defaults). Shipped: empty. pol.tracking_manifest_resolved() merges it with the 066 pins (pol.tracking_model_source()) and reports
--      COMPLETE / INCOMPLETE (missing fields) / CONFLICT (a supplied value that would replace a source-defined value, a chain-bound field, an
--      unknown field or a malformed entry); SOURCE_DERIVED readings may be replaced by MC04 only. pol.tracking_manifest_violation(doc) is the
--      TR-02 document validator of a formula_version_ref registration: exactly scope_id and the 13 non-chain-bound manifest fields, each equal
--      to the resolved value (the document is fully determined by the sources and the ruling; the registrant chooses nothing).
--   2. TR-02 chain wiring. formula_version_ref joins the 065 typed RULE_DEFINITION chain (C/301 -> C/299 pair -> POL independent review ->
--      C/278): pol.definition_family_source (schema_version 1.0-cp0023-model-manifest, the 07E40R/03 /model_manifest_fields pin; it stays
--      immutable code: the manifest state is read from the resolver, never from the pin), pol.typed_definition_violation (dispatch to the manifest validator), pol.typed_definition_key (model_key), the two POL
--      guards and the pol.typed_definition_command family list. The single admission point pol.typed_definition_admission (066) is NOT
--      replaced: formula_version_ref stays HELD 55000 TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED before any write.
--   3. TR-06 C/8 EnableTracking commit path, behind pol.tracking_chain_admission('EnableTracking'), which returns exactly the 055 hold
--      (PREVIEW_CHAIN_HELD ... TR-01..TR-08 of mc04_rulings_2026_12_08): the shipped behaviour of api.enable_tracking is unchanged (same
--      validation, same selector holds, same 55000 text, nothing read or written). Behind it: live synthetic marker only, exact-scope authority
--      (K-1 EnableTracking, 055), K-4 admission (K-5 row EnableTracking MANDATORY), idempotency by normalized payload hash (command receipt),
--      the current policy version of the scope, pre_state PREVIEWED (an unexpired sim.impact_preview of exactly this target payload hash and
--      this policy digest; coverage UNKNOWN refused, PARTIAL recorded as explicit backlog), expected_version for an existing version, the
--      mandatory guard ("Mandatory posting/custody cannot disable") through the plug point pol.tracking_mandatory_source (shipped: UNKNOWN,
--      so a non-REQUIRED mode is HELD TRACKING_MANDATORY_SOURCE_ABSENT exactly as the 055 resolver), then one immutable T/317 row, its
--      occurrence, receipt and audit. pol.guard_configuration_insert admits pol.tracking_version from the native writer (c10_definer) only;
--      the other seven G tables keep the 055 hold.
-- NOT built (the missing values, not code): C/78 RunScenario and C/300 CreateImpactPreview producers (055 PREVIEW_CHAIN_HELD unchanged; no
-- Master command creates sim.scenario / sim.assumption_set), TR-03 T/366 source snapshot (059 EVIDENCE_PAIR_NOT_ADMITTED unchanged), the
-- C/299 RULE_DEFINITION pair (K-1 HELD 058, synthetic fixture in the suite), the R1 qualified reviewer (SYNTHETIC_ACCEPTANCE only).
-- K-3 (slice HW3): replaces pol.definition_family_source, pol.typed_definition_violation, pol.typed_definition_key, pol.require_native_request,
-- pol.require_native_definition (HW1, 065), api.enable_tracking and pol.guard_configuration_insert (G, 055); creates
-- pol.tracking_manifest_supplied, pol.tracking_manifest_resolved, pol.tracking_manifest_violation, pol.tracking_chain_admission,
-- pol.tracking_mandatory_source, pol.enable_tracking_target_hash. None of the new functions names a G object (H09).

DO $$ BEGIN
    IF to_regprocedure('pol.tracking_model_source()') IS NULL OR to_regprocedure('pol.tracking_coverage_outcome(text,jsonb,jsonb,jsonb)') IS NULL
       OR to_regprocedure('pol.definition_family_source(text)') IS NULL OR to_regprocedure('api.enable_tracking(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION '067 (HW3) requires 055, 065 and 066' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('pol.tracking_manifest_supplied()') IS NOT NULL OR to_regprocedure('pol.tracking_chain_admission(text)') IS NOT NULL THEN
        RAISE EXCEPTION '067 (HW3) expects no HW3 object before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. TR-01 / TR-02 manifest plug point, resolver and document validator
-- The ONE plug point for the manifest values the selected source does not give. Shape: {field: {"value": <json, not null>, "provenance":
-- "MC04_SUPPLIED" | "SYNTHETIC_SETTING", "source": <ruling id or setting key>}}. Shipped empty: nothing is invented. A later forward migration
-- (K-3 may_replace) replaces exactly this function with the MC04 ruling's values, or with clearly labelled SYNTHETIC defaults.
-- STABLE, not IMMUTABLE (so are every HW3 plug point, the resolver, the validator and the chain admission point): a replaced function must
-- never be served from a value the planner folded into a cached plan of a long-lived session.
CREATE FUNCTION pol.tracking_manifest_supplied() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT '{}'::jsonb
$$;

-- the 17 07E40R manifest fields resolved: source pins (066) + the plug point; state COMPLETE / INCOMPLETE / CONFLICT
CREATE FUNCTION pol.tracking_manifest_resolved() RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE src jsonb := pol.tracking_model_source(); sup jsonb := pol.tracking_manifest_supplied(); m jsonb; s jsonb; f text;
        fields jsonb := '{}'::jsonb; missing jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; names text[] := '{}'; syn boolean := false;
BEGIN
    IF sup IS NULL OR jsonb_typeof(sup) <> 'object' THEN sup := '{}'::jsonb; conflicts := conflicts || to_jsonb('supplied_not_object'::text); END IF;
    FOR m IN SELECT e FROM jsonb_array_elements(src->'manifest') WITH ORDINALITY x(e, i) ORDER BY i LOOP
        f := m->>'field'; names := names || f; s := sup->f;
        IF s IS NOT NULL AND (jsonb_typeof(s) <> 'object'
              OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(s) k) IS DISTINCT FROM ARRAY['provenance','source','value']
              OR jsonb_typeof(s->'provenance') IS DISTINCT FROM 'string' OR (s->>'provenance') NOT IN ('MC04_SUPPLIED','SYNTHETIC_SETTING')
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
            IF s IS NOT NULL AND s->>'provenance' <> 'MC04_SUPPLIED' AND s->'value' IS DISTINCT FROM m->'value' THEN
                conflicts := conflicts || to_jsonb('source_value_replaced:'||f); END IF;
            fields := fields || jsonb_build_object(f, CASE WHEN s IS NOT NULL AND s->>'provenance' = 'MC04_SUPPLIED'
                THEN jsonb_build_object('disposition',m->>'disposition','value',s->'value','provenance','MC04_SUPPLIED','source',s->'source')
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

-- TR-02 document validator of a formula_version_ref registration (the C/299 artifact bytes): exactly scope_id and every manifest field that
-- is not CHAIN_BOUND, each equal to the resolved value. Returns the first violation (code:field) or NULL; a manifest that is not COMPLETE
-- refuses every document.
CREATE FUNCTION pol.tracking_manifest_violation(d jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb := pol.tracking_manifest_resolved(); want text[]; f text;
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
        IF d->f IS DISTINCT FROM r->'fields'->f->'value' THEN RETURN 'const:'||f; END IF;
    END LOOP;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. TR-02 chain wiring (065 bodies + formula_version_ref; K-3 HW1 -> HW3)
CREATE OR REPLACE FUNCTION pol.definition_family_source(p_family text) RETURNS jsonb
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
    SELECT CASE p_family
        -- HW3: the tracking-only formula_version_ref (TR-02). Immutable pins only: the document is the 07E40R/03 /model_manifest_fields list,
        -- validated by pol.tracking_manifest_violation against pol.tracking_manifest_resolved() (066 pins + the HW3 plug point), which alone
        -- says whether the manifest is COMPLETE.
        WHEN 'formula_version_ref' THEN jsonb_build_object('status','MANIFEST_PINNED','resolver','pol.tracking_manifest_resolved',
            'schema_version','1.0-cp0023-model-manifest','validator','pol.tracking_manifest_violation',
            'member','cp0025/master/experience/07E40R/03_SIM_MODEL_AND_CONTEXT_CONTRACTS.json','member_sha256','89f0fd32a3a63d1a3866683834be80820381438df3ee1827d7ac007c38808c02',
            'pointer','/model_manifest_fields','formula_version','RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023')
        WHEN 'TRADE_SCAN_SCHEME' THEN jsonb_build_object('status','SOURCE_PINNED','schema_version','0.1-cp0024-r2-design-trade_scan_scheme',
            'member','master/effective/work/integration/18_EFFECTIVE_STORAGE_AND_DEFINITIONS.json','member_sha256','ab3907796ab175da3826d801ac4c0bd0ba46b6b7dcf4d3340b99da542fd85b49',
            'pointer','/typed_definitions/2/parameters_schema','schema_sha256','8e1ee3a6962e5ba735e426f257266e833535fe0987899bbc2ec9969378baa80a',
            'schema',$s${"additionalProperties":false,"allOf":[{"if":{"properties":{"mode":{"const":"FIXED_PACKAGE"}},"required":["mode"]},"then":{"not":{"anyOf":[{"required":["value_start"]},{"required":["value_length"]},{"required":["value_scale"]},{"required":["currency"]}]},"required":[]}},{"if":{"properties":{"mode":{"const":"ENCODED_MEASURE"}},"required":["mode"]},"then":{"not":{"anyOf":[{"required":["currency"]}]},"required":["value_start","value_length","value_scale","measure_uom_id"]}},{"if":{"properties":{"mode":{"const":"ENCODED_PRICE"}},"required":["mode"]},"then":{"required":["value_start","value_length","value_scale","currency","measurement_method_ref"]}}],"properties":{"canonicalizer_key":{"maxLength":160,"minLength":1,"type":"string"},"character_set":{"enum":["ASCII_DIGITS","EXACT_ASCII"],"type":"string"},"check_algorithm":{"enum":["GTIN_MOD10","REGISTERED_EXACT_NONE"],"type":"string"},"currency":{"pattern":"^[A-Z]{3}$","type":"string"},"identity_length":{"minimum":1,"type":"integer"},"identity_start":{"minimum":0,"type":"integer"},"issuer_namespace":{"maxLength":160,"minLength":1,"type":"string"},"measure_uom_id":{"format":"uuid","type":"string"},"measurement_method_ref":{"format":"uuid","type":"string"},"mode":{"enum":["FIXED_PACKAGE","ENCODED_MEASURE","ENCODED_PRICE"],"type":"string"},"prefix":{"maxLength":160,"minLength":1,"type":"string"},"scheme_key":{"maxLength":160,"minLength":1,"type":"string"},"scope_id":{"format":"uuid","type":"string"},"token_length":{"maximum":160,"minimum":1,"type":"integer"},"valid_from":{"format":"date-time","type":"string"},"valid_to":{"format":"date-time","type":"string"},"value_length":{"minimum":1,"type":"integer"},"value_scale":{"maximum":12,"minimum":0,"type":"integer"},"value_start":{"minimum":0,"type":"integer"}},"required":["mode","scheme_key","issuer_namespace","scope_id","token_length","character_set","check_algorithm","prefix","identity_start","identity_length","canonicalizer_key","valid_from"],"type":"object"}$s$::jsonb)
        WHEN 'TRADE_MEASUREMENT_METHOD' THEN jsonb_build_object('status','SOURCE_PINNED','schema_version','0.1-cp0024-r2-design-trade_measurement_method',
            'member','master/effective/work/integration/18_EFFECTIVE_STORAGE_AND_DEFINITIONS.json','member_sha256','ab3907796ab175da3826d801ac4c0bd0ba46b6b7dcf4d3340b99da542fd85b49',
            'pointer','/typed_definitions/3/parameters_schema','schema_sha256','5e0c48fe36d3d83b33d0da449b962935d64c75bb90c931b8b778c95c3cc2f46b',
            'schema',$s${"additionalProperties":false,"properties":{"calibration_required":{"type":"boolean"},"independent_verifier_required":{"type":"boolean"},"max_age_seconds":{"minimum":0,"type":"integer"},"method_key":{"maxLength":160,"minLength":1,"type":"string"},"method_kind":{"enum":["VERIFIED_DEVICE","VERIFIED_MANUAL"],"type":"string"},"scope_id":{"format":"uuid","type":"string"},"unit_id":{"format":"uuid","type":"string"},"valid_from":{"format":"date-time","type":"string"},"valid_to":{"format":"date-time","type":"string"}},"required":["scope_id","method_key","method_kind","unit_id","max_age_seconds","calibration_required","independent_verifier_required","valid_from"],"type":"object"}$s$::jsonb)
        WHEN 'UNIT_AND_ALIASES' THEN jsonb_build_object('status','SOURCE_PINNED','schema_version','0.1-cp0021-selected-design',
            'member','cp0025/master/integration/BLC02F/CP0021/02_NATIVE_CONTRACTS.json','member_sha256','7711d895e5341354ca7ab6ac80c2656fed5fd42cb725ab356e8f56c380192064',
            'pointer','/contracts/UNIT_PUBLISH/request_schema/oneOf/0','schema_sha256','81d66634fbfcf93cf66b8c38917f0941bd965343560c9d5f15b15ccb3495c859',
            'schema',$s${"additionalProperties":false,"properties":{"aliases":{"items":{"additionalProperties":false,"properties":{"locale_profile":{"enum":["BN","ENG_BNG","EN"],"type":"string"},"namespace":{"maxLength":160,"minLength":1,"type":"string"},"normalized_key":{"maxLength":160,"minLength":1,"type":"string"},"source_alias":{"maxLength":160,"minLength":1,"type":"string"}},"required":["namespace","normalized_key","source_alias","locale_profile"],"type":"object"},"maxItems":500,"minItems":0,"type":"array"},"definition":{"additionalProperties":false,"properties":{"definition_version_id":{"format":"uuid","type":"string"},"dimension":{"additionalProperties":false,"properties":{"count":{"maximum":8,"minimum":-8,"type":"integer"},"length":{"maximum":8,"minimum":-8,"type":"integer"},"mass":{"maximum":8,"minimum":-8,"type":"integer"},"quantity_kind":{"maxLength":160,"minLength":1,"type":"string"},"time":{"maximum":8,"minimum":-8,"type":"integer"}},"required":["mass","length","time","count","quantity_kind"],"type":"object"},"labels_manifest_digest":{"pattern":"^[0-9a-f]{64}$","type":"string"},"precision":{"minimum":0,"type":"integer"},"unit_code":{"maxLength":160,"minLength":1,"type":"string"},"unit_id":{"format":"uuid","type":"string"}},"required":["unit_id","definition_version_id","unit_code","dimension","precision","labels_manifest_digest"],"type":"object"},"definition_artifact_id":{"format":"uuid","type":"string"},"definition_digest":{"pattern":"^[0-9a-f]{64}$","type":"string"},"definition_kind":{"const":"UNIT_AND_ALIASES"},"effective_from":{"format":"date-time","type":"string"},"effective_to":{"format":"date-time","type":"string"},"entity_id":{"format":"uuid","type":"string"},"expected_subject_version":{"minimum":0,"type":"integer"},"policy_digest":{"pattern":"^[0-9a-f]{64}$","type":"string"},"policy_version_id":{"format":"uuid","type":"string"},"review_binding_id":{"format":"uuid","type":"string"},"scope_id":{"format":"uuid","type":"string"},"supersedes_version_id":{"format":"uuid","type":"string"},"unit_id":{"format":"uuid","type":"string"}},"required":["definition_kind","entity_id","scope_id","expected_subject_version","policy_version_id","policy_digest","review_binding_id","definition_artifact_id","definition_digest","effective_from","unit_id","definition","aliases"],"type":"object"}$s$::jsonb)
        WHEN 'UNIT_ROLE_AND_PACKAGE' THEN jsonb_build_object('status','SOURCE_PINNED','schema_version','0.1-cp0021-selected-design',
            'member','cp0025/master/integration/BLC02F/CP0021/02_NATIVE_CONTRACTS.json','member_sha256','7711d895e5341354ca7ab6ac80c2656fed5fd42cb725ab356e8f56c380192064',
            'pointer','/contracts/UNIT_PUBLISH/request_schema/oneOf/1','schema_sha256','b1061e26f1ee03d2d0794c05dfd7dbaab6559c9682e1f3b622f08e4e0454ed41',
            'schema',$s${"additionalProperties":false,"properties":{"barcode_normalized_key":{"maxLength":160,"minLength":1,"type":"string"},"barcode_scheme":{"maxLength":160,"minLength":1,"type":"string"},"definition_artifact_id":{"format":"uuid","type":"string"},"definition_digest":{"pattern":"^[0-9a-f]{64}$","type":"string"},"definition_kind":{"const":"UNIT_ROLE_AND_PACKAGE"},"edges":{"items":{"additionalProperties":false,"properties":{"child_version_id":{"format":"uuid","type":"string"},"factor":{"maximum":2147483647,"minimum":1,"type":"integer"},"parent_version_id":{"format":"uuid","type":"string"}},"required":["parent_version_id","child_version_id","factor"],"type":"object"},"maxItems":1000,"minItems":0,"type":"array"},"effective_from":{"format":"date-time","type":"string"},"effective_to":{"format":"date-time","type":"string"},"entity_id":{"format":"uuid","type":"string"},"expected_subject_version":{"minimum":0,"type":"integer"},"item_id":{"format":"uuid","type":"string"},"policy_digest":{"pattern":"^[0-9a-f]{64}$","type":"string"},"policy_version_id":{"format":"uuid","type":"string"},"review_binding_id":{"format":"uuid","type":"string"},"role":{"enum":["BASE","PURCHASE","SALE","PRODUCTION"],"type":"string"},"scope_id":{"format":"uuid","type":"string"},"supersedes_version_id":{"format":"uuid","type":"string"},"unit_id":{"format":"uuid","type":"string"},"variant_id":{"format":"uuid","type":"string"}},"required":["definition_kind","entity_id","scope_id","expected_subject_version","policy_version_id","policy_digest","review_binding_id","definition_artifact_id","definition_digest","effective_from","item_id","unit_id","role","edges"],"type":"object"}$s$::jsonb)
        WHEN 'formula_ref' THEN jsonb_build_object('status','HELD','reason','FORMULA_REF_SCHEMA_ABSENT','schema_version',NULL,
            'member','cp0025/master/configuration/02_CONFIGURATION_FAMILY_VERSION_CONTRACTS.json','pointer','/records/37',
            'note','report.metric: typed_binding.typed_rule_family null, parameter_schema null, BLUEPRINT_BINDING_DEFINED; ACTUAL CONSUMPTION NOT RUN')
        ELSE NULL END
$f$;

-- 065 body + the formula_version_ref dispatch (the TRADE / UNIT branches unchanged)
CREATE OR REPLACE FUNCTION pol.typed_definition_violation(p_family text, d jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE src jsonb := pol.definition_family_source(p_family); r text; digits boolean; lim int; sl int4range[]; i int; j int;
BEGIN
    IF p_family = 'formula_version_ref' THEN RETURN pol.tracking_manifest_violation(d); END IF;   -- HW3 (TR-02): the manifest validator
    IF src IS NULL OR src->>'status' IS DISTINCT FROM 'SOURCE_PINNED' THEN RETURN 'family_not_admitted'; END IF;
    r := pol.typed_schema_violation(src->'schema', d, '');
    IF r IS NOT NULL THEN RETURN r; END IF;
    IF p_family IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD') THEN
        IF d ? 'valid_to' AND (d->>'valid_to')::timestamptz <= (d->>'valid_from')::timestamptz THEN RETURN 'interval_rule'; END IF;
    END IF;
    IF p_family = 'TRADE_SCAN_SCHEME' THEN
        -- numeric character set for variable modes and the check digit; the prefix in the declared character set
        digits := d->>'character_set' = 'ASCII_DIGITS';
        IF (d->>'mode' <> 'FIXED_PACKAGE' AND NOT digits) OR (d->>'check_algorithm' = 'GTIN_MOD10' AND NOT digits)
           OR (digits AND (d->>'prefix') COLLATE "C" !~ '^[0-9]+$') OR (NOT digits AND (d->>'prefix') COLLATE "C" !~ '^[!-~]+$') THEN
            RETURN 'charset_rule'; END IF;
        -- prefix, identity and value slices inside the token (the GTIN check digit position excluded) and pairwise disjoint
        lim := (d->>'token_length')::int - CASE WHEN d->>'check_algorithm' = 'GTIN_MOD10' THEN 1 ELSE 0 END;
        sl := ARRAY[int4range(0, char_length(d->>'prefix')),
                    int4range((d->>'identity_start')::int, (d->>'identity_start')::int + (d->>'identity_length')::int)];
        IF d ? 'value_start' THEN sl := sl || int4range((d->>'value_start')::int, (d->>'value_start')::int + (d->>'value_length')::int); END IF;
        FOR i IN 1..array_length(sl,1) LOOP
            IF upper(sl[i]) > lim THEN RETURN 'slice_rule'; END IF;
            FOR j IN i+1..array_length(sl,1) LOOP IF sl[i] && sl[j] THEN RETURN 'slice_rule'; END IF; END LOOP;
        END LOOP;
    ELSIF p_family = 'UNIT_AND_ALIASES' THEN
        IF (d #>> '{definition,precision}')::numeric > 12 THEN RETURN 'range:definition.precision'; END IF;
        IF lower(d->>'entity_id') <> lower(d->>'unit_id') OR lower(d #>> '{definition,unit_id}') <> lower(d->>'unit_id') THEN RETURN 'unit_identity_rule'; END IF;
        IF (SELECT count(DISTINCT (a->>'namespace', a->>'normalized_key')) FROM jsonb_array_elements(d->'aliases') a) <> jsonb_array_length(d->'aliases') THEN
            RETURN 'alias_ambiguous'; END IF;
    ELSIF p_family = 'UNIT_ROLE_AND_PACKAGE' THEN
        IF lower(d->>'entity_id') <> lower(d->>'item_id') THEN RETURN 'item_identity_rule'; END IF;
        IF (d ? 'barcode_scheme') <> (d ? 'barcode_normalized_key') THEN RETURN 'barcode_pair_rule'; END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements(d->'edges') e WHERE lower(e->>'parent_version_id') = lower(e->>'child_version_id'))
           OR (SELECT count(DISTINCT (lower(e->>'parent_version_id'), lower(e->>'child_version_id'))) FROM jsonb_array_elements(d->'edges') e) <> jsonb_array_length(d->'edges')
           OR EXISTS (WITH RECURSIVE g AS (SELECT lower(e->>'parent_version_id') p, lower(e->>'child_version_id') c FROM jsonb_array_elements(d->'edges') e),
                      walk(s, n) AS (SELECT p, c FROM g UNION SELECT w.s, g.c FROM walk w JOIN g ON g.p = w.n)
                      SELECT FROM walk WHERE s = n) THEN
            RETURN 'edge_rule'; END IF;
    END IF;
    RETURN NULL;
END $$;

-- 065 body + formula_version_ref (the definition key is the model key)
CREATE OR REPLACE FUNCTION pol.typed_definition_key(p_family text, d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family WHEN 'TRADE_SCAN_SCHEME' THEN d->>'scheme_key' WHEN 'TRADE_MEASUREMENT_METHOD' THEN d->>'method_key'
        WHEN 'UNIT_AND_ALIASES' THEN lower(d->>'unit_id') WHEN 'UNIT_ROLE_AND_PACKAGE' THEN lower(d->>'item_id')||':'||(d->>'role')
        WHEN 'formula_version_ref' THEN d->>'model_key' END
$$;

-- 065 body (053 bodies + the typed branch; K-3 E -> F -> HW1 -> HW3) with formula_version_ref in the typed family list
CREATE OR REPLACE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle');
        typed boolean;
BEGIN
    typed := NOT native AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
             AND EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='NONMONETARY');
    IF NOT native AND NOT typed AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='MONETARY') THEN
        RAISE EXCEPTION 'qualified native POL writer unavailable for this action' USING ERRCODE='55000';
    END IF;
    IF NEW.version<>1 OR NEW.state NOT IN ('SUBMITTED','PENDING') OR NEW.updated_at<>NEW.created_at OR NEW.created_at>clock_timestamp() THEN
        RAISE EXCEPTION 'a new request must be version 1, SUBMITTED/PENDING and not future-dated' USING ERRCODE='23514';
    END IF;
    IF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'method_version_ref' THEN
        -- 053 (FND-B02-20): the method_version_ref family, only under the live synthetic isolation marker (B-2), with exactly its typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','action_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','action_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'action_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'version_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'action_key')+1) COLLATE "C" <> ((NEW.payload->>'action_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'action_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR (NEW.payload->>'schema_version') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a method_version_ref RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref') THEN
        -- 065 (HW1, MC04 Q1/Q2 s2): the four typed families, only under the live synthetic isolation marker, with exactly their typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2)', NEW.payload->>'family_key' USING ERRCODE='55000';
        END IF;
        IF pol.typed_definition_admission(NEW.payload->>'family_key') IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the % family is not admitted (MC04 combined ruling 2026-12-11 s5.2)', NEW.payload->>'family_key' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'definition_key') COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+1) COLLATE "C" <> ((NEW.payload->>'definition_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR NEW.payload->>'schema_version' IS DISTINCT FROM pol.definition_family_source(NEW.payload->>'family_key')->>'schema_version'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed definition RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL' OR (NEW.payload->>'definition_hash') IS NULL
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='PublishPolicy' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL'
           OR (NEW.payload->>'definition_hash') IS NULL OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'rule_definition_id') IS NULL OR (NEW.payload->>'rule_definition_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'proof_id') IS NULL OR (NEW.payload->>'proof_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'policy_kind') IS NULL OR (NEW.payload->>'policy_kind') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'effective_from') IS NULL
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'PublishPolicy request requires the APPROVAL family, definition, rule definition, proof, kind, start and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='ConfigureSupportLifecycle' THEN
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' OR NOT (NEW.payload ?& ARRAY['family_key','suspension_mode'])
           OR NEW.payload - ARRAY['family_key','suspension_mode','prior_setting_id'] <> '{}'::jsonb
           OR NEW.payload->>'family_key' IS DISTINCT FROM 'SUPPORT_LIFECYCLE'
           OR coalesce(NEW.payload->>'suspension_mode','') NOT IN ('REVERSIBLE','TERMINAL')
           OR (NEW.payload ? 'prior_setting_id' AND (jsonb_typeof(NEW.payload->'prior_setting_id') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'prior_setting_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
           OR NOT EXISTS (SELECT 1 FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.scope_id AND s.scope_kind='TENANT')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'ConfigureSupportLifecycle request requires exactly the SUPPORT_LIFECYCLE family, a mode, the prior setting, the tenant root and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF typed THEN
        -- exactly the typed family: target payload, reason (not blank), evidence (unique uuids), optional source version; NO amount/currency
        IF NOT (NEW.payload ?& ARRAY['family_key','action_key','requested_payload','reason','evidence_ids'])
           OR NEW.payload - ARRAY['family_key','action_key','requested_payload','reason','evidence_ids','source_expected_version'] <> '{}'::jsonb
           OR NEW.payload->>'action_key' IS DISTINCT FROM NEW.action_key
           OR jsonb_typeof(NEW.payload->'requested_payload') IS DISTINCT FROM 'object' OR octet_length((NEW.payload->'requested_payload')::text) > 65536
           OR jsonb_typeof(NEW.payload->'reason') IS DISTINCT FROM 'string' OR char_length(NEW.payload->>'reason') NOT BETWEEN 1 AND 4000
           OR (NEW.payload->>'reason') !~ '[^[:space:]]'
           OR jsonb_typeof(NEW.payload->'evidence_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.payload->'evidence_ids') > 1000
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.payload->'evidence_ids') e
                       WHERE jsonb_typeof(e) IS DISTINCT FROM 'string' OR (e#>>'{}') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           OR (SELECT count(DISTINCT e) FROM jsonb_array_elements(NEW.payload->'evidence_ids') e) <> jsonb_array_length(NEW.payload->'evidence_ids')
           OR (NEW.payload ? 'source_expected_version' AND (jsonb_typeof(NEW.payload->'source_expected_version') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'source_expected_version') COLLATE "C" !~ '^(0|[1-9][0-9]{0,18})$'))
           OR EXISTS (SELECT 1 FROM iam.grantable_action g WHERE g.action_key=NEW.action_key AND g.subject_kind<>'NONMONETARY')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NOT native THEN
        IF (NEW.payload->>'amount') IS NULL OR (NEW.payload->>'amount') COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$'
           OR (NEW.payload->>'currency') IS NULL OR (NEW.payload->>'currency') COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
           OR (NEW.payload->>'effect_digest') IS NULL OR (NEW.payload->>'effect_digest') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'an effect approval request requires the exact amount, currency, effect digest and the requester''s current authority for the action' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- 065 body with formula_version_ref in the typed family list (K-3 F -> HW1 -> HW3)
CREATE OR REPLACE FUNCTION pol.require_native_definition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        tf boolean := NEW.family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref');
BEGIN
    IF NEW.family_key NOT IN ('APPROVAL','method_version_ref') AND NOT tf THEN
        RAISE EXCEPTION 'qualified native definition writer unavailable for this family' USING ERRCODE='55000';
    END IF;
    IF NEW.family_key='method_version_ref' THEN   -- 053 (FND-B02-20): only the native writer, only under the live synthetic isolation marker (B-2)
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'method_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000';
        END IF;
    END IF;
    IF tf THEN   -- 065 (HW1): the same boundary for the four typed families
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'typed_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2)', NEW.family_key USING ERRCODE='55000';
        END IF;
        IF pol.typed_definition_admission(NEW.family_key) IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the % family is not admitted (MC04 combined ruling 2026-12-11 s5.2)', NEW.family_key USING ERRCODE='55000';
        END IF;
    END IF;
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=d.stage_assignment_id;
    IF d.id IS NULL OR r.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>NEW.scope_id
       OR r.payload->>'family_key' IS DISTINCT FROM NEW.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM NEW.definition_hash
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.registered_definition o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id) THEN
        RAISE EXCEPTION 'definition registration requires an approved, independently reviewed RegisterRuleDefinition request for exactly this definition' USING ERRCODE='23514';
    END IF;
    IF NEW.family_key='method_version_ref' AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text
       OR pol.capability_reconciliation(r.payload->>'action_key') IS DISTINCT FROM 'RECONCILED') THEN
        RAISE EXCEPTION 'a method_version_ref definition requires exactly the reviewed version, schema and artifact, an ordinary review route and a reconciled synthetic capability' USING ERRCODE='23514';
    END IF;
    IF tf AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text
       OR NEW.schema_version IS DISTINCT FROM pol.definition_family_source(NEW.family_key)->>'schema_version') THEN
        RAISE EXCEPTION 'a typed definition requires exactly the reviewed version, pinned schema and artifact and an ordinary review route' USING ERRCODE='23514';
    END IF;
    IF s.genesis_route_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||s.genesis_route_id,0));
        SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=s.genesis_route_id;
        IF g.id IS NULL OR g.scope_id<>NEW.scope_id OR g.family_key<>NEW.family_key OR g.definition_hash::text<>NEW.definition_hash
           OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN'
           OR EXISTS (SELECT 1 FROM pol.registered_definition o WHERE o.tenant_id=NEW.tenant_id AND o.scope_id=NEW.scope_id AND o.family_key=NEW.family_key) THEN
            RAISE EXCEPTION 'genesis definition requires an OPEN route for exactly this scope, family and hash and no prior definition' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

ALTER TABLE pol.typed_definition_command DROP CONSTRAINT typed_definition_command_family_key_check;
ALTER TABLE pol.typed_definition_command ADD CONSTRAINT typed_definition_command_family_key_check
    CHECK (family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref'));

-- ---------------------------------------------------------------- 3. TR-06 C/8 EnableTracking: the single chain admission point and the plug points
-- NULL means admitted. Shipped: the exact 055 hold for EnableTracking. A later forward migration (K-3 may_replace) admits it by replacing
-- exactly this function once TR-01..TR-08 are at (synthetic) PASS per the MC04 ruling. STABLE (see pol.tracking_manifest_supplied).
CREATE FUNCTION pol.tracking_chain_admission(p_step text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_step
        WHEN 'EnableTracking' THEN 'PREVIEW_CHAIN_HELD: EnableTracking commit; re-entry before B04 admission (B04 stock lot and expiry stand on it): TR-01..TR-08 of mc04_rulings_2026_12_08'
        ELSE 'UNKNOWN_TRACKING_CHAIN_STEP: only EnableTracking has a commit path here' END
$$;

-- "Mandatory posting/custody cannot disable" (C/8 guard): is the dimension mandatory under the native legal / stock policy of the scope at the
-- instant? MANDATORY / NOT_MANDATORY / UNKNOWN. Shipped: UNKNOWN for every input (the mandatory policy source is absent: 055
-- TRACKING_MANDATORY_SOURCE_ABSENT). The plug point a later forward migration replaces with the MC04-supplied source or a SYNTHETIC-default
-- setting (CR-OWNER-SYNTHETIC-COMPLETE).
CREATE FUNCTION pol.tracking_mandatory_source(p_tenant uuid, p_scope uuid, p_dimension text, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT 'UNKNOWN'::text
$$;

-- the RegisteredTarget hash a preview of this EnableTracking request carries (target_payload_hash): the normalized C/8 request without
-- expected_version (lower-case UUIDs, the effective instant in the 038 instant text, the SCOPE selector)
CREATE FUNCTION pol.enable_tracking_target_hash(p_tenant uuid, q jsonb) RETURNS char(64)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','EnableTracking','tenant_id',lower(p_tenant::text),'scope_id',lower(q->>'scope_id'),
        'dimension',q->>'dimension','mode',q->>'mode','effective_from',api._instant((q->>'effective_from')::timestamptz),
        'policy_version_id',lower(q->>'policy_version_id'),'selector_kind','SCOPE'))
$$;

-- 055 guard + the native writer of pol.tracking_version (the other seven G tables keep the 055 hold)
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
    RAISE EXCEPTION 'HELD: %.% has no producer in 055 (slice G); its writer opens only with its own re-entry', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE='55000';
END $$;

-- C/8 EnableTracking (055 validation and selector holds unchanged; then the chain admission point; then the commit)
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
    SELECT x.id, x.coverage_state, x.policy_digest INTO pr FROM sim.impact_preview x
     WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.target_action_key='EnableTracking' AND x.target_payload_hash=th AND x.expires_at>clock_timestamp()
     ORDER BY x.created_at DESC, x.id LIMIT 1;
    IF pr.id IS NULL THEN RAISE EXCEPTION 'tracking_preview_required' USING ERRCODE='23514'; END IF;
    IF pr.policy_digest::text IS DISTINCT FROM pv.definition_hash THEN RAISE EXCEPTION 'tracking_preview_policy_mismatch' USING ERRCODE='23514'; END IF;
    IF pr.coverage_state = 'UNKNOWN' THEN RAISE EXCEPTION 'tracking_preview_coverage_unknown' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- 4. registry (K-5), owners, grants and the native writer's row privilege
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('EnableTracking','MANDATORY','{enable_tracking}','067','B03 HW3: C/8 EnableTracking commit path behind pol.tracking_chain_admission (HELD as shipped)');
GRANT INSERT ON pol.tracking_version TO c10_definer;
CREATE POLICY c10_definer_insert ON pol.tracking_version FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
REVOKE ALL ON FUNCTION pol.tracking_manifest_supplied(), pol.tracking_manifest_resolved(), pol.tracking_manifest_violation(jsonb),
    pol.tracking_chain_admission(text), pol.tracking_mandatory_source(uuid,uuid,text,timestamptz), pol.enable_tracking_target_hash(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.tracking_manifest_supplied(), pol.tracking_manifest_resolved(), pol.tracking_manifest_violation(jsonb),
    pol.tracking_chain_admission(text), pol.tracking_mandatory_source(uuid,uuid,text,timestamptz), pol.enable_tracking_target_hash(uuid,jsonb) TO c10_definer;
