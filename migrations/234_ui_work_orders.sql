-- 234 (PROVISIONAL number; lane L4, C10-CONNECT). Goods made from other goods on the console: Center H-21.39, card PB2, on the commands of 213, 214 and 216.
-- Read only: no table, grant, hold or registry row changes here.
--   * api.ui_work_orders (new): the orders of a shop, a business or the workspace, newest first: what is made, the materials the recipe asks for and what is in the pot, what left the shelf part by part,
--     what came out; what this person may do at the shop (may), whether the business makes goods at all (switch_on), the recipes in force, the places, the papers no entry has used, the account
--     roles that are missing, and the approvals that wait, each with the reason why it would be refused now (stale). No money.
--   * api._ui_order_materials, api._ui_item_units, api._ui_yield_sheet_once, api._ui_production_refusal (new, private): the materials of an order; the units a good is counted in; a paper serves once;
--     why the engine would refuse now what was approved, asked of the engine itself.
--   * api.ui_b04_effect_basis (231) knows RecordYield and ReverseYield: the amount of the approval is what the materials are worth in the books, so nobody types it, and nobody is asked to agree
--     to a yield that needs no second person.
--   * api._ui_involved (230): who took or brought back the materials does not count as the second person of the yield, nor who wrote a yield down for its reversal; api._ui_may_finish (230): both
--     need the right at the shop and at the root; api._ui_names (230): an order and a yield by their number and their goods for whoever approves.
--   * api.ui_stock_places (225): lists only the papers of waste, use and counts; those of production stand on their own page.
-- K-3: the five replaced bodies are checked by hash first. Renumbering: the file name, the '234' in the messages and 213, 214 and 216 in the comments. Tests: tests/app-work-orders.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_involved(uuid,text,jsonb)')) IS DISTINCT FROM 'addd2a8b867e672791c44dd5bcb316f093878eaaa84b44de966ded2590253971' THEN
        RAISE EXCEPTION '234 base differs from the reviewed body of api._ui_involved (230)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_may_finish(text,uuid,text,jsonb)')) IS DISTINCT FROM '44bffc66c852ed03af7baac3d07b17481129a2e1f7fc1bcda82ec927ebd70e5c' THEN
        RAISE EXCEPTION '234 base differs from the reviewed body of api._ui_may_finish (230)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM 'accb6c44b411b5f01bf019637a0b157e9e718c51ff7745c5933b0d910327d0f5' THEN
        RAISE EXCEPTION '234 base differs from the reviewed body of api._ui_names (230)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)')) IS DISTINCT FROM 'e0a09de0fca1c520d4f63fdd1695b3ba5907051841da51c26cf08c1f1b9d4fed' THEN
        RAISE EXCEPTION '234 base differs from the reviewed body of api.ui_b04_effect_basis (231)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_places(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '9d93f88134c6d84fb412cd2d9281c24f78f9523f1d1acae0f6c8c71772a86b08' THEN
        RAISE EXCEPTION '234 base differs from the reviewed body of api.ui_stock_places (225)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._reverse_yield_plan(uuid,jsonb)') IS NULL OR to_regclass('mfg.work_order_cancellation') IS NULL THEN RAISE EXCEPTION '234 requires 213, 214 and 216' USING ERRCODE='55000'; END IF;
END $check$;

-- each material of the recipe of an order: what the planned quantity asks for, to the last place its unit has, and what is in the pot
CREATE FUNCTION api._ui_order_materials(p_tenant uuid, p_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', r.item_id, 'item_label', m.name, 'base_uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision,
                      'planned_qty', trim_scale(round(r.qty * o.planned_qty / b.base_output_qty, u.precision::integer))::text, 'used_qty', trim_scale(coalesce(k.qty, 0))::text) ORDER BY r.o), '[]'::jsonb)
      FROM mfg.work_order o JOIN mfg.bom b ON b.tenant_id = p_tenant AND b.id = o.bom_version_ref
      CROSS JOIN LATERAL (SELECT x.item_id, sum(x.base_qty) AS qty, min(x.line_no) AS o FROM mfg.bom_line x WHERE x.tenant_id = p_tenant AND x.bom_id = b.id GROUP BY x.item_id) r
      JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = r.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
      LEFT JOIN (SELECT z.item_id, sum(z.base_qty - z.returned_qty) AS qty FROM api._work_order_inputs(p_tenant, p_order) z GROUP BY z.item_id) k ON k.item_id = r.item_id
     WHERE o.tenant_id = p_tenant AND o.id = p_order
