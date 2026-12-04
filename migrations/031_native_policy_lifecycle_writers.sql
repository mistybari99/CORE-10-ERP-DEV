-- 031 (LOCAL CANDIDATE; CR-B02-MC-GENESIS-028-01 item 2 "finish native policy writers"; unreviewed, not ratified).
-- Replaces the blanket 022 hold (held_native_writer) on the five pol.* review tables with real per-row guards, and replaces the
-- two structural holds on pol.registered_definition (approval_id IS NULL) and pol.policy_version (CHECK false) with native
-- writers bound to an approved, independently reviewed request. Everything stays fail-closed for any action key, family or
-- rule kind that has no qualified writer here.
--   * Request kinds with a native writer: initial_owned_empire_classification (existing), RegisterRuleDefinition, PublishPolicy.
--   * Reviewer authority is re-proved at review time (current membership + ALLOW grant, no DENY), not only by a stored decision.
--   * A definition or policy can only be written from an APPROVE decision whose request is exactly that action, scope, family,
--     definition hash and (for publication) rule definition, kind and proof, whose stages are all APPROVED, and whose reviewer
--     is neither the requester nor, for genesis, the intent actor. One approved request yields at most one definition/policy.
--   * G2 genesis (028) is amended so ONE route covers BOTH steps of the first creation: RegisterRuleDefinition and the first
--     PublishPolicy. It becomes CONSUMED only when the first valid originating policy exists. Replacement after a partial genesis
--     (definition registered, route revoked/expired before publication) is possible and resumes with the same definition hash.
--   * Single-writer discipline: a transaction advisory lock per genesis route serializes genesis stage/definition/policy writes.
-- The database proves relational facts; signatures and trust anchors are verified by the trusted server dependency (030).

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION pol.authorized_at(p_tenant uuid, p_principal uuid, p_scope uuid, p_action text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
    SELECT EXISTS (SELECT 1 FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
        JOIN iam.authority_grant g ON g.tenant_id=m.tenant_id AND g.membership_id=m.id
        WHERE m.tenant_id=p_tenant AND m.principal_id=p_principal AND m.scope_id=p_scope AND m.state='ACTIVE' AND p.state='ACTIVE'
          AND m.valid_from<=p_at AND (m.valid_to IS NULL OR m.valid_to>p_at)
          AND g.scope_id=p_scope AND g.action_key=p_action AND g.effect='ALLOW' AND g.valid_from<=p_at
          AND (g.valid_to IS NULL OR g.valid_to>p_at) AND (g.revoked_at IS NULL OR g.revoked_at>p_at))
    AND NOT EXISTS (SELECT 1 FROM iam.membership m JOIN iam.authority_grant g ON g.tenant_id=m.tenant_id AND g.membership_id=m.id
        WHERE m.tenant_id=p_tenant AND m.principal_id=p_principal AND m.scope_id=p_scope AND m.state='ACTIVE'
          AND g.scope_id=p_scope AND g.action_key=p_action AND g.effect='DENY' AND g.valid_from<=p_at
          AND (g.valid_to IS NULL OR g.valid_to>p_at) AND (g.revoked_at IS NULL OR g.revoked_at>p_at))
$$;
REVOKE ALL ON FUNCTION pol.authorized_at(uuid,uuid,uuid,text,timestamptz) FROM PUBLIC;

-- True when the request has at least one stage and every stage is APPROVED.
CREATE FUNCTION pol.request_fully_approved(p_tenant uuid, p_request uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
    SELECT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=p_tenant AND s.request_id=p_request)
       AND NOT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=p_tenant AND s.request_id=p_request AND s.state<>'APPROVED')
$$;
REVOKE ALL ON FUNCTION pol.request_fully_approved(uuid,uuid) FROM PUBLIC;

