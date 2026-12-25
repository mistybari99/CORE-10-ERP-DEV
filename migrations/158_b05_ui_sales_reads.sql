-- 158 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): what the sales screens read.
-- Sources: Center H-21.4 R4 (the day's sales, with C10-CONNECT), H-21.5, H-21.12 (Owner reads, 114), H-20.3; screens S12, B40, B31, B37, B46.
-- Reads only: no command is opened, no table written, no function replaced.
--   * api.ui_sales_counter: everything one counter needs before a sale: the price list in force, the walk-in customer, the limits of the business,
--     its customers, the drawers open at this shop, the bills not paid here, and by name what is still missing (missing[]). It decides nothing:
--     CommitOrder (156) and RecordCashTender (157) check every point again.
--   * api.ui_sales_report: sales (one row per sale), customer_dues (what is still owed, bill by bill), customer_payments (one row per bill a payment
--     paid) and daily_sales (one row per shop and day: sold, taken in, still owed, and what the goods cost).
--   * api.ui_sale: one sale with its lines and payments, for the voucher.
--   * api.ui_sales_setup: the price lists and the sales settings of one business, with everything their two screens choose from (154, 155).
--   * api.ui_cash_drawers: the drawers of one shop, for opening, counting and releasing one (152). A running drawer's cash is not told.
-- The day of a sale is the day in its number, stored at the sale; the day of a payment is the business's own day of actual_at.
-- received is the money taken in that day, whichever day's sale it pays; owed is what the day's own sales still lack now. So the days of a shop
--   add up: net = received + owed, over all days.
-- Who reads. The counter: CommitOrder or RecordCashTender at exactly this shop. The reports: those two, SetSalesSettings or PostJournal at exactly the
--   scope selected (R-08); daily_sales only the last two. The Owner of the tenant reads all. What goods cost is shown to the Owner and PostJournal only.
--   PostJournal is K-1 HELD today, so for now that is the Owner alone.
-- A drawer's cash is never told here: who counts it must not know it (K-155). A stock quantity neither (K-152 (6)).
-- Paging as 143: 'as recorded up to as_of', tied to a digest (REPORT_CHANGED). Without the live synthetic marker: HELD, never an empty list.
-- Renumbering: the file name only. Tests: tests/b05-sales-reads-postgres.mjs (receipt key b05_sales_reads_postgres).
DO $check$ BEGIN
    IF to_regprocedure('api.commit_order(text,uuid,jsonb,text)') IS NULL OR to_regprocedure('api._cash_tender_request(jsonb)') IS NULL OR to_regprocedure('ops.cash_count_sheet_schema()') IS NULL THEN
        RAISE EXCEPTION '158 requires 152, 156 and 157' USING ERRCODE='55000'; END IF;
END $check$;

-- the customers of a business, at most 500, by name; p_find: only names that hold this text. more says how many more there are, so a list that is cut
-- never looks whole. credit: whether the person may owe at all; the walk-in customer (p_leave_out) is said elsewhere
CREATE FUNCTION api._sales_customers(p_tenant uuid, p_business uuid, p_at timestamptz, p_leave_out uuid, p_find text) RETURNS TABLE (people jsonb, more bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH c AS MATERIALIZED (
        SELECT p.id, p.name, row_number() OVER (ORDER BY p.name, p.id) AS n FROM mdm.party p
         WHERE p.tenant_id=p_tenant AND p.id IS DISTINCT FROM p_leave_out AND (p_find IS NULL OR strpos(lower(p.name), lower(p_find)) > 0)
           AND EXISTS (SELECT FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id AND r.role_key='customer') AND api._is_customer_of(p_tenant, p_business, p.id, p_at))
    SELECT (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', c.name, 'credit', NOT api._stands_for_walk_ins(p_tenant, c.id)) ORDER BY c.n), '[]') FROM c WHERE c.n <= 500),
           (SELECT greatest(count(*) - 500, 0) FROM c)
$$;
REVOKE ALL ON FUNCTION api._sales_customers(uuid, uuid, timestamptz, uuid, text) FROM PUBLIC;

-- ---------------------------------------------------------------- 1. the counter
CREATE FUNCTION api.ui_sales_counter(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_find text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; ent uuid; st com.sales_setting; pr com.price_rule;
        a text; lack text[] := '{}'; loc uuid; owes jsonb; result jsonb; owner_reads boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender']);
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
        IF NOT EXISTS (SELECT FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), a, at) x WHERE x.policy_version_id IS NOT NULL) THEN
            lack := lack || CASE a WHEN 'CommitOrder' THEN 'SALE_POLICY_HELD' ELSE 'CASH_TENDER_POLICY_HELD' END; END IF;
    END LOOP;
    FOREACH a IN ARRAY ARRAY['COST_OF_GOODS','SALES_REVENUE','CUSTOMER_RECEIVABLE'] || CASE WHEN st.max_discount_percent > 0 THEN ARRAY['SALES_DISCOUNT'] ELSE '{}' END LOOP
        BEGIN PERFORM api._account_role_at(p_tenant, ent, p_business, a, at);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || ('ACCOUNT_ROLE_UNASSIGNED:'||a); END;
    END LOOP;

    -- the bills of this shop that are not paid in full, oldest first
    WITH bills AS (
        SELECT o.id, o.order_code, o.customer_id, o.sold_at, o.on_credit, o.cash_shift_id, o.currency, o.net_amount,
               o.net_amount - coalesce(sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END), 0) AS owed
          FROM com.customer_order o LEFT JOIN fin.open_item_allocation x ON x.tenant_id=o.tenant_id AND x.open_item_id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.site_id=p_site AND o.open_item_id IS NOT NULL
         GROUP BY o.id
    ), open AS (SELECT b.*, row_number() OVER (ORDER BY b.on_credit, b.sold_at, b.id) AS n FROM bills b WHERE b.owed > 0)
    SELECT jsonb_build_object('unpaid_count', (SELECT count(*) FROM open),
             'unpaid', coalesce(jsonb_agg(jsonb_build_object('order_id', z.id, 'order_code', z.order_code, 'customer_id', z.customer_id, 'customer_label', p.name, 'sold_at', z.sold_at,
               'on_credit', z.on_credit, 'cash_shift_id', z.cash_shift_id, 'currency', z.currency, 'net', trim_scale(z.net_amount)::text, 'owed', trim_scale(z.owed)::text) ORDER BY z.n), '[]'))
      INTO owes FROM open z JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=z.customer_id WHERE z.n <= 200;

    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'site_id', p_site, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site),
        'missing', to_jsonb(lack),
        'settings', CASE WHEN st.id IS NOT NULL THEN jsonb_build_object('max_discount_percent', trim_scale(st.max_discount_percent)::text, 'customer_credit_allowed', st.customer_credit_allowed,
            'walk_in_unpaid_stops_next_sale', st.walk_in_unpaid_stops_next_sale, 'cash_only_into_own_drawer', st.cash_only_into_own_drawer) END,
        'walk_in', (SELECT jsonb_build_object('id', p.id, 'label', p.name) FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=st.walk_in_customer_id),
        'sells_from', (SELECT jsonb_build_object('id', l.id, 'label', l.location_code) FROM org.location l WHERE l.tenant_id=p_tenant AND l.id=loc),
        'price_list', CASE WHEN pr.id IS NOT NULL THEN jsonb_build_object('id', pr.id, 'effective_from', pr.effective_from, 'currency', pr.definition#>>'{parameters,currency}',
            'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', i.name, 'uom_id', l.uom_id, 'unit', u.unit_code, 'unit_price', trim_scale(l.unit_price)::text,
                        'on_sale', (api._item_profile_at(p_tenant, p_business, l.item_id, at)).can_sell) ORDER BY l.line_no), '[]')
                        FROM com.price_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id
                       WHERE l.tenant_id=p_tenant AND l.price_draft_id=pr.id)) END,
        'customers', c.people, 'customers_more', c.more,
        -- a closed drawer is not listed; whose drawer it is is said only as 'mine'
        'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', d.id, 'mine', d.custodian_id=me, 'opened_at', d.opened_at, 'currency', d.currency, 'state', d.now) ORDER BY (d.custodian_id=me) DESC, d.opened_at DESC, d.id), '[]')
                      FROM (SELECT c.*, coalesce((SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1), 'OPEN') AS now
                              FROM pay.cash_shift c WHERE c.tenant_id=p_tenant AND c.site_id=p_site) d WHERE d.now IN ('OPEN','HELD'))) || owes
      INTO result FROM api._sales_customers(p_tenant, p_business, at, st.walk_in_customer_id, p_find) c;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- 2. the reports
