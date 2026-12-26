-- 247 (PROVISIONAL file number; the final number is set at the train, H-21.33; card K-201, lane L1, C10-ENGINE): a workspace makes its own units.
-- Sources: Center K-201 (not ruled yet: this file goes into no train before the ruling), H-21.39 (5), H-20.3; 061 (mdm.unit, D-10), 062 (RegisterItem, PublishConversion).
--
-- Until now no public command wrote mdm.unit, so a workspace that starts from zero could register no item.
-- PublishUnit (api.publish_unit; the C number is asked of control) makes one unit of the workspace: a code, what it measures, how many decimals.
--   * WHAT IT MEASURES is one of COUNT, MASS, VOLUME, LENGTH, AREA, TIME, the same for every trade. PublishConversion converts for all items only between
--     two units of one kind, and a unit never changes, so a misspelled kind would keep the unit apart for good.
--   * THE CODE: 1 to 24 characters, a letter first, so that '10 5' is never a quantity with a unit. One code once in a workspace, whatever the capitals: nobody can tell 'KG'
--     from 'kg' on a slip.
--   * DECIMALS: 0 to 12, the rule of the table. An entry with more decimals than its unit has is refused by the commands that move goods, as before.
--   * NO SECOND PERSON: a unit moves no goods and no money (as RegisterItem and PublishConversion). APPEND-ONLY: it is not changed and not removed.
--   * AUTHORITY: PublishUnit at the root of the workspace, as RegisterItem. No role gets it by itself.
--   * Inside a live synthetic isolation context only.
--   Request: unit_code, dimension, precision. Result: unit_id, command_receipt_id, audit_seq, replayed.
-- The row itself is still written by the one private writer of 061, api._publish_synthetic_unit, so its guard and its checks stay the only way in.
-- api.ui_item_master (114) shows units already.
--
-- Lock order: request key, then the codes of the workspace, then the code (061). No engine takes any of them.
-- K-3: replaces no function. Renumbering: the file name, the '247' in the message below and in the last section.
-- Tests: tests/b04-eng-unit-postgres.mjs (receipt key b04_un_postgres).

DO $check$ BEGIN
    IF to_regprocedure('api._publish_synthetic_unit(uuid,text,text,integer)') IS NULL OR to_regprocedure('mdm._tenant_root(uuid)') IS NULL
       OR to_regprocedure('api._mint_scoped(text,uuid,uuid,text)') IS NULL THEN RAISE EXCEPTION '247 requires 051, 061 and 062' USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key = 'PublishUnit') OR EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace = 'api'::regnamespace AND p.proname = 'publish_unit') THEN
        RAISE EXCEPTION '247 expects none of its objects before it' USING ERRCODE='55000'; END IF;
END $check$;

CREATE FUNCTION api.publish_unit(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (unit_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); act text := 'PublishUnit'; q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt;
        root uuid; code text; kind text; prec integer; taken text; at timestamptz; res jsonb; s bigint; nid uuid; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND jsonb_typeof(q) = 'object';
    ok := ok AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) f WHERE f NOT IN ('unit_code','dimension','precision'))
          AND jsonb_typeof(q->'unit_code') = 'string' AND (q->>'unit_code') COLLATE "C" ~ '^[A-Za-z][A-Za-z0-9_./-]{0,23}$'
          AND jsonb_typeof(q->'dimension') = 'string'
          AND jsonb_typeof(q->'precision') = 'number' AND (q->>'precision') COLLATE "C" ~ '^([0-9]|1[0-2])$';
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'publish_unit_request_invalid' USING ERRCODE='23514'; END IF;
    code := q->>'unit_code'; kind := q->>'dimension'; prec := (q->>'precision')::integer;
    IF kind NOT IN ('COUNT','MASS','VOLUME','LENGTH','AREA','TIME') THEN RAISE EXCEPTION 'unit_dimension_unknown' USING ERRCODE='23514'; END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: PublishUnit acts only inside a live synthetic isolation context (K-201); re-entry Operational Activation' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action', act, 'tenant_id', p_tenant, 'unit_code', code, 'dimension', kind, 'precision', prec));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, act);
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission(act);
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.unit.key:' || p_tenant::text || ':' || p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id, c.action_key, c.idempotency_key) = (p_tenant, act, p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.scope_id <> root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        nid := (prior.result_projection->>'unit_id')::uuid;
        RETURN QUERY SELECT nid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id = p_tenant AND a.subject_table = 'mdm.unit' AND a.subject_id = nid AND a.action_key = act), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- one new code of a workspace at a time: 061 locks the code as it is written, this one whatever its capitals
    PERFORM pg_advisory_xact_lock(hashtextextended('mdm.unit.codes:' || p_tenant::text, 0));
    SELECT u.unit_code INTO taken FROM mdm.unit u WHERE u.tenant_id = p_tenant AND lower(u.unit_code COLLATE "C") = lower(code COLLATE "C") ORDER BY u.unit_code LIMIT 1;
    IF taken IS NOT NULL THEN RAISE EXCEPTION 'unit_code_exists' USING ERRCODE='23505', DETAIL='unit ' || taken; END IF;
    nid := api._publish_synthetic_unit(p_tenant, code, kind, prec);
    PERFORM api._aud_context(p_tenant);
    at := clock_timestamp();
    res := jsonb_build_object('unit_id', nid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'mdm.unit',nid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,act,p_idempotency_key,h,'RECORDED',w.actor_id,root,'k201.publish-unit.synthetic.r1',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, act, 'mdm.unit', nid, h);
    RETURN QUERY SELECT nid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.publish_unit(text, uuid, jsonb, text) FROM PUBLIC;
ALTER FUNCTION api.publish_unit(text, uuid, jsonb, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.publish_unit(text, uuid, jsonb, text) TO c10_app_writer;

-- ---------------------------------------------------------------- registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PublishUnit','NONMONETARY','publish_unit','247','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('PublishUnit','MANDATORY','{publish_unit}','247','K-201: a unit of the workspace, a code, what it measures and its decimals; append-only; synthetic only');
