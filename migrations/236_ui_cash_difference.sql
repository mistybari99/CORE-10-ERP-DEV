-- 236 (PROVISIONAL number; lane L4, C10-CONNECT). What was counted too much or too little in a drawer reaches the books from the console. Center K-206 (5), H-21.39: the walk ends with the day.
-- The step is there since 152 and 169 (C-201, POST_DIFFERENCE): asked for by one person, approved by another, posted once. The console did not offer it, so a day with a difference stayed open.
-- Read only: no table, grant, hold or registry row changes here, and no rule. The command decides everything again.
--   * api.ui_cash_drawers: each drawer has 'differences', one for the count at its opening and one for the count at its closing: how much, whether it is in the books, why it cannot be posted now,
--     what the request and the command repeat of the count ('posting'), and the requests that wait. A closed drawer with a difference that is not in the books stays in the list, however old it is.
--     What a running drawer began with is not told to anybody new: only how much the opening count differed (K-168 (4)).
--   * api.ui_b04_effect_basis knows ManageCashShift, for POST_DIFFERENCE only: the amount of the approval is the difference itself, so nobody types it.
--   * api._ui_involved: the vote of the keeper, of who counted and of who registered the sheet does not count, as in the command. api._ui_may_finish: the right at the shop and at the root.
--   * api._ui_names: the approver reads the shop and when the drawer was opened and closed.
--   * Who holds the right on the demo (K-197 (3)): ManageCashShift, no new right; it is needed at the shop and at the root. The clerk may have it (201); the approver of the demo votes.
-- K-3: the replaced bodies are checked by hash first: api._ui_involved (230), api._ui_may_finish (230), api._ui_names (235), api.ui_b04_effect_basis (230), api.ui_cash_drawers (206). Renumbering: the file name and the '236' in the messages. Tests: tests/app-cash-difference.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_involved(uuid,text,jsonb)')) IS DISTINCT FROM '64ac5ec59f92628eb92857811e0e1022bb1c86e9543feda95603ded7d9f422f1' THEN
        RAISE EXCEPTION '236 base differs from the reviewed body of api._ui_involved (230)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_may_finish(text,uuid,text,jsonb)')) IS DISTINCT FROM '7cb3fa144a25192b1c900b5dc2e5248f8a79873be1452e707cb52a5feb87c7bc' THEN
        RAISE EXCEPTION '236 base differs from the reviewed body of api._ui_may_finish (230)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM '14d238b798eed1df1b3aa558952e1c301ab2d95b236b3e169507d8760b46f96a' THEN
        RAISE EXCEPTION '236 base differs from the reviewed body of api._ui_names (235)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)')) IS DISTINCT FROM '4a8e08df43610b4439a9db2388d5622448c7f4ad4dc2101603da8439a211d750' THEN
        RAISE EXCEPTION '236 base differs from the reviewed body of api.ui_b04_effect_basis (230)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_cash_drawers(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '2e97ad87bfc0562fa57c0b1f3f870aff8680b0793bff178a4e551c2f39db454f' THEN
        RAISE EXCEPTION '236 base differs from the reviewed body of api.ui_cash_drawers (206)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api._ui_involved(p_tenant uuid, p_action text, p_document jsonb) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(DISTINCT x.who) FILTER (WHERE x.who IS NOT NULL), '{}') FROM (
        SELECT v.origin_actor_id FROM ops.artifact_provenance v
         WHERE v.tenant_id = p_tenant AND v.artifact_id IN ((p_document->>'evidence_id')::uuid, (p_document->>'bank_evidence_id')::uuid) AND p_action IN ('RecordOperatingExpense','RecordManualBankTender')
        UNION ALL SELECT (p_document->>'custodian_id')::uuid WHERE p_action = 'RecordOperatingExpense'
        -- taken back: who recorded the expense, who registered its voucher, whose drawer paid and whose gets the money
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT s.custodian_id FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = x.tender_id), (p_document->>'custodian_id')::uuid])
          FROM fin.expense_voucher x WHERE p_action = 'ReverseOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        -- goods that did not arrive: who sent the shipment and who received it
        UNION ALL SELECT o.actor_id FROM inv.transfer t JOIN ops.occurrence o ON o.tenant_id = p_tenant AND (o.id = t.occurrence_id
                    OR o.id IN (SELECT e.occurrence_id FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = t.id AND e.kind = 'RECEIVED'))
         WHERE p_action = 'SettleTransfer' AND t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid
        -- what an order gave: who took its materials or brought them back; taken back again: who wrote it down
        UNION ALL SELECT o.actor_id FROM ops.occurrence o WHERE p_action = 'RecordYield' AND o.tenant_id = p_tenant
           AND o.id IN (SELECT x.occurrence_id FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid
                        UNION ALL SELECT x.occurrence_id FROM mfg.input_return x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid)
        UNION ALL SELECT o.actor_id FROM mfg.yield y JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = y.occurrence_id
         WHERE p_action = 'ReverseYield' AND y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid
        -- the difference of a count: whose drawer it is, who counted, who registered the sheet
        UNION ALL SELECT unnest(ARRAY[(p_document->>'custodian_id')::uuid, (api._cash_count(p_tenant, k.id, k.opening)->>'counted_by')::uuid,
                 (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid)])
          FROM (SELECT (p_document->>'cash_shift_id')::uuid AS id, api._cash_count_is_opening(p_tenant, (p_document->>'cash_shift_id')::uuid, (p_document->>'evidence_id')::uuid) AS opening) k WHERE p_action = 'ManageCashShift'
        UNION ALL SELECT v.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance v ON v.tenant_id = t.tenant_id AND v.artifact_id = t.evidence_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        UNION ALL SELECT unnest(api._bills_entered_by(p_tenant, CASE p_action WHEN 'AllocateOpenItem' THEN ARRAY[(p_document->>'open_item_id')::uuid]
                 WHEN 'RecordManualBankTender' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e) ELSE '{}' END))) x(who)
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
    ELSIF p_action = 'RecordOperatingExpense' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'EXPENSE_VOUCHER';
    ELSIF p_action IN ('CancelOrder','AcceptReturn') THEN
        SELECT g.id INTO sc FROM com.customer_order o JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = o.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL
         WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'order_id')::uuid;
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        SELECT g.id INTO sc FROM api._customer_advance(p_tenant, (p_document->>'original_tender_id')::uuid) a JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = a.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL;
    ELSIF p_action = 'ReverseOperatingExpense' THEN
        SELECT g.id INTO sc FROM fin.expense_voucher x JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.scope_kind = 'SITE' AND g.site_id = x.site_id
         WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid;
    ELSIF p_action = 'SettleTransfer' THEN
        -- where the goods turned up, or where they left; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, CASE p_document->>'settlement_kind' WHEN 'RECEIVED_LATER' THEN t.to_site_id ELSE t.from_site_id END) INTO sc
          FROM inv.transfer t WHERE t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        -- where the order is made; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, o.site_id) INTO sc FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = CASE p_action WHEN 'RecordYield' THEN (p_document->>'work_order_id')::uuid
                 ELSE (SELECT y.work_order_id FROM mfg.yield y WHERE y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid) END;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'ManageCashShift' THEN
        -- the shop of the drawer; the command also asks for the right at the root, where the approval stands
        SELECT g.id INTO sc FROM pay.cash_shift x JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = x.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'cash_shift_id')::uuid;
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
    -- a lot by its goods and what is printed on it
    UNION ALL SELECT i.id, 'LOT', m.name, jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id)) FROM ids i JOIN inv.stock_lot t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id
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
                || CASE WHEN t.kind = 'SALE_RETURN_SLIP' THEN jsonb_build_object('paper_no', api._return_slip_no(p_tenant, i.id)) ELSE '{}'::jsonb END
                || CASE WHEN t.kind = 'STOCK_SHEET' THEN jsonb_build_object('paper_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no') ELSE '{}'::jsonb END FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a running cost by its words: a request to take one back names nothing else
    UNION ALL SELECT i.id, 'EXPENSE', t.description, jsonb_build_object('site_label', s.name, 'account_code', a.account_code, 'paid_from', t.paid_from, 'actual_at', t.actual_at, 'party_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.expense_voucher t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN fin.account a ON a.tenant_id = p_tenant AND a.id = t.expense_account_id LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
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
    -- an order to make goods by its number: what was planned, and what of each material is in the pot beside what the recipe asks for that plan
    UNION ALL SELECT i.id, 'WORK_ORDER', t.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'planned', trim_scale(t.planned_qty)::text, 'unit', u.unit_code, 'state', t.state,
                        'materials', api._ui_order_materials(p_tenant, t.id))
                FROM ids i JOIN mfg.work_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'YIELD', o.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'made', trim_scale(t.output_qty)::text, 'spoiled', trim_scale(t.waste_qty)::text, 'unit', u.unit_code,
                        'made_at', t.actual_at, 'sheet_no', t.sheet_no)
                FROM ids i JOIN mfg.yield t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = t.work_order_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = o.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = o.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    -- one running of a drawer: the shop and when it was opened and closed
    UNION ALL SELECT i.id, 'CASH_SHIFT', s.name, jsonb_build_object('opened_at', t.opened_at, 'closed_at', (SELECT e.actual_at FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.id AND e.kind = 'CLOSE'))
                FROM ids i JOIN pay.cash_shift t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
