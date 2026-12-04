-- 027 (LOCAL CANDIDATE, unreviewed; CR-B02-MC-CLAUDE-ORIGIN-026-01 items 1 and 4).
-- Durable, tenant-scoped storage for (a) Owner-configurable approval-settings PROPOSALS and (b) the APPROVAL origination
-- lifecycle record and its receipts. It does NOT create, publish, adopt or activate any policy, rule definition, approval
-- or authority: pol.registered_definition, pol.policy_version, publication proof, review decisions and
-- iam.authority_revision keep every existing hold. A row here is a record of what a trusted server dependency qualified,
-- never an effective policy. No default value of any kind is created (no amount, currency, reviewer role or expiry).
-- Both tables are closed by default (forced RLS, no policy, no grant) exactly like the 022 tables; a later reviewed
-- role/policy opens them. Chain hashes are computed and verified by the trusted application (canonical JSON hashing);
-- SQL enforces linkage, ordering, atomic audit and immutability so a store bug cannot silently fork or rewrite history.

CREATE TABLE pol.approval_settings_version (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    version_no integer NOT NULL CHECK (version_no >= 1),
    state text NOT NULL CHECK (state IN ('PROPOSED','WITHDRAWN')),
    supersedes_id uuid,
    prior_chain char(64) CHECK (prior_chain COLLATE "C" ~ '^[a-f0-9]{64}$'),
    chain char(64) NOT NULL CHECK (chain COLLATE "C" ~ '^[a-f0-9]{64}$'),
    proposal_digest char(64) NOT NULL CHECK (proposal_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    parameters jsonb NOT NULL CHECK (jsonb_typeof(parameters)='object'),
    base_policy_version_id uuid,
    actor_id uuid NOT NULL,
    authority_decision_id uuid NOT NULL,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,19})$'),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,scope_id,action_key,version_no),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,supersedes_id) REFERENCES pol.approval_settings_version(tenant_id,id) ON DELETE RESTRICT,
    CHECK ((version_no=1 AND supersedes_id IS NULL AND prior_chain IS NULL)
        OR (version_no>1 AND supersedes_id IS NOT NULL AND prior_chain IS NOT NULL))
);
CREATE INDEX approval_settings_scope_fk ON pol.approval_settings_version(tenant_id,scope_id);
CREATE INDEX approval_settings_supersedes_fk ON pol.approval_settings_version(tenant_id,supersedes_id);

CREATE TABLE pol.approval_settings_audit (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version_id uuid NOT NULL,
    event text NOT NULL CHECK (event IN ('PROPOSED','WITHDRAWN')),
    actor_id uuid NOT NULL,
    observed_at text NOT NULL CHECK (observed_at COLLATE "C" ~ '^(0|[1-9][0-9]{0,19})$'),
    chain char(64) NOT NULL CHECK (chain COLLATE "C" ~ '^[a-f0-9]{64}$'),
    UNIQUE (tenant_id,version_id),
    FOREIGN KEY (tenant_id,version_id) REFERENCES pol.approval_settings_version(tenant_id,id) ON DELETE RESTRICT
);

-- Linkage: version N must directly extend version N-1 of the SAME scope/action (previous id, chain, non-decreasing time);
-- a WITHDRAWN row can only follow a PROPOSED row; nothing can follow an unbroken fork.
CREATE FUNCTION pol.require_settings_linkage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE prev pol.approval_settings_version%ROWTYPE;
BEGIN
    IF NEW.version_no=1 THEN
        RETURN NEW;
    END IF;
    SELECT * INTO prev FROM pol.approval_settings_version
     WHERE tenant_id=NEW.tenant_id AND scope_id=NEW.scope_id AND action_key=NEW.action_key AND version_no=NEW.version_no-1;
    IF NOT FOUND OR prev.id<>NEW.supersedes_id OR prev.chain<>NEW.prior_chain
       OR NEW.observed_at::numeric < prev.observed_at::numeric
       OR (NEW.state='WITHDRAWN' AND (prev.state<>'PROPOSED' OR NEW.proposal_digest<>prev.proposal_digest
            OR NEW.parameters<>prev.parameters OR NEW.base_policy_version_id IS DISTINCT FROM prev.base_policy_version_id)) THEN
        RAISE EXCEPTION 'approval settings history must extend the previous version of the same scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_linkage() FROM PUBLIC;
