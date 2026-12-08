-- IMG protected boundary (B09, OD-08, R130) — UNNUMBERED CANDIDATE R2, part 1 of 2: schema, the seven img.* tables, the protected settings,
-- the source-refusal log, the command-schema registry, guards, RLS and privileges. Applied after migrations 001-056 of this branch
-- (img/tests/run.py). Not a migration: the CORE 10 Lead assigns the number at B09 integration. Synthetic data only.
-- Decisions D-IMG-xx: img/DECISIONS.md. Master corrections MC-IMG-xx: img/master_corrections/. R2 = MC04 Part B (2026-12-08 16:08):
-- img/sources/mc04/MC04_2026-12-08_PART_B.md; per-item note img/reports/MC04_NOTE_R2.md.
--
-- Sources: 01_TABLE_DESIGN_CANDIDATE.json (sha256 cae3bc34…) tables img.protected_baseline_manifest (base_tables f9662a58…), img.parity_case
--   (base_tables 369490a0…), img.bridge_proposal (base_tables 4a416417…), img.protected_scope_binding (07E25R da44846d…), img.bridge_parity_binding
--   (07E25R 86c67da4…), img.protected_configuration_receipt (07E25R 0b152496…), img.protected_configuration_source_member (07E25R afd4448c…).
-- Every column of the Master design is kept with its name and type. Additions and narrowings are corrections (MC-IMG-01..15), each marked
-- "MC-IMG-nn" next to the column or constraint. FK targets are only tables that already exist in this branch.
--
-- Mandatory controls (never settings): FORCE RLS on every table; no PUBLIC/application privilege; inserts only by c10_definer (the api.img_*
-- writers); no UPDATE except img.parity_case OPEN -> RECORDED by c10_definer; no DELETE or TRUNCATE by anyone; composite same-tenant FKs.

CREATE SCHEMA img;
REVOKE ALL ON SCHEMA img FROM PUBLIC;
GRANT USAGE ON SCHEMA img TO c10_definer;

