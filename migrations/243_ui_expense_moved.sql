-- 243 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). The reads behind three commands of C10-PURCHASE on a shop's running cost: moved to the right expense account
-- (C-326, 210; Center K-198 (8)), taken back after the bank gave the money back (211; K-199 (7)), and taken back when its shop has closed (209; K-193 (5)).
-- Read only: no table, grant, hold or registry row changes here.
--   * api.ui_operating_expenses: opens at the legal entity for whoever may take a cost back or move it there. account_code says where the cost stands now, with its moves; 'move' whether
--     it can go elsewhere, 'accounts' where to; 'moves_asked' the open requests; 'bank_returns' the bank's papers that no cost has used; 'site_closed'.
--   * api._ui_take_back: BANK_DOCUMENT now means that the bank's paper is not registered yet, and 'bank_returns' lists those that fit this cost. New: MOVED (put it back on its
--     first account first), BANK_MOVED and BANK_BEFORE_MOVE (held by 211: the bank's date is older than the move).
--   * api._ui_involved, api._ui_may_finish, api.ui_b04_effect_basis, api._ui_names: the move, the bank's paper and the closed shop, as the commands judge them.
--   * new, private: api._ui_bank_returns, api._ui_expense_scope, api._ui_expense_account.
-- K-3: the six replaced bodies are checked by hash first. Renumbering: the file name, the '243' in the messages and 209, 210, 211 in the comments. Tests: tests/app-expense-moved.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._expense_reclassification_plan(uuid,jsonb)') IS NULL OR to_regprocedure('ops.bank_return_advice_schema()') IS NULL THEN
        RAISE EXCEPTION '243 requires the cost moved to another account (210) and the bank document of money that came back (211)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES
            ('api._ui_take_back(uuid,uuid)','b5994a2b72d824451a7efe8960e59e3f05a75e1f653a1d70ccf83d117e6a22dc'),
            ('api._ui_involved(uuid,text,jsonb)','9b1cbf98909a19609db62e6ca7e234f3961d1b8ab43e24a43aab6c939a85cb6a'),
            ('api._ui_may_finish(text,uuid,text,jsonb)','727d25a12aa2c571ec98a26cf3dd0aa85a02498e5b9492aeb73b4b97001959f6'),
            ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)','947ab7906735963c2bff797a306741a1b4a2491f8351e102da3709fc0c919237'),
            ('api._ui_names(uuid,uuid[],boolean)','1d150fc7a11e6fa2fb53e2a18c572b07def5dc85b44527810e98ad0938ff8985'),
            ('api.ui_operating_expenses(text,uuid,uuid,uuid)','1f8128e224d5d245ad7d85ea33222409aa79e0fafb09c5f90310887ac870bc53')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '243 base differs from the reviewed bodies of 198, 236, 238' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- three small questions
-- the bank's papers of money that came back, registered at a legal entity (null: any), whose reference that account does not have yet
CREATE FUNCTION api._ui_bank_returns(p_tenant uuid, p_entity uuid) RETURNS TABLE (artifact_id uuid, created_at timestamptz, doc jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT h.artifact_id, h.created_at, h.doc FROM (
        SELECT v.artifact_id, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb AS doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.id = v.scope_id AND g.scope_kind = 'ENTITY' AND (p_entity IS NULL OR g.entity_id = p_entity)
         WHERE v.tenant_id = p_tenant AND v.kind = 'BANK_RETURN_ADVICE') h
     WHERE NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = (h.doc->>'bank_account_id')::uuid AND x.external_ref = h.doc->>'external_ref')
