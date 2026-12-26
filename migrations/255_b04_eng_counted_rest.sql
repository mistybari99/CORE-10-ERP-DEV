-- 255 PROVISIONAL NUMBER (card K-204 (6) and (7); lane L1, C10-ENGINE), stacked on 252 to 254. The final number is set on issue #113 by the Integrator.
-- What a settled count already saw, the two ways that 231 left HELD: goods that were made and written down after the count, and a delivery that is taken back after it.
-- Sources: Center K-204 (6)(7), K-194 (5)(6), K-183 (9), K-174, K-160; H-20.3 (never relaxed), H-21.5 (reversal by link only), H-21.34 (an integrity control, so no option).
--
-- (6) MADE GOODS. A yield (C-037) dated before a settled count of its goods was HELD, and the materials stayed in the order for good. Now, as a delivery since 231:
--     * every line comes in whole on its own day, at the value of the materials (Dr INVENTORY / Cr WORK_IN_PROGRESS). The same quantity goes out at the first settled count of the
--       same goods at that place, to STOCK_COUNT_DIFFERENCE, at the average of the stock: the count had put it there. The quantity stays what was counted, the order is finished.
--     * always with another person's approval of exactly this yield (the route C-037 has already), also when the recipe was followed. Its paper names the lines, the goods and the moment
--       of the count (counted_before); a count that is settled later asks for a new approval. Whoever handled the materials is not that person, as before.
--     * "recipe_followed" keeps its meaning; the plan says beside it whether somebody has to agree (needs_approval), and the page that asks reads that.
--     * goods in a lot that is new with this yield, or at a place where they were never counted, come in as always.
-- (7) A DELIVERY TAKEN BACK. C-210 on a line of a delivery that is older than a settled count was HELD, both for a delivery recorded as in 231 and for every ordinary one: nobody could put
--     right a wrong price or a delivery that never was. Now the same command does it, line by line as it always did, and no quantity changes:
--     * in one entry, dated now, the same quantity is first put on the books as found by the count (Dr INVENTORY / Cr STOCK_COUNT_DIFFERENCE), then the delivery goes back by its
--       linked reversal, at the value it came with (Dr GOODS_RECEIVED_NOT_INVOICED / Cr INVENTORY). The shelf is never below the count, also when everything was sold since.
--     * what the counted goods are worth: the average of the stock without this delivery. When the stock does not bear that, the value of the delivery itself: then the stock keeps its value
--       and the price lands on the count difference. Entered again with the right price, the delivery follows 231 and the count difference takes the new price back.
--     * the request names the moment of the count (counted_at, new, only here), so whoever approves reads it. Without it, or after another count: HELD, and the answer says the moment.
--     * the review, the right, the one reversal per movement, the evidence and the audit are those of C-210; no new command, right, number or table.
-- WHAT STAYS HELD: the way out of a counted line alone; a yield taken back (C-323) after a count, because a second yield may not be dated before that; an issue, waste, an opening, a
--   transfer or a transformation of before a count; a movement into a period that was reported; a delivery that a supplier's bill is matched with (143: it goes back through a return).
-- THE ENGINE takes the new ways only by name: 'mfg.yield_counted:n' only for exactly the line 'mfg.yield_output_line:n' of the same entry, and the reversal of a counted line only
--   when 'inv.reversal_counted' put the same quantity on the same stock in the same entry.
-- K-3: replaces seven functions, all checked by hash first; signature, owner and ACL stay. No table, column, right, action or role.
-- Lock order: as before; C-210 takes the lock of the pool after the adoption and before its entry, as C-037 does.
-- Synthetic only. Renumbering: the file name and the '255' in the comments and messages. Tests: tests/b04-eng-counted-rest-postgres.mjs (receipt key b04_cr_postgres).

