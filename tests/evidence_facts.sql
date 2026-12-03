-- Selected tables 32, 271, 275, 276, 422. E36-EVID-15/16/20 and FC-01.
-- Source registration is no-effect; this deliberately records a planned test, never a runtime pass.
\set ON_ERROR_STOP on
SELECT 'ops.evidence_intent'::regclass, 'ops.evidence_artifact'::regclass,
       'ops.artifact_provenance'::regclass, 'ops.artifact_typed_subject'::regclass, 'aud.evidence_receipt'::regclass;
CREATE OR REPLACE FUNCTION pg_temp.eid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
-- Independent canonical digest for the flat string-only contracts used by this fixture.
CREATE OR REPLACE FUNCTION pg_temp.input_hash(v jsonb) RETURNS text LANGUAGE sql AS $$
 SELECT encode(sha256(convert_to('{'||string_agg(to_json(key)::text||':'||value::text,',' ORDER BY key COLLATE "C")||'}','UTF8')),'hex')
 FROM jsonb_each(v)
$$;
CREATE OR REPLACE FUNCTION pg_temp.source(i integer, action text, contract text, payload jsonb, result jsonb, at_time timestamptz DEFAULT '2026-01-02Z')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE h text := pg_temp.input_hash(payload);
BEGIN
 INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
 VALUES(pg_temp.eid(i),pg_temp.eid(3),1,at_time,at_time,'evidence-test',i::text,h,pg_temp.eid(1),at_time-interval '2 hours',at_time-interval '1 hour','CAPTURED');
 INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
 VALUES(pg_temp.eid(i+1),pg_temp.eid(3),1,at_time,at_time,pg_temp.eid(i),action,i::text,h,'RECORDED',pg_temp.eid(1),pg_temp.eid(5),contract,pg_temp.eid(i+2),result,'[]','{}');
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
     'target_key','APPROVAL','version_key','v1','target_digest',h,'expires_at','2026-01-03T00:00:00Z');
 r := pg_temp.source(821,'OpenEvidenceIntent','0.11-part02-e10-design-candidate',p,jsonb_build_object('intent_id',intent));
 INSERT INTO ops.evidence_intent(id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,source_receipt_id,source_payload)
 VALUES(intent,t,s,'RULE_DEFINITION','rule-fixture','APPROVAL','v1',h,'2026-01-03Z',r,p);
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
     EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) perm WHERE c.oid=r AND perm.grantee=0)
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
  EXCEPTION WHEN check_violation OR foreign_key_violation OR not_null_violation THEN NULL; END;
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
-- Rebuild genuine versioned envelopes for each case. Each negative alters just
-- its named binding, rather than failing on an unrelated idempotency key.
BEGIN;
DO $bind$
DECLARE
 t uuid:=pg_temp.eid(3); scope uuid:=pg_temp.eid(5); subj uuid:=pg_temp.eid(9101);
 bytes bytea:=convert_to('{"type":"string"}','UTF8'); plan bytea:=convert_to('Run the descriptor check.','UTF8');
 h text:=encode(sha256(bytes),'hex'); original_h text:=h;
 i integer; kind text; subject_kind text; source_version text; aid uuid; provenance uuid;
 obj text; p jsonb; result jsonb; src uuid;
