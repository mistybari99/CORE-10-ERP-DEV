-- B03 held work HW5 (PROVISIONAL number 069; K-3 slice HW5; branch b03/held-work; delivered through b03/held-work/handoff/HW5): TR-B of the MC04
-- final ruling CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 (Drive 1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI; record
-- MC04-FINAL-B03EXIT-B04-20261211), s3 E-2 MC04-METRIC-COVERAGE-SYN-20261211-r1 and TR-03, under CR-OWNER-SYNTHETIC-COMPLETE-20261211.
-- The MC04 correction is a versioned technical correction, NOT a claim that CP0025 (configuration/02 /records/37, parameter_schema null)
-- contained this schema.
--   1. formula_ref (RPT) is a typed family, separate from formula_version_ref (tracking SIM): the strict METRIC_COVERAGE parameter object
--      (pol.metric_coverage_violation); the document also carries the 065 typed envelope key scope_id, which C/278 binds to its own scope;
--      definition key metric_key:dimension_key; native parents: every required_source_version_id is an actual registered formula_version_ref
--      version of the same tenant and registration scope. Admitted at the single admission point (K-3 HW4 -> HW5).
--   2. C/192 PublishMetricDefinition -> T/363 rpt.metric_definition from exactly one effective registered formula_ref definition (no
--      client-created metric version id; expected_revision); C/75 PublishReport -> T/365 rpt.report_definition at a scope of the metric's
--      scope_kind inside the definition's scope tree.
--   3. C/74 RefreshProjection -> T/366 rpt.source_snapshot + T/364 rpt.projection_cursor: the output is derived only from authorized native
--      rows at a pinned watermark (cutoff instant + canonical event sequence); the source manifest is SERVER-DERIVED: a new evidence pair
--      (RPT_SOURCE_MANIFEST, SERVER_DERIVED) bound by ops.bind_evidence_source to a RefreshProjection receipt of its own wire
--      mc04.rpt-source-manifest.synthetic.r1, never to a C/299 upload (C/299 keeps refusing the pair). COMPLETE only when every required
--      source is covered and the mandatory source is known; PARTIAL when the eligible set is known and incomplete; UNKNOWN (no counts) when
--      the mandatory source is missing; NOT_APPLICABLE is never produced (no native proof of an empty applicable set exists in B03).
--   4. The mandatory source plug point (067) reads a labelled SYNTHETIC default (pol.tracking_mandatory_default): LOT and EXPIRY MANDATORY,
--      SERIAL and BATCH NOT_MANDATORY, every other dimension UNKNOWN; only inside a live synthetic isolation context (elsewhere UNKNOWN).
--      The actual legal / stock values are REAL-ONLY (OA-R7).
--   5. C/190 ReadScopedProjection returns the latest snapshot's output; the private status job rpt.refresh_projection reports the cursor.
-- K-3 (slice HW5): replaces pol.definition_family_source, pol.typed_definition_violation, pol.typed_definition_key, pol.require_native_request,
-- pol.require_native_definition (HW3, 067), pol.require_typed_definition_parents (065), pol.typed_definition_admission (HW4, 068),
-- pol.tracking_mandatory_source (067), rpt.guard_b03_rpt_insert, api.read_scoped_projection, rpt.refresh_projection (059),
-- ops.bind_evidence_source and ops.evidence_result_hash (011).

DO $$ BEGIN
    IF to_regprocedure('pol.tracking_manifest_supplement()') IS NULL OR to_regclass('rpt.metric_definition') IS NULL
       OR to_regprocedure('pol.tracking_mandatory_source(uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '069 (HW5) requires 059, 067 and 068' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api.publish_metric_definition(text,uuid,jsonb,text)') IS NOT NULL THEN
        RAISE EXCEPTION '069 (HW5) expects no HW5 object before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. formula_ref METRIC_COVERAGE (MC04-METRIC-COVERAGE-SYN-20261211-r1)