CREATE TRIGGER settings_linkage BEFORE INSERT ON pol.approval_settings_version
    FOR EACH ROW EXECUTE FUNCTION pol.require_settings_linkage();

-- Atomic audit: every version row needs exactly its matching audit row in the same transaction (deferred), and an audit
-- row can only describe the version it names.
CREATE FUNCTION pol.require_settings_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pol.approval_settings_audit a
        WHERE a.tenant_id=NEW.tenant_id AND a.version_id=NEW.id AND a.event=NEW.state
          AND a.actor_id=NEW.actor_id AND a.observed_at=NEW.observed_at AND a.chain=NEW.chain) THEN
        RAISE EXCEPTION 'approval settings version requires its matching audit row' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_audit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER settings_requires_audit AFTER INSERT ON pol.approval_settings_version
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pol.require_settings_audit();

CREATE FUNCTION pol.require_settings_audit_matches() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pol.approval_settings_version v
        WHERE v.tenant_id=NEW.tenant_id AND v.id=NEW.version_id AND v.state=NEW.event
          AND v.actor_id=NEW.actor_id AND v.observed_at=NEW.observed_at AND v.chain=NEW.chain) THEN
        RAISE EXCEPTION 'approval settings audit must match its version' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_settings_audit_matches() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER settings_audit_matches AFTER INSERT ON pol.approval_settings_audit
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pol.require_settings_audit_matches();

CREATE TABLE pol.approval_origination_record (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    release_id uuid NOT NULL,
    stage text NOT NULL CHECK (stage IN ('ORIGINATED','REGISTERED','PUBLISHED','ADOPTED')),
    version integer NOT NULL CHECK (version BETWEEN 1 AND 4),
    release_digest char(64) NOT NULL CHECK (release_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    actors jsonb NOT NULL CHECK (jsonb_typeof(actors)='object'),
    evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence)='object'),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,release_id),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    CHECK ((stage='ORIGINATED' AND version=1) OR (stage='REGISTERED' AND version=2)
        OR (stage='PUBLISHED' AND version=3) OR (stage='ADOPTED' AND version=4))
);
CREATE INDEX approval_origination_scope_fk ON pol.approval_origination_record(tenant_id,scope_id);

