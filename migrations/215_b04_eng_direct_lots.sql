-- 215 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): goods kept by lot can be bought at the market.
-- Sources: Center K-138, K-171, K-153, H-20.3, H-21.4; 141, 166, 194, 211. Reported by C10-CONNECT on #112 (8090838502).
--
-- THE GAP. A purchase without an order (141) had no place for a lot or an expiry date. Since 166 goods that a business keeps by lot come in only with
--   their lot, so such goods could not be bought at the market at all: two people approved the purchase, and then C-025 refused it.
-- THE RULE. A line may name lot_code and expiry_date, in the words and by the rules of a receipt line (166). They belong to what is approved, and they go
--   to C-025 unchanged. One lot is one line: goods of two lots are two lines, each with its quantity, as printed on the goods.
--   The questions about the lot are asked before the approval, by the names C-025 uses: receipt_lot_required, receipt_lot_not_tracked,
--   receipt_expiry_required, receipt_lot_other_expiry, receipt_lot_expired; BUSINESS_TIMEZONE_HELD where a date needs the business's day. C-025 asks again.
-- NOTHING ELSE changes: a purchase without lots has the same request, the same digest (an approval given before 215 still holds) and the same effect.
-- K-3: replaces, each checked by hash first, api._direct_purchase_request (141), api._direct_purchase_plan and api.record_direct_purchase (211).
--   No table, no column, no right, no new object. Independent of 212, 213 and 214. Renumbering: the file name and the '215' in the message below.
-- Tests: tests/b04-eng-direct-postgres.mjs, ED-06, ED-09, ED-15.

DO $check$ DECLARE f record; BEGIN
    FOR f IN SELECT * FROM (VALUES
        ('api._direct_purchase_request(jsonb)', '3e713854e81f2ecbec99f0669fa558727c7ddda390a89dd9d5b7f10dde60c0ce'),
        ('api._direct_purchase_plan(uuid,jsonb,timestamptz)', 'a5ed261c11e94952e6effa84cb9a1af5fe2b645f6beae7a7e97c5350252b9d95'),
        ('api.record_direct_purchase(text,uuid,jsonb,text)', 'fcd0a54ac46c1fae903fc819a56e9381dbd7a73c1d96f07bfd934c17666d93f0')) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '215 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the request: a line may name its lot and expiry date
