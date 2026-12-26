-- 231 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2, C10-PURCHASE): C-263 ReverseTenderAllocation r1, what a payment paid of a
--   supplier's bill is taken off that bill again.
-- Sources: Center K-145 (1), ruled YES (a supplier's payment is C-261, C-202 and C-263; no new command); BP_Commands C-263 ("Same original allocation ...; no bank movement"); H-20.3
--   (reversal by link, never an edit); 144 (the writer), 149 (C-202, which uses the advance), 151 (a payment in cash), 168 (who may approve a payment), 087 (the stub replaced here).
--
-- The writer of 144 had no command, so a payment put on the wrong bill stayed there. This command is that writer's caller; journals, bill and advance are written by 144 as it stands:
--   the money did leave, so the bank or the drawer does not move; the bill is open again by that amount, and the supplier owes it (an advance of the same payment, at the bill's
--   business and shop, dated now). C-202 then puts it on the right bill,
--   by its own rules (168): not on a bill entered by one who approved the payment. Then the money waits as an advance for another bill.
-- It does not correct the amount of the payment itself: money that never left stays recorded as paid, now as an advance. That is another correction, and no ruling gives it yet.
--
-- 1. THE REQUEST is the contract's without review_id: allocation_id, reversal_amount, currency, reason, evidence_id, allocation_kind. The approved review is found by the server, as for
--    C-261 and C-202. evidence_id names the payment's own paper (the bank's document or the voucher); any other is refused, and no new kind of paper is made.
-- 2. WHERE: the right at the legal entity of the bill, as for C-202. An allocation that does not exist is refused in the same words as a missing right.
-- 3. A SECOND PERSON, ALWAYS. A vote does not count when it is of the one who recorded the payment, of the one who registered its paper, of the cashier whose drawer paid, or of one who entered
--    the bill; the person who asks never counts (056).
-- 4. WHOLE, ONCE. A part stays HELD (144: a link mirrors a whole journal). An approval of money carries six decimals: an allocation with more (C-261 lets a bill's share have eight) cannot
--    be taken back, and the refusal says so.
-- Still HELD: taking back the use of an advance (149), what a customer paid (178, 181: only with the money given back), PAY_TENDER_LINE.
-- The page's side is C10-CONNECT's and is not here: api.ui_b04_effect_basis (what an approver is asked to approve), api._ui_involved, and the console, which still answers HELD.
-- Lock order: the key, the account roles (shared), the ledger account of the advance, the bill. 144 takes the last two in the same order.
-- K-3: replaces the stub of api.reverse_tender_allocation (087), checked by hash first; signature, owner and ACL unchanged. No table, no foreign key, no new key.
-- Renumbering: the file name, this header and the '231' of the registry rows. Tests: tests/b04-pay-reverse-allocation-postgres.mjs (receipt key b04_pra_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._reverse_supplier_payment_allocation(uuid,uuid,uuid,timestamptz,jsonb,jsonb)') IS NULL OR to_regprocedure('api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL THEN
        RAISE EXCEPTION '231 requires 144 and 168' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = 'api.reverse_tender_allocation(text,uuid,jsonb,text)'::regprocedure) <> 'ce1982998e806e0fff7a882194cca0284141237ad2e63de126d11b9add5d427e' THEN
        RAISE EXCEPTION '231 replaces the stub of 087: the installed body is another one' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the plan: what another person approves, and what is wrong with it
-- p_q: the canonical request of 144 without review_id. Result: {entity_id, open_item_id, tender_id, amount, currency, advance_account_id, bill_outstanding_after, recorded_by, paper_by, paid_by,
--   bills_entered_by, effect_digest}.
-- Refusals, in this order: 23514 allocation_reversal_of_reversal; 55000 HELD: PAYMENT_TENDER_LINE_HELD, HELD: CUSTOMER_CASH_REVERSAL_HELD, HELD: ADVANCE_USE_REVERSAL_HELD; 23514
--   allocation_reversal_evidence_not_of_payment, allocation_reversal_currency_mismatch, allocation_reversal_above_original; 55000 HELD: PAYMENT_PARTIAL_REVERSAL_HELD; 23514
--   allocation_reversal_amount_not_enforceable; 55000 HELD:
--   ACCOUNT_ROLE_UNASSIGNED, HELD: ACCOUNT_ROLE_ACCOUNT_NOT_ACTIVE; 23505 allocation_reversal_already_reversed.
CREATE FUNCTION api._allocation_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); o record; amt numeric := (p_q->>'reversal_amount')::numeric; acct uuid; clerks uuid[]; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT a.id, a.amount, a.original_allocation_id, a.occurrence_id, a.open_item_id, i.entity_id, i.currency, l.business_id, t.id AS tender_id, t.occurrence_id AS paid_in, t.direction, t.evidence_id,
           y.actor_id AS recorded_by, p.origin_actor_id AS paper_by, c.custodian_id AS paid_by INTO STRICT o
      FROM fin.open_item_allocation a JOIN fin.open_item i ON i.tenant_id = a.tenant_id AND i.id = a.open_item_id JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
      JOIN pay.tender t ON t.tenant_id = a.tenant_id AND t.id = a.tender_id JOIN ops.occurrence y ON y.tenant_id = t.tenant_id AND y.id = t.occurrence_id
      LEFT JOIN ops.artifact_provenance p ON p.tenant_id = t.tenant_id AND p.artifact_id = t.evidence_id LEFT JOIN pay.cash_shift c ON c.tenant_id = t.tenant_id AND c.id = t.cash_shift_id
     WHERE a.tenant_id = p_tenant AND a.id = (p_q->>'allocation_id')::uuid;
    IF o.original_allocation_id IS NOT NULL THEN RAISE EXCEPTION 'allocation_reversal_of_reversal' USING ERRCODE='23514'; END IF;
    IF p_q->>'allocation_kind' <> 'FIN_OPEN_ITEM' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_TENDER_LINE_HELD: a PAY_TENDER_LINE belongs to a customer order (B05); re-entry its writer' USING ERRCODE='55000'; END IF;
    IF o.direction IS DISTINCT FROM 'OUTFLOW' OR api._open_item_position(p_tenant, o.open_item_id)->>'side' IS DISTINCT FROM 'PAYABLE' THEN
        RAISE EXCEPTION 'HELD: CUSTOMER_CASH_REVERSAL_HELD: only what was paid of a supplier''s bill is taken back here; re-entry ReverseTenderAllocation (C-219)' USING ERRCODE='55000'; END IF;
    IF o.occurrence_id <> o.paid_in THEN
        RAISE EXCEPTION 'HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)' USING ERRCODE='55000'; END IF;
    IF o.evidence_id IS DISTINCT FROM (p_q->>'evidence_id')::uuid THEN RAISE EXCEPTION 'allocation_reversal_evidence_not_of_payment' USING ERRCODE='23514'; END IF;
    IF o.currency <> p_q->>'currency' THEN RAISE EXCEPTION 'allocation_reversal_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF amt > o.amount THEN RAISE EXCEPTION 'allocation_reversal_above_original' USING ERRCODE='23514'; END IF;
    IF amt < o.amount THEN
        RAISE EXCEPTION 'HELD: PAYMENT_PARTIAL_REVERSAL_HELD: a part of an allocation cannot be reversed by link (a link mirrors a whole journal); reverse it whole and allocate again; re-entry a control ruling on partial reversal'
            USING ERRCODE='55000'; END IF;
    IF (p_q->>'reversal_amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'allocation_reversal_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    acct := api._account_role_at(p_tenant, o.entity_id, o.business_id, 'SUPPLIER_ADVANCE', clock_timestamp());
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||acct::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||o.open_item_id::text, 0));
    IF EXISTS (SELECT FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.original_allocation_id = o.id) THEN
        RAISE EXCEPTION 'allocation_reversal_already_reversed' USING ERRCODE='23505'; END IF;
    clerks := api._bills_entered_by(p_tenant, ARRAY[o.open_item_id]);
    plan := jsonb_build_object('entity_id', o.entity_id, 'open_item_id', o.open_item_id, 'tender_id', o.tender_id, 'amount', p_q->>'reversal_amount', 'currency', p_q->>'currency',
        'advance_account_id', acct, 'bill_outstanding_after', trim_scale((api._open_item_position(p_tenant, o.open_item_id)->>'outstanding')::numeric + amt)::text);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    -- an allocation is taken back once, so the digest needs no count of equal requests
    RETURN plan || jsonb_build_object('recorded_by', o.recorded_by, 'paper_by', o.paper_by, 'paid_by', o.paid_by, 'bills_entered_by', to_jsonb(clerks),
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReverseTenderAllocation', 'contract', 'c263.reverse-tender-allocation.synthetic.r1', 'tenant_id', p_tenant, 'request', p_q,
            'entity_id', o.entity_id, 'open_item_id', o.open_item_id, 'tender_id', o.tender_id, 'advance_account_id', acct)));
