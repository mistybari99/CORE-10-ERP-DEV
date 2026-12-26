-- 178 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): RecordCashTender, cash from a customer.
-- Sources: Master C-260 RecordCashTender, C-218 (SplitTender stays HELD), T-pay.tender, FE-013; H-20.3, H-21.2a (every site's cash is its own), H-21.34,
-- the Owner's L2-sale order (RecordCashTender on a W4 shift), K-130 (promotion). Requires 144 to 150. Choices are put to control in K_Corrections.
--
-- What it is: money comes into a drawer that is OPEN, and what the customer owes goes down, in one transaction:
--   * one pay.tender (MANUAL_CASH, INFLOW) on the shift; per bill one journal (debit the drawer's cash account, credit the receivable account the bill
--     stands on) and one fin.open_item_allocation. The drawer's position (150) already counts an INFLOW: nothing there changes.
--   * which bill: order_id names a sale; without it party_id names a customer, and the oldest bills of that customer at this site are paid first.
--     Whoever is or was the walk-in customer has no name, so there a sale must be named. A bill of another site is refused as HELD (H-21.2a).
--   * the amount is what stays in the drawer, never the note that was handed over. Less than owed: the rest stays owed. More than owed: HELD
--     CUSTOMER_ADVANCE_HELD, with what is owed in DETAIL: nothing is left without a purpose.
--   * when: actual_at may be absent; then it is the server's time, read once the drawer and the bills are locked. A counter leaves it out, so a clock that
--     is wrong or cut to whole seconds never stops money at the counter. A time that is given is judged as it stands.
--   * the source: evidence_id is required when no sale is named. For a sale it may be absent: the sale itself is the paper. A paper counts once, for cash in
--     and cash out together (the index of 151).
--   * who: allowed RecordCashTender at the site; by the setting cash_only_into_own_drawer (175, default true) only the person who holds the drawer.
--     No second person: money coming in is counted by the one who answers for the drawer and is proven at the close.
--   * the way back of such money is not built: ReverseTenderAllocation is K-1 HELD, and the supplier's reversal (144) would make a supplier's advance of it,
--     so the database refuses a reversal of an INFLOW allocation, whoever writes it.
-- Lock order: authority, key, com.sales_setting (shared), the custodian, the voucher, the open items in id order: the order of 151 and 150.
-- K-3: replaces api.record_cash_tender (074) and pay.check_w3_allocation_tender (149: it took every bill with a debit for an advance), both by body hash.
--   pay.check_w4_cash_tender (151) already lets money in without asking whether the drawer has enough.
-- Changes three constraints of pay.tender (151).
-- Renumbering: the file name and the three '178' at the end.
-- Tests: tests/b05-cash-tender-postgres.mjs (receipt key b05_cash_tender_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._order_unpaid(uuid,uuid)') IS NULL OR to_regprocedure('api._cash_shift_lowest(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('api._w3_two_lines(text,text,text,text,text,text)') IS NULL THEN
        RAISE EXCEPTION '178 requires 144 to 177' USING ERRCODE='55000'; END IF;
    IF (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid = 'pay.tender'::regclass AND c.conname = 'tender_facts_of_one_source') NOT LIKE '%expense_reversal_id%' THEN
        RAISE EXCEPTION '178 extends the tender rule of 172' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'api.record_cash_tender(text,uuid,jsonb,text)'::regprocedure) <> '7b64dfdb5e02d4dccc115d9554c307837fcb5a578acff486ed1b917c1ac3c45c'
       OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'pay.check_w3_allocation_tender()'::regprocedure) <> '860966d14fdc57b4fc1934691603f9c51ced80faa65fe83faf72fd06e1ba88e5' THEN
        RAISE EXCEPTION '178 base differs from the reviewed 074 / 149 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: a drawer's tender goes out with an approver or comes in without one
ALTER TABLE pay.tender DROP CONSTRAINT tender_facts_of_one_source, DROP CONSTRAINT tender_cash_out_only,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5 AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id) = 0
        -- the money of an expense that was taken back (172): into a drawer, without a party
        WHEN cash_shift_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, actor_id, approver_id) = 4 AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, actor_id) = 3 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
             AND CASE direction WHEN 'OUTFLOW' THEN num_nonnulls(evidence_id, approver_id) = 2 ELSE party_id IS NOT NULL AND approver_id IS NULL END
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id, expense_reversal_id) = 0 END),
    ADD CONSTRAINT tender_cash_positive CHECK (cash_shift_id IS NULL OR amount > 0);

