-- 167 (PROVISIONAL file number; the final number is set by the Integrator at the train; card K-139, lane L2, C10-PURCHASE): RecordOperatingExpense r1, a shop's
-- running cost: rent, power, transport, petty cash.
-- Sources: Center K-139 (ruled YES: a table fin.expense_voucher and this command; Dr expense / Cr cash, bank, payable or owner suspense through
-- api._post_native_journal, with business and site; also the cash-out command of K-155 (8)); K-145 (4) (voucher, second person), K-161 (1), (7); C-260 speaks of a
-- "separate cash expense action"; 144 (tender, open item), 147 (bank account and document), 150 to 152 (the drawer, its commands, the evidence pair as the pattern).
--
-- What 167 opens, and only that:
--   * C-318 RecordOperatingExpense (K-167 (1); api.record_operating_expense), authority at the shop's SITE scope, K-1 MONETARY SUPPORTED at birth, K-5 MANDATORY.
--   * the pair EXPENSE_VOUCHER / EXPENSE_INTENT on C/301 and C/299, authority key RegisterExpenseEvidence, SITE scope, synthetic only.
--   * the account role OWNER_SUSPENSE: a LIABILITY account of its own: what the business owes its owner for costs paid out of their own pocket.
--
-- One call, one voucher, one expense, one transaction. paid_from says where the money came from:
--   CASH     Cr the drawer's cash account. The tender stands on the running shift of custodian_id at this shop, so the drawer must hold that much less.
--   BANK     Cr the bank account's own ledger account. The tender carries the bank's reference, once, and the bank's own document (147) says the same payment.
--   PAYABLE  Cr SUPPLIER_PAYABLE. Nothing is paid yet: party_id is owed the amount from due_date (the expense's own UTC date when none is given), and C-261 or a cash
--            payment pays it later like a supplier's bill.
--   OWNER    Cr OWNER_SUSPENSE. Giving the money back to the owner is a later card.
-- Request: site_id, expense_account_id, amount, currency, actual_at, paid_from, description, evidence_id; party_id (who got the money; required with PAYABLE);
--   CASH: custodian_id. BANK: bank_account_id, external_ref, bank_evidence_id. PAYABLE: due_date (optional). A field of another source is refused.
-- The voucher, c10.expense-voucher.synthetic.r1: ONE UTF-8 JSON object, 1 byte .. 64 KiB, exactly {schema, label, request} and no member twice; request is the command's
--   request without evidence_id. One voucher proves one expense, word for word: the same words registered a second time, under another intent or label, prove nothing new
--   (request_digest, once per workspace). Two expenses that are really equal differ in their moment or their description.
--
-- Rules:
--   * SECOND PERSON, always (056 route at the workspace's root, as for every payment, K-161 (7)). A vote of the person who asks, of the one who registered the
--     voucher or the bank's document, or of the cashier whose drawer pays does not count. A lower limit for petty cash needs the store of options (K-162 (1)).
--   * the expense account is an ACTIVE EXPENSE account of the shop's legal entity without an account role: cost of goods, waste, count differences and
--     over/short are written by their own engines only, and a cost typed in by hand would hide what those say. The other way too: an account that carries an expense
--     never gets a role. An account that had a role once stays refused here.
--   * cash leaves only the drawer of a cashier who is a current member. The drawer of a suspended cashier is counted and moved by another person (K-161 (9)), not spent.
--   * a tender of an expense pays no bill (guard on fin.open_item_allocation), and cannot be committed without its voucher (a deferred foreign key).
--   * what is wrong with the request, its papers, its accounts, its drawer or its period is said before anybody is asked to approve it.
--   * a PAUSED shop may still have expenses, because its rent and power go on: an option, allowed by default (K-167 (9)); until the store of options (K-162 (1)) exists the default is what holds. A closed shop has no current scope, so nobody has the right there.
-- Still HELD: another currency than the legal entity's base; tax on an expense (its own card with B04 tax); one voucher over several accounts or shops; taking an expense
--   back, and paying the owner back (both later cards, with a second person); real vouchers.
-- Changes pay.tender: a tender of an expense names its expense account and may have no party. Stops when the rule of 151 is not the installed one, so a later
--   branch that widened it (cash from a customer) is never narrowed unseen.
-- K-3: replaces api.open_evidence_intent and api.register_evidence_artifact (158) and api.set_account_role (152), each checked by hash first.
-- Renumbering: the file name and the '167' in the registry rows. Tests: tests/b04-pay-expense-postgres.mjs (receipt key b04_pex_postgres).

DO $check$
BEGIN
    IF to_regprocedure('api._cash_shift_lowest(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('ops.cash_count_sheet_schema()') IS NULL OR to_regprocedure('ops.stock_sheet_schema()') IS NULL
       OR to_regprocedure('api._approved_request_without(uuid,uuid,text,uuid,text,text,text,uuid[])') IS NULL OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '167 requires 124, 144, 147, 150 to 152 and 158' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES ('api.open_evidence_intent(text,uuid,jsonb,text)','ac73acaf9c77bd9473a071e0e5d02c068cc380a1d97f1f8a6457ef7484ce921c'), ('api.register_evidence_artifact(text,uuid,jsonb,text)','4d3a51cde71f56ede1562001423746a7a8de433bd528871fc2c2c6ecd7b91a9a'), ('api.set_account_role(text,uuid,jsonb,text)','662540df2fb446072eaa0f5a4de8b448d5f5017ba8d5ced00aebde7f24b544d1')) v(f, h)
                WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = v.f::regprocedure)) THEN
        RAISE EXCEPTION '167: an installed body of C/301, C/299 or C-312 differs from the one it extends' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(string_agg(pg_get_constraintdef(c.oid), '|' ORDER BY c.conname),'UTF8')),'hex') FROM pg_constraint c
         WHERE c.conrelid IN ('pay.tender'::regclass, 'fin.account_role_assignment'::regclass) AND c.conname IN ('tender_facts_of_one_source','ara_role_known')) IS DISTINCT FROM '664147ef0898084f8e5c74081757d67d111142e0cf55544b8bd7862faf27b4b4' THEN
        RAISE EXCEPTION '167: the tender or account role rule differs from the one it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the role of the owner's account
ALTER TABLE fin.account_role_assignment DROP CONSTRAINT ara_role_known;
ALTER TABLE fin.account_role_assignment ADD CONSTRAINT ara_role_known CHECK (role_key IN ('INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE',
        'STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE','SUPPLIER_ADVANCE','CASH_OVER_SHORT','CASH_ON_HAND','OWNER_SUSPENSE'));
