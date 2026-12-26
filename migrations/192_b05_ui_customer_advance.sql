-- 192 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the sales reads know a customer's advance.
-- Requires 179 to 191. Reads only; it writes nothing. It opens authority once: who may use an advance at a shop (AllocateOpenItem) reads the counter of that shop.
--   * ui_sales_counter: advances, the customers' money this shop still holds, with what was asked for giving it back (outdated: used in between; approver_involved: the
--     approval does not count). customer_advance_allowed among the settings; advance_missing when the account is not chosen (sales go on). Each open bill names its open item and says
--     whether its customer has a name of their own (named): only then can money stay in it.
--   * ui_sales_report, daily_sales: received is cash for sales only. advance_in and advance_back are the cash that came and went for no sale; from_advance is what bills took
--     out of advances, on the day they took it, and moves no cash. Cash of a day = received + advance_in - given_back - advance_back.
--   * ui_sales_report, customer_payments: every row says what it is (kind); an advance names no sale. All rows but FROM_ADVANCE add up to the cash.
--   * ui_sale: a payment out of an advance says so and stands at the moment it was used.
--   * api._ui_names: a customer's advance and a customer's cash by the customer, for the review page. It was called a supplier's bill.
-- K-3: replaces three functions of 186 and one of 188, by body hash; everything else in them is as it was.
-- Renumbering: the file name and the '192' in the messages. Tests: tests/b05-customer-advance-reads-postgres.mjs (receipt key b05_customer_advance_reads_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regprocedure('api._advance_refund_plan(uuid,jsonb)') IS NULL THEN RAISE EXCEPTION '192 requires 191' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.ui_sales_counter(text,uuid,uuid,uuid,uuid,text)', '52a7016d39d75816e5ab9126355f33c63b89c339ee728c7ef870a2c5b59c00fc'),
        ('api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)', 'ae7a6d2cafe30fb70844708d12b9b2032051db6c58a37476817e1ea2e97c1c8a'),
        ('api.ui_sale(text,uuid,uuid,uuid)', '9a31c1d2a5948e9f3a698a73c98662f9ec1577885924be4301f2435afc0d0d90'),
        ('api._ui_names(uuid,uuid[],boolean)', '0bf5c132ae9195d4840ae4ba87fe832e8c13b0220b0d82008328db054c673eb5')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '192 base differs from the reviewed body of 186 or 188: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- every advance of a business, or of one shop of it (private): the open item, the cash that brought it and who took it
CREATE FUNCTION api._customer_advances(p_tenant uuid, p_business uuid, p_site uuid) RETURNS TABLE (id uuid, tender_id uuid, party_id uuid, entity_id uuid, site_id uuid, currency text, amount numeric, taken_at timestamptz, recorded_at timestamptz, actor_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT i.id, t.id, i.party_id, i.entity_id, l.site_id, i.currency::text, i.original_amount, t.actual_at, i.created_at, t.actor_id
      FROM fin.journal j JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id AND l.credit_base > 0 JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.journal_line_id = l.id
      JOIN pay.tender t ON t.tenant_id = p_tenant AND t.occurrence_id = j.occurrence_id AND t.direction = 'INFLOW'
     WHERE j.tenant_id = p_tenant AND j.effect_slot = 'pay.customer_advance' AND l.business_id = p_business AND (p_site IS NULL OR l.site_id = p_site)
$$;
REVOKE ALL ON FUNCTION api._customer_advances(uuid, uuid, uuid) FROM PUBLIC;
-- what a customer still owes one shop for its sales (private). An advance may go back all the same; who gives it and who approves it see this first (K-186 (1))
CREATE FUNCTION api._customer_owes(p_tenant uuid, p_site uuid, p_party uuid, p_currency text) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(sum(greatest(api._order_unpaid(p_tenant, o.open_item_id), 0)), 0) FROM com.customer_order o
     WHERE o.tenant_id = p_tenant AND o.site_id = p_site AND o.customer_id = p_party AND o.currency = p_currency AND o.open_item_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION api._customer_owes(uuid, uuid, uuid, text) FROM PUBLIC;
ALTER FUNCTION api._customer_owes(uuid, uuid, uuid, text) OWNER TO c10_definer;
ALTER FUNCTION api._customer_advances(uuid, uuid, uuid) OWNER TO c10_definer;

CREATE OR REPLACE FUNCTION api.ui_sales_counter(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_find text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; ent uuid; st com.sales_setting; pr com.price_rule;
        a text; lack text[] := '{}'; short text[] := '{}'; loc uuid; owes jsonb; held jsonb; result jsonb; owner_reads boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender','RecordVerifiedRefund','AllocateOpenItem']);
    owner_reads := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a counter is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    -- A catalog probe names no shop. It proves authority and reads nothing.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    -- a grant of a shop reads that shop; the Owner any shop under the scope selected
    IF p_site IS NULL OR (place.scope_kind='SITE' AND place.site_id<>p_site) OR (place.business_id IS NOT NULL AND place.business_id IS DISTINCT FROM p_business)
       OR (place.scope_kind<>'SITE' AND NOT owner_reads)
       OR NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site AND s.business_id=p_business) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.entity_id INTO ent FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.site_id=p_site AND x.scope_kind='SITE' AND x.valid_to IS NULL;

    -- what is missing, by the name of the hold the command would give
    SELECT x.* INTO st FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=p_business ORDER BY x.revision DESC LIMIT 1;
    IF NOT FOUND THEN lack := lack || 'SALES_SETTINGS_MISSING'::text;
    ELSE BEGIN loc := api._sell_from(p_tenant, st.id, p_site); EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || 'SELL_FROM_MISSING'::text; END; END IF;
    BEGIN pr := api._price_version_at(p_tenant, api._sales_business_scope(p_tenant, p_business), at);
    EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || 'PRICE_LIST_MISSING'::text; END;
    BEGIN PERFORM api._business_day(p_tenant, p_business, at); EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || 'BUSINESS_TIMEZONE_HELD'::text; END;
    IF org.site_state(p_tenant, p_site, at) IS DISTINCT FROM 'ACTIVE' THEN lack := lack || 'sale_site_not_active'::text; END IF;
    FOREACH a IN ARRAY ARRAY['CommitOrder','RecordCashTender'] LOOP
        IF NOT api._has_effect_rule(p_tenant, a, at) THEN
            lack := lack || CASE a WHEN 'CommitOrder' THEN 'SALE_POLICY_HELD' ELSE 'CASH_TENDER_POLICY_HELD' END; END IF;
    END LOOP;
    FOREACH a IN ARRAY ARRAY['COST_OF_GOODS','SALES_REVENUE','CUSTOMER_RECEIVABLE'] || CASE WHEN st.max_discount_percent > 0 THEN ARRAY['SALES_DISCOUNT'] ELSE '{}' END LOOP
        BEGIN PERFORM api._account_role_at(p_tenant, ent, p_business, a, at);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || ('ACCOUNT_ROLE_UNASSIGNED:'||a); END;
    END LOOP;

    IF st.customer_advance_allowed THEN
        BEGIN PERFORM api._account_role_at(p_tenant, ent, p_business, 'CUSTOMER_ADVANCE', at);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN short := ARRAY['ACCOUNT_ROLE_UNASSIGNED:CUSTOMER_ADVANCE']; END; END IF;

    -- the bills of this shop that are not paid in full, oldest first
    WITH gone AS MATERIALIZED (SELECT r.order_id, sum(r.net_amount) AS net FROM com.return_case r JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=r.order_id WHERE r.tenant_id=p_tenant AND o.site_id=p_site GROUP BY 1
    ), bills AS (
        SELECT o.id, o.order_code, o.open_item_id, o.customer_id, o.sold_at, o.on_credit, o.cash_shift_id, o.currency, o.net_amount,
               o.net_amount - coalesce(g.net, 0) - coalesce(sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END), 0) AS owed
          FROM com.customer_order o LEFT JOIN fin.open_item_allocation x ON x.tenant_id=o.tenant_id AND x.open_item_id=o.open_item_id LEFT JOIN gone g ON g.order_id=o.id
         WHERE o.tenant_id=p_tenant AND o.site_id=p_site AND o.open_item_id IS NOT NULL
           AND NOT EXISTS (SELECT FROM com.order_cancellation z WHERE z.tenant_id=p_tenant AND z.order_id=o.id)
         GROUP BY o.id, g.net
    ), open AS (SELECT b.*, row_number() OVER (ORDER BY b.on_credit, b.sold_at, b.id) AS n FROM bills b WHERE b.owed > 0)
    SELECT jsonb_build_object('unpaid_count', (SELECT count(*) FROM open),
             'unpaid', coalesce(jsonb_agg(jsonb_build_object('order_id', z.id, 'order_code', z.order_code, 'open_item_id', z.open_item_id, 'named', NOT api._stands_for_walk_ins(p_tenant, z.customer_id), 'customer_id', z.customer_id, 'customer_label', p.name, 'sold_at', z.sold_at,
               'on_credit', z.on_credit, 'cash_shift_id', z.cash_shift_id, 'currency', z.currency, 'net', trim_scale(z.net_amount)::text, 'owed', trim_scale(z.owed)::text) ORDER BY z.n), '[]'))
      INTO owes FROM open z JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=z.customer_id WHERE z.n <= 200;
    -- the sales of this shop that were taken back, whole or in part, and whose cash is still here, oldest first
    WITH whole AS (
        SELECT o.id, o.order_code, o.currency, p.name, c.cancelled_at AS at, sum(a.amount) AS amount, true AS whole
          FROM com.order_cancellation c JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=c.order_id JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=o.customer_id
          JOIN fin.open_item_allocation a ON a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id AND a.original_allocation_id IS NULL
         WHERE c.tenant_id=p_tenant AND o.site_id=p_site AND NOT EXISTS (SELECT FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=a.id)
         GROUP BY o.id, o.order_code, o.currency, p.name, c.cancelled_at
    ), part AS (
        SELECT o.id, o.order_code, o.currency, p.name, r.at, coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a
                 WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id), 0) - (o.net_amount - r.net) AS amount, false AS whole
          FROM (SELECT x.order_id, max(x.returned_at) AS at, sum(x.net_amount) AS net FROM com.return_case x WHERE x.tenant_id=p_tenant GROUP BY 1) r
          JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=r.order_id JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=o.customer_id WHERE o.site_id=p_site AND o.open_item_id IS NOT NULL
    ), back AS (SELECT z.*, row_number() OVER (ORDER BY z.at, z.id) AS n FROM (SELECT * FROM whole UNION ALL SELECT * FROM part WHERE part.amount>0) z)
    SELECT owes || jsonb_build_object('give_back_count', (SELECT count(*) FROM back), 'give_back', coalesce(jsonb_agg(jsonb_build_object('order_id', b.id, 'order_code', b.order_code,
             'customer_label', b.name, 'cancelled_at', b.at, 'whole', b.whole, 'currency', b.currency, 'amount', trim_scale(b.amount)::text) ORDER BY b.n), '[]')) INTO owes FROM back b WHERE b.n <= 200;
    -- the customers' money this shop still holds, oldest first; and what was asked for giving it back. The request comes back whole, so closing the page forgets
    -- nothing. An advance used in between has another rest: that request is outdated. Who took the money cannot be the one who approves (191)
    SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish, 'refund', k.document)
             ORDER BY k.asked_at DESC, k.request_id), '[]') INTO held FROM api._ui_open_requests(p_subject, p_tenant, 'RecordVerifiedRefund') k;
    PERFORM api._aud_context(p_tenant);
    WITH kept AS (SELECT z.*, row_number() OVER (ORDER BY z.taken_at, z.id) AS n FROM (SELECT x.*, api._order_unpaid(p_tenant, x.id) AS left_over FROM api._customer_advances(p_tenant, p_business, p_site) x) z WHERE z.left_over > 0
    ), asked AS (SELECT k.id, r.value || jsonb_build_object('outdated', v.old, 'approver_involved', v.involved, 'can_finish', (r.value->>'can_finish')::boolean AND NOT v.old AND NOT v.involved) AS facts, r.ordinality AS m
          FROM kept k JOIN jsonb_array_elements(held) WITH ORDINALITY r ON r.value#>>'{refund,refund_id}' = k.id::text
          CROSS JOIN LATERAL (SELECT (r.value#>>'{refund,amount}')::numeric <> k.left_over AS old,
                 EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=(r.value->>'request_id')::uuid AND d.decision='APPROVE' AND d.reviewer_id=k.actor_id) AS involved) v)
    SELECT owes || jsonb_build_object('advances_count', (SELECT count(*) FROM kept), 'advances', coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'tender_id', k.tender_id, 'customer_id', k.party_id, 'customer_label', p.name,
             'taken_at', k.taken_at, 'currency', k.currency, 'amount', trim_scale(k.amount)::text, 'left', trim_scale(k.left_over)::text, 'owes', trim_scale(api._customer_owes(p_tenant, p_site, k.party_id, k.currency))::text,
             'requests', (SELECT coalesce(jsonb_agg(a.facts ORDER BY a.m), '[]') FROM asked a WHERE a.id=k.id)) ORDER BY k.n), '[]'))
      INTO owes FROM kept k JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=k.party_id WHERE k.n <= 200;

    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'site_id', p_site, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site),
        'missing', to_jsonb(lack),
        'settings', CASE WHEN st.id IS NOT NULL THEN jsonb_build_object('max_discount_percent', trim_scale(st.max_discount_percent)::text, 'customer_credit_allowed', st.customer_credit_allowed,
            'walk_in_unpaid_stops_next_sale', st.walk_in_unpaid_stops_next_sale, 'cash_only_into_own_drawer', st.cash_only_into_own_drawer,
            'customer_advance_allowed', st.customer_advance_allowed) END,
        -- an advance needs an account of its own. Sales go on without it, so it is not in 'missing'
        'advance_missing', to_jsonb(short),
        'walk_in', (SELECT jsonb_build_object('id', p.id, 'label', p.name) FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=st.walk_in_customer_id),
        'sells_from', (SELECT jsonb_build_object('id', l.id, 'label', l.location_code) FROM org.location l WHERE l.tenant_id=p_tenant AND l.id=loc),
        'price_list', CASE WHEN pr.id IS NOT NULL THEN jsonb_build_object('id', pr.id, 'effective_from', pr.effective_from, 'currency', pr.definition#>>'{parameters,currency}',
            'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', i.name, 'uom_id', l.uom_id, 'unit', u.unit_code, 'unit_price', trim_scale(l.unit_price)::text,
                        'on_sale', (api._item_profile_at(p_tenant, p_business, l.item_id, at)).can_sell) ORDER BY l.line_no), '[]')
                        FROM com.price_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id
                       WHERE l.tenant_id=p_tenant AND l.price_draft_id=pr.id)) END,
        'customers', c.people, 'customers_more', c.more,
        -- a closed drawer is not listed; whose drawer it is is said only as 'mine'
        'drawers', api._sales_drawers(p_tenant, p_site, me)) || owes
      INTO result FROM api._sales_customers(p_tenant, p_business, at, st.walk_in_customer_id, p_find) c;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_sales_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); as_of_time timestamptz := coalesce(p_as_of, statement_timestamp()); place iam.scope_registry;
        is_owner boolean; sees_cost boolean; only_entity uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PostJournal','SetSalesSettings'] || CASE WHEN p_report='daily_sales' THEN '{}' ELSE ARRAY['CommitOrder','RecordCashTender','CancelOrder','AcceptReturn','RecordVerifiedRefund'] END);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); sees_cost := is_owner;
    IF NOT sees_cost THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'PostJournal'); sees_cost := true; EXCEPTION WHEN insufficient_privilege THEN NULL; END; END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('sales','customer_dues','customer_payments','daily_sales') THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: sales are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL) OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid sales report request' USING ERRCODE='22023'; END IF;
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', as_of_time, 'complete', false, 'rows', '[]'::jsonb); END IF;
    -- R-08 grants do not inherit: staff select exactly the scope their grant names
    IF NOT is_owner AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END) OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business) OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;

    -- One statement, one snapshot.
    WITH sold AS MATERIALIZED (
        SELECT o.id, o.order_code, o.customer_id, o.entity_id, o.site_id, o.currency, o.sold_at, o.on_credit, o.gross_amount, o.discount_amount, o.net_amount, o.occurrence_id, o.journal_id, o.open_item_id,
               to_date(right(o.code_prefix, 6), 'YYMMDD') AS day, z.id AS back_id, z.cancelled_at, z.occurrence_id AS back_occurrence, z.journal_id AS back_journal
          FROM com.customer_order o LEFT JOIN com.order_cancellation z ON z.tenant_id=p_tenant AND z.order_id=o.id AND z.created_at<=as_of_time
         WHERE o.tenant_id=p_tenant AND o.business_id=p_business AND o.created_at<=as_of_time AND (p_site IS NULL OR o.site_id=p_site) AND (only_entity IS NULL OR o.entity_id=only_entity)
    ), parts AS MATERIALIZED (   -- some of the goods came back: each return, and what of its goods was thrown away
        SELECT r.id, r.order_id, r.returned_at, r.gross_amount AS gross, r.net_amount AS net, l.cost, l.waste, row_number() OVER (PARTITION BY r.order_id ORDER BY r.returned_at DESC, r.id) AS newest
          FROM com.return_case r JOIN sold s ON s.id=r.order_id
          JOIN (SELECT x.parent_id, sum(x.cost_amount) AS cost, coalesce(sum(x.cost_amount) FILTER (WHERE x.disposition='DISCARD'), 0) AS waste FROM com.return_line x WHERE x.tenant_id=p_tenant GROUP BY 1) l ON l.parent_id=r.id
         WHERE r.tenant_id=p_tenant AND r.created_at<=as_of_time
    ), settled AS MATERIALIZED (
        SELECT x.id, x.created_at, x.open_item_id, x.tender_id, x.original_allocation_id, x.occurrence_id, x.amount, CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END AS net
          FROM fin.open_item_allocation x JOIN sold s ON s.open_item_id=x.open_item_id WHERE x.tenant_id=p_tenant AND x.created_at<=as_of_time
    ), kept AS MATERIALIZED (   -- a customer's advance (190): cash that came for no sale, and the same money given back (191)
        SELECT z.id, z.tender_id, z.party_id, z.entity_id, z.site_id, z.currency, r.id AS back_id, r.actual_at AS back_at, z.taken_at, z.amount, r.amount AS back
          FROM api._customer_advances(p_tenant, p_business, p_site) z LEFT JOIN pay.tender r ON r.tenant_id=p_tenant AND r.refund_of_advance_id=z.id AND r.created_at<=as_of_time
         WHERE p_report IN ('customer_payments','daily_sales') AND z.recorded_at<=as_of_time AND (only_entity IS NULL OR z.entity_id=only_entity)
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant, p_scope, p_business, p_site, extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text||coalesce(':'||back_id, ''), ',' ORDER BY id) FROM sold), (SELECT string_agg(id::text, ',' ORDER BY id) FROM settled), (SELECT string_agg(id::text, ',' ORDER BY id) FROM parts))::text
                || coalesce((SELECT string_agg(id::text||coalesce(':'||back_id, ''), ',' ORDER BY id) FROM kept), ''), 'UTF8')), 'hex') AS fingerprint
    ), bill AS (
        SELECT s.*, coalesce(p.paid, 0) AS paid, coalesce(g.net, 0) AS returned, coalesce(g.gross, 0)=s.gross_amount AS all_back,
               CASE WHEN s.back_id IS NULL THEN greatest(s.net_amount-coalesce(g.net, 0)-coalesce(p.paid, 0), 0) ELSE 0 END AS owed,
               CASE WHEN s.back_id IS NULL THEN greatest(coalesce(p.paid, 0)-(s.net_amount-coalesce(g.net, 0)), 0) ELSE coalesce(p.paid, 0) END AS to_give_back
          FROM sold s LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY 1) p ON p.open_item_id=s.open_item_id
          LEFT JOIN (SELECT order_id, sum(net) AS net, sum(gross) AS gross FROM parts GROUP BY 1) g ON g.order_id=s.id
    ), taken AS (   -- cash that goes back is counted when it goes back, not when it came; kind says what each row is, and only FROM_ADVANCE moves no cash
        SELECT x.id, coalesce(r.id, x.tender_id) AS tender_id, x.net, x.original_allocation_id, s.id AS order_id, s.order_code, s.customer_id, s.entity_id, s.site_id, s.currency, v.at AS actual_at, v.kind,
               CASE WHEN p_report='daily_sales' THEN api._business_day(p_tenant, p_business, v.at) END AS day
          FROM settled x JOIN sold s ON s.open_item_id=x.open_item_id JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
          LEFT JOIN pay.tender r ON r.tenant_id=p_tenant AND r.refund_of_allocation_id=x.original_allocation_id AND r.occurrence_id=x.occurrence_id
          -- a bill settled out of an advance: that cash came on another day and is counted there
          CROSS JOIN LATERAL (SELECT CASE WHEN x.original_allocation_id IS NOT NULL THEN 'GIVEN_BACK' WHEN x.occurrence_id<>t.occurrence_id THEN 'FROM_ADVANCE' ELSE 'BILL' END AS kind,
                 CASE WHEN x.original_allocation_id IS NULL AND x.occurrence_id<>t.occurrence_id THEN x.created_at ELSE coalesce(r.actual_at, t.actual_at) END AS at) v WHERE p_report IN ('customer_payments','daily_sales')
        UNION ALL
        SELECT m.id, m.tender_id, m.net, NULL, NULL, NULL, z.party_id, z.entity_id, z.site_id, z.currency, m.at, m.kind, CASE WHEN p_report='daily_sales' THEN api._business_day(p_tenant, p_business, m.at) END
          FROM kept z CROSS JOIN LATERAL (VALUES (z.id, z.tender_id, z.amount, z.taken_at, 'ADVANCE'), (z.back_id, z.back_id, -z.back, z.back_at, 'ADVANCE_BACK')) m(id, tender_id, net, at, kind) WHERE m.id IS NOT NULL
    ), cost AS (
        -- the goods of a sale, and of one taken back: every journal of its occurrence but the sale's own
        SELECT s.id, j.occurrence_id=s.occurrence_id AS out, sum(l.debit_base) AS cost FROM sold s JOIN fin.journal j ON j.tenant_id=p_tenant AND j.occurrence_id IN (s.occurrence_id, s.back_occurrence) AND j.id<>s.journal_id AND j.id IS DISTINCT FROM s.back_journal
          JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.journal_id=j.id WHERE p_report='daily_sales' AND sees_cost GROUP BY 1, 2
    ), days AS (   -- each on its own day: what was sold, what came in and went back, what was taken back
        SELECT u.site_id, u.entity_id, u.currency, u.day, sum(u.orders) AS orders, sum(u.gross) AS gross, sum(u.discount) AS discount, sum(u.net) AS net, sum(u.owed) AS owed, sum(u.cost) AS cost,
               sum(u.received) AS received, sum(u.given_back) AS given_back, sum(u.back_orders) AS back_orders, sum(u.back_parts) AS back_parts, sum(u.back_waste) AS back_waste, sum(u.back_net) AS back_net, sum(u.to_give_back) AS to_give_back, sum(u.back_cost) AS back_cost,
               sum(u.from_advance) AS from_advance, sum(u.advance_in) AS advance_in, sum(u.advance_back) AS advance_back
          FROM (SELECT b.site_id, b.entity_id, b.currency, b.day, 1 AS orders, b.gross_amount AS gross, b.discount_amount AS discount, b.net_amount AS net, b.owed, coalesce(c.cost, 0) AS cost,
                       0 AS received, 0 AS given_back, 0 AS back_orders, 0 AS back_net, 0 AS to_give_back, 0 AS back_cost, 0 AS back_parts, 0 AS back_waste,
                       0 AS from_advance, 0 AS advance_in, 0 AS advance_back
                  FROM bill b LEFT JOIN cost c ON c.id=b.id AND c.out WHERE p_report='daily_sales'
                UNION ALL SELECT t.site_id, t.entity_id, t.currency, t.day, 0, 0, 0, 0, 0, 0, CASE WHEN t.kind='BILL' THEN t.net ELSE 0 END, CASE WHEN t.kind='GIVEN_BACK' THEN -t.net ELSE 0 END, 0, 0, 0, 0, 0, 0,
                       CASE WHEN t.kind='FROM_ADVANCE' THEN t.net ELSE 0 END, CASE WHEN t.kind='ADVANCE' THEN t.net ELSE 0 END, CASE WHEN t.kind='ADVANCE_BACK' THEN -t.net ELSE 0 END FROM taken t WHERE p_report='daily_sales'
                UNION ALL SELECT b.site_id, b.entity_id, b.currency, api._business_day(p_tenant, p_business, b.cancelled_at), 0, 0, 0, 0, 0, 0, 0, 0, 1, b.net_amount, b.to_give_back, coalesce(c.cost, 0), 0, 0, 0, 0, 0
                  FROM bill b LEFT JOIN cost c ON c.id=b.id AND NOT c.out WHERE p_report='daily_sales' AND b.back_id IS NOT NULL
                -- what is still to be given back stands on the day of the newest return of that sale
                UNION ALL SELECT b.site_id, b.entity_id, b.currency, api._business_day(p_tenant, p_business, k.returned_at), 0, 0, 0, 0, 0, 0, 0, 0, 0, k.net, CASE WHEN k.newest=1 THEN b.to_give_back ELSE 0 END, k.cost, 1, k.waste, 0, 0, 0
                  FROM parts k JOIN bill b ON b.id=k.order_id WHERE p_report='daily_sales') u GROUP BY 1, 2, 3, 4
    ), listed AS (
        SELECT row_number() OVER (ORDER BY CASE WHEN p_report='customer_dues' THEN c.name END, CASE WHEN p_report='customer_dues' THEN b.sold_at END, b.sold_at DESC, b.id) AS n, b.site_id, b.entity_id, b.currency,
               jsonb_build_object('id', b.id, 'order_code', b.order_code, 'day', b.day, 'sold_at', b.sold_at, 'customer_id', b.customer_id, 'customer_label', c.name, 'on_credit', b.on_credit,
                 'gross', trim_scale(b.gross_amount)::text, 'discount', trim_scale(b.discount_amount)::text, 'net', trim_scale(b.net_amount)::text, 'paid', trim_scale(b.paid)::text, 'owed', trim_scale(b.owed)::text,
                 'cancelled_at', b.cancelled_at, 'returned', trim_scale(b.returned)::text, 'to_give_back', trim_scale(b.to_give_back)::text,
                 'state', CASE WHEN b.back_id IS NOT NULL THEN 'CANCELLED' WHEN b.all_back THEN 'RETURNED' WHEN b.owed=0 THEN 'PAID' WHEN b.paid=0 THEN 'UNPAID' ELSE 'PARTIAL' END) AS facts
          FROM bill b JOIN mdm.party c ON c.tenant_id=p_tenant AND c.id=b.customer_id WHERE p_report='sales' OR (p_report='customer_dues' AND b.owed>0)
        UNION ALL
        SELECT row_number() OVER (ORDER BY t.actual_at DESC, t.id), t.site_id, t.entity_id, t.currency,
               jsonb_build_object('id', t.id, 'tender_id', t.tender_id, 'order_id', t.order_id, 'order_code', t.order_code, 'customer_id', t.customer_id, 'customer_label', c.name, 'paid_at', t.actual_at, 'kind', t.kind, 'amount', trim_scale(t.net)::text)
          FROM taken t JOIN mdm.party c ON c.tenant_id=p_tenant AND c.id=t.customer_id WHERE p_report='customer_payments'
        UNION ALL
        SELECT row_number() OVER (ORDER BY d.day DESC, s.name, d.site_id, d.entity_id, d.currency), d.site_id, d.entity_id, d.currency,
               jsonb_build_object('id', d.day||':'||d.site_id||':'||d.entity_id||':'||d.currency, 'day', d.day, 'orders', d.orders, 'gross', trim_scale(d.gross)::text, 'discount', trim_scale(d.discount)::text, 'net', trim_scale(d.net)::text,
                 'received', trim_scale(d.received)::text, 'owed', trim_scale(d.owed)::text, 'back_orders', d.back_orders, 'back_parts', d.back_parts, 'back_net', trim_scale(d.back_net)::text, 'given_back', trim_scale(d.given_back)::text,
                 'to_give_back', trim_scale(d.to_give_back)::text, 'from_advance', trim_scale(d.from_advance)::text, 'advance_in', trim_scale(d.advance_in)::text, 'advance_back', trim_scale(d.advance_back)::text) || CASE WHEN sees_cost THEN jsonb_build_object('cost', trim_scale(d.cost)::text, 'back_cost', trim_scale(d.back_cost)::text, 'back_waste', trim_scale(d.back_waste)::text) ELSE '{}' END
          FROM days d JOIN org.site s ON s.tenant_id=p_tenant AND s.id=d.site_id
    )
    SELECT jsonb_build_object('as_of', as_of_time, 'page', p_page, 'snapshot', (SELECT fingerprint FROM basis), 'next_page', CASE WHEN (SELECT count(*) FROM listed)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete', p_page=0 AND (SELECT count(*) FROM listed)<=500, 'business_id', p_business, 'site_id', p_site,
        'rows', coalesce(jsonb_agg(z.facts || jsonb_build_object('business_id', p_business, 'site_id', z.site_id, 'site_label', s.name, 'entity_label', e.legal_name, 'currency', z.currency) ORDER BY z.n), '[]'))
      INTO result FROM listed z JOIN org.site s ON s.tenant_id=p_tenant AND s.id=z.site_id JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=z.entity_id
     WHERE z.n>p_page::bigint*500 AND z.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_sale(p_subject text, p_tenant uuid, p_scope uuid, p_order uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; o com.customer_order; me uuid; z com.order_cancellation; st com.sales_setting; owner_reads boolean; asked jsonb := '[]'; parts jsonb := '[]'; hands uuid[]; partly boolean; step record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender','CancelOrder','AcceptReturn','RecordVerifiedRefund','SetSalesSettings','PostJournal']);
    owner_reads := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_order IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id=p_tenant AND x.id=p_order;
    -- an unknown sale and one of another place are refused alike
    IF NOT FOUND OR (place.site_id IS NOT NULL AND place.site_id<>o.site_id) OR (place.business_id IS NOT NULL AND place.business_id<>o.business_id) OR (place.entity_id IS NOT NULL AND place.entity_id<>o.entity_id)
       OR (NOT owner_reads AND place.scope_kind NOT IN ('SITE','BUSINESS')) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.* INTO z FROM com.order_cancellation x WHERE x.tenant_id=p_tenant AND x.order_id=o.id;
    SELECT x.* INTO st FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=o.business_id ORDER BY x.revision DESC LIMIT 1;
    partly := EXISTS (SELECT FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id);
    -- asked for and not done yet (K-156): the whole question comes back, so closing the page forgets nothing. An approval by somebody who had a hand in the sale
    -- does not count (180), and the page says so before anybody presses the button
    IF z.id IS NULL THEN
        hands := com.sale_hands(p_tenant, o.id);
        SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                 'can_finish', k.can_finish AND NOT v.involved, 'approver_involved', v.involved, 'return', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]') INTO asked
          FROM api._ui_open_requests(p_subject, p_tenant, 'CancelOrder') k
          CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=k.request_id AND d.decision='APPROVE' AND d.reviewer_id = ANY (hands)) AS involved) v
         WHERE k.document->>'order_id' = o.id::text AND NOT partly;   -- after a part came back nobody can take back the whole (184)
        PERFORM api._aud_context(p_tenant);
        -- the same for a part. When another part came back in between, this one is another return than the one that was approved, and has to be asked again
        SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                 'can_finish', k.can_finish AND NOT v.involved AND v.stands, 'approver_involved', v.involved, 'outdated', NOT v.stands, 'return', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]') INTO parts
          FROM api._ui_open_requests(p_subject, p_tenant, 'AcceptReturn') k
          CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=k.request_id AND d.decision='APPROVE' AND d.reviewer_id = ANY (hands)) AS involved,
                                     api._return_request_stands(p_tenant, k.request_id, k.document) AS stands) v
         WHERE k.document->>'order_id' = o.id::text;
        PERFORM api._aud_context(p_tenant);
    END IF;
    -- the next cash to give back for a part: the newest return that is still owed something, out of the payment that covers it with the fewest steps.
    -- A return this person approved comes last: they may not give its money (185)
    SELECT r.id AS return_id, a.tender_id, t.actual_at, t.currency, least(r.owed, a.rest) AS amount INTO step
      FROM (SELECT x.id, x.returned_at, x.approver_id, com.return_owed_back(p_tenant, x.id) AS owed FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id) r
      JOIN (SELECT y.id, y.tender_id, y.amount - coalesce((SELECT sum(b.amount) FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=y.id), 0) AS rest
              FROM fin.open_item_allocation y WHERE y.tenant_id=p_tenant AND y.open_item_id=o.open_item_id AND y.original_allocation_id IS NULL) a ON a.rest>0
      JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id
     WHERE r.owed>0 ORDER BY (r.approver_id=me), r.returned_at DESC, r.id, (a.rest>=r.owed) DESC, t.actual_at DESC, a.id LIMIT 1;
    SELECT jsonb_build_object('complete', true, 'as_of', clock_timestamp(), 'requests', asked, 'return_requests', parts,
        -- what this business asks for a return, and the last day somebody can ask for one; null: no limit
        'return_rules', jsonb_build_object('paper_required', coalesce(st.return_paper_required, false), 'days_limit', st.return_days_limit, 'last_day', api._return_last_day(p_tenant, o.id),
            'too_late', coalesce(api._business_day(p_tenant, o.business_id, clock_timestamp()) > api._return_last_day(p_tenant, o.id), false)),
        -- some of the goods came back: when, why, how much of what, and what became of it
        'returned', trim_scale(com.bill_returned(p_tenant, o.open_item_id))::text,
        'returns', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'returned_at', x.returned_at, 'reason', x.reason, 'net', trim_scale(x.net_amount)::text,
                      'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', n.line_no, 'item_label', i.name, 'qty', trim_scale(n.qty)::text, 'unit', u.unit_code, 'condition', n.condition, 'disposition', n.disposition,
                                  'net', trim_scale(n.net_amount)::text) ORDER BY n.line_no) FROM com.return_line n JOIN com.order_line l ON l.tenant_id=p_tenant AND l.id=n.original_line_id
                                  JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=n.uom_id WHERE n.tenant_id=p_tenant AND n.parent_id=x.id)) ORDER BY x.returned_at, x.id), '[]')
                      FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id),
        'refund', CASE WHEN step.return_id IS NOT NULL THEN jsonb_build_object('return_id', step.return_id, 'tender_id', step.tender_id, 'paid_at', step.actual_at, 'amount', trim_scale(step.amount)::text, 'currency', step.currency,
            'all', trim_scale((SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id)
                              - (o.net_amount - com.bill_returned(p_tenant, o.open_item_id)))::text,
            'cash_only_from_own_drawer', st.cash_only_into_own_drawer, 'drawers', api._sales_drawers(p_tenant, o.site_id, me)) END,
        -- taken back: when and why, and each payment that is still to be given back, whole, with the drawers of this shop it can go out of
        'cancellation', CASE WHEN z.id IS NOT NULL THEN jsonb_build_object('id', z.id, 'cancelled_at', z.cancelled_at, 'reason', z.reason, 'paid', trim_scale(z.paid_amount)::text,
            'cash_only_from_own_drawer', st.cash_only_into_own_drawer, 'drawers', api._sales_drawers(p_tenant, o.site_id, me),
            'give_back', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', a.tender_id, 'paid_at', v.at, 'from_advance', v.used, 'amount', trim_scale(a.amount)::text, 'currency', t.currency) ORDER BY v.at, a.id), '[]')
                            FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id
                            CROSS JOIN LATERAL (SELECT a.occurrence_id<>t.occurrence_id AS used, CASE WHEN a.occurrence_id<>t.occurrence_id THEN a.created_at ELSE t.actual_at END AS at) v WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id AND a.original_allocation_id IS NULL
                             AND NOT EXISTS (SELECT FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=a.id))) END, 'id', o.id, 'order_code', o.order_code, 'sold_at', o.sold_at, 'business_id', o.business_id, 'business_label', b.name, 'site_id', o.site_id, 'site_label', s.name, 'entity_label', e.legal_name,
        'customer_id', o.customer_id, 'customer_label', c.name, 'on_credit', o.on_credit, 'currency', o.currency, 'gross', trim_scale(o.gross_amount)::text, 'discount', trim_scale(o.discount_amount)::text,
        'net', trim_scale(o.net_amount)::text, 'owed', trim_scale(api._order_unpaid(p_tenant, o.open_item_id))::text,
        'lines', (SELECT jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'item_id', l.item_id, 'uom_id', l.uom_id, 'precision', u.precision, 'left', trim_scale(l.qty - k.back)::text, 'returned', trim_scale(k.back)::text, 'item_label', i.name, 'qty', trim_scale(l.qty)::text, 'unit', u.unit_code, 'unit_price', trim_scale(l.unit_price)::text,
                    'gross', trim_scale(l.gross_amount)::text, 'discount', trim_scale(l.discount)::text, 'net', trim_scale(l.net_amount)::text) ORDER BY l.line_no)
                    FROM com.order_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id
                    CROSS JOIN LATERAL (SELECT coalesce(sum(n.qty), 0) AS back FROM com.return_line n WHERE n.tenant_id=p_tenant AND n.original_line_id=l.id) k WHERE l.tenant_id=p_tenant AND l.order_id=o.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tender_id', coalesce(r.id, a.tender_id), 'paid_at', v.at, 'from_advance', v.used, 'amount', trim_scale(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)::text) ORDER BY v.at, a.id), '[]')
                       FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id LEFT JOIN pay.tender r ON r.tenant_id=p_tenant AND r.refund_of_allocation_id=a.original_allocation_id AND r.occurrence_id=a.occurrence_id
                       -- settled out of an advance (190): it happened when the advance was used, not when that cash came
                       CROSS JOIN LATERAL (SELECT a.original_allocation_id IS NULL AND a.occurrence_id<>t.occurrence_id AS used, coalesce(r.actual_at, CASE WHEN a.occurrence_id<>t.occurrence_id THEN a.created_at ELSE t.actual_at END) AS at) v
                      WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id))
      INTO result FROM org.business b, org.site s, org.legal_entity e, mdm.party c
     WHERE b.tenant_id=p_tenant AND b.id=o.business_id AND s.tenant_id=p_tenant AND s.id=o.site_id AND e.tenant_id=p_tenant AND e.id=o.entity_id AND c.tenant_id=p_tenant AND c.id=o.customer_id;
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
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at) FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- whose drawer pays: the keeper's newest one at the shop the same request names, by the shop and the time it was opened
    UNION ALL SELECT i.id, 'DRAWER', w.d->>'site_label', w.d-'site_label' FROM ids i JOIN iam.principal o ON o.id = i.id JOIN ids x ON true JOIN org.site t ON t.tenant_id = p_tenant AND t.id = x.id
                CROSS JOIN LATERAL (SELECT api._ui_drawer(p_tenant, t.id, i.id) AS d) w WHERE w.d IS NOT NULL
    -- a line of a count that differs. Who may ask for its adjustment reads the books on the count page
    UNION ALL SELECT i.id, 'COUNT_DIFFERENCE', m.name, jsonb_build_object('difference', trim_scale(t.signed_base_delta)::text, 'unit', u.unit_code, 'counted', trim_scale(o.base_qty)::text)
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
$$;