DO $check$ DECLARE r record; BEGIN
    IF to_regprocedure('api._stock_first_count(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('api._lines_counted_before(uuid,uuid,jsonb,timestamptz)') IS NULL
       OR to_regprocedure('api._stock_pool_totals(uuid,uuid,uuid,uuid,uuid)') IS NULL OR to_regprocedure('api._lock_stock_pools(uuid,uuid,uuid,uuid,uuid[])') IS NULL THEN
        RAISE EXCEPTION '255 requires 159, 160 and 231' USING ERRCODE='55000'; END IF;
    FOR r IN SELECT * FROM (VALUES
        ('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)', '5677251c9430210e73d6c46f9e50f8c2bf69f1fe6ee3b851205e65f615e4f5af'),
        ('api._record_yield_plan(uuid,jsonb,timestamptz)', 'e1e6ac868627f86491ee761627da77495f15950efe6022f2428c83f15f72163e'),
        ('api.record_yield(text,uuid,jsonb,text)', '5b9964ef668e6b2b607cae3db7c144d3708b4bcb6f362217c4b57bda6dfb9810'),
        ('api.reverse_stock_movement(text,uuid,jsonb,text)', 'b187526b44261f66e2070f29c1415e340f08117d7a6160258cb81c567397224b'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', '42cb05ccacc82972f3e37b13aa7037c35cd88b2d612311550d6143f524d5dd99'),
        ('api._ui_production_refusal(uuid,text,jsonb,text)', '4c25283a08ecf2c4273977f62018b71e2c478c022e2cb0281d48695df7d959c1'),
        ('api._ui_counted_before(uuid,text,jsonb)', '33b8ee20402cb60b2915f54bca97154263be1f141204a7e087713865fcd9ff6b')) v(sig, h) LOOP
        IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.h THEN
            RAISE EXCEPTION '255 base differs from the reviewed body of %', r.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- the engine: 231's body; made goods the way of a delivery, and a delivery taken back beside its counted goods
CREATE OR REPLACE FUNCTION api._post_stock_movement(p_tenant uuid, p_occurrence uuid, p_slot text, p_policy_version uuid, p_occurred_at timestamptz,
                                         p_request jsonb, p_original_movement uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e2_stock_engine', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        mk uuid; r jsonb := p_request; dir text; ent uuid; biz uuid; loc uuid; itm uuid; uom uuid; inv_acct uuid; off_acct uuid; mref uuid;
        q numeric; qs numeric; val numeric; cur text; siteid uuid; prof mdm.business_item_profile; cv record; x numeric; d numeric;
        old record; orig record; acct uuid; mid uuid := gen_random_uuid(); lid uuid := gen_random_uuid(); jid uuid; at timestamptz;
        oh_q numeric; oh_v numeric; at_q numeric; last_at timestamptz; n_mv bigint; n_cl bigint;
        accts uuid[]; last_mv uuid; last_mvat timestamptz; pool_acct uuid; ojid uuid; psite uuid;
        digest char(64); known boolean; in_force boolean; pool_mref uuid; lot uuid; trk record; seen boolean; orig_at timestamptz; line_back boolean := false;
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
           OR (r ? 'counted' AND (r->'counted' IS DISTINCT FROM 'true'::jsonb OR p_slot COLLATE "C" !~ CASE r->>'direction' WHEN 'RECEIPT' THEN '^(pur[.]receipt_line|mfg[.]yield_output_line):' ELSE '^(pur[.]receipt_counted|mfg[.]yield_counted):' END))
           OR (r ? 'lot_id' AND coalesce(r->>'lot_id', '') COLLATE "C" !~ uuid_re)
           OR EXISTS (SELECT FROM jsonb_object_keys(r) k WHERE k NOT IN ('direction','entity_id','business_id','location_id','item_id','qty','uom_id',
                      'inventory_account_id','offset_account_id','method_version_ref','value','lot_id','counted')) THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
        dir := r->>'direction'; ent := (r->>'entity_id')::uuid; biz := (r->>'business_id')::uuid; loc := (r->>'location_id')::uuid;
        itm := (r->>'item_id')::uuid; uom := (r->>'uom_id')::uuid; inv_acct := (r->>'inventory_account_id')::uuid;
        off_acct := (r->>'offset_account_id')::uuid; mref := (r->>'method_version_ref')::uuid; q := (r->>'qty')::numeric;
        lot := (r->>'lot_id')::uuid;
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
    -- lock order, always: the effect slot, then the item's profile (shared), then the valuation pool
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement:'||p_tenant::text||':'||p_occurrence::text||':'||p_slot, 0));

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any master-data check
    -- K-143 (a): the canonical request as it was entered (decimals trimmed, uuids and instants normalized) is stored as a digest with the
    -- movement; a retry is that request or it is refused. Nothing is converted or derived again, so no conversion or clock can change it.
    digest := api._payload_hash(jsonb_build_object('contract', 'e2.stock-request.v1', 'policy_version_id', p_policy_version,
        'occurred_at', api._instant(p_occurred_at), 'reversal_of', p_original_movement,
        'request', CASE WHEN p_request IS NOT NULL THEN jsonb_build_object('direction', dir, 'entity_id', ent, 'business_id', biz, 'location_id', loc,
            'item_id', itm, 'qty', trim_scale(q)::text, 'uom_id', uom, 'inventory_account_id', inv_acct, 'offset_account_id', off_acct,
            'method_version_ref', mref, 'value', CASE WHEN dir = 'RECEIPT' THEN trim_scale((r->>'value')::numeric)::text END)
            || CASE WHEN lot IS NOT NULL THEN jsonb_build_object('lot_id', lot) ELSE '{}'::jsonb END || CASE WHEN r ? 'counted' THEN '{"counted": true}'::jsonb ELSE '{}'::jsonb END END));
    SELECT m.id, m.qty, m.uom_id, m.request_digest, a.id AS acct, a.title_entity_id, c.id AS layer, c.base_value INTO old
      FROM inv.movement m
      JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
      JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
     WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.movement_slot = p_slot;
    IF FOUND THEN
        IF old.request_digest <> digest THEN RAISE EXCEPTION 'stock_effect_slot_conflict' USING ERRCODE='23505'; END IF;
        SELECT j.id INTO jid FROM fin.journal j
         WHERE j.tenant_id = p_tenant AND j.entity_id = old.title_entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||p_slot;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('movement_id', old.id, 'journal_id', jid, 'cost_layer_id', old.layer, 'stock_account_id', old.acct,
                                  'qty', trim_scale(old.qty)::text, 'stock_uom_id', old.uom_id, 'value', trim_scale(old.base_value)::text, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the basis: given, or mirrored from the original movement
    IF p_original_movement IS NOT NULL THEN
        SELECT m.id, m.from_account_id, m.to_account_id, m.qty, m.uom_id, m.original_movement_id, m.occurrence_id, m.movement_slot, m.occurred_at,
               a.location_id, a.title_entity_id, a.item_id, a.lot_id, c.base_value, c.method_version_ref, s.business_id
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
        orig_at := orig.occurred_at; line_back := starts_with(orig.movement_slot, 'pur.receipt_line:'); lot := orig.lot_id;                                                    -- the same goods, so the same lot (166)
        qs := orig.qty; val := orig.base_value; mref := orig.method_version_ref;
        SELECT j.id INTO ojid FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = orig.occurrence_id
           AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:'||orig.movement_slot;
        IF ojid IS NULL THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.account_id INTO inv_acct FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = ojid
           AND CASE WHEN dir = 'ISSUE' THEN x.debit_base ELSE x.credit_base END > 0 LIMIT 1;        -- the original's inventory account
        SELECT l.site_id INTO siteid FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = loc;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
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
        siteid := cv.site_id;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
        -- 194 (K-171 (2)): goods of an item set aside may still leave as waste and be corrected after a count, both with another person's approval
        prof := api._stock_profile_at(p_tenant, biz, itm, p_occurred_at, p_slot = 'inv.disposition' OR starts_with(p_slot, 'inv.count_discrepancy:')
                                       OR starts_with(p_slot, 'inv.transfer_event_line:')         -- 224: goods that were on the way may still arrive or come back
                                       OR p_slot = 'inv.reversal_counted');                       -- 255: the counted goods of a delivery that is taken back stay
        IF NOT prof.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514'; END IF;
        -- 166: how the item is tracked is, like its cost scope, a property of all its stock here, so the newest revision decides
        SELECT * INTO trk FROM api._stock_tracking(p_tenant, biz, itm);
        IF trk.tracking_mode = 'LOT' THEN
            IF lot IS NULL THEN
                RAISE EXCEPTION 'HELD: STOCK_LOT_REQUIRED: this business keeps the item by lot and the movement names none; re-entry the lot member of that command' USING ERRCODE='55000'; END IF;
            IF NOT EXISTS (SELECT FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = lot AND g.item_id = itm) THEN
                RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        ELSIF lot IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
        IF prof.valuation_method <> 'MOVING_AVERAGE' THEN
            RAISE EXCEPTION 'HELD: STOCK_VALUATION_HELD: only the approved moving average is built (Q-077)' USING ERRCODE='55000'; END IF;
        -- decided under the pool lock below: a pool that holds units goes on with its own version after that version's end
        SELECT true, rd.effective_to IS NULL OR rd.effective_to > p_occurred_at INTO known, in_force FROM pol.registered_definition rd
         WHERE rd.tenant_id = p_tenant AND rd.id = mref AND rd.family_key = 'method_version_ref' AND rd.effective_from <= p_occurred_at;
        IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = inv_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                       AND a.account_kind = 'ASSET')
           OR NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = off_acct AND a.entity_id = ent AND a.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514'; END IF;
        IF dir = 'RECEIPT' THEN val := (r->>'value')::numeric; END IF;
    END IF;

    -- ---------------------------------------------------------- the valuation pool, under its lock
    -- K-147 / K-148: one pool per site (default), or one pool for the business when the item's profile in this business says so
    psite := api._stock_pool_site(p_tenant, biz, itm, siteid);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:'||p_tenant::text||':'||ent::text||':'||biz::text||':'||itm::text||coalesce(':'||psite::text, ''), 0));
    -- a movement and its reversal always share one pool, so the pool lock alone decides which of two reversals is first
    IF p_original_movement IS NOT NULL
       AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.original_movement_id = p_original_movement) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- the pool's stock accounts (every location of the business), and the one physically here, which an outbound movement may never exceed
    SELECT coalesce(array_agg(a.id), '{}') INTO accts
      FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
      JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = ent AND a.item_id = itm AND s.business_id = biz AND (psite IS NULL OR s.id = psite);
    SELECT a.id INTO acct FROM inv.stock_account a
     WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
       AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    -- quantity and value of the pool, and the quantity at this location, in one read over the movements of those accounts only. last_at, the
    -- latest business date the pool holds, leaves out a movement and its reversal when both stand in one fiscal period: together they moved
    -- nothing in any period, so a movement dated by mistake into a later period no longer holds the pool once it is reversed there. A pair
    -- across two periods counts: each period's end carries one half of it
    WITH mv AS (SELECT i.id, i.qty, i.occurred_at, i.created_at, i.original_movement_id, i.to_account_id AS account_id, true AS inbound
                  FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
                UNION ALL
                SELECT o.id, o.qty, o.occurred_at, o.created_at, o.original_movement_id, o.from_account_id, false
                  FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts))
    SELECT count(*), count(c.id), coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END), 0),
           coalesce(sum(CASE WHEN m.inbound THEN c.base_value ELSE -c.base_value END), 0),
           max(m.occurred_at) FILTER (WHERE coalesce(rv.id, og.id) IS NULL OR NOT EXISTS (
               SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
                  AND (m.occurred_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on
                  AND (coalesce(rv.occurred_at, og.occurred_at) AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on)),
           coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END) FILTER (WHERE m.account_id = acct), 0),
           (array_agg(m.id ORDER BY m.created_at DESC))[1], max(m.created_at), (array_agg(c.method_version_ref ORDER BY m.created_at DESC))[1]
      INTO n_mv, n_cl, oh_q, oh_v, last_at, at_q, last_mv, last_mvat, pool_mref
      FROM mv m
      LEFT JOIN mv rv ON rv.original_movement_id = m.id
      LEFT JOIN mv og ON og.id = m.original_movement_id
      LEFT JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = m.id;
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
    IF n_mv <> n_cl THEN RAISE EXCEPTION 'stock_pool_inconsistent' USING ERRCODE='55000'; END IF;       -- a movement without its cost layer: never written
    -- the method version: a pool starts, and starts again once empty, on a version in force; while it holds units it goes on with its own
    -- version, also after that version's end (the rule that valued the units does not change); another version is a revaluation
    IF p_request IS NOT NULL AND NOT (coalesce(in_force, false) OR (coalesce(known, false) AND oh_q > 0 AND pool_mref = mref)) THEN
        RAISE EXCEPTION 'stock_method_not_in_force' USING ERRCODE='23514'; END IF;
    IF oh_q > 0 AND pool_mref <> mref THEN
        RAISE EXCEPTION 'HELD: STOCK_METHOD_CHANGE_HELD: the pool holds movements valued under another method version; a change of valuation method needs its own revaluation card'
            USING ERRCODE='55000'; END IF;
    -- valued in commit order (perpetual moving average); a movement dated in an earlier fiscal period than the pool's latest movement is held,
    -- because it would change the valuation that period already reports
    IF last_at IS NOT NULL AND last_at > p_occurred_at AND EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
           AND (last_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on AND (p_occurred_at AT TIME ZONE 'UTC')::date < f.starts_on) THEN
        RAISE EXCEPTION 'HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)'
            USING ERRCODE='55000'; END IF;
    -- 219 (K-183 (9)), 231 (K-194 (5)(6)): whatever is dated up to the moment of a settled count was already seen by that count, in or out, and the
    -- difference of an older count was seen by the newer one; what is older than such a count is not taken back after it. Only the goods of a whole
    -- sale come back with a reversal: they are back today. A delivery that says it was counted ('counted') is taken in, and goes out again at once.
    -- 255 (K-204 (6)(7)): goods that were made, the same way as a delivery. And a line of a delivery is taken back when, in the same entry, the same quantity
    -- was put on the same stock as counted before it ('inv.reversal_counted'): the quantity stays what was counted.
    seen := api._stock_counted_after(p_tenant, acct, coalesce(orig_at, p_occurred_at));
    IF p_request IS NOT NULL AND r ? 'counted' THEN
        IF NOT seen OR (dir = 'ISSUE' AND NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.to_account_id = acct AND m.qty = qs
                AND m.movement_slot = replace(replace(split_part(p_slot, ':', 1), 'receipt_counted', 'receipt_line'), 'yield_counted', 'yield_output_line') || ':' || split_part(p_slot, ':', 2))) THEN
            RAISE EXCEPTION 'stock_counted_line_invalid' USING ERRCODE='23514'; END IF;
    ELSIF seen AND NOT (p_original_movement IS NOT NULL AND (starts_with(p_slot, 'com.order_cancellation:')
            OR (dir = 'ISSUE' AND line_back AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence
                   AND m.movement_slot = 'inv.reversal_counted' AND m.to_account_id = acct AND m.qty = qs)))) THEN
        RAISE EXCEPTION 'HELD: STOCK_BEFORE_COUNT_HELD: these goods were counted at this place after that date and the books already stand on that count; re-entry a new count, which corrects the books'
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
    PERFORM set_config('c10.e2_stock_engine', '1', true);
    IF acct IS NULL THEN
        acct := gen_random_uuid();
        INSERT INTO inv.stock_account (id,tenant_id,version,created_at,updated_at,location_id,title_entity_id,external_owner_party_id,item_id,lot_id,
                                       status,custodian_ref,custodian_ref_kind,variant_id)
          VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,lot,'AVAILABLE',loc,'org.location',NULL)
          ON CONFLICT DO NOTHING;
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
           AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    END IF;
    INSERT INTO inv.movement (id,tenant_id,version,created_at,updated_at,occurrence_id,movement_slot,from_account_id,to_account_id,qty,uom_id,
                              original_movement_id,occurred_at,request_digest)
      VALUES (mid,p_tenant,1,at,at,p_occurrence,p_slot,CASE WHEN dir = 'ISSUE' THEN acct END,CASE WHEN dir = 'RECEIPT' THEN acct END,qs,uom,
              p_original_movement,p_occurred_at,digest);
    INSERT INTO fin.cost_layer (id,tenant_id,version,created_at,updated_at,entity_id,movement_id,qty,base_value,method_version_ref)
      VALUES (lid,p_tenant,1,at,at,ent,mid,qs,val,mref);
    PERFORM set_config('c10.e2_stock_engine', coalesce(flag0, ''), true);

    -- after the movement: the journal engine takes the slot of a stock movement only for a movement that is there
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

