-- 175 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): schema com and the sales settings.
-- Sources: the Owner's L2-sale order (one walk-in customer per business; every choice that can go two ways is an option with a default), D-03,
-- H-21.34, H-20.3. Put to control in K_Corrections with the other sale recommendations.
--
-- What it is: what a business says once, before it sells anything over the counter.
--   * T com.sales_setting: append-only revisions per (tenant, business); T com.sales_setting_site: from which location a site sells, per revision.
--   * SetSalesSettings (api.set_sales_settings; not in the Master's command index, control assigns the C number): one revision. Authority at the
--     BUSINESS scope. K-1 NONMONETARY SUPPORTED at birth and K-5 MANDATORY, as SetAccountRole (124): it posts nothing, every change is audited.
--   * api._sales_setting_at_work(tenant, business): private, for the sale and the price list. The newest revision; 55000 SALES_SETTINGS_MISSING.
--     It takes the business's settings lock in SHARE mode, so a change and a sale never cross: call it BEFORE any item, pool or slot lock.
--   * api._effect_rule(tenant, action, at) and api._has_effect_rule: private, the rule a sale and its cash post under.
--   * api.sales_settings(subject, tenant, business): the read of the settings screen; revision 0 with the defaults when nothing is set yet.
--
-- The settings (member: default; an absent member keeps what the previous revision said, in the first revision it takes the default):
--   * walk_in_customer_id: none, it must be named. A party with the active role 'customer' (of the tenant, the entity or the business), one per
--     business: a party that is the walk-in customer of another business now is refused, so what walk-ins owe is never mixed between businesses.
--   * price_needs_second_person: false. true: who prepared a price list may not approve it.
--   * max_discount_percent: 0. The largest discount a counter sale may give on the list value of a line, 0 to 100, two decimals.
--   * customer_credit_allowed: false. true: a named customer may leave with the bill open. A walk-in customer never may.
--   * walk_in_unpaid_stops_next_sale: true. A drawer with an unpaid walk-in sale starts no other sale. false: it does, and the bill stays open.
--   * cash_only_into_own_drawer: true. Cash from a customer is recorded only by the person who holds that drawer. false: also by another person
--     allowed to at that site.
--   * sell_from: the location of a site its counter sells from; the member replaces the whole list. A site that is not listed sells from its only
--     location; with several locations its sale is HELD until this says which one.
-- What is never a setting (H-20.3): balanced and single posting, no sale below zero stock without the item's own setting, append-only history.
-- Lock order: authority, key, com.sales_setting:<tenant> (writers only), com.sales_setting:<tenant>:<business>.
-- K-3: replaces no function. Renumbering: the file name and the two '175' in the registry rows at the end.
-- Tests: tests/b05-sales-settings-postgres.mjs (receipt key b05_sales_settings_postgres).

DO $check$ BEGIN
    IF to_regclass('mdm.party_role') IS NULL OR to_regclass('org.location') IS NULL OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL
       OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regprocedure('ops._s4_uuid(jsonb)') IS NULL OR to_regprocedure('mdm._tenant_root(uuid)') IS NULL THEN
        RAISE EXCEPTION '175 requires 061, 070, 084, 106 and 114' USING ERRCODE='55000'; END IF;
    IF to_regnamespace('com') IS NOT NULL THEN RAISE EXCEPTION '175 expects no schema com before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE SCHEMA com;
REVOKE ALL ON SCHEMA com FROM PUBLIC;
GRANT USAGE ON SCHEMA com TO c10_definer;

CREATE TABLE com.sales_setting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    business_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision >= 1),
    walk_in_customer_id uuid NOT NULL,
    price_needs_second_person boolean NOT NULL,
    max_discount_percent numeric(5,2) NOT NULL CONSTRAINT sales_setting_discount_range CHECK (max_discount_percent BETWEEN 0 AND 100),
    customer_credit_allowed boolean NOT NULL,
    walk_in_unpaid_stops_next_sale boolean NOT NULL,
    cash_only_into_own_drawer boolean NOT NULL,
    predecessor_id uuid,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT sales_setting_one_revision UNIQUE (tenant_id, business_id, revision),
    CONSTRAINT sales_setting_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT sales_setting_revision_chain CHECK ((revision = 1) = (predecessor_id IS NULL)),
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, walk_in_customer_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, predecessor_id) REFERENCES com.sales_setting(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX sales_setting_walk_in ON com.sales_setting (tenant_id, walk_in_customer_id);
CREATE INDEX sales_setting_predecessor ON com.sales_setting (tenant_id, predecessor_id) WHERE predecessor_id IS NOT NULL;
CREATE INDEX sales_setting_marker ON com.sales_setting (synthetic_marker_id);

CREATE TABLE com.sales_setting_site (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    sales_setting_id uuid NOT NULL,
    site_id uuid NOT NULL,
    location_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT sales_setting_site_once UNIQUE (tenant_id, sales_setting_id, site_id),
    FOREIGN KEY (tenant_id, sales_setting_id) REFERENCES com.sales_setting(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT sales_setting_site_location FOREIGN KEY (tenant_id, site_id, location_id) REFERENCES org.location(tenant_id, site_id, id) ON DELETE RESTRICT
);
CREATE INDEX sales_setting_site_place ON com.sales_setting_site (tenant_id, site_id, location_id);

CREATE FUNCTION com.guard_com_producer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B05 command (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION com.guard_com_producer() FROM PUBLIC;
CREATE TRIGGER guard_com_producer BEFORE INSERT ON com.sales_setting FOR EACH ROW EXECUTE FUNCTION com.guard_com_producer();
CREATE TRIGGER guard_com_producer BEFORE INSERT ON com.sales_setting_site FOR EACH ROW EXECUTE FUNCTION com.guard_com_producer();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON com.sales_setting FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON com.sales_setting_site FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE com.sales_setting ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE com.sales_setting_site ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON com.sales_setting, com.sales_setting_site FROM PUBLIC;
GRANT SELECT, INSERT ON com.sales_setting, com.sales_setting_site TO c10_definer;
CREATE POLICY c10_definer_select ON com.sales_setting FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON com.sales_setting FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON com.sales_setting_site FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON com.sales_setting_site FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. helpers (private; they write nothing)
-- the business's current BUSINESS scope with a current chain; NULL for an unknown or foreign business (the caller refuses it as authority)
CREATE FUNCTION api._sales_business_scope(p_tenant uuid, p_business uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id FROM iam.scope_registry r
     WHERE r.tenant_id = p_tenant AND r.scope_kind = 'BUSINESS' AND r.business_id = p_business
       AND r.valid_from <= statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp() < r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id))
$$;

-- who may read: the owner, or anyone allowed one of these actions there; else 42501
CREATE FUNCTION api._sales_reader(p_subject text, p_tenant uuid, p_scope uuid, p_actions text[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE a text;
BEGIN
    IF p_scope IS NOT NULL THEN
        IF api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN RETURN; END IF;
        FOREACH a IN ARRAY p_actions LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); RETURN; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
END $$;

-- is this party a customer of the business now: ACTIVE, with the role at the tenant, at the business's entity or at the business
CREATE FUNCTION api._is_customer_of(p_tenant uuid, p_business uuid, p_party uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM mdm.party p JOIN mdm.party_role r ON r.tenant_id = p.tenant_id AND r.party_id = p.id
      WHERE p.tenant_id = p_tenant AND p.id = p_party AND p.state = 'ACTIVE' AND r.role_key = 'customer'
        AND r.valid_from <= p_at AND (r.valid_to IS NULL OR p_at < r.valid_to)
        AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, api._sales_business_scope(p_tenant, p_business)) c
                     WHERE c.scope_id = r.scope_id AND c.scope_kind IN ('TENANT','ENTITY','BUSINESS')))
$$;

-- a party that is or ever was the walk-in customer of a business of the tenant stands for people nobody knows: it buys nothing on credit, and its money
-- names a sale
CREATE FUNCTION api._stands_for_walk_ins(p_tenant uuid, p_party uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM com.sales_setting s WHERE s.tenant_id = p_tenant AND s.walk_in_customer_id = p_party)
$$;

CREATE FUNCTION api._sales_setting_at_work(p_tenant uuid, p_business uuid) RETURNS com.sales_setting
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE s com.sales_setting;
BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('com.sales_setting:'||p_tenant::text||':'||p_business::text, 0));
    SELECT x.* INTO s FROM com.sales_setting x WHERE x.tenant_id = p_tenant AND x.business_id = p_business ORDER BY x.revision DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'HELD: SALES_SETTINGS_MISSING: the business has no sales settings yet; re-entry SetSalesSettings' USING ERRCODE='55000'; END IF;
    RETURN s;
