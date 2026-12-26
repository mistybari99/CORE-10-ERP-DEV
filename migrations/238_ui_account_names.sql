-- 238 (PROVISIONAL number; lane L4, C10-CONNECT). Wherever the console shows the number of an account, it now gives its name too: Center K-189 (5), K-191 (7), on the names of 217.
-- Read only: no table, grant, hold or registry row changes here. The number stays what counts; a name is shown beside it and chooses nothing.
--   * account_names is {"BN","EN","ENG_BNG"}, or NULL while nobody has named the account. It stands beside every account_code of api.ui_account_roles (139), api.ui_bank_accounts (156)
--     and api.ui_operating_expenses (198), and in the rows of api.ui_ledger_report (232); api.ui_opening_plan (126) has inventory_account_names and offset_account_names.
--   * api._ui_names (236): what an approver reads. An ACCOUNT and a BANK_ACCOUNT carry names (of a bank account: those of its ledger account), an EXPENSE account_names.
--   * Who may read what does not change: each function asks its authority first, as before, and a name says no more than the number beside it.
--   * api.ui_account_names (new): the page where accounts get their names, for the Owner and whoever holds SetAccountName at the legal entity: each account with its names in force and before
--     (mine: this person gave it), and what the books use it for (used_as, bank_accounts), so that nobody has to know the number.
--   * api.ui_review_subject (237) has new_accounts, by the new private api._ui_new_accounts: which accounts a chart adds and what each is for, in the words of the paper that brought it (C10-REVIEW-2,
--     8092352799: an approver read a number and a kind). It is there for the chart itself and for taking it into the books of a legal entity; NULL for every other request.
--   * api.ui_b04_books (114) stays as it is: its rows are a fixed table with one label.
-- K-3: the seven replaced bodies are checked by hash first. Renumbering: the file name, the '238' in the messages and 217 in the comments. Tests: tests/app-account-names.test.mjs, tests/app-charts.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_account_roles(text,uuid,uuid,uuid)')) IS DISTINCT FROM '20e0ad0b975a4806abfa9daa18c3403149227998aed68b020b666fc427c668f0' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api.ui_account_roles (139)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_bank_accounts(text,uuid,uuid,uuid)')) IS DISTINCT FROM '093291273fb36948aae5105d20cb2ae0be4f2f27e4f01f39f1f4d581eb0ab82f' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api.ui_bank_accounts (156)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_operating_expenses(text,uuid,uuid,uuid)')) IS DISTINCT FROM 'a0e06f7fa0fe4761259587ef0acef3c329c6e76ed865377220232034318ce861' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api.ui_operating_expenses (198)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,integer,text)')) IS DISTINCT FROM '6f0959edc6dea13e9c773df075a6a6f1950ff77881f69eadce42c709d6158d13' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api.ui_ledger_report (232)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_opening_plan(text,uuid,uuid,uuid)')) IS DISTINCT FROM '2c3b95995c66e707c491a4d9c8b3cd40a8e1e1a561dcaab9c2aba0cba740b3dd' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api.ui_opening_plan (126)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM 'dd66af2d16c4dcc7b4e11afdb386aa75e59d4a8095e623f7276c43c4732bc1ca' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api._ui_names (236)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_review_subject(text,uuid,uuid,uuid)')) IS DISTINCT FROM '6b01581963ef96ef3260025edc896b563da25cab0a9db731a7c218f8c00f9ba6' THEN
        RAISE EXCEPTION '238 base differs from the reviewed body of api.ui_review_subject (237)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._account_names(uuid,uuid)') IS NULL THEN RAISE EXCEPTION '238 requires 217' USING ERRCODE='55000'; END IF;
END $check$;

-- What a chart of accounts adds, for the approver: of a chart itself, the accounts the version before it does not have; of the chart of a legal entity, the accounts its books do not have. Each with
-- what the paper said that brought it first ("purpose": one text for everything that paper added; NULL when it said nothing). NULL: the request is about something else.
CREATE FUNCTION api._ui_new_accounts(p_tenant uuid, p_action text, p_payload jsonb, p_document jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE fam constant text := 'account_definition_ref'; ver constant text := '^(.+)/([1-9][0-9]{0,8})$'; paper uuid; vk text; ent uuid; root uuid := mdm._tenant_root(p_tenant); result jsonb;
BEGIN
    IF p_action = 'RegisterRuleDefinition' AND p_payload->>'family_key' = fam THEN
        paper := (p_payload->>'definition_artifact_id')::uuid; vk := p_payload->>'version_key';
    ELSIF p_action = 'PublishChartOfAccounts' THEN
        ent := (p_document->>'entity_id')::uuid;
        SELECT d.definition_artifact_id, d.version_key INTO paper, vk FROM pol.registered_definition d WHERE d.tenant_id = p_tenant AND d.scope_id = root AND d.family_key = fam AND d.id = (p_document->>'account_definition_ref')::uuid;
    END IF;
    IF paper IS NULL THEN RETURN NULL; END IF;
    WITH older AS (
        SELECT d.definition_artifact_id AS artifact, substring(d.version_key FROM '/([1-9][0-9]{0,8})$')::bigint AS n FROM pol.registered_definition d
         WHERE d.tenant_id = p_tenant AND d.scope_id = root AND d.family_key = fam AND d.definition_artifact_id <> paper
           AND substring(d.version_key FROM ver) = substring(vk FROM ver) AND substring(d.version_key FROM '/([1-9][0-9]{0,8})$')::bigint < substring(vk FROM '/([1-9][0-9]{0,8})$')::bigint),
    papers AS (
        SELECT x.artifact, x.n, a.doc, nullif(btrim(v.source_payload->>'source_description'), '') AS said
          FROM (SELECT o.artifact, o.n FROM older o UNION ALL SELECT paper, 1000000000) x JOIN ops.evidence_artifact e ON e.tenant_id = p_tenant AND e.id = x.artifact
          CROSS JOIN LATERAL (SELECT CASE WHEN encode(sha256(e.object_bytes), 'hex') = e.content_hash::text THEN api._ui_b04_json(e.object_bytes) END AS doc) a
          LEFT JOIN ops.artifact_provenance v ON v.tenant_id = p_tenant AND v.artifact_id = x.artifact),
    lines AS (
        SELECT p.artifact, p.n, p.said, l.o, l.a FROM papers p CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.doc->'accounts') = 'array' THEN p.doc->'accounts' ELSE '[]'::jsonb END) WITH ORDINALITY l(a, o))
    SELECT coalesce(jsonb_agg(jsonb_build_object('account_code', l.a->>'account_code', 'account_kind', l.a->>'account_kind', 'currency', l.a->>'currency', 'parent_code', l.a->>'parent_code',
                 'purpose', (SELECT f.said FROM lines f WHERE f.a->>'account_code' = l.a->>'account_code' ORDER BY f.n LIMIT 1)) ORDER BY l.o), '[]'::jsonb) INTO result
      FROM lines l WHERE l.artifact = paper
       AND CASE WHEN ent IS NULL THEN NOT EXISTS (SELECT FROM lines b WHERE b.n = (SELECT max(o.n) FROM older o) AND b.a->>'account_code' = l.a->>'account_code')
                ELSE NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.entity_id = ent AND c.account_code = l.a->>'account_code') END;
    RETURN result;
