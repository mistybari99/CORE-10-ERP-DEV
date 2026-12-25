-- 156 (PROVISIONAL number; the Integrator sets the final one; #183, #178, #179; lane L4, C10-CONNECT): what the bill and payment screens read.
-- Center H-21.32 (slice 1), H-21.33 (4), K-144, K-145, K-149, K-151, K-154, K-161; R-08, H-21.12 (Owner reads). The commands are 145 to 149.
--   * api.ui_supplier_invoices: for one order, its lines and the received goods no bill has taken yet; without an order, the bills stored HELD that
--     wait for a second person, the newest answers, and the orders with goods no bill has taken.
--   * api.ui_bank_accounts: the bank accounts of a legal entity, the requests for a new one with the text that was approved, and the ledger accounts one may use.
--   * api.ui_supplier_payment_desk: what a legal entity owes each supplier and has paid ahead; for one supplier the open bills and advances; the
--     bank documents no payment has used. The payer's grants are at the entity and the root (148), the reports of 155 are per business.
--   * api.ui_b04_effect_basis (139): its body unchanged, plus RecordManualBankTender and AllocateOpenItem.
--   * api._ui_names (138): plus the bills and the earlier payments that a payment names, for the review page.
-- A payment or the use of an advance that waits for its approval, or has it and was not carried out yet, is in 'requests' of the desk with
-- exactly the document that was asked (127, 138), for who asked and who may vote (K-156 (3)).
-- Reads only: no command is opened, no table written. A grant at the tenant's root reads every legal entity, as for orders (139).
-- Without the live synthetic marker every read answers HELD, never an empty list. K-3: replaces api.ui_b04_effect_basis (139),
-- api._ui_names (138) and api._ui_may_finish (154), each checked by hash.
DO $check$ BEGIN
    IF to_regprocedure('api._advance_use_plan(uuid,jsonb)') IS NULL OR to_regprocedure('api._manual_bank_tender_plan(uuid,jsonb)') IS NULL
       OR to_regclass('pur.invoice_match_resolution') IS NULL OR to_regprocedure('api._ui_time_zone(uuid,uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '156 requires the bill and payment commands and the receipt reads (139, 145 to 149)' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)'::regprocedure)
       <> '56e626044fbf00fa8c95aa0905b1617a1752d26845f5882a54b4bf8e3cd15d18' THEN
        RAISE EXCEPTION '156 base differs from the reviewed 139 body of api.ui_b04_effect_basis' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._ui_names(uuid,uuid[],boolean)'::regprocedure)
       <> '247349216e2def1d0fb0107399222d5c75c730630bf43b5f9ae14657bfb223bf' THEN
        RAISE EXCEPTION '156 base differs from the reviewed 138 body of api._ui_names' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api._ui_may_finish(text,uuid,text,jsonb)'::regprocedure)
       <> '9f5630b22354bfafafc77d261e92567eebb3e6a65308090b42e6af1d8ce2ea60' THEN
        RAISE EXCEPTION '156 base differs from the reviewed 154 body of api._ui_may_finish' USING ERRCODE='55000'; END IF;
END $check$;

-- A payment and the use of an advance ask at the company of the bank account or of the bill (148, 149).
CREATE OR REPLACE FUNCTION api._ui_may_finish(p_subject text, p_tenant uuid, p_action text, p_document jsonb) RETURNS boolean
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
    IF p_action NOT IN ('PublishBudget','ReserveHeadroom','PublishCreditPolicy','ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem') THEN RAISE EXCEPTION 'effect_basis_request_invalid' USING ERRCODE='23514'; END IF;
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

-- ---------------------------------------------------------------- bills: what can be billed, and what is held
CREATE FUNCTION api.ui_supplier_invoices(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_po uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; me uuid; edge record; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['MatchSupplierInvoice','ResolveInvoiceMatch'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier bills are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    IF p_po IS NOT NULL AND p_after IS NOT NULL THEN RAISE EXCEPTION 'invalid supplier invoice request' USING ERRCODE='22023'; END IF;
    IF p_po IS NOT NULL THEN
        IF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id=p_tenant AND o.id=p_po AND o.entity_id=p_entity) THEN
            RAISE EXCEPTION 'purchase_order_unknown' USING ERRCODE='23503'; END IF;
        SELECT jsonb_build_object('entity_id', p_entity, 'po_id', o.id, 'order_code', o.order_code, 'state', o.state, 'supplier_id', o.supplier_id, 'supplier_label', y.name, 'currency', o.currency,
            'approved_limit', trim_scale(o.approved_limit)::text,
            -- each order line with what the posted bills took of it, in the unit of the order
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'line_no', z.line_no, 'item_id', z.item_id, 'item_label', i.name, 'uom_id', z.uom_id,
                        'unit', u.unit_code, 'unit_price', trim_scale(z.unit_price)::text, 'ordered', trim_scale(z.qty)::text,
                        'billed', trim_scale(coalesce((SELECT sum(ml.qty) FROM pur.invoice_match_line ml JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.id=ml.parent_id AND m.state='MATCHED'
                            WHERE ml.tenant_id=p_tenant AND ml.po_line_id=z.po_line_id), 0))::text) ORDER BY z.line_no), '[]'::jsonb)
                       FROM api._order_progress(p_tenant, o.id) z JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=z.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=z.uom_id),
            -- accepted goods that stand (their movement exists and was not taken back) and that no bill took yet. `left` is exact in the base unit
            'receipt_lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('receipt_id', g.receipt_id, 'receipt_line_id', g.id, 'po_line_id', g.po_line_id, 'received_at', g.actual_at,
                        'received_on', (g.actual_at AT TIME ZONE api._ui_time_zone(p_tenant, g.business_id, g.actual_at))::date, 'business_id', g.business_id, 'business_label', b.name,
                        'site_id', g.site_id, 'site_label', g.site_name, 'received', trim_scale(g.qty_received)::text, 'unit', u.unit_code,
                        'left', trim_scale(g.base_qty-g.taken)::text, 'base_uom_id', i.base_uom_id, 'base_unit', bu.unit_code,
                        -- the same in the unit of the order, by the conversion the bill is measured with; null when it does not come out exactly
                        'order_uom_id', pl.uom_id, 'order_unit', ou.unit_code, 'left_in_order_unit', CASE WHEN v.qty*v.num=(g.base_qty-g.taken)*v.den THEN trim_scale(v.qty)::text END) ORDER BY g.actual_at, g.receipt_id, g.line_no), '[]'::jsonb)
                       FROM (SELECT rl.id, rl.line_no, rl.po_line_id, rl.qty_received, rl.uom_id, rl.base_qty, re.id AS receipt_id, re.actual_at, re.created_at, s.id AS site_id, s.name AS site_name, s.business_id,
                                    coalesce((SELECT sum(t.base_qty) FROM pur.invoice_receipt_allocation t WHERE t.tenant_id=p_tenant AND t.receipt_line_id=rl.id), 0) AS taken
                               FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id=p_tenant AND rl.parent_id=re.id AND rl.condition='ACCEPTED'
                               JOIN inv.movement mv ON mv.tenant_id=p_tenant AND mv.occurrence_id=re.occurrence_id AND mv.movement_slot='pur.receipt_line:'||rl.line_no
                               JOIN org.location l ON l.tenant_id=p_tenant AND l.id=rl.location_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=l.site_id
                              WHERE re.tenant_id=p_tenant AND re.po_id=o.id AND re.state='RECORDED'
                                AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id=p_tenant AND rv.original_movement_id=mv.id)) g
                       JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=g.po_line_id JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=pl.item_id
                       JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=g.uom_id JOIN mdm.unit bu ON bu.tenant_id=p_tenant AND bu.id=i.base_uom_id
                       JOIN mdm.unit ou ON ou.tenant_id=p_tenant AND ou.id=pl.uom_id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=g.business_id
                       LEFT JOIN LATERAL api._base_conversion_at(p_tenant, pl.item_id, pl.uom_id, i.base_uom_id, g.actual_at, g.created_at) c ON pl.uom_id<>i.base_uom_id
                       CROSS JOIN LATERAL (SELECT f.num, f.den, round((g.base_qty-g.taken)*f.den/f.num, 12) AS qty
                            FROM (SELECT CASE WHEN pl.uom_id=i.base_uom_id THEN 1 ELSE c.numerator END AS num, CASE WHEN pl.uom_id=i.base_uom_id THEN 1 ELSE c.denominator END AS den) f) v
                      WHERE g.base_qty>g.taken)) INTO result
          FROM pur.purchase_order o JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=o.supplier_id WHERE o.tenant_id=p_tenant AND o.id=p_po;
    ELSE
        -- the bills that wait for another person, oldest first, 100 at a time: the next page starts after the last one shown
        SELECT m.created_at, m.id INTO edge FROM pur.invoice_match m WHERE m.tenant_id=p_tenant AND m.id=p_after AND m.entity_id=p_entity AND m.state='HELD';
        IF p_after IS NOT NULL AND edge.id IS NULL THEN RAISE EXCEPTION 'invoice_match_unknown' USING ERRCODE='23503'; END IF;
        WITH page AS MATERIALIZED (
            SELECT m.*, x.actor_id, c.result_projection->'request' AS request
              FROM pur.invoice_match m JOIN ops.occurrence x ON x.tenant_id=p_tenant AND x.id=m.occurrence_id
              LEFT JOIN ops.command_receipt c ON c.tenant_id=p_tenant AND c.occurrence_id=m.occurrence_id AND c.action_key='MatchSupplierInvoice'
             WHERE m.tenant_id=p_tenant AND m.entity_id=p_entity AND m.state='HELD' AND (edge.id IS NULL OR (m.created_at, m.id)>(edge.created_at, edge.id))
               AND NOT EXISTS (SELECT FROM pur.invoice_match_resolution r WHERE r.tenant_id=p_tenant AND r.match_id=m.id)
             ORDER BY m.created_at, m.id LIMIT 101),
        shown AS (SELECT p.*, row_number() OVER (ORDER BY p.created_at, p.id) AS n FROM page p),
        -- the orders with accepted goods that no bill took yet, the 200 oldest; who enters bills works at the legal entity, where the order list is not read
        billable AS MATERIALIZED (
            SELECT o.id, o.order_code, o.supplier_id, o.currency, o.created_at, y3.name, row_number() OVER (ORDER BY o.created_at, o.id) AS n
              FROM pur.purchase_order o JOIN mdm.party y3 ON y3.tenant_id=p_tenant AND y3.id=o.supplier_id
             WHERE o.tenant_id=p_tenant AND o.entity_id=p_entity AND o.state IN ('PART_RECEIVED','RECEIVED')
               AND EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id=p_tenant AND rl.parent_id=re.id AND rl.condition='ACCEPTED'
                     JOIN inv.movement mv ON mv.tenant_id=p_tenant AND mv.occurrence_id=re.occurrence_id AND mv.movement_slot='pur.receipt_line:'||rl.line_no
                    WHERE re.tenant_id=p_tenant AND re.po_id=o.id AND NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id=p_tenant AND rv.original_movement_id=mv.id)
                      AND rl.base_qty>coalesce((SELECT sum(t.base_qty) FROM pur.invoice_receipt_allocation t WHERE t.tenant_id=p_tenant AND t.receipt_line_id=rl.id), 0))
             ORDER BY o.created_at, o.id LIMIT 201)
        SELECT jsonb_build_object('entity_id', p_entity,
            'rows', coalesce(jsonb_agg(jsonb_build_object('match_id', s.id, 'invoice_number', s.invoice_number, 'invoice_date', s.invoice_date, 'currency', s.currency,
                    'supplier_id', s.supplier_id, 'supplier_label', y.name, 'entered_at', s.created_at, 'mine', s.actor_id=me,
                    'hold_reason', split_part(s.hold_reason, ':', 1), 'can_release', s.actor_id<>me AND s.request IS NOT NULL AND split_part(s.hold_reason, ':', 1)='supplier_invoice_number_similar',
                    'can_withdraw', s.actor_id<>me, 'po_id', o.id, 'order_code', o.order_code,
                    'total', (SELECT trim_scale(sum((l->>'qty')::numeric*(l->>'unit_price')::numeric+(l->>'tax_amount')::numeric))::text FROM jsonb_array_elements(s.request->'invoice_lines') l),
                    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_label', i.name, 'unit', u.unit_code, 'qty', l->>'qty', 'unit_price', l->>'unit_price',
                                 'ordered', trim_scale(pl.qty)::text, 'order_price', trim_scale(pl.unit_price)::text) ORDER BY k), '[]'::jsonb)
                                FROM jsonb_array_elements(s.request->'invoice_lines') WITH ORDINALITY e(l, k) JOIN pur.purchase_line pl ON pl.tenant_id=p_tenant AND pl.id=(l->>'po_line_id')::uuid
                                JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=pl.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=pl.uom_id),
                    -- the posted bills of this supplier whose number resembles this one: a release names them. Another legal entity's bill shows its number only
                    'similar', (SELECT coalesce(jsonb_agg(jsonb_build_object('match_id', q.id, 'invoice_number', q.invoice_number, 'invoice_date', q.invoice_date, 'other_entity', q.entity_id<>p_entity)
                                 || CASE WHEN q.entity_id=p_entity THEN jsonb_build_object('total', (SELECT trim_scale(sum(z.qty*z.unit_price+z.tax_amount))::text FROM pur.invoice_match_line z
                                      WHERE z.tenant_id=p_tenant AND z.parent_id=q.id)) ELSE '{}'::jsonb END ORDER BY q.created_at, q.id), '[]'::jsonb)
                                 FROM pur.invoice_match q WHERE q.tenant_id=p_tenant AND q.supplier_id=s.supplier_id AND q.state='MATCHED'
                                  AND api._invoice_number_loose_key(q.invoice_number)=api._invoice_number_loose_key(s.invoice_number)))
                    ORDER BY s.n) FILTER (WHERE s.n<=100), '[]'::jsonb),
            'next_after', CASE WHEN count(*)>100 THEN (array_agg(s.id) FILTER (WHERE s.n=100))[1] END,
            'answered', (SELECT coalesce(jsonb_agg(jsonb_build_object('match_id', d.match_id, 'invoice_number', d.invoice_number, 'supplier_label', d.name, 'decision', d.decision, 'reason', d.reason,
                             'answered_at', d.created_at, 'released_match_id', d.released_match_id) ORDER BY d.created_at DESC, d.id), '[]'::jsonb)
                           FROM (SELECT r.*, m.invoice_number, y2.name FROM pur.invoice_match_resolution r JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.id=r.match_id
                                   JOIN mdm.party y2 ON y2.tenant_id=p_tenant AND y2.id=m.supplier_id
                                  WHERE r.tenant_id=p_tenant AND m.entity_id=p_entity ORDER BY r.created_at DESC, r.id LIMIT 100) d),
            'orders', (SELECT coalesce(jsonb_agg(jsonb_build_object('po_id', d.id, 'order_code', d.order_code, 'supplier_id', d.supplier_id, 'supplier_label', d.name, 'currency', d.currency,
                            'ordered_at', d.created_at) ORDER BY d.n), '[]'::jsonb) FROM billable d WHERE d.n<=200),
            'more_orders', (SELECT count(*)>200 FROM billable)) INTO result
          FROM shown s JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=s.supplier_id
          LEFT JOIN pur.purchase_order o ON o.tenant_id=p_tenant AND o.id=(s.request->>'po_id')::uuid;
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- the bank accounts of a legal entity
CREATE FUNCTION api.ui_bank_accounts(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; me uuid; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RegisterBankAccount','RecordManualBankTender'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: bank accounts are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT x.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) x;
    WITH asked AS (   -- the newest request for each name, with the text that was approved (as for account roles, 139)
        SELECT DISTINCT ON (q->>'account_alias') q, r.id, r.state, r.requested_by, r.created_at,
               (SELECT v.valid_until FROM pol.review_intent_binding v WHERE v.tenant_id=p_tenant AND v.request_id=r.id) AS valid_until,
               (SELECT d.id FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id AND d.decision='APPROVE' AND r.state='APPROVED' ORDER BY d.reviewed_at DESC, d.id LIMIT 1) AS review_id
          FROM pol.action_request r CROSS JOIN LATERAL (SELECT r.payload->'requested_payload') p(q)
         WHERE r.tenant_id=p_tenant AND r.action_key='RegisterBankAccount' AND lower(q->>'entity_id')=p_entity::text
         ORDER BY q->>'account_alias', r.created_at DESC, r.id)
    SELECT jsonb_build_object('entity_id', p_entity,
        'currency', (SELECT e.base_currency FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity),
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency, 'state', b.state,
                    'ledger_account_id', b.ledger_account_id, 'account_code', a.account_code) ORDER BY b.account_alias, b.id), '[]'::jsonb)
                   FROM pay.bank_account b JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=b.ledger_account_id WHERE b.tenant_id=p_tenant AND b.entity_id=p_entity),
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.id, 'state', k.state, 'mine', k.requested_by=me, 'asked_at', k.created_at, 'valid_until', k.valid_until, 'review_id', k.review_id,
                        'account_alias', k.q->'account_alias', 'masked_reference', k.q->'masked_reference', 'currency', k.q->'currency', 'ledger_account_id', k.q->'ledger_account_id',
                        'account_code', a.account_code) ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
                       FROM asked k LEFT JOIN fin.account a ON a.tenant_id=p_tenant AND a.id::text=lower(k.q->>'ledger_account_id') WHERE k.state<>'ADOPTED'),
        -- one bank account, one ledger account that nothing else uses (147): no line, no role, no other bank account
        'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'account_code', a.account_code) ORDER BY a.account_code), '[]'::jsonb)
                       FROM fin.account a WHERE a.tenant_id=p_tenant AND a.entity_id=p_entity AND a.state='ACTIVE' AND a.account_kind='ASSET'
                        AND NOT EXISTS (SELECT FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.ledger_account_id=a.id)
                        AND NOT EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.account_id=a.id)
                        AND NOT EXISTS (SELECT FROM fin.journal_line l WHERE l.tenant_id=p_tenant AND l.account_id=a.id))) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

