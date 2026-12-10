-- B03 pre-build slice S5 (provisional number 064; branch b03/workspace; NOT admitted, delivered through b03/handoff/S5).
-- Sources: Lead B03 design-only bundle §S5, §3.4 (C/21), §3.5 (C/22), §4.1 (legacy manifest, held 0.26r), §4.2 (C/188, held 0.26r),
-- F-S5-1; R02 table design T/244, T/240, T/478, T/239, T/479; CMD StageOpening 0.5-part02-e2-candidate, ApproveOpening 0.4,
-- RegisterIdentityCrosswalk 0.9 (write = held 0.26r); b03/DECISIONS.md D-05, D-40..D-43; MC04 Q-1.
--
-- What S5 builds (every S5 writer is a safe HOLD in B03; nothing here writes a row):
--   * T/244 mdm.opening_batch (artifact_id NOT NULL -> ops.evidence_artifact), T/240 mdm.import_row (typed_facts checked against the R02
--     schema), T/478 mdm.legacy_identity_source_manifest, T/239 mdm.identity_crosswalk (verified-mapping unique key), T/479
--     mdm.identity_crosswalk_typed_target (exactly one target matching the kind; the target equals the parent canonical_ref by a composite FK;
--     the HR / ASSET kinds are excluded and hr_worker_id / ast_asset_id carry no FK until B06, F-S5-1). All FORCE RLS, append-only,
--     producer-guarded (the owner included), no client privilege and no INSERT for the definer: B03 has no producer for any of them.
--   * C/21 StageOpening (api.stage_opening): request validated, then 55000 OPENING_EVIDENCE_PAIR_NOT_ADMITTED before authority (E-1:
--     artifact_id NOT NULL and no opening evidence pair; MC04 Q-1; OD-A3 safe default INDEPENDENT_REVIEWER_REQUIRED stays in force). K-1 HELD.
--   * C/22 ApproveOpening (api.approve_opening): request validated, then 55000 OPENING_POSTING_HELD (native INV/FIN posting is B04; C035,
--     C006). No T273 slot. K-1 HELD, MONETARY.
--   * C/188 RegisterIdentityCrosswalk (api.register_identity_crosswalk): request validated, then 55000 CROSSWALK_HELD (held 0.26r). K-1 HELD.
--   * PrepareLegacyIdentitySourceManifest: held contract 0.26r with no route (no function, no K-1 / K-5 row).
--   * No K-5 row: every S5 action is refused before admission.
-- Lead integration (lessons of 058-063, tests O5-09..O5-13):
--   * No S5 table has a producer in B03 (D-42), so every one carries CHECK (false) (<table>_unadmitted): no row, also with triggers
--     bypassed; the structural CHECKs are still proved (O5-07: a malformed row fails its own CHECK, a well-formed row stops only at
--     <table>_unadmitted, and with <table>_unadmitted dropped in a rolled-back transaction a well-formed row of each table is accepted;
--     CHECKs fire in name order, so the version CHECKs are proved there). Every foreign key is led by an index. The producer guard
--     names each table and its KEY and re-entry (fallback B03_S5_PRODUCER_ONLY).
--   * The trigger function has no EXECUTE grant; the invoker validator mdm._import_facts_valid (STABLE: it calls ops._fact_value_valid) is
--     executable by c10_definer only; the three api handlers are definer-owned with a pinned search_path, executable by c10_app_writer
--     only (static statements, K-3 clean).
--   * The three handlers are pure holds that read nothing: read committed first (C1E03, as 063), then they bind the subject, validate the
--     request (mappings name each target_key once) and refuse 55000 before any authority or tenant check, so a caller learns nothing
--     about any tenant (O5-12: another tenant's actor, an unknown tenant and a tenant that is not ACTIVE get the same exact holds).
-- Replaces no function created before 064 (K-3 slice S5).

DO $$ BEGIN
    IF to_regclass('mdm.item_variant') IS NULL OR to_regclass('mdm.unit') IS NULL OR to_regclass('mdm.party') IS NULL OR to_regclass('org.legal_entity') IS NULL
       OR to_regclass('pol.review_decision') IS NULL OR to_regclass('ops.artifact_provenance') IS NULL
       OR to_regprocedure('ops._fact_value_valid(jsonb)') IS NULL OR to_regprocedure('ops._s4_key(jsonb)') IS NULL OR to_regprocedure('ops._s4_uuid(jsonb)') IS NULL
       OR to_regprocedure('api._require_bound_subject(text)') IS NULL OR to_regprocedure('pol.require_read_committed()') IS NULL
       OR to_regprocedure('iam.reject_identity_retarget()') IS NULL
       OR to_regprocedure('aud.rls_tenant()') IS NULL OR to_regclass('org.business') IS NULL OR to_regclass('org.site') IS NULL
       OR to_regclass('org.location') IS NULL OR to_regclass('mdm.item') IS NULL OR to_regclass('ops.occurrence') IS NULL THEN
        RAISE EXCEPTION '064 requires 009, 010, 011, 012, 022, 036, 038, 048, 049, 050, 052, 060, 061, 062 and 063' USING ERRCODE='55000'; END IF;
    IF to_regclass('mdm.opening_batch') IS NOT NULL OR to_regclass('mdm.identity_crosswalk') IS NOT NULL THEN
        RAISE EXCEPTION '064 expects no opening batch or crosswalk table before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. validators
-- T/240 typed_facts (R02 JSON schema): exactly template_version_id, source_row_hash, values; values 0..200 typed facts with unique keys
CREATE FUNCTION mdm._import_facts_valid(p jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(jsonb_typeof(p) = 'object'
       AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k) = ARRAY['source_row_hash','template_version_id','values']
       AND ops._s4_uuid(p->'template_version_id')
       AND jsonb_typeof(p->'source_row_hash') = 'string' AND (p->>'source_row_hash') COLLATE "C" ~ '^[0-9a-f]{64}$'
       AND jsonb_typeof(p->'values') = 'array' AND jsonb_array_length(p->'values') <= 200
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p->'values') v WHERE NOT ops._fact_value_valid(v))
       AND (SELECT count(DISTINCT v->>'key') FROM jsonb_array_elements(p->'values') v) = jsonb_array_length(p->'values'), false)