-- ---------------------------------------------------------------- a yield whose goods were counted already: worked out
CREATE OR REPLACE FUNCTION api._record_yield_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; wo mfg.work_order; act timestamptz; no text; cur text; wip numeric; used jsonb; lots jsonb; good numeric := 0; bad numeric := 0; tol numeric;
        base_out numeric; l jsonb; b jsonb; n int := 0; outs jsonb := '[]'::jsonb; wast jsonb := '[]'::jsonb; prof mdm.business_item_profile; mode text; dated boolean; dayt date;
        mrefs uuid[]; inv_a uuid; waste_a uuid; upto numeric := 0; val numeric; sum_val numeric := 0; off boolean; content jsonb; cnt jsonb := '[]'::jsonb;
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
    -- 255 (K-204 (6)): goods of this yield that a settled count already saw. The count put them on the books, so another person agrees, and the paper names them
    IF good > 0 THEN cnt := api._lines_counted_before(p_tenant, wo.entity_id, outs, act); END IF;
    -- what a second person approves: this order with exactly these materials, these goods, this paper and this day
    content := jsonb_build_object('action', 'RecordYield', 'contract', 'c37.record-yield.synthetic.r1', 'tenant_id', p_tenant, 'work_order_id', wo.id, 'site_id', wo.site_id, 'bom_id', wo.bom_version_ref,
        'evidence_id', q->>'evidence_id', 'actual_at', q->'actual_at', 'currency', cur, 'value', trim_scale(wip)::text, 'output_lines', outs, 'waste_lines', wast, 'materials', used,
        'recipe_output', trim_scale(base_out)::text, 'output_qty', trim_scale(good)::text, 'waste_qty', trim_scale(bad)::text, 'recipe_followed', NOT off)
        || CASE WHEN jsonb_array_length(cnt) > 0 THEN jsonb_build_object('counted_before', cnt) ELSE '{}'::jsonb END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('needs_approval', off OR jsonb_array_length(cnt) > 0, 'tolerance_percent', trim_scale(tol)::text, 'sheet_no', no, 'act', api._instant(act), 'input_lots', lots, 'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'waste_account_id', waste_a,
        'effect_digest', api._payload_hash(content));
