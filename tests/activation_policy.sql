-- Table 367 and final work/integration/19_EFFECTIVE_CONSUMER_BINDINGS.json#/FT09.
-- Both historical/current selectors resolve the same read-only HELD description.
SELECT 'sas.activation_policy_version'::regclass;
DO $test$
DECLARE rel regclass:='sas.activation_policy_version'::regclass; v text;
BEGIN
 IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=rel) OR
    EXISTS(SELECT FROM pg_class c,LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
           WHERE c.oid=rel AND a.grantee=0) THEN RAISE EXCEPTION 'platform history exposed'; END IF;
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='sas.platform_configuration_source_member'::regclass
     AND contype='f' AND confrelid=rel AND convalidated) THEN RAISE EXCEPTION 'missing native 019 evidence FK'; END IF;
 FOREACH v IN ARRAY ARRAY['DISABLED','DRY_CERTIFIED','AUTHORIZED','ACTIVE','SUSPENDED'] LOOP
  BEGIN
   INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
   VALUES(gen_random_uuid(),'fixture.owned',1,'OWNED_OPERATION',v,now(),gen_random_uuid(),repeat('a',64));
   RAISE EXCEPTION 'held lane writer inserted %',v;
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 END LOOP;
 BEGIN UPDATE sas.activation_policy_version SET effective_to=now(); RAISE EXCEPTION 'rewrote held policy';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN DELETE FROM sas.activation_policy_version; RAISE EXCEPTION 'deleted policy history';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN TRUNCATE sas.activation_policy_version CASCADE; RAISE EXCEPTION 'truncated policy history';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT FROM sas.activation_policy_version) THEN RAISE EXCEPTION 'synthetic held operation acquired state'; END IF;
END $test$;
