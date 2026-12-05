-- 028 (LOCAL CANDIDATE; CR-B02-MC-GENESIS-028-01 item 1; Owner-authorized option G2; unreviewed, not ratified).
-- Versioned GENESIS_ROUTE 'CR-B02-GENESIS-028/G2/v1' for the legitimate FIRST creation of an APPROVAL rule definition.
-- It breaks the proven circularity (stage -> policy_version -> registered_definition -> review_decision -> stage) WITHOUT a
-- general nullable-policy bypass and WITHOUT weakening mandatory independent same-tenant review:
--   * A stage/decision may omit policy_version_id ONLY by naming exactly one genesis route (XOR CHECK, never both/neither).
--   * A genesis route is bound to one tenant + scope + rule family + exact definition hash + signed-intent digest, an
--     intent actor, a current authority decision, a verification receipt and an expiry. It is immutable; revocation is a
--     separate append-only fact.
--   * It is single-use and one-per-scope/family: it is OPEN only while not revoked, not expired and no registered
--     definition exists for that scope+family. Registering the first definition consumes it permanently (unavailable after
--     the first valid originating policy is established). A replacement route needs every prior one revoked/expired and none consumed.
--   * Genesis review still requires an independent, currently-authorized same-tenant reviewer who is neither the requester
--     nor the intent actor, an exact request/definition binding and a quorum before the stage may be APPROVED.
--   * Ordinary stages/decisions keep the NOT NULL-equivalent policy_version_id requirement (XOR) and are unchanged.
-- Signature verification of the intent is performed by the trusted server dependency against an enrolled trust anchor
-- (migration 030); the database records the verification receipt and proves every relational fact. No synthetic data is created here.

CREATE TABLE pol.genesis_route (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    family_key text NOT NULL CHECK (family_key = 'APPROVAL'),
    schema_version text NOT NULL,
    route_version text NOT NULL CHECK (route_version = 'CR-B02-GENESIS-028/G2/v1'),
    definition_hash char(64) NOT NULL CHECK (definition_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    intent_digest char(64) NOT NULL CHECK (intent_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    intent_actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    verification_receipt_id uuid NOT NULL,
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,id,scope_id,family_key,definition_hash),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,verification_receipt_id) REFERENCES aud.evidence_receipt(tenant_id,id) ON DELETE RESTRICT,
    CHECK (pol.valid_definition_family(family_key,schema_version)),
    CHECK (expires_at > created_at)
);
CREATE INDEX genesis_route_scope_fk ON pol.genesis_route(tenant_id,scope_id);
CREATE INDEX genesis_route_authority_fk ON pol.genesis_route(tenant_id,authority_decision_id);
CREATE INDEX genesis_route_receipt_fk ON pol.genesis_route(tenant_id,verification_receipt_id);
CREATE INDEX genesis_route_actor_fk ON pol.genesis_route(intent_actor_id);

CREATE TABLE pol.genesis_route_revocation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    route_id uuid NOT NULL,
    authority_decision_id uuid NOT NULL,
    revoked_at timestamptz NOT NULL CHECK (isfinite(revoked_at)),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    UNIQUE (tenant_id,route_id),
    FOREIGN KEY (tenant_id,route_id) REFERENCES pol.genesis_route(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX genesis_revocation_authority_fk ON pol.genesis_route_revocation(tenant_id,authority_decision_id);

-- OPEN / REVOKED / EXPIRED / CONSUMED at an instant. Consumption is derived from the existence of any registered
-- definition for the same scope+family, so it cannot be un-set and cannot disagree with the data.
CREATE FUNCTION pol.genesis_route_state(p_tenant uuid, p_route uuid, p_at timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE g pol.genesis_route%ROWTYPE;
BEGIN
    SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=p_tenant AND id=p_route;
    IF NOT FOUND THEN RETURN 'UNKNOWN'; END IF;
    IF EXISTS (SELECT 1 FROM pol.genesis_route_revocation v WHERE v.tenant_id=p_tenant AND v.route_id=p_route AND v.revoked_at<=p_at) THEN RETURN 'REVOKED'; END IF;
    IF p_at<g.created_at OR p_at>=g.expires_at THEN RETURN 'EXPIRED'; END IF;
    IF EXISTS (SELECT 1 FROM pol.registered_definition d WHERE d.tenant_id=p_tenant AND d.scope_id=g.scope_id AND d.family_key=g.family_key) THEN RETURN 'CONSUMED'; END IF;
    RETURN 'OPEN';
END $$;
REVOKE ALL ON FUNCTION pol.genesis_route_state(uuid,uuid,timestamptz) FROM PUBLIC;

-- A route is only creatable with a current ALLOW authority decision of its intent actor for this exact scope, and only when
-- genesis is still legitimately available for this scope+family.
CREATE FUNCTION pol.require_genesis_route_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM iam.scope_decision a
        WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.authority_decision_id AND a.allowed AND a.principal_id=NEW.intent_actor_id
          AND a.scope_id=NEW.scope_id AND a.action_key='pol.genesis.intent' AND a.membership_id IS NOT NULL AND a.decided_at<=NEW.created_at) THEN
        RAISE EXCEPTION 'genesis route requires a current ALLOW authority decision for its intent actor and exact scope' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM pol.registered_definition d WHERE d.tenant_id=NEW.tenant_id AND d.scope_id=NEW.scope_id AND d.family_key=NEW.family_key) THEN
        RAISE EXCEPTION 'genesis is unavailable once a definition exists for this scope and family' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM pol.genesis_route o WHERE o.tenant_id=NEW.tenant_id AND o.scope_id=NEW.scope_id AND o.family_key=NEW.family_key
        AND pol.genesis_route_state(o.tenant_id,o.id,NEW.created_at) NOT IN ('REVOKED','EXPIRED')) THEN
        RAISE EXCEPTION 'duplicate genesis: a prior route for this scope and family is still live' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_genesis_route_basis() FROM PUBLIC;
