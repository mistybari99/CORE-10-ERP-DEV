-- B02. Selected base table iam.authority_grant. Grant issuance remains private.
CREATE TABLE iam.authority_grant (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant (id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    membership_id uuid NOT NULL,
    action_key text NOT NULL CHECK (char_length(action_key) BETWEEN 1 AND 160 AND action_key ~ '^[A-Za-z0-9_.:/-]+$'),
    scope_id uuid NOT NULL,
    parent_grant_id uuid,
    amount_cap numeric(38,8) CHECK (amount_cap >= 0 AND amount_cap <> 'NaN'::numeric AND
                                    char_length(trim_scale(amount_cap)::text) <= 36),
    valid_from timestamptz NOT NULL,
    valid_to timestamptz,
    revoked_at timestamptz,
    effect text NOT NULL CHECK (effect IN ('ALLOW','DENY')),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, membership_id, action_key, scope_id, valid_from),
    FOREIGN KEY (tenant_id, membership_id) REFERENCES iam.membership (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, parent_grant_id) REFERENCES iam.authority_grant (tenant_id, id) ON DELETE RESTRICT,
    CHECK (parent_grant_id IS DISTINCT FROM id),
    CHECK (valid_to IS NULL OR valid_from < valid_to)
);
CREATE INDEX grant_parent_fk ON iam.authority_grant (tenant_id, parent_grant_id)
    WHERE parent_grant_id IS NOT NULL;
CREATE INDEX grant_scope_fk ON iam.authority_grant (tenant_id, scope_id);
ALTER TABLE iam.authority_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.authority_grant FORCE ROW LEVEL SECURITY;
REVOKE ALL ON iam.authority_grant FROM PUBLIC;

-- A membership describes a particular tenant, principal and scope. Revoke/expire and
-- create a new membership when that association changes. Reusing its ID would also
-- reassign grants concurrently created against the original association. An existing
-- grant similarly retains its recipient, target scope and action. No duplicate
-- subject/scope witness is needed on the grant or its command payload.
CREATE FUNCTION iam.reject_identity_retarget() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $function$
BEGIN
    RAISE EXCEPTION '% identity is immutable', TG_TABLE_NAME USING ERRCODE='23514';
END $function$;
REVOKE ALL ON FUNCTION iam.reject_identity_retarget() FROM PUBLIC;

CREATE TRIGGER b02_stable_membership_identity
    AFTER UPDATE OF id, tenant_id, principal_id, scope_id ON iam.membership
    FOR EACH ROW WHEN ((OLD.id, OLD.tenant_id, OLD.principal_id, OLD.scope_id)
             IS DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.principal_id, NEW.scope_id))
    EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER b02_stable_grant_identity
    AFTER UPDATE OF id, tenant_id, membership_id, scope_id, action_key ON iam.authority_grant
    FOR EACH ROW WHEN ((OLD.id, OLD.tenant_id, OLD.membership_id, OLD.scope_id, OLD.action_key)
             IS DISTINCT FROM (NEW.id, NEW.tenant_id, NEW.membership_id, NEW.scope_id, NEW.action_key))
    EXECUTE FUNCTION iam.reject_identity_retarget();