CREATE FUNCTION api.ui_sales_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); as_of_time timestamptz := coalesce(p_as_of, statement_timestamp()); place iam.scope_registry;
        is_owner boolean; sees_cost boolean; only_entity uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PostJournal','SetSalesSettings'] || CASE WHEN p_report='daily_sales' THEN '{}' ELSE ARRAY['CommitOrder','RecordCashTender'] END);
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
               to_date(right(o.code_prefix, 6), 'YYMMDD') AS day
          FROM com.customer_order o
         WHERE o.tenant_id=p_tenant AND o.business_id=p_business AND o.created_at<=as_of_time AND (p_site IS NULL OR o.site_id=p_site) AND (only_entity IS NULL OR o.entity_id=only_entity)
    ), settled AS MATERIALIZED (
        SELECT x.id, x.open_item_id, x.tender_id, x.original_allocation_id, x.occurrence_id, x.amount, CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END AS net
          FROM fin.open_item_allocation x JOIN sold s ON s.open_item_id=x.open_item_id WHERE x.tenant_id=p_tenant AND x.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant, p_scope, p_business, p_site, extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text, ',' ORDER BY id) FROM sold), (SELECT string_agg(id::text, ',' ORDER BY id) FROM settled))::text, 'UTF8')), 'hex') AS fingerprint
    ), bill AS (
        SELECT s.*, coalesce(p.paid, 0) AS paid, s.net_amount-coalesce(p.paid, 0) AS owed FROM sold s LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY 1) p ON p.open_item_id=s.open_item_id
    ), taken AS (
        SELECT x.id, x.tender_id, x.net, x.original_allocation_id, s.id AS order_id, s.order_code, s.customer_id, s.entity_id, s.site_id, s.currency, t.actual_at,
               CASE WHEN p_report='daily_sales' THEN api._business_day(p_tenant, p_business, t.actual_at) END AS day
          FROM settled x JOIN sold s ON s.open_item_id=x.open_item_id JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id WHERE p_report IN ('customer_payments','daily_sales')
    ), cost AS (
        -- the goods of a sale: every journal of its occurrence but the sale's own
        SELECT s.id, sum(l.debit_base) AS cost FROM sold s JOIN fin.journal j ON j.tenant_id=p_tenant AND j.occurrence_id=s.occurrence_id AND j.id<>s.journal_id
          JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.journal_id=j.id WHERE p_report='daily_sales' AND sees_cost GROUP BY s.id
    ), days AS (
        SELECT coalesce(a.site_id, b.site_id) AS site_id, coalesce(a.entity_id, b.entity_id) AS entity_id, coalesce(a.currency, b.currency) AS currency, coalesce(a.day, b.day) AS day,
               coalesce(a.orders, 0) AS orders, coalesce(a.gross, 0) AS gross, coalesce(a.discount, 0) AS discount, coalesce(a.net, 0) AS net, coalesce(a.owed, 0) AS owed, coalesce(b.received, 0) AS received, coalesce(a.cost, 0) AS cost
          FROM (SELECT s.site_id, s.entity_id, s.currency, s.day, count(*) AS orders, sum(s.gross_amount) AS gross, sum(s.discount_amount) AS discount, sum(s.net_amount) AS net, sum(s.owed) AS owed, sum(c.cost) AS cost
                  FROM bill s LEFT JOIN cost c ON c.id=s.id WHERE p_report='daily_sales' GROUP BY 1, 2, 3, 4) a
          FULL JOIN (SELECT t.site_id, t.entity_id, t.currency, t.day, sum(t.net) AS received FROM taken t WHERE p_report='daily_sales' GROUP BY 1, 2, 3, 4) b
            ON (a.site_id, a.entity_id, a.currency, a.day)=(b.site_id, b.entity_id, b.currency, b.day)
    ), listed AS (
        SELECT row_number() OVER (ORDER BY CASE WHEN p_report='customer_dues' THEN c.name END, CASE WHEN p_report='customer_dues' THEN b.sold_at END, b.sold_at DESC, b.id) AS n, b.site_id, b.entity_id, b.currency,
               jsonb_build_object('id', b.id, 'order_code', b.order_code, 'day', b.day, 'sold_at', b.sold_at, 'customer_id', b.customer_id, 'customer_label', c.name, 'on_credit', b.on_credit,
                 'gross', trim_scale(b.gross_amount)::text, 'discount', trim_scale(b.discount_amount)::text, 'net', trim_scale(b.net_amount)::text, 'paid', trim_scale(b.paid)::text, 'owed', trim_scale(b.owed)::text,
                 'state', CASE WHEN b.owed=0 THEN 'PAID' WHEN b.paid=0 THEN 'UNPAID' ELSE 'PARTIAL' END) AS facts
          FROM bill b JOIN mdm.party c ON c.tenant_id=p_tenant AND c.id=b.customer_id WHERE p_report='sales' OR (p_report='customer_dues' AND b.owed>0)
        UNION ALL
        SELECT row_number() OVER (ORDER BY t.actual_at DESC, t.id), t.site_id, t.entity_id, t.currency,
               jsonb_build_object('id', t.id, 'tender_id', t.tender_id, 'order_id', t.order_id, 'order_code', t.order_code, 'customer_id', t.customer_id, 'customer_label', c.name, 'paid_at', t.actual_at, 'amount', trim_scale(t.net)::text)
          FROM taken t JOIN mdm.party c ON c.tenant_id=p_tenant AND c.id=t.customer_id WHERE p_report='customer_payments'
        UNION ALL
        SELECT row_number() OVER (ORDER BY d.day DESC, s.name, d.site_id, d.entity_id, d.currency), d.site_id, d.entity_id, d.currency,
               jsonb_build_object('id', d.day||':'||d.site_id||':'||d.entity_id||':'||d.currency, 'day', d.day, 'orders', d.orders, 'gross', trim_scale(d.gross)::text, 'discount', trim_scale(d.discount)::text, 'net', trim_scale(d.net)::text,
                 'received', trim_scale(d.received)::text, 'owed', trim_scale(d.owed)::text) || CASE WHEN sees_cost THEN jsonb_build_object('cost', trim_scale(d.cost)::text) ELSE '{}' END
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

-- ---------------------------------------------------------------- 3. one sale
CREATE FUNCTION api.ui_sale(p_subject text, p_tenant uuid, p_scope uuid, p_order uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; o com.customer_order; owner_reads boolean; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender','SetSalesSettings','PostJournal']);
    owner_reads := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_order IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id=p_tenant AND x.id=p_order;
    -- an unknown sale and one of another place are refused alike
    IF NOT FOUND OR (place.site_id IS NOT NULL AND place.site_id<>o.site_id) OR (place.business_id IS NOT NULL AND place.business_id<>o.business_id) OR (place.entity_id IS NOT NULL AND place.entity_id<>o.entity_id)
       OR (NOT owner_reads AND place.scope_kind NOT IN ('SITE','BUSINESS')) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT jsonb_build_object('complete', true, 'id', o.id, 'order_code', o.order_code, 'sold_at', o.sold_at, 'business_id', o.business_id, 'business_label', b.name, 'site_id', o.site_id, 'site_label', s.name, 'entity_label', e.legal_name,
        'customer_id', o.customer_id, 'customer_label', c.name, 'on_credit', o.on_credit, 'currency', o.currency, 'gross', trim_scale(o.gross_amount)::text, 'discount', trim_scale(o.discount_amount)::text,
        'net', trim_scale(o.net_amount)::text, 'owed', trim_scale(api._order_unpaid(p_tenant, o.open_item_id))::text,
        'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'item_id', l.item_id, 'item_label', i.name, 'qty', trim_scale(l.qty)::text, 'unit', u.unit_code, 'unit_price', trim_scale(l.unit_price)::text,
                    'gross', trim_scale(l.gross_amount)::text, 'discount', trim_scale(l.discount)::text, 'net', trim_scale(l.net_amount)::text) ORDER BY l.line_no)
                    FROM com.order_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id WHERE l.tenant_id=p_tenant AND l.order_id=o.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tender_id', a.tender_id, 'paid_at', t.actual_at, 'amount', trim_scale(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)::text) ORDER BY t.actual_at, a.id), '[]')
                       FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id))
      INTO result FROM org.business b, org.site s, org.legal_entity e, mdm.party c
     WHERE b.tenant_id=p_tenant AND b.id=o.business_id AND s.tenant_id=p_tenant AND s.id=o.site_id AND e.tenant_id=p_tenant AND e.id=o.entity_id AND c.tenant_id=p_tenant AND c.id=o.customer_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- 4. what a business is set up with: its price lists and its sales settings
