-- ---------------------------------------------------------------- B04 S11 writers (D-30; Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211)
-- Hand-written; gen_storage.py appends this file to the S11 migration. SYNTHETIC use only until B04 admission and Operational Activation.
-- Both writers are MONETARY (K-1): the effect basis is never the caller's amount alone (MC04 Q-E2, 056). The caller names the final
-- APPROVE review (Master field review_id) of an independently reviewed effect-approval request (041 api.request_effect_approval) whose
-- amount, currency and digest must EQUAL the writer's own server-derived values: api._enforce_native_effect (056 A1) checks it under the
-- caller's current authority and writes the pol.effect_enforcement row (C1E02 revalidated at commit). The digest binds the exact revision
-- (version) so an approval can be used for exactly one publication.

-- the digest an effect-approval request must name (also used by the synthetic suite to open the request)
CREATE FUNCTION tre.publish_budget_digest(p_tenant uuid, p_request jsonb, p_version bigint) RETURNS char(64)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','PublishBudget','tenant_id',p_tenant,'entity_id',p_request->>'entity_id',
        'period_id',p_request->>'period_id','purpose_key',p_request->>'purpose_key','approved_amount',p_request->>'approved_amount',
        'currency',p_request->>'currency','version',p_version::text))
$$;
CREATE FUNCTION tre.credit_policy_digest(p_tenant uuid, p_request jsonb, p_version bigint) RETURNS char(64)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','PublishCreditPolicy','tenant_id',p_tenant,'party_id',p_request->>'party_id',
        'scope_id',p_request->>'scope_id','credit_limit',p_request->>'credit_limit','currency',p_request->>'currency',
        'valid_from',api._instant((p_request->>'valid_from')::timestamptz),
        'valid_to',CASE WHEN p_request->>'valid_to' IS NULL THEN NULL ELSE api._instant((p_request->>'valid_to')::timestamptz) END,
        'version',p_version::text))
$$;
-- the open commitments of a budget key: per commitment its latest remaining (commitment_event after_remaining), summed over every version
-- of the key. A commitment past its expires_at stays open until its EXPIRE event (conservative headroom).
CREATE FUNCTION tre.open_commitments(p_tenant uuid, p_entity uuid, p_period uuid, p_purpose text) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce(sum(x.after_remaining), 0) FROM (
        SELECT DISTINCT ON (ev.commitment_id) ev.after_remaining FROM tre.commitment_event ev
          JOIN tre.budget_envelope b ON (b.tenant_id, b.id) = (ev.tenant_id, ev.budget_envelope_id)
         WHERE ev.tenant_id = p_tenant AND (b.entity_id, b.period_id, b.purpose_key) = (p_entity, p_period, p_purpose)
         ORDER BY ev.commitment_id, ev.event_ordinal DESC) x
