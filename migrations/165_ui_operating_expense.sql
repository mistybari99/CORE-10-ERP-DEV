-- 165 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). The reads behind C10-PURCHASE's RecordOperatingExpense (162; C-318, Center K-139, K-167): a shop's
-- running cost, paid from a drawer or a bank account, still owed, or paid by the owner. Read only: no table, grant, hold or registry row changes here.
--   * api.ui_operating_expenses: the vouchers no expense has used, the expenses asked for and not recorded yet (K-156 (5), by api._ui_open_requests of 138) and the
--     expenses recorded, newest first. At a shop also what a voucher may name there: the expense accounts, the drawers that are open, the bank accounts and the
--     bank's documents no payment has used, the people who may be paid, and which of the two account roles is still missing.
--     Who reads: RecordOperatingExpense at the shop or at the workspace root; the Owner (131) also at a business. RegisterExpenseEvidence at the shop sees what the
--     voucher may name and the vouchers and bank documents of their own, nothing of others. No drawer says how much it holds (K-168 (4)).
--   * api._ui_involved: whose vote a command does not count (K-162 (3), K-167 (5)): for an expense who registered the voucher or the bank's document and whose drawer
--     pays; for a supplier's payment and the use of an advance who entered the bill or registered the bank's document. The person who asks never votes (056).
--   * api.ui_review_subject (154): 'involved' tells the reader that their own vote would not count.
--   * api._ui_may_finish (156): an expense is recorded at the shop of its voucher.   * api.ui_b04_effect_basis (161): plus RecordOperatingExpense.
-- Without the live synthetic marker every read answers HELD, never an empty list. K-3: the three replaced bodies are checked by hash first.
-- Renumbering: the file name and the '165' in the messages. Tests: tests/app-operating-expense.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._operating_expense_plan(uuid,jsonb)') IS NULL OR to_regprocedure('api._bills_entered_by(uuid,uuid[])') IS NULL THEN
        RAISE EXCEPTION '165 requires the operating expense (162) and the payment on account (163)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES
            ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)','053b84ecfa7e5a218637e9547ea964fc248f6eb317a43af80628318f63c96cc3'),
            ('api._ui_may_finish(text,uuid,text,jsonb)','79de66883a65ed145550d603481fb520977abef1a656424932d8b8b6c27f02d2'),
            ('api.ui_review_subject(text,uuid,uuid,uuid)','c85a03f9f0208d4e8285acfc99d75798f0d280c448283b07ab10dd55045316ef')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '165 base differs from the reviewed body of api.ui_b04_effect_basis (161), api._ui_may_finish (156) or api.ui_review_subject (154)' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- whose vote does not count
CREATE FUNCTION api._ui_involved(p_tenant uuid, p_action text, p_document jsonb) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(DISTINCT x.who) FILTER (WHERE x.who IS NOT NULL), '{}') FROM (
        SELECT v.origin_actor_id FROM ops.artifact_provenance v
         WHERE v.tenant_id = p_tenant AND v.artifact_id IN ((p_document->>'evidence_id')::uuid, (p_document->>'bank_evidence_id')::uuid) AND p_action IN ('RecordOperatingExpense','RecordManualBankTender')
        UNION ALL SELECT (p_document->>'custodian_id')::uuid WHERE p_action = 'RecordOperatingExpense'
        UNION ALL SELECT v.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance v ON v.tenant_id = t.tenant_id AND v.artifact_id = t.evidence_id
         WHERE p_action = 'AllocateOpenItem' AND t.tenant_id = p_tenant AND t.id = (p_document->>'tender_id')::uuid
        UNION ALL SELECT unnest(api._bills_entered_by(p_tenant, CASE p_action WHEN 'AllocateOpenItem' THEN ARRAY[(p_document->>'open_item_id')::uuid]
                 WHEN 'RecordManualBankTender' THEN ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(p_document->'allocations') e) ELSE '{}' END))) x(who)
