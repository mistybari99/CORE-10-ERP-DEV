-- UI-05, migration 071 (number assigned by the Lead, CLAUDE-B02-LEAD-01, at integration from the ui/workspace handoff B03-B, d5bac75;
-- Owner message 2026-12-11 21:30 item 2). CORE 10 UI thread, slice B03-B. Read-only.
-- Read-only: the workspace's paper form versions and captures (063), its duplicate cases (063) and its opening import status (064), for the
-- "Paper forms and capture", "Duplicate review" and "Opening import" screens. Same rules as UI-01..UI-04: SECURITY DEFINER owned by
-- c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root, EXECUTE for c10_app_writer only, refusal 42501
-- 'authority held'. The audit tenant context (049 H2) is set for the read and restored on return, as the B03 writers do; form versions stay
-- visible only under the live synthetic marker (063 RLS), so a dead marker shows no form. Rows carry no payload hash of a request, no
-- idempotency key, no receipt body and no fact of a field the form marks sensitive (the 063 writer holds those, D-37; filtered all the same).
-- The form hash IS returned: it is the hash of the published field schema (not of anything a person entered), and the capture writer
-- checks it again, so the screen can send the version it showed.
-- Nothing is computed for the person beyond what the writer applies: "in force now" (the latest revision of the same scope and form whose
-- start is at or before now, the 063 form_superseded rule) and "may capture / may resolve" (the caller's own authority proof at the scope
-- the writer would use: the form's scope, the case's opening receipt scope). A proof inserts nothing (api._prove_scoped).
-- Plans: the capture and case lists are driven by at most 200 rows of their own table, each looking up its receipt, occurrence and form by
-- id (LATERAL ... LIMIT 1), so a fresh, never-analysed table cannot turn the RLS-checked form lookup into a cross product (found at 6 s on
-- 29 occurrences; 12 ms after).

-- One fact list for display: the declared, non-sensitive fields of the form, in the form's field order, value as text.
CREATE FUNCTION api._ui_form_facts(p_schema jsonb, p_values jsonb, p_only_identity boolean) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', f.value->>'key', 'kind', f.value->>'kind', 'label_key', f.value->>'label_key', 'value', v.value #>> '{}')
               ORDER BY f.ordinality), '[]'::jsonb)
      FROM jsonb_array_elements(coalesce(p_schema->'fields', '[]'::jsonb)) WITH ORDINALITY f
      JOIN jsonb_array_elements(coalesce(p_values, '[]'::jsonb)) x ON x->>'key' = f.value->>'key'
      CROSS JOIN LATERAL (SELECT x->'value' AS value) v
     WHERE coalesce((f.value->>'sensitive')::boolean, true) = false
       AND (NOT p_only_identity OR coalesce(p_schema->'identity_keys', '[]'::jsonb) ? (f.value->>'key'))
$$;
ALTER FUNCTION api._ui_form_facts(jsonb, jsonb, boolean) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_form_facts(jsonb, jsonb, boolean) FROM PUBLIC;