CREATE OR REPLACE FUNCTION api.set_account_role(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        own text[] := ARRAY['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY','CASH_ON_HAND','OWNER_SUSPENSE'];
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; escope uuid; ent uuid; biz uuid; rk text; acct uuid;
        kinds text[]; acc record; ef timestamptz; at timestamptz; exp bigint; prev fin.account_role_assignment; mk uuid; s bigint; res jsonb;
        aid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); d pol.review_decision; r pol.action_request; rv uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ent := (q->>'entity_id')::uuid;
    -- the entity's current ENTITY scope with a current chain; an unknown or foreign entity is refused as authority (no oracle)
    SELECT r.id INTO escope FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='ENTITY' AND r.entity_id=ent
       AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id));
    IF escope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, escope, 'SetAccountRole');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetAccountRole');
    -- fields (23514); an absent and a null business_id are one request, account_id must be said, also when it is null
    ok := NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('entity_id','business_id','role_key','account_id','expected_revision','effective_from','review_id'))
          AND (NOT q ? 'business_id' OR jsonb_typeof(q->'business_id') = 'null' OR (jsonb_typeof(q->'business_id') = 'string' AND (q->>'business_id') COLLATE "C" ~ uu))
          AND (NOT q ? 'review_id' OR jsonb_typeof(q->'review_id') = 'null' OR (jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'role_key') = 'string'
          AND q ? 'account_id' AND (jsonb_typeof(q->'account_id') = 'null' OR (jsonb_typeof(q->'account_id') = 'string' AND (q->>'account_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN ef := NULL; END;
    IF ef IS NULL OR NOT isfinite(ef) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    biz := (q->>'business_id')::uuid; rk := q->>'role_key'; acct := (q->>'account_id')::uuid; exp := (q->>'expected_revision')::bigint;
    rv := (q->>'review_id')::uuid;
    kinds := CASE WHEN rk IN ('INVENTORY','SUPPLIER_ADVANCE','CASH_ON_HAND') THEN ARRAY['ASSET'] WHEN rk IN ('GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OWNER_SUSPENSE') THEN ARRAY['LIABILITY']
                  WHEN rk = 'OPENING_EQUITY' THEN ARRAY['EQUITY'] WHEN rk IN ('COST_OF_GOODS','STOCK_WASTE','STOCK_COUNT_DIFFERENCE') THEN ARRAY['EXPENSE']
                  WHEN rk = 'CASH_OVER_SHORT' THEN ARRAY['EXPENSE','INCOME'] END;
    IF kinds IS NULL THEN RAISE EXCEPTION 'account_role_unknown' USING ERRCODE='23514'; END IF;
    IF acct IS NULL AND biz IS NULL THEN RAISE EXCEPTION 'account_role_default_needs_account' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','SetAccountRole','tenant_id',p_tenant,'entity_id',ent,'business_id',biz,'role_key',rk,'account_id',acct,
            'expected_revision',exp,'effective_from',api._instant(ef)) || CASE WHEN rv IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('review_id',rv) END);
    IF rv IS NOT NULL THEN
        SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
        SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = 'SetAccountRole'
           AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, escope) c);
        IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'account_role_review_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetAccountRole',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF coalesce(prior.result_projection->>'request_hash', prior.payload_hash::text) <> h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='fin.account_role_assignment' AND a.subject_id=x.id
                AND a.action_key='SetAccountRole'), true
          FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF rv IS NOT NULL THEN
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: account roles are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    -- one writer at a time per entity (the own-account rule reads every role of it); the clock is read after the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM fin.account_role_assignment x
     WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NOT DISTINCT FROM biz AND x.role_key=rk ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'account_role_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef > at + interval '366 days' OR ef < at - (CASE WHEN prev.id IS NULL AND biz IS NULL THEN interval '5 seconds' ELSE interval '0' END) THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    IF prev.id IS NOT NULL AND ef <= prev.effective_from THEN RAISE EXCEPTION 'effective_time_not_after_previous_revision' USING ERRCODE='23514'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=biz AND be.entity_id=ent
                                       AND be.association_period @> ef) THEN
        RAISE EXCEPTION 'account_role_business_not_of_entity' USING ERRCODE='23514'; END IF;
    IF acct IS NULL THEN
        IF prev.account_id IS NULL THEN RAISE EXCEPTION 'account_role_nothing_to_clear' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT a.id, a.account_kind, a.currency, a.state, e.base_currency INTO acc FROM fin.account a
          JOIN org.legal_entity e ON e.tenant_id=a.tenant_id AND e.id=a.entity_id
         WHERE a.tenant_id=p_tenant AND a.id=acct AND a.entity_id=ent;
        IF acc.id IS NULL THEN RAISE EXCEPTION 'account_unknown' USING ERRCODE='23503'; END IF;
        IF acc.state <> 'ACTIVE' THEN RAISE EXCEPTION 'account_role_account_not_active' USING ERRCODE='23514'; END IF;
        IF acc.account_kind <> ALL (kinds) THEN RAISE EXCEPTION 'account_role_account_kind' USING ERRCODE='23514', DETAIL=array_to_string(kinds, ','); END IF;
        IF acc.currency IS NOT NULL AND acc.currency <> acc.base_currency THEN RAISE EXCEPTION 'account_role_account_currency' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.account_id=acct AND x.role_key<>rk
                   AND (rk = ANY (own) OR x.role_key = ANY (own))) THEN
            RAISE EXCEPTION 'account_role_account_has_another_role' USING ERRCODE='23514'; END IF;
    END IF;
    -- a change of what is already there needs another person (asked last, so that a wrong request is not sent to a reviewer first)
    IF rv IS NULL AND (prev.id IS NOT NULL OR (biz IS NOT NULL AND EXISTS (SELECT FROM fin.account_role_assignment x
        WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NULL AND x.role_key=rk))) THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_CHANGE_NEEDS_REVIEW: this role already has an account here; re-entry the same request reviewed by another person (review_id)'
            USING ERRCODE='55000', DETAIL=rk; END IF;
    res := jsonb_build_object('assignment_id', aid, 'revision', exp + 1);
    IF rv IS NOT NULL THEN   -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
        SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, 'SetAccountRole', r.version, r.payload_hash::text,
            api._payload_hash(q - 'review_id')::text, ARRAY[aid], res || jsonb_build_object('request_hash', h), p_idempotency_key) x;
        occ := NULL;
    ELSE
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'fin.account_role_assignment',aid::text,h,w.actor_id,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,'SetAccountRole',p_idempotency_key,h,'RECORDED',w.actor_id,escope,'k149-account-role.synthetic.r1',
            gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    END IF;
    INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
        predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (aid,p_tenant,1,at,at,ent,biz,rk,acct,exp+1,ef,prev.id,rcp,mk);
    s := api._append_audit(p_tenant, escope, w.actor_id, occ, 'SetAccountRole', 'fin.account_role_assignment', aid, h);
    RETURN QUERY SELECT aid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 2. storage