$$;
REVOKE ALL ON FUNCTION api._ui_involved(uuid,text,jsonb) FROM PUBLIC;
ALTER FUNCTION api._ui_involved(uuid,text,jsonb) OWNER TO c10_definer;
-- a request approved only with such a vote: the command refuses it, so nobody can finish it
CREATE FUNCTION api._ui_vote_void(p_tenant uuid, p_request uuid, p_action text, p_document jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = p_request AND d.decision = 'APPROVE' AND d.reviewer_id = ANY (api._ui_involved(p_tenant, p_action, p_document)))
$$;
REVOKE ALL ON FUNCTION api._ui_vote_void(uuid,uuid,text,jsonb) FROM PUBLIC;
ALTER FUNCTION api._ui_vote_void(uuid,uuid,text,jsonb) OWNER TO c10_definer;

-- ---------------------------------------------------------------- the 156 body: an expense is recorded at the shop of its voucher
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
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;

-- ---------------------------------------------------------------- the 154 body, and whether the reader is involved
CREATE OR REPLACE FUNCTION api.ui_review_subject(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); reads boolean; me uuid; r record; doc jsonb; ids uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF me IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- a catalog probe names no request; it proves membership and reads nothing
    IF p_request IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('request_id', NULL); END IF;
    -- who may vote, and the Owner (K-169): reading gives no vote, that still needs ReviewAction
    reads := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    SELECT q.*, b.valid_until, x.document AS kept INTO r FROM pol.action_request q
      LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
      LEFT JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = q.id
     WHERE q.tenant_id = p_tenant AND q.id = p_request AND q.scope_id = p_scope;
    -- the same answer for no such request and for somebody else's
    IF NOT FOUND OR NOT (r.requested_by = me OR reads) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    doc := coalesce(r.kept, CASE WHEN jsonb_typeof(r.payload->'requested_payload') = 'object' THEN r.payload->'requested_payload' END);
    SELECT coalesce(array_agg((v #>> '{}')::uuid), '{}') INTO ids FROM jsonb_path_query(coalesce(doc, '{}'::jsonb), 'strict $.**') v
     WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
        -- the reader took part in this, so the command will not count their vote. Said before they vote: afterwards only a new request helps
        'involved', me = ANY (api._ui_involved(p_tenant, r.action_key, r.kept)),
        'amount', r.payload->'amount', 'currency', r.payload->'currency',
        -- null: the request was made without one (K-156 (4)), and the page says so
        'document', doc,
        'names', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'label', n.label) || coalesce(n.facts, '{}'::jsonb) ORDER BY n.kind, n.label, n.id), '[]'::jsonb) FROM api._ui_names(p_tenant, ids, reads) n)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- the basis of an approval: the 161 body + RecordOperatingExpense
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','RecordOperatingExpense') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- a drawer in words: nobody can read whose id it is (C10-REVIEW-2 on #460)
-- The newest drawer this person opened at that shop, the one a payment would come from; no amount (K-168 (4)). NULL when there is none.
CREATE FUNCTION api._ui_drawer(p_tenant uuid, p_site uuid, p_custodian uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('site_label', s.name, 'opened_at', c.opened_at, 'state', coalesce((SELECT e.state FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = c.id
                                ORDER BY e.event_no DESC LIMIT 1), 'OPEN'))
      FROM pay.cash_shift c JOIN org.site s ON s.tenant_id = p_tenant AND s.id = c.site_id
     WHERE c.tenant_id = p_tenant AND c.site_id = p_site AND c.custodian_id = p_custodian ORDER BY c.opened_at DESC, c.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION api._ui_drawer(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api._ui_drawer(uuid,uuid,uuid) TO c10_definer;

-- ---------------------------------------------------------------- vouchers, choices, requests and the expenses
CREATE FUNCTION api.ui_operating_expenses(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; everything boolean; ok boolean; ent uuid; cur text;
        lack text[] := '{}'; r text; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT everything AND place.scope_kind<>'BUSINESS' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'RecordOperatingExpense'); everything := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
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
       AND (place.site_id IS NULL OR x.site_id=place.site_id) AND (place.business_id IS NULL OR x.business_id=place.business_id);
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
           AND (place.business_id IS NULL OR x.business_id=place.business_id) AND (edge.id IS NULL OR (x.created_at, x.id)<(edge.created_at, edge.id))
         ORDER BY x.created_at DESC, x.id DESC LIMIT 101),
    shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p)
    SELECT jsonb_build_object(
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_id', x.id, 'site_id', x.site_id, 'site_label', s.name, 'paid_from', x.paid_from, 'expense_account_id', x.expense_account_id,
                     'account_code', a.account_code, 'amount', trim_scale(x.amount)::text, 'currency', x.currency, 'actual_at', x.actual_at, 'recorded_at', x.created_at, 'description', x.description,
                     'party_id', x.party_id, 'party_label', y.name, 'custodian_id', c.custodian_id, 'drawer', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('site_label', s.name, 'opened_at', c.opened_at) END,
                     'account_alias', b.account_alias, 'external_ref', t.external_ref, 'journal_id', x.journal_id,
                     'mine', x.actor_id=me)
                     -- owed: how much of it is still to be paid
                     || CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('due_date', i.due_date, 'open', trim_scale(i.original_amount-coalesce(
                          (SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.open_item_id=i.id), 0))::text)
                        ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN org.site s ON s.tenant_id=p_tenant AND s.id=x.site_id JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.expense_account_id
                   LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.party_id LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=x.tender_id
                   LEFT JOIN pay.cash_shift c ON c.tenant_id=p_tenant AND c.id=t.cash_shift_id LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=t.bank_account_id
                   LEFT JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=x.open_item_id WHERE x.n<=100),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=100 AND EXISTS (SELECT FROM shown z WHERE z.n=101)),
        -- the newest 200. 'expense' is what the voucher says: with voucher_id it is the whole expense
        'vouchers', (SELECT coalesce(jsonb_agg(jsonb_build_object('voucher_id', h.artifact_id, 'mine', h.mine, 'registered_at', h.created_at, 'site_label', h.site_name, 'account_code', h.account_code,
                       'party_label', h.party_name, 'account_alias', h.account_alias, 'drawer', api._ui_drawer(p_tenant, h.site_id, (h.said->>'custodian_id')::uuid),
                       'expense', h.said || jsonb_build_object('voucher_id', h.artifact_id)) ORDER BY h.n), '[]'::jsonb) FROM named h WHERE h.n<=200),
        'more_vouchers', (SELECT count(*)>200 FROM named),
        -- asked for and not recorded yet, while the voucher is still unused
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                       'can_finish', k.can_finish AND NOT z.void, 'vote_not_counted', z.void, 'site_label', h.site_name, 'account_code', a.account_code, 'party_label', y.name, 'account_alias', b.account_alias,
                       'drawer', api._ui_drawer(p_tenant, h.site_id, (k.document->>'custodian_id')::uuid), 'expense', (k.document-'evidence_id') || jsonb_build_object('voucher_id', k.document->'evidence_id')) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordOperatingExpense') k JOIN sheets h ON h.artifact_id=(k.document->>'evidence_id')::uuid
                     CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, 'RecordOperatingExpense', k.document) AS void) z
                     JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=(k.document->>'expense_account_id')::uuid
                     LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(k.document->>'party_id')::uuid
                     LEFT JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(k.document->>'bank_account_id')::uuid WHERE everything),
        -- at a shop: what a voucher may name there
        'choices', CASE WHEN place.scope_kind='SITE' THEN jsonb_build_object('site_id', place.site_id, 'currency', cur, 'missing_roles', to_jsonb(lack),
            'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('expense_account_id', a.id, 'account_code', a.account_code) ORDER BY a.account_code, a.id), '[]'::jsonb) FROM fin.account a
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
ALTER FUNCTION api.ui_operating_expenses(text,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_operating_expenses(text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_operating_expenses(text,uuid,uuid,uuid) TO c10_app_writer;
