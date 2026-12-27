-- 265 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2, C10-PURCHASE): C-329 ReverseSupplierPayment, a whole payment to a supplier taken back.
-- Sources: Center K-213, ruled 2026-12-27 (the number C-329; always a second person; two cases told apart; "written wrong" at a bank on synthetic data only, before real use only against a bank
--   statement); K-145 (1), H-20.3 (by link, never an edit); 144 (what a payment writes), 149 (a payment's advances), 248 (C-263), 211 and 212 (the same for a running cost), 150 (the drawer).
--
-- C-263 corrects the bill, not the payment: 10000 written for a payment of 1000, or a transfer the bank sent back, stayed in the books as the supplier's advance.
-- 1. WHOLE, ONCE, AND ONLY WHEN FREE. Every bill is taken off the payment first (C-263), so that all of it is a free advance. Then each journal of that advance gets its linked opposite. A part
--    of a payment stays out (K-213 (7)). An advance used for a later bill (C-202) cannot be set free yet (248), so such a payment is refused here.
-- 2. TWO CASES, named in the request (`case`):
--    MONEY_BACK: the money came back to where it was paid from. A bank: bank_evidence_id, the bank's own document of money that came in (BANK_RETURN_ADVICE, 211), for the same account, amount
--      and currency; the books take the bank's date, held when a bill was taken off (C-263, dated that day) in a later
--      period than the bank's date: the earlier month would keep the opposite of an advance that it does not have. A drawer: custodian_id, whose running drawer of the same shop gets the money, now.
--    WRITTEN_WRONG: the money never moved like that. evidence_id names the payment's own paper, any other is refused; dated now. At a bank no money is written, because none moved. In a drawer
--      the cash is put back on record, only while the drawer that "paid" is still running: once it is closed, its count has already shown the difference and somebody has approved it (150).
--      At a bank nothing outside these books proves this case until a bank statement does (C-233, C-234): that is why it is for synthetic data only, and it is no option (K-213 (5)).
-- 3. AFTER WRITTEN_WRONG THE RIGHT PAYMENT IS WRITTEN AS A NEW ONE, and at a bank it bears the same reference, because there was one transfer. So the reference of a payment that was written wrong
--    is free again: pay.tender gets reference_no, set by a trigger, which counts how often the reference was written; it is 1 unless every earlier one was written wrong. After MONEY_BACK the
--    reference stays used: that transfer did happen. In cash the right payment keeps its true moment too: the cash of a payment written wrong never left the drawer, so it is left out where a drawer is
--    asked what it held (150), and the same drawer, supplier, amount and moment may be written once more, with a new voucher.
-- 4. WHERE AND WHO. The right ReverseSupplierPayment at the legal entity of the payment. A payment that does not exist, one to a customer and a running cost are refused in the words of a missing
--    right. A second person, always; a vote does not count when it is of the one who recorded the payment, who registered its paper or the bank's document, whose drawer paid or whose gets the money.
-- The money that came in is a tender of its own without a party: it is no customer's money. The row pay.supplier_payment_reversal says whose payment came back and why.
-- Not here: a part of a payment, another currency, money of a bank payment that comes back as cash or the other way round, a drawer of another shop for a shop that closed (212 for a cost).
-- The bank's return of a running cost still counts a reference written wrong as used (212): it refuses, nothing is written twice.
-- The page's side is not here. C10-CONNECT: api.ui_b04_effect_basis, api._ui_involved, api.ui_paid_bills (still says that the advance waits for a bill), api.ui_supplier_report (shows the payment without a word
--   that it was taken back), api._ui_bank_returns. C10-SALES: api.ui_shop_day calls the cash that came back a customer's, so its drawers and its sales seem to disagree. They go with this file or before it.
-- Lock order: the key, the payment, the bank account or the one cashier, the open items in id order. 144, 149, 151 and 248 take their own of these in the same order.
-- K-3: replaces api._plan_supplier_payment and api._manual_bank_tender_plan (168), api._operating_expense_plan (199), api._cash_shift_lowest (150) and api._supplier_in_cash_plan (C-328), one place each (3),
--   and two constraints of pay.tender, each checked by hash first; signature, owner, ACL kept.
-- Renumbering: the file name, the marks and the '265' of the registry rows, and two places in b04/design/S8.json (what writes pay.tender). Tests: tests/b04-pay-reverse-payment-postgres.mjs (receipt key b04_prp_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._advance_items(uuid,uuid)') IS NULL OR to_regprocedure('api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL OR to_regprocedure('ops.bank_return_advice_schema()') IS NULL
       OR to_regprocedure('api.pay_supplier_in_cash(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION '265 requires 149, 168, 211 and C-328' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES
            ('api._plan_supplier_payment(uuid,jsonb,jsonb)','650549c48f3b95a3faf7bb05ec6adabc53267767799fa2ec5df27e1031fc94ea'),
            ('api._operating_expense_plan(uuid,jsonb)','514ffaf1c97e242d1566545d1f9e0f5e96bb5aa80af6ecf364914c28a3d4f41e'),
            ('api._manual_bank_tender_plan(uuid,jsonb)','83151e70afc43c88591f93c09c01c6442898c292794cec5048031c20bacfbe2b'),
            ('api._cash_shift_lowest(uuid,uuid,timestamptz)','61cda045412f0a0e3ea5444e468f498c37f164e9f0c01f0064ba67602e70ebd5'),
            ('api._supplier_in_cash_plan(uuid,jsonb)','fb53fb3f555ec4941e221d2104bb694fea4a7b9e200732bdeb1b5cc58fa222c1')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '265 requires 150, 168, 199 and C-328: an installed body differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(string_agg(pg_get_constraintdef(c.oid), '|' ORDER BY c.conname),'UTF8')),'hex') FROM pg_constraint c
         WHERE c.conrelid = 'pay.tender'::regclass AND c.conname IN ('tender_facts_of_one_source','tender_bank_reference_once')) IS DISTINCT FROM '4845869c1f4296bdfdadca56890318e22774241bb6727f17f82a3a90886e52fe' THEN
        RAISE EXCEPTION '265: a rule of the tender differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE pay.supplier_payment_reversal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    occurrence_id uuid NOT NULL,
    payment_tender_id uuid NOT NULL,                                        -- the payment that is taken back
    reversal_case text NOT NULL CHECK (reversal_case IN ('MONEY_BACK','WRITTEN_WRONG')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    amount numeric(38,8) NOT NULL CHECK (amount > 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    tender_id uuid,                                                         -- the money that came in; none when a bank payment was written wrong
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    approver_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    basis_digest char(64) NOT NULL CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT supplier_payment_reversal_other_approver CHECK (approver_id <> actor_id),
    CONSTRAINT supplier_payment_reversal_money_came CHECK (reversal_case <> 'MONEY_BACK' OR tender_id IS NOT NULL),
    UNIQUE (tenant_id, id),
    CONSTRAINT supplier_payment_reversal_occurrence_once UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT supplier_payment_reversal_payment_once UNIQUE (tenant_id, payment_tender_id),
    CONSTRAINT supplier_payment_reversal_tender_once UNIQUE (tenant_id, tender_id),
    UNIQUE (tenant_id, tender_id, id),                                      -- a tender names the reversal that names it
    CONSTRAINT supplier_payment_reversal_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT supplier_payment_reversal_payment_tender_id_fkey FOREIGN KEY (tenant_id, payment_tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT supplier_payment_reversal_tender_id_fkey FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX supplier_payment_reversal_actor_id_idx ON pay.supplier_payment_reversal(actor_id);
CREATE INDEX supplier_payment_reversal_approver_id_idx ON pay.supplier_payment_reversal(approver_id);

-- the money that came in: the shape of the money of a taken back expense (172, 211), and exactly one of the two reversals
ALTER TABLE pay.tender DROP CONSTRAINT tender_facts_of_one_source, DROP CONSTRAINT tender_bank_reference_once,
    ADD COLUMN supplier_reversal_id uuid,
    ADD COLUMN reference_no smallint NOT NULL DEFAULT 1 CONSTRAINT tender_reference_no_check CHECK (reference_no = 1 OR (reference_no > 1 AND external_ref IS NOT NULL)),
    ADD CONSTRAINT tender_bank_reference_once UNIQUE (tenant_id, bank_account_id, external_ref, reference_no),
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL AND num_nonnulls(expense_reversal_id, supplier_reversal_id) = 1 THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5
             AND num_nonnulls(party_id, expense_account_id, cash_shift_id, actor_id, approver_id, refund_of_allocation_id, refund_of_advance_id) = 0
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5
             AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id, supplier_reversal_id, refund_of_allocation_id, refund_of_advance_id) = 0
        WHEN cash_shift_id IS NOT NULL AND num_nonnulls(expense_reversal_id, supplier_reversal_id) = 1 THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, actor_id, approver_id) = 4
             AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id, refund_of_allocation_id, refund_of_advance_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, actor_id) = 3 AND num_nonnulls(external_ref, bank_ledger_account_id, expense_reversal_id, supplier_reversal_id) = 0
             AND CASE direction WHEN 'OUTFLOW' THEN approver_id IS NOT NULL AND CASE num_nonnulls(refund_of_allocation_id, refund_of_advance_id)
                                         WHEN 0 THEN evidence_id IS NOT NULL WHEN 1 THEN party_id IS NOT NULL AND expense_account_id IS NULL ELSE false END
                                ELSE party_id IS NOT NULL AND num_nonnulls(approver_id, refund_of_allocation_id, refund_of_advance_id) = 0 END
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id,
                expense_reversal_id, supplier_reversal_id, refund_of_allocation_id, refund_of_advance_id) = 0 END),
    ADD CONSTRAINT tender_has_its_supplier_reversal FOREIGN KEY (tenant_id, id, supplier_reversal_id) REFERENCES pay.supplier_payment_reversal(tenant_id, tender_id, id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX tender_supplier_reversal_once ON pay.tender(tenant_id, supplier_reversal_id);
CREATE INDEX tender_has_its_supplier_reversal_idx ON pay.tender(tenant_id, id, supplier_reversal_id);

-- a bank reference is used by every tender that bears it, except one that was written wrong and taken back: that transfer never happened like that
CREATE FUNCTION pay.bank_reference_in_use(p_tenant uuid, p_bank_account uuid, p_reference text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.bank_account_id = p_bank_account AND t.external_ref = p_reference
                      AND NOT EXISTS (SELECT FROM pay.supplier_payment_reversal r WHERE r.tenant_id = t.tenant_id AND r.payment_tender_id = t.id AND r.reversal_case = 'WRITTEN_WRONG'))
$$;
-- how often this reference was written. Whoever writes the tender does not choose it; while the reference is in use it stays 1 and the unique key refuses the row, as before
CREATE FUNCTION pay.number_bank_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||NEW.tenant_id::text||':'||NEW.bank_account_id::text, 0));
    NEW.reference_no := 1;
    IF NOT pay.bank_reference_in_use(NEW.tenant_id, NEW.bank_account_id, NEW.external_ref) THEN
        SELECT count(*) + 1 INTO NEW.reference_no FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.bank_account_id = NEW.bank_account_id AND t.external_ref = NEW.external_ref; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER number_bank_reference BEFORE INSERT ON pay.tender FOR EACH ROW WHEN (NEW.bank_account_id IS NOT NULL AND NEW.external_ref IS NOT NULL) EXECUTE FUNCTION pay.number_bank_reference();

