-- Table 367 /07E15 and final 19_EFFECTIVE_CONSUMER_BINDINGS#/FT09. Historical
-- scope_ref/review_id retain their own identity; they never supply E15 approvals.
CREATE TABLE sas.activation_policy_version (
    id uuid PRIMARY KEY,
    policy_key text NOT NULL CHECK (length(policy_key)>0),
    revision bigint NOT NULL CHECK (revision>=0),
    lane_key text NOT NULL CHECK (lane_key IN ('OWNED_OPERATION','INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING',
                           'PUBLIC_CHANNEL','PROVIDER','PAID_INFRA','IMG_BRIDGE')),
    state text NOT NULL CHECK (state IN ('DISABLED','DRY_CERTIFIED','AUTHORIZED','ACTIVE','SUSPENDED')),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    effective_to timestamptz CHECK (isfinite(effective_to) AND effective_to>effective_from),
    review_id uuid NOT NULL,
    release_manifest_hash text NOT NULL CHECK(release_manifest_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    scope_ref uuid,
    registered_scope_id uuid REFERENCES sas.activation_scope_registry(id) ON DELETE RESTRICT,
    platform_review_id uuid,
    migration_version text CHECK (length(migration_version)>0),
    UNIQUE(policy_key,revision),
    CHECK (num_nonnulls(registered_scope_id,platform_review_id,migration_version) IN (0,3))
);
-- Bind the full native E15 review basis, not just the review UUID or its historical alias.
ALTER TABLE sas.platform_activation_review ADD UNIQUE(id,scope_ref,lane_key,release_manifest_hash,migration_version);
ALTER TABLE sas.activation_policy_version ADD CONSTRAINT activation_policy_review_basis
    FOREIGN KEY(platform_review_id,registered_scope_id,lane_key,release_manifest_hash,migration_version)
    REFERENCES sas.platform_activation_review(id,scope_ref,lane_key,release_manifest_hash,migration_version) ON DELETE RESTRICT;
CREATE TYPE sas.activation_lane_key_range AS RANGE (subtype=text, collation="C");
ALTER TABLE sas.activation_policy_version ADD CONSTRAINT one_effective_registered_lane
    EXCLUDE USING gist (sas.activation_lane_key_range(lane_key,lane_key,'[]') WITH &&,
           iam.tenant_identity_range(registered_scope_id,registered_scope_id,'[]') WITH &&,
           tstzrange(effective_from,effective_to,'[)') WITH &&)
    WHERE(registered_scope_id IS NOT NULL);
ALTER TABLE sas.activation_policy_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.activation_policy_version FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.activation_policy_version FROM PUBLIC;
CREATE FUNCTION sas.hold_lane_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    -- No native publication via direct, nested, replay, adopt or apply.
    RAISE EXCEPTION 'TransitionActivationLane has no admitted executable producer' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION sas.hold_lane_transition() FROM PUBLIC;
CREATE TRIGGER held_lane_transition BEFORE INSERT ON sas.activation_policy_version
    FOR EACH STATEMENT EXECUTE FUNCTION sas.hold_lane_transition();
CREATE TRIGGER preserve_activation_policy_history BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.activation_policy_version
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Replace 019's temporary missing-parent guard; its independent source snapshot
-- and producer checks continue to protect actual configuration decisions.
ALTER TABLE sas.platform_configuration_source_member
    ADD CONSTRAINT config_member_activation_policy_fk FOREIGN KEY(sas_activation_policy_version_id)
        REFERENCES sas.activation_policy_version(id) ON DELETE RESTRICT,
    DROP CONSTRAINT config_member_activation_policy_dependency;

-- This lookup supplies evidence for the FT09 held-status display only. The
-- server must verify both exact grants under a current independently pinned
-- ceremony. No scope or identity leaves SQL through public grants.
CREATE FUNCTION sas.held_lane_read_basis(p_subject text,p_scope uuid,p_reader_cap text,p_registrar_cap text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('scope_id',s.id,'registrar_grant_id',s.authority_grant_id,
        'reader',sas.provisioning_authority_evidence(p_subject,p_reader_cap),
        'registrar',sas.provisioning_authority_evidence(registrar.auth_subject,p_registrar_cap))
    FROM sas.activation_scope_registry s
    JOIN sas.platform_authority_grant grant_source ON grant_source.id=s.authority_grant_id
    JOIN iam.principal registrar ON registrar.id=grant_source.principal_id AND registrar.state='ACTIVE'
    WHERE s.id=p_scope AND s.state='ACTIVE' AND s.scope_kind='PLATFORM'
      AND s.tenant_id IS NULL AND s.adapter_version_id IS NULL
$$;
REVOKE ALL ON FUNCTION sas.held_lane_read_basis(text,uuid,text,text) FROM PUBLIC;
