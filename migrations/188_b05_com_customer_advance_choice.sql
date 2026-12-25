-- 188 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): what a customer's advance is, and the choice to take one.
-- Sources: Master C-260 and C-202 (C10-DETAIL-SALES-001 customer collection and allocation), K-149 (1) (account roles, 124), H-20.3, H-21.2 (a), H-21.34. Requires 173 to 187.
--   * An advance is money a customer left with a shop that no sale has used yet. The business owes it. It stands as an open item of the customer, on the credit line of
--     the journal 'pay.customer_advance' of the cash that brought it. Such a slot is how every reader tells an advance from a supplier's bill.
--   * CUSTOMER_ADVANCE, a LIABILITY account for itself alone like every other balance-sheet role. Not named: taking an advance is HELD (ACCOUNT_ROLE_UNASSIGNED).
--   * customer_advance_allowed, default yes: nothing of the business is risked by it, and without the account none can be taken. With no, no new advance is taken; one that
--     is there can still be used and given back.
--   * a supplier's payment never takes a customer's advance for a bill: api._open_item_position calls it CUSTOMER_ADVANCE, and the two supplier reads leave it out.
--   * AllocateOpenItem at one shop is the right to use a customer's advance there (189). It opened the supplier accounts of that shop as well; now it does not, at a shop only.
-- K-3: replaces api.set_account_role (173), api.set_sales_settings and api.ui_sales_setup (187), api._open_item_position (144), api.ui_supplier_report (155) and
--   api.ui_supplier_payment_desk (156), each by body hash. api.sales_settings (187) gets one more result column, so it is dropped and made again with the same owner and grant.
-- Renumbering: the file name and the '188' in the messages. Tests: tests/b05-customer-advance-postgres.mjs (receipt key b05_customer_advance_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regprocedure('api._return_last_day(uuid,uuid)') IS NULL THEN RAISE EXCEPTION '188 requires 173 to 187' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.set_account_role(text,uuid,jsonb,text)', '9c098e2c22dc7ba20f2ee8a8cd95c469dacf96c6186404b8401b6115d238508d'),
        ('api.set_sales_settings(text,uuid,jsonb,text)', 'a0ccb5870943b8a1867f7d6654972f494d7415fb0def0597496f8364a40295a5'),
        ('api.sales_settings(text,uuid,uuid)', '6eec9457e6bff7f70cb0ee324f986801e3bd52ca918a32d20c0668d67e6eb0e3'),
        ('api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)', 'dabf738329b352cb8fd2d383f5f42f4a78cf0d7c36f52177c2c36d1b96528139'),
        ('api._open_item_position(uuid,uuid)', '952980b5ccba7ab78b59f55570ed254f84837e39e10d2ba92733e4de43a09146'),
        ('api.ui_supplier_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)', '71737862bba05ad149d576dc7812cad952c9bf9104bee1b141ac0ebd33dc3b66'),
        ('api.ui_supplier_payment_desk(text,uuid,uuid,uuid,uuid)', '79ec7488d655cb17b8b426ebb9c21b1bea37abfeb25adc6b28ffbb4e49fd4e3e')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '188 base differs from the reviewed body of 144, 155, 156, 173 or 187: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the account role
ALTER TABLE fin.account_role_assignment DROP CONSTRAINT ara_role_known;
ALTER TABLE fin.account_role_assignment ADD CONSTRAINT ara_role_known CHECK (role_key IN ('INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE',
    'STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE','SUPPLIER_ADVANCE','CASH_OVER_SHORT','CASH_ON_HAND','OWNER_SUSPENSE','SALES_REVENUE','SALES_DISCOUNT','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE'));

CREATE OR REPLACE FUNCTION api.set_account_role(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        own text[] := ARRAY['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY','CASH_ON_HAND','OWNER_SUSPENSE','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE'];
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
    kinds := CASE WHEN rk IN ('INVENTORY','SUPPLIER_ADVANCE','CASH_ON_HAND','CUSTOMER_RECEIVABLE') THEN ARRAY['ASSET'] WHEN rk IN ('GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OWNER_SUSPENSE','CUSTOMER_ADVANCE') THEN ARRAY['LIABILITY']
                  WHEN rk = 'OPENING_EQUITY' THEN ARRAY['EQUITY'] WHEN rk IN ('COST_OF_GOODS','STOCK_WASTE','STOCK_COUNT_DIFFERENCE') THEN ARRAY['EXPENSE']
                  WHEN rk IN ('CASH_OVER_SHORT','SALES_DISCOUNT') THEN ARRAY['EXPENSE','INCOME'] WHEN rk = 'SALES_REVENUE' THEN ARRAY['INCOME'] END;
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

-- ---------------------------------------------------------------- 2. the choice: SetSalesSettings, its read and the screen's
ALTER TABLE com.sales_setting ADD COLUMN customer_advance_allowed boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION api.set_sales_settings(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (setting_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; k text; bad text; sc uuid; biz uuid; w record; h char(64);
        prior ops.command_receipt; prev com.sales_setting; nxt com.sales_setting; mk uuid; at timestamptz; l jsonb; places jsonb; s bigint; res jsonb; exp bigint;
        sid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND ops._s4_uuid(q->'business_id'), false) THEN
        RAISE EXCEPTION 'sales_settings_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    biz := (q->>'business_id')::uuid; sc := api._sales_business_scope(p_tenant, biz);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'SetSalesSettings');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetSalesSettings');
    -- fields, the first wrong member is named
    SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x NOT IN ('business_id','expected_revision','walk_in_customer_id','price_needs_second_person','max_discount_percent',
        'customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops','return_paper_required','return_days_limit','customer_advance_allowed','sell_from') ORDER BY x LIMIT 1;
    IF bad IS NULL AND NOT (jsonb_typeof(q->'expected_revision') IS NOT DISTINCT FROM 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$') THEN bad := 'expected_revision'; END IF;
    IF bad IS NULL AND q ? 'walk_in_customer_id' AND NOT ops._s4_uuid(q->'walk_in_customer_id') THEN bad := 'walk_in_customer_id'; END IF;
    FOREACH k IN ARRAY ARRAY['price_needs_second_person','customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops','return_paper_required','customer_advance_allowed'] LOOP
        IF bad IS NULL AND q ? k AND jsonb_typeof(q->k) <> 'boolean' THEN bad := k; END IF;
    END LOOP;
    IF bad IS NULL AND q ? 'max_discount_percent' AND NOT (jsonb_typeof(q->'max_discount_percent') = 'string'
         AND (q->>'max_discount_percent') COLLATE "C" ~ '^(100([.]0{1,2})?|[1-9]?[0-9]([.][0-9]{1,2})?)$') THEN bad := 'max_discount_percent'; END IF;
    -- a number of days, or null for no limit
    IF bad IS NULL AND q ? 'return_days_limit' AND jsonb_typeof(q->'return_days_limit') <> 'null' AND NOT coalesce(jsonb_typeof(q->'return_days_limit') = 'number'
         AND (q->>'return_days_limit') COLLATE "C" ~ '^(0|[1-9][0-9]{0,3})$' AND (q->>'return_days_limit')::numeric <= 3650, false) THEN bad := 'return_days_limit'; END IF;
    IF bad IS NULL AND q ? 'sell_from' THEN
        IF jsonb_typeof(q->'sell_from') <> 'array' OR jsonb_array_length(q->'sell_from') > 500 THEN bad := 'sell_from';
        ELSIF EXISTS (SELECT FROM jsonb_array_elements(q->'sell_from') e WHERE jsonb_typeof(e) <> 'object') THEN bad := 'sell_from';
        ELSIF EXISTS (SELECT FROM jsonb_array_elements(q->'sell_from') e WHERE NOT ops._s4_uuid(e->'site_id') IS TRUE OR NOT ops._s4_uuid(e->'location_id') IS TRUE
                        OR EXISTS (SELECT FROM jsonb_object_keys(e) y WHERE y NOT IN ('site_id','location_id')))
           OR (SELECT count(*) <> count(DISTINCT e->>'site_id') FROM jsonb_array_elements(q->'sell_from') e) THEN bad := 'sell_from'; END IF;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'sales_settings_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    exp := (q->>'expected_revision')::bigint;
    -- one request in one form: members that were not sent stay out of it, 5 and 5.00 are one percentage, the sites in any order are one list
    h := api._payload_hash(jsonb_build_object('action','SetSalesSettings','tenant_id',p_tenant,'request',
            q || CASE WHEN q ? 'max_discount_percent' THEN jsonb_build_object('max_discount_percent', trim_scale((q->>'max_discount_percent')::numeric)::text) ELSE '{}' END
              || CASE WHEN q ? 'sell_from' THEN jsonb_build_object('sell_from', coalesce((SELECT jsonb_agg(e ORDER BY e->>'site_id') FROM jsonb_array_elements(q->'sell_from') e), '[]')) ELSE '{}' END));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.sales_setting.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetSalesSettings',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id, (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.sales_setting'
                AND a.subject_id=x.id AND a.action_key='SetSalesSettings'), true
          FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: sales settings are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    -- one writer at a time in the tenant (a walk-in customer belongs to one business), then no sale of this business in between; the clock is read after
    PERFORM pg_advisory_xact_lock(hashtextextended('com.sales_setting:'||p_tenant::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.sales_setting:'||p_tenant::text||':'||biz::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=biz ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'sales_settings_revision_conflict' USING ERRCODE='23514'; END IF;
    nxt.walk_in_customer_id := coalesce((q->>'walk_in_customer_id')::uuid, prev.walk_in_customer_id);
    nxt.price_needs_second_person := coalesce((q->>'price_needs_second_person')::boolean, prev.price_needs_second_person, false);
    nxt.max_discount_percent := coalesce((q->>'max_discount_percent')::numeric, prev.max_discount_percent, 0);
    nxt.customer_credit_allowed := coalesce((q->>'customer_credit_allowed')::boolean, prev.customer_credit_allowed, false);
    nxt.walk_in_unpaid_stops_next_sale := coalesce((q->>'walk_in_unpaid_stops_next_sale')::boolean, prev.walk_in_unpaid_stops_next_sale, true);
    nxt.cash_only_into_own_drawer := coalesce((q->>'cash_only_into_own_drawer')::boolean, prev.cash_only_into_own_drawer, true);
    nxt.sale_below_cost_stops := coalesce((q->>'sale_below_cost_stops')::boolean, prev.sale_below_cost_stops, false);
    nxt.return_paper_required := coalesce((q->>'return_paper_required')::boolean, prev.return_paper_required, false);
    nxt.return_days_limit := CASE WHEN q ? 'return_days_limit' THEN (q->>'return_days_limit')::integer ELSE prev.return_days_limit END;
    nxt.customer_advance_allowed := coalesce((q->>'customer_advance_allowed')::boolean, prev.customer_advance_allowed, true);
    IF nxt.walk_in_customer_id IS NULL THEN RAISE EXCEPTION 'sales_settings_walk_in_required' USING ERRCODE='23514'; END IF;
    -- the party is judged when it is named, not when another setting changes
    IF nxt.walk_in_customer_id IS DISTINCT FROM prev.walk_in_customer_id THEN
        IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=nxt.walk_in_customer_id) THEN RAISE EXCEPTION 'walk_in_customer_unknown' USING ERRCODE='23503'; END IF;
        IF NOT api._is_customer_of(p_tenant, biz, nxt.walk_in_customer_id, at) THEN RAISE EXCEPTION 'walk_in_customer_not_a_customer' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.walk_in_customer_id=nxt.walk_in_customer_id AND x.business_id<>biz
                     AND NOT EXISTS (SELECT FROM com.sales_setting y WHERE y.tenant_id=p_tenant AND y.business_id=x.business_id AND y.revision>x.revision)) THEN
            RAISE EXCEPTION 'walk_in_customer_of_another_business' USING ERRCODE='23514'; END IF;
    END IF;
    IF q ? 'sell_from' THEN
        places := q->'sell_from';
        FOR l IN SELECT e FROM jsonb_array_elements(places) e LOOP
            IF NOT EXISTS (SELECT FROM org.location lo JOIN org.site st ON st.tenant_id=lo.tenant_id AND st.id=lo.site_id
                            WHERE lo.tenant_id=p_tenant AND lo.id=(l->>'location_id')::uuid AND lo.site_id=(l->>'site_id')::uuid AND lo.state='ACTIVE' AND st.business_id=biz) THEN
                RAISE EXCEPTION 'sell_from_unknown' USING ERRCODE='23503', DETAIL=l->>'site_id'; END IF;
        END LOOP;
    ELSE
        SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', z.site_id, 'location_id', z.location_id)), '[]') INTO places
          FROM com.sales_setting_site z WHERE z.tenant_id=p_tenant AND z.sales_setting_id=prev.id;
    END IF;
    IF prev.id IS NOT NULL AND (nxt.walk_in_customer_id, nxt.price_needs_second_person, nxt.max_discount_percent, nxt.customer_credit_allowed, nxt.walk_in_unpaid_stops_next_sale, nxt.cash_only_into_own_drawer, nxt.sale_below_cost_stops,
            nxt.return_paper_required, coalesce(nxt.return_days_limit, -1), nxt.customer_advance_allowed)
         = (prev.walk_in_customer_id, prev.price_needs_second_person, prev.max_discount_percent, prev.customer_credit_allowed, prev.walk_in_unpaid_stops_next_sale, prev.cash_only_into_own_drawer, prev.sale_below_cost_stops,
            prev.return_paper_required, coalesce(prev.return_days_limit, -1), prev.customer_advance_allowed)
       AND (SELECT coalesce(array_agg((e->>'site_id')||(e->>'location_id') ORDER BY 1), '{}') FROM jsonb_array_elements(places) e)
         = (SELECT coalesce(array_agg(z.site_id::text||z.location_id::text ORDER BY 1), '{}') FROM com.sales_setting_site z WHERE z.tenant_id=p_tenant AND z.sales_setting_id=prev.id) THEN
        RAISE EXCEPTION 'sales_settings_unchanged' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('setting_id', sid, 'revision', exp + 1);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.sales_setting',sid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'SetSalesSettings',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'l2-sales-settings.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO com.sales_setting (id,tenant_id,version,created_at,updated_at,business_id,revision,walk_in_customer_id,price_needs_second_person,max_discount_percent,
        customer_credit_allowed,walk_in_unpaid_stops_next_sale,cash_only_into_own_drawer,sale_below_cost_stops,return_paper_required,return_days_limit,customer_advance_allowed,predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (sid,p_tenant,1,at,at,biz,exp+1,nxt.walk_in_customer_id,nxt.price_needs_second_person,nxt.max_discount_percent,
        nxt.customer_credit_allowed,nxt.walk_in_unpaid_stops_next_sale,nxt.cash_only_into_own_drawer,nxt.sale_below_cost_stops,nxt.return_paper_required,nxt.return_days_limit,nxt.customer_advance_allowed,prev.id,rcp,mk);
    INSERT INTO com.sales_setting_site (id,tenant_id,sales_setting_id,site_id,location_id)
      SELECT gen_random_uuid(), p_tenant, sid, (e->>'site_id')::uuid, (e->>'location_id')::uuid FROM jsonb_array_elements(places) e;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'SetSalesSettings', 'com.sales_setting', sid, h);
    RETURN QUERY SELECT sid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DROP FUNCTION api.sales_settings(text, uuid, uuid);
CREATE FUNCTION api.sales_settings(p_subject text, p_tenant uuid, p_business uuid)
RETURNS TABLE (setting_id uuid, revision bigint, changed_at timestamptz, walk_in_customer_id uuid, walk_in_customer_name text, price_needs_second_person boolean,
               max_discount_percent text, customer_credit_allowed boolean, walk_in_unpaid_stops_next_sale boolean, cash_only_into_own_drawer boolean, sale_below_cost_stops boolean, sell_from jsonb, return_paper_required boolean, return_days_limit integer, customer_advance_allowed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); cur com.sales_setting;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, api._sales_business_scope(p_tenant, p_business), ARRAY['SetSalesSettings','CommitOrder']);
    PERFORM api._aud_context(p_tenant);
    SELECT x.* INTO cur FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=p_business ORDER BY x.revision DESC LIMIT 1;
    RETURN QUERY SELECT cur.id, coalesce(cur.revision, 0), cur.created_at, cur.walk_in_customer_id,
        (SELECT p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=cur.walk_in_customer_id), coalesce(cur.price_needs_second_person, false),
        trim_scale(coalesce(cur.max_discount_percent, 0))::text, coalesce(cur.customer_credit_allowed, false), coalesce(cur.walk_in_unpaid_stops_next_sale, true), coalesce(cur.cash_only_into_own_drawer, true), coalesce(cur.sale_below_cost_stops, false),
        (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', st.id, 'site_name', st.name, 'location_id', coalesce(z.location_id, lone.id), 'chosen', z.id IS NOT NULL, 'locations', lone.n)
                                   ORDER BY st.name, st.id), '[]')
           FROM org.site st
           CROSS JOIN LATERAL (SELECT count(*) AS n, CASE WHEN count(*) = 1 THEN (array_agg(lo.id))[1] END AS id FROM org.location lo
                                WHERE lo.tenant_id=p_tenant AND lo.site_id=st.id AND lo.state='ACTIVE') lone
           LEFT JOIN com.sales_setting_site z ON z.tenant_id=p_tenant AND z.sales_setting_id=cur.id AND z.site_id=st.id
          WHERE st.tenant_id=p_tenant AND st.business_id=p_business), coalesce(cur.return_paper_required, false), cur.return_days_limit, coalesce(cur.customer_advance_allowed, true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.sales_settings(text, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.sales_settings(text, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.sales_settings(text, uuid, uuid) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api.ui_sales_setup(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_price_rule uuid, p_find text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; lists jsonb; lines jsonb; sets jsonb; items jsonb; items_more bigint; shown uuid; result jsonb; sees_cost boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PreparePriceList','ApprovePrice','SetSalesSettings']);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: prices are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    sees_cost := api._sees_sale_cost(p_subject, p_tenant, p_scope);
    PERFORM api._aud_context(p_tenant);
    IF p_business IS NULL AND p_price_rule IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF p_business IS NULL OR place.scope_kind='SITE' OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.entity_id IS NOT NULL AND NOT EXISTS (SELECT FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.id=api._sales_business_scope(p_tenant, p_business) AND x.entity_id=place.entity_id)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;

    BEGIN
        SELECT coalesce(jsonb_agg(jsonb_build_object('price_rule_id', l.price_rule_id, 'state', l.state, 'revision', l.revision, 'made_from_revision', l.made_from_revision, 'effective_from', l.effective_from,
                 'effective_to', l.effective_to, 'currency', l.currency, 'line_count', l.line_count, 'note', l.note, 'proof_id', l.proof_id, 'prepared_at', l.prepared_at, 'prepared_by_me', l.prepared_by=me,
                 'approved_at', l.approved_at, 'replaces_waiting', l.replaces_waiting) ORDER BY l.prepared_at DESC, l.price_rule_id), '[]') INTO lists FROM api.price_lists(p_subject, p_tenant, p_business) l;
        shown := coalesce(p_price_rule, (SELECT (x->>'price_rule_id')::uuid FROM jsonb_array_elements(lists) x WHERE x->>'state'='IN_FORCE' LIMIT 1));
        IF shown IS NOT NULL THEN
            IF NOT EXISTS (SELECT FROM jsonb_array_elements(lists) x WHERE x->>'price_rule_id'=shown::text) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
            SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', l.item_name, 'uom_id', l.uom_id, 'unit', l.unit_code, 'unit_price', l.unit_price)
                     || CASE WHEN sees_cost THEN jsonb_build_object('cost', trim_scale(c.cost)::text, 'below_cost', l.unit_price::numeric < c.cost) ELSE '{}' END ORDER BY l.line_no), '[]')
              INTO lines FROM api.price_list_lines(p_subject, p_tenant, shown) l
              LEFT JOIN api._price_costs_now(p_tenant, CASE WHEN sees_cost THEN p_business END, shown, at) c ON c.line_no=l.line_no; END IF;
    EXCEPTION WHEN insufficient_privilege THEN IF p_price_rule IS NOT NULL THEN RAISE; END IF; lists := NULL; lines := NULL; shown := NULL; END;
    BEGIN
        SELECT jsonb_build_object('revision', s.revision, 'changed_at', s.changed_at, 'walk_in_customer_id', s.walk_in_customer_id, 'walk_in_customer_label', s.walk_in_customer_name,
                 'price_needs_second_person', s.price_needs_second_person, 'max_discount_percent', s.max_discount_percent, 'customer_credit_allowed', s.customer_credit_allowed,
                 'walk_in_unpaid_stops_next_sale', s.walk_in_unpaid_stops_next_sale, 'cash_only_into_own_drawer', s.cash_only_into_own_drawer, 'sale_below_cost_stops', s.sale_below_cost_stops,
                 'return_paper_required', s.return_paper_required, 'return_days_limit', s.return_days_limit, 'customer_advance_allowed', s.customer_advance_allowed,
                 'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', x->'site_id', 'site_label', x->'site_name', 'location_id', x->'location_id', 'chosen', x->'chosen',
                              'locations', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code) ORDER BY l.location_code, l.id), '[]')
                                              FROM org.location l WHERE l.tenant_id=p_tenant AND l.site_id=(x->>'site_id')::uuid AND l.state='ACTIVE')) ORDER BY n), '[]')
                             FROM jsonb_array_elements(s.sell_from) WITH ORDINALITY e(x, n)),
                 'customers', c.people, 'customers_more', c.more)
          INTO sets FROM api.sales_settings(p_subject, p_tenant, p_business) s CROSS JOIN api._sales_customers(p_tenant, p_business, at, NULL, p_find) c;
    EXCEPTION WHEN insufficient_privilege THEN sets := NULL; END;
    IF lists IS NOT NULL THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'item_label', i.name, 'units', i.units) ORDER BY i.name, i.id), '[]'), coalesce(max(i.every), 0) - count(*) INTO items, items_more
          FROM (SELECT g.id, g.name, count(*) OVER () AS every, (SELECT jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code, 'usual', u.id=pr.sales_uom_id) ORDER BY (u.id=pr.sales_uom_id) DESC, u.unit_code, u.id)
                         FROM mdm.unit u WHERE u.tenant_id=p_tenant AND (u.id=g.base_uom_id OR EXISTS (SELECT FROM mdm.conversion c WHERE c.tenant_id=p_tenant AND c.from_uom_id=u.id AND c.to_uom_id=g.base_uom_id AND (c.item_id=g.id OR c.item_id IS NULL)))) AS units
                  FROM (SELECT DISTINCT ON (x.item_id) x.item_id, x.state, x.can_sell, x.sales_uom_id FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.business_id=p_business
                         ORDER BY x.item_id, x.effective_from DESC, x.revision DESC) pr
                  JOIN mdm.item g ON g.tenant_id=p_tenant AND g.id=pr.item_id WHERE pr.state='ACTIVE' AND pr.can_sell ORDER BY g.name, g.id LIMIT 1000) i; END IF;
    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'business_label', b.name, 'price_scope_id', r.id, 'currency', e.base_currency::text,
             'lists', lists, 'shown', shown, 'lines', lines, 'items', items, 'items_more', items_more, 'settings', sets)
      INTO result FROM org.business b JOIN iam.scope_registry r ON r.tenant_id=p_tenant AND r.id=api._sales_business_scope(p_tenant, p_business)
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=r.entity_id WHERE b.tenant_id=p_tenant AND b.id=p_business;
    IF result IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- 3. a customer's advance is no supplier's bill