-- p_price_rule: whose lines to show; without it the list in force. A part the caller may not see is null, never empty: lists (PreparePriceList, ApprovePrice,
-- SetSalesSettings), settings (SetSalesSettings, CommitOrder). items are the goods the business sells, each in the units a price may name.
CREATE FUNCTION api.ui_sales_setup(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_price_rule uuid, p_find text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; lists jsonb; lines jsonb; sets jsonb; items jsonb; items_more bigint; shown uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PreparePriceList','ApprovePrice','SetSalesSettings']);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: prices are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    IF p_business IS NULL AND p_price_rule IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF p_business IS NULL OR place.scope_kind='SITE' OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.entity_id IS NOT NULL AND NOT EXISTS (SELECT FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.id=api._sales_business_scope(p_tenant, p_business) AND x.entity_id=place.entity_id)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;

    BEGIN
        SELECT coalesce(jsonb_agg(jsonb_build_object('price_rule_id', l.price_rule_id, 'state', l.state, 'revision', l.revision, 'made_from_revision', l.made_from_revision, 'effective_from', l.effective_from,
                 'effective_to', l.effective_to, 'currency', l.currency, 'line_count', l.line_count, 'note', l.note, 'proof_id', l.proof_id, 'prepared_at', l.prepared_at, 'prepared_by_me', l.prepared_by=me,
                 'approved_at', l.approved_at, 'replaces_waiting', l.replaces_waiting) ORDER BY l.prepared_at DESC, l.price_rule_id), '[]') INTO lists FROM api.price_lists(p_subject, p_tenant, p_business) l;
        shown := coalesce(p_price_rule, (SELECT (x->>'price_rule_id')::uuid FROM jsonb_array_elements(lists) x WHERE x->>'state'='IN_FORCE' LIMIT 1));
        IF shown IS NOT NULL THEN
            IF NOT EXISTS (SELECT FROM jsonb_array_elements(lists) x WHERE x->>'price_rule_id'=shown::text) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
            SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', l.item_name, 'uom_id', l.uom_id, 'unit', l.unit_code, 'unit_price', l.unit_price) ORDER BY l.line_no), '[]')
              INTO lines FROM api.price_list_lines(p_subject, p_tenant, shown) l; END IF;
    EXCEPTION WHEN insufficient_privilege THEN IF p_price_rule IS NOT NULL THEN RAISE; END IF; lists := NULL; lines := NULL; shown := NULL; END;
    BEGIN
        SELECT jsonb_build_object('revision', s.revision, 'changed_at', s.changed_at, 'walk_in_customer_id', s.walk_in_customer_id, 'walk_in_customer_label', s.walk_in_customer_name,
                 'price_needs_second_person', s.price_needs_second_person, 'max_discount_percent', s.max_discount_percent, 'customer_credit_allowed', s.customer_credit_allowed,
                 'walk_in_unpaid_stops_next_sale', s.walk_in_unpaid_stops_next_sale, 'cash_only_into_own_drawer', s.cash_only_into_own_drawer,
                 'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', x->'site_id', 'site_label', x->'site_name', 'location_id', x->'location_id', 'chosen', x->'chosen',
                              'locations', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code) ORDER BY l.location_code, l.id), '[]')
                                              FROM org.location l WHERE l.tenant_id=p_tenant AND l.site_id=(x->>'site_id')::uuid AND l.state='ACTIVE')) ORDER BY n), '[]')
                             FROM jsonb_array_elements(s.sell_from) WITH ORDINALITY e(x, n)),
                 'customers', c.people, 'customers_more', c.more)
          INTO sets FROM api.sales_settings(p_subject, p_tenant, p_business) s CROSS JOIN api._sales_customers(p_tenant, p_business, at, NULL, p_find) c;
    EXCEPTION WHEN insufficient_privilege THEN sets := NULL; END;
    IF lists IS NOT NULL THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'item_label', i.name, 'units', i.units) ORDER BY i.name, i.id), '[]'), coalesce(max(i.every), 0) - count(*) INTO items, items_more
          FROM (SELECT g.id, g.name, count(*) OVER () AS every, (SELECT jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code, 'usual', u.id=pr.sales_uom_id) ORDER BY (u.id=pr.sales_uom_id) DESC, u.unit_code, u.id)
                         FROM mdm.unit u WHERE u.tenant_id=p_tenant AND (u.id=g.base_uom_id OR EXISTS (SELECT FROM mdm.conversion c WHERE c.tenant_id=p_tenant AND c.from_uom_id=u.id AND c.to_uom_id=g.base_uom_id AND (c.item_id=g.id OR c.item_id IS NULL)))) AS units
                  FROM (SELECT DISTINCT ON (x.item_id) x.item_id, x.state, x.can_sell, x.sales_uom_id FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.business_id=p_business
                         ORDER BY x.item_id, x.effective_from DESC, x.revision DESC) pr
                  JOIN mdm.item g ON g.tenant_id=p_tenant AND g.id=pr.item_id WHERE pr.state='ACTIVE' AND pr.can_sell ORDER BY g.name, g.id LIMIT 1000) i; END IF;
    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'business_label', b.name, 'price_scope_id', r.id, 'currency', e.base_currency::text,
             'lists', lists, 'shown', shown, 'lines', lines, 'items', items, 'items_more', items_more, 'settings', sets)
      INTO result FROM org.business b JOIN iam.scope_registry r ON r.tenant_id=p_tenant AND r.id=api._sales_business_scope(p_tenant, p_business)
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=r.entity_id WHERE b.tenant_id=p_tenant AND b.id=p_business;
    IF result IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- 5. the drawers of a shop (S13)