-- Cross-row invariants must survive concurrent reparenting or narrowing of a parent.
-- PostgreSQL SSI detects write skew between checks in separate graph transactions.
CREATE FUNCTION iam.check_grant_edges() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog SET row_security = off AS $function$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.parent_grant_id IS NULL THEN
        RETURN NULL;
    END IF;
    IF current_setting('transaction_isolation') <> 'serializable' THEN
        RAISE EXCEPTION 'grant graph edits require a serializable transaction' USING ERRCODE='25000';
    END IF;
    IF EXISTS (
        WITH RECURSIVE ancestors(id, parent_id) AS (
            SELECT g.id, g.parent_grant_id FROM iam.authority_grant AS g
            WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.parent_grant_id
            UNION
            SELECT g.id, g.parent_grant_id FROM ancestors AS a JOIN iam.authority_grant AS g
              ON g.tenant_id = NEW.tenant_id AND g.id = a.parent_id
        )
        SELECT FROM ancestors WHERE id = NEW.id
    ) THEN
        RAISE EXCEPTION 'cyclic parent grant' USING ERRCODE='23514';
    END IF;
    IF EXISTS (
        SELECT FROM iam.authority_grant AS child JOIN iam.authority_grant AS parent
          ON (parent.tenant_id,parent.id) = (child.tenant_id,child.parent_grant_id)
        JOIN iam.membership AS cm ON (cm.tenant_id,cm.id) = (child.tenant_id,child.membership_id)
        JOIN iam.membership AS pm ON (pm.tenant_id,pm.id) = (parent.tenant_id,parent.membership_id)
        WHERE child.tenant_id = NEW.tenant_id AND (child.id = NEW.id OR parent.id = NEW.id)
          AND (parent.effect <> 'ALLOW' OR cm.principal_id = pm.principal_id
               OR child.valid_from < parent.valid_from
               OR (parent.valid_to IS NOT NULL AND (child.valid_to IS NULL OR child.valid_to > parent.valid_to))
               OR (parent.amount_cap IS NOT NULL AND (child.amount_cap IS NULL OR child.amount_cap > parent.amount_cap)))
    ) THEN
        RAISE EXCEPTION 'grant exceeds parent bounds' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION iam.check_grant_edges() FROM PUBLIC;
CREATE TRIGGER check_grant_edges AFTER INSERT OR UPDATE OF tenant_id, id, membership_id, parent_grant_id,
    valid_from, valid_to, amount_cap, effect ON iam.authority_grant
    FOR EACH ROW EXECUTE FUNCTION iam.check_grant_edges();

-- A root-only evidence component. It neither authorizes a command nor equates absent
-- selectors with unrestricted records/fields. Ancestor scope/action mismatches are
-- unresolved here; narrower qualified edges can be stored for the full resolver.
CREATE FUNCTION iam.root_grant_fact(p_verified_subject text, p_tenant_id uuid, p_scope_id uuid, p_action_key text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $function$
    WITH RECURSIVE leaf AS (
        SELECT g.* FROM iam.current_root_membership(p_verified_subject,p_tenant_id,p_scope_id) AS m
        JOIN iam.authority_grant AS g ON g.membership_id=m.membership_id
        WHERE g.tenant_id=p_tenant_id AND g.scope_id=p_scope_id AND g.action_key=p_action_key
          AND g.revoked_at IS NULL AND g.valid_from <= statement_timestamp()
          AND (g.valid_to IS NULL OR statement_timestamp() < g.valid_to)
    ), ancestors AS (
        SELECT p.* FROM leaf JOIN iam.authority_grant AS p
          ON (p.tenant_id,p.id)=(leaf.tenant_id,leaf.parent_grant_id)
        UNION
        SELECT p.* FROM ancestors AS a JOIN iam.authority_grant AS p
          ON (p.tenant_id,p.id)=(a.tenant_id,a.parent_grant_id)
    )
    SELECT CASE
        WHEN NOT EXISTS (SELECT FROM leaf) THEN 'NO_CURRENT_GRANT'
        WHEN EXISTS (SELECT FROM leaf WHERE effect='DENY' AND parent_grant_id IS NULL) THEN 'DENY_FACT'
        WHEN EXISTS (
            SELECT FROM ancestors AS a
            WHERE a.effect <> 'ALLOW' OR a.scope_id <> p_scope_id OR a.action_key <> p_action_key
               OR a.revoked_at IS NOT NULL OR statement_timestamp() < a.valid_from
               OR statement_timestamp() >= a.valid_to
               OR NOT EXISTS (
                    SELECT FROM iam.membership AS m JOIN iam.principal AS p ON p.id=m.principal_id
                    CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,p_tenant_id,p_scope_id) AS current
                    WHERE m.tenant_id=a.tenant_id AND m.id=a.membership_id AND current.membership_id=m.id
               )
        ) THEN 'UNRESOLVED_ANCESTRY'
        WHEN EXISTS (SELECT FROM leaf WHERE parent_grant_id IS NOT NULL) THEN 'UNRESOLVED_DELEGATION'
        WHEN EXISTS (SELECT FROM leaf WHERE amount_cap IS NOT NULL) THEN 'UNRESOLVED_CURRENCY'
        ELSE 'ROOT_ALLOW_FACT'
    END
$function$;
REVOKE ALL ON FUNCTION iam.root_grant_fact(text,uuid,uuid,text) FROM PUBLIC;
