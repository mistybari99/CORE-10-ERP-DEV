-- 150 (PROVISIONAL number, set on #113; lane L4, C10-CONNECT). The reads behind C10-ENGINE's RecordDirectPurchase (Center K-138): goods bought at the
-- market and brought to one site, without an order.
--   * api.ui_direct_purchases: the purchase slips no purchase has used, the places goods may be put, and the purchases asked for and not recorded yet
--     (K-156 (5), by api._ui_open_requests of 137). Who reads: at the workspace root RecordDirectPurchase, whose holder also gives the purchase its
--     lines; at a site who may register a slip or receive goods there; the Owner (114). At a site also the suppliers a slip may name (the 134 rule); each
--     place says whether the reader may receive goods there, which the purchase needs too (149). At a site neither what a slip says was paid nor a purchase
--     that was asked for is shown, as the order page shows no price there.
--   * api.ui_purchase_orders (138): 'direct' says that an order was written from a purchase slip. Everything else is the 138 text.
--   * api.ui_b04_effect_basis (148): plus RecordDirectPurchase. Every other branch is the 148 text.
--   * api._ui_open_requests (137): can_finish also asks whether the reader holds the action where its command proves it, for every page that lists
--     requests. Everything else is the 137 text.
-- Without the live synthetic marker every read answers HELD, never an empty list. No table, grant, hold or registry row changes here.
-- K-3: the three replaced bodies are checked by hash first. Renumbering: the file name and the '150' in the messages. Tests: tests/app-direct-purchase.test.mjs.
DO $check$ BEGIN
    IF to_regprocedure('api._direct_purchase_plan(uuid,jsonb,timestamptz)') IS NULL OR to_regprocedure('api._ui_open_requests(text,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '150 requires the direct purchase (149) and the open requests (137)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)'::regprocedure)
        IS DISTINCT FROM 'd8a38f1d60a115194e4d52b87f34722215872f518bedf0f6eca9e74d68fd5e82'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_purchase_orders(text,uuid,uuid,uuid,uuid)'::regprocedure)
        IS DISTINCT FROM '907905391f0aae3a3c29e75af852c8936e61a7557f6ec4c9d85e8615aeafc4c4' THEN
        RAISE EXCEPTION '150 base differs from the reviewed body of api.ui_b04_effect_basis (148) or api.ui_purchase_orders (138)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._ui_open_requests(text,uuid,text)'::regprocedure)
        IS DISTINCT FROM 'f6240248a909e3540a1554b495b38d91ca6d20957c289d176f6b1a8121e96e5b' THEN
        RAISE EXCEPTION '150 base differs from the reviewed 137 body of api._ui_open_requests' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- who can finish an approved request
-- Found by C10-REVIEW-2 on #427: 137 said can_finish to anybody who may see the request, also to somebody the command refuses. The scope is the one
-- each command proves: the site of the paper for goods above an order (136), the company of the bank account or of the open item for money (145,
-- 146), the workspace root for every other action. An action with another scope that is not named here answers no, never yes, below the root.
CREATE FUNCTION api._ui_may_finish(p_subject text, p_tenant uuid, p_action text, p_document jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid;
BEGIN
    -- outside the block below: a subject that is not bound is refused, never answered with false
    PERFORM api._require_bound_subject(p_subject);
    IF p_action = 'RecordReceiptEvidence' THEN
        SELECT v.scope_id INTO sc FROM ops.artifact_provenance v WHERE v.tenant_id = p_tenant AND v.artifact_id = (p_document->'evidence_ids'->>0)::uuid AND v.kind = 'GOODS_RECEIPT_NOTE';
    ELSIF p_action = 'RecordManualBankTender' THEN
        SELECT api._entity_scope(p_tenant, b.entity_id) INTO sc FROM pay.bank_account b WHERE b.tenant_id = p_tenant AND b.id = (p_document->>'bank_account_id')::uuid;
    ELSIF p_action = 'AllocateOpenItem' THEN
        SELECT api._entity_scope(p_tenant, i.entity_id) INTO sc FROM fin.open_item i WHERE i.tenant_id = p_tenant AND i.id = (p_document->>'open_item_id')::uuid;
    ELSE sc := mdm._tenant_root(p_tenant); END IF;
    BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, p_action);
    EXCEPTION WHEN insufficient_privilege THEN RETURN false; END;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN true;
