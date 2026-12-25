-- 165 (PROVISIONAL file number; the final number is set by the Integrator at the train; lane L2, C10-PURCHASE): ReverseOperatingExpense r1, a shop's running cost that was
-- recorded wrongly is taken back.
-- Sources: Center K-167 (8), ruled YES ("the reversal of an expense is the next of these cards, before real use, with a second person"); H-20.3 (reversal by link, never an
-- edit); K-164, K-170 (1) (money comes back into a running drawer of the same shop); 162 (the expense), 113 (the journal engine), 150 and 151 (the drawer), 144 (a bill).
--
-- One call takes back one expense, whole, in one transaction, dated now:
--   * the expense's journal is reversed by link: the engine mirrors it line by line;
--   * CASH: the money is put back into a running drawer of the same shop, as a tender INFLOW, so that drawer must hold that much more. While the drawer that paid is still
--     running it must be that one, because the mistake lies in its count. Money that never left shows as a surplus where it was counted, and here as the shortage that takes it away;
--   * PAYABLE: nothing is owed any more. Refused while a payment stands on it: the money went to somebody, and that is another mistake than this one;
--   * OWNER: the business owes its owner that much less.
--   * BANK stays HELD: the bank's own document says that the money left. Money that comes back needs the bank's document of that, and an expense on a wrong account needs an
--     entry from one account to the other, not this one.
-- The voucher itself is not changed and stays used: the right expense is a new voucher with other words. fin.expense_reversal says who took it back, why and who approved.
-- Request: expense_voucher_id, reason; CASH: custodian_id, whose drawer gets the money. A field of another source is refused.
-- Who: allowed ReverseOperatingExpense at the shop of the expense, and always a second person (056 at the workspace's root). A vote of the person who asks, of the one who
--   recorded the expense, of the one who registered its voucher, or of a cashier whose drawer paid or gets the money does not count.
-- No paper: the reason and the second person are the record, as for a sale taken back (K-170 (3)).
-- Changes: pay.tender may be the money of a taken back expense; api._open_item_position (144) says 0 and TAKEN_BACK for a bill whose journal is reversed.
-- Lock order: the expense, the custodian (150), the open item (087), as in 162 and 144: none of those takes the lock of an expense.
-- Renumbering: the file name and the '165' in the registry rows. Tests: tests/b04-pay-expense-back-postgres.mjs (receipt key b04_peb_postgres).

DO $check$
BEGIN
    IF to_regclass('fin.expense_voucher') IS NULL OR to_regprocedure('pay.check_w4_cash_tender()') IS NULL THEN RAISE EXCEPTION '165 requires 144, 151 and 162' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api._open_item_position(uuid,uuid)'::regprocedure) <> '08517336a6a2f72ef1941f529056c314e561e7c4f05d206f5443e6a6faae3f64' THEN
        RAISE EXCEPTION '165: the installed position of a bill differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(string_agg(pg_get_constraintdef(c.oid), '|' ORDER BY c.conname),'UTF8')),'hex') FROM pg_constraint c
         WHERE c.conrelid = 'pay.tender'::regclass AND c.conname IN ('tender_facts_of_one_source','tender_cash_out_only')) IS DISTINCT FROM '8e8bca5309ef85ccd5fda133e2832d63ce60caa805f4f395cc918b9c54bb5d2c' THEN
        RAISE EXCEPTION '165: the tender rule differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE fin.expense_reversal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    occurrence_id uuid NOT NULL,
    expense_voucher_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    amount numeric(38,8) NOT NULL CHECK (amount > 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    journal_id uuid NOT NULL,
    tender_id uuid,                                                         -- the money put back into a drawer
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    approver_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    basis_digest char(64) NOT NULL CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT expense_reversal_other_approver CHECK (approver_id <> actor_id),
    UNIQUE (tenant_id, id),
    CONSTRAINT expense_reversal_occurrence_once UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT expense_reversal_voucher_once UNIQUE (tenant_id, expense_voucher_id),
    CONSTRAINT expense_reversal_journal_once UNIQUE (tenant_id, journal_id),
    CONSTRAINT expense_reversal_tender_once UNIQUE (tenant_id, tender_id),
    CONSTRAINT expense_reversal_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reversal_expense_voucher_id_fkey FOREIGN KEY (tenant_id, expense_voucher_id) REFERENCES fin.expense_voucher(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reversal_journal_id_fkey FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reversal_tender_id_fkey FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX expense_reversal_actor_id_idx ON fin.expense_reversal(actor_id);
CREATE INDEX expense_reversal_approver_id_idx ON fin.expense_reversal(approver_id);
-- the money of a taken back expense: into a drawer, without a party and without a paper of its own; its reversal is there when the transaction ends
ALTER TABLE pay.tender DROP CONSTRAINT tender_facts_of_one_source, DROP CONSTRAINT tender_cash_out_only,
    ADD COLUMN expense_reversal_id uuid,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5 AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id) = 0
        WHEN cash_shift_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(actual_at, actor_id, approver_id) = 3 AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, evidence_id, actor_id, approver_id) = 5 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id, expense_reversal_id) = 0 END),
    ADD CONSTRAINT tender_cash_out_only CHECK (cash_shift_id IS NULL OR ((direction = 'OUTFLOW' OR expense_reversal_id IS NOT NULL) AND amount > 0)),
    ADD CONSTRAINT tender_expense_reversal_id_fkey FOREIGN KEY (tenant_id, expense_reversal_id) REFERENCES fin.expense_reversal(tenant_id, id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX tender_expense_reversal_once ON pay.tender(tenant_id, expense_reversal_id);

-- the reversal against what it says was written, whoever writes it
CREATE FUNCTION fin.check_expense_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v record;
BEGIN
    SELECT * INTO v FROM fin.expense_voucher x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.expense_voucher_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    IF v.paid_from = 'BANK' OR v.amount <> NEW.amount OR v.currency <> NEW.currency OR NEW.actual_at < v.actual_at OR (v.paid_from = 'CASH') <> (NEW.tender_id IS NOT NULL)
       OR NEW.approver_id = v.actor_id THEN RAISE EXCEPTION 'expense_reversal_voucher_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_id AND j.occurrence_id = NEW.occurrence_id AND j.original_journal_id = v.journal_id
                      AND j.posted_at = NEW.actual_at AND j.effect_slot = 'fin.expense_reversal') THEN RAISE EXCEPTION 'expense_reversal_journal_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.tender_id IS NOT NULL AND NOT EXISTS (SELECT FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id
                     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.occurrence_id = NEW.occurrence_id AND t.expense_reversal_id = NEW.id AND t.direction = 'INFLOW' AND t.amount = NEW.amount
                       AND t.currency = NEW.currency AND t.actual_at = NEW.actual_at AND s.site_id = v.site_id AND s.cash_ledger_account_id = v.credit_account_id) THEN
        RAISE EXCEPTION 'expense_reversal_tender_mismatch' USING ERRCODE='23514'; END IF;
    IF v.open_item_id IS NOT NULL THEN                                               -- under the bill's own lock (087): no payment comes in between
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||NEW.tenant_id::text||':'||v.open_item_id::text, 0));
        IF (SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.open_item_id = v.open_item_id) <> 0 THEN
            RAISE EXCEPTION 'expense_reversal_is_paid' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
