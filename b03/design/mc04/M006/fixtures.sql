-- Test inputs in a disposable database. No CORE10 schemas, identities, routes or permissions.
CREATE SCHEMA fixture;
CREATE TABLE fixture.business (
    tenant uuid, id uuid, legal_entity uuid NOT NULL, scope_id uuid NOT NULL,
    active boolean NOT NULL, PRIMARY KEY (tenant,id), UNIQUE (tenant,scope_id), UNIQUE (tenant,id,scope_id)
);
-- The partition is a synthetic test parameter. Unknown membership rules must never default.
CREATE TABLE fixture.groups (
    tenant uuid, id uuid, partition_id uuid, qualified boolean NOT NULL,
    PRIMARY KEY (tenant,id), UNIQUE (tenant,id,partition_id)
);
CREATE TABLE fixture.access (
    tenant uuid, actor uuid, scope_id uuid, group_id uuid, permitted boolean NOT NULL,
    ancestor_deny boolean NOT NULL DEFAULT false, valid_to timestamptz,
    PRIMARY KEY (tenant,actor,scope_id,group_id),
    FOREIGN KEY (tenant,scope_id) REFERENCES fixture.business(tenant,scope_id),
    FOREIGN KEY (tenant,group_id) REFERENCES fixture.groups(tenant,id)
);
CREATE TABLE fixture.changes (
    tenant uuid, business_id uuid, revision bigint CHECK (revision>0), group_id uuid NOT NULL,
    partition_id uuid NOT NULL, membership_id uuid NOT NULL, op text NOT NULL CHECK (op IN ('ADD','END')),
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    actor uuid NOT NULL, scope_id uuid NOT NULL, occurrence uuid NOT NULL,
    request_key text NOT NULL, digest text NOT NULL CHECK (length(digest)=64),
    PRIMARY KEY (tenant,business_id,revision),
    UNIQUE (tenant,request_key), UNIQUE (tenant,occurrence), UNIQUE (tenant,membership_id,op),
    FOREIGN KEY (tenant,business_id,scope_id) REFERENCES fixture.business(tenant,id,scope_id),
    FOREIGN KEY (tenant,group_id,partition_id) REFERENCES fixture.groups(tenant,id,partition_id),
    FOREIGN KEY (tenant,actor,scope_id,group_id) REFERENCES fixture.access(tenant,actor,scope_id,group_id)
);
CREATE FUNCTION fixture.frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'frozen fixture history' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON fixture.changes
    FOR EACH STATEMENT EXECUTE FUNCTION fixture.frozen();
CREATE TABLE fixture.book (
    tenant uuid, business_id uuid, site uuid, legal_entity uuid NOT NULL,
    posted_units integer NOT NULL, posted_cost integer NOT NULL,
    PRIMARY KEY(tenant,site), FOREIGN KEY (tenant,business_id) REFERENCES fixture.business(tenant,id)
);
CREATE TABLE fixture.journal (entry uuid PRIMARY KEY);
