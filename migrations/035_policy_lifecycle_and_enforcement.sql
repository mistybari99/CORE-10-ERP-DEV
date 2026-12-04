-- 035: controlled policy lifecycle (item 5) and the reusable transaction-boundary enforcement contract (item 3). LOCAL CANDIDATE, unreviewed.
-- (a) "Latest adopted settings govern": replacement is a newly adopted version; expiry is the policy window; revocation/suspension/resumption are
--     versioned, authority-bound, append-only events (pol.settings_termination). An ended or expired newest adoption yields NO effective settings
--     (fail-closed) and never revives an older version. Withdrawal of a pending proposal stays separate and never ends adopted settings.
-- (b) api.enforce_effect + pol.effect_enforcement: a native action calls it INSIDE its own transaction, passing the exact effect digest. It re-proves the
--     actor's current authority and the effective settings at the database clock, decides below-threshold / approval-required, validates the approval
--     proof, and records an immutable enforcement row; a DEFERRED trigger re-validates everything at COMMIT (under the shared authority barrier), so an
--     effect cannot commit on authority/policy that no longer holds. Nothing here is a purchase/sales/stock/accounts module.

-- ---------------------------------------------------------------- termination events (versioned, append-only, audited)
CREATE TABLE pol.settings_termination (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    settings_version_id uuid NOT NULL,
    seq integer NOT NULL CHECK (seq >= 1),
    kind text NOT NULL CHECK (kind IN ('REVOKE','SUSPEND','RESUME')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 2000),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,18})$'),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,settings_version_id,seq),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,settings_version_id) REFERENCES pol.approval_settings_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX settings_termination_scope_fk ON pol.settings_termination(tenant_id,scope_id);
CREATE INDEX settings_termination_version_fk ON pol.settings_termination(tenant_id,settings_version_id);
CREATE INDEX settings_termination_actor_fk ON pol.settings_termination(actor_id);
CREATE INDEX settings_termination_decision_fk ON pol.settings_termination(tenant_id,authority_decision_id);

