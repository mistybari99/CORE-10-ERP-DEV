-- Card W4 (lane L2, C10-PURCHASE): cash handed over at a shop, on the drawer page (S13). H-21.39 (2), K-155 (1), (2).
-- A SAFE is a place of a shop of the kind SAFE. Before, no page could add one and 152 took any place of the shop for a safe. Now that a person can add one:
-- 1. C-052 RecordCashHandover (152): the side that is no person has to be a safe (23503 cash_handover_party_not_here otherwise), and cash that leaves a person's drawer is
--    recorded by that person (23514 cash_handover_giver_records). Cash out of a safe is recorded by whoever takes it, as before.
-- 2. api.ui_cash_drawers (179), two additions:
--    * safes: the safes of this shop;
--    * per drawer handovers: out or in, how much, when, and the other side (a safe by its code, a drawer by when it was opened), newest first. Told to the person whose drawer it
--      is, and to everybody once the drawer has been counted at its end; NULL before. An amount between a counted drawer and one that still runs is NULL for everybody but the
--      two people of these drawers, until that one is counted too: it could be all that it holds.
--    A cashier can still find out what their own drawer should hold by trying amounts, as with a refund or an expense paid from it (K-205 (3)).
-- 3. GOODS DO NOT GO INTO A SAFE: 23514 stock_location_is_a_safe, one trigger below every command that moves stock. And a shop with one store and a safe still sells from
--    its store without being told so: api._sell_from (177), api.sales_settings and api.ui_sales_setup (189) leave safes out. The lists of places of 157 and 161 name the
--    kind, and the pages leave safes out. SetSalesSettings (189) is not changed: nothing can be sold from a safe named there by a direct call, because it has
--    no stock. The trigger looks at new stock accounts: goods that a direct call had put into a safe before 200 are not touched by it, and the pages do not show that place.
-- No table, no command, no right. K-3: every body is checked by its hash first; signature, owner and rights unchanged; changed lines are marked 200.
-- 200 is a PLACEHOLDER file number: C10-INTEGRATOR sets the final one at the train (H-21.33). Renumbering: the file name and the marks.
-- Tests: tests/app-cash-handover.test.mjs, tests/b04-pay-cash-command-postgres.mjs (PCC-09).

DO $check$ DECLARE f text; BEGIN
    SELECT string_agg(v.f, ', ') INTO f FROM (VALUES
            ('api.ui_cash_drawers(text,uuid,uuid,uuid,uuid)','7c14bf2f70f2bdce0685000f4e6104c0be359a3c591a9b09bf8e575c460f7d74'),
            ('api.record_cash_handover(text,uuid,jsonb,text)','e121f4a1cefe7a2f8baaf15f9a64fa188d785771d5ef038bd15afbf9356b3789'),
            ('api._sell_from(uuid,uuid,uuid)','09ec6c29694873c16442b8e16914e51e207c3ecea14399a22d10a989ca26b421'),
            ('api.sales_settings(text,uuid,uuid)','b8492e971929f5781a7d20dc79274b470de9fc616f92fc3e508edd6c24afc593'),
            ('api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)','397520f4ee127e4bdc80a89c6ded913bc4e040d7e93b80203473a97124a5e81e')) v(f, h)
     WHERE v.h IS DISTINCT FROM (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure(v.f));
    IF f IS NOT NULL THEN RAISE EXCEPTION 'base differs from the reviewed body: %', f USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the command
