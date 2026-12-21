-- H-2.1 hosted demo marker, MECHANISM ONLY (K-3 slice B04-H21-DEMO-MARKER). CORE10 control H-13.1..H-13.3 (18 Dec 2026) accepted the
-- Lead's design docs/H-2.1_DEMO_MARKER_DESIGN.md and ruled Q1..Q12; the Owner's scope cut H-13.5 (18 Dec 2026 19:22) overrides them
-- where they differ: 107 is only the hosted branch of the marker bound to this database, its 90-day binding and the end-date read-back.
-- It starts from DEMO-ENV-r1 (governance/B04.json demo_and_preview.demo_marker). THIS MIGRATION ARMS NOTHING: it creates no role, no
-- marker and no binding, and no runtime role gains any write. A database migrated by this file (Protected DEV, the later real
-- environment, CI) has exactly the marker state it had before. Arming Protected DEV is its own pinned release unit after 107 has landed,
-- passed CI and been read back (Q3); the Owner's yes DEMO-MARKER-ARM (2026-12-18 17:28) is for that ARMING unit only, never for this file.
--
-- Why: on the hosted image the migration owner is NOSUPERUSER CREATEROLE BYPASSRLS, and PostgreSQL 16+ records the creator's ADMIN
-- membership (grantor = the bootstrap superuser, OID 10) on any role it creates, which the 039 strict shape refuses (039 disclosed limit 1);
-- so Protected DEV can never hold a live 039 marker. 107 adds a second, HOSTED way for the one 039 marker to be live, bound to this one
-- database's identity and to a server-stamped, append-only binding with an epoch and an end date. The LOCAL path (039 strict provisioner,
-- made by the superuser harness tests/lib-synthetic-root.mjs) is unchanged.
--
-- Rulings applied: Q1 the hosted provisioner shape is the existing c10_synthetic_provisioner with EXACTLY ONE pg_auth_members row: member =
-- the owner of foundation.synthetic_isolation_marker (a non-superuser), grantor = OID 10, ADMIN true, INHERIT false, SET false; NOLOGIN, no
-- attribute, a member of nothing; no separate role. Q2 both ways: system_identifier is read from pg_control_system() only when the caller,
-- the owner of foundation.synthetic_isolation_marker AND c10_definer may ALL execute it, else it is NULL for every one of them (review
-- L-1 and round 2 S1: the owner evaluates the marker for owner-context writes, c10_definer for every api read and the 072 gate; a value
-- readable by only one of them would make the marker live for one and not the other, in either direction). arm stamps that value. A
-- binding with a non-NULL system_identifier is live only while the same value is readable that way (unreadable now = not live for every
-- view at once, never an error). Q2 FALLBACK: a binding armed with NULL rests on the database OID and the provisioner role OID. The
-- database OID is 5 (the `postgres` database) on every hosted project, so ACROSS hosted projects the fallback rests on the provisioner role
-- OID alone (and on valid_until); only within one cluster does the database OID separate anything (T05). Q4: valid_until is
-- after now and at most 90 days ahead (arm and the binding stamp refuse otherwise, 22023); arming again appends epoch + 1 and only the
-- highest epoch counts; api.demo_environment_status() returns the end date for the Project status screen.
-- NOT in 107 (H-13.5: later units, not now): the operational seal (Q6), revocation, the Worker digest check / gate overload (Q5, design
-- 3.6), the release-check assertions A1..A10, the SYNTHETIC-GENESIS writer (Q7), example data and the reset (Q8).
--
-- What 107 adds (design 3.1-3.5, 3.7):
--   foundation.hosted_provisioner_oid()         the hosted provisioner role, if it has exactly the Q1 shape (public catalogs only)
--   foundation.demo_environment_binding         append-only, forced RLS, PUBLIC nothing, SELECT for c10_definer; a BEFORE INSERT trigger
--                                               stamps database_oid, provisioner_oid, system_identifier, epoch (previous + 1), created_at
--                                               and binding_digest (caller values discarded). binding_digest is the lowercase hex sha256 of the
--                                               UTF-8 jsonb text output of jsonb_build_object over the ten other fields: jsonb orders keys by
--                                               length, then bytewise (id, epoch, marker_id, created_at, valid_until, database_oid,
--                                               provisioner_oid, deployment_commit, project_ref_claim, system_identifier) and prints
--                                               {"key": value, "key": value} (": " and ", "); id, marker_id, the two OIDs, system_identifier
--                                               (null when not stamped), the claims and both times are JSON strings, epoch a JSON number; times
--                                               are UTC YYYY-MM-DDTHH:MI:SS.ffffffZ (six fraction digits). H21-T25 recomputes it outside the
--                                               database for every stored epoch.
--   foundation.demo_environment_identity()      (database_oid, provisioner_oid, system_identifier) read from the server; NULL fields when
--                                               a fact is unreadable (fail closed, never an error that would bypass HELD)
--   foundation.demo_binding_matches(...)        the pure comparison of a binding's identity with an identity (so tests can present any)
--   foundation.live_demo_binding(uuid)          the marker's highest-epoch binding when it is unexpired and matches
--   foundation.arm_demo_environment(text,text,timestamptz)
--                                               SECURITY INVOKER; the caller must own the marker table and hold the release unit's
--                                               pg_advisory_xact_lock(63010,1) in this backend (an accident guard; the boundary is that
--                                               only the protected db-apply workflow holds the owner's password); refused when the 039
--                                               strict provisioner exists. It creates c10_synthetic_provisioner NOLOGIN if absent,
--                                               requires the Q1 shape, inserts the singleton marker if absent, appends the next epoch,
--                                               requires the marker to be live afterwards and returns the binding digest.
--   api.demo_environment_status()               SECURITY DEFINER, owner c10_definer: {live, epoch, binding_digest, valid_until}, never the
--                                               raw identity (live: the hosted binding of the live marker; otherwise the latest binding's
--                                               epoch / digest / end date with live false)
--
-- Owner-approved guards this changes (design 7.1, each named):
--   (1) 039 foundation.live_synthetic_marker() (CREATE OR REPLACE, same signature and OID, callers unchanged): the 039 branch is unchanged;
--       a second, hosted branch is live when provisioner_oid = hosted_provisioner_oid() and live_demo_binding(marker) is not NULL.
--   (2) 039 provisioner shape: the hosted shape above is accepted for the hosted branch ONLY ("no membership in either direction" still
--       holds for the 039 branch).
--   (3) 039 foundation.stamp_synthetic_marker(): the 039 branch is kept exactly; a hosted branch admits the insert only for the marker
--       table's owner inside arm_demo_environment (release unit lock + transaction-local token), with the Q1 shape, and stamps
--       provisioner_oid := hosted_provisioner_oid(). A plain INSERT by the owner still gets 42501, so the hosted release fact
--       marker_by_migration_owner '42501' keeps holding.
--   (4) 039's deployment facts ("a database migrated by this file alone (Protected DEV, production) has no marker"; "no
--       c10_synthetic_provisioner role exists ... verified at each hosted release") stay true after 107 and flip for Protected DEV only
--       with the separate arming unit; docs/B02_PROTECTED_DEV_RELEASE.md and the Protected DEV read-back are amended with that unit.
--   (5) the 072 gate api.ui_require_demo_environment() is not changed: once Protected DEV is armed it answers DEMO there and its console
--       commands stop being HELD (the first hosted write path, under the Owner's DEMO-MARKER-ARM yes, by the arming unit, not by 107).
--   (6) every consumer of the marker (044, 046, 054, 061, 085, 100 and the others) sees a live marker on an armed Protected DEV (Q10
--       accepted); each keeps its own checks.
--   (7) a new guard: the append-only binding table.
--   If the hosted role ever lost its OID-10 ADMIN row (a superuser or platform action only: the owner cannot remove a grant made by OID
--   10), it would have the strict 039 shape and the marker would be live through the 039 branch without any binding or end date; that is
--   limit (b) territory (whoever can do it can alter the database).
-- Cost (review round 2, S2): the hosted branch of live_synthetic_marker() is ONE standard-SQL query (the composed equivalent, kept for
-- api.demo_environment_status and as the reference H21-T24 compares in every probed state, is the 039 branch OR hosted_provisioner_oid()
-- AND live_demo_binding(marker) IS NOT NULL). A standard-SQL function called from inside another function's body is re-planned on every
-- outer call (and the planner also evaluates a STABLE call once more for selectivity); c1f40c7 nested five such functions, ten calls per
-- evaluation. Now the two identity facts are plpgsql (plans cached per session, pg_catalog only, so the restricted definer still needs no
-- USAGE on schema foundation), each called at most once through a scalar sub-select, and the hosted branch is tested first (on an armed
-- hosted database the 039 call is skipped). Measured on the pinned image, one machine, median ms per call over 1000 calls: armed hosted
-- shape (c1f40c7 -> now) owner 1.9 -> 0.12, c10_definer through sas.live_synthetic_marker() 3.1 -> 0.30, and count(*) of 1000 rows under
-- a policy `m = sas.live_synthetic_marker()` (the 084 / 103 shape) 3.05 s -> 0.26 s; the CI shape (039 branch live): owner 0.19 (pure 039
-- body) -> 0.23, c10_definer through sas 0.45 (pure 039 body; c1f40c7 1.26) -> 0.45. What remains above the 039 owner cost on the CI
-- shape is the one hosted_provisioner_oid() call made before the 039 test. H21-T24 pins the call counts, not a wall-clock time.
-- Disclosed limits: (a) a physical copy (base backup, PITR, cloned volume, or a project provisioned from the same pre-initialised volume)
-- keeps the database OID, the role OID and possibly system_identifier: it is not separated by this file (039 limit 2). Without the seal and
-- the release-check assertions (deferred by H-13.5), the later real environment is protected only by never running the arming unit there
-- and by valid_until (at most 90 days); the seal and A1..A10 must land before any real environment is provisioned. (b) The database owner
-- (or a superuser) can alter its own database: disable triggers, write rows (039 limit 1). (c) The transaction-local token and the
-- advisory lock are accident guards only (R6): the owner could set both; deployment control (only the protected workflow holds the
-- database password) is the boundary at arm time, as for any migration. (d) Without revocation (deferred), a binding ends only at its
-- valid_until or when a later epoch replaces it. (e) The system_identifier is stamped only while the owner AND c10_definer may both execute
-- pg_control_system(); on a hosted project where either may not, every binding rests on the two OIDs (the Q2 fallback), i.e. across hosted
-- projects on the role OID alone, and the separation of a copied project rests on them (limit (a)). For a binding stamped WITH a
-- system_identifier, revoking that privilege later (from either) makes it not live for every view at once (fail closed: owner and console
-- agree, H21-T09c) and a re-arm, which then stamps NULL, is needed; a binding stamped with NULL is not affected by later grants.
-- Name resolution (round 3, M1): every function 107 creates or replaces pins search_path=pg_catalog, pg_temp (the repo convention: 051,
-- 093, 098, 099), so pg_temp is searched LAST, and every catalog relation in their bodies is written pg_catalog.*. A function's own SET
-- overrides its caller's, so the api SECURITY DEFINER setting alone does not protect a nested INVOKER function; a plpgsql body resolves
-- names at run time in the caller's session, where a temp view named pg_auth_members (or pg_roles, pg_class, pg_namespace) would
-- otherwise come first. H21-T26 attacks all three HELD states that way and requires HELD.
-- No function outside api is SECURITY DEFINER (the 039 invariant: exactly the two settings-audit pairing checks and the enforcement
-- revalidation). Standard-SQL bodies are bound at creation, so the restricted definer needs no USAGE on schema foundation to evaluate the
-- use-time predicate; it gets SELECT on the binding table (USING true) and EXECUTE on the read predicates only.
-- K-3 (slice B04-H21-DEMO-MARKER): replaces foundation.live_synthetic_marker and foundation.stamp_synthetic_marker (both 039, listed for no
-- other slice), each checked by hash first. Synthetic data only. 001-106 untouched.

DO $check$
BEGIN
    IF to_regclass('foundation.synthetic_isolation_marker') IS NULL OR to_regprocedure('foundation.synthetic_provisioner_oid()') IS NULL
       OR to_regprocedure('foundation.live_synthetic_marker()') IS NULL OR to_regprocedure('foundation.stamp_synthetic_marker()') IS NULL
       OR to_regprocedure('sas.live_synthetic_marker()') IS NULL OR to_regprocedure('iam.reject_identity_retarget()') IS NULL THEN
        RAISE EXCEPTION '107 requires the 039 marker, the 044 wrappers and iam.reject_identity_retarget' USING ERRCODE='55000'; END IF;
    IF to_regclass('foundation.demo_environment_binding') IS NOT NULL OR to_regprocedure('foundation.hosted_provisioner_oid()') IS NOT NULL
       OR to_regprocedure('api.demo_environment_status()') IS NOT NULL THEN
        RAISE EXCEPTION '107 expects no demo binding object before it' USING ERRCODE='55000'; END IF;
    -- live_synthetic_marker has a standard-SQL body (prosrc is empty): its deparsed body is hashed; stamp_synthetic_marker by prosrc
    IF (SELECT encode(sha256(convert_to(pg_get_function_sqlbody(oid),'UTF8')),'hex') FROM pg_proc
        WHERE oid='foundation.live_synthetic_marker()'::regprocedure)
        IS DISTINCT FROM 'b50f9c26eafe69a97929a22925e8ca51185e413c701f1f12772eb8d9fcf3d126'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='foundation.stamp_synthetic_marker()'::regprocedure)
        IS DISTINCT FROM '9dbae605b1a255fe9d3527d1c2237c177422389807fff73eec6c0b0a22e085b2'
    THEN RAISE EXCEPTION '107 base differs from the reviewed 039 bodies' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the hosted provisioner shape (Q1)
-- c10_synthetic_provisioner, if it has exactly the hosted shape: NOLOGIN, no attribute, a member of nothing, and exactly ONE membership row
-- naming it: member = the (non-superuser) owner of the marker table, grantor = the bootstrap superuser (OID 10), ADMIN only. Any further
-- row (a SET or INHERIT grant left behind, a second member, a grant by another grantor) makes the role unusable.
-- plpgsql (plans cached per session: review S2) reading pg_catalog only: the marker table is found by schema and name in pg_class (no
-- regclass input, which would need USAGE on schema foundation at run time; the restricted definer has none). Because this body is parsed
-- at run time, in the CALLER's session, every catalog relation is written pg_catalog.* and the function pins search_path=pg_catalog,
-- pg_temp (round 3, M1): with `pg_catalog` alone PostgreSQL searches the session's temp schema FIRST for relations, so any role with TEMP
-- could shadow pg_auth_members / pg_roles / pg_class / pg_namespace with a temp view and make a HELD marker read live (H21-T26).
CREATE FUNCTION foundation.hosted_provisioner_oid() RETURNS oid
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    RETURN (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname='c10_synthetic_provisioner' AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
       AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)                       -- inherits no other role
       AND (SELECT count(*) FROM pg_catalog.pg_auth_members m WHERE m.roleid=r.oid)=1                          -- exactly one membership row ...
       AND EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m
                   JOIN pg_catalog.pg_class c ON c.relname='synthetic_isolation_marker' AND c.relkind='r'
                   JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace AND n.nspname='foundation'
                   JOIN pg_catalog.pg_roles o ON o.oid=c.relowner
                   WHERE m.roleid=r.oid AND m.member=c.relowner AND NOT o.rolsuper                -- ... held by the marker table's owner
                     AND m.grantor=10::oid AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option));
