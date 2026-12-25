-- 154 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). The reads behind the four commands of C10-ENGINE's E5 and E6 (151 to 153): IssueStock,
-- RecordDisposition, RecordCount, ApproveCountAdjustment (Center K-152, ruled 2026-12-25). Read only: no table, grant, hold or registry row changes here.
--   * api.ui_stock_places: the sheets no command has used, the places, and at one place the stock accounts with their item and the units a quantity
--     may be given in. Who reads: at a site IssueStock, RecordCount or RegisterStockSheetEvidence of exactly that site; at the workspace root
--     RecordDisposition; the Owner (114). A count is blind (K-152 (6)): at a site this read never says how much the books hold, to nobody. At the
--     root, where waste is asked for, each account carries its quantity and the average cost, so that a ceiling can be named, and the waste asked
--     for and not recorded yet is listed (K-156 (5), by api._ui_open_requests of 137).
--   * api.ui_stock_counts: the counts, and one count line by line. A site's RecordCount sees what was counted at that site and which lines differ,
--     never by how much; the root (ApproveCountAdjustment, ReviewAction) and the Owner see the books, the difference, what it is worth now and the
--     adjustments asked for and not posted yet.
--   * api.ui_stock_documents (138): 'stock_movements' names an issue, a waste and a count difference, with the sheet, the kind and the reason.
--   * api._ui_names (148): plus a count and a line of it that differs, so that a reviewer reads what is adjusted. A waste needs nothing new.
--   * api.ui_b04_effect_basis (150): plus RecordDisposition and ApproveCountAdjustment. Every other branch is the 150 text.
-- Without the live synthetic marker every read answers HELD, never an empty list. K-3: the three replaced bodies are checked by hash first.
-- Renumbering: the file name and the '154' in the messages. Tests: tests/app-stock-sheet.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._disposition_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._count_adjustment_plan(uuid,jsonb)') IS NULL
       OR to_regprocedure('api._stock_pool_totals(uuid,uuid,uuid,uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION '154 requires the stock sheet, issue and count engines (151 to 153)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)'::regprocedure)
        IS DISTINCT FROM '9a85fb6793101b82ea479163442b73c38de7e97a1b6673aced25787265618874'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._ui_names(uuid,uuid[],boolean)'::regprocedure)
        IS DISTINCT FROM '876e01e713730a15994fe4e32215bed47c21582dca16cfde0dca0ad30391f13f'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)'::regprocedure)
        IS DISTINCT FROM '1e6352631ab6347ed2b146e32c532de9e510d741a4ecdd9efcd1365026dbd4ed' THEN
        RAISE EXCEPTION '154 base differs from the reviewed body of api.ui_b04_effect_basis (150), api.ui_stock_documents (138) or api._ui_names (148)' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb; asked boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase','RecordDisposition','ApproveCountAdjustment') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, p_action);
    PERFORM api._aud_context(p_tenant);
    IF p_action = 'PublishBudget' THEN
        IF (q->>'entity_id') COLLATE "C" !~ uu OR (q->>'period_id') COLLATE "C" !~ uu OR q->>'purpose_key' IS NULL OR q->>'approved_amount' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT l.base_currency INTO cur FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
        SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
         WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
        q := jsonb_build_object('entity_id',q->'entity_id','period_id',q->'period_id','purpose_key',q->'purpose_key','approved_amount',q->'approved_amount','currency',cur);
        d := tre.publish_budget_digest(p_tenant, q, ver); amt := q->>'approved_amount';
    ELSIF p_action = 'ReserveHeadroom' THEN
        IF (q->>'budget_envelope_id') COLLATE "C" !~ uu OR q->>'amount' IS NULL OR q->>'purpose_ref' IS NULL OR q->>'expires_at' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
        BEGIN PERFORM (q->>'expires_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_build_object('entity_id',env.entity_id::text,'budget_envelope_id',env.id::text,'amount',q->'amount','currency',env.currency::text,
                                'purpose_ref',q->'purpose_ref','expires_at',q->'expires_at');
        d := tre.reserve_headroom_digest(p_tenant, q); amt := q->>'amount'; cur := env.currency;
    ELSIF p_action = 'ApproveOpening' THEN
        IF (q->>'batch_id') COLLATE "C" !~ uu OR q->>'batch_id' IS NULL THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: OPENING_POSTING_HELD: an opening is approved and posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        IF EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id, o.origin_namespace, o.origin_id) = (p_tenant, 'mdm.opening_posting', q->>'batch_id')) THEN
            RAISE EXCEPTION 'opening_batch_already_posted' USING ERRCODE='23505'; END IF;
        plan := api._opening_posting_plan(p_tenant, (q->>'batch_id')::uuid);
        q := jsonb_build_object('batch_id', q->'batch_id'); d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'AuthorizePurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: an order is authorized only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._purchase_order_plan(p_tenant, api._purchase_order_request(q));
        d := plan->>'effect_digest'; amt := plan->>'approved_limit'; cur := plan->>'currency';
    ELSIF p_action = 'RecordReceiptEvidence' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are received only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._goods_receipt_plan(p_tenant, api._goods_receipt_request(q), clock_timestamp());
        -- within the order the command asks for no approval, so none is opened
        IF jsonb_array_length(plan->'above_order') = 0 THEN RAISE EXCEPTION 'receipt_needs_no_approval' USING ERRCODE='23514'; END IF;
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action = 'RecordDirectPurchase' THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: goods are bought without an order only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := api._direct_purchase_plan(p_tenant, api._direct_purchase_request(q), clock_timestamp());
        d := plan->>'effect_digest'; amt := plan->>'total'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordManualBankTender','AllocateOpenItem') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: a supplier is paid only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        plan := CASE p_action WHEN 'RecordManualBankTender' THEN api._manual_bank_tender_plan(p_tenant, api._manual_bank_tender_request(q))
                              ELSE api._advance_use_plan(p_tenant, api._open_item_allocation_request(q)) END;
        d := plan->>'effect_digest'; amt := plan->>'amount'; cur := plan->>'currency';
    ELSIF p_action IN ('RecordDisposition','ApproveCountAdjustment') THEN
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: waste and count differences are posted only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
        -- the approval's amount is a ceiling a person names (K-152 (5)): it is part of the approval, not of the request the writer reads.
        -- Without it the writer's own request is prepared, so a command sent again finds the same approval after it was used.
        asked := q ? 'approved_limit'; amt := q->>'approved_limit'; q := q - 'approved_limit';
        IF asked AND (amt IS NULL OR amt COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,6})?$' OR amt::numeric = 0) THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        IF p_action = 'RecordDisposition' THEN
            plan := api._disposition_plan(p_tenant, api._disposition_request(q), clock_timestamp());
            IF asked AND EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=(plan->>'evidence_id')::uuid) THEN
                RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        ELSE
            plan := api._count_adjustment_plan(p_tenant, api._count_adjustment_request(q));
            IF asked AND EXISTS (SELECT FROM inv.count_adjustment_line x WHERE x.tenant_id=p_tenant AND x.discrepancy_id IN (SELECT (z->>'discrepancy_id')::uuid FROM jsonb_array_elements(plan->'lines') z)) THEN
                RAISE EXCEPTION 'count_discrepancy_already_adjusted' USING ERRCODE='23505'; END IF;
            -- C-209 names the review itself: the newest approval of exactly this document that the caller did not give. Whether it still holds is the
            -- writer's question. No approval: the nil id, and the writer answers with its own hold.
            IF NOT asked THEN
                q := q || jsonb_build_object('review_id', coalesce((SELECT v.id FROM pol.review_decision v JOIN pol.action_request r ON r.tenant_id=p_tenant AND r.id=v.request_id
                       WHERE v.tenant_id=p_tenant AND v.decision='APPROVE' AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED' AND r.payload->>'effect_digest'=plan->>'effect_digest'
                         AND NOT EXISTS (SELECT FROM pol.review_decision o JOIN iam._tenant_actor(p_subject, p_tenant) x ON x.principal_id=o.reviewer_id
                                          WHERE o.tenant_id=p_tenant AND o.request_id=r.id AND o.decision='APPROVE')
                       ORDER BY v.reviewed_at DESC, v.id LIMIT 1), '00000000-0000-0000-0000-000000000000')); END IF;
        END IF;
        d := plan->>'effect_digest'; cur := plan->>'currency';
    ELSE
        IF (q->>'party_id') COLLATE "C" !~ uu OR q->>'credit_limit' IS NULL OR q->>'currency' IS NULL OR q->>'valid_from' IS NULL THEN
            RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
        BEGIN PERFORM (q->>'valid_from')::timestamptz, (q->>'valid_to')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END;
        q := jsonb_strip_nulls(jsonb_build_object('party_id',q->'party_id','scope_id',p_scope::text,'credit_limit',q->'credit_limit','currency',q->'currency',
                                'valid_from',q->'valid_from','valid_to',q->'valid_to'));
        SELECT coalesce(max(c.version),0)+1 INTO ver FROM tre.credit_policy c WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,p_scope);
        d := tre.credit_policy_digest(p_tenant, q, ver); amt := q->>'credit_limit'; cur := q->>'currency';
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT amt, cur, d, q;
END $$;