-- The strict parameter object; scope_id is the 065 typed envelope key (C/278 binds it to its own scope). Codes: type:, required:<k>,
-- unknown_property:<k>, const:<k>, enum:<k>, type:<k>, format:<k>, empty:<k>, duplicate:<k>.
CREATE FUNCTION pol.metric_coverage_violation(d jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE k text; u text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    keys constant text[] := ARRAY['scope_id','metric_key','schema_version','source_key','dimension_key','scope_kind','coverage_basis','unit','value_kind',
        'missing_policy','required_source_version_ids','required_evidence_kinds','window_basis','allow_partial'];
    consts constant jsonb := jsonb_build_object('metric_key','METRIC_COVERAGE','schema_version','mc04.metric-coverage.synthetic.r1',
        'source_key','TRACKING_NATIVE_SOURCE','coverage_basis','EXACT_ELIGIBLE_CASE_SET','unit','CASE','value_kind','EXACT_RATIO',
        'missing_policy','UNKNOWN','window_basis','PINNED_WATERMARK','allow_partial',false);
BEGIN
    IF d IS NULL OR jsonb_typeof(d) <> 'object' THEN RETURN 'type:'; END IF;
    SELECT min(x) INTO k FROM unnest(keys) x WHERE NOT d ? x;
    IF k IS NOT NULL THEN RETURN 'required:'||k; END IF;
    SELECT min(x) INTO k FROM jsonb_object_keys(d) x WHERE x <> ALL (keys);
    IF k IS NOT NULL THEN RETURN 'unknown_property:'||k; END IF;
    IF jsonb_typeof(d->'scope_id') <> 'string' OR (d->>'scope_id') COLLATE "C" !~ u THEN RETURN 'format:scope_id'; END IF;
    FOR k IN SELECT x FROM jsonb_object_keys(consts) x ORDER BY x COLLATE "C" LOOP
        IF d->k IS DISTINCT FROM consts->k THEN RETURN 'const:'||k; END IF;
    END LOOP;
    IF jsonb_typeof(d->'dimension_key') <> 'string' THEN RETURN 'type:dimension_key'; END IF;
    IF (d->>'dimension_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RETURN 'format:dimension_key'; END IF;
    IF jsonb_typeof(d->'scope_kind') <> 'string' OR d->>'scope_kind' NOT IN ('BUSINESS','SITE') THEN RETURN 'enum:scope_kind'; END IF;
    IF jsonb_typeof(d->'required_source_version_ids') <> 'array' THEN RETURN 'type:required_source_version_ids'; END IF;
    IF jsonb_array_length(d->'required_source_version_ids') = 0 THEN RETURN 'empty:required_source_version_ids'; END IF;
    IF jsonb_array_length(d->'required_source_version_ids') > 100 THEN RETURN 'format:required_source_version_ids'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(d->'required_source_version_ids') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') COLLATE "C" !~ u) THEN
        RETURN 'format:required_source_version_ids'; END IF;
    IF (SELECT count(DISTINCT e) FROM jsonb_array_elements(d->'required_source_version_ids') e) <> jsonb_array_length(d->'required_source_version_ids') THEN
        RETURN 'duplicate:required_source_version_ids'; END IF;
    IF jsonb_typeof(d->'required_evidence_kinds') <> 'array' THEN RETURN 'type:required_evidence_kinds'; END IF;
    IF jsonb_array_length(d->'required_evidence_kinds') = 0 THEN RETURN 'empty:required_evidence_kinds'; END IF;
    IF (SELECT count(DISTINCT e) FROM jsonb_array_elements(d->'required_evidence_kinds') e) <> jsonb_array_length(d->'required_evidence_kinds') THEN
        RETURN 'duplicate:required_evidence_kinds'; END IF;
    -- the selected typed evidence kinds a registered tracking source carries (the 068 native pair); no free kind, no external provider
    IF EXISTS (SELECT FROM jsonb_array_elements(d->'required_evidence_kinds') e WHERE e <> '"RULE_DEFINITION_DOCUMENT"'::jsonb) THEN
        RETURN 'enum:required_evidence_kinds'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. the mandatory source: a labelled SYNTHETIC default (OA-R7 legal values)
CREATE FUNCTION pol.tracking_mandatory_default() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('setting_id','mc04.tracking-mandatory.synthetic-default.r1','provenance','SYNTHETIC_DEFAULT',
        'label','SYNTHETIC DEFAULT under CR-OWNER-SYNTHETIC-COMPLETE-20261211, NOT legal or stock values: the actual mandatory policy values are REAL-ONLY (OA-R7)',
        'rule','conservative: the lot / expiry dimensions B04 stands on can never be disabled; any dimension not listed is UNKNOWN (never assumed optional)',
        'dimensions',jsonb_build_object('LOT','MANDATORY','EXPIRY','MANDATORY','SERIAL','NOT_MANDATORY','BATCH','NOT_MANDATORY'))
$$;
CREATE OR REPLACE FUNCTION pol.tracking_mandatory_source(p_tenant uuid, p_scope uuid, p_dimension text, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    -- the SYNTHETIC default answers only inside a live synthetic isolation context; elsewhere the source is absent (UNKNOWN, OA-R7 REAL-ONLY)
    SELECT CASE WHEN sas.live_synthetic_marker() IS NULL THEN 'UNKNOWN'
                ELSE coalesce(pol.tracking_mandatory_default()->'dimensions'->>p_dimension, 'UNKNOWN') END
$$;

-- ---------------------------------------------------------------- 3. the formula_ref family in the typed chain (067 / 065 / 068 bodies + formula_ref)

-- 067 body (K-3 HW3 -> HW5) with the formula_ref arm replaced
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
        -- HW5 (TR-B): the MC04 correction MC04-METRIC-COVERAGE-SYN-20261211-r1 (final ruling s3 E-2); validator pol.metric_coverage_violation
        WHEN 'formula_ref' THEN jsonb_build_object('status','MC04_CORRECTION','schema_version','mc04.metric-coverage.synthetic.r1',
            'correction','MC04-METRIC-COVERAGE-SYN-20261211-r1','validator','pol.metric_coverage_violation',
            'label','versioned MC04 technical correction (final ruling CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 s3 E-2), not a CP0025 source schema: report.metric keeps parameter_schema null',
            'member','cp0025/master/configuration/02_CONFIGURATION_FAMILY_VERSION_CONTRACTS.json','pointer','/records/37')
        ELSE NULL END
$f$;

-- 067 body (K-3 HW3 -> HW5) + the formula_ref dispatch
CREATE OR REPLACE FUNCTION pol.typed_definition_violation(p_family text, d jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE src jsonb := pol.definition_family_source(p_family); r text; digits boolean; lim int; sl int4range[]; i int; j int;
BEGIN
    IF p_family = 'formula_version_ref' THEN RETURN pol.tracking_manifest_violation(d); END IF;   -- HW3 (TR-02): the manifest validator
    IF p_family = 'formula_ref' THEN RETURN pol.metric_coverage_violation(d); END IF;   -- HW5 (TR-B): the METRIC_COVERAGE validator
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

-- 067 body (K-3 HW3 -> HW5) + formula_ref (definition key metric_key:dimension_key)
CREATE OR REPLACE FUNCTION pol.typed_definition_key(p_family text, d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family WHEN 'TRADE_SCAN_SCHEME' THEN d->>'scheme_key' WHEN 'TRADE_MEASUREMENT_METHOD' THEN d->>'method_key'
        WHEN 'UNIT_AND_ALIASES' THEN lower(d->>'unit_id') WHEN 'UNIT_ROLE_AND_PACKAGE' THEN lower(d->>'item_id')||':'||(d->>'role')
        WHEN 'formula_version_ref' THEN d->>'model_key'
        WHEN 'formula_ref' THEN (d->>'metric_key')||':'||(d->>'dimension_key') END
$$;

-- 067 body (K-3 HW3 -> HW5) with formula_ref in the typed family list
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
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref','formula_ref') THEN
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

-- 067 body (K-3 HW3 -> HW5) with formula_ref in the typed family list
CREATE OR REPLACE FUNCTION pol.require_native_definition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        tf boolean := NEW.family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref','formula_ref');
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
    CHECK (family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref','formula_ref'));

-- 065 body (K-3 HW5) + the formula_ref native parents
CREATE OR REPLACE FUNCTION pol.require_typed_definition_parents(p_tenant uuid, p_scope uuid, p_family text, d jsonb) RETURNS void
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
    -- HW5 (TR-B): every required source is an actual registered formula_version_ref version of this tenant and registration scope
    IF p_family = 'formula_ref' AND EXISTS (SELECT FROM jsonb_array_elements_text(d->'required_source_version_ids') sid
           WHERE NOT EXISTS (SELECT FROM pol.registered_definition x WHERE (x.tenant_id,x.scope_id,x.family_key)=(p_tenant,p_scope,'formula_version_ref') AND x.id::text=sid)) THEN
        RAISE EXCEPTION 'typed_definition_parent_unknown' USING ERRCODE='23503'; END IF;
END $$;

-- 068 body (K-3 HW4 -> HW5) with formula_ref admitted
CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_family
        -- HW4 (TR-02, MC04 final ruling s3 E-1): admitted; pol.tracking_manifest_violation still refuses every document unless the
        -- resolved manifest (066 pins + MC04-TR-MANIFEST-SYN-20261211-r1) is COMPLETE and the pack binding is qualified
        WHEN 'formula_version_ref' THEN NULL
        -- HW5 (TR-B, MC04 final ruling s3 E-2): admitted; pol.metric_coverage_violation and the native parents refuse every other document
        WHEN 'formula_ref' THEN NULL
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

-- ---------------------------------------------------------------- 4. the server-derived manifest pair (011 + RPT_SOURCE_MANIFEST / SERVER_DERIVED)
DO $$ DECLARE c text; BEGIN
    SELECT conname INTO c FROM pg_constraint WHERE conrelid='ops.artifact_provenance'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%CAPABILITY_TEST_PLAN%';
    EXECUTE format('ALTER TABLE ops.artifact_provenance DROP CONSTRAINT %I', c);
    SELECT conname INTO c FROM pg_constraint WHERE conrelid='ops.artifact_typed_subject'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%num_nonnulls%';
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT %I', c);
END $$;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
    ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),('RPT_SOURCE_MANIFEST','SERVER_DERIVED')));
-- a server-derived manifest has no evidence intent: its intent_kind is NULL, so the intent FK does not apply (MATCH SIMPLE); the producer
-- receipt FK, the artifact FK and the typed subject (the report definition) still bind it
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind DROP NOT NULL;
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS
    (CASE WHEN subject_kind='RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' WHEN subject_kind='SERVER_DERIVED' THEN NULL ELSE subject_kind END);
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_intent_kind CHECK ((subject_kind='SERVER_DERIVED') = (intent_kind IS NULL));
ALTER TABLE ops.artifact_typed_subject ADD COLUMN report_definition_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one CHECK (num_nonnulls(capability_blueprint_id,rule_definition_intent_id,report_definition_id)=1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' WHEN report_definition_id IS NOT NULL THEN 'SERVER_DERIVED' ELSE 'RULE_DEFINITION_INTENT' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS (coalesce(capability_blueprint_id,rule_definition_intent_id,report_definition_id));
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_report FOREIGN KEY (tenant_id,report_definition_id)
    REFERENCES rpt.report_definition(tenant_id,id) ON DELETE RESTRICT;

-- 011 body + the RefreshProjection manifest wire (the three original pairs unchanged)
CREATE OR REPLACE FUNCTION ops.evidence_result_hash(action text, revision text, state text, projection jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN state='RECORDED' AND (action,revision) IN
   (('OpenEvidenceIntent','0.11-part02-e10-design-candidate'),
    ('RegisterEvidenceArtifact','0.24r-evidence-pair-design'),
    ('RecordEvidence','0.4-semantic-audit-candidate'),
    ('RefreshProjection','mc04.rpt-source-manifest.synthetic.r1'))
   THEN encode(sha256(convert_to(action||'|'||revision||'|'||ops.flat_evidence_hash(projection),'UTF8')),'hex') END
$$;

-- 011 body as reset by 034 (no row_security=off) (K-3 HW5) + the RPT_SOURCE_MANIFEST / SERVER_DERIVED branch (the three original branches unchanged)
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

-- ---------------------------------------------------------------- 5. RPT tables: native writers only
ALTER TABLE rpt.metric_definition DROP CONSTRAINT metric_definition_unadmitted;
ALTER TABLE rpt.report_definition DROP CONSTRAINT report_definition_unadmitted;
ALTER TABLE rpt.source_snapshot DROP CONSTRAINT source_snapshot_unadmitted;
ALTER TABLE rpt.projection_cursor DROP CONSTRAINT projection_cursor_unadmitted;
CREATE OR REPLACE FUNCTION rpt.guard_b03_rpt_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user = 'c10_definer' THEN RETURN NEW; END IF;   -- the native writers (C/192, C/75, C/74) run as the definer
    RAISE EXCEPTION 'HELD: %_NATIVE_ONLY: rpt.% is produced only by its native writer (C/192 PublishMetricDefinition, C/75 PublishReport, C/74 RefreshProjection; MC04 final ruling TR-03)',
        upper(CASE TG_TABLE_NAME WHEN 'metric_definition' THEN 'METRIC_DEFINITION' WHEN 'report_definition' THEN 'REPORT_DEFINITION'
                                 WHEN 'source_snapshot' THEN 'SOURCE_SNAPSHOT' ELSE 'PROJECTION_CURSOR' END), TG_TABLE_NAME USING ERRCODE='55000';
END $$;
-- T/364 is the one mutable RPT row: the cursor moves forward through C/74 only (identity fixed, version + 1, sequence and instant monotonic)
CREATE FUNCTION rpt.guard_projection_cursor_update() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: PROJECTION_CURSOR_NATIVE_ONLY: rpt.projection_cursor moves only through C/74 RefreshProjection' USING ERRCODE='55000'; END IF;
    IF (NEW.id,NEW.tenant_id,NEW.scope_id,NEW.projection_key,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.scope_id,OLD.projection_key,OLD.created_at)
       OR NEW.version <> OLD.version + 1 OR NEW.last_sequence < OLD.last_sequence OR NEW.updated_through < OLD.updated_through THEN
        RAISE EXCEPTION 'projection_cursor_not_monotonic' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
DROP TRIGGER preserve_b03_rpt_history ON rpt.projection_cursor;
CREATE TRIGGER preserve_b03_rpt_history BEFORE DELETE OR TRUNCATE ON rpt.projection_cursor FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER guard_projection_cursor_update BEFORE UPDATE ON rpt.projection_cursor FOR EACH ROW EXECUTE FUNCTION rpt.guard_projection_cursor_update();
GRANT INSERT ON rpt.metric_definition, rpt.report_definition, rpt.source_snapshot, rpt.projection_cursor TO c10_definer;
GRANT UPDATE ON rpt.projection_cursor TO c10_definer;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['rpt.metric_definition','rpt.report_definition','rpt.source_snapshot','rpt.projection_cursor'] LOOP
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;
CREATE POLICY c10_definer_update ON rpt.projection_cursor FOR UPDATE TO c10_definer USING (tenant_id = aud.rls_tenant()) WITH CHECK (tenant_id = aud.rls_tenant());

-- ---------------------------------------------------------------- 6. C/192 PublishMetricDefinition (T/363)
-- Request exactly {scope_id, formula_definition_id, expected_revision}: the registered formula_ref definition of that scope, effective now.
CREATE FUNCTION api.publish_metric_definition(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (metric_version_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; fid uuid; er bigint; w record; h char(64);
    prior ops.command_receipt; d pol.registered_definition; body jsonb; v text; mk text; n bigint; at timestamptz; s bigint;
    mid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); u text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['expected_revision','formula_definition_id','scope_id']
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ u
          AND jsonb_typeof(q->'formula_definition_id') = 'string' AND (q->>'formula_definition_id') COLLATE "C" ~ u
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^[0-9]{1,9}$'
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'metric_publish_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; fid := (q->>'formula_definition_id')::uuid; er := (q->>'expected_revision')::bigint;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: PublishMetricDefinition (mc04.metric-coverage.synthetic.r1) is synthetic-only; a qualified METRIC_COVERAGE definition is OA-R1'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'PublishMetricDefinition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishMetricDefinition');
    h := api._payload_hash(jsonb_build_object('action','PublishMetricDefinition','scope_id',sc,'formula_definition_id',fid,'expected_revision',er));
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.metric_definition.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishMetricDefinition',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'metric_version_id')::uuid, (prior.result_projection->>'revision')::bigint, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='rpt.metric_definition'
               AND r.subject_id=(prior.result_projection->>'metric_version_id')::uuid), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    SELECT * INTO d FROM pol.registered_definition x WHERE (x.tenant_id,x.id,x.scope_id,x.family_key)=(p_tenant,fid,sc,'formula_ref');
    IF NOT FOUND THEN RAISE EXCEPTION 'metric_formula_definition_unknown' USING ERRCODE='23503'; END IF;
    IF d.effective_from > at OR (d.effective_to IS NOT NULL AND d.effective_to <= at) THEN
        RAISE EXCEPTION 'metric_formula_definition_not_effective' USING ERRCODE='23514'; END IF;
    SELECT convert_from(a.object_bytes,'UTF8')::jsonb INTO body FROM ops.evidence_artifact a
     WHERE (a.tenant_id,a.id)=(p_tenant,d.definition_artifact_id) AND a.content_hash=d.definition_hash;
    v := pol.metric_coverage_violation(body);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'metric_formula_definition_invalid: %', v USING ERRCODE='23514'; END IF;
    PERFORM pol.require_typed_definition_parents(p_tenant, sc, 'formula_ref', body);
    mk := (body->>'metric_key')||':'||(body->>'dimension_key');
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.metric_definition.metric:'||p_tenant::text||':'||mk, 0));
    SELECT count(*) INTO n FROM rpt.metric_definition m WHERE (m.tenant_id,m.metric_key)=(p_tenant,mk);
    IF er <> n THEN RAISE EXCEPTION 'stale_expected_revision' USING ERRCODE='40001'; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'rpt.metric_definition',mid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishMetricDefinition',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'mc04.rpt-metric.synthetic.r1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('metric_version_id',mid)),jsonb_build_object('metric_version_id',mid,'revision',n+1,'metric_key',mk),'[]','{}');
    INSERT INTO rpt.metric_definition (id,tenant_id,version,created_at,updated_at,metric_key,revision,formula_ref,units,basis,coverage_rule,state)
      VALUES (mid,p_tenant,1,at,at,mk,n+1,d.id,'CASE','EXACT_ELIGIBLE_CASE_SET',
        (body - 'scope_id') || jsonb_build_object('family','METRIC_COVERAGE','definition_hash',d.definition_hash,'registration_scope_id',sc),'PUBLISHED');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'PublishMetricDefinition', 'rpt.metric_definition', mid, h);
    RETURN QUERY SELECT mid, n+1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. C/75 PublishReport (T/365)
-- Request exactly {scope_id, report_key, metric_version_id, expected_revision}. The report scope has the metric's scope_kind and lies in the
-- registration scope's tree (TENANT: any; BUSINESS: the same business; SITE: that site).
CREATE FUNCTION api.publish_report(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (report_definition_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; rk text; mvid uuid; er bigint; w record; h char(64);
    prior ops.command_receipt; m rpt.metric_definition; rs iam.scope_registry; ds iam.scope_registry; n bigint; at timestamptz; s bigint;
    rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); u text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['expected_revision','metric_version_id','report_key','scope_id']
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ u
          AND jsonb_typeof(q->'metric_version_id') = 'string' AND (q->>'metric_version_id') COLLATE "C" ~ u
          AND jsonb_typeof(q->'report_key') = 'string' AND (q->>'report_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^[0-9]{1,9}$'
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'report_publish_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; rk := q->>'report_key'; mvid := (q->>'metric_version_id')::uuid; er := (q->>'expected_revision')::bigint;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: PublishReport over a synthetic-only METRIC_COVERAGE metric' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'PublishReport');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishReport');
    h := api._payload_hash(jsonb_build_object('action','PublishReport','scope_id',sc,'report_key',rk,'metric_version_id',mvid,'expected_revision',er));
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.report_definition.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishReport',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'report_definition_id')::uuid, (prior.result_projection->>'revision')::bigint, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='rpt.report_definition'
               AND r.subject_id=(prior.result_projection->>'report_definition_id')::uuid), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO m FROM rpt.metric_definition x WHERE (x.tenant_id,x.id)=(p_tenant,mvid);
    IF NOT FOUND THEN RAISE EXCEPTION 'report_metric_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    SELECT * INTO rs FROM iam.scope_registry x WHERE (x.tenant_id,x.id)=(p_tenant,sc) AND x.valid_from<=at AND (x.valid_to IS NULL OR x.valid_to>at);
    SELECT * INTO ds FROM iam.scope_registry x WHERE (x.tenant_id,x.id)=(p_tenant,(m.coverage_rule->>'registration_scope_id')::uuid);
    IF rs.id IS NULL OR rs.scope_kind IS DISTINCT FROM m.coverage_rule->>'scope_kind' THEN RAISE EXCEPTION 'report_scope_kind_mismatch' USING ERRCODE='23514'; END IF;
    IF ds.id IS NULL OR NOT (ds.scope_kind='TENANT' OR (ds.scope_kind='BUSINESS' AND rs.business_id=ds.business_id) OR ds.id=rs.id) THEN
        RAISE EXCEPTION 'report_scope_outside_definition' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.report_definition.report:'||p_tenant::text||':'||sc::text||':'||rk, 0));
    SELECT count(*) INTO n FROM rpt.report_definition r WHERE (r.tenant_id,r.scope_id,r.report_key)=(p_tenant,sc,rk);
    IF er <> n THEN RAISE EXCEPTION 'stale_expected_revision' USING ERRCODE='40001'; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'rpt.report_definition',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishReport',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'mc04.rpt-report.synthetic.r1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('report_definition_id',rid)),jsonb_build_object('report_definition_id',rid,'revision',n+1),'[]','{}');
    INSERT INTO rpt.report_definition (id,tenant_id,version,created_at,updated_at,scope_id,report_key,revision,metric_version_ref,definition,state)
      VALUES (rid,p_tenant,1,at,at,sc,rk,n+1,m.id,jsonb_build_object('kind','METRIC_COVERAGE_PROJECTION','schema_version','mc04.rpt-report.synthetic.r1',
        'projection_key',rk,'dimension_key',m.coverage_rule->>'dimension_key'),'PUBLISHED');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'PublishReport', 'rpt.report_definition', rid, h);
    RETURN QUERY SELECT rid, n+1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. the deterministic METRIC_COVERAGE handler (native rows only)
