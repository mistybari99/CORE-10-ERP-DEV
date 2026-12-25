-- 186 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the slip of a return.
-- Sources: K-170 (3) as ruled (a paper for a return is an option, default not required), K-152 (3) and K-146 (2) (the pattern of a sheet), H-20.3. Requires 152, 175 and 183.
-- The option itself is in 187. Here is only the paper: what it says and how it is kept.
--
--   * the pair SALE_RETURN_SLIP / SALE_RETURN_INTENT on C/301 and C/299, authority key RegisterSaleReturnEvidence, at the SITE scope of the sale, synthetic only.
--   * the document, c268.sale-return-slip.synthetic.r1: ONE UTF-8 JSON object, 1 byte .. 64 KiB, exactly {schema, label, command, paper_no, request} and no member twice.
--     command is CancelOrder or AcceptReturn; request is that command's request without its evidence and its review. paper_no is the number written on the slip the customer signed.
--     So one slip proves one return, word for word.
-- K-3: replaces api.open_evidence_intent and api.register_evidence_artifact (152), each checked by hash first. A later migration that replaces them too starts from the bodies below.
-- Renumbering: the file name and the '186' in the registry rows. Tests: tests/b05-return-choices-postgres.mjs (receipt key b05_return_choices_postgres).

DO $check$ BEGIN
    IF to_regprocedure('ops.cash_count_sheet_schema()') IS NULL OR to_regprocedure('api._accept_return_request(jsonb)') IS NULL OR to_regprocedure('api._cancel_order_request(jsonb)') IS NULL OR to_regclass('com.price_draft') IS NULL THEN
        RAISE EXCEPTION '186 requires 152, 175, 179 and 183' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES ('api.open_evidence_intent','5cf91c09459866fb5ca72bd005ebf42b55cdbddfc4141982f721db2f3b7f658a'), ('api.register_evidence_artifact','6e515effc21cd15ebf2cefb03f93921ba0ae607ef80d8871ba4099ff8e2eed0b')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = (v.f || '(text,uuid,jsonb,text)')::regprocedure)) THEN
        RAISE EXCEPTION '186: an installed body of C/301 or C/299 differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the slip
CREATE FUNCTION ops.sale_return_slip_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','c268.sale-return-slip.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY slip of a return by a customer: a whole sale taken back or some of its goods (Center K-170 (3))',
        'kind','SALE_RETURN_SLIP','subject_kind','SALE_RETURN_INTENT','intent_kind','SALE_RETURN','target_key','sale_return',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterSaleReturnEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, command, paper_no, request}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- what a slip says, in the canonical form of its command, without evidence and review; NULL for a command that has no slip
CREATE FUNCTION api._return_slip_facts(p_command text, p_request jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE p_command WHEN 'CancelOrder' THEN api._cancel_order_request(p_request) WHEN 'AcceptReturn' THEN api._accept_return_request(p_request) END - 'evidence_id' - 'evidence_ids' - 'review_id'
$$;
-- NULL when the bytes are a valid r1 slip, else the first violated rule (no truncation, no repair)
CREATE FUNCTION ops.sale_return_slip_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; v text;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['command','label','paper_no','request','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('c268.sale-return-slip.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF d->'command' NOT IN (to_jsonb('CancelOrder'::text), to_jsonb('AcceptReturn'::text)) THEN RETURN 'command'; END IF;
    IF jsonb_typeof(d->'paper_no') IS DISTINCT FROM 'string' OR char_length(d->>'paper_no') NOT BETWEEN 1 AND 80 OR btrim(d->>'paper_no') <> d->>'paper_no' OR d->>'paper_no' ~ '[[:cntrl:]]' THEN RETURN 'paper_no'; END IF;
    IF jsonb_typeof(d->'request') IS DISTINCT FROM 'object' OR d->'request' ?| ARRAY['evidence_id','evidence_ids','review_id'] THEN RETURN 'request'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j->'request') x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    BEGIN PERFORM api._return_slip_facts(d->>'command', d->'request');
    EXCEPTION WHEN check_violation OR object_not_in_prerequisite_state THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; RETURN coalesce(nullif(v, ''), 'request'); END;
    RETURN NULL;
END $$;

-- the pair, added to every pair that stands (152 and 175 among them), as 175 did it: nothing that is there is written again by hand
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_sale_return_target CHECK (intent_kind <> 'SALE_RETURN' OR target_key = 'sale_return');
ALTER TABLE ops.artifact_typed_subject ADD COLUMN sale_return_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_sale_return FOREIGN KEY (tenant_id, sale_return_intent_id) REFERENCES ops.evidence_intent(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_sale_return ON ops.artifact_typed_subject (tenant_id, sale_return_intent_id) WHERE sale_return_intent_id IS NOT NULL;
DO $pair$ DECLARE intents text; pair text; wanted text; kinds text; subjects text; BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT intents FROM pg_constraint WHERE conrelid = 'ops.evidence_intent'::regclass AND conname = 'evidence_intent_intent_kind_check';
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT pair FROM pg_constraint WHERE conrelid = 'ops.artifact_provenance'::regclass AND conname = 'artifact_provenance_pair';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT wanted FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_provenance'::regclass AND a.attname = 'intent_kind';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT kinds FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_typed_subject'::regclass AND a.attname = 'subject_kind';
    -- every typed subject column there is, sale_return_intent_id the last of them
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) INTO STRICT subjects FROM pg_attribute a
     WHERE a.attrelid = 'ops.artifact_typed_subject'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attname NOT IN ('id','tenant_id','provenance_id');
    ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
    EXECUTE format('ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check CHECK ((%s) OR intent_kind = ''SALE_RETURN'')', intents);
    ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
    EXECUTE format('ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((%s) OR (kind = ''SALE_RETURN_SLIP'' AND subject_kind = ''SALE_RETURN_INTENT''))', pair);
    -- the slip's intent is a SALE_RETURN intent (the provenance FK binds tenant, scope, intent and kind)
    EXECUTE format('ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS (CASE WHEN subject_kind = ''SALE_RETURN_INTENT'' THEN ''SALE_RETURN'' ELSE %s END)', wanted);
    ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one CHECK (num_nonnulls(%s) = 1)', subjects);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS (CASE WHEN sale_return_intent_id IS NOT NULL THEN ''SALE_RETURN_INTENT'' ELSE %s END)', kinds);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS (coalesce(%s))', subjects);
