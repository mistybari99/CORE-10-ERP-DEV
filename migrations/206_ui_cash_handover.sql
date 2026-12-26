-- Card W4 (lane L2, C10-PURCHASE): cash handed over at a shop, on the drawer page (S13). H-21.39 (2), K-155 (1), (2).
-- C-052 RecordCashHandover (152) is unchanged. api.ui_cash_drawers (179) is replaced in place, same signature, same rights, with two additions:
--   * safes: the places of this shop of the kind SAFE. Cash is handed over between two running drawers of one shop, or a drawer and a safe; the writer decides.
--   * per drawer handovers: out or in, how much, when, and the other side (a safe by its code, a drawer by when it was opened), newest first. NULL for a running
--     drawer of somebody else, whose cash nobody is told before it is counted.
-- No table, no command, no right. K-3: the body of 179 is checked by its hash.
-- 206 is a PLACEHOLDER file number: C10-INTEGRATOR sets the final one at the train (H-21.33). Renumbering: the file name only.
-- Tests: tests/app-cash-handover.test.mjs.

DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_cash_drawers(text,uuid,uuid,uuid,uuid)'))
       IS DISTINCT FROM '7c14bf2f70f2bdce0685000f4e6104c0be359a3c591a9b09bf8e575c460f7d74' THEN RAISE EXCEPTION 'base differs from the reviewed body of 179: api.ui_cash_drawers' USING ERRCODE='55000'; END IF;
END $check$;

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
        -- the safes of this shop: its places of the kind SAFE
        'safes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'location_code', l.location_code) ORDER BY l.location_code COLLATE "C", l.id), '[]') FROM org.location l
                   WHERE l.tenant_id=p_tenant AND l.site_id=p_site AND l.kind='SAFE' AND l.effective_from<=at),
        'drawers', coalesce(jsonb_agg(jsonb_build_object('cash_shift_id', d.id, 'custodian_id', d.custodian_id, 'mine', d.custodian_id=me, 'opened_at', d.opened_at, 'currency', d.currency, 'state', d.now,
            'held_for', CASE WHEN d.now='HELD' THEN CASE WHEN d.close IS NOT NULL THEN 'CLOSE_COUNT' WHEN d.held_no=1 AND d.held_at=d.opened_at AND d.previous_count IS NOT NULL AND d.previous_count<>d.opening_amount THEN 'OPEN_COUNT' ELSE 'HOLD' END END,
            'can_release', d.now='HELD' AND me IS DISTINCT FROM d.custodian_id AND me IS DISTINCT FROM d.held_by, 'closed_at', d.close->>'actual_at',
            'unpaid_sales', CASE WHEN d.now<>'CLOSED' THEN (SELECT count(*) FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.cash_shift_id=d.id AND NOT o.on_credit AND api._order_unpaid(p_tenant, o.open_item_id) > 0) END,
            -- what was handed over, told to the person whose drawer it is and of a closed drawer: a running drawer of somebody else does not tell its cash
            'handovers', CASE WHEN d.custodian_id=me OR d.now='CLOSED' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'out', h.cash_shift_id IS NOT DISTINCT FROM d.id, 'amount', trim_scale(h.amount)::text,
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
