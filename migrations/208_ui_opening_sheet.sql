-- 208 (PROVISIONAL number; lane L4, C10-CONNECT). What a shop's first stock is written down with (Center H-21.38 (1), (5), (6)). Read only: no table, grant, hold or
-- registry row changes here, and no earlier function is replaced.
--   * api.ui_opening_sheet: for one business the open places, the goods with their units, and the two account codes a line of the r1 document (105) needs, so that a
--     person chooses names and writes a quantity and a value, and the page writes the codes. The commands stay the three that exist; every rule of 105, 106 and 119 stays.
--   * goods: what this business keeps in stock now (115). opened: the sites where goods of this kind have come already and that still stands; 119 refuses a first stock there
--     (opening_stock_not_first), and where one cost is kept for the whole business it refuses it at every site. by_lot: goods kept by lot (a last date needs one too); the r1
--     document has no place for a lot, so they cannot be opened with it.
--   * held: OPENING_METHOD_NOT_REGISTERED or ACCOUNT_ROLE_UNASSIGNED, the first thing that stands in the way; the codes are null while the accounts are missing.
-- Who reads: whoever holds StageOpeningR1 at the legal entity of that business, and the Owner, who gets no right from it: can says which of the three commands the reader
-- may send. Without the live synthetic marker the read answers HELD. Tests: tests/app-opening-sheet-read.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._entity_scope(uuid,uuid)') IS NULL OR to_regprocedure('api._account_role_at(uuid,uuid,uuid,text,timestamptz)') IS NULL
       OR to_regprocedure('pol.stock_valuation_method(uuid,timestamptz)') IS NULL OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '208 requires 114, 124, 133 and 147' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.ui_opening_sheet(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); is_owner boolean; me record; shop org.business; ent org.legal_entity; leaf uuid; can text[] := '{}';
        why text; stock uuid; offset_ uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO me FROM iam._tenant_actor(p_subject, p_tenant);
    IF me.principal_id IS NULL OR me.root_id IS DISTINCT FROM p_scope THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF p_business IS NULL THEN      -- a catalog probe: whoever may stage a first stock somewhere
        IF NOT is_owner AND NOT EXISTS (SELECT FROM iam.authority_grant g WHERE g.tenant_id=p_tenant AND g.membership_id=me.membership_id AND g.action_key='StageOpeningR1' AND g.effect='ALLOW'
                AND g.revoked_at IS NULL AND (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, g.scope_id, 'StageOpeningR1') f) IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT')) THEN
            RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ELSE
        SELECT * INTO shop FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business;
        SELECT e.* INTO ent FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=be.entity_id
         WHERE be.tenant_id=p_tenant AND be.business_id=shop.id AND be.association_period @> at;
        leaf := api._entity_scope(p_tenant, ent.id);
        can := ARRAY(SELECT x.op FROM (VALUES (1,'open_evidence_intent','OpenEvidenceIntent'),(2,'register_opening_source_evidence','RegisterOpeningSourceEvidence'),(3,'stage_opening_r1','StageOpeningR1')) x(n, op, act)
                      WHERE (SELECT f.fact FROM iam.resolve_scope_fact(p_subject, p_tenant, leaf, x.act) f) IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT') ORDER BY x.n);
        -- a business that is not there and one the reader has no right to get the same answer
        IF shop.id IS NULL OR leaf IS NULL OR NOT (is_owner OR 'stage_opening_r1' = ANY (can)) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a first stock is written down only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_business IS NOT NULL THEN
        -- 119 takes exactly one method in force, and never picks
        IF coalesce(cardinality(pol.stock_valuation_method(p_tenant, at)), 0)<>1 THEN why := 'OPENING_METHOD_NOT_REGISTERED'; END IF;
        BEGIN stock := api._account_role_at(p_tenant, ent.id, shop.id, 'INVENTORY', at); offset_ := api._account_role_at(p_tenant, ent.id, shop.id, 'OPENING_EQUITY', at);
        EXCEPTION WHEN object_not_in_prerequisite_state THEN stock := NULL; offset_ := NULL; why := coalesce(why, 'ACCOUNT_ROLE_UNASSIGNED'); END;
    END IF;
    WITH shops AS MATERIALIZED (
        SELECT s.id, s.site_code, s.name FROM org.site s WHERE s.tenant_id=p_tenant AND s.business_id=shop.id AND org.site_state(p_tenant, s.id, at)='ACTIVE'
    ), goods AS MATERIALIZED (
        SELECT i.id, i.item_code, i.name, i.base_uom_id, x.tracking_mode<>'BULK' AS by_lot,
               (SELECT z.stock_cost_per_site FROM mdm.business_item_profile z WHERE z.tenant_id=p_tenant AND z.business_id=shop.id AND z.item_id=i.id ORDER BY z.revision DESC LIMIT 1) AS per_site
          FROM mdm.item i CROSS JOIN LATERAL (SELECT y.* FROM mdm.business_item_profile y WHERE y.tenant_id=p_tenant AND y.business_id=shop.id AND y.item_id=i.id AND y.effective_from<=at
                                               ORDER BY y.effective_from DESC, y.revision DESC LIMIT 1) x
         WHERE i.tenant_id=p_tenant AND x.can_stock AND x.state<>'SUSPENDED' ORDER BY i.name, i.id LIMIT 1001
    ), units AS MATERIALIZED (          -- the goods' own unit first, then what the engine converts from (118)
        SELECT z.item_id, jsonb_agg(jsonb_build_object('code', u.unit_code, 'decimals', u.precision) ORDER BY NOT z.base, u.unit_code) AS list
          FROM (SELECT g.id AS item_id, g.base_uom_id AS uom_id, true AS base FROM goods g UNION
                SELECT g.id, c.from_uom_id, false FROM mdm.conversion c JOIN goods g ON c.to_uom_id=g.base_uom_id
                 WHERE c.tenant_id=p_tenant AND (c.item_id=g.id OR c.item_id IS NULL) AND c.from_uom_id<>c.to_uom_id AND c.effective_from<=at) z
          JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id GROUP BY z.item_id
    ), came AS MATERIALIZED (           -- the question of 119: a movement that still stands, in the books of this legal entity
        SELECT DISTINCT a.item_id, s.id AS site_id FROM inv.stock_account a JOIN goods g ON g.id=a.item_id JOIN org.location l ON l.tenant_id=p_tenant AND l.id=a.location_id
          JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id AND s.business_id=shop.id
         WHERE a.tenant_id=p_tenant AND a.title_entity_id=ent.id AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id=p_tenant AND a.id IN (m.to_account_id, m.from_account_id) AND m.original_movement_id IS NULL
                 AND NOT EXISTS (SELECT FROM inv.movement v WHERE v.tenant_id=p_tenant AND v.original_movement_id=m.id))
    )
    SELECT jsonb_build_object('as_of', at, 'business_id', shop.id, 'business_label', shop.name, 'entity_label', ent.legal_name, 'currency', ent.base_currency, 'scope_id', leaf, 'can', to_jsonb(can), 'held', why,
        'accounts', (SELECT jsonb_build_object('stock', a.account_code, 'offset', b.account_code) FROM fin.account a, fin.account b WHERE a.tenant_id=p_tenant AND a.id=stock AND b.tenant_id=p_tenant AND b.id=offset_),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'site_id', s.id, 'site_code', s.site_code, 'site_label', s.name) ORDER BY s.name, s.id, l.location_code), '[]'::jsonb)
                     FROM shops s JOIN org.location l ON l.tenant_id=p_tenant AND l.site_id=s.id WHERE l.state='ACTIVE' AND l.kind<>'SAFE' AND l.effective_from<=at),   -- a safe is no place for goods (206)
        'goods', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.id, 'item_code', g.item_code, 'item_label', g.name, 'units', y.list, 'by_lot', g.by_lot,
                      'opened', (SELECT coalesce(jsonb_agg(s.id ORDER BY s.name, s.id), '[]'::jsonb) FROM shops s WHERE EXISTS (SELECT FROM came c WHERE c.item_id=g.id AND (c.site_id=s.id OR NOT g.per_site)))) ORDER BY g.name, g.id), '[]'::jsonb)
                    FROM (SELECT * FROM goods ORDER BY name, id LIMIT 1000) g JOIN units y ON y.item_id=g.id),
        'more_goods', (SELECT count(*)>1000 FROM goods)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_opening_sheet(text, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_opening_sheet(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_opening_sheet(text, uuid, uuid, uuid) TO c10_app_writer;
