-- 187 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): two choices of a business about returns.
-- Sources: K-170 (3) and (5) as ruled on 2026-12-25 (paper and time limit are options, default not required and none), H-21.34, H-20.3. Requires 182 to 186.
--   * return_paper_required, default no. With yes, a sale is taken back (CancelOrder) or some of its goods come back (AcceptReturn) only with the slip of 186, for exactly
--     this return: 23514 return_paper_required. A slip that is given is read whatever the choice is: another return, another shop or another command is 23514
--     return_slip_mismatch (DETAIL the first member that differs), a slip of a return that was made is 23505 return_slip_used. Other papers are kept by link as before.
--   * return_days_limit, default none. A return is asked for at the latest that many days after the day of the sale, in days of the business; 0 is the day itself:
--     23514 return_too_late, DETAIL the last day. The day somebody ASKED counts, not the day it was approved or done: a slow approval costs the customer nothing.
--     The request is refused when it is made, and the database refuses the return itself, whoever writes it.
--   * Both stand for the return of a sale that was made before the choice: what counts is the choice in force when the goods come back.
--   * the money (180, 184) asks for no paper of its own and has no limit: it follows a return that was allowed.
-- K-3: replaces api.set_sales_settings and api.ui_sales_setup (182), api._cancel_order_plan, api._accept_return_plan and api.ui_b04_effect_basis (183) and api.ui_sale (185), each by
--   body hash. api.sales_settings (182) gets two more result columns, so it is dropped and made again with the same owner and grant. Everything else in them is as it was.
-- Renumbering: the file name and the '187' in the messages. Tests: tests/b05-return-choices-postgres.mjs (receipt key b05_return_choices_postgres).

DO $check$ DECLARE x record; BEGIN
    IF to_regprocedure('ops.sale_return_slip_schema()') IS NULL OR to_regclass('com.return_case') IS NULL THEN RAISE EXCEPTION '187 requires 182 to 186' USING ERRCODE='55000'; END IF;
    FOR x IN SELECT * FROM (VALUES
        ('api.set_sales_settings(text,uuid,jsonb,text)', 'e65450769bf41a283a314ffb509a2a338132767662c0f4a98e19f35957bd9bfa'),
        ('api.sales_settings(text,uuid,uuid)', 'c79d35722f5ef1ad0d57ddb881110973682ec44cdfcbe2e9a87f7e23d87e3368'),
        ('api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)', '909b17e93c4f9ba9a906413bfdc7b8f833540ab6574d1955eda80aa480d09083'),
        ('api._cancel_order_plan(uuid,jsonb)', '0259e05e7cbac21927f10ee81216db8df226893b5c5bbf64be34dbc4f3136d1c'),
        ('api._accept_return_plan(uuid,jsonb)', '1f7d2de52b207eae540c3bf82eefb3d7fb9f147e3988ce773ccbdee09ebb0aa6'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', '2f3e0fb2f9e1dc43cfdbe464b431df7b37936978c4a47b2404d5d1c4fa6b9587'),
        ('api.ui_sale(text,uuid,uuid,uuid)', '9eb1705905efe954715e0a6e95fe6bd442cb45c2a91d26701eb74815e04da40d')) v(f, h) LOOP
        IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(x.f)) IS DISTINCT FROM x.h THEN
            RAISE EXCEPTION '187 base differs from the reviewed body of 182, 183 or 185: %', x.f USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the choices
ALTER TABLE com.sales_setting ADD COLUMN return_paper_required boolean NOT NULL DEFAULT false,
    ADD COLUMN return_days_limit integer CONSTRAINT sales_setting_return_days_limit CHECK (return_days_limit BETWEEN 0 AND 3650);

-- ---------------------------------------------------------------- 2. the rules (private; they write nothing)
-- the last day somebody can ask for a return of this sale; NULL without a limit
CREATE FUNCTION api._return_last_day(p_tenant uuid, p_order uuid) RETURNS date
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o com.customer_order; days integer;
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = p_order;
    SELECT x.return_days_limit INTO days FROM com.sales_setting x WHERE x.tenant_id = p_tenant AND x.business_id = o.business_id ORDER BY x.revision DESC LIMIT 1;
    IF days IS NULL THEN RETURN NULL; END IF;
    RETURN api._business_day(p_tenant, o.business_id, o.sold_at) + days;