$$;
-- the units a good is counted in: its own first, then every unit with a known conversion to it
CREATE FUNCTION api._ui_item_units(p_tenant uuid, p_item uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code) ORDER BY u.id <> i.base_uom_id, u.unit_code, u.id) FROM mdm.item i JOIN mdm.unit u ON u.tenant_id = p_tenant
     WHERE i.tenant_id = p_tenant AND i.id = p_item AND (u.id = i.base_uom_id OR u.id IN (SELECT c.from_uom_id FROM mdm.conversion c WHERE c.tenant_id = p_tenant AND c.to_uom_id = i.base_uom_id
           AND (c.item_id = i.id OR c.item_id IS NULL) AND c.effective_from <= p_at AND c.created_at <= p_at))
$$;
-- a paper and its number serve one yield (as the command asks)
CREATE FUNCTION api._ui_yield_sheet_once(p_tenant uuid, p_site uuid, p_sheet uuid, p_no text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM mfg.yield x WHERE x.tenant_id = p_tenant AND x.evidence_ref = p_sheet) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM mfg.yield x JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = x.work_order_id AND o.site_id = p_site WHERE x.tenant_id = p_tenant AND x.sheet_no = p_no) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
END $$;
-- why something that was asked for would be refused if somebody did it now: the engine's own word for it. NULL: nothing stands against it
CREATE FUNCTION api._ui_production_refusal(p_tenant uuid, p_action text, p_document jsonb, p_digest text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; oid uuid := (p_document->>'work_order_id')::uuid;
BEGIN
    BEGIN
        IF p_action = 'CancelWorkOrder' THEN
            PERFORM api._require_open_order((SELECT o.state FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = oid));
            RETURN CASE WHEN EXISTS (SELECT FROM api._work_order_inputs(p_tenant, oid) i WHERE i.base_qty <> i.returned_qty OR i.value <> i.returned_value) THEN 'work_order_has_materials' END;
        ELSIF p_action = 'RecordYield' THEN
            plan := api._record_yield_plan(p_tenant, api._record_yield_request(p_document), clock_timestamp());
            PERFORM api._aud_context(p_tenant);
            PERFORM api._ui_yield_sheet_once(p_tenant, (plan->>'site_id')::uuid, (plan->>'evidence_id')::uuid, plan->>'sheet_no');
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(p_document)); PERFORM api._aud_context(p_tenant); END IF;
    EXCEPTION WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN
        PERFORM api._aud_context(p_tenant);
        RETURN CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    -- the approval was for exactly the materials that were in the pot then
    RETURN CASE WHEN p_action = 'RecordYield' AND plan->>'effect_digest' <> p_digest AND NOT (plan->>'recipe_followed')::boolean THEN 'YIELD_APPROVAL_HELD' END;
