-- Selected pro.profile_version is a private platform fact with no relational
-- FK of its own. Its definition is typed evidence input, never pack activation.
CREATE SCHEMA pro;
REVOKE ALL ON SCHEMA pro FROM PUBLIC;

CREATE FUNCTION pro.valid_profile_definition(profile_key text, definition jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
AS $function$
DECLARE
    envelope_keys CONSTANT text[] := ARRAY['family','schema_version','artifact_hash','effective_from','parameters'];
    parameter_keys CONSTANT text[] := ARRAY['profile_key','required_methods','conditional_methods','excluded_methods','pack_version_ids','proof_id'];
    params jsonb := definition->'parameters';
    field text;
    items jsonb;
    kind text;
BEGIN
    IF jsonb_typeof(definition) <> 'object' OR NOT definition ?& envelope_keys
       OR definition - envelope_keys <> '{}' OR definition->'family' <> '"PROFILE"'
       OR jsonb_typeof(definition->'artifact_hash') <> 'string'
       OR (definition->>'artifact_hash') COLLATE "C" !~ '^[0-9a-f]{64}$'
       OR jsonb_typeof(params) <> 'object' OR NOT params ?& parameter_keys OR params - parameter_keys <> '{}'
       OR params->'profile_key' <> to_jsonb(profile_key) THEN
        RETURN false;
    END IF;
    IF NOT int.valid_event_fact(jsonb_build_object('key','schema_version','kind','KEY','value',definition->'schema_version'))
       OR NOT int.valid_event_fact(jsonb_build_object('key','effective_from','kind','DATETIME','value',definition->'effective_from'))
       OR NOT int.valid_event_fact(jsonb_build_object('key','proof_id','kind','ID','value',params->'proof_id')) THEN
        RETURN false;
    END IF;
    FOREACH field IN ARRAY ARRAY['required_methods','conditional_methods','excluded_methods','pack_version_ids'] LOOP
        items := params->field;
        IF jsonb_typeof(items) <> 'array' OR jsonb_array_length(items) > 1000 THEN RETURN false; END IF;
        kind := CASE WHEN field='pack_version_ids' THEN 'ID' ELSE 'TEXT' END;
        IF EXISTS (SELECT FROM jsonb_array_elements(items) AS entry(value) GROUP BY value
                   HAVING count(*) > 1 OR NOT int.valid_event_fact(jsonb_build_object('key',field,'kind',kind,'value',value))) THEN
            RETURN false;
        END IF;
    END LOOP;
    RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION pro.valid_profile_definition(text,jsonb) FROM PUBLIC;

CREATE TABLE pro.profile_version (
    id uuid PRIMARY KEY,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    profile_key text NOT NULL CHECK (profile_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    definition jsonb NOT NULL CHECK (pro.valid_profile_definition(profile_key,definition) IS TRUE),
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (profile_key,version)
);
CREATE TRIGGER profile_version_immutable BEFORE UPDATE ON pro.profile_version
FOR EACH ROW WHEN (
    (OLD.id,OLD.version,OLD.created_at,OLD.profile_key,OLD.definition)
    IS DISTINCT FROM (NEW.id,NEW.version,NEW.created_at,NEW.profile_key,NEW.definition)
) EXECUTE FUNCTION iam.reject_subject_reassignment();

-- A referenced release cannot be recreated under its former ID, even if its
-- only durable consumer so far is an evidence bundle outside the FK graph.
CREATE TRIGGER profile_version_retained BEFORE DELETE ON pro.profile_version
FOR EACH ROW EXECUTE FUNCTION iam.reject_subject_reassignment();

CREATE TABLE org.business (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 4000),
    profile_version_id uuid NOT NULL REFERENCES pro.profile_version (id) ON DELETE RESTRICT,
    state text NOT NULL CHECK (state COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    setup_key text NOT NULL CHECK (setup_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,setup_key)
);
CREATE INDEX business_profile_version ON org.business (tenant_id,profile_version_id);
CREATE TRIGGER business_identity_immutable BEFORE UPDATE ON org.business
FOR EACH ROW WHEN (
    (OLD.id,OLD.tenant_id,OLD.setup_key,OLD.profile_version_id)
    IS DISTINCT FROM (NEW.id,NEW.tenant_id,NEW.setup_key,NEW.profile_version_id)
)
EXECUTE FUNCTION iam.reject_subject_reassignment();

CREATE TABLE org.business_entity (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    business_id uuid NOT NULL,
    entity_id uuid NOT NULL,
    valid_from timestamptz NOT NULL,
    valid_to timestamptz,
    association_period tstzrange GENERATED ALWAYS AS (tstzrange(valid_from,valid_to,'[)')) STORED,
    CHECK (valid_to IS NULL OR valid_to > valid_from),
    FOREIGN KEY (tenant_id,business_id) REFERENCES org.business (tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,entity_id) REFERENCES org.legal_entity (tenant_id,id) ON DELETE RESTRICT,
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,business_id,valid_from),
    UNIQUE (tenant_id,business_id,entity_id,association_period),
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
                        iam.tenant_identity_range(business_id,business_id,'[]') WITH &&,
                        association_period WITH &&)
);
CREATE INDEX business_entity_lookup ON org.business_entity (tenant_id,entity_id);
CREATE TRIGGER business_association_identity_immutable BEFORE UPDATE ON org.business_entity
FOR EACH ROW WHEN (
    (OLD.id,OLD.tenant_id,OLD.business_id,OLD.entity_id,OLD.valid_from)
    IS DISTINCT FROM (NEW.id,NEW.tenant_id,NEW.business_id,NEW.entity_id,NEW.valid_from)
) EXECUTE FUNCTION iam.reject_subject_reassignment();