END $$;
CREATE FUNCTION api._return_in_time(p_tenant uuid, p_order uuid, p_asked_at timestamptz) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE d date := api._return_last_day(p_tenant, p_order);
BEGIN
    IF d IS NOT NULL AND api._business_day(p_tenant, (SELECT o.business_id FROM com.customer_order o WHERE o.tenant_id = p_tenant AND o.id = p_order), p_asked_at) > d THEN
        RAISE EXCEPTION 'return_too_late' USING ERRCODE='23514', DETAIL=d::text; END IF;
END $$;
-- the paper of one return; the writers call it under the lock of the sale, and a slip names its sale, so no slip serves twice
CREATE FUNCTION api._return_paper_stands(p_tenant uuid, p_business uuid, p_site uuid, p_command text, q jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE paper uuid := coalesce(q->>'evidence_id', q#>>'{evidence_ids,0}')::uuid; doc jsonb; at_site uuid; said jsonb; real jsonb; k text;
BEGIN
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb, s.site_id INTO doc, at_site FROM ops.artifact_provenance v JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = v.artifact_id
      JOIN iam.scope_registry s ON s.tenant_id = p_tenant AND s.id = v.scope_id WHERE v.tenant_id = p_tenant AND v.artifact_id = paper AND v.kind = 'SALE_RETURN_SLIP';
    IF NOT FOUND THEN
        IF coalesce((SELECT x.return_paper_required FROM com.sales_setting x WHERE x.tenant_id = p_tenant AND x.business_id = p_business ORDER BY x.revision DESC LIMIT 1), false) THEN
            RAISE EXCEPTION 'return_paper_required' USING ERRCODE='23514'; END IF;
        RETURN; END IF;
    IF at_site IS DISTINCT FROM p_site THEN RAISE EXCEPTION 'return_slip_mismatch' USING ERRCODE='23514', DETAIL='site_id'; END IF;
    IF doc->>'command' <> p_command THEN RAISE EXCEPTION 'return_slip_mismatch' USING ERRCODE='23514', DETAIL='command'; END IF;
    said := api._return_slip_facts(p_command, doc->'request'); real := q - 'evidence_id' - 'evidence_ids' - 'review_id';
    SELECT x INTO k FROM jsonb_object_keys(said || real) x WHERE said->x IS DISTINCT FROM real->x ORDER BY x COLLATE "C" LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'return_slip_mismatch' USING ERRCODE='23514', DETAIL=k; END IF;
    IF EXISTS (SELECT FROM com.return_case r WHERE r.tenant_id = p_tenant AND r.evidence_id = paper) THEN RAISE EXCEPTION 'return_slip_used' USING ERRCODE='23505'; END IF;
END $$;

-- ---------------------------------------------------------------- 3. the time limit, behind both writers
CREATE FUNCTION com.check_return_in_time() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._return_in_time(NEW.tenant_id, NEW.order_id, coalesce((SELECT r.created_at FROM pol.action_request r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id), clock_timestamp()));
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION com.check_return_in_time() FROM PUBLIC;
CREATE TRIGGER check_return_in_time BEFORE INSERT ON com.order_cancellation FOR EACH ROW EXECUTE FUNCTION com.check_return_in_time();
CREATE TRIGGER check_return_in_time BEFORE INSERT ON com.return_case FOR EACH ROW EXECUTE FUNCTION com.check_return_in_time();

-- ---------------------------------------------------------------- 4. SetSalesSettings (182) with the two choices, its read and the screen's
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
        'customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops','return_paper_required','return_days_limit','sell_from') ORDER BY x LIMIT 1;
    IF bad IS NULL AND NOT (jsonb_typeof(q->'expected_revision') IS NOT DISTINCT FROM 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$') THEN bad := 'expected_revision'; END IF;
    IF bad IS NULL AND q ? 'walk_in_customer_id' AND NOT ops._s4_uuid(q->'walk_in_customer_id') THEN bad := 'walk_in_customer_id'; END IF;
    FOREACH k IN ARRAY ARRAY['price_needs_second_person','customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sale_below_cost_stops','return_paper_required'] LOOP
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
            nxt.return_paper_required, coalesce(nxt.return_days_limit, -1))
         = (prev.walk_in_customer_id, prev.price_needs_second_person, prev.max_discount_percent, prev.customer_credit_allowed, prev.walk_in_unpaid_stops_next_sale, prev.cash_only_into_own_drawer, prev.sale_below_cost_stops,
            prev.return_paper_required, coalesce(prev.return_days_limit, -1))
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
        customer_credit_allowed,walk_in_unpaid_stops_next_sale,cash_only_into_own_drawer,sale_below_cost_stops,return_paper_required,return_days_limit,predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (sid,p_tenant,1,at,at,biz,exp+1,nxt.walk_in_customer_id,nxt.price_needs_second_person,nxt.max_discount_percent,
        nxt.customer_credit_allowed,nxt.walk_in_unpaid_stops_next_sale,nxt.cash_only_into_own_drawer,nxt.sale_below_cost_stops,nxt.return_paper_required,nxt.return_days_limit,prev.id,rcp,mk);
    INSERT INTO com.sales_setting_site (id,tenant_id,sales_setting_id,site_id,location_id)
      SELECT gen_random_uuid(), p_tenant, sid, (e->>'site_id')::uuid, (e->>'location_id')::uuid FROM jsonb_array_elements(places) e;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'SetSalesSettings', 'com.sales_setting', sid, h);
    RETURN QUERY SELECT sid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DROP FUNCTION api.sales_settings(text, uuid, uuid);
