-- R1 #181 (Center H-21.4 R1, H-21.15; K-147, K-148; lane L4). Stock on hand and stock value, read from the rows the private stock engine
-- wrote (116, 120). A read only: no posting rights, no table written, no stock command opened. The number is provisional until reserved
-- on #113; 119 and 120 are #416 and #418.
--   * stock_on_hand: one row per site, legal entity, item and stock unit, the net of every movement into and out of the site's AVAILABLE
--     stock accounts. A pair that has moved and now holds nothing is a real zero and is shown as 0.
--   * stock_valuation: the same rows per valuation method, with the value in the entity's base currency. Quantity and value are plain sums of
--     the engine's own movements and cost layers at that site (receipts in, issues out), so every row equals the site's inventory ledger
--     lines; nothing is averaged or apportioned here (H-21.2(a)).
--   * cost_basis (K-148) says what a site's value means. 'SITE': the item is costed per site (the default), the value is the site's own.
--     'BUSINESS_AVERAGE': the business chose one average for all its sites, so the business total is right, but the value of one site is not
--     final and can differ from zero while the site holds nothing. A screen labels it so. The scope is the engine's own (120).
--   * Quantities are never added across units, sites or legal entities, and every row names its entity.
-- Continuations: 'as recorded up to as_of'. A later page presents the instant and the digest of the first one; a movement that was committed
-- into that window in between invalidates the traversal (REPORT_CHANGED), as in 117.
-- Authority: the tenant's root Owner at any scope below the tenant (114, H-21.12), over every legal entity of the business unless he selected
-- one. Otherwise an action at the exact scope selected; a grant does not inherit (R-08):
--   * stock on hand: an action that takes goods from a shelf. RecordCount is left out on purpose: a counter never sees the book quantity
--     before the count is stored (K-152 (6), blind count).
--   * stock value: PostJournal, the authority 117 asks for the same amounts. Handling goods does not show what they cost.
-- All of these actions are HELD today, so only the Owner can read until one of them is admitted.
-- Synthetic only by the 116 row policies; without a live marker the read answers HELD, never 'no stock'.
CREATE FUNCTION api.ui_stock_report(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE
    previous_context text := current_setting('c10.aud_tenant',true);
    as_of_time timestamptz := coalesce(p_as_of,statement_timestamp());
    place iam.scope_registry;
    is_owner boolean;
    proved boolean := false;
    only_entity uuid;
    action text;
    result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject,p_tenant,p_scope),false);
    IF NOT is_owner THEN
        FOREACH action IN ARRAY CASE WHEN p_report='stock_on_hand' THEN ARRAY['IssueStock','MoveStockWithinSite','DispatchStock','ReserveStock']
                                     ELSE ARRAY['PostJournal'] END LOOP
            BEGIN
                PERFORM api._prove_scoped(p_subject,p_tenant,p_scope,action);
                proved := true;
                EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL;
            END;
        END LOOP;
        IF NOT proved THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s
     WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('stock_on_hand','stock_valuation') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: stock is read only inside a live synthetic isolation context' USING ERRCODE='55000';
    END IF;
    only_entity := CASE WHEN is_owner AND place.scope_kind<>'ENTITY' THEN NULL ELSE place.entity_id END;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid stock report request' USING ERRCODE='22023';
    END IF;
    -- A catalog probe names no business. It proves authority and reads no stock.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
        RETURN jsonb_build_object('as_of',as_of_time,'complete',false,'rows','[]'::jsonb);
    END IF;
    -- R-08 grants do not inherit. Staff must select the exact reporting scope.
    IF NOT is_owner AND (place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END)
                         OR place.business_id IS DISTINCT FROM p_business OR place.site_id IS DISTINCT FROM p_site) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- The selected business and site must be this tenant's and lie under the selected scope.
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business)
       OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s
            WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;

    -- One statement, one snapshot.
    WITH accounts AS MATERIALIZED (
        SELECT a.id, a.item_id, a.title_entity_id AS entity_id, l.site_id, s.name AS site_name
          FROM inv.stock_account a
          JOIN org.location l ON l.tenant_id=a.tenant_id AND l.id=a.location_id
          JOIN org.site s ON s.tenant_id=l.tenant_id AND s.id=l.site_id
         WHERE a.tenant_id=p_tenant AND s.business_id=p_business AND (p_site IS NULL OR l.site_id=p_site)
           AND a.title_entity_id IS NOT NULL AND a.status='AVAILABLE'
           AND (only_entity IS NULL OR a.title_entity_id=only_entity)
    ), moves AS MATERIALIZED (
        SELECT x.site_id, x.site_name, x.item_id, x.entity_id, m.id AS movement_id, m.uom_id, m.qty AS qty, 1 AS sign
          FROM inv.movement m JOIN accounts x ON x.id=m.to_account_id WHERE m.tenant_id=p_tenant AND m.created_at<=as_of_time
        UNION ALL
        SELECT x.site_id, x.site_name, x.item_id, x.entity_id, m.id, m.uom_id, m.qty, -1
          FROM inv.movement m JOIN accounts x ON x.id=m.from_account_id WHERE m.tenant_id=p_tenant AND m.created_at<=as_of_time
    ), basis AS (
        -- Both reports stand on the same immutable movements.
        SELECT encode(sha256(convert_to(jsonb_build_array(p_tenant,p_scope,p_business,p_site,extract(epoch FROM as_of_time),
            string_agg(movement_id::text||':'||sign::text,',' ORDER BY movement_id,sign))::text,'UTF8')),'hex') AS fingerprint FROM moves
    ), totals AS (
        SELECT v.site_id, v.site_name, v.item_id, v.entity_id, v.uom_id, NULL::uuid AS method_ref,
               sum(v.sign*v.qty) AS quantity, NULL::numeric AS value
          FROM moves v WHERE p_report='stock_on_hand'
         GROUP BY v.site_id, v.site_name, v.item_id, v.entity_id, v.uom_id
        UNION ALL
        SELECT v.site_id, v.site_name, v.item_id, v.entity_id, v.uom_id, c.method_version_ref,
               sum(v.sign*v.qty), sum(v.sign*c.base_value)
          FROM moves v JOIN fin.cost_layer c ON c.tenant_id=p_tenant AND c.movement_id=v.movement_id
         WHERE p_report='stock_valuation'
         GROUP BY v.site_id, v.site_name, v.item_id, v.entity_id, v.uom_id, c.method_version_ref
    ), numbered AS (
        SELECT t.*, i.name AS item_name, u.unit_code, e.legal_name, e.base_currency,
               row_number() OVER (ORDER BY t.site_name, t.site_id, i.name, t.item_id, e.legal_name, t.entity_id, u.unit_code, t.uom_id, t.method_ref) AS n
          FROM totals t
          JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=t.item_id
          JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=t.uom_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=t.entity_id
    )
    SELECT jsonb_build_object('as_of',as_of_time,'page',p_page,'snapshot',(SELECT fingerprint FROM basis),
        'next_page',CASE WHEN (SELECT count(*) FROM numbered)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END,
        'complete',p_page=0 AND (SELECT count(*) FROM numbered)<=500,
        'business_id',p_business,'site_id',p_site,'rows',coalesce(jsonb_agg(
          jsonb_build_object('business_id',p_business,'site_id',site_id,'site_label',site_name,'item_id',item_id,'item_label',item_name,
            'entity_label',legal_name,'unit',unit_code,'quantity',trim_scale(quantity)::text)
          || CASE WHEN p_report='stock_valuation' THEN jsonb_build_object('value',value::text,'currency',base_currency,'cost_basis',
               CASE WHEN api._stock_pool_site(p_tenant,p_business,item_id,site_id) IS NULL THEN 'BUSINESS_AVERAGE' ELSE 'SITE' END)
             ELSE '{}'::jsonb END ORDER BY n),'[]'::jsonb))
      INTO result
      FROM numbered WHERE n>p_page::bigint*500 AND n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant',coalesce(previous_context,''),true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN
        RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000';
    END IF;
    RETURN result;
END $$;
ALTER FUNCTION api.ui_stock_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_stock_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_stock_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text) TO c10_app_writer;
