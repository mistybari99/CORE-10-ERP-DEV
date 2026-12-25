-- 179 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). The recipes of a business on the console (C-211, K-150; C10-ENGINE's 178). Read only: no table,
-- grant, hold or registry row changes here.
--   * api.ui_recipes: without a business, the businesses whose recipes the reader may see; with one, everything the recipe page needs: whether the business makes
--     goods, whether one recipe method is in force, the recipes in force and waiting (or, for one good, all of them), the goods a recipe may name with their units
--     and the next revision, and the requests that nobody has carried out yet.
--   * WHO: whoever may publish recipes in that business (as api.recipe_bom_versions of 178), and the Owner (K-169). can_ask and can_publish are told apart:
--     the command takes a request at the root and publishes at the business, and one person needs both. Whoever has the right in a business only reads there.
--   * A request whose start has passed or whose revision somebody else took can never be published. The list says so, because the approval itself does not.
-- Renumbering: the file name, the '179' in the message and the (178) in the comments. Tests: tests/app-recipes.test.mjs.
DO $check$ BEGIN
    IF to_regclass('mfg.bom_line') IS NULL OR to_regprocedure('api._makes_goods(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('api._ui_owner_reads(text,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '179 requires the recipes (178) and the reads of the Owner (154)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.ui_recipes(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; me uuid; everything boolean; asks boolean := false;
        may uuid[] := '{}'; spot record; biz uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    everything := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, mdm._tenant_root(p_tenant), 'PublishRecipeBOM'); asks := true;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    FOR spot IN SELECT x.id, x.business_id FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind='BUSINESS' AND (place.business_id IS NULL OR x.business_id=place.business_id)
                 AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to) LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, spot.id, 'PublishRecipeBOM'); may := may || spot.business_id;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    biz := coalesce(p_business, place.business_id);
    -- a business the reader may not see and one that is not there get the same answer
    IF NOT (everything OR (biz IS NULL AND asks) OR (biz=ANY(may) AND (asks OR place.scope_kind='BUSINESS'))) OR (place.business_id IS NOT NULL AND biz<>place.business_id) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: recipes are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=biz) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    result := jsonb_build_object('as_of', at, 'can_ask', asks, 'businesses', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', b.id, 'business_label', b.name,
                      'makes_goods', api._makes_goods(p_tenant, b.id, at), 'can_publish', b.id=ANY(may)) ORDER BY b.name, b.id), '[]'::jsonb)
                FROM org.business b WHERE b.tenant_id=p_tenant AND (everything OR b.id=ANY(may)) AND (place.business_id IS NULL OR b.id=place.business_id)),
        'business', NULL);
    IF biz IS NOT NULL THEN
        WITH every AS MATERIALIZED (
            SELECT v.*, lead(v.effective_from) OVER (PARTITION BY v.output_item_id ORDER BY v.revision) AS ends FROM mfg.recipe_version v WHERE v.tenant_id=p_tenant AND v.business_id=biz
        ), last AS MATERIALIZED (SELECT e.output_item_id AS item_id, max(e.revision) AS revision, max(e.effective_from) AS starts FROM every e GROUP BY e.output_item_id
        ), page AS MATERIALIZED (
            SELECT e.*, i.name, i.base_uom_id, row_number() OVER (ORDER BY i.name, e.output_item_id, e.revision DESC) AS n FROM every e JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=e.output_item_id
             WHERE CASE WHEN p_item IS NULL THEN e.ends IS NULL OR e.ends>at ELSE e.output_item_id=p_item END
             ORDER BY i.name, e.output_item_id, e.revision DESC LIMIT 201
        ), goods AS MATERIALIZED (
            -- the settings of the good in this business now; the command asks again for the day the recipe starts
            SELECT i.id, i.name, i.base_uom_id, p.can_manufacture, row_number() OVER (ORDER BY i.name, i.id) AS n
              FROM (SELECT DISTINCT ON (x.item_id) x.* FROM mdm.business_item_profile x WHERE x.tenant_id=p_tenant AND x.business_id=biz AND x.effective_from<=at
                     ORDER BY x.item_id, x.effective_from DESC, x.revision DESC) p JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=p.item_id
             WHERE p.state='ACTIVE' AND p.can_stock
             ORDER BY i.name, i.id LIMIT 1001
        ), units AS MATERIALIZED (
            SELECT z.item_id, jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code, 'precision', u.precision) ORDER BY NOT z.base, u.unit_code, u.id) AS list
              FROM (SELECT g.id AS item_id, g.base_uom_id AS uom_id, true AS base FROM goods g UNION
                    SELECT g.id, c.from_uom_id, false FROM mdm.conversion c JOIN goods g ON g.base_uom_id=c.to_uom_id
                     WHERE c.tenant_id=p_tenant AND (c.item_id=g.id OR c.item_id IS NULL) AND c.from_uom_id<>g.base_uom_id AND c.effective_from<=at AND c.created_at<=at) z
              JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id GROUP BY z.item_id
        ), asked AS MATERIALIZED (
            -- the request writer takes any fields, so nothing here is trusted to be a date or a number
            SELECT r.id, r.state, r.requested_by=me AS mine, r.created_at, b.valid_until, q, i.name AS output_label,
                   (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
                   CASE WHEN q->'revision' IS DISTINCT FROM to_jsonb(coalesce(l.revision, 0)+1) THEN 'REVISION_TAKEN'
                        WHEN NOT pg_input_is_valid(coalesce(q->>'effective_from', ''), 'timestamptz') THEN 'START_PASSED'
                        WHEN (q->>'effective_from')::timestamptz<date_trunc('second', at) OR (q->>'effective_from')::timestamptz<=l.starts THEN 'START_PASSED' END AS stale
              FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
              LEFT JOIN pol.review_intent_binding b ON b.tenant_id=p_tenant AND b.request_id=r.id
              LEFT JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id::text=lower(q->>'output_item_id') LEFT JOIN last l ON l.item_id=i.id
             WHERE r.tenant_id=p_tenant AND r.action_key='PublishRecipeBOM' AND lower(q->>'business_id')=biz::text AND r.state IN ('SUBMITTED','PENDING','APPROVED') AND b.valid_until>at
             ORDER BY r.created_at DESC, r.id LIMIT 100)
        SELECT result || jsonb_build_object('business', jsonb_build_object('business_id', biz, 'item_id', p_item,
            -- 178 publishes only with exactly one method in force: none and two are both held
            'method_ready', (SELECT count(*)=1 FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.family_key='method_version_ref' AND d.schema_version='c10.recipe-method/1'
                              AND d.effective_from<=at AND (d.effective_to IS NULL OR d.effective_to>at)),
            'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('recipe_version_id', g.id, 'output_item_id', g.output_item_id, 'output_label', g.name, 'revision', g.revision,
                          'effective_from', g.effective_from, 'effective_to', g.ends, 'in_force', g.effective_from<=at AND (g.ends IS NULL OR at<g.ends),
                          'yield', trim_scale(b.base_output_qty)::text, 'uom_id', g.base_uom_id, 'unit', u.unit_code,
                          'lines', (SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'line_key', l.line_key, 'item_id', l.item_id, 'item_label', i.name, 'qty', trim_scale(l.qty)::text,
                                       'uom_id', l.uom_id, 'unit', lu.unit_code, 'base_qty', trim_scale(l.base_qty)::text, 'base_unit', bu.unit_code) ORDER BY l.line_no)
                                      FROM mfg.bom_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit lu ON lu.tenant_id=p_tenant AND lu.id=l.uom_id
                                      JOIN mdm.unit bu ON bu.tenant_id=p_tenant AND bu.id=i.base_uom_id WHERE l.tenant_id=p_tenant AND l.bom_id=b.id)) ORDER BY g.n), '[]'::jsonb)
                         FROM page g JOIN mfg.bom b ON b.tenant_id=p_tenant AND b.recipe_version_id=g.id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=g.base_uom_id WHERE g.n<=200),
            'more_recipes', (SELECT count(*)>200 FROM page),
            'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.id, 'item_label', g.name, 'base_uom_id', g.base_uom_id, 'made_here', g.can_manufacture, 'units', y.list,
                          'next_revision', coalesce(l.revision, 0)+1, 'starts_after', l.starts) ORDER BY g.n), '[]'::jsonb)
                       FROM goods g JOIN units y ON y.item_id=g.id LEFT JOIN last l ON l.item_id=g.id WHERE g.n<=1000),
            'more_items', (SELECT count(*)>1000 FROM goods),
            'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.mine, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                          'output_label', k.output_label, 'stale', k.stale, 'can_finish', k.review_id IS NOT NULL AND k.mine AND k.stale IS NULL AND asks AND biz=ANY(may), 'asked', k.q)
                          ORDER BY k.created_at DESC, k.id), '[]'::jsonb) FROM asked k))) INTO result;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_recipes(text, uuid, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_recipes(text, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_recipes(text, uuid, uuid, uuid, uuid) TO c10_app_writer;
