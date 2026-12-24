-- 118 PROVISIONAL NUMBER (card W2 #178, lane L2, C10-PURCHASE), stacked on 117 (the invoice match core, #406) and 116 (the E2 stock
-- engine, #407). The final number is set on issue #113 by the Integrator. DRAFT: the points marked "for control" below are not ruled.
-- The private posting writer of C-026 MatchSupplierInvoice: api._post_supplier_invoice_match. It opens no public command.
-- Sources: Center BP_Command_Fields C-026 (effects "PUR invoice/receipt allocation evidence; existing certified FIN AP recognition once;
-- no actual settlement"; e20r "invoke the canonical FIN writer and return its source-linked journal"; 07E32R OD-05 "No fictitious
-- payable"), H-20.3 (never relaxed: balanced journal, one journal per occurrence and effect slot, idempotent replay, append-only, open
-- period, one writer per effect, exact conversion), H-21.2(a) (business and site on every journal line), H-21.4 W2, H-21.5 (the engine
-- integrity suite), the 116 engine as the pattern for a private writer (producer guard, definer-only, marker-bound rows), M-562 BRIEF 3.
--
-- What this migration opens, and only that:
--   * pur.invoice_match, pur.invoice_match_line, pur.invoice_receipt_allocation (091, slice S7) and fin.open_item (087, slice S3) lose
--     their physical CHECK (false) holds. Their only producer is the private SECURITY DEFINER api._post_supplier_invoice_match, run as
--     c10_definer with a transaction-local writer flag; a direct INSERT without that flag (any role, the owner included) is refused
--     55000 by the producer guard guard_b04_producer (the D-30 shape of 116). No column, key or foreign key is added or changed.
--   * One call writes, in ONE transaction: the match (T-327 'MATCHED'), its lines (T-328), its receipt allocations (T-329), ONE journal
--     through the private api._post_native_journal (113), and one payable open item (fin.open_item) per credited business and site.
--     When any part is refused nothing of the others survives.
--   * The journal: for every allocation, debit the account the receipt's own stock movement credited (goods received not invoiced,
--     H-20.2 / H-21.4 E4) with the invoiced share of that movement's value; credit the payable account, per business and site, with the
--     same amounts. So every business and every site balances on its own, and the payable of an invoice that spans two sites is two
--     open items (fin.open_item is one per journal line).
--   * No fictitious payable (OD-05), the E2-dependent part: every receipt line an invoice names must have its stock movement, written by
--     the 116 engine at (the receipt's occurrence, slot 'pur.receipt_line:<line_no>'): a RECEIPT into the receipt line's location, of the
--     invoiced item, of the order's entity, for exactly the received quantity, and not reversed. The invoice may recognize only what
--     that movement credited: the invoiced value per base unit must equal the movement's value per base unit; a difference is a price
--     variance and stays HELD (K-140). The plan (117) already keeps the quantity inside what the receipt line received.
--   * Idempotent replay: the effect slot of the journal is 'pur.invoice_match:<normalized payload hash>' (the Master idempotency rule),
--     one invoice per occurrence. The same request on the same occurrence with the same basis returns the stored result and writes
--     nothing; anything else on that occurrence is 23505; the same invoice key on another occurrence is the plan's 23505 duplicate.
--   * Synthetic never promoted: rows are written only under the live synthetic marker and are visible to the definer only while one
--     exists (the row policies below); the journal carries the marker itself (113).
-- Fail closed where the approved sources are silent (55000 HELD, each with its re-entry):
--   * INVOICE_IDENTITY_ALLOCATION_HELD: an allocation already in the item's base unit has no conversion row to store in T-329
--     conversion_version_ref (NOT NULL; K-144 item 1). This is the commonest invoice (receive kg, invoice kg). For control.
--   * INVOICE_TAX_HELD: a tax amount needs the input tax account and the tax rule version (B07).
--   * INVOICE_FX_HELD: an order in another currency than the entity's base currency needs the rate source.
--   * INVOICE_PRICE_VARIANCE_HELD: the invoiced value differs from what the receipt credited (K-140).
--   * INVOICE_ROUNDING_HELD: an allocation's share of its line amount is not exact at 8 places (K-141).
-- Decisions taken here (G-15.1), for control to confirm or change:
--   * The payable account and the due date are given by the caller (as 116 takes its accounts): no account-role map and no payment
--     terms exist. The payable account must be an ACTIVE LIABILITY account of the order's entity; the due date not before the invoice.
--   * The posting instant is the caller's p_posted_at; the 113 engine picks the fiscal period from it and refuses a closed one.
--   * The receipt-to-movement link is (pur.receipt_evidence.occurrence_id, 'pur.receipt_line:' || receipt_line.line_no). The receipt
--     writer (E4 / C-025) must post its movements under exactly that slot, or this lookup changes with it. For C10-ENGINE.
--   * fin.open_item for a payable is produced here. A receivable producer (B05) needs its own entry in the producer guard.
-- Still HELD here, on purpose:
--   * api.match_supplier_invoice stays the 091 HELD stub; MatchSupplierInvoice stays K-1 HELD at '073' with no K-5 row. Authorization,
--     the order of field refusals, the command receipt and the audit row belong to the command that first calls this writer.
--   * A reversal of a posted match: T-327 has no reversal link and one invoice key, so nothing can be stored for it (credit note
--     C-298 has no route). The journal is never reversed alone. For control.
--   * ops.committed_effect_slot FIN_JOURNAL / FIN_OPEN_ITEM and the FE-070 effect binding (095 guard unchanged, as in 116).
--   * Orders and receipts: their producers are HELD (W1, C-025), so in the shipped database no invoice can be posted yet; the plan
--     refuses 23503 supplier_invoice_po_unknown. Service lines without an item, and items a business does not stock, stay HELD.

DO $$ BEGIN
    IF to_regprocedure('api._plan_supplier_invoice_match(uuid,jsonb)') IS NULL OR to_regprocedure('api._supplier_invoice_request(jsonb)') IS NULL
       OR to_regprocedure('api._base_conversion_at(uuid,uuid,uuid,uuid,timestamptz,timestamptz)') IS NULL
       OR to_regprocedure('api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)') IS NULL
       OR to_regprocedure('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)') IS NULL
       OR to_regclass('fin.open_item') IS NULL OR to_regclass('fin.cost_layer') IS NULL THEN
        RAISE EXCEPTION 'the invoice posting writer requires the invoice match core, the 113 journal engine and the 116 stock engine' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pur.invoice_match) OR EXISTS (SELECT FROM pur.invoice_match_line) OR EXISTS (SELECT FROM pur.invoice_receipt_allocation)
       OR EXISTS (SELECT FROM fin.open_item) THEN
        RAISE EXCEPTION 'the invoice posting writer expects empty invoice matches and open items (091 / 087 held them physically)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the holds lifted, the producer guard
