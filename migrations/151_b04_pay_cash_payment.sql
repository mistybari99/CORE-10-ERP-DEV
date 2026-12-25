-- 151 PROVISIONAL NUMBER (card W4 #180, lane L2, C10-PURCHASE), stacked on 150 (the cash shift engine). The final number is set on issue
-- #113 by the Integrator.
-- A supplier paid in cash out of a cashier's drawer. Private, as the bank payment of 137: it opens no public command.
-- Sources: control's ruling K-145 (4) ("it comes with W4 as a cash-out on a cash shift, voucher evidence, second-person approval"), (5) (the
-- remainder is a supplier advance at once) and K-146 (3), (5) (the tender names its shift; a shift on HOLD takes no tender); H-20.3; H-21.2 (a).
-- The Master names no command for it: C-260 RecordCashTender is inflow only and speaks of a "separate cash expense action" (K-139). The
-- request form below is therefore this engine's own.
--
-- What one call writes, in one transaction: the tender (kind MANUAL_CASH, on the shift), and through the helpers of 137 per bill one
-- journal Dr payable / Cr the drawer's cash account and one allocation, and for a remainder one journal Dr supplier advance / Cr cash with
-- the supplier's open item. So the drawer's expected amount and the cash account fall by exactly what was handed out.
-- Rules on top of those of a bank payment:
--   * the money comes from the running shift of one cashier at one site: not on HOLD, not closed, not dated before the shift opened or
--     into a past HOLD, never more than the drawer held at that moment and ever after, by the dates of its own records;
--   * three roles, at least two persons: p_actor records, the custodian pays, and p_approver is neither of them;
--   * one voucher pays once: an evidence artifact stands under one cash payment only;
--   * the bills are owed at the drawer's own site. A bill of another site or business is HELD: its journal would move cash between two
--     sites (H-21.2 (a)), which has no rule yet. The advance falls at the drawer's site and business.
-- A wrong allocation is corrected by api._reverse_supplier_payment_allocation of 137, unchanged: the bill opens again, the supplier owes the
-- amount, and the drawer does not move, because the cash is gone.
-- For the caller: the engine compares persons, it proves no authority; that p_approver approved exactly this request is the command's part.
-- Still HELD: cash from customers (INFLOW, B05), a payment that names no bill, another currency, cash back from a supplier.

DO $$ BEGIN
    IF to_regprocedure('api._record_cash_shift_action(uuid,uuid,uuid,jsonb,jsonb)') IS NULL OR to_regprocedure('api._plan_payment_allocations(uuid,uuid,uuid,text,timestamptz,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'the cash payment writer requires the supplier payment engine and the cash shift engine' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 0. storage: a tender is a bank's, a drawer's, or neither
-- (neither: the customer tenders of B05, which have no writer)
ALTER TABLE pay.tender DROP CONSTRAINT tender_cash_shift_unadmitted, DROP CONSTRAINT tender_bank_facts_all_or_none,
    ADD COLUMN actor_id uuid,
    ADD COLUMN approver_id uuid,
    ADD CONSTRAINT tender_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES iam.principal(id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_approver_id_fkey FOREIGN KEY (approver_id) REFERENCES iam.principal(id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 6 AND num_nonnulls(cash_shift_id, actor_id, approver_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, direction, actual_at, evidence_id, actor_id, approver_id) = 6 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id) = 0 END),
    ADD CONSTRAINT tender_cash_other_approver CHECK (approver_id <> actor_id),
    ADD CONSTRAINT tender_cash_out_only CHECK (cash_shift_id IS NULL OR (direction = 'OUTFLOW' AND amount > 0));
CREATE UNIQUE INDEX tender_cash_voucher_once ON pay.tender(tenant_id, evidence_id) WHERE cash_shift_id IS NOT NULL;
CREATE INDEX tender_actor_id_idx ON pay.tender(actor_id);
CREATE INDEX tender_approver_id_idx ON pay.tender(approver_id);

-- a cash tender against its drawer, whoever writes it: the second line behind the writer, as 137 has for an allocation
CREATE FUNCTION pay.check_w4_cash_tender() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE pos jsonb; who uuid;
BEGIN
    PERFORM pol.require_read_committed();                                            -- what is read after the lock must be newer than the lock
    SELECT s.custodian_id INTO who FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.cash_shift_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||NEW.tenant_id::text||':'||who::text, 0));
    pos := api._cash_shift_position(NEW.tenant_id, NEW.cash_shift_id);
    IF pos IS NULL OR pos->>'state' <> 'OPEN' OR pos->>'currency' <> NEW.currency OR NEW.approver_id = who OR NEW.actual_at < (pos->>'frozen_until')::timestamptz
       OR NEW.actual_at > clock_timestamp() OR (NEW.direction = 'OUTFLOW' AND NEW.amount > api._cash_shift_lowest(NEW.tenant_id, NEW.cash_shift_id, NEW.actual_at)) THEN
        RAISE EXCEPTION 'tender_cash_shift_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.check_w4_cash_tender() FROM PUBLIC;
