-- 239 (PROVISIONAL number; lane L4, C10-CONNECT). Goods kept by lot, on the console: which lot came, which lot is counted, and a wrong expiry date put right (C-319, Center K-171, K-153).
-- Read only: no table, grant, hold or registry row changes here, and no rule. The rules are those of 166 and 194.
--   * api.ui_lots (new): the lots of a company or of one shop, newest first, 200 a page: goods, code, the date in force and every date before it with the reason, and where they were. At the
--     root also what is left of them, the corrections asked for with the review to finish one with, and whether the reader may. At a shop no quantity: who counts there does not read the
--     books. Papers of kind LOT_DATE that no correction has used. WHO: at the root the Owner and who holds CorrectLotExpiry; at a shop the Owner and who issues, counts or registers a sheet.
--   * api.ui_purchase_orders (157): at a site each line says by_lot and expiry_required, so the receipt asks for the lot before the command refuses it. At the root both are null.
--   * api.ui_stock_places (234) and api.ui_stock_counts (161): a row carries lot_code and expiry_date; before, two lots of one item were two rows that looked alike. A sheet that a correction
--     used is no longer among those that wait.
--     Goods kept by lot can be thrown away lot by lot (166): waste_by_lot says that the console carries lot_id, and a request for waste names its lot.
--   * api._ui_names (234): a lot has a name for who approves, a stock sheet its number, a difference of a count its lot.
-- K-3: the four replaced bodies are checked by hash first. Renumbering: the file name and the '239' in the messages. Tests: tests/app-lots.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_purchase_orders(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '05bd47ae3b7e027c8ad7d2173af80814e0c7e8b29dbf6c679c877855f96e4522' THEN
        RAISE EXCEPTION '239 base differs from the reviewed body of api.ui_purchase_orders (157)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_places(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'c39fbf51ccbcaa4915f61c029c441ee432c0a409fc85cbe55928606d0f507d63' THEN
        RAISE EXCEPTION '239 base differs from the reviewed body of api.ui_stock_places (234)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_counts(text,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'efc47876c828894dce6336c88636349703d553871b028bc716cf2bb4ac330238' THEN
        RAISE EXCEPTION '239 base differs from the reviewed body of api.ui_stock_counts (161)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api._ui_names(uuid,uuid[],boolean)')) IS DISTINCT FROM '0175ff44c1f5872587ca281855516591be2f6f7fe4250bc3f8df518f65d4693e' THEN
        RAISE EXCEPTION '239 base differs from the reviewed body of api._ui_names (234)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api.correct_lot_expiry(text,uuid,jsonb,text)') IS NULL THEN RAISE EXCEPTION '239 requires 194' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.ui_lots(p_subject text, p_tenant uuid, p_scope uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ok boolean; root boolean; can boolean := false; a text; me uuid; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    root := place.scope_kind='TENANT'; ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF root THEN
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'CorrectLotExpiry'); can := true; ok := true;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ELSIF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['IssueStock','RecordCount','RegisterStockSheetEvidence'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: lots are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT z.created_at, z.id INTO edge FROM inv.stock_lot z WHERE z.tenant_id=p_tenant AND z.id=p_after
       AND (root OR EXISTS (SELECT FROM inv.stock_account k JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id WHERE k.tenant_id=p_tenant AND k.lot_id=z.id AND l.site_id=place.site_id));
    IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
    WITH page AS MATERIALIZED (
        SELECT z.id, z.item_id, z.lot_code, z.expiry_date, z.created_at FROM inv.stock_lot z
         WHERE z.tenant_id=p_tenant AND (edge.id IS NULL OR (z.created_at, z.id)<(edge.created_at, edge.id))
           AND (root OR EXISTS (SELECT FROM inv.stock_account k JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id WHERE k.tenant_id=p_tenant AND k.lot_id=z.id AND l.site_id=place.site_id))
         ORDER BY z.created_at DESC, z.id DESC LIMIT 201),
    shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p),
    spots AS MATERIALIZED (
        SELECT k.lot_id, k.id AS account_id, l.id AS location_id, l.location_code, s.id AS site_id, s.name AS site_name, s.business_id FROM inv.stock_account k
          JOIN org.location l ON l.tenant_id=p_tenant AND l.id=k.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
         WHERE k.tenant_id=p_tenant AND k.lot_id IN (SELECT x.id FROM shown x) AND (root OR s.id=place.site_id)),
    -- never at a shop: who counts there must not read what the books hold
    held AS MATERIALIZED (
        SELECT v.account_id, sum(v.q) AS qty FROM (SELECT m.to_account_id AS account_id, m.qty AS q FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.to_account_id IN (SELECT x.account_id FROM spots x)
                UNION ALL SELECT m.from_account_id, -m.qty FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.from_account_id IN (SELECT x.account_id FROM spots x)) v GROUP BY v.account_id),
    there AS MATERIALIZED (
        SELECT x.lot_id, sum(q.qty) AS qty, min(d.today) AS today, jsonb_agg(jsonb_build_object('site_id', x.site_id, 'site_label', x.site_name, 'location_id', x.location_id, 'location_code', x.location_code)
                 || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(q.qty, 0))::text) ELSE '{}'::jsonb END ORDER BY x.site_name, x.site_id, x.location_code, x.account_id) AS list
          FROM spots x LEFT JOIN held q ON q.account_id=x.account_id
          LEFT JOIN (SELECT b.business_id, CASE WHEN EXISTS (SELECT FROM org.locale_policy o WHERE o.tenant_id=p_tenant AND o.business_id=b.business_id) THEN api._business_day(p_tenant, b.business_id, at) END AS today FROM (SELECT DISTINCT y.business_id FROM spots y) b) d ON d.business_id=x.business_id GROUP BY x.lot_id),
    asked AS MATERIALIZED (
        SELECT DISTINCT ON (d.doc->>'lot_id') d.doc, r.id, r.state, r.requested_by, r.created_at,
               (SELECT y.id FROM pol.review_decision y WHERE y.tenant_id=p_tenant AND y.request_id=r.id AND y.decision='APPROVE' AND r.state='APPROVED' ORDER BY y.reviewed_at DESC, y.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload' AS doc) d
         WHERE root AND r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.action_key='CorrectLotExpiry' ORDER BY d.doc->>'lot_id', r.created_at DESC, r.id)
    SELECT jsonb_build_object('as_of', at, 'may', jsonb_build_object('correct', can),
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('lot_id', x.id, 'item_id', x.item_id, 'item_label', i.name, 'base_unit', u.unit_code, 'lot_code', x.lot_code, 'expiry_date', c.in_force,
                       -- NULL: no date, or its business has no time zone yet
                       'expired', c.in_force < t.today, 'received_at', x.created_at, 'places', coalesce(t.list, '[]'::jsonb),
                       -- a date that is a must can be changed and not taken away (194)
                       'expiry_required', EXISTS (SELECT FROM (SELECT DISTINCT ON (y.business_id) y.expiry_required FROM mdm.business_item_profile y
                                                    WHERE y.tenant_id=p_tenant AND y.item_id=x.item_id ORDER BY y.business_id, y.revision DESC) v WHERE v.expiry_required),
                       -- as it came, then each correction; the last one counts
                       'dates', (SELECT jsonb_build_array(jsonb_build_object('expiry_date', x.expiry_date, 'recorded_at', x.created_at, 'reason', NULL))
                                        || coalesce(jsonb_agg(jsonb_build_object('expiry_date', e.expiry_date, 'recorded_at', e.created_at, 'reason', e.reason) ORDER BY e.revision), '[]'::jsonb)
                                   FROM inv.lot_expiry_correction e WHERE e.tenant_id=p_tenant AND e.lot_id=x.id))
                     || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(t.qty, 0))::text) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
                   FROM shown x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=i.base_uom_id
                   LEFT JOIN there t ON t.lot_id=x.id CROSS JOIN LATERAL (SELECT api._lot_expiry(p_tenant, x.id) AS in_force) c WHERE x.n<=200),
        'next_after', (SELECT x.id FROM shown x WHERE x.n=200 AND EXISTS (SELECT FROM shown y WHERE y.n=201)),
        -- the newest 200 papers of this kind that no correction has used
        'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', w.artifact_id, 'sheet_no', w.doc->>'sheet_no', 'site_id', w.site_id, 'site_label', w.name, 'registered_at', w.created_at)
                       ORDER BY w.created_at DESC, w.artifact_id), '[]'::jsonb)
                     FROM (SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, d.doc FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                             CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                             JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
                            WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND d.doc->>'sheet_kind'='LOT_DATE' AND (root OR s.id=place.site_id)
                              AND NOT EXISTS (SELECT FROM inv.lot_expiry_correction x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
                            ORDER BY f.created_at DESC, v.artifact_id LIMIT 200) w),
        -- the newest correction asked for each lot, until it is carried out. date_changed: another correction came first, so this one is refused and has to be asked again
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                          'lot_id', z.id, 'item_label', i.name, 'lot_code', z.lot_code, 'current_expiry_date', k.doc->'current_expiry_date', 'expiry_date', k.doc->'expiry_date', 'reason', k.doc->'reason',
                          'sheet_id', k.doc->'evidence_ids'->0, 'date_changed', (k.doc->>'current_expiry_date')::date IS DISTINCT FROM api._lot_expiry(p_tenant, z.id)) ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
                       FROM asked k JOIN inv.stock_lot z ON z.tenant_id=p_tenant AND z.id::text=lower(k.doc->>'lot_id') JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id WHERE k.state<>'ADOPTED')) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_lots(text, uuid, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_lots(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_lots(text, uuid, uuid, uuid) TO c10_app_writer;

CREATE OR REPLACE FUNCTION api.ui_purchase_orders(p_subject text, p_tenant uuid, p_scope uuid, p_po uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; money boolean; ok boolean; place iam.scope_registry; o record; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    money := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); ok := money;
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope;
    IF NOT ok THEN
        IF place.scope_kind IS NULL OR place.scope_kind NOT IN ('TENANT','SITE') THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
        FOREACH a IN ARRAY CASE WHEN place.scope_kind='TENANT' THEN ARRAY['AuthorizePurchase','RecordReceiptEvidence'] ELSE ARRAY['RecordReceiptEvidence','RegisterGoodsReceiptEvidence'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; money := a='AuthorizePurchase'; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: orders are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_po IS NOT NULL AND p_after IS NOT NULL THEN RAISE EXCEPTION 'invalid purchase order request' USING ERRCODE='22023'; END IF;

    IF p_po IS NULL THEN
        -- newest first, 100 at a time; the next page starts after the last order shown, so a new order never shifts a row
        SELECT x.created_at, x.id INTO edge FROM pur.purchase_order x
         WHERE x.tenant_id=p_tenant AND x.id=p_after AND (place.entity_id IS NULL OR x.entity_id=place.entity_id);
        IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'purchase_order_unknown' USING ERRCODE='23503'; END IF;
        WITH page AS MATERIALIZED (
            SELECT x.* FROM pur.purchase_order x
             WHERE x.tenant_id=p_tenant AND (place.entity_id IS NULL OR x.entity_id=place.entity_id) AND (edge.id IS NULL OR (x.created_at, x.id)<(edge.created_at, edge.id))
             ORDER BY x.created_at DESC, x.id DESC LIMIT 101),
        shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p)
        SELECT jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('po_id', s.id, 'order_code', s.order_code, 'state', s.state, 'ordered_at', s.created_at,
                    'supplier_id', s.supplier_id, 'supplier_label', y.name, 'entity_id', s.entity_id, 'entity_label', e.legal_name, 'direct', s.direct_note_id IS NOT NULL)
                    || CASE WHEN money THEN jsonb_build_object('currency', s.currency, 'approved_limit', trim_scale(s.approved_limit)::text, 'total',
                         (SELECT trim_scale(sum(l.qty*l.unit_price))::text FROM pur.purchase_line l WHERE l.tenant_id=p_tenant AND l.po_id=s.id)) ELSE '{}'::jsonb END
                    ORDER BY s.n) FILTER (WHERE s.n<=100), '[]'::jsonb),
                 'next_after', CASE WHEN count(*)>100 THEN (array_agg(s.id) FILTER (WHERE s.n=100))[1] END) INTO result
          FROM shown s JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=s.supplier_id JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=s.entity_id;
        -- orders asked for and not given yet. Each is all prices, so only who sees amounts sees one
        result := result || jsonb_build_object('requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at,
                    'valid_until', k.valid_until, 'can_finish', k.can_finish, 'supplier_label', y.name, 'entity_label', e.legal_name, 'order', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
              FROM api._ui_open_requests(p_subject, p_tenant, 'AuthorizePurchase') k JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=(k.document->>'entity_id')::uuid
              JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(k.document->>'supplier_id')::uuid
             WHERE money AND (place.entity_id IS NULL OR e.id=place.entity_id)));
    ELSE
        SELECT x.*, y.name AS supplier_name, e.legal_name INTO o FROM pur.purchase_order x JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
          JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id
         WHERE x.tenant_id=p_tenant AND x.id=p_po AND (place.entity_id IS NULL OR x.entity_id=place.entity_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'purchase_order_unknown' USING ERRCODE='23503'; END IF;
        SELECT jsonb_build_object('po_id', o.id, 'order_code', o.order_code, 'state', o.state, 'ordered_at', o.created_at, 'supplier_id', o.supplier_id,
                'supplier_label', o.supplier_name, 'entity_id', o.entity_id, 'entity_label', o.legal_name, 'direct', o.direct_note_id IS NOT NULL)
            || CASE WHEN money THEN jsonb_build_object('currency', o.currency, 'approved_limit', trim_scale(o.approved_limit)::text,
                 'total', (SELECT trim_scale(sum(l.qty*l.unit_price))::text FROM pur.purchase_line l WHERE l.tenant_id=p_tenant AND l.po_id=o.id)) ELSE '{}'::jsonb END
            || jsonb_build_object(
            -- the engine's own progress (137): what stands is received and not reversed. Shown in the unit of the order, to 12 places
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'line_no', z.line_no, 'item_id', z.item_id, 'item_label', i.name,
                        'uom_id', z.uom_id, 'unit', u.unit_code, 'base_uom_id', z.base_uom_id, 'base_unit', bu.unit_code, 'ordered', trim_scale(z.qty)::text,
                        'received', trim_scale(round(z.stands*z.den/z.num, 12))::text,
                        -- at a site: whether the receipt must say which lot came, and its expiry date (166)
                        'by_lot', CASE WHEN place.site_id IS NOT NULL THEN coalesce(k.tracking_mode='LOT', false) END, 'expiry_required', CASE WHEN place.site_id IS NOT NULL THEN coalesce(k.expiry_required, false) END, 'remaining', trim_scale(greatest(0, z.qty-round(z.stands*z.den/z.num, 12)))::text)
                        || CASE WHEN money THEN jsonb_build_object('unit_price', trim_scale(z.unit_price)::text) ELSE '{}'::jsonb END ORDER BY z.line_no), '[]'::jsonb)
                      FROM api._order_progress(p_tenant, o.id) z JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id
                      JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id JOIN mdm.unit bu ON bu.tenant_id=p_tenant AND bu.id=z.base_uom_id
                      LEFT JOIN LATERAL api._stock_tracking(p_tenant, place.business_id, z.item_id) k ON place.site_id IS NOT NULL),
            -- the notes of this order that no receipt has used yet
            'notes', (SELECT coalesce(jsonb_agg(jsonb_build_object('note_id', n.artifact_id, 'note_no', n.doc->>'note_no', 'site_id', s.id, 'site_label', s.name,
                         'registered_at', n.created_at) ORDER BY n.created_at, n.artifact_id), '[]'::jsonb)
                       FROM (SELECT v.artifact_id, v.scope_id, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb AS doc FROM ops.artifact_provenance v
                               JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                              WHERE v.tenant_id=p_tenant AND v.kind='GOODS_RECEIPT_NOTE' AND (place.site_id IS NULL OR v.scope_id=p_scope)
                                AND NOT EXISTS (SELECT FROM pur.receipt_evidence r WHERE r.tenant_id=p_tenant AND r.evidence_ref=v.artifact_id)) n
                       JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=n.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
                      WHERE n.doc->>'po_id'=o.id::text),
            -- where the goods of a receipt may be put: only at a selected site
            'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'location_kind', l.kind) ORDER BY l.location_code, l.id), '[]'::jsonb)
                         FROM org.location l WHERE l.tenant_id=p_tenant AND l.site_id=place.site_id AND l.state='ACTIVE' AND l.effective_from<=statement_timestamp()),
            -- receipts above this order, asked for and not recorded yet; at a site only those whose note is of that site
            'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                         'can_finish', k.can_finish, 'site_id', v.site_id, 'site_label', v.site_label, 'note_no', v.note_no,
                         'receipt', (k.document-'evidence_ids') || jsonb_build_object('note_id', k.document->'evidence_ids'->0)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                       FROM api._ui_open_requests(p_subject, p_tenant, 'RecordReceiptEvidence') k
                       JOIN LATERAL (SELECT s.id AS site_id, s.name AS site_label, convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no' AS note_no, n.scope_id
                                       FROM ops.artifact_provenance n JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=n.artifact_id
                                       JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=n.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
                                      WHERE n.tenant_id=p_tenant AND n.artifact_id=(k.document->'evidence_ids'->>0)::uuid AND n.kind='GOODS_RECEIPT_NOTE') v ON true
                      WHERE lower(k.document->>'po_id')=o.id::text AND (place.site_id IS NULL OR v.scope_id=p_scope)
                        -- the note was used by another receipt since
                        AND NOT EXISTS (SELECT FROM pur.receipt_evidence u WHERE u.tenant_id=p_tenant AND u.evidence_ref=(k.document->'evidence_ids'->>0)::uuid))) INTO result;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_stock_places(p_subject text, p_tenant uuid, p_scope uuid, p_location uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ok boolean; root boolean; worth boolean; a text;
        loc record; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    root := place.scope_kind='TENANT'; ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); worth := root;
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        FOREACH a IN ARRAY CASE WHEN root THEN ARRAY['RecordDisposition'] ELSE ARRAY['IssueStock','RecordCount','RegisterStockSheetEvidence','DispatchStock'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: stock places are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_location IS NULL AND p_after IS NOT NULL THEN RAISE EXCEPTION 'invalid stock place request' USING ERRCODE='22023'; END IF;

    IF p_location IS NULL THEN
        WITH waiting AS MATERIALIZED (
            SELECT v.artifact_id, s.id AS site_id, s.name, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb AS doc FROM ops.artifact_provenance v
              JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
              JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
              WHERE v.tenant_id=p_tenant AND v.kind='STOCK_SHEET' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
              -- the papers of transfers and of production stand on their own pages
              AND convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_kind' IN ('ISSUE','WASTE','COUNT')
              AND NOT EXISTS (SELECT FROM inv.stock_issue x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.count_session x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.lot_expiry_correction x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              ORDER BY f.created_at DESC, v.artifact_id LIMIT 201)
        SELECT jsonb_build_object(
            -- a sheet serves one command; the newest 200 that none has used
            'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', n.artifact_id, 'sheet_no', n.doc->>'sheet_no', 'sheet_kind', n.doc->>'sheet_kind',
                          'site_id', n.site_id, 'site_label', n.name, 'registered_at', n.created_at) ORDER BY n.created_at DESC, n.artifact_id), '[]'::jsonb)
                         FROM (SELECT * FROM waiting ORDER BY created_at DESC, artifact_id LIMIT 200) n),
            'more_sheets', (SELECT count(*)>200 FROM waiting),
            'waste_by_lot', true,
            'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'location_kind', l.kind, 'site_id', s.id, 'site_label', s.name)
                          ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                         FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                        WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
                          AND (place.business_id IS NULL OR s.business_id=place.business_id)),
            -- waste asked for and not recorded yet, while its sheet is still unused. Each carries a ceiling, so only who sees worth sees one
            'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                          'can_finish', k.can_finish, 'approved_limit', z.payload->>'amount', 'currency', z.payload->>'currency', 'sheet_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no',
                          'site_id', s.id, 'site_label', s.name, 'location_code', l.location_code, 'item_label', i.name, 'lot_code', o.lot_code, 'expiry_date', api._lot_expiry(p_tenant, o.id), 'unit', u.unit_code,
                          'waste', (k.document-'evidence_ids') || jsonb_build_object('sheet_id', k.document->'evidence_ids'->0)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                         FROM api._ui_open_requests(p_subject, p_tenant, 'RecordDisposition') k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
                         JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=(k.document->'evidence_ids'->>0)::uuid
                         JOIN org.location l ON l.tenant_id=p_tenant AND l.id=(k.document->>'location_id')::uuid JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                         JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=(k.document->>'item_id')::uuid JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=(k.document->>'uom_id')::uuid
                         LEFT JOIN inv.stock_lot o ON o.tenant_id=p_tenant AND o.id=(k.document->>'lot_id')::uuid
                        WHERE worth AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
                          AND NOT EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=f.id)),
            'rows', '[]'::jsonb, 'next_after', NULL) INTO result;
    ELSE
        SELECT l.id, s.id AS site_id, s.business_id, be.entity_id INTO loc FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
          JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=s.business_id AND be.association_period @> at
         WHERE l.tenant_id=p_tenant AND l.id=p_location AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
           AND (place.business_id IS NULL OR s.business_id=place.business_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_location_unknown' USING ERRCODE='23503'; END IF;
        SELECT i.name, k.id INTO edge FROM inv.stock_account k JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=k.item_id
         WHERE k.tenant_id=p_tenant AND k.id=p_after AND k.location_id=loc.id AND k.title_entity_id=loc.entity_id;
        IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'stock_account_unknown' USING ERRCODE='23503'; END IF;
        -- by item name, 200 at a time; the next page starts after the last account shown
        WITH page AS MATERIALIZED (
            SELECT k.id, k.item_id, k.lot_id, i.name, i.base_uom_id FROM inv.stock_account k JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=k.item_id
             WHERE k.tenant_id=p_tenant AND k.location_id=loc.id AND k.title_entity_id=loc.entity_id AND (edge.id IS NULL OR (i.name, k.id)>(edge.name, edge.id))
             ORDER BY i.name, k.id LIMIT 201),
        shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.name, p.id) AS n FROM page p),
        units AS MATERIALIZED (
            SELECT z.item_id, jsonb_agg(jsonb_build_object('uom_id', u.id, 'unit', u.unit_code) ORDER BY NOT z.base, u.unit_code, u.id) AS list
              FROM (SELECT x.item_id, x.base_uom_id AS uom_id, true AS base FROM shown x UNION
                    SELECT x.item_id, c.from_uom_id, false FROM mdm.conversion c JOIN shown x ON x.base_uom_id=c.to_uom_id
                     WHERE c.tenant_id=p_tenant AND (c.item_id=x.item_id OR c.item_id IS NULL) AND c.from_uom_id<>x.base_uom_id AND c.effective_from<=at AND c.created_at<=at) z
              JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id GROUP BY z.item_id),
        -- never at a site: who counts there must not read what the books hold
        held AS MATERIALIZED (
            SELECT v.account_id, sum(v.q) AS qty FROM (SELECT m.to_account_id AS account_id, m.qty AS q FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.to_account_id IN (SELECT x.id FROM shown x)
                    UNION ALL SELECT m.from_account_id, -m.qty FROM inv.movement m WHERE root AND m.tenant_id=p_tenant AND m.from_account_id IN (SELECT x.id FROM shown x)) v GROUP BY v.account_id),
        worth AS MATERIALIZED (SELECT t.* FROM (SELECT array_agg(x.item_id) AS items FROM shown x WHERE root) y, api._ui_pool_totals(p_tenant, loc.entity_id, loc.business_id, loc.site_id, y.items) t WHERE root)
        SELECT jsonb_build_object('location_id', loc.id, 'site_id', loc.site_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('account_id', x.id, 'item_id', x.item_id, 'item_label', x.name,
                    -- goods kept by lot have one row for each lot, so who counts can tell them apart
                    'lot_id', x.lot_id, 'lot_code', o.lot_code, 'expiry_date', api._lot_expiry(p_tenant, x.lot_id),
                    'base_uom_id', x.base_uom_id, 'base_unit', b.unit_code,
                    'units', y.list) || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(q.qty, 0))::text,
                        'average_cost', CASE WHEN t.qty>0 THEN trim_scale(round(t.value/t.qty, 8))::text END) ELSE '{}'::jsonb END ORDER BY x.n) FILTER (WHERE x.n<=200), '[]'::jsonb),
                 'next_after', CASE WHEN count(*)>200 THEN (array_agg(x.id) FILTER (WHERE x.n=200))[1] END) INTO result
          FROM shown x JOIN mdm.unit b ON b.tenant_id=p_tenant AND b.id=x.base_uom_id JOIN units y ON y.item_id=x.item_id
          LEFT JOIN held q ON q.account_id=x.id LEFT JOIN inv.stock_lot o ON o.tenant_id=p_tenant AND o.id=x.lot_id LEFT JOIN worth t ON t.item_id=x.item_id;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_stock_counts(p_subject text, p_tenant uuid, p_scope uuid, p_count uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; ok boolean; books boolean; a text; me uuid; c record; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); books := ok OR place.scope_kind='TENANT';
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        FOREACH a IN ARRAY CASE WHEN books THEN ARRAY['ApproveCountAdjustment','ReviewAction'] ELSE ARRAY['RecordCount'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: counts are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_count IS NOT NULL AND p_after IS NOT NULL THEN RAISE EXCEPTION 'invalid stock count request' USING ERRCODE='22023'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;

    -- one count named by either id must lie in the selected scope
    IF p_count IS NOT NULL OR p_after IS NOT NULL THEN
        SELECT h.id, h.created_at, h.snapshot_at, h.sheet_no, h.observer_id, l.id AS location_id, l.location_code, s.id AS site_id, s.name AS site_name, s.business_id INTO c
          FROM inv.count_session h JOIN org.location l ON l.tenant_id=p_tenant AND l.id=h.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
         WHERE h.tenant_id=p_tenant AND h.id=coalesce(p_count, p_after) AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'count_unknown' USING ERRCODE='23503'; END IF;
    END IF;

    IF p_count IS NULL THEN
        IF p_after IS NOT NULL THEN SELECT c.created_at, c.id INTO edge; ELSE SELECT NULL::timestamptz AS created_at, NULL::uuid AS id INTO edge; END IF;
        WITH page AS MATERIALIZED (
            SELECT h.id, h.created_at, h.snapshot_at, h.sheet_no, h.observer_id, l.location_code, s.id AS site_id, s.name AS site_name, s.business_id
              FROM inv.count_session h JOIN org.location l ON l.tenant_id=p_tenant AND l.id=h.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
             WHERE h.tenant_id=p_tenant AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
               AND (edge.id IS NULL OR (h.created_at, h.id)<(edge.created_at, edge.id))
             ORDER BY h.created_at DESC, h.id DESC LIMIT 101),
        shown AS MATERIALIZED (SELECT p.*, row_number() OVER (ORDER BY p.created_at DESC, p.id DESC) AS n FROM page p),
        sums AS MATERIALIZED (
            SELECT o.parent_id, count(*) AS lines, count(d.id) AS differences, count(d.id) FILTER (WHERE g.id IS NULL) AS open
              FROM inv.count_observation o LEFT JOIN inv.count_discrepancy d ON d.tenant_id=p_tenant AND d.observation_id=o.id
              LEFT JOIN inv.count_adjustment_line g ON g.tenant_id=p_tenant AND g.discrepancy_id=d.id
             WHERE o.tenant_id=p_tenant AND o.parent_id IN (SELECT x.id FROM shown x) GROUP BY o.parent_id)
        SELECT jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('count_id', x.id, 'sheet_no', x.sheet_no, 'business_id', x.business_id, 'site_id', x.site_id, 'site_label', x.site_name,
                    'location_code', x.location_code, 'counted_at', x.snapshot_at, 'recorded_at', x.created_at, 'mine', x.observer_id=me,
                    'lines', coalesce(z.lines, 0), 'differences', coalesce(z.differences, 0), 'open', coalesce(z.open, 0)) ORDER BY x.n) FILTER (WHERE x.n<=100), '[]'::jsonb),
                 'next_after', CASE WHEN count(*)>100 THEN (array_agg(x.id) FILTER (WHERE x.n=100))[1] END) INTO result
          FROM shown x LEFT JOIN sums z ON z.parent_id=x.id;
    ELSE
        WITH seen AS MATERIALIZED (
            SELECT o.id, o.line_no, o.account_id, o.observed_qty, o.uom_id, o.base_qty, k.item_id, k.lot_id, k.title_entity_id, n.expected_base_qty, n.base_uom_id, n.movement_watermark,
                   d.id AS discrepancy_id, d.signed_base_delta, g.movement_id, j.created_at AS adjusted_at, books AND d.id IS NOT NULL AND g.id IS NULL AS waits
              FROM inv.count_observation o JOIN inv.stock_account k ON k.tenant_id=p_tenant AND k.id=o.account_id JOIN inv.serial_count_snapshot n ON n.tenant_id=p_tenant AND n.observation_id=o.id
              LEFT JOIN inv.count_discrepancy d ON d.tenant_id=p_tenant AND d.observation_id=o.id
              LEFT JOIN inv.count_adjustment_line g ON g.tenant_id=p_tenant AND g.discrepancy_id=d.id
              LEFT JOIN inv.count_adjustment j ON j.tenant_id=p_tenant AND j.id=g.adjustment_id
             WHERE o.tenant_id=p_tenant AND o.parent_id=c.id),
        worth AS MATERIALIZED (SELECT t.* FROM (SELECT v.title_entity_id AS entity_id, array_agg(v.item_id) AS items FROM seen v WHERE v.waits GROUP BY v.title_entity_id) y,
                                      api._ui_pool_totals(p_tenant, y.entity_id, c.business_id, c.site_id, y.items) t)
        SELECT jsonb_build_object('count_id', c.id, 'sheet_no', c.sheet_no, 'business_id', c.business_id, 'site_id', c.site_id, 'site_label', c.site_name, 'location_id', c.location_id,
                'location_code', c.location_code, 'counted_at', c.snapshot_at, 'recorded_at', c.created_at, 'mine', c.observer_id=me, 'next_after', NULL,
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('line_no', o.line_no, 'account_id', o.account_id, 'item_id', o.item_id, 'item_label', i.name, 'lot_code', y.lot_code, 'expiry_date', api._lot_expiry(p_tenant, o.lot_id),
                        'counted', trim_scale(o.observed_qty)::text, 'uom_id', o.uom_id, 'unit', u.unit_code, 'counted_base', trim_scale(o.base_qty)::text, 'base_unit', b.unit_code,
                        'differs', o.discrepancy_id IS NOT NULL)
                    || CASE WHEN books THEN jsonb_build_object('books', trim_scale(o.expected_base_qty)::text, 'discrepancy_id', o.discrepancy_id, 'difference', trim_scale(o.signed_base_delta)::text,
                         'adjusted_at', o.adjusted_at, 'movement_id', o.movement_id,
                         -- while a difference is open: whether goods moved since (then the count has to be made again), and what it is worth at today's average
                         'moved_since', CASE WHEN o.waits THEN (SELECT q.watermark<>o.movement_watermark FROM api._stock_account_state(p_tenant, o.account_id) q) END,
                         'value_now', CASE WHEN o.waits AND t.qty>0 THEN trim_scale(round(abs(o.signed_base_delta)*t.value/t.qty, 8))::text END) ELSE '{}'::jsonb END ORDER BY o.line_no), '[]'::jsonb)
                  FROM seen o JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=o.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=o.uom_id
                  JOIN mdm.unit b ON b.tenant_id=p_tenant AND b.id=o.base_uom_id LEFT JOIN worth t ON t.item_id=o.item_id LEFT JOIN inv.stock_lot y ON y.tenant_id=p_tenant AND y.id=o.lot_id)) INTO result;
    END IF;
    -- adjustments asked for and not posted yet, of the counts of this place: all of them beside the list, one count's own beside its lines
    IF books THEN
        result := result || jsonb_build_object('requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at,
                      -- who counted never books the difference (160)
                      'valid_until', k.valid_until, 'can_finish', k.can_finish AND h.observer_id<>me, 'approved_limit', z.payload->>'amount', 'currency', z.payload->>'currency', 'sheet_no', h.sheet_no,
                      'site_id', s.id, 'site_label', s.name, 'location_code', l.location_code, 'adjustment', k.document) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                 FROM api._ui_open_requests(p_subject, p_tenant, 'ApproveCountAdjustment') k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
                 JOIN inv.count_session h ON h.tenant_id=p_tenant AND h.id=(k.document->>'count_id')::uuid
                 JOIN org.location l ON l.tenant_id=p_tenant AND l.id=h.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                WHERE (p_count IS NULL OR h.id=p_count) AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
                  AND NOT EXISTS (SELECT FROM inv.count_adjustment_line g WHERE g.tenant_id=p_tenant AND g.discrepancy_id IN (SELECT x::uuid FROM jsonb_array_elements_text(k.document->'discrepancy_ids') x))));
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api._ui_names(p_tenant uuid, p_ids uuid[], p_money boolean) RETURNS TABLE (id uuid, kind text, label text, facts jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH ids AS MATERIALIZED (SELECT DISTINCT u AS id FROM unnest(p_ids) u)
    SELECT i.id, 'ENTITY' AS kind, t.legal_name AS label, NULL::jsonb AS facts FROM ids i JOIN org.legal_entity t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'BUSINESS', t.name, NULL FROM ids i JOIN org.business t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'SITE', t.name, NULL FROM ids i JOIN org.site t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'LOCATION', s.name || ' / ' || t.location_code, NULL FROM ids i JOIN org.location t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    UNION ALL SELECT i.id, 'PARTY', t.name, NULL FROM ids i JOIN mdm.party t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ITEM', t.name, NULL FROM ids i JOIN mdm.item t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a lot by its goods and what is printed on it
    UNION ALL SELECT i.id, 'LOT', m.name, jsonb_build_object('lot_code', t.lot_code, 'expiry_date', api._lot_expiry(p_tenant, t.id)) FROM ids i JOIN inv.stock_lot t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id
    UNION ALL SELECT i.id, 'UNIT', t.unit_code, NULL FROM ids i JOIN mdm.unit t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ACCOUNT', t.account_code, NULL FROM ids i JOIN fin.account t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ORDER', t.order_code, jsonb_build_object('supplier_label', y.name, 'state', t.state) FROM ids i JOIN pur.purchase_order t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.supplier_id
    -- a line of an order: what was ordered, to set beside what came
    UNION ALL SELECT i.id, 'ORDER_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'ordered', trim_scale(t.qty)::text, 'unit', u.unit_code)
                -- the person who asked may be somebody to whom the order page shows no price
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN pur.purchase_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    UNION ALL SELECT i.id, 'BANK_ACCOUNT', t.account_alias, NULL FROM ids i JOIN pay.bank_account t ON t.tenant_id = p_tenant AND t.id = i.id
    -- a bill by the number the supplier gave it, a running cost still owed by its words; an opening balance has neither
    UNION ALL SELECT i.id, 'BILL', coalesce(m.invoice_number, v.description), jsonb_build_object('supplier_label', y.name, 'due_date', t.due_date)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                LEFT JOIN pur.invoice_match m ON m.tenant_id = p_tenant AND m.occurrence_id = j.occurrence_id AND m.state = 'MATCHED'
                LEFT JOIN fin.expense_voucher v ON v.tenant_id = p_tenant AND v.occurrence_id = j.occurrence_id
               WHERE j.effect_slot <> 'pay.customer_advance'
    -- money a customer left (190): whose, where and when
    UNION ALL SELECT i.id, 'CUSTOMER_ADVANCE', y.name, jsonb_build_object('site_label', s.name, 'taken_at', n.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency, 'owes', trim_scale(api._customer_owes(p_tenant, l.site_id, t.party_id, t.currency))::text) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id AND j.effect_slot = 'pay.customer_advance'
                JOIN pay.tender n ON n.tenant_id = p_tenant AND n.occurrence_id = j.occurrence_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- the earlier payment whose rest is used, by the bank's reference; cash at a counter has none and is known by who gave it
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at) || CASE WHEN t.direction = 'INFLOW' THEN jsonb_build_object('customer_label', y.name) ELSE '{}'::jsonb END
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END FROM ids i JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = i.id
                LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at)
                -- the number on a customer's slip: who approves sets it beside the paper (193)
                || CASE WHEN t.kind = 'SALE_RETURN_SLIP' THEN jsonb_build_object('paper_no', api._return_slip_no(p_tenant, i.id)) ELSE '{}'::jsonb END
                || CASE WHEN t.kind = 'STOCK_SHEET' THEN jsonb_build_object('paper_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no') ELSE '{}'::jsonb END FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a running cost by its words: a request to take one back names nothing else
    UNION ALL SELECT i.id, 'EXPENSE', t.description, jsonb_build_object('site_label', s.name, 'account_code', a.account_code, 'paid_from', t.paid_from, 'actual_at', t.actual_at, 'party_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.expense_voucher t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN fin.account a ON a.tenant_id = p_tenant AND a.id = t.expense_account_id LEFT JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
    -- whose drawer pays: the keeper's newest one at the shop the same request names, by the shop and the time it was opened
    UNION ALL SELECT i.id, 'DRAWER', w.d->>'site_label', w.d-'site_label' FROM ids i JOIN iam.principal o ON o.id = i.id JOIN ids x ON true
                JOIN org.site t ON t.tenant_id = p_tenant AND t.id = coalesce((SELECT e.site_id FROM fin.expense_voucher e WHERE e.tenant_id = p_tenant AND e.id = x.id), x.id)
                CROSS JOIN LATERAL (SELECT api._ui_drawer(p_tenant, t.id, i.id) AS d) w WHERE w.d IS NOT NULL
    -- a line of a count that differs. Who may ask for its adjustment reads the books on the count page
    UNION ALL SELECT i.id, 'COUNT_DIFFERENCE', m.name, jsonb_build_object('difference', trim_scale(t.signed_base_delta)::text, 'unit', u.unit_code, 'counted', trim_scale(o.base_qty)::text)
                || coalesce((SELECT jsonb_build_object('lot_code', z.lot_code) FROM inv.stock_lot z WHERE z.tenant_id = p_tenant AND z.id = k.lot_id), '{}'::jsonb)
                FROM ids i JOIN inv.count_discrepancy t ON t.tenant_id = p_tenant AND t.id = i.id JOIN inv.count_observation o ON o.tenant_id = p_tenant AND o.id = t.observation_id
                JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = o.account_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'COUNT', s.name || ' / ' || l.location_code, jsonb_build_object('sheet_no', t.sheet_no, 'counted_at', t.snapshot_at) FROM ids i JOIN inv.count_session t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = t.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
    -- a sale: who asked for it to be taken back may see no other sale, but this one is open to that person
    UNION ALL SELECT i.id, 'SALE', t.order_code, jsonb_build_object('sold_at', t.sold_at, 'site_label', s.name, 'customer_label', y.name)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.net_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN com.customer_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.customer_id
    -- a line of a sale: what was sold, to set beside what comes back
    UNION ALL SELECT i.id, 'SALE_LINE', m.name, jsonb_build_object('line_no', t.line_no, 'sold', trim_scale(t.qty)::text, 'unit', u.unit_code)
                || CASE WHEN p_money THEN jsonb_build_object('unit_price', trim_scale(t.unit_price)::text) ELSE '{}'::jsonb END
                FROM ids i JOIN com.order_line t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = t.uom_id
    -- a shipment by the number on its paper, and a part of it: what was sent and what is still on the way
    UNION ALL SELECT i.id, 'TRANSFER', t.sheet_no, jsonb_build_object('from_label', f.name || ' / ' || a.location_code, 'to_label', g.name || ' / ' || b.location_code, 'sent_at', t.dispatched_at)
                FROM ids i JOIN inv.transfer t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site f ON f.tenant_id = p_tenant AND f.id = t.from_site_id JOIN org.site g ON g.tenant_id = p_tenant AND g.id = t.to_site_id
                JOIN org.location a ON a.tenant_id = p_tenant AND a.id = t.from_location_id JOIN org.location b ON b.tenant_id = p_tenant AND b.id = t.to_location_id
    UNION ALL SELECT i.id, 'TRANSFER_LINE', m.name, jsonb_build_object('sent', trim_scale(l.base_qty)::text, 'unit', u.unit_code, 'lot_code', z.lot_code,
                        'on_the_way', trim_scale(l.base_qty - coalesce((SELECT sum(x.base_qty) FROM inv.transfer_event_line x WHERE x.tenant_id = p_tenant AND x.transfer_line_id = l.id), 0))::text)
                FROM ids i JOIN inv.transfer_line l ON l.tenant_id = p_tenant AND l.id = i.id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = l.item_id
                JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = l.base_uom_id LEFT JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = l.lot_id
    -- one running of a drawer: the shop and when it was opened and closed
    UNION ALL SELECT i.id, 'CASH_SHIFT', s.name, jsonb_build_object('opened_at', t.opened_at, 'closed_at', (SELECT e.actual_at FROM pay.cash_shift_event e WHERE e.tenant_id = p_tenant AND e.shift_id = t.id AND e.kind = 'CLOSE'))
                FROM ids i JOIN pay.cash_shift t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    -- an order to make goods by its number: what was planned, and what of each material is in the pot beside what the recipe asks for that plan
    UNION ALL SELECT i.id, 'WORK_ORDER', t.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'planned', trim_scale(t.planned_qty)::text, 'unit', u.unit_code, 'state', t.state,
                        'materials', api._ui_order_materials(p_tenant, t.id))
                FROM ids i JOIN mfg.work_order t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = t.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'YIELD', o.work_order_no::text, jsonb_build_object('site_label', s.name, 'item_label', m.name, 'made', trim_scale(t.output_qty)::text, 'spoiled', trim_scale(t.waste_qty)::text, 'unit', u.unit_code,
                        'made_at', t.actual_at, 'sheet_no', t.sheet_no)
                FROM ids i JOIN mfg.yield t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = t.work_order_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = o.site_id
                JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = o.output_item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
$$;
