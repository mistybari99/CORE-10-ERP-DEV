-- S05C-0001/0008. Selected base table contracts /tables/158, 282, 283, 323.
-- Synthetic private storage facts only. A profile reference grants no applicability.
\set ON_ERROR_STOP on
CREATE OR REPLACE FUNCTION pg_temp.fid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.associate(n int, tenant int, business int, entity int, since timestamptz, until_date timestamptz)
RETURNS void LANGUAGE sql AS $$
    INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
    VALUES (pg_temp.fid(n),pg_temp.fid(tenant),1,now(),now(),pg_temp.fid(business),pg_temp.fid(entity),since,until_date)
$$;
CREATE FUNCTION pg_temp.business_scope(n int, tenant int, business int, entity int, since timestamptz, until_date timestamptz)
RETURNS void LANGUAGE sql AS $$
    INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to)
    VALUES (pg_temp.fid(n),pg_temp.fid(tenant),'BUSINESS',pg_temp.fid(entity),pg_temp.fid(business),since,until_date)
$$;

\if :seed_business_scope
BEGIN;
INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state)
VALUES (pg_temp.fid(1201),1,now(),now(),'synthetic',jsonb_build_object(
    'family','PROFILE','schema_version','profile.v1','artifact_hash',repeat('a',64),'effective_from','2026-01-01T00:00:00Z',
    'parameters',jsonb_build_object('profile_key','synthetic','required_methods','["fixture"]'::jsonb,
        'conditional_methods','[]'::jsonb,'excluded_methods','[]'::jsonb,'pack_version_ids','[]'::jsonb,
        'proof_id',pg_temp.fid(1299))), 'READY');
INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
    SELECT pg_temp.fid(n),pg_temp.fid(t),1,now(),now(),'Synthetic business',pg_temp.fid(1201),'ACTIVE',k
    FROM (VALUES (1210,3,'setup-a'),(1211,3,'setup-b'),(1212,4,'setup-a')) AS f(n,t,k);
SELECT pg_temp.associate(1220,3,1210,1001,'2026-01-01Z','2026-02-01Z');
SELECT pg_temp.associate(1221,3,1210,1002,'2026-02-01Z',NULL);
SELECT pg_temp.business_scope(1230,3,1210,1001,'2026-01-02Z','2026-02-01Z');
SELECT pg_temp.business_scope(1231,3,1210,1002,'2026-02-01Z',NULL);
SELECT pg_temp.associate(1222,3,1211,1002,'2026-01-01Z',NULL);
SELECT pg_temp.associate(1223,4,1212,1003,'2026-01-01Z',NULL);
COMMIT;
\endif

BEGIN;
CREATE FUNCTION pg_temp.denied(stmt text, code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE stmt;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE=code THEN RETURN; END IF;
        RAISE;
    END;
    RAISE EXCEPTION 'Expected SQLSTATE % for %',code,stmt;
END $$;
CREATE FUNCTION pg_temp.bad_definition(def jsonb) RETURNS void LANGUAGE sql AS $$
    INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state)
    VALUES (pg_temp.fid(1202),2,now(),now(),'synthetic',def,'DRAFT')
$$;
DO $test$
DECLARE
    base jsonb := (SELECT definition FROM pro.profile_version WHERE id=pg_temp.fid(1201));
    bad jsonb;
BEGIN
    FOREACH bad IN ARRAY ARRAY[base || '{"surprise":true}',base - 'artifact_hash',
        jsonb_set(base,'{parameters,required_methods}','[1]'),jsonb_set(base,'{parameters,required_methods}','["x","x"]'),
        jsonb_set(base,'{parameters,pack_version_ids}','["unknown"]'),jsonb_set(base,'{parameters,proof_id}','null'),
        jsonb_set(base,'{parameters,profile_key}','"different"'),jsonb_set(base,'{effective_from}','"2026-02-30T10:00:00Z"')] LOOP
        PERFORM pg_temp.denied(format('SELECT pg_temp.bad_definition(%L::jsonb)',bad),'23514');
    END LOOP;
END $test$;
-- A version remains immutable before any business starts to reference it.
SELECT pg_temp.bad_definition(definition) FROM pro.profile_version WHERE id=pg_temp.fid(1201);
SELECT pg_temp.denied($q$DELETE FROM pro.profile_version WHERE id=pg_temp.fid(1202)$q$,'23514');
SELECT pg_temp.denied($q$UPDATE pro.profile_version SET definition=jsonb_set(definition,'{parameters,required_methods}','[]') WHERE id=pg_temp.fid(1201)$q$,'23514');
-- ProvisionBusiness records the selected version. ActivateProfile creates separate
-- qualified assignments; a second valid platform version cannot rewrite setup.
SELECT pg_temp.denied($q$UPDATE org.business SET profile_version_id=pg_temp.fid(1202) WHERE id=pg_temp.fid(1210)$q$,'23514');
SELECT pg_temp.denied($q$INSERT INTO org.business(id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
    VALUES(pg_temp.fid(1219),pg_temp.fid(3),1,now(),now(),'No profile',pg_temp.fid(1290),'ACTIVE','missing-profile')$q$,'23503');
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM org.business WHERE id=pg_temp.fid(1210) AND profile_version_id=pg_temp.fid(1201)) THEN
        RAISE EXCEPTION 'Original business provisioning profile lost';
    END IF;