-- the reversal against what it says was written, whoever writes it. Of the approver it knows only that they did not ask and did not record the payment; the command knows the rest.
CREATE FUNCTION pay.check_supplier_payment_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE p record; m record; a record;
BEGIN
    SELECT t.*, o.actor_id AS recorded_by, s.site_id INTO p FROM pay.tender t JOIN ops.occurrence o ON o.tenant_id = t.tenant_id AND o.id = t.occurrence_id
      LEFT JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.payment_tender_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    IF p.direction IS DISTINCT FROM 'OUTFLOW' OR p.party_id IS NULL OR num_nonnulls(p.expense_account_id, p.refund_of_allocation_id, p.refund_of_advance_id) <> 0
       OR p.amount <> NEW.amount OR p.currency <> NEW.currency OR NEW.actual_at < p.actual_at OR NEW.approver_id = p.recorded_by THEN
        RAISE EXCEPTION 'supplier_payment_reversal_payment_mismatch' USING ERRCODE='23514'; END IF;
    -- all of it was a free advance, and each journal of that advance has its opposite in this very step
    SELECT coalesce(sum(i.original_amount), 0) AS free, bool_and(EXISTS (SELECT FROM fin.journal r WHERE r.tenant_id = NEW.tenant_id AND r.original_journal_id = l.journal_id AND r.occurrence_id = NEW.occurrence_id
                                                                            AND r.posted_at = NEW.actual_at AND r.effect_slot = 'pay.supplier_payment_reversal:'||i.id::text)) AS opposed,
           bool_or((SELECT coalesce(sum(CASE WHEN x.original_allocation_id IS NULL THEN x.amount ELSE -x.amount END), 0) FROM fin.open_item_allocation x WHERE x.tenant_id = NEW.tenant_id AND x.open_item_id = i.id) <> 0) AS used
      INTO a FROM api._advance_items(NEW.tenant_id, NEW.payment_tender_id) v JOIN fin.open_item i ON i.tenant_id = NEW.tenant_id AND i.id = v.open_item_id
      JOIN fin.journal_line l ON l.tenant_id = NEW.tenant_id AND l.id = i.journal_line_id;
    IF a.free <> NEW.amount OR a.opposed IS NOT TRUE OR a.used IS NOT FALSE THEN RAISE EXCEPTION 'supplier_payment_reversal_journal_mismatch' USING ERRCODE='23514'; END IF;
    IF (NEW.reversal_case = 'WRITTEN_WRONG' AND p.bank_account_id IS NOT NULL) <> (NEW.tender_id IS NULL) THEN RAISE EXCEPTION 'supplier_payment_reversal_tender_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.tender_id IS NOT NULL THEN
        SELECT t.*, s.site_id, s.cash_ledger_account_id INTO m FROM pay.tender t LEFT JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id;
        IF (m.occurrence_id = NEW.occurrence_id AND m.supplier_reversal_id = NEW.id AND m.direction = 'INFLOW' AND m.amount = NEW.amount AND m.currency = NEW.currency AND m.actual_at = NEW.actual_at
            AND m.bank_account_id IS NOT DISTINCT FROM p.bank_account_id AND m.bank_ledger_account_id IS NOT DISTINCT FROM p.bank_ledger_account_id AND m.site_id IS NOT DISTINCT FROM p.site_id
            AND (NEW.reversal_case = 'MONEY_BACK' OR m.cash_shift_id = p.cash_shift_id)
            AND (p.cash_shift_id IS NULL OR m.cash_ledger_account_id = (SELECT s.cash_ledger_account_id FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.id = p.cash_shift_id))) IS NOT TRUE THEN
            RAISE EXCEPTION 'supplier_payment_reversal_tender_mismatch' USING ERRCODE='23514'; END IF; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.bank_reference_in_use(uuid,uuid,text), pay.number_bank_reference(), pay.check_supplier_payment_reversal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.bank_reference_in_use(uuid,uuid,text) TO c10_definer;
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON pay.supplier_payment_reversal FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S3', '');
CREATE TRIGGER check_supplier_payment_reversal BEFORE INSERT ON pay.supplier_payment_reversal FOR EACH ROW EXECUTE FUNCTION pay.check_supplier_payment_reversal();
CREATE TRIGGER preserve_b04_supplier_payment_reversal_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pay.supplier_payment_reversal FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pay.supplier_payment_reversal ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pay.supplier_payment_reversal FROM PUBLIC;
GRANT SELECT, INSERT ON pay.supplier_payment_reversal TO c10_definer;
CREATE POLICY c10_definer_select ON pay.supplier_payment_reversal FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON pay.supplier_payment_reversal FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);