$$;
REVOKE ALL ON FUNCTION tre.publish_budget_digest(uuid,jsonb,bigint), tre.credit_policy_digest(uuid,jsonb,bigint),
    tre.open_commitments(uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tre.publish_budget_digest(uuid,jsonb,bigint), tre.credit_policy_digest(uuid,jsonb,bigint),
    tre.open_commitments(uuid,uuid,uuid,text) TO c10_definer;

-- ---------------------------------------------------------------- C/PublishBudget (TRE, 0.4-semantic-audit-candidate)
-- Request: entity_id, period_id, purpose_key, approved_amount (canonical decimal string), currency (the entity's base currency), review_id.
-- Pre-state DRAFT -> ACTIVE. A revision of the same (entity, period, purpose_key) is the next version; the earlier versions stay (append-only)
-- and the current one is the highest version. "Preserve commitments on revision": a revision below the open commitments of the key is
-- refused (23514 budget_below_open_commitments).
CREATE FUNCTION api.publish_budget(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (budget_envelope_id uuid, version bigint, state text, policy_version_id uuid, enforcement_id uuid, command_receipt_id uuid,
               audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        amt text := '^(0|[1-9][0-9]{0,17})([.][0-9]{0,5}[1-9])?$';
        q jsonb := p_request; ok boolean; h char(64); w record; e record; prior ops.command_receipt; root uuid; at timestamptz; s bigint;
        d pol.review_decision; ak text; base char(3); per fin.fiscal_period; ver bigint; openc numeric;
        bid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('entity_id','period_id','purpose_key','approved_amount','currency','review_id'))
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'period_id') = 'string' AND (q->>'period_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'purpose_key') = 'string' AND (q->>'purpose_key') COLLATE "C" ~ kp
          AND jsonb_typeof(q->'approved_amount') = 'string' AND (q->>'approved_amount') COLLATE "C" ~ amt
          AND jsonb_typeof(q->'currency') = 'string' AND (q->>'currency') COLLATE "C" ~ '^[A-Z]{3}$'
          AND jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'publish_budget_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','PublishBudget','tenant_id',p_tenant,'request',q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'PublishBudget');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishBudget');
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.budget_envelope.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishBudget',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT b.id, b.version, b.state, b.policy_version_ref, (prior.result_projection->>'enforcement_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='tre.budget_envelope' AND a.subject_id=b.id AND a.action_key='PublishBudget'), true
          FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(prior.result_projection->>'budget_envelope_id')::uuid;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the entity, its OPEN fiscal period, the entity's base currency (D-31: a budget is kept in the entity's base currency)
    SELECT l.base_currency INTO base FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO per FROM fin.fiscal_period f WHERE f.tenant_id=p_tenant AND f.id=(q->>'period_id')::uuid AND f.entity_id=(q->>'entity_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'period_unknown' USING ERRCODE='23503'; END IF;
    IF per.state<>'OPEN' THEN RAISE EXCEPTION 'period_not_open' USING ERRCODE='23514'; END IF;
    IF q->>'currency' <> base THEN RAISE EXCEPTION 'currency_not_entity_base' USING ERRCODE='23514'; END IF;
    -- the review: an APPROVE decision of this tenant on a PublishBudget effect-approval request
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=(q->>'review_id')::uuid AND x.decision='APPROVE';
    SELECT r.action_key INTO ak FROM pol.action_request r WHERE r.tenant_id=p_tenant AND r.id=d.request_id;
    IF d.id IS NULL OR ak IS DISTINCT FROM 'PublishBudget' THEN RAISE EXCEPTION 'budget_review_invalid' USING ERRCODE='23514'; END IF;
    -- one writer per budget key at a time: the version and the open commitments are read under this lock
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.budget_envelope:'||p_tenant::text||':'||(q->>'entity_id')||':'||(q->>'period_id')||':'||(q->>'purpose_key'), 0));
    SELECT coalesce(max(b.version),0)+1 INTO ver FROM tre.budget_envelope b
     WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key');
    openc := tre.open_commitments(p_tenant, (q->>'entity_id')::uuid, (q->>'period_id')::uuid, q->>'purpose_key');
    IF (q->>'approved_amount')::numeric < openc THEN RAISE EXCEPTION 'budget_below_open_commitments' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'PublishBudget', q->>'approved_amount', q->>'currency',
        tre.publish_budget_digest(p_tenant, q, ver), d.request_id);
    at := clock_timestamp();
    res := jsonb_build_object('budget_envelope_id', bid, 'version', ver, 'state', 'ACTIVE', 'policy_version_id', e.policy_version_id, 'enforcement_id', e.enforcement_id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'tre.budget_envelope',bid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishBudget',p_idempotency_key,h,'RECORDED',w.actor_id,root,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO tre.budget_envelope (id,tenant_id,version,created_at,updated_at,entity_id,period_id,purpose_key,approved_amount,currency,policy_version_ref,state)
      VALUES (bid,p_tenant,ver,at,at,(q->>'entity_id')::uuid,(q->>'period_id')::uuid,q->>'purpose_key',(q->>'approved_amount')::numeric,q->>'currency',
        e.policy_version_id,'ACTIVE');
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'PublishBudget', 'tre.budget_envelope', bid, h);
    RETURN QUERY SELECT bid, ver, 'ACTIVE'::text, e.policy_version_id, e.enforcement_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- C/PublishCreditPolicy (TRE)
