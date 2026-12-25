-- 155 (PROVISIONAL file number; the final number is set by the Integrator at the train; lane L2, C10-PURCHASE): two rules of a supplier payment, C-261 and C-202.
-- Sources: Center K-162 (2) and (3), ruled YES 2026-12-25; K-145, K-154; 144 (engine), 148 (C-261), 149 (C-202), 146 (a held bill), 152 (the choice among approvals).
--
-- (2) A PAYMENT ON ACCOUNT. Until now money that left the bank before its bill was entered could not be recorded. C-261 now also takes a payment that names no bill but one
--   shop: `site_id`, with an empty `allocations`. The whole amount is the supplier's advance at that shop, Dr SUPPLIER_ADVANCE / Cr the bank's ledger account, dated when the
--   bank paid. The bill takes it later through C-202, which is unchanged in what it writes. With bills a site_id is refused: a bill says itself which shop it is of.
--   * The approval covers the shop too. A second person always, as for every payment.
--   * The shop belongs to the bank account's legal entity on the day of the payment and is not closed on that day. The receiver is a supplier of the register,
--     because no bill vouches for them: on the day of the payment, or registered as one since. A supplier who left after the bank paid does not hide the payment.
--   * Neither a bill nor a shop: HELD, as before.
-- (3) WHO MAY APPROVE. A vote of the person who entered one of the bills, or who registered the bank's document, does not count: a fixed rule, not an option (H-21.34). The
--   person who asks could never vote for it (056). It holds for C-202 as well, or a payment on account with a later use would go around it: there the bill's own clerk and the
--   one who registered the document of the payment. A bill that was held: the person who entered it, not the one who released it. An owed expense: the one who recorded it.
--   Refused with 23514 payment_same_person when only such an approval is left; a sound one is found first.
--   And C-202 looks back: when the bill's clerk approved the payment itself, that payment never pays this bill (DETAIL approval of the payment), whoever approves the use and
--   whichever came first, the bill or the payment. The way out is another payment, or another person's bill for this one.
--   NOT here: the private writer of a cash payment (151) compares its approver with the recorder and the custodian only. No command reaches it yet; the one that will must ask this too.
--
-- The plan now also says document_by and bills_entered_by. The plan is private: a page that wants to say who may not approve needs a read of its own. Requests, digests and results without a site_id are word for word as before.
-- Still HELD: money left over on bills of several shops (it can be entered as two payments only when the bank made two), an INFLOW, another currency, a cash payment on account.
-- K-3: replaces seven functions of 144, 148 and 149, each checked by hash first; signature, owner and ACL unchanged. No table, no registry row.
-- Renumbering: the file name. Tests: tests/b04-pay-on-account-postgres.mjs (receipt key b04_poa_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._approved_request_without(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL OR to_regclass('pur.invoice_match_resolution') IS NULL THEN
        RAISE EXCEPTION '155 requires 144, 146, 148, 149 and 152' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES
            ('api._plan_supplier_payment(uuid,jsonb,jsonb)','48220760d1bef347c8f5c8c0fbedc903797792937f878937b21c34af60d38fcb'),
            ('api._post_supplier_payment(uuid,uuid,uuid,jsonb,jsonb,jsonb)','d459360007bdff87f6254abf7c2c4bd747697509c1360346bc51268db5adadda'),
            ('api._payment_effects(uuid,uuid,uuid)','19791bc3165cd115686a0abdc0f5b4069c88e23c631243c42e0ed27f94917920'),
            ('api._manual_bank_tender_request(jsonb)','0be5376b57977ea0d42c84bac8fa8550cdb046f38e1615425e674abc208f9fad'),
            ('api._manual_bank_tender_plan(uuid,jsonb)','12ad29d8c3c7fa51265226303d4b4eba22b5eb101b2850886e9033515a0b308d'),
            ('api.record_manual_bank_tender(text,uuid,jsonb,text)','7456aa3e2a6039bf709d2c3f17403168f4d11820eb9f2f34f5fb3741fa3a9de6'),
            ('api.allocate_open_item(text,uuid,jsonb,text)','5004c179a893a07caf06ea0df6428be30f49723e51a96baac9a9b6e832f3596d')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '155: an installed body of the supplier payment differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. who may not approve
-- the people who entered these bills. A bill is known by the occurrence of its journal; a held one was entered by the person whom its release names (146)
CREATE FUNCTION api._bills_entered_by(p_tenant uuid, p_bills uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(array_agg(DISTINCT coalesce(r.entered_by, o.actor_id)), '{}'::uuid[])
      FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id JOIN fin.journal j ON j.tenant_id = l.tenant_id AND j.id = l.journal_id
      JOIN ops.occurrence o ON o.tenant_id = j.tenant_id AND o.id = j.occurrence_id
      LEFT JOIN pur.invoice_match_resolution r ON r.tenant_id = j.tenant_id AND r.occurrence_id = j.occurrence_id
     WHERE i.tenant_id = p_tenant AND i.id = ANY (p_bills)
$$;
-- the approval of exactly this payment without a vote of p_people (one of the person who records it never counts: 056). Refusals: C1E01 (none), 23514 payment_same_person (only one
-- with such a vote)
CREATE FUNCTION api._payment_approval(p_tenant uuid, p_scope uuid, p_action text, p_actor uuid, p_amount text, p_currency text, p_digest text, p_people uuid[]) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE req uuid;
BEGIN
    req := api._approved_request_without(p_tenant, p_scope, p_action, p_actor, p_amount, p_currency, p_digest, p_people);
    IF req IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    IF (SELECT bool_or(d.reviewer_id = ANY (p_people)) FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = req AND d.decision = 'APPROVE') IS NOT FALSE THEN
        RAISE EXCEPTION 'payment_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    RETURN req;
END $$;
-- who approved this payment; NULL when that is not known. A bank payment keeps its approval in the receipt of C-261, a cash payment its approver in the tender (151)
CREATE FUNCTION api._payment_approved_by(p_tenant uuid, p_tender uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT array_agg(x.who) FROM (
        SELECT t.approver_id FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.id = p_tender AND t.approver_id IS NOT NULL
        UNION SELECT d.reviewer_id FROM pay.tender t JOIN ops.command_receipt c ON c.tenant_id = t.tenant_id AND c.occurrence_id = t.occurrence_id AND c.action_key = 'RecordManualBankTender'
          JOIN pol.review_decision d ON d.tenant_id = c.tenant_id AND d.request_id = (c.result_projection->>'approval_request_id')::uuid AND d.decision = 'APPROVE'
         WHERE t.tenant_id = p_tenant AND t.id = p_tender) x(who)
$$;

-- ---------------------------------------------------------------- 2. the engine: a payment may name no bill; then its writer still insists on the shop (basis)
CREATE OR REPLACE FUNCTION api._plan_supplier_payment(p_tenant uuid, p_tender jsonb, p_allocations jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
        t jsonb; al jsonb; ba record; ent record; outs jsonb; total numeric; tender_amt numeric; fp record;
BEGIN
    t := api._bank_tender_request(p_tender);                                         -- 23514 bank_tender_request_invalid
    al := api._payment_allocation_list(p_allocations);                               -- 23514 supplier_payment_request_invalid
    tender_amt := (t->>'amount')::numeric;

    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PAYMENT_NOT_ADMITTED: supplier payments are planned only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    IF t->>'direction' <> 'OUTFLOW' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_INFLOW_HELD: an INFLOW is a customer collection and belongs to the receivable side (B05); re-entry the receivable producer and its allocation rule'
            USING ERRCODE='55000'; END IF;
    IF (t->>'actual_at')::timestamptz > clock_timestamp() THEN RAISE EXCEPTION 'supplier_payment_in_future' USING ERRCODE='23514'; END IF;

    SELECT b.id, b.entity_id, b.currency, b.state INTO ba FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (t->>'bank_account_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_bank_account_unknown' USING ERRCODE='23503'; END IF;
    IF ba.state <> 'ACTIVE' THEN RAISE EXCEPTION 'supplier_payment_bank_account_state' USING ERRCODE='23514'; END IF;
    IF ba.currency <> t->>'currency' THEN RAISE EXCEPTION 'supplier_payment_currency_mismatch' USING ERRCODE='23514', DETAIL='bank_account'; END IF;
    IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_party_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (t->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.base_currency INTO ent FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ba.entity_id;
    IF ent.base_currency <> t->>'currency' THEN
        RAISE EXCEPTION 'HELD: PAYMENT_FX_HELD: a payment in another currency than the entity''s base currency needs an explicit FX basis (C-202) and its rate source; re-entry the FX rate rule'
            USING ERRCODE='55000'; END IF;

    -- one tender per bank transaction; the writer holds the bank account's lock here
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = ba.id AND x.external_ref = t->>'external_ref') THEN
        RAISE EXCEPTION 'supplier_payment_duplicate_reference' USING ERRCODE='23505'; END IF;
    outs := api._plan_payment_allocations(p_tenant, ba.entity_id, (t->>'party_id')::uuid, t->>'currency', (t->>'actual_at')::timestamptz, al);
    SELECT coalesce(sum((e->>'amount')::numeric), 0) INTO total FROM jsonb_array_elements(outs) e;
    IF total > tender_amt THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;

    SELECT f.id, f.state INTO fp FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ba.entity_id
       AND ((t->>'actual_at')::timestamptz AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object(
        'tender', t, 'entity_id', ba.entity_id, 'allocations', outs,
        'totals', jsonb_build_object('tender', trim_scale(tender_amt)::text, 'allocated', trim_scale(total)::text, 'unallocated', trim_scale(tender_amt - total)::text),
        'per_site', (SELECT coalesce(jsonb_agg(jsonb_build_object('payable_account_id', g.acct, 'business_id', g.biz, 'site_id', g.site, 'amount', trim_scale(g.amount)::text)
                                      ORDER BY g.acct, g.biz, g.site), '[]'::jsonb)
                       FROM (SELECT e->>'payable_account_id' acct, e->>'business_id' biz, e->>'site_id' site, sum((e->>'amount')::numeric) amount
                               FROM jsonb_array_elements(outs) e GROUP BY 1, 2, 3) g),
        'payload_hash', api._payload_hash(jsonb_build_object('tender', t, 'allocations',
                           (SELECT jsonb_agg(jsonb_build_object('open_item_id', e->>'open_item_id', 'amount', e->>'amount') ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e))),
        -- facts a posting writer needs; none of them is a decision of this function
        'posting_facts', jsonb_build_object('entity_base_currency', ent.base_currency, 'fx_required', false,
                                            'period_at_actual_at', CASE WHEN fp.id IS NULL THEN NULL ELSE jsonb_build_object('id', fp.id, 'state', fp.state) END));
END $$;
CREATE OR REPLACE FUNCTION api._post_supplier_payment(p_tenant uuid, p_occurrence uuid, p_policy_version uuid, p_tender jsonb, p_allocations jsonb, p_basis jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true);
        t jsonb; b jsonb := p_basis; k text; digest text; old record; plan jsonb; ent uuid; cur text; paid_at timestamptz; tid uuid := gen_random_uuid(); at timestamptz;
        al jsonb; eff jsonb; rest numeric; led uuid;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_allocations IS NULL OR b IS NULL OR jsonb_typeof(b) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(b) x WHERE x NOT IN ('bank_ledger_account_id','advance_account_id','business_id','site_id'))
       OR num_nonnulls(b->'advance_account_id', b->'business_id', b->'site_id') NOT IN (0, 3) THEN
        RAISE EXCEPTION 'supplier_payment_post_invalid' USING ERRCODE='23514'; END IF;
    FOR k IN SELECT * FROM jsonb_object_keys(b || '{"bank_ledger_account_id":1}'::jsonb) LOOP
        IF api._w3_field_fault(b, k, 'uuid') IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_post_invalid' USING ERRCODE='23514', DETAIL=k; END IF;
    END LOOP;
    t := api._bank_tender_request(p_tender);                                          -- 23514 bank_tender_request_invalid
    al := api._payment_allocation_list(p_allocations);                                -- 23514 supplier_payment_request_invalid
    paid_at := (t->>'actual_at')::timestamptz; cur := t->>'currency';
    -- the canonical allocations decide the digest: another order or spelling is the same payment
    digest := api._payload_hash(jsonb_build_object('tender', t, 'basis', (SELECT jsonb_object_agg(e.key, lower(e.value)) FROM jsonb_each_text(b) e),
                'policy_version_id', p_policy_version,
                'allocations', (SELECT jsonb_agg(e - 'n' ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e)));

    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: PAYMENT_NOT_ADMITTED: supplier payments are posted only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant x WHERE x.id = p_tenant AND x.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the occurrence, the bank account, the ledger accounts in id order, then inside the plan the open items in id
    -- order. What many payments share comes before what few share, so a second payment waits holding no bill.
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.payment_post:'||p_tenant::text||':'||p_occurrence::text, 0));

    -- ---------------------------------------------------------- idempotent replay on the occurrence, before any other read
    SELECT x.id, x.amount, x.basis_digest INTO old FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.occurrence_id = p_occurrence AND x.tender_slot = 'pay.tender';
    IF FOUND THEN
        IF old.basis_digest IS DISTINCT FROM digest THEN RAISE EXCEPTION 'supplier_payment_effect_conflict' USING ERRCODE='23505'; END IF;
        eff := api._payment_effects(p_tenant, p_occurrence, old.id);
        SELECT coalesce(sum((e->>'amount')::numeric), 0) INTO rest FROM jsonb_array_elements(eff->'allocations') e;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN eff || jsonb_build_object('tender_id', old.id, 'state', 'RECORDED',
                                  'totals', jsonb_build_object('tender', trim_scale(old.amount)::text, 'allocated', trim_scale(rest)::text, 'unallocated', trim_scale(old.amount - rest)::text),
                                  'payload_hash', digest, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the payment, decided by the plan under its locks
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||(t->>'bank_account_id'), 0));
    FOR k IN SELECT DISTINCT lower(x.value) FROM jsonb_each_text(b) x WHERE x.key IN ('bank_ledger_account_id','advance_account_id') ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||k, 0));
    END LOOP;
    plan := api._plan_supplier_payment(p_tenant, p_tender, p_allocations);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);                      -- the plan hands the caller's context back
    ent := (plan->>'entity_id')::uuid; rest := (plan->'totals'->>'unallocated')::numeric;
    IF (rest > 0) <> (b ? 'advance_account_id') THEN RAISE EXCEPTION 'supplier_payment_basis_mismatch' USING ERRCODE='23514'; END IF;
    SELECT x.key INTO k FROM jsonb_each_text(b) x
     WHERE x.key IN ('bank_ledger_account_id','advance_account_id')
       AND (NOT EXISTS (SELECT FROM fin.account c WHERE c.tenant_id = p_tenant AND c.id = x.value::uuid AND c.entity_id = ent AND c.state = 'ACTIVE' AND c.account_kind = 'ASSET')
            OR (x.key = 'advance_account_id' AND x.value::uuid = (b->>'bank_ledger_account_id')::uuid))
     ORDER BY (x.key = 'advance_account_id') LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_payment_account_invalid' USING ERRCODE='23514', DETAIL=k; END IF;
    -- one use per ledger account: every tender of a bank account names the same one, so any earlier tender answers for all of them
    SELECT x.bank_ledger_account_id INTO led FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = (t->>'bank_account_id')::uuid LIMIT 1;
    IF led <> (b->>'bank_ledger_account_id')::uuid THEN RAISE EXCEPTION 'supplier_payment_bank_ledger_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_ledger_account_id = (b->>'bank_ledger_account_id')::uuid)
       AND EXISTS (SELECT FROM fin.journal_line x JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.journal_line_id = x.id
                    WHERE x.tenant_id = p_tenant AND x.account_id = (b->>'bank_ledger_account_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_account_invalid' USING ERRCODE='23514', DETAIL='bank_ledger_account_id'; END IF;
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_ledger_account_id = (b->>'advance_account_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_account_invalid' USING ERRCODE='23514', DETAIL='advance_account_id'; END IF;
    IF rest > 0 AND NOT EXISTS (SELECT FROM org.site s JOIN org.business_entity be ON be.tenant_id = p_tenant AND be.business_id = s.business_id AND be.entity_id = ent AND be.association_period @> paid_at
                                 WHERE s.tenant_id = p_tenant AND s.id = (b->>'site_id')::uuid AND s.business_id = (b->>'business_id')::uuid) THEN
        RAISE EXCEPTION 'supplier_payment_scope_mismatch' USING ERRCODE='23514'; END IF;

    -- ---------------------------------------------------------- write: the tender, then per bill its journal, the allocations, then the advance
    at := clock_timestamp();
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,attempt_id,occurrence_id,tender_slot,amount,currency,kind,bank_account_id,party_id,direction,actual_at,external_ref,evidence_id,bank_ledger_account_id,basis_digest)
      VALUES (tid,p_tenant,1,at,at,NULL,p_occurrence,'pay.tender',(t->>'amount')::numeric,cur,'MANUAL_BANK',(t->>'bank_account_id')::uuid,(t->>'party_id')::uuid,t->>'direction',paid_at,
              t->>'external_ref',(t->>'evidence_id')::uuid,(b->>'bank_ledger_account_id')::uuid,digest);
    PERFORM api._post_payment_effects(p_tenant, ent, p_occurrence, p_policy_version, tid, (t->>'party_id')::uuid, cur, paid_at, at, b->>'bank_ledger_account_id', plan->'allocations', rest, b);
    eff := api._payment_effects(p_tenant, p_occurrence, tid);
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN eff || jsonb_build_object('tender_id', tid, 'state', 'RECORDED', 'totals', plan->'totals', 'payload_hash', digest, 'replayed', false);
END $$;
CREATE OR REPLACE FUNCTION api._payment_effects(p_tenant uuid, p_occurrence uuid, p_tender uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object(
        -- each journal by its own key, one lookup per allocation: a payment of many bills is read in linear time
        'allocations', (SELECT coalesce(jsonb_agg(jsonb_build_object('allocation_id', o.id, 'open_item_id', o.open_item_id, 'amount', trim_scale(o.amount)::text, 'journal_id',
                                (SELECT j.id FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = i.entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = o.allocation_slot))
                                ORDER BY o.open_item_id), '[]'::jsonb)
                          FROM fin.open_item_allocation o CROSS JOIN LATERAL (SELECT x.entity_id FROM fin.open_item x WHERE x.tenant_id = p_tenant AND x.id = o.open_item_id OFFSET 0) i
                         WHERE o.tenant_id = p_tenant AND o.occurrence_id = p_occurrence AND o.tender_id = p_tender AND o.original_allocation_id IS NULL),
        'advance', (SELECT jsonb_build_object('open_item_id', i.id, 'journal_id', j.id, 'amount', trim_scale(i.original_amount)::text)
                      FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id
                      JOIN fin.open_item i ON i.tenant_id = x.tenant_id AND i.journal_line_id = x.id
                     WHERE j.tenant_id = p_tenant AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'pay.advance'))
$$;

-- ---------------------------------------------------------------- 3. C-261: the shop in the request, in the plan and in what is approved
CREATE OR REPLACE FUNCTION api._manual_bank_tender_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE t jsonb; al jsonb; shop boolean := p_request ? 'site_id';
BEGIN
    t := api._bank_tender_request(p_request - 'allocations' - 'site_id');            -- 23514 bank_tender_request_invalid
    al := api._payment_allocation_list(p_request->'allocations');                    -- 23514 supplier_payment_request_invalid
    IF shop AND (al <> '[]'::jsonb OR api._w3_field_fault(p_request, 'site_id', 'uuid') IS NOT NULL) THEN      -- a bill says itself which shop it is of
        RAISE EXCEPTION 'supplier_payment_request_invalid' USING ERRCODE='23514', DETAIL='site_id'; END IF;
    RETURN CASE WHEN shop THEN jsonb_build_object('site_id', lower(p_request->>'site_id')) ELSE '{}'::jsonb END || jsonb_build_object('tender', t, 'allocations',
             coalesce((SELECT jsonb_agg(e - 'n' ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION api._manual_bank_tender_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); t jsonb := p_q->'tender'; al jsonb := p_q->'allocations'; ba record; doc jsonb; k text; rest numeric; n int; biz uuid; si uuid := (p_q->>'site_id')::uuid; doc_by uuid; clerks uuid[];
        b jsonb; plan jsonb; paid_at timestamptz := (p_q->'tender'->>'actual_at')::timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT x.id, x.entity_id, x.ledger_account_id INTO ba FROM pay.bank_account x WHERE x.tenant_id = p_tenant AND x.id = (t->>'bank_account_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_bank_account_unknown' USING ERRCODE='23503'; END IF;
    -- the bank's document, registered at this legal entity, says the same payment
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, doc_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (t->>'evidence_id')::uuid AND p.kind = 'BANK_PAYMENT_ADVICE'
       AND EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = ba.entity_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._bank_tender_request((doc - 'schema' - 'label') || jsonb_build_object('party_id', t->'party_id', 'evidence_id', t->'evidence_id', 'direction', t->'direction'));
    SELECT string_agg(e.key, ',' ORDER BY e.key) INTO k FROM jsonb_each(t) e WHERE doc->e.key IS DISTINCT FROM e.value;
    IF k IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF (t->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'supplier_payment_amount_not_enforceable' USING ERRCODE='23514'; END IF;

    -- a bill of another legal entity and one that does not exist get one and the same answer: the grant of this command says nothing about that entity
    -- (an INFLOW is refused by 144 whatever its bills are)
    IF t->>'direction' = 'OUTFLOW' AND EXISTS (SELECT FROM jsonb_array_elements(al) e LEFT JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid
                WHERE i.id IS NULL OR i.entity_id <> ba.entity_id) THEN
        RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503'; END IF;
    IF t->>'direction' = 'OUTFLOW' AND EXISTS (SELECT FROM jsonb_array_elements(al) e JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid
                 JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                WHERE i.party_id = (t->>'party_id')::uuid AND l.credit_base > 0 AND j.posted_at > paid_at) THEN
        RAISE EXCEPTION 'HELD: PAYMENT_BEFORE_BILL_HELD: the bank paid before this bill was in the books; re-entry a payment on account for a named shop, used for the bill afterwards (C-202)'
            USING ERRCODE='55000'; END IF;
    b := jsonb_build_object('bank_ledger_account_id', ba.ledger_account_id);
    IF al = '[]'::jsonb AND t->>'direction' = 'OUTFLOW' THEN                         -- on account: the whole payment is the supplier's advance at the shop it names
        IF si IS NULL THEN
            RAISE EXCEPTION 'HELD: PAYMENT_WITHOUT_BILL_HELD: a payment that names neither a bill nor a shop belongs nowhere; re-entry the bills it pays, or the shop it is on account for (site_id)'
                USING ERRCODE='55000'; END IF;
        -- a shop of another legal entity and one that does not exist get one and the same answer
        SELECT s.business_id INTO biz FROM org.site s JOIN org.business_entity be ON be.tenant_id = s.tenant_id AND be.business_id = s.business_id AND be.entity_id = ba.entity_id AND be.association_period @> paid_at
         WHERE s.tenant_id = p_tenant AND s.id = si AND s.effective_from <= paid_at;
        IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_site_unknown' USING ERRCODE='23503'; END IF;
        IF org.site_state(p_tenant, si, paid_at) = 'CLOSED' THEN RAISE EXCEPTION 'supplier_payment_site_closed' USING ERRCODE='23514'; END IF;
        -- no bill vouches for the receiver, so the register does (as for an order, 134): a supplier on the day of the payment, or registered as one since
        IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid) THEN RAISE EXCEPTION 'supplier_payment_party_unknown' USING ERRCODE='23503'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.party p JOIN mdm.party_role r ON r.tenant_id = p.tenant_id AND r.party_id = p.id
                        WHERE p.tenant_id = p_tenant AND p.id = (t->>'party_id')::uuid AND p.state = 'ACTIVE' AND r.role_key = 'supplier'
                          AND r.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, ba.entity_id))
                          AND r.valid_from <= clock_timestamp() AND (r.valid_to IS NULL OR paid_at < r.valid_to)) THEN
            RAISE EXCEPTION 'supplier_payment_party_not_a_supplier' USING ERRCODE='23514'; END IF;
        b := b || jsonb_build_object('advance_account_id', api._account_role_at(p_tenant, ba.entity_id, biz, 'SUPPLIER_ADVANCE', paid_at), 'business_id', biz, 'site_id', si);
    END IF;
    SELECT (t->>'amount')::numeric - coalesce(sum((e->>'amount')::numeric), 0) INTO rest FROM jsonb_array_elements(al) e;
    IF rest > 0 AND al <> '[]'::jsonb AND t->>'direction' = 'OUTFLOW' THEN
        SELECT count(DISTINCT l.site_id), min(l.business_id::text)::uuid, min(l.site_id::text)::uuid INTO n, biz, si FROM jsonb_array_elements(al) e
          JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id;
        IF n > 1 THEN
            RAISE EXCEPTION 'HELD: PAYMENT_ADVANCE_SITE_HELD: more was paid than the bills take, and the bills are of several shops; re-entry a payment that names bills of one shop, or whose bills take it whole'
                USING ERRCODE='55000'; END IF;
        IF n = 1 THEN b := b || jsonb_build_object('advance_account_id', api._account_role_at(p_tenant, ba.entity_id, biz, 'SUPPLIER_ADVANCE', paid_at), 'business_id', biz, 'site_id', si); END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||ba.id::text, 0));
    FOR k IN SELECT x.value FROM jsonb_each_text(b) x WHERE x.key IN ('bank_ledger_account_id','advance_account_id') ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||k, 0));
    END LOOP;
    plan := api._plan_supplier_payment(p_tenant, t, al);
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);                      -- the plan hands the caller's context back
    clerks := api._bills_entered_by(p_tenant, ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(al) e));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('entity_id', ba.entity_id, 'amount', t->>'amount', 'currency', t->>'currency', 'totals', plan->'totals', 'allocations', plan->'allocations', 'basis', b, 'document_by', doc_by, 'bills_entered_by', to_jsonb(clerks),
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'RecordManualBankTender', 'contract', 'c261.record-manual-bank-tender.synthetic.r1', 'tenant_id', p_tenant,
                           'entity_id', ba.entity_id, 'tender', t, 'allocations', al) || CASE WHEN si IS NULL OR al <> '[]'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('site_id', si) END));