-- ---------------------------------------------------------------- what the ids of a document are called: the 148 body, and a count
CREATE OR REPLACE FUNCTION api._ui_names(p_tenant uuid, p_ids uuid[], p_money boolean) RETURNS TABLE (id uuid, kind text, label text, facts jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH ids AS MATERIALIZED (SELECT DISTINCT u AS id FROM unnest(p_ids) u)
    SELECT i.id, 'ENTITY' AS kind, t.legal_name AS label, NULL::jsonb AS facts FROM ids i JOIN org.legal_entity t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'BUSINESS', t.name, NULL FROM ids i JOIN org.business t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'SITE', t.name, NULL FROM ids i JOIN org.site t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'LOCATION', s.name || ' / ' || t.location_code, NULL FROM ids i JOIN org.location t ON t.tenant_id = p_tenant AND t.id = i.id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = t.site_id
    UNION ALL SELECT i.id, 'PARTY', t.name, NULL FROM ids i JOIN mdm.party t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'ITEM', t.name, NULL FROM ids i JOIN mdm.item t ON t.tenant_id = p_tenant AND t.id = i.id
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
    -- a bill by the number the supplier gave it; an opening balance has none
    UNION ALL SELECT i.id, 'BILL', m.invoice_number, jsonb_build_object('supplier_label', y.name, 'due_date', t.due_date)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.original_amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END
                FROM ids i JOIN fin.open_item t ON t.tenant_id = p_tenant AND t.id = i.id JOIN mdm.party y ON y.tenant_id = p_tenant AND y.id = t.party_id
                JOIN fin.journal_line l ON l.tenant_id = p_tenant AND l.id = t.journal_line_id JOIN fin.journal j ON j.tenant_id = p_tenant AND j.id = l.journal_id
                LEFT JOIN pur.invoice_match m ON m.tenant_id = p_tenant AND m.occurrence_id = j.occurrence_id AND m.state = 'MATCHED'
    -- the earlier payment whose rest is used, by the bank's reference
    UNION ALL SELECT i.id, 'PAYMENT', t.external_ref, jsonb_build_object('paid_at', t.actual_at)
                || CASE WHEN p_money THEN jsonb_build_object('amount', trim_scale(t.amount)::text, 'currency', t.currency) ELSE '{}'::jsonb END FROM ids i JOIN pay.tender t ON t.tenant_id = p_tenant AND t.id = i.id
    UNION ALL SELECT i.id, 'DOCUMENT', NULL, jsonb_build_object('document_kind', t.kind, 'registered_at', f.created_at) FROM ids i JOIN ops.artifact_provenance t ON t.tenant_id = p_tenant AND t.artifact_id = i.id
                JOIN ops.evidence_artifact f ON f.tenant_id = p_tenant AND f.id = i.id
    -- a line of a count that differs. Who may ask for its adjustment reads the books on the count page
    UNION ALL SELECT i.id, 'COUNT_DIFFERENCE', m.name, jsonb_build_object('difference', trim_scale(t.signed_base_delta)::text, 'unit', u.unit_code, 'counted', trim_scale(o.base_qty)::text)
                FROM ids i JOIN inv.count_discrepancy t ON t.tenant_id = p_tenant AND t.id = i.id JOIN inv.count_observation o ON o.tenant_id = p_tenant AND o.id = t.observation_id
                JOIN inv.stock_account k ON k.tenant_id = p_tenant AND k.id = o.account_id JOIN mdm.item m ON m.tenant_id = p_tenant AND m.id = k.item_id JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = m.base_uom_id
    UNION ALL SELECT i.id, 'COUNT', s.name || ' / ' || l.location_code, jsonb_build_object('sheet_no', t.sheet_no, 'counted_at', t.snapshot_at) FROM ids i JOIN inv.count_session t ON t.tenant_id = p_tenant AND t.id = i.id
                JOIN org.location l ON l.tenant_id = p_tenant AND l.id = t.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
$$;

-- ---------------------------------------------------------------- stock movements: the 138 body, and what an issue, a waste and a count left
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
        SELECT m.id, m.occurrence_id, m.movement_slot, m.qty, m.uom_id, m.original_movement_id, m.occurred_at, m.created_at, k.item_id, k.location_id,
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
               m.id AS movement_id, u.created_at AS undone_at, NULL::text AS source, NULL::boolean AS goes_in, NULL::uuid AS original_id, NULL::uuid AS evidence_id, NULL::text AS reason
          FROM receipts h JOIN pur.receipt_line g ON g.tenant_id=p_tenant AND g.parent_id=h.id JOIN places p ON p.id=g.location_id
          JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=h.po_id JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id
          JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=h.evidence_ref
          LEFT JOIN moved m ON m.occurrence_id=h.occurrence_id AND m.movement_slot='pur.receipt_line:'||g.line_no
          LEFT JOIN undone u ON u.id=m.id
        UNION ALL
        SELECT m.id, m.id, 0, m.occurred_at, m.created_at, p.site_id, p.site_name, m.entity_id, NULL, p.location_code, m.item_id, m.uom_id, m.qty, t.disposition_kind, NULL, NULL, NULL,
               coalesce(z.sheet_no, t.sheet_no, cs.sheet_no), m.id, u.created_at, m.origin_namespace, m.goes_in, m.original_movement_id,
               coalesce(h.evidence_ref, b.artifact_id, z.evidence_id, t.evidence_id, cs.evidence_id), coalesce(t.reason, ca.reason)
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
               'source', CASE x.source WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIPT' WHEN 'inv.movement_reversal' THEN 'REVERSAL'
                  WHEN 'inv.stock_issue' THEN 'ISSUE' WHEN 'inv.disposition' THEN 'WASTE' WHEN 'inv.count_adjustment' THEN 'COUNT' ELSE 'OTHER' END,
               'sheet_no', x.note_no, 'waste_kind', x.condition, 'reason', x.reason,
               'reverses_id', x.original_id, 'evidence_id', x.evidence_id,
               'can_reverse', x.undone_at IS NULL AND x.source = ANY (api._reversible_stock_sources()),
               'request', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('request_id', q.id, 'state', q.state, 'mine', q.requested_by=me, 'asked_at', q.created_at, 'valid_until', q.valid_until,
                  'reason', q.reason, 'evidence_id', q.evidence_id, 'review_id', q.review_id) END) END ORDER BY x.n), '[]'::jsonb)) INTO result
      FROM numbered x JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=x.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=x.uom_id
      JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=x.entity_id LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=x.supplier_id
      LEFT JOIN asked q ON q.movement_id=x.movement_id::text
     WHERE x.n>p_page::bigint*500 AND x.n<=(p_page::bigint+1)*500;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    IF p_snapshot IS NOT NULL AND p_snapshot IS DISTINCT FROM result->>'snapshot' THEN RAISE EXCEPTION 'HELD: REPORT_CHANGED: restart the report' USING ERRCODE='55000'; END IF;
    RETURN result;