-- Gate: CaptureOccurrence at exactly this TENANT scope (the 063 writer's own action). Rows (kind):
--   FORM     id (form version), form key, revision, scope, form name (schema_version), start, in force now, capture possible for the
--            caller, the form hash, the typed fields (key, kind, label key, required, sensitive, allowed values, precision, unit key);
--   CAPTURE  id (occurrence), form version, form key and name, origin, when it happened, CAPTURED | CONFLICT, the duplicate case it
--            opened, its non-sensitive facts; newest 200.
CREATE FUNCTION api.ui_paper_forms(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, form_key text, revision integer, scope_id uuid, form_name text, effective_from timestamptz, in_force boolean,
               can_capture boolean, form_hash text, fields jsonb, form_version_id uuid, origin_id text, occurred_at timestamptz, capture_state text,
               dedup_case_id uuid, facts jsonb, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; scopes uuid[]; allowed uuid[] := '{}'; x uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'CaptureOccurrence');
    -- the scopes of the forms, then the caller's own proof at each (outside the audit context, as the writer proves)
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(array_agg(DISTINCT f.scope_id), '{}') INTO scopes FROM ops.paper_form_version f WHERE f.tenant_id=p_tenant;
    PERFORM set_config('c10.aud_tenant', '', true);
    FOREACH x IN ARRAY scopes LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, x, 'CaptureOccurrence'); allowed := allowed || x;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      SELECT 'FORM'::text, f.id, f.form_key, f.revision::integer, f.scope_id, f.field_schema->>'schema_version', f.effective_from, g.in_force,
             g.in_force AND (f.field_schema->'allowed_action_keys') ? 'CaptureOccurrence' AND f.scope_id = ANY(allowed),
             api._payload_hash(f.field_schema)::text,
             (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', e.value->'key', 'kind', e.value->'kind', 'label_key', e.value->'label_key',
                      'required', e.value->'required', 'sensitive', e.value->'sensitive', 'allowed_values', e.value->'allowed_values',
                      'precision', e.value->'precision', 'unit_key', e.value->'unit_key')) ORDER BY e.ordinality), '[]'::jsonb)
                FROM jsonb_array_elements(f.field_schema->'fields') WITH ORDINALITY e),
             NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, NULL::uuid, NULL::jsonb, f.created_at
        FROM ops.paper_form_version f
        CROSS JOIN LATERAL (SELECT f.effective_from <= at AND NOT EXISTS (SELECT FROM ops.paper_form_version y WHERE y.tenant_id=p_tenant
                 AND y.scope_id=f.scope_id AND y.form_key=f.form_key AND y.revision > f.revision AND y.effective_from <= at) AS in_force) g
       WHERE f.tenant_id=p_tenant;
    -- captures: the newest 200 receipts drive; each looks up its own occurrence and form (per-row index lookups, whatever the statistics)
    RETURN QUERY
      WITH fv AS MATERIALIZED (SELECT f.id, f.form_key, f.revision, f.field_schema FROM ops.paper_form_version f WHERE f.tenant_id=p_tenant),
           c AS MATERIALIZED (SELECT c.id, c.occurrence_id, c.scope_id, c.created_at, c.result_projection FROM ops.command_receipt c
                               WHERE c.tenant_id=p_tenant AND c.action_key='CaptureOccurrence' ORDER BY c.created_at DESC, c.id LIMIT 200)
      SELECT 'CAPTURE'::text, c.occurrence_id, f.form_key, f.revision::integer, c.scope_id, f.field_schema->>'schema_version', NULL::timestamptz, NULL::boolean,
             NULL::boolean, NULL::text, NULL::jsonb, f.id, o.origin_id, o.occurred_at,
             c.result_projection->>'state', (c.result_projection->>'dedup_case_id')::uuid,
             api._ui_form_facts(f.field_schema, c.result_projection->'actual_facts'->'values', false), c.created_at
        FROM c
        CROSS JOIN LATERAL (SELECT x.origin_id, x.occurred_at FROM ops.occurrence x WHERE x.tenant_id=p_tenant AND x.id=c.occurrence_id LIMIT 1) o
        JOIN fv f ON f.id::text = c.result_projection->>'form_version_id'
       ORDER BY c.created_at DESC, c.occurrence_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_paper_forms(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_paper_forms(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_paper_forms(text, uuid, uuid) TO c10_app_writer;

-- Gate: ResolveDuplicate or CaptureOccurrence at exactly this TENANT scope (a person who captures sees the cases their captures open).
-- One row per case (newest 200): state, decision, reason, both occurrences (origin, when it happened), the form, the identity facts the two
-- captures share (non-sensitive), and whether the caller may resolve it (OPEN, and ResolveDuplicate proven at the case's scope).
CREATE FUNCTION api.ui_duplicate_cases(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (id uuid, state text, decision text, reason text, form_version_id uuid, form_name text, first_occurrence_id uuid, first_origin text,
               first_at timestamptz, second_occurrence_id uuid, second_origin text, second_at timestamptz, identity jsonb, can_resolve boolean,
               created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; scopes uuid[]; allowed uuid[] := '{}'; x uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    FOREACH a IN ARRAY ARRAY['ResolveDuplicate','CaptureOccurrence'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(array_agg(DISTINCT r.scope_id), '{}') INTO scopes FROM ops.dedup_case k
      JOIN ops.command_receipt r ON r.tenant_id=p_tenant AND r.id=k.opened_receipt_id WHERE k.tenant_id=p_tenant AND k.state='OPEN';
    PERFORM set_config('c10.aud_tenant', '', true);
    FOREACH x IN ARRAY scopes LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, x, 'ResolveDuplicate'); allowed := allowed || x;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    -- the newest 200 cases drive (open first); each looks up its own receipts, occurrences and form (per-row index lookups)
    RETURN QUERY
      WITH fv AS MATERIALIZED (SELECT f.id, f.field_schema FROM ops.paper_form_version f WHERE f.tenant_id=p_tenant),
           k AS MATERIALIZED (SELECT * FROM ops.dedup_case x WHERE x.tenant_id=p_tenant ORDER BY (x.state = 'OPEN') DESC, x.created_at DESC, x.id LIMIT 200)
      SELECT k.id, k.state, k.decision, k.reason, f.id, f.field_schema->>'schema_version',
             k.first_occurrence_id, o1.origin_id, o1.occurred_at, k.second_occurrence_id, o2.origin_id, o2.occurred_at,
             api._ui_form_facts(f.field_schema, c1.result_projection->'actual_facts'->'values', true),
             k.state = 'OPEN' AND o.scope_id = ANY(allowed), k.created_at, k.updated_at
        FROM k
        CROSS JOIN LATERAL (SELECT r.scope_id, r.result_projection->>'form_version_id' AS fid FROM ops.command_receipt r
                             WHERE r.tenant_id=p_tenant AND r.id=k.opened_receipt_id LIMIT 1) o
        CROSS JOIN LATERAL (SELECT x.origin_id, x.occurred_at FROM ops.occurrence x WHERE x.tenant_id=p_tenant AND x.id=k.first_occurrence_id LIMIT 1) o1
        CROSS JOIN LATERAL (SELECT x.origin_id, x.occurred_at FROM ops.occurrence x WHERE x.tenant_id=p_tenant AND x.id=k.second_occurrence_id LIMIT 1) o2
        LEFT JOIN LATERAL (SELECT r.result_projection FROM ops.command_receipt r WHERE r.tenant_id=p_tenant AND r.action_key='CaptureOccurrence'
                            AND r.occurrence_id=k.first_occurrence_id LIMIT 1) c1 ON true
        LEFT JOIN fv f ON f.id::text = o.fid
       ORDER BY (k.state = 'OPEN') DESC, k.created_at DESC, k.id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_duplicate_cases(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_duplicate_cases(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_duplicate_cases(text, uuid, uuid) TO c10_app_writer;

-- Gate: the caller's current tenant-root membership at exactly this scope (as api.ui_workspace_status): every member may see whether an
-- opening import exists. Rows (kind): BATCH (as of, state, row count) and CROSSWALK (legacy namespace, subject kind, state). In B03 both
-- are always empty: staging is HELD (OPENING_EVIDENCE_PAIR_NOT_ADMITTED), approval is HELD (OPENING_POSTING_HELD), crosswalk HELD; the
-- screen says so instead of showing an invented batch. No source hash, artifact, row facts or legacy key is returned.
CREATE FUNCTION api.ui_opening_status(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, as_of timestamptz, state text, row_count integer, legacy_namespace text, subject_kind text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam._tenant_actor(p_subject, p_tenant) a WHERE a.root_id=p_scope AND a.principal_id IS NOT NULL) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'BATCH'::text, b.id, b.as_of, b.state, (SELECT count(*)::integer FROM mdm.import_row r WHERE r.tenant_id=p_tenant AND r.batch_id=b.id),
             NULL::text, NULL::text, b.created_at
        FROM mdm.opening_batch b WHERE b.tenant_id=p_tenant
      UNION ALL
      SELECT 'CROSSWALK'::text, x.id, NULL::timestamptz, x.state, NULL::integer, x.legacy_namespace, x.subject_kind, x.created_at
        FROM mdm.identity_crosswalk x WHERE x.tenant_id=p_tenant
       ORDER BY 8 DESC, 2
       LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_opening_status(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_opening_status(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_opening_status(text, uuid, uuid) TO c10_app_writer;
