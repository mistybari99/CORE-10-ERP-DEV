-- OD-03 / ProvisionLegalEntity (0.4), S05C-0001/0008/0040.
-- Scope and legal-entity definitions in master/current/01_TABLE_DESIGN_CANDIDATE.json
-- have source digests eba1caf4176f9d100cdb0280117609bbaf319b606e86c8114b2862458f4ccaef
-- and c830809e6b38e6de47ba5644cbd547ae04264d63eb54bd98dc339582a7ab6f2b.
\set ON_ERROR_STOP on
CREATE OR REPLACE FUNCTION pg_temp.fid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
CREATE FUNCTION pg_temp.entity(n integer, tenant integer, setup text,
                               jurisdiction text, registration text) RETURNS void LANGUAGE sql AS $$
    INSERT INTO org.legal_entity
        (id, tenant_id, version, created_at, updated_at, legal_name, registration_ref,
         base_currency, state, setup_key, jurisdiction_key, effective_from)
    VALUES (pg_temp.fid(n), pg_temp.fid(tenant), 1, now(), now(), 'Synthetic legal name',
            registration, 'BDT', 'ACTIVE', setup, jurisdiction, '2026-01-01Z')
$$;
CREATE FUNCTION pg_temp.entity_scope(n integer, tenant integer, entity integer,
                                     since timestamptz, until_time timestamptz) RETURNS void LANGUAGE sql AS $$
    INSERT INTO iam.scope_registry (id, tenant_id, scope_kind, entity_id, valid_from, valid_to)
    VALUES (pg_temp.fid(n), pg_temp.fid(tenant), 'ENTITY', pg_temp.fid(entity), since, until_time)
$$;
\if :seed_legal_entity
BEGIN;
SELECT pg_temp.entity(1001, 3, 'legal-1', 'BD', NULL);
SELECT pg_temp.entity(1002, 3, 'legal-2', 'BD', NULL);
SELECT pg_temp.entity(1003, 4, 'legal-1', 'BD', NULL);
SELECT pg_temp.entity_scope(1011, 3, 1001, '2026-01-01Z', '2026-02-01Z');
SELECT pg_temp.entity_scope(1012, 3, 1001, '2026-02-01Z', NULL);
SELECT pg_temp.entity_scope(1013, 3, 1002, '2026-01-01Z', NULL);
COMMIT;
\endif

BEGIN;
CREATE FUNCTION pg_temp.expect_denial(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE statement;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = expected THEN RETURN; END IF;
        RAISE;
    END;
    RAISE EXCEPTION 'Expected SQLSTATE % for %', expected, statement;
END
$$;
DO $$
DECLARE
    boundary timestamptz := '2026-02-01Z';
    current_scope uuid;
BEGIN
    SELECT id INTO STRICT current_scope FROM iam.scope_registry
        WHERE tenant_id = pg_temp.fid(3) AND entity_id = pg_temp.fid(1001)
          AND tstzrange(valid_from, valid_to, '[)') @> boundary;
    IF current_scope <> pg_temp.fid(1012) THEN RAISE EXCEPTION 'Incorrect effective entity scope'; END IF;
    IF NOT EXISTS (SELECT FROM ops.command_receipt WHERE id=pg_temp.fid(7) AND scope_id=pg_temp.fid(5))
       OR NOT EXISTS (SELECT FROM int.outbox WHERE id=pg_temp.fid(10)) THEN
        RAISE EXCEPTION 'Original intake evidence missing';
    END IF;
    IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='org.legal_entity'::regclass)
        THEN RAISE EXCEPTION 'Legal entity must use forced RLS'; END IF;
END $$;

DO $$
DECLARE
    fixture_tenant uuid := pg_temp.fid(3);
    entity uuid := pg_temp.fid(1001);
