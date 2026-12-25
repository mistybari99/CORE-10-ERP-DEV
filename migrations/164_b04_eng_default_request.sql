-- 164 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): two follow-ups of control's rulings of
-- 2026-12-25: K-165, K-176 (2) and K-179 (1) (the default approval also for four changes without an amount) and K-164 (8) (a refusal says nothing more than that it is one).
-- Sources: Center K-157 (1), K-158 (1), K-164 (8), K-165, K-166 (3) (4), K-176 (2), K-179 (1), H-20.3, H-21.33 (3), H-21.34; 036, 051, 052, 124, 132, 133.
--
-- (1) K-165. In a workspace that never adopted an approval setting nobody could open a review for another account of an account role (C-312) or for
--     a new bank account (C-314): 052 answered review_route_unavailable, so no supplier could be paid from a bank there. The same held for a looser
--     option of a business (C-321) and for another expiry date of a lot (C-319). Exactly these four actions, as an ordinary request of 052 at the tenant's root, now take the default route of 132: one independent reviewer. An approval is still required.
--     * A setting decides as soon as one is adopted, for any action, because 052 reviews such a request under whatever setting is in force. From
--       then on the default no longer serves them, also when that setting ends later, and an approval given on the default route is no longer used
--       (APPROVAL_ROUTE_SUPERSEDED): a new request goes to the setting's reviewers.
--     * An approval on the default route stands for 24 hours, as K-166 (4) has it for money; after that review_window_closed.
--     * CorrectLotExpiry and SetBusinessOption are named here before their commands land; until then the action has no kind and nothing changes for it.
--     * api.request_action gives the id of the default route back in its column route_version_id, as api.request_effect_approval does.
-- (2) K-164 (8). api._prove_scoped added a word of detail to 42501 (NO_CURRENT_GRANT, NOT_A_MEMBER, ...). A command that finds its place through a
--     document could therefore be told apart: with the word the document exists, without it it does not. The word is gone for every command and read
--     that asks this function. Who wants to know why a right is missing asks api.resolve_scope, which answers for the caller's own rights.
-- K-3: replaces pol.default_route_serves and api.request_action (132), api._adopt_request (052) and api._prove_scoped (051), each checked by hash
-- first; the bodies are the present ones with only the changes above. Renumbering: the file name only.
-- Tests: tests/b04-eng-default-request-postgres.mjs (receipt key b04_en_postgres).

DO $check$ DECLARE f record; BEGIN
    FOR f IN SELECT * FROM (VALUES
        ('pol.default_route_serves(uuid,uuid,text,jsonb)', 'c3df14bd4bdc07e14a6b8f648729dd75beb7a56c6272f04abe226da45609b11d'),
        ('api.request_action(text,uuid,uuid,text,jsonb,text,uuid[],bigint,timestamptz,text)', '7b48e9219b1d13622ba6d279e47b5dcdb6445eef87b1d80feea5cada95de8a04'),
        ('api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text)', '9d50d7b6acd1065eaeeb821072eb8e5cf6220343928fe0a13716a4bdb2015611'),
        ('api._prove_scoped(text,uuid,uuid,text)', '46902dce9894c3ec1ce36d48b24eca0e2b5eef40b034b1c83304eea26d44bc86')
        ) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL
           OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '164 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. which requests the default route serves
