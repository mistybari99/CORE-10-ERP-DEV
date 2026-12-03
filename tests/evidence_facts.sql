-- Selected tables 32, 271, 275, 276, 422. E36-EVID-15/16/20 and FC-01.
-- Source registration is no-effect; this deliberately records a planned test, never a runtime pass.
\set ON_ERROR_STOP on
SELECT 'ops.evidence_intent'::regclass, 'ops.evidence_artifact'::regclass,
       'ops.artifact_provenance'::regclass, 'ops.artifact_typed_subject'::regclass, 'aud.evidence_receipt'::regclass;
CREATE OR REPLACE FUNCTION pg_temp.eid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
-- Independent canonical digest for the flat string-only contracts used by this fixture.
CREATE FUNCTION pg_temp.input_hash(v jsonb) RETURNS text LANGUAGE sql AS $$
 SELECT encode(sha256(convert_to('{'||string_agg(to_json(key)::text||':'||value::text,',' ORDER BY key COLLATE "C")||'}','UTF8')),'hex')
 FROM jsonb_each(v)
$$;
CREATE FUNCTION pg_temp.source(i integer, action text, contract text, payload jsonb, result jsonb)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE h text := pg_temp.input_hash(payload);
BEGIN
 INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
 VALUES(pg_temp.eid(i),pg_temp.eid(3),1,'2026-01-02Z','2026-01-02Z','evidence-test',i::text,h,pg_temp.eid(1),'2026-01-02Z','2026-01-02Z','CAPTURED');
 INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
 VALUES(pg_temp.eid(i+1),pg_temp.eid(3),1,'2026-01-02Z','2026-01-02Z',pg_temp.eid(i),action,i::text,h,'RECORDED',pg_temp.eid(1),pg_temp.eid(5),contract,pg_temp.eid(i+2),result,'[]','{}');
 RETURN pg_temp.eid(i+1);
END $$;
\if :seed_evidence
BEGIN;
DO $seed$
DECLARE
 t uuid := pg_temp.eid(3); s uuid := pg_temp.eid(5); intent uuid := pg_temp.eid(811);
 artifact uuid := pg_temp.eid(812); provenance uuid := pg_temp.eid(813); receipt uuid := pg_temp.eid(815);
 bytes bytea := convert_to('{"type":"object","additionalProperties":false}','UTF8');
 h text := encode(sha256(bytes),'hex'); ref text := t::text||'/'||artifact::text;
 p jsonb; r uuid;
BEGIN
 p := jsonb_build_object('scope_id',s,'intent_kind','RULE_DEFINITION','intent_key','rule-fixture',
     'target_key','PERIOD_ALLOCATION','version_key','v1','target_digest',h,'expires_at','2026-01-03T00:00:00Z');
 r := pg_temp.source(821,'OpenEvidenceIntent','0.11-part02-e10-design-candidate',p,jsonb_build_object('intent_id',intent));
 INSERT INTO ops.evidence_intent(id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,source_receipt_id,source_payload)
 VALUES(intent,t,s,'RULE_DEFINITION','rule-fixture','PERIOD_ALLOCATION','v1',h,'2026-01-03Z',r,p);
 INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
 VALUES(artifact,t,1,'2026-01-02Z','2026-01-02Z',ref,h,'application/json','2026-01-02Z','QUARANTINED',bytes);
 p := jsonb_build_object('scope_id',s,'kind','RULE_DEFINITION_DOCUMENT','subject_kind','RULE_DEFINITION_INTENT','subject_id',intent,
      'quarantined_object_ref',ref,'expected_content_hash',h,'captured_at','2026-01-02T00:00:00Z','source_description','Synthetic rule fixture');
 r := pg_temp.source(831,'RegisterEvidenceArtifact','0.24r-evidence-pair-design',p,jsonb_build_object('artifact_id',artifact,'content_hash',h,'status','QUARANTINED'));
 INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
 VALUES(provenance,t,artifact,s,r,'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',intent,h,'QUARANTINED',p);
 INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id)
 VALUES(pg_temp.eid(814),t,provenance,intent);
 p := jsonb_build_object('subject_kind','ops.evidence_artifact','subject_id',artifact,'environment','DESIGN','artifact_hash',h,
                         'test_id','rule.plan','result','NOT_RUN','artifact_ref',artifact);
 r := pg_temp.source(841,'RecordEvidence','0.4-semantic-audit-candidate',p,jsonb_build_object('evidence_receipt_id',receipt));
 INSERT INTO aud.evidence_receipt(id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,source_payload)
 VALUES(receipt,t,1,'2026-01-02Z','2026-01-02Z',artifact,'DESIGN','rule.plan',h,'NOT_RUN',artifact,'ops.evidence_artifact',s,r,p);