-- the check behind every writer of an allocation: the 149 body, and money that comes in pays a customer's bill
CREATE OR REPLACE FUNCTION pay.check_w3_allocation_tender() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k record;
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE a.tender_id <> n.tender_id) THEN
        RAISE EXCEPTION 'open_item_allocation_reversal_other_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                WHERE a.occurrence_id <> t.occurrence_id) THEN
        RAISE EXCEPTION 'HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                WHERE n.original_allocation_id IS NULL AND (i.party_id IS DISTINCT FROM t.party_id OR i.currency <> t.currency)) THEN
        RAISE EXCEPTION 'open_item_allocation_tender_mismatch' USING ERRCODE='23514'; END IF;
    -- an advance is only used by allocations of the tender it came from; a customer's bill is a debit too, and money coming in pays it (178)
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
                WHERE n.original_allocation_id IS NULL AND l.debit_base > 0
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.direction = 'INFLOW')
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.occurrence_id = j.occurrence_id)
                  AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id = n.tenant_id AND r.tender_id = n.tender_id AND r.occurrence_id = j.occurrence_id AND r.original_allocation_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'open_item_allocation_advance_of_another_tender' USING ERRCODE='23514'; END IF;
    -- in its tender's own occurrence a bill takes the money, a supplier's what goes out and a customer's what comes in; in any other what bills get and advances give is the same amount, shop by shop
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.original_allocation_id IS NULL
                GROUP BY n.tenant_id, n.tender_id, n.occurrence_id, t.occurrence_id, t.direction, l.business_id, l.site_id
               HAVING CASE WHEN n.occurrence_id = t.occurrence_id THEN bool_or(CASE WHEN t.direction IS NOT DISTINCT FROM 'INFLOW' THEN l.credit_base > 0 ELSE l.debit_base > 0 END) ELSE sum(CASE WHEN l.debit_base > 0 THEN -n.amount ELSE n.amount END) <> 0 END) THEN
        RAISE EXCEPTION 'open_item_allocation_without_money' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT DISTINCT n.tenant_id, n.tender_id FROM new_rows n WHERE n.original_allocation_id IS NULL ORDER BY 1, 2 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.tender_allocation:'||k.tenant_id::text||':'||k.tender_id::text, 0));
        IF (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a
              JOIN fin.open_item i ON i.tenant_id = a.tenant_id AND i.id = a.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
             WHERE a.tenant_id = k.tenant_id AND a.tender_id = k.tender_id
               AND CASE WHEN (SELECT t.direction FROM pay.tender t WHERE t.tenant_id = k.tenant_id AND t.id = k.tender_id) IS NOT DISTINCT FROM 'INFLOW' THEN l.debit_base > 0 ELSE l.credit_base > 0 END)
           > (SELECT t.amount FROM pay.tender t WHERE t.tenant_id = k.tenant_id AND t.id = k.tender_id) THEN
            RAISE EXCEPTION 'open_item_allocation_exceeds_tender' USING ERRCODE='23514'; END IF;
    END LOOP;
    -- what a bill gets from an advance is in the ledger too: the journal of the same occurrence and slot takes this amount off the bill's own account
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                WHERE n.original_allocation_id IS NULL AND n.occurrence_id <> t.occurrence_id AND l.credit_base > 0
                  AND NOT EXISTS (SELECT FROM fin.journal j JOIN fin.journal_line d ON d.tenant_id = j.tenant_id AND d.journal_id = j.id
                                   WHERE j.tenant_id = n.tenant_id AND j.occurrence_id = n.occurrence_id AND j.effect_slot = n.allocation_slot AND d.account_id = l.account_id
                                     AND d.site_id = l.site_id AND d.debit_base = n.amount)) THEN
        RAISE EXCEPTION 'open_item_allocation_without_journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;