END $pair$;

-- ---------------------------------------------------------------- 2. C/301 OpenEvidenceIntent: the 152 body + SALE_RETURN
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
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN') THEN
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
    -- 186: SALE_RETURN alone names a return of goods by a customer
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
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE','SALE_RETURN') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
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
    -- 186: goods come back where they were sold, at a current SITE scope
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

-- ---------------------------------------------------------------- 3. C/299 RegisterEvidenceArtifact: the 152 body + the return slip
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; bank boolean; cash boolean; sheet boolean; spent boolean; slip boolean; pk text; psk text;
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
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 136: the goods receipt note joins them; 147: the bank payment advice too; 152: the cash count sheet; 158: the stock sheet; 167: the expense voucher; 186: the return slip; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT'),
                                               ('STOCK_SHEET','STOCK_SHEET_INTENT'),
                                               ('EXPENSE_VOUCHER','EXPENSE_INTENT'),('SALE_RETURN_SLIP','SALE_RETURN_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE'; cash := q->>'kind' = 'CASH_COUNT_SHEET';
    sheet := q->>'kind' = 'STOCK_SHEET';
    spent := q->>'kind' = 'EXPENSE_VOUCHER'; slip := q->>'kind' = 'SALE_RETURN_SLIP';
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN bank THEN ops.bank_payment_advice_schema() WHEN cash THEN ops.cash_count_sheet_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN spent THEN ops.expense_voucher_schema() WHEN slip THEN ops.sale_return_slip_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN bank THEN 'BANK_PAYMENT' WHEN cash THEN 'CASH_COUNT' WHEN sheet THEN 'STOCK_SHEET' WHEN spent THEN 'EXPENSE' WHEN slip THEN 'SALE_RETURN' ELSE 'RULE_DEFINITION' END;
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
    IF NOT opening AND NOT note AND NOT bank AND NOT cash AND NOT sheet AND NOT spent AND NOT slip AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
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
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. ownership and registry
REVOKE ALL ON FUNCTION api._return_slip_facts(text, jsonb) FROM PUBLIC;
ALTER FUNCTION api._return_slip_facts(text, jsonb) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._return_slip_facts(text, jsonb) TO c10_definer;
REVOKE ALL ON FUNCTION ops.sale_return_slip_schema(), ops.sale_return_slip_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.sale_return_slip_schema(), ops.sale_return_slip_violation(bytea) TO c10_definer;
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterSaleReturnEvidence','NONMONETARY','register_evidence_artifact','186','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterSaleReturnEvidence','MANDATORY','{register_evidence_artifact}','186',
     'L2-sale return slip (Center K-170 (3)): C/299 SALE_RETURN_SLIP / SALE_RETURN_INTENT, synthetic-only c268.sale-return-slip.synthetic.r1');
