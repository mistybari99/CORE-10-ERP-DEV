-- B02 /tables/151: an occurrence, grant flag or current membership does not
-- prove a native GRANT/REVOKE/DELEGATE/EXPIRE/RESTRICT transition.
-- Run after the shared fixtures and synthetic membership/grant fixtures.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.fid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.expect_revision_state(wanted text, query text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE query;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = wanted THEN RETURN; END IF;
        RAISE;
    END;
    RAISE EXCEPTION 'expected SQLSTATE % from %',wanted,query;
END $$;

INSERT INTO iam.principal VALUES(pg_temp.fid(1499),1,now(),now(),'synthetic-unassigned-actor','ACTIVE');
INSERT INTO ops.occurrence
    (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,
     actor_id,occurred_at,submitted_at,state)
SELECT pg_temp.fid(n),pg_temp.fid(CASE WHEN n=1430 THEN 4 ELSE 3 END),1,now(),now(),
       'fixture.unrelated',n::text,repeat('a',64),pg_temp.fid(CASE WHEN n%2=0 THEN 1 ELSE 1499 END),
       now(),now(),'CAPTURED'
FROM generate_series(1410,1430) n;
UPDATE iam.authority_grant SET revoked_at=statement_timestamp() WHERE id=pg_temp.fid(901);

DO $test$
DECLARE
    kind text;
    scope_id uuid:=pg_temp.fid(5);
    tenant_id uuid:=pg_temp.fid(3);
    occurrence_id uuid;
    grant_id uuid;
    previous_count bigint:=(SELECT count(*) FROM iam.authority_revision);
BEGIN
    FOREACH kind IN ARRAY ARRAY['GRANT','DELEGATE','EXPIRE','RESTRICT','REVOKE'] LOOP
        grant_id:=CASE WHEN kind IN ('REVOKE','RESTRICT') THEN pg_temp.fid(901) END;
        -- Existing actor with root membership, unrelated actor, foreign occurrence.
        FOREACH occurrence_id IN ARRAY ARRAY[pg_temp.fid(1410),pg_temp.fid(1411),pg_temp.fid(1430)] LOOP
            PERFORM pg_temp.expect_revision_state('55000',format(
                'INSERT INTO iam.authority_revision (tenant_id,scope_id,occurrence_id,change_kind,revoked_grant_id)
                 VALUES (%L,%L,%L,%L,%L)',tenant_id,scope_id,occurrence_id,kind,grant_id));
            -- Supplying the historical witness columns cannot prove the event.
            PERFORM pg_temp.expect_revision_state('55000',format(
                'INSERT INTO iam.authority_revision (id,tenant_id,scope_id,epoch,change_kind,occurrence_id,
                 revoked_grant_id,actor_id,occurred_at,occurrence_hash,origin_namespace,origin_id,grant_revoked_at)
                 VALUES (gen_random_uuid(),%L,%L,1,%L,%L,%L,%L,now(),repeat(''a'',64),''x'',''y'',now())',
                 tenant_id,scope_id,kind,occurrence_id,grant_id,pg_temp.fid(1499)));
        END LOOP;
    END LOOP;
    IF previous_count<>(SELECT count(*) FROM iam.authority_revision) THEN
        RAISE EXCEPTION 'unproven occurrence created canonical authority history';
    END IF;
    IF to_regprocedure('iam.record_authority_revision(uuid,uuid,uuid,text,uuid)') IS NOT NULL THEN
        RAISE EXCEPTION 'unverified semantic recorder remains exposed';
    END IF;
    IF EXISTS (SELECT FROM iam.replay_authority_revision(tenant_id,scope_id,pg_temp.fid(1410),pg_temp.fid(1),'GRANT',NULL)) THEN
        RAISE EXCEPTION 'unknown history fabricated a revision';
    END IF;
    PERFORM pg_temp.expect_revision_state('23514','UPDATE iam.authority_revision SET epoch=2');
    PERFORM pg_temp.expect_revision_state('23514','DELETE FROM iam.authority_revision');
    PERFORM pg_temp.expect_revision_state('23514','TRUNCATE iam.authority_revision');
END $test$;
ROLLBACK;
