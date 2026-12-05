-- 036: CP07 remediation (CR-B02-MC-CP07-B1B3-REMEDIATION-01). LOCAL CANDIDATE, unreviewed. 034/035 are checksum-pinned; every change is made here.
--   B1  authority isolation: every live authority/enforcement path requires READ COMMITTED (SQLSTATE C1E03 otherwise) and every live reader is VOLATILE, so each
--       statement after the barrier takes a fresh snapshot; live review/request inserts re-prove the actor at the database clock under the barrier.
--   B2  withdrawal protection: a published settings version can never be withdrawn (database trigger under the same exclusive barrier as publication).
--       Ending adopted settings is ONLY the controlled REVOKE/SUSPEND lifecycle (035). An unpublished proposal can still be withdrawn.
--   B3  restricted approval workflow: request, stage, review/quorum, definition registration and monetary-effect approval are api.* functions. The actor is
--       proved relationally (verified subject -> root membership -> current ALLOW grant) at the database clock; tenant/scope/route/digests are derived by the
--       database from stored rows, never taken from the caller. The application role still has no table privilege.

-- ---------------------------------------------------------------- B1
CREATE FUNCTION pol.require_read_committed() RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
        RAISE EXCEPTION 'live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority' USING ERRCODE='C1E03';
    END IF;
END $$;
REVOKE ALL ON FUNCTION pol.require_read_committed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.require_read_committed() TO c10_definer;

-- The shared barrier is the first step of every live check (api._prove, settings_authority_ok live branch, commit-time enforcement revalidation),
-- so the isolation requirement is enforced at the single chokepoint.
CREATE OR REPLACE FUNCTION pol.authority_barrier_shared(p_tenant uuid) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('authority|'||lower(p_tenant::text),0));
END $$;