-- a tender of an expense names the expense account; only such a tender may leave the party open
ALTER TABLE pay.tender DROP CONSTRAINT tender_facts_of_one_source,
    ADD COLUMN expense_account_id uuid,
    ADD CONSTRAINT tender_expense_account_id_fkey FOREIGN KEY (tenant_id, expense_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT tender_expense_out_only CHECK (expense_account_id IS NULL OR (direction = 'OUTFLOW' AND amount > 0)),
    ADD CONSTRAINT tender_facts_of_one_source CHECK (CASE
        WHEN bank_account_id IS NOT NULL THEN kind = 'MANUAL_BANK' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, external_ref, evidence_id, bank_ledger_account_id) = 5 AND num_nonnulls(cash_shift_id, actor_id, approver_id) = 0
        WHEN cash_shift_id IS NOT NULL THEN kind = 'MANUAL_CASH' AND basis_digest IS NOT NULL AND num_nonnulls(party_id, expense_account_id) >= 1
             AND num_nonnulls(direction, actual_at, evidence_id, actor_id, approver_id) = 5 AND num_nonnulls(external_ref, bank_ledger_account_id) = 0
        ELSE kind NOT IN ('MANUAL_BANK','MANUAL_CASH') AND num_nonnulls(party_id, direction, actual_at, external_ref, evidence_id, bank_ledger_account_id, actor_id, approver_id, expense_account_id) = 0 END);
CREATE INDEX tender_expense_account_id_idx ON pay.tender(tenant_id, expense_account_id);

