-- B02 /tables/151/definition (E9); S05C-0006 requires actual revoker provenance.
-- The composite FKs keep the observation and the specific revoked grant stable
-- for as long as any revision refers to them, including across concurrent edits.
ALTER TABLE ops.occurrence ADD CONSTRAINT occurrence_revision_evidence_key
    UNIQUE (tenant_id,id,actor_id,occurred_at,payload_hash,origin_namespace,origin_id);
ALTER TABLE iam.authority_grant ADD CONSTRAINT grant_revision_evidence_key
    UNIQUE (tenant_id,scope_id,id,revoked_at);

CREATE TABLE iam.authority_revision (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    epoch bigint NOT NULL CHECK (epoch > 0),
    revoked_grant_id uuid,
    occurred_at timestamptz NOT NULL,
    occurrence_id uuid NOT NULL,
    change_kind text NOT NULL CHECK (change_kind IN ('GRANT','REVOKE','DELEGATE','EXPIRE','RESTRICT')),
    actor_id uuid NOT NULL,
    occurrence_hash char(64) NOT NULL,
    origin_namespace text NOT NULL,
    origin_id text NOT NULL,
    grant_revoked_at timestamptz,
    UNIQUE (tenant_id,id),
    CONSTRAINT authority_revision_epoch_key UNIQUE (tenant_id,scope_id,epoch),
    UNIQUE (tenant_id,scope_id,occurrence_id),
    CHECK (change_kind <> 'REVOKE' OR revoked_grant_id IS NOT NULL),
    CHECK ((revoked_grant_id IS NULL) = (grant_revoked_at IS NULL)),
    FOREIGN KEY (tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,occurrence_id,actor_id,occurred_at,occurrence_hash,origin_namespace,origin_id)
        REFERENCES ops.occurrence(tenant_id,id,actor_id,occurred_at,payload_hash,origin_namespace,origin_id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,scope_id,revoked_grant_id,grant_revoked_at)
        REFERENCES iam.authority_grant(tenant_id,scope_id,id,revoked_at) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX authority_revision_one_revocation ON iam.authority_revision (tenant_id,revoked_grant_id)
    WHERE change_kind='REVOKE';
CREATE INDEX authority_revision_occurrence ON iam.authority_revision (tenant_id,occurrence_id);
ALTER TABLE iam.authority_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.authority_revision FORCE ROW LEVEL SECURITY;
REVOKE ALL ON iam.authority_revision FROM PUBLIC;

CREATE FUNCTION iam.derive_authority_revision() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $function$
BEGIN
    -- The scope row exists even before its first revision. Lock it until commit.
    -- Consequential writers must validate against the same relevant scope locks.
    PERFORM 1 FROM iam.scope_registry WHERE tenant_id=NEW.tenant_id AND id=NEW.scope_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'authority revision scope missing' USING ERRCODE='23503';
    END IF;
    SELECT coalesce(max(r.epoch),0)+1 INTO NEW.epoch FROM iam.authority_revision AS r
        WHERE r.tenant_id=NEW.tenant_id AND r.scope_id=NEW.scope_id;
    NEW.id:=gen_random_uuid();
    SELECT actor_id,occurred_at,payload_hash,origin_namespace,origin_id
        INTO NEW.actor_id,NEW.occurred_at,NEW.occurrence_hash,NEW.origin_namespace,NEW.origin_id
        FROM ops.occurrence WHERE tenant_id=NEW.tenant_id AND id=NEW.occurrence_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'authority revision occurrence missing' USING ERRCODE='23503';
    END IF;
    NEW.grant_revoked_at:=NULL;
    IF NEW.revoked_grant_id IS NOT NULL THEN
        SELECT revoked_at INTO NEW.grant_revoked_at FROM iam.authority_grant
            WHERE tenant_id=NEW.tenant_id AND scope_id=NEW.scope_id AND id=NEW.revoked_grant_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'revoked grant outside scope' USING ERRCODE='23503';
        END IF;
        IF NEW.grant_revoked_at IS NULL THEN
            RAISE EXCEPTION 'grant has no recorded revocation' USING ERRCODE='23514';
        END IF;
    END IF;
    IF NEW.change_kind='REVOKE' THEN
        IF NEW.revoked_grant_id IS NULL THEN
            RAISE EXCEPTION 'revocation requires its grant' USING ERRCODE='23514';
        END IF;
        -- Migration 006 cannot persist a COMMITTED native RevokeAuthority
        -- receipt. Neither an intake occurrence nor an observed revoked_at
        -- proves that this actor committed that transition. Lift this only
        -- with the atomic native writer and its tested exact receipt binding.
        RAISE EXCEPTION 'native RevokeAuthority commit unavailable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION iam.derive_authority_revision() FROM PUBLIC;
CREATE TRIGGER derive_authority_revision BEFORE INSERT ON iam.authority_revision
    FOR EACH ROW EXECUTE FUNCTION iam.derive_authority_revision();
CREATE TRIGGER preserve_authority_revision BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.authority_revision
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- The native writer calls this private primitive in the same transaction as its
-- already-authorized change. A revision is audit evidence, never a permission.
CREATE FUNCTION iam.record_authority_revision(p_tenant uuid,p_scope uuid,p_occurrence uuid,
                                             p_kind text,p_revoked_grant uuid)
RETURNS iam.authority_revision
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $function$
DECLARE
    recorded iam.authority_revision;
    failed_constraint text;
BEGIN
    INSERT INTO iam.authority_revision (tenant_id,scope_id,occurrence_id,change_kind,revoked_grant_id)
    VALUES (p_tenant,p_scope,p_occurrence,p_kind,p_revoked_grant)
    ON CONFLICT (tenant_id,scope_id,occurrence_id) DO NOTHING RETURNING * INTO recorded;
    IF FOUND THEN RETURN recorded; END IF;

    SELECT r.* INTO STRICT recorded FROM iam.authority_revision AS r
        WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.occurrence_id=p_occurrence;
    IF (recorded.change_kind,recorded.revoked_grant_id) IS DISTINCT FROM (p_kind,p_revoked_grant) THEN
        RAISE EXCEPTION 'authority revision occurrence conflict' USING ERRCODE='23514';
    END IF;
    RETURN recorded;
EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS failed_constraint=CONSTRAINT_NAME;
    IF failed_constraint='authority_revision_epoch_key' THEN
        -- A fixed transaction snapshot can predate another committed scope epoch.
        RAISE EXCEPTION 'retry authority revision transaction' USING ERRCODE='40001';
    END IF;
    RAISE;
END $function$;
REVOKE ALL ON FUNCTION iam.record_authority_revision(uuid,uuid,uuid,text,uuid) FROM PUBLIC;
