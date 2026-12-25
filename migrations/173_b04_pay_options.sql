-- 173 (PROVISIONAL file number; the final number is set by the Integrator at the train; lane L2, C10-PURCHASE): four options of a business for purchase, payment and the drawer.
-- Sources: Center K-161 (5) (the second person of a new bank account), K-146 (4) and K-155 (4) (the limit of a cash difference), K-167 (9) (expenses of a paused shop), all
-- ruled; K-162 (1), K-176 (the one store of options, 165); H-21.34 (a choice that can go either way is an option with a default; an integrity control never is).
--
-- | option                              | kind   | where             | default | what it says                                                                          | loosens  |
-- | pay.bank_account_second_person      | switch | the legal entity  | on      | a new bank account is checked by another person                                       | off      |
-- | pay.cash_opening_difference_limit   | amount | entity, business  | 0       | an opening count that differs from the last one by more puts the drawer on hold       | a higher |
-- | pay.cash_closing_difference_limit   | amount | entity, business  | none    | a closing count that differs from what the drawer must hold by more waits for release | a higher |
-- | pay.expense_of_paused_shop          | switch | entity, business  | on      | a paused shop may have expenses                                                       | on       |
--
-- Every default is what the commands did before: no answer changes until somebody sets an option (C-321). One stored value does: a new drawer now says the opening limit it was judged by, 0.
-- Why two limits and not one: K-146 (4) speaks of one setting, and empty it means "every difference" when a drawer opens (K-155 (4)) and "no difference" when it closes. With one
--   number the store could not say which way loosens: a first number would tighten the closing and loosen the opening, without a second person. Two options have one direction each.
-- What no option changes: a difference reaches the books only by POST_DIFFERENCE with a second person, whatever its size (K-146 (4), K-155 (5)); every payment and every expense has one too.
-- What a limit lets pass, said plainly: short by 45 with limits of 50 (opening) and 20 (closing), a cashier can count the full sum at closing and 45 less at the next opening, and nobody is asked. The
--   difference still stands as an opening difference in that cashier's name, and raising the limit took a second person. And while a close waits, its cashier can open the next drawer, as 150 allows.
-- The option in force is the one after every change the command had to wait for: each reader asks twice, first to wait, then with the time after the wait. A limit is judged when the command runs, not at
--   the moment of the count, and it is written into the shift or its closing. A request that is repeated gets the stored answer.
-- An expense is judged by the shop's state at the time it was spent (org.site_state): a bill of the days before the pause can always be recorded. Taking an expense back (172) asks no option.
-- A shop whose business belongs to no legal entity today keeps the options of the last one, so its drawer can still be closed.
-- Lock order: the idempotency key, then the option lock of the entity (165, shared), then every other lock. The bank account asked its option last (147); it is asked first here, and the
--   refusal still comes last, so that a wrong request is not sent to a reviewer.
-- K-3: replaces api._bank_account_needs_review and api.register_bank_account (147), api.manage_cash_shift (152) and api._operating_expense_plan (167), each checked by hash first; the bodies are the
--   present ones with the lines marked 173 only. Renumbering: the file name and the '173' in the option rows. Tests: tests/b04-pay-options-postgres.mjs (receipt key b04_pop_postgres).

DO $check$ DECLARE f record; BEGIN
    IF to_regprocedure('api._option_on(uuid,uuid,uuid,text,timestamptz)') IS NULL OR to_regprocedure('api._option_number(uuid,uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '173 requires 165, the store of options' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('api._bank_account_needs_review(uuid,uuid)', '2fb8df147716589d768e113780faac103ca05619fad609a3924404bad7894f1c'),
        ('api.register_bank_account(text,uuid,jsonb,text)', 'b7ce12ae3e61de2976dba0a0b5b57390e9be23956ea98902b4de93c8f903f9ce'),
        ('api.manage_cash_shift(text,uuid,jsonb,text)', '6108115527ef7c7a3200f51119cf4f27b7ff8d1c5d91bf75d1f65159eada31e0'),
        ('api._operating_expense_plan(uuid,jsonb)', 'ba88a4b8a740e9f74c38eb029754833a09b73475159f9a94d92353972feed4bd')
        ) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL
           OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '173: the installed body of % differs from the one it extends', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the options
INSERT INTO pol.option_definition (option_key, value_kind, default_value, none_allowed, loosens, place, handler_migration, purpose) VALUES
    ('pay.bank_account_second_person','BOOL','true',false,'FALSE','ENTITY','173','A new bank account is checked by another person before it can be used (K-161 (5)).'),
    ('pay.cash_opening_difference_limit','AMOUNT','0',false,'HIGHER','BOTH','173','How much an opening count may differ from the last closing count before the drawer waits for another person (K-155 (4)).'),
    ('pay.cash_closing_difference_limit','AMOUNT',NULL,true,'HIGHER','BOTH','173','How much a closing count may differ from what the drawer must hold before the close waits for another person (K-146 (4)); none: it never waits.'),
    ('pay.expense_of_paused_shop','BOOL','true',false,'TRUE','BOTH','173','A paused shop may have running costs such as rent and power (K-167 (9)).');