-- nothing pays a bill that was taken back
CREATE FUNCTION fin.guard_allocation_not_taken_back() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||NEW.tenant_id::text||':'||NEW.open_item_id::text, 0));
    IF NEW.original_allocation_id IS NULL AND EXISTS (SELECT FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal r ON r.tenant_id = l.tenant_id AND r.original_journal_id = l.journal_id WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.open_item_id) THEN
        RAISE EXCEPTION 'open_item_allocation_taken_back' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fin.check_expense_reversal(), fin.guard_allocation_not_taken_back() FROM PUBLIC;
CREATE TRIGGER guard_allocation_not_taken_back BEFORE INSERT ON fin.open_item_allocation FOR EACH ROW EXECUTE FUNCTION fin.guard_allocation_not_taken_back();
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON fin.expense_reversal FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S3', '');
CREATE TRIGGER check_expense_reversal BEFORE INSERT ON fin.expense_reversal FOR EACH ROW EXECUTE FUNCTION fin.check_expense_reversal();
CREATE TRIGGER preserve_b04_expense_reversal_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.expense_reversal FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE fin.expense_reversal ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fin.expense_reversal FROM PUBLIC;
GRANT SELECT, INSERT ON fin.expense_reversal TO c10_definer;
CREATE POLICY c10_definer_select ON fin.expense_reversal FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON fin.expense_reversal FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. a bill that was taken back owes nothing (the 144 body and one join)
CREATE OR REPLACE FUNCTION api._open_item_position(p_tenant uuid, p_open_item uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('open_item_id', i.id, 'entity_id', i.entity_id, 'party_id', i.party_id, 'currency', i.currency, 'due_date', i.due_date,
               'journal_id', x.journal_id, 'posted_at', j.posted_at, 'account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
               'side', CASE WHEN x.credit_base > 0 AND a.account_kind = 'LIABILITY' THEN 'PAYABLE'
                            WHEN x.debit_base > 0 AND a.account_kind = 'ASSET' THEN 'RECEIVABLE' END,
               'original', trim_scale(i.original_amount)::text, 'allocated', trim_scale(al.fwd)::text, 'reversed', trim_scale(al.rev)::text,
               'outstanding', CASE WHEN back.id IS NOT NULL THEN '0' ELSE trim_scale(i.original_amount - al.fwd + al.rev)::text END,
               'state', CASE WHEN back.id IS NOT NULL THEN 'TAKEN_BACK' WHEN al.fwd - al.rev = 0 THEN 'OPEN' WHEN al.fwd - al.rev = i.original_amount THEN 'CLEARED' ELSE 'PARTIAL' END)
      FROM fin.open_item i
      JOIN fin.journal_line x ON x.tenant_id = i.tenant_id AND x.id = i.journal_line_id
      JOIN fin.journal j ON j.tenant_id = x.tenant_id AND j.id = x.journal_id
      JOIN fin.account a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
      LEFT JOIN fin.journal back ON back.tenant_id = j.tenant_id AND back.original_journal_id = j.id   -- 165: what was taken back is owed no more
      CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NULL), 0) AS fwd,
                                 coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NOT NULL), 0) AS rev
                            FROM fin.open_item_allocation o WHERE o.tenant_id = i.tenant_id AND o.open_item_id = i.id) al
     WHERE i.tenant_id = p_tenant AND i.id = p_open_item
