-- 143 PROVISIONAL NUMBER (card W2 #178, lane L2, C10-PURCHASE), stacked on 142 (the invoice match core, #406) and 116 (the E2 stock
-- engine, #407). The final number is set on issue #113 by the Integrator.
-- The private posting writer of C-026 MatchSupplierInvoice: api._post_supplier_invoice_match. It opens no public command.
-- Sources: control's rulings K-144 (all points), K-149 and K-151 of 2026-12-24; Center BP_Command_Fields C-026 (effects "PUR invoice/receipt
-- allocation evidence; existing certified FIN AP recognition once; no actual settlement"; result_state "MATCHED or HELD"; 07E32R OD-05
-- "No fictitious payable"); H-20.3 (never relaxed); H-21.2(a) (business and site on every journal line); H-21.4 W2; H-21.5; the 116
-- engine as the pattern for a private writer (producer guard, definer only, marker-bound rows).
--
-- What this migration opens, and only that:
--   * pur.invoice_match, pur.invoice_match_line, pur.invoice_receipt_allocation (091, slice S7) and fin.open_item (087, slice S3) lose
--     their physical CHECK (false) holds. Their only producer is api._post_supplier_invoice_match, run as c10_definer with a
--     transaction-local writer flag; a direct INSERT without it is refused 55000 by a producer guard trigger (the D-30 shape of 116).
--     The guard is a trigger: a superuser who disables triggers is not refused by it, as in 116.
--   * One call writes, in ONE transaction: the match (T-327 MATCHED), its lines (T-328), its receipt allocations (T-329), ONE journal
--     through the private api._post_native_journal (113), and one payable open item per credited business and site. When any part is
--     refused nothing of the others survives.
--   * A MISMATCH IS STORED, NOT POSTED (K-144 (4)): when everything the invoice refers to is sound but its price or quantity differs, a
--     line is above the order or the total above its limit, the match and its lines are stored HELD with the reason the 142 plan
--     names. No allocation, no journal, no payable; it takes no quantity and does not hold its number, so the corrected bill can be
--     entered. Every other fault is refused and stores nothing.
--   * A NUMBER THAT RESEMBLES ANOTHER BILL'S (K-151): equal on the strict key is refused as a duplicate; equal only without spaces,
--     dashes, slashes and dots is stored HELD in the same way, and the reason names the bills it resembles. When a second person has
--     confirmed 'another bill', the caller posts it with exactly those bills in the basis (confirmed_other_bills). A bill that is not
--     named there still holds it, and naming a bill it does not resemble is refused. Who confirmed is the calling command's to check.
--   * The journal: for every allocation, debit the account the receipt's own stock movement credited (goods received not invoiced) with
--     the invoiced share of that movement's value; credit the payable account, per business and site, with the same amounts. So every
--     business and every site balances on its own, and an invoice that spans two sites has two open items (one per journal line).
--   * No fictitious payable (OD-05), in both directions of time:
--       - every receipt line an invoice names must have its stock movement, written by the 116 engine at (the receipt's occurrence, slot
--         'pur.receipt_line:<line_no>', K-149 (6)): a RECEIPT into the receipt line's location, of the invoiced item, of the order's
--         entity, for exactly the received quantity, not reversed, credited to a liability account; and the receipt line has no
--         supplier return (K-144 (2)). The invoiced value per base unit must equal the movement's; a difference is HELD (K-140);
--       - a stock movement an invoice was matched against can no longer be reversed: guard_w2_invoiced_receipt on inv.movement refuses it
--         55000. Both sides take one lock per receipt ('pur.receipt_post:<tenant>:<receipt occurrence>'), so whichever comes first is
--         seen by the other. The key is this file's own and does not depend on how the stock engine keys its valuation pools;
--       - the invoice is never dated before the receipt movement it clears.
--   * Idempotent replay: one invoice per occurrence. The same request on the same occurrence with the same basis (payable account, due
--     date, instant, policy version) returns the stored result, MATCHED or HELD, and writes nothing; anything else there is 23505. The
--     journal's effect slot is 'pur.invoice_match:<normalized payload hash>'.
--   * Synthetic never promoted: rows are written only under the live synthetic marker and are visible to the definer only while one
--     exists (the row policies below); the journal carries the marker itself (113).
-- Columns and keys (all on empty tables), each from a ruling or the replay above:
--   * T-329: conversion_version_ref may be NULL, exactly when the allocation is in the item's base unit (K-144 (1)). The table did not
--     keep the allocation's unit, so uom_id is added and the CHECK compares it. N-195 adds the K-122 foreign key for the other rows.
--   * T-327: occurrence_id, basis_digest (the replay), hold_reason (HELD rows only). Its Master key (supplier, entity, number as
--     written) becomes the ruled key: one MATCHED invoice per supplier and strict number key (K-151).
-- Fail closed where a rule does not exist yet (55000 HELD, each with its re-entry): tax, another currency, a value that differs from
-- what the receipt credited (K-140), an allocation's share that is not exact at 8 places (K-141), more than 10000 allocations (K-144 (7)).
-- For the caller: a caller that posts more than one invoice in one transaction orders them by order id, or expects 40P01 with
-- everything rolled back. The payable account and the due date come from the caller until fin.account_role_assignment (K-149 (1)) and
-- payment terms exist. The posting instant is the caller's; the 113 engine picks the period and refuses a closed one.
-- Still HELD here, on purpose:
--   * api.match_supplier_invoice stays the 091 stub; MatchSupplierInvoice stays K-1 HELD at '073' with no K-5 row. Authorization, the
--     command receipt, the audit row and the review of a HELD invoice by a second person belong to the command that calls this writer.
--   * A reversal of a posted match: T-327 has no reversal link; the credit note C-298 has no route. The journal is never reversed alone.
--   * ops.committed_effect_slot FIN_JOURNAL / FIN_OPEN_ITEM and the FE-070 effect binding (095 guard unchanged, as in 116).
--   * Orders and receipts: their producers are HELD (C-024, C-025; K-149), so in the shipped database no invoice can be posted yet.
-- Cost, measured on PostgreSQL 17.12, one receipt, with and without statistics: about 0.5 s at 100 allocations, 3.3 s at 1000, 44 to 50 s
-- at the 10000 limit; the order lock is held that long. Nearly all of it is the 113 row policy that reads the marker once per journal
-- row (K-143 (b), lane L1); the plan itself takes 0.04, 0.2 and 2 s.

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

