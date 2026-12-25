-- 172 (PROVISIONAL file number; the final number is set by the Integrator at the train; lane L2, C10-PURCHASE): ReverseOperatingExpense r1, a shop's running cost that was
-- recorded wrongly is taken back.
-- Sources: Center K-167 (8), ruled YES ("the reversal of an expense is the next of these cards, before real use, with a second person"); H-20.3 (reversal by link, never an
-- edit); K-164, K-170 (1) (money comes back into a running drawer of the same shop); 167 (the expense), 113 (the journal engine), 150 and 151 (the drawer), 144 (a bill).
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
-- What it cannot do: when the shop's scope has ended there is no place left where the right counts, so a wrong expense is taken back before its shop is closed; while an account of the
--   expense is not ACTIVE it waits until that account is; money does not go into the drawer of a suspended cashier, whose drawer is closed first.
-- Changes: pay.tender may be the money of a taken back expense; a trigger on fin.open_item_allocation refuses a payment on a bill whose journal is reversed; api._open_item_position (144)
--   says 0 and TAKEN_BACK for it; api.ui_supplier_report and api.ui_supplier_payment_desk (171) list it no more;
--   api.ui_operating_expenses (170) keeps it in the list, with 'taken_back' (when and why) and nothing open.
-- Lock order: the idempotency key, the expense, the custodian or both custodians in one order (150), the open item (087). 144, 149, 151, 167 and 168 take none of the first two.
-- Renumbering: the file name and the '172' in the registry rows. Tests: tests/b04-pay-expense-back-postgres.mjs (receipt key b04_peb_postgres).

