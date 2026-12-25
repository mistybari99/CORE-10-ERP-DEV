-- 185 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): RecordVerifiedRefund for goods that came back (184).
-- Sources: Master C-262 RecordVerifiedRefund; H-20.3, H-21.2 (a), H-21.34. Requires 181 and 184. Choices are put to control in K_Corrections.
--
-- 181 gives back the payments of a sale that was taken back whole. This adds the money for a part of a sale:
--   * refund_id may name a com.return_case. What is owed back for it is the smallest of: what this return took off the bill and has not given back yet; what the customer
--     has paid beyond the goods they keep. So goods that were never paid for give no money, and one return never gives out another's.
--   * original_tender_id is a payment of that sale. The amount is what is owed back, or what is left of that payment if that is less; told and exact, as in 181. A return
--     may take several payments, and one payment may serve several returns, so a payment can now go back in parts.
--   * the tender names the return (pay.tender.return_id). Everything else is as 181 has it: the drawer, the paper, the moment, one journal, the payment off the bill by link,
--     and no approver of this return gives the money or holds the drawer.
-- For a sale taken back whole nothing changes: each payment once and whole.
-- K-3: replaces api.record_verified_refund and pay.check_cash_refund (181) by body hash. The one-refund rule of 181 becomes a unique index for whole sales only.
-- Renumbering: the file name. Tests: tests/b05-part-return-postgres.mjs (receipt key b05_part_return_postgres), and tests/b05-cash-refund-postgres.mjs for what must not change.

DO $check$ BEGIN
    IF to_regclass('com.return_case') IS NULL THEN RAISE EXCEPTION '185 requires 184' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'api.record_verified_refund(text,uuid,jsonb,text)'::regprocedure) <> '0a35e0b5be60ed8daf2bdb36e0feef46d19ee681922e6b3819790af336520b0a'
       OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'pay.check_cash_refund()'::regprocedure) <> '76af12cb393fa7c9c5bc326d2544d60c463e1b68146b2a0d4baec38de7d4be96' THEN
        RAISE EXCEPTION '185 base differs from the reviewed 181 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: which return the money is for
ALTER TABLE pay.tender ADD COLUMN return_id uuid,
    ADD CONSTRAINT tender_return_id_fkey FOREIGN KEY (tenant_id, return_id) REFERENCES com.return_case(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_return_is_a_refund CHECK (return_id IS NULL OR refund_of_allocation_id IS NOT NULL),
    DROP CONSTRAINT tender_one_refund;
CREATE UNIQUE INDEX tender_one_whole_refund ON pay.tender (tenant_id, refund_of_allocation_id) WHERE return_id IS NULL;
CREATE INDEX tender_refund_of_allocation_id_idx ON pay.tender (tenant_id, refund_of_allocation_id);
CREATE INDEX tender_return_id_idx ON pay.tender (tenant_id, return_id);

-- what the business still owes the customer for one return, in money
CREATE FUNCTION com.return_owed_back(p_tenant uuid, p_return uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT greatest(least(r.net_amount - coalesce((SELECT sum(t.amount) FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.return_id = r.id), 0),
                          coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.open_item_id = o.open_item_id), 0)
                          - (o.net_amount - com.bill_returned(p_tenant, o.open_item_id))), 0)
      FROM com.return_case r JOIN com.customer_order o ON o.tenant_id = p_tenant AND o.id = r.order_id WHERE r.tenant_id = p_tenant AND r.id = p_return
