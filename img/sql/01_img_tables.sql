-- IMG protected boundary (B09, OD-08, R130) — UNNUMBERED CANDIDATE, part 1 of 2: schema, the seven img.* tables, the settings table,
-- guards, RLS and privileges. Applied after migrations 001-055 of this branch (img/tests/run.py). Not a migration: the CORE 10 Lead assigns the
-- number at integration. Synthetic data only. Decisions D-IMG-xx: img/DECISIONS.md. Master corrections MC-IMG-xx: img/master_corrections/.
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
    -- opaque custodian reference to the pinned legacy source; never a URL with credentials, never whitespace (D-IMG-07)
    source_ref text NOT NULL CHECK (char_length(source_ref) BETWEEN 1 AND 4000 AND source_ref !~ '[[:space:][:cntrl:]]'
                                    AND source_ref !~ '://[^/]*@' AND source_ref !~* '(password|secret|token|apikey|api_key)='),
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
    UNIQUE (tenant_id, manifest_id, candidate_release_id, test_key),   -- MC-IMG-06 (Master: tenant, manifest, test_key)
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
    dispatch_key text NOT NULL CHECK (dispatch_key IN ('CFG-50-RegisterBaselineEvidence','CFG-50-RecordParityEvidence','CFG-50-ProposeBridge',
        'IMG-CAND-ProposeProtectedScopeBinding','IMG-CAND-CertifyProtectedScopeBinding','IMG-CAND-RevokeProtectedScopeBinding','IMG-CAND-OpenParityCase')),
    decision_ordinal bigint NOT NULL CHECK (decision_ordinal >= 1),
    source_manifest_digest char(64) NOT NULL CHECK (source_manifest_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    postcondition_digest char(64) NOT NULL CHECK (postcondition_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    member_count integer NOT NULL CHECK (member_count BETWEEN 1 AND 2100),        -- MC-IMG-10: members are counted and digested
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, command_receipt_id, dispatch_key, decision_ordinal),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, protected_binding_id) REFERENCES img.protected_scope_binding(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, baseline_manifest_id) REFERENCES img.protected_baseline_manifest(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, custodian_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 7. img.protected_configuration_source_member (Master component 309)
CREATE TABLE img.protected_configuration_source_member (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    receipt_id uuid NOT NULL,
    member_ordinal bigint NOT NULL CHECK (member_ordinal >= 1),
    source_kind text NOT NULL CHECK (source_kind IN ('img.protected_baseline_manifest','img.parity_case','img.bridge_proposal',
                                                     'img.bridge_parity_binding','img.protected_scope_binding')),
    role text NOT NULL CHECK (role IN ('VERSION_OR_VERIFIED_BASIS','ACTUAL_FACT_OR_POSTCONDITION_NOT_POLICY','SUPPORTING_FACT_OR_OUTPUT')),
    observed_version_digest char(64) NOT NULL CHECK (observed_version_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_digest char(64) NOT NULL CHECK (projection_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    projection_schema_key text NOT NULL CHECK (projection_schema_key COLLATE "C" ~ '^img\.[a-z_]{1,63}\.projection\.v[0-9]{1,3}$'),
    observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    -- opaque server-assigned pointer, never a client URL or credential
    source_snapshot_ref text NOT NULL CHECK (source_snapshot_ref COLLATE "C" ~ '^img-snap:[0-9a-f-]{36}:[0-9]{1,4}$'),
    snapshot_provenance_id uuid NOT NULL,
    img_protected_baseline_manifest_id uuid,
    img_parity_case_id uuid,
    img_bridge_proposal_id uuid,
    img_bridge_parity_binding_id uuid,
    img_protected_scope_binding_id uuid,
    -- exactly one non-null source-kind FK, and it matches the discriminant
    CONSTRAINT source_member_exactly_one CHECK (
        num_nonnulls(img_protected_baseline_manifest_id, img_parity_case_id, img_bridge_proposal_id, img_bridge_parity_binding_id,
                     img_protected_scope_binding_id) = 1
        AND CASE source_kind WHEN 'img.protected_baseline_manifest' THEN img_protected_baseline_manifest_id IS NOT NULL
                             WHEN 'img.parity_case' THEN img_parity_case_id IS NOT NULL
                             WHEN 'img.bridge_proposal' THEN img_bridge_proposal_id IS NOT NULL
                             WHEN 'img.bridge_parity_binding' THEN img_bridge_parity_binding_id IS NOT NULL
                             ELSE img_protected_scope_binding_id IS NOT NULL END),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, receipt_id, member_ordinal),
    FOREIGN KEY (tenant_id, receipt_id) REFERENCES img.protected_configuration_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, snapshot_provenance_id) REFERENCES ops.artifact_provenance(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_protected_baseline_manifest_id) REFERENCES img.protected_baseline_manifest(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_parity_case_id) REFERENCES img.parity_case(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_bridge_proposal_id) REFERENCES img.bridge_proposal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_bridge_parity_binding_id) REFERENCES img.bridge_parity_binding(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, img_protected_scope_binding_id) REFERENCES img.protected_scope_binding(tenant_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------- 8. img.protected_setting (MC-IMG-13; Owner rule: every business choice a setting)
-- Append-only per (tenant, protected scope, key). No row = the safest default (img.setting_default). Values are closed enums with both directions.
CREATE TABLE img.protected_setting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    setting_key text NOT NULL CHECK (setting_key IN ('baseline.rebaseline','parity.recorder_separation','bridge.parity_gate')),
    seq bigint NOT NULL CHECK (seq >= 1),
    value text NOT NULL,
    CHECK ((setting_key = 'baseline.rebaseline' AND value IN ('BLOCKED','ALLOWED'))
        OR (setting_key = 'parity.recorder_separation' AND value IN ('ANOTHER_PERSON','SELF_ALLOWED'))
        OR (setting_key = 'bridge.parity_gate' AND value IN ('ALL_PASS','ALL_RECORDED'))),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason ~ '[^[:space:]]'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, setting_key, seq),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);