DO $check$
BEGIN
    IF to_regclass('fin.expense_voucher') IS NULL OR to_regprocedure('pay.check_w4_cash_tender()') IS NULL THEN RAISE EXCEPTION '172 requires 144, 151, 167 and 171' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api._open_item_position(uuid,uuid)'::regprocedure) <> '08517336a6a2f72ef1941f529056c314e561e7c4f05d206f5443e6a6faae3f64' THEN
        RAISE EXCEPTION '172: the installed position of a bill differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)'::regprocedure) <> '96e32863cb63bb6d5545133edd954c7ad8afda0d6919232bfec34dc4257c0b9f'
       OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api.ui_supplier_payment_desk(text,uuid,uuid,uuid,uuid)'::regprocedure) <> '1cceac9dffcc965bf83dd9f3e5b9163ad7bf75b751388b3964fa63b650dba110'
       OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api.ui_operating_expenses(text,uuid,uuid,uuid)'::regprocedure) <> 'ff18d68aa554e767ca50235d8689d4b8f0ea396f49c4adc81c206005e0f4a5c2' THEN
        RAISE EXCEPTION '172: an installed list of what is owed or spent differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(string_agg(pg_get_constraintdef(c.oid), '|' ORDER BY c.conname),'UTF8')),'hex') FROM pg_constraint c
         WHERE c.conrelid = 'pay.tender'::regclass AND c.conname IN ('tender_facts_of_one_source','tender_cash_out_only')) IS DISTINCT FROM '8e8bca5309ef85ccd5fda133e2832d63ce60caa805f4f395cc918b9c54bb5d2c' THEN
        RAISE EXCEPTION '172: the tender rule differs from the one it extends' USING ERRCODE='55000'; END IF;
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
    UNIQUE (tenant_id, tender_id, id),                                      -- a tender names the reversal that names it
    CONSTRAINT expense_reversal_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reversal_expense_voucher_id_fkey FOREIGN KEY (tenant_id, expense_voucher_id) REFERENCES fin.expense_voucher(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reversal_journal_id_fkey FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_reversal_tender_id_fkey FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX expense_reversal_actor_id_idx ON fin.expense_reversal(actor_id);
CREATE INDEX expense_reversal_approver_id_idx ON fin.expense_reversal(approver_id);
-- the money of a taken back expense: into a drawer, without a party and without a paper of its own; the reversal that names it is there when the transaction ends
ALTER TABLE pay.tender DROP CONSTRAINT tender_facts_of_one_source, DROP CONSTRAINT tender_cash_out_only,
    ADD COLUMN expense_reversal_id uuid,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5 AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id) = 0
        WHEN cash_shift_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, actor_id, approver_id) = 4 AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, evidence_id, actor_id, approver_id) = 5 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id, expense_reversal_id) = 0 END),
    ADD CONSTRAINT tender_cash_out_only CHECK (cash_shift_id IS NULL OR ((direction = 'OUTFLOW' OR expense_reversal_id IS NOT NULL) AND amount > 0)),
    ADD CONSTRAINT tender_has_its_expense_reversal FOREIGN KEY (tenant_id, id, expense_reversal_id) REFERENCES fin.expense_reversal(tenant_id, tender_id, id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX tender_expense_reversal_once ON pay.tender(tenant_id, expense_reversal_id);
CREATE INDEX tender_has_its_expense_reversal_idx ON pay.tender(tenant_id, id, expense_reversal_id);

-- the reversal against what it says was written, whoever writes it. Of the approver it knows only that they did not ask and did not record the expense; the command knows the rest.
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
               'outstanding', CASE WHEN back.taken THEN '0' ELSE trim_scale(i.original_amount - al.fwd + al.rev)::text END,
               'state', CASE WHEN back.taken THEN 'TAKEN_BACK' WHEN al.fwd - al.rev = 0 THEN 'OPEN' WHEN al.fwd - al.rev = i.original_amount THEN 'CLEARED' ELSE 'PARTIAL' END)
      FROM fin.open_item i
      JOIN fin.journal_line x ON x.tenant_id = i.tenant_id AND x.id = i.journal_line_id
      JOIN fin.journal j ON j.tenant_id = x.tenant_id AND j.id = x.journal_id
      JOIN fin.account a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
      -- 172: what was taken back is owed no more. Asked once for the one bill, by the unique index of 084: as a join it can meet every journal with every journal, and row security asks for the marker each time
      CROSS JOIN LATERAL (SELECT count(*) > 0 AS taken FROM fin.journal g WHERE g.tenant_id = j.tenant_id AND g.original_journal_id = j.id) back
      CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NULL), 0) AS fwd,
                                 coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NOT NULL), 0) AS rev
                            FROM fin.open_item_allocation o WHERE o.tenant_id = i.tenant_id AND o.open_item_id = i.id) al
     WHERE i.tenant_id = p_tenant AND i.id = p_open_item
