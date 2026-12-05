-- 032: bind Owner approval settings to qualified native authority and to the published policy (CR-B02-MC-CP06-CLOSURE-01 R2/R5).
-- LOCAL CANDIDATE, unreviewed. Adds: (a) exact authority-decision binding for settings writes with revalidation at the write boundary,
-- (b) a server-side action subject-kind registry (no unconditional MONETARY), (c) the exact proposal -> reviewed PublishPolicy ->
-- policy_version link, (d) qualified adoption + business assignment, (e) the effective-settings function used for enforcement.
-- No grant, decision or policy is created here; every writer needs real, current, distinct authority.

-- ---------------------------------------------------------------- authority binding helper
-- Re-proves, for an exact tenant/scope/principal/action: the recorded decision is an ALLOW produced for that very tuple, the
-- principal held a current ALLOW grant (and no DENY) at the observation instant, and -- for a live write observed within ten minutes
-- of now -- still holds it NOW. Grant rows are share-locked first, so a concurrent revocation is awaited, never missed.
-- Historical rows (restore) are re-proved at their own observation instant only.
CREATE FUNCTION pol.settings_authority_ok(p_tenant uuid, p_scope uuid, p_principal uuid, p_decision uuid, p_action text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE d iam.scope_decision%ROWTYPE;
BEGIN
    SELECT * INTO d FROM iam.scope_decision WHERE tenant_id=p_tenant AND id=p_decision;
    IF NOT FOUND OR NOT d.allowed OR d.principal_id<>p_principal OR d.scope_id<>p_scope OR d.action_key<>p_action OR d.decided_at>p_at THEN RETURN false; END IF;
    IF NOT pol.authorized_at(p_tenant,p_principal,p_scope,p_action,p_at) THEN RETURN false; END IF;
    IF p_at > clock_timestamp() - interval '10 minutes' THEN
        PERFORM 1 FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=g.tenant_id AND m.id=g.membership_id
         WHERE m.tenant_id=p_tenant AND m.principal_id=p_principal AND g.scope_id=p_scope AND g.action_key=p_action FOR SHARE OF g;
        IF NOT pol.authorized_at(p_tenant,p_principal,p_scope,p_action,clock_timestamp()) THEN RETURN false; END IF;
    END IF;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION pol.settings_authority_ok(uuid,uuid,uuid,uuid,text,timestamptz) FROM PUBLIC;
CREATE FUNCTION pol.micros_to_ts(p_micros text) RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS
$$ SELECT timestamptz 'epoch' + p_micros::bigint * interval '1 microsecond' $$;
REVOKE ALL ON FUNCTION pol.micros_to_ts(text) FROM PUBLIC;

-- ---------------------------------------------------------------- action subject registry (authoritative subject kind)
CREATE TABLE pol.action_subject_kind (
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    scope_id uuid NOT NULL,
    subject_kind text NOT NULL CHECK (subject_kind IN ('MONETARY','NONMONETARY')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,18})$'),
    PRIMARY KEY (tenant_id, action_key),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    CHECK (action_key<>'initial_owned_empire_classification' OR subject_kind='NONMONETARY')
);
CREATE FUNCTION pol.require_action_subject() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT pol.settings_authority_ok(NEW.tenant_id,NEW.scope_id,NEW.actor_id,NEW.authority_decision_id,'approval_settings.register_action',pol.micros_to_ts(NEW.observed_at)) THEN
        RAISE EXCEPTION 'action subject kind requires current qualified authority' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_action_subject() FROM PUBLIC;
CREATE TRIGGER action_subject_authority BEFORE INSERT ON pol.action_subject_kind FOR EACH ROW EXECUTE FUNCTION pol.require_action_subject();

-- ---------------------------------------------------------------- settings version: artifact binding column
ALTER TABLE pol.approval_settings_version ADD COLUMN artifact_hash char(64) CHECK (artifact_hash COLLATE "C" ~ '^[a-f0-9]{64}$');

