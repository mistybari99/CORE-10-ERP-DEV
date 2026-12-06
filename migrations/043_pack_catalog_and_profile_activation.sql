-- 043 Pack catalog, profile activation and capability-assignment transitions (B02 M043; CHILD-M043-044-IMPL, 2026-12-06).
-- Sources: 02_COMMAND_DESIGN_CANDIDATE.json /commands/104 ComposeProfile, /105 PreviewActivation, /106 ActivateProfile, /107 RetirePack,
-- /293 TransitionCapabilityAssignment (C-293, B-5); 01_TABLE_DESIGN_CANDIDATE.json tables[318..322], [469], [470].
-- Owner decisions recorded 2026-12-06: B-5 (C-293 writer here), B-16 (eligibility read here), D-06 (per-business reactivation setting, no
-- default), D-09 (conditional methods held). 043 depends on nothing 042 or 044 adds.
--
-- KEPT HOLDS (mandatory floors, never switches):
--   B-2  pol.capability CHECK(false) (013): no method member, hence no assignment, can exist in a faithful database.
--   B-15 aud.evidence_receipt result IN (OPEN, NOT_RUN): no PASS proof exists, so ActivateProfile cannot complete in a faithful database.
--   B-3  no writer for pro.pack_version / pro.compatibility_rule (catalog stays deployment-owned).
--   D-09 a CONDITIONAL method member is HELD at activation (55000); no default predicate is implemented.
-- House style: every api.* function is SECURITY DEFINER, owned by c10_definer, pinned search_path; the verified subject is checked first;
-- READ COMMITTED; database clock; idempotency is same-actor only (23505 on reuse); forced RLS; append-only history.

-- ---------------------------------------------------------------- 0. B-16 entitlement eligibility read (consumed by ActivateProfile)
-- I-1: entitlement.capability_key is compared with the action key of the method. Held capabilities are never eligible. A PLAN entitlement
-- counts only while its term row is ACTIVE and covers the instant (a suspension cut-over or cancellation removes eligibility).
CREATE FUNCTION sas.entitlement_eligible(p_tenant uuid, p_scope uuid, p_capability text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT FROM sas.entitlement e JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(e.tenant_id,e.scope_id) AND r.scope_kind='TENANT'
      WHERE e.tenant_id=p_tenant AND e.capability_key=p_capability AND e.state='ACTIVE'
        AND e.valid_from<=p_at AND (e.valid_to IS NULL OR p_at<e.valid_to)
        AND e.capability_key NOT IN ('A-01.01','E-10.02','G-02.05','I-06.07')
        AND EXISTS (SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(p_tenant,p_scope)
                    AND s.valid_from<=p_at AND (s.valid_to IS NULL OR p_at<s.valid_to))
        AND (e.entitlement_source<>'PLAN' OR EXISTS (SELECT FROM sas.subscription_term_history h
              WHERE (h.tenant_id,h.id)=(e.tenant_id,e.subscription_term_history_id) AND h.state='ACTIVE' AND h.term_start<=p_at AND p_at<h.term_end)));
