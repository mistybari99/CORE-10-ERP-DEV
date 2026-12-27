-- 268 (card C-205 ReturnSupplierGoods, Center K-220, not ruled yet; lane L1, C10-ENGINE), on 256 to 267.
-- Goods go back to a supplier. C-205 was HELD since 091; a billed delivery could not go back at all and an unbilled one only as a whole line (C-210).
-- Sources: Center K-220 (the design); BP_Command_Fields C-205; 091 (tables and stub); 137 / 141 (the delivery), 143 (the bill), 159 (waste: approval and sheet), 255 (engine, C-210);
--   H-20.3 (never relaxed), H-21.5 (reversal by link only), H-21.34 (the second person is a control, so no option).
--
-- WHAT IT DOES. One return names one delivery, 1 to 1000 of its lines, how much of each, its condition, why, and the paper (a stock sheet of the kind SUPPLIER_RETURN). In one entry, dated when
--   it is posted, for every line one stock movement and one journal: Dr the account that delivery credited (GOODS_RECEIVED_NOT_INVOICED) / Cr the account the stock stands on.
--   * VALUE: the share of the price the line came with, half-up at 8 places over everything that went back so far, so that the last piece clears the line to the end.
--   * WHEN THE STOCK DOES NOT BEAR THAT VALUE (goods were used since, at the average of several deliveries): the goods leave at the average, or with all that is left, and a second journal
--     takes the difference to COST_OF_GOODS: the goods used before had cost that much more or less. The debit against the supplier is the price of the delivery in every case.
--   * No payable, cash, refund or credit is written (the contract: no automatic credit). The answer names what the supplier owes: the value of returned goods that were already billed.
-- RULES
--   * QUANTITY: exact in the unit and in the base unit, by the conversion of the day of the delivery. Never more than the line received less what went back and stands; never more than lies
--     at the place that received it (engine). A line once per return. What was not ACCEPTED never came into the stock and cannot be returned from it.
--   * LOT: the lot of that line, named by the request when the goods are kept by lot. Serial numbers stay HELD.
--   * ANOTHER PERSON'S APPROVAL of exactly this return, always (056 route); its amount is the value at the supplier's price, up to the six places an approval carries.
--   * AUTHORITY at the tenant root, where a MONETARY action and its approval live, as waste. The paper is registered at the site and names it.
--   * STATE: RETURNED when nothing of the delivery is left to return, else PARTIAL. It is what this return saw and is never rewritten.
-- BILLS (143, one check): what was received, less billed, less returned can still be billed. Before, any return refused every later bill of that line.
-- TAKEN BACK (C-210): line by line, together with its difference. A delivery line with a standing return is not reversed before that return is.
-- THE ENGINE takes a value for goods that leave only under the slot 'pur.supplier_return_line:n', and only there demands it. An item set aside may still go back.
-- NOT HERE: the credit note (C-298), a bill for goods that went back together with its credit note, goods the supplier sends again (a new purchase).
-- Lock order: request key, pools (as 159), the delivery (143), sheet number, audit. A bill takes the order, then the delivery; a delivery the order, then the pools; a reversal
--   pool, delivery, audit, and only tries the order (137). A return changes nothing of the order and does not lock it.
--   C-210 took the audit chain first (its adoption writes it) and the pool after it, so a reversal and any other entry of the same goods at one moment could end 40P01 (rolled back,
--   503 "try again" at the console). It takes the goods first now, as every other stock command.
-- Order of checks: READ COMMITTED, bound subject, shape (23514), live marker (55000), tenant ACTIVE, authority, resource admission, replay (another actor or payload 23505), plan,
--   sheet, approval, writes. K-3: replaces nine functions, all checked by hash first; signature, owner and ACL stay.
-- Synthetic only. Renumbering: the file name and every '268' below. Tests: tests/b04-eng-supplier-return-postgres.mjs (receipt key b04_sr_postgres).

