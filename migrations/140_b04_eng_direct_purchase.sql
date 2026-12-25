-- 140 (PROVISIONAL file number; the Integrator sets the final one when a train is composed; card K-138, lane L1, C10-ENGINE): RecordDirectPurchase r1,
-- goods bought at the market without an order. Center K-138, ruled 2026-12-25 under H-21.28 (H-21.33 (6)): "a receipt with a direct-purchase
-- document; second person while the setting is empty; built by C10-ENGINE after E4". The command number is for control to assign.
-- Sources: that ruling; H-21.4 (receipt without an order); 135 (the order), 136 (the note), 137 (the receipt); 056 (the MONETARY approval); H-20.3.
--
-- What it is: somebody went to the market, bought goods and brought them to one site. In ONE transaction the server writes the order that was never
-- given (state RECEIVED at once, marked by its document) and the receipt of exactly those goods. The receipt is C-025 itself (137): the same command, checks,
-- stock movements, cost layers and journals, Dr INVENTORY / Cr GOODS_RECEIVED_NOT_INVOICED. So the bill (C-026), the payment, the reversal (C-210) and
-- every read find an ordinary order and an ordinary receipt. No bill and no payment is made here: those are commands of their own.
--
-- What 140 opens, and only that:
--   * pur.purchase_order.direct_note_id: NULL for an order given before the goods came, else the document of the direct purchase; one document, one order.
--   * a second document under the pair of 136 (GOODS_RECEIPT_NOTE / GOODS_RECEIPT_INTENT, at the SITE): k138.direct-purchase-note.synthetic.r1, exactly the
--     members schema, label, note_no, supplier_id, total. It names the seller and what was paid or is owed in all. The delivery note of 136 is unchanged.
--   * api.record_direct_purchase, K-1 RecordDirectPurchase MONETARY SUPPORTED at birth (it has no Master command to be HELD under), K-5 MANDATORY.
--   * C-025 accepts such a document only for the order that was written from it, and reads the policy version of that order's own approval.
--   * private: api._direct_purchase_request, api._direct_purchase_plan. They write nothing; a screen helper may call them.
--
-- Request: supplier_id, evidence_id (the document), bought_at, lines[1..1000] of {line_key, item_id, uom_id, qty, unit_price, location_id}. Amounts are text.
--   The entity is the one the site's business belongs to on that day, the currency its base currency: nobody types them.
-- Result: result_id (the order), receipt_id, command_receipt_id, audit_seq, replayed.
--
-- Rules:
--   * SECOND PERSON: always, the 056 approval by the policy's quorum of independent people for exactly this purchase (seller, document, day, site, goods,
--     quantities, prices, places), amount = its total. The amount below which none is needed is a setting that ships empty and is not built (K-138).
--   * Every rule of the order (135) and of the receipt (137) holds, asked by their own code: supplier, item, unit, price above zero, exact at 8 places, period, accounts.
--   * The total of the lines is the total of the document. Everything bought is ACCEPTED: what was not taken was not bought.
--   * bought_at is never in the future. The seller's number (note_no) is refused a second time for the same seller and entity while that purchase stands;
--     a slip without a number gets one from the person who writes it.
--   * The order takes the goods of its own slip and no others, also after a reversal: a corrected or a further purchase is a new one with its own approval.
--   * AUTHORITY: RecordDirectPurchase at the tenant root, where a MONETARY action and its approval live, and RecordReceiptEvidence at the site (137).
--   * SUPPLIER: a party with the role 'supplier'. A general market seller per business is an ordinary party; 140 makes none.
-- Order of checks: READ COMMITTED, bound subject, shape (23514), live marker (55000), tenant ACTIVE, authority at the root, resource admission, replay
--   (another actor or payload 23505), plan, approval, writes, then C-025 with all its own checks. When any part is refused nothing is written and the
--   approval is not used up. Lock order: request key, the entity's order numbers (as 135), then the locks of 137.
-- Known limit: an account role or a period that is missing is found by C-025, so only after the approval. The approval stays valid for a second try.
-- K-3: replaces ops.goods_receipt_note_violation (136), api._goods_receipt_plan and api.record_receipt_evidence (137), each checked by hash first.
-- Renumbering: the file name and the '140' in the last section. Tests: tests/b04-eng-direct-postgres.mjs (receipt key b04_ed_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._purchase_order_plan(uuid,jsonb)') IS NULL OR to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NULL
       OR to_regprocedure('api._approved_request(uuid,uuid,text,uuid,text,text,text)') IS NULL THEN
        RAISE EXCEPTION '140 requires 135, 136 and 137' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api.record_direct_purchase(text,uuid,jsonb,text)') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key='RecordDirectPurchase') THEN
        RAISE EXCEPTION '140 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM (VALUES ('ops.goods_receipt_note_violation(bytea)','0f985cc8712bf7dcf57bce65dae5d56c1f71652a2c608255f94f7fd0a8b5f7e9'),('api._goods_receipt_plan(uuid,jsonb,timestamptz)','35e44880ede079ded1a7b3650aa532472698f5141df6915d34b7a4bb368ff47c'),
                                   ('api.record_receipt_evidence(text,uuid,jsonb,text)','da73b85d0c34d1b06393bfe849e8e53ab86deea2531292eb61b6eff5a62b3676')) v(sig, want)
                WHERE (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid = v.sig::regprocedure) IS DISTINCT FROM v.want) THEN
        RAISE EXCEPTION '140 base differs from the reviewed bodies of 136 and 137' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage: which document a direct purchase was written from