CREATE OR REPLACE FUNCTION api.record_cash_handover(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sh record; w record; prior ops.command_receipt; k text; out jsonb; at timestamptz; s bigint; res jsonb; cid uuid;
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR p_idempotency_key IS NULL
       OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_cash_handover_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._cash_handover_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordCashHandover acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordCashHandover', 'tenant_id', p_tenant, 'request', q));
    -- authority at the site the sheet was registered at; an unknown sheet is refused as authority, in the same words (see 8)
    PERFORM api._aud_context(p_tenant);
    SELECT * INTO sh FROM api._cash_sheet_scope(p_tenant, (q->'evidence_ids'->>0)::uuid);
    IF sh.scope_id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sh.scope_id, 'RecordCashHandover');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordCashHandover');
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custody.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordCashHandover', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sh.scope_id THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'custody_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.occurrence_id = prior.occurrence_id AND a.action_key = 'RecordCashHandover'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM api._require_cash_sheet(p_tenant, (q->'evidence_ids'->>0)::uuid, 'RecordCashHandover', q - 'evidence_ids');
    IF w.actor_id::text NOT IN (q->>'from_custodian_id', q->>'to_custodian_id') THEN RAISE EXCEPTION 'cash_handover_not_a_party' USING ERRCODE='23514'; END IF;
    -- both holders at this site, read under the engine's own locks in its own order: what it finds next is what was found here
    FOR k IN SELECT x FROM unnest(ARRAY[q->>'from_custodian_id', q->>'to_custodian_id']) x ORDER BY x COLLATE "C" LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||k, 0));
    END LOOP;
    SELECT x.side INTO k FROM (VALUES (1, 'from', (q->>'from_custodian_id')::uuid), (2, 'to', (q->>'to_custodian_id')::uuid)) x(n, side, id)
     WHERE NOT EXISTS (SELECT FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = x.id AND l.site_id = sh.site_id AND l.kind = 'SAFE')   -- 200: a safe, not any place
       AND NOT EXISTS (SELECT FROM pay.cash_shift c WHERE c.tenant_id = p_tenant AND c.custodian_id = x.id AND c.site_id = sh.site_id
                          AND NOT EXISTS (SELECT FROM pay.cash_shift_event v WHERE v.tenant_id = p_tenant AND v.shift_id = c.id AND v.kind = 'CLOSE')) ORDER BY x.n LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'cash_handover_party_not_here' USING ERRCODE='23503', DETAIL=k; END IF;
    -- 200: what leaves a person's drawer is recorded by that person. Somebody else would take from a drawer without its cashier, and could find out what it holds
    IF q->>'from_custodian_id' <> w.actor_id::text AND NOT EXISTS (SELECT FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = (q->>'from_custodian_id')::uuid) THEN
        RAISE EXCEPTION 'cash_handover_giver_records' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pay.cash_custody',occ::text,h,w.actor_id,(q->>'actual_at')::timestamptz,at,'RECORDED');
    out := api._record_cash_handover(p_tenant, occ, w.actor_id, jsonb_strip_nulls(q), sh.site_id);
    PERFORM api._aud_context(p_tenant);
    cid := (out->>'custody_id')::uuid;
    res := q || (out - 'replayed') || jsonb_build_object('site_id', sh.site_id, 'state', 'RECORDED', 'contract', 'c52.record-cash-handover.synthetic.r1');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordCashHandover',p_idempotency_key,h,'RECORDED',w.actor_id,sh.scope_id,'c52.record-cash-handover.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sh.scope_id, w.actor_id, occ, 'RecordCashHandover', 'pay.cash_custody', cid, h);
    RETURN QUERY SELECT cid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 2. the drawer page
