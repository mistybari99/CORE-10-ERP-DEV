-- B02 private evidence. Selected tables 32,271,275,276,422 and E36-EVID-15/16/20.
-- Only local quarantined bytes and documentary OPEN/NOT_RUN facts are supported
-- here. FC-01 SERVICE and CP0024 maintenance have distinct domain-native writers.
CREATE SCHEMA aud;
REVOKE ALL ON SCHEMA aud FROM PUBLIC;

-- These three versioned evidence request/result objects contain only strings
-- and ASCII field names. Match src/contract.ts semanticHash for this flat subset.
CREATE FUNCTION ops.flat_evidence_hash(body jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(body)='object' THEN (
    SELECT CASE WHEN bool_and(jsonb_typeof(value)='string' AND key COLLATE "C" ~ '^[a-z_]+$')
                THEN encode(sha256(convert_to('{'||string_agg(to_json(key)::text||':'||value::text,',' ORDER BY key COLLATE "C")||'}','UTF8')),'hex') END
    FROM jsonb_each(body)
 ) END
$$;
-- Existing unimplemented or differently versioned commands have no such witness.
CREATE FUNCTION ops.evidence_result_hash(action text, revision text, state text, projection jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN state='RECORDED' AND (action,revision) IN
   (('OpenEvidenceIntent','0.11-part02-e10-design-candidate'),
    ('RegisterEvidenceArtifact','0.24r-evidence-pair-design'),
    ('RecordEvidence','0.4-semantic-audit-candidate'))
   THEN encode(sha256(convert_to(action||'|'||revision||'|'||ops.flat_evidence_hash(projection),'UTF8')),'hex') END
$$;
REVOKE ALL ON FUNCTION ops.flat_evidence_hash(jsonb),ops.evidence_result_hash(text,text,text,jsonb) FROM PUBLIC;
ALTER TABLE ops.command_receipt ADD COLUMN native_evidence_result text GENERATED ALWAYS AS
 (ops.evidence_result_hash(action_key,contract_version,state,result_projection)) STORED;
ALTER TABLE ops.command_receipt ADD UNIQUE
 (tenant_id,id,scope_id,occurrence_id,actor_id,payload_hash,native_evidence_result,created_at);
-- Only occurrences linked to these immutable facts retain their original event
-- and submission times; unrelated source rows keep their normal lifecycle.
ALTER TABLE ops.occurrence ADD UNIQUE
 (tenant_id,id,actor_id,payload_hash,origin_namespace,origin_id,occurred_at,submitted_at);

CREATE TABLE ops.evidence_intent (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
 scope_id uuid NOT NULL, intent_kind text NOT NULL CHECK(intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION')),
 intent_key text NOT NULL CHECK(length(intent_key) BETWEEN 1 AND 160),
 target_key text NOT NULL CHECK(length(target_key) BETWEEN 1 AND 160),
 version_key text NOT NULL CHECK(length(version_key) BETWEEN 1 AND 160),
 target_digest text NOT NULL CHECK(target_digest COLLATE "C" ~ '^[a-f0-9]{64}$'), expires_at timestamptz NOT NULL,
 -- The target is a registered family, not executable SQL or a rule expression.
 -- Table 315 base enum, final approval persistence and the five FMC family additions.
 CHECK(intent_kind <> 'RULE_DEFINITION' OR target_key IN (
   'account_definition_ref','accrual_rule_ref','basis_version_ref','calibration_ref',
   'capital_basis_ref','carry_rule_ref','carryover_rule_ref','competency_profile_ref','component_ref',
   'condition_ref','deduction_rule_id','definition_version_id','definition_version_ref','filter_version_id',
   'formula_ref','formula_version_ref','holiday_dates_ref','interval_rule_ref','leave_type_ref',
   'marketing_rule_id','method_ref','method_version_id','method_version_ref','modifier_ref','modifier_version_id',
   'rate_rule_id','recovery_rule_ref','restriction_version_id','role_ref','royalty_rule_id','segment_version_ref',
   'share_basis_ref','sla_version_id','task_template_ref','title_rule_ref','valuation_ref','version_ref',
   'warranty_ref','weekly_off_ref','APPROVAL','PUR_ACCEPTANCE_METHOD','COMPETENCY_POLICY',
   'TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','CAMPAIGN_ATTRIBUTION_METHOD')),
 source_receipt_id uuid NOT NULL, occurrence_id uuid NOT NULL, origin_actor_id uuid NOT NULL,
 origin_namespace text NOT NULL, origin_id text NOT NULL,
 origin_occurred_at timestamptz NOT NULL, origin_submitted_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL,
 source_payload jsonb NOT NULL, source_hash text GENERATED ALWAYS AS (ops.flat_evidence_hash(source_payload)) STORED NOT NULL,
 source_result text NOT NULL,
 CHECK(isfinite(expires_at) AND expires_at>recorded_at),
 UNIQUE (tenant_id,id), UNIQUE(tenant_id,scope_id,intent_kind,intent_key),
 UNIQUE(tenant_id,scope_id,id,intent_kind), UNIQUE(tenant_id,source_receipt_id),
 FOREIGN KEY(tenant_id,scope_id) REFERENCES iam.scope_registry(tenant_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,source_receipt_id,scope_id,occurrence_id,origin_actor_id,source_hash,source_result,recorded_at)
 REFERENCES ops.command_receipt(tenant_id,id,scope_id,occurrence_id,actor_id,payload_hash,native_evidence_result,created_at) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,occurrence_id,origin_actor_id,source_hash,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at)
 REFERENCES ops.occurrence(tenant_id,id,actor_id,payload_hash,origin_namespace,origin_id,occurred_at,submitted_at) ON DELETE RESTRICT
);

CREATE TABLE ops.evidence_artifact (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT, version bigint NOT NULL CHECK(version>=0),
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, object_ref text NOT NULL,
 content_hash text NOT NULL CHECK(content_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
 media_type text NOT NULL CHECK(media_type COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
 retention_policy_id uuid CHECK(retention_policy_id IS NULL), captured_at timestamptz NOT NULL,
 state text NOT NULL CHECK(state='QUARANTINED'),
 -- The isolated adapter keeps the actual bytes under the same tenant RLS as metadata.
 -- The reference is an opaque local key, never a URL, access credential or external fetch.
 object_bytes bytea NOT NULL,
 CHECK(object_ref=tenant_id::text||'/'||id::text),
 CHECK(content_hash=encode(sha256(object_bytes),'hex')),
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,object_ref,content_hash), UNIQUE(tenant_id,id,content_hash)
);

CREATE TABLE ops.artifact_provenance (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
 artifact_id uuid NOT NULL, scope_id uuid NOT NULL, producer_receipt_id uuid NOT NULL,
 kind text NOT NULL, subject_kind text NOT NULL, subject_ref uuid NOT NULL,
 content_hash text NOT NULL, verification_state text NOT NULL CHECK(verification_state='QUARANTINED'),
 intent_kind text GENERATED ALWAYS AS
   (CASE WHEN subject_kind='RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' ELSE subject_kind END) STORED NOT NULL,
 CHECK((kind,subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),
       ('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'))),
 occurrence_id uuid NOT NULL, origin_actor_id uuid NOT NULL, origin_namespace text NOT NULL, origin_id text NOT NULL,
 origin_occurred_at timestamptz NOT NULL, origin_submitted_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL, source_payload jsonb NOT NULL,
 source_hash text GENERATED ALWAYS AS (ops.flat_evidence_hash(source_payload)) STORED NOT NULL, source_result text NOT NULL,
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,artifact_id), UNIQUE(tenant_id,producer_receipt_id),
 UNIQUE(tenant_id,id,subject_kind,subject_ref), UNIQUE(tenant_id,artifact_id,scope_id,content_hash),
 FOREIGN KEY(tenant_id,artifact_id,content_hash) REFERENCES ops.evidence_artifact(tenant_id,id,content_hash) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,scope_id,subject_ref,intent_kind) REFERENCES ops.evidence_intent(tenant_id,scope_id,id,intent_kind) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,producer_receipt_id,scope_id,occurrence_id,origin_actor_id,source_hash,source_result,recorded_at)
 REFERENCES ops.command_receipt(tenant_id,id,scope_id,occurrence_id,actor_id,payload_hash,native_evidence_result,created_at) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,occurrence_id,origin_actor_id,source_hash,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at)
 REFERENCES ops.occurrence(tenant_id,id,actor_id,payload_hash,origin_namespace,origin_id,occurred_at,submitted_at) ON DELETE RESTRICT
);
CREATE TABLE ops.artifact_typed_subject (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT, provenance_id uuid NOT NULL,
 capability_blueprint_id uuid, rule_definition_intent_id uuid,
 CHECK(num_nonnulls(capability_blueprint_id,rule_definition_intent_id)=1),
 subject_kind text GENERATED ALWAYS AS
  (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT' ELSE 'RULE_DEFINITION_INTENT' END) STORED,
 subject_ref uuid GENERATED ALWAYS AS (coalesce(capability_blueprint_id,rule_definition_intent_id)) STORED NOT NULL,
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,provenance_id),
 FOREIGN KEY(tenant_id,provenance_id,subject_kind,subject_ref)
 REFERENCES ops.artifact_provenance(tenant_id,id,subject_kind,subject_ref) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,capability_blueprint_id) REFERENCES ops.evidence_intent(tenant_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,rule_definition_intent_id) REFERENCES ops.evidence_intent(tenant_id,id) ON DELETE RESTRICT
);
-- Incomplete parent rows cannot survive commit. pg_restore revalidates these FKs.
ALTER TABLE ops.evidence_artifact ADD FOREIGN KEY(tenant_id,id)
 REFERENCES ops.artifact_provenance(tenant_id,artifact_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE ops.artifact_provenance ADD FOREIGN KEY(tenant_id,id)
 REFERENCES ops.artifact_typed_subject(tenant_id,provenance_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE aud.evidence_receipt (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT, version bigint NOT NULL CHECK(version>=0),
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, subject_ref uuid NOT NULL,
 environment text NOT NULL CHECK(environment COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
 test_id text NOT NULL CHECK(test_id COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
 artifact_hash text NOT NULL CHECK(artifact_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
 result text NOT NULL CHECK(result IN ('OPEN','NOT_RUN')), artifact_ref uuid NOT NULL,
 subject_ref_kind text NOT NULL CHECK(subject_ref_kind='ops.evidence_artifact'),
 CHECK(subject_ref=artifact_ref), scope_id uuid NOT NULL, source_receipt_id uuid NOT NULL,
 occurrence_id uuid NOT NULL, origin_actor_id uuid NOT NULL, origin_namespace text NOT NULL, origin_id text NOT NULL,
 origin_occurred_at timestamptz NOT NULL, origin_submitted_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL, source_payload jsonb NOT NULL,
 source_hash text GENERATED ALWAYS AS (ops.flat_evidence_hash(source_payload)) STORED NOT NULL, source_result text NOT NULL,
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,id,result), UNIQUE(tenant_id,source_receipt_id),
 UNIQUE(tenant_id,subject_ref,environment,test_id,artifact_hash),
 FOREIGN KEY(tenant_id,artifact_ref,artifact_hash) REFERENCES ops.evidence_artifact(tenant_id,id,content_hash) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,artifact_ref,scope_id,artifact_hash)
 REFERENCES ops.artifact_provenance(tenant_id,artifact_id,scope_id,content_hash) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,source_receipt_id,scope_id,occurrence_id,origin_actor_id,source_hash,source_result,recorded_at)
 REFERENCES ops.command_receipt(tenant_id,id,scope_id,occurrence_id,actor_id,payload_hash,native_evidence_result,created_at) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,occurrence_id,origin_actor_id,source_hash,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at)
 REFERENCES ops.occurrence(tenant_id,id,actor_id,payload_hash,origin_namespace,origin_id,occurred_at,submitted_at) ON DELETE RESTRICT
);
CREATE INDEX evidence_receipt_artifact_fk ON aud.evidence_receipt(tenant_id,artifact_ref);

-- Validate the selected RFC 3339 grammar (including leap seconds). Convert the
-- numeric offset separately: the wire permits offsets wider than PostgreSQL's parser.
CREATE FUNCTION ops.evidence_time_matches(value text, expected timestamptz) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE secs text; zone text; offset_minutes integer := 0; utc_minute timestamptz;
BEGIN
 IF NOT int.valid_event_fact(jsonb_build_object('key','time','kind','DATETIME','value',value)) THEN RETURN false; END IF;
 IF right(value,1) IN ('Z','z') THEN secs:=substr(left(value,-1),18);
 ELSE
  secs:=substr(left(value,-6),18); zone:=right(value,6);
  offset_minutes:=substr(zone,2,2)::integer*60+right(zone,2)::integer;
  IF left(zone,1)='-' THEN offset_minutes:=-offset_minutes; END IF;
 END IF;
 utc_minute:=make_timestamptz(substr(value,1,4)::integer,substr(value,6,2)::integer,substr(value,9,2)::integer,
                            substr(value,12,2)::integer,substr(value,15,2)::integer,0,'UTC');
 RETURN utc_minute+make_interval(mins => -offset_minutes,secs => secs::double precision)=expected;
END $$;
REVOKE ALL ON FUNCTION ops.evidence_time_matches(text,timestamptz) FROM PUBLIC;

-- Facts must agree with their exact versioned source request and typed recorded result.
-- The three branches have deliberately different source, subject and output rules.
CREATE FUNCTION ops.bind_evidence_source() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $function$
DECLARE
 source_id uuid; r ops.command_receipt; o ops.occurrence; a ops.evidence_artifact; intent ops.evidence_intent;
 action text; revision text; payload jsonb; result jsonb; ts text; d text;
BEGIN
 IF TG_TABLE_NAME='artifact_provenance' THEN source_id:=NEW.producer_receipt_id; ELSE source_id:=NEW.source_receipt_id; END IF;
 SELECT * INTO r FROM ops.command_receipt WHERE (tenant_id,id)=(NEW.tenant_id,source_id);
 IF NOT FOUND OR r.scope_id<>NEW.scope_id OR r.native_evidence_result IS NULL OR r.effect_refs<>'[]'::jsonb OR
    r.error_code IS NOT NULL OR r.safe_next_action IS NOT NULL OR NOT EXISTS(
    SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(r.tenant_id,r.scope_id)
      AND s.valid_from<=r.created_at AND (s.valid_to IS NULL OR r.created_at<s.valid_to))
 THEN RAISE EXCEPTION 'missing scoped no-effect evidence source' USING ERRCODE='23514'; END IF;
 SELECT * INTO o FROM ops.occurrence WHERE (tenant_id,id,actor_id,payload_hash)=(r.tenant_id,r.occurrence_id,r.actor_id,r.payload_hash);
 IF NOT FOUND THEN RAISE EXCEPTION 'unmatched evidence occurrence' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='evidence_intent' THEN
  action:='OpenEvidenceIntent'; revision:='0.11-part02-e10-design-candidate'; ts:=NEW.source_payload->>'expires_at';
  IF ops.evidence_time_matches(ts,NEW.expires_at) IS NOT TRUE THEN
     RAISE EXCEPTION 'invalid intent expiry' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'intent_kind',NEW.intent_kind,'intent_key',NEW.intent_key,
      'target_key',NEW.target_key,'version_key',NEW.version_key,'target_digest',NEW.target_digest,'expires_at',ts);
  result:=jsonb_build_object('intent_id',NEW.id);
 ELSIF TG_TABLE_NAME='artifact_provenance' THEN
  action:='RegisterEvidenceArtifact'; revision:='0.24r-evidence-pair-design';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  SELECT * INTO intent FROM ops.evidence_intent WHERE (tenant_id,id,scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id);
  ts:=NEW.source_payload->>'captured_at'; d:=NEW.source_payload->>'source_description';
  IF a.id IS NULL OR intent.id IS NULL OR NOT (intent.recorded_at<=r.created_at AND r.created_at<intent.expires_at)
     OR a.captured_at>r.created_at OR a.state<>NEW.verification_state OR a.content_hash<>NEW.content_hash
     OR (NEW.kind IN ('RULE_DEFINITION_DOCUMENT','CAPABILITY_SCHEMA') AND NEW.content_hash<>intent.target_digest)
     OR d IS NULL OR length(d) NOT BETWEEN 1 AND 4000
     OR ops.evidence_time_matches(ts,a.captured_at) IS NOT TRUE THEN
    RAISE EXCEPTION 'artifact content, scope, intent or time mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'captured_at',ts,'source_description',d);
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSE
  action:='RecordEvidence'; revision:='0.4-semantic-audit-candidate';
  IF NOT EXISTS(SELECT FROM ops.artifact_provenance p WHERE (p.tenant_id,p.artifact_id,p.scope_id,p.content_hash)=
    (NEW.tenant_id,NEW.artifact_ref,NEW.scope_id,NEW.artifact_hash) AND p.recorded_at<=r.created_at) THEN
   RAISE EXCEPTION 'AUD receipt requires existing scoped provenance' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('subject_kind',NEW.subject_ref_kind,'subject_id',NEW.subject_ref,'environment',NEW.environment,
     'test_id',NEW.test_id,'artifact_hash',NEW.artifact_hash,'result',NEW.result,'artifact_ref',NEW.artifact_ref);
  result:=jsonb_build_object('evidence_receipt_id',NEW.id);
 END IF;
 IF NEW.source_payload IS DISTINCT FROM payload OR ops.flat_evidence_hash(payload) IS DISTINCT FROM r.payload_hash
    OR (r.action_key,r.contract_version,r.result_projection) IS DISTINCT FROM (action,revision,result)
    OR (r.result_hash IS NOT NULL AND r.result_hash IS DISTINCT FROM ops.flat_evidence_hash(result))
 THEN RAISE EXCEPTION 'evidence source request or result mismatch' USING ERRCODE='23514'; END IF;
 NEW.occurrence_id:=o.id; NEW.origin_actor_id:=o.actor_id; NEW.origin_namespace:=o.origin_namespace; NEW.origin_id:=o.origin_id;
 NEW.origin_occurred_at:=o.occurred_at; NEW.origin_submitted_at:=o.submitted_at;
 NEW.recorded_at:=r.created_at; NEW.source_result:=r.native_evidence_result;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION ops.bind_evidence_source() FROM PUBLIC;
