-- 136 (PROVISIONAL file number; the final number is set on issue #113 at the train; card E4 #172, second part, lane L1, C10-ENGINE): C-025
-- RecordReceiptEvidence r1, the goods receipt. K-144 (6) (8) (9) and K-149 (3)-(6), ruled 2026-12-24 under H-21.28.
-- Sources: those rulings; BP_Commands / BP_Command_Fields C-025; 091 (tables and the stub); 113/122 journal engine, 116/118 stock engine; 123 (reversal);
-- 124 (account roles); 134 (the order); 135 (the delivery note); H-20.3, H-21.2 (a), H-21.5; #406/#415 (what the bill reads from here).
--
-- What it is: goods of one approved order arrive at one site. In ONE transaction: the receipt with its lines, and for every ACCEPTED line one
-- stock movement with its cost layer and its journal, Dr INVENTORY / Cr GOODS_RECEIVED_NOT_INVOICED, on the site's business and the site.
-- DAMAGED, REJECTED and HOLD lines are recorded and move nothing (K-149 (4)). When any part is refused nothing of the others survives.
--
-- What 136 opens, and only that:
--   * pur.receipt_evidence and pur.receipt_line lose their CHECK (false). Only producer: api.record_receipt_evidence as c10_definer under the live
--     synthetic marker; both stay append-only. receipt_line gets base_qty, the exact quantity in the item's base unit (K-144 (6)); one note
--     serves one receipt (unique index).
--   * the STATE of an order (091 refused every UPDATE): c10_definer may update state, version and updated_at, and a row guard accepts only the
--     state that follows from the stored lines (ORDERED, PART_RECEIVED, RECEIVED). Nobody can write another one, or another column.
--   * api.record_receipt_evidence (091 signature, owner, ACL and search_path unchanged), contract c25.record-receipt-evidence.synthetic.r1; K-1
--     HELD -> SUPPORTED through iam._promote_grantable_action; K-5 MANDATORY.
--   * C-210 may reverse the movement of a receipt line (api._reversible_stock_sources gets 'pur.receipt_evidence').
--   * private helpers: api._unit_to_base, api._order_progress, api._goods_receipt_request, api._goods_receipt_plan. They write nothing.
--
-- Request: po_id, receipt_lines[1..1000] of {po_line_id, qty_received, uom_id, location_id, condition}, actual_at, evidence_ids (exactly one, the
--   delivery note of 135). lot_code, inspection_ref and serial_codes are HELD by name when given (E7), so is a second evidence id.
-- Result: result_id (the receipt), command_receipt_id, audit_seq, replayed. The receipt's projection names the movements, journals and value.
--
-- Rules:
--   * WHERE: the note was registered at the SITE the goods came to. Authority is asked at that SITE scope, so a shop's own receiver needs a grant
--     for that shop only. An unknown note and a note of a site the caller has no grant for give one and the same answer (42501).
--     Every location is of that site; the site's business belonged to the order's entity on the day of the receipt.
--   * WHAT: the note names this order; one note, one receipt; the same note number of one order again only when nothing accepted under it stands.
--   * WHEN: actual_at is never in the future; the day may lie before the order was entered. The engines refuse a closed period.
--   * An accepted item must be bought and stocked by that business on that day, and not be set aside since (115). Goods that are no stock there (equipment, K-133) are HELD.
--   * QUANTITY: exact in the unit's decimals and, converted (unit -> base unit only), at 12 places; never rounded.
--   * VALUE = received base quantity x the order's unit price per base unit, exact at 8 places or HELD (K-141). Never typed by anyone. The price belongs
--     to the order unit as it was when the order was given: when that unit holds another quantity on the day of the receipt, the receipt is HELD.
--   * ACCOUNTS from 124 by role (business, then entity) on that day; unassigned = HELD. METHOD: the one valuation method in force, or HELD (as 119).
--   * ABOVE THE ORDER: for each order line the accepted quantity that stands (reversed receipts do not count) plus this one, against the ordered
--     quantity as it converted when the order was given. More than ordered = HELD until a 056 approval by other people exists for exactly this
--     receipt; that route lives at the tenant root, so the person who then gives it also holds the action there. No tolerance is applied: K-149
--     (5) ships it empty, and the setting itself comes with the card that first needs it.
--   * POLICY VERSION on the journals: of the approval that allowed the purchase (the order's own enforcement); above the order, of the receipt's own.
-- Lock order: request key, 'pur.invoice_match:po:<tenant>:<po>' (K-144 (9)), account roles (shared), item profiles (shared), pools, each sorted.
-- Order state after a reversal: a trigger on fin.journal sets it again, once the reversing journal is written (a movement is
--   visible only with its journal, 116). It holds a pool lock already, so it only tries the order's lock: when
--   someone receives or bills that order in the same moment the reversal is refused 55P03 purchase_order_busy, nothing is written, try again.
-- Order of checks: READ COMMITTED, bound subject, shape (23514), live marker (55000), tenant ACTIVE, authority at the site, resource admission,
--   replay (another actor or payload 23505), plan, approval when above the order, writes.
-- Known limit: a receipt of 1000 lines is right but slow on an almost empty database (measured 50 to 150 s): half of it is one lookup in the stock
--   engine (118, the account of the pool's latest movement) that then reads every journal of the tenant. The next engine revision (E7) looks it up by key.
-- Decisions taken here for control to confirm (G-15.1): authority at the site; the policy version; the state trigger's retry; note number rule.
-- K-3: replaces api.record_receipt_evidence (091) and api._reversible_stock_sources (123), both checked by hash first.
-- Renumbering: the file name and the '136' in the last section. Tests: tests/b04-eng-receipt-postgres.mjs (receipt key b04_eg_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL OR to_regprocedure('api._stock_pool_site(uuid,uuid,uuid,uuid)') IS NULL
       OR to_regprocedure('api._approved_request(uuid,uuid,text,uuid,text,text,text)') IS NULL OR to_regprocedure('ops.goods_receipt_note_violation(bytea)') IS NULL THEN
        RAISE EXCEPTION '136 requires 118, 123, 124, 134 and 135' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NOT NULL
       OR (SELECT count(*) FROM pg_constraint WHERE (conrelid = 'pur.receipt_evidence'::regclass AND conname = 'receipt_evidence_unadmitted')
                                                 OR (conrelid = 'pur.receipt_line'::regclass AND conname = 'receipt_line_unadmitted')) <> 2
       OR NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='RecordReceiptEvidence' AND g.state='HELD' AND g.handler='record_receipt_evidence' AND g.handler_migration='073') THEN
        RAISE EXCEPTION '136 expects RecordReceiptEvidence HELD, its two tables held and none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.record_receipt_evidence(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '74765dac42d29edb2113a2bd0dad0eb95f313eaee5af36f3e5f6d4873fffdcb0'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._reversible_stock_sources()'::regprocedure)
        IS DISTINCT FROM 'a4cb333403945f662585bf446765ee0aa29c60ff4692ef9871b695e5e3c7d5e6' THEN
        RAISE EXCEPTION '136 base differs from the reviewed body of api.record_receipt_evidence or api._reversible_stock_sources' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: the receipt
ALTER TABLE pur.receipt_evidence DROP CONSTRAINT receipt_evidence_unadmitted;
ALTER TABLE pur.receipt_line DROP CONSTRAINT receipt_line_unadmitted;
ALTER TABLE pur.receipt_evidence ADD CONSTRAINT receipt_evidence_recorded CHECK (state = 'RECORDED');
CREATE UNIQUE INDEX receipt_evidence_one_note ON pur.receipt_evidence (tenant_id, evidence_ref);
DROP INDEX pur.receipt_evidence_evidence_ref_idx;
ALTER TABLE pur.receipt_line ADD COLUMN base_qty numeric(38,12) NOT NULL CONSTRAINT receipt_line_base_qty_check CHECK (base_qty > 0);
ALTER TABLE pur.receipt_line ADD CONSTRAINT receipt_line_received CHECK (qty_received > 0);
ALTER TABLE pur.receipt_line ADD CONSTRAINT receipt_line_condition_word CHECK (condition IN ('ACCEPTED','DAMAGED','REJECTED','HOLD'));
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.receipt_evidence FOR EACH ROW EXECUTE FUNCTION pur.guard_purchase_order_insert();
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.receipt_line FOR EACH ROW EXECUTE FUNCTION pur.guard_purchase_order_insert();
GRANT INSERT ON pur.receipt_evidence, pur.receipt_line TO c10_definer;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pur.receipt_evidence','pur.receipt_line'] LOOP
        EXECUTE format('DROP POLICY c10_definer_select ON %s', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 2. units and progress (read only)
-- the exact factor of a unit into the item's base unit: the item's own row before the general one, the newest in force at p_at among the rows
-- that existed at p_known (the rule of the stock engine and of the bill); no row when there is none
CREATE FUNCTION api._unit_to_base(p_tenant uuid, p_item uuid, p_from uuid, p_base uuid, p_at timestamptz, p_known timestamptz)
RETURNS TABLE (num numeric, den numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT 1::numeric, 1::numeric WHERE p_from = p_base
    UNION ALL
    (SELECT c.numerator::numeric, c.denominator::numeric FROM mdm.conversion c
      WHERE p_from <> p_base AND c.tenant_id = p_tenant AND c.from_uom_id = p_from AND c.to_uom_id = p_base AND (c.item_id = p_item OR c.item_id IS NULL)
        AND c.effective_from <= p_at AND c.created_at <= p_known
      ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1)
$$;

-- every line of an order: what was ordered (qty, with its factor as it was when the order was given) and the accepted base quantity that stands,
-- that is, whose stock movement exists and is not reversed
CREATE FUNCTION api._order_progress(p_tenant uuid, p_po uuid)
RETURNS TABLE (po_line_id uuid, line_no bigint, item_id uuid, uom_id uuid, base_uom_id uuid, unit_price numeric, qty numeric, num numeric, den numeric, stands numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH got AS MATERIALIZED (
        SELECT rl.po_line_id, rl.base_qty, re.occurrence_id, 'pur.receipt_line:' || rl.line_no AS slot
          FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id
         WHERE re.tenant_id = p_tenant AND re.po_id = p_po AND rl.condition = 'ACCEPTED'),
    standing AS (
        SELECT g.po_line_id, sum(g.base_qty) AS base
          FROM got g JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = g.occurrence_id AND m.movement_slot = g.slot
         WHERE NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)
         GROUP BY g.po_line_id)
    SELECT pl.id, pl.line_no, pl.item_id, pl.uom_id, i.base_uom_id, pl.unit_price, pl.qty, c.num, c.den, coalesce(s.base, 0)
      FROM pur.purchase_order o
      JOIN pur.purchase_line pl ON pl.tenant_id = p_tenant AND pl.po_id = o.id
      JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = pl.item_id
      LEFT JOIN LATERAL api._unit_to_base(p_tenant, pl.item_id, pl.uom_id, i.base_uom_id, o.created_at, o.created_at) c ON true
      LEFT JOIN standing s ON s.po_line_id = pl.id
     WHERE o.tenant_id = p_tenant AND o.id = p_po
$$;
CREATE FUNCTION api._order_state(p_tenant uuid, p_po uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN bool_and(p.stands * p.den >= p.qty * p.num) THEN 'RECEIVED' WHEN bool_or(p.stands > 0) THEN 'PART_RECEIVED' ELSE 'ORDERED' END
      FROM api._order_progress(p_tenant, p_po) p
$$;

-- ---------------------------------------------------------------- 3. the state of an order: written by the definer, and only as it follows from the lines
CREATE FUNCTION pur.guard_purchase_order_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' OR to_jsonb(NEW) - ARRAY['state','version','updated_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['state','version','updated_at']
       OR NEW.version <> OLD.version + 1 OR NEW.updated_at < OLD.updated_at THEN
        RAISE EXCEPTION 'purchase_order identity is immutable' USING ERRCODE='23514'; END IF;
    IF NEW.state = OLD.state OR NEW.state IS DISTINCT FROM api._order_state(NEW.tenant_id, NEW.id) THEN
        RAISE EXCEPTION 'purchase_order_state_not_derived' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
DROP TRIGGER preserve_b04_purchase_order_history ON pur.purchase_order;
CREATE TRIGGER preserve_b04_purchase_order_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.purchase_order
    FOR EACH STATEMENT WHEN (current_user <> 'c10_definer') EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER guard_purchase_order_state BEFORE UPDATE ON pur.purchase_order FOR EACH ROW EXECUTE FUNCTION pur.guard_purchase_order_state();
GRANT UPDATE (state, version, updated_at) ON pur.purchase_order TO c10_definer;
CREATE POLICY c10_definer_update ON pur.purchase_order FOR UPDATE TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- a receipt line's movement is reversed: its order goes back to the state its remaining receipts give it
CREATE FUNCTION pur.order_state_after_reversal() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE po uuid; st text;
BEGIN
    SELECT re.po_id INTO po FROM inv.movement rv JOIN inv.movement m ON m.tenant_id = rv.tenant_id AND m.id = rv.original_movement_id
      JOIN pur.receipt_evidence re ON re.tenant_id = m.tenant_id AND re.occurrence_id = m.occurrence_id
     WHERE rv.tenant_id = NEW.tenant_id AND rv.occurrence_id = NEW.occurrence_id AND 'inv.movement:' || rv.movement_slot = NEW.effect_slot;
    IF po IS NULL THEN RETURN NULL; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('pur.invoice_match:po:' || NEW.tenant_id::text || ':' || po::text, 0)) THEN
        RAISE EXCEPTION 'purchase_order_busy' USING ERRCODE='55P03', HINT='someone receives or bills this order right now; try again'; END IF;
    st := api._order_state(NEW.tenant_id, po);
    UPDATE pur.purchase_order o SET state = st, version = o.version + 1, updated_at = greatest(clock_timestamp(), o.updated_at)
     WHERE o.tenant_id = NEW.tenant_id AND o.id = po AND o.state <> st;
    RETURN NULL;
END $$;
-- a movement is visible to the engine's role only with its journal (116), so the reversal is read when its journal is there
CREATE TRIGGER order_state_after_reversal AFTER INSERT ON fin.journal
    FOR EACH ROW WHEN (NEW.original_journal_id IS NOT NULL AND NEW.effect_kind = 'FIN_JOURNAL' AND NEW.effect_slot LIKE 'inv.movement:%') EXECUTE FUNCTION pur.order_state_after_reversal();
REVOKE ALL ON FUNCTION pur.guard_purchase_order_state(), pur.order_state_after_reversal() FROM PUBLIC;

-- ---------------------------------------------------------------- 4. the request in one canonical form (no table read)
CREATE FUNCTION api._goods_receipt_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('po_id','receipt_lines','actual_at','evidence_ids'))
          AND ops._s4_uuid(q->'po_id') AND jsonb_typeof(q->'actual_at') = 'string'
          AND (q->>'actual_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') BETWEEN 1 AND 100
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false))
          AND jsonb_typeof(q->'receipt_lines') = 'array' AND jsonb_array_length(q->'receipt_lines') BETWEEN 1 AND 1000;
    IF ok THEN BEGIN t := (q->>'actual_at')::timestamptz; ok := isfinite(t); EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_receipt_evidence_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN held := held || 'a second evidence_id'::text; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'receipt_lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('po_line_id','qty_received','uom_id','location_id','condition','lot_code','inspection_ref','serial_codes'))
              AND ops._s4_uuid(l->'po_line_id') AND ops._s4_uuid(l->'uom_id') AND ops._s4_uuid(l->'location_id')
              AND jsonb_typeof(l->'condition') = 'string' AND l->>'condition' IN ('ACCEPTED','DAMAGED','REJECTED','HOLD')
              AND jsonb_typeof(l->'qty_received') = 'string' AND (l->>'qty_received') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty_received')::numeric = 0 THEN RAISE EXCEPTION 'record_receipt_evidence_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['lot_code','inspection_ref','serial_codes'] LOOP
            IF l ? k AND jsonb_typeof(l->k) <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('po_line_id', l->>'po_line_id', 'uom_id', l->>'uom_id', 'location_id', l->>'location_id',
                   'condition', l->>'condition', 'qty_received', trim_scale((l->>'qty_received')::numeric)::text));
    END LOOP;
    RETURN jsonb_build_object('po_id', q->>'po_id', 'actual_at', api._instant(t), 'evidence_id', q->'evidence_ids'->>0, 'receipt_lines', lines, 'held', to_jsonb(held));
