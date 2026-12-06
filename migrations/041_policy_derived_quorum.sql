-- M041 policy-derived quorum (CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01 section C, Owner-approved A1-A3 2026-12-06;
-- Owner Option 1 for M041 2026-12-06: quorum is an Owner-configurable decision, end to end; CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01).
-- Source: CP0025 master/current/02_COMMAND_DESIGN_CANDIDATE.json, RequestAction (E5: the review threshold is derived by the server
-- from the effective policy, not supplied by the requester) and ReviewAction (a stage completes at its required count of DISTINCT
-- approving reviewers); 01_TABLE_DESIGN_CANDIDATE.json pol.approval_stage(.required_reviewer_count).
--
-- Configurable decision approval.required_reviewer_count (per tenant, scope and action; versioned with the approval settings):
--   * Permitted alternatives: any whole number 1..20 of distinct approving reviewers. No default: the Owner enters it with the other
--     settings and it takes effect only through the existing propose -> independent review -> register -> publish -> adopt chain.
--   * Mandatory floors (not switches): at least 1; reviewers are distinct principals other than the requester (031/036 guards,
--     unchanged); a change of the rules is approved by at least the quorum currently in force (see below).
--   * Effect: every new request opened through the api.* writers derives its stage quorum here, in the database, from stored facts. A caller can no longer choose it;
--     a caller that still states one must state exactly the derived value (checked, never trusted), else 23514 review_quorum_mismatch.
--       - Effect approval (RequestAction on a MONETARY action): the quorum of the settings EFFECTIVE for exactly that action.
--       - Rule lifecycle (RegisterRuleDefinition / PublishPolicy of a proposal for one action): the GREATEST of the proposal's own
--         quorum, the quorum in force FOR THAT SAME ACTION (its newest published and newest adopted versions, so a suspended or revoked
--         version still binds its replacement and a pending raise cannot be overtaken by a lower proposal) and the quorum of the policy
--         governing the review route. Lowering needs the current quorum, raising needs the new one; another action's settings can never
--         lower it. With no settings for the action yet (genesis), the proposal's own quorum (raised by the route policy's, if any).
--   * No effect: open requests keep the quorum stored on their stage when they were opened (an open obligation is never re-counted);
--     votes, independence, review windows and the 031/036 stage guards are unchanged; ending, suspending or resuming settings are
--     unchanged.
--   * Existing data: settings versions proposed before this migration carry no quorum. They stay readable and effective as before,
--     but a NEW effect approval under them is refused (23514 review_quorum_not_configured) until a version with a quorum is published:
--     the requester-chosen count is never used again. Proposing that version is possible: legacy versions carry no count and add
--     nothing, so its registration and publication need the greatest count otherwise in force, at least its own (disclosed transition
--     rule). A proposal WITHOUT a count opens no request (23514 review_quorum_not_configured).
--   * Switching: a newly published and adopted version applies to requests opened after its adoption; the previous one keeps
--     governing the requests opened under it.
-- Artifact binding: a registration request is refused (23514 review_artifact_mismatch) unless this tenant holds the evidence artifact of the
-- settings hash and its parameters equal the stored ones; a publication request re-checks the same against the REGISTERED artifact. A writer
-- therefore cannot store a lower count beside a reviewed higher one, nor obtain a registration review under that lower count.
-- Enforcement point: all of the above is enforced on the api.* path (the only path the restricted runtime has; it holds no INSERT on the
-- stage, request, definition or publication tables). The fixture-only privileged writer (src/policy-lifecycle-postgres.ts, used by test
-- fixtures, never by src/runtime.ts) can still write stages directly; a table-level rule for every writer is tracked as D-M041-03.
-- Disclosed limit: the database derives the count; WHO may review (reviewer_role_keys) is enforced by the existing ReviewAction grants,
-- not by matching role keys here (unchanged by this migration).

CREATE FUNCTION pol.quorum_of(p_parameters jsonb) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
BEGIN ATOMIC
    SELECT CASE WHEN jsonb_typeof(p_parameters->'required_reviewer_count') = 'number'
                 AND (p_parameters->>'required_reviewer_count') ~ '^[1-9][0-9]?$'
                 AND (p_parameters->>'required_reviewer_count')::integer BETWEEN 1 AND 20
            THEN (p_parameters->>'required_reviewer_count')::integer END;
