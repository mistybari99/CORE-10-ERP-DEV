-- 203 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2, C10-PURCHASE): what a drawer of a shop paid that has closed since comes back into a
-- drawer of another shop of the same business.
-- Sources: Center K-193 (4), ruled 2026-12-26 by control; K-185 (7); 172 (C-324 ReverseOperatingExpense), 200 (an expense of a closed shop), 202 (its bodies).
--
-- C-324 for an expense that a drawer paid, when the shop has closed: the request may name another shop (drawer_site_id) beside the cashier (custodian_id). The money goes into the drawer that
--   this cashier has running there. The shop works and is of the same business (otherwise 23514 expense_reversal_drawer_shop, one word for every reason), and its drawer stands on the same
--   cash account as the one that paid (expense_reversal_cash_account, as before).
--   Not named: refused as before (23503 expense_reversal_no_shift). Named while the shop is open, for an expense that no drawer paid, or naming the closed shop itself:
--   23514 expense_reversal_request_invalid, DETAIL drawer_site_id.
-- THE COST is taken off the closed shop: the journal is the linked opposite of the expense's own, as always. THE RECEIPT names both shops (site_id, drawer_site_id), the approval was given
--   for both, and the money stands in the count of the drawer that got it.
-- THE CASH LINE of that journal therefore names the closed shop, not the shop whose drawer got the money: the account, the legal entity and the business are right. The ledger's cash
--   by shop is not: the ledger report (120) of the closed shop keeps that amount on the cash account, and the shop that got it does not show it there. The drawers have it right. Only a second
--   journal between the two shops would move it, and no ruling gives one (put to control).
-- Whose right counts, the second person, whose vote does not count, the open period, the stored answer: unchanged.
-- Not here: that journal; a drawer of another business or on another cash account; a part; the money of a closed shop that somebody still holds outside any drawer.
-- K-3: replaces api._expense_reversal_request, api._expense_reversal_plan and fin.check_expense_reversal (202), each checked by hash first; signature, owner and ACL unchanged, the changed
--   lines are marked 203. No table, no key, no right.
-- Renumbering: the file name and the marks. Tests: tests/b04-pay-closed-shop-cash-postgres.mjs (receipt key b04_pcd_postgres).

