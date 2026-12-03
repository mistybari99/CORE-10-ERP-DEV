-- Selected native tables 312, 314 and 315. Migration 011 owns the physical
-- evidence parents. Role assignment and all POL writers remain separate.
CREATE SCHEMA pol;
REVOKE ALL ON SCHEMA pol FROM PUBLIC;

CREATE TABLE pol.capability (
    id uuid PRIMARY KEY,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    handler_key text NOT NULL CHECK (handler_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    schema_version text NOT NULL CHECK (schema_version COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    proof_ref uuid NOT NULL,
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    proof_ref_kind text NOT NULL CHECK (proof_ref_kind = 'aud.evidence_receipt'),
    proof_tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    -- A document alone cannot certify a handler. The immutable scoped receipt
    -- must have a PASS, before any release, handler or platform review checks.
    required_result text GENERATED ALWAYS AS ('PASS'::text) STORED,
    -- No platform-reviewed attestation yet binds this handler and schema to
    -- the tested release and environment. A generic AUD PASS cannot supply it.
    -- Replace this local hold only alongside that native certification path.
    CONSTRAINT capability_platform_attestation_dependency CHECK (false),
    UNIQUE (action_key, schema_version),
    FOREIGN KEY (proof_tenant_id, proof_ref, required_result)
        REFERENCES aud.evidence_receipt (tenant_id, id, result) ON DELETE RESTRICT
);
CREATE INDEX capability_proof_fk ON pol.capability (proof_tenant_id, proof_ref);

-- Table 315 base validation, final/approval_persistence /edit and the exact
-- registered family/schema pairs in FMC_SHARED_POLICY_BINDINGS /definitions.
-- This shape check neither certifies a handler nor selects the legacy untimed
-- variant; replay/compatibility and authority belong to the native producer.
CREATE FUNCTION pol.valid_definition_family(family text, schema_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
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
            ('CAMPAIGN_ATTRIBUTION_METHOD','0.1-cp0024-r2-design-campaign_attribution_method'))
    )
$$;

CREATE TABLE pol.registered_definition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    family_key text NOT NULL,
    version_key text NOT NULL CHECK (version_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    scope_id uuid NOT NULL,
    schema_version text NOT NULL,
    definition_artifact_id uuid NOT NULL,
    definition_hash text NOT NULL CHECK (definition_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    approval_id uuid NOT NULL,
    effective_from timestamptz NOT NULL,
    effective_to timestamptz,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, id, definition_hash),
    UNIQUE (tenant_id, family_key, scope_id, version_key),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, definition_artifact_id, definition_hash)
        REFERENCES ops.evidence_artifact (tenant_id, id, content_hash) ON DELETE RESTRICT,
    CHECK (pol.valid_definition_family(family_key, schema_version)),
    CHECK (effective_to IS NULL OR effective_to > effective_from),
    -- The selected same-tenant pol.review_decision path is not installed.
    -- Replace this hold only with a verified native review FK and producer
    -- that checks intent, purpose, scope, provenance and independent review.
    CONSTRAINT definition_review_dependency CHECK (approval_id IS NULL)
);
CREATE INDEX definition_artifact_fk ON pol.registered_definition (tenant_id, definition_artifact_id);