END $$;
ALTER FUNCTION api._ui_new_accounts(uuid, text, jsonb, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_new_accounts(uuid, text, jsonb, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION api.ui_account_roles(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; at timestamptz := statement_timestamp(); me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN
        PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'SetAccountRole'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: account roles are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    WITH all_rows AS (
        SELECT x.*, a.account_code, row_number() OVER (PARTITION BY x.business_id, x.role_key ORDER BY x.revision DESC) AS newest,
               row_number() OVER (PARTITION BY x.business_id, x.role_key, x.effective_from<=at ORDER BY x.revision DESC) AS newest_of_side
          FROM fin.account_role_assignment x LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id
         WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity
    ), asked AS (
        -- a change of what is already there needs another person (124): the newest request of each place and role, with the text that was approved
        SELECT DISTINCT ON (q->>'business_id', q->>'role_key') q, r.id, r.state, r.requested_by, r.created_at,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
         WHERE r.tenant_id=p_tenant AND r.action_key='SetAccountRole' AND lower(q->>'entity_id')=p_entity::text
         ORDER BY q->>'business_id', q->>'role_key', r.created_at DESC, r.id)
    SELECT jsonb_build_object('entity_id', p_entity, 'as_of', at,
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                        'business_id', k.q->'business_id', 'role_key', k.q->'role_key', 'account_id', k.q->'account_id', 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id),
                        'expected_revision', k.q->'expected_revision', 'effective_from', k.q->'effective_from') ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
                       FROM asked k LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id::text=lower(k.q->>'account_id') WHERE k.state<>'ADOPTED'),
        -- one row for each role somebody has set: the entity's default (no business), then each business. `next` is a change that waits for its day
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', l.business_id, 'business_label', b.name, 'role_key', l.role_key, 'revision', l.revision,
                    'account_id', c.account_id, 'account_code', c.account_code, 'account_names', api._account_names(p_tenant, c.account_id), 'effective_from', c.effective_from,
                    'next', CASE WHEN l.effective_from>at THEN jsonb_build_object('account_id', l.account_id, 'account_code', l.account_code, 'account_names', api._account_names(p_tenant, l.account_id), 'effective_from', l.effective_from) END)
                    ORDER BY l.business_id IS NOT NULL, b.name, l.business_id, l.role_key), '[]'::jsonb)
                  FROM all_rows l LEFT JOIN all_rows c ON c.business_id IS NOT DISTINCT FROM l.business_id AND c.role_key=l.role_key AND c.effective_from<=at AND c.newest_of_side=1
                  LEFT JOIN org.business b ON b.tenant_id=p_tenant AND b.id=l.business_id WHERE l.newest=1),
        'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'account_kind', a.account_kind) ORDER BY a.account_code), '[]'::jsonb)
                       FROM fin.account a WHERE a.tenant_id=p_tenant AND a.entity_id=p_entity AND a.state='ACTIVE'),
        'businesses', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', b.id, 'business_label', b.name) ORDER BY b.name, b.id), '[]'::jsonb)
                         FROM org.business_entity be JOIN org.business b ON b.tenant_id=p_tenant AND b.id=be.business_id
                        WHERE be.tenant_id=p_tenant AND be.entity_id=p_entity AND be.association_period @> at)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_bank_accounts(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RegisterBankAccount','RecordManualBankTender'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: bank accounts are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    WITH asked AS (   -- the newest request for each name, with the text that was approved (as for account roles, 139)
        SELECT DISTINCT ON (q->>'account_alias') q, r.id, r.state, r.requested_by, r.created_at,
               (SELECT v.valid_until FROM pol.review_intent_binding v WHERE v.tenant_id=p_tenant AND v.request_id=r.id) AS valid_until,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
         WHERE r.tenant_id=p_tenant AND r.action_key='RegisterBankAccount' AND lower(q->>'entity_id')=p_entity::text
         ORDER BY q->>'account_alias', r.created_at DESC, r.id)
    SELECT jsonb_build_object('entity_id', p_entity,
        'currency', (SELECT e.base_currency FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity),
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency, 'state', b.state,
                    'ledger_account_id', b.ledger_account_id, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id)) ORDER BY b.account_alias, b.id), '[]'::jsonb)
                   FROM pay.bank_account b JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=b.ledger_account_id WHERE b.tenant_id=p_tenant AND b.entity_id=p_entity),
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                        'account_alias', k.q->'account_alias', 'masked_reference', k.q->'masked_reference', 'currency', k.q->'currency', 'ledger_account_id', k.q->'ledger_account_id',
                        'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id)) ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
                       FROM asked k LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id::text=lower(k.q->>'ledger_account_id') WHERE k.state<>'ADOPTED'),
        -- one bank account, one ledger account that nothing else uses (147): no line, no role, no other bank account
        'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id)) ORDER BY a.account_code), '[]'::jsonb)
                       FROM fin.account a WHERE a.tenant_id=p_tenant AND a.entity_id=p_entity AND a.state='ACTIVE' AND a.account_kind='ASSET'
                        AND NOT EXISTS (SELECT FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.ledger_account_id=a.id)
                        AND NOT EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.account_id=a.id)
                        AND NOT EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.account_id=a.id))) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_operating_expenses(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; everything boolean; ok boolean; ent uuid; cur text;
        lack text[] := '{}'; r text; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT everything AND place.scope_kind<>'BUSINESS' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RecordOperatingExpense'); everything := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    -- who may take an expense back must find it here
    IF NOT everything AND place.scope_kind<>'BUSINESS' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReverseOperatingExpense'); everything := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    ok := everything;
    IF NOT ok AND place.scope_kind='SITE' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RegisterExpenseEvidence'); ok := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: expenses are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- newest first, 100 at a time; the next page starts after the last expense shown, so a new one never shifts a row
    SELECT x.created_at, x.id INTO edge FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND x.id=p_after AND everything
       AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id);
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'expense_unknown' USING ERRCODE='23503'; END IF;
    IF place.scope_kind='SITE' THEN
        SELECT e.id, e.base_currency INTO ent, cur FROM org.site s JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.association_period @> at
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=be.entity_id WHERE s.tenant_id=p_tenant AND s.id=place.site_id;
        FOREACH r IN ARRAY ARRAY['SUPPLIER_PAYABLE','OWNER_SUSPENSE'] LOOP
            BEGIN PERFORM api._account_role_at(p_tenant, ent, place.business_id, r, at);
            EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || r; END;
        END LOOP;
        PERFORM api._aud_context(p_tenant);
    END IF;
    WITH sheets AS MATERIALIZED (
        SELECT v.artifact_id, v.origin_actor_id=me AS mine, s.id AS site_id, s.name AS site_name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' AS said
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
         WHERE v.tenant_id=p_tenant AND v.kind='EXPENSE_VOUCHER' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
           -- a voucher proves one expense
           AND NOT EXISTS (SELECT FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
    named AS MATERIALIZED (
        SELECT h.*, a.account_code, y.name AS party_name, b.account_alias, row_number() OVER (ORDER BY h.created_at DESC, h.artifact_id) AS n FROM sheets h
          LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(h.said->>'expense_account_id')::uuid
          LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(h.said->>'party_id')::uuid
          LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(h.said->>'bank_account_id')::uuid
         WHERE everything OR h.mine),
    page AS MATERIALIZED (
        SELECT x.* FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND everything AND (place.site_id IS NULL OR x.site_id=place.site_id)
           AND (place.business_id IS NULL OR x.business_id=place.business_id) AND (edge.id IS NULL OR (x.created_at, x.id)<(edge.created_at, edge.id))
         ORDER BY x.created_at DESC, x.id DESC LIMIT 101),
    shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p)
    SELECT jsonb_build_object(
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_id', x.id, 'site_id', x.site_id, 'site_label', s.name, 'paid_from', x.paid_from, 'expense_account_id', x.expense_account_id,
                     'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'actual_at', x.actual_at, 'recorded_at', x.created_at, 'description', x.description,
                     'party_id', x.party_id, 'party_label', y.name, 'custodian_id', c.custodian_id, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('site_label', s.name, 'opened_at', c.opened_at) END,
                     'account_alias', b.account_alias, 'external_ref', t.external_ref, 'journal_id', x.journal_id,
                     'mine', x.actor_id=me,
                     -- 172: null, or when and why it was taken back
                     'taken_back', (SELECT jsonb_build_object('at', z.created_at, 'reason', z.reason) FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id),
                     -- null once it was taken back
                     'take_back', api._ui_take_back(p_tenant, x.id))
                     -- owed: how much of it is still to be paid
                     || CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('due_date', i.due_date, 'open', CASE WHEN EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id) THEN '0' ELSE trim_scale(i.original_amount-coalesce(
                          (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id), 0))::text END)
                        ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.expense_account_id
                   LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.party_id LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
                   LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=t.bank_account_id
                   LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id WHERE x.n<=100),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=100 AND EXISTS (SELECT FROM shown z WHERE z.n=101)),
        -- the newest 200. 'expense' is what the voucher says: with voucher_id it is the whole expense
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'account_code', h.account_code, 'account_names', api._account_names(p_tenant, (h.said->>'expense_account_id')::uuid),
                       'party_label', h.party_name, 'account_alias', h.account_alias, 'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid),
                       'expense', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not recorded yet, while the voucher is still unused
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void, 'vote_not_counted', z.void, 'site_label', h.site_name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'party_label', y.name, 'account_alias', b.account_alias,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid), 'expense', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordOperatingExpense') k JOIN sheets h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'RecordOperatingExpense', k.document) AS void) z
                     JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(k.document->>'expense_account_id')::uuid
                     LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(k.document->>'party_id')::uuid
                     LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(k.document->>'bank_account_id')::uuid WHERE everything),
        -- asked to be taken back and not taken back yet. 'why_not' says what has changed since: then only a new request helps, or nothing does
        'take_backs', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void AND w.why IS NULL, 'vote_not_counted', z.void, 'why_not', w.why, 'expense_id', x.id, 'site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id),
                       'description', x.description, 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'reason', k.document->'reason', 'custodian_id', k.document->'custodian_id',
                       'drawer', api._ui_drawer(p_tenant, x.site_id, (k.document->>'custodian_id')::uuid)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'ReverseOperatingExpense') k JOIN fin.expense_voucher x ON x.tenant_id=p_tenant AND x.id=(k.document->>'expense_voucher_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReverseOperatingExpense', k.document) AS void, api._ui_take_back(p_tenant, x.id) AS now) z
                     -- the approval holds for the drawer that was running when it was asked for (172)
                     CROSS JOIN LATERAL (SELECT coalesce(z.now->>'why_not', CASE WHEN x.paid_from='CASH' AND NOT EXISTS (SELECT FROM jsonb_array_elements(z.now->'drawers') d JOIN pay.cash_shift c
                           ON c.tenant_id=p_tenant AND c.site_id=x.site_id AND c.custodian_id=(d->>'custodian_id')::uuid AND c.opened_at=(d->>'opened_at')::timestamptz
                         WHERE d->>'custodian_id'=k.document->>'custodian_id' AND c.created_at<=k.asked_at) THEN 'DRAWER_CHANGED' END) AS why) w
                     JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.expense_account_id
                    WHERE everything AND z.now IS NOT NULL AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)),
        -- at a shop: what a voucher may name there
        'choices', CASE WHEN place.scope_kind='SITE' THEN jsonb_build_object('site_id', place.site_id, 'currency', cur, 'missing_roles', to_jsonb(lack),
            'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_account_id', a.id, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id)) ORDER BY a.account_code, a.id), '[]'::jsonb) FROM fin.account a
                          WHERE a.tenant_id=p_tenant AND a.entity_id=ent AND a.account_kind='EXPENSE' AND a.state='ACTIVE' AND (a.currency IS NULL OR a.currency=cur)
                            AND NOT EXISTS (SELECT FROM fin.account_role_assignment z WHERE z.tenant_id=p_tenant AND z.account_id=a.id)),
            'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('custodian_id', c.custodian_id, 'mine', c.custodian_id=me, 'opened_at', c.opened_at) ORDER BY (c.custodian_id=me) DESC, c.opened_at, c.id), '[]'::jsonb)
                          FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1) l ON true
                         WHERE c.tenant_id=p_tenant AND c.site_id=place.site_id AND coalesce(l.state, 'OPEN')='OPEN' AND api._w4_current_member(p_tenant, c.custodian_id)),
            'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                                ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=ent AND b.state='ACTIVE' AND b.currency=cur),
            'bank_documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_evidence_id', v.artifact_id, 'registered_at', f.created_at) || (convert_from(f.object_bytes, 'UTF8')::jsonb-'schema'-'label')
                                ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                       FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                       JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=ent
                      WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND (everything OR v.origin_actor_id=me)
                        AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
            -- who may be named as paid or owed: everybody of the register who is not only a customer
            'parties', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', y.id, 'party_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                          FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE'
                                   AND EXISTS (SELECT FROM mdm.party_role q WHERE q.tenant_id=p_tenant AND q.party_id=p.id AND q.role_key<>'customer' AND q.valid_from<=at AND (q.valid_to IS NULL OR at<q.valid_to)
                                                  AND q.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, ent)))
                                 ORDER BY p.name, p.id LIMIT 1000) y)) END) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_ledger_report(p_subject text, p_tenant uuid, p_scope uuid,
    p_business uuid, p_site uuid, p_report text,
    p_from timestamptz DEFAULT NULL, p_as_of timestamptz DEFAULT NULL,
    p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    result jsonb;
    place iam.scope_registry;
    is_owner boolean;
    only_entity uuid;
    averaged uuid[];
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := api._ui_owner_reads(p_subject,p_tenant,p_scope);
    IF NOT coalesce(is_owner,false) THEN
        PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,'PostJournal');
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
      WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('journals','trial_balance') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the ledger is read only inside a live synthetic isolation context (084 Q-1(a))' USING ERRCODE='55000';
    END IF;
    -- The Owner reads the whole business, also what it posted under an earlier legal entity (H-21.12). He is narrowed to one entity only where
    -- he selected that entity. Staff stay inside the entity of their scope.
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    -- Inclusive posted instants, never a future cutoff. Continuations re-prove
    -- current authority and must present the original exact timestamp and digest.
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL)
       OR (p_snapshot IS NOT NULL AND p_as_of IS NULL) OR NOT isfinite(as_of_time)
       OR as_of_time>statement_timestamp() OR NOT isfinite(p_from) OR p_from>as_of_time THEN
        RAISE EXCEPTION 'invalid report interval or continuation' USING ERRCODE='22023';
    END IF;
    -- A catalog probe has no business. It proves authority without reading any amounts.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope.
    IF NOT is_owner AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- the goods for which this business keeps one average for all its sites (118; K-147). Their movements are looked up only when there are any
    SELECT array_agg(p.item_id) INTO averaged FROM (SELECT DISTINCT ON (x.item_id) x.item_id, x.can_stock, x.stock_cost_per_site FROM mdm.business_item_profile x
             WHERE x.tenant_id=p_tenant AND x.business_id=p_business ORDER BY x.item_id, x.revision DESC) p WHERE p.can_stock AND NOT p.stock_cost_per_site;

    -- One statement snapshot. Base amounts always use the entity currency, never the transaction currency.
    -- Bound each scan before the joins. Otherwise a journal/account nested
    -- loop can re-run the journal_line parent RLS proof for every combination.
    -- Keep all four sources under the same definer, forced RLS and snapshot.
    WITH scoped_lines AS MATERIALIZED (
        SELECT tenant_id,journal_id,line_no,site_id,account_id,debit_base,credit_base
          FROM fin.journal_line
         WHERE tenant_id=p_tenant AND business_id=p_business AND (p_site IS NULL OR site_id=p_site)
    ), headers AS MATERIALIZED (
        SELECT tenant_id,id,entity_id,posted_at,original_journal_id,occurrence_id,effect_slot FROM fin.journal
         WHERE tenant_id=p_tenant AND (only_entity IS NULL OR only_entity=entity_id)
           AND posted_at<=as_of_time AND (p_from IS NULL OR posted_at>=p_from)
           AND synthetic_marker_id=(SELECT sas.live_synthetic_marker())
    ), accounts AS MATERIALIZED (
        -- numbered over the whole chart of the entity, before any filter of this report
        SELECT tenant_id,id,entity_id,account_code,account_kind,row_number() OVER (PARTITION BY entity_id ORDER BY created_at,id) AS account_no
          FROM fin.account
         WHERE tenant_id=p_tenant AND (only_entity IS NULL OR only_entity=entity_id)
    ), entities AS MATERIALIZED (
        SELECT tenant_id,id,base_currency,legal_name FROM org.legal_entity
         WHERE tenant_id=p_tenant AND (only_entity IS NULL OR only_entity=id)
    ), shared AS MATERIALIZED (
        -- one movement has one journal, which carries its slot (116)
        SELECT m.occurrence_id, 'inv.movement:'||m.movement_slot AS slot
          FROM inv.stock_account k JOIN inv.movement m ON m.tenant_id=k.tenant_id AND k.id IN (m.to_account_id, m.from_account_id)
         WHERE k.tenant_id=p_tenant AND k.item_id=ANY(averaged)
    ), lines AS MATERIALIZED (
        SELECT j.id, j.posted_at, j.original_journal_id, l.line_no, l.site_id, l.account_id, l.debit_base, l.credit_base,
               a.account_code, a.account_no, e.base_currency, e.legal_name,
               -- what the goods are worth and what they cost. What is owed for them, or was brought in, is the site's own
               a.account_kind IN ('ASSET','EXPENSE') AND (j.occurrence_id, j.effect_slot) IN (SELECT s.occurrence_id, s.slot FROM shared s) AS averaged
          FROM headers j
          JOIN scoped_lines l ON l.tenant_id=j.tenant_id AND l.journal_id=j.id
          JOIN entities e ON e.tenant_id=j.tenant_id AND e.id=j.entity_id
          JOIN accounts a ON a.tenant_id=l.tenant_id AND a.id=l.account_id AND a.entity_id=j.entity_id
    ), basis AS (
        -- Both reports use the same ordered immutable journal-line identities.
        -- A late posting within the window invalidates the whole traversal.
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,
            extract(epoch FROM p_from),extract(epoch FROM as_of_time),
            string_agg(id::text||':'||line_no::text,',' ORDER BY id,line_no))::text,'UTF8')),'hex') AS fingerprint
          FROM lines
    ), entries AS (
        SELECT CASE WHEN p_report='journals' THEN site_id ELSE p_site END AS site_id,
               account_id, account_code, account_no, base_currency, legal_name,
               CASE WHEN p_report='journals' THEN id END AS document,
               CASE WHEN p_report='journals' THEN posted_at END AS posted,
               CASE WHEN p_report='journals' THEN line_no END AS seq,
               sum(debit_base)::text AS debit, sum(credit_base)::text AS credit,
               -- the whole business is right with one average; only what is said of one site is not (K-148)
               bool_or(lines.averaged) AND (p_report='journals' OR p_site IS NOT NULL) AS averaged
          FROM lines
         GROUP BY 1,2,3,4,5,6,7,8,9
    ), documents AS MATERIALIZED (
        -- Number every journal of the business first, then keep those of this report: only label a counterpart if it has lines in this
        -- authorized window.
        SELECT n.id, n.original_journal_id, n.document_no
          FROM (SELECT j.id, j.original_journal_id, row_number() OVER (ORDER BY j.created_at,j.id) AS document_no
                  FROM fin.journal j
                 WHERE p_report='journals' AND j.tenant_id=p_tenant
                   AND j.id IN (SELECT l.journal_id FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.business_id=p_business)) n
         WHERE n.id IN (SELECT id FROM lines)
    ), numbered AS (
        SELECT *, row_number() OVER (PARTITION BY document ORDER BY seq) AS visible_line_no
          FROM entries
    ), page AS (
        SELECT n.*, d.document_no, d.original_journal_id IS NOT NULL AS is_reversal,
               parent.document_no AS reversal_of, child.document_no AS reversed_by
          FROM numbered n
          LEFT JOIN documents d ON d.id=n.document
          LEFT JOIN documents parent ON parent.id=d.original_journal_id
          LEFT JOIN documents child ON child.original_journal_id=d.id
         ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id
         LIMIT 501 OFFSET p_page::bigint*500
    )
    SELECT jsonb_build_object('as_of',as_of_time,'from_at',p_from,'page',p_page,
        'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*)>500 FROM page) THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*)<=500 FROM page),
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('business_id',p_business,'site_id',site_id,
            'account_label',CASE
              WHEN account_code ~* '_|(^|[^a-z0-9])(utc|api|t[0-9]+|wh-[0-9]+|fac-[0-9]+)([^a-z0-9]|$)|[0-9a-f]{8}-[0-9a-f]{4}-|[0-9]{4}-[0-9]{2}-[0-9]{2}'
                THEN 'Account '||account_no
              ELSE account_code END,'account_names',api._account_names(p_tenant,account_id),'entity_label',legal_name,'currency',base_currency,'debit',debit,'credit',credit)
          || CASE WHEN shown.averaged THEN jsonb_build_object('cost_basis','BUSINESS_AVERAGE') ELSE '{}'::jsonb END
          || CASE WHEN p_report='journals' THEN jsonb_build_object('document_label','Journal '||document_no,
                    'visible_line_no',visible_line_no,'is_reversal',is_reversal,
                    'reversal_of_label','Journal '||reversal_of,'reversed_by_label','Journal '||reversed_by,
                    'posted_on',to_char(posted AT TIME ZONE 'UTC','YYYY-MM-DD')) ELSE '{}'::jsonb END
          ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id),'[]'::jsonb))
      INTO result FROM (SELECT * FROM page ORDER BY posted DESC, document, seq, legal_name, account_code, account_id, site_id LIMIT 500) shown;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_opening_plan(p_subject text, p_tenant uuid, p_scope uuid, p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; me uuid; b mdm.opening_batch; stager uuid; posted timestamptz;
        plan jsonb; msg text; det text; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        IF NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
            RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        FOREACH a IN ARRAY ARRAY['ApproveOpening','ReviewAction'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an opening plan is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no batch. It proves authority and reads nothing.
    IF p_batch IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('state', NULL, 'rows', '[]'::jsonb); END IF;
    SELECT * INTO b FROM mdm.opening_batch x WHERE x.tenant_id=p_tenant AND x.id=p_batch;
    IF NOT FOUND THEN RAISE EXCEPTION 'opening_batch_unknown' USING ERRCODE='23503'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT o.actor_id INTO stager FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_batch', p_batch::text);
    SELECT o.created_at INTO posted FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', p_batch::text);
    result := jsonb_build_object('batch_id', b.id, 'as_of', b.as_of, 'staged_by_me', coalesce(stager = me, false),
        'entity_label', (SELECT e.legal_name FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=b.entity_id));
    IF posted IS NOT NULL THEN
        result := result || jsonb_build_object('state', 'POSTED', 'posted_at', posted, 'rows', '[]'::jsonb);
    ELSE
        BEGIN
            plan := api._opening_posting_plan(p_tenant, p_batch);
        EXCEPTION WHEN SQLSTATE '23503' OR SQLSTATE '23514' OR SQLSTATE '55000' THEN
            -- the plan's own named refusal; anything else is a fault and stays one
            GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
        END;
        PERFORM api._aud_context(p_tenant);
        IF plan IS NULL THEN
            result := result || jsonb_build_object('state', 'NOT_READY', 'reason', coalesce(substring(msg FROM '^HELD: ([A-Z][A-Z0-9_]{2,80}):'), msg),
                                                   'row_key', nullif(det, ''), 'rows', '[]'::jsonb);
        ELSE
            result := result || jsonb_build_object('state', 'READY', 'total', plan->>'total', 'currency', plan->>'currency',
                'rows', (SELECT jsonb_agg(jsonb_build_object('row_key', x->>'row_key', 'business_label', z.name, 'site_label', s.name, 'location_code', l.location_code,
                              'item_label', i.name, 'unit', u.unit_code, 'quantity', x->>'qty', 'value', x->>'value',
                              'inventory_account', ia.account_code, 'inventory_account_names', api._account_names(p_tenant, ia.id), 'offset_account', oa.account_code,
                              'offset_account_names', api._account_names(p_tenant, oa.id)) ORDER BY o)
                           FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)
                           JOIN org.business z ON z.tenant_id=p_tenant AND z.id=(x->>'business_id')::uuid
                           JOIN org.site s ON s.tenant_id=p_tenant AND s.id=(x->>'site_id')::uuid
                           JOIN org.location l ON l.tenant_id=p_tenant AND l.id=(x->>'location_id')::uuid
                           JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=(x->>'item_id')::uuid
                           JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=(x->>'uom_id')::uuid
                           JOIN fin.account ia ON ia.tenant_id=p_tenant AND ia.id=(x->>'inventory_account_id')::uuid
                           JOIN fin.account oa ON oa.tenant_id=p_tenant AND oa.id=(x->>'offset_account_id')::uuid),
                -- The newest approval asked for exactly this plan. One asked for an earlier plan of the batch has another digest and is not
                -- shown: the command would refuse it. review_id is what the command takes, given once the quorum has approved.
                'approval', (SELECT jsonb_build_object('request_id', r.id, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at,
                                 'review_id', (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE'
                                                AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1))
                               FROM pol.action_request r
                              WHERE r.tenant_id=p_tenant AND r.action_key='ApproveOpening' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                              ORDER BY r.created_at DESC, r.id LIMIT 1));
        END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api._ui_names(p_tenant uuid, p_ids uuid[], p_money boolean) RETURNS TABLE (id uuid, kind text, label text, facts jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH ids AS MATERIALIZED (SELECT DISTINCT u AS id FROM unnest(p_ids) u)
    SELECT i.id, 'ENTITY' AS kind, t.legal_name AS label, NULL::jsonb AS facts FROM ids i JOIN org.legal_entity t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'BUSINESS', t.name, NULL FROM ids i JOIN org.business t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'SITE', t.name, NULL FROM ids i JOIN org.site t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'LOCATION', s.name || ' / ' || t.location_code, NULL FROM ids i JOIN org.location t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    UNION ALL SELECT i.id, 'PARTY', t.name, NULL FROM ids i JOIN mdm.party t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ITEM', t.name, NULL FROM ids i JOIN mdm.item t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a lot by its goods and what is printed on it
    UNION ALL SELECT i.id, 'LOT', m.name, jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id)) FROM ids i JOIN inv.stock_lot t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id
    UNION ALL SELECT i.id, 'UNIT', t.unit_code, NULL FROM ids i JOIN mdm.unit t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ACCOUNT', t.account_code, jsonb_build_object('names', api._account_names(p_tenant, t.id)) FROM ids i JOIN fin.account t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ORDER', t.order_code, jsonb_build_object('supplier_label', y.name, 'state', t.state) FROM ids i JOIN pur.purchase_order t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
    -- a line of an order: what was ordered, to set beside what came
    UNION ALL SELECT i.id, 'ORDER_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'ordered', trim_scale(t.qty)::text, 'unit', u.unit_code)
                -- the person who asked may be somebody to whom the order page shows no price
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.purchase_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    UNION ALL SELECT i.id, 'BANK_ACCOUNT', t.account_alias, jsonb_build_object('names', api._account_names(p_tenant, t.ledger_account_id)) FROM ids i JOIN pay.bank_account t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a bill by the number the supplier gave it, a running cost still owed by its words; an opening balance has neither
    UNION ALL SELECT i.id, 'BILL', coalesce(m.invoice_number, v.description), jsonb_build_object('supplier_label', y.name, 'due_date', t.due_date)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                LEFT JOIN pur.invoice_match m ON m.tenant_id = p_tenant AND m.occurrence_id = j.occurrence_id AND m.state = 'MATCHED'
                LEFT JOIN fin.expense_voucher v ON v.tenant_id = p_tenant AND v.occurrence_id = j.occurrence_id
               WHERE j.effect_slot <> 'pay.customer_advance'
    -- money a customer left (190): whose, where and when
    UNION ALL SELECT i.id, 'CUSTOMER_ADVANCE', y.name, jsonb_build_object('site_label', s.name, 'taken_at', n.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency, 'owes', trim_scale(api._customer_owes(p_tenant, l.site_id, t.party_id, t.currency))::text) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id AND j.effect_slot = 'pay.customer_advance'
                JOIN pay.tender n ON n.tenant_id = p_tenant AND n.occurrence_id = j.occurrence_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- the earlier payment whose rest is used, by the bank's reference; cash at a counter has none and is known by who gave it
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at) || CASE WHEN t.direction = 'INFLOW' THEN jsonb_build_object('customer_label', y.name) ELSE '{}'::jsonb END
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END FROM ids i JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = i.id
                LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at)
                -- the number on a customer's slip: who approves sets it beside the paper (193)
                || CASE WHEN t.kind = 'SALE_RETURN_SLIP' THEN jsonb_build_object('paper_no', api._return_slip_no(p_tenant, i.id)) ELSE '{}'::jsonb END
                || CASE WHEN t.kind = 'STOCK_SHEET' THEN jsonb_build_object('paper_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no') ELSE '{}'::jsonb END FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a running cost by its words: a request to take one back names nothing else
    UNION ALL SELECT i.id, 'EXPENSE', t.description, jsonb_build_object('site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'paid_from', t.paid_from, 'actual_at', t.actual_at, 'party_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.expense_voucher t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN fin.account a ON a.tenant_id = p_tenant AND a.id = t.expense_account_id LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    -- whose drawer pays: the keeper's newest one at the shop the same request names, by the shop and the time it was opened
    UNION ALL SELECT i.id, 'DRAWER', w.d->>'site_label', w.d-'site_label' FROM ids i JOIN iam.principal o ON o.id = i.id JOIN ids x ON true
                JOIN org.site t ON t.tenant_id = p_tenant AND t.id = coalesce((SELECT e.site_id FROM fin.expense_voucher e WHERE e.tenant_id = p_tenant AND e.id = x.id), x.id)
                CROSS JOIN LATERAL (SELECT api._ui_drawer(p_tenant, t.id, i.id) AS d) w WHERE w.d IS NOT NULL
    -- a line of a count that differs. Who may ask for its adjustment reads the books on the count page
    UNION ALL SELECT i.id, 'COUNT_DIFFERENCE', m.name, jsonb_build_object('difference', trim_scale(t.signed_base_delta)::text, 'unit', u.unit_code, 'counted', trim_scale(o.base_qty)::text)
                || coalesce((SELECT jsonb_build_object('lot_code', z.lot_code) FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.id = k.lot_id), '{}'::jsonb)
                FROM ids i JOIN inv.count_discrepancy t ON t.tenant_id = p_tenant AND t.id = i.id JOIN inv.count_observation o ON o.tenant_id = p_tenant AND o.id = t.observation_id
                JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = o.account_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'COUNT', s.name || ' / ' || l.location_code, jsonb_build_object('sheet_no', t.sheet_no, 'counted_at', t.snapshot_at) FROM ids i JOIN inv.count_session t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = t.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- a sale: who asked for it to be taken back may see no other sale, but this one is open to that person
    UNION ALL SELECT i.id, 'SALE', t.order_code, jsonb_build_object('sold_at', t.sold_at, 'site_label', s.name, 'customer_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.net_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN com.customer_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.customer_id
    -- a line of a sale: what was sold, to set beside what comes back
    UNION ALL SELECT i.id, 'SALE_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'sold', trim_scale(t.qty)::text, 'unit', u.unit_code)
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN com.order_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    -- a shipment by the number on its paper, and a part of it: what was sent and what is still on the way
    UNION ALL SELECT i.id, 'TRANSFER', t.sheet_no, jsonb_build_object('from_label', f.name || ' / ' || a.location_code, 'to_label', g.name || ' / ' || b.location_code, 'sent_at', t.dispatched_at)
                FROM ids i JOIN inv.transfer t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site f ON f.tenant_id = p_tenant AND f.id = t.from_site_id JOIN org.site g ON g.tenant_id = p_tenant AND g.id = t.to_site_id
                JOIN org.location a ON a.tenant_id = p_tenant AND a.id = t.from_location_id JOIN org.location b ON b.tenant_id = p_tenant AND b.id = t.to_location_id
    UNION ALL SELECT i.id, 'TRANSFER_LINE', m.name, jsonb_build_object('sent', trim_scale(l.base_qty)::text, 'unit', u.unit_code, 'lot_code', z.lot_code,
                        'on_the_way', trim_scale(l.base_qty - coalesce((SELECT sum(x.base_qty) FROM inv.transfer_event_line x WHERE x.tenant_id = p_tenant AND x.transfer_line_id = l.id), 0))::text)
                FROM ids i JOIN inv.transfer_line l ON l.tenant_id = p_tenant AND l.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = l.item_id
                JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = l.base_uom_id LEFT JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = l.lot_id
    -- an order to make goods by its number: what was planned, and what of each material is in the pot beside what the recipe asks for that plan
    UNION ALL SELECT i.id, 'WORK_ORDER', t.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'planned', trim_scale(t.planned_qty)::text, 'unit', u.unit_code, 'state', t.state,
                        'materials', api._ui_order_materials(p_tenant, t.id))
                FROM ids i JOIN mfg.work_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'YIELD', o.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'made', trim_scale(t.output_qty)::text, 'spoiled', trim_scale(t.waste_qty)::text, 'unit', u.unit_code,
                        'made_at', t.actual_at, 'sheet_no', t.sheet_no)
                FROM ids i JOIN mfg.yield t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = t.work_order_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = o.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = o.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    -- one running of a drawer: the shop and when it was opened and closed
    UNION ALL SELECT i.id, 'CASH_SHIFT', s.name, jsonb_build_object('opened_at', t.opened_at, 'closed_at', (SELECT e.actual_at FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.id AND e.kind = 'CLOSE'))
                FROM ids i JOIN pay.cash_shift t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