-- eligible: the distinct required source versions (an actual registered set, checked at registration and publication); covered: a required
-- version that is a registered formula_version_ref definition of the registration scope, effective at the cutoff, whose definition artifact
-- carries every required evidence kind at the definition hash; unknown = eligible - covered. The mandatory source is read at the cutoff.
CREATE FUNCTION rpt.metric_coverage_output(p_tenant uuid, p_scope uuid, p_metric uuid, p_cutoff timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE m rpt.metric_definition; rule jsonb; ms text; src jsonb; e bigint; c bigint;
BEGIN
    SELECT * INTO m FROM rpt.metric_definition x WHERE (x.tenant_id,x.id)=(p_tenant,p_metric);
    IF NOT FOUND THEN RETURN NULL; END IF;
    rule := m.coverage_rule;
    SELECT coalesce(jsonb_agg(jsonb_build_object('registered_definition_id', sid, 'definition_hash', x.definition_hash, 'artifact_id', x.definition_artifact_id,
             'covered', (x.id IS NOT NULL AND x.effective_from <= p_cutoff AND (x.effective_to IS NULL OR x.effective_to > p_cutoff)
                         AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(rule->'required_evidence_kinds') k
                                         WHERE NOT EXISTS (SELECT FROM ops.artifact_provenance pv WHERE pv.tenant_id=p_tenant AND pv.artifact_id=x.definition_artifact_id
                                                             AND pv.kind=k AND pv.content_hash=x.definition_hash))))
             ORDER BY sid COLLATE "C"), '[]'::jsonb)
      INTO src
      FROM jsonb_array_elements_text(rule->'required_source_version_ids') sid
      LEFT JOIN pol.registered_definition x ON (x.tenant_id,x.id::text,x.family_key,x.scope_id)=(p_tenant,sid,'formula_version_ref',(rule->>'registration_scope_id')::uuid);
    ms := pol.tracking_mandatory_source(p_tenant, p_scope, rule->>'dimension_key', p_cutoff);
    IF ms NOT IN ('MANDATORY','NOT_MANDATORY') THEN
        RETURN jsonb_build_object('eligible_count',NULL,'covered_count',NULL,'unknown_count',NULL,'coverage_state','UNKNOWN','coverage_ratio',NULL,
            'reason_key','TRACKING_MANDATORY_SOURCE_ABSENT','mandatory_source',ms,'sources',src);
    END IF;
    e := jsonb_array_length(src);
    SELECT count(*) INTO c FROM jsonb_array_elements(src) x WHERE (x->>'covered')::boolean;
    RETURN jsonb_build_object('eligible_count',e,'covered_count',c,'unknown_count',e-c,
        'coverage_state',CASE WHEN e > 0 AND c = e THEN 'COMPLETE' WHEN e > 0 THEN 'PARTIAL' ELSE 'UNKNOWN' END,
        'coverage_ratio',CASE WHEN e > 0 THEN jsonb_build_object('numerator',c,'denominator',e) END,
        'reason_key',CASE WHEN e > 0 AND c = e THEN NULL WHEN e > 0 THEN 'REQUIRED_SOURCE_NOT_COVERED' ELSE 'NO_ELIGIBLE_SET' END,
        'mandatory_source',ms,'sources',src);