BEGIN
 p:=jsonb_build_object('scope_id',scope,'intent_kind','CAPABILITY_BLUEPRINT','intent_key','descriptor-1','target_key','ExampleAction',
   'version_key','example.v1','target_digest',h,'expires_at','2026-01-03T19:22:00+19:22');
 src:=pg_temp.source(9102,'OpenEvidenceIntent','0.11-part02-e10-design-candidate',p,jsonb_build_object('intent_id',subj));
 INSERT INTO ops.evidence_intent(id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,source_receipt_id,source_payload)
 VALUES(subj,t,scope,'CAPABILITY_BLUEPRINT','descriptor-1','ExampleAction','example.v1',h,'2026-01-03Z',src,p);
 INSERT INTO iam.principal VALUES(pg_temp.eid(99),1,now(),now(),'fixture-other-evidence-actor','ACTIVE');
 FOR i IN 0..11 LOOP
  BEGIN
   aid:=pg_temp.eid(9200+10*i); provenance:=pg_temp.eid(9201+10*i); obj:=t::text||'/'||aid::text;
   kind:=CASE i WHEN 1 THEN 'CAPABILITY_TEST_PLAN' WHEN 2 THEN 'SUPPLIER_SERVICE_PERFORMANCE' WHEN 3 THEN 'RULE_DEFINITION_DOCUMENT' ELSE 'CAPABILITY_SCHEMA' END;
   subject_kind:=CASE i WHEN 2 THEN 'APPROVED_PURCHASE_LINE' WHEN 3 THEN 'RULE_DEFINITION_INTENT' ELSE 'CAPABILITY_BLUEPRINT' END;
   source_version:=CASE WHEN i=4 THEN '0.27-final-design-service-evidence' ELSE '0.24r-evidence-pair-design' END;
   bytes:=CASE WHEN i IN (1,5) THEN plan ELSE convert_to('{"type":"string"}','UTF8') END; h:=encode(sha256(bytes),'hex');
   INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
   VALUES(aid,t,1,'2026-01-02Z','2026-01-02Z',obj,h,'text/plain','2026-01-02Z','QUARANTINED',bytes);
   p:=jsonb_build_object('scope_id',scope,'kind',kind,'subject_kind',subject_kind,'subject_id',subj,
      'quarantined_object_ref',obj,'expected_content_hash',h,'captured_at','2026-01-02T00:00:00Z','source_description','A synthetic descriptor');
   IF i=6 THEN p:=p||jsonb_build_object('unexpected','client field'); END IF;
   result:=jsonb_build_object('artifact_id',CASE WHEN i=7 THEN pg_temp.eid(9999) ELSE aid END,'content_hash',h,'status','QUARANTINED');
   src:=pg_temp.source(9203+10*i,'RegisterEvidenceArtifact',source_version,p,result,
     CASE WHEN i=11 THEN '2026-01-03Z' ELSE '2026-01-02Z' END::timestamptz);
   IF i=8 THEN UPDATE ops.occurrence SET actor_id=pg_temp.eid(99) WHERE id=pg_temp.eid(9203+10*i); END IF;
   INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
   VALUES(provenance,t,aid,scope,src,kind,subject_kind,subj,h,'QUARANTINED',p);
   IF i<>9 THEN INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,capability_blueprint_id)
    VALUES(pg_temp.eid(9202+10*i),t,provenance,CASE WHEN i=10 THEN pg_temp.eid(811) ELSE subj END); END IF;
   SET CONSTRAINTS ALL IMMEDIATE;
   SET CONSTRAINTS ALL DEFERRED;
   IF i>1 THEN RAISE EXCEPTION 'bad documentary pair/source/result/digest/history % accepted',i; END IF;
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN
   IF i<=1 THEN RAISE; END IF;
  END;
 END LOOP;
 IF NOT EXISTS(SELECT FROM ops.artifact_provenance pr WHERE pr.subject_ref=subj AND pr.kind='CAPABILITY_TEST_PLAN' AND pr.content_hash<>original_h)
 THEN RAISE EXCEPTION 'test plan must preserve own bytes separately from target schema digest'; END IF;
END $bind$;
ROLLBACK;
BEGIN;
DO $audit$
DECLARE e aud.evidence_receipt; i integer; p jsonb; rid uuid; r uuid; outcome text; revision text;
BEGIN
 SELECT * INTO STRICT e FROM aud.evidence_receipt WHERE id=pg_temp.eid(815);
 FOR i IN 0..3 LOOP
  BEGIN
   rid:=pg_temp.eid(9700+i*4);
   outcome:=CASE i WHEN 1 THEN 'PASS' WHEN 2 THEN 'FAIL' ELSE 'OPEN' END;
   revision:=CASE i WHEN 3 THEN '0.1-cp0024-r2-design-recordevidence' ELSE '0.4-semantic-audit-candidate' END;
   p:=e.source_payload||jsonb_build_object('result',outcome,'test_id','distinct.pending.'||i);
   r:=pg_temp.source(9701+i*4,'RecordEvidence',revision,p,jsonb_build_object('evidence_receipt_id',rid));
   INSERT INTO aud.evidence_receipt(id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,source_payload)
   VALUES(rid,e.tenant_id,1,e.created_at,e.updated_at,e.subject_ref,e.environment,'distinct.pending.'||i,e.artifact_hash,outcome,e.artifact_ref,e.subject_ref_kind,e.scope_id,r,p);
   IF i<>0 THEN RAISE EXCEPTION 'unqualified qualified-outcome/maintenance branch %',i; END IF;
  EXCEPTION WHEN check_violation THEN IF i=0 THEN RAISE; END IF; END;
 END LOOP;