-- ---------------------------------------------------------------- 2. the bodies that must know that a payment was written wrong; only the lines marked 265 are new
-- the two plans that ask whether a bank reference was used (168, 199)
CREATE OR REPLACE FUNCTION api._plan_supplier_payment(p_tenant uuid, p_tender jsonb, p_allocations jsonb) RETURNS jsonb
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
    IF pay.bank_reference_in_use(p_tenant, ba.id, t->>'external_ref') THEN                   -- 265: free again when what used it was written wrong
        RAISE EXCEPTION 'supplier_payment_duplicate_reference' USING ERRCODE='23505'; END IF;
    outs := api._plan_payment_allocations(p_tenant, ba.entity_id, (t->>'party_id')::uuid, t->>'currency', (t->>'actual_at')::timestamptz, al);
    SELECT coalesce(sum((e->>'amount')::numeric), 0) INTO total FROM jsonb_array_elements(outs) e;
    IF total > tender_amt THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;

    SELECT f.id, f.state INTO fp FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ba.entity_id
       AND ((t->>'actual_at')::timestamptz AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object(
        'tender', t, 'entity_id', ba.entity_id, 'allocations', outs,
        'totals', jsonb_build_object('tender', trim_scale(tender_amt)::text, 'allocated', trim_scale(total)::text, 'unallocated', trim_scale(tender_amt - total)::text),
        'per_site', (SELECT coalesce(jsonb_agg(jsonb_build_object('payable_account_id', g.acct, 'business_id', g.biz, 'site_id', g.site, 'amount', trim_scale(g.amount)::text)
                                      ORDER BY g.acct, g.biz, g.site), '[]'::jsonb)
                       FROM (SELECT e->>'payable_account_id' acct, e->>'business_id' biz, e->>'site_id' site, sum((e->>'amount')::numeric) amount
                               FROM jsonb_array_elements(outs) e GROUP BY 1, 2, 3) g),
        'payload_hash', api._payload_hash(jsonb_build_object('tender', t, 'allocations',
                           (SELECT jsonb_agg(jsonb_build_object('open_item_id', e->>'open_item_id', 'amount', e->>'amount') ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e))),
        -- facts a posting writer needs; none of them is a decision of this function
        'posting_facts', jsonb_build_object('entity_base_currency', ent.base_currency, 'fx_required', false,
                                            'period_at_actual_at', CASE WHEN fp.id IS NULL THEN NULL ELSE jsonb_build_object('id', fp.id, 'state', fp.state) END));
END $$;
CREATE OR REPLACE FUNCTION api._operating_expense_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; src text := p_q->>'paid_from'; spent_at timestamptz := (p_q->>'actual_at')::timestamptz; st record; ev record; doc jsonb; k text; acc record;
        credit uuid; sid uuid; pos jsonb; ba record; bank_by uuid; t jsonb; nobody uuid := '00000000-0000-4000-8000-000000000000'; plan jsonb; words text := api._payload_hash(p_q - 'evidence_id');
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT x.business_id, le.id AS entity_id, le.base_currency INTO st FROM org.site x
      JOIN org.business_entity be ON be.tenant_id = x.tenant_id AND be.business_id = x.business_id AND be.association_period @> spent_at
      JOIN org.legal_entity le ON le.tenant_id = be.tenant_id AND le.id = be.entity_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'site_id')::uuid AND x.effective_from <= spent_at;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_site_unknown' USING ERRCODE='23503'; END IF;
    IF st.base_currency <> q->>'currency' THEN
        RAISE EXCEPTION 'HELD: EXPENSE_CURRENCY_HELD: an expense is recorded in the base currency of the shop''s legal entity only; re-entry the exchange rate rule' USING ERRCODE='55000'; END IF;
    IF spent_at > clock_timestamp() THEN RAISE EXCEPTION 'expense_in_future' USING ERRCODE='23514'; END IF;
    IF (q->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'expense_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = st.entity_id AND f.state <> 'CLOSED' AND (spent_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'expense_period_closed' USING ERRCODE='23514'; END IF;

    -- 199, K-167 (9): the shop was paused when the money was spent; asked before the locks of the expense
    IF org.site_state(p_tenant, (q->>'site_id')::uuid, spent_at) = 'PAUSED' THEN
        PERFORM api._option_on(p_tenant, st.entity_id, st.business_id, 'pay.expense_of_paused_shop', clock_timestamp());   -- waits for a change; the time of the answer is taken after it
        IF NOT api._option_on(p_tenant, st.entity_id, st.business_id, 'pay.expense_of_paused_shop', clock_timestamp()) THEN
            RAISE EXCEPTION 'expense_shop_paused' USING ERRCODE='23514'; END IF;
    END IF;

    -- the voucher, registered at this shop, says the same expense and proves no other one
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_voucher:'||p_tenant::text||':'||words, 0));
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb AS doc, p.origin_actor_id AS registrar INTO ev FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
      JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE' AND r.site_id = (q->>'site_id')::uuid
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'EXPENSE_VOUCHER';
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._operating_expense_request(ev.doc->'request' || jsonb_build_object('evidence_id', q->'evidence_id'));
    SELECT x INTO k FROM jsonb_object_keys(doc || q) x WHERE doc->x IS DISTINCT FROM q->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'expense_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF EXISTS (SELECT FROM fin.expense_voucher v WHERE v.tenant_id = p_tenant AND (v.request_digest = words OR v.evidence_id = (q->>'evidence_id')::uuid)) THEN RAISE EXCEPTION 'expense_voucher_used' USING ERRCODE='23505'; END IF;
    IF q->>'party_id' IS NOT NULL AND NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (q->>'party_id')::uuid AND p.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'expense_party_unknown' USING ERRCODE='23503'; END IF;

    IF src = 'CASH' THEN PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0)); END IF;
    -- the expense account; under the role lock, so that it does not get a role meanwhile
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('fin.account_role:'||p_tenant::text||':'||st.entity_id::text, 0));
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = (q->>'expense_account_id')::uuid AND a.entity_id = st.entity_id AND a.account_kind = 'EXPENSE' AND a.state = 'ACTIVE'
                      AND (a.currency IS NULL OR a.currency = st.base_currency)) THEN
        RAISE EXCEPTION 'expense_account_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id = p_tenant AND x.account_id = (q->>'expense_account_id')::uuid) THEN
        RAISE EXCEPTION 'expense_account_has_role' USING ERRCODE='23514'; END IF;

    -- where the money came from
    IF src = 'CASH' THEN                                                             -- under the custodian's lock, taken above
        IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'expense_custodian_unknown' USING ERRCODE='23503'; END IF;
        SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid
           AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_no_shift' USING ERRCODE='23503'; END IF;
        pos := api._cash_shift_position(p_tenant, sid);
        IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'expense_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF spent_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'expense_before_last_event' USING ERRCODE='23514'; END IF;
        IF (q->>'amount')::numeric > api._cash_shift_lowest(p_tenant, sid, spent_at) THEN RAISE EXCEPTION 'expense_not_enough_cash' USING ERRCODE='23514'; END IF;
        credit := (pos->>'cash_ledger_account_id')::uuid;
    ELSIF src = 'BANK' THEN
        SELECT b.id, b.ledger_account_id INTO ba FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (q->>'bank_account_id')::uuid AND b.entity_id = st.entity_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_bank_account_unknown' USING ERRCODE='23503'; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||ba.id::text, 0));
        SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, bank_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
          JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = st.entity_id
         WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'bank_evidence_id')::uuid AND p.kind = 'BANK_PAYMENT_ADVICE';
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_bank_evidence_unknown' USING ERRCODE='23503'; END IF;
        doc := api._bank_tender_request((doc - 'schema' - 'label') || jsonb_build_object('party_id', nobody, 'evidence_id', nobody, 'direction', 'OUTFLOW')) - 'party_id' - 'evidence_id' - 'direction';
        SELECT string_agg(e.key, ',' ORDER BY e.key) INTO k FROM jsonb_each(doc) e WHERE q->e.key IS DISTINCT FROM e.value;
        IF k IS NOT NULL THEN RAISE EXCEPTION 'expense_bank_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
        IF pay.bank_reference_in_use(p_tenant, ba.id, q->>'external_ref') THEN               -- 265: free again when what used it was written wrong
            RAISE EXCEPTION 'expense_bank_reference_used' USING ERRCODE='23505'; END IF;
        credit := ba.ledger_account_id;
    ELSE credit := api._account_role_at(p_tenant, st.entity_id, st.business_id, CASE src WHEN 'PAYABLE' THEN 'SUPPLIER_PAYABLE' ELSE 'OWNER_SUSPENSE' END, spent_at); END IF;
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = credit AND a.entity_id = st.entity_id AND a.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'expense_credit_account_invalid' USING ERRCODE='23514'; END IF;
    plan := jsonb_build_object('entity_id', st.entity_id, 'business_id', st.business_id, 'site_id', q->'site_id', 'credit_account_id', credit, 'cash_shift_id', sid);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('voucher_by', ev.registrar, 'bank_document_by', bank_by, 'amount', q->>'amount', 'currency', q->>'currency',
             'request_digest', words, 'effect_digest', api._payload_hash(jsonb_build_object('action', 'RecordOperatingExpense', 'contract', 'c318.record-operating-expense.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan)));
END $$;
-- the approval of a bank payment (168): the same request a second time is a second effect, and an approval of the first does not carry it
CREATE OR REPLACE FUNCTION api._manual_bank_tender_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); t jsonb := p_q->'tender'; al jsonb := p_q->'allocations'; ba record; doc jsonb; k text; rest numeric; n int; biz uuid; si uuid := (p_q->>'site_id')::uuid; doc_by uuid; clerks uuid[];
        b jsonb; plan jsonb; paid_at timestamptz := (p_q->'tender'->>'actual_at')::timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT x.id, x.entity_id, x.ledger_account_id INTO ba FROM pay.bank_account x WHERE x.tenant_id = p_tenant AND x.id = (t->>'bank_account_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_bank_account_unknown' USING ERRCODE='23503'; END IF;
    -- the bank's document, registered at this legal entity, says the same payment
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, doc_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (t->>'evidence_id')::uuid AND p.kind = 'BANK_PAYMENT_ADVICE'
       AND EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = ba.entity_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._bank_tender_request((doc - 'schema' - 'label') || jsonb_build_object('party_id', t->'party_id', 'evidence_id', t->'evidence_id', 'direction', t->'direction'));
    SELECT string_agg(e.key, ',' ORDER BY e.key) INTO k FROM jsonb_each(t) e WHERE doc->e.key IS DISTINCT FROM e.value;
    IF k IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF (t->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'supplier_payment_amount_not_enforceable' USING ERRCODE='23514'; END IF;

    -- a bill of another legal entity and one that does not exist get one and the same answer: the grant of this command says nothing about that entity
    -- (an INFLOW is refused by 144 whatever its bills are)
    IF t->>'direction' = 'OUTFLOW' AND EXISTS (SELECT FROM jsonb_array_elements(al) e LEFT JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid
                WHERE i.id IS NULL OR i.entity_id <> ba.entity_id) THEN
        RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503'; END IF;
    IF t->>'direction' = 'OUTFLOW' AND EXISTS (SELECT FROM jsonb_array_elements(al) e JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid
                 JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                WHERE i.party_id = (t->>'party_id')::uuid AND l.credit_base > 0 AND j.posted_at > paid_at) THEN
        RAISE EXCEPTION 'HELD: PAYMENT_BEFORE_BILL_HELD: the bank paid before this bill was in the books; re-entry a payment on account for a named shop, used for the bill afterwards (C-202)'
            USING ERRCODE='55000'; END IF;
    b := jsonb_build_object('bank_ledger_account_id', ba.ledger_account_id);
    IF al = '[]'::jsonb AND t->>'direction' = 'OUTFLOW' THEN                         -- on account: the whole payment is the supplier's advance at the shop it names
        IF si IS NULL THEN
            RAISE EXCEPTION 'HELD: PAYMENT_WITHOUT_BILL_HELD: a payment that names neither a bill nor a shop belongs nowhere; re-entry the bills it pays, or the shop it is on account for (site_id)'
                USING ERRCODE='55000'; END IF;
        -- a shop of another legal entity and one that does not exist get one and the same answer
        SELECT s.business_id INTO biz FROM org.site s JOIN org.business_entity be ON be.tenant_id = s.tenant_id AND be.business_id = s.business_id AND be.entity_id = ba.entity_id AND be.association_period @> paid_at
         WHERE s.tenant_id = p_tenant AND s.id = si AND s.effective_from <= paid_at;
        IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_site_unknown' USING ERRCODE='23503'; END IF;
        IF org.site_state(p_tenant, si, paid_at) = 'CLOSED' THEN RAISE EXCEPTION 'supplier_payment_site_closed' USING ERRCODE='23514'; END IF;
        -- no bill vouches for the receiver, so the register does (as for an order, 134): a supplier on the day of the payment, or registered as one since
        IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid) THEN RAISE EXCEPTION 'supplier_payment_party_unknown' USING ERRCODE='23503'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.party p JOIN mdm.party_role r ON r.tenant_id = p.tenant_id AND r.party_id = p.id
                        WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid AND p.state = 'ACTIVE' AND r.role_key = 'supplier'
                          AND r.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, ba.entity_id))
                          AND r.valid_from <= clock_timestamp() AND (r.valid_to IS NULL OR paid_at < r.valid_to)) THEN
            RAISE EXCEPTION 'supplier_payment_party_not_a_supplier' USING ERRCODE='23514'; END IF;
        b := b || jsonb_build_object('advance_account_id', api._account_role_at(p_tenant, ba.entity_id, biz, 'SUPPLIER_ADVANCE', paid_at), 'business_id', biz, 'site_id', si);
    END IF;
    SELECT (t->>'amount')::numeric - coalesce(sum((e->>'amount')::numeric), 0) INTO rest FROM jsonb_array_elements(al) e;
    IF rest > 0 AND al <> '[]'::jsonb AND t->>'direction' = 'OUTFLOW' THEN
        SELECT count(DISTINCT l.site_id), min(l.business_id::text)::uuid, min(l.site_id::text)::uuid INTO n, biz, si FROM jsonb_array_elements(al) e
          JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id;
        IF n > 1 THEN
            RAISE EXCEPTION 'HELD: PAYMENT_ADVANCE_SITE_HELD: more was paid than the bills take, and the bills are of several shops; re-entry a payment that names bills of one shop, or whose bills take it whole'
                USING ERRCODE='55000'; END IF;
        IF n = 1 THEN b := b || jsonb_build_object('advance_account_id', api._account_role_at(p_tenant, ba.entity_id, biz, 'SUPPLIER_ADVANCE', paid_at), 'business_id', biz, 'site_id', si); END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||ba.id::text, 0));
    FOR k IN SELECT x.value FROM jsonb_each_text(b) x WHERE x.key IN ('bank_ledger_account_id','advance_account_id') ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||k, 0));
    END LOOP;
    plan := api._plan_supplier_payment(p_tenant, t, al);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);                      -- the plan hands the caller's context back
    SELECT count(*) INTO n FROM pay.supplier_payment_reversal r JOIN pay.tender x ON x.tenant_id = r.tenant_id AND x.id = r.payment_tender_id            -- 265: the same request again, after the payment was taken back as written wrong, is another effect
     WHERE r.tenant_id = p_tenant AND r.reversal_case = 'WRITTEN_WRONG' AND x.bank_account_id = ba.id AND x.external_ref = t->>'external_ref';
    clerks := api._bills_entered_by(p_tenant, ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(al) e));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('entity_id', ba.entity_id, 'amount', t->>'amount', 'currency', t->>'currency', 'totals', plan->'totals', 'allocations', plan->'allocations', 'basis', b, 'document_by', doc_by, 'bills_entered_by', to_jsonb(clerks),
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'RecordManualBankTender', 'contract', 'c261.record-manual-bank-tender.synthetic.r1', 'tenant_id', p_tenant,
                           'entity_id', ba.entity_id, 'tender', t, 'allocations', al) || CASE WHEN si IS NULL OR al <> '[]'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('site_id', si) END
                           || CASE WHEN n = 0 THEN '{}'::jsonb ELSE jsonb_build_object('written_wrong_before', n) END));
