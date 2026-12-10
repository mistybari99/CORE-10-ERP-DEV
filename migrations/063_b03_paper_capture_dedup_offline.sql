-- B03 pre-build slice S4 (provisional number 063; branch b03/workspace; NOT admitted, delivered through b03/handoff/S4).
-- Sources: Lead B03 design-only bundle §S4 and §3.6..3.9; command design candidates C/81 CaptureOccurrence 0.4, C/82 ReplayEnvelope 0.8,
-- C/83 ResolveDuplicate 0.4, C/84 PublishFormVersion 0.4 (request shapes used exactly); R02 table design T/274, T/278, T/279, T/280; AP02
-- (C033), AP07 (C049); b03/DECISIONS.md D-33..D-39; MC04 Q-1, Q-2; settings OD-A2, OD-A5, OD-A6 (b03/design/registry.json).
--
-- What S4 builds:
--   * T/280 ops.paper_form_version (R02 columns; one revision per (scope, form_key); revision n+1 starts later than revision n) plus
--     synthetic_marker_id NOT NULL (D-34): C/84 requires field_schema.print_template_version_id and no print template registry is admitted
--     (C049 AWAIT_DECISION, "before B03 capture"; AP07), so a form version exists only under this database's LIVE synthetic isolation marker,
--     written by the private api._publish_synthetic_form_version (the S3a D-28 precedent); RLS hides it under a dead marker.
--   * C/84 PublishFormVersion (api.publish_form_version): the request is validated in full, then HELD 55000 before authority:
--     FORM_SELECTED_BRANCH_HELD for selected_form_key (E-2, OD-A5 NONE), otherwise FORM_PRINT_MAPPING_HELD (C049). K-1 HELD, no K-5.
--   * C/81 CaptureOccurrence (api.capture_occurrence), parent 0.4: an occurrence from a typed form (the form must list CaptureOccurrence in
--     allowed_action_keys; actual_facts.form_schema_version_id and form_hash must agree with the form), receipt CAPTURED with no effect
--     (effect_refs [], committed_at NULL) holding the facts. Origin = (form version, origin_id): same facts return the original, other facts
--     23505. Another origin with the same identity_keys values: a T/274 case OPEN, result state CONFLICT (D-36). HELD before authority:
--     non-empty evidence_ids (E-1, Q-1), a REFERENCE value (no reference registry dispatch) and a value of a sensitive field of the named
--     form (no privacy / retention rule) (D-37). No posting, no period effect (OD-A2 REFUSE holds trivially).
--   * T/274 ops.dedup_case (R02 columns; UNIQUE (tenant, first, second), first < second) plus opened_receipt_id / resolution_receipt_id and
--     reason: one row per pair whose ONLY change is OPEN (v1, UNRESOLVED) -> RESOLVED (v2), compare-and-swap by the definer (the 054
--     enrolled_device lifecycle precedent); no delete, no truncate.
--   * C/83 ResolveDuplicate (api.resolve_duplicate): SAME_OCCURRENCE resolves when the typed identity facts of both captures agree;
--     DISTINCT_OCCURRENCE with no evidence is HELD (MC04 19:53: [] never manufactures a resolution); UNRESOLVED does not (23514); non-empty
--     evidence_ids HELD (re-entry S4). Effects none (correction is separate).
--   * T/279 ops.offline_envelope, T/278 ops.offline_dependency (R02 columns) with NO producer; C/82 ReplayEnvelope is NOT routed (D-35):
--     OD-A6 safe default OFF, the AP02 live-scope / stale-replay proof HELD (C033), and the B02 pin b03_replay_envelope = 0.
--   * Registry: K-1 PublishFormVersion HELD, CaptureOccurrence and ResolveDuplicate SUPPORTED (063); K-5 MANDATORY x2.
-- Lead integration (lessons of 058-062, tests O-09..O-12):
--   * ops.offline_envelope and ops.offline_dependency carry CHECK (false) (<table>_unadmitted): no row, also with triggers bypassed. Every
--     foreign key is led by an index. Per-table producer guard messages carry a KEY and a re-entry.
--   * The trigger functions have no EXECUTE grant; the invoker validators (ops._s4_*, ops._form_*, ops._fact_value_valid) are executable by
--     c10_definer only; the private publisher by nobody but its owner (c10_definer); the three api writers by c10_app_writer only.
--   * The writers refuse a non-READ COMMITTED caller (C1E03) first, then bind the subject; a tenant that is not ACTIVE is refused 55000
--     before authority (and by the private publisher); effective_from and occurred_at are strict ISO-8601 with an explicit offset (hashed
--     as the instant, api._instant).
-- Review 063 round 1 (test O-13):
--   * identity_keys name required fields only, so every capture carries its whole identity; identity and origin facts are hashed in a
--     normal form (DECIMAL without trailing zeros, DATETIME as the instant); DATETIME has at most 6 fractional digits.
--   * The sensitive hold reads the named form before authority, as D-37 requires, but only for a caller who is a current member of the
--     tenant (iam._tenant_actor, the lookup authority uses): a member without the grant who knows a form id learns that one of its
--     fields is sensitive (disclosed); a non-member meets authority (42501) for a known and an unknown form alike (review 063 round 2).
--     DISTINCT_OCCURRENCE is HELD before the case is read.
--   * A capture on a revision is refused (23514 form_superseded) once a later revision of the same (scope, form_key) is in force at
--     occurred_at. Duplicates are matched within one form version (D-36).
--   * The origin path answers a capture by its origin (the same actor, the same normalised facts) and returns the original receipt; it
--     records no receipt for the new idempotency key, so that key stays unbound (disclosed: the origin, not the key, is the identity of
--     a paper capture). Another actor's origin is refused 23505.
-- Replaces no function created before 063 (K-3 slice S4).