-- ---------------------------------------------------------------- 2. the limit of a cash difference
-- p_action OPEN or CLOSE. NULL: no limit. The business and legal entity of the shop now, else the last ones it had.
CREATE FUNCTION api._cash_difference_limit(p_tenant uuid, p_site uuid, p_action text) RETURNS numeric
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE st record; k text := CASE p_action WHEN 'OPEN' THEN 'pay.cash_opening_difference_limit' WHEN 'CLOSE' THEN 'pay.cash_closing_difference_limit' END;
BEGIN
    SELECT be.entity_id, be.business_id INTO st FROM org.site x JOIN org.business_entity be ON be.tenant_id = x.tenant_id AND be.business_id = x.business_id AND lower(be.association_period) <= clock_timestamp()
     WHERE x.tenant_id = p_tenant AND x.id = p_site ORDER BY lower(be.association_period) DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'cash_shift_site_state' USING ERRCODE='23514'; END IF;
    PERFORM api._option_number(p_tenant, st.entity_id, st.business_id, k, clock_timestamp());   -- waits for a change; the time of the answer is taken after it
    RETURN api._option_number(p_tenant, st.entity_id, st.business_id, k, clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION api._cash_difference_limit(uuid,uuid,text) FROM PUBLIC;
ALTER FUNCTION api._cash_difference_limit(uuid,uuid,text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._cash_difference_limit(uuid,uuid,text) TO c10_definer;

-- ---------------------------------------------------------------- 3. RegisterBankAccount (C-314)
CREATE OR REPLACE FUNCTION api._bank_account_needs_review(p_tenant uuid, p_entity uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._option_on(p_tenant, p_entity, NULL, 'pay.bank_account_second_person', clock_timestamp());   -- waits for a change; the time of the answer is taken after it
    RETURN api._option_on(p_tenant, p_entity, NULL, 'pay.bank_account_second_person', clock_timestamp());
END $$;

CREATE OR REPLACE FUNCTION api.register_bank_account(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); uu text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
        q jsonb := p_request; ok boolean; h char(64); sc uuid; ent uuid; led uuid; w record; prior ops.command_receipt; acc record; at timestamptz; s bigint; res jsonb; k text;
        bid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); rv uuid; d pol.review_decision; r pol.action_request; /* 173 */ need boolean;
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
    need := rv IS NULL AND api._bank_account_needs_review(p_tenant, ent);           -- 173: the option, before any lock another command waits for
    -- the lock of the entity's account roles (124): an account becomes a bank's or a role's, never both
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
    IF need THEN   -- 173: asked above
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

-- ---------------------------------------------------------------- 4. ManageCashShift (C-201)
CREATE OR REPLACE FUNCTION api.manage_cash_shift(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); m jsonb; q jsonb; act text; h char(64); sh record; root uuid; w record; prior ops.command_receipt; plan jsonb; no uuid[]; reqid uuid; v record; e record;
        st record; basis jsonb := '{}'; /* 173 */ lim numeric; out jsonb; at timestamptz; s bigint; res jsonb; sid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'manage_cash_shift_request_invalid' USING ERRCODE='23514'; END IF;
    m := api._manage_cash_shift_request(p_request); q := m->'request'; act := q->>'action';
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ManageCashShift acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ManageCashShift', 'tenant_id', p_tenant) || m);
    -- authority at the site the sheet was registered at, which is the site of the request; anything else is refused as authority, in the same words
    -- (the DETAIL of 051 still tells a caller without the right that the sheet exists in this tenant, as in 137 and 145 to 149: K-164)
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO sh FROM api._cash_sheet_scope(p_tenant, (q->>'evidence_id')::uuid);
    IF sh.site_id IS DISTINCT FROM (q->>'site_id')::uuid THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sh.scope_id, 'ManageCashShift');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ManageCashShift');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_shift.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ManageCashShift', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sh.scope_id THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'cash_shift_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'ManageCashShift'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF act = 'POST_DIFFERENCE' THEN
        plan := api._cash_difference_plan(p_tenant, m);
        PERFORM api._aud_context(p_tenant);
        root := mdm._tenant_root(p_tenant);
        -- the custodian, who closed, who registered the sheet, who asks: a vote of any of them does not count here
        no := ARRAY[w.actor_id, (plan->>'custodian_id')::uuid, (plan->>'counted_by')::uuid, (plan->>'sheet_by')::uuid];
        reqid := api._approved_request_without(p_tenant, root, 'ManageCashShift', w.actor_id, plan->>'amount', plan->>'currency', plan->>'effect_digest', no);
        IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
        SELECT (array_agg(d.reviewer_id ORDER BY d.created_at DESC, d.id))[1] AS approver,
               bool_or(d.reviewer_id = ANY (no)) AS involved INTO v
          FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = reqid AND d.decision = 'APPROVE';
        IF v.involved IS NOT FALSE THEN RAISE EXCEPTION 'cash_shift_same_person' USING ERRCODE='23514', DETAIL='approval'; END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ManageCashShift', plan->>'amount', plan->>'currency', plan->>'effect_digest', reqid);
        PERFORM api._aud_context(p_tenant);
    ELSE
        IF act IN ('OPEN','CLOSE') THEN lim := api._cash_difference_limit(p_tenant, sh.site_id, act); END IF;   -- 173: the option, before the locks of the drawer
        PERFORM api._require_cash_sheet(p_tenant, (q->>'evidence_id')::uuid, 'ManageCashShift', q - 'evidence_id' || jsonb_build_object('cash_shift_id', m->'cash_shift_id'));
        IF act = 'OPEN' THEN
            IF w.actor_id <> (q->>'custodian_id')::uuid THEN RAISE EXCEPTION 'cash_shift_not_your_drawer' USING ERRCODE='23514'; END IF;
            SELECT be.entity_id, be.business_id INTO st FROM org.site x JOIN org.business_entity be ON be.tenant_id = x.tenant_id AND be.business_id = x.business_id AND be.association_period @> (q->>'actual_at')::timestamptz
             WHERE x.tenant_id = p_tenant AND x.id = sh.site_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'cash_shift_site_state' USING ERRCODE='23514'; END IF;
            basis := jsonb_build_object('cash_ledger_account_id', api._account_role_at(p_tenant, st.entity_id, st.business_id, 'CASH_ON_HAND', (q->>'actual_at')::timestamptz));
            -- a date before a change of the role would fix a shop on the account that the business has left
            IF basis->>'cash_ledger_account_id' <> api._account_role_at(p_tenant, st.entity_id, st.business_id, 'CASH_ON_HAND', clock_timestamp())::text THEN
                RAISE EXCEPTION 'cash_shift_account_changed' USING ERRCODE='23514'; END IF;
            PERFORM api._aud_context(p_tenant);
        ELSIF m->>'cash_shift_id' IS NOT NULL THEN basis := jsonb_build_object('cash_shift_id', m->>'cash_shift_id'); END IF;
        IF lim IS NOT NULL THEN basis := basis || jsonb_build_object('difference_limit', trim_scale(lim)::text); END IF;   -- 173: written into the shift or its closing
    END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.cash_shift',occ::text,h,w.actor_id,(q->>'actual_at')::timestamptz,at,'RECORDED');
    IF act = 'POST_DIFFERENCE' THEN
        out := api._post_cash_count_difference(p_tenant, occ, v.approver, e.policy_version_id, jsonb_build_object('cash_shift_id', m->>'cash_shift_id', 'evidence_id', q->>'evidence_id'),
                 jsonb_build_object('over_short_account_id', plan->>'over_short_account_id'));
    ELSE out := api._record_cash_shift_action(p_tenant, occ, w.actor_id, jsonb_strip_nulls(q), basis); END IF;
    PERFORM api._aud_context(p_tenant);
    sid := (out->>'cash_shift_id')::uuid;
    res := q || coalesce(plan, '{}'::jsonb) || (out - 'replayed') || jsonb_build_object('contract', 'c201.manage-cash-shift.synthetic.r1');
    IF act = 'POST_DIFFERENCE' THEN res := res || jsonb_build_object('enforcement_id', e.enforcement_id, 'approval_request_id', reqid, 'approved_by', v.approver, 'policy_version_id', e.policy_version_id); END IF;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ManageCashShift',p_idempotency_key,h,'RECORDED',w.actor_id,sh.scope_id,'c201.manage-cash-shift.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sh.scope_id, w.actor_id, occ, 'ManageCashShift', 'pay.cash_shift', sid, h);
    RETURN QUERY SELECT sid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. RecordOperatingExpense (C-318)
CREATE OR REPLACE FUNCTION api._operating_expense_plan(p_tenant uuid, p_q jsonb) RETURNS jsonb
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

    -- 173, K-167 (9): the shop was paused when the money was spent; asked before the locks of the expense
    IF org.site_state(p_tenant, (q->>'site_id')::uuid, spent_at) = 'PAUSED' THEN
        PERFORM api._option_on(p_tenant, st.entity_id, st.business_id, 'pay.expense_of_paused_shop', clock_timestamp());   -- waits for a change; the time of the answer is taken after it
        IF NOT api._option_on(p_tenant, st.entity_id, st.business_id, 'pay.expense_of_paused_shop', clock_timestamp()) THEN
            RAISE EXCEPTION 'expense_shop_paused' USING ERRCODE='23514'; END IF;
    END IF;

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