-- Request: party_id, scope_id, credit_limit, currency, valid_from, valid_to (optional), review_id. Pre-state DRAFT -> ACTIVE.
-- A party's policies at one scope form a timeline: each publication is the next version and starts after every earlier one (23514
-- credit_policy_not_after_current); the effective policy at an instant is the latest started one. Never back-dated (5 s tolerance).
CREATE FUNCTION api.publish_credit_policy(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (credit_policy_id uuid, version bigint, state text, enforcement_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        amt text := '^(0|[1-9][0-9]{0,17})([.][0-9]{0,5}[1-9])?$';
        ts text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        q jsonb := p_request; qn jsonb; ok boolean; vf timestamptz; vt timestamptz; h char(64); w record; e record; prior ops.command_receipt;
        sc uuid; at timestamptz; s bigint; d pol.review_decision; ak text; ver bigint; lastf timestamptz;
        cid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('party_id','scope_id','credit_limit','currency','valid_from','valid_to','review_id'))
          AND jsonb_typeof(q->'party_id') = 'string' AND (q->>'party_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'scope_id') = 'string' AND (q->>'scope_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'credit_limit') = 'string' AND (q->>'credit_limit') COLLATE "C" ~ amt
          AND jsonb_typeof(q->'currency') = 'string' AND (q->>'currency') COLLATE "C" ~ '^[A-Z]{3}$'
          AND jsonb_typeof(q->'valid_from') = 'string' AND (q->>'valid_from') COLLATE "C" ~ ts
          AND (NOT q ? 'valid_to' OR jsonb_typeof(q->'valid_to') = 'null' OR (jsonb_typeof(q->'valid_to') = 'string' AND (q->>'valid_to') COLLATE "C" ~ ts))
          AND jsonb_typeof(q->'review_id') = 'string' AND (q->>'review_id') COLLATE "C" ~ uu;
    IF coalesce(ok, false) THEN
        BEGIN
            vf := (q->>'valid_from')::timestamptz; vt := (q->>'valid_to')::timestamptz;
            ok := isfinite(vf) AND (vt IS NULL OR (isfinite(vt) AND vt > vf));
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'publish_credit_policy_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    -- an instant written under another offset is the same request
    qn := jsonb_strip_nulls(q) || jsonb_build_object('valid_from', api._instant(vf))
          || CASE WHEN vt IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('valid_to', api._instant(vt)) END;
    h := api._payload_hash(jsonb_build_object('action','PublishCreditPolicy','tenant_id',p_tenant,'request',qn));
    sc := (q->>'scope_id')::uuid;
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=sc AND r.valid_from<=clock_timestamp()
                   AND (r.valid_to IS NULL OR clock_timestamp()<r.valid_to)) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'PublishCreditPolicy');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PublishCreditPolicy');
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.credit_policy.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PublishCreditPolicy',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.id, c.version, c.state, (prior.result_projection->>'enforcement_id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='tre.credit_policy' AND a.subject_id=c.id AND a.action_key='PublishCreditPolicy'), true
          FROM tre.credit_policy c WHERE c.tenant_id=p_tenant AND c.id=(prior.result_projection->>'credit_policy_id')::uuid;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM api._live_instant(least(vf, clock_timestamp()), clock_timestamp());   -- never back-dated beyond the 5 s tolerance (future start allowed)
    IF NOT EXISTS (SELECT FROM mdm.party p WHERE p.tenant_id=p_tenant AND p.id=(q->>'party_id')::uuid AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'party_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=(q->>'review_id')::uuid AND x.decision='APPROVE';
    SELECT r.action_key INTO ak FROM pol.action_request r WHERE r.tenant_id=p_tenant AND r.id=d.request_id;
    IF d.id IS NULL OR ak IS DISTINCT FROM 'PublishCreditPolicy' THEN RAISE EXCEPTION 'credit_policy_review_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.credit_policy:'||p_tenant::text||':'||(q->>'party_id')||':'||sc::text, 0));
    SELECT coalesce(max(c.version),0)+1, max(c.valid_from) INTO ver, lastf FROM tre.credit_policy c
     WHERE (c.tenant_id,c.party_id,c.scope_id)=(p_tenant,(q->>'party_id')::uuid,sc);
    IF lastf IS NOT NULL AND vf <= lastf THEN RAISE EXCEPTION 'credit_policy_not_after_current' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, sc, 'PublishCreditPolicy', q->>'credit_limit', q->>'currency',
        tre.credit_policy_digest(p_tenant, q, ver), d.request_id);
    at := clock_timestamp();
    res := jsonb_build_object('credit_policy_id', cid, 'version', ver, 'state', 'ACTIVE', 'enforcement_id', e.enforcement_id);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'tre.credit_policy',cid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PublishCreditPolicy',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.4-semantic-audit-candidate',
        gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO tre.credit_policy (id,tenant_id,occurrence_id,version,created_at,state,party_id,scope_id,credit_limit,currency,valid_from,valid_to,review_id)
      VALUES (cid,p_tenant,occ,ver,at,'ACTIVE',(q->>'party_id')::uuid,sc,(q->>'credit_limit')::numeric,q->>'currency',vf,vt,d.id);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'PublishCreditPolicy', 'tre.credit_policy', cid, h);
    RETURN QUERY SELECT cid, ver, 'ACTIVE'::text, e.enforcement_id, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