ALTER TABLE pro.profile_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE pro.profile_version FORCE ROW LEVEL SECURITY;
ALTER TABLE org.business ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.business FORCE ROW LEVEL SECURITY;
ALTER TABLE org.business_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.business_entity FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pro.profile_version, org.business, org.business_entity FROM PUBLIC;

-- PostgreSQL 17 has no temporal FK. Carry the server-resolved association's
-- period in the reference, so FK locks, range containment and cascading period
-- changes enforce both sides under concurrency and during restore.
ALTER TABLE iam.scope_registry
    DROP CONSTRAINT tenant_or_entity_shape,
    DROP CONSTRAINT scope_registry_business_id_check,
    ADD COLUMN business_association_period tstzrange,
    ADD CONSTRAINT tenant_entity_business_shape CHECK (
        (scope_kind='TENANT' AND entity_id IS NULL AND business_id IS NULL)
        OR (scope_kind='ENTITY' AND entity_id IS NOT NULL AND business_id IS NULL)
        OR (scope_kind='BUSINESS' AND entity_id IS NOT NULL AND business_id IS NOT NULL)
    ),
    ADD CONSTRAINT business_scope_coverage CHECK (
        (scope_kind<>'BUSINESS' AND business_association_period IS NULL)
        OR (scope_kind='BUSINESS' AND business_association_period IS NOT NULL
            AND tstzrange(valid_from,valid_to,'[)') <@ business_association_period)
    ),
    ADD CONSTRAINT scope_business_fk FOREIGN KEY (tenant_id,business_id)
        REFERENCES org.business (tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT scope_association_fk FOREIGN KEY (tenant_id,business_id,entity_id,business_association_period)
        REFERENCES org.business_entity (tenant_id,business_id,entity_id,association_period)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    ADD CONSTRAINT business_scope_no_overlap
        EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&,
                            iam.tenant_identity_range(business_id,business_id,'[]') WITH &&,
                            tstzrange(valid_from,valid_to,'[)') WITH &&)
        WHERE (scope_kind='BUSINESS');

CREATE FUNCTION org.resolve_business_association_period() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $function$
BEGIN
    SELECT association_period INTO NEW.business_association_period
    FROM org.business_entity
    WHERE tenant_id=NEW.tenant_id AND business_id=NEW.business_id AND entity_id=NEW.entity_id
      AND tstzrange(NEW.valid_from,NEW.valid_to,'[)') <@ association_period;
    RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION org.resolve_business_association_period() FROM PUBLIC;
CREATE TRIGGER business_scope_bind_period
BEFORE INSERT OR UPDATE OF valid_from,valid_to ON iam.scope_registry
FOR EACH ROW WHEN (NEW.scope_kind='BUSINESS') EXECUTE FUNCTION org.resolve_business_association_period();

-- This active-scope projection resolves geometry only. Profile applicability,
-- actor authority, entitlement and command admission require separate evidence.
CREATE FUNCTION org.current_business_scope(p_tenant_id uuid,p_entity_id uuid,p_business_id uuid) RETURNS uuid
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path = pg_catalog
AS $function$
    SELECT scope.id
    FROM iam.scope_registry AS scope
    JOIN org.business AS business ON (business.tenant_id,business.id)=(scope.tenant_id,scope.business_id)
    WHERE scope.scope_kind='BUSINESS' AND scope.tenant_id=p_tenant_id
      AND scope.entity_id=p_entity_id AND scope.business_id=p_business_id AND business.state='ACTIVE'
      AND scope.valid_from <= statement_timestamp() AND (scope.valid_to IS NULL OR statement_timestamp() < scope.valid_to)
      AND org.current_entity_scope(p_tenant_id,p_entity_id) IS NOT NULL
      AND EXISTS (SELECT FROM iam.scope_registry AS root WHERE root.scope_kind='TENANT' AND root.tenant_id=p_tenant_id
                  AND root.valid_from <= statement_timestamp() AND (root.valid_to IS NULL OR statement_timestamp() < root.valid_to))
$function$;
REVOKE ALL ON FUNCTION org.current_business_scope(uuid,uuid,uuid) FROM PUBLIC;