CREATE TRIGGER tender_fits_its_drawer BEFORE INSERT ON pay.tender FOR EACH ROW WHEN (NEW.cash_shift_id IS NOT NULL) EXECUTE FUNCTION pay.check_w4_cash_tender();

-- ---------------------------------------------------------------- 1. the request (pure: it reads no table)
CREATE FUNCTION api._cash_payment_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('site_id','custodian_id','party_id','amount','currency','actual_at','evidence_id')) THEN bad := 'request: unknown key';
    ELSE SELECT x.fault INTO bad FROM (SELECT f.n, api._w4_field_fault(q, f.k, f.kind) AS fault FROM (VALUES (1,'site_id','uuid'),(2,'custodian_id','uuid'),(3,'party_id','uuid'),
            (4,'amount','amount'),(5,'currency','currency'),(6,'actual_at','instant'),(7,'evidence_id','uuid')) f(n, k, kind)) x WHERE x.fault IS NOT NULL ORDER BY x.n LIMIT 1;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'cash_payment_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('site_id', lower(q->>'site_id'), 'custodian_id', lower(q->>'custodian_id'), 'party_id', lower(q->>'party_id'), 'amount', trim_scale((q->>'amount')::numeric)::text,
             'currency', q->>'currency', 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz), 'evidence_id', lower(q->>'evidence_id'));
END $$;

