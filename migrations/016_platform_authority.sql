-- OD-04, selected table 461. Offline restricted ceremony records, never a tenant writer.
CREATE TABLE sas.platform_root_trust_record (
    id uuid PRIMARY KEY,
    root_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    owner_authorization_digest text NOT NULL CHECK (owner_authorization_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    independent_witness_principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    ceremony_evidence_digest text NOT NULL CHECK (ceremony_evidence_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    policy_version_key text NOT NULL CHECK (length(policy_version_key)>0),
    event_kind text NOT NULL CHECK (event_kind IN ('ESTABLISH','ROTATE','REVOKE','RECOVER')),
    previous_root_record_id uuid REFERENCES sas.platform_root_trust_record(id) ON DELETE RESTRICT,
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    valid_until timestamptz CHECK (isfinite(valid_until) AND valid_until>effective_at),
    UNIQUE(policy_version_key,effective_at),
    CHECK(root_principal_id<>independent_witness_principal_id),
    CHECK((event_kind='ESTABLISH')=(previous_root_record_id IS NULL)),
    CHECK(previous_root_record_id IS DISTINCT FROM id)
);
CREATE INDEX platform_root_previous ON sas.platform_root_trust_record(previous_root_record_id);
CREATE TRIGGER retain_root_ceremony BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.platform_root_trust_record
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Table 413 retains platform and tenant-scoped records. The restricted verifier
-- consumes only complete, finite, individually attested PLATFORM grants.
CREATE TABLE sas.platform_authority_grant (
    id uuid PRIMARY KEY,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    capability_key text NOT NULL CHECK(length(capability_key)>0),
    scope_kind text NOT NULL CHECK (scope_kind IN ('PLATFORM','TENANT')),
    tenant_id uuid REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    valid_from timestamptz NOT NULL CHECK(isfinite(valid_from)),
    valid_to timestamptz CHECK (isfinite(valid_to) AND valid_to>valid_from),
    state text NOT NULL CHECK (state IN ('PROPOSED','ACTIVE','REVOKED','EXPIRED')),
    authority_evidence_digest text NOT NULL CHECK (authority_evidence_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    root_trust_record_id uuid REFERENCES sas.platform_root_trust_record(id) ON DELETE RESTRICT,
    UNIQUE(principal_id,capability_key,valid_from), UNIQUE(tenant_id,id),
    CHECK((scope_kind='PLATFORM')=(tenant_id IS NULL))
);
CREATE INDEX platform_grant_root ON sas.platform_authority_grant(root_trust_record_id);
-- Preserve historical unbound grants without promoting them. An active record
-- newly issued or promoted by this storage version must name its original root.
CREATE FUNCTION sas.guard_platform_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.state='ACTIVE' AND NEW.root_trust_record_id IS NULL THEN
        RAISE EXCEPTION 'restricted grant requires issued root' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND (to_jsonb(OLD)-'state' IS DISTINCT FROM to_jsonb(NEW)-'state'
       OR (OLD.state<>NEW.state AND NOT (OLD.state='PROPOSED' OR
            (OLD.state='ACTIVE' AND NEW.state IN ('REVOKED','EXPIRED'))))) THEN
        RAISE EXCEPTION 'restricted grant history is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER platform_grant_lifecycle BEFORE INSERT OR UPDATE ON sas.platform_authority_grant
    FOR EACH ROW EXECUTE FUNCTION sas.guard_platform_grant();
CREATE TRIGGER retain_platform_grant BEFORE DELETE OR TRUNCATE ON sas.platform_authority_grant
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE sas.platform_root_trust_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_root_trust_record FORCE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_authority_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.platform_authority_grant FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.platform_root_trust_record,sas.platform_authority_grant FROM PUBLIC;
REVOKE ALL ON FUNCTION sas.guard_platform_grant() FROM PUBLIC;

-- The private server consumes one DB snapshot. These raw facts alone attest no
-- signature, Owner mandate, independent ceremony or authority to execute.
-- Use integer microseconds on signed statements without timezone/rounding drift.
CREATE FUNCTION sas.platform_instant(value timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT trunc(extract(epoch FROM value)*1000000)::text
$$;
CREATE FUNCTION sas.provisioning_authority_evidence(subject text, capability text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    WITH caller AS (
        SELECT id FROM iam.principal WHERE auth_subject=subject AND state='ACTIVE'
    ), history AS (
        SELECT r.*, p.state='ACTIVE' AS root_active,w.state='ACTIVE' AS witness_active
        FROM sas.platform_root_trust_record r
        JOIN iam.principal p ON p.id=r.root_principal_id
        JOIN iam.principal w ON w.id=r.independent_witness_principal_id
        WHERE r.effective_at<=statement_timestamp()
    ), head AS (
        SELECT id FROM history ORDER BY effective_at DESC,id DESC LIMIT 1
    ), grants AS (
        SELECT g.* FROM caller c JOIN sas.platform_authority_grant g ON g.principal_id=c.id
        JOIN head h ON h.id=g.root_trust_record_id
        WHERE g.capability_key=capability AND g.scope_kind='PLATFORM' AND g.tenant_id IS NULL AND g.state='ACTIVE'
          AND g.valid_from<=statement_timestamp() AND statement_timestamp()<g.valid_to
    )
    SELECT jsonb_build_object('actor_id',c.id,'observed_at',sas.platform_instant(statement_timestamp()),
      'history',coalesce((SELECT jsonb_agg(jsonb_build_object(
         'record',jsonb_build_object('id',h.id,'root_principal_id',h.root_principal_id,
          'independent_witness_principal_id',h.independent_witness_principal_id,'policy_version_key',h.policy_version_key,
          'event_kind',h.event_kind,'previous_root_record_id',h.previous_root_record_id,
          'effective_at',sas.platform_instant(h.effective_at),'valid_until',sas.platform_instant(h.valid_until)),
         'owner_authorization_digest',h.owner_authorization_digest,'ceremony_evidence_digest',h.ceremony_evidence_digest,
         'root_active',h.root_active,'witness_active',h.witness_active) ORDER BY h.effective_at,h.id) FROM history h),'[]'::jsonb),
      'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('record',to_jsonb(g)-'authority_evidence_digest'
          ||jsonb_build_object('valid_from',sas.platform_instant(g.valid_from),'valid_to',sas.platform_instant(g.valid_to)),
          'authority_evidence_digest',g.authority_evidence_digest)) FROM grants g),'[]'::jsonb))
    FROM caller c
$$;
REVOKE ALL ON FUNCTION sas.platform_instant(timestamptz),sas.provisioning_authority_evidence(text,text) FROM PUBLIC;
