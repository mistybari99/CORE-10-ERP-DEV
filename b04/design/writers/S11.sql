-- ---------------------------------------------------------------- B04 S11 writers (D-30; Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211)
-- Hand-written; gen_storage.py appends this file to the S11 migration. SYNTHETIC use only until B04 admission and Operational Activation.
-- PublishBudget and PublishCreditPolicy are MONETARY (K-1): the effect basis is never the caller's amount alone (MC04 Q-E2, 056). The caller names the final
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

-- ================================================================ B04 S11 writers, part 2: the TRE_COMMITMENT effect (D-33)
-- E16 TRE_COMMITMENT is admitted for its owning TRE writers only (ReserveHeadroom ISSUE, ReleaseCommitment RELEASE). Routes:
--   * MC04 combined ruling 2026-12-11 A2: the B03 effect guards stay until the owner and the effect basis exist, with an explicit K-3
--     from 058 -> K-3 may_replace B04-S11: ops.guard_b03_effect_insert (handoff patch governance-k3);
--   * MC04 C1 (FE-067..077, FE-118), 058 comment: the owning package drops only its own NULL-only CHECK and adds the exact native FK
--     -> effect_binding_unadmitted_commitment_event_id is dropped and effect_binding.commitment_event_id gets its same-tenant FK;
--   * Master response_states COMMITTED "occurrence_id and committed_at required; exact effect refs from receipt" -> one more typed branch
--     of the b01_receipt_evidence receipt contract (CR-B04-NATIVE-EFFECT/v1), bound by a trigger to exactly the effect slots of the
--     receipt's own occurrence. The B02 adoption branch and every other branch are unchanged.
-- Every other effect kind, ops.configuration_consumption_effect and the 14 other typed targets stay HELD exactly as in 058.

-- ---------------------------------------------------------------- E1. the producer guard admits TRE_COMMITMENT for c10_definer only
CREATE OR REPLACE FUNCTION ops.guard_b03_effect_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
    -- B04 S11 (D-33): the TRE_COMMITMENT slot and binding of the owning TRE writers (SECURITY DEFINER, owned by c10_definer)
    IF current_user = 'c10_definer' AND TG_TABLE_SCHEMA = 'ops' THEN
        r := to_jsonb(NEW);
        IF (TG_TABLE_NAME = 'committed_effect_slot' AND r->>'effect_kind' = 'TRE_COMMITMENT' AND r->>'writer_domain' = 'TRE')
           OR (TG_TABLE_NAME = 'effect_binding' AND r->>'target_kind' = 'TRE_COMMITMENT') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'HELD: EFFECT_KIND_NOT_ADMITTED: %.%: no effect kind is admitted in B03; re-entry the owning package (B04 FIN/INV/PAY, B05, B06) admits the kind with its owning writer (T/412 F-S1-1)',
        TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000';
END $$;
GRANT INSERT ON ops.committed_effect_slot, ops.effect_binding TO c10_definer;
CREATE POLICY c10_definer_insert ON ops.committed_effect_slot FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON ops.effect_binding FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