END $$;

-- The rule a sale and cash from a customer post under: the approval setting of the action in force at the tenant root, else the default route of K-158 (1)
-- when the chain has it and it serves the action (pol.default_route_applies). A setting that was adopted and then ended is never replaced by the default.
-- api._post_native_journal puts either id into its own column. Without a rule both commands stay HELD.
CREATE FUNCTION api._has_effect_rule(p_tenant uuid, p_action text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), p_action, p_at) x WHERE x.policy_version_id IS NOT NULL) THEN RETURN true; END IF;
    IF to_regprocedure('pol.default_route_applies(uuid,text)') IS NULL THEN RETURN false; END IF;
    RETURN pol.default_route_applies(p_tenant, p_action);
END $$;
CREATE FUNCTION api._effect_rule(p_tenant uuid, p_action text, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE r uuid;
BEGIN
    SELECT x.policy_version_id INTO r FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), p_action, p_at) x;
    IF r IS NULL AND api._has_effect_rule(p_tenant, p_action, p_at) THEN SELECT d.id INTO r FROM api._default_approval_route(p_tenant) d; END IF;
    RETURN r;
END $$;

-- ---------------------------------------------------------------- 3. SetSalesSettings
-- Request: business_id, expected_revision (0 for the first); walk_in_customer_id (required in the first); optional price_needs_second_person,
--   max_discount_percent (text), customer_credit_allowed, walk_in_unpaid_stops_next_sale, cash_only_into_own_drawer, sell_from [{site_id, location_id}].
-- Result: setting_id, revision, command_receipt_id, audit_seq, replayed.
-- Refusals after authority: 23514 sales_settings_request_invalid (DETAIL the member), 55000 SYNTHETIC_MARKER_REQUIRED, 23514 sales_settings_revision_conflict,
--   23514 sales_settings_walk_in_required, 23503 walk_in_customer_unknown, 23514 walk_in_customer_not_a_customer, 23514 walk_in_customer_of_another_business,
--   23503 sell_from_unknown (DETAIL the site), 23514 sales_settings_unchanged.
CREATE FUNCTION api.set_sales_settings(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
        'customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer','sell_from') ORDER BY x LIMIT 1;
    IF bad IS NULL AND NOT (jsonb_typeof(q->'expected_revision') IS NOT DISTINCT FROM 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$') THEN bad := 'expected_revision'; END IF;
    IF bad IS NULL AND q ? 'walk_in_customer_id' AND NOT ops._s4_uuid(q->'walk_in_customer_id') THEN bad := 'walk_in_customer_id'; END IF;
    FOREACH k IN ARRAY ARRAY['price_needs_second_person','customer_credit_allowed','walk_in_unpaid_stops_next_sale','cash_only_into_own_drawer'] LOOP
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
    IF prev.id IS NOT NULL AND (nxt.walk_in_customer_id, nxt.price_needs_second_person, nxt.max_discount_percent, nxt.customer_credit_allowed, nxt.walk_in_unpaid_stops_next_sale, nxt.cash_only_into_own_drawer)
         = (prev.walk_in_customer_id, prev.price_needs_second_person, prev.max_discount_percent, prev.customer_credit_allowed, prev.walk_in_unpaid_stops_next_sale, prev.cash_only_into_own_drawer)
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
        customer_credit_allowed,walk_in_unpaid_stops_next_sale,cash_only_into_own_drawer,predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (sid,p_tenant,1,at,at,biz,exp+1,nxt.walk_in_customer_id,nxt.price_needs_second_person,nxt.max_discount_percent,
        nxt.customer_credit_allowed,nxt.walk_in_unpaid_stops_next_sale,nxt.cash_only_into_own_drawer,prev.id,rcp,mk);
    INSERT INTO com.sales_setting_site (id,tenant_id,sales_setting_id,site_id,location_id)
      SELECT gen_random_uuid(), p_tenant, sid, (e->>'site_id')::uuid, (e->>'location_id')::uuid FROM jsonb_array_elements(places) e;
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'SetSalesSettings', 'com.sales_setting', sid, h);
    RETURN QUERY SELECT sid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. the read