-- ---------------------------------------------------------------- publication link
CREATE TABLE pol.settings_publication (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    settings_version_id uuid NOT NULL,
    policy_version_id uuid NOT NULL,
    proposal_digest char(64) NOT NULL CHECK (proposal_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    artifact_hash char(64) NOT NULL CHECK (artifact_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,18})$'),
    UNIQUE (tenant_id, id), UNIQUE (settings_version_id), UNIQUE (policy_version_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, settings_version_id) REFERENCES pol.approval_settings_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT
);
CREATE FUNCTION pol.require_settings_publication() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE sv pol.approval_settings_version%ROWTYPE; pv pol.policy_version%ROWTYPE; d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; at timestamptz:=pol.micros_to_ts(NEW.observed_at);
BEGIN
    SELECT * INTO sv FROM pol.approval_settings_version WHERE tenant_id=NEW.tenant_id AND id=NEW.settings_version_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=pv.publication_approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    IF sv.id IS NULL OR pv.id IS NULL OR r.id IS NULL
       OR sv.state<>'PROPOSED' OR sv.scope_id<>NEW.scope_id OR sv.action_key<>NEW.action_key
       OR sv.proposal_digest<>NEW.proposal_digest OR sv.artifact_hash IS DISTINCT FROM NEW.artifact_hash
       -- only the newest, still-proposed version of this scope+action may be published
       OR EXISTS (SELECT 1 FROM pol.approval_settings_version n WHERE n.tenant_id=sv.tenant_id AND n.scope_id=sv.scope_id AND n.action_key=sv.action_key AND n.version_no>sv.version_no)
       -- the published policy IS this exact artifact for this exact proposal
       OR pv.scope_id<>NEW.scope_id OR pv.definition_hash<>sv.artifact_hash OR pv.policy_kind<>'approval_settings:'||sv.id::text
       OR r.action_key<>'PublishPolicy' OR r.payload->>'settings_version_id' IS DISTINCT FROM sv.id::text
       OR r.payload->>'proposal_digest' IS DISTINCT FROM sv.proposal_digest::text OR r.payload->>'action_key' IS DISTINCT FROM sv.action_key
       -- independent review: neither the proposer nor the publisher may be the approving reviewer
       OR d.reviewer_id=sv.actor_id OR d.reviewer_id=NEW.actor_id OR d.decision<>'APPROVE'
       OR at<pol.micros_to_ts(sv.observed_at) OR at<d.reviewed_at
       OR NOT pol.settings_authority_ok(NEW.tenant_id,NEW.scope_id,NEW.actor_id,NEW.authority_decision_id,'approval_settings.publish',at) THEN
        RAISE EXCEPTION 'settings publication must bind the exact newest proposal, artifact and independently approved PublishPolicy under current authority' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_publication() FROM PUBLIC;
CREATE TRIGGER settings_publication_basis BEFORE INSERT ON pol.settings_publication FOR EACH ROW EXECUTE FUNCTION pol.require_settings_publication();

-- ---------------------------------------------------------------- qualified adoption + business assignment
CREATE TABLE pol.settings_adoption (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    publication_id uuid NOT NULL,
    assigned_scope_id uuid NOT NULL,
    assignment_digest char(64) NOT NULL CHECK (assignment_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    adopted_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,18})$'),
    UNIQUE (tenant_id, id), UNIQUE (publication_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, assigned_scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, publication_id) REFERENCES pol.settings_publication(tenant_id,id) ON DELETE RESTRICT
);
CREATE FUNCTION pol.require_settings_adoption() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE sp pol.settings_publication%ROWTYPE; sv pol.approval_settings_version%ROWTYPE; pv pol.policy_version%ROWTYPE; at timestamptz:=pol.micros_to_ts(NEW.observed_at);
BEGIN
    SELECT * INTO sp FROM pol.settings_publication WHERE tenant_id=NEW.tenant_id AND id=NEW.publication_id;
    SELECT * INTO sv FROM pol.approval_settings_version WHERE tenant_id=NEW.tenant_id AND id=sp.settings_version_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=sp.policy_version_id;
    IF sp.id IS NULL OR sp.scope_id<>NEW.scope_id OR sp.action_key<>NEW.action_key OR NEW.assigned_scope_id<>NEW.scope_id
       OR NEW.adopted_by=sv.actor_id OR NEW.adopted_by=sp.actor_id            -- adoption is a third, distinct authority
       OR at<pol.micros_to_ts(sp.observed_at) OR pv.effective_from>at OR (pv.effective_to IS NOT NULL AND pv.effective_to<=at)
       OR EXISTS (SELECT 1 FROM pol.approval_settings_version w WHERE w.tenant_id=sv.tenant_id AND w.scope_id=sv.scope_id AND w.action_key=sv.action_key
                   AND w.state='WITHDRAWN' AND w.supersedes_id=sv.id)
       OR NEW.assignment_digest<>encode(sha256(convert_to(pv.id::text||'|'||NEW.assigned_scope_id::text||'|'||NEW.action_key||'|'||sv.proposal_digest::text,'UTF8')),'hex')
       OR NOT pol.settings_authority_ok(NEW.tenant_id,NEW.scope_id,NEW.adopted_by,NEW.authority_decision_id,'approval_settings.adopt',at) THEN
        RAISE EXCEPTION 'settings adoption requires an unwithdrawn publication, a distinct adopter under current authority and the exact assignment digest' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_adoption() FROM PUBLIC;