CREATE FUNCTION pol.valid_policy_definition(body jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
    fields CONSTANT text[] := ARRAY['family','schema_version','artifact_hash','effective_from','parameters'];
    parameter_fields CONSTANT text[] := ARRAY['policy_kind','scope_id','handler_key','rule_definition_id','proof_id'];
    params jsonb := body->'parameters';
    field text;
BEGIN
    IF jsonb_typeof(body) <> 'object' OR jsonb_typeof(params) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF NOT (body ?& fields AND params ?& parameter_fields)
       OR body - fields <> '{}' OR params - parameter_fields <> '{}' THEN RETURN false; END IF;
    IF body->'family' <> '"POLICY"' OR jsonb_typeof(body->'artifact_hash') <> 'string'
       OR (body->>'artifact_hash') COLLATE "C" !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
    IF NOT int.valid_event_fact(jsonb_build_object('key','schema_version','kind','KEY','value',body->'schema_version'))
       OR NOT int.valid_event_fact(jsonb_build_object('key','effective_from','kind','DATETIME','value',body->'effective_from'))
       THEN RETURN false; END IF;
    FOREACH field IN ARRAY parameter_fields LOOP
        IF NOT int.valid_event_fact(jsonb_build_object('key',field,'value',params->field,
            'kind',CASE WHEN field IN ('policy_kind','handler_key') THEN 'KEY' ELSE 'ID' END)) THEN
            RETURN false;
        END IF;
    END LOOP;
    RETURN true;
END
$$;

-- PostgreSQL accepts narrower numeric zone offsets than the RFC 3339 source.
-- Validate the wire timestamp with the pinned B01 checker, then normalize
-- its offset explicitly. Decimal seconds round to the stored microsecond.
CREATE FUNCTION pol.policy_start_matches(value text, expected timestamptz) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
    zone text;
    local_value text;
    minutes_east integer := 0;
    utc_minute timestamptz;
BEGIN
    IF NOT int.valid_event_fact(jsonb_build_object('key','effective_from','kind','DATETIME','value',value))
        THEN RETURN false; END IF;
    IF right(value,1) IN ('Z','z') THEN
        local_value := left(value,-1);
    ELSE
        zone := right(value,6);
        minutes_east := substr(zone,2,2)::integer * 60 + right(zone,2)::integer;
        IF left(zone,1) = '-' THEN minutes_east := -minutes_east; END IF;
        local_value := left(value,-6);
    END IF;
    utc_minute := make_timestamptz(substr(value,1,4)::integer,substr(value,6,2)::integer,
        substr(value,9,2)::integer,substr(value,12,2)::integer,substr(value,15,2)::integer,0,'UTC');
    RETURN utc_minute + make_interval(mins => -minutes_east, secs => substr(local_value,18)::double precision) = expected;
END
$$;

CREATE TYPE pol.policy_kind_range AS RANGE (subtype = text, collation = "C");
CREATE TABLE pol.policy_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    scope_id uuid NOT NULL,
    policy_kind text NOT NULL CHECK (policy_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    definition jsonb NOT NULL CHECK (pol.valid_policy_definition(definition)),
    effective_from timestamptz NOT NULL,
    effective_to timestamptz,
    proof_ref uuid NOT NULL,
    proof_ref_kind text NOT NULL CHECK (proof_ref_kind = 'aud.evidence_receipt'),
    rule_definition_id uuid GENERATED ALWAYS AS ((definition #>> '{parameters,rule_definition_id}')::uuid) STORED NOT NULL,
    definition_hash text GENERATED ALWAYS AS (definition->>'artifact_hash') STORED NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, policy_kind, effective_from),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, proof_ref) REFERENCES aud.evidence_receipt (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id, rule_definition_id, definition_hash)
        REFERENCES pol.registered_definition (tenant_id, scope_id, id, definition_hash) ON DELETE RESTRICT,
    CHECK (definition #>> '{parameters,policy_kind}' = policy_kind
       AND (definition #>> '{parameters,scope_id}')::uuid = scope_id
       AND (definition #>> '{parameters,proof_id}')::uuid = proof_ref
       AND pol.policy_start_matches(definition->>'effective_from',effective_from)),
    CHECK (effective_to IS NULL OR effective_to > effective_from),
    CHECK (effective_from >= created_at),
    -- Definition registration has a different authority from publishing that
    -- definition for this target. Keep the latter closed until its exact
    -- independent review, typed handler and scoped proof can be bound here.
    CONSTRAINT policy_version_publication_proof_dependency CHECK (false),
    EXCLUDE USING gist (
        iam.tenant_identity_range(tenant_id, tenant_id, '[]') WITH &&,
        iam.tenant_identity_range(scope_id, scope_id, '[]') WITH &&,
        pol.policy_kind_range(policy_kind, policy_kind, '[]') WITH &&,
        tstzrange(effective_from, effective_to, '[)') WITH &&)
);
CREATE INDEX policy_proof_fk ON pol.policy_version (tenant_id, proof_ref);
CREATE INDEX policy_definition_fk ON pol.policy_version (tenant_id, scope_id, rule_definition_id);

-- The definition row is immutable. Its full validity window must contain
-- the policy window, including an unbounded end, before publication.
CREATE FUNCTION pol.require_definition_interval() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM pol.registered_definition AS d
        WHERE (d.tenant_id,d.scope_id,d.id) = (NEW.tenant_id,NEW.scope_id,NEW.rule_definition_id)
          AND tstzrange(d.effective_from,d.effective_to,'[)')
              @> tstzrange(NEW.effective_from,NEW.effective_to,'[)')) THEN
        RAISE EXCEPTION 'Policy window exceeds registered definition' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END
$$;
CREATE TRIGGER check_definition_interval AFTER INSERT ON pol.policy_version
FOR EACH ROW EXECUTE FUNCTION pol.require_definition_interval();

-- Facts record the original reviewed version. A new version and its own proof
-- are required for a correction. Generic rewrites could reassign old consumers.
CREATE TRIGGER immutable_capability BEFORE UPDATE OR DELETE ON pol.capability
FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_definition BEFORE UPDATE OR DELETE ON pol.registered_definition
FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_policy BEFORE UPDATE OR DELETE ON pol.policy_version
FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();

ALTER TABLE pol.capability ENABLE ROW LEVEL SECURITY;
ALTER TABLE pol.capability FORCE ROW LEVEL SECURITY;
ALTER TABLE pol.registered_definition ENABLE ROW LEVEL SECURITY;
ALTER TABLE pol.registered_definition FORCE ROW LEVEL SECURITY;
ALTER TABLE pol.policy_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE pol.policy_version FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pol.capability, pol.registered_definition, pol.policy_version FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pol FROM PUBLIC;
REVOKE ALL ON TYPE pol.policy_kind_range FROM PUBLIC;
