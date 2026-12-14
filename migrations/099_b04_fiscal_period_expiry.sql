-- B04-000R-R1 (provisional 081, MC04_CORRECTION, PR 65).
-- 010/051 resolve the exact ENTITY and its chain at statement_timestamp().
-- That timestamp does not advance during lock waits. Also check the live
-- windows, retaining 051's grant, delegation and DENY rules at both scopes.
CREATE FUNCTION fin._prove_fiscal_period_authority(p_subject text, p_tenant uuid, p_entity uuid,
    p_entity_scope uuid, p_review_scope uuid, p_membership uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE at timestamptz;
BEGIN
    PERFORM api._prove_scoped(p_subject, p_tenant, p_review_scope, 'DefineFiscalPeriod');
    at := clock_timestamp();
    IF p_entity_scope IS NULL OR org.current_entity_scope(p_tenant, p_entity) IS DISTINCT FROM p_entity_scope
       OR NOT EXISTS (
           SELECT FROM iam.scope_chain(p_tenant, p_entity_scope) c
           JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(p_tenant,c.scope_id)
           HAVING bool_or(c.scope_id=p_review_scope)
              AND bool_and(s.valid_from<=at AND (s.valid_to IS NULL OR at<s.valid_to))
       ) OR NOT EXISTS (
           SELECT FROM iam.membership m WHERE m.tenant_id=p_tenant AND m.id=p_membership
             AND m.state='ACTIVE' AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to)
       ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS (
        SELECT FROM api._prove_scoped(p_subject, p_tenant, p_entity_scope, 'DefineFiscalPeriod') a
        WHERE a.membership_id=p_membership
    ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION fin._prove_fiscal_period_authority(text,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fin._prove_fiscal_period_authority(text,uuid,uuid,uuid,uuid,uuid) TO c10_definer;

CREATE OR REPLACE FUNCTION api.define_fiscal_period(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (fiscal_period_id uuid, state text, request_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        q jsonb := p_request; ok boolean; sd date; ed date; mk uuid; eff jsonb; dg char(64); h char(64); d pol.review_decision; r pol.action_request;
        w record; prior ops.command_receipt; es text; entity_scope uuid; a record; s bigint; at timestamptz; pid uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND q ?& ARRAY['entity_id','starts_on','ends_on','review_id'] AND q - ARRAY['entity_id','starts_on','ends_on','review_id'] = '{}'::jsonb
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE jsonb_typeof(e.value) <> 'string')
          AND (q->>'entity_id') COLLATE "C" ~ uu AND (q->>'review_id') COLLATE "C" ~ uu
          AND (q->>'starts_on') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND (q->>'ends_on') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    IF ok THEN
        BEGIN sd := (q->>'starts_on')::date; ed := (q->>'ends_on')::date;
              ok := to_char(sd,'YYYY-MM-DD') = q->>'starts_on' AND to_char(ed,'YYYY-MM-DD') = q->>'ends_on' AND sd <= ed;
        EXCEPTION WHEN others THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'define_fiscal_period_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: FISCAL_PERIOD_SYNTHETIC_ONLY: DefineFiscalPeriod writes fin.fiscal_period only under a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8 DEMO-ENV-r1); a real fiscal calendar is Operational Activation (R1, R7)'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    eff := q - 'review_id';
    dg := api._payload_hash(eff);
    h := api._payload_hash(jsonb_build_object('action','DefineFiscalPeriod','tenant_id',p_tenant,'request',q));
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=(q->>'review_id')::uuid;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=d.request_id;
    IF d.id IS NULL OR r.id IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- unknown = not adoptable by this caller
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, r.scope_id, 'DefineFiscalPeriod');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('DefineFiscalPeriod');
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.fiscal_period.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'DefineFiscalPeriod',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.request_ref IS DISTINCT FROM r.id OR prior.result_projection->>'request_hash' IS DISTINCT FROM h THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
    ELSE
        IF d.decision <> 'APPROVE' THEN RAISE EXCEPTION 'review_not_an_approval' USING ERRCODE='23514'; END IF;
        -- An adopted approval is spent: refuse it before any domain check, so a reuse reads as a reuse (not as a later overlap or revision).
        IF r.state = 'ADOPTED' THEN RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;
    END IF;
    SELECT e.state INTO es FROM org.legal_entity e WHERE e.tenant_id = p_tenant AND e.id = (q->>'entity_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'fiscal_period_entity_unknown' USING ERRCODE='23503'; END IF;
    IF es <> 'ACTIVE' THEN RAISE EXCEPTION 'HELD: legal entity not ACTIVE' USING ERRCODE='55000'; END IF;
    -- A reviewed ancestor is not an inherited ALLOW (051, R-08 OFF). Re-prove
    -- authority at the current ENTITY leaf even on the receipt replay path.
    entity_scope := org.current_entity_scope(p_tenant, (q->>'entity_id')::uuid);
    PERFORM fin._prove_fiscal_period_authority(p_subject, p_tenant, (q->>'entity_id')::uuid,
        entity_scope, r.scope_id, w.membership_id);
    IF prior.id IS NOT NULL THEN
        RETURN QUERY SELECT (prior.result_projection->>'fiscal_period_id')::uuid, 'OPEN'::text, r.id, prior.id,
            (SELECT x.seq FROM aud.audit_record x WHERE (x.tenant_id,x.subject_table,x.subject_id,x.action_key)=(p_tenant,'fin.fiscal_period',(prior.result_projection->>'fiscal_period_id')::uuid,'DefineFiscalPeriod')), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.fiscal_period:'||p_tenant::text||':'||(q->>'entity_id'), 0));
    -- Acquire INSERT's normal table lock here so it cannot delay the write after the final proof.
    LOCK TABLE fin.fiscal_period IN ROW EXCLUSIVE MODE;
    PERFORM fin._prove_fiscal_period_authority(p_subject, p_tenant, (q->>'entity_id')::uuid,
        entity_scope, r.scope_id, w.membership_id);
    IF EXISTS (SELECT FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = (q->>'entity_id')::uuid
               AND daterange(f.starts_on, f.ends_on, '[]') && daterange(sd, ed, '[]')) THEN
        RAISE EXCEPTION 'fiscal_period_overlap' USING ERRCODE='23P01'; END IF;
    -- the adoption: the requester only, the exact approved payload, once (receipt COMMITTED, consumption, request ADOPTED, audit)
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, r.id, 'DefineFiscalPeriod', r.version, r.payload_hash::text, dg, ARRAY[pid],
        jsonb_build_object('fiscal_period_id',pid,'request_hash',h,'effect_digest',dg), p_idempotency_key);
    -- 052 can wait on the adoption key, request, row and audit locks. Let any
    -- refusal escape so the entire adoption rolls back with this statement.
    PERFORM fin._prove_fiscal_period_authority(p_subject, p_tenant, (q->>'entity_id')::uuid,
        entity_scope, r.scope_id, w.membership_id);
    at := clock_timestamp();
    INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id)
      VALUES (pid,p_tenant,1,at,at,(q->>'entity_id')::uuid,sd,ed,'OPEN',mk);
    s := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'DefineFiscalPeriod', 'fin.fiscal_period', pid, h);
    RETURN QUERY SELECT pid, 'OPEN'::text, r.id, a.target_receipt_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
