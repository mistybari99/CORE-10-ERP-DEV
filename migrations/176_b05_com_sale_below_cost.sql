-- 176 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): a sale below what the goods cost.
-- Sources: K-163 (6) (a sale below cost was neither stopped nor shown), H-21.34 (a choice is an option with a default), H-20.3, H-21.12 (Owner reads). Choices for control
-- are in K_Corrections with the lane's others.
--   * SetSalesSettings has one more option, sale_below_cost_stops, default no: sweets of the day are sold cheaply in the evening. It is always shown afterwards.
--   * With yes, no sale is written of which a line brings less than its goods cost: 23514 sale_below_cost, DETAIL 'line N'. The guard stands on com.order_line,
--     behind CommitOrder (170), which is not replaced. The cost is the one the same transaction posted for that line (E5: lots and average alike), not an estimate.
--     A refusal does tell a seller that the price is below cost; nobody is told so while the option is no.
--   * api.ui_below_cost: every line sold below cost, with the loss. A sale that was taken back lost nothing and is not in it.
--   * api.ui_sales_setup: beside each price what one unit costs now (cost) and whether the price is below it (below_cost): the average of the stock at hand, the
--     highest of the shops where each shop has its own cost; null without stock.
-- Who sees a cost: the Owner of the tenant and PostJournal at exactly the scope selected, as in 172; who prepares or approves prices without that right sees none.
-- K-3: replaces api.set_sales_settings (168) and api.ui_sales_setup (172) by body hash. api.sales_settings (168) gets one more result column, so it is dropped and
--   made again with the same owner and grant. Everything else in the three is as it was.
-- Renumbering: the file name and the '176' in the messages. Tests: tests/b05-below-cost-postgres.mjs (receipt key b05_below_cost_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regclass('com.order_cancellation') IS NULL OR to_regprocedure('api._ui_pool_totals(uuid,uuid,uuid,uuid,uuid[])') IS NULL OR to_regprocedure('api._sales_drawers(uuid,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '176 requires 160 and 168 to 175' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.set_sales_settings(text,uuid,jsonb,text)', 'efe22afb5a787c1cbeed8d552ada212d55d52b051d90a83bcfdce34c2f8c0256'),
        ('api.sales_settings(text,uuid,uuid)', 'a7ead62a1132c50579c30c3579595be541d9de16155289bed443819b8f88479f'),
        ('api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)', '9fa0e9051541d8c6b8fc5a744cb854c0bb4629cafb44ef0441b358ddc8565b3c')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '176 base differs from the reviewed body of 168 or 172: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the option
ALTER TABLE com.sales_setting ADD COLUMN sale_below_cost_stops boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------- 2. helpers (private; they write nothing)
-- what the goods of each line of these orders cost when they were sold: the movements' own journals (170, one per lot)
CREATE FUNCTION api._order_line_costs(p_tenant uuid, p_orders uuid[]) RETURNS TABLE (order_id uuid, line_no bigint, cost numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
    SELECT o.id, split_part(substr(j.effect_slot, length('inv.movement:com.order_line:')+1), '.', 1)::bigint, sum(l.debit_base)
      FROM com.customer_order o JOIN fin.journal j ON j.tenant_id = p_tenant AND j.occurrence_id = o.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND starts_with(j.effect_slot, 'inv.movement:com.order_line:')
      JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.journal_id = j.id
     WHERE o.tenant_id = p_tenant AND o.id = ANY (p_orders) GROUP BY 1, 2
$$;

-- the rule of 172: the Owner of the tenant, or PostJournal at exactly this scope
CREATE FUNCTION api._sees_sale_cost(p_subject text, p_tenant uuid, p_scope uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false
    PERFORM api._require_bound_subject(p_subject);
    IF coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN RETURN true; END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'PostJournal');
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    RETURN true;
END $$;

-- what one unit of each line of a price list costs now; no row for goods without stock or without a conversion
CREATE FUNCTION api._price_costs_now(p_tenant uuid, p_business uuid, p_price_rule uuid, p_at timestamptz) RETURNS TABLE (line_no bigint, cost numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
    WITH line AS MATERIALIZED (
        SELECT x.line_no, x.item_id, x.uom_id, i.base_uom_id FROM com.price_line x JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = x.item_id
         WHERE x.tenant_id = p_tenant AND x.price_draft_id = p_price_rule AND p_business IS NOT NULL),
    shop AS MATERIALIZED (SELECT s.id FROM org.site s WHERE s.tenant_id = p_tenant AND s.business_id = p_business),
    entity AS MATERIALIZED (SELECT r.entity_id AS id FROM iam.scope_registry r WHERE r.tenant_id = p_tenant AND r.id = api._sales_business_scope(p_tenant, p_business)),
    item AS MATERIALIZED (   -- one cost for the business, or one for each shop
        SELECT y.item_id, api._stock_pool_site(p_tenant, p_business, y.item_id, (SELECT id FROM shop LIMIT 1)) IS NOT NULL AS by_shop FROM (SELECT DISTINCT item_id FROM line) y),
    pool AS (
        SELECT t.* FROM entity e, api._ui_pool_totals(p_tenant, e.id, p_business, NULL, (SELECT array_agg(item_id) FROM item WHERE NOT by_shop)) t
        UNION ALL
        SELECT t.* FROM entity e, shop s, api._ui_pool_totals(p_tenant, e.id, p_business, s.id, (SELECT array_agg(item_id) FROM item WHERE by_shop)) t),
    dear AS MATERIALIZED (SELECT p.item_id, max(p.value / p.qty) AS cost FROM pool p WHERE p.qty > 0 GROUP BY 1)
    SELECT l.line_no, round(d.cost * u.num / u.den, 8) FROM line l JOIN dear d ON d.item_id = l.item_id
      CROSS JOIN LATERAL api._unit_to_base(p_tenant, l.item_id, l.uom_id, l.base_uom_id, p_at, p_at) u
$$;

-- ---------------------------------------------------------------- 3. the guard
-- CommitOrder writes the lines of a sale in one statement, after its goods left and under the shared lock of the setting (170).
CREATE FUNCTION com.stop_sale_below_cost() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE t uuid; o uuid; ln bigint;
BEGIN
    FOR t, o IN SELECT DISTINCT s.tenant_id, s.order_id FROM sold s LOOP
        -- with the option at no the cost is not even looked up
        CONTINUE WHEN NOT coalesce((SELECT x.sale_below_cost_stops FROM com.customer_order c JOIN com.sales_setting x ON x.tenant_id = t AND x.business_id = c.business_id
                                     WHERE c.tenant_id = t AND c.id = o ORDER BY x.revision DESC LIMIT 1), false);
        SELECT s.line_no INTO ln FROM sold s JOIN api._order_line_costs(t, ARRAY[o]) c ON c.line_no = s.line_no WHERE s.tenant_id = t AND s.order_id = o AND s.net_amount < c.cost ORDER BY s.line_no LIMIT 1;
        IF ln IS NOT NULL THEN RAISE EXCEPTION 'sale_below_cost' USING ERRCODE='23514', DETAIL='line '||ln; END IF;
    END LOOP;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION com.stop_sale_below_cost() FROM PUBLIC;
CREATE TRIGGER stop_sale_below_cost AFTER INSERT ON com.order_line REFERENCING NEW TABLE AS sold FOR EACH STATEMENT EXECUTE FUNCTION com.stop_sale_below_cost();

-- ---------------------------------------------------------------- 4. SetSalesSettings (168) with the option, and its read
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
        'customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops','sell_from') ORDER BY x LIMIT 1;
    IF bad IS NULL AND NOT (jsonb_typeof(q->'expected_revision') IS NOT DISTINCT FROM 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$') THEN bad := 'expected_revision'; END IF;
    IF bad IS NULL AND q ? 'walk_in_customer_id' AND NOT ops._s4_uuid(q->'walk_in_customer_id') THEN bad := 'walk_in_customer_id'; END IF;
    FOREACH k IN ARRAY ARRAY['price_needs_second_person','customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops'] LOOP
        IF bad IS NULL AND q ? k AND jsonb_typeof(q->k) <> 'boolean' THEN bad := k; END IF;
    END LOOP;
    IF bad IS NULL AND q ? 'max_discount_percent' AND NOT (jsonb_typeof(q->'max_discount_percent') = 'string'
         AND (q->>'max_discount_percent') COLLATE "C" ~ '^(100([.]0{1,2})?|[1-9]?[0-9]([.][0-9]{1,2})?)$') THEN bad := 'max_discount_percent'; END IF;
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
    IF prev.id IS NOT NULL AND (nxt.walk_in_customer_id, nxt.price_needs_second_person, nxt.max_discount_percent, nxt.customer_credit_allowed, nxt.walk_in_unpaid_stops_next_sale, nxt.cash_only_into_own_drawer, nxt.sale_below_cost_stops)
         = (prev.walk_in_customer_id, prev.price_needs_second_person, prev.max_discount_percent, prev.customer_credit_allowed, prev.walk_in_unpaid_stops_next_sale, prev.cash_only_into_own_drawer, prev.sale_below_cost_stops)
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
        customer_credit_allowed,walk_in_unpaid_stops_next_sale,cash_only_into_own_drawer,sale_below_cost_stops,predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (sid,p_tenant,1,at,at,biz,exp+1,nxt.walk_in_customer_id,nxt.price_needs_second_person,nxt.max_discount_percent,
        nxt.customer_credit_allowed,nxt.walk_in_unpaid_stops_next_sale,nxt.cash_only_into_own_drawer,nxt.sale_below_cost_stops,prev.id,rcp,mk);
    INSERT INTO com.sales_setting_site (id,tenant_id,sales_setting_id,site_id,location_id)
      SELECT gen_random_uuid(), p_tenant, sid, (e->>'site_id')::uuid, (e->>'location_id')::uuid FROM jsonb_array_elements(places) e;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'SetSalesSettings', 'com.sales_setting', sid, h);
    RETURN QUERY SELECT sid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DROP FUNCTION api.sales_settings(text, uuid, uuid);
CREATE FUNCTION api.sales_settings(p_subject text, p_tenant uuid, p_business uuid)
RETURNS TABLE (setting_id uuid, revision bigint, changed_at timestamptz, walk_in_customer_id uuid, walk_in_customer_name text, price_needs_second_person boolean,
               max_discount_percent text, customer_credit_allowed boolean, walk_in_unpaid_stops_next_sale boolean, cash_only_into_own_drawer boolean, sale_below_cost_stops boolean, sell_from jsonb)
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
          WHERE st.tenant_id=p_tenant AND st.business_id=p_business);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. what the price screen reads (172), with the option and the costs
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

-- ---------------------------------------------------------------- 6. the lines sold below cost
-- Rows, newest first, 500 a page, in the shape of the other sales reports: id (the line), order_id, order_code, sold_at, day, item_id, item_label, qty, unit, net, cost, loss.
CREATE FUNCTION api.ui_below_cost(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); as_of_time timestamptz := coalesce(p_as_of, statement_timestamp()); place iam.scope_registry;
        is_owner boolean; only_entity uuid; orders uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PostJournal']);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: sales are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL) OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid sales report request' USING ERRCODE='22023'; END IF;
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', as_of_time, 'complete', false, 'rows', '[]'::jsonb); END IF;
    -- R-08 grants do not inherit: staff select exactly the scope their grant names
    IF NOT is_owner AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END) OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business) OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;

    SELECT array_agg(o.id) INTO orders FROM com.customer_order o
     WHERE o.tenant_id=p_tenant AND o.business_id=p_business AND o.created_at<=as_of_time AND (p_site IS NULL OR o.site_id=p_site) AND (only_entity IS NULL OR o.entity_id=only_entity)
       AND NOT EXISTS (SELECT FROM com.order_cancellation z WHERE z.tenant_id=p_tenant AND z.order_id=o.id AND z.created_at<=as_of_time);
    WITH short AS MATERIALIZED (
        SELECT l.id, o.id AS order_id, o.order_code, o.sold_at, to_date(right(o.code_prefix, 6), 'YYMMDD') AS day, o.site_id, o.entity_id, o.currency, l.item_id, l.uom_id, l.qty, l.net_amount AS net, c.cost,
               row_number() OVER (ORDER BY o.sold_at DESC, o.id, l.line_no) AS n
          FROM api._order_line_costs(p_tenant, orders) c JOIN com.order_line l ON l.tenant_id=p_tenant AND l.order_id=c.order_id AND l.line_no=c.line_no
          JOIN com.customer_order o ON o.tenant_id=p_tenant AND o.id=l.order_id WHERE l.net_amount<c.cost)
    SELECT jsonb_build_object('as_of', as_of_time, 'page', p_page, 'snapshot', (SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant, p_scope, p_business, p_site, extract(epoch FROM as_of_time),
                 (SELECT string_agg(id::text, ',' ORDER BY id) FROM short))::text, 'UTF8')), 'hex')),
        'next_page', CASE WHEN (SELECT count(*) FROM short)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END, 'complete', p_page=0 AND (SELECT count(*) FROM short)<=500, 'business_id', p_business, 'site_id', p_site,
        'rows', coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'order_id', z.order_id, 'order_code', z.order_code, 'sold_at', z.sold_at, 'day', z.day, 'item_id', z.item_id, 'item_label', i.name,
                 'qty', trim_scale(z.qty)::text, 'unit', u.unit_code, 'net', trim_scale(z.net)::text, 'cost', trim_scale(z.cost)::text, 'loss', trim_scale(z.cost-z.net)::text,
                 'business_id', p_business, 'site_id', z.site_id, 'site_label', s.name, 'entity_label', e.legal_name, 'currency', z.currency) ORDER BY z.n), '[]'))
      INTO result FROM short z JOIN org.site s ON s.tenant_id=p_tenant AND s.id=z.site_id JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=z.entity_id
      JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id
     WHERE z.n>p_page::bigint*500 AND z.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._order_line_costs(uuid,uuid[])','api._sees_sale_cost(text,uuid,uuid)','api._price_costs_now(uuid,uuid,uuid,timestamptz)','api.sales_settings(text,uuid,uuid)',
                             'api.ui_below_cost(text,uuid,uuid,uuid,uuid,timestamptz,integer,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.sales_settings(text, uuid, uuid), api.ui_below_cost(text, uuid, uuid, uuid, uuid, timestamptz, integer, text) TO c10_app_writer;
