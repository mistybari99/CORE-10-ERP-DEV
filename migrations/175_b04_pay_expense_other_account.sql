-- 175 (PROVISIONAL file number; the final number is set by the Integrator at the train; lane L2, C10-PURCHASE): ReclassifyOperatingExpense r1, a shop's running cost that was written on
-- the wrong expense account goes to the right one. The name is provisional until control gives a C number.
-- Sources: Center K-185 (6), ruled 2026-12-25 ("both ways as a later card of C10-PURCHASE"); this is the second of the two ways, the one without money. H-20.3 (nothing is edited);
-- 167 (the expense), 113 (the journal engine), 172 (an expense taken back), 174 (whose right counts for a closed shop).
--
-- One call moves one expense, whole, in one transaction, dated now: the journal debits the right expense account and credits the one where the expense stands, with the same business and
--   shop. No money moves: the drawer, the bank account, the debt and the owner's account stay as they are, so it works for every source, also for what a bank account paid.
-- The voucher is not changed and keeps the account it was written on; fin.expense_reclassification says where the expense stands since when, why, who asked and who approved.
-- Request: expense_voucher_id, expense_account_id (the right one), reason.
-- AGAIN: an expense may be moved again, always from where it stands. An expense that was taken back is not moved, and a moved expense is taken back only from its first account: the
--   reversal mirrors the journal of the voucher (23514 expense_reversal_moved: put it back first).
-- Who: allowed ReclassifyOperatingExpense at the shop of the expense, or at its legal entity when the shop's scope has ended (174), and always a second person (056 at the workspace's
--   root). A vote of the person who asks, of the one who recorded the expense, of the one who registered its voucher or, for a second move, of the one who made the move before does not
--   count. No paper, as for an expense taken back (172).
-- Not here: a part of an expense; another shop or business; an account of another legal entity; the list of running costs (170, 172) still shows the account of the voucher.
-- Lock order: the authority barrier, the idempotency key, the expense (the lock of 172), the roles of the accounts (shared, as 167).
-- K-3: replaces api._expense_reversal_plan (172) and fin.guard_role_not_an_expense (167), each checked by hash first; signature, owner and ACL unchanged, the changed lines are marked 175.
-- Renumbering: the file name, the marks and the '175' in the registry rows. Tests: tests/b04-pay-expense-account-postgres.mjs (receipt key b04_pea_postgres).