-- ---------------------------------------------------------------- E2. the typed target: exact native FK, one binding per event
ALTER TABLE ops.effect_binding DROP CONSTRAINT effect_binding_unadmitted_commitment_event_id;
ALTER TABLE ops.effect_binding ADD CONSTRAINT effect_binding_commitment_event_id_fkey
    FOREIGN KEY (tenant_id, commitment_event_id) REFERENCES tre.commitment_event(tenant_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX effect_binding_commitment_event ON ops.effect_binding(tenant_id, commitment_event_id) WHERE commitment_event_id IS NOT NULL;

-- ---------------------------------------------------------------- E3. the receipt contract: one typed native-effect COMMITTED branch
ALTER TABLE ops.command_receipt DROP CONSTRAINT b01_receipt_evidence;
ALTER TABLE ops.command_receipt ADD CONSTRAINT b01_receipt_evidence CHECK (
    (committed_at IS NULL AND effect_refs = '[]'::jsonb
        AND (state IN ('CAPTURED','RECORDED')
             OR (state IN ('HELD','CONFLICT','REJECTED','RETRYABLE_FAILURE','NOT_APPLICABLE') AND error_code IS NOT NULL AND safe_next_action IS NOT NULL)))
    OR (state = 'COMPLETED' AND action_key = 'ProvisionTenant' AND committed_at IS NOT NULL AND occurrence_id IS NOT NULL
        AND jsonb_typeof(effect_refs) = 'array' AND jsonb_array_length(effect_refs) > 0 AND result_hash IS NOT NULL AND error_code IS NULL AND safe_next_action IS NULL)
    OR (state = 'COMMITTED' AND request_ref IS NOT NULL AND contract_version = 'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1' AND committed_at IS NOT NULL
        AND occurrence_id IS NOT NULL AND jsonb_typeof(effect_refs) = 'array' AND jsonb_array_length(effect_refs) BETWEEN 1 AND 1000
        AND result_hash IS NOT NULL AND error_code IS NULL AND safe_next_action IS NULL)
    OR (state = 'COMMITTED' AND request_ref IS NULL AND contract_version = 'CR-B04-NATIVE-EFFECT/v1' AND committed_at IS NOT NULL
        AND occurrence_id IS NOT NULL AND jsonb_typeof(effect_refs) = 'array' AND jsonb_array_length(effect_refs) BETWEEN 1 AND 1000
        AND result_hash IS NOT NULL AND error_code IS NULL AND safe_next_action IS NULL));

-- a native effect receipt names exactly the committed effect slots of its own occurrence, each once, as {"kind","id"}; the writer inserts
-- the receipt after its slots and bindings, in the same transaction
CREATE FUNCTION ops.require_native_effect_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n bigint;
BEGIN
    SELECT count(*) INTO n FROM ops.committed_effect_slot s WHERE s.tenant_id = NEW.tenant_id AND s.occurrence_id = NEW.occurrence_id;
    IF NEW.committed_at > clock_timestamp() OR n = 0 OR jsonb_array_length(NEW.effect_refs) <> n
       OR (SELECT count(DISTINCT e->>'id') FROM jsonb_array_elements(NEW.effect_refs) e) <> n
       OR EXISTS (SELECT FROM jsonb_array_elements(NEW.effect_refs) e
                   WHERE jsonb_typeof(e) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(e)) <> 2
                      OR e->>'kind' IS DISTINCT FROM 'ops.committed_effect_slot'
                      OR NOT EXISTS (SELECT FROM ops.committed_effect_slot s WHERE s.tenant_id = NEW.tenant_id AND s.occurrence_id = NEW.occurrence_id
                                        AND s.id::text = e->>'id')) THEN
        RAISE EXCEPTION 'a native effect receipt names exactly the committed effect slots of its occurrence' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ops.require_native_effect_receipt() FROM PUBLIC;
CREATE TRIGGER require_native_effect_receipt AFTER INSERT ON ops.command_receipt FOR EACH ROW
    WHEN (NEW.contract_version = 'CR-B04-NATIVE-EFFECT/v1') EXECUTE FUNCTION ops.require_native_effect_receipt();

-- ---------------------------------------------------------------- helpers
-- the digest an effect-approval request for a reservation must name: the server-normalized request (expires_at as an instant)
CREATE FUNCTION tre.reserve_headroom_digest(p_tenant uuid, p_request jsonb) RETURNS char(64)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','ReserveHeadroom','tenant_id',p_tenant,'entity_id',p_request->>'entity_id',
        'budget_envelope_id',p_request->>'budget_envelope_id','amount',p_request->>'amount','currency',p_request->>'currency',
        'purpose_ref',p_request->>'purpose_ref','expires_at',api._instant((p_request->>'expires_at')::timestamptz)))
