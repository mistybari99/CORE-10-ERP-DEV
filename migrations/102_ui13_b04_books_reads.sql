-- UI-13 (PROVISIONAL, UNNUMBERED: the Lead assigns the number at integration). CORE 10 UI thread, UI-B04-S1 (fiscal periods and the chart of
-- accounts: the native S1 writers DefineFiscalPeriod and PublishChartOfAccounts of migration 067, b04/workspace af3476a, D-36).
-- PROVISIONAL like the writers it reads: applies only after the B04 chain (ui/tests/run_pg.py applies ui/migrations/b04 only when migration
-- 077 exists). On canonical these functions do not exist and the console answers HELD B04_NOT_ON_CANONICAL for every B04 op.
-- Same rules as UI-01..UI-12: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, exact tenant root, EXECUTE for
-- c10_app_writer only, refusal 42501 'authority held', the audit tenant context set for the read and restored on return. Writes nothing.
-- Nothing is decided here that a writer does not decide again: the "next revision" is the count the writer compares, shown so the person
-- asks for the right one; the writer checks it again under its lock.

-- Gate: DefineFiscalPeriod or PublishChartOfAccounts at exactly this TENANT scope. Rows (kind):
--   ENTITY    id, label (legal name), currency (base), revision (the next chart revision: plans already published for it)
--   PERIOD    id, entity_id, label (legal name · starts_on – ends_on), starts_on, ends_on, state, version, created_at
--   CHART     a registered chart of accounts (family account_definition_ref, schema b04.chart_of_accounts.r1): id, label (version key),
--             accounts (how many the document lists), valid_from / valid_to (its own effective window)
--   PLAN      a published account plan: id, entity_id, definition_id, label (chart version key), revision, effective_from, state, created_at
--   ACCOUNT   an account: id, entity_id, label (legal name · code), account_kind, currency, state
--   APPROVAL  a request (052 RequestAction) for one of the two actions: id, action_key, state, the approved payload (entity_id, starts_on,
--             ends_on, revision, definition_id, effective_from), review_id (its final APPROVE review once APPROVED), used (ADOPTED: one use
--             only), mine (the caller asked for it: only the requester may use it), created_at
CREATE FUNCTION api.ui_b04_books(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, entity_id uuid, definition_id uuid, label text, action_key text, state text, currency text, account_kind text,
               revision bigint, accounts integer, starts_on text, ends_on text, effective_from text, review_id uuid, used boolean, mine boolean,
               version bigint, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    FOREACH a IN ARRAY ARRAY['DefineFiscalPeriod','PublishChartOfAccounts'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'ENTITY'::text, l.id, l.id, NULL::uuid, l.legal_name, NULL::text, l.state, l.base_currency::text, NULL::text,
             (SELECT count(*) FROM fin.account_plan p WHERE p.tenant_id=p_tenant AND p.entity_id=l.id)::bigint, NULL::integer, NULL::text, NULL::text,
             NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, l.version, NULL::timestamptz, NULL::timestamptz, l.created_at
        FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.state='ACTIVE';
    RETURN QUERY
      SELECT 'PERIOD'::text, f.id, f.entity_id, NULL::uuid, l.legal_name || ' · ' || f.starts_on::text || ' – ' || f.ends_on::text, NULL::text, f.state, NULL::text, NULL::text,
             NULL::bigint, NULL::integer, f.starts_on::text, f.ends_on::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, f.version,
             NULL::timestamptz, NULL::timestamptz, f.created_at
        FROM fin.fiscal_period f JOIN org.legal_entity l ON (l.tenant_id, l.id) = (f.tenant_id, f.entity_id) WHERE f.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'CHART'::text, d.id, NULL::uuid, d.id, d.version_key, NULL::text,
             CASE WHEN d.effective_from > clock_timestamp() THEN 'FUTURE' WHEN d.effective_to IS NOT NULL AND d.effective_to <= clock_timestamp() THEN 'ENDED' ELSE 'CURRENT' END,
             NULL::text, NULL::text, NULL::bigint, n.accounts, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::bigint, d.effective_from, d.effective_to, NULL::timestamptz
        FROM pol.registered_definition d
        CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(b.doc->'accounts')='array' THEN jsonb_array_length(b.doc->'accounts') END AS accounts
                              FROM (SELECT api._ui_b04_json(e.object_bytes) AS doc FROM ops.evidence_artifact e
                                     WHERE e.tenant_id=p_tenant AND e.id=d.definition_artifact_id) b) n
       WHERE d.tenant_id=p_tenant AND d.family_key='account_definition_ref' AND d.schema_version='b04.chart_of_accounts.r1';
    RETURN QUERY
      SELECT 'PLAN'::text, p.id, p.entity_id, p.account_definition_ref, d.version_key, NULL::text, p.state, NULL::text, NULL::text, p.revision::bigint,
             NULL::integer, NULL::text, NULL::text, p.effective_from::text, p.review_id, NULL::boolean, NULL::boolean, p.version::bigint,
             NULL::timestamptz, NULL::timestamptz, p.created_at
        FROM fin.account_plan p LEFT JOIN pol.registered_definition d ON (d.tenant_id, d.id) = (p.tenant_id, p.account_definition_ref)
       WHERE p.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'ACCOUNT'::text, c.id, c.entity_id, NULL::uuid, l.legal_name || ' · ' || c.account_code, NULL::text, c.state, c.currency::text, c.account_kind, NULL::bigint,
             NULL::integer, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, c.version::bigint, NULL::timestamptz,
             NULL::timestamptz, c.created_at
        FROM fin.account c JOIN org.legal_entity l ON (l.tenant_id, l.id) = (c.tenant_id, c.entity_id) WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'APPROVAL'::text, r.id, CASE WHEN (r.payload->'requested_payload'->>'entity_id') COLLATE "C" ~ '^[0-9a-f-]{36}$' THEN (r.payload->'requested_payload'->>'entity_id')::uuid END,
             CASE WHEN (r.payload->'requested_payload'->>'account_definition_ref') COLLATE "C" ~ '^[0-9a-f-]{36}$' THEN (r.payload->'requested_payload'->>'account_definition_ref')::uuid END,
             NULL::text, r.action_key, r.state, NULL::text, NULL::text,
             CASE WHEN jsonb_typeof(r.payload->'requested_payload'->'revision')='number' THEN (r.payload->'requested_payload'->>'revision')::bigint END,
             NULL::integer, r.payload->'requested_payload'->>'starts_on', r.payload->'requested_payload'->>'ends_on',
             r.payload->'requested_payload'->>'effective_from',
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state IN ('APPROVED','ADOPTED')
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             r.state='ADOPTED', r.requested_by = me, r.version, NULL::timestamptz, NULL::timestamptz, r.created_at
        FROM pol.action_request r
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('DefineFiscalPeriod','PublishChartOfAccounts') AND r.payload->>'family_key'='NONMONETARY_REQUEST'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- The chart document's account count only: bytes that are not UTF-8 JSON read as NULL (the writer refuses them anyway). Writes nothing.
CREATE FUNCTION api._ui_b04_json(p bytea) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog, pg_temp AS $$
BEGIN RETURN convert_from(p, 'UTF8')::jsonb; EXCEPTION WHEN others THEN RETURN NULL; END $$;

ALTER FUNCTION api._ui_b04_json(bytea) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_b04_json(bytea) FROM PUBLIC;
ALTER FUNCTION api.ui_b04_books(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_b04_books(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_b04_books(text, uuid, uuid) TO c10_app_writer;