$$;
-- and stands in no list of bills or of what is owed (the bodies of 171; a report as of an earlier moment still shows it)
CREATE OR REPLACE FUNCTION api.ui_supplier_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    place iam.scope_registry;
    is_owner boolean;
    proved boolean := false;
    enters boolean := false;
    only_entity uuid;
    action text;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    IF NOT is_owner THEN
        FOREACH action IN ARRAY ARRAY['MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','PostJournal'] LOOP
            BEGIN
                PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,action);
                proved := true;
                enters := action<>'PostJournal';
                EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL;
            END;
        END LOOP;
        IF NOT proved THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
     WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('supplier_bills','supplier_payables','supplier_payments') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier accounts are read only inside a live synthetic isolation context' USING ERRCODE='55000';
    END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid supplier report request' USING ERRCODE='22023';
    END IF;
    -- A catalog probe names no business. It proves authority and reads no account.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope, or the legal entity they enter bills and payments for.
    IF NOT is_owner AND NOT (enters AND place.scope_kind='ENTITY' AND EXISTS (SELECT FROM org.business_entity be
                                  WHERE be.tenant_id=p_tenant AND be.entity_id=place.entity_id AND be.business_id=p_business)) AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- The selected business and site must be this tenant's and lie under the selected scope.
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- One statement, one snapshot.
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.entity_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at,
               x.site_id, s.name AS site_name, x.credit_base>0 AS is_bill,
               -- 172: taken back since, as the books stood then: neither a bill nor owed
               EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL AND g.created_at<=as_of_time) AS taken_back
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=i.tenant_id AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=x.tenant_id AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=x.tenant_id AND j.id=x.journal_id
          JOIN org.site s ON s.tenant_id=x.tenant_id AND s.id=x.site_id
         WHERE i.tenant_id=p_tenant AND i.created_at<=as_of_time AND x.business_id=p_business AND (p_site IS NULL OR x.site_id=p_site)
           AND (only_entity IS NULL OR i.entity_id=only_entity)
           -- what is owed to a supplier, or paid to him ahead; a customer's debt is another report
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), settled AS MATERIALIZED (
        SELECT o.id, o.open_item_id, o.tender_id, o.occurrence_id, o.allocation_slot, o.amount, o.original_allocation_id,
               CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END AS net
          FROM fin.open_item_allocation o JOIN items i ON i.id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text||CASE WHEN taken_back THEN ':taken_back' ELSE '' END,',' ORDER BY id) FROM items),(SELECT string_agg(id::text,',' ORDER BY id) FROM settled))::text,'UTF8')),'hex') AS fingerprint
    ), balances AS (
        SELECT i.*, coalesce(o.paid,0) AS paid FROM items i LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY open_item_id) o ON o.open_item_id=i.id
    ), listed AS (
        -- bills: every bill with what was paid on it; payables: what still stands, bills and advances
        SELECT CASE WHEN b.is_bill THEN 'BILL' ELSE 'ADVANCE' END AS kind, b.id, b.party_id, b.entity_id, b.site_id, b.site_name, b.currency,
               b.occurrence_id AS bill_occurrence, CASE WHEN NOT b.is_bill THEN coalesce(
                 (SELECT g.id FROM pay.tender g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id),
                 (SELECT min(g.tender_id::text)::uuid FROM fin.open_item_allocation g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id AND g.original_allocation_id IS NOT NULL)) END AS tender_id,
               b.due_date, b.posted_at AS at, b.original_amount AS amount, b.paid,
               NULL::uuid AS reverses
          FROM balances b WHERE NOT b.taken_back AND ((p_report='supplier_bills' AND b.is_bill) OR (p_report='supplier_payables' AND b.original_amount<>b.paid))
        UNION ALL
        -- payments: one row per bill a payment paid, one per reversal of such a row, and what a payment left over as an advance
        SELECT CASE WHEN o.original_allocation_id IS NOT NULL THEN 'REVERSAL' WHEN o.allocation_slot LIKE 'pay.advance_use:%' THEN 'ADVANCE_USED' ELSE 'PAYMENT' END, o.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency,
               i.occurrence_id, o.tender_id, NULL, (SELECT g.posted_at FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.entity_id=i.entity_id
                 AND g.occurrence_id=o.occurrence_id AND g.effect_slot=o.allocation_slot), o.amount, NULL, o.original_allocation_id
          FROM settled o JOIN items i ON i.id=o.open_item_id WHERE p_report='supplier_payments' AND i.is_bill   -- the advance's own side of a use is not a payment
        UNION ALL
        SELECT 'ADVANCE', i.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency, NULL, t.id, NULL, i.posted_at, i.original_amount, NULL, NULL
          FROM items i JOIN pay.tender t ON t.tenant_id=p_tenant AND t.occurrence_id=i.occurrence_id
         WHERE p_report='supplier_payments'   -- a bill has no tender on its occurrence, and neither has a reversal: its advance is no new money
    ), numbered AS (
        SELECT l.*, p.name AS supplier, e.legal_name, m.invoice_number, m.invoice_date, v.description, t.external_ref,
               row_number() OVER (ORDER BY CASE WHEN p_report='supplier_payments' THEN l.at END DESC, p.name, l.party_id, l.due_date, l.at, l.id) AS n
          FROM listed l
          JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=l.party_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=l.entity_id
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=l.bill_occurrence AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=l.bill_occurrence
          LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=l.tender_id
    )
    SELECT jsonb_build_object('as_of',as_of_time,'page',p_page,'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*) FROM numbered)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*) FROM numbered)<=500,
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('id',id,'kind',kind,'business_id',p_business,'site_id',site_id,'site_label',site_name,'supplier_id',party_id,'supplier_label',supplier,
            'entity_id',entity_id,'entity_label',legal_name,'tender_id',tender_id,'currency',currency,'amount',amount::text)
          || CASE WHEN p_report='supplier_payments' THEN jsonb_build_object('paid_at',at,'bank_reference',external_ref,'bill_number',invoice_number,'description',description,'reverses_id',reverses)
             ELSE jsonb_build_object('bill_number',invoice_number,'description',description,'bill_date',invoice_date,'due_date',due_date,'posted_at',at,'paid',paid::numeric(38,8)::text,
               'open',(amount-paid)::numeric(38,8)::text,'state',CASE WHEN paid=0 THEN 'OPEN' WHEN paid=amount THEN 'CLEARED' ELSE 'PARTIAL' END) END
          ORDER BY n),'[]'::jsonb))
      INTO result
      FROM numbered WHERE n>p_page::bigint*500 AND n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;
