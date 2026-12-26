-- 244 (PROVISIONAL number; lane L4, C10-CONNECT). Goods that become other goods, or the same goods in another lot, on the console: C-038 TransformLot (engine 215).
-- Read only: no table, grant, hold or registry row changes here.
--   * api.ui_transformations (new): the entries of a shop, a business or the workspace, newest first: what went in, what came out and what was lost; what this person may do at the shop (may), whether the
--     business makes goods at all (switch_on), the rule in force (method), the account roles that are missing, the places, the goods that may stand on a line, what is on the shelves (only at the
--     root, for who asks), the papers no entry has used, and the approvals that wait, each with the reason why it would be refused now (stale). No money.
--   * api._ui_transform_worth, api._ui_transform_refusal (new, private): what the goods that go in are worth in the books now, taken line by line and lot by lot as the command does; and what would
--     stand against the entry: nobody is asked to agree to something that can only be refused.
--   * api.ui_b04_effect_basis (243) knows TransformLot: the amount of the approval comes from the books, so nobody types it.
--   * api._ui_may_finish (243): the right at the shop and at the root; api._ui_names (243): a registered method by its version; api.ui_stock_documents (240): such a movement says CHANGED, not OTHER.
-- K-3: the four replaced bodies are checked by hash first. Renumbering: the file name, the '244' in the messages and 215 in the comments. Tests: tests/app-transform.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_may_finish(text,uuid,text,jsonb)')) IS DISTINCT FROM '60b876b37e7e095e4f089bb13a625b2fe62ca740726536572fdc9a48632d9d65' THEN
        RAISE EXCEPTION '244 base differs from the reviewed body of api._ui_may_finish (243)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM 'b85f05cc756678664f434948f5a5d4e419a038c7187689347a3f560bdfb0a5ba' THEN
        RAISE EXCEPTION '244 base differs from the reviewed body of api._ui_names (243)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)')) IS DISTINCT FROM '628d0c734af5e4f20e926c13ac0fff283bf7379c3893e74756534233ce5c0d7c' THEN
        RAISE EXCEPTION '244 base differs from the reviewed body of api.ui_b04_effect_basis (243)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM '3250d6abddc74704d77ec0ff8e6c3f77627440380e0830911b4ce10b45dfba27' THEN
        RAISE EXCEPTION '244 base differs from the reviewed body of api.ui_stock_documents (240)' USING ERRCODE='55000'; END IF;
END $check$;

DO $needs$ BEGIN
    IF to_regprocedure('api._transform_lot_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._ui_item_units(uuid,uuid,timestamptz)') IS NULL THEN RAISE EXCEPTION '244 requires 215 and the page of work orders' USING ERRCODE='55000'; END IF;
END $needs$;