ALTER TABLE pur.purchase_order ADD COLUMN direct_note_id uuid;
ALTER TABLE pur.purchase_order ADD CONSTRAINT purchase_order_direct_note FOREIGN KEY (tenant_id, direct_note_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX purchase_order_one_direct_note ON pur.purchase_order (tenant_id, direct_note_id) WHERE direct_note_id IS NOT NULL;

-- ---------------------------------------------------------------- 2. the document: the 136 check with a second schema
CREATE OR REPLACE FUNCTION ops.goods_receipt_note_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb; direct boolean;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    direct := coalesce(d->'schema' = to_jsonb('k138.direct-purchase-note.synthetic.r1'::text), false);   -- 140: goods bought without an order
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM
       (CASE WHEN direct THEN ARRAY['label','note_no','schema','supplier_id','total'] ELSE ARRAY['label','note_no','po_id','schema'] END) THEN RETURN 'members'; END IF;
    IF NOT direct AND d->'schema' IS DISTINCT FROM to_jsonb('c25.goods-receipt-note.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF NOT coalesce(ops._s4_key(d->'note_no'), false) THEN RETURN 'note_no'; END IF;
    IF direct THEN
        IF NOT coalesce(ops._s4_uuid(d->'supplier_id'), false) THEN RETURN 'supplier_id'; END IF;
        IF jsonb_typeof(d->'total') IS DISTINCT FROM 'string' OR (d->>'total') COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,6})?$' THEN RETURN 'total'; END IF;
    ELSIF NOT coalesce(ops._s4_uuid(d->'po_id'), false) THEN RETURN 'po_id'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 3. C-025: the document of a direct purchase belongs to the order written from it
