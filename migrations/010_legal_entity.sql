-- B02 / OD-03. Registration references here are the canonical values produced
-- by the verified jurisdiction workflow. Unknown registration remains NULL.
CREATE SCHEMA org;
REVOKE ALL ON SCHEMA org FROM PUBLIC;

CREATE TABLE org.legal_entity (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    legal_name text NOT NULL CHECK (char_length(legal_name) BETWEEN 1 AND 4000),
    registration_ref text CHECK (char_length(registration_ref) BETWEEN 1 AND 4000),
    base_currency char(3) NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$'),
    state text NOT NULL CHECK (state ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    setup_key text NOT NULL CHECK (setup_key ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    jurisdiction_key text NOT NULL CHECK (jurisdiction_key ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    effective_from timestamptz NOT NULL,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, setup_key)
);
CREATE UNIQUE INDEX legal_entity_registration ON org.legal_entity
    (tenant_id, jurisdiction_key, registration_ref) WHERE registration_ref IS NOT NULL;
ALTER TABLE org.legal_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.legal_entity FORCE ROW LEVEL SECURITY;
REVOKE ALL ON org.legal_entity FROM PUBLIC;

-- Replace only B01's temporary TENANT-only restrictions. Its interval and
-- lower-dimension checks, root exclusion and existing scope identifiers survive.
ALTER TABLE iam.scope_registry
    DROP CONSTRAINT scope_registry_scope_kind_check1,
    DROP CONSTRAINT scope_registry_entity_id_check,
    ADD CONSTRAINT tenant_or_entity_shape CHECK (
        (scope_kind = 'TENANT' AND entity_id IS NULL)
        OR (scope_kind = 'ENTITY' AND entity_id IS NOT NULL)
    ),
    ADD CONSTRAINT scope_entity_fk FOREIGN KEY (tenant_id, entity_id)
        REFERENCES org.legal_entity (tenant_id, id) ON DELETE RESTRICT;

-- Match only this tenant and entity. Adjacent effective intervals are valid.
ALTER TABLE iam.scope_registry ADD CONSTRAINT entity_scope_no_overlap
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id, tenant_id, '[]') WITH &&,
                        iam.tenant_identity_range(entity_id, entity_id, '[]') WITH &&,
                        tstzrange(valid_from, valid_to, '[)') WITH &&)
    WHERE (scope_kind = 'ENTITY');

-- Historical receipt, membership and grant FKs name (tenant_id, scope_id).
-- A different dimension chain requires a fresh scope ID. Effective intervals
-- may still close normally. An entity keeps its issued ID and setup replay key.
CREATE FUNCTION iam.reject_subject_reassignment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $function$
BEGIN
    RAISE EXCEPTION 'Cannot reassign the identity of an existing %.% row', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'check_violation';
END;
$function$;
REVOKE ALL ON FUNCTION iam.reject_subject_reassignment() FROM PUBLIC;

CREATE TRIGGER scope_identity_immutable BEFORE UPDATE ON iam.scope_registry
FOR EACH ROW WHEN (
    (OLD.id, OLD.tenant_id, OLD.scope_kind, OLD.entity_id, OLD.business_id, OLD.site_id, OLD.location_id)
    IS DISTINCT FROM
    (NEW.id, NEW.tenant_id, NEW.scope_kind, NEW.entity_id, NEW.business_id, NEW.site_id, NEW.location_id)
) EXECUTE FUNCTION iam.reject_subject_reassignment();

CREATE TRIGGER legal_entity_identity_immutable BEFORE UPDATE ON org.legal_entity
FOR EACH ROW WHEN (
    (OLD.id, OLD.tenant_id, OLD.setup_key) IS DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.setup_key)
) EXECUTE FUNCTION iam.reject_subject_reassignment();

-- Lookup for a caller that separately verifies membership and authority. This
-- checks both effective dates; a scheduled or inactive entity is unavailable.
CREATE FUNCTION org.current_entity_scope(p_tenant_id uuid, p_entity_id uuid) RETURNS uuid
LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
    SELECT scope.id
    FROM iam.scope_registry AS scope
    JOIN org.legal_entity AS entity ON (entity.tenant_id, entity.id) = (scope.tenant_id, scope.entity_id)
    JOIN sas.tenant AS tenant ON tenant.id = entity.tenant_id
    WHERE scope.tenant_id = p_tenant_id AND scope.entity_id = p_entity_id
      AND scope.scope_kind = 'ENTITY' AND tenant.state = 'ACTIVE' AND entity.state = 'ACTIVE'
      AND entity.effective_from <= statement_timestamp()
      AND scope.valid_from <= statement_timestamp()
      AND (scope.valid_to IS NULL OR statement_timestamp() < scope.valid_to)
$function$;
REVOKE ALL ON FUNCTION org.current_entity_scope(uuid, uuid) FROM PUBLIC;