END $$;
ALTER FUNCTION api._ui_may_finish(text,uuid,text,jsonb) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._ui_may_finish(text,uuid,text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION api._ui_open_requests(p_subject text, p_tenant uuid, p_action text)
RETURNS TABLE (request_id uuid, state text, mine boolean, asked_at timestamptz, valid_until timestamptz, can_finish boolean, document jsonb)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE root uuid; me uuid; votes boolean := api._ui_may_vote(p_subject, p_tenant); at timestamptz := clock_timestamp(); rule record; mins integer;
BEGIN
    PERFORM api._aud_context(p_tenant);
    root := mdm._tenant_root(p_tenant);
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    SELECT * INTO rule FROM pol.approval_rule_in_force(p_tenant, root, p_action, at);
    mins := (rule.parameters->>'expiry_minutes')::integer;
    RETURN QUERY
      SELECT r.id, r.state, r.requested_by = me, r.created_at,
             CASE WHEN r.state = 'APPROVED' THEN (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = r.id AND d.decision = 'APPROVE')
                       + make_interval(mins => mins) ELSE b.valid_until END,
             -- 056 takes it from anybody who holds the action where the command asks for it, except from a person who approved it
             r.state = 'APPROVED' AND coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, me, mins, true, at), false)
               AND api._ui_may_finish(p_subject, p_tenant, p_action, x.document),
             x.document
        FROM pol.action_request r JOIN pol.effect_subject x ON x.tenant_id = p_tenant AND x.request_id = r.id
        JOIN pol.review_intent_binding b ON b.tenant_id = p_tenant AND b.request_id = r.id
       WHERE r.tenant_id = p_tenant AND r.scope_id = root AND r.action_key = p_action AND (r.requested_by = me OR votes)
         AND CASE WHEN r.state = 'APPROVED' THEN coalesce(pol.effect_approval_valid(p_tenant, root, p_action, r.id, x.effect_digest::text, x.amount, x.currency, rule.rule_id, r.requested_by, mins, true, at), false)
                  ELSE r.state IN ('SUBMITTED','PENDING') AND b.valid_until > at END
         -- one digest is enforced once for ever (035): a second approval of the same effect leads nowhere after the first was used
         AND NOT EXISTS (SELECT FROM pol.effect_enforcement u WHERE u.tenant_id = p_tenant AND u.scope_id = root AND u.action_key = p_action AND u.effect_digest = x.effect_digest);
END $$;

-- ---------------------------------------------------------------- the basis of an approval: the 148 body + RecordDirectPurchase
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem','RecordDirectPurchase') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- orders: the 138 body, and whether an order came from a purchase slip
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

