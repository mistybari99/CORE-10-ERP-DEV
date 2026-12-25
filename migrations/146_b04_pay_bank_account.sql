-- 146 (PROVISIONAL file number; the final number is set by the Integrator at the train; card W3 #179, lane L2, C10-PURCHASE): what a supplier payment from a
-- bank needs before it can be recorded: the bank account with its own ledger account, and the document of the bank. H-21.32 (slice 1), H-21.33 (4).
-- Sources: K-145 (3), (6); K-154 (6) (each bank account keeps its own ledger account; moving it stays HELD); 092 (pay.bank_account), 130 (account roles),
-- 132 (the evidence pair as the pattern), 137 (the payment engine).
--
-- What 146 opens, and only that:
--   * RegisterBankAccount, C-314 (K-161 (5); the Master names no command that makes a bank account; api.register_bank_account).
--     One row of pay.bank_account: legal entity, alias, currency, masked reference, ledger account. K-1 NONMONETARY SUPPORTED at birth, K-5 MANDATORY, authority
--     at the ENTITY scope.
--   * SECOND PERSON, an option that is ON (K-161 (5)): a wrong ledger account cannot be changed in r1. It goes through the 052 typed route as C-312 (130) does:
--     RequestAction carries the request without review_id at the tenant's scope, other people review it, and the person who asked calls with review_id = the
--     final APPROVE; what is done is exactly what was reviewed, once. Asked last, so that a wrong request is not sent to a reviewer. The option is read in one
--     place, api._bank_account_needs_review; nothing can turn it OFF yet: that needs the shared store of such options, which is for control.
--   * pay.bank_account loses its CHECK (false) and takes the ledger account: one bank account, one ledger account, and that one is new to the
--     books and gets no other use here: no journal line yet, no other bank account, no account role (in either order). That other writers of journals leave it
--     alone (an opening may name any asset account) is not checked in r1. So the bank account comes first and its opening
--     balance after it: an account that already carries one is refused as in use. A payment must credit the ledger account of its own bank account (foreign key).
--   * the pair BANK_PAYMENT_ADVICE / BANK_PAYMENT_INTENT on C/301 and C/299 (K-145 (6)), authority key RegisterBankPaymentEvidence, synthetic only.
--
-- The document, c261.bank-payment-advice.synthetic.r1: ONE UTF-8 JSON object, 1 byte .. 64 KiB, with exactly the members schema, label, bank_account_id,
--   external_ref, amount, currency and actual_at and no member twice. What it says is compared with the payment when that is recorded (147).
-- No account number in the bank account's row: masked_reference and account_alias each hold at most four digits, in the command and in the table (23514). The free
--   text of a document (label, source description) is not searched for one.
-- Still HELD: a bank account in another currency than the legal entity's base; another ledger account for a bank account; closing one.
-- Every other kind, pair, hold and message of C/301 and C/299 is the 139 text.
-- K-3: replaces api.open_evidence_intent and api.register_evidence_artifact (139), checked by hash first. A later migration that replaces them too (E5 and
--   after) starts from the bodies below. Adds one trigger to fin.account_role_assignment (130).
-- Renumbering: the file name and the '146' in the registry rows. Tests: tests/b04-pay-bank-command-postgres.mjs (receipt key b04_pbc_postgres).

DO $check$
BEGIN
    IF to_regclass('pay.bank_account') IS NULL OR to_regclass('fin.account_role_assignment') IS NULL OR to_regprocedure('ops.goods_receipt_note_schema()') IS NULL
       OR to_regprocedure('api._post_supplier_payment(uuid,uuid,uuid,jsonb,jsonb,jsonb)') IS NULL THEN
        RAISE EXCEPTION '146 requires 092, 130, 132 and 137' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pay.bank_account) OR EXISTS (SELECT FROM pay.tender) THEN
        RAISE EXCEPTION '146 expects no bank account and no tender (092 held them physically)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.open_evidence_intent(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '292da914a92d106ecdf77ad1894d94a169971e9a37d63676823f0ba2fb29d2de'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.register_evidence_artifact(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '27357800ece807bfcc64c335f684ee205e5d4b3b1708a094b727e9fec8ce6f85'
    THEN RAISE EXCEPTION 'the installed C/301 or C/299 body differs from the 139 body' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the bank account and its ledger account
