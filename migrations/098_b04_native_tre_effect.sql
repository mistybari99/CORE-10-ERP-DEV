-- B04-D33-TRE / G-FIN-01. Provisional 080. Keep 058 reciprocal FKs and
-- 077 b01_receipt_evidence, immediate validator and original hashes intact.
-- Existing non-native contracts are outside every receipt predicate here.
CREATE UNIQUE INDEX native_effect_receipt_once ON ops.command_receipt (tenant_id, occurrence_id)
    WHERE contract_version = 'CR-B04-NATIVE-EFFECT/v1';

CREATE TRIGGER preserve_tre_receipt_update BEFORE UPDATE ON ops.command_receipt FOR EACH ROW
    WHEN (OLD.contract_version = 'CR-B04-NATIVE-EFFECT/v1' OR NEW.contract_version = 'CR-B04-NATIVE-EFFECT/v1')
    EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_tre_receipt_delete BEFORE DELETE ON ops.command_receipt FOR EACH ROW
    WHEN (OLD.contract_version = 'CR-B04-NATIVE-EFFECT/v1')
    EXECUTE FUNCTION iam.reject_identity_retarget();

-- 077 ISSUE hashes the canonical input string (no trailing fractional zero).
-- RELEASE hashes the previous event's numeric(38,8) remaining, including scale.
CREATE FUNCTION tre._commitment_event_digest(e tre.commitment_event) RETURNS char(64)
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object(
        'kind','TRE_COMMITMENT','event',e.event_kind,'commitment_id',e.commitment_id,
        'event_id',e.id,'ordinal',e.event_ordinal,'budget_envelope_id',e.budget_envelope_id,
        'amount',CASE e.event_kind WHEN 'ISSUE' THEN trim_scale(e.amount)::text ELSE e.amount::text END,
        'currency',e.currency,
        'before_remaining',CASE e.event_kind WHEN 'ISSUE' THEN '0' ELSE e.before_remaining::text END,
        'after_remaining',CASE e.event_kind WHEN 'ISSUE' THEN trim_scale(e.after_remaining)::text ELSE '0' END))
$$;
REVOKE ALL ON FUNCTION tre._commitment_event_digest(tre.commitment_event) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tre._commitment_event_digest(tre.commitment_event) TO c10_definer;

