-- 211 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2, C10-PURCHASE): an expense that a bank account paid is taken back when the bank says that
-- the money came back.
-- Sources: Center K-185 (6), ruled 2026-12-25 ("both ways as a later card of C10-PURCHASE"); this is the first of the two ways, 210 is the other. K-145 (6), K-146 (1) (a bank's document is
-- the evidence of bank money), 147 (the document of a payment), 167 (the expense), 172 (C-324), 187 (how a kind of paper is added).
--
-- 1. THE PAPER. The pair BANK_RETURN_ADVICE / BANK_RETURN_INTENT on C/301 and C/299, at the LEGAL ENTITY of the bank account, synthetic only, authority key RegisterBankPaymentEvidence: whoever
--    may register the bank's documents of payments registers this one too. The document, k185.bank-return-advice.synthetic.r1, is one UTF-8 JSON object with exactly {schema, label,
--    bank_account_id, external_ref, amount, currency, actual_at}: money that came INTO that account. It is a kind of its own, so that no payment can be proven by it and no return by a
--    document of a payment.
-- 2. C-324 for an expense that a bank account paid. The request names the document (bank_evidence_id) and nothing else of the bank; everything comes from the document:
--    the same bank account that paid, the whole amount, the same currency, not before the expense and not in the future. The document's reference is new at that account.
--    The reversal mirrors the expense's journal, dated when the bank says that the money came in; the money is a tender INFLOW of that account.
--    A vote of the person who registered the document does not count either. For the other sources the money, the journal, the approval and the stored
--    answer stay as they were; only a bank_evidence_id sent for one of them is now refused after the right is checked, and an empty one (null) is read as none, like custodian_id.
-- 3. DATED BY THE BANK, so never before a move of the expense to another expense account (210): HELD, because an opposite of the earlier date would leave both accounts wrong until the move back.
--    An expense that stands on another account now is HELD for the same reason: every move back comes after the bank's date.
-- Not here: that case; a part that comes back; money that comes back into another account or in cash; a bank that puts the reference of the payment on the money that comes back (refused as
--    used); what a bank account paid to a supplier (149, C-261).
-- Lock order: as 172, then the bank account (the lock of 144 and 167).
-- K-3: replaces api.open_evidence_intent and api.register_evidence_artifact (187), api._expense_reversal_request and fin.check_expense_reversal (172), api._expense_reversal_plan (210) and
--   api.reverse_operating_expense (209), each checked by hash first; signature, owner and ACL unchanged, the changed lines are marked 211.
-- Renumbering: the file name and the marks. Tests: tests/b04-pay-bank-return-postgres.mjs (receipt key b04_pbr_postgres).

DO $check$ BEGIN
    IF EXISTS (SELECT FROM (VALUES
            ('api.open_evidence_intent(text,uuid,jsonb,text)','b117886bbeca738b729deaaccb63ed04fb9e76234866b272e14b11d0553f062a'),
            ('api.register_evidence_artifact(text,uuid,jsonb,text)','8969bd780c603d7ea3b0271438ffbdf26892afadbde150a35d230b90f431d81b'),
            ('api._expense_reversal_request(jsonb)','a12cfc17d4f4dd70b78c374a2f0f4de98e104bfea709f652623a100aa7556d01'),
            ('fin.check_expense_reversal()','0580dd480d25bd438ec4645d72d6651e2f776b06b372a8a657a54fa79e45c4ed'),
            ('api._expense_reversal_plan(uuid,jsonb)','39874ed36131a22de0f202a8d5c608197bb7bcaaa6cf006fb4fe44359411e61c'),
            ('api.reverse_operating_expense(text,uuid,jsonb,text)','5c14a96000e34de51b380c246fda3c644ca8445652e1c5e0f6199f7e32f1c778')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '211 requires 187, 209 and 210: an installed body differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(string_agg(pg_get_constraintdef(c.oid), '|' ORDER BY c.conname),'UTF8')),'hex') FROM pg_constraint c
         WHERE c.conrelid = 'pay.tender'::regclass AND c.conname = 'tender_facts_of_one_source') IS DISTINCT FROM '5c4927b11051f4364cb87266030d818338adbf56dfedbfad55ab1df9122b4a92' THEN
        RAISE EXCEPTION '211: the tender rule differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the paper
CREATE FUNCTION ops.bank_return_advice_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','k185.bank-return-advice.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY bank document of money that came back into an account (Center K-185 (6))',
        'kind','BANK_RETURN_ADVICE','subject_kind','BANK_RETURN_INTENT','intent_kind','BANK_RETURN','target_key','bank_return',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterBankPaymentEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, bank_account_id, external_ref, amount, currency, actual_at}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- NULL when the bytes are a valid r1 document, else the first violated rule: the rules of a payment's document (147), with a schema of its own