-- ---------------------------------------------------------------- genesis amendments (one route, two steps)
-- CONSUMED means the first originating policy exists for this scope + rule family.
CREATE OR REPLACE FUNCTION pol.genesis_route_state(p_tenant uuid, p_route uuid, p_at timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE g pol.genesis_route%ROWTYPE;
BEGIN
    SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=p_tenant AND id=p_route;
    IF NOT FOUND THEN RETURN 'UNKNOWN'; END IF;
    IF EXISTS (SELECT 1 FROM pol.genesis_route_revocation v WHERE v.tenant_id=p_tenant AND v.route_id=p_route AND v.revoked_at<=p_at) THEN RETURN 'REVOKED'; END IF;
    IF p_at<g.created_at OR p_at>=g.expires_at THEN RETURN 'EXPIRED'; END IF;
    IF EXISTS (SELECT 1 FROM pol.policy_version v JOIN pol.registered_definition d
                 ON (d.tenant_id,d.scope_id,d.id,d.definition_hash)=(v.tenant_id,v.scope_id,v.rule_definition_id,v.definition_hash)
               WHERE v.tenant_id=p_tenant AND v.scope_id=g.scope_id AND d.family_key=g.family_key) THEN RETURN 'CONSUMED'; END IF;
    RETURN 'OPEN';
END $$;

CREATE OR REPLACE FUNCTION pol.require_genesis_route_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM iam.scope_decision a
        WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.authority_decision_id AND a.allowed AND a.principal_id=NEW.intent_actor_id
          AND a.scope_id=NEW.scope_id AND a.action_key='pol.genesis.intent' AND a.membership_id IS NOT NULL AND a.decided_at<=NEW.created_at) THEN
        RAISE EXCEPTION 'genesis route requires a current ALLOW authority decision for its intent actor and exact scope' USING ERRCODE='23514';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('genesis-scope|'||NEW.tenant_id||'|'||NEW.scope_id||'|'||NEW.family_key,0));
    IF EXISTS (SELECT 1 FROM pol.policy_version v JOIN pol.registered_definition d
                 ON (d.tenant_id,d.scope_id,d.id,d.definition_hash)=(v.tenant_id,v.scope_id,v.rule_definition_id,v.definition_hash)
               WHERE v.tenant_id=NEW.tenant_id AND v.scope_id=NEW.scope_id AND d.family_key=NEW.family_key) THEN
        RAISE EXCEPTION 'genesis is unavailable once an originating policy exists for this scope and family' USING ERRCODE='23514';
    END IF;
    -- A definition may already exist from an earlier, now revoked/expired route: the replacement must resume with that exact hash.
    IF EXISTS (SELECT 1 FROM pol.registered_definition d WHERE d.tenant_id=NEW.tenant_id AND d.scope_id=NEW.scope_id AND d.family_key=NEW.family_key
               AND d.definition_hash<>NEW.definition_hash) THEN
        RAISE EXCEPTION 'a replacement genesis route must carry the already registered definition hash' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM pol.genesis_route o WHERE o.tenant_id=NEW.tenant_id AND o.scope_id=NEW.scope_id AND o.family_key=NEW.family_key
        AND pol.genesis_route_state(o.tenant_id,o.id,NEW.created_at) NOT IN ('REVOKED','EXPIRED')) THEN
        RAISE EXCEPTION 'duplicate genesis: a prior route for this scope and family is still live' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- At most one genesis stage per route and request action (one for RegisterRuleDefinition, one for PublishPolicy).
ALTER TABLE pol.approval_stage_assignment DROP CONSTRAINT stage_one_per_genesis_route;

