-- 253 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the next sale of a drawer does not get
-- slower with every sale before it.
-- Sources: K-203 (B) (measured by C10-FLOW; ruled YES 2026-12-27), H-21.39 (6), H-21.37. H-20.3 unchanged: the rule 'the last bill is paid before the next sale' is the same rule.
-- Why: with that rule commit_order worked out what is still owed for every earlier sale of the drawer. Asking first whether a bill got less than its price is
-- one index read, and the rest is worked out only where it did. No unpaid bill is missed: what is owed is the price less what came back less what was
-- received, so it is never more than the price less what was received.
-- What it changes: api.commit_order, that one condition, by body hash (K-3). The rest is the text of 177. No refusal, right, table or result changes.
-- Order: with 252 (the row policies), which is the other half of K-203. Tests: tests/b05-shop-day-postgres.mjs SD-12, and the suites of the sale as they are.

DO $check$ BEGIN
    IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p WHERE p.oid = to_regprocedure('api.commit_order(text,uuid,jsonb,text)'))
       IS DISTINCT FROM 'b34696a81280fc5fbf48911ba1f79a113b341361004a9d6a5be3b5e237be7056' THEN
        RAISE EXCEPTION '253 expects commit_order as 177 left it' USING ERRCODE='55000'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION api.commit_order(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (order_id uuid, order_code text, gross_amount text, discount_amount text, net_amount text, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.w3_payment_writer', true); q jsonb := p_request; h char(64); sc uuid; w record; prior ops.command_receipt; mk uuid;
        shift uuid; pos jsonb; ent uuid; biz uuid; sit uuid; loc uuid; cust uuid; st com.sales_setting; psc uuid; pr com.price_rule; at timestamptz; pv uuid; cogs uuid; revn uuid; disc uuid; recv uuid; credit boolean;
        ln record; bad text; b jsonb; bs record; pt jsonb; lt jsonb; k int; n int := 0; gross numeric; net numeric; lines jsonb; jl jsonb := '[]'::jsonb; jid uuid; oi uuid; pre text; num bigint; s bigint; res jsonb;
        es text; msg text; det text; hin text; oid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$', false) THEN
        RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514'; END IF;
    IF ops._s4_uuid(q->'cash_shift_id') IS NOT TRUE THEN RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514', DETAIL='cash_shift_id'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    shift := (q->>'cash_shift_id')::uuid;
    -- authority at the site of the shift; an unknown shift is refused as authority
    PERFORM api._aud_context(p_tenant);
    SELECT x.id INTO sc FROM pay.cash_shift c JOIN iam.scope_registry x ON x.tenant_id = p_tenant AND x.site_id = c.site_id AND x.scope_kind = 'SITE' AND x.valid_to IS NULL WHERE c.tenant_id = p_tenant AND c.id = shift;
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'CommitOrder');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('CommitOrder');
    q := api._commit_order_request(q);
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: CommitOrder acts only inside a live synthetic isolation context; re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'CommitOrder', 'tenant_id', p_tenant, 'request', q));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.customer_order.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'CommitOrder',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT o.id, o.order_code, trim_scale(o.gross_amount)::text, trim_scale(o.discount_amount)::text, trim_scale(o.net_amount)::text, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.customer_order' AND a.subject_id=o.id AND a.action_key='CommitOrder'), true
          FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: SALE_MEMBER_HELD: CommitOrder r1 does not carry %; re-entry the card of that member', (SELECT string_agg(z, ', ' ORDER BY o) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, o)) USING ERRCODE='55000'; END IF;
    IF q->>'channel' <> 'COUNTER' THEN RAISE EXCEPTION 'HELD: SALE_CHANNEL_HELD: CommitOrder r1 sells over the counter only (channel COUNTER); re-entry the card of the channel' USING ERRCODE='55000'; END IF;
    IF q->>'delivery_method' <> 'HAND_OVER' THEN RAISE EXCEPTION 'HELD: SALE_DELIVERY_HELD: CommitOrder r1 hands the goods over at once (delivery_method HAND_OVER); re-entry RecordDelivery' USING ERRCODE='55000'; END IF;

    -- ---------------------------------------------------------- the settings, the price list and the drawer, each under its lock
    SELECT c.site_id, x.business_id INTO sit, biz FROM pay.cash_shift c JOIN org.site x ON x.tenant_id=p_tenant AND x.id=c.site_id WHERE c.tenant_id=p_tenant AND c.id=shift;
    st := api._sales_setting_at_work(p_tenant, biz);
    psc := api._sales_business_scope(p_tenant, biz);
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('com.price_rule:'||p_tenant::text||':'||psc::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pay.cash_custodian:'||p_tenant::text||':'||(SELECT c.custodian_id FROM pay.cash_shift c WHERE c.tenant_id=p_tenant AND c.id=shift)::text, 0));
    pos := api._cash_shift_position(p_tenant, shift); ent := (pos->>'entity_id')::uuid;
    IF pos->>'state' <> 'OPEN' THEN RAISE EXCEPTION 'sale_shift_not_open' USING ERRCODE='23514'; END IF;
    IF pos->>'currency' <> q->>'currency' THEN RAISE EXCEPTION 'sale_currency_mismatch' USING ERRCODE='23514'; END IF;
    cust := (q->>'customer_id')::uuid;
    IF NOT api._is_customer_of(p_tenant, biz, cust, clock_timestamp()) THEN RAISE EXCEPTION 'sale_customer_not_a_customer' USING ERRCODE='23514'; END IF;
    credit := st.customer_credit_allowed AND NOT api._stands_for_walk_ins(p_tenant, cust);
    -- only a bill that got less than its price can be unpaid (what came back only lowers it), so only for such a bill is the rest worked out
    IF st.walk_in_unpaid_stops_next_sale AND EXISTS (SELECT FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.cash_shift_id=shift AND NOT o.on_credit
         AND CASE WHEN o.net_amount > coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a
                                                 WHERE a.tenant_id=p_tenant AND a.open_item_id=o.open_item_id), 0) THEN api._order_unpaid(p_tenant, o.open_item_id) > 0 ELSE false END) THEN
        RAISE EXCEPTION 'sale_unpaid_before_next' USING ERRCODE='23514'; END IF;
    loc := api._sell_from(p_tenant, st.id, sit);
    cogs := api._account_role_at(p_tenant, ent, biz, 'COST_OF_GOODS', clock_timestamp());
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x));
    -- ---------------------------------------------------------- the moment of the sale: nothing below waits for another sale or setting
    at := clock_timestamp();
    IF org.site_state(p_tenant, sit, at) IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'sale_site_not_active' USING ERRCODE='23514'; END IF;
    SELECT x.site_code||'-'||to_char(api._business_day(p_tenant, biz, at), 'YYMMDD') INTO pre FROM org.site x WHERE x.tenant_id=p_tenant AND x.id=sit;
    pv := api._effect_rule(p_tenant, 'CommitOrder', at);
    IF pv IS NULL THEN RAISE EXCEPTION 'HELD: SALE_POLICY_HELD: no approval policy is in force for CommitOrder; re-entry its settings at the tenant root' USING ERRCODE='55000'; END IF;
    pr := api._price_version_at(p_tenant, psc, at);
    IF pr.id <> (q->>'price_version_id')::uuid THEN RAISE EXCEPTION 'sale_price_version_not_in_force' USING ERRCODE='23514'; END IF;
    IF pr.definition#>>'{parameters,currency}' <> q->>'currency' THEN RAISE EXCEPTION 'sale_currency_mismatch' USING ERRCODE='23514'; END IF;
    -- every line at the server's price; the first line that cannot be sold is named
    WITH l AS (SELECT o, e->>'line_key' AS line_key, (e->>'item_id')::uuid AS item_id, (e->>'uom_id')::uuid AS uom_id, (e->>'qty')::numeric AS qty, (e->>'requested_price')::numeric AS asked FROM jsonb_array_elements(q->'lines') WITH ORDINALITY y(e, o)),
         p AS (SELECT l.*, x.unit_price AS list, coalesce(l.asked, x.unit_price) AS price FROM l LEFT JOIN com.price_line x ON x.tenant_id=p_tenant AND x.price_draft_id=pr.id AND x.item_id=l.item_id AND x.uom_id=l.uom_id),
         v AS (SELECT p.*, round(p.qty*p.list, 2) AS gross, round(p.qty*p.price, 2) AS net FROM p)
    SELECT (SELECT CASE WHEN v.list IS NULL THEN 'sale_item_not_on_price_list' WHEN v.price > v.list THEN 'sale_price_above_list' WHEN (v.list-v.price)*100 > st.max_discount_percent*v.list THEN 'sale_discount_above_limit' ELSE 'sale_amount_too_small' END||'|line '||v.o
              FROM v WHERE v.list IS NULL OR v.price > v.list OR (v.list-v.price)*100 > st.max_discount_percent*v.list OR v.gross <= 0 ORDER BY v.o LIMIT 1),
           sum(v.gross), sum(v.net), jsonb_agg(jsonb_build_object('line_no', v.o, 'line_key', v.line_key, 'item_id', v.item_id, 'uom_id', v.uom_id, 'qty', v.qty, 'list', v.list, 'gross', v.gross, 'net', v.net) ORDER BY v.o)
      INTO bad, gross, net, lines FROM v;
    IF bad IS NOT NULL THEN RAISE EXCEPTION '%', split_part(bad, '|', 1) USING ERRCODE='23514', DETAIL=split_part(bad, '|', 2); END IF;
    IF gross >= 1e26 THEN RAISE EXCEPTION 'commit_order_request_invalid' USING ERRCODE='23514', DETAIL='order_lines'; END IF;
    revn := api._account_role_at(p_tenant, ent, biz, 'SALES_REVENUE', at);
    IF net > 0 THEN recv := api._account_role_at(p_tenant, ent, biz, 'CUSTOMER_RECEIVABLE', at); END IF;
    IF gross > net THEN disc := api._account_role_at(p_tenant, ent, biz, 'SALES_DISCOUNT', at); END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.customer_order',oid::text,h,w.actor_id,at,at,'RECORDED');

    -- ---------------------------------------------------------- the goods and their cost: the path of IssueStock (166), line by line
    BEGIN
        FOR ln IN SELECT * FROM jsonb_to_recordset(lines) x(line_no int, item_id uuid, uom_id uuid, qty numeric) ORDER BY line_no LOOP
            n := ln.line_no;
            IF NOT (api._item_profile_at(p_tenant, biz, ln.item_id, at)).can_sell THEN RAISE EXCEPTION 'sale_item_not_sold_here' USING ERRCODE='23514'; END IF;
            b := api._stock_base_quantity(p_tenant, ln.item_id, ln.uom_id, ln.qty, at, at);
            pt := api._issue_lot_split(p_tenant, ent, biz, ln.item_id, loc, (b->>'base_qty')::numeric, NULL, at);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, ln.item_id, sit);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            k := 0;
            FOR lt IN SELECT x FROM jsonb_array_elements(pt) WITH ORDINALITY t(x, o) ORDER BY o LOOP
                k := k + 1;
                PERFORM api._post_stock_movement(p_tenant, occ, 'com.order_line:'||n||CASE WHEN lt ? 'lot_id' THEN '.'||k ELSE '' END, pv, at,
                    jsonb_build_object('direction','ISSUE','entity_id',ent,'business_id',biz,'location_id',loc,'item_id',ln.item_id,'uom_id',b->>'base_uom_id',
                        'inventory_account_id',bs.inventory_account_id,'offset_account_id',cogs,'method_version_ref',bs.method_version_ref) || lt, NULL);
                PERFORM api._aud_context(p_tenant);
            END LOOP;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS es = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = es, MESSAGE = msg, DETAIL = 'line '||n||coalesce(': '||nullif(det, ''), ''), HINT = coalesce(hin, '');
    END;

    -- ---------------------------------------------------------- the income, what the customer owes, and the order
    IF net > 0 THEN jl := jl || jsonb_build_object('account_id',recv,'side','DEBIT','transaction_amount',trim_scale(net)::text); END IF;
    IF gross > net THEN jl := jl || jsonb_build_object('account_id',disc,'side','DEBIT','transaction_amount',trim_scale(gross-net)::text); END IF;
    jl := jl || jsonb_build_object('account_id',revn,'side','CREDIT','transaction_amount',trim_scale(gross)::text);
    jid := api._post_native_journal(p_tenant, ent, occ, 'FIN_JOURNAL', 'com.sale', pv, at,
             (SELECT jsonb_agg(e || jsonb_build_object('business_id',biz,'site_id',sit,'currency',q->>'currency','fx_rate','1') ORDER BY o) FROM jsonb_array_elements(jl) WITH ORDINALITY y(e, o)), NULL);
    PERFORM api._aud_context(p_tenant);
    IF net > 0 THEN
        oi := gen_random_uuid();
        PERFORM set_config('c10.w3_payment_writer', '1', true);
        INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
          SELECT oi,p_tenant,1,at,at,ent,cust,x.id,api._business_day(p_tenant, biz, at),x.transaction_amount,x.currency,'OPEN' FROM fin.journal_line x WHERE x.tenant_id=p_tenant AND x.journal_id=jid AND x.line_no=1;
        PERFORM set_config('c10.w3_payment_writer', coalesce(flag0, ''), true);
    END IF;
    res := jsonb_build_object('order_id', oid, 'reservation_ids', '[]'::jsonb);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'CommitOrder',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c40.commit-order.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    -- the number last: it has no gaps, so the next sale of the site waits for this one from here on
    PERFORM pg_advisory_xact_lock(hashtextextended('com.order_code:'||p_tenant::text||':'||ent::text||':'||pre, 0));
    num := coalesce((SELECT max(o.code_no) FROM com.customer_order o WHERE o.tenant_id=p_tenant AND o.entity_id=ent AND o.code_prefix=pre), 0) + 1;
    INSERT INTO com.customer_order (id,tenant_id,version,created_at,updated_at,entity_id,customer_id,order_code,price_version_ref,currency,channel,state,cash_shift_id,delivery_method,business_id,site_id,location_id,
        code_prefix,code_no,sold_at,sold_by,on_credit,gross_amount,discount_amount,net_amount,occurrence_id,journal_id,open_item_id,command_receipt_id,synthetic_marker_id)
      VALUES (oid,p_tenant,1,at,at,ent,cust,pre||'-'||num,pr.id,q->>'currency','COUNTER','COMMITTED',shift,'HAND_OVER',biz,sit,loc,pre,num,at,w.actor_id,credit,gross,gross-net,net,occ,jid,oi,rcp,mk);
    INSERT INTO com.order_line (id,tenant_id,order_id,line_no,item_id,qty,uom_id,unit_price,discount,tax,line_key,gross_amount,net_amount)
      SELECT gen_random_uuid(),p_tenant,oid,x.line_no,x.item_id,x.qty,x.uom_id,x.list,x.gross-x.net,0,x.line_key,x.gross,x.net
        FROM jsonb_to_recordset(lines) x(line_no bigint, line_key text, item_id uuid, uom_id uuid, qty numeric, list numeric, gross numeric, net numeric);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'CommitOrder', 'com.customer_order', oid, h);
    RETURN QUERY SELECT oid, pre||'-'||num, trim_scale(gross)::text, trim_scale(gross-net)::text, trim_scale(net)::text, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
