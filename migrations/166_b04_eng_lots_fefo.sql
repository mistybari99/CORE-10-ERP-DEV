-- 166 (PROVISIONAL file number; the final number is set on issue #113 at the train; card E7 #175, lane L1, C10-ENGINE): lots, expiry dates and FEFO.
-- Sources: Center K-153 (1)-(9) (ruled 2026-12-25);
-- K-137 / K-152 (2) (C-033 lot_id); K-147 / K-148 (cost per site); H-20.3 ("FEFO once tracked" is never relaxed), H-20.2 (TR-D minimal item-level lot and
-- expiry setting), H-21.2 (a), H-21.5; BP_Command_Fields C-025, C-033, C-205, C-206; 088 (stock_lot, stock_account), 115 / 118 (profile, engine),
-- 137 and 141 (receipt), 159 (issue, waste), 160 (count).
--
-- What 166 opens, and only that:
--   * the item profile's tracking_mode LOT, and expiry_required together with LOT (SERIAL stays HELD). BULK and LOT change into each other only while the
--     item has no stock movement in that business. The newest revision decides for all stock of the item there, as for the cost scope.
--   * inv.stock_lot loses its CHECK (false): one lot per tenant, item and lot code, made only by a goods receipt; the same code with another date is
--     refused. inv.stock_account.lot_id may be set (C029), and only to a lot of its own item.
--   * the stock engine moves a lot: a LOT item needs one, a BULK item may not name one. Quantity is kept per lot and place; the moving average stays one
--     per site (or business) and item: a lot has no price of its own.
--   * C-025: receipt line members lot_code and expiry_date. C-206: line member lot_id. C-033: lot_id. C-209: a difference is booked on the lot counted.
--
-- FEFO (C-206, api._issue_lot_split, for every later command that uses goods up): the lots of the place, earliest expiry date first, lots without a date
--   last, then the older receipt first. A line without lot_id takes as many lots as it needs, one stock movement per lot (slot inv.stock_issue:<line>.<part>);
--   a line with lot_id is accepted only when that lot is first and holds the whole line, otherwise it is HELD. What a lot offers on the day of the issue is
--   what it held then and at every moment since, so an issue dated earlier never takes goods that came later.
-- EXPIRED: goods may be used up to and including the expiry date, in the business's own time zone (org.locale_policy). An expired lot is never issued and
--   never received as ACCEPTED; it leaves as waste of kind EXPIRED, which a lot not yet past its date cannot be. Waste follows no FEFO order.
-- Not here: serials; an opening (C-22) of a LOT item (the engine holds it: STOCK_LOT_REQUIRED); buying a LOT item at the market (C-317 has no lot member, so it is
--   refused with receipt_lot_required; re-entry lot members of the purchase slip); a right to leave the FEFO order; the change of tracking of an
--   item with stock; manufactured_at; pol.tracking_version / EnableTracking (055), which stay HELD.
-- Lock order: request key, sheet number / order / count, lot codes (C-025), account roles (shared), item profiles (shared), pools, each sorted.
-- K-3: replaces thirteen functions of 118, 132, 137, 141, 159 and 160, each checked by hash first; what is not about lots is unchanged in them, but for one
--   check of the journal engine that is asked by key now, with the same answer (it read every stock account of the tenant for each movement).
-- Renumbering: the file name only. Tests: tests/b04-eng-lots-postgres.mjs (receipt key b04_el_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._stock_account_state(uuid,uuid)') IS NULL THEN RAISE EXCEPTION '166 requires 160' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)') IS NOT NULL
       OR (SELECT count(*) FROM pg_constraint WHERE conname IN ('stock_lot_unadmitted','stock_account_lot_id_c029','business_item_profile_tracking_mode_check','business_item_profile_expiry_required_check')) <> 4 THEN
        RAISE EXCEPTION '166 expects lots HELD and none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)'::regprocedure)
        IS DISTINCT FROM 'ce8bdf133795b5ae12de82f2e2818230247a57beca960d5659389184f5716aff'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)'::regprocedure)
        IS DISTINCT FROM 'bb0bae18420a7fc65dd9a6523fa05c619a7dd030d14f96f6d741bd2b71398446'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.set_business_item_profile(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '5d70089cb3cfa87f01c600291507584cebc9b8f8db36bee956c0cd160af354f0'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._goods_receipt_request(jsonb)'::regprocedure)
        IS DISTINCT FROM 'a6ad50b70d7fcf140b22340be66492bc2fad55e6077ba5eb50c71ac17ab893a3'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._goods_receipt_plan(uuid,jsonb,timestamptz)'::regprocedure)
        IS DISTINCT FROM '8555e207be062fa7958f083963d222fcf6913791b551dbd08caca3edd6843c62'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.record_receipt_evidence(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '56f6363c6bd9bce95f29dc6e80a4ebef82714a954ba3a08b42000ae600081598'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._issue_stock_request(jsonb)'::regprocedure)
        IS DISTINCT FROM 'd4e03e0fcda79c33ab79af75af8ebfb7d5cfbeb9e62fddfd5c02f6eb124e51e0'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.issue_stock(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '912a80923d44383c605d091b386d492766ddd814f5f5adcdd90f16db427ac1b2'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._disposition_request(jsonb)'::regprocedure)
        IS DISTINCT FROM 'cdae2170cea38e63e25771cd1a6e1b00de5a2f38a5b5eab60eab1d85018665a1'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._disposition_plan(uuid,jsonb,timestamptz)'::regprocedure)
        IS DISTINCT FROM '107e07c92420be6ae27ce56557038fbb2e9225243ca5ad36d505cc533b012b03'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.record_disposition(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM '8fd8b8e9c3f943d2c33f663e4519c640d2b9bac74c547142ffc9e8bf41f15722'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._count_adjustment_plan(uuid,jsonb)'::regprocedure)
        IS DISTINCT FROM '5f42e87c46de9872c551782f1dbfa22043b78b4c76cf3e0628a6a65543dc3695'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.approve_count_adjustment(text,uuid,jsonb,text)'::regprocedure)
        IS DISTINCT FROM 'ae318273a66c212b4f3c75e72604c677900c432fbebb6437e9e9957cee706a65' THEN
        RAISE EXCEPTION '166 base differs from the reviewed 118 / 132 / 137 / 141 / 159 / 160 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
ALTER TABLE mdm.business_item_profile DROP CONSTRAINT business_item_profile_tracking_mode_check;
ALTER TABLE mdm.business_item_profile DROP CONSTRAINT business_item_profile_expiry_required_check;
ALTER TABLE mdm.business_item_profile ADD CONSTRAINT bip_tracking_mode CHECK (tracking_mode IN ('BULK','LOT'));                -- TRACKING_MODE_HELD (SERIAL)
ALTER TABLE mdm.business_item_profile ADD CONSTRAINT bip_lot_needs_stock CHECK (tracking_mode <> 'LOT' OR can_stock);
ALTER TABLE mdm.business_item_profile ADD CONSTRAINT bip_expiry_needs_lot CHECK (NOT expiry_required OR tracking_mode = 'LOT');

ALTER TABLE inv.stock_lot DROP CONSTRAINT stock_lot_unadmitted;
ALTER TABLE inv.stock_lot ADD CONSTRAINT stock_lot_active CHECK (state = 'ACTIVE');
ALTER TABLE inv.stock_lot ADD CONSTRAINT stock_lot_of_item UNIQUE (tenant_id, item_id, id);
DROP POLICY c10_definer_select ON inv.stock_lot;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.stock_lot FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert('S4');
GRANT INSERT ON inv.stock_lot TO c10_definer;
CREATE POLICY c10_definer_select ON inv.stock_lot FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON inv.stock_lot FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL);

-- the marker is read once per statement, not once per account read (the form fin.journal has since 122); the rule is the same
ALTER POLICY c10_definer_select ON inv.stock_account USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
ALTER TABLE inv.stock_account DROP CONSTRAINT stock_account_lot_id_c029;
ALTER TABLE inv.stock_account ADD CONSTRAINT stock_account_lot_of_item_fkey FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT;
CREATE INDEX stock_account_item_lot_idx ON inv.stock_account (tenant_id, item_id, lot_id);

ALTER TABLE pur.receipt_line ADD COLUMN expiry_date date CONSTRAINT receipt_line_expiry_date_check CHECK (isfinite(expiry_date));
ALTER TABLE pur.receipt_line ADD CONSTRAINT receipt_line_expiry_of_lot CHECK (expiry_date IS NULL OR lot_code IS NOT NULL);

ALTER TABLE inv.disposition ADD COLUMN lot_id uuid;
ALTER TABLE inv.disposition ADD CONSTRAINT disposition_lot_id_fkey FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT;
CREATE INDEX disposition_lot_id_idx ON inv.disposition (tenant_id, item_id, lot_id);

-- ---------------------------------------------------------------- 2. helpers (private; they write nothing)
-- how the business keeps the item: the newest revision, as for the cost scope (118); no row when it has no profile there
CREATE FUNCTION api._stock_tracking(p_tenant uuid, p_business uuid, p_item uuid, OUT tracking_mode text, OUT expiry_required boolean) RETURNS record
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT x.tracking_mode, x.expiry_required FROM mdm.business_item_profile x
     WHERE x.tenant_id = p_tenant AND x.business_id = p_business AND x.item_id = p_item ORDER BY x.revision DESC LIMIT 1
$$;

-- the calendar day of a moment where the business is: its time zone in force then (its first one for a moment before that)
CREATE FUNCTION api._business_day(p_tenant uuid, p_business uuid, p_at timestamptz) RETURNS date
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE z text;
BEGIN
    SELECT l.timezone INTO z FROM org.locale_policy l WHERE l.tenant_id = p_tenant AND l.business_id = p_business
     ORDER BY (l.effective_from <= p_at) DESC, CASE WHEN l.effective_from <= p_at THEN l.version END DESC, l.version LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'HELD: BUSINESS_TIMEZONE_HELD: the business has no time zone, so the day a lot expires is unknown; re-entry its locale policy' USING ERRCODE='55000'; END IF;
    RETURN (p_at AT TIME ZONE z)::date;
END $$;

-- first expiry, first out: which lots of a place give a quantity (base unit) on the day of p_act, as [{lot_id, qty}, ...]; an item kept in bulk gives
-- [{qty}]. The caller holds the pool lock. p_lot: the lot the caller asks for, granted only when it is the one this order gives for the whole quantity.
CREATE FUNCTION api._issue_lot_split(p_tenant uuid, p_entity uuid, p_business uuid, p_item uuid, p_location uuid, p_qty numeric, p_lot uuid, p_act timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE mode text; dayt date; exp date; r record; rest numeric := p_qty; take numeric; past numeric := 0; parts jsonb := '[]'::jsonb;
BEGIN
    SELECT z.tracking_mode INTO mode FROM api._stock_tracking(p_tenant, p_business, p_item) z;
    IF mode IS DISTINCT FROM 'LOT' THEN
        IF p_lot IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
        RETURN jsonb_build_array(jsonb_build_object('qty', trim_scale(p_qty)::text));
    END IF;
    dayt := api._business_day(p_tenant, p_business, p_act);
    IF p_lot IS NOT NULL THEN
        SELECT g.expiry_date INTO exp FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = p_lot AND g.item_id = p_item;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        IF exp < dayt THEN RAISE EXCEPTION 'stock_lot_expired' USING ERRCODE='23514'; END IF;
    END IF;
    FOR r IN
        WITH a AS MATERIALIZED (
                SELECT s.id, s.lot_id, g.expiry_date, g.created_at FROM inv.stock_account s JOIN inv.stock_lot g ON g.tenant_id = p_tenant AND g.id = s.lot_id
                 WHERE s.tenant_id = p_tenant AND s.location_id = p_location AND s.title_entity_id = p_entity AND s.external_owner_party_id IS NULL AND s.item_id = p_item
                   AND s.variant_id IS NULL AND s.status = 'AVAILABLE' AND s.custodian_ref_kind = 'org.location' AND s.custodian_ref = p_location),
             mv AS MATERIALIZED (
                SELECT a.id, i.occurred_at, i.qty FROM a JOIN inv.movement i ON i.tenant_id = p_tenant AND i.to_account_id = a.id
                UNION ALL
                SELECT a.id, o.occurred_at, -o.qty FROM a JOIN inv.movement o ON o.tenant_id = p_tenant AND o.from_account_id = a.id),
             bal AS (SELECT m.id, m.occurred_at, m.qty, sum(m.qty) OVER (PARTITION BY m.id ORDER BY m.occurred_at) AS held FROM mv m),
             lot AS (SELECT b.id, min(b.occurred_at) FILTER (WHERE b.qty > 0) AS first_in,
                            least(coalesce(sum(b.qty) FILTER (WHERE b.occurred_at <= p_act), 0), min(b.held) FILTER (WHERE b.occurred_at > p_act)) AS free
                       FROM bal b GROUP BY b.id)
        SELECT a.lot_id, a.expiry_date, lot.free FROM a JOIN lot ON lot.id = a.id WHERE lot.free > 0
         ORDER BY a.expiry_date NULLS LAST, lot.first_in, a.created_at, a.lot_id
    LOOP
        IF r.expiry_date < dayt THEN past := past + r.free; CONTINUE; END IF;
        IF p_lot IS NOT NULL AND (r.lot_id <> p_lot OR r.free < p_qty) THEN
            RAISE EXCEPTION 'HELD: FEFO_ORDER_HELD: the lot named is not the one that must leave first, or does not hold the whole line; re-entry the line without lot_id (the lots are then chosen by expiry date), or a rule for another order (K-153)'
                USING ERRCODE='55000'; END IF;
        take := least(rest, r.free);
        parts := parts || jsonb_build_array(jsonb_build_object('lot_id', r.lot_id, 'qty', trim_scale(take)::text));
        rest := rest - take;
        EXIT WHEN rest = 0;
    END LOOP;
    IF rest > 0 THEN
        IF past >= rest THEN RAISE EXCEPTION 'stock_only_expired_left' USING ERRCODE='23514'; END IF;
        IF (api._item_profile_at(p_tenant, p_business, p_item, p_act)).negative_stock_allowed THEN
            RAISE EXCEPTION 'HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)' USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514';
    END IF;
    RETURN parts;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_stock_tracking','_business_day','_issue_lot_split') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 3. the item profile: LOT and expiry_required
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
        -- 166: goods already there carry no lot (or carry one), so the mode cannot change once the item has a stock movement in this business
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

-- ---------------------------------------------------------------- 4. the stock engine: the 118 body, moving a lot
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
        digest char(64); known boolean; in_force boolean; pool_mref uuid; lot uuid; trk record;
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
           OR (r ? 'lot_id' AND coalesce(r->>'lot_id', '') COLLATE "C" !~ uuid_re)
           OR EXISTS (SELECT FROM jsonb_object_keys(r) k WHERE k NOT IN ('direction','entity_id','business_id','location_id','item_id','qty','uom_id',
                      'inventory_account_id','offset_account_id','method_version_ref','value','lot_id')) THEN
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
            || CASE WHEN lot IS NOT NULL THEN jsonb_build_object('lot_id', lot) ELSE '{}'::jsonb END END));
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
        lot := orig.lot_id;                                                    -- the same goods, so the same lot (166)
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

-- ... and the journal engine (118): the same check of a stock movement's slot, read by key
CREATE OR REPLACE FUNCTION api._post_native_journal(p_tenant uuid, p_entity uuid, p_occurrence uuid, p_effect_kind text, p_effect_slot text, p_policy_version uuid, p_posted_at timestamp with time zone, p_lines jsonb, p_original_journal uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE dr uuid; ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e1_native_journal', true);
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
    -- the approval rule the journal names: a policy version, or the tenant's default route (K-158); an id that is neither fails the foreign key
    SELECT x.id INTO dr FROM pol.default_approval_route x WHERE x.tenant_id = p_tenant AND x.id = p_policy_version;
    INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,default_route_id,
                             original_journal_id,posted_at,posting_basis_digest,posting_route,posting_basis_request_id,review_id,synthetic_marker_id)
      VALUES (jid,p_tenant,1,at,at,p_entity,pid,p_occurrence,p_effect_kind,p_effect_slot,CASE WHEN dr IS NULL THEN p_policy_version END,dr,
              p_original_journal,p_posted_at,digest,'SUBLEDGER',NULL,NULL,mk);
    -- the journal of a stock movement is written and reversed only with the movement: its slot belongs to a movement that exists. The stock
    -- engine writes the movement and, in the same call, this one journal, so nobody else ever finds a movement whose slot is still free.
    -- Read after the insert, because the row policy of inv.movement (116) shows a movement only with its journal
    IF slotted AND (p_effect_kind <> 'FIN_JOURNAL' OR NOT EXISTS (
           SELECT FROM inv.movement m
            WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND 'inv.movement:'||m.movement_slot = p_effect_slot
              -- its stock account by its key (166): behind row security an index is not used for a coalesce(), so every account of the tenant was read
              AND EXISTS (SELECT FROM inv.stock_account a WHERE a.tenant_id = p_tenant AND a.id IN (m.to_account_id, m.from_account_id) AND a.title_entity_id = p_entity))) THEN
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

-- ---------------------------------------------------------------- 5. C-025 RecordReceiptEvidence: lot_code and expiry_date
CREATE OR REPLACE FUNCTION api._goods_receipt_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz; lot jsonb;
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
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('po_line_id','qty_received','uom_id','location_id','condition','lot_code','expiry_date','inspection_ref','serial_codes'))
              AND ops._s4_uuid(l->'po_line_id') AND ops._s4_uuid(l->'uom_id') AND ops._s4_uuid(l->'location_id')
              AND jsonb_typeof(l->'condition') = 'string' AND l->>'condition' IN ('ACCEPTED','DAMAGED','REJECTED','HOLD')
              AND jsonb_typeof(l->'qty_received') = 'string' AND (l->>'qty_received') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty_received')::numeric = 0 THEN RAISE EXCEPTION 'record_receipt_evidence_request_invalid' USING ERRCODE='23514'; END IF;
        -- 166: the lot as printed on the goods, and its expiry date; a date alone names nothing
        lot := jsonb_strip_nulls(jsonb_build_object('lot_code', l->'lot_code', 'expiry_date', l->'expiry_date'));
        ok := (NOT lot ? 'lot_code' OR (jsonb_typeof(lot->'lot_code') = 'string' AND (lot->>'lot_code') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'))
              AND (NOT lot ? 'expiry_date' OR (lot ? 'lot_code' AND jsonb_typeof(lot->'expiry_date') = 'string' AND (lot->>'expiry_date') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'));
        IF ok AND lot ? 'expiry_date' THEN BEGIN PERFORM (lot->>'expiry_date')::date; EXCEPTION WHEN others THEN ok := false; END; END IF;
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_receipt_evidence_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['inspection_ref','serial_codes'] LOOP
            IF l ? k AND jsonb_typeof(l->k) <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('po_line_id', l->>'po_line_id', 'uom_id', l->>'uom_id', 'location_id', l->>'location_id',
                   'condition', l->>'condition', 'qty_received', trim_scale((l->>'qty_received')::numeric)::text) || lot);
    END LOOP;
    RETURN jsonb_build_object('po_id', q->>'po_id', 'actual_at', api._instant(t), 'evidence_id', q->'evidence_ids'->>0, 'receipt_lines', lines, 'held', to_jsonb(held));
END $$;

CREATE OR REPLACE FUNCTION api._goods_receipt_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pid uuid := (q->>'po_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; o record; mrefs uuid[]; l jsonb; n int := 0; pl record; un record; cv record; pc record; pr record;
        base numeric; val numeric; x numeric; total numeric := 0; lines jsonb := '[]'::jsonb; over jsonb; inv_a uuid; grni_a uuid; accepted boolean;
        prog jsonb; content jsonb; tr record; dayt date; g record; seen jsonb := '{}'::jsonb; k text;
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
                -- one lot code of an item, one expiry date: as known already, and within this receipt
                k := pl.item_id::text || ':' || (l->>'lot_code');
                SELECT z.expiry_date INTO g FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.item_id = pl.item_id AND z.lot_code = l->>'lot_code';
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
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'business_id', si.business_id, 'entity_id', o.entity_id, 'order_code', o.order_code, 'note_no', note->>'note_no',
        'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'offset_account_id', grni_a, 'effect_digest', api._payload_hash(content));
END $$;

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
    -- 166: then the lot codes, before anything an approval or a pool locks: two receipts of one new lot make one lot
    FOR pk IN SELECT DISTINCT x->>'lot_code' AS code FROM jsonb_array_elements(q->'receipt_lines') x WHERE x ? 'lot_code' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_lot:' || p_tenant::text || ':' || pk.code, 0));
    END LOOP;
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
        out := api._post_stock_movement(p_tenant, occ, 'pur.receipt_line:' || (ln->>'line_no'), pv, act,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', plan->>'entity_id', 'business_id', plan->>'business_id', 'location_id', ln->>'location_id',
                    'item_id', ln->>'item_id', 'qty', ln->>'base_qty', 'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id',
                    'offset_account_id', plan->>'offset_account_id', 'method_version_ref', plan->>'method_version_ref', 'value', ln->>'value')
                 || CASE WHEN ln ? 'lot_code' THEN jsonb_build_object('lot_id', (SELECT z.id FROM inv.stock_lot z
                      WHERE z.tenant_id = p_tenant AND z.item_id = (ln->>'item_id')::uuid AND z.lot_code = ln->>'lot_code')) ELSE '{}'::jsonb END, NULL);
        PERFORM api._aud_context(p_tenant);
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

-- ---------------------------------------------------------------- 6. C-206 IssueStock: first expiry, first out
CREATE OR REPLACE FUNCTION api._issue_stock_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('location_id','purpose_ref','lines','actual_at','evidence_id'))
          AND ops._s4_uuid(q->'location_id') AND ops._s4_uuid(q->'purpose_ref') AND ops._s4_uuid(q->'evidence_id') AND jsonb_typeof(q->'actual_at') = 'string'
          AND (q->>'actual_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'lines') = 'array' AND jsonb_array_length(q->'lines') BETWEEN 1 AND 1000;
    IF ok THEN BEGIN t := (q->>'actual_at')::timestamptz; ok := isfinite(t); EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'))
              AND ops._s4_key(l->'line_key') AND ops._s4_uuid(l->'item_id') AND ops._s4_uuid(l->'uom_id')
              AND (coalesce(jsonb_typeof(l->'lot_id'), 'null') = 'null' OR ops._s4_uuid(l->'lot_id'))
              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['serial_ids','source_line_id','location_id'] LOOP
            IF l ? k AND jsonb_typeof(l->k) <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id', 'qty', trim_scale((l->>'qty')::numeric)::text)
                   || jsonb_strip_nulls(jsonb_build_object('lot_id', l->>'lot_id')));
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('location_id', q->>'location_id', 'purpose_ref', q->>'purpose_ref', 'actual_at', api._instant(t), 'evidence_id', q->>'evidence_id',
                              'lines', lines, 'held', to_jsonb(held));
END $$;

CREATE OR REPLACE FUNCTION api.issue_stock(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; pl jsonb; act timestamptz; at timestamptz;
        eid uuid; loc uuid; ent uuid; biz uuid; sit uuid; cogs uuid; pv uuid; ln jsonb; b jsonb; bs record; out jsonb; lines jsonb := '[]'::jsonb; n int := 0;
        mids uuid[] := '{}'; jids uuid[] := '{}'; total numeric := 0; s bigint; res jsonb; st text; msg text; det text; hin text; pt jsonb; lots jsonb; k int; lt jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'issue_stock_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._issue_stock_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: IssueStock acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'IssueStock', 'tenant_id', p_tenant, 'request', q));
    eid := (q->>'evidence_id')::uuid; loc := (q->>'location_id')::uuid;
    -- authority at the site the sheet was registered at; an unknown sheet is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id INTO sc FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'STOCK_SHEET';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'IssueStock');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('IssueStock');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_issue.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'IssueStock', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'issue_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.stock_issue'
               AND a.subject_id = (prior.result_projection->>'issue_id')::uuid AND a.action_key = 'IssueStock'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: ISSUE_MEMBER_HELD: IssueStock r1 does not carry %; re-entry the serial card, or the card of that source line',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    at := clock_timestamp();
    IF act > at THEN RAISE EXCEPTION 'issue_date_in_future' USING ERRCODE='23514'; END IF;
    pl := api._stock_sheet_place(p_tenant, eid, 'ISSUE', loc, act, at);
    ent := (pl->>'entity_id')::uuid; biz := (pl->>'business_id')::uuid; sit := (pl->>'site_id')::uuid;
    IF q->>'purpose_ref' <> pl->>'site_id' THEN
        RAISE EXCEPTION 'HELD: ISSUE_PURPOSE_HELD: r1 issues goods only for use at the site they leave (purpose_ref = that site); re-entry the card of the purpose' USING ERRCODE='55000'; END IF;
    -- one sheet, one issue; its number again only when nothing entered under it stands
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':ISSUE:' || (pl->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM inv.stock_issue x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM inv.stock_issue x JOIN org.location l ON l.tenant_id = p_tenant AND l.id = x.location_id AND l.site_id = sit
                 JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = x.occurrence_id
                WHERE x.tenant_id = p_tenant AND x.sheet_no = pl->>'sheet_no'
                  AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    IF pol.default_route_applies(p_tenant, 'IssueStock') THEN SELECT d.id INTO pv FROM api._default_approval_route(p_tenant) d;   -- 132: no setting was ever adopted
    ELSE SELECT x.policy_version_id INTO pv FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), 'IssueStock', at) x; END IF;
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: ISSUE_POLICY_HELD: no approval policy is in force for IssueStock; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;
    cogs := api._account_role_at(p_tenant, ent, biz, 'COST_OF_GOODS', act);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.stock_issue',rid::text,h,w.actor_id,act,at,'RECORDED');
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1;
            b := api._stock_base_quantity(p_tenant, (ln->>'item_id')::uuid, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, act, at);
            -- 166: which lots leave is decided here, first expiry first out; an item without lots leaves as one part
            pt := api._issue_lot_split(p_tenant, ent, biz, (ln->>'item_id')::uuid, loc, (b->>'base_qty')::numeric, (ln->>'lot_id')::uuid, act);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            PERFORM api._item_profile_at(p_tenant, biz, (ln->>'item_id')::uuid, at);   -- set aside since that day: refused by name; the engine asks for the day itself
            k := 0; lots := '[]'::jsonb;
            FOR lt IN SELECT x FROM jsonb_array_elements(pt) WITH ORDINALITY t(x, o) ORDER BY o LOOP
                k := k + 1;
                out := api._post_stock_movement(p_tenant, occ, 'inv.stock_issue:' || n || CASE WHEN lt ? 'lot_id' THEN '.' || k ELSE '' END, pv, act,
                         jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', ln->>'item_id',
                            'uom_id', b->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', cogs, 'method_version_ref', bs.method_version_ref) || lt, NULL);
                PERFORM api._aud_context(p_tenant);
                mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
                IF lt ? 'lot_id' THEN lots := lots || jsonb_build_array(lt || jsonb_build_object('movement_id', out->>'movement_id')); END IF;
            END LOOP;
            lines := lines || jsonb_build_array(ln || b || jsonb_build_object('line_no', n) || CASE WHEN lots <> '[]'::jsonb THEN jsonb_build_object('lots', lots) ELSE '{}'::jsonb END);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    INSERT INTO inv.stock_issue (id,tenant_id,occurrence_id,version,created_at,state,location_id,purpose_ref,lines,actual_at,evidence_id,purpose_ref_kind,sheet_no)
      VALUES (rid,p_tenant,occ,1,at,'ISSUED',loc,sit,lines,act,eid,'org.site',pl->>'sheet_no');
    res := jsonb_build_object('issue_id', rid, 'state', 'ISSUED', 'site_id', sit, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'total', trim_scale(total)::text,
             'currency', pl->>'currency', 'policy_version_id', pv);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'IssueStock',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c206.issue-stock.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'IssueStock', 'inv.stock_issue', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. C-033 RecordDisposition: the lot
CREATE OR REPLACE FUNCTION api._disposition_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; held text[] := '{}'; lot boolean;
BEGIN
    lot := jsonb_typeof(q) = 'object' AND q ? 'lot_id' AND jsonb_typeof(q->'lot_id') <> 'null';
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('item_id','uom_id','lot_id','location_id','qty','disposition_kind','reason','evidence_ids'))
          AND CASE WHEN lot THEN ops._s4_uuid(q->'lot_id') AND (coalesce(jsonb_typeof(q->'item_id'), 'null') = 'null' OR ops._s4_uuid(q->'item_id'))
                                 AND (coalesce(jsonb_typeof(q->'uom_id'), 'null') = 'null' OR ops._s4_uuid(q->'uom_id'))
                   ELSE ops._s4_uuid(q->'item_id') AND ops._s4_uuid(q->'uom_id') END AND ops._s4_uuid(q->'location_id')
          AND jsonb_typeof(q->'qty') = 'string' AND (q->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$'
          AND jsonb_typeof(q->'disposition_kind') = 'string' AND q->>'disposition_kind' IN ('DAMAGED','EXPIRED','SPOILED')
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]'
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false));
    IF NOT coalesce(ok, false) OR (q->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'record_disposition_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN held := held || 'a second evidence_id'::text; END IF;
    RETURN jsonb_build_object('item_id', q->>'item_id', 'uom_id', q->>'uom_id', 'location_id', q->>'location_id', 'qty', trim_scale((q->>'qty')::numeric)::text,
        'disposition_kind', q->>'disposition_kind', 'reason', q->>'reason', 'evidence_id', q->'evidence_ids'->>0, 'held', to_jsonb(held))
        || CASE WHEN lot THEN jsonb_build_object('lot_id', q->>'lot_id') ELSE '{}'::jsonb END;
END $$;

CREATE OR REPLACE FUNCTION api._disposition_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pl jsonb; b jsonb; content jsonb; itm uuid := (q->>'item_id')::uuid; uom uuid := (q->>'uom_id')::uuid; ex date; li uuid; lu uuid; mode text;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_MEMBER_HELD: RecordDisposition r1 does not carry %; re-entry a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    pl := api._stock_sheet_place(p_tenant, (q->>'evidence_id')::uuid, 'WASTE', (q->>'location_id')::uuid, p_at, p_at);
    -- 166: a lot says which item it is (its base unit when none is named); an item kept by lot needs one, and only goods past their date are EXPIRED
    IF q ? 'lot_id' THEN
        SELECT z.item_id, z.expiry_date, i.base_uom_id INTO li, ex, lu FROM inv.stock_lot z JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = z.item_id
         WHERE z.tenant_id = p_tenant AND z.id = (q->>'lot_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        IF itm <> li THEN RAISE EXCEPTION 'stock_lot_of_another_item' USING ERRCODE='23514'; END IF;
        itm := li; uom := coalesce(uom, lu);
    END IF;
    SELECT z.tracking_mode INTO mode FROM api._stock_tracking(p_tenant, (pl->>'business_id')::uuid, itm) z;
    IF mode = 'LOT' AND NOT q ? 'lot_id' THEN RAISE EXCEPTION 'stock_lot_required' USING ERRCODE='23514'; END IF;
    IF mode IS DISTINCT FROM 'LOT' AND q ? 'lot_id' THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
    IF q ? 'lot_id' AND q->>'disposition_kind' = 'EXPIRED' AND (ex IS NULL OR ex >= api._business_day(p_tenant, (pl->>'business_id')::uuid, p_at)) THEN
        RAISE EXCEPTION 'disposition_lot_not_expired' USING ERRCODE='23514'; END IF;
    b := api._stock_base_quantity(p_tenant, itm, uom, (q->>'qty')::numeric, p_at, p_at);
    content := (q - 'held') || b || jsonb_build_object('item_id', itm, 'uom_id', uom, 'action', 'RecordDisposition', 'contract', 'c33.record-disposition.synthetic.r1', 'tenant_id', p_tenant,
                   'site_id', pl->>'site_id', 'currency', pl->>'currency');
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || pl || jsonb_build_object('effect_digest', api._payload_hash(content));
END $$;

CREATE OR REPLACE FUNCTION api.record_disposition(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb; at timestamptz; ap record; e record;
        eid uuid; loc uuid; ent uuid; biz uuid; sit uuid; itm uuid; waste uuid; bs record; out jsonb; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_disposition_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._disposition_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordDisposition acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordDisposition', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RecordDisposition');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordDisposition');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.disposition.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordDisposition', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'disposition_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.disposition'
               AND a.subject_id = (prior.result_projection->>'disposition_id')::uuid AND a.action_key = 'RecordDisposition'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    plan := api._disposition_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    eid := (q->>'evidence_id')::uuid; loc := (q->>'location_id')::uuid; itm := (plan->>'item_id')::uuid;
    ent := (plan->>'entity_id')::uuid; biz := (plan->>'business_id')::uuid; sit := (plan->>'site_id')::uuid;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || sit::text || ':WASTE:' || (plan->>'sheet_no'), 0));
    IF EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM inv.disposition x JOIN org.location l ON l.tenant_id = p_tenant AND l.id = x.location_id AND l.site_id = sit
                 JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = x.occurrence_id
                WHERE x.tenant_id = p_tenant AND x.sheet_no = plan->>'sheet_no'
                  AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- another person's approval of exactly this waste
    SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'RecordDisposition', w.actor_id, plan->>'currency', plan->>'effect_digest');
    IF ap.request_id IS NULL THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_APPROVAL_HELD: waste needs an approval of exactly these goods, place, kind and reason by another person (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordDisposition', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    waste := api._account_role_at(p_tenant, ent, biz, 'STOCK_WASTE', at);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY[itm]);
    SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, itm, sit);
    IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.disposition',rid::text,h,w.actor_id,at,at,'RECORDED');
    out := api._post_stock_movement(p_tenant, occ, 'inv.disposition', e.policy_version_id, at,
             jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', itm, 'qty', plan->>'base_qty', 'uom_id', plan->>'base_uom_id',
                'inventory_account_id', bs.inventory_account_id, 'offset_account_id', waste, 'method_version_ref', bs.method_version_ref)
                || CASE WHEN q ? 'lot_id' THEN jsonb_build_object('lot_id', q->>'lot_id') ELSE '{}'::jsonb END, NULL);
    PERFORM api._aud_context(p_tenant);
    IF (out->>'value')::numeric > ap.ceiling::numeric THEN
        RAISE EXCEPTION 'HELD: DISPOSITION_ABOVE_APPROVAL_HELD: the goods are worth % now, more than the approved %; re-entry a new approval', out->>'value', ap.ceiling USING ERRCODE='55000'; END IF;
    INSERT INTO inv.disposition (id,tenant_id,occurrence_id,version,created_at,state,location_id,item_id,qty,uom_id,base_qty,disposition_kind,reason,evidence_id,sheet_no,approval_request_id,lot_id)
      VALUES (rid,p_tenant,occ,1,at,'POSTED',loc,itm,(q->>'qty')::numeric,(plan->>'uom_id')::uuid,(plan->>'base_qty')::numeric,q->>'disposition_kind',q->>'reason',eid,plan->>'sheet_no',ap.request_id,(q->>'lot_id')::uuid);
    res := jsonb_build_object('disposition_id', rid, 'state', 'POSTED', 'site_id', sit, 'movement_ids', jsonb_build_array(out->>'movement_id'), 'journal_ids', jsonb_build_array(out->>'journal_id'),
             'value', out->>'value', 'currency', plan->>'currency', 'approved_ceiling', ap.ceiling, 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id,
             'enforcement_id', e.enforcement_id, 'approval_request_id', ap.request_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordDisposition',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c33.record-disposition.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RecordDisposition', 'inv.disposition', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. C-209 ApproveCountAdjustment: the difference stays on the lot counted
CREATE OR REPLACE FUNCTION api._count_adjustment_plan(p_tenant uuid, p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; cs record; ent uuid; cur text; did uuid; d record; o record; lines jsonb := '[]'::jsonb; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    SELECT c.id, c.observer_id, c.snapshot_at, c.location_id, s.id AS site_id, s.business_id INTO cs FROM inv.count_session c
      JOIN org.location l ON l.tenant_id = p_tenant AND l.id = c.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
     WHERE c.tenant_id = p_tenant AND c.id = (q->>'count_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'count_unknown' USING ERRCODE='23503'; END IF;
    SELECT e.id, e.base_currency INTO ent, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = cs.business_id AND be.association_period @> cs.snapshot_at;
    -- one discrepancy at a time, each by its key: one join over the whole list let the planner compare every line with every other
    FOR did IN SELECT x::uuid FROM jsonb_array_elements_text(q->'discrepancy_ids') x LOOP
        SELECT x.id, x.observation_id, x.snapshot_id, x.signed_base_delta, x.base_uom_id, x.basis_hash INTO d FROM inv.count_discrepancy x WHERE x.tenant_id = p_tenant AND x.id = did;
        IF NOT FOUND THEN RAISE EXCEPTION 'count_discrepancy_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.line_no, x.account_id INTO o FROM inv.count_observation x WHERE x.tenant_id = p_tenant AND x.id = d.observation_id AND x.parent_id = cs.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'count_discrepancy_unknown' USING ERRCODE='23503'; END IF;      -- of another count
        lines := lines || jsonb_build_array(jsonb_build_object('discrepancy_id', d.id, 'line_no', o.line_no, 'account_id', o.account_id,
                   'signed_base_delta', trim_scale(d.signed_base_delta)::text, 'base_uom_id', d.base_uom_id, 'basis_hash', d.basis_hash,
                   'watermark', (SELECT sn.movement_watermark FROM inv.serial_count_snapshot sn WHERE sn.tenant_id = p_tenant AND sn.id = d.snapshot_id))
                   || (SELECT jsonb_strip_nulls(jsonb_build_object('item_id', a.item_id, 'lot_id', a.lot_id)) FROM inv.stock_account a WHERE a.tenant_id = p_tenant AND a.id = o.account_id));
    END LOOP;
    SELECT jsonb_agg(x ORDER BY (x->>'line_no')::int) INTO lines FROM jsonb_array_elements(lines) x;
    content := jsonb_build_object('action', 'ApproveCountAdjustment', 'contract', 'c209.approve-count-adjustment.synthetic.r1', 'tenant_id', p_tenant, 'count_id', cs.id,
                   'snapshot_at', api._instant(cs.snapshot_at), 'location_id', cs.location_id, 'currency', cur, 'reason', q->>'reason', 'lines', lines);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('effect_digest', api._payload_hash(content), 'observer_id', cs.observer_id, 'site_id', cs.site_id, 'business_id', cs.business_id, 'entity_id', ent);
END $$;

CREATE OR REPLACE FUNCTION api.approve_count_adjustment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb; at timestamptz; snap timestamptz; ap record; e record;
        ent uuid; biz uuid; sit uuid; loc uuid; ln jsonb; bk record; bs record; pool record; delta numeric; val numeric; diff uuid; out jsonb; n int := 0; total numeric := 0;
        mids uuid[] := '{}'; jids uuid[] := '{}'; s bigint; res jsonb; st text; msg text; det text; hin text;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'approve_count_adjustment_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._count_adjustment_request(p_request);
    IF q->>'review_id' IS NULL THEN RAISE EXCEPTION 'approve_count_adjustment_request_invalid' USING ERRCODE='23514'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ApproveCountAdjustment acts only inside a live synthetic isolation context (K-152); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ApproveCountAdjustment', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ApproveCountAdjustment');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ApproveCountAdjustment');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.count_adjustment.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ApproveCountAdjustment', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'adjustment_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.count_adjustment'
               AND a.subject_id = (prior.result_projection->>'adjustment_id')::uuid AND a.action_key = 'ApproveCountAdjustment'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    plan := api._count_adjustment_plan(p_tenant, q);
    PERFORM api._aud_context(p_tenant);
    ent := (plan->>'entity_id')::uuid; biz := (plan->>'business_id')::uuid; sit := (plan->>'site_id')::uuid; loc := (plan->>'location_id')::uuid;
    snap := timestamptz 'epoch' + (plan->>'snapshot_at')::bigint * interval '1 microsecond';
    IF w.actor_id = (plan->>'observer_id')::uuid THEN RAISE EXCEPTION 'count_adjustment_by_the_counter' USING ERRCODE='23514'; END IF;
    -- one adjustment of a count at a time, and a discrepancy already booked is named before an approval is looked at or spent
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.count_adjustment:' || p_tenant::text || ':' || (q->>'count_id'), 0));
    IF EXISTS (SELECT FROM jsonb_array_elements_text(q->'discrepancy_ids') z WHERE EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id = p_tenant AND x.discrepancy_id = z::uuid)) THEN
        RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
    -- the approval the caller names, of exactly this adjustment
    SELECT r.id AS request_id, r.payload->>'amount' AS ceiling INTO ap FROM pol.review_decision d JOIN pol.action_request r ON r.tenant_id = p_tenant AND r.id = d.request_id
     WHERE d.tenant_id = p_tenant AND d.id = (q->>'review_id')::uuid AND d.decision = 'APPROVE' AND r.scope_id = root AND r.action_key = 'ApproveCountAdjustment' AND r.state = 'APPROVED'
       AND r.payload->>'effect_digest' = plan->>'effect_digest';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'HELD: COUNT_APPROVAL_HELD: a count difference needs an approval of exactly this count, these differences and this reason (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = ap.request_id AND d.decision = 'APPROVE' AND d.reviewer_id = (plan->>'observer_id')::uuid) THEN
        RAISE EXCEPTION 'count_adjustment_approved_by_the_counter' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ApproveCountAdjustment', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    diff := api._account_role_at(p_tenant, ent, biz, 'STOCK_COUNT_DIFFERENCE', snap);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(plan->'lines') x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.count_adjustment',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO inv.count_adjustment (id,tenant_id,occurrence_id,version,created_at,state,count_id,discrepancy_ids,review_id,reason)
      VALUES (rid,p_tenant,occ,1,at,'APPROVED',(q->>'count_id')::uuid,q->'discrepancy_ids',(q->>'review_id')::uuid,q->>'reason');
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := (ln->>'line_no')::int; delta := (ln->>'signed_base_delta')::numeric;
            SELECT * INTO bk FROM api._stock_account_state(p_tenant, (ln->>'account_id')::uuid);
            IF bk.watermark <> ln->>'watermark' THEN
                RAISE EXCEPTION 'HELD: COUNT_STOCK_MOVED: goods moved on this stock after the moment of the count; re-entry a new count' USING ERRCODE='55000'; END IF;
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
            val := NULL;
            IF delta > 0 THEN
                SELECT * INTO pool FROM api._stock_pool_totals(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
                IF pool.qty <= 0 THEN
                    RAISE EXCEPTION 'HELD: COUNT_SURPLUS_NO_AVERAGE: more goods than the books where the books hold none have no average value; re-entry K-141, or a receipt or an opening for them' USING ERRCODE='55000'; END IF;
                val := trim_scale(div(2 * pool.value * delta * 100000000 + pool.qty, 2 * pool.qty) * 0.00000001);      -- half-up at 8 places, exact
                IF val <= 0 THEN RAISE EXCEPTION 'HELD: COUNT_SURPLUS_ZERO_VALUE: the difference is worth less than the books can hold (K-141)' USING ERRCODE='55000'; END IF;
            END IF;
            out := api._post_stock_movement(p_tenant, occ, 'inv.count_discrepancy:' || n, e.policy_version_id, snap,
                     jsonb_build_object('direction', CASE WHEN delta > 0 THEN 'RECEIPT' ELSE 'ISSUE' END, 'entity_id', ent, 'business_id', biz, 'location_id', loc, 'item_id', ln->>'item_id',
                        'qty', trim_scale(abs(delta))::text, 'uom_id', ln->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', diff,
                        'method_version_ref', bs.method_version_ref) || CASE WHEN delta > 0 THEN jsonb_build_object('value', val::text) ELSE '{}'::jsonb END
                        || CASE WHEN ln ? 'lot_id' THEN jsonb_build_object('lot_id', ln->>'lot_id') ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
            INSERT INTO inv.count_adjustment_line (id,tenant_id,adjustment_id,discrepancy_id,action_request_id,review_id,movement_id,journal_id,approved_basis_hash,signed_base_delta)
              VALUES (gen_random_uuid(),p_tenant,rid,(ln->>'discrepancy_id')::uuid,ap.request_id,(q->>'review_id')::uuid,(out->>'movement_id')::uuid,(out->>'journal_id')::uuid,ln->>'basis_hash',delta);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    IF total > ap.ceiling::numeric THEN
        RAISE EXCEPTION 'HELD: COUNT_ABOVE_APPROVAL_HELD: the differences are worth % now, more than the approved %; re-entry a new approval', trim_scale(total), ap.ceiling USING ERRCODE='55000'; END IF;
    res := jsonb_build_object('adjustment_id', rid, 'state', 'APPROVED', 'count_id', q->>'count_id', 'site_id', sit, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids),
             'total', trim_scale(total)::text, 'currency', plan->>'currency', 'approved_ceiling', ap.ceiling, 'effect_digest', plan->>'effect_digest', 'policy_version_id', e.policy_version_id,
             'enforcement_id', e.enforcement_id, 'approval_request_id', ap.request_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ApproveCountAdjustment',p_idempotency_key,h,'RECORDED',w.actor_id,root,'c209.approve-count-adjustment.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ApproveCountAdjustment', 'inv.count_adjustment', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