END $$;

-- ---------------------------------------------------------------- C-037 RecordYield: in whole, and the same quantity back to the count difference
CREATE OR REPLACE FUNCTION api.record_yield(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        wo mfg.work_order; act timestamptz; plan jsonb; root uuid; ap record; e record; pv uuid; reqid uuid; ceil text; enf uuid; pk record; ln jsonb; lid uuid; out jsonb; loss uuid; made jsonb := '[]'::jsonb; n int := 0; edges int;
        mids uuid[] := '{}'; jids uuid[] := '{}'; cmids uuid[] := '{}'; cjids uuid[] := '{}'; cb jsonb; act2 timestamptz; good numeric; st text; msg text; det text; hin text;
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
    IF NOT (plan->>'needs_approval')::boolean THEN
        IF (plan->>'value')::numeric > 0 THEN pv := api._production_policy(p_tenant, 'RecordYield', at); END IF;
    ELSE
        -- another person's approval of exactly this yield, and not of somebody who handled its materials
        root := mdm._tenant_root(p_tenant);
        SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'RecordYield', w.actor_id, plan->>'currency', plan->>'effect_digest');
        IF ap.request_id IS NULL AND plan ? 'counted_before' THEN
            RAISE EXCEPTION 'HELD: YIELD_APPROVAL_HELD: goods of this yield were counted after its date and the books already hold them; re-entry an approval of exactly this yield by another person (056 route), which takes the count difference back by the same quantity; its amount is the highest value it covers'
                USING ERRCODE='55000', DETAIL=(SELECT string_agg(x->>'line_no', ',' ORDER BY o) FROM jsonb_array_elements(plan->'counted_before') WITH ORDINALITY t(x, o)); END IF;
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
            n := n + 1; lid := NULL; cb := (SELECT z FROM jsonb_array_elements(plan->'counted_before') z WHERE (z->>'line_no')::int = n);
            IF ln ? 'lot_code' THEN
                lid := api._made_lot(p_tenant, wo.output_item_id, ln->>'lot_code', (ln->>'expiry_date')::date, act);
                made := made || jsonb_build_array(jsonb_build_object('line_no', n, 'line_key', ln->>'line_key', 'lot_id', lid, 'uom_id', ln->>'base_uom_id', 'qty', ln->>'base_qty'));
            END IF;
            out := api._post_stock_movement(p_tenant, occ, 'mfg.yield_output_line:' || n, pv, act,
                     jsonb_build_object('direction', 'RECEIPT', 'entity_id', wo.entity_id, 'business_id', wo.business_id, 'location_id', ln->>'location_id', 'item_id', wo.output_item_id, 'qty', ln->>'base_qty',
                        'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id', 'offset_account_id', wo.wip_account_id, 'method_version_ref', plan->>'method_version_ref',
                        'value', ln->>'value') || CASE WHEN lid IS NOT NULL THEN jsonb_build_object('lot_id', lid) ELSE '{}'::jsonb END
                        || CASE WHEN cb IS NOT NULL THEN '{"counted": true}'::jsonb ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
            INSERT INTO mfg.yield_output_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,serial_ids,source_line_id,location_id,source_line_id_kind,base_qty,value,movement_id)
              VALUES (gen_random_uuid(),p_tenant,rid,n,ln->>'line_key',wo.output_item_id,(ln->>'qty')::numeric,(ln->>'uom_id')::uuid,lid,NULL,NULL,(ln->>'location_id')::uuid,NULL,
                      (ln->>'base_qty')::numeric,(ln->>'value')::numeric,(out->>'movement_id')::uuid);
            IF cb IS NOT NULL THEN                               -- 255: the count put these goods on the books already: the same quantity goes back to the count difference, at that count
                act2 := timestamptz 'epoch' + (cb->>'counted_at')::bigint * interval '1 microsecond';
                out := api._post_stock_movement(p_tenant, occ, 'mfg.yield_counted:' || n, pv, act2,
                         jsonb_build_object('direction', 'ISSUE', 'entity_id', wo.entity_id, 'business_id', wo.business_id, 'location_id', ln->>'location_id', 'item_id', wo.output_item_id, 'qty', ln->>'base_qty',
                            'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id', 'offset_account_id', api._account_role_at(p_tenant, wo.entity_id, wo.business_id, 'STOCK_COUNT_DIFFERENCE', act2),
                            'method_version_ref', plan->>'method_version_ref', 'counted', true) || CASE WHEN lid IS NOT NULL THEN jsonb_build_object('lot_id', lid) ELSE '{}'::jsonb END, NULL);
                PERFORM api._aud_context(p_tenant);
                cmids := cmids || (out->>'movement_id')::uuid; cjids := cjids || (out->>'journal_id')::uuid;
            END IF;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    edges := api._link_lots(p_tenant, occ, plan->'input_lots', made, act, (q->>'evidence_id')::uuid, 'YIELD');
    UPDATE mfg.work_order o SET state = 'COMPLETED', version = o.version + 1, updated_at = greatest(at, o.updated_at) WHERE o.tenant_id = p_tenant AND o.id = wo.id;
    res := jsonb_build_object('yield_id', rid, 'state', 'COMPLETED', 'work_order_id', wo.id, 'site_id', wo.site_id, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'value', plan->>'value',
             'currency', plan->>'currency', 'output_qty', plan->>'output_qty', 'waste_qty', plan->>'waste_qty', 'recipe_followed', plan->'recipe_followed', 'tolerance_percent', plan->'tolerance_percent', 'lot_links', edges, 'effect_digest', plan->>'effect_digest',
             'policy_version_id', pv, 'approval_request_id', reqid, 'approved_ceiling', ceil, 'enforcement_id', enf)
           || CASE WHEN plan ? 'counted_before' THEN jsonb_build_object('counted_before', plan->'counted_before', 'count_movement_ids', to_jsonb(cmids), 'count_journal_ids', to_jsonb(cjids)) ELSE '{}'::jsonb END;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordYield',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c37.record-yield.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordYield', 'mfg.yield', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- C-210 ReverseStockMovement: a line of a delivery that a count already saw
