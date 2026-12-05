-- R02 native tables 368,381,384; 07E19 exact source modes and intervals.
-- These are the missing physical dependencies of atomic ProvisionTenant.
-- No subscription, entitlement or paid lane writer is admitted by this migration.
CREATE TABLE sas.platform_subscription (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    plan_version_id uuid NOT NULL REFERENCES sas.plan_version(id) ON DELETE RESTRICT,
    term_start timestamptz NOT NULL CHECK (isfinite(term_start)),
    term_end timestamptz NOT NULL CHECK (isfinite(term_end) AND term_end>term_start),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE(tenant_id,id)
);
CREATE INDEX platform_subscription_plan_fk ON sas.platform_subscription(plan_version_id);
CREATE TABLE sas.subscription_term_history (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    subscription_id uuid NOT NULL,
    plan_version_id uuid NOT NULL REFERENCES sas.plan_version(id) ON DELETE RESTRICT,
    term_start timestamptz NOT NULL CHECK (isfinite(term_start)),
    term_end timestamptz NOT NULL CHECK (isfinite(term_end) AND term_end>term_start),
    state text NOT NULL CHECK (state IN ('PROPOSED','ACTIVE','SUSPENDED','CANCELLED','EXPIRED')),
    terms_hash text NOT NULL CHECK (terms_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    review_id uuid NOT NULL,
    UNIQUE(tenant_id,id), UNIQUE(tenant_id,subscription_id,term_start),
    UNIQUE(tenant_id,id,plan_version_id),
    FOREIGN KEY(tenant_id,subscription_id) REFERENCES sas.platform_subscription(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
        iam.tenant_identity_range(subscription_id,subscription_id,'[]') WITH &&,
        tstzrange(term_start,term_end,'[)') WITH &&) WHERE (state='ACTIVE')
);
CREATE INDEX term_history_plan_fk ON sas.subscription_term_history(plan_version_id);
CREATE INDEX term_history_review_fk ON sas.subscription_term_history(tenant_id,review_id);
CREATE TYPE sas.entitlement_key_range AS RANGE(subtype=text,collation="C");
CREATE TABLE sas.entitlement (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    plan_version_id uuid REFERENCES sas.plan_version(id) ON DELETE RESTRICT,
    capability_key text NOT NULL CHECK (capability_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    valid_from timestamptz NOT NULL CHECK (isfinite(valid_from)),
    valid_to timestamptz CHECK (isfinite(valid_to) AND valid_to>valid_from),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    entitlement_source text NOT NULL CHECK(entitlement_source IN ('OWNED_FULL','PLAN','APPROVED_OVERRIDE')),
    scope_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason)>0),
    owned_membership_id uuid,
    subscription_term_history_id uuid,
    override_review_id uuid,
    UNIQUE(tenant_id,id), UNIQUE(tenant_id,scope_id,capability_key,entitlement_source,valid_from),
    FOREIGN KEY(tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(tenant_id,owned_membership_id) REFERENCES sas.owned_portfolio_membership(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(tenant_id,subscription_term_history_id,plan_version_id)
        REFERENCES sas.subscription_term_history(tenant_id,id,plan_version_id) ON DELETE RESTRICT,
    FOREIGN KEY(tenant_id,override_review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    CONSTRAINT entitlement_source_exact CHECK (
      (entitlement_source='OWNED_FULL' AND owned_membership_id IS NOT NULL AND plan_version_id IS NULL
       AND subscription_term_history_id IS NULL AND override_review_id IS NULL)
      OR (entitlement_source='PLAN' AND plan_version_id IS NOT NULL AND subscription_term_history_id IS NOT NULL
       AND owned_membership_id IS NULL AND override_review_id IS NULL)
      OR (entitlement_source='APPROVED_OVERRIDE' AND override_review_id IS NOT NULL AND owned_membership_id IS NULL
       AND plan_version_id IS NULL AND subscription_term_history_id IS NULL)),
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
       iam.tenant_identity_range(scope_id,scope_id,'[]') WITH &&,
       sas.entitlement_key_range(capability_key,capability_key,'[]') WITH &&,
       sas.entitlement_key_range(entitlement_source,entitlement_source,'[]') WITH &&,
       tstzrange(valid_from,valid_to,'[)') WITH &&)
);
CREATE INDEX entitlement_plan_fk ON sas.entitlement(tenant_id,plan_version_id) WHERE plan_version_id IS NOT NULL;
CREATE INDEX entitlement_membership_fk ON sas.entitlement(tenant_id,owned_membership_id) WHERE owned_membership_id IS NOT NULL;
CREATE INDEX entitlement_term_fk ON sas.entitlement(tenant_id,subscription_term_history_id,plan_version_id) WHERE subscription_term_history_id IS NOT NULL;
CREATE INDEX entitlement_override_fk ON sas.entitlement(tenant_id,override_review_id) WHERE override_review_id IS NOT NULL;
REVOKE ALL ON TYPE sas.entitlement_key_range FROM PUBLIC;
-- This hold is removed only with the exact original writer and proven
-- classification, source interval, activation, current actor and atomic receipt.
CREATE FUNCTION sas.hold_entitlement_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'qualified native entitlement writer unavailable' USING ERRCODE='55000'; END;
$$;
REVOKE ALL ON FUNCTION sas.hold_entitlement_writer() FROM PUBLIC;
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['platform_subscription','subscription_term_history','entitlement'] LOOP
        EXECUTE format('ALTER TABLE sas.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE sas.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON sas.%I FROM PUBLIC',t);
        EXECUTE format('CREATE TRIGGER held_entitlement_writer BEFORE INSERT OR UPDATE ON sas.%I FOR EACH STATEMENT EXECUTE FUNCTION sas.hold_entitlement_writer()',t);
        EXECUTE format('CREATE TRIGGER retain_entitlement_history BEFORE DELETE OR TRUNCATE ON sas.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
END $$;
