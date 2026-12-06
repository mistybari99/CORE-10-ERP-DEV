-- B02 signed-subject membership substrate. Selected master/current/01_TABLE_DESIGN_CANDIDATE.json
-- /tables/155, base definition f2b8c4ee491fe05f29bc24beaa28a9be0b6cbcd951483f1a44ea54b52047a145.
-- S05C-0002 binds the verified subject to server memberships; S05C-0005 uses execution time.
CREATE FUNCTION pg_temp.fid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
\if :seed_membership
INSERT INTO iam.membership
    (id, tenant_id, version, created_at, updated_at, principal_id, scope_id, valid_from, state)
VALUES (pg_temp.fid(801), pg_temp.fid(3), 1, now(), now(), pg_temp.fid(1), pg_temp.fid(5),
        '2026-01-01Z', 'ACTIVE');
\endif

-- Every trial sees the previously persisted membership. All mutations below roll back.
BEGIN;
CREATE FUNCTION pg_temp.check_membership(expected uuid, subject text DEFAULT 'synthetic-b01',
                                         tenant integer DEFAULT 3, scope integer DEFAULT 5)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    matches uuid[];
BEGIN
    SELECT array_agg(membership_id) INTO matches
    FROM iam.current_root_membership(subject, pg_temp.fid(tenant), pg_temp.fid(scope)) AS resolved;
    IF matches IS DISTINCT FROM (CASE WHEN expected IS NOT NULL THEN ARRAY[expected] END) THEN
        RAISE EXCEPTION 'membership mismatch, expected %, got %', expected, matches;
    END IF;
    IF EXISTS (SELECT FROM iam.current_root_membership(subject, pg_temp.fid(tenant), pg_temp.fid(scope))
               WHERE principal_id IS DISTINCT FROM pg_temp.fid(1)) THEN
        RAISE EXCEPTION 'wrong resolved principal';
    END IF;
END $$;
DO $test$
DECLARE
    t timestamptz := statement_timestamp();
    m uuid := pg_temp.fid(801);
BEGIN
    PERFORM pg_temp.check_membership(m);
    PERFORM pg_temp.check_membership(NULL, NULL);
    PERFORM pg_temp.check_membership(NULL, 'Synthetic-B01');
    PERFORM pg_temp.check_membership(NULL, 'synthetic-b01', 4, 5);
    PERFORM pg_temp.check_membership(NULL, 'synthetic-b01', 3, 85);
    INSERT INTO iam.principal VALUES (pg_temp.fid(802), 1, t, t, 'synthetic-other', 'ACTIVE');
    PERFORM pg_temp.check_membership(NULL, 'synthetic-other');
    UPDATE iam.membership SET valid_from=t WHERE id=m;
    PERFORM pg_temp.check_membership(m);
    UPDATE iam.membership SET valid_from=t+interval '1 second' WHERE id=m;
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.membership SET valid_from=t-interval '2 days', valid_to=t WHERE id=m;
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.membership SET valid_to=t+interval '1 second' WHERE id=m;
    PERFORM pg_temp.check_membership(m);
    UPDATE iam.scope_registry SET valid_to=t WHERE id=pg_temp.fid(5);
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.scope_registry SET valid_to=NULL, valid_from=t+interval '1 second' WHERE id=pg_temp.fid(5);
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.scope_registry SET valid_from=t WHERE id=pg_temp.fid(5);
    PERFORM pg_temp.check_membership(m);
    UPDATE iam.principal SET state='REVOKED' WHERE id=pg_temp.fid(1);
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.principal SET state='ACTIVE' WHERE id=pg_temp.fid(1);
    -- M045: SUSPENDED is a projection of sas.tenant_lifecycle (direct writes refused); any non-ACTIVE state proves the same read.
    UPDATE sas.tenant SET state='OFFBOARD_PENDING' WHERE id=pg_temp.fid(3);
    PERFORM pg_temp.check_membership(NULL);
    UPDATE sas.tenant SET state='ACTIVE' WHERE id=pg_temp.fid(3);
    UPDATE iam.membership SET state='REVOKED' WHERE id=m;
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.membership SET state='unknown' WHERE id=m;
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.membership SET state='ACTIVE' WHERE id=m;
    BEGIN
        UPDATE iam.membership SET tenant_id=pg_temp.fid(4) WHERE id=m;
        RAISE EXCEPTION 'cross-tenant scope FK accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        UPDATE iam.membership SET valid_to=valid_from WHERE id=m;
        RAISE EXCEPTION 'empty interval accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO iam.membership
        (id, tenant_id, version, created_at, updated_at, principal_id, scope_id, valid_from, state)
        VALUES (pg_temp.fid(803),pg_temp.fid(3),1,t,t,pg_temp.fid(1),pg_temp.fid(5),t,'ACTIVE');
    PERFORM pg_temp.check_membership(NULL);
    UPDATE iam.membership SET state='REVOKED' WHERE id=pg_temp.fid(803);
    PERFORM pg_temp.check_membership(NULL);
    BEGIN
        UPDATE iam.membership SET valid_from=t WHERE id=m;
        RAISE EXCEPTION 'duplicate effective start accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
END $test$;
DO $test$
DECLARE
    fn regprocedure := 'iam.current_root_membership(text,uuid,uuid)'::regprocedure;
BEGIN
    IF (SELECT prosecdef FROM pg_proc WHERE oid=fn)
       OR has_function_privilege('b01_untrusted',fn,'EXECUTE')
       OR has_table_privilege('b01_untrusted','iam.membership','SELECT,INSERT,UPDATE,DELETE')
       OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
               WHERE oid='iam.membership'::regclass) THEN
        RAISE EXCEPTION 'membership ACL or RLS mismatch';
    END IF;
END $test$;
GRANT USAGE ON SCHEMA iam TO b01_untrusted;
GRANT SELECT ON iam.membership TO b01_untrusted;
SET LOCAL ROLE b01_untrusted;
DO $test$ BEGIN
    IF EXISTS (SELECT FROM iam.membership) THEN RAISE EXCEPTION 'membership RLS leaked a row'; END IF;
    BEGIN
        PERFORM * FROM iam.current_root_membership('synthetic-b01',NULL,NULL);
        RAISE EXCEPTION 'untrusted membership reader executed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
ROLLBACK;