$$;
-- the remaining amount of a commitment: its latest event's after_remaining (0 when it has no event)
CREATE FUNCTION tre.commitment_remaining(p_tenant uuid, p_commitment uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce((SELECT ev.after_remaining FROM tre.commitment_event ev WHERE ev.tenant_id = p_tenant AND ev.commitment_id = p_commitment
                      ORDER BY ev.event_ordinal DESC LIMIT 1), 0)
$$;
REVOKE ALL ON FUNCTION tre.reserve_headroom_digest(uuid,jsonb), tre.commitment_remaining(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tre.reserve_headroom_digest(uuid,jsonb), tre.commitment_remaining(uuid,uuid) TO c10_definer;

-- ---------------------------------------------------------------- C/ReserveHeadroom (TRE, 0.4-semantic-audit-candidate)
-- Request (Master, no extra field): entity_id, budget_envelope_id, amount (canonical decimal > 0, at most 6 fraction digits: the effect
-- basis format of 056), currency (the budget's), purpose_ref, expires_at (RFC 3339 with offset, in the future). Pre-state: the CURRENT
-- ACTIVE version of its budget key in an OPEN period. Under the budget-key lock (the one PublishBudget takes) the headroom is recomputed:
-- approved amount - open commitments of the key; a restriction cannot exist yet (tre.restricted_fund needs the B07 agreement version,
-- Q-4), and if one did the reservation is HELD rather than computed without it. The approval is the independently reviewed
-- effect-approval request (041) whose digest is tre.reserve_headroom_digest of this request (056 api._enforce_native_effect, one use).
-- Writes, atomically: occurrence, spend_commitment (RESERVED), commitment_event ISSUE, TRE_COMMITMENT slot + binding, the COMMITTED
-- native-effect receipt naming that slot, audit. purpose_ref resolves to a budget envelope of the same entity or a purchase request; any
-- other kind (customer order, work order, project, service job) is a later package: HELD.
CREATE FUNCTION api.reserve_headroom(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (commitment_id uuid, state text, remaining numeric, budget_envelope_id uuid, enforcement_id uuid, effect_slot_id uuid,
               command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        amt text := '^([1-9][0-9]{0,17}([.][0-9]{0,5}[1-9])?|0[.][0-9]{0,5}[1-9])$';
        ts text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
        q jsonb := p_request; qn jsonb; ok boolean; ex timestamptz; h char(64); dg char(64); w record; e record; prior ops.command_receipt;
        root uuid; at timestamptz; s bigint; env tre.budget_envelope; cur tre.budget_envelope; per fin.fiscal_period; pk text; reqid uuid;
        headroom numeric; a numeric; edg char(64);
        cid uuid := gen_random_uuid(); evid uuid := gen_random_uuid(); sid uuid := gen_random_uuid(); bnd uuid := gen_random_uuid();
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('entity_id','budget_envelope_id','amount','currency','purpose_ref','expires_at'))
          AND jsonb_typeof(q->'entity_id') = 'string' AND (q->>'entity_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'budget_envelope_id') = 'string' AND (q->>'budget_envelope_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'amount') = 'string' AND (q->>'amount') COLLATE "C" ~ amt
          AND jsonb_typeof(q->'currency') = 'string' AND (q->>'currency') COLLATE "C" ~ '^[A-Z]{3}$'
          AND jsonb_typeof(q->'purpose_ref') = 'string' AND (q->>'purpose_ref') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'expires_at') = 'string' AND (q->>'expires_at') COLLATE "C" ~ ts;
    IF coalesce(ok, false) THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; ok := isfinite(ex); EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'reserve_headroom_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    qn := q || jsonb_build_object('expires_at', api._instant(ex));
    h := api._payload_hash(jsonb_build_object('action','ReserveHeadroom','tenant_id',p_tenant,'request',qn));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ReserveHeadroom');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReserveHeadroom');
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.spend_commitment.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ReserveHeadroom',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT c.id, (prior.result_projection->>'state'), (prior.result_projection->>'remaining')::numeric,
            (prior.result_projection->>'budget_envelope_id')::uuid, (prior.result_projection->>'enforcement_id')::uuid,
            (prior.effect_refs->0->>'id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='tre.spend_commitment' AND a.subject_id=c.id AND a.action_key='ReserveHeadroom'), true
          FROM tre.spend_commitment c WHERE c.tenant_id=p_tenant AND c.id=(prior.result_projection->>'commitment_id')::uuid;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    IF ex <= clock_timestamp() THEN RAISE EXCEPTION 'commitment_expiry_not_future' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM org.legal_entity l WHERE l.tenant_id=p_tenant AND l.id=(q->>'entity_id')::uuid) THEN
        RAISE EXCEPTION 'entity_unknown' USING ERRCODE='23503'; END IF;
    SELECT * INTO env FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'budget_envelope_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'budget_envelope_unknown' USING ERRCODE='23503'; END IF;
    IF env.entity_id <> (q->>'entity_id')::uuid THEN RAISE EXCEPTION 'budget_envelope_other_entity' USING ERRCODE='23514'; END IF;
    IF q->>'currency' <> env.currency THEN RAISE EXCEPTION 'currency_not_budget' USING ERRCODE='23514'; END IF;
    -- purpose_ref: the server resolves its kind; a kind of a later package is HELD (Master "Unknown or unresolved scope HOLD")
    IF EXISTS (SELECT FROM tre.budget_envelope b WHERE b.tenant_id=p_tenant AND b.id=(q->>'purpose_ref')::uuid AND b.entity_id=env.entity_id) THEN
        pk := 'tre.budget_envelope';
    ELSIF EXISTS (SELECT FROM pur.purchase_request r WHERE r.tenant_id=p_tenant AND r.id=(q->>'purpose_ref')::uuid AND r.entity_id=env.entity_id) THEN
        pk := 'pur.purchase_request';
    ELSE
        RAISE EXCEPTION 'HELD: PURPOSE_REF_UNRESOLVED: purpose_ref is no budget envelope or purchase request of this entity; customer order, work order, project and service job purposes belong to B05/B06/B07 and are not built; re-entry the owning package with its native writer'
            USING ERRCODE='55000';
    END IF;
    -- one commitment per (entity, purpose_ref); the budget key lock is the one PublishBudget takes
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.spend_commitment:'||p_tenant::text||':'||env.entity_id::text||':'||(q->>'purpose_ref'), 0));
    IF EXISTS (SELECT FROM tre.spend_commitment c WHERE (c.tenant_id,c.entity_id,c.purpose_ref)=(p_tenant,env.entity_id,(q->>'purpose_ref')::uuid)) THEN
        RAISE EXCEPTION 'commitment_exists_for_purpose' USING ERRCODE='23505'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.budget_envelope:'||p_tenant::text||':'||env.entity_id::text||':'||env.period_id::text||':'||env.purpose_key, 0));
    SELECT * INTO cur FROM tre.budget_envelope b
     WHERE (b.tenant_id,b.entity_id,b.period_id,b.purpose_key)=(p_tenant,env.entity_id,env.period_id,env.purpose_key) ORDER BY b.version DESC LIMIT 1;
    IF cur.id <> env.id OR env.state <> 'ACTIVE' THEN RAISE EXCEPTION 'budget_not_current' USING ERRCODE='23514'; END IF;
    SELECT * INTO per FROM fin.fiscal_period f WHERE f.tenant_id=p_tenant AND f.id=env.period_id;
    IF per.state <> 'OPEN' THEN RAISE EXCEPTION 'period_not_open' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM tre.restricted_fund r JOIN tre.budget_envelope b ON (b.tenant_id,b.id)=(r.tenant_id,r.budget_envelope_id)
                WHERE r.tenant_id=p_tenant AND (b.entity_id,b.period_id,b.purpose_key)=(env.entity_id,env.period_id,env.purpose_key)) THEN
        RAISE EXCEPTION 'HELD: RESTRICTED_FUND_NOT_ADMITTED: a restricted fund names this budget; restrictions need the B07 agreement version (MC04 combined ruling 2026-12-11 Q-4); re-entry B07'
            USING ERRCODE='55000';
    END IF;
    a := (q->>'amount')::numeric;
    headroom := env.approved_amount - tre.open_commitments(p_tenant, env.entity_id, env.period_id, env.purpose_key);
    IF a > headroom THEN RAISE EXCEPTION 'headroom_insufficient' USING ERRCODE='23514'; END IF;
    dg := tre.reserve_headroom_digest(p_tenant, q);
    SELECT r.id INTO reqid FROM pol.action_request r
     WHERE r.tenant_id=p_tenant AND r.scope_id=root AND r.action_key='ReserveHeadroom' AND r.state='APPROVED' AND r.payload->>'effect_digest'=dg
     ORDER BY r.created_at DESC, r.id LIMIT 1;
    IF reqid IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject, p_tenant, root, 'ReserveHeadroom', q->>'amount', q->>'currency', dg, reqid);
    at := clock_timestamp();
    edg := api._payload_hash(jsonb_build_object('kind','TRE_COMMITMENT','event','ISSUE','commitment_id',cid,'event_id',evid,'ordinal',1,
        'budget_envelope_id',env.id,'amount',q->>'amount','currency',q->>'currency','before_remaining','0','after_remaining',q->>'amount'));
    res := jsonb_build_object('commitment_id', cid, 'state', 'RESERVED', 'remaining', a, 'budget_envelope_id', env.id,
        'enforcement_id', e.enforcement_id, 'commitment_event_id', evid, 'command_contract', '0.4-semantic-audit-candidate');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'tre.spend_commitment',cid::text,h,w.actor_id,at,at,'COMMITTED');
    INSERT INTO tre.spend_commitment (id,tenant_id,version,created_at,updated_at,entity_id,purpose_ref,amount,currency,expires_at,state,purpose_ref_kind)
      VALUES (cid,p_tenant,1,at,at,env.entity_id,(q->>'purpose_ref')::uuid,a,q->>'currency',ex,'RESERVED',pk);
    INSERT INTO tre.commitment_event (id,tenant_id,occurrence_id,source_line_key,event_ordinal,event_at,previous_event_id,commitment_id,entity_id,
        budget_envelope_id,event_kind,amount,currency,before_remaining,after_remaining,actual_spend_occurrence_id)
      VALUES (evid,p_tenant,occ,'tre.commitment:'||cid::text||':ISSUE:1',1,at,NULL,cid,env.entity_id,env.id,'ISSUE',a,q->>'currency',0,a,NULL);
    INSERT INTO ops.committed_effect_slot (id,tenant_id,occurrence_id,source_line_key,effect_kind,ordinal,writer_domain,effect_ref,commit_hash,reversal_of_slot_id,typed_binding_id)
      VALUES (sid,p_tenant,occ,'tre.commitment:'||cid::text||':ISSUE:1','TRE_COMMITMENT',1,'TRE',evid,edg,NULL,bnd);
    INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,commitment_event_id,target_digest)
      VALUES (bnd,p_tenant,sid,'TRE_COMMITMENT',evid,edg);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions,committed_at)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReserveHeadroom',p_idempotency_key,h,'COMMITTED',w.actor_id,root,'CR-B04-NATIVE-EFFECT/v1',
        gen_random_uuid(),api._payload_hash(res),res,jsonb_build_array(jsonb_build_object('kind','ops.committed_effect_slot','id',sid)),'{}',at);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReserveHeadroom', 'tre.spend_commitment', cid, h);
    RETURN QUERY SELECT cid, 'RESERVED'::text, a, env.id, e.enforcement_id, sid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- C/ReleaseCommitment (TRE, 0.20r-project-spend-design-candidate)
