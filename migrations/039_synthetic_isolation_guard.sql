-- CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01 M039 (Owner-approved A1-A3, 2026-12-06): G1 synthetic isolation guard, as
-- strengthened by CR-MC04-B02-SYNTHETIC-FIRST-DISPOSITION-01 item (4) and CR-MC04-B02-038-RELEASE-AND-SOURCE-READBACK-01.
-- Source anchors: AUD.RegisterFixture guard "Synthetic identities only; disposable test environment; separate tenant" and
-- AUD.ResetFixture E5 "Environment display string is not authorization: validate server-attested disposable target ID and namespace
-- identity ... and deny production" (02_COMMAND_DESIGN_CANDIDATE.json); SAS.platform_root_trust_record 07E25R writer contract "Offline
-- restricted owner-authorized ceremony; no tenant API, self-issuance" (01_TABLE_DESIGN_CANDIDATE.json).
--
-- DEFAULT DENY, ENFORCED IN THE DATABASE. Synthetic platform trust exists only inside a database that carries a live isolation marker:
--   * foundation.synthetic_isolation_marker holds at most one row. It is written only by a role named c10_synthetic_provisioner that is
--     NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE, NOCREATEDB and NOREPLICATION. THIS MIGRATION CREATES NEITHER THE ROLE NOR A MARKER,
--     NOR ANY GRANT OR POLICY THAT WOULD LET ANY ROLE WRITE ONE: only a disposable test harness (tests/lib-synthetic-root.mjs) creates
--     the role, grants it, and inserts the marker. A database migrated by this file alone (Protected DEV, production) has no marker.
--   * The server stamps the marker with this database's OID and the provisioning role's OID; the caller chooses neither. A marker is
--     LIVE only while both still match and that role still exists with exactly its least-privileged shape (no login, no attributes, no
--     membership in either direction). A logical dump restored into any other database carries a dead marker; an operational database
--     has no such role at all (see the disclosed limits below for physical copies and owner actions). No GUC, session variable or client flag can establish a
--     marker, synthetic trust or authority: the core10.allow_synthetic_trust flag of migration 030 is kept only as an additional
--     accident guard on direct enrolment (necessary, never sufficient); without a live marker it has no effect.
--   * Classification is stamped by the server, never chosen by the caller, in sas.trust_isolation_class (one immutable row per root
--     ceremony, trust key and platform authority grant; the trust rows themselves are unchanged, so every signed record digest over them
--     is unchanged). A ceremony inserted while a live marker exists is SYNTHETIC (that marker); without one it is operational (NULL).
--     Trust keys and grants inherit the classification of their root ceremony and are refused if their root is synthetic but its marker
--     is not live; a ceremony lineage never crosses between synthetic and operational. Classification rows can be written only by these
--     triggers (never directly), never updated or deleted. A trust row WITHOUT a classification row is invisible to the runtime.
--   * SYNTHETIC_TEST keys need a SYNTHETIC root (closing the 030 gap where a SYNTHETIC_TEST key needed no live root) inside its live
--     ceremony window, exactly as operational keys do.
--   * Use: the trust resolvers (sas.platform_trust_key_active, sas.provisioning_authority_evidence, sas.current_ownership_grant), the
--     owner write guards that bind rows to a platform grant (017/018: scope, review, portfolio and membership; 019's configuration
--     receipt binds by foreign key only and confers nothing, because its grant resolves through current_ownership_grant), and c10_definer's row policies
--     admit a row only if it is classified and its classification is operational or its own marker is live; key events and grant state
--     changes are refused otherwise. Platform authority resolved from synthetic trust therefore fails closed for every caller, even if
--     such rows reach a database by a restore (dead marker) or a trigger-less restore (no classification row).
-- A key's provenance LABEL is not the boundary: an OPERATIONAL-labelled key enrolled under a synthetic root is classified synthetic and
-- resolves nowhere outside its live context (the accepted trust-anchor suite exercises operational ceremony mechanics in a disposable,
-- armed database). Classification, not the label, is what every resolver checks.
-- Disclosed limits: (1) the database owner or a superuser can alter its own database (disable triggers, rewrite rows, or, as a
-- superuser, create the provisioning role; on the hosted image a non-superuser CREATEROLE owner cannot create it in the live shape,
-- because PostgreSQL 16+ records the creator's ADMIN membership, which the shape check refuses). (2) A data-only or selective import
-- of ceremony rows into an unarmed database is a ceremony write by the owner and is classified operational; physical copies (base
-- backup, PITR, cloned volume) and pg_upgrade keep database and role OIDs and are not separated by the marker. (3) The hosted
-- migration owner relies on BYPASSRLS to read the marker and write classification rows; any other BYPASSRLS role that writes trust rows
-- also needs USAGE on schema foundation, SELECT on the marker and the classification table and EXECUTE on the two predicates, or it is refused. This boundary holds against every runtime role
-- (c10_runtime, c10_app_writer, c10_app_reader, c10_definer); deployment controls (no superuser runtime, role-safety read-backs, and the
-- read-back that no c10_synthetic_provisioner role exists) are verified at each hosted release.

CREATE TABLE foundation.synthetic_isolation_marker (
    id uuid PRIMARY KEY,
    singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
    database_oid oid NOT NULL,
    provisioner_oid oid NOT NULL,
    purpose_digest char(64) NOT NULL CHECK (purpose_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at))
);
ALTER TABLE foundation.synthetic_isolation_marker ENABLE ROW LEVEL SECURITY;
ALTER TABLE foundation.synthetic_isolation_marker FORCE ROW LEVEL SECURITY;
REVOKE ALL ON foundation.synthetic_isolation_marker FROM PUBLIC;

