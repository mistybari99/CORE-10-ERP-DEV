-- 138 (PROVISIONAL number, set on #113; lane L4). The reads behind the four commands of C10-ENGINE's E4 (123, 124, 134 to 136): SetAccountRole,
-- AuthorizePurchase, RecordReceiptEvidence, ReverseStockMovement. Read only: no table, grant, hold or registry row changes here.
--   * api.ui_account_roles: which account a legal entity, or one business of it, uses for each role, now and next; its revision; the accounts
--     to choose from. Who reads: the Owner (114, H-21.12), else SetAccountRole at the entity's own scope, where the command asks for it.
--   * api.ui_purchase_orders: the orders, and one order with what was ordered, received and is left. Prices and amounts go to the Owner and to
--     AuthorizePurchase at the tenant root only. Who receives goods sees at his site the orders of its legal entity without any amount, with
--     the receipts, notes and places of that site.
--   * api.ui_stock_documents: 'receipts' (B18, S07: one row per received line) and 'stock_movements' (B30: every movement, whether it can be
--     reversed, and the newest request to reverse it). Same request, paging and snapshot rule as the stock report (121). No amount in either.
--   * api.ui_b04_effect_basis (126): its body unchanged, plus AuthorizePurchase and RecordReceiptEvidence (only for goods above the order).
-- An order or a receipt that waits for its approval, or has it and was not carried out yet, is in 'requests' with exactly the document that was
-- asked (133, 137), so it can be finished after the page was opened again. The rule of K-156 (3): for the person who asked and for who may vote.
-- Without the live synthetic marker every read answers HELD, never an empty list. K-3: replaces api.ui_b04_effect_basis (126), checked by hash.
DO $check$ BEGIN
    IF to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._purchase_order_plan(uuid,jsonb)') IS NULL
       OR to_regprocedure('api._reversible_stock_sources()') IS NULL OR to_regclass('fin.account_role_assignment') IS NULL
       OR to_regprocedure('api._ui_open_requests(text,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '138 requires the stock reversal, account roles, purchase order, goods receipt and kept documents (123, 124, 134 to 137)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)'::regprocedure)
       <> '12d6b95816fea0fa75eb8871a05bf99d59dd8508030346601dc16e181198a0fe' THEN
        RAISE EXCEPTION '138 base differs from the reviewed 126 body of api.ui_b04_effect_basis' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.ui_b04_effect_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb)
RETURNS TABLE (amount text, currency text, effect_digest text, request jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        ver bigint; cur text; env tre.budget_envelope; d text; amt text; plan jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR jsonb_typeof(q) IS DISTINCT FROM 'object'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- account roles
CREATE FUNCTION api.ui_account_roles(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); place iam.scope_registry; at timestamptz := statement_timestamp(); me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false) THEN
        PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'SetAccountRole'); END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: account roles are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    WITH all_rows AS (
        SELECT x.*, a.account_code, row_number() OVER (PARTITION BY x.business_id, x.role_key ORDER BY x.revision DESC) AS newest,
               row_number() OVER (PARTITION BY x.business_id, x.role_key, x.effective_from<=at ORDER BY x.revision DESC) AS newest_of_side
          FROM fin.account_role_assignment x LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id
         WHERE x.tenant_id=p_tenant AND x.entity_id=p_entity
    ), asked AS (
        -- a change of what is already there needs another person (124): the newest request of each place and role, with the text that was approved
        SELECT DISTINCT ON (q->>'business_id', q->>'role_key') q, r.id, r.state, r.requested_by, r.created_at,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id,
               (SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id) AS valid_until
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
         WHERE r.tenant_id=p_tenant AND r.action_key='SetAccountRole' AND lower(q->>'entity_id')=p_entity::text
         ORDER BY q->>'business_id', q->>'role_key', r.created_at DESC, r.id)
    SELECT jsonb_build_object('entity_id', p_entity, 'as_of', at,
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                        'business_id', k.q->'business_id', 'role_key', k.q->'role_key', 'account_id', k.q->'account_id', 'account_code', a.account_code,
                        'expected_revision', k.q->'expected_revision', 'effective_from', k.q->'effective_from') ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
                       FROM asked k LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id::text=lower(k.q->>'account_id') WHERE k.state<>'ADOPTED'),
        -- one row for each role somebody has set: the entity's default (no business), then each business. `next` is a change that waits for its day
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', l.business_id, 'business_label', b.name, 'role_key', l.role_key, 'revision', l.revision,
                    'account_id', c.account_id, 'account_code', c.account_code, 'effective_from', c.effective_from,
                    'next', CASE WHEN l.effective_from>at THEN jsonb_build_object('account_id', l.account_id, 'account_code', l.account_code, 'effective_from', l.effective_from) END)
                    ORDER BY l.business_id IS NOT NULL, b.name, l.business_id, l.role_key), '[]'::jsonb)
                  FROM all_rows l LEFT JOIN all_rows c ON c.business_id IS NOT DISTINCT FROM l.business_id AND c.role_key=l.role_key AND c.effective_from<=at AND c.newest_of_side=1
                  LEFT JOIN org.business b ON b.tenant_id=p_tenant AND b.id=l.business_id WHERE l.newest=1),
        'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'account_code', a.account_code, 'account_kind', a.account_kind) ORDER BY a.account_code), '[]'::jsonb)
                       FROM fin.account a WHERE a.tenant_id=p_tenant AND a.entity_id=p_entity AND a.state='ACTIVE'),
        'businesses', (SELECT coalesce(jsonb_agg(jsonb_build_object('business_id', b.id, 'business_label', b.name) ORDER BY b.name, b.id), '[]'::jsonb)
                         FROM org.business_entity be JOIN org.business b ON b.tenant_id=p_tenant AND b.id=be.business_id
                        WHERE be.tenant_id=p_tenant AND be.entity_id=p_entity AND be.association_period @> at)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- purchase orders
