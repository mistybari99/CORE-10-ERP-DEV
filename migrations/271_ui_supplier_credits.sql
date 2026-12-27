-- 271 (PROVISIONAL number; lane L4, C10-CONNECT). A supplier's credit note for goods that went back, on the console: C-298 RecognizeSupplierCreditNote (269, #538; Center K-221, not ruled yet).
-- Read only: no table, grant, hold or registry row changes here.
--   * api.ui_supplier_credits (new): one legal entity. The returns that wait for a credit note, each with the bills that asked for those goods, how much of which line, and the amount that fits, so that a person
--     sees before the paper is registered whether the supplier's number is right. For a return and a bill that are named: the amount of exactly the quantities that are said, what of it takes the bill
--     down and what the supplier then owes. The registered papers no credit note used, with the earlier numbers they resemble (K-151). What was asked for and is not carried out yet, with what the
--     command would answer now. The last credit notes, and what of each still waits for a bill.
--   * api.ui_supplier_payment_desk (261), api.ui_supplier_report (265), api._ui_business_figures (197): these expected a payment behind every entry of a supplier. What a supplier owes because of a credit note is counted and
--     offered like money paid ahead, and named by the credit note. supplier_payments has one new kind of row, CREDIT_NOTE. api._ui_business_steps (263): a credit note is no payment, so it does not
--     tick the step "a supplier is paid".
--   * api._ui_involved (265), api._ui_may_finish (265), api._ui_names (270): whose vote does not count, who may finish, and what the approver reads: the return, its lines, the bill and what is
--     open of it, the paper with its number and amount.
--   * api.ui_stock_documents (270), api.ui_supplier_returns (270): goods the supplier credited do not come back by an opposite; a return says how much was credited.
-- K-3: the replaced bodies are checked by hash first. Renumbering: the file name, the '271' in the messages and 269 here. Tests: tests/app-supplier-credits.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_payment_desk(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '0c07762f13e901f22ee74f4f9c825f620d62e36fb774dbdedb039f5a2b9aaed3' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api.ui_supplier_payment_desk (261)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM '8762b019826e76ad62d692439ee960998016d215b6d8b317906d23348fa21ff1' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api.ui_supplier_report (265)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_business_figures(uuid,uuid,uuid)')) IS DISTINCT FROM 'b7231632c1e5b64cd0f7f22c8fdd0525752413a14e06cd96f2df313a1350de25' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api._ui_business_figures (197)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_business_steps(uuid,uuid,uuid,uuid,boolean,jsonb)')) IS DISTINCT FROM '94428bf2a02b6ecc8bfa0c3a1315366fdbcd61332c735f388644458ae62819bd' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api._ui_business_steps (263)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_involved(uuid,text,jsonb)')) IS DISTINCT FROM 'e2a1f1a05f2a24a1e8724f972c4ad942a9c744cf8c61a26ed8e6fc1517bd377a' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api._ui_involved (265)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_may_finish(text,uuid,text,jsonb)')) IS DISTINCT FROM 'd7794645d2d7e62b6a6f42a48a2f4adf3bf599d6275b18262ca36551cdd46e15' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api._ui_may_finish (265)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM '600dae92600c9a9b4d98cceb542627f944cd7bfd9a864e680734f1af54085405' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api._ui_names (270)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM 'db0221ffff9c78054cfd614db28368fb8c81cfbfa5f44c328b29eb0ea189d854' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api.ui_stock_documents (270)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_supplier_returns(text,uuid,uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '0fdad697ed52bbf23d217e88c565e223c9c007fad3559a7f6b7a600ba3487465' THEN
        RAISE EXCEPTION '271 base differs from the reviewed body of api.ui_supplier_returns (270)' USING ERRCODE='55000'; END IF;
END $check$;

-- What the command would answer now to a request that waits, and how it divides. The plan locks the delivery, the number, the account roles and the bill. The block always ends in an exception, which lets those
-- locks go: this is a read of a whole list (249). A variable keeps its value.
CREATE FUNCTION api._ui_supplier_credit_now(p_tenant uuid, p_request uuid, p_document jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; why text;
BEGIN
    BEGIN plan := api._supplier_credit_plan(p_tenant, api._supplier_credit_request(p_document));
        RAISE EXCEPTION 'planned' USING ERRCODE='P0298';
    EXCEPTION WHEN SQLSTATE 'P0298' THEN why := NULL;
        WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN why := CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    PERFORM api._aud_context(p_tenant);
    -- another credit note for goods of the same delivery line went before it: the last hundred-millionth lies elsewhere now
    RETURN jsonb_build_object('why_not', coalesce(why, CASE WHEN plan->>'effect_digest' IS DISTINCT FROM (SELECT x.effect_digest::text FROM pol.effect_subject x WHERE x.tenant_id = p_tenant AND x.request_id = p_request) THEN 'CREDIT_CHANGED' END),
        'bill_takes', plan->>'bill_amount', 'supplier_owes', plan->>'advance_amount');
END $$;
ALTER FUNCTION api._ui_supplier_credit_now(uuid, uuid, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_supplier_credit_now(uuid, uuid, jsonb) FROM PUBLIC;

CREATE FUNCTION api.ui_supplier_credits(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid, p_return uuid, p_bill uuid, p_lines jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; biz uuid; here uuid; ready jsonb := '{}'; a text; can jsonb := '{}'; result jsonb;
        E12 constant numeric := 1000000000000; E8 constant numeric := 100000000;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RecognizeSupplierCreditNote'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the credit notes of suppliers are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF (p_return IS NULL)<>(p_bill IS NULL) OR (p_lines IS NOT NULL AND p_return IS NULL) THEN RAISE EXCEPTION 'invalid supplier credit request' USING ERRCODE='22023'; END IF;
    here := api._entity_scope(p_tenant, p_entity);
    -- what this person may do: register the paper (at the legal entity), ask (at the root, where the approval stands), and write it down (there and at the legal entity)
    FOREACH a IN ARRAY ARRAY['OpenEvidenceIntent','RegisterBankPaymentEvidence','RecognizeSupplierCreditNote'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, here, a); can := can || jsonb_build_object(a, true);
        EXCEPTION WHEN insufficient_privilege THEN can := can || jsonb_build_object(a, false); END;
    END LOOP;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'RecognizeSupplierCreditNote'); can := can || '{"root": true}';
    EXCEPTION WHEN insufficient_privilege THEN can := can || '{"root": false}'; END;
    PERFORM api._aud_context(p_tenant);
    -- a business without an account for what a supplier owes: a credit note above the rest of its bill would have nowhere to go
    FOR biz IN SELECT DISTINCT be.business_id FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.entity_id=p_entity ORDER BY 1 LOOP
        BEGIN PERFORM api._account_role_at(p_tenant, p_entity, biz, 'SUPPLIER_ADVANCE', at); ready := ready || jsonb_build_object(biz::text, true);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN ready := ready || jsonb_build_object(biz::text, false); END;
        PERFORM api._aud_context(p_tenant);
    END LOOP;
    WITH gone AS MATERIALIZED (   -- every line that is back with a supplier of this legal entity and stands
        SELECT y.id, y.line_no, y.receipt_line_id, y.qty, y.base_qty, y.unit_id, y.lot_id, r.id AS return_id, r.created_at, l.line_no AS receipt_line_no, l.location_id, e.occurrence_id, w.supplier_id, p.item_id
          FROM pur.supplier_return r JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.id=r.receipt_id JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=e.po_id AND w.entity_id=p_entity
          JOIN pur.supplier_return_line y ON y.tenant_id=p_tenant AND y.return_id=r.id JOIN pur.receipt_line l ON l.tenant_id=p_tenant AND l.id=y.receipt_line_id JOIN pur.purchase_line p ON p.tenant_id=p_tenant AND p.id=l.po_line_id
         WHERE r.tenant_id=p_tenant AND (p_supplier IS NULL OR w.supplier_id=p_supplier) AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=y.movement_ref)
    ), done AS MATERIALIZED (   -- what credit notes took of these goods
        SELECT g.receipt_line_id, z.return_line_id, z.original_invoice_line_id AS bill_line, z.base_qty, z.net_amount FROM pur.supplier_credit_line z JOIN gone g ON g.id=z.return_line_id WHERE z.tenant_id=p_tenant
    ), asked_for AS MATERIALIZED (   -- the lines of the bills that asked for them
        SELECT x.receipt_line_id, i.id AS bill_line, i.line_no AS bill_line_no, m.id AS bill_id, sum(x.base_qty) AS qty
          FROM pur.invoice_receipt_allocation x JOIN pur.invoice_match_line i ON i.tenant_id=p_tenant AND i.id=x.invoice_line_id JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.id=i.parent_id AND m.state='MATCHED'
         WHERE x.tenant_id=p_tenant AND x.receipt_line_id IN (SELECT g.receipt_line_id FROM gone g) GROUP BY 1,2,3,4
    ), came AS MATERIALIZED (   -- each line of a delivery: what came and for how much, and what of the goods that went back was billed and is not credited yet
        SELECT k.*, m.qty AS received, c.base_value AS worth, k.back+b.qty-m.qty-k.credited AS owed
          FROM (SELECT g.receipt_line_id, g.occurrence_id, g.receipt_line_no, sum(g.base_qty) AS back, coalesce((SELECT sum(d.base_qty) FROM done d WHERE d.receipt_line_id=g.receipt_line_id), 0) AS credited,
                       coalesce((SELECT sum(d.net_amount) FROM done d WHERE d.receipt_line_id=g.receipt_line_id), 0) AS credited_value FROM gone g GROUP BY 1,2,3) k
          JOIN inv.movement m ON m.tenant_id=p_tenant AND m.occurrence_id=k.occurrence_id AND m.movement_slot='pur.receipt_line:'||k.receipt_line_no JOIN fin.cost_layer c ON c.tenant_id=p_tenant AND c.movement_id=m.id
          CROSS JOIN LATERAL (SELECT coalesce(sum(x.base_qty), 0) AS qty FROM pur.invoice_receipt_allocation x WHERE x.tenant_id=p_tenant AND x.receipt_line_id=k.receipt_line_id) b
    ), waits AS (   -- of which returned line: goods that went back before their bill were never billed, so what is owed belongs to the newest returns
        SELECT g.*, greatest(least(g.rest, k.owed-coalesce(sum(g.rest) OVER (PARTITION BY g.receipt_line_id ORDER BY g.created_at DESC, g.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)), 0) AS owed
          FROM (SELECT y.*, y.base_qty-coalesce((SELECT sum(d.base_qty) FROM done d WHERE d.return_line_id=y.id), 0) AS rest FROM gone y) g JOIN came k ON k.receipt_line_id=g.receipt_line_id AND k.worth>0   -- goods that cost nothing leave nothing to credit
    ), fits AS MATERIALIZED (   -- how much of a returned line a credit note for this bill can cover, in the unit it went back in
        SELECT q.*, trunc(q.base*q.qty/q.base_qty, 12) AS most FROM (
            SELECT w.*, b.bill_line, b.bill_line_no, b.bill_id, greatest(least(b.rest, w.owed-coalesce(sum(b.rest) OVER (PARTITION BY w.id, b.bill_id ORDER BY b.bill_line_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)), 0) AS base
              FROM waits w JOIN (SELECT f.*, f.qty-coalesce((SELECT sum(d.base_qty) FROM done d WHERE d.bill_line=f.bill_line AND d.receipt_line_id=f.receipt_line_id), 0) AS rest FROM asked_for f) b ON b.receipt_line_id=w.receipt_line_id WHERE w.owed>0) q
         WHERE q.base>0
    ), listed AS MATERIALIZED (SELECT x.return_id, row_number() OVER (ORDER BY x.created_at, x.return_id) AS n FROM (SELECT DISTINCT f.return_id, f.created_at FROM fits f) x
    ), picks AS (   -- all of it, of the returns that are shown; and for the return and the bill that are named, what the reader says
        SELECT false AS said, f.*, f.most AS pick FROM fits f JOIN listed l ON l.return_id=f.return_id AND l.n<=200
        UNION ALL SELECT true, f.*, CASE WHEN p_lines IS NULL THEN f.most ELSE (SELECT sum((z->>'qty')::numeric) FROM jsonb_array_elements(p_lines) z WHERE (z->>'return_line_id')::uuid=f.id AND (z->>'original_invoice_line_id')::uuid=f.bill_line) END
          FROM fits f WHERE f.return_id=p_return AND f.bill_id=p_bill
    ), priced AS MATERIALIZED (   -- the price is that of the bill, half-up at 8 places over everything credited of the delivery line, as the command counts it
        SELECT p.*, coalesce(div(2*k.worth*(k.credited+p.upto)*E8+k.received, 2*k.received)*0.00000001, 0)
                    - CASE WHEN p.upto=p.now THEN k.credited_value ELSE div(2*k.worth*(k.credited+p.upto-p.now)*E8+k.received, 2*k.received)*0.00000001 END AS amount
          FROM (SELECT x.*, sum(x.now) OVER (PARTITION BY x.said, x.id, x.bill_id ORDER BY x.bill_line_no) AS upto FROM (SELECT z.*, trunc(z.pick*z.base_qty/z.qty, 12) AS now FROM picks z WHERE z.pick>0) x) p
          JOIN came k ON k.receipt_line_id=p.receipt_line_id
    ), pairs AS MATERIALIZED (   -- a return with a bill: one credit note is for one of each
        SELECT t.*, i.open, least(i.open, t.amount) AS takes, t.amount-least(i.open, t.amount) AS owes,
               CASE WHEN t.amount>i.open AND NOT coalesce((ready->>t.business_id::text)::boolean, false) THEN 'ACCOUNT_ROLE_UNASSIGNED' END AS why
          FROM (SELECT p.said, p.return_id, p.bill_id, s.business_id, s.id AS site_id, sum(p.amount) AS amount, bool_or(p.now>p.base) AS over, bool_or(mod(p.pick*p.base_qty*E12, p.qty)<>0) AS inexact, bool_or(p.amount<=0) AS nothing
                  FROM priced p JOIN org.location o ON o.tenant_id=p_tenant AND o.id=p.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id GROUP BY 1,2,3,4,5) t
          CROSS JOIN LATERAL (SELECT z.original_amount-coalesce((SELECT sum(CASE WHEN u.original_allocation_id IS NULL THEN u.amount ELSE -u.amount END) FROM fin.open_item_allocation u WHERE u.tenant_id=p_tenant AND u.open_item_id=z.id), 0) AS open
                 FROM pur.invoice_match m JOIN fin.journal j ON j.tenant_id=p_tenant AND j.occurrence_id=m.occurrence_id JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.journal_id=j.id AND l.credit_base>0 AND l.business_id=t.business_id AND l.site_id=t.site_id
                 JOIN fin.open_item z ON z.tenant_id=p_tenant AND z.journal_line_id=l.id WHERE m.tenant_id=p_tenant AND m.id=t.bill_id) i
    ), notes AS MATERIALIZED (SELECT c.*, row_number() OVER (ORDER BY c.posted_at DESC, c.id) AS n FROM pur.supplier_credit_note c WHERE c.tenant_id=p_tenant AND c.entity_id=p_entity AND (p_supplier IS NULL OR c.supplier_id=p_supplier)
         ORDER BY c.posted_at DESC, c.id LIMIT 101
    ), asked AS MATERIALIZED (SELECT k.*, (k.document->>'supplier_return_id')::uuid AS return_id, (k.document->>'original_supplier_document_id')::uuid AS bill_id FROM api._ui_open_requests(p_subject, p_tenant, 'RecognizeSupplierCreditNote') k
    ), about AS MATERIALIZED (   -- a return as people know it: the paper that went with it, the delivery, the supplier, the shop
        SELECT r.id, jsonb_build_object('supplier_return_id', r.id, 'sheet_no', r.sheet_no, 'reason', r.reason, 'returned_at', r.created_at, 'note_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no', 'order_code', w.order_code,
                 'supplier_id', w.supplier_id, 'supplier_label', y.name, 'received_at', e.actual_at, 'business_id', g.business_id, 'business_label', g.business_name, 'site_id', g.site_id, 'site_label', g.site_name) AS facts
          FROM pur.supplier_return r JOIN pur.receipt_evidence e ON e.tenant_id=p_tenant AND e.id=r.receipt_id JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=e.po_id AND w.entity_id=p_entity AND (p_supplier IS NULL OR w.supplier_id=p_supplier)
          JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=w.supplier_id JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=e.evidence_ref
          CROSS JOIN LATERAL (SELECT s.id AS site_id, s.name AS site_name, s.business_id, b.name AS business_name FROM pur.supplier_return_line z JOIN pur.receipt_line l ON l.tenant_id=p_tenant AND l.id=z.receipt_line_id
                 JOIN org.location o ON o.tenant_id=p_tenant AND o.id=l.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=s.business_id
                WHERE z.tenant_id=p_tenant AND z.return_id=r.id ORDER BY z.line_no LIMIT 1) g   -- one return is of one shop
         WHERE r.tenant_id=p_tenant AND (r.id=p_return OR r.id IN (SELECT l.return_id FROM listed l WHERE l.n<=200 UNION ALL SELECT c.return_id FROM notes c UNION ALL SELECT k.return_id FROM asked k))
    ), bills AS MATERIALIZED (SELECT m.id, jsonb_build_object('bill_id', m.id, 'bill_number', m.invoice_number, 'bill_date', m.invoice_date, 'currency', m.currency) AS facts FROM pur.invoice_match m WHERE m.tenant_id=p_tenant AND m.entity_id=p_entity
           AND (m.id=p_bill OR m.id IN (SELECT p.bill_id FROM pairs p UNION ALL SELECT c.original_supplier_document_ref FROM notes c UNION ALL SELECT k.bill_id FROM asked k))
    ), rows AS (   -- a return with a bill, line by line. 'most' and 'qty' are in the unit the goods went back in
        SELECT p.said, p.return_id, p.bill_id, b.facts || jsonb_build_object('open', trim_scale(p.open)::text, 'amount', trim_scale(p.amount)::text, 'bill_takes', trim_scale(p.takes)::text, 'supplier_owes', trim_scale(p.owes)::text,
                 'why_not', CASE WHEN p.said AND EXISTS (SELECT FROM jsonb_array_elements(p_lines) q WHERE NOT EXISTS (SELECT FROM fits f WHERE f.return_id=p.return_id AND f.bill_id=p.bill_id AND f.id=(q->>'return_line_id')::uuid
                                                AND f.bill_line=(q->>'original_invoice_line_id')::uuid)) THEN 'supplier_credit_line_unknown' WHEN p.over THEN 'supplier_credit_over_returned' WHEN p.inexact THEN 'supplier_credit_qty_inexact' WHEN p.nothing THEN 'SUPPLIER_CREDIT_ZERO_VALUE_HELD' ELSE p.why END,
                 -- the part of the request that is not on the paper, as the command takes it
                 'request', (SELECT jsonb_build_object('supplier_return_id', p.return_id, 'original_supplier_document_id', p.bill_id, 'amount', trim_scale(p.amount)::text, 'currency', b.facts->>'currency',
                                'credit_lines', jsonb_agg(jsonb_build_object('return_line_id', z.id, 'original_invoice_line_id', z.bill_line, 'qty', trim_scale(z.pick)::text) ORDER BY z.line_no, z.bill_line_no))
                               FROM priced z WHERE z.said=p.said AND z.return_id=p.return_id AND z.bill_id=p.bill_id),
                 'lines', (SELECT jsonb_agg(jsonb_build_object('return_line_id', z.id, 'original_invoice_line_id', z.bill_line, 'item_id', z.item_id, 'item_label', i.name, 'lot_code', g.lot_code, 'unit', u.unit_code, 'returned', trim_scale(z.qty)::text,
                                 'most', trim_scale(z.most)::text, 'qty', trim_scale(z.pick)::text, 'amount', trim_scale(z.amount)::text) ORDER BY z.line_no, z.bill_line_no)
                             FROM priced z JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.unit_id LEFT JOIN inv.stock_lot g ON g.tenant_id=p_tenant AND g.id=z.lot_id
                            WHERE z.said=p.said AND z.return_id=p.return_id AND z.bill_id=p.bill_id)) AS row FROM pairs p JOIN bills b ON b.id=p.bill_id
    )
    SELECT jsonb_build_object('as_of', at, 'entity_id', p_entity, 'supplier_id', p_supplier,
        'may', jsonb_build_object('register', (can->>'OpenEvidenceIntent')::boolean AND (can->>'RegisterBankPaymentEvidence')::boolean, 'ask', (can->>'root')::boolean, 'record', (can->>'root')::boolean AND (can->>'RecognizeSupplierCreditNote')::boolean),
        -- goods that were billed, went back and are not credited yet, the oldest first. 'amount' is what a credit note over all of it says, 'why_not' what stands against it
        'rows', (SELECT coalesce(jsonb_agg(a.facts || jsonb_build_object('bills', (SELECT jsonb_agg(z.row ORDER BY z.row->>'bill_date', z.bill_id) FROM rows z WHERE NOT z.said AND z.return_id=l.return_id)) ORDER BY l.n), '[]'::jsonb)
                   FROM listed l JOIN about a ON a.id=l.return_id WHERE l.n<=200),
        'more_rows', (SELECT count(*)>200 FROM listed),
        -- the return and the bill that are named, with the quantities that are said: the amount the command takes. NULL when nothing of that return is left for that bill, or no quantity was said
        'credit', (SELECT a.facts || z.row FROM rows z JOIN about a ON a.id=z.return_id WHERE z.said),
        -- the supplier's papers that no credit note used, the newest 200. 'similar': earlier credit notes with a number like it, which the request has to name as other ones; the very same number is refused
        'papers', (WITH filed AS MATERIALIZED (SELECT v.artifact_id, f.created_at, x.doc, (x.doc->>'supplier_id')::uuid AS supplier_id, api._invoice_number_loose_key(x.doc->>'supplier_credit_number') AS loose, api._invoice_number_key(x.doc->>'supplier_credit_number') AS exact
                              FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                             CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) x WHERE v.tenant_id=p_tenant AND v.kind='SUPPLIER_CREDIT_NOTE' AND v.scope_id=here AND (p_supplier IS NULL OR (x.doc->>'supplier_id')::uuid=p_supplier)
                              AND NOT EXISTS (SELECT FROM pur.supplier_credit_note c WHERE c.tenant_id=p_tenant AND c.evidence_id=v.artifact_id) ORDER BY f.created_at DESC, v.artifact_id LIMIT 200),
                        -- the keys of the numbers are made once for each credit note: an index on them does not serve under row security, and once for each paper would be once too often
                        known AS MATERIALIZED (SELECT c.id, c.supplier_id, c.supplier_credit_number, c.actual_at, c.posted_at, c.amount, c.currency, api._invoice_number_loose_key(c.supplier_credit_number) AS loose, api._invoice_number_key(c.supplier_credit_number) AS exact
                              FROM pur.supplier_credit_note c WHERE c.tenant_id=p_tenant AND c.entity_id=p_entity AND c.supplier_id IN (SELECT q.supplier_id FROM filed q))
                   SELECT coalesce(jsonb_agg(jsonb_build_object('paper_id', d.artifact_id, 'registered_at', d.created_at, 'supplier_id', d.supplier_id, 'supplier_label', y.name, 'credit_number', d.doc->'supplier_credit_number', 'amount', d.doc->'amount',
                           'currency', d.doc->'currency', 'actual_at', d.doc->'actual_at', 'similar', s.rows, 'why_not', CASE WHEN s.same THEN 'supplier_credit_duplicate' END) ORDER BY d.created_at DESC, d.artifact_id), '[]'::jsonb)
                     FROM filed d LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=d.supplier_id
                     CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_credit_id', c.id, 'credit_number', c.supplier_credit_number, 'credited_at', c.actual_at, 'amount', trim_scale(c.amount)::text, 'currency', c.currency) ORDER BY c.posted_at, c.id), '[]'::jsonb) AS rows,
                                   coalesce(bool_or(c.exact=d.exact), false) AS same
                             FROM known c WHERE c.supplier_id=d.supplier_id AND c.loose=d.loose) s),
        -- asked for and not carried out yet. 'why_not' is what the command would answer now; how it divides between the bill and what the supplier owes moves with every payment
        'requests', (SELECT coalesce(jsonb_agg(a.facts || b.facts || jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until, 'can_finish', k.can_finish AND NOT z.void AND z.now->>'why_not' IS NULL,
                       'vote_not_counted', z.void, 'credit_number', k.document->'supplier_credit_number', 'amount', k.document->'amount', 'request', k.document) || z.now ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                       FROM asked k JOIN about a ON a.id=k.return_id JOIN bills b ON b.id=k.bill_id
                      CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'RecognizeSupplierCreditNote', k.document) AS void, api._ui_supplier_credit_now(p_tenant, k.request_id, k.document) AS now) z),
        -- the last hundred credit notes. 'still_owed': what of it the supplier still owes, to be used for a later bill
        'credited', (SELECT coalesce(jsonb_agg(a.facts || b.facts || jsonb_build_object('supplier_credit_id', c.id, 'credit_number', c.supplier_credit_number, 'paper_id', c.evidence_id, 'credited_at', c.actual_at, 'posted_at', c.posted_at, 'amount', trim_scale(c.amount)::text,
                       'bill_took', trim_scale(c.bill_amount)::text, 'supplier_owed', trim_scale(c.advance_amount)::text, 'still_owed', trim_scale(c.advance_amount-coalesce((SELECT sum(CASE WHEN u.original_allocation_id IS NULL THEN u.amount ELSE -u.amount END)
                             FROM fin.open_item_allocation u WHERE u.tenant_id=p_tenant AND u.open_item_id=c.advance_open_item_id), 0))::text,
                       'lines', (SELECT jsonb_agg(jsonb_build_object('return_line_id', z.return_line_id, 'item_label', i.name, 'lot_code', g.lot_code, 'qty', trim_scale(z.qty)::text, 'unit', u.unit_code, 'amount', trim_scale(z.net_amount)::text) ORDER BY z.line_no)
                             FROM pur.supplier_credit_line z JOIN pur.supplier_return_line y ON y.tenant_id=p_tenant AND y.id=z.return_line_id JOIN pur.receipt_line l ON l.tenant_id=p_tenant AND l.id=y.receipt_line_id JOIN pur.purchase_line p ON p.tenant_id=p_tenant AND p.id=l.po_line_id
                             JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=p.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=y.unit_id LEFT JOIN inv.stock_lot g ON g.tenant_id=p_tenant AND g.id=y.lot_id WHERE z.tenant_id=p_tenant AND z.credit_id=c.id)) ORDER BY c.n), '[]'::jsonb)
                       FROM notes c JOIN about a ON a.id=c.return_id JOIN bills b ON b.id=c.original_supplier_document_ref WHERE c.n<=100),
        'more_credited', (SELECT count(*)>100 FROM notes)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_supplier_credits(text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_supplier_credits(text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_supplier_credits(text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api.ui_supplier_payment_desk(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RecordManualBankTender','AllocateOpenItem'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at, x.business_id, x.site_id, x.credit_base>0 AS is_bill
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
         WHERE i.tenant_id=p_tenant AND i.entity_id=p_entity
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL)   -- 172: taken back, so not owed
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND (j.effect_slot ~ '^pay[.]advance(:|$)' OR j.effect_slot='pur.supplier_credit_advance')))
    ), used AS (
        SELECT o.open_item_id, sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant GROUP BY o.open_item_id
    ), standing AS MATERIALIZED (
        SELECT i.*, i.original_amount-coalesce(u.net, 0) AS still, b.name AS business_name, s.name AS site_name
          FROM items i LEFT JOIN used u ON u.open_item_id=i.id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=i.business_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=i.site_id
         WHERE i.original_amount<>coalesce(u.net, 0)
    ), bills AS (
        SELECT t.*, m.invoice_number, m.invoice_date, v.description, row_number() OVER (ORDER BY t.due_date, t.posted_at, t.id) AS n
          FROM standing t LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=t.occurrence_id AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=t.occurrence_id WHERE t.is_bill AND t.party_id=p_supplier
    ), ahead AS (   -- an advance by where it came from: a payment itself, a paid bill that was taken back, or what a supplier's credit note left over
        SELECT coalesce(g.id, r.tender_id) AS tender_id, n.id AS credit_id, t.business_id, t.business_name, t.site_id, t.site_name, t.currency, sum(t.still) AS still
          FROM standing t LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.occurrence_id=t.occurrence_id
          LEFT JOIN (SELECT o.occurrence_id, min(o.tender_id::text)::uuid AS tender_id FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.original_allocation_id IS NOT NULL GROUP BY o.occurrence_id) r
                 ON r.occurrence_id=t.occurrence_id
          LEFT JOIN pur.supplier_credit_note n ON n.tenant_id=p_tenant AND n.advance_open_item_id=t.id
         WHERE NOT t.is_bill AND t.party_id=p_supplier GROUP BY 1,2,3,4,5,6,7
    ), entered AS (   -- who entered each bill, the rule of api._bills_entered_by (163) for all of them at once
        SELECT b.id, coalesce(r.entered_by, o.actor_id) AS who FROM bills b JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=b.occurrence_id
          LEFT JOIN pur.invoice_match_resolution r ON r.tenant_id=p_tenant AND r.occurrence_id=b.occurrence_id WHERE b.n<=1000
    ), agreed AS (SELECT DISTINCT h.tender_id, h.credit_id, CASE WHEN h.credit_id IS NULL THEN api._payment_approved_by(p_tenant, h.tender_id) ELSE api._supplier_credit_approved_by(p_tenant, h.credit_id) END AS who FROM ahead h)
    SELECT jsonb_build_object('entity_id', p_entity, 'supplier_id', p_supplier,
        -- every supplier who is owed something, or who holds money paid ahead: two amounts, never one net amount
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', z.party_id, 'supplier_label', z.name, 'currency', z.currency, 'owed', trim_scale(z.owed)::text, 'bills', z.bills,
                    'first_due', z.first_due, 'paid_ahead', trim_scale(z.paid_ahead)::text) ORDER BY z.first_due, z.name, z.party_id, z.currency), '[]'::jsonb)
                   FROM (SELECT t.party_id, y.name, t.currency, coalesce(sum(t.still) FILTER (WHERE t.is_bill), 0) AS owed, count(*) FILTER (WHERE t.is_bill) AS bills,
                                min(t.due_date) FILTER (WHERE t.is_bill) AS first_due, coalesce(sum(t.still) FILTER (WHERE NOT t.is_bill), 0) AS paid_ahead
                           FROM standing t JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=t.party_id GROUP BY t.party_id, y.name, t.currency) z),
        -- a payment names at most 1000 bills: the ones due first
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'description', b.description, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'posted_at', b.posted_at,
                    'business_id', b.business_id, 'business_label', b.business_name, 'site_id', b.site_id, 'site_label', b.site_name, 'currency', b.currency, 'amount', trim_scale(b.original_amount)::text,
                    'open', trim_scale(b.still)::text) ORDER BY b.n), '[]'::jsonb) FROM bills b WHERE b.n<=1000),
        'more_bills', (SELECT count(*)>1000 FROM bills),
        'advances', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', h.tender_id, 'bank_reference', g.external_ref, 'in_cash', g.cash_shift_id IS NOT NULL, 'paid_at', g.actual_at,
                    -- owed because of a credit note: it is named in place of a payment, and used the same way
                    'supplier_credit_id', h.credit_id, 'credit_number', n.supplier_credit_number, 'credited_at', n.actual_at, 'business_id', h.business_id,
                    'business_label', h.business_name, 'site_id', h.site_id, 'site_label', h.site_name, 'currency', h.currency, 'open', trim_scale(h.still)::text,
                    -- the bills whose clerk agreed to this payment: it never pays them (163)
                    'not_for', (SELECT coalesce(jsonb_agg(e.id ORDER BY e.id), '[]'::jsonb) FROM entered e JOIN agreed c ON c.tender_id=h.tender_id OR c.credit_id=h.credit_id WHERE c.who IS NULL OR e.who = ANY (c.who)))
                    ORDER BY coalesce(g.actual_at, n.actual_at), coalesce(h.tender_id, h.credit_id), h.site_id), '[]'::jsonb)
                   FROM ahead h LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.id=h.tender_id LEFT JOIN pur.supplier_credit_note n ON n.tenant_id=p_tenant AND n.id=h.credit_id WHERE coalesce(g.id, n.id) IS NOT NULL),
        'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                    ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=p_entity AND b.state='ACTIVE'),
        -- a payment that names no bill is on account: for one shop, to somebody the register knows as a supplier
        'shops', (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', s.id, 'site_label', s.name, 'business_id', b.id, 'business_label', b.name) ORDER BY b.name, s.name, s.id), '[]'::jsonb)
                   FROM org.site s JOIN org.business b ON b.tenant_id=p_tenant AND b.id=s.business_id
                   JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.entity_id=p_entity AND be.association_period @> statement_timestamp()
                  WHERE s.tenant_id=p_tenant AND org.site_state(p_tenant, s.id, statement_timestamp()) IN ('ACTIVE','PAUSED')),
        'suppliers', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', y.id, 'supplier_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                   FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE' AND EXISTS (SELECT FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id
                            AND r.role_key='supplier' AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
                            AND r.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, p_entity))) ORDER BY p.name, p.id LIMIT 1000) y),
        -- the bank's documents that no payment has used yet
        'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('evidence_id', v.artifact_id, 'registered_at', f.created_at) || (d.doc-'schema'-'label') ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                   FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                   JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=p_entity
                   CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                  WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
        -- asked for and not carried out yet; a payment whose bank document was used since is not open any more
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', k.action_key, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                    'can_finish', k.can_finish AND NOT z.void AND NOT z.never, 'vote_not_counted', z.void, 'supplier_id', k.party_id, 'supplier_label', y.name)
                    || CASE k.action_key WHEN 'RecordManualBankTender' THEN jsonb_build_object('payment', k.document-'direction') ELSE jsonb_build_object('use', k.document, 'payment_not_for_bill', z.never) END
                    ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM (SELECT 'RecordManualBankTender' AS action_key, q.*, (q.document->>'party_id')::uuid AS party_id FROM api._ui_open_requests(p_subject, p_tenant, 'RecordManualBankTender') q
                           JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(q.document->>'bank_account_id')::uuid AND b.entity_id=p_entity
                          WHERE NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=(q.document->>'evidence_id')::uuid)
                         UNION ALL
                         SELECT 'AllocateOpenItem', q.*, i.party_id FROM api._ui_open_requests(p_subject, p_tenant, 'AllocateOpenItem') q
                           JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=(q.document->>'open_item_id')::uuid AND i.entity_id=p_entity) k
                   JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=k.party_id
                   -- approved with a vote that does not count: ask again. The bill's clerk agreed to the payment itself: only another payment helps
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, k.action_key, k.document) AS void, k.action_key='AllocateOpenItem'
                       AND coalesce(CASE WHEN k.document ? 'supplier_credit_id' THEN api._supplier_credit_approved_by(p_tenant, (k.document->>'supplier_credit_id')::uuid) ELSE api._payment_approved_by(p_tenant, (k.document->>'tender_id')::uuid) END
                           && api._bills_entered_by(p_tenant, ARRAY[(k.document->>'open_item_id')::uuid]), true) AS never) z
                  WHERE p_supplier IS NULL OR k.party_id=p_supplier)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    place iam.scope_registry;
    is_owner boolean;
    proved boolean := false;
    enters boolean := false;
    only_entity uuid;
    action text;
    at_shop boolean;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    IF NOT is_owner THEN
        -- at a shop AllocateOpenItem is for a customer's advance (190): it opens no supplier's account
        PERFORM api._aud_context(p_tenant);
        at_shop := EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='SITE');
        PERFORM set_config('c10.aud_tenant','',true);
        FOREACH action IN ARRAY ARRAY['MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','PostJournal'] LOOP
            CONTINUE WHEN action='AllocateOpenItem' AND at_shop;
            BEGIN
                PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,action);
                proved := true;
                enters := action<>'PostJournal';
                EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL;
            END;
        END LOOP;
        IF NOT proved THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
     WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('supplier_bills','supplier_payables','supplier_payments') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier accounts are read only inside a live synthetic isolation context' USING ERRCODE='55000';
    END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid supplier report request' USING ERRCODE='22023';
    END IF;
    -- A catalog probe names no business. It proves authority and reads no account.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope, or the legal entity they enter bills and payments for.
    IF NOT is_owner AND NOT (enters AND place.scope_kind='ENTITY' AND EXISTS (SELECT FROM org.business_entity be
                                  WHERE be.tenant_id=p_tenant AND be.entity_id=place.entity_id AND be.business_id=p_business)) AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- The selected business and site must be this tenant's and lie under the selected scope.
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- One statement, one snapshot.
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.entity_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at,
               x.site_id, s.name AS site_name, x.credit_base>0 AS is_bill,
               -- 172: taken back since, as the books stood then: neither a bill nor owed
               EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL AND g.created_at<=as_of_time) AS taken_back
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=i.tenant_id AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=x.tenant_id AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=x.tenant_id AND j.id=x.journal_id
          JOIN org.site s ON s.tenant_id=x.tenant_id AND s.id=x.site_id
         WHERE i.tenant_id=p_tenant AND i.created_at<=as_of_time AND x.business_id=p_business AND (p_site IS NULL OR x.site_id=p_site)
           AND (only_entity IS NULL OR i.entity_id=only_entity)
           -- what is owed to a supplier, or paid to him ahead; a customer's debt is another report
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND (j.effect_slot ~ '^pay[.]advance(:|$)' OR j.effect_slot='pur.supplier_credit_advance')))
    ), settled AS MATERIALIZED (
        SELECT o.id, o.open_item_id, o.tender_id, o.supplier_credit_id, o.occurrence_id, o.allocation_slot, o.amount, o.original_allocation_id,
               CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END AS net
          FROM fin.open_item_allocation o JOIN items i ON i.id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text||CASE WHEN taken_back THEN ':taken_back' ELSE '' END,',' ORDER BY id) FROM items),(SELECT string_agg(id::text,',' ORDER BY id) FROM settled))::text,'UTF8')),'hex') AS fingerprint
    ), balances AS (
        SELECT i.*, coalesce(o.paid,0) AS paid FROM items i LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY open_item_id) o ON o.open_item_id=i.id
    ), listed AS (
        -- bills: every bill with what was paid on it; payables: what still stands, bills and advances
        SELECT CASE WHEN b.is_bill THEN 'BILL' ELSE 'ADVANCE' END AS kind, b.id, b.party_id, b.entity_id, b.site_id, b.site_name, b.currency,
               b.occurrence_id AS bill_occurrence, CASE WHEN NOT b.is_bill THEN coalesce(
                 (SELECT g.id FROM pay.tender g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id),
                 (SELECT min(g.tender_id::text)::uuid FROM fin.open_item_allocation g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id AND g.original_allocation_id IS NOT NULL)) END AS tender_id,
               CASE WHEN NOT b.is_bill THEN (SELECT n.id FROM pur.supplier_credit_note n WHERE n.tenant_id=p_tenant AND n.advance_open_item_id=b.id) END AS credit_id,
               b.due_date, b.posted_at AS at, b.original_amount AS amount, b.paid,
               NULL::uuid AS reverses
          FROM balances b WHERE NOT b.taken_back AND ((p_report='supplier_bills' AND b.is_bill) OR (p_report='supplier_payables' AND b.original_amount<>b.paid))
        UNION ALL
        -- payments: one row per bill a payment paid, one per reversal of such a row, and what a payment left over as an advance. A credit note is no payment, but it stands on the same account: CREDIT_NOTE is
        -- what it took off a bill, and what it left over is an ADVANCE like that of a payment
        SELECT CASE WHEN o.original_allocation_id IS NOT NULL THEN 'REVERSAL' WHEN o.allocation_slot LIKE 'pay.advance_use:%' THEN 'ADVANCE_USED' WHEN o.supplier_credit_id IS NOT NULL THEN 'CREDIT_NOTE' ELSE 'PAYMENT' END, o.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency,
               i.occurrence_id, o.tender_id, o.supplier_credit_id, NULL, (SELECT g.posted_at FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.entity_id=i.entity_id
                 AND g.occurrence_id=o.occurrence_id AND g.effect_slot=o.allocation_slot), o.amount, NULL, o.original_allocation_id
          FROM settled o JOIN items i ON i.id=o.open_item_id WHERE p_report='supplier_payments' AND i.is_bill   -- the advance's own side of a use is not a payment
        UNION ALL
        SELECT 'ADVANCE', i.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency, NULL, t.id, n.id, NULL, i.posted_at, i.original_amount, NULL, NULL
          FROM items i LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.occurrence_id=i.occurrence_id LEFT JOIN pur.supplier_credit_note n ON n.tenant_id=p_tenant AND n.advance_open_item_id=i.id
         WHERE p_report='supplier_payments' AND coalesce(t.id, n.id) IS NOT NULL   -- a bill has no tender on its occurrence, and neither has a reversal: its advance is no new money
    ), numbered AS (
        SELECT l.*, p.name AS supplier, e.legal_name, m.invoice_number, m.invoice_date, v.description, t.external_ref, t.cash_shift_id IS NOT NULL AS in_cash, c.supplier_credit_number,
               row_number() OVER (ORDER BY CASE WHEN p_report='supplier_payments' THEN l.at END DESC, p.name, l.party_id, l.due_date, l.at, l.id) AS n
          FROM listed l
          JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=l.party_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=l.entity_id
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=l.bill_occurrence AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=l.bill_occurrence
          LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=l.tender_id
          LEFT JOIN pur.supplier_credit_note c ON c.tenant_id=p_tenant AND c.id=l.credit_id
    )
    SELECT jsonb_build_object('as_of',as_of_time,'page',p_page,'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*) FROM numbered)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*) FROM numbered)<=500,
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('id',id,'kind',kind,'business_id',p_business,'site_id',site_id,'site_label',site_name,'supplier_id',party_id,'supplier_label',supplier,
            'entity_id',entity_id,'entity_label',legal_name,'tender_id',tender_id,'supplier_credit_id',credit_id,'credit_number',supplier_credit_number,'currency',currency,'amount',amount::text)
          || CASE WHEN p_report='supplier_payments' THEN jsonb_build_object('paid_at',at,'bank_reference',external_ref,'in_cash',in_cash,'bill_number',invoice_number,'description',description,'reverses_id',reverses,
               -- the whole payment was taken back since, as the books stood then: whether its money came back or it was written wrong
               'taken_back',(SELECT jsonb_build_object('case', z.reversal_case, 'at', z.actual_at, 'reason', z.reason) FROM pay.supplier_payment_reversal z WHERE z.tenant_id=p_tenant AND z.payment_tender_id=numbered.tender_id AND z.created_at<=as_of_time))
             ELSE jsonb_build_object('bill_number',invoice_number,'description',description,'bill_date',invoice_date,'due_date',due_date,'posted_at',at,'paid',paid::numeric(38,8)::text,
               'open',(amount-paid)::numeric(38,8)::text,'state',CASE WHEN paid=0 THEN 'OPEN' WHEN paid=amount THEN 'CLEARED' ELSE 'PARTIAL' END) END
          ORDER BY n),'[]'::jsonb))
      INTO result
      FROM numbered WHERE n>p_page::bigint*500 AND n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api._ui_business_figures(p_tenant uuid, p_business uuid, p_entity uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
    WITH accounts AS MATERIALIZED (   -- the stock of the reports (125): available, with an owner on paper, at any site of the business
        SELECT a.id, e.base_currency FROM inv.stock_account a JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id
          JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=a.title_entity_id
         WHERE a.tenant_id=p_tenant AND s.business_id=p_business AND a.status='AVAILABLE'
    ), stock AS (
        SELECT v.base_currency, sum(v.sign*c.base_value) AS value
          FROM (SELECT x.base_currency, m.id, 1 AS sign FROM inv.movement m JOIN accounts x ON x.id=m.to_account_id WHERE m.tenant_id=p_tenant
                UNION ALL SELECT x.base_currency, m.id, -1 FROM inv.movement m JOIN accounts x ON x.id=m.from_account_id WHERE m.tenant_id=p_tenant) v
          JOIN fin.cost_layer c ON c.tenant_id=p_tenant AND c.movement_id=v.id GROUP BY v.base_currency
    ), items AS MATERIALIZED (        -- what is owed to a supplier, or paid to him ahead (172); what a customer paid ahead is not (189)
        SELECT i.id, i.original_amount, i.currency, x.credit_base>0 AS is_bill
          FROM fin.open_item i JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
         WHERE i.tenant_id=p_tenant AND x.business_id=p_business
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL)
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND (j.effect_slot ~ '^pay[.]advance(:|$)' OR j.effect_slot='pur.supplier_credit_advance')))
    ), used AS (
        SELECT o.open_item_id, sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant GROUP BY o.open_item_id
    ), standing AS (
        SELECT i.is_bill, i.currency, i.original_amount-coalesce(u.net, 0) AS still FROM items i LEFT JOIN used u ON u.open_item_id=i.id WHERE i.original_amount<>coalesce(u.net, 0)
    ), orders AS MATERIALIZED (
        SELECT o.id, o.state, o.currency::text AS currency FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('ORDERED','PART_RECEIVED')
    )
    SELECT jsonb_build_object(
        'stock', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', s.base_currency, 'value', trim_scale(s.value)::text) ORDER BY s.base_currency), '[]'::jsonb) FROM stock s),
        'owed', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', z.currency, 'owed', trim_scale(z.owed)::text, 'bills', z.bills, 'paid_ahead', trim_scale(z.ahead)::text) ORDER BY z.currency), '[]'::jsonb)
                   FROM (SELECT t.currency, coalesce(sum(t.still) FILTER (WHERE t.is_bill), 0) AS owed, count(*) FILTER (WHERE t.is_bill) AS bills,
                                coalesce(sum(t.still) FILTER (WHERE NOT t.is_bill), 0) AS ahead FROM standing t GROUP BY t.currency) z),
        'orders', jsonb_build_object('open', (SELECT count(*) FROM orders), 'part_received', (SELECT count(*) FROM orders o WHERE o.state='PART_RECEIVED'),
            'amounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', z.currency, 'total', trim_scale(z.total)::text) ORDER BY z.currency), '[]'::jsonb)
                          FROM (SELECT o.currency, sum(l.qty*l.unit_price) AS total FROM orders o JOIN pur.purchase_line l ON l.tenant_id=p_tenant AND l.po_id=o.id GROUP BY o.currency) z)))