CREATE TRIGGER bind_evidence_source BEFORE INSERT ON ops.evidence_intent FOR EACH ROW EXECUTE FUNCTION ops.bind_evidence_source();
CREATE TRIGGER bind_evidence_source BEFORE INSERT ON ops.artifact_provenance FOR EACH ROW EXECUTE FUNCTION ops.bind_evidence_source();
CREATE TRIGGER bind_evidence_source BEFORE INSERT ON aud.evidence_receipt FOR EACH ROW EXECUTE FUNCTION ops.bind_evidence_source();

-- Final, recorded source receipts and evidentiary facts are append-only. This also
-- protects remaining receipt metadata outside the hashed request/result and FK tuple.
CREATE TRIGGER immutable_evidence_source BEFORE UPDATE OR DELETE ON ops.command_receipt
 FOR EACH ROW WHEN (OLD.native_evidence_result IS NOT NULL) EXECUTE FUNCTION iam.reject_identity_retarget();
DO $privacy$
DECLARE t regclass;
BEGIN
 FOREACH t IN ARRAY ARRAY['ops.evidence_intent'::regclass,'ops.evidence_artifact'::regclass,'ops.artifact_provenance'::regclass,
                          'ops.artifact_typed_subject'::regclass,'aud.evidence_receipt'::regclass] LOOP
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC',t);
  EXECUTE format('CREATE TRIGGER immutable_evidence BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget()',t);
  EXECUTE format('CREATE TRIGGER preserve_evidence_history BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
 END LOOP;
END $privacy$;
