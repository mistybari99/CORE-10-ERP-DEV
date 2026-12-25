-- 135 (PROVISIONAL file number; the final number is set on issue #113 at the train; card W1 #177, lane L1, C10-ENGINE): C-024
-- AuthorizePurchase r1, the purchase order. Center K-149 (2), ruled 2026-12-24 17:20Z under H-21.28.
-- Sources: K-149 (2) (item lines only, the entity's base currency, the entity a required member, no project basis, no commitment, the line
-- description is the item's name), BP_Commands / BP_Command_Fields C-024, 091 (tables and the stub), K-130 (the one HELD -> SUPPORTED path),
-- 056 (the MONETARY approval), K-133 / C-311 (115, who may buy an item), H-20.3, H-21.5. First user: E4 #172 (goods receipt).
--
-- What it is: one approved order to one supplier, with its lines. It moves no stock, posts no journal, makes no debt and reserves no budget:
-- the goods receipt (C-025), the bill (C-026) and the payment do that later, each against this order.
--
-- What 135 opens, and only that:
--   * pur.purchase_order and pur.purchase_line lose their CHECK (false). Their only producer is api.authorize_purchase, as c10_definer under
--     the live synthetic marker; every other insert is refused by the producer guard. They stay append-only (091).
--   * api.authorize_purchase (091 signature, owner, ACL and search_path unchanged). Contract c24.authorize-purchase.synthetic.r1.
--   * K-1 AuthorizePurchase (MONETARY) HELD -> SUPPORTED through iam._promote_grantable_action; K-5 MANDATORY.
--   * api._purchase_order_request(request) and api._purchase_order_plan(tenant, request): private. The first reads the request into one
--     canonical form, the second resolves it and returns the lines, their total and the effect digest an approval is bound to. They write
--     nothing; a screen helper (L4, as 101 api.ui_b04_effect_basis) may call them.
--
-- Request: entity_id, supplier_id, currency, approved_limit, lines[1..1000] of {line_key, item_id, uom_id, qty, unit_price}. Amounts are text.
--   Members of the Master that r1 does not carry are HELD by name when they are given (null and absent are the same): service_ref,
--   tax_class_ref and project_spend_basis of a line, case_id and buyer_id of the order. No column holds them, and dropping them silently would
--   store another order than the one asked for. The person who gives the order is on its occurrence and receipt.
-- Result: result_id (the order), command_receipt_id, audit_seq, replayed. The receipt's projection also names the order code, the total and
--   every line's id by its line_key (091 has no column for the key; line_no is the place in the request, from 1).
--
-- Rules:
--   * The entity is ACTIVE; the currency is its base currency (another one: HELD).
--   * The supplier is a party of the tenant with the role 'supplier' in force now, at the tenant root or at the entity. A role given only at
--     one business does not make a supplier of the whole entity: the order names no business.
--   * An item is goods (a SERVICE item is HELD), and at least one business of the entity may buy it now by its own profile (115). Which
--     business receives it, and as what, is decided at the receipt.
--   * The unit is the item's base unit, or a conversion from it to the base unit is in force (only that direction, K-144); the quantity has at
--     most the unit's decimals. Whether a received quantity converts exactly is asked at the receipt, of the quantity really received.
--   * Quantity x price of a line is exact at 8 places (what the books hold) or the order is HELD; a price is below 1e20 (what a bill takes).
--   * Quantity above zero. A price of zero is HELD: goods without a price need their own rule for the value of stock.
--   * approved_limit is the ceiling later bills are held to (C-026), so it is what people approve: at least the total of the lines, and at most
--     6 decimals and 18 digits (what the approval route can hold).
-- Approval (056, 041, 035): an approved request for exactly this order: amount = approved_limit, the currency, effect digest = the plan digest,
--   by the quorum of independent people the setting asks for, or without any setting by one (the default route, 132). The one who asked for the approval cannot review it and no reviewer can give the order. The
--   request carries no review member, so the newest approved request for this digest and amount that is valid now for this person is taken; when
--   none is, the newest approved one is judged, and refused, by the route itself (api._approved_request).
-- Equal orders: the same goods at the same price are ordered every week, and an effect digest is enforced once for ever (035). The digest
--   therefore also carries which equal order this is (1, 2, ...), read under the entity's lock. Each needs its own approval, asked after the
--   one before it was given; two approvals of the same equal order still give one order.
-- Order code: PO-000001 and on, one row of numbers per entity without gaps, given under the entity's lock. The request carries none.
-- Order of checks: READ COMMITTED, bound subject, shape (23514), live marker (55000), tenant ACTIVE, authority at the tenant root (where a
--   MONETARY action and its approval live), resource admission, replay (another actor or payload 23505), plan, approval, writes.
-- Decisions taken here for control to confirm (G-15.1): the order code; the supplier role at the root or the entity; tax_class_ref HELD.
-- Known limit for E4: the order's state must move from ORDERED to PART_RECEIVED and RECEIVED (#406 reads it), and 091 refuses every UPDATE.
--   C-025 brings that change with its own guard; 135 writes only ORDERED.
-- K-3: replaces api.authorize_purchase (created by 091, checked by hash first). Renumbering: the file name and the '135' in the last section.
-- Tests: tests/b04-eng-purchase-postgres.mjs (receipt key b04_eq_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)') IS NULL OR to_regprocedure('iam._promote_grantable_action(text,text,text,text)') IS NULL
       OR to_regclass('mdm.business_item_profile') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL OR to_regprocedure('ops._s4_uuid(jsonb)') IS NULL
       OR to_regprocedure('org.current_entity_scope(uuid,uuid)') IS NULL OR to_regprocedure('pol.approval_rule_in_force(uuid,uuid,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '135 requires 010, 056, 063, 091, 107, 112, 115 and 132' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._purchase_order_plan(uuid,jsonb)') IS NOT NULL OR to_regprocedure('api._purchase_order_request(jsonb)') IS NOT NULL
       OR (SELECT count(*) FROM pg_constraint WHERE (conrelid = 'pur.purchase_order'::regclass AND conname = 'purchase_order_unadmitted')
                                                 OR (conrelid = 'pur.purchase_line'::regclass AND conname = 'purchase_line_unadmitted')) <> 2
       OR NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='AuthorizePurchase' AND g.state='HELD' AND g.handler='authorize_purchase' AND g.handler_migration='073') THEN
        RAISE EXCEPTION '135 expects AuthorizePurchase HELD, its two tables held and none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.authorize_purchase(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM 'de3201f1832630f47b85c78859f4fb107a3748c6dbd92d49fce2e8bc0c722ee3' THEN
        RAISE EXCEPTION '135 base differs from the reviewed 091 body of api.authorize_purchase' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: the two holds lifted, one producer, the definer under the live marker
ALTER TABLE pur.purchase_order DROP CONSTRAINT purchase_order_unadmitted;
ALTER TABLE pur.purchase_line DROP CONSTRAINT purchase_line_unadmitted;
CREATE FUNCTION pur.guard_purchase_order_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 S7 writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pur.guard_purchase_order_insert() FROM PUBLIC;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.purchase_order FOR EACH ROW EXECUTE FUNCTION pur.guard_purchase_order_insert();
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.purchase_line FOR EACH ROW EXECUTE FUNCTION pur.guard_purchase_order_insert();
GRANT INSERT ON pur.purchase_order, pur.purchase_line TO c10_definer;
DROP POLICY c10_definer_select ON pur.purchase_order;
DROP POLICY c10_definer_select ON pur.purchase_line;
CREATE POLICY c10_definer_select ON pur.purchase_order FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON pur.purchase_order FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_select ON pur.purchase_line FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON pur.purchase_line FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. the request in one canonical form (no table read)
-- {entity_id, supplier_id, currency, approved_limit, lines[{line_key, item_id, uom_id, qty, unit_price}], held[]}: amounts without trailing
-- zeros, so "2.50" and "2.5" are one request; held names the members r1 does not carry, in the order they are written here.
CREATE FUNCTION api._purchase_order_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('entity_id','supplier_id','lines','currency','approved_limit','case_id','buyer_id'))
          AND ops._s4_uuid(q->'entity_id') AND ops._s4_uuid(q->'supplier_id')
          AND jsonb_typeof(q->'currency') = 'string' AND (q->>'currency') COLLATE "C" ~ '^[A-Z]{3}$'
          AND jsonb_typeof(q->'approved_limit') = 'string' AND (q->>'approved_limit') COLLATE "C" ~ '^(0|[1-9][0-9]{0,29})([.][0-9]{1,8})?$'
          AND jsonb_typeof(q->'lines') = 'array' AND jsonb_array_length(q->'lines') BETWEEN 1 AND 1000;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'authorize_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    FOREACH k IN ARRAY ARRAY['case_id','buyer_id'] LOOP
        IF q ? k AND jsonb_typeof(q->k) <> 'null' THEN held := held || k; END IF;
    END LOOP;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','service_ref','qty','uom_id','unit_price','tax_class_ref','project_spend_basis'))
              AND jsonb_typeof(l->'line_key') = 'string' AND (l->>'line_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
              AND (ops._s4_uuid(l->'item_id') OR (coalesce(jsonb_typeof(l->'item_id'), 'null') = 'null' AND coalesce(jsonb_typeof(l->'service_ref'), 'null') <> 'null'))
              AND ops._s4_uuid(l->'uom_id')
              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$'
              AND jsonb_typeof(l->'unit_price') = 'string' AND (l->>'unit_price') COLLATE "C" ~ '^(0|[1-9][0-9]{0,19})([.][0-9]{1,8})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'authorize_purchase_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['service_ref','tax_class_ref','project_spend_basis'] LOOP
            IF l ? k AND jsonb_typeof(l->k) <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id',
                   'qty', trim_scale((l->>'qty')::numeric)::text, 'unit_price', trim_scale((l->>'unit_price')::numeric)::text));
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'authorize_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('entity_id', q->>'entity_id', 'supplier_id', q->>'supplier_id', 'currency', q->>'currency',
        'approved_limit', trim_scale((q->>'approved_limit')::numeric)::text, 'lines', lines, 'held', to_jsonb(held));