CREATE OR REPLACE FUNCTION api._direct_purchase_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; t timestamptz; lot jsonb;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('supplier_id','evidence_id','bought_at','lines'))
          AND ops._s4_uuid(q->'supplier_id') AND ops._s4_uuid(q->'evidence_id') AND jsonb_typeof(q->'bought_at') = 'string'
          AND (q->>'bought_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
          AND jsonb_typeof(q->'lines') = 'array' AND jsonb_array_length(q->'lines') BETWEEN 1 AND 1000;
    IF ok THEN BEGIN t := (q->>'bought_at')::timestamptz; ok := isfinite(t); EXCEPTION WHEN others THEN ok := false; END; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        ok := jsonb_typeof(l) = 'object'
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','uom_id','qty','unit_price','location_id','lot_code','expiry_date'))
              AND jsonb_typeof(l->'line_key') = 'string' AND (l->>'line_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
              AND ops._s4_uuid(l->'item_id') AND ops._s4_uuid(l->'uom_id') AND ops._s4_uuid(l->'location_id')
              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$'
              AND jsonb_typeof(l->'unit_price') = 'string' AND (l->>'unit_price') COLLATE "C" ~ '^(0|[1-9][0-9]{0,19})([.][0-9]{1,8})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
        -- 215: the lot as printed on the goods, and its expiry date, by the words of C-025 (166); a date alone names nothing
        lot := jsonb_strip_nulls(jsonb_build_object('lot_code', l->'lot_code', 'expiry_date', l->'expiry_date'));
        ok := (NOT lot ? 'lot_code' OR (jsonb_typeof(lot->'lot_code') = 'string' AND (lot->>'lot_code') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'))
              AND (NOT lot ? 'expiry_date' OR (lot ? 'lot_code' AND jsonb_typeof(lot->'expiry_date') = 'string' AND (lot->>'expiry_date') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'));
        IF ok AND lot ? 'expiry_date' THEN BEGIN PERFORM (lot->>'expiry_date')::date; EXCEPTION WHEN others THEN ok := false; END; END IF;
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
        lines := lines || jsonb_build_array(jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id', 'location_id', l->>'location_id',
                   'qty', trim_scale((l->>'qty')::numeric)::text, 'unit_price', trim_scale((l->>'unit_price')::numeric)::text) || lot);
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('supplier_id', q->>'supplier_id', 'evidence_id', q->>'evidence_id', 'bought_at', api._instant(t), 'lines', lines);
END $$;

-- ---------------------------------------------------------------- 2. the plan: the lot is asked before the approval and is part of what is approved
CREATE OR REPLACE FUNCTION api._direct_purchase_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; sup uuid := (q->>'supplier_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; ent uuid; cur text; total text; op jsonb; content jsonb; cnt jsonb;
        l jsonb; n bigint; tr record; g record; k text; seen jsonb := '{}'::jsonb; dayt date;
BEGIN
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'bought_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'direct_purchase_date_in_future' USING ERRCODE='23514'; END IF;
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'direct_purchase_note_unknown' USING ERRCODE='23503'; END IF;
    IF note->>'schema' <> 'k138.direct-purchase-note.synthetic.r1' THEN RAISE EXCEPTION 'direct_purchase_note_is_a_delivery_note' USING ERRCODE='23514'; END IF;
    IF note->>'supplier_id' <> sup::text THEN RAISE EXCEPTION 'direct_purchase_note_names_another_supplier' USING ERRCODE='23514'; END IF;
    -- 195: one slip, a purchase or a withdrawal: the purchase holds the slip (shared) until it ends, a withdrawal waits for it and it for a withdrawal
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('pur.direct_note:' || p_tenant::text || ':' || eid::text, 0));
    IF EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.direct_note_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM pur.direct_note_withdrawal x WHERE x.tenant_id = p_tenant AND x.evidence_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_withdrawn' USING ERRCODE='23514'; END IF;
    -- the site the document was registered at, its business, and the entity that business belonged to on the day
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    SELECT be.entity_id, e.base_currency INTO ent, cur FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.association_period @> act;
    IF ent IS NULL THEN RAISE EXCEPTION 'direct_purchase_site_without_entity' USING ERRCODE='23514'; END IF;
    SELECT trim_scale(sum((x->>'qty')::numeric * (x->>'unit_price')::numeric))::text INTO total FROM jsonb_array_elements(q->'lines') x;
    -- the order as 135 would write it: supplier, items, units, prices, exactness. Its limit is its own total; its digest belongs to AuthorizePurchase and is not used
    IF length(split_part(total, '.', 1)) > 18 THEN RAISE EXCEPTION 'purchase_limit_not_enforceable' USING ERRCODE='23514'; END IF;
    op := api._purchase_order_plan(p_tenant, jsonb_build_object('entity_id', ent, 'supplier_id', sup, 'currency', cur, 'approved_limit', total, 'held', '[]'::jsonb,
              'lines', (SELECT jsonb_agg(x - ARRAY['location_id','lot_code','expiry_date'] ORDER BY o) FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o))));
    PERFORM api._aud_context(p_tenant);
    IF (note->>'total')::numeric <> total::numeric THEN RAISE EXCEPTION 'direct_purchase_total_differs_from_note' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.purchase_order o JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = o.direct_note_id
                WHERE o.tenant_id = p_tenant AND o.entity_id = ent AND o.supplier_id = sup AND o.state <> 'ORDERED'
                  AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no') THEN
        RAISE EXCEPTION 'direct_purchase_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- 215: what is kept by lot names its lot, and an expiry date where the business asks for one, before anybody is asked to approve. These are the
    -- questions of C-025 (166, 194), which asks them again when the goods come in: what is wrong here could not be put right after the approval.
    FOR l, n IN SELECT x, o FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
        SELECT * INTO tr FROM api._stock_tracking(p_tenant, si.business_id, (l->>'item_id')::uuid);
        IF tr.tracking_mode IS DISTINCT FROM 'LOT' THEN
            IF l ? 'lot_code' THEN RAISE EXCEPTION 'receipt_lot_not_tracked' USING ERRCODE='23514', DETAIL=n::text; END IF;
            CONTINUE; END IF;
        IF NOT l ? 'lot_code' THEN RAISE EXCEPTION 'receipt_lot_required' USING ERRCODE='23514', DETAIL=n::text; END IF;
        IF tr.expiry_required AND NOT l ? 'expiry_date' THEN RAISE EXCEPTION 'receipt_expiry_required' USING ERRCODE='23514', DETAIL=n::text; END IF;
        k := (l->>'item_id') || ':' || (l->>'lot_code');
        SELECT api._lot_expiry(p_tenant, z.id) AS expiry_date INTO g FROM inv.stock_lot z
         WHERE z.tenant_id = p_tenant AND z.item_id = (l->>'item_id')::uuid AND z.lot_code = l->>'lot_code';
        IF (FOUND AND g.expiry_date IS DISTINCT FROM (l->>'expiry_date')::date) OR (seen ? k AND seen->>k IS DISTINCT FROM l->>'expiry_date') THEN
            RAISE EXCEPTION 'receipt_lot_other_expiry' USING ERRCODE='23514', DETAIL=n::text; END IF;
        seen := seen || jsonb_build_object(k, l->>'expiry_date');
        IF l ? 'expiry_date' THEN
            dayt := coalesce(dayt, api._business_day(p_tenant, si.business_id, act));
            IF (l->>'expiry_date')::date < dayt THEN RAISE EXCEPTION 'receipt_lot_expired' USING ERRCODE='23514', DETAIL=n::text; END IF;
        END IF;
    END LOOP;
    content := jsonb_build_object('action', 'RecordDirectPurchase', 'contract', 'k138.record-direct-purchase.synthetic.r1', 'tenant_id', p_tenant, 'entity_id', ent,
        'business_id', si.business_id, 'site_id', si.id, 'supplier_id', sup, 'evidence_id', eid, 'note_no', note->>'note_no', 'bought_at', q->>'bought_at', 'currency', cur, 'total', total,
        'lines', (SELECT jsonb_agg(x || jsonb_strip_nulls(jsonb_build_object('location_id', q->'lines'->(o::int - 1)->'location_id',
                              'lot_code', q->'lines'->(o::int - 1)->'lot_code', 'expiry_date', q->'lines'->(o::int - 1)->'expiry_date')) ORDER BY o) FROM jsonb_array_elements(op->'lines') WITH ORDINALITY t(x, o)));
    cnt := api._lines_counted_before(p_tenant, ent, content->'lines', act);             -- 211 (K-194 (5)): as in the paper of a delivery
    IF jsonb_array_length(cnt) > 0 THEN content := content || jsonb_build_object('counted_before', cnt); END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'effect_digest', api._payload_hash(content));
END $$;

-- ---------------------------------------------------------------- 3. the command: the lot goes to C-025 with the goods
CREATE OR REPLACE FUNCTION api.record_direct_purchase(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, receipt_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); root uuid; w record; prior ops.command_receipt; plan jsonb;
        reqid uuid; e record; at timestamptz; n bigint; code text; s bigint; res jsonb; lids uuid[]; rec record; act timestamptz;
        pid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._direct_purchase_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordDirectPurchase acts only inside a live synthetic isolation context (K-138); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordDirectPurchase', 'tenant_id', p_tenant, 'request', q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'RecordDirectPurchase');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordDirectPurchase');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.direct_purchase.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordDirectPurchase', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT o.id, (SELECT re.id FROM pur.receipt_evidence re WHERE re.tenant_id = p_tenant AND re.po_id = o.id AND re.evidence_ref = o.direct_note_id), prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.purchase_order' AND a.subject_id = o.id AND a.action_key = 'RecordDirectPurchase'), true
          FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = (prior.result_projection->>'po_id')::uuid;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    plan := api._direct_purchase_plan(p_tenant, q, at);
    -- the entity's order numbers, one at a time (as 135); what the plan read about this document and this seller is read again under the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.purchase_order.entity:' || p_tenant::text || ':' || (plan->>'entity_id'), 0));
    at := clock_timestamp();
    plan := api._direct_purchase_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'bought_at')::bigint * interval '1 microsecond';
    reqid := api._approved_request(p_tenant, root, 'RecordDirectPurchase', w.actor_id, plan->>'total', plan->>'currency', plan->>'effect_digest');
    IF reqid IS NULL THEN
        RAISE EXCEPTION 'HELD: DIRECT_PURCHASE_NEEDS_APPROVAL: goods bought without an order need the approval of another person; re-entry an approval of exactly this purchase (056 route, amount %)', plan->>'total'
            USING ERRCODE='55000'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordDirectPurchase', plan->>'total', plan->>'currency', plan->>'effect_digest', reqid);
    PERFORM api._aud_context(p_tenant);
    SELECT count(*) + 1 INTO n FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.entity_id = (plan->>'entity_id')::uuid;
    code := 'PO-' || lpad(n::text, greatest(6, length(n::text)), '0');
    lids := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, jsonb_array_length(plan->'lines')));
    res := jsonb_build_object('po_id', pid, 'order_code', code, 'direct_note_id', plan->>'evidence_id', 'note_no', plan->>'note_no', 'site_id', plan->>'site_id', 'total', plan->>'total',
             'currency', plan->>'currency', 'effect_digest', plan->>'effect_digest', 'enforcement_id', e.enforcement_id, 'approval_request_id', reqid,
             'lines', (SELECT jsonb_agg(jsonb_build_object('line_key', x->>'line_key', 'line_no', o, 'po_line_id', lids[o]) ORDER BY o)
                         FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)))
           || CASE WHEN plan ? 'counted_before' THEN jsonb_build_object('counted_before', plan->'counted_before') ELSE '{}'::jsonb END;    -- 211
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.purchase_order',pid::text,h,w.actor_id,act,at,'RECORDED');
    INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state,direct_note_id)
      VALUES (pid,p_tenant,1,at,at,(plan->>'supplier_id')::uuid,(plan->>'entity_id')::uuid,code,plan->>'currency',(plan->>'total')::numeric,'ORDERED',(plan->>'evidence_id')::uuid);
    INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      SELECT lids[o],p_tenant,1,at,at,pid,o,(x->>'item_id')::uuid,x->>'description',(x->>'qty')::numeric,(x->>'uom_id')::uuid,(x->>'unit_price')::numeric
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordDirectPurchase',p_idempotency_key,h,'RECORDED',w.actor_id,root,'k138.record-direct-purchase.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'RecordDirectPurchase', 'pur.purchase_order', pid, h);
    -- the goods: C-025 itself, by the same person, with its own authority at the site, checks, stock, journals, receipt and audit row
    SELECT * INTO rec FROM api.record_receipt_evidence(p_subject, p_tenant, jsonb_build_object('po_id', pid, 'actual_at', p_request->>'bought_at', 'evidence_ids', jsonb_build_array(plan->>'evidence_id'),
        'receipt_lines', (SELECT jsonb_agg(jsonb_build_object('po_line_id', lids[o], 'qty_received', x->>'qty', 'uom_id', x->>'uom_id', 'location_id', x->>'location_id', 'condition', 'ACCEPTED')
                                                   || jsonb_strip_nulls(jsonb_build_object('lot_code', x->'lot_code', 'expiry_date', x->'expiry_date')) ORDER BY o)
                            FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o))), p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    IF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = pid AND o.state = 'RECEIVED') THEN
        RAISE EXCEPTION 'direct_purchase_not_received_whole' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT pid, rec.result_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
