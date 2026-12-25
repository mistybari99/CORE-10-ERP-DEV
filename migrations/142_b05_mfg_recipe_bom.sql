-- 142 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): B5-1 #187 recipe / BOM, C-211 PublishRecipeBOM r1.
-- Sources: Master C-211, T-250 mfg.bom, T-257 mfg.recipe_version, FE-095; Center K-150 (1)-(8) (ruled 2026-12-24 17:20Z under H-21.28), K-133, H-21.2 (a),
-- H-21.4, H-21.5, H-16.21 (1); contract b05/design/contracts.json card B5-1.
--
-- What it is: a business says once what a batch of one of its goods is made of. A recipe is master data: it moves no stock and posts nothing. B5-2 uses it.
--   * T mfg.recipe_version, mfg.bom (its quantity head: base_output_qty = what ONE batch gives, in the output item's base unit) and mfg.bom_line (one
--     input each, K-150 (1)). Append-only; a recipe is replaced by its next revision, which starts strictly later; it is in force until that start.
--   * Keys (K-150 (4)): recipe_key and bom_key are the output item's code; revision = the last one of this business and item + 1.
--   * A recipe belongs to one business (K-150 (5)); two businesses may make the same item in two ways.
--   * WHO (K-150 (7)): the 052 typed route, as C-168 (112). RequestAction carries the request without review_id at the tenant's scope
--     (052 takes a request nowhere else today), other people review it, and the requester publishes with review_id = the final APPROVE. Publishing asks for
--     authority at that scope AND at the business: a grant at the tenant alone publishes for no business. Disclosed: a person with authority in one
--     business only cannot ask yet; and the route carries at most 64 KiB, about 350 lines. The reviewer has the whole recipe in front of them; what is
--     published is exactly that. What the reviewer could not see changing underneath is refused: a unit that holds another quantity than at the review is
--     HELD.
--   * THE GOODS: the output item needs can_manufacture and can_stock, every input can_stock, all in the business's own profile in force when the recipe
--     starts, and not set aside. An input that is not kept in stock cannot be taken out of stock by B5-2.
--   * QUANTITIES: exact or refused. qty at the precision of its unit; base_qty = the same quantity in the item's base unit with the factor in force when the
--     recipe starts, exact at 12 places (it may be finer than the base unit's own precision: B5-2 multiplies by batches).
--   * NO CIRCLE (K-150 (6)): no input is the output item or is made, at any depth, from it, over the recipes of the business in force at that start or later;
--     at most 20 levels from the top good to the last raw material. One writer per business at a time decides it. Recipes that follow one another in time
--     are judged together, so a circle is refused also when its two halves would never be in force on the same day.
--   * METHOD (K-150 (3)): method_ref = the one definition of family recipe_method in force; HELD when there is none or more than one. routing_ref is optional,
--     stored without FK.
--   * REFUSED IN A LINE (K-150 (8)): lots, serials, source lines and locations: a recipe names goods, not stock.
--   * PRODUCTION CAPABILITY (K-150 (5)): can_manufacture in C-311 is accepted when the business has the ACTIVE capability pack.production in
--     pro.capability_assignment, asked again when a recipe is published. Disclosed: nothing can produce that capability today (013 / 053 hold pol.capability,
--     and a capability is a registered action), so on a real database both stay HELD until its producer is
--     built, a card of its own after slice 1 (K-157 (3)).
--   * READ: api.recipe_bom_versions, for whoever may publish recipes in that business.
-- Synthetic only: every row under the live isolation marker, as 112 and 115.
-- Lock order: request key, 'mfg.recipe:<tenant>:<business>', the profiles (shared, sorted), then the adoption.
-- K-3: replaces api.set_business_item_profile (141) by one refusal that now asks for the capability, and pol.valid_definition_family (065) by one more
--   pair; both checked by hash. Renumbering: the file name and the two '142' in the registry rows at the end. Tests: tests/b05-recipe-postgres.mjs.

DO $check$ BEGIN
    IF to_regprocedure('api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)') IS NULL OR to_regprocedure('api._stock_base_quantity(uuid,uuid,uuid,numeric,timestamptz,timestamptz)') IS NULL
       OR to_regprocedure('api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)') IS NULL OR to_regprocedure('pro.assignment_state(uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '142 requires 043, 052, 139 and 141' USING ERRCODE='55000'; END IF;
    IF to_regnamespace('mfg') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key = 'PublishRecipeBOM') THEN
        RAISE EXCEPTION '142 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.set_business_item_profile(text,uuid,jsonb,text)'::regprocedure) IS DISTINCT FROM '7ac9425b68d43485840372f13b718f19f6bc8595bc82ee8cb13ab100a6ffdaab'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='pol.valid_definition_family(text,text)'::regprocedure) IS DISTINCT FROM 'ed07d71eecd4cf31c0f6fb9e375d55867688b42d2586d4df5331a97345520b9c' THEN
        RAISE EXCEPTION '142 base differs from the reviewed 141 / 065 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE SCHEMA mfg;
REVOKE ALL ON SCHEMA mfg FROM PUBLIC;
GRANT USAGE ON SCHEMA mfg TO c10_definer;

CREATE TABLE mfg.recipe_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    business_id uuid NOT NULL,                                             -- K-150 (5)
    output_item_id uuid NOT NULL,
    recipe_key text NOT NULL CHECK (recipe_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    revision bigint NOT NULL CHECK (revision >= 1),
    method_ref uuid NOT NULL,
    routing_ref uuid,                                                      -- K-150 (3), H-16.21 (1): a typed reference without FK
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    state text NOT NULL CONSTRAINT recipe_version_active CHECK (state = 'ACTIVE'),
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT recipe_version_one_revision UNIQUE (tenant_id, business_id, output_item_id, revision),
    CONSTRAINT recipe_version_one_start UNIQUE (tenant_id, business_id, output_item_id, effective_from),
    CONSTRAINT recipe_version_head UNIQUE (tenant_id, business_id, output_item_id, revision, effective_from, id),
    CONSTRAINT recipe_version_one_receipt UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, output_item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, method_ref) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX recipe_version_item ON mfg.recipe_version (tenant_id, output_item_id);
