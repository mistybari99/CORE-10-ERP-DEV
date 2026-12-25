-- 138 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). Center K-156 (3) and (5): what somebody asked an approval of money for can be read
-- again, by the person who asked and by a person who may vote on it, and by nobody else. 134 keeps the document; nothing read it until now.
--   * api.ui_review_subject: one request with what was asked, and the names behind its ids. For the review page: a reviewer sees which goods, how
--     many, at what price and for whom, not only an amount and a digest. A request of the 052 route shows its own payload in the same way.
--   * api._ui_open_requests: the requests of one action that can still lead somewhere, for the page of the command that uses them, so that an
--     approved order, receipt or payment can be finished after the page was opened again. Private; 139 is its first caller.
-- A request that was used, refused, returned or withdrawn is not open. Nor is one whose time is over, although 052 leaves its state APPROVED:
--   until the decision the time is the request's own, after it the time of the approval rule in force (056, 132). An approval given under a rule
--   that was replaced since is not open either: 056 refuses it.
-- Reads only: no command is opened, no table written, no function replaced. Renumbering: the file name and the '138' in the messages.
-- Tests: tests/app-goods-receipt.test.mjs.
DO $check$ BEGIN
    IF to_regclass('pol.effect_subject') IS NULL OR to_regprocedure('pol.approval_rule_in_force(uuid,uuid,text,timestamptz)') IS NULL
       OR to_regprocedure('mdm._tenant_root(uuid)') IS NULL THEN
        RAISE EXCEPTION '138 requires the default approval route and the kept documents (132, 134)' USING ERRCODE='55000'; END IF;
END $check$;

-- May this person vote on requests of the workspace? ReviewAction is held at its root, as 052 wants it.
CREATE FUNCTION api._ui_may_vote(p_subject text, p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false (_ui_open_requests asks here first)
    PERFORM api._require_bound_subject(p_subject);
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'ReviewAction');
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    RETURN true;
END $$;

CREATE FUNCTION api._ui_open_requests(p_subject text, p_tenant uuid, p_action text)
RETURNS TABLE (request_id uuid, state text, mine boolean, asked_at timestamptz, valid_until timestamptz, can_finish boolean, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE root uuid; me uuid; votes boolean := api._ui_may_vote(p_subject, p_tenant); at timestamptz := clock_timestamp(); rule record; mins integer;
BEGIN
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT * INTO rule FROM pol.approval_rule_in_force(p_tenant, root, p_action, at);
    mins := (rule.parameters->>'expiry_minutes')::integer;
    RETURN QUERY
      SELECT r.id, r.state, r.requested_by = me, r.created_at,
             CASE WHEN r.state = 'APPROVED' THEN (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = r.id AND d.decision = 'APPROVE')
                       + make_interval(mins => mins) ELSE b.valid_until END,
             -- 056 takes it from anybody who holds the action, except from a person who approved it
             r.state = 'APPROVED' AND coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, me, mins, true, at), false),
             x.document
        FROM pol.action_request r JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = r.id
        JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = r.id
       WHERE r.tenant_id = p_tenant AND r.scope_id = root AND r.action_key = p_action AND (r.requested_by = me OR votes)
         AND CASE WHEN r.state = 'APPROVED' THEN coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, r.requested_by, mins, true, at), false)
                  ELSE r.state IN ('SUBMITTED','PENDING') AND b.valid_until > at END
         -- one digest is enforced once for ever (035): a second approval of the same effect leads nowhere after the first was used
         AND NOT EXISTS (SELECT FROM pol.effect_enforcement u WHERE u.tenant_id = p_tenant AND u.scope_id = root AND u.action_key = p_action AND u.effect_digest = x.effect_digest);
END $$;

-- ---------------------------------------------------------------- one request, for the review page
-- What the ids of a document are called. A price or an amount only with p_money: who asked may be somebody to whom the order page shows none.
-- A lane that adds a kind of document to be approved replaces this function and adds its kind of id.
CREATE FUNCTION api._ui_names(p_tenant uuid, p_ids uuid[], p_money boolean) RETURNS TABLE (id uuid, kind text, label text, facts jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH ids AS MATERIALIZED (SELECT DISTINCT u AS id FROM unnest(p_ids) u)
    SELECT i.id, 'ENTITY' AS kind, t.legal_name AS label, NULL::jsonb AS facts FROM ids i JOIN org.legal_entity t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'BUSINESS', t.name, NULL FROM ids i JOIN org.business t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'SITE', t.name, NULL FROM ids i JOIN org.site t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'LOCATION', s.name || ' / ' || t.location_code, NULL FROM ids i JOIN org.location t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    UNION ALL SELECT i.id, 'PARTY', t.name, NULL FROM ids i JOIN mdm.party t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ITEM', t.name, NULL FROM ids i JOIN mdm.item t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'UNIT', t.unit_code, NULL FROM ids i JOIN mdm.unit t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ACCOUNT', t.account_code, NULL FROM ids i JOIN fin.account t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ORDER', t.order_code, jsonb_build_object('supplier_label', y.name, 'state', t.state) FROM ids i JOIN pur.purchase_order t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
    -- a line of an order: what was ordered, to set beside what came
    UNION ALL SELECT i.id, 'ORDER_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'ordered', trim_scale(t.qty)::text, 'unit', u.unit_code)
                -- the person who asked may be somebody to whom the order page shows no price
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.purchase_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    UNION ALL SELECT i.id, 'BANK_ACCOUNT', t.account_alias, NULL FROM ids i JOIN pay.bank_account t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at) FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
$$;

CREATE FUNCTION api.ui_review_subject(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); votes boolean; me uuid; r record; doc jsonb; ids uuid[]; result jsonb;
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
    votes := api._ui_may_vote(p_subject, p_tenant);
    PERFORM api._aud_context(p_tenant);
    SELECT q.*, b.valid_until, x.document AS kept INTO r FROM pol.action_request q
      LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
      LEFT JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = q.id
     WHERE q.tenant_id = p_tenant AND q.id = p_request AND q.scope_id = p_scope;
    -- the same answer for no such request and for somebody else's
    IF NOT FOUND OR NOT (r.requested_by = me OR votes) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    doc := coalesce(r.kept, CASE WHEN jsonb_typeof(r.payload->'requested_payload') = 'object' THEN r.payload->'requested_payload' END);
    SELECT coalesce(array_agg((v #>> '{}')::uuid), '{}') INTO ids FROM jsonb_path_query(coalesce(doc, '{}'::jsonb), 'strict $.**') v
     WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
        'amount', r.payload->'amount', 'currency', r.payload->'currency',
        -- null: the request was made without one (K-156 (4)), and the page says so
        'document', doc,
        'names', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'label', n.label) || coalesce(n.facts, '{}'::jsonb) ORDER BY n.kind, n.label, n.id), '[]'::jsonb) FROM api._ui_names(p_tenant, ids, votes) n)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

DO $$ DECLARE f regprocedure; BEGIN
    FOREACH f IN ARRAY ARRAY['api._ui_may_vote(text,uuid)','api._ui_open_requests(text,uuid,text)','api._ui_names(uuid,uuid[],boolean)','api.ui_review_subject(text,uuid,uuid,uuid)']::regprocedure[] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    END LOOP;
    GRANT EXECUTE ON FUNCTION api.ui_review_subject(text,uuid,uuid,uuid) TO c10_app_writer;
END $$;