-- Who reads: ManageCashShift at the shop, or the Owner. Everything a count sheet and C-201 need is said here: who I am (my_id opens my own drawer), the
-- currency of the shop's books, and for each drawer its keeper and its number.
-- A drawer that is still running says neither what is in it nor what should be: the person counts first. After the count (closed, or on hold because of one)
-- the count, what was expected and the difference are said. unpaid_sales: how many sales of the drawer still wait for their money and are not on credit;
-- no amount is told. missing: what stops a drawer from being opened, by the name of the hold.
CREATE FUNCTION api.ui_cash_drawers(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; ent uuid; lack text[] := '{}'; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['ManageCashShift']);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: drawers are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF p_site IS NULL OR (place.scope_kind='SITE' AND place.site_id<>p_site) OR (place.business_id IS NOT NULL AND place.business_id IS DISTINCT FROM p_business)
       OR (place.scope_kind<>'SITE' AND NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false))
       OR NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site AND s.business_id=p_business) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.entity_id INTO ent FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.site_id=p_site AND x.scope_kind='SITE' AND x.valid_to IS NULL;
    BEGIN PERFORM api._account_role_at(p_tenant, ent, p_business, 'CASH_ON_HAND', at);
    EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || 'ACCOUNT_ROLE_UNASSIGNED:CASH_ON_HAND'::text; END;
    IF org.site_state(p_tenant, p_site, at) IS DISTINCT FROM 'ACTIVE' THEN lack := lack || 'cash_shift_site_state'::text; END IF;
    PERFORM api._aud_context(p_tenant);
    -- every drawer that is open or on hold, and the last thirty that are closed
    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'site_id', p_site, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site),
        'my_id', me, 'currency', (SELECT e.base_currency::text FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=ent), 'missing', to_jsonb(lack),
        'drawers', coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', d.id, 'custodian_id', d.custodian_id, 'mine', d.custodian_id=me, 'opened_at', d.opened_at, 'currency', d.currency, 'state', d.now,
            'held_for', CASE WHEN d.now='HELD' THEN CASE WHEN d.close IS NOT NULL THEN 'CLOSE_COUNT' WHEN d.held_no=1 AND d.held_at=d.opened_at AND d.previous_count IS NOT NULL AND d.previous_count<>d.opening_amount THEN 'OPEN_COUNT' ELSE 'HOLD' END END,
            'can_release', d.now='HELD' AND me IS DISTINCT FROM d.custodian_id AND me IS DISTINCT FROM d.held_by, 'closed_at', d.close->>'actual_at',
            'unpaid_sales', CASE WHEN d.now<>'CLOSED' THEN (SELECT count(*) FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.cash_shift_id=d.id AND NOT o.on_credit AND api._order_unpaid(p_tenant, o.open_item_id) > 0) END)
            || CASE WHEN d.close IS NOT NULL THEN jsonb_build_object('counted', d.close->>'counted', 'expected', d.close->>'expected', 'difference', d.close->>'difference')
                    WHEN d.now='HELD' AND d.held_no=1 AND d.previous_count IS NOT NULL THEN jsonb_build_object('counted', trim_scale(d.opening_amount)::text, 'expected', trim_scale(d.previous_count)::text,
                        'difference', trim_scale(d.opening_amount-d.previous_count)::text) ELSE '{}'::jsonb END
            ORDER BY (d.now='CLOSED'), (d.custodian_id=me) DESC, d.opened_at DESC, d.id), '[]')) INTO result
      FROM (SELECT x.*, row_number() OVER (PARTITION BY (x.now='CLOSED') ORDER BY x.opened_at DESC, x.id) AS n
              FROM (SELECT c.*, coalesce(e.state, 'OPEN') AS now, e.event_no AS held_no, e.actual_at AS held_at, e.actor_id AS held_by,
                           (SELECT jsonb_build_object('actual_at', v.actual_at, 'counted', trim_scale(v.counted_amount)::text, 'expected', trim_scale(v.expected_amount)::text,
                                     'difference', trim_scale(v.counted_amount-v.expected_amount)::text) FROM pay.cash_shift_event v WHERE v.tenant_id=c.tenant_id AND v.shift_id=c.id AND v.kind='CLOSE') AS close
                      FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT v.* FROM pay.cash_shift_event v WHERE v.tenant_id=c.tenant_id AND v.shift_id=c.id ORDER BY v.event_no DESC LIMIT 1) e ON true
                     WHERE c.tenant_id=p_tenant AND c.site_id=p_site) x) d
     WHERE d.now<>'CLOSED' OR d.n<=30;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

ALTER FUNCTION api._sales_customers(uuid, uuid, timestamptz, uuid, text) OWNER TO c10_definer;
DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api.ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','api.ui_sale(text,uuid,uuid,uuid)',
                             'api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)','api.ui_cash_drawers(text,uuid,uuid,uuid,uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', f);
    END LOOP;
END $own$;