$$;

CREATE OR REPLACE FUNCTION api._ui_business_steps(p_tenant uuid, p_business uuid, p_entity uuid, p_me uuid, p_owner boolean, p_open jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    keys constant text[] := ARRAY['price_rule','opening','order','receipt','bill','payment','books'];
    at timestamptz := clock_timestamp(); root uuid := mdm._tenant_root(p_tenant); leaf uuid := api._entity_scope(p_tenant, p_entity);
    has boolean[]; shops uuid[]; r record; b mdm.opening_batch; plan jsonb; stager uuid; x uuid; msg text;
    n integer; st text; job text; op text; acts text[]; places uuid[]; never uuid[]; one_only uuid; later text; why text;
    draft jsonb; result jsonb := '[]'; hand record; found_hand boolean; bank record; at_shop uuid;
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
                 coalesce((SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o JOIN bills y ON y.id=o.open_item_id WHERE o.tenant_id=p_tenant AND o.tender_id IS NOT NULL), 0)>0,
                 EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.business_id=p_business)] INTO has;

    FOR n IN 1..7 LOOP
        draft := NULL; st := NULL; job := NULL; op := NULL; acts := NULL; places := NULL; never := '{}'; one_only := NULL; later := NULL; why := NULL;
        IF has[n] THEN st := 'DONE';
        ELSIF n=1 THEN
            draft := api._ui_rule_task(p_tenant, pol.stock_valuation_schema());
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
                    x := api._ui_place_for(p_tenant, acts, shops, p_me); places := ARRAY[x,x,x];
                END IF;
            END IF;
        ELSIF n=5 THEN
            IF NOT has[4] THEN st := 'LATER'; later := keys[4];
            ELSE job := 'RECORD'; op := 'b04_match_supplier_invoice'; acts := ARRAY['MatchSupplierInvoice']; places := ARRAY[leaf]; END IF;
        ELSIF n=6 THEN
            -- paid out of a drawer (C-328): a voucher the command would take now. What was asked for comes first, the furthest along; a voucher without a good request is asked about anew
            found_hand := false; at_shop := NULL;
            IF has[5] THEN
                FOR hand IN SELECT v.scope_id, g.site_id, q.request_id, coalesce(q.approved, false) AS approved, q.asked_by, q.voted,
                                   coalesce(q.document, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' || jsonb_build_object('evidence_id', v.artifact_id)) AS document
                              FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id
                              LEFT JOIN LATERAL (SELECT o.* FROM jsonb_to_recordset(p_open->'PaySupplierInCash') AS o(request_id uuid, approved boolean, asked_by uuid, voted uuid[], document jsonb, asked_at timestamptz)
                                                  WHERE (o.document->>'evidence_id')::uuid=v.artifact_id UNION ALL SELECT NULL, NULL, NULL, NULL, NULL, NULL) q ON true
                             WHERE v.tenant_id=p_tenant AND v.kind='SUPPLIER_CASH_VOUCHER' AND v.scope_id = ANY (shops) AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.evidence_id=v.artifact_id)
                             ORDER BY q.approved DESC NULLS LAST, q.asked_at DESC NULLS LAST, f.created_at DESC, v.artifact_id LIMIT 50 LOOP      -- a paper nobody can pay with stays: the newest fifty are looked at
                    IF api._ui_supplier_in_cash_refusal(p_tenant, hand.request_id, hand.document) IS NULL THEN found_hand := true; EXIT; END IF;
                END LOOP;
            END IF;
            SELECT q.* INTO bank FROM jsonb_to_recordset(p_open->'RecordManualBankTender') AS q(request_id uuid, approved boolean, asked_by uuid, voted uuid[], effect_digest text, document jsonb, asked_at timestamptz) JOIN pay.bank_account k ON k.tenant_id=p_tenant AND k.id=(q.document->>'bank_account_id')::uuid AND k.entity_id=p_entity AND k.state='ACTIVE'
             WHERE NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.evidence_id=(q.document->>'evidence_id')::uuid) ORDER BY q.approved DESC, q.asked_at DESC LIMIT 1;
            IF NOT has[5] THEN st := 'LATER'; later := keys[5];
            ELSIF found_hand AND (bank.request_id IS NULL OR (hand.approved AND NOT bank.approved)) THEN      -- a payment through the bank that is as far along stays the one that is shown
                at_shop := hand.site_id; acts := ARRAY['PaySupplierInCash','PaySupplierInCash']; places := ARRAY[hand.scope_id,root];      -- asked for at the root, paid at the shop; the command wants the right at both
                IF hand.request_id IS NULL THEN job := 'REQUEST'; op := 'request_supplier_cash_approval';
                ELSIF hand.approved THEN job := 'FINISH'; op := 'pay_supplier_in_cash'; never := hand.voted;
                ELSE job := 'REVIEW'; never := hand.asked_by || hand.voted || api._ui_involved(p_tenant, 'PaySupplierInCash', hand.document); END IF;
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
                r := bank;
                IF r.request_id IS NULL THEN job := 'REQUEST'; op := 'request_supplier_payment_approval';
                    acts := ARRAY['RecordManualBankTender','RecordManualBankTender','OpenEvidenceIntent','RegisterBankPaymentEvidence']; places := ARRAY[leaf,root,leaf,leaf];
                ELSIF r.approved THEN job := 'FINISH'; op := 'b04_record_manual_bank_tender'; acts := ARRAY['RecordManualBankTender']; places := ARRAY[leaf]; never := r.voted;
                ELSE job := 'REVIEW'; never := r.asked_by || r.voted || api._ui_involved(p_tenant, 'RecordManualBankTender', r.document); END IF;
            END IF;
        ELSE st := 'LATER'; later := keys[2]; END IF;

        draft := coalesce(draft, jsonb_strip_nulls(jsonb_build_object('state', st, 'task', job, 'op', op, 'acts', to_jsonb(acts), 'places', to_jsonb(places), 'never', to_jsonb(never), 'only', one_only, 'after', later, 'reason', why)));
        result := result || jsonb_build_array(api._ui_step(p_tenant, p_me, p_owner, n, draft || jsonb_build_object('key', keys[n]) || jsonb_strip_nulls(jsonb_build_object('site_id', at_shop))));
    END LOOP;
    -- the rest of a day (H-21.39)
    FOR draft IN SELECT d.value FROM jsonb_array_elements(api._ui_day_steps(p_tenant, p_business, p_entity, p_me, shops, p_open, has[2] OR has[4])) WITH ORDINALITY d(value, o) ORDER BY d.o LOOP
        result := result || jsonb_build_array(api._ui_step(p_tenant, p_me, p_owner, jsonb_array_length(result)+1, draft));
    END LOOP;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api._ui_involved(p_tenant uuid, p_action text, p_document jsonb) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(DISTINCT x.who) FILTER (WHERE x.who IS NOT NULL), '{}') FROM (
        SELECT v.origin_actor_id FROM ops.artifact_provenance v
         WHERE v.tenant_id = p_tenant AND v.artifact_id IN ((p_document->>'evidence_id')::uuid, (p_document->>'bank_evidence_id')::uuid) AND p_action IN ('RecordOperatingExpense','RecordManualBankTender','ReverseOperatingExpense','PaySupplierInCash','ReverseSupplierPayment','RecognizeSupplierCreditNote')
        UNION ALL SELECT (p_document->>'custodian_id')::uuid WHERE p_action IN ('RecordOperatingExpense','PaySupplierInCash','ReverseSupplierPayment')
        -- a whole payment taken back (264): who recorded it, who registered its paper, the cashier whose drawer paid
        UNION ALL SELECT unnest(ARRAY[y.actor_id, v.origin_actor_id, s.custodian_id]) FROM pay.tender t JOIN ops.occurrence y ON y.tenant_id = p_tenant AND y.id = t.occurrence_id
                  LEFT JOIN ops.artifact_provenance v ON v.tenant_id = p_tenant AND v.artifact_id = t.evidence_id LEFT JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id
         WHERE p_action = 'ReverseSupplierPayment' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        -- what a cash payment to a supplier left over: the cashier whose drawer paid it (257)
        UNION ALL SELECT s.custodian_id FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid AND t.direction = 'OUTFLOW'
        -- taken back: who recorded the expense, who registered its voucher, whose drawer paid and whose gets the money
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT s.custodian_id FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = x.tender_id), (p_document->>'custodian_id')::uuid])
          FROM fin.expense_voucher x WHERE p_action = 'ReverseOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        -- goods that did not arrive: who sent the shipment and who received it
        UNION ALL SELECT o.actor_id FROM inv.transfer t JOIN ops.occurrence o ON o.tenant_id = p_tenant AND (o.id = t.occurrence_id
                    OR o.id IN (SELECT e.occurrence_id FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = t.id AND e.kind = 'RECEIVED'))
         WHERE p_action = 'SettleTransfer' AND t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid
        -- the difference of a count: whose drawer it is, who counted, who registered the sheet
        UNION ALL SELECT unnest(ARRAY[(p_document->>'custodian_id')::uuid, (api._cash_count(p_tenant, k.id, k.opening)->>'counted_by')::uuid,
                 (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid)])
          FROM (SELECT (p_document->>'cash_shift_id')::uuid AS id, api._cash_count_is_opening(p_tenant, (p_document->>'cash_shift_id')::uuid, (p_document->>'evidence_id')::uuid) AS opening) k WHERE p_action = 'ManageCashShift'
        -- what an order gave: who took its materials or brought them back; taken back again: who wrote it down
        UNION ALL SELECT o.actor_id FROM ops.occurrence o WHERE p_action = 'RecordYield' AND o.tenant_id = p_tenant
           AND o.id IN (SELECT x.occurrence_id FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid
                        UNION ALL SELECT x.occurrence_id FROM mfg.input_return x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid)
        UNION ALL SELECT o.actor_id FROM mfg.yield y JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = y.occurrence_id
         WHERE p_action = 'ReverseYield' AND y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid
        -- moved to another expense account: who recorded the expense, who registered its voucher, who made the move before
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT m.actor_id FROM fin.expense_reclassification m WHERE m.tenant_id = p_tenant AND m.expense_voucher_id = x.id ORDER BY m.step DESC LIMIT 1)])
          FROM fin.expense_voucher x WHERE p_action = 'ReclassifyOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        UNION ALL SELECT v.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance v ON v.tenant_id = t.tenant_id AND v.artifact_id = t.evidence_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        -- the rest of a credit note used for a bill (269): who registered that credit note
        UNION ALL SELECT v.origin_actor_id FROM pur.supplier_credit_note c JOIN ops.artifact_provenance v ON v.tenant_id = p_tenant AND v.artifact_id = c.evidence_id
         WHERE p_action = 'AllocateOpenItem' AND c.tenant_id = p_tenant AND c.id = (p_document->>'supplier_credit_id')::uuid
        -- a credit note (269): who recorded the return, who registered the paper (above), who entered the bill (below)
        UNION ALL SELECT o.actor_id FROM pur.supplier_return r JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = r.occurrence_id
         WHERE p_action = 'RecognizeSupplierCreditNote' AND r.tenant_id = p_tenant AND r.id = (p_document->>'supplier_return_id')::uuid
        -- a payment taken off a bill (248): who recorded the payment, who registered its paper, the cashier whose drawer paid
        UNION ALL SELECT unnest(ARRAY[y.actor_id, v.origin_actor_id, s.custodian_id]) FROM fin.open_item_allocation x JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = x.tender_id
                  JOIN ops.occurrence y ON y.tenant_id = p_tenant AND y.id = t.occurrence_id LEFT JOIN ops.artifact_provenance v ON v.tenant_id = p_tenant AND v.artifact_id = t.evidence_id
                  LEFT JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id
         WHERE p_action = 'ReverseTenderAllocation' AND x.tenant_id = p_tenant AND x.id = (p_document->>'allocation_id')::uuid
        UNION ALL SELECT unnest(api._bills_entered_by(p_tenant, CASE p_action WHEN 'AllocateOpenItem' THEN ARRAY[(p_document->>'open_item_id')::uuid]
                 WHEN 'ReverseTenderAllocation' THEN ARRAY(SELECT x.open_item_id FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'allocation_id')::uuid)
                 WHEN 'RecognizeSupplierCreditNote' THEN ARRAY(SELECT i.id FROM pur.invoice_match m JOIN fin.journal j ON j.tenant_id = p_tenant AND j.occurrence_id = m.occurrence_id
                       JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.journal_line_id = l.id
                       WHERE m.tenant_id = p_tenant AND m.id = (p_document->>'original_supplier_document_id')::uuid)
                 WHEN 'RecordManualBankTender' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e)
                 WHEN 'PaySupplierInCash' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e) ELSE '{}' END))) x(who)
