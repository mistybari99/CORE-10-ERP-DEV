-- 179 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): CancelOrder, a whole counter sale is taken back.
-- Sources: Master C-268 CancelOrder; H-20.3 (reversal by link, never an edit), H-21.2 (a), H-21.34, K-157 (1), K-158 (who approves). Requires 173 to 178.
-- Choices are put to control in K_Corrections.
--
-- What one CancelOrder does, in one transaction, for a sale of CommitOrder (176):
--   * every movement of goods of the sale is reversed by link at its own value: the goods lie again where they were sold from, in the same lot, and the cost
--     of goods goes down by the same amount. Goods that came back spoiled are thrown away next, by RecordDisposition: that loss is then seen as a loss;
--   * the sale's income journal is reversed by link, so income, discount and what the customer owes go down together;
--   * T com.order_cancellation says who took it back, why, who approved, and what the customer had paid by then. One per sale, append-only.
-- The sale itself is not changed: com.customer_order stays COMMITTED, as it was sold; that a cancellation exists is its state from then on.
-- Money: nothing leaves a drawer here (Master: returns, waste and refund are separate). What the customer had paid is owed back to them; it is paid out by
--   RecordVerifiedRefund (180). Until then the allocation stands, and the receivable account shows what the business owes.
--   A bill whose journal is reversed owes nothing: api._order_unpaid says 0, and the database refuses new money on it, whoever writes it.
-- Who: allowed CancelOrder at the site of the sale and at the workspace's root (the right to ask at the root is that of 056, K-157 (1)), with an approval of
--   exactly this: sale, reason, paper, amount. The approver is none of: who takes back, who sold, whose drawer it was, who took the money.
-- Not here: a part of a sale (AcceptReturn), a sale of another channel, a time limit. Dated now, in the open period: yesterday's figures stay as they were.
-- C-268 asks for evidence_id; here it may be absent, because at a counter the reason and the second person are the paper. review_id is optional, and must be the
--   approving vote when it is given.
-- Lock order: authority, key, the sale (com.order_cancellation), stock pools (159), the bill (fin.open_item), then the engines' own. RecordCashTender takes a
--   drawer and then the bill, CommitOrder a drawer and then the pools: no circle.
-- K-3: replaces api._order_unpaid (176) and api.ui_b04_effect_basis (161: one more action), both by body hash. Renumbering: the file name and the two '179' at the end.
-- Tests: tests/b05-sale-return-postgres.mjs (receipt key b05_sale_return_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._cash_tender_request(jsonb)') IS NULL OR to_regprocedure('api._approved_request_without(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL
       OR to_regprocedure('api._lock_stock_pools(uuid,uuid,uuid,uuid,uuid[])') IS NULL THEN
        RAISE EXCEPTION '179 requires 159 to 178' USING ERRCODE='55000'; END IF;
    IF to_regclass('com.order_cancellation') IS NOT NULL THEN RAISE EXCEPTION '179 expects no cancellation before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'api._order_unpaid(uuid,uuid)'::regprocedure) <> '17f333891697b063b558c8dc16fc3c3d7489421cf94983dc3a94df89c949511c'
       OR (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = 'api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)'::regprocedure) <> '053b84ecfa7e5a218637e9547ea964fc248f6eb317a43af80628318f63c96cc3' THEN
        RAISE EXCEPTION '179 base differs from the reviewed 176 / 161 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage (not in the Master: C-268 names no table; put to control)
CREATE TABLE com.order_cancellation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    order_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason ~ '[^[:space:]]'),
    evidence_id uuid,
    cancelled_at timestamptz NOT NULL CHECK (isfinite(cancelled_at)),
    cancelled_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    approval_request_id uuid NOT NULL,
    approver_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    amount numeric(38,8) NOT NULL CHECK (amount >= 0),
    paid_amount numeric(38,8) NOT NULL CHECK (paid_amount >= 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    occurrence_id uuid NOT NULL,
    journal_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT order_cancellation_once UNIQUE (tenant_id, order_id),
    CONSTRAINT order_cancellation_one_approval UNIQUE (tenant_id, approval_request_id),
    CONSTRAINT order_cancellation_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT order_cancellation_one_journal UNIQUE (tenant_id, journal_id),
    CONSTRAINT order_cancellation_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT order_cancellation_other_approver CHECK (approver_id <> cancelled_by),
    CONSTRAINT order_cancellation_paid_within CHECK (paid_amount <= amount),
    FOREIGN KEY (tenant_id, order_id) REFERENCES com.customer_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX order_cancellation_evidence ON com.order_cancellation (tenant_id, evidence_id);
CREATE INDEX order_cancellation_day ON com.order_cancellation (tenant_id, cancelled_at);
CREATE INDEX order_cancellation_by ON com.order_cancellation (cancelled_by);
CREATE INDEX order_cancellation_approver ON com.order_cancellation (approver_id);
CREATE INDEX order_cancellation_marker ON com.order_cancellation (synthetic_marker_id);
CREATE TRIGGER guard_com_producer BEFORE INSERT ON com.order_cancellation FOR EACH ROW EXECUTE FUNCTION com.guard_com_producer();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON com.order_cancellation FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE com.order_cancellation ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON com.order_cancellation FROM PUBLIC;
GRANT SELECT, INSERT ON com.order_cancellation TO c10_definer;
CREATE POLICY c10_definer_select ON com.order_cancellation FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON com.order_cancellation FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());

-- ---------------------------------------------------------------- 2. a bill that was taken back
-- whether the journal a bill stands on is reversed
CREATE FUNCTION fin.open_item_taken_back(p_tenant uuid, p_open_item uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                     JOIN fin.journal r ON r.tenant_id = l.tenant_id AND r.original_journal_id = l.journal_id WHERE i.tenant_id = p_tenant AND i.id = p_open_item)
$$;
REVOKE ALL ON FUNCTION fin.open_item_taken_back(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fin.open_item_taken_back(uuid,uuid) TO c10_definer;

-- who had a hand in a sale: who sold, whose drawer it was, who took money for it. None of them approves that it comes back
CREATE FUNCTION com.sale_hands(p_tenant uuid, p_order uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT array_remove(ARRAY[o.sold_by, c.custodian_id], NULL)
           || ARRAY(SELECT t.actor_id FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = a.tender_id WHERE a.tenant_id = p_tenant AND a.open_item_id = o.open_item_id AND t.actor_id IS NOT NULL)
      FROM com.customer_order o LEFT JOIN pay.cash_shift c ON c.tenant_id = p_tenant AND c.id = o.cash_shift_id WHERE o.tenant_id = p_tenant AND o.id = p_order
$$;
REVOKE ALL ON FUNCTION com.sale_hands(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION com.sale_hands(uuid,uuid) TO c10_definer;

-- the second line behind every writer: no new money on it. The name sorts after check_b04_open_item_allocation (087), which has taken the bill's lock by then
CREATE FUNCTION fin.check_open_item_not_taken_back() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF fin.open_item_taken_back(NEW.tenant_id, NEW.open_item_id) THEN RAISE EXCEPTION 'open_item_taken_back' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fin.check_open_item_not_taken_back() FROM PUBLIC;
-- after guard_allocation_not_taken_back (172), which holds the open item's lock and answers first; 183 adds the rule for a part
CREATE TRIGGER guard_open_item_not_taken_back BEFORE INSERT ON fin.open_item_allocation FOR EACH ROW WHEN (NEW.original_allocation_id IS NULL) EXECUTE FUNCTION fin.check_open_item_not_taken_back();

-- what a customer still has to pay for an order (176): 0 when it was free, and 0 when it was taken back
CREATE OR REPLACE FUNCTION api._order_unpaid(p_tenant uuid, p_open_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT CASE WHEN fin.open_item_taken_back(p_tenant, i.id) THEN 0 ELSE
                              i.original_amount - coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)
                                                              FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.open_item_id = i.id), 0) END
                       FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = p_open_item), 0)
