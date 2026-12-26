-- 202 PROVISIONAL NUMBER (card B5-2 #188, third part; lane L1, C10-ENGINE), stacked on 201. The final number is set on issue #113 by the Integrator.
-- C-038 TransformLot r1: goods become other goods, or another lot, in one entry and without a recipe: a tin is tinted, a lot is divided, two lots are joined.
-- Sources: BP_Command_Fields C-038; BP_Tables T-251, T-261, T-262, T-263, T-264; b05/design/contracts.json card B5-2; Center K-149, K-152 (3), K-153, K-158,
--   K-160 (2); H-20.3, H-21.34; the readings this card needed are in the Center row named in its pull request.
--
-- REQUEST {method_version_id, input_lines [{line_key, item_id, qty, uom_id, location_id, lot_id}], output_lines [{line_key, item_id, qty, uom_id, location_id,
--   lot_code, expiry_date}], loss_lines [{line_key, item_id, qty, uom_id}], cost_evidence_ids [one stock sheet TRANSFORM], actual_at}. The site is that of the
--   first input place, and every place is of that site.
-- QUANTITIES. What goes in equals what comes out plus what is lost, to the last digit, in one unit: r1 takes goods that share one base unit; others are HELD
--   until a certified conversion between them exists. A loss names goods that went in.
-- VALUE. The input leaves at the moving average (FEFO where kept by lot) onto WORK_IN_PROGRESS, and the output takes all of it in the same entry, by quantity
--   over the running total: the account ends where it began. A loss has no value of its own, the output carries it. Goods that are wholly lost are a waste
--   (C-033), not a transformation: without output the request is refused.
-- SECOND PERSON, always: no recipe says that these goods may become those. Another person approves exactly this entry (056 route at the workspace root); the
--   amount is a ceiling for the value. Routine work belongs in a recipe and a work order, which ask nobody while the recipe is followed.
-- METHOD. method_version_id names a registered definition of family method_version_ref with the schema c10.transform-method/1, in force on the day; that schema
--   stands for the value rule above. Another rule (by sales value, a fixed price for a by-product) is another schema and another card.
-- LOTS. The rules of 166 and 201 for lots that are made. Every input lot is linked to every output lot (kind TRANSFORM) with its share, a loss included. A lot
--   never comes out of itself. Goods that stay the same goods keep their age: the new lot may not expire later than the lots it is made of.
-- MADE HERE. The business has its switch pack.production on when it is entered, as for a work order. Other goods than those that went in must be goods it makes (can_manufacture).
-- mfg.cost_allocation_evidence is storage only: it needs a cost pool, and fin.actual_cost_pool has no producer before C-049 AllocateCost.
-- NOT HERE: serial numbers, taking a transformation back, moving goods between sites, packing into goods counted in another unit.
-- Synthetic only. Lock order: request key, the lot codes, the links of the tenant, the sheet number, the profiles, the pools.
-- READ: api.transformations, for the Owner and for whoever may transform at that site. It shows no money.
-- K-3: new objects only. Renumbering: the file name and the '202' in the registry rows. Tests: tests/b05-transform-postgres.mjs.

DO $check$ BEGIN
    IF to_regprocedure('api._link_lots(uuid,uuid,jsonb,jsonb,timestamptz,uuid,text)') IS NULL OR to_regprocedure('api._made_lot_rule(uuid,jsonb,integer,text,boolean,date,jsonb)') IS NULL
       OR NOT ops.stock_sheet_schema()->'sheet_kinds' ? 'TRANSFORM' THEN RAISE EXCEPTION '215 requires 200 and 201' USING ERRCODE='55000'; END IF;
    IF to_regclass('mfg.transformation') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key = 'TransformLot') THEN
        RAISE EXCEPTION '215 expects none of its objects before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE mfg.transformation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    method_version_ref uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    input_qty numeric(38,12) NOT NULL CHECK (input_qty > 0),               -- all three in the one base unit of the goods
    output_qty numeric(38,12) NOT NULL CHECK (output_qty > 0),
    loss_qty numeric(38,12) NOT NULL CHECK (loss_qty >= 0),
    evidence_ref uuid NOT NULL,
    state text NOT NULL CONSTRAINT transformation_state_known CHECK (state = 'TRANSFORMED'),
    site_id uuid NOT NULL,
    business_id uuid NOT NULL,
    base_uom_id uuid NOT NULL,
    sheet_no text NOT NULL CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    value numeric(38,8) NOT NULL CHECK (value > 0),                        -- what the input was worth, and so the output
    approval_request_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT transformation_balances CHECK (input_qty = output_qty + loss_qty),
    CONSTRAINT transformation_one_sheet UNIQUE (tenant_id, evidence_ref),
    CONSTRAINT transformation_one_number UNIQUE (tenant_id, site_id, sheet_no),
    CONSTRAINT transformation_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT transformation_one_approval UNIQUE (tenant_id, approval_request_id),
    FOREIGN KEY (tenant_id, method_version_ref) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, base_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX transformation_method ON mfg.transformation (tenant_id, method_version_ref);