DO $check$ BEGIN
    IF EXISTS (SELECT FROM (VALUES
            ('api._expense_reversal_plan(uuid,jsonb)','ccf298b82bfa2c2671892f41928eb0a82528407e0cd85aca87ab2eb6a0d203bf'),
            ('fin.guard_role_not_an_expense()','bce4f3f2bd2c67e3c023f511986d5443474ce728d7882364e621c2385d7c2c81')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '175 requires 167 and 172: an installed body differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE fin.expense_reclassification (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    occurrence_id uuid NOT NULL,
    expense_voucher_id uuid NOT NULL,
    step integer NOT NULL CHECK (step >= 1),                                -- 1, 2, 3: each starts where the one before ended
    from_account_id uuid NOT NULL,
    to_account_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    amount numeric(38,8) NOT NULL CHECK (amount > 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    journal_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    approver_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    basis_digest char(64) NOT NULL CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT expense_reclassification_other_approver CHECK (approver_id <> actor_id),
    CONSTRAINT expense_reclassification_other_account CHECK (to_account_id <> from_account_id),
    UNIQUE (tenant_id, id),
    CONSTRAINT expense_reclassification_occurrence_once UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT expense_reclassification_journal_once UNIQUE (tenant_id, journal_id),
    CONSTRAINT expense_reclassification_step_once UNIQUE (tenant_id, expense_voucher_id, step),
    CONSTRAINT expense_reclassification_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reclassification_expense_voucher_id_fkey FOREIGN KEY (tenant_id, expense_voucher_id) REFERENCES fin.expense_voucher(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reclassification_from_account_id_fkey FOREIGN KEY (tenant_id, from_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reclassification_to_account_id_fkey FOREIGN KEY (tenant_id, to_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reclassification_journal_id_fkey FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX expense_reclassification_actor_id_idx ON fin.expense_reclassification(actor_id);
CREATE INDEX expense_reclassification_approver_id_idx ON fin.expense_reclassification(approver_id);
CREATE INDEX expense_reclassification_from_account_id_idx ON fin.expense_reclassification(tenant_id, from_account_id);
CREATE INDEX expense_reclassification_to_account_id_idx ON fin.expense_reclassification(tenant_id, to_account_id);

-- where an expense stands now: the account of its last move, or the one of its voucher
CREATE FUNCTION fin.expense_account_now(p_tenant uuid, p_expense uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT m.to_account_id FROM fin.expense_reclassification m WHERE m.tenant_id = p_tenant AND m.expense_voucher_id = p_expense ORDER BY m.step DESC LIMIT 1),
                    (SELECT v.expense_account_id FROM fin.expense_voucher v WHERE v.tenant_id = p_tenant AND v.id = p_expense))
$$;
-- the move against what it says was written, whoever writes it, under the lock of the expense. Of the approver it knows only that they did not ask, did not record the expense
-- and did not make the move before
CREATE FUNCTION fin.check_expense_reclassification() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v record;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal:'||NEW.tenant_id::text||':'||NEW.expense_voucher_id::text, 0));
    SELECT * INTO v FROM fin.expense_voucher x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.expense_voucher_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    IF v.amount <> NEW.amount OR v.currency <> NEW.currency OR NEW.actual_at < v.actual_at OR NEW.approver_id = v.actor_id
       OR NEW.step <> (SELECT coalesce(max(m.step), 0) + 1 FROM fin.expense_reclassification m WHERE m.tenant_id = NEW.tenant_id AND m.expense_voucher_id = NEW.expense_voucher_id)
       OR EXISTS (SELECT FROM fin.expense_reclassification m WHERE m.tenant_id = NEW.tenant_id AND m.expense_voucher_id = NEW.expense_voucher_id AND m.step = NEW.step - 1 AND m.actor_id = NEW.approver_id)
       OR NEW.from_account_id <> fin.expense_account_now(NEW.tenant_id, NEW.expense_voucher_id) THEN RAISE EXCEPTION 'expense_reclassification_voucher_mismatch' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM fin.expense_reversal r WHERE r.tenant_id = NEW.tenant_id AND r.expense_voucher_id = NEW.expense_voucher_id) THEN
        RAISE EXCEPTION 'expense_reclassification_taken_back' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.account a JOIN fin.account f ON f.tenant_id = a.tenant_id AND f.id = NEW.from_account_id AND f.entity_id = a.entity_id
                    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.to_account_id AND a.account_kind = 'EXPENSE')
       OR EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id = NEW.tenant_id AND x.account_id = NEW.to_account_id) THEN
        RAISE EXCEPTION 'expense_reclassification_account_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_id AND j.occurrence_id = NEW.occurrence_id AND j.original_journal_id IS NULL
                      AND j.posted_at = NEW.actual_at AND j.effect_slot = 'fin.expense_reclassification')
       OR (SELECT count(*) FILTER (WHERE l.business_id = v.business_id AND l.site_id = v.site_id AND l.currency = NEW.currency AND l.transaction_amount = NEW.amount
                                     AND ((l.account_id = NEW.to_account_id AND l.debit_base = NEW.amount) OR (l.account_id = NEW.from_account_id AND l.credit_base = NEW.amount))) = 2 AND count(*) = 2
             FROM fin.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.journal_id = NEW.journal_id) IS NOT TRUE THEN
        RAISE EXCEPTION 'expense_reclassification_journal_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
-- and nothing takes back a moved expense from an account where it no longer stands
CREATE FUNCTION fin.guard_expense_reversal_not_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal:'||NEW.tenant_id::text||':'||NEW.expense_voucher_id::text, 0));
    IF fin.expense_account_now(NEW.tenant_id, NEW.expense_voucher_id) <> (SELECT v.expense_account_id FROM fin.expense_voucher v WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.expense_voucher_id) THEN
        RAISE EXCEPTION 'expense_reversal_moved' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION fin.guard_role_not_an_expense() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM fin.expense_voucher v WHERE v.tenant_id = NEW.tenant_id AND v.expense_account_id = NEW.account_id)   -- 175: and the next line
       OR EXISTS (SELECT FROM fin.expense_reclassification m WHERE m.tenant_id = NEW.tenant_id AND m.to_account_id = NEW.account_id) THEN   -- 175
        RAISE EXCEPTION 'account_role_account_has_expenses' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fin.expense_account_now(uuid,uuid), fin.check_expense_reclassification(), fin.guard_expense_reversal_not_moved() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fin.expense_account_now(uuid,uuid) TO c10_definer;
