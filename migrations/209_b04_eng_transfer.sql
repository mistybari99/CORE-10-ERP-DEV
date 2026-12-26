-- 209 (PROVISIONAL file number; the final number is set on issue #113 at the train; card W-03, lane L1, C10-ENGINE): goods go from one place of a business to
-- another. C-029 DispatchStock r1, C-030 ConfirmReceipt r1, and SettleTransfer r1 for what did not arrive.
-- Sources: Center H-21.39 (1) (W-03), K-148 (a transfer carries its value), K-141 (b), K-152, K-153, K-158, K-171 (2), K-183 (9); H-20.3, H-21.2 (a), H-21.34;
--   BP_Command_Fields C-029, C-030; 089, 116, 159, 166, 200, 206. The readings this card needed are in the Center row named in its pull request.
--
-- WHAT IT IS. Goods leave a shelf and their value waits on the account GOODS_IN_TRANSIT until somebody at the other end says what arrived. Send 10, receive 8:
--   2 are still on the way, under that shipment, until a second person agrees that they arrived later, came back, or are lost. Nothing disappears by itself.
--   C-029 {transfer_id, from_location_id, to_location_id, lines [{line_key, item_id, qty, uom_id, lot_id}], dispatched_at, evidence_ids [one sheet TRANSFER_OUT]}:
--     Dr GOODS_IN_TRANSIT / Cr the inventory account, at the sending pool's average, one movement and one journal for every lot part, first expiry first out.
--   C-030 {transfer_id, received_lines [{line_key, source_line_id, item_id, qty, uom_id}], received_at, evidence_ids [one sheet TRANSFER_IN]}: Dr inventory /
--     Cr GOODS_IN_TRANSIT at the receiving place with the value the goods left with, in proportion; the last part takes the rest to the last digit. No profit arises.
--   SettleTransfer {transfer_id, settlement_kind, lines [as C-030], reason, actual_at, evidence_ids [one sheet TRANSFER_SETTLE]}:
--     RECEIVED_LATER as C-030; RETURNED back to the place and the lot they left; LOST Dr STOCK_WASTE / Cr GOODS_IN_TRANSIT at the sending site.
-- BOOKS OF A SITE. The value on the way stands at the sending site. When goods arrive at another site one more journal moves it there (Dr GOODS_IN_TRANSIT of the
--   receiving site / Cr of the sending site), so that account comes back to zero at each site and not only for the business.
-- WHAT DECIDES.
--   * AUTHORITY at the site: the sending one for C-029, RETURNED and LOST, the receiving one for C-030 and RECEIVED_LATER. An unknown place or shipment reads as
--     missing authority.
--   * PEOPLE: whoever sent a shipment does not confirm it. A settlement needs another person's approval of exactly this entry (056 route at the workspace root; the
--     approved amount is a ceiling), and that person neither sent nor received the shipment.
--   * ONCE: a shipment is confirmed once, also when little of it came; everything later is a settlement. Never more than is still on the way.
--   * transfer_id is made by the client: the same shipment is never sent twice, also not under another request key.
--   * TIME: nothing in the future; nothing arrives or is settled before it was sent, nor later than received before the receipt. Goods that would enter a stock with
--     a date before a settled count of it are held by the engine, as goods that leave it (206).
--   * Goods of an item set aside meanwhile may still arrive or come back; sending them is refused.
-- NOT HERE, refused by name: another business (QG-006, K-141 (b)) or legal entity, serial numbers, a reservation (source_line_id of a dispatch), more than one sheet.
--   Taking a shipment back is the settlement RETURNED; ReverseStockMovement (123) does not touch these movements. Never mixed with a supplier's receipt (C-025).
-- READ: api.stock_transfers, for the Owner and for whoever may send, confirm or settle at that site. It shows no money.
-- Synthetic only. Lock order: request key, the shipment, the sheet number, account roles (shared), the profiles, the pools.
-- K-3: replaces ops.stock_sheet_schema, ops.stock_sheet_violation, api.set_account_role (200) and api._post_stock_movement (206), each checked by hash; the
--   tables inv.transfer and inv.transfer_line (089) lose their CHECK (false) and get the columns they lacked. New: inv.transfer_event, inv.transfer_event_line.
-- Renumbering: the file name and the '209' in the registry rows. Tests: tests/b04-eng-transfer-postgres.mjs (receipt key b04_tf_postgres).