-- one row; revision 0 and the defaults when the business has said nothing yet. sell_from lists every site of the business: chosen, or its only
-- location (chosen false), or neither (location_id null, locations > 1): there a sale is HELD.
CREATE FUNCTION api.sales_settings(p_subject text, p_tenant uuid, p_business uuid)
RETURNS TABLE (setting_id uuid, revision bigint, changed_at timestamptz, walk_in_customer_id uuid, walk_in_customer_name text, price_needs_second_person boolean,
               max_discount_percent text, customer_credit_allowed boolean, walk_in_unpaid_stops_next_sale boolean, cash_only_into_own_drawer boolean, sell_from jsonb)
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
        trim_scale(coalesce(cur.max_discount_percent, 0))::text, coalesce(cur.customer_credit_allowed, false), coalesce(cur.walk_in_unpaid_stops_next_sale, true), coalesce(cur.cash_only_into_own_drawer, true),
        (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', st.id, 'site_name', st.name, 'location_id', coalesce(z.location_id, lone.id), 'chosen', z.id IS NOT NULL, 'locations', lone.n)
                                   ORDER BY st.name, st.id), '[]')
           FROM org.site st
           CROSS JOIN LATERAL (SELECT count(*) AS n, CASE WHEN count(*) = 1 THEN (array_agg(lo.id))[1] END AS id FROM org.location lo
                                WHERE lo.tenant_id=p_tenant AND lo.site_id=st.id AND lo.state='ACTIVE') lone
           LEFT JOIN com.sales_setting_site z ON z.tenant_id=p_tenant AND z.sales_setting_id=cur.id AND z.site_id=st.id
          WHERE st.tenant_id=p_tenant AND st.business_id=p_business);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._sales_business_scope(uuid,uuid)','api._sales_reader(text,uuid,uuid,text[])','api._is_customer_of(uuid,uuid,uuid,timestamptz)','api._stands_for_walk_ins(uuid,uuid)',
                             'api._sales_setting_at_work(uuid,uuid)','api._has_effect_rule(uuid,text,timestamptz)','api._effect_rule(uuid,text,timestamptz)','api.set_sales_settings(text,uuid,jsonb,text)','api.sales_settings(text,uuid,uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.set_sales_settings(text, uuid, jsonb, text), api.sales_settings(text, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 5. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SetSalesSettings','NONMONETARY','set_sales_settings','175','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('SetSalesSettings','MANDATORY','{set_sales_settings}','175','L2-sale: the walk-in customer, the discount limit and where a counter sells from; a precondition of a counter sale, posts nothing');