$$;
-- where the right on a cost is asked: its shop, or the legal entity in whose books it stands once the shop has closed (209)
CREATE FUNCTION api._ui_expense_scope(p_tenant uuid, p_expense uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN r.valid_to <= statement_timestamp() THEN api._entity_scope(p_tenant, j.entity_id) ELSE r.id END FROM fin.expense_voucher x
      JOIN iam.scope_registry r ON r.tenant_id = p_tenant AND r.scope_kind = 'SITE' AND r.site_id = x.site_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = x.journal_id
     WHERE x.tenant_id = p_tenant AND x.id = p_expense ORDER BY (r.valid_to IS NULL OR r.valid_to > statement_timestamp()) DESC, r.valid_from DESC LIMIT 1
$$;
-- may a cost in this currency stand on this account: active, an expense, without a role (210)
CREATE FUNCTION api._ui_expense_account(p_tenant uuid, p_account uuid, p_currency text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = p_account AND a.account_kind = 'EXPENSE' AND a.state = 'ACTIVE' AND (a.currency IS NULL OR a.currency = p_currency)
                      AND NOT EXISTS (SELECT FROM fin.account_role_assignment z WHERE z.tenant_id = p_tenant AND z.account_id = a.id))
$$;
REVOKE ALL ON FUNCTION api._ui_bank_returns(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api._ui_bank_returns(uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_expense_scope(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api._ui_expense_scope(uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_expense_account(uuid,uuid,text) FROM PUBLIC;
ALTER FUNCTION api._ui_expense_account(uuid,uuid,text) OWNER TO c10_definer;

-- ---------------------------------------------------------------- may it be taken back: the 198 body
CREATE OR REPLACE FUNCTION api._ui_take_back(p_tenant uuid, p_expense uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('why_not', CASE WHEN x.paid_from = 'BANK' AND v.moved THEN 'BANK_MOVED' WHEN v.moved THEN 'MOVED'
                   WHEN x.paid_from = 'BANK' AND b.n = 0 THEN CASE WHEN b.early > 0 THEN 'BANK_BEFORE_MOVE' ELSE 'BANK_DOCUMENT' END
                   WHEN x.paid_from = 'PAYABLE' AND (SELECT coalesce(sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END), 0) FROM fin.open_item_allocation o
                                                      WHERE o.tenant_id = p_tenant AND o.open_item_id = x.open_item_id) <> 0 THEN 'PAID'
                   WHEN x.paid_from = 'CASH' AND w.n = 0 THEN 'NO_DRAWER' END, 'drawers', w.d)
           -- the bank's papers of the money that came back, and what a new one has to say: the account, at the legal entity where it is registered
           || CASE WHEN x.paid_from = 'BANK' THEN jsonb_build_object('bank_returns', b.d, 'bank_account_id', t.bank_account_id, 'entity_scope_id', api._entity_scope(p_tenant, j.entity_id)) ELSE '{}'::jsonb END
      FROM fin.expense_voucher x
      JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = x.journal_id
      LEFT JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = x.tender_id
      CROSS JOIN LATERAL (SELECT fin.expense_account_now(p_tenant, x.id) <> x.expense_account_id AS moved,
                                 (SELECT max(m.actual_at) FROM fin.expense_reclassification m WHERE m.tenant_id = p_tenant AND m.expense_voucher_id = x.id) AS last) v
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE r.fits) AS n, count(*) FILTER (WHERE NOT r.fits) AS early,
               coalesce(jsonb_agg(jsonb_build_object('bank_evidence_id', r.artifact_id, 'external_ref', r.doc->'external_ref', 'came_back_at', r.doc->'actual_at', 'registered_at', r.created_at)
                 ORDER BY r.created_at, r.artifact_id) FILTER (WHERE r.fits), '[]'::jsonb) AS d
          FROM (SELECT h.*, (h.doc->>'actual_at')::timestamptz >= coalesce(v.last, x.actual_at) AS fits FROM api._ui_bank_returns(p_tenant, j.entity_id) h
                 WHERE x.paid_from = 'BANK' AND (h.doc->>'bank_account_id')::uuid = t.bank_account_id AND (h.doc->>'amount')::numeric = x.amount AND h.doc->>'currency' = x.currency
                   AND (h.doc->>'actual_at')::timestamptz BETWEEN x.actual_at AND clock_timestamp()) r) b
      CROSS JOIN LATERAL (
        SELECT count(*) AS n, coalesce(jsonb_agg(jsonb_build_object('custodian_id', c.custodian_id, 'site_label', s.name, 'opened_at', c.opened_at) ORDER BY c.opened_at, c.id), '[]'::jsonb) AS d
          FROM pay.cash_shift c JOIN org.site s ON s.tenant_id = p_tenant AND s.id = c.site_id
         WHERE x.paid_from = 'CASH' AND c.tenant_id = p_tenant AND c.site_id = x.site_id AND c.cash_ledger_account_id = x.credit_account_id AND api._w4_current_member(p_tenant, c.custodian_id)
           AND coalesce((SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = c.id ORDER BY e.event_no DESC LIMIT 1), 'OPEN') = 'OPEN'
           AND (c.id = t.cash_shift_id OR EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.cash_shift_id AND e.kind = 'CLOSE'))) w
     WHERE x.tenant_id = p_tenant AND x.id = p_expense AND NOT EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id = p_tenant AND z.expense_voucher_id = x.id)
$$;

-- ---------------------------------------------------------------- whose vote does not count: the 236 body
CREATE OR REPLACE FUNCTION api._ui_involved(p_tenant uuid, p_action text, p_document jsonb) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(DISTINCT x.who) FILTER (WHERE x.who IS NOT NULL), '{}') FROM (
        SELECT v.origin_actor_id FROM ops.artifact_provenance v
         WHERE v.tenant_id = p_tenant AND v.artifact_id IN ((p_document->>'evidence_id')::uuid, (p_document->>'bank_evidence_id')::uuid) AND p_action IN ('RecordOperatingExpense','RecordManualBankTender','ReverseOperatingExpense')
        UNION ALL SELECT (p_document->>'custodian_id')::uuid WHERE p_action = 'RecordOperatingExpense'
        -- taken back: who recorded the expense, who registered its voucher, whose drawer paid and whose gets the money
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT s.custodian_id FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = p_tenant AND s.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = x.tender_id), (p_document->>'custodian_id')::uuid])
          FROM fin.expense_voucher x WHERE p_action = 'ReverseOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        -- goods that did not arrive: who sent the shipment and who received it
        UNION ALL SELECT o.actor_id FROM inv.transfer t JOIN ops.occurrence o ON o.tenant_id = p_tenant AND (o.id = t.occurrence_id
                    OR o.id IN (SELECT e.occurrence_id FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = t.id AND e.kind = 'RECEIVED'))
         WHERE p_action = 'SettleTransfer' AND t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid
        -- what an order gave: who took its materials or brought them back; taken back again: who wrote it down
        UNION ALL SELECT o.actor_id FROM ops.occurrence o WHERE p_action = 'RecordYield' AND o.tenant_id = p_tenant
           AND o.id IN (SELECT x.occurrence_id FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid
                        UNION ALL SELECT x.occurrence_id FROM mfg.input_return x WHERE x.tenant_id = p_tenant AND x.work_order_id = (p_document->>'work_order_id')::uuid)
        UNION ALL SELECT o.actor_id FROM mfg.yield y JOIN ops.occurrence o ON o.tenant_id = p_tenant AND o.id = y.occurrence_id
         WHERE p_action = 'ReverseYield' AND y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid
        -- the difference of a count: whose drawer it is, who counted, who registered the sheet
        UNION ALL SELECT unnest(ARRAY[(p_document->>'custodian_id')::uuid, (api._cash_count(p_tenant, k.id, k.opening)->>'counted_by')::uuid,
                 (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->>'evidence_id')::uuid)])
          FROM (SELECT (p_document->>'cash_shift_id')::uuid AS id, api._cash_count_is_opening(p_tenant, (p_document->>'cash_shift_id')::uuid, (p_document->>'evidence_id')::uuid) AS opening) k WHERE p_action = 'ManageCashShift'
        -- moved to another expense account: who recorded the expense, who registered its voucher, who made the move before
        UNION ALL SELECT unnest(ARRAY[x.actor_id, (SELECT v.origin_actor_id FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = x.evidence_id AND v.kind = 'EXPENSE_VOUCHER'),
                 (SELECT m.actor_id FROM fin.expense_reclassification m WHERE m.tenant_id = p_tenant AND m.expense_voucher_id = x.id ORDER BY m.step DESC LIMIT 1)])
          FROM fin.expense_voucher x WHERE p_action = 'ReclassifyOperatingExpense' AND x.tenant_id = p_tenant AND x.id = (p_document->>'expense_voucher_id')::uuid
        UNION ALL SELECT v.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance v ON v.tenant_id = t.tenant_id AND v.artifact_id = t.evidence_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        UNION ALL SELECT unnest(api._bills_entered_by(p_tenant, CASE p_action WHEN 'AllocateOpenItem' THEN ARRAY[(p_document->>'open_item_id')::uuid]
                 WHEN 'RecordManualBankTender' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e) ELSE '{}' END))) x(who)