-- ---------------------------------------------------------------- slips, places and purchases asked for
CREATE FUNCTION api.ui_direct_purchases(p_subject text, p_tenant uuid, p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := statement_timestamp(); place iam.scope_registry; ok boolean; money boolean; a text; result jsonb;
        receives uuid[] := '{}'; spot record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','BUSINESS','SITE');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false); money := ok OR place.scope_kind='TENANT';
    IF NOT ok AND place.scope_kind<>'BUSINESS' THEN
        FOREACH a IN ARRAY CASE WHEN money THEN ARRAY['RecordDirectPurchase'] ELSE ARRAY['RegisterGoodsReceiptEvidence','RecordReceiptEvidence'] END LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: purchase slips are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- the purchase also receives the goods, so whoever records it needs RecordReceiptEvidence at the site too. Said before others are asked to agree
    FOR spot IN SELECT x.id, x.site_id FROM iam.scope_registry x WHERE x.tenant_id=p_tenant AND x.scope_kind='SITE' AND (place.site_id IS NULL OR x.site_id=place.site_id)
                AND (place.business_id IS NULL OR x.business_id=place.business_id) AND EXISTS (SELECT FROM org.location l WHERE l.tenant_id=p_tenant AND l.site_id=x.site_id AND l.state='ACTIVE') LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, spot.id, 'RecordReceiptEvidence'); receives := receives || spot.site_id;
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    WITH slips AS MATERIALIZED (
        SELECT v.artifact_id, s.id AS site_id, s.name AS site_name, s.business_id, f.created_at, convert_from(f.object_bytes, 'UTF8')::jsonb AS doc
          FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
          JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=g.site_id
         WHERE v.tenant_id=p_tenant AND v.kind='GOODS_RECEIPT_NOTE' AND (place.site_id IS NULL OR s.id=place.site_id) AND (place.business_id IS NULL OR s.business_id=place.business_id)
           AND convert_from(f.object_bytes, 'UTF8')::jsonb->>'schema'='k138.direct-purchase-note.synthetic.r1'
           -- a slip makes one purchase
           AND NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.direct_note_id=v.artifact_id)),
    named AS MATERIALIZED (
        SELECT n.*, y.name AS supplier_name, e.base_currency, row_number() OVER (ORDER BY n.created_at DESC, n.artifact_id) AS n FROM slips n
          LEFT JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=(n.doc->>'supplier_id')::uuid
          LEFT JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=n.business_id AND be.association_period @> at
          LEFT JOIN org.legal_entity e ON e.tenant_id=p_tenant AND e.id=be.entity_id)
    SELECT jsonb_build_object(
        -- the newest 200
        'slips', (SELECT coalesce(jsonb_agg(jsonb_build_object('slip_id', x.artifact_id, 'slip_no', x.doc->>'note_no', 'supplier_id', x.doc->>'supplier_id', 'supplier_label', x.supplier_name,
                      'site_id', x.site_id, 'site_label', x.site_name, 'registered_at', x.created_at)
                      || CASE WHEN money THEN jsonb_build_object('total', x.doc->>'total', 'currency', x.base_currency) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb) FROM named x WHERE x.n<=200),
        'more_slips', (SELECT count(*)>200 FROM named),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('location_id', l.id, 'location_code', l.location_code, 'location_kind', l.kind, 'site_id', s.id, 'site_label', s.name, 'can_receive', s.id=ANY(receives))
                      ORDER BY s.name, s.id, l.location_code, l.id), '[]'::jsonb)
                     FROM org.location l JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                    WHERE l.tenant_id=p_tenant AND l.state='ACTIVE' AND l.effective_from<=at AND (place.site_id IS NULL OR s.id=place.site_id)
                      AND (place.business_id IS NULL OR s.business_id=place.business_id)),
        -- at a site, where the slip is written: who may be named on it. The rule of the order (134): a party with the role in force at the root or at the entity
        'suppliers', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', y.id, 'supplier_label', y.name) ORDER BY y.name, y.id), '[]'::jsonb)
                        FROM (SELECT p.id, p.name FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.state='ACTIVE' AND place.scope_kind='SITE'
                                 AND EXISTS (SELECT FROM mdm.party_role r WHERE r.tenant_id=p_tenant AND r.party_id=p.id AND r.role_key='supplier' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
                                                AND (r.scope_id=mdm._tenant_root(p_tenant) OR r.scope_id IN (SELECT org.current_entity_scope(p_tenant, be.entity_id) FROM org.site z
                                                      JOIN org.business_entity be ON be.tenant_id=p_tenant AND be.business_id=z.business_id AND be.association_period @> at
                                                     WHERE z.tenant_id=p_tenant AND z.id=place.site_id)))
                               ORDER BY p.name, p.id LIMIT 1000) y),
        -- asked for and not recorded yet, while the slip is still unused
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                      'can_finish', k.can_finish, 'slip_no', x.doc->>'note_no', 'site_id', x.site_id, 'site_label', x.site_name, 'supplier_label', x.supplier_name,
                      'total', x.doc->>'total', 'currency', x.base_currency, 'purchase', (k.document-'evidence_id') || jsonb_build_object('slip_id', k.document->'evidence_id'))
                      ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                     FROM api._ui_open_requests(p_subject, p_tenant, 'RecordDirectPurchase') k JOIN named x ON x.artifact_id=(k.document->>'evidence_id')::uuid WHERE money)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;
ALTER FUNCTION api.ui_direct_purchases(text,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_direct_purchases(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_direct_purchases(text,uuid,uuid) TO c10_app_writer;