CREATE INDEX transformation_business ON mfg.transformation (tenant_id, business_id);
CREATE INDEX transformation_uom ON mfg.transformation (tenant_id, base_uom_id);

CREATE TABLE mfg.transform_input_line (                                    -- one row for every lot part that left the shelf
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    lot_id uuid,
    serial_ids jsonb CONSTRAINT transform_input_line_serial_held CHECK (serial_ids IS NULL),
    source_line_id uuid CONSTRAINT transform_input_line_source_held CHECK (source_line_id IS NULL),
    location_id uuid NOT NULL,
    source_line_id_kind text CONSTRAINT transform_input_line_source_kind_held CHECK (source_line_id_kind IS NULL),
    part_no bigint NOT NULL CHECK (part_no >= 1),
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    value numeric(38,8) NOT NULL CHECK (value > 0),
    movement_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT transform_input_line_one_part UNIQUE (tenant_id, parent_id, line_no, part_no),
    CONSTRAINT transform_input_line_one_movement UNIQUE (tenant_id, movement_id),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES mfg.transformation(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT transform_input_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, movement_id) REFERENCES inv.movement(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX transform_input_line_lot ON mfg.transform_input_line (tenant_id, item_id, lot_id);
CREATE INDEX transform_input_line_uom ON mfg.transform_input_line (tenant_id, uom_id);
CREATE INDEX transform_input_line_location ON mfg.transform_input_line (tenant_id, location_id);

CREATE TABLE mfg.transform_output_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    lot_id uuid,
    serial_ids jsonb CONSTRAINT transform_output_line_serial_held CHECK (serial_ids IS NULL),
    source_line_id uuid CONSTRAINT transform_output_line_source_held CHECK (source_line_id IS NULL),
    location_id uuid NOT NULL,
    source_line_id_kind text CONSTRAINT transform_output_line_source_kind_held CHECK (source_line_id_kind IS NULL),
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    value numeric(38,8) NOT NULL CHECK (value > 0),
    movement_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT transform_output_line_one_number UNIQUE (tenant_id, parent_id, line_no),
    CONSTRAINT transform_output_line_one_key UNIQUE (tenant_id, parent_id, line_key),
    CONSTRAINT transform_output_line_one_movement UNIQUE (tenant_id, movement_id),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES mfg.transformation(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT transform_output_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, movement_id) REFERENCES inv.movement(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX transform_output_line_lot ON mfg.transform_output_line (tenant_id, item_id, lot_id);
CREATE INDEX transform_output_line_uom ON mfg.transform_output_line (tenant_id, uom_id);
CREATE INDEX transform_output_line_location ON mfg.transform_output_line (tenant_id, location_id);

CREATE TABLE mfg.transform_loss_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    lot_id uuid CONSTRAINT transform_loss_line_lot_held CHECK (lot_id IS NULL),
    serial_ids jsonb CONSTRAINT transform_loss_line_serial_held CHECK (serial_ids IS NULL),
    source_line_id uuid CONSTRAINT transform_loss_line_source_held CHECK (source_line_id IS NULL),
    location_id uuid CONSTRAINT transform_loss_line_location_held CHECK (location_id IS NULL),
    source_line_id_kind text CONSTRAINT transform_loss_line_source_kind_held CHECK (source_line_id_kind IS NULL),
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    UNIQUE (tenant_id, id),
    CONSTRAINT transform_loss_line_one_number UNIQUE (tenant_id, parent_id, line_no),
    CONSTRAINT transform_loss_line_one_key UNIQUE (tenant_id, parent_id, line_key),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES mfg.transformation(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT transform_loss_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX transform_loss_line_lot ON mfg.transform_loss_line (tenant_id, item_id, lot_id);
CREATE INDEX transform_loss_line_uom ON mfg.transform_loss_line (tenant_id, uom_id);
CREATE INDEX transform_loss_line_location ON mfg.transform_loss_line (tenant_id, location_id);

CREATE TABLE mfg.cost_allocation_evidence (                                -- storage only (header)
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    work_order_id uuid NOT NULL,
    cost_pool_ref uuid NOT NULL,
    basis_version_ref uuid NOT NULL,
    amount numeric(38,8) NOT NULL CHECK (amount >= 0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    evidence_ref uuid NOT NULL,
    CONSTRAINT cost_allocation_evidence_unadmitted CHECK (false),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, work_order_id) REFERENCES mfg.work_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, cost_pool_ref) REFERENCES fin.actual_cost_pool(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, basis_version_ref) REFERENCES pol.registered_definition(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX cost_allocation_evidence_order ON mfg.cost_allocation_evidence (tenant_id, work_order_id);
CREATE INDEX cost_allocation_evidence_pool ON mfg.cost_allocation_evidence (tenant_id, cost_pool_ref);
CREATE INDEX cost_allocation_evidence_basis ON mfg.cost_allocation_evidence (tenant_id, basis_version_ref);
CREATE INDEX cost_allocation_evidence_paper ON mfg.cost_allocation_evidence (tenant_id, evidence_ref);

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mfg.transformation','mfg.transform_input_line','mfg.transform_output_line','mfg.transform_loss_line','mfg.cost_allocation_evidence'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b05_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer()', t);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
        CONTINUE WHEN t = 'mfg.cost_allocation_evidence';
        EXECUTE format('GRANT INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- the links between lots: a transformation makes them too
ALTER TABLE inv.lot_genealogy_edge DROP CONSTRAINT lot_genealogy_edge_yield;
ALTER TABLE inv.lot_genealogy_edge ADD CONSTRAINT lot_genealogy_edge_admitted CHECK (edge_kind IN ('YIELD','TRANSFORM'));      -- PACK, SPLIT and MERGE stay HELD

-- ---------------------------------------------------------------- 2. the request in one canonical form (no table read)
CREATE FUNCTION api._transform_lot_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; part text; l jsonb; c jsonb; more jsonb; k text; t timestamptz; held text[] := '{}'; may text[]; no text[];
        res jsonb := jsonb_build_object('input_lines', '[]'::jsonb, 'output_lines', '[]'::jsonb, 'loss_lines', '[]'::jsonb);
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('method_version_id','input_lines','output_lines','loss_lines','cost_evidence_ids','actual_at'))
          AND ops._s4_uuid(q->'method_version_id')
          AND jsonb_typeof(q->'input_lines') = 'array' AND jsonb_array_length(q->'input_lines') BETWEEN 1 AND 1000
          AND jsonb_typeof(q->'output_lines') = 'array' AND jsonb_array_length(q->'output_lines') BETWEEN 1 AND 1000
          AND jsonb_typeof(q->'loss_lines') = 'array' AND jsonb_array_length(q->'loss_lines') <= 1000
          AND jsonb_typeof(q->'cost_evidence_ids') = 'array' AND jsonb_array_length(q->'cost_evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'cost_evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false));
    IF coalesce(ok, false) AND coalesce(jsonb_typeof(q->'actual_at'), 'null') <> 'null' THEN t := api._production_moment(q->'actual_at'); ok := t IS NOT NULL; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'transform_lot_request_invalid' USING ERRCODE='23514'; END IF;
    FOREACH part IN ARRAY ARRAY['input_lines','output_lines','loss_lines'] LOOP
        may := CASE part WHEN 'output_lines' THEN ARRAY['lot_code','expiry_date'] ELSE '{}'::text[] END;
        no := ARRAY['serial_ids','source_line_id'] || CASE part WHEN 'output_lines' THEN ARRAY['lot_id'] WHEN 'loss_lines' THEN ARRAY['lot_id','location_id'] ELSE '{}'::text[] END;
        FOR l IN SELECT x FROM jsonb_array_elements(q->part) WITH ORDINALITY z(x, o) ORDER BY o LOOP
            c := api._production_line(l);
            ok := c IS NOT NULL
                  AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x <> ALL (ARRAY['line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'] || may))
                  AND (part = 'loss_lines' OR ops._s4_uuid(l->'location_id'));
            more := '{}'::jsonb;
            IF ok AND part = 'input_lines' AND coalesce(jsonb_typeof(l->'lot_id'), 'null') <> 'null' THEN
                ok := ops._s4_uuid(l->'lot_id'); more := jsonb_build_object('lot_id', l->>'lot_id'); END IF;
            IF ok AND part = 'output_lines' THEN
                more := jsonb_strip_nulls(jsonb_build_object('lot_code', l->'lot_code', 'expiry_date', l->'expiry_date'));
                ok := (NOT more ? 'lot_code' OR (jsonb_typeof(more->'lot_code') = 'string' AND (more->>'lot_code') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'))
                      AND (NOT more ? 'expiry_date' OR (more ? 'lot_code' AND jsonb_typeof(more->'expiry_date') = 'string' AND (more->>'expiry_date') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'));
                IF ok AND more ? 'expiry_date' THEN BEGIN PERFORM (more->>'expiry_date')::date; EXCEPTION WHEN others THEN ok := false; END; END IF;
            END IF;
            IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'transform_lot_request_invalid' USING ERRCODE='23514'; END IF;
            FOREACH k IN ARRAY no LOOP
                IF coalesce(jsonb_typeof(l->k), 'null') <> 'null' AND (k || ' in ' || part) <> ALL (held) THEN held := held || (k || ' in ' || part); END IF;
            END LOOP;
            IF part <> 'loss_lines' THEN more := more || jsonb_build_object('location_id', l->>'location_id'); END IF;
            res := jsonb_set(res, ARRAY[part], (res->part) || jsonb_build_array(c || more));
        END LOOP;
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') <> count(*) FROM jsonb_array_elements((res->'input_lines') || (res->'output_lines') || (res->'loss_lines')) x) THEN
        RAISE EXCEPTION 'transform_lot_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'cost_evidence_ids') > 1 THEN held := held || 'a second evidence id'::text; END IF;
    RETURN res || jsonb_build_object('method_version_id', q->>'method_version_id', 'evidence_id', q->'cost_evidence_ids'->>0, 'actual_at', api._instant(t), 'held', to_jsonb(held));
END $$;

-- ---------------------------------------------------------------- 3. what a transformation will do, worked out in one place (writes nothing). A client never computes this
CREATE FUNCTION api._transform_lot_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pl mfg.work_order; act timestamptz; no text; cur text; def record; part text; l jsonb; b jsonb; n int;
        unit uuid; sums jsonb := '{}'::jsonb; total numeric; done jsonb := '{}'::jsonb; rows jsonb; prof mdm.business_item_profile; mode text; dated boolean; dayt date; mrefs uuid[]; inv_a uuid; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: TRANSFORM_MEMBER_HELD: TransformLot r1 does not carry %; re-entry the serial card, or a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    -- the place: the site of the first input, its business and that business's legal entity
    SELECT s.id, s.business_id INTO pl.site_id, pl.business_id FROM org.location x JOIN org.site s ON s.tenant_id = p_tenant AND s.id = x.site_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->'input_lines'->0->>'location_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_location_unknown' USING ERRCODE='23503'; END IF;
    act := coalesce(timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond', p_at);
    IF act > p_at THEN RAISE EXCEPTION 'transform_date_in_future' USING ERRCODE='23514'; END IF;
    no := api._production_sheet(p_tenant, (q->>'evidence_id')::uuid, 'TRANSFORM', pl, act, p_at);
    SELECT e.id, e.base_currency INTO pl.entity_id, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = pl.business_id AND be.association_period @> act;
    IF NOT FOUND THEN RAISE EXCEPTION 'transform_business_not_of_entity' USING ERRCODE='23514'; END IF;
    -- the method
    SELECT d.effective_from, d.effective_to INTO def FROM pol.registered_definition d
     WHERE d.tenant_id = p_tenant AND d.id = (q->>'method_version_id')::uuid AND d.family_key = 'method_version_ref' AND d.schema_version = 'c10.transform-method/1';
    IF NOT FOUND THEN RAISE EXCEPTION 'transform_method_unknown' USING ERRCODE='23503'; END IF;
    IF def.effective_from > act OR def.effective_to <= act THEN RAISE EXCEPTION 'transform_method_not_in_force' USING ERRCODE='23514'; END IF;
    IF NOT api._makes_goods(p_tenant, pl.business_id, p_at) THEN
        RAISE EXCEPTION 'HELD: PRODUCTION_CAPABILITY_HELD: the business does not have the production capability pack.production; re-entry SetBusinessOption pack.production for the business' USING ERRCODE='55000'; END IF;
    dayt := api._business_day(p_tenant, pl.business_id, act);
    -- the lines, each in its base unit; all goods share one
    FOREACH part IN ARRAY ARRAY['input_lines','output_lines','loss_lines'] LOOP
        n := 0; total := 0; rows := '[]'::jsonb;
        FOR l IN SELECT x FROM jsonb_array_elements(q->part) WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1;
            IF l ? 'location_id' THEN PERFORM api._production_location(p_tenant, pl, (l->>'location_id')::uuid, act); END IF;
            b := api._stock_base_quantity(p_tenant, (l->>'item_id')::uuid, (l->>'uom_id')::uuid, (l->>'qty')::numeric, act, p_at);
            unit := coalesce(unit, (b->>'base_uom_id')::uuid);
            IF (b->>'base_uom_id')::uuid <> unit THEN
                RAISE EXCEPTION 'HELD: TRANSFORM_UNITS_HELD: these goods are not kept in one unit, so what goes in cannot be set against what comes out; re-entry a certified conversion between the goods'
                    USING ERRCODE='55000', DETAIL=part || ' ' || n; END IF;
            IF part = 'loss_lines' AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'input_lines') x WHERE x->>'item_id' = l->>'item_id') THEN
                RAISE EXCEPTION 'transform_loss_of_other_goods' USING ERRCODE='23514', DETAIL=n::text; END IF;
            IF part = 'output_lines' THEN
                prof := api._item_profile_at(p_tenant, pl.business_id, (l->>'item_id')::uuid, act);
                PERFORM api._item_profile_at(p_tenant, pl.business_id, (l->>'item_id')::uuid, p_at);      -- set aside since that day: refused by name
                SELECT z.tracking_mode, z.expiry_required INTO mode, dated FROM api._stock_tracking(p_tenant, pl.business_id, (l->>'item_id')::uuid) z;
                IF NOT prof.can_stock THEN RAISE EXCEPTION 'transform_output_not_made_here' USING ERRCODE='23514', DETAIL=n::text; END IF;
                IF EXISTS (SELECT FROM jsonb_array_elements(q->'input_lines') x WHERE x->>'item_id' = l->>'item_id') THEN
                    IF mode IS DISTINCT FROM 'LOT' THEN RAISE EXCEPTION 'transform_changes_nothing' USING ERRCODE='23514', DETAIL=n::text; END IF;
                ELSIF NOT prof.can_manufacture THEN RAISE EXCEPTION 'transform_output_not_made_here' USING ERRCODE='23514', DETAIL=n::text; END IF;
                PERFORM api._made_lot_rule(p_tenant, l, n, mode, dated, dayt, q->'output_lines');
            END IF;
            total := total + (b->>'base_qty')::numeric;
            rows := rows || jsonb_build_array(l || b || jsonb_build_object('line_no', n));
        END LOOP;
        done := done || jsonb_build_object(part, rows); sums := sums || jsonb_build_object(part, trim_scale(total)::text);
    END LOOP;
    IF (sums->>'input_lines')::numeric <> (sums->>'output_lines')::numeric + (sums->>'loss_lines')::numeric THEN
        RAISE EXCEPTION 'transform_quantities_do_not_balance' USING ERRCODE='23514',
            DETAIL=format('in %s, out %s, lost %s', sums->>'input_lines', sums->>'output_lines', sums->>'loss_lines'); END IF;
    mrefs := pol.stock_valuation_method(p_tenant, act);
    IF mrefs IS NULL THEN
        RAISE EXCEPTION 'HELD: TRANSFORM_VALUATION_HELD: no stock valuation method (family method_version_ref) is in force on that day; re-entry a registered moving-average method definition for the tenant' USING ERRCODE='55000'; END IF;
    IF cardinality(mrefs) <> 1 THEN
        RAISE EXCEPTION 'HELD: TRANSFORM_VALUATION_AMBIGUOUS: more than one stock valuation method is in force on that day and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
    inv_a := api._account_role_at(p_tenant, pl.entity_id, pl.business_id, 'INVENTORY', act);
    pl.wip_account_id := api._account_role_at(p_tenant, pl.entity_id, pl.business_id, 'WORK_IN_PROGRESS', act);
    -- what a second person approves: exactly these goods, places, lots, this method, this paper and this day
    content := jsonb_build_object('action', 'TransformLot', 'contract', 'c38.transform-lot.synthetic.r1', 'tenant_id', p_tenant, 'site_id', pl.site_id, 'business_id', pl.business_id,
        'method_version_id', q->>'method_version_id', 'evidence_id', q->>'evidence_id', 'actual_at', q->'actual_at', 'currency', cur, 'base_uom_id', unit,
        'input_qty', sums->>'input_lines', 'output_qty', sums->>'output_lines', 'loss_qty', sums->>'loss_lines') || done;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('sheet_no', no, 'act', api._instant(act), 'entity_id', pl.entity_id, 'valuation_ref', mrefs[1], 'inventory_account_id', inv_a, 'wip_account_id', pl.wip_account_id,
        'effect_digest', api._payload_hash(content));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_transform_lot_request','_transform_lot_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 4. C-038 TransformLot r1
CREATE FUNCTION api.transform_lot(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        plan jsonb; sit uuid; biz uuid; ent uuid; act timestamptz; root uuid; ap record; e record; pk record; bs record; ln jsonb; pt jsonb; lt jsonb; out jsonb; n int := 0; k int; lid uuid; part text;
        total numeric := 0; whole numeric; upto numeric := 0; val numeric; made jsonb := '[]'::jsonb; gone jsonb := '[]'::jsonb; come jsonb := '[]'::jsonb; lots jsonb; edges int; mids uuid[] := '{}'; jids uuid[] := '{}'; st text; msg text; det text; hin text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'transform_lot_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._transform_lot_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: TransformLot acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'TransformLot', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site of the first input place; an unknown place is refused as authority (no existence oracle)
    SELECT x.site_id INTO sit FROM org.location x WHERE x.tenant_id = p_tenant AND x.id = (q->'input_lines'->0->>'location_id')::uuid;
    sc := api._site_scope(p_tenant, sit);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'TransformLot');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('TransformLot');
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.transformation.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'TransformLot', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'transformation_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.transformation'
               AND a.subject_id = (prior.result_projection->>'transformation_id')::uuid AND a.action_key = 'TransformLot'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- makers and receivers of one lot code, one after the other; and when a lot already exists, the links of the tenant, so that two entries cannot close a circle together
    FOR pk IN SELECT DISTINCT x->>'lot_code' AS code FROM jsonb_array_elements(q->'output_lines') x WHERE x ? 'lot_code' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_lot:' || p_tenant::text || ':' || pk.code, 0));
    END LOOP;
    IF EXISTS (SELECT FROM jsonb_array_elements(q->'output_lines') x JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.item_id = (x->>'item_id')::uuid AND z.lot_code = x->>'lot_code') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.lot_genealogy:' || p_tenant::text, 0)); END IF;
    at := clock_timestamp();
    plan := api._transform_lot_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (plan->>'act')::bigint * interval '1 microsecond'; biz := (plan->>'business_id')::uuid; ent := (plan->>'entity_id')::uuid; whole := (plan->>'output_qty')::numeric;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':TRANSFORM:' || (plan->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM mfg.transformation x WHERE x.tenant_id = p_tenant AND x.evidence_ref = (q->>'evidence_id')::uuid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM mfg.transformation x WHERE x.tenant_id = p_tenant AND x.site_id = sit AND x.sheet_no = plan->>'sheet_no') THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- another person's approval of exactly this entry
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'TransformLot', w.actor_id, plan->>'currency', plan->>'effect_digest');
    IF ap.request_id IS NULL THEN
        RAISE EXCEPTION 'HELD: TRANSFORM_APPROVAL_HELD: no recipe says that these goods may become those; re-entry an approval of exactly this entry by another person (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'TransformLot', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements((plan->'input_lines') || (plan->'output_lines')) x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mfg.transformation',rid::text,h,w.actor_id,act,at,'RECORDED');
    -- the input leaves its shelves first: only then is it known what the output is worth. The rows follow the head, which carries the value
    BEGIN
        part := 'input_lines ';
        FOR ln IN SELECT x FROM jsonb_array_elements(plan->'input_lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1; k := 0;
            pt := api._issue_lot_split(p_tenant, ent, biz, (ln->>'item_id')::uuid, (ln->>'location_id')::uuid, (ln->>'base_qty')::numeric, (ln->>'lot_id')::uuid, act);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            PERFORM api._item_profile_at(p_tenant, biz, (ln->>'item_id')::uuid, at);   -- set aside since that day: refused by name; the engine asks for the day itself
            FOR lt IN SELECT x FROM jsonb_array_elements(pt) WITH ORDINALITY t(x, o) ORDER BY o LOOP
                k := k + 1;
                out := api._post_stock_movement(p_tenant, occ, 'mfg.transform_input_line:' || n || '.' || k, e.policy_version_id, act,
                         jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', ln->>'location_id', 'item_id', ln->>'item_id', 'uom_id', ln->>'base_uom_id',
                            'inventory_account_id', bs.inventory_account_id, 'offset_account_id', plan->>'wip_account_id', 'method_version_ref', bs.method_version_ref) || lt, NULL);
                PERFORM api._aud_context(p_tenant);
                mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
                gone := gone || jsonb_build_array(ln || jsonb_build_object('lot_id', lt->>'lot_id', 'part_no', k, 'base_qty', lt->>'qty', 'value', out->>'value', 'movement_id', out->>'movement_id'));
            END LOOP;
        END LOOP;
        IF total > ap.ceiling::numeric THEN
            RAISE EXCEPTION 'HELD: TRANSFORM_ABOVE_APPROVAL_HELD: the goods are worth %, more than the approved %; re-entry a new approval', trim_scale(total), ap.ceiling USING ERRCODE='55000'; END IF;
        SELECT coalesce(jsonb_agg(jsonb_build_object('lot_id', z.lot_id, 'item_id', z.item_id, 'uom_id', plan->>'base_uom_id', 'qty', trim_scale(z.qty)::text) ORDER BY z.lot_id), '[]'::jsonb) INTO lots
          FROM (SELECT (x->>'lot_id')::uuid AS lot_id, x->>'item_id' AS item_id, sum((x->>'base_qty')::numeric) AS qty FROM jsonb_array_elements(gone) x WHERE x->>'lot_id' IS NOT NULL GROUP BY 1, 2) z;
        part := 'output_lines '; n := 0;
        IF jsonb_array_length(lots) * jsonb_array_length(plan->'output_lines') > 10000 THEN
            RAISE EXCEPTION 'HELD: TRANSFORM_TRACE_TOO_LARGE_HELD: more than 10000 links between lots in one entry; re-entry smaller entries' USING ERRCODE='55000'; END IF;
        IF api._lots_made_of(p_tenant, ARRAY(SELECT (x->>'lot_id')::uuid FROM jsonb_array_elements(lots) x),
                             ARRAY(SELECT z.id FROM jsonb_array_elements(plan->'output_lines') x JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.item_id = (x->>'item_id')::uuid AND z.lot_code = x->>'lot_code')) THEN
            RAISE EXCEPTION 'made_lot_of_itself' USING ERRCODE='23514'; END IF;
        FOR ln IN SELECT x FROM jsonb_array_elements(plan->'output_lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1; lid := NULL;
            -- the same goods in another lot keep their age
            IF EXISTS (SELECT FROM jsonb_array_elements(lots) x JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = (x->>'lot_id')::uuid
                        WHERE x->>'item_id' = ln->>'item_id' AND api._lot_expiry(p_tenant, z.id) < coalesce((ln->>'expiry_date')::date, 'infinity'::date)) THEN
                RAISE EXCEPTION 'transform_makes_goods_younger' USING ERRCODE='23514'; END IF;
            val := api._value_share(total, upto + (ln->>'base_qty')::numeric, whole) - CASE WHEN upto = 0 THEN 0 ELSE api._value_share(total, upto, whole) END;
            upto := upto + (ln->>'base_qty')::numeric;
            IF val <= 0 THEN
                RAISE EXCEPTION 'HELD: TRANSFORM_ZERO_VALUE_HELD: a line of the goods is worth less than the books can hold; re-entry the approved rounding rule and its account (K-141)' USING ERRCODE='55000'; END IF;
            IF ln ? 'lot_code' THEN
                lid := api._made_lot(p_tenant, (ln->>'item_id')::uuid, ln->>'lot_code', (ln->>'expiry_date')::date, act);
                made := made || jsonb_build_array(jsonb_build_object('line_no', n, 'line_key', ln->>'line_key', 'lot_id', lid, 'uom_id', ln->>'base_uom_id', 'qty', ln->>'base_qty'));
            END IF;
            out := api._post_stock_movement(p_tenant, occ, 'mfg.transform_output_line:' || n, e.policy_version_id, act,
                     jsonb_build_object('direction', 'RECEIPT', 'entity_id', ent, 'business_id', biz, 'location_id', ln->>'location_id', 'item_id', ln->>'item_id', 'qty', ln->>'base_qty',
                        'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id', 'offset_account_id', plan->>'wip_account_id', 'method_version_ref', plan->>'valuation_ref',
                        'value', trim_scale(val)::text) || CASE WHEN lid IS NOT NULL THEN jsonb_build_object('lot_id', lid) ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
            come := come || jsonb_build_array(ln || jsonb_build_object('lot_id', lid, 'value', trim_scale(val)::text, 'movement_id', out->>'movement_id'));
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), part || n), HINT = coalesce(hin, '');
    END;
    INSERT INTO mfg.transformation (id,tenant_id,version,created_at,updated_at,method_version_ref,occurrence_id,input_qty,output_qty,loss_qty,evidence_ref,state,site_id,business_id,base_uom_id,sheet_no,actual_at,
                                    value,approval_request_id)
      VALUES (rid,p_tenant,1,at,at,(q->>'method_version_id')::uuid,occ,(plan->>'input_qty')::numeric,whole,(plan->>'loss_qty')::numeric,(q->>'evidence_id')::uuid,'TRANSFORMED',sit,biz,
              (plan->>'base_uom_id')::uuid,plan->>'sheet_no',act,total,ap.request_id);
    INSERT INTO mfg.transform_input_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,location_id,part_no,base_qty,value,movement_id)
      SELECT gen_random_uuid(),p_tenant,rid,x.line_no,x.line_key,x.item_id,x.qty,x.uom_id,x.lot_id,x.location_id,x.part_no,x.base_qty,x.value,x.movement_id
        FROM jsonb_to_recordset(gone) AS x(line_no bigint, line_key text, item_id uuid, qty numeric, uom_id uuid, lot_id uuid, location_id uuid, part_no bigint, base_qty numeric, value numeric, movement_id uuid);
    INSERT INTO mfg.transform_output_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,location_id,base_qty,value,movement_id)
      SELECT gen_random_uuid(),p_tenant,rid,x.line_no,x.line_key,x.item_id,x.qty,x.uom_id,x.lot_id,x.location_id,x.base_qty,x.value,x.movement_id
        FROM jsonb_to_recordset(come) AS x(line_no bigint, line_key text, item_id uuid, qty numeric, uom_id uuid, lot_id uuid, location_id uuid, base_qty numeric, value numeric, movement_id uuid);
    INSERT INTO mfg.transform_loss_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,base_qty)
      SELECT gen_random_uuid(),p_tenant,rid,x.line_no,x.line_key,x.item_id,x.qty,x.uom_id,x.base_qty
        FROM jsonb_to_recordset(plan->'loss_lines') AS x(line_no bigint, line_key text, item_id uuid, qty numeric, uom_id uuid, base_qty numeric);
    edges := api._link_lots(p_tenant, occ, lots, made, act, (q->>'evidence_id')::uuid, 'TRANSFORM');
    res := jsonb_build_object('transformation_id', rid, 'state', 'TRANSFORMED', 'site_id', sit, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'value', trim_scale(total)::text,
             'currency', plan->>'currency', 'input_qty', plan->>'input_qty', 'output_qty', plan->>'output_qty', 'loss_qty', plan->>'loss_qty', 'lot_links', edges, 'effect_digest', plan->>'effect_digest',
             'policy_version_id', e.policy_version_id, 'approval_request_id', ap.request_id, 'approved_ceiling', ap.ceiling, 'enforcement_id', e.enforcement_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'TransformLot',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c38.transform-lot.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'TransformLot', 'mfg.transformation', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.transform_lot(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.transform_lot(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.transform_lot(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 5. read: the transformations of one site, newest first, without money
CREATE FUNCTION api.transformations(p_subject text, p_tenant uuid, p_site uuid)
RETURNS TABLE (transformation_id uuid, sheet_no text, actual_at timestamptz, created_at timestamptz, method_version_id uuid, base_uom_id uuid, input_qty text, output_qty text, loss_qty text,
               input_lines jsonb, output_lines jsonb, loss_lines jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    sc := api._site_scope(p_tenant, p_site);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, sc), false) THEN PERFORM api._prove_scoped(p_subject, p_tenant, sc, 'TransformLot'); END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT t.id, t.sheet_no, t.actual_at, t.created_at, t.method_version_ref, t.base_uom_id, trim_scale(t.input_qty)::text, trim_scale(t.output_qty)::text, trim_scale(t.loss_qty)::text,
             (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_name', i.name, 'lot_code', s.lot_code, 'location_id', l.location_id, 'base_qty', trim_scale(l.base_qty)::text) ORDER BY l.line_no, l.part_no)
                FROM mfg.transform_input_line l JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = l.item_id LEFT JOIN inv.stock_lot s ON s.tenant_id = p_tenant AND s.id = l.lot_id
               WHERE l.tenant_id = p_tenant AND l.parent_id = t.id),
             (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_name', i.name, 'lot_code', s.lot_code, 'expiry_date', api._lot_expiry(p_tenant, s.id), 'location_id', l.location_id,
                        'base_qty', trim_scale(l.base_qty)::text) ORDER BY l.line_no)
                FROM mfg.transform_output_line l JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = l.item_id LEFT JOIN inv.stock_lot s ON s.tenant_id = p_tenant AND s.id = l.lot_id
               WHERE l.tenant_id = p_tenant AND l.parent_id = t.id),
             coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_name', i.name, 'base_qty', trim_scale(l.base_qty)::text) ORDER BY l.line_no)
                FROM mfg.transform_loss_line l JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = l.item_id WHERE l.tenant_id = p_tenant AND l.parent_id = t.id), '[]'::jsonb)
        FROM mfg.transformation t WHERE t.tenant_id = p_tenant AND t.site_id = p_site ORDER BY t.created_at DESC, t.id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.transformations(text, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.transformations(text, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.transformations(text, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 6. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('TransformLot','MONETARY','transform_lot','202','SUPPORTED',false);
-- the schema a transform method is registered with, on the native route of 133
INSERT INTO pol.capability_handler_schema (action_key, handler_key, schema_version, master_ref) VALUES
    ('TransformLot','api.transform_lot','c10.transform-method/1','C/38');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('TransformLot','MANDATORY','{transform_lot}','202','B05 B5-2 C-038 TransformLot r1: synthetic-only goods that become other goods or another lot under a second person''s approval; stock, journal and lot links in one transaction');
