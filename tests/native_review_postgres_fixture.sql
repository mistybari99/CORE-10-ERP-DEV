-- TEST-ONLY synthetic fixture for the concrete native review store. It runs
-- ONLY in a throwaway database created by the verification harness. It lifts
-- nothing: since migration 031 the writer holds and structural CHECKs are replaced by real guards, which stay LIVE.
-- Only the seeding of rows whose native proofs are unavailable here uses session_replication_role=replica. No real actor,
-- signature, authority or policy exists here and none may be derived from it.
CREATE FUNCTION pg_temp.f(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('cccc0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
BEGIN;
SET LOCAL session_replication_role = replica; -- fixture seeding only; FK/trigger chain to unavailable native proofs
INSERT INTO iam.principal VALUES (pg_temp.f(11),1,'2026-01-01Z','2026-01-01Z','synthetic-maker','ACTIVE'),
  (pg_temp.f(12),1,'2026-01-01Z','2026-01-01Z','synthetic-reviewer-1','ACTIVE'),
  (pg_temp.f(13),1,'2026-01-01Z','2026-01-01Z','synthetic-reviewer-2','ACTIVE'),
  (pg_temp.f(19),1,'2026-01-01Z','2026-01-01Z','synthetic-outsider','ACTIVE');
INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
 VALUES (pg_temp.f(30),1,'2026-01-01Z','2026-01-01Z','fixture',0,'BDT',
 jsonb_build_object('family','SAAS_PLAN','schema_version','fixture.v1','artifact_hash',repeat('a',64),'effective_from','2026-01-01T00:00:00Z','parameters','{}'::jsonb),
 1,'2026-01-01Z','synthetic','synthetic','synthetic',0);
INSERT INTO sas.tenant SELECT pg_temp.f(n),1,'2026-01-01Z','2026-01-01Z','Synthetic '||n,pg_temp.f(30),'ACTIVE','fixture-'||n,pg_temp.f(11),repeat('a',64) FROM unnest(ARRAY[1,41]) n;
INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (pg_temp.f(2),pg_temp.f(1),'TENANT','2026-01-01Z'),(pg_temp.f(42),pg_temp.f(41),'TENANT','2026-01-01Z');
INSERT INTO iam.membership VALUES (pg_temp.f(21),pg_temp.f(1),1,'2026-01-01Z','2026-01-01Z',pg_temp.f(11),pg_temp.f(2),'2026-01-01Z',NULL,'ACTIVE'),
  (pg_temp.f(22),pg_temp.f(1),1,'2026-01-01Z','2026-01-01Z',pg_temp.f(12),pg_temp.f(2),'2026-01-01Z',NULL,'ACTIVE'),
  (pg_temp.f(23),pg_temp.f(1),1,'2026-01-01Z','2026-01-01Z',pg_temp.f(13),pg_temp.f(2),'2026-01-01Z',NULL,'ACTIVE'),
  (pg_temp.f(29),pg_temp.f(41),1,'2026-01-01Z','2026-01-01Z',pg_temp.f(19),pg_temp.f(42),'2026-01-01Z',NULL,'ACTIVE');
INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,scope_id,policy_kind,definition,effective_from,proof_ref,proof_ref_kind,publication_approval_id)
 VALUES (pg_temp.f(6),pg_temp.f(1),1,'2026-01-01Z','2026-01-01Z',pg_temp.f(2),'fixture.review',
 jsonb_build_object('family','POLICY','schema_version','fixture.v1','artifact_hash',repeat('b',64),'effective_from','2026-01-01T00:00:00Z',
   'parameters',jsonb_build_object('policy_kind','fixture.review','scope_id',pg_temp.f(2),'handler_key','fixture.handler','rule_definition_id',pg_temp.f(7),'proof_id',pg_temp.f(8))),
 '2026-01-01Z',pg_temp.f(8),'aud.evidence_receipt',pg_temp.f(9));
-- Allowed ReviewAction decisions by each reviewer's own membership; one by the maker and one for the outsider (negative cases).
INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
 SELECT pg_temp.f(d),pg_temp.f(1),1,'2026-01-02Z','2026-01-02Z',pg_temp.f(p),pg_temp.f(m),pg_temp.f(2),'ReviewAction',true,'SYNTHETIC',NULL,'2026-01-02Z'
 FROM (VALUES (14,12,22),(15,13,23),(16,11,21)) v(d,p,m);
COMMIT;
