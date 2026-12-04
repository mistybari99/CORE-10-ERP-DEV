-- Selected native tables 309, 310, 316, 459, 460 (R02) and Owner amendment A/v1.
-- Structural slice only: the writer still requires qualified policy adoption,
-- current signed authority, staged review and atomic native receipts. Do not
-- weaken 006/013/018/021 to allow placeholder authority or completed receipts.
CREATE TABLE pol.action_request (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    requested_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    occurrence_id uuid,
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,id,scope_id,action_key,payload_hash),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX action_request_scope_fk ON pol.action_request(tenant_id,scope_id);
CREATE INDEX action_request_occurrence_fk ON pol.action_request(tenant_id,occurrence_id) WHERE occurrence_id IS NOT NULL;
CREATE INDEX action_request_requester_fk ON pol.action_request(requested_by);

CREATE TABLE pol.approval_stage_assignment (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    request_id uuid NOT NULL,
    stage_key text NOT NULL CHECK (stage_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    stage_order bigint NOT NULL CHECK (stage_order >= 0),
    required_reviewer_count bigint NOT NULL CHECK (required_reviewer_count > 0),
    policy_version_id uuid NOT NULL,
    state text NOT NULL CHECK (state IN ('PENDING','APPROVED','REJECTED','EXPIRED')),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,request_id,stage_key),
    UNIQUE (tenant_id,request_id,stage_order),
    UNIQUE (tenant_id,id,request_id,policy_version_id),
    FOREIGN KEY (tenant_id,request_id) REFERENCES pol.action_request(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX approval_stage_policy_fk ON pol.approval_stage_assignment(tenant_id,policy_version_id);

CREATE TABLE pol.review_intent_binding (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    request_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    intent_key text NOT NULL CHECK (intent_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    intent_version text NOT NULL CHECK (intent_version COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    target_direct_version text CHECK (target_direct_version COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    intent_payload_digest char(64) NOT NULL CHECK (intent_payload_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    subject_version_digest char(64) NOT NULL CHECK (subject_version_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    route_policy_digest char(64) NOT NULL CHECK (route_policy_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    mode text NOT NULL CHECK (mode IN ('APPLY_AFTER_REVIEW','REVIEW_ONLY')),
    valid_until timestamptz NOT NULL CHECK (isfinite(valid_until)),
    creation_receipt_id uuid NOT NULL,
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,request_id),
    UNIQUE (tenant_id,request_id,intent_payload_digest,route_policy_digest),
    FOREIGN KEY (tenant_id,request_id,scope_id,intent_key,intent_payload_digest)
        REFERENCES pol.action_request(tenant_id,id,scope_id,action_key,payload_hash) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,creation_receipt_id) REFERENCES ops.command_receipt(tenant_id,id) ON DELETE RESTRICT,
    CHECK ((mode='REVIEW_ONLY' AND target_direct_version IS NULL)
        OR (mode='APPLY_AFTER_REVIEW' AND target_direct_version IS NOT NULL)),
    CHECK (intent_key <> 'initial_owned_empire_classification' OR
        (intent_version='CR-B02-INITIAL-CLASSIFICATION-DECISION-01/A/v1' AND mode='REVIEW_ONLY'))
);
CREATE INDEX review_binding_scope_fk ON pol.review_intent_binding(tenant_id,scope_id);
CREATE INDEX review_binding_receipt_fk ON pol.review_intent_binding(tenant_id,creation_receipt_id);

-- All new decisions are staged. There are no legacy decisions to reinterpret.
-- Composite keys bind same tenant, request, stage, policy and immutable digest.
-- Current authority and the independent principal still need native proof.
CREATE TABLE pol.review_decision (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    request_id uuid NOT NULL,
    reviewer_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('APPROVE','REJECT','RETURN','ACKNOWLEDGE')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    policy_version_id uuid NOT NULL,
    stage_assignment_id uuid NOT NULL,
    review_authority_decision_id uuid NOT NULL,
    request_payload_digest char(64) NOT NULL CHECK (request_payload_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    route_policy_digest char(64) NOT NULL CHECK (route_policy_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    reviewed_at timestamptz NOT NULL CHECK (isfinite(reviewed_at)),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,request_id,version),
    UNIQUE (tenant_id,stage_assignment_id,reviewer_id),
    FOREIGN KEY (tenant_id,request_id) REFERENCES pol.action_request(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,stage_assignment_id,request_id,policy_version_id)
        REFERENCES pol.approval_stage_assignment(tenant_id,id,request_id,policy_version_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,review_authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,request_id,request_payload_digest,route_policy_digest)
        REFERENCES pol.review_intent_binding(tenant_id,request_id,intent_payload_digest,route_policy_digest) ON DELETE RESTRICT
);
CREATE INDEX review_decision_reviewer_fk ON pol.review_decision(reviewer_id);
CREATE INDEX review_decision_policy_fk ON pol.review_decision(tenant_id,policy_version_id);
CREATE INDEX review_decision_authority_fk ON pol.review_decision(tenant_id,review_authority_decision_id);

-- A/v1 is an independent native review, not a platform activation vote.
-- These checks are necessary, not sufficient: the native current authority
-- producer, qualified policy and signed vote still have to be implemented.
CREATE FUNCTION pol.require_initial_owned_review_binding() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE request_kind text;
BEGIN
    SELECT r.action_key INTO STRICT request_kind FROM pol.action_request r
      WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.request_id);
    IF request_kind='initial_owned_empire_classification' AND NOT EXISTS (
        SELECT FROM pol.action_request r
        JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(r.tenant_id,r.id)
        JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id,s.id)=(r.tenant_id,r.id,NEW.stage_assignment_id)
        JOIN iam.scope_registry root ON (root.tenant_id,root.id)=(r.tenant_id,r.scope_id)
        JOIN iam.scope_decision a ON (a.tenant_id,a.id)=(r.tenant_id,NEW.review_authority_decision_id)
        WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.request_id)
          AND root.scope_kind='TENANT' AND r.requested_by<>NEW.reviewer_id
          AND b.mode='REVIEW_ONLY' AND b.intent_version='CR-B02-INITIAL-CLASSIFICATION-DECISION-01/A/v1'
          AND s.state='PENDING' AND s.policy_version_id=NEW.policy_version_id
          AND a.allowed AND a.action_key='ReviewAction' AND a.principal_id=NEW.reviewer_id
          AND a.scope_id=r.scope_id AND a.membership_id IS NOT NULL
          AND a.decided_at<=NEW.reviewed_at AND r.created_at<=NEW.reviewed_at
          AND NEW.reviewed_at<b.valid_until
          AND NOT EXISTS (SELECT FROM pol.approval_stage_assignment prior
              WHERE (prior.tenant_id,prior.request_id)=(r.tenant_id,r.id)
                AND prior.stage_order<s.stage_order AND prior.state<>'APPROVED')
    ) THEN RAISE EXCEPTION 'initial classification requires independent exact native stage binding' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_initial_owned_review_binding() FROM PUBLIC;
CREATE TRIGGER initial_owned_review_binding BEFORE INSERT ON pol.review_decision
    FOR EACH ROW EXECUTE FUNCTION pol.require_initial_owned_review_binding();

-- Native 460 supports the original APPLY_AFTER_REVIEW rule-definition
-- lifecycle. A/v1 is REVIEW_ONLY and can never enter this consumption ledger.
CREATE TABLE pol.review_intent_consumption (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    binding_id uuid NOT NULL,
    final_review_decision_id uuid NOT NULL,
    apply_receipt_id uuid NOT NULL,
    normalized_apply_digest char(64) NOT NULL CHECK (normalized_apply_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    approved_stage_set_digest char(64) NOT NULL CHECK (approved_stage_set_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,binding_id), UNIQUE (tenant_id,apply_receipt_id),
    FOREIGN KEY (tenant_id,binding_id) REFERENCES pol.review_intent_binding(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,final_review_decision_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,apply_receipt_id) REFERENCES ops.command_receipt(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX review_consumption_decision_fk ON pol.review_intent_consumption(tenant_id,final_review_decision_id);
-- This is an integrity check, not an authorization function. It does not
-- validate the signed decision or imply that every stage is independently
-- approved. The native writer hold below remains in force.
CREATE FUNCTION pol.require_apply_consumption_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM pol.review_intent_binding b
        JOIN pol.review_decision d ON (d.tenant_id,d.request_id)=(b.tenant_id,b.request_id)
        JOIN ops.command_receipt r ON (r.tenant_id,r.id)=(b.tenant_id,NEW.apply_receipt_id)
        WHERE (b.tenant_id,b.id,d.id)=(NEW.tenant_id,NEW.binding_id,NEW.final_review_decision_id)
          AND b.mode='APPLY_AFTER_REVIEW' AND b.target_direct_version IS NOT NULL
          AND d.decision='APPROVE' AND d.request_payload_digest=b.intent_payload_digest
          AND d.route_policy_digest=b.route_policy_digest
          AND r.state='COMMITTED' AND r.action_key=b.intent_key
          AND r.scope_id=b.scope_id AND r.contract_version=b.target_direct_version
          AND r.request_ref=b.request_id AND r.committed_at < b.valid_until
    ) THEN
        RAISE EXCEPTION 'review consumption requires exact apply-after-review basis' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_apply_consumption_basis() FROM PUBLIC;
CREATE TRIGGER exact_apply_consumption_basis BEFORE INSERT ON pol.review_intent_consumption
    FOR EACH ROW EXECUTE FUNCTION pol.require_apply_consumption_basis();

-- Install exact native review relationships, without removing the current
-- proof/producer dependencies. A valid foreign key alone never grants effect.
ALTER TABLE pol.registered_definition ADD CONSTRAINT definition_native_review_fk
    FOREIGN KEY (tenant_id,approval_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT;
ALTER TABLE sas.tenant_class_history ADD CONSTRAINT class_native_review_fk
    FOREIGN KEY (tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT;

CREATE FUNCTION pol.hold_native_review_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'qualified native POL writer unavailable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION pol.hold_native_review_writer() FROM PUBLIC;
-- Every row is closed until its actual writer and transaction are reviewed.
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['action_request','approval_stage_assignment','review_intent_binding','review_decision','review_intent_consumption'] LOOP
        EXECUTE format('ALTER TABLE pol.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE pol.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON pol.%I FROM PUBLIC',t);
        EXECUTE format('CREATE TRIGGER held_native_writer BEFORE INSERT OR UPDATE ON pol.%I FOR EACH STATEMENT EXECUTE FUNCTION pol.hold_native_review_writer()',t);
        EXECUTE format('CREATE TRIGGER retain_native_review BEFORE DELETE OR TRUNCATE ON pol.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
END $$;