CREATE TABLE fin.expense_voucher (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (updated_at = created_at),
    occurrence_id uuid NOT NULL,
    business_id uuid NOT NULL,
    site_id uuid NOT NULL,
    paid_from text NOT NULL,
    expense_account_id uuid NOT NULL,
    credit_account_id uuid NOT NULL,
    party_id uuid,                                                          -- who got the money, or is owed it
    amount numeric(38,8) NOT NULL CHECK (amount > 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
    evidence_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    approver_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    journal_id uuid NOT NULL,
    tender_id uuid,
    open_item_id uuid,
    request_digest char(64) NOT NULL CHECK (request_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),   -- the words of the voucher: the canonical request without evidence_id
    basis_digest char(64) NOT NULL CHECK (basis_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT expense_voucher_other_approver CHECK (approver_id <> actor_id),
    CONSTRAINT expense_voucher_of_one_source CHECK (CASE paid_from WHEN 'CASH' THEN tender_id IS NOT NULL AND open_item_id IS NULL WHEN 'BANK' THEN tender_id IS NOT NULL AND open_item_id IS NULL
                                                         WHEN 'PAYABLE' THEN tender_id IS NULL AND num_nonnulls(open_item_id, party_id) = 2 WHEN 'OWNER' THEN num_nonnulls(tender_id, open_item_id) = 0 ELSE false END),
    UNIQUE (tenant_id, id),
    CONSTRAINT expense_voucher_occurrence_once UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT expense_voucher_evidence_once UNIQUE (tenant_id, evidence_id),
    CONSTRAINT expense_voucher_request_once UNIQUE (tenant_id, request_digest),
    CONSTRAINT expense_voucher_journal_once UNIQUE (tenant_id, journal_id),
    CONSTRAINT expense_voucher_tender_once UNIQUE (tenant_id, tender_id),
    CONSTRAINT expense_voucher_tender_account UNIQUE (tenant_id, tender_id, expense_account_id),
    CONSTRAINT expense_voucher_open_item_once UNIQUE (tenant_id, open_item_id),
    CONSTRAINT expense_voucher_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_business_id_fkey FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_site_id_fkey FOREIGN KEY (tenant_id, site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_expense_account_id_fkey FOREIGN KEY (tenant_id, expense_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_credit_account_id_fkey FOREIGN KEY (tenant_id, credit_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_party_id_fkey FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_evidence_id_fkey FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_journal_id_fkey FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_tender_id_fkey FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT expense_voucher_open_item_id_fkey FOREIGN KEY (tenant_id, open_item_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT
);
-- the tender of an expense has its voucher, over the same account, when the transaction ends; a tender without an expense account is not asked (MATCH SIMPLE)
ALTER TABLE pay.tender ADD CONSTRAINT tender_expense_has_voucher FOREIGN KEY (tenant_id, id, expense_account_id) REFERENCES fin.expense_voucher(tenant_id, tender_id, expense_account_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX tender_expense_has_voucher_idx ON pay.tender(tenant_id, id, expense_account_id);
CREATE INDEX expense_voucher_business_id_idx ON fin.expense_voucher(tenant_id, business_id);
CREATE INDEX expense_voucher_site_id_idx ON fin.expense_voucher(tenant_id, site_id);
CREATE INDEX expense_voucher_expense_account_id_idx ON fin.expense_voucher(tenant_id, expense_account_id);
CREATE INDEX expense_voucher_credit_account_id_idx ON fin.expense_voucher(tenant_id, credit_account_id);
CREATE INDEX expense_voucher_party_id_idx ON fin.expense_voucher(tenant_id, party_id);
CREATE INDEX expense_voucher_actor_id_idx ON fin.expense_voucher(actor_id);
CREATE INDEX expense_voucher_approver_id_idx ON fin.expense_voucher(approver_id);

-- the voucher against what it says was written, whoever writes it: one journal of two lines, and the tender or the payable of exactly this amount
CREATE FUNCTION fin.check_expense_voucher() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM ops.artifact_provenance p WHERE p.tenant_id = NEW.tenant_id AND p.artifact_id = NEW.evidence_id AND p.kind = 'EXPENSE_VOUCHER') THEN
        RAISE EXCEPTION 'expense_voucher_evidence_mismatch' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = NEW.tenant_id AND j.id = NEW.journal_id AND j.occurrence_id = NEW.occurrence_id AND j.posted_at = NEW.actual_at AND j.effect_slot = 'fin.expense'
                      AND (SELECT count(*) = 2 AND count(*) FILTER (WHERE l.account_id = NEW.expense_account_id AND l.debit_base = NEW.amount) = 1
                              AND count(*) FILTER (WHERE l.account_id = NEW.credit_account_id AND l.credit_base = NEW.amount) = 1
                              AND bool_and(l.business_id = NEW.business_id AND l.site_id = NEW.site_id AND l.currency = NEW.currency)
                             FROM fin.journal_line l WHERE l.tenant_id = j.tenant_id AND l.journal_id = j.id)) THEN
        RAISE EXCEPTION 'expense_voucher_journal_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.tender_id IS NOT NULL AND NOT EXISTS (SELECT FROM pay.tender t LEFT JOIN pay.cash_shift s ON s.tenant_id = t.tenant_id AND s.id = t.cash_shift_id
                     WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.occurrence_id = NEW.occurrence_id AND t.expense_account_id = NEW.expense_account_id AND t.amount = NEW.amount
                       AND t.currency = NEW.currency AND t.actual_at = NEW.actual_at AND t.party_id IS NOT DISTINCT FROM NEW.party_id
                       AND CASE NEW.paid_from WHEN 'CASH' THEN s.site_id = NEW.site_id AND s.cash_ledger_account_id = NEW.credit_account_id AND t.evidence_id = NEW.evidence_id
                                              ELSE t.bank_ledger_account_id = NEW.credit_account_id END) THEN
        RAISE EXCEPTION 'expense_voucher_tender_mismatch' USING ERRCODE='23514'; END IF;
    IF NEW.open_item_id IS NOT NULL AND NOT EXISTS (SELECT FROM fin.open_item i JOIN fin.journal_line l ON l.tenant_id = i.tenant_id AND l.id = i.journal_line_id
                     WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.open_item_id AND i.party_id = NEW.party_id AND i.original_amount = NEW.amount AND l.journal_id = NEW.journal_id AND l.credit_base > 0) THEN
        RAISE EXCEPTION 'expense_voucher_open_item_mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
-- an account that carries an expense gets no role, and the tender of an expense pays no bill
CREATE FUNCTION fin.guard_role_not_an_expense() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM fin.expense_voucher v WHERE v.tenant_id = NEW.tenant_id AND v.expense_account_id = NEW.account_id) THEN
        RAISE EXCEPTION 'account_role_account_has_expenses' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_role_not_an_expense BEFORE INSERT ON fin.account_role_assignment FOR EACH ROW EXECUTE FUNCTION fin.guard_role_not_an_expense();
CREATE FUNCTION fin.guard_allocation_not_an_expense() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM pay.tender t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.tender_id AND t.expense_account_id IS NOT NULL) THEN
        RAISE EXCEPTION 'open_item_allocation_of_an_expense' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_allocation_not_an_expense BEFORE INSERT ON fin.open_item_allocation FOR EACH ROW EXECUTE FUNCTION fin.guard_allocation_not_an_expense();
REVOKE ALL ON FUNCTION fin.check_expense_voucher(), fin.guard_role_not_an_expense(), fin.guard_allocation_not_an_expense() FROM PUBLIC;
CREATE TRIGGER a_guard_b04_producer BEFORE INSERT ON fin.expense_voucher FOR EACH ROW EXECUTE FUNCTION pay.guard_w3_payment_writer_insert('S3', '');
CREATE TRIGGER check_expense_voucher BEFORE INSERT ON fin.expense_voucher FOR EACH ROW EXECUTE FUNCTION fin.check_expense_voucher();
CREATE TRIGGER preserve_b04_expense_voucher_history BEFORE UPDATE OR DELETE OR TRUNCATE ON fin.expense_voucher FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE fin.expense_voucher ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fin.expense_voucher FROM PUBLIC;
GRANT SELECT, INSERT ON fin.expense_voucher TO c10_definer;
CREATE POLICY c10_definer_select ON fin.expense_voucher FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON fin.expense_voucher FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 3. the request, in one canonical form (pure: it reads no table)
-- Refusal: 23514 expense_request_invalid (DETAIL the first field that is wrong, or that belongs to another source).
CREATE FUNCTION api._operating_expense_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; src text; bad text; due date;
BEGIN
    IF q IS NULL OR jsonb_typeof(q) <> 'object' THEN bad := 'request';
    ELSIF jsonb_typeof(q->'paid_from') IS DISTINCT FROM 'string' OR q->>'paid_from' NOT IN ('CASH','BANK','PAYABLE','OWNER') THEN bad := 'paid_from';
    ELSE
        src := q->>'paid_from';
        IF q->'party_id' = 'null'::jsonb THEN q := q - 'party_id'; END IF;
        IF src = 'PAYABLE' AND q->'due_date' = 'null'::jsonb THEN q := q - 'due_date'; END IF;
        SELECT k INTO bad FROM jsonb_object_keys(q) k WHERE k <> ALL (ARRAY['site_id','expense_account_id','amount','currency','actual_at','paid_from','description','evidence_id','party_id']
            || CASE src WHEN 'CASH' THEN ARRAY['custodian_id'] WHEN 'BANK' THEN ARRAY['bank_account_id','external_ref','bank_evidence_id'] WHEN 'PAYABLE' THEN ARRAY['due_date'] ELSE ARRAY[]::text[] END) ORDER BY k COLLATE "C" LIMIT 1;
        IF bad IS NOT NULL THEN bad := bad || ': not of this request';
        ELSE SELECT x.fault INTO bad FROM (SELECT f.n, api._w4_field_fault(q, f.k, f.kind) AS fault FROM (VALUES (1,'site_id','uuid',''),(2,'expense_account_id','uuid',''),(3,'amount','amount',''),(4,'currency','currency',''),
                 (5,'actual_at','instant',''),(6,'description','text',''),(7,'evidence_id','uuid',''),(8,'custodian_id','uuid','CASH'),(9,'bank_account_id','uuid','BANK'),(10,'external_ref','key','BANK'),
                 (11,'bank_evidence_id','uuid','BANK')) f(n, k, kind, src) WHERE f.src IN ('', q->>'paid_from')) x WHERE x.fault IS NOT NULL ORDER BY x.n LIMIT 1;
        END IF;
        IF bad IS NULL AND (src = 'PAYABLE' OR q ? 'party_id') THEN bad := api._w3_field_fault(q, 'party_id', 'uuid'); END IF;
        IF bad IS NULL AND ((q->>'description') <> btrim(q->>'description') OR char_length(q->>'description') > 200 OR (q->>'description') COLLATE "C" ~ '[[:cntrl:]]'
            -- something to read, and no sign that turns the order of the letters round
            OR (q->>'description') COLLATE "C" ~ '[\u200e\u200f\u202a-\u202e\u2066-\u2069]' OR (q->>'description') COLLATE "C" !~ '[^\u0020\u00a0\u00ad\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]') THEN bad := 'description'; END IF;
        IF bad IS NULL AND q ? 'due_date' THEN
            IF jsonb_typeof(q->'due_date') <> 'string' OR (q->>'due_date') COLLATE "C" !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' THEN bad := 'due_date';
            ELSE BEGIN due := (q->>'due_date')::date; EXCEPTION WHEN data_exception THEN bad := 'due_date'; END; END IF;
            IF bad IS NULL AND due < ((q->>'actual_at')::timestamptz AT TIME ZONE 'UTC')::date THEN bad := 'due_date: before the expense'; END IF;
        END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'expense_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    RETURN jsonb_build_object('site_id', lower(q->>'site_id'), 'expense_account_id', lower(q->>'expense_account_id'), 'amount', trim_scale((q->>'amount')::numeric)::text, 'currency', q->>'currency',
             'actual_at', api._w4_instant((q->>'actual_at')::timestamptz), 'paid_from', src, 'description', q->>'description', 'party_id', lower(q->>'party_id'), 'evidence_id', lower(q->>'evidence_id'))
        || CASE src WHEN 'CASH' THEN jsonb_build_object('custodian_id', lower(q->>'custodian_id'))
                    WHEN 'BANK' THEN jsonb_build_object('bank_account_id', lower(q->>'bank_account_id'), 'external_ref', q->>'external_ref', 'bank_evidence_id', lower(q->>'bank_evidence_id'))
                    WHEN 'PAYABLE' THEN jsonb_build_object('due_date', coalesce(due, ((q->>'actual_at')::timestamptz AT TIME ZONE 'UTC')::date)) ELSE '{}'::jsonb END;
END $$;

-- ---------------------------------------------------------------- 4. the voucher
CREATE FUNCTION ops.expense_voucher_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','c10.expense-voucher.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY voucher of an operating expense (Center K-139)',
        'kind','EXPENSE_VOUCHER','subject_kind','EXPENSE_INTENT','intent_kind','EXPENSE','target_key','operating_expense',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterExpenseEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, request}; sha256(bytes) = expected_content_hash = intent target_digest',
        'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
