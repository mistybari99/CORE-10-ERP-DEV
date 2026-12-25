-- 181 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the sales reads know a sale that was taken back.
-- Requires 178, 179 and 180. Reads only; it writes nothing and opens no authority but one: who may take a sale back (CancelOrder) or give its cash back
-- (RecordVerifiedRefund) reads the sale, and the second also the counter of the shop.
--   * ui_sales_counter: a sale taken back waits for no money. give_back lists those whose cash is still to go back.
--   * ui_sales_report: the state CANCELLED, owing nothing. daily_sales says each thing on its own day: a day that is over keeps its sales, and what was taken back
--     (back_orders, back_net, back_cost) and given back (given_back) stands on the day it happened. to_give_back is what is left of it now.
--   * ui_sale: the cancellation, each payment still to be given back (RecordVerifiedRefund gives one back whole) and the drawers of the shop. requests: a return
--     that was asked for and is not done yet, with its reason, and whether this person can finish it (K-156, closes K-170 (8)).
--   * api._ui_may_finish (157): a sale is taken back by who holds CancelOrder at its shop. api._ui_names (161): a sale by its number, for the review page.
-- ui_cash_drawers (178) needs no change: it asks api._order_unpaid, which 179 taught.
-- K-3: replaces the three functions of 178, one of 157 and one of 161, by body hash; everything else in them is as it was.
-- Renumbering: the file name only. Tests: tests/b05-return-reads-postgres.mjs (receipt key b05_return_reads_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regclass('com.order_cancellation') IS NULL OR to_regprocedure('api._cash_refund_request(jsonb)') IS NULL THEN RAISE EXCEPTION '181 requires 178, 179 and 180' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.ui_sales_counter(text,uuid,uuid,uuid,uuid,text)', '8c742a34a9ddb5d1c7ae8e4150ac66adca6c5b500ef248569d58fe981829b2dd'),
        ('api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)', '5b300e1fc217a31f8b4abeef6ae0b1e8161bd636a63853151d70f92e79cacafd'),
        ('api.ui_sale(text,uuid,uuid,uuid)', '7fdb05a87b6faa6dec1bd66f78febea7e3ccfbe1cd019623817ceffc10c51def'),
        ('api._ui_may_finish(text,uuid,text,jsonb)', '79de66883a65ed145550d603481fb520977abef1a656424932d8b8b6c27f02d2'),
        ('api._ui_names(uuid,uuid[],boolean)', '8960ba777b2ec110f7d218ec3b240286202ef55c4c56c966794f742038f07074')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '181 base differs from the reviewed body of 157, 161 or 178: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- the drawers of a shop that are open or on hold; whose drawer it is is said only as 'mine'
CREATE FUNCTION api._sales_drawers(p_tenant uuid, p_site uuid, me uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', d.id, 'mine', d.custodian_id=me, 'opened_at', d.opened_at, 'currency', d.currency, 'state', d.now) ORDER BY (d.custodian_id=me) DESC, d.opened_at DESC, d.id), '[]')
      FROM (SELECT c.*, coalesce((SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1), 'OPEN') AS now
              FROM pay.cash_shift c WHERE c.tenant_id=p_tenant AND c.site_id=p_site) d WHERE d.now IN ('OPEN','HELD')
$$;
REVOKE ALL ON FUNCTION api._sales_drawers(uuid, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api._sales_drawers(uuid, uuid, uuid) OWNER TO c10_definer;

-- who can finish an approved request: the 157 body, and a sale is taken back at its own shop
CREATE OR REPLACE FUNCTION api._ui_may_finish(p_subject text, p_tenant uuid, p_action text, p_document jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false
    PERFORM api._require_bound_subject(p_subject);
    IF p_action = 'RecordReceiptEvidence' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->'evidence_ids'->>0)::uuid AND v.kind = 'GOODS_RECEIPT_NOTE';
    ELSIF p_action = 'RecordManualBankTender' THEN
        SELECT api._entity_scope(p_tenant, b.entity_id) INTO sc FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (p_document->>'bank_account_id')::uuid;
    ELSIF p_action = 'AllocateOpenItem' THEN
        SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (p_document->>'open_item_id')::uuid;
    ELSIF p_action = 'RecordOperatingExpense' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'EXPENSE_VOUCHER';
    ELSIF p_action = 'CancelOrder' THEN
        SELECT g.id INTO sc FROM com.customer_order o JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = o.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL
         WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'order_id')::uuid;
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;

-- what the ids of a document are called: the 161 body, and a sale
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
    -- the earlier payment whose rest is used, by the bank's reference
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END FROM ids i JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = i.id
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
$$;

CREATE OR REPLACE FUNCTION api.ui_sales_counter(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_find text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; ent uuid; st com.sales_setting; pr com.price_rule;
        a text; lack text[] := '{}'; loc uuid; owes jsonb; result jsonb; owner_reads boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender','RecordVerifiedRefund']);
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

    -- the bills of this shop that are not paid in full, oldest first
    WITH bills AS (
        SELECT o.id, o.order_code, o.customer_id, o.sold_at, o.on_credit, o.cash_shift_id, o.currency, o.net_amount,
               o.net_amount - coalesce(sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END), 0) AS owed
          FROM com.customer_order o LEFT JOIN fin.open_item_allocation x ON x.tenant_id=o.tenant_id AND x.open_item_id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.site_id=p_site AND o.open_item_id IS NOT NULL
           AND NOT EXISTS (SELECT FROM com.order_cancellation z WHERE z.tenant_id=p_tenant AND z.order_id=o.id)
         GROUP BY o.id
    ), open AS (SELECT b.*, row_number() OVER (ORDER BY b.on_credit, b.sold_at, b.id) AS n FROM bills b WHERE b.owed > 0)
    SELECT jsonb_build_object('unpaid_count', (SELECT count(*) FROM open),
             'unpaid', coalesce(jsonb_agg(jsonb_build_object('order_id', z.id, 'order_code', z.order_code, 'customer_id', z.customer_id, 'customer_label', p.name, 'sold_at', z.sold_at,
               'on_credit', z.on_credit, 'cash_shift_id', z.cash_shift_id, 'currency', z.currency, 'net', trim_scale(z.net_amount)::text, 'owed', trim_scale(z.owed)::text) ORDER BY z.n), '[]'))
      INTO owes FROM open z JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=z.customer_id WHERE z.n <= 200;
    -- the sales of this shop that were taken back and whose cash is still here, oldest first
    WITH back AS (
        SELECT o.id, o.order_code, o.currency, p.name, c.cancelled_at, sum(a.amount) AS amount, row_number() OVER (ORDER BY c.cancelled_at, o.id) AS n
          FROM com.order_cancellation c JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=c.order_id JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=o.customer_id
          JOIN fin.open_item_allocation a ON a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id AND a.original_allocation_id IS NULL
         WHERE c.tenant_id=p_tenant AND o.site_id=p_site AND NOT EXISTS (SELECT FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=a.id)
         GROUP BY o.id, o.order_code, o.currency, p.name, c.cancelled_at)
    SELECT owes || jsonb_build_object('give_back_count', (SELECT count(*) FROM back), 'give_back', coalesce(jsonb_agg(jsonb_build_object('order_id', b.id, 'order_code', b.order_code,
             'customer_label', b.name, 'cancelled_at', b.cancelled_at, 'currency', b.currency, 'amount', trim_scale(b.amount)::text) ORDER BY b.n), '[]')) INTO owes FROM back b WHERE b.n <= 200;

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
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PostJournal','SetSalesSettings'] || CASE WHEN p_report='daily_sales' THEN '{}' ELSE ARRAY['CommitOrder','RecordCashTender','CancelOrder','RecordVerifiedRefund'] END);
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
    ), settled AS MATERIALIZED (
        SELECT x.id, x.open_item_id, x.tender_id, x.original_allocation_id, x.occurrence_id, x.amount, CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END AS net
          FROM fin.open_item_allocation x JOIN sold s ON s.open_item_id=x.open_item_id WHERE x.tenant_id=p_tenant AND x.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant, p_scope, p_business, p_site, extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text||coalesce(':'||back_id, ''), ',' ORDER BY id) FROM sold), (SELECT string_agg(id::text, ',' ORDER BY id) FROM settled))::text, 'UTF8')), 'hex') AS fingerprint
    ), bill AS (
        SELECT s.*, coalesce(p.paid, 0) AS paid, CASE WHEN s.back_id IS NULL THEN s.net_amount-coalesce(p.paid, 0) ELSE 0 END AS owed,
               CASE WHEN s.back_id IS NULL THEN 0 ELSE coalesce(p.paid, 0) END AS to_give_back FROM sold s LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY 1) p ON p.open_item_id=s.open_item_id
    ), taken AS (   -- cash that goes back is counted when it goes back, not when it came
        SELECT x.id, coalesce(r.id, x.tender_id) AS tender_id, x.net, x.original_allocation_id, s.id AS order_id, s.order_code, s.customer_id, s.entity_id, s.site_id, s.currency, coalesce(r.actual_at, t.actual_at) AS actual_at,
               CASE WHEN p_report='daily_sales' THEN api._business_day(p_tenant, p_business, coalesce(r.actual_at, t.actual_at)) END AS day
          FROM settled x JOIN sold s ON s.open_item_id=x.open_item_id JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
          LEFT JOIN pay.tender r ON r.tenant_id=p_tenant AND r.refund_of_allocation_id=x.original_allocation_id WHERE p_report IN ('customer_payments','daily_sales')
    ), cost AS (
        -- the goods of a sale, and of one taken back: every journal of its occurrence but the sale's own
        SELECT s.id, j.occurrence_id=s.occurrence_id AS out, sum(l.debit_base) AS cost FROM sold s JOIN fin.journal j ON j.tenant_id=p_tenant AND j.occurrence_id IN (s.occurrence_id, s.back_occurrence) AND j.id<>s.journal_id AND j.id IS DISTINCT FROM s.back_journal
          JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.journal_id=j.id WHERE p_report='daily_sales' AND sees_cost GROUP BY 1, 2
    ), days AS (   -- each on its own day: what was sold, what came in and went back, what was taken back
        SELECT u.site_id, u.entity_id, u.currency, u.day, sum(u.orders) AS orders, sum(u.gross) AS gross, sum(u.discount) AS discount, sum(u.net) AS net, sum(u.owed) AS owed, sum(u.cost) AS cost,
               sum(u.received) AS received, sum(u.given_back) AS given_back, sum(u.back_orders) AS back_orders, sum(u.back_net) AS back_net, sum(u.to_give_back) AS to_give_back, sum(u.back_cost) AS back_cost
          FROM (SELECT b.site_id, b.entity_id, b.currency, b.day, 1 AS orders, b.gross_amount AS gross, b.discount_amount AS discount, b.net_amount AS net, b.owed, coalesce(c.cost, 0) AS cost,
                       0 AS received, 0 AS given_back, 0 AS back_orders, 0 AS back_net, 0 AS to_give_back, 0 AS back_cost
                  FROM bill b LEFT JOIN cost c ON c.id=b.id AND c.out WHERE p_report='daily_sales'
                UNION ALL SELECT t.site_id, t.entity_id, t.currency, t.day, 0, 0, 0, 0, 0, 0, greatest(t.net, 0), greatest(-t.net, 0), 0, 0, 0, 0 FROM taken t WHERE p_report='daily_sales'
                UNION ALL SELECT b.site_id, b.entity_id, b.currency, api._business_day(p_tenant, p_business, b.cancelled_at), 0, 0, 0, 0, 0, 0, 0, 0, 1, b.net_amount, b.to_give_back, coalesce(c.cost, 0)
                  FROM bill b LEFT JOIN cost c ON c.id=b.id AND NOT c.out WHERE p_report='daily_sales' AND b.back_id IS NOT NULL) u GROUP BY 1, 2, 3, 4
    ), listed AS (
        SELECT row_number() OVER (ORDER BY CASE WHEN p_report='customer_dues' THEN c.name END, CASE WHEN p_report='customer_dues' THEN b.sold_at END, b.sold_at DESC, b.id) AS n, b.site_id, b.entity_id, b.currency,
               jsonb_build_object('id', b.id, 'order_code', b.order_code, 'day', b.day, 'sold_at', b.sold_at, 'customer_id', b.customer_id, 'customer_label', c.name, 'on_credit', b.on_credit,
                 'gross', trim_scale(b.gross_amount)::text, 'discount', trim_scale(b.discount_amount)::text, 'net', trim_scale(b.net_amount)::text, 'paid', trim_scale(b.paid)::text, 'owed', trim_scale(b.owed)::text,
                 'cancelled_at', b.cancelled_at, 'to_give_back', trim_scale(b.to_give_back)::text, 'state', CASE WHEN b.back_id IS NOT NULL THEN 'CANCELLED' WHEN b.owed=0 THEN 'PAID' WHEN b.paid=0 THEN 'UNPAID' ELSE 'PARTIAL' END) AS facts
          FROM bill b JOIN mdm.party c ON c.tenant_id=p_tenant AND c.id=b.customer_id WHERE p_report='sales' OR (p_report='customer_dues' AND b.owed>0)
        UNION ALL
        SELECT row_number() OVER (ORDER BY t.actual_at DESC, t.id), t.site_id, t.entity_id, t.currency,
               jsonb_build_object('id', t.id, 'tender_id', t.tender_id, 'order_id', t.order_id, 'order_code', t.order_code, 'customer_id', t.customer_id, 'customer_label', c.name, 'paid_at', t.actual_at, 'amount', trim_scale(t.net)::text)
          FROM taken t JOIN mdm.party c ON c.tenant_id=p_tenant AND c.id=t.customer_id WHERE p_report='customer_payments'
        UNION ALL
        SELECT row_number() OVER (ORDER BY d.day DESC, s.name, d.site_id, d.entity_id, d.currency), d.site_id, d.entity_id, d.currency,
               jsonb_build_object('id', d.day||':'||d.site_id||':'||d.entity_id||':'||d.currency, 'day', d.day, 'orders', d.orders, 'gross', trim_scale(d.gross)::text, 'discount', trim_scale(d.discount)::text, 'net', trim_scale(d.net)::text,
                 'received', trim_scale(d.received)::text, 'owed', trim_scale(d.owed)::text, 'back_orders', d.back_orders, 'back_net', trim_scale(d.back_net)::text, 'given_back', trim_scale(d.given_back)::text,
                 'to_give_back', trim_scale(d.to_give_back)::text) || CASE WHEN sees_cost THEN jsonb_build_object('cost', trim_scale(d.cost)::text, 'back_cost', trim_scale(d.back_cost)::text) ELSE '{}' END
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
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; o com.customer_order; me uuid; z com.order_cancellation; st com.sales_setting; owner_reads boolean; asked jsonb := '[]'; hands uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender','CancelOrder','RecordVerifiedRefund','SetSalesSettings','PostJournal']);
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
    -- asked for and not done yet (K-156): the whole question comes back, so closing the page forgets nothing. An approval by somebody who had a hand in the sale
    -- does not count (179), and the page says so before anybody presses the button
    IF z.id IS NULL THEN
        hands := com.sale_hands(p_tenant, o.id);
        SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                 'can_finish', k.can_finish AND NOT v.involved, 'approver_involved', v.involved, 'return', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]') INTO asked
          FROM api._ui_open_requests(p_subject, p_tenant, 'CancelOrder') k
          CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=k.request_id AND d.decision='APPROVE' AND d.reviewer_id = ANY (hands)) AS involved) v
         WHERE k.document->>'order_id' = o.id::text;
        PERFORM api._aud_context(p_tenant);
    END IF;
    SELECT jsonb_build_object('complete', true, 'as_of', clock_timestamp(), 'requests', asked,
        -- taken back: when and why, and each payment that is still to be given back, whole, with the drawers of this shop it can go out of
        'cancellation', CASE WHEN z.id IS NOT NULL THEN jsonb_build_object('id', z.id, 'cancelled_at', z.cancelled_at, 'reason', z.reason, 'paid', trim_scale(z.paid_amount)::text,
            'cash_only_from_own_drawer', st.cash_only_into_own_drawer, 'drawers', api._sales_drawers(p_tenant, o.site_id, me),
            'give_back', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', a.tender_id, 'paid_at', t.actual_at, 'amount', trim_scale(a.amount)::text, 'currency', t.currency) ORDER BY t.actual_at, a.id), '[]')
                            FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id AND a.original_allocation_id IS NULL
                             AND NOT EXISTS (SELECT FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=a.id))) END, 'id', o.id, 'order_code', o.order_code, 'sold_at', o.sold_at, 'business_id', o.business_id, 'business_label', b.name, 'site_id', o.site_id, 'site_label', s.name, 'entity_label', e.legal_name,
        'customer_id', o.customer_id, 'customer_label', c.name, 'on_credit', o.on_credit, 'currency', o.currency, 'gross', trim_scale(o.gross_amount)::text, 'discount', trim_scale(o.discount_amount)::text,
        'net', trim_scale(o.net_amount)::text, 'owed', trim_scale(api._order_unpaid(p_tenant, o.open_item_id))::text,
        'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'item_id', l.item_id, 'item_label', i.name, 'qty', trim_scale(l.qty)::text, 'unit', u.unit_code, 'unit_price', trim_scale(l.unit_price)::text,
                    'gross', trim_scale(l.gross_amount)::text, 'discount', trim_scale(l.discount)::text, 'net', trim_scale(l.net_amount)::text) ORDER BY l.line_no)
                    FROM com.order_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id WHERE l.tenant_id=p_tenant AND l.order_id=o.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tender_id', coalesce(r.id, a.tender_id), 'paid_at', coalesce(r.actual_at, t.actual_at), 'amount', trim_scale(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)::text) ORDER BY coalesce(r.actual_at, t.actual_at), a.id), '[]')
                       FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id LEFT JOIN pay.tender r ON r.tenant_id=p_tenant AND r.refund_of_allocation_id=a.original_allocation_id
                      WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id))
      INTO result FROM org.business b, org.site s, org.legal_entity e, mdm.party c
     WHERE b.tenant_id=p_tenant AND b.id=o.business_id AND s.tenant_id=p_tenant AND s.id=o.site_id AND e.tenant_id=p_tenant AND e.id=o.entity_id AND c.tenant_id=p_tenant AND c.id=o.customer_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