END $$;
CREATE OR REPLACE FUNCTION api.record_manual_bank_tender(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; out jsonb;
        at timestamptz; s bigint; res jsonb; tid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_manual_bank_tender_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._manual_bank_tender_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordManualBankTender acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordManualBankTender', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity of the bank account; an unknown account is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT api._entity_scope(p_tenant, b.entity_id) INTO sc FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (q->'tender'->>'bank_account_id')::uuid;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordManualBankTender');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordManualBankTender');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.tender.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordManualBankTender', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'tender_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pay.tender'
               AND a.subject_id = (prior.result_projection->>'tender_id')::uuid AND a.action_key = 'RecordManualBankTender'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._manual_bank_tender_plan(p_tenant, q);                               -- under its locks; what is wrong with the payment is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    reqid := api._payment_approval(p_tenant, root, 'RecordManualBankTender', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               (plan->>'document_by')::uuid || ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(plan->'bills_entered_by') x));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordManualBankTender', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',occ::text,h,w.actor_id,(q->'tender'->>'actual_at')::timestamptz,at,'RECORDED');
    out := api._post_supplier_payment(p_tenant, occ, e.policy_version_id, q->'tender', q->'allocations', plan->'basis');
    PERFORM api._aud_context(p_tenant);
    tid := (out->>'tender_id')::uuid;
    res := (out - 'replayed') || (q->'tender') || jsonb_build_object('entity_id', plan->>'entity_id', 'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id,
             'approval_request_id', reqid, 'policy_version_id', e.policy_version_id) || (q - 'tender' - 'allocations');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordManualBankTender',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c261.record-manual-bank-tender.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordManualBankTender', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. C-202: the same rule for its approval