CREATE OR REPLACE FUNCTION api._goods_receipt_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; pid uuid := (q->>'po_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; o record; mrefs uuid[]; l jsonb; n int := 0; pl record; un record; cv record; pc record; pr record;
        base numeric; val numeric; x numeric; total numeric := 0; lines jsonb := '[]'::jsonb; over jsonb; inv_a uuid; grni_a uuid; accepted boolean;
        prog jsonb; content jsonb;
        E12 constant numeric := 1000000000000; U12 constant numeric := 0.000000000001; E8 constant numeric := 100000000; U8 constant numeric := 0.00000001;
BEGIN
    PERFORM api._aud_context(p_tenant);
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: RECEIPT_MEMBER_HELD: RecordReceiptEvidence r1 does not carry %; re-entry the lot, serial and inspection card (E7), or a rule for more than one note',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'receipt_date_in_future' USING ERRCODE='23514'; END IF;
    -- the note: where it was registered, which order it names
    SELECT p.scope_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sc, note FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = eid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_note_unknown' USING ERRCODE='23503'; END IF;
    -- 140: the document of a direct purchase names no order; it belongs to the one order that was written from it
    IF coalesce((note->>'po_id')::uuid, (SELECT d.id FROM pur.purchase_order d WHERE d.tenant_id = p_tenant AND d.direct_note_id = eid)) IS DISTINCT FROM pid THEN RAISE EXCEPTION 'receipt_note_names_another_order' USING ERRCODE='23514'; END IF;
    SELECT p.supplier_id, p.entity_id, p.currency, p.order_code, p.direct_note_id INTO o FROM pur.purchase_order p WHERE p.tenant_id = p_tenant AND p.id = pid;
    IF NOT FOUND THEN RAISE EXCEPTION 'receipt_po_unknown' USING ERRCODE='23503'; END IF;
    -- 140: such an order stands for one purchase that a second person approved; after a reversal the corrected purchase is a new one, and nothing more comes in here
    IF o.direct_note_id <> eid THEN RAISE EXCEPTION 'receipt_order_of_a_direct_purchase' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.receipt_evidence re WHERE re.tenant_id = p_tenant AND re.evidence_ref = eid) THEN
        RAISE EXCEPTION 'receipt_note_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (WITH same AS MATERIALIZED (
                   SELECT re.occurrence_id, 'pur.receipt_line:' || rl.line_no AS slot FROM pur.receipt_evidence re
                     JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = re.evidence_ref
                     JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id AND rl.condition = 'ACCEPTED'
                    WHERE re.tenant_id = p_tenant AND re.po_id = pid AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no')
               SELECT FROM same s JOIN inv.movement m ON m.tenant_id = p_tenant AND m.occurrence_id = s.occurrence_id AND m.movement_slot = s.slot
                WHERE NOT EXISTS (SELECT FROM inv.movement rv WHERE rv.tenant_id = p_tenant AND rv.original_movement_id = m.id)) THEN
        RAISE EXCEPTION 'receipt_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    -- the site and its business, on the day and now
    SELECT s.id, s.business_id INTO si FROM iam.scope_registry r JOIN org.site s ON s.tenant_id = r.tenant_id AND s.id = r.site_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'SITE';
    IF si.id IS NULL OR org.site_state(p_tenant, si.id, act) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, si.id, p_at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'receipt_site_not_active' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = si.business_id AND be.entity_id = o.entity_id
                     AND be.association_period @> act) THEN
        RAISE EXCEPTION 'receipt_site_not_of_order_entity' USING ERRCODE='23514'; END IF;
    accepted := EXISTS (SELECT FROM jsonb_array_elements(q->'receipt_lines') z WHERE z->>'condition' = 'ACCEPTED');
    IF accepted THEN
        mrefs := pol.stock_valuation_method(p_tenant, act);   -- K-160 (2): only definitions of the stock valuation schema
        IF mrefs IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_METHOD_HELD: no stock valuation method (family method_version_ref) is in force on the day of the receipt; re-entry a registered moving-average method definition for the tenant' USING ERRCODE='55000'; END IF;
        IF cardinality(mrefs) <> 1 THEN
            RAISE EXCEPTION 'HELD: RECEIPT_METHOD_AMBIGUOUS: more than one stock valuation method is in force on the day of the receipt and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
        inv_a := api._account_role_at(p_tenant, o.entity_id, si.business_id, 'INVENTORY', act);
        grni_a := api._account_role_at(p_tenant, o.entity_id, si.business_id, 'GOODS_RECEIVED_NOT_INVOICED', act);
    END IF;
    -- what came in before is known by its stock movements; where they cannot be seen (written under another isolation context) the order cannot be judged
    IF EXISTS (SELECT FROM pur.receipt_evidence re JOIN pur.receipt_line rl ON rl.tenant_id = p_tenant AND rl.parent_id = re.id AND rl.condition = 'ACCEPTED'
                WHERE re.tenant_id = p_tenant AND re.po_id = pid
                  AND NOT EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.occurrence_id = re.occurrence_id AND m.movement_slot = 'pur.receipt_line:' || rl.line_no)) THEN
        RAISE EXCEPTION 'HELD: RECEIPT_LEDGER_HELD: an earlier receipt of this order has no stock movement that can be read here; re-entry the isolation context it was written in' USING ERRCODE='55000'; END IF;
    SELECT jsonb_object_agg(z.po_line_id, to_jsonb(z)) INTO prog FROM api._order_progress(p_tenant, pid) z;
    FOR l IN SELECT z FROM jsonb_array_elements(q->'receipt_lines') WITH ORDINALITY t(z, ord) ORDER BY ord LOOP
        n := n + 1;
        IF NOT prog ? (l->>'po_line_id') THEN RAISE EXCEPTION 'receipt_po_line_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        SELECT * INTO pl FROM jsonb_to_record(prog->(l->>'po_line_id')) AS z(item_id uuid, uom_id uuid, base_uom_id uuid, unit_price numeric, num numeric, den numeric);
        IF NOT EXISTS (SELECT FROM org.location lo WHERE lo.tenant_id = p_tenant AND lo.id = (l->>'location_id')::uuid AND lo.site_id = si.id
                         AND lo.state = 'ACTIVE' AND lo.effective_from <= act) THEN
            RAISE EXCEPTION 'receipt_location_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        SELECT u.id, u.precision INTO un FROM mdm.unit u WHERE u.tenant_id = p_tenant AND u.id = (l->>'uom_id')::uuid;
        IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_unknown' USING ERRCODE='23503', DETAIL=n::text; END IF;
        IF scale((l->>'qty_received')::numeric) > un.precision THEN RAISE EXCEPTION 'receipt_qty_precision' USING ERRCODE='23514', DETAIL=n::text; END IF;
        SELECT * INTO cv FROM api._unit_to_base(p_tenant, pl.item_id, un.id, pl.base_uom_id, act, p_at);
        IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_without_conversion' USING ERRCODE='23514', DETAIL=n::text; END IF;
        x := (l->>'qty_received')::numeric * cv.num * E12;
        IF mod(x, cv.den) <> 0 OR div(x, cv.den) >= E12 * 100000000000000000000000000 THEN
            RAISE EXCEPTION 'receipt_conversion_inexact' USING ERRCODE='23514', DETAIL=n::text; END IF;
        base := div(x, cv.den) * U12; val := NULL;
        IF l->>'condition' = 'ACCEPTED' THEN
            SELECT z.state, z.can_buy, z.can_stock INTO pr FROM mdm.business_item_profile z WHERE z.tenant_id = p_tenant AND z.business_id = si.business_id
               AND z.item_id = pl.item_id AND z.effective_from <= act ORDER BY z.effective_from DESC, z.revision DESC LIMIT 1;
            IF NOT FOUND OR pr.state <> 'ACTIVE' OR NOT pr.can_buy THEN RAISE EXCEPTION 'receipt_item_not_bought_here' USING ERRCODE='23514', DETAIL=n::text; END IF;
            PERFORM api._item_profile_at(p_tenant, si.business_id, pl.item_id, p_at);   -- set aside since that day: refused by name (ITEM_PROFILE_SUSPENDED)
            IF NOT pr.can_stock THEN
                RAISE EXCEPTION 'HELD: RECEIPT_NOT_STOCK_HELD: this business does not keep the item as stock; goods received as equipment or expense need their own rule; re-entry the asset receipt card'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            -- the order's price is per order unit; its factor is read as the received unit's (same day, same known rows), so equal units give quantity x price
            SELECT * INTO pc FROM api._unit_to_base(p_tenant, pl.item_id, pl.uom_id, pl.base_uom_id, act, p_at);
            IF NOT FOUND THEN RAISE EXCEPTION 'receipt_unit_without_conversion' USING ERRCODE='23514', DETAIL=n::text; END IF;
            -- the price was agreed for the order unit as it was on the day of the order (a line that had no factor then is above the order, see below)
            IF pc.num * pl.den <> pc.den * pl.num THEN
                RAISE EXCEPTION 'HELD: RECEIPT_ORDER_UNIT_HELD: the unit of the order holds another quantity on the day of the receipt than when the order was given, so its price no longer says what these goods cost; re-entry a new order in the present unit'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            x := base * pl.unit_price * pc.den * E8;
            IF mod(x, pc.num) <> 0 THEN
                RAISE EXCEPTION 'HELD: RECEIPT_ROUNDING_HELD: the value of a received line is not exact at 8 places; re-entry the approved rounding rule and its account (K-141)'
                    USING ERRCODE='55000', DETAIL=n::text; END IF;
            val := div(x, pc.num) * U8; total := total + val;
        END IF;
        lines := lines || jsonb_build_array(l || jsonb_build_object('line_no', n, 'item_id', pl.item_id, 'base_uom_id', pl.base_uom_id, 'base_qty', trim_scale(base)::text,
                                                                    'value', trim_scale(val)::text));
    END LOOP;
    -- above the order: per order line, what stands plus what is accepted now, against what was ordered
    SELECT coalesce(jsonb_agg(jsonb_build_object('po_line_id', z.po_line_id, 'ordered', trim_scale(z.qty)::text, 'ordered_unit_id', z.uom_id, 'stands_base', trim_scale(z.stands)::text,
                                                 'now_base', trim_scale(w.now)::text) ORDER BY z.line_no), '[]'::jsonb) INTO over
      FROM (SELECT (t->>'po_line_id')::uuid AS po_line_id, sum((t->>'base_qty')::numeric) AS now FROM jsonb_array_elements(lines) t WHERE t->>'condition' = 'ACCEPTED' GROUP BY 1) w
      JOIN jsonb_each(prog) e ON e.key = w.po_line_id::text
      CROSS JOIN LATERAL jsonb_to_record(e.value) AS z(po_line_id uuid, line_no bigint, uom_id uuid, qty numeric, num numeric, den numeric, stands numeric)
     WHERE (z.stands + w.now) * z.den > z.qty * z.num OR z.num IS NULL;
    content := jsonb_build_object('action', 'RecordReceiptEvidence', 'contract', 'c25.record-receipt-evidence.synthetic.r1', 'tenant_id', p_tenant, 'po_id', pid,
        'evidence_id', eid, 'actual_at', q->>'actual_at', 'site_id', si.id, 'currency', o.currency, 'total', trim_scale(total)::text, 'lines', lines, 'above_order', over);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'business_id', si.business_id, 'entity_id', o.entity_id, 'order_code', o.order_code, 'note_no', note->>'note_no',
        'method_version_ref', mrefs[1], 'inventory_account_id', inv_a, 'offset_account_id', grni_a, 'effect_digest', api._payload_hash(content));
