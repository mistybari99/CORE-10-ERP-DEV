-- 270 (PROVISIONAL number; lane L4, C10-CONNECT). Goods go back to a supplier, on the console: C-205 ReturnSupplierGoods (268, #537; Center K-220, not ruled yet).
-- Read only: no table, grant, hold or registry row changes here, and no new right.
--   * api.ui_supplier_returns (new): one business, or one site of it. The deliveries, ordered or bought at the market, of which something can still go back, the newest first, 100 at a time: of each line what came, what
--     went back, what is billed and what lies at the place that received it. For the delivery that is named (p_receipt) also the units a line can be given back in, as they held on the day of the delivery, the most in
--     each, and the price it came at. Nobody types a number that the system knows (H-21.38): a person picks the delivery, says how much, in what condition and why, and names the paper.
--     Then the papers no return has used, the approvals that wait with the reason why the command would refuse now and what the supplier will owe, and the last hundred returns.
--     For the Owner, and for whoever holds the right at the root of the workspace, where the command and its approval stand.
--   * api._ui_supplier_return_now (new, private): what stands against a request now, and what the supplier would owe. api._ui_account_quantity (new, private): what lies at one place of one kind of goods.
--   * api.ui_stock_documents (258): a delivery with a standing return cannot be reversed (C-210 refuses it), and says why with returned; goods that went back have the source SUPPLIER_RETURN with the number,
--     the reason and the paper of the return, so a return written wrong can be taken back from here; a delivery line says how much of it went back.
--   * api.ui_supplier_invoices (156): what went back can no longer be billed: left is received, less billed, less returned, as the check of the bill counts it.
--   * api._ui_names (265): the approver reads the delivery and its lines by name; a movement of a return says of which order and supplier it is.
-- K-3: the replaced bodies are checked by hash first. Renumbering: the file name, the '270' in the messages and 268 in the comments. Tests: tests/app-supplier-returns.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM '3906728b80848445db3fdbf81786ecafbfa780912abb29526b3a27d470be2bbb' THEN
        RAISE EXCEPTION '270 base differs from the reviewed body of api.ui_stock_documents (258)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_invoices(text,uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '437ea0a2bde8002afba1428b7f437c165e4657c188dc8a019427e81d54a93a40' THEN
        RAISE EXCEPTION '270 base differs from the reviewed body of api.ui_supplier_invoices (156)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM '88eed616856cdf65fee2506320e4113061228aeb4966b692c071cfbb0c953801' THEN
        RAISE EXCEPTION '270 base differs from the reviewed body of api._ui_names (265)' USING ERRCODE='55000'; END IF;
END $check$;

DO $needs$ BEGIN
    IF to_regprocedure('api._supplier_return_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._supplier_returned(uuid,uuid)') IS NULL THEN RAISE EXCEPTION '270 requires 268' USING ERRCODE='55000'; END IF;
END $needs$;

CREATE FUNCTION api._ui_supplier_return_now(p_tenant uuid, p_request uuid, p_document jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; why text;
BEGIN
    -- the plan takes no lock and writes nothing: it is asked as the command asks it
    BEGIN plan := api._supplier_return_plan(p_tenant, api._supplier_return_request(p_document), clock_timestamp());
    EXCEPTION WHEN check_violation OR foreign_key_violation OR object_not_in_prerequisite_state THEN
        why := CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    PERFORM api._aud_context(p_tenant);
    IF why IS NULL THEN
        why := CASE WHEN EXISTS (SELECT FROM pur.supplier_return x WHERE x.tenant_id = p_tenant AND x.evidence_id = (plan->>'evidence_id')::uuid) THEN 'stock_sheet_already_used'
            WHEN EXISTS (SELECT FROM pur.supplier_return x JOIN pur.supplier_return_line y ON y.tenant_id = p_tenant AND y.return_id = x.id JOIN pur.receipt_line l ON l.tenant_id = p_tenant AND l.id = y.receipt_line_id
                           JOIN org.location o ON o.tenant_id = p_tenant AND o.id = l.location_id WHERE x.tenant_id = p_tenant AND x.sheet_no = plan->>'sheet_no' AND o.site_id = (plan->>'site_id')::uuid
                            AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id = p_tenant AND v.original_movement_id = y.movement_ref)) THEN 'stock_sheet_no_already_recorded'
            -- the price of what goes back moved since: another return of the same line went before it
            WHEN plan->>'effect_digest' IS DISTINCT FROM (SELECT x.effect_digest::text FROM pol.effect_subject x WHERE x.tenant_id = p_tenant AND x.request_id = p_request) THEN 'RETURN_CHANGED'
            -- less lies at the place that received the goods than is to go back, over all lines of the same goods and lot
            WHEN EXISTS (SELECT FROM (SELECT m.to_account_id AS id, sum((z->>'base_qty')::numeric) AS qty FROM jsonb_array_elements(plan->'lines') z
                                       JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = (plan->>'receipt_occurrence_id')::uuid AND m.movement_slot = 'pur.receipt_line:' || (z->>'receipt_line_no') GROUP BY 1) n
                          WHERE n.qty > api._ui_account_quantity(p_tenant, n.id)) THEN 'stock_negative_not_allowed' END; END IF;
    RETURN jsonb_build_object('why_not', why, 'supplier_owes', plan->>'supplier_owes');
END $$;
ALTER FUNCTION api._ui_supplier_return_now(uuid, uuid, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_supplier_return_now(uuid, uuid, jsonb) FROM PUBLIC;

CREATE FUNCTION api._ui_account_quantity(p_tenant uuid, p_account uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT sum(m.qty) FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.to_account_id = p_account), 0) - coalesce((SELECT sum(m.qty) FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.from_account_id = p_account), 0)
$$;
ALTER FUNCTION api._ui_account_quantity(uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_account_quantity(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION api.ui_supplier_returns(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_receipt uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; is_owner boolean; may boolean; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT is_owner THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReturnSupplierGoods'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    -- the right counts at the root only, so only there does it open this page
    IF NOT FOUND OR (NOT is_owner AND place.scope_kind<>'TENANT') THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods that go back to a supplier are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no business. It proves authority and reads nothing.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business) OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site))
       OR (p_receipt IS NOT NULL AND NOT EXISTS (SELECT FROM pur.receipt_line l JOIN org.location o ON o.tenant_id=p_tenant AND o.id=l.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id
                WHERE l.tenant_id=p_tenant AND l.parent_id=p_receipt AND s.business_id=p_business AND (p_site IS NULL OR s.id=p_site))) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT e.created_at, e.id INTO edge FROM pur.receipt_evidence e WHERE e.tenant_id=p_tenant AND e.id=p_after;
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'receipt_unknown' USING ERRCODE='23503'; END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'ReturnSupplierGoods'); may := true;
    EXCEPTION WHEN insufficient_privilege THEN may := false; END;
    PERFORM api._aud_context(p_tenant);
    WITH goods AS MATERIALIZED (   -- every line that came into the stock here, with what of it is back with the supplier. What was not accepted never came in
        SELECT l.id, l.line_no, l.parent_id AS receipt_id, l.qty_received, l.uom_id, l.location_id, o.location_code, s.id AS site_id, s.name AS site_name, y.item_id,
               m.id AS movement_id, m.qty AS received, m.to_account_id AS account_id, EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=m.id) AS reversed, b.back, b.gone
          FROM org.site s JOIN org.location o ON o.tenant_id=p_tenant AND o.site_id=s.id JOIN pur.receipt_line l ON l.tenant_id=p_tenant AND l.location_id=o.id JOIN pur.purchase_line y ON y.tenant_id=p_tenant AND y.id=l.po_line_id
          JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.id=l.parent_id JOIN inv.movement m ON m.tenant_id=p_tenant AND m.occurrence_id=e.occurrence_id AND m.movement_slot='pur.receipt_line:'||l.line_no
          CROSS JOIN LATERAL (SELECT coalesce(sum(z.base_qty), 0) AS back, coalesce(sum(z.value), 0) AS gone FROM pur.supplier_return_line z WHERE z.tenant_id=p_tenant AND z.receipt_line_id=l.id
                                 AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=z.movement_ref)) b
         WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND (p_site IS NULL OR s.id=p_site)
    ), page AS MATERIALIZED (
        SELECT e.id, e.created_at FROM pur.receipt_evidence e WHERE e.tenant_id=p_tenant AND EXISTS (SELECT FROM goods g WHERE g.receipt_id=e.id AND NOT g.reversed AND g.back<g.received)
           AND (edge.id IS NULL OR (e.created_at, e.id)<(edge.created_at, edge.id)) ORDER BY e.created_at DESC, e.id DESC LIMIT 101
    ), shown AS MATERIALIZED (SELECT p.id, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p
    ), backs AS MATERIALIZED (   -- the returns, those taken back too
        SELECT r.*, row_number() OVER (ORDER BY r.created_at DESC, r.id) AS n FROM pur.supplier_return r WHERE r.tenant_id=p_tenant AND EXISTS (SELECT FROM goods g WHERE g.receipt_id=r.receipt_id)
         ORDER BY r.created_at DESC, r.id LIMIT 101
    ), asked AS MATERIALIZED (SELECT k.*, (k.document->>'receipt_id')::uuid AS receipt_id FROM api._ui_open_requests(p_subject, p_tenant, 'ReturnSupplierGoods') k
         WHERE EXISTS (SELECT FROM goods g WHERE g.receipt_id=(k.document->>'receipt_id')::uuid)
    ), about AS MATERIALIZED (   -- a delivery as people know it: the number on its paper, its order, the supplier, the day, the shop
        SELECT e.id, e.actual_at, e.created_at, w.supplier_id, jsonb_build_object('receipt_id', e.id, 'note_no', d.doc->>'note_no', 'from_market', coalesce(d.doc->>'schema' LIKE 'k138.%', false), 'order_code', w.order_code,
                 'document_label', w.order_code||' / '||(SELECT count(*) FROM pur.receipt_evidence h WHERE h.tenant_id=p_tenant AND h.po_id=e.po_id AND (h.created_at, h.id)<=(e.created_at, e.id)),
                 'supplier_id', w.supplier_id, 'supplier_label', y.name, 'received_at', e.actual_at, 'received_on', to_char(e.actual_at AT TIME ZONE api._ui_time_zone(p_tenant, p_business, e.actual_at), 'YYYY-MM-DD'),
                 'site_id', g.site_id, 'site_label', g.site_name) AS facts, t.base_currency AS currency, g.site_id
          FROM pur.receipt_evidence e JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=e.po_id JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=w.supplier_id JOIN org.legal_entity t ON t.tenant_id=p_tenant AND t.id=w.entity_id
          JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=e.evidence_ref CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
          CROSS JOIN LATERAL (SELECT x.site_id, x.site_name FROM goods x WHERE x.receipt_id=e.id ORDER BY x.line_no LIMIT 1) g   -- a delivery is received at one site (its paper is of that site)
         WHERE e.tenant_id=p_tenant AND (e.id=p_receipt OR e.id IN (SELECT s.id FROM shown s UNION ALL SELECT r.receipt_id FROM backs r UNION ALL SELECT k.receipt_id FROM asked k))
    ), here AS MATERIALIZED (   -- what lies there now, of the same goods and lot, whichever delivery brought it
        SELECT v.id, sum(v.qty) AS qty FROM (SELECT m.to_account_id AS id, m.qty FROM inv.movement m WHERE m.tenant_id=p_tenant AND m.to_account_id IN (SELECT g.account_id FROM goods g WHERE g.receipt_id=p_receipt OR g.receipt_id IN (SELECT s.id FROM shown s))
              UNION ALL SELECT m.from_account_id, -m.qty FROM inv.movement m WHERE m.tenant_id=p_tenant AND m.from_account_id IN (SELECT g.account_id FROM goods g WHERE g.receipt_id=p_receipt OR g.receipt_id IN (SELECT s.id FROM shown s))) v GROUP BY v.id
    ), lines AS MATERIALIZED (
        SELECT g.*, i.name AS item_name, i.base_uom_id, u.unit_code AS base_unit, h.qty AS here, greatest(least(g.received-g.back, h.qty), 0) AS most, a.lot_id, x.lot_code,
               coalesce((SELECT sum(z.base_qty) FROM pur.invoice_receipt_allocation z WHERE z.tenant_id=p_tenant AND z.receipt_line_id=g.id), 0) AS billed
          FROM goods g JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=g.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id JOIN here h ON h.id=g.account_id
          JOIN inv.stock_account a ON a.tenant_id=p_tenant AND a.id=g.account_id LEFT JOIN inv.stock_lot x ON x.tenant_id=p_tenant AND x.id=a.lot_id
         WHERE NOT g.reversed AND (g.receipt_id=p_receipt OR g.receipt_id IN (SELECT s.id FROM shown s))
    ), told AS MATERIALIZED (   -- quantities in the unit the goods are kept in. why_not: nothing of the line can go back now
        SELECT l.*, jsonb_build_object('receipt_line_id', l.id, 'line_no', l.line_no, 'item_id', l.item_id, 'item_label', l.item_name, 'lot_id', l.lot_id, 'lot_code', l.lot_code, 'expiry_date', api._lot_expiry(p_tenant, l.lot_id),
                 'location_id', l.location_id, 'location_code', l.location_code, 'account_id', l.account_id, 'unit', l.base_unit, 'received', trim_scale(l.received)::text, 'returned', trim_scale(l.back)::text, 'billed', trim_scale(l.billed)::text,
                 'here', trim_scale(l.here)::text, 'can_return', trim_scale(l.most)::text,
                 'why_not', CASE WHEN l.back>=l.received THEN 'ALL_BACK' WHEN l.here<=0 THEN 'NOTHING_HERE' END) AS row FROM lines l
    )
    SELECT jsonb_build_object('as_of', at, 'business_id', p_business, 'site_id', p_site, 'may', jsonb_build_object('ask', may, 'send_back', may),
        -- why_not of a delivery: its shop is paused or closed
        'rows', (SELECT coalesce(jsonb_agg(a.facts || jsonb_build_object('why_not', CASE WHEN org.site_state(p_tenant, a.site_id, at) IS DISTINCT FROM 'ACTIVE' THEN 'SITE_NOT_ACTIVE' END,
                        'lines', (SELECT coalesce(jsonb_agg(t.row ORDER BY t.line_no), '[]'::jsonb) FROM told t WHERE t.receipt_id=a.id)) ORDER BY s.n), '[]'::jsonb) FROM shown s JOIN about a ON a.id=s.id WHERE s.n<=100),
        'next_after', (SELECT s.id FROM shown s WHERE s.n=100 AND EXISTS (SELECT FROM shown x WHERE x.n>100)),
        -- the one that is named: the units each line can be given back in with the most in each, the one it came in first, and what it came at
        'delivery', (SELECT a.facts || jsonb_build_object('currency', a.currency, 'why_not', CASE WHEN org.site_state(p_tenant, a.site_id, at) IS DISTINCT FROM 'ACTIVE' THEN 'SITE_NOT_ACTIVE' END, 'scope_id', api._site_scope(p_tenant, a.site_id),
                        'lines', (SELECT coalesce(jsonb_agg(t.row || jsonb_build_object('worth', trim_scale(c.base_value)::text, 'worth_left', trim_scale(c.base_value-t.gone)::text,
                              'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('uom_id', q.id, 'unit', q.unit_code, 'most', trim_scale(q.most)::text) ORDER BY q.id<>t.uom_id, q.id<>t.base_uom_id, q.unit_code, q.id), '[]'::jsonb)
                                 FROM (SELECT u.id, u.unit_code, trunc(CASE WHEN u.id=t.base_uom_id THEN t.most ELSE t.most*v.denominator/v.numerator END, u.precision::integer) AS most
                                         FROM (SELECT t.base_uom_id AS id UNION SELECT t.uom_id UNION SELECT k.from_uom_id FROM mdm.conversion k WHERE k.tenant_id=p_tenant AND k.to_uom_id=t.base_uom_id AND (k.item_id=t.item_id OR k.item_id IS NULL)) n
                                         JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=n.id LEFT JOIN LATERAL api._base_conversion_at(p_tenant, t.item_id, u.id, t.base_uom_id, a.actual_at, a.created_at) v ON u.id<>t.base_uom_id
                                        WHERE u.id=t.base_uom_id OR v.numerator IS NOT NULL) q WHERE q.most>0)) ORDER BY t.line_no), '[]'::jsonb)
                              FROM told t JOIN fin.cost_layer c ON c.tenant_id=p_tenant AND c.movement_id=t.movement_id WHERE t.receipt_id=a.id)) FROM about a WHERE a.id=p_receipt),
        -- papers of a return, registered here, that no return used: the newest 200
        'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', f.artifact_id, 'sheet_no', f.sheet_no, 'site_id', f.site_id, 'site_label', f.name, 'registered_at', f.created_at) ORDER BY f.created_at DESC, f.artifact_id), '[]'::jsonb)
                     FROM (SELECT v.artifact_id, d.doc->>'sheet_no' AS sheet_no, s.id AS site_id, s.name, f.created_at FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                             CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
                            WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND d.doc->>'sheet_kind'='SUPPLIER_RETURN' AND s.business_id=p_business AND (p_site IS NULL OR s.id=p_site)
                              AND NOT EXISTS (SELECT FROM pur.supplier_return r WHERE r.tenant_id=p_tenant AND r.evidence_id=v.artifact_id) ORDER BY f.created_at DESC, v.artifact_id LIMIT 200) f),
        -- asked for and not carried out yet. 'why_not' is what the command would answer now, 'supplier_owes' the part of it that was billed already
        'requests', (SELECT coalesce(jsonb_agg(a.facts || jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND n.now->>'why_not' IS NULL,
                       'why_not', n.now->'why_not', 'supplier_owes', n.now->'supplier_owes', 'amount', trim_scale(x.amount::numeric)::text, 'currency', x.currency, 'reason', k.document->>'reason', 'request', k.document,
                       'lines', (SELECT jsonb_agg(jsonb_build_object('item_label', i.name, 'lot_code', b.lot_code, 'qty', z.v->>'qty', 'unit', u.unit_code, 'condition', z.v->>'condition') ORDER BY z.o)
                                   FROM jsonb_array_elements(k.document->'return_lines') WITH ORDINALITY z(v, o) JOIN goods g ON g.id=(z.v->>'original_line_id')::uuid JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=g.item_id
                                   JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=(z.v->>'uom_id')::uuid LEFT JOIN inv.stock_lot b ON b.tenant_id=p_tenant AND b.id=(z.v->>'lot_id')::uuid)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                       FROM asked k JOIN about a ON a.id=k.receipt_id JOIN pol.effect_subject x ON x.tenant_id=p_tenant AND x.request_id=k.request_id
                      CROSS JOIN LATERAL (SELECT api._ui_supplier_return_now(p_tenant, k.request_id, k.document) AS now) n),
        -- the last hundred returns. supplier_owes is what the return said when it was posted; a bill that came later changes nothing of it. NULL when a part of it was taken back since
        'returned', (SELECT coalesce(jsonb_agg(a.facts || jsonb_build_object('supplier_return_id', r.id, 'state', r.state, 'returned_at', r.created_at, 'reason', r.reason, 'sheet_no', r.sheet_no, 'evidence_id', r.evidence_id, 'currency', a.currency,
                       'total', c.result_projection->>'total', 'supplier_owes', CASE WHEN z.undone=0 THEN c.result_projection->>'supplier_owes' WHEN z.undone=z.n THEN '0' END, 'taken_back', z.undone=z.n, 'lines', z.rows) ORDER BY r.n), '[]'::jsonb)
                       FROM backs r JOIN about a ON a.id=r.receipt_id JOIN ops.command_receipt c ON c.tenant_id=p_tenant AND c.occurrence_id=r.occurrence_id AND c.action_key='ReturnSupplierGoods'
                      CROSS JOIN LATERAL (SELECT count(*) AS n, count(v.id) AS undone, jsonb_agg(jsonb_build_object('movement_id', l.movement_ref, 'item_label', i.name, 'lot_code', b.lot_code, 'qty', trim_scale(l.qty)::text, 'unit', u.unit_code,
                                   'condition', (SELECT q->>'condition' FROM jsonb_array_elements(r.return_lines) q WHERE (q->>'original_line_id')::uuid=l.receipt_line_id), 'value', trim_scale(l.value)::text, 'taken_back_at', v.created_at) ORDER BY l.line_no) AS rows
                                FROM pur.supplier_return_line l JOIN goods g ON g.id=l.receipt_line_id JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=g.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.unit_id
                                LEFT JOIN inv.stock_lot b ON b.tenant_id=p_tenant AND b.id=l.lot_id LEFT JOIN inv.movement v ON v.tenant_id=p_tenant AND v.original_movement_id=l.movement_ref WHERE l.tenant_id=p_tenant AND l.return_id=r.id) z WHERE r.n<=100),
        'more_returned', (SELECT count(*)>100 FROM backs)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_supplier_returns(text, uuid, uuid, uuid, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_supplier_returns(text, uuid, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_supplier_returns(text, uuid, uuid, uuid, uuid, uuid, uuid) TO c10_app_writer;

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
    ), back AS MATERIALIZED (   -- what of a delivery line is back with the supplier and stands, by the movement that brought it in
        SELECT e.occurrence_id, 'pur.receipt_line:'||l.line_no AS slot, sum(b.base_qty) AS qty
          FROM pur.supplier_return_line b JOIN pur.receipt_line l ON l.tenant_id=p_tenant AND l.id=b.receipt_line_id JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.id=l.parent_id
         WHERE b.tenant_id=p_tenant AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=b.movement_ref) GROUP BY 1, 2
    ), receipts AS MATERIALIZED (
        SELECT h.*, row_number() OVER (PARTITION BY h.po_id ORDER BY h.created_at, h.id) AS nth FROM pur.receipt_evidence h
         WHERE p_report='receipts' AND h.tenant_id=p_tenant AND h.created_at<=as_of_time
    ), lines AS (
        SELECT h.id AS doc_id, g.id AS row_id, g.line_no, h.actual_at AS happened, h.created_at, p.site_id, p.site_name, w.entity_id, w.supplier_id, p.location_code, pl.item_id,
               g.uom_id, g.qty_received AS qty, g.condition, w.id AS po_id, w.order_code, h.nth, convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no' AS note_no,
               m.id AS movement_id, u.created_at AS undone_at, NULL::text AS source, NULL::boolean AS goes_in, NULL::uuid AS original_id, NULL::uuid AS evidence_id, NULL::text AS reason, NULL::uuid AS account_id, coalesce(k.qty, 0) AS back
          FROM receipts h JOIN pur.receipt_line g ON g.tenant_id=p_tenant AND g.parent_id=h.id JOIN places p ON p.id=g.location_id
          JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=h.po_id JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id
          JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=h.evidence_ref
          LEFT JOIN moved m ON m.occurrence_id=h.occurrence_id AND m.movement_slot='pur.receipt_line:'||g.line_no
          LEFT JOIN undone u ON u.id=m.id LEFT JOIN back k ON k.occurrence_id=h.occurrence_id AND k.slot='pur.receipt_line:'||g.line_no
        UNION ALL
        SELECT m.id, m.id, 0, m.occurred_at, m.created_at, p.site_id, p.site_name, m.entity_id, NULL, p.location_code, m.item_id, m.uom_id, m.qty, t.disposition_kind, NULL, NULL, NULL,
               coalesce(z.sheet_no, t.sheet_no, cs.sheet_no, sr.sheet_no), m.id, u.created_at,
               -- goods a settled count had already seen: the line that keeps the quantity as counted is the count's own, whichever document wrote it (255)
               CASE WHEN m.movement_slot='inv.reversal_counted' OR starts_with(m.movement_slot, 'mfg.yield_counted:') THEN 'inv.count_adjustment' ELSE m.origin_namespace END, m.goes_in, m.original_movement_id,
               coalesce(h.evidence_ref, b.artifact_id, z.evidence_id, t.evidence_id, cs.evidence_id, sr.evidence_id), coalesce(t.reason, ca.reason, sr.reason), m.account_id, coalesce(k.qty, 0)
          FROM moved m JOIN places p ON p.id=m.location_id LEFT JOIN undone u ON u.id=m.id LEFT JOIN back k ON k.occurrence_id=m.occurrence_id AND k.slot=m.movement_slot
          LEFT JOIN pur.receipt_evidence h ON h.tenant_id=p_tenant AND h.occurrence_id=m.occurrence_id
          LEFT JOIN mdm.opening_batch b ON b.tenant_id=p_tenant AND m.origin_namespace='mdm.opening_posting' AND b.id::text=m.origin_id
          LEFT JOIN inv.stock_issue z ON z.tenant_id=p_tenant AND z.occurrence_id=m.occurrence_id
          LEFT JOIN inv.disposition t ON t.tenant_id=p_tenant AND t.occurrence_id=m.occurrence_id
          LEFT JOIN inv.count_adjustment ca ON ca.tenant_id=p_tenant AND ca.occurrence_id=m.occurrence_id
          LEFT JOIN inv.count_session cs ON cs.tenant_id=p_tenant AND cs.id=ca.count_id
          LEFT JOIN pur.supplier_return sr ON sr.tenant_id=p_tenant AND sr.occurrence_id=m.occurrence_id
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
               'recorded_at', x.created_at, 'po_id', x.po_id, 'order_code', x.order_code, 'supplier_label', y.name, 'condition', x.condition,
               -- what of it went back to the supplier since and stands, in the unit the goods are kept in
               'returned', trim_scale(x.back)::text, 'returned_unit', u0.unit_code)
             ELSE jsonb_build_object('occurred_at', x.happened, 'recorded_at', x.created_at, 'direction', CASE WHEN x.goes_in THEN 'IN' ELSE 'OUT' END,
               'source', CASE WHEN x.source='pur.receipt_evidence' AND NOT x.goes_in THEN 'COUNT' ELSE CASE x.source WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIPT' WHEN 'inv.movement_reversal' THEN 'REVERSAL'
                  WHEN 'inv.stock_issue' THEN 'ISSUE' WHEN 'inv.disposition' THEN 'WASTE' WHEN 'inv.count_adjustment' THEN 'COUNT' WHEN 'pur.supplier_return' THEN 'SUPPLIER_RETURN'
                  WHEN 'com.customer_order' THEN 'SALE' WHEN 'com.order_cancellation' THEN 'SALE_BACK' WHEN 'com.return_case' THEN 'SALE_BACK' WHEN 'inv.transfer' THEN 'TRANSFER' WHEN 'inv.transfer_event' THEN 'TRANSFER'
                  WHEN 'mfg.wip_record' THEN 'MAKING' WHEN 'mfg.input_return' THEN 'MAKING' WHEN 'mfg.yield' THEN 'MADE' WHEN 'mfg.yield_reversal' THEN 'MADE' WHEN 'mfg.transformation' THEN 'CHANGED' ELSE 'OTHER' END END,
               'sheet_no', x.note_no, 'waste_kind', x.condition, 'reason', x.reason,
               'reverses_id', x.original_id, 'evidence_id', x.evidence_id,
               -- counted since: the books stand on the count, so the engine takes nothing older back (231)
               'counted_after', c.after,
               -- but a delivery goes back by the name of the count that saw it (255): the moment to send, letter by letter. NULL: nothing to name, or it cannot go back that way
               'counted_at', CASE WHEN x.source='pur.receipt_evidence' AND x.goes_in AND x.undone_at IS NULL AND NOT c.billed AND NOT c.returned
                    THEN to_char(api._stock_first_count(p_tenant, x.account_id, x.happened) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END,
               -- goods a supplier's bill is matched with go back through a return, never this way (143): said before two people are asked
               -- and while a part of the delivery is back with the supplier, that return is taken back first
               'billed', c.billed, 'returned', c.returned, 'can_reverse', x.undone_at IS NULL AND NOT c.after AND NOT c.billed AND NOT c.returned AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id, 'counted_at', q.counted_at) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id JOIN mdm.unit u0 ON u0.tenant_id=p_tenant AND u0.id=i.base_uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text
      LEFT JOIN LATERAL (SELECT api._stock_counted_after(p_tenant, x.account_id, x.happened) AS after,
                    x.source='pur.receipt_evidence' AND api._ui_goods_billed(p_tenant, x.movement_id) AS billed,
                    x.source='pur.receipt_evidence' AND x.back>0 AS returned WHERE p_report='stock_movements') c ON true
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_invoices(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_po uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; me uuid; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['MatchSupplierInvoice','ResolveInvoiceMatch'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier bills are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF p_po IS NOT NULL AND p_after IS NOT NULL THEN RAISE EXCEPTION 'invalid supplier invoice request' USING ERRCODE='22023'; END IF;
    IF p_po IS NOT NULL THEN
        IF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.id=p_po AND o.entity_id=p_entity) THEN
            RAISE EXCEPTION 'purchase_order_unknown' USING ERRCODE='23503'; END IF;
        SELECT jsonb_build_object('entity_id', p_entity, 'po_id', o.id, 'order_code', o.order_code, 'state', o.state, 'supplier_id', o.supplier_id, 'supplier_label', y.name, 'currency', o.currency,
            'approved_limit', trim_scale(o.approved_limit)::text,
            -- each order line with what the posted bills took of it, in the unit of the order
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'line_no', z.line_no, 'item_id', z.item_id, 'item_label', i.name, 'uom_id', z.uom_id,
                        'unit', u.unit_code, 'unit_price', trim_scale(z.unit_price)::text, 'ordered', trim_scale(z.qty)::text,
                        'billed', trim_scale(coalesce((SELECT sum(ml.qty) FROM pur.invoice_match_line ml JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.id=ml.parent_id AND m.state='MATCHED'
                            WHERE ml.tenant_id=p_tenant AND ml.po_line_id=z.po_line_id), 0))::text) ORDER BY z.line_no), '[]'::jsonb)
                       FROM api._order_progress(p_tenant, o.id) z JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id),
            -- accepted goods that stand (their movement exists and was not taken back) and that no bill took yet. `left` is exact in the base unit
            'receipt_lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('receipt_id', g.receipt_id, 'receipt_line_id', g.id, 'po_line_id', g.po_line_id, 'received_at', g.actual_at,
                        'received_on', (g.actual_at AT TIME ZONE api._ui_time_zone(p_tenant, g.business_id, g.actual_at))::date, 'business_id', g.business_id, 'business_label', b.name,
                        'site_id', g.site_id, 'site_label', g.site_name, 'received', trim_scale(g.qty_received)::text, 'unit', u.unit_code,
                        'left', trim_scale(g.base_qty-g.taken)::text, 'base_uom_id', i.base_uom_id, 'base_unit', bu.unit_code,
                        -- the same in the unit of the order, by the conversion the bill is measured with; null when it does not come out exactly
                        'order_uom_id', pl.uom_id, 'order_unit', ou.unit_code, 'left_in_order_unit', CASE WHEN v.qty*v.num=(g.base_qty-g.taken)*v.den THEN trim_scale(v.qty)::text END) ORDER BY g.actual_at, g.receipt_id, g.line_no), '[]'::jsonb)
                       FROM (SELECT rl.id, rl.line_no, rl.po_line_id, rl.qty_received, rl.uom_id, rl.base_qty, re.id AS receipt_id, re.actual_at, re.created_at, s.id AS site_id, s.name AS site_name, s.business_id,
                                    -- what a bill took and what went back to the supplier: neither can be billed (268)
                                    coalesce((SELECT sum(t.base_qty) FROM pur.invoice_receipt_allocation t WHERE t.tenant_id=p_tenant AND t.receipt_line_id=rl.id), 0)+api._supplier_returned(p_tenant, rl.id) AS taken
                               FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id=p_tenant AND rl.parent_id=re.id AND rl.condition='ACCEPTED'
                               JOIN inv.movement mv ON mv.tenant_id=p_tenant AND mv.occurrence_id=re.occurrence_id AND mv.movement_slot='pur.receipt_line:'||rl.line_no
                               JOIN org.location l ON l.tenant_id=p_tenant AND l.id=rl.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                              WHERE re.tenant_id=p_tenant AND re.po_id=o.id AND re.state='RECORDED'
                                AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id=p_tenant AND rv.original_movement_id=mv.id)) g
                       JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=pl.item_id
                       JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=g.uom_id JOIN mdm.unit bu ON bu.tenant_id=p_tenant AND bu.id=i.base_uom_id
                       JOIN mdm.unit ou ON ou.tenant_id=p_tenant AND ou.id=pl.uom_id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=g.business_id
                       LEFT JOIN LATERAL api._base_conversion_at(p_tenant, pl.item_id, pl.uom_id, i.base_uom_id, g.actual_at, g.created_at) c ON pl.uom_id<>i.base_uom_id
                       CROSS JOIN LATERAL (SELECT f.num, f.den, round((g.base_qty-g.taken)*f.den/f.num, 12) AS qty
                            FROM (SELECT CASE WHEN pl.uom_id=i.base_uom_id THEN 1 ELSE c.numerator END AS num, CASE WHEN pl.uom_id=i.base_uom_id THEN 1 ELSE c.denominator END AS den) f) v
                      WHERE g.base_qty>g.taken)) INTO result
          FROM pur.purchase_order o JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=o.supplier_id WHERE o.tenant_id=p_tenant AND o.id=p_po;
    ELSE
        -- the bills that wait for another person, oldest first, 100 at a time: the next page starts after the last one shown
        SELECT m.created_at, m.id INTO edge FROM pur.invoice_match m WHERE m.tenant_id=p_tenant AND m.id=p_after AND m.entity_id=p_entity AND m.state='HELD';
        IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'invoice_match_unknown' USING ERRCODE='23503'; END IF;
        WITH page AS MATERIALIZED (
            SELECT m.*, x.actor_id, c.result_projection->'request' AS request
              FROM pur.invoice_match m JOIN ops.occurrence x ON x.tenant_id=p_tenant AND x.id=m.occurrence_id
              LEFT JOIN ops.command_receipt c ON c.tenant_id=p_tenant AND c.occurrence_id=m.occurrence_id AND c.action_key='MatchSupplierInvoice'
             WHERE m.tenant_id=p_tenant AND m.entity_id=p_entity AND m.state='HELD' AND (edge.id IS NULL OR (m.created_at, m.id)>(edge.created_at, edge.id))
               AND NOT EXISTS (SELECT FROM pur.invoice_match_resolution r WHERE r.tenant_id=p_tenant AND r.match_id=m.id)
             ORDER BY m.created_at, m.id LIMIT 101),
        shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at, p.id) AS n FROM page p),
        -- the orders with accepted goods that no bill took yet, the 200 oldest; who enters bills works at the legal entity, where the order list is not read
        billable AS MATERIALIZED (
            SELECT o.id, o.order_code, o.supplier_id, o.currency, o.created_at, y3.name, row_number() OVER (ORDER BY o.created_at, o.id) AS n
              FROM pur.purchase_order o JOIN mdm.party y3 ON y3.tenant_id=p_tenant AND y3.id=o.supplier_id
             WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('PART_RECEIVED','RECEIVED')
               AND EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id=p_tenant AND rl.parent_id=re.id AND rl.condition='ACCEPTED'
                     JOIN inv.movement mv ON mv.tenant_id=p_tenant AND mv.occurrence_id=re.occurrence_id AND mv.movement_slot='pur.receipt_line:'||rl.line_no
                    WHERE re.tenant_id=p_tenant AND re.po_id=o.id AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id=p_tenant AND rv.original_movement_id=mv.id)
                      AND rl.base_qty>coalesce((SELECT sum(t.base_qty) FROM pur.invoice_receipt_allocation t WHERE t.tenant_id=p_tenant AND t.receipt_line_id=rl.id), 0)+api._supplier_returned(p_tenant, rl.id))
             ORDER BY o.created_at, o.id LIMIT 201)
        SELECT jsonb_build_object('entity_id', p_entity,
            'rows', coalesce(jsonb_agg(jsonb_build_object('match_id', s.id, 'invoice_number', s.invoice_number, 'invoice_date', s.invoice_date, 'currency', s.currency,
                    'supplier_id', s.supplier_id, 'supplier_label', y.name, 'entered_at', s.created_at, 'mine', s.actor_id=me,
                    'hold_reason', split_part(s.hold_reason, ':', 1), 'can_release', s.actor_id<>me AND s.request IS NOT NULL AND split_part(s.hold_reason, ':', 1)='supplier_invoice_number_similar',
                    'can_withdraw', s.actor_id<>me, 'po_id', o.id, 'order_code', o.order_code,
                    'total', (SELECT trim_scale(sum((l->>'qty')::numeric*(l->>'unit_price')::numeric+(l->>'tax_amount')::numeric))::text FROM jsonb_array_elements(s.request->'invoice_lines') l),
                    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_label', i.name, 'unit', u.unit_code, 'qty', l->>'qty', 'unit_price', l->>'unit_price',
                                 'ordered', trim_scale(pl.qty)::text, 'order_price', trim_scale(pl.unit_price)::text) ORDER BY k), '[]'::jsonb)
                                FROM jsonb_array_elements(s.request->'invoice_lines') WITH ORDINALITY e(l, k) JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=(l->>'po_line_id')::uuid
                                JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=pl.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=pl.uom_id),
                    -- the posted bills of this supplier whose number resembles this one: a release names them. Another legal entity's bill shows its number only
                    'similar', (SELECT coalesce(jsonb_agg(jsonb_build_object('match_id', q.id, 'invoice_number', q.invoice_number, 'invoice_date', q.invoice_date, 'other_entity', q.entity_id<>p_entity)
                                 || CASE WHEN q.entity_id=p_entity THEN jsonb_build_object('total', (SELECT trim_scale(sum(z.qty*z.unit_price+z.tax_amount))::text FROM pur.invoice_match_line z
                                      WHERE z.tenant_id=p_tenant AND z.parent_id=q.id)) ELSE '{}'::jsonb END ORDER BY q.created_at, q.id), '[]'::jsonb)
                                 FROM pur.invoice_match q WHERE q.tenant_id=p_tenant AND q.supplier_id=s.supplier_id AND q.state='MATCHED'
                                  AND api._invoice_number_loose_key(q.invoice_number)=api._invoice_number_loose_key(s.invoice_number)))
                    ORDER BY s.n) FILTER (WHERE s.n<=100), '[]'::jsonb),
            'next_after', CASE WHEN count(*)>100 THEN (array_agg(s.id) FILTER (WHERE s.n=100))[1] END,
            'answered', (SELECT coalesce(jsonb_agg(jsonb_build_object('match_id', d.match_id, 'invoice_number', d.invoice_number, 'supplier_label', d.name, 'decision', d.decision, 'reason', d.reason,
                             'answered_at', d.created_at, 'released_match_id', d.released_match_id) ORDER BY d.created_at DESC, d.id), '[]'::jsonb)
                           FROM (SELECT r.*, m.invoice_number, y2.name FROM pur.invoice_match_resolution r JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.id=r.match_id
                                   JOIN mdm.party y2 ON y2.tenant_id=p_tenant AND y2.id=m.supplier_id
                                  WHERE r.tenant_id=p_tenant AND m.entity_id=p_entity ORDER BY r.created_at DESC, r.id LIMIT 100) d),
            'orders', (SELECT coalesce(jsonb_agg(jsonb_build_object('po_id', d.id, 'order_code', d.order_code, 'supplier_id', d.supplier_id, 'supplier_label', d.name, 'currency', d.currency,
                            'ordered_at', d.created_at) ORDER BY d.n), '[]'::jsonb) FROM billable d WHERE d.n<=200),
            'more_orders', (SELECT count(*)>200 FROM billable)) INTO result
          FROM shown s JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=s.supplier_id
          LEFT JOIN pur.purchase_order o ON o.tenant_id=p_tenant AND o.id=(s.request->>'po_id')::uuid;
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
    -- goods that moved: which, how much, where and when; a delivery also by its order
    UNION ALL SELECT i.id, 'MOVEMENT', y.name, jsonb_build_object('quantity', trim_scale(m.qty)::text, 'unit', u.unit_code, 'direction', CASE WHEN m.to_account_id IS NOT NULL THEN 'IN' ELSE 'OUT' END, 'occurred_at', m.occurred_at,
                'site_label', s.name, 'location_code', l.location_code, 'lot_code', g.lot_code, 'order_code', w.order_code, 'supplier_label', p.name)
                || CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('sent_back', true) ELSE '{}'::jsonb END
                FROM ids i JOIN inv.movement m ON m.tenant_id = p_tenant AND m.id = i.id JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = coalesce(m.to_account_id, m.from_account_id)
                JOIN mdm.item y ON y.tenant_id = p_tenant AND y.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.uom_id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = k.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id LEFT JOIN inv.stock_lot g ON g.tenant_id = p_tenant AND g.id = k.lot_id
                LEFT JOIN pur.supplier_return b ON b.tenant_id = p_tenant AND b.occurrence_id = m.occurrence_id
                LEFT JOIN pur.receipt_evidence e ON e.tenant_id = p_tenant AND (e.occurrence_id = m.occurrence_id OR e.id = b.receipt_id) LEFT JOIN pur.purchase_order w ON w.tenant_id = p_tenant AND w.id = e.po_id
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
    -- a delivery by the number on its paper, and a line of it: what came, what of it is billed and what went back before, in the unit the goods are kept in
    UNION ALL SELECT i.id, 'DELIVERY', convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no', jsonb_build_object('order_code', w.order_code, 'supplier_label', y.name, 'received_at', t.actual_at)
                FROM ids i JOIN pur.receipt_evidence t ON t.tenant_id = p_tenant AND t.id = i.id JOIN pur.purchase_order w ON w.tenant_id = p_tenant AND w.id = t.po_id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = w.supplier_id JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = t.evidence_ref
    UNION ALL SELECT i.id, 'DELIVERY_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'received', trim_scale(t.base_qty)::text, 'unit', u.unit_code, 'returned_before', trim_scale(api._supplier_returned(p_tenant, t.id))::text,
                     'billed', trim_scale(coalesce((SELECT sum(z.base_qty) FROM pur.invoice_receipt_allocation z WHERE z.tenant_id = p_tenant AND z.receipt_line_id = t.id), 0))::text, 'site_label', s.name, 'location_code', l.location_code)
                FROM ids i JOIN pur.receipt_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN pur.purchase_line g ON g.tenant_id = p_tenant AND g.id = t.po_line_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = g.item_id
                JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id JOIN org.location l ON l.tenant_id = p_tenant AND l.id = t.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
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
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at) || CASE WHEN t.direction = 'INFLOW' THEN jsonb_build_object('customer_label', y.name)
                     WHEN t.cash_shift_id IS NOT NULL THEN jsonb_build_object('supplier_label', y.name, 'in_cash', true) WHEN t.party_id IS NOT NULL THEN jsonb_build_object('supplier_label', y.name) ELSE '{}'::jsonb END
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
                JOIN org.site t ON t.tenant_id = p_tenant AND t.id = coalesce((SELECT e.site_id FROM fin.expense_voucher e WHERE e.tenant_id = p_tenant AND e.id = x.id),
                       (SELECT h.site_id FROM pay.tender g JOIN pay.cash_shift h ON h.tenant_id = p_tenant AND h.id = g.cash_shift_id WHERE g.tenant_id = p_tenant AND g.id = x.id), x.id)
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