END $audit$;
ROLLBACK;

-- B02-RV-09 and independent QA: the documentary history must retain the
-- original event and submission times (07_DATA_AND_TRANSACTION_PROTOCOL).
-- Exercise each material finding independently against already-issued facts.
BEGIN;
DO $retention$
DECLARE
 problems text[]:=ARRAY[]::text[];
 i integer; field text; command text; touched bigint; fact_count bigint;
BEGIN
 FOREACH i IN ARRAY ARRAY[821,831,841] LOOP
  FOREACH field IN ARRAY ARRAY['occurred_at','submitted_at'] LOOP
   BEGIN
    EXECUTE format('UPDATE ops.occurrence SET %1$I=%1$I-interval ''2 years'' WHERE id=$1',field) USING pg_temp.eid(i);
    GET DIAGNOSTICS touched=ROW_COUNT;
    IF touched<>1 THEN RAISE EXCEPTION 'missing original evidence occurrence %',i; END IF;
    RAISE EXCEPTION 'roll back changed source time' USING ERRCODE='P0199';
   EXCEPTION WHEN foreign_key_violation THEN NULL;
             WHEN SQLSTATE 'P0199' THEN problems:=array_append(problems,format('changed %s.%s',i,field)); END;
  END LOOP;
 END LOOP;
 FOREACH command IN ARRAY ARRAY[
    'TRUNCATE aud.evidence_receipt',
    'TRUNCATE ops.evidence_intent,ops.evidence_artifact,ops.artifact_provenance,ops.artifact_typed_subject,aud.evidence_receipt CASCADE'
 ] LOOP
  BEGIN
   EXECUTE command;
   IF EXISTS(SELECT FROM aud.evidence_receipt WHERE id=pg_temp.eid(815)) THEN RAISE EXCEPTION 'fixture retained after successful %',command; END IF;
   RAISE EXCEPTION 'roll back erased evidence' USING ERRCODE='P0199';
  EXCEPTION WHEN check_violation THEN NULL;
            WHEN feature_not_supported THEN
             -- A later FK to AUD can prevent a leaf-only TRUNCATE before its trigger.
             IF command<>'TRUNCATE aud.evidence_receipt' THEN RAISE; END IF;
            WHEN SQLSTATE 'P0199' THEN problems:=array_append(problems,command); END;
 END LOOP;
 IF cardinality(problems)>0 THEN RAISE EXCEPTION 'evidence history changed: %',problems; END IF;
 -- Both origin times are captured separately from the no-effect receipt's time.
 SELECT count(*) INTO fact_count FROM (
    SELECT occurrence_id,origin_occurred_at,origin_submitted_at,recorded_at FROM ops.evidence_intent WHERE id=pg_temp.eid(811)
    UNION ALL SELECT occurrence_id,origin_occurred_at,origin_submitted_at,recorded_at FROM ops.artifact_provenance WHERE id=pg_temp.eid(813)
    UNION ALL SELECT occurrence_id,origin_occurred_at,origin_submitted_at,recorded_at FROM aud.evidence_receipt WHERE id=pg_temp.eid(815)
 ) f JOIN ops.occurrence o ON o.id=f.occurrence_id
 WHERE (f.origin_occurred_at,f.origin_submitted_at)=(o.occurred_at,o.submitted_at)
   AND f.origin_occurred_at<f.origin_submitted_at AND f.origin_submitted_at<f.recorded_at;
 IF fact_count<>3 THEN RAISE EXCEPTION 'original times not preserved separately for all three native producers'; END IF;
 -- Source timestamps remain editable on an occurrence without linked evidence.
 UPDATE ops.occurrence SET occurred_at=occurred_at+interval '1 hour', submitted_at=submitted_at+interval '2 hours'
 WHERE id=pg_temp.eid(6);
 IF NOT FOUND THEN RAISE EXCEPTION 'missing unlinked occurrence'; END IF;
 -- The witness never freezes unrelated bookkeeping on the original occurrence.
 UPDATE ops.occurrence SET updated_at=updated_at+interval '1 minute' WHERE id=pg_temp.eid(841);
 IF NOT FOUND THEN RAISE EXCEPTION 'unaffected occurrence lifecycle missing'; END IF;
END $retention$;
ROLLBACK;
