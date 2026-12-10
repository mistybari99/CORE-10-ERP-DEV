-- B03 pre-build slice S1R (provisional number 059; branch b03/workspace; NOT admitted, delivered through b03/handoff/S1R).
-- Sources: Lead B03 design-only bundle §S1R and AP06 (AP06-D1, Safe HOLD); R02 table design T/363..T/366; MC04 07:43 handoff (RPT pointers
-- corrected to T/363..T/366); b03/reports/MC04_QUESTIONS.md Q-2; b03/DECISIONS.md D-07, D-19..D-21.
--
-- What S1R builds (AP06-D1 under the E-2 safe hold):
--   * schema rpt and T/363 rpt.metric_definition, T/364 rpt.projection_cursor, T/365 rpt.report_definition, T/366 rpt.source_snapshot, with
--     the design's FKs. T/363 formula_ref binds a pol.registered_definition OF FAMILY formula_ref (a stored constant family column and a
--     composite FK; pol.registered_definition gains the additive UNIQUE (tenant_id, id, family_key) as the FK target).
--   * producer guard: no row can be written into any rpt table (a 55000 guard trigger, and CHECK (false) <table>_unadmitted, which holds
--     with triggers bypassed too). T/363 and T/365 wait for the formula_ref family producer (E-2, MC04 Q-2:
--     C/278 admits only APPROVAL and method_version_ref, 053); T/366 waits for the RPT_SOURCE_MANIFEST evidence pair (E-1, Q-1); T/364 has
--     no projection definition to follow. The tables exist with ZERO definitions.
--   * C/190 ReadScopedProjection (api.read_scoped_projection): HELD outside a live synthetic isolation context, before authority (MC04 A5:
--     its only answer is UNKNOWN until a qualified metric definition exists); live authority recheck at the scope (no decision row),
--     admission, request validation (page_size 1..500, projection key, a cursor of exactly {scope_id, projection_key, sequence} of the same
--     scope only); writes NOTHING (no receipt: C/190 is a read). With no metric definition every key returns coverage UNKNOWN with reason
--     NO_METRIC_DEFINITION and no rows; never 0, never COMPLETE.
--   * C/74 RefreshProjection (rpt.refresh_projection): a PRIVATE server job (definer only; not tenant-dispatched, not scheduled: package_gate
--     A7). A caller-supplied manifest, manifest reference or hash is refused (the manifest is produced only from authoritative rows). With no
--     metric definition it returns UNKNOWN and writes no cursor.
--   * HELD: C/192 PublishMetricDefinition and C/75 PublishReport are not built (no function, no K-1 row); re-entry MC04 19:53 Q-2 (formula_ref only after its pinned schema/version and admission; C192 / C75 stay HELD).
--   * Registry: K-1 ReadScopedProjection SUPPORTED (059); K-5 ReadScopedProjection MANDATORY (a read, as ResolveEffectiveConfiguration).
-- Replaces no function created before 059 (K-3 slice S1R).

DO $$ BEGIN
    IF to_regclass('pol.registered_definition') IS NULL OR to_regclass('int.canonical_event') IS NULL
       OR to_regprocedure('api._prove_scoped(text,uuid,uuid,text)') IS NULL OR to_regclass('ops.committed_effect_slot') IS NULL THEN
        RAISE EXCEPTION '059 requires 013, 051 and 058' USING ERRCODE='55000'; END IF;
    IF to_regnamespace('rpt') IS NOT NULL THEN RAISE EXCEPTION '059 expects no rpt schema before it' USING ERRCODE='55000'; END IF;
END $$;

CREATE SCHEMA rpt;
REVOKE ALL ON SCHEMA rpt FROM PUBLIC;
GRANT USAGE ON SCHEMA rpt TO c10_definer;

-- the FK target that pins the family of a registered definition (additive)
ALTER TABLE pol.registered_definition ADD CONSTRAINT registered_definition_tenant_id_id_family_key UNIQUE (tenant_id, id, family_key);