CREATE OR REPLACE FUNCTION api.ui_cash_drawers(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; ent uuid; lack text[] := '{}'; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['ManageCashShift']);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: drawers are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF p_site IS NULL OR (place.scope_kind='SITE' AND place.site_id<>p_site) OR (place.business_id IS NOT NULL AND place.business_id IS DISTINCT FROM p_business)
       OR (place.scope_kind<>'SITE' AND NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false))
       OR NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site AND s.business_id=p_business) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.entity_id INTO ent FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.site_id=p_site AND x.scope_kind='SITE' AND x.valid_to IS NULL;
    BEGIN PERFORM api._account_role_at(p_tenant, ent, p_business, 'CASH_ON_HAND', at);
    EXCEPTION WHEN object_not_in_prerequisite_state THEN lack := lack || 'ACCOUNT_ROLE_UNASSIGNED:CASH_ON_HAND'::text; END;
    IF org.site_state(p_tenant, p_site, at) IS DISTINCT FROM 'ACTIVE' THEN lack := lack || 'cash_shift_site_state'::text; END IF;
    PERFORM api._aud_context(p_tenant);
    -- every drawer that is open or on hold, and the last thirty that are closed
    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'site_id', p_site, 'site_label', (SELECT s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site),
        'my_id', me, 'currency', (SELECT e.base_currency::text FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=ent), 'missing', to_jsonb(lack),
        -- 200: the safes of this shop: its places of the kind SAFE
        'safes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'location_code', l.location_code) ORDER BY l.location_code COLLATE "C", l.id), '[]') FROM org.location l
                   WHERE l.tenant_id=p_tenant AND l.site_id=p_site AND l.kind='SAFE' AND l.effective_from<=at),
        'drawers', coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', d.id, 'custodian_id', d.custodian_id, 'mine', d.custodian_id=me, 'opened_at', d.opened_at, 'currency', d.currency, 'state', d.now,
            'held_for', CASE WHEN d.now='HELD' THEN CASE WHEN d.close IS NOT NULL THEN 'CLOSE_COUNT' WHEN d.held_no=1 AND d.held_at=d.opened_at AND d.previous_count IS NOT NULL AND d.previous_count<>d.opening_amount THEN 'OPEN_COUNT' ELSE 'HOLD' END END,
            'can_release', d.now='HELD' AND me IS DISTINCT FROM d.custodian_id AND me IS DISTINCT FROM d.held_by, 'closed_at', d.close->>'actual_at',
            'unpaid_sales', CASE WHEN d.now<>'CLOSED' THEN (SELECT count(*) FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.cash_shift_id=d.id AND NOT o.on_credit AND api._order_unpaid(p_tenant, o.open_item_id) > 0) END,
            -- 200: what was handed over, told to the person whose drawer it is, and to everybody once the drawer has been counted at its end. An amount that
            -- went to or came from a drawer that still runs is told to the two people of it only: it says what that drawer holds
            'handovers', CASE WHEN d.custodian_id=me OR d.close IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'out', h.cash_shift_id IS NOT DISTINCT FROM d.id, 'amount', CASE WHEN d.custodian_id=me OR o.id IS NULL OR o.custodian_id=me OR EXISTS (SELECT FROM pay.cash_shift_event v
                    WHERE v.tenant_id=o.tenant_id AND v.shift_id=o.id AND v.kind='CLOSE') THEN trim_scale(h.amount)::text END,
                'currency', h.currency, 'at', h.actual_at, 'safe', (SELECT l.location_code FROM org.location l WHERE l.tenant_id=p_tenant
                    AND l.id=CASE WHEN h.cash_shift_id=d.id THEN h.to_custodian_ref ELSE h.from_custodian_ref END), 'drawer_opened_at', o.opened_at, 'drawer_mine', o.custodian_id=me)
                ORDER BY h.actual_at DESC, h.id), '[]')
              FROM pay.cash_custody h LEFT JOIN pay.cash_shift o ON o.tenant_id=h.tenant_id AND o.id=CASE WHEN h.cash_shift_id=d.id THEN h.to_cash_shift_id ELSE h.cash_shift_id END
             WHERE h.tenant_id=p_tenant AND d.id IN (h.cash_shift_id, h.to_cash_shift_id)) END)
            || CASE WHEN d.close IS NOT NULL THEN jsonb_build_object('counted', d.close->>'counted', 'expected', d.close->>'expected', 'difference', d.close->>'difference')
                    WHEN d.now='HELD' AND d.held_no=1 AND d.previous_count IS NOT NULL THEN jsonb_build_object('counted', trim_scale(d.opening_amount)::text, 'expected', trim_scale(d.previous_count)::text,
                        'difference', trim_scale(d.opening_amount-d.previous_count)::text) ELSE '{}'::jsonb END
            ORDER BY (d.now='CLOSED'), (d.custodian_id=me) DESC, d.opened_at DESC, d.id), '[]')) INTO result
      FROM (SELECT x.*, row_number() OVER (PARTITION BY (x.now='CLOSED') ORDER BY x.opened_at DESC, x.id) AS n
              FROM (SELECT c.*, coalesce(e.state, 'OPEN') AS now, e.event_no AS held_no, e.actual_at AS held_at, e.actor_id AS held_by,
                           (SELECT jsonb_build_object('actual_at', v.actual_at, 'counted', trim_scale(v.counted_amount)::text, 'expected', trim_scale(v.expected_amount)::text,
                                     'difference', trim_scale(v.counted_amount-v.expected_amount)::text) FROM pay.cash_shift_event v WHERE v.tenant_id=c.tenant_id AND v.shift_id=c.id AND v.kind='CLOSE') AS close
                      FROM pay.cash_shift c LEFT JOIN LATERAL (SELECT v.* FROM pay.cash_shift_event v WHERE v.tenant_id=c.tenant_id AND v.shift_id=c.id ORDER BY v.event_no DESC LIMIT 1) e ON true
                     WHERE c.tenant_id=p_tenant AND c.site_id=p_site) x) d
     WHERE d.now<>'CLOSED' OR d.n<=30;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- 3. goods do not go into a safe
