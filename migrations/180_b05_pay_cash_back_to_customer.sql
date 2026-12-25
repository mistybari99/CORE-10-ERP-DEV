-- 180 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): RecordVerifiedRefund, a customer's cash goes back.
-- Sources: Master C-262 RecordVerifiedRefund; H-20.3, H-21.2 (a) (every site's cash is its own), H-21.34, K-130 (promotion). Requires 150 to 179. Choices are put to control
-- in K_Corrections.
--
-- What it is: the cash a customer had paid for a sale that was taken back (179) leaves a drawer that is OPEN, in one transaction:
--   * one pay.tender (MANUAL_CASH, OUTFLOW) on the shift, which names the payment it gives back; one journal (debit the receivable account the bill stood on, credit
--     the drawer's cash account); and one fin.open_item_allocation that reverses the payment's by link. The drawer's position (150) counts an OUTFLOW already.
--   * one payment at a time, whole: refund_id is the cancellation, original_tender_id the money that came in. A bill paid in three parts is given back in three steps.
--     The amount is told and must be what is owed back for that payment, so a slip of the finger moves nothing.
--   * who: allowed RecordVerifiedRefund at the site; by the setting cash_only_into_own_drawer (174) only the person who holds the drawer. No new approval: the one of the
--     cancellation covers the money, and its approver is written on the tender. So that approver neither gives the money out nor holds the drawer.
--   * the paper: C-262 asks for verified_evidence_id. Here it may be absent, because the cancellation is the paper. A paper counts once, as for all cash (151).
--   * when: as in 177: without actual_at the server's time, read once the drawer and the bill are locked.
--   * added to C-262: cash_shift_id, the drawer. HELD: provider_message_id (no provider is connected), a drawer of another site (H-21.2a), a sale that stands (a refund
--     without a return is a case of com.customer_remedy).
-- pay.refund_case (T, 093) stays empty: it requires remedy_case_id, whose table is not built. The cancellation is the case.
-- Lock order: authority, key, com.sales_setting (shared), the custodian, the paper, the bill: the order of 177.
-- K-3: replaces api.record_verified_refund (093, HELD) and pay.check_customer_cash_reversal (177), both by body hash. Changes one constraint of pay.tender (177).
-- Renumbering: the file name and the three '180' at the end.
-- Tests: tests/b05-cash-refund-postgres.mjs (receipt key b05_cash_refund_postgres).

DO $check$ BEGIN
    IF to_regclass('com.order_cancellation') IS NULL OR to_regprocedure('fin.open_item_taken_back(uuid,uuid)') IS NULL OR to_regprocedure('api._cash_shift_lowest(uuid,uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '180 requires 150 to 179' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'api.record_verified_refund(text,uuid,jsonb,text)'::regprocedure) <> 'bb6014e90665f7c5bb0011622980afeadabaa7fc093ee904aa30f8049153363e'
       OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'pay.check_customer_cash_reversal()'::regprocedure) <> 'a16aa72e774feb9a16a231ee480bc8b51b9f92a71267df82fa0dd45122f7f134' THEN
        RAISE EXCEPTION '180 base differs from the reviewed 093 / 177 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: money out of a drawer that names the payment it gives back
ALTER TABLE pay.tender ADD COLUMN refund_of_allocation_id uuid,
    ADD CONSTRAINT tender_refund_of_allocation_id_fkey FOREIGN KEY (tenant_id, refund_of_allocation_id) REFERENCES fin.open_item_allocation(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_one_refund UNIQUE (tenant_id, refund_of_allocation_id),
    DROP CONSTRAINT tender_facts_of_one_source,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5 AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id, refund_of_allocation_id) = 0
        -- the money of an expense that was taken back (172): into a drawer, without a party
        WHEN cash_shift_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, actor_id, approver_id) = 4 AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id, refund_of_allocation_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, actor_id) = 3 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
             AND CASE direction WHEN 'OUTFLOW' THEN approver_id IS NOT NULL AND CASE WHEN refund_of_allocation_id IS NULL THEN evidence_id IS NOT NULL ELSE party_id IS NOT NULL AND expense_account_id IS NULL END
                  ELSE party_id IS NOT NULL AND num_nonnulls(approver_id, refund_of_allocation_id) = 0 END
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id, expense_reversal_id, refund_of_allocation_id) = 0 END);