$$;

-- ---------------------------------------------------------------- where it is carried out: the 236 body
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
    ELSIF p_action IN ('ReverseOperatingExpense','ReclassifyOperatingExpense') THEN
        sc := api._ui_expense_scope(p_tenant, (p_document->>'expense_voucher_id')::uuid);
    ELSIF p_action = 'SettleTransfer' THEN
        -- where the goods turned up, or where they left; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, CASE p_document->>'settlement_kind' WHEN 'RECEIVED_LATER' THEN t.to_site_id ELSE t.from_site_id END) INTO sc
          FROM inv.transfer t WHERE t.tenant_id = p_tenant AND t.id = (p_document->>'transfer_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        -- where the order is made; the command also asks for the right at the root, where the approval stands
        SELECT api._site_scope(p_tenant, o.site_id) INTO sc FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = CASE p_action WHEN 'RecordYield' THEN (p_document->>'work_order_id')::uuid
                 ELSE (SELECT y.work_order_id FROM mfg.yield y WHERE y.tenant_id = p_tenant AND y.id = (p_document->>'yield_id')::uuid) END;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSIF p_action = 'ManageCashShift' THEN
        -- the shop of the drawer; the command also asks for the right at the root, where the approval stands
        SELECT g.id INTO sc FROM pay.cash_shift x JOIN iam.scope_registry g ON g.tenant_id = p_tenant AND g.site_id = x.site_id AND g.scope_kind = 'SITE' AND g.valid_to IS NULL WHERE x.tenant_id = p_tenant AND x.id = (p_document->>'cash_shift_id')::uuid;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), p_action);
        EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;