-- NULL when the bytes are a valid r1 voucher, else the first violated rule (no truncation, no repair)
CREATE FUNCTION ops.expense_voucher_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; v text;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['label','request','schema'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('c10.expense-voucher.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF jsonb_typeof(d->'request') IS DISTINCT FROM 'object' OR d->'request' ? 'evidence_id' THEN RETURN 'request'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j->'request') x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    BEGIN PERFORM api._operating_expense_request(d->'request' || '{"evidence_id":"00000000-0000-4000-8000-000000000000"}'::jsonb);
    EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; RETURN v; END;
    RETURN NULL;
END $$;

ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check
    CHECK (intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE'));
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_expense_target CHECK (intent_kind <> 'EXPENSE' OR target_key = 'operating_expense');
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
    ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),('RPT_SOURCE_MANIFEST','SERVER_DERIVED'),
    ('IMPACT_PREVIEW_EVIDENCE','SERVER_DERIVED'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),
    ('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT'),('STOCK_SHEET','STOCK_SHEET_INTENT'),('EXPENSE_VOUCHER','EXPENSE_INTENT')));
-- the pair's intent is an EXPENSE intent (the provenance FK binds tenant, scope, intent and kind)
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS
    (CASE WHEN subject_kind='RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' WHEN subject_kind='OPENING_IMPORT_INTENT' THEN 'OPENING_IMPORT'
          WHEN subject_kind='GOODS_RECEIPT_INTENT' THEN 'GOODS_RECEIPT' WHEN subject_kind='BANK_PAYMENT_INTENT' THEN 'BANK_PAYMENT'
          WHEN subject_kind='CASH_COUNT_INTENT' THEN 'CASH_COUNT' WHEN subject_kind='STOCK_SHEET_INTENT' THEN 'STOCK_SHEET'
          WHEN subject_kind='EXPENSE_INTENT' THEN 'EXPENSE' WHEN subject_kind='SERVER_DERIVED' THEN NULL ELSE subject_kind END);
