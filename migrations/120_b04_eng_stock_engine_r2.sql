-- 118 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): the stock engine, second revision,
-- everything control and the review of #407 want in place before the first command calls it (E3 #171, E4 #172, E5 #173).
-- Sources: Center K-147 (cost per site, ruled 2026-12-24 under H-21.28 / E-130), K-148 (its default is ON, ruled 2026-12-24 17:20Z), K-143 (a) and (c) (ruled 2026-12-24), the C10-REVIEW verdict on
-- #407 (comment 8031515908: journal-only reversal, a movement dated into a later period, the end of a method version), H-20.3 (never relaxed),
-- H-21.2(a), H-21.5, K-133 / 115 (the profile is where a business sets how it keeps an item), K-141 (revaluation, not built), D-03 (a business
-- choice is a setting that works both ways).
--
-- 1. K-147, the cost scope of a stock item: mdm.business_item_profile.stock_cost_per_site, ON unless the business says otherwise (K-148).
--   * ON: each site is its own pool and holds what it paid, so a site's stock value and profit are its own (H-21.2(a)).
--   * OFF, a business's choice: one moving-average cost for all sites of the business, as 116. Disclosed (measured by C10-REVIEW and
--     C10-INTEGRATOR on #407): the business totals are right, but a site's own inventory line and cost of goods carry the business average, so
--     a site that bought dearer or cheaper than the average can stand at 0 units with a value that is not 0. Reads and screens label every
--     per-site value and profit of such an item 'business average', never as final (K-148).
--   * A transfer between two sites (its command is a later card) carries its value: out at the sending site's average, in at that same value,
--     no profit inside a business (K-148). The engine already gives the caller what this needs: an ISSUE returns its value, a RECEIPT takes one.
--   * C-311 api.set_business_item_profile accepts the optional member stock_cost_per_site (boolean). Absent or null keeps the previous
--     revision's value, so a caller that does not know the setting never changes it; on the first revision it is ON for a stock item and off
--     for any other. A suspension carries it. The column has no default: the one writer always states the value.
--     Only a stock item can have it ON (23514 item_profile_cost_per_site_needs_stock). Changing it once the item has ANY stock movement in the
--     business is HELD (55000 COST_SCOPE_CHANGE_HELD, re-entry the revaluation card K-141). C-311 stays K-1 HELD: nothing is promoted here.
--   * The engine's pool is (tenant, entity, business, item), and with the setting ON that and the site: quantity, value, average, the
--     one-inventory-account rule, the back-dating rule and the lock. The scope is read from the LATEST revision of the profile: it cannot
--     change once a movement exists, so every movement and every reversal of a pool reads the same one. Disclosed: the scope of the latest
--     revision counts from the first movement on, also when that revision's effective_from is still ahead (the other settings wait for it).
--   * Locks: the profile lock of (tenant, business, item) in SHARE mode, then the pool lock, always in that order; C-311 takes the same
--     profile lock exclusively (115). A change of the setting and the first movement of the item can therefore never both pass. A caller that
--     locks pools itself (the opening posting) takes the profile locks first too. The caller's rule of 116 gets the site: more than one
--     movement in one transaction is ordered by (entity, business, item, SITE), then slot. With the setting ON two documents that move one
--     item at two sites in opposite order would otherwise deadlock (40P01, everything rolled back).
-- 2. K-143 (a), the request digest: inv.movement.request_digest is the digest of the canonical request as it was entered (decimals trimmed,
--     uuids and instants normalized, the policy version, or the original for a reversal). A retry is that same request, or it is refused 23505;
--     nothing is converted or derived again. This replaces the 116 comparison, which read the unit conversions again and could refuse a true
--     retry, or take a changed quantity for the replay, when a conversion was being published at that moment or the clock had stepped back.
--     The same amount written in another unit (1000 g for 1 kg) is another request.
-- 3. A stock movement and its journal are one thing. The journal engine takes a slot 'inv.movement:<slot>' only for a movement that exists with
--     that occurrence, slot and title entity (23514 journal_slot_of_stock_movement), and reverses the journal of a movement only into such a
--     slot (23514 journal_reversal_of_stock_movement). The stock engine writes the movement first and its journal in the same call, so every
--     movement already has its one journal and nobody else can add one or reverse one alone. The rule reads the data, not a session setting,
--     which any session could set. Before, a writer could reverse the journal alone: the units stayed, the inventory account went to zero,
--     and the movement could never be reversed again.
-- 4. A movement dated by mistake into a later period no longer holds the pool once it is reversed INSIDE that period: the two moved nothing
--     together in any period, so they no longer count as the pool's latest business date. A pair whose two dates stand in different periods
--     still counts: each period's end carries one half of it. (Counted out, an issue of this month reversed next month would let this month
--     issue the same units again and end below zero.) How far ahead a movement may be dated is a rule of each command (the opening posting is
--     dated in the past by 106; E4 and later refuse a date after now).
-- 5. The method version: a pool starts, and starts again once it is empty, on a version in force. While it holds units it goes on with its own
--     version, also after that version's end: the rule that valued the units does not change, and stock never gets stuck. Another version on a
--     pool that holds units stays HELD (STOCK_METHOD_CHANGE_HELD, revaluation, K-141). Disclosed: a reversal carries its original's version,
--     so the reversal of an issue into an emptied pool brings the units back under the old version, ended or not, and the pool goes on with
--     that one until it is empty again.
-- Unchanged: signature, request and result of both engines, every other rule of 113 and 116, all holds. No public command, no K-1 / K-5 row, no
-- foreign key. inv.movement gets one column beyond the Master's list (as 113 did on fin.journal_line): b04/design/S4.json follows (L0).
-- Helpers (private, the definer only): api._stock_pool_site(tenant, business, item, site) = the site when the cost is per site, else NULL;
-- api._business_item_has_movement(tenant, business, item).
-- Not here: the revaluation (K-141); K-143 (b), the row policy of fin.journal, its own card; a default per business type.
-- K-3: replaces api.set_business_item_profile (115), api._post_stock_movement (116) and api._post_native_journal (113), each checked by hash.
-- Tests: tests/b04-eng-pool-postgres.mjs (receipt key b04_ep_postgres); b04_ej_postgres runs unchanged on it;
-- b04_es_postgres, written for one pool per business, now says stock_cost_per_site false in its profiles and is otherwise unchanged.