END $$;
ALTER FUNCTION api._ui_order_materials(uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_order_materials(uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api._ui_item_units(uuid, uuid, timestamptz) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_item_units(uuid, uuid, timestamptz) FROM PUBLIC;
ALTER FUNCTION api._ui_yield_sheet_once(uuid, uuid, uuid, text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_yield_sheet_once(uuid, uuid, uuid, text) FROM PUBLIC;
ALTER FUNCTION api._ui_production_refusal(uuid, text, jsonb, text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_production_refusal(uuid, text, jsonb, text) FROM PUBLIC;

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
        -- within the order the command asks for no approval, so none is opened, unless a settled count already saw the goods (231)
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
    ELSIF p_action = 'ManageCashShift' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a drawer is counted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- of the steps of a drawer only this one has an amount and an approval. The approver reads what differs; what a running drawer began with is not told
        IF q->>'action' IS DISTINCT FROM 'POST_DIFFERENCE' THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        plan := api._cash_difference_plan(p_tenant, api._manage_cash_shift_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
        q := q || jsonb_build_object('count', coalesce(plan->>'count', 'CLOSE'), 'difference', plan->'difference')
               || CASE WHEN plan ? 'count' THEN '{}'::jsonb ELSE jsonb_build_object('counted', plan->'counted', 'expected', plan->'expected') END;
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

CREATE OR REPLACE FUNCTION api.ui_stock_places(p_subject text, p_tenant uuid, p_scope uuid, p_location uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ok boolean; root boolean; worth boolean; a text;
        loc record; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    root := place.scope_kind='TENANT'; ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); worth := root;
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        FOREACH a IN ARRAY CASE WHEN root THEN ARRAY['RecordDisposition'] ELSE ARRAY['IssueStock','RecordCount','RegisterStockSheetEvidence','DispatchStock'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: stock places are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_location IS NULL AND p_after IS NOT NULL THEN RAISE EXCEPTION 'invalid stock place request' USING ERRCODE='22023'; END IF;

    IF p_location IS NULL THEN
        WITH waiting AS MATERIALIZED (
            SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb AS doc FROM ops.artifact_provenance v
              JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
              JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
              WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
              -- the papers of transfers and of production stand on their own pages
              AND convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_kind' IN ('ISSUE','WASTE','COUNT')
              AND NOT EXISTS (SELECT FROM inv.stock_issue x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.count_session x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              ORDER BY f.created_at DESC, v.artifact_id LIMIT 201)
        SELECT jsonb_build_object(
            -- a sheet serves one command; the newest 200 that none has used
            'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', n.artifact_id, 'sheet_no', n.doc->>'sheet_no', 'sheet_kind', n.doc->>'sheet_kind',
                          'site_id', n.site_id, 'site_label', n.name, 'registered_at', n.created_at) ORDER BY n.created_at DESC, n.artifact_id), '[]'::jsonb)
                         FROM (SELECT * FROM waiting ORDER BY created_at DESC, artifact_id LIMIT 200) n),
            'more_sheets', (SELECT count(*)>200 FROM waiting),
            'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'location_kind', l.kind, 'site_id', s.id, 'site_label', s.name)
                          ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                         FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                        WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
                          AND (place.business_id IS NULL OR s.business_id=place.business_id)),
            -- waste asked for and not recorded yet, while its sheet is still unused. Each carries a ceiling, so only who sees worth sees one
            'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                          'can_finish', k.can_finish, 'approved_limit', z.payload->>'amount', 'currency', z.payload->>'currency', 'sheet_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no',
                          'site_id', s.id, 'site_label', s.name, 'location_code', l.location_code, 'item_label', i.name, 'unit', u.unit_code,
                          'waste', (k.document-'evidence_ids') || jsonb_build_object('sheet_id', k.document->'evidence_ids'->0)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                         FROM api._ui_open_requests(p_subject, p_tenant, 'RecordDisposition') k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
                         JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=(k.document->'evidence_ids'->>0)::uuid
                         JOIN org.location l ON l.tenant_id=p_tenant AND l.id=(k.document->>'location_id')::uuid JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                         JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=(k.document->>'item_id')::uuid JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=(k.document->>'uom_id')::uuid
                        WHERE worth AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
                          AND NOT EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=f.id)),
            'rows', '[]'::jsonb, 'next_after', NULL) INTO result;
    ELSE
        SELECT l.id, s.id AS site_id, s.business_id, be.entity_id INTO loc FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
          JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.association_period @> at
         WHERE l.tenant_id=p_tenant AND l.id=p_location AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
           AND (place.business_id IS NULL OR s.business_id=place.business_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_location_unknown' USING ERRCODE='23503'; END IF;
        SELECT i.name, k.id INTO edge FROM inv.stock_account k JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=k.item_id
         WHERE k.tenant_id=p_tenant AND k.id=p_after AND k.location_id=loc.id AND k.title_entity_id=loc.entity_id;
        IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'stock_account_unknown' USING ERRCODE='23503'; END IF;
        -- by item name, 200 at a time; the next page starts after the last account shown
        WITH page AS MATERIALIZED (
            SELECT k.id, k.item_id, i.name, i.base_uom_id FROM inv.stock_account k JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=k.item_id
             WHERE k.tenant_id=p_tenant AND k.location_id=loc.id AND k.title_entity_id=loc.entity_id AND (edge.id IS NULL OR (i.name, k.id)>(edge.name, edge.id))
             ORDER BY i.name, k.id LIMIT 201),
        shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.name, p.id) AS n FROM page p),
        units AS MATERIALIZED (
            SELECT z.item_id, jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code) ORDER BY NOT z.base, u.unit_code, u.id) AS list
              FROM (SELECT x.item_id, x.base_uom_id AS uom_id, true AS base FROM shown x UNION
                    SELECT x.item_id, c.from_uom_id, false FROM mdm.conversion c JOIN shown x ON x.base_uom_id=c.to_uom_id
                     WHERE c.tenant_id=p_tenant AND (c.item_id=x.item_id OR c.item_id IS NULL) AND c.from_uom_id<>x.base_uom_id AND c.effective_from<=at AND c.created_at<=at) z
              JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id GROUP BY z.item_id),
        -- never at a site: who counts there must not read what the books hold
        held AS MATERIALIZED (
            SELECT v.account_id, sum(v.q) AS qty FROM (SELECT m.to_account_id AS account_id, m.qty AS q FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.to_account_id IN (SELECT x.id FROM shown x)
                    UNION ALL SELECT m.from_account_id, -m.qty FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.from_account_id IN (SELECT x.id FROM shown x)) v GROUP BY v.account_id),
        worth AS MATERIALIZED (SELECT t.* FROM (SELECT array_agg(x.item_id) AS items FROM shown x WHERE root) y, api._ui_pool_totals(p_tenant, loc.entity_id, loc.business_id, loc.site_id, y.items) t WHERE root)
        SELECT jsonb_build_object('location_id', loc.id, 'site_id', loc.site_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('account_id', x.id, 'item_id', x.item_id, 'item_label', x.name,
                    'base_uom_id', x.base_uom_id, 'base_unit', b.unit_code,
                    'units', y.list) || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(q.qty, 0))::text,
                        'average_cost', CASE WHEN t.qty>0 THEN trim_scale(round(t.value/t.qty, 8))::text END) ELSE '{}'::jsonb END ORDER BY x.n) FILTER (WHERE x.n<=200), '[]'::jsonb),
                 'next_after', CASE WHEN count(*)>200 THEN (array_agg(x.id) FILTER (WHERE x.n=200))[1] END) INTO result
          FROM shown x JOIN mdm.unit b ON b.tenant_id=p_tenant AND b.id=x.base_uom_id JOIN units y ON y.item_id=x.item_id
          LEFT JOIN held q ON q.account_id=x.id LEFT JOIN worth t ON t.item_id=x.item_id;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE FUNCTION api.ui_work_orders(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_after uuid, p_show text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; root uuid; sit uuid; biz uuid; sc uuid; ok boolean; votes boolean; a text; me uuid; edge record; b record;
        can jsonb := '{}'::jsonb; lack jsonb := '[]'::jsonb; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_show IS NOT NULL AND p_show <> 'OPEN' THEN RAISE EXCEPTION 'invalid work order list request' USING ERRCODE='22023'; END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        -- at a shop: who releases, takes, brings back, finishes, undoes or writes the paper there; at the root: who asks for an approval
        FOREACH a IN ARRAY CASE WHEN place.scope_kind='TENANT' THEN ARRAY['RecordYield','ReverseYield','CancelWorkOrder'] ELSE ARRAY['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield','ReverseYield','RegisterStockSheetEvidence'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: production is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    root := mdm._tenant_root(p_tenant); sit := coalesce(p_site, place.site_id); biz := place.business_id;
    IF sit IS NOT NULL THEN
        SELECT s.business_id INTO biz FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=sit AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'site_unknown' USING ERRCODE='23503'; END IF;
        -- what this person may do at this shop: a page offers no form that would only be refused. Asking for an approval, taking a yield back and cancelling need the right at the root
        sc := api._site_scope(p_tenant, sit);
        FOR b IN SELECT k.* FROM (VALUES ('release','ReleaseWorkOrder',true,false), ('take','ConsumeInputs',true,false), ('give_back','ReturnInputs',true,false), ('finish','RecordYield',true,false), ('ask_finish','RecordYield',false,true),
                                         ('cancel','CancelWorkOrder',false,true), ('undo','ReverseYield',true,true)) k(name, action, here, above) LOOP
            BEGIN
                IF b.here THEN PERFORM api._prove_scoped(p_subject, p_tenant, sc, b.action); END IF;
                IF b.above THEN PERFORM api._prove_scoped(p_subject, p_tenant, root, b.action); END IF;
                can := can || jsonb_build_object(b.name, true);
            EXCEPTION WHEN insufficient_privilege THEN can := can || jsonb_build_object(b.name, false); END;
        END LOOP;
    END IF;
    votes := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, root), false);
    PERFORM api._aud_context(p_tenant);
    -- newest first, 100 at a time; the next page starts after the last one shown
    SELECT o.created_at, o.id INTO edge FROM mfg.work_order o WHERE o.tenant_id=p_tenant AND o.id=p_after AND (sit IS NULL OR o.site_id=sit) AND (biz IS NULL OR o.business_id=biz);
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'work_order_unknown' USING ERRCODE='23503'; END IF;
    -- what the books need before an order can be released, or its loss written off: said here, before anybody fills in a form
    FOR b IN SELECT x.id, x.name, be.entity_id FROM org.business x JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=x.id AND be.association_period @> at
              WHERE x.tenant_id=p_tenant AND x.state='ACTIVE' AND (biz IS NULL OR x.id=biz) ORDER BY x.name, x.id LOOP
        FOREACH a IN ARRAY ARRAY['WORK_IN_PROGRESS','STOCK_WASTE'] LOOP
            BEGIN PERFORM api._account_role_at(p_tenant, b.entity_id, b.id, a, at);
            EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || jsonb_build_array(jsonb_build_object('business_id', b.id, 'business_label', b.name, 'role_key', a)); END;
        END LOOP;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    WITH page AS MATERIALIZED (
        SELECT o.* FROM mfg.work_order o WHERE o.tenant_id=p_tenant AND (sit IS NULL OR o.site_id=sit) AND (biz IS NULL OR o.business_id=biz)
           AND (p_after IS NULL OR (o.created_at, o.id)<(edge.created_at, edge.id)) AND (p_show IS NULL OR o.state IN ('RELEASED','IN_PROGRESS')) ORDER BY o.created_at DESC, o.id DESC LIMIT 101),
    shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p),
    -- the recipe in force now, one for each good
    recipe AS MATERIALIZED (SELECT DISTINCT ON (x.business_id, x.output_item_id) x.* FROM mfg.bom x WHERE x.tenant_id=p_tenant AND (biz IS NULL OR x.business_id=biz) AND x.effective_from<=at
                             ORDER BY x.business_id, x.output_item_id, x.revision DESC),
    sheets AS MATERIALIZED (
        SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
         WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND d.doc->>'sheet_kind' IN ('INPUT_USE','INPUT_RETURN','YIELD') AND (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz)
           AND NOT EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id=p_tenant AND x.evidence_ref=v.artifact_id) AND NOT EXISTS (SELECT FROM mfg.input_return x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
           AND NOT EXISTS (SELECT FROM mfg.yield x WHERE x.tenant_id=p_tenant AND x.evidence_ref=v.artifact_id) AND NOT EXISTS (SELECT FROM mfg.yield_reversal x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
         ORDER BY f.created_at DESC, v.artifact_id LIMIT 201),
    asked AS MATERIALIZED (
        SELECT k.request_id, k.state, k.mine, k.asked_at, k.valid_until, k.can_finish, k.document, x.action, z.payload->>'effect_digest' AS digest, z.payload->>'amount' AS amount, NULL::uuid AS review_id,
               CASE x.action WHEN 'RecordYield' THEN (k.document->>'work_order_id')::uuid ELSE (SELECT y.work_order_id FROM mfg.yield y WHERE y.tenant_id=p_tenant AND y.id=(k.document->>'yield_id')::uuid) END AS order_id
          FROM (VALUES ('RecordYield'), ('ReverseYield')) x(action) CROSS JOIN LATERAL api._ui_open_requests(p_subject, p_tenant, x.action) k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
        UNION ALL
        -- a cancellation is a reviewed request of its own (052): only who asked applies it, with the approval it names
        SELECT r.id, r.state, r.requested_by=me, r.created_at, v.valid_until, r.requested_by=me AND r.state='APPROVED' AND api._ui_may_finish(p_subject, p_tenant, 'CancelWorkOrder', r.payload->'requested_payload'),
               r.payload->'requested_payload', 'CancelWorkOrder', NULL, NULL,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1), (r.payload->'requested_payload'->>'work_order_id')::uuid
          FROM pol.action_request r JOIN pol.review_intent_binding v ON v.tenant_id=p_tenant AND v.request_id=r.id
         WHERE r.tenant_id=p_tenant AND r.scope_id=root AND r.action_key='CancelWorkOrder' AND (r.requested_by=me OR votes) AND r.state IN ('SUBMITTED','PENDING','APPROVED') AND v.valid_until>at)
    SELECT jsonb_build_object('as_of', at, 'business_id', biz, 'site_id', sit,
        -- NULL where this is not one shop
        'may', CASE WHEN sit IS NOT NULL THEN can END, 'switch_on', CASE WHEN biz IS NOT NULL THEN api._makes_goods(p_tenant, biz, at) END, 'missing_roles', lack,
        'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('bom_version_id', x.id, 'business_id', x.business_id, 'output_item_id', x.output_item_id, 'item_label', i.name, 'base_uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision,
                       'base_output_qty', trim_scale(x.base_output_qty)::text, 'can_make', coalesce(f.may, false),
                       'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', m.name, 'base_qty', trim_scale(l.qty)::text, 'unit', w.unit_code) ORDER BY l.o)
                                   FROM (SELECT z.item_id, sum(z.base_qty) AS qty, min(z.line_no) AS o FROM mfg.bom_line z WHERE z.tenant_id=p_tenant AND z.bom_id=x.id GROUP BY z.item_id) l
                                   JOIN mdm.item m ON m.tenant_id=p_tenant AND m.id=l.item_id JOIN mdm.unit w ON w.tenant_id=p_tenant AND w.id=m.base_uom_id)) ORDER BY i.name, x.id), '[]'::jsonb)
                      FROM recipe x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.output_item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id
                      LEFT JOIN LATERAL (SELECT p.can_manufacture AND p.can_stock AND p.state<>'SUSPENDED' AS may FROM mdm.business_item_profile p WHERE p.tenant_id=p_tenant AND p.business_id=x.business_id AND p.item_id=x.output_item_id AND p.effective_from<=at
                                          ORDER BY p.effective_from DESC, p.revision DESC LIMIT 1) f ON true),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'site_id', s.id, 'site_label', s.name) ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                     FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                    WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.kind<>'SAFE' AND l.effective_from<=at AND org.site_state(p_tenant, s.id, at)='ACTIVE' AND (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz)),
        'orders', (SELECT coalesce(jsonb_agg(jsonb_build_object('work_order_id', o.id, 'work_order_no', o.work_order_no, 'state', o.state, 'site_id', s.id, 'site_label', s.name, 'output_item_id', o.output_item_id, 'item_label', i.name,
                      'base_uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision, 'units', api._ui_item_units(p_tenant, i.id, at), 'planned_qty', trim_scale(o.planned_qty)::text, 'planned_start', o.planned_start,
                      'open_from', api._work_order_open_from(p_tenant, o.id), 'by_lot', coalesce(k.tracking_mode='LOT', false), 'expiry_required', coalesce(k.expiry_required, false),
                      'materials', (SELECT jsonb_agg(m || jsonb_build_object('units', api._ui_item_units(p_tenant, (m->>'item_id')::uuid, at)) ORDER BY n) FROM jsonb_array_elements(api._ui_order_materials(p_tenant, o.id)) WITH ORDINALITY q(m, n)),
                      -- what left the shelf for it, part by part, and how much of each part came back: a return names the two references
                      'taken', (SELECT coalesce(jsonb_agg(jsonb_build_object('issue_ref', z.record_id, 'source_line_id', z.line_id, 'item_id', z.item_id, 'item_label', m.name, 'base_uom_id', m.base_uom_id, 'lot_code', t.lot_code, 'location_code', l.location_code,
                                     'base_qty', trim_scale(z.base_qty)::text, 'returned_qty', trim_scale(z.returned_qty)::text, 'actual_at', w.actual_at, 'sheet_no', w.sheet_no) ORDER BY z.recorded_at, z.record_id, z.line_no, z.part_no), '[]'::jsonb)
                                  FROM api._work_order_inputs(p_tenant, o.id) z JOIN mfg.wip_record w ON w.tenant_id=p_tenant AND w.id=z.record_id JOIN mdm.item m ON m.tenant_id=p_tenant AND m.id=z.item_id
                                  JOIN org.location l ON l.tenant_id=p_tenant AND l.id=z.location_id LEFT JOIN inv.stock_lot t ON t.tenant_id=p_tenant AND t.id=z.lot_id),
                      -- NULL while nothing came out of it, and again after that was taken back
                      'made', (SELECT jsonb_build_object('yield_id', y.id, 'output_qty', trim_scale(y.output_qty)::text, 'waste_qty', trim_scale(y.waste_qty)::text, 'made_at', y.actual_at, 'sheet_no', y.sheet_no,
                                     'lots', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id))), '[]'::jsonb) FROM mfg.yield_output_line l
                                                JOIN inv.stock_lot t ON t.tenant_id=p_tenant AND t.id=l.lot_id WHERE l.tenant_id=p_tenant AND l.parent_id=y.id))
                                 FROM mfg.yield y WHERE y.tenant_id=p_tenant AND y.work_order_id=o.id AND NOT EXISTS (SELECT FROM mfg.yield_reversal r WHERE r.tenant_id=p_tenant AND r.yield_id=y.id))) ORDER BY o.n), '[]'::jsonb)
                     FROM shown o JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=o.output_item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id
                     LEFT JOIN LATERAL api._stock_tracking(p_tenant, o.business_id, o.output_item_id) k ON true WHERE o.n<=100),
        'next_after', (SELECT CASE WHEN count(*)>100 THEN (array_agg(o.id) FILTER (WHERE o.n=100))[1] END FROM shown o),
        -- a paper serves one entry; the newest 200 that none has used
        'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', n.artifact_id, 'sheet_no', n.doc->>'sheet_no', 'sheet_kind', n.doc->>'sheet_kind', 'site_id', n.site_id, 'site_label', n.name, 'registered_at', n.created_at)
                          ORDER BY n.created_at DESC, n.artifact_id), '[]'::jsonb) FROM (SELECT * FROM sheets ORDER BY created_at DESC, artifact_id LIMIT 200) n),
        'more_sheets', (SELECT count(*)>200 FROM sheets),
        -- what was asked for and is not done yet, whole, so whoever asked can finish later; stale: why the engine would refuse it now, in its own words
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', k.action, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                          'can_finish', k.can_finish AND w.why IS NULL AND NOT v.void, 'vote_not_counted', v.void, 'stale', w.why, 'work_order_id', o.id, 'work_order_no', o.work_order_no, 'site_id', s.id, 'site_label', s.name)
                          || CASE k.action WHEN 'CancelWorkOrder' THEN jsonb_build_object('review_id', k.review_id, 'cancellation', k.document)
                               WHEN 'ReverseYield' THEN jsonb_build_object('reversal', (k.document-'evidence_id') || jsonb_build_object('sheet_id', k.document->'evidence_id'))
                               ELSE jsonb_build_object('yield', (k.document-'cost_evidence_ids'-'final') || jsonb_build_object('sheet_id', k.document->'cost_evidence_ids'->0,
                                    'output_lines', (SELECT coalesce(jsonb_agg(x-'line_key' ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(k.document->'output_lines') WITH ORDINALITY q(x, n)),
                                    'waste_lines', (SELECT coalesce(jsonb_agg(x-'line_key' ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(k.document->'waste_lines') WITH ORDINALITY q(x, n)))) END ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                       FROM asked k JOIN mfg.work_order o ON o.tenant_id=p_tenant AND o.id=k.order_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=o.site_id
                       CROSS JOIN LATERAL (SELECT api._ui_production_refusal(p_tenant, k.action, k.document, k.digest) AS why) w
                       CROSS JOIN LATERAL (SELECT k.state='APPROVED' AND api._ui_vote_void(p_tenant, k.request_id, k.action, k.document) AS void) v
                      WHERE (sit IS NULL OR o.site_id=sit) AND (biz IS NULL OR o.business_id=biz))) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_work_orders(text, uuid, uuid, uuid, uuid, text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_work_orders(text, uuid, uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_work_orders(text, uuid, uuid, uuid, uuid, text) TO c10_app_writer;
