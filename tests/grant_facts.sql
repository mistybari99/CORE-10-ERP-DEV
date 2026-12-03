-- /tables/150, selected iam.authority_grant base 71b849fb2053ca279aa17c0ff2de8818ad93d8234c440765cb546de03bb00c89.
-- S05C-0003/0004/0005/0006: scoped facts, deny priority, live windows, and revocation.
-- The positive result represents one stored root ALLOW fact, never an action authorization.
CREATE FUNCTION pg_temp.fid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
\if :seed_grants
INSERT INTO iam.authority_grant
  (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
VALUES (pg_temp.fid(901),pg_temp.fid(3),1,now(),now(),pg_temp.fid(801),'ResolveScope',
        pg_temp.fid(5),'2026-01-01Z','ALLOW');
\endif
BEGIN ISOLATION LEVEL SERIALIZABLE;
CREATE FUNCTION pg_temp.expect_fact(wanted text, subject text DEFAULT 'synthetic-b01',
                                   tenant integer DEFAULT 3, scope integer DEFAULT 5,
                                   action text DEFAULT 'ResolveScope') RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
  actual := iam.root_grant_fact(subject,pg_temp.fid(tenant),pg_temp.fid(scope),action);
  IF actual IS DISTINCT FROM wanted THEN
    RAISE EXCEPTION 'expected %, found % (subject %, action %)',wanted,actual,subject,action;
  END IF;
END $$;
DO $test$
DECLARE
    t timestamptz := statement_timestamp();
    root_id uuid := pg_temp.fid(901);
    child_id uuid := pg_temp.fid(904);
BEGIN
    PERFORM pg_temp.expect_fact('ROOT_ALLOW_FACT');
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT','unmapped');
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT','synthetic-b01',4);
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT','synthetic-b01',3,95);
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT','synthetic-b01',3,5,'OtherAction');
    UPDATE iam.authority_grant SET valid_from=t WHERE id=root_id;
    PERFORM pg_temp.expect_fact('ROOT_ALLOW_FACT');
    UPDATE iam.authority_grant SET valid_from=t-interval '1 day', valid_to=t WHERE id=root_id;
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT');
    UPDATE iam.authority_grant SET valid_from=t+interval '1 day', valid_to=NULL WHERE id=root_id;
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT');
    UPDATE iam.authority_grant SET valid_from=t-interval '1 day', revoked_at=t WHERE id=root_id;
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT');
    UPDATE iam.authority_grant SET revoked_at=NULL, amount_cap=10 WHERE id=root_id;
    PERFORM pg_temp.expect_fact('UNRESOLVED_CURRENCY');
    BEGIN
        UPDATE iam.authority_grant SET amount_cap=-1 WHERE id=root_id;
        RAISE EXCEPTION 'negative cap accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET amount_cap='NaN' WHERE id=root_id;
        RAISE EXCEPTION 'nonfinite cap accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET tenant_id=pg_temp.fid(4) WHERE id=root_id;
        RAISE EXCEPTION 'cross-tenant scope/membership accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET effect='UNKNOWN' WHERE id=root_id;
        RAISE EXCEPTION 'unknown effect accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    UPDATE iam.authority_grant SET amount_cap=NULL WHERE id=root_id;
    INSERT INTO iam.authority_grant
        (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
        VALUES (pg_temp.fid(902),pg_temp.fid(3),1,t,t,pg_temp.fid(801),'ResolveScope',pg_temp.fid(5),t-interval '1 microsecond','DENY');
    PERFORM pg_temp.expect_fact('DENY_FACT');
    UPDATE iam.authority_grant SET revoked_at=t WHERE id=pg_temp.fid(902);
    PERFORM pg_temp.expect_fact('ROOT_ALLOW_FACT');
    INSERT INTO iam.principal VALUES (pg_temp.fid(903),1,t,t,'synthetic-child','ACTIVE');
    INSERT INTO iam.membership VALUES (pg_temp.fid(903),pg_temp.fid(3),1,t,t,pg_temp.fid(903),
                                      pg_temp.fid(5),t-interval '1 hour',NULL,'ACTIVE');
    INSERT INTO iam.authority_grant
        (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,
         valid_from,valid_to,effect)
        VALUES (child_id,pg_temp.fid(3),1,t,t,pg_temp.fid(903),'ResolveScope',pg_temp.fid(5),root_id,
                t,t+interval '1 day','ALLOW');
    -- A grant remains bound to the signed subject and original membership scope.
    BEGIN
        UPDATE iam.membership SET principal_id=pg_temp.fid(1) WHERE id=pg_temp.fid(903);
        RAISE EXCEPTION 'existing child grant silently reassigned to its parent principal';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO iam.scope_registry(id,tenant_id,scope_kind,valid_from,valid_to)
        VALUES (pg_temp.fid(906),pg_temp.fid(3),'TENANT','2024-01-01Z','2025-01-01Z');
    BEGIN
        UPDATE iam.membership SET scope_id=pg_temp.fid(906) WHERE id=pg_temp.fid(903);
        RAISE EXCEPTION 'existing grant membership scope silently reassigned';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET scope_id=pg_temp.fid(906) WHERE id=child_id;
        RAISE EXCEPTION 'existing grant silently moved to a different scope';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET membership_id=pg_temp.fid(801) WHERE id=child_id;
        RAISE EXCEPTION 'grant recipient silently reassigned';
    EXCEPTION WHEN check_violation THEN NULL; END;
    -- A new scope association gets a new membership identity. Existing state/windows can change.
    INSERT INTO iam.membership VALUES(pg_temp.fid(907),pg_temp.fid(3),1,t,t,pg_temp.fid(903),
                                      pg_temp.fid(906),'2024-01-01Z','2025-01-01Z','REVOKED');
    UPDATE iam.membership SET valid_to=t,state='REVOKED' WHERE id=pg_temp.fid(903);
    PERFORM pg_temp.expect_fact('NO_CURRENT_GRANT','synthetic-child');
    UPDATE iam.membership SET valid_to=NULL,state='ACTIVE' WHERE id=pg_temp.fid(903);
    PERFORM pg_temp.expect_fact('UNRESOLVED_DELEGATION','synthetic-child');
    UPDATE iam.authority_grant SET revoked_at=t WHERE id=root_id;
    PERFORM pg_temp.expect_fact('UNRESOLVED_ANCESTRY','synthetic-child');
    UPDATE iam.authority_grant SET revoked_at=NULL WHERE id=root_id;
    UPDATE iam.principal SET state='REVOKED' WHERE id=pg_temp.fid(1);
    PERFORM pg_temp.expect_fact('UNRESOLVED_ANCESTRY','synthetic-child');
    UPDATE iam.principal SET state='ACTIVE' WHERE id=pg_temp.fid(1);
    BEGIN
        UPDATE iam.authority_grant SET parent_grant_id=child_id WHERE id=root_id;
        RAISE EXCEPTION 'cycle accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET valid_to=t WHERE id=root_id;
        RAISE EXCEPTION 'child extends past parent';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET effect='DENY' WHERE id=root_id;
        RAISE EXCEPTION 'child delegated by denial';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE iam.authority_grant SET amount_cap=5 WHERE id=root_id;
        RAISE EXCEPTION 'unbounded child exceeds parent cap';
    EXCEPTION WHEN check_violation THEN NULL; END;
    UPDATE iam.authority_grant SET amount_cap=4 WHERE id=child_id;
    UPDATE iam.authority_grant SET amount_cap=5 WHERE id=root_id;
    BEGIN
        UPDATE iam.authority_grant SET amount_cap=6 WHERE id=child_id;
        RAISE EXCEPTION 'child cap exceeds parent cap';
    EXCEPTION WHEN check_violation THEN NULL; END;
    IF has_function_privilege('b01_untrusted','iam.root_grant_fact(text,uuid,uuid,text)','EXECUTE')
       OR has_table_privilege('b01_untrusted','iam.authority_grant','SELECT,INSERT,UPDATE,DELETE')
       OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
               WHERE oid='iam.authority_grant'::regclass) THEN
       RAISE EXCEPTION 'grant facts ACL or RLS mismatch';
    END IF;
END $test$;
ROLLBACK;