CREATE INDEX recipe_version_method ON mfg.recipe_version (tenant_id, method_ref);
CREATE INDEX recipe_version_marker ON mfg.recipe_version (synthetic_marker_id);

CREATE TABLE mfg.bom (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    business_id uuid NOT NULL,
    output_item_id uuid NOT NULL,
    recipe_version_id uuid NOT NULL,
    bom_key text NOT NULL CHECK (bom_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    revision bigint NOT NULL CHECK (revision >= 1),
    base_output_qty numeric(38,12) NOT NULL CONSTRAINT bom_yields_something CHECK (base_output_qty > 0),   -- K-150 (2)
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    state text NOT NULL CONSTRAINT bom_active CHECK (state = 'ACTIVE'),
    UNIQUE (tenant_id, id),
    CONSTRAINT bom_one_per_recipe UNIQUE (tenant_id, recipe_version_id),
    FOREIGN KEY (tenant_id, output_item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    -- the head says the same as its recipe
    CONSTRAINT bom_of_its_recipe FOREIGN KEY (tenant_id, business_id, output_item_id, revision, effective_from, recipe_version_id)
        REFERENCES mfg.recipe_version (tenant_id, business_id, output_item_id, revision, effective_from, id) ON DELETE RESTRICT
);
CREATE INDEX bom_item ON mfg.bom (tenant_id, output_item_id);
CREATE INDEX bom_recipe ON mfg.bom (tenant_id, business_id, output_item_id, revision, effective_from, recipe_version_id);

CREATE TABLE mfg.bom_line (                                                -- K-150 (1)
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    bom_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    UNIQUE (tenant_id, id),
    CONSTRAINT bom_line_one_number UNIQUE (tenant_id, bom_id, line_no),
    CONSTRAINT bom_line_one_key UNIQUE (tenant_id, bom_id, line_key),
    FOREIGN KEY (tenant_id, bom_id) REFERENCES mfg.bom(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bom_line_item ON mfg.bom_line (tenant_id, item_id);
CREATE INDEX bom_line_uom ON mfg.bom_line (tenant_id, uom_id);

CREATE FUNCTION mfg.guard_b05_producer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B05 command (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mfg.guard_b05_producer() FROM PUBLIC;
CREATE TRIGGER guard_b05_producer BEFORE INSERT ON mfg.recipe_version FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer();
CREATE TRIGGER guard_b05_producer BEFORE INSERT ON mfg.bom FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer();
CREATE TRIGGER guard_b05_producer BEFORE INSERT ON mfg.bom_line FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON mfg.recipe_version FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON mfg.bom FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON mfg.bom_line FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE mfg.recipe_version ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE mfg.bom ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE mfg.bom_line ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON mfg.recipe_version, mfg.bom, mfg.bom_line FROM PUBLIC;
GRANT SELECT, INSERT ON mfg.recipe_version, mfg.bom, mfg.bom_line TO c10_definer;
CREATE POLICY c10_definer_select ON mfg.recipe_version FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON mfg.recipe_version FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON mfg.bom FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON mfg.bom FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_select ON mfg.bom_line FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON mfg.bom_line FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- FE-095: a configuration source may name a recipe version (the column waits since 055; no producer of such a row is added)
ALTER TABLE ops.configuration_source_member ADD CONSTRAINT configuration_source_member_mfg_recipe_version_fkey
    FOREIGN KEY (tenant_id, mfg_recipe_version_id) REFERENCES mfg.recipe_version(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX configuration_source_member_mfg_recipe_version ON ops.configuration_source_member (tenant_id, mfg_recipe_version_id) WHERE mfg_recipe_version_id IS NOT NULL;

ALTER TABLE mdm.business_item_profile DROP CONSTRAINT business_item_profile_can_manufacture_check;                       -- MANUFACTURE_CAPABILITY_HELD, asked by C-311 now

-- ---------------------------------------------------------------- 2. the definition family recipe_method (K-150 (3)): 065 body + one pair
CREATE OR REPLACE FUNCTION pol.valid_definition_family(family text, schema_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
    SELECT schema_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND (
        family IN ('account_definition_ref','accrual_rule_ref','basis_version_ref','calibration_ref',
            'capital_basis_ref','carry_rule_ref','carryover_rule_ref','competency_profile_ref',
            'component_ref','condition_ref','deduction_rule_id','definition_version_id',
            'definition_version_ref','filter_version_id','formula_ref','formula_version_ref',
            'holiday_dates_ref','interval_rule_ref','leave_type_ref','marketing_rule_id','method_ref',
            'method_version_id','method_version_ref','modifier_ref','modifier_version_id',
            'rate_rule_id','recovery_rule_ref','restriction_version_id','role_ref','royalty_rule_id',
            'segment_version_ref','share_basis_ref','sla_version_id','task_template_ref','title_rule_ref',
            'valuation_ref','version_ref','warranty_ref','weekly_off_ref','APPROVAL')
        OR (family, schema_key) IN (
            ('PUR_ACCEPTANCE_METHOD','0.1-cp0024-r2-design-pur_acceptance_method'),
            ('COMPETENCY_POLICY','0.1-cp0024-r2-design-competency_policy-duty_designation'),
            ('COMPETENCY_POLICY','0.2-d07-design-competency_policy-duty_designation'),
            ('COMPETENCY_POLICY','1-fmc-practical-qualification-design'),
            ('TRADE_SCAN_SCHEME','0.1-cp0024-r2-design-trade_scan_scheme'),
            ('TRADE_MEASUREMENT_METHOD','0.1-cp0024-r2-design-trade_measurement_method'),
            ('CAMPAIGN_ATTRIBUTION_METHOD','0.1-cp0024-r2-design-campaign_attribution_method'),
            ('UNIT_AND_ALIASES','0.1-cp0021-selected-design'),
            ('UNIT_ROLE_AND_PACKAGE','0.1-cp0021-selected-design'),
            ('recipe_method','c10.recipe-method/1'))
    )
$function$;

-- ---------------------------------------------------------------- 3. helpers (private; they write nothing)
-- does the business have this capability now: an ACTIVE capability, assigned to it, neither paused nor withdrawn (043)
CREATE FUNCTION api._business_has_capability(p_tenant uuid, p_business uuid, p_capability text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM pro.capability_assignment a JOIN pol.capability c ON c.id = a.capability_id
      WHERE a.tenant_id = p_tenant AND a.business_id = p_business AND c.action_key = p_capability AND c.state = 'ACTIVE'
        AND a.valid_from <= p_at AND (a.valid_to IS NULL OR p_at < a.valid_to) AND pro.assignment_state(p_tenant, a.id) = 'ACTIVE')
$$;

-- shape only (23514): the request in one form, held members named
CREATE FUNCTION api._recipe_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; ef timestamptz; k text; held text[] := '{}';
        qty constant text := '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$'; kp constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        ts constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('business_id','output_item_id','revision','input_lines','planned_yield','routing_ref','effective_from','review_id'))
          AND ops._s4_uuid(q->'business_id') AND ops._s4_uuid(q->'output_item_id') AND ops._s4_uuid(q->'review_id')
          AND (coalesce(jsonb_typeof(q->'routing_ref'), 'null') = 'null' OR ops._s4_uuid(q->'routing_ref'))
          AND jsonb_typeof(q->'revision') = 'number' AND (q->>'revision') COLLATE "C" ~ '^[1-9][0-9]{0,17}$'
          AND jsonb_typeof(q->'planned_yield') = 'string' AND (q->>'planned_yield') COLLATE "C" ~ qty
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ ts
          AND jsonb_typeof(q->'input_lines') = 'array' AND jsonb_array_length(q->'input_lines') BETWEEN 1 AND 1000;
    IF ok THEN BEGIN ef := (q->>'effective_from')::timestamptz; ok := isfinite(ef); EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF ok THEN ok := (q->>'planned_yield')::numeric > 0; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'publish_recipe_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'input_lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'))
              AND jsonb_typeof(l->'line_key') = 'string' AND (l->>'line_key') COLLATE "C" ~ kp AND ops._s4_uuid(l->'item_id') AND ops._s4_uuid(l->'uom_id')
              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ qty;
        IF ok THEN ok := (l->>'qty')::numeric > 0; END IF;
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'publish_recipe_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['lot_id','serial_ids','source_line_id','location_id'] LOOP
            IF coalesce(jsonb_typeof(l->k), 'null') <> 'null' AND l->k <> '[]'::jsonb THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id', 'qty', trim_scale((l->>'qty')::numeric)::text));
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'publish_recipe_request_invalid' USING ERRCODE='23514'; END IF;
    IF held <> '{}' THEN RAISE EXCEPTION 'recipe_names_goods_not_stock' USING ERRCODE='23514', DETAIL=(SELECT string_agg(DISTINCT x, ',' ORDER BY x) FROM unnest(held) x); END IF;
    RETURN jsonb_build_object('business_id', q->>'business_id', 'output_item_id', q->>'output_item_id', 'revision', (q->>'revision')::bigint, 'routing_ref', q->>'routing_ref',
        'planned_yield', trim_scale((q->>'planned_yield')::numeric)::text, 'effective_from', ef, 'review_id', q->>'review_id', 'lines', lines);
END $$;

-- levels of a recipe tree from one item: DOWN (what it is made of) or UP (what is made of it), over the recipes of the business in force at p_from or
-- later; 0 = none. p_find is met on the way: -1. It stops at 21 levels.
CREATE FUNCTION api._recipe_levels(p_tenant uuid, p_business uuid, p_items uuid[], p_from timestamptz, p_up boolean, p_find uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE cur uuid[] := p_items; n int := 0;
BEGIN
    LOOP
        IF p_find = ANY (cur) THEN RETURN -1; END IF;
        WITH live AS (
            SELECT r.id, r.output_item_id FROM mfg.recipe_version r
             WHERE r.tenant_id = p_tenant AND r.business_id = p_business
               AND NOT EXISTS (SELECT FROM mfg.recipe_version x WHERE x.tenant_id = p_tenant AND x.business_id = p_business AND x.output_item_id = r.output_item_id
                                AND x.revision > r.revision AND x.effective_from <= p_from))
        SELECT array_agg(DISTINCT CASE WHEN p_up THEN v.output_item_id ELSE l.item_id END) INTO cur
          FROM live v JOIN mfg.bom b ON b.tenant_id = p_tenant AND b.recipe_version_id = v.id JOIN mfg.bom_line l ON l.tenant_id = p_tenant AND l.bom_id = b.id
         WHERE CASE WHEN p_up THEN l.item_id ELSE v.output_item_id END = ANY (cur);
        IF cur IS NULL OR n > 20 THEN RETURN n; END IF;
        n := n + 1;
    END LOOP;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_business_has_capability','_recipe_request','_recipe_levels') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. C-311 SetBusinessItemProfile: can_manufacture asks for the capability (141 body, one line)
CREATE OR REPLACE FUNCTION api.set_business_item_profile(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (profile_id uuid, revision bigint, state text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; bscope uuid; biz uuid; itm uuid; at timestamptz;
        ef timestamptz; s bigint; st text; prev mdm.business_item_profile; it record; mk uuid; rl text[]; exp bigint;
        pid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
        settings text[] := ARRAY['roles','can_buy','can_sell','can_stock','can_manufacture','can_rent','can_maintain','accounting_class','tracking_mode',
                                 'expiry_required','valuation_method','negative_stock_allowed','stock_uom_id','purchase_uom_id','sales_uom_id'];
        n record; cps boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND jsonb_typeof(q->'business_id') = 'string' AND (q->>'business_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'item_id') = 'string' AND (q->>'item_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'item_profile_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='SetBusinessItemProfile' AND g.state='SUPPORTED') THEN
        RAISE EXCEPTION 'HELD: SET_BUSINESS_ITEM_PROFILE_HELD: C-311 SetBusinessItemProfile is K-1 HELD at birth; re-entry an admitted migration moves it to SUPPORTED with iam._promote_grantable_action (K-130) after review'
            USING ERRCODE='55000'; END IF;
    biz := (q->>'business_id')::uuid; itm := (q->>'item_id')::uuid;
    -- the business's current BUSINESS scope with a current chain; an unknown or foreign business is refused as authority (no oracle)
    SELECT r.id INTO bscope FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS' AND r.business_id=biz
       AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id));
    IF bscope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, bscope, 'SetBusinessItemProfile');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetBusinessItemProfile');
    -- fields (23514); absent and JSON-null optional keys are one request
    st := coalesce(q->>'state', 'ACTIVE');
    ok := NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN (SELECT unnest(settings || ARRAY['business_id','item_id','expected_revision',
                      'effective_from','state','account_override_id','variant_id','stock_cost_per_site'])))
          AND (NOT q ? 'state' OR jsonb_typeof(q->'state') = 'string') AND st IN ('ACTIVE','SUSPENDED')
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso
          AND (NOT q ? 'stock_cost_per_site' OR jsonb_typeof(q->'stock_cost_per_site') IN ('boolean','null'));
    IF coalesce(ok, false) AND st = 'ACTIVE' THEN
        ok := (SELECT count(*) FROM unnest(settings) k WHERE q ? k AND jsonb_typeof(q->k) <> 'null') = cardinality(settings)
          AND jsonb_typeof(q->'roles') = 'array' AND jsonb_array_length(q->'roles') BETWEEN 1 AND 4
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'roles') e WHERE jsonb_typeof(e) <> 'string'
                           OR e #>> '{}' NOT IN ('RAW_MATERIAL','SELLABLE','PACKAGING','EQUIPMENT'))
          AND (SELECT count(DISTINCT e #>> '{}') FROM jsonb_array_elements(q->'roles') e) = jsonb_array_length(q->'roles')
          AND NOT EXISTS (SELECT FROM unnest(ARRAY['can_buy','can_sell','can_stock','can_manufacture','can_rent','can_maintain','expiry_required',
                                                   'negative_stock_allowed']) k WHERE jsonb_typeof(q->k) <> 'boolean')
          AND NOT EXISTS (SELECT FROM unnest(ARRAY['accounting_class','tracking_mode','valuation_method']) k WHERE jsonb_typeof(q->k) <> 'string')
          AND q->>'accounting_class' IN ('INVENTORY','ASSET','EXPENSE') AND q->>'tracking_mode' IN ('BULK','LOT','SERIAL')
          AND (q->>'valuation_method') COLLATE "C" ~ '^[A-Z][A-Z_]{0,63}$'
          AND NOT EXISTS (SELECT FROM unnest(ARRAY['stock_uom_id','purchase_uom_id','sales_uom_id']) k
                           WHERE jsonb_typeof(q->k) <> 'string' OR (q->>k) COLLATE "C" !~ uu)
          AND (NOT q ? 'account_override_id' OR jsonb_typeof(q->'account_override_id') = 'null'
               OR (jsonb_typeof(q->'account_override_id') = 'string' AND (q->>'account_override_id') COLLATE "C" ~ uu))
          AND (NOT q ? 'variant_id' OR jsonb_typeof(q->'variant_id') = 'null'
               OR (jsonb_typeof(q->'variant_id') = 'string' AND (q->>'variant_id') COLLATE "C" ~ uu));
    ELSIF coalesce(ok, false) THEN   -- SUSPENDED carries no settings
        ok := NOT EXISTS (SELECT FROM unnest(settings || ARRAY['account_override_id','variant_id','stock_cost_per_site']) k WHERE q ? k AND jsonb_typeof(q->k) <> 'null');
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'item_profile_request_invalid' USING ERRCODE='23514'; END IF;
    BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN ef := NULL; END;
    IF ef IS NULL OR NOT isfinite(ef) THEN RAISE EXCEPTION 'item_profile_request_invalid' USING ERRCODE='23514'; END IF;
    exp := (q->>'expected_revision')::bigint;
    -- roles hash as a set (sorted), as they are stored (review N-n1)
    h := api._payload_hash(jsonb_build_object('action','SetBusinessItemProfile','tenant_id',p_tenant,
            'request',jsonb_strip_nulls(q - 'effective_from' - 'state' - 'roles'),'state',st,'effective_from',api._instant(ef),
            'roles',(SELECT jsonb_agg(e ORDER BY e #>> '{}') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(q->'roles')='array' THEN q->'roles' ELSE '[]'::jsonb END) e)));
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.business_item_profile.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetBusinessItemProfile',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>bscope THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, x.state, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='mdm.business_item_profile' AND a.subject_id=x.id
                AND a.action_key='SetBusinessItemProfile'), true
          FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- held branches (55000)
    IF q ? 'variant_id' AND jsonb_typeof(q->'variant_id') <> 'null' THEN
        RAISE EXCEPTION 'HELD: VARIANT_BRANCH_HELD: SetBusinessItemProfile variant_id (C032 variant branch, as 062); re-entry C032 closed' USING ERRCODE='55000'; END IF;
    IF q ? 'account_override_id' AND jsonb_typeof(q->'account_override_id') <> 'null' THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_OVERRIDE_HELD: the business default account for the class is used; re-entry FIN per-business default accounts (E4/W2)' USING ERRCODE='55000'; END IF;
    IF st = 'ACTIVE' THEN
        rl := ARRAY(SELECT e #>> '{}' FROM jsonb_array_elements(q->'roles') e ORDER BY 1);
        -- compatibility (K-133 section 4), named
        IF (q->>'can_stock')::boolean <> (q->>'accounting_class' = 'INVENTORY') THEN RAISE EXCEPTION 'item_profile_stock_needs_inventory' USING ERRCODE='23514'; END IF;
        IF q->>'accounting_class' = 'ASSET' AND NOT 'EQUIPMENT' = ANY(rl) THEN RAISE EXCEPTION 'item_profile_asset_needs_equipment' USING ERRCODE='23514'; END IF;
        IF (q->>'can_sell')::boolean AND NOT 'SELLABLE' = ANY(rl) THEN RAISE EXCEPTION 'item_profile_sell_needs_sellable' USING ERRCODE='23514'; END IF;
        IF (q->>'can_manufacture')::boolean AND NOT ('SELLABLE' = ANY(rl) OR 'RAW_MATERIAL' = ANY(rl)) THEN
            RAISE EXCEPTION 'item_profile_manufacture_needs_material' USING ERRCODE='23514'; END IF;
        IF ((q->>'can_rent')::boolean OR (q->>'can_maintain')::boolean) AND NOT 'EQUIPMENT' = ANY(rl) THEN
            RAISE EXCEPTION 'item_profile_rent_maintain_need_equipment' USING ERRCODE='23514'; END IF;
        IF (q->>'negative_stock_allowed')::boolean AND NOT (q->>'can_stock')::boolean THEN RAISE EXCEPTION 'item_profile_negative_needs_stock' USING ERRCODE='23514'; END IF;
        IF q->>'tracking_mode' = 'SERIAL' THEN
            RAISE EXCEPTION 'HELD: TRACKING_MODE_HELD: SERIAL tracking per item; re-entry the serial card' USING ERRCODE='55000'; END IF;
        IF q->>'tracking_mode' = 'LOT' AND NOT (q->>'can_stock')::boolean THEN RAISE EXCEPTION 'item_profile_lot_needs_stock' USING ERRCODE='23514'; END IF;
        IF (q->>'expiry_required')::boolean AND q->>'tracking_mode' <> 'LOT' THEN RAISE EXCEPTION 'item_profile_expiry_needs_lot' USING ERRCODE='23514'; END IF;
        IF (q->>'can_manufacture')::boolean AND NOT api._business_has_capability(p_tenant, biz, 'pack.production', clock_timestamp()) THEN
            RAISE EXCEPTION 'HELD: MANUFACTURE_CAPABILITY_HELD: can_manufacture needs the production capability of the business (pack.production, K-150); re-entry its assignment in pro.capability_assignment' USING ERRCODE='55000'; END IF;
        IF q->>'valuation_method' <> 'MOVING_AVERAGE' THEN
            RAISE EXCEPTION 'HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE until FIN admits more' USING ERRCODE='55000'; END IF;
    END IF;
    -- references (23503): the item and the business of this tenant
    SELECT i.id, i.kind, i.base_uom_id INTO it FROM mdm.item i WHERE i.tenant_id=p_tenant AND i.id=itm;
    IF it.id IS NULL THEN RAISE EXCEPTION 'item_unknown' USING ERRCODE='23503'; END IF;
    -- one writer at a time per business + item; the clock is read after the lock (review N-n4); expected revision
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.business_id=biz AND x.item_id=itm
     ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'item_profile_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef > at + interval '366 days' OR ef < at - (CASE WHEN prev.id IS NULL THEN interval '5 seconds' ELSE interval '0' END) THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    IF prev.id IS NOT NULL AND ef <= prev.effective_from THEN RAISE EXCEPTION 'effective_time_not_after_previous_revision' USING ERRCODE='23514'; END IF;
    -- the cost scope: absent (or null) keeps the previous revision's value; on the first revision a stock item starts per site (K-148)
    cps := coalesce((q->>'stock_cost_per_site')::boolean, prev.stock_cost_per_site, (q->>'can_stock')::boolean);
    IF st = 'SUSPENDED' THEN
        IF prev.id IS NULL THEN RAISE EXCEPTION 'item_profile_nothing_to_suspend' USING ERRCODE='23514'; END IF;
        IF prev.state = 'SUSPENDED' THEN RAISE EXCEPTION 'item_profile_already_suspended' USING ERRCODE='23514'; END IF;
    ELSE
        IF it.kind = 'SERVICE' AND ((q->>'can_stock')::boolean OR q->>'accounting_class' = 'ASSET') THEN
            RAISE EXCEPTION 'item_profile_service_no_stock_or_asset' USING ERRCODE='23514'; END IF;
        IF (q->>'stock_uom_id')::uuid <> it.base_uom_id THEN RAISE EXCEPTION 'item_profile_stock_unit_not_base_unit' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.unit u WHERE u.tenant_id=p_tenant AND u.id=(q->>'stock_uom_id')::uuid) THEN RAISE EXCEPTION 'unit_unknown' USING ERRCODE='23503'; END IF;
        FOR n IN SELECT k, (q->>k)::uuid AS u FROM unnest(ARRAY['purchase_uom_id','sales_uom_id']) k LOOP
            IF NOT EXISTS (SELECT FROM mdm.unit u WHERE u.tenant_id=p_tenant AND u.id=n.u) THEN RAISE EXCEPTION 'unit_unknown' USING ERRCODE='23503'; END IF;
            IF n.u <> it.base_uom_id AND NOT EXISTS (SELECT FROM mdm.conversion c WHERE c.tenant_id=p_tenant AND c.effective_from<=ef
                       AND (c.item_id IS NULL OR c.item_id=itm)
                       AND ((c.from_uom_id=n.u AND c.to_uom_id=it.base_uom_id) OR (c.from_uom_id=it.base_uom_id AND c.to_uom_id=n.u))) THEN
                RAISE EXCEPTION 'item_profile_unit_without_conversion' USING ERRCODE='23514'; END IF;
        END LOOP;
        -- class and stock-keeping changes against the previous settings are held (no on-hand by business before E2; a review is needed).
        -- The stock unit cannot change at all here: it must be the item's base unit (above), which 062 never changes.
        IF prev.id IS NOT NULL AND (prev.accounting_class <> q->>'accounting_class' OR prev.can_stock <> (q->>'can_stock')::boolean) THEN
            RAISE EXCEPTION 'HELD: CLASS_CHANGE_HELD: a change of accounting class or stock keeping needs on-hand by business (E2) and a review (K-133 change effects); re-entry E2 on-hand and the review branch'
                USING ERRCODE='55000'; END IF;
    END IF;
    IF st = 'ACTIVE' THEN
        IF cps AND NOT (q->>'can_stock')::boolean THEN RAISE EXCEPTION 'item_profile_cost_per_site_needs_stock' USING ERRCODE='23514'; END IF;
        -- the cost scope is a property of the pool: once the item has a stock movement in this business it cannot change (under the profile
        -- lock taken above, which every stock movement of this business and item shares)
        IF prev.id IS NOT NULL AND prev.stock_cost_per_site <> cps AND api._business_item_has_movement(p_tenant, biz, itm) THEN
            RAISE EXCEPTION 'HELD: COST_SCOPE_CHANGE_HELD: the item already has stock movements in this business; changing between one cost for the business and one cost per site needs a revaluation; re-entry the revaluation card (K-141)'
                USING ERRCODE='55000'; END IF;
        -- 141: goods already there carry no lot (or carry one), so the mode cannot change once the item has a stock movement in this business
        IF prev.id IS NOT NULL AND prev.tracking_mode <> q->>'tracking_mode' AND api._business_item_has_movement(p_tenant, biz, itm) THEN
            RAISE EXCEPTION 'HELD: TRACKING_CHANGE_HELD: the item already has stock movements in this business; changing between bulk and lots needs a card that gives those goods their lots'
                USING ERRCODE='55000'; END IF;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: business item profiles are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    res := jsonb_build_object('profile_id', pid, 'revision', coalesce(prev.revision, 0) + 1, 'state', st);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.business_item_profile',pid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'SetBusinessItemProfile',p_idempotency_key,h,'RECORDED',w.actor_id,bscope,'k133-v1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    IF st = 'SUSPENDED' THEN
        INSERT INTO mdm.business_item_profile (id,tenant_id,version,created_at,updated_at,business_id,item_id,variant_id,revision,effective_from,state,roles,
            can_buy,can_sell,can_stock,can_manufacture,can_rent,can_maintain,accounting_class,tracking_mode,expiry_required,valuation_method,
            negative_stock_allowed,stock_uom_id,purchase_uom_id,sales_uom_id,account_override_id,predecessor_id,command_receipt_id,synthetic_marker_id,stock_cost_per_site)
          VALUES (pid,p_tenant,1,at,at,biz,itm,NULL,prev.revision+1,ef,'SUSPENDED',prev.roles,prev.can_buy,prev.can_sell,prev.can_stock,prev.can_manufacture,
            prev.can_rent,prev.can_maintain,prev.accounting_class,prev.tracking_mode,prev.expiry_required,prev.valuation_method,prev.negative_stock_allowed,
            prev.stock_uom_id,prev.purchase_uom_id,prev.sales_uom_id,NULL,prev.id,rcp,mk,prev.stock_cost_per_site);
    ELSE
        INSERT INTO mdm.business_item_profile (id,tenant_id,version,created_at,updated_at,business_id,item_id,variant_id,revision,effective_from,state,roles,
            can_buy,can_sell,can_stock,can_manufacture,can_rent,can_maintain,accounting_class,tracking_mode,expiry_required,valuation_method,
            negative_stock_allowed,stock_uom_id,purchase_uom_id,sales_uom_id,account_override_id,predecessor_id,command_receipt_id,synthetic_marker_id,stock_cost_per_site)
          VALUES (pid,p_tenant,1,at,at,biz,itm,NULL,coalesce(prev.revision,0)+1,ef,'ACTIVE',rl,(q->>'can_buy')::boolean,(q->>'can_sell')::boolean,
            (q->>'can_stock')::boolean,(q->>'can_manufacture')::boolean,(q->>'can_rent')::boolean,(q->>'can_maintain')::boolean,q->>'accounting_class',
            q->>'tracking_mode',(q->>'expiry_required')::boolean,q->>'valuation_method',(q->>'negative_stock_allowed')::boolean,
            (q->>'stock_uom_id')::uuid,(q->>'purchase_uom_id')::uuid,(q->>'sales_uom_id')::uuid,NULL,prev.id,rcp,mk,cps);
    END IF;
    s := api._append_audit(p_tenant, bscope, w.actor_id, occ, 'SetBusinessItemProfile', 'mdm.business_item_profile', pid, h);
    RETURN QUERY SELECT pid, coalesce(prev.revision, 0) + 1, st, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. C-211 PublishRecipeBOM r1
CREATE FUNCTION api.publish_recipe_bom(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, evidence_ids jsonb, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; dg char(64); h char(64); d pol.review_decision; r pol.action_request; w record; prior ops.command_receipt;
        mk uuid; biz uuid; itm uuid; sc uuid; ef timestamptz; at timestamptz; last record; it record; prof mdm.business_item_profile; mrefs uuid[]; ln jsonb; b jsonb; n int := 0;
        items uuid[]; pk uuid; dn int; up int; a record; s bigint; lines jsonb := '[]'::jsonb; yield numeric; vid uuid := gen_random_uuid(); bid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'publish_recipe_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._recipe_request(p_request);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: PublishRecipeBOM acts only inside a live synthetic isolation context (K-150); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    dg := api._payload_hash(p_request - 'review_id');
    h := api._payload_hash(jsonb_build_object('action', 'PublishRecipeBOM', 'tenant_id', p_tenant, 'request', p_request));
    biz := (q->>'business_id')::uuid; itm := (q->>'output_item_id')::uuid; ef := (q->>'effective_from')::timestamptz;
    -- the business's current scope; an unknown or foreign business, review or request reads as missing authority (no oracle)
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.scope_kind = 'BUSINESS' AND x.business_id = biz
       AND x.valid_from <= statement_timestamp() AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, x.id));
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'PublishRecipeBOM');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishRecipeBOM');
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = (q->>'review_id')::uuid;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = 'PublishRecipeBOM'
       AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, sc) c);
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'recipe_review_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.recipe_version.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'PublishRecipeBOM', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.request_ref IS DISTINCT FROM r.id OR prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'recipe_version_id')::uuid, 'ACTIVE'::text, '[]'::jsonb, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE x.tenant_id = p_tenant AND x.subject_table = 'mfg.recipe_version'
               AND x.subject_id = (prior.result_projection->>'recipe_version_id')::uuid AND x.action_key = 'PublishRecipeBOM'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;       -- a spent approval reads as spent, before any question about the goods
    -- one recipe of a business at a time: the revision, the circle and the depth are decided on what stands
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.recipe:' || p_tenant::text || ':' || biz::text, 0));
    items := ARRAY(SELECT DISTINCT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x);
    FOR pk IN SELECT DISTINCT x FROM unnest(items || itm) x ORDER BY x LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || biz::text || ':' || pk::text, 0));
    END LOOP;
    at := clock_timestamp();
    IF ef < date_trunc('second', at) OR ef > at + interval '366 days' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    SELECT i.id, i.item_code, i.base_uom_id INTO it FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = itm;
    IF NOT FOUND THEN RAISE EXCEPTION 'recipe_output_unknown' USING ERRCODE='23503'; END IF;
    IF NOT api._business_has_capability(p_tenant, biz, 'pack.production', at) THEN
        RAISE EXCEPTION 'HELD: PRODUCTION_CAPABILITY_HELD: the business does not have the production capability pack.production; re-entry its assignment in pro.capability_assignment' USING ERRCODE='55000'; END IF;
    prof := api._item_profile_at(p_tenant, biz, itm, ef);
    IF NOT prof.can_manufacture THEN RAISE EXCEPTION 'recipe_output_not_made_here' USING ERRCODE='23514'; END IF;
    IF NOT prof.can_stock THEN RAISE EXCEPTION 'recipe_output_not_stocked' USING ERRCODE='23514'; END IF;
    SELECT x.revision, x.effective_from INTO last FROM mfg.recipe_version x WHERE x.tenant_id = p_tenant AND x.business_id = biz AND x.output_item_id = itm ORDER BY x.revision DESC LIMIT 1;
    IF (q->>'revision')::bigint <> coalesce(last.revision, 0) + 1 THEN RAISE EXCEPTION 'recipe_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef <= last.effective_from THEN RAISE EXCEPTION 'recipe_not_after_previous' USING ERRCODE='23514'; END IF;
    yield := (api._stock_base_quantity(p_tenant, itm, it.base_uom_id, (q->>'planned_yield')::numeric, ef, at)->>'base_qty')::numeric;
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1;
            IF (ln->>'item_id')::uuid = itm THEN RAISE EXCEPTION 'recipe_made_of_itself' USING ERRCODE='23514'; END IF;
            b := api._stock_base_quantity(p_tenant, (ln->>'item_id')::uuid, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, ef, at);
            prof := api._item_profile_at(p_tenant, biz, (ln->>'item_id')::uuid, ef);
            IF NOT prof.can_stock THEN RAISE EXCEPTION 'recipe_input_not_stocked' USING ERRCODE='23514'; END IF;
            IF b IS DISTINCT FROM api._stock_base_quantity(p_tenant, (ln->>'item_id')::uuid, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, ef, d.reviewed_at) THEN
                RAISE EXCEPTION 'HELD: RECIPE_UNIT_CHANGED: the unit of this line holds another quantity than when the recipe was reviewed; re-entry a new review' USING ERRCODE='55000'; END IF;
            lines := lines || jsonb_build_array(ln || b);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION USING ERRCODE = SQLSTATE, MESSAGE = SQLERRM, DETAIL = n::text;
    END;
    dn := api._recipe_levels(p_tenant, biz, items, ef, false, itm);
    IF dn < 0 THEN RAISE EXCEPTION 'recipe_made_of_itself' USING ERRCODE='23514', DETAIL='through another recipe of the business'; END IF;
    up := api._recipe_levels(p_tenant, biz, ARRAY[itm], ef, true, NULL);
    IF dn + 1 + up > 20 THEN RAISE EXCEPTION 'recipe_too_deep' USING ERRCODE='23514'; END IF;
    SELECT array_agg(rd.id) INTO mrefs FROM pol.registered_definition rd
     WHERE rd.tenant_id = p_tenant AND rd.family_key = 'recipe_method' AND rd.effective_from <= ef AND (rd.effective_to IS NULL OR rd.effective_to > ef);
    IF mrefs IS NULL THEN
        RAISE EXCEPTION 'HELD: RECIPE_METHOD_NOT_REGISTERED: no definition of family recipe_method is in force when the recipe starts; re-entry a registered recipe method' USING ERRCODE='55000'; END IF;
    IF cardinality(mrefs) <> 1 THEN
        RAISE EXCEPTION 'HELD: RECIPE_METHOD_AMBIGUOUS: more than one definition of family recipe_method is in force and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
    -- the adoption: the requester only, exactly the approved payload, once (receipt COMMITTED, consumption, request ADOPTED, audit)
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'PublishRecipeBOM', r.version, r.payload_hash::text, dg, ARRAY[vid, bid],
        jsonb_build_object('recipe_version_id', vid, 'bom_id', bid, 'business_id', biz, 'output_item_id', itm, 'revision', q->'revision', 'request_hash', h, 'effect_digest', dg), p_idempotency_key);
    INSERT INTO mfg.recipe_version (id,tenant_id,version,created_at,updated_at,business_id,output_item_id,recipe_key,revision,method_ref,routing_ref,effective_from,state,command_receipt_id,synthetic_marker_id)
      VALUES (vid,p_tenant,1,at,at,biz,itm,it.item_code,(q->>'revision')::bigint,mrefs[1],(q->>'routing_ref')::uuid,ef,'ACTIVE',a.target_receipt_id,mk);
    INSERT INTO mfg.bom (id,tenant_id,version,created_at,updated_at,business_id,output_item_id,recipe_version_id,bom_key,revision,base_output_qty,effective_from,state)
      VALUES (bid,p_tenant,1,at,at,biz,itm,vid,it.item_code,(q->>'revision')::bigint,yield,ef,'ACTIVE');
    INSERT INTO mfg.bom_line (id,tenant_id,bom_id,line_no,line_key,item_id,qty,uom_id,base_qty)
      SELECT gen_random_uuid(),p_tenant,bid,o,x->>'line_key',(x->>'item_id')::uuid,(x->>'qty')::numeric,(x->>'uom_id')::uuid,(x->>'base_qty')::numeric
        FROM jsonb_array_elements(lines) WITH ORDINALITY t(x, o);
    s := api._append_audit(p_tenant, sc, w.actor_id, NULL, 'PublishRecipeBOM', 'mfg.recipe_version', vid, h);
    RETURN QUERY SELECT vid, 'ACTIVE'::text, '[]'::jsonb, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.publish_recipe_bom(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.publish_recipe_bom(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.publish_recipe_bom(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 6. read: the recipes of one business, all or of one output item, newest first
CREATE FUNCTION api.recipe_bom_versions(p_subject text, p_tenant uuid, p_business uuid, p_output_item uuid)
RETURNS TABLE (recipe_version_id uuid, bom_id uuid, output_item_id uuid, output_item_name text, revision bigint, effective_from timestamptz, effective_to timestamptz, in_force boolean,
               base_output_qty text, base_uom_id uuid, method_ref uuid, routing_ref uuid, lines jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid; at timestamptz := clock_timestamp();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT x.id INTO sc FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.scope_kind = 'BUSINESS' AND x.business_id = p_business
       AND x.valid_from <= statement_timestamp() AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, x.id));
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, sc, 'PublishRecipeBOM');
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT v.id, b.id, v.output_item_id, i.name, v.revision, v.effective_from, v.ends, v.effective_from <= at AND (v.ends IS NULL OR at < v.ends),
             trim_scale(b.base_output_qty)::text, i.base_uom_id, v.method_ref, v.routing_ref,
             (SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'line_key', l.line_key, 'item_id', l.item_id, 'item_name', li.name, 'qty', trim_scale(l.qty)::text, 'uom_id', l.uom_id,
                        'base_qty', trim_scale(l.base_qty)::text, 'base_uom_id', li.base_uom_id) ORDER BY l.line_no)
                FROM mfg.bom_line l JOIN mdm.item li ON li.tenant_id = p_tenant AND li.id = l.item_id WHERE l.tenant_id = p_tenant AND l.bom_id = b.id)
        FROM (SELECT x.*, lead(x.effective_from) OVER (PARTITION BY x.output_item_id ORDER BY x.revision) AS ends FROM mfg.recipe_version x
               WHERE x.tenant_id = p_tenant AND x.business_id = p_business AND (p_output_item IS NULL OR x.output_item_id = p_output_item)) v
        JOIN mfg.bom b ON b.tenant_id = p_tenant AND b.recipe_version_id = v.id JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = v.output_item_id
       ORDER BY i.name, v.output_item_id, v.revision DESC;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.recipe_bom_versions(text, uuid, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.recipe_bom_versions(text, uuid, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.recipe_bom_versions(text, uuid, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 7. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PublishRecipeBOM','NONMONETARY','publish_recipe_bom','142','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('PublishRecipeBOM','MANDATORY','{publish_recipe_bom}','142','C-211 (K-150): an adopted typed NONMONETARY request (052); master data of a business, synthetic only');
