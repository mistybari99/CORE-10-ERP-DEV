-- Native 157 is the immutable audit reference used by governed consumers.
-- CFG-06-ResolveScope is a transient read; its endpoint never inserts here.
CREATE TABLE iam.scope_decision (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    membership_id uuid,
    scope_id uuid NOT NULL,
    action_key text NOT NULL CHECK (action_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    allowed boolean NOT NULL,
    reason_code text NOT NULL CHECK (reason_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    policy_version_id uuid,
    decided_at timestamptz NOT NULL CHECK (isfinite(decided_at)),
    UNIQUE(tenant_id,id),
    FOREIGN KEY(tenant_id,membership_id) REFERENCES iam.membership(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX decision_principal ON iam.scope_decision(tenant_id,principal_id);
CREATE INDEX decision_membership ON iam.scope_decision(tenant_id,membership_id) WHERE membership_id IS NOT NULL;
CREATE INDEX decision_policy ON iam.scope_decision(tenant_id,policy_version_id) WHERE policy_version_id IS NOT NULL;
ALTER TABLE iam.scope_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.scope_decision FORCE ROW LEVEL SECURITY;
REVOKE ALL ON iam.scope_decision FROM PUBLIC;

-- Only the declared durable producer can publish a reusable audit identity.
-- A direct deny, transient projection or arbitrary historical UUID is not
-- proof of a separately executed, auditable governed decision. 316 cannot
-- adopt one of these until its native decision producer is integrated.
CREATE FUNCTION iam.require_scope_audit_producer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'durable native scope decision producer unavailable' USING ERRCODE='55000';
END $$;
CREATE TRIGGER require_scope_audit_producer BEFORE INSERT ON iam.scope_decision
    FOR EACH ROW EXECUTE FUNCTION iam.require_scope_audit_producer();
CREATE TRIGGER preserve_scope_decision BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.scope_decision
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
REVOKE ALL ON FUNCTION iam.require_scope_audit_producer() FROM PUBLIC;

-- CFG-06 source 150: one currently effective, direct, unqualified root DENY
-- suffices to reject an action. A conditional/delegated grant never becomes
-- unconditional through this lookup. A missing witness supplies no ALLOW.
CREATE FUNCTION iam.direct_root_deny_basis(p_subject text,p_tenant uuid,p_root uuid,p_action text)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object(
        'dispatch_id','CFG-06-ResolveScope','action_version','0.4-semantic-audit-candidate',
        'grant_schema_sha256','71b849fb2053ca279aa17c0ff2de8818ad93d8234c440765cb546de03bb00c89',
        'tenant_id',g.tenant_id,'principal_id',current.principal_id,'membership_id',current.membership_id,
        'grant',jsonb_build_object('id',g.id,'version',g.version::text,'scope_id',g.scope_id,
            'action_key',g.action_key,'effect',g.effect,'parent_grant_id',g.parent_grant_id,
            'valid_from',sas.platform_instant(g.valid_from),'valid_to',sas.platform_instant(g.valid_to)))
    FROM iam.current_root_membership(p_subject,p_tenant,p_root) AS current
    JOIN iam.authority_grant g ON (g.tenant_id,g.membership_id,g.scope_id)=(p_tenant,current.membership_id,p_root)
    WHERE current_setting('transaction_isolation') IN ('read committed','read uncommitted')
      AND g.action_key=p_action AND g.effect='DENY' AND g.parent_grant_id IS NULL AND g.amount_cap IS NULL
      AND g.revoked_at IS NULL AND isfinite(g.valid_from) AND g.valid_from<=statement_timestamp()
      AND (g.valid_to IS NULL OR (isfinite(g.valid_to) AND statement_timestamp()<g.valid_to))
    ORDER BY g.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION iam.direct_root_deny_basis(text,uuid,uuid,text) FROM PUBLIC;