END $$;

-- ---------------------------------------------------------------- 3. the plan: the order as it would be written, its total, its effect digest (no write)
-- p_request is the canonical form of section 2. Line refusals name the line in DETAIL.
CREATE FUNCTION api._purchase_order_plan(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ent uuid := (q->>'entity_id')::uuid; sup uuid := (q->>'supplier_id')::uuid;
        at timestamptz := clock_timestamp(); e record; escope uuid; root uuid; l jsonb; it record; un record; lines jsonb := '[]'::jsonb;
        total numeric := 0; lim numeric := (q->>'approved_limit')::numeric; n int := 0; content char(64); dg char(64); rep int := 0;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: PURCHASE_MEMBER_HELD: AuthorizePurchase r1 does not carry %; re-entry the card that gives it a place to be stored and a rule',
            (SELECT string_agg(x, ', ' ORDER BY o) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(x, o)) USING ERRCODE='55000'; END IF;
    SELECT x.base_currency, x.state INTO e FROM org.legal_entity x WHERE x.tenant_id = p_tenant AND x.id = ent;
    IF NOT FOUND THEN RAISE EXCEPTION 'purchase_entity_unknown' USING ERRCODE='23503'; END IF;
    escope := org.current_entity_scope(p_tenant, ent);
    IF e.state <> 'ACTIVE' OR escope IS NULL THEN RAISE EXCEPTION 'purchase_entity_not_active' USING ERRCODE='23514'; END IF;
    IF q->>'currency' <> e.base_currency THEN
        RAISE EXCEPTION 'HELD: PURCHASE_CURRENCY_HELD: an order in another currency than the base currency of the entity is not admitted in r1; re-entry an approved exchange rate source and rule'
            USING ERRCODE='55000'; END IF;
    root := mdm._tenant_root(p_tenant);
    IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id = p_tenant AND p.id = sup) THEN RAISE EXCEPTION 'purchase_supplier_unknown' USING ERRCODE='23503'; END IF;
    IF NOT EXISTS (SELECT FROM mdm.party p JOIN mdm.party_role r ON r.tenant_id = p.tenant_id AND r.party_id = p.id
                    WHERE p.tenant_id = p_tenant AND p.id = sup AND p.state = 'ACTIVE' AND r.role_key = 'supplier' AND r.scope_id IN (root, escope)
                      AND r.valid_from <= at AND (r.valid_to IS NULL OR at < r.valid_to)) THEN
        RAISE EXCEPTION 'purchase_supplier_not_active' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        n := n + 1;
        SELECT i.id, i.name, i.kind, i.base_uom_id, i.state INTO it FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = (l->>'item_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'purchase_item_unknown' USING ERRCODE='23503', DETAIL=l->>'line_key'; END IF;
        IF it.kind = 'SERVICE' THEN
            RAISE EXCEPTION 'HELD: PURCHASE_SERVICE_HELD: a service on an order is not admitted in r1; re-entry the receipt rule for services' USING ERRCODE='55000', DETAIL=l->>'line_key'; END IF;
        -- at least one business of the entity may buy it now: its newest profile in force is ACTIVE and says so
        IF it.state <> 'ACTIVE' OR NOT EXISTS (SELECT FROM org.business_entity be
              CROSS JOIN LATERAL (SELECT x.state, x.can_buy FROM mdm.business_item_profile x WHERE x.tenant_id = p_tenant AND x.business_id = be.business_id
                                     AND x.item_id = it.id AND x.effective_from <= at ORDER BY x.effective_from DESC, x.revision DESC LIMIT 1) pr
             WHERE be.tenant_id = p_tenant AND be.entity_id = ent AND be.association_period @> at AND pr.state = 'ACTIVE' AND pr.can_buy) THEN
            RAISE EXCEPTION 'purchase_item_not_bought_here' USING ERRCODE='23514', DETAIL=l->>'line_key'; END IF;
        SELECT u.id, u.precision INTO un FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = (l->>'uom_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'purchase_unit_unknown' USING ERRCODE='23503', DETAIL=l->>'line_key'; END IF;
        IF scale((l->>'qty')::numeric) > un.precision THEN RAISE EXCEPTION 'purchase_qty_precision' USING ERRCODE='23514', DETAIL=l->>'line_key'; END IF;
        IF un.id <> it.base_uom_id AND NOT EXISTS (SELECT FROM mdm.conversion c WHERE c.tenant_id = p_tenant AND c.from_uom_id = un.id
              AND c.to_uom_id = it.base_uom_id AND (c.item_id = it.id OR c.item_id IS NULL) AND c.effective_from <= at) THEN
            RAISE EXCEPTION 'purchase_unit_without_conversion' USING ERRCODE='23514', DETAIL=l->>'line_key'; END IF;
        IF (l->>'unit_price')::numeric = 0 THEN
            RAISE EXCEPTION 'HELD: PURCHASE_FREE_GOODS_HELD: goods without a price are not admitted in r1; re-entry a ruled value for stock that costs nothing'
                USING ERRCODE='55000', DETAIL=l->>'line_key'; END IF;
        IF scale(trim_scale((l->>'qty')::numeric * (l->>'unit_price')::numeric)) > 8 THEN
            RAISE EXCEPTION 'HELD: PURCHASE_ROUNDING_HELD: quantity x price of a line is not exact at 8 places; re-entry the approved rounding rule and its account (K-141)'
                USING ERRCODE='55000', DETAIL=l->>'line_key'; END IF;
        total := total + (l->>'qty')::numeric * (l->>'unit_price')::numeric;
        lines := lines || jsonb_build_array(l || jsonb_build_object('line_no', n, 'description', it.name));
    END LOOP;
    IF total > lim THEN RAISE EXCEPTION 'purchase_limit_below_total' USING ERRCODE='23514'; END IF;
    -- the approval route (056) holds an amount of at most 18 digits and 6 decimal places
    IF (q->>'approved_limit') COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'purchase_limit_not_enforceable' USING ERRCODE='23514'; END IF;
    -- the same goods are ordered again and again, and a digest is enforced once for ever (035): the digest also says which equal order this is
    content := api._payload_hash(jsonb_build_object('action', 'AuthorizePurchase', 'contract', 'c24.authorize-purchase.synthetic.r1', 'tenant_id', p_tenant,
        'entity_id', ent, 'supplier_id', sup, 'currency', e.base_currency, 'approved_limit', q->>'approved_limit', 'total', trim_scale(total)::text, 'lines', lines));
    LOOP
        rep := rep + 1;
        dg := api._payload_hash(jsonb_build_object('action', 'AuthorizePurchase', 'content', content, 'equal_order_no', rep));
        EXIT WHEN NOT EXISTS (SELECT FROM pol.effect_enforcement x WHERE x.tenant_id = p_tenant AND x.scope_id = root AND x.action_key = 'AuthorizePurchase' AND x.effect_digest = dg);
    END LOOP;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('entity_id', ent, 'supplier_id', sup, 'currency', e.base_currency, 'approved_limit', q->>'approved_limit', 'total', trim_scale(total)::text,
        'lines', lines, 'equal_order_no', rep, 'effect_digest', dg);
END $$;

-- which approval a MONETARY command uses when its request names none: of the approved requests for exactly this effect the newest that 056 accepts
-- now for this person, else the newest, which 056 then refuses. It decides nothing: api._enforce_native_effect judges the one it returns.
CREATE FUNCTION api._approved_request(p_tenant uuid, p_scope uuid, p_action text, p_actor uuid, p_amount text, p_currency text, p_digest text) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id FROM pol.action_request r
      LEFT JOIN LATERAL pol.approval_rule_in_force(p_tenant, p_scope, p_action, clock_timestamp()) s ON true
     WHERE r.tenant_id = p_tenant AND r.scope_id = p_scope AND r.action_key = p_action AND r.state = 'APPROVED'
       AND r.payload->>'effect_digest' = p_digest AND r.payload->>'amount' = p_amount
     ORDER BY coalesce(pol.effect_approval_valid(p_tenant, p_scope, p_action, r.id, p_digest, p_amount, p_currency, s.rule_id, p_actor,
                                                 (s.parameters->>'expiry_minutes')::integer, true, clock_timestamp()), false) DESC, r.created_at DESC, r.id LIMIT 1
$$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_purchase_order_request','_purchase_order_plan','_approved_request') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. C-024 AuthorizePurchase r1
CREATE OR REPLACE FUNCTION api.authorize_purchase(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb;
        reqid uuid; e record; at timestamptz; n bigint; code text; s bigint; res jsonb; lids uuid[];
        pid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'authorize_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._purchase_order_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: AuthorizePurchase acts only inside a live synthetic isolation context (K-149 (2)); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'AuthorizePurchase', 'tenant_id', p_tenant, 'request', q));
    -- authority at the tenant root, before any read of the entity, the supplier or the items (no existence oracle)
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'AuthorizePurchase');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('AuthorizePurchase');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.purchase_order.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'AuthorizePurchase', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'po_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.purchase_order'
               AND a.subject_id = (prior.result_projection->>'po_id')::uuid AND a.action_key = 'AuthorizePurchase'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one order of an entity at a time from here: which equal order this is, and its number, are read under this lock
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.purchase_order.entity:' || p_tenant::text || ':' || (q->>'entity_id'), 0));
    plan := api._purchase_order_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    reqid := api._approved_request(p_tenant, root, 'AuthorizePurchase', w.actor_id, plan->>'approved_limit', plan->>'currency', plan->>'effect_digest');
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'AuthorizePurchase', plan->>'approved_limit', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    SELECT count(*) + 1 INTO n FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.entity_id = (plan->>'entity_id')::uuid;
    code := 'PO-' || lpad(n::text, greatest(6, length(n::text)), '0');
    at := clock_timestamp();
    lids := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, jsonb_array_length(plan->'lines')));
    res := jsonb_build_object('po_id', pid, 'commitment_id', NULL, 'order_code', code, 'state', 'ORDERED', 'total', plan->>'total', 'currency', plan->>'currency',
             'approved_limit', plan->>'approved_limit', 'equal_order_no', plan->'equal_order_no', 'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid,
             'lines', (SELECT jsonb_agg(jsonb_build_object('line_key', x->>'line_key', 'line_no', o, 'po_line_id', lids[o]) ORDER BY o)
                         FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)));
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.purchase_order',pid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
      VALUES (pid,p_tenant,1,at,at,(plan->>'supplier_id')::uuid,(plan->>'entity_id')::uuid,code,plan->>'currency',(plan->>'approved_limit')::numeric,'ORDERED');
    INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      SELECT lids[o],p_tenant,1,at,at,pid,o,(x->>'item_id')::uuid,x->>'description',(x->>'qty')::numeric,(x->>'uom_id')::uuid,(x->>'unit_price')::numeric
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'AuthorizePurchase',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c24.authorize-purchase.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'AuthorizePurchase', 'pur.purchase_order', pid, h);
    RETURN QUERY SELECT pid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('AuthorizePurchase', 'authorize_purchase', '073', '135');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('AuthorizePurchase','MANDATORY','{authorize_purchase}','135',
     'K-149 (2), C-024 AuthorizePurchase r1: synthetic-only purchase order with item lines, with the 056 effect approval; the order every goods receipt (E4) is recorded against');
