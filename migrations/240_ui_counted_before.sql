-- 240 (PROVISIONAL number; lane L4, C10-CONNECT). What was counted stays as counted, on the console: Center K-194 (5) and (6), K-204, on the engine of 231.
-- Read only: no table, grant, hold or registry row changes here, and no rule. 231 decides; this says it before anybody presses or votes.
--   * api.ui_stock_documents (161): a movement of before a settled count of the same goods at the same place carries counted_after, and can_reverse is false: 231 would refuse it.
--     A delivery that a count already saw comes in and goes out again (231); what goes out is shown as COUNT.
--   * api.ui_review_subject (203): counted_before, the lines of a delivery or of a purchase without an order whose goods a settled count already saw, with the moment of that count. An empty
--     list: none. NULL: another kind of request, or the engine would not take this paper any more.
--   * api._ui_counted_before (new, private): asks the engine's own plan of 231, so the reader sees what the command would find.
-- K-3: the two replaced bodies are checked by hash first. Renumbering: the file name, the '240' in the messages and 231 in the comments. Tests: tests/app-goods-receipt.test.mjs, tests/app-stock-sheet.test.mjs.
DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)')) IS DISTINCT FROM 'c3fb3cc685d5f49d5da6f2dc53c0f18b3f9dde533b6f76177f367b4c8bed9e16' THEN
        RAISE EXCEPTION '240 base differs from the reviewed body of api.ui_stock_documents (161)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.ui_review_subject(text,uuid,uuid,uuid)')) IS DISTINCT FROM 'ad60f6ddcdda99228f1b9505fd2ae814b0d22898b888340d21326651e40a5a79' THEN
        RAISE EXCEPTION '240 base differs from the reviewed body of api.ui_review_subject (203)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._lines_counted_before(uuid,uuid,jsonb,timestamptz)') IS NULL THEN RAISE EXCEPTION '240 requires 231' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api._ui_counted_before(p_tenant uuid, p_action text, p_document jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE plan jsonb;
BEGIN
    IF p_document IS NULL OR p_action NOT IN ('RecordReceiptEvidence','RecordDirectPurchase') THEN RETURN NULL; END IF;
    BEGIN
        plan := CASE p_action WHEN 'RecordReceiptEvidence' THEN api._goods_receipt_plan(p_tenant, api._goods_receipt_request(p_document), clock_timestamp())
                              ELSE api._direct_purchase_plan(p_tenant, api._direct_purchase_request(p_document), clock_timestamp()) END;
        PERFORM api._aud_context(p_tenant);
    EXCEPTION WHEN check_violation OR foreign_key_violation OR unique_violation OR object_not_in_prerequisite_state THEN
        PERFORM api._aud_context(p_tenant); RETURN NULL; END;
    RETURN (SELECT coalesce(jsonb_agg(l || jsonb_build_object('item_label', i.name, 'counted_at', to_timestamp((l->>'counted_at')::numeric / 1000000)) ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(coalesce(plan->'counted_before', '[]'::jsonb)) WITH ORDINALITY t(l, o)
              JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = (l->>'item_id')::uuid);
END $$;
ALTER FUNCTION api._ui_counted_before(uuid, text, jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_counted_before(uuid, text, jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION api.ui_stock_documents(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
    p_as_of timestamptz DEFAULT NULL, p_page integer DEFAULT 0, p_snapshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); as_of_time timestamptz := coalesce(p_as_of, statement_timestamp()); place iam.scope_registry;
        is_owner boolean; ok boolean; a text; me uuid; only_entity uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    is_owner := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); ok := is_owner;
    IF NOT ok THEN
        FOREACH a IN ARRAY CASE p_report WHEN 'receipts' THEN ARRAY['RecordReceiptEvidence'] ELSE ARRAY['ReverseStockMovement','ReviewAction'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE');
    IF NOT FOUND OR p_report IS NULL OR p_report NOT IN ('receipts','stock_movements') THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- A movement is reversed by authority at the tenant root (123), so only there does that authority read the list.
    IF NOT is_owner AND p_report='stock_movements' AND place.scope_kind<>'TENANT' THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: stock documents are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    IF p_page IS NULL OR p_page<0 OR (p_page>0 AND p_snapshot IS NULL) OR (p_snapshot IS NOT NULL AND p_as_of IS NULL)
       OR NOT isfinite(as_of_time) OR as_of_time>statement_timestamp() THEN
        RAISE EXCEPTION 'invalid stock document request' USING ERRCODE='22023'; END IF;
    -- A catalog probe names no business. It proves authority and reads nothing.
    IF p_business IS NULL AND p_site IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('as_of', as_of_time, 'complete', false, 'rows', '[]'::jsonb); END IF;
    -- R-08 grants do not inherit: who receives goods selects exactly the business or the site his grant names. The root reads any business.
    IF NOT is_owner AND place.scope_kind<>'TENANT' AND place.scope_kind<>(CASE WHEN p_site IS NULL THEN 'BUSINESS' ELSE 'SITE' END) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_business IS NULL OR (place.business_id IS NOT NULL AND place.business_id<>p_business) OR (place.site_id IS NOT NULL AND place.site_id IS DISTINCT FROM p_site)
       OR NOT EXISTS (SELECT FROM org.business b WHERE b.tenant_id=p_tenant AND b.id=p_business)
       OR (p_site IS NOT NULL AND NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.business_id=p_business AND s.id=p_site)) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    only_entity := place.entity_id;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;

    -- One statement, one snapshot; newest first, 500 rows a page.
    WITH places AS MATERIALIZED (
        SELECT l.id, l.location_code, s.id AS site_id, s.name AS site_name FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
         WHERE l.tenant_id=p_tenant AND s.business_id=p_business AND (p_site IS NULL OR s.id=p_site)
    ), moved AS MATERIALIZED (
        SELECT m.id, m.occurrence_id, m.movement_slot, m.qty, m.uom_id, m.original_movement_id, m.occurred_at, m.created_at, k.item_id, k.location_id, k.id AS account_id,
               k.title_entity_id AS entity_id, m.to_account_id IS NOT NULL AS goes_in, o.origin_namespace, o.origin_id
          -- every admitted movement has one place; one between two places would be a row at the place it goes to
          FROM inv.movement m JOIN inv.stock_account k ON k.tenant_id=p_tenant AND k.id=coalesce(m.to_account_id, m.from_account_id) JOIN places p ON p.id=k.location_id
          JOIN ops.occurrence o ON o.tenant_id=p_tenant AND o.id=m.occurrence_id
         WHERE m.tenant_id=p_tenant AND m.created_at<=as_of_time
    ), undone AS MATERIALIZED (SELECT v.original_movement_id AS id, v.created_at FROM moved v WHERE v.original_movement_id IS NOT NULL
    ), asked AS MATERIALIZED (
        SELECT DISTINCT ON (r.payload->'requested_payload'->>'movement_id') r.payload->'requested_payload'->>'movement_id' AS movement_id, r.id, r.state, r.requested_by, r.created_at,
               r.payload->'requested_payload'->>'reason' AS reason, r.payload->'requested_payload'->>'evidence_id' AS evidence_id,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r WHERE p_report='stock_movements' AND r.tenant_id=p_tenant AND r.action_key='ReverseStockMovement'
         ORDER BY r.payload->'requested_payload'->>'movement_id', r.created_at DESC, r.id
    ), receipts AS MATERIALIZED (
        SELECT h.*, row_number() OVER (PARTITION BY h.po_id ORDER BY h.created_at, h.id) AS nth FROM pur.receipt_evidence h
         WHERE p_report='receipts' AND h.tenant_id=p_tenant AND h.created_at<=as_of_time
    ), lines AS (
        SELECT h.id AS doc_id, g.id AS row_id, g.line_no, h.actual_at AS happened, h.created_at, p.site_id, p.site_name, w.entity_id, w.supplier_id, p.location_code, pl.item_id,
               g.uom_id, g.qty_received AS qty, g.condition, w.id AS po_id, w.order_code, h.nth, convert_from(f.object_bytes, 'UTF8')::jsonb->>'note_no' AS note_no,
               m.id AS movement_id, u.created_at AS undone_at, NULL::text AS source, NULL::boolean AS goes_in, NULL::uuid AS original_id, NULL::uuid AS evidence_id, NULL::text AS reason, NULL::uuid AS account_id
          FROM receipts h JOIN pur.receipt_line g ON g.tenant_id=p_tenant AND g.parent_id=h.id JOIN places p ON p.id=g.location_id
          JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=h.po_id JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id
          JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=h.evidence_ref
          LEFT JOIN moved m ON m.occurrence_id=h.occurrence_id AND m.movement_slot='pur.receipt_line:'||g.line_no
          LEFT JOIN undone u ON u.id=m.id
        UNION ALL
        SELECT m.id, m.id, 0, m.occurred_at, m.created_at, p.site_id, p.site_name, m.entity_id, NULL, p.location_code, m.item_id, m.uom_id, m.qty, t.disposition_kind, NULL, NULL, NULL,
               coalesce(z.sheet_no, t.sheet_no, cs.sheet_no), m.id, u.created_at, m.origin_namespace, m.goes_in, m.original_movement_id,
               coalesce(h.evidence_ref, b.artifact_id, z.evidence_id, t.evidence_id, cs.evidence_id), coalesce(t.reason, ca.reason), m.account_id
          FROM moved m JOIN places p ON p.id=m.location_id LEFT JOIN undone u ON u.id=m.id
          LEFT JOIN pur.receipt_evidence h ON h.tenant_id=p_tenant AND h.occurrence_id=m.occurrence_id
          LEFT JOIN mdm.opening_batch b ON b.tenant_id=p_tenant AND m.origin_namespace='mdm.opening_posting' AND b.id::text=m.origin_id
          LEFT JOIN inv.stock_issue z ON z.tenant_id=p_tenant AND z.occurrence_id=m.occurrence_id
          LEFT JOIN inv.disposition t ON t.tenant_id=p_tenant AND t.occurrence_id=m.occurrence_id
          LEFT JOIN inv.count_adjustment ca ON ca.tenant_id=p_tenant AND ca.occurrence_id=m.occurrence_id
          LEFT JOIN inv.count_session cs ON cs.tenant_id=p_tenant AND cs.id=ca.count_id
         WHERE p_report='stock_movements'
    ), numbered AS (
        SELECT l.*, row_number() OVER (ORDER BY l.created_at DESC, l.doc_id, l.line_no) AS n FROM lines l WHERE only_entity IS NULL OR l.entity_id=only_entity
    ), basis AS (
        SELECT count(*) AS total, encode(sha256(convert_to(jsonb_build_array(p_tenant, p_scope, p_business, p_site, p_report, extract(epoch FROM as_of_time),
                 string_agg(row_id::text||':'||(undone_at IS NOT NULL)::text, ',' ORDER BY n))::text, 'UTF8')), 'hex') AS fingerprint FROM numbered
    )
    SELECT jsonb_build_object('as_of', as_of_time, 'page', p_page, 'snapshot', (SELECT fingerprint FROM basis),
        'next_page', CASE WHEN (SELECT total FROM basis)>(p_page::bigint+1)*500 THEN p_page::bigint+1 END, 'complete', p_page=0 AND (SELECT total FROM basis)<=500,
        'business_id', p_business, 'site_id', p_site, 'rows', coalesce(jsonb_agg(jsonb_build_object('business_id', p_business, 'site_id', x.site_id, 'site_label', x.site_name,
            'location_code', x.location_code, 'item_id', x.item_id, 'item_label', i.name, 'unit', u.unit_code, 'quantity', trim_scale(x.qty)::text, 'entity_label', e.legal_name,
            'movement_id', x.movement_id, 'reversed_at', x.undone_at)
          || CASE WHEN p_report='receipts' THEN jsonb_build_object('receipt_id', x.doc_id, 'line_no', x.line_no, 'document_label', x.order_code||' / '||x.nth, 'note_no', x.note_no,
               'received_on', to_char(x.happened AT TIME ZONE api._ui_time_zone(p_tenant, p_business, x.happened),'YYYY-MM-DD'), 'received_at', x.happened,
               'recorded_at', x.created_at, 'po_id', x.po_id, 'order_code', x.order_code, 'supplier_label', y.name, 'condition', x.condition)
             ELSE jsonb_build_object('occurred_at', x.happened, 'recorded_at', x.created_at, 'direction', CASE WHEN x.goes_in THEN 'IN' ELSE 'OUT' END,
               'source', CASE WHEN x.source='pur.receipt_evidence' AND NOT x.goes_in THEN 'COUNT' ELSE CASE x.source WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIPT' WHEN 'inv.movement_reversal' THEN 'REVERSAL'
                  WHEN 'inv.stock_issue' THEN 'ISSUE' WHEN 'inv.disposition' THEN 'WASTE' WHEN 'inv.count_adjustment' THEN 'COUNT' ELSE 'OTHER' END END,
               'sheet_no', x.note_no, 'waste_kind', x.condition, 'reason', x.reason,
               'reverses_id', x.original_id, 'evidence_id', x.evidence_id,
               -- counted since: the books stand on the count, so the engine takes nothing older back (231)
               'counted_after', c.after, 'can_reverse', x.undone_at IS NULL AND NOT c.after AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text
      LEFT JOIN LATERAL (SELECT api._stock_counted_after(p_tenant, x.account_id, x.happened) AS after WHERE p_report='stock_movements') c ON true
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION api.ui_review_subject(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); reads boolean; me uuid; r record; doc jsonb; ids uuid[]; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id = p_tenant AND s.id = p_scope AND s.scope_kind = 'TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF me IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- a catalog probe names no request; it proves membership and reads nothing
    IF p_request IS NULL THEN PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN jsonb_build_object('request_id', NULL); END IF;
    -- who may vote, and the Owner (K-169): reading gives no vote, that still needs ReviewAction
    reads := api._ui_may_vote(p_subject, p_tenant) OR coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    PERFORM api._aud_context(p_tenant);
    SELECT q.*, b.valid_until, x.document AS kept INTO r FROM pol.action_request q
      LEFT JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = q.id
      LEFT JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = q.id
     WHERE q.tenant_id = p_tenant AND q.id = p_request AND q.scope_id = p_scope;
    -- the same answer for no such request and for somebody else's
    IF NOT FOUND OR NOT (r.requested_by = me OR reads) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    doc := coalesce(r.kept, CASE WHEN jsonb_typeof(r.payload->'requested_payload') = 'object' THEN r.payload->'requested_payload' END);
    SELECT coalesce(array_agg((v #>> '{}')::uuid), '{}') INTO ids FROM jsonb_path_query(coalesce(doc, '{}'::jsonb), 'strict $.**') v
     WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    SELECT jsonb_build_object('request_id', r.id, 'action_key', r.action_key, 'state', r.state, 'mine', r.requested_by = me, 'asked_at', r.created_at, 'valid_until', r.valid_until,
        -- the reader took part in this, so the command will not count their vote. Said before they vote: afterwards only a new request helps
        'involved', me = ANY (api._ui_involved(p_tenant, r.action_key, r.kept)),
        -- a change of an option (165): what the option is and what counts now where it is to change. NULL when the request names none, or without the live marker
        'option', (SELECT jsonb_build_object('option_key', o.option_key, 'purpose', o.purpose, 'value_kind', o.value_kind, 'default_value', o.default_value, 'loosens', o.loosens,
                          'currency', e.base_currency, 'value', f.value, 'source', f.source, 'as_of', statement_timestamp())
                     FROM pol.option_definition o
                     JOIN org.legal_entity e ON e.tenant_id = p_tenant AND e.id::text = lower(doc->>'entity_id')
                     LEFT JOIN org.business b ON b.tenant_id = p_tenant AND b.id::text = lower(doc->>'business_id')
                    CROSS JOIN LATERAL pol.option_in_force(p_tenant, e.id, b.id, o.option_key, statement_timestamp()) f
                    WHERE r.action_key = 'SetBusinessOption' AND o.option_key = doc->>'option_key' AND (b.id IS NOT NULL OR doc->>'business_id' IS NULL)
                      AND sas.live_synthetic_marker() IS NOT NULL),
        'amount', r.payload->'amount', 'currency', r.payload->'currency',
        -- null: the request was made without one (K-156 (4)), and the page says so
        'document', doc,
        -- which goods of a delivery a settled count already saw: the reader agrees to the paper and the price, the quantity stays as counted
        'counted_before', api._ui_counted_before(p_tenant, r.action_key, r.kept),
        'names', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'label', n.label) || coalesce(n.facts, '{}'::jsonb) ORDER BY n.kind, n.label, n.id), '[]'::jsonb) FROM api._ui_names(p_tenant, ids, reads) n)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
