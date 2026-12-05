-- Native command 3, grant table 150, decision table 157 and CFG-06 row 16.
CREATE FUNCTION pg_temp.fid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid='iam.scope_decision'::regclass AND relrowsecurity AND relforcerowsecurity)
    THEN RAISE EXCEPTION 'nonprivate native decision storage'; END IF;
END $$;
BEGIN;
INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
                                valid_from,valid_to,effect)
VALUES (pg_temp.fid(2202),pg_temp.fid(3),7,now(),now(),pg_temp.fid(801),'ResolveScope',pg_temp.fid(5),
        now()-interval '2 hours',now()+interval '2 hours','ALLOW'),
       (pg_temp.fid(2203),pg_temp.fid(3),8,now(),now(),pg_temp.fid(801),'ResolveScope',pg_temp.fid(5),
        now()-interval '1 hour',now()+interval '1 hour','DENY');
CREATE FUNCTION pg_temp.deny_basis(s text DEFAULT 'synthetic-b01',t int DEFAULT 3,r int DEFAULT 5,a text DEFAULT 'ResolveScope')
RETURNS jsonb LANGUAGE sql AS $$
 SELECT iam.direct_root_deny_basis(s,pg_temp.fid(t),pg_temp.fid(r),a)
$$;
DO $$ DECLARE basis jsonb:=pg_temp.deny_basis(); BEGIN
    IF basis#>>'{grant,id}' IS DISTINCT FROM pg_temp.fid(2203)::text OR basis#>>'{grant,version}' IS DISTINCT FROM '8'
      OR basis#>>'{grant,effect}' IS DISTINCT FROM 'DENY' OR basis->>'principal_id' IS DISTINCT FROM pg_temp.fid(1)::text THEN
      RAISE EXCEPTION 'missing exact versioned direct-deny witness'; END IF;
    IF pg_temp.deny_basis('unregistered') IS NOT NULL OR pg_temp.deny_basis('synthetic-b01',4) IS NOT NULL
      OR pg_temp.deny_basis('synthetic-b01',3,6) IS NOT NULL OR pg_temp.deny_basis('synthetic-b01',3,5,'Other') IS NOT NULL THEN
      RAISE EXCEPTION 'wrong principal, tenant, root or action'; END IF;
END $$;
SAVEPOINT base;
UPDATE iam.authority_grant SET revoked_at=now() WHERE id=pg_temp.fid(2203);
INSERT INTO iam.authority_grant SELECT pg_temp.fid(2204),tenant_id,1,now(),now(),membership_id,action_key,scope_id,
    NULL,1,now()-interval '4 minutes',now()+interval '4 minutes',NULL,'DENY'
    FROM iam.authority_grant WHERE id=pg_temp.fid(2203);
DO $$ BEGIN IF pg_temp.deny_basis() IS NOT NULL THEN RAISE EXCEPTION 'conditional amount deny claimed unconditional'; END IF; END $$;
ROLLBACK TO base;
UPDATE iam.authority_grant SET revoked_at=now() WHERE id=pg_temp.fid(2203);
DO $$ BEGIN IF pg_temp.deny_basis() IS NOT NULL THEN RAISE EXCEPTION 'revoked deny used'; END IF; END $$;
ROLLBACK TO base;
UPDATE iam.membership SET state='REVOKED' WHERE id=pg_temp.fid(801);
DO $$ BEGIN IF pg_temp.deny_basis() IS NOT NULL THEN RAISE EXCEPTION 'retired membership used'; END IF; END $$;
ROLLBACK TO base;
UPDATE iam.authority_grant SET revoked_at=now() WHERE id=pg_temp.fid(2203);
INSERT INTO iam.authority_grant SELECT pg_temp.fid(2204),tenant_id,1,now(),now(),membership_id,action_key,scope_id,
    NULL,NULL,now()-interval '10 minutes',now()-interval '5 minutes',NULL,'DENY'
    FROM iam.authority_grant WHERE id=pg_temp.fid(2203);
DO $$ BEGIN IF pg_temp.deny_basis() IS NOT NULL THEN RAISE EXCEPTION 'expired deny used'; END IF; END $$;
ROLLBACK TO base;
DO $$ BEGIN
    BEGIN
        INSERT INTO iam.scope_decision VALUES(pg_temp.fid(2205),pg_temp.fid(3),1,now(),now(),pg_temp.fid(1),
            pg_temp.fid(801),pg_temp.fid(5),'ResolveScope',true,'approved',NULL,now());
        RAISE EXCEPTION 'invented durable decision was admitted';
    EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
    IF has_function_privilege('b01_untrusted','iam.direct_root_deny_basis(text,uuid,uuid,text)','EXECUTE')
       OR has_table_privilege('b01_untrusted','iam.scope_decision','SELECT,INSERT') THEN
        RAISE EXCEPTION 'public access to private evidence';
    END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT FROM iam.scope_decision) THEN RAISE EXCEPTION 'ordinary read wrote an audit decision'; END IF; END $$;
ROLLBACK;