END $$;
-- the least a drawer held since a moment (150), and the cash payment that was recorded already (C-328)
CREATE OR REPLACE FUNCTION api._cash_shift_lowest(p_tenant uuid, p_shift uuid, p_from timestamptz) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH m AS (SELECT v.at, sum(v.moved) AS moved FROM (
                   SELECT t.actual_at AS at, CASE t.direction WHEN 'INFLOW' THEN t.amount ELSE -t.amount END AS moved FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.cash_shift_id = p_shift
                      AND NOT EXISTS (SELECT FROM pay.supplier_payment_reversal r WHERE r.tenant_id = p_tenant AND r.reversal_case = 'WRITTEN_WRONG' AND t.id IN (r.payment_tender_id, r.tender_id))   -- 265: that cash never left the drawer
                   UNION ALL SELECT g.actual_at, -g.amount FROM pay.cash_custody g WHERE g.tenant_id = p_tenant AND g.cash_shift_id = p_shift
                   UNION ALL SELECT g.actual_at, g.amount FROM pay.cash_custody g WHERE g.tenant_id = p_tenant AND g.to_cash_shift_id = p_shift) v GROUP BY v.at)
    SELECT s.opening_amount + (SELECT min(b.balance) FROM (
               SELECT coalesce(sum(m.moved), 0) AS balance FROM m WHERE m.at <= p_from
               UNION ALL SELECT (SELECT sum(n.moved) FROM m n WHERE n.at <= m.at) FROM m WHERE m.at > p_from) b)
      FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.id = p_shift