CREATE OR REPLACE FUNCTION pol.default_route_serves(p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_action='RegisterRuleDefinition'
                THEN p_payload->>'family_key' IS NOT DISTINCT FROM 'method_version_ref'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                WHEN p_action IN ('SetAccountRole','RegisterBankAccount','SetBusinessOption','CorrectLotExpiry')   -- K-165, K-176 (2), K-179 (1)
                     AND p_payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
                THEN pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'NONMONETARY'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                ELSE pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'MONETARY' AND pol.default_route_applies(p_tenant,p_action) END
$$;

-- ---------------------------------------------------------------- 2. the request and its adoption
CREATE OR REPLACE FUNCTION api.request_action(p_subject text, p_tenant uuid, p_scope uuid, p_action_key text, p_requested_payload jsonb, p_reason text, p_evidence_ids uuid[], p_source_expected_version bigint, p_review_until timestamp with time zone, p_idempotency_key text)
 RETURNS TABLE(request_id uuid, version bigint, state text, stage_id uuid, required_reviewers integer, request_payload_hash character, route_version_id uuid, audit_seq bigint, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; rt record; kind text; prior ops.command_receipt; pr pol.action_request;
        pb pol.review_intent_binding; ps pol.approval_stage_assignment; pl jsonb; ph char(64); h char(64); q integer; at timestamptz; s bigint; dr pol.default_approval_route;
        rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return (049 H2)
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_action_key IS NULL OR p_action_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_requested_payload IS NULL OR jsonb_typeof(p_requested_payload) IS DISTINCT FROM 'object' OR octet_length(p_requested_payload::text) > 65536
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_evidence_ids IS NULL OR coalesce(array_ndims(p_evidence_ids),1)<>1 OR array_position(p_evidence_ids,NULL) IS NOT NULL OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids)
       OR p_source_expected_version < 0
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'request_action_invalid' USING ERRCODE='23514'; END IF;
    IF p_action_key IN ('RequestAction','ReviewAction','TransitionRequest','AdoptRequest','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle',
                        'initial_owned_empire_classification','ProvisionTenant') OR p_action_key LIKE 'approval\_settings.%' THEN
        RAISE EXCEPTION 'request_action_reserved' USING ERRCODE='23514'; END IF;
    pl := jsonb_build_object('family_key','NONMONETARY_REQUEST','action_key',p_action_key,'requested_payload',p_requested_payload,'reason',p_reason,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y))
          || CASE WHEN p_source_expected_version IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('source_expected_version',p_source_expected_version::text) END;
    ph := api._payload_hash(pl);
    h := api._payload_hash(jsonb_build_object('action','RequestAction','scope_id',p_scope,'request_payload_hash',ph,'review_until',api._instant(p_review_until)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, p_action_key);   -- the requester's current authority for the requested action
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.request_action.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RequestAction',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT * INTO pb FROM pol.review_intent_binding b WHERE (b.tenant_id,b.creation_receipt_id)=(p_tenant,prior.id);
        IF prior.payload_hash<>h OR pb.id IS NULL OR pb.intent_key<>p_action_key THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pr FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,pb.request_id);
        SELECT * INTO ps FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.request_id)=(p_tenant,pr.id) ORDER BY x.stage_order LIMIT 1;
        RETURN QUERY SELECT pr.id, pr.version, pr.state, ps.id, ps.required_reviewer_count::integer, pr.payload_hash, coalesce(ps.policy_version_id, ps.default_route_id),
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.action_request',pr.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    kind := pol.action_kind_in_force(p_tenant, p_scope, p_action_key);   -- K-158 (2)
    IF kind IS NULL THEN RAISE EXCEPTION 'action_not_registered' USING ERRCODE='23514'; END IF;
    IF kind<>'NONMONETARY' THEN RAISE EXCEPTION 'action_is_monetary' USING ERRCODE='23514'; END IF;   -- a monetary effect is reviewed as an effect approval
    IF EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=p_action_key AND g.subject_kind<>'NONMONETARY') THEN
        RAISE EXCEPTION 'action_subject_kind_drift' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM unnest(p_evidence_ids) e WHERE NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,e))) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, ph::text, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL THEN
        -- K-165: two changes without an amount have the default route in a workspace that never adopted any setting: one independent reviewer
        IF NOT pol.default_route_serves(p_tenant, p_scope, p_action_key, pl) THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
        dr := api._default_approval_route(p_tenant);
        q := pol.require_quorum(pol.quorum_of(dr.parameters), NULL);
    ELSE
        q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);   -- M041: derived from the policy, 1..20, never stated by the client
    END IF;
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.action_request',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (rid,p_tenant,1,at,at,p_scope,p_action_key,ph,pl,w.actor_id,occ,'SUBMITTED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RequestAction',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'CR-B02-REQUEST-LIFECYCLE-E/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('request_id',rid::text,'version',1)),jsonb_build_object('request_id',rid::text,'version',1),'[]','{}');
    INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,
        route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (gen_random_uuid(),p_tenant,rid,p_scope,p_action_key,'CR-B02-REQUEST-LIFECYCLE-E/v1','CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',ph,ph,CASE WHEN dr.id IS NULL THEN rt.route_digest ELSE dr.route_digest::text END,
        'APPLY_AFTER_REVIEW',p_review_until,rcp);
    INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,default_route_id,state)
      VALUES (sid,p_tenant,rid,'review.1',1,q,CASE WHEN dr.id IS NULL THEN rt.policy_version_id END,NULL,dr.id,'PENDING');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RequestAction', 'pol.action_request', rid, h);
    RETURN QUERY SELECT rid, 1::bigint, 'SUBMITTED'::text, sid, q, ph, coalesce(dr.id, rt.policy_version_id), s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api._adopt_request(p_subject text, p_tenant uuid, p_request uuid, p_action_key text, p_expected_request_version bigint,
    p_request_payload_hash text, p_effect_digest text, p_effect_refs uuid[], p_result_projection jsonb, p_idempotency_key text)