DO $check$ DECLARE r record; BEGIN
    IF to_regprocedure('api._lock_stock_pools(uuid,uuid,uuid,uuid,uuid[])') IS NULL OR to_regprocedure('api._base_conversion_at(uuid,uuid,uuid,uuid,timestamptz,timestamptz)') IS NULL
       OR to_regprocedure('api._approved_request(uuid,uuid,text,uuid,text,text,text)') IS NULL OR to_regprocedure('api._stock_sheet_place(uuid,uuid,text,uuid,timestamptz,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '268 requires 137, 142 and 159' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._supplier_return_plan(uuid,jsonb,timestamptz)') IS NOT NULL
       OR (SELECT count(*) FROM pg_constraint WHERE conname IN ('supplier_return_unadmitted','supplier_return_line_unadmitted','supplier_return_line_lot_id_c029')) <> 3
       OR NOT EXISTS (SELECT FROM iam.grantable_action g WHERE (g.action_key, g.handler, g.handler_migration, g.state) = ('ReturnSupplierGoods', 'return_supplier_goods', '073', 'HELD')) THEN
        RAISE EXCEPTION '268 expects ReturnSupplierGoods HELD and none of its objects before it' USING ERRCODE='55000'; END IF;
    FOR r IN SELECT * FROM (VALUES
        ('api.return_supplier_goods(text,uuid,jsonb,text)', 'f13e91331bffb61e95af6813400251aa0058eac6cb769003e0ac353b7ea4ac92'),
        ('ops.stock_sheet_schema()', '57d3f024b1bf5ac6d2e3002f3471aab4baaf98bf7b902b4d532c3619f67e6b2c'),
        ('ops.stock_sheet_violation(bytea)', '6fec924b182518c92ec1b3f62ee9361d55b3e3244deec8737977f0f93bd1e188'),
        ('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)', 'a97455a291faacbb59eb40691cdb73eb8fda6316cb8318bde54cd28796bc50c9'),
        ('api.reverse_stock_movement(text,uuid,jsonb,text)', 'e5efc70b85533fbc5c5ae65bc3ec36f3088282758693de89e779aa1b9ed05b10'),
        ('api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)', '13cfdb4cebf7927a94eac8401438f0982265d63dd1358805f33ecf4d82b67d38'),
        ('pur.guard_w2_invoiced_receipt()', 'b210e160ff2e6963769711fbbf01a397d8c3680f5a2fdeca41883fd4cc7bb3f6'),
        ('api._reversible_stock_sources()', '650117d83692c41eeaa330c34498da5df8e23de952a2a30dd34b6c5c085283fe'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', '248caf6e90b21859ccfff5782da7452efab4c23ffb2c70891ed7a48125ff38ce')) v(sig, h) LOOP
        IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.h THEN
            RAISE EXCEPTION '268 base differs from the reviewed body of %', r.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage (091, closed until now and empty)
ALTER TABLE pur.supplier_return DROP CONSTRAINT supplier_return_unadmitted;
ALTER TABLE pur.supplier_return ALTER COLUMN occurrence_id SET NOT NULL;
ALTER TABLE pur.supplier_return ADD COLUMN sheet_no text NOT NULL CONSTRAINT supplier_return_sheet_no_check CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$');
ALTER TABLE pur.supplier_return ADD COLUMN approval_request_id uuid NOT NULL;
ALTER TABLE pur.supplier_return ADD CONSTRAINT supplier_return_state_word CHECK (state IN ('RETURNED','PARTIAL'));
ALTER TABLE pur.supplier_return ADD CONSTRAINT supplier_return_one_sheet UNIQUE (tenant_id, evidence_id);
ALTER TABLE pur.supplier_return ADD CONSTRAINT supplier_return_approval_request_id_fkey FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX supplier_return_approval_request_id_idx ON pur.supplier_return (tenant_id, approval_request_id);
CREATE INDEX supplier_return_sheet_no ON pur.supplier_return (tenant_id, sheet_no);
ALTER TABLE pur.supplier_return_line DROP CONSTRAINT supplier_return_line_unadmitted;
ALTER TABLE pur.supplier_return_line DROP CONSTRAINT supplier_return_line_lot_id_c029;
ALTER TABLE pur.supplier_return_line ALTER COLUMN conversion_version_ref DROP NOT NULL;                                        -- as 143: none when the unit is the base unit
ALTER TABLE pur.supplier_return_line ADD COLUMN base_uom_id uuid NOT NULL;
ALTER TABLE pur.supplier_return_line ADD COLUMN value numeric(38,12) NOT NULL CONSTRAINT supplier_return_line_value_check CHECK (value > 0 AND value <> 'NaN');   -- at the price of the delivery
ALTER TABLE pur.supplier_return_line ADD COLUMN difference_journal_id uuid;                                                    -- when the stock did not bear that value
ALTER TABLE pur.supplier_return_line ADD CONSTRAINT supplier_return_line_quantities CHECK (qty > 0 AND base_qty > 0 AND qty <> 'NaN' AND base_qty <> 'NaN');
ALTER TABLE pur.supplier_return_line ADD CONSTRAINT supplier_return_line_identity CHECK ((conversion_version_ref IS NULL) = (unit_id = base_uom_id));
ALTER TABLE pur.supplier_return_line ADD CONSTRAINT supplier_return_line_one_movement UNIQUE (tenant_id, movement_ref);
ALTER TABLE pur.supplier_return_line ADD CONSTRAINT supplier_return_line_base_uom_id_fkey FOREIGN KEY (tenant_id, base_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT;
ALTER TABLE pur.supplier_return_line ADD CONSTRAINT supplier_return_line_difference_journal_id_fkey FOREIGN KEY (tenant_id, difference_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX supplier_return_line_base_uom_id_idx ON pur.supplier_return_line (tenant_id, base_uom_id);
CREATE INDEX supplier_return_line_difference_journal_id_idx ON pur.supplier_return_line (tenant_id, difference_journal_id) WHERE difference_journal_id IS NOT NULL;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pur.supplier_return','pur.supplier_return_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b04_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert(''S7'')', t);
        EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
        EXECUTE format('DROP POLICY c10_definer_select ON %s', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 2. the paper: one more kind of stock sheet
CREATE OR REPLACE FUNCTION ops.stock_sheet_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','e5.stock-sheet.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY sheet of a stock issue, a waste, a count, a corrected lot date, a step of a work order, a transformation, a transfer or a return to a supplier (Center K-152 (3))',
        'kind','STOCK_SHEET','subject_kind','STOCK_SHEET_INTENT','intent_kind','STOCK_SHEET','target_key','stock_sheet',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterStockSheetEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, sheet_no, sheet_kind}; sha256(bytes) = expected_content_hash = intent target_digest',
        'sheet_kinds',jsonb_build_array('ISSUE','WASTE','COUNT','LOT_DATE','INPUT_USE','INPUT_RETURN','YIELD','TRANSFORM','TRANSFER_OUT','TRANSFER_IN','TRANSFER_SETTLE','SUPPLIER_RETURN'),'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;

CREATE OR REPLACE FUNCTION ops.stock_sheet_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['label','schema','sheet_kind','sheet_no'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('e5.stock-sheet.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF NOT coalesce(ops._s4_key(d->'sheet_no'), false) THEN RETURN 'sheet_no'; END IF;
    IF jsonb_typeof(d->'sheet_kind') IS DISTINCT FROM 'string' OR d->>'sheet_kind' NOT IN ('ISSUE','WASTE','COUNT','LOT_DATE','INPUT_USE','INPUT_RETURN','YIELD','TRANSFORM','TRANSFER_OUT','TRANSFER_IN','TRANSFER_SETTLE','SUPPLIER_RETURN') THEN RETURN 'sheet_kind'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 3. what went back, the request and the plan (private; they write nothing)
-- what of one delivery line went back to the supplier and stands, in the base unit
CREATE FUNCTION api._supplier_returned(p_tenant uuid, p_receipt_line uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(sum(x.base_qty), 0) FROM pur.supplier_return_line x
     WHERE x.tenant_id = p_tenant AND x.receipt_line_id = p_receipt_line AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = x.movement_ref)
$$;

CREATE FUNCTION api._supplier_return_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean;
BEGIN
    ok := jsonb_typeof(q) = 'object' AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k) = ARRAY['evidence_id','reason','receipt_id','return_lines']
          AND ops._s4_uuid(q->'receipt_id') AND ops._s4_uuid(q->'evidence_id')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]'
          AND jsonb_typeof(q->'return_lines') = 'array' AND jsonb_array_length(q->'return_lines') BETWEEN 1 AND 1000;
    IF coalesce(ok, false) THEN
        ok := NOT EXISTS (SELECT FROM jsonb_array_elements(q->'return_lines') l WHERE jsonb_typeof(l) IS DISTINCT FROM 'object');
        ok := ok AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'return_lines') l WHERE NOT coalesce(
                  NOT EXISTS (SELECT FROM jsonb_object_keys(l) k WHERE k NOT IN ('original_line_id','qty','uom_id','condition','disposition','lot_id','serial_refs'))
                  AND ops._s4_uuid(l->'original_line_id') AND ops._s4_uuid(l->'uom_id') AND (NOT l ? 'lot_id' OR ops._s4_uuid(l->'lot_id'))
                  AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$' AND (l->>'qty')::numeric > 0
                  AND jsonb_typeof(l->'condition') = 'string' AND l->>'condition' IN ('GOOD','DAMAGED','EXPIRED','SPOILED','WRONG_GOODS')
                  AND l->'disposition' = '"RETURN_TO_SUPPLIER"'::jsonb AND (NOT l ? 'serial_refs' OR jsonb_typeof(l->'serial_refs') = 'array'), false));
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'return_supplier_goods_request_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(q->'return_lines') l GROUP BY lower(l->>'original_line_id') HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'supplier_return_line_repeated' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(q->'return_lines') l WHERE jsonb_array_length(l->'serial_refs') > 0) THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_RETURN_SERIAL_HELD: goods with serial numbers are not received yet, so none can go back; re-entry the card of serial numbers' USING ERRCODE='55000'; END IF;
    RETURN jsonb_build_object('receipt_id', lower(q->>'receipt_id'), 'evidence_id', lower(q->>'evidence_id'), 'reason', q->>'reason', 'return_lines',
        (SELECT jsonb_agg(jsonb_build_object('original_line_id', lower(l->>'original_line_id'), 'qty', trim_scale((l->>'qty')::numeric)::text, 'uom_id', lower(l->>'uom_id'), 'condition', l->>'condition',
                    'disposition', l->>'disposition') || CASE WHEN l ? 'lot_id' THEN jsonb_build_object('lot_id', lower(l->>'lot_id')) ELSE '{}'::jsonb END ORDER BY o)
           FROM jsonb_array_elements(q->'return_lines') WITH ORDINALITY t(l, o)));
END $$;

CREATE FUNCTION api._supplier_return_plan(p_tenant uuid, p_q jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); r record; l record; x record; cv record; pl jsonb; loc uuid; pr integer; content jsonb; lines jsonb := '[]'::jsonb; st text;
        b numeric; back numeric; gone numeric; v numeric; billed numeric; owed numeric; owed_all numeric := 0; total numeric := 0; E12 constant numeric := 1000000000000; E8 constant numeric := 100000000;
BEGIN
    PERFORM api._aud_context(p_tenant);
    SELECT re.id, re.po_id, re.occurrence_id, re.actual_at, re.created_at, o.entity_id, o.supplier_id INTO r
      FROM pur.receipt_evidence re JOIN pur.purchase_order o ON o.tenant_id = re.tenant_id AND o.id = re.po_id WHERE re.tenant_id = p_tenant AND re.id = (p_q->>'receipt_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_return_receipt_unknown' USING ERRCODE='23503'; END IF;
    FOR l IN SELECT o AS line_no, (z->>'original_line_id')::uuid AS line_id, (z->>'qty')::numeric AS qty, (z->>'uom_id')::uuid AS uom_id, (z->>'lot_id')::uuid AS lot_id, z
               FROM jsonb_array_elements(p_q->'return_lines') WITH ORDINALITY t(z, o) ORDER BY o LOOP
        -- the line, its goods, the movement that brought them in and what they were worth then
        SELECT rl.id, rl.line_no, rl.location_id, y.item_id, i.base_uom_id, m.id AS movement_id, m.qty AS received, c.base_value AS worth, a.lot_id,
               EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id) AS reversed INTO x
          FROM pur.receipt_line rl JOIN pur.purchase_line y ON y.tenant_id = rl.tenant_id AND y.id = rl.po_line_id JOIN mdm.item i ON i.tenant_id = y.tenant_id AND i.id = y.item_id
          LEFT JOIN inv.movement m ON m.tenant_id = rl.tenant_id AND m.occurrence_id = r.occurrence_id AND m.movement_slot = 'pur.receipt_line:' || rl.line_no
          LEFT JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = m.to_account_id LEFT JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
         WHERE rl.tenant_id = p_tenant AND rl.parent_id = r.id AND rl.id = l.line_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'supplier_return_line_unknown' USING ERRCODE='23503', DETAIL=l.line_id::text; END IF;
        IF x.movement_id IS NULL OR x.worth IS NULL THEN RAISE EXCEPTION 'supplier_return_line_not_in_stock' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF x.reversed THEN RAISE EXCEPTION 'supplier_return_line_reversed' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF x.lot_id IS NOT NULL AND l.lot_id IS NULL THEN RAISE EXCEPTION 'stock_lot_required' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF x.lot_id IS NULL AND l.lot_id IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        IF x.lot_id <> l.lot_id THEN RAISE EXCEPTION 'supplier_return_lot_mismatch' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        -- the paper is of the site that received the goods; every place is one of it, and still in use
        IF loc IS DISTINCT FROM x.location_id THEN
            loc := x.location_id; pl := api._stock_sheet_place(p_tenant, (p_q->>'evidence_id')::uuid, 'SUPPLIER_RETURN', loc, p_at, p_at);
            IF (pl->>'entity_id')::uuid <> r.entity_id THEN RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514'; END IF;
        END IF;
        -- the base quantity, by the conversion that held on the day of the delivery, exact
        SELECT u.precision INTO pr FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = l.uom_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_unit_unknown' USING ERRCODE='23503', DETAIL=l.line_id::text; END IF;
        IF scale(l.qty) > pr THEN RAISE EXCEPTION 'stock_qty_precision' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        SELECT NULL::uuid AS id, 1::numeric AS numerator, 1::numeric AS denominator INTO cv;
        IF l.uom_id <> x.base_uom_id THEN
            SELECT * INTO cv FROM api._base_conversion_at(p_tenant, x.item_id, l.uom_id, x.base_uom_id, r.actual_at, r.created_at);
            IF NOT FOUND THEN RAISE EXCEPTION 'stock_conversion_missing' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        END IF;
        IF mod(l.qty * cv.numerator * E12, cv.denominator) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514', DETAIL=l.line_id::text; END IF;
        b := trim_scale(div(l.qty * cv.numerator * E12, cv.denominator) * 0.000000000001);
        SELECT coalesce(sum(z.base_qty), 0), coalesce(sum(z.value), 0) INTO back, gone FROM pur.supplier_return_line z
         WHERE z.tenant_id = p_tenant AND z.receipt_line_id = x.id AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = z.movement_ref);
        IF back + b > x.received THEN
            RAISE EXCEPTION 'supplier_return_over_received' USING ERRCODE='23514', DETAIL=l.line_id::text, HINT=trim_scale(x.received - back)::text; END IF;
        -- the share of the price it came with: everything that went back so far, half-up at 8 places, less what went back before
        v := trim_scale(div(2 * x.worth * (back + b) * E8 + x.received, 2 * x.received) * 0.00000001 - gone);
        IF v <= 0 THEN RAISE EXCEPTION 'HELD: SUPPLIER_RETURN_ZERO_VALUE_HELD: so little goes back that it is worth nothing at 8 places; re-entry a larger quantity' USING ERRCODE='55000', DETAIL=l.line_id::text; END IF;
        -- what the supplier owes for it: goods that went back although they were billed
        SELECT coalesce(sum(z.base_qty), 0) INTO billed FROM pur.invoice_receipt_allocation z WHERE z.tenant_id = p_tenant AND z.receipt_line_id = x.id;
        owed := greatest(billed + back + b - x.received, 0) - greatest(billed + back - x.received, 0);
        owed := CASE WHEN owed = b THEN v ELSE trim_scale(div(2 * x.worth * owed * E8 + x.received, 2 * x.received) * 0.00000001) END;
        total := total + v; owed_all := owed_all + owed;
        lines := lines || (l.z || jsonb_build_object('line_no', l.line_no, 'receipt_line_no', x.line_no, 'item_id', x.item_id, 'location_id', x.location_id, 'base_qty', b::text, 'base_uom_id', x.base_uom_id,
                     'conversion_version_ref', cv.id, 'received', trim_scale(x.received)::text, 'returned_before', trim_scale(back)::text, 'value', v::text, 'supplier_owes', owed::text));
    END LOOP;
    -- nothing of the delivery is left to return
    st := CASE WHEN EXISTS (SELECT FROM pur.receipt_line rl JOIN inv.movement m ON m.tenant_id = rl.tenant_id AND m.occurrence_id = r.occurrence_id AND m.movement_slot = 'pur.receipt_line:' || rl.line_no
                             WHERE rl.tenant_id = p_tenant AND rl.parent_id = r.id AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)
                               AND api._supplier_returned(p_tenant, rl.id) + coalesce((SELECT (z->>'base_qty')::numeric FROM jsonb_array_elements(lines) z WHERE z->>'original_line_id' = rl.id::text), 0) < m.qty)
               THEN 'PARTIAL' ELSE 'RETURNED' END;
    -- what another person approves: these goods, these quantities, this price, this delivery, this reason, this paper. What the supplier owes for them changes with a bill and is only told
    content := jsonb_build_object('action', 'ReturnSupplierGoods', 'contract', 'c205.return-supplier-goods.synthetic.r1', 'tenant_id', p_tenant, 'receipt_id', r.id, 'supplier_id', r.supplier_id,
        'site_id', pl->>'site_id', 'evidence_id', p_q->>'evidence_id', 'sheet_no', pl->>'sheet_no', 'reason', p_q->>'reason', 'currency', pl->>'currency', 'total', trim_scale(total)::text,
        'lines', (SELECT jsonb_agg(z - ARRAY['returned_before','supplier_owes','received'] ORDER BY o) FROM jsonb_array_elements(lines) WITH ORDINALITY t(z, o)));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || pl || jsonb_build_object('lines', lines, 'po_id', r.po_id, 'receipt_occurrence_id', r.occurrence_id, 'state', st, 'supplier_owes', trim_scale(owed_all)::text,
        'amount', trim_scale(ceil(total * 1000000) * 0.000001)::text, 'effect_digest', api._payload_hash(content));
