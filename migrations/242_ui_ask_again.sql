-- 242 (PROVISIONAL number; lane L4, C10-CONNECT). An approval that no longer counts is shown as what it is: ask again. Center K-195 (5), on the rule of 218 (K-185 (8)).
-- Read only: no table, grant, hold or registry row changes here, and no rule. Whether an approval counts is decided by 218 at the moment a command uses it; this says it before anybody presses.
--   THE GAP. After 218 an approval whose approver may no longer approve is refused. The lists that rest on an amount left such a request out, so it was gone without a word; the others still
--   showed it as approved and gave its review_id, and the command then answered approval_reviewer_no_longer_authorized.
--   THE STATE 'ASK_AGAIN', in place of APPROVED: approved, not used, and somebody whose vote it needs may not approve now, or its time is over (the command then
--   answers review_window_closed). Nothing can be finished with it (can_finish false, review_id null). The way on is a new request. A right that comes back makes it APPROVED again (K-195 (3)). A request that was used keeps its state: what is done stays done.
--   * api._ui_request_state (new, private): that one question, for every read.
--   * api._ui_open_requests: every list of the requests with an amount has it from here, for as long as the approval would have counted, and until somebody has asked again for the same.
--   * the home of a business: an approval that no longer counts is no step that is done; the step is to ask, as before the request.
--   * api.chart_definitions gets one column more, source_description: what was written when its paper was registered, for every row that has a paper (C10-SCREENS, 8092784665). Who may read it stays the same.
--   * Replaced: api._ui_open_requests (154), api.ui_account_roles (241), api.ui_bank_accounts (241), api.ui_business_options (165), api.ui_stock_documents (240), api.ui_opening_plan (241), api.ui_method_definitions (235), api.ui_b04_books (114), api.ui_b04_treasury (207), api.ui_my_requests (078), api.ui_review_subject (241), api._ui_business_steps (197), api.chart_definitions (222), api.ui_lots (239), api.ui_recipes (237), api.ui_work_orders (234).
-- K-3: the replaced bodies are checked by hash first. Renumbering: the file name, the '242' in the messages and 218 in the comments. Tests: tests/app-ask-again.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_open_requests(text,uuid,text)')) IS DISTINCT FROM '9d9e8ec9c7d194bb897bdb0a06e817dd92892c8c64990eded0d7e86c36cca03f' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api._ui_open_requests (154)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_account_roles(text,uuid,uuid,uuid)')) IS DISTINCT FROM '732294d73228f59a722a7298a1dd0b2e7d21b8d75d10addc08a03331dbd879f2' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_account_roles (241)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_bank_accounts(text,uuid,uuid,uuid)')) IS DISTINCT FROM 'ceaeb170749f1b324fd9dbbf0f3aae98470c98b69f5475def4d2f63cc7d57ceb' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_bank_accounts (241)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_business_options(text,uuid,uuid,uuid)')) IS DISTINCT FROM '0da1a8f953d28e015bf8716def264b7638114d04e4476d4baf699906b8ce9cc6' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_business_options (165)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM '983cb8fc068e5aa33c8c83e56b3ae4f3fd2d2aab45a627f1fa8969b91490599a' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_stock_documents (240)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_opening_plan(text,uuid,uuid,uuid)')) IS DISTINCT FROM '97882b8e147edaa3f859e18c1ea92a1b2dcf9ad083d36aec84b5087e6bee9d78' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_opening_plan (241)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_method_definitions(text,uuid,uuid,text)')) IS DISTINCT FROM '1f7064f707db0bccda075a7f2978cda3736684989e2e4d29635b66d8d49f9cca' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_method_definitions (235)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_books(text,uuid,uuid)')) IS DISTINCT FROM 'cd4433f07a88150082ce366703b36b3413a3f59226a920af65ebe369bbd36d68' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_b04_books (114)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_treasury(text,uuid,uuid)')) IS DISTINCT FROM '15d69600a29f50d588408017fcc7e5315d7a4912da60cbea1c0b9f61c293a24e' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_b04_treasury (207)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_my_requests(text,uuid,uuid)')) IS DISTINCT FROM '9210b26c8cbab1e3cb6622ade67515c614cc4b1525af8cd653040215b76244f2' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_my_requests (078)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_review_subject(text,uuid,uuid,uuid)')) IS DISTINCT FROM '75625daf967dc2260e44baec9fe29d1b17ffbf6f0665ee53e01cf04e9b8ee76a' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_review_subject (241)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_business_steps(uuid,uuid,uuid,uuid,boolean,jsonb)')) IS DISTINCT FROM '9bfd4ee8e9e4ecfc529c11850f95c99e7de78817646ae1513e581458566a1535' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api._ui_business_steps (197)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.chart_definitions(text,uuid,uuid,uuid)')) IS DISTINCT FROM '111be9ca713a799a5123e20be11275989d7bbc9b8e4d4aa8a60fff63dd835d7f' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.chart_definitions (222)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_lots(text,uuid,uuid,uuid)')) IS DISTINCT FROM '4bbc3eaefc1514ffddba5245008eef564408b574816a7e9922a8134c85d07739' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_lots (239)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_recipes(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '37732ec6f7af17a5d32bb420d0803ddac7344d50f7ab026bb37857ee35b18b92' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_recipes (237)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_work_orders(text,uuid,uuid,uuid,uuid,text)')) IS DISTINCT FROM '8ce460dd2f0f74868b197c680ba68520eb3b1eb44cb482fa1336b3f0bf984f54' THEN
        RAISE EXCEPTION '242 base differs from the reviewed body of api.ui_work_orders (234)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('pol.approvers_current(uuid,uuid,timestamptz)') IS NULL THEN RAISE EXCEPTION '242 requires 218' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api._ui_request_state(p_tenant uuid, p_request uuid, p_state text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_state IS DISTINCT FROM 'APPROVED' THEN p_state
                WHEN pol.approvers_current(p_tenant, p_request, clock_timestamp())
                 -- the two moments of api._adopt_request (164): the last one of the request itself, and how long an approval on the default route stands
                 AND NOT EXISTS (SELECT FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=p_request AND b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1' AND clock_timestamp()>=b.valid_until)
                 AND NOT EXISTS (SELECT FROM pol.approval_stage_assignment g JOIN pol.default_approval_route o ON o.tenant_id=p_tenant AND o.id=g.default_route_id WHERE g.tenant_id=p_tenant AND g.request_id=p_request
                      AND clock_timestamp() >= (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=p_request AND d.decision='APPROVE')
                                               + make_interval(mins => (o.parameters->>'expiry_minutes')::integer))
                 -- and an approval of the default route counts no more once the workspace adopted a setting (133, 164, 208: APPROVAL_ROUTE_SUPERSEDED)
                 AND NOT EXISTS (SELECT FROM pol.approval_stage_assignment g JOIN pol.action_request r ON r.tenant_id=p_tenant AND r.id=g.request_id WHERE g.tenant_id=p_tenant AND g.request_id=p_request
                      AND g.default_route_id IS NOT NULL AND NOT coalesce(pol.default_route_serves(p_tenant, r.scope_id, r.action_key, r.payload), false)) THEN p_state
                -- where a used approval is written down: the enforcement of an amount (035) and the five tables of 218
                WHEN EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.approval_request_id=p_request)
                  OR EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=p_request AND (
                         EXISTS (SELECT FROM pol.review_intent_consumption c WHERE c.tenant_id=p_tenant AND c.final_review_decision_id=d.id)
                      OR EXISTS (SELECT FROM pol.registered_definition c WHERE c.tenant_id=p_tenant AND c.approval_id=d.id)
                      OR EXISTS (SELECT FROM pol.policy_version c WHERE c.tenant_id=p_tenant AND c.publication_approval_id=d.id)
                      OR EXISTS (SELECT FROM sas.support_lifecycle_setting c WHERE c.tenant_id=p_tenant AND c.approval_id=d.id)
                      OR EXISTS (SELECT FROM org.locale_policy c WHERE c.tenant_id=p_tenant AND c.review_id=d.id))) THEN p_state
                ELSE 'ASK_AGAIN' END
$$;
ALTER FUNCTION api._ui_request_state(uuid, uuid, text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_request_state(uuid, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION api._ui_open_requests(p_subject text, p_tenant uuid, p_action text)
RETURNS TABLE (request_id uuid, state text, mine boolean, asked_at timestamptz, valid_until timestamptz, can_finish boolean, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE root uuid; me uuid; reads boolean := api._ui_may_vote(p_subject, p_tenant); at timestamptz := clock_timestamp(); rule record; mins integer;
BEGIN
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- the Owner reads what anybody asked; can_finish below stays with who holds the action (K-169)
    reads := reads OR coalesce(api._ui_owner_reads(p_subject, p_tenant, root), false);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT * INTO rule FROM pol.approval_rule_in_force(p_tenant, root, p_action, at);
    mins := (rule.parameters->>'expiry_minutes')::integer;
    RETURN QUERY
      SELECT r.id, api._ui_request_state(p_tenant, r.id, r.state), r.requested_by = me, r.created_at,
             CASE WHEN r.state = 'APPROVED' THEN (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = r.id AND d.decision = 'APPROVE')
                       + make_interval(mins => mins) ELSE b.valid_until END,
             -- 056 takes it from anybody who holds the action where the command asks for it, except from a person who approved it
             r.state = 'APPROVED' AND coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, me, mins, true, at), false)
               AND api._ui_may_finish(p_subject, p_tenant, p_action, x.document),
             x.document
        FROM pol.action_request r JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = r.id
        JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = r.id
       WHERE r.tenant_id = p_tenant AND r.scope_id = root AND r.action_key = p_action AND (r.requested_by = me OR reads)
         AND CASE WHEN r.state = 'APPROVED' THEN coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, r.requested_by, mins, true, at), false)
                       -- "ask again": for as long as it would have counted, and until somebody has asked again for the same
                       OR (api._ui_request_state(p_tenant, r.id, r.state) = 'ASK_AGAIN'
                           AND (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = r.id AND d.decision = 'APPROVE') + make_interval(mins => mins) > at
                           AND NOT EXISTS (SELECT FROM pol.action_request n JOIN pol.effect_subject y ON y.tenant_id = p_tenant AND y.request_id = n.id
                                WHERE n.tenant_id = p_tenant AND n.scope_id = root AND n.action_key = p_action AND n.created_at > r.created_at AND y.effect_digest = x.effect_digest
                                  AND n.state IN ('SUBMITTED','PENDING','APPROVED')))
                  ELSE r.state IN ('SUBMITTED','PENDING') AND b.valid_until > at END
         -- one digest is enforced once for ever (035): a second approval of the same effect leads nowhere after the first was used
         AND NOT EXISTS (SELECT FROM pol.effect_enforcement u WHERE u.tenant_id = p_tenant AND u.scope_id = root AND u.action_key = p_action AND u.effect_digest = x.effect_digest);
END $$;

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
        SELECT DISTINCT ON (q->>'business_id', q->>'role_key') q, r.id, api._ui_request_state(p_tenant, r.id, r.state) AS state, r.requested_by, r.created_at,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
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
        SELECT DISTINCT ON (q->>'account_alias') q, r.id, api._ui_request_state(p_tenant, r.id, r.state) AS state, r.requested_by, r.created_at,
               (SELECT v.valid_until FROM pol.review_intent_binding v WHERE v.tenant_id=p_tenant AND v.request_id=r.id) AS valid_until,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id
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

