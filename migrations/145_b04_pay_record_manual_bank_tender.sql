-- 141 (PROVISIONAL file number; the final number is set by the Integrator at the train; card W3 #179, lane L2, C10-PURCHASE): C-261
-- RecordManualBankTender r1, the public command in front of the payment engine of 137: a bank payment to a supplier. H-21.32 (slice 1), H-21.33 (4).
-- Sources: K-145 (all), K-149 (1), K-154 (2)-(4), (6); BP_Command_Fields C-261; 092 (the stub); 137 (engine), 140 (bank account, bank document);
-- 130 (account roles); 056 (approval of money by another person); 131/133 as the pattern of a public command.
--
-- What it is: money that left one of the legal entity's bank accounts for a supplier is recorded once, with the bank's document, and pays the bills it names:
-- per bill Dr SUPPLIER_PAYABLE / Cr the bank account's own ledger account at the bill's business and site, dated when the bank paid. What no bill takes is the
-- supplier's advance at once (Dr SUPPLIER_ADVANCE), so the ledger account falls by exactly what left the bank. No transfer is started here.
--
-- What 141 opens, and only that:
--   * api.record_manual_bank_tender (092 signature, owner, ACL and search_path unchanged), contract c261.record-manual-bank-tender.synthetic.r1; K-1
--     HELD -> SUPPORTED through iam._promote_grantable_action; K-5 MANDATORY.
--   * private helpers api._manual_bank_tender_request (the wire contract) and api._manual_bank_tender_plan (what is approved; writes nothing).
--
-- Request: the eight C-261 fields and `allocations`: 1..1000 of {open_item_id, amount}, each bill once. C-261 has no member that says what a payment is for,
--   and K-145 / K-154 (2) make the bills part of the payment; the member is an addition, for control to confirm.
-- Result: result_id (the tender), command_receipt_id, audit_seq, replayed. The projection carries tender_id, allocations with their journals, the advance.
--
-- Rules:
--   * WHERE: authority at the scope of the bank account's LEGAL ENTITY. An unknown bank account gives the same answer as a missing grant (42501).
--   * SECOND PERSON: always (056 route, MONETARY), at the tenant's root like C-024 and C-025. The approval covers exactly this payment: bank account, supplier,
--     amount, date, reference, document, bills and what each gets. The person who records holds the grant at the root too (K-157 (1)).
--   * DOCUMENT: one BANK_PAYMENT_ADVICE (140) registered at that legal entity. Its bank account, reference, amount, currency and time must equal the payment's.
--   * ADVANCE: it belongs to the business and shop of the bills paid. When they are of several shops nobody has said whose it is: HELD.
--   * BEFORE THE BILL: a bill is in the books from the moment it is entered (138), or released when it was held (139). When the bank paid earlier, the payment
--     is HELD: until payments on account exist (proposed to control in K-162 (2)) it cannot be recorded against that bill, and the books stay behind the bank.
--   * NOT IN THE APPROVAL, because it follows from the request and the settings at the payment's date: the advance account, its business and shop.
--   * Bills, dates, over-payment, currency, one tender for each bank reference: judged by 137, with its own refusals.
-- Lock order: request key, account roles (shared), 'pay.bank_account', 'pay.ledger_account' in id order, the bills in id order (137).
-- Still HELD: INFLOW (B05), a payment without a bill or before it, another currency, refund of an advance.
-- K-3: replaces api.record_manual_bank_tender (092), checked by hash first.
-- Renumbering: the file name and the '145' in the last section. Tests: tests/b04-pay-bank-command-postgres.mjs (receipt key b04_pbc_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._post_supplier_payment(uuid,uuid,uuid,jsonb,jsonb,jsonb)') IS NULL OR to_regprocedure('api._entity_scope(uuid,uuid)') IS NULL
       OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL OR to_regprocedure('api._approved_request(uuid,uuid,text,uuid,text,text,text)') IS NULL
       OR to_regprocedure('ops.bank_payment_advice_violation(bytea)') IS NULL THEN
        RAISE EXCEPTION '141 requires 130, 131, 137 and 140' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='RecordManualBankTender' AND g.state='HELD' AND g.handler='record_manual_bank_tender' AND g.handler_migration='074')
       OR EXISTS (SELECT FROM sas.action_work_class c WHERE c.action_key='RecordManualBankTender') THEN
        RAISE EXCEPTION '141 expects RecordManualBankTender HELD at 074 without a K-5 row' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.record_manual_bank_tender(text,uuid,jsonb,text)'::regprocedure)
       <> '137ec62362f0fbc992dbb9149db084844b1239c157ae6c3b4512057896e97053' THEN
        RAISE EXCEPTION '141 expects the 092 stub of api.record_manual_bank_tender' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the wire contract: one canonical form, so another order or spelling is the same payment
CREATE FUNCTION api._manual_bank_tender_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE t jsonb; al jsonb;
BEGIN
    t := api._bank_tender_request(p_request - 'allocations');                        -- 23514 bank_tender_request_invalid
    al := api._payment_allocation_list(p_request->'allocations');                    -- 23514 supplier_payment_request_invalid
    RETURN jsonb_build_object('tender', t, 'allocations',
             coalesce((SELECT jsonb_agg(e - 'n' ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- 2. the plan: what another person approves, and what the writer needs and nobody types
-- p_q: the canonical form above. It takes the locks of the bank account and its ledger accounts, then 137's plan takes the bills.
CREATE FUNCTION api._manual_bank_tender_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); t jsonb := p_q->'tender'; al jsonb := p_q->'allocations'; ba record; doc jsonb; k text; rest numeric; n int; biz uuid; si uuid;
        b jsonb; plan jsonb; paid_at timestamptz := (p_q->'tender'->>'actual_at')::timestamptz;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT x.id, x.entity_id, x.ledger_account_id INTO ba FROM pay.bank_account x WHERE x.tenant_id = p_tenant AND x.id = (t->>'bank_account_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_bank_account_unknown' USING ERRCODE='23503'; END IF;
    -- the bank's document, registered at this legal entity, says the same payment
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb INTO doc FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (t->>'evidence_id')::uuid AND p.kind = 'BANK_PAYMENT_ADVICE'
       AND EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = ba.entity_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'supplier_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._bank_tender_request((doc - 'schema' - 'label') || jsonb_build_object('party_id', t->'party_id', 'evidence_id', t->'evidence_id', 'direction', t->'direction'));
    SELECT string_agg(e.key, ',' ORDER BY e.key) INTO k FROM jsonb_each(t) e WHERE doc->e.key IS DISTINCT FROM e.value;
    IF k IS NOT NULL THEN RAISE EXCEPTION 'supplier_payment_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF (t->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'supplier_payment_amount_not_enforceable' USING ERRCODE='23514'; END IF;

    -- a bill of another legal entity and one that does not exist get one and the same answer: the grant of this command says nothing about that entity
    -- (an INFLOW is refused by 137 whatever its bills are)
    IF t->>'direction' = 'OUTFLOW' AND EXISTS (SELECT FROM jsonb_array_elements(al) e LEFT JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid
                WHERE i.id IS NULL OR i.entity_id <> ba.entity_id) THEN
        RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503'; END IF;
    IF t->>'direction' = 'OUTFLOW' AND EXISTS (SELECT FROM jsonb_array_elements(al) e JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e->>'open_item_id')::uuid
                 JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                WHERE i.party_id = (t->>'party_id')::uuid AND l.credit_base > 0 AND j.posted_at > paid_at) THEN
        RAISE EXCEPTION 'HELD: PAYMENT_BEFORE_BILL_HELD: the bank paid before this bill was in the books; re-entry a payment on account for a named shop, used for the bill afterwards (C-202)'
            USING ERRCODE='55000'; END IF;
    b := jsonb_build_object('bank_ledger_account_id', ba.ledger_account_id);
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
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('entity_id', ba.entity_id, 'amount', t->>'amount', 'currency', t->>'currency', 'totals', plan->'totals', 'allocations', plan->'allocations', 'basis', b,
        'effect_digest', api._payload_hash(jsonb_build_object('action', 'RecordManualBankTender', 'contract', 'c261.record-manual-bank-tender.synthetic.r1', 'tenant_id', p_tenant,
                           'entity_id', ba.entity_id, 'tender', t, 'allocations', al)));
END $$;

-- ---------------------------------------------------------------- 3. C-261 RecordManualBankTender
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
    reqid := api._approved_request(p_tenant, root, 'RecordManualBankTender', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest');
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordManualBankTender', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',occ::text,h,w.actor_id,(q->'tender'->>'actual_at')::timestamptz,at,'RECORDED');
    out := api._post_supplier_payment(p_tenant, occ, e.policy_version_id, q->'tender', q->'allocations', plan->'basis');
    PERFORM api._aud_context(p_tenant);
    tid := (out->>'tender_id')::uuid;
    res := (out - 'replayed') || (q->'tender') || jsonb_build_object('entity_id', plan->>'entity_id', 'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id,
             'approval_request_id', reqid, 'policy_version_id', e.policy_version_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordManualBankTender',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c261.record-manual-bank-tender.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordManualBankTender', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. ownership: the helpers are private
REVOKE ALL ON FUNCTION api._manual_bank_tender_request(jsonb), api._manual_bank_tender_plan(uuid,jsonb) FROM PUBLIC;
ALTER FUNCTION api._manual_bank_tender_request(jsonb) OWNER TO c10_definer;
ALTER FUNCTION api._manual_bank_tender_plan(uuid,jsonb) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._manual_bank_tender_request(jsonb), api._manual_bank_tender_plan(uuid,jsonb) TO c10_definer;

-- ---------------------------------------------------------------- 5. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('RecordManualBankTender', 'record_manual_bank_tender', '074', '145');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordManualBankTender','MANDATORY','{record_manual_bank_tender}','145',
     'B04 W3 C-261 RecordManualBankTender r1 (K-145, K-154): synthetic-only supplier payment from a bank account, its bills and advance in one transaction');