END $seed$;
COMMIT;
\endif
DO $test$
DECLARE r regclass; n integer; a ops.evidence_artifact; p ops.artifact_provenance; e aud.evidence_receipt;
BEGIN
 SELECT * INTO STRICT a FROM ops.evidence_artifact WHERE id=pg_temp.eid(812);
 SELECT * INTO STRICT p FROM ops.artifact_provenance WHERE artifact_id=a.id;
 SELECT * INTO STRICT e FROM aud.evidence_receipt WHERE id=pg_temp.eid(815);
 IF e.subject_ref <> a.id OR e.result <> 'NOT_RUN' OR p.subject_ref <> pg_temp.eid(811) OR
    encode(sha256(a.object_bytes),'hex') <> e.artifact_hash OR
    (SELECT rule_definition_intent_id FROM ops.artifact_typed_subject WHERE provenance_id=p.id) IS DISTINCT FROM p.subject_ref
 THEN RAISE EXCEPTION 'qualified original-linked test facts lost'; END IF;
 FOREACH r IN ARRAY ARRAY['ops.evidence_intent'::regclass,'ops.evidence_artifact'::regclass,'ops.artifact_provenance'::regclass,
                          'ops.artifact_typed_subject'::regclass,'aud.evidence_receipt'::regclass] LOOP
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=r) OR
     EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid=r AND a.grantee=0)
  THEN RAISE EXCEPTION 'unsafe table rights on %',r; END IF;
 END LOOP;
 BEGIN
  UPDATE ops.evidence_intent SET target_digest=repeat('d',64) WHERE id=p.subject_ref;
  RAISE EXCEPTION 'intent changed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE ops.command_receipt SET result_projection='{}' WHERE id=p.producer_receipt_id;
  RAISE EXCEPTION 'source receipt changed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE ops.occurrence SET payload_hash=repeat('d',64) WHERE id=pg_temp.eid(831);
  RAISE EXCEPTION 'source occurrence hash changed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 FOR n IN 1..5 LOOP
  BEGIN
   INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
   VALUES(pg_temp.eid(860+n),a.tenant_id,1,a.created_at,a.updated_at,
    CASE WHEN n=1 THEN 'https://example.invalid/' ELSE a.tenant_id::text||'/'||pg_temp.eid(860+n)::text END,
    CASE WHEN n=2 THEN repeat('d',64) ELSE a.content_hash END,a.media_type,a.captured_at,
    CASE WHEN n=3 THEN 'VERIFIED_CONTENT' ELSE a.state END,a.object_bytes);
   IF n=4 THEN INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id) VALUES(pg_temp.eid(870),a.tenant_id,pg_temp.eid(871)); END IF;
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'unsafe artifact variant % accepted',n;
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN NULL; END;
 END LOOP;
 FOR n IN 1..8 LOOP
  BEGIN
   e.id := pg_temp.eid(880+n);
   INSERT INTO aud.evidence_receipt(id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,source_payload)
   VALUES(e.id,CASE WHEN n=1 THEN pg_temp.eid(4) ELSE a.tenant_id END,1,a.created_at,a.updated_at,
    CASE WHEN n=2 THEN pg_temp.eid(871) ELSE a.id END,e.environment,'new.case',CASE WHEN n=3 THEN repeat('d',64) ELSE a.content_hash END,
    CASE WHEN n=4 THEN 'PASS' ELSE 'OPEN' END,a.id,CASE WHEN n=5 THEN 'ast.asset' ELSE 'ops.evidence_artifact' END,
    CASE WHEN n=6 THEN pg_temp.eid(875) ELSE e.scope_id END,CASE WHEN n=7 THEN p.producer_receipt_id ELSE e.source_receipt_id END,
    CASE WHEN n=8 THEN e.source_payload||'{"extra":"client"}'::jsonb ELSE e.source_payload END);
   RAISE EXCEPTION 'unsafe AUD variant % accepted',n;
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN NULL; END;
 END LOOP;
END $test$;
SELECT '011 native pending documentary and AUD facts; indexed tenant keys, immutable source and held unsupported verdicts';
