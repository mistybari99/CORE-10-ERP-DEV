-- 117 PROVISIONAL NUMBER (card W2 #178, lane L2), on top of 116 (the E2 stock engine, #407). The final number is set on issue #113 by
-- the Integrator in the order the pull requests pass review (note 8025797391); the file is renamed then. No reservation.
-- The non-posting core of C-026 MatchSupplierInvoice: the Master wire contract and the three-way matching arithmetic, as PRIVATE
-- functions. It opens nothing.
-- Sources: Center BP_Command_Fields C-026 (request_schema, guard, pre_state, idempotency, 07E32R OD-05), BP_Tables T-327 / T-328 / T-329,
-- governance/B04.json B04-EG-03 ("exact match by default (tolerance is a setting with no default value)", "mismatch refused, nothing
-- posted"), H-20.3 (exact conversion), H-21.2(a) (business and site on every effect), H-21.4 W2, H-21.5, MC07 M-556 revision 3 addendum
-- ("Preserve 091 and all HELD boundaries ... If posting is gated, implement permitted non-posting validation and deterministic
-- refusal/rollback tests within the card ... No shadow ledger").
--
-- What this migration adds, and only that:
--   * api._supplier_invoice_request(jsonb): the C-026 request_schema (additionalProperties false at every level, the Master decimal
--     patterns as JSON strings, bounds, unique receipt ids), with these disclosed tightenings: a zero quantity is refused (it matches
--     nothing); one receipt line at most once inside one invoice line (the T-329 key); a value outside the T-328 storage range is
--     refused; year 0000 is refused (a date cannot hold it); an invoice number of separators only, or longer than 1000 bytes,
--     is refused (it has no duplicate key, or no index can hold it). It is normalized to one canonical form (lower-case uuids, trim_scale
--     decimals, receipt ids and each line's allocations sorted bytewise), so one semantic payload has one hash (the Master idempotency
--     rule: "normalized payload hash"). Pure: it reads no table.
--   * the two keys of an invoice number (K-151, which amends K-144 (5)); the number itself is kept exactly as written:
--     api._invoice_number_key(text), strict: compatibility form, trimmed, inner spaces to one, ASCII letters in lower case. Equal = the
--     same bill. api._invoice_number_loose_key(text): the strict key without spaces, dashes, slashes and dots. Equal only here = perhaps
--     the same bill ('INV-1-21', 'INV-12-1'): the plan names such bills and a second person decides.
--   * api._base_conversion_at(...): where this core picks a conversion row into an item's base unit: the item's own row before the
--     generic row, the newest in force at the given instant, and only a row that already existed at a second instant.
--   * api._plan_supplier_invoice_match(tenant, request): under a transaction lock on the purchase order and on the duplicate invoice key
--     it reads the order, its receipts and their lines and decides the whole match, or refuses it:
--       - one bill of a supplier is matched once: the strict key, per supplier, over all its orders and legal entities (K-151); bills equal
--         only on the loose key are listed in posting_facts.similar_bills, for the writer to hold;
--         only a MATCHED row counts (a HELD one has no effect, K-144 (4));
--       - the order is the supplier's, RECEIVED or PART_RECEIVED (the Master pre_state), in the invoice currency;
--       - every receipt is a RECORDED receipt of that order and is used; every allocation names a line of a listed receipt that received
--         the invoiced order line, in the condition ACCEPTED (K-144 (3), K-149 (4): the only condition that enters stock);
--       - exact price: the invoiced unit price equals the order line's (B04-EG-03; no tolerance setting exists, so none is applied);
--       - exact quantity in the item's base unit ("certified base units", E8): each quantity is converted through mdm.conversion with
--         rows in force when the goods were received AND stamped at or before the instant the receipt was recorded, so a row stamped
--         later is never read and cannot change what a receipt line received. The stamp (created_at) is the publisher's clock at
--         insert, not its commit: a publish still uncommitted while the receipt is first matched, or a clock set back, can still
--         change it; that is closed for good only when the receipt writer stores the base quantity it received (C-025), and that
--         writer must stamp created_at with clock_timestamp(). A result with more than 12 places is refused and never rounded; a
--         line's allocations add up to its invoiced quantity exactly;
--       - excessive match: what earlier matches already took from a receipt line plus this invoice never exceeds what that line received;
--       - K-144 (3): what is billed on an order line, earlier matches included, never exceeds what was ordered; the bills of an order
--         together (net plus tax) never exceed its approved limit (the ruling says the invoice total; the sum of the order's bills is the
--         stricter reading, taken so that two bills cannot pass one limit);
--       - business and site of every allocation come from the receipt line's location, and that business belongs to the order's legal
--         entity when the goods were received.
--     It returns the plan as JSON (header, lines with base quantities and amounts, allocations with their conversion row, business and
--     site, totals, the payload hash, and the posting facts). It writes nothing.
--   * Fail closed where the approved sources are silent (55000 HELD, each with its re-entry): an order line without an item (no certified
--     base unit), an amount that is not exact at 8 places (rounding, K-141 undecided), a conversion that changed between two receipts of
--     one invoice line, and an invoice of more than 10000 receipt allocations (the Master admits 1000 x 1000; this plan is not built
--     for that size).
-- The lock: C-026 says "lock receipt and original purchase line". c10_definer holds SELECT only on the 091 storage, so no row lock can
-- be taken; this core serializes on the advisory key 'pur.invoice_match:po:<tenant>:<po_id>' (then 'pur.invoice_match:key:...'). Every
-- later writer of pur.purchase_order, pur.purchase_line, pur.receipt_evidence or pur.receipt_line of an order must take the same order
-- key first, or control replaces it with row locks when a writer slice receives the grant.
-- Two rules for the caller. (a) Store a plan before the next one is made: two plans made before either is stored do not see each other
-- (plan, plan, store, store in one transaction would match the same goods twice; plan, store, plan is refused). (b) An allocation carries
-- no amount: a writer that needs one per place derives it and must hold a share that is not exact at 8 places (K-141).
-- Mismatches come last. A wrong reference, state, condition or quantity above what was received is refused outright. A difference in
-- price or quantity, a line above the order and a total above its limit are mismatches: the plan names the first one and refuses, and
-- the writer stores the invoice HELD with that reason (K-144 (4)). No tolerance exists; it would be a setting that ships empty.
-- Left to the writer (K-144): tax stays HELD until a tax card exists; a receipt line whose stock movement was reversed, or that has a
-- supplier return, takes no invoice (2). Only the conversion "unit into base unit" is read (6). At most 10000 allocations (7).
-- Not opened here, on purpose:
--   * api.match_supplier_invoice stays the 091 HELD stub, byte for byte; MatchSupplierInvoice stays K-1 HELD at '073' with no K-5 row.
--   * No table is created or altered; the 25 held pur.* tables keep their CHECK (false); no INSERT grant and no write policy is added.
--   * Nothing is posted: no journal, open item, effect slot, receipt or audit row. The engines are not called.
--   * No public route: the four functions are EXECUTE for c10_definer only, like the 113 engine. No K-1 / K-5 row.

DO $$ BEGIN
    IF to_regclass('pur.invoice_match') IS NULL OR to_regclass('pur.invoice_receipt_allocation') IS NULL OR to_regclass('pur.receipt_line') IS NULL
       OR to_regclass('mdm.conversion') IS NULL OR to_regclass('org.location') IS NULL OR to_regclass('org.business_entity') IS NULL
       OR to_regclass('fin.fiscal_period') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL OR to_regprocedure('api._payload_hash(jsonb)') IS NULL THEN
        RAISE EXCEPTION 'the invoice match core requires 001-115 (091 PUR storage, 062 conversions, 050 locations, 084 periods)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._supplier_invoice_request(jsonb)') IS NOT NULL OR to_regprocedure('api._plan_supplier_invoice_match(uuid,jsonb)') IS NOT NULL
       OR to_regprocedure('api._base_conversion_at(uuid,uuid,uuid,uuid,timestamptz,timestamptz)') IS NOT NULL
       OR to_regprocedure('api._invoice_number_key(text)') IS NOT NULL OR to_regprocedure('api._invoice_number_loose_key(text)') IS NOT NULL THEN
        RAISE EXCEPTION 'the invoice match core expects no earlier definition of its functions' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the C-026 wire contract, normalized
-- NFKC first (full-width letters, no-break spaces and the non-breaking hyphen take their plain form), zero-width spaces out, every run of
-- spaces to one, trimmed, then ASCII lower case ("C": the same on every server; a letter outside ASCII keeps its case). Both keys are
-- IMMUTABLE: they carry indexes in 118.
CREATE FUNCTION api._invoice_number_key(p_number text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT lower(btrim(regexp_replace(regexp_replace(normalize(p_number, NFKC), '[\u200B\uFEFF]', '', 'g'),
                 '[\u0009-\u000D\u0020\u0085\u1680\u2028\u2029]+', ' ', 'g'), ' ') COLLATE "C")
$$;
CREATE FUNCTION api._invoice_number_loose_key(p_number text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT regexp_replace(api._invoice_number_key(p_number), '[ ./\\\u2010-\u2015\u2212\u002D]', '', 'g')
$$;

-- Every fault is 23514 supplier_invoice_request_invalid; DETAIL names the first offending path (lines and allocations are numbered from 1,
-- as they were sent; a repeated receipt line counts at its second entry).
CREATE FUNCTION api._supplier_invoice_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; l jsonb; a jsonb; n int := 0; m int; ids text[]; rids text[] := '{}'; lines jsonb[] := '{}'; allocs jsonb[];
        d date; qty numeric; price numeric; tax numeric; aq numeric; bad text; dup int;
        uu  CONSTANT text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        d12 CONSTANT text := '^(0|[1-9][0-9]*)(\.[0-9]{1,12})?$';
        d8  CONSTANT text := '^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$';
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('po_id','supplier_id','invoice_number','invoice_date','invoice_lines','currency','receipt_ids')) THEN bad := 'unknown field';
    ELSIF jsonb_typeof(q->'po_id') IS DISTINCT FROM 'string' OR (q->>'po_id') COLLATE "C" !~ uu THEN bad := 'po_id';
    ELSIF jsonb_typeof(q->'supplier_id') IS DISTINCT FROM 'string' OR (q->>'supplier_id') COLLATE "C" !~ uu THEN bad := 'supplier_id';
    ELSIF jsonb_typeof(q->'invoice_number') IS DISTINCT FROM 'string' OR char_length(q->>'invoice_number') NOT BETWEEN 1 AND 4000 THEN bad := 'invoice_number';
    ELSIF octet_length(q->>'invoice_number') > 1000 THEN bad := 'invoice_number: too long';
    ELSIF api._invoice_number_loose_key(q->>'invoice_number') = '' THEN bad := 'invoice_number: blank';
    ELSIF jsonb_typeof(q->'invoice_date') IS DISTINCT FROM 'string' OR (q->>'invoice_date') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN bad := 'invoice_date';
    ELSIF jsonb_typeof(q->'currency') IS DISTINCT FROM 'string' OR (q->>'currency') COLLATE "C" !~ '^[A-Z]{3}$' THEN bad := 'currency';
    ELSIF jsonb_typeof(q->'receipt_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'receipt_ids') > 1000 THEN bad := 'receipt_ids';
    ELSIF jsonb_typeof(q->'invoice_lines') IS DISTINCT FROM 'array' OR jsonb_array_length(q->'invoice_lines') NOT BETWEEN 1 AND 1000 THEN bad := 'invoice_lines';
    END IF;
    IF bad IS NULL THEN
        BEGIN d := make_date(substr(q->>'invoice_date',1,4)::int, substr(q->>'invoice_date',6,2)::int, substr(q->>'invoice_date',9,2)::int);
        EXCEPTION WHEN OTHERS THEN bad := 'invoice_date'; END;
    END IF;
    IF bad IS NULL THEN
        FOR a IN SELECT e FROM jsonb_array_elements(q->'receipt_ids') e LOOP
            IF jsonb_typeof(a) <> 'string' OR (a#>>'{}') COLLATE "C" !~ uu THEN bad := 'receipt_ids'; EXIT; END IF;
            rids := rids || lower(a#>>'{}');
        END LOOP;
        IF bad IS NULL AND (SELECT count(DISTINCT x) FROM unnest(rids) x) <> cardinality(rids) THEN bad := 'receipt_ids: duplicate'; END IF;
    END IF;
    IF bad IS NULL THEN
        FOR l IN SELECT e FROM jsonb_array_elements(q->'invoice_lines') e LOOP
            n := n + 1;
            IF jsonb_typeof(l) <> 'object'
               OR EXISTS (SELECT FROM jsonb_object_keys(l) k WHERE k NOT IN ('po_line_id','qty','unit_price','tax_amount','receipt_allocations')) THEN
                bad := format('invoice_lines[%s]', n); EXIT;
            ELSIF jsonb_typeof(l->'po_line_id') IS DISTINCT FROM 'string' OR (l->>'po_line_id') COLLATE "C" !~ uu THEN bad := format('invoice_lines[%s].po_line_id', n); EXIT;
            ELSIF jsonb_typeof(l->'qty') IS DISTINCT FROM 'string' OR char_length(l->>'qty') > 40 OR (l->>'qty') COLLATE "C" !~ d12 THEN bad := format('invoice_lines[%s].qty', n); EXIT;
            ELSIF jsonb_typeof(l->'unit_price') IS DISTINCT FROM 'string' OR char_length(l->>'unit_price') > 36 OR (l->>'unit_price') COLLATE "C" !~ d8 THEN bad := format('invoice_lines[%s].unit_price', n); EXIT;
            ELSIF jsonb_typeof(l->'tax_amount') IS DISTINCT FROM 'string' OR char_length(l->>'tax_amount') > 36 OR (l->>'tax_amount') COLLATE "C" !~ d8 THEN bad := format('invoice_lines[%s].tax_amount', n); EXIT;
            ELSIF jsonb_typeof(l->'receipt_allocations') IS DISTINCT FROM 'array' OR jsonb_array_length(l->'receipt_allocations') NOT BETWEEN 1 AND 1000 THEN
                bad := format('invoice_lines[%s].receipt_allocations', n); EXIT;
            END IF;
            qty := (l->>'qty')::numeric; price := (l->>'unit_price')::numeric; tax := (l->>'tax_amount')::numeric;
            -- the storage of T-328: qty numeric(38,12), unit_price and tax_amount numeric(28,8); a zero line matches nothing
            IF qty <= 0 OR qty >= 100000000000000000000000000 THEN bad := format('invoice_lines[%s].qty: out of range', n); EXIT; END IF;
            IF price >= 100000000000000000000 THEN bad := format('invoice_lines[%s].unit_price: out of range', n); EXIT; END IF;
            IF tax >= 100000000000000000000 THEN bad := format('invoice_lines[%s].tax_amount: out of range', n); EXIT; END IF;
            m := 0; ids := '{}'; allocs := '{}';
            FOR a IN SELECT e FROM jsonb_array_elements(l->'receipt_allocations') e LOOP
                m := m + 1;
                IF jsonb_typeof(a) <> 'object' OR EXISTS (SELECT FROM jsonb_object_keys(a) k WHERE k NOT IN ('receipt_line_id','quantity','uom_id')) THEN
                    bad := format('invoice_lines[%s].receipt_allocations[%s]', n, m); EXIT;
                ELSIF jsonb_typeof(a->'receipt_line_id') IS DISTINCT FROM 'string' OR (a->>'receipt_line_id') COLLATE "C" !~ uu THEN
                    bad := format('invoice_lines[%s].receipt_allocations[%s].receipt_line_id', n, m); EXIT;
                ELSIF jsonb_typeof(a->'uom_id') IS DISTINCT FROM 'string' OR (a->>'uom_id') COLLATE "C" !~ uu THEN
                    bad := format('invoice_lines[%s].receipt_allocations[%s].uom_id', n, m); EXIT;
                ELSIF jsonb_typeof(a->'quantity') IS DISTINCT FROM 'string' OR char_length(a->>'quantity') > 40 OR (a->>'quantity') COLLATE "C" !~ d12 THEN
                    bad := format('invoice_lines[%s].receipt_allocations[%s].quantity', n, m); EXIT;
                END IF;
                aq := (a->>'quantity')::numeric;
                IF aq <= 0 OR aq >= 100000000000000000000000000 THEN bad := format('invoice_lines[%s].receipt_allocations[%s].quantity: out of range', n, m); EXIT; END IF;
                ids := ids || lower(a->>'receipt_line_id');
                allocs := allocs || jsonb_build_object('receipt_line_id', lower(a->>'receipt_line_id'), 'quantity', trim_scale(aq)::text, 'uom_id', lower(a->>'uom_id'));
            END LOOP;
            -- one receipt line at most once in a line (the T-329 key): the first repeated entry, as it was sent. It comes before a
            -- fault of a later entry of the same line (ids holds the entries before that fault).
            SELECT min(t.o) INTO dup FROM (SELECT u.o, row_number() OVER (PARTITION BY u.id ORDER BY u.o) AS rn FROM unnest(ids) WITH ORDINALITY AS u(id, o)) t WHERE t.rn > 1;
            IF dup IS NOT NULL THEN bad := format('invoice_lines[%s].receipt_allocations[%s].receipt_line_id: duplicate', n, dup); END IF;
            EXIT WHEN bad IS NOT NULL;
            lines := lines || jsonb_build_object('line_no', n, 'po_line_id', lower(l->>'po_line_id'), 'qty', trim_scale(qty)::text,
                     'unit_price', trim_scale(price)::text, 'tax_amount', trim_scale(tax)::text,
                     'receipt_allocations', (SELECT jsonb_agg(e ORDER BY (e->>'receipt_line_id') COLLATE "C") FROM unnest(allocs) e));
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'supplier_invoice_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('po_id', lower(q->>'po_id'), 'supplier_id', lower(q->>'supplier_id'), 'invoice_number', q->>'invoice_number',
           'invoice_date', q->>'invoice_date', 'currency', q->>'currency',
           'receipt_ids', (SELECT coalesce(jsonb_agg(x ORDER BY x COLLATE "C"), '[]'::jsonb) FROM unnest(rids) x), 'invoice_lines', to_jsonb(lines));
END $$;

-- ---------------------------------------------------------------- 2. the conversion row into an item's base unit
-- The item's own row before the generic row, the newest in force at p_in_force_at (H-20.3, the E2 draft's order), and only a row
-- published by p_known_at. Only the direction "from the unit into the base unit" is read. Runs as its caller (the plan, as c10_definer).
-- ROWS 1 is the truth (LIMIT 1) and matters: with the default estimate of 1000 rows per call the plan's query is costed so high that
-- JIT compilation starts, about 600 ms for a match of one line.
CREATE FUNCTION api._base_conversion_at(p_tenant uuid, p_item uuid, p_from uuid, p_base uuid, p_in_force_at timestamptz, p_known_at timestamptz)
RETURNS TABLE (id uuid, numerator numeric, denominator numeric)
LANGUAGE sql STABLE SECURITY INVOKER ROWS 1 SET search_path=pg_catalog, pg_temp AS $$
    SELECT c.id, c.numerator, c.denominator FROM mdm.conversion c
     WHERE c.tenant_id = p_tenant AND c.from_uom_id = p_from AND c.to_uom_id = p_base AND (c.item_id = p_item OR c.item_id IS NULL)
       AND c.effective_from <= p_in_force_at AND c.created_at <= p_known_at
     ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1
$$;

-- ---------------------------------------------------------------- 3. the match plan (reads only)
-- Refusals, in this order of kind. Inside a kind the first offender wins: invoice lines in the order sent; receipt ids and a line's
-- allocations in their canonical (sorted) order.
--   55000 HELD: INVOICE_SIZE_HELD                                  more than 10000 receipt allocations (checked before anything else)
--   23514 supplier_invoice_request_invalid                         the wire contract (above), or no tenant
--   C1E03 (pol.require_read_committed)                             not READ COMMITTED
--   55000 HELD: INVOICE_MATCH_NOT_ADMITTED                         no live synthetic marker
--   55000 HELD: tenant unknown or not ACTIVE
--   23503 supplier_invoice_po_unknown                              no such order in the tenant
--   23514 supplier_invoice_supplier_mismatch, then _po_state, then _currency_mismatch
--   23505 supplier_invoice_duplicate                               a MATCHED invoice of this supplier has this number (strict key)
--   23503 supplier_invoice_receipt_unknown, then 23514 supplier_invoice_receipt_state
--   23503 supplier_invoice_po_line_unknown, then 55000 HELD: INVOICE_BASE_UNIT_HELD
--   23503 supplier_invoice_receipt_line_unknown, then 23514 supplier_invoice_receipt_line_mismatch, then 23514 supplier_invoice_receipt_not_allocated
--   23514 supplier_invoice_receipt_condition, then 23514 supplier_invoice_scope_mismatch
--   23514 supplier_invoice_conversion_missing, then _conversion_inexact, then 55000 HELD: INVOICE_CONVERSION_REVISION_HELD
--   23514 supplier_invoice_allocation_basis_conflict, then 23514 supplier_invoice_over_allocated
--   23514 supplier_invoice_amount_out_of_range (a line, then net plus tax)
--   the mismatches of K-144 (4), which the writer stores HELD: 23514 supplier_invoice_price_mismatch, supplier_invoice_allocation_mismatch
--     (the quantities do not add up), supplier_invoice_over_ordered, supplier_invoice_over_limit
--   55000 HELD: INVOICE_ROUNDING_HELD
CREATE FUNCTION api._plan_supplier_invoice_match(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE similar_bills jsonb;
        ctx0 text := current_setting('c10.aud_tenant', true);
        q jsonb; po record; ent record; r record; rows jsonb; out_lines jsonb; fp record; pid uuid; pstate text;
        net numeric; tax numeric; idn int; billed numeric;
        E12 CONSTANT numeric := 1000000000000; U12 CONSTANT numeric := 0.000000000001;   -- times U12 is exact; a division by E12 would round
        QMAX CONSTANT numeric := 100000000000000000000000000;                            -- numeric(38,12): T-328 qty, T-329 base_qty
        AMAX CONSTANT numeric := 100000000000000000000000000;                            -- fin.journal_line.transaction_amount numeric(38,12) and the 113 engine: below 10^26
        NAN CONSTANT numeric := 'NaN';
BEGIN
    IF jsonb_typeof(p_request) = 'object' AND jsonb_typeof(p_request->'invoice_lines') = 'array'
       AND (SELECT coalesce(sum(CASE WHEN jsonb_typeof(e->'receipt_allocations') = 'array' THEN jsonb_array_length(e->'receipt_allocations') ELSE 0 END), 0)
              FROM jsonb_array_elements(p_request->'invoice_lines') e WHERE jsonb_typeof(e) = 'object') > 10000 THEN
        RAISE EXCEPTION 'HELD: INVOICE_SIZE_HELD: an invoice of more than 10000 receipt allocations is not planned by this core (the C-026 request_schema admits 1000 lines of 1000 allocations); re-entry a control ruling on the size the command must support and a plan built for it'
            USING ERRCODE='55000'; END IF;
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'supplier_invoice_request_invalid' USING ERRCODE='23514', DETAIL='tenant'; END IF;
    q := api._supplier_invoice_request(p_request);
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: INVOICE_MATCH_NOT_ADMITTED: supplier invoices are matched only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);

    -- lock the order (its receipts and lines are matched under it), then read it
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:po:'||p_tenant::text||':'||(q->>'po_id'), 0));
    SELECT o.id, o.supplier_id, o.entity_id, o.currency, o.state, o.approved_limit INTO po FROM pur.purchase_order o
     WHERE o.tenant_id = p_tenant AND o.id = (q->>'po_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_invoice_po_unknown' USING ERRCODE='23503'; END IF;
    IF po.supplier_id <> (q->>'supplier_id')::uuid THEN RAISE EXCEPTION 'supplier_invoice_supplier_mismatch' USING ERRCODE='23514'; END IF;
    IF po.state NOT IN ('RECEIVED','PART_RECEIVED') THEN RAISE EXCEPTION 'supplier_invoice_po_state' USING ERRCODE='23514'; END IF;
    IF po.currency <> (q->>'currency') THEN RAISE EXCEPTION 'supplier_invoice_currency_mismatch' USING ERRCODE='23514'; END IF;
    SELECT e.base_currency INTO ent FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = po.entity_id;

    -- one bill of a supplier once (K-151), under its own lock so that two orders cannot carry one invoice; the lock is on the loose key,
    -- which covers the strict one, so two similar bills cannot pass each other unseen either
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:key:'||p_tenant::text||':'||po.supplier_id::text||':'
                                                   ||api._invoice_number_loose_key(q->>'invoice_number'), 0));
    IF EXISTS (SELECT FROM pur.invoice_match im WHERE im.tenant_id = p_tenant AND im.supplier_id = po.supplier_id AND im.state = 'MATCHED'
                 AND api._invoice_number_key(im.invoice_number) = api._invoice_number_key(q->>'invoice_number')) THEN
        RAISE EXCEPTION 'supplier_invoice_duplicate' USING ERRCODE='23505'; END IF;
    SELECT coalesce(jsonb_agg(im.id ORDER BY im.id), '[]'::jsonb) INTO similar_bills FROM pur.invoice_match im
     WHERE im.tenant_id = p_tenant AND im.supplier_id = po.supplier_id AND im.state = 'MATCHED'
       AND api._invoice_number_loose_key(im.invoice_number) = api._invoice_number_loose_key(q->>'invoice_number');

    -- the receipts: RECORDED receipts of this order
    SELECT x.id, re.state INTO r FROM jsonb_array_elements_text(q->'receipt_ids') WITH ORDINALITY AS x(id, ord)
      LEFT JOIN pur.receipt_evidence re ON re.tenant_id = p_tenant AND re.id = x.id::uuid AND re.po_id = po.id
     WHERE re.id IS NULL OR re.state <> 'RECORDED' ORDER BY (re.id IS NOT NULL), x.ord LIMIT 1;
    IF FOUND THEN
        IF r.state IS NULL THEN RAISE EXCEPTION 'supplier_invoice_receipt_unknown' USING ERRCODE='23503', DETAIL=r.id; END IF;
        RAISE EXCEPTION 'supplier_invoice_receipt_state' USING ERRCODE='23514', DETAIL=r.id;
    END IF;

    -- the order lines of the invoice lines
    SELECT l.line_no, (pl.id IS NULL) AS unknown INTO r
      FROM jsonb_to_recordset(q->'invoice_lines') AS l(line_no int, po_line_id uuid)
      LEFT JOIN pur.purchase_line pl ON pl.tenant_id = p_tenant AND pl.id = l.po_line_id AND pl.po_id = po.id
     WHERE pl.id IS NULL OR pl.item_id IS NULL ORDER BY (pl.id IS NOT NULL), l.line_no LIMIT 1;
    IF FOUND THEN
        IF r.unknown THEN RAISE EXCEPTION 'supplier_invoice_po_line_unknown' USING ERRCODE='23503', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;
        RAISE EXCEPTION 'HELD: INVOICE_BASE_UNIT_HELD: an order line without an item has no certified base unit to normalize its receipt allocations in (C-026 E8); re-entry a Master rule for the base unit of a non-item purchase line'
            USING ERRCODE='55000', DETAIL=format('invoice_lines[%s]', r.line_no);
    END IF;

    -- every allocation, with its receipt line, receipt, place and the three conversions into the item's base unit (the allocation's
    -- unit, the receipt line's unit, the order line's unit): identity when the unit is the base unit, otherwise api._base_conversion_at
    -- with the receipt's actual_at (in force) and the receipt's created_at (already published)
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.line_no, x.ord) INTO rows FROM (
        SELECT l.line_no, a.ord, l.po_line_id, l.qty, l.unit_price, l.tax_amount, pl.item_id, pl.uom_id AS po_uom_id, i.base_uom_id,
               a.receipt_line_id, a.quantity, a.uom_id,
               rl.id AS rl_id, rl.parent_id AS receipt_id, rl.po_line_id AS rl_po_line_id, rl.qty_received, rl.uom_id AS rl_uom_id, rl.location_id, rl.condition,
               (re.id IS NOT NULL AND (q->'receipt_ids') ? rl.parent_id::text) AS listed, re.actual_at,
               loc.site_id, s.business_id,
               EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = s.business_id AND be.entity_id = po.entity_id
                         AND be.association_period @> re.actual_at) AS in_entity,
               (a.uom_id = i.base_uom_id) AS a_same, ca.id AS a_conv, ca.numerator AS a_num, ca.denominator AS a_den,
               (rl.uom_id = i.base_uom_id) AS r_same, cr.id AS r_conv, cr.numerator AS r_num, cr.denominator AS r_den,
               (pl.uom_id = i.base_uom_id) AS p_same, cp.id AS p_conv, cp.numerator AS p_num, cp.denominator AS p_den
          FROM jsonb_to_recordset(q->'invoice_lines') AS l(line_no int, po_line_id uuid, qty numeric, unit_price numeric, tax_amount numeric, receipt_allocations jsonb)
          JOIN pur.purchase_line pl ON pl.tenant_id = p_tenant AND pl.id = l.po_line_id AND pl.po_id = po.id
          JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = pl.item_id
          CROSS JOIN LATERAL ROWS FROM (jsonb_to_recordset(l.receipt_allocations) AS (receipt_line_id uuid, quantity numeric, uom_id uuid)) WITH ORDINALITY AS a(receipt_line_id, quantity, uom_id, ord)
          LEFT JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.id = a.receipt_line_id
          LEFT JOIN pur.receipt_evidence re ON re.tenant_id = p_tenant AND re.id = rl.parent_id AND re.po_id = po.id
          LEFT JOIN org.location loc ON loc.tenant_id = p_tenant AND loc.id = rl.location_id
          LEFT JOIN org.site s ON s.tenant_id = p_tenant AND s.id = loc.site_id
          LEFT JOIN LATERAL api._base_conversion_at(p_tenant, pl.item_id, a.uom_id, i.base_uom_id, re.actual_at, re.created_at) ca ON a.uom_id <> i.base_uom_id
          LEFT JOIN LATERAL api._base_conversion_at(p_tenant, pl.item_id, rl.uom_id, i.base_uom_id, re.actual_at, re.created_at) cr ON rl.uom_id <> i.base_uom_id
          LEFT JOIN LATERAL api._base_conversion_at(p_tenant, pl.item_id, pl.uom_id, i.base_uom_id, re.actual_at, re.created_at) cp ON pl.uom_id <> i.base_uom_id
    ) x;

    -- references: a line of a listed receipt of this order, received against the invoiced order line; every listed receipt is used
    SELECT x.line_no, x.receipt_line_id, (x.rl_id IS NULL OR NOT x.listed) AS unknown INTO r
      FROM jsonb_to_recordset(rows) AS x(line_no int, ord int, po_line_id uuid, receipt_line_id uuid, rl_id uuid, rl_po_line_id uuid, listed boolean)
     WHERE x.rl_id IS NULL OR NOT x.listed OR x.rl_po_line_id <> x.po_line_id
     ORDER BY (x.rl_id IS NOT NULL AND x.listed), x.line_no, x.ord LIMIT 1;
    IF FOUND THEN
        IF r.unknown THEN RAISE EXCEPTION 'supplier_invoice_receipt_line_unknown' USING ERRCODE='23503', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        RAISE EXCEPTION 'supplier_invoice_receipt_line_mismatch' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id);
    END IF;
    SELECT x.id INTO r FROM jsonb_array_elements_text(q->'receipt_ids') WITH ORDINALITY AS x(id, ord)
     WHERE NOT EXISTS (SELECT FROM jsonb_to_recordset(rows) AS y(receipt_id uuid) WHERE y.receipt_id = x.id::uuid) ORDER BY x.ord LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_receipt_not_allocated' USING ERRCODE='23514', DETAIL=r.id; END IF;

    -- only goods received in the condition ACCEPTED can be billed (K-144 (3), K-149 (4))
    SELECT x.line_no, x.receipt_line_id INTO r FROM jsonb_to_recordset(rows) AS x(line_no int, ord int, receipt_line_id uuid, condition text)
     WHERE x.condition IS DISTINCT FROM 'ACCEPTED' ORDER BY x.line_no, x.ord LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_receipt_condition' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;

    -- scope: the receiving place is a site of a business that belonged to the order's legal entity when the goods were received
    SELECT x.line_no, x.receipt_line_id INTO r FROM jsonb_to_recordset(rows) AS x(line_no int, ord int, receipt_line_id uuid, site_id uuid, business_id uuid, in_entity boolean)
     WHERE x.site_id IS NULL OR x.business_id IS NULL OR NOT x.in_entity ORDER BY x.line_no, x.ord LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_scope_mismatch' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;

    -- exact conversion into the base unit: missing first, then inexact (more than 12 places, or outside the storage range)
    SELECT x.line_no, x.receipt_line_id,
           ((NOT x.a_same AND x.a_conv IS NULL) OR (NOT x.r_same AND x.r_conv IS NULL) OR (NOT x.p_same AND x.p_conv IS NULL)) AS missing INTO r
      FROM jsonb_to_recordset(rows) AS x(line_no int, ord int, receipt_line_id uuid, qty numeric, quantity numeric, qty_received numeric,
                                         a_same boolean, a_conv uuid, a_num numeric, a_den numeric, r_same boolean, r_conv uuid, r_num numeric, r_den numeric,
                                         p_same boolean, p_conv uuid, p_num numeric, p_den numeric)
     WHERE (NOT x.a_same AND (x.a_conv IS NULL OR mod(x.quantity * x.a_num * E12, x.a_den) <> 0 OR div(x.quantity * x.a_num * E12, x.a_den) * U12 >= QMAX))
        OR (NOT x.r_same AND (x.r_conv IS NULL OR mod(x.qty_received * x.r_num * E12, x.r_den) <> 0 OR div(x.qty_received * x.r_num * E12, x.r_den) * U12 >= QMAX))
        OR (NOT x.p_same AND (x.p_conv IS NULL OR mod(x.qty * x.p_num * E12, x.p_den) <> 0 OR div(x.qty * x.p_num * E12, x.p_den) * U12 >= QMAX))
     ORDER BY ((NOT x.a_same AND x.a_conv IS NULL) OR (NOT x.r_same AND x.r_conv IS NULL) OR (NOT x.p_same AND x.p_conv IS NULL)) DESC, x.line_no, x.ord LIMIT 1;
    IF FOUND THEN
        IF r.missing THEN RAISE EXCEPTION 'supplier_invoice_conversion_missing' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id); END IF;
        RAISE EXCEPTION 'supplier_invoice_conversion_inexact' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s] receipt_line %s', r.line_no, r.receipt_line_id);
    END IF;
    -- one invoice line, one conversion of its order unit: two receipts of the line under different conversion rows have no approved rule
    SELECT x.line_no INTO r FROM jsonb_to_recordset(rows) AS x(line_no int, p_conv uuid)
     GROUP BY x.line_no HAVING count(DISTINCT x.p_conv) > 1 ORDER BY x.line_no LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'HELD: INVOICE_CONVERSION_REVISION_HELD: the conversion of the order unit changed between two receipts of one invoice line and no approved rule says which one measures the invoiced quantity (C-026 E8); re-entry a Master rule for an invoice line across conversion revisions'
            USING ERRCODE='55000', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;

    -- the base quantities (exact: an integer times 10^-12)
    SELECT jsonb_agg(to_jsonb(y) ORDER BY y.line_no, y.ord) INTO rows FROM (
        SELECT x.*,
               CASE WHEN x.a_same THEN x.quantity ELSE div(x.quantity * x.a_num * E12, x.a_den) * U12 END AS a_base,
               CASE WHEN x.r_same THEN x.qty_received ELSE div(x.qty_received * x.r_num * E12, x.r_den) * U12 END AS r_base,
               CASE WHEN x.p_same THEN x.qty ELSE div(x.qty * x.p_num * E12, x.p_den) * U12 END AS line_base
          FROM jsonb_to_recordset(rows) AS x(line_no int, ord int, po_line_id uuid, qty numeric, unit_price numeric, tax_amount numeric, item_id uuid,
                 po_uom_id uuid, base_uom_id uuid, receipt_line_id uuid, quantity numeric, uom_id uuid, receipt_id uuid, qty_received numeric,
                 rl_uom_id uuid, location_id uuid, condition text, actual_at timestamptz, site_id uuid, business_id uuid,
                 a_same boolean, a_conv uuid, a_num numeric, a_den numeric, r_same boolean, r_conv uuid, r_num numeric, r_den numeric,
                 p_same boolean, p_conv uuid, p_num numeric, p_den numeric)) y;

    -- excessive match: earlier matches of a receipt line plus this invoice never exceed what the line received. A quantity that is
    -- not a number (the storage CHECKs admit NaN) refuses: NaN compares greater than every number.
    SELECT x.receipt_line_id, p.conflict INTO r
      FROM (SELECT y.receipt_line_id, min(y.base_uom_id::text)::uuid AS base_uom_id, sum(y.a_base) AS asked, min(y.r_base) AS received, min(y.line_no) AS line_no
              FROM jsonb_to_recordset(rows) AS y(line_no int, receipt_line_id uuid, base_uom_id uuid, a_base numeric, r_base numeric) GROUP BY y.receipt_line_id) x
      CROSS JOIN LATERAL (SELECT coalesce(sum(ira.base_qty), 0) AS taken, coalesce(bool_or(ira.base_uom_id <> x.base_uom_id), false) AS conflict
                            FROM pur.invoice_receipt_allocation ira WHERE ira.tenant_id = p_tenant AND ira.receipt_line_id = x.receipt_line_id) p
     WHERE p.conflict OR p.taken + x.asked > x.received OR x.received = NAN OR p.taken = NAN OR x.asked = NAN
     ORDER BY p.conflict DESC, x.line_no, x.receipt_line_id LIMIT 1;
    IF FOUND THEN
        IF r.conflict THEN RAISE EXCEPTION 'supplier_invoice_allocation_basis_conflict' USING ERRCODE='23514', DETAIL=r.receipt_line_id::text; END IF;
        RAISE EXCEPTION 'supplier_invoice_over_allocated' USING ERRCODE='23514', DETAIL=r.receipt_line_id::text;
    END IF;

    -- amounts: inside the range a journal line can hold (a line, then net plus tax)
    SELECT x.line_no INTO r FROM jsonb_to_recordset(q->'invoice_lines') AS x(line_no int, qty numeric, unit_price numeric)
     WHERE x.qty * x.unit_price >= AMAX ORDER BY x.line_no LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_amount_out_of_range' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;
    IF (SELECT sum(x.qty * x.unit_price + x.tax_amount) FROM jsonb_to_recordset(q->'invoice_lines') AS x(qty numeric, unit_price numeric, tax_amount numeric)) >= AMAX THEN
        RAISE EXCEPTION 'supplier_invoice_amount_out_of_range' USING ERRCODE='23514', DETAIL='totals'; END IF;

    -- ---------------------------------------------------------- the mismatches (K-144 (3), (4)): everything the invoice refers to is sound,
    -- but it is not what was ordered or received. Exact price; exact quantity (a line's allocations add up to it).
    SELECT l.line_no INTO r FROM jsonb_to_recordset(q->'invoice_lines') AS l(line_no int, po_line_id uuid, unit_price numeric)
      JOIN pur.purchase_line pl ON pl.tenant_id = p_tenant AND pl.id = l.po_line_id
     WHERE pl.unit_price IS DISTINCT FROM l.unit_price ORDER BY l.line_no LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_price_mismatch' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;
    SELECT x.line_no INTO r FROM jsonb_to_recordset(rows) AS x(line_no int, a_base numeric, line_base numeric)
     GROUP BY x.line_no HAVING sum(x.a_base) <> min(x.line_base) ORDER BY x.line_no LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_allocation_mismatch' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;
    -- what is billed on an order line, in its own unit: the matched invoices before this one and every line of this one
    SELECT x.line_no INTO r
      FROM (SELECT l.po_line_id, min(l.line_no) AS line_no, sum(l.qty) AS qty FROM jsonb_to_recordset(q->'invoice_lines') AS l(line_no int, po_line_id uuid, qty numeric) GROUP BY l.po_line_id) x
      JOIN pur.purchase_line pl ON pl.tenant_id = p_tenant AND pl.id = x.po_line_id
      CROSS JOIN LATERAL (SELECT coalesce(sum(ml.qty), 0) AS qty FROM pur.invoice_match_line ml
                            JOIN pur.invoice_match m ON m.tenant_id = ml.tenant_id AND m.id = ml.parent_id AND m.state = 'MATCHED'
                           WHERE ml.tenant_id = p_tenant AND ml.po_line_id = x.po_line_id) e
     WHERE e.qty + x.qty > pl.qty OR pl.qty = NAN OR e.qty = NAN ORDER BY x.line_no LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_invoice_over_ordered' USING ERRCODE='23514', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;
    SELECT coalesce(sum(ml.qty * ml.unit_price + ml.tax_amount), 0) INTO billed FROM pur.purchase_line pl
      JOIN pur.invoice_match_line ml ON ml.tenant_id = pl.tenant_id AND ml.po_line_id = pl.id
      JOIN pur.invoice_match m ON m.tenant_id = ml.tenant_id AND m.id = ml.parent_id AND m.state = 'MATCHED'
     WHERE pl.tenant_id = p_tenant AND pl.po_id = po.id;
    billed := billed + (SELECT sum(x.qty * x.unit_price + x.tax_amount) FROM jsonb_to_recordset(q->'invoice_lines') AS x(qty numeric, unit_price numeric, tax_amount numeric));
    IF billed > po.approved_limit OR billed = NAN OR po.approved_limit = NAN THEN
        RAISE EXCEPTION 'supplier_invoice_over_limit' USING ERRCODE='23514'; END IF;

    -- exact at 8 places, or held (no approved rounding rule, K-141)
    SELECT x.line_no INTO r FROM jsonb_to_recordset(q->'invoice_lines') AS x(line_no int, qty numeric, unit_price numeric)
     WHERE scale(trim_scale(x.qty * x.unit_price)) > 8 ORDER BY x.line_no LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'HELD: INVOICE_ROUNDING_HELD: an invoice line whose quantity times unit price is not exact at 8 places needs the undecided rounding rule (K-141); re-entry the approved rounding rule and its account'
            USING ERRCODE='55000', DETAIL=format('invoice_lines[%s]', r.line_no); END IF;

    -- the plan
    SELECT jsonb_agg(z.line ORDER BY z.line_no), sum(z.amount), sum(z.tax_amount) INTO out_lines, net, tax FROM (
        SELECT x.line_no, x.qty * x.unit_price AS amount, x.tax_amount,
               jsonb_build_object('line_no', x.line_no, 'po_line_id', x.po_line_id, 'item_id', x.item_id, 'qty', trim_scale(x.qty)::text, 'uom_id', x.po_uom_id,
                   'unit_price', trim_scale(x.unit_price)::text, 'tax_amount', trim_scale(x.tax_amount)::text,
                   'base_qty', trim_scale(x.line_base)::text, 'base_uom_id', x.base_uom_id, 'amount', trim_scale(x.qty * x.unit_price)::text,
                   'receipt_line_ids', x.receipt_line_ids, 'allocations', x.allocations) AS line
          FROM (SELECT y.line_no, min(y.po_line_id::text)::uuid AS po_line_id, min(y.item_id::text)::uuid AS item_id, min(y.qty) AS qty, min(y.unit_price) AS unit_price,
                       min(y.tax_amount) AS tax_amount, min(y.po_uom_id::text)::uuid AS po_uom_id, min(y.base_uom_id::text)::uuid AS base_uom_id, min(y.line_base) AS line_base,
                       jsonb_agg(y.receipt_line_id ORDER BY y.receipt_line_id) AS receipt_line_ids,
                       jsonb_agg(jsonb_build_object('receipt_line_id', y.receipt_line_id, 'receipt_id', y.receipt_id, 'quantity', trim_scale(y.quantity)::text,
                           'uom_id', y.uom_id, 'base_qty', trim_scale(y.a_base)::text, 'base_uom_id', y.base_uom_id, 'conversion_version_ref', y.a_conv,
                           'location_id', y.location_id, 'site_id', y.site_id, 'business_id', y.business_id, 'condition', y.condition,
                           'received_at', to_char(y.actual_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) ORDER BY y.receipt_line_id) AS allocations
                  FROM jsonb_to_recordset(rows) AS y(line_no int, po_line_id uuid, qty numeric, unit_price numeric, tax_amount numeric, item_id uuid,
                         po_uom_id uuid, base_uom_id uuid, receipt_line_id uuid, quantity numeric, uom_id uuid, receipt_id uuid, location_id uuid, condition text,
                         actual_at timestamptz, site_id uuid, business_id uuid, a_conv uuid, a_base numeric, line_base numeric)
                 GROUP BY y.line_no) x) z;
    SELECT count(*) INTO idn FROM jsonb_to_recordset(rows) AS y(a_same boolean) WHERE y.a_same;
    SELECT f.id, f.state INTO fp FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = po.entity_id
       AND (q->>'invoice_date')::date BETWEEN f.starts_on AND f.ends_on;
    IF FOUND THEN pid := fp.id; pstate := fp.state; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object(
        'match', jsonb_build_object('po_id', po.id, 'supplier_id', po.supplier_id, 'entity_id', po.entity_id, 'invoice_number', q->>'invoice_number',
                                    'invoice_date', q->>'invoice_date', 'currency', po.currency),
        'lines', out_lines,
        'totals', jsonb_build_object('net', trim_scale(net)::text, 'tax', trim_scale(tax)::text, 'gross', trim_scale(net + tax)::text),
        'payload_hash', api._payload_hash(q),
        -- facts a posting writer needs; none of them is a decision of this function
        'posting_facts', jsonb_build_object('entity_base_currency', ent.base_currency, 'fx_required', po.currency <> ent.base_currency,
                                            'tax_total', trim_scale(tax)::text, 'identity_allocations', idn, 'similar_bills', similar_bills,
                                            'period_at_invoice_date', CASE WHEN pid IS NULL THEN NULL ELSE jsonb_build_object('id', pid, 'state', pstate) END));
END $$;

-- ---------------------------------------------------------------- 4. ownership: private, definer only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_invoice_number_key','_invoice_number_loose_key','_supplier_invoice_request','_base_conversion_at','_plan_supplier_invoice_match') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
