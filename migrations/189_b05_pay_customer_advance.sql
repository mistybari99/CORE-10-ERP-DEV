-- 189 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): a customer's advance is taken and used.
-- Sources: Master C-260 RecordCashTender and C-202 AllocateOpenItem ("FIN allocation, not new cash recognition"), C10-DETAIL-SALES-001; H-20.3, H-21.2 (a), H-21.34.
-- Requires 144, 149, 177 to 188. Choices are put to control in K_Corrections.
--
-- Taking it (RecordCashTender, one member more): advance_amount is what is left of the cash after every bill it pays.
--   * It is told and exact: amount less what the bills take, else 23514 cash_tender_advance_mismatch (DETAIL what is owed). So a wrong key never makes an advance: without
--     the member, more than is owed stays CUSTOMER_ADVANCE_HELD as in 177.
--   * Only a customer with a name can have one (23514 cash_tender_advance_without_name, cash_tender_sale_not_named, cash_tender_not_a_customer), and only one who owes this shop
--     nothing more (23514 cash_tender_bills_owed, DETAIL what the other sales owe): old bills are paid first, by the route without a sale.
--   * Cash that is an advance as a whole may come without a paper, like cash for a sale: the advance itself names customer, drawer, person and moment.
--   * A journal 'pay.customer_advance' (debit the drawer's cash, credit the account of CUSTOMER_ADVANCE at the drawer's shop) and a fin.open_item on its credit line.
--   * 55000 CUSTOMER_ADVANCE_OFF by the choice of 188; without the account the hold of the role engine, ACCOUNT_ROLE_UNASSIGNED.
-- Using it (AllocateOpenItem on a customer's bill): open_item_id is the bill of a sale, tender_id the cash that brought the advance.
--   * No money moves: debit the advance, credit the receivable, two allocations of the same cash. The drawer is not touched and no day's cash changes.
--   * Authority at the shop of the sale. The same customer, business, shop and currency. The amount is told and exact: what is left of the advance, or what the sale still owes if
--     that is less; so one cash pays one bill once, and a refund (180, 184) always finds its payment.
--   * No second person: nothing leaves the business, and the customer owes exactly as much less as the business does. A supplier's bill keeps the rules of 149.
--   * A sale paid like this that is taken back gives its money back like any other payment.
-- The second line behind every writer: fin.check_customer_advance (an advance is exactly the rest of one cash of that customer) and pay.check_w3_allocation_tender (whose
--   advance pays what, and that both sides are in the ledger).
-- Lock order as in 177: authority, key, setting, custodian, voucher, the open items in id order.
-- K-3: replaces api.record_cash_tender, api._cash_tender_request and pay.check_w3_allocation_tender (177) and api.allocate_open_item (149), each by body hash.
-- Renumbering: the file name and the '189' in the messages. Tests: tests/b05-customer-advance-postgres.mjs (receipt key b05_customer_advance_postgres).

DO $check$ DECLARE x record; BEGIN
    IF NOT EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid = 'com.sales_setting'::regclass AND a.attname = 'customer_advance_allowed') THEN RAISE EXCEPTION '189 requires 188' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.record_cash_tender(text,uuid,jsonb,text)', 'b4918e3af3371c9407a2d780496dbdfc0647ec64486e91adff474de08774b687'),
        ('api._cash_tender_request(jsonb)', '98057a8e8dc0e9ae80feac3eef82d0da8d90ae97cff110c0ae263225364273f9'),
        ('pay.check_w3_allocation_tender()', '05124cbd3243f267e8ec0474a697902f2eb6ed40af1b3c8a713ffe3eebb7b1e8'),
        ('api.allocate_open_item(text,uuid,jsonb,text)', 'e1ea0f3f8f3fbbcea93d18198a87e4cfb735a7cfbea14577a7555be64a756617')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '189 base differs from the reviewed body of 149 or 177: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. storage: cash that goes out may name the advance it gives back (its writer is 190)