-- At COMMIT the writer has restored its context and the caller may be an
-- unprivileged LOGIN. Use the same forced RLS policies as the original writer.
CREATE FUNCTION api._check_native_tre_effect() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE
    ctx text := current_setting('c10.aud_tenant', true);
    t uuid := NEW.tenant_id;
    occ uuid;
    receipt ops.command_receipt;
    expected jsonb;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._aud_context(t);
    IF TG_TABLE_NAME = 'effect_binding' THEN
        SELECT s.occurrence_id INTO STRICT occ FROM ops.committed_effect_slot s
         WHERE (s.tenant_id,s.id) = (t,NEW.slot_id);
    ELSE
        occ := NEW.occurrence_id;
    END IF;

    -- 077 already locks the writer key and commitment. Serialize final reads
    -- for just this occurrence. The partial unique index also covers races
    -- between different receipt keys. Take a fresh snapshot after the lock.
    PERFORM pg_advisory_xact_lock(hashtextextended('tre.native_effect:'||t::text||':'||occ::text,0));
    SELECT * INTO receipt FROM ops.command_receipt r
     WHERE (r.tenant_id,r.occurrence_id) = (t,occ) AND r.contract_version='CR-B04-NATIVE-EFFECT/v1';
    SELECT jsonb_agg(jsonb_build_object('kind','ops.committed_effect_slot','id',s.id) ORDER BY s.id::text)
      INTO expected FROM ops.committed_effect_slot s WHERE (s.tenant_id,s.occurrence_id)=(t,occ);
    -- Sorting keeps array order immaterial. Exact JSON equality enforces both
    -- keys, types and cardinality, including no duplicates or additional refs.
    IF receipt.id IS NULL OR receipt.state <> 'COMMITTED' OR receipt.request_ref IS NOT NULL
       OR receipt.committed_at IS NULL OR expected IS NULL OR jsonb_array_length(expected) NOT BETWEEN 1 AND 1000
       OR expected IS DISTINCT FROM (SELECT jsonb_agg(ref ORDER BY ref->>'id')
                                        FROM jsonb_array_elements(receipt.effect_refs) ref) THEN
        RAISE EXCEPTION 'native_effect_refs_mismatch' USING ERRCODE='23514';
    END IF;

    IF receipt.scope_id IS DISTINCT FROM mdm._tenant_root(t)
       OR receipt.result_projection IS NULL
       OR receipt.result_hash IS DISTINCT FROM api._payload_hash(receipt.result_projection)
       -- A well-shaped ref must also point to the event this 077 result reports.
       OR NOT EXISTS (
           SELECT FROM ops.occurrence o
           JOIN ops.committed_effect_slot s ON (s.tenant_id,s.occurrence_id)=(o.tenant_id,o.id)
           JOIN tre.commitment_event e ON (e.tenant_id,e.id)=(s.tenant_id,s.effect_ref)
           WHERE (o.tenant_id,o.id)=(t,occ) AND o.state='COMMITTED'
             AND o.actor_id=receipt.actor_id AND o.payload_hash=receipt.payload_hash
             AND receipt.result_projection->>'commitment_event_id'=e.id::text
             AND receipt.result_projection->>'commitment_id'=e.commitment_id::text
             AND CASE e.event_kind
                 WHEN 'ISSUE' THEN (o.origin_namespace,o.origin_id)=('tre.spend_commitment',e.commitment_id::text)
                     AND receipt.result_projection->>'budget_envelope_id'=e.budget_envelope_id::text
                     AND receipt.result_projection->'remaining'=to_jsonb(e.amount)
                     AND receipt.result_projection->>'state'='RESERVED'
                 WHEN 'RELEASE' THEN (o.origin_namespace,o.origin_id)=('tre.commitment_event',e.id::text)
                     AND receipt.result_projection->'released_amount'=to_jsonb(e.amount)
                     AND receipt.result_projection->>'state'='RELEASED'
                 ELSE false END)
       OR EXISTS (
        SELECT FROM ops.committed_effect_slot s
        LEFT JOIN ops.effect_binding b ON (b.tenant_id,b.slot_id,b.id,b.target_kind) =
                                         (s.tenant_id,s.id,s.typed_binding_id,s.effect_kind)
        LEFT JOIN tre.commitment_event e ON (e.tenant_id,e.id)=(b.tenant_id,b.commitment_event_id)
        LEFT JOIN tre.spend_commitment c ON (c.tenant_id,c.id)=(e.tenant_id,e.commitment_id)
        LEFT JOIN tre.budget_envelope env ON (env.tenant_id,env.id)=(e.tenant_id,e.budget_envelope_id)
        WHERE (s.tenant_id,s.occurrence_id)=(t,occ) AND (
            s.effect_kind='TRE_COMMITMENT' AND s.writer_domain='TRE' AND s.reversal_of_slot_id IS NULL
            AND s.effect_ref=b.commitment_event_id AND b.target_digest=s.commit_hash
            AND (e.occurrence_id,e.source_line_key,e.event_ordinal)=(s.occurrence_id,s.source_line_key,s.ordinal)
            AND e.source_line_key='tre.commitment:'||e.commitment_id::text||':'||e.event_kind||':'||e.event_ordinal::text
            AND e.actual_spend_occurrence_id IS NULL AND e.amount>0
            AND (e.entity_id,e.currency)=(env.entity_id,env.currency)
            AND (e.entity_id,e.currency,e.amount)=(c.entity_id,c.currency,c.amount)
            AND s.commit_hash=tre._commitment_event_digest(e)
            AND CASE e.event_kind
                WHEN 'ISSUE' THEN receipt.action_key='ReserveHeadroom' AND e.event_ordinal=1 AND e.previous_event_id IS NULL
                    AND e.before_remaining=0 AND e.after_remaining=e.amount
                    AND EXISTS (
                        SELECT FROM pol.effect_enforcement a
                         WHERE (a.tenant_id,a.actor_id,a.scope_id,a.action_key)=(t,receipt.actor_id,receipt.scope_id,receipt.action_key)
                           AND a.id::text=receipt.result_projection->>'enforcement_id'
                           AND a.amount=trim_scale(e.amount)::text AND a.currency=e.currency AND a.outcome='PERMITTED_WITH_APPROVAL'
                           AND a.effect_digest=tre.reserve_headroom_digest(t,jsonb_build_object('entity_id',e.entity_id,
                               'budget_envelope_id',e.budget_envelope_id,'amount',a.amount,'currency',e.currency,
                               'purpose_ref',c.purpose_ref,'expires_at',c.expires_at)))
                WHEN 'RELEASE' THEN receipt.action_key='ReleaseCommitment'
                    AND e.before_remaining=e.amount AND e.after_remaining=0
                    AND EXISTS (
                        SELECT FROM tre.commitment_event prev
                         WHERE (prev.tenant_id,prev.id,prev.commitment_id,prev.budget_envelope_id) =
                               (t,e.previous_event_id,c.id,e.budget_envelope_id)
                           AND prev.event_kind='ISSUE' AND prev.event_ordinal+1=e.event_ordinal
                           AND prev.after_remaining=e.before_remaining AND prev.currency=e.currency)
                ELSE false END
        ) IS NOT TRUE
    ) THEN RAISE EXCEPTION 'native_tre_effect_mismatch' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant',coalesce(ctx,''),true);
    RETURN NULL;
END $$;
ALTER FUNCTION api._check_native_tre_effect() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._check_native_tre_effect() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER final_native_receipt AFTER INSERT ON ops.command_receipt
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.contract_version='CR-B04-NATIVE-EFFECT/v1')
    EXECUTE FUNCTION api._check_native_tre_effect();
CREATE CONSTRAINT TRIGGER final_native_slot AFTER INSERT ON ops.committed_effect_slot
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.effect_kind='TRE_COMMITMENT')
    EXECUTE FUNCTION api._check_native_tre_effect();
CREATE CONSTRAINT TRIGGER final_native_binding AFTER INSERT ON ops.effect_binding
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.target_kind='TRE_COMMITMENT')
    EXECUTE FUNCTION api._check_native_tre_effect();

-- Forward correction to 077: the RELEASE slot must use the event ordinal n.
-- No change to event, hash input, idempotency, grants or the CONSUME hold.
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