-- No function of this migration is SECURITY DEFINER (the accepted invariant: SECURITY DEFINER outside api is exactly the two
-- settings-audit pairing checks and the enforcement revalidation). Standard-SQL bodies are bound at creation, so the restricted
-- definer needs no USAGE on schema foundation to evaluate the use-time predicate.

-- The least-privileged provisioning role, if it exists with exactly the required shape (public catalogs only).
CREATE FUNCTION foundation.synthetic_provisioner_oid() RETURNS oid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT r.oid FROM pg_roles r WHERE r.rolname='c10_synthetic_provisioner' AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
       AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
       AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)    -- inherits no other role
       AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid=r.oid);   -- and no role (no login role) can SET ROLE into it
END;
REVOKE ALL ON FUNCTION foundation.synthetic_provisioner_oid() FROM PUBLIC;

-- The live marker of this database, or NULL: stamped for THIS database's OID by THIS provisioning role (role OIDs are per cluster).
CREATE FUNCTION foundation.live_synthetic_marker() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT m.id FROM foundation.synthetic_isolation_marker m
    WHERE m.database_oid=(SELECT d.oid FROM pg_database d WHERE d.datname=current_database())
      AND m.provisioner_oid=foundation.synthetic_provisioner_oid();
END;
REVOKE ALL ON FUNCTION foundation.live_synthetic_marker() FROM PUBLIC;

-- Use-time predicate of every trust row policy: operational rows (NULL) always pass; a synthetic row only under its own live marker.
CREATE FUNCTION foundation.isolation_usable(p_marker uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT p_marker IS NULL OR p_marker = foundation.live_synthetic_marker();
END;
REVOKE ALL ON FUNCTION foundation.isolation_usable(uuid) FROM PUBLIC;

CREATE FUNCTION foundation.stamp_synthetic_marker() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE prov oid := foundation.synthetic_provisioner_oid();
BEGIN
    IF prov IS NULL OR (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname=current_user) IS DISTINCT FROM prov THEN
        RAISE EXCEPTION 'an isolation marker can be written only by the least-privileged synthetic provisioning role' USING ERRCODE='42501';
    END IF;
    NEW.database_oid := (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname=current_database());   -- server-attested; caller values discarded
    NEW.provisioner_oid := prov;
    NEW.created_at := clock_timestamp();
    NEW.singleton := true;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION foundation.stamp_synthetic_marker() FROM PUBLIC;
CREATE TRIGGER stamp_marker BEFORE INSERT ON foundation.synthetic_isolation_marker FOR EACH ROW EXECUTE FUNCTION foundation.stamp_synthetic_marker();
CREATE TRIGGER immutable_marker BEFORE UPDATE OR DELETE ON foundation.synthetic_isolation_marker FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_marker_truncate BEFORE TRUNCATE ON foundation.synthetic_isolation_marker FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- classification of root ceremonies, keys and platform grants
CREATE TABLE sas.trust_isolation_class (
    record_id uuid PRIMARY KEY,
    record_kind text NOT NULL CHECK (record_kind IN ('ROOT','KEY','GRANT')),
    isolation_marker_id uuid REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    classified_at timestamptz NOT NULL CHECK (isfinite(classified_at))
);
CREATE INDEX trust_isolation_class_marker ON sas.trust_isolation_class(isolation_marker_id);
ALTER TABLE sas.trust_isolation_class ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.trust_isolation_class FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.trust_isolation_class FROM PUBLIC;
-- Records that predate this migration are operational: a database migrated without a marker cannot hold synthetic trust. Migration 030
-- admitted SYNTHETIC_TEST keys behind a session flag alone; if any exists, this database is not operational and the migration stops.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM sas.platform_trust_key WHERE provenance='SYNTHETIC_TEST') THEN
        RAISE EXCEPTION 'synthetic trust keys predate the isolation guard; this database cannot be classified as operational' USING ERRCODE='42501';
    END IF;