CREATE FUNCTION ops.bank_return_advice_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; k uuid := '00000000-0000-4000-8000-000000000000'; v text;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['actual_at','amount','bank_account_id','currency','external_ref','label','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('k185.bank-return-advice.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    BEGIN PERFORM api._bank_tender_request((d - 'schema' - 'label') || jsonb_build_object('party_id', k, 'evidence_id', k, 'direction', 'OUTFLOW'));   -- only its reading of the five facts
    EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; RETURN v; END;
    RETURN NULL;
END $$;

-- the pair, added to every pair that stands, as 187 did it
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_bank_return_target CHECK (intent_kind <> 'BANK_RETURN' OR target_key = 'bank_return');
ALTER TABLE ops.artifact_typed_subject ADD COLUMN bank_return_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_bank_return FOREIGN KEY (tenant_id, bank_return_intent_id) REFERENCES ops.evidence_intent(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_bank_return ON ops.artifact_typed_subject (tenant_id, bank_return_intent_id) WHERE bank_return_intent_id IS NOT NULL;
DO $pair$ DECLARE intents text; pair text; wanted text; kinds text; subjects text; BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT intents FROM pg_constraint WHERE conrelid = 'ops.evidence_intent'::regclass AND conname = 'evidence_intent_intent_kind_check';
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT pair FROM pg_constraint WHERE conrelid = 'ops.artifact_provenance'::regclass AND conname = 'artifact_provenance_pair';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT wanted FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_provenance'::regclass AND a.attname = 'intent_kind';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT kinds FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_typed_subject'::regclass AND a.attname = 'subject_kind';
    -- every typed subject column there is, bank_return_intent_id the last of them
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) INTO STRICT subjects FROM pg_attribute a
     WHERE a.attrelid = 'ops.artifact_typed_subject'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attname NOT IN ('id','tenant_id','provenance_id');
    ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
    EXECUTE format('ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check CHECK ((%s) OR intent_kind = ''BANK_RETURN'')', intents);
    ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
    EXECUTE format('ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((%s) OR (kind = ''BANK_RETURN_ADVICE'' AND subject_kind = ''BANK_RETURN_INTENT''))', pair);
    -- the document's intent is a BANK_RETURN intent (the provenance FK binds tenant, scope, intent and kind)
    EXECUTE format('ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS (CASE WHEN subject_kind = ''BANK_RETURN_INTENT'' THEN ''BANK_RETURN'' ELSE %s END)', wanted);
    ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one CHECK (num_nonnulls(%s) = 1)', subjects);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS (CASE WHEN bank_return_intent_id IS NOT NULL THEN ''BANK_RETURN_INTENT'' ELSE %s END)', kinds);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS (coalesce(%s))', subjects);
END $pair$;

-- ---------------------------------------------------------------- 2. the money: into the bank account, without a party, with the bank's reference and document
ALTER TABLE pay.tender DROP CONSTRAINT tender_facts_of_one_source,
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        -- the money of an expense that was taken back (211): into the bank account that paid, without a party
        WHEN bank_account_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND direction = 'INFLOW' AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5
             AND num_nonnulls(party_id, expense_account_id, cash_shift_id, actor_id, approver_id, refund_of_allocation_id, refund_of_advance_id) = 0
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5
             AND num_nonnulls(cash_shift_id, actor_id, approver_id, expense_reversal_id, refund_of_allocation_id, refund_of_advance_id) = 0
        -- the money of an expense that was taken back (172): into a drawer, without a party
        WHEN cash_shift_id IS NOT NULL AND expense_reversal_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND direction = 'INFLOW'
             AND num_nonnulls(direction, actual_at, actor_id, approver_id) = 4 AND num_nonnulls(party_id, expense_account_id, evidence_id, external_ref, bank_ledger_account_id, refund_of_allocation_id, refund_of_advance_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1 AND num_nonnulls(direction, actual_at, actor_id) = 3 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
             AND CASE direction WHEN 'OUTFLOW' THEN approver_id IS NOT NULL AND CASE num_nonnulls(refund_of_allocation_id, refund_of_advance_id) WHEN 0 THEN evidence_id IS NOT NULL WHEN 1 THEN party_id IS NOT NULL AND expense_account_id IS NULL ELSE false END
                  ELSE party_id IS NOT NULL AND num_nonnulls(approver_id, refund_of_allocation_id, refund_of_advance_id) = 0 END
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id, expense_reversal_id, refund_of_allocation_id, refund_of_advance_id) = 0 END);

-- one document of a return is the evidence of one return
CREATE UNIQUE INDEX tender_bank_return_document_once ON pay.tender (tenant_id, evidence_id) WHERE bank_account_id IS NOT NULL AND expense_reversal_id IS NOT NULL;