END $$;

-- ---------------------------------------------------------------- 5. the plan: the receipt as it would be written at p_at, its value, what is above the order, its effect digest
CREATE FUNCTION api._goods_receipt_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pid uuid := (q->>'po_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; o record; mrefs uuid[]; l jsonb; n int := 0; pl record; un record; cv record; pc record; pr record;
        base numeric; val numeric; x numeric; total numeric := 0; lines jsonb := '[]'::jsonb; over jsonb; inv_a uuid; grni_a uuid; accepted boolean;
        prog jsonb; content jsonb;
        E12 constant numeric := 1000000000000; U12 constant numeric := 0.000000000001; E8 constant numeric := 100000000; U8 constant numeric := 0.00000001;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: RECEIPT_MEMBER_HELD: RecordReceiptEvidence r1 does not carry %; re-entry the lot, serial and inspection card (E7), or a rule for more than one note',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'receipt_date_in_future' USING ERRCODE='23514'; END IF;
    -- the note: where it was registered, which order it names
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_note_unknown' USING ERRCODE='23503'; END IF;
    IF note->>'po_id' <> pid::text THEN RAISE EXCEPTION 'receipt_note_names_another_order' USING ERRCODE='23514'; END IF;
    SELECT p.supplier_id, p.entity_id, p.currency, p.order_code INTO o FROM pur.purchase_order p WHERE p.tenant_id = p_tenant AND p.id = pid;
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_po_unknown' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM pur.receipt_evidence re WHERE re.tenant_id = p_tenant AND re.evidence_ref = eid) THEN
        RAISE EXCEPTION 'receipt_note_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (WITH same AS MATERIALIZED (
                   SELECT re.occurrence_id, 'pur.receipt_line:' || rl.line_no AS slot FROM pur.receipt_evidence re
                     JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = re.evidence_ref
                     JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id AND rl.condition = 'ACCEPTED'
                    WHERE re.tenant_id = p_tenant AND re.po_id = pid AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no')
               SELECT FROM same s JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = s.occurrence_id AND m.movement_slot = s.slot
                WHERE NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'receipt_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- the site and its business, on the day and now
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    IF si.id IS NULL OR org.site_state(p_tenant, si.id, act) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, si.id, p_at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'receipt_site_not_active' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.entity_id = o.entity_id
                     AND be.association_period @> act) THEN
        RAISE EXCEPTION 'receipt_site_not_of_order_entity' USING ERRCODE='23514'; END IF;
    accepted := EXISTS (SELECT FROM jsonb_array_elements(q->'receipt_lines') z WHERE z->>'condition' = 'ACCEPTED');
    IF accepted THEN
        mrefs := pol.stock_valuation_method(p_tenant, act);   -- K-160 (2): only definitions of the stock valuation schema
        IF mrefs IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_METHOD_HELD: no stock valuation method (family method_version_ref) is in force on the day of the receipt; re-entry a registered moving-average method definition for the tenant' USING ERRCODE='55000'; END IF;
        IF cardinality(mrefs) <> 1 THEN
            RAISE EXCEPTION 'HELD: RECEIPT_METHOD_AMBIGUOUS: more than one stock valuation method is in force on the day of the receipt and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
        inv_a := api._account_role_at(p_tenant, o.entity_id, si.business_id, 'INVENTORY', act);
        grni_a := api._account_role_at(p_tenant, o.entity_id, si.business_id, 'GOODS_RECEIVED_NOT_INVOICED', act);
    END IF;
    -- what came in before is known by its stock movements; where they cannot be seen (written under another isolation context) the order cannot be judged
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id AND rl.condition = 'ACCEPTED'
                WHERE re.tenant_id = p_tenant AND re.po_id = pid
                  AND NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = re.occurrence_id AND m.movement_slot = 'pur.receipt_line:' || rl.line_no)) THEN
        RAISE EXCEPTION 'HELD: RECEIPT_LEDGER_HELD: an earlier receipt of this order has no stock movement that can be read here; re-entry the isolation context it was written in' USING ERRCODE='55000'; END IF;
    SELECT jsonb_object_agg(z.po_line_id, to_jsonb(z)) INTO prog FROM api._order_progress(p_tenant, pid) z;
    FOR l IN SELECT z FROM jsonb_array_elements(q->'receipt_lines') WITH ORDINALITY t(z, ord) ORDER BY ord LOOP
        n := n + 1;
        IF NOT prog ? (l->>'po_line_id') THEN RAISE EXCEPTION 'receipt_po_line_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        SELECT * INTO pl FROM jsonb_to_record(prog->(l->>'po_line_id')) AS z(item_id uuid, uom_id uuid, base_uom_id uuid, unit_price numeric, num numeric, den numeric);
        IF NOT EXISTS (SELECT FROM org.location lo WHERE lo.tenant_id = p_tenant AND lo.id = (l->>'location_id')::uuid AND lo.site_id = si.id
                         AND lo.state = 'ACTIVE' AND lo.effective_from <= act) THEN
            RAISE EXCEPTION 'receipt_location_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        SELECT u.id, u.precision INTO un FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = (l->>'uom_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        IF scale((l->>'qty_received')::numeric) > un.precision THEN RAISE EXCEPTION 'receipt_qty_precision' USING ERRCODE='23514', DETAIL=n::text; END IF;
        SELECT * INTO cv FROM api._unit_to_base(p_tenant, pl.item_id, un.id, pl.base_uom_id, act, p_at);
        IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_without_conversion' USING ERRCODE='23514', DETAIL=n::text; END IF;
        x := (l->>'qty_received')::numeric * cv.num * E12;
        IF mod(x, cv.den) <> 0 OR div(x, cv.den) >= E12 * 100000000000000000000000000 THEN
            RAISE EXCEPTION 'receipt_conversion_inexact' USING ERRCODE='23514', DETAIL=n::text; END IF;
        base := div(x, cv.den) * U12; val := NULL;
        IF l->>'condition' = 'ACCEPTED' THEN
            SELECT z.state, z.can_buy, z.can_stock INTO pr FROM mdm.business_item_profile z WHERE z.tenant_id = p_tenant AND z.business_id = si.business_id
               AND z.item_id = pl.item_id AND z.effective_from <= act ORDER BY z.effective_from DESC, z.revision DESC LIMIT 1;
            IF NOT FOUND OR pr.state <> 'ACTIVE' OR NOT pr.can_buy THEN RAISE EXCEPTION 'receipt_item_not_bought_here' USING ERRCODE='23514', DETAIL=n::text; END IF;
            PERFORM api._item_profile_at(p_tenant, si.business_id, pl.item_id, p_at);   -- set aside since that day: refused by name (ITEM_PROFILE_SUSPENDED)
            IF NOT pr.can_stock THEN
                RAISE EXCEPTION 'HELD: RECEIPT_NOT_STOCK_HELD: this business does not keep the item as stock; goods received as equipment or expense need their own rule; re-entry the asset receipt card'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            -- the order's price is per order unit; its factor is read as the received unit's (same day, same known rows), so equal units give quantity x price
            SELECT * INTO pc FROM api._unit_to_base(p_tenant, pl.item_id, pl.uom_id, pl.base_uom_id, act, p_at);
            IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_without_conversion' USING ERRCODE='23514', DETAIL=n::text; END IF;
            -- the price was agreed for the order unit as it was on the day of the order (a line that had no factor then is above the order, see below)
            IF pc.num * pl.den <> pc.den * pl.num THEN
                RAISE EXCEPTION 'HELD: RECEIPT_ORDER_UNIT_HELD: the unit of the order holds another quantity on the day of the receipt than when the order was given, so its price no longer says what these goods cost; re-entry a new order in the present unit'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            x := base * pl.unit_price * pc.den * E8;
            IF mod(x, pc.num) <> 0 THEN
                RAISE EXCEPTION 'HELD: RECEIPT_ROUNDING_HELD: the value of a received line is not exact at 8 places; re-entry the approved rounding rule and its account (K-141)'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            val := div(x, pc.num) * U8; total := total + val;
        END IF;
        lines := lines || jsonb_build_array(l || jsonb_build_object('line_no', n, 'item_id', pl.item_id, 'base_uom_id', pl.base_uom_id, 'base_qty', trim_scale(base)::text,
                                                                    'value', trim_scale(val)::text));
    END LOOP;
    -- above the order: per order line, what stands plus what is accepted now, against what was ordered
    SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'ordered', trim_scale(z.qty)::text, 'ordered_unit_id', z.uom_id, 'stands_base', trim_scale(z.stands)::text,
                                                 'now_base', trim_scale(w.now)::text) ORDER BY z.line_no), '[]'::jsonb) INTO over
      FROM (SELECT (t->>'po_line_id')::uuid AS po_line_id, sum((t->>'base_qty')::numeric) AS now FROM jsonb_array_elements(lines) t WHERE t->>'condition' = 'ACCEPTED' GROUP BY 1) w
      JOIN jsonb_each(prog) e ON e.key = w.po_line_id::text
      CROSS JOIN LATERAL jsonb_to_record(e.value) AS z(po_line_id uuid, line_no bigint, uom_id uuid, qty numeric, num numeric, den numeric, stands numeric)
     WHERE (z.stands + w.now) * z.den > z.qty * z.num OR z.num IS NULL;
    content := jsonb_build_object('action', 'RecordReceiptEvidence', 'contract', 'c25.record-receipt-evidence.synthetic.r1', 'tenant_id', p_tenant, 'po_id', pid,
        'evidence_id', eid, 'actual_at', q->>'actual_at', 'site_id', si.id, 'currency', o.currency, 'total', trim_scale(total)::text, 'lines', lines, 'above_order', over);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'business_id', si.business_id, 'entity_id', o.entity_id, 'order_code', o.order_code, 'note_no', note->>'note_no',
        'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'offset_account_id', grni_a, 'effect_digest', api._payload_hash(content));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace
              AND p.proname IN ('_unit_to_base','_order_progress','_order_state','_goods_receipt_request','_goods_receipt_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 6. C-025 RecordReceiptEvidence r1
CREATE OR REPLACE FUNCTION api.record_receipt_evidence(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; act timestamptz;
        reqid uuid; e record; pv uuid; at timestamptz; pk record; ln jsonb; out jsonb; mids uuid[] := '{}'; jids uuid[] := '{}'; st text; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_receipt_evidence_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._goods_receipt_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordReceiptEvidence acts only inside a live synthetic isolation context (K-149 (3)); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordReceiptEvidence', 'tenant_id', p_tenant, 'request', q));
    -- authority at the site the note was registered at; an unknown note is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id INTO sc FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordReceiptEvidence');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordReceiptEvidence');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_evidence.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordReceiptEvidence', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'receipt_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.receipt_evidence'
               AND a.subject_id = (prior.result_projection->>'receipt_id')::uuid AND a.action_key = 'RecordReceiptEvidence'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one writer of an order's rows at a time (K-144 (9)); the clock is read after the lock and is the receipt's own time
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:po:' || p_tenant::text || ':' || (q->>'po_id'), 0));
    at := clock_timestamp();
    plan := api._goods_receipt_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF jsonb_array_length(plan->'above_order') > 0 THEN
        IF plan->>'total' COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'receipt_total_not_enforceable' USING ERRCODE='23514'; END IF;
        root := mdm._tenant_root(p_tenant);
        reqid := api._approved_request(p_tenant, root, 'RecordReceiptEvidence', w.actor_id, plan->>'total', plan->>'currency', plan->>'effect_digest');
        IF reqid IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_ABOVE_ORDER_HELD: more would be received than was ordered; re-entry an approval of exactly this receipt by another person (056 route, amount %)', plan->>'total'
                USING ERRCODE='55000', DETAIL=(SELECT string_agg(x->>'po_line_id', ',' ORDER BY o) FROM jsonb_array_elements(plan->'above_order') WITH ORDINALITY t(x, o)); END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordReceiptEvidence', plan->>'total', plan->>'currency', plan->>'effect_digest', reqid);
        PERFORM api._aud_context(p_tenant);
        pv := e.policy_version_id;
    ELSE
        SELECT coalesce(x.policy_version_id, x.default_route_id) INTO pv FROM ops.occurrence oc
          JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.occurrence_id = oc.id AND c.action_key = 'AuthorizePurchase'
          JOIN pol.effect_enforcement x ON x.tenant_id = p_tenant AND x.id = (c.result_projection->>'enforcement_id')::uuid
         WHERE (oc.tenant_id, oc.origin_namespace, oc.origin_id) = (p_tenant, 'pur.purchase_order', q->>'po_id');
        IF pv IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_ORDER_BASIS_HELD: the order names no approval; re-entry an order given through AuthorizePurchase' USING ERRCODE='55000'; END IF;
    END IF;
    -- the engine's locks for the whole receipt, in one order (as 119): the profiles, then the pools
    FOR pk IN SELECT DISTINCT x->>'item_id' AS itm FROM jsonb_array_elements(plan->'lines') x WHERE x->>'condition' = 'ACCEPTED' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || (plan->>'business_id') || ':' || pk.itm, 0));
    END LOOP;
    FOR pk IN SELECT DISTINCT x->>'item_id' AS itm FROM jsonb_array_elements(plan->'lines') x WHERE x->>'condition' = 'ACCEPTED' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:' || p_tenant::text || ':' || (plan->>'entity_id') || ':' || (plan->>'business_id') || ':' || pk.itm
            || coalesce(':' || api._stock_pool_site(p_tenant, (plan->>'business_id')::uuid, pk.itm::uuid, (plan->>'site_id')::uuid)::text, ''), 0));
    END LOOP;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.receipt_evidence',rid::text,h,w.actor_id,act,at,'RECORDED');
    INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
      VALUES (rid,p_tenant,1,at,at,(plan->>'po_id')::uuid,occ,act,(plan->>'evidence_id')::uuid,'RECORDED');
    INSERT INTO pur.receipt_line (id,tenant_id,parent_id,line_no,po_line_id,qty_received,uom_id,location_id,condition,base_qty)
      SELECT gen_random_uuid(),p_tenant,rid,o,(x->>'po_line_id')::uuid,(x->>'qty_received')::numeric,(x->>'uom_id')::uuid,(x->>'location_id')::uuid,x->>'condition',(x->>'base_qty')::numeric
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o);
    FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) WHERE x->>'condition' = 'ACCEPTED' ORDER BY o LOOP
        out := api._post_stock_movement(p_tenant, occ, 'pur.receipt_line:' || (ln->>'line_no'), pv, act,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', plan->>'entity_id', 'business_id', plan->>'business_id', 'location_id', ln->>'location_id',
                    'item_id', ln->>'item_id', 'qty', ln->>'base_qty', 'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id',
                    'offset_account_id', plan->>'offset_account_id', 'method_version_ref', plan->>'method_version_ref', 'value', ln->>'value'), NULL);
        mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    st := api._order_state(p_tenant, (plan->>'po_id')::uuid);
    UPDATE pur.purchase_order o SET state = st, version = o.version + 1, updated_at = greatest(clock_timestamp(), o.updated_at)
     WHERE o.tenant_id = p_tenant AND o.id = (plan->>'po_id')::uuid AND o.state <> st;
    res := jsonb_build_object('receipt_id', rid, 'state', 'RECORDED', 'po_id', plan->>'po_id', 'order_state', st, 'site_id', plan->>'site_id', 'movement_ids', to_jsonb(mids),
             'journal_ids', to_jsonb(jids), 'total', plan->>'total', 'currency', plan->>'currency', 'above_order', plan->'above_order', 'effect_digest', plan->>'effect_digest',
             'policy_version_id', pv, 'approval_request_id', reqid);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordReceiptEvidence',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c25.record-receipt-evidence.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordReceiptEvidence', 'pur.receipt_evidence', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. a receipt's movement may be reversed (123: the card that wants it replaces this list)
CREATE OR REPLACE FUNCTION api._reversible_stock_sources() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$ SELECT ARRAY['mdm.opening_posting','pur.receipt_evidence'] $$;

-- ---------------------------------------------------------------- 8. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('RecordReceiptEvidence', 'record_receipt_evidence', '073', '136');
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordReceiptEvidence','MANDATORY','{record_receipt_evidence}','136',
     'B04 E4 C-025 RecordReceiptEvidence r1 (K-149 (3)-(6)): synthetic-only goods receipt of an approved order, stock and journal in one transaction');
