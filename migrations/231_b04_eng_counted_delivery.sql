-- 231 (PROVISIONAL file number; the final number is set at the train, H-21.33; card K-194 (5)(6), lane L1, C10-ENGINE): nothing comes into the stock
-- with a date before a settled count, and nothing older than such a count is taken back after it. A supplier's delivery keeps a way of its own.
-- Source: Center K-194 (5) and (6), ruled 2026-12-26 03:10Z; K-183 (9) (219); H-20.3, H-21.34 (an integrity control is never an option).
--
-- The fault: 10 arrive on Monday and nobody writes them down. On Tuesday they are counted and the difference of 10 is posted. On Wednesday the
-- delivery note is entered with Monday's date: the books take the 10 a second time. The same with goods that were made. And a sheet of before the
-- count that is taken back after it: it is dated today, so 219 did not see it, and the books leave the count.
--
-- Rules, all in the engine under the pool's lock, so no command can forget them:
--   * (5) Every movement dated up to the moment of a settled count of the same stock is HELD, in or out (219 held what goes out).
--   * (6) A movement of before a settled count is not taken back after it. Only the goods of a whole sale that come back (slot
--     'com.order_cancellation:') come in as before: they are back today, the count saw them gone.
--   * The delivery of a supplier has to be on the books for the bill. It comes in whole at its own price (inventory against goods received, not
--     invoiced), and in the same command the same quantity goes out again against the count difference, dated at the first settled count that saw the
--     goods. The quantity stays what was counted. The engine takes such a line only when the caller says so ('counted'), and the way out only for
--     exactly the line that came in.
--   * This way always needs an approval of exactly this delivery by another person (the 056 route of C-025, as above the order): the paper names what was
--     counted already and when. Goods bought without an order have their approval; it names the same, and a count that is settled after it asks for a new one.
-- Not here: goods made before a settled count and written down after it have no way of their own (HELD; asked in Center K-204); taking back such a
-- delivery (both halves are HELD).
-- K-3: replaces, each checked by hash first, api._post_stock_movement (224), api._goods_receipt_plan (194), api.record_receipt_evidence (166),
-- api._direct_purchase_plan (195), api.record_direct_purchase (141) and the receipt branch of api.ui_b04_effect_basis (225).
-- New, private: api._stock_first_count, api._lines_counted_before. No table, no column, no right.
-- Renumbering: the file name. Tests: tests/b04-eng-counted-delivery-postgres.mjs (receipt key b04_cd_postgres).

DO $check$ DECLARE r record; BEGIN
    IF to_regprocedure('api._stock_first_count(uuid,uuid,timestamptz)') IS NOT NULL OR to_regprocedure('api._lines_counted_before(uuid,uuid,jsonb,timestamptz)') IS NOT NULL THEN
        RAISE EXCEPTION '231 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    FOR r IN SELECT * FROM (VALUES
        ('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)', 'a67f49ea8bac43f36b8e4d4ffabd79510f438b2a61643fb832c56efb20bf00fb'),
        ('api._goods_receipt_plan(uuid,jsonb,timestamptz)', '7aa8f145f73f58b442308ad2f27ea65dca69bb2c2d90bb54c65b379a1ed942b7'),
        ('api._direct_purchase_plan(uuid,jsonb,timestamptz)', '1d5f8a6187a9c07df268c408caa9bd6df21fd5604fbf1a6a38258fde4f4b1dba'),
        ('api.record_receipt_evidence(text,uuid,jsonb,text)', '8db501640bff84ebd29557db0c87dbceed4bb729c739b2131abfb951dae879ef'),
        ('api.record_direct_purchase(text,uuid,jsonb,text)', '9fb18d50530c6a995e3681c8397e4a4fa449ada59944dda15004756895cd2c3f'),
        ('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)', '9ede5a18f01dcd106136477710de8946410af801dea285d65bd2543fe2e9cb59')) v(sig, h) LOOP
        IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.h THEN
            RAISE EXCEPTION '231 base differs from the reviewed body of %', r.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- the moment of the first settled count of this stock at or after p_at: the count that saw goods which came in at p_at. Settled as 219 reads it.