CREATE FUNCTION api.sales_settings(p_subject text, p_tenant uuid, p_business uuid)
RETURNS TABLE (setting_id uuid, revision bigint, changed_at timestamptz, walk_in_customer_id uuid, walk_in_customer_name text, price_needs_second_person boolean,
               max_discount_percent text, customer_credit_allowed boolean, walk_in_unpaid_stops_next_sale boolean, cash_only_into_own_drawer boolean, sale_below_cost_stops boolean, sell_from jsonb, return_paper_required boolean, return_days_limit integer)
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
          WHERE st.tenant_id=p_tenant AND st.business_id=p_business), coalesce(cur.return_paper_required, false), cur.return_days_limit;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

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
                 'return_paper_required', s.return_paper_required, 'return_days_limit', s.return_days_limit,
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

-- ---------------------------------------------------------------- 5. what a return is (183), with its paper; what is approved, in time
CREATE OR REPLACE FUNCTION api._cancel_order_plan(p_tenant uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o com.customer_order; r jsonb := q - 'review_id'; amt text; mv jsonb;
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'cancel_order_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id = p_tenant AND c.order_id = o.id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM com.return_case r WHERE r.tenant_id = p_tenant AND r.order_id = o.id) THEN RAISE EXCEPTION 'order_partly_returned' USING ERRCODE='23514'; END IF;
    IF q ? 'evidence_id' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'cancel_order_evidence_unknown' USING ERRCODE='23503'; END IF;
    PERFORM api._return_paper_stands(p_tenant, o.business_id, o.site_id, 'CancelOrder', q);
    amt := trim_scale(o.net_amount)::text;
    SELECT jsonb_agg(m.id ORDER BY m.movement_slot COLLATE "C") INTO mv FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = o.occurrence_id;
    RETURN jsonb_build_object('request', r, 'amount', amt, 'currency', o.currency, 'effect_digest', api._payload_hash(jsonb_build_object('action', 'CancelOrder', 'tenant_id', p_tenant,
             'request', r, 'amount', amt, 'currency', o.currency, 'journal_id', o.journal_id, 'movements', mv)));
END $$;

CREATE OR REPLACE FUNCTION api._accept_return_plan(p_tenant uuid, q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE o com.customer_order; ol com.order_line; r jsonb := q - 'review_id'; l jsonb; n int := 0; seen jsonb := '{}'::jsonb; was numeric; now_ numeric; qt numeric; g numeric; d numeric; net numeric; tot_g numeric := 0; tot_n numeric := 0;
        m record; whole numeric; a numeric; b numeric; c0 numeric; lo numeric; hi numeric; v numeric; cost numeric; parts jsonb; lines jsonb := '[]'::jsonb; E12 constant numeric := 1000000000000;
BEGIN
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'order_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'return_order_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM com.order_cancellation c WHERE c.tenant_id = p_tenant AND c.order_id = o.id) THEN RAISE EXCEPTION 'order_already_cancelled' USING ERRCODE='23505'; END IF;
    IF q ? 'evidence_ids' AND NOT EXISTS (SELECT FROM ops.evidence_artifact e WHERE e.tenant_id = p_tenant AND e.id = (q#>>'{evidence_ids,0}')::uuid) THEN
        RAISE EXCEPTION 'return_evidence_unknown' USING ERRCODE='23503'; END IF;
    PERFORM api._return_paper_stands(p_tenant, o.business_id, o.site_id, 'AcceptReturn', q);
    FOR l IN SELECT e FROM jsonb_array_elements(q->'return_lines') WITH ORDINALITY y(e, k) ORDER BY k LOOP
        n := n + 1; qt := (l->>'qty')::numeric;
        SELECT x.* INTO ol FROM com.order_line x WHERE x.tenant_id = p_tenant AND x.order_id = o.id AND x.id = (l->>'original_line_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'return_line_unknown' USING ERRCODE='23503', DETAIL='line '||n; END IF;
        IF ol.uom_id <> (l->>'uom_id')::uuid THEN RAISE EXCEPTION 'return_unit_mismatch' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        IF scale(qt) > (SELECT u.precision FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = ol.uom_id) THEN RAISE EXCEPTION 'return_qty_precision' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        was := coalesce((seen->>ol.id::text)::numeric, (SELECT sum(x.qty) FROM com.return_line x WHERE x.tenant_id = p_tenant AND x.original_line_id = ol.id), 0); now_ := was + qt;
        IF now_ > ol.qty THEN RAISE EXCEPTION 'return_more_than_sold' USING ERRCODE='23514', DETAIL='line '||n||': '||trim_scale(ol.qty - was)::text; END IF;
        seen := seen || jsonb_build_object(ol.id::text, now_::text);
        -- shares of one running total, so that all shares together are the whole
        net := round(ol.net_amount * now_ / ol.qty, 2) - round(ol.net_amount * was / ol.qty, 2);
        d := round(ol.discount * now_ / ol.qty, 2) - round(ol.discount * was / ol.qty, 2); g := net + d;
        -- the goods of this line as they went out, first lot first
        SELECT sum(x.qty) INTO whole FROM inv.movement x WHERE x.tenant_id = p_tenant AND x.occurrence_id = o.occurrence_id AND split_part(split_part(x.movement_slot, ':', 2), '.', 1) = ol.line_no::text;
        IF mod(was * whole * E12, ol.qty) <> 0 OR mod(now_ * whole * E12, ol.qty) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        a := div(was * whole * E12, ol.qty) * 0.000000000001; b := div(now_ * whole * E12, ol.qty) * 0.000000000001;
        c0 := 0; cost := 0; parts := '[]'::jsonb;
        FOR m IN SELECT x.id, x.qty, x.uom_id, k.lot_id, c.base_value FROM inv.movement x JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = x.from_account_id JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = x.id
                  WHERE x.tenant_id = p_tenant AND x.occurrence_id = o.occurrence_id AND split_part(split_part(x.movement_slot, ':', 2), '.', 1) = ol.line_no::text
                  ORDER BY coalesce(nullif(split_part(split_part(x.movement_slot, ':', 2), '.', 2), '')::int, 0) LOOP
            lo := greatest(a, c0) - c0; hi := least(b, c0 + m.qty) - c0;
            IF hi > lo THEN
                v := round(m.base_value * hi / m.qty, 8) - round(m.base_value * lo / m.qty, 8);
                IF v <= 0 THEN RAISE EXCEPTION 'return_qty_too_small' USING ERRCODE='23514', DETAIL='line '||n; END IF;
                cost := cost + v;
                parts := parts || jsonb_strip_nulls(jsonb_build_object('movement_id', m.id, 'lot_id', m.lot_id, 'uom_id', m.uom_id, 'qty', trim_scale(hi - lo)::text, 'value', trim_scale(v)::text)); END IF;
            c0 := c0 + m.qty;
        END LOOP;
        IF g <= 0 OR cost <= 0 THEN RAISE EXCEPTION 'return_qty_too_small' USING ERRCODE='23514', DETAIL='line '||n; END IF;
        tot_g := tot_g + g; tot_n := tot_n + net;
        lines := lines || jsonb_build_object('line_no', ol.line_no, 'line', ol.id, 'item_id', ol.item_id, 'before', trim_scale(was)::text, 'gross', trim_scale(g)::text, 'net', trim_scale(net)::text, 'cost', trim_scale(cost)::text, 'parts', parts);
    END LOOP;
    RETURN jsonb_build_object('request', r, 'amount', trim_scale(tot_n)::text, 'gross', trim_scale(tot_g)::text, 'currency', o.currency, 'lines', lines, 'effect_digest', api._payload_hash(jsonb_build_object(
             'action', 'AcceptReturn', 'tenant_id', p_tenant, 'request', r, 'amount', trim_scale(tot_n)::text, 'currency', o.currency, 'journal_id', o.journal_id, 'lines', lines)));
END $$;

CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb; asked boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','RecordOperatingExpense','CancelOrder','AcceptReturn') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    PERFORM api._aud_context(p_tenant);
    IF p_action = 'PublishBudget' THEN
        IF (q->>'entity_id') COLLATE "C" !~ uu OR (q->>'period_id') COLLATE "C" !~ uu OR q->>'purpose_key' IS NULL OR q->>'approved_amount' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT l.base_currency INTO cur FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
        SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
         WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
        q := jsonb_build_object('entity_id',q->'entity_id','period_id',q->'period_id','purpose_key',q->'purpose_key','approved_amount',q->'approved_amount','currency',cur);
        d := tre.publish_budget_digest(p_tenant, q, ver); amt := q->>'approved_amount';
    ELSIF p_action = 'ReserveHeadroom' THEN
        IF (q->>'budget_envelope_id') COLLATE "C" !~ uu OR q->>'amount' IS NULL OR q->>'purpose_ref' IS NULL OR q->>'expires_at' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
        BEGIN PERFORM (q->>'expires_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_build_object('entity_id',env.entity_id::text,'budget_envelope_id',env.id::text,'amount',q->'amount','currency',env.currency::text,
                                'purpose_ref',q->'purpose_ref','expires_at',q->'expires_at');
        d := tre.reserve_headroom_digest(p_tenant, q); amt := q->>'amount'; cur := env.currency;
    ELSIF p_action = 'ApproveOpening' THEN
        IF (q->>'batch_id') COLLATE "C" !~ uu OR q->>'batch_id' IS NULL THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: an opening is approved and posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', q->>'batch_id')) THEN
            RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
        plan := api._opening_posting_plan(p_tenant, (q->>'batch_id')::uuid);
        q := jsonb_build_object('batch_id', q->'batch_id'); d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'AuthorizePurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an order is authorized only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._purchase_order_plan(p_tenant, api._purchase_order_request(q));
        d := plan->>'effect_digest'; amt := plan->>'approved_limit'; cur := plan->>'currency';
    ELSIF p_action = 'RecordReceiptEvidence' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are received only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._goods_receipt_plan(p_tenant, api._goods_receipt_request(q), clock_timestamp());
        -- within the order the command asks for no approval, so none is opened
        IF jsonb_array_length(plan->'above_order') = 0 THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordDirectPurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are bought without an order only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._direct_purchase_plan(p_tenant, api._direct_purchase_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is recorded only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._operating_expense_plan(p_tenant, api._operating_expense_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordManualBankTender','AllocateOpenItem') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := CASE p_action WHEN 'RecordManualBankTender' THEN api._manual_bank_tender_plan(p_tenant, api._manual_bank_tender_request(q))
                              ELSE api._advance_use_plan(p_tenant, api._open_item_allocation_request(q)) END;
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'CancelOrder' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._cancel_order_plan(p_tenant, api._cancel_order_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'AcceptReturn' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods come back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._accept_return_plan(p_tenant, api._accept_return_request(q));
        PERFORM api._return_in_time(p_tenant, (q->>'order_id')::uuid, clock_timestamp());
        q := plan->'request'; d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordDisposition','ApproveCountAdjustment') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: waste and count differences are posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the approval's amount is a ceiling a person names (K-152 (5)): it is part of the approval, not of the request the writer reads.
        -- Without it the writer's own request is prepared, so a command sent again finds the same approval after it was used.
        asked := q ? 'approved_limit'; amt := q->>'approved_limit'; q := q - 'approved_limit';
        IF asked AND (amt IS NULL OR amt COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,6})?$' OR amt::numeric = 0) THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF p_action = 'RecordDisposition' THEN
            plan := api._disposition_plan(p_tenant, api._disposition_request(q), clock_timestamp());
            IF asked AND EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=(plan->>'evidence_id')::uuid) THEN
                RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        ELSE
            plan := api._count_adjustment_plan(p_tenant, api._count_adjustment_request(q));
            IF asked AND EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id=p_tenant AND x.discrepancy_id IN (SELECT (z->>'discrepancy_id')::uuid FROM jsonb_array_elements(plan->'lines') z)) THEN
                RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
            -- C-209 names the review itself: the newest approval of exactly this document that the caller did not give. Whether it still holds is the
            -- writer's question. No approval: the nil id, and the writer answers with its own hold.
            IF NOT asked THEN
                q := q || jsonb_build_object('review_id', coalesce((SELECT v.id FROM pol.review_decision v JOIN pol.action_request r ON r.tenant_id=p_tenant AND r.id=v.request_id
                       WHERE v.tenant_id=p_tenant AND v.decision='APPROVE' AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                         AND NOT EXISTS (SELECT FROM pol.review_decision o JOIN iam._tenant_actor(p_subject, p_tenant) x ON x.principal_id=o.reviewer_id
                                          WHERE o.tenant_id=p_tenant AND o.request_id=r.id AND o.decision='APPROVE')
                       ORDER BY v.reviewed_at DESC, v.id LIMIT 1), '00000000-0000-0000-0000-000000000000')); END IF;
        END IF;
        d := plan->>'effect_digest'; cur := plan->>'currency';
    ELSE
        IF (q->>'party_id') COLLATE "C" !~ uu OR q->>'credit_limit' IS NULL OR q->>'currency' IS NULL OR q->>'valid_from' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        BEGIN PERFORM (q->>'valid_from')::timestamptz, (q->>'valid_to')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_strip_nulls(jsonb_build_object('party_id',q->'party_id','scope_id',p_scope::text,'credit_limit',q->'credit_limit','currency',q->'currency',
                                'valid_from',q->'valid_from','valid_to',q->'valid_to'));
        SELECT coalesce(max(c.version),0)+1 INTO ver FROM tre.credit_policy c WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,p_scope);
        d := tre.credit_policy_digest(p_tenant, q, ver); amt := q->>'credit_limit'; cur := q->>'currency';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT amt, cur, d, q;
END $$;

-- ---------------------------------------------------------------- 6. one sale (185), with the rules of its business
CREATE OR REPLACE FUNCTION api.ui_sale(p_subject text, p_tenant uuid, p_scope uuid, p_order uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; o com.customer_order; me uuid; z com.order_cancellation; st com.sales_setting; owner_reads boolean; asked jsonb := '[]'; parts jsonb := '[]'; hands uuid[]; partly boolean; step record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['CommitOrder','RecordCashTender','CancelOrder','AcceptReturn','RecordVerifiedRefund','SetSalesSettings','PostJournal']);
    owner_reads := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a sale is read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_order IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    SELECT x.* INTO o FROM com.customer_order x WHERE x.tenant_id=p_tenant AND x.id=p_order;
    -- an unknown sale and one of another place are refused alike
    IF NOT FOUND OR (place.site_id IS NOT NULL AND place.site_id<>o.site_id) OR (place.business_id IS NOT NULL AND place.business_id<>o.business_id) OR (place.entity_id IS NOT NULL AND place.entity_id<>o.entity_id)
       OR (NOT owner_reads AND place.scope_kind NOT IN ('SITE','BUSINESS')) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.* INTO z FROM com.order_cancellation x WHERE x.tenant_id=p_tenant AND x.order_id=o.id;
    SELECT x.* INTO st FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=o.business_id ORDER BY x.revision DESC LIMIT 1;
    partly := EXISTS (SELECT FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id);
    -- asked for and not done yet (K-156): the whole question comes back, so closing the page forgets nothing. An approval by somebody who had a hand in the sale
    -- does not count (179), and the page says so before anybody presses the button
    IF z.id IS NULL THEN
        hands := com.sale_hands(p_tenant, o.id);
        SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                 'can_finish', k.can_finish AND NOT v.involved, 'approver_involved', v.involved, 'return', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]') INTO asked
          FROM api._ui_open_requests(p_subject, p_tenant, 'CancelOrder') k
          CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=k.request_id AND d.decision='APPROVE' AND d.reviewer_id = ANY (hands)) AS involved) v
         WHERE k.document->>'order_id' = o.id::text AND NOT partly;   -- after a part came back nobody can take back the whole (183)
        PERFORM api._aud_context(p_tenant);
        -- the same for a part. When another part came back in between, this one is another return than the one that was approved, and has to be asked again
        SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                 'can_finish', k.can_finish AND NOT v.involved AND v.stands, 'approver_involved', v.involved, 'outdated', NOT v.stands, 'return', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]') INTO parts
          FROM api._ui_open_requests(p_subject, p_tenant, 'AcceptReturn') k
          CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=k.request_id AND d.decision='APPROVE' AND d.reviewer_id = ANY (hands)) AS involved,
                                     api._return_request_stands(p_tenant, k.request_id, k.document) AS stands) v
         WHERE k.document->>'order_id' = o.id::text;
        PERFORM api._aud_context(p_tenant);
    END IF;
    -- the next cash to give back for a part: the newest return that is still owed something, out of the payment that covers it with the fewest steps.
    -- A return this person approved comes last: they may not give its money (184)
    SELECT r.id AS return_id, a.tender_id, t.actual_at, t.currency, least(r.owed, a.rest) AS amount INTO step
      FROM (SELECT x.id, x.returned_at, x.approver_id, com.return_owed_back(p_tenant, x.id) AS owed FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id) r
      JOIN (SELECT y.id, y.tender_id, y.amount - coalesce((SELECT sum(b.amount) FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=y.id), 0) AS rest
              FROM fin.open_item_allocation y WHERE y.tenant_id=p_tenant AND y.open_item_id=o.open_item_id AND y.original_allocation_id IS NULL) a ON a.rest>0
      JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id
     WHERE r.owed>0 ORDER BY (r.approver_id=me), r.returned_at DESC, r.id, (a.rest>=r.owed) DESC, t.actual_at DESC, a.id LIMIT 1;
    SELECT jsonb_build_object('complete', true, 'as_of', clock_timestamp(), 'requests', asked, 'return_requests', parts,
        -- what this business asks for a return, and the last day somebody can ask for one; null: no limit
        'return_rules', jsonb_build_object('paper_required', coalesce(st.return_paper_required, false), 'days_limit', st.return_days_limit, 'last_day', api._return_last_day(p_tenant, o.id),
            'too_late', coalesce(api._business_day(p_tenant, o.business_id, clock_timestamp()) > api._return_last_day(p_tenant, o.id), false)),
        -- some of the goods came back: when, why, how much of what, and what became of it
        'returned', trim_scale(com.bill_returned(p_tenant, o.open_item_id))::text,
        'returns', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'returned_at', x.returned_at, 'reason', x.reason, 'net', trim_scale(x.net_amount)::text,
                      'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', n.line_no, 'item_label', i.name, 'qty', trim_scale(n.qty)::text, 'unit', u.unit_code, 'condition', n.condition, 'disposition', n.disposition,
                                  'net', trim_scale(n.net_amount)::text) ORDER BY n.line_no) FROM com.return_line n JOIN com.order_line l ON l.tenant_id=p_tenant AND l.id=n.original_line_id
                                  JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=n.uom_id WHERE n.tenant_id=p_tenant AND n.parent_id=x.id)) ORDER BY x.returned_at, x.id), '[]')
                      FROM com.return_case x WHERE x.tenant_id=p_tenant AND x.order_id=o.id),
        'refund', CASE WHEN step.return_id IS NOT NULL THEN jsonb_build_object('return_id', step.return_id, 'tender_id', step.tender_id, 'paid_at', step.actual_at, 'amount', trim_scale(step.amount)::text, 'currency', step.currency,
            'all', trim_scale((SELECT coalesce(sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END), 0) FROM fin.open_item_allocation a WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id)
                              - (o.net_amount - com.bill_returned(p_tenant, o.open_item_id)))::text,
            'cash_only_from_own_drawer', st.cash_only_into_own_drawer, 'drawers', api._sales_drawers(p_tenant, o.site_id, me)) END,
        -- taken back: when and why, and each payment that is still to be given back, whole, with the drawers of this shop it can go out of
        'cancellation', CASE WHEN z.id IS NOT NULL THEN jsonb_build_object('id', z.id, 'cancelled_at', z.cancelled_at, 'reason', z.reason, 'paid', trim_scale(z.paid_amount)::text,
            'cash_only_from_own_drawer', st.cash_only_into_own_drawer, 'drawers', api._sales_drawers(p_tenant, o.site_id, me),
            'give_back', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', a.tender_id, 'paid_at', t.actual_at, 'amount', trim_scale(a.amount)::text, 'currency', t.currency) ORDER BY t.actual_at, a.id), '[]')
                            FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id AND a.original_allocation_id IS NULL
                             AND NOT EXISTS (SELECT FROM fin.open_item_allocation b WHERE b.tenant_id=p_tenant AND b.original_allocation_id=a.id))) END, 'id', o.id, 'order_code', o.order_code, 'sold_at', o.sold_at, 'business_id', o.business_id, 'business_label', b.name, 'site_id', o.site_id, 'site_label', s.name, 'entity_label', e.legal_name,
        'customer_id', o.customer_id, 'customer_label', c.name, 'on_credit', o.on_credit, 'currency', o.currency, 'gross', trim_scale(o.gross_amount)::text, 'discount', trim_scale(o.discount_amount)::text,
        'net', trim_scale(o.net_amount)::text, 'owed', trim_scale(api._order_unpaid(p_tenant, o.open_item_id))::text,
        'lines', (SELECT jsonb_agg(jsonb_build_object('id', l.id, 'line_no', l.line_no, 'item_id', l.item_id, 'uom_id', l.uom_id, 'precision', u.precision, 'left', trim_scale(l.qty - k.back)::text, 'returned', trim_scale(k.back)::text, 'item_label', i.name, 'qty', trim_scale(l.qty)::text, 'unit', u.unit_code, 'unit_price', trim_scale(l.unit_price)::text,
                    'gross', trim_scale(l.gross_amount)::text, 'discount', trim_scale(l.discount)::text, 'net', trim_scale(l.net_amount)::text) ORDER BY l.line_no)
                    FROM com.order_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id
                    CROSS JOIN LATERAL (SELECT coalesce(sum(n.qty), 0) AS back FROM com.return_line n WHERE n.tenant_id=p_tenant AND n.original_line_id=l.id) k WHERE l.tenant_id=p_tenant AND l.order_id=o.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tender_id', coalesce(r.id, a.tender_id), 'paid_at', coalesce(r.actual_at, t.actual_at), 'amount', trim_scale(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)::text) ORDER BY coalesce(r.actual_at, t.actual_at), a.id), '[]')
                       FROM fin.open_item_allocation a JOIN pay.tender t ON t.tenant_id=p_tenant AND t.id=a.tender_id LEFT JOIN pay.tender r ON r.tenant_id=p_tenant AND r.refund_of_allocation_id=a.original_allocation_id AND r.occurrence_id=a.occurrence_id
                      WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id))
      INTO result FROM org.business b, org.site s, org.legal_entity e, mdm.party c
     WHERE b.tenant_id=p_tenant AND b.id=o.business_id AND s.tenant_id=p_tenant AND s.id=o.site_id AND e.tenant_id=p_tenant AND e.id=o.entity_id AND c.tenant_id=p_tenant AND c.id=o.customer_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._return_last_day(uuid,uuid)','api._return_in_time(uuid,uuid,timestamptz)','api._return_paper_stands(uuid,uuid,uuid,text,jsonb)','api.sales_settings(text,uuid,uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.sales_settings(text, uuid, uuid) TO c10_app_writer;