BEGIN
    IF org.current_entity_scope(fixture_tenant, entity) IS DISTINCT FROM pg_temp.fid(1012)
       OR org.current_entity_scope(pg_temp.fid(4), entity) IS NOT NULL
       OR org.current_entity_scope(fixture_tenant, pg_temp.fid(1003)) IS NOT NULL THEN
        RAISE EXCEPTION 'Current entity scope lookup lost its exact tenant or effective interval';
    END IF;
    UPDATE org.legal_entity SET effective_from=statement_timestamp()+interval '1 day' WHERE id=entity;
    IF org.current_entity_scope(fixture_tenant, entity) IS NOT NULL THEN RAISE EXCEPTION 'Future entity resolved'; END IF;
    UPDATE org.legal_entity SET effective_from='2026-01-01Z', state='INACTIVE' WHERE id=entity;
    IF org.current_entity_scope(fixture_tenant, entity) IS NOT NULL THEN RAISE EXCEPTION 'Inactive entity resolved'; END IF;
    UPDATE org.legal_entity SET state='ACTIVE' WHERE id=entity;
    UPDATE sas.tenant SET state='SUSPENDED' WHERE id=fixture_tenant;
    IF org.current_entity_scope(fixture_tenant, entity) IS NOT NULL THEN RAISE EXCEPTION 'Suspended tenant resolved'; END IF;
END $$;

SELECT pg_temp.entity(1020, 3, 'legal-a', 'BD', 'registered-1');
SELECT pg_temp.entity(1021, 3, 'legal-b', 'OTHER-SYNTHETIC', 'registered-1');
SELECT pg_temp.entity(1022, 4, 'legal-a', 'BD', 'registered-1');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity(1023,3,'legal-c','BD','registered-1')$q$,'23505');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity(1023,3,'legal-1','BD',NULL)$q$,'23505');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity(1023,3000,'new','BD',NULL)$q$,'23503');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity(1023,3,'','BD',NULL)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity(1023,3,'new','invalid jurisdiction',NULL)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity(1023,3,'new','BD','')$q$,'23514');
SELECT pg_temp.expect_denial($q$UPDATE org.legal_entity SET base_currency='bdt' WHERE id=pg_temp.fid(1001)$q$,'23514');
SELECT pg_temp.expect_denial($q$UPDATE org.legal_entity SET legal_name='' WHERE id=pg_temp.fid(1001)$q$,'23514');
SELECT pg_temp.expect_denial($q$UPDATE org.legal_entity SET version=-1 WHERE id=pg_temp.fid(1001)$q$,'23514');

SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity_scope(1030,3,1003,'2026-03-01Z',NULL)$q$,'23503');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity_scope(1030,4,1001,'2026-03-01Z',NULL)$q$,'23503');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity_scope(1030,3,NULL,'2026-03-01Z',NULL)$q$,'23514');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity_scope(1030,3,1001,'2026-01-15Z','2026-02-15Z')$q$,'23P01');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.entity_scope(1030,4,1003,'2026-03-01Z','2026-03-01Z')$q$,'23514');
SELECT pg_temp.expect_denial($q$DELETE FROM org.legal_entity WHERE id=pg_temp.fid(1001)$q$,'23503');
SELECT pg_temp.expect_denial($q$UPDATE iam.scope_registry SET entity_id=pg_temp.fid(1001) WHERE id=pg_temp.fid(5)$q$,'23514');
SELECT pg_temp.expect_denial($q$UPDATE iam.scope_registry SET business_id=pg_temp.fid(1003) WHERE id=pg_temp.fid(1012)$q$,'23514');
SELECT pg_temp.expect_denial($q$UPDATE iam.scope_registry SET scope_kind='SITE' WHERE id=pg_temp.fid(1012)$q$,'23514');
SELECT pg_temp.expect_denial($q$INSERT INTO iam.scope_registry(id,tenant_id,scope_kind,valid_from)
    VALUES (pg_temp.fid(1031),pg_temp.fid(3),'TENANT','2026-03-01Z')$q$,'23P01');

CREATE ROLE b02_legal_fixture_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
DO $$ BEGIN
    IF has_function_privilege('b02_legal_fixture_reader', 'org.current_entity_scope(uuid,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Private scope lookup exposed';
    END IF;
END $$;
SET LOCAL ROLE b02_legal_fixture_reader;
DO $$
BEGIN
    BEGIN
        PERFORM 1 FROM org.legal_entity;
        RAISE EXCEPTION 'Direct legal entity read was permitted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        DELETE FROM org.legal_entity WHERE false;
        RAISE EXCEPTION 'Direct legal entity mutation was permitted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;
ROLLBACK;