CREATE OR REPLACE FUNCTION pol.require_genesis_stage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE r pol.action_request%ROWTYPE; g pol.genesis_route%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NULL THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||NEW.genesis_route_id,0));
    SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=NEW.genesis_route_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF NOT FOUND OR g.id IS NULL OR r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy') OR r.scope_id<>g.scope_id
       OR r.payload->>'family_key' IS DISTINCT FROM g.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM g.definition_hash::text
       OR r.payload->>'genesis_route_id' IS DISTINCT FROM g.id::text OR r.payload->>'route_version' IS DISTINCT FROM g.route_version
       OR NEW.state<>'PENDING' OR NEW.required_reviewer_count<1
       OR pol.genesis_route_state(g.tenant_id,g.id,r.created_at)<>'OPEN' OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN' THEN
        RAISE EXCEPTION 'genesis stage requires an OPEN route and an exact request binding' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM pol.approval_stage_assignment o JOIN pol.action_request orq ON (orq.tenant_id,orq.id)=(o.tenant_id,o.request_id)
               WHERE o.tenant_id=NEW.tenant_id AND o.genesis_route_id=NEW.genesis_route_id AND orq.action_key=r.action_key) THEN
        RAISE EXCEPTION 'this genesis route already has a stage for this action' USING ERRCODE='23505';
    END IF;
    IF r.action_key='RegisterRuleDefinition' AND EXISTS (SELECT 1 FROM pol.registered_definition d WHERE d.tenant_id=g.tenant_id AND d.scope_id=g.scope_id AND d.family_key=g.family_key) THEN
        RAISE EXCEPTION 'genesis definition registration is unavailable: a definition already exists for this scope and family' USING ERRCODE='23514';
    END IF;
    IF r.action_key='PublishPolicy' AND NOT EXISTS (SELECT 1 FROM pol.registered_definition d WHERE d.tenant_id=g.tenant_id AND d.scope_id=g.scope_id
               AND d.family_key=g.family_key AND d.definition_hash=g.definition_hash AND d.id::text=r.payload->>'rule_definition_id') THEN
        RAISE EXCEPTION 'genesis publication requires the registered definition of this route' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION pol.require_genesis_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE r pol.action_request%ROWTYPE; g pol.genesis_route%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=NEW.genesis_route_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=NEW.stage_assignment_id;
    IF g.id IS NULL OR r.id IS NULL OR s.id IS NULL OR s.genesis_route_id IS DISTINCT FROM g.id OR s.request_id<>r.id OR s.state<>'PENDING'
       OR r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy') OR r.scope_id<>g.scope_id
       OR NEW.reviewer_id=r.requested_by OR NEW.reviewer_id=g.intent_actor_id
       OR NEW.route_policy_digest<>g.intent_digest OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at<g.created_at
       OR NEW.reviewed_at>clock_timestamp()
       OR pol.genesis_route_state(g.tenant_id,g.id,NEW.reviewed_at)<>'OPEN'
       OR NOT pol.authorized_at(NEW.tenant_id,NEW.reviewer_id,r.scope_id,'ReviewAction',NEW.reviewed_at)
       OR NOT EXISTS (SELECT 1 FROM iam.scope_decision a JOIN iam.membership m ON m.tenant_id=a.tenant_id AND m.id=a.membership_id
            WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.review_authority_decision_id AND a.allowed AND a.action_key='ReviewAction'
              AND a.principal_id=NEW.reviewer_id AND a.scope_id=r.scope_id AND a.decided_at<=NEW.reviewed_at
              AND m.principal_id=NEW.reviewer_id AND m.scope_id=r.scope_id AND m.valid_from<=NEW.reviewed_at
              AND (m.valid_to IS NULL OR m.valid_to>NEW.reviewed_at) AND m.state='ACTIVE') THEN
        RAISE EXCEPTION 'genesis review requires an independent, currently authorized same-tenant reviewer and exact route binding' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- (A) replace the blanket hold on the five review tables
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['action_request','approval_stage_assignment','review_intent_binding','review_decision','review_intent_consumption'] LOOP
        EXECUTE format('DROP TRIGGER held_native_writer ON pol.%I',t);
    END LOOP;
END $$;

-- (A1) action_request: only requests that have a native writer; the requester must hold current authority for the action.
CREATE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NEW.action_key NOT IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy') THEN
        RAISE EXCEPTION 'qualified native POL writer unavailable for this action' USING ERRCODE='55000';
    END IF;
    IF NEW.version<>1 OR NEW.state NOT IN ('SUBMITTED','PENDING') OR NEW.updated_at<>NEW.created_at OR NEW.created_at>clock_timestamp() THEN
        RAISE EXCEPTION 'a new request must be version 1, SUBMITTED/PENDING and not future-dated' USING ERRCODE='23514';
    END IF;
    IF NEW.action_key='RegisterRuleDefinition' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL' OR (NEW.payload->>'definition_hash') IS NULL
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='PublishPolicy' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL'
           OR (NEW.payload->>'definition_hash') IS NULL OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'rule_definition_id') IS NULL OR (NEW.payload->>'rule_definition_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'proof_id') IS NULL OR (NEW.payload->>'proof_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'policy_kind') IS NULL OR (NEW.payload->>'policy_kind') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'effective_from') IS NULL
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'PublishPolicy request requires the APPROVAL family, definition, rule definition, proof, kind, start and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_native_request() FROM PUBLIC;
CREATE TRIGGER native_request_writer BEFORE INSERT ON pol.action_request FOR EACH ROW EXECUTE FUNCTION pol.require_native_request();

