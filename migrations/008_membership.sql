-- B02, selected iam.membership base definition. The scope target is tenant-qualified.
CREATE TABLE iam.membership (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    principal_id uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    valid_from timestamptz NOT NULL,
    valid_to timestamptz,
    state text NOT NULL CHECK (char_length(state) BETWEEN 1 AND 160 AND state ~ '^[A-Za-z0-9_.:/-]+$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, principal_id, scope_id, valid_from),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry (tenant_id, id) ON DELETE RESTRICT,
    CHECK (valid_to IS NULL OR valid_to > valid_from)
);

-- The unique effective-start index above also supports (tenant_id, principal_id) lookups.
CREATE INDEX membership_scope_fk ON iam.membership (tenant_id, scope_id);
ALTER TABLE iam.membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.membership FORCE ROW LEVEL SECURITY;
REVOKE ALL ON iam.membership FROM PUBLIC;

-- The caller supplies an externally verified subject. This projection establishes
-- membership only; an action still requires its distinct authorization decision.
CREATE FUNCTION iam.current_root_membership(p_verified_subject text, p_tenant_id uuid, p_scope_id uuid)
RETURNS TABLE (principal_id uuid, membership_id uuid)
LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
    SELECT candidate.principal_id, candidate.id
    FROM (
        SELECT m.principal_id, m.id, m.state, count(*) OVER () AS current_count
        FROM iam.membership AS m
        JOIN iam.principal AS principal ON principal.id = m.principal_id
        JOIN sas.tenant AS tenant ON tenant.id = m.tenant_id
        JOIN iam.scope_registry AS scope ON (scope.tenant_id, scope.id) = (m.tenant_id, m.scope_id)
        WHERE principal.auth_subject = p_verified_subject AND principal.state = 'ACTIVE'
          AND m.tenant_id = p_tenant_id AND tenant.state = 'ACTIVE'
          AND m.scope_id = p_scope_id AND scope.scope_kind = 'TENANT'
          AND scope.valid_from <= statement_timestamp()
          AND (scope.valid_to IS NULL OR statement_timestamp() < scope.valid_to)
          AND m.valid_from <= statement_timestamp()
          AND (m.valid_to IS NULL OR statement_timestamp() < m.valid_to)
    ) AS candidate
    -- Count before filtering by state: an overlapping revocation is ambiguous too.
    WHERE candidate.current_count = 1 AND candidate.state = 'ACTIVE'
$function$;
REVOKE ALL ON FUNCTION iam.current_root_membership(text, uuid, uuid) FROM PUBLIC;