END;
REVOKE ALL ON FUNCTION sas.entitlement_eligible(uuid,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.entitlement_eligible(uuid,uuid,text,timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 1. catalog (deployment-owned until a publication writer is selected: B-3)
CREATE FUNCTION pro.valid_pack_definition(p_pack_key text, d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_typeof(d)='object' AND d ?& ARRAY['family','schema_version','artifact_hash','effective_from','parameters']
       AND d->>'family'='PACK' AND (d->>'artifact_hash') COLLATE "C" ~ '^[0-9a-f]{64}$'
       AND jsonb_typeof(d->'parameters')='object'
       AND (d->'parameters') ?& ARRAY['pack_key','action_keys','required_pack_ids','exclusive_pack_ids','proof_id']
       AND d->'parameters'->>'pack_key'=p_pack_key
       AND jsonb_typeof(d->'parameters'->'action_keys')='array' AND jsonb_typeof(d->'parameters'->'required_pack_ids')='array'
       AND jsonb_typeof(d->'parameters'->'exclusive_pack_ids')='array'
$$;
REVOKE ALL ON FUNCTION pro.valid_pack_definition(text,jsonb) FROM PUBLIC;

CREATE TABLE pro.pack_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    pack_key text NOT NULL CHECK (pack_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    revision bigint NOT NULL CHECK (revision>=0),
    definition jsonb NOT NULL CHECK (pro.valid_pack_definition(pack_key,definition) IS TRUE),
    proof_ref uuid NOT NULL,
    state text NOT NULL CHECK (state IN ('PUBLISHED','RETIRED')),
    proof_ref_kind text NOT NULL CHECK (proof_ref_kind='aud.evidence_receipt'),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,pack_key,revision),
    FOREIGN KEY (tenant_id,proof_ref) REFERENCES aud.evidence_receipt(tenant_id,id) ON DELETE RESTRICT
);
CREATE TABLE pro.compatibility_rule (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    profile_version_id uuid NOT NULL REFERENCES pro.profile_version(id) ON DELETE RESTRICT,
    pack_version_id uuid NOT NULL,
    rule_kind text NOT NULL CHECK (rule_kind IN ('COMPATIBLE')),
    definition jsonb NOT NULL CHECK (jsonb_typeof(definition)='object' AND definition ?& ARRAY['family','schema_version','artifact_hash','effective_from','parameters']),
    state text NOT NULL CHECK (state IN ('ACTIVE','RETIRED')),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,profile_version_id,pack_version_id,rule_kind),
    FOREIGN KEY (tenant_id,pack_version_id) REFERENCES pro.pack_version(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX compatibility_rule_pack ON pro.compatibility_rule(tenant_id,pack_version_id);
CREATE INDEX compatibility_rule_profile ON pro.compatibility_rule(profile_version_id);
CREATE TRIGGER pack_version_immutable BEFORE UPDATE ON pro.pack_version FOR EACH ROW
  WHEN ((OLD.id,OLD.tenant_id,OLD.pack_key,OLD.revision,OLD.definition,OLD.proof_ref) IS DISTINCT FROM (NEW.id,NEW.tenant_id,NEW.pack_key,NEW.revision,NEW.definition,NEW.proof_ref))
  EXECUTE FUNCTION iam.reject_subject_reassignment();
CREATE TRIGGER compatibility_rule_immutable BEFORE UPDATE ON pro.compatibility_rule FOR EACH ROW
  WHEN ((OLD.id,OLD.tenant_id,OLD.profile_version_id,OLD.pack_version_id,OLD.rule_kind,OLD.definition) IS DISTINCT FROM (NEW.id,NEW.tenant_id,NEW.profile_version_id,NEW.pack_version_id,NEW.rule_kind,NEW.definition))
  EXECUTE FUNCTION iam.reject_subject_reassignment();

-- ---------------------------------------------------------------- 2. activation plan, members, assignments
CREATE TABLE pro.activation_plan (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    business_id uuid NOT NULL,
    profile_version_id uuid NOT NULL REFERENCES pro.profile_version(id) ON DELETE RESTRICT,
    preview_hash char(64) CHECK (preview_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    method_version_ref uuid,                         -- source column kept; per-method refs live on the method members (B-4)
    effective_from timestamptz CHECK (isfinite(effective_from)),
    state text NOT NULL CHECK (state IN ('COMPATIBLE','REJECTED','PREVIEWED','ACTIVE','RETIRED')),
    scope_id uuid NOT NULL,
    request_pack_ids uuid[] NOT NULL,
    request_method_ids uuid[] NOT NULL,
    manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
    manifest_hash char(64) NOT NULL CHECK (manifest_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    composed_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    compose_decision_id uuid NOT NULL,
    activated_by uuid REFERENCES iam.principal(id) ON DELETE RESTRICT,
    activation_decision_id uuid,
    proof_ids uuid[],
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,idempotency_key),
    CHECK ((state IN ('PREVIEWED','ACTIVE','RETIRED'))=(preview_hash IS NOT NULL)),
    CHECK ((state IN ('ACTIVE','RETIRED'))=(effective_from IS NOT NULL AND activated_by IS NOT NULL AND activation_decision_id IS NOT NULL)),
    FOREIGN KEY (tenant_id,business_id) REFERENCES org.business(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,method_version_ref) REFERENCES pol.registered_definition(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,compose_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,activation_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX activation_plan_business ON pro.activation_plan(tenant_id,business_id);
CREATE INDEX activation_plan_profile ON pro.activation_plan(profile_version_id);
CREATE UNIQUE INDEX one_active_plan_per_business ON pro.activation_plan(tenant_id,business_id) WHERE state='ACTIVE';
CREATE TABLE pro.activation_pack_member (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    activation_plan_id uuid NOT NULL,
    pack_version_id uuid NOT NULL,
    compatibility_rule_id uuid NOT NULL,
    pack_definition_digest char(64) NOT NULL CHECK (pack_definition_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    dependency_manifest_digest char(64) NOT NULL CHECK (dependency_manifest_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    decision text NOT NULL CHECK (decision IN ('INCLUDED','HELD','EXCLUDED')),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,activation_plan_id,pack_version_id),
    FOREIGN KEY (tenant_id,activation_plan_id) REFERENCES pro.activation_plan(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,pack_version_id) REFERENCES pro.pack_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,compatibility_rule_id) REFERENCES pro.compatibility_rule(tenant_id,id) ON DELETE RESTRICT
);
CREATE TABLE pro.activation_method_member (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    activation_plan_id uuid NOT NULL,
    capability_id uuid NOT NULL REFERENCES pol.capability(id) ON DELETE RESTRICT,
    pack_member_id uuid,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    method_contract_version text NOT NULL CHECK (method_contract_version COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    method_wire_digest char(64) NOT NULL CHECK (method_wire_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    method_class text NOT NULL CHECK (method_class IN ('REQUIRED','CONDITIONAL','PACK','PROTECTED')),
    predicate_digest char(64) NOT NULL CHECK (predicate_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    decision text NOT NULL CHECK (decision IN ('ELIGIBLE','HELD','NOT_APPLICABLE')),
    method_version_ref uuid NOT NULL,                -- B-4: the exact registered method version of this member
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,activation_plan_id,action_key),
    FOREIGN KEY (tenant_id,activation_plan_id) REFERENCES pro.activation_plan(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,pack_member_id) REFERENCES pro.activation_pack_member(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,method_version_ref) REFERENCES pol.registered_definition(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX activation_method_member_capability ON pro.activation_method_member(capability_id);
CREATE TABLE pro.capability_assignment (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=1),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    business_id uuid NOT NULL,
    capability_id uuid NOT NULL REFERENCES pol.capability(id) ON DELETE RESTRICT,
    method_version_ref uuid NOT NULL,
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    valid_to timestamptz CHECK (isfinite(valid_to) AND valid_to>valid_from),
    activation_method_member_id uuid,
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,business_id,capability_id,valid_from),
    FOREIGN KEY (tenant_id,business_id) REFERENCES org.business(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,method_version_ref) REFERENCES pol.registered_definition(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,activation_method_member_id) REFERENCES pro.activation_method_member(tenant_id,id) ON DELETE RESTRICT,
    -- "No overlap unless explicit compatible pack rule": no rule of that kind is selected, so no overlap at all.
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&, iam.tenant_identity_range(business_id,business_id,'[]') WITH &&,
        iam.tenant_identity_range(capability_id,capability_id,'[]') WITH &&, tstzrange(valid_from,valid_to,'[)') WITH &&)
);
CREATE INDEX capability_assignment_capability ON pro.capability_assignment(capability_id);
CREATE INDEX capability_assignment_member ON pro.capability_assignment(tenant_id,activation_method_member_id);

-- C-293 TransitionCapabilityAssignment (B-5): one reviewed, single-use transition batch per approval (the enforcement row of the consumed
-- approval is unique per tenant, scope, action and effect digest), one append-only event per affected assignment. RetirePack (/107) records
-- its closures in the same structures: a RETIRE_PACK batch (actor, authority decision, disposition plan, effective and recorded time) with one
-- WITHDRAW event per closed assignment. /107 carries no review, so a RETIRE_PACK batch (and only it) has no review, policy or enforcement.
CREATE TABLE pro.capability_transition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    transition text NOT NULL CHECK (transition IN ('PAUSE','RESUME','WITHDRAW','SUPERSEDE','RETIRE_PACK')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    review_id uuid,
    policy_version_id uuid,
    disposition_plan_id uuid NOT NULL,
    enforcement_id uuid REFERENCES pol.effect_enforcement(id) ON DELETE RESTRICT,
    occurrence_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,idempotency_key), UNIQUE (enforcement_id),
    CONSTRAINT capability_transition_review_shape CHECK (CASE WHEN transition='RETIRE_PACK' THEN num_nulls(review_id,policy_version_id,enforcement_id)=3
                                                              ELSE num_nonnulls(review_id,policy_version_id,enforcement_id)=3 END),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,disposition_plan_id) REFERENCES ops.evidence_artifact(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX capability_transition_review ON pro.capability_transition(tenant_id,review_id);
CREATE INDEX capability_transition_policy ON pro.capability_transition(tenant_id,policy_version_id);
CREATE INDEX capability_transition_disposition ON pro.capability_transition(tenant_id,disposition_plan_id);
CREATE INDEX capability_transition_occurrence ON pro.capability_transition(tenant_id,occurrence_id);
CREATE INDEX capability_transition_decision ON pro.capability_transition(tenant_id,authority_decision_id);
CREATE TABLE pro.capability_assignment_event (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    assignment_id uuid NOT NULL,
    seq bigint NOT NULL CHECK (seq>=1),
    event_kind text NOT NULL CHECK (event_kind IN ('ACTIVATE','PAUSE','RESUME','WITHDRAW')),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    review_id uuid CHECK ((review_id IS NULL) = (policy_version_id IS NULL)),   -- NULL only in a RETIRE_PACK batch (checked on insert)
    policy_version_id uuid,
    disposition_plan_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    transition_id uuid NOT NULL,
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,assignment_id,seq), UNIQUE (tenant_id,assignment_id,occurrence_id),
    FOREIGN KEY (tenant_id,assignment_id) REFERENCES pro.capability_assignment(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,disposition_plan_id) REFERENCES ops.evidence_artifact(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,transition_id) REFERENCES pro.capability_transition(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX capability_assignment_event_transition ON pro.capability_assignment_event(tenant_id,transition_id);
CREATE INDEX capability_assignment_event_review ON pro.capability_assignment_event(tenant_id,review_id);
CREATE INDEX capability_assignment_event_policy ON pro.capability_assignment_event(tenant_id,policy_version_id);
CREATE INDEX capability_assignment_event_disposition ON pro.capability_assignment_event(tenant_id,disposition_plan_id);
CREATE INDEX capability_assignment_event_occurrence ON pro.capability_assignment_event(tenant_id,occurrence_id);

-- D-06 per-business reactivation setting: REFUSE or SUPERSEDE, chosen by an authorized subject, append-only, NO default.
CREATE TABLE pro.business_reactivation_setting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    business_id uuid NOT NULL,
    seq bigint NOT NULL CHECK (seq>=1),
    mode text NOT NULL CHECK (mode IN ('REFUSE','SUPERSEDE')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,business_id,seq), UNIQUE (tenant_id,idempotency_key),
    FOREIGN KEY (tenant_id,business_id) REFERENCES org.business(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX business_reactivation_decision ON pro.business_reactivation_setting(tenant_id,authority_decision_id);

-- Plan: compare-and-swap state progression only; manifest and provenance immutable.
CREATE FUNCTION pro.require_plan_progression() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.version<>OLD.version+1
       OR (to_jsonb(NEW)-ARRAY['version','updated_at','state','preview_hash','effective_from','activated_by','activation_decision_id','proof_ids'])
          IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['version','updated_at','state','preview_hash','effective_from','activated_by','activation_decision_id','proof_ids'])
       OR NOT ((OLD.state,NEW.state) IN (('COMPATIBLE','PREVIEWED'),('PREVIEWED','PREVIEWED'),('PREVIEWED','ACTIVE'),('ACTIVE','RETIRED')))
       OR (OLD.state IN ('ACTIVE','RETIRED') AND (NEW.preview_hash,NEW.effective_from,NEW.activated_by,NEW.activation_decision_id,NEW.proof_ids)
           IS DISTINCT FROM (OLD.preview_hash,OLD.effective_from,OLD.activated_by,OLD.activation_decision_id,OLD.proof_ids)) THEN
        RAISE EXCEPTION 'activation plan changes only by its state progression' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pro.require_plan_progression() FROM PUBLIC;
CREATE TRIGGER plan_progression BEFORE UPDATE ON pro.activation_plan FOR EACH ROW EXECUTE FUNCTION pro.require_plan_progression();
CREATE FUNCTION pro.require_assignment_closure() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF OLD.valid_to IS NOT NULL OR NEW.valid_to IS NULL OR NEW.version<>OLD.version+1
       OR (to_jsonb(NEW)-'valid_to'-'version'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'valid_to'-'version'-'updated_at') THEN
        RAISE EXCEPTION 'capability assignment history is immutable except closing an open assignment' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pro.require_assignment_closure() FROM PUBLIC;
CREATE TRIGGER assignment_closure_only BEFORE UPDATE ON pro.capability_assignment FOR EACH ROW EXECUTE FUNCTION pro.require_assignment_closure();

-- Assignment state is derived, never stored: closed => WITHDRAWN, else the last event (none or RESUME => ACTIVE, PAUSE => PAUSED).
CREATE FUNCTION pro.assignment_state(p_tenant uuid, p_assignment uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT CASE WHEN a.valid_to IS NOT NULL THEN 'WITHDRAWN'
        ELSE coalesce((SELECT CASE e.event_kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'WITHDRAW' THEN 'WITHDRAWN' ELSE 'ACTIVE' END
             FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.assignment_id)=(a.tenant_id,a.id) ORDER BY e.seq DESC LIMIT 1),'ACTIVE') END
      FROM pro.capability_assignment a WHERE (a.tenant_id,a.id)=(p_tenant,p_assignment);
END;
REVOKE ALL ON FUNCTION pro.assignment_state(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pro.assignment_state(uuid,uuid) TO c10_definer;
-- Events: contiguous per assignment, legal from the derived state only; ACTIVATE is the assignment row itself (ActivateProfile), never an event.
CREATE FUNCTION pro.require_assignment_event_order() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE st text; n bigint;
BEGIN
    SELECT count(*) INTO n FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.assignment_id)=(NEW.tenant_id,NEW.assignment_id);
    st := pro.assignment_state(NEW.tenant_id, NEW.assignment_id);
    IF NEW.seq<>n+1 THEN RAISE EXCEPTION 'capability assignment events are contiguous' USING ERRCODE='23514'; END IF;
    IF (NEW.review_id IS NULL) IS DISTINCT FROM EXISTS (SELECT FROM pro.capability_transition t WHERE (t.tenant_id,t.id)=(NEW.tenant_id,NEW.transition_id) AND t.transition='RETIRE_PACK')
       OR NOT EXISTS (SELECT FROM pro.capability_transition t WHERE (t.tenant_id,t.id)=(NEW.tenant_id,NEW.transition_id)
                      AND t.review_id IS NOT DISTINCT FROM NEW.review_id AND t.policy_version_id IS NOT DISTINCT FROM NEW.policy_version_id) THEN
        RAISE EXCEPTION 'capability assignment event must carry its batch review (none only for RETIRE_PACK)' USING ERRCODE='23514'; END IF;
    IF NOT ((st='ACTIVE' AND NEW.event_kind IN ('PAUSE','WITHDRAW')) OR (st='PAUSED' AND NEW.event_kind IN ('RESUME','WITHDRAW'))) THEN
        RAISE EXCEPTION 'capability assignment event % not allowed from %', NEW.event_kind, coalesce(st,'NONE') USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pro.require_assignment_event_order() FROM PUBLIC;
CREATE TRIGGER assignment_event_order BEFORE INSERT ON pro.capability_assignment_event FOR EACH ROW EXECUTE FUNCTION pro.require_assignment_event_order();
CREATE FUNCTION pro.require_setting_sequence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.seq<>coalesce((SELECT max(s.seq) FROM pro.business_reactivation_setting s WHERE (s.tenant_id,s.business_id)=(NEW.tenant_id,NEW.business_id)),0)+1 THEN
        RAISE EXCEPTION 'reactivation settings are contiguous' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pro.require_setting_sequence() FROM PUBLIC;
CREATE TRIGGER reactivation_setting_sequence BEFORE INSERT ON pro.business_reactivation_setting FOR EACH ROW EXECUTE FUNCTION pro.require_setting_sequence();

CREATE FUNCTION pro.business_reactivation_mode(p_tenant uuid, p_business uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT s.mode FROM pro.business_reactivation_setting s WHERE (s.tenant_id,s.business_id)=(p_tenant,p_business) ORDER BY s.seq DESC LIMIT 1;
END;
REVOKE ALL ON FUNCTION pro.business_reactivation_mode(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pro.business_reactivation_mode(uuid,uuid) TO c10_definer;

-- Approval digests (the effect_digest an approval request must carry). The effective instant is NOT part of the digest: the executing
-- call proves it live against the database clock; the digest binds the subject, the transition and the disposition plan.
CREATE FUNCTION pro.capability_transition_digest(p_tenant uuid, p_assignment uuid, p_transition text, p_expected_version bigint, p_disposition uuid) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','TransitionCapabilityAssignment','tenant_id',p_tenant,'assignment_id',p_assignment,
        'transition',p_transition,'expected_version',p_expected_version,'disposition_plan_id',p_disposition))
$$;
CREATE FUNCTION pro.supersede_digest(p_tenant uuid, p_old_plan uuid, p_new_plan uuid, p_disposition uuid) RETURNS char(64)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','TransitionCapabilityAssignment','transition','SUPERSEDE','tenant_id',p_tenant,
        'old_plan_id',p_old_plan,'new_plan_id',p_new_plan,'disposition_plan_id',p_disposition,
        'assignment_ids',coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM pro.capability_assignment a
            JOIN pro.activation_method_member m ON (m.tenant_id,m.id)=(a.tenant_id,a.activation_method_member_id)
           WHERE a.tenant_id=p_tenant AND m.activation_plan_id=p_old_plan AND a.valid_to IS NULL),'[]'::jsonb)))
$$;
REVOKE ALL ON FUNCTION pro.capability_transition_digest(uuid,uuid,text,bigint,uuid), pro.supersede_digest(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pro.capability_transition_digest(uuid,uuid,text,bigint,uuid), pro.supersede_digest(uuid,uuid,uuid,uuid) TO c10_definer;

-- ---------------------------------------------------------------- 3. the manifest compiler (pure read; used by compose, preview, activate)
-- I-2 (B-4): a method version for action key K is a registered definition of family 'method_version_ref' in the tenant, effective at the
-- instant, whose version_key starts with exactly 'K/' (a literal prefix comparison: '_' and '%' in K are characters, not patterns).
-- One per action; two versions for one action reject the plan.
CREATE FUNCTION pro.compile_manifest(p_tenant uuid, p_business uuid, p_profile uuid, p_packs uuid[], p_methods uuid[], p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE pv pro.profile_version; reasons text[]:='{}'; packs jsonb:='[]'; methods jsonb:='[]'; pk pro.pack_version; cr pro.compatibility_rule;
        actions jsonb:='{}'; k text; cls text; cap uuid; mv uuid; n int; used uuid[]:='{}'; pid uuid; excl text[];
BEGIN
    SELECT * INTO pv FROM pro.profile_version x WHERE x.id=p_profile;
    IF NOT FOUND OR pv.state NOT IN ('READY','PUBLISHED') THEN reasons:=reasons||'profile_not_published'::text; END IF;
    IF NOT EXISTS (SELECT FROM org.business b WHERE (b.tenant_id,b.id)=(p_tenant,p_business) AND b.state='ACTIVE' AND b.profile_version_id=p_profile) THEN
        reasons:=reasons||'business_not_active_with_this_profile'::text; END IF;
    excl := coalesce((SELECT array_agg(x) FROM jsonb_array_elements_text(pv.definition->'parameters'->'excluded_methods') x),'{}');
    FOR k IN SELECT x FROM jsonb_array_elements_text(pv.definition->'parameters'->'required_methods') x LOOP
        IF NOT k = ANY(excl) THEN actions:=actions||jsonb_build_object(k,jsonb_build_object('class','REQUIRED','pack',NULL)); END IF; END LOOP;
    FOR k IN SELECT x FROM jsonb_array_elements_text(pv.definition->'parameters'->'conditional_methods') x LOOP
        IF NOT k = ANY(excl) AND NOT actions ? k THEN actions:=actions||jsonb_build_object(k,jsonb_build_object('class','CONDITIONAL','pack',NULL)); END IF; END LOOP;
    FOREACH pid IN ARRAY coalesce(p_packs,'{}') LOOP
        SELECT * INTO pk FROM pro.pack_version x WHERE (x.tenant_id,x.id)=(p_tenant,pid);
        IF NOT FOUND OR pk.state<>'PUBLISHED' THEN reasons:=reasons||('pack_not_published:'||pid); CONTINUE; END IF;
        IF NOT EXISTS (SELECT FROM aud.evidence_receipt e WHERE (e.tenant_id,e.id)=(p_tenant,pk.proof_ref) AND e.result='PASS') THEN
            reasons:=reasons||('pack_proof_not_pass:'||pk.pack_key); END IF;
        SELECT * INTO cr FROM pro.compatibility_rule x WHERE (x.tenant_id,x.profile_version_id,x.pack_version_id,x.rule_kind)=(p_tenant,p_profile,pid,'COMPATIBLE') AND x.state='ACTIVE';
        IF NOT FOUND THEN reasons:=reasons||('pack_incompatible:'||pk.pack_key); END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements_text(pk.definition->'parameters'->'required_pack_ids') r WHERE NOT (r::uuid = ANY(p_packs))) THEN
            reasons:=reasons||('pack_dependency_missing:'||pk.pack_key); END IF;
        IF EXISTS (SELECT FROM jsonb_array_elements_text(pk.definition->'parameters'->'exclusive_pack_ids') r WHERE r::uuid = ANY(p_packs)) THEN
            reasons:=reasons||('pack_exclusive_conflict:'||pk.pack_key); END IF;
        packs := packs || jsonb_build_array(jsonb_build_object('pack_version_id',pid,'compatibility_rule_id',cr.id,
            'pack_definition_digest',encode(sha256(convert_to(pk.definition::text,'UTF8')),'hex'),
            'dependency_manifest_digest',encode(sha256(convert_to(coalesce((SELECT jsonb_agg(r ORDER BY r) FROM jsonb_array_elements_text(pk.definition->'parameters'->'required_pack_ids') r),'[]')::text,'UTF8')),'hex')));
        FOR k IN SELECT x FROM jsonb_array_elements_text(pk.definition->'parameters'->'action_keys') x LOOP
            IF NOT k = ANY(excl) AND NOT actions ? k THEN actions:=actions||jsonb_build_object(k,jsonb_build_object('class','PACK','pack',pid)); END IF; END LOOP;
    END LOOP;
    FOR k IN SELECT x FROM jsonb_object_keys(actions) x ORDER BY 1 LOOP
        cls := actions->k->>'class';
        SELECT c.id INTO cap FROM pol.capability c WHERE c.action_key=k AND c.state='ACTIVE' ORDER BY c.schema_version DESC LIMIT 1;
        SELECT count(*), min(d.id::text)::uuid INTO n, mv FROM pol.registered_definition d
         WHERE d.tenant_id=p_tenant AND d.id = ANY(coalesce(p_methods,'{}')) AND d.family_key='method_version_ref'
           AND left(d.version_key, char_length(k)+1) COLLATE "C" = (k||'/') COLLATE "C" AND d.effective_from<=p_at AND (d.effective_to IS NULL OR p_at<d.effective_to);
        IF cls='CONDITIONAL' AND n=0 THEN CONTINUE; END IF;   -- a conditional method with no selected version is not a member
        IF cap IS NULL THEN reasons:=reasons||('capability_not_registered:'||k); END IF;
        IF n=0 THEN reasons:=reasons||('method_version_unresolved:'||k); END IF;
        IF n>1 THEN reasons:=reasons||('method_version_conflict:'||k); END IF;
        IF mv IS NOT NULL THEN used:=used||mv; END IF;
        methods := methods || jsonb_build_array(jsonb_build_object('action_key',k,'method_class',cls,'capability_id',cap,'method_version_ref',mv,
            'pack_version_id',actions->k->'pack','decision',CASE WHEN cls='CONDITIONAL' THEN 'HELD' ELSE 'ELIGIBLE' END));
    END LOOP;
    IF EXISTS (SELECT FROM unnest(coalesce(p_methods,'{}')) m WHERE NOT m = ANY(used)) THEN reasons:=reasons||'method_version_not_applicable'::text; END IF;
    RETURN jsonb_build_object('result',CASE WHEN cardinality(reasons)=0 THEN 'COMPATIBLE' ELSE 'REJECTED' END,
        'reasons',to_jsonb(reasons),'profile_version_id',p_profile,'profile_digest',encode(sha256(convert_to(pv.definition::text,'UTF8')),'hex'),
        'packs',packs,'methods',methods);
END $$;
REVOKE ALL ON FUNCTION pro.compile_manifest(uuid,uuid,uuid,uuid[],uuid[],timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pro.compile_manifest(uuid,uuid,uuid,uuid[],uuid[],timestamptz) TO c10_definer;

-- Preview basis: manifest + eligibility of every ELIGIBLE member + open obligations of the business + the D-06 reactivation situation
-- (current setting and the plan that is ACTIVE now). A change of any of them between preview and activation makes the preview stale.
CREATE FUNCTION pro.preview_basis(p_tenant uuid, p_business uuid, p_scope uuid, p_manifest jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('manifest_hash',encode(sha256(convert_to(p_manifest::text,'UTF8')),'hex'),'scope_id',p_scope,
      'eligibility',coalesce((SELECT jsonb_agg(jsonb_build_object('action_key',m->>'action_key',
            'eligible',sas.entitlement_eligible(p_tenant,p_scope,m->>'action_key',p_at)) ORDER BY m->>'action_key')
          FROM jsonb_array_elements(p_manifest->'methods') m WHERE m->>'decision'='ELIGIBLE'),'[]'),
      'open_obligations',coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM pro.capability_assignment a
          WHERE (a.tenant_id,a.business_id)=(p_tenant,p_business) AND a.valid_to IS NULL),'[]'),
      'reactivation',jsonb_build_object('mode',pro.business_reactivation_mode(p_tenant,p_business),
          'active_plan_id',(SELECT x.id FROM pro.activation_plan x WHERE (x.tenant_id,x.business_id)=(p_tenant,p_business) AND x.state='ACTIVE')))
$$;
REVOKE ALL ON FUNCTION pro.preview_basis(uuid,uuid,uuid,jsonb,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pro.preview_basis(uuid,uuid,uuid,jsonb,timestamptz) TO c10_definer;

CREATE FUNCTION api._business_scope(p_tenant uuid, p_business uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT r.id FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='BUSINESS' AND r.business_id=p_business
       AND org.current_business_scope(p_tenant,r.entity_id,p_business)=r.id
$$;

-- Consumes ONE independent, fully approved, unexpired approval of the exact effect digest through the house enforcement path
-- (api.enforce_effect, mandatory review: requester and every approver differ from the executing actor). 035 keeps the enforcement row unique
-- per (tenant, scope, action, effect digest), so a digest is enforced at most once: a second use of the approval, or of ANY other approval of
-- the same digest, raises 23505 (digests bind the expected version, so a legitimate repeat has a new digest). The named review must be an
-- APPROVE vote of that request under the stated policy version.
CREATE FUNCTION api._consume_effect_approval(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_review uuid, p_policy uuid, p_digest text)
RETURNS TABLE (enforcement_id uuid, request_id uuid, policy_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE d pol.review_decision; r pol.action_request; e record;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_review);
    IF FOUND THEN SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(d.tenant_id,d.request_id); END IF;
    IF d.id IS NULL OR r.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>p_action OR r.scope_id<>p_scope
       OR r.payload->>'effect_digest' IS DISTINCT FROM p_digest THEN
        RAISE EXCEPTION 'review_not_an_approval_of_this_effect' USING ERRCODE='42501'; END IF;
    IF d.policy_version_id IS DISTINCT FROM p_policy THEN RAISE EXCEPTION 'review_policy_version_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api.enforce_effect(p_subject,p_tenant,p_scope,p_action,r.payload->>'amount',r.payload->>'currency',true,p_digest,r.id);
    IF e.policy_version_id IS DISTINCT FROM p_policy THEN RAISE EXCEPTION 'review_policy_version_mismatch' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT e.enforcement_id, r.id, e.policy_version_id;
END $$;

-- ---------------------------------------------------------------- 4. ComposeProfile (/104) and PreviewActivation (/105)
CREATE FUNCTION api.compose_profile(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_profile_version_id uuid,
    p_pack_version_ids uuid[], p_method_version_ids uuid[], p_idempotency_key text)
RETURNS TABLE (activation_plan_id uuid, result text, reasons jsonb, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior pro.activation_plan; at timestamptz:=clock_timestamp(); m jsonb; bs uuid; pid uuid:=gen_random_uuid(); x jsonb; pm uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_business IS NULL OR p_profile_version_id IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR cardinality(coalesce(p_pack_version_ids,'{}'))>1000 OR cardinality(coalesce(p_method_version_ids,'{}'))>1000 THEN
        RAISE EXCEPTION 'compose_request_invalid' USING ERRCODE='23514'; END IF;
    IF (SELECT count(*) FROM unnest(p_pack_version_ids) x)<>(SELECT count(DISTINCT x) FROM unnest(p_pack_version_ids) x) THEN
        RAISE EXCEPTION 'compose_duplicate_pack_version' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ComposeProfile','business_id',p_business,'profile_version_id',p_profile_version_id,
            'pack_version_ids',(SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_pack_version_ids) x),
            'method_version_ids',(SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM unnest(p_method_version_ids) x)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ComposeProfile');
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.activation_plan:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pro.activation_plan x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.composed_by<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, prior.manifest->>'result', prior.manifest->'reasons', true; RETURN;
    END IF;
    IF NOT EXISTS (SELECT FROM pro.profile_version v WHERE v.id=p_profile_version_id) OR NOT EXISTS (SELECT FROM org.business b WHERE (b.tenant_id,b.id)=(p_tenant,p_business)) THEN
        RAISE EXCEPTION 'compose_subject_not_found' USING ERRCODE='23503'; END IF;
    bs := api._business_scope(p_tenant, p_business);
    IF bs IS NULL THEN RAISE EXCEPTION 'business_scope_not_current' USING ERRCODE='23503'; END IF;
    m := pro.compile_manifest(p_tenant, p_business, p_profile_version_id, coalesce(p_pack_version_ids,'{}'), coalesce(p_method_version_ids,'{}'), at);
    -- The plan carries the tenant ROOT scope the authority was proven in (the scope eligibility is read at); bs only proves the business is current.
    INSERT INTO pro.activation_plan (id,tenant_id,version,created_at,updated_at,business_id,profile_version_id,preview_hash,method_version_ref,effective_from,state,
        scope_id,request_pack_ids,request_method_ids,manifest,manifest_hash,composed_by,compose_decision_id,activated_by,activation_decision_id,proof_ids,idempotency_key,payload_hash)
      VALUES (pid,p_tenant,1,at,at,p_business,p_profile_version_id,NULL,NULL,NULL,m->>'result',
        p_scope,coalesce(p_pack_version_ids,'{}'),coalesce(p_method_version_ids,'{}'),m,api._payload_hash(m),w.actor_id,w.authority_decision_id,NULL,NULL,NULL,p_idempotency_key,h);
    IF m->>'result'='COMPATIBLE' THEN
        FOR x IN SELECT * FROM jsonb_array_elements(m->'packs') LOOP
            INSERT INTO pro.activation_pack_member VALUES (gen_random_uuid(),p_tenant,pid,(x->>'pack_version_id')::uuid,(x->>'compatibility_rule_id')::uuid,
                x->>'pack_definition_digest',x->>'dependency_manifest_digest','INCLUDED');
        END LOOP;
        FOR x IN SELECT * FROM jsonb_array_elements(m->'methods') LOOP
            pm := NULL;
            SELECT pmx.id INTO pm FROM pro.activation_pack_member pmx WHERE (pmx.tenant_id,pmx.activation_plan_id,pmx.pack_version_id)=(p_tenant,pid,(x->>'pack_version_id')::uuid);
            INSERT INTO pro.activation_method_member VALUES (gen_random_uuid(),p_tenant,pid,(x->>'capability_id')::uuid,pm,x->>'action_key',
                (SELECT c.schema_version FROM pol.capability c WHERE c.id=(x->>'capability_id')::uuid),
                api._payload_hash(x),x->>'method_class',api._payload_hash(jsonb_build_object('predicate',NULL)),x->>'decision',(x->>'method_version_ref')::uuid);
        END LOOP;
    END IF;
    RETURN QUERY SELECT pid, m->>'result', m->'reasons', false;
END $$;

CREATE FUNCTION api.preview_activation(p_subject text, p_tenant uuid, p_scope uuid, p_activation_plan_id uuid)
RETURNS TABLE (activation_plan_id uuid, preview_hash text, eligibility jsonb, open_obligations jsonb, reactivation jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; p pro.activation_plan; at timestamptz:=clock_timestamp(); m jsonb; b jsonb; ph text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'PreviewActivation');
    SELECT * INTO p FROM pro.activation_plan x WHERE (x.tenant_id,x.id)=(p_tenant,p_activation_plan_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'activation_plan_not_found' USING ERRCODE='23503'; END IF;
    IF p.state NOT IN ('COMPATIBLE','PREVIEWED') THEN RAISE EXCEPTION 'activation_plan_not_previewable' USING ERRCODE='23514'; END IF;
    m := pro.compile_manifest(p_tenant, p.business_id, p.profile_version_id, p.request_pack_ids, p.request_method_ids, at);
    IF api._payload_hash(m)<>p.manifest_hash THEN RAISE EXCEPTION 'catalog_changed_since_compose' USING ERRCODE='40001'; END IF;
    b := pro.preview_basis(p_tenant, p.business_id, p.scope_id, m, at);
    ph := api._payload_hash(b);
    UPDATE pro.activation_plan x SET version=x.version+1, updated_at=at, state='PREVIEWED', preview_hash=ph WHERE (x.tenant_id,x.id)=(p_tenant,p.id);
    RETURN QUERY SELECT p.id, ph, b->'eligibility', b->'open_obligations', b->'reactivation';
END $$;

-- ---------------------------------------------------------------- 5. ActivateProfile (/106) with the D-06 and D-09 decisions
-- D-06 (Owner, per business, NO default): with a plan ACTIVE for the business, the stored setting decides. None stored => refused
-- (business_reactivation_not_configured). REFUSE => refused (business_has_an_active_plan). SUPERSEDE => in the same transaction the old
-- plan's open assignments are WITHDRAWN by one reviewed TransitionCapabilityAssignment batch (single-use approval of the supersede digest,
-- policy version and disposition plan required) and the old plan becomes RETIRED; history stays.
CREATE FUNCTION api.activate_profile(p_subject text, p_tenant uuid, p_scope uuid, p_activation_plan_id uuid, p_preview_hash text,
    p_proof_ids uuid[], p_effective_from timestamptz, p_supersede_review_id uuid, p_supersede_policy_version_id uuid, p_disposition_plan_id uuid)
RETURNS TABLE (activation_plan_id uuid, state text, assignment_ids uuid[], superseded_plan_id uuid, withdrawn_assignment_ids uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; p pro.activation_plan; old pro.activation_plan; at timestamptz; m jsonb; b jsonb; mm pro.activation_method_member; ids uuid[]:='{}'; wd uuid[]:='{}';
        aid uuid; bad text; mode text; c record; occ uuid; tid uuid; dg char(64); a record; lk uuid[]; xid uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_activation_plan_id IS NULL OR p_preview_hash IS NULL OR p_preview_hash COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_effective_from IS NULL
       OR p_proof_ids IS NULL OR cardinality(p_proof_ids)<1 OR cardinality(p_proof_ids)>100 THEN
        RAISE EXCEPTION 'activation_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ActivateProfile');
    SELECT * INTO p FROM pro.activation_plan x WHERE (x.tenant_id,x.id)=(p_tenant,p_activation_plan_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'activation_plan_not_found' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.business_activation:'||p_tenant::text||':'||p.business_id::text, 0));
    IF p.state IN ('ACTIVE','RETIRED') AND p.preview_hash=p_preview_hash AND p.activated_by=w.actor_id AND p.effective_from=p_effective_from AND p.proof_ids=p_proof_ids THEN
        SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO ids FROM pro.capability_assignment x
          JOIN pro.activation_method_member y ON (y.tenant_id,y.id)=(x.tenant_id,x.activation_method_member_id) WHERE y.activation_plan_id=p.id;
        RETURN QUERY SELECT p.id, p.state, ids, NULL::uuid, '{}'::uuid[], true; RETURN;
    END IF;
    IF p.state<>'PREVIEWED' THEN RAISE EXCEPTION 'activation_requires_PREVIEWED_plan' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_from, at);
    -- exact preview: the catalog, eligibility, open obligations and the reactivation situation must still produce the stored and presented hash
    m := pro.compile_manifest(p_tenant, p.business_id, p.profile_version_id, p.request_pack_ids, p.request_method_ids, at);
    IF api._payload_hash(m)<>p.manifest_hash THEN RAISE EXCEPTION 'preview_stale: catalog changed' USING ERRCODE='40001'; END IF;
    b := pro.preview_basis(p_tenant, p.business_id, p.scope_id, m, at);
    IF p_preview_hash<>p.preview_hash THEN RAISE EXCEPTION 'preview_mismatch' USING ERRCODE='40001'; END IF;
    IF api._payload_hash(b)<>p.preview_hash THEN RAISE EXCEPTION 'preview_stale: eligibility, obligations or reactivation setting changed' USING ERRCODE='40001'; END IF;
    -- D-09 (held): a conditional method has no selected predicate evaluator; it is never activated by default.
    IF EXISTS (SELECT FROM pro.activation_method_member x WHERE (x.tenant_id,x.activation_plan_id)=(p_tenant,p.id) AND x.decision='HELD') THEN
        RAISE EXCEPTION 'HELD: conditional method activation is held (D-09)' USING ERRCODE='55000'; END IF;
    -- test evidence: every proof is a same-tenant PASS receipt. None can exist in a faithful database (B-15).
    SELECT string_agg(x::text,',' ORDER BY x) INTO bad FROM unnest(p_proof_ids) x
     WHERE NOT EXISTS (SELECT FROM aud.evidence_receipt e WHERE (e.tenant_id,e.id)=(p_tenant,x) AND e.result='PASS');
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'HELD: activation proof is not a PASS evidence receipt' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    SELECT string_agg(e->>'action_key',',' ORDER BY e->>'action_key') INTO bad FROM jsonb_array_elements(b->'eligibility') e WHERE NOT (e->>'eligible')::boolean;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'HELD: entitlement not eligible for %', bad USING ERRCODE='55000'; END IF;
    -- D-06
    SELECT * INTO old FROM pro.activation_plan x WHERE (x.tenant_id,x.business_id)=(p_tenant,p.business_id) AND x.state='ACTIVE' FOR UPDATE;
    IF FOUND THEN
        mode := pro.business_reactivation_mode(p_tenant, p.business_id);
        IF mode IS NULL THEN RAISE EXCEPTION 'business_reactivation_not_configured' USING ERRCODE='23514'; END IF;
        IF mode='REFUSE' THEN RAISE EXCEPTION 'business_has_an_active_plan' USING ERRCODE='23514'; END IF;
        IF p_supersede_review_id IS NULL OR p_supersede_policy_version_id IS NULL OR p_disposition_plan_id IS NULL THEN
            RAISE EXCEPTION 'supersede_requires_review_policy_and_disposition' USING ERRCODE='23514'; END IF;
        PERFORM api._tenant_artifact(p_tenant, p_disposition_plan_id);
        -- Lock every assignment the batch closes (the per-assignment lock C-293 and RetirePack take), in id order, then re-read under the locks.
        SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO lk FROM pro.capability_assignment x
          JOIN pro.activation_method_member y ON (y.tenant_id,y.id)=(x.tenant_id,x.activation_method_member_id)
         WHERE x.tenant_id=p_tenant AND y.activation_plan_id=old.id AND x.valid_to IS NULL;
        FOREACH xid IN ARRAY lk LOOP
            PERFORM pg_advisory_xact_lock(hashtextextended('pro.capability_assignment:'||p_tenant::text||':'||xid::text, 0)); END LOOP;
        dg := pro.supersede_digest(p_tenant, old.id, p.id, p_disposition_plan_id);
        SELECT * INTO c FROM api._consume_effect_approval(p_subject, p_tenant, p_scope, 'TransitionCapabilityAssignment', p_supersede_review_id, p_supersede_policy_version_id, dg);
        occ := gen_random_uuid(); tid := gen_random_uuid();
        INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
          VALUES (occ,p_tenant,1,at,at,'pro.capability_transition',tid::text,dg,w.actor_id,at,at,'RECORDED');
        INSERT INTO pro.capability_transition VALUES (tid,p_tenant,p_scope,'SUPERSEDE',w.actor_id,w.authority_decision_id,p_supersede_review_id,p_supersede_policy_version_id,
            p_disposition_plan_id,c.enforcement_id,occ,'activate:'||p.id::text,dg,p_effective_from,at);
        FOR a IN SELECT x.id FROM pro.capability_assignment x JOIN pro.activation_method_member y ON (y.tenant_id,y.id)=(x.tenant_id,x.activation_method_member_id)
                 WHERE x.tenant_id=p_tenant AND y.activation_plan_id=old.id AND x.id=ANY(lk) AND x.valid_to IS NULL ORDER BY x.id LOOP
            INSERT INTO pro.capability_assignment_event VALUES (gen_random_uuid(),p_tenant,a.id,
                (SELECT count(*)+1 FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.assignment_id)=(p_tenant,a.id)),
                'WITHDRAW',p_effective_from,p_supersede_review_id,p_supersede_policy_version_id,p_disposition_plan_id,occ,tid);
            UPDATE pro.capability_assignment x SET valid_to=p_effective_from, version=x.version+1, updated_at=at WHERE (x.tenant_id,x.id)=(p_tenant,a.id);
            wd := wd||a.id;
        END LOOP;
        UPDATE pro.activation_plan x SET version=x.version+1, updated_at=at, state='RETIRED' WHERE (x.tenant_id,x.id)=(p_tenant,old.id);
    END IF;
    FOR mm IN SELECT * FROM pro.activation_method_member x WHERE (x.tenant_id,x.activation_plan_id)=(p_tenant,p.id) AND x.decision='ELIGIBLE' ORDER BY x.action_key LOOP
        aid := gen_random_uuid();
        INSERT INTO pro.capability_assignment VALUES (aid,p_tenant,1,at,at,p.business_id,mm.capability_id,mm.method_version_ref,p_effective_from,NULL,mm.id);
        ids := ids||aid;
    END LOOP;
    UPDATE pro.activation_plan x SET version=x.version+1, updated_at=at, state='ACTIVE', effective_from=p_effective_from, activated_by=w.actor_id,
           activation_decision_id=w.authority_decision_id, proof_ids=p_proof_ids WHERE (x.tenant_id,x.id)=(p_tenant,p.id);
    RETURN QUERY SELECT p.id, 'ACTIVE'::text, ids, old.id, wd, false;
END $$;

-- ---------------------------------------------------------------- 6. RetirePack (/107)
CREATE FUNCTION api.retire_pack(p_subject text, p_tenant uuid, p_scope uuid, p_assignment_id uuid, p_effective_from timestamptz, p_disposition_plan_id uuid)
RETURNS TABLE (closed_assignment_ids uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; a pro.capability_assignment; mm pro.activation_method_member; at timestamptz; ids uuid[]:='{}'; lk uuid[]; xid uuid; h char(64); k text;
        prior pro.capability_transition; occ uuid:=gen_random_uuid(); tid uuid:=gen_random_uuid(); n bigint;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_assignment_id IS NULL OR p_effective_from IS NULL OR p_disposition_plan_id IS NULL THEN RAISE EXCEPTION 'retire_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RetirePack');
    SELECT * INTO a FROM pro.capability_assignment x WHERE (x.tenant_id,x.id)=(p_tenant,p_assignment_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'assignment_not_found' USING ERRCODE='23503'; END IF;
    SELECT * INTO mm FROM pro.activation_method_member x WHERE (x.tenant_id,x.id)=(p_tenant,a.activation_method_member_id);
    IF mm.pack_member_id IS NULL THEN RAISE EXCEPTION 'assignment_is_not_from_a_pack' USING ERRCODE='23514'; END IF;
    -- Serialized by the per-assignment advisory lock of EVERY assignment the retirement may close (the target and every assignment of the same
    -- pack member), taken in id order, then everything is re-read under the locks. Not FOR UPDATE: the definer's UPDATE policy admits only OPEN
    -- rows, so a row lock would hide a closed assignment and turn a replay or an illegal-state request into 'not found'.
    SELECT array_agg(y ORDER BY y) INTO lk FROM (SELECT p_assignment_id AS y UNION SELECT x.id FROM pro.capability_assignment x
        JOIN pro.activation_method_member z ON (z.tenant_id,z.id)=(x.tenant_id,x.activation_method_member_id) WHERE x.tenant_id=p_tenant AND z.pack_member_id=mm.pack_member_id) q;
    FOREACH xid IN ARRAY lk LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended('pro.capability_assignment:'||p_tenant::text||':'||xid::text, 0)); END LOOP;
    SELECT * INTO a FROM pro.capability_assignment x WHERE (x.tenant_id,x.id)=(p_tenant,p_assignment_id);
    PERFORM api._tenant_artifact(p_tenant, p_disposition_plan_id);
    k := 'retire_pack:'||mm.pack_member_id::text;
    h := api._payload_hash(jsonb_build_object('action','RetirePack','pack_member_id',mm.pack_member_id,'effective_from',api._instant(p_effective_from),
                                              'disposition_plan_id',p_disposition_plan_id));
    at := clock_timestamp();
    IF a.valid_to IS NOT NULL THEN
        -- replay: the same actor, the same pack member, instant and disposition plan as the recorded RETIRE_PACK batch
        SELECT * INTO prior FROM pro.capability_transition x WHERE x.tenant_id=p_tenant AND x.idempotency_key=k;
        IF FOUND AND prior.payload_hash=h AND prior.actor_id=w.actor_id THEN
            RETURN QUERY SELECT (SELECT array_agg(e.assignment_id ORDER BY e.assignment_id) FROM pro.capability_assignment_event e
                                  WHERE (e.tenant_id,e.transition_id)=(p_tenant,prior.id)), true; RETURN; END IF;
        RAISE EXCEPTION 'assignment_already_closed' USING ERRCODE='23514'; END IF;
    PERFORM api._live_instant(p_effective_from, at);
    -- audit in the C-293/SUPERSEDE structures: occurrence, one RETIRE_PACK batch, one WITHDRAW event per closed assignment
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pro.capability_transition',tid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pro.capability_transition VALUES (tid,p_tenant,p_scope,'RETIRE_PACK',w.actor_id,w.authority_decision_id,NULL,NULL,
        p_disposition_plan_id,NULL,occ,k,h,p_effective_from,at);
    FOR xid IN SELECT x.id FROM pro.capability_assignment x WHERE x.tenant_id=p_tenant AND x.id=ANY(lk) AND x.valid_to IS NULL ORDER BY x.id LOOP
        SELECT count(*) INTO n FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.assignment_id)=(p_tenant,xid);
        INSERT INTO pro.capability_assignment_event VALUES (gen_random_uuid(),p_tenant,xid,n+1,'WITHDRAW',p_effective_from,NULL,NULL,p_disposition_plan_id,occ,tid);
        UPDATE pro.capability_assignment x SET valid_to=p_effective_from, version=x.version+1, updated_at=at WHERE (x.tenant_id,x.id)=(p_tenant,xid);
        ids := ids||xid;
    END LOOP;
    RETURN QUERY SELECT ids, false;
END $$;

-- ---------------------------------------------------------------- 7. TransitionCapabilityAssignment (/293, C-293; Owner B-5)
-- PAUSE, RESUME, WITHDRAW of ONE assignment. Requires review_id (an APPROVE vote of a fully approved request for this action over the exact
-- transition digest), policy_version_id (the policy that governed that review) and disposition_plan_id (same-tenant evidence artifact).
-- ACTIVATE is never an event: only ActivateProfile creates an assignment. expected_version is the assignment's event count.
CREATE FUNCTION api.transition_capability_assignment(p_subject text, p_tenant uuid, p_scope uuid, p_assignment_id uuid, p_transition text,
    p_expected_version bigint, p_policy_version_id uuid, p_review_id uuid, p_effective_at timestamptz, p_disposition_plan_id uuid, p_idempotency_key text)
RETURNS TABLE (transition_id uuid, assignment_id uuid, assignment_state text, version bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); dg char(64); prior pro.capability_transition; a pro.capability_assignment; st text; n bigint; at timestamptz; c record;
        occ uuid:=gen_random_uuid(); tid uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_transition='ACTIVATE' THEN RAISE EXCEPTION 'activate_is_recorded_by_activate_profile_only' USING ERRCODE='23514'; END IF;
    IF p_transition IS NULL OR p_transition NOT IN ('PAUSE','RESUME','WITHDRAW') OR p_assignment_id IS NULL OR p_expected_version IS NULL OR p_expected_version<0
       OR p_policy_version_id IS NULL OR p_review_id IS NULL OR p_effective_at IS NULL OR p_disposition_plan_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'capability_transition_invalid' USING ERRCODE='23514'; END IF;
    dg := pro.capability_transition_digest(p_tenant, p_assignment_id, p_transition, p_expected_version, p_disposition_plan_id);
    h := api._payload_hash(jsonb_build_object('digest',dg,'policy_version_id',p_policy_version_id,'review_id',p_review_id,'effective_at',api._instant(p_effective_at)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'TransitionCapabilityAssignment');
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.capability_transition:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pro.capability_transition x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, p_assignment_id, pro.assignment_state(p_tenant,p_assignment_id),
            (SELECT e.seq FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.transition_id)=(p_tenant,prior.id)), true;
        RETURN;
    END IF;
    -- Serialized per assignment by an advisory lock, not FOR UPDATE: the definer's UPDATE policy admits only OPEN rows, so a row lock would
    -- hide a closed assignment and turn a replay or an illegal-state request into 'not found'.
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.capability_assignment:'||p_tenant::text||':'||p_assignment_id::text, 0));
    SELECT * INTO a FROM pro.capability_assignment x WHERE (x.tenant_id,x.id)=(p_tenant,p_assignment_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'assignment_not_found' USING ERRCODE='23503'; END IF;
    SELECT count(*) INTO n FROM pro.capability_assignment_event e WHERE (e.tenant_id,e.assignment_id)=(p_tenant,a.id);
    IF n<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    st := pro.assignment_state(p_tenant, a.id);
    IF NOT ((st='ACTIVE' AND p_transition IN ('PAUSE','WITHDRAW')) OR (st='PAUSED' AND p_transition IN ('RESUME','WITHDRAW'))) THEN
        RAISE EXCEPTION 'capability_transition_not_allowed_from_%', st USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    PERFORM api._live_instant(p_effective_at, at);
    PERFORM api._tenant_artifact(p_tenant, p_disposition_plan_id);
    SELECT * INTO c FROM api._consume_effect_approval(p_subject, p_tenant, p_scope, 'TransitionCapabilityAssignment', p_review_id, p_policy_version_id, dg);
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pro.capability_transition',tid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pro.capability_transition VALUES (tid,p_tenant,p_scope,p_transition,w.actor_id,w.authority_decision_id,p_review_id,p_policy_version_id,
        p_disposition_plan_id,c.enforcement_id,occ,p_idempotency_key,h,p_effective_at,at);
    INSERT INTO pro.capability_assignment_event VALUES (gen_random_uuid(),p_tenant,a.id,n+1,p_transition,p_effective_at,p_review_id,p_policy_version_id,p_disposition_plan_id,occ,tid);
    IF p_transition='WITHDRAW' THEN
        UPDATE pro.capability_assignment x SET valid_to=p_effective_at, version=x.version+1, updated_at=at WHERE (x.tenant_id,x.id)=(p_tenant,a.id);
    END IF;
    RETURN QUERY SELECT tid, a.id, pro.assignment_state(p_tenant,a.id), n+1, false;
END $$;

-- ---------------------------------------------------------------- 8. D-06 setting writer
CREATE FUNCTION api.set_business_reactivation(p_subject text, p_tenant uuid, p_scope uuid, p_business uuid, p_mode text, p_expected_seq bigint,
    p_reason text, p_idempotency_key text)
RETURNS TABLE (setting_id uuid, seq bigint, mode text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior pro.business_reactivation_setting; cur bigint; at timestamptz; sid uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_business IS NULL OR p_mode IS NULL OR p_mode NOT IN ('REFUSE','SUPERSEDE') OR p_expected_seq IS NULL OR p_expected_seq<0
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'reactivation_setting_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ConfigureBusinessReactivation','business_id',p_business,'mode',p_mode,'expected_seq',p_expected_seq,'reason',p_reason));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'ConfigureBusinessReactivation');
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.business_reactivation_setting:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pro.business_reactivation_setting x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, prior.seq, prior.mode, true; RETURN;
    END IF;
    IF NOT EXISTS (SELECT FROM org.business b WHERE (b.tenant_id,b.id)=(p_tenant,p_business)) THEN RAISE EXCEPTION 'business_not_found' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pro.business_activation:'||p_tenant::text||':'||p_business::text, 0));
    SELECT coalesce(max(x.seq),0) INTO cur FROM pro.business_reactivation_setting x WHERE (x.tenant_id,x.business_id)=(p_tenant,p_business);
    IF cur<>p_expected_seq THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF pro.business_reactivation_mode(p_tenant,p_business) IS NOT DISTINCT FROM p_mode THEN RAISE EXCEPTION 'reactivation_mode_unchanged' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO pro.business_reactivation_setting VALUES (sid,p_tenant,p_business,cur+1,p_mode,w.actor_id,w.authority_decision_id,p_reason,p_idempotency_key,h,at);
    RETURN QUERY SELECT sid, cur+1, p_mode, false;
END $$;

-- ---------------------------------------------------------------- 9. privileges, RLS, history
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['pack_version','compatibility_rule','activation_plan','activation_pack_member','activation_method_member',
                             'capability_assignment','capability_assignment_event','capability_transition','business_reactivation_setting'] LOOP
        EXECUTE format('ALTER TABLE pro.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE pro.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON pro.%I FROM PUBLIC',t);
        EXECUTE format('GRANT SELECT ON pro.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON pro.%I FOR SELECT TO c10_definer USING (true)',t);
        EXECUTE format('CREATE TRIGGER retain_history BEFORE DELETE OR TRUNCATE ON pro.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['activation_plan','activation_pack_member','activation_method_member','capability_assignment','capability_assignment_event',
                             'capability_transition','business_reactivation_setting'] LOOP
        EXECUTE format('GRANT INSERT ON pro.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON pro.%I FOR INSERT TO c10_definer WITH CHECK (true)',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['activation_pack_member','activation_method_member','capability_assignment_event','capability_transition','business_reactivation_setting'] LOOP
        EXECUTE format('CREATE TRIGGER immutable_member BEFORE UPDATE ON pro.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
END $$;
GRANT UPDATE ON pro.activation_plan TO c10_definer;
CREATE POLICY c10_definer_update ON pro.activation_plan FOR UPDATE TO c10_definer USING (true) WITH CHECK (true);
GRANT UPDATE (valid_to, version, updated_at) ON pro.capability_assignment TO c10_definer;
CREATE POLICY c10_definer_close ON pro.capability_assignment FOR UPDATE TO c10_definer USING (valid_to IS NULL) WITH CHECK (valid_to IS NOT NULL);

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_business_scope','_consume_effect_approval','compose_profile','preview_activation','activate_profile','retire_pack',
                               'transition_capability_assignment','set_business_reactivation') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