DO $check$ BEGIN
    IF to_regclass('mdm.business_item_profile') IS NULL OR to_regprocedure('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)') IS NULL THEN
        RAISE EXCEPTION '118 requires 115 (business item profile) and 116 (stock engine)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._stock_pool_site(uuid,uuid,uuid,uuid)') IS NOT NULL
       OR EXISTS (SELECT FROM pg_attribute WHERE NOT attisdropped AND ((attrelid = 'mdm.business_item_profile'::regclass AND attname = 'stock_cost_per_site')
                  OR (attrelid = 'inv.movement'::regclass AND attname = 'request_digest'))) THEN
        RAISE EXCEPTION '118 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM inv.movement) THEN
        RAISE EXCEPTION '118 expects no stock movement before it (no command calls the engine yet): a movement cannot get its request digest afterwards' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM mdm.business_item_profile) THEN
        RAISE EXCEPTION '118 expects no item profile before it (C-311 is HELD): the cost scope of an existing profile would have to be guessed' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.set_business_item_profile(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '1e6e67c9420256c038e2d1a1f93f01133fdc1ec9bcc2963207c27cf1059b974d'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)'::regprocedure)
        IS DISTINCT FROM '6aeb2f86184b2e2f05f0ff55fbca7ed1dd96a7afaf2b9152bbc8290e9be14b0b'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)'::regprocedure)
        IS DISTINCT FROM 'fea268786db157a238121a15d7f27cc44c37391bdb89ec23b924e74e7275992e' THEN
        RAISE EXCEPTION '118 base differs from the reviewed 113 / 115 / 116 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the setting (K-147) and the request digest (K-143 a)