$$;

-- ---------------------------------------------------------------- 3. the request (pure: it reads no table)
CREATE FUNCTION api._expense_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        IF q->'custodian_id' = 'null'::jsonb THEN q := q - 'custodian_id'; END IF;
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k <> ALL (ARRAY['expense_voucher_id','reason','custodian_id']) ORDER BY k COLLATE "C" LIMIT 1;
        IF bad IS NOT NULL THEN bad := bad || ': not of this request';
        ELSE bad := coalesce(api._w4_field_fault(q, 'expense_voucher_id', 'uuid'), api._w4_field_fault(q, 'reason', 'text'), CASE WHEN q ? 'custodian_id' THEN api._w4_field_fault(q, 'custodian_id', 'uuid') END); END IF;
        -- as the description of the expense (162): something to read, and no sign that turns the order of the letters round
        IF bad IS NULL AND ((q->>'reason') <> btrim(q->>'reason') OR char_length(q->>'reason') > 200 OR (q->>'reason') COLLATE "C" ~ '[[:cntrl:]]'
            OR (q->>'reason') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'reason') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'reason'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('expense_voucher_id', lower(q->>'expense_voucher_id'), 'reason', q->>'reason')
        || CASE WHEN q ? 'custodian_id' THEN jsonb_build_object('custodian_id', lower(q->>'custodian_id')) ELSE '{}'::jsonb END;
END $$;