END $$;

-- ---------------------------------------------------------------- 4. the engine: 255's body; goods that go back to their supplier leave at the price they came with, when the stock bears it
CREATE OR REPLACE FUNCTION api._post_stock_movement(p_tenant uuid, p_occurrence uuid, p_slot text, p_policy_version uuid, p_occurred_at timestamptz,
                                         p_request jsonb, p_original_movement uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e2_stock_engine', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        mk uuid; r jsonb := p_request; dir text; ent uuid; biz uuid; loc uuid; itm uuid; uom uuid; inv_acct uuid; off_acct uuid; mref uuid;
        q numeric; qs numeric; val numeric; cur text; siteid uuid; prof mdm.business_item_profile; cv record; x numeric; d numeric;
        old record; orig record; acct uuid; mid uuid := gen_random_uuid(); lid uuid := gen_random_uuid(); jid uuid; at timestamptz;
        oh_q numeric; oh_v numeric; at_q numeric; last_at timestamptz; n_mv bigint; n_cl bigint;
        accts uuid[]; last_mv uuid; last_mvat timestamptz; pool_acct uuid; ojid uuid; psite uuid;
        digest char(64); known boolean; in_force boolean; pool_mref uuid; lot uuid; trk record; seen boolean; orig_at timestamptz; line_back boolean := false;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
       OR p_slot IS NULL OR p_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,120}$' OR (p_request IS NULL) = (p_original_movement IS NULL) THEN
        RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_request IS NOT NULL THEN
        IF jsonb_typeof(r) <> 'object' OR r->>'direction' IS NULL OR r->>'direction' NOT IN ('RECEIPT','ISSUE')
           OR coalesce(r->>'entity_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'business_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'location_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'item_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'uom_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'inventory_account_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'offset_account_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'method_version_ref', '') COLLATE "C" !~ uuid_re
           OR jsonb_typeof(r->'qty') IS DISTINCT FROM 'string' OR (r->>'qty') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$'
           OR (r->>'direction' = 'RECEIPT' AND (jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR (r->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,8})?$'))
           OR (r->>'direction' = 'ISSUE' AND (r ? 'value') <> (p_slot COLLATE "C" ~ '^pur[.]supplier_return_line:'))          -- 268: goods that go back to their supplier name their price
           OR (r ? 'value' AND (jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR (r->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,8})?$'))
           OR (r ? 'counted' AND (r->'counted' IS DISTINCT FROM 'true'::jsonb OR p_slot COLLATE "C" !~ CASE r->>'direction' WHEN 'RECEIPT' THEN '^(pur[.]receipt_line|mfg[.]yield_output_line):' ELSE '^(pur[.]receipt_counted|mfg[.]yield_counted):' END))
           OR (r ? 'lot_id' AND coalesce(r->>'lot_id', '') COLLATE "C" !~ uuid_re)
           OR EXISTS (SELECT FROM jsonb_object_keys(r) k WHERE k NOT IN ('direction','entity_id','business_id','location_id','item_id','qty','uom_id',
                      'inventory_account_id','offset_account_id','method_version_ref','value','lot_id','counted')) THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
        dir := r->>'direction'; ent := (r->>'entity_id')::uuid; biz := (r->>'business_id')::uuid; loc := (r->>'location_id')::uuid;
        itm := (r->>'item_id')::uuid; uom := (r->>'uom_id')::uuid; inv_acct := (r->>'inventory_account_id')::uuid;
        off_acct := (r->>'offset_account_id')::uuid; mref := (r->>'method_version_ref')::uuid; q := (r->>'qty')::numeric;
        lot := (r->>'lot_id')::uuid;
        IF q <= 0 OR (r->>'value')::numeric <= 0 OR inv_acct = off_acct THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_NOT_ADMITTED: the native stock engine moves stock only inside a live synthetic isolation context (H-21.2, H-20.3)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the effect slot, then the item's profile (shared), then the valuation pool
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement:'||p_tenant::text||':'||p_occurrence::text||':'||p_slot, 0));

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any master-data check
    -- K-143 (a): the canonical request as it was entered (decimals trimmed, uuids and instants normalized) is stored as a digest with the
    -- movement; a retry is that request or it is refused. Nothing is converted or derived again, so no conversion or clock can change it.
    digest := api._payload_hash(jsonb_build_object('contract', 'e2.stock-request.v1', 'policy_version_id', p_policy_version,
        'occurred_at', api._instant(p_occurred_at), 'reversal_of', p_original_movement,
        'request', CASE WHEN p_request IS NOT NULL THEN jsonb_build_object('direction', dir, 'entity_id', ent, 'business_id', biz, 'location_id', loc,
            'item_id', itm, 'qty', trim_scale(q)::text, 'uom_id', uom, 'inventory_account_id', inv_acct, 'offset_account_id', off_acct,
            'method_version_ref', mref, 'value', CASE WHEN r ? 'value' THEN trim_scale((r->>'value')::numeric)::text END)
            || CASE WHEN lot IS NOT NULL THEN jsonb_build_object('lot_id', lot) ELSE '{}'::jsonb END || CASE WHEN r ? 'counted' THEN '{"counted": true}'::jsonb ELSE '{}'::jsonb END END));
    SELECT m.id, m.qty, m.uom_id, m.request_digest, a.id AS acct, a.title_entity_id, c.id AS layer, c.base_value INTO old
      FROM inv.movement m
      JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
      JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
     WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.movement_slot = p_slot;
    IF FOUND THEN
        IF old.request_digest <> digest THEN RAISE EXCEPTION 'stock_effect_slot_conflict' USING ERRCODE='23505'; END IF;
        SELECT j.id INTO jid FROM fin.journal j
         WHERE j.tenant_id = p_tenant AND j.entity_id = old.title_entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||p_slot;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('movement_id', old.id, 'journal_id', jid, 'cost_layer_id', old.layer, 'stock_account_id', old.acct,
                                  'qty', trim_scale(old.qty)::text, 'stock_uom_id', old.uom_id, 'value', trim_scale(old.base_value)::text, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the basis: given, or mirrored from the original movement
    IF p_original_movement IS NOT NULL THEN
        SELECT m.id, m.from_account_id, m.to_account_id, m.qty, m.uom_id, m.original_movement_id, m.occurrence_id, m.movement_slot, m.occurred_at,
               a.location_id, a.title_entity_id, a.item_id, a.lot_id, c.base_value, c.method_version_ref, s.business_id
          INTO orig
          FROM inv.movement m
          JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
          JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
          JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
          JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE m.tenant_id = p_tenant AND m.id = p_original_movement;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        IF orig.original_movement_id IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
        IF p_occurred_at < orig.occurred_at THEN RAISE EXCEPTION 'stock_reversal_before_original' USING ERRCODE='23514'; END IF;
        dir := CASE WHEN orig.to_account_id IS NOT NULL THEN 'ISSUE' ELSE 'RECEIPT' END;   -- the reversal moves the other way
        ent := orig.title_entity_id; biz := orig.business_id; loc := orig.location_id; itm := orig.item_id; uom := orig.uom_id;
        orig_at := orig.occurred_at; line_back := starts_with(orig.movement_slot, 'pur.receipt_line:'); lot := orig.lot_id;                                                    -- the same goods, so the same lot (166)
        qs := orig.qty; val := orig.base_value; mref := orig.method_version_ref;
        SELECT j.id INTO ojid FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = orig.occurrence_id
           AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:'||orig.movement_slot;
        IF ojid IS NULL THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.account_id INTO inv_acct FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = ojid
           AND CASE WHEN dir = 'ISSUE' THEN x.debit_base ELSE x.credit_base END > 0 LIMIT 1;        -- the original's inventory account
        SELECT l.site_id INTO siteid FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = loc;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
    ELSE
        -- business and site through the location; the business linked to the title entity at occurred_at
        SELECT l.site_id, s.business_id INTO cv FROM org.location l JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE l.tenant_id = p_tenant AND l.id = loc;
        IF NOT FOUND OR cv.business_id <> biz THEN RAISE EXCEPTION 'stock_location_not_of_business' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = biz AND be.entity_id = ent
                       AND be.association_period @> p_occurred_at)
           OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent AND e.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = itm) THEN
            RAISE EXCEPTION 'stock_item_unknown' USING ERRCODE='23514'; END IF;
        siteid := cv.site_id;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
        -- 194 (K-171 (2)): goods of an item set aside may still leave as waste and be corrected after a count, both with another person's approval
        prof := api._stock_profile_at(p_tenant, biz, itm, p_occurred_at, p_slot = 'inv.disposition' OR starts_with(p_slot, 'inv.count_discrepancy:')
                                       OR starts_with(p_slot, 'inv.transfer_event_line:')         -- 224: goods that were on the way may still arrive or come back
                                       OR p_slot = 'inv.reversal_counted'                         -- 255: the counted goods of a delivery that is taken back stay
                                       OR starts_with(p_slot, 'pur.supplier_return_line:'));      -- 268: goods that are not used any more may go back to their supplier
        IF NOT prof.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514'; END IF;
        -- 166: how the item is tracked is, like its cost scope, a property of all its stock here, so the newest revision decides
        SELECT * INTO trk FROM api._stock_tracking(p_tenant, biz, itm);
        IF trk.tracking_mode = 'LOT' THEN
            IF lot IS NULL THEN
                RAISE EXCEPTION 'HELD: STOCK_LOT_REQUIRED: this business keeps the item by lot and the movement names none; re-entry the lot member of that command' USING ERRCODE='55000'; END IF;
            IF NOT EXISTS (SELECT FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = lot AND g.item_id = itm) THEN
                RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        ELSIF lot IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
        IF prof.valuation_method <> 'MOVING_AVERAGE' THEN
            RAISE EXCEPTION 'HELD: STOCK_VALUATION_HELD: only the approved moving average is built (Q-077)' USING ERRCODE='55000'; END IF;
        -- decided under the pool lock below: a pool that holds units goes on with its own version after that version's end
        SELECT true, rd.effective_to IS NULL OR rd.effective_to > p_occurred_at INTO known, in_force FROM pol.registered_definition rd
         WHERE rd.tenant_id = p_tenant AND rd.id = mref AND rd.family_key = 'method_version_ref' AND rd.effective_from <= p_occurred_at;
        IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = inv_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                       AND a.account_kind = 'ASSET')
           OR NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = off_acct AND a.entity_id = ent AND a.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514'; END IF;
        IF r ? 'value' THEN val := (r->>'value')::numeric; END IF;
    END IF;

    -- ---------------------------------------------------------- the valuation pool, under its lock
    -- K-147 / K-148: one pool per site (default), or one pool for the business when the item's profile in this business says so
    psite := api._stock_pool_site(p_tenant, biz, itm, siteid);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:'||p_tenant::text||':'||ent::text||':'||biz::text||':'||itm::text||coalesce(':'||psite::text, ''), 0));
    -- a movement and its reversal always share one pool, so the pool lock alone decides which of two reversals is first
    IF p_original_movement IS NOT NULL
       AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.original_movement_id = p_original_movement) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- the pool's stock accounts (every location of the business), and the one physically here, which an outbound movement may never exceed
    SELECT coalesce(array_agg(a.id), '{}') INTO accts
      FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
      JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = ent AND a.item_id = itm AND s.business_id = biz AND (psite IS NULL OR s.id = psite);
    SELECT a.id INTO acct FROM inv.stock_account a
     WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
       AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    -- quantity and value of the pool, and the quantity at this location, in one read over the movements of those accounts only. last_at, the
    -- latest business date the pool holds, leaves out a movement and its reversal when both stand in one fiscal period: together they moved
    -- nothing in any period, so a movement dated by mistake into a later period no longer holds the pool once it is reversed there. A pair
    -- across two periods counts: each period's end carries one half of it
    WITH mv AS (SELECT i.id, i.qty, i.occurred_at, i.created_at, i.original_movement_id, i.to_account_id AS account_id, true AS inbound
                  FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
                UNION ALL
                SELECT o.id, o.qty, o.occurred_at, o.created_at, o.original_movement_id, o.from_account_id, false
                  FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts))
    SELECT count(*), count(c.id), coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END), 0),
           coalesce(sum(CASE WHEN m.inbound THEN c.base_value ELSE -c.base_value END), 0),
           max(m.occurred_at) FILTER (WHERE coalesce(rv.id, og.id) IS NULL OR NOT EXISTS (
               SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
                  AND (m.occurred_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on
                  AND (coalesce(rv.occurred_at, og.occurred_at) AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on)),
           coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END) FILTER (WHERE m.account_id = acct), 0),
           (array_agg(m.id ORDER BY m.created_at DESC))[1], max(m.created_at), (array_agg(c.method_version_ref ORDER BY m.created_at DESC))[1]
      INTO n_mv, n_cl, oh_q, oh_v, last_at, at_q, last_mv, last_mvat, pool_mref
      FROM mv m
      LEFT JOIN mv rv ON rv.original_movement_id = m.id
      LEFT JOIN mv og ON og.id = m.original_movement_id
      LEFT JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = m.id;
    -- the movement's own time, always after the pool's latest movement (also when the server clock steps back): created_at is the valuation order
    at := greatest(clock_timestamp(), last_mvat + interval '1 microsecond');
    -- exact conversion into the stock unit, among the conversions published up to that time: a replay reads the same ones
    IF p_request IS NOT NULL THEN
        IF uom = prof.stock_uom_id THEN qs := q;
        ELSE
            SELECT c.numerator, c.denominator INTO cv FROM mdm.conversion c
             WHERE c.tenant_id = p_tenant AND c.from_uom_id = uom AND c.to_uom_id = prof.stock_uom_id AND (c.item_id = itm OR c.item_id IS NULL)
               AND c.effective_from <= p_occurred_at AND c.created_at <= at
             ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1;
            IF NOT FOUND THEN RAISE EXCEPTION 'stock_conversion_missing' USING ERRCODE='23514'; END IF;
            x := q * cv.numerator * 1000000000000;
            IF mod(x, cv.denominator) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
            qs := div(x, cv.denominator) * 0.000000000001;                     -- a multiplication is exact; numeric division rounds long values
            IF qs <= 0 OR qs >= 100000000000000000000000000 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
        END IF;
        uom := prof.stock_uom_id;
    END IF;
    IF n_mv <> n_cl THEN RAISE EXCEPTION 'stock_pool_inconsistent' USING ERRCODE='55000'; END IF;       -- a movement without its cost layer: never written
    -- the method version: a pool starts, and starts again once empty, on a version in force; while it holds units it goes on with its own
    -- version, also after that version's end (the rule that valued the units does not change); another version is a revaluation
    IF p_request IS NOT NULL AND NOT (coalesce(in_force, false) OR (coalesce(known, false) AND oh_q > 0 AND pool_mref = mref)) THEN
        RAISE EXCEPTION 'stock_method_not_in_force' USING ERRCODE='23514'; END IF;
    IF oh_q > 0 AND pool_mref <> mref THEN
        RAISE EXCEPTION 'HELD: STOCK_METHOD_CHANGE_HELD: the pool holds movements valued under another method version; a change of valuation method needs its own revaluation card'
            USING ERRCODE='55000'; END IF;
    -- valued in commit order (perpetual moving average); a movement dated in an earlier fiscal period than the pool's latest movement is held,
    -- because it would change the valuation that period already reports
    IF last_at IS NOT NULL AND last_at > p_occurred_at AND EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
           AND (last_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on AND (p_occurred_at AT TIME ZONE 'UTC')::date < f.starts_on) THEN
        RAISE EXCEPTION 'HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)'
            USING ERRCODE='55000'; END IF;
    -- 219 (K-183 (9)), 231 (K-194 (5)(6)): whatever is dated up to the moment of a settled count was already seen by that count, in or out, and the
    -- difference of an older count was seen by the newer one; what is older than such a count is not taken back after it. Only the goods of a whole
    -- sale come back with a reversal: they are back today. A delivery that says it was counted ('counted') is taken in, and goes out again at once.
    -- 255 (K-204 (6)(7)): goods that were made, the same way as a delivery. And a line of a delivery is taken back when, in the same entry, the same quantity
    -- was put on the same stock as counted before it ('inv.reversal_counted'): the quantity stays what was counted.
    seen := api._stock_counted_after(p_tenant, acct, coalesce(orig_at, p_occurred_at));
    IF p_request IS NOT NULL AND r ? 'counted' THEN
        IF NOT seen OR (dir = 'ISSUE' AND NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.to_account_id = acct AND m.qty = qs
                AND m.movement_slot = replace(replace(split_part(p_slot, ':', 1), 'receipt_counted', 'receipt_line'), 'yield_counted', 'yield_output_line') || ':' || split_part(p_slot, ':', 2))) THEN
            RAISE EXCEPTION 'stock_counted_line_invalid' USING ERRCODE='23514'; END IF;
    ELSIF seen AND NOT (p_original_movement IS NOT NULL AND (starts_with(p_slot, 'com.order_cancellation:')
            OR (dir = 'ISSUE' AND line_back AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence
                   AND m.movement_slot = 'inv.reversal_counted' AND m.to_account_id = acct AND m.qty = qs)))) THEN
        RAISE EXCEPTION 'HELD: STOCK_BEFORE_COUNT_HELD: these goods were counted at this place after that date and the books already stand on that count; re-entry a new count, which corrects the books'
            USING ERRCODE='55000'; END IF;
    -- one inventory account while the pool holds units: the account of its latest movement. An emptied pool may start again on another one, so a
    -- receipt on a wrong account can be reversed and entered again; a reversal carries its original's account and obeys the same rule
    IF oh_q > 0 THEN
        SELECT x.account_id INTO pool_acct
          FROM inv.movement m
          JOIN fin.journal j ON j.tenant_id = m.tenant_id AND j.entity_id = ent AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||m.movement_slot
          JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id
           AND CASE WHEN m.to_account_id IS NOT NULL THEN x.debit_base ELSE x.credit_base END > 0
         WHERE m.tenant_id = p_tenant AND m.id = last_mv LIMIT 1;
        IF pool_acct IS DISTINCT FROM inv_acct THEN
            RAISE EXCEPTION 'HELD: STOCK_ACCOUNT_CHANGE_HELD: the pool is carried on another inventory account; moving it needs its own reclassification card'
                USING ERRCODE='55000'; END IF;
    END IF;

    IF p_original_movement IS NOT NULL THEN
        -- what the pool keeps must stay consistent: nothing at all, or units with a positive value (never units worth zero, MC07 8002762981)
        IF dir = 'ISSUE' AND (qs > at_q OR qs > oh_q OR val > oh_v OR (qs = oh_q AND val <> oh_v) OR (qs < oh_q AND val >= oh_v)) THEN
            RAISE EXCEPTION 'HELD: STOCK_REVERSAL_REVALUE_HELD: the pool can no longer absorb this receipt at its own value; a revaluation is K-141'
                USING ERRCODE='55000'; END IF;
    ELSIF dir = 'ISSUE' THEN
        IF qs > at_q OR qs > oh_q THEN
            IF prof.negative_stock_allowed THEN
                RAISE EXCEPTION 'HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)'
                    USING ERRCODE='55000'; END IF;
            RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514';
        END IF;
        -- 268 (K-220 (3)): goods that go back to their supplier leave at the price they came with, when what stays is still consistent; if not, as any other goods, and the caller books the difference
        IF val IS NOT NULL AND ((qs = oh_q AND val = oh_v) OR (qs < oh_q AND val < oh_v)) THEN NULL;
        ELSIF qs = oh_q THEN val := oh_v;                                      -- the pool empties: the whole remaining value, no residue
        ELSE x := oh_v * qs * 100000000; d := div(x, oh_q);                    -- half-up at 8 places, integer arithmetic
             IF 2 * (x - d * oh_q) >= oh_q THEN d := d + 1; END IF;
             val := d * 0.00000001;                                            -- exact, as above
        END IF;
        IF val <= 0 THEN
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue valued at zero needs the undecided rounding account (K-141)' USING ERRCODE='55000'; END IF;
        IF qs < oh_q AND val >= oh_v THEN                                       -- the precision boundary: units would be left worth zero
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue that would leave units worth zero needs the undecided rounding account (K-141)'
                USING ERRCODE='55000'; END IF;
    END IF;

    -- ---------------------------------------------------------- write: stock account, movement, cost layer, then the journal
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent;
    PERFORM set_config('c10.e2_stock_engine', '1', true);
    IF acct IS NULL THEN
        acct := gen_random_uuid();
        INSERT INTO inv.stock_account (id,tenant_id,version,created_at,updated_at,location_id,title_entity_id,external_owner_party_id,item_id,lot_id,
                                       status,custodian_ref,custodian_ref_kind,variant_id)
          VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,lot,'AVAILABLE',loc,'org.location',NULL)
          ON CONFLICT DO NOTHING;
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
           AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    END IF;
    INSERT INTO inv.movement (id,tenant_id,version,created_at,updated_at,occurrence_id,movement_slot,from_account_id,to_account_id,qty,uom_id,
                              original_movement_id,occurred_at,request_digest)
      VALUES (mid,p_tenant,1,at,at,p_occurrence,p_slot,CASE WHEN dir = 'ISSUE' THEN acct END,CASE WHEN dir = 'RECEIPT' THEN acct END,qs,uom,
              p_original_movement,p_occurred_at,digest);
    INSERT INTO fin.cost_layer (id,tenant_id,version,created_at,updated_at,entity_id,movement_id,qty,base_value,method_version_ref)
      VALUES (lid,p_tenant,1,at,at,ent,mid,qs,val,mref);
    PERFORM set_config('c10.e2_stock_engine', coalesce(flag0, ''), true);

    -- after the movement: the journal engine takes the slot of a stock movement only for a movement that is there
    IF p_original_movement IS NOT NULL THEN
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                                        NULL, ojid);
    ELSE
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                 jsonb_build_array(
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN inv_acct ELSE off_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'DEBIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1'),
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN off_acct ELSE inv_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'CREDIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1')), NULL);
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('movement_id', mid, 'journal_id', jid, 'cost_layer_id', lid, 'stock_account_id', acct, 'qty', trim_scale(qs)::text,
                              'stock_uom_id', uom, 'value', trim_scale(val)::text, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 5. C-205
CREATE OR REPLACE FUNCTION api.return_supplier_goods(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; g record; plan jsonb; at timestamptz; reqid uuid; e record;
        ent uuid; biz uuid; sit uuid; eid uuid; ln jsonb; bs record; grni uuid; out jsonb; dv numeric; dj uuid; cogs uuid; mids uuid[] := '{}'; jids uuid[] := '{}'; res jsonb; s bigint;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'return_supplier_goods_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._supplier_return_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReturnSupplierGoods acts only inside a live synthetic isolation context (K-220); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReturnSupplierGoods', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ReturnSupplierGoods');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReturnSupplierGoods');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.supplier_return.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReturnSupplierGoods', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'supplier_return_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.supplier_return'
               AND a.subject_id = (prior.result_projection->>'supplier_return_id')::uuid AND a.action_key = 'ReturnSupplierGoods'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the locks, before anything is read that decides: the pools of these goods, then the delivery (another return, a bill of it, its reversal)
    SELECT re.occurrence_id, o.entity_id, si.business_id, si.id AS site_id, array_agg(DISTINCT y.item_id) AS items INTO g
      FROM pur.receipt_evidence re JOIN pur.purchase_order o ON o.tenant_id = re.tenant_id AND o.id = re.po_id JOIN pur.receipt_line rl ON rl.tenant_id = re.tenant_id AND rl.parent_id = re.id
      JOIN pur.purchase_line y ON y.tenant_id = rl.tenant_id AND y.id = rl.po_line_id JOIN org.location lo ON lo.tenant_id = rl.tenant_id AND lo.id = rl.location_id
      JOIN org.site si ON si.tenant_id = lo.tenant_id AND si.id = lo.site_id
     WHERE re.tenant_id = p_tenant AND re.id = (q->>'receipt_id')::uuid AND rl.id IN (SELECT (z->>'original_line_id')::uuid FROM jsonb_array_elements(q->'return_lines') z)
     GROUP BY 1, 2, 3, 4 LIMIT 1;
    IF FOUND THEN
        PERFORM api._lock_stock_pools(p_tenant, g.entity_id, g.business_id, g.site_id, g.items);
        PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:' || p_tenant::text || ':' || g.occurrence_id::text, 0));
    END IF;
    at := clock_timestamp();
    plan := api._supplier_return_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    ent := (plan->>'entity_id')::uuid; biz := (plan->>'business_id')::uuid; sit := (plan->>'site_id')::uuid; eid := (q->>'evidence_id')::uuid;
    -- the paper once; its number once at the site while a return under it stands (as 159)
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':SUPPLIER_RETURN:' || (plan->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM pur.supplier_return x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM pur.supplier_return x JOIN pur.supplier_return_line y ON y.tenant_id = p_tenant AND y.return_id = x.id
                 JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.id = y.receipt_line_id JOIN org.location lo ON lo.tenant_id = p_tenant AND lo.id = rl.location_id AND lo.site_id = sit
                WHERE x.tenant_id = p_tenant AND x.sheet_no = plan->>'sheet_no'
                  AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = y.movement_ref)) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- another person's approval of exactly this return
    IF plan->>'amount' COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'supplier_return_total_not_enforceable' USING ERRCODE='23514'; END IF;
    reqid := api._approved_request(p_tenant, root, 'ReturnSupplierGoods', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest');
    IF reqid IS NULL THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_RETURN_APPROVAL_HELD: goods go back to a supplier with an approval of exactly this return by another person (056 route, amount %)', plan->>'amount' USING ERRCODE='55000'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReturnSupplierGoods', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.supplier_return',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pur.supplier_return (id,tenant_id,occurrence_id,version,created_at,state,receipt_id,return_lines,reason,evidence_id,sheet_no,approval_request_id)
      VALUES (rid,p_tenant,occ,1,at,plan->>'state',(q->>'receipt_id')::uuid,q->'return_lines',q->>'reason',eid,plan->>'sheet_no',reqid);
    FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        -- the account that delivery credited, from its own journal; the account and the method the stock stands on now
        grni := (SELECT x.account_id FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id AND x.credit_base > 0
                  WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = (plan->>'receipt_occurrence_id')::uuid AND j.effect_kind = 'FIN_JOURNAL'
                    AND j.effect_slot = 'inv.movement:pur.receipt_line:' || (ln->>'receipt_line_no') LIMIT 1);
        SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
        out := api._post_stock_movement(p_tenant, occ, 'pur.supplier_return_line:' || (ln->>'line_no'), e.policy_version_id, at,
                 jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', ln->>'location_id', 'item_id', ln->>'item_id', 'qty', ln->>'base_qty', 'uom_id', ln->>'base_uom_id',
                    'inventory_account_id', bs.inventory_account_id, 'offset_account_id', grni, 'method_version_ref', bs.method_version_ref, 'value', ln->>'value')
                 || CASE WHEN ln ? 'lot_id' THEN jsonb_build_object('lot_id', ln->>'lot_id') ELSE '{}'::jsonb END, NULL);
        PERFORM api._aud_context(p_tenant);
        mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
        dj := NULL; dv := (ln->>'value')::numeric - (out->>'value')::numeric;
        IF dv <> 0 THEN                                          -- the stock did not bear the price of the delivery: the goods used before had cost that much more or less
            cogs := api._account_role_at(p_tenant, ent, biz, 'COST_OF_GOODS', at);
            dj := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'pur.supplier_return_difference:' || (ln->>'line_no'), e.policy_version_id, at,
                    (SELECT jsonb_agg(jsonb_build_object('account_id', z.acct, 'business_id', biz, 'site_id', sit, 'side', z.side, 'transaction_amount', trim_scale(abs(dv))::text, 'currency', plan->>'currency', 'fx_rate', '1') ORDER BY z.side DESC)
                       FROM (VALUES (CASE WHEN dv > 0 THEN grni ELSE cogs END, 'DEBIT'), (CASE WHEN dv > 0 THEN cogs ELSE grni END, 'CREDIT')) z(acct, side)), NULL);
            PERFORM api._aud_context(p_tenant);
            jids := jids || dj;
        END IF;
        INSERT INTO pur.supplier_return_line (id,tenant_id,return_id,receipt_line_id,lot_id,qty,unit_id,line_no,movement_ref,conversion_version_ref,base_qty,base_uom_id,value,difference_journal_id)
          VALUES (gen_random_uuid(),p_tenant,rid,(ln->>'original_line_id')::uuid,(ln->>'lot_id')::uuid,(ln->>'qty')::numeric,(ln->>'uom_id')::uuid,(ln->>'line_no')::bigint,(out->>'movement_id')::uuid,
                  (ln->>'conversion_version_ref')::uuid,(ln->>'base_qty')::numeric,(ln->>'base_uom_id')::uuid,(ln->>'value')::numeric,dj);
    END LOOP;
    res := jsonb_build_object('supplier_return_id', rid, 'state', plan->>'state', 'receipt_id', plan->>'receipt_id', 'site_id', sit, 'evidence_ids', jsonb_build_array(eid), 'movement_ids', to_jsonb(mids),
             'journal_ids', to_jsonb(jids), 'total', plan->>'total', 'supplier_owes', plan->>'supplier_owes', 'currency', plan->>'currency', 'effect_digest', plan->>'effect_digest',
             'policy_version_id', e.policy_version_id, 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReturnSupplierGoods',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c205.return-supplier-goods.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReturnSupplierGoods', 'pur.supplier_return', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. C-210 takes a return back, with its difference; a delivery with a standing return stays
CREATE OR REPLACE FUNCTION api._reversible_stock_sources() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$ SELECT ARRAY['mdm.opening_posting','pur.receipt_evidence','inv.stock_issue','inv.disposition','pur.supplier_return'] $$;

CREATE OR REPLACE FUNCTION api.reverse_stock_movement(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; h char(64); dg char(64); root uuid; w record;
        d pol.review_decision; r pol.action_request; pv uuid; prior ops.command_receipt; m record; a record; at timestamptz; s bigint; out jsonb;
        cnt timestamptz; named timestamptz; tot record; val numeric; mid uuid; occ uuid := gen_random_uuid(); vid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k WHERE k <> 'counted_at') = ARRAY['evidence_id','movement_id','reason','review_id']
          AND ops._s4_uuid(q->'movement_id') AND ops._s4_uuid(q->'evidence_id') AND ops._s4_uuid(q->'review_id')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
    -- 255 (K-204 (7)): the moment of the count that saw this delivery, when there is one: whoever approves reads it
    IF q ? 'counted_at' THEN
        named := api._production_moment(q->'counted_at');
        IF named IS NULL THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- the 088 hold, word for word: while the K-1 row is HELD, and outside a live synthetic isolation context
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'ReverseStockMovement' AND g.state = 'SUPPORTED')
       OR sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_SOURCE_NOT_ADMITTED: ReverseStockMovement moves, reserves, issues or reverses stock and no stock can exist: no stock movement producer is admitted (opening import C22 is HELD; RecordReceiptEvidence is HELD in B04-S7) and the INV_MOVEMENT / INV_RESERVATION effect kinds are not opened on 058; re-entry the first admitted stock movement producer with its INV effect kind K-3 handover on 058, and the Q-2(i) native journal route for any FIN effect (MC04 combined ruling 2026-12-11)' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseStockMovement', 'tenant_id', p_tenant, 'request', q));
    dg := api._payload_hash(q - 'review_id');
    mid := (q->>'movement_id')::uuid;
    -- authority at the tenant root, before any read (no existence oracle)
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ReverseStockMovement');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseStockMovement');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseStockMovement', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'movement_reversal_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE x.tenant_id = p_tenant AND x.subject_table = 'inv.movement_reversal'
               AND x.subject_id = (prior.result_projection->>'movement_reversal_id')::uuid AND x.action_key = 'ReverseStockMovement'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the review: an APPROVE of a ReverseStockMovement request at the tenant root; a spent approval reads as spent
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = (q->>'review_id')::uuid AND x.decision = 'APPROVE';
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id;
    IF r.id IS NULL OR r.action_key <> 'ReverseStockMovement' OR r.scope_id <> root THEN RAISE EXCEPTION 'stock_reversal_review_invalid' USING ERRCODE='23514'; END IF;
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    SELECT coalesce(g.policy_version_id, g.default_route_id) INTO pv FROM pol.approval_stage_assignment g WHERE g.tenant_id = p_tenant AND g.id = d.stage_assignment_id;
    -- the movement, its source, the evidence
    SELECT x.id, o.origin_namespace, x.movement_slot, x.occurred_at, x.qty, x.uom_id, x.occurrence_id, y.id AS acct, y.title_entity_id, y.item_id, y.lot_id, y.location_id, l.site_id, z.business_id, c.base_value, c.method_version_ref INTO m
      FROM inv.movement x JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.id = x.occurrence_id
      JOIN inv.stock_account y ON y.tenant_id = x.tenant_id AND y.id = coalesce(x.to_account_id, x.from_account_id) JOIN fin.cost_layer c ON c.tenant_id = x.tenant_id AND c.movement_id = x.id
      JOIN org.location l ON l.tenant_id = y.tenant_id AND l.id = y.location_id JOIN org.site z ON z.tenant_id = l.tenant_id AND z.id = l.site_id
     WHERE x.tenant_id = p_tenant AND x.id = mid;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_movement_unknown' USING ERRCODE='23503'; END IF;
    IF m.origin_namespace = 'inv.movement_reversal' THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
    IF m.origin_namespace <> ALL (api._reversible_stock_sources()) THEN
        RAISE EXCEPTION 'HELD: STOCK_REVERSAL_SOURCE_HELD: the movement belongs to a document whose own card has not admitted its reversal; re-entry that card (E4, E5, E6)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact x WHERE x.tenant_id = p_tenant AND x.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'stock_reversal_evidence_unknown' USING ERRCODE='23503'; END IF;
    -- one reversal per movement, decided here first, so that the second of two callers reads it as such (the engine checks it again)
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement_reversal:' || p_tenant::text || ':' || mid::text, 0));
    IF EXISTS (SELECT FROM inv.movement x WHERE x.tenant_id = p_tenant AND x.original_movement_id = mid) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- 268: the stock before the adoption. The adoption writes the audit chain of the workspace, and every other command holds its goods when it comes to that; the other way
    -- round a reversal and any entry of the same goods at the same moment wait for each other and one of them fails. The delivery (143) likewise
    PERFORM api._lock_stock_pools(p_tenant, m.title_entity_id, m.business_id, m.site_id, ARRAY[m.item_id]);
    IF starts_with(m.movement_slot, 'pur.receipt_line:') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:' || p_tenant::text || ':' || m.occurrence_id::text, 0)); END IF;
    -- the adoption: the requester only, the exact approved payload, the whole quorum, inside the window, once
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'ReverseStockMovement', r.version, r.payload_hash::text, dg, ARRAY[vid],
        jsonb_build_object('movement_reversal_id', vid, 'movement_id', mid, 'request_hash', h, 'effect_digest', dg)
          || CASE WHEN named IS NOT NULL THEN jsonb_build_object('counted_at', api._instant(named)) ELSE '{}'::jsonb END, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    -- 255: a line of a delivery whose goods a settled count already saw. The delivery goes back whole and what was counted stays: the same quantity is put on the
    -- books as found by the count. The approval names the count; a count that is settled after the approval asks for a new one. Decided under the lock of the pool
    IF starts_with(m.movement_slot, 'pur.receipt_line:') THEN cnt := api._stock_first_count(p_tenant, m.acct, m.occurred_at); END IF;
    IF cnt IS NULL AND named IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_not_counted' USING ERRCODE='23514'; END IF;
    IF cnt IS NOT NULL AND cnt IS DISTINCT FROM named THEN
        RAISE EXCEPTION 'HELD: STOCK_BEFORE_COUNT_HELD: these goods were counted at this place after that date and the books already stand on that count; re-entry a request that names the count (counted_at), approved by another person: the delivery goes back and the counted quantity stays'
            USING ERRCODE='55000', DETAIL=to_char(cnt AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'); END IF;
    IF cnt IS NOT NULL THEN
        -- what they are worth: the average of the stock without this delivery, half-up at 8 places. When the stock does not bear that (all of it used, or worth less
        -- than the delivery), the value of the delivery itself: then the stock keeps its value and the count difference carries the price
        SELECT * INTO tot FROM api._stock_pool_totals(p_tenant, m.title_entity_id, m.business_id, m.item_id, m.site_id);
        val := m.base_value;
        IF tot.qty > m.qty AND tot.value > m.base_value THEN
            val := trim_scale(div(2 * (tot.value - m.base_value) * m.qty * 100000000 + (tot.qty - m.qty), 2 * (tot.qty - m.qty)) * 0.00000001);
            IF val <= 0 THEN val := m.base_value; END IF;
        END IF;
    END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.movement_reversal',mid::text,h,w.actor_id,at,at,'RECORDED');
    IF cnt IS NOT NULL THEN                                      -- first the counted goods, then the delivery out: the shelf never holds less than was counted
        out := api._post_stock_movement(p_tenant, occ, 'inv.reversal_counted', pv, at,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', m.title_entity_id, 'business_id', m.business_id, 'location_id', m.location_id, 'item_id', m.item_id, 'qty', trim_scale(m.qty)::text, 'uom_id', m.uom_id,
                    'inventory_account_id', (SELECT x.account_id FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id AND x.debit_base > 0
                                              WHERE j.tenant_id = p_tenant AND j.entity_id = m.title_entity_id AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:' || m.movement_slot LIMIT 1),
                    'offset_account_id', api._account_role_at(p_tenant, m.title_entity_id, m.business_id, 'STOCK_COUNT_DIFFERENCE', at), 'method_version_ref', m.method_version_ref, 'value', trim_scale(val)::text)
                 || CASE WHEN m.lot_id IS NOT NULL THEN jsonb_build_object('lot_id', m.lot_id) ELSE '{}'::jsonb END, NULL);
        PERFORM api._aud_context(p_tenant);
    END IF;
    out := api._post_stock_movement(p_tenant, occ, 'reversal', pv, at, NULL, mid);
    PERFORM api._aud_context(p_tenant);
    -- 268 (K-220 (7)): goods come back from a supplier: the difference that was booked beside them goes back with them
    PERFORM api._post_native_journal(p_tenant, m.title_entity_id, occ, 'FIN_JOURNAL', 'pur.supplier_return_difference:reversal', pv, at, NULL, x.difference_journal_id)
       FROM pur.supplier_return_line x WHERE x.tenant_id = p_tenant AND x.movement_ref = mid AND x.difference_journal_id IS NOT NULL;
    PERFORM api._aud_context(p_tenant);
    INSERT INTO inv.movement_reversal (id,tenant_id,occurrence_id,version,created_at,state,movement_id,reason,evidence_id,review_id)
      VALUES (vid,p_tenant,occ,1,at,'REVERSED',mid,q->>'reason',(q->>'evidence_id')::uuid,d.id);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReverseStockMovement', 'inv.movement_reversal', vid, h);
    RETURN QUERY SELECT vid, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION pur.guard_w2_invoiced_receipt() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o record;
BEGIN
    IF NEW.original_movement_id IS NULL THEN RETURN NEW; END IF;
    SELECT m.occurrence_id, m.movement_slot INTO o FROM inv.movement m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.original_movement_id;
    IF NOT FOUND OR NOT starts_with(o.movement_slot, 'pur.receipt_line:') THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:'||NEW.tenant_id::text||':'||o.occurrence_id::text, 0));
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = re.tenant_id AND rl.parent_id = re.id
                 JOIN pur.invoice_receipt_allocation a ON a.tenant_id = rl.tenant_id AND a.receipt_line_id = rl.id
                WHERE re.tenant_id = NEW.tenant_id AND re.occurrence_id = o.occurrence_id AND 'pur.receipt_line:' || rl.line_no = o.movement_slot) THEN
        RAISE EXCEPTION 'HELD: INVOICED_RECEIPT_REVERSAL_HELD: a supplier invoice is matched against this receipt; goods already billed go back through a supplier return and its credit note (C-205, C-298), not through a reversal of the receipt'
            USING ERRCODE='55000'; END IF;
    -- 268 (K-220 (7)): goods of this line went back to the supplier: that is taken back first
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = re.tenant_id AND rl.parent_id = re.id
                WHERE re.tenant_id = NEW.tenant_id AND re.occurrence_id = o.occurrence_id AND 'pur.receipt_line:' || rl.line_no = o.movement_slot AND api._supplier_returned(re.tenant_id, rl.id) > 0) THEN
        RAISE EXCEPTION 'HELD: RETURNED_RECEIPT_REVERSAL_HELD: goods of this delivery line went back to the supplier; re-entry the reversal of that return, then of the delivery'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 7. the bill (143's body): what went back is not billed, the rest is
CREATE OR REPLACE FUNCTION api._post_supplier_invoice_match(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_posted_at timestamptz,
                                                 p_request jsonb, p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w2_invoice_writer', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        E12 CONSTANT numeric := 1000000000000; U12 CONSTANT numeric := 0.000000000001;   -- times U12 is exact; a division by E12 would round
        E8 CONSTANT numeric := 100000000; U8 CONSTANT numeric := 0.00000001;
        q jsonb; h text; slot text; basis text; hold text; hold_at text; other_bills jsonb := '[]'::jsonb; pay_acct uuid; due date; plan jsonb; ent uuid; sup uuid; cur text;
        old record; r record; rows jsonb; jlines jsonb; items jsonb; net numeric; tax numeric;
        jid uuid; mid uuid := gen_random_uuid(); at timestamptz;
BEGIN
    IF jsonb_typeof(p_request) = 'object' AND jsonb_typeof(p_request->'invoice_lines') = 'array'
       AND (SELECT coalesce(sum(CASE WHEN jsonb_typeof(e->'receipt_allocations') = 'array' THEN jsonb_array_length(e->'receipt_allocations') ELSE 0 END), 0)
              FROM jsonb_array_elements(p_request->'invoice_lines') e WHERE jsonb_typeof(e) = 'object') > 10000 THEN
        RAISE EXCEPTION 'HELD: INVOICE_SIZE_HELD: an invoice of more than 10000 receipt allocations is not posted (K-144 (7)); re-entry the performance card for the Master size'
            USING ERRCODE='55000'; END IF;
    -- ---------------------------------------------------------- arguments and the basis
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_posted_at IS NULL OR NOT isfinite(p_posted_at)
       OR p_request IS NULL OR p_basis IS NULL OR jsonb_typeof(p_basis) <> 'object'
       OR jsonb_typeof(p_basis->'payable_account_id') IS DISTINCT FROM 'string' OR (p_basis->>'payable_account_id') COLLATE "C" !~ uuid_re
       OR jsonb_typeof(p_basis->'due_date') IS DISTINCT FROM 'string'
       OR (p_basis->>'due_date') COLLATE "C" !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' OR (p_basis->>'due_date') COLLATE "C" < '0001'
       OR EXISTS (SELECT FROM jsonb_object_keys(p_basis) k WHERE k NOT IN ('payable_account_id','due_date','confirmed_other_bills'))
       OR (p_basis ? 'confirmed_other_bills' AND (jsonb_typeof(p_basis->'confirmed_other_bills') <> 'array' OR jsonb_array_length(p_basis->'confirmed_other_bills') NOT BETWEEN 1 AND 100
           OR jsonb_path_exists(p_basis->'confirmed_other_bills', '$[*] ? (@.type() != "string")'))) THEN
        RAISE EXCEPTION 'supplier_invoice_post_invalid' USING ERRCODE='23514'; END IF;
    BEGIN due := (p_basis->>'due_date')::date;                                       -- a day the month does not have
    EXCEPTION WHEN datetime_field_overflow THEN RAISE EXCEPTION 'supplier_invoice_post_invalid' USING ERRCODE='23514'; END;
    pay_acct := (p_basis->>'payable_account_id')::uuid;
    IF p_basis ? 'confirmed_other_bills' THEN
        IF EXISTS (SELECT FROM jsonb_array_elements_text(p_basis->'confirmed_other_bills') x WHERE x COLLATE "C" !~ uuid_re) THEN
            RAISE EXCEPTION 'supplier_invoice_post_invalid' USING ERRCODE='23514'; END IF;
        SELECT jsonb_agg(DISTINCT lower(x)) INTO other_bills FROM jsonb_array_elements_text(p_basis->'confirmed_other_bills') x;
    END IF;
    q := api._supplier_invoice_request(p_request);                                   -- 23514 supplier_invoice_request_invalid
    h := api._payload_hash(q);
    slot := 'pur.invoice_match:' || h;
    basis := api._payload_hash(jsonb_build_object('payload', h, 'payable_account_id', pay_acct, 'due_date', due, 'confirmed_other_bills', other_bills, 'policy_version_id', p_policy_version,
                                                  'posted_at', to_char(p_posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')));

    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: INVOICE_POST_NOT_ADMITTED: supplier invoices are posted only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the occurrence (the effect slot), then inside the plan the order and the invoice key
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_post:'||p_tenant::text||':'||p_occurrence::text, 0));

    -- ---------------------------------------------------------- idempotent replay on the occurrence, before any other read
    SELECT m.id, m.state, m.hold_reason, m.basis_digest INTO old FROM pur.invoice_match m WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence;
    IF FOUND THEN
        IF old.basis_digest <> basis THEN RAISE EXCEPTION 'supplier_invoice_effect_conflict' USING ERRCODE='23505'; END IF;
        SELECT sum(l.qty * l.unit_price), sum(l.tax_amount) INTO net, tax FROM pur.invoice_match_line l WHERE l.tenant_id = p_tenant AND l.parent_id = old.id;
        SELECT j.id INTO jid FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = slot;
        SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', o.id, 'business_id', x.business_id, 'site_id', x.site_id,
                                            'amount', trim_scale(o.original_amount)::text) ORDER BY x.line_no), '[]'::jsonb) INTO items
          FROM fin.open_item o JOIN fin.journal_line x ON x.tenant_id = o.tenant_id AND x.id = o.journal_line_id
         WHERE o.tenant_id = p_tenant AND x.journal_id = jid;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('match_id', old.id, 'state', old.state, 'hold_reason', old.hold_reason,
                                  'journal_ids', CASE WHEN jid IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jid) END,
                                  'open_item_ids', jsonb_path_query_array(items, '$[*].open_item_id'), 'open_items', items,
                                  'totals', jsonb_build_object('net', trim_scale(net)::text, 'tax', trim_scale(tax)::text, 'gross', trim_scale(net + tax)::text),
                                  'payload_hash', h, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the match, decided by the 142 plan
    -- the plan's own two locks first (same keys, same order): locks taken inside the block below are released when it catches a mismatch
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:po:'||p_tenant::text||':'||(q->>'po_id'), 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:key:'||p_tenant::text||':'||(q->>'supplier_id')||':'||api._invoice_number_loose_key(q->>'invoice_number'), 0));
    at := clock_timestamp();
    BEGIN
        plan := api._plan_supplier_invoice_match(p_tenant, p_request);
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS hold = MESSAGE_TEXT, hold_at = PG_EXCEPTION_DETAIL;
        IF hold NOT IN ('supplier_invoice_price_mismatch','supplier_invoice_allocation_mismatch','supplier_invoice_over_ordered','supplier_invoice_over_limit') THEN RAISE; END IF;
    END;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);                      -- the plan hands the caller's context back
    IF hold IS NULL THEN                                                             -- K-151: a number that resembles another bill's
        IF NOT other_bills <@ (plan->'posting_facts'->'similar_bills') THEN
            RAISE EXCEPTION 'supplier_invoice_confirmation_mismatch' USING ERRCODE='23514'; END IF;
        -- the first eight by id and how many more: the reason stays short, and a release that names these eight is told the next ones
        SELECT string_agg(y.x, ', ' ORDER BY y.x) FILTER (WHERE y.n <= 8) || CASE WHEN count(*) > 8 THEN format(' and %s more', count(*) - 8) ELSE '' END INTO hold_at
          FROM (SELECT x, row_number() OVER (ORDER BY x) AS n FROM jsonb_array_elements_text(plan->'posting_facts'->'similar_bills') x WHERE NOT other_bills ? x) y;
        IF hold_at IS NOT NULL THEN hold := 'supplier_invoice_number_similar'; END IF;
    END IF;
    IF hold IS NOT NULL THEN                                                         -- K-144 (4): stored HELD, no allocation, no journal, no payable
        IF hold_at <> '' THEN hold := hold || ': ' || hold_at; END IF;
        SELECT o.entity_id INTO ent FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = (q->>'po_id')::uuid;
        PERFORM set_config('c10.w2_invoice_writer', '1', true);
        INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state,occurrence_id,basis_digest,hold_reason)
          VALUES (mid,p_tenant,1,at,at,(q->>'supplier_id')::uuid,ent,q->>'invoice_number',(q->>'invoice_date')::date,q->>'currency','HELD',p_occurrence,basis,hold);
        INSERT INTO pur.invoice_match_line (id,tenant_id,parent_id,line_no,po_line_id,qty,unit_price,tax_amount,receipt_line_ids)
          SELECT gen_random_uuid(),p_tenant,mid,l.line_no,l.po_line_id,l.qty,l.unit_price,l.tax_amount,jsonb_path_query_array(l.receipt_allocations, '$[*].receipt_line_id')
            FROM jsonb_to_recordset(q->'invoice_lines') AS l(line_no int, po_line_id uuid, qty numeric, unit_price numeric, tax_amount numeric, receipt_allocations jsonb);
        PERFORM set_config('c10.w2_invoice_writer', coalesce(flag0, ''), true);
        SELECT sum(l.qty * l.unit_price), sum(l.tax_amount) INTO net, tax FROM jsonb_to_recordset(q->'invoice_lines') AS l(qty numeric, unit_price numeric, tax_amount numeric);
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('match_id', mid, 'state', 'HELD', 'hold_reason', hold, 'journal_ids', '[]'::jsonb, 'open_item_ids', '[]'::jsonb, 'open_items', '[]'::jsonb,
                                  'totals', jsonb_build_object('net', trim_scale(net)::text, 'tax', trim_scale(tax)::text, 'gross', trim_scale(net + tax)::text),
                                  'payload_hash', h, 'replayed', false);
    END IF;
    ent := (plan->'match'->>'entity_id')::uuid; sup := (plan->'match'->>'supplier_id')::uuid; cur := plan->'match'->>'currency';
    net := (plan->'totals'->>'net')::numeric; tax := (plan->'totals'->>'tax')::numeric;
    IF (plan->'posting_facts'->>'fx_required')::boolean THEN
        RAISE EXCEPTION 'HELD: INVOICE_FX_HELD: an order in another currency than the entity''s base currency needs the rate source and the FX storage; re-entry the FX rate rule'
            USING ERRCODE='55000'; END IF;
    IF tax <> 0 THEN
        RAISE EXCEPTION 'HELD: INVOICE_TAX_HELD: a tax amount needs the input tax account and the tax rule version (B07); re-entry the tax posting rule'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = pay_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                   AND a.account_kind = 'LIABILITY') THEN
        RAISE EXCEPTION 'supplier_invoice_account_invalid' USING ERRCODE='23514', DETAIL='payable_account_id'; END IF;
    IF due < (plan->'match'->>'invoice_date')::date THEN RAISE EXCEPTION 'supplier_invoice_due_date_invalid' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- no fictitious payable: every allocation against its receipt's stock movement
    -- one lock per receipt, in one order: a reversal of its stock movement takes the same one (pur.guard_w2_invoiced_receipt), so what
    -- is read below is what stands when this invoice commits
    FOR r IN SELECT DISTINCT re.occurrence_id::text AS occ FROM jsonb_array_elements_text(q->'receipt_ids') x(id)
               JOIN pur.receipt_evidence re ON re.tenant_id = p_tenant AND re.id = x.id::uuid ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_post:'||p_tenant::text||':'||r.occ, 0));
    END LOOP;
    -- the movement the 116 engine wrote at (receipt occurrence, 'pur.receipt_line:<line_no>'); what it credited is read from its own
    -- journal (the account and the value), never from a figure of this request. The two slots are computed first, as plain columns:
    -- under row security a join on a computed text is not leakproof and could not use the unique keys. The stock unit is the item's
    -- base unit (115 admits no other), so a movement in another unit does not fit.
    WITH k AS MATERIALIZED (
        SELECT l.line_no, l.item_id, l.amount, l.base_qty AS line_base, a.receipt_line_id, a.base_qty AS a_base, a.business_id, a.site_id,
               i.base_uom_id, rl.location_id, rl.uom_id AS rl_uom_id, rl.qty_received, re.occurrence_id, re.actual_at, re.created_at,
               'pur.receipt_line:' || rl.line_no AS mslot, 'inv.movement:pur.receipt_line:' || rl.line_no AS jslot
          FROM jsonb_to_recordset(plan->'lines') AS l(line_no int, item_id uuid, amount numeric, base_qty numeric, allocations jsonb)
          CROSS JOIN LATERAL jsonb_to_recordset(l.allocations) AS a(receipt_line_id uuid, base_qty numeric, business_id uuid, site_id uuid)
          JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = l.item_id
          JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.id = a.receipt_line_id
          JOIN pur.receipt_evidence re ON re.tenant_id = p_tenant AND re.id = rl.parent_id),
    jr AS MATERIALIZED (                                                             -- each receipt line's stock journal, by its whole unique key
        SELECT s.occurrence_id, s.jslot, (SELECT j.id FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = s.occurrence_id
                                             AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = s.jslot) AS jid
          FROM (SELECT DISTINCT k.occurrence_id, k.jslot FROM k) s)
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.line_no, x.receipt_line_id) INTO rows FROM (
        SELECT k.line_no, k.receipt_line_id, k.amount AS line_amount, k.line_base, k.a_base, k.business_id, k.site_id, mv.id AS mv_id,
               (mv.to_account_id IS NOT NULL AND mv.original_movement_id IS NULL AND mv.uom_id = k.base_uom_id AND sa.location_id = k.location_id
                AND sa.item_id = k.item_id AND sa.title_entity_id IS NOT DISTINCT FROM ent) AS mv_fits, mv.qty AS m_base,
               CASE WHEN k.rl_uom_id = k.base_uom_id THEN k.qty_received
                    WHEN cr.id IS NOT NULL AND mod(k.qty_received * cr.numerator * E12, cr.denominator) = 0
                    THEN div(k.qty_received * cr.numerator * E12, cr.denominator) * U12 END AS r_base,
               EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = mv.id) AS reversed,
               -- 268 (K-220 (6)): what went back to the supplier is not billed: received, less billed before, less returned (a return that was taken back does not count)
               (b.back > 0 AND b.back + b.taken + sum(k.a_base) OVER (PARTITION BY k.receipt_line_id) > mv.qty) AS returned,
               (mv.occurred_at > p_posted_at) AS early, g.account_id AS grni, g.credit_base AS mv_value,
               (g.account_id = pay_acct OR g.account_kind <> 'LIABILITY') AS bad_account
          FROM k JOIN jr ON jr.occurrence_id = k.occurrence_id AND jr.jslot = k.jslot
          LEFT JOIN inv.movement mv ON mv.tenant_id = p_tenant AND mv.occurrence_id = k.occurrence_id AND mv.movement_slot = k.mslot
          LEFT JOIN inv.stock_account sa ON sa.tenant_id = p_tenant AND sa.id = mv.to_account_id
          CROSS JOIN LATERAL (SELECT api._supplier_returned(p_tenant, k.receipt_line_id) AS back,
                                     (SELECT coalesce(sum(z.base_qty), 0) FROM pur.invoice_receipt_allocation z WHERE z.tenant_id = p_tenant AND z.receipt_line_id = k.receipt_line_id) AS taken) b
          LEFT JOIN LATERAL (SELECT jx.account_id, jx.credit_base,
                                    (SELECT ac.account_kind FROM fin.account ac WHERE ac.tenant_id = p_tenant AND ac.id = jx.account_id) AS account_kind
                               FROM fin.journal_line jx WHERE jx.tenant_id = p_tenant AND jx.journal_id = jr.jid AND jx.credit_base > 0
                              ORDER BY jx.line_no LIMIT 1) g ON mv.id IS NOT NULL
          LEFT JOIN LATERAL api._base_conversion_at(p_tenant, k.item_id, k.rl_uom_id, k.base_uom_id, k.actual_at, k.created_at) cr ON k.rl_uom_id <> k.base_uom_id
    ) x;
    -- the first allocation in document order that does not hold, and of its faults the first in the order of the header
    SELECT x.line_no, x.receipt_line_id, (x.mv_id IS NULL) AS missing,
           (NOT coalesce(x.mv_fits, false) OR x.grni IS NULL OR x.r_base IS NULL OR x.m_base IS NULL OR x.m_base <> x.r_base) AS misfit,
           x.reversed, x.returned, x.early, x.bad_account, (x.mv_value * x.line_base <> x.line_amount * x.r_base) AS variance
      INTO r
      FROM jsonb_to_recordset(rows) AS x(line_no int, receipt_line_id uuid, line_amount numeric, line_base numeric, a_base numeric, mv_id uuid,
                                         mv_fits boolean, r_base numeric, m_base numeric, reversed boolean, returned boolean, early boolean, bad_account boolean,
                                         grni uuid, mv_value numeric)
     WHERE x.mv_id IS NULL OR NOT coalesce(x.mv_fits, false) OR x.grni IS NULL OR x.r_base IS NULL OR x.m_base IS NULL OR x.m_base <> x.r_base
        OR x.reversed OR x.returned OR x.early OR x.bad_account OR x.mv_value * x.line_base <> x.line_amount * x.r_base
        OR mod(x.line_amount * x.a_base * E8, x.line_base) <> 0
     ORDER BY x.line_no, x.receipt_line_id LIMIT 1;
    IF FOUND THEN
        IF r.missing THEN RAISE EXCEPTION 'supplier_invoice_receipt_not_posted' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.misfit THEN RAISE EXCEPTION 'supplier_invoice_receipt_movement_mismatch' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.reversed THEN RAISE EXCEPTION 'supplier_invoice_receipt_reversed' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.returned THEN RAISE EXCEPTION 'supplier_invoice_receipt_returned' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.early THEN RAISE EXCEPTION 'supplier_invoice_posted_before_receipt' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.bad_account THEN RAISE EXCEPTION 'supplier_invoice_account_invalid' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.variance THEN
            RAISE EXCEPTION 'HELD: INVOICE_PRICE_VARIANCE_HELD: the invoiced value differs from what the receipt credited to goods received not invoiced; the price variance rule is undecided (K-140); re-entry that rule and its account'
                USING ERRCODE='55000', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        RAISE EXCEPTION 'HELD: INVOICE_ROUNDING_HELD: an allocation whose share of its line amount is not exact at 8 places needs the undecided rounding rule (K-141); re-entry the approved rounding rule and its account'
            USING ERRCODE='55000', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id);
    END IF;

    -- ---------------------------------------------------------- the journal: debit what each receipt credited, credit the payable, per business and site
    SELECT jsonb_agg(z.line ORDER BY z.side DESC, z.k) INTO jlines FROM (
        SELECT 'DEBIT' AS side, x.grni::text || x.business_id::text || x.site_id::text AS k,
               jsonb_build_object('account_id', x.grni, 'business_id', x.business_id, 'site_id', x.site_id, 'side', 'DEBIT',
                                  'transaction_amount', trim_scale(sum(div(x.line_amount * x.a_base * E8, x.line_base) * U8))::text,
                                  'currency', cur, 'fx_rate', '1') AS line
          FROM jsonb_to_recordset(rows) AS x(line_amount numeric, line_base numeric, a_base numeric, business_id uuid, site_id uuid, grni uuid)
         GROUP BY x.grni, x.business_id, x.site_id
        UNION ALL
        SELECT 'CREDIT', x.business_id::text || x.site_id::text,
               jsonb_build_object('account_id', pay_acct, 'business_id', x.business_id, 'site_id', x.site_id, 'side', 'CREDIT',
                                  'transaction_amount', trim_scale(sum(div(x.line_amount * x.a_base * E8, x.line_base) * U8))::text,
                                  'currency', cur, 'fx_rate', '1')
          FROM jsonb_to_recordset(rows) AS x(line_amount numeric, line_base numeric, a_base numeric, business_id uuid, site_id uuid)
         GROUP BY x.business_id, x.site_id) z;
    jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', slot, p_policy_version, p_posted_at, jlines, NULL);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);

    -- ---------------------------------------------------------- write: the match, its lines, its allocations, the payable open items
    PERFORM set_config('c10.w2_invoice_writer', '1', true);
    INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state,occurrence_id,basis_digest)
      VALUES (mid,p_tenant,1,at,at,sup,ent,plan->'match'->>'invoice_number',(plan->'match'->>'invoice_date')::date,cur,'MATCHED',p_occurrence,basis);
    INSERT INTO pur.invoice_match_line (id,tenant_id,parent_id,line_no,po_line_id,qty,unit_price,tax_amount,receipt_line_ids)
      SELECT gen_random_uuid(),p_tenant,mid,l.line_no,l.po_line_id,l.qty,l.unit_price,l.tax_amount,l.receipt_line_ids
        FROM jsonb_to_recordset(plan->'lines') AS l(line_no int, po_line_id uuid, qty numeric, unit_price numeric, tax_amount numeric, receipt_line_ids jsonb);
    INSERT INTO pur.invoice_receipt_allocation (id,tenant_id,invoice_line_id,receipt_line_id,base_qty,base_uom_id,uom_id,conversion_version_ref,occurrence_id)
      SELECT gen_random_uuid(),p_tenant,il.id,a.receipt_line_id,a.base_qty,a.base_uom_id,a.uom_id,a.conversion_version_ref,p_occurrence
        FROM jsonb_to_recordset(plan->'lines') AS l(line_no int, allocations jsonb)
        JOIN pur.invoice_match_line il ON il.tenant_id = p_tenant AND il.parent_id = mid AND il.line_no = l.line_no
        CROSS JOIN LATERAL jsonb_to_recordset(l.allocations) AS a(receipt_line_id uuid, base_qty numeric, base_uom_id uuid, uom_id uuid, conversion_version_ref uuid);
    INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
      SELECT gen_random_uuid(),p_tenant,1,at,at,ent,sup,x.id,due,x.transaction_amount,cur,'OPEN'
        FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = jid AND x.credit_base > 0;
    PERFORM set_config('c10.w2_invoice_writer', coalesce(flag0, ''), true);
    SELECT jsonb_agg(jsonb_build_object('open_item_id', o.id, 'business_id', x.business_id, 'site_id', x.site_id,
                                        'amount', trim_scale(o.original_amount)::text) ORDER BY x.line_no) INTO items
      FROM fin.open_item o JOIN fin.journal_line x ON x.tenant_id = o.tenant_id AND x.id = o.journal_line_id
     WHERE o.tenant_id = p_tenant AND x.journal_id = jid;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('match_id', mid, 'state', 'MATCHED', 'hold_reason', NULL, 'journal_ids', jsonb_build_array(jid), 'open_item_ids', jsonb_path_query_array(items, '$[*].open_item_id'), 'open_items', items,
                              'totals', jsonb_build_object('net', trim_scale(net)::text, 'tax', '0', 'gross', trim_scale(net)::text),
                              'payload_hash', h, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 8. what the approver is asked (265's body and one action)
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','PaySupplierInCash','AllocateOpenItem','ReverseTenderAllocation','ReverseSupplierPayment','RecordDirectPurchase','ReturnSupplierGoods','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','TransformLot','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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
            IF NOT (plan->>'needs_approval')::boolean THEN RAISE EXCEPTION 'yield_needs_no_approval' USING ERRCODE='23514'; END IF;
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(q)); END IF;
        -- nobody types the amount: it is what the materials are worth in the books. A worth may have eight places and an approval carries six, and it is the highest value covered, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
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
    ELSIF p_action = 'ReverseTenderAllocation' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a payment is taken off a bill only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the request of the command: it names no review, the server finds it
        IF q ? 'review_id' THEN RAISE EXCEPTION 'allocation_reversal_request_invalid' USING ERRCODE='23514', DETAIL='request: unknown key'; END IF;
        q := api._allocation_reversal_request(q || jsonb_build_object('review_id', '00000000-0000-0000-0000-000000000000')) - 'review_id';
        -- an allocation that does not exist, or of another workspace, is refused in the words of a missing right
        IF NOT EXISTS (SELECT FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.id = (q->>'allocation_id')::uuid) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        plan := api._allocation_reversal_plan(p_tenant, q);
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'ReverseSupplierPayment' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a payment to a supplier is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        q := api._supplier_payment_reversal_request(q);
        -- what is no payment to a supplier of this workspace is refused in the words of a missing right, as the command does
        IF api._ui_supplier_payment_entity(p_tenant, (q->>'tender_id')::uuid) IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        plan := api._supplier_payment_reversal_plan(p_tenant, q);
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'PaySupplierInCash' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._supplier_in_cash_plan(p_tenant, api._supplier_in_cash_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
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
    ELSIF p_action = 'ReturnSupplierGoods' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods go back to a supplier only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- nobody types the amount: it is what the goods cost in their delivery
        plan := api._supplier_return_plan(p_tenant, api._supplier_return_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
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

-- ---------------------------------------------------------------- 9. ownership and the registry: the K-130 path, then K-5
ALTER FUNCTION api._supplier_return_plan(uuid,jsonb,timestamptz) OWNER TO c10_definer;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._supplier_returned(uuid,uuid)','api._supplier_return_request(jsonb)','api._supplier_return_plan(uuid,jsonb,timestamptz)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;
SELECT iam._promote_grantable_action('ReturnSupplierGoods', 'return_supplier_goods', '073', '268');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReturnSupplierGoods','MANDATORY','{return_supplier_goods}','268','B04 C-205 ReturnSupplierGoods r1 (K-220): synthetic-only return of delivered goods with another person''s approval, stock and journal in one transaction');