END $$;
INSERT INTO sas.trust_isolation_class SELECT id,'ROOT',NULL,clock_timestamp() FROM sas.platform_root_trust_record;
INSERT INTO sas.trust_isolation_class SELECT id,'KEY',NULL,clock_timestamp() FROM sas.platform_trust_key;
INSERT INTO sas.trust_isolation_class SELECT id,'GRANT',NULL,clock_timestamp() FROM sas.platform_authority_grant;

-- Only the classification triggers below write classification rows (they run one trigger level below the trust row's insert).
CREATE FUNCTION sas.guard_isolation_class() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF pg_trigger_depth() < 2 THEN
        RAISE EXCEPTION 'trust classification is derived by the server, never written directly' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.guard_isolation_class() FROM PUBLIC;
CREATE TRIGGER derived_only BEFORE INSERT ON sas.trust_isolation_class FOR EACH ROW EXECUTE FUNCTION sas.guard_isolation_class();
CREATE TRIGGER immutable_class BEFORE UPDATE OR DELETE ON sas.trust_isolation_class FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_class_truncate BEFORE TRUNCATE ON sas.trust_isolation_class FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- The classification a new trust row receives. ROOT: the live marker (or NULL), and the lineage must not cross. KEY/GRANT: the root's
-- classification; a synthetic root is usable only under its own live marker; an unclassified root is unusable.
CREATE FUNCTION sas.trust_row_classification(p_kind text, p_root uuid, p_previous uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE live uuid; c record;
BEGIN
    IF NOT has_table_privilege(current_user, 'foundation.synthetic_isolation_marker', 'SELECT')        -- never classify blind: no privilege,
       OR row_security_active('foundation.synthetic_isolation_marker') THEN                            -- or forced row security hides the marker
        RAISE EXCEPTION 'trust rows can be written only by a role that can read the isolation marker' USING ERRCODE='42501';
    END IF;
    live := foundation.live_synthetic_marker();
    IF p_kind='ROOT' THEN
        IF p_previous IS NOT NULL THEN                                -- ROTATE / REVOKE / RECOVER extend an existing lineage
            SELECT * INTO c FROM sas.trust_isolation_class WHERE record_id=p_previous AND record_kind='ROOT';
            IF NOT FOUND OR c.isolation_marker_id IS DISTINCT FROM live THEN
                RAISE EXCEPTION 'a ceremony lineage cannot cross between synthetic and operational trust' USING ERRCODE='42501';
            END IF;
        END IF;
        RETURN live;
    END IF;
    IF p_root IS NULL THEN RETURN NULL; END IF;                       -- historical unbound grant (016): never promoted, operational
    SELECT * INTO c FROM sas.trust_isolation_class WHERE record_id=p_root AND record_kind='ROOT';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'the root ceremony is not classified in this database' USING ERRCODE='42501';
    END IF;
    IF c.isolation_marker_id IS NOT NULL AND c.isolation_marker_id IS DISTINCT FROM live THEN
        RAISE EXCEPTION 'synthetic trust is usable only inside its own live isolation context' USING ERRCODE='42501';
    END IF;
    RETURN c.isolation_marker_id;
END $$;
REVOKE ALL ON FUNCTION sas.trust_row_classification(text,uuid,uuid) FROM PUBLIC;

-- The column that carries a row's lineage: ROOT -> previous_root_record_id, KEY/GRANT -> root_trust_record_id, key events -> key_ref.
-- A row without that column (e.g. after a rename) is an error, never a silent NULL (which would read as operational).
CREATE FUNCTION sas.trust_lineage_ref(p_row jsonb, p_column text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT p_row ? p_column THEN
        RAISE EXCEPTION 'trust lineage column % is missing', p_column USING ERRCODE='42703';
    END IF;
    RETURN (p_row->>p_column)::uuid;
END $$;
REVOKE ALL ON FUNCTION sas.trust_lineage_ref(jsonb,text) FROM PUBLIC;

CREATE FUNCTION sas.check_trust_classification() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
    IF TG_ARGV[0]='ROOT' THEN PERFORM sas.trust_row_classification('ROOT', NULL, sas.trust_lineage_ref(j,'previous_root_record_id'));
    ELSE PERFORM sas.trust_row_classification(TG_ARGV[0], sas.trust_lineage_ref(j,'root_trust_record_id'), NULL);
    END IF;
    RETURN NEW;
END $$;
-- Trust rows are written only by the migration owner (the offline ceremony path); no runtime role holds INSERT on them or on the
-- classification table, so a runtime role cannot reach these triggers at all.
CREATE FUNCTION sas.record_trust_classification() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
    INSERT INTO sas.trust_isolation_class (record_id,record_kind,isolation_marker_id,classified_at)
    VALUES (NEW.id, TG_ARGV[0], CASE WHEN TG_ARGV[0]='ROOT' THEN sas.trust_row_classification('ROOT', NULL, sas.trust_lineage_ref(j,'previous_root_record_id'))
                                     ELSE sas.trust_row_classification(TG_ARGV[0], sas.trust_lineage_ref(j,'root_trust_record_id'), NULL) END,
            clock_timestamp());
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.check_trust_classification(), sas.record_trust_classification() FROM PUBLIC;
CREATE TRIGGER check_isolation BEFORE INSERT ON sas.platform_root_trust_record FOR EACH ROW EXECUTE FUNCTION sas.check_trust_classification('ROOT');
CREATE TRIGGER record_isolation AFTER INSERT ON sas.platform_root_trust_record FOR EACH ROW EXECUTE FUNCTION sas.record_trust_classification('ROOT');
CREATE TRIGGER check_isolation BEFORE INSERT ON sas.platform_trust_key FOR EACH ROW EXECUTE FUNCTION sas.check_trust_classification('KEY');
CREATE TRIGGER record_isolation AFTER INSERT ON sas.platform_trust_key FOR EACH ROW EXECUTE FUNCTION sas.record_trust_classification('KEY');
CREATE TRIGGER check_isolation BEFORE INSERT ON sas.platform_authority_grant FOR EACH ROW EXECUTE FUNCTION sas.check_trust_classification('GRANT');
CREATE TRIGGER record_isolation AFTER INSERT ON sas.platform_authority_grant FOR EACH ROW EXECUTE FUNCTION sas.record_trust_classification('GRANT');

-- Replaces the 030 provenance check. SYNTHETIC_TEST keys need a synthetic root under the live marker (the boundary), the 030 session
-- flag (an accident guard only, never sufficient) and a live ceremony window, exactly as operational keys need a live ceremony.
CREATE OR REPLACE FUNCTION sas.require_trust_key_provenance() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.provenance='SYNTHETIC_TEST' AND (sas.trust_row_classification('KEY', NEW.root_trust_record_id, NULL) IS NULL
                                            OR coalesce(current_setting('core10.allow_synthetic_trust',true),'off')<>'on') THEN
        RAISE EXCEPTION 'synthetic trust keys are test-only and may not be enrolled here' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM sas.platform_root_trust_record r WHERE r.id=NEW.root_trust_record_id
         AND r.event_kind IN ('ESTABLISH','ROTATE','RECOVER') AND r.effective_at<=NEW.created_at AND (r.valid_until IS NULL OR r.valid_until>NEW.created_at)) THEN
        RAISE EXCEPTION '% key must be enrolled under a live ESTABLISH/ROTATE/RECOVER ceremony record',
            CASE NEW.provenance WHEN 'OPERATIONAL' THEN 'operational' ELSE 'synthetic' END USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
-- BEFORE INSERT order on sas.platform_trust_key is alphabetical: check_isolation, then trust_key_provenance.

-- A trust row is usable only if it is classified and its classification is operational or its own marker is live.
CREATE FUNCTION sas.trust_row_usable(p_id uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT 1 FROM sas.trust_isolation_class c WHERE c.record_id=p_id AND c.record_kind=p_kind AND foundation.isolation_usable(c.isolation_marker_id));
END;
REVOKE ALL ON FUNCTION sas.trust_row_usable(uuid,text) FROM PUBLIC;

-- Lifecycle changes to synthetic trust happen only inside its live context: no key event (verify, activate, rotate, revoke) and no
-- grant state change on a key or grant that is unclassified or whose marker is dead, whoever the writer is.
CREATE FUNCTION sas.require_usable_trust() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT sas.trust_row_usable(CASE TG_ARGV[0] WHEN 'KEY' THEN sas.trust_lineage_ref(to_jsonb(NEW),'key_ref') ELSE NEW.id END, TG_ARGV[0]) THEN
        RAISE EXCEPTION 'synthetic trust is usable only inside its own live isolation context' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_usable_trust() FROM PUBLIC;
CREATE TRIGGER check_isolation BEFORE INSERT ON sas.platform_trust_key_event FOR EACH ROW EXECUTE FUNCTION sas.require_usable_trust('KEY');
CREATE TRIGGER check_isolation_update BEFORE UPDATE ON sas.platform_authority_grant FOR EACH ROW EXECUTE FUNCTION sas.require_usable_trust('GRANT');

-- The two resolvers every caller uses (the trust-anchor service and genesis coordinator: platform_trust_key_active; the platform
-- authority verifier, platform review, owned portfolio and activation policy: provisioning_authority_evidence) now consult the
-- classification themselves, so even a privileged caller that bypasses row security resolves no unusable trust. Operational rows
-- resolve exactly as before.
CREATE OR REPLACE FUNCTION sas.platform_trust_key_active(p_key_id text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT coalesce((SELECT e.event_kind='ACTIVATED' AND NOT EXISTS (
                SELECT 1 FROM sas.platform_root_trust_record r JOIN sas.platform_root_trust_record x ON x.policy_version_key=r.policy_version_key
                WHERE r.id=k.root_trust_record_id AND x.event_kind='REVOKE' AND x.effective_at<=p_at)
              AND (SELECT r.valid_until IS NULL OR r.valid_until>p_at FROM sas.platform_root_trust_record r WHERE r.id=k.root_trust_record_id)
            FROM sas.platform_trust_key k JOIN LATERAL (SELECT event_kind FROM sas.platform_trust_key_event WHERE key_ref=k.id AND at<=p_at ORDER BY seq DESC LIMIT 1) e ON true
            WHERE k.key_id=p_key_id AND sas.trust_row_usable(k.id,'KEY') AND sas.trust_row_usable(k.root_trust_record_id,'ROOT')),false)
$$;
CREATE OR REPLACE FUNCTION sas.provisioning_authority_evidence(subject text, capability text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    WITH caller AS (
        SELECT id FROM iam.principal WHERE auth_subject=subject AND state='ACTIVE'
    ), history AS (
        SELECT r.*, p.state='ACTIVE' AS root_active,w.state='ACTIVE' AS witness_active
        FROM sas.platform_root_trust_record r
        JOIN iam.principal p ON p.id=r.root_principal_id
        JOIN iam.principal w ON w.id=r.independent_witness_principal_id
        WHERE r.effective_at<=statement_timestamp() AND sas.trust_row_usable(r.id,'ROOT')
    ), head AS (
        SELECT id FROM history ORDER BY effective_at DESC,id DESC LIMIT 1
    ), grants AS (
        SELECT g.* FROM caller c JOIN sas.platform_authority_grant g ON g.principal_id=c.id
        JOIN head h ON h.id=g.root_trust_record_id
        WHERE g.capability_key=capability AND g.scope_kind='PLATFORM' AND g.tenant_id IS NULL AND g.state='ACTIVE'
          AND g.valid_from<=statement_timestamp() AND statement_timestamp()<g.valid_to AND sas.trust_row_usable(g.id,'GRANT')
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

-- The remaining grant readers and owner write guards (017/018) require a usable classification too: no privileged caller reads, and
-- no owner binds a new or changed row to, a grant whose synthetic marker is dead. Bodies are otherwise the 017/018 definitions.
CREATE OR REPLACE FUNCTION sas.current_ownership_grant(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('record',to_jsonb(g)-'authority_evidence_digest' ||
           jsonb_build_object('valid_from',sas.platform_instant(g.valid_from),'valid_to',sas.platform_instant(g.valid_to)),
           'authority_evidence_digest',g.authority_evidence_digest)
    FROM sas.platform_authority_grant g JOIN iam.principal p ON p.id=g.principal_id
    WHERE g.id=p_id AND p.state='ACTIVE' AND g.state='ACTIVE' AND sas.trust_row_usable(g.id,'GRANT')
      AND g.valid_from<=statement_timestamp() AND statement_timestamp()<g.valid_to
      AND NOT EXISTS (SELECT FROM sas.platform_authority_grant other
          WHERE other.id<>g.id AND other.principal_id=g.principal_id AND other.capability_key=g.capability_key
            AND other.scope_kind=g.scope_kind AND other.tenant_id IS NOT DISTINCT FROM g.tenant_id
            AND other.state='ACTIVE' AND other.valid_from<=statement_timestamp()
            AND (other.valid_to IS NULL OR statement_timestamp()<other.valid_to))
$$;
CREATE OR REPLACE FUNCTION sas.check_owned_scope_grant() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.platform_authority_grant
                   WHERE id=NEW.authority_grant_id AND scope_kind='PLATFORM' AND tenant_id IS NULL AND sas.trust_row_usable(id,'GRANT')) THEN
        RAISE EXCEPTION 'exact platform registrar grant required' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state')
       OR (OLD.state='RETIRED' AND NEW.state <> OLD.state)) THEN
        RAISE EXCEPTION 'registered scope identity or retirement is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION sas.check_owned_review_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.platform_authority_grant g
                   JOIN sas.activation_scope_registry s ON s.id=NEW.scope_ref
                   JOIN sas.platform_authority_grant registrar ON registrar.id=s.authority_grant_id
                   WHERE g.id=NEW.authority_grant_id AND g.principal_id=NEW.reviewer_principal_id
                     AND g.scope_kind='PLATFORM' AND g.tenant_id IS NULL
                     AND registrar.principal_id <> g.principal_id
                     AND sas.trust_row_usable(g.id,'GRANT') AND sas.trust_row_usable(registrar.id,'GRANT')) THEN
        RAISE EXCEPTION 'independent platform review grant required' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'decision') IS DISTINCT FROM (to_jsonb(OLD)-'decision')
       OR (OLD.decision <> NEW.decision AND (NEW.decision <> 'REVOKED' OR OLD.decision <> 'APPROVED'))) THEN
        RAISE EXCEPTION 'review identity or terminal decision is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION sas.guard_owned_portfolio() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.platform_authority_grant WHERE id=NEW.registrar_grant_id
                   AND scope_kind='PLATFORM' AND tenant_id IS NULL AND sas.trust_row_usable(id,'GRANT')) THEN
        RAISE EXCEPTION 'portfolio requires platform registrar' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(OLD)-'state') IS DISTINCT FROM (to_jsonb(NEW)-'state')
       OR OLD.state='RETIRED' AND NEW.state<>'RETIRED' OR OLD.state='CERTIFIED' AND NEW.state='PROPOSED') THEN
        RAISE EXCEPTION 'portfolio custody is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