$$;

-- ---------------------------------------------------------------- 2. T/244 mdm.opening_batch (no producer in B03; E-1)
CREATE TABLE mdm.opening_batch (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    as_of timestamptz NOT NULL CHECK (isfinite(as_of)),
    artifact_id uuid NOT NULL,
    source_hash char(64) NOT NULL CHECK (source_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, entity_id, source_hash, as_of),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, artifact_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT opening_batch_unadmitted CHECK (false)
);
CREATE INDEX opening_batch_artifact ON mdm.opening_batch(tenant_id, artifact_id);

-- ---------------------------------------------------------------- 3. T/240 mdm.import_row (no producer in B03; E-1)
CREATE TABLE mdm.import_row (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    batch_id uuid NOT NULL,
    row_key text NOT NULL CHECK (row_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    row_hash char(64) NOT NULL CHECK (row_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    typed_facts jsonb NOT NULL CHECK (mdm._import_facts_valid(typed_facts)),
    coverage text NOT NULL CHECK (coverage COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, batch_id, row_key),
    FOREIGN KEY (tenant_id, batch_id) REFERENCES mdm.opening_batch(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT import_row_unadmitted CHECK (false)
);

-- ---------------------------------------------------------------- 4. T/478 mdm.legacy_identity_source_manifest (held 0.26r; no producer)
CREATE TABLE mdm.legacy_identity_source_manifest (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    namespace text NOT NULL CHECK (namespace COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    source_provenance_id uuid NOT NULL,
    source_digest char(64) NOT NULL CHECK (source_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    record_membership_digest char(64) NOT NULL CHECK (record_membership_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    captured_at timestamptz NOT NULL CHECK (isfinite(captured_at)),
    producer_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, namespace, source_digest, record_membership_digest),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, source_provenance_id) REFERENCES ops.artifact_provenance(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, producer_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT legacy_identity_source_manifest_unadmitted CHECK (false)
);
CREATE INDEX legacy_manifest_provenance ON mdm.legacy_identity_source_manifest(tenant_id, source_provenance_id);
CREATE INDEX legacy_manifest_receipt ON mdm.legacy_identity_source_manifest(tenant_id, producer_receipt_id);

-- ---------------------------------------------------------------- 5. T/239 mdm.identity_crosswalk (held 0.26r; no producer)
CREATE TABLE mdm.identity_crosswalk (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    legacy_namespace text NOT NULL CHECK (legacy_namespace COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    legacy_key text NOT NULL CHECK (legacy_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    canonical_ref uuid NOT NULL,
    subject_kind text NOT NULL CHECK (subject_kind COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    source_hash text NOT NULL CHECK (source_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    review_id uuid NOT NULL,
    canonical_ref_kind text NOT NULL CHECK (canonical_ref_kind IN ('org.business','org.site','mdm.item','mdm.party','hr.worker','ast.asset','org.location',
        'org.legal_entity','mdm.item_variant','mdm.unit')),
    source_snapshot_id uuid,
    canonical_scope_id uuid,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, canonical_ref_kind, canonical_ref),
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, source_snapshot_id) REFERENCES mdm.legacy_identity_source_manifest(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, canonical_scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT identity_crosswalk_unadmitted CHECK (false)
);
CREATE INDEX identity_crosswalk_occurrence ON mdm.identity_crosswalk(tenant_id, occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE UNIQUE INDEX identity_crosswalk_verified_key ON mdm.identity_crosswalk(tenant_id, legacy_namespace, subject_kind, legacy_key)
    WHERE source_snapshot_id IS NOT NULL AND canonical_scope_id IS NOT NULL;
CREATE INDEX identity_crosswalk_review ON mdm.identity_crosswalk(tenant_id, review_id);
CREATE INDEX identity_crosswalk_snapshot ON mdm.identity_crosswalk(tenant_id, source_snapshot_id) WHERE source_snapshot_id IS NOT NULL;
CREATE INDEX identity_crosswalk_canonical_scope ON mdm.identity_crosswalk(tenant_id, canonical_scope_id) WHERE canonical_scope_id IS NOT NULL;

-- ---------------------------------------------------------------- 6. T/479 mdm.identity_crosswalk_typed_target (held 0.26r; no producer)
-- Exactly one target column is set and it matches the kind; target_id (stored, generated) is that column, and the composite FK binds
-- (crosswalk, kind, target) to the parent (id, canonical_ref_kind, canonical_ref). HR / ASSET: columns kept, kind excluded, no FK (B06).
CREATE TABLE mdm.identity_crosswalk_typed_target (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    crosswalk_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('org.business','org.site','mdm.item','mdm.party','org.location','org.legal_entity','mdm.item_variant','mdm.unit')),
    org_business_id uuid,
    org_site_id uuid,
    mdm_item_id uuid,
    mdm_party_id uuid,
    hr_worker_id uuid CHECK (hr_worker_id IS NULL),
    ast_asset_id uuid CHECK (ast_asset_id IS NULL),
    org_location_id uuid,
    org_legal_entity_id uuid,
    mdm_item_variant_id uuid,
    mdm_unit_id uuid,
    target_id uuid GENERATED ALWAYS AS (coalesce(org_business_id, org_site_id, mdm_item_id, mdm_party_id, org_location_id, org_legal_entity_id,
        mdm_item_variant_id, mdm_unit_id)) STORED,
    CHECK (num_nonnulls(org_business_id, org_site_id, mdm_item_id, mdm_party_id, hr_worker_id, ast_asset_id, org_location_id, org_legal_entity_id,
        mdm_item_variant_id, mdm_unit_id) = 1),
    CHECK ((kind = 'org.business') = (org_business_id IS NOT NULL) AND (kind = 'org.site') = (org_site_id IS NOT NULL)
       AND (kind = 'mdm.item') = (mdm_item_id IS NOT NULL) AND (kind = 'mdm.party') = (mdm_party_id IS NOT NULL)
       AND (kind = 'org.location') = (org_location_id IS NOT NULL) AND (kind = 'org.legal_entity') = (org_legal_entity_id IS NOT NULL)
       AND (kind = 'mdm.item_variant') = (mdm_item_variant_id IS NOT NULL) AND (kind = 'mdm.unit') = (mdm_unit_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, crosswalk_id),
    FOREIGN KEY (tenant_id, crosswalk_id) REFERENCES mdm.identity_crosswalk(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, crosswalk_id, kind, target_id) REFERENCES mdm.identity_crosswalk(tenant_id, id, canonical_ref_kind, canonical_ref) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, org_business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, org_site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, mdm_item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, mdm_party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, org_location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, org_legal_entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, mdm_item_variant_id) REFERENCES mdm.item_variant(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, mdm_unit_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT identity_crosswalk_typed_target_unadmitted CHECK (false)
);

CREATE INDEX identity_crosswalk_typed_target_parent ON mdm.identity_crosswalk_typed_target(tenant_id, crosswalk_id, kind, target_id);
CREATE INDEX identity_crosswalk_typed_target_org_business ON mdm.identity_crosswalk_typed_target(tenant_id, org_business_id) WHERE org_business_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_org_site ON mdm.identity_crosswalk_typed_target(tenant_id, org_site_id) WHERE org_site_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_mdm_item ON mdm.identity_crosswalk_typed_target(tenant_id, mdm_item_id) WHERE mdm_item_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_mdm_party ON mdm.identity_crosswalk_typed_target(tenant_id, mdm_party_id) WHERE mdm_party_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_org_location ON mdm.identity_crosswalk_typed_target(tenant_id, org_location_id) WHERE org_location_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_org_legal_entity ON mdm.identity_crosswalk_typed_target(tenant_id, org_legal_entity_id) WHERE org_legal_entity_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_mdm_item_variant ON mdm.identity_crosswalk_typed_target(tenant_id, mdm_item_variant_id) WHERE mdm_item_variant_id IS NOT NULL;
CREATE INDEX identity_crosswalk_typed_target_mdm_unit ON mdm.identity_crosswalk_typed_target(tenant_id, mdm_unit_id) WHERE mdm_unit_id IS NOT NULL;

-- ---------------------------------------------------------------- 7. producer guards, history, RLS, privileges
CREATE FUNCTION mdm.guard_b03_s5_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME = 'opening_batch' THEN
        RAISE EXCEPTION 'HELD: OPENING_EVIDENCE_PAIR_NOT_ADMITTED: mdm.opening_batch has no producer in B03 (opening_batch.artifact_id NOT NULL, no admitted opening evidence pair); re-entry MC04 19:53 Q-1 (OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and OPENING_IMPORT accepted in design only): B03 admission + RD-082 held-contract admission, then the exact StageOpening successor (VALIDATED or QUARANTINED, no economic effect), with the C007/COV mapping and the C008 review intent' USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'import_row' THEN
        RAISE EXCEPTION 'HELD: OPENING_EVIDENCE_PAIR_NOT_ADMITTED: mdm.import_row has no producer in B03 (opening_batch.artifact_id NOT NULL, no admitted opening evidence pair); re-entry MC04 19:53 Q-1 (OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and OPENING_IMPORT accepted in design only): B03 admission + RD-082 held-contract admission, then the exact StageOpening successor (VALIDATED or QUARANTINED, no economic effect), with the C007/COV mapping and the C008 review intent' USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'legacy_identity_source_manifest' THEN
        RAISE EXCEPTION 'HELD: LEGACY_MANIFEST_HELD: mdm.legacy_identity_source_manifest has no producer in B03 (PrepareLegacyIdentitySourceManifest held 0.26r); re-entry MC04 19:53 Q-1 S5 or later (HELD): exact private producer, legitimate source access authorization, immutable namespace/source/record-membership digest and cutoff, typed pre-existing source provenance, independent review and exact 0.26r admission; no real legacy/IMG read'
            USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'identity_crosswalk' THEN
        RAISE EXCEPTION 'HELD: CROSSWALK_HELD: mdm.identity_crosswalk has no producer in B03 (RegisterIdentityCrosswalk held 0.26r); re-entry a complete legacy source manifest, the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review' USING ERRCODE='55000'; END IF;
    IF TG_TABLE_NAME = 'identity_crosswalk_typed_target' THEN
        RAISE EXCEPTION 'HELD: CROSSWALK_HELD: mdm.identity_crosswalk_typed_target has no producer in B03 (RegisterIdentityCrosswalk held 0.26r); re-entry a complete legacy source manifest, the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review' USING ERRCODE='55000'; END IF;
    RAISE EXCEPTION 'HELD: B03_S5_PRODUCER_ONLY: %.% has no producer in B03; re-entry an admitted S5 producer for this table', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE='55000';
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mdm.opening_batch','mdm.import_row','mdm.legacy_identity_source_manifest','mdm.identity_crosswalk',
                             'mdm.identity_crosswalk_typed_target'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b03_s5_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mdm.guard_b03_s5_insert()', t);
        EXECUTE format('CREATE TRIGGER preserve_b03_s5_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 8. C/21 StageOpening 0.5 (K-1 HELD; E-1)
-- Request: as_of, artifact_id, source_hash, row_mapping {template_version_id, header_row, source_timezone, mappings[1..300]
-- {source_column, target_key, conversion_version_id?, required}, blank_policy}. Result (never returned in B03): batch_id, validation_receipt_id.
CREATE FUNCTION api.stage_opening(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (batch_id uuid, validation_receipt_id uuid, state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; m jsonb := p_request->'row_mapping'; ok boolean;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['artifact_id','as_of','row_mapping','source_hash']
          AND ops._fact_value_valid(jsonb_build_object('key','as_of','kind','DATETIME','value',q->'as_of'))
          AND ops._s4_uuid(q->'artifact_id')
          AND jsonb_typeof(q->'source_hash') = 'string' AND (q->>'source_hash') COLLATE "C" ~ '^[0-9a-f]{64}$'
          AND jsonb_typeof(m) = 'object'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(m) k) = ARRAY['blank_policy','header_row','mappings','source_timezone','template_version_id']
          AND ops._s4_uuid(m->'template_version_id')
          AND jsonb_typeof(m->'header_row') = 'number' AND (m->>'header_row') ~ '^[0-9]{1,9}$' AND (m->>'header_row')::int >= 1
          AND ops._s4_key(m->'source_timezone')
          AND jsonb_typeof(m->'blank_policy') = 'string' AND m->>'blank_policy' IN ('UNKNOWN_NOT_ZERO','REJECT_REQUIRED_BLANK')
          AND jsonb_typeof(m->'mappings') = 'array' AND jsonb_array_length(m->'mappings') BETWEEN 1 AND 300
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(m->'mappings') e
                          WHERE NOT coalesce(jsonb_typeof(e) = 'object'
                                AND NOT EXISTS (SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('source_column','target_key','conversion_version_id','required'))
                                AND ops._s4_key(e->'source_column') AND ops._s4_key(e->'target_key') AND jsonb_typeof(e->'required') = 'boolean'
                                AND (NOT e ? 'conversion_version_id' OR ops._s4_uuid(e->'conversion_version_id')), false))
          AND (SELECT count(DISTINCT e->>'target_key') = count(*) FROM jsonb_array_elements(m->'mappings') e);
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'opening_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: OPENING_EVIDENCE_PAIR_NOT_ADMITTED: StageOpening (mdm.opening_batch.artifact_id NOT NULL; no admitted opening evidence pair); re-entry MC04 19:53 Q-1 (OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and OPENING_IMPORT accepted in design only): B03 admission + RD-082 held-contract admission, then the exact StageOpening successor (VALIDATED or QUARANTINED, no economic effect), with the C007/COV mapping and the C008 review intent (HO P4); OD-A3 INDEPENDENT_REVIEWER_REQUIRED'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 9. C/22 ApproveOpening 0.4 (K-1 HELD; B04)
-- Request: batch_id, review_receipt_id. Result (never returned in B03): batch_id, movement_ids, journal_ids. No T273 slot in B03.
CREATE FUNCTION api.approve_opening(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (batch_id uuid, movement_ids uuid[], journal_ids uuid[], state text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['batch_id','review_receipt_id']
          AND ops._s4_uuid(q->'batch_id') AND ops._s4_uuid(q->'review_receipt_id');
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'opening_approval_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: ApproveOpening (native INV/FIN opening posting is B04; no committed effect slot in B03); re-entry B04 admitted, the INV/FIN effect kinds admitted in T412, C035 closed and the C006 B04 part'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 10. C/188 RegisterIdentityCrosswalk (K-1 HELD; held 0.26r)
-- Request: legacy_namespace, legacy_key, canonical_ref, subject_kind, source_hash, review_id, source_snapshot_id, canonical_scope_id (all
-- required). Result (never returned in B03): subject_ref, state, evidence_ids, effect_refs.
CREATE FUNCTION api.register_identity_crosswalk(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, evidence_ids uuid[], effect_refs uuid[], audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k)
              = ARRAY['canonical_ref','canonical_scope_id','legacy_key','legacy_namespace','review_id','source_hash','source_snapshot_id','subject_kind']
          AND ops._s4_key(q->'legacy_namespace') AND ops._s4_key(q->'legacy_key') AND ops._s4_key(q->'subject_kind')
          AND ops._s4_uuid(q->'canonical_ref') AND ops._s4_uuid(q->'review_id') AND ops._s4_uuid(q->'source_snapshot_id') AND ops._s4_uuid(q->'canonical_scope_id')
          AND jsonb_typeof(q->'source_hash') = 'string' AND (q->>'source_hash') COLLATE "C" ~ '^[0-9a-f]{64}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'crosswalk_request_invalid' USING ERRCODE='23514'; END IF;
    RAISE EXCEPTION 'HELD: CROSSWALK_HELD: RegisterIdentityCrosswalk (write held 0.26r; PrepareLegacyIdentitySourceManifest held 0.26r, no source manifest exists); re-entry a complete legacy source manifest (explicit source access authorization), the typed target kinds whose tables exist (HR / ASSET wait for B06), collision HOLD and an independent review'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 11. registry (K-1 HELD x3; no K-5: refused before admission)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('StageOpening','NONMONETARY','stage_opening','064','HELD',false),
    ('ApproveOpening','MONETARY','approve_opening','064','HELD',false),
    ('RegisterIdentityCrosswalk','NONMONETARY','register_identity_crosswalk','064','HELD',false);

-- ---------------------------------------------------------------- 12. ownership and privileges
-- the trigger function runs through its triggers and needs no EXECUTE grant (as 058-063); the invoker validator only for the definer;
-- the three handlers are definer-owned and executable by the app role only
REVOKE ALL ON FUNCTION mdm.guard_b03_s5_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION mdm._import_facts_valid(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mdm._import_facts_valid(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION api.stage_opening(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.stage_opening(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.stage_opening(text, uuid, jsonb, text) TO c10_app_writer;
REVOKE ALL ON FUNCTION api.approve_opening(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.approve_opening(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.approve_opening(text, uuid, jsonb, text) TO c10_app_writer;
REVOKE ALL ON FUNCTION api.register_identity_crosswalk(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.register_identity_crosswalk(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.register_identity_crosswalk(text, uuid, jsonb, text) TO c10_app_writer;
