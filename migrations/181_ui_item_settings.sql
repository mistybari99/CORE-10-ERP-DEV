-- 181 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). What a business does with its goods, on the console (C-311 SetBusinessItemProfile, K-133, K-148). Read
-- only: no table, grant, hold or registry row changes here. C-311 itself stays HELD until its own migration opens it.
--   * api.ui_item_settings: without a business, the businesses the reader may see; with one, every item with its units, its settings now, the settings that
--     start later, the revision the next change must name, and what can no longer be changed; for one item also every earlier revision.
--   * WHO: whoever may set the goods of that business, there; and the Owner (K-169), who gets no right from it.
--   * fixed: the command holds a change of these fields (CLASS_CHANGE_HELD, COST_SCOPE_CHANGE_HELD, TRACKING_CHANGE_HELD), so the page can say it beforehand.
-- Renumbering: the file name and the '181' in the message. Tests: tests/app-item-settings.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._makes_goods(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL
       OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='mdm.business_item_profile'::regclass AND attname='stock_cost_per_site' AND NOT attisdropped) THEN
        RAISE EXCEPTION '181 requires the settings of goods (115, 118), the switch for production (178) and the reads of the Owner (154)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.ui_item_settings(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; everything boolean; sets boolean := false; biz uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF place.scope_kind='BUSINESS' THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'SetBusinessItemProfile'); sets := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    biz := coalesce(p_business, place.business_id);
    -- a business the reader may not see and one that is not there get the same answer
    IF NOT (everything OR sets) OR (place.business_id IS NOT NULL AND biz<>place.business_id) OR (biz IS NULL AND p_item IS NOT NULL) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: the settings of goods are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=biz) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    result := jsonb_build_object('as_of', at, 'businesses', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', b.id, 'business_label', b.name,
                      'makes_goods', api._makes_goods(p_tenant, b.id, at)) ORDER BY b.name, b.id), '[]'::jsonb)
                FROM org.business b WHERE b.tenant_id=p_tenant AND (place.business_id IS NULL OR b.id=place.business_id)), 'business', NULL);
    IF biz IS NOT NULL THEN
        WITH goods AS MATERIALIZED (
            SELECT i.id, i.name, i.kind, i.base_uom_id, row_number() OVER (ORDER BY i.name, i.id) AS n FROM mdm.item i
             WHERE i.tenant_id=p_tenant AND (p_item IS NULL OR i.id=p_item) ORDER BY i.name, i.id LIMIT 1001
        ), every AS MATERIALIZED (
            SELECT x.item_id, x.revision, x.effective_from, x.revision=max(x.revision) OVER own AS last, x.accounting_class,
                   x.effective_from<=at AND coalesce(lead(x.effective_from) OVER (own ORDER BY x.revision)>at, true) AS in_force,
                   jsonb_build_object('revision', x.revision, 'state', x.state, 'effective_from', x.effective_from, 'roles', x.roles, 'can_buy', x.can_buy, 'can_sell', x.can_sell, 'can_stock', x.can_stock,
                     'can_manufacture', x.can_manufacture, 'can_rent', x.can_rent, 'can_maintain', x.can_maintain, 'accounting_class', x.accounting_class, 'tracking_mode', x.tracking_mode,
                     'expiry_required', x.expiry_required, 'valuation_method', x.valuation_method, 'negative_stock_allowed', x.negative_stock_allowed, 'stock_cost_per_site', x.stock_cost_per_site,
                     'stock_uom_id', x.stock_uom_id, 'purchase_uom_id', x.purchase_uom_id, 'sales_uom_id', x.sales_uom_id) AS settings
              FROM mdm.business_item_profile x JOIN goods g ON g.id=x.item_id WHERE x.tenant_id=p_tenant AND x.business_id=biz WINDOW own AS (PARTITION BY x.item_id)
        ), units AS MATERIALIZED (
            -- what goods may be bought or sold in: their own unit, and every unit with a conversion to or from it, as the command looks
            SELECT z.item_id, jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision) ORDER BY NOT z.base, u.unit_code, u.id) AS list
              FROM (SELECT g.id AS item_id, g.base_uom_id AS uom_id, true AS base FROM goods g UNION
                    SELECT g.id, CASE WHEN c.to_uom_id=g.base_uom_id THEN c.from_uom_id ELSE c.to_uom_id END, false FROM mdm.conversion c JOIN goods g ON g.base_uom_id IN (c.from_uom_id, c.to_uom_id)
                     WHERE c.tenant_id=p_tenant AND (c.item_id=g.id OR c.item_id IS NULL) AND c.from_uom_id<>c.to_uom_id AND c.effective_from<=at) z
              JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id GROUP BY z.item_id
        ), moved AS MATERIALIZED (
            SELECT DISTINCT k.item_id FROM inv.stock_account k JOIN org.location l ON l.tenant_id=k.tenant_id AND l.id=k.location_id JOIN org.site s ON s.tenant_id=l.tenant_id AND s.id=l.site_id
             WHERE k.tenant_id=p_tenant AND s.business_id=biz AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id=p_tenant AND k.id IN (m.to_account_id, m.from_account_id)))
        SELECT result || jsonb_build_object('business', jsonb_build_object('business_id', biz, 'item_id', p_item, 'can_set', sets,
            'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.id, 'item_label', g.name, 'item_kind', g.kind, 'base_uom_id', g.base_uom_id, 'units', y.list,
                          'revision', coalesce(l.revision, 0), 'starts_after', l.effective_from, 'now', c.settings, 'next', CASE WHEN l.effective_from>at THEN l.settings END,
                          'fixed', CASE WHEN l.revision IS NULL THEN '[]'::jsonb ELSE '["accounting_class","can_stock"]'::jsonb
                                    || CASE WHEN EXISTS (SELECT FROM moved m WHERE m.item_id=g.id) THEN '["tracking_mode","stock_cost_per_site"]'::jsonb ELSE '[]'::jsonb END END) ORDER BY g.n), '[]'::jsonb)
                       FROM goods g JOIN units y ON y.item_id=g.id LEFT JOIN every l ON l.item_id=g.id AND l.last LEFT JOIN every c ON c.item_id=g.id AND c.in_force WHERE g.n<=1000),
            'more_items', (SELECT count(*)>1000 FROM goods),
            'versions', CASE WHEN p_item IS NOT NULL THEN (SELECT coalesce(jsonb_agg(v.settings ORDER BY v.revision DESC), '[]'::jsonb) FROM (SELECT e.* FROM every e ORDER BY e.revision DESC LIMIT 200) v) END)) INTO result;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_item_settings(text, uuid, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_item_settings(text, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_item_settings(text, uuid, uuid, uuid, uuid) TO c10_app_writer;