-- named to come before check_expense_reversal (172), which locks the bill: the expense first, then its bill
CREATE TRIGGER a_guard_expense_not_moved BEFORE INSERT ON fin.expense_reversal FOR EACH ROW EXECUTE FUNCTION fin.guard_expense_reversal_not_moved();
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON fin.expense_reclassification FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S3', '');
CREATE TRIGGER check_expense_reclassification BEFORE INSERT ON fin.expense_reclassification FOR EACH ROW EXECUTE FUNCTION fin.check_expense_reclassification();
CREATE TRIGGER preserve_b04_expense_reclassification_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.expense_reclassification FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE fin.expense_reclassification ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fin.expense_reclassification FROM PUBLIC;
GRANT SELECT, INSERT ON fin.expense_reclassification TO c10_definer;
CREATE POLICY c10_definer_select ON fin.expense_reclassification FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON fin.expense_reclassification FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. an expense taken back (the body of 172 and one line)
CREATE OR REPLACE FUNCTION api._expense_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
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
    IF fin.expense_account_now(p_tenant, v.id) <> v.expense_account_id THEN RAISE EXCEPTION 'expense_reversal_moved' USING ERRCODE='23514'; END IF;   -- 175: put it back on its first account first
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

-- ---------------------------------------------------------------- 3. the request (pure: it reads no table)
CREATE FUNCTION api._expense_reclassification_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k <> ALL (ARRAY['expense_voucher_id','expense_account_id','reason']) ORDER BY k COLLATE "C" LIMIT 1;
        IF bad IS NOT NULL THEN bad := bad || ': not of this request';
        ELSE bad := coalesce(api._w4_field_fault(q, 'expense_voucher_id', 'uuid'), api._w4_field_fault(q, 'expense_account_id', 'uuid'), api._w4_field_fault(q, 'reason', 'text')); END IF;
        -- as the reason of an expense taken back (172)
        IF bad IS NULL AND ((q->>'reason') <> btrim(q->>'reason') OR char_length(q->>'reason') > 200 OR (q->>'reason') COLLATE "C" ~ '[[:cntrl:]]'
            OR (q->>'reason') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'reason') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'reason'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'expense_reclassification_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('expense_voucher_id', lower(q->>'expense_voucher_id'), 'expense_account_id', lower(q->>'expense_account_id'), 'reason', q->>'reason');
END $$;