ALTER TABLE pay.tender ADD COLUMN refund_of_advance_id uuid,
    ADD CONSTRAINT tender_refund_of_advance_id_fkey FOREIGN KEY (tenant_id, refund_of_advance_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT,
    DROP CONSTRAINT tender_facts_of_one_source,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5
             AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id, refund_of_allocation_id, refund_of_advance_id) = 0
        -- the money of an expense that was taken back (172): into a drawer, without a party
        WHEN cash_shift_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, actor_id, approver_id) = 4 AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id, refund_of_allocation_id, refund_of_advance_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, actor_id) = 3 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
             AND CASE direction WHEN 'OUTFLOW' THEN approver_id IS NOT NULL AND CASE num_nonnulls(refund_of_allocation_id, refund_of_advance_id) WHEN 0 THEN evidence_id IS NOT NULL WHEN 1 THEN party_id IS NOT NULL AND expense_account_id IS NULL ELSE false END
                  ELSE party_id IS NOT NULL AND num_nonnulls(approver_id, refund_of_allocation_id, refund_of_advance_id) = 0 END
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id, expense_reversal_id, refund_of_allocation_id, refund_of_advance_id) = 0 END);
CREATE INDEX tender_refund_of_advance_id_idx ON pay.tender (tenant_id, refund_of_advance_id);

-- an advance is exactly the rest of one cash of that customer, whoever writes it
CREATE FUNCTION fin.check_customer_advance() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE occ uuid;
BEGIN
    SELECT j.occurrence_id INTO occ FROM fin.journal_line l JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
     WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.journal_line_id AND l.credit_base > 0 AND j.effect_slot = 'pay.customer_advance';
    IF FOUND AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.occurrence_id = occ AND t.direction = 'INFLOW' AND t.party_id = NEW.party_id AND t.currency = NEW.currency
                      AND t.amount = NEW.original_amount + coalesce((SELECT sum(a.amount) FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.tender_id = t.id AND a.occurrence_id = occ), 0)) THEN
        RAISE EXCEPTION 'customer_advance_not_the_rest_of_its_cash' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fin.check_customer_advance() FROM PUBLIC;
CREATE TRIGGER check_customer_advance BEFORE INSERT ON fin.open_item FOR EACH ROW EXECUTE FUNCTION fin.check_customer_advance();

CREATE OR REPLACE FUNCTION pay.check_w3_allocation_tender() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE k record;
BEGIN
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id WHERE a.tender_id <> n.tender_id) THEN
        RAISE EXCEPTION 'open_item_allocation_reversal_other_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.id = n.original_allocation_id JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                WHERE a.occurrence_id <> t.occurrence_id AND t.direction IS DISTINCT FROM 'INFLOW') THEN          -- a customer's: only with the cash that goes back (180)
        RAISE EXCEPTION 'HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                WHERE n.original_allocation_id IS NULL AND (i.party_id IS DISTINCT FROM t.party_id OR i.currency <> t.currency)) THEN
        RAISE EXCEPTION 'open_item_allocation_tender_mismatch' USING ERRCODE='23514'; END IF;
    -- an advance is only used by allocations of the tender it came from; a customer's bill is a debit too, and money coming in pays it (177)
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
                WHERE n.original_allocation_id IS NULL AND l.debit_base > 0
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.direction = 'INFLOW')
                  AND NOT EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.occurrence_id = j.occurrence_id)
                  AND NOT EXISTS (SELECT FROM fin.open_item_allocation r WHERE r.tenant_id = n.tenant_id AND r.tender_id = n.tender_id AND r.occurrence_id = j.occurrence_id AND r.original_allocation_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'open_item_allocation_advance_of_another_tender' USING ERRCODE='23514'; END IF;
    -- a customer's advance (188) pays only by the cash that brought it, and goes back only with a tender that names it; the same cash pays one bill once
    IF EXISTS (SELECT FROM new_rows n JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                 JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id
                WHERE n.original_allocation_id IS NULL AND l.credit_base > 0
                  AND CASE WHEN j.effect_slot = 'pay.customer_advance' THEN t.occurrence_id <> j.occurrence_id AND t.refund_of_advance_id IS DISTINCT FROM n.open_item_id
                           ELSE t.direction IS NOT DISTINCT FROM 'INFLOW' OR t.refund_of_advance_id IS NOT NULL END) THEN
        RAISE EXCEPTION 'open_item_allocation_advance_of_another_tender' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM new_rows n JOIN pay.tender t ON t.tenant_id = n.tenant_id AND t.id = n.tender_id AND t.direction = 'INFLOW' JOIN fin.open_item i ON i.tenant_id = n.tenant_id AND i.id = n.open_item_id
                 JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id AND l.debit_base > 0
                 JOIN fin.open_item_allocation a ON a.tenant_id = n.tenant_id AND a.open_item_id = n.open_item_id AND a.tender_id = n.tender_id AND a.id <> n.id AND a.original_allocation_id IS NULL
                WHERE n.original_allocation_id IS NULL) THEN
        RAISE EXCEPTION 'open_item_allocation_same_cash_twice' USING ERRCODE='23514'; END IF;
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
                WHERE n.original_allocation_id IS NULL AND n.occurrence_id <> t.occurrence_id AND (l.credit_base > 0 OR t.direction IS NOT DISTINCT FROM 'INFLOW')     -- a customer's: both sides (188)
                  AND NOT EXISTS (SELECT FROM fin.journal j JOIN fin.journal_line d ON d.tenant_id = j.tenant_id AND d.journal_id = j.id
                                   WHERE j.tenant_id = n.tenant_id AND j.occurrence_id = n.occurrence_id AND j.effect_slot = CASE WHEN t.direction IS NOT DISTINCT FROM 'INFLOW' THEN replace(n.allocation_slot, 'pay.advance_used:', 'pay.advance_use:') ELSE n.allocation_slot END
                                     AND d.account_id = l.account_id AND d.site_id = l.site_id AND CASE WHEN l.credit_base > 0 THEN d.debit_base ELSE d.credit_base END = n.amount)) THEN
        RAISE EXCEPTION 'open_item_allocation_without_journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. RecordCashTender (177) with what is left over
