-- Synthetic authority-revision storage. The surrounding harness supplies B01
-- fixtures, membership 801, and grant 901. All changes in this file roll back.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.fid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.check_failure(code text, query text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE query;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = code THEN RETURN; END IF;
        RAISE;
    END;
    RAISE EXCEPTION 'expected SQLSTATE % from %',code,query;
END $$;
SELECT 'iam.authority_revision'::regclass;
INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from)
VALUES (pg_temp.fid(1404),pg_temp.fid(4),'TENANT','2026-01-01Z');
INSERT INTO ops.occurrence
    (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,
     actor_id,occurred_at,submitted_at,state)
SELECT pg_temp.fid(n),pg_temp.fid(CASE WHEN n=1419 THEN 4 ELSE 3 END),1,now(),now(),
       'fixture.authority',n::text,repeat('a',64),pg_temp.fid(1),now(),now(),'CAPTURED'
FROM generate_series(1410,1419) n;
DO $test$
DECLARE
    tenant uuid:=pg_temp.fid(3); scope uuid:=pg_temp.fid(5); grant_id uuid:=pg_temp.fid(901);
    entry iam.authority_revision; replay iam.authority_revision;
    kinds text[]:=ARRAY['GRANT','DELEGATE','EXPIRE','RESTRICT','REVOKE'];
    prior bigint;
BEGIN
    SELECT coalesce(max(epoch),0) INTO prior FROM iam.authority_revision
        WHERE tenant_id=tenant AND scope_id=scope;
    FOR i IN 1..5 LOOP
        IF kinds[i]='REVOKE' THEN
            UPDATE iam.authority_grant SET revoked_at=statement_timestamp() WHERE id=grant_id;
        END IF;
        SELECT * INTO entry FROM iam.record_authority_revision(tenant,scope,pg_temp.fid(1409+i),kinds[i],
            CASE WHEN kinds[i]='REVOKE' THEN grant_id END);
        SELECT * INTO replay FROM iam.record_authority_revision(tenant,scope,pg_temp.fid(1409+i),kinds[i],
            CASE WHEN kinds[i]='REVOKE' THEN grant_id END);
        IF entry.id IS NULL OR entry IS DISTINCT FROM replay OR entry.epoch<>prior+i
           OR entry.actor_id IS DISTINCT FROM pg_temp.fid(1) THEN
            RAISE EXCEPTION 'revision identity, actor, ordering or replay mismatch for %',kinds[i];
        END IF;
    END LOOP;
    PERFORM pg_temp.check_failure('23514',$q$SELECT iam.record_authority_revision(pg_temp.fid(3),
        pg_temp.fid(5),pg_temp.fid(1410),'RESTRICT',NULL)$q$);
    PERFORM pg_temp.check_failure('23503',$q$SELECT iam.record_authority_revision(pg_temp.fid(3),
        pg_temp.fid(1404),pg_temp.fid(1417),'GRANT',NULL)$q$);
    PERFORM pg_temp.check_failure('23503',$q$SELECT iam.record_authority_revision(pg_temp.fid(3),
        pg_temp.fid(5),pg_temp.fid(1419),'GRANT',NULL)$q$);
    PERFORM pg_temp.check_failure('23503',$q$SELECT iam.record_authority_revision(pg_temp.fid(4),
        pg_temp.fid(1404),pg_temp.fid(1419),'REVOKE',pg_temp.fid(901))$q$);
    PERFORM pg_temp.check_failure('23514',$q$SELECT iam.record_authority_revision(pg_temp.fid(3),
        pg_temp.fid(5),pg_temp.fid(1416),'REVOKE',NULL)$q$);
    PERFORM pg_temp.check_failure('23514',$q$SELECT iam.record_authority_revision(pg_temp.fid(3),
        pg_temp.fid(5),pg_temp.fid(1416),'UNKNOWN',NULL)$q$);
    PERFORM pg_temp.check_failure('23505',$q$SELECT iam.record_authority_revision(pg_temp.fid(3),
        pg_temp.fid(5),pg_temp.fid(1416),'REVOKE',pg_temp.fid(901))$q$);
    PERFORM pg_temp.check_failure('23514',$q$UPDATE iam.authority_revision SET epoch=200
        WHERE scope_id=pg_temp.fid(5)$q$);
    PERFORM pg_temp.check_failure('23514',$q$DELETE FROM iam.authority_revision
        WHERE scope_id=pg_temp.fid(5)$q$);
    PERFORM pg_temp.check_failure('23514','TRUNCATE iam.authority_revision');
    PERFORM pg_temp.check_failure('23503',$q$UPDATE ops.occurrence SET payload_hash=repeat('c',64)
        WHERE id=pg_temp.fid(1414)$q$);
    PERFORM pg_temp.check_failure('23503',$q$UPDATE iam.authority_grant SET revoked_at=NULL
        WHERE id=pg_temp.fid(901)$q$);
    IF (SELECT count(*) FROM iam.authority_revision WHERE tenant_id=tenant AND scope_id=scope)<>prior+5 THEN
        RAISE EXCEPTION 'a failed operation changed the authority history';
    END IF;
END $test$;
ROLLBACK;