-- ---------------------------------------------------------------- 1. T/363 rpt.metric_definition
CREATE TABLE rpt.metric_definition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    metric_key text NOT NULL CHECK (metric_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    revision bigint NOT NULL CHECK (revision >= 0),
    formula_ref uuid NOT NULL,
    formula_family text GENERATED ALWAYS AS ('formula_ref') STORED NOT NULL,
    units text NOT NULL CHECK (units COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    basis text NOT NULL CHECK (basis COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    coverage_rule jsonb NOT NULL CONSTRAINT metric_coverage_rule_family CHECK (jsonb_typeof(coverage_rule) = 'object'
        AND coverage_rule->>'family' = 'METRIC_COVERAGE'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, metric_key, revision),
    FOREIGN KEY (tenant_id, formula_ref, formula_family) REFERENCES pol.registered_definition(tenant_id, id, family_key) ON DELETE RESTRICT,
    CONSTRAINT metric_definition_unadmitted CHECK (false)
);
CREATE INDEX metric_definition_formula ON rpt.metric_definition(tenant_id, formula_ref);

-- ---------------------------------------------------------------- 2. T/364 rpt.projection_cursor
CREATE TABLE rpt.projection_cursor (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scope_id uuid NOT NULL,
    projection_key text NOT NULL CHECK (projection_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    last_event_id uuid,
    last_sequence bigint NOT NULL CHECK (last_sequence >= 0),
    updated_through timestamptz CHECK (updated_through IS NULL OR isfinite(updated_through)),
    state text NOT NULL CHECK (state IN ('CURRENT','LAGGING','UNKNOWN')),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, projection_key),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, last_event_id) REFERENCES int.canonical_event(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT projection_cursor_unadmitted CHECK (false)
);
CREATE INDEX projection_cursor_event ON rpt.projection_cursor(tenant_id, last_event_id);

-- ---------------------------------------------------------------- 3. T/365 rpt.report_definition
CREATE TABLE rpt.report_definition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at)),
    scope_id uuid NOT NULL,
    report_key text NOT NULL CHECK (report_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    revision bigint NOT NULL CHECK (revision >= 0),
    metric_version_ref uuid NOT NULL,
    definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, report_key, revision),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, metric_version_ref) REFERENCES rpt.metric_definition(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT report_definition_unadmitted CHECK (false)
);
CREATE INDEX report_definition_metric ON rpt.report_definition(tenant_id, metric_version_ref);