CREATE TRIGGER settings_adoption_basis BEFORE INSERT ON pol.settings_adoption FOR EACH ROW EXECUTE FUNCTION pol.require_settings_adoption();

-- ---------------------------------------------------------------- effective settings (used for base policy derivation and enforcement)
-- A saved or merely published proposal is NEVER effective: publication, adoption, an unexpired policy window, no later withdrawal and
-- CURRENT authority of both the publisher and the adopter at p_at are all required. The highest such version wins.
CREATE FUNCTION pol.effective_approval_settings(p_tenant uuid, p_scope uuid, p_action text, p_at timestamptz)
RETURNS TABLE (settings_version_id uuid, version_no integer, policy_version_id uuid, parameters jsonb, proposal_digest text, assignment_digest text, adoption_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
    SELECT sv.id, sv.version_no, pv.id, sv.parameters, sv.proposal_digest::text, a.assignment_digest::text, a.id
      FROM pol.approval_settings_version sv
      JOIN pol.settings_publication sp ON sp.tenant_id=sv.tenant_id AND sp.settings_version_id=sv.id
      JOIN pol.policy_version pv ON pv.tenant_id=sp.tenant_id AND pv.id=sp.policy_version_id
      JOIN pol.settings_adoption a ON a.tenant_id=sp.tenant_id AND a.publication_id=sp.id
     WHERE sv.tenant_id=p_tenant AND sv.scope_id=p_scope AND sv.action_key=p_action AND sv.state='PROPOSED'
       AND pv.effective_from<=p_at AND (pv.effective_to IS NULL OR pv.effective_to>p_at)
       AND pol.micros_to_ts(a.observed_at)<=p_at
       AND NOT EXISTS (SELECT 1 FROM pol.approval_settings_version w WHERE w.tenant_id=sv.tenant_id AND w.scope_id=sv.scope_id AND w.action_key=sv.action_key
                        AND w.state='WITHDRAWN' AND w.supersedes_id=sv.id AND pol.micros_to_ts(w.observed_at)<=p_at)
       AND pol.authorized_at(p_tenant,sp.actor_id,p_scope,'approval_settings.publish',p_at)
       AND pol.authorized_at(p_tenant,a.adopted_by,p_scope,'approval_settings.adopt',p_at)
     ORDER BY sv.version_no DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION pol.effective_approval_settings(uuid,uuid,text,timestamptz) FROM PUBLIC;

-- ---------------------------------------------------------------- settings version: exact authority + derived subject/base policy
CREATE FUNCTION pol.require_settings_authority() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE at timestamptz:=pol.micros_to_ts(NEW.observed_at); expected uuid; prev pol.approval_settings_version%ROWTYPE;
BEGIN
    IF NOT pol.settings_authority_ok(NEW.tenant_id,NEW.scope_id,NEW.actor_id,NEW.authority_decision_id,
            CASE NEW.state WHEN 'PROPOSED' THEN 'approval_settings.propose' ELSE 'approval_settings.withdraw' END,at) THEN
        RAISE EXCEPTION 'settings write requires the actor''s current authority bound to this exact tenant, scope and action' USING ERRCODE='23514'; END IF;
    IF NEW.artifact_hash IS NULL THEN RAISE EXCEPTION 'settings version requires its artifact hash' USING ERRCODE='23514'; END IF;
    IF NEW.state='PROPOSED' THEN
        IF NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.subject_kind='MONETARY') THEN
            RAISE EXCEPTION 'settings apply only to an action registered with a MONETARY subject' USING ERRCODE='23514'; END IF;
        SELECT e.policy_version_id INTO expected FROM pol.effective_approval_settings(NEW.tenant_id,NEW.scope_id,NEW.action_key,at) e;
        IF NEW.base_policy_version_id IS DISTINCT FROM expected THEN
            RAISE EXCEPTION 'base policy must be the policy currently effective for this scope and action' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT * INTO prev FROM pol.approval_settings_version WHERE tenant_id=NEW.tenant_id AND id=NEW.supersedes_id;
        IF NEW.artifact_hash IS DISTINCT FROM prev.artifact_hash THEN RAISE EXCEPTION 'withdrawal must repeat the proposal artifact' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_authority() FROM PUBLIC;
CREATE TRIGGER settings_authority_basis BEFORE INSERT ON pol.approval_settings_version FOR EACH ROW EXECUTE FUNCTION pol.require_settings_authority();

-- ---------------------------------------------------------------- immutability + closed access (same posture as 027)
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['action_subject_kind','settings_publication','settings_adoption'] LOOP
        EXECUTE format('ALTER TABLE pol.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE pol.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON pol.%I FROM PUBLIC',t);
        EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON pol.%I FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON pol.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
END $$;
