-- Selected 07E15 SAS tables 414 and 415. Only the pre-tenant OWNED_OPERATION
-- prerequisite is supported here. No activation policy or command writer is installed.
CREATE TABLE sas.activation_scope_registry (
    id uuid PRIMARY KEY,
    scope_key text NOT NULL UNIQUE CHECK (scope_key <> '' AND position('*' in scope_key) = 0),
    scope_kind text NOT NULL CHECK (scope_kind = 'PLATFORM'),
    tenant_id uuid REFERENCES sas.tenant(id) ON DELETE RESTRICT CHECK (tenant_id IS NULL),
    adapter_version_id uuid CHECK (adapter_version_id IS NULL),
    authority_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    state text NOT NULL CHECK (state IN ('ACTIVE','RETIRED'))
);

CREATE TABLE sas.platform_activation_review (
    id uuid PRIMARY KEY,
    scope_ref uuid NOT NULL REFERENCES sas.activation_scope_registry(id) ON DELETE RESTRICT,
    lane_key text NOT NULL CHECK (lane_key = 'OWNED_OPERATION'),
    transition text NOT NULL CHECK (transition = 'AUTHORIZE'),
    request_digest text NOT NULL CHECK (request_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    release_manifest_hash text NOT NULL CHECK (release_manifest_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    migration_version text NOT NULL CHECK (migration_version <> ''),
    reviewer_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('APPROVED','DENIED','REVOKED')),
    proof_manifest_digest text NOT NULL CHECK (proof_manifest_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    decided_at timestamptz NOT NULL CHECK (isfinite(decided_at)),
    expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at > decided_at),
    UNIQUE (scope_ref,lane_key,request_digest,reviewer_principal_id)
);

-- A nullable tenant in a composite FK would skip the grant lookup for PLATFORM.
-- Grant identity and scope in 016 cannot be retargeted after insertion.
CREATE FUNCTION sas.check_owned_scope_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.platform_authority_grant
                   WHERE id=NEW.authority_grant_id AND scope_kind='PLATFORM' AND tenant_id IS NULL) THEN
        RAISE EXCEPTION 'exact platform registrar grant required' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state')
       OR (OLD.state='RETIRED' AND NEW.state <> OLD.state)) THEN
        RAISE EXCEPTION 'registered scope identity or retirement is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE FUNCTION sas.check_owned_review_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.platform_authority_grant g
                   JOIN sas.activation_scope_registry s ON s.id=NEW.scope_ref
                   JOIN sas.platform_authority_grant registrar ON registrar.id=s.authority_grant_id
                   WHERE g.id=NEW.authority_grant_id AND g.principal_id=NEW.reviewer_principal_id
                     AND g.scope_kind='PLATFORM' AND g.tenant_id IS NULL
                     AND registrar.principal_id <> g.principal_id) THEN
        RAISE EXCEPTION 'independent platform review grant required' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'decision') IS DISTINCT FROM (to_jsonb(OLD)-'decision')
       OR (OLD.decision <> NEW.decision AND (NEW.decision <> 'REVOKED' OR OLD.decision <> 'APPROVED'))) THEN
        RAISE EXCEPTION 'review identity or terminal decision is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER owned_scope_grant BEFORE INSERT OR UPDATE ON sas.activation_scope_registry
    FOR EACH ROW EXECUTE FUNCTION sas.check_owned_scope_grant();
CREATE TRIGGER owned_review_grant BEFORE INSERT OR UPDATE ON sas.platform_activation_review
    FOR EACH ROW EXECUTE FUNCTION sas.check_owned_review_grant();
CREATE TRIGGER retain_owned_scope BEFORE DELETE OR TRUNCATE ON sas.activation_scope_registry
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER retain_owned_review BEFORE DELETE OR TRUNCATE ON sas.platform_activation_review
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

ALTER TABLE sas.activation_scope_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.activation_scope_registry FORCE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_activation_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_activation_review FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.activation_scope_registry,sas.platform_activation_review FROM PUBLIC;
REVOKE ALL ON FUNCTION sas.check_owned_scope_grant(),sas.check_owned_review_grant() FROM PUBLIC;

-- The server verifies the detached source signatures over these native rows.
-- This projection alone neither establishes consent nor qualifies a review.
CREATE FUNCTION sas.owned_review_basis(p_review uuid, p_scope uuid, p_scope_key text,
    p_subject text, p_registrar_cap text, p_reviewer_cap text, p_executor_cap text,
    p_owner uuid, p_platform_owner uuid, p_producer uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object(
        'scope',to_jsonb(s),
        'review',to_jsonb(r) || jsonb_build_object('decided_at',sas.platform_instant(r.decided_at),
                                                   'expires_at',sas.platform_instant(r.expires_at)),
        'registrar',sas.provisioning_authority_evidence(registrar.auth_subject,p_registrar_cap),
        'reviewer',sas.provisioning_authority_evidence(reviewer.auth_subject,p_reviewer_cap),
        'executor',sas.provisioning_authority_evidence(p_subject,p_executor_cap))
    FROM sas.platform_activation_review r
    JOIN sas.activation_scope_registry s ON s.id=r.scope_ref
    JOIN sas.platform_authority_grant grant_source ON grant_source.id=s.authority_grant_id
    JOIN iam.principal registrar ON registrar.id=grant_source.principal_id
    JOIN iam.principal reviewer ON reviewer.id=r.reviewer_principal_id
    WHERE r.id=p_review AND s.id=p_scope AND s.scope_key=p_scope_key
      AND s.scope_kind='PLATFORM' AND s.tenant_id IS NULL AND s.adapter_version_id IS NULL
      AND s.state='ACTIVE' AND r.lane_key='OWNED_OPERATION' AND r.transition='AUTHORIZE'
      AND NOT EXISTS (
          SELECT id FROM unnest(ARRAY[p_owner,p_platform_owner,p_producer]) AS expected(id)
          EXCEPT SELECT id FROM iam.principal WHERE state='ACTIVE'
      )
      AND r.decision='APPROVED' AND r.decided_at<=statement_timestamp() AND statement_timestamp()<r.expires_at
$$;
REVOKE ALL ON FUNCTION sas.owned_review_basis(uuid,uuid,text,text,text,text,text,uuid,uuid,uuid) FROM PUBLIC;