END $$;

-- ---------------------------------------------------------------- 9. C/74 RefreshProjection (native; T/366 + T/364 + the server-derived manifest)
-- Request exactly {scope_id, projection_key}. Any manifest, reference, hash or count from the caller is refused (exact key set).
CREATE FUNCTION api.refresh_scoped_projection(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (snapshot_id uuid, coverage_state text, reason_key text, output jsonb, command_receipt_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; pk text; w record; prior ops.command_receipt;
    rd rpt.report_definition; at timestamptz; seq bigint; ev uuid; wm text; calc jsonb; core jsonb; man jsonb; b bytea; dg text; outp jsonb;
    srcp jsonb; h text; res jsonb; s bigint; cur rpt.projection_cursor; sn rpt.source_snapshot;
    sid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); prov uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['projection_key','scope_id']
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'projection_key') = 'string' AND (q->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'projection_refresh_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; pk := q->>'projection_key';
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RefreshProjection over a synthetic-only METRIC_COVERAGE metric' USING ERRCODE='55000'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RefreshProjection');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RefreshProjection');
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.projection.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RefreshProjection',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT * INTO sn FROM rpt.source_snapshot x WHERE (x.tenant_id,x.source_manifest_ref)=(p_tenant,(prior.result_projection->>'artifact_id')::uuid);
        IF prior.scope_id<>sc OR sn.projection_key IS DISTINCT FROM pk THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT (convert_from(a.object_bytes,'UTF8')::jsonb) INTO man FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,sn.source_manifest_ref);
        RETURN QUERY SELECT sn.id, sn.coverage_state, man->>'reason_key', (man->'output') || jsonb_build_object('manifest_digest', prior.result_projection->>'content_hash'), prior.id, true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rpt.projection.cursor:'||p_tenant::text||':'||sc::text||':'||pk, 0));
    SELECT * INTO rd FROM rpt.report_definition r WHERE (r.tenant_id,r.scope_id,r.report_key)=(p_tenant,sc,pk) ORDER BY r.revision DESC LIMIT 1;
    IF NOT FOUND THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN QUERY SELECT NULL::uuid, 'UNKNOWN'::text, 'NO_METRIC_DEFINITION'::text, NULL::jsonb, NULL::uuid, false; RETURN;
    END IF;
    -- the pinned watermark: the cutoff instant and the tenant's canonical event high-water mark
    at := clock_timestamp();
    SELECT e.id, e.sequence INTO ev, seq FROM int.canonical_event e WHERE e.tenant_id=p_tenant ORDER BY e.sequence DESC LIMIT 1;
    seq := coalesce(seq, 0);
    wm := api._instant(at)||'#'||seq::text;
    calc := rpt.metric_coverage_output(p_tenant, sc, rd.metric_version_ref, at);
    core := jsonb_build_object('eligible_count',calc->'eligible_count','covered_count',calc->'covered_count','unknown_count',calc->'unknown_count',
        'coverage_state',calc->'coverage_state','coverage_ratio',calc->'coverage_ratio','source_watermark',wm);
    man := jsonb_build_object('schema','mc04.rpt-source-manifest.synthetic.r1','label','SERVER-DERIVED by C/74 RefreshProjection from native rows (MC04 final ruling E-2, TR-03); synthetic',
        'tenant_id',p_tenant,'scope_id',sc,'projection_key',pk,'report_definition_id',rd.id,'metric_version_id',rd.metric_version_ref,
        'source_watermark',wm,'mandatory_source',calc->'mandatory_source','reason_key',calc->'reason_key','sources',calc->'sources','output',core);
    b := convert_to(man::text, 'UTF8'); dg := encode(sha256(b), 'hex');
    outp := core || jsonb_build_object('manifest_digest', dg);
    srcp := jsonb_build_object('scope_id',sc,'kind','RPT_SOURCE_MANIFEST','subject_kind','SERVER_DERIVED','subject_id',rd.id,
        'quarantined_object_ref',p_tenant::text||'/'||aid::text,'expected_content_hash',dg,'projection_key',pk,'source_watermark',wm);
    h := ops.flat_evidence_hash(srcp);
    res := jsonb_build_object('artifact_id', aid, 'content_hash', dg, 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'rpt.source_snapshot',sid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RefreshProjection',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'mc04.rpt-source-manifest.synthetic.r1',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,p_tenant::text||'/'||aid::text,dg,'application/json',at,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,'RPT_SOURCE_MANIFEST','SERVER_DERIVED',rd.id,dg,'QUARANTINED',srcp);
    INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,report_definition_id) VALUES (gen_random_uuid(),p_tenant,prov,rd.id);
    INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
      VALUES (sid,p_tenant,sc,pk,rd.metric_version_ref,at,
        encode(sha256(convert_to(jsonb_build_object('scope_id',sc,'projection_key',pk,'dimension_key',rd.definition->>'dimension_key')::text,'UTF8')),'hex'),
        aid,encode(sha256(convert_to(outp::text,'UTF8')),'hex'),calc->>'coverage_state');
    SELECT * INTO cur FROM rpt.projection_cursor x WHERE (x.tenant_id,x.scope_id,x.projection_key)=(p_tenant,sc,pk);
    IF FOUND THEN
        UPDATE rpt.projection_cursor x SET version=cur.version+1, updated_at=at, last_event_id=ev, last_sequence=seq, updated_through=at, state='CURRENT'
         WHERE x.tenant_id=p_tenant AND x.id=cur.id;
    ELSE
        INSERT INTO rpt.projection_cursor (id,tenant_id,version,created_at,updated_at,scope_id,projection_key,last_event_id,last_sequence,updated_through,state)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,sc,pk,ev,seq,at,'CURRENT');
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RefreshProjection', 'rpt.source_snapshot', sid, h::char(64));
    RETURN QUERY SELECT sid, calc->>'coverage_state', calc->>'reason_key', outp, rcp, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. C/190 ReadScopedProjection and the private status job (059 bodies, K-3 HW5)