-- ---------------------------------------------------------------- 2. the cash payment
-- p_allocations: [{open_item_id, amount}] as in 137. p_basis: {} or, exactly when the payment is larger than its allocations,
--   {advance_account_id}.
-- Result: {tender_id, cash_shift_id, state 'RECORDED', allocations, advance, totals, payload_hash, replayed} (allocations and advance as in 137).
-- Refusals, in this order: 23514 cash_payment_post_invalid (arguments, basis), 23514 cash_payment_request_invalid, 23514
--   supplier_payment_request_invalid (the list), 23514 cash_payment_same_person; those of api._w4_enter; under the occurrence lock the stored result, or 23505
--   cash_payment_effect_conflict; 55000 HELD: PAYMENT_WITHOUT_BILL_HELD; 23514 cash_payment_in_future; 23503 cash_payment_actor_unknown,
--   cash_payment_approver_unknown, cash_payment_custodian_unknown, cash_payment_party_unknown, cash_payment_evidence_unknown; under the custodian's lock 23503
--   cash_payment_no_shift, 23514 cash_payment_shift_state, cash_payment_currency_mismatch, cash_payment_before_last_event,
--   cash_payment_not_enough_cash, 23505 cash_payment_voucher_used; per bill the refusals of 137, then 55000 HELD: CASH_PAYMENT_OTHER_SITE_HELD;
--   23514 supplier_payment_exceeds_tender, cash_payment_basis_mismatch, cash_payment_account_invalid (the advance account: also a bank's or a
--   drawer's); then the 113 engine's own.
CREATE FUNCTION api._post_supplier_cash_payment(p_tenant uuid, p_occurrence uuid, p_actor uuid, p_approver uuid, p_policy_version uuid, p_request jsonb, p_allocations jsonb, p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true);
        q jsonb; b jsonb := p_basis; al jsonb; digest text; old record; pos jsonb; sid uuid; bills jsonb; eff jsonb; paid numeric; rest numeric; paid_at timestamptz; at timestamptz;
        tid uuid := gen_random_uuid(); ent uuid; adv uuid; k text;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_actor IS NULL OR p_approver IS NULL OR p_policy_version IS NULL OR b IS NULL OR jsonb_typeof(b) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(b) x WHERE x <> 'advance_account_id')
       OR (b ? 'advance_account_id' AND api._w3_field_fault(b, 'advance_account_id', 'uuid') IS NOT NULL) THEN
        RAISE EXCEPTION 'cash_payment_post_invalid' USING ERRCODE='23514'; END IF;
    q := api._cash_payment_request(p_request);                                       -- 23514 cash_payment_request_invalid
    al := api._payment_allocation_list(p_allocations);                               -- 23514 supplier_payment_request_invalid
    IF p_approver IN (p_actor, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'cash_payment_same_person' USING ERRCODE='23514'; END IF;
    adv := (b->>'advance_account_id')::uuid; paid_at := (q->>'actual_at')::timestamptz;
    digest := api._payload_hash(jsonb_build_object('request', q, 'actor_id', p_actor, 'approver_id', p_approver, 'policy_version_id', p_policy_version, 'advance_account_id', adv,
                'allocations', (SELECT jsonb_agg(e - 'n' ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e)));
    PERFORM api._w4_enter(p_tenant);
    -- lock order, always: the occurrence, the custodian, the voucher, the ledger account of the advance, the open items in id order
    -- (one call per transaction does not deadlock; a transaction with several calls of this engine may end 40P01, or make another end so)
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));

    -- ---------------------------------------------------------- idempotent replay on the occurrence, before any other read
    SELECT x.id, x.amount, x.cash_shift_id, x.basis_digest INTO old FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.occurrence_id = p_occurrence AND x.tender_slot = 'pay.tender';
    IF FOUND THEN
        IF old.basis_digest IS DISTINCT FROM digest THEN RAISE EXCEPTION 'cash_payment_effect_conflict' USING ERRCODE='23505'; END IF;
        eff := api._payment_effects(p_tenant, p_occurrence, old.id);
        SELECT sum((e->>'amount')::numeric) INTO paid FROM jsonb_array_elements(eff->'allocations') e;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN eff || jsonb_build_object('tender_id', old.id, 'cash_shift_id', old.cash_shift_id, 'state', 'RECORDED', 'payload_hash', digest, 'replayed', true,
                 'totals', jsonb_build_object('tender', trim_scale(old.amount)::text, 'allocated', trim_scale(paid)::text, 'unallocated', trim_scale(old.amount - paid)::text));
    END IF;

    IF al = '[]'::jsonb THEN
        RAISE EXCEPTION 'HELD: PAYMENT_WITHOUT_BILL_HELD: a payment that names no bill is a pure advance to the supplier; re-entry a control ruling on advances without a bill'
            USING ERRCODE='55000'; END IF;
    IF paid_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_payment_in_future' USING ERRCODE='23514'; END IF;
    IF NOT api._w4_current_member(p_tenant, p_actor) THEN RAISE EXCEPTION 'cash_payment_actor_unknown' USING ERRCODE='23503'; END IF;
    IF NOT api._w4_current_member(p_tenant, p_approver) THEN RAISE EXCEPTION 'cash_payment_approver_unknown' USING ERRCODE='23503'; END IF;
    IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'cash_payment_custodian_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (q->>'party_id')::uuid) THEN RAISE EXCEPTION 'cash_payment_party_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN RAISE EXCEPTION 'cash_payment_evidence_unknown' USING ERRCODE='23503'; END IF;

    -- ---------------------------------------------------------- the drawer, under its custodian's lock (150)
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0));
    SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid
       AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_payment_no_shift' USING ERRCODE='23503'; END IF;
    pos := api._cash_shift_position(p_tenant, sid); ent := (pos->>'entity_id')::uuid;
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_payment_shift_state' USING ERRCODE='23514'; END IF;
    IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'cash_payment_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF paid_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'cash_payment_before_last_event' USING ERRCODE='23514'; END IF;
    IF (q->>'amount')::numeric > api._cash_shift_lowest(p_tenant, sid, paid_at) THEN RAISE EXCEPTION 'cash_payment_not_enough_cash' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_voucher:'||p_tenant::text||':'||(q->>'evidence_id'), 0));
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.evidence_id = (q->>'evidence_id')::uuid AND x.cash_shift_id IS NOT NULL) THEN
        RAISE EXCEPTION 'cash_payment_voucher_used' USING ERRCODE='23505'; END IF;

    -- ---------------------------------------------------------- the bills, by the one rule of 137
    IF adv IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||adv::text, 0)); END IF;
    bills := api._plan_payment_allocations(p_tenant, ent, (q->>'party_id')::uuid, q->>'currency', paid_at, al);
    SELECT format('allocations[%s]', e.n) INTO k FROM jsonb_array_elements(bills) WITH ORDINALITY e(v, n)
     WHERE e.v->>'site_id' IS DISTINCT FROM q->>'site_id' OR e.v->>'business_id' IS DISTINCT FROM pos->>'business_id' ORDER BY e.n LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'HELD: CASH_PAYMENT_OTHER_SITE_HELD: this bill is owed at another site or business than the drawer''s, and every site''s cash is its own (H-21.2a); re-entry the transfer rule between sites'
            USING ERRCODE='55000', DETAIL=k; END IF;
    SELECT sum((e->>'amount')::numeric) INTO paid FROM jsonb_array_elements(bills) e;
    rest := (q->>'amount')::numeric - paid;
    IF rest < 0 THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;
    IF (rest > 0) <> (adv IS NOT NULL) THEN RAISE EXCEPTION 'cash_payment_basis_mismatch' USING ERRCODE='23514'; END IF;
    IF rest > 0 THEN
        IF NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = adv AND c.entity_id = ent AND c.state = 'ACTIVE' AND c.account_kind = 'ASSET')
           OR EXISTS (SELECT FROM pay.bank_account x WHERE x.tenant_id = p_tenant AND x.ledger_account_id = adv)
           OR EXISTS (SELECT FROM pay.cash_shift x WHERE x.tenant_id = p_tenant AND x.cash_ledger_account_id = adv) THEN
            RAISE EXCEPTION 'cash_payment_account_invalid' USING ERRCODE='23514'; END IF;
    END IF;

    -- ---------------------------------------------------------- write: the tender on its shift, then its effects by the helpers of 137
    at := clock_timestamp();
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,approver_id,basis_digest)
      VALUES (tid,p_tenant,1,at,at,p_occurrence,'pay.tender',(q->>'amount')::numeric,q->>'currency','MANUAL_CASH',(q->>'party_id')::uuid,'OUTFLOW',paid_at,(q->>'evidence_id')::uuid,sid,p_actor,p_approver,digest);
    PERFORM api._post_payment_effects(p_tenant, ent, p_occurrence, p_policy_version, tid, (q->>'party_id')::uuid, q->>'currency', paid_at, at, pos->>'cash_ledger_account_id', bills, rest,
              jsonb_build_object('advance_account_id', adv, 'business_id', pos->>'business_id', 'site_id', q->>'site_id'));
    eff := api._payment_effects(p_tenant, p_occurrence, tid);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN eff || jsonb_build_object('tender_id', tid, 'cash_shift_id', sid, 'state', 'RECORDED', 'payload_hash', digest, 'replayed', false,
             'totals', jsonb_build_object('tender', q->>'amount', 'allocated', trim_scale(paid)::text, 'unallocated', trim_scale(rest)::text));
END $$;

-- ---------------------------------------------------------------- 3. ownership: private, definer only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('_cash_payment_request','_post_supplier_cash_payment') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