-- The safest value of each setting until the Owner sets one (D-IMG-12). Never zero, never "allowed".
CREATE FUNCTION img.setting_default(p_key text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE p_key WHEN 'baseline.rebaseline' THEN 'BLOCKED' WHEN 'parity.recorder_separation' THEN 'ANOTHER_PERSON'
                      WHEN 'bridge.parity_gate' THEN 'ALL_PASS' END $$;

-- ---------------------------------------------------------------- 9. guards (mandatory; INVOKER, called by triggers)
CREATE FUNCTION img.guard_insert() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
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
    IF OLD.state <> 'OPEN' OR NEW.state <> 'RECORDED' OR NEW.version <> OLD.version + 1
       OR (NEW.id, NEW.tenant_id, NEW.created_at, NEW.manifest_id, NEW.test_key, NEW.scope_id, NEW.candidate_release_id, NEW.environment, NEW.open_receipt_id)
          IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.created_at, OLD.manifest_id, OLD.test_key, OLD.scope_id, OLD.candidate_release_id, OLD.environment, OLD.open_receipt_id) THEN
        RAISE EXCEPTION 'img.parity_case moves only once, OPEN -> RECORDED, keeping its identity' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['img.protected_baseline_manifest','img.protected_scope_binding','img.parity_case','img.bridge_proposal',
                             'img.bridge_parity_binding','img.protected_configuration_receipt','img.protected_configuration_source_member',
                             'img.protected_setting'] LOOP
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

REVOKE ALL ON FUNCTION img.guard_insert(), img.reject_change(), img.guard_parity_update() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION img.guard_insert(), img.reject_change(), img.guard_parity_update(), img.setting_default(text) TO c10_definer;
REVOKE ALL ON FUNCTION img.setting_default(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION img.setting_default(text) TO c10_definer;