$$;
REVOKE ALL ON FUNCTION com.return_owed_back(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION com.return_owed_back(uuid,uuid) TO c10_definer;

-- the second line behind every writer (181): such a tender gives back exactly one payment of a customer, for a sale that was taken back, with its approver; and for a
-- return no more than is owed back for it, out of a payment of the same sale
CREATE OR REPLACE FUNCTION pay.check_cash_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.return_id IS NULL AND NOT EXISTS (SELECT FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                     JOIN com.customer_order o ON o.tenant_id = a.tenant_id AND o.open_item_id = a.open_item_id JOIN com.order_cancellation c ON c.tenant_id = o.tenant_id AND c.order_id = o.id
                    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.refund_of_allocation_id AND a.original_allocation_id IS NULL AND t.direction = 'INFLOW' AND a.amount = NEW.amount
                      AND t.currency = NEW.currency AND t.party_id = NEW.party_id AND c.approver_id = NEW.approver_id AND c.cancelled_at <= NEW.actual_at) THEN
        RAISE EXCEPTION 'tender_refund_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.return_id IS NOT NULL AND NOT EXISTS (SELECT FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id
                     JOIN com.customer_order o ON o.tenant_id = a.tenant_id AND o.open_item_id = a.open_item_id JOIN com.return_case r ON r.tenant_id = o.tenant_id AND r.order_id = o.id
                    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.refund_of_allocation_id AND a.original_allocation_id IS NULL AND t.direction = 'INFLOW' AND r.id = NEW.return_id
                      AND NEW.amount <= com.return_owed_back(NEW.tenant_id, r.id)
                      AND t.currency = NEW.currency AND t.party_id = NEW.party_id AND r.approver_id = NEW.approver_id AND r.returned_at <= NEW.actual_at) THEN
        RAISE EXCEPTION 'tender_refund_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 2. RecordVerifiedRefund (C-262): the 181 body, and a return
-- One refusal more, after cash_refund_already_given: 23514 cash_refund_nothing_owed (for this return nothing is owed back, or not any more). cash_refund_before_cancellation is also
--   said of a moment before the return.
CREATE OR REPLACE FUNCTION api.record_verified_refund(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); shift uuid; sh record; sc uuid; w record;
        prior ops.command_receipt; st com.sales_setting; pos jsonb; c record; al record; amt numeric; due numeric; paid_at timestamptz; at timestamptz; pv uuid; jid uuid; res jsonb; s bigint;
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

    -- ---------------------------------------------------------- the cancellation or the return, and the payment (all append-only: no lock is needed to read them)
    SELECT x.at AS cancelled_at, x.approver_id, x.return_id, o.id AS order_id, o.site_id, o.customer_id, o.open_item_id, o.entity_id, l.account_id, l.business_id, l.site_id AS bill_site INTO c
      FROM (SELECT z.id, z.order_id, z.cancelled_at AS at, z.approver_id, NULL::uuid AS return_id FROM com.order_cancellation z WHERE z.tenant_id=p_tenant AND z.id=(q->>'refund_id')::uuid
            UNION ALL SELECT r.id, r.order_id, r.returned_at, r.approver_id, r.id FROM com.return_case r WHERE r.tenant_id=p_tenant AND r.id=(q->>'refund_id')::uuid) x
      JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=x.order_id LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=o.open_item_id
      LEFT JOIN fin.journal_line l ON l.tenant_id=p_tenant AND l.id=i.journal_line_id WHERE o.business_id=sh.business_id;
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
    due := al.amount - coalesce((SELECT sum(a.amount) FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.original_allocation_id=al.id), 0);
    IF due = 0 THEN RAISE EXCEPTION 'cash_refund_already_given' USING ERRCODE='23505'; END IF;
    -- for goods that came back: as much as this return leaves owed, out of what is left of this payment
    IF c.return_id IS NOT NULL THEN
        due := least(due, com.return_owed_back(p_tenant, c.return_id));
        IF due = 0 THEN RAISE EXCEPTION 'cash_refund_nothing_owed' USING ERRCODE='23514'; END IF;
    END IF;
    IF amt <> due THEN RAISE EXCEPTION 'cash_refund_amount_mismatch' USING ERRCODE='23514', DETAIL=trim_scale(due)::text; END IF;
    IF amt > api._cash_shift_lowest(p_tenant, shift, paid_at) THEN RAISE EXCEPTION 'cash_refund_not_enough_cash' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- write: the tender out of its shift, its journal, and the payment off the bill by link
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',tid::text,h,w.actor_id,paid_at,at,'RECORDED');
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,cash_shift_id,actor_id,approver_id,basis_digest,refund_of_allocation_id,return_id)
      VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',amt,q->>'currency','MANUAL_CASH',al.party_id,'OUTFLOW',paid_at,(q->>'verified_evidence_id')::uuid,shift,w.actor_id,c.approver_id,h,al.id,c.return_id);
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