END $$;

-- ---------------------------------------------------------------- what the pools of many items hold, in one pass (private; it writes nothing)
-- The same sums as the engine's api._stock_pool_totals (153), which asks for one item at a time: a page of 200 or a count of 1,000 lines needs one pass.
CREATE FUNCTION api._ui_pool_totals(p_tenant uuid, p_entity uuid, p_business uuid, p_site uuid, p_items uuid[]) RETURNS TABLE (item_id uuid, qty numeric, value numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
    WITH want AS MATERIALIZED (SELECT i AS item_id, api._stock_pool_site(p_tenant, p_business, i, p_site) AS site_id FROM (SELECT DISTINCT x AS i FROM unnest(p_items) x) d),
    accounts AS MATERIALIZED (
        SELECT a.id, a.item_id FROM want w JOIN inv.stock_account a ON a.item_id=w.item_id JOIN org.location l ON l.id=a.location_id JOIN org.site s ON s.id=l.site_id
         WHERE a.tenant_id=p_tenant AND l.tenant_id=p_tenant AND s.tenant_id=p_tenant AND a.title_entity_id=p_entity AND s.business_id=p_business AND (w.site_id IS NULL OR s.id=w.site_id)),
    moved AS (
        SELECT a.item_id, m.id, m.qty, 1 AS sgn FROM inv.movement m JOIN accounts a ON a.id=m.to_account_id WHERE m.tenant_id=p_tenant
        UNION ALL SELECT a.item_id, m.id, m.qty, -1 FROM inv.movement m JOIN accounts a ON a.id=m.from_account_id WHERE m.tenant_id=p_tenant)
    SELECT v.item_id, sum(v.sgn*v.qty), sum(v.sgn*c.base_value) FROM moved v JOIN fin.cost_layer c ON c.movement_id=v.id WHERE c.tenant_id=p_tenant GROUP BY v.item_id
$$;
REVOKE ALL ON FUNCTION api._ui_pool_totals(uuid,uuid,uuid,uuid,uuid[]) FROM PUBLIC;
ALTER FUNCTION api._ui_pool_totals(uuid,uuid,uuid,uuid,uuid[]) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._ui_pool_totals(uuid,uuid,uuid,uuid,uuid[]) TO c10_definer;

-- ---------------------------------------------------------------- sheets, places and stock accounts
CREATE FUNCTION api.ui_stock_places(p_subject text, p_tenant uuid, p_scope uuid, p_location uuid, p_after uuid) RETURNS jsonb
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
        FOREACH a IN ARRAY CASE WHEN root THEN ARRAY['RecordDisposition'] ELSE ARRAY['IssueStock','RecordCount','RegisterStockSheetEvidence'] END LOOP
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
              AND NOT EXISTS (SELECT FROM inv.stock_issue x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.disposition x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              AND NOT EXISTS (SELECT FROM inv.count_session x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)
              ORDER BY f.created_at DESC, v.artifact_id LIMIT 201)
        SELECT jsonb_build_object(
            -- a sheet serves one command; the newest 200 that none has used
            'sheets', (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_id', n.artifact_id, 'sheet_no', n.doc->>'sheet_no', 'sheet_kind', n.doc->>'sheet_kind',
                          'site_id', n.site_id, 'site_label', n.name, 'registered_at', n.created_at) ORDER BY n.created_at DESC, n.artifact_id), '[]'::jsonb)
                         FROM (SELECT * FROM waiting ORDER BY created_at DESC, artifact_id LIMIT 200) n),
            'more_sheets', (SELECT count(*)>200 FROM waiting),
            'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'location_kind', l.kind, 'site_id', s.id, 'site_label', s.name)
                          ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                         FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                        WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
                          AND (place.business_id IS NULL OR s.business_id=place.business_id)),
            -- waste asked for and not recorded yet, while its sheet is still unused. Each carries a ceiling, so only who sees worth sees one
            'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                          'can_finish', k.can_finish, 'approved_limit', z.payload->>'amount', 'currency', z.payload->>'currency', 'sheet_no', convert_from(f.object_bytes, 'UTF8')::jsonb->>'sheet_no',
                          'site_id', s.id, 'site_label', s.name, 'location_code', l.location_code, 'item_label', i.name, 'unit', u.unit_code,
                          'waste', (k.document-'evidence_ids') || jsonb_build_object('sheet_id', k.document->'evidence_ids'->0)) ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                         FROM api._ui_open_requests(p_subject, p_tenant, 'RecordDisposition') k JOIN pol.action_request z ON z.tenant_id=p_tenant AND z.id=k.request_id
                         JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=(k.document->'evidence_ids'->>0)::uuid
                         JOIN org.location l ON l.tenant_id=p_tenant AND l.id=(k.document->>'location_id')::uuid JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                         JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=(k.document->>'item_id')::uuid JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=(k.document->>'uom_id')::uuid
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
            SELECT k.id, k.item_id, i.name, i.base_uom_id FROM inv.stock_account k JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=k.item_id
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
                    'base_uom_id', x.base_uom_id, 'base_unit', b.unit_code,
                    'units', y.list) || CASE WHEN root THEN jsonb_build_object('quantity', trim_scale(coalesce(q.qty, 0))::text,
                        'average_cost', CASE WHEN t.qty>0 THEN trim_scale(round(t.value/t.qty, 8))::text END) ELSE '{}'::jsonb END ORDER BY x.n) FILTER (WHERE x.n<=200), '[]'::jsonb),
                 'next_after', CASE WHEN count(*)>200 THEN (array_agg(x.id) FILTER (WHERE x.n=200))[1] END) INTO result
          FROM shown x JOIN mdm.unit b ON b.tenant_id=p_tenant AND b.id=x.base_uom_id JOIN units y ON y.item_id=x.item_id
          LEFT JOIN held q ON q.account_id=x.id LEFT JOIN worth t ON t.item_id=x.item_id;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- counts