-- a customer's cash has no way back yet: the second line behind every writer of a reversal
CREATE FUNCTION pay.check_customer_cash_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.direction = 'INFLOW') THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_CASH_REVERSAL_HELD: money taken from a customer cannot be taken off the bill by link yet; re-entry ReverseTenderAllocation (C-219)' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.check_customer_cash_reversal() FROM PUBLIC;
CREATE TRIGGER check_customer_cash_reversal BEFORE INSERT ON fin.open_item_allocation FOR EACH ROW WHEN (NEW.original_allocation_id IS NOT NULL) EXECUTE FUNCTION pay.check_customer_cash_reversal();

-- ---------------------------------------------------------------- 2. the request (pure: it reads no table)
CREATE FUNCTION api._cash_tender_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k NOT IN ('cash_shift_id','order_id','party_id','amount','currency','actual_at','evidence_id') ORDER BY k LIMIT 1;
    IF bad IS NULL THEN
        SELECT f.k INTO bad FROM (VALUES (1,'cash_shift_id','uuid',true),(2,'order_id','uuid',false),(3,'party_id','uuid',false),(4,'amount','amount',true),(5,'currency','currency',true),
                (6,'actual_at','instant',false),(7,'evidence_id','uuid',false)) f(n, k, kind, needed)
         WHERE (f.needed OR q ? f.k) AND api._w4_field_fault(q, f.k, f.kind) IS NOT NULL ORDER BY f.n LIMIT 1; END IF;
    IF bad IS NULL AND scale(trim_scale((q->>'amount')::numeric)) > 2 THEN bad := 'amount'; END IF;              -- a bill has two decimals (177)
    IF bad IS NULL AND NOT q ? 'order_id' THEN bad := CASE WHEN NOT q ? 'party_id' THEN 'order_id' WHEN NOT q ? 'evidence_id' THEN 'evidence_id' END; END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'record_cash_tender_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('cash_shift_id', lower(q->>'cash_shift_id'), 'order_id', lower(q->>'order_id'), 'party_id', lower(q->>'party_id'),
             'amount', trim_scale((q->>'amount')::numeric)::text, 'currency', q->>'currency', 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz), 'evidence_id', lower(q->>'evidence_id')));
END $$;