-- ---------------------------------------------------------------- 1. img.protected_baseline_manifest (Master component 11)
CREATE TABLE img.protected_baseline_manifest (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),                       -- immutable posted fact (D-IMG-05)
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    -- opaque custodian reference to the pinned legacy source; never a URL with credentials, never whitespace (D-IMG-07). R2 MC-IMG-02: only
    -- the canonical custodian source identity form 'custodian:<custodian-key>/<path>'
    source_ref text NOT NULL CHECK (char_length(source_ref) BETWEEN 1 AND 4000 AND source_ref !~ '[[:space:][:cntrl:]]'
                                    AND source_ref !~ '://[^/]*@' AND source_ref !~* '(password|secret|token|apikey|api_key)='
                                    AND source_ref COLLATE "C" ~ '^custodian:[a-z0-9][a-z0-9-]{0,62}/[A-Za-z0-9_.:/-]+$'),
    source_sha char(64) NOT NULL CHECK (source_sha COLLATE "C" ~ '^[0-9a-f]{64}$'),
    artifact_hash char(64) NOT NULL CHECK (artifact_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    legacy_key text NOT NULL CHECK (legacy_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    state text NOT NULL CHECK (state = 'BASELINED'),                   -- result_state of RegisterBaselineEvidence
    scope_id uuid NOT NULL,                                            -- MC-IMG-01: the protected scope the custodian registered under
    artifact_id uuid NOT NULL,                                         -- MC-IMG-01: the stored artifact whose bytes hash to artifact_hash
    command_receipt_id uuid NOT NULL,                                  -- MC-IMG-01
    registered_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, legacy_key, source_sha),
    UNIQUE (tenant_id, command_receipt_id),
    -- MC-IMG-02 / B09 exit "no protected data copying": one protected source identity is held by exactly one tenant and one legacy key
    CONSTRAINT protected_source_claimed_once UNIQUE (source_sha),
    UNIQUE (tenant_id, id, scope_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, artifact_id, artifact_hash) REFERENCES ops.evidence_artifact(tenant_id, id, content_hash) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 2. img.protected_scope_binding (Master component 126)
CREATE TABLE img.protected_scope_binding (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    business_id uuid NOT NULL,
    baseline_manifest_id uuid NOT NULL,
    owner_approval_digest char(64) NOT NULL CHECK (owner_approval_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    restricted_policy_version_id uuid NOT NULL,
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    valid_to timestamptz CHECK (valid_to IS NULL OR (isfinite(valid_to) AND valid_to > valid_from)),
    binding_state text NOT NULL CHECK (binding_state IN ('PROPOSED','CERTIFIED','REVOKED')),
    previous_binding_id uuid,                                          -- MC-IMG-04: immutable append chain (correction linked, not overwrite)
    owner_approval_artifact_id uuid NOT NULL,                          -- MC-IMG-04: the stored artifact the digest names
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    command_receipt_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    CHECK ((binding_state = 'PROPOSED') = (previous_binding_id IS NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, previous_binding_id),                           -- one successor per row: the chain cannot fork
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, baseline_manifest_id, scope_id) REFERENCES img.protected_baseline_manifest(tenant_id, id, scope_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, restricted_policy_version_id) REFERENCES pol.policy_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, previous_binding_id) REFERENCES img.protected_scope_binding(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, owner_approval_artifact_id, owner_approval_digest) REFERENCES ops.evidence_artifact(tenant_id, id, content_hash) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 3. img.parity_case (Master component 25)
CREATE TABLE img.parity_case (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    manifest_id uuid NOT NULL,
    test_key text NOT NULL CHECK (test_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    artifact_hash char(64) CHECK (artifact_hash IS NULL OR artifact_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    result text NOT NULL CHECK (result IN ('PASS','FAIL','OPEN','NOT_RUN')),     -- MC-IMG-05: closed enum of RecordParityEvidence
    state text NOT NULL CHECK (state IN ('OPEN','RECORDED')),                    -- MC-IMG-05
    scope_id uuid NOT NULL,                                            -- MC-IMG-05
    candidate_release_id uuid NOT NULL,                                -- MC-IMG-05: "exact version and environment"
    environment text NOT NULL CHECK (environment COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    test_receipt_id uuid,                                              -- MC-IMG-05: the RecordEvidence receipt (set at RECORDED)
    evidence_receipt_id uuid,
    open_receipt_id uuid NOT NULL,
    record_receipt_id uuid,
    recorded_by uuid REFERENCES iam.principal(id) ON DELETE RESTRICT,
    recorded_at timestamptz CHECK (recorded_at IS NULL OR isfinite(recorded_at)),
    CHECK ((state = 'OPEN' AND version = 1 AND result = 'NOT_RUN' AND artifact_hash IS NULL AND test_receipt_id IS NULL AND evidence_receipt_id IS NULL
            AND record_receipt_id IS NULL AND recorded_by IS NULL AND recorded_at IS NULL)
        OR (state = 'RECORDED' AND version = 2 AND artifact_hash IS NOT NULL AND test_receipt_id IS NOT NULL AND evidence_receipt_id IS NOT NULL
            AND record_receipt_id IS NOT NULL AND recorded_by IS NOT NULL AND recorded_at IS NOT NULL)),
    UNIQUE (tenant_id, id),
    -- MC-IMG-06 (Master: tenant, manifest, test_key). R2: the exact canonical environment identity of the release is part of the key
    UNIQUE (tenant_id, manifest_id, candidate_release_id, environment, test_key),
    UNIQUE (tenant_id, id, manifest_id),
    FOREIGN KEY (tenant_id, manifest_id, scope_id) REFERENCES img.protected_baseline_manifest(tenant_id, id, scope_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, candidate_release_id, environment) REFERENCES aud.release_identity(tenant_id, id, environment) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, test_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_receipt_id) REFERENCES aud.evidence_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, open_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, record_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX parity_case_release ON img.parity_case(tenant_id, candidate_release_id);

-- ---------------------------------------------------------------- 4. img.bridge_proposal (Master component 217)
CREATE TABLE img.bridge_proposal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    manifest_id uuid NOT NULL,
    mapping_artifact_id uuid NOT NULL,
    rollback_ref uuid NOT NULL,
    approval_ref uuid NOT NULL,                                        -- MC-IMG-07: independent review is mandatory, so always present
    state text NOT NULL CHECK (state = 'PROPOSED'),                    -- no later state has a producer (IMG GO HELD)
    rollback_ref_kind text NOT NULL CHECK (rollback_ref_kind = 'ops.evidence_artifact'),   -- MC-IMG-08: rec.* targets absent
    approval_ref_kind text NOT NULL CHECK (approval_ref_kind = 'pol.review_decision'),     -- MC-IMG-08: FK only names pol.review_decision
    scope_id uuid NOT NULL,                                            -- MC-IMG-07
    candidate_release_id uuid NOT NULL,                                -- MC-IMG-07
    request_id uuid NOT NULL,                                          -- MC-IMG-07: the reviewed POL request it adopted
    command_receipt_id uuid NOT NULL,
    proposal_digest char(64) NOT NULL CHECK (proposal_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    proposed_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    -- R2 MC-IMG-09: the gate in force when proposed; ALL_RECORDED produces only a diagnostic record, never activation eligibility
    parity_gate text NOT NULL CHECK (parity_gate IN ('ALL_PASS','ALL_RECORDED')),
    diagnostic boolean NOT NULL,
    activation_eligible boolean NOT NULL CHECK (NOT activation_eligible),
    CHECK (diagnostic = (parity_gate = 'ALL_RECORDED')),
    -- R2 MC-IMG-08: the rollback reference is candidate evidence only; no PASS verdict is claimed from the approval digest
    rollback_evidence_status text NOT NULL CHECK (rollback_evidence_status = 'CANDIDATE_ONLY'),
    CHECK (mapping_artifact_id <> rollback_ref),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, manifest_id),
    UNIQUE (tenant_id, request_id),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, manifest_id, scope_id) REFERENCES img.protected_baseline_manifest(tenant_id, id, scope_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, mapping_artifact_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, rollback_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_ref) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, candidate_release_id) REFERENCES aud.release_identity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 5. img.bridge_parity_binding (Master component 253)
CREATE TABLE img.bridge_parity_binding (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    bridge_proposal_id uuid NOT NULL,
    parity_case_id uuid NOT NULL,
    baseline_manifest_id uuid NOT NULL,
    test_receipt_id uuid NOT NULL,                                     -- the RecordEvidence receipt of the bound RECORDED case
    result_artifact_digest char(64) NOT NULL CHECK (result_artifact_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    mapping_digest char(64) NOT NULL CHECK (mapping_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    rollback_digest char(64) NOT NULL CHECK (rollback_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    parity_result text NOT NULL CHECK (parity_result IN ('PASS','FAIL')),         -- MC-IMG-09: snapshot of the bound RECORDED case (FAIL retained)
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, bridge_proposal_id, parity_case_id),
    FOREIGN KEY (tenant_id, bridge_proposal_id, baseline_manifest_id) REFERENCES img.bridge_proposal(tenant_id, id, manifest_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, parity_case_id, baseline_manifest_id) REFERENCES img.parity_case(tenant_id, id, manifest_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, baseline_manifest_id) REFERENCES img.protected_baseline_manifest(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, test_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 6. img.protected_configuration_receipt (Master component 189)
CREATE TABLE img.protected_configuration_receipt (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    protected_binding_id uuid,
    baseline_manifest_id uuid,
    custodian_decision_id uuid NOT NULL,
    -- R2 MC-IMG-10: closed dispatch, including both protected-setting writers; img.check_configuration_receipt binds dispatch = action
    dispatch_key text NOT NULL CHECK (dispatch_key IN ('CFG-50-RegisterBaselineEvidence','CFG-50-RecordParityEvidence','CFG-50-ProposeBridge',
        'IMG-CAND-ProposeProtectedScopeBinding','IMG-CAND-CertifyProtectedScopeBinding','IMG-CAND-RevokeProtectedScopeBinding','IMG-CAND-OpenParityCase',
        'IMG-CAND-ProposeImgProtectedSetting','IMG-CAND-ConfigureImgProtectedSetting')),
    decision_ordinal bigint NOT NULL CHECK (decision_ordinal = 1),                -- R2: one custodian decision per writer call
    source_manifest_digest char(64) NOT NULL CHECK (source_manifest_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    postcondition_digest char(64) NOT NULL CHECK (postcondition_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    member_count integer NOT NULL CHECK (member_count BETWEEN 1 AND 2100),        -- MC-IMG-10: members are counted and digested
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, command_receipt_id),                            -- R2 MC-IMG-10: one configuration receipt per writer call
    UNIQUE (tenant_id, custodian_decision_id),                         -- R2 MC-IMG-10: no duplicate configuration authority
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, protected_binding_id) REFERENCES img.protected_scope_binding(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, baseline_manifest_id) REFERENCES img.protected_baseline_manifest(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, custodian_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 6b. protected settings (MC-IMG-13, MC04 Part B3; Owner rule: every business choice a setting)
-- Four versioned settings per (tenant, protected scope, key). No row = the safest default (img.setting_default). Values are closed enums with
-- both directions. Rank 0 = the safe value, 1 = the relaxed value: a change to a higher rank is a RELAXATION and is applied only by adopting an
-- independent POL review of the exact change payload (old/new value, scope, version, digest); a change to a lower rank is a TIGHTENING.
CREATE FUNCTION img.setting_rank(p_key text, p_value text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE WHEN (p_key,p_value) IN (('baseline.rebaseline','BLOCKED'),('parity.recorder_separation','ANOTHER_PERSON'),('bridge.parity_gate','ALL_PASS'),
                                        ('protected_setting.second_reviewer','REQUIRED')) THEN 0
                WHEN (p_key,p_value) IN (('baseline.rebaseline','ALLOWED'),('parity.recorder_separation','SELF_ALLOWED'),('bridge.parity_gate','ALL_RECORDED'),
                                        ('protected_setting.second_reviewer','NOT_REQUIRED_FOR_NON_SAFETY_CHANGE')) THEN 1 END $$;
-- The safest value of each setting until the Owner sets one (D-IMG-12). Never zero, never "allowed".
CREATE FUNCTION img.setting_default(p_key text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_key WHEN 'baseline.rebaseline' THEN 'BLOCKED' WHEN 'parity.recorder_separation' THEN 'ANOTHER_PERSON'
                      WHEN 'bridge.parity_gate' THEN 'ALL_PASS' WHEN 'protected_setting.second_reviewer' THEN 'REQUIRED' END $$;

CREATE TABLE img.protected_setting_proposal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    setting_key text NOT NULL,
    old_value text NOT NULL,
    new_value text NOT NULL,
    direction text NOT NULL CHECK (direction IN ('TIGHTEN','RELAX')),
    expected_seq bigint NOT NULL CHECK (expected_seq >= 0),
    -- governance metadata only (no protected ids or hashes): what an independent reviewer approves for a relaxation
    change_payload jsonb NOT NULL CHECK (jsonb_typeof(change_payload) = 'object'),
    change_digest char(64) NOT NULL CHECK (change_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason ~ '[^[:space:]]'),
    proposed_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    CHECK (img.setting_rank(setting_key, old_value) IS NOT NULL AND img.setting_rank(setting_key, new_value) IS NOT NULL AND old_value <> new_value),
    CHECK (direction = CASE WHEN img.setting_rank(setting_key, new_value) > img.setting_rank(setting_key, old_value) THEN 'RELAX' ELSE 'TIGHTEN' END),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE img.protected_setting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    setting_key text NOT NULL,
    seq bigint NOT NULL CHECK (seq >= 1),
    value text NOT NULL,
    previous_value text NOT NULL,
    direction text NOT NULL CHECK (direction IN ('TIGHTEN','RELAX')),
    schema_version text NOT NULL CHECK (schema_version = 'img.protected_setting.v1'),
    proposal_id uuid NOT NULL,
    review_request_id uuid,                                            -- the adopted independent review (RELAX only)
    approval_ref uuid,                                                 -- its final APPROVE decision (RELAX only)
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason ~ '[^[:space:]]'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    CHECK (img.setting_rank(setting_key, value) IS NOT NULL AND img.setting_rank(setting_key, previous_value) IS NOT NULL AND value <> previous_value),
    CHECK (direction = CASE WHEN img.setting_rank(setting_key, value) > img.setting_rank(setting_key, previous_value) THEN 'RELAX' ELSE 'TIGHTEN' END),
    -- no relaxation without an adopted independent review; a tightening carries none
    CHECK ((direction = 'RELAX') = (review_request_id IS NOT NULL) AND (review_request_id IS NULL) = (approval_ref IS NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, setting_key, seq),
    UNIQUE (tenant_id, command_receipt_id),
    UNIQUE (tenant_id, proposal_id),                                   -- one apply per proposal
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, proposal_id) REFERENCES img.protected_setting_proposal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_ref) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 6c. protected source refusals (MC-IMG-02 uniform refusal + probe rate guard; R-IMG-2)
-- One row per refused source claim, in the claimant's own tenant only. No reason is stored or returned: every source outcome is one refusal.
CREATE TABLE img.protected_source_refusal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    attempt_digest char(64) NOT NULL CHECK (attempt_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    attempted_at timestamptz NOT NULL CHECK (isfinite(attempted_at)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX protected_source_refusal_actor ON img.protected_source_refusal(tenant_id, actor_id, attempted_at);

-- ---------------------------------------------------------------- 7. img.protected_configuration_source_member (Master component 309)
CREATE TABLE img.protected_configuration_source_member (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    receipt_id uuid NOT NULL,
    member_ordinal bigint NOT NULL CHECK (member_ordinal >= 1),
    source_kind text NOT NULL CHECK (source_kind IN ('img.protected_baseline_manifest','img.parity_case','img.bridge_proposal',
                                                     'img.bridge_parity_binding','img.protected_scope_binding','img.protected_setting',
                                                     'img.protected_setting_proposal')),
    role text NOT NULL CHECK (role IN ('VERSION_OR_VERIFIED_BASIS','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','SUPPORTING_FACT_OR_OUTPUT')),
    observed_version_digest char(64) NOT NULL CHECK (observed_version_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_digest char(64) NOT NULL CHECK (projection_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    -- R2 MC-IMG-10: closed member schema: exactly the v1 projection of its source kind
    projection_schema_key text NOT NULL CHECK (projection_schema_key = source_kind || '.projection.v1'),
    observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    -- R2 MC-IMG-10: server-assigned snapshot id (generated; no caller or writer can supply it), never a client URL or credential
    source_snapshot_ref text GENERATED ALWAYS AS ('img-snap:' || receipt_id::text || ':' || member_ordinal::text) STORED,
    -- the stored artifact this member was observed through; protected settings and proposals are governance metadata with no artifact (D-IMG-31)
    snapshot_provenance_id uuid,
    img_protected_baseline_manifest_id uuid,
    img_parity_case_id uuid,
    img_bridge_proposal_id uuid,
    img_bridge_parity_binding_id uuid,
    img_protected_scope_binding_id uuid,
    img_protected_setting_id uuid,                                     -- R2 MC-IMG-10
    img_protected_setting_proposal_id uuid,                            -- R2 MC-IMG-10
    -- exactly one non-null source-kind FK, and it matches the discriminant
    CONSTRAINT source_member_exactly_one CHECK (
        num_nonnulls(img_protected_baseline_manifest_id, img_parity_case_id, img_bridge_proposal_id, img_bridge_parity_binding_id,
                     img_protected_scope_binding_id, img_protected_setting_id, img_protected_setting_proposal_id) = 1
        AND CASE source_kind WHEN 'img.protected_baseline_manifest' THEN img_protected_baseline_manifest_id IS NOT NULL
                             WHEN 'img.parity_case' THEN img_parity_case_id IS NOT NULL
                             WHEN 'img.bridge_proposal' THEN img_bridge_proposal_id IS NOT NULL
                             WHEN 'img.bridge_parity_binding' THEN img_bridge_parity_binding_id IS NOT NULL
                             WHEN 'img.protected_setting' THEN img_protected_setting_id IS NOT NULL
                             WHEN 'img.protected_setting_proposal' THEN img_protected_setting_proposal_id IS NOT NULL
                             ELSE img_protected_scope_binding_id IS NOT NULL END),
    CHECK (source_snapshot_ref COLLATE "C" ~ '^img-snap:[0-9a-f-]{36}:[0-9]{1,4}$'),
    CHECK ((snapshot_provenance_id IS NULL) = (source_kind IN ('img.protected_setting','img.protected_setting_proposal'))),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, receipt_id, member_ordinal),
    FOREIGN KEY (tenant_id, receipt_id) REFERENCES img.protected_configuration_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, snapshot_provenance_id) REFERENCES ops.artifact_provenance(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_protected_baseline_manifest_id) REFERENCES img.protected_baseline_manifest(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_parity_case_id) REFERENCES img.parity_case(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_bridge_proposal_id) REFERENCES img.bridge_proposal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_bridge_parity_binding_id) REFERENCES img.bridge_parity_binding(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_protected_scope_binding_id) REFERENCES img.protected_scope_binding(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_protected_setting_id) REFERENCES img.protected_setting(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_protected_setting_proposal_id) REFERENCES img.protected_setting_proposal(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 9. guards (mandatory; INVOKER, called by triggers)
-- R2 R-IMG-1: the writer context. A write is admitted only as c10_definer AND from inside an api.img_* writer on the call stack, so a session
-- that merely SET ROLE c10_definer (superuser, migrator) cannot insert or move img rows by hand. (A superuser can still disable triggers or
-- define functions: that residual is the platform's superuser boundary, disclosed in R-IMG-1.)
CREATE FUNCTION img.in_writer() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE stack text;
BEGIN
    GET DIAGNOSTICS stack = PG_CONTEXT;
    RETURN current_user = 'c10_definer' AND stack ~ 'PL/pgSQL function api\.img_[a-z_]+\(';
END $$;
CREATE FUNCTION img.guard_insert() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT img.in_writer() THEN
        RAISE EXCEPTION 'HELD: %.% is written only by the api.img_* protected writers', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE FUNCTION img.reject_change() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    RAISE EXCEPTION '%.% is protected immutable evidence: % is refused', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP USING ERRCODE='23514';
END $$;
-- img.parity_case: the only update is OPEN -> RECORDED through api.img_record_parity_evidence; identity and binding columns never change
CREATE FUNCTION img.guard_parity_update() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'img.parity_case is protected immutable evidence: UPDATE is refused' USING ERRCODE='23514'; END IF;
    IF NOT img.in_writer() THEN
        RAISE EXCEPTION 'HELD: img.parity_case moves only inside api.img_record_parity_evidence' USING ERRCODE='55000'; END IF;
    IF OLD.state <> 'OPEN' OR NEW.state <> 'RECORDED' OR NEW.version <> OLD.version + 1
       OR (NEW.id, NEW.tenant_id, NEW.created_at, NEW.manifest_id, NEW.test_key, NEW.scope_id, NEW.candidate_release_id, NEW.environment, NEW.open_receipt_id)
          IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.created_at, OLD.manifest_id, OLD.test_key, OLD.scope_id, OLD.candidate_release_id, OLD.environment, OLD.open_receipt_id) THEN
        RAISE EXCEPTION 'img.parity_case moves only once, OPEN -> RECORDED, keeping its identity' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['img.protected_baseline_manifest','img.protected_scope_binding','img.parity_case','img.bridge_proposal',
                             'img.bridge_parity_binding','img.protected_configuration_receipt','img.protected_configuration_source_member',
                             'img.protected_setting','img.protected_setting_proposal','img.protected_source_refusal'] LOOP
        EXECUTE format('CREATE TRIGGER img_guard_insert BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION img.guard_insert()', t);
        EXECUTE format('CREATE TRIGGER img_reject_delete BEFORE DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION img.reject_change()', t);
        IF t <> 'img.parity_case' THEN
            EXECUTE format('CREATE TRIGGER img_reject_update BEFORE UPDATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION img.reject_change()', t);
        END IF;
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;
CREATE TRIGGER img_guard_parity_update BEFORE UPDATE ON img.parity_case FOR EACH ROW EXECUTE FUNCTION img.guard_parity_update();
GRANT UPDATE ON img.parity_case TO c10_definer;
CREATE POLICY c10_definer_update ON img.parity_case FOR UPDATE TO c10_definer USING (tenant_id = aud.rls_tenant()) WITH CHECK (tenant_id = aud.rls_tenant());

-- R2 MC-IMG-02: the canonical custodian source manifest. The stored baseline artifact IS this exact UTF-8 text (no other encoding is admitted);
-- its bytes are hashed by ops.evidence_artifact (content_hash = sha256(object_bytes)).
CREATE FUNCTION img.canonical_source_manifest(p_legacy_key text, p_source_ref text, p_source_sha text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT 'img.source_manifest.v1' || chr(10) || 'legacy_key=' || p_legacy_key || chr(10) || 'source_ref=' || p_source_ref || chr(10)
           || 'source_sha=' || p_source_sha || chr(10) $$;

-- R2 MC-IMG-10: a configuration receipt names the command receipt of the SAME action (dispatch = action) and the ALLOW custodian decision of
-- that action at the receipt's protected scope; its members arrive in order 1..member_count. (Trigger names sort after img_guard_insert, so
-- the writer-context guard always fires first.)
CREATE FUNCTION img.check_configuration_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE ak text; d iam.scope_decision;
BEGIN
    SELECT c.action_key INTO ak FROM ops.command_receipt c WHERE (c.tenant_id,c.id)=(NEW.tenant_id,NEW.command_receipt_id);
    SELECT x.* INTO d FROM iam.scope_decision x WHERE (x.tenant_id,x.id)=(NEW.tenant_id,NEW.custodian_decision_id);
    IF ak IS NULL OR NEW.dispatch_key NOT IN ('CFG-50-'||ak, 'IMG-CAND-'||ak) OR d.id IS NULL OR NOT d.allowed OR d.action_key<>ak OR d.scope_id<>NEW.scope_id THEN
        RAISE EXCEPTION 'configuration_receipt_dispatch_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER img_post_check_configuration_receipt BEFORE INSERT ON img.protected_configuration_receipt FOR EACH ROW EXECUTE FUNCTION img.check_configuration_receipt();
CREATE FUNCTION img.check_source_member() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n integer; last bigint;
BEGIN
    SELECT r.member_count INTO n FROM img.protected_configuration_receipt r WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.receipt_id);
    SELECT coalesce(max(m.member_ordinal),0) INTO last FROM img.protected_configuration_source_member m WHERE (m.tenant_id,m.receipt_id)=(NEW.tenant_id,NEW.receipt_id);
    IF n IS NULL OR NEW.member_ordinal <> last + 1 OR NEW.member_ordinal > n THEN
        RAISE EXCEPTION 'configuration_source_member_out_of_order' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER img_post_check_source_member BEFORE INSERT ON img.protected_configuration_source_member FOR EACH ROW EXECUTE FUNCTION img.check_source_member();

-- ---------------------------------------------------------------- 10. command-schema registry (R2 MC-IMG-15): typed, versioned, labelled
-- One row per api.img_* function: WRITER | WRITER_HELD (validates, then HELD before any write) | READ | STUB_HELD (always HELD). Written once by
-- 02_img_writers.sql at install; immutable afterwards for everyone (statement triggers created there, after the rows).
CREATE TABLE img.command_schema (
    function_signature text PRIMARY KEY CHECK (function_signature COLLATE "C" ~ '^api\.img_[a-z_]+\([a-z0-9_, \[\]]*\)$'),
    kind text NOT NULL CHECK (kind IN ('WRITER','WRITER_HELD','READ','STUB_HELD')),
    action_key text CHECK (action_key IS NULL OR action_key COLLATE "C" ~ '^[A-Za-z]{1,160}$'),
    request_schema_key text NOT NULL UNIQUE CHECK (request_schema_key COLLATE "C" ~ '^img\.[a-z_]+\.request\.v2$'),
    dispatch_key text,
    CHECK ((kind = 'STUB_HELD') = (action_key IS NULL)),
    CHECK ((kind = 'WRITER') = (dispatch_key IS NOT NULL))
);
-- RLS is enabled and forced in 02_img_writers.sql, after the install rows are written
REVOKE ALL ON img.command_schema FROM PUBLIC;
GRANT SELECT ON img.command_schema TO c10_definer;
CREATE POLICY c10_definer_select ON img.command_schema FOR SELECT TO c10_definer USING (true);

REVOKE ALL ON FUNCTION img.guard_insert(), img.reject_change(), img.guard_parity_update(), img.in_writer(), img.check_configuration_receipt(),
    img.check_source_member(), img.setting_default(text), img.setting_rank(text,text), img.canonical_source_manifest(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION img.guard_insert(), img.reject_change(), img.guard_parity_update(), img.in_writer(), img.check_configuration_receipt(),
    img.check_source_member(), img.setting_default(text), img.setting_rank(text,text), img.canonical_source_manifest(text,text,text) TO c10_definer;