CREATE OR REPLACE FUNCTION api._cash_tender_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k NOT IN ('cash_shift_id','order_id','party_id','amount','currency','actual_at','evidence_id','advance_amount') ORDER BY k LIMIT 1;
    IF bad IS NULL THEN
        SELECT f.k INTO bad FROM (VALUES (1,'cash_shift_id','uuid',true),(2,'order_id','uuid',false),(3,'party_id','uuid',false),(4,'amount','amount',true),(5,'currency','currency',true),
                (6,'actual_at','instant',false),(7,'evidence_id','uuid',false),(8,'advance_amount','amount',false)) f(n, k, kind, needed)
         WHERE (f.needed OR q ? f.k) AND api._w4_field_fault(q, f.k, f.kind) IS NOT NULL ORDER BY f.n LIMIT 1; END IF;
    IF bad IS NULL AND scale(trim_scale((q->>'amount')::numeric)) > 2 THEN bad := 'amount'; END IF;              -- a bill has two decimals (176)
    IF bad IS NULL AND q ? 'advance_amount' AND (scale(trim_scale((q->>'advance_amount')::numeric)) > 2 OR (q->>'advance_amount')::numeric NOT BETWEEN 0.01 AND (q->>'amount')::numeric) THEN bad := 'advance_amount'; END IF;
    IF bad IS NULL AND NOT q ? 'order_id' THEN bad := CASE WHEN NOT q ? 'party_id' THEN 'order_id' WHEN NOT q ? 'evidence_id' AND (q->>'advance_amount')::numeric IS DISTINCT FROM (q->>'amount')::numeric THEN 'evidence_id' END; END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'record_cash_tender_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('cash_shift_id', lower(q->>'cash_shift_id'), 'order_id', lower(q->>'order_id'), 'party_id', lower(q->>'party_id'),
             'amount', trim_scale((q->>'amount')::numeric)::text, 'currency', q->>'currency', 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz), 'evidence_id', lower(q->>'evidence_id'),
             'advance_amount', trim_scale((q->>'advance_amount')::numeric)::text));
END $$;