CREATE OR REPLACE FUNCTION api._open_item_position(p_tenant uuid, p_open_item uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT jsonb_build_object('open_item_id', i.id, 'entity_id', i.entity_id, 'party_id', i.party_id, 'currency', i.currency, 'due_date', i.due_date,
               'journal_id', x.journal_id, 'posted_at', j.posted_at, 'account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
               'side', CASE WHEN x.credit_base > 0 AND j.effect_slot = 'pay.customer_advance' THEN 'CUSTOMER_ADVANCE'
                            WHEN x.credit_base > 0 AND a.account_kind = 'LIABILITY' THEN 'PAYABLE'
                            WHEN x.debit_base > 0 AND a.account_kind = 'ASSET' THEN 'RECEIVABLE' END,
               'original', trim_scale(i.original_amount)::text, 'allocated', trim_scale(al.fwd)::text, 'reversed', trim_scale(al.rev)::text,
               'outstanding', CASE WHEN back.taken THEN '0' ELSE trim_scale(i.original_amount - al.fwd + al.rev)::text END,
               'state', CASE WHEN back.taken THEN 'TAKEN_BACK' WHEN al.fwd - al.rev = 0 THEN 'OPEN' WHEN al.fwd - al.rev = i.original_amount THEN 'CLEARED' ELSE 'PARTIAL' END)
      FROM fin.open_item i
      JOIN fin.journal_line x ON x.tenant_id = i.tenant_id AND x.id = i.journal_line_id
      JOIN fin.journal j ON j.tenant_id = x.tenant_id AND j.id = x.journal_id
      JOIN fin.account a ON a.tenant_id = x.tenant_id AND a.id = x.account_id
      -- 172: what was taken back is owed no more. Asked once for the one bill, by the unique index of 084: as a join it can meet every journal with every journal, and row security asks for the marker each time
      CROSS JOIN LATERAL (SELECT count(*) > 0 AS taken FROM fin.journal g WHERE g.tenant_id = j.tenant_id AND g.original_journal_id = j.id) back
      CROSS JOIN LATERAL (SELECT coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NULL), 0) AS fwd,
                                 coalesce(sum(o.amount) FILTER (WHERE o.original_allocation_id IS NOT NULL), 0) AS rev
                            FROM fin.open_item_allocation o WHERE o.tenant_id = i.tenant_id AND o.open_item_id = i.id) al
     WHERE i.tenant_id = p_tenant AND i.id = p_open_item