CREATE FUNCTION api._stock_first_count(p_tenant uuid, p_account uuid, p_at timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE loc uuid; o record;
BEGIN
    SELECT a.location_id INTO loc FROM inv.stock_account a WHERE a.tenant_id = p_tenant AND a.id = p_account;
    FOR o IN SELECT x.id, c.snapshot_at FROM inv.count_session c JOIN inv.count_observation x ON x.tenant_id = p_tenant AND x.parent_id = c.id AND x.account_id = p_account
              WHERE c.tenant_id = p_tenant AND c.location_id = loc AND c.snapshot_at >= p_at ORDER BY c.snapshot_at LOOP
        IF NOT EXISTS (SELECT FROM inv.count_discrepancy d WHERE d.tenant_id = p_tenant AND d.observation_id = o.id
                          AND NOT EXISTS (SELECT FROM inv.count_adjustment_line l WHERE l.tenant_id = p_tenant AND l.discrepancy_id = d.id)) THEN RETURN o.snapshot_at; END IF;
    END LOOP;
    RETURN NULL;
END $$;
ALTER FUNCTION api._stock_first_count(uuid,uuid,timestamptz) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._stock_first_count(uuid,uuid,timestamptz) FROM PUBLIC;

-- of the lines of a delivery, those whose goods a settled count already saw: the number of the line, the goods, and when they were counted.
-- A lot that is not known yet, and goods that were never in this place, were never counted.
CREATE FUNCTION api._lines_counted_before(p_tenant uuid, p_entity uuid, p_lines jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE l record; acct uuid; c timestamptz; out jsonb := '[]'::jsonb;
BEGIN
    FOR l IN SELECT x, o FROM jsonb_array_elements(p_lines) WITH ORDINALITY t(x, o) WHERE coalesce(x->>'condition', 'ACCEPTED') = 'ACCEPTED' ORDER BY o LOOP
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = (l.x->>'location_id')::uuid AND a.title_entity_id = p_entity AND a.external_owner_party_id IS NULL
           AND a.item_id = (l.x->>'item_id')::uuid AND a.variant_id IS NULL AND a.status = 'AVAILABLE'
           AND CASE WHEN l.x ? 'lot_code' THEN a.lot_id = (SELECT g.id FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.item_id = a.item_id AND g.lot_code = l.x->>'lot_code')
                    ELSE a.lot_id IS NULL END;
        CONTINUE WHEN NOT FOUND;
        c := api._stock_first_count(p_tenant, acct, p_at);
        IF c IS NOT NULL THEN out := out || jsonb_build_array(jsonb_build_object('line_no', l.o, 'item_id', l.x->>'item_id', 'counted_at', api._instant(c))); END IF;
    END LOOP;
    RETURN out;
END $$;
ALTER FUNCTION api._lines_counted_before(uuid,uuid,jsonb,timestamptz) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._lines_counted_before(uuid,uuid,jsonb,timestamptz) FROM PUBLIC;

-- ---------------------------------------------------------------- the engine: 224's body; the block of 219 holds both ways, and the 'counted' line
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
        digest char(64); known boolean; in_force boolean; pool_mref uuid; lot uuid; trk record; seen boolean; orig_at timestamptz;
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
           OR (r ? 'counted' AND (r->'counted' IS DISTINCT FROM 'true'::jsonb OR NOT starts_with(p_slot, CASE r->>'direction' WHEN 'RECEIPT' THEN 'pur.receipt_line:' ELSE 'pur.receipt_counted:' END)))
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
        orig_at := orig.occurred_at; lot := orig.lot_id;                                                    -- the same goods, so the same lot (166)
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
                                       OR starts_with(p_slot, 'inv.transfer_event_line:'));       -- 224: goods that were on the way may still arrive or come back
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
    seen := api._stock_counted_after(p_tenant, acct, coalesce(orig_at, p_occurred_at));
    IF p_request IS NOT NULL AND r ? 'counted' THEN
        IF NOT seen OR (dir = 'ISSUE' AND NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.to_account_id = acct AND m.qty = qs
                AND m.movement_slot = 'pur.receipt_line:' || substr(p_slot, length('pur.receipt_counted:') + 1))) THEN
            RAISE EXCEPTION 'stock_counted_line_invalid' USING ERRCODE='23514'; END IF;
    ELSIF seen AND NOT (p_original_movement IS NOT NULL AND starts_with(p_slot, 'com.order_cancellation:')) THEN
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