ALTER TABLE pay.bank_account DROP CONSTRAINT bank_account_unadmitted,
    ADD COLUMN ledger_account_id uuid NOT NULL,
    ADD CONSTRAINT bank_account_reference_is_masked CHECK (masked_reference COLLATE "C" ~ '^[A-Za-z0-9* .-]{1,64}$' AND account_alias COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
        AND length(regexp_replace(masked_reference, '[^0-9]', '', 'g')) <= 4 AND length(regexp_replace(account_alias, '[^0-9]', '', 'g')) <= 4),
    ADD CONSTRAINT bank_account_ledger_account_id_fkey FOREIGN KEY (tenant_id, ledger_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT bank_account_own_ledger_account UNIQUE (tenant_id, ledger_account_id),
    ADD CONSTRAINT bank_account_with_ledger UNIQUE (tenant_id, id, ledger_account_id);
-- a payment credits the ledger account of its own bank account, whoever writes it
ALTER TABLE pay.tender ADD CONSTRAINT tender_credits_its_bank FOREIGN KEY (tenant_id, bank_account_id, bank_ledger_account_id)
    REFERENCES pay.bank_account(tenant_id, id, ledger_account_id) ON DELETE RESTRICT;
CREATE INDEX tender_bank_with_ledger_idx ON pay.tender(tenant_id, bank_account_id, bank_ledger_account_id);

-- the producer, and what ties a bank account to its ledger account below the command. Runs under the entity's role lock (130), which both writers take
-- exclusively, so an account cannot become a bank's and a role's at the same time.
CREATE FUNCTION pay.guard_bank_account_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: BANK_ACCOUNT_PRODUCER_ONLY: pay.bank_account is produced only by api.register_bank_account (RegisterBankAccount)' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||NEW.tenant_id::text||':'||NEW.entity_id::text, 0));
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.ledger_account_id AND a.entity_id = NEW.entity_id AND a.account_kind = 'ASSET'
                      AND (a.currency IS NULL OR a.currency = NEW.currency)) THEN
        RAISE EXCEPTION 'bank_account_ledger_account_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id = NEW.tenant_id AND x.account_id = NEW.ledger_account_id)
       OR EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id = NEW.tenant_id AND l.account_id = NEW.ledger_account_id) THEN
        RAISE EXCEPTION 'bank_account_ledger_account_in_use' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pay.bank_account FOR EACH ROW EXECUTE FUNCTION pay.guard_bank_account_insert();
CREATE FUNCTION pay.guard_role_not_a_bank() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM pay.bank_account b WHERE b.tenant_id = NEW.tenant_id AND b.ledger_account_id = NEW.account_id) THEN
        RAISE EXCEPTION 'account_role_account_is_a_bank' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_role_not_a_bank BEFORE INSERT ON fin.account_role_assignment FOR EACH ROW EXECUTE FUNCTION pay.guard_role_not_a_bank();