END $$;

-- ---------------------------------------------------------------- 2. C-263 ReverseTenderAllocation
-- Result: allocation_id (the reversal), command_receipt_id, audit_seq, replayed. The stored result also names the advance and both journals.
-- Refusals: 42501 unbound subject, no right, unknown allocation; 23514 reverse_tender_allocation_request_invalid, allocation_reversal_request_invalid (DETAIL the field); 55000 HELD:
--   SYNTHETIC_CONTEXT_REQUIRED, HELD: tenant not ACTIVE; 23505 idempotency_key_reused_by_another_actor, idempotency_key_reused_with_different_payload; the plan's; C1E01
--   enforcement_held:APPROVAL_INVALID, 23514 payment_same_person; then the writer's.
CREATE OR REPLACE FUNCTION api.reverse_tender_allocation(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; done jsonb;
        at timestamptz; s bigint; res jsonb; aid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); none uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reverse_tender_allocation_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_request ? 'review_id' THEN RAISE EXCEPTION 'allocation_reversal_request_invalid' USING ERRCODE='23514', DETAIL='request: unknown key'; END IF;
    q := api._allocation_reversal_request(p_request || jsonb_build_object('review_id', none)) - 'review_id';            -- 144 reads the fields; the review is not one of them here
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReverseTenderAllocation acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseTenderAllocation', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item_allocation a JOIN fin.open_item i ON i.tenant_id = a.tenant_id AND i.id = a.open_item_id
     WHERE a.tenant_id = p_tenant AND a.id = (q->>'allocation_id')::uuid;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ReverseTenderAllocation');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseTenderAllocation');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.allocation_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseTenderAllocation', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'allocation_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'ReverseTenderAllocation'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._allocation_reversal_plan(p_tenant, q);                              -- under its locks; what is wrong is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    reqid := api._payment_approval(p_tenant, root, 'ReverseTenderAllocation', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               array_remove(ARRAY[(plan->>'recorded_by')::uuid, (plan->>'paper_by')::uuid, (plan->>'paid_by')::uuid], NULL) || ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(plan->'bills_entered_by') x));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReverseTenderAllocation', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.open_item_allocation',occ::text,h,w.actor_id,at,at,'RECORDED');
    done := api._reverse_supplier_payment_allocation(p_tenant, occ, e.policy_version_id, at, q || jsonb_build_object('review_id', reqid), jsonb_build_object('advance_account_id', plan->>'advance_account_id'));
    PERFORM api._aud_context(p_tenant);
    aid := (done->>'allocation_id')::uuid;
    res := (q - 'allocation_id') || (done - 'replayed') || jsonb_build_object('tender_id', plan->>'tender_id', 'entity_id', plan->>'entity_id', 'bill_outstanding_after', plan->>'bill_outstanding_after',
             'posted_at', api._instant(at), 'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'policy_version_id', e.policy_version_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReverseTenderAllocation',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c263.reverse-tender-allocation.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ReverseTenderAllocation', 'fin.open_item_allocation', aid, h);
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. ownership and the registry: the K-130 path, then K-5
REVOKE ALL ON FUNCTION api._allocation_reversal_plan(uuid,jsonb) FROM PUBLIC;
ALTER FUNCTION api._allocation_reversal_plan(uuid,jsonb) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._allocation_reversal_plan(uuid,jsonb) TO c10_definer;
SELECT iam._promote_grantable_action('ReverseTenderAllocation', 'reverse_tender_allocation', '069', '231');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReverseTenderAllocation','MANDATORY','{reverse_tender_allocation}','231',
     'B04 W3 C-263 ReverseTenderAllocation r1 (K-145 (1)): synthetic-only, what a payment paid of a supplier''s bill comes off it again as the supplier''s advance; no money moves');