$$;

-- ---------------------------------------------------------------- 3. the request and the plan (private)
-- C-268 in one form (pure: it reads no table). 23514 cancel_order_request_invalid, DETAIL the member.
CREATE FUNCTION api._cancel_order_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x NOT IN ('order_id','reason','evidence_id','review_id') ORDER BY x LIMIT 1;
    bad := coalesce(bad, CASE WHEN ops._s4_uuid(q->'order_id') IS NOT TRUE THEN 'order_id'
        WHEN NOT coalesce(jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]', false) THEN 'reason'
        WHEN q ? 'evidence_id' AND ops._s4_uuid(q->'evidence_id') IS NOT TRUE THEN 'evidence_id' WHEN q ? 'review_id' AND ops._s4_uuid(q->'review_id') IS NOT TRUE THEN 'review_id' END);
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'cancel_order_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('order_id', lower(q->>'order_id'), 'reason', q->>'reason', 'evidence_id', lower(q->>'evidence_id'), 'review_id', lower(q->>'review_id')));
END $$;

-- What an approval is asked for: {request (without review_id), amount (what the customer was to pay), currency, effect_digest}. The digest names the sale, the
-- reason, the paper, the amount and every movement and journal that is reversed. Money taken in between does not change it: the bill is the same bill.
-- 23503 cancel_order_unknown, 23505 order_already_cancelled, 23503 cancel_order_evidence_unknown.
CREATE FUNCTION api._cancel_order_plan(p_tenant uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o com.customer_order; r jsonb := q - 'review_id'; amt text; mv jsonb;
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'cancel_order_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id = p_tenant AND c.order_id = o.id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    IF q ? 'evidence_id' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cancel_order_evidence_unknown' USING ERRCODE='23503'; END IF;
    amt := trim_scale(o.net_amount)::text;
    SELECT jsonb_agg(m.id ORDER BY m.movement_slot COLLATE "C") INTO mv FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = o.occurrence_id;
    RETURN jsonb_build_object('request', r, 'amount', amt, 'currency', o.currency, 'effect_digest', api._payload_hash(jsonb_build_object('action', 'CancelOrder', 'tenant_id', p_tenant,
             'request', r, 'amount', amt, 'currency', o.currency, 'journal_id', o.journal_id, 'movements', mv)));
END $$;

-- ---------------------------------------------------------------- 4. CancelOrder (C-268)
-- Result: cancellation_id, order_id, amount, paid_amount (what the customer had paid, so what is owed back), command_receipt_id, audit_seq, replayed. The
--   receipt's projection is the Master's: {subject_ref the sale, state 'CANCELLED', evidence_ids, effect_refs [the cancellation, the journal, the movements]}.
-- Refusals after authority (an unknown sale is refused as authority), in this order: 23514 cancel_order_request_invalid (DETAIL); 55000 SYNTHETIC_CONTEXT_REQUIRED;
--   under the key the stored result or 23505; 23505 order_already_cancelled; 23503 cancel_order_evidence_unknown; C1E01 (no approval of exactly this); 23514
--   cancel_order_same_person; 23514 cancel_order_review_mismatch; those of 055/056 and of the two engines.
CREATE FUNCTION api.cancel_order(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (cancellation_id uuid, order_id uuid, amount text, paid_amount text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; mk uuid; o com.customer_order; plan jsonb;
        no uuid[]; reqid uuid; v record; e record; m record; n int := 0; mv jsonb; refs jsonb := '[]'::jsonb; jid uuid; paid numeric := 0; at timestamptz; res jsonb; s bigint;
        cid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'cancel_order_request_invalid' USING ERRCODE='23514'; END IF;
    IF ops._s4_uuid(q->'order_id') IS NOT TRUE THEN RAISE EXCEPTION 'cancel_order_request_invalid' USING ERRCODE='23514', DETAIL='order_id'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    -- authority at the site of the sale; an unknown sale is refused as authority
    PERFORM api._aud_context(p_tenant);
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.site_id = o.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CancelOrder');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('CancelOrder');
    q := api._cancel_order_request(q);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: CancelOrder acts only inside a live synthetic isolation context; re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'CancelOrder', 'tenant_id', p_tenant, 'request', q));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.order_cancellation.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'CancelOrder',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.id, c.order_id, trim_scale(c.amount)::text, trim_scale(c.paid_amount)::text, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.order_cancellation' AND a.subject_id=c.id AND a.action_key='CancelOrder'), true
          FROM com.order_cancellation c WHERE c.tenant_id=p_tenant AND c.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;

    -- ---------------------------------------------------------- the sale, its goods and its bill, each under its lock
    PERFORM pg_advisory_xact_lock(hashtextextended('com.order_cancellation:'||p_tenant::text||':'||o.id::text, 0));
    IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id=p_tenant AND c.order_id=o.id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    PERFORM api._lock_stock_pools(p_tenant, o.entity_id, o.business_id, o.site_id, ARRAY(SELECT l.item_id FROM com.order_line l WHERE l.tenant_id=p_tenant AND l.order_id=o.id));
    IF o.open_item_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||o.open_item_id::text, 0)); END IF;
    plan := api._cancel_order_plan(p_tenant, q);

    -- ---------------------------------------------------------- the approval: of exactly this, by somebody who had no hand in the sale
    no := ARRAY[w.actor_id] || com.sale_hands(p_tenant, o.id);
    root := mdm._tenant_root(p_tenant);
    reqid := api._approved_request_without(p_tenant, root, 'CancelOrder', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT (array_agg(d.reviewer_id ORDER BY d.reviewed_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved, bool_or(d.id = (q->>'review_id')::uuid) AS named INTO v
      FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=reqid AND d.decision='APPROVE';
    IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'cancel_order_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    IF q ? 'review_id' AND v.named IS NOT TRUE THEN RAISE EXCEPTION 'cancel_order_review_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'CancelOrder', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) INTO paid FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id;

    -- ---------------------------------------------------------- write: the goods back at their own value, the income back, the cancellation
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.order_cancellation',cid::text,h,w.actor_id,at,at,'RECORDED');
    FOR m IN SELECT x.id, x.movement_slot FROM inv.movement x WHERE x.tenant_id=p_tenant AND x.occurrence_id=o.occurrence_id ORDER BY x.movement_slot COLLATE "C" LOOP
        n := n + 1;
        mv := api._post_stock_movement(p_tenant, occ, 'com.order_cancellation:'||n, e.policy_version_id, at, NULL, m.id);
        PERFORM api._aud_context(p_tenant);
        refs := refs || (mv->'movement_id');
    END LOOP;
    jid := api._post_native_journal(p_tenant, o.entity_id, occ, 'FIN_JOURNAL', 'com.sale_cancelled', e.policy_version_id, at, NULL, o.journal_id);
    PERFORM api._aud_context(p_tenant);
    res := jsonb_build_object('subject_ref', o.id, 'state', 'CANCELLED', 'evidence_ids', CASE WHEN q ? 'evidence_id' THEN jsonb_build_array(q->'evidence_id') ELSE '[]'::jsonb END,
             'effect_refs', jsonb_build_array(cid, jid) || refs);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CancelOrder',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c268.cancel-order.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO com.order_cancellation (id,tenant_id,version,created_at,order_id,reason,evidence_id,cancelled_at,cancelled_by,approval_request_id,approver_id,amount,paid_amount,currency,occurrence_id,journal_id,command_receipt_id,synthetic_marker_id)
      VALUES (cid,p_tenant,1,at,o.id,q->>'reason',(q->>'evidence_id')::uuid,at,w.actor_id,reqid,v.approver,o.net_amount,paid,o.currency,occ,jid,rcp,mk);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'CancelOrder', 'com.order_cancellation', cid, h);
    RETURN QUERY SELECT cid, o.id, trim_scale(o.net_amount)::text, trim_scale(paid)::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. what an approval is asked for: the 161 body, and one more action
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','RecordOperatingExpense','CancelOrder') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._cancel_order_request(jsonb)','api._cancel_order_plan(uuid,jsonb)','api.cancel_order(text,uuid,jsonb,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.cancel_order(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 6. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('CancelOrder','MONETARY','cancel_order','179','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('CancelOrder','MANDATORY','{cancel_order}','179','L2-sale C-268 CancelOrder r1: synthetic-only whole counter sale taken back, stock, cost, income and receivable reversed by link in one transaction');