-- ---------------------------------------------------------------- 4. the plan: what another person approves, and everything that would refuse it
-- Refusals, in this order: 23503 expense_reclassification_unknown; 23514 expense_reclassification_taken_back; expense_reclassification_same_account; expense_reclassification_period_closed;
--   expense_reclassification_account_invalid (the new one: an ACTIVE expense account of the same legal entity, in its currency); expense_reclassification_account_has_role;
--   expense_reclassification_old_account_inactive.
-- The approval covers the step and the account it starts from: after another move it no longer fits.
CREATE FUNCTION api._expense_reclassification_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; v record; ent uuid; old uuid; mover uuid; n int; plan jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal:'||p_tenant::text||':'||(q->>'expense_voucher_id'), 0));
    SELECT x.*, (SELECT p.origin_actor_id FROM ops.artifact_provenance p WHERE p.tenant_id = x.tenant_id AND p.artifact_id = x.evidence_id AND p.kind = 'EXPENSE_VOUCHER') AS registrar INTO v
      FROM fin.expense_voucher x WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_reclassification_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM fin.expense_reversal r WHERE r.tenant_id = p_tenant AND r.expense_voucher_id = v.id) THEN
        RAISE EXCEPTION 'expense_reclassification_taken_back' USING ERRCODE='23514'; END IF;
    old := fin.expense_account_now(p_tenant, v.id);
    IF old = (q->>'expense_account_id')::uuid THEN RAISE EXCEPTION 'expense_reclassification_same_account' USING ERRCODE='23514'; END IF;
    SELECT count(*) + 1, (array_agg(m.actor_id ORDER BY m.step DESC))[1] INTO n, mover FROM fin.expense_reclassification m WHERE m.tenant_id = p_tenant AND m.expense_voucher_id = v.id;
    SELECT j.entity_id INTO ent FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.id = v.journal_id;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND f.state <> 'CLOSED' AND (clock_timestamp() AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'expense_reclassification_period_closed' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));   -- so that the new account gets no role meanwhile (167)
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = (q->>'expense_account_id')::uuid AND a.entity_id = ent AND a.account_kind = 'EXPENSE' AND a.state = 'ACTIVE'
                      AND (a.currency IS NULL OR a.currency = v.currency)) THEN
        RAISE EXCEPTION 'expense_reclassification_account_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id = p_tenant AND x.account_id = (q->>'expense_account_id')::uuid) THEN
        RAISE EXCEPTION 'expense_reclassification_account_has_role' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = old AND a.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'expense_reclassification_old_account_inactive' USING ERRCODE='23514'; END IF;
    plan := jsonb_build_object('entity_id', ent, 'business_id', v.business_id, 'site_id', v.site_id, 'from_account_id', old, 'step', n);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('recorded_by', v.actor_id, 'voucher_by', v.registrar, 'moved_by', mover, 'amount', trim_scale(v.amount)::text, 'currency', v.currency,
             'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReclassifyOperatingExpense', 'contract', 'k185.reclassify-operating-expense.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan,
                                                                   'amount', trim_scale(v.amount)::text, 'currency', v.currency)));
END $$;