-- the second line behind every writer: such a tender gives back exactly one payment of a customer, for a sale that was taken back, with its approver
CREATE FUNCTION pay.check_cash_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                     JOIN com.customer_order o ON o.tenant_id = a.tenant_id AND o.open_item_id = a.open_item_id JOIN com.order_cancellation c ON c.tenant_id = o.tenant_id AND c.order_id = o.id
                    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.refund_of_allocation_id AND a.original_allocation_id IS NULL AND t.direction = 'INFLOW' AND a.amount = NEW.amount
                      AND t.currency = NEW.currency AND t.party_id = NEW.party_id AND c.approver_id = NEW.approver_id AND c.cancelled_at <= NEW.actual_at) THEN
        RAISE EXCEPTION 'tender_refund_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.check_cash_refund() FROM PUBLIC;
CREATE TRIGGER tender_gives_back_a_payment BEFORE INSERT ON pay.tender FOR EACH ROW WHEN (NEW.refund_of_allocation_id IS NOT NULL) EXECUTE FUNCTION pay.check_cash_refund();

-- a customer's payment comes off a bill only with the cash that goes back in the same occurrence (177 refused it always)
CREATE OR REPLACE FUNCTION pay.check_customer_cash_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.direction = 'INFLOW')
       AND NOT EXISTS (SELECT FROM pay.tender r WHERE r.tenant_id = NEW.tenant_id AND r.refund_of_allocation_id = NEW.original_allocation_id AND r.occurrence_id = NEW.occurrence_id AND r.amount = NEW.amount) THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_CASH_REVERSAL_HELD: money taken from a customer comes off the bill only when it is given back (RecordVerifiedRefund); re-entry ReverseTenderAllocation (C-219)' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 2. the request (pure: it reads no table)
CREATE FUNCTION api._cash_refund_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k NOT IN ('refund_id','original_tender_id','cash_shift_id','amount','currency','actual_at','verified_evidence_id','provider_message_id') ORDER BY k LIMIT 1;
    IF bad IS NULL THEN
        SELECT f.k INTO bad FROM (VALUES (1,'refund_id','uuid',true),(2,'original_tender_id','uuid',true),(3,'cash_shift_id','uuid',true),(4,'amount','amount',true),(5,'currency','currency',true),
                (6,'actual_at','instant',false),(7,'verified_evidence_id','uuid',false),(8,'provider_message_id','uuid',false)) f(n, k, kind, needed)
         WHERE (f.needed OR q ? f.k) AND api._w4_field_fault(q, f.k, f.kind) IS NOT NULL ORDER BY f.n LIMIT 1; END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'record_verified_refund_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('refund_id', lower(q->>'refund_id'), 'original_tender_id', lower(q->>'original_tender_id'), 'cash_shift_id', lower(q->>'cash_shift_id'),
             'amount', trim_scale((q->>'amount')::numeric)::text, 'currency', q->>'currency', 'actual_at', api._w4_instant((q->>'actual_at')::timestamptz),
             'verified_evidence_id', lower(q->>'verified_evidence_id'), 'provider_message_id', lower(q->>'provider_message_id')));
END $$;