$$;

CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb; asked boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','RecordOperatingExpense','ReverseOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    PERFORM api._aud_context(p_tenant);
    IF p_action = 'PublishBudget' THEN
        IF (q->>'entity_id') COLLATE "C" !~ uu OR (q->>'period_id') COLLATE "C" !~ uu OR q->>'purpose_key' IS NULL OR q->>'approved_amount' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT l.base_currency INTO cur FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
        SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
         WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
        q := jsonb_build_object('entity_id',q->'entity_id','period_id',q->'period_id','purpose_key',q->'purpose_key','approved_amount',q->'approved_amount','currency',cur);
        d := tre.publish_budget_digest(p_tenant, q, ver); amt := q->>'approved_amount';
    ELSIF p_action = 'ReserveHeadroom' THEN
        IF (q->>'budget_envelope_id') COLLATE "C" !~ uu OR q->>'amount' IS NULL OR q->>'purpose_ref' IS NULL OR q->>'expires_at' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
        BEGIN PERFORM (q->>'expires_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_build_object('entity_id',env.entity_id::text,'budget_envelope_id',env.id::text,'amount',q->'amount','currency',env.currency::text,
                                'purpose_ref',q->'purpose_ref','expires_at',q->'expires_at');
        d := tre.reserve_headroom_digest(p_tenant, q); amt := q->>'amount'; cur := env.currency;
    ELSIF p_action = 'ApproveOpening' THEN
        IF (q->>'batch_id') COLLATE "C" !~ uu OR q->>'batch_id' IS NULL THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: an opening is approved and posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', q->>'batch_id')) THEN
            RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
        plan := api._opening_posting_plan(p_tenant, (q->>'batch_id')::uuid);
        q := jsonb_build_object('batch_id', q->'batch_id'); d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'AuthorizePurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an order is authorized only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._purchase_order_plan(p_tenant, api._purchase_order_request(q));
        d := plan->>'effect_digest'; amt := plan->>'approved_limit'; cur := plan->>'currency';
    ELSIF p_action = 'RecordReceiptEvidence' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are received only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._goods_receipt_plan(p_tenant, api._goods_receipt_request(q), clock_timestamp());
        -- within the order the command asks for no approval, so none is opened, unless a settled count already saw the goods (210)
        IF jsonb_array_length(plan->'above_order') = 0 AND NOT plan ? 'counted_before' THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordDirectPurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are bought without an order only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._direct_purchase_plan(p_tenant, api._direct_purchase_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is recorded only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._operating_expense_plan(p_tenant, api._operating_expense_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'ReverseOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reversal_plan(p_tenant, api._expense_reversal_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'SettleTransfer' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods that did not arrive are settled only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- nobody types the amount: it is what these goods are worth in the books, worked out by the engine
        plan := api._transfer_event_plan(p_tenant, api._transfer_request(q, 'SettleTransfer'), q->>'settlement_kind', clock_timestamp());
        PERFORM api._transfer_sheet_once(p_tenant, (plan->>'site_id')::uuid, 'TRANSFER_SETTLE', (plan->>'evidence_id')::uuid, plan->>'sheet_no');
        -- a worth may have eight places and an approval carries six: its amount is the highest value it covers, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are made only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF p_action = 'RecordYield' THEN
            plan := api._record_yield_plan(p_tenant, api._record_yield_request(q), clock_timestamp());
            PERFORM api._ui_yield_sheet_once(p_tenant, (plan->>'site_id')::uuid, (plan->>'evidence_id')::uuid, plan->>'sheet_no');
            -- nobody is asked to agree to what needs no second person
            IF (plan->>'recipe_followed')::boolean THEN RAISE EXCEPTION 'yield_needs_no_approval' USING ERRCODE='23514'; END IF;
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(q)); END IF;
        -- nobody types the amount: it is what the materials are worth in the books. A worth may have eight places and an approval carries six, and it is the highest value covered, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ManageCashShift' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a drawer is counted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- of the steps of a drawer only this one has an amount and an approval. The approver reads what differs; what a running drawer began with is not told
        IF q->>'action' IS DISTINCT FROM 'POST_DIFFERENCE' THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        plan := api._cash_difference_plan(p_tenant, api._manage_cash_shift_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
        q := q || jsonb_build_object('count', coalesce(plan->>'count', 'CLOSE'), 'difference', plan->'difference')
               || CASE WHEN plan ? 'count' THEN '{}'::jsonb ELSE jsonb_build_object('counted', plan->'counted', 'expected', plan->'expected') END;
    ELSIF p_action IN ('RecordManualBankTender','AllocateOpenItem') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := CASE p_action WHEN 'RecordManualBankTender' THEN api._manual_bank_tender_plan(p_tenant, api._manual_bank_tender_request(q))
                              ELSE api._advance_use_plan(p_tenant, api._open_item_allocation_request(q)) END;
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'CancelOrder' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._cancel_order_plan(p_tenant, api._cancel_order_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'AcceptReturn' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods come back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._accept_return_plan(p_tenant, api._accept_return_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a customer''s advance goes back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the drawer is chosen when the money is given, so the question need not name one
        plan := api._advance_refund_plan(p_tenant, api._cash_refund_request(jsonb_build_object('cash_shift_id', '00000000-0000-0000-0000-000000000000') || q));
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordDisposition','ApproveCountAdjustment') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: waste and count differences are posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the approval's amount is a ceiling a person names (K-152 (5)): it is part of the approval, not of the request the writer reads.
        -- Without it the writer's own request is prepared, so a command sent again finds the same approval after it was used.
        asked := q ? 'approved_limit'; amt := q->>'approved_limit'; q := q - 'approved_limit';
        IF asked AND (amt IS NULL OR amt COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,6})?$' OR amt::numeric = 0) THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF p_action = 'RecordDisposition' THEN
            plan := api._disposition_plan(p_tenant, api._disposition_request(q), clock_timestamp());
            IF asked AND EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=(plan->>'evidence_id')::uuid) THEN
                RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        ELSE
            plan := api._count_adjustment_plan(p_tenant, api._count_adjustment_request(q));
            IF asked AND EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id=p_tenant AND x.discrepancy_id IN (SELECT (z->>'discrepancy_id')::uuid FROM jsonb_array_elements(plan->'lines') z)) THEN
                RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
            -- C-209 names the review itself: the newest approval of exactly this document that the caller did not give. Whether it still holds is the
            -- writer's question. No approval: the nil id, and the writer answers with its own hold.
            IF NOT asked THEN
                q := q || jsonb_build_object('review_id', coalesce((SELECT v.id FROM pol.review_decision v JOIN pol.action_request r ON r.tenant_id=p_tenant AND r.id=v.request_id
                       WHERE v.tenant_id=p_tenant AND v.decision='APPROVE' AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                         AND NOT EXISTS (SELECT FROM pol.review_decision o JOIN iam._tenant_actor(p_subject, p_tenant) x ON x.principal_id=o.reviewer_id
                                          WHERE o.tenant_id=p_tenant AND o.request_id=r.id AND o.decision='APPROVE')
                       ORDER BY v.reviewed_at DESC, v.id LIMIT 1), '00000000-0000-0000-0000-000000000000')); END IF;
        END IF;
        d := plan->>'effect_digest'; cur := plan->>'currency';
    ELSE
        IF (q->>'party_id') COLLATE "C" !~ uu OR q->>'credit_limit' IS NULL OR q->>'currency' IS NULL OR q->>'valid_from' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        BEGIN PERFORM (q->>'valid_from')::timestamptz, (q->>'valid_to')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_strip_nulls(jsonb_build_object('party_id',q->'party_id','scope_id',p_scope::text,'credit_limit',q->'credit_limit','currency',q->'currency',
                                'valid_from',q->'valid_from','valid_to',q->'valid_to'));
        SELECT coalesce(max(c.version),0)+1 INTO ver FROM tre.credit_policy c WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,p_scope);
        d := tre.credit_policy_digest(p_tenant, q, ver); amt := q->>'credit_limit'; cur := q->>'currency';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT amt, cur, d, q;