END $$;

CREATE OR REPLACE FUNCTION api.record_receipt_evidence(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; plan jsonb; act timestamptz;
        reqid uuid; e record; pv uuid; at timestamptz; pk record; ln jsonb; out jsonb; mids uuid[] := '{}'; jids uuid[] := '{}'; st text; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'record_receipt_evidence_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._goods_receipt_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordReceiptEvidence acts only inside a live synthetic isolation context (K-149 (3)); re-entry Operational Activation'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'RecordReceiptEvidence', 'tenant_id', p_tenant, 'request', q));
    -- authority at the site the note was registered at; an unknown note is refused as authority (no existence oracle)
    PERFORM api._aud_context(p_tenant);
    SELECT p.scope_id INTO sc FROM ops.artifact_provenance p WHERE p.tenant_id = p_tenant AND p.artifact_id = (q->>'evidence_id')::uuid AND p.kind = 'GOODS_RECEIPT_NOTE';
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RecordReceiptEvidence');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RecordReceiptEvidence');
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.receipt_evidence.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'RecordReceiptEvidence', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'receipt_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'pur.receipt_evidence'
               AND a.subject_id = (prior.result_projection->>'receipt_id')::uuid AND a.action_key = 'RecordReceiptEvidence'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one writer of an order's rows at a time (K-144 (9)); the clock is read after the lock and is the receipt's own time
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.invoice_match:po:' || p_tenant::text || ':' || (q->>'po_id'), 0));
    at := clock_timestamp();
    plan := api._goods_receipt_plan(p_tenant, q, at);
    PERFORM api._aud_context(p_tenant);
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF jsonb_array_length(plan->'above_order') > 0 THEN
        IF plan->>'total' COLLATE "C" !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'receipt_total_not_enforceable' USING ERRCODE='23514'; END IF;
        root := mdm._tenant_root(p_tenant);
        reqid := api._approved_request(p_tenant, root, 'RecordReceiptEvidence', w.actor_id, plan->>'total', plan->>'currency', plan->>'effect_digest');
        IF reqid IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_ABOVE_ORDER_HELD: more would be received than was ordered; re-entry an approval of exactly this receipt by another person (056 route, amount %)', plan->>'total'
                USING ERRCODE='55000', DETAIL=(SELECT string_agg(x->>'po_line_id', ',' ORDER BY o) FROM jsonb_array_elements(plan->'above_order') WITH ORDINALITY t(x, o)); END IF;
        SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'RecordReceiptEvidence', plan->>'total', plan->>'currency', plan->>'effect_digest', reqid);
        PERFORM api._aud_context(p_tenant);
        pv := e.policy_version_id;
    ELSE
        SELECT coalesce(x.policy_version_id, x.default_route_id) INTO pv FROM ops.occurrence oc
          JOIN ops.command_receipt c ON c.tenant_id = p_tenant AND c.occurrence_id = oc.id AND c.action_key IN ('AuthorizePurchase','RecordDirectPurchase')
          JOIN pol.effect_enforcement x ON x.tenant_id = p_tenant AND x.id = (c.result_projection->>'enforcement_id')::uuid
         WHERE (oc.tenant_id, oc.origin_namespace, oc.origin_id) = (p_tenant, 'pur.purchase_order', q->>'po_id');
        IF pv IS NULL THEN
            RAISE EXCEPTION 'HELD: RECEIPT_ORDER_BASIS_HELD: the order names no approval; re-entry an order given through AuthorizePurchase' USING ERRCODE='55000'; END IF;
    END IF;
    -- the engine's locks for the whole receipt, in one order (as 119): the profiles, then the pools
    FOR pk IN SELECT DISTINCT x->>'item_id' AS itm FROM jsonb_array_elements(plan->'lines') x WHERE x->>'condition' = 'ACCEPTED' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || (plan->>'business_id') || ':' || pk.itm, 0));
    END LOOP;
    FOR pk IN SELECT DISTINCT x->>'item_id' AS itm FROM jsonb_array_elements(plan->'lines') x WHERE x->>'condition' = 'ACCEPTED' ORDER BY 1 LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:' || p_tenant::text || ':' || (plan->>'entity_id') || ':' || (plan->>'business_id') || ':' || pk.itm
            || coalesce(':' || api._stock_pool_site(p_tenant, (plan->>'business_id')::uuid, pk.itm::uuid, (plan->>'site_id')::uuid)::text, ''), 0));
    END LOOP;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.receipt_evidence',rid::text,h,w.actor_id,act,at,'RECORDED');
    INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
      VALUES (rid,p_tenant,1,at,at,(plan->>'po_id')::uuid,occ,act,(plan->>'evidence_id')::uuid,'RECORDED');
    INSERT INTO pur.receipt_line (id,tenant_id,parent_id,line_no,po_line_id,qty_received,uom_id,location_id,condition,base_qty)
      SELECT gen_random_uuid(),p_tenant,rid,o,(x->>'po_line_id')::uuid,(x->>'qty_received')::numeric,(x->>'uom_id')::uuid,(x->>'location_id')::uuid,x->>'condition',(x->>'base_qty')::numeric
        FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o);
    FOR ln IN SELECT x FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o) WHERE x->>'condition' = 'ACCEPTED' ORDER BY o LOOP
        out := api._post_stock_movement(p_tenant, occ, 'pur.receipt_line:' || (ln->>'line_no'), pv, act,
                 jsonb_build_object('direction', 'RECEIPT', 'entity_id', plan->>'entity_id', 'business_id', plan->>'business_id', 'location_id', ln->>'location_id',
                    'item_id', ln->>'item_id', 'qty', ln->>'base_qty', 'uom_id', ln->>'base_uom_id', 'inventory_account_id', plan->>'inventory_account_id',
                    'offset_account_id', plan->>'offset_account_id', 'method_version_ref', plan->>'method_version_ref', 'value', ln->>'value'), NULL);
        mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
    END LOOP;
    PERFORM api._aud_context(p_tenant);
    st := api._order_state(p_tenant, (plan->>'po_id')::uuid);
    UPDATE pur.purchase_order o SET state = st, version = o.version + 1, updated_at = greatest(clock_timestamp(), o.updated_at)
     WHERE o.tenant_id = p_tenant AND o.id = (plan->>'po_id')::uuid AND o.state <> st;
    res := jsonb_build_object('receipt_id', rid, 'state', 'RECORDED', 'po_id', plan->>'po_id', 'order_state', st, 'site_id', plan->>'site_id', 'movement_ids', to_jsonb(mids),
             'journal_ids', to_jsonb(jids), 'total', plan->>'total', 'currency', plan->>'currency', 'above_order', plan->'above_order', 'effect_digest', plan->>'effect_digest',
             'policy_version_id', pv, 'approval_request_id', reqid);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RecordReceiptEvidence',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c25.record-receipt-evidence.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RecordReceiptEvidence', 'pur.receipt_evidence', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 4. the request in one canonical form (no table read)