-- Request state moves forward only; APPROVED needs every stage approved; REJECTED/RETURNED need the matching decision.
CREATE FUNCTION pol.require_request_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF OLD.state IN ('APPROVED','REJECTED','RETURNED') AND NEW.state IS DISTINCT FROM OLD.state THEN
        RAISE EXCEPTION 'a resolved request cannot change state' USING ERRCODE='23514';
    END IF;
    IF NEW.state NOT IN ('SUBMITTED','PENDING','APPROVED','REJECTED','RETURNED')
       OR (NEW.state='APPROVED' AND NOT pol.request_fully_approved(NEW.tenant_id,NEW.id))
       OR (NEW.state='REJECTED' AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.id AND d.decision='REJECT'))
       OR (NEW.state='RETURNED' AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.id AND d.decision='RETURN')) THEN
        RAISE EXCEPTION 'request state transition is not backed by its stages and decisions' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_request_transition() FROM PUBLIC;
CREATE TRIGGER request_transition BEFORE UPDATE ON pol.action_request FOR EACH ROW EXECUTE FUNCTION pol.require_request_transition();

-- (A2) stages: ordinary stages need a currently effective policy version of the SAME scope; genesis stages keep their own guard.
CREATE FUNCTION pol.require_ordinary_stage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE r pol.action_request%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    IF r.id IS NULL OR pv.id IS NULL OR pv.scope_id<>r.scope_id OR NEW.state<>'PENDING' OR NEW.required_reviewer_count<1
       OR r.state NOT IN ('SUBMITTED','PENDING')
       OR NOT (pv.effective_from<=clock_timestamp() AND (pv.effective_to IS NULL OR pv.effective_to>clock_timestamp())) THEN
        RAISE EXCEPTION 'ordinary stage requires a currently effective policy version of the request scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_ordinary_stage() FROM PUBLIC;
CREATE TRIGGER ordinary_stage_basis BEFORE INSERT ON pol.approval_stage_assignment FOR EACH ROW EXECUTE FUNCTION pol.require_ordinary_stage();

-- Stage state is a one-way PENDING -> APPROVED|REJECTED|EXPIRED machine; APPROVED needs an independent quorum (ordinary stages).
CREATE FUNCTION pol.require_stage_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NEW.state IS NOT DISTINCT FROM OLD.state THEN RETURN NEW; END IF;
    IF OLD.state<>'PENDING' THEN RAISE EXCEPTION 'a resolved stage cannot change state' USING ERRCODE='23514'; END IF;
    IF NEW.genesis_route_id IS NULL AND NEW.state='APPROVED' AND (
        (SELECT count(DISTINCT d.reviewer_id) FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.stage_assignment_id=NEW.id AND d.decision='APPROVE')<NEW.required_reviewer_count
        OR EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.stage_assignment_id=NEW.id AND d.decision IN ('REJECT','RETURN'))
        OR EXISTS (SELECT 1 FROM pol.approval_stage_assignment p WHERE p.tenant_id=NEW.tenant_id AND p.request_id=NEW.request_id AND p.stage_order<NEW.stage_order AND p.state<>'APPROVED')) THEN
        RAISE EXCEPTION 'stage approval requires an APPROVE quorum, no rejection and every earlier stage approved' USING ERRCODE='23514';
    END IF;
    IF NEW.state='REJECTED' AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.stage_assignment_id=NEW.id AND d.decision='REJECT') THEN
        RAISE EXCEPTION 'stage rejection requires a REJECT decision' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_stage_transition() FROM PUBLIC;
CREATE TRIGGER stage_transition BEFORE UPDATE OF state ON pol.approval_stage_assignment FOR EACH ROW EXECUTE FUNCTION pol.require_stage_transition();

-- (A3) intent binding: its creation receipt must be the requester's own RECORDED/COMMITTED RequestAction for the same scope.
CREATE FUNCTION pol.require_binding_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pol.action_request r JOIN ops.command_receipt c ON (c.tenant_id,c.scope_id)=(r.tenant_id,r.scope_id)
        WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.request_id) AND c.id=NEW.creation_receipt_id AND c.action_key='RequestAction'
          AND c.state IN ('RECORDED','COMMITTED') AND c.actor_id=r.requested_by AND NEW.valid_until>r.created_at AND r.state IN ('SUBMITTED','PENDING')) THEN
        RAISE EXCEPTION 'review intent binding requires the requester''s RequestAction receipt in the same scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_binding_basis() FROM PUBLIC;
CREATE TRIGGER binding_basis BEFORE INSERT ON pol.review_intent_binding FOR EACH ROW EXECUTE FUNCTION pol.require_binding_basis();

-- (A4) ordinary review of the rule lifecycle requests (genesis and classification reviews have their own guards).
CREATE FUNCTION pol.require_ordinary_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; b pol.review_intent_binding%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy') THEN RETURN NEW; END IF;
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
REVOKE ALL ON FUNCTION pol.require_ordinary_review() FROM PUBLIC;
CREATE TRIGGER ordinary_review_basis BEFORE INSERT ON pol.review_decision FOR EACH ROW EXECUTE FUNCTION pol.require_ordinary_review();