CREATE OR REPLACE FUNCTION api.read_scoped_projection(p_subject text, p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; ps integer; c jsonb; pk text;
    sn rpt.source_snapshot; man jsonb; dg text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('scope_id','projection_key','page_size','cursor'))
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'projection_key') = 'string' AND (q->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND jsonb_typeof(q->'page_size') = 'number' AND (q->>'page_size') ~ '^[0-9]{1,3}$';
    IF ok THEN ps := (q->>'page_size')::integer; ok := ps BETWEEN 1 AND 500; END IF;
    c := q->'cursor';
    IF ok AND c IS NOT NULL AND jsonb_typeof(c) <> 'null' THEN
        ok := jsonb_typeof(c) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(c) k WHERE k NOT IN ('scope_id','projection_key','sequence'))
              AND jsonb_typeof(c->'scope_id') = 'string'
              AND (c->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND jsonb_typeof(c->'projection_key') = 'string' AND (c->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
              AND jsonb_typeof(c->'sequence') = 'number' AND (c->>'sequence') COLLATE "C" ~ '^[0-9]{1,18}$';
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'projection_read_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; pk := q->>'projection_key';
    -- MC04 A5: with no metric definition the only answer is UNKNOWN, so the action is not opened to real tenants before its producer exists
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReadScopedProjection has no qualified metric definition to read outside a live synthetic isolation context (AP-06 binding trigger: no metric definitions without E-2 or qualified coverage); re-entry MC04 19:53 Q-2 (formula_ref and an actual qualified METRIC_COVERAGE definition) and its own non-synthetic admission'
            USING ERRCODE='55000'; END IF;
    -- live authority at the scope (inserts nothing), context, admission
    PERFORM api._prove_scoped(p_subject, p_tenant, sc, 'ReadScopedProjection');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReadScopedProjection');
    IF c IS NOT NULL AND jsonb_typeof(c) <> 'null' AND ((c->>'scope_id')::uuid <> sc OR c->>'projection_key' <> pk) THEN
        RAISE EXCEPTION 'projection_cursor_scope_mismatch' USING ERRCODE='23514'; END IF;
    -- E-2 safe hold: no metric definition exists, so no key has a known value (UNKNOWN is not zero)
    IF NOT EXISTS (SELECT FROM rpt.report_definition r WHERE r.tenant_id = p_tenant AND r.scope_id = sc AND r.report_key = pk) THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'coverage_state', 'UNKNOWN', 'reason_key', 'NO_METRIC_DEFINITION',
                                  'rows', '[]'::jsonb, 'next_cursor', NULL);
    END IF;
    -- HW5 (TR-03): the latest server-derived snapshot of the projection (one row: its output and the manifest digest)
    SELECT * INTO sn FROM rpt.source_snapshot x WHERE (x.tenant_id,x.scope_id,x.projection_key)=(p_tenant,sc,pk) ORDER BY x.source_cutoff DESC, x.id LIMIT 1;
    IF NOT FOUND THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'coverage_state', 'UNKNOWN', 'reason_key', 'NO_SNAPSHOT', 'rows', '[]'::jsonb, 'next_cursor', NULL);
    END IF;
    SELECT convert_from(a.object_bytes,'UTF8')::jsonb, a.content_hash INTO man, dg FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,sn.source_manifest_ref);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'coverage_state', sn.coverage_state, 'reason_key', man->>'reason_key',
        'snapshot_id', sn.id, 'rows', jsonb_build_array((man->'output') || jsonb_build_object('manifest_digest', dg)), 'next_cursor', NULL);
