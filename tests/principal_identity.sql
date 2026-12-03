-- S05C-0002 and selected iam.principal table 156, definition 46260ba4ea53582de32234dc80f4e716c2c7daecc63be760c68626066a26b129.
-- Disabled and reactivated states refer to the same original principal/subject.
\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE
    actor uuid := '00000000-0000-4000-8000-000000000001';
    fresh uuid := '00000000-0000-4000-8000-000000001501';
    original text := 'synthetic-b01';
BEGIN
    IF NOT EXISTS (SELECT FROM iam.principal WHERE id=actor AND auth_subject=original AND state='ACTIVE') THEN
        RAISE EXCEPTION 'Missing historical principal';
    END IF;
    UPDATE iam.principal SET state='DISABLED' WHERE id=actor;
    BEGIN
        UPDATE iam.principal SET auth_subject='different-provider-subject' WHERE id=actor;
        RAISE EXCEPTION 'Historical actor reassigned to another subject';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO iam.principal VALUES (fresh,1,now(),now(),'new-subject','DISABLED');
    BEGIN
        DELETE FROM iam.principal WHERE id=fresh;
        RAISE EXCEPTION 'Retired unreferenced subject released for silent reassignment';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.principal SET id=gen_random_uuid() WHERE id=fresh;
        RAISE EXCEPTION 'Issued subject rekeyed to another ERP actor';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        INSERT INTO iam.principal VALUES (gen_random_uuid(),1,now(),now(),original,'ACTIVE');
        RAISE EXCEPTION 'Disabled subject enrolled as another actor';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='iam.principal'::regclass
                   AND tgname='principal_history_retained' AND tgenabled='O') THEN
        RAISE EXCEPTION 'Missing principal truncate retention guard';
    END IF;
    UPDATE iam.principal SET state='ACTIVE',auth_subject=original WHERE id=actor;
    IF NOT EXISTS (SELECT FROM iam.membership WHERE principal_id=actor)
       OR NOT EXISTS (SELECT FROM ops.command_receipt WHERE actor_id=actor AND tenant_id='00000000-0000-4000-8000-000000000003') THEN
        RAISE EXCEPTION 'Historical actor references lost';
    END IF;
END $test$;
ROLLBACK;