$$;

CREATE OR REPLACE FUNCTION api.ui_supplier_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    place iam.scope_registry;
    is_owner boolean;
    proved boolean := false;
    enters boolean := false;
    only_entity uuid;
    action text;
    at_shop boolean;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    IF NOT is_owner THEN
        -- at a shop AllocateOpenItem is for a customer's advance (189): it opens no supplier's account
        PERFORM api._aud_context(p_tenant);
        at_shop := EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='SITE');
        PERFORM set_config('c10.aud_tenant','',true);
        FOREACH action IN ARRAY ARRAY['MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','PostJournal'] LOOP
            CONTINUE WHEN action='AllocateOpenItem' AND at_shop;
            BEGIN
                PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,action);
                proved := true;
                enters := action<>'PostJournal';
                EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL;
            END;
        END LOOP;
        IF NOT proved THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
     WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('supplier_bills','supplier_payables','supplier_payments') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier accounts are read only inside a live synthetic isolation context' USING ERRCODE='55000';
    END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid supplier report request' USING ERRCODE='22023';
    END IF;
    -- A catalog probe names no business. It proves authority and reads no account.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope, or the legal entity they enter bills and payments for.
    IF NOT is_owner AND NOT (enters AND place.scope_kind='ENTITY' AND EXISTS (SELECT FROM org.business_entity be
                                  WHERE be.tenant_id=p_tenant AND be.entity_id=place.entity_id AND be.business_id=p_business)) AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- The selected business and site must be this tenant's and lie under the selected scope.
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- One statement, one snapshot.
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.entity_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at,
               x.site_id, s.name AS site_name, x.credit_base>0 AS is_bill,
               -- 172: taken back since, as the books stood then: neither a bill nor owed
               EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL AND g.created_at<=as_of_time) AS taken_back
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=i.tenant_id AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=x.tenant_id AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=x.tenant_id AND j.id=x.journal_id
          JOIN org.site s ON s.tenant_id=x.tenant_id AND s.id=x.site_id
         WHERE i.tenant_id=p_tenant AND i.created_at<=as_of_time AND x.business_id=p_business AND (p_site IS NULL OR x.site_id=p_site)
           AND (only_entity IS NULL OR i.entity_id=only_entity)
           -- what is owed to a supplier, or paid to him ahead; a customer's debt is another report
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), settled AS MATERIALIZED (
        SELECT o.id, o.open_item_id, o.tender_id, o.occurrence_id, o.allocation_slot, o.amount, o.original_allocation_id,
               CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END AS net
          FROM fin.open_item_allocation o JOIN items i ON i.id=o.open_item_id
         WHERE o.tenant_id=p_tenant AND o.created_at<=as_of_time
    ), basis AS (
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,extract(epoch FROM as_of_time),
            (SELECT string_agg(id::text||CASE WHEN taken_back THEN ':taken_back' ELSE '' END,',' ORDER BY id) FROM items),(SELECT string_agg(id::text,',' ORDER BY id) FROM settled))::text,'UTF8')),'hex') AS fingerprint
    ), balances AS (
        SELECT i.*, coalesce(o.paid,0) AS paid FROM items i LEFT JOIN (SELECT open_item_id, sum(net) AS paid FROM settled GROUP BY open_item_id) o ON o.open_item_id=i.id
    ), listed AS (
        -- bills: every bill with what was paid on it; payables: what still stands, bills and advances
        SELECT CASE WHEN b.is_bill THEN 'BILL' ELSE 'ADVANCE' END AS kind, b.id, b.party_id, b.entity_id, b.site_id, b.site_name, b.currency,
               b.occurrence_id AS bill_occurrence, CASE WHEN NOT b.is_bill THEN coalesce(
                 (SELECT g.id FROM pay.tender g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id),
                 (SELECT min(g.tender_id::text)::uuid FROM fin.open_item_allocation g WHERE g.tenant_id=p_tenant AND g.occurrence_id=b.occurrence_id AND g.original_allocation_id IS NOT NULL)) END AS tender_id,
               b.due_date, b.posted_at AS at, b.original_amount AS amount, b.paid,
               NULL::uuid AS reverses
          FROM balances b WHERE NOT b.taken_back AND ((p_report='supplier_bills' AND b.is_bill) OR (p_report='supplier_payables' AND b.original_amount<>b.paid))
        UNION ALL
        -- payments: one row per bill a payment paid, one per reversal of such a row, and what a payment left over as an advance
        SELECT CASE WHEN o.original_allocation_id IS NOT NULL THEN 'REVERSAL' WHEN o.allocation_slot LIKE 'pay.advance_use:%' THEN 'ADVANCE_USED' ELSE 'PAYMENT' END, o.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency,
               i.occurrence_id, o.tender_id, NULL, (SELECT g.posted_at FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.entity_id=i.entity_id
                 AND g.occurrence_id=o.occurrence_id AND g.effect_slot=o.allocation_slot), o.amount, NULL, o.original_allocation_id
          FROM settled o JOIN items i ON i.id=o.open_item_id WHERE p_report='supplier_payments' AND i.is_bill   -- the advance's own side of a use is not a payment
        UNION ALL
        SELECT 'ADVANCE', i.id, i.party_id, i.entity_id, i.site_id, i.site_name, i.currency, NULL, t.id, NULL, i.posted_at, i.original_amount, NULL, NULL
          FROM items i JOIN pay.tender t ON t.tenant_id=p_tenant AND t.occurrence_id=i.occurrence_id
         WHERE p_report='supplier_payments'   -- a bill has no tender on its occurrence, and neither has a reversal: its advance is no new money
    ), numbered AS (
        SELECT l.*, p.name AS supplier, e.legal_name, m.invoice_number, m.invoice_date, v.description, t.external_ref,
               row_number() OVER (ORDER BY CASE WHEN p_report='supplier_payments' THEN l.at END DESC, p.name, l.party_id, l.due_date, l.at, l.id) AS n
          FROM listed l
          JOIN mdm.party p ON p.tenant_id=p_tenant AND p.id=l.party_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=l.entity_id
          LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=l.bill_occurrence AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=l.bill_occurrence
          LEFT JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=l.tender_id
    )
    SELECT jsonb_build_object('as_of',as_of_time,'page',p_page,'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*) FROM numbered)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*) FROM numbered)<=500,
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('id',id,'kind',kind,'business_id',p_business,'site_id',site_id,'site_label',site_name,'supplier_id',party_id,'supplier_label',supplier,
            'entity_id',entity_id,'entity_label',legal_name,'tender_id',tender_id,'currency',currency,'amount',amount::text)
          || CASE WHEN p_report='supplier_payments' THEN jsonb_build_object('paid_at',at,'bank_reference',external_ref,'bill_number',invoice_number,'description',description,'reverses_id',reverses)
             ELSE jsonb_build_object('bill_number',invoice_number,'description',description,'bill_date',invoice_date,'due_date',due_date,'posted_at',at,'paid',paid::numeric(38,8)::text,
               'open',(amount-paid)::numeric(38,8)::text,'state',CASE WHEN paid=0 THEN 'OPEN' WHEN paid=amount THEN 'CLEARED' ELSE 'PARTIAL' END) END
          ORDER BY n),'[]'::jsonb))
      INTO result
      FROM numbered WHERE n>p_page::bigint*500 AND n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_supplier_payment_desk(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RecordManualBankTender','AllocateOpenItem'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at, x.business_id, x.site_id, x.credit_base>0 AS is_bill
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
         WHERE i.tenant_id=p_tenant AND i.entity_id=p_entity
           AND NOT EXISTS (SELECT FROM fin.journal g WHERE g.tenant_id=p_tenant AND g.original_journal_id=j.id AND g.original_journal_id IS NOT NULL)   -- 172: taken back, so not owed
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY' AND j.effect_slot<>'pay.customer_advance') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), used AS (
        SELECT o.open_item_id, sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant GROUP BY o.open_item_id
    ), standing AS MATERIALIZED (
        SELECT i.*, i.original_amount-coalesce(u.net, 0) AS still, b.name AS business_name, s.name AS site_name
          FROM items i LEFT JOIN used u ON u.open_item_id=i.id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=i.business_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=i.site_id
         WHERE i.original_amount<>coalesce(u.net, 0)
    ), bills AS (
        SELECT t.*, m.invoice_number, m.invoice_date, v.description, row_number() OVER (ORDER BY t.due_date, t.posted_at, t.id) AS n
          FROM standing t LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=t.occurrence_id AND m.state='MATCHED'
          LEFT JOIN fin.expense_voucher v ON v.tenant_id=p_tenant AND v.occurrence_id=t.occurrence_id WHERE t.is_bill AND t.party_id=p_supplier
    ), ahead AS (   -- an advance by the payment it came from: of the payment itself, or of a paid bill that was taken back
        SELECT coalesce(g.id, r.tender_id) AS tender_id, t.business_id, t.business_name, t.site_id, t.site_name, t.currency, sum(t.still) AS still
          FROM standing t LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.occurrence_id=t.occurrence_id
          LEFT JOIN (SELECT o.occurrence_id, min(o.tender_id::text)::uuid AS tender_id FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.original_allocation_id IS NOT NULL GROUP BY o.occurrence_id) r
                 ON r.occurrence_id=t.occurrence_id
         WHERE NOT t.is_bill AND t.party_id=p_supplier GROUP BY 1,2,3,4,5,6
    ), entered AS (   -- who entered each bill, the rule of api._bills_entered_by (163) for all of them at once
        SELECT b.id, coalesce(r.entered_by, o.actor_id) AS who FROM bills b JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=b.occurrence_id
          LEFT JOIN pur.invoice_match_resolution r ON r.tenant_id=p_tenant AND r.occurrence_id=b.occurrence_id WHERE b.n<=1000
    ), agreed AS (SELECT DISTINCT h.tender_id, api._payment_approved_by(p_tenant, h.tender_id) AS who FROM ahead h)
    SELECT jsonb_build_object('entity_id', p_entity, 'supplier_id', p_supplier,
        -- every supplier who is owed something, or who holds money paid ahead: two amounts, never one net amount
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', z.party_id, 'supplier_label', z.name, 'currency', z.currency, 'owed', trim_scale(z.owed)::text, 'bills', z.bills,
                    'first_due', z.first_due, 'paid_ahead', trim_scale(z.paid_ahead)::text) ORDER BY z.first_due, z.name, z.party_id, z.currency), '[]'::jsonb)
                   FROM (SELECT t.party_id, y.name, t.currency, coalesce(sum(t.still) FILTER (WHERE t.is_bill), 0) AS owed, count(*) FILTER (WHERE t.is_bill) AS bills,
                                min(t.due_date) FILTER (WHERE t.is_bill) AS first_due, coalesce(sum(t.still) FILTER (WHERE NOT t.is_bill), 0) AS paid_ahead
                           FROM standing t JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=t.party_id GROUP BY t.party_id, y.name, t.currency) z),
        -- a payment names at most 1000 bills: the ones due first
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'description', b.description, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'posted_at', b.posted_at,
                    'business_id', b.business_id, 'business_label', b.business_name, 'site_id', b.site_id, 'site_label', b.site_name, 'currency', b.currency, 'amount', trim_scale(b.original_amount)::text,
                    'open', trim_scale(b.still)::text) ORDER BY b.n), '[]'::jsonb) FROM bills b WHERE b.n<=1000),
        'more_bills', (SELECT count(*)>1000 FROM bills),
        'advances', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', h.tender_id, 'bank_reference', g.external_ref, 'paid_at', g.actual_at, 'business_id', h.business_id,
                    'business_label', h.business_name, 'site_id', h.site_id, 'site_label', h.site_name, 'currency', h.currency, 'open', trim_scale(h.still)::text,
                    -- the bills whose clerk agreed to this payment: it never pays them (163)
                    'not_for', (SELECT coalesce(jsonb_agg(e.id ORDER BY e.id), '[]'::jsonb) FROM entered e JOIN agreed c ON c.tender_id=h.tender_id WHERE c.who IS NULL OR e.who = ANY (c.who)))
                    ORDER BY g.actual_at, h.tender_id, h.site_id), '[]'::jsonb)
                   FROM ahead h JOIN pay.tender g ON g.tenant_id=p_tenant AND g.id=h.tender_id),
        'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                    ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=p_entity AND b.state='ACTIVE'),
        -- a payment that names no bill is on account: for one shop, to somebody the register knows as a supplier
        'shops', (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', s.id, 'site_label', s.name, 'business_id', b.id, 'business_label', b.name) ORDER BY b.name, s.name, s.id), '[]'::jsonb)
                   FROM org.site s JOIN org.business b ON b.tenant_id=p_tenant AND b.id=s.business_id
                   JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.entity_id=p_entity AND be.association_period @> statement_timestamp()
                  WHERE s.tenant_id=p_tenant AND org.site_state(p_tenant, s.id, statement_timestamp()) IN ('ACTIVE','PAUSED')),
        'suppliers', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', y.id, 'supplier_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                   FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE' AND EXISTS (SELECT FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id
                            AND r.role_key='supplier' AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
                            AND r.scope_id IN (mdm._tenant_root(p_tenant), api._entity_scope(p_tenant, p_entity))) ORDER BY p.name, p.id LIMIT 1000) y),
        -- the bank's documents that no payment has used yet
        'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('evidence_id', v.artifact_id, 'registered_at', f.created_at) || (d.doc-'schema'-'label') ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                   FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                   JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=p_entity
                   CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                  WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
        -- asked for and not carried out yet; a payment whose bank document was used since is not open any more
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', k.action_key, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                    'can_finish', k.can_finish AND NOT z.void AND NOT z.never, 'vote_not_counted', z.void, 'supplier_id', k.party_id, 'supplier_label', y.name)
                    || CASE k.action_key WHEN 'RecordManualBankTender' THEN jsonb_build_object('payment', k.document-'direction') ELSE jsonb_build_object('use', k.document, 'payment_not_for_bill', z.never) END
                    ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM (SELECT 'RecordManualBankTender' AS action_key, q.*, (q.document->>'party_id')::uuid AS party_id FROM api._ui_open_requests(p_subject, p_tenant, 'RecordManualBankTender') q
                           JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(q.document->>'bank_account_id')::uuid AND b.entity_id=p_entity
                          WHERE NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=(q.document->>'evidence_id')::uuid)
                         UNION ALL
                         SELECT 'AllocateOpenItem', q.*, i.party_id FROM api._ui_open_requests(p_subject, p_tenant, 'AllocateOpenItem') q
                           JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=(q.document->>'open_item_id')::uuid AND i.entity_id=p_entity) k
                   JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=k.party_id
                   -- approved with a vote that does not count: ask again. The bill's clerk agreed to the payment itself: only another payment helps
                   CROSS JOIN LATERAL (SELECT api._ui_vote_void(p_tenant, k.request_id, k.action_key, k.document) AS void, k.action_key='AllocateOpenItem'
                       AND coalesce(api._payment_approved_by(p_tenant, (k.document->>'tender_id')::uuid) && api._bills_entered_by(p_tenant, ARRAY[(k.document->>'open_item_id')::uuid]), true) AS never) z
                  WHERE p_supplier IS NULL OR k.party_id=p_supplier)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