$$;

CREATE OR REPLACE FUNCTION api.ui_review_subject(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); reads boolean; me uuid; r record; doc jsonb; ids uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF me IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- a catalog probe names no request; it proves membership and reads nothing
    IF p_request IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('request_id', NULL); END IF;
    -- who may vote, and the Owner (K-169): reading gives no vote, that still needs ReviewAction
    reads := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    SELECT q.*, b.valid_until, x.document AS kept INTO r FROM pol.action_request q
      LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
      LEFT JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = q.id
     WHERE q.tenant_id = p_tenant AND q.id = p_request AND q.scope_id = p_scope;
    -- the same answer for no such request and for somebody else's
    IF NOT FOUND OR NOT (r.requested_by = me OR reads) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    doc := coalesce(r.kept, CASE WHEN jsonb_typeof(r.payload->'requested_payload') = 'object' THEN r.payload->'requested_payload' END);
    SELECT coalesce(array_agg((v #>> '{}')::uuid), '{}') INTO ids FROM jsonb_path_query(coalesce(doc, '{}'::jsonb), 'strict $.**') v
     WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
        -- the reader took part in this, so the command will not count their vote. Said before they vote: afterwards only a new request helps
        'involved', me = ANY (api._ui_involved(p_tenant, r.action_key, r.kept)),
        -- a change of an option (165): what the option is and what counts now where it is to change. NULL when the request names none, or without the live marker
        'option', (SELECT jsonb_build_object('option_key', o.option_key, 'purpose', o.purpose, 'value_kind', o.value_kind, 'default_value', o.default_value, 'loosens', o.loosens,
                          'currency', e.base_currency, 'value', f.value, 'source', f.source, 'as_of', statement_timestamp())
                     FROM pol.option_definition o
                     JOIN org.legal_entity e ON e.tenant_id = p_tenant AND e.id::text = lower(doc->>'entity_id')
                     LEFT JOIN org.business b ON b.tenant_id = p_tenant AND b.id::text = lower(doc->>'business_id')
                    CROSS JOIN LATERAL pol.option_in_force(p_tenant, e.id, b.id, o.option_key, statement_timestamp()) f
                    WHERE r.action_key = 'SetBusinessOption' AND o.option_key = doc->>'option_key' AND (b.id IS NOT NULL OR doc->>'business_id' IS NULL)
                      AND sas.live_synthetic_marker() IS NOT NULL),
        'amount', r.payload->'amount', 'currency', r.payload->'currency',
        -- null: the request was made without one (K-156 (4)), and the page says so
        'document', doc,
        -- which goods of a delivery a settled count already saw: the reader agrees to the paper and the price, the quantity stays as counted
        'counted_before', api._ui_counted_before(p_tenant, r.action_key, r.kept),
        -- which accounts this adds, and what for: the number and the kind alone do not say it
        'new_accounts', api._ui_new_accounts(p_tenant, r.action_key, r.payload, doc),
        'names', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'label', n.label) || coalesce(n.facts, '{}'::jsonb) ORDER BY n.kind, n.label, n.id), '[]'::jsonb) FROM api._ui_names(p_tenant, ids, reads) n)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- the page where accounts get their names: every account of one legal entity, its name in force and those before it, and what the books use it for, so that nobody has to know the