-- The exclusive barrier taken explicitly, FIRST, by a writer that must serialise with publication (B2). Same lock the exclusive triggers use.
CREATE FUNCTION pol.take_authority_barrier(p_tenant uuid) RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT pg_advisory_xact_lock(hashtextextended('authority|'||lower(p_tenant::text),0)) $$;
REVOKE ALL ON FUNCTION pol.take_authority_barrier(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.take_authority_barrier(uuid) TO c10_definer;

-- Live readers become VOLATILE: a STABLE function would keep the CALLING statement's snapshot, taken before the barrier wait, and could read authority that a
-- concurrent revocation had already replaced. VOLATILE gives every statement inside a fresh snapshot (READ COMMITTED).
CREATE OR REPLACE FUNCTION api.effective_settings(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_at timestamptz)
RETURNS TABLE (settings_version_id uuid, version_no integer, policy_version_id uuid, parameters jsonb, proposal_digest text, assignment_digest text, adoption_id uuid,
               rule_definition_id uuid, proof_ref uuid, definition_hash text, effective_from timestamptz, effective_to timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT e.settings_version_id,e.version_no,e.policy_version_id,e.parameters,e.proposal_digest,e.assignment_digest,e.adoption_id,
        pv.rule_definition_id,pv.proof_ref,pv.definition_hash::text,pv.effective_from,pv.effective_to
      FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,p_at) e JOIN pol.policy_version pv ON pv.tenant_id=p_tenant AND pv.id=e.policy_version_id;
END $$;

CREATE OR REPLACE FUNCTION api.action_subject_kind(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN (SELECT k.subject_kind FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action);
END $$;

CREATE OR REPLACE FUNCTION api.termination_history(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (id uuid, settings_version_id uuid, seq integer, kind text, reason text, actor_id uuid, observed_at text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT t.id,t.settings_version_id,t.seq,t.kind,t.reason,t.actor_id,t.observed_at FROM pol.settings_termination t
      WHERE t.tenant_id=p_tenant AND t.scope_id=p_scope AND t.action_key=p_action ORDER BY t.observed_at::numeric, t.seq;
END $$;

CREATE OR REPLACE FUNCTION api.assert_enforced(p_enforcement uuid, p_tenant uuid, p_action text, p_effect_digest text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    IF NOT EXISTS (SELECT 1 FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.id=p_enforcement AND e.action_key=p_action AND e.effect_digest=p_effect_digest
                     AND e.xact_id=pg_current_xact_id()) THEN
        RAISE EXCEPTION 'enforcement_held:NOT_ENFORCED' USING ERRCODE='C1E01'; END IF;
END $$;

-- Session / root-scope reads supply authority facts to the route: same isolation requirement, fresh snapshot per statement.
CREATE OR REPLACE FUNCTION api.session_registered(p_subject text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    RETURN (SELECT count(*) = 1 FROM iam.principal WHERE auth_subject = p_subject AND state = 'ACTIVE');
END $$;
CREATE OR REPLACE FUNCTION api.root_membership(p_subject text, p_tenant uuid, p_scope uuid) RETURNS TABLE (principal_id uuid, tenant_id uuid, scope_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    RETURN QUERY SELECT m.principal_id, p_tenant, p_scope FROM iam.current_root_membership(p_subject, p_tenant, p_scope) AS m;
END $$;
CREATE OR REPLACE FUNCTION api.direct_root_deny_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    RETURN iam.direct_root_deny_basis(p_subject, p_tenant, p_scope, p_action);
END $$;
CREATE OR REPLACE FUNCTION api.workspaces(p_subject text) RETURNS TABLE (tenant_id uuid, scope_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    RETURN QUERY SELECT DISTINCT m.tenant_id, m.scope_id FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
      CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,m.tenant_id,m.scope_id) AS c
     WHERE p.auth_subject=p_subject AND p.state='ACTIVE' ORDER BY m.tenant_id, m.scope_id;
END $$;

-- ---------------------------------------------------------------- B2: a published version cannot be withdrawn
CREATE FUNCTION pol.reject_published_withdrawal() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.state<>'WITHDRAWN' THEN RETURN NEW; END IF;
    PERFORM pol.take_authority_barrier(NEW.tenant_id);   -- the SAME exclusive barrier publication takes: publication and withdrawal are totally ordered
    PERFORM pol.require_read_committed();                -- the check below must see every publication committed before the barrier was granted
    IF EXISTS (SELECT 1 FROM pol.settings_publication p WHERE p.tenant_id=NEW.tenant_id AND p.settings_version_id=NEW.supersedes_id) THEN
        RAISE EXCEPTION 'a published settings version cannot be withdrawn; ending adopted settings is the controlled revoke/suspend lifecycle' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.reject_published_withdrawal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.reject_published_withdrawal() TO c10_definer;
-- a pure guard: it only refuses, so its firing order relative to the 032 authority guard is irrelevant
CREATE TRIGGER settings_withdrawal_guard BEFORE INSERT ON pol.approval_settings_version FOR EACH ROW EXECUTE FUNCTION pol.reject_published_withdrawal();

CREATE OR REPLACE FUNCTION api.settings_append(p_subject text, p_version jsonb, p_audit jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE v pol.approval_settings_version; a pol.approval_settings_audit; d iam.scope_decision; act text;
BEGIN
    v:=jsonb_populate_record(NULL::pol.approval_settings_version,p_version); a:=jsonb_populate_record(NULL::pol.approval_settings_audit,p_audit);
    IF v.state='WITHDRAWN' THEN PERFORM pol.take_authority_barrier(v.tenant_id); END IF;  -- exclusive first: totally ordered against publication
    SELECT * INTO d FROM iam.scope_decision WHERE tenant_id=v.tenant_id AND id=v.authority_decision_id;
    act:=CASE v.state WHEN 'PROPOSED' THEN 'approval_settings.propose' ELSE 'approval_settings.withdraw' END;
    IF NOT FOUND OR d.action_key<>act OR d.scope_id<>v.scope_id OR d.principal_id<>v.actor_id OR a.actor_id<>v.actor_id OR a.version_id<>v.id OR a.tenant_id<>v.tenant_id
       OR d.decided_at<>pol.micros_to_ts(v.observed_at) OR a.observed_at<>v.observed_at THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM api._prove(p_subject,v.tenant_id,v.scope_id,act) p WHERE p.principal_id=v.actor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    INSERT INTO pol.approval_settings_version SELECT v.*; INSERT INTO pol.approval_settings_audit SELECT a.*;
END $$;

-- Which versions of this scope/action already have a publication (the service refuses to withdraw them before it writes anything).
CREATE FUNCTION api.settings_published(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (settings_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT p.settings_version_id FROM pol.settings_publication p WHERE p.tenant_id=p_tenant AND p.scope_id=p_scope AND p.action_key=p_action;
END $$;

-- ---------------------------------------------------------------- B3: definer privileges for the review writers
DO $$ DECLARE w text; BEGIN
    FOREACH w IN ARRAY ARRAY['ops.occurrence','ops.command_receipt','pol.action_request','pol.review_intent_binding','pol.approval_stage_assignment','pol.review_decision','pol.registered_definition'] LOOP
        EXECUTE format('GRANT INSERT ON %s TO c10_definer',w);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)',w);
    END LOOP;
    FOREACH w IN ARRAY ARRAY['pol.action_request','pol.approval_stage_assignment'] LOOP
        EXECUTE format('GRANT UPDATE ON %s TO c10_definer',w);
        EXECUTE format('CREATE POLICY c10_definer_update ON %s FOR UPDATE TO c10_definer USING (true) WITH CHECK (true)',w);
    END LOOP;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pol TO c10_definer;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ops TO c10_definer;

CREATE FUNCTION pol.ordinary_route_digest() RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS
$$ SELECT encode(sha256(convert_to('CR-B02-POLICY-LIFECYCLE/ordinary-route/v1','UTF8')),'hex') $$;
REVOKE ALL ON FUNCTION pol.ordinary_route_digest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.ordinary_route_digest() TO c10_definer;

-- The review route for a rule-lifecycle request, derived from stored facts only: the newest currently EFFECTIVE (published, adopted, unterminated) approval-settings
-- policy of this scope governs ordinary review; with none, only an OPEN Owner genesis route for exactly this artifact does. Nothing is caller-chosen.
CREATE FUNCTION pol.review_route(p_tenant uuid, p_scope uuid, p_hash text, p_at timestamptz) RETURNS TABLE (policy_version_id uuid, genesis_route_id uuid, route_digest text, route_version text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE pv uuid; g pol.genesis_route%ROWTYPE;
BEGIN
    SELECT e.policy_version_id INTO pv FROM (SELECT DISTINCT s.action_key FROM pol.approval_settings_version s WHERE s.tenant_id=p_tenant AND s.scope_id=p_scope) a
      CROSS JOIN LATERAL pol.effective_approval_settings(p_tenant,p_scope,a.action_key,p_at) e
      JOIN pol.policy_version v ON v.tenant_id=p_tenant AND v.id=e.policy_version_id ORDER BY v.effective_from DESC LIMIT 1;
    IF pv IS NOT NULL THEN RETURN QUERY SELECT pv,NULL::uuid,pol.ordinary_route_digest(),NULL::text; RETURN; END IF;
    SELECT * INTO g FROM pol.genesis_route r WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.family_key='APPROVAL' AND r.definition_hash::text=p_hash
       AND pol.genesis_route_state(r.tenant_id,r.id,p_at)='OPEN' ORDER BY r.created_at DESC LIMIT 1;
    IF FOUND THEN RETURN QUERY SELECT NULL::uuid,g.id,g.intent_digest::text,g.route_version; END IF;
END $$;
REVOKE ALL ON FUNCTION pol.review_route(uuid,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.review_route(uuid,uuid,text,timestamptz) TO c10_definer;

-- Defence in depth for LIVE inserts (only the api.* functions run as c10_definer): the actor of a request or a review is re-proved at the database clock under
-- the shared barrier, immediately before the row is written. Historical rows (restore) are unaffected: they keep the recorded-instant guards.
CREATE FUNCTION pol.require_live_actor() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE who uuid; act text; sc uuid;
BEGIN
    IF current_user<>'c10_definer' THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME='action_request' THEN who:=NEW.requested_by; act:=NEW.action_key; sc:=NEW.scope_id;
    ELSE who:=NEW.reviewer_id; act:='ReviewAction'; SELECT r.scope_id INTO sc FROM pol.action_request r WHERE r.tenant_id=NEW.tenant_id AND r.id=NEW.request_id; END IF;
    PERFORM pol.authority_barrier_shared(NEW.tenant_id);
    IF sc IS NULL OR NOT pol.authorized_at(NEW.tenant_id,who,sc,act,clock_timestamp()) THEN
        RAISE EXCEPTION 'the actor does not hold current authority for this exact tenant, scope and action' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_live_actor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.require_live_actor() TO c10_definer;
CREATE TRIGGER live_actor BEFORE INSERT ON pol.action_request FOR EACH ROW EXECUTE FUNCTION pol.require_live_actor();
CREATE TRIGGER live_actor BEFORE INSERT ON pol.review_decision FOR EACH ROW EXECUTE FUNCTION pol.require_live_actor();

-- Reviews of a MONETARY effect approval get the same independence guard as the rule-lifecycle reviews: a pending stage of the effective policy, a reviewer who is
-- not the requester, current ReviewAction authority with a matching membership, within the request's review window, earlier stages approved.
CREATE OR REPLACE FUNCTION pol.require_ordinary_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; b pol.review_intent_binding%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy')
       AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=r.tenant_id AND k.action_key=r.action_key AND k.scope_id=r.scope_id AND k.subject_kind='MONETARY') THEN RETURN NEW; END IF;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=NEW.stage_assignment_id;
    SELECT * INTO b FROM pol.review_intent_binding WHERE tenant_id=NEW.tenant_id AND request_id=NEW.request_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    IF r.id IS NULL OR s.id IS NULL OR b.id IS NULL OR pv.id IS NULL OR s.request_id<>r.id OR s.state<>'PENDING' OR s.policy_version_id IS DISTINCT FROM NEW.policy_version_id
       OR NEW.reviewer_id=r.requested_by OR r.state NOT IN ('SUBMITTED','PENDING')
       OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at>=b.valid_until OR NEW.reviewed_at>clock_timestamp()
       OR NOT (pv.effective_from<=NEW.reviewed_at AND (pv.effective_to IS NULL OR pv.effective_to>NEW.reviewed_at))
       OR EXISTS (SELECT 1 FROM pol.approval_stage_assignment p WHERE p.tenant_id=r.tenant_id AND p.request_id=r.id AND p.stage_order<s.stage_order AND p.state<>'APPROVED')
       OR NOT pol.authorized_at(NEW.tenant_id,NEW.reviewer_id,r.scope_id,'ReviewAction',NEW.reviewed_at)
       OR NOT EXISTS (SELECT 1 FROM iam.scope_decision a JOIN iam.membership m ON m.tenant_id=a.tenant_id AND m.id=a.membership_id
            WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.review_authority_decision_id AND a.allowed AND a.action_key='ReviewAction'
              AND a.principal_id=NEW.reviewer_id AND a.scope_id=r.scope_id AND a.decided_at<=NEW.reviewed_at
              AND m.principal_id=NEW.reviewer_id AND m.scope_id=r.scope_id AND m.state='ACTIVE') THEN
        RAISE EXCEPTION 'review requires an independent, currently authorized reviewer, a pending stage and the exact request binding' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- B3: request / stage / review / registration writers
-- Internal: one request with its receipt, binding and (single) review stage. Everything derived here comes from the arguments the public wrappers validated.
CREATE FUNCTION api._open_request(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb, p_valid_until timestamptz, p_required integer,
    p_policy uuid, p_route uuid, p_route_digest text) RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; at timestamptz; rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); ph text; rph text;
BEGIN
    IF p_valid_until IS NULL OR p_valid_until<=clock_timestamp() OR p_required IS NULL OR p_required<1 OR p_required>100 OR p_route_digest COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR (p_policy IS NULL)=(p_route IS NULL) THEN RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,p_action);      -- the requester: verified subject, root membership, current ALLOW grant for THIS action and scope
    at:=clock_timestamp();
    ph:=ops.flat_evidence_hash(p_payload); rph:=ops.flat_evidence_hash(jsonb_build_object('request',rid));
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'policy-lifecycle',rcp::text,rph,w.actor_id,at-interval '2 seconds',at-interval '1 second','CAPTURED');
    INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (rid,p_tenant,1,at,at,p_scope,p_action,ph,p_payload,w.actor_id,NULL,'SUBMITTED');
    INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RequestAction',rcp::text,rph,'RECORDED',w.actor_id,p_scope,'policy-lifecycle.v1',gen_random_uuid(),'{}'::jsonb,'[]'::jsonb,'{}'::jsonb);
    INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (gen_random_uuid(),p_tenant,rid,p_scope,p_action,'CR-B02-POLICY-LIFECYCLE/v1',NULL,ph,encode(sha256(convert_to(p_payload::text,'UTF8')),'hex'),p_route_digest,'REVIEW_ONLY',p_valid_until,rcp);
    INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,state)
      VALUES (sid,p_tenant,rid,CASE WHEN p_route IS NULL THEN 'review.1' ELSE 'genesis.review' END,CASE WHEN p_route IS NULL THEN 1 ELSE 0 END,p_required,p_policy,p_route,'PENDING');
    RETURN QUERY SELECT rid,sid;
END $$;

-- The newest still-open proposal of this scope/action: the only version a rule-lifecycle request may concern (not withdrawn, never published).
CREATE FUNCTION api._open_proposal(p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid) RETURNS pol.approval_settings_version
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE sv pol.approval_settings_version;
BEGIN
    SELECT * INTO sv FROM pol.approval_settings_version v WHERE v.tenant_id=p_tenant AND v.scope_id=p_scope AND v.action_key=p_action ORDER BY v.version_no DESC LIMIT 1;
    IF NOT FOUND OR sv.id<>p_settings_version OR sv.state<>'PROPOSED' OR sv.artifact_hash IS NULL
       OR EXISTS (SELECT 1 FROM pol.settings_publication p WHERE p.tenant_id=p_tenant AND p.settings_version_id=sv.id) THEN
        RAISE EXCEPTION 'settings_version_unknown' USING ERRCODE='23514'; END IF;
    RETURN sv;
END $$;
REVOKE ALL ON FUNCTION api._open_proposal(uuid,uuid,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION api._open_request(text,uuid,uuid,text,jsonb,timestamptz,integer,uuid,uuid,text) FROM PUBLIC;

CREATE FUNCTION api.request_definition_registration(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid, p_valid_until timestamptz, p_required integer)
RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE sv pol.approval_settings_version; rt record; payload jsonb;
BEGIN
    PERFORM api._prove(p_subject,p_tenant,p_scope,'RegisterRuleDefinition');   -- actor first: nothing about stored state is disclosed to a caller without authority
    sv:=api._open_proposal(p_tenant,p_scope,p_action,p_settings_version);
    SELECT * INTO rt FROM pol.review_route(p_tenant,p_scope,sv.artifact_hash::text,clock_timestamp());
    IF NOT FOUND THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    payload:=jsonb_build_object('family_key','APPROVAL','definition_hash',sv.artifact_hash)
        || CASE WHEN rt.genesis_route_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('genesis_route_id',rt.genesis_route_id,'route_version',rt.route_version) END;
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,'RegisterRuleDefinition',payload,p_valid_until,p_required,rt.policy_version_id,rt.genesis_route_id,rt.route_digest);
END $$;

CREATE FUNCTION api.request_policy_publication(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid, p_proof uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_valid_until timestamptz, p_required integer) RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE sv pol.approval_settings_version; rt record; def pol.registered_definition; payload jsonb; fmt constant text:='YYYY-MM-DD"T"HH24:MI:SS"Z"';
BEGIN
    PERFORM api._prove(p_subject,p_tenant,p_scope,'PublishPolicy');
    sv:=api._open_proposal(p_tenant,p_scope,p_action,p_settings_version);
    IF p_proof IS NULL OR p_effective_from IS NULL OR p_effective_from<=clock_timestamp() OR (p_effective_to IS NOT NULL AND p_effective_to<=p_effective_from) THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO def FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.scope_id=p_scope AND d.family_key='APPROVAL' AND d.definition_hash::text=sv.artifact_hash::text
       ORDER BY d.effective_from DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'review_definition_unregistered' USING ERRCODE='23514'; END IF;
    -- the proof must already be this scope's evidence receipt of exactly the registered definition artifact (re-proved again at publication)
    IF NOT EXISTS (SELECT 1 FROM aud.evidence_receipt e WHERE e.tenant_id=p_tenant AND e.id=p_proof AND e.scope_id=p_scope AND e.artifact_hash=def.definition_hash AND e.artifact_ref=def.definition_artifact_id) THEN
        RAISE EXCEPTION 'review_proof_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant,p_scope,sv.artifact_hash::text,clock_timestamp());
    IF NOT FOUND THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    -- The reviewed payload carries the ENTIRE publication: definition, rule definition, policy kind, proof, start AND the expiry (null = no expiry).
    payload:=jsonb_build_object('family_key','APPROVAL','definition_hash',sv.artifact_hash,'rule_definition_id',def.id,'policy_kind','approval_settings:'||sv.id,'proof_id',p_proof,
        'effective_from',to_char(p_effective_from AT TIME ZONE 'UTC',fmt),'settings_version_id',sv.id,'proposal_digest',sv.proposal_digest,'action_key',p_action)
        || CASE WHEN p_effective_to IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('effective_to',to_char(p_effective_to AT TIME ZONE 'UTC',fmt)) END
        || CASE WHEN rt.genesis_route_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('genesis_route_id',rt.genesis_route_id,'route_version',rt.route_version) END;
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,'PublishPolicy',payload,p_valid_until,p_required,rt.policy_version_id,rt.genesis_route_id,rt.route_digest);
END $$;

-- One monetary effect: the exact amount, currency and effect digest the reviewers approve, routed through the policy EFFECTIVE for exactly this action.
CREATE FUNCTION api.request_effect_approval(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text,
    p_valid_until timestamptz, p_required integer) RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE e record;
BEGIN
    IF p_action IS NOT NULL THEN PERFORM api._prove(p_subject,p_tenant,p_scope,p_action); END IF;
    IF p_amount IS NULL OR p_amount COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_action IS NULL OR p_action IN ('RegisterRuleDefinition','PublishPolicy','initial_owned_empire_classification') THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,clock_timestamp());
    IF NOT FOUND THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,p_action,jsonb_build_object('amount',p_amount,'currency',p_currency,'effect_digest',p_effect_digest),
        p_valid_until,p_required,e.policy_version_id,NULL::uuid,pol.ordinary_route_digest());
END $$;

-- One vote on the request's lowest PENDING stage. The reviewer is the verified subject (never an argument), the scope is the request's own, the route digest and
-- payload digest are read from stored rows. Stage quorum and request state are computed here from the stored votes; the 031/036 guards re-check each write.
CREATE FUNCTION api.cast_review(p_subject text, p_tenant uuid, p_request uuid, p_decision text, p_reason text) RETURNS TABLE (decision_id uuid, stage_state text, request_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE r pol.action_request; s pol.approval_stage_assignment; g pol.genesis_route; w record; at timestamptz; did uuid:=gen_random_uuid(); ver integer; digest text; newstage text; newreq text; n integer;
BEGIN
    PERFORM pol.require_read_committed();
    IF p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT','RETURN') OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- an unknown request is indistinguishable from one the caller may not review
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,r.scope_id,'ReviewAction');    -- reviewer authority in the REQUEST's tenant and scope, at the database clock
    SELECT * INTO s FROM pol.approval_stage_assignment a WHERE a.tenant_id=p_tenant AND a.request_id=r.id AND a.state='PENDING' ORDER BY a.stage_order LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'review_stage_unavailable' USING ERRCODE='23514'; END IF;
    IF w.actor_id=r.requested_by THEN RAISE EXCEPTION 'the requester cannot review their own request' USING ERRCODE='23514'; END IF;
    IF s.genesis_route_id IS NOT NULL THEN SELECT * INTO g FROM pol.genesis_route x WHERE x.tenant_id=p_tenant AND x.id=s.genesis_route_id; digest:=g.intent_digest::text;
    ELSE digest:=pol.ordinary_route_digest(); END IF;
    SELECT coalesce(max(d.version),0)+1 INTO ver FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id;
    at:=clock_timestamp();
    INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,stage_assignment_id,
        review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
      VALUES (did,p_tenant,ver,at,at,r.id,w.actor_id,p_decision,p_reason,s.policy_version_id,s.genesis_route_id,s.id,w.authority_decision_id,r.payload_hash,digest,at);
    IF p_decision='REJECT' THEN newstage:='REJECTED';
    ELSIF p_decision='APPROVE' THEN
        SELECT count(DISTINCT d.reviewer_id) INTO n FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE';
        IF n>=s.required_reviewer_count THEN newstage:='APPROVED'; END IF;
    END IF;
    IF newstage IS NOT NULL THEN UPDATE pol.approval_stage_assignment a SET state=newstage WHERE a.tenant_id=p_tenant AND a.id=s.id AND a.state='PENDING'; END IF;
    newreq:='SUBMITTED';
    IF newstage='REJECTED' THEN newreq:='REJECTED';
    ELSIF p_decision='RETURN' THEN newreq:='RETURNED';
    ELSIF pol.request_fully_approved(p_tenant,r.id) THEN newreq:='APPROVED'; END IF;
    IF newreq<>'SUBMITTED' THEN UPDATE pol.action_request x SET state=newreq,version=x.version+1,updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id; END IF;
    RETURN QUERY SELECT did,coalesce(newstage,'PENDING'),newreq;
END $$;

-- Registers the reviewed definition. Only the request's own requester, holding current RegisterRuleDefinition authority, may do it; the hash comes from the
-- approved request (never from the caller) and the 031 guard re-proves approval, independence and quorum.
CREATE FUNCTION api.register_definition(p_subject text, p_tenant uuid, p_scope uuid, p_approval uuid, p_version_key text, p_schema_version text, p_artifact uuid) RETURNS TABLE (definition_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE d pol.review_decision; r pol.action_request; w record; did uuid:=gen_random_uuid();
BEGIN
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,'RegisterRuleDefinition');   -- actor first
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=p_approval;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=d.request_id;
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>p_scope OR d.decision<>'APPROVE' OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (did,p_tenant,'APPROVAL',p_version_key,p_scope,p_schema_version,p_artifact,r.payload->>'definition_hash',p_approval,clock_timestamp(),NULL);
    RETURN QUERY SELECT did;
END $$;

-- Publication: the proof of review, the start AND the expiry are exactly what the reviewers approved (the reviewer observation that expiry was publisher-chosen).
CREATE OR REPLACE FUNCTION api.publish_settings(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid, p_approval uuid, p_rule_definition uuid, p_proof uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_schema_version text) RETURNS TABLE (publication_id uuid, policy_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; sv pol.approval_settings_version; d pol.review_decision; r pol.action_request; pid uuid:=gen_random_uuid(); pub uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp(); def jsonb;
        v_from timestamptz; v_to timestamptz; fmt constant text:='YYYY-MM-DD"T"HH24:MI:SS"Z"';
BEGIN
    PERFORM pol.take_authority_barrier(p_tenant);   -- exclusive FIRST: publication and withdrawal are totally ordered (B2)
    SELECT * INTO w FROM api.authorize(p_subject,p_tenant,p_scope,'approval_settings.publish');
    SELECT * INTO sv FROM pol.approval_settings_version WHERE tenant_id=p_tenant AND id=p_settings_version AND scope_id=p_scope AND action_key=p_action;
    IF NOT FOUND OR sv.state<>'PROPOSED' THEN RAISE EXCEPTION 'settings_version_unknown' USING ERRCODE='23514'; END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.id=p_approval;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=d.request_id;
    IF d.id IS NULL OR r.id IS NULL OR r.action_key<>'PublishPolicy' THEN RAISE EXCEPTION 'settings_approval_unknown' USING ERRCODE='23514'; END IF;
    -- start and expiry must be exactly the reviewed ones; the policy row carries the REVIEWED instants (whole seconds), never publisher-chosen ones
    IF to_char(p_effective_from AT TIME ZONE 'UTC',fmt) IS DISTINCT FROM r.payload->>'effective_from'
       OR to_char(p_effective_to AT TIME ZONE 'UTC',fmt) IS DISTINCT FROM r.payload->>'effective_to' THEN
        RAISE EXCEPTION 'publication start and expiry must be exactly those the reviewers approved' USING ERRCODE='23514'; END IF;
    v_from:=(r.payload->>'effective_from')::timestamptz; v_to:=(r.payload->>'effective_to')::timestamptz;
    def:=jsonb_build_object('family','POLICY','schema_version',p_schema_version,'artifact_hash',sv.artifact_hash,'effective_from',to_char(v_from AT TIME ZONE 'UTC',fmt),
        'parameters',jsonb_build_object('policy_kind','approval_settings:'||p_settings_version,'scope_id',p_scope,'handler_key','approval.route','rule_definition_id',p_rule_definition,'proof_id',p_proof));
    INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,scope_id,policy_kind,definition,effective_from,effective_to,proof_ref,proof_ref_kind,publication_approval_id)
      VALUES (pid,p_tenant,1,at,at,p_scope,'approval_settings:'||p_settings_version,def,v_from,v_to,p_proof,'aud.evidence_receipt',p_approval);
    INSERT INTO pol.settings_publication (id,tenant_id,scope_id,action_key,settings_version_id,policy_version_id,proposal_digest,artifact_hash,actor_id,authority_decision_id,observed_at)
      VALUES (pub,p_tenant,p_scope,p_action,p_settings_version,pid,sv.proposal_digest,sv.artifact_hash,w.actor_id,w.authority_decision_id,w.observed_at);
    RETURN QUERY SELECT pub,pid;
END $$;

-- Database-level binding (every writer, not only api.publish_settings): a settings policy's start AND expiry are exactly the instants its PublishPolicy review approved.
CREATE OR REPLACE FUNCTION pol.require_native_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        def pol.registered_definition%ROWTYPE;
        v_def uuid := (NEW.definition #>> '{parameters,rule_definition_id}')::uuid; v_hash text := NEW.definition->>'artifact_hash';
BEGIN
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.publication_approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=d.stage_assignment_id;
    SELECT * INTO def FROM pol.registered_definition WHERE tenant_id=NEW.tenant_id AND id=v_def;
    IF d.id IS NULL OR r.id IS NULL OR def.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>'PublishPolicy' OR r.scope_id<>NEW.scope_id
       OR def.family_key<>'APPROVAL' OR def.scope_id<>NEW.scope_id OR def.definition_hash<>v_hash
       OR r.payload->>'family_key' IS DISTINCT FROM def.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM v_hash
       OR r.payload->>'rule_definition_id' IS DISTINCT FROM v_def::text
       OR r.payload->>'policy_kind' IS DISTINCT FROM NEW.policy_kind OR r.payload->>'proof_id' IS DISTINCT FROM NEW.proof_ref::text
       OR r.payload->>'effective_from' IS DISTINCT FROM NEW.definition->>'effective_from'
       OR (NEW.policy_kind LIKE 'approval\_settings:%' AND (NEW.effective_from IS DISTINCT FROM (r.payload->>'effective_from')::timestamptz
                                                         OR NEW.effective_to IS DISTINCT FROM (r.payload->>'effective_to')::timestamptz))
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.created_at<d.reviewed_at OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.policy_version o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.publication_approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id)
       OR NOT EXISTS (SELECT 1 FROM aud.evidence_receipt e WHERE e.tenant_id=NEW.tenant_id AND e.id=NEW.proof_ref AND e.scope_id=NEW.scope_id
                      AND e.artifact_hash=def.definition_hash AND e.artifact_ref=def.definition_artifact_id) THEN
        RAISE EXCEPTION 'policy publication requires an approved, independently reviewed PublishPolicy request bound to its definition, kind, start, expiry and proof' USING ERRCODE='23514';
    END IF;
    IF s.genesis_route_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||s.genesis_route_id,0));
        SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=s.genesis_route_id;
        IF g.id IS NULL OR g.scope_id<>NEW.scope_id OR g.family_key<>def.family_key OR g.definition_hash::text<>v_hash
           OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN' THEN
            RAISE EXCEPTION 'genesis publication requires an OPEN route for exactly this scope, family and definition' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('settings_published','_open_request','_open_proposal','request_definition_registration','request_policy_publication','request_effect_approval','cast_review','register_definition') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer',r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer',r.sig); END IF;
        IF r.proname='settings_published' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_reader',r.sig); END IF;
    END LOOP;
END $$;
