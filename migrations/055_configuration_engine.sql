-- M055 slice G configuration engine (C10-DEC-0016 allocation G 055; Owner partial start 2026-12-08, governance/B02.json
--   foundation_closure_register.owner_decision_g_partial_start_2026_12_08 decision_1_g4 / decision_2_b02_exit / held_with_reentry;
--   mc04_rulings_2026_12_08 /tracking; thread contracts K-1..K-7). Frozen design: G Revision 3 (independent review round 2: FREEZE).
-- Sources: src/02_COMMAND_DESIGN_CANDIDATE.json C/11 DefineAttribute (0.4 request; 0.5 adds expected_version), C/8 EnableTracking (0.4; 0.5
--   adds the SCOPE / ITEM / ITEM_CLASS selector and expected_version), C/300 CreateImpactPreview; 02_UNIFIED_HELD_DESIGN_REGISTRY.json
--   configuration_controls/0..2 (0.26r-held-control: ResolveEffectiveConfiguration request/result schema and its 59 setting keys,
--   PublishConfigurationAssignment with its 29 generic-assignment keys, ResetConfigurationAssignment); src/01_TABLE_DESIGN_CANDIDATE.json
--   T/311 pol.attribute_schema, T/317 pol.tracking_version, T/476 pol.configuration_assignment_event, T/395 sim.impact_preview,
--   T/399 sim.simulation_run, T/398 sim.scenario, T/390 sim.assumption_set, T/466 ops.configuration_source_member,
--   T/456 ops.configuration_consumption_receipt (columns, unique keys and normalized FK designs as listed there, with the deltas below).
--
-- WHAT THIS ADDS
--   * Exactly the Owner's nine tables (G-4), each FORCE RLS with c10_definer policies tenant_id = aud.rls_tenant(), append-only (UPDATE,
--     DELETE, TRUNCATE refused by iam.reject_identity_retarget, called not replaced), no client privilege, and an insert guard
--     (pol.guard_configuration_insert): pol.attribute_schema accepts rows only from c10_definer (api.define_attribute); the other eight have
--     NO producer in G and refuse every insert with 55000. c10_definer: SELECT on the nine, INSERT on pol.attribute_schema only.
--   * T/311 successor (FND-B02-24): typed columns allowed_values, precision, units (CHECK NULL), rule_handler (CHECK NULL), definition_hash
--     GENERATED ALWAYS AS (api._payload_hash(definition)) STORED, command_receipt_id; definition.parameters bound to the typed columns by
--     pol.valid_attribute_definition; named holds attribute_reference_held, attribute_subject_kind_held, attribute_units_held,
--     attribute_rule_handler_held; state ACTIVE only; UNIQUE (tenant_id, id, entity_kind, attribute_key, value_type, definition_hash) as the
--     composite FK target for B03.
--   * T/317 successor: selector_kind (CHECK tracking_selector_target_held: SCOPE only), preview_id -> sim.impact_preview, command_receipt_id;
--     mode enum; UNIQUE per (scope, dimension, selector_kind) on effective_from and on version. Created, never written in G.
--   * api.define_attribute (DefineAttribute, C/11): TEXT, DECIMAL, INTEGER, BOOLEAN, DATE, ENUM at TENANT and BUSINESS scopes; one RECORDED
--     receipt (CR-B02-055/attribute/v1, committed_at NULL, effect_refs '[]'), one occurrence, one 049 audit record, one 051 scope decision.
--   * api.resolve_effective_configuration (0.26r control, CURRENT view, read-only: writes nothing): attribute.schema from rows (BUSINESS row
--     ACTIVE over the tenant-root row INHERITED; none -> NO_CURRENT_EFFECT ["NO_SOURCE_ROW_AT_AS_OF"]); tracking.dimension always BLOCKED
--     ["HELD","TRACKING_MANDATORY_SOURCE_ABSENT"]; the other 57 setting keys UNSUPPORTED ["SETTING_FAMILY_NOT_BUILT_IN_G"]. DEFAULT is never
--     produced.
--   * api.enable_tracking (EnableTracking, C/8): request validation, then 55000 for every request (no authority, admission, lock or write).
--   * Stubs api.create_impact_preview, api.publish_configuration_assignment, api.reset_configuration_assignment: validation, then 55000.
--   * Registry (K-1): iam.grantable_action DefineAttribute, ResolveEffectiveConfiguration, EnableTracking (NONMONETARY, 055, SUPPORTED,
--     first_owner_default false); none for the three stubs and none for a historical-view key. Work class (K-5): DefineAttribute and
--     ResolveEffectiveConfiguration MANDATORY (the only two G functions that call the one-argument 054 admission). No support table (K-2).
--   * K-3: no earlier function is replaced.
--
-- HELD (55000, at request validation, before authority, admission and any write; the idempotency key binds nothing), with re-entry
--   Owner-named (held_with_reentry/0..4):
--   H-55-1 EnableTracking commit: PREVIEW_CHAIN_HELD; re-entry before B04 admission (B04 stock lot and expiry stand on it): TR-01..TR-08 of
--          mc04_rulings_2026_12_08. A tenant grant of EnableTracking has no effect in G (intended: the row is registered once for re-entry).
--   H-55-2 DefineAttribute value_type REFERENCE: ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED; re-entry B03 S3b (item, variant, barcode, catalog,
--          retirement).
--   H-55-3 DefineAttribute rule_handler: ATTRIBUTE_RULE_HANDLER_NOT_CERTIFIED; re-entry B03 S3a: C/301 -> C/299 -> POL review -> C/278
--          (family producer conditional on B03 material decision E-2).
--   H-55-4 DefineAttribute units: ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED; re-entry B03 S3a: T248 mdm.unit.
--   H-55-5 DefineAttribute entity_kind other than mdm.party / mdm.item_variant: ATTRIBUTE_SUBJECT_REGISTRY_NOT_FOUND; re-entry B03 S3b.
--          Precedence when several hit: H-55-2, -3, -4, -5 (the Owner's list order). Owner decision 2 keeps exactly these four at B02 exit.
--   Other held parts (G-4: each opens only when its own precondition passes):
--   H-55-6 EnableTracking selector ITEM: TRACKING_SELECTOR_ITEM_PARENT_NOT_ADMITTED; re-entry with the B03 item writer (T/241 mdm.item) and a
--          reviewed typed_binding delta. H-55-7 selector ITEM_CLASS: TRACKING_SELECTOR_ITEM_CLASS_PARENT_NOT_ADMITTED; re-entry with an
--          admitted typed CATEGORY/KNOWLEDGE parent and a reviewed typed_binding delta. Both refused before any target is read.
--   H-55-8 CreateImpactPreview (C/300): PREVIEW_CHAIN_HELD; re-entry when the formula_version_ref producer is released (07E40R SIM_MODEL
--          HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW) and the read-only preview chain is reviewed.
--   H-55-9 PublishConfigurationAssignment SET: PUBLISH_SET_SOURCE_MEMBER_HELD; re-entry after Build GO with explicit version approval
--          (04_TYPED_SOURCE_MEMBER_REGISTRY typed_XOR; 07E29R/08 entry 18) and the read-only preview chain. tracking.dimension and
--          attribute.schema are refused before it (23514 generic_assignment_not_allowed: not in the 29 generic-assignment keys).
--   H-55-10 ResetConfigurationAssignment: PREVIEW_CHAIN_HELD; re-entry after PublishConfigurationAssignment and the read-only preview chain.
--   H-55-11 ResolveEffectiveConfiguration AUTHORIZED_HISTORICAL view: RESOLVE_HISTORICAL_VIEW_HELD; re-entry: separate authority per source;
--          opens with its own action key in a later approved delta (no key is invented here).
--   Flag for B02 exit (Lead): FND-B02-22 (assignment control, writer HELD) and register row C029 are not closed by G.
--
-- LOCK ORDER (K-4). api.define_attribute: bound subject -> read committed -> validation incl. Owner holds -> (no exclusive barrier: a typed
--   registry definition changes no authority, policy version, support or tenant state; the SHARED barrier is taken inside the authority
--   proof) -> api._mint_scoped (exact-scope grant, R-08 OFF; writes the ALLOW iam.scope_decision) -> api._aud_context -> step 4 admission ->
--   key lock 'pol.attribute_schema.key:<tenant>:<key>' + replay read -> live effective_from (disclosed limit (j)) -> scope kind
--   (TENANT/BUSINESS) -> scope-FREE domain lock
--   'pol.attribute_schema:<tenant>:<entity_kind>:<attribute_key>' (every scope of one key serializes, so the one-type rule is race-free) ->
--   occurrence, receipt, row, audit (049 lock 'aud.audit_record:<tenant>' last). api.resolve_effective_configuration: bound subject -> read
--   committed -> validation (historical view HELD here) -> api._prove_scoped (inserts nothing) -> api._aud_context -> admission -> reads; no
--   key lock. EnableTracking and the stubs stop at validation. At the tracking re-entry EnableTracking takes the exclusive barrier first.
-- RESOURCE ADMISSION (K-5). sas.resource_admission('DefineAttribute') and ('ResolveEffectiveConfiguration'), both MANDATORY, after the authority
--   step and before the key lock (K-4 step 4). Disclosed (054): under UNAVAILABLE an idempotent replay of a committed DefineAttribute key is
--   HELD too, because the replay read sits after admission. EnableTracking and the three stubs have no admission call and no work-class row.
--
-- DISCLOSED LIMITS
--   (a) definition_hash = api._payload_hash(definition) (038): sha256 of jsonb::text (UTF-8), i.e. PostgreSQL's jsonb text output, which is
--       deterministic for equal jsonb values and survives dump/restore (jsonb is re-parsed into the same value; section 9 pins a vector and
--       the suite recomputes every row through a text round trip). It is NOT the sorted-key compact form used for source records.
--   (b) artifact_hash = api._payload_hash(definition->'parameters'): a content hash of the typed parameters; no evidence artifact is implied.
--   (c) An empty allowed_values array is normalized to absent before hashing and storage: ENUM with [] is 23514 attribute_type_incoherent;
--       TEXT with [] is the same request as TEXT without allowed_values (same payload hash, same row, replayable).
--   (d) policy_epoch (Lead proposal, no source producer found) = coalesce(max(iam.authority_revision.epoch), 0) for (tenant, scope_ref): it
--       counts authority revisions at the EXACT scope only; a revision at an ancestor scope does not move it.
--   (e) A 42501 'authority held' refusal carries the 051 fact in DETAIL; its message text is fixed, the DETAIL varies with the caller's state
--       (NOT_A_MEMBER, NO_CURRENT_GRANT, ...) and never with the existence of an attribute row; no key, scope id or value is in any error text.
--   (f) Missing expected_version on an existing key -> 23514 expected_version_required; stale -> 40001 stale_expected_version (052 precedent).
--       effective_from equal to the latest on that key -> 23505; earlier -> 23514; older than the 5-second tolerance -> 23514
--       effective_time_not_live; later instants are allowed (scheduled versions).
--   (g) T/466 and T/456 forward FKs (55 columns whose targets are absent from 001-054 and from the nine) are omitted and the columns
--       constrained to NULL; every T/466 source column except pol_tracking_version_id and pol_attribute_schema_id is constrained to NULL.
--   (h) The receipt row is inserted before the attribute row (the row's FK references it), as 054 api.enroll_device; one transaction.
--   (i) The resolver's DETAIL-free 23503 configuration_selector_unknown is the same for an unknown id and another tenant's id (RLS and the
--       tenant predicate hide it).
--   (j) Disclosed deviation from design 5.3 item 4 (code review G round 1, M1): the effective_from live check (older than 5 s -> 23514
--       effective_time_not_live) runs AFTER the key lock and replay read, not at request validation. Otherwise a client retry of a committed
--       DefineAttribute more than 5 s after the commit (same key, same payload, same effective_from) is refused instead of answered with the
--       original result. A new request with a backdated instant is still refused before any write (B02, A17; D07 pins the replay). Precedent:
--       051 (replay at 406, grant_interval_not_live at 437), 054 (replay 332 -> _live_instant 347; 397 -> 410; 780 -> 784), and 050, which
--       calls api._live_instant after its replay read. Consequence: an ungranted caller with a backdated instant now gets 42501, not 23514.

-- REGISTER NOTES FOR RE-ENTRY (code review G round 1; comments only, nothing is built for them here)
--   R-1 pol.guard_configuration_insert is extra hardening beyond the frozen design (the producer guard on the nine). Every re-entry writer
--       for one of the eight producer-less tables must take it over under K-3 (replace it in its own reviewed migration and say so), not
--       bypass or silently drop it.
--   R-2 Resolve: valid_until of an INHERITED (tenant-root) winner does not reflect a BUSINESS row scheduled later at the requested scope,
--       which will take over at its effective_from. Design gap; to be settled at re-entry of the resolver's later views.
--   R-3 The six single-column T/466 FKs to platform tables (pro_profile_version_id, sas_activation_policy_version_id, sas_plan_version_id,
--       sas_resource_budget_id, sas_resource_mode_history_id, sas_tenant_class_history_id: no tenant_id in the key) are declared, but their
--       columns are CHECK NULL today (disclosed limit (g)), so they constrain nothing yet. Recheck each target and the missing tenant binding
--       at the T/466 producer re-entry.
--   R-4 Resolve with a record_ref that names an existing row of a SIBLING scope in the same tenant returns NO_CURRENT_EFFECT, not 23503
--       configuration_selector_unknown. It reveals only that the uuid exists in the caller's tenant (never another tenant's row).
--   R-5 Suite G10: the "fixture source member" and "stale review" cases pass random UUIDs; the publish stub refuses at validation before any
--       read, so these case names claim more than they test. They become real cases only at the PublishConfigurationAssignment re-entry.

DO $$ BEGIN
    IF to_regprocedure('sas.resource_admission(text)') IS NULL OR to_regclass('sas.action_work_class') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('api._prove_scoped(text,uuid,uuid,text)') IS NULL
       OR to_regprocedure('api._payload_hash(jsonb)') IS NULL OR to_regprocedure('api._append_audit(uuid,uuid,uuid,uuid,text,text,uuid,character)') IS NULL
       OR to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regclass('iam.grantable_action') IS NULL THEN
        RAISE EXCEPTION '055 requires 038, 048, 049, 051 and 054' USING ERRCODE='55000'; END IF;
    IF to_regnamespace('sim') IS NOT NULL OR to_regclass('pol.attribute_schema') IS NOT NULL OR to_regclass('pol.tracking_version') IS NOT NULL THEN
        RAISE EXCEPTION '055 expects no sim schema and no G table before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. schema sim (T/390, T/395, T/398, T/399)
CREATE SCHEMA sim;
REVOKE ALL ON SCHEMA sim FROM PUBLIC;
GRANT USAGE ON SCHEMA sim TO c10_definer;

-- ---------------------------------------------------------------- 2. the T/311 definition check helper (private, IMMUTABLE, INVOKER)
-- definition.parameters equal to the typed columns, built from them (optional keys absent when NULL); allowed_values items 1..4000 characters,
-- unique, at most 1000; artifact_hash = api._payload_hash(parameters); effective_from rendered in UTC with microseconds.
CREATE FUNCTION pol.valid_attribute_definition(p_definition jsonb, p_scope uuid, p_entity_kind text, p_attribute_key text, p_value_type text,
    p_sensitivity text, p_allowed_values text[], p_precision integer, p_units text, p_rule_handler text, p_effective_from timestamptz)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE pr jsonb;
BEGIN
    IF p_definition IS NULL OR jsonb_typeof(p_definition)<>'object' THEN RETURN false; END IF;
    IF p_allowed_values IS NOT NULL AND (cardinality(p_allowed_values) NOT BETWEEN 1 AND 1000 OR array_ndims(p_allowed_values)<>1
       OR array_position(p_allowed_values, NULL) IS NOT NULL
       OR EXISTS (SELECT FROM unnest(p_allowed_values) v WHERE char_length(v) NOT BETWEEN 1 AND 4000)
       OR (SELECT count(DISTINCT v) FROM unnest(p_allowed_values) v) <> cardinality(p_allowed_values)) THEN RETURN false; END IF;
    pr := jsonb_build_object('entity_kind',p_entity_kind,'attribute_key',p_attribute_key,'value_type',p_value_type,'scope_id',p_scope::text,
                             'sensitivity',p_sensitivity)
          || CASE WHEN p_allowed_values IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('allowed_values',to_jsonb(p_allowed_values)) END
          || CASE WHEN p_precision IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('precision',p_precision) END
          || CASE WHEN p_units IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('units',p_units) END
          || CASE WHEN p_rule_handler IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('rule_handler',p_rule_handler) END;
    RETURN coalesce((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_definition) k) = ARRAY['artifact_hash','effective_from','family','parameters','schema_version']::text[]
           AND p_definition->'family' = '"ATTRIBUTE"'::jsonb
           AND p_definition->'schema_version' = '"0.5-g055-fnd24-attribute-schema"'::jsonb
           AND p_definition->'parameters' = pr
           AND p_definition->>'artifact_hash' = api._payload_hash(pr)::text
           AND p_definition->>'effective_from' = to_char(p_effective_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), false);