REVOKE ALL ON FUNCTION pay.guard_bank_account_insert(), pay.guard_role_not_a_bank() FROM PUBLIC;
GRANT INSERT ON pay.bank_account TO c10_definer;
DROP POLICY c10_definer_select ON pay.bank_account;
CREATE POLICY c10_definer_select ON pay.bank_account FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON pay.bank_account FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. RegisterBankAccount
-- the option of K-161 (5): ON for every legal entity until a store of options exists
CREATE FUNCTION api._bank_account_needs_review(p_tenant uuid, p_entity uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$ SELECT true $$;

-- Request: entity_id, account_alias, currency, masked_reference, ledger_account_id; optional review_id. Result: result_id (the bank account), command_receipt_id, audit_seq, replayed.
CREATE FUNCTION api.register_bank_account(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); uu text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
        q jsonb := p_request; ok boolean; h char(64); sc uuid; ent uuid; led uuid; w record; prior ops.command_receipt; acc record; at timestamptz; s bigint; res jsonb; k text;
        bid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); rv uuid; d pol.review_decision; r pol.action_request;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$';
    IF ok THEN
        ok := NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE e.key NOT IN ('entity_id','account_alias','currency','masked_reference','ledger_account_id','review_id') OR jsonb_typeof(e.value) <> 'string')
              AND (SELECT count(*) FROM jsonb_object_keys(q - 'review_id')) = 5 AND (NOT q ? 'review_id' OR (q->>'review_id') COLLATE "C" ~ uu)
              AND (q->>'entity_id') COLLATE "C" ~ uu AND (q->>'ledger_account_id') COLLATE "C" ~ uu
              AND (q->>'account_alias') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND (q->>'currency') COLLATE "C" ~ '^[A-Z]{3}$'
              AND (q->>'masked_reference') COLLATE "C" ~ '^[A-Za-z0-9* .-]{1,64}$';
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'bank_account_request_invalid' USING ERRCODE='23514'; END IF;
    FOREACH k IN ARRAY ARRAY['masked_reference','account_alias'] LOOP   -- at most four digits in each: neither may carry an account number
        IF length(regexp_replace(q->>k, '[^0-9]', '', 'g')) > 4 THEN RAISE EXCEPTION 'bank_account_reference_not_masked' USING ERRCODE='23514', DETAIL=k; END IF;
    END LOOP;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterBankAccount acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ent := (q->>'entity_id')::uuid; led := (q->>'ledger_account_id')::uuid; rv := (q->>'review_id')::uuid;
    h := api._payload_hash(jsonb_build_object('action','RegisterBankAccount','tenant_id',p_tenant,'request',q || jsonb_build_object('entity_id',ent,'ledger_account_id',led)
            || CASE WHEN rv IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('review_id',rv) END));
    -- the entity's current scope; an unknown or foreign entity is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    sc := api._entity_scope(p_tenant, ent);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RegisterBankAccount');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterBankAccount');
    IF rv IS NOT NULL THEN
        SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
        SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = 'RegisterBankAccount'
           AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, sc) c);
        IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'bank_account_review_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterBankAccount',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF coalesce(prior.result_projection->>'request_hash', prior.payload_hash::text)<>h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'bank_account_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='pay.bank_account'
               AND a.subject_id=(prior.result_projection->>'bank_account_id')::uuid AND a.action_key='RegisterBankAccount'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF rv IS NOT NULL THEN
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    -- the lock of the entity's account roles (130): an account becomes a bank's or a role's, never both
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));
    at := clock_timestamp();
    SELECT a.id, a.account_kind, a.currency, a.state, e.base_currency INTO acc FROM org.legal_entity e LEFT JOIN fin.account a ON a.tenant_id=e.tenant_id AND a.entity_id=e.id AND a.id=led
     WHERE e.tenant_id=p_tenant AND e.id=ent;
    IF q->>'currency' <> acc.base_currency THEN
        RAISE EXCEPTION 'HELD: BANK_ACCOUNT_CURRENCY_HELD: a bank account in another currency than the legal entity''s base needs the FX rate rule' USING ERRCODE='55000'; END IF;
    IF acc.id IS NULL THEN RAISE EXCEPTION 'account_unknown' USING ERRCODE='23503'; END IF;
    IF acc.state <> 'ACTIVE' THEN RAISE EXCEPTION 'bank_account_ledger_account_not_active' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=ent AND b.account_alias=q->>'account_alias') THEN
        RAISE EXCEPTION 'bank_account_alias_exists' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.ledger_account_id=led) THEN
        RAISE EXCEPTION 'bank_account_ledger_account_taken' USING ERRCODE='23505'; END IF;
    res := jsonb_build_object('bank_account_id', bid, 'entity_id', ent, 'account_alias', q->>'account_alias', 'currency', q->>'currency', 'masked_reference', q->>'masked_reference',
             'ledger_account_id', led, 'account_state', 'ACTIVE');
    -- the row first: its own guard judges the ledger account, and only a request that could be done is sent to a reviewer
    INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id)
      VALUES (bid,p_tenant,ent,q->>'account_alias',q->>'currency',q->>'masked_reference','ACTIVE',led);
    IF rv IS NULL AND api._bank_account_needs_review(p_tenant, ent) THEN
        RAISE EXCEPTION 'HELD: BANK_ACCOUNT_NEEDS_REVIEW: a new bank account is checked by another person; re-entry the same request reviewed by another person (review_id)'
            USING ERRCODE='55000'; END IF;
    IF rv IS NOT NULL THEN   -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
        SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, 'RegisterBankAccount', r.version, r.payload_hash::text,
            api._payload_hash(q - 'review_id')::text, ARRAY[bid], res || jsonb_build_object('request_hash', h), p_idempotency_key) x;
        occ := NULL;
    ELSE
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'pay.bank_account',bid::text,h,w.actor_id,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,'RegisterBankAccount',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'k154-bank-account.synthetic.r1',
            gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterBankAccount', 'pay.bank_account', bid, h);
    RETURN QUERY SELECT bid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- the current ENTITY scope of a legal entity with a current chain; NULL when it is unknown, foreign or without one
