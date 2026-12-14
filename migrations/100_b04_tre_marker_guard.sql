-- 100 FIN-M1B-TRE-01 (Lead correction, Plan C rulings 2026-12-14 B): ordinary inactive-marker historical replay fails closed.
-- Measured on 001-099 (tests/b04-s11-postgres.mjs FIN-M1B-TRE-01): with this database's synthetic isolation marker dead (provisioner
-- role changed shape) or attested for another database, api.reserve_headroom and api.release_commitment still committed new TRE effects
-- and replayed historical receipts, although the fiscal period they depend on (S1, marker-bound) is invisible. Both writers now refuse
-- 55000 HELD after request validation and authority, before the idempotent replay or any effect read, unless the live marker exists, the 059/053 B-2 precedent. Bodies are otherwise
-- byte-identical to 095 (reserve_headroom) and 098 (release_commitment); CREATE OR REPLACE keeps OID, owner, ACL and SECURITY DEFINER.
CREATE OR REPLACE FUNCTION api.reserve_headroom(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
    IF sas.live_synthetic_marker() IS NULL THEN   -- FIN-M1B-TRE-01: fail closed after validation and authority, before the idempotent replay and any effect read
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: % acts only inside a live synthetic isolation context (FIN-M1B-TRE-01)', 'ReserveHeadroom' USING ERRCODE='55000';
    END IF;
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

CREATE OR REPLACE FUNCTION api.release_commitment(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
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
    IF sas.live_synthetic_marker() IS NULL THEN   -- FIN-M1B-TRE-01: fail closed after validation and authority, before the idempotent replay and any effect read
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: % acts only inside a live synthetic isolation context (FIN-M1B-TRE-01)', 'ReleaseCommitment' USING ERRCODE='55000';
    END IF;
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
      VALUES (sid,p_tenant,occ,'tre.commitment:'||sc.id::text||':RELEASE:'||n,'TRE_COMMITMENT',n,'TRE',evid,edg,NULL,bnd);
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