CREATE OR REPLACE FUNCTION api.record_cash_tender(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); shift uuid; sh record; sc uuid; w record;
        prior ops.command_receipt; mk uuid; st com.sales_setting; pos jsonb; ord com.customer_order; items uuid[]; bills jsonb; b record; owed numeric; amt numeric; paid_at timestamptz; at timestamptz; pv uuid;
        jid uuid; fx jsonb := '[]'; res jsonb; adv numeric; elsewhere numeric; ent uuid; acct uuid; aid uuid := gen_random_uuid(); left_over jsonb; s bigint; tid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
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
    amt := (q->>'amount')::numeric; adv := coalesce((q->>'advance_amount')::numeric, 0); paid_at := (q->>'actual_at')::timestamptz;
    st := api._sales_setting_at_work(p_tenant, sh.business_id);
    IF st.cash_only_into_own_drawer AND w.actor_id <> sh.custodian_id THEN RAISE EXCEPTION 'cash_tender_not_your_drawer' USING ERRCODE='23514'; END IF;
    IF adv > 0 AND NOT st.customer_advance_allowed THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_ADVANCE_OFF: this business takes no money ahead of a sale; re-entry SetSalesSettings customer_advance_allowed' USING ERRCODE='55000'; END IF;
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
        IF adv > 0 AND api._stands_for_walk_ins(p_tenant, ord.customer_id) THEN RAISE EXCEPTION 'cash_tender_advance_without_name' USING ERRCODE='23514'; END IF;
        items := CASE WHEN ord.open_item_id IS NOT NULL THEN ARRAY[ord.open_item_id] ELSE '{}' END;
    ELSE
        IF api._stands_for_walk_ins(p_tenant, (q->>'party_id')::uuid) THEN RAISE EXCEPTION 'cash_tender_sale_not_named' USING ERRCODE='23514'; END IF;
        IF adv > 0 AND NOT api._is_customer_of(p_tenant, sh.business_id, (q->>'party_id')::uuid, paid_at) THEN RAISE EXCEPTION 'cash_tender_not_a_customer' USING ERRCODE='23514'; END IF;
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
    IF adv = 0 AND owed IS NULL THEN RAISE EXCEPTION 'cash_tender_nothing_owed' USING ERRCODE='23514'; END IF;
    IF adv > 0 THEN
        -- an advance is what is left when the customer owes this shop nothing more
        IF q ? 'order_id' THEN
            SELECT sum(api._order_unpaid(p_tenant, o.open_item_id)) INTO elsewhere FROM com.customer_order o
             WHERE o.tenant_id=p_tenant AND o.customer_id=ord.customer_id AND o.business_id=sh.business_id AND o.site_id=sh.site_id AND o.id<>ord.id AND o.open_item_id IS NOT NULL;
            IF elsewhere > 0 THEN RAISE EXCEPTION 'cash_tender_bills_owed' USING ERRCODE='23514', DETAIL=trim_scale(elsewhere)::text; END IF;
        END IF;
        IF amt - coalesce(owed, 0) <> adv THEN RAISE EXCEPTION 'cash_tender_advance_mismatch' USING ERRCODE='23514', DETAIL=trim_scale(coalesce(owed, 0))::text; END IF;
        SELECT x.entity_id INTO ent FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.id=sc;
        acct := api._account_role_at(p_tenant, ent, sh.business_id, 'CUSTOMER_ADVANCE', paid_at);
    ELSIF amt > owed THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_ADVANCE_HELD: more money than is owed is an advance of the customer; re-entry name what is left over in advance_amount, or give back the change and record what stays' USING ERRCODE='55000', DETAIL=trim_scale(owed)::text; END IF;

    -- ---------------------------------------------------------- write: the tender on its shift, then a journal and an allocation per bill
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',tid::text,h,w.actor_id,paid_at,at,'RECORDED');
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,basis_digest)
      VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',amt,q->>'currency','MANUAL_CASH',coalesce(ord.customer_id,(q->>'party_id')::uuid),'INFLOW',paid_at,(q->>'evidence_id')::uuid,shift,w.actor_id,h);
    FOR b IN SELECT x.order_id, x.open_item_id, x.amount, i.entity_id, l.account_id, l.business_id, l.site_id FROM jsonb_to_recordset(coalesce(bills, '[]')) x(order_id uuid, open_item_id uuid, amount numeric)
               JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id ORDER BY x.open_item_id::text COLLATE "C" LOOP
        jid := api._post_native_journal(p_tenant, b.entity_id, occ, 'FIN_JOURNAL', 'pay.allocation:'||b.open_item_id, pv, paid_at,
                 api._w3_two_lines(pos->>'cash_ledger_account_id', b.account_id::text, b.business_id::text, b.site_id::text, trim_scale(b.amount)::text, q->>'currency'), NULL);
        PERFORM api._aud_context(p_tenant);
        INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,b.open_item_id,occ,'pay.allocation:'||b.open_item_id,b.amount,NULL,tid);
        fx := fx || jsonb_build_object('order_id', b.order_id, 'open_item_id', b.open_item_id, 'amount', trim_scale(b.amount)::text, 'journal_id', jid);
    END LOOP;
    -- what is left over: the shop owes it to the customer
    IF adv > 0 THEN
        jid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'pay.customer_advance', pv, paid_at,
                 api._w3_two_lines(pos->>'cash_ledger_account_id', acct::text, sh.business_id::text, sh.site_id::text, trim_scale(adv)::text, q->>'currency'), NULL);
        PERFORM api._aud_context(p_tenant);
        INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
          SELECT aid,p_tenant,1,at,at,ent,coalesce(ord.customer_id,(q->>'party_id')::uuid),l.id,(paid_at AT TIME ZONE 'UTC')::date,adv,q->>'currency','OPEN'
            FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.journal_id=jid AND l.credit_base>0;
        left_over := jsonb_build_object('advance', jsonb_build_object('open_item_id', aid, 'amount', trim_scale(adv)::text, 'journal_id', jid));
    END IF;
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := jsonb_build_object('subject_ref', tid, 'state', 'RECORDED', 'evidence_ids', CASE WHEN q ? 'evidence_id' THEN jsonb_build_array(q->'evidence_id') ELSE '[]'::jsonb END, 'effect_refs', fx) || coalesce(left_over, '{}');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordCashTender',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c260.record-cash-tender.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordCashTender', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. AllocateOpenItem (149) for a customer's bill
-- what is left of the advance one cash brought; no row: that cash brought none
CREATE FUNCTION api._customer_advance(p_tenant uuid, p_tender uuid) RETURNS TABLE (open_item_id uuid, party_id uuid, currency text, entity_id uuid, business_id uuid, site_id uuid, account_id uuid, amount numeric, left_over numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT i.id, i.party_id, i.currency::text, i.entity_id, l.business_id, l.site_id, l.account_id, i.original_amount, api._order_unpaid(p_tenant, i.id)
      FROM pay.tender t JOIN fin.journal j ON j.tenant_id = p_tenant AND j.occurrence_id = t.occurrence_id AND j.effect_slot = 'pay.customer_advance'
      JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id AND l.credit_base > 0 JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.journal_line_id = l.id
     WHERE t.tenant_id = p_tenant AND t.id = p_tender AND t.direction = 'INFLOW'
$$;

-- who had a hand in a sale: who sold, whose drawer it was, who took money for it, and who put the customer's advance on its bill (K-186 (2)). None of them approves that it comes back
CREATE OR REPLACE FUNCTION com.sale_hands(p_tenant uuid, p_order uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT array_remove(ARRAY[o.sold_by, c.custodian_id], NULL)
           || ARRAY(SELECT t.actor_id FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = a.tender_id WHERE a.tenant_id = p_tenant AND a.open_item_id = o.open_item_id AND t.actor_id IS NOT NULL)
           || ARRAY(SELECT x.actor_id FROM fin.open_item_allocation a JOIN ops.occurrence x ON x.tenant_id = p_tenant AND x.id = a.occurrence_id
                     WHERE a.tenant_id = p_tenant AND a.open_item_id = o.open_item_id AND a.original_allocation_id IS NULL AND x.actor_id IS NOT NULL)
      FROM com.customer_order o LEFT JOIN pay.cash_shift c ON c.tenant_id = p_tenant AND c.id = o.cash_shift_id WHERE o.tenant_id = p_tenant AND o.id = p_order
$$;

-- Refusals after authority, in this order: under the key the stored result or 23505; 23503 customer_advance_unknown; 23514 customer_advance_of_another_customer; 55000
--   CUSTOMER_ADVANCE_OTHER_SITE_HELD; 23514 customer_advance_currency_mismatch; 55000 CUSTOMER_ADVANCE_POLICY_HELD; 23514 customer_advance_nothing_owed; 23505
--   customer_advance_used_up; 23514 customer_advance_amount_mismatch (DETAIL the amount); then the journal engine's own.
CREATE FUNCTION api._use_customer_advance(p_tenant uuid, p_actor uuid, p_scope uuid, q jsonb, p_idempotency_key text, h char)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE flag0 text := current_setting('c10.w3_payment_writer', true); o com.customer_order; prior ops.command_receipt; adv record; receivable uuid; pv uuid; owed numeric; due numeric; at timestamptz; jid uuid;
        res jsonb; s bigint; aid uuid := gen_random_uuid(); used uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.open_item_id = (q->>'open_item_id')::uuid;
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'AllocateOpenItem', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> p_actor THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> p_scope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        aid := (prior.result_projection->>'allocation_id')::uuid;
        RETURN QUERY SELECT aid, prior.id, (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'fin.open_item_allocation' AND a.subject_id = aid AND a.action_key = 'AllocateOpenItem'), true;
        RETURN;
    END IF;
    SELECT * INTO adv FROM api._customer_advance(p_tenant, (q->>'tender_id')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION 'customer_advance_unknown' USING ERRCODE='23503'; END IF;
    IF adv.party_id <> o.customer_id THEN RAISE EXCEPTION 'customer_advance_of_another_customer' USING ERRCODE='23514'; END IF;
    IF (adv.entity_id, adv.business_id, adv.site_id) IS DISTINCT FROM (o.entity_id, o.business_id, o.site_id) THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_ADVANCE_OTHER_SITE_HELD: this advance lies at another shop than the sale, and every site''s cash is its own (H-21.2a); re-entry the transfer rule between sites' USING ERRCODE='55000'; END IF;
    IF adv.currency <> q->>'currency' OR o.currency <> q->>'currency' THEN RAISE EXCEPTION 'customer_advance_currency_mismatch' USING ERRCODE='23514'; END IF;
    pv := api._effect_rule(p_tenant, 'AllocateOpenItem', clock_timestamp());
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: CUSTOMER_ADVANCE_POLICY_HELD: no approval policy is in force for AllocateOpenItem; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||x::text, 0)) FROM (SELECT x FROM unnest(ARRAY[o.open_item_id, adv.open_item_id]) x ORDER BY x::text COLLATE "C") y;
    -- read under the lock: another counter may have used the advance or taken money for the same sale
    owed := CASE WHEN EXISTS (SELECT FROM com.order_cancellation z WHERE z.tenant_id = p_tenant AND z.order_id = o.id) THEN 0 ELSE api._order_unpaid(p_tenant, o.open_item_id) END;
    IF owed <= 0 THEN RAISE EXCEPTION 'customer_advance_nothing_owed' USING ERRCODE='23514'; END IF;
    due := least(owed, api._order_unpaid(p_tenant, adv.open_item_id));
    IF due <= 0 THEN RAISE EXCEPTION 'customer_advance_used_up' USING ERRCODE='23505'; END IF;
    IF (q->>'amount')::numeric <> due THEN RAISE EXCEPTION 'customer_advance_amount_mismatch' USING ERRCODE='23514', DETAIL=trim_scale(due)::text; END IF;

    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.open_item_allocation',occ::text,h,p_actor,at,at,'RECORDED');
    SELECT l.account_id INTO receivable FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id WHERE i.tenant_id = p_tenant AND i.id = o.open_item_id;
    jid := api._post_native_journal(p_tenant, o.entity_id, occ, 'FIN_JOURNAL', 'pay.advance_use:'||adv.open_item_id, pv, at,
             api._w3_two_lines(adv.account_id::text, receivable::text, o.business_id::text, o.site_id::text, trim_scale(due)::text, q->>'currency'), NULL);
    PERFORM api._aud_context(p_tenant);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      VALUES (aid,p_tenant,1,at,at,o.open_item_id,occ,'pay.advance_use:'||adv.open_item_id,due,NULL,(q->>'tender_id')::uuid),
             (used,p_tenant,1,at,at,adv.open_item_id,occ,'pay.advance_used:'||adv.open_item_id,due,NULL,(q->>'tender_id')::uuid);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := q || jsonb_build_object('allocation_id', aid, 'order_id', o.id, 'advance_open_item_id', adv.open_item_id, 'journal_id', jid, 'bill_outstanding_after', trim_scale(owed - due)::text,
             'advance_left_after', trim_scale(api._order_unpaid(p_tenant, adv.open_item_id))::text, 'posted_at', api._instant(at), 'policy_version_id', pv);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AllocateOpenItem',p_idempotency_key,h,'RECORDED',p_actor,p_scope,'c202.allocate-open-item.customer.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, p_scope, p_actor, occ, 'AllocateOpenItem', 'fin.open_item_allocation', aid, h);
    RETURN QUERY SELECT aid, rcp, s, false;