ALTER TABLE mdm.business_item_profile ADD COLUMN stock_cost_per_site boolean NOT NULL;
ALTER TABLE mdm.business_item_profile ADD CONSTRAINT bip_cost_per_site_needs_stock CHECK (NOT stock_cost_per_site OR can_stock);
ALTER TABLE inv.movement ADD COLUMN request_digest char(64) NOT NULL CONSTRAINT movement_request_digest_check CHECK (request_digest COLLATE "C" ~ '^[0-9a-f]{64}$');

-- ---------------------------------------------------------------- 2. helpers (the definer only; the caller holds the profile lock)
CREATE FUNCTION api._stock_pool_site(p_tenant uuid, p_business uuid, p_item uuid, p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN (SELECT x.stock_cost_per_site FROM mdm.business_item_profile x
                       WHERE x.tenant_id = p_tenant AND x.business_id = p_business AND x.item_id = p_item
                       ORDER BY x.revision DESC LIMIT 1) THEN p_site END
$$;
CREATE FUNCTION api._business_item_has_movement(p_tenant uuid, p_business uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM inv.stock_account a
                     JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
                     JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
                    WHERE a.tenant_id = p_tenant AND a.item_id = p_item AND s.business_id = p_business
                      AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND (m.to_account_id = a.id OR m.from_account_id = a.id)))
$$;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._stock_pool_site(uuid,uuid,uuid,uuid)','api._business_item_has_movement(uuid,uuid,uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 3. C-311 SetBusinessItemProfile: the 115 body + stock_cost_per_site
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
        IF q->>'tracking_mode' <> 'BULK' OR (q->>'expiry_required')::boolean THEN
            RAISE EXCEPTION 'HELD: TRACKING_MODE_HELD: LOT, SERIAL and expiry tracking per item; re-entry E7 (lots, TR-D) live' USING ERRCODE='55000'; END IF;
        IF (q->>'can_manufacture')::boolean THEN
            RAISE EXCEPTION 'HELD: MANUFACTURE_CAPABILITY_HELD: can_manufacture needs the business production capability; re-entry Control names that capability in pro.capability_assignment (B05)' USING ERRCODE='55000'; END IF;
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

-- ---------------------------------------------------------------- 4. the stock engine: the 116 body with the changes 1, 2, 4 and 5 of the header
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
        digest char(64); known boolean; in_force boolean; pool_mref uuid;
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
    -- lock order, always: the effect slot, then the item's profile (shared), then the valuation pool
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement:'||p_tenant::text||':'||p_occurrence::text||':'||p_slot, 0));

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any master-data check
    -- K-143 (a): the canonical request as it was entered (decimals trimmed, uuids and instants normalized) is stored as a digest with the
    -- movement; a retry is that request or it is refused. Nothing is converted or derived again, so no conversion or clock can change it.
    digest := api._payload_hash(jsonb_build_object('contract', 'e2.stock-request.v1', 'policy_version_id', p_policy_version,
        'occurred_at', api._instant(p_occurred_at), 'reversal_of', p_original_movement,
        'request', CASE WHEN p_request IS NOT NULL THEN jsonb_build_object('direction', dir, 'entity_id', ent, 'business_id', biz, 'location_id', loc,
            'item_id', itm, 'qty', trim_scale(q)::text, 'uom_id', uom, 'inventory_account_id', inv_acct, 'offset_account_id', off_acct,
            'method_version_ref', mref, 'value', CASE WHEN dir = 'RECEIPT' THEN trim_scale((r->>'value')::numeric)::text END) END));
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
        prof := api._item_profile_at(p_tenant, biz, itm, p_occurred_at);
        IF NOT prof.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514'; END IF;
        IF prof.tracking_mode <> 'BULK' OR prof.expiry_required THEN
            RAISE EXCEPTION 'HELD: STOCK_TRACKING_HELD: lot, serial and expiry tracking (FEFO) stay held (C029: stock_account.lot_id NULL; 115 tracking BULK only); re-entry the lot and FEFO card with its own review'
                USING ERRCODE='55000'; END IF;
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
       AND a.variant_id IS NULL AND a.lot_id IS NULL AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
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
          VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,NULL,'AVAILABLE',loc,'org.location',NULL)
          ON CONFLICT DO NOTHING;
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
           AND a.variant_id IS NULL AND a.lot_id IS NULL AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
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

