-- OD-04; tables 413/461. Structural storage never grants a tenant client access.
SELECT 'sas.platform_root_trust_record'::regclass, 'sas.platform_authority_grant'::regclass;
DO $test$
DECLARE t regclass;
BEGIN
 FOREACH t IN ARRAY ARRAY['sas.platform_root_trust_record'::regclass,'sas.platform_authority_grant'::regclass] LOOP
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=t)
     OR EXISTS(SELECT FROM pg_class c, LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
                WHERE c.oid=t AND a.grantee=0)
  THEN RAISE EXCEPTION 'unsafe platform trust permissions on %',t; END IF;
  BEGIN EXECUTE format('TRUNCATE %s CASCADE',t); RAISE EXCEPTION 'trust history lost';
  EXCEPTION WHEN check_violation THEN NULL; END;
 END LOOP;
 IF EXISTS(SELECT FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
           WHERE p.oid='sas.provisioning_authority_evidence(text,text)'::regprocedure AND (p.prosecdef OR a.grantee=0))
 THEN RAISE EXCEPTION 'unsafe raw evidence routine'; END IF;
END $test$;