CREATE OR REPLACE FUNCTION api.reverse_stock_movement(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; ok boolean; h char(64); dg char(64); root uuid; w record;
        d pol.review_decision; r pol.action_request; pv uuid; prior ops.command_receipt; m record; a record; at timestamptz; s bigint; out jsonb;
        cnt timestamptz; named timestamptz; tot record; val numeric; mid uuid; occ uuid := gen_random_uuid(); vid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
          AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(q) k WHERE k <> 'counted_at') = ARRAY['evidence_id','movement_id','reason','review_id']
          AND ops._s4_uuid(q->'movement_id') AND ops._s4_uuid(q->'evidence_id') AND ops._s4_uuid(q->'review_id')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
    -- 255 (K-204 (7)): the moment of the count that saw this delivery, when there is one: whoever approves reads it
    IF q ? 'counted_at' THEN
        named := api._production_moment(q->'counted_at');
        IF named IS NULL THEN RAISE EXCEPTION 'reverse_stock_movement_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    -- the 088 hold, word for word: while the K-1 row is HELD, and outside a live synthetic isolation context
    IF NOT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'ReverseStockMovement' AND g.state = 'SUPPORTED')
       OR sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_SOURCE_NOT_ADMITTED: ReverseStockMovement moves, reserves, issues or reverses stock and no stock can exist: no stock movement producer is admitted (opening import C22 is HELD; RecordReceiptEvidence is HELD in B04-S7) and the INV_MOVEMENT / INV_RESERVATION effect kinds are not opened on 058; re-entry the first admitted stock movement producer with its INV effect kind K-3 handover on 058, and the Q-2(i) native journal route for any FIN effect (MC04 combined ruling 2026-12-11)' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReverseStockMovement', 'tenant_id', p_tenant, 'request', q));
    dg := api._payload_hash(q - 'review_id');
    mid := (q->>'movement_id')::uuid;
    -- authority at the tenant root, before any read (no existence oracle)
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ReverseStockMovement');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReverseStockMovement');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement_reversal.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReverseStockMovement', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'movement_reversal_id')::uuid, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE x.tenant_id = p_tenant AND x.subject_table = 'inv.movement_reversal'
               AND x.subject_id = (prior.result_projection->>'movement_reversal_id')::uuid AND x.action_key = 'ReverseStockMovement'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the review: an APPROVE of a ReverseStockMovement request at the tenant root; a spent approval reads as spent
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = (q->>'review_id')::uuid AND x.decision = 'APPROVE';
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id;
    IF r.id IS NULL OR r.action_key <> 'ReverseStockMovement' OR r.scope_id <> root THEN RAISE EXCEPTION 'stock_reversal_review_invalid' USING ERRCODE='23514'; END IF;
    IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    SELECT coalesce(g.policy_version_id, g.default_route_id) INTO pv FROM pol.approval_stage_assignment g WHERE g.tenant_id = p_tenant AND g.id = d.stage_assignment_id;
    -- the movement, its source, the evidence
    SELECT x.id, o.origin_namespace, x.movement_slot, x.occurred_at, x.qty, x.uom_id, x.occurrence_id, y.id AS acct, y.title_entity_id, y.item_id, y.lot_id, y.location_id, l.site_id, z.business_id, c.base_value, c.method_version_ref INTO m
      FROM inv.movement x JOIN ops.occurrence o ON o.tenant_id = x.tenant_id AND o.id = x.occurrence_id
      JOIN inv.stock_account y ON y.tenant_id = x.tenant_id AND y.id = coalesce(x.to_account_id, x.from_account_id) JOIN fin.cost_layer c ON c.tenant_id = x.tenant_id AND c.movement_id = x.id
      JOIN org.location l ON l.tenant_id = y.tenant_id AND l.id = y.location_id JOIN org.site z ON z.tenant_id = l.tenant_id AND z.id = l.site_id
     WHERE x.tenant_id = p_tenant AND x.id = mid;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_movement_unknown' USING ERRCODE='23503'; END IF;
    IF m.origin_namespace = 'inv.movement_reversal' THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
    IF m.origin_namespace <> ALL (api._reversible_stock_sources()) THEN
        RAISE EXCEPTION 'HELD: STOCK_REVERSAL_SOURCE_HELD: the movement belongs to a document whose own card has not admitted its reversal; re-entry that card (E4, E5, E6)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM ops.evidence_artifact x WHERE x.tenant_id = p_tenant AND x.id = (q->>'evidence_id')::uuid) THEN
        RAISE EXCEPTION 'stock_reversal_evidence_unknown' USING ERRCODE='23503'; END IF;
    -- one reversal per movement, decided here first, so that the second of two callers reads it as such (the engine checks it again)
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement_reversal:' || p_tenant::text || ':' || mid::text, 0));
    IF EXISTS (SELECT FROM inv.movement x WHERE x.tenant_id = p_tenant AND x.original_movement_id = mid) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- the adoption: the requester only, the exact approved payload, the whole quorum, inside the window, once
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'ReverseStockMovement', r.version, r.payload_hash::text, dg, ARRAY[vid],
        jsonb_build_object('movement_reversal_id', vid, 'movement_id', mid, 'request_hash', h, 'effect_digest', dg)
          || CASE WHEN named IS NOT NULL THEN jsonb_build_object('counted_at', api._instant(named)) ELSE '{}'::jsonb END, p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    -- 255: a line of a delivery whose goods a settled count already saw. The delivery goes back whole and what was counted stays: the same quantity is put on the
    -- books as found by the count. The approval names the count; a count that is settled after the approval asks for a new one. Decided under the lock of the pool
    IF starts_with(m.movement_slot, 'pur.receipt_line:') THEN
        PERFORM api._lock_stock_pools(p_tenant, m.title_entity_id, m.business_id, m.site_id, ARRAY[m.item_id]);
        cnt := api._stock_first_count(p_tenant, m.acct, m.occurred_at);
    END IF;
    IF cnt IS NULL AND named IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_not_counted' USING ERRCODE='23514'; END IF;
    IF cnt IS NOT NULL AND cnt IS DISTINCT FROM named THEN
        RAISE EXCEPTION 'HELD: STOCK_BEFORE_COUNT_HELD: these goods were counted at this place after that date and the books already stand on that count; re-entry a request that names the count (counted_at), approved by another person: the delivery goes back and the counted quantity stays'
            USING ERRCODE='55000', DETAIL=to_char(cnt AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'); END IF;
    IF cnt IS NOT NULL THEN
        -- what they are worth: the average of the stock without this delivery, half-up at 8 places. When the stock does not bear that (all of it used, or worth less
        -- than the delivery), the value of the delivery itself: then the stock keeps its value and the count difference carries the price
        SELECT * INTO tot FROM api._stock_pool_totals(p_tenant, m.title_entity_id, m.business_id, m.item_id, m.site_id);
        val := m.base_value;
        IF tot.qty > m.qty AND tot.value > m.base_value THEN
            val := trim_scale(div(2 * (tot.value - m.base_value) * m.qty * 100000000 + (tot.qty - m.qty), 2 * (tot.qty - m.qty)) * 0.00000001);
            IF val <= 0 THEN val := m.base_value; END IF;
        END IF;
    END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.movement_reversal',mid::text,h,w.actor_id,at,at,'RECORDED');
    IF cnt IS NOT NULL THEN                                      -- first the counted goods, then the delivery out: the shelf never holds less than was counted
        out := api._post_stock_movement(p_tenant, occ, 'inv.reversal_counted', pv, at,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', m.title_entity_id, 'business_id', m.business_id, 'location_id', m.location_id, 'item_id', m.item_id, 'qty', trim_scale(m.qty)::text, 'uom_id', m.uom_id,
                    'inventory_account_id', (SELECT x.account_id FROM fin.journal j JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id AND x.debit_base > 0
                                              WHERE j.tenant_id = p_tenant AND j.entity_id = m.title_entity_id AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:' || m.movement_slot LIMIT 1),
                    'offset_account_id', api._account_role_at(p_tenant, m.title_entity_id, m.business_id, 'STOCK_COUNT_DIFFERENCE', at), 'method_version_ref', m.method_version_ref, 'value', trim_scale(val)::text)
                 || CASE WHEN m.lot_id IS NOT NULL THEN jsonb_build_object('lot_id', m.lot_id) ELSE '{}'::jsonb END, NULL);
        PERFORM api._aud_context(p_tenant);
    END IF;
    out := api._post_stock_movement(p_tenant, occ, 'reversal', pv, at, NULL, mid);
    PERFORM api._aud_context(p_tenant);
    INSERT INTO inv.movement_reversal (id,tenant_id,occurrence_id,version,created_at,state,movement_id,reason,evidence_id,review_id)
      VALUES (vid,p_tenant,occ,1,at,'REVERSED',mid,q->>'reason',(q->>'evidence_id')::uuid,d.id);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReverseStockMovement', 'inv.movement_reversal', vid, h);
    RETURN QUERY SELECT vid, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- the page that asks: a yield needs an approval also when its goods were counted; the reader sees which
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordYield','ReverseYield','TransformLot','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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
        -- within the order the command asks for no approval, so none is opened, unless a settled count already saw the goods (231)
        IF jsonb_array_length(plan->'above_order') = 0 AND NOT plan ? 'counted_before' THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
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
    ELSIF p_action = 'ReverseOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is taken back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reversal_plan(p_tenant, api._expense_reversal_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'SettleTransfer' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods that did not arrive are settled only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- nobody types the amount: it is what these goods are worth in the books, worked out by the engine
        plan := api._transfer_event_plan(p_tenant, api._transfer_request(q, 'SettleTransfer'), q->>'settlement_kind', clock_timestamp());
        PERFORM api._transfer_sheet_once(p_tenant, (plan->>'site_id')::uuid, 'TRANSFER_SETTLE', (plan->>'evidence_id')::uuid, plan->>'sheet_no');
        -- a worth may have eight places and an approval carries six: its amount is the highest value it covers, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ManageCashShift' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a drawer is counted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- of the steps of a drawer only this one has an amount and an approval. The approver reads what differs; what a running drawer began with is not told
        IF q->>'action' IS DISTINCT FROM 'POST_DIFFERENCE' THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        plan := api._cash_difference_plan(p_tenant, api._manage_cash_shift_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
        q := q || jsonb_build_object('count', coalesce(plan->>'count', 'CLOSE'), 'difference', plan->'difference')
               || CASE WHEN plan ? 'count' THEN '{}'::jsonb ELSE jsonb_build_object('counted', plan->'counted', 'expected', plan->'expected') END;
    ELSIF p_action IN ('RecordYield','ReverseYield') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are made only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF p_action = 'RecordYield' THEN
            plan := api._record_yield_plan(p_tenant, api._record_yield_request(q), clock_timestamp());
            PERFORM api._ui_yield_sheet_once(p_tenant, (plan->>'site_id')::uuid, (plan->>'evidence_id')::uuid, plan->>'sheet_no');
            -- nobody is asked to agree to what needs no second person
            IF NOT (plan->>'needs_approval')::boolean THEN RAISE EXCEPTION 'yield_needs_no_approval' USING ERRCODE='23514'; END IF;
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(q)); END IF;
        -- nobody types the amount: it is what the materials are worth in the books. A worth may have eight places and an approval carries six, and it is the highest value covered, so it goes up
        d := plan->>'effect_digest'; amt := trim_scale(ceil((plan->>'value')::numeric * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ReclassifyOperatingExpense' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an expense is moved to another account only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._expense_reclassification_plan(p_tenant, api._expense_reclassification_request(q));
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action = 'TransformLot' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods become other goods only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._transform_lot_plan(p_tenant, api._transform_lot_request(q), clock_timestamp());
        -- nobody types the amount: it is what the goods that go in are worth in the books now, and it goes up to the six places an approval carries
        d := plan->>'effect_digest'; amt := trim_scale(ceil(api._ui_transform_worth(p_tenant, plan) * 1000000) * 0.000001)::text; cur := plan->>'currency';
    ELSIF p_action = 'ReverseTenderAllocation' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a payment is taken off a bill only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the request of the command: it names no review, the server finds it
        IF q ? 'review_id' THEN RAISE EXCEPTION 'allocation_reversal_request_invalid' USING ERRCODE='23514', DETAIL='request: unknown key'; END IF;
        q := api._allocation_reversal_request(q || jsonb_build_object('review_id', '00000000-0000-0000-0000-000000000000')) - 'review_id';
        -- an allocation that does not exist, or of another workspace, is refused in the words of a missing right
        IF NOT EXISTS (SELECT FROM fin.open_item_allocation x WHERE x.tenant_id = p_tenant AND x.id = (q->>'allocation_id')::uuid) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        plan := api._allocation_reversal_plan(p_tenant, q);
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
    ELSIF p_action = 'RecordVerifiedRefund' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a customer''s advance goes back only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the drawer is chosen when the money is given, so the question need not name one
        plan := api._advance_refund_plan(p_tenant, api._cash_refund_request(jsonb_build_object('cash_shift_id', '00000000-0000-0000-0000-000000000000') || q));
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

CREATE OR REPLACE FUNCTION api._ui_production_refusal(p_tenant uuid, p_action text, p_document jsonb, p_digest text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb; oid uuid := (p_document->>'work_order_id')::uuid;
BEGIN
    BEGIN
        IF p_action = 'CancelWorkOrder' THEN
            PERFORM api._require_open_order((SELECT o.state FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = oid));
            RETURN CASE WHEN EXISTS (SELECT FROM api._work_order_inputs(p_tenant, oid) i WHERE i.base_qty <> i.returned_qty OR i.value <> i.returned_value) THEN 'work_order_has_materials' END;
        ELSIF p_action = 'RecordYield' THEN
            plan := api._record_yield_plan(p_tenant, api._record_yield_request(p_document), clock_timestamp());
            PERFORM api._aud_context(p_tenant);
            PERFORM api._ui_yield_sheet_once(p_tenant, (plan->>'site_id')::uuid, (plan->>'evidence_id')::uuid, plan->>'sheet_no');
        ELSE plan := api._reverse_yield_plan(p_tenant, api._reverse_yield_request(p_document)); PERFORM api._aud_context(p_tenant); END IF;
    EXCEPTION WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN
        PERFORM api._aud_context(p_tenant);
        RETURN CASE WHEN SQLERRM LIKE 'HELD: %' THEN btrim(split_part(SQLERRM, ':', 2)) ELSE SQLERRM END; END;
    -- the approval was for exactly the materials that were in the pot then
    RETURN CASE WHEN p_action = 'RecordYield' AND plan->>'effect_digest' <> p_digest AND (plan->>'needs_approval')::boolean THEN 'YIELD_APPROVAL_HELD' END;
END $$;

CREATE OR REPLACE FUNCTION api._ui_counted_before(p_tenant uuid, p_action text, p_document jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb;
BEGIN
    IF p_document IS NULL OR p_action NOT IN ('RecordReceiptEvidence','RecordDirectPurchase','RecordYield') THEN RETURN NULL; END IF;
    BEGIN
        plan := CASE p_action WHEN 'RecordReceiptEvidence' THEN api._goods_receipt_plan(p_tenant, api._goods_receipt_request(p_document), clock_timestamp())
                              WHEN 'RecordYield' THEN api._record_yield_plan(p_tenant, api._record_yield_request(p_document), clock_timestamp())
                              ELSE api._direct_purchase_plan(p_tenant, api._direct_purchase_request(p_document), clock_timestamp()) END;
        PERFORM api._aud_context(p_tenant);
    EXCEPTION WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN
        PERFORM api._aud_context(p_tenant); RETURN NULL; END;
    RETURN (SELECT coalesce(jsonb_agg(l || jsonb_build_object('item_label', i.name, 'counted_at', to_timestamp((l->>'counted_at')::numeric / 1000000)) ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(coalesce(plan->'counted_before', '[]'::jsonb)) WITH ORDINALITY t(l, o)
              JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = (l->>'item_id')::uuid);
END $$;
