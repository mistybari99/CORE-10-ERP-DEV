-- 155 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES; card B5-3): the counter sale.
-- Sources: Master C-040 CommitOrder (request and result unchanged), T-058 com.customer_order, T-072 com.order_line, FE-009, FE-013, FE-014, FE-092; the
-- Owner's L2-sale order (income and cost of goods by the E5 issue path); H-20.3, H-21.2 (a), H-21.34; K-149 with 152 (account roles). Points for control
-- are in K_Corrections with the lane's others.
--
-- What one CommitOrder does, in one transaction, for goods handed over at the counter:
--   * the goods leave the location the counter sells from, first expiry first out: per line (and lot) one stock movement with its journal
--     Dr COST_OF_GOODS / Cr the item's inventory account, by the engine and helpers of IssueStock (140, 143);
--   * one revenue journal: Dr CUSTOMER_RECEIVABLE (what is to be paid), Dr SALES_DISCOUNT (what was given away), Cr SALES_REVENUE (list value);
--   * the customer's open item on the receivable line. Cash is a second command, RecordCashTender: a sale never says money came in;
--   * T com.customer_order and T com.order_line; one occurrence, one receipt, one audit row.
-- C-040 says "excluded unconditional slots: INV_MOVEMENT" and "FIN recognition only independent certified business condition". The condition here is
-- the hand-over itself: channel COUNTER with delivery_method HAND_OVER. Every other channel or method is HELD, and so is a reservation (there is
-- nothing to reserve: reservation_ids is always empty).
--
-- Rules:
--   * The server's price: price_version_id must be the list in force at this moment, and the line's item and unit must be on it. requested_price may
--     only be lower: the difference is a discount, at most max_discount_percent of the list price (153). Tax is zero until B07.
--   * A line's list value and its value to pay are rounded to two decimals, half away from zero; the discount is their difference.
--   * On an OPEN cash shift, in the shift's currency. Authority at the shift's SITE; the seller need not be the cashier.
--   * Whoever is not the walk-in customer must be a customer of the business. Whoever is or was the walk-in customer never gets credit; a named
--     customer does only where customer_credit_allowed says so. A drawer with an unpaid sale that is not on credit starts no other sale, unless
--     walk_in_unpaid_stops_next_sale is off.
--   * The clock of the sale is the server's, read after every lock.
--   * No stock below zero, no expired lot, open fiscal period, exact unit conversion: the engines' own refusals, with the line in DETAIL.
-- Held, disclosed: services and items without stock, menus, benefits, subscriptions, quotes, discount reviews, outside orders, serial numbers, a chosen lot, a credit
--   limit, cancel and return (CancelOrder, AcceptReturn: B5-4). ReverseMovement does not take a sale back: it is not one of
--   api._reversible_stock_sources(). FE-083 (an evidence subject order_id) has no column yet and stays closed.
-- Lock order: authority, key, com.sales_setting (share), com.price_rule (share), pay.cash_custodian, fin.account_role (share), profiles and stock pools,
--   com.order_code, then the engines' own.
-- The open item is written under the flag of the payment writers (c10.w3_payment_writer, 137): the sale is their third producer beside the supplier
--   invoice and the payments. K-3: replaces no function. Renumbering: the file name and the two '155' in the registry rows at the end.
-- Tests: tests/b05-counter-sale-postgres.mjs (receipt key b05_counter_sale_postgres).