-- number. For the Owner and whoever may name there
CREATE FUNCTION api.ui_account_names(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; at timestamptz := statement_timestamp(); me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'SetAccountName'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND OR (place.scope_kind='ENTITY' AND p_entity IS NOT NULL AND place.entity_id<>p_entity) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: account names are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- a catalog probe names no entity: it proves authority and reads nothing
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'entity_id', NULL, 'rows', '[]'::jsonb); END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    -- account_names asks for the right at the legal entity itself once more
    WITH used AS MATERIALIZED (
        SELECT z.account_id, jsonb_agg(DISTINCT z.role_key ORDER BY z.role_key) AS roles
          FROM (SELECT DISTINCT ON (x.business_id, x.role_key) x.role_key, x.account_id FROM fin.account_role_assignment x
                 WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity AND x.effective_from<=at ORDER BY x.business_id, x.role_key, x.revision DESC) z WHERE z.account_id IS NOT NULL GROUP BY z.account_id)
    SELECT jsonb_build_object('as_of', at, 'entity_id', p_entity, 'rows', coalesce(jsonb_agg(jsonb_build_object('account_id', n.account_id, 'account_code', n.account_code, 'account_kind', n.account_kind,
               'state', n.state, 'account_names', n.names, 'revision', n.revision, 'used_as', coalesce(u.roles, '[]'::jsonb),
               'bank_accounts', (SELECT coalesce(jsonb_agg(b.account_alias ORDER BY b.account_alias), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.ledger_account_id=n.account_id),
               'history', (SELECT coalesce(jsonb_agg((h-'named_by') || jsonb_build_object('mine', (h->>'named_by')::uuid=me) ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(n.history) WITH ORDINALITY y(h, o)))
               ORDER BY n.account_code), '[]'::jsonb)) INTO result
      FROM api.account_names(p_subject, p_tenant, p_entity) n LEFT JOIN used u ON u.account_id=n.account_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_account_names(text, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_account_names(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_account_names(text, uuid, uuid, uuid) TO c10_app_writer;