CREATE FUNCTION api.ui_purchase_orders(p_subject text, p_tenant uuid, p_scope uuid, p_po uuid, p_after uuid) RETURNS jsonb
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
                    'supplier_id', s.supplier_id, 'supplier_label', y.name, 'entity_id', s.entity_id, 'entity_label', e.legal_name)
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
                'supplier_label', o.supplier_name, 'entity_id', o.entity_id, 'entity_label', o.legal_name)
            || CASE WHEN money THEN jsonb_build_object('currency', o.currency, 'approved_limit', trim_scale(o.approved_limit)::text,
                 'total', (SELECT trim_scale(sum(l.qty*l.unit_price))::text FROM pur.purchase_line l WHERE l.tenant_id=p_tenant AND l.po_id=o.id)) ELSE '{}'::jsonb END
            || jsonb_build_object(
            -- the engine's own progress (136): what stands is received and not reversed. Shown in the unit of the order, to 12 places
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'line_no', z.line_no, 'item_id', z.item_id, 'item_label', i.name,
                        'uom_id', z.uom_id, 'unit', u.unit_code, 'base_uom_id', z.base_uom_id, 'base_unit', bu.unit_code, 'ordered', trim_scale(z.qty)::text,
                        'received', trim_scale(round(z.stands*z.den/z.num, 12))::text, 'remaining', trim_scale(greatest(0, z.qty-round(z.stands*z.den/z.num, 12)))::text)
                        || CASE WHEN money THEN jsonb_build_object('unit_price', trim_scale(z.unit_price)::text) ELSE '{}'::jsonb END ORDER BY z.line_no), '[]'::jsonb)
                      FROM api._order_progress(p_tenant, o.id) z JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id
                      JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id JOIN mdm.unit bu ON bu.tenant_id=p_tenant AND bu.id=z.base_uom_id),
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

-- ---------------------------------------------------------------- receipts and stock movements
-- The time zone a business was in at a moment (its first one for a moment before that); UTC while it has none. Goods that come in before dawn in
-- Dhaka came in on that day there, not on the day before. The book date of a journal is not this day: the fiscal period is checked in UTC (113).
CREATE FUNCTION api._ui_time_zone(p_tenant uuid, p_business uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce((SELECT l.timezone FROM org.locale_policy l WHERE l.tenant_id=p_tenant AND l.business_id=p_business
                      ORDER BY (l.effective_from<=p_at) DESC, CASE WHEN l.effective_from<=p_at THEN l.version END DESC, l.version LIMIT 1), 'UTC')
$$;
REVOKE ALL ON FUNCTION api._ui_time_zone(uuid,uuid,timestamptz) FROM PUBLIC;
ALTER FUNCTION api._ui_time_zone(uuid,uuid,timestamptz) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api._ui_time_zone(uuid,uuid,timestamptz) TO c10_definer;

CREATE FUNCTION api.ui_stock_documents(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_site uuid, p_report text,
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
               m.id AS movement_id, u.created_at AS undone_at, NULL::text AS source, NULL::boolean AS goes_in, NULL::uuid AS original_id, NULL::uuid AS evidence_id
          FROM receipts h JOIN pur.receipt_line g ON g.tenant_id=p_tenant AND g.parent_id=h.id JOIN places p ON p.id=g.location_id
          JOIN pur.purchase_order w ON w.tenant_id=p_tenant AND w.id=h.po_id JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id
          JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=h.evidence_ref
          LEFT JOIN moved m ON m.occurrence_id=h.occurrence_id AND m.movement_slot='pur.receipt_line:'||g.line_no
          LEFT JOIN undone u ON u.id=m.id
        UNION ALL
        SELECT m.id, m.id, 0, m.occurred_at, m.created_at, p.site_id, p.site_name, m.entity_id, NULL, p.location_code, m.item_id, m.uom_id, m.qty, NULL, NULL, NULL, NULL, NULL,
               m.id, u.created_at, m.origin_namespace, m.goes_in, m.original_movement_id, coalesce(h.evidence_ref, b.artifact_id)
          FROM moved m JOIN places p ON p.id=m.location_id LEFT JOIN undone u ON u.id=m.id
          LEFT JOIN pur.receipt_evidence h ON h.tenant_id=p_tenant AND h.occurrence_id=m.occurrence_id
          LEFT JOIN mdm.opening_batch b ON b.tenant_id=p_tenant AND m.origin_namespace='mdm.opening_posting' AND b.id::text=m.origin_id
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
               'source', CASE x.source WHEN 'mdm.opening_posting' THEN 'OPENING' WHEN 'pur.receipt_evidence' THEN 'RECEIPT' WHEN 'inv.movement_reversal' THEN 'REVERSAL' ELSE 'OTHER' END,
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

DO $$ DECLARE f regprocedure; BEGIN
    FOREACH f IN ARRAY ARRAY['api.ui_account_roles(text,uuid,uuid,uuid)','api.ui_purchase_orders(text,uuid,uuid,uuid,uuid)',
                             'api.ui_stock_documents(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)']::regprocedure[] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', f);
    END LOOP;
END $$;
