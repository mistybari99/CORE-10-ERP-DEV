-- 116 (PROVISIONAL number: the final number is assigned on issue #113 at review; card #170, E2, lane L1, written by CLAUDE-DUET-MST-BUILD-01
-- under Owner Directive 04 and MC07 Directive 05, completed by its successor CLAUDE-CODE-MST-01): the private native stock engine
-- api._post_stock_movement.
-- Sources: Center H-20.3 (exact conversion, no negative stock, one atomic movement + balanced journal), H-21.2(a) (every journal line and
-- stock movement carries business and site), H-21.4 E2 (stock movement writer, moving average), H-21.5 (engine integrity suite), Q-077
-- (the approved valuation is the moving average; the K-136 cost fields are proposals and add no column here; K-141 rounding account and
-- pending cost are undecided), N-189 (movement, availability, FEFO, conversion and moving average), 094 Q-2(i) (costing posts through the
-- native journal route), K-133 / C-311 (115: the per-business item profile is the stock setting).
--
-- What 116 opens, and only that:
--   * inv.stock_account, inv.movement (088, slice S4) and fin.cost_layer (094, slice S10) lose their physical CHECK (false) holds. Their only
--     producer is the private SECURITY DEFINER api._post_stock_movement, run as c10_definer with a transaction-local engine flag; a direct
--     INSERT without that flag (any role, the owner included) is refused 55000 by the producer guard guard_b04_producer (D-30 shape).
--     No column, key or foreign key is added: business and site are carried through the stock account's location (org.location -> org.site ->
--     org.business, composite keys of 050 / 038), and every movement posts one journal whose every line carries the same business and site.
--   * One movement, its cost layer and its E1 journal (api._post_native_journal, 113) are written in ONE transaction by ONE call: when any part
--     is refused nothing of the others survives.
--   * Moving average per valuation pool (tenant, title entity, business, item, method_version_ref): the pool is the sum of the engine's own
--     movements and cost layers, so no balance column exists to drift. A receipt adds its exact value; an issue takes value * qty / on-hand,
--     rounded half-up to 8 places with integer arithmetic, and the whole remaining value when it empties the pool (no residue). The Master
--     worked example: 100 at 50 and 100 at 70 then an issue of 50 issues 3000 and leaves 150 units worth 9000.
--   * Exact conversion: the entered quantity is converted to the item profile's stock unit through mdm.conversion (the item's own row first, then
--     the generic row; the newest in force at occurred_at); a result with more than 12 places is refused, never rounded.
--   * No negative stock: an issue above the quantity at its location (the stock account) or above the pool is refused; with the profile's
--     negative_stock_allowed it stays HELD (K-141). Movements are valued in commit order (a perpetual moving average); a movement dated into
--     an earlier fiscal period than the pool's latest movement is HELD (that period's valuation would need recomputing). Within one period an
--     issue may be dated before the receipt that covers it: the rule holds in commit order, not as of every earlier date.
--   * One inventory account while a pool holds units: the whole pool value stands on one account, for new movements and reversals alike; another
--     account is HELD (a reclassification card). An emptied pool may start again on another account. The account's ledger balance is the sum of
--     the pools it carries, plus any other posting to it (the engine does not refuse another pool's inventory account as an offset).
--   * Concurrency: a transaction-level advisory lock on the effect slot, then on the pool (tenant, title entity, business, item), always in
--     that order, under READ COMMITTED; every location of the pool is read under the pool lock, which also decides the first of two reversals.
--     A caller that posts more than one movement in one transaction orders them by pool (entity, business, item) first, then slot: two
--     documents that name the same items in a different line order would otherwise deadlock (40P01, everything rolled back).
--   * Idempotent replay: (tenant, occurrence, movement_slot) is unique (088); a replay with the same basis returns the stored result and writes
--     nothing; a changed basis for the same slot is 23505. The replay is decided first, against the stored rows only, before any check of
--     master data that may have changed since. The movement and its replay read the conversions published up to the movement's
--     created_at. Disclosed: a conversion whose own transaction was still open at that moment is seen by the replay only, so a true retry can be
--     refused (23505) or a changed quantity be answered as the replay; never a second effect. A clock stepped back
--     before a conversion is published has the same effect. Closing it needs a stored digest of the request, due before the first calling command.
--   * Reversal by link only: a reversal names the original movement and is mirrored from it (endpoints swapped, the same quantity, unit and
--     value, original_movement_id set) with the E1 reversal of the original journal; never dated before it; one per movement; a receipt reversal the pool
--     can no longer absorb at its own value, or that would leave units worth zero, is HELD (revaluation is K-141).
--   * A pool never keeps units worth zero: a partial issue whose half-up value would reach the whole pool value is HELD (K-141 rounding).
--   * Synthetic never promoted: rows are written only under the live synthetic marker; a movement is visible to the definer only through its
--     journal, which carries the live marker (113), a cost layer only through its movement, a stock account only while a live marker exists.
-- Still HELD here: every public command (IssueStock, ConfirmReceipt, ReverseStockMovement, ReserveStock, ...) keeps its 088-094 stub, K-1 HELD
-- and no K-5 row, so authorization, field refusal order and the command audit row stay with the command that first calls this engine; lots,
-- expiry and FEFO (C029: stock_account.lot_id stays NULL, 115 tracking BULK only); variants (C032); ops.committed_effect_slot INV_MOVEMENT /
-- FIN_JOURNAL and the FE-070 effect binding (095 guard unchanged); inv.movement_reversal (evidence and review); negative stock; zero-value
-- stock; a change of valuation method or of inventory account within a pool.
-- Left to the command that first calls this engine, not decided here: whether a paused or closed site, location or business may still receive or
-- issue (org.site_state), the decimal places of the entered unit (mdm.unit.precision, a field check as in 103), and which method version applies:
-- the engine accepts any method_version_ref in force and keeps a pool on the one it started with.
-- Cost, measured: every posting reads the movements of its own pool, about 2.4 s at 5000 movements in one pool. Nearly all of it is the 113 row
-- policy of fin.journal calling sas.live_synthetic_marker() once per row; evaluated once per statement the same read takes about 0.06 s. That
-- policy form is shared by other tables and changes in its own card, before any volume.

DO $$ BEGIN
    IF to_regprocedure('api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)') IS NULL
       OR to_regprocedure('api._item_profile_at(uuid,uuid,uuid,timestamptz)') IS NULL OR to_regclass('inv.movement') IS NULL
       OR to_regclass('fin.cost_layer') IS NULL OR to_regclass('mdm.conversion') IS NULL OR to_regclass('org.location') IS NULL THEN
        RAISE EXCEPTION '116 requires 001-115 (113 E1 journal engine, 115 business item profile, 088 stock core, 094 costing)' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM inv.stock_account) OR EXISTS (SELECT FROM inv.movement) OR EXISTS (SELECT FROM fin.cost_layer) THEN
        RAISE EXCEPTION '116 expects empty stock accounts, movements and cost layers (088 / 094 held them physically)' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the holds lifted, the producer guard