-- the ruled storage (K-144 (1), (4), (5)); every table is empty
ALTER TABLE pur.invoice_receipt_allocation
    ADD COLUMN uom_id uuid NOT NULL,
    ALTER COLUMN conversion_version_ref DROP NOT NULL,
    ADD CONSTRAINT invoice_receipt_allocation_uom_id_fkey FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT invoice_receipt_allocation_identity CHECK ((conversion_version_ref IS NULL) = (uom_id = base_uom_id));
CREATE INDEX invoice_receipt_allocation_uom_id_idx ON pur.invoice_receipt_allocation(tenant_id, uom_id);
ALTER TABLE pur.invoice_match
    ADD COLUMN occurrence_id uuid NOT NULL,
    ADD COLUMN basis_digest char(64) NOT NULL CONSTRAINT invoice_match_basis_digest_check CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    ADD COLUMN hold_reason text CONSTRAINT invoice_match_hold_reason_check CHECK (char_length(hold_reason) BETWEEN 1 AND 400),
    ADD CONSTRAINT invoice_match_state_known CHECK (state IN ('MATCHED','HELD')),
    ADD CONSTRAINT invoice_match_held_has_reason CHECK ((state = 'HELD') = (hold_reason IS NOT NULL)),
    ADD CONSTRAINT invoice_match_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT invoice_match_one_per_occurrence UNIQUE (tenant_id, occurrence_id),
    DROP CONSTRAINT invoice_match_key1;