ALTER TABLE ops.artifact_typed_subject ADD COLUMN expense_intent_id uuid;
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one
    CHECK (num_nonnulls(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id,goods_receipt_intent_id,
                        bank_payment_intent_id,cash_count_intent_id,stock_sheet_intent_id,expense_intent_id)=1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' WHEN report_definition_id IS NOT NULL OR simulation_run_id IS NOT NULL THEN 'SERVER_DERIVED'
          WHEN opening_import_intent_id IS NOT NULL THEN 'OPENING_IMPORT_INTENT' WHEN goods_receipt_intent_id IS NOT NULL THEN 'GOODS_RECEIPT_INTENT'
          WHEN bank_payment_intent_id IS NOT NULL THEN 'BANK_PAYMENT_INTENT' WHEN cash_count_intent_id IS NOT NULL THEN 'CASH_COUNT_INTENT'
          WHEN stock_sheet_intent_id IS NOT NULL THEN 'STOCK_SHEET_INTENT' WHEN expense_intent_id IS NOT NULL THEN 'EXPENSE_INTENT' ELSE 'RULE_DEFINITION_INTENT' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS
    (coalesce(capability_blueprint_id,rule_definition_intent_id,report_definition_id,simulation_run_id,opening_import_intent_id,goods_receipt_intent_id,
              bank_payment_intent_id,cash_count_intent_id,stock_sheet_intent_id,expense_intent_id));
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_expense FOREIGN KEY (tenant_id,expense_intent_id)
    REFERENCES ops.evidence_intent(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_expense ON ops.artifact_typed_subject(tenant_id, expense_intent_id) WHERE expense_intent_id IS NOT NULL;

-- ---------------------------------------------------------------- 5. C/301 OpenEvidenceIntent: the 158 body + EXPENSE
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
    IF (q->>'intent_kind') NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE') THEN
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
    -- every RULE_DEFINITION target except the two 053 families and the B04 S1 chart family (account_definition_ref, 067) goes through the
    -- single admission point (pol.typed_definition_admission)
    IF (q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') NOT IN ('APPROVAL','method_version_ref','account_definition_ref')
       AND pol.typed_definition_admission(q->>'target_key') IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: OpenEvidenceIntent RULE_DEFINITION target %; %; MC04 combined ruling 2026-12-11 s5.2 (B03-PRE-B04-E2-TR)',
            q->>'target_key', pol.typed_definition_admission(q->>'target_key') USING ERRCODE='55000'; END IF;
    -- CAPABILITY_BLUEPRINT, method_version_ref, the four HW1 families and (105) OPENING_IMPORT are consumed only inside a live synthetic
    -- isolation context (053 B-2, 065 HW1, 106 StageOpening r1); outside it an intent would be a dead end (MC04 1yIAjyfw A5), so it is HELD
    -- before authority, like its consumer.
    IF ((q->>'intent_kind') IN ('CAPABILITY_BLUEPRINT','OPENING_IMPORT','GOODS_RECEIPT','BANK_PAYMENT','CASH_COUNT','STOCK_SHEET','EXPENSE') OR ((q->>'intent_kind') = 'RULE_DEFINITION' AND (q->>'target_key') <> 'APPROVAL'))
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

-- ---------------------------------------------------------------- 6. C/299 RegisterEvidenceArtifact: the 158 body + the expense voucher
CREATE OR REPLACE FUNCTION api.register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; ps jsonb; opening boolean; note boolean; bank boolean; cash boolean; sheet boolean; spent boolean; pk text; psk text;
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
    -- 105: the RD-082 opening pair joins the RULE_DEFINITION pair; 136: the goods receipt note joins them; 147: the bank payment advice too; 152: the cash count sheet; 158: the stock sheet; 167: the expense voucher; PARTY_CONSENT_EVIDENCE / PARTY and every other subject keep this hold
    IF (q->>'kind', q->>'subject_kind') NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),
                                               ('GOODS_RECEIPT_NOTE','GOODS_RECEIPT_INTENT'),('BANK_PAYMENT_ADVICE','BANK_PAYMENT_INTENT'),('CASH_COUNT_SHEET','CASH_COUNT_INTENT'),
                                               ('STOCK_SHEET','STOCK_SHEET_INTENT'),
                                               ('EXPENSE_VOUCHER','EXPENSE_INTENT')) THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: RegisterEvidenceArtifact % / %; re-entry MC04 19:53 Q-1(c): RD-082 held-contract admission listing only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT and PARTY_CONSENT_EVIDENCE / PARTY on the versioned 0.24r addendum; every other subject 55000 before writes',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    opening := q->>'kind' = 'OPENING_SOURCE_DOCUMENT'; note := q->>'kind' = 'GOODS_RECEIPT_NOTE'; bank := q->>'kind' = 'BANK_PAYMENT_ADVICE'; cash := q->>'kind' = 'CASH_COUNT_SHEET';
    sheet := q->>'kind' = 'STOCK_SHEET';
    spent := q->>'kind' = 'EXPENSE_VOUCHER';
    ps := CASE WHEN opening THEN ops.opening_source_schema() WHEN note THEN ops.goods_receipt_note_schema() WHEN bank THEN ops.bank_payment_advice_schema() WHEN cash THEN ops.cash_count_sheet_schema() WHEN sheet THEN ops.stock_sheet_schema() WHEN spent THEN ops.expense_voucher_schema() ELSE ops.rule_definition_pair_schema() END;
    pk := ps->>'kind'; psk := ps->>'subject_kind'; act := ps->>'authority_action';
    ik := CASE WHEN opening THEN 'OPENING_IMPORT' WHEN note THEN 'GOODS_RECEIPT' WHEN bank THEN 'BANK_PAYMENT' WHEN cash THEN 'CASH_COUNT' WHEN sheet THEN 'STOCK_SHEET' WHEN spent THEN 'EXPENSE' ELSE 'RULE_DEFINITION' END;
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
    IF NOT opening AND NOT note AND NOT bank AND NOT cash AND NOT sheet AND NOT spent AND it.target_key <> 'method_version_ref' AND (it.target_key = 'APPROVAL' OR pol.typed_definition_admission(it.target_key) IS NOT NULL) THEN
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
    ELSE
        INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,rule_definition_intent_id) VALUES (gen_random_uuid(),p_tenant,prov,it.id);
    END IF;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.evidence_artifact', aid, h::char(64));
    RETURN QUERY SELECT aid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. the plan: what another person approves, and everything that would refuse the posting
-- p_q: the canonical request. Result: {entity_id, business_id, site_id, credit_account_id, cash_shift_id, voucher_by, bank_document_by, amount, currency, effect_digest}.
-- Refusals, in this order: 23503 expense_site_unknown; 55000 HELD: EXPENSE_CURRENCY_HELD; 23514 expense_in_future, expense_amount_not_enforceable, expense_period_closed;
--   23503 expense_evidence_unknown, 23514 expense_evidence_mismatch (DETAIL the first field that differs), 23505 expense_voucher_used (this voucher, or the same words under another one); 23503 expense_party_unknown;
--   23514 expense_account_invalid, expense_account_has_role; then
--   CASH: 23503 expense_custodian_unknown, expense_no_shift; 23514 expense_shift_state, expense_before_last_event, expense_not_enough_cash.
--   BANK: 23503 expense_bank_account_unknown, expense_bank_evidence_unknown, 23514 expense_bank_evidence_mismatch (DETAIL the fields), 23505 expense_bank_reference_used.
--   PAYABLE, OWNER: 55000 HELD: ACCOUNT_ROLE_UNASSIGNED (124). Last: 23514 expense_credit_account_invalid (not ACTIVE, or of another legal entity).
-- Lock order: the words of the voucher, the custodian (150), the account roles (shared; as POST_DIFFERENCE of 152), then the bank account (148).
CREATE FUNCTION api._operating_expense_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_q; src text := p_q->>'paid_from'; spent_at timestamptz := (p_q->>'actual_at')::timestamptz; st record; ev record; doc jsonb; k text; acc record;
        credit uuid; sid uuid; pos jsonb; ba record; bank_by uuid; t jsonb; nobody uuid := '00000000-0000-4000-8000-000000000000'; plan jsonb; words text := api._payload_hash(p_q - 'evidence_id');