ALTER TABLE pur.invoice_match DROP CONSTRAINT invoice_match_unadmitted;
ALTER TABLE pur.invoice_match_line DROP CONSTRAINT invoice_match_line_unadmitted;
ALTER TABLE pur.invoice_receipt_allocation DROP CONSTRAINT invoice_receipt_allocation_unadmitted;
ALTER TABLE fin.open_item DROP CONSTRAINT open_item_unadmitted;

CREATE FUNCTION pur.guard_w2_invoice_writer_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' OR coalesce(current_setting('c10.w2_invoice_writer', true), '') <> '1' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 % writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0] USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.invoice_match FOR EACH ROW EXECUTE FUNCTION pur.guard_w2_invoice_writer_insert('S7');
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.invoice_match_line FOR EACH ROW EXECUTE FUNCTION pur.guard_w2_invoice_writer_insert('S7');
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.invoice_receipt_allocation FOR EACH ROW EXECUTE FUNCTION pur.guard_w2_invoice_writer_insert('S7');
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON fin.open_item FOR EACH ROW EXECUTE FUNCTION pur.guard_w2_invoice_writer_insert('S3');

-- ---------------------------------------------------------------- 2. privileges and policies: the definer only, tenant + live marker
GRANT INSERT ON pur.invoice_match, pur.invoice_match_line, pur.invoice_receipt_allocation, fin.open_item TO c10_definer;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation','fin.open_item'] LOOP
        EXECUTE format('DROP POLICY c10_definer_select ON %s', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 3. the writer
-- p_request: the C-026 request (117 api._supplier_invoice_request). p_basis: {payable_account_id, due_date 'YYYY-MM-DD'}.
-- Result: the Master result_schema {match_id, journal_ids [one], open_item_ids} and {open_items [{open_item_id, business_id, site_id, amount}],
--   totals {net, tax, gross}, payload_hash, replayed}.
-- Refusals, in this order:
--   23514 supplier_invoice_post_invalid (arguments, basis shape), 23514 supplier_invoice_request_invalid (117, the wire contract)
--   C1E03 (not READ COMMITTED), 55000 HELD: INVOICE_POST_NOT_ADMITTED (no live marker), 55000 HELD: tenant unknown or not ACTIVE
--   under the occurrence lock: replayed result, or 23505 supplier_invoice_effect_conflict (this occurrence already carries an invoice
--     with another payload or another basis)
--   every refusal of the 117 plan, under its order and invoice key locks (23505 supplier_invoice_duplicate among them)
--   55000 HELD: INVOICE_FX_HELD, INVOICE_TAX_HELD, INVOICE_IDENTITY_ALLOCATION_HELD
--   23514 supplier_invoice_account_invalid (the payable account), 23514 supplier_invoice_due_date_invalid
--   per allocation, the first in document order: 23514 supplier_invoice_receipt_not_posted, 23514 supplier_invoice_receipt_movement_mismatch,
--     23514 supplier_invoice_receipt_reversed, 23514 supplier_invoice_account_invalid (the receipt credited the payable account),
--     55000 HELD: INVOICE_PRICE_VARIANCE_HELD, 55000 HELD: INVOICE_ROUNDING_HELD
--   then the 113 engine's own refusals (no period for the date, period not OPEN, account not active, ...).
CREATE FUNCTION api._post_supplier_invoice_match(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_posted_at timestamptz,
                                                 p_request jsonb, p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w2_invoice_writer', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        E12 CONSTANT numeric := 1000000000000; U12 CONSTANT numeric := 0.000000000001;   -- times U12 is exact; a division by E12 would round
        E8 CONSTANT numeric := 100000000; U8 CONSTANT numeric := 0.00000001;
        q jsonb; h text; slot text; pay_acct uuid; due date; plan jsonb; ent uuid; sup uuid; cur text;
        old record; r record; rows jsonb; jlines jsonb; items jsonb; same boolean; net numeric; tax numeric;
        jid uuid; mid uuid := gen_random_uuid(); at timestamptz;
BEGIN
    -- ---------------------------------------------------------- arguments and the basis
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_posted_at IS NULL OR NOT isfinite(p_posted_at)
       OR p_request IS NULL OR p_basis IS NULL OR jsonb_typeof(p_basis) <> 'object'
       OR jsonb_typeof(p_basis->'payable_account_id') IS DISTINCT FROM 'string' OR (p_basis->>'payable_account_id') COLLATE "C" !~ uuid_re
       OR jsonb_typeof(p_basis->'due_date') IS DISTINCT FROM 'string'
       OR (p_basis->>'due_date') COLLATE "C" !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' OR (p_basis->>'due_date') COLLATE "C" < '0001'
       OR EXISTS (SELECT FROM jsonb_object_keys(p_basis) k WHERE k NOT IN ('payable_account_id','due_date')) THEN
        RAISE EXCEPTION 'supplier_invoice_post_invalid' USING ERRCODE='23514'; END IF;
    BEGIN due := (p_basis->>'due_date')::date;                                       -- a day the month does not have
    EXCEPTION WHEN datetime_field_overflow THEN RAISE EXCEPTION 'supplier_invoice_post_invalid' USING ERRCODE='23514'; END;
    pay_acct := (p_basis->>'payable_account_id')::uuid;
    q := api._supplier_invoice_request(p_request);                                   -- 23514 supplier_invoice_request_invalid
    h := api._payload_hash(q);
    slot := 'pur.invoice_match:' || h;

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

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any other read
    SELECT j.id, j.effect_slot, j.policy_version_id, j.posted_at INTO old FROM fin.journal j
     WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND starts_with(j.effect_slot, 'pur.invoice_match:')
     LIMIT 1;
    IF FOUND THEN
        SELECT jsonb_agg(jsonb_build_object('open_item_id', o.id, 'business_id', x.business_id, 'site_id', x.site_id,
                                            'amount', trim_scale(o.original_amount)::text) ORDER BY x.line_no),
               bool_and(o.due_date = due AND x.account_id = pay_acct), sum(o.original_amount)
          INTO items, same, net
          FROM fin.open_item o JOIN fin.journal_line x ON x.tenant_id = o.tenant_id AND x.id = o.journal_line_id
         WHERE o.tenant_id = p_tenant AND x.journal_id = old.id;
        IF old.effect_slot = slot AND old.policy_version_id = p_policy_version AND old.posted_at = p_posted_at AND coalesce(same, false) THEN
            SELECT l.parent_id INTO mid FROM pur.invoice_receipt_allocation a
              JOIN pur.invoice_match_line l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
             WHERE a.tenant_id = p_tenant AND a.occurrence_id = p_occurrence LIMIT 1;
            PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
            RETURN jsonb_build_object('match_id', mid, 'journal_ids', jsonb_build_array(old.id), 'open_item_ids', jsonb_path_query_array(items, '$[*].open_item_id'), 'open_items', items,
                                      'totals', jsonb_build_object('net', trim_scale(net)::text, 'tax', '0', 'gross', trim_scale(net)::text),
                                      'payload_hash', h, 'replayed', true);
        END IF;
        RAISE EXCEPTION 'supplier_invoice_effect_conflict' USING ERRCODE='23505';
    END IF;

    -- ---------------------------------------------------------- the match, decided by the 117 plan under its order and key locks
    plan := api._plan_supplier_invoice_match(p_tenant, p_request);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);                      -- the plan hands the caller's context back
    ent := (plan->'match'->>'entity_id')::uuid; sup := (plan->'match'->>'supplier_id')::uuid; cur := plan->'match'->>'currency';
    net := (plan->'totals'->>'net')::numeric; tax := (plan->'totals'->>'tax')::numeric;
    IF (plan->'posting_facts'->>'fx_required')::boolean THEN
        RAISE EXCEPTION 'HELD: INVOICE_FX_HELD: an order in another currency than the entity''s base currency needs the rate source and the FX storage; re-entry the FX rate rule'
            USING ERRCODE='55000'; END IF;
    IF tax <> 0 THEN
        RAISE EXCEPTION 'HELD: INVOICE_TAX_HELD: a tax amount needs the input tax account and the tax rule version (B07); re-entry the tax posting rule'
            USING ERRCODE='55000'; END IF;
    IF (plan->'posting_facts'->>'identity_allocations')::int > 0 THEN
        RAISE EXCEPTION 'HELD: INVOICE_IDENTITY_ALLOCATION_HELD: an allocation already in the item''s base unit has no conversion row to store in T-329 conversion_version_ref (K-144 item 1); re-entry the ruling on that column'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = pay_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                   AND a.account_kind = 'LIABILITY') THEN
        RAISE EXCEPTION 'supplier_invoice_account_invalid' USING ERRCODE='23514', DETAIL='payable_account_id'; END IF;
    IF due < (plan->'match'->>'invoice_date')::date THEN RAISE EXCEPTION 'supplier_invoice_due_date_invalid' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- no fictitious payable: every allocation against its receipt's stock movement
    -- the movement the 116 engine wrote at (receipt occurrence, 'pur.receipt_line:<line_no>'); what it credited is read from its own
    -- journal (the account and the value), never from a figure of this request
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.line_no, x.receipt_line_id) INTO rows FROM (
        SELECT l.line_no, a.receipt_line_id, l.amount AS line_amount, l.base_qty AS line_base, a.base_qty AS a_base, a.business_id, a.site_id,
               mv.id AS mv_id,
               (mv.to_account_id IS NOT NULL AND mv.original_movement_id IS NULL AND sa.location_id = rl.location_id AND sa.item_id = l.item_id
                AND sa.title_entity_id IS NOT DISTINCT FROM ent) AS mv_fits,
               CASE WHEN rl.uom_id = i.base_uom_id THEN rl.qty_received
                    WHEN cr.id IS NOT NULL AND mod(rl.qty_received * cr.numerator * E12, cr.denominator) = 0
                    THEN div(rl.qty_received * cr.numerator * E12, cr.denominator) * U12 END AS r_base,
               CASE WHEN mv.uom_id = i.base_uom_id THEN mv.qty
                    WHEN cm.id IS NOT NULL AND mod(mv.qty * cm.numerator * E12, cm.denominator) = 0
                    THEN div(mv.qty * cm.numerator * E12, cm.denominator) * U12 END AS m_base,
               EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = mv.id) AS reversed,
               g.account_id AS grni, g.credit_base AS mv_value
          FROM jsonb_to_recordset(plan->'lines') AS l(line_no int, item_id uuid, amount numeric, base_qty numeric, allocations jsonb)
          CROSS JOIN LATERAL jsonb_to_recordset(l.allocations) AS a(receipt_line_id uuid, base_qty numeric, business_id uuid, site_id uuid)
          JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = l.item_id
          JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.id = a.receipt_line_id
          JOIN pur.receipt_evidence re ON re.tenant_id = p_tenant AND re.id = rl.parent_id
          LEFT JOIN inv.movement mv ON mv.tenant_id = p_tenant AND mv.occurrence_id = re.occurrence_id AND mv.movement_slot = 'pur.receipt_line:' || rl.line_no
          LEFT JOIN inv.stock_account sa ON sa.tenant_id = p_tenant AND sa.id = mv.to_account_id
          LEFT JOIN LATERAL (SELECT jx.account_id, jx.credit_base FROM fin.journal j
                               JOIN fin.journal_line jx ON jx.tenant_id = j.tenant_id AND jx.journal_id = j.id AND jx.credit_base > 0
                              WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = mv.occurrence_id AND j.effect_kind = 'FIN_JOURNAL'
                                AND j.effect_slot = 'inv.movement:' || mv.movement_slot ORDER BY jx.line_no LIMIT 1) g ON true
          LEFT JOIN LATERAL api._base_conversion_at(p_tenant, l.item_id, rl.uom_id, i.base_uom_id, re.actual_at, re.created_at) cr ON rl.uom_id <> i.base_uom_id
          LEFT JOIN LATERAL api._base_conversion_at(p_tenant, l.item_id, mv.uom_id, i.base_uom_id, re.actual_at, re.created_at) cm ON mv.uom_id <> i.base_uom_id
    ) x;
    -- the first allocation in document order that does not hold, and of its faults the first in the order of the header
    SELECT x.line_no, x.receipt_line_id, (x.mv_id IS NULL) AS missing,
           (NOT coalesce(x.mv_fits, false) OR x.grni IS NULL OR x.r_base IS NULL OR x.m_base IS NULL OR x.m_base <> x.r_base) AS misfit,
           x.reversed, (x.grni = pay_acct) AS same_account, (x.mv_value * x.line_base <> x.line_amount * x.r_base) AS variance
      INTO r
      FROM jsonb_to_recordset(rows) AS x(line_no int, receipt_line_id uuid, line_amount numeric, line_base numeric, a_base numeric, mv_id uuid,
                                         mv_fits boolean, r_base numeric, m_base numeric, reversed boolean, grni uuid, mv_value numeric)
     WHERE x.mv_id IS NULL OR NOT coalesce(x.mv_fits, false) OR x.grni IS NULL OR x.r_base IS NULL OR x.m_base IS NULL OR x.m_base <> x.r_base
        OR x.reversed OR x.grni = pay_acct OR x.mv_value * x.line_base <> x.line_amount * x.r_base
        OR mod(x.line_amount * x.a_base * E8, x.line_base) <> 0
     ORDER BY x.line_no, x.receipt_line_id LIMIT 1;
    IF FOUND THEN
        IF r.missing THEN RAISE EXCEPTION 'supplier_invoice_receipt_not_posted' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.misfit THEN RAISE EXCEPTION 'supplier_invoice_receipt_movement_mismatch' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.reversed THEN RAISE EXCEPTION 'supplier_invoice_receipt_reversed' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        IF r.same_account THEN RAISE EXCEPTION 'supplier_invoice_account_invalid' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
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
    at := clock_timestamp();
    PERFORM set_config('c10.w2_invoice_writer', '1', true);
    INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state)
      VALUES (mid,p_tenant,1,at,at,sup,ent,plan->'match'->>'invoice_number',(plan->'match'->>'invoice_date')::date,cur,'MATCHED');
    INSERT INTO pur.invoice_match_line (id,tenant_id,parent_id,line_no,po_line_id,qty,unit_price,tax_amount,receipt_line_ids)
      SELECT gen_random_uuid(),p_tenant,mid,l.line_no,l.po_line_id,l.qty,l.unit_price,l.tax_amount,l.receipt_line_ids
        FROM jsonb_to_recordset(plan->'lines') AS l(line_no int, po_line_id uuid, qty numeric, unit_price numeric, tax_amount numeric, receipt_line_ids jsonb);
    INSERT INTO pur.invoice_receipt_allocation (id,tenant_id,invoice_line_id,receipt_line_id,base_qty,base_uom_id,conversion_version_ref,occurrence_id)
      SELECT gen_random_uuid(),p_tenant,il.id,a.receipt_line_id,a.base_qty,a.base_uom_id,a.conversion_version_ref,p_occurrence
        FROM jsonb_to_recordset(plan->'lines') AS l(line_no int, allocations jsonb)
        JOIN pur.invoice_match_line il ON il.tenant_id = p_tenant AND il.parent_id = mid AND il.line_no = l.line_no
        CROSS JOIN LATERAL jsonb_to_recordset(l.allocations) AS a(receipt_line_id uuid, base_qty numeric, base_uom_id uuid, conversion_version_ref uuid);
    INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
      SELECT gen_random_uuid(),p_tenant,1,at,at,ent,sup,x.id,due,x.transaction_amount,cur,'OPEN'
        FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = jid AND x.credit_base > 0;
    PERFORM set_config('c10.w2_invoice_writer', coalesce(flag0, ''), true);
    SELECT jsonb_agg(jsonb_build_object('open_item_id', o.id, 'business_id', x.business_id, 'site_id', x.site_id,
                                        'amount', trim_scale(o.original_amount)::text) ORDER BY x.line_no) INTO items
      FROM fin.open_item o JOIN fin.journal_line x ON x.tenant_id = o.tenant_id AND x.id = o.journal_line_id
     WHERE o.tenant_id = p_tenant AND x.journal_id = jid;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('match_id', mid, 'journal_ids', jsonb_build_array(jid), 'open_item_ids', jsonb_path_query_array(items, '$[*].open_item_id'), 'open_items', items,
                              'totals', jsonb_build_object('net', trim_scale(net)::text, 'tax', '0', 'gross', trim_scale(net)::text),
                              'payload_hash', h, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 4. ownership: definer-only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='pur' AND p.proname = 'guard_w2_invoice_writer_insert') OR (n.nspname='api' AND p.proname = '_post_supplier_invoice_match') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        END IF;
    END LOOP;
END $$;