-- ---------------------------------------------------------------- the names on the review page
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
$$;

-- ---------------------------------------------------------------- paying a supplier
-- enable_nestloop=off: as in 155, right after an import the tables have no statistics yet
CREATE FUNCTION api.ui_supplier_payment_desk(p_subject text, p_tenant uuid, p_scope uuid, p_entity uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp SET jit=off SET enable_nestloop=off AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a text; ok boolean; place iam.scope_registry; result jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, p_scope), false);
    IF NOT ok THEN
        FOREACH a IN ARRAY ARRAY['RecordManualBankTender','AllocateOpenItem'] LOOP
            BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT;
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END LOOP;
        IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM api._aud_context(p_tenant);
    SELECT s.* INTO place FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind IN ('TENANT','ENTITY');
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: supplier payments are read only inside a live synthetic isolation context' USING ERRCODE='55000'; END IF;
    -- A catalog probe names no entity. It proves authority and reads nothing.
    IF p_entity IS NULL THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    IF (place.scope_kind='ENTITY' AND place.entity_id<>p_entity) OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=p_tenant AND e.id=p_entity) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    WITH items AS MATERIALIZED (
        SELECT i.id, i.party_id, i.due_date, i.original_amount, i.currency, j.occurrence_id, j.posted_at, x.business_id, x.site_id, x.credit_base>0 AS is_bill
          FROM fin.open_item i
          JOIN fin.journal_line x ON x.tenant_id=p_tenant AND x.id=i.journal_line_id
          JOIN fin.account a ON a.tenant_id=p_tenant AND a.id=x.account_id
          JOIN fin.journal j ON j.tenant_id=p_tenant AND j.id=x.journal_id
         WHERE i.tenant_id=p_tenant AND i.entity_id=p_entity
           AND ((x.credit_base>0 AND a.account_kind='LIABILITY') OR (x.debit_base>0 AND a.account_kind='ASSET' AND j.effect_slot ~ '^pay[.]advance(:|$)'))
    ), used AS (
        SELECT o.open_item_id, sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) AS net FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant GROUP BY o.open_item_id
    ), standing AS MATERIALIZED (
        SELECT i.*, i.original_amount-coalesce(u.net, 0) AS still, b.name AS business_name, s.name AS site_name
          FROM items i LEFT JOIN used u ON u.open_item_id=i.id JOIN org.business b ON b.tenant_id=p_tenant AND b.id=i.business_id JOIN org.site s ON s.tenant_id=p_tenant AND s.id=i.site_id
         WHERE i.original_amount<>coalesce(u.net, 0)
    ), bills AS (
        SELECT t.*, m.invoice_number, m.invoice_date, row_number() OVER (ORDER BY t.due_date, t.posted_at, t.id) AS n
          FROM standing t LEFT JOIN pur.invoice_match m ON m.tenant_id=p_tenant AND m.occurrence_id=t.occurrence_id AND m.state='MATCHED' WHERE t.is_bill AND t.party_id=p_supplier
    ), ahead AS (   -- an advance by the payment it came from: of the payment itself, or of a paid bill that was taken back
        SELECT coalesce(g.id, r.tender_id) AS tender_id, t.business_id, t.business_name, t.site_id, t.site_name, t.currency, sum(t.still) AS still
          FROM standing t LEFT JOIN pay.tender g ON g.tenant_id=p_tenant AND g.occurrence_id=t.occurrence_id
          LEFT JOIN (SELECT o.occurrence_id, min(o.tender_id::text)::uuid AS tender_id FROM fin.open_item_allocation o WHERE o.tenant_id=p_tenant AND o.original_allocation_id IS NOT NULL GROUP BY o.occurrence_id) r
                 ON r.occurrence_id=t.occurrence_id
         WHERE NOT t.is_bill AND t.party_id=p_supplier GROUP BY 1,2,3,4,5,6)
    SELECT jsonb_build_object('entity_id', p_entity, 'supplier_id', p_supplier,
        -- every supplier who is owed something, or who holds money paid ahead: two amounts, never one net amount
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('supplier_id', z.party_id, 'supplier_label', z.name, 'currency', z.currency, 'owed', trim_scale(z.owed)::text, 'bills', z.bills,
                    'first_due', z.first_due, 'paid_ahead', trim_scale(z.paid_ahead)::text) ORDER BY z.first_due, z.name, z.party_id, z.currency), '[]'::jsonb)
                   FROM (SELECT t.party_id, y.name, t.currency, coalesce(sum(t.still) FILTER (WHERE t.is_bill), 0) AS owed, count(*) FILTER (WHERE t.is_bill) AS bills,
                                min(t.due_date) FILTER (WHERE t.is_bill) AS first_due, coalesce(sum(t.still) FILTER (WHERE NOT t.is_bill), 0) AS paid_ahead
                           FROM standing t JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=t.party_id GROUP BY t.party_id, y.name, t.currency) z),
        -- a payment names at most 1000 bills: the ones due first
        'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('open_item_id', b.id, 'bill_number', b.invoice_number, 'bill_date', b.invoice_date, 'due_date', b.due_date, 'posted_at', b.posted_at,
                    'business_id', b.business_id, 'business_label', b.business_name, 'site_id', b.site_id, 'site_label', b.site_name, 'currency', b.currency, 'amount', trim_scale(b.original_amount)::text,
                    'open', trim_scale(b.still)::text) ORDER BY b.n), '[]'::jsonb) FROM bills b WHERE b.n<=1000),
        'more_bills', (SELECT count(*)>1000 FROM bills),
        'advances', (SELECT coalesce(jsonb_agg(jsonb_build_object('tender_id', h.tender_id, 'bank_reference', g.external_ref, 'paid_at', g.actual_at, 'business_id', h.business_id,
                    'business_label', h.business_name, 'site_id', h.site_id, 'site_label', h.site_name, 'currency', h.currency, 'open', trim_scale(h.still)::text) ORDER BY g.actual_at, h.tender_id, h.site_id), '[]'::jsonb)
                   FROM ahead h JOIN pay.tender g ON g.tenant_id=p_tenant AND g.id=h.tender_id),
        'bank_accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('bank_account_id', b.id, 'account_alias', b.account_alias, 'masked_reference', b.masked_reference, 'currency', b.currency)
                    ORDER BY b.account_alias, b.id), '[]'::jsonb) FROM pay.bank_account b WHERE b.tenant_id=p_tenant AND b.entity_id=p_entity AND b.state='ACTIVE'),
        -- the bank's documents that no payment has used yet
        'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('evidence_id', v.artifact_id, 'registered_at', f.created_at) || (d.doc-'schema'-'label') ORDER BY f.created_at, v.artifact_id), '[]'::jsonb)
                   FROM ops.artifact_provenance v JOIN ops.evidence_artifact f ON f.tenant_id=p_tenant AND f.id=v.artifact_id
                   JOIN iam.scope_registry g ON g.tenant_id=p_tenant AND g.id=v.scope_id AND g.scope_kind='ENTITY' AND g.entity_id=p_entity
                   CROSS JOIN LATERAL (SELECT convert_from(f.object_bytes, 'UTF8')::jsonb AS doc) d
                  WHERE v.tenant_id=p_tenant AND v.kind='BANK_PAYMENT_ADVICE' AND NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=v.artifact_id)),
        -- asked for and not carried out yet; a payment whose bank document was used since is not open any more
        'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('request_id', k.request_id, 'action_key', k.action_key, 'state', k.state, 'mine', k.mine, 'asked_at', k.asked_at, 'valid_until', k.valid_until,
                    'can_finish', k.can_finish, 'supplier_id', k.party_id, 'supplier_label', y.name)
                    || CASE k.action_key WHEN 'RecordManualBankTender' THEN jsonb_build_object('payment', k.document-'direction') ELSE jsonb_build_object('use', k.document) END
                    ORDER BY k.asked_at DESC, k.request_id), '[]'::jsonb)
                   FROM (SELECT 'RecordManualBankTender' AS action_key, q.*, (q.document->>'party_id')::uuid AS party_id FROM api._ui_open_requests(p_subject, p_tenant, 'RecordManualBankTender') q
                           JOIN pay.bank_account b ON b.tenant_id=p_tenant AND b.id=(q.document->>'bank_account_id')::uuid AND b.entity_id=p_entity
                          WHERE NOT EXISTS (SELECT FROM pay.tender x WHERE x.tenant_id=p_tenant AND x.evidence_id=(q.document->>'evidence_id')::uuid)
                         UNION ALL
                         SELECT 'AllocateOpenItem', q.*, i.party_id FROM api._ui_open_requests(p_subject, p_tenant, 'AllocateOpenItem') q
                           JOIN fin.open_item i ON i.tenant_id=p_tenant AND i.id=(q.document->>'open_item_id')::uuid AND i.entity_id=p_entity) k
                   JOIN mdm.party y ON y.tenant_id=p_tenant AND y.id=k.party_id WHERE p_supplier IS NULL OR k.party_id=p_supplier)) INTO result;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN result;
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api.ui_supplier_invoices(text,uuid,uuid,uuid,uuid,uuid)','api.ui_bank_accounts(text,uuid,uuid,uuid)','api.ui_supplier_payment_desk(text,uuid,uuid,uuid,uuid)'] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', f);
    END LOOP;
END $own$;