CREATE TRIGGER genesis_route_basis BEFORE INSERT ON pol.genesis_route FOR EACH ROW EXECUTE FUNCTION pol.require_genesis_route_basis();

CREATE FUNCTION pol.require_genesis_revocation_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pol.genesis_route g JOIN iam.scope_decision a ON a.tenant_id=g.tenant_id
        WHERE g.tenant_id=NEW.tenant_id AND g.id=NEW.route_id AND a.id=NEW.authority_decision_id AND a.allowed AND a.scope_id=g.scope_id
          AND a.action_key='pol.genesis.revoke' AND a.membership_id IS NOT NULL AND a.decided_at<=NEW.revoked_at AND NEW.revoked_at>=g.created_at) THEN
        RAISE EXCEPTION 'genesis revocation requires a current ALLOW revoke authority decision for the exact scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_genesis_revocation_basis() FROM PUBLIC;
CREATE TRIGGER genesis_revocation_basis BEFORE INSERT ON pol.genesis_route_revocation FOR EACH ROW EXECUTE FUNCTION pol.require_genesis_revocation_basis();

-- Coordinated dependency changes: stage assignment ...
ALTER TABLE pol.approval_stage_assignment ALTER COLUMN policy_version_id DROP NOT NULL;
ALTER TABLE pol.approval_stage_assignment ADD COLUMN genesis_route_id uuid;
ALTER TABLE pol.approval_stage_assignment
    ADD CONSTRAINT stage_basis_exactly_one CHECK ((policy_version_id IS NOT NULL) <> (genesis_route_id IS NOT NULL)),
    ADD CONSTRAINT stage_genesis_shape CHECK (genesis_route_id IS NULL OR (stage_key='genesis.review' AND stage_order=0)),
    ADD CONSTRAINT stage_genesis_route_fk FOREIGN KEY (tenant_id,genesis_route_id) REFERENCES pol.genesis_route(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT stage_genesis_identity UNIQUE (tenant_id,id,request_id,genesis_route_id),
    ADD CONSTRAINT stage_one_per_genesis_route UNIQUE (tenant_id,genesis_route_id);
CREATE INDEX approval_stage_genesis_fk ON pol.approval_stage_assignment(tenant_id,genesis_route_id);
-- ... and review decision. MATCH SIMPLE skips a composite FK with a NULL member, so each basis has its own composite FK; the
-- XOR CHECK guarantees exactly one of them is the enforcing one.
ALTER TABLE pol.review_decision ALTER COLUMN policy_version_id DROP NOT NULL;
ALTER TABLE pol.review_decision ADD COLUMN genesis_route_id uuid;
ALTER TABLE pol.review_decision
    ADD CONSTRAINT decision_basis_exactly_one CHECK ((policy_version_id IS NOT NULL) <> (genesis_route_id IS NOT NULL)),
    ADD CONSTRAINT decision_genesis_route_fk FOREIGN KEY (tenant_id,genesis_route_id) REFERENCES pol.genesis_route(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT decision_genesis_stage_fk FOREIGN KEY (tenant_id,stage_assignment_id,request_id,genesis_route_id)
        REFERENCES pol.approval_stage_assignment(tenant_id,id,request_id,genesis_route_id) ON DELETE RESTRICT;
CREATE INDEX review_decision_genesis_fk ON pol.review_decision(tenant_id,genesis_route_id);

CREATE FUNCTION pol.require_genesis_stage() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE r pol.action_request%ROWTYPE; g pol.genesis_route%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=NEW.genesis_route_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF NOT FOUND OR g.id IS NULL OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>g.scope_id
       OR r.payload->>'family_key' IS DISTINCT FROM g.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM g.definition_hash::text
       OR r.payload->>'genesis_route_id' IS DISTINCT FROM g.id::text OR r.payload->>'route_version' IS DISTINCT FROM g.route_version
       OR NEW.state<>'PENDING' OR NEW.required_reviewer_count<1
       OR pol.genesis_route_state(g.tenant_id,g.id,r.created_at)<>'OPEN' OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN' THEN
        RAISE EXCEPTION 'genesis stage requires an OPEN route and an exact RegisterRuleDefinition request binding' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_genesis_stage() FROM PUBLIC;
CREATE TRIGGER genesis_stage_basis BEFORE INSERT ON pol.approval_stage_assignment FOR EACH ROW EXECUTE FUNCTION pol.require_genesis_stage();

CREATE FUNCTION pol.require_genesis_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE r pol.action_request%ROWTYPE; g pol.genesis_route%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=NEW.genesis_route_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=NEW.stage_assignment_id;
    IF g.id IS NULL OR r.id IS NULL OR s.id IS NULL OR s.genesis_route_id IS DISTINCT FROM g.id OR s.request_id<>r.id OR s.state<>'PENDING'
       OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>g.scope_id
       -- independence: the reviewer is neither the requester nor the signer of the intent
       OR NEW.reviewer_id=r.requested_by OR NEW.reviewer_id=g.intent_actor_id
       -- exact binding and timing
       OR NEW.route_policy_digest<>g.intent_digest OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at<g.created_at
       OR pol.genesis_route_state(g.tenant_id,g.id,NEW.reviewed_at)<>'OPEN'
       -- current same-tenant authority of THIS reviewer for THIS scope (a real decision row, not a request claim)
       OR NOT EXISTS (SELECT 1 FROM iam.scope_decision a JOIN iam.membership m ON m.tenant_id=a.tenant_id AND m.id=a.membership_id
            WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.review_authority_decision_id AND a.allowed AND a.action_key='ReviewAction'
              AND a.principal_id=NEW.reviewer_id AND a.scope_id=r.scope_id AND a.decided_at<=NEW.reviewed_at
              AND m.principal_id=NEW.reviewer_id AND m.scope_id=r.scope_id AND m.valid_from<=NEW.reviewed_at
              AND (m.valid_to IS NULL OR m.valid_to>NEW.reviewed_at) AND m.state='ACTIVE') THEN
        RAISE EXCEPTION 'genesis review requires an independent, currently authorized same-tenant reviewer and exact route binding' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_genesis_review() FROM PUBLIC;
CREATE TRIGGER genesis_review_basis BEFORE INSERT ON pol.review_decision FOR EACH ROW EXECUTE FUNCTION pol.require_genesis_review();

-- The stage may only become APPROVED with a satisfied APPROVE quorum from distinct independent reviewers.
CREATE FUNCTION pol.require_genesis_stage_quorum() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
BEGIN
    IF NEW.genesis_route_id IS NOT NULL AND NEW.state='APPROVED' AND (
        (SELECT count(DISTINCT d.reviewer_id) FROM pol.review_decision d
          WHERE d.tenant_id=NEW.tenant_id AND d.stage_assignment_id=NEW.id AND d.decision='APPROVE')<NEW.required_reviewer_count
        OR EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.stage_assignment_id=NEW.id AND d.decision IN ('REJECT','RETURN'))) THEN
        RAISE EXCEPTION 'genesis stage approval requires an APPROVE quorum and no rejection' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_genesis_stage_quorum() FROM PUBLIC;
CREATE TRIGGER genesis_stage_quorum BEFORE UPDATE OF state ON pol.approval_stage_assignment FOR EACH ROW EXECUTE FUNCTION pol.require_genesis_stage_quorum();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['genesis_route','genesis_route_revocation'] LOOP
        EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON pol.%I FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON pol.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('ALTER TABLE pol.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE pol.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON pol.%I FROM PUBLIC',t);
    END LOOP;
END $$;