END $$;

CREATE OR REPLACE FUNCTION rpt.refresh_projection(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; pk text; seen boolean;
    cur rpt.projection_cursor; hi bigint;
BEGIN
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('scope_id','projection_key','target_cursor'))
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(q->'projection_key') = 'string' AND (q->>'projection_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (q->'target_cursor' IS NULL OR (jsonb_typeof(q->'target_cursor') = 'number' AND (q->>'target_cursor') COLLATE "C" ~ '^[0-9]{1,18}$'));
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'projection_refresh_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; pk := q->>'projection_key';
    IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = sc) THEN
        RAISE EXCEPTION 'projection_scope_unknown' USING ERRCODE='23503'; END IF;
    -- the job reads under the tenant's own RLS context (set here, restored before returning), so the hold below does not depend on the caller's
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    seen := EXISTS (SELECT FROM rpt.report_definition r WHERE r.tenant_id = p_tenant AND r.scope_id = sc AND r.report_key = pk);
    SELECT * INTO cur FROM rpt.projection_cursor x WHERE (x.tenant_id,x.scope_id,x.projection_key)=(p_tenant,sc,pk);
    SELECT coalesce(max(e.sequence),0) INTO hi FROM int.canonical_event e WHERE e.tenant_id = p_tenant;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF NOT seen THEN
        RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'state', 'UNKNOWN', 'reason_key', 'NO_METRIC_DEFINITION', 'lag', NULL);
    END IF;
    -- HW5: a private STATUS job (writes nothing); the snapshot is produced by the native C/74 api.refresh_scoped_projection under authority
    IF cur.id IS NULL THEN
        RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'state', 'UNKNOWN', 'reason_key', 'NO_SNAPSHOT', 'lag', NULL); END IF;
    RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'state', CASE WHEN cur.last_sequence < hi THEN 'LAGGING' ELSE 'CURRENT' END,
        'reason_key', NULL, 'lag', hi - cur.last_sequence);