-- 018's membership guard, plus: a membership is created or certified only under usable registrar and reviewer grants (ending one
-- with a grant that is no longer usable stays possible, because ending only narrows).
CREATE OR REPLACE FUNCTION sas.guard_owned_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.registered_effective_to IS NOT NULL AND NEW.registered_effective_to IS DISTINCT FROM NEW.effective_to THEN
            RAISE EXCEPTION 'initial ownership period does not match its registered evidence' USING ERRCODE='23514';
        END IF;
        NEW.registered_effective_to:=NEW.effective_to;
    END IF;
    IF EXISTS (SELECT FROM sas.platform_authority_grant a JOIN sas.platform_authority_grant b
               ON a.principal_id=b.principal_id WHERE a.id=NEW.registrar_grant_id
               AND b.id=NEW.independent_reviewer_grant_id) THEN
        RAISE EXCEPTION 'ownership registrar and reviewer must be distinct principals' USING ERRCODE='23514';
    END IF;
    IF (TG_OP='INSERT' OR NEW.state='CERTIFIED' AND OLD.state IS DISTINCT FROM NEW.state)
       AND NOT (sas.trust_row_usable(NEW.registrar_grant_id,'GRANT') AND sas.trust_row_usable(NEW.independent_reviewer_grant_id,'GRANT')) THEN
        RAISE EXCEPTION 'membership requires usable registrar and reviewer grants' USING ERRCODE='23514';
    END IF;
    IF NEW.state='CERTIFIED' AND (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state) THEN
        PERFORM 1 FROM sas.owned_portfolio WHERE id=NEW.portfolio_id AND state='CERTIFIED' FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'certified membership requires a certified portfolio' USING ERRCODE='23514';
        END IF;
    END IF;
    IF TG_OP='UPDATE' AND ((to_jsonb(OLD)-ARRAY['state','effective_to']) IS DISTINCT FROM
                           (to_jsonb(NEW)-ARRAY['state','effective_to'])
       OR (NEW.effective_to IS DISTINCT FROM OLD.effective_to AND NOT (
            OLD.state='CERTIFIED' AND NEW.state='ENDED' AND NEW.effective_to IS NOT NULL
            AND (OLD.effective_to IS NULL OR NEW.effective_to<OLD.effective_to)))
       OR OLD.state='ENDED' AND NEW.state<>'ENDED' OR OLD.state='CERTIFIED' AND NEW.state='PROPOSED') THEN
        RAISE EXCEPTION 'membership custody is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- use: the restricted runtime sees synthetic trust only under its live marker