-- ---------------------------------------------------------------- 4. T/366 rpt.source_snapshot (manifest pair RPT_SOURCE_MANIFEST: E-1)
CREATE TABLE rpt.source_snapshot (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    projection_key text NOT NULL CHECK (projection_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    metric_version_id uuid NOT NULL,
    source_cutoff timestamptz NOT NULL CHECK (isfinite(source_cutoff)),
    filter_digest char(64) NOT NULL CHECK (filter_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    source_manifest_ref uuid NOT NULL,
    snapshot_hash char(64) NOT NULL CHECK (snapshot_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    coverage_state text NOT NULL CHECK (coverage_state IN ('COMPLETE','PARTIAL','UNKNOWN')),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, projection_key, metric_version_id, snapshot_hash),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, metric_version_id) REFERENCES rpt.metric_definition(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, source_manifest_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT source_snapshot_unadmitted CHECK (false)
);
CREATE INDEX source_snapshot_metric ON rpt.source_snapshot(tenant_id, metric_version_id);
CREATE INDEX source_snapshot_manifest ON rpt.source_snapshot(tenant_id, source_manifest_ref);

-- ---------------------------------------------------------------- 5. producer guard (zero definitions) and append-only
-- The hold is twofold: the BEFORE INSERT guard below refuses with the 55000 re-entry text, and each table also carries CHECK (false) named
-- <table>_unadmitted, so no row exists even with triggers bypassed (replica role, a disabled trigger). The producer that the re-entry admits
-- drops its table's CHECK in its own migration. PostgreSQL evaluates CHECKs in name order, so while the hold stands a row that breaks a CHECK
-- whose name sorts after <table>_unadmitted (units, updated_at, updated_through, version) is reported as <table>_unadmitted; the row is
-- refused either way, and those CHECKs can be probed only once the producer's migration drops the hold.
CREATE FUNCTION rpt.guard_b03_rpt_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME IN ('metric_definition','report_definition') THEN
        RAISE EXCEPTION 'HELD: METRIC_DEFINITION_FAMILY_NOT_ADMITTED: rpt.%: no formula_ref definition has a producer (C/278 admits APPROVAL and method_version_ref only); re-entry MC04 19:53 Q-2 (formula_ref, AP06-D2: exact pinned formula schema/version, handler and admission), then private C/192 / C/75',
            TG_TABLE_NAME USING ERRCODE='55000';
    ELSIF TG_TABLE_NAME = 'source_snapshot' THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: rpt.source_snapshot needs the RPT_SOURCE_MANIFEST / SERVER_DERIVED pair; re-entry MC04 19:53 Q-1/Q-2: RPT_SOURCE_MANIFEST / SERVER_DERIVED is a separate native RefreshProjection producer, not a C/299 upload pair and not opened by Q-1'
            USING ERRCODE='55000';
    END IF;
    RAISE EXCEPTION 'HELD: PROJECTION_DEFINITION_ABSENT: rpt.%: no report definition to project; re-entry MC04 19:53 Q-2 (formula_ref and an actual qualified METRIC_COVERAGE definition; C192 / C75 stay HELD)', TG_TABLE_NAME USING ERRCODE='55000';
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['rpt.metric_definition','rpt.projection_cursor','rpt.report_definition','rpt.source_snapshot'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b03_rpt_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION rpt.guard_b03_rpt_insert()', t);
        EXECUTE format('CREATE TRIGGER preserve_b03_rpt_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant())', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 6. C/190 ReadScopedProjection (read; no receipt)
-- Request: scope_id, projection_key, page_size (1..500), optional cursor exactly {scope_id, projection_key, sequence (integer >= 0)}. Result: coverage_state,
-- reason_key, rows, next_cursor, projection_key, scope_id.
CREATE FUNCTION api.read_scoped_projection(p_subject text, p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; ps integer; c jsonb; pk text;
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
    RAISE EXCEPTION 'HELD: PROJECTION_READ_NOT_BUILT: ReadScopedProjection over a report definition; re-entry MC04 19:53 Q-2 (formula_ref and an actual qualified METRIC_COVERAGE definition; C192 / C75 stay HELD)' USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 7. C/74 RefreshProjection (private server job; not scheduled)
-- Request: scope_id, projection_key, optional target_cursor (a canonical event sequence, integer >= 0). The job sets the tenant's RLS context itself. Any manifest, manifest reference or hash from the
-- caller is refused. Result: state CURRENT | LAGGING | UNKNOWN, reason_key, lag.
CREATE FUNCTION rpt.refresh_projection(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; sc uuid; pk text; seen boolean;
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
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF NOT seen THEN
        RETURN jsonb_build_object('scope_id', sc, 'projection_key', pk, 'state', 'UNKNOWN', 'reason_key', 'NO_METRIC_DEFINITION', 'lag', NULL);
    END IF;
    RAISE EXCEPTION 'HELD: PROJECTION_REFRESH_NOT_BUILT: RefreshProjection over a report definition; re-entry MC04 19:53 Q-2 (formula_ref and an actual qualified METRIC_COVERAGE definition; C192 / C75 stay HELD)' USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 8. registry (K-1, K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReadScopedProjection','NONMONETARY','read_scoped_projection','059','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReadScopedProjection','MANDATORY','{read_scoped_projection}','059','B03 S1R: C/190 scoped projection read (as ResolveEffectiveConfiguration)');

-- ---------------------------------------------------------------- 9. ownership and privileges (refresh_projection: definer only)
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='rpt' AND p.proname IN ('guard_b03_rpt_insert','refresh_projection'))
                OR (n.nspname='api' AND p.proname IN ('read_scoped_projection')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        -- the trigger function runs through its trigger and needs no EXECUTE grant (as in 058); the private job runs as c10_definer only
        IF r.sig::text <> 'rpt.guard_b03_rpt_insert()' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig); END IF;
        IF r.prosecdef THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