-- the reversal against what it says was written (the body of 172 and the bank's side)
CREATE OR REPLACE FUNCTION fin.check_expense_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v record;
BEGIN
    SELECT * INTO v FROM fin.expense_voucher x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.expense_voucher_id;
    IF NOT FOUND THEN RETURN NEW; END IF;                                            -- the foreign key refuses it
    IF v.amount <> NEW.amount OR v.currency <> NEW.currency OR NEW.actual_at < v.actual_at OR (v.paid_from IN ('CASH','BANK')) <> (NEW.tender_id IS NOT NULL)   -- 211
       OR NEW.approver_id = v.actor_id THEN RAISE EXCEPTION 'expense_reversal_voucher_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_id AND j.occurrence_id = NEW.occurrence_id AND j.original_journal_id = v.journal_id
                      AND j.posted_at = NEW.actual_at AND j.effect_slot = 'fin.expense_reversal') THEN RAISE EXCEPTION 'expense_reversal_journal_mismatch' USING ERRCODE='23514'; END IF;
    -- 211: what a bank account paid comes back into that account
    IF v.paid_from = 'BANK' AND NOT EXISTS (SELECT FROM pay.tender t JOIN pay.tender p ON p.tenant_id = t.tenant_id AND p.id = v.tender_id AND p.bank_account_id = t.bank_account_id
                     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.occurrence_id = NEW.occurrence_id AND t.expense_reversal_id = NEW.id AND t.direction = 'INFLOW' AND t.amount = NEW.amount
                       AND t.currency = NEW.currency AND t.actual_at = NEW.actual_at AND t.bank_ledger_account_id = v.credit_account_id
                       AND EXISTS (SELECT FROM ops.artifact_provenance d WHERE d.tenant_id = t.tenant_id AND d.artifact_id = t.evidence_id AND d.kind = 'BANK_RETURN_ADVICE')) THEN
        RAISE EXCEPTION 'expense_reversal_tender_mismatch' USING ERRCODE='23514'; END IF;
    -- 211: dated by the bank, it may not stand before a move of the expense to another account: the two accounts would be wrong in between
    IF v.paid_from = 'BANK' AND EXISTS (SELECT FROM fin.expense_reclassification c WHERE c.tenant_id = NEW.tenant_id AND c.expense_voucher_id = v.id AND c.actual_at > NEW.actual_at) THEN
        RAISE EXCEPTION 'expense_reversal_before_move' USING ERRCODE='23514'; END IF;
    IF v.paid_from = 'CASH' AND NOT EXISTS (SELECT FROM pay.tender t JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id
                     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.occurrence_id = NEW.occurrence_id AND t.expense_reversal_id = NEW.id AND t.direction = 'INFLOW' AND t.amount = NEW.amount
                       AND t.currency = NEW.currency AND t.actual_at = NEW.actual_at AND s.site_id = v.site_id AND s.cash_ledger_account_id = v.credit_account_id) THEN
        RAISE EXCEPTION 'expense_reversal_tender_mismatch' USING ERRCODE='23514'; END IF;
    IF v.open_item_id IS NOT NULL THEN                                               -- under the bill's own lock (087): no payment comes in between
        PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item:'||NEW.tenant_id::text||':'||v.open_item_id::text, 0));
        IF (SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id = NEW.tenant_id AND a.open_item_id = v.open_item_id) <> 0 THEN
            RAISE EXCEPTION 'expense_reversal_is_paid' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 3. C/301 OpenEvidenceIntent: the 187 body + BANK_RETURN
