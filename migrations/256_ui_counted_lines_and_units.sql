-- 256 (PROVISIONAL number; lane L4, C10-CONNECT). What 255 and 254 need on the console (K-215 (7), C-330).
-- Read only: no table, grant, hold or registry row changes here, and no rule of the books.
--   * api.ui_stock_documents (247), stock_movements: the lines of 255 that keep the quantity as counted (a yield written down late, a counted delivery that goes back) say source COUNT,
--     as those of a delivery written down late already do; they said MADE and REVERSAL. New counted_at: for a delivery that a settled count saw and that can still go back, the moment to name in the request,
--     letter by letter; nobody has to know it. can_reverse stays false for such a line, so a page that does not know counted_at behaves as before. request.counted_at: what an open request named; when it is not
--     the row's counted_at any more, a new request is needed. New billed: goods a supplier's bill is matched with; can_reverse is false for them, because the command refuses them after the approval (143).
--   * api._ui_goods_billed (new, private): the question behind billed.
--   * api.ui_shop_day (251): the same lines, and those of a delivery written down late, are COUNTED in the movements of a day. A sum of all kinds is what it was.
--   * api.ui_item_master (114): who may make a unit (PublishUnit) reads the units there are.
--   * api._ui_names (249): a movement by its goods, quantity, place and time, for the person who is asked to approve that it goes back.
-- K-3: each replaced body is checked by its hash first. Renumbering: the file name and the '256' in the messages. Tests: tests/app-units.test.mjs, tests/app-goods-receipt.test.mjs, tests/app-supplier-payment.test.mjs, tests/app-work-orders.test.mjs, tests/b05-shop-day-postgres.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM 'e0712bad240ab826508564ea726afbe285ea9857469778dc6a6f153a65af2e9a' THEN
        RAISE EXCEPTION '256 base differs from the reviewed body of api.ui_stock_documents (247)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_shop_day(text,uuid,uuid,uuid,uuid,date)')) IS DISTINCT FROM '2963465180c1238a8250be40dae577c848ca2a19051a413cd5a020146417cab1' THEN
        RAISE EXCEPTION '256 base differs from the reviewed body of api.ui_shop_day (251)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_item_master(text,uuid,uuid)')) IS DISTINCT FROM '140ead96d64e798986822da2d35c7bb4e56c2f803a93a4b28e72584b6ae4cf4d' THEN
        RAISE EXCEPTION '256 base differs from the reviewed body of api.ui_item_master (114)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM '103e47a5f7c97c420c1167c11fd9b6840e4d920c011b909da3261483c98e0f39' THEN
        RAISE EXCEPTION '256 base differs from the reviewed body of api._ui_names (249)' USING ERRCODE='55000'; END IF;
END $check$;

