-- 190 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the rest of a customer's advance goes back in cash.
-- Sources: Master C-262 RecordVerifiedRefund; H-20.3, H-21.2 (a), H-21.34, K-157 (1) and K-158 (who approves). Requires 152, 180, 184 and 189. Choices are put to control.
--
--   * RecordVerifiedRefund as it is: refund_id names what goes back. It may now be an advance (its open item, 189) and original_tender_id the cash that brought it.
--   * All that is left of the advance goes back in one step, told and exact: 23514 cash_refund_amount_mismatch (DETAIL what is left); nothing left is 23505
--     cash_refund_already_given. To keep a part, the customer leaves it anew: every advance is then one cash of one moment.
--   * Always approved by another person: no sale was taken back here, so nobody has looked at it yet. The approval (the route of 056, at the workspace's root as for
--     CancelOrder) is of exactly this customer's cash, amount and paper; the drawer and the moment are the cashier's. It is given by nobody who gives the money, holds
--     the drawer or took the advance: C1E01 APPROVAL_INVALID, 23514 cash_refund_same_person. An advance used in between has another rest, so the approval no longer serves.
--   * Everything else is as 180 has it: an open drawer of the same shop with enough cash, the paper, one journal (debit the advance, credit the drawer's cash).
-- For a sale taken back and for goods that came back nothing changes.
-- K-3: replaces api.record_verified_refund (184), pay.check_customer_cash_reversal (180), api.ui_b04_effect_basis (187) and api._ui_may_finish (185), each by body hash.
-- Renumbering: the file name and the '190' in the messages. Tests: tests/b05-customer-advance-postgres.mjs (receipt key b05_customer_advance_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regprocedure('api._customer_advance(uuid,uuid)') IS NULL OR to_regprocedure('api._approved_request_without(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL THEN
        RAISE EXCEPTION '190 requires 152 and 189' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.record_verified_refund(text,uuid,jsonb,text)', '9d7e9b6f147dcd6f2a62d58e7ea48dd37cbed9632843372822bac4c86c3b71dc'),
        ('pay.check_customer_cash_reversal()', '59db1afa4c6f154812504c91023e8477f5684fc810f8952558d9deed084eb573'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', 'f98238554360e51ec412f9d6b55eec17e442e7c09eafd2456c883f542bd91eb4'),
        ('api._ui_may_finish(text,uuid,text,jsonb)', 'df153f2036010b02b8134893fb5c2b477aa138992edf9270b5cd528f85cbc36a')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '190 base differs from the reviewed body of 180, 184, 185 or 187: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the second lines behind every writer
CREATE FUNCTION pay.check_advance_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
                     JOIN pay.tender t ON t.tenant_id = j.tenant_id AND t.occurrence_id = j.occurrence_id JOIN pay.cash_shift s ON s.tenant_id = NEW.tenant_id AND s.id = NEW.cash_shift_id
                    WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.refund_of_advance_id AND j.effect_slot = 'pay.customer_advance' AND i.party_id = NEW.party_id AND i.currency = NEW.currency
                      AND s.site_id = l.site_id AND NEW.amount = api._order_unpaid(NEW.tenant_id, i.id) AND t.actual_at <= NEW.actual_at AND NEW.approver_id NOT IN (NEW.actor_id, s.custodian_id, t.actor_id)) THEN
        RAISE EXCEPTION 'tender_refund_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.check_advance_refund() FROM PUBLIC;
CREATE TRIGGER tender_gives_back_an_advance BEFORE INSERT ON pay.tender FOR EACH ROW WHEN (NEW.refund_of_advance_id IS NOT NULL) EXECUTE FUNCTION pay.check_advance_refund();

CREATE OR REPLACE FUNCTION pay.check_customer_cash_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.direction = 'INFLOW')
       AND NOT EXISTS (SELECT FROM pay.tender r WHERE r.tenant_id = NEW.tenant_id AND r.refund_of_allocation_id = NEW.original_allocation_id AND r.occurrence_id = NEW.occurrence_id AND r.amount = NEW.amount) THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_CASH_REVERSAL_HELD: money taken from a customer comes off the bill only when it is given back (RecordVerifiedRefund); re-entry ReverseTenderAllocation (C-219)' USING ERRCODE='55000'; END IF;
    -- cash that gave an advance back is gone: the advance does not come back by link (190)
    IF EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.refund_of_advance_id IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_CASH_REVERSAL_HELD: an advance that was given back is not opened again; take a new one (RecordCashTender)' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 2. what is approved (private; it writes nothing). q: the C-262 request in canonical form (180)
CREATE FUNCTION api._advance_refund_plan(p_tenant uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE a record; r jsonb := q - 'cash_shift_id' - 'actual_at' - 'provider_message_id';
BEGIN
    SELECT * INTO a FROM api._customer_advance(p_tenant, (q->>'original_tender_id')::uuid) x WHERE x.open_item_id = (q->>'refund_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_refund_unknown' USING ERRCODE='23503'; END IF;
    IF a.left_over <= 0 THEN RAISE EXCEPTION 'cash_refund_already_given' USING ERRCODE='23505'; END IF;
    IF a.currency <> q->>'currency' THEN RAISE EXCEPTION 'cash_refund_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF (q->>'amount')::numeric <> a.left_over THEN RAISE EXCEPTION 'cash_refund_amount_mismatch' USING ERRCODE='23514', DETAIL=trim_scale(a.left_over)::text; END IF;
    IF q ? 'verified_evidence_id' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'verified_evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cash_refund_evidence_unknown' USING ERRCODE='23503'; END IF;
    RETURN jsonb_build_object('request', r, 'amount', q->>'amount', 'currency', a.currency, 'effect_digest', api._payload_hash(jsonb_build_object('action', 'RecordVerifiedRefund', 'tenant_id', p_tenant, 'request', r)));
END $$;
REVOKE ALL ON FUNCTION api._advance_refund_plan(uuid,jsonb) FROM PUBLIC;
ALTER FUNCTION api._advance_refund_plan(uuid,jsonb) OWNER TO c10_definer;

-- ---------------------------------------------------------------- 3. RecordVerifiedRefund (C-262): the 184 body, and an advance
CREATE OR REPLACE FUNCTION api.record_verified_refund(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); shift uuid; sh record; sc uuid; w record;
        prior ops.command_receipt; st com.sales_setting; pos jsonb; c record; al record; amt numeric; due numeric; paid_at timestamptz; at timestamptz; pv uuid; jid uuid; res jsonb; s bigint;
        root uuid; plan jsonb; reqid uuid; e record; v record; no uuid[]; slot text;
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

    -- ---------------------------------------------------------- the cancellation, the return or the advance (190), and the payment (all append-only: no lock is needed to read them)
    SELECT x.at AS cancelled_at, x.approver_id, x.return_id, o.id AS order_id, o.site_id, o.customer_id, o.open_item_id, o.entity_id, l.account_id, l.business_id, l.site_id AS bill_site, false AS advance INTO c
      FROM (SELECT z.id, z.order_id, z.cancelled_at AS at, z.approver_id, NULL::uuid AS return_id FROM com.order_cancellation z WHERE z.tenant_id=p_tenant AND z.id=(q->>'refund_id')::uuid
            UNION ALL SELECT r.id, r.order_id, r.returned_at, r.approver_id, r.id FROM com.return_case r WHERE r.tenant_id=p_tenant AND r.id=(q->>'refund_id')::uuid) x
      JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=x.order_id LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id
      LEFT JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id WHERE o.business_id=sh.business_id
     UNION ALL SELECT t.actual_at, NULL, NULL, NULL, l.site_id, i.party_id, i.id, i.entity_id, l.account_id, l.business_id, l.site_id, true
      FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=l.journal_id AND j.effect_slot='pay.customer_advance'
      JOIN pay.tender t ON t.tenant_id=p_tenant AND t.occurrence_id=j.occurrence_id WHERE i.tenant_id=p_tenant AND i.id=(q->>'refund_id')::uuid AND l.business_id=sh.business_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_refund_unknown' USING ERRCODE='23503'; END IF;
    IF c.site_id <> sh.site_id THEN
        RAISE EXCEPTION 'HELD: CASH_REFUND_OTHER_SITE_HELD: this sale was made at another site than the drawer''s, and every site''s cash is its own (H-21.2a); re-entry the transfer rule between sites' USING ERRCODE='55000'; END IF;
    SELECT a.id, a.amount, t.party_id, t.currency INTO al FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id AND t.direction='INFLOW'
     WHERE NOT c.advance AND a.tenant_id=p_tenant AND a.open_item_id=c.open_item_id AND a.tender_id=(q->>'original_tender_id')::uuid AND a.original_allocation_id IS NULL
     UNION ALL SELECT NULL, x.amount, x.party_id, x.currency FROM api._customer_advance(p_tenant, (q->>'original_tender_id')::uuid) x WHERE c.advance AND x.open_item_id=c.open_item_id;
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
    due := CASE WHEN c.advance THEN api._order_unpaid(p_tenant, c.open_item_id) ELSE al.amount - coalesce((SELECT sum(a.amount) FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.original_allocation_id=al.id), 0) END;
    IF due = 0 THEN RAISE EXCEPTION 'cash_refund_already_given' USING ERRCODE='23505'; END IF;
    -- for goods that came back: as much as this return leaves owed, out of what is left of this payment
    IF c.return_id IS NOT NULL THEN
        due := least(due, com.return_owed_back(p_tenant, c.return_id));
        IF due = 0 THEN RAISE EXCEPTION 'cash_refund_nothing_owed' USING ERRCODE='23514'; END IF;
    END IF;
    IF amt <> due THEN RAISE EXCEPTION 'cash_refund_amount_mismatch' USING ERRCODE='23514', DETAIL=trim_scale(due)::text; END IF;
    IF amt > api._cash_shift_lowest(p_tenant, shift, paid_at) THEN RAISE EXCEPTION 'cash_refund_not_enough_cash' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- an advance: nothing was approved before, so exactly this is approved by somebody who had no hand in it (as in 179)
    IF c.advance THEN
        plan := api._advance_refund_plan(p_tenant, q);
        no := ARRAY[w.actor_id, sh.custodian_id] || ARRAY(SELECT t.actor_id FROM pay.tender t WHERE t.tenant_id=p_tenant AND t.id=(q->>'original_tender_id')::uuid);
        root := mdm._tenant_root(p_tenant);
        reqid := api._approved_request_without(p_tenant, root, 'RecordVerifiedRefund', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
        IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
        SELECT (array_agg(d.reviewer_id ORDER BY d.reviewed_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
          FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=reqid AND d.decision='APPROVE';
        IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'cash_refund_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordVerifiedRefund', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
        PERFORM api._aud_context(p_tenant);
        c.approver_id := v.approver; pv := e.policy_version_id;
    END IF;
    slot := CASE WHEN c.advance THEN 'pay.advance_back:' ELSE 'pay.refund:' END||c.open_item_id;

    -- ---------------------------------------------------------- write: the tender out of its shift, its journal, and the payment off the bill by link
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',tid::text,h,w.actor_id,paid_at,at,'RECORDED');
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,approver_id,basis_digest,refund_of_allocation_id,return_id,refund_of_advance_id)
      VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',amt,q->>'currency','MANUAL_CASH',al.party_id,'OUTFLOW',paid_at,(q->>'verified_evidence_id')::uuid,shift,w.actor_id,c.approver_id,h,al.id,c.return_id,CASE WHEN c.advance THEN c.open_item_id END);
    jid := api._post_native_journal(p_tenant, c.entity_id, occ, 'FIN_JOURNAL', slot, pv, paid_at,
             api._w3_two_lines(c.account_id::text, pos->>'cash_ledger_account_id', c.business_id::text, c.bill_site::text, trim_scale(amt)::text, q->>'currency'), NULL);
    PERFORM api._aud_context(p_tenant);
    INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      VALUES (aid,p_tenant,1,at,at,c.open_item_id,occ,slot,amt,al.id,CASE WHEN c.advance THEN tid ELSE (q->>'original_tender_id')::uuid END);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := jsonb_build_object('subject_ref', tid, 'state', 'RECORDED', 'evidence_ids', CASE WHEN q ? 'verified_evidence_id' THEN jsonb_build_array(q->'verified_evidence_id') ELSE '[]'::jsonb END, 'effect_refs', jsonb_build_array(jid, aid));
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordVerifiedRefund',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c262.record-verified-refund.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordVerifiedRefund', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. the approval: what is asked, and who may finish it
CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb; asked boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','RecordOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    PERFORM api._aud_context(p_tenant);
    IF p_action = 'PublishBudget' THEN
        IF (q->>'entity_id') COLLATE "C" !~ uu OR (q->>'period_id') COLLATE "C" !~ uu OR q->>'purpose_key' IS NULL OR q->>'approved_amount' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT l.base_currency INTO cur FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
        SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
         WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
        q := jsonb_build_object('entity_id',q->'entity_id','period_id',q->'period_id','purpose_key',q->'purpose_key','approved_amount',q->'approved_amount','currency',cur);
        d := tre.publish_budget_digest(p_tenant, q, ver); amt := q->>'approved_amount';
    ELSIF p_action = 'ReserveHeadroom' THEN
        IF (q->>'budget_envelope_id') COLLATE "C" !~ uu OR q->>'amount' IS NULL OR q->>'purpose_ref' IS NULL OR q->>'expires_at' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
        BEGIN PERFORM (q->>'expires_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_build_object('entity_id',env.entity_id::text,'budget_envelope_id',env.id::text,'amount',q->'amount','currency',env.currency::text,
                                'purpose_ref',q->'purpose_ref','expires_at',q->'expires_at');
        d := tre.reserve_headroom_digest(p_tenant, q); amt := q->>'amount'; cur := env.currency;
    ELSIF p_action = 'ApproveOpening' THEN
        IF (q->>'batch_id') COLLATE "C" !~ uu OR q->>'batch_id' IS NULL THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: an opening is approved and posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', q->>'batch_id')) THEN
            RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
        plan := api._opening_posting_plan(p_tenant, (q->>'batch_id')::uuid);
        q := jsonb_build_object('batch_id', q->'batch_id'); d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'AuthorizePurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an order is authorized only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._purchase_order_plan(p_tenant, api._purchase_order_request(q));
        d := plan->>'effect_digest'; amt := plan->>'approved_limit'; cur := plan->>'currency';
    ELSIF p_action = 'RecordReceiptEvidence' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are received only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._goods_receipt_plan(p_tenant, api._goods_receipt_request(q), clock_timestamp());
        -- within the order the command asks for no approval, so none is opened
        IF jsonb_array_length(plan->'above_order') = 0 THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordDirectPurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are bought without an order only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._direct_purchase_plan(p_tenant, api._direct_purchase_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is recorded only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._operating_expense_plan(p_tenant, api._operating_expense_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordManualBankTender','AllocateOpenItem') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := CASE p_action WHEN 'RecordManualBankTender' THEN api._manual_bank_tender_plan(p_tenant, api._manual_bank_tender_request(q))
                              ELSE api._advance_use_plan(p_tenant, api._open_item_allocation_request(q)) END;
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'CancelOrder' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._cancel_order_plan(p_tenant, api._cancel_order_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'AcceptReturn' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods come back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._accept_return_plan(p_tenant, api._accept_return_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a customer''s advance goes back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the drawer is chosen when the money is given, so the question need not name one
        plan := api._advance_refund_plan(p_tenant, api._cash_refund_request(jsonb_build_object('cash_shift_id', '00000000-0000-0000-0000-000000000000') || q));
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordDisposition','ApproveCountAdjustment') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: waste and count differences are posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the approval's amount is a ceiling a person names (K-152 (5)): it is part of the approval, not of the request the writer reads.
        -- Without it the writer's own request is prepared, so a command sent again finds the same approval after it was used.
        asked := q ? 'approved_limit'; amt := q->>'approved_limit'; q := q - 'approved_limit';
        IF asked AND (amt IS NULL OR amt COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,6})?$' OR amt::numeric = 0) THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF p_action = 'RecordDisposition' THEN
            plan := api._disposition_plan(p_tenant, api._disposition_request(q), clock_timestamp());
            IF asked AND EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=(plan->>'evidence_id')::uuid) THEN
                RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        ELSE
            plan := api._count_adjustment_plan(p_tenant, api._count_adjustment_request(q));
            IF asked AND EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id=p_tenant AND x.discrepancy_id IN (SELECT (z->>'discrepancy_id')::uuid FROM jsonb_array_elements(plan->'lines') z)) THEN
                RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
            -- C-209 names the review itself: the newest approval of exactly this document that the caller did not give. Whether it still holds is the
            -- writer's question. No approval: the nil id, and the writer answers with its own hold.
            IF NOT asked THEN
                q := q || jsonb_build_object('review_id', coalesce((SELECT v.id FROM pol.review_decision v JOIN pol.action_request r ON r.tenant_id=p_tenant AND r.id=v.request_id
                       WHERE v.tenant_id=p_tenant AND v.decision='APPROVE' AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                         AND NOT EXISTS (SELECT FROM pol.review_decision o JOIN iam._tenant_actor(p_subject, p_tenant) x ON x.principal_id=o.reviewer_id
                                          WHERE o.tenant_id=p_tenant AND o.request_id=r.id AND o.decision='APPROVE')
                       ORDER BY v.reviewed_at DESC, v.id LIMIT 1), '00000000-0000-0000-0000-000000000000')); END IF;
        END IF;
        d := plan->>'effect_digest'; cur := plan->>'currency';
    ELSE
        IF (q->>'party_id') COLLATE "C" !~ uu OR q->>'credit_limit' IS NULL OR q->>'currency' IS NULL OR q->>'valid_from' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        BEGIN PERFORM (q->>'valid_from')::timestamptz, (q->>'valid_to')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_strip_nulls(jsonb_build_object('party_id',q->'party_id','scope_id',p_scope::text,'credit_limit',q->'credit_limit','currency',q->'currency',
                                'valid_from',q->'valid_from','valid_to',q->'valid_to'));
        SELECT coalesce(max(c.version),0)+1 INTO ver FROM tre.credit_policy c WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,p_scope);
        d := tre.credit_policy_digest(p_tenant, q, ver); amt := q->>'credit_limit'; cur := q->>'currency';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT amt, cur, d, q;
END $$;

CREATE OR REPLACE FUNCTION api._ui_may_finish(p_subject text, p_tenant uuid, p_action text, p_document jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false
    PERFORM api._require_bound_subject(p_subject);
    IF p_action = 'RecordReceiptEvidence' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->'evidence_ids'->>0)::uuid AND v.kind = 'GOODS_RECEIPT_NOTE';
    ELSIF p_action = 'RecordManualBankTender' THEN
        SELECT api._entity_scope(p_tenant, b.entity_id) INTO sc FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (p_document->>'bank_account_id')::uuid;
    ELSIF p_action = 'AllocateOpenItem' THEN
        SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (p_document->>'open_item_id')::uuid;
    ELSIF p_action = 'RecordOperatingExpense' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid AND v.kind = 'EXPENSE_VOUCHER';
    ELSIF p_action IN ('CancelOrder','AcceptReturn') THEN
        SELECT g.id INTO sc FROM com.customer_order o JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = o.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL
         WHERE o.tenant_id = p_tenant AND o.id = (p_document->>'order_id')::uuid;
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        SELECT g.id INTO sc FROM api._customer_advance(p_tenant, (p_document->>'original_tender_id')::uuid) a JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = a.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL;
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;