CREATE FUNCTION inv.guard_stock_account_place() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT FROM org.location l WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.location_id AND l.kind = 'SAFE') THEN
        RAISE EXCEPTION 'stock_location_is_a_safe' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION inv.guard_stock_account_place() FROM PUBLIC;
CREATE TRIGGER stock_account_not_in_a_safe BEFORE INSERT ON inv.stock_account FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_account_place();

CREATE OR REPLACE FUNCTION api._sell_from(p_tenant uuid, p_setting uuid, p_site uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE l uuid; n bigint;
BEGIN
    SELECT z.location_id INTO l FROM com.sales_setting_site z WHERE z.tenant_id = p_tenant AND z.sales_setting_id = p_setting AND z.site_id = p_site;
    IF l IS NULL THEN SELECT count(*), (array_agg(o.id))[1] INTO n, l FROM org.location o WHERE o.tenant_id = p_tenant AND o.site_id = p_site AND o.state = 'ACTIVE' AND o.kind <> 'SAFE';   -- 200
        IF n <> 1 THEN RAISE EXCEPTION 'HELD: SELL_FROM_MISSING: the site has % locations and none is named to sell from; re-entry SetSalesSettings sell_from', n USING ERRCODE='55000'; END IF; END IF;
    RETURN l;
END $$;

CREATE OR REPLACE FUNCTION api.sales_settings(p_subject text, p_tenant uuid, p_business uuid)
RETURNS TABLE (setting_id uuid, revision bigint, changed_at timestamptz, walk_in_customer_id uuid, walk_in_customer_name text, price_needs_second_person boolean,
               max_discount_percent text, customer_credit_allowed boolean, walk_in_unpaid_stops_next_sale boolean, cash_only_into_own_drawer boolean, sale_below_cost_stops boolean, sell_from jsonb, return_paper_required boolean, return_days_limit integer, customer_advance_allowed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); cur com.sales_setting;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, api._sales_business_scope(p_tenant, p_business), ARRAY['SetSalesSettings','CommitOrder']);
    PERFORM api._aud_context(p_tenant);
    SELECT x.* INTO cur FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=p_business ORDER BY x.revision DESC LIMIT 1;
    RETURN QUERY SELECT cur.id, coalesce(cur.revision, 0), cur.created_at, cur.walk_in_customer_id,
        (SELECT p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=cur.walk_in_customer_id), coalesce(cur.price_needs_second_person, false),
        trim_scale(coalesce(cur.max_discount_percent, 0))::text, coalesce(cur.customer_credit_allowed, false), coalesce(cur.walk_in_unpaid_stops_next_sale, true), coalesce(cur.cash_only_into_own_drawer, true), coalesce(cur.sale_below_cost_stops, false),
        (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', st.id, 'site_name', st.name, 'location_id', coalesce(z.location_id, lone.id), 'chosen', z.id IS NOT NULL, 'locations', lone.n)
                                   ORDER BY st.name, st.id), '[]')
           FROM org.site st
           CROSS JOIN LATERAL (SELECT count(*) AS n, CASE WHEN count(*) = 1 THEN (array_agg(lo.id))[1] END AS id FROM org.location lo
                                WHERE lo.tenant_id=p_tenant AND lo.site_id=st.id AND lo.state='ACTIVE' AND lo.kind<>'SAFE') lone   -- 200
           LEFT JOIN com.sales_setting_site z ON z.tenant_id=p_tenant AND z.sales_setting_id=cur.id AND z.site_id=st.id
          WHERE st.tenant_id=p_tenant AND st.business_id=p_business), coalesce(cur.return_paper_required, false), cur.return_days_limit, coalesce(cur.customer_advance_allowed, true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api.ui_sales_setup(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_price_rule uuid, p_find text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz; place iam.scope_registry; me uuid; lists jsonb; lines jsonb; sets jsonb; items jsonb; items_more bigint; shown uuid; result jsonb; sees_cost boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._sales_reader(p_subject, p_tenant, p_scope, ARRAY['PreparePriceList','ApprovePrice','SetSalesSettings']);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: prices are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    at := clock_timestamp();
    sees_cost := api._sees_sale_cost(p_subject, p_tenant, p_scope);
    PERFORM api._aud_context(p_tenant);
    IF p_business IS NULL AND p_price_rule IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', at, 'complete', false); END IF;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF p_business IS NULL OR place.scope_kind='SITE' OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.entity_id IS NOT NULL AND NOT EXISTS (SELECT FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.id=api._sales_business_scope(p_tenant, p_business) AND x.entity_id=place.entity_id)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;

    BEGIN
        SELECT coalesce(jsonb_agg(jsonb_build_object('price_rule_id', l.price_rule_id, 'state', l.state, 'revision', l.revision, 'made_from_revision', l.made_from_revision, 'effective_from', l.effective_from,
                 'effective_to', l.effective_to, 'currency', l.currency, 'line_count', l.line_count, 'note', l.note, 'proof_id', l.proof_id, 'prepared_at', l.prepared_at, 'prepared_by_me', l.prepared_by=me,
                 'approved_at', l.approved_at, 'replaces_waiting', l.replaces_waiting) ORDER BY l.prepared_at DESC, l.price_rule_id), '[]') INTO lists FROM api.price_lists(p_subject, p_tenant, p_business) l;
        shown := coalesce(p_price_rule, (SELECT (x->>'price_rule_id')::uuid FROM jsonb_array_elements(lists) x WHERE x->>'state'='IN_FORCE' LIMIT 1));
        IF shown IS NOT NULL THEN
            IF NOT EXISTS (SELECT FROM jsonb_array_elements(lists) x WHERE x->>'price_rule_id'=shown::text) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
            SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_label', l.item_name, 'uom_id', l.uom_id, 'unit', l.unit_code, 'unit_price', l.unit_price)
                     || CASE WHEN sees_cost THEN jsonb_build_object('cost', trim_scale(c.cost)::text, 'below_cost', l.unit_price::numeric < c.cost) ELSE '{}' END ORDER BY l.line_no), '[]')
              INTO lines FROM api.price_list_lines(p_subject, p_tenant, shown) l
              LEFT JOIN api._price_costs_now(p_tenant, CASE WHEN sees_cost THEN p_business END, shown, at) c ON c.line_no=l.line_no; END IF;
    EXCEPTION WHEN insufficient_privilege THEN IF p_price_rule IS NOT NULL THEN RAISE; END IF; lists := NULL; lines := NULL; shown := NULL; END;
    BEGIN
        SELECT jsonb_build_object('revision', s.revision, 'changed_at', s.changed_at, 'walk_in_customer_id', s.walk_in_customer_id, 'walk_in_customer_label', s.walk_in_customer_name,
                 'price_needs_second_person', s.price_needs_second_person, 'max_discount_percent', s.max_discount_percent, 'customer_credit_allowed', s.customer_credit_allowed,
                 'walk_in_unpaid_stops_next_sale', s.walk_in_unpaid_stops_next_sale, 'cash_only_into_own_drawer', s.cash_only_into_own_drawer, 'sale_below_cost_stops', s.sale_below_cost_stops,
                 'return_paper_required', s.return_paper_required, 'return_days_limit', s.return_days_limit, 'customer_advance_allowed', s.customer_advance_allowed,
                 'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', x->'site_id', 'site_label', x->'site_name', 'location_id', x->'location_id', 'chosen', x->'chosen',
                              'locations', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code) ORDER BY l.location_code, l.id), '[]')
                                              FROM org.location l WHERE l.tenant_id=p_tenant AND l.site_id=(x->>'site_id')::uuid AND l.state='ACTIVE' AND l.kind<>'SAFE' /* 200 */)) ORDER BY n), '[]')
                             FROM jsonb_array_elements(s.sell_from) WITH ORDINALITY e(x, n)),
                 'customers', c.people, 'customers_more', c.more)
          INTO sets FROM api.sales_settings(p_subject, p_tenant, p_business) s CROSS JOIN api._sales_customers(p_tenant, p_business, at, NULL, p_find) c;
    EXCEPTION WHEN insufficient_privilege THEN sets := NULL; END;
    IF lists IS NOT NULL THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'item_label', i.name, 'units', i.units) ORDER BY i.name, i.id), '[]'), coalesce(max(i.every), 0) - count(*) INTO items, items_more
          FROM (SELECT g.id, g.name, count(*) OVER () AS every, (SELECT jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code, 'usual', u.id=pr.sales_uom_id) ORDER BY (u.id=pr.sales_uom_id) DESC, u.unit_code, u.id)
                         FROM mdm.unit u WHERE u.tenant_id=p_tenant AND (u.id=g.base_uom_id OR EXISTS (SELECT FROM mdm.conversion c WHERE c.tenant_id=p_tenant AND c.from_uom_id=u.id AND c.to_uom_id=g.base_uom_id AND (c.item_id=g.id OR c.item_id IS NULL)))) AS units
                  FROM (SELECT DISTINCT ON (x.item_id) x.item_id, x.state, x.can_sell, x.sales_uom_id FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.business_id=p_business
                         ORDER BY x.item_id, x.effective_from DESC, x.revision DESC) pr
                  JOIN mdm.item g ON g.tenant_id=p_tenant AND g.id=pr.item_id WHERE pr.state='ACTIVE' AND pr.can_sell ORDER BY g.name, g.id LIMIT 1000) i; END IF;
    SELECT jsonb_build_object('as_of', at, 'complete', true, 'business_id', p_business, 'business_label', b.name, 'price_scope_id', r.id, 'currency', e.base_currency::text,
             'lists', lists, 'shown', shown, 'lines', lines, 'items', items, 'items_more', items_more, 'settings', sets)
      INTO result FROM org.business b JOIN iam.scope_registry r ON r.tenant_id=p_tenant AND r.id=api._sales_business_scope(p_tenant, p_business)
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=r.entity_id WHERE b.tenant_id=p_tenant AND b.id=p_business;
    IF result IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