GRANT EXECUTE ON FUNCTION foundation.synthetic_provisioner_oid(), foundation.live_synthetic_marker(), foundation.isolation_usable(uuid), sas.trust_row_usable(uuid,text) TO c10_definer;
GRANT SELECT ON foundation.synthetic_isolation_marker TO c10_definer;    -- read-only, non-secret: the use-time check reads it
CREATE POLICY c10_definer_select ON foundation.synthetic_isolation_marker FOR SELECT TO c10_definer USING (true);
GRANT SELECT ON sas.trust_isolation_class TO c10_definer;
CREATE POLICY c10_definer_select ON sas.trust_isolation_class FOR SELECT TO c10_definer USING (true);
DROP POLICY c10_definer_select ON sas.platform_root_trust_record;
CREATE POLICY c10_definer_select ON sas.platform_root_trust_record FOR SELECT TO c10_definer USING (EXISTS (SELECT 1 FROM sas.trust_isolation_class c
    WHERE c.record_id=platform_root_trust_record.id AND c.record_kind='ROOT' AND foundation.isolation_usable(c.isolation_marker_id)));
DROP POLICY c10_definer_select ON sas.platform_trust_key;
CREATE POLICY c10_definer_select ON sas.platform_trust_key FOR SELECT TO c10_definer USING (EXISTS (SELECT 1 FROM sas.trust_isolation_class c
    WHERE c.record_id=platform_trust_key.id AND c.record_kind='KEY' AND foundation.isolation_usable(c.isolation_marker_id)));
DROP POLICY c10_definer_select ON sas.platform_authority_grant;
CREATE POLICY c10_definer_select ON sas.platform_authority_grant FOR SELECT TO c10_definer USING (EXISTS (SELECT 1 FROM sas.trust_isolation_class c
    WHERE c.record_id=platform_authority_grant.id AND c.record_kind='GRANT' AND foundation.isolation_usable(c.isolation_marker_id)));
DROP POLICY c10_definer_select ON sas.platform_trust_key_event;
CREATE POLICY c10_definer_select ON sas.platform_trust_key_event FOR SELECT TO c10_definer
    USING (EXISTS (SELECT 1 FROM sas.platform_trust_key k WHERE k.id=key_ref));   -- the key row's own policy decides