-- ---------------------------------------------------------------- the paper of a delivery names what was counted already
CREATE OR REPLACE FUNCTION api._goods_receipt_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pid uuid := (q->>'po_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; o record; mrefs uuid[]; l jsonb; n int := 0; pl record; un record; cv record; pc record; pr record;
        base numeric; val numeric; x numeric; total numeric := 0; lines jsonb := '[]'::jsonb; over jsonb; inv_a uuid; grni_a uuid; accepted boolean;
        prog jsonb; content jsonb; tr record; dayt date; g record; cnt jsonb; seen jsonb := '{}'::jsonb; k text;
        E12 constant numeric := 1000000000000; U12 constant numeric := 0.000000000001; E8 constant numeric := 100000000; U8 constant numeric := 0.00000001;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: RECEIPT_MEMBER_HELD: RecordReceiptEvidence r1 does not carry %; re-entry the serial card, the inspection card, or a rule for more than one note',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'receipt_date_in_future' USING ERRCODE='23514'; END IF;
    -- the note: where it was registered, which order it names
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_note_unknown' USING ERRCODE='23503'; END IF;
    -- 141: the document of a direct purchase names no order; it belongs to the one order that was written from it
    IF coalesce((note->>'po_id')::uuid, (SELECT d.id FROM pur.purchase_order d WHERE d.tenant_id = p_tenant AND d.direct_note_id = eid)) IS DISTINCT FROM pid THEN RAISE EXCEPTION 'receipt_note_names_another_order' USING ERRCODE='23514'; END IF;
    SELECT p.supplier_id, p.entity_id, p.currency, p.order_code, p.direct_note_id INTO o FROM pur.purchase_order p WHERE p.tenant_id = p_tenant AND p.id = pid;
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_po_unknown' USING ERRCODE='23503'; END IF;
    -- 141: such an order stands for one purchase that a second person approved; after a reversal the corrected purchase is a new one, and nothing more comes in here
    IF o.direct_note_id <> eid THEN RAISE EXCEPTION 'receipt_order_of_a_direct_purchase' USING ERRCODE='23514'; END IF;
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
        -- 166: a lot only where the business keeps the item by lot; goods taken in need theirs
        SELECT * INTO tr FROM api._stock_tracking(p_tenant, si.business_id, pl.item_id);
        IF l ? 'lot_code' AND tr.tracking_mode IS DISTINCT FROM 'LOT' THEN RAISE EXCEPTION 'receipt_lot_not_tracked' USING ERRCODE='23514', DETAIL=n::text; END IF;
        IF l->>'condition' = 'ACCEPTED' THEN
            SELECT z.state, z.can_buy, z.can_stock INTO pr FROM mdm.business_item_profile z WHERE z.tenant_id = p_tenant AND z.business_id = si.business_id
               AND z.item_id = pl.item_id AND z.effective_from <= act ORDER BY z.effective_from DESC, z.revision DESC LIMIT 1;
            IF NOT FOUND OR pr.state <> 'ACTIVE' OR NOT pr.can_buy THEN RAISE EXCEPTION 'receipt_item_not_bought_here' USING ERRCODE='23514', DETAIL=n::text; END IF;
            PERFORM api._item_profile_at(p_tenant, si.business_id, pl.item_id, p_at);   -- set aside since that day: refused by name (ITEM_PROFILE_SUSPENDED)
            IF NOT pr.can_stock THEN
                RAISE EXCEPTION 'HELD: RECEIPT_NOT_STOCK_HELD: this business does not keep the item as stock; goods received as equipment or expense need their own rule; re-entry the asset receipt card'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            IF tr.tracking_mode = 'LOT' THEN
                IF NOT l ? 'lot_code' THEN RAISE EXCEPTION 'receipt_lot_required' USING ERRCODE='23514', DETAIL=n::text; END IF;
                IF tr.expiry_required AND NOT l ? 'expiry_date' THEN RAISE EXCEPTION 'receipt_expiry_required' USING ERRCODE='23514', DETAIL=n::text; END IF;
                -- one lot code of an item, one expiry date: as known already (194: the corrected one), and within this receipt
                k := pl.item_id::text || ':' || (l->>'lot_code');
                SELECT api._lot_expiry(p_tenant, z.id) AS expiry_date INTO g FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.item_id = pl.item_id AND z.lot_code = l->>'lot_code';
                IF (FOUND AND g.expiry_date IS DISTINCT FROM (l->>'expiry_date')::date) OR (seen ? k AND seen->>k IS DISTINCT FROM l->>'expiry_date') THEN
                    RAISE EXCEPTION 'receipt_lot_other_expiry' USING ERRCODE='23514', DETAIL=n::text; END IF;
                seen := seen || jsonb_build_object(k, l->>'expiry_date');
                IF l ? 'expiry_date' THEN
                    dayt := coalesce(dayt, api._business_day(p_tenant, si.business_id, act));
                    IF (l->>'expiry_date')::date < dayt THEN RAISE EXCEPTION 'receipt_lot_expired' USING ERRCODE='23514', DETAIL=n::text; END IF;
                END IF;
            END IF;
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
    -- 231 (K-194 (5)): goods that a settled count already saw; the paper names them only when there are any
    cnt := api._lines_counted_before(p_tenant, o.entity_id, lines, act);
    IF jsonb_array_length(cnt) > 0 THEN content := content || jsonb_build_object('counted_before', cnt); END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'business_id', si.business_id, 'entity_id', o.entity_id, 'order_code', o.order_code, 'note_no', note->>'note_no',
        'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'offset_account_id', grni_a, 'effect_digest', api._payload_hash(content));
END $$;

CREATE OR REPLACE FUNCTION api._direct_purchase_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; sup uuid := (q->>'supplier_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; ent uuid; cur text; total text; op jsonb; content jsonb; cnt jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'bought_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'direct_purchase_date_in_future' USING ERRCODE='23514'; END IF;
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'direct_purchase_note_unknown' USING ERRCODE='23503'; END IF;
    IF note->>'schema' <> 'k138.direct-purchase-note.synthetic.r1' THEN RAISE EXCEPTION 'direct_purchase_note_is_a_delivery_note' USING ERRCODE='23514'; END IF;
    IF note->>'supplier_id' <> sup::text THEN RAISE EXCEPTION 'direct_purchase_note_names_another_supplier' USING ERRCODE='23514'; END IF;
    -- 195: one slip, a purchase or a withdrawal: the purchase holds the slip (shared) until it ends, a withdrawal waits for it and it for a withdrawal
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('pur.direct_note:' || p_tenant::text || ':' || eid::text, 0));
    IF EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.direct_note_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM pur.direct_note_withdrawal x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_withdrawn' USING ERRCODE='23514'; END IF;
    -- the site the document was registered at, its business, and the entity that business belonged to on the day
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    SELECT be.entity_id, e.base_currency INTO ent, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.association_period @> act;
    IF ent IS NULL THEN RAISE EXCEPTION 'direct_purchase_site_without_entity' USING ERRCODE='23514'; END IF;
    SELECT trim_scale(sum((x->>'qty')::numeric * (x->>'unit_price')::numeric))::text INTO total FROM jsonb_array_elements(q->'lines') x;
    -- the order as 135 would write it: supplier, items, units, prices, exactness. Its limit is its own total; its digest belongs to AuthorizePurchase and is not used
    IF length(split_part(total, '.', 1)) > 18 THEN RAISE EXCEPTION 'purchase_limit_not_enforceable' USING ERRCODE='23514'; END IF;
    op := api._purchase_order_plan(p_tenant, jsonb_build_object('entity_id', ent, 'supplier_id', sup, 'currency', cur, 'approved_limit', total, 'held', '[]'::jsonb,
              'lines', (SELECT jsonb_agg(x - 'location_id' ORDER BY o) FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o))));
    PERFORM api._aud_context(p_tenant);
    IF (note->>'total')::numeric <> total::numeric THEN RAISE EXCEPTION 'direct_purchase_total_differs_from_note' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.purchase_order o JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = o.direct_note_id
                WHERE o.tenant_id = p_tenant AND o.entity_id = ent AND o.supplier_id = sup AND o.state <> 'ORDERED'
                  AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no') THEN
        RAISE EXCEPTION 'direct_purchase_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    content := jsonb_build_object('action', 'RecordDirectPurchase', 'contract', 'k138.record-direct-purchase.synthetic.r1', 'tenant_id', p_tenant, 'entity_id', ent,
        'business_id', si.business_id, 'site_id', si.id, 'supplier_id', sup, 'evidence_id', eid, 'note_no', note->>'note_no', 'bought_at', q->>'bought_at', 'currency', cur, 'total', total,
        'lines', (SELECT jsonb_agg(x || jsonb_build_object('location_id', q->'lines'->(o::int - 1)->>'location_id') ORDER BY o) FROM jsonb_array_elements(op->'lines') WITH ORDINALITY t(x, o)));
    cnt := api._lines_counted_before(p_tenant, ent, content->'lines', act);             -- 231 (K-194 (5)): as in the paper of a delivery
    IF jsonb_array_length(cnt) > 0 THEN content := content || jsonb_build_object('counted_before', cnt); END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'effect_digest', api._payload_hash(content));