-- ---------------------------------------------------------------- the basis of an approval: the 236 body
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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
        -- within the order the command asks for no approval, so none is opened, unless a settled count already saw the goods (210)
        IF jsonb_array_length(plan->'above_order') = 0 AND NOT plan ? 'counted_before' THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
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
    ELSIF p_action = 'ReverseOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reversal_plan(p_tenant, api._expense_reversal_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'SettleTransfer' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods that did not arrive are settled only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- nobody types the amount: it is what these goods are worth in the books, worked out by the engine
        plan := api._transfer_event_plan(p_tenant, api._transfer_request(q, 'SettleTransfer'), q->>'settlement_kind', clock_timestamp());
        PERFORM api._transfer_sheet_once(p_tenant, (plan->>'site_id')::uuid, 'TRANSFER_SETTLE', (plan->>'evidence_id')::uuid, plan->>'sheet_no');
        -- a worth may have eight places and an approval carries six: its amount is the highest value it covers, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are made only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF p_action = 'RecordYield' THEN
            plan := api._record_yield_plan(p_tenant, api._record_yield_request(q), clock_timestamp());
            PERFORM api._ui_yield_sheet_once(p_tenant, (plan->>'site_id')::uuid, (plan->>'evidence_id')::uuid, plan->>'sheet_no');
            -- nobody is asked to agree to what needs no second person
            IF (plan->>'recipe_followed')::boolean THEN RAISE EXCEPTION 'yield_needs_no_approval' USING ERRCODE='23514'; END IF;
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(q)); END IF;
        -- nobody types the amount: it is what the materials are worth in the books. A worth may have eight places and an approval carries six, and it is the highest value covered, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ManageCashShift' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a drawer is counted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- of the steps of a drawer only this one has an amount and an approval. The approver reads what differs; what a running drawer began with is not told
        IF q->>'action' IS DISTINCT FROM 'POST_DIFFERENCE' THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        plan := api._cash_difference_plan(p_tenant, api._manage_cash_shift_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
        q := q || jsonb_build_object('count', coalesce(plan->>'count', 'CLOSE'), 'difference', plan->'difference')
               || CASE WHEN plan ? 'count' THEN '{}'::jsonb ELSE jsonb_build_object('counted', plan->'counted', 'expected', plan->'expected') END;
    ELSIF p_action = 'ReclassifyOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is moved to another account only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reclassification_plan(p_tenant, api._expense_reclassification_request(q));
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

-- ---------------------------------------------------------------- the names: the 238 body
CREATE OR REPLACE FUNCTION api._ui_names(p_tenant uuid, p_ids uuid[], p_money boolean) RETURNS TABLE (id uuid, kind text, label text, facts jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH ids AS MATERIALIZED (SELECT DISTINCT u AS id FROM unnest(p_ids) u)
    SELECT i.id, 'ENTITY' AS kind, t.legal_name AS label, NULL::jsonb AS facts FROM ids i JOIN org.legal_entity t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'BUSINESS', t.name, NULL FROM ids i JOIN org.business t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'SITE', t.name, NULL FROM ids i JOIN org.site t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'LOCATION', s.name || ' / ' || t.location_code, NULL FROM ids i JOIN org.location t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    UNION ALL SELECT i.id, 'PARTY', t.name, NULL FROM ids i JOIN mdm.party t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ITEM', t.name, NULL FROM ids i JOIN mdm.item t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a lot by its goods and what is printed on it
    UNION ALL SELECT i.id, 'LOT', m.name, jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id)) FROM ids i JOIN inv.stock_lot t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id
    UNION ALL SELECT i.id, 'UNIT', t.unit_code, NULL FROM ids i JOIN mdm.unit t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ACCOUNT', t.account_code, jsonb_build_object('names', api._account_names(p_tenant, t.id)) FROM ids i JOIN fin.account t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ORDER', t.order_code, jsonb_build_object('supplier_label', y.name, 'state', t.state) FROM ids i JOIN pur.purchase_order t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
    -- a line of an order: what was ordered, to set beside what came
    UNION ALL SELECT i.id, 'ORDER_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'ordered', trim_scale(t.qty)::text, 'unit', u.unit_code)
                -- the person who asked may be somebody to whom the order page shows no price
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.purchase_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    UNION ALL SELECT i.id, 'BANK_ACCOUNT', t.account_alias, jsonb_build_object('names', api._account_names(p_tenant, t.ledger_account_id)) FROM ids i JOIN pay.bank_account t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a bill by the number the supplier gave it, a running cost still owed by its words; an opening balance has neither
    UNION ALL SELECT i.id, 'BILL', coalesce(m.invoice_number, v.description), jsonb_build_object('supplier_label', y.name, 'due_date', t.due_date)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                LEFT JOIN pur.invoice_match m ON m.tenant_id = p_tenant AND m.occurrence_id = j.occurrence_id AND m.state = 'MATCHED'
                LEFT JOIN fin.expense_voucher v ON v.tenant_id = p_tenant AND v.occurrence_id = j.occurrence_id
               WHERE j.effect_slot <> 'pay.customer_advance'
    -- money a customer left (190): whose, where and when
    UNION ALL SELECT i.id, 'CUSTOMER_ADVANCE', y.name, jsonb_build_object('site_label', s.name, 'taken_at', n.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency, 'owes', trim_scale(api._customer_owes(p_tenant, l.site_id, t.party_id, t.currency))::text) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id AND j.effect_slot = 'pay.customer_advance'
                JOIN pay.tender n ON n.tenant_id = p_tenant AND n.occurrence_id = j.occurrence_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- the earlier payment whose rest is used, by the bank's reference; cash at a counter has none and is known by who gave it
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at) || CASE WHEN t.direction = 'INFLOW' THEN jsonb_build_object('customer_label', y.name) ELSE '{}'::jsonb END
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END FROM ids i JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = i.id
                LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at)
                -- the number on a customer's slip: who approves sets it beside the paper (193)
                || CASE WHEN t.kind = 'SALE_RETURN_SLIP' THEN jsonb_build_object('paper_no', api._return_slip_no(p_tenant, i.id)) ELSE '{}'::jsonb END
                || CASE WHEN t.kind = 'STOCK_SHEET' THEN jsonb_build_object('paper_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no') ELSE '{}'::jsonb END
                -- the bank's paper of money that came back: the books take its date
                || CASE WHEN t.kind = 'BANK_RETURN_ADVICE' THEN (SELECT jsonb_build_object('external_ref', z.doc->'external_ref', 'came_back_at', z.doc->'actual_at')
                       || CASE WHEN p_money THEN jsonb_build_object('amount', z.doc->'amount', 'currency', z.doc->'currency') ELSE '{}'::jsonb END FROM (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) z) ELSE '{}'::jsonb END
                FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a running cost by its words: a request to take one back names nothing else
    UNION ALL SELECT i.id, 'EXPENSE', t.description, jsonb_build_object('site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'paid_from', t.paid_from, 'actual_at', t.actual_at, 'party_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.expense_voucher t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN fin.account a ON a.tenant_id = p_tenant AND a.id = fin.expense_account_now(p_tenant, t.id) LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    -- whose drawer pays: the keeper's newest one at the shop the same request names, by the shop and the time it was opened
    UNION ALL SELECT i.id, 'DRAWER', w.d->>'site_label', w.d-'site_label' FROM ids i JOIN iam.principal o ON o.id = i.id JOIN ids x ON true
                JOIN org.site t ON t.tenant_id = p_tenant AND t.id = coalesce((SELECT e.site_id FROM fin.expense_voucher e WHERE e.tenant_id = p_tenant AND e.id = x.id), x.id)
                CROSS JOIN LATERAL (SELECT api._ui_drawer(p_tenant, t.id, i.id) AS d) w WHERE w.d IS NOT NULL
    -- a line of a count that differs. Who may ask for its adjustment reads the books on the count page
    UNION ALL SELECT i.id, 'COUNT_DIFFERENCE', m.name, jsonb_build_object('difference', trim_scale(t.signed_base_delta)::text, 'unit', u.unit_code, 'counted', trim_scale(o.base_qty)::text)
                || coalesce((SELECT jsonb_build_object('lot_code', z.lot_code) FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.id = k.lot_id), '{}'::jsonb)
                FROM ids i JOIN inv.count_discrepancy t ON t.tenant_id = p_tenant AND t.id = i.id JOIN inv.count_observation o ON o.tenant_id = p_tenant AND o.id = t.observation_id
                JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = o.account_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'COUNT', s.name || ' / ' || l.location_code, jsonb_build_object('sheet_no', t.sheet_no, 'counted_at', t.snapshot_at) FROM ids i JOIN inv.count_session t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = t.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- a sale: who asked for it to be taken back may see no other sale, but this one is open to that person
    UNION ALL SELECT i.id, 'SALE', t.order_code, jsonb_build_object('sold_at', t.sold_at, 'site_label', s.name, 'customer_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.net_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN com.customer_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.customer_id
    -- a line of a sale: what was sold, to set beside what comes back
    UNION ALL SELECT i.id, 'SALE_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'sold', trim_scale(t.qty)::text, 'unit', u.unit_code)
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN com.order_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    -- a shipment by the number on its paper, and a part of it: what was sent and what is still on the way
    UNION ALL SELECT i.id, 'TRANSFER', t.sheet_no, jsonb_build_object('from_label', f.name || ' / ' || a.location_code, 'to_label', g.name || ' / ' || b.location_code, 'sent_at', t.dispatched_at)
                FROM ids i JOIN inv.transfer t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site f ON f.tenant_id = p_tenant AND f.id = t.from_site_id JOIN org.site g ON g.tenant_id = p_tenant AND g.id = t.to_site_id
                JOIN org.location a ON a.tenant_id = p_tenant AND a.id = t.from_location_id JOIN org.location b ON b.tenant_id = p_tenant AND b.id = t.to_location_id
    UNION ALL SELECT i.id, 'TRANSFER_LINE', m.name, jsonb_build_object('sent', trim_scale(l.base_qty)::text, 'unit', u.unit_code, 'lot_code', z.lot_code,
                        'on_the_way', trim_scale(l.base_qty - coalesce((SELECT sum(x.base_qty) FROM inv.transfer_event_line x WHERE x.tenant_id = p_tenant AND x.transfer_line_id = l.id), 0))::text)
                FROM ids i JOIN inv.transfer_line l ON l.tenant_id = p_tenant AND l.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = l.item_id
                JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = l.base_uom_id LEFT JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = l.lot_id
    -- an order to make goods by its number: what was planned, and what of each material is in the pot beside what the recipe asks for that plan
    UNION ALL SELECT i.id, 'WORK_ORDER', t.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'planned', trim_scale(t.planned_qty)::text, 'unit', u.unit_code, 'state', t.state,
                        'materials', api._ui_order_materials(p_tenant, t.id))
                FROM ids i JOIN mfg.work_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'YIELD', o.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'made', trim_scale(t.output_qty)::text, 'spoiled', trim_scale(t.waste_qty)::text, 'unit', u.unit_code,
                        'made_at', t.actual_at, 'sheet_no', t.sheet_no)
                FROM ids i JOIN mfg.yield t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = t.work_order_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = o.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = o.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    -- one running of a drawer: the shop and when it was opened and closed
    UNION ALL SELECT i.id, 'CASH_SHIFT', s.name, jsonb_build_object('opened_at', t.opened_at, 'closed_at', (SELECT e.actual_at FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.id AND e.kind = 'CLOSE'))
                FROM ids i JOIN pay.cash_shift t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
