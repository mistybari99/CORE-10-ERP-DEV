-- PROVISIONAL NUMBER (CLAUDE-DUET-MST-BUILD-01; Center K-133, Owner approval E-125 2026-12-22 22:18Z). 115 only makes this patch contiguous
-- with canonical (ledger ends at 114: 113 E1 journal engine, 114 Owner reads) so it tests alone; it is NOT reserved and it competes with no
-- admitted number. The integrator assigns the real number at rehearsal on the Migration numbers issue #113 (the 2026-12-23 L0 rehearsal
-- placed it at 135; illustrative only). Never apply it as 113.
-- The suite finds the file by name (NNN_b03_business_item_profile.sql). Creates new objects only; replaces no function.
--
-- K-133 sections 1, 2 and 4: one item identity (062 mdm.item, tenant-wide) with a per-business operating profile, so the same thing can be
-- stock for sale in one business and equipment in another, without rewriting history.
--   * T mdm.business_item_profile: append-only revisions per (tenant, business, item): roles, capabilities, accounting class, tracking,
--     valuation, negative-stock setting, stock / purchase / sales units, state ACTIVE | SUSPENDED. The revision in force at an instant is the
--     latest revision whose effective_from <= that instant (no effective_to column: the table is append-only, the end is the next revision).
--     FORCE RLS, producer-guarded (only the writer, as c10_definer, inserts), no UPDATE / DELETE / TRUNCATE (iam.reject_identity_retarget),
--     every row carries this database's live synthetic marker (synthetic databases only until the marker rule changes).
--   * C-311 SetBusinessItemProfile (api.set_business_item_profile): creates revision 1 or the next revision, or suspends. K-1 HELD AT BIRTH:
--     the writer refuses 55000 SET_BUSINESS_ITEM_PROFILE_HELD while its iam.grantable_action row is HELD; it turns on only when that row is
--     moved to SUPPORTED with iam._promote_grantable_action (112, K-130) in an admitted migration. No change to the writer is needed then.
--   * api._item_profile_at(tenant, business, item, at): internal resolver for the engines (E2 stock, E3 opening, E4 receipt, W2): the
--     revision in force, or 55000 ITEM_PROFILE_MISSING / ITEM_PROFILE_SUSPENDED. Never a silent default. Executable by c10_definer only.
--
-- Command order: READ COMMITTED (C1E03), bound subject, request shape (business_id, item_id, idempotency key), tenant ACTIVE, K-1 registry
-- state, the business's current BUSINESS scope with a current chain, authority at that scope (api._mint_scoped: an action grant at the
-- business; reading never gives writing, the Owner too needs the grant), resource admission, idempotent receipt (same key + payload = the same
-- result; changed payload or another actor = 23505), then the fields (23514 item_profile_request_invalid), compatibility (23514 named),
-- held branches (55000 named), references (23503), expected revision (23514 item_profile_revision_conflict), one occurrence, one receipt,
-- one row, one audit record.
--
-- Compatibility (K-133 section 4): roles a non-empty set of RAW_MATERIAL, SELLABLE, PACKAGING, EQUIPMENT; can_stock requires INVENTORY and
-- INVENTORY requires can_stock (one costed unit is never stock and asset at once); ASSET and EXPENSE require can_stock false; ASSET requires
-- the EQUIPMENT role; can_sell requires SELLABLE; can_manufacture requires SELLABLE or RAW_MATERIAL; can_rent / can_maintain require
-- EQUIPMENT; an item whose kind is SERVICE allows no stock and no ASSET.
-- Held branches (55000, fail closed, each with its re-entry):
--   TRACKING_MODE_HELD           LOT / SERIAL and expiry_required: until E7 (lots, TR-D) is live.
--                                The tracking authority stays 055 pol.tracking_version (scoped tracking requirement, TR chain 066/079-082);
--                                this column only records BULK until then. Lifting the hold is reconciled in that branch: the profile may
--                                narrow, never contradict, the pol.tracking_version requirement in force, so two tracking authorities are
--                                never both live (Directive 03 review).
--   MANUFACTURE_CAPABILITY_HELD  can_manufacture: until Control names the business production capability checked in pro.capability_assignment.
--   ACCOUNT_OVERRIDE_HELD        account_override_id: the business default account for the class is used; per-item override after FIN defaults.
--   VARIANT_BRANCH_HELD          variant_id: the C032 variant branch (as 062).
--   CLASS_CHANGE_HELD            a successor that changes accounting_class or can_stock: on-hand by business
--                                does not exist before E2 and a class change needs a review (K-133 change effects); until then refused.
--   VALUATION_METHOD_HELD        anything but MOVING_AVERAGE (until FIN admits more).
-- Not decided here (needs-owner, K-133 item 2): when equipment is an asset or an expense. No money threshold is invented: the caller picks
-- ASSET or EXPENSE per item per business.
-- Units: the stock unit must be the item's base unit (062); a purchase or sales unit other than the stock unit needs a conversion between it
-- and the stock unit (global or for this item) published in 062 mdm.conversion and in force at effective_from.
-- effective_from: strict ISO-8601 with an offset, at most 366 days ahead (as 062 PublishConversion), later than the previous revision's.
-- Revision 1 may start up to 5 s before the database clock (as 062); every later revision and every suspension starts at or after the clock,
-- so nothing an engine has already read is replaced (prospective only). Disclosed choice: a revision scheduled ahead is final; nothing may start
-- before it, and cancelling a scheduled revision is not built (it needs its own reviewed branch). Schedule far ahead only deliberately.
-- Renumbering: the integrator changes the file name AND handler_migration '115' in both registry INSERTs at the end (the promotion
-- function matches it exactly).
-- The resolver checks the profile only; each engine caller (E2/E3/E4/W2) still proves its own business scope is current.
-- Not here (other lanes): K-134 Master edits (Lead), engine preconditions in E2/E3/E4/W2 (their writers call the resolver), the read
-- api.ui_business_item_profiles (L4 codex-connector), the screen (L3 codex-screens), CI wiring and the K-3 slice (L0).
-- Tests: tests/b03-itemprofile-postgres.mjs.