CREATE OR REPLACE FUNCTION api.ui_supplier_payment_desk(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RecordManualBankTender','AllocateOpenItem'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at, x.business_id, x.site_id, x.credit_base>0 AS is_bill
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
         WHERE i.tenant_id=p_tenant AND i.entity_id=p_entity
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL)   -- 172: taken back, so not owed
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), used AS (
        SELECT o.open_item_id, sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant GROUP BY o.open_item_id
    ), standing AS MATERIALIZED (
        SELECT i.*, i.original_amount-coalesce(u.net, 0) AS still, b.name AS business_name, s.name AS site_name
          FROM items i LEFT JOIN used u ON u.open_item_id=i.id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=i.business_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=i.site_id
         WHERE i.original_amount<>coalesce(u.net, 0)
    ), bills AS (
        SELECT t.*, m.invoice_number, m.invoice_date, v.description, row_number() OVER (ORDER BY t.due_date, t.posted_at, t.id) AS n
          FROM standing t LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=t.occurrence_id AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=t.occurrence_id WHERE t.is_bill AND t.party_id=p_supplier
    ), ahead AS (   -- an advance by the payment it came from: of the payment itself, or of a paid bill that was taken back
        SELECT coalesce(g.id, r.tender_id) AS tender_id, t.business_id, t.business_name, t.site_id, t.site_name, t.currency, sum(t.still) AS still
          FROM standing t LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.occurrence_id=t.occurrence_id
          LEFT JOIN (SELECT o.occurrence_id, min(o.tender_id::text)::uuid AS tender_id FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.original_allocation_id IS NOT NULL GROUP BY o.occurrence_id) r
                 ON r.occurrence_id=t.occurrence_id
         WHERE NOT t.is_bill AND t.party_id=p_supplier GROUP BY 1,2,3,4,5,6
    ), entered AS (   -- who entered each bill, the rule of api._bills_entered_by (168) for all of them at once
        SELECT b.id, coalesce(r.entered_by, o.actor_id) AS who FROM bills b JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=b.occurrence_id
          LEFT JOIN pur.invoice_match_resolution r ON r.tenant_id=p_tenant AND r.occurrence_id=b.occurrence_id WHERE b.n<=1000
    ), agreed AS (SELECT DISTINCT h.tender_id, api._payment_approved_by(p_tenant, h.tender_id) AS who FROM ahead h)
    SELECT jsonb_build_object('entity_id', p_entity, 'supplier_id', p_supplier,
        -- every supplier who is owed something, or who holds money paid ahead: two amounts, never one net amount
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', z.party_id, 'supplier_label', z.name, 'currency', z.currency, 'owed', trim_scale(z.owed)::text, 'bills', z.bills,
                    'first_due', z.first_due, 'paid_ahead', trim_scale(z.paid_ahead)::text) ORDER BY z.first_due, z.name, z.party_id, z.currency), '[]'::jsonb)
                   FROM (SELECT t.party_id, y.name, t.currency, coalesce(sum(t.still) FILTER (WHERE t.is_bill), 0) AS owed, count(*) FILTER (WHERE t.is_bill) AS bills,
                                min(t.due_date) FILTER (WHERE t.is_bill) AS first_due, coalesce(sum(t.still) FILTER (WHERE NOT t.is_bill), 0) AS paid_ahead
                           FROM standing t JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=t.party_id GROUP BY t.party_id, y.name, t.currency) z),
        -- a payment names at most 1000 bills: the ones due first
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'description', b.description, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'posted_at', b.posted_at,
                    'business_id', b.business_id, 'business_label', b.business_name, 'site_id', b.site_id, 'site_label', b.site_name, 'currency', b.currency, 'amount', trim_scale(b.original_amount)::text,
                    'open', trim_scale(b.still)::text) ORDER BY b.n), '[]'::jsonb) FROM bills b WHERE b.n<=1000),
        'more_bills', (SELECT count(*)>1000 FROM bills),
        'advances', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', h.tender_id, 'bank_reference', g.external_ref, 'paid_at', g.actual_at, 'business_id', h.business_id,
                    'business_label', h.business_name, 'site_id', h.site_id, 'site_label', h.site_name, 'currency', h.currency, 'open', trim_scale(h.still)::text,
                    -- the bills whose clerk agreed to this payment: it never pays them (168)
                    'not_for', (SELECT coalesce(jsonb_agg(e.id ORDER BY e.id), '[]'::jsonb) FROM entered e JOIN agreed c ON c.tender_id=h.tender_id WHERE c.who IS NULL OR e.who = ANY (c.who)))
                    ORDER BY g.actual_at, h.tender_id, h.site_id), '[]'::jsonb)
                   FROM ahead h JOIN pay.tender g ON g.tenant_id=p_tenant AND g.id=h.tender_id),
        'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                    ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=p_entity AND b.state='ACTIVE'),
        -- a payment that names no bill is on account: for one shop, to somebody the register knows as a supplier
        'shops', (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', s.id, 'site_label', s.name, 'business_id', b.id, 'business_label', b.name) ORDER BY b.name, s.name, s.id), '[]'::jsonb)
                   FROM org.site s JOIN org.business b ON b.tenant_id=p_tenant AND b.id=s.business_id
                   JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.entity_id=p_entity AND be.association_period @> statement_timestamp()
                  WHERE s.tenant_id=p_tenant AND org.site_state(p_tenant, s.id, statement_timestamp()) IN ('ACTIVE','PAUSED')),
        'suppliers', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', y.id, 'supplier_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                   FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE' AND EXISTS (SELECT FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id
                            AND r.role_key='supplier' AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
                            AND r.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, p_entity))) ORDER BY p.name, p.id LIMIT 1000) y),
        -- the bank's documents that no payment has used yet
        'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('evidence_id', v.artifact_id, 'registered_at', f.created_at) || (d.doc-'schema'-'label') ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                   FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                   JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=p_entity
                   CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                  WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
        -- asked for and not carried out yet; a payment whose bank document was used since is not open any more
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', k.action_key, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                    'can_finish', k.can_finish AND NOT z.void AND NOT z.never, 'vote_not_counted', z.void, 'supplier_id', k.party_id, 'supplier_label', y.name)
                    || CASE k.action_key WHEN 'RecordManualBankTender' THEN jsonb_build_object('payment', k.document-'direction') ELSE jsonb_build_object('use', k.document, 'payment_not_for_bill', z.never) END
                    ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM (SELECT 'RecordManualBankTender' AS action_key, q.*, (q.document->>'party_id')::uuid AS party_id FROM api._ui_open_requests(p_subject, p_tenant, 'RecordManualBankTender') q
                           JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(q.document->>'bank_account_id')::uuid AND b.entity_id=p_entity
                          WHERE NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=(q.document->>'evidence_id')::uuid)
                         UNION ALL
                         SELECT 'AllocateOpenItem', q.*, i.party_id FROM api._ui_open_requests(p_subject, p_tenant, 'AllocateOpenItem') q
                           JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=(q.document->>'open_item_id')::uuid AND i.entity_id=p_entity) k
                   JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=k.party_id
                   -- approved with a vote that does not count: ask again. The bill's clerk agreed to the payment itself: only another payment helps
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, k.action_key, k.document) AS void, k.action_key='AllocateOpenItem'
                       AND coalesce(api._payment_approved_by(p_tenant, (k.document->>'tender_id')::uuid) && api._bills_entered_by(p_tenant, ARRAY[(k.document->>'open_item_id')::uuid]), true) AS never) z
                  WHERE p_supplier IS NULL OR k.party_id=p_supplier)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_operating_expenses(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; everything boolean; ok boolean; ent uuid; cur text;
        lack text[] := '{}'; r text; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT everything AND place.scope_kind<>'BUSINESS' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RecordOperatingExpense'); everything := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    ok := everything;
    IF NOT ok AND place.scope_kind='SITE' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RegisterExpenseEvidence'); ok := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: expenses are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- newest first, 100 at a time; the next page starts after the last expense shown, so a new one never shifts a row
    SELECT x.created_at, x.id INTO edge FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND x.id=p_after AND everything
       AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id);
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'expense_unknown' USING ERRCODE='23503'; END IF;
    IF place.scope_kind='SITE' THEN
        SELECT e.id, e.base_currency INTO ent, cur FROM org.site s JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.association_period @> at
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=be.entity_id WHERE s.tenant_id=p_tenant AND s.id=place.site_id;
        FOREACH r IN ARRAY ARRAY['SUPPLIER_PAYABLE','OWNER_SUSPENSE'] LOOP
            BEGIN PERFORM api._account_role_at(p_tenant, ent, place.business_id, r, at);
            EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || r; END;
        END LOOP;
        PERFORM api._aud_context(p_tenant);
    END IF;
    WITH sheets AS MATERIALIZED (
        SELECT v.artifact_id, v.origin_actor_id=me AS mine, s.id AS site_id, s.name AS site_name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb->'request' AS said
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
         WHERE v.tenant_id=p_tenant AND v.kind='EXPENSE_VOUCHER' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
           -- a voucher proves one expense
           AND NOT EXISTS (SELECT FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
    named AS MATERIALIZED (
        SELECT h.*, a.account_code, y.name AS party_name, b.account_alias, row_number() OVER (ORDER BY h.created_at DESC, h.artifact_id) AS n FROM sheets h
          LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(h.said->>'expense_account_id')::uuid
          LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(h.said->>'party_id')::uuid
          LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(h.said->>'bank_account_id')::uuid
         WHERE everything OR h.mine),
    page AS MATERIALIZED (
        SELECT x.* FROM fin.expense_voucher x WHERE x.tenant_id=p_tenant AND everything AND (place.site_id IS NULL OR x.site_id=place.site_id)
           AND (place.business_id IS NULL OR x.business_id=place.business_id) AND (edge.id IS NULL OR (x.created_at, x.id)<(edge.created_at, edge.id))
         ORDER BY x.created_at DESC, x.id DESC LIMIT 101),
    shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p)
    SELECT jsonb_build_object(
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_id', x.id, 'site_id', x.site_id, 'site_label', s.name, 'paid_from', x.paid_from, 'expense_account_id', x.expense_account_id,
                     'account_code', a.account_code, 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'actual_at', x.actual_at, 'recorded_at', x.created_at, 'description', x.description,
                     'party_id', x.party_id, 'party_label', y.name, 'custodian_id', c.custodian_id, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('site_label', s.name, 'opened_at', c.opened_at) END,
                     'account_alias', b.account_alias, 'external_ref', t.external_ref, 'journal_id', x.journal_id,
                     'mine', x.actor_id=me,
                     -- 172: null, or when and why it was taken back
                     'taken_back', (SELECT jsonb_build_object('at', z.created_at, 'reason', z.reason) FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id))
                     -- owed: how much of it is still to be paid
                     || CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('due_date', i.due_date, 'open', CASE WHEN EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id) THEN '0' ELSE trim_scale(i.original_amount-coalesce(
                          (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id), 0))::text END)
                        ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.expense_account_id
                   LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.party_id LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
                   LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=t.bank_account_id
                   LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id WHERE x.n<=100),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=100 AND EXISTS (SELECT FROM shown z WHERE z.n=101)),
        -- the newest 200. 'expense' is what the voucher says: with voucher_id it is the whole expense
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'account_code', h.account_code,
                       'party_label', h.party_name, 'account_alias', h.account_alias, 'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid),
                       'expense', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not recorded yet, while the voucher is still unused
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void, 'vote_not_counted', z.void, 'site_label', h.site_name, 'account_code', a.account_code, 'party_label', y.name, 'account_alias', b.account_alias,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid), 'expense', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordOperatingExpense') k JOIN sheets h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'RecordOperatingExpense', k.document) AS void) z
                     JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(k.document->>'expense_account_id')::uuid
                     LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(k.document->>'party_id')::uuid
                     LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(k.document->>'bank_account_id')::uuid WHERE everything),
        -- at a shop: what a voucher may name there
        'choices', CASE WHEN place.scope_kind='SITE' THEN jsonb_build_object('site_id', place.site_id, 'currency', cur, 'missing_roles', to_jsonb(lack),
            'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_account_id', a.id, 'account_code', a.account_code) ORDER BY a.account_code, a.id), '[]'::jsonb) FROM fin.account a
                          WHERE a.tenant_id=p_tenant AND a.entity_id=ent AND a.account_kind='EXPENSE' AND a.state='ACTIVE' AND (a.currency IS NULL OR a.currency=cur)
                            AND NOT EXISTS (SELECT FROM fin.account_role_assignment z WHERE z.tenant_id=p_tenant AND z.account_id=a.id)),
            'drawers', (SELECT coalesce(jsonb_agg(jsonb_build_object('custodian_id', c.custodian_id, 'mine', c.custodian_id=me, 'opened_at', c.opened_at) ORDER BY (c.custodian_id=me) DESC, c.opened_at, c.id), '[]'::jsonb)
                          FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id=p_tenant AND e.shift_id=c.id ORDER BY e.event_no DESC LIMIT 1) l ON true
                         WHERE c.tenant_id=p_tenant AND c.site_id=place.site_id AND coalesce(l.state, 'OPEN')='OPEN' AND api._w4_current_member(p_tenant, c.custodian_id)),
            'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                                ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=ent AND b.state='ACTIVE' AND b.currency=cur),
            'bank_documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_evidence_id', v.artifact_id, 'registered_at', f.created_at) || (convert_from(f.object_bytes, 'UTF8')::jsonb-'schema'-'label')
                                ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                       FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                       JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=ent
                      WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND (everything OR v.origin_actor_id=me)
                        AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
            -- who may be named as paid or owed: everybody of the register who is not only a customer
            'parties', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', y.id, 'party_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                          FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE'
                                   AND EXISTS (SELECT FROM mdm.party_role q WHERE q.tenant_id=p_tenant AND q.party_id=p.id AND q.role_key<>'customer' AND q.valid_from<=at AND (q.valid_to IS NULL OR at<q.valid_to)
                                                  AND q.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, ent)))
                                 ORDER BY p.name, p.id LIMIT 1000) y)) END) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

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
        -- as the description of the expense (167): something to read, and no sign that turns the order of the letters round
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
--   ACTIVE; 42501 authority held (word for word the same for an expense that does not exist); 23505 for a used key. After it: C1E01 enforcement_held:APPROVAL_INVALID, 23514 expense_reversal_same_person.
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
    ('ReverseOperatingExpense','MONETARY','reverse_operating_expense','172','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseOperatingExpense','MANDATORY','{reverse_operating_expense}','172',
     'B04 ReverseOperatingExpense r1 (Center K-167 (8)): synthetic-only, a wrongly recorded operating expense taken back whole by a linked reversal, always with a second person');