CREATE TABLE pol.approval_origination_receipt (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    record_id uuid NOT NULL,
    step text NOT NULL CHECK (step IN ('ORIGINATE','REGISTER','PUBLISH','ADOPT')),
    actor_id uuid NOT NULL,
    authority_decision_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    command_digest char(64) NOT NULL CHECK (command_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    evidence_digest char(64) NOT NULL CHECK (evidence_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    result_version integer NOT NULL CHECK (result_version BETWEEN 1 AND 4),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,step,idempotency_key),
    UNIQUE (tenant_id,record_id,step),
    FOREIGN KEY (tenant_id,record_id) REFERENCES pol.approval_origination_record(tenant_id,id) ON DELETE RESTRICT,
    CHECK ((step='ORIGINATE' AND result_version=1) OR (step='REGISTER' AND result_version=2)
        OR (step='PUBLISH' AND result_version=3) OR (step='ADOPT' AND result_version=4))
);
CREATE INDEX approval_origination_receipt_record_fk ON pol.approval_origination_receipt(tenant_id,record_id);

-- Records advance exactly one stage per UPDATE, never skip, regress or rewrite identity/digest/earlier actors/evidence.
CREATE FUNCTION pol.require_origination_progress() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE stp text; ord text[]:=ARRAY['ORIGINATE','REGISTER','PUBLISH','ADOPT'];
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.stage<>'ORIGINATED' OR NEW.version<>1 OR (NEW.actors->>'ORIGINATE') IS NULL OR (NEW.evidence->>'ORIGINATE') IS NULL
           OR (SELECT count(*) FROM jsonb_object_keys(NEW.actors))<>4 OR (SELECT count(*) FROM jsonb_object_keys(NEW.evidence))<>4
           OR (NEW.actors->>'REGISTER') IS NOT NULL OR (NEW.actors->>'PUBLISH') IS NOT NULL OR (NEW.actors->>'ADOPT') IS NOT NULL
           OR (NEW.evidence->>'REGISTER') IS NOT NULL OR (NEW.evidence->>'PUBLISH') IS NOT NULL OR (NEW.evidence->>'ADOPT') IS NOT NULL THEN
            RAISE EXCEPTION 'origination must start at ORIGINATED with the ORIGINATE actor and evidence only' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    IF (OLD.id,OLD.tenant_id,OLD.scope_id,OLD.release_id,OLD.release_digest) IS DISTINCT FROM (NEW.id,NEW.tenant_id,NEW.scope_id,NEW.release_id,NEW.release_digest)
       OR NEW.version<>OLD.version+1 THEN
        RAISE EXCEPTION 'origination record identity is immutable and advances one stage at a time' USING ERRCODE='23514';
    END IF;
    stp:=ord[NEW.version];
    IF (NEW.actors->>stp) IS NULL OR (NEW.evidence->>stp) IS NULL
       OR (NEW.actors - stp) IS DISTINCT FROM (OLD.actors - stp) OR (NEW.evidence - stp) IS DISTINCT FROM (OLD.evidence - stp)
       OR (OLD.actors->>stp) IS NOT NULL OR (OLD.evidence->>stp) IS NOT NULL THEN
        RAISE EXCEPTION 'origination stage may only set its own actor and evidence once' USING ERRCODE='23514';
    END IF;
    -- Maker-checker (assumption flagged in the design notes): the adopter must differ from the publisher.
    IF stp='ADOPT' AND NEW.actors->>'ADOPT' = NEW.actors->>'PUBLISH' THEN
        RAISE EXCEPTION 'adoption requires an actor distinct from the publisher' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_origination_progress() FROM PUBLIC;
CREATE TRIGGER origination_progress BEFORE INSERT OR UPDATE ON pol.approval_origination_record
    FOR EACH ROW EXECUTE FUNCTION pol.require_origination_progress();

-- Every record version has exactly its matching receipt in the same transaction; the receipt must describe the record.
CREATE FUNCTION pol.require_origination_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE stp text; ord text[]:=ARRAY['ORIGINATE','REGISTER','PUBLISH','ADOPT'];
BEGIN
    stp:=ord[NEW.version];
    IF NOT EXISTS (SELECT 1 FROM pol.approval_origination_receipt r
        WHERE r.tenant_id=NEW.tenant_id AND r.record_id=NEW.id AND r.step=stp AND r.result_version=NEW.version
          AND r.actor_id::text=NEW.actors->>stp AND r.evidence_digest::text=NEW.evidence->>stp) THEN
        RAISE EXCEPTION 'origination record version requires its matching receipt' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pol.require_origination_receipt() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER origination_requires_receipt AFTER INSERT OR UPDATE ON pol.approval_origination_record
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pol.require_origination_receipt();

-- Append-only history: settings, audit and receipts are immutable; origination records only advance (UPDATE above).
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['approval_settings_version','approval_settings_audit','approval_origination_receipt'] LOOP
        EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON pol.%I FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['approval_settings_version','approval_settings_audit','approval_origination_receipt','approval_origination_record'] LOOP
        EXECUTE format('CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON pol.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('ALTER TABLE pol.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE pol.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON pol.%I FROM PUBLIC',t);
    END LOOP;
END $$;
CREATE TRIGGER preserve_origination_delete BEFORE DELETE ON pol.approval_origination_record
    FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