CREATE OR REPLACE FUNCTION api.open_evidence_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; ok boolean; h text; w record; prior ops.command_receipt; pi ops.evidence_intent;
        at timestamptz; s bigint; iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    -- 1. structural: exactly the seven flat string fields of the 011 source payload
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT count(*) FROM jsonb_object_keys(q)) = 7
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','intent_kind','intent_key','target_key','version_key',
                          'target_digest','expires_at') OR jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'intent_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND char_length(q->>'intent_key') BETWEEN 1 AND 160 AND char_length(q->>'target_key') BETWEEN 1 AND 160
          AND char_length(q->>'version_key') BETWEEN 1 AND 160 AND (q->>'target_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex) AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_intent_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid;
    -- 2. holds, before authority and admission (D-05); 105: OPENING_IMPORT alone is admitted (RD-082 opening pair, C3-08 D1)
    IF (q->>'intent_kind') LIKE 'OPENING%' AND (q->>'intent_kind') <> 'OPENING_IMPORT' THEN
        RAISE EXCEPTION 'HELD: OPENING_INTENT_KIND_NOT_ADMITTED: OpenEvidenceIntent intent_kind %; re-entry MC04 19:53 Q-1 ACCEPT-MODIFIED: OPENING_IMPORT is a design candidate only (b03/candidate/e1_evidence_pairs.sql); B03 admission + RD-082 held-contract admission',
            q->>'intent_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN','BANK_RETURN') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    IF (q->>'intent_kind') = 'OPENING_IMPORT' AND (q->>'target_key') <> 'opening_batch' THEN
        RAISE EXCEPTION 'evidence_intent_opening_target_invalid' USING ERRCODE='23514'; END IF;
    -- 124: GOODS_RECEIPT alone names the goods receipt
    IF (q->>'intent_kind') = 'GOODS_RECEIPT' AND (q->>'target_key') <> 'goods_receipt' THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_target_invalid' USING ERRCODE='23514'; END IF;
    -- 147: BANK_PAYMENT alone names the bank payment
    IF (q->>'intent_kind') = 'BANK_PAYMENT' AND (q->>'target_key') <> 'bank_payment' THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_target_invalid' USING ERRCODE='23514'; END IF;
    -- 152: CASH_COUNT alone names the cash count
    IF (q->>'intent_kind') = 'CASH_COUNT' AND (q->>'target_key') <> 'cash_count' THEN
        RAISE EXCEPTION 'evidence_intent_cash_count_target_invalid' USING ERRCODE='23514'; END IF;
    -- 158: STOCK_SHEET alone names a stock sheet
    IF (q->>'intent_kind') = 'STOCK_SHEET' AND (q->>'target_key') <> 'stock_sheet' THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_target_invalid' USING ERRCODE='23514'; END IF;
    -- 167: EXPENSE alone names the operating expense
    IF (q->>'intent_kind') = 'EXPENSE' AND (q->>'target_key') <> 'operating_expense' THEN
        RAISE EXCEPTION 'evidence_intent_expense_target_invalid' USING ERRCODE='23514'; END IF;
    -- 211: BANK_RETURN alone names money that came back into a bank account
    IF (q->>'intent_kind') = 'BANK_RETURN' AND (q->>'target_key') <> 'bank_return' THEN
        RAISE EXCEPTION 'evidence_intent_bank_return_target_invalid' USING ERRCODE='23514'; END IF;
    -- 187: SALE_RETURN alone names a return of goods by a customer
    IF (q->>'intent_kind') = 'SALE_RETURN' AND (q->>'target_key') <> 'sale_return' THEN
        RAISE EXCEPTION 'evidence_intent_sale_return_target_invalid' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref, the four HW1 families and (105) OPENING_IMPORT are consumed only inside a live synthetic
    -- isolation context (053 B-2, 065 HW1, 106 StageOpening r1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD
    -- before authority, like its consumer.
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN','BANK_RETURN') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
       AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent % / % has no admitted consumer outside a live synthetic isolation context (B-2); re-entry: the consumer''s own non-synthetic admission',
            q->>'intent_kind', q->>'target_key' USING ERRCODE='55000'; END IF;
    h := ops.flat_evidence_hash(q);
    -- 3. authority at the intent scope, context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    -- 4. key lock and replay
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 5. domain: one intent per (tenant, scope, kind, key); a live expiry; an OPENING_IMPORT intent sits at a current ENTITY scope (its
    --    legal entity is the opening batch's entity, 106)
    IF (q->>'intent_kind') = 'OPENING_IMPORT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_opening_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 124: a goods receipt is recorded where the goods arrive, at a current SITE scope
    IF (q->>'intent_kind') = 'GOODS_RECEIPT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 147: a bank payment belongs to the legal entity that holds the account, at a current ENTITY scope
    IF (q->>'intent_kind') = 'BANK_PAYMENT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 152: a drawer is counted where it stands, at a current SITE scope
    IF (q->>'intent_kind') = 'CASH_COUNT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_cash_count_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 158: a stock sheet is written where the stock is, at a current SITE scope
    IF (q->>'intent_kind') = 'STOCK_SHEET'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 167: an expense belongs to a shop, at a current SITE scope
    IF (q->>'intent_kind') = 'EXPENSE'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_expense_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 211: a bank account belongs to one legal entity, at a current ENTITY scope
    IF (q->>'intent_kind') = 'BANK_RETURN'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_bank_return_scope_not_entity' USING ERRCODE='23514'; END IF;
    -- 187: goods come back where they were sold, at a current SITE scope
    IF (q->>'intent_kind') = 'SALE_RETURN'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_sale_return_scope_not_site' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':'||(q->>'intent_kind')||':'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind=q->>'intent_kind'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-part02-e10-design-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,q->>'intent_kind',q->>'intent_key',q->>'target_key',q->>'version_key',q->>'target_digest',ex,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,q,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. C/299 RegisterEvidenceArtifact: the 187 body + BANK_RETURN_ADVICE
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; bank boolean; cash boolean; sheet boolean; spent boolean; slip boolean; ret boolean; pk text; psk text;
        ik text; act text; v text;
        sc uuid; aid uuid; b bytea; cap timestamptz; it ops.evidence_intent; w record; prior ops.command_receipt; src jsonb; h text; res jsonb;
        at timestamptz; s bigint; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL
          AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'kind') COLLATE "C" ~ '^[A-Z_]{1,64}$' AND (q->>'subject_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND (q->>'subject_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'expected_content_hash') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    IF (q->>'kind', q->>'subject_kind') IN (('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / % is a 0.24r original pair; no native producer is admitted in B02 or B03 (only synthetic fixtures write it); re-entry MC04 19:53 Q-1: one native writer per admitted pair, in its own slice with its K-3 handover',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 136: the goods receipt note joins them; 147: the bank payment advice too; 152: the cash count sheet; 158: the stock sheet; 167: the expense voucher; 187: the return slip; 211: the bank's document of money that came back; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT'),
                                               ('STOCK_SHEET','STOCK_SHEET_INTENT'),
                                               ('EXPENSE_VOUCHER','EXPENSE_INTENT'),('SALE_RETURN_SLIP','SALE_RETURN_INTENT'),('BANK_RETURN_ADVICE','BANK_RETURN_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE'; cash := q->>'kind' = 'CASH_COUNT_SHEET';
    sheet := q->>'kind' = 'STOCK_SHEET';
    spent := q->>'kind' = 'EXPENSE_VOUCHER'; slip := q->>'kind' = 'SALE_RETURN_SLIP'; ret := q->>'kind' = 'BANK_RETURN_ADVICE';
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN bank THEN ops.bank_payment_advice_schema() WHEN cash THEN ops.cash_count_sheet_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN spent THEN ops.expense_voucher_schema() WHEN slip THEN ops.sale_return_slip_schema() WHEN ret THEN ops.bank_return_advice_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN bank THEN 'BANK_PAYMENT' WHEN cash THEN 'CASH_COUNT' WHEN sheet THEN 'STOCK_SHEET' WHEN spent THEN 'EXPENSE' WHEN slip THEN 'SALE_RETURN' WHEN ret THEN 'BANK_RETURN' ELSE 'RULE_DEFINITION' END;
    -- HW4 / 105: 1. structure: exactly the eight flat strings and content_base64
    ok := (SELECT count(*) FROM jsonb_object_keys(q)) = 9
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('scope_id','kind','subject_kind','subject_id','quarantined_object_ref',
                          'expected_content_hash','captured_at','source_description','content_base64') OR jsonb_typeof(e.value) <> 'string')
          AND char_length(q->>'source_description') BETWEEN 1 AND 4000
          AND (q->>'quarantined_object_ref') COLLATE "C" ~ ('^'||p_tenant::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    IF ok THEN
        BEGIN
            cap := (q->>'captured_at')::timestamptz; b := decode(q->>'content_base64', 'base64');
            ok := isfinite(cap) AND ops.evidence_time_matches(q->>'captured_at', cap) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    sc := (q->>'scope_id')::uuid; aid := split_part(q->>'quarantined_object_ref', '/', 2)::uuid;
    -- 2. hold before authority: synthetic only
    IF sas.live_synthetic_marker() IS NULL THEN
        IF spent THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact EXPENSE_VOUCHER / EXPENSE_INTENT (c10.expense-voucher.synthetic.r1) is synthetic-only (K-139); a real voucher stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF opening THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (c21.opening-source.synthetic.r1) is synthetic-only; a real opening source document stays HELD (RD-082 opening pair admitted synthetic-only, Control CORE10_Q_BATON_CONTROL_3 C3-08 D1)'
                USING ERRCODE='55000'; END IF;
        IF note THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact GOODS_RECEIPT_NOTE / GOODS_RECEIPT_INTENT (c25.goods-receipt-note.synthetic.r1) is synthetic-only (K-149 (3)); a real delivery note stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF bank THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_PAYMENT_ADVICE / BANK_PAYMENT_INTENT (c261.bank-payment-advice.synthetic.r1) is synthetic-only (K-145 (6)); a real bank document stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF cash THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact CASH_COUNT_SHEET / CASH_COUNT_INTENT (c201.cash-count-sheet.synthetic.r1) is synthetic-only (K-146 (2)); a real count sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF sheet THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact STOCK_SHEET / STOCK_SHEET_INTENT (e5.stock-sheet.synthetic.r1) is synthetic-only (K-152 (3)); a real stock sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF ret THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_RETURN_ADVICE / BANK_RETURN_INTENT (k185.bank-return-advice.synthetic.r1) is synthetic-only; a real bank document stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF slip THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact SALE_RETURN_SLIP / SALE_RETURN_INTENT (c268.sale-return-slip.synthetic.r1) is synthetic-only; a real return slip stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT (mc04.rule-definition-pair.synthetic.r1) is synthetic-only; real evidence bytes are OA-R5'
            USING ERRCODE='55000'; END IF;
    -- 3. content: size, media, digest (no caller-generated review or evidence id); the opening pair: the r1 format (Q4)
    IF octet_length(b) NOT BETWEEN 1 AND (ps->>'max_bytes')::int THEN RAISE EXCEPTION 'evidence_artifact_size_invalid' USING ERRCODE='23514'; END IF;
    IF encode(sha256(b), 'hex') <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_artifact_content_mismatch' USING ERRCODE='23514'; END IF;
    IF opening THEN
        v := ops.opening_source_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'opening_source_document_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF note THEN
        v := ops.goods_receipt_note_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'goods_receipt_note_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF bank THEN
        v := ops.bank_payment_advice_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'bank_payment_advice_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF cash THEN
        v := ops.cash_count_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'cash_count_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF sheet THEN
        v := ops.stock_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'stock_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF spent THEN
        v := ops.expense_voucher_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'expense_voucher_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF slip THEN
        v := ops.sale_return_slip_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'sale_return_slip_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF ret THEN
        v := ops.bank_return_advice_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'bank_return_advice_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSE
        BEGIN ok := jsonb_typeof(convert_from(b, 'UTF8')::jsonb) = 'object'; EXCEPTION WHEN OTHERS THEN ok := false; END;
        IF NOT ok THEN RAISE EXCEPTION 'evidence_artifact_media_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- 4. authority at the scope (successor key per pair; the K-1 RegisterEvidenceArtifact row stays HELD), context, admission
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    src := jsonb_build_object('scope_id',sc,'kind',pk,'subject_kind',psk,'subject_id',q->>'subject_id',
        'quarantined_object_ref',q->>'quarantined_object_ref','expected_content_hash',q->>'expected_content_hash','captured_at',q->>'captured_at',
        'source_description',q->>'source_description');
    h := ops.flat_evidence_hash(src);
    -- 5. key lock and replay (same actor, same payload)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_artifact.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterEvidenceArtifact',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'artifact_id')::uuid, prior.id,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_artifact'
               AND r.subject_id=(prior.result_projection->>'artifact_id')::uuid AND r.action_key='RegisterEvidenceArtifact'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- 6. the intent: same tenant and scope, the pair's intent kind, live, digest bound, (RULE_DEFINITION) family admitted, not yet consumed
    --    (one artifact per intent)
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.consume:'||p_tenant::text||':'||(q->>'subject_id'), 0));
    SELECT * INTO it FROM ops.evidence_intent i WHERE (i.tenant_id,i.id,i.scope_id)=(p_tenant,(q->>'subject_id')::uuid,sc) AND i.intent_kind=ik;
    IF NOT FOUND THEN RAISE EXCEPTION 'evidence_intent_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF it.expires_at <= at THEN RAISE EXCEPTION 'evidence_intent_expired' USING ERRCODE='23514'; END IF;
    IF it.target_digest <> q->>'expected_content_hash' THEN RAISE EXCEPTION 'evidence_intent_digest_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT opening AND NOT note AND NOT bank AND NOT cash AND NOT sheet AND NOT spent AND NOT slip AND NOT ret AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterEvidenceArtifact for target %; %', it.target_key,
            coalesce(pol.typed_definition_admission(it.target_key), 'the 053 chain keeps its own evidence') USING ERRCODE='55000'; END IF;
    IF NOT opening AND it.target_key = 'method_version_ref' THEN   -- K-160 (1): exactly the document its version calls for
        v := pol.method_document_violation(b, it.version_key);
        IF v = 'HELD' THEN
            RAISE EXCEPTION 'HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE is admitted as the stock valuation method; re-entry Q-077 (another method with its reviewed engine)' USING ERRCODE='55000'; END IF;
        IF v IS NOT NULL THEN RAISE EXCEPTION 'method_definition_parameters_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    IF EXISTS (SELECT FROM ops.artifact_provenance p WHERE p.tenant_id=p_tenant AND p.subject_ref=it.id) THEN
        RAISE EXCEPTION 'evidence_intent_already_consumed' USING ERRCODE='23505'; END IF;
    IF cap > at OR cap < it.recorded_at - interval '1 day' THEN RAISE EXCEPTION 'evidence_artifact_capture_time_invalid' USING ERRCODE='23514'; END IF;
    -- 7. write: occurrence, receipt (0.24r wire), artifact, provenance, typed subject, audit
    res := jsonb_build_object('artifact_id', aid, 'content_hash', q->>'expected_content_hash', 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_artifact',aid::text,h,w.actor_id,cap,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterEvidenceArtifact',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.24r-evidence-pair-design',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,q->>'quarantined_object_ref',q->>'expected_content_hash','application/json',cap,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,pk,psk,it.id,q->>'expected_content_hash','QUARANTINED',src);
    IF opening THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,opening_import_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF note THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,goods_receipt_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF bank THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,bank_payment_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF cash THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,cash_count_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF sheet THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,stock_sheet_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF spent THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,expense_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF slip THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,sale_return_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF ret THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,bank_return_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. C-324: the request, the plan and the command
-- New refusals, after 23514 expense_reversal_moved: 23514 expense_reversal_request_invalid [bank_evidence_id] (missing, or for what no bank paid); 23503 expense_reversal_bank_evidence_unknown;
--   23514 expense_reversal_bank_evidence_mismatch (DETAIL the facts that differ: actual_at, amount, bank_account_id, currency); 23505 expense_reversal_bank_reference_used;
--   55000 HELD: EXPENSE_BANK_REVERSAL_MOVED (in place of expense_reversal_moved) and HELD: EXPENSE_BANK_REVERSAL_BEFORE_MOVE.
CREATE OR REPLACE FUNCTION api._expense_reversal_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSE
        IF q->'custodian_id' = 'null'::jsonb THEN q := q - 'custodian_id'; END IF;
        IF q->'bank_evidence_id' = 'null'::jsonb THEN q := q - 'bank_evidence_id'; END IF;   -- 211
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k <> ALL (ARRAY['expense_voucher_id','reason','custodian_id','bank_evidence_id']) ORDER BY k COLLATE "C" LIMIT 1;
        IF bad IS NOT NULL THEN bad := bad || ': not of this request';
        ELSE bad := coalesce(api._w4_field_fault(q, 'expense_voucher_id', 'uuid'), api._w4_field_fault(q, 'reason', 'text'), CASE WHEN q ? 'custodian_id' THEN api._w4_field_fault(q, 'custodian_id', 'uuid') END, CASE WHEN q ? 'bank_evidence_id' THEN api._w4_field_fault(q, 'bank_evidence_id', 'uuid') END); END IF;
        -- as the description of the expense (167): something to read, and no sign that turns the order of the letters round
        IF bad IS NULL AND ((q->>'reason') <> btrim(q->>'reason') OR char_length(q->>'reason') > 200 OR (q->>'reason') COLLATE "C" ~ '[[:cntrl:]]'
            OR (q->>'reason') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'reason') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'reason'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('expense_voucher_id', lower(q->>'expense_voucher_id'), 'reason', q->>'reason')
        || CASE WHEN q ? 'custodian_id' THEN jsonb_build_object('custodian_id', lower(q->>'custodian_id')) ELSE '{}'::jsonb END
        || CASE WHEN q ? 'bank_evidence_id' THEN jsonb_build_object('bank_evidence_id', lower(q->>'bank_evidence_id')) ELSE '{}'::jsonb END;   -- 211
END $$;
CREATE OR REPLACE FUNCTION api._expense_reversal_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; v record; ent uuid; sid uuid; paid uuid; bank_by uuid; doc jsonb; ba uuid; k text; back_at timestamptz := clock_timestamp(); pos jsonb; bill jsonb; was record; plan jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_reversal:'||p_tenant::text||':'||(q->>'expense_voucher_id'), 0));
    SELECT x.*, (SELECT p.origin_actor_id FROM ops.artifact_provenance p WHERE p.tenant_id = x.tenant_id AND p.artifact_id = x.evidence_id AND p.kind = 'EXPENSE_VOUCHER') AS registrar INTO v
      FROM fin.expense_voucher x WHERE x.tenant_id = p_tenant AND x.id = (q->>'expense_voucher_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_reversal_unknown' USING ERRCODE='23503'; END IF;
    IF (v.paid_from = 'CASH') <> (q ? 'custodian_id') THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL='custodian_id'; END IF;
    IF (v.paid_from = 'BANK') <> (q ? 'bank_evidence_id') THEN RAISE EXCEPTION 'expense_reversal_request_invalid' USING ERRCODE='23514', DETAIL='bank_evidence_id'; END IF;   -- 211
    IF EXISTS (SELECT FROM fin.expense_reversal r WHERE r.tenant_id = p_tenant AND r.expense_voucher_id = v.id) THEN RAISE EXCEPTION 'expense_reversal_already' USING ERRCODE='23505'; END IF;
    IF v.paid_from = 'BANK' AND fin.expense_account_now(p_tenant, v.id) <> v.expense_account_id THEN   -- 211: a move back would come after the bank's date
        RAISE EXCEPTION 'HELD: EXPENSE_BANK_REVERSAL_MOVED: this expense stands on another expense account than the one the bank paid it from; not built' USING ERRCODE='55000'; END IF;
    IF fin.expense_account_now(p_tenant, v.id) <> v.expense_account_id THEN RAISE EXCEPTION 'expense_reversal_moved' USING ERRCODE='23514'; END IF;   -- 210: put it back on its first account first
    SELECT j.entity_id INTO ent FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.id = v.journal_id;
    -- 211: what a bank account paid: the bank's own document of money that came back, registered at that legal entity, and nothing of it is typed again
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
        SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = v.site_id AND s.custodian_id = (q->>'custodian_id')::uuid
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
         || CASE WHEN v.paid_from = 'BANK' THEN jsonb_build_object('bank_account_id', ba, 'bank_ledger_account_id', v.credit_account_id, 'external_ref', doc->'external_ref', 'came_back_at', doc->'actual_at') ELSE '{}'::jsonb END;   -- 211
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || CASE WHEN v.paid_from = 'BANK' THEN jsonb_build_object('bank_document_by', bank_by) ELSE '{}'::jsonb END   -- 211
        || jsonb_build_object('recorded_by', v.actor_id, 'voucher_by', v.registrar, 'paid_by', paid, 'amount', trim_scale(v.amount)::text, 'currency', v.currency,
             'effect_digest', api._payload_hash(jsonb_build_object('action', 'ReverseOperatingExpense', 'contract', 'k167.reverse-operating-expense.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan,
                                                                   'amount', trim_scale(v.amount)::text, 'currency', v.currency)));
END $$;
CREATE OR REPLACE FUNCTION api.reverse_operating_expense(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; h char(64); scope uuid; /* 209 */ shop record; root uuid; w record; prior ops.command_receipt;
        plan jsonb; no uuid[]; reqid uuid; v record; e record; at timestamptz; s bigint; res jsonb; jid uuid; back_at timestamptz; tid uuid; rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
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
    -- 209, K-185 (7): nobody has a right at a shop whose scope has ended; then it is the right at the legal entity in whose books the expense stands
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
             -- 209: done while the shop was open, asked again after it closed
             AND NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = prior.scope_id AND r.scope_kind = 'SITE' AND r.site_id = shop.site_id)) THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'expense_reversal_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'ReverseOperatingExpense'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._expense_reversal_plan(p_tenant, q);                                 -- under its locks; what is wrong is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- who asks, who recorded the expense, who registered its voucher, whose drawer paid or gets the money, who registered the bank's document (211): a vote of any of them does not count here
    no := array_remove(ARRAY[w.actor_id, (plan->>'recorded_by')::uuid, (plan->>'voucher_by')::uuid, (plan->>'paid_by')::uuid, (q->>'custodian_id')::uuid, (plan->>'bank_document_by')::uuid], NULL);
    reqid := api._approved_request_without(p_tenant, root, 'ReverseOperatingExpense', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
      FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
    IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'expense_reversal_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReverseOperatingExpense', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp(); back_at := coalesce((plan->>'came_back_at')::timestamptz, at);          -- 211: the bank says when its money came back
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.expense_reversal',occ::text,h,w.actor_id,back_at,at,'RECORDED');
    jid := api._post_native_journal(p_tenant, (plan->>'entity_id')::uuid, occ, 'FIN_JOURNAL', 'fin.expense_reversal', e.policy_version_id, back_at, NULL, (plan->>'original_journal_id')::uuid);
    PERFORM api._aud_context(p_tenant);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    IF plan->>'cash_shift_id' IS NOT NULL THEN
        tid := gen_random_uuid();
        INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,direction,actual_at,basis_digest,cash_shift_id,actor_id,approver_id,expense_reversal_id)
          VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',(plan->>'amount')::numeric,plan->>'currency','MANUAL_CASH','INFLOW',at,plan->>'effect_digest',(plan->>'cash_shift_id')::uuid,w.actor_id,v.approver,rid);
    ELSIF plan->>'bank_account_id' IS NOT NULL THEN                                  -- 211
        tid := gen_random_uuid();
        INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,direction,actual_at,basis_digest,bank_account_id,bank_ledger_account_id,external_ref,evidence_id,expense_reversal_id)
          VALUES (tid,p_tenant,1,at,at,occ,'pay.tender',(plan->>'amount')::numeric,plan->>'currency','MANUAL_BANK','INFLOW',back_at,plan->>'effect_digest',(plan->>'bank_account_id')::uuid,
                  (plan->>'bank_ledger_account_id')::uuid,plan->>'external_ref',(q->>'bank_evidence_id')::uuid,rid);
    END IF;
    INSERT INTO fin.expense_reversal (id,tenant_id,version,created_at,updated_at,occurrence_id,expense_voucher_id,reason,actual_at,amount,currency,journal_id,tender_id,actor_id,approver_id,basis_digest)
      VALUES (rid,p_tenant,1,at,at,occ,(q->>'expense_voucher_id')::uuid,q->>'reason',back_at,(plan->>'amount')::numeric,plan->>'currency',jid,tid,w.actor_id,v.approver,plan->>'effect_digest');
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := q || plan || jsonb_build_object('expense_reversal_id', rid, 'journal_id', jid, 'tender_id', tid, 'actual_at', api._w4_instant(back_at), 'state', 'TAKEN_BACK', 'enforcement_id', e.enforcement_id,
             'approval_request_id', reqid, 'approved_by', v.approver, 'policy_version_id', e.policy_version_id, 'contract', 'k167.reverse-operating-expense.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReverseOperatingExpense',p_idempotency_key,h,'RECORDED',w.actor_id,scope,'k167.reverse-operating-expense.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, scope, w.actor_id, occ, 'ReverseOperatingExpense', 'fin.expense_reversal', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

REVOKE ALL ON FUNCTION ops.bank_return_advice_schema(), ops.bank_return_advice_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.bank_return_advice_schema(), ops.bank_return_advice_violation(bytea) TO c10_definer;