$$;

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
    ELSIF p_action = 'ReverseTenderAllocation' THEN
        -- the legal entity of the bill; the command also asks for the right at the root, where the approval stands
        SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item_allocation o JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = o.open_item_id WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'allocation_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'PaySupplierInCash' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'SUPPLIER_CASH_VOUCHER';
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'ReverseSupplierPayment' THEN
        -- the legal entity in whose books the payment stands; the command also asks for the right at the root, where the approval stands
        sc := api._entity_scope(p_tenant, api._ui_supplier_payment_entity(p_tenant, (p_document->>'tender_id')::uuid));
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'RecognizeSupplierCreditNote' THEN
        -- the legal entity of the return; the command also asks for the right at the root, where the approval stands
        SELECT api._entity_scope(p_tenant, w.entity_id) INTO sc FROM pur.supplier_return r JOIN pur.receipt_evidence e ON e.tenant_id = p_tenant AND e.id = r.receipt_id
          JOIN pur.purchase_order w ON w.tenant_id = p_tenant AND w.id = e.po_id WHERE r.tenant_id = p_tenant AND r.id = (p_document->>'supplier_return_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'RecordOperatingExpense' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'EXPENSE_VOUCHER';
    ELSIF p_action IN ('CancelOrder','AcceptReturn') THEN
        SELECT g.id INTO sc FROM com.customer_order o JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = o.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL
         WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'order_id')::uuid;
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        SELECT g.id INTO sc FROM api._customer_advance(p_tenant, (p_document->>'original_tender_id')::uuid) a JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = a.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL;
    ELSIF p_action IN ('ReverseOperatingExpense','ReclassifyOperatingExpense') THEN
        sc := api._ui_expense_scope(p_tenant, (p_document->>'expense_voucher_id')::uuid);
    ELSIF p_action = 'SettleTransfer' THEN
        -- where the goods turned up, or where they left; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, CASE p_document->>'settlement_kind' WHEN 'RECEIVED_LATER' THEN t.to_site_id ELSE t.from_site_id END) INTO sc
          FROM inv.transfer t WHERE t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'ManageCashShift' THEN
        -- the shop of the drawer; the command also asks for the right at the root, where the approval stands
        SELECT g.id INTO sc FROM pay.cash_shift x JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = x.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'cash_shift_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        -- where the order is made; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, o.site_id) INTO sc FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = CASE p_action WHEN 'RecordYield' THEN (p_document->>'work_order_id')::uuid
                 ELSE (SELECT y.work_order_id FROM mfg.yield y WHERE y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid) END;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'TransformLot' THEN
        -- where the goods stand; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, l.site_id) INTO sc FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = (p_document->'input_lines'->0->>'location_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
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
    -- goods that went back, by the number of the paper that went with them, and a line of it: how much went back and what of it a credit note took before, in the unit it went back in
    UNION ALL SELECT i.id, 'SUPPLIER_RETURN', t.sheet_no, jsonb_build_object('note_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no', 'order_code', w.order_code, 'supplier_label', y.name, 'returned_at', t.created_at, 'reason', t.reason)
                FROM ids i JOIN pur.supplier_return t ON t.tenant_id = p_tenant AND t.id = i.id JOIN pur.receipt_evidence e ON e.tenant_id = p_tenant AND e.id = t.receipt_id
                JOIN pur.purchase_order w ON w.tenant_id = p_tenant AND w.id = e.po_id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = w.supplier_id JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = e.evidence_ref
    UNION ALL SELECT i.id, 'SUPPLIER_RETURN_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'returned', trim_scale(t.qty)::text, 'unit', u.unit_code, 'lot_code', b.lot_code,
                     'credited_before', trim_scale(coalesce((SELECT sum(z.qty) FROM pur.supplier_credit_line z WHERE z.tenant_id = p_tenant AND z.return_line_id = t.id), 0))::text)
                FROM ids i JOIN pur.supplier_return_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN pur.receipt_line l ON l.tenant_id = p_tenant AND l.id = t.receipt_line_id
                JOIN pur.purchase_line g ON g.tenant_id = p_tenant AND g.id = l.po_line_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = g.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.unit_id
                LEFT JOIN inv.stock_lot b ON b.tenant_id = p_tenant AND b.id = t.lot_id
    -- the bill a credit note belongs to, named by the bill itself: what it asked for and what of it is still to be paid at each shop
    UNION ALL SELECT i.id, 'BILL', t.invoice_number, jsonb_build_object('supplier_label', y.name, 'bill_date', t.invoice_date)
                || CASE WHEN p_money THEN (SELECT jsonb_build_object('amount', trim_scale(sum(o.original_amount))::text, 'open', trim_scale(sum((api._open_item_position(p_tenant, o.id)->>'outstanding')::numeric))::text, 'currency', t.currency)
                       FROM fin.journal j JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id JOIN fin.open_item o ON o.tenant_id = p_tenant AND o.journal_line_id = l.id WHERE j.tenant_id = p_tenant AND j.occurrence_id = t.occurrence_id) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.invoice_match t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
    UNION ALL SELECT i.id, 'BILL_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'billed', trim_scale(t.qty)::text, 'unit', u.unit_code)
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.invoice_match_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN pur.purchase_line g ON g.tenant_id = p_tenant AND g.id = t.po_line_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = g.item_id
                JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = g.uom_id
    -- a credit note by the number the supplier gave it: one whose rest is used, or another one with a number much like the one that is asked about
    UNION ALL SELECT i.id, 'CREDIT_NOTE', t.supplier_credit_number, jsonb_build_object('supplier_label', y.name, 'credited_at', t.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.supplier_credit_note t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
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
                -- the supplier's own paper: its number, its date and what it says
                || CASE WHEN t.kind = 'SUPPLIER_CREDIT_NOTE' THEN (SELECT jsonb_build_object('paper_no', z.doc->'supplier_credit_number', 'dated_at', z.doc->'actual_at')
                       || CASE WHEN p_money THEN jsonb_build_object('amount', z.doc->'amount', 'currency', z.doc->'currency') ELSE '{}'::jsonb END FROM (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) z) ELSE '{}'::jsonb END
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
    ), credited AS MATERIALIZED (   -- goods that went back and that a credit note of the supplier names, by the movement that took them out
        SELECT DISTINCT b.movement_ref AS id FROM pur.supplier_credit_line z JOIN pur.supplier_return_line b ON b.tenant_id=p_tenant AND b.id=z.return_line_id WHERE z.tenant_id=p_tenant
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
               'billed', c.billed, 'returned', c.returned, 'credited', w.id IS NOT NULL, 'can_reverse', x.undone_at IS NULL AND NOT c.after AND NOT c.billed AND NOT c.returned AND w.id IS NULL AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id, 'counted_at', q.counted_at) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id JOIN mdm.unit u0 ON u0.tenant_id=p_tenant AND u0.id=i.base_uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text LEFT JOIN credited w ON w.id=x.movement_id AND x.source='pur.supplier_return'
      LEFT JOIN LATERAL (SELECT api._stock_counted_after(p_tenant, x.account_id, x.happened) AS after,
                    x.source='pur.receipt_evidence' AND api._ui_goods_billed(p_tenant, x.movement_id) AS billed,
                    x.source='pur.receipt_evidence' AND x.back>0 AS returned WHERE p_report='stock_movements') c ON true
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_returns(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_receipt uuid, p_after uuid) RETURNS jsonb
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
                       'total', c.result_projection->>'total', 'supplier_owes', CASE WHEN z.undone=0 THEN c.result_projection->>'supplier_owes' WHEN z.undone=z.n THEN '0' END, 'taken_back', z.undone=z.n,
                       -- what the supplier's credit notes gave back of it since
                       'credited', (SELECT trim_scale(coalesce(sum(n.amount), 0))::text FROM pur.supplier_credit_note n WHERE n.tenant_id=p_tenant AND n.return_id=r.id), 'lines', z.rows) ORDER BY r.n), '[]'::jsonb)
                       FROM backs r JOIN about a ON a.id=r.receipt_id JOIN ops.command_receipt c ON c.tenant_id=p_tenant AND c.occurrence_id=r.occurrence_id AND c.action_key='ReturnSupplierGoods'
                      CROSS JOIN LATERAL (SELECT count(*) AS n, count(v.id) AS undone, jsonb_agg(jsonb_build_object('movement_id', l.movement_ref, 'item_label', i.name, 'lot_code', b.lot_code, 'qty', trim_scale(l.qty)::text, 'unit', u.unit_code,
                                   'condition', (SELECT q->>'condition' FROM jsonb_array_elements(r.return_lines) q WHERE (q->>'original_line_id')::uuid=l.receipt_line_id), 'value', trim_scale(l.value)::text, 'taken_back_at', v.created_at) ORDER BY l.line_no) AS rows
                                FROM pur.supplier_return_line l JOIN goods g ON g.id=l.receipt_line_id JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=g.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.unit_id
                                LEFT JOIN inv.stock_lot b ON b.tenant_id=p_tenant AND b.id=l.lot_id LEFT JOIN inv.movement v ON v.tenant_id=p_tenant AND v.original_movement_id=l.movement_ref WHERE l.tenant_id=p_tenant AND l.return_id=r.id) z WHERE r.n<=100),
        'more_returned', (SELECT count(*)>100 FROM backs)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