RETURNS TABLE (request_id uuid, target_receipt_id uuid, consumption_id uuid, state text, request_version bigint, audit_seq bigint, replayed boolean,
               approved_payload jsonb)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior ops.command_receipt; r pol.action_request; b pol.review_intent_binding; d pol.review_decision; c pol.review_intent_consumption;
        sc uuid; ak text; at timestamptz; proj jsonb; stages char(64); sq bigint; rcp uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_request IS NULL OR p_expected_request_version IS NULL OR p_expected_request_version<0
       OR p_action_key IS NULL OR p_action_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_request_payload_hash IS NULL OR p_request_payload_hash COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR (p_effect_refs IS NOT NULL AND (coalesce(array_ndims(p_effect_refs),0)<>1 OR array_position(p_effect_refs,NULL) IS NOT NULL
           OR cardinality(p_effect_refs) NOT BETWEEN 1 AND 1000 OR (SELECT count(DISTINCT y) FROM unnest(p_effect_refs) y)<>cardinality(p_effect_refs)))
       OR (p_result_projection IS NOT NULL AND jsonb_typeof(p_result_projection) IS DISTINCT FROM 'object')
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'adopt_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','AdoptRequest','request_id',p_request,'action_key',p_action_key,
            'expected_request_version',p_expected_request_version,'request_payload_hash',p_request_payload_hash,'effect_digest',p_effect_digest));
    SELECT x.scope_id, x.action_key INTO sc, ak FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, sc, ak);   -- current authority for the requested action, rechecked now
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.adopt_request.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));
    SELECT * INTO prior FROM ops.command_receipt x WHERE (x.tenant_id,x.action_key,x.idempotency_key)=(p_tenant,ak,p_idempotency_key);
    IF FOUND THEN   -- T/460: the same replay returns the original receipt
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.request_ref IS DISTINCT FROM p_request THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO c FROM pol.review_intent_consumption x WHERE (x.tenant_id,x.apply_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT p_request, prior.id, c.id, 'ADOPTED'::text,
            (SELECT x.version FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,p_request)),
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.review_intent_consumption',c.id)), true,
            (SELECT x.payload->'requested_payload' FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,p_request));
        RETURN;
    END IF;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    SELECT * INTO b FROM pol.review_intent_binding x WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id);
    IF b.id IS NULL OR b.intent_version<>'CR-B02-REQUEST-LIFECYCLE-E/v1' OR b.mode<>'APPLY_AFTER_REVIEW' THEN
        RAISE EXCEPTION 'request_not_adoptable' USING ERRCODE='23514'; END IF;
    IF p_action_key<>r.action_key OR p_action_key<>b.intent_key THEN   -- MC04: an approval is never consumed by another action's writer
        RAISE EXCEPTION 'adopt_action_mismatch' USING ERRCODE='42501'; END IF;
    IF r.state='ADOPTED' OR EXISTS (SELECT FROM pol.review_intent_consumption x WHERE (x.tenant_id,x.binding_id)=(p_tenant,b.id)) THEN
        RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;   -- one committed apply per binding
    IF r.state='WITHDRAWN' THEN RAISE EXCEPTION 'request_withdrawn' USING ERRCODE='23514'; END IF;   -- no replay after withdrawal
    IF r.state='EXPIRED' THEN RAISE EXCEPTION 'request_expired' USING ERRCODE='23514'; END IF;
    IF r.state<>'APPROVED' OR NOT pol.request_fully_approved(p_tenant,r.id) THEN RAISE EXCEPTION 'request_not_approved' USING ERRCODE='23514'; END IF;
    IF r.version<>p_expected_request_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF r.payload_hash<>p_request_payload_hash THEN RAISE EXCEPTION 'request_payload_mismatch' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(r.payload->'requested_payload') IS DISTINCT FROM 'object' OR p_effect_digest<>api._payload_hash(r.payload->'requested_payload') THEN
        RAISE EXCEPTION 'adopt_effect_digest_mismatch' USING ERRCODE='23514'; END IF;   -- MC04: the effect is exactly the approved payload
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'adopter_not_requester' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    IF at >= b.valid_until THEN RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pol.approval_stage_assignment g WHERE g.tenant_id=p_tenant AND g.request_id=r.id AND g.default_route_id IS NOT NULL) THEN   -- K-165
        IF NOT pol.default_route_serves(p_tenant, r.scope_id, r.action_key, r.payload) THEN
            RAISE EXCEPTION 'HELD: APPROVAL_ROUTE_SUPERSEDED: this approval was given on the default route and an approval setting was adopted since; re-entry a new request, reviewed under the setting' USING ERRCODE='55000'; END IF;
        IF at >= (SELECT max(x.reviewed_at) FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.request_id=r.id AND x.decision='APPROVE')
                 + make_interval(mins => ((api._default_approval_route(p_tenant)).parameters->>'expiry_minutes')::integer) THEN
            RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514'; END IF;
    END IF;
    IF p_effect_refs IS NULL THEN
        RAISE EXCEPTION 'HELD: no owning-domain handler adopts action %; an adoption happens only inside the owning writer', ak USING ERRCODE='55000'; END IF;
    -- the final approval: the newest APPROVE of the last stage (every stage is APPROVED with its distinct-reviewer quorum, 031 guard)
    SELECT x.* INTO d FROM pol.review_decision x JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.id)=(x.tenant_id,x.stage_assignment_id)
     WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id) AND x.decision='APPROVE' ORDER BY s.stage_order DESC, x.reviewed_at DESC, x.version DESC LIMIT 1;
    SELECT encode(sha256(convert_to(string_agg(s.id::text||':'||s.stage_key||':'||s.state||':'||s.required_reviewer_count::text, '|' ORDER BY s.stage_order),'UTF8')),'hex')
      INTO stages FROM pol.approval_stage_assignment s WHERE (s.tenant_id,s.request_id)=(p_tenant,r.id);
    proj := coalesce(p_result_projection,'{}'::jsonb) || jsonb_build_object('request_id',r.id::text,'state','ADOPTED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.review_intent_consumption',cid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,committed_at,result_hash,result_projection,request_ref,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,r.action_key,p_idempotency_key,h,'COMMITTED',w.actor_id,r.scope_id,'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',gen_random_uuid(),at,
        api._payload_hash(proj),proj,r.id,(SELECT jsonb_agg(y::text ORDER BY y::text) FROM unnest(p_effect_refs) y),
        jsonb_build_object('pol.action_request',r.version+1));
    INSERT INTO pol.review_intent_consumption (id,tenant_id,binding_id,final_review_decision_id,apply_receipt_id,normalized_apply_digest,approved_stage_set_digest)
      VALUES (cid,p_tenant,b.id,d.id,rcp,h,stages);
    UPDATE pol.action_request x SET state='ADOPTED', version=x.version+1, updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id;
    sq := api._append_audit(p_tenant, r.scope_id, w.actor_id, occ, 'AdoptRequest', 'pol.review_intent_consumption', cid, h);
    RETURN QUERY SELECT r.id, rcp, cid, 'ADOPTED'::text, r.version+1, sq, false, r.payload->'requested_payload';
END $$;

-- ---------------------------------------------------------------- 3. the refusal
CREATE OR REPLACE FUNCTION api._prove_scoped(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (principal_id uuid, membership_id uuid, fact text)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE r record;
BEGIN
    PERFORM api._require_bound_subject(p_subject);
    IF p_subject IS NULL OR p_tenant IS NULL OR p_scope IS NULL OR p_action IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT * INTO r FROM iam.resolve_scope_fact(p_subject, p_tenant, p_scope, p_action);
    IF r.fact IS NULL OR r.fact NOT IN ('ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- K-164 (8): why is for api.resolve_scope, not for a refused command
    RETURN QUERY SELECT r.principal_id, r.membership_id, r.fact;
END $$;