CREATE INDEX invoice_match_supplier_id_idx ON pur.invoice_match(tenant_id, supplier_id);
CREATE UNIQUE INDEX invoice_match_number_once ON pur.invoice_match(tenant_id, supplier_id, api._invoice_number_key(invoice_number)) WHERE state = 'MATCHED';
CREATE INDEX invoice_match_number_similar ON pur.invoice_match(tenant_id, supplier_id, api._invoice_number_loose_key(invoice_number)) WHERE state = 'MATCHED';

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
-- on fin.open_item the name sorts before 087's check_b04_open_item, so a non-writer is told so first (the a_* naming of 113)
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON fin.open_item FOR EACH ROW EXECUTE FUNCTION pur.guard_w2_invoice_writer_insert('S3');

-- a receipt's stock movement that an invoice was matched against is not reversed: the goods side would go and the payable would stay.
-- Runs inside the stock engine's own insert (as c10_definer, tenant context set). VOLATILE: the read after the lock sees what the
-- other side committed.
CREATE FUNCTION pur.guard_w2_invoiced_receipt() RETURNS trigger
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
    RETURN NEW;
END $$;
CREATE TRIGGER guard_w2_invoiced_receipt BEFORE INSERT ON inv.movement FOR EACH ROW EXECUTE FUNCTION pur.guard_w2_invoiced_receipt();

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
-- p_request: the C-026 request (142 api._supplier_invoice_request). p_basis: {payable_account_id, due_date 'YYYY-MM-DD'
--   [, confirmed_other_bills: 1 to 100 match ids]}.
-- Result: the Master result_schema {match_id, journal_ids, open_item_ids} and {state, hold_reason, open_items [{open_item_id,
--   business_id, site_id, amount}], totals {net, tax, gross}, payload_hash, replayed}. HELD: no journal, no open item.
-- Refusals, in this order:
--   55000 HELD: INVOICE_SIZE_HELD (more than 10000 allocations, before anything is normalized)
--   23514 supplier_invoice_post_invalid (arguments, basis shape), 23514 supplier_invoice_request_invalid (142, the wire contract)
--   C1E03 (not READ COMMITTED), 55000 HELD: INVOICE_POST_NOT_ADMITTED (no live marker), 55000 HELD: tenant unknown or not ACTIVE
--   under the occurrence lock: the stored result, or 23505 supplier_invoice_effect_conflict (another payload or basis there)
--   every refusal of the 142 plan; its four mismatches store the invoice HELD instead
--   23514 supplier_invoice_confirmation_mismatch (a confirmed bill this one does not resemble); a resembled bill not confirmed: stored HELD
--   55000 HELD: INVOICE_FX_HELD, INVOICE_TAX_HELD
--   23514 supplier_invoice_account_invalid (the payable account), 23514 supplier_invoice_due_date_invalid
--   per allocation, the first in document order: 23514 supplier_invoice_receipt_not_posted, 23514 supplier_invoice_receipt_movement_mismatch,
--     23514 supplier_invoice_receipt_reversed, 23514 supplier_invoice_receipt_returned, 23514 supplier_invoice_posted_before_receipt,
--     23514 supplier_invoice_account_invalid (the receipt credited the payable account, or no liability),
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
               EXISTS (SELECT FROM pur.supplier_return_line sr WHERE sr.tenant_id = p_tenant AND sr.receipt_line_id = k.receipt_line_id) AS returned,
               (mv.occurred_at > p_posted_at) AS early, g.account_id AS grni, g.credit_base AS mv_value,
               (g.account_id = pay_acct OR g.account_kind <> 'LIABILITY') AS bad_account
          FROM k JOIN jr ON jr.occurrence_id = k.occurrence_id AND jr.jslot = k.jslot
          LEFT JOIN inv.movement mv ON mv.tenant_id = p_tenant AND mv.occurrence_id = k.occurrence_id AND mv.movement_slot = k.mslot
          LEFT JOIN inv.stock_account sa ON sa.tenant_id = p_tenant AND sa.id = mv.to_account_id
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

-- ---------------------------------------------------------------- 4. ownership: definer-only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='pur' AND p.proname IN ('guard_w2_invoice_writer_insert','guard_w2_invoiced_receipt')) OR (n.nspname='api' AND p.proname = '_post_supplier_invoice_match') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        END IF;
    END LOOP;
END $$;