CREATE FUNCTION api.ui_stock_counts(p_subject text, p_tenant uuid, p_scope uuid, p_count uuid, p_after uuid) RETURNS jsonb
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
            SELECT o.id, o.line_no, o.account_id, o.observed_qty, o.uom_id, o.base_qty, k.item_id, k.title_entity_id, n.expected_base_qty, n.base_uom_id, n.movement_watermark,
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
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('line_no', o.line_no, 'account_id', o.account_id, 'item_id', o.item_id, 'item_label', i.name,
                        'counted', trim_scale(o.observed_qty)::text, 'uom_id', o.uom_id, 'unit', u.unit_code, 'counted_base', trim_scale(o.base_qty)::text, 'base_unit', b.unit_code,
                        'differs', o.discrepancy_id IS NOT NULL)
                    || CASE WHEN books THEN jsonb_build_object('books', trim_scale(o.expected_base_qty)::text, 'discrepancy_id', o.discrepancy_id, 'difference', trim_scale(o.signed_base_delta)::text,
                         'adjusted_at', o.adjusted_at, 'movement_id', o.movement_id,
                         -- while a difference is open: whether goods moved since (then the count has to be made again), and what it is worth at today's average
                         'moved_since', CASE WHEN o.waits THEN (SELECT q.watermark<>o.movement_watermark FROM api._stock_account_state(p_tenant, o.account_id) q) END,
                         'value_now', CASE WHEN o.waits AND t.qty>0 THEN trim_scale(round(abs(o.signed_base_delta)*t.value/t.qty, 8))::text END) ELSE '{}'::jsonb END ORDER BY o.line_no), '[]'::jsonb)
                  FROM seen o JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=o.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=o.uom_id
                  JOIN mdm.unit b ON b.tenant_id=p_tenant AND b.id=o.base_uom_id LEFT JOIN worth t ON t.item_id=o.item_id)) INTO result;
    END IF;
    -- adjustments asked for and not posted yet, of the counts of this place: all of them beside the list, one count's own beside its lines
    IF books THEN
        result := result || jsonb_build_object('requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at,
                      -- who counted never books the difference (153)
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

DO $$ DECLARE f regprocedure; BEGIN
    FOREACH f IN ARRAY ARRAY['api.ui_stock_places(text,uuid,uuid,uuid,uuid)','api.ui_stock_counts(text,uuid,uuid,uuid,uuid)']::regprocedure[] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', f);
    END LOOP;
END $$;