CREATE FUNCTION api._direct_purchase_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; lines jsonb := '[]'::jsonb; t timestamptz;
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
              AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','uom_id','qty','unit_price','location_id'))
              AND jsonb_typeof(l->'line_key') = 'string' AND (l->>'line_key') COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'
              AND ops._s4_uuid(l->'item_id') AND ops._s4_uuid(l->'uom_id') AND ops._s4_uuid(l->'location_id')
              AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$'
              AND jsonb_typeof(l->'unit_price') = 'string' AND (l->>'unit_price') COLLATE "C" ~ '^(0|[1-9][0-9]{0,19})([.][0-9]{1,8})?$';
        IF NOT coalesce(ok, false) OR (l->>'qty')::numeric = 0 THEN RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
        lines := lines || jsonb_build_array(jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id', 'location_id', l->>'location_id',
                   'qty', trim_scale((l->>'qty')::numeric)::text, 'unit_price', trim_scale((l->>'unit_price')::numeric)::text));
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'record_direct_purchase_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('supplier_id', q->>'supplier_id', 'evidence_id', q->>'evidence_id', 'bought_at', api._instant(t), 'lines', lines);
END $$;

-- ---------------------------------------------------------------- 5. the plan: the purchase as it would be written at p_at, its total, its effect digest (no write)
CREATE FUNCTION api._direct_purchase_plan(p_tenant uuid, p_request jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; sup uuid := (q->>'supplier_id')::uuid; eid uuid := (q->>'evidence_id')::uuid;
        act timestamptz; note jsonb; sc uuid; si record; ent uuid; cur text; total text; op jsonb; content jsonb;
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
    IF EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.direct_note_id = eid) THEN
        RAISE EXCEPTION 'direct_purchase_note_already_used' USING ERRCODE='23505'; END IF;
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
              'lines', (SELECT jsonb_agg(x - 'location_id' ORDER BY o) FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o))));
    PERFORM api._aud_context(p_tenant);
    IF (note->>'total')::numeric <> total::numeric THEN RAISE EXCEPTION 'direct_purchase_total_differs_from_note' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pur.purchase_order o JOIN ops.evidence_artifact a ON a.tenant_id = p_tenant AND a.id = o.direct_note_id
                WHERE o.tenant_id = p_tenant AND o.entity_id = ent AND o.supplier_id = sup AND o.state <> 'ORDERED'
                  AND convert_from(a.object_bytes, 'UTF8')::jsonb->>'note_no' = note->>'note_no') THEN
        RAISE EXCEPTION 'direct_purchase_note_no_already_recorded' USING ERRCODE='23505'; END IF;
    content := jsonb_build_object('action', 'RecordDirectPurchase', 'contract', 'k138.record-direct-purchase.synthetic.r1', 'tenant_id', p_tenant, 'entity_id', ent,
        'business_id', si.business_id, 'site_id', si.id, 'supplier_id', sup, 'evidence_id', eid, 'note_no', note->>'note_no', 'bought_at', q->>'bought_at', 'currency', cur, 'total', total,
        'lines', (SELECT jsonb_agg(x || jsonb_build_object('location_id', q->'lines'->(o::int - 1)->>'location_id') ORDER BY o) FROM jsonb_array_elements(op->'lines') WITH ORDINALITY t(x, o)));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('scope_id', sc, 'effect_digest', api._payload_hash(content));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_direct_purchase_request','_direct_purchase_plan') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 6. RecordDirectPurchase r1
CREATE FUNCTION api.record_direct_purchase(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
                         FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o)));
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
        'receipt_lines', (SELECT jsonb_agg(jsonb_build_object('po_line_id', lids[o], 'qty_received', x->>'qty', 'uom_id', x->>'uom_id', 'location_id', x->>'location_id', 'condition', 'ACCEPTED') ORDER BY o)
                            FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x, o))), p_idempotency_key);
    PERFORM api._aud_context(p_tenant);
    IF NOT EXISTS (SELECT FROM pur.purchase_order o WHERE o.tenant_id = p_tenant AND o.id = pid AND o.state = 'RECEIVED') THEN
        RAISE EXCEPTION 'direct_purchase_not_received_whole' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT pid, rec.result_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.record_direct_purchase(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.record_direct_purchase(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.record_direct_purchase(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 7. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('RecordDirectPurchase','MONETARY','record_direct_purchase','140','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('RecordDirectPurchase','MANDATORY','{record_direct_purchase}','140',
     'K-138 RecordDirectPurchase r1: synthetic-only market purchase without an order, the order and its receipt in one transaction, with the 056 effect approval');
