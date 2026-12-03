-- Entirely synthetic intake. No financial or inventory effect and no domain writer.
CREATE FUNCTION pg_temp.fid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
BEGIN;
INSERT INTO iam.principal VALUES(pg_temp.fid(1),1,'2026-01-01Z','2026-01-01Z','synthetic-b01','ACTIVE');
INSERT INTO sas.plan_version
 (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
 VALUES(pg_temp.fid(2),1,'2026-01-01Z','2026-01-01Z','fixture',0,'BDT',
 jsonb_build_object('family','SAAS_PLAN','schema_version','fixture.v1','artifact_hash',repeat('a',64),'effective_from','2026-01-01T00:00:00Z',
 'parameters',jsonb_build_object('plan_key','fixture','capability_keys','[]'::jsonb,'limits_ref',pg_temp.fid(20),'term_rule_ref',pg_temp.fid(21),'price_rule_ref',pg_temp.fid(22),'free_first',true)),
 1,'2026-01-01Z','synthetic','synthetic','synthetic',0);
INSERT INTO sas.tenant
 SELECT pg_temp.fid(n),1,'2026-01-01Z','2026-01-01Z','Synthetic '||n,pg_temp.fid(2),'ACTIVE','fixture-'||n,pg_temp.fid(1),repeat('a',64)
 FROM generate_series(3,4) n;
INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES(pg_temp.fid(5),pg_temp.fid(3),'TENANT','2026-01-01Z');
INSERT INTO ops.occurrence
 VALUES(pg_temp.fid(6),pg_temp.fid(3),1,now(),now(),'fixture','synthetic-source',repeat('b',64),pg_temp.fid(1),now(),now(),'CAPTURED',NULL);
INSERT INTO ops.command_receipt
 (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,effect_refs,aggregate_versions)
 VALUES(pg_temp.fid(7),pg_temp.fid(3),1,now(),now(),pg_temp.fid(6),'FixtureOnly','source-1',repeat('b',64),'CAPTURED',pg_temp.fid(1),pg_temp.fid(5),'core10.foundation.v1',pg_temp.fid(8),'[]','{}');
INSERT INTO int.canonical_event VALUES(pg_temp.fid(9),pg_temp.fid(3),pg_temp.fid(6),'fixture-1','FixtureCaptured','fixture.v1',repeat('b',64),now(),1);
INSERT INTO int.outbox
 (id,tenant_id,version,created_at,updated_at,event_id,occurrence_id,aggregate_ref,aggregate_version,event_kind,payload,state,aggregate_ref_kind)
 VALUES(pg_temp.fid(10),pg_temp.fid(3),1,now(),now(),pg_temp.fid(9),pg_temp.fid(6),pg_temp.fid(7),1,'FixtureCaptured',
 jsonb_build_object('event_id',pg_temp.fid(9),'occurrence_id',pg_temp.fid(6),'event_type','FixtureCaptured','schema_version','fixture.v1','subject_ref',pg_temp.fid(7),'effect_refs','[]'::jsonb,'payload_hash',repeat('b',64),'facts','[]'::jsonb),'PENDING','ops.command_receipt');
COMMIT;