END $$;
SELECT pg_temp.denied($q$UPDATE org.business SET setup_key='another' WHERE id=pg_temp.fid(1210)$q$,'23514');
SELECT pg_temp.denied($q$SELECT pg_temp.associate(1229,3,1210,1002,'2026-01-30Z','2026-02-02Z')$q$,'23P01');
SELECT pg_temp.denied($q$SELECT pg_temp.associate(1229,4,1212,1001,'2025-01-01Z','2025-02-01Z')$q$,'23503');
SELECT pg_temp.denied($q$SELECT pg_temp.associate(1229,3,1212,1002,'2025-01-01Z','2025-02-01Z')$q$,'23503');
SELECT pg_temp.denied($q$SELECT pg_temp.associate(1229,3,1210,1001,'2025-01-01Z','2025-01-01Z')$q$,'23514');
SELECT pg_temp.denied($q$UPDATE org.business_entity SET entity_id=pg_temp.fid(1002) WHERE id=pg_temp.fid(1220)$q$,'23514');
SELECT pg_temp.denied($q$DELETE FROM org.business_entity WHERE id=pg_temp.fid(1220)$q$,'23503');
SELECT pg_temp.denied($q$UPDATE org.business_entity SET valid_to='2026-01-29Z' WHERE id=pg_temp.fid(1220)$q$,'23514');
SELECT pg_temp.denied($q$SELECT pg_temp.business_scope(1250,3,1210,1001,'2026-01-31Z','2026-02-02Z')$q$,'23514');
SELECT pg_temp.denied($q$SELECT pg_temp.business_scope(1250,3,1210,1001,'2026-03-01Z',NULL)$q$,'23514');
SELECT pg_temp.denied($q$SELECT pg_temp.business_scope(1250,4,1212,1002,'2026-03-01Z',NULL)$q$,'23514');
SELECT pg_temp.denied($q$SELECT pg_temp.business_scope(1250,3,1212,1002,'2026-03-01Z',NULL)$q$,'23514');
SELECT pg_temp.denied($q$SELECT pg_temp.business_scope(1250,3,1210,1002,'2026-03-01Z',NULL)$q$,'23P01');
SELECT pg_temp.denied($q$UPDATE iam.scope_registry SET business_id=pg_temp.fid(1211) WHERE id=pg_temp.fid(1231)$q$,'23514');
SELECT pg_temp.denied($q$UPDATE iam.scope_registry SET valid_to=NULL WHERE id=pg_temp.fid(1230)$q$,'23514');
-- A narrow, adjacent replacement preserves the earlier dated association and scope.
UPDATE iam.scope_registry SET valid_to='2027-01-01Z' WHERE id=pg_temp.fid(1231);
UPDATE org.business_entity SET valid_to='2027-01-01Z' WHERE id=pg_temp.fid(1221);
SELECT pg_temp.associate(1229,3,1210,1001,'2027-01-01Z',NULL);
SELECT pg_temp.business_scope(1239,3,1210,1001,'2027-01-01Z',NULL);
DO $test$ BEGIN
    IF (SELECT count(*) FROM iam.scope_registry WHERE id IN (pg_temp.fid(1230),pg_temp.fid(1231),pg_temp.fid(1239))) <> 3
       OR NOT EXISTS (SELECT FROM org.business_entity WHERE id=pg_temp.fid(1220) AND entity_id=pg_temp.fid(1001)) THEN
        RAISE EXCEPTION 'Earlier assignment or dated scope was lost';
    END IF;
END $test$;
ROLLBACK;

BEGIN;
DO $test$
DECLARE
    exact_scope uuid := pg_temp.fid(1231);
    stored regclass;
BEGIN
    IF org.current_business_scope(pg_temp.fid(3),pg_temp.fid(1002),pg_temp.fid(1210)) IS DISTINCT FROM exact_scope
        OR org.current_business_scope(pg_temp.fid(3),pg_temp.fid(1001),pg_temp.fid(1210)) IS NOT NULL
        OR org.current_business_scope(pg_temp.fid(4),pg_temp.fid(1002),pg_temp.fid(1210)) IS NOT NULL THEN
        RAISE EXCEPTION 'Effective qualified lookup mismatch';
    END IF;
    UPDATE org.business SET state='PAUSED' WHERE id=pg_temp.fid(1210);
    IF org.current_business_scope(pg_temp.fid(3),pg_temp.fid(1002),pg_temp.fid(1210)) IS NOT NULL THEN
        RAISE EXCEPTION 'Paused business resolved';
    END IF;
    FOREACH stored IN ARRAY ARRAY['org.business'::regclass,'org.business_entity'::regclass,'pro.profile_version'::regclass] LOOP
        IF has_table_privilege('b01_untrusted',stored,'SELECT,INSERT,UPDATE,DELETE')
           OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=stored) THEN
            RAISE EXCEPTION 'Unexpected exposure of %',stored;
        END IF;
    END LOOP;
    IF has_function_privilege('b01_untrusted','org.current_business_scope(uuid,uuid,uuid)','EXECUTE') THEN
        RAISE EXCEPTION 'Private scope lookup exposed';
    END IF;
END $test$;
ROLLBACK;
