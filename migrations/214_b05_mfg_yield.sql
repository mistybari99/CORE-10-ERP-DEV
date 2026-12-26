-- 201 PROVISIONAL NUMBER (card B5-2 #188, second part; lane L1, C10-ENGINE), stacked on 200. The final number is set on issue #113 by the Integrator.
-- C-037 RecordYield r1: what a work order made. The finished goods take the value of the materials, and a lot can be followed to the lots it is made of.
-- Sources: BP_Command_Fields C-037; BP_Tables T-269, T-270, T-271, inv.lot_genealogy_edge (090); b05/design/contracts.json card B5-2 (exit clauses 'WIP and
--   loss', 'recall', 'duplicate protection'); Center K-149, K-150, K-152 (3), K-153, K-158, K-160 (2); H-20.3, H-21.34; the readings this card needed are in
--   the Center row named in its pull request.
--
-- REQUEST {work_order_id, output_lines [{line_key, item_id, qty, uom_id, location_id, lot_code, expiry_date}], waste_lines [{line_key, item_id, qty, uom_id}],
--   cost_evidence_ids [one stock sheet YIELD], final true, actual_at}. It ends the order: one order has one yield.
-- VALUE. What waits on WORK_IN_PROGRESS for the order (materials taken, less what came back) leaves it to the last digit:
--   * good output: Dr the business's INVENTORY / Cr WORK_IN_PROGRESS, one movement and one journal per line, by base quantity, half-up at 8 places over the
--     running total, so the lines always add up. Spoiled output has no value of its own: the good output carries it, as BP says for normal loss.
--   * nothing good at all: Dr STOCK_WASTE / Cr WORK_IN_PROGRESS in one journal.
--   * nothing taken (or everything returned): the order is closed with empty lines and nothing is posted; goods without a cost are HELD.
-- SECOND PERSON, when the recipe was not followed: some material was used in another proportion to the good output than the recipe gives, or something was
--   spoiled, or nothing good came out while materials were used. Then another person approves exactly this yield (056 route at the workspace root); the
--   approved amount is a ceiling. Nobody who took or returned materials for the order may be that person. When the recipe was followed, none is asked.
--   TOLERANCE (K-174 (3)): each material may differ from the recipe by the percent the business allows, the option production.yield_tolerance_percent (165),
--   0 until somebody sets it; more tolerance needs a second person itself. The value of the moment of the entry counts. Spoiled goods are never within it.
-- LOTS. Where the business keeps the good by lot, a line names its lot code and, if the profile says so, its expiry date; the rules are those of C-025 (166).
--   A new lot is made on the day of the yield (manufactured_at). Every lot of materials that stayed in the order is linked to every lot that came out
--   (inv.lot_genealogy_edge, kind YIELD; 202 adds the kind TRANSFORM) with its share of the quantity; the shares of one material lot add up to what was used of it. No lot may come out of
--   itself. Goods kept in bulk have no lots, so a trace ends there; that is a choice of the item's profile, not of this command.
-- NOT HERE: a yield in parts (final false), another good beside the ordered one (co-products), labour and overhead in the cost, taking a yield back (203), the read
--   of a trace (TraceLotGenealogy). Each is refused by name or has no field.
-- Synthetic only. Lock order: request key, the options (shared), the order, the lot codes, account roles (shared), the sheet number, the profiles, the pools.
-- READ: api.work_orders, for the Owner and for whoever may release, consume, return or yield at that site. It shows no money.
-- K-3: replaces api._work_order_state (200) by one more state, checked by hash. Renumbering: the file name and the '201' in the registry rows.
-- Tests: tests/b05-transform-postgres.mjs.

DO $check$ BEGIN
    IF to_regclass('mfg.input_return') IS NULL OR to_regprocedure('api._approved_ceiling(uuid,uuid,text,uuid,text,text)') IS NULL OR to_regprocedure('api._business_day(uuid,uuid,timestamptz)') IS NULL
       OR to_regprocedure('pol.stock_valuation_method(uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '214 requires 137, 159, 166 and 200' USING ERRCODE='55000'; END IF;
    IF to_regclass('mfg.yield') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key = 'RecordYield') OR EXISTS (SELECT FROM inv.lot_genealogy_edge) THEN
        RAISE EXCEPTION '214 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._work_order_state(uuid,uuid)'::regprocedure) IS DISTINCT FROM 'd4c7a416b1011bd442c8cc388a124e40021c9de93aff0f566338847652f51c21' THEN
        RAISE EXCEPTION '214 base differs from the reviewed 200 body' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE mfg.yield (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    work_order_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    output_qty numeric(38,12) NOT NULL CHECK (output_qty >= 0),            -- good output, in the good's base unit
    waste_qty numeric(38,12) NOT NULL CHECK (waste_qty >= 0),              -- spoiled output, in the same unit
    evidence_ref uuid NOT NULL,
    sheet_no text NOT NULL CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    value numeric(38,8) NOT NULL CHECK (value >= 0),                       -- what left WORK_IN_PROGRESS
    loss_journal_id uuid,                                                  -- the one journal when nothing good came out
    approval_request_id uuid,                                              -- the second person's, when the recipe was not followed
    UNIQUE (tenant_id, id),
    CONSTRAINT yield_one_per_order UNIQUE (tenant_id, work_order_id),
    CONSTRAINT yield_one_sheet UNIQUE (tenant_id, evidence_ref),
    CONSTRAINT yield_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT yield_loss_is_all CHECK ((loss_journal_id IS NOT NULL) = (output_qty = 0 AND value > 0)),
    CONSTRAINT yield_loss_is_approved CHECK (approval_request_id IS NOT NULL OR (waste_qty = 0 AND loss_journal_id IS NULL)),
    FOREIGN KEY (tenant_id, work_order_id) REFERENCES mfg.work_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, loss_journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX yield_loss_journal ON mfg.yield (tenant_id, loss_journal_id);
CREATE INDEX yield_approval ON mfg.yield (tenant_id, approval_request_id);
CREATE INDEX yield_sheet_no ON mfg.yield (tenant_id, sheet_no);

CREATE TABLE mfg.yield_output_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    lot_id uuid,
    serial_ids jsonb CONSTRAINT yield_output_line_serial_held CHECK (serial_ids IS NULL),
    source_line_id uuid CONSTRAINT yield_output_line_source_held CHECK (source_line_id IS NULL),
    location_id uuid NOT NULL,
    source_line_id_kind text CONSTRAINT yield_output_line_source_kind_held CHECK (source_line_id_kind IS NULL),
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    value numeric(38,8) NOT NULL CHECK (value > 0),
    movement_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT yield_output_line_one_number UNIQUE (tenant_id, parent_id, line_no),
    CONSTRAINT yield_output_line_one_key UNIQUE (tenant_id, parent_id, line_key),
    CONSTRAINT yield_output_line_one_movement UNIQUE (tenant_id, movement_id),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES mfg.yield(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT yield_output_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, movement_id) REFERENCES inv.movement(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX yield_output_line_lot ON mfg.yield_output_line (tenant_id, item_id, lot_id);
CREATE INDEX yield_output_line_uom ON mfg.yield_output_line (tenant_id, uom_id);
CREATE INDEX yield_output_line_location ON mfg.yield_output_line (tenant_id, location_id);

CREATE TABLE mfg.yield_waste_line (                                        -- spoiled output never reaches a shelf: no place, no lot, no movement
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    lot_id uuid CONSTRAINT yield_waste_line_lot_held CHECK (lot_id IS NULL),
    serial_ids jsonb CONSTRAINT yield_waste_line_serial_held CHECK (serial_ids IS NULL),
    source_line_id uuid CONSTRAINT yield_waste_line_source_held CHECK (source_line_id IS NULL),
    location_id uuid CONSTRAINT yield_waste_line_location_held CHECK (location_id IS NULL),
    source_line_id_kind text CONSTRAINT yield_waste_line_source_kind_held CHECK (source_line_id_kind IS NULL),
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    UNIQUE (tenant_id, id),
    CONSTRAINT yield_waste_line_one_number UNIQUE (tenant_id, parent_id, line_no),
    CONSTRAINT yield_waste_line_one_key UNIQUE (tenant_id, parent_id, line_key),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES mfg.yield(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT yield_waste_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX yield_waste_line_lot ON mfg.yield_waste_line (tenant_id, item_id, lot_id);
CREATE INDEX yield_waste_line_location ON mfg.yield_waste_line (tenant_id, location_id);
CREATE INDEX yield_waste_line_uom ON mfg.yield_waste_line (tenant_id, uom_id);

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mfg.yield','mfg.yield_output_line','mfg.yield_waste_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b05_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer()', t);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- the links between lots: admitted for the yield of a work order only
ALTER TABLE inv.lot_genealogy_edge DROP CONSTRAINT lot_genealogy_edge_unadmitted;
ALTER TABLE inv.lot_genealogy_edge ADD CONSTRAINT lot_genealogy_edge_yield CHECK (edge_kind = 'YIELD');                       -- TRANSFORM, PACK, SPLIT and MERGE stay HELD
ALTER TABLE inv.lot_genealogy_edge ADD CONSTRAINT lot_genealogy_edge_not_itself CHECK (input_lot_id <> output_lot_id);
ALTER TABLE inv.lot_genealogy_edge ADD CONSTRAINT lot_genealogy_edge_quantities CHECK (input_quantity >= 0 AND output_quantity > 0);
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.lot_genealogy_edge FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert('S6');
DROP POLICY c10_definer_select ON inv.lot_genealogy_edge;
GRANT INSERT ON inv.lot_genealogy_edge TO c10_definer;
CREATE POLICY c10_definer_select ON inv.lot_genealogy_edge FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON inv.lot_genealogy_edge FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 2. an order with its yield is COMPLETED
CREATE OR REPLACE FUNCTION api._work_order_state(p_tenant uuid, p_order uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN EXISTS (SELECT FROM mfg.yield x WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order) THEN 'COMPLETED'
                WHEN EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order) THEN 'IN_PROGRESS' ELSE 'RELEASED' END
$$;

-- ---------------------------------------------------------------- 3. the engine's part for lots that are made: the lots themselves, and what they are made of
-- a lot of an item by its code, made when it is new; the caller holds the lock of the code and has compared the expiry date
CREATE FUNCTION api._made_lot(p_tenant uuid, p_item uuid, p_code text, p_expiry date, p_made_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE lid uuid; at timestamptz := clock_timestamp();
BEGIN
    INSERT INTO inv.stock_lot (id,tenant_id,version,created_at,updated_at,item_id,variant_id,lot_code,expiry_date,manufactured_at,state)
      VALUES (gen_random_uuid(),p_tenant,1,at,at,p_item,NULL,p_code,p_expiry,p_made_at,'ACTIVE') ON CONFLICT (tenant_id, item_id, lot_code) DO NOTHING;
    SELECT x.id INTO STRICT lid FROM inv.stock_lot x WHERE x.tenant_id = p_tenant AND x.item_id = p_item AND x.lot_code = p_code;
    RETURN lid;
END $$;

-- the lot of a line of goods that are made: the rules of C-025 (166). One lot code of an item has one expiry date, as known already and within the entry
CREATE FUNCTION api._made_lot_rule(p_tenant uuid, p_line jsonb, p_no integer, p_mode text, p_dated boolean, p_day date, p_lines jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_mode IS DISTINCT FROM 'LOT' THEN
        IF p_line ? 'lot_code' THEN RAISE EXCEPTION 'made_lot_not_tracked' USING ERRCODE='23514', DETAIL=p_no::text; END IF;
        RETURN;
    END IF;
    IF NOT p_line ? 'lot_code' THEN RAISE EXCEPTION 'made_lot_required' USING ERRCODE='23514', DETAIL=p_no::text; END IF;
    IF p_dated AND NOT p_line ? 'expiry_date' THEN RAISE EXCEPTION 'made_expiry_required' USING ERRCODE='23514', DETAIL=p_no::text; END IF;
    IF EXISTS (SELECT FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.item_id = (p_line->>'item_id')::uuid AND z.lot_code = p_line->>'lot_code'
                  AND api._lot_expiry(p_tenant, z.id) IS DISTINCT FROM (p_line->>'expiry_date')::date)   -- the date in force (C-319)
       OR EXISTS (SELECT FROM jsonb_array_elements(p_lines) x WHERE x->>'item_id' = p_line->>'item_id' AND x->>'lot_code' = p_line->>'lot_code'
                     AND x->>'expiry_date' IS DISTINCT FROM p_line->>'expiry_date') THEN
        RAISE EXCEPTION 'made_lot_other_expiry' USING ERRCODE='23514', DETAIL=p_no::text; END IF;
    IF (p_line->>'expiry_date')::date < p_day THEN RAISE EXCEPTION 'made_lot_expired' USING ERRCODE='23514', DETAIL=p_no::text; END IF;
END $$;

-- does any of these lots, or anything they are made of, name one of the outputs?
CREATE FUNCTION api._lots_made_of(p_tenant uuid, p_inputs uuid[], p_outputs uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH RECURSIVE up(id) AS (SELECT unnest(p_inputs) UNION SELECT e.input_lot_id FROM up JOIN inv.lot_genealogy_edge e ON e.tenant_id = p_tenant AND e.output_lot_id = up.id)
    SELECT EXISTS (SELECT FROM up WHERE up.id = ANY (p_outputs))
$$;

-- every input lot to every output line, in proportion to the output; the shares of one input lot add up to what was used of it, at 12 places
CREATE FUNCTION api._link_lots(p_tenant uuid, p_occurrence uuid, p_inputs jsonb, p_outputs jsonb, p_act timestamptz, p_evidence uuid, p_kind text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
    IF jsonb_array_length(p_inputs) = 0 OR jsonb_array_length(p_outputs) = 0 THEN RETURN 0; END IF;
    INSERT INTO inv.lot_genealogy_edge (id,tenant_id,occurrence_id,input_lot_id,output_lot_id,edge_kind,source_line_key,input_quantity,input_uom_id,
                                        output_quantity,output_uom_id,effective_at,evidence_id)
      SELECT gen_random_uuid(),p_tenant,p_occurrence,i.lot_id,o.lot_id,p_kind,o.line_key,
             (div(2 * i.qty * o.upto * 1000000000000 + o.whole, 2 * o.whole) - div(2 * i.qty * (o.upto - o.qty) * 1000000000000 + o.whole, 2 * o.whole)) * 0.000000000001,
             i.uom_id,o.qty,o.uom_id,p_act,p_evidence
        FROM (SELECT x.lot_id, x.uom_id, x.qty FROM jsonb_to_recordset(p_inputs) AS x(lot_id uuid, uom_id uuid, qty numeric)) i
        CROSS JOIN (SELECT x.line_key, x.lot_id, x.uom_id, x.qty, sum(x.qty) OVER (ORDER BY x.line_no) AS upto, sum(x.qty) OVER () AS whole
                      FROM jsonb_to_recordset(p_outputs) AS x(line_no integer, line_key text, lot_id uuid, uom_id uuid, qty numeric)) o;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- ---------------------------------------------------------------- 4. the request in one canonical form (no table read)
CREATE FUNCTION api._record_yield_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; c jsonb; lot jsonb; outs jsonb := '[]'::jsonb; bad jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('work_order_id','output_lines','waste_lines','cost_evidence_ids','final','actual_at'))
          AND ops._s4_uuid(q->'work_order_id') AND jsonb_typeof(q->'final') = 'boolean'
          AND jsonb_typeof(q->'output_lines') = 'array' AND jsonb_array_length(q->'output_lines') <= 1000
          AND (coalesce(jsonb_typeof(q->'waste_lines'), 'null') = 'null' OR (jsonb_typeof(q->'waste_lines') = 'array' AND jsonb_array_length(q->'waste_lines') <= 1000))
          AND jsonb_typeof(q->'cost_evidence_ids') = 'array' AND jsonb_array_length(q->'cost_evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'cost_evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false));
    IF coalesce(ok, false) AND coalesce(jsonb_typeof(q->'actual_at'), 'null') <> 'null' THEN t := api._production_moment(q->'actual_at'); ok := t IS NOT NULL; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_yield_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'output_lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        c := api._production_line(l); lot := jsonb_strip_nulls(jsonb_build_object('lot_code', l->'lot_code', 'expiry_date', l->'expiry_date'));
        ok := c IS NOT NULL
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id','lot_code','expiry_date'))
              AND ops._s4_uuid(l->'location_id')
              -- the lot as printed on the goods, and its expiry date; a date alone names nothing (166)
              AND (NOT lot ? 'lot_code' OR (jsonb_typeof(lot->'lot_code') = 'string' AND (lot->>'lot_code') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'))
              AND (NOT lot ? 'expiry_date' OR (lot ? 'lot_code' AND jsonb_typeof(lot->'expiry_date') = 'string' AND (lot->>'expiry_date') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'));
        IF ok AND lot ? 'expiry_date' THEN BEGIN PERFORM (lot->>'expiry_date')::date; EXCEPTION WHEN others THEN ok := false; END; END IF;
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_yield_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['serial_ids','source_line_id','lot_id'] LOOP
            IF coalesce(jsonb_typeof(l->k), 'null') <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        outs := outs || jsonb_build_array(c || jsonb_build_object('location_id', l->>'location_id') || lot);
    END LOOP;
    IF jsonb_typeof(q->'waste_lines') = 'array' THEN
        FOR l IN SELECT x FROM jsonb_array_elements(q->'waste_lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
            c := api._production_line(l);
            IF c IS NULL OR EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id')) THEN
                RAISE EXCEPTION 'record_yield_request_invalid' USING ERRCODE='23514'; END IF;
            FOREACH k IN ARRAY ARRAY['serial_ids','source_line_id','lot_id','location_id'] LOOP
                IF coalesce(jsonb_typeof(l->k), 'null') <> 'null' AND (k || ' of spoiled goods') <> ALL (held) THEN held := held || (k || ' of spoiled goods'); END IF;
            END LOOP;
            bad := bad || jsonb_build_array(c);
        END LOOP;
    END IF;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(outs || bad) x) <> jsonb_array_length(outs) + jsonb_array_length(bad) THEN
        RAISE EXCEPTION 'record_yield_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'cost_evidence_ids') > 1 THEN held := held || 'a second evidence id'::text; END IF;
    IF NOT (q->>'final')::boolean THEN held := held || 'a yield in parts (final false)'::text; END IF;
    RETURN jsonb_build_object('work_order_id', q->>'work_order_id', 'output_lines', outs, 'waste_lines', bad, 'evidence_id', q->'cost_evidence_ids'->>0, 'actual_at', api._instant(t), 'held', to_jsonb(held));
END $$;

-- ---------------------------------------------------------------- 5. what a yield will do, worked out in one place (writes nothing). A client never computes this
CREATE FUNCTION api._record_yield_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; wo mfg.work_order; act timestamptz; no text; cur text; wip numeric; used jsonb; lots jsonb; good numeric := 0; bad numeric := 0; tol numeric;
        base_out numeric; l jsonb; b jsonb; n int := 0; outs jsonb := '[]'::jsonb; wast jsonb := '[]'::jsonb; prof mdm.business_item_profile; mode text; dated boolean; dayt date;
        mrefs uuid[]; inv_a uuid; waste_a uuid; upto numeric := 0; val numeric; sum_val numeric := 0; off boolean; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: YIELD_MEMBER_HELD: RecordYield r1 does not carry %; re-entry the serial card, a yield in parts, or a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'work_order_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'work_order_unknown' USING ERRCODE='23503'; END IF;
    PERFORM api._require_open_order(wo.state);
    act := coalesce(timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond', p_at);
    IF act > p_at THEN RAISE EXCEPTION 'yield_date_in_future' USING ERRCODE='23514'; END IF;
    IF act < api._work_order_open_from(p_tenant, wo.id) OR EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = wo.id AND x.actual_at > act)
       OR EXISTS (SELECT FROM mfg.input_return x WHERE x.tenant_id = p_tenant AND x.work_order_id = wo.id AND x.actual_at > act) THEN
        RAISE EXCEPTION 'yield_before_its_materials' USING ERRCODE='23514'; END IF;
    no := api._production_sheet(p_tenant, (q->>'evidence_id')::uuid, 'YIELD', wo, act, p_at);
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = wo.entity_id;
    -- what stayed in the pot: its value, how much of each material, and of which lots
    SELECT coalesce(sum(i.value - i.returned_value), 0) INTO wip FROM api._work_order_inputs(p_tenant, wo.id) i;
    SELECT coalesce(jsonb_agg(jsonb_build_object('lot_id', z.lot_id, 'uom_id', it.base_uom_id, 'qty', trim_scale(z.qty)::text) ORDER BY z.lot_id), '[]'::jsonb) INTO lots
      FROM (SELECT i.item_id, i.lot_id, sum(i.base_qty - i.returned_qty) AS qty FROM api._work_order_inputs(p_tenant, wo.id) i WHERE i.lot_id IS NOT NULL GROUP BY 1, 2) z
      JOIN mdm.item it ON it.tenant_id = p_tenant AND it.id = z.item_id WHERE z.qty > 0;
    -- the goods: only the good of the order, in its base unit
    FOR l IN SELECT x FROM jsonb_array_elements((q->'output_lines') || (q->'waste_lines')) WITH ORDINALITY t(x, o) ORDER BY o LOOP
        n := n + 1;
        IF (l->>'item_id')::uuid <> wo.output_item_id THEN
            RAISE EXCEPTION 'HELD: YIELD_OTHER_GOODS_HELD: a line names goods this order does not make; re-entry the rule that shares the cost between goods made together' USING ERRCODE='55000', DETAIL=n::text; END IF;
        b := api._stock_base_quantity(p_tenant, wo.output_item_id, (l->>'uom_id')::uuid, (l->>'qty')::numeric, act, p_at);
        IF n > jsonb_array_length(q->'output_lines') THEN
            bad := bad + (b->>'base_qty')::numeric;
            wast := wast || jsonb_build_array(l || b || jsonb_build_object('line_no', n - jsonb_array_length(q->'output_lines')));
            CONTINUE;
        END IF;
        PERFORM api._production_location(p_tenant, wo, (l->>'location_id')::uuid, act);
        IF n = 1 THEN
            prof := api._item_profile_at(p_tenant, wo.business_id, wo.output_item_id, act);
            IF NOT prof.can_manufacture OR NOT prof.can_stock THEN RAISE EXCEPTION 'work_order_output_not_made_here' USING ERRCODE='23514'; END IF;
            PERFORM api._item_profile_at(p_tenant, wo.business_id, wo.output_item_id, p_at);   -- set aside since that day: refused by name
            SELECT z.tracking_mode, z.expiry_required INTO mode, dated FROM api._stock_tracking(p_tenant, wo.business_id, wo.output_item_id) z;
            dayt := api._business_day(p_tenant, wo.business_id, act);
        END IF;
        PERFORM api._made_lot_rule(p_tenant, l, n, mode, dated, dayt, q->'output_lines');
        good := good + (b->>'base_qty')::numeric;
        outs := outs || jsonb_build_array(l || b || jsonb_build_object('line_no', n));
    END LOOP;
    IF jsonb_array_length(outs) * jsonb_array_length(lots) > 10000 THEN
        RAISE EXCEPTION 'HELD: YIELD_TRACE_TOO_LARGE_HELD: more than 10000 links between lots in one yield; re-entry smaller work orders' USING ERRCODE='55000'; END IF;
    IF mode = 'LOT' AND api._lots_made_of(p_tenant, ARRAY(SELECT (x->>'lot_id')::uuid FROM jsonb_array_elements(lots) x),
                                                      ARRAY(SELECT z.id FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.item_id = wo.output_item_id AND z.lot_code IN (SELECT x->>'lot_code' FROM jsonb_array_elements(outs) x))) THEN
        RAISE EXCEPTION 'made_lot_of_itself' USING ERRCODE='23514'; END IF;
    -- was the recipe followed? Each material against the good output, without a division: used x (output of the recipe) = (recipe) x (good output), but for
    -- the tolerance the business allows (0 until it says otherwise)
    SELECT o.value::numeric INTO STRICT tol FROM pol.option_in_force(p_tenant, wo.entity_id, wo.business_id, 'production.yield_tolerance_percent', p_at) o;
    SELECT x.base_output_qty INTO base_out FROM mfg.bom x WHERE x.tenant_id = p_tenant AND x.id = wo.bom_version_ref;
    SELECT jsonb_agg(jsonb_build_object('item_id', r.item_id, 'used', trim_scale(coalesce(u.qty, 0))::text, 'recipe', trim_scale(r.qty)::text) ORDER BY r.item_id),
           coalesce(bool_or(abs(coalesce(u.qty, 0) * base_out - r.qty * good) * 100 > tol * r.qty * good), false) INTO used, off
      FROM (SELECT x.item_id, sum(x.base_qty) AS qty FROM mfg.bom_line x WHERE x.tenant_id = p_tenant AND x.bom_id = wo.bom_version_ref GROUP BY 1) r
      LEFT JOIN (SELECT i.item_id, sum(i.base_qty - i.returned_qty) AS qty FROM api._work_order_inputs(p_tenant, wo.id) i GROUP BY 1) u ON u.item_id = r.item_id;
    off := off OR bad > 0;
    -- the value, shared by base quantity over the running total
    IF wip = 0 AND good + bad > 0 THEN
        RAISE EXCEPTION 'HELD: YIELD_WITHOUT_COST_HELD: no material stands on this order, so its goods have no cost; re-entry ConsumeInputs for the order' USING ERRCODE='55000'; END IF;
    IF good > 0 THEN
        mrefs := pol.stock_valuation_method(p_tenant, act);
        IF mrefs IS NULL THEN
            RAISE EXCEPTION 'HELD: YIELD_METHOD_HELD: no stock valuation method (family method_version_ref) is in force on the day of the yield; re-entry a registered moving-average method definition for the tenant' USING ERRCODE='55000'; END IF;
        IF cardinality(mrefs) <> 1 THEN
            RAISE EXCEPTION 'HELD: YIELD_METHOD_AMBIGUOUS: more than one stock valuation method is in force on the day of the yield and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
        inv_a := api._account_role_at(p_tenant, wo.entity_id, wo.business_id, 'INVENTORY', act);
        SELECT jsonb_agg(z.x || jsonb_build_object('value', trim_scale(z.v)::text) ORDER BY z.o), min(z.v) INTO outs, val
          FROM (SELECT y.x, y.o, api._value_share(wip, y.upto, good) - CASE WHEN y.upto = y.q THEN 0 ELSE api._value_share(wip, y.upto - y.q, good) END AS v
                  FROM (SELECT t.x, t.o, (t.x->>'base_qty')::numeric AS q, sum((t.x->>'base_qty')::numeric) OVER (ORDER BY t.o) AS upto FROM jsonb_array_elements(outs) WITH ORDINALITY t(x, o)) y) z;
        IF val <= 0 THEN
            RAISE EXCEPTION 'HELD: YIELD_ZERO_VALUE_HELD: a line of the goods is worth less than the books can hold; re-entry the approved rounding rule and its account (K-141)' USING ERRCODE='55000'; END IF;
    ELSIF wip > 0 THEN
        waste_a := api._account_role_at(p_tenant, wo.entity_id, wo.business_id, 'STOCK_WASTE', act);
    END IF;
    -- what a second person approves: this order with exactly these materials, these goods, this paper and this day
    content := jsonb_build_object('action', 'RecordYield', 'contract', 'c37.record-yield.synthetic.r1', 'tenant_id', p_tenant, 'work_order_id', wo.id, 'site_id', wo.site_id, 'bom_id', wo.bom_version_ref,
        'evidence_id', q->>'evidence_id', 'actual_at', q->'actual_at', 'currency', cur, 'value', trim_scale(wip)::text, 'output_lines', outs, 'waste_lines', wast, 'materials', used,
        'recipe_output', trim_scale(base_out)::text, 'output_qty', trim_scale(good)::text, 'waste_qty', trim_scale(bad)::text, 'recipe_followed', NOT off);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('tolerance_percent', trim_scale(tol)::text, 'sheet_no', no, 'act', api._instant(act), 'input_lots', lots, 'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'waste_account_id', waste_a,
        'effect_digest', api._payload_hash(content));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_made_lot','_made_lot_rule','_lots_made_of','_link_lots','_record_yield_request','_record_yield_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 6. C-037 RecordYield r1
CREATE FUNCTION api.record_yield(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        wo mfg.work_order; act timestamptz; plan jsonb; root uuid; ap record; e record; pv uuid; reqid uuid; ceil text; enf uuid; pk record; ln jsonb; lid uuid; out jsonb; loss uuid; made jsonb := '[]'::jsonb; n int := 0; edges int;
        mids uuid[] := '{}'; jids uuid[] := '{}'; good numeric; st text; msg text; det text; hin text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_yield_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._record_yield_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordYield acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordYield', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site of the order; an unknown order is refused as authority (no existence oracle)
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'work_order_id')::uuid;
    sc := api._site_scope(p_tenant, wo.site_id);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordYield');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordYield');
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.yield.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordYield', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'yield_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.yield'
               AND a.subject_id = (prior.result_projection->>'yield_id')::uuid AND a.action_key = 'RecordYield'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM api._option_number(p_tenant, wo.entity_id, wo.business_id, 'production.yield_tolerance_percent', clock_timestamp());   -- holds the tolerance (165) until the end
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order:' || p_tenant::text || ':' || wo.id::text, 0));
    -- two makers or receivers of one lot code, one after the other; and when a lot already exists, the links of the tenant, so that two yields cannot close a circle together
    FOR pk IN SELECT DISTINCT x->>'lot_code' AS code FROM jsonb_array_elements(q->'output_lines') x WHERE x ? 'lot_code' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_lot:' || p_tenant::text || ':' || pk.code, 0));
    END LOOP;
    IF EXISTS (SELECT FROM jsonb_array_elements(q->'output_lines') x JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.item_id = wo.output_item_id AND z.lot_code = x->>'lot_code') THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.lot_genealogy:' || p_tenant::text, 0)); END IF;
    at := clock_timestamp();
    plan := api._record_yield_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (plan->>'act')::bigint * interval '1 microsecond'; good := (plan->>'output_qty')::numeric;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || wo.site_id::text || ':YIELD:' || (plan->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM mfg.yield x WHERE x.tenant_id = p_tenant AND x.evidence_ref = (q->>'evidence_id')::uuid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM mfg.yield x JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = x.work_order_id AND o.site_id = wo.site_id WHERE x.tenant_id = p_tenant AND x.sheet_no = plan->>'sheet_no') THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    IF (plan->>'recipe_followed')::boolean THEN
        IF (plan->>'value')::numeric > 0 THEN pv := api._production_policy(p_tenant, 'RecordYield', at); END IF;
    ELSE
        -- another person's approval of exactly this yield, and not of somebody who handled its materials
        root := mdm._tenant_root(p_tenant);
        SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'RecordYield', w.actor_id, plan->>'currency', plan->>'effect_digest');
        IF ap.request_id IS NULL THEN
            RAISE EXCEPTION 'HELD: YIELD_APPROVAL_HELD: the recipe was not followed or goods were spoiled; re-entry an approval of exactly this yield by another person (056 route); its amount is the highest value it covers'
                USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = ap.request_id AND d.decision = 'APPROVE'
                     AND d.reviewer_id IN (SELECT oc.actor_id FROM ops.occurrence oc WHERE oc.tenant_id = p_tenant
                                              AND oc.id IN (SELECT x.occurrence_id FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = wo.id
                                                            UNION ALL SELECT x.occurrence_id FROM mfg.input_return x WHERE x.tenant_id = p_tenant AND x.work_order_id = wo.id))) THEN
            RAISE EXCEPTION 'yield_approved_by_a_handler' USING ERRCODE='23514'; END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordYield', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
        PERFORM api._aud_context(p_tenant);
        IF (plan->>'value')::numeric > ap.ceiling::numeric THEN
            RAISE EXCEPTION 'HELD: YIELD_ABOVE_APPROVAL_HELD: the materials are worth %, more than the approved %; re-entry a new approval', plan->>'value', ap.ceiling USING ERRCODE='55000'; END IF;
        pv := e.policy_version_id; reqid := ap.request_id; ceil := ap.ceiling; enf := e.enforcement_id;
    END IF;
    IF good > 0 THEN PERFORM api._lock_stock_pools(p_tenant, wo.entity_id, wo.business_id, wo.site_id, ARRAY[wo.output_item_id]); END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mfg.yield',rid::text,h,w.actor_id,act,at,'RECORDED');
    IF good = 0 AND (plan->>'value')::numeric > 0 THEN
        loss := api._post_native_journal(p_tenant, wo.entity_id, occ, 'FIN_JOURNAL', 'mfg.yield.loss', pv, act, jsonb_build_array(
                  jsonb_build_object('account_id', plan->>'waste_account_id', 'business_id', wo.business_id, 'site_id', wo.site_id, 'side', 'DEBIT', 'transaction_amount', plan->>'value', 'currency', plan->>'currency', 'fx_rate', '1'),
                  jsonb_build_object('account_id', wo.wip_account_id, 'business_id', wo.business_id, 'site_id', wo.site_id, 'side', 'CREDIT', 'transaction_amount', plan->>'value', 'currency', plan->>'currency', 'fx_rate', '1')), NULL);
        PERFORM api._aud_context(p_tenant);
        jids := jids || loss;
    END IF;
    INSERT INTO mfg.yield (id,tenant_id,version,created_at,updated_at,work_order_id,occurrence_id,output_qty,waste_qty,evidence_ref,sheet_no,actual_at,value,loss_journal_id,approval_request_id)
      VALUES (rid,p_tenant,1,at,at,wo.id,occ,good,(plan->>'waste_qty')::numeric,(q->>'evidence_id')::uuid,plan->>'sheet_no',act,(plan->>'value')::numeric,loss,reqid);
    INSERT INTO mfg.yield_waste_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,serial_ids,source_line_id,location_id,source_line_id_kind,base_qty)
      SELECT gen_random_uuid(),p_tenant,rid,(x->>'line_no')::bigint,x->>'line_key',(x->>'item_id')::uuid,(x->>'qty')::numeric,(x->>'uom_id')::uuid,NULL,NULL,NULL,NULL,NULL,(x->>'base_qty')::numeric
        FROM jsonb_array_elements(plan->'waste_lines') x;
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(plan->'output_lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1; lid := NULL;
            IF ln ? 'lot_code' THEN
                lid := api._made_lot(p_tenant, wo.output_item_id, ln->>'lot_code', (ln->>'expiry_date')::date, act);
                made := made || jsonb_build_array(jsonb_build_object('line_no', n, 'line_key', ln->>'line_key', 'lot_id', lid, 'uom_id', ln->>'base_uom_id', 'qty', ln->>'base_qty'));
            END IF;
            out := api._post_stock_movement(p_tenant, occ, 'mfg.yield_output_line:' || n, pv, act,
                     jsonb_build_object('direction', 'RECEIPT', 'entity_id', wo.entity_id, 'business_id', wo.business_id, 'location_id', ln->>'location_id', 'item_id', wo.output_item_id, 'qty', ln->>'base_qty',
                        'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id', 'offset_account_id', wo.wip_account_id, 'method_version_ref', plan->>'method_version_ref',
                        'value', ln->>'value') || CASE WHEN lid IS NOT NULL THEN jsonb_build_object('lot_id', lid) ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
            INSERT INTO mfg.yield_output_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,serial_ids,source_line_id,location_id,source_line_id_kind,base_qty,value,movement_id)
              VALUES (gen_random_uuid(),p_tenant,rid,n,ln->>'line_key',wo.output_item_id,(ln->>'qty')::numeric,(ln->>'uom_id')::uuid,lid,NULL,NULL,(ln->>'location_id')::uuid,NULL,
                      (ln->>'base_qty')::numeric,(ln->>'value')::numeric,(out->>'movement_id')::uuid);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    edges := api._link_lots(p_tenant, occ, plan->'input_lots', made, act, (q->>'evidence_id')::uuid, 'YIELD');
    UPDATE mfg.work_order o SET state = 'COMPLETED', version = o.version + 1, updated_at = greatest(at, o.updated_at) WHERE o.tenant_id = p_tenant AND o.id = wo.id;
    res := jsonb_build_object('yield_id', rid, 'state', 'COMPLETED', 'work_order_id', wo.id, 'site_id', wo.site_id, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'value', plan->>'value',
             'currency', plan->>'currency', 'output_qty', plan->>'output_qty', 'waste_qty', plan->>'waste_qty', 'recipe_followed', plan->'recipe_followed', 'tolerance_percent', plan->'tolerance_percent', 'lot_links', edges, 'effect_digest', plan->>'effect_digest',
             'policy_version_id', pv, 'approval_request_id', reqid, 'approved_ceiling', ceil, 'enforcement_id', enf);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordYield',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c37.record-yield.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordYield', 'mfg.yield', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.record_yield(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.record_yield(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.record_yield(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 7. read: the work orders of one site, newest first, without money
CREATE FUNCTION api.work_orders(p_subject text, p_tenant uuid, p_site uuid)
RETURNS TABLE (work_order_id uuid, work_order_no bigint, state text, bom_id uuid, output_item_id uuid, output_item_name text, planned_qty text, base_uom_id uuid, planned_start timestamptz,
               created_at timestamptz, materials jsonb, taken jsonb, output_qty text, waste_qty text, made_at timestamptz, output_lots jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid; a text; ok boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    sc := api._site_scope(p_tenant, p_site);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- the Owner reads every site (114); otherwise one of the four actions at this site
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, sc), false);
    FOREACH a IN ARRAY ARRAY['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield'] LOOP
        EXIT WHEN ok;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, a); ok := true; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT o.id, o.work_order_no, o.state, o.bom_version_ref, o.output_item_id, i.name, trim_scale(o.planned_qty)::text, i.base_uom_id, o.planned_start, o.created_at,
             -- what the recipe asks for the planned quantity (null when it does not come out even at 12 places) and what is in the pot
             (SELECT jsonb_agg(jsonb_build_object('item_id', r.item_id, 'item_name', m.name, 'base_uom_id', m.base_uom_id,
                        'planned_qty', CASE WHEN mod(r.qty * o.planned_qty * 1000000000000, b.base_output_qty) = 0 THEN trim_scale(div(r.qty * o.planned_qty * 1000000000000, b.base_output_qty) * 0.000000000001)::text END,
                        'used_qty', trim_scale(coalesce(u.qty, 0))::text) ORDER BY m.name, r.item_id)
                FROM (SELECT x.item_id, sum(x.base_qty) AS qty FROM mfg.bom_line x WHERE x.tenant_id = p_tenant AND x.bom_id = o.bom_version_ref GROUP BY 1) r
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = r.item_id
                LEFT JOIN (SELECT z.item_id, sum(z.base_qty - z.returned_qty) AS qty FROM api._work_order_inputs(p_tenant, o.id) z GROUP BY 1) u ON u.item_id = r.item_id),
             -- the parts a return names: the consumption (issue_ref) and its line (source_line_id)
             coalesce((SELECT jsonb_agg(jsonb_build_object('issue_ref', z.record_id, 'source_line_id', z.line_id, 'item_id', z.item_id, 'lot_id', z.lot_id, 'location_id', z.location_id,
                        'base_qty', trim_scale(z.base_qty)::text, 'returned_qty', trim_scale(z.returned_qty)::text) ORDER BY z.recorded_at, z.record_id, z.line_no, z.part_no)
                FROM api._work_order_inputs(p_tenant, o.id) z), '[]'::jsonb),
             trim_scale(y.output_qty)::text, trim_scale(y.waste_qty)::text, y.actual_at,
             (SELECT jsonb_agg(DISTINCT jsonb_build_object('lot_id', s.id, 'lot_code', s.lot_code, 'expiry_date', api._lot_expiry(p_tenant, s.id))) FROM mfg.yield_output_line l
                JOIN inv.stock_lot s ON s.tenant_id = p_tenant AND s.id = l.lot_id WHERE l.tenant_id = p_tenant AND l.parent_id = y.id)
        FROM mfg.work_order o JOIN mfg.bom b ON b.tenant_id = p_tenant AND b.id = o.bom_version_ref JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = o.output_item_id
        LEFT JOIN LATERAL (SELECT z.* FROM mfg.yield z WHERE z.tenant_id = p_tenant AND z.work_order_id = o.id AND o.state = 'COMPLETED' ORDER BY z.created_at DESC LIMIT 1) y ON true
       WHERE o.tenant_id = p_tenant AND o.site_id = p_site ORDER BY o.work_order_no DESC;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.work_orders(text, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.work_orders(text, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.work_orders(text, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 8. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RecordYield','MONETARY','record_yield','201','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordYield','MANDATORY','{record_yield}','201','B05 B5-2 C-037 RecordYield r1: synthetic-only goods made by a work order take the value of its materials, stock, journal and lot links in one transaction');
INSERT INTO pol.option_definition (option_key, value_kind, default_value, none_allowed, loosens, place, handler_migration, purpose) VALUES
    ('production.yield_tolerance_percent','PERCENT','0',false,'HIGHER','BOTH','201','How far, in percent, the materials of a work order may differ from its recipe before another person has to approve the yield');