-- (A5) consumption: the apply-after-review ledger needs a fully approved request (existing 022 basis check stays).
CREATE FUNCTION pol.require_consumption_stages() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pol.review_intent_binding b WHERE (b.tenant_id,b.id)=(NEW.tenant_id,NEW.binding_id) AND pol.request_fully_approved(b.tenant_id,b.request_id)) THEN
        RAISE EXCEPTION 'review consumption requires every stage approved' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_consumption_stages() FROM PUBLIC;
CREATE TRIGGER consumption_stages BEFORE INSERT ON pol.review_intent_consumption FOR EACH ROW EXECUTE FUNCTION pol.require_consumption_stages();

-- ---------------------------------------------------------------- (B) native registered_definition writer
ALTER TABLE pol.registered_definition DROP CONSTRAINT definition_review_dependency;
CREATE UNIQUE INDEX registered_definition_single_approval ON pol.registered_definition(tenant_id,approval_id);

CREATE FUNCTION pol.require_native_definition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
BEGIN
    IF NEW.family_key<>'APPROVAL' THEN
        RAISE EXCEPTION 'qualified native definition writer unavailable for this family' USING ERRCODE='55000';
    END IF;
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=d.stage_assignment_id;
    IF d.id IS NULL OR r.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>NEW.scope_id
       OR r.payload->>'family_key' IS DISTINCT FROM NEW.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM NEW.definition_hash
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.registered_definition o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id) THEN
        RAISE EXCEPTION 'definition registration requires an approved, independently reviewed RegisterRuleDefinition request for exactly this definition' USING ERRCODE='23514';
    END IF;
    IF s.genesis_route_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||s.genesis_route_id,0));
        SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=s.genesis_route_id;
        IF g.id IS NULL OR g.scope_id<>NEW.scope_id OR g.family_key<>NEW.family_key OR g.definition_hash::text<>NEW.definition_hash
           OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN'
           OR EXISTS (SELECT 1 FROM pol.registered_definition o WHERE o.tenant_id=NEW.tenant_id AND o.scope_id=NEW.scope_id AND o.family_key=NEW.family_key) THEN
            RAISE EXCEPTION 'genesis definition requires an OPEN route for exactly this scope, family and hash and no prior definition' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_native_definition() FROM PUBLIC;
CREATE TRIGGER native_definition_writer BEFORE INSERT ON pol.registered_definition FOR EACH ROW EXECUTE FUNCTION pol.require_native_definition();

-- ---------------------------------------------------------------- (C) native policy_version publication writer
ALTER TABLE pol.policy_version DROP CONSTRAINT policy_version_publication_proof_dependency;
ALTER TABLE pol.policy_version ADD COLUMN publication_approval_id uuid NOT NULL;
ALTER TABLE pol.policy_version
    ADD CONSTRAINT policy_publication_review_fk FOREIGN KEY (tenant_id,publication_approval_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT policy_publication_single UNIQUE (tenant_id,publication_approval_id);

CREATE FUNCTION pol.require_native_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        def pol.registered_definition%ROWTYPE;
        v_def uuid := (NEW.definition #>> '{parameters,rule_definition_id}')::uuid; v_hash text := NEW.definition->>'artifact_hash';
BEGIN
    -- Generated columns are not computed yet in a BEFORE trigger: read the definition document directly.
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
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.created_at<d.reviewed_at OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.policy_version o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.publication_approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id)
       -- scoped proof: an evidence receipt of this scope that records exactly the definition artifact
       OR NOT EXISTS (SELECT 1 FROM aud.evidence_receipt e WHERE e.tenant_id=NEW.tenant_id AND e.id=NEW.proof_ref AND e.scope_id=NEW.scope_id
                      AND e.artifact_hash=def.definition_hash AND e.artifact_ref=def.definition_artifact_id) THEN
        RAISE EXCEPTION 'policy publication requires an approved, independently reviewed PublishPolicy request bound to its definition, kind, start and proof' USING ERRCODE='23514';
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
REVOKE ALL ON FUNCTION pol.require_native_publication() FROM PUBLIC;
CREATE TRIGGER native_publication_writer BEFORE INSERT ON pol.policy_version FOR EACH ROW EXECUTE FUNCTION pol.require_native_publication();