$$;

-- ---------------------------------------------------------------- the list: the 238 body
CREATE OR REPLACE FUNCTION api.ui_operating_expenses(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; everything boolean; ok boolean; ent uuid; cur text;
        lack text[] := '{}'; r text; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT everything AND place.scope_kind IN ('TENANT','SITE') THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RecordOperatingExpense'); everything := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    -- who may take an expense back or move it must find it here
    FOREACH r IN ARRAY ARRAY['ReverseOperatingExpense','ReclassifyOperatingExpense'] LOOP
        IF NOT everything AND place.scope_kind<>'BUSINESS' THEN
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, r); everything := true;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END IF;
    END LOOP;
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
       AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)
       AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id));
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
           -- at a legal entity: the vouchers on its accounts
           AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.account k WHERE k.tenant_id=p_tenant AND k.entity_id=place.entity_id
                 AND k.id=(convert_from(f.object_bytes, 'UTF8')::jsonb->'request'->>'expense_account_id')::uuid))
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
           AND (place.business_id IS NULL OR x.business_id=place.business_id) AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id))
           AND (edge.id IS NULL OR (x.created_at, x.id)<(edge.created_at, edge.id))
         ORDER BY x.created_at DESC, x.id DESC LIMIT 101),
    shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p)
    SELECT jsonb_build_object(
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_id', x.id, 'site_id', x.site_id, 'site_label', s.name, 'paid_from', x.paid_from, 'expense_account_id', a.id,
                     'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'actual_at', x.actual_at, 'recorded_at', x.created_at, 'description', x.description,
                     'party_id', x.party_id, 'party_label', y.name, 'custodian_id', c.custodian_id, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('site_label', s.name, 'opened_at', c.opened_at) END,
                     'account_alias', b.account_alias, 'external_ref', t.external_ref, 'journal_id', x.journal_id,
                     'mine', x.actor_id=me, 'entity_id', a.entity_id,
                     -- the shop has closed: the right at the legal entity counts
                     'site_closed', g.ended,
                     -- account_code is where the cost stands now. Its moves, first to last: empty when it stands where it was written
                     'moves', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'reason', m.reason, 'from_account_code', o.account_code, 'to_account_code', n.account_code) ORDER BY m.step), '[]'::jsonb)
                          FROM fin.expense_reclassification m JOIN fin.account o ON o.tenant_id=p_tenant AND o.id=m.from_account_id JOIN fin.account n ON n.tenant_id=p_tenant AND n.id=m.to_account_id
                         WHERE m.tenant_id=p_tenant AND m.expense_voucher_id=x.id),
                     -- may it go to another expense account ('accounts' below); null once it was taken back
                     'move', CASE WHEN NOT EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id)
                         THEN jsonb_build_object('why_not', CASE WHEN a.state<>'ACTIVE' THEN 'ACCOUNT_CLOSED' END) END,
                     -- 172: null, or when and why it was taken back
                     'taken_back', (SELECT jsonb_build_object('at', z.created_at, 'reason', z.reason) FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id),
                     -- null once it was taken back
                     'take_back', api._ui_take_back(p_tenant, x.id))
                     -- owed: how much of it is still to be paid
                     || CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('due_date', i.due_date, 'open', CASE WHEN EXISTS (SELECT FROM fin.expense_reversal z WHERE z.tenant_id=p_tenant AND z.expense_voucher_id=x.id) THEN '0' ELSE trim_scale(i.original_amount-coalesce(
                          (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id), 0))::text END)
                        ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=fin.expense_account_now(p_tenant, x.id)
                   CROSS JOIN LATERAL (SELECT NOT EXISTS (SELECT FROM iam.scope_registry g WHERE g.tenant_id=p_tenant AND g.scope_kind='SITE' AND g.site_id=x.site_id AND (g.valid_to IS NULL OR g.valid_to>at)) AS ended) g
                   LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.party_id LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
                   LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=t.bank_account_id
                   LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id WHERE x.n<=100),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=100 AND EXISTS (SELECT FROM shown z WHERE z.n=101)),
        -- the newest 200. 'expense' is what the voucher says: with voucher_id it is the whole expense
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'account_code', h.account_code, 'account_names', api._account_names(p_tenant, (h.said->>'expense_account_id')::uuid),
                       'party_label', h.party_name, 'account_alias', h.account_alias, 'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid),
                       'expense', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not recorded yet, while the voucher is still unused
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void, 'vote_not_counted', z.void, 'site_label', h.site_name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id), 'party_label', y.name, 'account_alias', b.account_alias,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid), 'expense', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordOperatingExpense') k JOIN sheets h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'RecordOperatingExpense', k.document) AS void) z
                     JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(k.document->>'expense_account_id')::uuid
                     LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(k.document->>'party_id')::uuid
                     LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(k.document->>'bank_account_id')::uuid WHERE everything),
        -- asked to be taken back and not taken back yet. 'why_not' says what has changed since: then only a new request helps, or nothing does
        'take_backs', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void AND w.why IS NULL, 'vote_not_counted', z.void, 'why_not', w.why, 'expense_id', x.id, 'site_label', s.name, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id),
                       'description', x.description, 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'reason', k.document->'reason', 'custodian_id', k.document->'custodian_id',
                       'bank_evidence_id', k.document->'bank_evidence_id', 'bank_return', (SELECT d.v-'bank_evidence_id' FROM jsonb_array_elements(z.now->'bank_returns') d(v) WHERE d.v->>'bank_evidence_id'=k.document->>'bank_evidence_id'),
                       'drawer', api._ui_drawer(p_tenant, x.site_id, (k.document->>'custodian_id')::uuid)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'ReverseOperatingExpense') k JOIN fin.expense_voucher x ON x.tenant_id=p_tenant AND x.id=(k.document->>'expense_voucher_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReverseOperatingExpense', k.document) AS void, api._ui_take_back(p_tenant, x.id) AS now) z
                     -- the approval holds for the drawer that was running when it was asked for (172)
                     CROSS JOIN LATERAL (SELECT coalesce(z.now->>'why_not', CASE WHEN x.paid_from='CASH' AND NOT EXISTS (SELECT FROM jsonb_array_elements(z.now->'drawers') d JOIN pay.cash_shift c
                           ON c.tenant_id=p_tenant AND c.site_id=x.site_id AND c.custodian_id=(d->>'custodian_id')::uuid AND c.opened_at=(d->>'opened_at')::timestamptz
                         WHERE d->>'custodian_id'=k.document->>'custodian_id' AND c.created_at<=k.asked_at) THEN 'DRAWER_CHANGED'
                         WHEN x.paid_from='BANK' AND NOT EXISTS (SELECT FROM jsonb_array_elements(z.now->'bank_returns') d(v) WHERE d.v->>'bank_evidence_id'=k.document->>'bank_evidence_id') THEN 'BANK_DOCUMENT_CHANGED' END) AS why) w
                     JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=fin.expense_account_now(p_tenant, x.id)
                    WHERE everything AND z.now IS NOT NULL AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)
                      AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id))),
        -- asked to be moved to another expense account and not moved yet. An approval holds for the account the cost stood on when it was asked for
        'moves_asked', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void AND w.why IS NULL, 'vote_not_counted', z.void, 'why_not', w.why, 'expense_id', x.id, 'site_label', s.name, 'description', x.description,
                       'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'reason', k.document->'reason', 'from_account_code', a.account_code, 'to_account_code', n.account_code, 'expense_account_id', n.id)
                       ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'ReclassifyOperatingExpense') k JOIN fin.expense_voucher x ON x.tenant_id=p_tenant AND x.id=(k.document->>'expense_voucher_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'ReclassifyOperatingExpense', k.document) AS void) z
                     JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=fin.expense_account_now(p_tenant, x.id)
                     JOIN fin.account n ON n.tenant_id=p_tenant AND n.id=(k.document->>'expense_account_id')::uuid
                     CROSS JOIN LATERAL (SELECT CASE WHEN EXISTS (SELECT FROM fin.expense_reclassification m WHERE m.tenant_id=p_tenant AND m.expense_voucher_id=x.id AND m.created_at>k.asked_at) THEN 'MOVED_SINCE'
                           WHEN a.state<>'ACTIVE' OR NOT api._ui_expense_account(p_tenant, n.id, x.currency) THEN 'ACCOUNT_CLOSED' END AS why) w
                    WHERE everything AND NOT EXISTS (SELECT FROM fin.expense_reversal q WHERE q.tenant_id=p_tenant AND q.expense_voucher_id=x.id) AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id)
                      AND (place.scope_kind<>'ENTITY' OR EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id=p_tenant AND j.id=x.journal_id AND j.entity_id=place.entity_id))),
        -- where a cost of this list may be moved: the expense accounts of its legal entity, in its currency (null: any)
        'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('entity_id', a.entity_id, 'expense_account_id', a.id, 'account_code', a.account_code, 'currency', a.currency) ORDER BY a.entity_id, a.account_code, a.id), '[]'::jsonb)
                       FROM fin.account a WHERE a.tenant_id=p_tenant AND everything AND api._ui_expense_account(p_tenant, a.id, coalesce(a.currency, ''))
                        AND a.entity_id IN (SELECT j.entity_id FROM shown x JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id WHERE x.n<=100)),
        -- the bank's papers of money that came back which no cost has used yet, newest 50: one with a wrong amount fits no cost, and is seen only here
        'bank_returns', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_evidence_id', h.artifact_id, 'registered_at', h.created_at, 'account_alias', h.account_alias) || (h.doc-'schema'-'label') ORDER BY h.created_at DESC, h.artifact_id), '[]'::jsonb)
                       FROM (SELECT h.*, b.account_alias FROM api._ui_bank_returns(p_tenant, CASE place.scope_kind WHEN 'ENTITY' THEN place.entity_id WHEN 'SITE' THEN ent END) h
                               JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(h.doc->>'bank_account_id')::uuid WHERE everything AND place.scope_kind<>'BUSINESS' ORDER BY h.created_at DESC, h.artifact_id LIMIT 50) h),
        -- at a shop: what a voucher may name there
        'choices', CASE WHEN place.scope_kind='SITE' THEN jsonb_build_object('site_id', place.site_id, 'currency', cur, 'missing_roles', to_jsonb(lack),
            'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_account_id', a.id, 'account_code', a.account_code, 'account_names', api._account_names(p_tenant, a.id)) ORDER BY a.account_code, a.id), '[]'::jsonb) FROM fin.account a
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