$$;
CREATE OR REPLACE FUNCTION api._supplier_in_cash_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; al jsonb := p_q->'allocations'; paid_at timestamptz := (p_q->>'actual_at')::timestamptz; ev record; doc jsonb; k text;
        sid uuid; pos jsonb; ent uuid; paid numeric; rest numeric; b jsonb := '{}'::jsonb; bills jsonb; clerks uuid[]; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- the voucher, registered at this shop, says the same payment
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb AS doc, p.origin_actor_id AS registrar INTO ev FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
      JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE' AND r.site_id = (q->>'site_id')::uuid
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'SUPPLIER_CASH_VOUCHER';
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._supplier_in_cash_request(ev.doc->'request' || jsonb_build_object('evidence_id', q->'evidence_id'));
    SELECT x INTO k FROM jsonb_object_keys(q) x WHERE doc->x IS DISTINCT FROM q->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'cash_payment_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF (q->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'cash_payment_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    IF paid_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_payment_in_future' USING ERRCODE='23514'; END IF;

    -- the drawer, under its custodian's lock (150)
    IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'cash_payment_custodian_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0));
    SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid
       AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_payment_no_shift' USING ERRCODE='23503'; END IF;
    pos := api._cash_shift_position(p_tenant, sid); ent := (pos->>'entity_id')::uuid;
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_payment_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
    IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'cash_payment_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF paid_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'cash_payment_before_last_event' USING ERRCODE='23514'; END IF;
    IF (q->>'amount')::numeric > api._cash_shift_lowest(p_tenant, sid, paid_at) THEN RAISE EXCEPTION 'cash_payment_not_enough_cash' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_voucher:'||p_tenant::text||':'||(q->>'evidence_id'), 0));
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.evidence_id = (q->>'evidence_id')::uuid AND x.cash_shift_id IS NOT NULL) THEN RAISE EXCEPTION 'cash_payment_voucher_used' USING ERRCODE='23505'; END IF;
    -- the same handing over under another voucher: this drawer, this supplier, this amount, this moment
    IF EXISTS (SELECT FROM pay.tender x JOIN fin.open_item_allocation o ON o.tenant_id = x.tenant_id AND o.tender_id = x.id WHERE x.tenant_id = p_tenant AND x.cash_shift_id = sid AND x.direction = 'OUTFLOW'
                  AND x.party_id = (q->>'party_id')::uuid AND x.amount = (q->>'amount')::numeric AND x.actual_at = paid_at
                  AND NOT EXISTS (SELECT FROM pay.supplier_payment_reversal r WHERE r.tenant_id = p_tenant AND r.payment_tender_id = x.id AND r.reversal_case = 'WRITTEN_WRONG')) THEN   -- 265: unless it was taken back as written wrong
        RAISE EXCEPTION 'cash_payment_already_recorded' USING ERRCODE='23505'; END IF;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND f.state <> 'CLOSED' AND (paid_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'cash_payment_period_closed' USING ERRCODE='23514'; END IF;

    -- the bills. One that is owed at another shop and one that does not exist get one and the same answer
    SELECT format('allocations[%s]', e.n) INTO k FROM jsonb_array_elements(al) WITH ORDINALITY e(v, n) LEFT JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e.v->>'open_item_id')::uuid
      LEFT JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id
     WHERE i.id IS NULL OR i.entity_id <> ent OR l.site_id IS DISTINCT FROM (q->>'site_id')::uuid OR l.business_id IS DISTINCT FROM (pos->>'business_id')::uuid ORDER BY e.n LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503', DETAIL=k; END IF;
    SELECT coalesce(sum((e->>'amount')::numeric), 0) INTO paid FROM jsonb_array_elements(al) e;
    rest := (q->>'amount')::numeric - paid;
    IF rest < 0 THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;
    IF rest > 0 THEN                                                                 -- the supplier's advance at the drawer's shop (K-145 (5))
        b := jsonb_build_object('advance_account_id', api._account_role_at(p_tenant, ent, (pos->>'business_id')::uuid, 'SUPPLIER_ADVANCE', paid_at));
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||(b->>'advance_account_id'), 0)); END IF;
    bills := api._plan_payment_allocations(p_tenant, ent, (q->>'party_id')::uuid, q->>'currency', paid_at, api._payment_allocation_list(al));
    clerks := api._bills_entered_by(p_tenant, ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(al) e));
    plan := jsonb_build_object('entity_id', ent, 'business_id', pos->>'business_id', 'cash_shift_id', sid, 'basis', b);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('amount', q->>'amount', 'currency', q->>'currency', 'bills', bills, 'totals', jsonb_build_object('tender', q->>'amount', 'allocated', trim_scale(paid)::text, 'unallocated', trim_scale(rest)::text),
             'voucher_by', ev.registrar, 'bills_entered_by', to_jsonb(clerks),
             'effect_digest', api._payload_hash(jsonb_build_object('action', 'PaySupplierInCash', 'contract', 'k212.pay-supplier-in-cash.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan)));
END $$;

-- ---------------------------------------------------------------- 3. the request
-- {tender_id, case, reason} and, by the case and by what paid, one of bank_evidence_id, custodian_id, evidence_id. Which one is needed, the plan says.
CREATE FUNCTION api._supplier_payment_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; k text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        FOREACH k IN ARRAY ARRAY['bank_evidence_id','custodian_id','evidence_id'] LOOP IF q->k = 'null'::jsonb THEN q := q - k; END IF; END LOOP;
        SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x <> ALL (ARRAY['tender_id','case','reason','bank_evidence_id','custodian_id','evidence_id']) ORDER BY x COLLATE "C" LIMIT 1;
        IF bad IS NOT NULL THEN bad := bad || ': not of this request';
        ELSE
            bad := coalesce(api._w4_field_fault(q, 'tender_id', 'uuid'), CASE WHEN jsonb_typeof(q->'case') IS DISTINCT FROM 'string' OR q->>'case' NOT IN ('MONEY_BACK','WRITTEN_WRONG') THEN 'case' END,
                            api._w4_field_fault(q, 'reason', 'text'));
            FOREACH k IN ARRAY ARRAY['bank_evidence_id','custodian_id','evidence_id'] LOOP IF bad IS NULL AND q ? k THEN bad := api._w4_field_fault(q, k, 'uuid'); END IF; END LOOP;
            -- as the reason of a taken back cost (172): something to read, and no sign that turns the order of the letters round
            IF bad IS NULL AND ((q->>'reason') <> btrim(q->>'reason') OR char_length(q->>'reason') > 200 OR (q->>'reason') COLLATE "C" ~ '[[:cntrl:]]'
                OR (q->>'reason') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'reason') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'reason'; END IF;
        END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_reversal_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    SELECT jsonb_object_agg(e.key, CASE WHEN e.key IN ('case','reason') THEN e.value ELSE lower(e.value) END) INTO q FROM jsonb_each_text(q) e;
    RETURN q;
END $$;

-- ---------------------------------------------------------------- 4. the plan: what another person approves, and what is wrong with it
-- p_q: the canonical request, of a payment to a supplier (the command has asked that). Result: {entity_id, paid_from, advances, amount, currency, came_back_at, ..., the people, effect_digest}.
-- Refusals, in this order: 23514 supplier_payment_reversal_request_invalid (DETAIL the field that is missing or does not belong); 23505 supplier_payment_reversal_already; of a bank: 23503
--   supplier_payment_reversal_bank_evidence_unknown, 23514 supplier_payment_reversal_bank_evidence_mismatch (DETAIL the fields), 23505 supplier_payment_reversal_bank_reference_used; of a drawer:
--   55000 HELD: SUPPLIER_PAYMENT_DRAWER_CLOSED, 23503 supplier_payment_reversal_custodian_unknown, supplier_payment_reversal_no_shift, 23514 supplier_payment_reversal_shift_state (DETAIL the state),
--   supplier_payment_reversal_cash_account; then 23514 supplier_payment_reversal_evidence_not_of_payment, supplier_payment_reversal_period_closed, supplier_payment_reversal_not_free (DETAIL what is
--   still on bills), supplier_payment_reversal_account_invalid.
CREATE FUNCTION api._supplier_payment_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; wrong boolean := p_q->>'case' = 'WRITTEN_WRONG'; t record; k text; need text; ent uuid; doc jsonb; doc_by uuid; back_at timestamptz := clock_timestamp();
        who uuid; sid uuid; pos jsonb; ids uuid[]; id uuid; adv jsonb; free numeric; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.supplier_payment_reversal:'||p_tenant::text||':'||(q->>'tender_id'), 0));
    SELECT x.*, o.actor_id AS recorded_by, p.origin_actor_id AS paper_by, s.custodian_id AS paid_by, s.site_id, s.cash_ledger_account_id INTO STRICT t FROM pay.tender x
      JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.id = x.occurrence_id LEFT JOIN ops.artifact_provenance p ON p.tenant_id = x.tenant_id AND p.artifact_id = x.evidence_id
      LEFT JOIN pay.cash_shift s ON s.tenant_id = x.tenant_id AND s.id = x.cash_shift_id WHERE x.tenant_id = p_tenant AND x.id = (q->>'tender_id')::uuid;
    need := CASE WHEN wrong THEN 'evidence_id' WHEN t.bank_account_id IS NOT NULL THEN 'bank_evidence_id' ELSE 'custodian_id' END;
    SELECT x INTO k FROM unnest(ARRAY['bank_evidence_id','custodian_id','evidence_id']) x WHERE (x = need) <> (q ? x) ORDER BY x LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_payment_reversal_request_invalid' USING ERRCODE='23514', DETAIL=k; END IF;
    IF EXISTS (SELECT FROM pay.supplier_payment_reversal r WHERE r.tenant_id = p_tenant AND r.payment_tender_id = t.id) THEN RAISE EXCEPTION 'supplier_payment_reversal_already' USING ERRCODE='23505'; END IF;
    SELECT j.entity_id INTO ent FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.occurrence_id = t.occurrence_id LIMIT 1;

    IF t.bank_account_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||t.bank_account_id::text, 0));
        IF NOT wrong THEN                                                            -- the bank's own document of money that came in, registered at that legal entity; nothing of it is typed again
            SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, doc_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
              JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = ent
             WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'bank_evidence_id')::uuid AND p.kind = 'BANK_RETURN_ADVICE';
            IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_reversal_bank_evidence_unknown' USING ERRCODE='23503'; END IF;
            back_at := (doc->>'actual_at')::timestamptz;
            k := concat_ws(',', CASE WHEN back_at < t.actual_at OR back_at > clock_timestamp() THEN 'actual_at' END, CASE WHEN (doc->>'amount')::numeric <> t.amount THEN 'amount' END,
                                CASE WHEN (doc->>'bank_account_id')::uuid <> t.bank_account_id THEN 'bank_account_id' END, CASE WHEN doc->>'currency' <> t.currency THEN 'currency' END);
            IF k <> '' THEN RAISE EXCEPTION 'supplier_payment_reversal_bank_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
            IF pay.bank_reference_in_use(p_tenant, t.bank_account_id, doc->>'external_ref') THEN RAISE EXCEPTION 'supplier_payment_reversal_bank_reference_used' USING ERRCODE='23505'; END IF;
        END IF;
    ELSE
        who := CASE WHEN wrong THEN t.paid_by ELSE (q->>'custodian_id')::uuid END;
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||who::text, 0));
        IF wrong THEN
            sid := t.cash_shift_id;
            IF EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = sid AND e.kind = 'CLOSE') THEN
                RAISE EXCEPTION 'HELD: SUPPLIER_PAYMENT_DRAWER_CLOSED: the drawer of this payment was closed, and its count has already shown the difference; not built' USING ERRCODE='55000'; END IF;
        ELSE
            IF NOT api._w4_current_member(p_tenant, who) THEN RAISE EXCEPTION 'supplier_payment_reversal_custodian_unknown' USING ERRCODE='23503'; END IF;
            SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = t.site_id AND s.custodian_id = who
               AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
            IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_reversal_no_shift' USING ERRCODE='23503'; END IF;
        END IF;
        pos := api._cash_shift_position(p_tenant, sid);
        IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'supplier_payment_reversal_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF (pos->>'cash_ledger_account_id')::uuid <> t.cash_ledger_account_id THEN RAISE EXCEPTION 'supplier_payment_reversal_cash_account' USING ERRCODE='23514'; END IF;
        back_at := clock_timestamp();                                                -- after the locks: not before anything the drawer has done
    END IF;
    IF wrong AND t.evidence_id IS DISTINCT FROM (q->>'evidence_id')::uuid THEN RAISE EXCEPTION 'supplier_payment_reversal_evidence_not_of_payment' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND f.state <> 'CLOSED' AND (back_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'supplier_payment_reversal_period_closed' USING ERRCODE='23514'; END IF;

    -- the advances of the payment, in id order (the key of 087). One that C-263 commits while this waits is not among them: then the sum is too small, and the answer is to ask again
    SELECT array_agg(a.open_item_id ORDER BY a.open_item_id::text COLLATE "C") INTO ids FROM api._advance_items(p_tenant, t.id) a;
    FOREACH id IN ARRAY coalesce(ids, '{}'::uuid[]) LOOP PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||id::text, 0)); END LOOP;
    SELECT coalesce(sum((x.pos->>'outstanding')::numeric), 0), coalesce(jsonb_agg(jsonb_build_object('open_item_id', x.id, 'journal_id', x.pos->>'journal_id', 'account_id', x.pos->>'account_id', 'business_id', x.pos->>'business_id',
               'site_id', x.pos->>'site_id', 'amount', x.pos->>'outstanding') ORDER BY x.id::text COLLATE "C"), '[]'::jsonb) INTO free, adv
      FROM (SELECT i AS id, api._open_item_position(p_tenant, i) AS pos FROM unnest(ids) i) x;
    IF free <> t.amount THEN RAISE EXCEPTION 'supplier_payment_reversal_not_free' USING ERRCODE='23514', DETAIL=trim_scale(t.amount - free)::text; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(adv) e JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = (e->>'journal_id')::uuid JOIN fin.account c ON c.tenant_id = p_tenant AND c.id = l.account_id WHERE c.state <> 'ACTIVE') THEN
        RAISE EXCEPTION 'supplier_payment_reversal_account_invalid' USING ERRCODE='23514'; END IF;
    IF doc IS NOT NULL AND EXISTS (SELECT FROM jsonb_array_elements(adv) e JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = (e->>'journal_id')::uuid
         WHERE (j.posted_at AT TIME ZONE 'UTC')::date > (SELECT max(f.ends_on) FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND (back_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on)) THEN
        RAISE EXCEPTION 'HELD: SUPPLIER_PAYMENT_BACK_BEFORE_ADVANCE: the bank''s date lies in an earlier period than the day on which a bill was taken off this payment; not built' USING ERRCODE='55000'; END IF;
    plan := jsonb_strip_nulls(jsonb_build_object('entity_id', ent, 'party_id', t.party_id, 'paid_from', CASE WHEN t.bank_account_id IS NULL THEN 'CASH' ELSE 'BANK' END, 'paid_at', api._w4_instant(t.actual_at), 'advances', adv,
              'bank_account_id', t.bank_account_id, 'cash_shift_id', sid, 'external_ref', doc->'external_ref', 'came_back_at', CASE WHEN doc IS NOT NULL THEN api._w4_instant(back_at) END));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('bank_ledger_account_id', t.bank_ledger_account_id, 'recorded_by', t.recorded_by, 'paper_by', t.paper_by, 'paid_by', t.paid_by, 'bank_document_by', doc_by,
        'amount', trim_scale(t.amount)::text, 'currency', t.currency,
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReverseSupplierPayment', 'contract', 'k213.reverse-supplier-payment.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan,
                                                              'amount', trim_scale(t.amount)::text, 'currency', t.currency)));
