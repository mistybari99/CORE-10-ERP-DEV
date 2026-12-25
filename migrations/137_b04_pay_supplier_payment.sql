-- 119 PROVISIONAL NUMBER (card W3 #179, lane L2, C10-PURCHASE), stacked on 118 (the invoice posting writer). The final number is set on
-- issue #113 by the Integrator.
-- The private supplier payment engine: a bank payment to a supplier, what it pays, and the reversal of one such allocation. It opens no
-- public command.
-- Sources: control's ruling K-145 (all points, 2026-12-24) and K-149 (1); Center BP_Command_Fields C-261 RecordManualBankTender (rows
-- 6852-6878: "Actual independent evidence and unique bank reference; no API initiated transfer; ... one tender per bank transaction,
-- split allocation separate"), C-202 AllocateOpenItem (rows 5336-5360: "Verified tender, positive not above available/open amount"),
-- C-263 ReverseTenderAllocation (rows 6909-6935: "Same original allocation and remaining reversible amount; no bank movement"), T-102 /
-- T-103 as built in 087, H-20.3 (never relaxed), H-21.2(a), H-21.5; 116 and 118 as the pattern for a private writer.
--
-- What this migration opens, and only that:
--   * pay.tender (092, slice S8) and fin.open_item_allocation (087, slice S3) lose their physical CHECK (false) holds. Their only
--     producers are the two private writers below, run as c10_definer with a transaction-local flag; a direct INSERT without it is
--     refused 55000 by a producer guard trigger. fin.open_item, opened by 118 for the invoice writer, takes this engine as its second
--     producer (the supplier advance).
--   * Columns, on empty tables (K-145 (2), (3)): pay.tender gets bank_account_id, party_id, direction, actual_at, external_ref and
--     evidence_id, all or none; one tender per bank account and bank reference; bank_ledger_account_id, the ledger account the payment
--     credited (with the bank facts, all or none); and basis_digest for the replay.
--     fin.open_item_allocation gets tender_id (NOT NULL: a tender is the only basis there is; another basis relaxes it with its card), and a check
--     behind the writers: an allocation has its tender's supplier and currency, a tender is never allocated above its amount, and a
--     reversal names the tender of its original.
-- api._post_supplier_payment, one transaction (K-145, posting):
--   * the tender, once per bank reference;
--   * per bill paid: one allocation and ONE journal, Dr payable / Cr bank at the payable's own business and site, dated actual_at. One
--     journal per allocation, because each can be reversed by itself;
--   * the unallocated remainder at once: one journal Dr supplier advance / Cr bank at the business and site the caller names, and an open
--     item of the supplier on the advance line. So the bank ledger account falls by exactly what left the bank.
--   * a bank account always posts to the ledger account of its first payment, and no ledger account is both a bank and one that carries
--     open items (an advance), in either order. A bank account whose first payment named a wrong ledger account cannot be moved to the
--     right one here, and one whose ledger account is made INACTIVE takes no more payments: moving it is a matter of fin.account_role_assignment (re-entry K-149 (1)). Two bank accounts may share one
--     ledger account. Beyond that the engine believes the caller: that the account IS this bank's, or IS the
--     supplier advance account, only fin.account_role_assignment (K-149 (1), lane L1) can say.
-- api._reverse_supplier_payment_allocation, one transaction (C-263, FIN_OPEN_ITEM):
--   * the money left the bank and does not come back by a correction. So the allocation's journal is reversed by link (H-20.3) and, at the
--     same instant, business, site and amount, posted again as Dr supplier advance / Cr bank: the bank balance does not move, the bill is
--     open again and the supplier owes the amount;
--   * the allocation is reversed whole. A part of it stays HELD: reversal is by link only, and a link mirrors a whole journal.
-- Both are idempotent on the occurrence. An occurrence holds at most one payment and one reversal; the same call returns its stored result
-- and writes nothing, another payment there, or another reversal, is 23505.
-- Never: a payment above what a bill still owes, now (087's own trigger checks it again under the same lock) or at any moment from the
-- payment's own date on (what a later reversal reopened cannot be paid with an earlier date: that money was an advance on its day); of another
-- supplier's or legal entity's bill; dated before the bill or in the future; or twice for one bank reference, compared as written
-- (K-145 (2)).
-- Fail closed (55000 HELD, each with its re-entry): an INFLOW (customer collection, B05); a payment that names no bill (a pure advance);
-- another currency than the entity's base; a part of an allocation; allocation_kind PAY_TENDER_LINE (customer orders, B05).
-- For the caller: the ledger accounts of the bank and of the supplier advance come from the caller until fin.account_role_assignment
-- (K-149 (1)); both must be ACTIVE ASSET accounts of the entity. Payments of one bank account, and all that touch
-- one ledger account, wait for each other until commit. One call per transaction does not deadlock. A transaction with more than one
-- payment or reversal may end 40P01, or make another session end so, with everything of that one rolled back: the caller tries again.
-- review_id of a reversal is only checked for its form: the review belongs to the command.
-- Still HELD here, on purpose:
--   * RecordManualBankTender, AllocateOpenItem and ReverseTenderAllocation stay their stubs, K-1 HELD, no K-5 row. Authorization, the
--     receipt, the audit row (with the reason, evidence and review of a reversal, which T-103 does not store) and the second person belong
--     to the commands that call these writers.
--   * pay.bank_account keeps its CHECK (false): no command of the Master creates one, so in the shipped database no payment can be posted.
--   * Applying an advance to a later bill (a C-202 allocation with a second person, K-145 (5)); refund of an advance (C-027, B06); cash
--     payment to a supplier (W4, K-145 (4)); the evidence pair BANK_PAYMENT_ADVICE (K-145 (6): until it lands an artifact only has to
--     exist); ops.committed_effect_slot (095 guard unchanged).

DO $$ BEGIN
    IF to_regclass('fin.open_item_allocation') IS NULL OR to_regclass('pay.bank_account') IS NULL OR to_regclass('ops.evidence_artifact') IS NULL
       OR to_regprocedure('api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)') IS NULL
       OR to_regprocedure('pol.require_read_committed()') IS NULL OR to_regprocedure('api._payload_hash(jsonb)') IS NULL THEN
        RAISE EXCEPTION 'the supplier payment engine requires 087 open items, 092 bank accounts and the invoice posting writer' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pay.tender) OR EXISTS (SELECT FROM fin.open_item_allocation) THEN
        RAISE EXCEPTION 'the supplier payment engine expects empty tenders and allocations (092 / 087 held them physically)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 0. the holds lifted, the ruled storage, the producer guards
ALTER TABLE pay.tender DROP CONSTRAINT tender_unadmitted,
    ADD COLUMN bank_account_id uuid,
    ADD COLUMN party_id uuid,
    ADD COLUMN direction text CONSTRAINT tender_direction_known CHECK (direction IN ('INFLOW','OUTFLOW')),
    ADD COLUMN actual_at timestamptz CONSTRAINT tender_actual_at_check CHECK (isfinite(actual_at)),
    ADD COLUMN external_ref text CONSTRAINT tender_external_ref_check CHECK (external_ref COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    ADD COLUMN evidence_id uuid,
    ADD COLUMN bank_ledger_account_id uuid,
    ADD COLUMN basis_digest char(64) CONSTRAINT tender_basis_digest_check CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT tender_bank_facts_all_or_none CHECK (num_nonnulls(bank_account_id, party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) IN (0, 7)),
    ADD CONSTRAINT tender_bank_reference_once UNIQUE (tenant_id, bank_account_id, external_ref),
    ADD CONSTRAINT tender_bank_account_id_fkey FOREIGN KEY (tenant_id, bank_account_id) REFERENCES pay.bank_account(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_party_id_fkey FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_evidence_id_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_bank_ledger_account_id_fkey FOREIGN KEY (tenant_id, bank_ledger_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX tender_party_id_idx ON pay.tender(tenant_id, party_id);
CREATE INDEX tender_evidence_id_idx ON pay.tender(tenant_id, evidence_id);
CREATE INDEX tender_bank_ledger_account_id_idx ON pay.tender(tenant_id, bank_ledger_account_id);
ALTER TABLE fin.open_item_allocation DROP CONSTRAINT open_item_allocation_unadmitted,
    ADD COLUMN tender_id uuid NOT NULL,
    ADD CONSTRAINT open_item_allocation_tender_id_fkey FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX open_item_allocation_tender ON fin.open_item_allocation(tenant_id, tender_id);

CREATE FUNCTION pay.guard_w3_payment_writer_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user = 'c10_definer' AND (coalesce(current_setting('c10.w3_payment_writer', true), '') = '1'
       OR (TG_ARGV[1] = 'and W2' AND coalesce(current_setting('c10.w2_invoice_writer', true), '') = '1')) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'HELD: %.% is produced only by its B04 % writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0] USING ERRCODE='55000';
END $$;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pay.tender FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S8', '');
-- these names sort before 087's own checks, so a non-writer is told so first
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON fin.open_item_allocation FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S3', '');
DROP TRIGGER a_guard_b04_producer ON fin.open_item;
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON fin.open_item FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S3', 'and W2');

-- an allocation against its tender, whoever writes it: the second line behind the writers, as 087's check is for the open item
-- (once per statement, so that a payment of many bills stays linear). It counts allocations only: that the rest of a tender already became an
-- advance is the writer's knowledge, which writes a tender's allocations once.
CREATE FUNCTION pay.check_w3_allocation_tender() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k record;
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE a.tender_id <> n.tender_id) THEN
        RAISE EXCEPTION 'open_item_allocation_reversal_other_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                WHERE n.original_allocation_id IS NULL AND (i.party_id IS DISTINCT FROM t.party_id OR i.currency <> t.currency)) THEN
        RAISE EXCEPTION 'open_item_allocation_tender_mismatch' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT DISTINCT n.tenant_id, n.tender_id FROM new_rows n WHERE n.original_allocation_id IS NULL ORDER BY 1, 2 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.tender_allocation:'||k.tenant_id::text||':'||k.tender_id::text, 0));
        IF (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a WHERE a.tenant_id = k.tenant_id AND a.tender_id = k.tender_id)
           > (SELECT t.amount FROM pay.tender t WHERE t.tenant_id = k.tenant_id AND t.id = k.tender_id) THEN
            RAISE EXCEPTION 'open_item_allocation_exceeds_tender' USING ERRCODE='23514'; END IF;
    END LOOP;
    RETURN NULL;
END $$;
CREATE TRIGGER check_w3_allocation_tender AFTER INSERT ON fin.open_item_allocation REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION pay.check_w3_allocation_tender();

GRANT INSERT ON pay.tender, fin.open_item_allocation TO c10_definer;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pay.tender','fin.open_item_allocation'] LOOP
        EXECUTE format('DROP POLICY c10_definer_select ON %s', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 1. the wire contracts (pure: they read no table)
-- The three Master request schemas, each normalized to one canonical form, with these disclosed tightenings: a zero amount is refused (the
-- audit contract of T-307 / T-103: amount > 0), 10^26 or more is refused (no journal line holds it), actual_at must carry its UTC offset.
-- C-202 allocation_basis_id is dropped (K-145 (3): it references nothing).
-- one checker for the shared scalar kinds; returns NULL when the value fits
CREATE FUNCTION api._w3_field_fault(p jsonb, p_key text, p_kind text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v jsonb := p->p_key; s text := p->>p_key;
BEGIN
    IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN p_key; END IF;
    IF p_kind = 'uuid' AND s COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' THEN RETURN p_key; END IF;
    IF p_kind = 'currency' AND s COLLATE "C" !~ '^[A-Z]{3}$' THEN RETURN p_key; END IF;
    IF p_kind = 'key' AND s COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RETURN p_key; END IF;
    IF p_kind = 'text' AND char_length(s) NOT BETWEEN 1 AND 4000 THEN RETURN p_key; END IF;
    IF p_kind = 'amount' THEN
        IF char_length(s) > 36 OR s COLLATE "C" !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$' THEN RETURN p_key; END IF;
        IF s::numeric <= 0 OR s::numeric >= 100000000000000000000000000 THEN RETURN p_key || ': out of range'; END IF;
    END IF;
    RETURN NULL;
END $$;

-- STABLE, not IMMUTABLE: it reads an instant (the text carries its own offset, so the result does not depend on the session)
CREATE FUNCTION api._bank_tender_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record; at timestamptz;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('bank_account_id','party_id','amount','currency','direction','actual_at','external_ref','evidence_id')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('bank_account_id','uuid'),('party_id','uuid'),('amount','amount'),('currency','currency'),('external_ref','key'),('evidence_id','uuid')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
        IF bad IS NULL AND (jsonb_typeof(q->'direction') IS DISTINCT FROM 'string' OR q->>'direction' NOT IN ('INFLOW','OUTFLOW')) THEN bad := 'direction'; END IF;
        -- a date-time with its UTC offset (RFC 3339), so the instant does not depend on a session time zone
        IF bad IS NULL AND (jsonb_typeof(q->'actual_at') IS DISTINCT FROM 'string'
           OR (q->>'actual_at') COLLATE "C" !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
           OR (q->>'actual_at') COLLATE "C" < '0001') THEN bad := 'actual_at'; END IF;
        IF bad IS NULL THEN
            BEGIN at := (q->>'actual_at')::timestamptz; EXCEPTION WHEN data_exception THEN bad := 'actual_at'; END;   -- a day the month does not have, an offset beyond 15:59
        END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'bank_tender_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('bank_account_id', lower(q->>'bank_account_id'), 'party_id', lower(q->>'party_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
           'currency', q->>'currency', 'direction', q->>'direction', 'actual_at', to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
           'external_ref', q->>'external_ref', 'evidence_id', lower(q->>'evidence_id'));
END $$;

CREATE FUNCTION api._open_item_allocation_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('open_item_id','tender_id','amount','currency')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('open_item_id','uuid'),('tender_id','uuid'),('amount','amount'),('currency','currency')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'open_item_allocation_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('open_item_id', lower(q->>'open_item_id'), 'tender_id', lower(q->>'tender_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
           'currency', q->>'currency');
END $$;

CREATE FUNCTION api._allocation_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; f record;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('allocation_id','reversal_amount','currency','reason','evidence_id','review_id','allocation_kind')) THEN bad := 'request: unknown key';
    ELSE
        FOR f IN SELECT * FROM (VALUES ('allocation_id','uuid'),('reversal_amount','amount'),('currency','currency'),('reason','text'),('evidence_id','uuid'),('review_id','uuid')) v(k, kind) LOOP
            bad := api._w3_field_fault(q, f.k, f.kind); EXIT WHEN bad IS NOT NULL;
        END LOOP;
        IF bad IS NULL AND (jsonb_typeof(q->'allocation_kind') IS DISTINCT FROM 'string' OR q->>'allocation_kind' NOT IN ('FIN_OPEN_ITEM','PAY_TENDER_LINE')) THEN bad := 'allocation_kind'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'allocation_reversal_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('allocation_id', lower(q->>'allocation_id'), 'reversal_amount', trim_scale((q->>'reversal_amount')::numeric)::text, 'currency', q->>'currency',
           'reason', q->>'reason', 'evidence_id', lower(q->>'evidence_id'), 'review_id', lower(q->>'review_id'), 'allocation_kind', q->>'allocation_kind');
END $$;

-- ---------------------------------------------------------------- 2. the position of one open item (runs as its caller, the plan)
CREATE FUNCTION api._open_item_position(p_tenant uuid, p_open_item uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('open_item_id', i.id, 'entity_id', i.entity_id, 'party_id', i.party_id, 'currency', i.currency, 'due_date', i.due_date,
               'journal_id', x.journal_id, 'posted_at', j.posted_at, 'account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
               'side', CASE WHEN x.credit_base > 0 AND a.account_kind = 'LIABILITY' THEN 'PAYABLE'
                            WHEN x.debit_base > 0 AND a.account_kind = 'ASSET' THEN 'RECEIVABLE' END,
               'original', trim_scale(i.original_amount)::text, 'allocated', trim_scale(al.fwd)::text, 'reversed', trim_scale(al.rev)::text,
               'outstanding', trim_scale(i.original_amount - al.fwd + al.rev)::text,
               'state', CASE WHEN al.fwd - al.rev = 0 THEN 'OPEN' WHEN al.fwd - al.rev = i.original_amount THEN 'CLEARED' ELSE 'PARTIAL' END)
      FROM fin.open_item i
      JOIN fin.journal_line x ON x.tenant_id = i.tenant_id AND x.id = i.journal_line_id
      JOIN fin.journal j ON j.tenant_id = x.tenant_id AND j.id = x.journal_id
      JOIN fin.account a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
      CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NULL), 0) AS fwd,
                                 coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NOT NULL), 0) AS rev
                            FROM fin.open_item_allocation o WHERE o.tenant_id = i.tenant_id AND o.open_item_id = i.id) al
     WHERE i.tenant_id = p_tenant AND i.id = p_open_item