END $$;

-- ---------------------------------------------------------------- 11. registry (K-1, K-5) and privileges
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PublishMetricDefinition','NONMONETARY','publish_metric_definition','069','SUPPORTED',false),
    ('PublishReport','NONMONETARY','publish_report','069','SUPPORTED',false),
    ('RefreshProjection','NONMONETARY','refresh_scoped_projection','069','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('PublishMetricDefinition','MANDATORY','{publish_metric_definition}','069','B03 HW5 (TR-B): C/192 T/363 from a registered formula_ref METRIC_COVERAGE definition (MC04 final ruling E-2)'),
    ('PublishReport','MANDATORY','{publish_report}','069','B03 HW5 (TR-B): C/75 T/365 minimal owner (MC04 final ruling TR-03)'),
    ('RefreshProjection','MANDATORY','{refresh_scoped_projection}','069','B03 HW5 (TR-B): C/74 T/366 + T/364 server-derived manifest (MC04 final ruling E-2, TR-03)');
REVOKE ALL ON FUNCTION pol.metric_coverage_violation(jsonb), pol.tracking_mandatory_default(), rpt.metric_coverage_output(uuid,uuid,uuid,timestamptz),
    rpt.guard_projection_cursor_update(), api.publish_metric_definition(text,uuid,jsonb,text), api.publish_report(text,uuid,jsonb,text),
    api.refresh_scoped_projection(text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.metric_coverage_violation(jsonb), pol.tracking_mandatory_default(), rpt.metric_coverage_output(uuid,uuid,uuid,timestamptz) TO c10_definer;
ALTER FUNCTION api.publish_metric_definition(text,uuid,jsonb,text) OWNER TO c10_definer;
ALTER FUNCTION api.publish_report(text,uuid,jsonb,text) OWNER TO c10_definer;
ALTER FUNCTION api.refresh_scoped_projection(text,uuid,jsonb,text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.publish_metric_definition(text,uuid,jsonb,text), api.publish_report(text,uuid,jsonb,text), api.refresh_scoped_projection(text,uuid,jsonb,text)
    TO c10_definer, c10_app_writer;