DO $check$ BEGIN
    IF to_regclass('com.price_rule') IS NULL OR to_regprocedure('api._cash_shift_position(uuid,uuid)') IS NULL OR to_regprocedure('api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)') IS NULL
       OR to_regprocedure('pay.check_w3_allocation_tender()') IS NULL THEN
        RAISE EXCEPTION '155 requires 143, 137, 149 and 154' USING ERRCODE='55000'; END IF;
    IF to_regclass('com.customer_order') IS NOT NULL THEN RAISE EXCEPTION '155 expects no customer order before it' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE com.customer_order (                                          -- T-058
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    entity_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    order_code text NOT NULL CHECK (order_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
    price_version_ref uuid NOT NULL,
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    channel text NOT NULL CONSTRAINT customer_order_channel CHECK (channel = 'COUNTER'),
    external_order_id text,
    external_namespace_key text,
    state text NOT NULL CONSTRAINT customer_order_state CHECK (state = 'COMMITTED'),
    cash_shift_id uuid,
    -- what the counter needs beside T-058
    delivery_method text NOT NULL CONSTRAINT customer_order_delivery CHECK (delivery_method = 'HAND_OVER'),
    business_id uuid NOT NULL,
    site_id uuid NOT NULL,
    location_id uuid NOT NULL,
    code_prefix text NOT NULL,
    code_no bigint NOT NULL CHECK (code_no >= 1),
    sold_at timestamptz NOT NULL CHECK (isfinite(sold_at)),
    sold_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    on_credit boolean NOT NULL,
    gross_amount numeric(38,8) NOT NULL CHECK (gross_amount > 0),
    discount_amount numeric(38,8) NOT NULL CHECK (discount_amount >= 0),
    net_amount numeric(38,8) NOT NULL CHECK (net_amount >= 0),
    occurrence_id uuid NOT NULL,
    journal_id uuid NOT NULL,
    open_item_id uuid,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT customer_order_one_code UNIQUE (tenant_id, entity_id, order_code),
    CONSTRAINT customer_order_one_number UNIQUE (tenant_id, entity_id, code_prefix, code_no),
    CONSTRAINT customer_order_one_outside UNIQUE (tenant_id, external_namespace_key, external_order_id),
    CONSTRAINT customer_order_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT customer_order_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT customer_order_one_journal UNIQUE (tenant_id, journal_id),
    CONSTRAINT customer_order_one_open_item UNIQUE (tenant_id, open_item_id),
    CONSTRAINT customer_order_outside_held CHECK (external_order_id IS NULL AND external_namespace_key IS NULL),
    CONSTRAINT customer_order_counter_on_a_shift CHECK (channel <> 'COUNTER' OR cash_shift_id IS NOT NULL),
    CONSTRAINT customer_order_adds_up CHECK (gross_amount = discount_amount + net_amount),
    CONSTRAINT customer_order_owes_what_is_net CHECK ((net_amount > 0) = (open_item_id IS NOT NULL)),
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, customer_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, price_version_ref) REFERENCES com.price_rule(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, cash_shift_id) REFERENCES pay.cash_shift(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT customer_order_place FOREIGN KEY (tenant_id, site_id, location_id) REFERENCES org.location(tenant_id, site_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, open_item_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX customer_order_customer ON com.customer_order (tenant_id, customer_id, sold_at);
CREATE INDEX customer_order_price ON com.customer_order (tenant_id, price_version_ref);
CREATE INDEX customer_order_shift ON com.customer_order (tenant_id, cash_shift_id);
CREATE INDEX customer_order_day ON com.customer_order (tenant_id, business_id, sold_at);
CREATE INDEX customer_order_site ON com.customer_order (tenant_id, site_id, location_id);
CREATE INDEX customer_order_seller ON com.customer_order (sold_by);
CREATE INDEX customer_order_marker ON com.customer_order (synthetic_marker_id);

CREATE TABLE com.order_line (                                              -- T-072; unit_price is the list price, discount and tax are for the line
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    order_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),
    uom_id uuid NOT NULL,
    unit_price numeric(38,8) NOT NULL CHECK (unit_price > 0),
    discount numeric(38,8) NOT NULL CHECK (discount >= 0),
    tax numeric(38,8) NOT NULL CONSTRAINT order_line_tax_held CHECK (tax = 0),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    gross_amount numeric(38,8) NOT NULL CHECK (gross_amount > 0),
    net_amount numeric(38,8) NOT NULL CHECK (net_amount >= 0),
    UNIQUE (tenant_id, id),
    CONSTRAINT order_line_one_number UNIQUE (tenant_id, order_id, line_no),
    CONSTRAINT order_line_one_key UNIQUE (tenant_id, order_id, line_key),
    CONSTRAINT order_line_adds_up CHECK (gross_amount = discount + net_amount),
    FOREIGN KEY (tenant_id, order_id) REFERENCES com.customer_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX order_line_item ON com.order_line (tenant_id, item_id);
CREATE INDEX order_line_uom ON com.order_line (tenant_id, uom_id);

DO $guard$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['customer_order','order_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_com_producer BEFORE INSERT ON com.%I FOR EACH ROW EXECUTE FUNCTION com.guard_com_producer()', t);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON com.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE com.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON com.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON com.%I TO c10_definer', t);
    END LOOP;
END $guard$;
CREATE POLICY c10_definer_select ON com.customer_order FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON com.customer_order FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON com.order_line FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON com.order_line FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);

-- the links that waited for these two tables (their own holds stay: no producer is added here)
ALTER TABLE inv.fefo_exception ADD CONSTRAINT fefo_exception_order_id_fkey FOREIGN KEY (tenant_id, order_id) REFERENCES com.customer_order(tenant_id, id) ON DELETE RESTRICT;   -- FE-009
CREATE INDEX fefo_exception_order_id_idx ON inv.fefo_exception (tenant_id, order_id);
ALTER TABLE pay.tender_allocation ADD CONSTRAINT tender_allocation_order_id_fkey FOREIGN KEY (tenant_id, order_id) REFERENCES com.customer_order(tenant_id, id) ON DELETE RESTRICT;   -- FE-013
CREATE INDEX tender_allocation_order_id_idx ON pay.tender_allocation (tenant_id, order_id);
ALTER TABLE pay.tender_allocation_line ADD CONSTRAINT tender_allocation_line_order_id_fkey FOREIGN KEY (tenant_id, order_id) REFERENCES com.customer_order(tenant_id, id) ON DELETE RESTRICT;   -- FE-014
CREATE INDEX tender_allocation_line_order_id_idx ON pay.tender_allocation_line (tenant_id, order_id);
ALTER TABLE ops.configuration_source_member ADD CONSTRAINT configuration_source_member_com_order_line_fkey FOREIGN KEY (tenant_id, com_order_line_id) REFERENCES com.order_line(tenant_id, id) ON DELETE RESTRICT;   -- FE-092
CREATE INDEX configuration_source_member_com_order_line ON ops.configuration_source_member (tenant_id, com_order_line_id) WHERE com_order_line_id IS NOT NULL;

-- ---------------------------------------------------------------- 2. helpers (private)
-- C-040 in one canonical form (pure: it reads no table): {customer_id, price_version_id, cash_shift_id, currency, channel, delivery_method, lines [{line_key, item_id,
-- uom_id, qty, requested_price}], held [the members r1 does not carry]}. 23514 commit_order_request_invalid, DETAIL the member or the line.
CREATE FUNCTION api._commit_order_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; bad text; held text[]; hm text[] := ARRAY['external_order_id','external_namespace_key','subscription_id','accepted_quote_id','accepted_quote_revision','quote_acceptance_evidence_id','discount_review_id'];
        hl text[] := ARRAY['service_ref','benefit_ref','menu_selection'];
BEGIN
    SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x NOT IN ('customer_id','price_version_id','cash_shift_id','order_lines','currency','channel','delivery_method') AND x <> ALL (hm) ORDER BY x LIMIT 1;
    bad := coalesce(bad, CASE WHEN ops._s4_uuid(q->'customer_id') IS NOT TRUE THEN 'customer_id' WHEN ops._s4_uuid(q->'price_version_id') IS NOT TRUE THEN 'price_version_id' WHEN ops._s4_uuid(q->'cash_shift_id') IS NOT TRUE THEN 'cash_shift_id'
        WHEN NOT coalesce(jsonb_typeof(q->'currency') = 'string' AND (q->>'currency') COLLATE "C" ~ '^[A-Z]{3}$', false) THEN 'currency'
        WHEN NOT coalesce(jsonb_typeof(q->'channel') = 'string' AND (q->>'channel') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN 'channel'
        WHEN NOT coalesce(jsonb_typeof(q->'delivery_method') = 'string' AND (q->>'delivery_method') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN 'delivery_method'
        WHEN jsonb_typeof(q->'order_lines') IS DISTINCT FROM 'array' THEN 'order_lines' END);
    IF bad IS NULL AND jsonb_array_length(q->'order_lines') NOT BETWEEN 1 AND 1000 THEN bad := 'order_lines'; END IF;
    IF bad IS NULL THEN
        SELECT 'line '||t.o INTO bad FROM jsonb_array_elements(q->'order_lines') WITH ORDINALITY t(e, o)
         WHERE CASE WHEN jsonb_typeof(t.e) <> 'object' THEN true ELSE
                 NOT coalesce(jsonb_typeof(t.e->'line_key') = 'string' AND (t.e->>'line_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
                              AND jsonb_typeof(t.e->'qty') = 'string' AND (t.e->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,11})([.][0-9]{1,12})?$' AND (t.e->>'qty') COLLATE "C" ~ '[1-9]'
                              AND (NOT t.e ? 'requested_price' OR (jsonb_typeof(t.e->'requested_price') = 'string' AND (t.e->>'requested_price') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,8})?$')), false)
                 OR EXISTS (SELECT FROM jsonb_object_keys(t.e) y WHERE y NOT IN ('line_key','item_id','uom_id','qty','requested_price') AND y <> ALL (hl))
                 OR (NOT t.e ?| hl AND NOT coalesce(ops._s4_uuid(t.e->'item_id') AND ops._s4_uuid(t.e->'uom_id'), false)) END
         ORDER BY t.o LIMIT 1;
    END IF;
    IF bad IS NULL THEN
        SELECT 'line '||t.o INTO bad FROM (SELECT o, row_number() OVER (PARTITION BY e->>'line_key' ORDER BY o) k FROM jsonb_array_elements(q->'order_lines') WITH ORDINALITY y(e, o)) t WHERE t.k > 1 ORDER BY t.o LIMIT 1; END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    held := ARRAY(SELECT x FROM unnest(hm) x WHERE q ? x) || ARRAY(SELECT DISTINCT x FROM jsonb_array_elements(q->'order_lines') e, unnest(hl) x WHERE e ? x ORDER BY x);
    RETURN jsonb_build_object('customer_id', lower(q->>'customer_id'), 'price_version_id', lower(q->>'price_version_id'), 'cash_shift_id', lower(q->>'cash_shift_id'), 'currency', q->>'currency', 'channel', q->>'channel',
        'delivery_method', q->>'delivery_method', 'held', to_jsonb(held),
        'lines', (SELECT jsonb_agg(jsonb_build_object('line_key', e->>'line_key', 'item_id', lower(e->>'item_id'), 'uom_id', lower(e->>'uom_id'), 'qty', trim_scale((e->>'qty')::numeric)::text,
                                                      'requested_price', trim_scale((e->>'requested_price')::numeric)::text) ORDER BY o) FROM jsonb_array_elements(q->'order_lines') WITH ORDINALITY y(e, o)));
END $$;

-- the location a site's counter sells from: the one its settings name, or its only location; else 55000 SELL_FROM_MISSING
CREATE FUNCTION api._sell_from(p_tenant uuid, p_setting uuid, p_site uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE l uuid; n bigint;
BEGIN
    SELECT z.location_id INTO l FROM com.sales_setting_site z WHERE z.tenant_id = p_tenant AND z.sales_setting_id = p_setting AND z.site_id = p_site;
    IF l IS NULL THEN SELECT count(*), (array_agg(o.id))[1] INTO n, l FROM org.location o WHERE o.tenant_id = p_tenant AND o.site_id = p_site AND o.state = 'ACTIVE';
        IF n <> 1 THEN RAISE EXCEPTION 'HELD: SELL_FROM_MISSING: the site has % locations and none is named to sell from; re-entry SetSalesSettings sell_from', n USING ERRCODE='55000'; END IF; END IF;
    RETURN l;
END $$;

-- what a customer still has to pay for an order: 0 when it was free
CREATE FUNCTION api._order_unpaid(p_tenant uuid, p_open_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT i.original_amount - coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END)
                                                           FROM fin.open_item_allocation a WHERE a.tenant_id = p_tenant AND a.open_item_id = i.id), 0)
                       FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = p_open_item), 0)
$$;

-- ---------------------------------------------------------------- 3. CommitOrder (C-040)
-- Result: order_id, order_code, gross_amount, discount_amount, net_amount, command_receipt_id, audit_seq, replayed. The receipt's projection is the Master's:
--   {order_id, reservation_ids: []}. order_code: <site code>-<yymmdd of the business day>-<number>, without gaps per legal entity, site code and day.
-- Refusals after authority, in this order: 23514 commit_order_request_invalid (DETAIL); 55000 SYNTHETIC_CONTEXT_REQUIRED; under the key the stored result or 23505; 55000
--   SALE_MEMBER_HELD, SALE_CHANNEL_HELD, SALE_DELIVERY_HELD; 55000 SALES_SETTINGS_MISSING; 23514 sale_shift_not_open, sale_currency_mismatch,
--   sale_customer_not_a_customer; 23514 sale_unpaid_before_next; 55000 SELL_FROM_MISSING; 55000 ACCOUNT_ROLE_UNASSIGNED; 23514 sale_site_not_active, 55000 BUSINESS_TIMEZONE_HELD (143), SALE_POLICY_HELD; 55000 PRICE_LIST_MISSING; 23514
--   sale_price_version_not_in_force; per line (DETAIL) 23514 sale_item_not_on_price_list, sale_price_above_list, sale_discount_above_limit, sale_amount_too_small,
--   sale_item_not_sold_here, and those of the unit, lot and stock helpers; those of the two engines.
CREATE FUNCTION api.commit_order(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (order_id uuid, order_code text, gross_amount text, discount_amount text, net_amount text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); sc uuid; w record; prior ops.command_receipt; mk uuid;
        shift uuid; pos jsonb; ent uuid; biz uuid; sit uuid; loc uuid; cust uuid; st com.sales_setting; psc uuid; pr com.price_rule; at timestamptz; pv uuid; cogs uuid; revn uuid; disc uuid; recv uuid; credit boolean;
        ln record; bad text; b jsonb; bs record; pt jsonb; lt jsonb; k int; n int := 0; gross numeric; net numeric; lines jsonb; jl jsonb := '[]'::jsonb; jid uuid; oi uuid; pre text; num bigint; s bigint; res jsonb;
        es text; msg text; det text; hin text; oid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514'; END IF;
    IF ops._s4_uuid(q->'cash_shift_id') IS NOT TRUE THEN RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514', DETAIL='cash_shift_id'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    shift := (q->>'cash_shift_id')::uuid;
    -- authority at the site of the shift; an unknown shift is refused as authority
    PERFORM api._aud_context(p_tenant);
    SELECT x.id INTO sc FROM pay.cash_shift c JOIN iam.scope_registry x ON x.tenant_id = p_tenant AND x.site_id = c.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL WHERE c.tenant_id = p_tenant AND c.id = shift;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CommitOrder');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('CommitOrder');
    q := api._commit_order_request(q);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: CommitOrder acts only inside a live synthetic isolation context; re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'CommitOrder', 'tenant_id', p_tenant, 'request', q));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.customer_order.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'CommitOrder',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT o.id, o.order_code, trim_scale(o.gross_amount)::text, trim_scale(o.discount_amount)::text, trim_scale(o.net_amount)::text, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.customer_order' AND a.subject_id=o.id AND a.action_key='CommitOrder'), true
          FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: SALE_MEMBER_HELD: CommitOrder r1 does not carry %; re-entry the card of that member', (SELECT string_agg(z, ', ' ORDER BY o) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, o)) USING ERRCODE='55000'; END IF;
    IF q->>'channel' <> 'COUNTER' THEN RAISE EXCEPTION 'HELD: SALE_CHANNEL_HELD: CommitOrder r1 sells over the counter only (channel COUNTER); re-entry the card of the channel' USING ERRCODE='55000'; END IF;
    IF q->>'delivery_method' <> 'HAND_OVER' THEN RAISE EXCEPTION 'HELD: SALE_DELIVERY_HELD: CommitOrder r1 hands the goods over at once (delivery_method HAND_OVER); re-entry RecordDelivery' USING ERRCODE='55000'; END IF;

    -- ---------------------------------------------------------- the settings, the price list and the drawer, each under its lock
    SELECT c.site_id, x.business_id INTO sit, biz FROM pay.cash_shift c JOIN org.site x ON x.tenant_id=p_tenant AND x.id=c.site_id WHERE c.tenant_id=p_tenant AND c.id=shift;
    st := api._sales_setting_at_work(p_tenant, biz);
    psc := api._sales_business_scope(p_tenant, biz);
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('com.price_rule:'||p_tenant::text||':'||psc::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(SELECT c.custodian_id FROM pay.cash_shift c WHERE c.tenant_id=p_tenant AND c.id=shift)::text, 0));
    pos := api._cash_shift_position(p_tenant, shift); ent := (pos->>'entity_id')::uuid;
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'sale_shift_not_open' USING ERRCODE='23514'; END IF;
    IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'sale_currency_mismatch' USING ERRCODE='23514'; END IF;
    cust := (q->>'customer_id')::uuid;
    IF NOT api._is_customer_of(p_tenant, biz, cust, clock_timestamp()) THEN RAISE EXCEPTION 'sale_customer_not_a_customer' USING ERRCODE='23514'; END IF;
    credit := st.customer_credit_allowed AND NOT api._stands_for_walk_ins(p_tenant, cust);
    IF st.walk_in_unpaid_stops_next_sale AND EXISTS (SELECT FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.cash_shift_id=shift AND NOT o.on_credit AND api._order_unpaid(p_tenant, o.open_item_id) > 0) THEN
        RAISE EXCEPTION 'sale_unpaid_before_next' USING ERRCODE='23514'; END IF;
    loc := api._sell_from(p_tenant, st.id, sit);
    cogs := api._account_role_at(p_tenant, ent, biz, 'COST_OF_GOODS', clock_timestamp());
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x));
    -- ---------------------------------------------------------- the moment of the sale: nothing below waits for another sale or setting
    at := clock_timestamp();
    IF org.site_state(p_tenant, sit, at) IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'sale_site_not_active' USING ERRCODE='23514'; END IF;
    SELECT x.site_code||'-'||to_char(api._business_day(p_tenant, biz, at), 'YYMMDD') INTO pre FROM org.site x WHERE x.tenant_id=p_tenant AND x.id=sit;
    SELECT x.policy_version_id INTO pv FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), 'CommitOrder', at) x;
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: SALE_POLICY_HELD: no approval policy is in force for CommitOrder; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;
    pr := api._price_version_at(p_tenant, psc, at);
    IF pr.id <> (q->>'price_version_id')::uuid THEN RAISE EXCEPTION 'sale_price_version_not_in_force' USING ERRCODE='23514'; END IF;
    IF pr.definition#>>'{parameters,currency}' <> q->>'currency' THEN RAISE EXCEPTION 'sale_currency_mismatch' USING ERRCODE='23514'; END IF;
    -- every line at the server's price; the first line that cannot be sold is named
    WITH l AS (SELECT o, e->>'line_key' AS line_key, (e->>'item_id')::uuid AS item_id, (e->>'uom_id')::uuid AS uom_id, (e->>'qty')::numeric AS qty, (e->>'requested_price')::numeric AS asked FROM jsonb_array_elements(q->'lines') WITH ORDINALITY y(e, o)),
         p AS (SELECT l.*, x.unit_price AS list, coalesce(l.asked, x.unit_price) AS price FROM l LEFT JOIN com.price_line x ON x.tenant_id=p_tenant AND x.price_draft_id=pr.id AND x.item_id=l.item_id AND x.uom_id=l.uom_id),
         v AS (SELECT p.*, round(p.qty*p.list, 2) AS gross, round(p.qty*p.price, 2) AS net FROM p)
    SELECT (SELECT CASE WHEN v.list IS NULL THEN 'sale_item_not_on_price_list' WHEN v.price > v.list THEN 'sale_price_above_list' WHEN (v.list-v.price)*100 > st.max_discount_percent*v.list THEN 'sale_discount_above_limit' ELSE 'sale_amount_too_small' END||'|line '||v.o
              FROM v WHERE v.list IS NULL OR v.price > v.list OR (v.list-v.price)*100 > st.max_discount_percent*v.list OR v.gross <= 0 ORDER BY v.o LIMIT 1),
           sum(v.gross), sum(v.net), jsonb_agg(jsonb_build_object('line_no', v.o, 'line_key', v.line_key, 'item_id', v.item_id, 'uom_id', v.uom_id, 'qty', v.qty, 'list', v.list, 'gross', v.gross, 'net', v.net) ORDER BY v.o)
      INTO bad, gross, net, lines FROM v;
    IF bad IS NOT NULL THEN RAISE EXCEPTION '%', split_part(bad, '|', 1) USING ERRCODE='23514', DETAIL=split_part(bad, '|', 2); END IF;
    IF gross >= 1e26 THEN RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514', DETAIL='order_lines'; END IF;
    revn := api._account_role_at(p_tenant, ent, biz, 'SALES_REVENUE', at);
    IF net > 0 THEN recv := api._account_role_at(p_tenant, ent, biz, 'CUSTOMER_RECEIVABLE', at); END IF;
    IF gross > net THEN disc := api._account_role_at(p_tenant, ent, biz, 'SALES_DISCOUNT', at); END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.customer_order',oid::text,h,w.actor_id,at,at,'RECORDED');

    -- ---------------------------------------------------------- the goods and their cost: the path of IssueStock (143), line by line
    BEGIN
        FOR ln IN SELECT * FROM jsonb_to_recordset(lines) x(line_no int, item_id uuid, uom_id uuid, qty numeric) ORDER BY line_no LOOP
            n := ln.line_no;
            IF NOT (api._item_profile_at(p_tenant, biz, ln.item_id, at)).can_sell THEN RAISE EXCEPTION 'sale_item_not_sold_here' USING ERRCODE='23514'; END IF;
            b := api._stock_base_quantity(p_tenant, ln.item_id, ln.uom_id, ln.qty, at, at);
            pt := api._issue_lot_split(p_tenant, ent, biz, ln.item_id, loc, (b->>'base_qty')::numeric, NULL, at);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, ln.item_id, sit);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            k := 0;
            FOR lt IN SELECT x FROM jsonb_array_elements(pt) WITH ORDINALITY t(x, o) ORDER BY o LOOP
                k := k + 1;
                PERFORM api._post_stock_movement(p_tenant, occ, 'com.order_line:'||n||CASE WHEN lt ? 'lot_id' THEN '.'||k ELSE '' END, pv, at,
                    jsonb_build_object('direction','ISSUE','entity_id',ent,'business_id',biz,'location_id',loc,'item_id',ln.item_id,'uom_id',b->>'base_uom_id',
                        'inventory_account_id',bs.inventory_account_id,'offset_account_id',cogs,'method_version_ref',bs.method_version_ref) || lt, NULL);
                PERFORM api._aud_context(p_tenant);
            END LOOP;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS es = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = es, MESSAGE = msg, DETAIL = 'line '||n||coalesce(': '||nullif(det, ''), ''), HINT = coalesce(hin, '');
    END;

    -- ---------------------------------------------------------- the income, what the customer owes, and the order
    IF net > 0 THEN jl := jl || jsonb_build_object('account_id',recv,'side','DEBIT','transaction_amount',trim_scale(net)::text); END IF;
    IF gross > net THEN jl := jl || jsonb_build_object('account_id',disc,'side','DEBIT','transaction_amount',trim_scale(gross-net)::text); END IF;
    jl := jl || jsonb_build_object('account_id',revn,'side','CREDIT','transaction_amount',trim_scale(gross)::text);
    jid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'com.sale', pv, at,
             (SELECT jsonb_agg(e || jsonb_build_object('business_id',biz,'site_id',sit,'currency',q->>'currency','fx_rate','1') ORDER BY o) FROM jsonb_array_elements(jl) WITH ORDINALITY y(e, o)), NULL);
    PERFORM api._aud_context(p_tenant);
    IF net > 0 THEN
        oi := gen_random_uuid();
        PERFORM set_config('c10.w3_payment_writer', '1', true);
        INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
          SELECT oi,p_tenant,1,at,at,ent,cust,x.id,api._business_day(p_tenant, biz, at),x.transaction_amount,x.currency,'OPEN' FROM fin.journal_line x WHERE x.tenant_id=p_tenant AND x.journal_id=jid AND x.line_no=1;
        PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    END IF;
    res := jsonb_build_object('order_id', oid, 'reservation_ids', '[]'::jsonb);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CommitOrder',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c40.commit-order.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    -- the number last: it has no gaps, so the next sale of the site waits for this one from here on
    PERFORM pg_advisory_xact_lock(hashtextextended('com.order_code:'||p_tenant::text||':'||ent::text||':'||pre, 0));
    num := coalesce((SELECT max(o.code_no) FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.entity_id=ent AND o.code_prefix=pre), 0) + 1;
    INSERT INTO com.customer_order (id,tenant_id,version,created_at,updated_at,entity_id,customer_id,order_code,price_version_ref,currency,channel,state,cash_shift_id,delivery_method,business_id,site_id,location_id,
        code_prefix,code_no,sold_at,sold_by,on_credit,gross_amount,discount_amount,net_amount,occurrence_id,journal_id,open_item_id,command_receipt_id,synthetic_marker_id)
      VALUES (oid,p_tenant,1,at,at,ent,cust,pre||'-'||num,pr.id,q->>'currency','COUNTER','COMMITTED',shift,'HAND_OVER',biz,sit,loc,pre,num,at,w.actor_id,credit,gross,gross-net,net,occ,jid,oi,rcp,mk);
    INSERT INTO com.order_line (id,tenant_id,order_id,line_no,item_id,qty,uom_id,unit_price,discount,tax,line_key,gross_amount,net_amount)
      SELECT gen_random_uuid(),p_tenant,oid,x.line_no,x.item_id,x.qty,x.uom_id,x.list,x.gross-x.net,0,x.line_key,x.gross,x.net
        FROM jsonb_to_recordset(lines) x(line_no bigint, line_key text, item_id uuid, uom_id uuid, qty numeric, list numeric, gross numeric, net numeric);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'CommitOrder', 'com.customer_order', oid, h);
    RETURN QUERY SELECT oid, pre||'-'||num, trim_scale(gross)::text, trim_scale(gross-net)::text, trim_scale(net)::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._commit_order_request(jsonb)','api._sell_from(uuid,uuid,uuid)','api._order_unpaid(uuid,uuid)','api.commit_order(text,uuid,jsonb,text)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.commit_order(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 4. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('CommitOrder','MONETARY','commit_order','155','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('CommitOrder','MANDATORY','{commit_order}','155','B5-3 C-040 CommitOrder r1: synthetic-only counter sale, stock, cost, income and receivable in one transaction');
