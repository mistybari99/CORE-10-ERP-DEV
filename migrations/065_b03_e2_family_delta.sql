-- B03 held work HW1, migration 065 (final number; K-3 slice HW1), integrated by the Lead (CLAUDE-B02-LEAD-01) on claude/b03-hw1-065 from the
-- b03/held-work HW1 handoff (0ea01b7). No family admitted (see ADMISSION below).
-- Sources: MC04 Q1/Q2 ruling (Drive 1RD7w8piDh-rrr5JO5PpPiGJCQ3gz9zgS4KfuJ4TkiFU) s2.1-2.4: E-2 ACCEPT-MODIFIED, exactly the five-family
-- whitelist, the native chain C/301 -> C/299 -> POL review -> C/278, the K-3 handover of the POL functions 053 owns; MC04 combined ruling
-- MC04-COMBINED-B03EXIT-B04-20261211 (Drive 1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY) s5.1-5.3: the bounded E-2 predecessor bridge,
-- "Do not register all by default", each family only after its schema/version/handler/consumer proof, B04 needs only the TR-qualified
-- subset; foundation-style re-entry record B03-PRE-B04-E2-TR (governance/B03-PRE-B04-E2-TR.json; FND-B02-23 / C029 / AP03,
-- C10-DEC-0015 AP06-D2 / AP07-D2, RD-029 / RD-030).
-- Exact schemas (pinned in pol.definition_family_source, member sha256 + JSON pointer + canonical schema sha256):
--   TRADE_SCAN_SCHEME / TRADE_MEASUREMENT_METHOD: R02 master/effective/work/integration/18_EFFECTIVE_STORAGE_AND_DEFINITIONS.json
--     /typed_definitions/2|3/parameters_schema ("Artifact bytes must validate against exact parameters_schema; digest from bytes").
--   UNIT_AND_ALIASES / UNIT_ROLE_AND_PACKAGE: CP0025 master/integration/BLC02F/CP0021/02_NATIVE_CONTRACTS.json
--     /contracts/UNIT_PUBLISH/request_schema/oneOf/0|1 (UNIT_PUBLISH 0.1-cp0021-selected-design: "MDM unit presentation or package revision
--     only, using POL /278 to certify the typed selection under the existing family").
--   formula_ref: HELD. The only Master record for it (CP0025 configuration/02 /records/37, report.metric) has typed_rule_family null and
--     parameter_schema null ("ACTUAL CONSUMPTION NOT RUN"); MC04 forbids invented schemas, so it stays refused 55000 FORMULA_REF_SCHEMA_ABSENT.
--
-- ADMISSION: none. pol.typed_definition_admission is the single admission point and returns the HELD reason for all five families
-- (no consumer is proven; combined ruling s5.2): C/301, the request, the register and both guards refuse 55000 before any write. The
-- machinery below is the prepared E-2 registry and writer guard; its positive chains are proven only in the HW1 suite's re-entry
-- rehearsal (a disposable database whose owner replaces the admission function, exactly as a later forward migration would).
-- What HW1 builds (synthetic isolation only, like 053 B-2; no consumer, no grant, no activation, no effect):
--   * the RULE_DEFINITION target allowlist of ops.evidence_intent and pol.valid_definition_family gain the two CP0021 UNIT families with
--     exactly their schema version (TRADE pairs were already in 011 / 013);
--   * pol.definition_family_source (immutable pins), pol.typed_schema_violation (an interpreter of exactly the JSON-schema keywords the four
--     pinned schemas use), pol.typed_definition_violation (schema + the source rules: TRADE slices / charset / check digit / interval, UNIT
--     identity, precision <= 12 (MC04), alias uniqueness (AMBIGUOUS_UNIT_ALIAS), barcode pair both-or-neither, acyclic package edges);
--   * C/301 api.open_evidence_intent (058, S1): a family opens an intent only once admitted and only under the live synthetic marker;
--   * C/278 RegisterRuleDefinition for the four families: overloads of the 053 producers (one C/278 producer, K-5 handlers unchanged):
--     api.request_method_definition(+family, definition key) and api.register_method_definition(+family); support table
--     pol.typed_definition_command (idempotency, marker); pol.require_native_request (E 052 -> F 053 -> HW1) and pol.require_native_definition
--     (F 053 -> HW1) gain the typed branch; every other family and action is unchanged;
--   * UNIT documents carry the UNIT_PUBLISH request without its seven chain-bound fields (policy_version_id, policy_digest, review_binding_id,
--     definition_artifact_id, definition_digest, effective_from, effective_to): the chain binds them (review route policy, review binding,
--     artifact, digest, registration interval) and the full composed request is validated against the exact schema at request and at register;
--   * HELD inside the delta: variant_id (VARIANT_BRANCH_HELD, no variant producer, C032), supersedes_version_id (SUPERSESSION_HELD), C/299
--     public route (K-1 HELD 058; the evidence pair stays a synthetic fixture until its own successor admission), formula_ref.
-- K-3 (slice HW1): replaces api.open_evidence_intent (058, unlisted), pol.valid_definition_family (013, unlisted),
-- pol.require_native_request (handover chain E -> F -> HW1, gate patch), pol.require_native_definition (handover F -> HW1); adds overloads of
-- api.request_method_definition / api.register_method_definition (053, unlisted names).

DO $$ BEGIN
    IF to_regprocedure('api.request_method_definition(text,uuid,uuid,text,text,text,uuid,text,uuid,timestamptz,text)') IS NULL
       OR to_regprocedure('api.open_evidence_intent(text,uuid,jsonb,text)') IS NULL OR to_regclass('mdm.item') IS NULL OR to_regclass('mdm.unit') IS NULL
       OR to_regclass('pol.method_definition_command') IS NULL THEN
        RAISE EXCEPTION '065 requires 053, 058, 061 and 062' USING ERRCODE='55000'; END IF;
    IF to_regclass('pol.typed_definition_command') IS NOT NULL OR to_regprocedure('pol.definition_family_source(text)') IS NOT NULL THEN
        RAISE EXCEPTION '065 expects no HW1 object before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. allowlists: the two CP0021 UNIT families (exact schema version)
ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_check;
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_check CHECK(intent_kind <> 'RULE_DEFINITION' OR target_key IN (
   'account_definition_ref','accrual_rule_ref','basis_version_ref','calibration_ref',
   'capital_basis_ref','carry_rule_ref','carryover_rule_ref','competency_profile_ref','component_ref',
   'condition_ref','deduction_rule_id','definition_version_id','definition_version_ref','filter_version_id',
   'formula_ref','formula_version_ref','holiday_dates_ref','interval_rule_ref','leave_type_ref',
   'marketing_rule_id','method_ref','method_version_id','method_version_ref','modifier_ref','modifier_version_id',
   'rate_rule_id','recovery_rule_ref','restriction_version_id','role_ref','royalty_rule_id','segment_version_ref',
   'share_basis_ref','sla_version_id','task_template_ref','title_rule_ref','valuation_ref','version_ref',
   'warranty_ref','weekly_off_ref','APPROVAL','PUR_ACCEPTANCE_METHOD','COMPETENCY_POLICY',
   'TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','CAMPAIGN_ATTRIBUTION_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE'));

-- 013 body + the two UNIT pairs
CREATE OR REPLACE FUNCTION pol.valid_definition_family(family text, schema_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
    SELECT schema_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND (
        family IN ('account_definition_ref','accrual_rule_ref','basis_version_ref','calibration_ref',
            'capital_basis_ref','carry_rule_ref','carryover_rule_ref','competency_profile_ref',
            'component_ref','condition_ref','deduction_rule_id','definition_version_id',
            'definition_version_ref','filter_version_id','formula_ref','formula_version_ref',
            'holiday_dates_ref','interval_rule_ref','leave_type_ref','marketing_rule_id','method_ref',
            'method_version_id','method_version_ref','modifier_ref','modifier_version_id',
            'rate_rule_id','recovery_rule_ref','restriction_version_id','role_ref','royalty_rule_id',
            'segment_version_ref','share_basis_ref','sla_version_id','task_template_ref','title_rule_ref',
            'valuation_ref','version_ref','warranty_ref','weekly_off_ref','APPROVAL')
        OR (family, schema_key) IN (
            ('PUR_ACCEPTANCE_METHOD','0.1-cp0024-r2-design-pur_acceptance_method'),
            ('COMPETENCY_POLICY','0.1-cp0024-r2-design-competency_policy-duty_designation'),
            ('COMPETENCY_POLICY','0.2-d07-design-competency_policy-duty_designation'),
            ('COMPETENCY_POLICY','1-fmc-practical-qualification-design'),
            ('TRADE_SCAN_SCHEME','0.1-cp0024-r2-design-trade_scan_scheme'),
            ('TRADE_MEASUREMENT_METHOD','0.1-cp0024-r2-design-trade_measurement_method'),
            ('CAMPAIGN_ATTRIBUTION_METHOD','0.1-cp0024-r2-design-campaign_attribution_method'),
            ('UNIT_AND_ALIASES','0.1-cp0021-selected-design'),
            ('UNIT_ROLE_AND_PACKAGE','0.1-cp0021-selected-design'))
    )
$function$;

-- ---------------------------------------------------------------- 2. source pins (immutable code; no table, no writer)
CREATE FUNCTION pol.definition_family_source(p_family text) RETURNS jsonb
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
    SELECT CASE p_family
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

-- ---------------------------------------------------------------- 3. the exact schema interpreter and the source rules
-- Interprets exactly the keywords the four pinned schemas use: type (object/string/integer/boolean/array), properties, required,
-- additionalProperties false, const, enum, minLength/maxLength, pattern, format uuid/date-time, minimum/maximum, items, minItems/maxItems,
-- allOf [if {properties const, required} then {required, not anyOf required}]. Returns the first violation (code:path) or NULL.
CREATE FUNCTION pol.typed_schema_violation(s jsonb, v jsonb, p text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE k text; r text; e jsonb; c jsonb; x text; t text := s->>'type'; pre text := CASE WHEN p='' THEN '' ELSE p||'.' END;
BEGIN
    IF s IS NULL THEN RETURN 'unknown_property:'||p; END IF;
    IF s ? 'const' THEN RETURN CASE WHEN v IS DISTINCT FROM s->'const' THEN 'const:'||p END; END IF;
    IF t='object' THEN
        IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN 'type:'||p; END IF;
        IF s->'additionalProperties' = 'false'::jsonb THEN
            SELECT min(y COLLATE "C") INTO k FROM jsonb_object_keys(v) y WHERE NOT coalesce(s->'properties','{}'::jsonb) ? y;
            IF k IS NOT NULL THEN RETURN 'unknown_property:'||pre||k; END IF;
        END IF;
        FOR k IN SELECT y FROM jsonb_array_elements_text(coalesce(s->'required','[]'::jsonb)) WITH ORDINALITY AS a(y,i) ORDER BY i LOOP
            IF NOT v ? k THEN RETURN 'missing:'||pre||k; END IF;
        END LOOP;
        FOR k IN SELECT y FROM jsonb_object_keys(v) y ORDER BY y COLLATE "C" LOOP
            r := pol.typed_schema_violation(s->'properties'->k, v->k, pre||k);
            IF r IS NOT NULL THEN RETURN r; END IF;
        END LOOP;
        FOR c IN SELECT y FROM jsonb_array_elements(coalesce(s->'allOf','[]'::jsonb)) WITH ORDINALITY AS a(y,i) ORDER BY i LOOP
            IF NOT EXISTS (SELECT FROM jsonb_array_elements_text(coalesce(c->'if'->'required','[]'::jsonb)) y WHERE NOT v ? y)
               AND NOT EXISTS (SELECT FROM jsonb_each(coalesce(c->'if'->'properties','{}'::jsonb)) q WHERE q.value ? 'const' AND v->q.key IS DISTINCT FROM q.value->'const') THEN
                IF EXISTS (SELECT FROM jsonb_array_elements_text(coalesce(c->'then'->'required','[]'::jsonb)) y WHERE NOT v ? y)
                   OR EXISTS (SELECT FROM jsonb_array_elements(coalesce(c->'then'->'not'->'anyOf','[]'::jsonb)) a
                               WHERE NOT EXISTS (SELECT FROM jsonb_array_elements_text(a->'required') y WHERE NOT v ? y)) THEN
                    RETURN 'mode_rule:'||coalesce((SELECT q.value->>'const' FROM jsonb_each(c->'if'->'properties') q WHERE q.value ? 'const' ORDER BY q.key LIMIT 1),p);
                END IF;
            END IF;
        END LOOP;
        RETURN NULL;
    ELSIF t='string' THEN
        IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN 'type:'||p; END IF;
        x := v #>> '{}';
        IF s ? 'enum' AND NOT (s->'enum') @> jsonb_build_array(v) THEN RETURN 'enum:'||p; END IF;
        IF (s ? 'minLength' AND char_length(x) < (s->>'minLength')::int) OR (s ? 'maxLength' AND char_length(x) > (s->>'maxLength')::int) THEN RETURN 'length:'||p; END IF;
        IF s ? 'pattern' AND x COLLATE "C" !~ (s->>'pattern') THEN RETURN 'pattern:'||p; END IF;
        IF s->>'format' = 'uuid' AND x COLLATE "C" !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RETURN 'format:'||p; END IF;
        IF s->>'format' = 'date-time' THEN
            IF x COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RETURN 'format:'||p; END IF;
            BEGIN PERFORM x::timestamptz; EXCEPTION WHEN others THEN RETURN 'format:'||p; END;
        END IF;
        RETURN NULL;
    ELSIF t='integer' THEN
        IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) THEN RETURN 'type:'||p; END IF;
        IF (s ? 'minimum' AND (v #>> '{}')::numeric < (s->>'minimum')::numeric) OR (s ? 'maximum' AND (v #>> '{}')::numeric > (s->>'maximum')::numeric) THEN RETURN 'range:'||p; END IF;
        RETURN NULL;
    ELSIF t='boolean' THEN
        RETURN CASE WHEN jsonb_typeof(v) IS DISTINCT FROM 'boolean' THEN 'type:'||p END;
    ELSIF t='array' THEN
        IF jsonb_typeof(v) IS DISTINCT FROM 'array' THEN RETURN 'type:'||p; END IF;
        IF (s ? 'minItems' AND jsonb_array_length(v) < (s->>'minItems')::int) OR (s ? 'maxItems' AND jsonb_array_length(v) > (s->>'maxItems')::int) THEN RETURN 'length:'||p; END IF;
        FOR e IN SELECT y FROM jsonb_array_elements(v) WITH ORDINALITY AS a(y,i) ORDER BY i LOOP
            r := pol.typed_schema_violation(s->'items', e, p);
            IF r IS NOT NULL THEN RETURN r; END IF;
        END LOOP;
        RETURN NULL;
    END IF;
    -- fails closed only on a missing or unknown `type` (a schema without const); an unknown keyword inside a known type is ignored, which
    -- is safe only because the four schemas are pinned (pol.definition_family_source: canonical sha256) and use exactly the keywords above
    RETURN 'schema_keyword_unsupported:'||p;
END $$;

-- the schema, then the source rules of each family (rules text: 18_EFFECTIVE typed_definitions[2|3].rules; UNIT_PUBLISH runtime_acceptance;
-- MC04 Q1/Q2 s2.2 precision <= 12). Returns the first violation or NULL; formula_ref and every other family: family_not_admitted.
CREATE FUNCTION pol.typed_definition_violation(p_family text, d jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE src jsonb := pol.definition_family_source(p_family); r text; digits boolean; lim int; sl int4range[]; i int; j int;
BEGIN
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

-- the definition key a document is registered under (version_key = definition key || '/' || n)
CREATE FUNCTION pol.typed_definition_key(p_family text, d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family WHEN 'TRADE_SCAN_SCHEME' THEN d->>'scheme_key' WHEN 'TRADE_MEASUREMENT_METHOD' THEN d->>'method_key'
        WHEN 'UNIT_AND_ALIASES' THEN lower(d->>'unit_id') WHEN 'UNIT_ROLE_AND_PACKAGE' THEN lower(d->>'item_id')||':'||(d->>'role') END
$$;

-- the full UNIT_PUBLISH request: the document plus the seven chain-bound envelope fields (TRADE documents are their own parameters)
CREATE FUNCTION pol.typed_definition_document(p_family text, body jsonb, p_policy uuid, p_policy_digest text, p_review_binding uuid,
    p_artifact uuid, p_digest text, p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE k text; ts constant text := 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
BEGIN
    IF p_family NOT IN ('UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') THEN RETURN body; END IF;
    SELECT min(y) INTO k FROM unnest(ARRAY['policy_version_id','policy_digest','review_binding_id','definition_artifact_id','definition_digest',
        'effective_from','effective_to']) y WHERE body ? y;
    IF k IS NOT NULL THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: chain_bound:%', k USING ERRCODE='23514'; END IF;
    RETURN body || jsonb_build_object('policy_version_id', p_policy::text, 'policy_digest', p_policy_digest,
        -- the zero UUID is a validation-only placeholder (the request is validated before its review binding exists); it is never stored:
        -- the stored request binds no envelope, and register composes the document again with the real review binding
        'review_binding_id', coalesce(p_review_binding, '00000000-0000-4000-8000-000000000000'::uuid)::text,
        'definition_artifact_id', p_artifact::text, 'definition_digest', p_digest,
        'effective_from', to_char(coalesce(p_from, clock_timestamp()) AT TIME ZONE 'UTC', ts))
        || CASE WHEN p_to IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('effective_to', to_char(p_to AT TIME ZONE 'UTC', ts)) END;
END $$;

-- Family admission (MC04 combined ruling MC04-COMBINED-B03EXIT-B04-20261211 s5.2): "each individually eligible only after source-certified
-- schema/version/handler/consumer proof. Do not register all by default ... Keep each unneeded or unproved family HELD (document exact due
-- trigger before affected consumer)." The schemas, validators and handler are pinned and tested here; no consumer of any of the four
-- families is proven yet and B04 admission needs only the TR-qualified subset, so this function returns the HELD reason for every family.
-- It is the single admission point: a later forward migration admits one family by replacing it (K-3 HW1 may_replace) once that family's
-- consumer is proven. NULL means admitted; nothing is admitted in 065.
-- IMMUTABLE within one migration state only: never use it in an index, constraint or generated column, because a later migration replaces it.
CREATE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family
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
        ELSE 'UNKNOWN_TYPED_FAMILY: no B03 re-entry; only APPROVAL, method_version_ref and the five typed families formula_ref, TRADE_SCAN_SCHEME, '
            || 'TRADE_MEASUREMENT_METHOD, UNIT_AND_ALIASES and UNIT_ROLE_AND_PACKAGE are known here' END
$$;

-- 55000 holds of the typed producer, before the marker, authority and any write
CREATE FUNCTION pol.require_typed_definition_family(p_family text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE why text := pol.typed_definition_admission(p_family);
BEGIN
    IF why IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterRuleDefinition family %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            coalesce(p_family, 'NULL'), why USING ERRCODE='55000'; END IF;
END $$;

-- native parents of a typed document in the caller's tenant and scope (runs inside the definer producers, RLS tenant set)
CREATE FUNCTION pol.require_typed_definition_parents(p_tenant uuid, p_scope uuid, p_family text, d jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE u mdm.unit;
BEGIN
    IF p_family = 'TRADE_MEASUREMENT_METHOD' AND NOT EXISTS (SELECT FROM mdm.unit x WHERE x.tenant_id=p_tenant AND x.id::text=lower(d->>'unit_id')) THEN
        RAISE EXCEPTION 'typed_definition_parent_unknown' USING ERRCODE='23503'; END IF;
    IF p_family = 'TRADE_SCAN_SCHEME' THEN
        IF d ? 'measure_uom_id' AND NOT EXISTS (SELECT FROM mdm.unit x WHERE x.tenant_id=p_tenant AND x.id::text=lower(d->>'measure_uom_id')) THEN
            RAISE EXCEPTION 'typed_definition_parent_unknown' USING ERRCODE='23503'; END IF;
        IF d ? 'measurement_method_ref' AND NOT EXISTS (SELECT FROM pol.registered_definition x WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,'TRADE_MEASUREMENT_METHOD')
                                                        AND x.id::text=lower(d->>'measurement_method_ref')) THEN
            RAISE EXCEPTION 'typed_definition_parent_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    IF p_family = 'UNIT_AND_ALIASES' THEN
        SELECT * INTO u FROM mdm.unit x WHERE x.tenant_id=p_tenant AND x.id::text=lower(d->>'unit_id');
        IF u.id IS NULL THEN RAISE EXCEPTION 'typed_definition_parent_unknown' USING ERRCODE='23503'; END IF;
        IF u.unit_code <> d #>> '{definition,unit_code}' THEN RAISE EXCEPTION 'typed_definition_parent_mismatch' USING ERRCODE='23514'; END IF;
    END IF;
    IF p_family = 'UNIT_ROLE_AND_PACKAGE' THEN
        IF NOT EXISTS (SELECT FROM mdm.item x WHERE x.tenant_id=p_tenant AND x.id::text=lower(d->>'item_id'))
           OR NOT EXISTS (SELECT FROM mdm.unit x WHERE x.tenant_id=p_tenant AND x.id::text=lower(d->>'unit_id'))
           OR EXISTS (SELECT FROM jsonb_array_elements(d->'edges') e, LATERAL (VALUES (lower(e->>'parent_version_id')), (lower(e->>'child_version_id'))) AS v(id)
                       WHERE NOT EXISTS (SELECT FROM pol.registered_definition x JOIN ops.evidence_artifact a ON (a.tenant_id,a.id)=(x.tenant_id,x.definition_artifact_id)
                                         WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,'UNIT_AND_ALIASES')
                                           AND lower(convert_from(a.object_bytes,'UTF8')::jsonb #>> '{definition,definition_version_id}') = v.id)) THEN
            RAISE EXCEPTION 'typed_definition_parent_unknown' USING ERRCODE='23503'; END IF;
    END IF;
END $$;

-- ---------------------------------------------------------------- 4. C/301 OpenEvidenceIntent (058 body; the RULE_DEFINITION holds change)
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
    -- 2. holds, before authority and admission (D-05)
    IF (q->>'intent_kind') LIKE 'OPENING%' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families goes through the single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref and the four HW1 families are consumed only inside a live synthetic isolation context (053
    -- B-2, 065 HW1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD before authority, like its consumer.
    IF ((q->>'intent_kind') = 'CAPABILITY_BLUEPRINT' OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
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
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry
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

-- ---------------------------------------------------------------- 5. the POL guards (053 bodies + the typed branch; K-3 E -> F -> HW1, F -> HW1)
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
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') THEN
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

-- 053 body + the four typed families: only the native writer, only under the live marker, exactly the reviewed payload, never a genesis route
CREATE OR REPLACE FUNCTION pol.require_native_definition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        tf boolean := NEW.family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE');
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

-- ---------------------------------------------------------------- 6. idempotency, replay and the marker of every typed command
CREATE TABLE pol.typed_definition_command (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    command text NOT NULL CHECK (command IN ('RequestTypedDefinition','RegisterTypedDefinition')),
    family_key text NOT NULL CHECK (family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE')),
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    request_id uuid NOT NULL,
    definition_id uuid,
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id, command, idempotency_key),
    FOREIGN KEY (tenant_id, request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, definition_id) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT,
    CHECK ((command='RegisterTypedDefinition')=(definition_id IS NOT NULL))
);
CREATE INDEX typed_definition_command_actor ON pol.typed_definition_command(actor_id);
CREATE INDEX typed_definition_command_marker ON pol.typed_definition_command(marker_id);
CREATE INDEX typed_definition_command_request ON pol.typed_definition_command(tenant_id, request_id);
CREATE INDEX typed_definition_command_definition ON pol.typed_definition_command(tenant_id, definition_id);
CREATE TRIGGER immutable_typed_definition_command BEFORE UPDATE OR DELETE ON pol.typed_definition_command
    FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_typed_definition_command_truncate BEFORE TRUNCATE ON pol.typed_definition_command
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pol.typed_definition_command ENABLE ROW LEVEL SECURITY;
ALTER TABLE pol.typed_definition_command FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pol.typed_definition_command FROM PUBLIC;
GRANT SELECT, INSERT ON pol.typed_definition_command TO c10_definer;
CREATE POLICY c10_definer_select ON pol.typed_definition_command FOR SELECT TO c10_definer USING (tenant_id=aud.rls_tenant());
CREATE POLICY c10_definer_insert ON pol.typed_definition_command FOR INSERT TO c10_definer
    WITH CHECK (tenant_id=aud.rls_tenant() AND marker_id=sas.live_synthetic_marker());

-- ---------------------------------------------------------------- 7. C/278 for the typed families: request (overload of the 053 producer)
CREATE FUNCTION api.request_method_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_definition_key text, p_version_key text,
    p_schema_version text, p_definition_artifact_id uuid, p_definition_hash text, p_evidence_intent_id uuid, p_review_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, stage_id uuid, required_reviewers integer, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; pl jsonb; h char(64); prior pol.typed_definition_command; ps pol.approval_stage_assignment; src jsonb;
        it ops.evidence_intent; ar ops.evidence_artifact; body jsonb; doc jsonb; v text; rt record; pv pol.policy_version; q integer; o record;
        occ uuid; s bigint; n bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10 (049): the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL OR p_family_key COLLATE "C" !~ pat
       OR p_definition_key IS NULL OR p_definition_key COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
       OR p_version_key IS NULL OR p_version_key COLLATE "C" !~ pat
       OR left(p_version_key, char_length(p_definition_key)+1) COLLATE "C" <> (p_definition_key||'/') COLLATE "C"
       OR substr(p_version_key, char_length(p_definition_key)+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
       OR p_schema_version IS NULL OR p_schema_version COLLATE "C" !~ pat OR p_definition_artifact_id IS NULL
       OR p_definition_hash IS NULL OR p_definition_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_evidence_intent_id IS NULL
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'typed_definition_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_family(p_family_key);   -- formula_ref and every unlisted family: 55000 before anything else
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2); re-entry B03-PRE-B04-E2-TR: its non-synthetic admission (B03 admission gate, consumer proof, MC04)', p_family_key USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');   -- actor first: nothing stored is disclosed without authority
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterRuleDefinition' USING ERRCODE='55000'; END IF;
    pl := jsonb_build_object('family_key',p_family_key,'definition_key',p_definition_key,'version_key',p_version_key,'schema_version',p_schema_version,
            'definition_artifact_id',p_definition_artifact_id::text,'definition_hash',p_definition_hash,'evidence_intent_id',p_evidence_intent_id::text);
    h := api._payload_hash(jsonb_build_object('command','RequestTypedDefinition','scope_id',p_scope,'payload',pl,'review_until',api._instant(p_review_until)));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_command:'||p_tenant::text||':RequestTypedDefinition:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.typed_definition_command c WHERE (c.tenant_id,c.command,c.idempotency_key)=(p_tenant,'RequestTypedDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO ps FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.request_id)=(p_tenant,prior.request_id) ORDER BY x.stage_order LIMIT 1;
        RETURN QUERY SELECT prior.request_id, ps.id, ps.required_reviewer_count::integer,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.action_request',prior.request_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    src := pol.definition_family_source(p_family_key);
    IF p_schema_version IS DISTINCT FROM src->>'schema_version' THEN RAISE EXCEPTION 'typed_definition_schema_not_selected' USING ERRCODE='23514'; END IF;
    -- lock order (request and register): the UNIT_AND_ALIASES family lock first, then the definition key lock
    IF p_family_key='UNIT_AND_ALIASES' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_family:'||p_tenant::text||':'||p_family_key, 0)); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition:'||p_tenant::text||':'||p_family_key||':'||p_definition_key, 0));
    IF EXISTS (SELECT FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key,d.version_key)=(p_tenant,p_scope,p_family_key,p_version_key)) THEN
        RAISE EXCEPTION 'typed_definition_version_already_registered' USING ERRCODE='23505'; END IF;
    SELECT * INTO it FROM ops.evidence_intent x WHERE (x.tenant_id,x.id)=(p_tenant,p_evidence_intent_id);
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,p_definition_artifact_id);
    IF it.id IS NULL OR ar.id IS NULL THEN RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF it.scope_id<>p_scope OR it.intent_kind<>'RULE_DEFINITION' OR it.target_key<>p_family_key OR it.version_key IS DISTINCT FROM p_version_key
       OR it.target_digest::text<>p_definition_hash OR it.expires_at<=clock_timestamp()
       OR ar.content_hash::text<>p_definition_hash OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>p_definition_hash
       OR NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                       WHERE pv.tenant_id=p_tenant AND pv.artifact_id=ar.id AND pv.subject_ref=it.id AND ts.rule_definition_intent_id=it.id) THEN
        RAISE EXCEPTION 'typed_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    BEGIN body := convert_from(ar.object_bytes, 'UTF8')::jsonb; EXCEPTION WHEN others THEN body := NULL; END;
    IF body IS NULL OR jsonb_typeof(body) <> 'object' THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: not_object' USING ERRCODE='23514'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, p_definition_hash, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL OR rt.genesis_route_id IS NOT NULL THEN
        RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;   -- a typed definition is never reviewed on an Owner genesis route
    SELECT * INTO pv FROM pol.policy_version x WHERE (x.tenant_id,x.id)=(p_tenant,rt.policy_version_id);
    doc := pol.typed_definition_document(p_family_key, body, rt.policy_version_id, pv.definition_hash, NULL, p_definition_artifact_id, p_definition_hash, NULL, NULL);
    v := pol.typed_definition_violation(p_family_key, doc);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: %', v USING ERRCODE='23514'; END IF;
    IF pol.typed_definition_key(p_family_key, body) IS DISTINCT FROM p_definition_key THEN RAISE EXCEPTION 'typed_definition_key_mismatch' USING ERRCODE='23514'; END IF;
    IF lower(body->>'scope_id') IS DISTINCT FROM p_scope::text THEN RAISE EXCEPTION 'typed_definition_scope_mismatch' USING ERRCODE='23514'; END IF;
    IF body ? 'variant_id' THEN
        RAISE EXCEPTION 'HELD: VARIANT_BRANCH_HELD: UNIT_ROLE_AND_PACKAGE variant_id (mdm.item_variant has no producer in B03, C032); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta' USING ERRCODE='55000'; END IF;
    IF body ? 'supersedes_version_id' THEN
        RAISE EXCEPTION 'HELD: SUPERSESSION_HELD: % supersedes_version_id (prospective supersession of a registered version); re-entry B03-PRE-B04-E2-TR successor: a reviewed supersession rule (UNIT_PUBLISH runtime_acceptance) with its own proof', p_family_key USING ERRCODE='55000'; END IF;
    SELECT count(*) INTO n FROM pol.registered_definition d WHERE (d.tenant_id,d.scope_id,d.family_key)=(p_tenant,p_scope,p_family_key)
       AND left(d.version_key, char_length(p_definition_key)+1) COLLATE "C" = (p_definition_key||'/') COLLATE "C";
    IF p_family_key IN ('UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE') AND ((body->>'expected_subject_version')::bigint <> n
       OR substr(p_version_key, char_length(p_definition_key)+2)::bigint <> n+1) THEN
        RAISE EXCEPTION 'typed_definition_subject_version_stale' USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_parents(p_tenant, p_scope, p_family_key, body);
    q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);   -- M041: derived from the policy, never stated by the client
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    SELECT * INTO o FROM api._open_request(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition', pl, p_review_until, q, rt.policy_version_id, NULL, rt.route_digest);
    SELECT c.occurrence_id INTO occ FROM pol.review_intent_binding b JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(b.tenant_id,b.creation_receipt_id)
     WHERE (b.tenant_id,b.request_id)=(p_tenant,o.request_id);
    INSERT INTO pol.typed_definition_command (id,tenant_id,command,family_key,idempotency_key,payload_hash,actor_id,marker_id,request_id,definition_id,recorded_at)
      VALUES (gen_random_uuid(),p_tenant,'RequestTypedDefinition',p_family_key,p_idempotency_key,h,w.actor_id,mk,o.request_id,NULL,clock_timestamp());
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RegisterRuleDefinition', 'pol.action_request', o.request_id, h);
    RETURN QUERY SELECT o.request_id, o.stage_id, q, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. C/278 for the typed families: register (overload of the 053 producer)
CREATE FUNCTION api.register_method_definition(p_subject text, p_tenant uuid, p_scope uuid, p_family_key text, p_approval_id uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_idempotency_key text)
RETURNS TABLE (definition_id uuid, state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        w record; mk uuid; h char(64); prior pol.typed_definition_command; d pol.review_decision; r pol.action_request; sa pol.approval_stage_assignment;
        pv pol.policy_version; ar ops.evidence_artifact; body jsonb; doc jsonb; v text; dk text; rb uuid; did uuid:=gen_random_uuid(); s bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_scope IS NULL OR p_family_key IS NULL OR p_approval_id IS NULL OR p_effective_from IS NULL OR NOT isfinite(p_effective_from)
       OR (p_effective_to IS NOT NULL AND (NOT isfinite(p_effective_to) OR p_effective_to<=p_effective_from))
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'typed_definition_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_family(p_family_key);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2); re-entry B03-PRE-B04-E2-TR: its non-synthetic admission (B03 admission gate, consumer proof, MC04)', p_family_key USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RegisterRuleDefinition');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterRuleDefinition' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('command','RegisterTypedDefinition','scope_id',p_scope,'family_key',p_family_key,'approval_id',p_approval_id,
            'effective_from',api._instant(p_effective_from),'effective_to',CASE WHEN p_effective_to IS NULL THEN NULL ELSE api._instant(p_effective_to) END));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_command:'||p_tenant::text||':RegisterTypedDefinition:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.typed_definition_command c WHERE (c.tenant_id,c.command,c.idempotency_key)=(p_tenant,'RegisterTypedDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.definition_id, 'REGISTERED'::text,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.registered_definition',prior.definition_id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_approval_id);
    SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,d.request_id);
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.payload->>'family_key' IS DISTINCT FROM p_family_key
       OR r.scope_id<>p_scope OR d.decision<>'APPROVE' OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    dk := r.payload->>'definition_key';
    -- AMBIGUOUS_UNIT_ALIAS spans units (definition keys): a per (tenant, family) lock serialises the cross-unit alias check below, so of two
    -- concurrent registrations of different units sharing one alias key the second sees the first (READ COMMITTED, the check runs after the
    -- lock). Lock order as in the request: the family lock first, then the definition key lock.
    IF p_family_key='UNIT_AND_ALIASES' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition_family:'||p_tenant::text||':'||p_family_key, 0)); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.typed_definition:'||p_tenant::text||':'||p_family_key||':'||dk, 0));
    IF EXISTS (SELECT FROM pol.registered_definition x JOIN pol.review_decision xd ON (xd.tenant_id,xd.id)=(x.tenant_id,x.approval_id)
                WHERE x.tenant_id=p_tenant AND (x.approval_id=p_approval_id OR xd.request_id=r.id)) THEN
        RAISE EXCEPTION 'approval_already_consumed' USING ERRCODE='23505'; END IF;
    SELECT * INTO ar FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'definition_artifact_id';
    IF ar.id IS NULL OR ar.object_bytes IS NULL OR encode(sha256(ar.object_bytes),'hex')<>r.payload->>'definition_hash'
       OR NOT EXISTS (SELECT FROM ops.evidence_intent x WHERE x.tenant_id=p_tenant AND x.id::text=r.payload->>'evidence_intent_id' AND x.expires_at>clock_timestamp()) THEN
        RAISE EXCEPTION 'typed_definition_evidence_mismatch' USING ERRCODE='23514'; END IF;
    body := convert_from(ar.object_bytes, 'UTF8')::jsonb;
    IF p_effective_from<d.reviewed_at OR p_effective_from<clock_timestamp()
       OR (p_family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD')
           AND (p_effective_from<>(body->>'valid_from')::timestamptz OR p_effective_to IS DISTINCT FROM (body->>'valid_to')::timestamptz)) THEN
        RAISE EXCEPTION 'typed_definition_effective_window_invalid' USING ERRCODE='23514'; END IF;
    -- the full request with every chain-bound field now known: the policy of the review stage, the review binding, the interval
    SELECT * INTO sa FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.id)=(p_tenant,d.stage_assignment_id);
    SELECT * INTO pv FROM pol.policy_version x WHERE (x.tenant_id,x.id)=(p_tenant,sa.policy_version_id);
    SELECT b.id INTO rb FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id);
    doc := pol.typed_definition_document(p_family_key, body, sa.policy_version_id, pv.definition_hash, rb, ar.id, ar.content_hash::text, p_effective_from, p_effective_to);
    v := pol.typed_definition_violation(p_family_key, doc);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'typed_definition_parameters_invalid: %', v USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_parents(p_tenant, p_scope, p_family_key, body);
    IF EXISTS (SELECT FROM pol.registered_definition x WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,p_family_key)
                 AND left(x.version_key, char_length(dk)+1) COLLATE "C" = (dk||'/') COLLATE "C"
                 AND tstzrange(x.effective_from, x.effective_to, '[)') && tstzrange(p_effective_from, p_effective_to, '[)')) THEN
        RAISE EXCEPTION 'typed_definition_overlaps_an_applicable_version' USING ERRCODE='23514'; END IF;
    -- AMBIGUOUS_UNIT_ALIAS (UNIT_PUBLISH issue code): one (namespace, normalized key) per applicable unit in the scope
    IF p_family_key='UNIT_AND_ALIASES' AND EXISTS (
        SELECT FROM pol.registered_definition x JOIN ops.evidence_artifact a ON (a.tenant_id,a.id)=(x.tenant_id,x.definition_artifact_id),
               jsonb_array_elements(convert_from(a.object_bytes,'UTF8')::jsonb->'aliases') oa, jsonb_array_elements(body->'aliases') na
         WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,'UNIT_AND_ALIASES')
           AND left(x.version_key, char_length(dk)+1) COLLATE "C" <> (dk||'/') COLLATE "C"
           AND tstzrange(x.effective_from, x.effective_to, '[)') && tstzrange(p_effective_from, p_effective_to, '[)')
           AND (oa->>'namespace', oa->>'normalized_key') = (na->>'namespace', na->>'normalized_key')) THEN
        RAISE EXCEPTION 'typed_definition_alias_ambiguous' USING ERRCODE='23514'; END IF;
    INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (did,p_tenant,p_family_key,r.payload->>'version_key',p_scope,r.payload->>'schema_version',ar.id,r.payload->>'definition_hash',p_approval_id,p_effective_from,p_effective_to);
    INSERT INTO pol.typed_definition_command (id,tenant_id,command,family_key,idempotency_key,payload_hash,actor_id,marker_id,request_id,definition_id,recorded_at)
      VALUES (gen_random_uuid(),p_tenant,'RegisterTypedDefinition',p_family_key,p_idempotency_key,h,w.actor_id,mk,r.id,did,clock_timestamp());
    s := api._append_audit(p_tenant, p_scope, w.actor_id, NULL, 'RegisterRuleDefinition', 'pol.registered_definition', did, h);
    RETURN QUERY SELECT did, 'REGISTERED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. ownership and privileges (no new K-1 / K-5 row: RegisterRuleDefinition 053)