END $$;

-- ---------------------------------------------------------------- 3. the nine tables (G-4)
-- T/398 sim.scenario (3 FKs). No writer in G (CreateImpactPreview HELD).
CREATE TABLE sim.scenario (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scope_id uuid NOT NULL,
    scenario_key text NOT NULL CHECK (scenario_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    owner_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    baseline_hash char(64) NOT NULL CHECK (baseline_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    cutoff timestamptz NOT NULL CHECK (isfinite(cutoff)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, scenario_key),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX scenario_owner ON sim.scenario(tenant_id, owner_principal_id);

-- T/390 sim.assumption_set (3 FKs). formula_version_ref has no admitted producer ([SIMC] HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW).
CREATE TABLE sim.assumption_set (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scenario_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision >= 0),
    typed_inputs jsonb NOT NULL CHECK (jsonb_typeof(typed_inputs)='object'),
    formula_version_ref uuid NOT NULL,
    coverage text NOT NULL CHECK (coverage COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scenario_id, revision),
    FOREIGN KEY (tenant_id, scenario_id) REFERENCES sim.scenario(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, formula_version_ref) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX assumption_set_formula ON sim.assumption_set(tenant_id, formula_version_ref);

-- T/399 sim.simulation_run (3 FKs).
CREATE TABLE sim.simulation_run (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scenario_id uuid NOT NULL,
    assumption_set_id uuid NOT NULL,
    input_hash char(64) NOT NULL CHECK (input_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    result_hash char(64) CHECK (result_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scenario_id, input_hash),
    FOREIGN KEY (tenant_id, scenario_id) REFERENCES sim.scenario(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, assumption_set_id) REFERENCES sim.assumption_set(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX simulation_run_assumption ON sim.simulation_run(tenant_id, assumption_set_id);

-- T/395 sim.impact_preview (4 FKs).
CREATE TABLE sim.impact_preview (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    run_id uuid NOT NULL,
    target_action_key text NOT NULL CHECK (target_action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    target_payload_hash char(64) NOT NULL CHECK (target_payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    input_snapshot_hash char(64) NOT NULL CHECK (input_snapshot_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    policy_digest char(64) NOT NULL CHECK (policy_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    authority_epoch bigint NOT NULL CHECK (authority_epoch >= 0),
    preview_evidence_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
    coverage_state text NOT NULL CHECK (coverage_state IN ('COMPLETE','PARTIAL','UNKNOWN')),
    CHECK (expires_at > created_at),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, run_id, target_action_key, target_payload_hash, input_snapshot_hash, policy_digest, authority_epoch),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, run_id) REFERENCES sim.simulation_run(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, preview_evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX impact_preview_run ON sim.impact_preview(tenant_id, run_id);
CREATE INDEX impact_preview_evidence ON sim.impact_preview(tenant_id, preview_evidence_id);

-- T/456 ops.configuration_consumption_receipt (4 FKs; the forward FK to sas.tenant_activation_attestation is omitted, its column NULL).
CREATE TABLE ops.configuration_consumption_receipt (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    command_receipt_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    dispatch_key text NOT NULL CHECK (dispatch_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    decision_ordinal bigint NOT NULL CHECK (decision_ordinal >= 1),
    resolved_manifest_digest char(64) NOT NULL CHECK (resolved_manifest_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    selected_version_digest char(64) CHECK (selected_version_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    applicability_digest char(64) NOT NULL CHECK (applicability_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    consumption_state text NOT NULL CHECK (consumption_state IN ('APPLIED','NOT_APPLICABLE','HELD','NO_CHANGE')),
    reason_key text NOT NULL CHECK (reason_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    authorization_decision_id uuid,
    postcondition_digest char(64) CHECK (postcondition_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    platform_activation_attestation_id uuid CONSTRAINT consumption_attestation_forward_held CHECK (platform_activation_attestation_id IS NULL),
    CHECK (consumption_state<>'APPLIED' OR postcondition_digest IS NOT NULL),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, command_receipt_id, dispatch_key, decision_ordinal),
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authorization_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX consumption_receipt_scope ON ops.configuration_consumption_receipt(tenant_id, scope_id);
CREATE INDEX consumption_receipt_decision ON ops.configuration_consumption_receipt(tenant_id, authorization_decision_id);

-- T/311 pol.attribute_schema successor (3 FKs). Writer: api.define_attribute.
CREATE TABLE pol.attribute_schema (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scope_id uuid NOT NULL,
    entity_kind text NOT NULL CHECK (entity_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    attribute_key text NOT NULL CHECK (attribute_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    value_type text NOT NULL CHECK (value_type IN ('TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM','REFERENCE')),
    sensitivity text NOT NULL CHECK (sensitivity COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    definition jsonb NOT NULL,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    state text NOT NULL CHECK (state = 'ACTIVE'),
    allowed_values text[],
    "precision" integer CHECK ("precision" >= 0),
    units text,
    rule_handler text,
    definition_hash char(64) GENERATED ALWAYS AS (api._payload_hash(definition)) STORED,
    command_receipt_id uuid NOT NULL,
    CONSTRAINT attribute_reference_held CHECK (value_type <> 'REFERENCE'),
    CONSTRAINT attribute_subject_kind_held CHECK (entity_kind IN ('mdm.party','mdm.item_variant')),
    CONSTRAINT attribute_units_held CHECK (units IS NULL),
    CONSTRAINT attribute_rule_handler_held CHECK (rule_handler IS NULL),
    CONSTRAINT attribute_allowed_values_enum_only CHECK ((value_type = 'ENUM') = (allowed_values IS NOT NULL)),
    CONSTRAINT attribute_precision_decimal_only CHECK ("precision" IS NULL OR value_type = 'DECIMAL'),
    CONSTRAINT attribute_schema_definition_matches CHECK (pol.valid_attribute_definition(definition, scope_id, entity_kind, attribute_key, value_type,
        sensitivity, allowed_values, "precision", units, rule_handler, effective_from)),
    CHECK (updated_at = created_at),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, entity_kind, attribute_key, value_type, definition_hash),
    UNIQUE (tenant_id, scope_id, entity_kind, attribute_key, version),
    UNIQUE (tenant_id, scope_id, entity_kind, attribute_key, effective_from),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX attribute_schema_key ON pol.attribute_schema(tenant_id, entity_kind, attribute_key);

-- T/317 pol.tracking_version successor (5 FKs). Created, never written in G (EnableTracking HELD).
CREATE TABLE pol.tracking_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scope_id uuid NOT NULL,
    dimension_key text NOT NULL CHECK (dimension_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    mode text NOT NULL CHECK (mode IN ('REQUIRED','OPTIONAL','UNTRACKED')),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    effective_to timestamptz CHECK (effective_to IS NULL OR effective_to > effective_from),
    policy_version_id uuid NOT NULL,
    selector_kind text NOT NULL CHECK (selector_kind IN ('SCOPE','ITEM','ITEM_CLASS')),
    preview_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    CONSTRAINT tracking_selector_target_held CHECK (selector_kind = 'SCOPE'),
    CHECK (updated_at = created_at),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, dimension_key, selector_kind, effective_from),
    UNIQUE (tenant_id, scope_id, dimension_key, selector_kind, version),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, policy_version_id) REFERENCES pol.policy_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, preview_id) REFERENCES sim.impact_preview(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX tracking_version_policy ON pol.tracking_version(tenant_id, policy_version_id);
CREATE INDEX tracking_version_preview ON pol.tracking_version(tenant_id, preview_id);

-- T/466 ops.configuration_source_member (25 FKs: tenant, receipt, snapshot provenance and the 22 source columns whose targets exist; the 54
-- forward source columns have no FK). Exactly one source column is non-NULL and it matches source_kind; only the two admitted typed choices
-- (pol_tracking_version_id, pol_attribute_schema_id; [SMR] /TENANT) may be non-NULL.
CREATE TABLE ops.configuration_source_member (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    receipt_id uuid NOT NULL,
    member_ordinal bigint NOT NULL CHECK (member_ordinal >= 1),
    source_kind text NOT NULL CHECK (source_kind COLLATE "C" ~ '^[a-z_]{1,32}\.[a-z_]{1,63}$'),
    role text NOT NULL CHECK (role IN ('VERSION_OR_VERIFIED_BASIS','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','SUPPORTING_FACT_OR_OUTPUT')),
    observed_version_digest char(64) NOT NULL CHECK (observed_version_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_digest char(64) NOT NULL CHECK (projection_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_schema_key text NOT NULL CHECK (projection_schema_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    source_snapshot_ref text NOT NULL CHECK (source_snapshot_ref COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    snapshot_provenance_id uuid NOT NULL,
    agr_agreement_version_id uuid, agr_marketing_contribution_id uuid, ast_maintenance_plan_id uuid, ast_warranty_claim_id uuid,
    aud_release_gate_id uuid, cmp_tax_rule_version_id uuid, com_benefit_id uuid, com_channel_page_id uuid, com_consent_record_id uuid,
    com_customer_remedy_id uuid, com_customer_subscription_id uuid, com_dealer_rebate_id uuid, com_menu_version_id uuid, com_order_line_id uuid,
    com_price_rule_id uuid, com_support_case_id uuid, fin_account_plan_id uuid, fin_consolidation_perimeter_id uuid, fin_cost_layer_id uuid,
    fin_fiscal_period_id uuid, fin_fx_rate_version_id uuid, hr_compensation_version_id uuid, hr_competency_id uuid, hr_exit_clearance_id uuid,
    hr_leave_policy_version_id uuid, hr_position_id uuid, hr_shift_id uuid, hr_training_evidence_id uuid, hr_work_calendar_id uuid,
    iam_authority_grant_id uuid, int_ai_invocation_id uuid, int_provider_connection_id uuid, inv_count_adjustment_id uuid,
    inv_count_session_id uuid, inv_fefo_exception_id uuid, inv_quality_hold_id uuid, inv_quality_inspection_id uuid, inv_stock_lot_id uuid,
    job_boq_line_id uuid, job_boq_version_id uuid, job_crop_plan_id uuid, job_retention_claim_id uuid, mdm_conversion_id uuid,
    mfg_recipe_version_id uuid, ops_paper_form_version_id uuid, org_legal_entity_id uuid, org_locale_policy_id uuid,
    org_presentation_version_id uuid, pay_cash_shift_id uuid, pol_attribute_schema_id uuid, pol_policy_version_id uuid,
    pol_registered_definition_id uuid, pol_tracking_version_id uuid, pro_activation_plan_id uuid, pro_capability_assignment_id uuid,
    pro_capability_assignment_event_id uuid, pro_compatibility_rule_id uuid, pro_pack_version_id uuid, pro_profile_version_id uuid,
    pur_supplier_qualification_id uuid, rec_retention_policy_id uuid, rpt_demand_proposal_id uuid, rpt_metric_definition_id uuid,
    sas_activation_policy_version_id uuid, sas_entitlement_id uuid, sas_franchise_terms_id uuid, sas_owned_portfolio_membership_id uuid,
    sas_plan_version_id uuid, sas_resource_budget_id uuid, sas_resource_mode_history_id uuid, sas_subscription_term_history_id uuid,
    sas_tenant_class_history_id uuid, sim_assumption_set_id uuid, tre_budget_envelope_id uuid, tre_credit_policy_id uuid,
    tre_restricted_fund_id uuid,
    CONSTRAINT source_member_exactly_one_source CHECK (num_nonnulls(agr_agreement_version_id, agr_marketing_contribution_id, ast_maintenance_plan_id,
        ast_warranty_claim_id, aud_release_gate_id, cmp_tax_rule_version_id, com_benefit_id, com_channel_page_id, com_consent_record_id,
        com_customer_remedy_id, com_customer_subscription_id, com_dealer_rebate_id, com_menu_version_id, com_order_line_id, com_price_rule_id,
        com_support_case_id, fin_account_plan_id, fin_consolidation_perimeter_id, fin_cost_layer_id, fin_fiscal_period_id, fin_fx_rate_version_id,
        hr_compensation_version_id, hr_competency_id, hr_exit_clearance_id, hr_leave_policy_version_id, hr_position_id, hr_shift_id,
        hr_training_evidence_id, hr_work_calendar_id, iam_authority_grant_id, int_ai_invocation_id, int_provider_connection_id,
        inv_count_adjustment_id, inv_count_session_id, inv_fefo_exception_id, inv_quality_hold_id, inv_quality_inspection_id, inv_stock_lot_id,
        job_boq_line_id, job_boq_version_id, job_crop_plan_id, job_retention_claim_id, mdm_conversion_id, mfg_recipe_version_id,
        ops_paper_form_version_id, org_legal_entity_id, org_locale_policy_id, org_presentation_version_id, pay_cash_shift_id,
        pol_attribute_schema_id, pol_policy_version_id, pol_registered_definition_id, pol_tracking_version_id, pro_activation_plan_id,
        pro_capability_assignment_id, pro_capability_assignment_event_id, pro_compatibility_rule_id, pro_pack_version_id, pro_profile_version_id,
        pur_supplier_qualification_id, rec_retention_policy_id, rpt_demand_proposal_id, rpt_metric_definition_id, sas_activation_policy_version_id,
        sas_entitlement_id, sas_franchise_terms_id, sas_owned_portfolio_membership_id, sas_plan_version_id, sas_resource_budget_id,
        sas_resource_mode_history_id, sas_subscription_term_history_id, sas_tenant_class_history_id, sim_assumption_set_id, tre_budget_envelope_id,
        tre_credit_policy_id, tre_restricted_fund_id) = 1),
    CONSTRAINT source_member_kind_matches CHECK ((source_kind = 'pol.tracking_version' AND pol_tracking_version_id IS NOT NULL)
        OR (source_kind = 'pol.attribute_schema' AND pol_attribute_schema_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, receipt_id, member_ordinal),
    FOREIGN KEY (tenant_id, receipt_id) REFERENCES ops.configuration_consumption_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, snapshot_provenance_id) REFERENCES ops.artifact_provenance(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, iam_authority_grant_id) REFERENCES iam.authority_grant(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, org_legal_entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, org_locale_policy_id) REFERENCES org.locale_policy(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pol_attribute_schema_id) REFERENCES pol.attribute_schema(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pol_policy_version_id) REFERENCES pol.policy_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pol_registered_definition_id) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pol_tracking_version_id) REFERENCES pol.tracking_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pro_activation_plan_id) REFERENCES pro.activation_plan(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pro_capability_assignment_id) REFERENCES pro.capability_assignment(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pro_capability_assignment_event_id) REFERENCES pro.capability_assignment_event(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pro_compatibility_rule_id) REFERENCES pro.compatibility_rule(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, pro_pack_version_id) REFERENCES pro.pack_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (pro_profile_version_id) REFERENCES pro.profile_version(id) ON DELETE RESTRICT,
    FOREIGN KEY (sas_activation_policy_version_id) REFERENCES sas.activation_policy_version(id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, sas_entitlement_id) REFERENCES sas.entitlement(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, sas_owned_portfolio_membership_id) REFERENCES sas.owned_portfolio_membership(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (sas_plan_version_id) REFERENCES sas.plan_version(id) ON DELETE RESTRICT,
    FOREIGN KEY (sas_resource_budget_id) REFERENCES sas.resource_budget(id) ON DELETE RESTRICT,
    FOREIGN KEY (sas_resource_mode_history_id) REFERENCES sas.resource_mode_history(id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, sas_subscription_term_history_id) REFERENCES sas.subscription_term_history(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (sas_tenant_class_history_id) REFERENCES sas.tenant_class_history(id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, sim_assumption_set_id) REFERENCES sim.assumption_set(tenant_id, id) ON DELETE RESTRICT
);
-- the 74 source columns that are not an admitted typed choice: NULL (the 54 forward ones and the 20 whose targets exist)
DO $$ DECLARE c text; BEGIN
    FOR c IN SELECT a.attname FROM pg_attribute a WHERE a.attrelid='ops.configuration_source_member'::regclass AND a.attnum>0 AND NOT a.attisdropped
              AND a.attnum > (SELECT x.attnum FROM pg_attribute x WHERE x.attrelid='ops.configuration_source_member'::regclass AND x.attname='snapshot_provenance_id')
              AND a.attname NOT IN ('pol_tracking_version_id','pol_attribute_schema_id') ORDER BY a.attnum LOOP
        EXECUTE format('ALTER TABLE ops.configuration_source_member ADD CONSTRAINT %I CHECK (%I IS NULL)', 'source_member_'||c||'_held', c);
    END LOOP;
    IF (SELECT count(*) FROM pg_constraint k WHERE k.conrelid='ops.configuration_source_member'::regclass AND k.conname ~ '^source_member_.*_held$') <> 74 THEN
        RAISE EXCEPTION '055: expected 74 held source columns on T/466'; END IF;
END $$;
CREATE INDEX source_member_tracking ON ops.configuration_source_member(tenant_id, pol_tracking_version_id);
CREATE INDEX source_member_attribute ON ops.configuration_source_member(tenant_id, pol_attribute_schema_id);
CREATE INDEX source_member_provenance ON ops.configuration_source_member(tenant_id, snapshot_provenance_id);

-- T/476 pol.configuration_assignment_event (7 FKs; FE-004 preview_id and FE-039 source_member_id are real FKs). No writer in G.
CREATE TABLE pol.configuration_assignment_event (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    setting_key text NOT NULL CHECK (setting_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    selector_digest char(64) NOT NULL CHECK (selector_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    selector_projection jsonb NOT NULL CHECK (jsonb_typeof(selector_projection)='object'),
    definition_version_key text NOT NULL CHECK (definition_version_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    source_member_id uuid,
    prior_event_id uuid,
    event_kind text NOT NULL CHECK (event_kind IN ('SET','RESET')),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    valid_until timestamptz CHECK (valid_until IS NULL OR valid_until > effective_at),
    review_decision_id uuid NOT NULL,
    preview_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    event_version bigint NOT NULL CHECK (event_version >= 1),
    -- SET requires a source member; RESET forbids one and references the SET it closes
    CHECK ((event_kind = 'SET' AND source_member_id IS NOT NULL) OR (event_kind = 'RESET' AND source_member_id IS NULL AND prior_event_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, setting_key, selector_digest, event_version),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, source_member_id) REFERENCES ops.configuration_source_member(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, prior_event_id) REFERENCES pol.configuration_assignment_event(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_decision_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, preview_id) REFERENCES sim.impact_preview(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX assignment_event_source_member ON pol.configuration_assignment_event(tenant_id, source_member_id);
CREATE INDEX assignment_event_prior ON pol.configuration_assignment_event(tenant_id, prior_event_id);
CREATE INDEX assignment_event_review ON pol.configuration_assignment_event(tenant_id, review_decision_id);
CREATE INDEX assignment_event_preview ON pol.configuration_assignment_event(tenant_id, preview_id);

-- ---------------------------------------------------------------- 4. producer guard and append-only triggers on the nine
CREATE FUNCTION pol.guard_configuration_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_SCHEMA = 'pol' AND TG_TABLE_NAME = 'attribute_schema' THEN
        IF current_user <> 'c10_definer' THEN
            RAISE EXCEPTION 'HELD: an attribute schema is produced only by api.define_attribute' USING ERRCODE='55000'; END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'HELD: %.% has no producer in 055 (slice G); its writer opens only with its own re-entry', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE='55000';
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pol.attribute_schema','pol.tracking_version','pol.configuration_assignment_event','sim.impact_preview',
                             'sim.simulation_run','sim.scenario','sim.assumption_set','ops.configuration_source_member',
                             'ops.configuration_consumption_receipt'] LOOP
        EXECUTE format('CREATE TRIGGER guard_configuration_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION pol.guard_configuration_insert()', t);
        EXECUTE format('CREATE TRIGGER preserve_configuration_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 5. private resolver helpers (INVOKER; called by the definer resolver)
-- tracking.dimension in G: no tracking row can exist and applicability cannot be evaluated, so every CURRENT read is BLOCKED (MC04 g_constraints).
CREATE FUNCTION api._resolve_tracking_dimension(p_policy_epoch bigint) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('state','BLOCKED','setting_key','tracking.dimension','definition_version','0.5-g055-ap03-tracking-selector',
                              'policy_epoch',p_policy_epoch,'reason_keys',jsonb_build_array('HELD','TRACKING_MANDATORY_SOURCE_ABSENT'))
$$;

-- attribute.schema at as_of for (scope_ref, root): the BUSINESS row wins (ACTIVE), else the root row (ACTIVE at the root, INHERITED below it).
-- p_entity_kind / p_attribute_key were derived by the caller from the selector's pol.attribute_schema row of this tenant.
CREATE FUNCTION api._resolve_attribute_schema(p_tenant uuid, p_scope uuid, p_root uuid, p_entity_kind text, p_attribute_key text,
    p_as_of timestamptz, p_policy_epoch bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE w pol.attribute_schema; nxt timestamptz; r jsonb;
BEGIN
    SELECT * INTO w FROM pol.attribute_schema a
     WHERE a.tenant_id=p_tenant AND a.entity_kind=p_entity_kind AND a.attribute_key=p_attribute_key AND a.scope_id IN (p_scope, p_root)
       AND a.effective_from <= p_as_of
     ORDER BY (a.scope_id = p_scope) DESC, a.effective_from DESC LIMIT 1;
    IF w.id IS NULL THEN
        RETURN jsonb_build_object('state','NO_CURRENT_EFFECT','setting_key','attribute.schema','definition_version','0.5-g055-fnd24-attribute-schema',
                                  'policy_epoch',p_policy_epoch,'reason_keys',jsonb_build_array('NO_SOURCE_ROW_AT_AS_OF'));
    END IF;
    SELECT min(a.effective_from) INTO nxt FROM pol.attribute_schema a
     WHERE a.tenant_id=p_tenant AND a.scope_id=w.scope_id AND a.entity_kind=w.entity_kind AND a.attribute_key=w.attribute_key AND a.effective_from > w.effective_from;
    r := jsonb_build_object('state', CASE WHEN w.scope_id = p_scope THEN 'ACTIVE' ELSE 'INHERITED' END, 'setting_key','attribute.schema',
                            'definition_version','0.5-g055-fnd24-attribute-schema','effective_value_ref',w.id,'origin_scope_ref',w.scope_id,
                            'policy_epoch',p_policy_epoch,'reason_keys','[]'::jsonb);
    IF nxt IS NOT NULL THEN r := r || jsonb_build_object('valid_until', to_char(nxt AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')); END IF;
    RETURN r;
END $$;

-- ---------------------------------------------------------------- 6. DefineAttribute (C/11)
CREATE FUNCTION api.define_attribute(p_subject text, p_tenant uuid, p_scope uuid, p_entity_kind text, p_key text, p_value_type text, p_sensitivity text,
    p_allowed_values text[], p_units text, p_precision integer, p_rule_handler text, p_effective_from timestamptz, p_expected_version bigint,
    p_idempotency_key text)
RETURNS TABLE (attribute_schema_id uuid, version bigint, definition_hash char(64), command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$'; av text[] := p_allowed_values;
        w record; h char(64); prior ops.command_receipt; pa pol.attribute_schema; kind text; latest pol.attribute_schema; at timestamptz;
        params jsonb; def jsonb; nv bigint; s bigint; aid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- 049 H2: the caller's context is invisible inside and restored on return
    PERFORM api._require_bound_subject(p_subject);    -- H1
    PERFORM pol.require_read_committed();
    -- 1. structural (C/11 0.4 definitions; 0.5 expected_version). An empty allowed_values array is absent (disclosed limit c).
    IF av IS NOT NULL AND cardinality(av) = 0 THEN av := NULL; END IF;
    IF p_tenant IS NULL OR p_scope IS NULL
       OR p_entity_kind IS NULL OR p_entity_kind COLLATE "C" !~ kp OR p_key IS NULL OR p_key COLLATE "C" !~ kp
       OR p_value_type IS NULL OR p_value_type NOT IN ('TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM','REFERENCE')
       OR p_sensitivity IS NULL OR p_sensitivity COLLATE "C" !~ kp
       OR (p_units IS NOT NULL AND p_units COLLATE "C" !~ kp) OR (p_rule_handler IS NOT NULL AND p_rule_handler COLLATE "C" !~ kp)
       OR (av IS NOT NULL AND (array_ndims(av) <> 1 OR cardinality(av) > 1000 OR array_position(av, NULL) IS NOT NULL
                               OR EXISTS (SELECT FROM unnest(av) v WHERE char_length(v) NOT BETWEEN 1 AND 4000)
                               OR (SELECT count(DISTINCT v) FROM unnest(av) v) <> cardinality(av)))
       OR (p_precision IS NOT NULL AND p_precision < 0)
       OR p_effective_from IS NULL OR NOT isfinite(p_effective_from)
       OR (p_expected_version IS NOT NULL AND p_expected_version < 0)
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ kp THEN
        RAISE EXCEPTION 'attribute_request_invalid' USING ERRCODE='23514'; END IF;
    -- 2. Owner holds (held_with_reentry/1..4), in the Owner's list order; before authority and admission, nothing written
    IF p_value_type = 'REFERENCE' THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED: DefineAttribute value_type REFERENCE; re-entry B03 S3b (item, variant, barcode, catalog, retirement)'
            USING ERRCODE='55000'; END IF;
    IF p_rule_handler IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_RULE_HANDLER_NOT_CERTIFIED: DefineAttribute rule_handler; re-entry B03 S3a: C/301 -> C/299 -> POL review -> C/278 (family producer conditional on B03 material decision E-2)'
            USING ERRCODE='55000'; END IF;
    IF p_units IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED: DefineAttribute units; re-entry B03 S3a: T248 mdm.unit' USING ERRCODE='55000'; END IF;
    IF p_entity_kind NOT IN ('mdm.party','mdm.item_variant') THEN
        RAISE EXCEPTION 'HELD: ATTRIBUTE_SUBJECT_REGISTRY_NOT_FOUND: DefineAttribute entity_kind other than mdm.party / mdm.item_variant; re-entry B03 S3b'
            USING ERRCODE='55000'; END IF;
    -- 3. type coherence (Lead proposal)
    IF (p_precision IS NOT NULL AND p_value_type <> 'DECIMAL') OR (p_value_type = 'ENUM') <> (av IS NOT NULL) THEN
        RAISE EXCEPTION 'attribute_type_incoherent' USING ERRCODE='23514'; END IF;
    params := jsonb_build_object('entity_kind',p_entity_kind,'attribute_key',p_key,'value_type',p_value_type,'scope_id',p_scope::text,'sensitivity',p_sensitivity)
              || CASE WHEN av IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('allowed_values',to_jsonb(av)) END
              || CASE WHEN p_precision IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('precision',p_precision) END;
    h := api._payload_hash(jsonb_build_object('action','DefineAttribute','tenant_id',p_tenant,'parameters',params,'effective_from',api._instant(p_effective_from))
              || CASE WHEN p_expected_version IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('expected_version',p_expected_version) END);
    -- authority (exact-scope grant, R-08 OFF; the shared barrier is inside), context, admission (K-4 step 4)
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, p_scope, 'DefineAttribute');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('DefineAttribute');
    -- key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.attribute_schema.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'DefineAttribute',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pa FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.command_receipt_id=prior.id;
        RETURN QUERY SELECT pa.id, pa.version, pa.definition_hash, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='pol.attribute_schema' AND r.subject_id=pa.id AND r.action_key='DefineAttribute'),
            true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- time (design 5.3 item 4, moved after the replay: disclosed limit (j)): not earlier than the database clock minus the 038 tolerance;
    -- later instants are scheduled versions
    IF p_effective_from < clock_timestamp() - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- scope kind (read after authority: leaks nothing to an unauthorized caller)
    SELECT r.scope_kind INTO kind FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    IF kind IS NULL OR kind NOT IN ('TENANT','BUSINESS') THEN RAISE EXCEPTION 'attribute_scope_kind_not_allowed' USING ERRCODE='23514'; END IF;
    -- scope-free domain lock: every scope of one (entity_kind, attribute_key) serializes here
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.attribute_schema:'||p_tenant::text||':'||p_entity_kind||':'||p_key, 0));
    IF EXISTS (SELECT FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.entity_kind=p_entity_kind AND a.attribute_key=p_key AND a.value_type<>p_value_type) THEN
        RAISE EXCEPTION 'attribute_type_conflict' USING ERRCODE='23514'; END IF;
    SELECT * INTO latest FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.scope_id=p_scope AND a.entity_kind=p_entity_kind AND a.attribute_key=p_key
     ORDER BY a.version DESC LIMIT 1;
    IF latest.id IS NULL THEN
        IF coalesce(p_expected_version, 0) <> 0 THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
        nv := 1;
    ELSE
        IF p_expected_version IS NULL THEN RAISE EXCEPTION 'expected_version_required' USING ERRCODE='23514'; END IF;
        IF p_expected_version <> latest.version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
        IF p_effective_from = latest.effective_from THEN RAISE EXCEPTION 'attribute_version_effective_from_conflict' USING ERRCODE='23505'; END IF;
        IF p_effective_from < latest.effective_from THEN RAISE EXCEPTION 'attribute_version_effective_from_not_later' USING ERRCODE='23514'; END IF;
        nv := latest.version + 1;
    END IF;
    at := clock_timestamp();
    def := jsonb_build_object('family','ATTRIBUTE','schema_version','0.5-g055-fnd24-attribute-schema','artifact_hash',api._payload_hash(params)::text,
                              'effective_from',to_char(p_effective_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'parameters',params);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.attribute_schema',aid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'DefineAttribute',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'CR-B02-055/attribute/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('attribute_schema_id',aid,'version',nv,'definition_hash',api._payload_hash(def))),
        jsonb_build_object('attribute_schema_id',aid,'version',nv,'definition_hash',api._payload_hash(def)),'[]','{}');
    INSERT INTO pol.attribute_schema (id,tenant_id,version,created_at,updated_at,scope_id,entity_kind,attribute_key,value_type,sensitivity,definition,
        effective_from,state,allowed_values,"precision",units,rule_handler,command_receipt_id)
      VALUES (aid,p_tenant,nv,at,at,p_scope,p_entity_kind,p_key,p_value_type,p_sensitivity,def,p_effective_from,'ACTIVE',av,p_precision,NULL,NULL,rcp);
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'DefineAttribute', 'pol.attribute_schema', aid, h);
    RETURN QUERY SELECT aid, nv, (SELECT a.definition_hash FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.id=aid), rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. ResolveEffectiveConfiguration (0.26r control; CURRENT view; read-only)
CREATE FUNCTION api.resolve_effective_configuration(p_subject text, p_tenant uuid, p_setting_key text, p_context jsonb, p_as_of timestamptz,
    p_view_mode text, p_occurrence_ref uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); up text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
        keys text[] := ARRAY['accounting.chart','accounting.consolidation','accounting.fx','accounting.tax','agreement.marketing_contribution',
          'agreement.rebate','agreement.royalty','agriculture.method','ai.cost','approval.threshold','asset.warranty_terms','assets.maintenance',
          'attribute.schema','audit.evidence','authority.action_grant','business.timezone','cash.custody_policy','commerce.remedy','customer.consent',
          'customer.subscription_terms','entity.currency','entity.jurisdiction','finance.period_control','hr.competency_policy','hr.exit_clearance',
          'hr.recruitment_policy','inventory.count_tolerance','inventory.eligibility','inventory.fefo','inventory.replenishment','inventory.valuation',
          'item.uom_conversion','locale.display','offline.form','production.recipe','profile.capabilities','project.boq','project.retention',
          'provider.connection','quality.inspection_method','recovery.retention','report.metric','sales.channel','sales.credit','sales.discount',
          'sales.menu','sales.price','simulation.assumptions','supplier.qualification','support.sla','tender.methods','tracking.dimension',
          'treasury.budget','workforce.calendar','workforce.compensation','workforce.leave','workforce.overtime','workforce.shift','workspace.presentation'];
        sel jsonb; sref uuid; kind text; root uuid; ep bigint; ref uuid; ek text; ak text; r jsonb; n integer;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- validation ([HELD] /configuration_controls/0/request_schema)
    IF p_tenant IS NULL OR p_setting_key IS NULL OR NOT (p_setting_key = ANY(keys)) OR p_as_of IS NULL OR NOT isfinite(p_as_of)
       OR p_view_mode IS NULL OR p_view_mode NOT IN ('CURRENT','AUTHORIZED_HISTORICAL')
       OR (p_view_mode = 'AUTHORIZED_HISTORICAL') <> (p_occurrence_ref IS NOT NULL)
       OR p_context IS NULL OR jsonb_typeof(p_context) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(p_context) k WHERE k NOT IN ('scope_ref','selectors'))
       OR jsonb_typeof(p_context->'scope_ref') IS DISTINCT FROM 'string' OR (p_context->>'scope_ref') !~ up
       OR jsonb_typeof(p_context->'selectors') IS DISTINCT FROM 'array' OR jsonb_array_length(p_context->'selectors') > 30 THEN
        RAISE EXCEPTION 'configuration_request_invalid' USING ERRCODE='23514'; END IF;
    sel := p_context->'selectors';
    IF EXISTS (SELECT FROM jsonb_array_elements(sel) e
                WHERE jsonb_typeof(e) <> 'object' OR EXISTS (SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('kind','record_ref'))
                   OR jsonb_typeof(e->'kind') IS DISTINCT FROM 'string' OR (e->>'kind') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
                   OR jsonb_typeof(e->'record_ref') IS DISTINCT FROM 'string' OR (e->>'record_ref') !~ up)
       OR (SELECT count(DISTINCT (e->>'kind', lower(e->>'record_ref'))) FROM jsonb_array_elements(sel) e) <> jsonb_array_length(sel) THEN
        RAISE EXCEPTION 'configuration_request_invalid' USING ERRCODE='23514'; END IF;
    sref := (p_context->>'scope_ref')::uuid;
    -- the historical view is HELD in G (Lead decision 2026-12-08, point 3): before authority and admission
    IF p_view_mode = 'AUTHORIZED_HISTORICAL' THEN
        RAISE EXCEPTION 'HELD: RESOLVE_HISTORICAL_VIEW_HELD: ResolveEffectiveConfiguration AUTHORIZED_HISTORICAL view; re-entry: separate authority per source; opens with its own action key in a later approved delta'
            USING ERRCODE='55000'; END IF;
    -- authority at scope_ref (inserts nothing), context, admission (K-4 step 4)
    PERFORM api._prove_scoped(p_subject, p_tenant, sref, 'ResolveEffectiveConfiguration');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ResolveEffectiveConfiguration');
    -- policy_epoch: the 048 authority-revision epoch of scope_ref (exact scope only; disclosed limit d)
    SELECT coalesce(max(v.epoch), 0) INTO ep FROM iam.authority_revision v WHERE v.tenant_id=p_tenant AND v.scope_id=sref;
    IF p_setting_key NOT IN ('attribute.schema','tracking.dimension') THEN
        r := jsonb_build_object('state','UNSUPPORTED','setting_key',p_setting_key,'definition_version','0.26r-held-control','policy_epoch',ep,
                                'reason_keys',jsonb_build_array('SETTING_FAMILY_NOT_BUILT_IN_G'));
    ELSE
        SELECT c.scope_kind INTO kind FROM iam.scope_chain(p_tenant, sref) c WHERE c.depth = 0;
        SELECT c.scope_id INTO root FROM iam.scope_chain(p_tenant, sref) c WHERE c.scope_kind = 'TENANT';
        IF p_setting_key = 'tracking.dimension' THEN
            IF jsonb_array_length(sel) <> 1 OR sel->0->>'kind' <> 'dimension' THEN
                RAISE EXCEPTION 'configuration_selector_unsupported' USING ERRCODE='23514'; END IF;
            IF kind IS NULL OR kind NOT IN ('BUSINESS','SITE') THEN RAISE EXCEPTION 'configuration_scope_kind_not_allowed' USING ERRCODE='23514'; END IF;
            r := api._resolve_tracking_dimension(ep);
        ELSE
            IF kind IS NULL OR kind NOT IN ('TENANT','BUSINESS') THEN RAISE EXCEPTION 'configuration_scope_kind_not_allowed' USING ERRCODE='23514'; END IF;
            n := jsonb_array_length(sel);
            IF NOT ((n = 1 AND sel->0->>'kind' = 'attribute_key')
                    OR (n = 2 AND (SELECT array_agg(e->>'kind' ORDER BY e->>'kind') FROM jsonb_array_elements(sel) e) = ARRAY['attribute_key','entity_kind']
                        AND lower(sel->0->>'record_ref') = lower(sel->1->>'record_ref'))) THEN
                RAISE EXCEPTION 'configuration_selector_unsupported' USING ERRCODE='23514'; END IF;
            ref := (sel->0->>'record_ref')::uuid;
            SELECT a.entity_kind, a.attribute_key INTO ek, ak FROM pol.attribute_schema a WHERE a.tenant_id=p_tenant AND a.id=ref;
            IF ek IS NULL THEN RAISE EXCEPTION 'configuration_selector_unknown' USING ERRCODE='23503'; END IF;
            r := api._resolve_attribute_schema(p_tenant, sref, root, ek, ak, p_as_of, ep);
        END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN r;
END $$;

-- ---------------------------------------------------------------- 8. EnableTracking (C/8) and the three stubs: validation, then HELD
CREATE FUNCTION api.enable_tracking(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (tracking_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE up text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'; q jsonb := p_request; s jsonb; t timestamptz; ok boolean;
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
    -- Owner hold (held_with_reentry/0): every remaining request
    RAISE EXCEPTION 'HELD: PREVIEW_CHAIN_HELD: EnableTracking commit; re-entry before B04 admission (B04 stock lot and expiry stand on it): TR-01..TR-08 of mc04_rulings_2026_12_08'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.create_impact_preview(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (preview_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_request IS NULL OR jsonb_typeof(p_request) <> 'object'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'impact_preview_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: PREVIEW_CHAIN_HELD: CreateImpactPreview; re-entry when the formula_version_ref producer is released (07E40R SIM_MODEL HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW) and the read-only preview chain is reviewed'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.publish_configuration_assignment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_ref uuid, state text, policy_epoch bigint, receipt_ref uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE up text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'; kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; ok boolean; t timestamptz; u timestamptz;
        generic text[] := ARRAY['accounting.consolidation','ai.cost','approval.threshold','assets.maintenance','business.timezone','cash.custody_policy',
          'commerce.remedy','hr.competency_policy','hr.exit_clearance','hr.recruitment_policy','inventory.count_tolerance','inventory.eligibility',
          'inventory.replenishment','locale.display','offline.form','project.retention','quality.inspection_method','report.metric','sales.credit',
          'sales.discount','sales.price','support.sla','tender.methods','treasury.budget','workforce.calendar','workforce.leave','workforce.overtime',
          'workforce.shift','workspace.presentation'];
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 0.26r request shape ([HELD] /configuration_controls/1/request_schema)
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp AND q IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('setting_key','definition_version','context','value_state',
                 'authoritative_version_id','valid_from','valid_to','reason','review_ref','expected_version','preview_ref','source_member_id'))
          AND jsonb_typeof(q->'setting_key') IS NOT DISTINCT FROM 'string'
          AND jsonb_typeof(q->'definition_version') IS NOT DISTINCT FROM 'string' AND (q->>'definition_version') COLLATE "C" ~ kp
          AND jsonb_typeof(q->'context') IS NOT DISTINCT FROM 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q->'context') k WHERE k NOT IN ('scope_ref','selectors'))
          AND jsonb_typeof(q->'context'->'scope_ref') IS NOT DISTINCT FROM 'string' AND (q->'context'->>'scope_ref') ~ up
          AND jsonb_typeof(q->'context'->'selectors') IS NOT DISTINCT FROM 'array' AND jsonb_array_length(q->'context'->'selectors') <= 30
          AND q->'value_state' IS NOT DISTINCT FROM '"OVERRIDE_REFERENCE"'::jsonb
          AND jsonb_typeof(q->'authoritative_version_id') IS NOT DISTINCT FROM 'string' AND (q->>'authoritative_version_id') ~ up
          AND jsonb_typeof(q->'valid_from') IS NOT DISTINCT FROM 'string'
          AND (NOT q ? 'valid_to' OR jsonb_typeof(q->'valid_to') = 'string')
          AND jsonb_typeof(q->'reason') IS NOT DISTINCT FROM 'string' AND char_length(q->>'reason') BETWEEN 1 AND 2000
          AND jsonb_typeof(q->'review_ref') IS NOT DISTINCT FROM 'string' AND (q->>'review_ref') ~ up
          AND jsonb_typeof(q->'expected_version') IS NOT DISTINCT FROM 'number' AND (q->>'expected_version') ~ '^[0-9]+$'
          AND jsonb_typeof(q->'preview_ref') IS NOT DISTINCT FROM 'string' AND (q->>'preview_ref') ~ up
          AND jsonb_typeof(q->'source_member_id') IS NOT DISTINCT FROM 'string' AND (q->>'source_member_id') ~ up
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'context'->'selectors') e
                           WHERE jsonb_typeof(e) <> 'object' OR EXISTS (SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('kind','record_ref'))
                              OR jsonb_typeof(e->'kind') IS DISTINCT FROM 'string' OR (e->>'kind') COLLATE "C" !~ kp
                              OR jsonb_typeof(e->'record_ref') IS DISTINCT FROM 'string' OR (e->>'record_ref') !~ up);
    IF ok THEN
        BEGIN
            t := (q->>'valid_from')::timestamptz; u := (q->>'valid_to')::timestamptz;
            ok := isfinite(t) AND (u IS NULL OR (isfinite(u) AND u > t));
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'configuration_assignment_request_invalid' USING ERRCODE='23514'; END IF;
    -- tracking.dimension and attribute.schema are not generic-assignment families ([CFV] /records/7, /8 generic_assignment_allowed false)
    IF q->>'setting_key' IN ('tracking.dimension','attribute.schema') THEN RAISE EXCEPTION 'generic_assignment_not_allowed' USING ERRCODE='23514'; END IF;
    IF NOT (q->>'setting_key' = ANY(generic)) THEN RAISE EXCEPTION 'configuration_assignment_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: PUBLISH_SET_SOURCE_MEMBER_HELD: PublishConfigurationAssignment; re-entry after Build GO with explicit version approval (04_TYPED_SOURCE_MEMBER_REGISTRY typed_XOR; 07E29R/08 entry 18) and the read-only preview chain'
        USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.reset_configuration_assignment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (superseding_version bigint, state text, resolved_origin_ref uuid, receipt_ref uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE up text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'; q jsonb := p_request; ok boolean; t timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 0.26r request shape ([HELD] /configuration_controls/2/request_schema)
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND q IS NOT NULL AND jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('assignment_ref','effective_at','reason','expected_version','review_ref','preview_ref'))
          AND jsonb_typeof(q->'assignment_ref') IS NOT DISTINCT FROM 'string' AND (q->>'assignment_ref') ~ up
          AND jsonb_typeof(q->'effective_at') IS NOT DISTINCT FROM 'string'
          AND jsonb_typeof(q->'reason') IS NOT DISTINCT FROM 'string' AND char_length(q->>'reason') BETWEEN 1 AND 2000
          AND jsonb_typeof(q->'expected_version') IS NOT DISTINCT FROM 'number' AND (q->>'expected_version') ~ '^[0-9]+$'
          AND jsonb_typeof(q->'review_ref') IS NOT DISTINCT FROM 'string' AND (q->>'review_ref') ~ up
          AND jsonb_typeof(q->'preview_ref') IS NOT DISTINCT FROM 'string' AND (q->>'preview_ref') ~ up;
    IF ok THEN
        BEGIN t := (q->>'effective_at')::timestamptz; ok := isfinite(t); EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'configuration_reset_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: PREVIEW_CHAIN_HELD: ResetConfigurationAssignment; re-entry after PublishConfigurationAssignment and the read-only preview chain'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 9. registry (K-1, K-5) and the hash-stability vector
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('DefineAttribute','NONMONETARY','define_attribute','055','SUPPORTED',false),
    ('ResolveEffectiveConfiguration','NONMONETARY','resolve_effective_configuration','055','SUPPORTED',false),
    ('EnableTracking','NONMONETARY','enable_tracking','055','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('DefineAttribute','MANDATORY','{define_attribute}','055','slice G: C/11 attribute schema registry writer'),
    ('ResolveEffectiveConfiguration','MANDATORY','{resolve_effective_configuration}','055','slice G: 0.26r configuration resolver (read; as 051 ResolveScope)');

-- definition_hash is sha256 over the UTF-8 jsonb text output (038 api._payload_hash): pinned vector, and the same value after a text round
-- trip (what a dump and restore does to a stored definition)
DO $$ DECLARE v jsonb := '{"b":1,"a":"x","c":[2,"y"]}'::jsonb; BEGIN
    IF v::text <> '{"a": "x", "b": 1, "c": [2, "y"]}'
       OR api._payload_hash(v) <> encode(sha256(convert_to('{"a": "x", "b": 1, "c": [2, "y"]}','UTF8')),'hex')
       OR api._payload_hash(v) <> api._payload_hash((v::text)::jsonb) THEN
        RAISE EXCEPTION '055: api._payload_hash is not the sha256 of the jsonb text output' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 10. RLS, ownership and privileges
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pol.attribute_schema','pol.tracking_version','pol.configuration_assignment_event','sim.impact_preview',
                             'sim.simulation_run','sim.scenario','sim.assumption_set','ops.configuration_source_member',
                             'ops.configuration_consumption_receipt'] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;
GRANT INSERT ON pol.attribute_schema TO c10_definer;
CREATE POLICY c10_definer_insert ON pol.attribute_schema FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, n.nspname, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='pol' AND p.proname IN ('valid_attribute_definition','guard_configuration_insert'))
                OR (n.nspname='api' AND p.proname IN ('_resolve_attribute_schema','_resolve_tracking_dimension','define_attribute',
                    'resolve_effective_configuration','enable_tracking','create_impact_preview','publish_configuration_assignment',
                    'reset_configuration_assignment')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