-- ---------------------------------------------------------------- (a) effective settings: newest adopted governs; termination honoured
CREATE OR REPLACE FUNCTION pol.effective_approval_settings(p_tenant uuid, p_scope uuid, p_action text, p_at timestamptz)
RETURNS TABLE (settings_version_id uuid, version_no integer, policy_version_id uuid, parameters jsonb, proposal_digest text, assignment_digest text, adoption_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    WITH top AS (
        SELECT sv.id AS vid FROM pol.approval_settings_version sv
          JOIN pol.settings_publication sp ON sp.tenant_id=sv.tenant_id AND sp.settings_version_id=sv.id
          JOIN pol.settings_adoption a ON a.tenant_id=sp.tenant_id AND a.publication_id=sp.id
         WHERE sv.tenant_id=p_tenant AND sv.scope_id=p_scope AND sv.action_key=p_action AND sv.state='PROPOSED' AND pol.micros_to_ts(a.observed_at)<=p_at
         ORDER BY sv.version_no DESC LIMIT 1)
    SELECT sv.id, sv.version_no, pv.id, sv.parameters, sv.proposal_digest::text, a.assignment_digest::text, a.id
      FROM top JOIN pol.approval_settings_version sv ON sv.tenant_id=p_tenant AND sv.id=top.vid
      JOIN pol.settings_publication sp ON sp.tenant_id=sv.tenant_id AND sp.settings_version_id=sv.id
      JOIN pol.policy_version pv ON pv.tenant_id=sp.tenant_id AND pv.id=sp.policy_version_id
      JOIN pol.settings_adoption a ON a.tenant_id=sp.tenant_id AND a.publication_id=sp.id
     WHERE pv.effective_from<=p_at AND (pv.effective_to IS NULL OR pv.effective_to>p_at)
       AND NOT EXISTS (SELECT 1 FROM pol.approval_settings_version w WHERE w.tenant_id=sv.tenant_id AND w.scope_id=sv.scope_id AND w.action_key=sv.action_key
                        AND w.state='WITHDRAWN' AND w.supersedes_id=sv.id AND pol.micros_to_ts(w.observed_at)<=p_at)
       AND NOT EXISTS (SELECT 1 FROM pol.settings_termination t
                        WHERE t.tenant_id=sv.tenant_id AND t.settings_version_id=sv.id AND t.kind IN ('REVOKE','SUSPEND') AND pol.micros_to_ts(t.observed_at)<=p_at
                          AND NOT EXISTS (SELECT 1 FROM pol.settings_termination r WHERE r.tenant_id=t.tenant_id AND r.settings_version_id=t.settings_version_id
                                           AND r.kind='RESUME' AND r.seq>t.seq AND pol.micros_to_ts(r.observed_at)<=p_at))
       AND pol.authorized_at(p_tenant,sp.actor_id,p_scope,'approval_settings.publish',p_at)
       AND pol.authorized_at(p_tenant,a.adopted_by,p_scope,'approval_settings.adopt',p_at)
$$;
REVOKE ALL ON FUNCTION pol.effective_approval_settings(uuid,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.effective_approval_settings(uuid,uuid,text,timestamptz) TO c10_definer;

CREATE FUNCTION pol.require_settings_termination() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE at timestamptz:=pol.micros_to_ts(NEW.observed_at); act text; eff uuid; lastk text; lastseq integer; vno integer;
BEGIN
    act:=CASE NEW.kind WHEN 'RESUME' THEN 'approval_settings.resume' ELSE 'approval_settings.revoke' END;
    IF NOT pol.settings_authority_ok(NEW.tenant_id,NEW.scope_id,NEW.actor_id,NEW.authority_decision_id,act,at) THEN
        RAISE EXCEPTION 'ending or resuming settings requires the actor''s current authority bound to this exact tenant, scope and action' USING ERRCODE='23514'; END IF;
    SELECT sv.version_no INTO vno FROM pol.approval_settings_version sv WHERE sv.tenant_id=NEW.tenant_id AND sv.id=NEW.settings_version_id AND sv.scope_id=NEW.scope_id
        AND sv.action_key=NEW.action_key AND sv.state='PROPOSED';
    IF vno IS NULL THEN RAISE EXCEPTION 'termination must name an existing proposed settings version for this scope and action' USING ERRCODE='23514'; END IF;
    SELECT t.kind,t.seq INTO lastk,lastseq FROM pol.settings_termination t WHERE t.tenant_id=NEW.tenant_id AND t.settings_version_id=NEW.settings_version_id ORDER BY t.seq DESC LIMIT 1;
    IF NEW.seq IS DISTINCT FROM coalesce(lastseq,0)+1 THEN RAISE EXCEPTION 'termination events are versioned without gaps' USING ERRCODE='23514'; END IF;
    IF lastk='REVOKE' THEN RAISE EXCEPTION 'a revoked settings version is final; propose, review, publish and adopt a replacement' USING ERRCODE='23514'; END IF;
    IF NEW.kind='RESUME' THEN
        IF lastk IS DISTINCT FROM 'SUSPEND' THEN RAISE EXCEPTION 'only a suspended settings version can be resumed' USING ERRCODE='23514'; END IF;
        IF EXISTS (SELECT 1 FROM pol.approval_settings_version s2 JOIN pol.settings_publication p2 ON p2.tenant_id=s2.tenant_id AND p2.settings_version_id=s2.id
                    JOIN pol.settings_adoption a2 ON a2.tenant_id=p2.tenant_id AND a2.publication_id=p2.id
                    WHERE s2.tenant_id=NEW.tenant_id AND s2.scope_id=NEW.scope_id AND s2.action_key=NEW.action_key AND s2.state='PROPOSED' AND s2.version_no>vno AND pol.micros_to_ts(a2.observed_at)<=at) THEN
            RAISE EXCEPTION 'a superseded settings version cannot be resumed' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT e.settings_version_id INTO eff FROM pol.effective_approval_settings(NEW.tenant_id,NEW.scope_id,NEW.action_key,at) e;
        IF eff IS DISTINCT FROM NEW.settings_version_id THEN RAISE EXCEPTION 'only the currently effective settings version can be revoked or suspended' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_termination() FROM PUBLIC;
CREATE TRIGGER authority_barrier BEFORE INSERT ON pol.settings_termination FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER termination_guard BEFORE INSERT ON pol.settings_termination FOR EACH ROW EXECUTE FUNCTION pol.require_settings_termination();

-- ---------------------------------------------------------------- (b) enforcement record
CREATE TABLE pol.effect_enforcement (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    amount text NOT NULL CHECK (amount COLLATE "C" ~ '^[0-9]{1,18}(\.[0-9]{1,6})?$'),
    currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Za-z0-9._-]{1,16}$'),
    effect_digest char(64) NOT NULL CHECK (effect_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    mandatory_review boolean NOT NULL,
    outcome text NOT NULL CHECK (outcome IN ('PERMITTED_BELOW_THRESHOLD','PERMITTED_WITH_APPROVAL')),
    settings_version_id uuid NOT NULL,
    policy_version_id uuid NOT NULL,
    assignment_digest char(64) NOT NULL CHECK (assignment_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    proposal_digest char(64) NOT NULL CHECK (proposal_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    approval_request_id uuid,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,18})$'),
    xact_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
    CHECK ((outcome='PERMITTED_WITH_APPROVAL')=(approval_request_id IS NOT NULL)),
    CHECK (outcome='PERMITTED_WITH_APPROVAL' OR NOT mandatory_review),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,scope_id,action_key,effect_digest),
    UNIQUE (tenant_id,approval_request_id),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,settings_version_id) REFERENCES pol.approval_settings_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,approval_request_id) REFERENCES pol.action_request(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX effect_enforcement_scope_fk ON pol.effect_enforcement(tenant_id,scope_id);
CREATE INDEX effect_enforcement_actor_fk ON pol.effect_enforcement(actor_id);
CREATE INDEX effect_enforcement_decision_fk ON pol.effect_enforcement(tenant_id,authority_decision_id);
CREATE INDEX effect_enforcement_settings_fk ON pol.effect_enforcement(tenant_id,settings_version_id);
CREATE INDEX effect_enforcement_policy_fk ON pol.effect_enforcement(tenant_id,policy_version_id);

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['settings_termination','effect_enforcement'] LOOP
        EXECUTE format('ALTER TABLE pol.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE pol.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON pol.%I FROM PUBLIC',t);
        EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON pol.%I FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON pol.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('GRANT SELECT, INSERT ON pol.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON pol.%I FOR SELECT TO c10_definer USING (true)',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON pol.%I FOR INSERT TO c10_definer WITH CHECK (true)',t);
    END LOOP;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pol TO c10_definer;

-- A monetary effect approval is an ordinary native request whose action key is registered MONETARY in the same scope. The requester needs current
-- authority for the effect action; the payload carries the exact amount, currency and effect digest the reviewers are approving.
CREATE OR REPLACE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy');
BEGIN
    IF NOT native AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='MONETARY') THEN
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
    ELSIF NOT native THEN
        IF (NEW.payload->>'amount') IS NULL OR (NEW.payload->>'amount') COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$'
           OR (NEW.payload->>'currency') IS NULL OR (NEW.payload->>'currency') COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
           OR (NEW.payload->>'effect_digest') IS NULL OR (NEW.payload->>'effect_digest') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'an effect approval request requires the exact amount, currency, effect digest and the requester''s current authority for the action' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- approval proof validity (read-only, shared by enforcement and its commit-time revalidation)
CREATE FUNCTION pol.effect_approval_valid(p_tenant uuid, p_scope uuid, p_action text, p_request uuid, p_effect_digest text, p_amount text, p_currency text,
    p_policy uuid, p_actor uuid, p_expiry_minutes integer, p_independent boolean, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT EXISTS (SELECT 1 FROM pol.action_request r
        WHERE r.tenant_id=p_tenant AND r.id=p_request AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED'
          AND r.payload->>'effect_digest'=p_effect_digest AND r.payload->>'amount'=p_amount AND r.payload->>'currency'=p_currency
          AND pol.request_fully_approved(p_tenant,r.id)
          AND NOT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=r.tenant_id AND s.request_id=r.id AND s.policy_version_id<>p_policy)
          AND (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id=r.tenant_id AND d.request_id=r.id AND d.decision='APPROVE') + make_interval(mins => p_expiry_minutes) > p_at
          AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=r.tenant_id AND d.request_id=r.id AND d.decision='APPROVE'
                           AND p_independent AND (d.reviewer_id=r.requested_by OR d.reviewer_id=p_actor)))