BEGIN
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    SELECT x.business_id, le.id AS entity_id, le.base_currency INTO st FROM org.site x
      JOIN org.business_entity be ON be.tenant_id = x.tenant_id AND be.business_id = x.business_id AND be.association_period @> spent_at
      JOIN org.legal_entity le ON le.tenant_id = be.tenant_id AND le.id = be.entity_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'site_id')::uuid AND x.effective_from <= spent_at;
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_site_unknown' USING ERRCODE='23503'; END IF;
    IF st.base_currency <> q->>'currency' THEN
        RAISE EXCEPTION 'HELD: EXPENSE_CURRENCY_HELD: an expense is recorded in the base currency of the shop''s legal entity only; re-entry the exchange rate rule' USING ERRCODE='55000'; END IF;
    IF spent_at > clock_timestamp() THEN RAISE EXCEPTION 'expense_in_future' USING ERRCODE='23514'; END IF;
    IF (q->>'amount') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'expense_amount_not_enforceable' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = st.entity_id AND f.state <> 'CLOSED' AND (spent_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on) THEN
        RAISE EXCEPTION 'expense_period_closed' USING ERRCODE='23514'; END IF;

    -- the voucher, registered at this shop, says the same expense and proves no other one
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_voucher:'||p_tenant::text||':'||words, 0));
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb AS doc, p.origin_actor_id AS registrar INTO ev FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
      JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE' AND r.site_id = (q->>'site_id')::uuid
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'EXPENSE_VOUCHER';
    IF NOT FOUND THEN RAISE EXCEPTION 'expense_evidence_unknown' USING ERRCODE='23503'; END IF;
    doc := api._operating_expense_request(ev.doc->'request' || jsonb_build_object('evidence_id', q->'evidence_id'));
    SELECT x INTO k FROM jsonb_object_keys(doc || q) x WHERE doc->x IS DISTINCT FROM q->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'expense_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF EXISTS (SELECT FROM fin.expense_voucher v WHERE v.tenant_id = p_tenant AND (v.request_digest = words OR v.evidence_id = (q->>'evidence_id')::uuid)) THEN RAISE EXCEPTION 'expense_voucher_used' USING ERRCODE='23505'; END IF;
    IF q->>'party_id' IS NOT NULL AND NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = (q->>'party_id')::uuid AND p.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'expense_party_unknown' USING ERRCODE='23503'; END IF;

    IF src = 'CASH' THEN PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(q->>'custodian_id'), 0)); END IF;
    -- the expense account; under the role lock, so that it does not get a role meanwhile
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('fin.account_role:'||p_tenant::text||':'||st.entity_id::text, 0));
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = (q->>'expense_account_id')::uuid AND a.entity_id = st.entity_id AND a.account_kind = 'EXPENSE' AND a.state = 'ACTIVE'
                      AND (a.currency IS NULL OR a.currency = st.base_currency)) THEN
        RAISE EXCEPTION 'expense_account_invalid' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id = p_tenant AND x.account_id = (q->>'expense_account_id')::uuid) THEN
        RAISE EXCEPTION 'expense_account_has_role' USING ERRCODE='23514'; END IF;

    -- where the money came from
    IF src = 'CASH' THEN                                                             -- under the custodian's lock, taken above
        IF NOT api._w4_current_member(p_tenant, (q->>'custodian_id')::uuid) THEN RAISE EXCEPTION 'expense_custodian_unknown' USING ERRCODE='23503'; END IF;
        SELECT s.id INTO sid FROM pay.cash_shift s WHERE s.tenant_id = p_tenant AND s.site_id = (q->>'site_id')::uuid AND s.custodian_id = (q->>'custodian_id')::uuid
           AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = s.id AND e.kind = 'CLOSE');
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_no_shift' USING ERRCODE='23503'; END IF;
        pos := api._cash_shift_position(p_tenant, sid);
        IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'expense_shift_state' USING ERRCODE='23514', DETAIL=pos->>'state'; END IF;
        IF spent_at < (pos->>'frozen_until')::timestamptz THEN RAISE EXCEPTION 'expense_before_last_event' USING ERRCODE='23514'; END IF;
        IF (q->>'amount')::numeric > api._cash_shift_lowest(p_tenant, sid, spent_at) THEN RAISE EXCEPTION 'expense_not_enough_cash' USING ERRCODE='23514'; END IF;
        credit := (pos->>'cash_ledger_account_id')::uuid;
    ELSIF src = 'BANK' THEN
        SELECT b.id, b.ledger_account_id INTO ba FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (q->>'bank_account_id')::uuid AND b.entity_id = st.entity_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_bank_account_unknown' USING ERRCODE='23503'; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.bank_account:'||p_tenant::text||':'||ba.id::text, 0));
        SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, p.origin_actor_id INTO doc, bank_by FROM ops.artifact_provenance p JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
          JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'ENTITY' AND r.entity_id = st.entity_id
         WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'bank_evidence_id')::uuid AND p.kind = 'BANK_PAYMENT_ADVICE';
        IF NOT FOUND THEN RAISE EXCEPTION 'expense_bank_evidence_unknown' USING ERRCODE='23503'; END IF;
        doc := api._bank_tender_request((doc - 'schema' - 'label') || jsonb_build_object('party_id', nobody, 'evidence_id', nobody, 'direction', 'OUTFLOW')) - 'party_id' - 'evidence_id' - 'direction';
        SELECT string_agg(e.key, ',' ORDER BY e.key) INTO k FROM jsonb_each(doc) e WHERE q->e.key IS DISTINCT FROM e.value;
        IF k IS NOT NULL THEN RAISE EXCEPTION 'expense_bank_evidence_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
        IF EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id = p_tenant AND x.bank_account_id = ba.id AND x.external_ref = q->>'external_ref') THEN
            RAISE EXCEPTION 'expense_bank_reference_used' USING ERRCODE='23505'; END IF;
        credit := ba.ledger_account_id;
    ELSE credit := api._account_role_at(p_tenant, st.entity_id, st.business_id, CASE src WHEN 'PAYABLE' THEN 'SUPPLIER_PAYABLE' ELSE 'OWNER_SUSPENSE' END, spent_at); END IF;
    IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = credit AND a.entity_id = st.entity_id AND a.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'expense_credit_account_invalid' USING ERRCODE='23514'; END IF;
    plan := jsonb_build_object('entity_id', st.entity_id, 'business_id', st.business_id, 'site_id', q->'site_id', 'credit_account_id', credit, 'cash_shift_id', sid);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN plan || jsonb_build_object('voucher_by', ev.registrar, 'bank_document_by', bank_by, 'amount', q->>'amount', 'currency', q->>'currency',
             'request_digest', words, 'effect_digest', api._payload_hash(jsonb_build_object('action', 'RecordOperatingExpense', 'contract', 'c318.record-operating-expense.synthetic.r1', 'tenant_id', p_tenant, 'request', q, 'plan', plan)));
END $$;