-- Request: commitment_id, reason (1..4000), and for CONSUME actual_spend_receipt_id + actual_spend_allocations (Master shape).
-- RELEASE (no actual spend) is built: pre-state RESERVED (remaining > 0); one RELEASE event of the whole remaining amount (release
-- "remaining only", never below what is consumed), its TRE_COMMITMENT slot + binding, the COMMITTED native-effect receipt (the reason is
-- kept in its result projection), audit. A released commitment is never reopened. CONSUME is HELD before authority or any write: a
-- verified actual spend receipt and fin.project_cost_line_basis come from FIN/PAY actual-spend writers that are not admitted (Q-2).
CREATE FUNCTION api.release_commitment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (commitment_id uuid, state text, released_amount numeric, effect_slot_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        uu text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
        aa text := '^(?:[1-9][0-9]{0,29}(?:\.[0-9]{1,8})?|0\.(?=[0-9]{0,7}[1-9])[0-9]{1,8})$';
        q jsonb := p_request; ok boolean; h char(64); w record; prior ops.command_receipt; root uuid; at timestamptz; s bigint;
        sc tre.spend_commitment; lev tre.commitment_event; rem numeric; edg char(64); n int;
        evid uuid := gen_random_uuid(); sid uuid := gen_random_uuid(); bnd uuid := gen_random_uuid();
        occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND NOT EXISTS (SELECT FROM jsonb_object_keys(q) k WHERE k NOT IN ('commitment_id','reason','actual_spend_receipt_id','actual_spend_allocations'))
          AND jsonb_typeof(q->'commitment_id') = 'string' AND (q->>'commitment_id') COLLATE "C" ~ uu
          AND jsonb_typeof(q->'reason') = 'string' AND char_length(q->>'reason') BETWEEN 1 AND 4000
          AND (NOT q ? 'actual_spend_receipt_id' OR (jsonb_typeof(q->'actual_spend_receipt_id') = 'string' AND (q->>'actual_spend_receipt_id') COLLATE "C" ~ uu))
          AND (NOT q ? 'actual_spend_allocations' OR (q ? 'actual_spend_receipt_id' AND jsonb_typeof(q->'actual_spend_allocations') = 'array'
               AND jsonb_array_length(q->'actual_spend_allocations') BETWEEN 1 AND 100
               AND (SELECT count(DISTINCT x) FROM jsonb_array_elements(q->'actual_spend_allocations') x) = jsonb_array_length(q->'actual_spend_allocations')
               AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'actual_spend_allocations') x
                                WHERE jsonb_typeof(x) <> 'object'
                                   OR EXISTS (SELECT FROM jsonb_object_keys(x) k WHERE k NOT IN ('cost_basis_id','allocated_base_amount'))
                                   OR jsonb_typeof(x->'cost_basis_id') IS DISTINCT FROM 'string' OR (x->>'cost_basis_id') COLLATE "C" !~ uu
                                   OR jsonb_typeof(x->'allocated_base_amount') IS DISTINCT FROM 'string' OR char_length(x->>'allocated_base_amount') > 39
                                   OR (x->>'allocated_base_amount') COLLATE "C" !~ aa)));
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'release_commitment_request_invalid' USING ERRCODE='23514'; END IF;
    IF q ? 'actual_spend_receipt_id' THEN
        RAISE EXCEPTION 'HELD: ACTUAL_SPEND_NOT_ADMITTED: ReleaseCommitment CONSUME needs a verified actual spend receipt and fin.project_cost_line_basis, whose FIN/PAY actual-spend writers are not admitted (MC04 combined ruling 2026-12-11 Q-2: public posting HELD); re-entry the admitted actual-spend writer and its receipt; RELEASE without actual spend is built'
            USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ReleaseCommitment','tenant_id',p_tenant,'request',q));
    root := mdm._tenant_root(p_tenant);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, root, 'ReleaseCommitment');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ReleaseCommitment');
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.commitment_release.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ReleaseCommitment',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>root THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'commitment_id')::uuid, (prior.result_projection->>'state'),
            (prior.result_projection->>'released_amount')::numeric, (prior.effect_refs->0->>'id')::uuid, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.occurrence_id=prior.occurrence_id AND a.action_key='ReleaseCommitment'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO sc FROM tre.spend_commitment c WHERE c.tenant_id=p_tenant AND c.id=(q->>'commitment_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'commitment_unknown' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.spend_commitment:'||p_tenant::text||':'||sc.entity_id::text||':'||sc.purpose_ref::text, 0));
    SELECT * INTO lev FROM tre.commitment_event ev WHERE ev.tenant_id=p_tenant AND ev.commitment_id=sc.id ORDER BY ev.event_ordinal DESC LIMIT 1;
    rem := coalesce(lev.after_remaining, 0);
    IF rem <= 0 THEN RAISE EXCEPTION 'commitment_not_reserved' USING ERRCODE='23514'; END IF;
    n := lev.event_ordinal + 1;
    at := clock_timestamp();
    edg := api._payload_hash(jsonb_build_object('kind','TRE_COMMITMENT','event','RELEASE','commitment_id',sc.id,'event_id',evid,'ordinal',n,
        'budget_envelope_id',lev.budget_envelope_id,'amount',rem::text,'currency',sc.currency,'before_remaining',rem::text,'after_remaining','0'));
    res := jsonb_build_object('commitment_id', sc.id, 'state', 'RELEASED', 'released_amount', rem, 'reason', q->>'reason',
        'commitment_event_id', evid, 'command_contract', '0.20r-project-spend-design-candidate');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'tre.commitment_event',evid::text,h,w.actor_id,at,at,'COMMITTED');
    INSERT INTO tre.commitment_event (id,tenant_id,occurrence_id,source_line_key,event_ordinal,event_at,previous_event_id,commitment_id,entity_id,
        budget_envelope_id,event_kind,amount,currency,before_remaining,after_remaining,actual_spend_occurrence_id)
      VALUES (evid,p_tenant,occ,'tre.commitment:'||sc.id::text||':RELEASE:'||n,n,at,lev.id,sc.id,sc.entity_id,lev.budget_envelope_id,'RELEASE',
        rem,sc.currency,rem,0,NULL);
    INSERT INTO ops.committed_effect_slot (id,tenant_id,occurrence_id,source_line_key,effect_kind,ordinal,writer_domain,effect_ref,commit_hash,reversal_of_slot_id,typed_binding_id)
      VALUES (sid,p_tenant,occ,'tre.commitment:'||sc.id::text||':RELEASE:'||n,'TRE_COMMITMENT',1,'TRE',evid,edg,NULL,bnd);
    INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,commitment_event_id,target_digest)
      VALUES (bnd,p_tenant,sid,'TRE_COMMITMENT',evid,edg);
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions,committed_at)
      VALUES (rcp,p_tenant,1,at,at,occ,'ReleaseCommitment',p_idempotency_key,h,'COMMITTED',w.actor_id,root,'CR-B04-NATIVE-EFFECT/v1',
        gen_random_uuid(),api._payload_hash(res),res,jsonb_build_array(jsonb_build_object('kind','ops.committed_effect_slot','id',sid)),'{}',at);
    s := api._append_audit(p_tenant, root, w.actor_id, occ, 'ReleaseCommitment', 'tre.spend_commitment', sc.id, h);
    RETURN QUERY SELECT sc.id, 'RELEASED'::text, rem, sid, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