$$;
REVOKE ALL ON FUNCTION pol.effect_approval_valid(uuid,uuid,text,uuid,text,text,text,uuid,uuid,integer,boolean,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.effect_approval_valid(uuid,uuid,text,uuid,text,text,text,uuid,uuid,integer,boolean,timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- commit-time revalidation (deferred; the third and last SECURITY DEFINER outside api.*)
CREATE FUNCTION pol.require_enforcement_current() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE nowt timestamptz:=clock_timestamp(); e record; prm jsonb;
BEGIN
    -- a row written by an earlier transaction is history (restore/verification): only an enforcement written in THIS transaction is a live effect
    IF NEW.xact_id<>pg_current_xact_id() THEN RETURN NULL; END IF;
    PERFORM pol.authority_barrier_shared(NEW.tenant_id);
    IF NOT pol.authorized_at(NEW.tenant_id,NEW.actor_id,NEW.scope_id,NEW.action_key,nowt) THEN
        RAISE EXCEPTION 'enforcement_revalidation_failed:ACTOR_AUTHORITY' USING ERRCODE='C1E02'; END IF;
    SELECT * INTO e FROM pol.effective_approval_settings(NEW.tenant_id,NEW.scope_id,NEW.action_key,nowt);
    IF NOT FOUND OR e.policy_version_id<>NEW.policy_version_id OR e.assignment_digest<>NEW.assignment_digest OR e.settings_version_id<>NEW.settings_version_id THEN
        RAISE EXCEPTION 'enforcement_revalidation_failed:SETTINGS_CHANGED' USING ERRCODE='C1E02'; END IF;
    prm:=e.parameters;
    IF NEW.approval_request_id IS NOT NULL AND NOT pol.effect_approval_valid(NEW.tenant_id,NEW.scope_id,NEW.action_key,NEW.approval_request_id,NEW.effect_digest,NEW.amount,NEW.currency,
            NEW.policy_version_id,NEW.actor_id,(prm->>'expiry_minutes')::integer,coalesce((prm->>'independent')::boolean,true) OR NEW.mandatory_review,
            -- the approval must have been valid at the moment the enforcement was recorded; its own expiry is measured to that instant, not to commit
            pol.micros_to_ts(NEW.observed_at)) THEN
        RAISE EXCEPTION 'enforcement_revalidation_failed:APPROVAL' USING ERRCODE='C1E02'; END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pol.require_enforcement_current() FROM PUBLIC;
GRANT CREATE ON SCHEMA pol TO c10_definer;
ALTER FUNCTION pol.require_enforcement_current() OWNER TO c10_definer;
REVOKE CREATE ON SCHEMA pol FROM c10_definer;
CREATE CONSTRAINT TRIGGER enforcement_revalidation AFTER INSERT ON pol.effect_enforcement DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pol.require_enforcement_current();

-- ---------------------------------------------------------------- api.* additions
CREATE OR REPLACE FUNCTION api._any_settings(p_subject text, p_tenant uuid, p_scope uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE a text;
BEGIN
    FOREACH a IN ARRAY ARRAY['approval_settings.read','approval_settings.propose','approval_settings.withdraw','approval_settings.publish','approval_settings.adopt','approval_settings.register_action','approval_settings.revoke','approval_settings.resume'] LOOP
        BEGIN PERFORM api._prove(p_subject,p_tenant,p_scope,a); RETURN; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
END $$;

-- Decision minting shared by every live api writer (database clock only). authorize() keeps its approval_settings.* restriction.
CREATE FUNCTION api._mint(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (actor_id uuid, authority_decision_id uuid, observed_at text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE who record; at timestamptz:=clock_timestamp(); new_id uuid:=gen_random_uuid();
BEGIN
    SELECT * INTO who FROM api._prove(p_subject,p_tenant,p_scope,p_action);
    INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (new_id,p_tenant,1,at,at,who.principal_id,who.membership_id,p_scope,p_action,true,'NATIVE_PRODUCER',NULL,at);
    RETURN QUERY SELECT who.principal_id, new_id, ((extract(epoch FROM at)*1000000)::bigint)::text;
END $$;
REVOKE ALL ON FUNCTION api._mint(text,uuid,uuid,text) FROM PUBLIC;

CREATE FUNCTION api.end_settings(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_kind text, p_reason text) RETURNS TABLE (termination_id uuid, seq integer, settings_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; vid uuid; tid uuid:=gen_random_uuid(); nseq integer;
BEGIN
    IF p_kind NOT IN ('REVOKE','SUSPEND','RESUME') THEN RAISE EXCEPTION 'settings_termination_kind_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,CASE p_kind WHEN 'RESUME' THEN 'approval_settings.resume' ELSE 'approval_settings.revoke' END);
    IF p_kind='RESUME' THEN
        SELECT s.id INTO vid FROM pol.approval_settings_version s JOIN pol.settings_publication p ON p.tenant_id=s.tenant_id AND p.settings_version_id=s.id
          JOIN pol.settings_adoption a ON a.tenant_id=p.tenant_id AND a.publication_id=p.id
         WHERE s.tenant_id=p_tenant AND s.scope_id=p_scope AND s.action_key=p_action AND s.state='PROPOSED' ORDER BY s.version_no DESC LIMIT 1;
    ELSE
        SELECT e.settings_version_id INTO vid FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,clock_timestamp()) e;
    END IF;
    IF vid IS NULL THEN RAISE EXCEPTION 'settings_not_effective' USING ERRCODE='23514'; END IF;
    SELECT coalesce(max(t.seq),0)+1 INTO nseq FROM pol.settings_termination t WHERE t.tenant_id=p_tenant AND t.settings_version_id=vid;
    INSERT INTO pol.settings_termination (id,tenant_id,scope_id,action_key,settings_version_id,seq,kind,reason,actor_id,authority_decision_id,observed_at)
      VALUES (tid,p_tenant,p_scope,p_action,vid,nseq,p_kind,p_reason,w.actor_id,w.authority_decision_id,w.observed_at);
    RETURN QUERY SELECT tid,nseq,vid;
END $$;

CREATE FUNCTION api.termination_history(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (id uuid, settings_version_id uuid, seq integer, kind text, reason text, actor_id uuid, observed_at text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT t.id,t.settings_version_id,t.seq,t.kind,t.reason,t.actor_id,t.observed_at FROM pol.settings_termination t
      WHERE t.tenant_id=p_tenant AND t.scope_id=p_scope AND t.action_key=p_action ORDER BY t.observed_at::numeric, t.seq;
END $$;

-- THE reusable enforcement contract. Call it from the native writer of a monetary effect, in the SAME transaction as the effect row. It raises
-- SQLSTATE C1E01 'enforcement_held:<REASON>' when the effect must not proceed; otherwise it records the enforcement and returns its id for the
-- effect row to reference. The mandatory-review flag and effect digest come from the calling module's own reviewed code, never from a client.
CREATE FUNCTION api.enforce_effect(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_mandatory boolean, p_effect_digest text, p_approval_request uuid)
RETURNS TABLE (enforcement_id uuid, outcome text, settings_version_id uuid, policy_version_id uuid, requires_approval boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; nowt timestamptz:=clock_timestamp(); e record; kind text; prm jsonb; need boolean; out text; eid uuid:=gen_random_uuid();
BEGIN
    IF p_amount IS NULL OR p_amount COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_mandatory IS NULL OR p_action IS NULL THEN
        RAISE EXCEPTION 'enforcement_held:INPUT_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,p_action);   -- 42501 'authority held' unless the subject has current authority for THIS action in THIS scope
    SELECT k.subject_kind INTO kind FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action AND k.scope_id=p_scope;
    IF kind IS DISTINCT FROM 'MONETARY' THEN RAISE EXCEPTION 'enforcement_held:ACTION_NOT_MONETARY' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO e FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,nowt);
    IF NOT FOUND THEN RAISE EXCEPTION 'enforcement_held:SOURCE_MISSING' USING ERRCODE='C1E01'; END IF;
    prm:=e.parameters;
    IF prm->>'currency' IS DISTINCT FROM p_currency THEN RAISE EXCEPTION 'enforcement_held:CURRENCY_MISMATCH' USING ERRCODE='C1E01'; END IF;
    need:=p_mandatory OR p_amount::numeric >= (prm->>'threshold_amount')::numeric;
    IF need THEN
        IF p_approval_request IS NULL THEN RAISE EXCEPTION 'enforcement_held:APPROVAL_REQUIRED' USING ERRCODE='C1E01'; END IF;
        IF NOT pol.effect_approval_valid(p_tenant,p_scope,p_action,p_approval_request,p_effect_digest,p_amount,p_currency,e.policy_version_id,w.actor_id,
                (prm->>'expiry_minutes')::integer,coalesce((prm->>'independent')::boolean,true) OR p_mandatory,nowt) THEN
            RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
        out:='PERMITTED_WITH_APPROVAL';
    ELSE out:='PERMITTED_BELOW_THRESHOLD'; END IF;
    INSERT INTO pol.effect_enforcement (id,tenant_id,scope_id,action_key,actor_id,authority_decision_id,amount,currency,effect_digest,mandatory_review,outcome,settings_version_id,policy_version_id,
        assignment_digest,proposal_digest,approval_request_id,observed_at)
      VALUES (eid,p_tenant,p_scope,p_action,w.actor_id,w.authority_decision_id,p_amount,p_currency,p_effect_digest,p_mandatory,out,e.settings_version_id,e.policy_version_id,
        e.assignment_digest,e.proposal_digest,CASE WHEN need THEN p_approval_request END,w.observed_at);
    RETURN QUERY SELECT eid,out,e.settings_version_id,e.policy_version_id,need;
END $$;

-- For a module writer that is handed an enforcement id by its caller (pattern B): proves the enforcement was recorded in THIS transaction for exactly this
-- action and effect digest, so an id from another transaction, action or effect can never authorise a write.
CREATE FUNCTION api.assert_enforced(p_enforcement uuid, p_tenant uuid, p_action text, p_effect_digest text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pol.effect_enforcement e WHERE e.tenant_id=p_tenant AND e.id=p_enforcement AND e.action_key=p_action AND e.effect_digest=p_effect_digest
                     AND e.xact_id=pg_current_xact_id()) THEN
        RAISE EXCEPTION 'enforcement_held:NOT_ENFORCED' USING ERRCODE='C1E01'; END IF;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('end_settings','termination_history','enforce_effect','_mint','assert_enforced') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer',r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer',r.sig); END IF;
        IF r.proname='termination_history' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_reader',r.sig); END IF;
    END LOOP;
END $$;

-- ---------------------------------------------------------------- api.* session / root-scope reads (the runtime needs NO table privilege for the B01 routes either)
-- Each takes the subject the application VERIFIED with the identity provider and returns only facts about that subject.
CREATE FUNCTION api.session_registered(p_subject text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT count(*) = 1 FROM iam.principal WHERE auth_subject = p_subject AND state = 'ACTIVE'
$$;
CREATE FUNCTION api.root_membership(p_subject text, p_tenant uuid, p_scope uuid) RETURNS TABLE (principal_id uuid, tenant_id uuid, scope_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT m.principal_id, p_tenant, p_scope FROM iam.current_root_membership(p_subject, p_tenant, p_scope) AS m
$$;
CREATE FUNCTION api.direct_root_deny_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT iam.direct_root_deny_basis(p_subject, p_tenant, p_scope, p_action)
$$;
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('session_registered','root_membership','direct_root_deny_basis') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer',r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer, c10_app_reader',r.sig);
    END LOOP;
END $$;