DO $check$ BEGIN
    IF EXISTS (SELECT FROM (VALUES
            ('api._expense_reversal_request(jsonb)','c21ec7a78530b12739873b8ab92919e745d501cf4d0d377665a4162d1c192887'),
            ('api._expense_reversal_plan(uuid,jsonb)','679882d3d250db2c2d1358cc3360431b48842462e384f0dad32108fdf9b8673e'),
            ('fin.check_expense_reversal()','4d3c5de62b9b9c0c2b165b95f64583fbd6b6e65ab9740388cbccea417f7085e0')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '212 requires 202: an installed body differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the request (pure: it reads no table)
CREATE OR REPLACE FUNCTION api._expense_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        IF q->'custodian_id' = 'null'::jsonb THEN q := q - 'custodian_id'; END IF;
        IF q->'bank_evidence_id' = 'null'::jsonb THEN q := q - 'bank_evidence_id'; END IF;   -- 202
        IF q->'drawer_site_id' = 'null'::jsonb THEN q := q - 'drawer_site_id'; END IF;   -- 203
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k <> ALL (ARRAY['expense_voucher_id','reason','custodian_id','bank_evidence_id','drawer_site_id']) ORDER BY k COLLATE "C" LIMIT 1;
        IF bad IS NOT NULL THEN bad := bad || ': not of this request';
        ELSE bad := coalesce(api._w4_field_fault(q, 'expense_voucher_id', 'uuid'), api._w4_field_fault(q, 'reason', 'text'), CASE WHEN q ? 'custodian_id' THEN api._w4_field_fault(q, 'custodian_id', 'uuid') END, CASE WHEN q ? 'bank_evidence_id' THEN api._w4_field_fault(q, 'bank_evidence_id', 'uuid') END,
                            CASE WHEN q ? 'drawer_site_id' THEN api._w4_field_fault(q, 'drawer_site_id', 'uuid') END); END IF;
        -- as the description of the expense (167): something to read, and no sign that turns the order of the letters round
        IF bad IS NULL AND ((q->>'reason') <> btrim(q->>'reason') OR char_length(q->>'reason') > 200 OR (q->>'reason') COLLATE "C" ~ '[[:cntrl:]]'
            OR (q->>'reason') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'reason') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'reason'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('expense_voucher_id', lower(q->>'expense_voucher_id'), 'reason', q->>'reason')
        || CASE WHEN q ? 'custodian_id' THEN jsonb_build_object('custodian_id', lower(q->>'custodian_id')) ELSE '{}'::jsonb END
        || CASE WHEN q ? 'bank_evidence_id' THEN jsonb_build_object('bank_evidence_id', lower(q->>'bank_evidence_id')) ELSE '{}'::jsonb END   -- 202
        || CASE WHEN q ? 'drawer_site_id' THEN jsonb_build_object('drawer_site_id', lower(q->>'drawer_site_id')) ELSE '{}'::jsonb END;   -- 203
END $$;

-- ---------------------------------------------------------------- 2. what is written, checked below the command
CREATE OR REPLACE FUNCTION fin.check_expense_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v record;
BEGIN
    SELECT * INTO v FROM fin.expense_voucher x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.expense_voucher_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    IF v.amount <> NEW.amount OR v.currency <> NEW.currency OR NEW.actual_at < v.actual_at OR (v.paid_from IN ('CASH','BANK')) <> (NEW.tender_id IS NOT NULL)   -- 202
       OR NEW.approver_id = v.actor_id THEN RAISE EXCEPTION 'expense_reversal_voucher_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_id AND j.occurrence_id = NEW.occurrence_id AND j.original_journal_id = v.journal_id
                      AND j.posted_at = NEW.actual_at AND j.effect_slot = 'fin.expense_reversal') THEN RAISE EXCEPTION 'expense_reversal_journal_mismatch' USING ERRCODE='23514'; END IF;
    -- 202: what a bank account paid comes back into that account
    IF v.paid_from = 'BANK' AND NOT EXISTS (SELECT FROM pay.tender t JOIN pay.tender p ON p.tenant_id = t.tenant_id AND p.id = v.tender_id AND p.bank_account_id = t.bank_account_id
                     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.occurrence_id = NEW.occurrence_id AND t.expense_reversal_id = NEW.id AND t.direction = 'INFLOW' AND t.amount = NEW.amount
                       AND t.currency = NEW.currency AND t.actual_at = NEW.actual_at AND t.bank_ledger_account_id = v.credit_account_id
                       AND EXISTS (SELECT FROM ops.artifact_provenance d WHERE d.tenant_id = t.tenant_id AND d.artifact_id = t.evidence_id AND d.kind = 'BANK_RETURN_ADVICE')) THEN
        RAISE EXCEPTION 'expense_reversal_tender_mismatch' USING ERRCODE='23514'; END IF;
    -- 202: dated by the bank, it may not stand before a move of the expense to another account: the two accounts would be wrong in between
    IF v.paid_from = 'BANK' AND EXISTS (SELECT FROM fin.expense_reclassification c WHERE c.tenant_id = NEW.tenant_id AND c.expense_voucher_id = v.id AND c.actual_at > NEW.actual_at) THEN
        RAISE EXCEPTION 'expense_reversal_before_move' USING ERRCODE='23514'; END IF;
    IF v.paid_from = 'CASH' AND NOT EXISTS (SELECT FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id
                     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.occurrence_id = NEW.occurrence_id AND t.expense_reversal_id = NEW.id AND t.direction = 'INFLOW' AND t.amount = NEW.amount
                       AND t.currency = NEW.currency AND t.actual_at = NEW.actual_at AND s.cash_ledger_account_id = v.credit_account_id
                       -- 203: a drawer of the shop itself; of a shop that has closed, a drawer of another shop of the same business that works
                       AND (s.site_id = v.site_id OR (org.site_state(v.tenant_id, v.site_id, clock_timestamp()) = 'CLOSED'
                            AND EXISTS (SELECT FROM org.site o JOIN org.business b ON b.tenant_id = o.tenant_id AND b.id = o.business_id AND b.state = 'ACTIVE'
                                         WHERE o.tenant_id = v.tenant_id AND o.id = s.site_id AND o.business_id = v.business_id AND org.site_state(o.tenant_id, o.id, clock_timestamp()) = 'ACTIVE')))) THEN
        RAISE EXCEPTION 'expense_reversal_tender_mismatch' USING ERRCODE='23514'; END IF;
    IF v.open_item_id IS NOT NULL THEN                                               -- under the bill's own lock (087): no payment comes in between
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||NEW.tenant_id::text||':'||v.open_item_id::text, 0));
        IF (SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.open_item_id = v.open_item_id) <> 0 THEN
            RAISE EXCEPTION 'expense_reversal_is_paid' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 3. the plan
