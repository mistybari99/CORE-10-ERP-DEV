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

-- A CAPTURED occurrence or revoked_at flag cannot prove the actor, scope and
-- exact native mutation for any authority change kind. Migration 006 also
-- excludes COMMITTED receipts. A future migration must bind the selected native
-- transaction, acquire relevant ancestor/scope locks, and allocate its epoch
-- there before enabling canonical inserts. No historical epoch establishes access.
CREATE FUNCTION iam.hold_authority_revision_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $function$
BEGIN
    RAISE EXCEPTION 'verified native authority transition unavailable' USING ERRCODE='55000';
END $function$;
REVOKE ALL ON FUNCTION iam.hold_authority_revision_insert() FROM PUBLIC;
CREATE TRIGGER hold_authority_revision_insert BEFORE INSERT ON iam.authority_revision
    FOR EACH ROW EXECUTE FUNCTION iam.hold_authority_revision_insert();
CREATE TRIGGER preserve_authority_revision BEFORE UPDATE OR DELETE OR TRUNCATE ON iam.authority_revision
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- Exact readback for independently authenticated historical rows only. Empty
-- readback carries no decision. RLS and caller privileges apply. There is no
-- tenant-facing route or ability to manufacture a history row through replay.
CREATE FUNCTION iam.replay_authority_revision(p_tenant uuid,p_scope uuid,p_occurrence uuid,
                                             p_actor uuid,p_kind text,p_revoked_grant uuid)
RETURNS SETOF iam.authority_revision
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $function$
    SELECT r.* FROM iam.authority_revision AS r
    WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.occurrence_id=p_occurrence
      AND r.actor_id=p_actor AND r.change_kind=p_kind
      AND r.revoked_grant_id IS NOT DISTINCT FROM p_revoked_grant
$function$;
REVOKE ALL ON FUNCTION iam.replay_authority_revision(uuid,uuid,uuid,uuid,text,uuid) FROM PUBLIC;