CREATE FUNCTION api._entity_scope(p_tenant uuid, p_entity uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id FROM iam.scope_registry r
     WHERE r.tenant_id = p_tenant AND r.scope_kind = 'ENTITY' AND r.entity_id = p_entity AND r.valid_from <= statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp() < r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id))
$$;
REVOKE ALL ON FUNCTION api.register_bank_account(text,uuid,jsonb,text), api._entity_scope(uuid,uuid), api._bank_account_needs_review(uuid,uuid) FROM PUBLIC;
ALTER FUNCTION api.register_bank_account(text,uuid,jsonb,text) OWNER TO c10_definer;
ALTER FUNCTION api._entity_scope(uuid,uuid) OWNER TO c10_definer;
ALTER FUNCTION api._bank_account_needs_review(uuid,uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.register_bank_account(text,uuid,jsonb,text) TO c10_definer, c10_app_writer;
GRANT EXECUTE ON FUNCTION api._entity_scope(uuid,uuid), api._bank_account_needs_review(uuid,uuid) TO c10_definer;

-- ---------------------------------------------------------------- 3. the pair descriptor and the format check
CREATE FUNCTION ops.bank_payment_advice_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','c261.bank-payment-advice.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY bank document of a payment (Center K-145 (6))',
        'kind','BANK_PAYMENT_ADVICE','subject_kind','BANK_PAYMENT_INTENT','intent_kind','BANK_PAYMENT','target_key','bank_payment',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterBankPaymentEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, bank_account_id, external_ref, amount, currency, actual_at}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- NULL when the bytes are a valid r1 advice, else the first violated rule (no truncation, no repair). The payment's own members have the C-261 form (137).
CREATE FUNCTION ops.bank_payment_advice_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; k uuid := '00000000-0000-4000-8000-000000000000'; v text;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['actual_at','amount','bank_account_id','currency','external_ref','label','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('c261.bank-payment-advice.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    BEGIN PERFORM api._bank_tender_request((d - 'schema' - 'label') || jsonb_build_object('party_id', k, 'evidence_id', k, 'direction', 'OUTFLOW'));
    EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; RETURN v; END;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 4. the pair in the evidence tables
ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check
    CHECK (intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','STOCK_SHEET','BANK_PAYMENT'));
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_bank_payment_target CHECK (intent_kind <> 'BANK_PAYMENT' OR target_key = 'bank_payment');
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
    ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),('RPT_SOURCE_MANIFEST','SERVER_DERIVED'),
    ('IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),
    ('STOCK_SHEET','STOCK_SHEET_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT')));
