-- 193 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): one number of a slip, one return.
-- Sources: K-181 (found by C10-REVIEW-2 on 187), K-170 (3), K-152 (3) (the rule of the stock sheet), H-20.3. Requires 187, 188 and 192, and goes in the same train as 187.
-- 187 binds a slip to one return, word for word; the number written on the paper was kept and never looked at. So one signed paper, typed again, could prove several returns.
--   * paper_no on com.order_cancellation and com.return_case: the number on the customer's slip, written by the database itself from the slip, never by who asks.
--   * one number once in one shop, for a whole sale and for a part alike: 23505 return_slip_no_used, when it is asked and again when it is done. Two at once: one goes through.
--     Another shop has its own book of slips, as it has its own stock sheets. A return is never undone, so its number is never free again.
--   * the same number in another writing is the same number: capitals, spaces at the ends or doubled, full-width letters, Bangla digits. A dash or a slash makes another number.
--   * another kind of paper has no number and is as before.
--   * the number is told to who approves (api._ui_names, on the slip) and stays with the return on the sale's own page (ui_sale: returns[].paper_no, cancellation.paper_no).
-- K-3: replaces api._return_paper_stands (188), api.ui_sale and api._ui_names (192), by body hash; everything else in them is as it was.
-- Renumbering: the file name and the '193' in the messages. Tests: tests/b05-return-choices-postgres.mjs RC-13 to RC-15 (receipt key b05_return_choices_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regprocedure('api._customer_advances(uuid,uuid,uuid)') IS NULL THEN RAISE EXCEPTION '193 requires 192' USING ERRCODE='55000'; END IF;
    -- both tables only grow: a number cannot be written into a row that stands
    IF EXISTS (SELECT FROM (SELECT r.tenant_id, r.evidence_id FROM com.return_case r UNION ALL SELECT c.tenant_id, c.evidence_id FROM com.order_cancellation c) z
                 JOIN ops.artifact_provenance v ON v.tenant_id = z.tenant_id AND v.artifact_id = z.evidence_id AND v.kind = 'SALE_RETURN_SLIP') THEN
        RAISE EXCEPTION '193 goes in the same train as 187: a return with a slip and no number stands already' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api._return_paper_stands(uuid,uuid,uuid,text,jsonb)', 'a582f7287358aa9068a3f9e78925abb216b26947d7113f1542662ee0dffd3c7d'),
        ('api.ui_sale(text,uuid,uuid,uuid)', '86e70b01385245a17413fe30ebe92467a1f2e600fb28f1fab2ca03b1da51cfeb'),
        ('api._ui_names(uuid,uuid[],boolean)', 'b98ecb0cbb6b3d90560bfc00b010909a246d448847bce891f21af20b2488916b')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '193 base differs from the reviewed body of 188 or 192: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- what makes two numbers the same: the rule of a supplier's bill (142), and a Bangla digit is the digit
CREATE FUNCTION api._return_slip_key(p_number text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT api._invoice_number_key(translate(p_number, '০১২৩৪৫৬৭৮৯', '0123456789'))
$$;
-- the number on a slip; NULL: no paper, or another kind of paper
CREATE FUNCTION api._return_slip_no(p_tenant uuid, p_artifact uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb->>'paper_no' FROM ops.artifact_provenance v JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = v.artifact_id
     WHERE v.tenant_id = p_tenant AND v.artifact_id = p_artifact AND v.kind = 'SALE_RETURN_SLIP'
$$;

ALTER TABLE com.return_case ADD COLUMN paper_no text CONSTRAINT return_case_paper_no CHECK (paper_no IS NULL OR (char_length(paper_no) BETWEEN 1 AND 80 AND evidence_id IS NOT NULL));
ALTER TABLE com.order_cancellation ADD COLUMN paper_no text CONSTRAINT order_cancellation_paper_no CHECK (paper_no IS NULL OR (char_length(paper_no) BETWEEN 1 AND 80 AND evidence_id IS NOT NULL));
CREATE INDEX return_case_paper_no ON com.return_case (tenant_id, api._return_slip_key(paper_no)) WHERE paper_no IS NOT NULL;
CREATE INDEX order_cancellation_paper_no ON com.order_cancellation (tenant_id, api._return_slip_key(paper_no)) WHERE paper_no IS NOT NULL;

-- has a return of this shop used this number?
CREATE FUNCTION api._return_slip_no_used(p_tenant uuid, p_site uuid, p_number text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM (SELECT r.order_id FROM com.return_case r WHERE r.tenant_id = p_tenant AND r.paper_no IS NOT NULL AND api._return_slip_key(r.paper_no) = api._return_slip_key(p_number)
                      UNION ALL SELECT c.order_id FROM com.order_cancellation c WHERE c.tenant_id = p_tenant AND c.paper_no IS NOT NULL AND api._return_slip_key(c.paper_no) = api._return_slip_key(p_number)) z
                    JOIN com.customer_order o ON o.tenant_id = p_tenant AND o.id = z.order_id AND o.site_id = p_site)
$$;

-- before each row of both returns: the number comes from the slip, and two returns with one number wait for each other here
CREATE FUNCTION com.check_return_slip_no() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE shop uuid;
BEGIN
    NEW.paper_no := api._return_slip_no(NEW.tenant_id, NEW.evidence_id);
    IF NEW.paper_no IS NULL THEN RETURN NEW; END IF;
    SELECT o.site_id INTO STRICT shop FROM com.customer_order o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.order_id;
    PERFORM pg_advisory_xact_lock(hashtextextended('com.return_slip_no:' || NEW.tenant_id::text || ':' || shop::text || ':' || api._return_slip_key(NEW.paper_no), 0));
    IF api._return_slip_no_used(NEW.tenant_id, shop, NEW.paper_no) THEN RAISE EXCEPTION 'return_slip_no_used' USING ERRCODE='23505'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION com.check_return_slip_no() FROM PUBLIC;
CREATE TRIGGER check_return_slip_no BEFORE INSERT ON com.order_cancellation FOR EACH ROW EXECUTE FUNCTION com.check_return_slip_no();
CREATE TRIGGER check_return_slip_no BEFORE INSERT ON com.return_case FOR EACH ROW EXECUTE FUNCTION com.check_return_slip_no();

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._return_slip_key(text)','api._return_slip_no(uuid,uuid)','api._return_slip_no_used(uuid,uuid,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;

CREATE OR REPLACE FUNCTION api._return_paper_stands(p_tenant uuid, p_business uuid, p_site uuid, p_command text, q jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE paper uuid := coalesce(q->>'evidence_id', q#>>'{evidence_ids,0}')::uuid; doc jsonb; at_site uuid; said jsonb; real jsonb; k text;
BEGIN
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, s.site_id INTO doc, at_site FROM ops.artifact_provenance v JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = v.artifact_id
      JOIN iam.scope_registry s ON s.tenant_id = p_tenant AND s.id = v.scope_id WHERE v.tenant_id = p_tenant AND v.artifact_id = paper AND v.kind = 'SALE_RETURN_SLIP';
    IF NOT FOUND THEN
        IF coalesce((SELECT x.return_paper_required FROM com.sales_setting x WHERE x.tenant_id = p_tenant AND x.business_id = p_business ORDER BY x.revision DESC LIMIT 1), false) THEN
            RAISE EXCEPTION 'return_paper_required' USING ERRCODE='23514'; END IF;
        RETURN; END IF;
    IF at_site IS DISTINCT FROM p_site THEN RAISE EXCEPTION 'return_slip_mismatch' USING ERRCODE='23514', DETAIL='site_id'; END IF;
    IF doc->>'command' <> p_command THEN RAISE EXCEPTION 'return_slip_mismatch' USING ERRCODE='23514', DETAIL='command'; END IF;
    said := api._return_slip_facts(p_command, doc->'request'); real := q - 'evidence_id' - 'evidence_ids' - 'review_id';
    SELECT x INTO k FROM jsonb_object_keys(said || real) x WHERE said->x IS DISTINCT FROM real->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'return_slip_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF EXISTS (SELECT FROM com.return_case r WHERE r.tenant_id = p_tenant AND r.evidence_id = paper) THEN RAISE EXCEPTION 'return_slip_used' USING ERRCODE='23505'; END IF;
    -- another slip with the number of one that has proved a return of this shop is the same paper written again (193)
    IF api._return_slip_no_used(p_tenant, p_site, doc->>'paper_no') THEN RAISE EXCEPTION 'return_slip_no_used' USING ERRCODE='23505'; END IF;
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
        'returns', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'returned_at', x.returned_at, 'reason', x.reason, 'paper_no', x.paper_no, 'net', trim_scale(x.net_amount)::text,
                      'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', n.line_no, 'item_label', i.name, 'qty', trim_scale(n.qty)::text, 'unit', u.unit_code, 'condition', n.condition, 'disposition', n.disposition,
                                  'net', trim_scale(n.net_amount)::text) ORDER BY n.line_no) FROM com.return_line n JOIN com.order_line l ON l.tenant_id=p_tenant AND l.id=n.original_line_id
                                  JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=n.uom_id WHERE n.tenant_id=p_tenant AND n.parent_id=x.id)) ORDER BY x.returned_at, x.id), '[]')
                      FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id),
        'refund', CASE WHEN step.return_id IS NOT NULL THEN jsonb_build_object('return_id', step.return_id, 'tender_id', step.tender_id, 'paid_at', step.actual_at, 'amount', trim_scale(step.amount)::text, 'currency', step.currency,
            'all', trim_scale((SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id)
                              - (o.net_amount - com.bill_returned(p_tenant, o.open_item_id)))::text,
            'cash_only_from_own_drawer', st.cash_only_into_own_drawer, 'drawers', api._sales_drawers(p_tenant, o.site_id, me)) END,
        -- taken back: when and why, and each payment that is still to be given back, whole, with the drawers of this shop it can go out of
        'cancellation', CASE WHEN z.id IS NOT NULL THEN jsonb_build_object('id', z.id, 'cancelled_at', z.cancelled_at, 'reason', z.reason, 'paper_no', z.paper_no, 'paid', trim_scale(z.paid_amount)::text,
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
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at)
                -- the number on a customer's slip: who approves sets it beside the paper (193)
                || CASE WHEN t.kind = 'SALE_RETURN_SLIP' THEN jsonb_build_object('paper_no', api._return_slip_no(p_tenant, i.id)) ELSE '{}'::jsonb END FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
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