-- ---------------------------------------------------------------- 8. RecordOperatingExpense
-- Result: result_id (the voucher), command_receipt_id, audit_seq, replayed. The projection carries the request, journal_id, tender_id, cash_shift_id, open_item_id and who approved.
-- Refusals, in this order: 23514 record_operating_expense_request_invalid (the frame), 23514 expense_request_invalid (DETAIL the field); 55000 HELD: SYNTHETIC_CONTEXT_REQUIRED,
--   HELD: tenant not ACTIVE; 42501 (an unknown voucher, a voucher of another shop, no right at the shop); the stored result, or 23505; the plan's own (7);
--   C1E01 (no approval of exactly this), 23514 expense_same_person, C1E03 and 055/056's own; then the 113 engine's own.
CREATE FUNCTION api.record_operating_expense(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb; src text; h char(64); sh record; root uuid; w record; prior ops.command_receipt;
        plan jsonb; no uuid[]; reqid uuid; v record; e record; spent_at timestamptz; at timestamptz; s bigint; res jsonb; jid uuid; tid uuid; oid uuid; vid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_operating_expense_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._operating_expense_request(p_request); src := q->>'paid_from'; spent_at := (q->>'actual_at')::timestamptz;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordOperatingExpense acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordOperatingExpense', 'tenant_id', p_tenant, 'request', q));
    -- authority at the shop the voucher was registered at, which is the shop of the request; anything else is refused as authority, in the same words; only 051's DETAIL
    -- still differs when the voucher exists (K-164 (8), one correction for all these commands)
    PERFORM api._aud_context(p_tenant);
    SELECT r.id AS scope_id, r.site_id INTO sh FROM ops.artifact_provenance p JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id AND r.scope_kind = 'SITE'
     WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'EXPENSE_VOUCHER';
    IF sh.site_id IS DISTINCT FROM (q->>'site_id')::uuid THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sh.scope_id, 'RecordOperatingExpense');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordOperatingExpense');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.expense_voucher.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordOperatingExpense', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sh.scope_id THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'expense_voucher_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'RecordOperatingExpense'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._operating_expense_plan(p_tenant, q);                                -- under its locks; what is wrong with the expense is said before the approval is asked
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    -- who asks, who registered the voucher or the bank's document, whose drawer pays: a vote of any of them does not count here
    no := array_remove(ARRAY[w.actor_id, (plan->>'voucher_by')::uuid, (plan->>'bank_document_by')::uuid, (q->>'custodian_id')::uuid], NULL);
    reqid := api._approved_request_without(p_tenant, root, 'RecordOperatingExpense', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] AS approver, bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
      FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
    IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'expense_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordOperatingExpense', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'fin.expense_voucher',occ::text,h,w.actor_id,spent_at,at,'RECORDED');
    jid := api._post_native_journal(p_tenant, (plan->>'entity_id')::uuid, occ, 'FIN_JOURNAL', 'fin.expense', e.policy_version_id, spent_at,
             api._w3_two_lines(q->>'expense_account_id', plan->>'credit_account_id', plan->>'business_id', q->>'site_id', q->>'amount', q->>'currency'), NULL);
    PERFORM api._aud_context(p_tenant);
    PERFORM set_config('c10.w3_payment_writer', '1', true);
    IF src IN ('CASH','BANK') THEN
        tid := gen_random_uuid();
        INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id,direction,actual_at,evidence_id,expense_account_id,basis_digest,
                                cash_shift_id,actor_id,approver_id,bank_account_id,external_ref,bank_ledger_account_id)
          SELECT tid,p_tenant,1,at,at,occ,'pay.tender',(q->>'amount')::numeric,q->>'currency',CASE src WHEN 'CASH' THEN 'MANUAL_CASH' ELSE 'MANUAL_BANK' END,(q->>'party_id')::uuid,'OUTFLOW',spent_at,
                 (CASE src WHEN 'CASH' THEN q->>'evidence_id' ELSE q->>'bank_evidence_id' END)::uuid,(q->>'expense_account_id')::uuid,plan->>'effect_digest',(plan->>'cash_shift_id')::uuid,
                 CASE src WHEN 'CASH' THEN w.actor_id END,CASE src WHEN 'CASH' THEN v.approver END,(q->>'bank_account_id')::uuid,q->>'external_ref',CASE src WHEN 'BANK' THEN (plan->>'credit_account_id')::uuid END;
    ELSIF src = 'PAYABLE' THEN
        oid := gen_random_uuid();
        INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
          SELECT oid,p_tenant,1,at,at,(plan->>'entity_id')::uuid,(q->>'party_id')::uuid,x.id,(q->>'due_date')::date,x.transaction_amount,x.currency,'OPEN'
            FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = jid AND x.credit_base > 0;
    END IF;
    INSERT INTO fin.expense_voucher (id,tenant_id,version,created_at,updated_at,occurrence_id,business_id,site_id,paid_from,expense_account_id,credit_account_id,party_id,amount,currency,actual_at,description,
                                     evidence_id,actor_id,approver_id,journal_id,tender_id,open_item_id,request_digest,basis_digest)
      VALUES (vid,p_tenant,1,at,at,occ,(plan->>'business_id')::uuid,(q->>'site_id')::uuid,src,(q->>'expense_account_id')::uuid,(plan->>'credit_account_id')::uuid,(q->>'party_id')::uuid,(q->>'amount')::numeric,q->>'currency',spent_at,
              q->>'description',(q->>'evidence_id')::uuid,w.actor_id,v.approver,jid,tid,oid,plan->>'request_digest',plan->>'effect_digest');
    PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    res := q || plan || jsonb_build_object('expense_voucher_id', vid, 'journal_id', jid, 'tender_id', tid, 'open_item_id', oid, 'state', 'RECORDED', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid,
             'approved_by', v.approver, 'policy_version_id', e.policy_version_id, 'contract', 'c318.record-operating-expense.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordOperatingExpense',p_idempotency_key,h,'RECORDED',w.actor_id,sh.scope_id,'c318.record-operating-expense.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sh.scope_id, w.actor_id, occ, 'RecordOperatingExpense', 'fin.expense_voucher', vid, h);
    RETURN QUERY SELECT vid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. ownership: the helpers are private
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('_operating_expense_request','_operating_expense_plan','record_operating_expense') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION api.record_operating_expense(text,uuid,jsonb,text) TO c10_app_writer;
REVOKE ALL ON FUNCTION ops.expense_voucher_schema(), ops.expense_voucher_violation(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.expense_voucher_schema(), ops.expense_voucher_violation(bytea) TO c10_definer;

-- ---------------------------------------------------------------- 10. registry: new keys, SUPPORTED at birth, then K-5
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RecordOperatingExpense','MONETARY','record_operating_expense','167','SUPPORTED',false),
    ('RegisterExpenseEvidence','NONMONETARY','register_evidence_artifact','167','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordOperatingExpense','MANDATORY','{record_operating_expense}','167',
     'B04 RecordOperatingExpense r1 (Center K-139): synthetic-only operating expense of a shop, paid from a drawer or a bank account, owed, or paid by the owner, with its voucher and a second person'),
    ('RegisterExpenseEvidence','MANDATORY','{register_evidence_artifact}','167',
     'B04 expense voucher (Center K-139): C/299 EXPENSE_VOUCHER / EXPENSE_INTENT, synthetic-only c10.expense-voucher.synthetic.r1');