-- the pair's intent is a BANK_PAYMENT intent (the provenance FK binds tenant, scope, intent and kind)
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS
    (CASE WHEN subject_kind='RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' WHEN subject_kind='OPENING_IMPORT_INTENT' THEN 'OPENING_IMPORT'
          WHEN subject_kind='GOODS_RECEIPT_INTENT' THEN 'GOODS_RECEIPT' WHEN subject_kind='STOCK_SHEET_INTENT' THEN 'STOCK_SHEET' WHEN subject_kind='BANK_PAYMENT_INTENT' THEN 'BANK_PAYMENT'
          WHEN subject_kind='SERVER_DERIVED' THEN NULL ELSE subject_kind END);
ALTER TABLE ops.artifact_typed_subject ADD COLUMN bank_payment_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one
    CHECK (num_nonnulls(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id,goods_receipt_intent_id,stock_sheet_intent_id,bank_payment_intent_id)=1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' WHEN report_definition_id IS NOT NULL OR simulation_run_id IS NOT NULL THEN 'SERVER_DERIVED'
          WHEN opening_import_intent_id IS NOT NULL THEN 'OPENING_IMPORT_INTENT' WHEN goods_receipt_intent_id IS NOT NULL THEN 'GOODS_RECEIPT_INTENT'
          WHEN stock_sheet_intent_id IS NOT NULL THEN 'STOCK_SHEET_INTENT'
          WHEN bank_payment_intent_id IS NOT NULL THEN 'BANK_PAYMENT_INTENT' ELSE 'RULE_DEFINITION_INTENT' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS
    (coalesce(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id,goods_receipt_intent_id,stock_sheet_intent_id,bank_payment_intent_id));
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_bank_payment FOREIGN KEY (tenant_id,bank_payment_intent_id)
    REFERENCES ops.evidence_intent(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_bank_payment ON ops.artifact_typed_subject(tenant_id, bank_payment_intent_id) WHERE bank_payment_intent_id IS NOT NULL;

-- ---------------------------------------------------------------- 5. C/301 OpenEvidenceIntent: the 139 body + BANK_PAYMENT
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
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','STOCK_SHEET','BANK_PAYMENT') THEN
        RAISE EXCEPTION 'evidence_intent_kind_unknown' USING ERRCODE='23514'; END IF;
    IF (q->>'intent_kind') = 'OPENING_IMPORT' AND (q->>'target_key') <> 'opening_batch' THEN
        RAISE EXCEPTION 'evidence_intent_opening_target_invalid' USING ERRCODE='23514'; END IF;
    -- 132: GOODS_RECEIPT alone names the goods receipt
    IF (q->>'intent_kind') = 'GOODS_RECEIPT' AND (q->>'target_key') <> 'goods_receipt' THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_target_invalid' USING ERRCODE='23514'; END IF;
    -- 139: STOCK_SHEET alone names a stock sheet
    IF (q->>'intent_kind') = 'STOCK_SHEET' AND (q->>'target_key') <> 'stock_sheet' THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_target_invalid' USING ERRCODE='23514'; END IF;
    -- 146: BANK_PAYMENT alone names the bank payment
    IF (q->>'intent_kind') = 'BANK_PAYMENT' AND (q->>'target_key') <> 'bank_payment' THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_target_invalid' USING ERRCODE='23514'; END IF;
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref, the four HW1 families and (105) OPENING_IMPORT are consumed only inside a live synthetic
    -- isolation context (053 B-2, 065 HW1, 106 StageOpening r1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD
    -- before authority, like its consumer.
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','STOCK_SHEET','BANK_PAYMENT') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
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
    -- 132: a goods receipt is recorded where the goods arrive, at a current SITE scope
    IF (q->>'intent_kind') = 'GOODS_RECEIPT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_goods_receipt_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 139: a stock sheet is written where the stock is, at a current SITE scope
    IF (q->>'intent_kind') = 'STOCK_SHEET'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'SITE') THEN
        RAISE EXCEPTION 'evidence_intent_stock_sheet_scope_not_site' USING ERRCODE='23514'; END IF;
    -- 146: a bank payment belongs to the legal entity that holds the account, at a current ENTITY scope
    IF (q->>'intent_kind') = 'BANK_PAYMENT'
       AND NOT EXISTS (SELECT FROM iam.scope_chain(p_tenant, sc) c WHERE c.scope_id = sc AND c.scope_kind = 'ENTITY') THEN
        RAISE EXCEPTION 'evidence_intent_bank_payment_scope_not_entity' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- 6. C/299 RegisterEvidenceArtifact: the 139 body + the bank payment advice
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; sheet boolean; bank boolean; pk text; psk text;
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
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 132: the goods receipt note joins them; 139: the stock sheet; 146: the bank payment advice too; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('STOCK_SHEET','STOCK_SHEET_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; sheet := q->>'kind' = 'STOCK_SHEET'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE';
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN bank THEN ops.bank_payment_advice_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN sheet THEN 'STOCK_SHEET' WHEN bank THEN 'BANK_PAYMENT' ELSE 'RULE_DEFINITION' END;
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
        IF opening THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (c21.opening-source.synthetic.r1) is synthetic-only; a real opening source document stays HELD (RD-082 opening pair admitted synthetic-only, Control CORE10_Q_BATON_CONTROL_3 C3-08 D1)'
                USING ERRCODE='55000'; END IF;
        IF note THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact GOODS_RECEIPT_NOTE / GOODS_RECEIPT_INTENT (c25.goods-receipt-note.synthetic.r1) is synthetic-only (K-149 (3)); a real delivery note stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF sheet THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact STOCK_SHEET / STOCK_SHEET_INTENT (e5.stock-sheet.synthetic.r1) is synthetic-only (K-152 (3)); a real stock sheet stays HELD; re-entry its own admission at Operational Activation'
                USING ERRCODE='55000'; END IF;
        IF bank THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact BANK_PAYMENT_ADVICE / BANK_PAYMENT_INTENT (c261.bank-payment-advice.synthetic.r1) is synthetic-only (K-145 (6)); a real bank document stays HELD; re-entry its own admission at Operational Activation'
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
    ELSIF sheet THEN
        v := ops.stock_sheet_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'stock_sheet_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
    ELSIF bank THEN
        v := ops.bank_payment_advice_violation(b);
        IF v IS NOT NULL THEN RAISE EXCEPTION 'bank_payment_advice_invalid' USING ERRCODE='23514', DETAIL=v; END IF;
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
    IF NOT opening AND NOT note AND NOT sheet AND NOT bank AND (it.target_key IN ('APPROVAL','method_version_ref') OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: RegisterEvidenceArtifact for target %; %', it.target_key,
            coalesce(pol.typed_definition_admission(it.target_key), 'the 053 chain keeps its own evidence') USING ERRCODE='55000'; END IF;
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
    ELSIF sheet THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,stock_sheet_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSIF bank THEN
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,bank_payment_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. registry (K-1, K-5) and grants
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RegisterBankAccount','NONMONETARY','register_bank_account','146','SUPPORTED',false),
    ('RegisterBankPaymentEvidence','NONMONETARY','register_evidence_artifact','146','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RegisterBankAccount','MANDATORY','{register_bank_account}','146','B04 W3 (K-154 (6)): a bank account with its own ledger account, before any payment from it; synthetic-only'),
    ('RegisterBankPaymentEvidence','MANDATORY','{register_evidence_artifact}','146',
     'B04 W3 bank payment advice (Center K-145 (6)): C/299 BANK_PAYMENT_ADVICE / BANK_PAYMENT_INTENT, synthetic-only c261.bank-payment-advice.synthetic.r1');
REVOKE ALL ON FUNCTION ops.bank_payment_advice_schema(), ops.bank_payment_advice_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.bank_payment_advice_schema(), ops.bank_payment_advice_violation(bytea) TO c10_definer;