-- ---------------------------------------------------------------- 4. the plan: what another person approves, and everything that would refuse it
-- Result: {entity_id, business_id, site_id, paid_from, original_journal_id, cash_shift_id, recorded_by, voucher_by, paid_by, amount, currency, effect_digest}.
-- Refusals, in this order: 23503 expense_reversal_unknown; 55000 HELD: EXPENSE_BANK_REVERSAL_HELD; 23514 expense_reversal_request_invalid (DETAIL custodian_id: a drawer is named for
--   cash, and only for cash); 23505 expense_reversal_already; 23514 expense_reversal_period_closed, expense_reversal_account_invalid;
--   CASH: 23503 expense_reversal_custodian_unknown, expense_reversal_no_shift; 23514 expense_reversal_shift_state (DETAIL the state), expense_reversal_other_drawer, expense_reversal_cash_account;
--   PAYABLE: 23514 expense_reversal_is_paid (DETAIL what stands on it).
CREATE FUNCTION api._expense_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; v record; ent uuid; sid uuid; paid uuid; pos jsonb; bill jsonb; was record; plan jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal:'||p_tenant::text||':'||(q->>'expense_voucher_id'), 0));
    SELECT x.*, (SELECT p.origin_actor_id FROM ops.artifact_provenance p WHERE p.tenant_id = x.tenant_id AND p.artifact_id = x.evidence_id AND p.kind = 'EXPENSE_VOUCHER') AS registrar INTO v
      FROM fin.expense_voucher x WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_unknown' USING ERRCODE='23503'; END IF;
    IF v.paid_from = 'BANK' THEN
        RAISE EXCEPTION 'HELD: EXPENSE_BANK_REVERSAL_HELD: the bank''s own document says that this money left; re-entry the bank''s document of money that comes back, or an entry from one expense account to another' USING ERRCODE='55000'; END IF;
    IF (v.paid_from = 'CASH') <> (q ? 'custodian_id') THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL='custodian_id'; END IF;
    IF EXISTS (SELECT FROM fin.expense_reversal r WHERE r.tenant_id = p_tenant AND r.expense_voucher_id = v.id) THEN RAISE EXCEPTION 'expense_reversal_already' USING ERRCODE='23505'; END IF;
    SELECT j.entity_id INTO ent FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.id = v.journal_id;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND f.state <> 'CLOSED' AND (clock_timestamp() AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'expense_reversal_period_closed' USING ERRCODE='23514'; END IF;
    IF (SELECT count(*) FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id IN (v.expense_account_id, v.credit_account_id) AND a.state = 'ACTIVE') <> 2 THEN
        RAISE EXCEPTION 'expense_reversal_account_invalid' USING ERRCODE='23514'; END IF;
    IF v.paid_from = 'CASH' THEN
        SELECT s.id, s.custodian_id INTO was FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = v.tender_id;
        paid := was.custodian_id;
        -- both cashiers, in one order: the drawer that paid may close, or this one may, while it is read
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||c.id, 0)) FROM (SELECT DISTINCT x AS id FROM unnest(ARRAY[paid::text, q->>'custodian_id']) x ORDER BY x) c;
        IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'expense_reversal_custodian_unknown' USING ERRCODE='23503'; END IF;
        SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = v.site_id AND s.custodian_id = (q->>'custodian_id')::uuid
           AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_no_shift' USING ERRCODE='23503'; END IF;
        pos := api._cash_shift_position(p_tenant, sid);
        IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'expense_reversal_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF sid <> was.id AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = was.id AND e.kind = 'CLOSE') THEN
            RAISE EXCEPTION 'expense_reversal_other_drawer' USING ERRCODE='23514'; END IF;
        IF (pos->>'cash_ledger_account_id')::uuid <> v.credit_account_id THEN RAISE EXCEPTION 'expense_reversal_cash_account' USING ERRCODE='23514'; END IF;
    ELSIF v.paid_from = 'PAYABLE' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||v.open_item_id::text, 0));
        bill := api._open_item_position(p_tenant, v.open_item_id);
        IF bill->>'allocated' <> bill->>'reversed' THEN
            RAISE EXCEPTION 'expense_reversal_is_paid' USING ERRCODE='23514', DETAIL=trim_scale((bill->>'allocated')::numeric - (bill->>'reversed')::numeric)::text; END IF;
    END IF;
    plan := jsonb_build_object('entity_id', ent, 'business_id', v.business_id, 'site_id', v.site_id, 'paid_from', v.paid_from, 'original_journal_id', v.journal_id, 'cash_shift_id', sid);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('recorded_by', v.actor_id, 'voucher_by', v.registrar, 'paid_by', paid, 'amount', trim_scale(v.amount)::text, 'currency', v.currency,
             'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReverseOperatingExpense', 'contract', 'k167.reverse-operating-expense.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan,
                                                                   'amount', trim_scale(v.amount)::text, 'currency', v.currency)));
END $$;

