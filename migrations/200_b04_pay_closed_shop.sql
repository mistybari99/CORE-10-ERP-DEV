-- 200 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2, C10-PURCHASE): two rules of a shop that closes, or has closed.
-- Sources: Center K-182 (3) and K-185 (7), ruled 2026-12-25 by control; H-20.3; 042 (a site is closed), 169 (the drawers of a site), 172 (C-324 ReverseOperatingExpense).
--
-- (1) A SITE IS NOT CLOSED WHILE A CASH DIFFERENCE THERE IS NOT POSTED: 23514 site_cash_difference_unposted, DETAIL the number of counts. After the closing nobody has a right at the site
--   any more, so the difference could never reach the books. It is every opening count that differs from the same cashier's last one and every closing count that differs from what the
--   drawer had to hold, whatever its size and whatever limit the business has chosen (199), until C-201 POST_DIFFERENCE has posted it with its second person. That works at a paused
--   site too. A running drawer is named first (169). The rule stands in the same trigger, so it holds for every writer of a CLOSE.
--   A PAUSED BUSINESS: nobody has a right at its shops, so nothing can be posted there either: 23514 site_cash_difference_business_paused (DETAIL the same number); resume the business,
--   post, then close. A shop of it without a difference is closed as before.
--   CloseSite waits for a posting under way (the authority barrier) and sees it. A direct writer of the row does not wait; it is refused. A site closed before 200 keeps what it has.
-- (2) AN EXPENSE OF A CLOSED SHOP CAN BE TAKEN BACK by whoever has the right at the legal entity in whose books it stands. As long as the shop's scope runs, only the right at the shop
--   counts, as before. All the rest of C-324 is unchanged: the second person and whose vote does not count, the reason, the open period, the linked opposite, dated now. The receipt and
--   the audit row then name the legal entity's scope. A request that was carried out while the shop was open gets its stored answer also after the closing, for the same person with that right.
--   PAID FROM A DRAWER: still refused there (23503 expense_reversal_no_shift), because the money goes back only into a running drawer of the same shop and a closed shop has none (169).
--
-- K-3: replaces pay.guard_site_close_drawers (169) and api.reverse_operating_expense (172), each checked by hash first; signature, owner and ACL unchanged, the changed lines are marked 200.
-- Renumbering: the file name and the marks. Tests: tests/b04-pay-closed-shop-postgres.mjs (receipt key b04_pcl_postgres).

DO $check$ BEGIN
    IF EXISTS (SELECT FROM (VALUES
            ('pay.guard_site_close_drawers()','223160618366262cf87ae0b6d347a7b9a5af93b43cb82d1266991d29f4facf51'),
            ('api.reverse_operating_expense(text,uuid,jsonb,text)','4b83ed4ef275931207294b235e8a75efb7b35567d1a19a9d6bae8da3fefd9ef2')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '200 requires 169 and 172: an installed body differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. a site closes
CREATE OR REPLACE FUNCTION pay.guard_site_close_drawers() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); n int; /* 200 */ d int;
BEGIN
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        IF pay.synthetic_marker_recorded() THEN
            RAISE EXCEPTION 'HELD: SITE_CASH_DRAWERS_UNKNOWN: the drawers of this site cannot be read without a live synthetic isolation context; re-entry a live context, or Operational Activation'
                USING ERRCODE='55000'; END IF;
        RETURN NEW; END IF;
    PERFORM set_config('c10.aud_tenant', NEW.tenant_id::text, true);                 -- the writer of a site's events has no tenant context of its own (042)
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.site_cash:'||NEW.tenant_id::text||':'||NEW.site_id::text, 0));
    SELECT count(*) INTO n FROM pay.cash_shift s WHERE s.tenant_id = NEW.tenant_id AND s.site_id = NEW.site_id AND api._cash_shift_position(s.tenant_id, s.id)->>'state' <> 'CLOSED';
    -- 200, K-182 (3): the counts of this site, opening and closing, whose difference is not in the ledger; after the closing it could never get there
    SELECT count(*) INTO d FROM pay.cash_shift s CROSS JOIN (VALUES (true), (false)) k(opening) CROSS JOIN LATERAL api._cash_count(s.tenant_id, s.id, k.opening) c
     WHERE s.tenant_id = NEW.tenant_id AND s.site_id = NEW.site_id AND (c->>'difference')::numeric <> 0 AND NOT (c->>'posted')::boolean;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF n > 0 THEN RAISE EXCEPTION 'site_cash_drawer_running' USING ERRCODE='23514', DETAIL=n::text; END IF;
    IF d > 0 AND EXISTS (SELECT FROM org.site s JOIN org.business b ON b.tenant_id = s.tenant_id AND b.id = s.business_id WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.site_id AND b.state <> 'ACTIVE') THEN
        RAISE EXCEPTION 'site_cash_difference_business_paused' USING ERRCODE='23514', DETAIL=d::text; END IF;
    IF d > 0 THEN RAISE EXCEPTION 'site_cash_difference_unposted' USING ERRCODE='23514', DETAIL=d::text; END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 2. C-324 for a shop that has closed
CREATE OR REPLACE FUNCTION api.reverse_operating_expense(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); scope uuid; /* 200 */ shop record; root uuid; w record; prior ops.command_receipt;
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
    -- 200, K-185 (7): nobody has a right at a shop whose scope has ended; then it is the right at the legal entity in whose books the expense stands
    PERFORM api._aud_context(p_tenant);
    PERFORM pol.authority_barrier_shared(p_tenant);                                -- first, so that a closing under way is seen
    SELECT r.id, coalesce(r.valid_to <= statement_timestamp(), false) AS ended, x.site_id, j.entity_id INTO shop FROM fin.expense_voucher x
      JOIN iam.scope_registry r ON r.tenant_id = x.tenant_id AND r.scope_kind = 'SITE' AND r.site_id = x.site_id JOIN fin.journal j ON j.tenant_id = x.tenant_id AND j.id = x.journal_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid
     ORDER BY (r.valid_to IS NULL OR r.valid_to > statement_timestamp()) DESC, r.valid_from DESC LIMIT 1;   -- a scope that runs comes before one that has ended
    scope := shop.id;
    IF shop.ended THEN scope := api._entity_scope(p_tenant, shop.entity_id); END IF;
    IF scope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, scope, 'ReverseOperatingExpense');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseOperatingExpense');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseOperatingExpense', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR (prior.scope_id <> scope
             -- 200: done while the shop was open, asked again after it closed
             AND NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = prior.scope_id AND r.scope_kind = 'SITE' AND r.site_id = shop.site_id)) THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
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