-- what goes in, at its worth in the books now; what the command would refuse is refused here by the same name
CREATE FUNCTION api._ui_transform_worth(p_tenant uuid, p_plan jsonb) RETURNS numeric
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ent uuid := (p_plan->>'entity_id')::uuid; biz uuid := (p_plan->>'business_id')::uuid; sit uuid := (p_plan->>'site_id')::uuid; act timestamptz := timestamptz 'epoch' + (p_plan->>'act')::bigint * interval '1 microsecond';
        no text := p_plan->>'sheet_no'; pools jsonb; pool jsonb; ln jsonb; lt jsonb; took uuid[] := '{}'; qty numeric; worth numeric; val numeric; total numeric := 0;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF EXISTS (SELECT FROM mfg.transformation x WHERE x.tenant_id = p_tenant AND x.evidence_ref = (p_plan->>'evidence_id')::uuid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM mfg.transformation x WHERE x.tenant_id = p_tenant AND x.site_id = sit AND x.sheet_no = no) THEN RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- all that one shelf must give, in how many lines it may stand
    IF EXISTS (SELECT FROM (SELECT (x->>'location_id')::uuid AS loc, (x->>'item_id')::uuid AS item, sum((x->>'base_qty')::numeric) AS want FROM jsonb_array_elements(p_plan->'input_lines') x GROUP BY 1, 2) w
                WHERE w.want > coalesce((SELECT sum(CASE WHEN m.to_account_id = a.id THEN m.qty ELSE -m.qty END) FROM inv.stock_account a JOIN inv.movement m ON m.tenant_id = p_tenant AND a.id IN (m.to_account_id, m.from_account_id)
                         WHERE a.tenant_id = p_tenant AND a.location_id = w.loc AND a.item_id = w.item AND a.title_entity_id = ent), 0)) THEN
        RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;
    SELECT jsonb_object_agg(t.item_id::text, jsonb_build_array(t.qty::text, t.value::text)) INTO pools
      FROM api._ui_pool_totals(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(p_plan->'input_lines') x)) t;
    -- line by line and lot by lot, as the command takes them: each part has its share of what is left in the books, half up at eight places
    FOR ln IN SELECT x FROM jsonb_array_elements(p_plan->'input_lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        FOR lt IN SELECT x FROM jsonb_array_elements(api._issue_lot_split(p_tenant, ent, biz, (ln->>'item_id')::uuid, (ln->>'location_id')::uuid, (ln->>'base_qty')::numeric, (ln->>'lot_id')::uuid, act)) WITH ORDINALITY t(x, o) ORDER BY o LOOP
            pool := pools->(ln->>'item_id'); qty := (pool->>0)::numeric; worth := (pool->>1)::numeric;
            val := api._value_share(worth, (lt->>'qty')::numeric, qty); total := total + val; took := took || (lt->>'lot_id')::uuid;
            pools := pools || jsonb_build_object(ln->>'item_id', jsonb_build_array((qty - (lt->>'qty')::numeric)::text, (worth - val)::text));
        END LOOP;
    END LOOP;
    -- the same goods in another lot keep their age, and no lot is made of itself
    IF EXISTS (SELECT FROM jsonb_array_elements(p_plan->'output_lines') x JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = ANY (took) AND z.item_id = (x->>'item_id')::uuid
                WHERE api._lot_expiry(p_tenant, z.id) < coalesce((x->>'expiry_date')::date, 'infinity'::date)) THEN RAISE EXCEPTION 'transform_makes_goods_younger' USING ERRCODE='23514'; END IF;
    IF api._lots_made_of(p_tenant, array_remove(took, NULL), ARRAY(SELECT z.id FROM jsonb_array_elements(p_plan->'output_lines') x JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.item_id = (x->>'item_id')::uuid AND z.lot_code = x->>'lot_code')) THEN
        RAISE EXCEPTION 'made_lot_of_itself' USING ERRCODE='23514'; END IF;
    RETURN total;
END $$;
ALTER FUNCTION api._ui_transform_worth(uuid, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_transform_worth(uuid, jsonb) FROM PUBLIC;
-- why something that was asked for would be refused if somebody did it now: the engine's own word for it. NULL: nothing stands against it
CREATE FUNCTION api._ui_transform_refusal(p_tenant uuid, p_document jsonb, p_amount text, p_digest text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; worth numeric;
BEGIN
    BEGIN
        plan := api._transform_lot_plan(p_tenant, api._transform_lot_request(p_document), clock_timestamp());
        worth := api._ui_transform_worth(p_tenant, plan);
    EXCEPTION WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN
        PERFORM api._aud_context(p_tenant);
        RETURN CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    RETURN CASE WHEN plan->>'effect_digest' <> p_digest THEN 'TRANSFORM_APPROVAL_HELD' WHEN worth > p_amount::numeric THEN 'TRANSFORM_ABOVE_APPROVAL_HELD' END;
END $$;
ALTER FUNCTION api._ui_transform_refusal(uuid, jsonb, text, text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_transform_refusal(uuid, jsonb, text, text) FROM PUBLIC;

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
    ELSIF p_action IN ('ReverseOperatingExpense','ReclassifyOperatingExpense') THEN
        sc := api._ui_expense_scope(p_tenant, (p_document->>'expense_voucher_id')::uuid);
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
    -- the method a request rests on, by its version
    UNION ALL SELECT i.id, 'METHOD', t.version_key, NULL FROM ids i JOIN pol.registered_definition t ON t.tenant_id = p_tenant AND t.id = i.id AND t.family_key = 'method_version_ref'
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','TransformLot','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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
    ELSIF p_action = 'ReclassifyOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is moved to another account only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reclassification_plan(p_tenant, api._expense_reclassification_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'TransformLot' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods become other goods only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._transform_lot_plan(p_tenant, api._transform_lot_request(q), clock_timestamp());
        -- nobody types the amount: it is what the goods that go in are worth in the books now, and it goes up to the six places an approval carries
        d := plan->>'effect_digest'; amt := trim_scale(ceil(api._ui_transform_worth(p_tenant, plan) * 1000000) * 0.000001)::text; cur := plan->>'currency';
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
               r.payload->'requested_payload'->>'reason' AS reason, r.payload->'requested_payload'->>'evidence_id' AS evidence_id,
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
               coalesce(z.sheet_no, t.sheet_no, cs.sheet_no), m.id, u.created_at, m.origin_namespace, m.goes_in, m.original_movement_id,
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
               -- counted since: the books stand on the count, so the engine takes nothing older back (225)
               'counted_after', c.after, 'can_reverse', x.undone_at IS NULL AND NOT c.after AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text
      LEFT JOIN LATERAL (SELECT api._stock_counted_after(p_tenant, x.account_id, x.happened) AS after WHERE p_report='stock_movements') c ON true
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

CREATE FUNCTION api.ui_transformations(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); place iam.scope_registry; root uuid; sit uuid; biz uuid; ent uuid; ok boolean; a text; edge record; lack jsonb := '[]'::jsonb;
        above boolean := false; here boolean := false; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        -- at a shop: who does it or writes the paper; at the root: who asks for the approval
        FOREACH a IN ARRAY CASE WHEN place.scope_kind='TENANT' THEN ARRAY['TransformLot'] ELSE ARRAY['TransformLot','RegisterStockSheetEvidence'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods that became other goods are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    root := mdm._tenant_root(p_tenant); sit := coalesce(p_site, place.site_id); biz := place.business_id;
    IF sit IS NOT NULL THEN
        SELECT s.business_id, be.entity_id INTO biz, ent FROM org.site s LEFT JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.association_period @> at
         WHERE s.tenant_id=p_tenant AND s.id=sit AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'site_unknown' USING ERRCODE='23503'; END IF;
        -- what this person may do at this shop. Asking needs the right at the root, doing it needs both
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, root, 'TransformLot'); above := true; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, api._site_scope(p_tenant, sit), 'TransformLot'); here := true; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        PERFORM api._aud_context(p_tenant);
        -- what the books need first: said here, before anybody fills in a form
        IF ent IS NOT NULL THEN
            FOREACH a IN ARRAY ARRAY['INVENTORY','WORK_IN_PROGRESS'] LOOP
                BEGIN PERFORM api._account_role_at(p_tenant, ent, biz, a, at);
                EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || to_jsonb(a); END;
            END LOOP;
        END IF;
        PERFORM api._aud_context(p_tenant);
    END IF;
    -- newest first, 100 at a time; the next page starts after the last one shown
    SELECT t.created_at, t.id INTO edge FROM mfg.transformation t WHERE t.tenant_id=p_tenant AND t.id=p_after AND (sit IS NULL OR t.site_id=sit) AND (biz IS NULL OR t.business_id=biz);
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'transformation_unknown' USING ERRCODE='23503'; END IF;
    WITH page AS MATERIALIZED (
        SELECT t.* FROM mfg.transformation t WHERE t.tenant_id=p_tenant AND (sit IS NULL OR t.site_id=sit) AND (biz IS NULL OR t.business_id=biz) AND (p_after IS NULL OR (t.created_at, t.id)<(edge.created_at, edge.id))
         ORDER BY t.created_at DESC, t.id DESC LIMIT 101),
    shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p),
    goods AS MATERIALIZED (
        SELECT i.id, i.name, i.base_uom_id, f.can_manufacture, k.tracking_mode, k.expiry_required FROM (
            SELECT DISTINCT ON (p.item_id) p.item_id, p.can_stock, p.can_manufacture, p.state FROM mdm.business_item_profile p WHERE sit IS NOT NULL AND p.tenant_id=p_tenant AND p.business_id=biz AND p.effective_from<=at
             ORDER BY p.item_id, p.effective_from DESC, p.revision DESC) f JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=f.item_id CROSS JOIN LATERAL api._stock_tracking(p_tenant, biz, i.id) k
         WHERE f.can_stock AND f.state<>'SUSPENDED' ORDER BY i.name, i.id LIMIT 1001),
    -- only for who asks, at the root: who counts at a shop must not read what the books hold
    shelf AS MATERIALIZED (
        SELECT x.location_id, x.item_id, x.lot_id, sum(x.q) AS qty FROM (
            SELECT k.location_id, k.item_id, k.lot_id, m.qty AS q FROM inv.stock_account k JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id AND l.site_id=sit JOIN inv.movement m ON m.tenant_id=p_tenant AND m.to_account_id=k.id
             WHERE place.scope_kind='TENANT' AND k.tenant_id=p_tenant AND k.title_entity_id=ent
            UNION ALL
            SELECT k.location_id, k.item_id, k.lot_id, -m.qty FROM inv.stock_account k JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id AND l.site_id=sit JOIN inv.movement m ON m.tenant_id=p_tenant AND m.from_account_id=k.id
             WHERE place.scope_kind='TENANT' AND k.tenant_id=p_tenant AND k.title_entity_id=ent) x GROUP BY x.location_id, x.item_id, x.lot_id HAVING sum(x.q)>0),
    sheets AS MATERIALIZED (
        SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
         WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND d.doc->>'sheet_kind'='TRANSFORM' AND (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz)
           AND NOT EXISTS (SELECT FROM mfg.transformation x WHERE x.tenant_id=p_tenant AND x.evidence_ref=v.artifact_id) ORDER BY f.created_at DESC, v.artifact_id LIMIT 201)
    SELECT jsonb_build_object('as_of', at, 'business_id', biz, 'site_id', sit,
        -- NULL where this is not one shop
        'may', CASE WHEN sit IS NOT NULL THEN jsonb_build_object('ask', above, 'change', here AND above) END, 'switch_on', CASE WHEN biz IS NOT NULL THEN api._makes_goods(p_tenant, biz, at) END, 'missing_roles', lack,
        -- the rule every entry rests on: the newest in force. NULL: nobody has registered one yet
        'method', (SELECT jsonb_build_object('method_version_id', d.id, 'version_key', d.version_key) FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref'
                      AND d.schema_version='c10.transform-method/1' AND d.effective_from<=at AND (d.effective_to IS NULL OR d.effective_to>at) ORDER BY d.effective_from DESC, d.id LIMIT 1),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'site_id', s.id, 'site_label', s.name) ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                     FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                    WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.kind<>'SAFE' AND l.effective_from<=at AND org.site_state(p_tenant, s.id, at)='ACTIVE' AND (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz)),
        -- what may stand on a line at this shop, by name; goods set against each other are kept in one unit (base_uom_id)
        'goods', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.id, 'item_label', g.name, 'base_uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision, 'units', api._ui_item_units(p_tenant, g.id, at),
                      'can_make', g.can_manufacture, 'by_lot', coalesce(g.tracking_mode='LOT', false), 'expiry_required', coalesce(g.expiry_required, false)) ORDER BY g.name, g.id), '[]'::jsonb)
                    FROM (SELECT * FROM goods ORDER BY name, id LIMIT 1000) g JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=g.base_uom_id),
        'more_goods', (SELECT count(*)>1000 FROM goods),
        -- NULL: not one shop, or not read at the root. A lot that is over stands here too, and does not leave
        'shelves', CASE WHEN sit IS NOT NULL AND place.scope_kind='TENANT' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', z.location_id, 'item_id', z.item_id, 'quantity', z.qty, 'lots', z.lots) ORDER BY z.location_code, z.name, z.item_id), '[]'::jsonb)
                      FROM (SELECT h.location_id, l.location_code, h.item_id, g.name, trim_scale(sum(h.qty))::text AS qty,
                                   coalesce(jsonb_agg(jsonb_build_object('lot_code', o.lot_code, 'expiry_date', w.ends, 'quantity', trim_scale(h.qty)::text) ORDER BY w.ends NULLS LAST, o.lot_code) FILTER (WHERE o.id IS NOT NULL), '[]'::jsonb) AS lots
                              FROM shelf h JOIN goods g ON g.id=h.item_id JOIN org.location l ON l.tenant_id=p_tenant AND l.id=h.location_id LEFT JOIN inv.stock_lot o ON o.tenant_id=p_tenant AND o.id=h.lot_id
                              CROSS JOIN LATERAL (SELECT api._lot_expiry(p_tenant, o.id) AS ends) w GROUP BY h.location_id, l.location_code, h.item_id, g.name) z) END,
        'changes', (SELECT coalesce(jsonb_agg(jsonb_build_object('transformation_id', t.id, 'sheet_no', t.sheet_no, 'actual_at', t.actual_at, 'recorded_at', t.created_at, 'site_id', s.id, 'site_label', s.name, 'unit', u.unit_code,
                      'input_qty', trim_scale(t.input_qty)::text, 'output_qty', trim_scale(t.output_qty)::text, 'loss_qty', trim_scale(t.loss_qty)::text,
                      'inputs', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'item_label', i.name, 'location_code', c.location_code, 'lot_code', o.lot_code, 'base_qty', trim_scale(l.base_qty)::text) ORDER BY l.line_no, l.part_no), '[]'::jsonb)
                                   FROM mfg.transform_input_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN org.location c ON c.tenant_id=p_tenant AND c.id=l.location_id
                                   LEFT JOIN inv.stock_lot o ON o.tenant_id=p_tenant AND o.id=l.lot_id WHERE l.tenant_id=p_tenant AND l.parent_id=t.id),
                      'outputs', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'item_label', i.name, 'location_code', c.location_code, 'lot_code', o.lot_code, 'expiry_date', api._lot_expiry(p_tenant, o.id),
                                     'base_qty', trim_scale(l.base_qty)::text) ORDER BY l.line_no), '[]'::jsonb)
                                   FROM mfg.transform_output_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN org.location c ON c.tenant_id=p_tenant AND c.id=l.location_id
                                   LEFT JOIN inv.stock_lot o ON o.tenant_id=p_tenant AND o.id=l.lot_id WHERE l.tenant_id=p_tenant AND l.parent_id=t.id),
                      'losses', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'item_label', i.name, 'base_qty', trim_scale(l.base_qty)::text) ORDER BY l.line_no), '[]'::jsonb)
                                   FROM mfg.transform_loss_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id WHERE l.tenant_id=p_tenant AND l.parent_id=t.id)) ORDER BY t.n), '[]'::jsonb)
                     FROM shown t JOIN org.site s ON s.tenant_id=p_tenant AND s.id=t.site_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=t.base_uom_id WHERE t.n<=100),
        'next_after', (SELECT CASE WHEN count(*)>100 THEN (array_agg(t.id) FILTER (WHERE t.n=100))[1] END FROM shown t),
        -- a paper serves one entry; the newest 200 that none has used
        'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', n.artifact_id, 'sheet_no', n.doc->>'sheet_no', 'sheet_kind', n.doc->>'sheet_kind', 'site_id', n.site_id, 'site_label', n.name, 'registered_at', n.created_at)
                          ORDER BY n.created_at DESC, n.artifact_id), '[]'::jsonb) FROM (SELECT * FROM sheets ORDER BY created_at DESC, artifact_id LIMIT 200) n),
        'more_sheets', (SELECT count(*)>200 FROM sheets),
        -- what was asked for and is not done yet, whole, so whoever asked can finish later; stale: why the engine would refuse it now, in its own words
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', 'TransformLot', 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                          'can_finish', k.can_finish AND w.why IS NULL, 'stale', w.why, 'site_id', s.id, 'site_label', s.name,
                          'change', (k.document-'cost_evidence_ids') || jsonb_build_object('sheet_id', k.document->'cost_evidence_ids'->0,
                              'input_lines', (SELECT jsonb_agg(x-'line_key' ORDER BY n) FROM jsonb_array_elements(k.document->'input_lines') WITH ORDINALITY q(x, n)),
                              'output_lines', (SELECT jsonb_agg(x-'line_key' ORDER BY n) FROM jsonb_array_elements(k.document->'output_lines') WITH ORDINALITY q(x, n)),
                              'loss_lines', (SELECT coalesce(jsonb_agg(x-'line_key' ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(k.document->'loss_lines') WITH ORDINALITY q(x, n)))) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                       FROM api._ui_open_requests(p_subject, p_tenant, 'TransformLot') k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
                       JOIN org.location l ON l.tenant_id=p_tenant AND l.id=(k.document->'input_lines'->0->>'location_id')::uuid JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                       CROSS JOIN LATERAL (SELECT api._ui_transform_refusal(p_tenant, k.document, z.payload->>'amount', z.payload->>'effect_digest') AS why) w
                      WHERE (sit IS NULL OR s.id=sit) AND (biz IS NULL OR s.business_id=biz))) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_transformations(text, uuid, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_transformations(text, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_transformations(text, uuid, uuid, uuid, uuid) TO c10_app_writer;