-- ---------------------------------------------------------------- 5. ReverseOperatingExpense
-- Refusals before the plan's: 23514 reverse_operating_expense_request_invalid (the frame), expense_reversal_request_invalid (DETAIL the field); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED, tenant not
--   ACTIVE; 42501 authority held (also for an expense that does not exist); 23505 for a used key. After it: C1E01 enforcement_held:APPROVAL_INVALID, 23514 expense_reversal_same_person.
CREATE FUNCTION api.reverse_operating_expense(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); scope uuid; root uuid; w record; prior ops.command_receipt;
        plan jsonb; no uuid[]; reqid uuid; v record; e record; at timestamptz; s bigint; res jsonb; jid uuid; tid uuid; rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_operating_expense_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._expense_reversal_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReverseOperatingExpense acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseOperatingExpense', 'tenant_id', p_tenant, 'request', q));
    -- authority at the shop of the expense; an expense that does not exist is refused in the same words
    PERFORM api._aud_context(p_tenant);
    SELECT r.id INTO scope FROM fin.expense_voucher x JOIN iam.scope_registry r ON r.tenant_id = x.tenant_id AND r.scope_kind = 'SITE' AND r.site_id = x.site_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, scope, 'ReverseOperatingExpense');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseOperatingExpense');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseOperatingExpense', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'expense_reversal_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'ReverseOperatingExpense'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._expense_reversal_plan(p_tenant, q);                                 -- under its locks; what is wrong is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- who asks, who recorded the expense, who registered its voucher, whose drawer paid or gets the money: a vote of any of them does not count here
    no := array_remove(ARRAY[w.actor_id, (plan->>'recorded_by')::uuid, (plan->>'voucher_by')::uuid, (plan->>'paid_by')::uuid, (q->>'custodian_id')::uuid], NULL);
    reqid := api._approved_request_without(p_tenant, root, 'ReverseOperatingExpense', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
      FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
    IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'expense_reversal_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReverseOperatingExpense', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.expense_reversal',occ::text,h,w.actor_id,at,at,'RECORDED');
    jid := api._post_native_journal(p_tenant, (plan->>'entity_id')::uuid, occ, 'FIN_JOURNAL', 'fin.expense_reversal', e.policy_version_id, at, NULL, (plan->>'original_journal_id')::uuid);
    PERFORM api._aud_context(p_tenant);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    IF plan->>'cash_shift_id' IS NOT NULL THEN
        tid := gen_random_uuid();
        INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,direction,actual_at,basis_digest,cash_shift_id,actor_id,approver_id,expense_reversal_id)
          VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',(plan->>'amount')::numeric,plan->>'currency','MANUAL_CASH','INFLOW',at,plan->>'effect_digest',(plan->>'cash_shift_id')::uuid,w.actor_id,v.approver,rid);
    END IF;
    INSERT INTO fin.expense_reversal (id,tenant_id,version,created_at,updated_at,occurrence_id,expense_voucher_id,reason,actual_at,amount,currency,journal_id,tender_id,actor_id,approver_id,basis_digest)
      VALUES (rid,p_tenant,1,at,at,occ,(q->>'expense_voucher_id')::uuid,q->>'reason',at,(plan->>'amount')::numeric,plan->>'currency',jid,tid,w.actor_id,v.approver,plan->>'effect_digest');
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := q || plan || jsonb_build_object('expense_reversal_id', rid, 'journal_id', jid, 'tender_id', tid, 'actual_at', api._w4_instant(at), 'state', 'TAKEN_BACK', 'enforcement_id', e.enforcement_id,
             'approval_request_id', reqid, 'approved_by', v.approver, 'policy_version_id', e.policy_version_id, 'contract', 'k167.reverse-operating-expense.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReverseOperatingExpense',p_idempotency_key,h,'RECORDED',w.actor_id,scope,'k167.reverse-operating-expense.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, scope, w.actor_id, occ, 'ReverseOperatingExpense', 'fin.expense_reversal', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. ownership, grants, registry
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_expense_reversal_request','_expense_reversal_plan','reverse_operating_expense') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.reverse_operating_expense(text,uuid,jsonb,text) TO c10_app_writer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReverseOperatingExpense','MONETARY','reverse_operating_expense','165','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseOperatingExpense','MANDATORY','{reverse_operating_expense}','165',
     'B04 ReverseOperatingExpense r1 (Center K-167 (8)): synthetic-only, a wrongly recorded operating expense taken back whole by a linked reversal, always with a second person');