END $$;

-- ---------------------------------------------------------------- C-025: the way of its own, with its approval
CREATE OR REPLACE FUNCTION api.record_receipt_evidence(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; act timestamptz;
        reqid uuid; e record; pv uuid; at timestamptz; pk record; ln jsonb; out jsonb; mids uuid[] := '{}'; jids uuid[] := '{}'; st text; bought jsonb; cb jsonb; act2 timestamptz; cmids uuid[] := '{}'; cjids uuid[] := '{}'; s bigint; res jsonb;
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
    -- 166: then the lot codes, before anything an approval or a pool locks: two receipts of one new lot make one lot
    FOR pk IN SELECT DISTINCT x->>'lot_code' AS code FROM jsonb_array_elements(q->'receipt_lines') x WHERE x ? 'lot_code' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_lot:' || p_tenant::text || ':' || pk.code, 0));
    END LOOP;
    at := clock_timestamp();
    plan := api._goods_receipt_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    -- 231 (K-194 (5)): goods a settled count already saw. For goods bought without an order the approval of the purchase named them, or did not
    IF plan ? 'counted_before' THEN
        SELECT c.result_projection INTO bought FROM ops.occurrence oc JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.occurrence_id = oc.id AND c.action_key = 'RecordDirectPurchase'
         WHERE (oc.tenant_id, oc.origin_namespace, oc.origin_id) = (p_tenant, 'pur.purchase_order', q->>'po_id');
        IF bought IS NOT NULL AND bought->'counted_before' IS DISTINCT FROM plan->'counted_before' THEN
            RAISE EXCEPTION 'HELD: RECEIPT_BEFORE_COUNT_HELD: these goods were counted after the approval of this purchase; re-entry a new approval of it' USING ERRCODE='55000'; END IF;
    END IF;
    IF jsonb_array_length(plan->'above_order') > 0 OR (plan ? 'counted_before' AND bought IS NULL) THEN
        IF plan->>'total' COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'receipt_total_not_enforceable' USING ERRCODE='23514'; END IF;
        root := mdm._tenant_root(p_tenant);
        reqid := api._approved_request(p_tenant, root, 'RecordReceiptEvidence', w.actor_id, plan->>'total', plan->>'currency', plan->>'effect_digest');
        IF reqid IS NULL AND plan ? 'counted_before' THEN
            RAISE EXCEPTION 'HELD: RECEIPT_BEFORE_COUNT_HELD: goods of this delivery were counted after its date and the books already hold them; re-entry an approval of exactly this delivery by another person (056 route, amount %), which takes the count difference back by the same quantity', plan->>'total'
                USING ERRCODE='55000', DETAIL=(SELECT string_agg(x->>'line_no', ',' ORDER BY o) FROM jsonb_array_elements(plan->'counted_before') WITH ORDINALITY t(x, o)); END IF;
        IF reqid IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_ABOVE_ORDER_HELD: more would be received than was ordered; re-entry an approval of exactly this receipt by another person (056 route, amount %)', plan->>'total'
                USING ERRCODE='55000', DETAIL=(SELECT string_agg(x->>'po_line_id', ',' ORDER BY o) FROM jsonb_array_elements(plan->'above_order') WITH ORDINALITY t(x, o)); END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordReceiptEvidence', plan->>'total', plan->>'currency', plan->>'effect_digest', reqid);
        PERFORM api._aud_context(p_tenant);
        pv := e.policy_version_id;
    ELSE
        SELECT coalesce(x.policy_version_id, x.default_route_id) INTO pv FROM ops.occurrence oc
          JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.occurrence_id = oc.id AND c.action_key IN ('AuthorizePurchase','RecordDirectPurchase')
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
    INSERT INTO pur.receipt_line (id,tenant_id,parent_id,line_no,po_line_id,qty_received,uom_id,location_id,condition,base_qty,lot_code,expiry_date)
      SELECT gen_random_uuid(),p_tenant,rid,o,(x->>'po_line_id')::uuid,(x->>'qty_received')::numeric,(x->>'uom_id')::uuid,(x->>'location_id')::uuid,x->>'condition',(x->>'base_qty')::numeric,x->>'lot_code',(x->>'expiry_date')::date
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o);
    INSERT INTO inv.stock_lot (id,tenant_id,version,created_at,updated_at,item_id,variant_id,lot_code,expiry_date,manufactured_at,state)
      SELECT gen_random_uuid(),p_tenant,1,at,at,z.itm,NULL,z.code,z.exp,NULL,'ACTIVE'
        FROM (SELECT DISTINCT (x->>'item_id')::uuid AS itm, x->>'lot_code' AS code, (x->>'expiry_date')::date AS exp FROM jsonb_array_elements(plan->'lines') x
               WHERE x->>'condition' = 'ACCEPTED' AND x ? 'lot_code') z
      ON CONFLICT (tenant_id, item_id, lot_code) DO NOTHING;
    FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) WHERE x->>'condition' = 'ACCEPTED' ORDER BY o LOOP
        cb := (SELECT z FROM jsonb_array_elements(plan->'counted_before') z WHERE z->>'line_no' = ln->>'line_no');
        out := api._post_stock_movement(p_tenant, occ, 'pur.receipt_line:' || (ln->>'line_no'), pv, act,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', plan->>'entity_id', 'business_id', plan->>'business_id', 'location_id', ln->>'location_id',
                    'item_id', ln->>'item_id', 'qty', ln->>'base_qty', 'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id',
                    'offset_account_id', plan->>'offset_account_id', 'method_version_ref', plan->>'method_version_ref', 'value', ln->>'value')
                 || CASE WHEN ln ? 'lot_code' THEN jsonb_build_object('lot_id', (SELECT z.id FROM inv.stock_lot z
                      WHERE z.tenant_id = p_tenant AND z.item_id = (ln->>'item_id')::uuid AND z.lot_code = ln->>'lot_code')) ELSE '{}'::jsonb END
                 || CASE WHEN cb IS NOT NULL THEN '{"counted": true}'::jsonb ELSE '{}'::jsonb END, NULL);
        PERFORM api._aud_context(p_tenant);
        mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
        IF cb IS NOT NULL THEN                                   -- 231: the count put these goods on the books already: the same quantity goes back to the count difference, at that count
            act2 := timestamptz 'epoch' + (cb->>'counted_at')::bigint * interval '1 microsecond';
            out := api._post_stock_movement(p_tenant, occ, 'pur.receipt_counted:' || (ln->>'line_no'), pv, act2,
                     jsonb_build_object('direction', 'ISSUE', 'entity_id', plan->>'entity_id', 'business_id', plan->>'business_id', 'location_id', ln->>'location_id', 'item_id', ln->>'item_id',
                        'qty', ln->>'base_qty', 'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id',
                        'offset_account_id', api._account_role_at(p_tenant, (plan->>'entity_id')::uuid, (plan->>'business_id')::uuid, 'STOCK_COUNT_DIFFERENCE', act2),
                        'method_version_ref', plan->>'method_version_ref', 'counted', true)
                     || CASE WHEN ln ? 'lot_code' THEN jsonb_build_object('lot_id', (SELECT z.id FROM inv.stock_lot z
                          WHERE z.tenant_id = p_tenant AND z.item_id = (ln->>'item_id')::uuid AND z.lot_code = ln->>'lot_code')) ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            cmids := cmids || (out->>'movement_id')::uuid; cjids := cjids || (out->>'journal_id')::uuid;
        END IF;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    st := api._order_state(p_tenant, (plan->>'po_id')::uuid);
    UPDATE pur.purchase_order o SET state = st, version = o.version + 1, updated_at = greatest(clock_timestamp(), o.updated_at)
     WHERE o.tenant_id = p_tenant AND o.id = (plan->>'po_id')::uuid AND o.state <> st;
    res := jsonb_build_object('receipt_id', rid, 'state', 'RECORDED', 'po_id', plan->>'po_id', 'order_state', st, 'site_id', plan->>'site_id', 'movement_ids', to_jsonb(mids),
             'journal_ids', to_jsonb(jids), 'total', plan->>'total', 'currency', plan->>'currency', 'above_order', plan->'above_order', 'effect_digest', plan->>'effect_digest',
             'policy_version_id', pv, 'approval_request_id', reqid)
           || CASE WHEN plan ? 'counted_before' THEN jsonb_build_object('counted_before', plan->'counted_before', 'count_movement_ids', to_jsonb(cmids), 'count_journal_ids', to_jsonb(cjids)) ELSE '{}'::jsonb END;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordReceiptEvidence',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c25.record-receipt-evidence.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordReceiptEvidence', 'pur.receipt_evidence', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- goods bought without an order: the stored result says what the approval named
CREATE OR REPLACE FUNCTION api.record_direct_purchase(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, receipt_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb;
        reqid uuid; e record; at timestamptz; n bigint; code text; s bigint; res jsonb; lids uuid[]; rec record; act timestamptz;
        pid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._direct_purchase_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordDirectPurchase acts only inside a live synthetic isolation context (K-138); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordDirectPurchase', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RecordDirectPurchase');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordDirectPurchase');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.direct_purchase.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordDirectPurchase', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT o.id, (SELECT re.id FROM pur.receipt_evidence re WHERE re.tenant_id = p_tenant AND re.po_id = o.id AND re.evidence_ref = o.direct_note_id), prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.purchase_order' AND a.subject_id = o.id AND a.action_key = 'RecordDirectPurchase'), true
          FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = (prior.result_projection->>'po_id')::uuid;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    plan := api._direct_purchase_plan(p_tenant, q, at);
    -- the entity's order numbers, one at a time (as 135); what the plan read about this document and this seller is read again under the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.purchase_order.entity:' || p_tenant::text || ':' || (plan->>'entity_id'), 0));
    at := clock_timestamp();
    plan := api._direct_purchase_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'bought_at')::bigint * interval '1 microsecond';
    reqid := api._approved_request(p_tenant, root, 'RecordDirectPurchase', w.actor_id, plan->>'total', plan->>'currency', plan->>'effect_digest');
    IF reqid IS NULL THEN
        RAISE EXCEPTION 'HELD: DIRECT_PURCHASE_NEEDS_APPROVAL: goods bought without an order need the approval of another person; re-entry an approval of exactly this purchase (056 route, amount %)', plan->>'total'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordDirectPurchase', plan->>'total', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    SELECT count(*) + 1 INTO n FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.entity_id = (plan->>'entity_id')::uuid;
    code := 'PO-' || lpad(n::text, greatest(6, length(n::text)), '0');
    lids := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, jsonb_array_length(plan->'lines')));
    res := jsonb_build_object('po_id', pid, 'order_code', code, 'direct_note_id', plan->>'evidence_id', 'note_no', plan->>'note_no', 'site_id', plan->>'site_id', 'total', plan->>'total',
             'currency', plan->>'currency', 'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid,
             'lines', (SELECT jsonb_agg(jsonb_build_object('line_key', x->>'line_key', 'line_no', o, 'po_line_id', lids[o]) ORDER BY o)
                         FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)))
           || CASE WHEN plan ? 'counted_before' THEN jsonb_build_object('counted_before', plan->'counted_before') ELSE '{}'::jsonb END;    -- 231
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.purchase_order',pid::text,h,w.actor_id,act,at,'RECORDED');
    INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state,direct_note_id)
      VALUES (pid,p_tenant,1,at,at,(plan->>'supplier_id')::uuid,(plan->>'entity_id')::uuid,code,plan->>'currency',(plan->>'total')::numeric,'ORDERED',(plan->>'evidence_id')::uuid);
    INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      SELECT lids[o],p_tenant,1,at,at,pid,o,(x->>'item_id')::uuid,x->>'description',(x->>'qty')::numeric,(x->>'uom_id')::uuid,(x->>'unit_price')::numeric
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordDirectPurchase',p_idempotency_key,h,'RECORDED',w.actor_id,root,'k138.record-direct-purchase.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RecordDirectPurchase', 'pur.purchase_order', pid, h);
    -- the goods: C-025 itself, by the same person, with its own authority at the site, checks, stock, journals, receipt and audit row
    SELECT * INTO rec FROM api.record_receipt_evidence(p_subject, p_tenant, jsonb_build_object('po_id', pid, 'actual_at', p_request->>'bought_at', 'evidence_ids', jsonb_build_array(plan->>'evidence_id'),
        'receipt_lines', (SELECT jsonb_agg(jsonb_build_object('po_line_id', lids[o], 'qty_received', x->>'qty', 'uom_id', x->>'uom_id', 'location_id', x->>'location_id', 'condition', 'ACCEPTED') ORDER BY o)
                            FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o))), p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    IF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = pid AND o.state = 'RECEIVED') THEN
        RAISE EXCEPTION 'direct_purchase_not_received_whole' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT pid, rec.result_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- the basis of an approval: one is asked also for a delivery that was counted already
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment','SettleTransfer','RecordOperatingExpense','ReverseOperatingExpense','CancelOrder','AcceptReturn','RecordVerifiedRefund','ManageCashShift') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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