END $$;

CREATE OR REPLACE FUNCTION api.ui_cash_drawers(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; ent uuid; lack text[] := '{}'; result jsonb; may boolean; no_role text;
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
    -- a difference that was counted and is not in the books (152, 169): asked for and posted by who may run a drawer here and at the root
    BEGIN PERFORM api._account_role_at(p_tenant, ent, p_business, 'CASH_OVER_SHORT', at);
    EXCEPTION WHEN object_not_in_prerequisite_state THEN no_role := 'ACCOUNT_ROLE_UNASSIGNED:CASH_OVER_SHORT'; END;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, (SELECT g.id FROM iam.scope_registry g WHERE g.tenant_id=p_tenant AND g.site_id=p_site AND g.scope_kind='SITE' AND g.valid_to IS NULL), 'ManageCashShift'); PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'ManageCashShift'); may := true;
    EXCEPTION WHEN insufficient_privilege THEN may := false; END;
    PERFORM api._aud_context(p_tenant);
    -- every drawer that is open or on hold, the last thirty that are closed, and every closed one whose difference still waits
    WITH asked AS MATERIALIZED (
        SELECT k.*, (k.document->>'cash_shift_id')::uuid AS shift_id, k.document->>'count' AS which, k.state='APPROVED' AND api._ui_vote_void(p_tenant, k.request_id, 'ManageCashShift', k.document) AS void
          FROM api._ui_open_requests(p_subject, p_tenant, 'ManageCashShift') k)
    SELECT jsonb_build_object('can_post_difference', may, 'as_of', at, 'complete', true, 'business_id', p_business, 'site_id', p_site, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site),
        'my_id', me, 'currency', (SELECT e.base_currency::text FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=ent), 'missing', to_jsonb(lack),
        -- 206: the safes of this shop: its places of the kind SAFE
        'safes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'location_code', l.location_code) ORDER BY l.location_code COLLATE "C", l.id), '[]') FROM org.location l
                   WHERE l.tenant_id=p_tenant AND l.site_id=p_site AND l.kind='SAFE' AND l.effective_from<=at),
        'drawers', coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', d.id, 'custodian_id', d.custodian_id, 'mine', d.custodian_id=me, 'opened_at', d.opened_at, 'currency', d.currency, 'state', d.now,
            'held_for', CASE WHEN d.now='HELD' THEN CASE WHEN d.close IS NOT NULL THEN 'CLOSE_COUNT' WHEN d.held_no=1 AND d.held_at=d.opened_at AND d.previous_count IS NOT NULL AND d.previous_count<>d.opening_amount THEN 'OPEN_COUNT' ELSE 'HOLD' END END,
            'can_release', d.now='HELD' AND me IS DISTINCT FROM d.custodian_id AND me IS DISTINCT FROM d.held_by, 'closed_at', d.close->>'actual_at',
            'unpaid_sales', CASE WHEN d.now<>'CLOSED' THEN (SELECT count(*) FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.cash_shift_id=d.id AND NOT o.on_credit AND api._order_unpaid(p_tenant, o.open_item_id) > 0) END,
            -- 206: what was handed over, told to the person whose drawer it is, and to everybody once the drawer has been counted at its end. An amount that
            -- went to or came from a drawer that still runs is told to the two people of it only: it says what that drawer holds
            'handovers', CASE WHEN d.custodian_id=me OR d.close IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'out', h.cash_shift_id IS NOT DISTINCT FROM d.id, 'amount', CASE WHEN d.custodian_id=me OR o.id IS NULL OR o.custodian_id=me OR EXISTS (SELECT FROM pay.cash_shift_event v
                    WHERE v.tenant_id=o.tenant_id AND v.shift_id=o.id AND v.kind='CLOSE') THEN trim_scale(h.amount)::text END,
                'currency', h.currency, 'at', h.actual_at, 'safe', (SELECT l.location_code FROM org.location l WHERE l.tenant_id=p_tenant
                    AND l.id=CASE WHEN h.cash_shift_id=d.id THEN h.to_custodian_ref ELSE h.from_custodian_ref END), 'drawer_opened_at', o.opened_at, 'drawer_mine', o.custodian_id=me)
                ORDER BY h.actual_at DESC, h.id), '[]')
              FROM pay.cash_custody h LEFT JOIN pay.cash_shift o ON o.tenant_id=h.tenant_id AND o.id=CASE WHEN h.cash_shift_id=d.id THEN h.to_cash_shift_id ELSE h.cash_shift_id END
             WHERE h.tenant_id=p_tenant AND d.id IN (h.cash_shift_id, h.to_cash_shift_id)) END)
            || CASE WHEN d.close IS NOT NULL THEN jsonb_build_object('counted', d.close->>'counted', 'expected', d.close->>'expected', 'difference', d.close->>'difference')
                    WHEN d.now='HELD' AND d.held_no=1 AND d.previous_count IS NOT NULL THEN jsonb_build_object('counted', trim_scale(d.opening_amount)::text, 'expected', trim_scale(d.previous_count)::text,
                        'difference', trim_scale(d.opening_amount-d.previous_count)::text) ELSE '{}'::jsonb END
            || jsonb_build_object('differences', (
                SELECT coalesce(jsonb_agg(jsonb_build_object('count', v.which, 'difference', v.c->'difference', 'counted_at', v.c->'actual_at', 'posted', v.c->'posted', 'why_not', w.why,
                           -- what the request and the command repeat of the count, so that nobody writes it
                           'posting', CASE WHEN NOT (v.c->>'posted')::boolean THEN jsonb_build_object('site_id', p_site, 'custodian_id', d.custodian_id, 'cash_shift_id', d.id, 'currency', d.currency, 'actual_at', v.c->'actual_at', 'sheet_id', v.c->'evidence_id') END,
                           'can_ask', may AND w.why IS NULL AND NOT (v.c->>'posted')::boolean AND NOT EXISTS (SELECT FROM asked k WHERE k.shift_id=d.id AND k.which=v.which AND k.state IN ('SUBMITTED','PENDING','APPROVED') AND NOT k.void),
                           'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                                            'can_finish', k.can_finish AND NOT k.void AND w.why IS NULL, 'vote_not_counted', k.void) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb) FROM asked k WHERE k.shift_id=d.id AND k.which=v.which))
                         ORDER BY v.which DESC), '[]'::jsonb)
                  FROM (SELECT x.which, api._cash_count(p_tenant, d.id, x.which='OPENING') AS c FROM (VALUES ('OPENING'),('CLOSE')) x(which)) v
                 CROSS JOIN LATERAL (SELECT CASE WHEN (v.c->>'posted')::boolean THEN NULL WHEN d.now='HELD' OR (d.now<>'CLOSED' AND v.which='CLOSE') THEN 'cash_shift_state' ELSE no_role END AS why) w
                 WHERE coalesce((v.c->>'difference')::numeric, 0)<>0))
            ORDER BY (d.now='CLOSED'), (d.custodian_id=me) DESC, d.opened_at DESC, d.id), '[]')) INTO result
      FROM (SELECT x.*, row_number() OVER (PARTITION BY (x.now='CLOSED') ORDER BY x.opened_at DESC, x.id) AS n
              FROM (SELECT c.*, coalesce(e.state, 'OPEN') AS now, e.event_no AS held_no, e.actual_at AS held_at, e.actor_id AS held_by,
                           (SELECT jsonb_build_object('actual_at', v.actual_at, 'counted', trim_scale(v.counted_amount)::text, 'expected', trim_scale(v.expected_amount)::text,
                                     'difference', trim_scale(v.counted_amount-v.expected_amount)::text) FROM pay.cash_shift_event v WHERE v.tenant_id=c.tenant_id AND v.shift_id=c.id AND v.kind='CLOSE') AS close
                      FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT v.* FROM pay.cash_shift_event v WHERE v.tenant_id=c.tenant_id AND v.shift_id=c.id ORDER BY v.event_no DESC LIMIT 1) e ON true
                     WHERE c.tenant_id=p_tenant AND c.site_id=p_site) x) d
     WHERE d.now<>'CLOSED' OR d.n<=30
        OR (d.opening_amount<>d.previous_count AND NOT EXISTS (SELECT FROM pay.cash_shift_event v WHERE v.tenant_id=p_tenant AND v.shift_id=d.id AND v.kind='OPENING_DIFFERENCE'))
        OR ((d.close->>'difference')::numeric<>0 AND NOT EXISTS (SELECT FROM pay.cash_shift_event v WHERE v.tenant_id=p_tenant AND v.shift_id=d.id AND v.kind='DIFFERENCE'));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