ALTER FUNCTION api.request_method_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text) OWNER TO c10_definer;
ALTER FUNCTION api.register_method_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.request_method_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text),
    api.register_method_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.request_method_definition(text,uuid,uuid,text,text,text,text,uuid,text,uuid,timestamptz,text),
    api.register_method_definition(text,uuid,uuid,text,uuid,timestamptz,timestamptz,text) TO c10_app_writer;
REVOKE ALL ON FUNCTION pol.typed_definition_admission(text), pol.definition_family_source(text), pol.typed_schema_violation(jsonb,jsonb,text), pol.typed_definition_violation(text,jsonb),
    pol.typed_definition_key(text,jsonb), pol.typed_definition_document(text,jsonb,uuid,text,uuid,uuid,text,timestamptz,timestamptz),
    pol.require_typed_definition_family(text), pol.require_typed_definition_parents(uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.typed_definition_admission(text), pol.definition_family_source(text), pol.typed_schema_violation(jsonb,jsonb,text), pol.typed_definition_violation(text,jsonb),
    pol.typed_definition_key(text,jsonb), pol.typed_definition_document(text,jsonb,uuid,text,uuid,uuid,text,timestamptz,timestamptz),
    pol.require_typed_definition_family(text), pol.require_typed_definition_parents(uuid,uuid,text,jsonb) TO c10_definer;