END $$;
REVOKE ALL ON FUNCTION foundation.hosted_provisioner_oid() FROM PUBLIC;

-- ---------------------------------------------------------------- 2. the binding table (append-only, definer-only read)
CREATE TABLE foundation.demo_environment_binding (
    id uuid PRIMARY KEY,
    marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    epoch integer NOT NULL CHECK (epoch >= 1),
    database_oid oid NOT NULL,
    provisioner_oid oid NOT NULL,
    system_identifier bigint,
    project_ref_claim text NOT NULL CHECK (project_ref_claim COLLATE "C" ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
    deployment_commit char(40) NOT NULL CHECK (deployment_commit COLLATE "C" ~ '^[0-9a-f]{40}$'),
    valid_until timestamptz NOT NULL CHECK (isfinite(valid_until)),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    binding_digest char(64) NOT NULL UNIQUE CHECK (binding_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    UNIQUE (marker_id, epoch)
);
ALTER TABLE foundation.demo_environment_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE foundation.demo_environment_binding FORCE ROW LEVEL SECURITY;
REVOKE ALL ON foundation.demo_environment_binding FROM PUBLIC;

-- ---------------------------------------------------------------- 3. the server-attested identity and the pure comparison (Q2)
-- system_identifier from pg_control, or NULL unless the caller, the owner of foundation.synthetic_isolation_marker AND c10_definer may ALL
-- execute pg_control_system() (checked first: the call is never attempted without the privilege, so an unreadable identity is NULL, not an
-- error). The owner evaluates the marker for owner-context writes and arm, c10_definer for every api read and the 072 gate; requiring both
-- makes every view NULL together, so a stamped value is live for all of them or for none (review L-1: owner-only, the console was HELD;
-- round 2 S1: definer-only, the owner saw no marker and would classify its writes OPERATIONAL while the console said DEMO). Reads
-- pg_catalog only (the table is found by schema and name, see hosted_provisioner_oid).
CREATE FUNCTION foundation.demo_system_identifier() RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE own oid;
BEGIN
    SELECT c.relowner INTO own FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='foundation' AND c.relname='synthetic_isolation_marker' AND c.relkind='r';
    IF own IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='c10_definer')
       OR NOT has_function_privilege(current_user, 'pg_catalog.pg_control_system()', 'EXECUTE')
       OR NOT has_function_privilege(own, 'pg_catalog.pg_control_system()', 'EXECUTE')
       OR NOT has_function_privilege('c10_definer', 'pg_catalog.pg_control_system()', 'EXECUTE') THEN
        RETURN NULL;
    END IF;
    RETURN (SELECT c.system_identifier FROM pg_catalog.pg_control_system() c);
END $$;
REVOKE ALL ON FUNCTION foundation.demo_system_identifier() FROM PUBLIC;

CREATE FUNCTION foundation.demo_environment_identity(OUT database_oid oid, OUT provisioner_oid oid, OUT system_identifier bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname=current_database()), foundation.hosted_provisioner_oid(), foundation.demo_system_identifier();
END;
REVOKE ALL ON FUNCTION foundation.demo_environment_identity() FROM PUBLIC;

-- A binding (b_*) matches an identity (i_*) when the database and provisioner OIDs are present and equal and, if the binding carries a
-- system_identifier, the identity carries the same one (Q2: a binding armed while it was unreadable rests on the two OIDs).
CREATE FUNCTION foundation.demo_binding_matches(b_database_oid oid, b_provisioner_oid oid, b_system_identifier bigint,
                                                i_database_oid oid, i_provisioner_oid oid, i_system_identifier bigint) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT coalesce(b_database_oid IS NOT NULL AND b_provisioner_oid IS NOT NULL AND b_database_oid=i_database_oid
                    AND b_provisioner_oid=i_provisioner_oid
                    AND (b_system_identifier IS NULL OR b_system_identifier=i_system_identifier), false);
END;
REVOKE ALL ON FUNCTION foundation.demo_binding_matches(oid,oid,bigint,oid,oid,bigint) FROM PUBLIC;

-- The live binding of a marker, or NULL: its highest-epoch binding, before valid_until, matching this server's identity.
CREATE FUNCTION foundation.live_demo_binding(p_marker uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT b.id FROM (SELECT x.id, x.database_oid, x.provisioner_oid, x.system_identifier, x.valid_until FROM foundation.demo_environment_binding x
                      WHERE x.marker_id=p_marker ORDER BY x.epoch DESC LIMIT 1) b
    WHERE clock_timestamp() < b.valid_until
      AND (SELECT foundation.demo_binding_matches(b.database_oid, b.provisioner_oid, b.system_identifier, i.database_oid, i.provisioner_oid, i.system_identifier)
           FROM foundation.demo_environment_identity() i);
END;
REVOKE ALL ON FUNCTION foundation.live_demo_binding(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------- 4. 039 live marker: the hosted branch (guard changes 1, 2)
-- The hosted branch is the flattened equivalent of `m.provisioner_oid=hosted_provisioner_oid() AND live_demo_binding(m.id) IS NOT NULL`
-- (one query: see Cost in the header; H21-T24 compares it with that composition in every probed state). The marker row already carries
-- this database's OID, so the binding matches when its database_oid and provisioner_oid equal the marker's and, if it carries a
-- system_identifier, the readable one (demo_binding_matches). The 039 branch is the same test as in 039; both facts are scalar sub-selects
-- (evaluated at most once, never by the planner), and the hosted branch is tried first.
CREATE OR REPLACE FUNCTION foundation.live_synthetic_marker() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT m.id FROM foundation.synthetic_isolation_marker m
    WHERE m.database_oid=(SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname=current_database())
      AND ((m.provisioner_oid=(SELECT foundation.hosted_provisioner_oid())                          -- 107 hosted branch
            AND EXISTS (SELECT 1 FROM (SELECT x.database_oid, x.provisioner_oid, x.system_identifier, x.valid_until
                                       FROM foundation.demo_environment_binding x WHERE x.marker_id=m.id ORDER BY x.epoch DESC LIMIT 1) b
                        WHERE clock_timestamp() < b.valid_until AND b.database_oid=m.database_oid AND b.provisioner_oid=m.provisioner_oid
                          AND (b.system_identifier IS NULL OR b.system_identifier=(SELECT foundation.demo_system_identifier()))))
           OR m.provisioner_oid=(SELECT foundation.synthetic_provisioner_oid()));                    -- 039 branch
END;

-- ---------------------------------------------------------------- 5. the release unit caller and the arm token (accident guards)
-- The caller owns the marker table and this backend holds the release unit's pg_advisory_xact_lock(63010, 1).
CREATE FUNCTION foundation.demo_release_unit_caller() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles o ON o.oid=c.relowner
                   WHERE c.oid='foundation.synthetic_isolation_marker'::regclass AND o.rolname=current_user)
       AND EXISTS (SELECT 1 FROM pg_catalog.pg_locks l WHERE l.locktype='advisory' AND l.pid=pg_backend_pid() AND l.granted AND l.mode='ExclusiveLock'
                   AND l.database=(SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname=current_database())
                   AND l.classid=63010::oid AND l.objid=1::oid AND l.objsubid=2);
END;
REVOKE ALL ON FUNCTION foundation.demo_release_unit_caller() FROM PUBLIC;

-- The transaction-local token arm sets around its own inserts (never a proof: R6).
CREATE FUNCTION foundation.demo_write_admitted(p_what text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT foundation.demo_release_unit_caller()
       AND coalesce(current_setting('core10.demo_environment_write', true), '') = p_what||':'||txid_current()::text;
END;
REVOKE ALL ON FUNCTION foundation.demo_write_admitted(text) FROM PUBLIC;

-- ---------------------------------------------------------------- 6. 039 stamp trigger: the hosted branch (guard change 3)
CREATE OR REPLACE FUNCTION foundation.stamp_synthetic_marker() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE prov oid := foundation.synthetic_provisioner_oid();
BEGIN
    IF prov IS NULL OR (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname=current_user) IS DISTINCT FROM prov THEN
        -- 107 hosted branch: only the marker table's owner inside arm_demo_environment, with the hosted provisioner shape
        prov := NULL;
        IF foundation.demo_write_admitted('arm') THEN
            prov := foundation.hosted_provisioner_oid();
        END IF;
        IF prov IS NULL THEN
            RAISE EXCEPTION 'an isolation marker can be written only by the least-privileged synthetic provisioning role' USING ERRCODE='42501';
        END IF;
    END IF;
    NEW.database_oid := (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname=current_database());   -- server-attested; caller values discarded
    NEW.provisioner_oid := prov;
    NEW.created_at := clock_timestamp();
    NEW.singleton := true;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 7. the binding stamp; immutability
CREATE FUNCTION foundation.stamp_demo_binding() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE prov oid := foundation.hosted_provisioner_oid(); idn record;
BEGIN
    IF NOT foundation.demo_write_admitted('arm') OR prov IS NULL
       OR NOT EXISTS (SELECT 1 FROM foundation.synthetic_isolation_marker m WHERE m.id=NEW.marker_id AND m.provisioner_oid=prov) THEN
        RAISE EXCEPTION 'a demo environment binding is written only by foundation.arm_demo_environment for the hosted marker' USING ERRCODE='42501';
    END IF;
    IF NEW.valid_until IS NULL OR NEW.valid_until <= clock_timestamp() OR NEW.valid_until > clock_timestamp() + interval '90 days' THEN
        RAISE EXCEPTION 'valid_until must be after now and at most 90 days ahead (CORE10 control Q4)' USING ERRCODE='22023';
    END IF;
    SELECT * INTO idn FROM foundation.demo_environment_identity();
    NEW.database_oid := idn.database_oid;                -- server-attested; caller values discarded
    NEW.provisioner_oid := idn.provisioner_oid;
    NEW.system_identifier := idn.system_identifier;      -- NULL when pg_control_system() is not executable (Q2 fallback)
    NEW.epoch := coalesce((SELECT max(b.epoch) FROM foundation.demo_environment_binding b WHERE b.marker_id=NEW.marker_id), 0) + 1;
    NEW.created_at := clock_timestamp();
    NEW.binding_digest := encode(sha256(convert_to(jsonb_build_object(
        'id', NEW.id, 'marker_id', NEW.marker_id, 'epoch', NEW.epoch, 'database_oid', NEW.database_oid::text,
        'provisioner_oid', NEW.provisioner_oid::text, 'system_identifier', NEW.system_identifier::text,
        'project_ref_claim', NEW.project_ref_claim, 'deployment_commit', NEW.deployment_commit,
        'valid_until', to_char(NEW.valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'created_at', to_char(NEW.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))::text, 'UTF8')), 'hex');
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION foundation.stamp_demo_binding() FROM PUBLIC;
CREATE TRIGGER stamp_binding BEFORE INSERT ON foundation.demo_environment_binding FOR EACH ROW EXECUTE FUNCTION foundation.stamp_demo_binding();
CREATE TRIGGER immutable_binding BEFORE UPDATE OR DELETE ON foundation.demo_environment_binding FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_binding_truncate BEFORE TRUNCATE ON foundation.demo_environment_binding FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 8. arm (SECURITY INVOKER; release unit only)
CREATE FUNCTION foundation.require_demo_release_unit() RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles o ON o.oid=c.relowner
                   WHERE c.oid='foundation.synthetic_isolation_marker'::regclass AND o.rolname=current_user) THEN
        RAISE EXCEPTION 'only the owner of the isolation marker (the migration owner) may arm' USING ERRCODE='42501';
    END IF;
    IF NOT foundation.demo_release_unit_caller() THEN
        RAISE EXCEPTION 'arm runs only inside a release unit holding pg_advisory_xact_lock(63010, 1)' USING ERRCODE='55000';
    END IF;
END $$;
REVOKE ALL ON FUNCTION foundation.require_demo_release_unit() FROM PUBLIC;

-- createrole_self_grant is pinned empty (review N6): a session default of 'set,inherit' would add a second, SET/INHERIT membership row to
-- the role arm creates, and the Q1 shape (exactly one ADMIN-only row) would refuse it.
CREATE FUNCTION foundation.arm_demo_environment(p_project_ref text, p_commit text, p_valid_until timestamptz) RETURNS char(64)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp SET createrole_self_grant='' AS $$
DECLARE prov oid; mk uuid; mk_prov oid; d char(64); sid bigint;
BEGIN
    PERFORM foundation.require_demo_release_unit();
    IF foundation.synthetic_provisioner_oid() IS NOT NULL THEN
        RAISE EXCEPTION 'the local (039) synthetic provisioner exists here: the hosted demo binding is refused' USING ERRCODE='55000';
    END IF;
    IF p_project_ref IS NULL OR p_project_ref COLLATE "C" !~ '^[a-z0-9][a-z0-9-]{2,62}$' OR p_commit IS NULL OR p_commit COLLATE "C" !~ '^[0-9a-f]{40}$' THEN
        RAISE EXCEPTION 'project ref claim and the 40-hex deployment commit are required' USING ERRCODE='22023';
    END IF;
    IF p_valid_until IS NULL OR p_valid_until <= clock_timestamp() OR p_valid_until > clock_timestamp() + interval '90 days' THEN
        RAISE EXCEPTION 'valid_until must be after now and at most 90 days ahead (CORE10 control Q4)' USING ERRCODE='22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='c10_synthetic_provisioner') THEN
        CREATE ROLE c10_synthetic_provisioner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
    END IF;
    prov := foundation.hosted_provisioner_oid();
    IF prov IS NULL THEN
        RAISE EXCEPTION 'c10_synthetic_provisioner does not have the hosted shape (exactly one ADMIN membership of the non-superuser marker owner, granted by OID 10)' USING ERRCODE='42501';
    END IF;
    PERFORM set_config('core10.demo_environment_write', 'arm:'||txid_current()::text, true);
    SELECT m.id, m.provisioner_oid INTO mk, mk_prov FROM foundation.synthetic_isolation_marker m;
    IF mk IS NULL THEN
        INSERT INTO foundation.synthetic_isolation_marker (id, database_oid, provisioner_oid, purpose_digest, created_at)
        VALUES (gen_random_uuid(), 0, 0, encode(sha256(convert_to('CORE10/H-2.1/hosted-demo-marker/v1/'||current_database(), 'UTF8')), 'hex'), clock_timestamp())
        RETURNING id INTO mk;
    ELSIF mk_prov IS DISTINCT FROM prov THEN
        RAISE EXCEPTION 'the marker of this database was stamped by another provisioning role; it cannot be re-armed' USING ERRCODE='55000';
    END IF;
    INSERT INTO foundation.demo_environment_binding (id, marker_id, epoch, database_oid, provisioner_oid, system_identifier, project_ref_claim,
                                                     deployment_commit, valid_until, created_at, binding_digest)
    VALUES (gen_random_uuid(), mk, 1, 0, 0, NULL, p_project_ref, p_commit, p_valid_until, clock_timestamp(), repeat('0', 64))
    RETURNING binding_digest, system_identifier INTO d, sid;
    PERFORM set_config('core10.demo_environment_write', '', true);
    IF foundation.live_synthetic_marker() IS DISTINCT FROM mk THEN
        RAISE EXCEPTION 'the armed marker is not live' USING ERRCODE='55000';
    END IF;
    -- live as c10_definer sees it too (L-1): a stamped system_identifier must be one the definer can read. Since round 2 (S1) this cannot
    -- fail (demo_system_identifier stamps nothing c10_definer cannot read); kept as a belt-and-braces check of that invariant at arm time.
    IF sid IS NOT NULL AND NOT has_function_privilege('c10_definer', 'pg_catalog.pg_control_system()', 'EXECUTE') THEN
        RAISE EXCEPTION 'the binding carries a system_identifier c10_definer cannot read; the marker would be HELD for the console' USING ERRCODE='55000';
    END IF;
    RETURN d;
END $$;
REVOKE ALL ON FUNCTION foundation.arm_demo_environment(text, text, timestamptz) FROM PUBLIC;

-- ---------------------------------------------------------------- 9. read-back for the Project status screen (api, owner c10_definer)
CREATE FUNCTION api.demo_environment_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp
BEGIN ATOMIC
    SELECT jsonb_build_object('live', l.id IS NOT NULL, 'epoch', b.epoch, 'binding_digest', b.binding_digest,
                              'valid_until', to_char(b.valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (SELECT foundation.live_demo_binding(m.id) AS id FROM foundation.synthetic_isolation_marker m
                       WHERE m.id=foundation.live_synthetic_marker()) l ON true
    LEFT JOIN LATERAL (SELECT x.epoch, x.binding_digest, x.valid_until FROM foundation.demo_environment_binding x
                       ORDER BY x.epoch DESC LIMIT 1) b ON true;
END;
ALTER FUNCTION api.demo_environment_status() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.demo_environment_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.demo_environment_status() TO c10_app_reader, c10_app_writer;

-- ---------------------------------------------------------------- 10. the restricted definer reads (039 pattern); nothing else
GRANT EXECUTE ON FUNCTION foundation.hosted_provisioner_oid(), foundation.demo_system_identifier(), foundation.demo_environment_identity(),
    foundation.demo_binding_matches(oid,oid,bigint,oid,oid,bigint), foundation.live_demo_binding(uuid) TO c10_definer;
GRANT SELECT ON foundation.demo_environment_binding TO c10_definer;
CREATE POLICY c10_definer_select ON foundation.demo_environment_binding FOR SELECT TO c10_definer USING (true);