CREATE OR REPLACE FUNCTION api._expense_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; v record; ent uuid; sid uuid; paid uuid; bank_by uuid; doc jsonb; ba uuid; k text; back_at timestamptz := clock_timestamp(); pos jsonb; bill jsonb; was record; plan jsonb; /* 203 */ shop uuid;
BEGIN
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal:'||p_tenant::text||':'||(q->>'expense_voucher_id'), 0));
    SELECT x.*, (SELECT p.origin_actor_id FROM ops.artifact_provenance p WHERE p.tenant_id = x.tenant_id AND p.artifact_id = x.evidence_id AND p.kind = 'EXPENSE_VOUCHER') AS registrar INTO v
      FROM fin.expense_voucher x WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_unknown' USING ERRCODE='23503'; END IF;
    IF (v.paid_from = 'CASH') <> (q ? 'custodian_id') THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL='custodian_id'; END IF;
    IF (v.paid_from = 'BANK') <> (q ? 'bank_evidence_id') THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL='bank_evidence_id'; END IF;   -- 202
    -- 203: another shop is named only for the cash of a shop that has closed; while it is open its money goes back into a drawer of its own
    IF q ? 'drawer_site_id' AND (v.paid_from <> 'CASH' OR org.site_state(p_tenant, v.site_id, clock_timestamp()) <> 'CLOSED' OR (q->>'drawer_site_id')::uuid = v.site_id) THEN
        RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL='drawer_site_id'; END IF;
    IF EXISTS (SELECT FROM fin.expense_reversal r WHERE r.tenant_id = p_tenant AND r.expense_voucher_id = v.id) THEN RAISE EXCEPTION 'expense_reversal_already' USING ERRCODE='23505'; END IF;
    IF v.paid_from = 'BANK' AND fin.expense_account_now(p_tenant, v.id) <> v.expense_account_id THEN   -- 202: a move back would come after the bank's date
        RAISE EXCEPTION 'HELD: EXPENSE_BANK_REVERSAL_MOVED: this expense stands on another expense account than the one the bank paid it from; not built' USING ERRCODE='55000'; END IF;
    IF fin.expense_account_now(p_tenant, v.id) <> v.expense_account_id THEN RAISE EXCEPTION 'expense_reversal_moved' USING ERRCODE='23514'; END IF;   -- 201: put it back on its first account first
    SELECT j.entity_id INTO ent FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.id = v.journal_id;
    -- 202: what a bank account paid: the bank's own document of money that came back, registered at that legal entity, and nothing of it is typed again
    IF v.paid_from = 'BANK' THEN
        SELECT t.bank_account_id INTO ba FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.id = v.tender_id;
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||ba::text, 0));
        SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, bank_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
          JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = ent
         WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'bank_evidence_id')::uuid AND p.kind = 'BANK_RETURN_ADVICE';
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_bank_evidence_unknown' USING ERRCODE='23503'; END IF;
        back_at := (doc->>'actual_at')::timestamptz;
        k := concat_ws(',', CASE WHEN back_at < v.actual_at OR back_at > clock_timestamp() THEN 'actual_at' END, CASE WHEN (doc->>'amount')::numeric <> v.amount THEN 'amount' END,
                            CASE WHEN (doc->>'bank_account_id')::uuid <> ba THEN 'bank_account_id' END, CASE WHEN doc->>'currency' <> v.currency THEN 'currency' END);
        IF k <> '' THEN RAISE EXCEPTION 'expense_reversal_bank_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
        -- the money came back before the expense was moved to another account: an opposite of that date would leave both accounts wrong until the move back
        IF EXISTS (SELECT FROM fin.expense_reclassification c WHERE c.tenant_id = p_tenant AND c.expense_voucher_id = v.id AND c.actual_at > back_at) THEN
            RAISE EXCEPTION 'HELD: EXPENSE_BANK_REVERSAL_BEFORE_MOVE: the bank says that the money came back before this expense was last moved between expense accounts; not built' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = ba AND x.external_ref = doc->>'external_ref') THEN
            RAISE EXCEPTION 'expense_reversal_bank_reference_used' USING ERRCODE='23505'; END IF;
    END IF;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND f.state <> 'CLOSED' AND (back_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'expense_reversal_period_closed' USING ERRCODE='23514'; END IF;
    IF (SELECT count(*) FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id IN (v.expense_account_id, v.credit_account_id) AND a.state = 'ACTIVE') <> 2 THEN
        RAISE EXCEPTION 'expense_reversal_account_invalid' USING ERRCODE='23514'; END IF;
    IF v.paid_from = 'CASH' THEN
        SELECT s.id, s.custodian_id INTO was FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = v.tender_id;
        paid := was.custodian_id;
        -- both cashiers, in one order: the drawer that paid may close, or this one may, while it is read
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||c.id, 0)) FROM (SELECT DISTINCT x AS id FROM unnest(ARRAY[paid::text, q->>'custodian_id']) x ORDER BY x) c;
        IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'expense_reversal_custodian_unknown' USING ERRCODE='23503'; END IF;
        shop := v.site_id;
        IF q ? 'drawer_site_id' THEN                                                 -- 203: a shop that works, of the same business
            SELECT o.id INTO shop FROM org.site o JOIN org.business b ON b.tenant_id = o.tenant_id AND b.id = o.business_id AND b.state = 'ACTIVE'
             WHERE o.tenant_id = p_tenant AND o.id = (q->>'drawer_site_id')::uuid AND o.business_id = v.business_id AND org.site_state(p_tenant, o.id, clock_timestamp()) = 'ACTIVE';
            IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_drawer_shop' USING ERRCODE='23514'; END IF;
        END IF;
        SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = shop AND s.custodian_id = (q->>'custodian_id')::uuid
           AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_no_shift' USING ERRCODE='23503'; END IF;
        pos := api._cash_shift_position(p_tenant, sid);
        IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'expense_reversal_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF sid <> was.id AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = was.id AND e.kind = 'CLOSE') THEN
            RAISE EXCEPTION 'expense_reversal_other_drawer' USING ERRCODE='23514'; END IF;
        IF (pos->>'cash_ledger_account_id')::uuid <> v.credit_account_id THEN RAISE EXCEPTION 'expense_reversal_cash_account' USING ERRCODE='23514'; END IF;
    ELSIF v.paid_from = 'PAYABLE' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||p_tenant::text||':'||v.open_item_id::text, 0));
        bill := api._open_item_position(p_tenant, v.open_item_id);
        IF bill->>'allocated' <> bill->>'reversed' THEN
            RAISE EXCEPTION 'expense_reversal_is_paid' USING ERRCODE='23514', DETAIL=trim_scale((bill->>'allocated')::numeric - (bill->>'reversed')::numeric)::text; END IF;
    END IF;
    plan := jsonb_build_object('entity_id', ent, 'business_id', v.business_id, 'site_id', v.site_id, 'paid_from', v.paid_from, 'original_journal_id', v.journal_id, 'cash_shift_id', sid)
         || CASE WHEN v.paid_from = 'BANK' THEN jsonb_build_object('bank_account_id', ba, 'bank_ledger_account_id', v.credit_account_id, 'external_ref', doc->'external_ref', 'came_back_at', doc->'actual_at') ELSE '{}'::jsonb END;   -- 202
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || CASE WHEN v.paid_from = 'BANK' THEN jsonb_build_object('bank_document_by', bank_by) ELSE '{}'::jsonb END   -- 202
        || jsonb_build_object('recorded_by', v.actor_id, 'voucher_by', v.registrar, 'paid_by', paid, 'amount', trim_scale(v.amount)::text, 'currency', v.currency,
             'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReverseOperatingExpense', 'contract', 'k167.reverse-operating-expense.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan,
                                                                   'amount', trim_scale(v.amount)::text, 'currency', v.currency)));
END $$;