-- ---------------------------------------------------------------- 5. ReclassifyOperatingExpense
-- Refusals before the plan's: 23514 reclassify_operating_expense_request_invalid (the frame), expense_reclassification_request_invalid (DETAIL the field); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED,
--   tenant not ACTIVE; 42501 authority held (word for word the same for an expense that does not exist); 23505 for a used key.
--   After it: C1E01 enforcement_held:APPROVAL_INVALID, 23514 expense_reclassification_same_person.
CREATE FUNCTION api.reclassify_operating_expense(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); scope uuid; shop record; root uuid; w record; prior ops.command_receipt;
        plan jsonb; no uuid[]; reqid uuid; v record; e record; at timestamptz; s bigint; res jsonb; jid uuid; mid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reclassify_operating_expense_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._expense_reclassification_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReclassifyOperatingExpense acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReclassifyOperatingExpense', 'tenant_id', p_tenant, 'request', q));
    -- authority at the shop of the expense, or at its legal entity when the shop has closed (as 174); an expense that does not exist is refused in the same words
    PERFORM api._aud_context(p_tenant);
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT r.id, coalesce(r.valid_to <= statement_timestamp(), false) AS ended, x.site_id, j.entity_id INTO shop FROM fin.expense_voucher x
      JOIN iam.scope_registry r ON r.tenant_id = x.tenant_id AND r.scope_kind = 'SITE' AND r.site_id = x.site_id JOIN fin.journal j ON j.tenant_id = x.tenant_id AND j.id = x.journal_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid
     ORDER BY (r.valid_to IS NULL OR r.valid_to > statement_timestamp()) DESC, r.valid_from DESC LIMIT 1;
    scope := shop.id;
    IF shop.ended THEN scope := api._entity_scope(p_tenant, shop.entity_id); END IF;
    IF scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, scope, 'ReclassifyOperatingExpense');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReclassifyOperatingExpense');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reclassification.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReclassifyOperatingExpense', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;   -- the request names the expense, and so its shop
        RETURN QUERY SELECT (prior.result_projection->>'expense_reclassification_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'ReclassifyOperatingExpense'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._expense_reclassification_plan(p_tenant, q);                         -- under its locks; what is wrong is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- who asks, who recorded the expense, who registered its voucher, who made the move before: a vote of any of them does not count here
    no := array_remove(ARRAY[w.actor_id, (plan->>'recorded_by')::uuid, (plan->>'voucher_by')::uuid, (plan->>'moved_by')::uuid], NULL);
    reqid := api._approved_request_without(p_tenant, root, 'ReclassifyOperatingExpense', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
      FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
    IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'expense_reclassification_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReclassifyOperatingExpense', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.expense_reclassification',occ::text,h,w.actor_id,at,at,'RECORDED');
    jid := api._post_native_journal(p_tenant, (plan->>'entity_id')::uuid, occ, 'FIN_JOURNAL', 'fin.expense_reclassification', e.policy_version_id, at,
             api._w3_two_lines(q->>'expense_account_id', plan->>'from_account_id', plan->>'business_id', plan->>'site_id', plan->>'amount', plan->>'currency'), NULL);
    PERFORM api._aud_context(p_tenant);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO fin.expense_reclassification (id,tenant_id,version,created_at,updated_at,occurrence_id,expense_voucher_id,step,from_account_id,to_account_id,reason,actual_at,amount,currency,journal_id,actor_id,approver_id,basis_digest)
      VALUES (mid,p_tenant,1,at,at,occ,(q->>'expense_voucher_id')::uuid,(plan->>'step')::int,(plan->>'from_account_id')::uuid,(q->>'expense_account_id')::uuid,q->>'reason',at,(plan->>'amount')::numeric,plan->>'currency',
              jid,w.actor_id,v.approver,plan->>'effect_digest');
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := q || plan || jsonb_build_object('expense_reclassification_id', mid, 'journal_id', jid, 'actual_at', api._w4_instant(at), 'state', 'MOVED', 'enforcement_id', e.enforcement_id,
             'approval_request_id', reqid, 'approved_by', v.approver, 'policy_version_id', e.policy_version_id, 'contract', 'k185.reclassify-operating-expense.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReclassifyOperatingExpense',p_idempotency_key,h,'RECORDED',w.actor_id,scope,'k185.reclassify-operating-expense.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, scope, w.actor_id, occ, 'ReclassifyOperatingExpense', 'fin.expense_reclassification', mid, h);
    RETURN QUERY SELECT mid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. ownership, grants, registry
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_expense_reclassification_request','_expense_reclassification_plan','reclassify_operating_expense') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.reclassify_operating_expense(text,uuid,jsonb,text) TO c10_app_writer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReclassifyOperatingExpense','MONETARY','reclassify_operating_expense','175','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReclassifyOperatingExpense','MANDATORY','{reclassify_operating_expense}','175',
     'B04 ReclassifyOperatingExpense r1 (Center K-185 (6)): synthetic-only, a recorded operating expense moved whole to another expense account, no money moves, always with a second person');