$$;

-- ---------------------------------------------------------------- 3. what a payment may cover, whatever it is paid from
-- the list of a payment's allocations in one canonical form: [{n, open_item_id, amount}], at most 1000 entries, each open item once
CREATE FUNCTION api._payment_allocation_list(p_allocations jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE al jsonb := '[]'::jsonb; a jsonb; n int := 0; bad text;
BEGIN
    IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' OR jsonb_array_length(p_allocations) > 1000 THEN bad := 'allocations';
    ELSE
        FOR a IN SELECT e FROM jsonb_array_elements(p_allocations) e LOOP
            n := n + 1;
            IF jsonb_typeof(a) <> 'object' OR EXISTS (SELECT FROM jsonb_object_keys(a) k WHERE k NOT IN ('open_item_id','amount')) THEN bad := format('allocations[%s]', n); EXIT; END IF;
            bad := coalesce(api._w3_field_fault(a, 'open_item_id', 'uuid'), api._w3_field_fault(a, 'amount', 'amount'));
            IF bad IS NOT NULL THEN bad := format('allocations[%s].%s', n, bad); EXIT; END IF;
            IF EXISTS (SELECT FROM jsonb_array_elements(al) e WHERE e->>'open_item_id' = lower(a->>'open_item_id')) THEN bad := format('allocations[%s].open_item_id: duplicate', n); EXIT; END IF;
            al := al || jsonb_build_object('n', n, 'open_item_id', lower(a->>'open_item_id'), 'amount', trim_scale((a->>'amount')::numeric)::text);
        END LOOP;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN al;
END $$;
-- the bills of that list, locked and judged one by one: this supplier's payables of this entity, owed at the payment's own date, never above
-- what is still owed. Returns what a writer posts, in the order of the list (runs as its caller, in the tenant's context).
CREATE FUNCTION api._plan_payment_allocations(p_tenant uuid, p_entity uuid, p_party uuid, p_currency text, p_paid_at timestamptz, p_list jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE lid text; a jsonb; pos jsonb; amt numeric; outs jsonb := '[]'::jsonb;
BEGIN
    -- lock every open item named, in id order (the key the 087 insert trigger takes), then read each position
    FOR lid IN SELECT e->>'open_item_id' FROM jsonb_array_elements(p_list) e ORDER BY (e->>'open_item_id') COLLATE "C" LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||lid, 0));
    END LOOP;
    FOR a IN SELECT e FROM jsonb_array_elements(p_list) e ORDER BY (e->>'n')::int LOOP
        pos := api._open_item_position(p_tenant, (a->>'open_item_id')::uuid); amt := (a->>'amount')::numeric;
        IF pos IS NULL THEN RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF (pos->>'entity_id')::uuid <> p_entity THEN RAISE EXCEPTION 'supplier_payment_entity_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF (pos->>'party_id')::uuid <> p_party THEN RAISE EXCEPTION 'supplier_payment_party_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF pos->>'side' IS DISTINCT FROM 'PAYABLE' THEN RAISE EXCEPTION 'supplier_payment_side_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF pos->>'currency' <> p_currency THEN RAISE EXCEPTION 'supplier_payment_currency_mismatch' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF p_paid_at < (pos->>'posted_at')::timestamptz THEN RAISE EXCEPTION 'supplier_payment_before_bill' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        IF amt > (pos->>'outstanding')::numeric THEN RAISE EXCEPTION 'supplier_payment_over_allocated' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        -- at the payment's own date and ever after: the bill's lowest balance from that moment on. Only a reversal lets a balance rise again;
        -- without one the lowest is what is owed now, compared above.
        IF (pos->>'reversed')::numeric > 0 AND amt > (
             WITH m AS (SELECT j.posted_at AS at, sum(CASE WHEN o.original_allocation_id IS NULL THEN -o.amount ELSE o.amount END) AS moved
                          FROM fin.open_item_allocation o
                          JOIN fin.journal j ON j.tenant_id = o.tenant_id AND j.occurrence_id = o.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = o.allocation_slot
                         WHERE o.tenant_id = p_tenant AND o.open_item_id = (a->>'open_item_id')::uuid GROUP BY j.posted_at)
             SELECT (pos->>'original')::numeric + min(b.balance) FROM (
                 SELECT coalesce(sum(m.moved), 0) AS balance FROM m WHERE m.at <= p_paid_at
                 UNION ALL SELECT (SELECT sum(n.moved) FROM m n WHERE n.at <= m.at) FROM m WHERE m.at > p_paid_at) b) THEN
            RAISE EXCEPTION 'supplier_payment_before_reversal' USING ERRCODE='23514', DETAIL=format('allocations[%s]', a->>'n'); END IF;
        outs := outs || jsonb_build_object('open_item_id', a->>'open_item_id', 'amount', a->>'amount', 'payable_account_id', pos->>'account_id',
                 'business_id', pos->>'business_id', 'site_id', pos->>'site_id', 'journal_id', pos->>'journal_id', 'due_date', pos->>'due_date',
                 'original', pos->>'original', 'outstanding_before', pos->>'outstanding',
                 'outstanding_after', trim_scale((pos->>'outstanding')::numeric - amt)::text,
                 'state_after', CASE WHEN (pos->>'outstanding')::numeric = amt THEN 'CLEARED' ELSE 'PARTIAL' END);
    END LOOP;
    RETURN outs;
END $$;

-- ---------------------------------------------------------------- 4. the plan of a whole supplier payment from a bank account (writes nothing)
-- p_tender: the C-261 request. p_allocations: [{open_item_id, amount}], at most 1000 entries, each open item once; none is HELD.
-- Refusals, in this order:
--   23514 bank_tender_request_invalid (the C-261 contract), 23514 supplier_payment_request_invalid (the allocation list)
--   C1E03 (not READ COMMITTED), 55000 HELD: PAYMENT_NOT_ADMITTED (no live marker), 55000 HELD: tenant unknown or not ACTIVE
--   55000 HELD: PAYMENT_INFLOW_HELD, 55000 HELD: PAYMENT_WITHOUT_BILL_HELD, 23514 supplier_payment_in_future
--   23503 supplier_payment_bank_account_unknown, 23514 supplier_payment_bank_account_state, 23514 supplier_payment_currency_mismatch
--   23503 supplier_payment_party_unknown, 23503 supplier_payment_evidence_unknown, 55000 HELD: PAYMENT_FX_HELD
--   23505 supplier_payment_duplicate_reference (this bank account already has a tender with this bank reference)
--   per allocation, the first in document order: 23503 supplier_payment_open_item_unknown, 23514 supplier_payment_entity_mismatch,
--     23514 supplier_payment_party_mismatch, 23514 supplier_payment_side_mismatch, 23514 supplier_payment_currency_mismatch,
--     23514 supplier_payment_before_bill, 23514 supplier_payment_over_allocated, 23514 supplier_payment_before_reversal (the bill owes it
--     now, but at the payment's date, or at some moment after it, it did not: a later reversal reopened it)
--   23514 supplier_payment_exceeds_tender
CREATE FUNCTION api._plan_supplier_payment(p_tenant uuid, p_tender jsonb, p_allocations jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
        t jsonb; al jsonb; ba record; ent record; outs jsonb; total numeric; tender_amt numeric; fp record;
BEGIN
    t := api._bank_tender_request(p_tender);                                         -- 23514 bank_tender_request_invalid
    al := api._payment_allocation_list(p_allocations);                               -- 23514 supplier_payment_request_invalid
    tender_amt := (t->>'amount')::numeric;

    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PAYMENT_NOT_ADMITTED: supplier payments are planned only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    IF t->>'direction' <> 'OUTFLOW' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_INFLOW_HELD: an INFLOW is a customer collection and belongs to the receivable side (B05); re-entry the receivable producer and its allocation rule'
            USING ERRCODE='55000'; END IF;
    IF al = '[]'::jsonb THEN
        RAISE EXCEPTION 'HELD: PAYMENT_WITHOUT_BILL_HELD: a payment that names no bill is a pure advance to the supplier; re-entry a control ruling on advances without a bill'
            USING ERRCODE='55000'; END IF;
    IF (t->>'actual_at')::timestamptz > clock_timestamp() THEN RAISE EXCEPTION 'supplier_payment_in_future' USING ERRCODE='23514'; END IF;

    SELECT b.id, b.entity_id, b.currency, b.state INTO ba FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (t->>'bank_account_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_bank_account_unknown' USING ERRCODE='23503'; END IF;
    IF ba.state <> 'ACTIVE' THEN RAISE EXCEPTION 'supplier_payment_bank_account_state' USING ERRCODE='23514'; END IF;
    IF ba.currency <> t->>'currency' THEN RAISE EXCEPTION 'supplier_payment_currency_mismatch' USING ERRCODE='23514', DETAIL='bank_account'; END IF;
    IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_party_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (t->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.base_currency INTO ent FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ba.entity_id;
    IF ent.base_currency <> t->>'currency' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_FX_HELD: a payment in another currency than the entity''s base currency needs an explicit FX basis (C-202) and its rate source; re-entry the FX rate rule'
            USING ERRCODE='55000'; END IF;

    -- one tender per bank transaction; the writer holds the bank account's lock here
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = ba.id AND x.external_ref = t->>'external_ref') THEN
        RAISE EXCEPTION 'supplier_payment_duplicate_reference' USING ERRCODE='23505'; END IF;
    outs := api._plan_payment_allocations(p_tenant, ba.entity_id, (t->>'party_id')::uuid, t->>'currency', (t->>'actual_at')::timestamptz, al);
    SELECT sum((e->>'amount')::numeric) INTO total FROM jsonb_array_elements(outs) e;
    IF total > tender_amt THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;

    SELECT f.id, f.state INTO fp FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ba.entity_id
       AND ((t->>'actual_at')::timestamptz AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object(
        'tender', t, 'entity_id', ba.entity_id, 'allocations', outs,
        'totals', jsonb_build_object('tender', trim_scale(tender_amt)::text, 'allocated', trim_scale(total)::text, 'unallocated', trim_scale(tender_amt - total)::text),
        'per_site', (SELECT jsonb_agg(jsonb_build_object('payable_account_id', g.acct, 'business_id', g.biz, 'site_id', g.site, 'amount', trim_scale(g.amount)::text)
                                      ORDER BY g.acct, g.biz, g.site)
                       FROM (SELECT e->>'payable_account_id' acct, e->>'business_id' biz, e->>'site_id' site, sum((e->>'amount')::numeric) amount
                               FROM jsonb_array_elements(outs) e GROUP BY 1, 2, 3) g),
        'payload_hash', api._payload_hash(jsonb_build_object('tender', t, 'allocations',
                           (SELECT jsonb_agg(jsonb_build_object('open_item_id', e->>'open_item_id', 'amount', e->>'amount') ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e))),
        -- facts a posting writer needs; none of them is a decision of this function
        'posting_facts', jsonb_build_object('entity_base_currency', ent.base_currency, 'fx_required', false,
                                            'period_at_actual_at', CASE WHEN fp.id IS NULL THEN NULL ELSE jsonb_build_object('id', fp.id, 'state', fp.state) END));
END $$;

-- ---------------------------------------------------------------- 5. the payment writer from a bank account
-- p_basis: {bank_ledger_account_id} and, exactly when the tender is larger than its allocations, {advance_account_id, business_id, site_id}.
-- Result: {tender_id, state 'RECORDED', allocations [{allocation_id, open_item_id, amount, journal_id}], advance {open_item_id, journal_id,
--   amount} or null, totals, payload_hash, replayed}.
-- Refusals, in this order: 23514 supplier_payment_post_invalid (arguments, basis shape), 23514 bank_tender_request_invalid, 23514
--   supplier_payment_request_invalid (the allocation list); under the occurrence lock the stored result, or 23505
--   supplier_payment_effect_conflict; every other refusal of the plan above; 23514 supplier_payment_basis_mismatch (an advance basis without a
--   remainder, or a remainder without it); 23514 supplier_payment_account_invalid (DETAIL names the member: not an ACTIVE ASSET account of the
--   entity, or one account for both), 23514 supplier_payment_bank_ledger_mismatch (this bank account posts to another ledger account), 23514
--   supplier_payment_account_invalid again (an account already in the other use, bank or advance), 23514
--   supplier_payment_scope_mismatch (the advance's site, business and entity); then the 113 engine's own.
CREATE FUNCTION api._post_supplier_payment(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_tender jsonb, p_allocations jsonb, p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true);
        t jsonb; b jsonb := p_basis; k text; digest text; old record; plan jsonb; ent uuid; cur text; paid_at timestamptz; tid uuid := gen_random_uuid(); at timestamptz;
        al jsonb; eff jsonb; rest numeric; led uuid;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_allocations IS NULL OR b IS NULL OR jsonb_typeof(b) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(b) x WHERE x NOT IN ('bank_ledger_account_id','advance_account_id','business_id','site_id'))
       OR num_nonnulls(b->'advance_account_id', b->'business_id', b->'site_id') NOT IN (0, 3) THEN
        RAISE EXCEPTION 'supplier_payment_post_invalid' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT * FROM jsonb_object_keys(b || '{"bank_ledger_account_id":1}'::jsonb) LOOP
        IF api._w3_field_fault(b, k, 'uuid') IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_post_invalid' USING ERRCODE='23514', DETAIL=k; END IF;
    END LOOP;
    t := api._bank_tender_request(p_tender);                                          -- 23514 bank_tender_request_invalid
    al := api._payment_allocation_list(p_allocations);                                -- 23514 supplier_payment_request_invalid
    paid_at := (t->>'actual_at')::timestamptz; cur := t->>'currency';
    -- the canonical allocations decide the digest: another order or spelling is the same payment
    digest := api._payload_hash(jsonb_build_object('tender', t, 'basis', (SELECT jsonb_object_agg(e.key, lower(e.value)) FROM jsonb_each_text(b) e),
                'policy_version_id', p_policy_version,
                'allocations', (SELECT jsonb_agg(e - 'n' ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e)));

    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PAYMENT_NOT_ADMITTED: supplier payments are posted only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the occurrence, the bank account, the ledger accounts in id order, then inside the plan the open items in id
    -- order. What many payments share comes before what few share, so a second payment waits holding no bill.
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));

    -- ---------------------------------------------------------- idempotent replay on the occurrence, before any other read
    SELECT x.id, x.amount, x.basis_digest INTO old FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.occurrence_id = p_occurrence AND x.tender_slot = 'pay.tender';
    IF FOUND THEN
        IF old.basis_digest IS DISTINCT FROM digest THEN RAISE EXCEPTION 'supplier_payment_effect_conflict' USING ERRCODE='23505'; END IF;
        eff := api._payment_effects(p_tenant, p_occurrence, old.id);
        SELECT sum((e->>'amount')::numeric) INTO rest FROM jsonb_array_elements(eff->'allocations') e;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN eff || jsonb_build_object('tender_id', old.id, 'state', 'RECORDED',
                                  'totals', jsonb_build_object('tender', trim_scale(old.amount)::text, 'allocated', trim_scale(rest)::text, 'unallocated', trim_scale(old.amount - rest)::text),
                                  'payload_hash', digest, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the payment, decided by the plan under its locks
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||(t->>'bank_account_id'), 0));
    FOR k IN SELECT DISTINCT lower(x.value) FROM jsonb_each_text(b) x WHERE x.key IN ('bank_ledger_account_id','advance_account_id') ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||k, 0));
    END LOOP;
    plan := api._plan_supplier_payment(p_tenant, p_tender, p_allocations);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);                      -- the plan hands the caller's context back
    ent := (plan->>'entity_id')::uuid; rest := (plan->'totals'->>'unallocated')::numeric;
    IF (rest > 0) <> (b ? 'advance_account_id') THEN RAISE EXCEPTION 'supplier_payment_basis_mismatch' USING ERRCODE='23514'; END IF;
    SELECT x.key INTO k FROM jsonb_each_text(b) x
     WHERE x.key IN ('bank_ledger_account_id','advance_account_id')
       AND (NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = x.value::uuid AND c.entity_id = ent AND c.state = 'ACTIVE' AND c.account_kind = 'ASSET')
            OR (x.key = 'advance_account_id' AND x.value::uuid = (b->>'bank_ledger_account_id')::uuid))
     ORDER BY (x.key = 'advance_account_id') LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_payment_account_invalid' USING ERRCODE='23514', DETAIL=k; END IF;
    -- one use per ledger account: every tender of a bank account names the same one, so any earlier tender answers for all of them
    SELECT x.bank_ledger_account_id INTO led FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = (t->>'bank_account_id')::uuid LIMIT 1;
    IF led <> (b->>'bank_ledger_account_id')::uuid THEN RAISE EXCEPTION 'supplier_payment_bank_ledger_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_ledger_account_id = (b->>'bank_ledger_account_id')::uuid)
       AND EXISTS (SELECT FROM fin.journal_line x JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.journal_line_id = x.id
                    WHERE x.tenant_id = p_tenant AND x.account_id = (b->>'bank_ledger_account_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_account_invalid' USING ERRCODE='23514', DETAIL='bank_ledger_account_id'; END IF;
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_ledger_account_id = (b->>'advance_account_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_account_invalid' USING ERRCODE='23514', DETAIL='advance_account_id'; END IF;
    IF rest > 0 AND NOT EXISTS (SELECT FROM org.site s JOIN org.business_entity be ON be.tenant_id = p_tenant AND be.business_id = s.business_id AND be.entity_id = ent AND be.association_period @> paid_at
                                 WHERE s.tenant_id = p_tenant AND s.id = (b->>'site_id')::uuid AND s.business_id = (b->>'business_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_scope_mismatch' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- write: the tender, then per bill its journal, the allocations, then the advance
    at := clock_timestamp();
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,attempt_id,occurrence_id,tender_slot,amount,currency,kind,bank_account_id,party_id,direction,actual_at,external_ref,evidence_id,bank_ledger_account_id,basis_digest)
      VALUES (tid,p_tenant,1,at,at,NULL,p_occurrence,'pay.tender',(t->>'amount')::numeric,cur,'MANUAL_BANK',(t->>'bank_account_id')::uuid,(t->>'party_id')::uuid,t->>'direction',paid_at,
              t->>'external_ref',(t->>'evidence_id')::uuid,(b->>'bank_ledger_account_id')::uuid,digest);
    PERFORM api._post_payment_effects(p_tenant, ent, p_occurrence, p_policy_version, tid, (t->>'party_id')::uuid, cur, paid_at, at, b->>'bank_ledger_account_id', plan->'allocations', rest, b);
    eff := api._payment_effects(p_tenant, p_occurrence, tid);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN eff || jsonb_build_object('tender_id', tid, 'state', 'RECORDED', 'totals', plan->'totals', 'payload_hash', digest, 'replayed', false);
END $$;

-- the effects of a payment under its tender, whatever it was paid from (runs inside a writer, under its flag): per bill, in id order, its
-- journal Dr payable / Cr p_money_account at the bill's own business and site, then all allocations; the remainder at once as the supplier's
-- advance at p_basis {advance_account_id, business_id, site_id}
CREATE FUNCTION api._post_payment_effects(p_tenant uuid, p_entity uuid, p_occurrence uuid, p_policy_version uuid, p_tender uuid, p_party uuid, p_currency text, p_paid_at timestamptz,
                                          p_at timestamptz, p_money_account text, p_bills jsonb, p_rest numeric, p_basis jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE a jsonb; jid uuid;
BEGIN
    FOR a IN SELECT e FROM jsonb_array_elements(p_bills) e ORDER BY (e->>'open_item_id') COLLATE "C" LOOP
        PERFORM api._post_native_journal(p_tenant, p_entity, p_occurrence, 'FIN_JOURNAL', 'pay.allocation:'||(a->>'open_item_id'), p_policy_version, p_paid_at,
                  api._w3_two_lines(a->>'payable_account_id', p_money_account, a->>'business_id', a->>'site_id', a->>'amount', p_currency), NULL);
    END LOOP;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      SELECT gen_random_uuid(),p_tenant,1,p_at,p_at,(e->>'open_item_id')::uuid,p_occurrence,'pay.allocation:'||(e->>'open_item_id'),(e->>'amount')::numeric,NULL,p_tender
        FROM jsonb_array_elements(p_bills) e ORDER BY (e->>'open_item_id') COLLATE "C";
    IF p_rest > 0 THEN
        jid := api._post_native_journal(p_tenant, p_entity, p_occurrence, 'FIN_JOURNAL', 'pay.advance', p_policy_version, p_paid_at,
                 api._w3_two_lines(p_basis->>'advance_account_id', p_money_account, p_basis->>'business_id', p_basis->>'site_id', trim_scale(p_rest)::text, p_currency), NULL);
        PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
        PERFORM api._w3_advance_item(p_tenant, p_entity, p_party, jid, p_paid_at, p_at);
    END IF;
END $$;
-- those effects as stored: the first answer and a replay read the same rows
CREATE FUNCTION api._payment_effects(p_tenant uuid, p_occurrence uuid, p_tender uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object(
        -- each journal by its own key, one lookup per allocation: a payment of many bills is read in linear time
        'allocations', (SELECT jsonb_agg(jsonb_build_object('allocation_id', o.id, 'open_item_id', o.open_item_id, 'amount', trim_scale(o.amount)::text, 'journal_id',
                                (SELECT j.id FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = i.entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = o.allocation_slot))
                                ORDER BY o.open_item_id)
                          FROM fin.open_item_allocation o CROSS JOIN LATERAL (SELECT x.entity_id FROM fin.open_item x WHERE x.tenant_id = p_tenant AND x.id = o.open_item_id OFFSET 0) i
                         WHERE o.tenant_id = p_tenant AND o.occurrence_id = p_occurrence AND o.tender_id = p_tender AND o.original_allocation_id IS NULL),
        'advance', (SELECT jsonb_build_object('open_item_id', i.id, 'journal_id', j.id, 'amount', trim_scale(i.original_amount)::text)
                      FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id
                      JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.journal_line_id = x.id
                     WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'pay.advance'))
$$;

-- one balanced pair: debit account, credit account, the same business, site and amount
CREATE FUNCTION api._w3_two_lines(p_debit text, p_credit text, p_business text, p_site text, p_amount text, p_currency text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_array(
        jsonb_build_object('account_id', p_debit, 'business_id', p_business, 'site_id', p_site, 'side', 'DEBIT', 'transaction_amount', p_amount, 'currency', p_currency, 'fx_rate', '1'),
        jsonb_build_object('account_id', p_credit, 'business_id', p_business, 'site_id', p_site, 'side', 'CREDIT', 'transaction_amount', p_amount, 'currency', p_currency, 'fx_rate', '1'))
$$;

-- the supplier's advance on the debit line of an advance journal; due at once (runs inside a writer, under its flag)
CREATE FUNCTION api._w3_advance_item(p_tenant uuid, p_entity uuid, p_party uuid, p_journal uuid, p_posted_at timestamptz, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE oid uuid := gen_random_uuid(); amt numeric;
BEGIN
    INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
      SELECT oid,p_tenant,1,p_at,p_at,p_entity,p_party,x.id,(p_posted_at AT TIME ZONE 'UTC')::date,x.transaction_amount,x.currency,'OPEN'
        FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = p_journal AND x.debit_base > 0
      RETURNING original_amount INTO STRICT amt;
    RETURN jsonb_build_object('open_item_id', oid, 'journal_id', p_journal, 'amount', trim_scale(amt)::text);
END $$;

-- ---------------------------------------------------------------- 6. the reversal of one allocation
-- p_request: the C-263 request. p_basis: {advance_account_id}.
-- Result: {allocation_id (the reversal), original_allocation_id, open_item_id, amount, state 'REVERSED', reversal_journal_id, advance
--   {open_item_id, journal_id, amount}, payload_hash, replayed}.
-- Refusals, in this order: 23514 allocation_reversal_post_invalid, 23514 allocation_reversal_request_invalid; under the occurrence lock the
--   stored result, or 23505 allocation_reversal_effect_conflict; 55000 HELD: PAYMENT_TENDER_LINE_HELD; 23503 allocation_reversal_original_unknown,
--   23514 allocation_reversal_of_reversal, 23505 allocation_reversal_already_reversed, 23514 allocation_reversal_currency_mismatch, 23514
--   allocation_reversal_above_original, 55000 HELD: PAYMENT_PARTIAL_REVERSAL_HELD; 23503 allocation_reversal_evidence_unknown; 23514
--   allocation_reversal_in_future, 23514 allocation_reversal_before_original; 23514 allocation_reversal_account_invalid; then the 113 engine's.
CREATE FUNCTION api._reverse_supplier_payment_allocation(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_posted_at timestamptz, p_request jsonb, p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true);
        q jsonb; digest text; slot text; o record; j0 record; ln record; rj uuid; aj uuid; aid uuid := gen_random_uuid(); at timestamptz; adv jsonb; acct uuid;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_posted_at IS NULL OR NOT isfinite(p_posted_at) OR p_basis IS NULL OR jsonb_typeof(p_basis) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(p_basis) x WHERE x <> 'advance_account_id') OR api._w3_field_fault(p_basis, 'advance_account_id', 'uuid') IS NOT NULL THEN
        RAISE EXCEPTION 'allocation_reversal_post_invalid' USING ERRCODE='23514'; END IF;
    q := api._allocation_reversal_request(p_request); acct := (p_basis->>'advance_account_id')::uuid;
    digest := api._payload_hash(jsonb_build_object('request', q, 'advance_account_id', acct, 'policy_version_id', p_policy_version,
                                                   'posted_at', to_char(p_posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')));
    slot := 'pay.allocation_reversal:' || digest;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PAYMENT_NOT_ADMITTED: supplier payments are posted only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));

    SELECT r.id, r.open_item_id, r.amount, r.original_allocation_id, r.allocation_slot INTO o FROM fin.open_item_allocation r
     WHERE r.tenant_id = p_tenant AND r.occurrence_id = p_occurrence AND r.original_allocation_id IS NOT NULL;
    IF FOUND THEN
        IF o.allocation_slot <> slot THEN RAISE EXCEPTION 'allocation_reversal_effect_conflict' USING ERRCODE='23505'; END IF;
        SELECT j.id INTO rj FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = slot;
        SELECT jsonb_build_object('open_item_id', i.id, 'journal_id', j.id, 'amount', trim_scale(i.original_amount)::text) INTO adv
          FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.journal_line_id = x.id
         WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'pay.advance:' || digest;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('allocation_id', o.id, 'original_allocation_id', o.original_allocation_id, 'open_item_id', o.open_item_id, 'amount', trim_scale(o.amount)::text,
                                  'state', 'REVERSED', 'reversal_journal_id', rj, 'advance', adv, 'payload_hash', digest, 'replayed', true);
    END IF;
    IF q->>'allocation_kind' <> 'FIN_OPEN_ITEM' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_TENDER_LINE_HELD: a PAY_TENDER_LINE belongs to a customer order (B05); re-entry its writer' USING ERRCODE='55000'; END IF;

    SELECT x.id, x.open_item_id, x.occurrence_id, x.allocation_slot, x.amount, x.original_allocation_id, x.tender_id, i.currency, i.entity_id, i.party_id INTO o
      FROM fin.open_item_allocation x JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.id = x.open_item_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'allocation_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'allocation_reversal_original_unknown' USING ERRCODE='23503'; END IF;
    IF o.original_allocation_id IS NOT NULL THEN RAISE EXCEPTION 'allocation_reversal_of_reversal' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||acct::text, 0));   -- before the bill, as in a payment
    -- the open item's own lock (087): the first of two reversals decides, and a payment of the same bill waits
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||o.open_item_id::text, 0));
    IF EXISTS (SELECT FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.original_allocation_id = o.id) THEN
        RAISE EXCEPTION 'allocation_reversal_already_reversed' USING ERRCODE='23505'; END IF;
    IF o.currency <> q->>'currency' THEN RAISE EXCEPTION 'allocation_reversal_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF (q->>'reversal_amount')::numeric > o.amount THEN RAISE EXCEPTION 'allocation_reversal_above_original' USING ERRCODE='23514'; END IF;
    IF (q->>'reversal_amount')::numeric < o.amount THEN
        RAISE EXCEPTION 'HELD: PAYMENT_PARTIAL_REVERSAL_HELD: a part of an allocation cannot be reversed by link (a link mirrors a whole journal); reverse it whole and allocate again; re-entry a control ruling on partial reversal'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'allocation_reversal_evidence_unknown' USING ERRCODE='23503'; END IF;
    SELECT j.id, j.posted_at INTO STRICT j0 FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = o.entity_id AND j.occurrence_id = o.occurrence_id
       AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = o.allocation_slot;
    IF p_posted_at > clock_timestamp() THEN RAISE EXCEPTION 'allocation_reversal_in_future' USING ERRCODE='23514'; END IF;
    IF p_posted_at < j0.posted_at THEN RAISE EXCEPTION 'allocation_reversal_before_original' USING ERRCODE='23514'; END IF;
    SELECT x.account_id AS bank, x.business_id, x.site_id INTO STRICT ln FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = j0.id AND x.credit_base > 0;
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_ledger_account_id = acct)      -- this bank's account, or another's
       OR NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = acct AND c.entity_id = o.entity_id AND c.state = 'ACTIVE' AND c.account_kind = 'ASSET') THEN
        RAISE EXCEPTION 'allocation_reversal_account_invalid' USING ERRCODE='23514'; END IF;

    at := clock_timestamp();
    rj := api._post_native_journal(p_tenant, o.entity_id, p_occurrence, 'FIN_JOURNAL', slot, p_policy_version, p_posted_at, NULL, j0.id);
    aj := api._post_native_journal(p_tenant, o.entity_id, p_occurrence, 'FIN_JOURNAL', 'pay.advance:' || digest, p_policy_version, p_posted_at,
            api._w3_two_lines(acct::text, ln.bank::text, ln.business_id::text, ln.site_id::text, trim_scale(o.amount)::text, o.currency), NULL);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      VALUES (aid,p_tenant,1,at,at,o.open_item_id,p_occurrence,slot,o.amount,o.id,o.tender_id);
    adv := api._w3_advance_item(p_tenant, o.entity_id, o.party_id, aj, p_posted_at, at);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('allocation_id', aid, 'original_allocation_id', o.id, 'open_item_id', o.open_item_id, 'amount', trim_scale(o.amount)::text,
                              'state', 'REVERSED', 'reversal_journal_id', rj, 'advance', adv, 'payload_hash', digest, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 7. ownership: private, definer only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_w3_field_fault','_bank_tender_request','_open_item_allocation_request','_allocation_reversal_request','_open_item_position','_plan_supplier_payment',
                    '_post_supplier_payment','_payment_allocation_list','_plan_payment_allocations','_post_payment_effects','_payment_effects','_w3_two_lines','_w3_advance_item','_reverse_supplier_payment_allocation') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION pay.guard_w3_payment_writer_insert(), pay.check_w3_allocation_tender() FROM PUBLIC;
