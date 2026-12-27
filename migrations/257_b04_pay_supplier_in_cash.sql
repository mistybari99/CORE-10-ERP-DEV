-- 257 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2, C10-PURCHASE): C-328 PaySupplierInCash, a supplier's bills paid in cash out of a cashier's drawer.
-- Sources: Center K-145 (4), K-155 (8) and K-162 (3); K-212, ruled 2026-12-27 (the number C-328, the command, its key and its paper; the second person is a control, never an option); H-20.3;
--   H-21.2 (a); 151 (the writer), 144 (what a payment does to a bill), 150 and 152 (the drawer), 167 (a voucher of a shop), 168 (who may approve a payment).
--
-- Until now the writer of 151 had no public command, so a bill could be paid from a bank account only. This command is that writer's caller; the money, the bills and the ledger are
--   written by 151 and 144 as they stand.
-- 1. THE PAPER. The pair SUPPLIER_CASH_VOUCHER / SUPPLIER_CASH_INTENT on C/301 and C/299, at the SHOP, synthetic only, authority key RegisterExpenseEvidence (167): whoever may register the
--    vouchers of a shop's costs registers this one too. The document, k212.supplier-cash-voucher.synthetic.r1, is one UTF-8 JSON object with exactly {schema, label, request}: the request
--    of the command without its evidence_id, the bills included. A kind of its own, so that no expense is proven by it and no payment of a bill by the voucher of an expense.
-- 2. THE REQUEST: site_id, custodian_id (whose drawer pays), party_id, amount, currency, actual_at, allocations [{open_item_id, amount}], evidence_id. The order of the bills says nothing.
-- 3. A SECOND PERSON, ALWAYS, for exactly this payment. A vote does not count when it is of the cashier, of the one who registered the voucher or of one who entered a bill it pays (168); the
--    person who asks never counts (056). At a later use of the money left over (C-202) a vote of the cashier whose drawer paid does not count either, and C-202 looks back at every approver of
--    the cash payment, not only at the one the tender names.
-- 4. ONE HANDING OVER IS RECORDED ONCE: a second voucher that pays bills with the same drawer, supplier, amount and moment is refused. A running cost with the same facts (C-318) is not compared.
-- What is wrong with the payment is said before the approval is asked, in the words of 151 and 144. A bill of another shop and one that does not exist get one and the same answer: the right at
--   one shop says nothing about another.
-- Not here: a payment that names no bill (no voucher can be registered for it, and 151 holds it), a bill of another shop out of this drawer (each shop's cash is its own), another currency, cash
--   back from a supplier, a command for the private correction of a wrongly named bill (144). The page's side is C10-CONNECT's: api.ui_b04_effect_basis (what an approver is asked to
--   approve) and api._ui_involved do not know this command yet, so the application cannot ask for its approval until they do; for C-202 api._ui_involved (198) does not name the cashier yet,
--   so the page still offers them the vote and the use is then refused here with payment_same_person.
-- Lock order: the key, the custodian, the voucher, the account roles (shared), the ledger account of the advance, the bills in id order. 151 takes its own of these in the same order.
-- K-3: replaces api.open_evidence_intent and api.register_evidence_artifact (211), api._payment_approved_by (168) and api.allocate_open_item (190), each checked by hash first; signature, owner
--   and ACL unchanged; the changes are the pair SUPPLIER_CASH in the first two, the second key in the third and the cashier in the last. One new key, PaySupplierInCash.
-- Renumbering: the file name, the marks and the '257' of the registry rows. Tests: tests/b04-pay-supplier-in-cash-postgres.mjs (receipt key b04_psc_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._post_supplier_cash_payment(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') IS NULL OR to_regprocedure('api._payment_approval(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL THEN
        RAISE EXCEPTION '257 requires 151 and 168' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES
            ('api.open_evidence_intent(text,uuid,jsonb,text)','9594638bcda2bd6d021a951a01953cabde3cbfa7e4ff56838405ed571dc2f620'),
            ('api.register_evidence_artifact(text,uuid,jsonb,text)','4ca567da1ac6698673a7d2a807d06617b0ee5f095d003fd382e23edc6c4dcc44'),
            ('api._payment_approved_by(uuid,uuid)','1bb75a277f4abe591b5ef11a0bae266151c2f3e746b3de2df85ac0c074a13955'),
            ('api.allocate_open_item(text,uuid,jsonb,text)','87704d22d2ee3312345bac9d254e058c416d4671d167f7d57b82597a8ebac546')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f))) THEN
        RAISE EXCEPTION '257 requires 168, 190 and 211: an installed body differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the request (pure: it reads no table)
-- Refusals: 23514 cash_payment_request_invalid (DETAIL the field), 23514 supplier_payment_request_invalid (DETAIL the place in the list of bills)
CREATE FUNCTION api._supplier_in_cash_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb; al jsonb;
BEGIN
    q := api._cash_payment_request(CASE WHEN jsonb_typeof(p_request) = 'object' THEN p_request - 'allocations' ELSE p_request END);
    al := api._payment_allocation_list(p_request->'allocations');
    RETURN q || jsonb_build_object('allocations', coalesce((SELECT jsonb_agg(e - 'n' ORDER BY (e->>'open_item_id') COLLATE "C") FROM jsonb_array_elements(al) e), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- 2. the paper
CREATE FUNCTION ops.supplier_cash_voucher_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','k212.supplier-cash-voucher.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY voucher of a supplier paid in cash out of a drawer (Center K-212)',
        'kind','SUPPLIER_CASH_VOUCHER','subject_kind','SUPPLIER_CASH_INTENT','intent_kind','SUPPLIER_CASH','target_key','supplier_cash_payment',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterExpenseEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, request}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- NULL when the bytes are a valid r1 voucher, else the first violated rule: the rules of an expense voucher (167), with a schema and a request of its own
CREATE FUNCTION ops.supplier_cash_voucher_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; v text;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['label','request','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('k212.supplier-cash-voucher.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF jsonb_typeof(d->'request') IS DISTINCT FROM 'object' OR d->'request' ? 'evidence_id' THEN RETURN 'request'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j->'request') x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    BEGIN PERFORM api._supplier_in_cash_request(d->'request' || '{"evidence_id":"00000000-0000-4000-8000-000000000000"}'::jsonb);
    EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; RETURN v; END;
    IF d->'request'->'allocations' = '[]'::jsonb THEN RETURN 'allocations'; END IF;   -- a voucher that pays no bill could never be used
    -- a member twice inside one of the bills: read as written, not as jsonb keeps it
    IF EXISTS (SELECT FROM json_array_elements(j->'request'->'allocations') WITH ORDINALITY e(b, n) CROSS JOIN LATERAL json_object_keys(e.b) x GROUP BY e.n, x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    RETURN NULL;
END $$;

-- the pair, added to every pair that stands, as 187 and 211 did it
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_supplier_cash_target CHECK (intent_kind <> 'SUPPLIER_CASH' OR target_key = 'supplier_cash_payment');
ALTER TABLE ops.artifact_typed_subject ADD COLUMN supplier_cash_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_supplier_cash FOREIGN KEY (tenant_id, supplier_cash_intent_id) REFERENCES ops.evidence_intent(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_supplier_cash ON ops.artifact_typed_subject (tenant_id, supplier_cash_intent_id) WHERE supplier_cash_intent_id IS NOT NULL;
DO $pair$ DECLARE intents text; pair text; wanted text; kinds text; subjects text; BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT intents FROM pg_constraint WHERE conrelid = 'ops.evidence_intent'::regclass AND conname = 'evidence_intent_intent_kind_check';
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT pair FROM pg_constraint WHERE conrelid = 'ops.artifact_provenance'::regclass AND conname = 'artifact_provenance_pair';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT wanted FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_provenance'::regclass AND a.attname = 'intent_kind';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT kinds FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_typed_subject'::regclass AND a.attname = 'subject_kind';
    -- every typed subject column there is, supplier_cash_intent_id the last of them
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) INTO STRICT subjects FROM pg_attribute a
     WHERE a.attrelid = 'ops.artifact_typed_subject'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attname NOT IN ('id','tenant_id','provenance_id');
    ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
    EXECUTE format('ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check CHECK ((%s) OR intent_kind = ''SUPPLIER_CASH'')', intents);
    ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
    EXECUTE format('ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((%s) OR (kind = ''SUPPLIER_CASH_VOUCHER'' AND subject_kind = ''SUPPLIER_CASH_INTENT''))', pair);
    -- the document's intent is a SUPPLIER_CASH intent (the provenance FK binds tenant, scope, intent and kind)
    EXECUTE format('ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS (CASE WHEN subject_kind = ''SUPPLIER_CASH_INTENT'' THEN ''SUPPLIER_CASH'' ELSE %s END)', wanted);
    ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one CHECK (num_nonnulls(%s) = 1)', subjects);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS (CASE WHEN supplier_cash_intent_id IS NOT NULL THEN ''SUPPLIER_CASH_INTENT'' ELSE %s END)', kinds);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS (coalesce(%s))', subjects);
END $pair$;

-- ---------------------------------------------------------------- 3. C/301 OpenEvidenceIntent: the 211 body + SUPPLIER_CASH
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
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN','BANK_RETURN','SUPPLIER_CASH') THEN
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
    -- 257: SUPPLIER_CASH alone names a supplier paid out of a drawer
    IF (q->>'intent_kind') = 'SUPPLIER_CASH' AND (q->>'target_key') <> 'supplier_cash_payment' THEN
        RAISE EXCEPTION 'evidence_intent_supplier_cash_target_invalid' USING ERRCODE='23514'; END IF;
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
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN','BANK_RETURN','SUPPLIER_CASH') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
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
    -- 257: a supplier is paid out of a drawer of one shop, at a current SITE scope
    IF (q->>'intent_kind') = 'SUPPLIER_CASH'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_supplier_cash_scope_not_site' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- 4. C/299 RegisterEvidenceArtifact: the 211 body + SUPPLIER_CASH_VOUCHER
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; bank boolean; cash boolean; sheet boolean; spent boolean; slip boolean; ret boolean; /* 257 */ handed boolean; pk text; psk text;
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
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 136: the goods receipt note joins them; 147: the bank payment advice too; 152: the cash count sheet; 158: the stock sheet; 167: the expense voucher; 187: the return slip; 211: the bank's document of money that came back; 257: the voucher of a supplier paid in cash; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT'),
                                               ('STOCK_SHEET','STOCK_SHEET_INTENT'),
                                               ('EXPENSE_VOUCHER','EXPENSE_INTENT'),('SALE_RETURN_SLIP','SALE_RETURN_INTENT'),('BANK_RETURN_ADVICE','BANK_RETURN_INTENT'),('SUPPLIER_CASH_VOUCHER','SUPPLIER_CASH_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE'; cash := q->>'kind' = 'CASH_COUNT_SHEET';
    sheet := q->>'kind' = 'STOCK_SHEET';
    spent := q->>'kind' = 'EXPENSE_VOUCHER'; slip := q->>'kind' = 'SALE_RETURN_SLIP'; ret := q->>'kind' = 'BANK_RETURN_ADVICE'; handed := q->>'kind' = 'SUPPLIER_CASH_VOUCHER';   -- 231
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN bank THEN ops.bank_payment_advice_schema() WHEN cash THEN ops.cash_count_sheet_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN spent THEN ops.expense_voucher_schema() WHEN slip THEN ops.sale_return_slip_schema() WHEN ret THEN ops.bank_return_advice_schema() WHEN handed THEN ops.supplier_cash_voucher_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN bank THEN 'BANK_PAYMENT' WHEN cash THEN 'CASH_COUNT' WHEN sheet THEN 'STOCK_SHEET' WHEN spent THEN 'EXPENSE' WHEN slip THEN 'SALE_RETURN' WHEN ret THEN 'BANK_RETURN' WHEN handed THEN 'SUPPLIER_CASH' ELSE 'RULE_DEFINITION' END;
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
        IF handed THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact SUPPLIER_CASH_VOUCHER / SUPPLIER_CASH_INTENT (k212.supplier-cash-voucher.synthetic.r1) is synthetic-only; a real voucher stays HELD; re-entry its own admission at Operational Activation'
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
    ELSIF handed THEN
        v := ops.supplier_cash_voucher_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'supplier_cash_voucher_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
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
    IF NOT opening AND NOT note AND NOT bank AND NOT cash AND NOT sheet AND NOT spent AND NOT slip AND NOT ret AND NOT handed AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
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
    ELSIF handed THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,supplier_cash_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. who approved a payment: the 168 body; a cash payment of this command keeps its approval in the receipt as well
CREATE OR REPLACE FUNCTION api._payment_approved_by(p_tenant uuid, p_tender uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT array_agg(x.who) FROM (
        SELECT t.approver_id FROM pay.tender t WHERE t.tenant_id = p_tenant AND t.id = p_tender AND t.approver_id IS NOT NULL
        UNION SELECT d.reviewer_id FROM pay.tender t JOIN ops.command_receipt c ON c.tenant_id = t.tenant_id AND c.occurrence_id = t.occurrence_id AND c.action_key IN ('RecordManualBankTender','PaySupplierInCash')
          JOIN pol.review_decision d ON d.tenant_id = c.tenant_id AND d.request_id = (c.result_projection->>'approval_request_id')::uuid AND d.decision = 'APPROVE'
         WHERE t.tenant_id = p_tenant AND t.id = p_tender) x(who)
$$;

-- ---------------------------------------------------------------- 5b. C-202 AllocateOpenItem: the 190 body; the cashier whose drawer paid does not approve the use of what was left over
CREATE OR REPLACE FUNCTION api.allocate_open_item(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (allocation_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sale boolean; q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; e record; uses jsonb;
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
    -- a customer's bill: the customer's own advance pays it, and the right is asked at the shop of the sale (189)
    SELECT x.id INTO sc FROM com.customer_order o JOIN iam.scope_registry x ON x.tenant_id = p_tenant AND x.site_id = o.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL
     WHERE o.tenant_id = p_tenant AND o.open_item_id = (q->>'open_item_id')::uuid;
    sale := FOUND;
    IF NOT sale THEN SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (q->>'open_item_id')::uuid; END IF;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'AllocateOpenItem');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AllocateOpenItem');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.open_item_allocation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    IF sale THEN
        RETURN QUERY SELECT * FROM api._use_customer_advance(p_tenant, w.actor_id, sc, q, p_idempotency_key, h);
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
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
                 WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid) || api._bills_entered_by(p_tenant, ARRAY[(q->>'open_item_id')::uuid])
               -- 257: and of the cashier whose drawer paid it
               || ARRAY(SELECT c.custodian_id FROM pay.tender t JOIN pay.cash_shift c ON c.tenant_id = t.tenant_id AND c.id = t.cash_shift_id WHERE t.tenant_id = p_tenant AND t.id = (q->>'tender_id')::uuid));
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

-- ---------------------------------------------------------------- 6. the plan: what another person approves, and what is wrong with it
-- p_q: the canonical request. Result: {entity_id, business_id, cash_shift_id, amount, currency, basis, bills, totals, voucher_by, bills_entered_by, effect_digest}.
-- Refusals, in this order: 23503 cash_payment_evidence_unknown, 23514 cash_payment_evidence_mismatch (DETAIL the first field that differs); 23514
--   cash_payment_amount_not_enforceable, cash_payment_in_future; 23503 cash_payment_custodian_unknown, cash_payment_no_shift; 23514 cash_payment_shift_state (DETAIL the state),
--   cash_payment_currency_mismatch, cash_payment_before_last_event, cash_payment_not_enough_cash; 23505 cash_payment_voucher_used, cash_payment_already_recorded; 23514
--   cash_payment_period_closed; 23503 supplier_payment_open_item_unknown (also a bill of another shop); 23514 supplier_payment_exceeds_tender; 55000 HELD: ACCOUNT_ROLE_UNASSIGNED, HELD:
--   ACCOUNT_ROLE_ACCOUNT_NOT_ACTIVE (only when money is left over); then per bill the refusals of 144. The DETAIL allocations[n] counts the bills in the order of their ids.
CREATE FUNCTION api._supplier_in_cash_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; al jsonb := p_q->'allocations'; paid_at timestamptz := (p_q->>'actual_at')::timestamptz; ev record; doc jsonb; k text;
        sid uuid; pos jsonb; ent uuid; paid numeric; rest numeric; b jsonb := '{}'::jsonb; bills jsonb; clerks uuid[]; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- the voucher, registered at this shop, says the same payment
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb AS doc, p.origin_actor_id AS registrar INTO ev FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
      JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE' AND r.site_id = (q->>'site_id')::uuid
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'SUPPLIER_CASH_VOUCHER';
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_payment_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._supplier_in_cash_request(ev.doc->'request' || jsonb_build_object('evidence_id', q->'evidence_id'));
    SELECT x INTO k FROM jsonb_object_keys(q) x WHERE doc->x IS DISTINCT FROM q->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'cash_payment_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF (q->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'cash_payment_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    IF paid_at > clock_timestamp() THEN RAISE EXCEPTION 'cash_payment_in_future' USING ERRCODE='23514'; END IF;

    -- the drawer, under its custodian's lock (150)
    IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'cash_payment_custodian_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0));
    SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid
       AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_payment_no_shift' USING ERRCODE='23503'; END IF;
    pos := api._cash_shift_position(p_tenant, sid); ent := (pos->>'entity_id')::uuid;
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'cash_payment_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
    IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'cash_payment_currency_mismatch' USING ERRCODE='23514'; END IF;
    IF paid_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'cash_payment_before_last_event' USING ERRCODE='23514'; END IF;
    IF (q->>'amount')::numeric > api._cash_shift_lowest(p_tenant, sid, paid_at) THEN RAISE EXCEPTION 'cash_payment_not_enough_cash' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_voucher:'||p_tenant::text||':'||(q->>'evidence_id'), 0));
    IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.evidence_id = (q->>'evidence_id')::uuid AND x.cash_shift_id IS NOT NULL) THEN RAISE EXCEPTION 'cash_payment_voucher_used' USING ERRCODE='23505'; END IF;
    -- the same handing over under another voucher: this drawer, this supplier, this amount, this moment
    IF EXISTS (SELECT FROM pay.tender x JOIN fin.open_item_allocation o ON o.tenant_id = x.tenant_id AND o.tender_id = x.id WHERE x.tenant_id = p_tenant AND x.cash_shift_id = sid AND x.direction = 'OUTFLOW'
                  AND x.party_id = (q->>'party_id')::uuid AND x.amount = (q->>'amount')::numeric AND x.actual_at = paid_at) THEN
        RAISE EXCEPTION 'cash_payment_already_recorded' USING ERRCODE='23505'; END IF;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent AND f.state <> 'CLOSED' AND (paid_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'cash_payment_period_closed' USING ERRCODE='23514'; END IF;

    -- the bills. One that is owed at another shop and one that does not exist get one and the same answer
    SELECT format('allocations[%s]', e.n) INTO k FROM jsonb_array_elements(al) WITH ORDINALITY e(v, n) LEFT JOIN fin.open_item i ON i.tenant_id = p_tenant AND i.id = (e.v->>'open_item_id')::uuid
      LEFT JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = i.journal_line_id
     WHERE i.id IS NULL OR i.entity_id <> ent OR l.site_id IS DISTINCT FROM (q->>'site_id')::uuid OR l.business_id IS DISTINCT FROM (pos->>'business_id')::uuid ORDER BY e.n LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'supplier_payment_open_item_unknown' USING ERRCODE='23503', DETAIL=k; END IF;
    SELECT coalesce(sum((e->>'amount')::numeric), 0) INTO paid FROM jsonb_array_elements(al) e;
    rest := (q->>'amount')::numeric - paid;
    IF rest < 0 THEN RAISE EXCEPTION 'supplier_payment_exceeds_tender' USING ERRCODE='23514'; END IF;
    IF rest > 0 THEN                                                                 -- the supplier's advance at the drawer's shop (K-145 (5))
        b := jsonb_build_object('advance_account_id', api._account_role_at(p_tenant, ent, (pos->>'business_id')::uuid, 'SUPPLIER_ADVANCE', paid_at));
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.ledger_account:'||p_tenant::text||':'||(b->>'advance_account_id'), 0)); END IF;
    bills := api._plan_payment_allocations(p_tenant, ent, (q->>'party_id')::uuid, q->>'currency', paid_at, api._payment_allocation_list(al));
    clerks := api._bills_entered_by(p_tenant, ARRAY(SELECT (e->>'open_item_id')::uuid FROM jsonb_array_elements(al) e));
    plan := jsonb_build_object('entity_id', ent, 'business_id', pos->>'business_id', 'cash_shift_id', sid, 'basis', b);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('amount', q->>'amount', 'currency', q->>'currency', 'bills', bills, 'totals', jsonb_build_object('tender', q->>'amount', 'allocated', trim_scale(paid)::text, 'unallocated', trim_scale(rest)::text),
             'voucher_by', ev.registrar, 'bills_entered_by', to_jsonb(clerks),
             'effect_digest', api._payload_hash(jsonb_build_object('action', 'PaySupplierInCash', 'contract', 'k212.pay-supplier-in-cash.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan)));
END $$;

-- ---------------------------------------------------------------- 7. PaySupplierInCash
-- Result: result_id (the tender), command_receipt_id, audit_seq, replayed. The projection carries the request, the drawer, what each bill took, the advance and who approved.
-- Refusals, in this order: 23514 pay_supplier_in_cash_request_invalid (the frame), 23514 of the request (1); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED, HELD: tenant not ACTIVE; 42501 (an unknown
--   voucher, a voucher of another shop, no right at the shop); the stored result, or 23505; the plan's own (6); C1E01 (no approval of exactly this), 23514 payment_same_person (168), C1E03
--   and 055/056's own; then those of 151 and the 113 engine that the plan does not say.
CREATE FUNCTION api.pay_supplier_in_cash(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sh record; root uuid; w record; prior ops.command_receipt; plan jsonb; reqid uuid; who uuid; e record; out jsonb;
        at timestamptz; s bigint; res jsonb; tid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'pay_supplier_in_cash_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._supplier_in_cash_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: PaySupplierInCash acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'PaySupplierInCash', 'tenant_id', p_tenant, 'request', q));
    -- authority at the shop the voucher was registered at, which is the shop of the request; anything else is refused as authority, in the same words (as 167)
    PERFORM api._aud_context(p_tenant);
    SELECT r.id AS scope_id, r.site_id INTO sh FROM ops.artifact_provenance p JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE'
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'SUPPLIER_CASH_VOUCHER';
    IF sh.site_id IS DISTINCT FROM (q->>'site_id')::uuid THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sh.scope_id, 'PaySupplierInCash');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PaySupplierInCash');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.supplier_in_cash.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'PaySupplierInCash', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sh.scope_id THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'tender_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'PaySupplierInCash'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._supplier_in_cash_plan(p_tenant, q);                                 -- under its locks; what is wrong with the payment is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- whose drawer pays, who registered the voucher, who entered a bill: a vote of any of them does not count here (K-162 (3))
    reqid := api._payment_approval(p_tenant, root, 'PaySupplierInCash', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest',
               ARRAY[(q->>'custodian_id')::uuid, (plan->>'voucher_by')::uuid] || ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(plan->'bills_entered_by') x));
    SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] INTO who FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'PaySupplierInCash', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.tender',occ::text,h,w.actor_id,(q->>'actual_at')::timestamptz,at,'RECORDED');
    out := api._post_supplier_cash_payment(p_tenant, occ, w.actor_id, who, e.policy_version_id, q - 'allocations', q->'allocations', plan->'basis');
    PERFORM api._aud_context(p_tenant);
    tid := (out->>'tender_id')::uuid;
    res := (q - 'allocations') || (out - 'replayed') || jsonb_build_object('entity_id', plan->>'entity_id', 'business_id', plan->>'business_id', 'voucher_by', plan->>'voucher_by', 'bills_entered_by', plan->'bills_entered_by',
             'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'approved_by', who, 'policy_version_id', e.policy_version_id,
             'contract', 'k212.pay-supplier-in-cash.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PaySupplierInCash',p_idempotency_key,h,'RECORDED',w.actor_id,sh.scope_id,'k212.pay-supplier-in-cash.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sh.scope_id, w.actor_id, occ, 'PaySupplierInCash', 'pay.tender', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. ownership, grants, registry
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_supplier_in_cash_request','_supplier_in_cash_plan','pay_supplier_in_cash') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.pay_supplier_in_cash(text,uuid,jsonb,text) TO c10_app_writer;
REVOKE ALL ON FUNCTION ops.supplier_cash_voucher_schema(), ops.supplier_cash_voucher_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.supplier_cash_voucher_schema(), ops.supplier_cash_voucher_violation(bytea) TO c10_definer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PaySupplierInCash','MONETARY','pay_supplier_in_cash','257','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('PaySupplierInCash','MANDATORY','{pay_supplier_in_cash}','257',
     'B04 C-328 PaySupplierInCash r1 (Center K-155 (8), K-212): synthetic-only, a supplier''s bills paid in cash out of a cashier''s drawer, with its voucher and always with a second person');