ALTER TABLE inv.stock_account DROP CONSTRAINT stock_account_unadmitted;
ALTER TABLE inv.movement DROP CONSTRAINT movement_unadmitted;
ALTER TABLE fin.cost_layer DROP CONSTRAINT cost_layer_unadmitted;

CREATE FUNCTION inv.guard_e2_stock_engine_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' OR coalesce(current_setting('c10.e2_stock_engine', true), '') <> '1' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 % writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0] USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.stock_account FOR EACH ROW EXECUTE FUNCTION inv.guard_e2_stock_engine_insert('S4');
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.movement FOR EACH ROW EXECUTE FUNCTION inv.guard_e2_stock_engine_insert('S4');
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON fin.cost_layer FOR EACH ROW EXECUTE FUNCTION inv.guard_e2_stock_engine_insert('S10');

-- ---------------------------------------------------------------- 2. privileges and policies: the definer only, tenant + live marker
GRANT INSERT ON inv.stock_account, inv.movement, fin.cost_layer TO c10_definer;
DROP POLICY c10_definer_select ON inv.stock_account;
DROP POLICY c10_definer_select ON inv.movement;
DROP POLICY c10_definer_select ON fin.cost_layer;
CREATE POLICY c10_definer_select ON inv.stock_account FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_insert ON inv.stock_account FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_select ON inv.movement FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND EXISTS (SELECT FROM fin.journal j WHERE j.tenant_id = movement.tenant_id
           AND j.occurrence_id = movement.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:' || movement.movement_slot));
CREATE POLICY c10_definer_insert ON inv.movement FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);
CREATE POLICY c10_definer_select ON fin.cost_layer FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = cost_layer.tenant_id AND m.id = cost_layer.movement_id));
CREATE POLICY c10_definer_insert ON fin.cost_layer FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- ---------------------------------------------------------------- 3. the engine
-- p_request (a new movement): {direction 'RECEIPT'|'ISSUE', entity_id, business_id, location_id, item_id, qty, uom_id, inventory_account_id,
--   offset_account_id, method_version_ref, value (RECEIPT only: the exact total in the entity's base currency)}; amounts as JSON strings.
--   RECEIPT: Dr inventory_account, Cr offset_account (for example goods received not invoiced) for value.
--   ISSUE:   Dr offset_account (for example cost of goods), Cr inventory_account for the moving-average value.
-- A reversal: p_request NULL and p_original_movement names the movement to reverse.
-- Result: {movement_id, journal_id, cost_layer_id, stock_account_id, qty (stock unit), stock_uom_id, value, replayed}.
CREATE FUNCTION api._post_stock_movement(p_tenant uuid, p_occurrence uuid, p_slot text, p_policy_version uuid, p_occurred_at timestamptz,
                                         p_request jsonb, p_original_movement uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e2_stock_engine', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        mk uuid; r jsonb := p_request; dir text; ent uuid; biz uuid; loc uuid; itm uuid; uom uuid; inv_acct uuid; off_acct uuid; mref uuid;
        q numeric; qs numeric; val numeric; cur text; siteid uuid; prof mdm.business_item_profile; cv record; x numeric; d numeric;
        old record; orig record; acct uuid; mid uuid := gen_random_uuid(); lid uuid := gen_random_uuid(); jid uuid; at timestamptz;
        oh_q numeric; oh_v numeric; at_q numeric; last_at timestamptz; n_mv bigint; n_cl bigint;
        accts uuid[]; last_mv uuid; last_mvat timestamptz; pool_acct uuid; basis jsonb; stored jsonb; inbound boolean; ojid uuid;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
       OR p_slot IS NULL OR p_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,120}$' OR (p_request IS NULL) = (p_original_movement IS NULL) THEN
        RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_request IS NOT NULL THEN
        IF jsonb_typeof(r) <> 'object' OR r->>'direction' IS NULL OR r->>'direction' NOT IN ('RECEIPT','ISSUE')
           OR coalesce(r->>'entity_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'business_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'location_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'item_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'uom_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'inventory_account_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'offset_account_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'method_version_ref', '') COLLATE "C" !~ uuid_re
           OR jsonb_typeof(r->'qty') IS DISTINCT FROM 'string' OR (r->>'qty') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$'
           OR (r->>'direction' = 'RECEIPT' AND (jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR (r->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,8})?$'))
           OR (r->>'direction' = 'ISSUE' AND r ? 'value')
           OR EXISTS (SELECT FROM jsonb_object_keys(r) k WHERE k NOT IN ('direction','entity_id','business_id','location_id','item_id','qty','uom_id',
                      'inventory_account_id','offset_account_id','method_version_ref','value')) THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
        dir := r->>'direction'; ent := (r->>'entity_id')::uuid; biz := (r->>'business_id')::uuid; loc := (r->>'location_id')::uuid;
        itm := (r->>'item_id')::uuid; uom := (r->>'uom_id')::uuid; inv_acct := (r->>'inventory_account_id')::uuid;
        off_acct := (r->>'offset_account_id')::uuid; mref := (r->>'method_version_ref')::uuid; q := (r->>'qty')::numeric;
        IF q <= 0 OR (dir = 'RECEIPT' AND (r->>'value')::numeric <= 0) OR inv_acct = off_acct THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_NOT_ADMITTED: the native stock engine moves stock only inside a live synthetic isolation context (H-21.2, H-20.3)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the effect slot, then the valuation pool
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement:'||p_tenant::text||':'||p_occurrence::text||':'||p_slot, 0));

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any master-data check
    SELECT m.id, m.from_account_id, m.to_account_id, m.qty, m.uom_id, m.original_movement_id, m.occurred_at, m.created_at, a.id AS acct, a.location_id,
           a.title_entity_id, a.item_id, c.id AS layer, c.base_value, c.method_version_ref, s.business_id
      INTO old
      FROM inv.movement m
      JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
      JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
      JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
      JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
     WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.movement_slot = p_slot;
    IF FOUND THEN
        SELECT j.id, j.policy_version_id,
               (SELECT x.account_id FROM fin.journal_line x WHERE x.tenant_id = j.tenant_id AND x.journal_id = j.id AND x.debit_base > 0 ORDER BY x.line_no LIMIT 1) dr,
               (SELECT x.account_id FROM fin.journal_line x WHERE x.tenant_id = j.tenant_id AND x.journal_id = j.id AND x.credit_base > 0 ORDER BY x.line_no LIMIT 1) cr
          INTO cv FROM fin.journal j
         WHERE j.tenant_id = p_tenant AND j.entity_id = old.title_entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||p_slot;
        IF old.original_movement_id IS NOT NULL THEN
            stored := jsonb_build_object('reversal_of', old.original_movement_id, 'policy_version_id', cv.policy_version_id,
                                         'occurred_at', to_char(old.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
        ELSE
            inbound := old.to_account_id IS NOT NULL;
            stored := jsonb_build_object('direction', CASE WHEN inbound THEN 'RECEIPT' ELSE 'ISSUE' END, 'entity_id', old.title_entity_id,
                                         'business_id', old.business_id, 'location_id', old.location_id, 'item_id', old.item_id,
                                         'qty', trim_scale(old.qty)::text, 'uom_id', old.uom_id,
                                         'inventory_account_id', CASE WHEN inbound THEN cv.dr ELSE cv.cr END,
                                         'offset_account_id', CASE WHEN inbound THEN cv.cr ELSE cv.dr END,
                                         'method_version_ref', old.method_version_ref,
                                         'value', CASE WHEN inbound THEN trim_scale(old.base_value)::text END,
                                         'policy_version_id', cv.policy_version_id,
                                         'occurred_at', to_char(old.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
        END IF;
        -- the request's own basis, read against the stored movement only: a replay never depends on master data that may have changed
        -- since (a profile suspended, an account closed); only conversions, which are append-only, are read again, as they stood when the
        -- movement was written: one published later never turns a true retry into a conflict
        IF p_original_movement IS NOT NULL THEN
            basis := jsonb_build_object('reversal_of', p_original_movement, 'policy_version_id', p_policy_version,
                                        'occurred_at', to_char(p_occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
        ELSE
            qs := NULL;
            IF uom = old.uom_id THEN qs := q;
            ELSE
                SELECT c.numerator, c.denominator INTO orig FROM mdm.conversion c
                 WHERE c.tenant_id = p_tenant AND c.from_uom_id = uom AND c.to_uom_id = old.uom_id AND (c.item_id = itm OR c.item_id IS NULL)
                   AND c.effective_from <= p_occurred_at AND c.created_at <= old.created_at
                 ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1;
                IF FOUND AND mod(q * orig.numerator * 1000000000000, orig.denominator) = 0 THEN
                    qs := div(q * orig.numerator * 1000000000000, orig.denominator) * 0.000000000001; END IF;
            END IF;
            basis := jsonb_build_object('direction', dir, 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', itm,
                                        'qty', trim_scale(qs)::text, 'uom_id', old.uom_id, 'inventory_account_id', inv_acct, 'offset_account_id', off_acct,
                                        'method_version_ref', mref, 'value', CASE WHEN dir = 'RECEIPT' THEN trim_scale((r->>'value')::numeric)::text END,
                                        'policy_version_id', p_policy_version,
                                        'occurred_at', to_char(p_occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
        END IF;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        IF stored = basis AND old.occurred_at = p_occurred_at THEN
            RETURN jsonb_build_object('movement_id', old.id, 'journal_id', cv.id, 'cost_layer_id', old.layer, 'stock_account_id', old.acct,
                                      'qty', trim_scale(old.qty)::text, 'stock_uom_id', old.uom_id, 'value', trim_scale(old.base_value)::text,
                                      'replayed', true);
        END IF;
        RAISE EXCEPTION 'stock_effect_slot_conflict' USING ERRCODE='23505';
    END IF;

    -- ---------------------------------------------------------- the basis: given, or mirrored from the original movement
    IF p_original_movement IS NOT NULL THEN
        SELECT m.id, m.from_account_id, m.to_account_id, m.qty, m.uom_id, m.original_movement_id, m.occurrence_id, m.movement_slot, m.occurred_at,
               a.location_id, a.title_entity_id, a.item_id, c.base_value, c.method_version_ref, s.business_id
          INTO orig
          FROM inv.movement m
          JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
          JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
          JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
          JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE m.tenant_id = p_tenant AND m.id = p_original_movement;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        IF orig.original_movement_id IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
        IF p_occurred_at < orig.occurred_at THEN RAISE EXCEPTION 'stock_reversal_before_original' USING ERRCODE='23514'; END IF;
        dir := CASE WHEN orig.to_account_id IS NOT NULL THEN 'ISSUE' ELSE 'RECEIPT' END;   -- the reversal moves the other way
        ent := orig.title_entity_id; biz := orig.business_id; loc := orig.location_id; itm := orig.item_id; uom := orig.uom_id;
        qs := orig.qty; val := orig.base_value; mref := orig.method_version_ref;
        SELECT j.id INTO ojid FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = orig.occurrence_id
           AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:'||orig.movement_slot;
        IF ojid IS NULL THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.account_id INTO inv_acct FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = ojid
           AND CASE WHEN dir = 'ISSUE' THEN x.debit_base ELSE x.credit_base END > 0 LIMIT 1;        -- the original's inventory account
    ELSE
        -- business and site through the location; the business linked to the title entity at occurred_at
        SELECT l.site_id, s.business_id INTO cv FROM org.location l JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE l.tenant_id = p_tenant AND l.id = loc;
        IF NOT FOUND OR cv.business_id <> biz THEN RAISE EXCEPTION 'stock_location_not_of_business' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = biz AND be.entity_id = ent
                       AND be.association_period @> p_occurred_at)
           OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent AND e.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = itm) THEN
            RAISE EXCEPTION 'stock_item_unknown' USING ERRCODE='23514'; END IF;
        prof := api._item_profile_at(p_tenant, biz, itm, p_occurred_at);
        IF NOT prof.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514'; END IF;
        IF prof.tracking_mode <> 'BULK' OR prof.expiry_required THEN
            RAISE EXCEPTION 'HELD: STOCK_TRACKING_HELD: lot, serial and expiry tracking (FEFO) stay held (C029: stock_account.lot_id NULL; 115 tracking BULK only); re-entry the lot and FEFO card with its own review'
                USING ERRCODE='55000'; END IF;
        IF prof.valuation_method <> 'MOVING_AVERAGE' THEN
            RAISE EXCEPTION 'HELD: STOCK_VALUATION_HELD: only the approved moving average is built (Q-077)' USING ERRCODE='55000'; END IF;
        IF NOT EXISTS (SELECT FROM pol.registered_definition rd WHERE rd.tenant_id = p_tenant AND rd.id = mref AND rd.family_key = 'method_version_ref'
                       AND rd.effective_from <= p_occurred_at AND (rd.effective_to IS NULL OR rd.effective_to > p_occurred_at)) THEN
            RAISE EXCEPTION 'stock_method_not_in_force' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = inv_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                       AND a.account_kind = 'ASSET')
           OR NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = off_acct AND a.entity_id = ent AND a.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514'; END IF;
        IF dir = 'RECEIPT' THEN val := (r->>'value')::numeric; END IF;
    END IF;

    -- ---------------------------------------------------------- the valuation pool, under its lock
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:'||p_tenant::text||':'||ent::text||':'||biz::text||':'||itm::text, 0));
    -- a movement and its reversal always share one pool, so the pool lock alone decides which of two reversals is first
    IF p_original_movement IS NOT NULL
       AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.original_movement_id = p_original_movement) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- the pool's stock accounts (every location of the business), and the one physically here, which an outbound movement may never exceed
    SELECT coalesce(array_agg(a.id), '{}') INTO accts
      FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
      JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = ent AND a.item_id = itm AND s.business_id = biz;
    SELECT a.id INTO acct FROM inv.stock_account a
     WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
       AND a.variant_id IS NULL AND a.lot_id IS NULL AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    -- quantity and value of the pool, and the quantity at this location, in one read over the movements of those accounts only
    SELECT count(*), count(c.id), coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END), 0),
           coalesce(sum(CASE WHEN m.inbound THEN c.base_value ELSE -c.base_value END), 0), max(m.occurred_at),
           coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END) FILTER (WHERE m.account_id = acct), 0),
           (array_agg(m.id ORDER BY m.created_at DESC))[1], max(m.created_at)
      INTO n_mv, n_cl, oh_q, oh_v, last_at, at_q, last_mv, last_mvat
      FROM (SELECT i.id, i.qty, i.occurred_at, i.created_at, i.to_account_id AS account_id, true AS inbound
              FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
            UNION ALL
            SELECT o.id, o.qty, o.occurred_at, o.created_at, o.from_account_id, false
              FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts)) m
      LEFT JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = m.id AND c.method_version_ref = mref;
    -- the movement's own time, always after the pool's latest movement (also when the server clock steps back): created_at is the valuation order
    at := greatest(clock_timestamp(), last_mvat + interval '1 microsecond');
    -- exact conversion into the stock unit, among the conversions published up to that time: a replay reads the same ones
    IF p_request IS NOT NULL THEN
        IF uom = prof.stock_uom_id THEN qs := q;
        ELSE
            SELECT c.numerator, c.denominator INTO cv FROM mdm.conversion c
             WHERE c.tenant_id = p_tenant AND c.from_uom_id = uom AND c.to_uom_id = prof.stock_uom_id AND (c.item_id = itm OR c.item_id IS NULL)
               AND c.effective_from <= p_occurred_at AND c.created_at <= at
             ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1;
            IF NOT FOUND THEN RAISE EXCEPTION 'stock_conversion_missing' USING ERRCODE='23514'; END IF;
            x := q * cv.numerator * 1000000000000;
            IF mod(x, cv.denominator) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
            qs := div(x, cv.denominator) * 0.000000000001;                     -- a multiplication is exact; numeric division rounds long values
            IF qs <= 0 OR qs >= 100000000000000000000000000 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
        END IF;
        uom := prof.stock_uom_id;
    END IF;
    IF n_mv <> n_cl THEN
        RAISE EXCEPTION 'HELD: STOCK_METHOD_CHANGE_HELD: the pool holds movements valued under another method version; a change of valuation method needs its own revaluation card'
            USING ERRCODE='55000'; END IF;
    -- valued in commit order (perpetual moving average); a movement dated in an earlier fiscal period than the pool's latest movement is held,
    -- because it would change the valuation that period already reports
    IF last_at IS NOT NULL AND last_at > p_occurred_at AND EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
           AND (last_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on AND (p_occurred_at AT TIME ZONE 'UTC')::date < f.starts_on) THEN
        RAISE EXCEPTION 'HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)'
            USING ERRCODE='55000'; END IF;
    -- one inventory account while the pool holds units: the account of its latest movement. An emptied pool may start again on another one, so a
    -- receipt on a wrong account can be reversed and entered again; a reversal carries its original's account and obeys the same rule
    IF oh_q > 0 THEN
        SELECT x.account_id INTO pool_acct
          FROM inv.movement m
          JOIN fin.journal j ON j.tenant_id = m.tenant_id AND j.entity_id = ent AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||m.movement_slot
          JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id
           AND CASE WHEN m.to_account_id IS NOT NULL THEN x.debit_base ELSE x.credit_base END > 0
         WHERE m.tenant_id = p_tenant AND m.id = last_mv LIMIT 1;
        IF pool_acct IS DISTINCT FROM inv_acct THEN
            RAISE EXCEPTION 'HELD: STOCK_ACCOUNT_CHANGE_HELD: the pool is carried on another inventory account; moving it needs its own reclassification card'
                USING ERRCODE='55000'; END IF;
    END IF;

    IF p_original_movement IS NOT NULL THEN
        -- what the pool keeps must stay consistent: nothing at all, or units with a positive value (never units worth zero, MC07 8002762981)
        IF dir = 'ISSUE' AND (qs > at_q OR qs > oh_q OR val > oh_v OR (qs = oh_q AND val <> oh_v) OR (qs < oh_q AND val >= oh_v)) THEN
            RAISE EXCEPTION 'HELD: STOCK_REVERSAL_REVALUE_HELD: the pool can no longer absorb this receipt at its own value; a revaluation is K-141'
                USING ERRCODE='55000'; END IF;
    ELSIF dir = 'ISSUE' THEN
        IF qs > at_q OR qs > oh_q THEN
            IF prof.negative_stock_allowed THEN
                RAISE EXCEPTION 'HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)'
                    USING ERRCODE='55000'; END IF;
            RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514';
        END IF;
        IF qs = oh_q THEN val := oh_v;                                         -- the pool empties: the whole remaining value, no residue
        ELSE x := oh_v * qs * 100000000; d := div(x, oh_q);                    -- half-up at 8 places, integer arithmetic
             IF 2 * (x - d * oh_q) >= oh_q THEN d := d + 1; END IF;
             val := d * 0.00000001;                                            -- exact, as above
        END IF;
        IF val <= 0 THEN
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue valued at zero needs the undecided rounding account (K-141)' USING ERRCODE='55000'; END IF;
        IF qs < oh_q AND val >= oh_v THEN                                       -- the precision boundary: units would be left worth zero
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue that would leave units worth zero needs the undecided rounding account (K-141)'
                USING ERRCODE='55000'; END IF;
    END IF;

    -- ---------------------------------------------------------- write: stock account, movement, cost layer, then the journal
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent;
    SELECT l.site_id INTO siteid FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = loc;
    PERFORM set_config('c10.e2_stock_engine', '1', true);
    IF acct IS NULL THEN
        acct := gen_random_uuid();
        INSERT INTO inv.stock_account (id,tenant_id,version,created_at,updated_at,location_id,title_entity_id,external_owner_party_id,item_id,lot_id,
                                       status,custodian_ref,custodian_ref_kind,variant_id)
          VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,NULL,'AVAILABLE',loc,'org.location',NULL)
          ON CONFLICT DO NOTHING;
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
           AND a.variant_id IS NULL AND a.lot_id IS NULL AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    END IF;
    INSERT INTO inv.movement (id,tenant_id,version,created_at,updated_at,occurrence_id,movement_slot,from_account_id,to_account_id,qty,uom_id,
                              original_movement_id,occurred_at)
      VALUES (mid,p_tenant,1,at,at,p_occurrence,p_slot,CASE WHEN dir = 'ISSUE' THEN acct END,CASE WHEN dir = 'RECEIPT' THEN acct END,qs,uom,
              p_original_movement,p_occurred_at);
    INSERT INTO fin.cost_layer (id,tenant_id,version,created_at,updated_at,entity_id,movement_id,qty,base_value,method_version_ref)
      VALUES (lid,p_tenant,1,at,at,ent,mid,qs,val,mref);
    PERFORM set_config('c10.e2_stock_engine', coalesce(flag0, ''), true);

    IF p_original_movement IS NOT NULL THEN
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                                        NULL, ojid);
    ELSE
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                 jsonb_build_array(
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN inv_acct ELSE off_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'DEBIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1'),
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN off_acct ELSE inv_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'CREDIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1')), NULL);
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('movement_id', mid, 'journal_id', jid, 'cost_layer_id', lid, 'stock_account_id', acct, 'qty', trim_scale(qs)::text,
                              'stock_uom_id', uom, 'value', trim_scale(val)::text, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 4. ownership: definer-only, no client EXECUTE
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='inv' AND p.proname = 'guard_e2_stock_engine_insert') OR (n.nspname='api' AND p.proname = '_post_stock_movement') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        END IF;
    END LOOP;
END $$;