DO $$ BEGIN
    IF to_regclass('iam.enrolled_device') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL OR to_regclass('foundation.synthetic_isolation_marker') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('sas.resource_admission(text)') IS NULL
       OR to_regprocedure('api._payload_hash(jsonb)') IS NULL OR to_regprocedure('api._instant(timestamptz)') IS NULL
       OR to_regprocedure('sas.live_synthetic_marker()') IS NULL OR to_regprocedure('mdm._tenant_root(uuid)') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL OR to_regprocedure('api._aud_context(uuid)') IS NULL
       OR to_regprocedure('aud.rls_tenant()') IS NULL OR to_regprocedure('iam.reject_identity_retarget()') IS NULL THEN
        RAISE EXCEPTION '063 requires 009, 011, 036, 038, 039, 044, 046, 049, 051, 054 and 062' USING ERRCODE='55000'; END IF;
    IF to_regclass('ops.paper_form_version') IS NOT NULL THEN RAISE EXCEPTION '063 expects no ops.paper_form_version before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. T/280 ops.paper_form_version (synthetic marker until C049; D-34)
CREATE TABLE ops.paper_form_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    scope_id uuid NOT NULL,
    form_key text NOT NULL CHECK (form_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    revision bigint NOT NULL CHECK (revision >= 1),
    field_schema jsonb NOT NULL CHECK (jsonb_typeof(field_schema) = 'object'),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    state text NOT NULL CHECK (state = 'PUBLISHED'),
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, scope_id, form_key, revision),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX paper_form_version_marker ON ops.paper_form_version(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. T/274 ops.dedup_case (one row per ordered pair; OPEN -> RESOLVED)
CREATE TABLE ops.dedup_case (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version IN (1, 2)),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    first_occurrence_id uuid NOT NULL,
    second_occurrence_id uuid NOT NULL,
    decision text NOT NULL CHECK (decision IN ('UNRESOLVED','SAME_OCCURRENCE','DISTINCT_OCCURRENCE')),
    evidence_ref uuid,
    state text NOT NULL CHECK (state IN ('OPEN','RESOLVED')),
    reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 4000),
    opened_receipt_id uuid NOT NULL,
    resolution_receipt_id uuid,
    CHECK (first_occurrence_id < second_occurrence_id),
    CHECK ((state = 'OPEN') = (decision = 'UNRESOLVED')),
    CHECK ((state = 'OPEN') = (version = 1)),
    CHECK ((state = 'OPEN') = (resolution_receipt_id IS NULL)),
    CHECK ((state = 'OPEN') = (reason IS NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, first_occurrence_id, second_occurrence_id),
    FOREIGN KEY (tenant_id, first_occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, second_occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, opened_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, resolution_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX dedup_case_second ON ops.dedup_case(tenant_id, second_occurrence_id);
CREATE INDEX dedup_case_evidence ON ops.dedup_case(tenant_id, evidence_ref) WHERE evidence_ref IS NOT NULL;
CREATE INDEX dedup_case_opened_receipt ON ops.dedup_case(tenant_id, opened_receipt_id);
CREATE INDEX dedup_case_resolution_receipt ON ops.dedup_case(tenant_id, resolution_receipt_id) WHERE resolution_receipt_id IS NOT NULL;

-- ---------------------------------------------------------------- 3. T/279 ops.offline_envelope, T/278 ops.offline_dependency (no producer)
CREATE TABLE ops.offline_envelope (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    device_ref uuid NOT NULL,
    origin_id text NOT NULL CHECK (origin_id COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, device_ref, origin_id),
    FOREIGN KEY (tenant_id, device_ref) REFERENCES iam.enrolled_device(tenant_id, id) ON DELETE RESTRICT,
    -- OFFLINE_ACTIONS_OFF, physical (lessons 060-062): no row while OD-A6 is OFF
    CONSTRAINT offline_envelope_unadmitted CHECK (false)
);
CREATE INDEX offline_envelope_actor ON ops.offline_envelope(actor_id);
CREATE TABLE ops.offline_dependency (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    envelope_id uuid NOT NULL,
    predecessor_receipt_id uuid,
    predecessor_origin_key text NOT NULL CHECK (predecessor_origin_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    dependency_namespace text NOT NULL CHECK (dependency_namespace COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    dependency_state text NOT NULL CHECK (dependency_state IN ('WAITING','RESOLVED','REJECTED')),
    CHECK ((dependency_state = 'RESOLVED') = (predecessor_receipt_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, envelope_id, dependency_namespace, predecessor_origin_key),
    FOREIGN KEY (tenant_id, envelope_id) REFERENCES ops.offline_envelope(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, predecessor_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT offline_dependency_unadmitted CHECK (false)
);
CREATE INDEX offline_dependency_receipt ON ops.offline_dependency(tenant_id, predecessor_receipt_id) WHERE predecessor_receipt_id IS NOT NULL;

-- ---------------------------------------------------------------- 4. producer guards, history, RLS, privileges
CREATE FUNCTION ops.guard_b03_s4_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME IN ('offline_envelope','offline_dependency') THEN
        RAISE EXCEPTION 'HELD: OFFLINE_ACTIONS_OFF: ops.% has no producer in B03 (setting OD-A6 b03.offline.actions_and_paper_books safe default OFF; the AP02 / C033 live-scope and stale-replay proof is HELD); re-entry: OD-A6 set to ENABLED_PER_DEVICE_ROLE_ACTION, the AP02 proof closed, an admitted target owner and the B02 replay pin handover',
            TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' AND TG_TABLE_NAME = 'paper_form_version' THEN
        RAISE EXCEPTION 'HELD: FORM_PRODUCER_ONLY: ops.paper_form_version is produced only by the private synthetic form publisher api._publish_synthetic_form_version (PublishFormVersion K-1 HELD, C049); re-entry C049 closed: a CP0023 form-contract reuse proof or a narrow AP07 delta'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' AND TG_TABLE_NAME = 'dedup_case' THEN
        RAISE EXCEPTION 'HELD: DEDUP_PRODUCER_ONLY: ops.dedup_case is opened only by api.capture_occurrence (C/81) and resolved only by api.resolve_duplicate (C/83); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: B03_S4_PRODUCER_ONLY: ops.% has no producer outside its B03 S4 writer; re-entry an admitted producer with its own K-1 row', TG_TABLE_NAME
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
-- T/274: the only change is OPEN v1 -> RESOLVED v2 by the definer, identity unchanged
CREATE FUNCTION ops.guard_b03_dedup_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' OR OLD.state <> 'OPEN' OR NEW.state <> 'RESOLVED' OR NEW.version <> OLD.version + 1
       OR NEW.decision NOT IN ('SAME_OCCURRENCE','DISTINCT_OCCURRENCE') OR NEW.resolution_receipt_id IS NULL OR NEW.updated_at < OLD.updated_at
       OR (NEW.id, NEW.tenant_id, NEW.created_at, NEW.first_occurrence_id, NEW.second_occurrence_id, NEW.evidence_ref, NEW.opened_receipt_id)
          IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.created_at, OLD.first_occurrence_id, OLD.second_occurrence_id, OLD.evidence_ref, OLD.opened_receipt_id) THEN
        RAISE EXCEPTION 'dedup_case transition refused' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['ops.paper_form_version','ops.dedup_case','ops.offline_envelope','ops.offline_dependency'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b03_s4_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION ops.guard_b03_s4_insert()', t);
        IF t = 'ops.dedup_case' THEN
            EXECUTE format('CREATE TRIGGER guard_b03_dedup_transition BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION ops.guard_b03_dedup_transition()', t);
            EXECUTE format('CREATE TRIGGER preserve_b03_s4_history BEFORE DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        ELSE
            EXECUTE format('CREATE TRIGGER preserve_b03_s4_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        END IF;
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
    END LOOP;
END $$;
CREATE POLICY c10_definer_select ON ops.paper_form_version FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON ops.paper_form_version FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
GRANT INSERT ON ops.paper_form_version TO c10_definer;
CREATE POLICY c10_definer_select ON ops.dedup_case FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON ops.dedup_case FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_update ON ops.dedup_case FOR UPDATE TO c10_definer USING (tenant_id = aud.rls_tenant()) WITH CHECK (tenant_id = aud.rls_tenant());
GRANT INSERT ON ops.dedup_case TO c10_definer;
GRANT UPDATE (version, updated_at, decision, state, reason, resolution_receipt_id) ON ops.dedup_case TO c10_definer;
CREATE POLICY c10_definer_select ON ops.offline_envelope FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_select ON ops.offline_dependency FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());

-- ---------------------------------------------------------------- 5. typed form and fact validators (C/84 field_schema, C/81 actual_facts)
CREATE FUNCTION ops._s4_key(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_typeof(p) = 'string' AND (p #>> '{}') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
$$;
CREATE FUNCTION ops._s4_uuid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_typeof(p) = 'string' AND (p #>> '{}') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;
-- a key array: minItems / maxItems, every item a key
CREATE FUNCTION ops._s4_keys(p jsonb, p_min int, p_max int) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_typeof(p) = 'array' AND jsonb_array_length(p) BETWEEN p_min AND p_max
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p) e WHERE NOT ops._s4_key(e))
$$;
-- C/84 field_schema: exactly the design's object; field keys unique; identity_keys name declared fields
CREATE FUNCTION ops._form_schema_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(jsonb_typeof(p) = 'object'
       AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k) = ARRAY['allowed_action_keys','fields','identity_keys','print_template_version_id','schema_version']
       AND ops._s4_key(p->'schema_version') AND ops._s4_uuid(p->'print_template_version_id')
       AND ops._s4_keys(p->'allowed_action_keys', 1, 100) AND ops._s4_keys(p->'identity_keys', 1, 30)
       AND jsonb_typeof(p->'fields') = 'array' AND jsonb_array_length(p->'fields') BETWEEN 1 AND 200
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p->'fields') f
            WHERE jsonb_typeof(f) <> 'object'
               OR EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE k NOT IN ('key','kind','label_key','required','sensitive','reference_kind','allowed_values','precision','unit_key'))
               OR NOT (f ?& ARRAY['key','kind','label_key','required','sensitive'])
               OR NOT ops._s4_key(f->'key') OR NOT ops._s4_key(f->'label_key')
               OR jsonb_typeof(f->'kind') <> 'string' OR f->>'kind' NOT IN ('TEXT','KEY','ID','DECIMAL','INTEGER','BOOLEAN','DATE','DATETIME','ENUM','REFERENCE')
               OR jsonb_typeof(f->'required') <> 'boolean' OR jsonb_typeof(f->'sensitive') <> 'boolean'
               OR (f ? 'reference_kind' AND NOT ops._s4_key(f->'reference_kind'))
               OR (f ? 'unit_key' AND NOT ops._s4_key(f->'unit_key'))
               OR (f ? 'precision' AND NOT (jsonb_typeof(f->'precision') = 'number' AND (f->>'precision') ~ '^[0-9]{1,9}$'))
               OR (f ? 'allowed_values' AND NOT (jsonb_typeof(f->'allowed_values') = 'array' AND jsonb_array_length(f->'allowed_values') <= 1000
                    AND NOT EXISTS (SELECT FROM jsonb_array_elements(f->'allowed_values') v WHERE jsonb_typeof(v) <> 'string' OR char_length(v #>> '{}') NOT BETWEEN 1 AND 4000)
                    AND (SELECT count(DISTINCT v) FROM jsonb_array_elements(f->'allowed_values') v) = jsonb_array_length(f->'allowed_values'))))
       AND (SELECT count(DISTINCT f->>'key') FROM jsonb_array_elements(p->'fields') f) = jsonb_array_length(p->'fields')
       AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(p->'identity_keys') i
            WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(p->'fields') f WHERE f->>'key' = i AND f->'required' = 'true'::jsonb)), false)
$$;
-- C/84 request (without the selected branch): exactly form_id, schema_version, field_schema, scope_id, effective_from
CREATE FUNCTION ops._form_request_valid(q jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE ef timestamptz;
BEGIN
    IF NOT coalesce(jsonb_typeof(q) = 'object'
       AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['effective_from','field_schema','form_id','schema_version','scope_id']
       AND ops._s4_uuid(q->'form_id') AND ops._s4_key(q->'schema_version') AND ops._s4_uuid(q->'scope_id')
       AND ops._form_schema_valid(q->'field_schema') AND jsonb_typeof(q->'effective_from') = 'string'
       AND (q->>'effective_from') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$', false) THEN RETURN false; END IF;
    BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN false; END;
    RETURN isfinite(ef);
END $$;
-- one C/81 value entry: exactly {key, kind, value} with the kind's value type
CREATE FUNCTION ops._fact_value_valid(v jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE x jsonb := v->'value'; d date; t timestamptz;
BEGIN
    IF NOT coalesce(jsonb_typeof(v) = 'object' AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v) k) = ARRAY['key','kind','value']
       AND ops._s4_key(v->'key') AND jsonb_typeof(v->'kind') = 'string', false) THEN RETURN false; END IF;
    CASE v->>'kind'
        WHEN 'TEXT' THEN RETURN jsonb_typeof(x) = 'string' AND char_length(x #>> '{}') BETWEEN 1 AND 4000;
        WHEN 'KEY' THEN RETURN ops._s4_key(x);
        WHEN 'ENUM' THEN RETURN ops._s4_key(x);
        WHEN 'ID' THEN RETURN ops._s4_uuid(x);
        WHEN 'REFERENCE' THEN RETURN ops._s4_uuid(x);
        WHEN 'DECIMAL' THEN RETURN jsonb_typeof(x) = 'string' AND char_length(x #>> '{}') <= 40 AND (x #>> '{}') COLLATE "C" ~ '^-?(0|[1-9][0-9]*)([.][0-9]{1,12})?$';
        WHEN 'INTEGER' THEN RETURN jsonb_typeof(x) = 'number' AND (x #>> '{}') ~ '^-?[0-9]{1,18}$';
        WHEN 'BOOLEAN' THEN RETURN jsonb_typeof(x) = 'boolean';
        WHEN 'DATE' THEN
            IF jsonb_typeof(x) <> 'string' OR (x #>> '{}') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
            BEGIN d := (x #>> '{}')::date; EXCEPTION WHEN OTHERS THEN RETURN false; END;
            RETURN to_char(d, 'YYYY-MM-DD') = x #>> '{}';
        WHEN 'DATETIME' THEN
            IF jsonb_typeof(x) <> 'string' OR (x #>> '{}') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RETURN false; END IF;
            BEGIN t := (x #>> '{}')::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN false; END;
            RETURN isfinite(t);
        ELSE RETURN false;
    END CASE;
END $$;
-- C/81 actual_facts against the registered typed form: keys unique and declared, kinds equal, required present, ENUM in allowed_values,
-- DECIMAL scale within precision
CREATE FUNCTION ops._form_facts_valid(p_schema jsonb, p_values jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce((SELECT count(DISTINCT v->>'key') FROM jsonb_array_elements(p_values) v) = jsonb_array_length(p_values)
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_values) v
            WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(p_schema->'fields') f
                WHERE f->>'key' = v->>'key' AND f->>'kind' = v->>'kind'
                  AND (f->>'kind' <> 'ENUM' OR NOT f ? 'allowed_values' OR (f->'allowed_values') ? (v->>'value'))
                  AND (f->>'kind' <> 'DECIMAL' OR NOT f ? 'precision'
                       OR coalesce(char_length(substring(v->>'value' FROM '[.]([0-9]+)$')), 0) <= (f->>'precision')::int)))
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_schema->'fields') f
            WHERE (f->>'required')::boolean AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_values) v WHERE v->>'key' = f->>'key')), false)
$$;

-- ---------------------------------------------------------------- 6. the private synthetic form publisher (D-34; no app, no public execute)
CREATE FUNCTION api._publish_synthetic_form_version(p_tenant uuid, p_request jsonb)
RETURNS TABLE (form_version_id uuid, revision bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; mk uuid; ef timestamptz; sc uuid; fk text; at timestamptz;
        last ops.paper_form_version; rev bigint; fid uuid := gen_random_uuid();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR NOT ops._form_request_valid(q) THEN RAISE EXCEPTION 'form_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: FORM_PRINT_MAPPING_HELD: a paper form version outside a live synthetic isolation context (field_schema.print_template_version_id is required and no print template registry is admitted); re-entry C049 closed: a CP0023 form-contract reuse proof or a narrow AP07 delta'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant) THEN RAISE EXCEPTION 'form_tenant_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ef := (q->>'effective_from')::timestamptz; sc := (q->>'scope_id')::uuid; fk := q->>'form_id';
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = sc) THEN RAISE EXCEPTION 'form_scope_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF ef < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.paper_form_version:'||p_tenant::text||':'||sc::text||':'||fk, 0));
    SELECT * INTO last FROM ops.paper_form_version f WHERE f.tenant_id = p_tenant AND f.scope_id = sc AND f.form_key = fk ORDER BY f.revision DESC LIMIT 1;
    IF FOUND AND ef <= last.effective_from THEN RAISE EXCEPTION 'form_effective_from_not_later' USING ERRCODE='23514'; END IF;
    rev := coalesce(last.revision, 0) + 1;
    INSERT INTO ops.paper_form_version (id,tenant_id,version,created_at,updated_at,scope_id,form_key,revision,field_schema,effective_from,state,synthetic_marker_id)
      VALUES (fid,p_tenant,1,at,at,sc,fk,rev,q->'field_schema',ef,'PUBLISHED',mk);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT fid, rev;
END $$;

-- ---------------------------------------------------------------- 7. C/84 PublishFormVersion parent 0.4 (K-1 HELD: C049)
CREATE FUNCTION api.publish_form_version(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (form_version_id uuid, state text, receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE q jsonb := p_request;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR jsonb_typeof(q) <> 'object'
       OR NOT ops._form_request_valid(q - 'selected_form_key')
       OR (q ? 'selected_form_key' AND jsonb_typeof(q->'selected_form_key') NOT IN ('string','null')) THEN
        RAISE EXCEPTION 'form_request_invalid' USING ERRCODE='23514'; END IF;
    IF q ? 'selected_form_key' AND jsonb_typeof(q->'selected_form_key') <> 'null' THEN
        RAISE EXCEPTION 'HELD: FORM_SELECTED_BRANCH_HELD: PublishFormVersion selected_form_key (selected 0.1-cp0024-r2 scan / measurement form, DENY_NO_BUILD; setting OD-A5 b03.weighed_goods.scheme safe default NONE); re-entry MC04 19:53 Q-2 (TRADE families only after admission; E-2 does not open S4 print mapping) and OD-A5 set to QUALIFIED_SCHEME'
            USING ERRCODE='55000'; END IF;
    RAISE EXCEPTION 'HELD: FORM_PRINT_MAPPING_HELD: PublishFormVersion requires field_schema.print_template_version_id and no print template registry is admitted (C049 AWAIT_DECISION, AP07 form / print reuse); re-entry C049 closed: a CP0023 form-contract reuse proof or a narrow AP07 delta'
        USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 8. C/81 CaptureOccurrence parent 0.4
-- Result: occurrence_id, receipt_id; state CAPTURED | CONFLICT; dedup_case_id on CONFLICT. The receipt scope is the form's scope.
CREATE FUNCTION api.capture_occurrence(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (occurrence_id uuid, receipt_id uuid, state text, dedup_case_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; af jsonb; ok boolean; oa timestamptz; h char(64); fp char(64); idh char(64); w record; prior ops.command_receipt;
        f ops.paper_form_version; sc uuid; ns text; at timestamptz; s bigint; same ops.occurrence; firstocc uuid; st text := 'CAPTURED'; dc uuid;
        vals jsonb; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    -- 1. structural (C/81 request schema)
    af := q->'actual_facts';
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['actual_facts','evidence_ids','form_version_id','occurred_at','origin_id']
          AND ops._s4_uuid(q->'form_version_id') AND ops._s4_key(q->'origin_id') AND jsonb_typeof(q->'occurred_at') = 'string'
          AND (q->>'occurred_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') <= 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') e WHERE NOT ops._s4_uuid(e))
          AND (SELECT count(DISTINCT e) FROM jsonb_array_elements(q->'evidence_ids') e) = jsonb_array_length(q->'evidence_ids')
          AND jsonb_typeof(af) = 'object' AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(af) k) = ARRAY['form_hash','form_schema_version_id','values']
          AND ops._s4_uuid(af->'form_schema_version_id') AND jsonb_typeof(af->'form_hash') = 'string' AND (af->>'form_hash') COLLATE "C" ~ '^[0-9a-f]{64}$'
          AND jsonb_typeof(af->'values') = 'array' AND jsonb_array_length(af->'values') BETWEEN 1 AND 200
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(af->'values') v WHERE NOT ops._fact_value_valid(v));
    IF coalesce(ok, false) THEN BEGIN oa := (q->>'occurred_at')::timestamptz; ok := isfinite(oa); EXCEPTION WHEN OTHERS THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'capture_request_invalid' USING ERRCODE='23514'; END IF;
    -- 2. hold, before authority and admission
    IF jsonb_array_length(q->'evidence_ids') > 0 THEN
        RAISE EXCEPTION 'HELD: CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED: CaptureOccurrence evidence_ids (no admitted capture evidence pair; physical evidence stays with the client); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer; a non-empty array is refused, never discarded'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(af->'values') v WHERE v->>'kind' = 'REFERENCE') THEN
        RAISE EXCEPTION 'HELD: CAPTURE_REFERENCE_NOT_ADMITTED: CaptureOccurrence REFERENCE value (no reference-kind registry dispatch admitted in B03); re-entry: a reviewed reference-kind resolution per reference_kind'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','CaptureOccurrence','tenant_id',p_tenant,'request',q - 'occurred_at','occurred_at',api._instant(oa)));
    -- 3. the form fixes the scope; an unknown form meets authority at the tenant root first (no existence oracle)
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT * INTO f FROM ops.paper_form_version x WHERE x.tenant_id = p_tenant AND x.id = (q->>'form_version_id')::uuid;
    PERFORM set_config('c10.aud_tenant', '', true);
    -- D-37 before authority, for members of the tenant only: a non-member meets authority (42501) whether the form exists or not
    IF f.id IS NOT NULL AND EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) m WHERE m.principal_id IS NOT NULL)
       AND EXISTS (SELECT FROM jsonb_array_elements(af->'values') v JOIN jsonb_array_elements(f.field_schema->'fields') x ON x->>'key' = v->>'key'
               WHERE (x->>'sensitive')::boolean) THEN
        RAISE EXCEPTION 'HELD: CAPTURE_SENSITIVE_FACT_HELD: CaptureOccurrence value of a sensitive field (no reviewed privacy / retention rule for captured facts); re-entry: an Owner-approved privacy and retention rule (OD-A8 candidate)'
            USING ERRCODE='55000'; END IF;
    sc := coalesce(f.scope_id, mdm._tenant_root(p_tenant));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CaptureOccurrence');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('CaptureOccurrence');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.capture.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key) = (p_tenant,'CaptureOccurrence',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.occurrence_id, prior.id, prior.result_projection->>'state', (prior.result_projection->>'dedup_case_id')::uuid,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='ops.occurrence' AND a.subject_id=prior.occurrence_id AND a.action_key='CaptureOccurrence'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. the form, time, agreement, typed facts
    IF f.id IS NULL THEN RAISE EXCEPTION 'form_version_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF oa > at + interval '5 seconds' THEN RAISE EXCEPTION 'occurred_at_in_future' USING ERRCODE='23514'; END IF;
    IF oa < f.effective_from THEN RAISE EXCEPTION 'form_not_in_force' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM ops.paper_form_version x WHERE x.tenant_id = p_tenant AND x.scope_id = f.scope_id AND x.form_key = f.form_key
               AND x.revision > f.revision AND x.effective_from <= oa) THEN RAISE EXCEPTION 'form_superseded' USING ERRCODE='23514'; END IF;
    IF (af->>'form_schema_version_id')::uuid <> f.id OR af->>'form_hash' <> api._payload_hash(f.field_schema) THEN
        RAISE EXCEPTION 'capture_form_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT (f.field_schema->'allowed_action_keys') ? 'CaptureOccurrence' THEN RAISE EXCEPTION 'form_action_not_allowed' USING ERRCODE='23514'; END IF;
    IF NOT ops._form_facts_valid(f.field_schema, af->'values') THEN RAISE EXCEPTION 'capture_facts_invalid' USING ERRCODE='23514'; END IF;
    -- 6. origin and duplicate, serialized per form version
    ns := 'b03.capture:'||f.id::text;
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', v->>'key', 'kind', v->>'kind', 'value', CASE v->>'kind'
               WHEN 'DECIMAL' THEN to_jsonb(trim_scale((v->>'value')::numeric)::text)
               WHEN 'DATETIME' THEN to_jsonb(api._instant((v->>'value')::timestamptz))
               ELSE v->'value' END) ORDER BY v->>'key'), '[]'::jsonb) INTO vals FROM jsonb_array_elements(af->'values') v;
    fp := api._payload_hash(jsonb_build_object('form_version_id', f.id, 'occurred_at', api._instant(oa), 'values', vals));
    idh := api._payload_hash(jsonb_build_object('form_version_id', f.id, 'identity',
        (SELECT coalesce(jsonb_agg(v ORDER BY v->>'key'), '[]'::jsonb) FROM jsonb_array_elements(vals) v WHERE (f.field_schema->'identity_keys') ? (v->>'key'))));
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.capture:'||p_tenant::text||':'||f.id::text, 0));
    SELECT * INTO same FROM ops.occurrence o WHERE o.tenant_id = p_tenant AND o.origin_namespace = ns AND o.origin_id = q->>'origin_id';
    IF FOUND THEN
        IF same.actor_id <> w.actor_id THEN RAISE EXCEPTION 'occurrence_origin_captured_by_another_actor' USING ERRCODE='23505'; END IF;
        IF same.payload_hash <> fp THEN RAISE EXCEPTION 'occurrence_origin_conflict' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.occurrence_id, c.id, c.result_projection->>'state', (c.result_projection->>'dedup_case_id')::uuid,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='ops.occurrence' AND a.subject_id=c.occurrence_id AND a.action_key='CaptureOccurrence'), true
          FROM ops.command_receipt c WHERE c.tenant_id = p_tenant AND c.occurrence_id = same.id AND c.action_key = 'CaptureOccurrence';
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT c.occurrence_id INTO firstocc FROM ops.command_receipt c
      WHERE c.tenant_id = p_tenant AND c.action_key = 'CaptureOccurrence' AND c.result_projection->>'form_version_id' = f.id::text
        AND c.result_projection->>'identity_hash' = idh ORDER BY c.created_at, c.id LIMIT 1;
    IF firstocc IS NOT NULL THEN st := 'CONFLICT'; dc := gen_random_uuid(); END IF;
    res := jsonb_build_object('occurrence_id', occ, 'receipt_id', rcp, 'state', st, 'dedup_case_id', dc, 'form_version_id', f.id,
        'origin_id', q->>'origin_id', 'occurred_at', api._instant(oa), 'actual_facts', af, 'identity_hash', idh);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,ns,q->>'origin_id',fp,w.actor_id,oa,at,'CAPTURED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CaptureOccurrence',p_idempotency_key,h,'CAPTURED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    IF dc IS NOT NULL THEN
        INSERT INTO ops.dedup_case (id,tenant_id,version,created_at,updated_at,first_occurrence_id,second_occurrence_id,decision,evidence_ref,state,reason,opened_receipt_id,resolution_receipt_id)
          VALUES (dc,p_tenant,1,at,at,least(firstocc,occ),greatest(firstocc,occ),'UNRESOLVED',NULL,'OPEN',NULL,rcp,NULL);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'CaptureOccurrence', 'ops.occurrence', occ, h);
    RETURN QUERY SELECT occ, rcp, st, dc, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. C/83 ResolveDuplicate 0.4