END;
REVOKE ALL ON FUNCTION pol.quorum_of(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.quorum_of(jsonb) TO c10_definer;

-- The settings published under a policy version (the governing settings of an ordinary route).
CREATE FUNCTION pol.policy_quorum(p_tenant uuid, p_policy uuid) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog
BEGIN ATOMIC
    SELECT pol.quorum_of(sv.parameters) FROM pol.settings_publication sp
      JOIN pol.approval_settings_version sv ON sv.tenant_id = sp.tenant_id AND sv.id = sp.settings_version_id
     WHERE sp.tenant_id = p_tenant AND sp.policy_version_id = p_policy
     ORDER BY sv.version_no DESC LIMIT 1;
END;
REVOKE ALL ON FUNCTION pol.policy_quorum(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.policy_quorum(uuid,uuid) TO c10_definer;

-- The quorum IN FORCE for one action's rules: the greater count of its newest published and its newest adopted settings version
-- (adopted = was in force; a suspended or revoked version still binds its replacement). NULL when the action has none with a count.
CREATE FUNCTION pol.action_quorum_in_force(p_tenant uuid, p_scope uuid, p_action text) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog
BEGIN ATOMIC
    SELECT max(pol.quorum_of(sv.parameters)) FROM pol.approval_settings_version sv
     WHERE sv.tenant_id = p_tenant
       AND sv.id IN ((SELECT sp.settings_version_id FROM pol.settings_publication sp
                        JOIN pol.approval_settings_version s ON s.tenant_id = sp.tenant_id AND s.id = sp.settings_version_id
                       WHERE sp.tenant_id = p_tenant AND sp.scope_id = p_scope AND sp.action_key = p_action
                       ORDER BY s.version_no DESC LIMIT 1),
                     (SELECT sp.settings_version_id FROM pol.settings_publication sp
                        JOIN pol.settings_adoption ad ON ad.tenant_id = sp.tenant_id AND ad.publication_id = sp.id
                        JOIN pol.approval_settings_version s ON s.tenant_id = sp.tenant_id AND s.id = sp.settings_version_id
                       WHERE sp.tenant_id = p_tenant AND sp.scope_id = p_scope AND sp.action_key = p_action
                       ORDER BY s.version_no DESC LIMIT 1));
END;
REVOKE ALL ON FUNCTION pol.action_quorum_in_force(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.action_quorum_in_force(uuid,uuid,text) TO c10_definer;

-- Rule lifecycle (RegisterRuleDefinition / PublishPolicy of a proposal for one action): the GREATEST of the proposal's own count, the count in
-- force for that same action, and the count of the policy governing the review route. NULL (refused) when the proposal carries no count.
CREATE FUNCTION pol.rule_change_quorum(p_tenant uuid, p_scope uuid, p_action text, p_proposal jsonb, p_route_policy uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog
BEGIN ATOMIC
    SELECT CASE WHEN pol.quorum_of(p_proposal) IS NOT NULL THEN
        GREATEST(pol.quorum_of(p_proposal),
                 coalesce(pol.action_quorum_in_force(p_tenant, p_scope, p_action), 0),
                 coalesce(CASE WHEN p_route_policy IS NOT NULL THEN pol.policy_quorum(p_tenant, p_route_policy) END, 0)) END;
END;
REVOKE ALL ON FUNCTION pol.rule_change_quorum(uuid,uuid,text,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.rule_change_quorum(uuid,uuid,text,jsonb,uuid) TO c10_definer;

-- The parameters inside the REVIEWED settings artifact (canonical JSON {"kind":"approval-settings-artifact.v1","parameters":{...}} whose
-- sha256 is the registered definition hash, 011 CHECK + 013 FK). NULL for anything else (fail closed).
CREATE FUNCTION pol.settings_artifact_parameters(p_tenant uuid, p_artifact uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE d jsonb;
BEGIN
    SELECT convert_from(a.object_bytes, 'UTF8')::jsonb INTO d FROM ops.evidence_artifact a WHERE a.tenant_id = p_tenant AND a.id = p_artifact;
    IF d IS NULL OR jsonb_typeof(d) <> 'object' OR d->>'kind' IS DISTINCT FROM 'approval-settings-artifact.v1'
       OR jsonb_typeof(d->'parameters') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(d)) <> 2 THEN RETURN NULL; END IF;
    RETURN d->'parameters';
EXCEPTION WHEN data_exception THEN RETURN NULL;   -- not UTF-8 or not JSON: no reviewed parameters
END $$;
REVOKE ALL ON FUNCTION pol.settings_artifact_parameters(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.settings_artifact_parameters(uuid,uuid) TO c10_definer;

-- A stated quorum is an assertion to check, never an input.
CREATE FUNCTION pol.require_quorum(p_derived integer, p_stated integer) RETURNS integer LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN
    IF p_derived IS NULL THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE = '23514'; END IF;
    IF p_stated IS NOT NULL AND p_stated IS DISTINCT FROM p_derived THEN RAISE EXCEPTION 'review_quorum_mismatch' USING ERRCODE = '23514'; END IF;
    RETURN p_derived;
END $$;
REVOKE ALL ON FUNCTION pol.require_quorum(integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.require_quorum(integer,integer) TO c10_definer;

-- Bodies are the 036 definitions except for the derived quorum (p_required is now an optional assertion).
CREATE OR REPLACE FUNCTION api.request_definition_registration(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid, p_valid_until timestamptz, p_required integer)
RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE sv pol.approval_settings_version; rt record; payload jsonb; q integer;
BEGIN
    PERFORM api._prove(p_subject,p_tenant,p_scope,'RegisterRuleDefinition');   -- actor first: nothing about stored state is disclosed to a caller without authority
    sv:=api._open_proposal(p_tenant,p_scope,p_action,p_settings_version);
    SELECT * INTO rt FROM pol.review_route(p_tenant,p_scope,sv.artifact_hash::text,clock_timestamp());
    IF NOT FOUND THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    -- M041: the stage quorum of the registration review is derived only from parameters that ARE the reviewed artifact: this tenant must
    -- already hold the evidence artifact of exactly this hash, and its parameters must equal the stored ones (count and every other field).
    IF NOT EXISTS (SELECT 1 FROM ops.evidence_artifact a WHERE a.tenant_id=p_tenant AND a.content_hash=sv.artifact_hash::text
                    AND pol.settings_artifact_parameters(p_tenant,a.id)=sv.parameters) THEN
        RAISE EXCEPTION 'review_artifact_mismatch' USING ERRCODE='23514'; END IF;
    q:=pol.rule_change_quorum(p_tenant,p_scope,sv.action_key,sv.parameters,rt.policy_version_id);
    q:=pol.require_quorum(q,p_required);
    payload:=jsonb_build_object('family_key','APPROVAL','definition_hash',sv.artifact_hash)
        || CASE WHEN rt.genesis_route_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('genesis_route_id',rt.genesis_route_id,'route_version',rt.route_version) END;
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,'RegisterRuleDefinition',payload,p_valid_until,q,rt.policy_version_id,rt.genesis_route_id,rt.route_digest);
END $$;

CREATE OR REPLACE FUNCTION api.request_policy_publication(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_settings_version uuid, p_proof uuid,
    p_effective_from timestamptz, p_effective_to timestamptz, p_valid_until timestamptz, p_required integer) RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE sv pol.approval_settings_version; rt record; def pol.registered_definition; payload jsonb; q integer; fmt constant text:='YYYY-MM-DD"T"HH24:MI:SS"Z"';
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
    -- M041: what takes effect (and the quorum derived from it) must be exactly what the reviewers registered: the stored settings
    -- parameters equal the parameters inside the reviewed artifact, for the count and for every other field.
    IF pol.settings_artifact_parameters(p_tenant,def.definition_artifact_id) IS DISTINCT FROM sv.parameters THEN
        RAISE EXCEPTION 'review_artifact_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant,p_scope,sv.artifact_hash::text,clock_timestamp());
    IF NOT FOUND THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    q:=pol.rule_change_quorum(p_tenant,p_scope,sv.action_key,sv.parameters,rt.policy_version_id);
    q:=pol.require_quorum(q,p_required);
    -- The reviewed payload carries the ENTIRE publication: definition, rule definition, policy kind, proof, start AND the expiry (null = no expiry).
    payload:=jsonb_build_object('family_key','APPROVAL','definition_hash',sv.artifact_hash,'rule_definition_id',def.id,'policy_kind','approval_settings:'||sv.id,'proof_id',p_proof,
        'effective_from',to_char(p_effective_from AT TIME ZONE 'UTC',fmt),'settings_version_id',sv.id,'proposal_digest',sv.proposal_digest,'action_key',p_action)
        || CASE WHEN p_effective_to IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('effective_to',to_char(p_effective_to AT TIME ZONE 'UTC',fmt)) END
        || CASE WHEN rt.genesis_route_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('genesis_route_id',rt.genesis_route_id,'route_version',rt.route_version) END;
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,'PublishPolicy',payload,p_valid_until,q,rt.policy_version_id,rt.genesis_route_id,rt.route_digest);
END $$;

CREATE OR REPLACE FUNCTION api.request_effect_approval(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text,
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
        p_valid_until,pol.require_quorum(pol.quorum_of(e.parameters),p_required),e.policy_version_id,NULL::uuid,pol.ordinary_route_digest());
END $$;