-- ---------------------------------------------------------------- 3. RecordVerifiedRefund (C-262)
-- Result: result_id (the tender that goes out), command_receipt_id, audit_seq, replayed. The receipt's projection: {subject_ref, state 'RECORDED', evidence_ids, effect_refs
--   [the journal, the reversing allocation]}.
-- Refusals after authority, in this order: 23514 record_verified_refund_request_invalid (DETAIL the member); 55000 SYNTHETIC_CONTEXT_REQUIRED; under the key the stored result
--   or 23505; 55000 REFUND_PROVIDER_HELD; 55000 SALES_SETTINGS_MISSING; 23514 cash_refund_not_your_drawer; 23514 cash_refund_in_future; 23503 cash_refund_evidence_unknown; 23503
--   cash_refund_unknown (no such cancellation in this business); 55000 CASH_REFUND_OTHER_SITE_HELD; 23514 cash_refund_payment_not_of_this_sale; 23514 cash_refund_same_person (DETAIL
--   actor / custodian: the approver of the cancellation); under the custodian's lock 23514 cash_refund_shift_state, cash_refund_currency_mismatch,
--   cash_refund_before_last_event, cash_refund_before_cancellation; 23505 cash_refund_paper_used; 55000 CASH_REFUND_POLICY_HELD; under the bill's lock 23505
--   cash_refund_already_given, 23514 cash_refund_amount_mismatch (DETAIL what is owed back), 23514 cash_refund_not_enough_cash; then the journal engine's own.
CREATE OR REPLACE FUNCTION api.record_verified_refund(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); shift uuid; sh record; sc uuid; w record;
        prior ops.command_receipt; st com.sales_setting; pos jsonb; c record; al record; amt numeric; paid_at timestamptz; at timestamptz; pv uuid; jid uuid; res jsonb; s bigint;
        tid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'record_verified_refund_request_invalid' USING ERRCODE='23514'; END IF;
    IF ops._s4_uuid(q->'cash_shift_id') IS NOT TRUE THEN RAISE EXCEPTION 'record_verified_refund_request_invalid' USING ERRCODE='23514', DETAIL='cash_shift_id'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    shift := (q->>'cash_shift_id')::uuid;
    -- authority at the site of the shift; an unknown shift is refused as authority
    PERFORM api._aud_context(p_tenant);
    SELECT x.site_id, x.custodian_id, l.business_id INTO sh FROM pay.cash_shift x JOIN org.site l ON l.tenant_id = p_tenant AND l.id = x.site_id WHERE x.tenant_id = p_tenant AND x.id = shift;
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.site_id = sh.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordVerifiedRefund');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordVerifiedRefund');
    q := api._cash_refund_request(q);
    IF sas.live_synthetic_marker() IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordVerifiedRefund acts only inside a live synthetic isolation context; re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordVerifiedRefund', 'tenant_id', p_tenant, 'request', q));
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_refund.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt x WHERE (x.tenant_id,x.action_key,x.idempotency_key)=(p_tenant,'RecordVerifiedRefund',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT t.id, prior.id, (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='pay.tender' AND a.subject_id=t.id AND a.action_key='RecordVerifiedRefund'), true
          FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.occurrence_id=prior.occurrence_id AND t.tender_slot='pay.tender';
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF q ? 'provider_message_id' THEN RAISE EXCEPTION 'HELD: REFUND_PROVIDER_HELD: RecordVerifiedRefund r1 gives cash back from a drawer; re-entry the payment provider''s card' USING ERRCODE='55000'; END IF;
    amt := (q->>'amount')::numeric; paid_at := (q->>'actual_at')::timestamptz;
    st := api._sales_setting_at_work(p_tenant, sh.business_id);
    IF st.cash_only_into_own_drawer AND w.actor_id <> sh.custodian_id THEN RAISE EXCEPTION 'cash_refund_not_your_drawer' USING ERRCODE='23514'; END IF;
    IF paid_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_refund_in_future' USING ERRCODE='23514'; END IF;
    IF q ? 'verified_evidence_id' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id=p_tenant AND e.id=(q->>'verified_evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cash_refund_evidence_unknown' USING ERRCODE='23503'; END IF;

    -- ---------------------------------------------------------- the cancellation and the payment (both append-only: no lock is needed to read them)
    SELECT x.cancelled_at, x.approver_id, o.id AS order_id, o.site_id, o.customer_id, o.open_item_id, o.entity_id, l.account_id, l.business_id, l.site_id AS bill_site INTO c
      FROM com.order_cancellation x JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=x.order_id LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id
      LEFT JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id WHERE x.tenant_id=p_tenant AND x.id=(q->>'refund_id')::uuid AND o.business_id=sh.business_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_refund_unknown' USING ERRCODE='23503'; END IF;
    IF c.site_id <> sh.site_id THEN
        RAISE EXCEPTION 'HELD: CASH_REFUND_OTHER_SITE_HELD: this sale was made at another site than the drawer''s, and every site''s cash is its own (H-21.2a); re-entry the transfer rule between sites' USING ERRCODE='55000'; END IF;
    SELECT a.id, a.amount, t.party_id, t.currency INTO al FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id AND t.direction='INFLOW'
     WHERE a.tenant_id=p_tenant AND a.open_item_id=c.open_item_id AND a.tender_id=(q->>'original_tender_id')::uuid AND a.original_allocation_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_refund_payment_not_of_this_sale' USING ERRCODE='23514'; END IF;
    IF c.approver_id IN (w.actor_id, sh.custodian_id) THEN RAISE EXCEPTION 'cash_refund_same_person' USING ERRCODE='23514', DETAIL=CASE WHEN c.approver_id=w.actor_id THEN 'actor' ELSE 'custodian' END; END IF;

    -- ---------------------------------------------------------- the drawer, under its custodian's lock (150)
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||sh.custodian_id::text, 0));
    pos := api._cash_shift_position(p_tenant, shift);
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_refund_shift_state' USING ERRCODE='23514'; END IF;
    IF pos->>'currency' <> q->>'currency' OR al.currency <> q->>'currency' THEN RAISE EXCEPTION 'cash_refund_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF paid_at IS NULL THEN paid_at := clock_timestamp(); END IF;
    IF paid_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'cash_refund_before_last_event' USING ERRCODE='23514'; END IF;
    IF paid_at < c.cancelled_at THEN RAISE EXCEPTION 'cash_refund_before_cancellation' USING ERRCODE='23514'; END IF;
    IF q ? 'verified_evidence_id' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_voucher:'||p_tenant::text||':'||(q->>'verified_evidence_id'), 0));
        IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=(q->>'verified_evidence_id')::uuid AND x.cash_shift_id IS NOT NULL) THEN
            RAISE EXCEPTION 'cash_refund_paper_used' USING ERRCODE='23505'; END IF;
    END IF;
    pv := api._effect_rule(p_tenant, 'RecordVerifiedRefund', clock_timestamp());
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: CASH_REFUND_POLICY_HELD: no approval policy is in force for RecordVerifiedRefund; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||c.open_item_id::text, 0));
    IF EXISTS (SELECT FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.original_allocation_id=al.id) THEN RAISE EXCEPTION 'cash_refund_already_given' USING ERRCODE='23505'; END IF;
    IF amt <> al.amount THEN RAISE EXCEPTION 'cash_refund_amount_mismatch' USING ERRCODE='23514', DETAIL=trim_scale(al.amount)::text; END IF;
    IF amt > api._cash_shift_lowest(p_tenant, shift, paid_at) THEN RAISE EXCEPTION 'cash_refund_not_enough_cash' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- write: the tender out of its shift, its journal, and the payment off the bill by link
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',tid::text,h,w.actor_id,paid_at,at,'RECORDED');
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,approver_id,basis_digest,refund_of_allocation_id)
      VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',amt,q->>'currency','MANUAL_CASH',al.party_id,'OUTFLOW',paid_at,(q->>'verified_evidence_id')::uuid,shift,w.actor_id,c.approver_id,h,al.id);
    jid := api._post_native_journal(p_tenant, c.entity_id, occ, 'FIN_JOURNAL', 'pay.refund:'||c.open_item_id, pv, paid_at,
             api._w3_two_lines(c.account_id::text, pos->>'cash_ledger_account_id', c.business_id::text, c.bill_site::text, trim_scale(amt)::text, q->>'currency'), NULL);
    PERFORM api._aud_context(p_tenant);
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      VALUES (aid,p_tenant,1,at,at,c.open_item_id,occ,'pay.refund:'||c.open_item_id,amt,al.id,(q->>'original_tender_id')::uuid);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := jsonb_build_object('subject_ref', tid, 'state', 'RECORDED', 'evidence_ids', CASE WHEN q ? 'verified_evidence_id' THEN jsonb_build_array(q->'verified_evidence_id') ELSE '[]'::jsonb END, 'effect_refs', jsonb_build_array(jid, aid));
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordVerifiedRefund',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c262.record-verified-refund.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordVerifiedRefund', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

REVOKE ALL ON FUNCTION api._cash_refund_request(jsonb) FROM PUBLIC;
ALTER FUNCTION api._cash_refund_request(jsonb) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.record_verified_refund(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 4. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('RecordVerifiedRefund', 'record_verified_refund', '075', '180');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordVerifiedRefund','MANDATORY','{record_verified_refund}','180','L2-sale C-262 RecordVerifiedRefund r1: synthetic-only cash back to a customer out of an open drawer, for a sale taken back, tender, journal and allocation in one transaction');