END $$;

CREATE OR REPLACE FUNCTION api.allocate_open_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sale boolean; q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; uses jsonb;
        at timestamptz; s bigint; res jsonb; aid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'allocate_open_item_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._open_item_allocation_request(p_request);                               -- 23514 open_item_allocation_request_invalid
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: AllocateOpenItem acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'AllocateOpenItem', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity of the bill; an unknown bill is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    -- a customer's bill: the customer's own advance pays it, and the right is asked at the shop of the sale (188)
    SELECT x.id INTO sc FROM com.customer_order o JOIN iam.scope_registry x ON x.tenant_id = p_tenant AND x.site_id = o.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL
     WHERE o.tenant_id = p_tenant AND o.open_item_id = (q->>'open_item_id')::uuid;
    sale := FOUND;
    IF NOT sale THEN SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (q->>'open_item_id')::uuid; END IF;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'AllocateOpenItem');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AllocateOpenItem');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item_allocation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    IF sale THEN
        RETURN QUERY SELECT * FROM api._use_customer_advance(p_tenant, w.actor_id, sc, q, p_idempotency_key, h);
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'AllocateOpenItem', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'allocation_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'fin.open_item_allocation'
               AND a.subject_id = (prior.result_projection->>'allocation_id')::uuid AND a.action_key = 'AllocateOpenItem'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._advance_use_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- the money went out by another approval: a vote of this bill's clerk there cannot be made good by one here
    IF api._payment_approved_by(p_tenant, (q->>'tender_id')::uuid) && api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid]) IS NOT FALSE THEN
        RAISE EXCEPTION 'payment_same_person' USING ERRCODE='23514', DETAIL='approval of the payment'; END IF;
    reqid := api._payment_approval(p_tenant, root, 'AllocateOpenItem', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               (SELECT p.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance p ON p.tenant_id = t.tenant_id AND p.artifact_id = t.evidence_id
                 WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid) || api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid]));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'AllocateOpenItem', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.open_item_allocation',occ::text,h,w.actor_id,at,at,'RECORDED');
    uses := api._post_advance_use(p_tenant, occ, e.policy_version_id, at, q, plan);
    PERFORM api._aud_context(p_tenant);
    aid := (uses->0->>'allocation_id')::uuid;
    res := q || jsonb_build_object('allocation_id', aid, 'allocations', uses, 'bill_outstanding_after', plan->>'bill_outstanding_after', 'posted_at', api._instant(at), 'equal_use_no', plan->'equal_use_no',
             'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'policy_version_id', e.policy_version_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AllocateOpenItem',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c202.allocate-open-item.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'AllocateOpenItem', 'fin.open_item_allocation', aid, h);
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._customer_advance(uuid,uuid)','api._use_customer_advance(uuid,uuid,uuid,jsonb,text,char)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