CREATE OR REPLACE FUNCTION api.allocate_open_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; uses jsonb;
        at timestamptz; s bigint; res jsonb; aid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'allocate_open_item_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._open_item_allocation_request(p_request);                               -- 23514 open_item_allocation_request_invalid
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: AllocateOpenItem acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'AllocateOpenItem', 'tenant_id', p_tenant, 'request', q));
    -- authority at the legal entity of the bill; an unknown bill is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (q->>'open_item_id')::uuid;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'AllocateOpenItem');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AllocateOpenItem');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item_allocation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'AllocateOpenItem', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'allocation_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'fin.open_item_allocation'
               AND a.subject_id = (prior.result_projection->>'allocation_id')::uuid AND a.action_key = 'AllocateOpenItem'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._advance_use_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- the money went out by another approval: a vote of this bill's clerk there cannot be made good by one here
    IF api._payment_approved_by(p_tenant, (q->>'tender_id')::uuid) && api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid]) IS NOT FALSE THEN
        RAISE EXCEPTION 'payment_same_person' USING ERRCODE='23514', DETAIL='approval of the payment'; END IF;
    reqid := api._payment_approval(p_tenant, root, 'AllocateOpenItem', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               (SELECT p.origin_actor_id FROM pay.tender t JOIN ops.artifact_provenance p ON p.tenant_id = t.tenant_id AND p.artifact_id = t.evidence_id
                 WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid) || api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid]));
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'AllocateOpenItem', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.open_item_allocation',occ::text,h,w.actor_id,at,at,'RECORDED');
    uses := api._post_advance_use(p_tenant, occ, e.policy_version_id, at, q, plan);
    PERFORM api._aud_context(p_tenant);
    aid := (uses->0->>'allocation_id')::uuid;
    res := q || jsonb_build_object('allocation_id', aid, 'allocations', uses, 'bill_outstanding_after', plan->>'bill_outstanding_after', 'posted_at', api._instant(at), 'equal_use_no', plan->'equal_use_no',
             'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'policy_version_id', e.policy_version_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AllocateOpenItem',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c202.allocate-open-item.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'AllocateOpenItem', 'fin.open_item_allocation', aid, h);
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. ownership: the three helpers are private
REVOKE ALL ON FUNCTION api._bills_entered_by(uuid,uuid[]), api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION api._payment_approved_by(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api._payment_approved_by(uuid,uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._payment_approved_by(uuid,uuid) TO c10_definer;
ALTER FUNCTION api._bills_entered_by(uuid,uuid[]) OWNER TO c10_definer;
ALTER FUNCTION api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[]) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._bills_entered_by(uuid,uuid[]), api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[]) TO c10_definer;