-- the same question the engine asks when such a line is to go back (143, guard_w2_invoiced_receipt)
CREATE FUNCTION api._ui_goods_billed(p_tenant uuid, p_movement uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE m record; receipt uuid; line uuid;
BEGIN
    SELECT x.occurrence_id, x.movement_slot INTO m FROM inv.movement x WHERE x.tenant_id = p_tenant AND x.id = p_movement;
    SELECT x.id INTO receipt FROM pur.receipt_evidence x WHERE x.tenant_id = p_tenant AND x.occurrence_id = m.occurrence_id;
    SELECT x.id INTO line FROM pur.receipt_line x WHERE x.tenant_id = p_tenant AND x.parent_id = receipt AND 'pur.receipt_line:'||x.line_no = m.movement_slot;
    RETURN EXISTS (SELECT FROM pur.invoice_receipt_allocation x WHERE x.tenant_id = p_tenant AND x.receipt_line_id = line);
END $$;
ALTER FUNCTION api._ui_goods_billed(uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_goods_billed(uuid,uuid) FROM PUBLIC;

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
               r.payload->'requested_payload'->>'reason' AS reason, r.payload->'requested_payload'->>'evidence_id' AS evidence_id, r.payload->'requested_payload'->>'counted_at' AS counted_at,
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
               coalesce(z.sheet_no, t.sheet_no, cs.sheet_no), m.id, u.created_at,
               -- goods a settled count had already seen: the line that keeps the quantity as counted is the count's own, whichever document wrote it (255)
               CASE WHEN m.movement_slot='inv.reversal_counted' OR starts_with(m.movement_slot, 'mfg.yield_counted:') THEN 'inv.count_adjustment' ELSE m.origin_namespace END, m.goes_in, m.original_movement_id,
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
                  WHEN 'inv.stock_issue' THEN 'ISSUE' WHEN 'inv.disposition' THEN 'WASTE' WHEN 'inv.count_adjustment' THEN 'COUNT'
                  WHEN 'com.customer_order' THEN 'SALE' WHEN 'com.order_cancellation' THEN 'SALE_BACK' WHEN 'com.return_case' THEN 'SALE_BACK' WHEN 'inv.transfer' THEN 'TRANSFER' WHEN 'inv.transfer_event' THEN 'TRANSFER'
                  WHEN 'mfg.wip_record' THEN 'MAKING' WHEN 'mfg.input_return' THEN 'MAKING' WHEN 'mfg.yield' THEN 'MADE' WHEN 'mfg.yield_reversal' THEN 'MADE' WHEN 'mfg.transformation' THEN 'CHANGED' ELSE 'OTHER' END END,
               'sheet_no', x.note_no, 'waste_kind', x.condition, 'reason', x.reason,
               'reverses_id', x.original_id, 'evidence_id', x.evidence_id,
               -- counted since: the books stand on the count, so the engine takes nothing older back (231)
               'counted_after', c.after,
               -- but a delivery goes back by the name of the count that saw it (255): the moment to send, letter by letter. NULL: nothing to name, or it cannot go back that way
               'counted_at', CASE WHEN x.source='pur.receipt_evidence' AND x.goes_in AND x.undone_at IS NULL AND NOT c.billed
                    THEN to_char(api._stock_first_count(p_tenant, x.account_id, x.happened) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
               -- goods a supplier's bill is matched with go back through a return, never this way (143): said before two people are asked
               'billed', c.billed, 'can_reverse', x.undone_at IS NULL AND NOT c.after AND NOT c.billed AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id, 'counted_at', q.counted_at) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text
      LEFT JOIN LATERAL (SELECT api._stock_counted_after(p_tenant, x.account_id, x.happened) AS after,
                    x.source='pur.receipt_evidence' AND api._ui_goods_billed(p_tenant, x.movement_id) AS billed WHERE p_report='stock_movements') c ON true
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_shop_day(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_day date DEFAULT NULL) RETURNS jsonb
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
        SELECT v.item_id, v.uom_id, v.qty, v.occurred_at<t0 AS before, CASE WHEN v.occurred_at>=t0 THEN CASE CASE
                  -- goods a count had already seen: the document says what came, was made or went back, and this line keeps the shelf as counted
                  WHEN v.movement_slot='inv.reversal_counted' OR v.movement_slot ~ '^(pur[.]receipt_counted|mfg[.]yield_counted):' THEN 'inv.count_adjustment' ELSE o.origin_namespace END WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIVED'
                  WHEN 'com.customer_order' THEN 'SOLD' WHEN 'com.order_cancellation' THEN 'RETURNED' WHEN 'com.return_case' THEN 'RETURNED' WHEN 'inv.stock_issue' THEN 'USED' WHEN 'inv.disposition' THEN 'WASTED'
                  WHEN 'inv.count_adjustment' THEN 'COUNTED' WHEN 'inv.movement_reversal' THEN 'UNDONE' WHEN 'mfg.yield_reversal' THEN 'UNDONE'
                  -- goods made here and goods that go to another place: the names their own migrations write; a transformation takes and gives in one step
                  WHEN 'mfg.yield' THEN 'MADE' WHEN 'mfg.wip_record' THEN 'FOR_MAKING' WHEN 'mfg.input_return' THEN 'FOR_MAKING' WHEN 'mfg.transformation' THEN CASE WHEN v.qty<0 THEN 'FOR_MAKING' ELSE 'MADE' END
                  WHEN 'inv.transfer' THEN 'SENT' WHEN 'inv.transfer_event' THEN 'ARRIVED' ELSE 'OTHER' END END AS kind
          FROM (SELECT s.item_id, m.uom_id, m.qty, m.occurred_at, m.occurrence_id, m.movement_slot FROM inv.movement m JOIN stands s ON s.id=m.to_account_id WHERE m.tenant_id=p_tenant AND m.occurred_at<t1
                UNION ALL SELECT s.item_id, m.uom_id, -m.qty, m.occurred_at, m.occurrence_id, m.movement_slot FROM inv.movement m JOIN stands s ON s.id=m.from_account_id WHERE m.tenant_id=p_tenant AND m.occurred_at<t1) v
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
    ), roads AS (   -- goods between two places, from here or to here, by what the shipment still waits for; inside one shop it is told once
        SELECT t.dispatched_at, CASE WHEN EXISTS (SELECT FROM inv.transfer_event e WHERE e.tenant_id=p_tenant AND e.transfer_id=t.id AND e.kind='RECEIVED') THEN 'GOODS_NOT_SETTLED'
                                     WHEN t.to_site_id=p_site THEN 'GOODS_TO_TAKE_IN' ELSE 'GOODS_NOT_TAKEN_IN' END AS kind
          FROM inv.transfer t WHERE t.tenant_id=p_tenant AND p_site IN (t.from_site_id, t.to_site_id) AND t.dispatched_at<t1
           AND EXISTS (SELECT FROM inv.transfer_line l WHERE l.tenant_id=p_tenant AND l.parent_id=t.id
                         AND l.base_qty>(SELECT coalesce(sum(x.base_qty), 0) FROM inv.transfer_event_line x WHERE x.tenant_id=p_tenant AND x.transfer_line_id=l.id))
    ), waits AS (
        SELECT 'DRAWER_RUNNING' AS kind, s.opened_at AS since, NULL::numeric AS amount FROM shifts s WHERE s.now='OPEN'
        UNION ALL SELECT 'DRAWER_HELD', coalesce(s.counted_at, s.opened_at), NULL FROM shifts s WHERE s.now='HELD'
        UNION ALL SELECT 'DIFFERENCE_NOT_POSTED', s.counted_at, NULL FROM shifts s WHERE s.off<>0 AND NOT s.booked
        UNION ALL SELECT 'OPENING_DIFFERENCE_NOT_POSTED', s.opened_at, NULL FROM shifts s WHERE s.off0<>0 AND NOT s.booked0
        UNION ALL SELECT 'SALE_UNPAID', b.sold_at, b.rest FROM bills b WHERE b.rest>0 AND NOT b.on_credit
        UNION ALL SELECT 'MONEY_TO_GIVE_BACK', coalesce(b.cancelled_at, b.returned_at, b.sold_at), -b.rest FROM bills b WHERE b.rest<0
        UNION ALL SELECT 'COUNT_NOT_SETTLED', c.snapshot_at, NULL FROM counts c
        UNION ALL SELECT r.kind, r.dispatched_at, NULL FROM roads r)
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

CREATE OR REPLACE FUNCTION api.ui_item_master(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, code text, label text, state text, created_at timestamptz, item_kind text, base_uom_id uuid, base_unit text,
               dimension text, unit_precision integer, from_uom_id uuid, from_unit text, to_uom_id uuid, to_unit text, item_id uuid, item_label text,
               numerator text, denominator text, rounding text, effective_from timestamptz, in_effect boolean, scheme text, scope_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; at timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := api._ui_owner_reads(p_subject, p_tenant, p_scope);
    IF NOT ok THEN
    FOREACH a IN ARRAY ARRAY['RegisterItem','PublishConversion','RegisterBarcode','PublishUnit'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP; END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    RETURN QUERY
      WITH u AS (SELECT * FROM mdm.unit x WHERE x.tenant_id=p_tenant),
           i AS (SELECT * FROM mdm.item x WHERE x.tenant_id=p_tenant)
      SELECT 'ITEM'::text, i.id, i.item_code, i.name, i.state, i.created_at, i.kind, i.base_uom_id, (SELECT u.unit_code FROM u WHERE u.id=i.base_uom_id),
             NULL::text, NULL::integer, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text,
             NULL::timestamptz, NULL::boolean, NULL::text, NULL::uuid
        FROM i
      UNION ALL
      SELECT 'UNIT', u.id, u.unit_code, u.unit_code, NULL, u.created_at, NULL, NULL, NULL, u.dimension, u."precision"::integer, NULL, NULL, NULL, NULL, NULL,
             NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
        FROM u
      UNION ALL
      SELECT 'CONVERSION', c.id, NULL, NULL, NULL, c.created_at, NULL, NULL, NULL, NULL, NULL, c.from_uom_id, (SELECT u.unit_code FROM u WHERE u.id=c.from_uom_id),
             c.to_uom_id, (SELECT u.unit_code FROM u WHERE u.id=c.to_uom_id), c.item_id, (SELECT i.name FROM i WHERE i.id=c.item_id),
             trim_scale(c.numerator)::text, trim_scale(c.denominator)::text, c.rounding, c.effective_from,
             c.effective_from <= at AND NOT EXISTS (SELECT FROM mdm.conversion n WHERE n.tenant_id=p_tenant AND n.from_uom_id=c.from_uom_id
               AND n.to_uom_id=c.to_uom_id AND n.item_id IS NOT DISTINCT FROM c.item_id AND n.effective_from > c.effective_from AND n.effective_from <= at),
             NULL, NULL
        FROM mdm.conversion c WHERE c.tenant_id=p_tenant
      UNION ALL
      SELECT 'BARCODE', b.id, b.code, (SELECT i.name FROM i WHERE i.id=b.item_id), b.state, b.created_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
             NULL, NULL, b.item_id, (SELECT i.name FROM i WHERE i.id=b.item_id), NULL, NULL, NULL, NULL, NULL, b.scheme, b.scope_id
        FROM mdm.barcode_alias b WHERE b.tenant_id=p_tenant
      ORDER BY 1, 6 DESC, 2
      LIMIT 2000;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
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
    -- goods that moved: which, how much, where and when; a delivery also by its order
    UNION ALL SELECT i.id, 'MOVEMENT', y.name, jsonb_build_object('quantity', trim_scale(m.qty)::text, 'unit', u.unit_code, 'direction', CASE WHEN m.to_account_id IS NOT NULL THEN 'IN' ELSE 'OUT' END, 'occurred_at', m.occurred_at,
                'site_label', s.name, 'location_code', l.location_code, 'lot_code', g.lot_code, 'order_code', w.order_code, 'supplier_label', p.name)
                FROM ids i JOIN inv.movement m ON m.tenant_id = p_tenant AND m.id = i.id JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = coalesce(m.to_account_id, m.from_account_id)
                JOIN mdm.item y ON y.tenant_id = p_tenant AND y.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.uom_id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = k.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id LEFT JOIN inv.stock_lot g ON g.tenant_id = p_tenant AND g.id = k.lot_id
                LEFT JOIN pur.receipt_evidence e ON e.tenant_id = p_tenant AND e.occurrence_id = m.occurrence_id LEFT JOIN pur.purchase_order w ON w.tenant_id = p_tenant AND w.id = e.po_id
                LEFT JOIN mdm.party p ON p.tenant_id = p_tenant AND p.id = w.supplier_id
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
    -- what one payment paid of one bill: the bill by its number, the payment by its reference; cash out of a drawer has none
    UNION ALL SELECT i.id, 'BILL_PAYMENT', w.d->>'label', w.d-'label'-CASE WHEN p_money THEN '{}'::text[] ELSE ARRAY['amount','currency'] END
                FROM ids i JOIN fin.open_item_allocation o ON o.tenant_id = p_tenant AND o.id = i.id CROSS JOIN LATERAL (SELECT api._ui_bill_payment(p_tenant, o.id) AS d) w WHERE w.d IS NOT NULL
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
                || CASE WHEN t.kind = 'STOCK_SHEET' THEN jsonb_build_object('paper_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no') ELSE '{}'::jsonb END
                -- the bank's paper of money that came back: the books take its date
                || CASE WHEN t.kind = 'BANK_RETURN_ADVICE' THEN (SELECT jsonb_build_object('external_ref', z.doc->'external_ref', 'came_back_at', z.doc->'actual_at')
                       || CASE WHEN p_money THEN jsonb_build_object('amount', z.doc->'amount', 'currency', z.doc->'currency') ELSE '{}'::jsonb END FROM (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) z) ELSE '{}'::jsonb END
                FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a running cost by its words: a request to take one back names nothing else
    UNION ALL SELECT i.id, 'EXPENSE', t.description, jsonb_build_object('site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'paid_from', t.paid_from, 'actual_at', t.actual_at, 'party_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.expense_voucher t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN fin.account a ON a.tenant_id = p_tenant AND a.id = fin.expense_account_now(p_tenant, t.id) LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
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
    -- one running of a drawer: the shop and when it was opened and closed
    UNION ALL SELECT i.id, 'CASH_SHIFT', s.name, jsonb_build_object('opened_at', t.opened_at, 'closed_at', (SELECT e.actual_at FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.id AND e.kind = 'CLOSE'))
                FROM ids i JOIN pay.cash_shift t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    -- an order to make goods by its number: what was planned, and what of each material is in the pot beside what the recipe asks for that plan
    UNION ALL SELECT i.id, 'WORK_ORDER', t.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'planned', trim_scale(t.planned_qty)::text, 'unit', u.unit_code, 'state', t.state,
                        'materials', api._ui_order_materials(p_tenant, t.id))
                FROM ids i JOIN mfg.work_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'YIELD', o.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'made', trim_scale(t.output_qty)::text, 'spoiled', trim_scale(t.waste_qty)::text, 'unit', u.unit_code,
                        'made_at', t.actual_at, 'sheet_no', t.sheet_no)
                FROM ids i JOIN mfg.yield t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = t.work_order_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = o.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = o.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    -- the method a request rests on, by its version
    UNION ALL SELECT i.id, 'METHOD', t.version_key, NULL FROM ids i JOIN pol.registered_definition t ON t.tenant_id = p_tenant AND t.id = i.id AND t.family_key = 'method_version_ref'
$$;