-- Result: dedup_case_id, occurrence_ids; state RESOLVED. Compare-and-swap OPEN v1 -> RESOLVED v2 under a per-case lock.
CREATE FUNCTION api.resolve_duplicate(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (dedup_case_id uuid, occurrence_ids uuid[], state text, decision text, version bigint, receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; k ops.dedup_case; sc uuid; at timestamptz; s bigint; n int;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(q) x) = ARRAY['decision','dedup_case_id','evidence_ids','reason']
          AND ops._s4_uuid(q->'dedup_case_id')
          AND jsonb_typeof(q->'decision') = 'string' AND q->>'decision' IN ('SAME_OCCURRENCE','DISTINCT_OCCURRENCE','UNRESOLVED')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') <= 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') e WHERE NOT ops._s4_uuid(e))
          AND (SELECT count(DISTINCT e) FROM jsonb_array_elements(q->'evidence_ids') e) = jsonb_array_length(q->'evidence_ids');
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'dedup_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 0 THEN
        RAISE EXCEPTION 'HELD: DEDUP_EVIDENCE_PAIR_NOT_ADMITTED: ResolveDuplicate evidence_ids (evidence-backed decision; no admitted evidence pair); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer; a non-empty array is refused, never discarded'
            USING ERRCODE='55000'; END IF;
    IF q->>'decision' = 'UNRESOLVED' THEN RAISE EXCEPTION 'dedup_decision_not_resolving' USING ERRCODE='23514'; END IF;
    IF q->>'decision' = 'DISTINCT_OCCURRENCE' THEN
        RAISE EXCEPTION 'HELD: DEDUP_DECISION_NOT_PROVEN: ResolveDuplicate % with no evidence (the typed identity facts prove only SAME_OCCURRENCE); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer',
            q->>'decision' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ResolveDuplicate','tenant_id',p_tenant,'request',q));
    -- the case fixes the scope (its opening receipt's scope); an unknown case meets authority at the tenant root first
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT * INTO k FROM ops.dedup_case x WHERE x.tenant_id = p_tenant AND x.id = (q->>'dedup_case_id')::uuid;
    SELECT c.scope_id INTO sc FROM ops.command_receipt c WHERE c.tenant_id = p_tenant AND c.id = k.opened_receipt_id;
    PERFORM set_config('c10.aud_tenant', '', true);
    sc := coalesce(sc, mdm._tenant_root(p_tenant));
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ResolveDuplicate');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ResolveDuplicate');
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.dedup_case.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key) = (p_tenant,'ResolveDuplicate',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'dedup_case_id')::uuid,
            ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(prior.result_projection->'occurrence_ids') x), prior.result_projection->>'state',
            prior.result_projection->>'decision', (prior.result_projection->>'version')::bigint, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='ops.dedup_case' AND a.subject_id=(prior.result_projection->>'dedup_case_id')::uuid AND a.action_key='ResolveDuplicate'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF k.id IS NULL THEN RAISE EXCEPTION 'dedup_case_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.dedup_case:'||p_tenant::text||':'||k.id::text, 0));
    IF NOT EXISTS (SELECT FROM ops.dedup_case x WHERE x.tenant_id = p_tenant AND x.id = k.id AND x.state = 'OPEN' AND x.version = 1) THEN
        RAISE EXCEPTION 'dedup_case_not_open' USING ERRCODE='23514'; END IF;
    -- MC04 19:53 Q-1 (C/83): an empty evidence_ids never manufactures a resolution. Only the original typed facts may prove it: the form's
    -- identity facts of both captures agree, which proves SAME_OCCURRENCE; nothing typed proves DISTINCT_OCCURRENCE, so it waits for evidence.
    IF (SELECT count(*) <> 2 OR count(DISTINCT c.result_projection->>'identity_hash') <> 1
            FROM ops.command_receipt c WHERE c.tenant_id = p_tenant AND c.action_key = 'CaptureOccurrence'
              AND c.occurrence_id IN (k.first_occurrence_id, k.second_occurrence_id)) THEN
        RAISE EXCEPTION 'HELD: DEDUP_DECISION_NOT_PROVEN: ResolveDuplicate % with no evidence (the typed identity facts prove only SAME_OCCURRENCE); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer',
            q->>'decision' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    res := jsonb_build_object('dedup_case_id', k.id, 'occurrence_ids', jsonb_build_array(k.first_occurrence_id, k.second_occurrence_id),
        'state', 'RESOLVED', 'decision', q->>'decision', 'version', 2);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.dedup_case',rcp::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ResolveDuplicate',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    UPDATE ops.dedup_case x SET version = 2, updated_at = at, decision = q->>'decision', state = 'RESOLVED', reason = q->>'reason', resolution_receipt_id = rcp
      WHERE x.tenant_id = p_tenant AND x.id = k.id AND x.state = 'OPEN' AND x.version = 1;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'dedup_case_not_open' USING ERRCODE='23514'; END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ResolveDuplicate', 'ops.dedup_case', k.id, h);
    RETURN QUERY SELECT k.id, ARRAY[k.first_occurrence_id, k.second_occurrence_id], 'RESOLVED'::text, q->>'decision', 2::bigint, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 10. registry (K-1, K-5); ReplayEnvelope has neither (D-35)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PublishFormVersion','NONMONETARY','publish_form_version','063','HELD',false),
    ('CaptureOccurrence','NONMONETARY','capture_occurrence','063','SUPPORTED',false),
    ('ResolveDuplicate','NONMONETARY','resolve_duplicate','063','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('CaptureOccurrence','MANDATORY','{capture_occurrence}','063','B03 S4: C/81 parent 0.4 capture (bundle 3.6 MANDATORY candidate: physical evidence preserved even when posting is denied)'),
    ('ResolveDuplicate','MANDATORY','{resolve_duplicate}','063','B03 S4: C/83 duplicate resolution (bundle 3.8 MANDATORY candidate)');

-- ---------------------------------------------------------------- 11. ownership and privileges
-- the trigger functions run through their triggers and need no EXECUTE grant (as 058-062); the invoker validators only for the definer;
-- the private publisher is definer-owned with no other grantee; the three api writers are executable by the app role only
REVOKE ALL ON FUNCTION ops.guard_b03_s4_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.guard_b03_dedup_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION ops._s4_key(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._s4_key(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION ops._s4_uuid(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._s4_uuid(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION ops._s4_keys(jsonb, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._s4_keys(jsonb, int, int) TO c10_definer;
REVOKE ALL ON FUNCTION ops._form_schema_valid(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._form_schema_valid(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION ops._form_request_valid(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._form_request_valid(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION ops._fact_value_valid(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._fact_value_valid(jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION ops._form_facts_valid(jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops._form_facts_valid(jsonb, jsonb) TO c10_definer;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_publish_synthetic_form_version','publish_form_version','capture_occurrence','resolve_duplicate') AND p.prosecdef LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF r.proname <> '_publish_synthetic_form_version' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