-- ---------------------------------------------------------------- 5. the journal engine: the 113 body; the slot of a stock movement is the stock engine's
CREATE OR REPLACE FUNCTION api._post_native_journal(p_tenant uuid, p_entity uuid, p_occurrence uuid, p_effect_kind text, p_effect_slot text,
                                         p_policy_version uuid, p_posted_at timestamptz, p_lines jsonb, p_original_journal uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e1_native_journal', true);
        mk uuid; jid uuid := gen_random_uuid(); pid uuid; at timestamptz; lines jsonb; l jsonb; n int := 0; digest text; old record;
        amt numeric; fx numeric; base numeric; slotted boolean := starts_with(p_effect_slot, 'inv.movement:');
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_posted_at IS NULL OR NOT isfinite(p_posted_at)
       OR p_effect_kind IS NULL OR p_effect_kind COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_effect_slot IS NULL OR p_effect_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (p_original_journal IS NULL) = (p_lines IS NULL) THEN
        RAISE EXCEPTION 'journal_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: JOURNAL_NOT_ADMITTED: the native journal engine posts only inside a live synthetic isolation context (H-21.2, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.journal:'||p_tenant::text||':'||p_entity::text||':'||p_occurrence::text||':'
                                                   ||p_effect_kind||':'||p_effect_slot, 0));

    -- the lines: given, or mirrored from the original for a reversal (reversal by link only)
    IF p_original_journal IS NOT NULL THEN
        SELECT o.entity_id, o.effect_slot INTO old FROM fin.journal o WHERE o.tenant_id = p_tenant AND o.id = p_original_journal;
        IF NOT FOUND THEN RAISE EXCEPTION 'journal_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        IF starts_with(old.effect_slot, 'inv.movement:') AND NOT slotted THEN RAISE EXCEPTION 'journal_reversal_of_stock_movement' USING ERRCODE='23514'; END IF;
        SELECT jsonb_agg(jsonb_build_object('account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
                         'side', CASE WHEN x.debit_base > 0 THEN 'CREDIT' ELSE 'DEBIT' END, 'transaction_amount', trim_scale(x.transaction_amount)::text,
                         'currency', x.currency, 'fx_rate', trim_scale(x.fx_rate)::text) ORDER BY x.line_no)
          INTO lines FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = p_original_journal;
    ELSE
        IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) < 2 THEN
            RAISE EXCEPTION 'journal_needs_two_lines' USING ERRCODE='23514'; END IF;
        lines := '[]'::jsonb;
        FOR l IN SELECT e FROM jsonb_array_elements(p_lines) e LOOP
            IF jsonb_typeof(l) <> 'object' OR l->>'side' IS NULL OR l->>'side' NOT IN ('DEBIT','CREDIT')
               OR coalesce(l->>'account_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' OR coalesce(l->>'business_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
               OR coalesce(l->>'site_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
               OR l->>'currency' IS NULL OR (l->>'currency') COLLATE "C" !~ '^[A-Z]{3}$'
               OR l->>'transaction_amount' IS NULL OR l->>'fx_rate' IS NULL
               OR (l->>'transaction_amount') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' OR (l->>'fx_rate') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' THEN
                RAISE EXCEPTION 'journal_line_invalid' USING ERRCODE='23514'; END IF;
            lines := lines || jsonb_build_array(jsonb_build_object('account_id', (l->>'account_id')::uuid, 'business_id', (l->>'business_id')::uuid,
                     'site_id', (l->>'site_id')::uuid, 'side', l->>'side', 'transaction_amount', trim_scale((l->>'transaction_amount')::numeric)::text,
                     'currency', l->>'currency', 'fx_rate', trim_scale((l->>'fx_rate')::numeric)::text));
        END LOOP;
    END IF;
    digest := encode(sha256(convert_to(jsonb_build_object('entity_id', p_entity, 'occurrence_id', p_occurrence, 'effect_kind', p_effect_kind,
                     'effect_slot', p_effect_slot, 'policy_version_id', p_policy_version,
                     'posted_at', to_char(p_posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                     'original_journal_id', p_original_journal, 'lines', lines)::text, 'UTF8')), 'hex');

    -- idempotent replay on the effect slot
    SELECT j.id, j.posted_at, j.posting_basis_digest INTO old FROM fin.journal j
     WHERE j.tenant_id = p_tenant AND j.entity_id = p_entity AND j.occurrence_id = p_occurrence AND j.effect_kind = p_effect_kind
       AND j.effect_slot = p_effect_slot;
    IF FOUND THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        -- The formatted UTC year in the basis does not encode the era. Compare the instant too.
        IF old.posted_at = p_posted_at AND old.posting_basis_digest = digest THEN RETURN old.id; END IF;
        RAISE EXCEPTION 'journal_effect_slot_conflict' USING ERRCODE='23505';
    END IF;

    SELECT f.id INTO pid FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = p_entity
       AND (p_posted_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    IF NOT FOUND THEN RAISE EXCEPTION 'journal_no_period_for_posted_at' USING ERRCODE='23514'; END IF;

    PERFORM set_config('c10.e1_native_journal', '1', true);
    at := clock_timestamp();
    INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,
                             original_journal_id,posted_at,posting_basis_digest,posting_route,posting_basis_request_id,review_id,synthetic_marker_id)
      VALUES (jid,p_tenant,1,at,at,p_entity,pid,p_occurrence,p_effect_kind,p_effect_slot,p_policy_version,
              p_original_journal,p_posted_at,digest,'SUBLEDGER',NULL,NULL,mk);
    -- the journal of a stock movement is written and reversed only with the movement: its slot belongs to a movement that exists. The stock
    -- engine writes the movement and, in the same call, this one journal, so nobody else ever finds a movement whose slot is still free.
    -- Read after the insert, because the row policy of inv.movement (116) shows a movement only with its journal
    IF slotted AND (p_effect_kind <> 'FIN_JOURNAL' OR NOT EXISTS (
           SELECT FROM inv.movement m JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
            WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND 'inv.movement:'||m.movement_slot = p_effect_slot
              AND a.title_entity_id = p_entity)) THEN
        RAISE EXCEPTION 'journal_slot_of_stock_movement' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT e FROM jsonb_array_elements(lines) e LOOP
        n := n + 1;
        amt := (l->>'transaction_amount')::numeric; fx := (l->>'fx_rate')::numeric; base := round(amt * fx, 8);
        INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,
                                      transaction_amount,currency,fx_rate,dimension_ref,business_id,site_id)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,jid,n,(l->>'account_id')::uuid,
                  CASE WHEN l->>'side' = 'DEBIT' THEN base ELSE 0 END, CASE WHEN l->>'side' = 'CREDIT' THEN base ELSE 0 END,
                  amt,l->>'currency',fx,NULL,(l->>'business_id')::uuid,(l->>'site_id')::uuid);
    END LOOP;
    PERFORM set_config('c10.e1_native_journal', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jid;
END $$;