DO $check$ DECLARE f record; BEGIN
    IF to_regprocedure('api._production_policy(uuid,text,timestamptz)') IS NULL OR to_regprocedure('api._value_share(numeric,numeric,numeric)') IS NULL
       OR to_regprocedure('api._approved_ceiling(uuid,uuid,text,uuid,text,text)') IS NULL OR to_regprocedure('pol.stock_valuation_method(uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '209 requires 133, 159, 166 and 200' USING ERRCODE='55000'; END IF;
    IF to_regclass('inv.transfer_event') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key = 'SettleTransfer') OR EXISTS (SELECT FROM inv.transfer) THEN
        RAISE EXCEPTION '209 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('ops.stock_sheet_schema()', '4ebec19d02d10ad3cfa9edfcf9f948ab2b4e8b374184a4872beb905c257136d7'),
        ('ops.stock_sheet_violation(bytea)', '0b34a5a38eb1069dd2fbbe8a257ec73a1c20a924c539957a86bdb3148907eeca'),
        ('api.set_account_role(text,uuid,jsonb,text)', '8e446a28e9419643714476268e574c43460c43da4a8bf00b22925f95e392f009'),
        ('api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)', '5f50dd70b1ba718e24ad4a5934ac5fb8c9b7e622f280d5974bcc2fb9e5bce91f')
        ) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '209 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
    IF (SELECT array_agg(DISTINCT m[1] ORDER BY m[1]) FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([A-Z_]+)''', 'g') m
         WHERE c.conrelid='fin.account_role_assignment'::regclass AND c.conname='ara_role_known') IS DISTINCT FROM
       ARRAY['CASH_ON_HAND','CASH_OVER_SHORT','COST_OF_GOODS','CUSTOMER_ADVANCE','CUSTOMER_RECEIVABLE','GOODS_RECEIVED_NOT_INVOICED','INVENTORY','OPENING_EQUITY','OWNER_SUSPENSE','SALES_DISCOUNT','SALES_REVENUE','STOCK_COUNT_DIFFERENCE','STOCK_WASTE','SUPPLIER_ADVANCE','SUPPLIER_PAYABLE','WORK_IN_PROGRESS'] THEN
        RAISE EXCEPTION '209 knows other account roles than the ones it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. three more kinds of stock sheet
CREATE OR REPLACE FUNCTION ops.stock_sheet_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','e5.stock-sheet.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY sheet of a stock issue, a waste, a count, a corrected lot date, a step of a work order, a transformation or a transfer (Center K-152 (3))',
        'kind','STOCK_SHEET','subject_kind','STOCK_SHEET_INTENT','intent_kind','STOCK_SHEET','target_key','stock_sheet',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterStockSheetEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, sheet_no, sheet_kind}; sha256(bytes) = expected_content_hash = intent target_digest',
        'sheet_kinds',jsonb_build_array('ISSUE','WASTE','COUNT','LOT_DATE','INPUT_USE','INPUT_RETURN','YIELD','TRANSFORM','TRANSFER_OUT','TRANSFER_IN','TRANSFER_SETTLE'),'one_artifact_per_intent',true,'synthetic_context_required',true)
$$;
CREATE OR REPLACE FUNCTION ops.stock_sheet_violation(p_body bytea) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE t text; j json; d jsonb;
BEGIN
    IF p_body IS NULL OR octet_length(p_body) NOT BETWEEN 1 AND 65536 THEN RETURN 'size'; END IF;
    BEGIN t := convert_from(p_body, 'UTF8'); j := t::json; d := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'not_json'; END;
    IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN 'not_object'; END IF;
    IF EXISTS (SELECT FROM json_object_keys(j) x GROUP BY x HAVING count(*) > 1) THEN RETURN 'duplicate_member'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(d) x) IS DISTINCT FROM ARRAY['label','schema','sheet_kind','sheet_no'] THEN RETURN 'members'; END IF;
    IF d->'schema' IS DISTINCT FROM to_jsonb('e5.stock-sheet.synthetic.r1'::text) THEN RETURN 'schema'; END IF;
    IF jsonb_typeof(d->'label') IS DISTINCT FROM 'string' OR char_length(d->>'label') NOT BETWEEN 1 AND 200 THEN RETURN 'label'; END IF;
    IF NOT coalesce(ops._s4_key(d->'sheet_no'), false) THEN RETURN 'sheet_no'; END IF;
    IF jsonb_typeof(d->'sheet_kind') IS DISTINCT FROM 'string' OR d->>'sheet_kind' NOT IN ('ISSUE','WASTE','COUNT','LOT_DATE','INPUT_USE','INPUT_RETURN','YIELD','TRANSFORM','TRANSFER_OUT','TRANSFER_IN','TRANSFER_SETTLE') THEN RETURN 'sheet_kind'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. the account role GOODS_IN_TRANSIT: an ASSET with an account of its own
ALTER TABLE fin.account_role_assignment DROP CONSTRAINT ara_role_known;
ALTER TABLE fin.account_role_assignment ADD CONSTRAINT ara_role_known CHECK (role_key IN ('INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE',
        'STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE','SUPPLIER_ADVANCE','CASH_OVER_SHORT','CASH_ON_HAND','OWNER_SUSPENSE','SALES_REVENUE','SALES_DISCOUNT','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE','WORK_IN_PROGRESS','GOODS_IN_TRANSIT'));
CREATE OR REPLACE FUNCTION api.set_account_role(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        own text[] := ARRAY['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY','CASH_ON_HAND','OWNER_SUSPENSE','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE','WORK_IN_PROGRESS','GOODS_IN_TRANSIT'];
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; escope uuid; ent uuid; biz uuid; rk text; acct uuid;
        kinds text[]; acc record; ef timestamptz; at timestamptz; exp bigint; prev fin.account_role_assignment; mk uuid; s bigint; res jsonb;
        aid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); d pol.review_decision; r pol.action_request; rv uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    ent := (q->>'entity_id')::uuid;
    -- the entity's current ENTITY scope with a current chain; an unknown or foreign entity is refused as authority (no oracle)
    SELECT r.id INTO escope FROM iam.scope_registry r
     WHERE r.tenant_id=p_tenant AND r.scope_kind='ENTITY' AND r.entity_id=ent
       AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)
       AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, r.id));
    IF escope IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, escope, 'SetAccountRole');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SetAccountRole');
    -- fields (23514); an absent and a null business_id are one request, account_id must be said, also when it is null
    ok := NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('entity_id','business_id','role_key','account_id','expected_revision','effective_from','review_id'))
          AND (NOT q ? 'business_id' OR jsonb_typeof(q->'business_id') = 'null' OR (jsonb_typeof(q->'business_id') = 'string' AND (q->>'business_id') COLLATE "C" ~ uu))
          AND (NOT q ? 'review_id' OR jsonb_typeof(q->'review_id') = 'null' OR (jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'role_key') = 'string'
          AND q ? 'account_id' AND (jsonb_typeof(q->'account_id') = 'null' OR (jsonb_typeof(q->'account_id') = 'string' AND (q->>'account_id') COLLATE "C" ~ uu))
          AND jsonb_typeof(q->'expected_revision') = 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$'
          AND jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ iso;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN ef := NULL; END;
    IF ef IS NULL OR NOT isfinite(ef) THEN RAISE EXCEPTION 'account_role_request_invalid' USING ERRCODE='23514'; END IF;
    biz := (q->>'business_id')::uuid; rk := q->>'role_key'; acct := (q->>'account_id')::uuid; exp := (q->>'expected_revision')::bigint;
    rv := (q->>'review_id')::uuid;
    kinds := CASE WHEN rk IN ('INVENTORY','SUPPLIER_ADVANCE','CASH_ON_HAND','CUSTOMER_RECEIVABLE','WORK_IN_PROGRESS','GOODS_IN_TRANSIT') THEN ARRAY['ASSET'] WHEN rk IN ('GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OWNER_SUSPENSE','CUSTOMER_ADVANCE') THEN ARRAY['LIABILITY']
                  WHEN rk = 'OPENING_EQUITY' THEN ARRAY['EQUITY'] WHEN rk IN ('COST_OF_GOODS','STOCK_WASTE','STOCK_COUNT_DIFFERENCE') THEN ARRAY['EXPENSE']
                  WHEN rk IN ('CASH_OVER_SHORT','SALES_DISCOUNT') THEN ARRAY['EXPENSE','INCOME'] WHEN rk = 'SALES_REVENUE' THEN ARRAY['INCOME'] END;
    IF kinds IS NULL THEN RAISE EXCEPTION 'account_role_unknown' USING ERRCODE='23514'; END IF;
    IF acct IS NULL AND biz IS NULL THEN RAISE EXCEPTION 'account_role_default_needs_account' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','SetAccountRole','tenant_id',p_tenant,'entity_id',ent,'business_id',biz,'role_key',rk,'account_id',acct,
            'expected_revision',exp,'effective_from',api._instant(ef)) || CASE WHEN rv IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('review_id',rv) END);
    IF rv IS NOT NULL THEN
        SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id = p_tenant AND x.id = rv;
        SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id = p_tenant AND x.id = d.request_id AND x.action_key = 'SetAccountRole'
           AND x.scope_id IN (SELECT c.scope_id FROM iam.scope_chain(p_tenant, escope) c);
        IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'account_role_review_unknown' USING ERRCODE='23503'; END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'SetAccountRole',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF coalesce(prior.result_projection->>'request_hash', prior.payload_hash::text) <> h::text THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='fin.account_role_assignment' AND a.subject_id=x.id
                AND a.action_key='SetAccountRole'), true
          FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF rv IS NOT NULL THEN
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: account roles are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    -- one writer at a time per entity (the own-account rule reads every role of it); the clock is read after the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.account_role:'||p_tenant::text||':'||ent::text, 0));
    at := clock_timestamp();
    SELECT x.* INTO prev FROM fin.account_role_assignment x
     WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NOT DISTINCT FROM biz AND x.role_key=rk ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> exp THEN RAISE EXCEPTION 'account_role_revision_conflict' USING ERRCODE='23514'; END IF;
    IF ef > at + interval '366 days' OR ef < at - (CASE WHEN prev.id IS NULL AND biz IS NULL THEN interval '5 seconds' ELSE interval '0' END) THEN
        RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    IF prev.id IS NOT NULL AND ef <= prev.effective_from THEN RAISE EXCEPTION 'effective_time_not_after_previous_revision' USING ERRCODE='23514'; END IF;
    IF biz IS NOT NULL AND NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id=p_tenant AND be.business_id=biz AND be.entity_id=ent
                                       AND be.association_period @> ef) THEN
        RAISE EXCEPTION 'account_role_business_not_of_entity' USING ERRCODE='23514'; END IF;
    IF acct IS NULL THEN
        IF prev.account_id IS NULL THEN RAISE EXCEPTION 'account_role_nothing_to_clear' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT a.id, a.account_kind, a.currency, a.state, e.base_currency INTO acc FROM fin.account a
          JOIN org.legal_entity e ON e.tenant_id=a.tenant_id AND e.id=a.entity_id
         WHERE a.tenant_id=p_tenant AND a.id=acct AND a.entity_id=ent;
        IF acc.id IS NULL THEN RAISE EXCEPTION 'account_unknown' USING ERRCODE='23503'; END IF;
        IF acc.state <> 'ACTIVE' THEN RAISE EXCEPTION 'account_role_account_not_active' USING ERRCODE='23514'; END IF;
        IF acc.account_kind <> ALL (kinds) THEN RAISE EXCEPTION 'account_role_account_kind' USING ERRCODE='23514', DETAIL=array_to_string(kinds, ','); END IF;
        IF acc.currency IS NOT NULL AND acc.currency <> acc.base_currency THEN RAISE EXCEPTION 'account_role_account_currency' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT FROM fin.account_role_assignment x WHERE x.tenant_id=p_tenant AND x.account_id=acct AND x.role_key<>rk
                   AND (rk = ANY (own) OR x.role_key = ANY (own))) THEN
            RAISE EXCEPTION 'account_role_account_has_another_role' USING ERRCODE='23514'; END IF;
    END IF;
    -- a change of what is already there needs another person (asked last, so that a wrong request is not sent to a reviewer first)
    IF rv IS NULL AND (prev.id IS NOT NULL OR (biz IS NOT NULL AND EXISTS (SELECT FROM fin.account_role_assignment x
        WHERE x.tenant_id=p_tenant AND x.entity_id=ent AND x.business_id IS NULL AND x.role_key=rk))) THEN
        RAISE EXCEPTION 'HELD: ACCOUNT_ROLE_CHANGE_NEEDS_REVIEW: this role already has an account here; re-entry the same request reviewed by another person (review_id)'
            USING ERRCODE='55000', DETAIL=rk; END IF;
    res := jsonb_build_object('assignment_id', aid, 'revision', exp + 1);
    IF rv IS NOT NULL THEN   -- the adoption: the requester only, exactly the approved payload, once; it writes the receipt
        SELECT x.target_receipt_id INTO rcp FROM api._adopt_request(p_subject, p_tenant, r.id, 'SetAccountRole', r.version, r.payload_hash::text,
            api._payload_hash(q - 'review_id')::text, ARRAY[aid], res || jsonb_build_object('request_hash', h), p_idempotency_key) x;
        occ := NULL;
    ELSE
        INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'fin.account_role_assignment',aid::text,h,w.actor_id,at,at,'RECORDED');
        INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
            contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
          VALUES (rcp,p_tenant,1,at,at,occ,'SetAccountRole',p_idempotency_key,h,'RECORDED',w.actor_id,escope,'k149-account-role.synthetic.r1',
            gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    END IF;
    INSERT INTO fin.account_role_assignment (id,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision,effective_from,
        predecessor_id,command_receipt_id,synthetic_marker_id)
      VALUES (aid,p_tenant,1,at,at,ent,biz,rk,acct,exp+1,ef,prev.id,rcp,mk);
    s := api._append_audit(p_tenant, escope, w.actor_id, occ, 'SetAccountRole', 'fin.account_role_assignment', aid, h);
    RETURN QUERY SELECT aid, exp + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 3. the engine: goods that arrive or come back from the way (two lines)
CREATE OR REPLACE FUNCTION api._post_stock_movement(p_tenant uuid, p_occurrence uuid, p_slot text, p_policy_version uuid, p_occurred_at timestamptz,
                                         p_request jsonb, p_original_movement uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e2_stock_engine', true);
        uuid_re constant text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
        mk uuid; r jsonb := p_request; dir text; ent uuid; biz uuid; loc uuid; itm uuid; uom uuid; inv_acct uuid; off_acct uuid; mref uuid;
        q numeric; qs numeric; val numeric; cur text; siteid uuid; prof mdm.business_item_profile; cv record; x numeric; d numeric;
        old record; orig record; acct uuid; mid uuid := gen_random_uuid(); lid uuid := gen_random_uuid(); jid uuid; at timestamptz;
        oh_q numeric; oh_v numeric; at_q numeric; last_at timestamptz; n_mv bigint; n_cl bigint;
        accts uuid[]; last_mv uuid; last_mvat timestamptz; pool_acct uuid; ojid uuid; psite uuid;
        digest char(64); known boolean; in_force boolean; pool_mref uuid; lot uuid; trk record;
BEGIN
    IF p_tenant IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
       OR p_slot IS NULL OR p_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,120}$' OR (p_request IS NULL) = (p_original_movement IS NULL) THEN
        RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_request IS NOT NULL THEN
        IF jsonb_typeof(r) <> 'object' OR r->>'direction' IS NULL OR r->>'direction' NOT IN ('RECEIPT','ISSUE')
           OR coalesce(r->>'entity_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'business_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'location_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'item_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'uom_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'inventory_account_id', '') COLLATE "C" !~ uuid_re
           OR coalesce(r->>'offset_account_id', '') COLLATE "C" !~ uuid_re OR coalesce(r->>'method_version_ref', '') COLLATE "C" !~ uuid_re
           OR jsonb_typeof(r->'qty') IS DISTINCT FROM 'string' OR (r->>'qty') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$'
           OR (r->>'direction' = 'RECEIPT' AND (jsonb_typeof(r->'value') IS DISTINCT FROM 'string' OR (r->>'value') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,8})?$'))
           OR (r->>'direction' = 'ISSUE' AND r ? 'value')
           OR (r ? 'lot_id' AND coalesce(r->>'lot_id', '') COLLATE "C" !~ uuid_re)
           OR EXISTS (SELECT FROM jsonb_object_keys(r) k WHERE k NOT IN ('direction','entity_id','business_id','location_id','item_id','qty','uom_id',
                      'inventory_account_id','offset_account_id','method_version_ref','value','lot_id')) THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
        dir := r->>'direction'; ent := (r->>'entity_id')::uuid; biz := (r->>'business_id')::uuid; loc := (r->>'location_id')::uuid;
        itm := (r->>'item_id')::uuid; uom := (r->>'uom_id')::uuid; inv_acct := (r->>'inventory_account_id')::uuid;
        off_acct := (r->>'offset_account_id')::uuid; mref := (r->>'method_version_ref')::uuid; q := (r->>'qty')::numeric;
        lot := (r->>'lot_id')::uuid;
        IF q <= 0 OR (dir = 'RECEIPT' AND (r->>'value')::numeric <= 0) OR inv_acct = off_acct THEN
            RAISE EXCEPTION 'stock_request_invalid' USING ERRCODE='23514'; END IF;
    END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: STOCK_NOT_ADMITTED: the native stock engine moves stock only inside a live synthetic isolation context (H-21.2, H-20.3)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    -- lock order, always: the effect slot, then the item's profile (shared), then the valuation pool
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.movement:'||p_tenant::text||':'||p_occurrence::text||':'||p_slot, 0));

    -- ---------------------------------------------------------- idempotent replay on the effect slot, before any master-data check
    -- K-143 (a): the canonical request as it was entered (decimals trimmed, uuids and instants normalized) is stored as a digest with the
    -- movement; a retry is that request or it is refused. Nothing is converted or derived again, so no conversion or clock can change it.
    digest := api._payload_hash(jsonb_build_object('contract', 'e2.stock-request.v1', 'policy_version_id', p_policy_version,
        'occurred_at', api._instant(p_occurred_at), 'reversal_of', p_original_movement,
        'request', CASE WHEN p_request IS NOT NULL THEN jsonb_build_object('direction', dir, 'entity_id', ent, 'business_id', biz, 'location_id', loc,
            'item_id', itm, 'qty', trim_scale(q)::text, 'uom_id', uom, 'inventory_account_id', inv_acct, 'offset_account_id', off_acct,
            'method_version_ref', mref, 'value', CASE WHEN dir = 'RECEIPT' THEN trim_scale((r->>'value')::numeric)::text END)
            || CASE WHEN lot IS NOT NULL THEN jsonb_build_object('lot_id', lot) ELSE '{}'::jsonb END END));
    SELECT m.id, m.qty, m.uom_id, m.request_digest, a.id AS acct, a.title_entity_id, c.id AS layer, c.base_value INTO old
      FROM inv.movement m
      JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
      JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
     WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND m.movement_slot = p_slot;
    IF FOUND THEN
        IF old.request_digest <> digest THEN RAISE EXCEPTION 'stock_effect_slot_conflict' USING ERRCODE='23505'; END IF;
        SELECT j.id INTO jid FROM fin.journal j
         WHERE j.tenant_id = p_tenant AND j.entity_id = old.title_entity_id AND j.occurrence_id = p_occurrence AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||p_slot;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN jsonb_build_object('movement_id', old.id, 'journal_id', jid, 'cost_layer_id', old.layer, 'stock_account_id', old.acct,
                                  'qty', trim_scale(old.qty)::text, 'stock_uom_id', old.uom_id, 'value', trim_scale(old.base_value)::text, 'replayed', true);
    END IF;

    -- ---------------------------------------------------------- the basis: given, or mirrored from the original movement
    IF p_original_movement IS NOT NULL THEN
        SELECT m.id, m.from_account_id, m.to_account_id, m.qty, m.uom_id, m.original_movement_id, m.occurrence_id, m.movement_slot, m.occurred_at,
               a.location_id, a.title_entity_id, a.item_id, a.lot_id, c.base_value, c.method_version_ref, s.business_id
          INTO orig
          FROM inv.movement m
          JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
          JOIN fin.cost_layer c ON c.tenant_id = m.tenant_id AND c.movement_id = m.id
          JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
          JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE m.tenant_id = p_tenant AND m.id = p_original_movement;
        IF NOT FOUND THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        IF orig.original_movement_id IS NOT NULL THEN RAISE EXCEPTION 'stock_reversal_of_reversal' USING ERRCODE='23514'; END IF;
        IF p_occurred_at < orig.occurred_at THEN RAISE EXCEPTION 'stock_reversal_before_original' USING ERRCODE='23514'; END IF;
        dir := CASE WHEN orig.to_account_id IS NOT NULL THEN 'ISSUE' ELSE 'RECEIPT' END;   -- the reversal moves the other way
        ent := orig.title_entity_id; biz := orig.business_id; loc := orig.location_id; itm := orig.item_id; uom := orig.uom_id;
        lot := orig.lot_id;                                                    -- the same goods, so the same lot (166)
        qs := orig.qty; val := orig.base_value; mref := orig.method_version_ref;
        SELECT j.id INTO ojid FROM fin.journal j WHERE j.tenant_id = p_tenant AND j.entity_id = ent AND j.occurrence_id = orig.occurrence_id
           AND j.effect_kind = 'FIN_JOURNAL' AND j.effect_slot = 'inv.movement:'||orig.movement_slot;
        IF ojid IS NULL THEN RAISE EXCEPTION 'stock_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        SELECT x.account_id INTO inv_acct FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = ojid
           AND CASE WHEN dir = 'ISSUE' THEN x.debit_base ELSE x.credit_base END > 0 LIMIT 1;        -- the original's inventory account
        SELECT l.site_id INTO siteid FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = loc;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
    ELSE
        -- business and site through the location; the business linked to the title entity at occurred_at
        SELECT l.site_id, s.business_id INTO cv FROM org.location l JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE l.tenant_id = p_tenant AND l.id = loc;
        IF NOT FOUND OR cv.business_id <> biz THEN RAISE EXCEPTION 'stock_location_not_of_business' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM org.business_entity be WHERE be.tenant_id = p_tenant AND be.business_id = biz AND be.entity_id = ent
                       AND be.association_period @> p_occurred_at)
           OR NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent AND e.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_business_not_of_entity' USING ERRCODE='23514'; END IF;
        IF NOT EXISTS (SELECT FROM mdm.item i WHERE i.tenant_id = p_tenant AND i.id = itm) THEN
            RAISE EXCEPTION 'stock_item_unknown' USING ERRCODE='23514'; END IF;
        siteid := cv.site_id;
        -- the profile lock before the pool lock, always (118): the cost scope cannot change while a movement of this business and item runs
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:'||p_tenant::text||':'||biz::text||':'||itm::text, 0));
        -- 194 (K-171 (2)): goods of an item set aside may still leave as waste and be corrected after a count, both with another person's approval
        prof := api._stock_profile_at(p_tenant, biz, itm, p_occurred_at, p_slot = 'inv.disposition' OR starts_with(p_slot, 'inv.count_discrepancy:')
                                       OR starts_with(p_slot, 'inv.transfer_event_line:'));       -- 209: goods that were on the way may still arrive or come back
        IF NOT prof.can_stock THEN RAISE EXCEPTION 'stock_item_not_stockable' USING ERRCODE='23514'; END IF;
        -- 166: how the item is tracked is, like its cost scope, a property of all its stock here, so the newest revision decides
        SELECT * INTO trk FROM api._stock_tracking(p_tenant, biz, itm);
        IF trk.tracking_mode = 'LOT' THEN
            IF lot IS NULL THEN
                RAISE EXCEPTION 'HELD: STOCK_LOT_REQUIRED: this business keeps the item by lot and the movement names none; re-entry the lot member of that command' USING ERRCODE='55000'; END IF;
            IF NOT EXISTS (SELECT FROM inv.stock_lot g WHERE g.tenant_id = p_tenant AND g.id = lot AND g.item_id = itm) THEN
                RAISE EXCEPTION 'stock_lot_unknown' USING ERRCODE='23503'; END IF;
        ELSIF lot IS NOT NULL THEN RAISE EXCEPTION 'stock_lot_not_tracked' USING ERRCODE='23514'; END IF;
        IF prof.valuation_method <> 'MOVING_AVERAGE' THEN
            RAISE EXCEPTION 'HELD: STOCK_VALUATION_HELD: only the approved moving average is built (Q-077)' USING ERRCODE='55000'; END IF;
        -- decided under the pool lock below: a pool that holds units goes on with its own version after that version's end
        SELECT true, rd.effective_to IS NULL OR rd.effective_to > p_occurred_at INTO known, in_force FROM pol.registered_definition rd
         WHERE rd.tenant_id = p_tenant AND rd.id = mref AND rd.family_key = 'method_version_ref' AND rd.effective_from <= p_occurred_at;
        IF NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = inv_acct AND a.entity_id = ent AND a.state = 'ACTIVE'
                       AND a.account_kind = 'ASSET')
           OR NOT EXISTS (SELECT FROM fin.account a WHERE a.tenant_id = p_tenant AND a.id = off_acct AND a.entity_id = ent AND a.state = 'ACTIVE') THEN
            RAISE EXCEPTION 'stock_account_invalid' USING ERRCODE='23514'; END IF;
        IF dir = 'RECEIPT' THEN val := (r->>'value')::numeric; END IF;
    END IF;

    -- ---------------------------------------------------------- the valuation pool, under its lock
    -- K-147 / K-148: one pool per site (default), or one pool for the business when the item's profile in this business says so
    psite := api._stock_pool_site(p_tenant, biz, itm, siteid);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.pool:'||p_tenant::text||':'||ent::text||':'||biz::text||':'||itm::text||coalesce(':'||psite::text, ''), 0));
    -- a movement and its reversal always share one pool, so the pool lock alone decides which of two reversals is first
    IF p_original_movement IS NOT NULL
       AND EXISTS (SELECT FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.original_movement_id = p_original_movement) THEN
        RAISE EXCEPTION 'stock_movement_already_reversed' USING ERRCODE='23505'; END IF;
    -- the pool's stock accounts (every location of the business), and the one physically here, which an outbound movement may never exceed
    SELECT coalesce(array_agg(a.id), '{}') INTO accts
      FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = a.tenant_id AND l.id = a.location_id
      JOIN org.site s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = ent AND a.item_id = itm AND s.business_id = biz AND (psite IS NULL OR s.id = psite);
    SELECT a.id INTO acct FROM inv.stock_account a
     WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
       AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    -- quantity and value of the pool, and the quantity at this location, in one read over the movements of those accounts only. last_at, the
    -- latest business date the pool holds, leaves out a movement and its reversal when both stand in one fiscal period: together they moved
    -- nothing in any period, so a movement dated by mistake into a later period no longer holds the pool once it is reversed there. A pair
    -- across two periods counts: each period's end carries one half of it
    WITH mv AS (SELECT i.id, i.qty, i.occurred_at, i.created_at, i.original_movement_id, i.to_account_id AS account_id, true AS inbound
                  FROM inv.movement i WHERE i.tenant_id = p_tenant AND i.to_account_id = ANY (accts)
                UNION ALL
                SELECT o.id, o.qty, o.occurred_at, o.created_at, o.original_movement_id, o.from_account_id, false
                  FROM inv.movement o WHERE o.tenant_id = p_tenant AND o.from_account_id = ANY (accts))
    SELECT count(*), count(c.id), coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END), 0),
           coalesce(sum(CASE WHEN m.inbound THEN c.base_value ELSE -c.base_value END), 0),
           max(m.occurred_at) FILTER (WHERE coalesce(rv.id, og.id) IS NULL OR NOT EXISTS (
               SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
                  AND (m.occurred_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on
                  AND (coalesce(rv.occurred_at, og.occurred_at) AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on)),
           coalesce(sum(CASE WHEN m.inbound THEN m.qty ELSE -m.qty END) FILTER (WHERE m.account_id = acct), 0),
           (array_agg(m.id ORDER BY m.created_at DESC))[1], max(m.created_at), (array_agg(c.method_version_ref ORDER BY m.created_at DESC))[1]
      INTO n_mv, n_cl, oh_q, oh_v, last_at, at_q, last_mv, last_mvat, pool_mref
      FROM mv m
      LEFT JOIN mv rv ON rv.original_movement_id = m.id
      LEFT JOIN mv og ON og.id = m.original_movement_id
      LEFT JOIN fin.cost_layer c ON c.tenant_id = p_tenant AND c.movement_id = m.id;
    -- the movement's own time, always after the pool's latest movement (also when the server clock steps back): created_at is the valuation order
    at := greatest(clock_timestamp(), last_mvat + interval '1 microsecond');
    -- exact conversion into the stock unit, among the conversions published up to that time: a replay reads the same ones
    IF p_request IS NOT NULL THEN
        IF uom = prof.stock_uom_id THEN qs := q;
        ELSE
            SELECT c.numerator, c.denominator INTO cv FROM mdm.conversion c
             WHERE c.tenant_id = p_tenant AND c.from_uom_id = uom AND c.to_uom_id = prof.stock_uom_id AND (c.item_id = itm OR c.item_id IS NULL)
               AND c.effective_from <= p_occurred_at AND c.created_at <= at
             ORDER BY (c.item_id IS NULL), c.effective_from DESC LIMIT 1;
            IF NOT FOUND THEN RAISE EXCEPTION 'stock_conversion_missing' USING ERRCODE='23514'; END IF;
            x := q * cv.numerator * 1000000000000;
            IF mod(x, cv.denominator) <> 0 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
            qs := div(x, cv.denominator) * 0.000000000001;                     -- a multiplication is exact; numeric division rounds long values
            IF qs <= 0 OR qs >= 100000000000000000000000000 THEN RAISE EXCEPTION 'stock_conversion_inexact' USING ERRCODE='23514'; END IF;
        END IF;
        uom := prof.stock_uom_id;
    END IF;
    IF n_mv <> n_cl THEN RAISE EXCEPTION 'stock_pool_inconsistent' USING ERRCODE='55000'; END IF;       -- a movement without its cost layer: never written
    -- the method version: a pool starts, and starts again once empty, on a version in force; while it holds units it goes on with its own
    -- version, also after that version's end (the rule that valued the units does not change); another version is a revaluation
    IF p_request IS NOT NULL AND NOT (coalesce(in_force, false) OR (coalesce(known, false) AND oh_q > 0 AND pool_mref = mref)) THEN
        RAISE EXCEPTION 'stock_method_not_in_force' USING ERRCODE='23514'; END IF;
    IF oh_q > 0 AND pool_mref <> mref THEN
        RAISE EXCEPTION 'HELD: STOCK_METHOD_CHANGE_HELD: the pool holds movements valued under another method version; a change of valuation method needs its own revaluation card'
            USING ERRCODE='55000'; END IF;
    -- valued in commit order (perpetual moving average); a movement dated in an earlier fiscal period than the pool's latest movement is held,
    -- because it would change the valuation that period already reports
    IF last_at IS NOT NULL AND last_at > p_occurred_at AND EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = ent
           AND (last_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on AND (p_occurred_at AT TIME ZONE 'UTC')::date < f.starts_on) THEN
        RAISE EXCEPTION 'HELD: STOCK_BACKDATED_HELD: the pool already holds a movement in a later fiscal period; a movement dated into an earlier period would need its valuation recomputed (K-141)'
            USING ERRCODE='55000'; END IF;
    -- 206 (K-183 (9)), 209: what left this stock, came back from production, or arrived from another place, up to the moment of a settled count was already seen by that count
    -- (and the difference of an older count was seen by the newer one)
    IF p_original_movement IS NULL AND (dir = 'ISSUE' OR starts_with(p_slot, 'mfg.input_return:') OR starts_with(p_slot, 'inv.transfer_event_line:') OR starts_with(p_slot, 'inv.count_discrepancy:'))
       AND api._stock_counted_after(p_tenant, acct, p_occurred_at) THEN
        RAISE EXCEPTION 'HELD: STOCK_BEFORE_COUNT_HELD: these goods were counted at this place after that date and the books already stand on that count; re-entry a new count, which corrects the books'
            USING ERRCODE='55000'; END IF;
    -- one inventory account while the pool holds units: the account of its latest movement. An emptied pool may start again on another one, so a
    -- receipt on a wrong account can be reversed and entered again; a reversal carries its original's account and obeys the same rule
    IF oh_q > 0 THEN
        SELECT x.account_id INTO pool_acct
          FROM inv.movement m
          JOIN fin.journal j ON j.tenant_id = m.tenant_id AND j.entity_id = ent AND j.occurrence_id = m.occurrence_id AND j.effect_kind = 'FIN_JOURNAL'
           AND j.effect_slot = 'inv.movement:'||m.movement_slot
          JOIN fin.journal_line x ON x.tenant_id = j.tenant_id AND x.journal_id = j.id
           AND CASE WHEN m.to_account_id IS NOT NULL THEN x.debit_base ELSE x.credit_base END > 0
         WHERE m.tenant_id = p_tenant AND m.id = last_mv LIMIT 1;
        IF pool_acct IS DISTINCT FROM inv_acct THEN
            RAISE EXCEPTION 'HELD: STOCK_ACCOUNT_CHANGE_HELD: the pool is carried on another inventory account; moving it needs its own reclassification card'
                USING ERRCODE='55000'; END IF;
    END IF;

    IF p_original_movement IS NOT NULL THEN
        -- what the pool keeps must stay consistent: nothing at all, or units with a positive value (never units worth zero, MC07 8002762981)
        IF dir = 'ISSUE' AND (qs > at_q OR qs > oh_q OR val > oh_v OR (qs = oh_q AND val <> oh_v) OR (qs < oh_q AND val >= oh_v)) THEN
            RAISE EXCEPTION 'HELD: STOCK_REVERSAL_REVALUE_HELD: the pool can no longer absorb this receipt at its own value; a revaluation is K-141'
                USING ERRCODE='55000'; END IF;
    ELSIF dir = 'ISSUE' THEN
        IF qs > at_q OR qs > oh_q THEN
            IF prof.negative_stock_allowed THEN
                RAISE EXCEPTION 'HELD: NEGATIVE_STOCK_HELD: negative stock with its pending cost stays held even where the profile allows it (K-141 undecided)'
                    USING ERRCODE='55000'; END IF;
            RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514';
        END IF;
        IF qs = oh_q THEN val := oh_v;                                         -- the pool empties: the whole remaining value, no residue
        ELSE x := oh_v * qs * 100000000; d := div(x, oh_q);                    -- half-up at 8 places, integer arithmetic
             IF 2 * (x - d * oh_q) >= oh_q THEN d := d + 1; END IF;
             val := d * 0.00000001;                                            -- exact, as above
        END IF;
        IF val <= 0 THEN
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue valued at zero needs the undecided rounding account (K-141)' USING ERRCODE='55000'; END IF;
        IF qs < oh_q AND val >= oh_v THEN                                       -- the precision boundary: units would be left worth zero
            RAISE EXCEPTION 'HELD: STOCK_ZERO_VALUE_HELD: an issue that would leave units worth zero needs the undecided rounding account (K-141)'
                USING ERRCODE='55000'; END IF;
    END IF;

    -- ---------------------------------------------------------- write: stock account, movement, cost layer, then the journal
    SELECT e.base_currency INTO cur FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = ent;
    PERFORM set_config('c10.e2_stock_engine', '1', true);
    IF acct IS NULL THEN
        acct := gen_random_uuid();
        INSERT INTO inv.stock_account (id,tenant_id,version,created_at,updated_at,location_id,title_entity_id,external_owner_party_id,item_id,lot_id,
                                       status,custodian_ref,custodian_ref_kind,variant_id)
          VALUES (acct,p_tenant,1,at,at,loc,ent,NULL,itm,lot,'AVAILABLE',loc,'org.location',NULL)
          ON CONFLICT DO NOTHING;
        SELECT a.id INTO acct FROM inv.stock_account a
         WHERE a.tenant_id = p_tenant AND a.location_id = loc AND a.title_entity_id = ent AND a.external_owner_party_id IS NULL AND a.item_id = itm
           AND a.variant_id IS NULL AND a.lot_id IS NOT DISTINCT FROM lot AND a.status = 'AVAILABLE' AND a.custodian_ref_kind = 'org.location' AND a.custodian_ref = loc;
    END IF;
    INSERT INTO inv.movement (id,tenant_id,version,created_at,updated_at,occurrence_id,movement_slot,from_account_id,to_account_id,qty,uom_id,
                              original_movement_id,occurred_at,request_digest)
      VALUES (mid,p_tenant,1,at,at,p_occurrence,p_slot,CASE WHEN dir = 'ISSUE' THEN acct END,CASE WHEN dir = 'RECEIPT' THEN acct END,qs,uom,
              p_original_movement,p_occurred_at,digest);
    INSERT INTO fin.cost_layer (id,tenant_id,version,created_at,updated_at,entity_id,movement_id,qty,base_value,method_version_ref)
      VALUES (lid,p_tenant,1,at,at,ent,mid,qs,val,mref);
    PERFORM set_config('c10.e2_stock_engine', coalesce(flag0, ''), true);

    -- after the movement: the journal engine takes the slot of a stock movement only for a movement that is there
    IF p_original_movement IS NOT NULL THEN
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                                        NULL, ojid);
    ELSE
        jid := api._post_native_journal(p_tenant, ent, p_occurrence, 'FIN_JOURNAL', 'inv.movement:'||p_slot, p_policy_version, p_occurred_at,
                 jsonb_build_array(
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN inv_acct ELSE off_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'DEBIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1'),
                   jsonb_build_object('account_id', CASE WHEN dir = 'RECEIPT' THEN off_acct ELSE inv_acct END, 'business_id', biz, 'site_id', siteid,
                                      'side', 'CREDIT', 'transaction_amount', trim_scale(val)::text, 'currency', cur, 'fx_rate', '1')), NULL);
    END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jsonb_build_object('movement_id', mid, 'journal_id', jid, 'cost_layer_id', lid, 'stock_account_id', acct, 'qty', trim_scale(qs)::text,
                              'stock_uom_id', uom, 'value', trim_scale(val)::text, 'replayed', false);
END $$;

-- ---------------------------------------------------------------- 4. storage
-- a shipment as it was sent; the row never changes. Its state now is worked out (api._transfer_state)
ALTER TABLE inv.transfer DROP CONSTRAINT transfer_unadmitted;
ALTER TABLE inv.transfer
    ADD COLUMN business_id uuid NOT NULL,
    ADD COLUMN entity_id uuid NOT NULL,
    ADD COLUMN from_site_id uuid NOT NULL,
    ADD COLUMN to_site_id uuid NOT NULL,
    ADD COLUMN transit_account_id uuid NOT NULL,                           -- where the value waits, fixed when the goods leave
    ADD COLUMN dispatched_at timestamptz NOT NULL CHECK (isfinite(dispatched_at)),
    ADD COLUMN evidence_id uuid NOT NULL,
    ADD COLUMN sheet_no text NOT NULL CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    ADD COLUMN synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    ADD CONSTRAINT transfer_state_as_sent CHECK (state = 'DISPATCHED'),
    ADD CONSTRAINT transfer_two_places CHECK (from_location_id <> to_location_id),
    ADD CONSTRAINT transfer_one_sheet UNIQUE (tenant_id, evidence_id),
    ADD FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, from_site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, to_site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, transit_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX transfer_business ON inv.transfer (tenant_id, business_id);
CREATE INDEX transfer_entity ON inv.transfer (tenant_id, entity_id);
CREATE INDEX transfer_from_site ON inv.transfer (tenant_id, from_site_id, sheet_no);
CREATE INDEX transfer_to_site ON inv.transfer (tenant_id, to_site_id);
CREATE INDEX transfer_transit_account ON inv.transfer (tenant_id, transit_account_id);
CREATE INDEX transfer_marker ON inv.transfer (synthetic_marker_id);

-- one row for every lot part that left the shelf
ALTER TABLE inv.transfer_line DROP CONSTRAINT transfer_line_unadmitted, DROP CONSTRAINT transfer_line_lot_id_c029, DROP CONSTRAINT transfer_line_key1;
ALTER TABLE inv.transfer_line
    ADD COLUMN part_no bigint NOT NULL CHECK (part_no >= 1),
    ADD COLUMN base_uom_id uuid NOT NULL,
    ADD COLUMN base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),      -- of this part, in the good's base unit
    ADD COLUMN value numeric(38,8) NOT NULL CHECK (value > 0),
    ADD COLUMN movement_id uuid NOT NULL,
    ADD CONSTRAINT transfer_line_one_part UNIQUE (tenant_id, parent_id, line_no, part_no),
    ADD CONSTRAINT transfer_line_one_movement UNIQUE (tenant_id, movement_id),
    ADD CONSTRAINT transfer_line_of_transfer UNIQUE (tenant_id, parent_id, id),
    ADD CONSTRAINT transfer_line_serial_held CHECK (serial_ids IS NULL),
    ADD CONSTRAINT transfer_line_source_held CHECK (source_line_id IS NULL AND source_line_id_kind IS NULL),
    ADD CONSTRAINT transfer_line_place CHECK (location_id IS NOT NULL),
    ADD CONSTRAINT transfer_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, base_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id, movement_id) REFERENCES inv.movement(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX transfer_line_lot_of_item_idx ON inv.transfer_line (tenant_id, item_id, lot_id);
CREATE INDEX transfer_line_base_uom ON inv.transfer_line (tenant_id, base_uom_id);

-- what became of it: the receipt, and each settlement
CREATE TABLE inv.transfer_event (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version = 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    transfer_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    kind text NOT NULL CONSTRAINT transfer_event_kind_known CHECK (kind IN ('RECEIVED','RECEIVED_LATER','RETURNED','LOST')),
    site_id uuid NOT NULL,                                                 -- where it happened and whose sheet it is
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    evidence_id uuid NOT NULL,
    sheet_no text NOT NULL CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    value numeric(38,8) NOT NULL CHECK (value > 0),
    journal_id uuid,                                                       -- LOST: the loss; goods that arrived at another site: the value on the way moved there
    reason text CHECK (char_length(reason) BETWEEN 1 AND 4000),
    approval_request_id uuid,                                              -- the second person's
    UNIQUE (tenant_id, id),
    CONSTRAINT transfer_event_one_sheet UNIQUE (tenant_id, evidence_id),
    CONSTRAINT transfer_event_one_occurrence UNIQUE (tenant_id, occurrence_id),
    CONSTRAINT transfer_event_settled_is_approved CHECK ((kind = 'RECEIVED') = (approval_request_id IS NULL) AND (kind = 'RECEIVED') = (reason IS NULL)),
    CONSTRAINT transfer_event_loss_is_posted CHECK (kind <> 'LOST' OR journal_id IS NOT NULL),
    FOREIGN KEY (tenant_id, transfer_id) REFERENCES inv.transfer(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, journal_id) REFERENCES fin.journal(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX transfer_event_one_receipt ON inv.transfer_event (tenant_id, transfer_id) WHERE kind = 'RECEIVED';
CREATE INDEX transfer_event_transfer ON inv.transfer_event (tenant_id, transfer_id);
CREATE INDEX transfer_event_site ON inv.transfer_event (tenant_id, site_id, sheet_no);
CREATE INDEX transfer_event_journal ON inv.transfer_event (tenant_id, journal_id);
CREATE INDEX transfer_event_approval ON inv.transfer_event (tenant_id, approval_request_id);

CREATE TABLE inv.transfer_event_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    transfer_line_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),                           -- as it was entered
    uom_id uuid NOT NULL,
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),
    value numeric(38,8) NOT NULL CHECK (value > 0),
    movement_id uuid,                                                      -- none when the goods are lost
    UNIQUE (tenant_id, id),
    CONSTRAINT transfer_event_line_one_no UNIQUE (tenant_id, parent_id, line_no),
    CONSTRAINT transfer_event_line_one_part UNIQUE (tenant_id, parent_id, transfer_line_id),
    CONSTRAINT transfer_event_line_one_movement UNIQUE (tenant_id, movement_id),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES inv.transfer_event(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, transfer_line_id) REFERENCES inv.transfer_line(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, movement_id) REFERENCES inv.movement(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX transfer_event_line_part ON inv.transfer_event_line (tenant_id, transfer_line_id);
CREATE INDEX transfer_event_line_uom ON inv.transfer_event_line (tenant_id, uom_id);

DROP POLICY c10_definer_select ON inv.transfer;
DROP POLICY c10_definer_select ON inv.transfer_line;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['transfer','transfer_line','transfer_event','transfer_event_line'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b04_producer BEFORE INSERT ON inv.%I FOR EACH ROW EXECUTE FUNCTION inv.guard_stock_document_insert(''S5'')', t);
        IF t LIKE 'transfer_event%' THEN
            EXECUTE format('CREATE TRIGGER preserve_b04_%s_history BEFORE UPDATE OR DELETE OR TRUNCATE ON inv.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t, t);
            EXECUTE format('ALTER TABLE inv.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
            EXECUTE format('REVOKE ALL ON inv.%I FROM PUBLIC', t);
        END IF;
        EXECUTE format('GRANT SELECT, INSERT ON inv.%I TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON inv.%I FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON inv.%I FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 5. what the commands share (private; they write nothing)
-- every part of a shipment, and how much of it is no longer on the way
CREATE FUNCTION api._transfer_parts(p_tenant uuid, p_transfer uuid)
RETURNS TABLE (line_id uuid, line_no bigint, part_no bigint, item_id uuid, lot_id uuid, location_id uuid, base_uom_id uuid, base_qty numeric, value numeric, movement_id uuid, done_qty numeric, done_value numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT l.id, l.line_no, l.part_no, l.item_id, l.lot_id, l.location_id, l.base_uom_id, l.base_qty, l.value, l.movement_id, coalesce(d.qty, 0), coalesce(d.val, 0)
      FROM inv.transfer_line l
      LEFT JOIN LATERAL (SELECT sum(x.base_qty) AS qty, sum(x.value) AS val FROM inv.transfer_event_line x WHERE x.tenant_id = p_tenant AND x.transfer_line_id = l.id) d ON true
     WHERE l.tenant_id = p_tenant AND l.parent_id = p_transfer
$$;
-- DISPATCHED: nothing was received yet; PART_RECEIVED: something is still on the way; RECEIVED: everything arrived; SETTLED: nothing is on the way, some came back or is lost
CREATE FUNCTION api._transfer_state(p_tenant uuid, p_transfer uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN EXISTS (SELECT FROM api._transfer_parts(p_tenant, p_transfer) p WHERE p.done_qty < p.base_qty)
                THEN CASE WHEN EXISTS (SELECT FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = p_transfer AND e.kind = 'RECEIVED') THEN 'PART_RECEIVED' ELSE 'DISPATCHED' END
                WHEN EXISTS (SELECT FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = p_transfer AND e.kind IN ('RETURNED','LOST')) THEN 'SETTLED' ELSE 'RECEIVED' END
$$;
-- what is still on the way, for a result
CREATE FUNCTION api._transfer_open(p_tenant uuid, p_transfer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('source_line_id', p.line_id, 'item_id', p.item_id, 'lot_id', p.lot_id, 'base_uom_id', p.base_uom_id, 'base_qty', trim_scale(p.base_qty - p.done_qty)::text)
                              ORDER BY p.line_no, p.part_no), '[]'::jsonb)
      FROM api._transfer_parts(p_tenant, p_transfer) p WHERE p.done_qty < p.base_qty
$$;
-- the account and the valuation method goods come in on: those of the stock while it holds units, else the business's account and the method in force
CREATE FUNCTION api._transfer_basis(p_tenant uuid, p_entity uuid, p_business uuid, p_item uuid, p_site uuid, p_act timestamptz, OUT inventory_account_id uuid, OUT method_version_ref uuid) RETURNS record
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE psite uuid := api._stock_pool_site(p_tenant, p_business, p_item, p_site); accts uuid[]; held numeric; mrefs uuid[];
BEGIN
    SELECT array_agg(a.id) INTO accts FROM inv.stock_account a
      JOIN org.location l ON l.tenant_id = p_tenant AND l.id = a.location_id JOIN org.site s ON s.tenant_id = p_tenant AND s.id = l.site_id
     WHERE a.tenant_id = p_tenant AND a.title_entity_id = p_entity AND a.item_id = p_item AND s.business_id = p_business AND (psite IS NULL OR s.id = psite);
    held := coalesce((SELECT sum(m.qty) FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.to_account_id = ANY (accts)), 0)
          - coalesce((SELECT sum(m.qty) FROM inv.movement m WHERE m.tenant_id = p_tenant AND m.from_account_id = ANY (accts)), 0);
    IF held > 0 THEN
        SELECT b.inventory_account_id, b.method_version_ref INTO inventory_account_id, method_version_ref FROM api._stock_pool_basis(p_tenant, p_entity, p_business, p_item, p_site) b; RETURN; END IF;
    mrefs := pol.stock_valuation_method(p_tenant, p_act);
    IF mrefs IS NULL THEN
        RAISE EXCEPTION 'HELD: TRANSFER_VALUATION_HELD: no stock valuation method (family method_version_ref) is in force on that day; re-entry a registered moving-average method definition for the tenant' USING ERRCODE='55000'; END IF;
    IF cardinality(mrefs) <> 1 THEN
        RAISE EXCEPTION 'HELD: TRANSFER_VALUATION_AMBIGUOUS: more than one stock valuation method is in force on that day and the command never picks; re-entry one method in force' USING ERRCODE='55000'; END IF;
    inventory_account_id := api._account_role_at(p_tenant, p_entity, p_business, 'INVENTORY', p_act); method_version_ref := mrefs[1];
END $$;

-- the three requests in one canonical form (no table read): lines, one sheet, a moment, and the members this version does not carry
CREATE FUNCTION api._transfer_request(p_request jsonb, p_action text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; out_ boolean := p_action = 'DispatchStock'; set_ boolean := p_action = 'SettleTransfer'; keys text[]; lk text; tk text; l jsonb; c jsonb; lines jsonb := '[]'::jsonb;
        held text[] := '{}'; t timestamptz; bad text := CASE p_action WHEN 'DispatchStock' THEN 'dispatch_stock' WHEN 'ConfirmReceipt' THEN 'confirm_receipt' ELSE 'settle_transfer' END || '_request_invalid';
BEGIN
    lk := CASE p_action WHEN 'ConfirmReceipt' THEN 'received_lines' ELSE 'lines' END;
    tk := CASE p_action WHEN 'DispatchStock' THEN 'dispatched_at' WHEN 'ConfirmReceipt' THEN 'received_at' ELSE 'actual_at' END;
    keys := ARRAY['transfer_id','evidence_ids',lk,tk] || CASE WHEN out_ THEN ARRAY['from_location_id','to_location_id'] WHEN set_ THEN ARRAY['settlement_kind','reason'] ELSE '{}'::text[] END;
    ok := jsonb_typeof(q) = 'object' AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x <> ALL (keys)) AND ops._s4_uuid(q->'transfer_id')
          AND jsonb_typeof(q->lk) = 'array' AND jsonb_array_length(q->lk) BETWEEN 1 AND 1000
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false))
          AND (NOT out_ OR (ops._s4_uuid(q->'from_location_id') AND ops._s4_uuid(q->'to_location_id')))
          AND (NOT set_ OR (jsonb_typeof(q->'settlement_kind') = 'string' AND q->>'settlement_kind' IN ('RECEIVED_LATER','RETURNED','LOST')
                            AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000 AND q->>'reason' ~ '[^[:space:]]'));
    IF coalesce(ok, false) THEN t := api._production_moment(q->tk); END IF;
    IF t IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE=bad; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->lk) WITH ORDINALITY z(x, o) ORDER BY o LOOP
        c := api._production_line(l);
        ok := c IS NOT NULL AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'))
              AND (coalesce(jsonb_typeof(l->'lot_id'), 'null') = 'null' OR ops._s4_uuid(l->'lot_id')) AND (coalesce(jsonb_typeof(l->'location_id'), 'null') = 'null' OR ops._s4_uuid(l->'location_id'))
              AND (ops._s4_uuid(l->'source_line_id') OR (out_ AND coalesce(jsonb_typeof(l->'source_line_id'), 'null') = 'null'));
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE=bad; END IF;
        IF coalesce(jsonb_typeof(l->'serial_ids'), 'null') <> 'null' AND 'serial_ids' <> ALL (held) THEN held := held || 'serial_ids'::text; END IF;
        IF out_ AND l->>'source_line_id' IS NOT NULL AND 'source_line_id' <> ALL (held) THEN held := held || 'source_line_id'::text; END IF;
        lines := lines || jsonb_build_array(c || jsonb_strip_nulls(jsonb_build_object('lot_id', l->>'lot_id', 'location_id', l->>'location_id', 'source_line_id', l->>'source_line_id')));
    END LOOP;
    -- one line for one part that was sent: two would leave open which one is the rest
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines)
       OR (NOT out_ AND (SELECT count(DISTINCT x->>'source_line_id') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines)) THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE=bad; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN held := held || 'a second evidence_id'::text; END IF;
    RETURN jsonb_build_object('transfer_id', q->>'transfer_id', 'lines', lines, 'evidence_id', q->'evidence_ids'->>0, 'actual_at', api._instant(t), 'held', to_jsonb(held))
        || CASE WHEN out_ THEN jsonb_build_object('from_location_id', q->>'from_location_id', 'to_location_id', q->>'to_location_id')
                WHEN set_ THEN jsonb_build_object('settlement_kind', q->>'settlement_kind', 'reason', q->>'reason') ELSE '{}'::jsonb END;
END $$;
CREATE FUNCTION api._transfer_held(p_action text, p_held jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF jsonb_array_length(p_held) > 0 THEN
        RAISE EXCEPTION 'HELD: TRANSFER_MEMBER_HELD: % r1 does not carry %; re-entry the serial card, the reservation card, or a rule for more than one sheet', p_action,
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(p_held) WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
END $$;

-- what a receipt or a settlement means, worked out from the shipment as it stands: each line in its base unit with its value; and, for a settlement, what the second
-- person approves. A page asks the same function before it sends the request to that person.
CREATE FUNCTION api._transfer_event_plan(p_tenant uuid, p_request jsonb, p_kind text, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; tr inv.transfer; rec timestamptz; act timestamptz; dest boolean := p_kind IN ('RECEIVED','RECEIVED_LATER'); pl jsonb;
        ln jsonb; b jsonb; pt record; x numeric; val numeric; total numeric := 0; n int := 0; rows jsonb := '[]'::jsonb; content jsonb;
BEGIN
    PERFORM api._aud_context(p_tenant);
    PERFORM api._transfer_held(CASE p_kind WHEN 'RECEIVED' THEN 'ConfirmReceipt' ELSE 'SettleTransfer' END, q->'held');
    SELECT * INTO tr FROM inv.transfer t WHERE t.tenant_id = p_tenant AND t.id = (q->>'transfer_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'transfer_unknown' USING ERRCODE='23503'; END IF;
    act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > p_at THEN RAISE EXCEPTION 'transfer_date_in_future' USING ERRCODE='23514'; END IF;
    IF act < tr.dispatched_at THEN RAISE EXCEPTION 'transfer_before_it_was_sent' USING ERRCODE='23514'; END IF;
    SELECT e.actual_at INTO rec FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = tr.id AND e.kind = 'RECEIVED';
    IF p_kind = 'RECEIVED' AND rec IS NOT NULL THEN RAISE EXCEPTION 'transfer_already_received' USING ERRCODE='23505'; END IF;
    IF p_kind = 'RECEIVED_LATER' AND rec IS NULL THEN RAISE EXCEPTION 'transfer_not_received_yet' USING ERRCODE='23514'; END IF;
    IF p_kind = 'RECEIVED_LATER' AND act < rec THEN RAISE EXCEPTION 'transfer_before_its_receipt' USING ERRCODE='23514'; END IF;
    pl := api._stock_sheet_place(p_tenant, (q->>'evidence_id')::uuid, CASE p_kind WHEN 'RECEIVED' THEN 'TRANSFER_IN' ELSE 'TRANSFER_SETTLE' END,
                                 CASE WHEN dest THEN tr.to_location_id ELSE tr.from_location_id END, act, p_at);
    IF (pl->>'business_id')::uuid <> tr.business_id OR (pl->>'entity_id')::uuid <> tr.entity_id THEN
        RAISE EXCEPTION 'HELD: TRANSFER_BETWEEN_BUSINESSES_HELD: the place belongs to another business or legal entity than when the goods left; re-entry the ruling on transfers between businesses (QG-006)' USING ERRCODE='55000'; END IF;
    BEGIN
        FOR ln IN SELECT z FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(z, o) ORDER BY o LOOP
            n := n + 1;
            SELECT * INTO pt FROM api._transfer_parts(p_tenant, tr.id) p WHERE p.line_id = (ln->>'source_line_id')::uuid;
            IF NOT FOUND THEN RAISE EXCEPTION 'transfer_line_unknown' USING ERRCODE='23503'; END IF;
            IF pt.item_id <> (ln->>'item_id')::uuid THEN RAISE EXCEPTION 'transfer_line_of_another_item' USING ERRCODE='23514'; END IF;
            IF ln ? 'lot_id' AND (ln->>'lot_id')::uuid IS DISTINCT FROM pt.lot_id THEN RAISE EXCEPTION 'transfer_line_of_another_lot' USING ERRCODE='23514'; END IF;
            IF ln ? 'location_id' AND (ln->>'location_id')::uuid <> (CASE WHEN dest THEN tr.to_location_id ELSE pt.location_id END) THEN
                RAISE EXCEPTION 'HELD: TRANSFER_PLACE_HELD: goods arrive at the place they were sent to and come back to the place they left; re-entry the line without location_id' USING ERRCODE='55000'; END IF;
            b := api._stock_base_quantity(p_tenant, pt.item_id, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, act, p_at);
            x := (b->>'base_qty')::numeric;
            IF pt.done_qty + x > pt.base_qty THEN RAISE EXCEPTION 'transfer_more_than_on_the_way' USING ERRCODE='23514'; END IF;
            val := api._value_share(pt.value, pt.done_qty + x, pt.base_qty) - pt.done_value;
            IF val <= 0 OR (pt.done_qty + x < pt.base_qty AND pt.done_value + val >= pt.value) THEN
                RAISE EXCEPTION 'HELD: TRANSFER_ZERO_VALUE_HELD: a part of these goods is worth less than the books can hold; re-entry the approved rounding rule and its account (K-141)' USING ERRCODE='55000'; END IF;
            total := total + val;
            rows := rows || jsonb_build_array(jsonb_build_object('line_no', n, 'line_key', ln->>'line_key', 'source_line_id', pt.line_id, 'item_id', pt.item_id, 'lot_id', pt.lot_id, 'qty', ln->>'qty', 'uom_id', ln->>'uom_id',
                        'location_id', CASE WHEN dest THEN tr.to_location_id ELSE pt.location_id END, 'base_uom_id', b->>'base_uom_id', 'base_qty', b->>'base_qty', 'value', trim_scale(val)::text));
        END LOOP;
    EXCEPTION WHEN raise_exception OR check_violation OR foreign_key_violation OR object_not_in_prerequisite_state THEN
        DECLARE st text; msg text; det text; BEGIN
            GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL;
            RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text); END;
    END;
    -- exactly these goods, this shipment, this kind, this reason, this paper and this day; the value is what the approved ceiling is for
    content := jsonb_build_object('action', 'SettleTransfer', 'contract', 'w03.settle-transfer.synthetic.r1', 'tenant_id', p_tenant, 'transfer_id', tr.id, 'settlement_kind', p_kind, 'reason', q->'reason',
        'site_id', pl->>'site_id', 'evidence_id', q->>'evidence_id', 'actual_at', q->'actual_at', 'currency', pl->>'currency',
        'lines', (SELECT jsonb_agg(r - 'value' ORDER BY o) FROM jsonb_array_elements(rows) WITH ORDINALITY t(r, o)));
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN content || jsonb_build_object('lines', rows, 'value', trim_scale(total)::text, 'sheet_no', pl->>'sheet_no', 'act', api._instant(act), 'effect_digest', api._payload_hash(content));
END $$;

-- the postings of a receipt or a settlement, and its rows; the caller holds the shipment's lock and has decided who may
CREATE FUNCTION api._post_transfer_event(p_tenant uuid, p_event uuid, p_occurrence uuid, p_transfer uuid, p_kind text, p_plan jsonb, p_policy uuid, p_evidence uuid, p_reason text, p_request uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE tr inv.transfer; act timestamptz := timestamptz 'epoch' + (p_plan->>'act')::bigint * interval '1 microsecond'; sit uuid := (p_plan->>'site_id')::uuid; ln jsonb; bs record; out jsonb; rows jsonb := '[]'::jsonb;
        mids uuid[] := '{}'; jids uuid[] := '{}'; j uuid; other uuid; st text; msg text; det text; hin text; n int := 0;
BEGIN
    SELECT * INTO tr FROM inv.transfer t WHERE t.tenant_id = p_tenant AND t.id = p_transfer;
    IF p_kind <> 'LOST' THEN
        PERFORM api._lock_stock_pools(p_tenant, tr.entity_id, tr.business_id, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(p_plan->'lines') x));
        BEGIN
            FOR ln IN SELECT x FROM jsonb_array_elements(p_plan->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
                n := n + 1;
                SELECT * INTO bs FROM api._transfer_basis(p_tenant, tr.entity_id, tr.business_id, (ln->>'item_id')::uuid, sit, act);
                out := api._post_stock_movement(p_tenant, p_occurrence, 'inv.transfer_event_line:' || n, p_policy, act,
                         jsonb_build_object('direction', 'RECEIPT', 'entity_id', tr.entity_id, 'business_id', tr.business_id, 'location_id', ln->>'location_id', 'item_id', ln->>'item_id', 'qty', ln->>'base_qty',
                            'uom_id', ln->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', tr.transit_account_id, 'method_version_ref', bs.method_version_ref, 'value', ln->>'value')
                         || CASE WHEN ln->>'lot_id' IS NOT NULL THEN jsonb_build_object('lot_id', ln->>'lot_id') ELSE '{}'::jsonb END, NULL);
                PERFORM api._aud_context(p_tenant);
                mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid;
                rows := rows || jsonb_build_array(ln || jsonb_build_object('movement_id', out->>'movement_id'));
            END LOOP;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
            RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
        END;
    ELSE rows := p_plan->'lines'; other := api._account_role_at(p_tenant, tr.entity_id, tr.business_id, 'STOCK_WASTE', act); END IF;
    -- lost: the value on the way becomes waste of the sending site; arrived at another site: it stood at the sending site and moves to where the goods are now
    IF p_kind = 'LOST' OR sit <> tr.from_site_id THEN
        j := api._post_native_journal(p_tenant, tr.entity_id, p_occurrence, 'FIN_JOURNAL', CASE p_kind WHEN 'LOST' THEN 'inv.transfer.loss' ELSE 'inv.transfer.site' END, p_policy, act, jsonb_build_array(
                 jsonb_build_object('account_id', coalesce(other, tr.transit_account_id), 'business_id', tr.business_id, 'site_id', sit, 'side', 'DEBIT', 'transaction_amount', p_plan->>'value', 'currency', p_plan->>'currency', 'fx_rate', '1'),
                 jsonb_build_object('account_id', tr.transit_account_id, 'business_id', tr.business_id, 'site_id', tr.from_site_id, 'side', 'CREDIT', 'transaction_amount', p_plan->>'value', 'currency', p_plan->>'currency', 'fx_rate', '1')), NULL);
        PERFORM api._aud_context(p_tenant);
        jids := jids || j;
    END IF;
    INSERT INTO inv.transfer_event (id,tenant_id,version,created_at,transfer_id,occurrence_id,kind,site_id,actual_at,evidence_id,sheet_no,value,journal_id,reason,approval_request_id)
      VALUES (p_event,p_tenant,1,p_at,tr.id,p_occurrence,p_kind,sit,act,p_evidence,p_plan->>'sheet_no',(p_plan->>'value')::numeric,j,p_reason,p_request);
    INSERT INTO inv.transfer_event_line (id,tenant_id,parent_id,line_no,line_key,transfer_line_id,qty,uom_id,base_qty,value,movement_id)
      SELECT gen_random_uuid(),p_tenant,p_event,x.line_no,x.line_key,x.source_line_id,x.qty,x.uom_id,x.base_qty,x.value,x.movement_id
        FROM jsonb_to_recordset(rows) AS x(line_no bigint, line_key text, source_line_id uuid, qty numeric, uom_id uuid, base_qty numeric, value numeric, movement_id uuid);
    RETURN jsonb_build_object('transfer_event_id', p_event, 'transfer_id', tr.id, 'kind', p_kind, 'site_id', sit, 'state', api._transfer_state(p_tenant, tr.id), 'on_the_way', api._transfer_open(p_tenant, tr.id),
        'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids), 'value', p_plan->>'value', 'currency', p_plan->>'currency', 'policy_version_id', p_policy);
END $$;

-- one sheet for one entry, and its number once at a site; the caller holds nothing yet
CREATE FUNCTION api._transfer_sheet_once(p_tenant uuid, p_site uuid, p_kind text, p_sheet uuid, p_no text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || p_site::text || ':' || p_kind || ':' || p_no, 0));
    IF p_kind = 'TRANSFER_OUT' THEN
        IF EXISTS (SELECT FROM inv.transfer x WHERE x.tenant_id = p_tenant AND x.evidence_id = p_sheet) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        IF EXISTS (SELECT FROM inv.transfer x WHERE x.tenant_id = p_tenant AND x.from_site_id = p_site AND x.sheet_no = p_no) THEN RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    ELSE
        IF EXISTS (SELECT FROM inv.transfer_event x WHERE x.tenant_id = p_tenant AND x.evidence_id = p_sheet) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
        IF EXISTS (SELECT FROM inv.transfer_event x WHERE x.tenant_id = p_tenant AND x.site_id = p_site AND x.sheet_no = p_no AND (x.kind = 'RECEIVED') = (p_kind = 'TRANSFER_IN')) THEN
            RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    END IF;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_transfer_parts','_transfer_state','_transfer_open','_transfer_basis','_transfer_request','_transfer_held',
             '_transfer_event_plan','_post_transfer_event','_transfer_sheet_once') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 6. C-029 DispatchStock r1
CREATE OR REPLACE FUNCTION api.dispatch_stock(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb; mk uuid;
        tid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); sit uuid; floc uuid; tloc uuid; toz record; pl jsonb; biz uuid; ent uuid; act timestamptz; pv uuid; way uuid; ln jsonb; b jsonb; pt jsonb; lt jsonb;
        bs record; out jsonb; rows jsonb := '[]'::jsonb; n int := 0; k int; mids uuid[] := '{}'; jids uuid[] := '{}'; total numeric := 0; st text; msg text; det text; hin text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'dispatch_stock_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._transfer_request(p_request, 'DispatchStock');
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: DispatchStock acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'DispatchStock', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    tid := (q->>'transfer_id')::uuid; floc := (q->>'from_location_id')::uuid; tloc := (q->>'to_location_id')::uuid;
    -- authority at the site the goods leave; an unknown place is refused as authority (no existence oracle)
    SELECT x.site_id INTO sit FROM org.location x WHERE x.tenant_id = p_tenant AND x.id = floc;
    sc := api._site_scope(p_tenant, sit);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'DispatchStock');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('DispatchStock');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.transfer.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'DispatchStock', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'transfer_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.transfer'
               AND a.subject_id = (prior.result_projection->>'transfer_id')::uuid AND a.action_key = 'DispatchStock'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM api._transfer_held('DispatchStock', q->'held');
    IF floc = tloc OR EXISTS (SELECT FROM jsonb_array_elements(q->'lines') x WHERE x ? 'location_id' AND (x->>'location_id')::uuid <> floc) THEN
        RAISE EXCEPTION 'dispatch_stock_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.transfer:' || p_tenant::text || ':' || tid::text, 0));
    IF EXISTS (SELECT FROM inv.transfer x WHERE x.tenant_id = p_tenant AND x.id = tid) THEN RAISE EXCEPTION 'transfer_already_dispatched' USING ERRCODE='23505'; END IF;
    at := clock_timestamp(); act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > at THEN RAISE EXCEPTION 'transfer_date_in_future' USING ERRCODE='23514'; END IF;
    pl := api._stock_sheet_place(p_tenant, (q->>'evidence_id')::uuid, 'TRANSFER_OUT', floc, act, at);
    biz := (pl->>'business_id')::uuid; ent := (pl->>'entity_id')::uuid;
    -- where it goes: an open place of the same business
    SELECT l.site_id, l.kind, x.business_id INTO toz FROM org.location l JOIN org.site x ON x.tenant_id = p_tenant AND x.id = l.site_id
     WHERE l.tenant_id = p_tenant AND l.id = tloc AND l.state = 'ACTIVE' AND l.effective_from <= act;
    IF NOT FOUND THEN RAISE EXCEPTION 'transfer_destination_unknown' USING ERRCODE='23503'; END IF;
    IF toz.kind = 'SAFE' THEN RAISE EXCEPTION 'stock_location_is_a_safe' USING ERRCODE='23514',   -- the rule of 206, asked before anything leaves
        DETAIL='a safe holds cash and papers: goods sent there could never be received'; END IF;
    IF toz.business_id <> biz THEN
        RAISE EXCEPTION 'HELD: TRANSFER_BETWEEN_BUSINESSES_HELD: goods move only inside one business; re-entry the ruling on transfers between businesses (QG-006)' USING ERRCODE='55000'; END IF;
    IF org.site_state(p_tenant, toz.site_id, act) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, toz.site_id, at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'stock_site_not_active' USING ERRCODE='23514'; END IF;
    PERFORM api._transfer_sheet_once(p_tenant, sit, 'TRANSFER_OUT', (q->>'evidence_id')::uuid, pl->>'sheet_no');
    pv := api._production_policy(p_tenant, 'DispatchStock', at);
    way := api._account_role_at(p_tenant, ent, biz, 'GOODS_IN_TRANSIT', act);
    PERFORM api._lock_stock_pools(p_tenant, ent, biz, sit, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.transfer',tid::text,h,w.actor_id,act,at,'RECORDED');
    BEGIN
        INSERT INTO inv.transfer (id,tenant_id,version,created_at,updated_at,from_location_id,to_location_id,occurrence_id,state,business_id,entity_id,from_site_id,to_site_id,transit_account_id,dispatched_at,evidence_id,sheet_no,synthetic_marker_id)
          VALUES (tid,p_tenant,1,at,at,floc,tloc,occ,'DISPATCHED',biz,ent,sit,toz.site_id,way,act,(q->>'evidence_id')::uuid,pl->>'sheet_no',mk);
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'transfer_already_dispatched' USING ERRCODE='23505'; END;
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1; k := 0;
            b := api._stock_base_quantity(p_tenant, (ln->>'item_id')::uuid, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, act, at);
            pt := api._issue_lot_split(p_tenant, ent, biz, (ln->>'item_id')::uuid, floc, (b->>'base_qty')::numeric, (ln->>'lot_id')::uuid, act);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, ent, biz, (ln->>'item_id')::uuid, sit);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            PERFORM api._item_profile_at(p_tenant, biz, (ln->>'item_id')::uuid, at);   -- set aside since that day: refused by name; the engine asks for the day itself
            FOR lt IN SELECT x FROM jsonb_array_elements(pt) WITH ORDINALITY t(x, o) ORDER BY o LOOP
                k := k + 1;
                out := api._post_stock_movement(p_tenant, occ, 'inv.transfer_line:' || n || '.' || k, pv, act,
                         jsonb_build_object('direction', 'ISSUE', 'entity_id', ent, 'business_id', biz, 'location_id', floc, 'item_id', ln->>'item_id', 'uom_id', b->>'base_uom_id',
                            'inventory_account_id', bs.inventory_account_id, 'offset_account_id', way, 'method_version_ref', bs.method_version_ref) || lt, NULL);
                PERFORM api._aud_context(p_tenant);
                mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
                INSERT INTO inv.transfer_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,serial_ids,source_line_id,location_id,source_line_id_kind,part_no,base_uom_id,base_qty,value,movement_id)
                  VALUES (gen_random_uuid(),p_tenant,tid,n,ln->>'line_key',(ln->>'item_id')::uuid,(ln->>'qty')::numeric,(ln->>'uom_id')::uuid,(lt->>'lot_id')::uuid,NULL,NULL,floc,NULL,k,
                          (b->>'base_uom_id')::uuid,(lt->>'qty')::numeric,(out->>'value')::numeric,(out->>'movement_id')::uuid);
            END LOOP;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    res := jsonb_build_object('transfer_id', tid, 'state', 'DISPATCHED', 'from_site_id', sit, 'to_site_id', toz.site_id, 'on_the_way', api._transfer_open(p_tenant, tid), 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids),
             'value', trim_scale(total)::text, 'currency', pl->>'currency', 'policy_version_id', pv);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'DispatchStock',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c29.dispatch-stock.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'DispatchStock', 'inv.transfer', tid, h);
    RETURN QUERY SELECT tid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. C-030 ConfirmReceipt r1
CREATE OR REPLACE FUNCTION api.confirm_receipt(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); tr inv.transfer; plan jsonb; pv uuid; sender uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'confirm_receipt_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._transfer_request(p_request, 'ConfirmReceipt');
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ConfirmReceipt acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ConfirmReceipt', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site the goods were sent to; an unknown shipment is refused as authority (no existence oracle)
    SELECT * INTO tr FROM inv.transfer x WHERE x.tenant_id = p_tenant AND x.id = (q->>'transfer_id')::uuid;
    sc := api._site_scope(p_tenant, tr.to_site_id);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ConfirmReceipt');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ConfirmReceipt');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.transfer_event.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ConfirmReceipt', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'transfer_event_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.transfer_event'
               AND a.subject_id = (prior.result_projection->>'transfer_event_id')::uuid AND a.action_key = 'ConfirmReceipt'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- counted by somebody else than the one who sent it
    SELECT o.actor_id INTO sender FROM ops.occurrence o WHERE o.tenant_id = p_tenant AND o.id = tr.occurrence_id;
    IF sender IS NOT DISTINCT FROM w.actor_id THEN RAISE EXCEPTION 'transfer_received_by_its_sender' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.transfer:' || p_tenant::text || ':' || tr.id::text, 0));
    at := clock_timestamp();
    plan := api._transfer_event_plan(p_tenant, q, 'RECEIVED', at);
    PERFORM api._aud_context(p_tenant);
    PERFORM api._transfer_sheet_once(p_tenant, tr.to_site_id, 'TRANSFER_IN', (q->>'evidence_id')::uuid, plan->>'sheet_no');
    pv := api._production_policy(p_tenant, 'ConfirmReceipt', at);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.transfer_event',rid::text,h,w.actor_id,timestamptz 'epoch' + (plan->>'act')::bigint * interval '1 microsecond',at,'RECORDED');
    res := api._post_transfer_event(p_tenant, rid, occ, tr.id, 'RECEIVED', plan, pv, (q->>'evidence_id')::uuid, NULL, NULL, at);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ConfirmReceipt',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c30.confirm-receipt.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ConfirmReceipt', 'inv.transfer_event', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. SettleTransfer r1
CREATE FUNCTION api.settle_transfer(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; root uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb; kd text;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); tr inv.transfer; plan jsonb; ap record; e record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'settle_transfer_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._transfer_request(p_request, 'SettleTransfer'); kd := q->>'settlement_kind';
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: SettleTransfer acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'SettleTransfer', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority where the goods turned up, or where they left; an unknown shipment is refused as authority (no existence oracle)
    SELECT * INTO tr FROM inv.transfer x WHERE x.tenant_id = p_tenant AND x.id = (q->>'transfer_id')::uuid;
    sc := api._site_scope(p_tenant, CASE kd WHEN 'RECEIVED_LATER' THEN tr.to_site_id ELSE tr.from_site_id END);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'SettleTransfer');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('SettleTransfer');
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.transfer_event.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'SettleTransfer', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'transfer_event_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'inv.transfer_event'
               AND a.subject_id = (prior.result_projection->>'transfer_event_id')::uuid AND a.action_key = 'SettleTransfer'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.transfer:' || p_tenant::text || ':' || tr.id::text, 0));
    at := clock_timestamp();
    plan := api._transfer_event_plan(p_tenant, q, kd, at);
    PERFORM api._aud_context(p_tenant);
    PERFORM api._transfer_sheet_once(p_tenant, (plan->>'site_id')::uuid, 'TRANSFER_SETTLE', (q->>'evidence_id')::uuid, plan->>'sheet_no');
    -- another person's approval of exactly this entry, and not of somebody who sent or received the shipment
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO ap FROM api._approved_ceiling(p_tenant, root, 'SettleTransfer', w.actor_id, plan->>'currency', plan->>'effect_digest');
    IF ap.request_id IS NULL THEN
        RAISE EXCEPTION 'HELD: TRANSFER_SETTLEMENT_APPROVAL_HELD: what did not arrive is settled by two people; re-entry an approval of exactly this entry by another person (056 route); its amount is the highest value it covers'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id = p_tenant AND d.request_id = ap.request_id AND d.decision = 'APPROVE'
                 AND d.reviewer_id IN (SELECT o.actor_id FROM ops.occurrence o WHERE o.tenant_id = p_tenant
                                          AND (o.id = tr.occurrence_id OR o.id IN (SELECT x.occurrence_id FROM inv.transfer_event x WHERE x.tenant_id = p_tenant AND x.transfer_id = tr.id AND x.kind = 'RECEIVED')))) THEN
        RAISE EXCEPTION 'transfer_settled_by_a_handler' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'SettleTransfer', ap.ceiling, plan->>'currency', plan->>'effect_digest', ap.request_id);
    PERFORM api._aud_context(p_tenant);
    IF (plan->>'value')::numeric > ap.ceiling::numeric THEN
        RAISE EXCEPTION 'HELD: TRANSFER_ABOVE_APPROVAL_HELD: the goods are worth %, more than the approved %; re-entry a new approval', plan->>'value', ap.ceiling USING ERRCODE='55000'; END IF;
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'inv.transfer_event',rid::text,h,w.actor_id,timestamptz 'epoch' + (plan->>'act')::bigint * interval '1 microsecond',at,'RECORDED');
    res := api._post_transfer_event(p_tenant, rid, occ, tr.id, kd, plan, e.policy_version_id, (q->>'evidence_id')::uuid, q->>'reason', ap.request_id, at)
           || jsonb_build_object('effect_digest', plan->>'effect_digest', 'approval_request_id', ap.request_id, 'approved_ceiling', ap.ceiling, 'enforcement_id', e.enforcement_id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'SettleTransfer',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'w03.settle-transfer.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'SettleTransfer', 'inv.transfer_event', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.settle_transfer(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.settle_transfer(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.settle_transfer(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 9. read: the shipments from and to one site, newest first, without money
CREATE FUNCTION api.stock_transfers(p_subject text, p_tenant uuid, p_site uuid)
RETURNS TABLE (transfer_id uuid, direction text, state text, sheet_no text, dispatched_at timestamptz, created_at timestamptz, from_site_id uuid, from_site_name text, from_location_id uuid,
               to_site_id uuid, to_site_name text, to_location_id uuid, lines jsonb, events jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); sc uuid; a text; ok boolean;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    sc := api._site_scope(p_tenant, p_site);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    -- the Owner reads every site (114); otherwise one of the three actions at this site
    ok := coalesce(api._ui_owner_reads(p_subject, p_tenant, sc), false);
    FOREACH a IN ARRAY ARRAY['DispatchStock','ConfirmReceipt','SettleTransfer'] LOOP
        EXIT WHEN ok;
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, sc, a); ok := true; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT t.id, CASE WHEN t.from_site_id = t.to_site_id THEN 'WITHIN' WHEN t.from_site_id = p_site THEN 'OUT' ELSE 'IN' END, api._transfer_state(p_tenant, t.id), t.sheet_no, t.dispatched_at, t.created_at,
             t.from_site_id, f.name, t.from_location_id, t.to_site_id, g.name, t.to_location_id,
             (SELECT jsonb_agg(jsonb_build_object('source_line_id', p.line_id, 'item_id', p.item_id, 'item_name', i.name, 'lot_id', p.lot_id, 'lot_code', z.lot_code, 'expiry_date', api._lot_expiry(p_tenant, z.id),
                        'base_uom_id', p.base_uom_id, 'sent_qty', trim_scale(p.base_qty)::text, 'received_qty', trim_scale(k.got)::text, 'returned_qty', trim_scale(k.back)::text, 'lost_qty', trim_scale(k.lost)::text,
                        'on_the_way_qty', trim_scale(p.base_qty - p.done_qty)::text) ORDER BY p.line_no, p.part_no)
                FROM api._transfer_parts(p_tenant, t.id) p JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = p.item_id LEFT JOIN inv.stock_lot z ON z.tenant_id = p_tenant AND z.id = p.lot_id
                CROSS JOIN LATERAL (SELECT coalesce(sum(x.base_qty) FILTER (WHERE e.kind IN ('RECEIVED','RECEIVED_LATER')), 0) AS got, coalesce(sum(x.base_qty) FILTER (WHERE e.kind = 'RETURNED'), 0) AS back,
                                           coalesce(sum(x.base_qty) FILTER (WHERE e.kind = 'LOST'), 0) AS lost
                                      FROM inv.transfer_event_line x JOIN inv.transfer_event e ON e.tenant_id = p_tenant AND e.id = x.parent_id WHERE x.tenant_id = p_tenant AND x.transfer_line_id = p.line_id) k),
             coalesce((SELECT jsonb_agg(jsonb_build_object('transfer_event_id', e.id, 'kind', e.kind, 'actual_at', e.actual_at, 'sheet_no', e.sheet_no, 'reason', e.reason,
                        'lines', (SELECT jsonb_agg(jsonb_build_object('source_line_id', x.transfer_line_id, 'base_qty', trim_scale(x.base_qty)::text) ORDER BY x.line_no)
                                    FROM inv.transfer_event_line x WHERE x.tenant_id = p_tenant AND x.parent_id = e.id)) ORDER BY e.created_at, e.id)
                FROM inv.transfer_event e WHERE e.tenant_id = p_tenant AND e.transfer_id = t.id), '[]'::jsonb)
        FROM inv.transfer t JOIN org.site f ON f.tenant_id = p_tenant AND f.id = t.from_site_id JOIN org.site g ON g.tenant_id = p_tenant AND g.id = t.to_site_id
       WHERE t.tenant_id = p_tenant AND (t.from_site_id = p_site OR t.to_site_id = p_site) ORDER BY t.created_at DESC, t.id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.stock_transfers(text, uuid, uuid) FROM PUBLIC;
ALTER FUNCTION api.stock_transfers(text, uuid, uuid) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.stock_transfers(text, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 10. registry: the K-130 path, then K-5
SELECT iam._promote_grantable_action('DispatchStock', 'dispatch_stock', '071', '209');
SELECT iam._promote_grantable_action('ConfirmReceipt', 'confirm_receipt', '071', '209');
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('SettleTransfer','MONETARY','settle_transfer','209','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('DispatchStock','MANDATORY','{dispatch_stock}','209','B04 W-03 C-029 DispatchStock r1: synthetic-only goods sent to another place of the business, stock and journal in one transaction'),
    ('ConfirmReceipt','MANDATORY','{confirm_receipt}','209','B04 W-03 C-030 ConfirmReceipt r1: synthetic-only goods that arrived, stock and journal in one transaction'),
    ('SettleTransfer','MANDATORY','{settle_transfer}','209','B04 W-03 SettleTransfer r1: synthetic-only goods that did not arrive, settled under a second person''s approval, stock and journal in one transaction');
