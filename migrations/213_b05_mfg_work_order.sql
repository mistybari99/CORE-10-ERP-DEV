-- 200 PROVISIONAL NUMBER (card B5-2 #188, first part; lane L1, C10-ENGINE), stacked on 196. The final number is set on issue #113 by the Integrator.
-- C-035 ReleaseWorkOrder r1, C-036 ConsumeInputs r1 and C-212 ReturnInputs r1: making goods, from the order to the materials in the pot. 201 finishes it.
-- Sources: BP_Command_Fields C-035, C-036, C-212; BP_Tables T-253, T-266, T-267, T-268; b05/design/contracts.json card B5-2; Center K-150, K-152 (3), K-153,
--   K-158; H-20.3, H-21.4, H-21.5, H-21.34; the readings this card needed are in the Center row named in its pull request.
--
-- WHAT IT IS. A work order says: this shop makes this much of this good by this recipe. Materials then leave the shelf for it and their value waits on
--   the account WORK_IN_PROGRESS until the goods are made (201). Nothing is an expense while the work runs.
--   C-035 {bom_version_id, site_id, planned_qty, output_item_id, planned_start}: no stock and no money moves. planned_qty is in the good's base unit.
--   C-036 {work_order_id, input_lines [{line_key, item_id, qty, uom_id, location_id, lot_id}], evidence_ids [one], actual_at}: Dr WORK_IN_PROGRESS / Cr the
--     inventory account of each good, at the moving average, one movement and one journal for every lot part, first expiry first out (K-153).
--   C-212 {work_order_id, issue_ref, lines [{line_key, source_line_id, item_id, qty, uom_id}], actual_at, evidence_id}: unused materials go back to the
--     place and the lot they came from, at the value they left with, in proportion; returning everything returns the value to the last digit.
-- WHAT DECIDES.
--   * AUTHORITY at the order's site, for all three. An unknown order, recipe or site reads as missing authority.
--   * THE SWITCH pack.production (K-150 (5), 196) is asked at the release only: a running order can always be finished.
--   * RECIPE: of the site's business, for this good, in force on planned_start. The order keeps it; a later revision does not change a released order.
--   * MATERIALS: only goods the recipe names (HELD otherwise). How much is not limited here: what was really used is written down, and 201 asks for a second
--     person when it is not what the recipe says.
--   * PLACE and PAPER: every place is of the order's site; one stock sheet (INPUT_USE or INPUT_RETURN) for one entry, and its number once at a site.
--   * TIME: nothing in the future; materials not before the order; a return not before its consumption and not after the goods were made.
--   * SECOND PERSON: none here, because goods only change their place inside the shop. The approval rule in force (or the default route of 132) is named in
--     every journal; without one the command is HELD.
-- STATE of an order: RELEASED, then IN_PROGRESS with its first material, then COMPLETED with its yield (201). It is worked out from what is recorded and a
--   guard refuses any other value.
-- The account WORK_IN_PROGRESS is fixed when the order is released, so one order never stands on two accounts.
-- NOT HERE: RecordYield (C-037, in 201) and TransformLot (C-038, in 202), operations and labour (wip_record.operation_ref and qty stay empty), serial numbers, cancelling an order (203), reserving
--   materials, work for another site. All are refused by name or have no field.
-- Synthetic only: every row and every command needs the live isolation context, as 159 to 196.
-- Lock order: request key, the order, the sheet number, account roles (shared), the profiles, the pools; as 159.
-- K-3: replaces ops.stock_sheet_schema and ops.stock_sheet_violation (194) by four more kinds of sheet (three here and in 201, one for 202), and api.set_account_role (189) by one more role; all
--   checked by hash. Renumbering: the file name and the '200' in the registry rows. Tests: tests/b05-transform-postgres.mjs.

DO $check$ BEGIN
    IF to_regclass('mfg.bom_line') IS NULL OR to_regprocedure('api._makes_goods(uuid,uuid,timestamptz)') IS NULL OR to_regprocedure('api._lock_stock_pools(uuid,uuid,uuid,uuid,uuid[])') IS NULL
       OR to_regprocedure('api._default_approval_route(uuid)') IS NULL OR to_regprocedure('api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '213 requires 132, 159, 166, 194 and 196' USING ERRCODE='55000'; END IF;
    IF to_regclass('mfg.work_order') IS NOT NULL OR EXISTS (SELECT FROM iam.grantable_action WHERE action_key IN ('ReleaseWorkOrder','ConsumeInputs','ReturnInputs')) THEN
        RAISE EXCEPTION '213 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='ops.stock_sheet_schema()'::regprocedure) IS DISTINCT FROM 'a40cba338e4e216e4b6768aa2faffeb643580c116c034231dc9242b044028eef'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='ops.stock_sheet_violation(bytea)'::regprocedure) IS DISTINCT FROM '655f857a652b43a448929951e9f5aab5499354b14577d5cd2d2d8b440e8dca0f'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='api.set_account_role(text,uuid,jsonb,text)'::regprocedure) IS DISTINCT FROM 'cb48e2540e5d93ab9ecf79d891c7c46e23043b8e7673d11484d39831bfb94719' THEN
        RAISE EXCEPTION '213 base differs from the reviewed 189 / 194 bodies' USING ERRCODE='55000'; END IF;
    IF (SELECT array_agg(DISTINCT m[1] ORDER BY m[1]) FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([A-Z_]+)''', 'g') m
         WHERE c.conrelid='fin.account_role_assignment'::regclass AND c.conname='ara_role_known') IS DISTINCT FROM
       ARRAY['CASH_ON_HAND','CASH_OVER_SHORT','COST_OF_GOODS','CUSTOMER_ADVANCE','CUSTOMER_RECEIVABLE','GOODS_RECEIVED_NOT_INVOICED','INVENTORY','OPENING_EQUITY','OWNER_SUSPENSE','SALES_DISCOUNT','SALES_REVENUE','STOCK_COUNT_DIFFERENCE','STOCK_WASTE','SUPPLIER_ADVANCE','SUPPLIER_PAYABLE'] THEN
        RAISE EXCEPTION '213 knows other account roles than the ones it extends' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. four more kinds of stock sheet
CREATE OR REPLACE FUNCTION ops.stock_sheet_schema() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('schema_id','e5.stock-sheet.synthetic.r1','recovered_original',false,
        'label','SYNTHETIC-ONLY sheet of a stock issue, a waste, a count, a corrected lot date, a step of a work order or a transformation (Center K-152 (3))',
        'kind','STOCK_SHEET','subject_kind','STOCK_SHEET_INTENT','intent_kind','STOCK_SHEET','target_key','stock_sheet',
        'wire','0.24r-evidence-pair-design','authority_action','RegisterStockSheetEvidence','media_types',jsonb_build_array('application/json'),
        'max_bytes',65536,'content','UTF-8 JSON object {schema, label, sheet_no, sheet_kind}; sha256(bytes) = expected_content_hash = intent target_digest',
        'sheet_kinds',jsonb_build_array('ISSUE','WASTE','COUNT','LOT_DATE','INPUT_USE','INPUT_RETURN','YIELD','TRANSFORM'),'one_artifact_per_intent',true,'synthetic_context_required',true)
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
    IF jsonb_typeof(d->'sheet_kind') IS DISTINCT FROM 'string' OR d->>'sheet_kind' NOT IN ('ISSUE','WASTE','COUNT','LOT_DATE','INPUT_USE','INPUT_RETURN','YIELD','TRANSFORM') THEN RETURN 'sheet_kind'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 2. the account role WORK_IN_PROGRESS: an ASSET with an account of its own
ALTER TABLE fin.account_role_assignment DROP CONSTRAINT ara_role_known;
ALTER TABLE fin.account_role_assignment ADD CONSTRAINT ara_role_known CHECK (role_key IN ('INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE',
        'STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE','SUPPLIER_ADVANCE','CASH_OVER_SHORT','CASH_ON_HAND','OWNER_SUSPENSE','SALES_REVENUE','SALES_DISCOUNT','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE','WORK_IN_PROGRESS'));
CREATE OR REPLACE FUNCTION api.set_account_role(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (assignment_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        iso text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        own text[] := ARRAY['INVENTORY','SUPPLIER_ADVANCE','GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OPENING_EQUITY','CASH_ON_HAND','OWNER_SUSPENSE','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE','WORK_IN_PROGRESS'];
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
    kinds := CASE WHEN rk IN ('INVENTORY','SUPPLIER_ADVANCE','CASH_ON_HAND','CUSTOMER_RECEIVABLE','WORK_IN_PROGRESS') THEN ARRAY['ASSET'] WHEN rk IN ('GOODS_RECEIVED_NOT_INVOICED','SUPPLIER_PAYABLE','OWNER_SUSPENSE','CUSTOMER_ADVANCE') THEN ARRAY['LIABILITY']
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

-- ---------------------------------------------------------------- 3. storage
CREATE TABLE mfg.work_order (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    site_id uuid NOT NULL,
    bom_version_ref uuid NOT NULL,
    output_item_id uuid NOT NULL,
    planned_qty numeric(38,12) NOT NULL CONSTRAINT work_order_makes_something CHECK (planned_qty > 0),
    state text NOT NULL CONSTRAINT work_order_state_known CHECK (state IN ('RELEASED','IN_PROGRESS','COMPLETED')),
    work_order_no bigint NOT NULL CHECK (work_order_no >= 1),              -- a running number of the site
    planned_start timestamptz NOT NULL CHECK (isfinite(planned_start)),
    business_id uuid NOT NULL,
    entity_id uuid NOT NULL,
    wip_account_id uuid NOT NULL,                                          -- where the materials wait, fixed at the release
    occurrence_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT work_order_one_number UNIQUE (tenant_id, site_id, work_order_no),
    CONSTRAINT work_order_one_occurrence UNIQUE (tenant_id, occurrence_id),
    FOREIGN KEY (tenant_id, site_id) REFERENCES org.site(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, bom_version_ref) REFERENCES mfg.bom(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, output_item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, wip_account_id) REFERENCES fin.account(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX work_order_bom ON mfg.work_order (tenant_id, bom_version_ref);
CREATE INDEX work_order_item ON mfg.work_order (tenant_id, output_item_id);
CREATE INDEX work_order_business ON mfg.work_order (tenant_id, business_id);
CREATE INDEX work_order_entity ON mfg.work_order (tenant_id, entity_id);
CREATE INDEX work_order_wip_account ON mfg.work_order (tenant_id, wip_account_id);
CREATE INDEX work_order_marker ON mfg.work_order (synthetic_marker_id);

CREATE TABLE mfg.wip_record (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    work_order_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    operation_ref uuid CONSTRAINT wip_record_operation_held CHECK (operation_ref IS NULL),                          -- no operation has a record yet (PM1)
    qty numeric(38,12) CONSTRAINT wip_record_qty_held CHECK (qty IS NULL),                                          -- materials of many units have no one quantity
    kind text NOT NULL CONSTRAINT wip_record_kind_known CHECK (kind = 'CONSUMED'),
    evidence_ref uuid NOT NULL,
    sheet_no text NOT NULL CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    UNIQUE (tenant_id, id),
    CONSTRAINT wip_record_one_sheet UNIQUE (tenant_id, evidence_ref),
    CONSTRAINT wip_record_one_occurrence UNIQUE (tenant_id, occurrence_id),
    FOREIGN KEY (tenant_id, work_order_id) REFERENCES mfg.work_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX wip_record_order ON mfg.wip_record (tenant_id, work_order_id);
CREATE INDEX wip_record_sheet_no ON mfg.wip_record (tenant_id, sheet_no);

CREATE TABLE mfg.wip_input_line (                                          -- one row for every lot part that left the shelf
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    parent_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    line_key text NOT NULL CHECK (line_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    item_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty > 0),                           -- of the whole line, as it was entered
    uom_id uuid NOT NULL,
    lot_id uuid,
    serial_ids jsonb CONSTRAINT wip_input_line_serial_held CHECK (serial_ids IS NULL),
    source_line_id uuid CONSTRAINT wip_input_line_source_held CHECK (source_line_id IS NULL),
    location_id uuid NOT NULL,
    source_line_id_kind text CONSTRAINT wip_input_line_source_kind_held CHECK (source_line_id_kind IS NULL),
    part_no bigint NOT NULL CHECK (part_no >= 1),
    base_qty numeric(38,12) NOT NULL CHECK (base_qty > 0),                 -- of this part, in the good's base unit
    value numeric(38,8) NOT NULL CHECK (value > 0),
    movement_id uuid NOT NULL,
    UNIQUE (tenant_id, id),
    CONSTRAINT wip_input_line_one_part UNIQUE (tenant_id, parent_id, line_no, part_no),
    CONSTRAINT wip_input_line_one_movement UNIQUE (tenant_id, movement_id),
    FOREIGN KEY (tenant_id, parent_id) REFERENCES mfg.wip_record(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT wip_input_line_lot_of_item FOREIGN KEY (tenant_id, item_id, lot_id) REFERENCES inv.stock_lot(tenant_id, item_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, location_id) REFERENCES org.location(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, movement_id) REFERENCES inv.movement(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX wip_input_line_lot ON mfg.wip_input_line (tenant_id, item_id, lot_id);
CREATE INDEX wip_input_line_uom ON mfg.wip_input_line (tenant_id, uom_id);
CREATE INDEX wip_input_line_location ON mfg.wip_input_line (tenant_id, location_id);

CREATE TABLE mfg.input_return (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    occurrence_id uuid NOT NULL,
    version bigint NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    state text NOT NULL CONSTRAINT input_return_posted CHECK (state = 'RETURNED'),
    work_order_id uuid NOT NULL,
    issue_ref uuid NOT NULL,                                               -- the consumption (mfg.wip_record) these goods left with
    lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 1000),
    actual_at timestamptz NOT NULL CHECK (isfinite(actual_at)),
    evidence_id uuid NOT NULL,
    sheet_no text NOT NULL CHECK (sheet_no COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id, id),
    CONSTRAINT input_return_one_sheet UNIQUE (tenant_id, evidence_id),
    CONSTRAINT input_return_one_occurrence UNIQUE (tenant_id, occurrence_id),
    FOREIGN KEY (tenant_id, work_order_id) REFERENCES mfg.work_order(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, issue_ref) REFERENCES mfg.wip_record(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX input_return_order ON mfg.input_return (tenant_id, work_order_id);
CREATE INDEX input_return_issue ON mfg.input_return (tenant_id, issue_ref);
CREATE INDEX input_return_sheet_no ON mfg.input_return (tenant_id, sheet_no);

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['mfg.work_order','mfg.wip_record','mfg.wip_input_line','mfg.input_return'] LOOP
        EXECUTE format('CREATE TRIGGER guard_b05_producer BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION mfg.guard_b05_producer()', t);
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        IF t <> 'mfg.work_order' THEN
            EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
            EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL)', t);
            EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND sas.live_synthetic_marker() IS NOT NULL)', t);
        END IF;
    END LOOP;
END $$;
CREATE POLICY c10_definer_select ON mfg.work_order FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON mfg.work_order FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_update ON mfg.work_order FOR UPDATE TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()))
    WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
GRANT UPDATE (state, version, updated_at) ON mfg.work_order TO c10_definer;

-- ---------------------------------------------------------------- 4. the state of an order is worked out, never chosen
-- 201 replaces this body: an order with its yield is COMPLETED
CREATE FUNCTION api._work_order_state(p_tenant uuid, p_order uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.work_order_id = p_order) THEN 'IN_PROGRESS' ELSE 'RELEASED' END
$$;
-- no entry of an order is dated before this moment
CREATE FUNCTION api._work_order_open_from(p_tenant uuid, p_order uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT least(o.created_at, o.planned_start) FROM mfg.work_order o WHERE o.tenant_id = p_tenant AND o.id = p_order
$$;
-- an order that is finished takes no further entry
CREATE FUNCTION api._require_open_order(p_state text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_state = 'COMPLETED' THEN RAISE EXCEPTION 'work_order_completed' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION mfg.guard_work_order_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' OR to_jsonb(NEW) - ARRAY['state','version','updated_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['state','version','updated_at']
       OR NEW.version <> OLD.version + 1 OR NEW.updated_at < OLD.updated_at THEN
        RAISE EXCEPTION 'work_order identity is immutable' USING ERRCODE='23514'; END IF;
    IF NEW.state = OLD.state OR NEW.state IS DISTINCT FROM api._work_order_state(NEW.tenant_id, NEW.id) THEN
        RAISE EXCEPTION 'work_order_state_not_derived' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mfg.guard_work_order_state() FROM PUBLIC;
CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON mfg.work_order
    FOR EACH STATEMENT WHEN (current_user <> 'c10_definer') EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER guard_work_order_state BEFORE UPDATE ON mfg.work_order FOR EACH ROW EXECUTE FUNCTION mfg.guard_work_order_state();

-- ---------------------------------------------------------------- 5. what the commands share (private; they write nothing)
-- the current scope of a site, or null
CREATE FUNCTION api._site_scope(p_tenant uuid, p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT x.id FROM iam.scope_registry x WHERE x.tenant_id = p_tenant AND x.scope_kind = 'SITE' AND x.site_id = p_site
       AND x.valid_from <= statement_timestamp() AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND EXISTS (SELECT FROM iam.scope_chain(p_tenant, x.id)) LIMIT 1
$$;

-- the paper of an entry on a work order and the order's place on that day: the number on the sheet. The caller has asked for authority already.
CREATE FUNCTION api._production_sheet(p_tenant uuid, p_sheet uuid, p_kind text, p_order mfg.work_order, p_act timestamptz, p_at timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE sit uuid; doc jsonb;
BEGIN
    SELECT r.site_id, convert_from(a.object_bytes, 'UTF8')::jsonb INTO sit, doc FROM ops.artifact_provenance p
      JOIN ops.evidence_artifact a ON a.tenant_id = p.tenant_id AND a.id = p.artifact_id
      JOIN iam.scope_registry r ON r.tenant_id = p.tenant_id AND r.id = p.scope_id
     WHERE p.tenant_id = p_tenant AND p.artifact_id = p_sheet AND p.kind = 'STOCK_SHEET';
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_sheet_unknown' USING ERRCODE='23503'; END IF;
    IF doc->>'sheet_kind' <> p_kind THEN RAISE EXCEPTION 'stock_sheet_of_another_kind' USING ERRCODE='23514'; END IF;
    IF sit IS DISTINCT FROM p_order.site_id THEN RAISE EXCEPTION 'stock_sheet_of_another_site' USING ERRCODE='23514'; END IF;
    IF org.site_state(p_tenant, sit, p_act) IS DISTINCT FROM 'ACTIVE' OR org.site_state(p_tenant, sit, p_at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'stock_site_not_active' USING ERRCODE='23514'; END IF;
    RETURN doc->>'sheet_no';
END $$;

CREATE FUNCTION api._production_location(p_tenant uuid, p_order mfg.work_order, p_location uuid, p_act timestamptz) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM org.location l WHERE l.tenant_id = p_tenant AND l.id = p_location AND l.site_id = p_order.site_id AND l.state = 'ACTIVE' AND l.effective_from <= p_act) THEN
        RAISE EXCEPTION 'stock_location_unknown' USING ERRCODE='23503'; END IF;
END $$;

-- the approval rule every journal of these commands names: the default route while no setting was ever adopted (132), else the setting in force
CREATE FUNCTION api._production_policy(p_tenant uuid, p_action text, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE pv uuid;
BEGIN
    IF pol.default_route_applies(p_tenant, p_action) THEN SELECT d.id INTO pv FROM api._default_approval_route(p_tenant) d;
    ELSE SELECT x.policy_version_id INTO pv FROM pol.effective_approval_settings(p_tenant, mdm._tenant_root(p_tenant), p_action, p_at) x; END IF;
    IF pv IS NULL THEN
        RAISE EXCEPTION 'HELD: PRODUCTION_POLICY_HELD: no approval policy is in force for %; re-entry its settings at the tenant root', p_action USING ERRCODE='55000'; END IF;
    RETURN pv;
END $$;

-- the part of a value that belongs to p_part of p_whole, half-up at 8 places with whole numbers only
CREATE FUNCTION api._value_share(p_value numeric, p_part numeric, p_whole numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_part = p_whole THEN p_value ELSE trim_scale(div(2 * p_value * p_part * 100000000 + p_whole, 2 * p_whole) * 0.00000001) END
$$;

-- every lot part that went into an order, and how much of it came back
CREATE FUNCTION api._work_order_inputs(p_tenant uuid, p_order uuid)
RETURNS TABLE (line_id uuid, record_id uuid, recorded_at timestamptz, line_no bigint, part_no bigint, item_id uuid, lot_id uuid, location_id uuid, base_qty numeric, value numeric,
               returned_qty numeric, returned_value numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    WITH back AS MATERIALIZED (SELECT (l->>'source_line_id')::uuid AS id, sum((l->>'base_qty')::numeric) AS qty, sum((l->>'value')::numeric) AS val
                                 FROM mfg.input_return r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l WHERE r.tenant_id = p_tenant AND r.work_order_id = p_order GROUP BY 1)
    SELECT l.id, r.id, r.created_at, l.line_no, l.part_no, l.item_id, l.lot_id, l.location_id, l.base_qty, l.value, coalesce(b.qty, 0), coalesce(b.val, 0)
      FROM mfg.wip_record r JOIN mfg.wip_input_line l ON l.tenant_id = p_tenant AND l.parent_id = r.id LEFT JOIN back b ON b.id = l.id
     WHERE r.tenant_id = p_tenant AND r.work_order_id = p_order
$$;

-- one line of goods in the common form of these commands: {line_key, item_id, uom_id, qty}; NULL when it is malformed
CREATE FUNCTION api._production_line(p_line jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE l jsonb := p_line; ok boolean;
BEGIN
    ok := jsonb_typeof(l) = 'object' AND ops._s4_key(l->'line_key') AND ops._s4_uuid(l->'item_id') AND ops._s4_uuid(l->'uom_id')
          AND jsonb_typeof(l->'qty') = 'string' AND (l->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
    IF NOT coalesce(ok, false) THEN RETURN NULL; END IF;
    IF (l->>'qty')::numeric = 0 THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('line_key', l->>'line_key', 'item_id', l->>'item_id', 'uom_id', l->>'uom_id', 'qty', trim_scale((l->>'qty')::numeric)::text);
END $$;

-- a moment as it is written in a request; NULL when it is malformed
CREATE FUNCTION api._production_moment(p_value jsonb) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE t timestamptz;
BEGIN
    IF jsonb_typeof(p_value) IS DISTINCT FROM 'string'
       OR (p_value#>>'{}') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN RETURN NULL; END IF;
    BEGIN t := (p_value#>>'{}')::timestamptz; EXCEPTION WHEN others THEN RETURN NULL; END;
    RETURN CASE WHEN isfinite(t) THEN t END;
END $$;

-- ---------------------------------------------------------------- 6. the requests in one canonical form (no table read)
CREATE FUNCTION api._release_work_order_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object'
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('bom_version_id','site_id','planned_qty','output_item_id','planned_start'))
          AND ops._s4_uuid(q->'bom_version_id') AND ops._s4_uuid(q->'site_id') AND ops._s4_uuid(q->'output_item_id')
          AND jsonb_typeof(q->'planned_qty') = 'string' AND (q->>'planned_qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})([.][0-9]{1,12})?$';
    IF coalesce(ok, false) THEN t := api._production_moment(q->'planned_start'); END IF;
    IF t IS NULL OR (q->>'planned_qty')::numeric = 0 THEN RAISE EXCEPTION 'release_work_order_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('bom_version_id', q->>'bom_version_id', 'site_id', q->>'site_id', 'output_item_id', q->>'output_item_id',
        'planned_qty', trim_scale((q->>'planned_qty')::numeric)::text, 'planned_start', api._instant(t));
END $$;

CREATE FUNCTION api._consume_inputs_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; c jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; k text; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object' AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('work_order_id','input_lines','evidence_ids','actual_at'))
          AND ops._s4_uuid(q->'work_order_id') AND jsonb_typeof(q->'input_lines') = 'array' AND jsonb_array_length(q->'input_lines') BETWEEN 1 AND 1000
          AND jsonb_typeof(q->'evidence_ids') = 'array' AND jsonb_array_length(q->'evidence_ids') BETWEEN 1 AND 1000
          AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'evidence_ids') x WHERE NOT coalesce(ops._s4_uuid(x), false));
    IF coalesce(ok, false) AND coalesce(jsonb_typeof(q->'actual_at'), 'null') <> 'null' THEN t := api._production_moment(q->'actual_at'); ok := t IS NOT NULL; END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'consume_inputs_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'input_lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        c := api._production_line(l);
        ok := c IS NOT NULL AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'))
              AND ops._s4_uuid(l->'location_id') AND (coalesce(jsonb_typeof(l->'lot_id'), 'null') = 'null' OR ops._s4_uuid(l->'lot_id'));
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'consume_inputs_request_invalid' USING ERRCODE='23514'; END IF;
        FOREACH k IN ARRAY ARRAY['serial_ids','source_line_id'] LOOP
            IF coalesce(jsonb_typeof(l->k), 'null') <> 'null' AND k <> ALL (held) THEN held := held || k; END IF;
        END LOOP;
        lines := lines || jsonb_build_array(c || jsonb_build_object('location_id', l->>'location_id') || jsonb_strip_nulls(jsonb_build_object('lot_id', l->>'lot_id')));
    END LOOP;
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'consume_inputs_request_invalid' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'evidence_ids') > 1 THEN held := held || 'a second evidence_id'::text; END IF;
    RETURN jsonb_build_object('work_order_id', q->>'work_order_id', 'lines', lines, 'evidence_id', q->'evidence_ids'->>0, 'actual_at', api._instant(t), 'held', to_jsonb(held));
END $$;

CREATE FUNCTION api._return_inputs_request(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE q jsonb := p_request; ok boolean; l jsonb; c jsonb; lines jsonb := '[]'::jsonb; held text[] := '{}'; t timestamptz;
BEGIN
    ok := jsonb_typeof(q) = 'object' AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) x WHERE x NOT IN ('work_order_id','issue_ref','lines','actual_at','evidence_id'))
          AND ops._s4_uuid(q->'work_order_id') AND ops._s4_uuid(q->'issue_ref') AND ops._s4_uuid(q->'evidence_id')
          AND jsonb_typeof(q->'lines') = 'array' AND jsonb_array_length(q->'lines') BETWEEN 1 AND 1000;
    IF coalesce(ok, false) THEN t := api._production_moment(q->'actual_at'); END IF;
    IF t IS NULL THEN RAISE EXCEPTION 'return_inputs_request_invalid' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY z(x, o) ORDER BY o LOOP
        c := api._production_line(l);
        ok := c IS NOT NULL AND NOT EXISTS (SELECT FROM jsonb_object_keys(l) x WHERE x NOT IN ('line_key','item_id','qty','uom_id','lot_id','serial_ids','source_line_id','location_id'))
              AND ops._s4_uuid(l->'source_line_id') AND (coalesce(jsonb_typeof(l->'lot_id'), 'null') = 'null' OR ops._s4_uuid(l->'lot_id'))
              AND (coalesce(jsonb_typeof(l->'location_id'), 'null') = 'null' OR ops._s4_uuid(l->'location_id'));
        IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'return_inputs_request_invalid' USING ERRCODE='23514'; END IF;
        IF coalesce(jsonb_typeof(l->'serial_ids'), 'null') <> 'null' THEN held := ARRAY['serial_ids']; END IF;
        lines := lines || jsonb_build_array(c || jsonb_build_object('source_line_id', l->>'source_line_id') || jsonb_strip_nulls(jsonb_build_object('lot_id', l->>'lot_id', 'location_id', l->>'location_id')));
    END LOOP;
    -- one line for one part that left: two would leave open which one is the rest
    IF (SELECT count(DISTINCT x->>'line_key') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines)
       OR (SELECT count(DISTINCT x->>'source_line_id') FROM jsonb_array_elements(lines) x) <> jsonb_array_length(lines) THEN
        RAISE EXCEPTION 'return_inputs_request_invalid' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object('work_order_id', q->>'work_order_id', 'issue_ref', q->>'issue_ref', 'lines', lines, 'actual_at', api._instant(t), 'evidence_id', q->>'evidence_id', 'held', to_jsonb(held));
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_work_order_state','_require_open_order','_work_order_open_from','_site_scope','_production_sheet',
             '_production_location','_production_policy','_value_share','_work_order_inputs','_production_line','_production_moment','_release_work_order_request','_consume_inputs_request','_return_inputs_request') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 7. C-035 ReleaseWorkOrder r1
CREATE FUNCTION api.release_work_order(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        b record; biz uuid; ent uuid; ps timestamptz; prof mdm.business_item_profile; wip uuid; n bigint; mk uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'release_work_order_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._release_work_order_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReleaseWorkOrder acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReleaseWorkOrder', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site; an unknown site is refused as authority (no existence oracle)
    sc := api._site_scope(p_tenant, (q->>'site_id')::uuid);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ReleaseWorkOrder');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReleaseWorkOrder');
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReleaseWorkOrder', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'work_order_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.work_order'
               AND a.subject_id = (prior.result_projection->>'work_order_id')::uuid AND a.action_key = 'ReleaseWorkOrder'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one release of a site at a time: the running number
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order.no:' || p_tenant::text || ':' || (q->>'site_id'), 0));
    at := clock_timestamp(); ps := timestamptz 'epoch' + (q->>'planned_start')::bigint * interval '1 microsecond';
    IF ps NOT BETWEEN at - interval '366 days' AND at + interval '366 days' THEN RAISE EXCEPTION 'work_order_start_out_of_range' USING ERRCODE='23514'; END IF;
    SELECT x.business_id INTO biz FROM org.site x WHERE x.tenant_id = p_tenant AND x.id = (q->>'site_id')::uuid;
    IF org.site_state(p_tenant, (q->>'site_id')::uuid, at) IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'work_order_site_not_active' USING ERRCODE='23514'; END IF;
    -- the recipe: of this business (another one reads as unknown), for this good, and the one in force when the work starts
    SELECT x.id, x.output_item_id, x.revision, x.effective_from, i.base_uom_id INTO b FROM mfg.bom x JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = x.output_item_id
     WHERE x.tenant_id = p_tenant AND x.id = (q->>'bom_version_id')::uuid AND x.business_id = biz;
    IF NOT FOUND THEN RAISE EXCEPTION 'work_order_recipe_unknown' USING ERRCODE='23503'; END IF;
    IF b.output_item_id <> (q->>'output_item_id')::uuid THEN RAISE EXCEPTION 'work_order_recipe_of_another_item' USING ERRCODE='23514'; END IF;
    IF b.effective_from > ps OR EXISTS (SELECT FROM mfg.bom x WHERE x.tenant_id = p_tenant AND x.business_id = biz AND x.output_item_id = b.output_item_id
                                          AND x.revision > b.revision AND x.effective_from <= ps) THEN
        RAISE EXCEPTION 'work_order_recipe_not_in_force' USING ERRCODE='23514'; END IF;
    IF NOT api._makes_goods(p_tenant, biz, at) THEN
        RAISE EXCEPTION 'HELD: PRODUCTION_CAPABILITY_HELD: the business does not have the production capability pack.production; re-entry SetBusinessOption pack.production for the business' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('mdm.business_item_profile:' || p_tenant::text || ':' || biz::text || ':' || b.output_item_id::text, 0));
    prof := api._item_profile_at(p_tenant, biz, b.output_item_id, at);
    IF NOT prof.can_manufacture OR NOT prof.can_stock THEN RAISE EXCEPTION 'work_order_output_not_made_here' USING ERRCODE='23514'; END IF;
    PERFORM api._stock_base_quantity(p_tenant, b.output_item_id, b.base_uom_id, (q->>'planned_qty')::numeric, at, at);      -- a quantity the unit can carry
    SELECT e.id INTO ent FROM org.business_entity be JOIN org.legal_entity e ON e.tenant_id = be.tenant_id AND e.id = be.entity_id
     WHERE be.tenant_id = p_tenant AND be.business_id = biz AND be.association_period @> at;
    IF NOT FOUND THEN RAISE EXCEPTION 'work_order_business_not_of_entity' USING ERRCODE='23514'; END IF;
    wip := api._account_role_at(p_tenant, ent, biz, 'WORK_IN_PROGRESS', at);
    SELECT coalesce(max(x.work_order_no), 0) + 1 INTO n FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.site_id = (q->>'site_id')::uuid;
    mk := sas.live_synthetic_marker();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mfg.work_order',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO mfg.work_order (id,tenant_id,version,created_at,updated_at,site_id,bom_version_ref,output_item_id,planned_qty,state,work_order_no,planned_start,business_id,entity_id,
                                wip_account_id,occurrence_id,synthetic_marker_id)
      VALUES (rid,p_tenant,1,at,at,(q->>'site_id')::uuid,b.id,b.output_item_id,(q->>'planned_qty')::numeric,'RELEASED',n,ps,biz,ent,wip,occ,mk);
    res := jsonb_build_object('work_order_id', rid, 'state', 'RELEASED', 'work_order_no', n, 'site_id', q->>'site_id', 'bom_id', b.id);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReleaseWorkOrder',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c35.release-work-order.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ReleaseWorkOrder', 'mfg.work_order', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.release_work_order(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.release_work_order(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.release_work_order(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 8. C-036 ConsumeInputs r1
CREATE FUNCTION api.consume_inputs(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        wo mfg.work_order; act timestamptz; no text; pv uuid; ln jsonb; b jsonb; pt jsonb; lt jsonb; bs record; out jsonb; n int := 0; k int; mids uuid[] := '{}'; jids uuid[] := '{}';
        total numeric := 0; st text; msg text; det text; hin text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'consume_inputs_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._consume_inputs_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ConsumeInputs acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ConsumeInputs', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site of the order; an unknown order is refused as authority (no existence oracle)
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'work_order_id')::uuid;
    sc := api._site_scope(p_tenant, wo.site_id);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ConsumeInputs');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ConsumeInputs');
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.wip_record.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ConsumeInputs', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'wip_record_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.wip_record'
               AND a.subject_id = (prior.result_projection->>'wip_record_id')::uuid AND a.action_key = 'ConsumeInputs'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: CONSUME_MEMBER_HELD: ConsumeInputs r1 does not carry %; re-entry the serial card, or a rule for more than one sheet',
            (SELECT string_agg(z, ', ' ORDER BY ord) FROM jsonb_array_elements_text(q->'held') WITH ORDINALITY t(z, ord)) USING ERRCODE='55000'; END IF;
    -- one entry of an order at a time; its state is read under the lock
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order:' || p_tenant::text || ':' || wo.id::text, 0));
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = wo.id;
    PERFORM api._require_open_order(wo.state);
    at := clock_timestamp(); act := coalesce(timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond', at);
    IF act > at THEN RAISE EXCEPTION 'consume_date_in_future' USING ERRCODE='23514'; END IF;
    IF act < api._work_order_open_from(p_tenant, wo.id) THEN RAISE EXCEPTION 'consume_before_the_order' USING ERRCODE='23514'; END IF;
    no := api._production_sheet(p_tenant, (q->>'evidence_id')::uuid, 'INPUT_USE', wo, act, at);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || wo.site_id::text || ':INPUT_USE:' || no, 0));
    IF EXISTS (SELECT FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.evidence_ref = (q->>'evidence_id')::uuid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM mfg.wip_record x JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = x.work_order_id AND o.site_id = wo.site_id WHERE x.tenant_id = p_tenant AND x.sheet_no = no) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    pv := api._production_policy(p_tenant, 'ConsumeInputs', at);
    PERFORM api._lock_stock_pools(p_tenant, wo.entity_id, wo.business_id, wo.site_id, ARRAY(SELECT (x->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') x));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mfg.wip_record',rid::text,h,w.actor_id,act,at,'RECORDED');
    INSERT INTO mfg.wip_record (id,tenant_id,version,created_at,updated_at,work_order_id,occurrence_id,operation_ref,qty,kind,evidence_ref,sheet_no,actual_at)
      VALUES (rid,p_tenant,1,at,at,wo.id,occ,NULL,NULL,'CONSUMED',(q->>'evidence_id')::uuid,no,act);
    BEGIN
        FOR ln IN SELECT x FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(x, o) ORDER BY o LOOP
            n := n + 1;
            IF NOT EXISTS (SELECT FROM mfg.bom_line x WHERE x.tenant_id = p_tenant AND x.bom_id = wo.bom_version_ref AND x.item_id = (ln->>'item_id')::uuid) THEN
                RAISE EXCEPTION 'HELD: INPUT_NOT_IN_RECIPE_HELD: the recipe of this order does not name these goods; re-entry a new revision of the recipe and an order for it, or a rule for substitutes' USING ERRCODE='55000'; END IF;
            PERFORM api._production_location(p_tenant, wo, (ln->>'location_id')::uuid, act);
            b := api._stock_base_quantity(p_tenant, (ln->>'item_id')::uuid, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, act, at);
            pt := api._issue_lot_split(p_tenant, wo.entity_id, wo.business_id, (ln->>'item_id')::uuid, (ln->>'location_id')::uuid, (b->>'base_qty')::numeric, (ln->>'lot_id')::uuid, act);
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, wo.entity_id, wo.business_id, (ln->>'item_id')::uuid, wo.site_id);
            IF bs.inventory_account_id IS NULL THEN RAISE EXCEPTION 'stock_negative_not_allowed' USING ERRCODE='23514'; END IF;   -- nothing ever came in
            PERFORM api._item_profile_at(p_tenant, wo.business_id, (ln->>'item_id')::uuid, at);   -- set aside since that day: refused by name; the engine asks for the day itself
            k := 0;
            FOR lt IN SELECT x FROM jsonb_array_elements(pt) WITH ORDINALITY t(x, o) ORDER BY o LOOP
                k := k + 1;
                out := api._post_stock_movement(p_tenant, occ, 'mfg.wip_input_line:' || n || '.' || k, pv, act,
                         jsonb_build_object('direction', 'ISSUE', 'entity_id', wo.entity_id, 'business_id', wo.business_id, 'location_id', ln->>'location_id', 'item_id', ln->>'item_id',
                            'uom_id', b->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', wo.wip_account_id, 'method_version_ref', bs.method_version_ref) || lt, NULL);
                PERFORM api._aud_context(p_tenant);
                mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + (out->>'value')::numeric;
                INSERT INTO mfg.wip_input_line (id,tenant_id,parent_id,line_no,line_key,item_id,qty,uom_id,lot_id,serial_ids,source_line_id,location_id,source_line_id_kind,part_no,base_qty,value,movement_id)
                  VALUES (gen_random_uuid(),p_tenant,rid,n,ln->>'line_key',(ln->>'item_id')::uuid,(ln->>'qty')::numeric,(ln->>'uom_id')::uuid,(lt->>'lot_id')::uuid,NULL,NULL,(ln->>'location_id')::uuid,NULL,k,
                          (lt->>'qty')::numeric,(out->>'value')::numeric,(out->>'movement_id')::uuid);
            END LOOP;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    UPDATE mfg.work_order o SET state = 'IN_PROGRESS', version = o.version + 1, updated_at = greatest(at, o.updated_at) WHERE o.tenant_id = p_tenant AND o.id = wo.id AND o.state = 'RELEASED';
    res := jsonb_build_object('wip_record_id', rid, 'state', 'CONSUMED', 'work_order_id', wo.id, 'site_id', wo.site_id, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids),
             'total', trim_scale(total)::text, 'policy_version_id', pv);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ConsumeInputs',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c36.consume-inputs.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ConsumeInputs', 'mfg.wip_record', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.consume_inputs(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.consume_inputs(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.consume_inputs(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 9. C-212 ReturnInputs r1
CREATE FUNCTION api.return_inputs(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb; h char(64); sc uuid; w record; prior ops.command_receipt; at timestamptz; s bigint; res jsonb;
        rid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        wo mfg.work_order; cons mfg.wip_record; act timestamptz; no text; pv uuid; ln jsonb; b jsonb; src record; bs record; out jsonb; x numeric; val numeric; n int := 0; lines jsonb := '[]'::jsonb;
        mids uuid[] := '{}'; jids uuid[] := '{}'; total numeric := 0; st text; msg text; det text; hin text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'return_inputs_request_invalid' USING ERRCODE='23514'; END IF;
    q := api._return_inputs_request(p_request);
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: ReturnInputs acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', 'ReturnInputs', 'tenant_id', p_tenant, 'request', q));
    PERFORM api._aud_context(p_tenant);
    -- authority at the site of the order; an unknown order is refused as authority (no existence oracle)
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = (q->>'work_order_id')::uuid;
    sc := api._site_scope(p_tenant, wo.site_id);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ReturnInputs');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReturnInputs');
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.input_return.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, 'ReturnInputs', p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'input_return_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mfg.input_return'
               AND a.subject_id = (prior.result_projection->>'input_return_id')::uuid AND a.action_key = 'ReturnInputs'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF jsonb_array_length(q->'held') > 0 THEN
        RAISE EXCEPTION 'HELD: INPUT_RETURN_MEMBER_HELD: ReturnInputs r1 does not carry serial_ids; re-entry the serial card' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mfg.work_order:' || p_tenant::text || ':' || wo.id::text, 0));
    SELECT * INTO wo FROM mfg.work_order x WHERE x.tenant_id = p_tenant AND x.id = wo.id;
    PERFORM api._require_open_order(wo.state);      -- their value is in the goods now
    SELECT * INTO cons FROM mfg.wip_record x WHERE x.tenant_id = p_tenant AND x.id = (q->>'issue_ref')::uuid AND x.work_order_id = wo.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'input_return_issue_unknown' USING ERRCODE='23503'; END IF;
    at := clock_timestamp(); act := timestamptz 'epoch' + (q->>'actual_at')::bigint * interval '1 microsecond';
    IF act > at THEN RAISE EXCEPTION 'input_return_date_in_future' USING ERRCODE='23514'; END IF;
    IF act < greatest(cons.actual_at, api._work_order_open_from(p_tenant, wo.id)) THEN RAISE EXCEPTION 'input_return_before_its_issue' USING ERRCODE='23514'; END IF;
    no := api._production_sheet(p_tenant, (q->>'evidence_id')::uuid, 'INPUT_RETURN', wo, act, at);
    PERFORM pg_advisory_xact_lock(hashtextextended('inv.stock_sheet:' || p_tenant::text || ':' || wo.site_id::text || ':INPUT_RETURN:' || no, 0));
    IF EXISTS (SELECT FROM mfg.input_return z WHERE z.tenant_id = p_tenant AND z.evidence_id = (q->>'evidence_id')::uuid) THEN RAISE EXCEPTION 'stock_sheet_already_used' USING ERRCODE='23505'; END IF;
    IF EXISTS (SELECT FROM mfg.input_return z JOIN mfg.work_order o ON o.tenant_id = p_tenant AND o.id = z.work_order_id AND o.site_id = wo.site_id WHERE z.tenant_id = p_tenant AND z.sheet_no = no) THEN
        RAISE EXCEPTION 'stock_sheet_no_already_recorded' USING ERRCODE='23505'; END IF;
    pv := api._production_policy(p_tenant, 'ReturnInputs', at);
    PERFORM api._lock_stock_pools(p_tenant, wo.entity_id, wo.business_id, wo.site_id, ARRAY(SELECT (z->>'item_id')::uuid FROM jsonb_array_elements(q->'lines') z));
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mfg.input_return',rid::text,h,w.actor_id,act,at,'RECORDED');
    BEGIN
        FOR ln IN SELECT z FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(z, o) ORDER BY o LOOP
            n := n + 1;
            SELECT * INTO src FROM api._work_order_inputs(p_tenant, wo.id) i WHERE i.line_id = (ln->>'source_line_id')::uuid AND i.record_id = cons.id;
            IF NOT FOUND THEN RAISE EXCEPTION 'input_return_line_unknown' USING ERRCODE='23503'; END IF;
            IF src.item_id <> (ln->>'item_id')::uuid THEN RAISE EXCEPTION 'input_return_of_another_item' USING ERRCODE='23514'; END IF;
            IF ln ? 'lot_id' AND (ln->>'lot_id')::uuid IS DISTINCT FROM src.lot_id OR ln ? 'location_id' AND (ln->>'location_id')::uuid <> src.location_id THEN
                RAISE EXCEPTION 'HELD: INPUT_RETURN_PLACE_HELD: materials go back to the place and the lot they came from; re-entry the line without lot_id and location_id, then a move within the site' USING ERRCODE='55000'; END IF;
            PERFORM api._production_location(p_tenant, wo, src.location_id, act);
            b := api._stock_base_quantity(p_tenant, src.item_id, (ln->>'uom_id')::uuid, (ln->>'qty')::numeric, act, at);
            x := (b->>'base_qty')::numeric;
            IF src.returned_qty + x > src.base_qty THEN RAISE EXCEPTION 'input_return_more_than_taken' USING ERRCODE='23514'; END IF;
            val := api._value_share(src.value, src.returned_qty + x, src.base_qty) - src.returned_value;
            IF val <= 0 THEN
                RAISE EXCEPTION 'HELD: INPUT_RETURN_ZERO_VALUE_HELD: this part is worth less than the books can hold; re-entry the approved rounding rule and its account (K-141)' USING ERRCODE='55000'; END IF;
            SELECT * INTO bs FROM api._stock_pool_basis(p_tenant, wo.entity_id, wo.business_id, src.item_id, wo.site_id);
            out := api._post_stock_movement(p_tenant, occ, 'mfg.input_return:' || n, pv, act,
                     jsonb_build_object('direction', 'RECEIPT', 'entity_id', wo.entity_id, 'business_id', wo.business_id, 'location_id', src.location_id, 'item_id', src.item_id, 'qty', trim_scale(x)::text,
                        'uom_id', b->>'base_uom_id', 'inventory_account_id', bs.inventory_account_id, 'offset_account_id', wo.wip_account_id, 'method_version_ref', bs.method_version_ref, 'value', trim_scale(val)::text)
                     || CASE WHEN src.lot_id IS NOT NULL THEN jsonb_build_object('lot_id', src.lot_id) ELSE '{}'::jsonb END, NULL);
            PERFORM api._aud_context(p_tenant);
            mids := mids || (out->>'movement_id')::uuid; jids := jids || (out->>'journal_id')::uuid; total := total + val;
            lines := lines || jsonb_build_array(ln || b || jsonb_strip_nulls(jsonb_build_object('line_no', n, 'lot_id', src.lot_id, 'location_id', src.location_id, 'value', trim_scale(val)::text, 'movement_id', out->>'movement_id')));
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, hin = PG_EXCEPTION_HINT;
        RAISE EXCEPTION USING ERRCODE = st, MESSAGE = msg, DETAIL = coalesce(nullif(det, ''), n::text), HINT = coalesce(hin, '');
    END;
    INSERT INTO mfg.input_return (id,tenant_id,occurrence_id,version,created_at,state,work_order_id,issue_ref,lines,actual_at,evidence_id,sheet_no)
      VALUES (rid,p_tenant,occ,1,at,'RETURNED',wo.id,cons.id,lines,act,(q->>'evidence_id')::uuid,no);
    res := jsonb_build_object('input_return_id', rid, 'state', 'RETURNED', 'work_order_id', wo.id, 'site_id', wo.site_id, 'movement_ids', to_jsonb(mids), 'journal_ids', to_jsonb(jids),
             'total', trim_scale(total)::text, 'policy_version_id', pv);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReturnInputs',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'c212.return-inputs.synthetic.r1',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ReturnInputs', 'mfg.input_return', rid, h);
    RETURN QUERY SELECT rid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.return_inputs(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.return_inputs(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.return_inputs(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- 10. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('ReleaseWorkOrder','NONMONETARY','release_work_order','200','SUPPORTED',false),
    ('ConsumeInputs','MONETARY','consume_inputs','200','SUPPORTED',false),
    ('ReturnInputs','MONETARY','return_inputs','200','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('ReleaseWorkOrder','MANDATORY','{release_work_order}','200','B05 B5-2 C-035 ReleaseWorkOrder r1: synthetic-only order to make goods by a recipe; no stock and no money moves'),
    ('ConsumeInputs','MANDATORY','{consume_inputs}','200','B05 B5-2 C-036 ConsumeInputs r1: synthetic-only materials taken for a work order, stock and journal in one transaction'),
    ('ReturnInputs','MANDATORY','{return_inputs}','200','B05 B5-2 C-212 ReturnInputs r1: synthetic-only unused materials of a work order back in their place, stock and journal in one transaction');