END $$;

-- ---------------------------------------------------------------- 5. C-329 ReverseSupplierPayment
-- Result: result_id (the reversal), command_receipt_id, audit_seq, replayed.
-- Refusals, in this order: 23514 reverse_supplier_payment_request_invalid (the frame), 23514 of the request (3); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED, HELD: tenant not ACTIVE; 42501 (no such
--   payment to a supplier, no right at its legal entity); the stored result, or 23505; the plan's own (4); C1E01 (no approval of exactly this), 23514 payment_same_person (168), C1E03 and 055/056's own.
CREATE FUNCTION api.reverse_supplier_payment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid;
        who uuid; e record; a jsonb; out jsonb := '[]'::jsonb; at timestamptz; back_at timestamptz; s bigint; res jsonb; tid uuid; rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_supplier_payment_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._supplier_payment_reversal_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReverseSupplierPayment acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseSupplierPayment', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity in whose books the payment stands; what is no payment to a supplier is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT api._entity_scope(p_tenant, j.entity_id) INTO sc FROM pay.tender t JOIN fin.journal j ON j.tenant_id = t.tenant_id AND j.occurrence_id = t.occurrence_id
     WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid AND t.direction = 'OUTFLOW' AND t.party_id IS NOT NULL
       AND num_nonnulls(t.expense_account_id, t.refund_of_allocation_id, t.refund_of_advance_id) = 0 LIMIT 1;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ReverseSupplierPayment');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseSupplierPayment');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.supplier_payment_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseSupplierPayment', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'supplier_payment_reversal_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE x.tenant_id = p_tenant AND x.occurrence_id = prior.occurrence_id AND x.action_key = 'ReverseSupplierPayment'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._supplier_payment_reversal_plan(p_tenant, q);                        -- under its locks; what is wrong is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- who recorded the payment, who registered its paper or the bank's document, whose drawer paid or gets the money: a vote of any of them does not count here (K-213 (3))
    reqid := api._payment_approval(p_tenant, root, 'ReverseSupplierPayment', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               array_remove(ARRAY[(plan->>'recorded_by')::uuid, (plan->>'paper_by')::uuid, (plan->>'paid_by')::uuid, (plan->>'bank_document_by')::uuid, (q->>'custodian_id')::uuid], NULL));
    SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] INTO who FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReverseSupplierPayment', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp(); back_at := coalesce((plan->>'came_back_at')::timestamptz, at);          -- the bank says when its money came back
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.supplier_payment_reversal',occ::text,h,w.actor_id,back_at,at,'RECORDED');
    FOR a IN SELECT x FROM jsonb_array_elements(plan->'advances') x LOOP
        out := out || jsonb_build_object('open_item_id', a->'open_item_id', 'amount', a->'amount', 'journal_id', api._post_native_journal(p_tenant, (plan->>'entity_id')::uuid, occ, 'FIN_JOURNAL',
                         'pay.supplier_payment_reversal:'||(a->>'open_item_id'), e.policy_version_id, back_at, NULL, (a->>'journal_id')::uuid));
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    IF plan->>'cash_shift_id' IS NOT NULL THEN
        tid := gen_random_uuid();
        INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,direction,actual_at,basis_digest,cash_shift_id,actor_id,approver_id,supplier_reversal_id)
          VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',(plan->>'amount')::numeric,plan->>'currency','MANUAL_CASH','INFLOW',back_at,plan->>'effect_digest',(plan->>'cash_shift_id')::uuid,w.actor_id,who,rid);
    ELSIF q->>'case' = 'MONEY_BACK' THEN
        tid := gen_random_uuid();
        INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,direction,actual_at,basis_digest,bank_account_id,bank_ledger_account_id,external_ref,evidence_id,supplier_reversal_id)
          VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',(plan->>'amount')::numeric,plan->>'currency','MANUAL_BANK','INFLOW',back_at,plan->>'effect_digest',(plan->>'bank_account_id')::uuid,
                  (plan->>'bank_ledger_account_id')::uuid,plan->>'external_ref',(q->>'bank_evidence_id')::uuid,rid);
    END IF;
    INSERT INTO pay.supplier_payment_reversal (id,tenant_id,version,created_at,updated_at,occurrence_id,payment_tender_id,reversal_case,reason,actual_at,amount,currency,tender_id,actor_id,approver_id,basis_digest)
      VALUES (rid,p_tenant,1,at,at,occ,(q->>'tender_id')::uuid,q->>'case',q->>'reason',back_at,(plan->>'amount')::numeric,plan->>'currency',tid,w.actor_id,who,plan->>'effect_digest');
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := q || (plan - 'advances') || jsonb_build_object('supplier_payment_reversal_id', rid, 'journals', out, 'money_tender_id', tid, 'actual_at', api._w4_instant(back_at), 'state', 'TAKEN_BACK', 'enforcement_id', e.enforcement_id,
             'approval_request_id', reqid, 'approved_by', who, 'policy_version_id', e.policy_version_id, 'contract', 'k213.reverse-supplier-payment.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReverseSupplierPayment',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'k213.reverse-supplier-payment.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ReverseSupplierPayment', 'pay.supplier_payment_reversal', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. ownership, grants, registry
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_supplier_payment_reversal_request','_supplier_payment_reversal_plan','reverse_supplier_payment') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.reverse_supplier_payment(text,uuid,jsonb,text) TO c10_app_writer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReverseSupplierPayment','MONETARY','reverse_supplier_payment','265','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseSupplierPayment','MANDATORY','{reverse_supplier_payment}','265',
     'B04 C-329 ReverseSupplierPayment r1 (Center K-213): synthetic-only, a whole payment to a supplier taken back by linked opposites, because the money came back or was written wrong; always with a second person');