-- ---------------------------------------------------------------- 3. RecordCashTender (C-260)
-- Result: result_id (the tender), command_receipt_id, audit_seq, replayed. The receipt's projection: {subject_ref, state 'RECORDED', evidence_ids, effect_refs
--   (one per bill: open_item_id, order_id, amount, journal_id)}.
-- Refusals after authority, in this order: 23514 record_cash_tender_request_invalid (DETAIL the member); 55000 SYNTHETIC_CONTEXT_REQUIRED; under the key the
--   stored result or 23505; 55000 SALES_SETTINGS_MISSING; 23514 cash_tender_not_your_drawer; 23514 cash_tender_in_future; 23503 cash_tender_evidence_unknown;
--   under the custodian's lock 23514 cash_tender_shift_state, cash_tender_currency_mismatch, cash_tender_before_last_event; 23505 cash_tender_paper_used;
--   55000 CASH_TENDER_POLICY_HELD; the bill: 23503 cash_tender_order_unknown, 55000 CASH_TENDER_OTHER_SITE_HELD, 23514 cash_tender_order_of_another_customer,
--   cash_tender_before_sale, or without a sale 23514 cash_tender_sale_not_named; 23514 cash_tender_nothing_owed; 55000 CUSTOMER_ADVANCE_HELD (DETAIL what is
--   owed); then the journal engine's own.
CREATE OR REPLACE FUNCTION api.record_cash_tender(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); shift uuid; sh record; sc uuid; w record;
        prior ops.command_receipt; mk uuid; st com.sales_setting; pos jsonb; ord com.customer_order; items uuid[]; bills jsonb; b record; owed numeric; amt numeric; paid_at timestamptz; at timestamptz; pv uuid;
        jid uuid; fx jsonb := '[]'; res jsonb; s bigint; tid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'record_cash_tender_request_invalid' USING ERRCODE='23514'; END IF;
    IF ops._s4_uuid(q->'cash_shift_id') IS NOT TRUE THEN RAISE EXCEPTION 'record_cash_tender_request_invalid' USING ERRCODE='23514', DETAIL='cash_shift_id'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    shift := (q->>'cash_shift_id')::uuid;
    -- authority at the site of the shift; an unknown shift is refused as authority
    PERFORM api._aud_context(p_tenant);
    SELECT c.site_id, c.custodian_id, l.business_id INTO sh FROM pay.cash_shift c JOIN org.site l ON l.tenant_id = p_tenant AND l.id = c.site_id WHERE c.tenant_id = p_tenant AND c.id = shift;
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.site_id = sh.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordCashTender');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordCashTender');
    q := api._cash_tender_request(q);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordCashTender acts only inside a live synthetic isolation context; re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordCashTender', 'tenant_id', p_tenant, 'request', q));
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_tender.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RecordCashTender',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT t.id, prior.id, (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='pay.tender' AND a.subject_id=t.id AND a.action_key='RecordCashTender'), true
          FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.occurrence_id=prior.occurrence_id AND t.tender_slot='pay.tender';
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    amt := (q->>'amount')::numeric; paid_at := (q->>'actual_at')::timestamptz;
    st := api._sales_setting_at_work(p_tenant, sh.business_id);
    IF st.cash_only_into_own_drawer AND w.actor_id <> sh.custodian_id THEN RAISE EXCEPTION 'cash_tender_not_your_drawer' USING ERRCODE='23514'; END IF;
    IF paid_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_tender_in_future' USING ERRCODE='23514'; END IF;
    IF q ? 'evidence_id' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id=p_tenant AND e.id=(q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cash_tender_evidence_unknown' USING ERRCODE='23503'; END IF;

    -- ---------------------------------------------------------- the drawer, under its custodian's lock (150)
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||sh.custodian_id::text, 0));
    pos := api._cash_shift_position(p_tenant, shift);
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_tender_shift_state' USING ERRCODE='23514'; END IF;
    IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'cash_tender_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF paid_at IS NULL THEN paid_at := clock_timestamp(); END IF;                                              -- the drawer is locked: no event can come before this
    IF paid_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'cash_tender_before_last_event' USING ERRCODE='23514'; END IF;
    IF q ? 'evidence_id' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_voucher:'||p_tenant::text||':'||(q->>'evidence_id'), 0));
        IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=(q->>'evidence_id')::uuid AND x.cash_shift_id IS NOT NULL) THEN
            RAISE EXCEPTION 'cash_tender_paper_used' USING ERRCODE='23505'; END IF;
    END IF;
    pv := api._effect_rule(p_tenant, 'RecordCashTender', clock_timestamp());
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: CASH_TENDER_POLICY_HELD: no approval policy is in force for RecordCashTender; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;

    -- ---------------------------------------------------------- the bills: the sale named, or the customer's own, oldest first
    IF q ? 'order_id' THEN
        SELECT o.* INTO ord FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.id=(q->>'order_id')::uuid AND o.business_id=sh.business_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'cash_tender_order_unknown' USING ERRCODE='23503'; END IF;
        IF ord.site_id <> sh.site_id THEN
            RAISE EXCEPTION 'HELD: CASH_TENDER_OTHER_SITE_HELD: this sale was made at another site than the drawer''s, and every site''s cash is its own (H-21.2a); re-entry the transfer rule between sites' USING ERRCODE='55000'; END IF;
        IF q ? 'party_id' AND ord.customer_id <> (q->>'party_id')::uuid THEN RAISE EXCEPTION 'cash_tender_order_of_another_customer' USING ERRCODE='23514'; END IF;
        IF paid_at < ord.sold_at THEN RAISE EXCEPTION 'cash_tender_before_sale' USING ERRCODE='23514'; END IF;
        items := CASE WHEN ord.open_item_id IS NOT NULL THEN ARRAY[ord.open_item_id] ELSE '{}' END;
    ELSE
        IF api._stands_for_walk_ins(p_tenant, (q->>'party_id')::uuid) THEN RAISE EXCEPTION 'cash_tender_sale_not_named' USING ERRCODE='23514'; END IF;
        SELECT coalesce(array_agg(o.open_item_id), '{}') INTO items FROM com.customer_order o
         WHERE o.tenant_id=p_tenant AND o.customer_id=(q->>'party_id')::uuid AND o.business_id=sh.business_id AND o.site_id=sh.site_id AND o.currency=q->>'currency' AND o.sold_at<=paid_at
           AND api._order_unpaid(p_tenant, o.open_item_id) > 0;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||x::text, 0)) FROM (SELECT x FROM unnest(items) x ORDER BY x::text COLLATE "C") y;
    -- read again: another drawer may have taken money for the same bill while this one waited
    WITH o AS (SELECT c.id, c.open_item_id, c.sold_at, api._order_unpaid(p_tenant, c.open_item_id) AS due FROM com.customer_order c WHERE c.tenant_id=p_tenant AND c.open_item_id = ANY (items)),
         r AS (SELECT o.*, coalesce(sum(o.due) OVER (ORDER BY o.sold_at, o.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before FROM o WHERE o.due > 0)
    SELECT sum(r.due), jsonb_agg(jsonb_build_object('order_id', r.id, 'open_item_id', r.open_item_id, 'amount', least(r.due, amt - r.before)) ORDER BY r.sold_at, r.id) FILTER (WHERE r.before < amt)
      INTO owed, bills FROM r;
    IF owed IS NULL THEN RAISE EXCEPTION 'cash_tender_nothing_owed' USING ERRCODE='23514'; END IF;
    IF amt > owed THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_ADVANCE_HELD: more money than is owed is an advance of the customer; re-entry the advance card (give back the change and record what stays)' USING ERRCODE='55000', DETAIL=trim_scale(owed)::text; END IF;

    -- ---------------------------------------------------------- write: the tender on its shift, then a journal and an allocation per bill
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',tid::text,h,w.actor_id,paid_at,at,'RECORDED');
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,basis_digest)
      VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',amt,q->>'currency','MANUAL_CASH',coalesce(ord.customer_id,(q->>'party_id')::uuid),'INFLOW',paid_at,(q->>'evidence_id')::uuid,shift,w.actor_id,h);
    FOR b IN SELECT x.order_id, x.open_item_id, x.amount, i.entity_id, l.account_id, l.business_id, l.site_id FROM jsonb_to_recordset(bills) x(order_id uuid, open_item_id uuid, amount numeric)
               JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id ORDER BY x.open_item_id::text COLLATE "C" LOOP
        jid := api._post_native_journal(p_tenant, b.entity_id, occ, 'FIN_JOURNAL', 'pay.allocation:'||b.open_item_id, pv, paid_at,
                 api._w3_two_lines(pos->>'cash_ledger_account_id', b.account_id::text, b.business_id::text, b.site_id::text, trim_scale(b.amount)::text, q->>'currency'), NULL);
        PERFORM api._aud_context(p_tenant);
        INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,b.open_item_id,occ,'pay.allocation:'||b.open_item_id,b.amount,NULL,tid);
        fx := fx || jsonb_build_object('order_id', b.order_id, 'open_item_id', b.open_item_id, 'amount', trim_scale(b.amount)::text, 'journal_id', jid);
    END LOOP;
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := jsonb_build_object('subject_ref', tid, 'state', 'RECORDED', 'evidence_ids', CASE WHEN q ? 'evidence_id' THEN jsonb_build_array(q->'evidence_id') ELSE '[]'::jsonb END, 'effect_refs', fx);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordCashTender',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c260.record-cash-tender.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordCashTender', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

REVOKE ALL ON FUNCTION api._cash_tender_request(jsonb) FROM PUBLIC;
ALTER FUNCTION api._cash_tender_request(jsonb) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.record_cash_tender(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 4. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('RecordCashTender', 'record_cash_tender', '074', '178');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordCashTender','MANDATORY','{record_cash_tender}','178','L2-sale C-260 RecordCashTender r1: synthetic-only cash from a customer into an open drawer, tender, journal and allocation in one transaction');
