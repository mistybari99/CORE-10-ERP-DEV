-- 209 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the day of one shop on one page.
-- Sources: Center H-21.39 (2) and (8), card #190, W-14, H-16.21 (3): closing a day is ManageCashShift close plus a read. This is that read.
-- Reads only: no command is opened, nothing is written, no function is replaced, and no day is locked (ClosePeriod is monthly and HELD).
--   * api.ui_shop_day: one site and one business day. drawers (each one that touches the day), sales (the rows of daily_sales, not counted a second time),
--     cash (what came and went, by its reason), stock (what each item began with, how it moved, what is left), open (what still waits, also from earlier days).
--   * state: NO_DRAWER, OPEN, or SETTLED: every drawer of the day is closed and every difference of its counts is in the books. What else is open is told and
--     does not hold the day. over: the day has ended; before that the page is only so far.
--   * A drawer that is not counted yet says neither what is in it nor what should be (K-146); cash of the day is what daily_sales tells of it anyway.
--   * cash_agrees: the customers' cash of the drawers is the customers' cash of the sales, two ways to the same number.
-- Who reads it: the Owner, and PostJournal at exactly this site. It tells costs, suppliers' money and stock, so SetSalesSettings (which reads daily_sales) is not enough.
-- No new right. The day is the business's own (org.locale_policy); without a time zone it is HELD, as every sale is.
-- Renumbering: the file name and the '209' in the message. Tests: tests/b05-shop-day-postgres.mjs (receipt key b05_shop_day_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._customer_advances(uuid,uuid,uuid)') IS NULL OR to_regprocedure('api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)') IS NULL
       OR to_regprocedure('api._business_day(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('api._cash_shift_position(uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '209 requires the sales reads, the drawers and the business day' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.ui_shop_day(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ent uuid; me uuid; today date; d date; zone text;
        t0 timestamptz; t1 timestamptz; rep jsonb; pg integer := 0; sold jsonb := '[]'; net numeric; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PostJournal']);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the day of a shop is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- a catalog probe names no shop: it proves authority and reads nothing
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    -- R-08 grants do not inherit: staff select exactly the site their grant names
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF p_site IS NULL OR (place.scope_kind='SITE' AND place.site_id IS DISTINCT FROM p_site) OR (place.business_id IS NOT NULL AND place.business_id IS DISTINCT FROM p_business)
       OR (place.scope_kind<>'SITE' AND NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false))
       OR NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site AND s.business_id=p_business) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.entity_id INTO ent FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.site_id=p_site AND x.scope_kind='SITE' AND x.valid_to IS NULL;
    IF ent IS NULL OR (place.scope_kind='ENTITY' AND place.entity_id<>ent) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;

    today := api._business_day(p_tenant, p_business, at); d := coalesce(p_day, today);
    IF NOT isfinite(d) OR d>today OR d<date '2000-01-01' THEN RAISE EXCEPTION 'invalid shop day request' USING ERRCODE='22023'; END IF;
    zone := api._ui_time_zone(p_tenant, p_business, d::timestamp AT TIME ZONE 'UTC');
    t0 := d::timestamp AT TIME ZONE zone; t1 := (d+1)::timestamp AT TIME ZONE zone;

    -- the sales of the day are the rows of daily_sales: one definition of these numbers
    LOOP
        rep := api.ui_sales_report(p_subject, p_tenant, p_scope, p_business, p_site, 'daily_sales', at, pg, CASE WHEN pg>0 THEN rep->>'snapshot' END);
        SELECT coalesce(jsonb_agg(r-'id'-'day'-'business_id'-'site_id'-'site_label'-'entity_label' ORDER BY r->>'currency'), '[]'::jsonb) INTO sold FROM jsonb_array_elements(rep->'rows') r WHERE (r->>'day')::date=d;
        EXIT WHEN sold<>'[]'::jsonb OR rep->>'next_page' IS NULL OR (rep->'rows'->-1->>'day')::date<d;
        pg := (rep->>'next_page')::integer;
    END LOOP;
    SELECT coalesce(sum((r->>'received')::numeric+(r->>'advance_in')::numeric-(r->>'given_back')::numeric-(r->>'advance_back')::numeric), 0) INTO net FROM jsonb_array_elements(sold) r;
    PERFORM api._aud_context(p_tenant);

    -- One statement, one snapshot.
    WITH shifts AS MATERIALIZED (
        SELECT c.id, c.custodian_id, c.opened_at, c.currency, coalesce(e.state, 'OPEN') AS now, k.actual_at AS counted_at, k.counted_amount-k.expected_amount AS off, c.opening_amount-c.previous_count AS off0,
               EXISTS (SELECT FROM pay.cash_shift_event v WHERE v.tenant_id=p_tenant AND v.shift_id=c.id AND v.kind='DIFFERENCE') AS booked,
               EXISTS (SELECT FROM pay.cash_shift_event v WHERE v.tenant_id=p_tenant AND v.shift_id=c.id AND v.kind='OPENING_DIFFERENCE') AS booked0,
               k.actual_at IS NULL OR k.actual_at>=t0 AS here
          FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT v.state FROM pay.cash_shift_event v WHERE v.tenant_id=p_tenant AND v.shift_id=c.id ORDER BY v.event_no DESC LIMIT 1) e ON true
          LEFT JOIN pay.cash_shift_event k ON k.tenant_id=p_tenant AND k.shift_id=c.id AND k.kind='CLOSE'
         WHERE c.tenant_id=p_tenant AND c.site_id=p_site AND c.opened_at<t1
    ), drawers AS (
        SELECT s.*, api._cash_shift_position(p_tenant, s.id) AS p FROM shifts s WHERE s.here
    ), flows AS MATERIALIZED (
        SELECT v.kind, v.currency, count(*) AS n, sum(v.amount) AS amount FROM (
            SELECT CASE WHEN t.direction='INFLOW' THEN CASE WHEN t.expense_reversal_id IS NOT NULL THEN 'COST_BACK' ELSE 'CUSTOMERS_IN' END
                        WHEN t.refund_of_allocation_id IS NOT NULL OR t.refund_of_advance_id IS NOT NULL THEN 'CUSTOMERS_BACK'
                        WHEN t.expense_account_id IS NOT NULL THEN 'RUNNING_COST' ELSE 'SUPPLIERS' END AS kind, t.currency, CASE WHEN t.direction='INFLOW' THEN t.amount ELSE -t.amount END AS amount
              FROM pay.tender t JOIN shifts s ON s.id=t.cash_shift_id WHERE t.tenant_id=p_tenant AND t.actual_at>=t0 AND t.actual_at<t1
            UNION ALL   -- from one drawer to another nothing leaves the shop, so it is no row here; the drawers tell it
            SELECT CASE WHEN g.to_cash_shift_id IS NULL THEN 'TO_SAFE' ELSE 'FROM_SAFE' END, g.currency, CASE WHEN g.to_cash_shift_id IS NULL THEN -g.amount ELSE g.amount END
              FROM pay.cash_custody g JOIN shifts s ON s.id=coalesce(g.cash_shift_id, g.to_cash_shift_id)
             WHERE g.tenant_id=p_tenant AND num_nonnulls(g.cash_shift_id, g.to_cash_shift_id)=1 AND g.actual_at>=t0 AND g.actual_at<t1) v GROUP BY 1, 2
    ), stands AS MATERIALIZED (
        SELECT a.id, a.item_id FROM inv.stock_account a JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id
         WHERE a.tenant_id=p_tenant AND l.site_id=p_site AND a.title_entity_id=ent AND a.status='AVAILABLE'
    ), moved AS MATERIALIZED (
        SELECT v.item_id, v.uom_id, v.qty, v.occurred_at<t0 AS before, CASE WHEN v.occurred_at>=t0 THEN CASE o.origin_namespace WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIVED'
                  WHEN 'com.customer_order' THEN 'SOLD' WHEN 'com.order_cancellation' THEN 'RETURNED' WHEN 'com.return_case' THEN 'RETURNED' WHEN 'inv.stock_issue' THEN 'USED' WHEN 'inv.disposition' THEN 'WASTED'
                  WHEN 'inv.count_adjustment' THEN 'COUNTED' WHEN 'inv.movement_reversal' THEN 'UNDONE' WHEN 'mfg.yield_reversal' THEN 'UNDONE'
                  -- goods made here and goods that go to another place: the names their own migrations write; a transformation takes and gives in one step
                  WHEN 'mfg.yield' THEN 'MADE' WHEN 'mfg.wip_record' THEN 'FOR_MAKING' WHEN 'mfg.input_return' THEN 'FOR_MAKING' WHEN 'mfg.transformation' THEN CASE WHEN v.qty<0 THEN 'FOR_MAKING' ELSE 'MADE' END
                  WHEN 'inv.transfer' THEN 'SENT' WHEN 'inv.transfer_event' THEN 'ARRIVED' ELSE 'OTHER' END END AS kind
          FROM (SELECT s.item_id, m.uom_id, m.qty, m.occurred_at, m.occurrence_id FROM inv.movement m JOIN stands s ON s.id=m.to_account_id WHERE m.tenant_id=p_tenant AND m.occurred_at<t1
                UNION ALL SELECT s.item_id, m.uom_id, -m.qty, m.occurred_at, m.occurrence_id FROM inv.movement m JOIN stands s ON s.id=m.from_account_id WHERE m.tenant_id=p_tenant AND m.occurred_at<t1) v
          JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=v.occurrence_id
    ), kinds AS (SELECT m.item_id, m.uom_id, m.kind, sum(m.qty) AS qty FROM moved m WHERE NOT m.before GROUP BY 1, 2, 3
    ), goods AS (
        SELECT x.*, i.name, u.unit_code, k.moves, row_number() OVER (ORDER BY (k.moves IS NULL), i.name, x.item_id, u.unit_code) AS n
          FROM (SELECT m.item_id, m.uom_id, coalesce(sum(m.qty) FILTER (WHERE m.before), 0) AS began, sum(m.qty) AS stays FROM moved m GROUP BY 1, 2) x
          LEFT JOIN (SELECT z.item_id, z.uom_id, jsonb_agg(jsonb_build_object('kind', z.kind, 'qty', trim_scale(z.qty)::text) ORDER BY z.kind) AS moves FROM kinds z GROUP BY 1, 2) k ON k.item_id=x.item_id AND k.uom_id=x.uom_id
          JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id
         WHERE k.moves IS NOT NULL OR x.stays<>0
    ), bills AS (   -- as in ui_sales_report: what a sale still lacks, and what is still to be given back since when
        SELECT o.on_credit, o.sold_at, z.cancelled_at, g.returned_at, CASE WHEN z.id IS NULL THEN o.net_amount-coalesce(g.net, 0) ELSE 0 END-coalesce(p.paid, 0) AS rest
          FROM com.customer_order o LEFT JOIN com.order_cancellation z ON z.tenant_id=p_tenant AND z.order_id=o.id
          LEFT JOIN (SELECT r.order_id, sum(r.net_amount) AS net, max(r.returned_at) AS returned_at FROM com.return_case r WHERE r.tenant_id=p_tenant GROUP BY 1) g ON g.order_id=o.id
          LEFT JOIN (SELECT x.open_item_id, sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END) AS paid FROM fin.open_item_allocation x
                       JOIN com.customer_order w ON w.tenant_id=p_tenant AND w.open_item_id=x.open_item_id AND w.site_id=p_site WHERE x.tenant_id=p_tenant GROUP BY 1) p ON p.open_item_id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.business_id=p_business AND o.site_id=p_site AND o.sold_at<t1
    ), counts AS (   -- a count whose difference nobody settled; a newer count of the same goods takes its place
        SELECT h.id, h.snapshot_at FROM inv.count_session h JOIN org.location l ON l.tenant_id=p_tenant AND l.id=h.location_id JOIN inv.count_observation b ON b.tenant_id=p_tenant AND b.parent_id=h.id
          JOIN inv.count_discrepancy q ON q.tenant_id=p_tenant AND q.observation_id=b.id LEFT JOIN inv.count_adjustment_line j ON j.tenant_id=p_tenant AND j.discrepancy_id=q.id
         WHERE h.tenant_id=p_tenant AND l.site_id=p_site AND h.snapshot_at<t1 AND j.id IS NULL
           AND NOT EXISTS (SELECT FROM inv.count_observation y JOIN inv.count_session w ON w.tenant_id=p_tenant AND w.id=y.parent_id WHERE y.tenant_id=p_tenant AND y.account_id=b.account_id AND w.snapshot_at>h.snapshot_at)
         GROUP BY 1, 2
    ), waits AS (
        SELECT 'DRAWER_RUNNING' AS kind, s.opened_at AS since, NULL::numeric AS amount FROM shifts s WHERE s.now='OPEN'
        UNION ALL SELECT 'DRAWER_HELD', coalesce(s.counted_at, s.opened_at), NULL FROM shifts s WHERE s.now='HELD'
        UNION ALL SELECT 'DIFFERENCE_NOT_POSTED', s.counted_at, NULL FROM shifts s WHERE s.off<>0 AND NOT s.booked
        UNION ALL SELECT 'OPENING_DIFFERENCE_NOT_POSTED', s.opened_at, NULL FROM shifts s WHERE s.off0<>0 AND NOT s.booked0
        UNION ALL SELECT 'SALE_UNPAID', b.sold_at, b.rest FROM bills b WHERE b.rest>0 AND NOT b.on_credit
        UNION ALL SELECT 'MONEY_TO_GIVE_BACK', coalesce(b.cancelled_at, b.returned_at, b.sold_at), -b.rest FROM bills b WHERE b.rest<0
        UNION ALL SELECT 'COUNT_NOT_SETTLED', c.snapshot_at, NULL FROM counts c)
    SELECT jsonb_build_object('as_of', at, 'complete', NOT EXISTS (SELECT FROM goods g WHERE g.n>500), 'business_id', p_business, 'site_id', p_site,
        'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site), 'currency', (SELECT e.base_currency::text FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=ent),
        'day', d, 'today', today, 'from_at', t0, 'to_at', t1, 'over', at>=t1,
        'state', CASE WHEN NOT EXISTS (SELECT FROM shifts s WHERE s.here) THEN 'NO_DRAWER'
                      WHEN EXISTS (SELECT FROM shifts s WHERE s.here AND (s.now<>'CLOSED' OR (s.off<>0 AND NOT s.booked) OR (s.off0<>0 AND NOT s.booked0))) THEN 'OPEN' ELSE 'SETTLED' END,
        'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', w.id, 'custodian_id', w.custodian_id, 'mine', w.custodian_id=me, 'opened_at', w.opened_at, 'counted_at', w.counted_at, 'state', w.now, 'currency', w.currency)
               || CASE WHEN w.counted_at IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('opening', w.p->>'opening', 'tenders_in', w.p->>'tenders_in', 'tenders_out', w.p->>'tenders_out', 'handovers_in', w.p->>'handovers_in',
                      'handovers_out', w.p->>'handovers_out', 'expected', w.p->'close'->>'expected', 'counted', w.p->'close'->>'counted', 'difference', trim_scale(w.off)::text, 'difference_posted', w.booked,
                      'opening_difference', trim_scale(w.off0)::text, 'opening_difference_posted', w.booked0) END ORDER BY w.opened_at, w.id), '[]') FROM drawers w),
        'sales', sold,
        'cash', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', f.kind, 'count', f.n, 'amount', trim_scale(f.amount)::text, 'currency', f.currency) ORDER BY f.kind, f.currency), '[]') FROM flows f),
        'cash_net', (SELECT trim_scale(coalesce(sum(f.amount), 0))::text FROM flows f),
        'cash_agrees', net=(SELECT coalesce(sum(f.amount), 0) FROM flows f WHERE f.kind IN ('CUSTOMERS_IN','CUSTOMERS_BACK')),
        'stock', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id, 'item_label', g.name, 'unit', g.unit_code, 'began', trim_scale(g.began)::text, 'moves', coalesce(g.moves, '[]'), 'left', trim_scale(g.stays)::text) ORDER BY g.n), '[]') FROM goods g WHERE g.n<=500),
        'open', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', y.kind, 'count', y.n, 'earlier', y.earlier) || CASE WHEN y.amount IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('amount', trim_scale(y.amount)::text) END ORDER BY y.kind), '[]')
                   FROM (SELECT w.kind, count(*) AS n, count(*) FILTER (WHERE w.since<t0) AS earlier, sum(w.amount) AS amount FROM waits w GROUP BY 1) y)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
REVOKE ALL ON FUNCTION api.ui_shop_day(text,uuid,uuid,uuid,uuid,date) FROM PUBLIC;
ALTER FUNCTION api.ui_shop_day(text,uuid,uuid,uuid,uuid,date) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.ui_shop_day(text,uuid,uuid,uuid,uuid,date) TO c10_app_writer;