DO $$ BEGIN
    IF to_regclass('mdm.item') IS NULL OR to_regclass('mdm.unit') IS NULL OR to_regclass('mdm.conversion') IS NULL
       OR to_regclass('org.business') IS NULL OR to_regclass('iam.grantable_action_history') IS NULL
       OR to_regprocedure('iam._promote_grantable_action(text,text,text,text)') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL OR to_regprocedure('sas.live_synthetic_marker()') IS NULL
       OR to_regprocedure('sas.resource_admission(text)') IS NULL OR to_regprocedure('api._payload_hash(jsonb)') IS NULL
       OR to_regprocedure('api._instant(timestamptz)') IS NULL OR to_regprocedure('iam.reject_identity_retarget()') IS NULL THEN
        RAISE EXCEPTION 'business item profile requires 038, 044, 046, 049, 050, 051, 061, 062 and 112' USING ERRCODE='55000'; END IF;
    IF to_regclass('mdm.business_item_profile') IS NOT NULL THEN RAISE EXCEPTION 'mdm.business_item_profile already exists' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. table
CREATE TABLE mdm.business_item_profile (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    business_id uuid NOT NULL,
    item_id uuid NOT NULL,
    variant_id uuid CHECK (variant_id IS NULL),
    revision bigint NOT NULL CHECK (revision >= 1),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    state text NOT NULL CHECK (state IN ('ACTIVE','SUSPENDED')),
    roles text[] NOT NULL CHECK (cardinality(roles) BETWEEN 1 AND 4 AND roles <@ ARRAY['RAW_MATERIAL','SELLABLE','PACKAGING','EQUIPMENT']::text[]
                                 AND array_position(roles, NULL) IS NULL),
    can_buy boolean NOT NULL,
    can_sell boolean NOT NULL,
    can_stock boolean NOT NULL,
    can_manufacture boolean NOT NULL CHECK (NOT can_manufacture),          -- MANUFACTURE_CAPABILITY_HELD
    can_rent boolean NOT NULL,
    can_maintain boolean NOT NULL,
    accounting_class text NOT NULL CHECK (accounting_class IN ('INVENTORY','ASSET','EXPENSE')),
    tracking_mode text NOT NULL CHECK (tracking_mode = 'BULK'),            -- TRACKING_MODE_HELD (LOT, SERIAL)
    expiry_required boolean NOT NULL CHECK (NOT expiry_required),          -- TRACKING_MODE_HELD
    valuation_method text NOT NULL CHECK (valuation_method = 'MOVING_AVERAGE'),
    negative_stock_allowed boolean NOT NULL,
    stock_uom_id uuid NOT NULL,
    purchase_uom_id uuid NOT NULL,
    sales_uom_id uuid NOT NULL,
    account_override_id uuid CHECK (account_override_id IS NULL),          -- ACCOUNT_OVERRIDE_HELD
    predecessor_id uuid,
    -- no review reference column: a class change is CLASS_CHANGE_HELD; the review branch adds its own column and C045 census class
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    -- K-133 section 4 compatibility, also enforced here so no producer can store a forbidden pair
    CONSTRAINT bip_stock_is_inventory CHECK (can_stock = (accounting_class = 'INVENTORY')),
    CONSTRAINT bip_asset_is_equipment CHECK (accounting_class <> 'ASSET' OR 'EQUIPMENT' = ANY(roles)),
    CONSTRAINT bip_sell_needs_sellable CHECK (NOT can_sell OR 'SELLABLE' = ANY(roles)),
    CONSTRAINT bip_rent_maintain_need_equipment CHECK (NOT (can_rent OR can_maintain) OR 'EQUIPMENT' = ANY(roles)),
    CONSTRAINT bip_negative_needs_stock CHECK (NOT negative_stock_allowed OR can_stock),
    CONSTRAINT bip_revision_chain CHECK ((revision = 1) = (predecessor_id IS NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, business_id, item_id, revision),
    UNIQUE (tenant_id, business_id, item_id, effective_from),
    UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, stock_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, purchase_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, sales_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, predecessor_id) REFERENCES mdm.business_item_profile(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bip_item ON mdm.business_item_profile(tenant_id, item_id);
CREATE INDEX bip_stock_uom ON mdm.business_item_profile(tenant_id, stock_uom_id);
CREATE INDEX bip_purchase_uom ON mdm.business_item_profile(tenant_id, purchase_uom_id);
CREATE INDEX bip_sales_uom ON mdm.business_item_profile(tenant_id, sales_uom_id);
CREATE INDEX bip_predecessor ON mdm.business_item_profile(tenant_id, predecessor_id) WHERE predecessor_id IS NOT NULL;
CREATE INDEX bip_marker ON mdm.business_item_profile(synthetic_marker_id);

-- ---------------------------------------------------------------- 2. producer guard, history, RLS, privileges
CREATE FUNCTION mdm.guard_business_item_profile_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: ITEM_PROFILE_PRODUCER_ONLY: mdm.business_item_profile is produced only by api.set_business_item_profile (C-311 SetBusinessItemProfile); re-entry another producer only with its own K-1 row, K-3 owner and independent review'
            USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_business_item_profile_producer BEFORE INSERT ON mdm.business_item_profile
    FOR EACH ROW EXECUTE FUNCTION mdm.guard_business_item_profile_insert();
CREATE TRIGGER preserve_business_item_profile_history BEFORE UPDATE OR DELETE OR TRUNCATE ON mdm.business_item_profile
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE mdm.business_item_profile ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON mdm.business_item_profile FROM PUBLIC;
GRANT SELECT, INSERT ON mdm.business_item_profile TO c10_definer;
-- visible and writable only under this database's live synthetic marker, as 061 mdm.unit (review N-M1 of #390): once the marker is no longer
-- live, the profiles disappear with the units they name
CREATE POLICY c10_definer_select ON mdm.business_item_profile FOR SELECT TO c10_definer
    USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON mdm.business_item_profile FOR INSERT TO c10_definer
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
REVOKE ALL ON FUNCTION mdm.guard_business_item_profile_insert() FROM PUBLIC;

-- ---------------------------------------------------------------- 3. resolver (internal, for the engines)
CREATE FUNCTION api._item_profile_at(p_tenant uuid, p_business uuid, p_item uuid, p_at timestamptz) RETURNS mdm.business_item_profile
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE p mdm.business_item_profile;
BEGIN
    IF p_tenant IS NULL OR p_business IS NULL OR p_item IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN
        RAISE EXCEPTION 'ITEM_PROFILE_MISSING' USING ERRCODE='55000'; END IF;
    SELECT x.* INTO p FROM mdm.business_item_profile x
     WHERE x.tenant_id=p_tenant AND x.business_id=p_business AND x.item_id=p_item AND x.effective_from<=p_at
     ORDER BY x.effective_from DESC, x.revision DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_PROFILE_MISSING' USING ERRCODE='55000'; END IF;
    IF p.state='SUSPENDED' THEN RAISE EXCEPTION 'ITEM_PROFILE_SUSPENDED' USING ERRCODE='55000'; END IF;
    RETURN p;
END $$;
REVOKE ALL ON FUNCTION api._item_profile_at(uuid, uuid, uuid, timestamptz) FROM PUBLIC;
ALTER FUNCTION api._item_profile_at(uuid, uuid, uuid, timestamptz) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._item_profile_at(uuid, uuid, uuid, timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 4. C-311 SetBusinessItemProfile (K-1 HELD at birth)
-- Request (ACTIVE): business_id, item_id, expected_revision (0 for the first), effective_from, roles, can_buy, can_sell, can_stock,
--   can_manufacture, can_rent, can_maintain, accounting_class, tracking_mode, expiry_required, valuation_method, negative_stock_allowed,
--   stock_uom_id, purchase_uom_id, sales_uom_id; optional state 'ACTIVE', account_override_id and variant_id (both held when not null).
-- Request (SUSPENDED): business_id, item_id, expected_revision, effective_from, state 'SUSPENDED'; the settings are carried from the previous
--   revision. A suspended item is resumed with a new ACTIVE revision.
-- Result: profile_id, revision, state, command_receipt_id, audit_seq, replayed.
CREATE FUNCTION api.set_business_item_profile(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
        n record;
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
                      'effective_from','state','account_override_id','variant_id'])))
          AND (NOT q ? 'state' OR jsonb_typeof(q->'state') = 'string') AND st IN ('ACTIVE','SUSPENDED')
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso;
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
        ok := NOT EXISTS (SELECT FROM unnest(settings || ARRAY['account_override_id','variant_id']) k WHERE q ? k AND jsonb_typeof(q->k) <> 'null');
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
            negative_stock_allowed,stock_uom_id,purchase_uom_id,sales_uom_id,account_override_id,predecessor_id,command_receipt_id,synthetic_marker_id)
          VALUES (pid,p_tenant,1,at,at,biz,itm,NULL,prev.revision+1,ef,'SUSPENDED',prev.roles,prev.can_buy,prev.can_sell,prev.can_stock,prev.can_manufacture,
            prev.can_rent,prev.can_maintain,prev.accounting_class,prev.tracking_mode,prev.expiry_required,prev.valuation_method,prev.negative_stock_allowed,
            prev.stock_uom_id,prev.purchase_uom_id,prev.sales_uom_id,NULL,prev.id,rcp,mk);
    ELSE
        INSERT INTO mdm.business_item_profile (id,tenant_id,version,created_at,updated_at,business_id,item_id,variant_id,revision,effective_from,state,roles,
            can_buy,can_sell,can_stock,can_manufacture,can_rent,can_maintain,accounting_class,tracking_mode,expiry_required,valuation_method,
            negative_stock_allowed,stock_uom_id,purchase_uom_id,sales_uom_id,account_override_id,predecessor_id,command_receipt_id,synthetic_marker_id)
          VALUES (pid,p_tenant,1,at,at,biz,itm,NULL,coalesce(prev.revision,0)+1,ef,'ACTIVE',rl,(q->>'can_buy')::boolean,(q->>'can_sell')::boolean,
            (q->>'can_stock')::boolean,(q->>'can_manufacture')::boolean,(q->>'can_rent')::boolean,(q->>'can_maintain')::boolean,q->>'accounting_class',
            q->>'tracking_mode',(q->>'expiry_required')::boolean,q->>'valuation_method',(q->>'negative_stock_allowed')::boolean,
            (q->>'stock_uom_id')::uuid,(q->>'purchase_uom_id')::uuid,(q->>'sales_uom_id')::uuid,NULL,prev.id,rcp,mk);
    END IF;
    s := api._append_audit(p_tenant, bscope, w.actor_id, occ, 'SetBusinessItemProfile', 'mdm.business_item_profile', pid, h);
    RETURN QUERY SELECT pid, coalesce(prev.revision, 0) + 1, st, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.set_business_item_profile(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.set_business_item_profile(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.set_business_item_profile(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 5. registry (K-1 HELD at birth, K-5)
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SetBusinessItemProfile','NONMONETARY','set_business_item_profile','115','HELD',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('SetBusinessItemProfile','MANDATORY','{set_business_item_profile}','115','K-133 C-311 per-business item profile (Owner E-125); an engine precondition for E2/E3/E4/W2');