CREATE OR REPLACE FUNCTION api.ui_business_options(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; at timestamptz := statement_timestamp(); me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN
        PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'SetBusinessOption'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: options are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('options', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    WITH places AS (
        SELECT NULL::uuid AS business_id, NULL::text AS label
        UNION ALL SELECT b.id, b.name FROM org.business_entity be JOIN org.business b ON b.tenant_id=p_tenant AND b.id=be.business_id
                   WHERE be.tenant_id=p_tenant AND be.entity_id=p_entity AND be.association_period @> at
    ), asked AS (
        SELECT DISTINCT ON (q->>'business_id', q->>'option_key') q, r.id, api._ui_request_state(p_tenant, r.id, r.state) AS state, r.requested_by, r.created_at,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
         WHERE r.tenant_id=p_tenant AND r.action_key='SetBusinessOption' AND lower(q->>'entity_id')=p_entity::text
         ORDER BY q->>'business_id', q->>'option_key', r.created_at DESC, r.id)
    SELECT jsonb_build_object('entity_id', p_entity, 'as_of', at, 'currency', (SELECT e.base_currency FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity),
        'options', (SELECT coalesce(jsonb_agg(jsonb_build_object('option_key', d.option_key, 'value_kind', d.value_kind, 'default_value', d.default_value, 'none_allowed', d.none_allowed,
                        'loosens', d.loosens, 'place', d.place, 'purpose', d.purpose) ORDER BY d.option_key), '[]'::jsonb) FROM pol.option_definition d),
        -- for each option and place: the value in force and where it comes from (null = none), the revision to name in a change, and what waits for its day
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('option_key', d.option_key, 'business_id', p.business_id, 'business_label', p.label, 'value', f.value, 'source', f.source,
                    'revision', coalesce((SELECT max(x.revision) FROM pol.option_value x WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity AND x.business_id IS NOT DISTINCT FROM p.business_id AND x.option_key=d.option_key), 0),
                    'waiting', (SELECT coalesce(jsonb_agg(jsonb_build_object('mode', x.mode, 'value', x.value, 'effective_from', x.effective_from, 'reason', x.reason) ORDER BY x.effective_from), '[]'::jsonb)
                                  FROM pol.option_value x WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity AND x.business_id IS NOT DISTINCT FROM p.business_id AND x.option_key=d.option_key AND x.effective_from>at
                                   AND NOT EXISTS (SELECT FROM pol.option_value y WHERE y.tenant_id=p_tenant AND y.entity_id=p_entity AND y.business_id IS NOT DISTINCT FROM x.business_id AND y.option_key=x.option_key
                                                    AND y.revision>x.revision AND y.effective_from<=x.effective_from)))
                    ORDER BY d.option_key, p.business_id IS NOT NULL, p.label, p.business_id), '[]'::jsonb)
                   FROM pol.option_definition d JOIN places p ON d.place='BOTH' OR (d.place='BUSINESS')=(p.business_id IS NOT NULL)
                   CROSS JOIN LATERAL pol.option_in_force(p_tenant, p_entity, p.business_id, d.option_key, at) f),
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                        'asked', k.q) ORDER BY k.created_at DESC, k.id), '[]'::jsonb) FROM asked k WHERE k.state<>'ADOPTED')) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_stock_documents(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); as_of_time timestamptz := coalesce(p_as_of, statement_timestamp()); place iam.scope_registry;
        is_owner boolean; ok boolean; a text; me uuid; only_entity uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); ok := is_owner;
    IF NOT ok THEN
        FOREACH a IN ARRAY CASE p_report WHEN 'receipts' THEN ARRAY['RecordReceiptEvidence'] ELSE ARRAY['ReverseStockMovement','ReviewAction'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('receipts','stock_movements') THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- A movement is reversed by authority at the tenant root (123), so only there does that authority read the list.
    IF NOT is_owner AND p_report='stock_movements' AND place.scope_kind<>'TENANT' THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: stock documents are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid stock document request' USING ERRCODE='22023'; END IF;
    -- A catalog probe names no business. It proves authority and reads nothing.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', as_of_time, 'complete', false, 'rows', '[]'::jsonb); END IF;
    -- R-08 grants do not inherit: who receives goods selects exactly the business or the site his grant names. The root reads any business.
    IF NOT is_owner AND place.scope_kind<>'TENANT' AND place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business) OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    only_entity := place.entity_id;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;

    -- One statement, one snapshot; newest first, 500 rows a page.
    WITH places AS MATERIALIZED (
        SELECT l.id, l.location_code, s.id AS site_id, s.name AS site_name FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
         WHERE l.tenant_id=p_tenant AND s.business_id=p_business AND (p_site IS NULL OR s.id=p_site)
    ), moved AS MATERIALIZED (
        SELECT m.id, m.occurrence_id, m.movement_slot, m.qty, m.uom_id, m.original_movement_id, m.occurred_at, m.created_at, k.item_id, k.location_id, k.id AS account_id,
               k.title_entity_id AS entity_id, m.to_account_id IS NOT NULL AS goes_in, o.origin_namespace, o.origin_id
          -- every admitted movement has one place; one between two places would be a row at the place it goes to
          FROM inv.movement m JOIN inv.stock_account k ON k.tenant_id=p_tenant AND k.id=coalesce(m.to_account_id, m.from_account_id) JOIN places p ON p.id=k.location_id
          JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=m.occurrence_id
         WHERE m.tenant_id=p_tenant AND m.created_at<=as_of_time
    ), undone AS MATERIALIZED (SELECT v.original_movement_id AS id, v.created_at FROM moved v WHERE v.original_movement_id IS NOT NULL
    ), asked AS MATERIALIZED (
        SELECT DISTINCT ON (r.payload->'requested_payload'->>'movement_id') r.payload->'requested_payload'->>'movement_id' AS movement_id, r.id, api._ui_request_state(p_tenant, r.id, r.state) AS state, r.requested_by, r.created_at,
               r.payload->'requested_payload'->>'reason' AS reason, r.payload->'requested_payload'->>'evidence_id' AS evidence_id,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r WHERE p_report='stock_movements' AND r.tenant_id=p_tenant AND r.action_key='ReverseStockMovement'
         ORDER BY r.payload->'requested_payload'->>'movement_id', r.created_at DESC, r.id
    ), receipts AS MATERIALIZED (
        SELECT h.*, row_number() OVER (PARTITION BY h.po_id ORDER BY h.created_at, h.id) AS nth FROM pur.receipt_evidence h
         WHERE p_report='receipts' AND h.tenant_id=p_tenant AND h.created_at<=as_of_time
    ), lines AS (
        SELECT h.id AS doc_id, g.id AS row_id, g.line_no, h.actual_at AS happened, h.created_at, p.site_id, p.site_name, w.entity_id, w.supplier_id, p.location_code, pl.item_id,
               g.uom_id, g.qty_received AS qty, g.condition, w.id AS po_id, w.order_code, h.nth, convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no' AS note_no,
               m.id AS movement_id, u.created_at AS undone_at, NULL::text AS source, NULL::boolean AS goes_in, NULL::uuid AS original_id, NULL::uuid AS evidence_id, NULL::text AS reason, NULL::uuid AS account_id
          FROM receipts h JOIN pur.receipt_line g ON g.tenant_id=p_tenant AND g.parent_id=h.id JOIN places p ON p.id=g.location_id
          JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=h.po_id JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id
          JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=h.evidence_ref
          LEFT JOIN moved m ON m.occurrence_id=h.occurrence_id AND m.movement_slot='pur.receipt_line:'||g.line_no
          LEFT JOIN undone u ON u.id=m.id
        UNION ALL
        SELECT m.id, m.id, 0, m.occurred_at, m.created_at, p.site_id, p.site_name, m.entity_id, NULL, p.location_code, m.item_id, m.uom_id, m.qty, t.disposition_kind, NULL, NULL, NULL,
               coalesce(z.sheet_no, t.sheet_no, cs.sheet_no), m.id, u.created_at, m.origin_namespace, m.goes_in, m.original_movement_id,
               coalesce(h.evidence_ref, b.artifact_id, z.evidence_id, t.evidence_id, cs.evidence_id), coalesce(t.reason, ca.reason), m.account_id
          FROM moved m JOIN places p ON p.id=m.location_id LEFT JOIN undone u ON u.id=m.id
          LEFT JOIN pur.receipt_evidence h ON h.tenant_id=p_tenant AND h.occurrence_id=m.occurrence_id
          LEFT JOIN mdm.opening_batch b ON b.tenant_id=p_tenant AND m.origin_namespace='mdm.opening_posting' AND b.id::text=m.origin_id
          LEFT JOIN inv.stock_issue z ON z.tenant_id=p_tenant AND z.occurrence_id=m.occurrence_id
          LEFT JOIN inv.disposition t ON t.tenant_id=p_tenant AND t.occurrence_id=m.occurrence_id
          LEFT JOIN inv.count_adjustment ca ON ca.tenant_id=p_tenant AND ca.occurrence_id=m.occurrence_id
          LEFT JOIN inv.count_session cs ON cs.tenant_id=p_tenant AND cs.id=ca.count_id
         WHERE p_report='stock_movements'
    ), numbered AS (
        SELECT l.*, row_number() OVER (ORDER BY l.created_at DESC, l.doc_id, l.line_no) AS n FROM lines l WHERE only_entity IS NULL OR l.entity_id=only_entity
    ), basis AS (
        SELECT count(*) AS total, encode(sha256(convert_to(jsonb_build_array(p_tenant, p_scope, p_business, p_site, p_report, extract(epoch FROM as_of_time),
                 string_agg(row_id::text||':'||(undone_at IS NOT NULL)::text, ',' ORDER BY n))::text, 'UTF8')), 'hex') AS fingerprint FROM numbered
    )
    SELECT jsonb_build_object('as_of', as_of_time, 'page', p_page, 'snapshot', (SELECT fingerprint FROM basis),
        'next_page', CASE WHEN (SELECT total FROM basis)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END, 'complete', p_page=0 AND (SELECT total FROM basis)<=500,
        'business_id', p_business, 'site_id', p_site, 'rows', coalesce(jsonb_agg(jsonb_build_object('business_id', p_business, 'site_id', x.site_id, 'site_label', x.site_name,
            'location_code', x.location_code, 'item_id', x.item_id, 'item_label', i.name, 'unit', u.unit_code, 'quantity', trim_scale(x.qty)::text, 'entity_label', e.legal_name,
            'movement_id', x.movement_id, 'reversed_at', x.undone_at)
          || CASE WHEN p_report='receipts' THEN jsonb_build_object('receipt_id', x.doc_id, 'line_no', x.line_no, 'document_label', x.order_code||' / '||x.nth, 'note_no', x.note_no,
               'received_on', to_char(x.happened AT TIME ZONE api._ui_time_zone(p_tenant, p_business, x.happened),'YYYY-MM-DD'), 'received_at', x.happened,
               'recorded_at', x.created_at, 'po_id', x.po_id, 'order_code', x.order_code, 'supplier_label', y.name, 'condition', x.condition)
             ELSE jsonb_build_object('occurred_at', x.happened, 'recorded_at', x.created_at, 'direction', CASE WHEN x.goes_in THEN 'IN' ELSE 'OUT' END,
               'source', CASE WHEN x.source='pur.receipt_evidence' AND NOT x.goes_in THEN 'COUNT' ELSE CASE x.source WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIPT' WHEN 'inv.movement_reversal' THEN 'REVERSAL'
                  WHEN 'inv.stock_issue' THEN 'ISSUE' WHEN 'inv.disposition' THEN 'WASTE' WHEN 'inv.count_adjustment' THEN 'COUNT' ELSE 'OTHER' END END,
               'sheet_no', x.note_no, 'waste_kind', x.condition, 'reason', x.reason,
               'reverses_id', x.original_id, 'evidence_id', x.evidence_id,
               -- counted since: the books stand on the count, so the engine takes nothing older back (231)
               'counted_after', c.after, 'can_reverse', x.undone_at IS NULL AND NOT c.after AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text
      LEFT JOIN LATERAL (SELECT api._stock_counted_after(p_tenant, x.account_id, x.happened) AS after WHERE p_report='stock_movements') c ON true
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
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
                'approval', (SELECT jsonb_build_object('request_id', r.id, 'state', api._ui_request_state(p_tenant, r.id, r.state), 'mine', r.requested_by = me, 'asked_at', r.created_at,
                                 'review_id', (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE'
                                                AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1))
                               FROM pol.action_request r
                              WHERE r.tenant_id=p_tenant AND r.action_key='ApproveOpening' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                              ORDER BY r.created_at DESC, r.id LIMIT 1));
        END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_method_definitions(p_subject text, p_tenant uuid, p_scope uuid, p_action text)
RETURNS TABLE (kind text, id uuid, action_key text, version_key text, handler_key text, schema_version text, state text, digest text, environment text,
               intent_id uuid, approval_id uuid, valid_from timestamptz, valid_to timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean; a text; m record; at timestamptz; h pol.capability_handler_schema; rel uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['RegisterRuleDefinition','RecordEvidence'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN   -- a member of this workspace who holds one of the two platform actions sees what they review or register
        SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
        ok := m.principal_id IS NOT NULL AND m.root_id = p_scope AND (EXISTS (SELECT FROM api._platform_authority(p_subject, 'ReviewCapabilityRegistration'))
              OR EXISTS (SELECT FROM api._platform_authority(p_subject, 'RegisterCapability')));
    END IF;
    IF ok IS NOT TRUE THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    -- no action named: the valuation of the stock, as before. Each action has one schema (053)
    SELECT * INTO h FROM pol.capability_handler_schema x WHERE CASE WHEN p_action IS NULL THEN x.schema_version = pol.stock_valuation_schema() ELSE x.action_key = p_action END;
    IF NOT FOUND THEN RAISE EXCEPTION 'method_action_unknown' USING ERRCODE='22023'; END IF;
    rel := aud.activation_release(p_tenant);
    RETURN QUERY
      WITH def AS (
        SELECT d.* FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version=h.schema_version),
      proof AS (
        SELECT e.id, e.environment, e.created_at, api._capability_request_digest(h.action_key, h.handler_key, h.schema_version, '{}'::uuid[], e.id, p_tenant)::text AS dg
          FROM aud.evidence_receipt e WHERE e.tenant_id=p_tenant AND e.release_identity_id=rel AND pro.is_release_pass(p_tenant, e.id, rel)
           -- a proof that rests on the paper of another method is not a proof of this one
           AND NOT EXISTS (SELECT FROM ops.artifact_provenance pv JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.provenance_id)=(pv.tenant_id,pv.id)
                JOIN ops.evidence_intent it ON (it.tenant_id,it.id)=(ts.tenant_id,ts.rule_definition_intent_id)
                WHERE pv.tenant_id=p_tenant AND pv.artifact_id=e.artifact_ref AND it.intent_kind='RULE_DEFINITION' AND it.target_key='method_version_ref'
                  AND left(it.version_key, char_length(h.action_key)+1)<>h.action_key||'/'))
      SELECT 'SCHEMA'::text, NULL::uuid, h.action_key,
             h.action_key||'/'||(1+coalesce((SELECT max(substr(d.version_key, char_length(h.action_key)+2)::integer) FROM def d), 0))::text,
             h.handler_key, h.schema_version, pol.capability_reconciliation(h.action_key), NULL::text, NULL::text, NULL::uuid, NULL::uuid, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz
      UNION ALL
      SELECT 'PAPER', ar.id, h.action_key, it.version_key, NULL, h.schema_version,
             CASE WHEN EXISTS (SELECT FROM def d WHERE d.version_key=it.version_key) THEN 'REGISTERED' WHEN it.expires_at<=at THEN 'EXPIRED' ELSE 'READY' END,
             ar.content_hash::text, NULL, it.id, NULL, NULL, it.expires_at, ar.created_at
        FROM ops.evidence_intent it JOIN ops.artifact_typed_subject ts ON (ts.tenant_id,ts.rule_definition_intent_id)=(it.tenant_id,it.id)
        JOIN ops.artifact_provenance pv ON (pv.tenant_id,pv.id)=(ts.tenant_id,ts.provenance_id) JOIN ops.evidence_artifact ar ON (ar.tenant_id,ar.id)=(pv.tenant_id,pv.artifact_id)
       WHERE it.tenant_id=p_tenant AND it.scope_id=p_scope AND it.intent_kind='RULE_DEFINITION' AND it.target_key='method_version_ref'
         AND left(it.version_key, char_length(h.action_key)+1)=h.action_key||'/'
      UNION ALL
      SELECT 'RELEASE', r.id, NULL, r.release_key, NULL, NULL, 'CURRENT', NULL, r.environment, NULL, NULL, NULL, NULL, r.created_at
        FROM aud.release_identity r WHERE r.tenant_id=p_tenant AND r.id=rel
      UNION ALL
      SELECT 'PROOF', p.id, h.action_key, NULL, h.handler_key, h.schema_version, 'PASS', p.dg, p.environment, NULL, NULL, NULL, NULL, p.created_at FROM proof p
      UNION ALL
      SELECT 'REVIEW', v.id, h.action_key, NULL, NULL, NULL, v.decision, v.request_digest::text, NULL, NULL, NULL, v.reviewed_at, v.valid_until, v.reviewed_at
        FROM pol.capability_registration_review v WHERE v.request_digest::text IN (SELECT p.dg FROM proof p)
      UNION ALL
      SELECT 'REQUEST', q.id, q.payload->>'action_key', q.payload->>'version_key', NULL, q.payload->>'schema_version', api._ui_request_state(p_tenant, q.id, q.state), q.payload->>'definition_hash', NULL, (q.payload->>'evidence_intent_id')::uuid,
             CASE WHEN api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON (y.tenant_id,y.id)=(d.tenant_id,d.approval_id)
                                                           WHERE d.tenant_id=p_tenant AND y.request_id=q.id)
                  THEN (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id=p_tenant AND y.request_id=q.id AND y.decision='APPROVE' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) END,
             NULL, b.valid_until, q.created_at
        FROM pol.action_request q JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(q.tenant_id,q.id)
       WHERE q.tenant_id=p_tenant AND q.scope_id=p_scope AND q.action_key='RegisterRuleDefinition' AND q.payload->>'family_key'='method_version_ref'
         AND q.payload->>'schema_version'=h.schema_version
      UNION ALL
      SELECT 'DEFINITION', d.id, h.action_key, d.version_key, NULL, d.schema_version,
             CASE WHEN d.effective_from>at THEN 'FUTURE' WHEN d.effective_to<=at THEN 'ENDED' ELSE 'IN_FORCE' END, d.definition_hash::text, NULL, NULL, d.approval_id, d.effective_from, d.effective_to, NULL
        FROM def d
      ORDER BY 1, 14 DESC NULLS LAST, 12 DESC LIMIT 500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.ui_b04_books(p_subject text, p_tenant uuid, p_scope uuid)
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
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['DefineFiscalPeriod','PublishChartOfAccounts'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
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
             NULL::text, r.action_key, api._ui_request_state(p_tenant, r.id, r.state), NULL::text, NULL::text,
             CASE WHEN jsonb_typeof(r.payload->'requested_payload'->'revision')='number' THEN (r.payload->'requested_payload'->>'revision')::bigint END,
             NULL::integer, r.payload->'requested_payload'->>'starts_on', r.payload->'requested_payload'->>'ends_on',
             r.payload->'requested_payload'->>'effective_from',
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state) IN ('APPROVED','ADOPTED')
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             r.state='ADOPTED', r.requested_by = me, r.version, NULL::timestamptz, NULL::timestamptz, r.created_at
        FROM pol.action_request r
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('DefineFiscalPeriod','PublishChartOfAccounts') AND r.payload->>'family_key'='NONMONETARY_REQUEST'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.ui_b04_treasury(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, entity_id uuid, period_id uuid, budget_envelope_id uuid, party_id uuid, label text, purpose_key text,
               amount text, remaining text, currency text, version bigint, state text, is_current boolean, open_amount text, headroom text,
               action_key text, review_id uuid, used boolean, mine boolean, valid_from timestamptz, valid_to timestamptz, expires_at timestamptz,
               created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'ENTITY'::text, l.id, l.id, NULL::uuid, NULL::uuid, NULL::uuid, l.legal_name, NULL::text, NULL::text, NULL::text, l.base_currency::text,
             NULL::bigint, l.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz,
             NULL::timestamptz, NULL::timestamptz, l.created_at
        FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.state='ACTIVE';
    RETURN QUERY
      SELECT 'PERIOD'::text, f.id, f.entity_id, f.id, NULL::uuid, NULL::uuid, f.starts_on::text || ' – ' || f.ends_on::text, NULL::text, NULL::text, NULL::text,
             NULL::text, f.version, f.state, NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, f.created_at
        FROM fin.fiscal_period f WHERE f.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'BUDGET'::text, b.id, b.entity_id, b.period_id, b.id, NULL::uuid,
             l.legal_name || ' · ' || f.starts_on::text || ' – ' || f.ends_on::text || ' · ' || b.purpose_key, b.purpose_key,
             trim_scale(b.approved_amount)::text, NULL::text, b.currency::text, b.version, b.state, cur.is_current,
             trim_scale(o.open)::text, trim_scale(b.approved_amount - o.open)::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean,
             NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, b.created_at
        FROM tre.budget_envelope b
        JOIN org.legal_entity l ON (l.tenant_id, l.id) = (b.tenant_id, b.entity_id)
        JOIN fin.fiscal_period f ON (f.tenant_id, f.id) = (b.tenant_id, b.period_id)
        CROSS JOIN LATERAL (SELECT NOT EXISTS (SELECT FROM tre.budget_envelope y WHERE (y.tenant_id, y.entity_id, y.period_id, y.purpose_key)
                 = (b.tenant_id, b.entity_id, b.period_id, b.purpose_key) AND y.version > b.version) AS is_current) cur
        CROSS JOIN LATERAL (SELECT tre.open_commitments(p_tenant, b.entity_id, b.period_id, b.purpose_key) AS open) o
       WHERE b.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'COMMITMENT'::text, c.id, c.entity_id, NULL::uuid, ev.budget_envelope_id, NULL::uuid,
             coalesce((SELECT b.purpose_key || ' · v' || b.version FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=c.purpose_ref), c.purpose_ref_kind),
             NULL::text, trim_scale(c.amount)::text, trim_scale(tre.commitment_remaining(p_tenant, c.id))::text, c.currency::text, c.version, c.state,
             NULL::boolean, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::boolean, NULL::boolean, NULL::timestamptz, NULL::timestamptz,
             c.expires_at, c.created_at
        FROM tre.spend_commitment c
        CROSS JOIN LATERAL (SELECT e.budget_envelope_id FROM tre.commitment_event e WHERE e.tenant_id=p_tenant AND e.commitment_id=c.id
                             ORDER BY e.event_ordinal LIMIT 1) ev
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'CREDIT'::text, c.id, NULL::uuid, NULL::uuid, NULL::uuid, c.party_id, p.name, NULL::text, trim_scale(c.credit_limit)::text, NULL::text,
             c.currency, c.version, c.state, NULL::boolean, NULL::text, NULL::text, NULL::text, c.review_id, NULL::boolean, NULL::boolean,
             c.valid_from, c.valid_to, NULL::timestamptz, c.created_at
        FROM tre.credit_policy c JOIN mdm.party p ON (p.tenant_id, p.id) = (c.tenant_id, c.party_id)
       WHERE c.tenant_id=p_tenant;
    RETURN QUERY
      SELECT 'APPROVAL'::text, r.id, (x.document->>'entity_id')::uuid, (x.document->>'period_id')::uuid, (x.document->>'budget_envelope_id')::uuid,
             (x.document->>'party_id')::uuid, NULL::text, x.document->>'purpose_key', r.payload->>'amount', NULL::text,
             r.payload->>'currency', r.version, api._ui_request_state(p_tenant, r.id, r.state), NULL::boolean, NULL::text, NULL::text, r.action_key,
             (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED'
               ORDER BY d.reviewed_at DESC, d.id LIMIT 1),
             EXISTS (SELECT FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.approval_request_id=r.id),
             r.requested_by = me, (x.document->>'valid_from')::timestamptz, (x.document->>'valid_to')::timestamptz, (x.document->>'expires_at')::timestamptz, r.created_at
        FROM pol.action_request r LEFT JOIN pol.effect_subject x ON x.tenant_id=r.tenant_id AND x.request_id=r.id      -- what was asked (134)
       WHERE r.tenant_id=p_tenant AND r.action_key IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy') AND r.payload ? 'effect_digest'
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.ui_my_requests(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, action_key text, amount text, currency text, state text, version bigint, approvals integer, required integer,
               valid_until timestamptz, window_passed boolean, can_withdraw boolean, decision_reason text, reason text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m record; at timestamptz; may_expire boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    IF m.principal_id IS NULL OR m.root_id<>p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    may_expire := (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, 'TransitionRequest') f)
                  IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT');
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH req AS (
        SELECT r.*, b.valid_until AS until, b.id AS binding_id,
               (b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1' AND b.mode='APPLY_AFTER_REVIEW') AS typed,
               EXISTS (SELECT FROM pol.review_intent_consumption c WHERE (c.tenant_id,c.binding_id)=(p_tenant,b.id)) AS used
          FROM pol.action_request r
          LEFT JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(p_tenant,r.id)
         WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope),
      open AS (
        SELECT q.*, (q.binding_id IS NOT NULL AND q.state<>'ADOPTED' AND NOT q.used
                     AND (q.state IN ('SUBMITTED','PENDING') OR (q.state='APPROVED' AND coalesce(q.typed,false)))) AS movable
          FROM req q)
      SELECT CASE WHEN o.requested_by=m.principal_id THEN 'MINE' ELSE 'LAPSED' END::text, o.id, o.action_key,
             o.payload->>'amount', o.payload->>'currency', api._ui_request_state(p_tenant, o.id, o.state), o.version,
             (SELECT count(*)::integer FROM pol.review_decision d JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.id)=(d.tenant_id,d.stage_assignment_id)
               WHERE d.tenant_id=p_tenant AND d.request_id=o.id AND d.decision='APPROVE'
                 AND s.id=(SELECT s2.id FROM pol.approval_stage_assignment s2 WHERE (s2.tenant_id,s2.request_id)=(p_tenant,o.id)
                           ORDER BY (s2.state='PENDING') DESC, s2.stage_order DESC LIMIT 1)),
             (SELECT s2.required_reviewer_count::integer FROM pol.approval_stage_assignment s2 WHERE (s2.tenant_id,s2.request_id)=(p_tenant,o.id)
               ORDER BY (s2.state='PENDING') DESC, s2.stage_order DESC LIMIT 1),
             o.until, (o.until IS NOT NULL AND at>=o.until), (o.requested_by=m.principal_id AND o.movable),
             (SELECT d.reason FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=o.id AND d.decision IN ('RETURN','REJECT')
               ORDER BY d.reviewed_at DESC LIMIT 1),
             CASE WHEN o.requested_by=m.principal_id AND o.payload->>'family_key'='NONMONETARY_REQUEST' THEN o.payload->>'reason' END,
             o.created_at
        FROM open o
       WHERE o.requested_by=m.principal_id
          OR (may_expire AND o.movable AND o.until IS NOT NULL AND at>=o.until)
       ORDER BY o.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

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
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', api._ui_request_state(p_tenant, r.id, r.state), 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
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

CREATE OR REPLACE FUNCTION api._ui_business_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_owner boolean, p_open jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    keys constant text[] := ARRAY['price_rule','opening','order','receipt','bill','payment','books'];
    at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); leaf uuid := api._entity_scope(p_tenant, p_entity);
    has boolean[]; shops uuid[]; h pol.capability_handler_schema; rel uuid; r record; b mdm.opening_batch; plan jsonb; stager uuid; x uuid; msg text;
    n integer; st text; job text; op text; acts text[]; places uuid[]; never uuid[]; one_only uuid; platform text; later text; why text; starts timestamptz;
    can uuid[]; next_ones uuid[]; best uuid; step jsonb; result jsonb := '[]';
BEGIN
    shops := ARRAY(SELECT g.id FROM org.site s JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.scope_kind='SITE' AND g.site_id=s.id AND g.valid_from<=at AND (g.valid_to IS NULL OR at<g.valid_to)
                    WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND org.site_state(p_tenant, s.id, at)='ACTIVE' ORDER BY s.name, s.id);
    -- what stands: a movement, a bill or a payment that was taken back does not count
    WITH here AS (SELECT a.id FROM inv.stock_account a JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                   WHERE a.tenant_id=p_tenant AND s.business_id=p_business),
    came AS MATERIALIZED (SELECT m.occurrence_id FROM inv.movement m JOIN here a ON a.id=m.to_account_id
                   WHERE m.tenant_id=p_tenant AND m.original_movement_id IS NULL AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=m.id)),
    bills AS MATERIALIZED (SELECT i.id FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id
                   WHERE i.tenant_id=p_tenant AND l.business_id=p_business AND l.credit_base>0
                     AND EXISTS (SELECT FROM pur.invoice_match m WHERE m.tenant_id=p_tenant AND m.occurrence_id=j.occurrence_id AND m.state='MATCHED')
                     AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL))
    SELECT ARRAY[pol.stock_valuation_method(p_tenant, at) IS NOT NULL,
                 EXISTS (SELECT FROM came c JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=c.occurrence_id WHERE o.origin_namespace='mdm.opening_posting'),
                 EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity),
                 EXISTS (SELECT FROM came c JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.occurrence_id=c.occurrence_id),
                 EXISTS (SELECT FROM bills),
                 coalesce((SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o JOIN bills y ON y.id=o.open_item_id WHERE o.tenant_id=p_tenant), 0)>0,
                 EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.business_id=p_business)] INTO has;

    FOR n IN 1..7 LOOP
        st := NULL; job := NULL; op := NULL; acts := NULL; places := NULL; never := '{}'; one_only := NULL; platform := NULL; later := NULL; why := NULL; starts := NULL;
        IF has[n] THEN st := 'DONE';
        ELSIF n=1 THEN
            SELECT * INTO h FROM pol.capability_handler_schema c WHERE c.schema_version=pol.stock_valuation_schema();
            SELECT min(d.effective_from) INTO starts FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version=h.schema_version AND d.effective_from>at;
            IF starts IS NOT NULL THEN st := 'WAITING'; job := 'START';
            ELSIF pol.capability_reconciliation(h.action_key)='RECONCILED' THEN
                -- the open request of the rule; an approval that 133 would refuse now (used, its paper run out, its route replaced) is none
                SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=q.id) AS voted INTO r
                  FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
                 WHERE q.tenant_id=p_tenant AND q.scope_id=root AND q.action_key='RegisterRuleDefinition' AND q.payload->>'family_key'='method_version_ref' AND q.payload->>'schema_version'=h.schema_version
                   AND EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.id::text=q.payload->>'evidence_intent_id' AND i.expires_at>at)
                   AND CASE WHEN q.state='APPROVED' THEN api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON y.tenant_id=p_tenant AND y.id=d.approval_id WHERE d.tenant_id=p_tenant AND y.request_id=q.id)
                                 AND (pol.default_route_serves(p_tenant, root, 'RegisterRuleDefinition', q.payload)
                                      OR NOT EXISTS (SELECT FROM pol.approval_stage_assignment g WHERE g.tenant_id=p_tenant AND g.request_id=q.id AND g.default_route_id IS NOT NULL))
                            ELSE q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at END
                 ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
                IF r.id IS NULL THEN job := 'REQUEST'; op := 'request_method_definition'; acts := ARRAY['RegisterRuleDefinition','OpenEvidenceIntent','RegisterRuleDefinitionEvidence']; places := ARRAY[root,root,root];
                ELSIF r.approved THEN job := 'REGISTER'; op := 'register_method_definition'; acts := ARRAY['RegisterRuleDefinition']; places := ARRAY[root]; one_only := r.requested_by;
                ELSE job := 'REVIEW'; never := r.requested_by || r.voted; END IF;
            ELSE
                rel := aud.activation_release(p_tenant);
                -- the newest proof of this release, a reviewed one first
                SELECT e.id, y.reviewer_id INTO r FROM aud.evidence_receipt e
                  LEFT JOIN LATERAL (SELECT v.reviewer_id FROM pol.capability_registration_review v WHERE v.decision='APPROVE' AND v.valid_until>at
                        AND v.request_digest=api._capability_request_digest(h.action_key, h.handler_key, h.schema_version, '{}'::uuid[], e.id, p_tenant) ORDER BY v.reviewed_at DESC LIMIT 1) y ON true
                 WHERE e.tenant_id=p_tenant AND e.release_identity_id=rel AND pro.is_release_pass(p_tenant, e.id, rel) ORDER BY (y.reviewer_id IS NOT NULL) DESC, e.created_at DESC, e.id LIMIT 1;
                IF rel IS NULL THEN st := 'HELD'; why := 'RELEASE_RECORD_MISSING';
                ELSIF pol.capability_reconciliation(h.action_key)='DRIFT' THEN st := 'HELD'; why := 'CAPABILITY_DRIFT';
                -- one person writes the paper, records the proof, asks for the rule and registers it: 133 lets only who asked register
                ELSIF r.id IS NULL THEN job := 'PROOF'; op := 'record_release_evidence'; acts := ARRAY['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition']; places := ARRAY[root,root,root,root];
                ELSIF r.reviewer_id IS NULL THEN job := 'PROOF_REVIEW'; op := 'review_capability_registration'; platform := 'ReviewCapabilityRegistration';
                ELSE job := 'PROOF_REGISTER'; op := 'register_capability'; platform := 'RegisterCapability'; never := ARRAY[r.reviewer_id]; END IF;
            END IF;
        ELSIF n=2 THEN
            IF NOT has[1] THEN st := 'LATER'; later := keys[1];
            ELSE
                plan := NULL; stager := NULL;
                SELECT y.* INTO b FROM mdm.opening_batch y WHERE y.tenant_id=p_tenant AND y.entity_id=p_entity AND y.state='VALIDATED'
                   AND NOT EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id)=(p_tenant, 'mdm.opening_posting', y.id::text)) ORDER BY y.created_at DESC, y.id LIMIT 1;
                IF b.id IS NOT NULL THEN
                    BEGIN plan := api._opening_posting_plan(p_tenant, b.id);
                    EXCEPTION WHEN SQLSTATE '23503' OR SQLSTATE '23514' OR SQLSTATE '55000' THEN   -- the plan's own named refusal, as in api.ui_opening_plan (126)
                        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; why := coalesce(substring(msg FROM '^HELD: ([A-Z][A-Z0-9_]{2,80}):'), msg);
                    END;
                    PERFORM api._aud_context(p_tenant);
                    IF NOT EXISTS (SELECT FROM jsonb_array_elements(plan->'lines') l WHERE l->>'business_id'=p_business::text) THEN plan := NULL; END IF;   -- another business of the entity
                END IF;
                IF plan IS NULL THEN job := 'STAGE'; op := 'stage_opening_r1'; acts := ARRAY['StageOpeningR1','OpenEvidenceIntent','RegisterOpeningSourceEvidence']; places := ARRAY[leaf,leaf,leaf];
                ELSE
                    SELECT o.actor_id INTO stager FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id)=(p_tenant, 'mdm.opening_batch', b.id::text);
                    SELECT * INTO r FROM jsonb_to_recordset(p_open->'ApproveOpening') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) WHERE q.effect_digest=plan->>'effect_digest' ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
                    acts := ARRAY['ApproveOpening']; places := ARRAY[root]; never := ARRAY[stager];
                    IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_opening_approval';
                    ELSIF r.approved THEN job := 'FINISH'; op := 'approve_opening'; never := never || r.voted;
                    ELSE job := 'REVIEW'; never := never || r.asked_by || r.voted; END IF;
                END IF;
            END IF;
        ELSIF n=3 THEN
            SELECT * INTO r FROM jsonb_to_recordset(p_open->'AuthorizePurchase') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) WHERE lower(q.document->>'entity_id')=p_entity::text ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
            acts := ARRAY['AuthorizePurchase']; places := ARRAY[root];
            IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_purchase_approval';
            ELSIF r.approved THEN job := 'FINISH'; op := 'b04_authorize_purchase'; never := r.voted;
            ELSE job := 'REVIEW'; never := r.asked_by || r.voted; END IF;
        ELSIF n=4 THEN
            IF NOT has[1] THEN st := 'LATER'; later := keys[1];      -- goods without a price rule have no cost: the receipt is held
            ELSIF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED')) THEN st := 'LATER'; later := keys[3];
            ELSIF cardinality(shops)=0 THEN st := 'HELD'; why := 'NO_OPEN_SITE';
            ELSE
                -- a delivery note of an open order that no receipt has used yet
                SELECT v.scope_id INTO x FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                 WHERE v.tenant_id=p_tenant AND v.kind='GOODS_RECEIPT_NOTE' AND v.scope_id = ANY (shops) AND NOT EXISTS (SELECT FROM pur.receipt_evidence e WHERE e.tenant_id=p_tenant AND e.evidence_ref=v.artifact_id)
                   AND EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED') AND o.id::text=convert_from(f.object_bytes, 'UTF8')::jsonb->>'po_id')
                 ORDER BY f.created_at DESC, v.artifact_id LIMIT 1;
                IF x IS NOT NULL THEN job := 'RECORD'; op := 'b04_record_receipt_evidence'; acts := ARRAY['RecordReceiptEvidence']; places := ARRAY[x];
                ELSE
                    job := 'NOTE'; op := 'open_delivery_note'; acts := ARRAY['RecordReceiptEvidence','OpenEvidenceIntent','RegisterGoodsReceiptEvidence'];
                    -- the site where I can, else one where somebody can, else the first
                    SELECT ARRAY[s.id,s.id,s.id] INTO places FROM unnest(shops) WITH ORDINALITY s(id, o) CROSS JOIN LATERAL api._ui_who_can(p_tenant, acts, ARRAY[s.id,s.id,s.id], NULL, NULL) w(people)
                     ORDER BY p_me = ANY (w.people) DESC, cardinality(w.people)>0 DESC, s.o LIMIT 1;
                END IF;
            END IF;
        ELSIF n=5 THEN
            IF NOT has[4] THEN st := 'LATER'; later := keys[4];
            ELSE job := 'RECORD'; op := 'b04_match_supplier_invoice'; acts := ARRAY['MatchSupplierInvoice']; places := ARRAY[leaf]; END IF;
        ELSIF n=6 THEN
            IF NOT has[5] THEN st := 'LATER'; later := keys[5];
            ELSIF NOT EXISTS (SELECT FROM pay.bank_account k WHERE k.tenant_id=p_tenant AND k.entity_id=p_entity AND k.state='ACTIVE') THEN
                SELECT q.id, q.state='APPROVED' AS approved, q.requested_by, ARRAY(SELECT d.reviewer_id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=q.id) AS voted INTO r
                  FROM pol.action_request q JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=q.id
                 WHERE q.tenant_id=p_tenant AND q.action_key='RegisterBankAccount' AND lower(q.payload->'requested_payload'->>'entity_id')=p_entity::text
                   AND (api._ui_request_state(p_tenant, q.id, q.state)='APPROVED' OR (q.state IN ('SUBMITTED','PENDING') AND v.valid_until>at)) ORDER BY (q.state='APPROVED') DESC, q.created_at DESC, q.id LIMIT 1;
                acts := ARRAY['RegisterBankAccount','RegisterBankAccount']; places := ARRAY[root,leaf];      -- asked for at the root, opened at the legal entity by who asked
                IF r.id IS NULL THEN job := 'BANK_REQUEST'; op := 'request_bank_account';
                ELSIF r.approved THEN job := 'BANK_REGISTER'; op := 'register_bank_account'; one_only := r.requested_by;
                ELSE job := 'REVIEW'; never := r.requested_by || r.voted; END IF;
            ELSE
                SELECT q.* INTO r FROM jsonb_to_recordset(p_open->'RecordManualBankTender') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) JOIN pay.bank_account k ON k.tenant_id=p_tenant AND k.id=(q.document->>'bank_account_id')::uuid AND k.entity_id=p_entity
                 WHERE NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.evidence_id=(q.document->>'evidence_id')::uuid) ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
                IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_supplier_payment_approval';
                    acts := ARRAY['RecordManualBankTender','RecordManualBankTender','OpenEvidenceIntent','RegisterBankPaymentEvidence']; places := ARRAY[leaf,root,leaf,leaf];
                ELSIF r.approved THEN job := 'FINISH'; op := 'b04_record_manual_bank_tender'; acts := ARRAY['RecordManualBankTender']; places := ARRAY[leaf]; never := r.voted;
                ELSE job := 'REVIEW'; never := r.asked_by || r.voted || api._ui_involved(p_tenant, 'RecordManualBankTender', r.document); END IF;
            END IF;
        ELSE st := 'LATER'; later := keys[2]; END IF;
        IF job='REVIEW' THEN op := 'review_approve'; acts := ARRAY['ReviewAction']; places := ARRAY[root]; END IF;

        step := jsonb_build_object('no', n, 'key', keys[n]) || jsonb_strip_nulls(jsonb_build_object('after', later, 'starts_at', starts, 'task', job, 'op', op));
        IF st IS NULL THEN
            IF platform IS NOT NULL THEN
                can := ARRAY(SELECT p.id FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id WHERE m.tenant_id=p_tenant AND m.scope_id=root AND NOT p.id = ANY (never)
                                AND EXISTS (SELECT FROM sas.platform_authority_grant g WHERE g.principal_id=p.id AND g.capability_key=platform AND g.state='ACTIVE')
                                AND EXISTS (SELECT FROM iam._tenant_actor(p.auth_subject, p_tenant) t WHERE t.principal_id=p.id) AND EXISTS (SELECT FROM api._platform_authority(p.auth_subject, platform)) ORDER BY p.id);
            ELSE
                can := api._ui_who_can(p_tenant, acts, places, never, one_only);
                -- the next task needs another person: whoever alone could do that one is not sent into a dead end here while somebody else can do this
                IF job IN ('STAGE','PROOF','REQUEST','BANK_REQUEST') AND cardinality(can)>1 THEN
                    next_ones := api._ui_who_can(p_tenant, ARRAY[CASE job WHEN 'STAGE' THEN 'ApproveOpening' ELSE 'ReviewAction' END], ARRAY[root], NULL, NULL);
                    IF cardinality(next_ones)=1 THEN can := array_remove(can, next_ones[1]); END IF;
                END IF;
            END IF;
            IF p_me = ANY (can) THEN st := 'YOURS';
            ELSIF cardinality(can)>0 THEN st := 'WAITING';
            ELSIF platform IS NOT NULL THEN st := 'HELD'; why := 'NO_PLATFORM_PERSON';
            ELSIF EXISTS (SELECT FROM unnest(acts) a WHERE iam.action_registration_state(p_tenant, a) NOT IN ('MONETARY','NONMONETARY')) THEN st := 'HELD'; why := 'ACTION_HELD';
            ELSIF NOT p_owner THEN st := 'WAITING'; can := ARRAY[iam.workspace_owner(p_tenant)];
            ELSE
                -- nobody can: the member who holds most of it, a reviewer last, gets what is missing. The Owner does not give a right to himself
                st := 'YOURS';
                SELECT p.id INTO best FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
                  CROSS JOIN LATERAL (SELECT count(*) AS holds FROM unnest(acts, places) q(a, s) CROSS JOIN LATERAL iam.resolve_scope_fact(p.auth_subject, p_tenant, q.s, q.a) f WHERE f.fact LIKE '%_ALLOW_FACT') c
                 WHERE m.tenant_id=p_tenant AND m.scope_id=root AND p.id<>p_me AND NOT p.id = ANY (never) AND (one_only IS NULL OR p.id=one_only)
                   AND EXISTS (SELECT FROM iam._tenant_actor(p.auth_subject, p_tenant) t WHERE t.principal_id=p.id)
                 ORDER BY c.holds DESC, (job<>'REVIEW' AND EXISTS (SELECT FROM iam.resolve_scope_fact(p.auth_subject, p_tenant, root, 'ReviewAction') f WHERE f.fact LIKE '%_ALLOW_FACT')),
                          (api._ui_parts(p_tenant, ARRAY[p.id])->>0)<>'CLERK', m.created_at, p.id LIMIT 1;
                step := step || jsonb_build_object('then', op, 'task', 'GIVE_RIGHT', 'give', jsonb_build_object('to_id', best, 'to', api._ui_parts(p_tenant, ARRAY[best])->0,
                    'rights', (SELECT jsonb_agg(jsonb_build_object('action_key', q.a, 'place_id', q.s, 'place_kind', g.scope_kind, 'place_label', coalesce(e.legal_name, y.name)) ORDER BY q.o)
                                 FROM unnest(acts, places) WITH ORDINALITY q(a, s, o) JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=q.s
                                 LEFT JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=g.entity_id AND g.scope_kind='ENTITY' LEFT JOIN org.site y ON y.tenant_id=p_tenant AND y.id=g.site_id
                                WHERE best IS NULL OR NOT EXISTS (SELECT FROM iam.principal p CROSS JOIN LATERAL iam.resolve_scope_fact(p.auth_subject, p_tenant, q.s, q.a) f WHERE p.id=best AND f.fact LIKE '%_ALLOW_FACT'))));
                step := step || jsonb_build_object('op', CASE WHEN best IS NULL THEN 'add_member' WHEN jsonb_path_exists(step, '$.give.rights[*] ? (@.place_kind <> "TENANT")') THEN 'grant_authority_below_root' ELSE 'grant_authority' END);
            END IF;
        END IF;
        result := result || jsonb_build_array(step || jsonb_build_object('state', st, 'waits_on', api._ui_parts(p_tenant, CASE WHEN st IN ('YOURS','WAITING') THEN array_remove(can, p_me) END))
                                              || CASE WHEN why IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reason', why) END);
        can := NULL;
    END LOOP;
    RETURN result;
END $$;

DROP FUNCTION api.chart_definitions(text, uuid, uuid, uuid);
CREATE FUNCTION api.chart_definitions(p_subject text, p_tenant uuid, p_scope uuid, p_artifact uuid)
RETURNS TABLE (kind text, id uuid, chart_key text, version_key text, state text, artifact_id uuid, digest text, intent_id uuid, approval_id uuid, mine boolean,
               valid_from timestamptz, valid_to timestamptz, created_at timestamptz, account_count integer, accounts jsonb, source_description text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); fam constant text := 'account_definition_ref'; ver constant text := '^(.+)/([1-9][0-9]{0,8})$';
        ok boolean; a text; me uuid; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) OR api._ui_may_vote(p_subject, p_tenant);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RegisterRuleDefinition','RegisterRuleDefinitionEvidence','PublishChartOfAccounts'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH def AS (
        SELECT d.* FROM pol.registered_definition d WHERE d.tenant_id = p_tenant AND d.scope_id = p_scope AND d.family_key = fam),
      paper AS (
        SELECT ar.id AS artifact, ar.content_hash::text AS dg, ar.created_at AS handed, it.id AS intent, it.version_key AS vk, it.expires_at AS until, c.actor_id AS who,
               CASE WHEN encode(sha256(ar.object_bytes), 'hex') = ar.content_hash::text THEN api._ui_b04_json(ar.object_bytes) END AS doc
          FROM ops.evidence_intent it
          JOIN ops.artifact_typed_subject ts ON ts.tenant_id = p_tenant AND ts.rule_definition_intent_id = it.id
          JOIN ops.artifact_provenance pv ON pv.tenant_id = p_tenant AND pv.id = ts.provenance_id
          JOIN ops.evidence_artifact ar ON ar.tenant_id = p_tenant AND ar.id = pv.artifact_id
          JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.id = pv.producer_receipt_id
         WHERE it.tenant_id = p_tenant AND it.scope_id = p_scope AND it.intent_kind = 'RULE_DEFINITION' AND it.target_key = fam
         ORDER BY ar.created_at DESC, ar.id LIMIT 200),
      way AS (
        SELECT 'NEXT'::text AS k, NULL::uuid AS i, x.ck, x.ck||'/'||(max(x.n) + 1)::text AS vk, 'OPEN'::text AS st, NULL::uuid AS artifact, NULL::text AS dg, NULL::uuid AS intent,
               NULL::uuid AS approval, NULL::boolean AS own, NULL::timestamptz AS vf, NULL::timestamptz AS vt, NULL::timestamptz AS made
          FROM (SELECT substring(d.version_key FROM ver) AS ck, substring(d.version_key FROM '/([1-9][0-9]{0,8})$')::bigint AS n FROM def d) x GROUP BY x.ck
        UNION ALL
        SELECT 'PAPER', p.artifact, substring(p.vk FROM ver), p.vk,
               CASE WHEN EXISTS (SELECT FROM def d WHERE d.definition_artifact_id = p.artifact) THEN 'REGISTERED'
                    WHEN fin.chart_definition_violation(p.doc) IS NOT NULL OR p.doc->>'chart_key' IS DISTINCT FROM substring(p.vk FROM ver) OR p.doc->>'scope_id' <> p_scope::text THEN 'INVALID'
                    WHEN EXISTS (SELECT FROM def d WHERE d.version_key = p.vk) THEN 'VERSION_TAKEN'
                    WHEN p.until <= at THEN 'EXPIRED' ELSE 'READY' END,
               p.artifact, p.dg, p.intent, NULL, p.who = me, NULL, p.until, p.handed
          FROM paper p
        UNION ALL
        (SELECT 'REQUEST', q.id, q.payload->>'definition_key', q.payload->>'version_key', api._ui_request_state(p_tenant, q.id, q.state), (q.payload->>'definition_artifact_id')::uuid, q.payload->>'definition_hash',
                (q.payload->>'evidence_intent_id')::uuid,
                CASE WHEN api._ui_request_state(p_tenant, q.id, q.state) = 'APPROVED' AND NOT EXISTS (SELECT FROM pol.registered_definition d JOIN pol.review_decision y ON (y.tenant_id, y.id) = (d.tenant_id, d.approval_id)
                                                                WHERE d.tenant_id = p_tenant AND y.request_id = q.id)
                     THEN (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id = p_tenant AND y.request_id = q.id AND y.decision = 'APPROVE' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) END,
                q.requested_by = me, NULL, b.valid_until, q.created_at
           FROM pol.action_request q LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
          WHERE q.tenant_id = p_tenant AND q.scope_id = p_scope AND q.action_key = 'RegisterRuleDefinition' AND q.payload->>'family_key' = fam
          ORDER BY q.created_at DESC, q.id LIMIT 200)
        UNION ALL
        SELECT 'CHART', d.id, substring(d.version_key FROM ver), d.version_key,
               CASE WHEN d.effective_from > at THEN 'FUTURE' WHEN d.effective_to <= at THEN 'ENDED' ELSE 'CURRENT' END,
               d.definition_artifact_id, d.definition_hash, NULL, d.approval_id, NULL, d.effective_from, d.effective_to, NULL
          FROM def d)
      SELECT w.k, w.i, w.ck, w.vk, w.st, w.artifact, w.dg, w.intent, w.approval, w.own, w.vf, w.vt, w.made,
             CASE WHEN jsonb_typeof(b.doc->'accounts') = 'array' THEN jsonb_array_length(b.doc->'accounts') END,
             CASE WHEN w.artifact = p_artifact THEN b.doc->'accounts' END,
             (SELECT v.source_payload->>'source_description' FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = w.artifact)
        FROM way w LEFT JOIN LATERAL (
          SELECT CASE WHEN encode(sha256(e.object_bytes), 'hex') = w.dg THEN api._ui_b04_json(e.object_bytes) END AS doc
            FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = w.artifact) b ON true
       ORDER BY w.k, w.made DESC NULLS LAST, w.vf DESC NULLS LAST, w.vk, w.i;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.chart_definitions(text, uuid, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.chart_definitions(text, uuid, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.chart_definitions(text, uuid, uuid, uuid) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api.ui_lots(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ok boolean; root boolean; can boolean := false; a text; me uuid; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    root := place.scope_kind='TENANT'; ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF root THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'CorrectLotExpiry'); can := true; ok := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ELSIF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['IssueStock','RecordCount','RegisterStockSheetEvidence'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: lots are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT z.created_at, z.id INTO edge FROM inv.stock_lot z WHERE z.tenant_id=p_tenant AND z.id=p_after
       AND (root OR EXISTS (SELECT FROM inv.stock_account k JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id WHERE k.tenant_id=p_tenant AND k.lot_id=z.id AND l.site_id=place.site_id));
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
    WITH page AS MATERIALIZED (
        SELECT z.id, z.item_id, z.lot_code, z.expiry_date, z.created_at FROM inv.stock_lot z
         WHERE z.tenant_id=p_tenant AND (edge.id IS NULL OR (z.created_at, z.id)<(edge.created_at, edge.id))
           AND (root OR EXISTS (SELECT FROM inv.stock_account k JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id WHERE k.tenant_id=p_tenant AND k.lot_id=z.id AND l.site_id=place.site_id))
         ORDER BY z.created_at DESC, z.id DESC LIMIT 201),
    shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p),
    spots AS MATERIALIZED (
        SELECT k.lot_id, k.id AS account_id, l.id AS location_id, l.location_code, s.id AS site_id, s.name AS site_name, s.business_id FROM inv.stock_account k
          JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
         WHERE k.tenant_id=p_tenant AND k.lot_id IN (SELECT x.id FROM shown x) AND (root OR s.id=place.site_id)),
    -- never at a shop: who counts there must not read what the books hold
    held AS MATERIALIZED (
        SELECT v.account_id, sum(v.q) AS qty FROM (SELECT m.to_account_id AS account_id, m.qty AS q FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.to_account_id IN (SELECT x.account_id FROM spots x)
                UNION ALL SELECT m.from_account_id, -m.qty FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.from_account_id IN (SELECT x.account_id FROM spots x)) v GROUP BY v.account_id),
    there AS MATERIALIZED (
        SELECT x.lot_id, sum(q.qty) AS qty, min(d.today) AS today, jsonb_agg(jsonb_build_object('site_id', x.site_id, 'site_label', x.site_name, 'location_id', x.location_id, 'location_code', x.location_code)
                 || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(q.qty, 0))::text) ELSE '{}'::jsonb END ORDER BY x.site_name, x.site_id, x.location_code, x.account_id) AS list
          FROM spots x LEFT JOIN held q ON q.account_id=x.account_id
          LEFT JOIN (SELECT b.business_id, CASE WHEN EXISTS (SELECT FROM org.locale_policy o WHERE o.tenant_id=p_tenant AND o.business_id=b.business_id) THEN api._business_day(p_tenant, b.business_id, at) END AS today FROM (SELECT DISTINCT y.business_id FROM spots y) b) d ON d.business_id=x.business_id GROUP BY x.lot_id),
    asked AS MATERIALIZED (
        SELECT DISTINCT ON (d.doc->>'lot_id') d.doc, r.id, api._ui_request_state(p_tenant, r.id, r.state) AS state, r.requested_by, r.created_at,
               (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id=p_tenant AND y.request_id=r.id AND y.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload' AS doc) d
         WHERE root AND r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.action_key='CorrectLotExpiry' ORDER BY d.doc->>'lot_id', r.created_at DESC, r.id)
    SELECT jsonb_build_object('as_of', at, 'may', jsonb_build_object('correct', can),
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('lot_id', x.id, 'item_id', x.item_id, 'item_label', i.name, 'base_unit', u.unit_code, 'lot_code', x.lot_code, 'expiry_date', c.in_force,
                       -- NULL: no date, or its business has no time zone yet
                       'expired', c.in_force < t.today, 'received_at', x.created_at, 'places', coalesce(t.list, '[]'::jsonb),
                       -- a date that is a must can be changed and not taken away (194)
                       'expiry_required', EXISTS (SELECT FROM (SELECT DISTINCT ON (y.business_id) y.expiry_required FROM mdm.business_item_profile y
                                                    WHERE y.tenant_id=p_tenant AND y.item_id=x.item_id ORDER BY y.business_id, y.revision DESC) v WHERE v.expiry_required),
                       -- as it came, then each correction; the last one counts
                       'dates', (SELECT jsonb_build_array(jsonb_build_object('expiry_date', x.expiry_date, 'recorded_at', x.created_at, 'reason', NULL))
                                        || coalesce(jsonb_agg(jsonb_build_object('expiry_date', e.expiry_date, 'recorded_at', e.created_at, 'reason', e.reason) ORDER BY e.revision), '[]'::jsonb)
                                   FROM inv.lot_expiry_correction e WHERE e.tenant_id=p_tenant AND e.lot_id=x.id))
                     || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(t.qty, 0))::text) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id
                   LEFT JOIN there t ON t.lot_id=x.id CROSS JOIN LATERAL (SELECT api._lot_expiry(p_tenant, x.id) AS in_force) c WHERE x.n<=200),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=200 AND EXISTS (SELECT FROM shown y WHERE y.n=201)),
        -- the newest 200 papers of this kind that no correction has used
        'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', w.artifact_id, 'sheet_no', w.doc->>'sheet_no', 'site_id', w.site_id, 'site_label', w.name, 'registered_at', w.created_at)
                       ORDER BY w.created_at DESC, w.artifact_id), '[]'::jsonb)
                     FROM (SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                             CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                             JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
                            WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND d.doc->>'sheet_kind'='LOT_DATE' AND (root OR s.id=place.site_id)
                              AND NOT EXISTS (SELECT FROM inv.lot_expiry_correction x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
                            ORDER BY f.created_at DESC, v.artifact_id LIMIT 200) w),
        -- the newest correction asked for each lot, until it is carried out. date_changed: another correction came first, so this one is refused and has to be asked again
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                          'lot_id', z.id, 'item_label', i.name, 'lot_code', z.lot_code, 'current_expiry_date', k.doc->'current_expiry_date', 'expiry_date', k.doc->'expiry_date', 'reason', k.doc->'reason',
                          'sheet_id', k.doc->'evidence_ids'->0, 'date_changed', (k.doc->>'current_expiry_date')::date IS DISTINCT FROM api._lot_expiry(p_tenant, z.id)) ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
                       FROM asked k JOIN inv.stock_lot z ON z.tenant_id=p_tenant AND z.id::text=lower(k.doc->>'lot_id') JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id WHERE k.state<>'ADOPTED')) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_recipes(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; everything boolean; asks boolean := false;
        may uuid[] := '{}'; spot record; biz uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'PublishRecipeBOM'); asks := true;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    FOR spot IN SELECT x.id, x.business_id FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind='BUSINESS' AND (place.business_id IS NULL OR x.business_id=place.business_id)
                 AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to) LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, spot.id, 'PublishRecipeBOM'); may := may || spot.business_id;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    biz := coalesce(p_business, place.business_id);
    -- a business the reader may not see and one that is not there get the same answer
    IF NOT (everything OR (biz IS NULL AND asks) OR (biz=ANY(may) AND (asks OR place.scope_kind='BUSINESS'))) OR (place.business_id IS NOT NULL AND biz<>place.business_id) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: recipes are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=biz) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    result := jsonb_build_object('as_of', at, 'can_ask', asks, 'businesses', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', b.id, 'business_label', b.name,
                      'makes_goods', api._makes_goods(p_tenant, b.id, at), 'can_publish', b.id=ANY(may)) ORDER BY b.name, b.id), '[]'::jsonb)
                FROM org.business b WHERE b.tenant_id=p_tenant AND (everything OR b.id=ANY(may)) AND (place.business_id IS NULL OR b.id=place.business_id)),
        'business', NULL);
    IF biz IS NOT NULL THEN
        WITH every AS MATERIALIZED (
            SELECT v.*, lead(v.effective_from) OVER (PARTITION BY v.output_item_id ORDER BY v.revision) AS ends FROM mfg.recipe_version v WHERE v.tenant_id=p_tenant AND v.business_id=biz
        ), last AS MATERIALIZED (SELECT e.output_item_id AS item_id, max(e.revision) AS revision, max(e.effective_from) AS starts FROM every e GROUP BY e.output_item_id
        ), page AS MATERIALIZED (
            SELECT e.*, i.name, i.base_uom_id, row_number() OVER (ORDER BY i.name, e.output_item_id, e.revision DESC) AS n FROM every e JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=e.output_item_id
             WHERE CASE WHEN p_item IS NULL THEN e.ends IS NULL OR e.ends>at ELSE e.output_item_id=p_item END
             ORDER BY i.name, e.output_item_id, e.revision DESC LIMIT 201
        ), goods AS MATERIALIZED (
            -- the settings of the good in this business now; the command asks again for the day the recipe starts
            SELECT i.id, i.name, i.base_uom_id, p.can_manufacture, row_number() OVER (ORDER BY i.name, i.id) AS n
              FROM (SELECT DISTINCT ON (x.item_id) x.* FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.business_id=biz AND x.effective_from<=at
                     ORDER BY x.item_id, x.effective_from DESC, x.revision DESC) p JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=p.item_id
             WHERE p.state='ACTIVE' AND p.can_stock
             ORDER BY i.name, i.id LIMIT 1001
        ), units AS MATERIALIZED (
            SELECT z.item_id, jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision) ORDER BY NOT z.base, u.unit_code, u.id) AS list
              FROM (SELECT g.id AS item_id, g.base_uom_id AS uom_id, true AS base FROM goods g UNION
                    SELECT g.id, c.from_uom_id, false FROM mdm.conversion c JOIN goods g ON g.base_uom_id=c.to_uom_id
                     WHERE c.tenant_id=p_tenant AND (c.item_id=g.id OR c.item_id IS NULL) AND c.from_uom_id<>g.base_uom_id AND c.effective_from<=at AND c.created_at<=at) z
              JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id GROUP BY z.item_id
        ), asked AS MATERIALIZED (
            -- the request writer takes any fields, so nothing here is trusted to be a date or a number
            SELECT r.id, api._ui_request_state(p_tenant, r.id, r.state) AS state, r.requested_by=me AS mine, r.created_at, b.valid_until, q, i.name AS output_label,
                   (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
                   CASE WHEN q->'revision' IS DISTINCT FROM to_jsonb(coalesce(l.revision, 0)+1) THEN 'REVISION_TAKEN'
                        WHEN NOT pg_input_is_valid(coalesce(q->>'effective_from', ''), 'timestamptz') THEN 'START_PASSED'
                        WHEN (q->>'effective_from')::timestamptz<date_trunc('second', at) OR (q->>'effective_from')::timestamptz<=l.starts THEN 'START_PASSED' END AS stale
              FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
              LEFT JOIN pol.review_intent_binding b ON b.tenant_id=p_tenant AND b.request_id=r.id
              LEFT JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id::text=lower(q->>'output_item_id') LEFT JOIN last l ON l.item_id=i.id
             WHERE r.tenant_id=p_tenant AND r.action_key='PublishRecipeBOM' AND lower(q->>'business_id')=biz::text AND r.state IN ('SUBMITTED','PENDING','APPROVED') AND b.valid_until>at
             ORDER BY r.created_at DESC, r.id LIMIT 100)
        SELECT result || jsonb_build_object('business', jsonb_build_object('business_id', biz, 'item_id', p_item,
            -- 196 publishes only with exactly one method in force: none and two are both held
            'method_ready', (SELECT count(*)=1 FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version='c10.recipe-method/1'
                              AND d.effective_from<=at AND (d.effective_to IS NULL OR d.effective_to>at)),
            'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('recipe_version_id', g.id, 'output_item_id', g.output_item_id, 'output_label', g.name, 'revision', g.revision,
                          'effective_from', g.effective_from, 'effective_to', g.ends, 'in_force', g.effective_from<=at AND (g.ends IS NULL OR at<g.ends),
                          'yield', trim_scale(b.base_output_qty)::text, 'uom_id', g.base_uom_id, 'unit', u.unit_code,
                          'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'line_key', l.line_key, 'item_id', l.item_id, 'item_label', i.name, 'qty', trim_scale(l.qty)::text,
                                       'uom_id', l.uom_id, 'unit', lu.unit_code, 'base_qty', trim_scale(l.base_qty)::text, 'base_unit', bu.unit_code) ORDER BY l.line_no)
                                      FROM mfg.bom_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit lu ON lu.tenant_id=p_tenant AND lu.id=l.uom_id
                                      JOIN mdm.unit bu ON bu.tenant_id=p_tenant AND bu.id=i.base_uom_id WHERE l.tenant_id=p_tenant AND l.bom_id=b.id)) ORDER BY g.n), '[]'::jsonb)
                         FROM page g JOIN mfg.bom b ON b.tenant_id=p_tenant AND b.recipe_version_id=g.id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=g.base_uom_id WHERE g.n<=200),
            'more_recipes', (SELECT count(*)>200 FROM page),
            'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.id, 'item_label', g.name, 'base_uom_id', g.base_uom_id, 'made_here', g.can_manufacture, 'units', y.list,
                          'next_revision', coalesce(l.revision, 0)+1, 'starts_after', l.starts) ORDER BY g.n), '[]'::jsonb)
                       FROM goods g JOIN units y ON y.item_id=g.id LEFT JOIN last l ON l.item_id=g.id WHERE g.n<=1000),
            'more_items', (SELECT count(*)>1000 FROM goods),
            'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.mine, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                          'output_label', k.output_label, 'stale', k.stale, 'can_finish', k.review_id IS NOT NULL AND k.mine AND k.stale IS NULL AND asks AND biz=ANY(may), 'asked', k.q)
                          ORDER BY k.created_at DESC, k.id), '[]'::jsonb) FROM asked k))) INTO result;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_work_orders(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_after uuid, p_show text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; root uuid; sit uuid; biz uuid; sc uuid; ok boolean; votes boolean; a text; me uuid; edge record; b record;
        can jsonb := '{}'::jsonb; lack jsonb := '[]'::jsonb; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_show IS NOT NULL AND p_show <> 'OPEN' THEN RAISE EXCEPTION 'invalid work order list request' USING ERRCODE='22023'; END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        -- at a shop: who releases, takes, brings back, finishes, undoes or writes the paper there; at the root: who asks for an approval
        FOREACH a IN ARRAY CASE WHEN place.scope_kind='TENANT' THEN ARRAY['RecordYield','ReverseYield','CancelWorkOrder'] ELSE ARRAY['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield','ReverseYield','RegisterStockSheetEvidence'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: production is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    root := mdm._tenant_root(p_tenant); sit := coalesce(p_site, place.site_id); biz := place.business_id;
    IF sit IS NOT NULL THEN
        SELECT s.business_id INTO biz FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=sit AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'site_unknown' USING ERRCODE='23503'; END IF;
        -- what this person may do at this shop: a page offers no form that would only be refused. Asking for an approval, taking a yield back and cancelling need the right at the root
        sc := api._site_scope(p_tenant, sit);
        FOR b IN SELECT k.* FROM (VALUES ('release','ReleaseWorkOrder',true,false), ('take','ConsumeInputs',true,false), ('give_back','ReturnInputs',true,false), ('finish','RecordYield',true,false), ('ask_finish','RecordYield',false,true),
                                         ('cancel','CancelWorkOrder',false,true), ('undo','ReverseYield',true,true)) k(name, action, here, above) LOOP
            BEGIN
                IF b.here THEN PERFORM api._prove_scoped(p_subject, p_tenant, sc, b.action); END IF;
                IF b.above THEN PERFORM api._prove_scoped(p_subject, p_tenant, root, b.action); END IF;
                can := can || jsonb_build_object(b.name, true);
            EXCEPTION WHEN insufficient_privilege THEN can := can || jsonb_build_object(b.name, false); END;
        END LOOP;
    END IF;
    votes := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, root), false);
    PERFORM api._aud_context(p_tenant);
    -- newest first, 100 at a time; the next page starts after the last one shown
    SELECT o.created_at, o.id INTO edge FROM mfg.work_order o WHERE o.tenant_id=p_tenant AND o.id=p_after AND (sit IS NULL OR o.site_id=sit) AND (biz IS NULL OR o.business_id=biz);
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'work_order_unknown' USING ERRCODE='23503'; END IF;
    -- what the books need before an order can be released, or its loss written off: said here, before anybody fills in a form
    FOR b IN SELECT x.id, x.name, be.entity_id FROM org.business x JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=x.id AND be.association_period @> at
              WHERE x.tenant_id=p_tenant AND x.state='ACTIVE' AND (biz IS NULL OR x.id=biz) ORDER BY x.name, x.id LOOP
        FOREACH a IN ARRAY ARRAY['WORK_IN_PROGRESS','STOCK_WASTE'] LOOP
            BEGIN PERFORM api._account_role_at(p_tenant, b.entity_id, b.id, a, at);
            EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || jsonb_build_array(jsonb_build_object('business_id', b.id, 'business_label', b.name, 'role_key', a)); END;
        END LOOP;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    WITH page AS MATERIALIZED (
        SELECT o.* FROM mfg.work_order o WHERE o.tenant_id=p_tenant AND (sit IS NULL OR o.site_id=sit) AND (biz IS NULL OR o.business_id=biz)
           AND (p_after IS NULL OR (o.created_at, o.id)<(edge.created_at, edge.id)) AND (p_show IS NULL OR o.state IN ('RELEASED','IN_PROGRESS')) ORDER BY o.created_at DESC, o.id DESC LIMIT 101),
    shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p),
    -- the recipe in force now, one for each good
    recipe AS MATERIALIZED (SELECT DISTINCT ON (x.business_id, x.output_item_id) x.* FROM mfg.bom x WHERE x.tenant_id=p_tenant AND (biz IS NULL OR x.business_id=biz) AND x.effective_from<=at
                             ORDER BY x.business_id, x.output_item_id, x.revision DESC),
    sheets AS MATERIALIZED (
        SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
         WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND d.doc->>'sheet_kind' IN ('INPUT_USE','INPUT_RETURN','YIELD') AND (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz)
           AND NOT EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id=p_tenant AND x.evidence_ref=v.artifact_id) AND NOT EXISTS (SELECT FROM mfg.input_return x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
           AND NOT EXISTS (SELECT FROM mfg.yield x WHERE x.tenant_id=p_tenant AND x.evidence_ref=v.artifact_id) AND NOT EXISTS (SELECT FROM mfg.yield_reversal x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
         ORDER BY f.created_at DESC, v.artifact_id LIMIT 201),
    asked AS MATERIALIZED (
        SELECT k.request_id, k.state, k.mine, k.asked_at, k.valid_until, k.can_finish, k.document, x.action, z.payload->>'effect_digest' AS digest, z.payload->>'amount' AS amount, NULL::uuid AS review_id,
               CASE x.action WHEN 'RecordYield' THEN (k.document->>'work_order_id')::uuid ELSE (SELECT y.work_order_id FROM mfg.yield y WHERE y.tenant_id=p_tenant AND y.id=(k.document->>'yield_id')::uuid) END AS order_id
          FROM (VALUES ('RecordYield'), ('ReverseYield')) x(action) CROSS JOIN LATERAL api._ui_open_requests(p_subject, p_tenant, x.action) k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
        UNION ALL
        -- a cancellation is a reviewed request of its own (052): only who asked applies it, with the approval it names
        SELECT r.id, api._ui_request_state(p_tenant, r.id, r.state), r.requested_by=me, r.created_at, v.valid_until, r.requested_by=me AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' AND api._ui_may_finish(p_subject, p_tenant, 'CancelWorkOrder', r.payload->'requested_payload'),
               r.payload->'requested_payload', 'CancelWorkOrder', NULL, NULL,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND api._ui_request_state(p_tenant, r.id, r.state)='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1), (r.payload->'requested_payload'->>'work_order_id')::uuid
          FROM pol.action_request r JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=r.id
         WHERE r.tenant_id=p_tenant AND r.scope_id=root AND r.action_key='CancelWorkOrder' AND (r.requested_by=me OR votes) AND r.state IN ('SUBMITTED','PENDING','APPROVED') AND v.valid_until>at)
    SELECT jsonb_build_object('as_of', at, 'business_id', biz, 'site_id', sit,
        -- NULL where this is not one shop
        'may', CASE WHEN sit IS NOT NULL THEN can END, 'switch_on', CASE WHEN biz IS NOT NULL THEN api._makes_goods(p_tenant, biz, at) END, 'missing_roles', lack,
        'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('bom_version_id', x.id, 'business_id', x.business_id, 'output_item_id', x.output_item_id, 'item_label', i.name, 'base_uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision,
                       'base_output_qty', trim_scale(x.base_output_qty)::text, 'can_make', coalesce(f.may, false),
                       'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', m.name, 'base_qty', trim_scale(l.qty)::text, 'unit', w.unit_code) ORDER BY l.o)
                                   FROM (SELECT z.item_id, sum(z.base_qty) AS qty, min(z.line_no) AS o FROM mfg.bom_line z WHERE z.tenant_id=p_tenant AND z.bom_id=x.id GROUP BY z.item_id) l
                                   JOIN mdm.item m ON m.tenant_id=p_tenant AND m.id=l.item_id JOIN mdm.unit w ON w.tenant_id=p_tenant AND w.id=m.base_uom_id)) ORDER BY i.name, x.id), '[]'::jsonb)
                      FROM recipe x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.output_item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id
                      LEFT JOIN LATERAL (SELECT p.can_manufacture AND p.can_stock AND p.state<>'SUSPENDED' AS may FROM mdm.business_item_profile p WHERE p.tenant_id=p_tenant AND p.business_id=x.business_id AND p.item_id=x.output_item_id AND p.effective_from<=at
                                          ORDER BY p.effective_from DESC, p.revision DESC LIMIT 1) f ON true),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'site_id', s.id, 'site_label', s.name) ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                     FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                    WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.kind<>'SAFE' AND l.effective_from<=at AND org.site_state(p_tenant, s.id, at)='ACTIVE' AND (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz)),
        'orders', (SELECT coalesce(jsonb_agg(jsonb_build_object('work_order_id', o.id, 'work_order_no', o.work_order_no, 'state', o.state, 'site_id', s.id, 'site_label', s.name, 'output_item_id', o.output_item_id, 'item_label', i.name,
                      'base_uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision, 'units', api._ui_item_units(p_tenant, i.id, at), 'planned_qty', trim_scale(o.planned_qty)::text, 'planned_start', o.planned_start,
                      'open_from', api._work_order_open_from(p_tenant, o.id), 'by_lot', coalesce(k.tracking_mode='LOT', false), 'expiry_required', coalesce(k.expiry_required, false),
                      'materials', (SELECT jsonb_agg(m || jsonb_build_object('units', api._ui_item_units(p_tenant, (m->>'item_id')::uuid, at)) ORDER BY n) FROM jsonb_array_elements(api._ui_order_materials(p_tenant, o.id)) WITH ORDINALITY q(m, n)),
                      -- what left the shelf for it, part by part, and how much of each part came back: a return names the two references
                      'taken', (SELECT coalesce(jsonb_agg(jsonb_build_object('issue_ref', z.record_id, 'source_line_id', z.line_id, 'item_id', z.item_id, 'item_label', m.name, 'base_uom_id', m.base_uom_id, 'lot_code', t.lot_code, 'location_code', l.location_code,
                                     'base_qty', trim_scale(z.base_qty)::text, 'returned_qty', trim_scale(z.returned_qty)::text, 'actual_at', w.actual_at, 'sheet_no', w.sheet_no) ORDER BY z.recorded_at, z.record_id, z.line_no, z.part_no), '[]'::jsonb)
                                  FROM api._work_order_inputs(p_tenant, o.id) z JOIN mfg.wip_record w ON w.tenant_id=p_tenant AND w.id=z.record_id JOIN mdm.item m ON m.tenant_id=p_tenant AND m.id=z.item_id
                                  JOIN org.location l ON l.tenant_id=p_tenant AND l.id=z.location_id LEFT JOIN inv.stock_lot t ON t.tenant_id=p_tenant AND t.id=z.lot_id),
                      -- NULL while nothing came out of it, and again after that was taken back
                      'made', (SELECT jsonb_build_object('yield_id', y.id, 'output_qty', trim_scale(y.output_qty)::text, 'waste_qty', trim_scale(y.waste_qty)::text, 'made_at', y.actual_at, 'sheet_no', y.sheet_no,
                                     'lots', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id))), '[]'::jsonb) FROM mfg.yield_output_line l
                                                JOIN inv.stock_lot t ON t.tenant_id=p_tenant AND t.id=l.lot_id WHERE l.tenant_id=p_tenant AND l.parent_id=y.id))
                                 FROM mfg.yield y WHERE y.tenant_id=p_tenant AND y.work_order_id=o.id AND NOT EXISTS (SELECT FROM mfg.yield_reversal r WHERE r.tenant_id=p_tenant AND r.yield_id=y.id))) ORDER BY o.n), '[]'::jsonb)
                     FROM shown o JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=o.output_item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id
                     LEFT JOIN LATERAL api._stock_tracking(p_tenant, o.business_id, o.output_item_id) k ON true WHERE o.n<=100),
        'next_after', (SELECT CASE WHEN count(*)>100 THEN (array_agg(o.id) FILTER (WHERE o.n=100))[1] END FROM shown o),
        -- a paper serves one entry; the newest 200 that none has used
        'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', n.artifact_id, 'sheet_no', n.doc->>'sheet_no', 'sheet_kind', n.doc->>'sheet_kind', 'site_id', n.site_id, 'site_label', n.name, 'registered_at', n.created_at)
                          ORDER BY n.created_at DESC, n.artifact_id), '[]'::jsonb) FROM (SELECT * FROM sheets ORDER BY created_at DESC, artifact_id LIMIT 200) n),
        'more_sheets', (SELECT count(*)>200 FROM sheets),
        -- what was asked for and is not done yet, whole, so whoever asked can finish later; stale: why the engine would refuse it now, in its own words
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', k.action, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                          'can_finish', k.can_finish AND w.why IS NULL AND NOT v.void, 'vote_not_counted', v.void, 'stale', w.why, 'work_order_id', o.id, 'work_order_no', o.work_order_no, 'site_id', s.id, 'site_label', s.name)
                          || CASE k.action WHEN 'CancelWorkOrder' THEN jsonb_build_object('review_id', k.review_id, 'cancellation', k.document)
                               WHEN 'ReverseYield' THEN jsonb_build_object('reversal', (k.document-'evidence_id') || jsonb_build_object('sheet_id', k.document->'evidence_id'))
                               ELSE jsonb_build_object('yield', (k.document-'cost_evidence_ids'-'final') || jsonb_build_object('sheet_id', k.document->'cost_evidence_ids'->0,
                                    'output_lines', (SELECT coalesce(jsonb_agg(x-'line_key' ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(k.document->'output_lines') WITH ORDINALITY q(x, n)),
                                    'waste_lines', (SELECT coalesce(jsonb_agg(x-'line_key' ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(k.document->'waste_lines') WITH ORDINALITY q(x, n)))) END ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                       FROM asked k JOIN mfg.work_order o ON o.tenant_id=p_tenant AND o.id=k.order_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id
                       CROSS JOIN LATERAL (SELECT api._ui_production_refusal(p_tenant, k.action, k.document, k.digest) AS why) w
                       CROSS JOIN LATERAL (SELECT k.state='APPROVED' AND api._ui_vote_void(p_tenant, k.request_id, k.action, k.document) AS void) v
                      WHERE (sit IS NULL OR o.site_id=sit) AND (biz IS NULL OR o.business_id=biz))) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
