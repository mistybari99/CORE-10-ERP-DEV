-- B03 E-1 CANDIDATE: MC04 ruling 2026-12-08 19:53, Q-1 ACCEPT-MODIFIED (design ruling only).
--
-- NOT A MIGRATION. NOT ADMITTED. NO MIGRATION NUMBER. It never goes into migrations/. The candidate suite
-- tests/b03-e1c-postgres.mjs applies it to its own throwaway database, after the whole chain, and only once that
-- database is armed with the live synthetic isolation marker. Anywhere else the first statement refuses (55000)
-- before any write.
--
-- Admission needed before any of this is real: the B03 admission AND the separate held-contract admission RD-082
-- (Q-1(c)). That admission lists only the two candidate pairs below; every other subject stays 55000 before writes.
-- Shared prior objects this candidate changes are owned by 011 (B02). Each one needs a K-3 handover 011 -> the admitted
-- B03 slice, or a reviewed delta from 011's owner (b03/design/e_reentry.json lists them):
--   ops.evidence_intent        CHECK widened by one kind; three nullable typed columns added (the OPENING_IMPORT binding)
--   ops.artifact_provenance    pair CHECK widened by exactly two pairs; intent reference conditioned (PARTY has no intent)
--   ops.artifact_typed_subject two nullable typed columns; exactly one of four typed columns
--   ops.evidence_result_hash   forward-only successor: the three original (action, revision) pairs give the same value
--   bind_evidence_source       the original 011 function is NOT changed; its three triggers keep it for the original
--                              rows (a WHEN clause), and a new binder handles only the two new revisions
--
-- Candidate pairs (exactly two):
--   OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT  T422 opening_import_intent_id -> ops.evidence_intent (tenant_id, id),
--                                                    same scope, intent_kind OPENING_IMPORT (C/301 new kind)
--   PARTY_CONSENT_EVIDENCE / PARTY                   T422 party_id -> mdm.party (tenant_id, id); no evidence_intent row.
--                                                    Its writer stays HELD: FE-081 + B05 COM consent parent and admitted
--                                                    route. Registering evidence never creates or replaces consent.
-- Still HELD with the ruling's re-entry (no pair here): C/170 master retirement (S3b), C/81 and C/83 occurrence/dedup
-- physical evidence (S4), T478 legacy source manifest 0.26r (S5 or later).
--
-- Versioned wires (the frozen 0.11 / 0.24r wires and their three original pairs are not edited):
--   OpenEvidenceIntent        0.11-b03-e1-opening-import-candidate   (OPENING_IMPORT only)
--   RegisterEvidenceArtifact  0.24r-b03-e1-addendum-candidate        (the two candidate pairs only)
-- Digest: ops.opening_import_digest, schema b03.opening_import.v1, a canonical type-aware server digest.
-- Everything stays QUARANTINED. retention_policy_id stays NULL (AP05). No effect, no grant, no consent, no opening batch.

-- ---------------------------------------------------------------- 0. refuse outside an armed synthetic database
DO $$ BEGIN
    IF foundation.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: E1_CANDIDATE_NOT_ADMITTED: the E-1 candidate applies only to an armed synthetic throwaway database; re-entry B03 admission + RD-082 held-contract admission (MC04 2026-12-08 19:53 Q-1(c))'
            USING ERRCODE='55000'; END IF;
    IF EXISTS (SELECT FROM ops.command_receipt WHERE contract_version IN ('0.11-b03-e1-opening-import-candidate','0.24r-b03-e1-addendum-candidate')) THEN
        RAISE EXCEPTION 'E-1 candidate revisions already in use' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. the test-only admission seam
-- A real admission is a reviewed migration. This table only lets the candidate suite show the write path in a throwaway
-- database: a row counts only under THIS database's live marker, and its label says it is not an admission.
CREATE TABLE ops.e1c_simulated_admission (
    pair_key text PRIMARY KEY CHECK (pair_key = 'OPENING_IMPORT'),
    label text NOT NULL CHECK (label = 'SIMULATED_TEST_ONLY_NOT_ADMISSION'),
    isolation_marker_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE ops.e1c_simulated_admission ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ops.e1c_simulated_admission FROM PUBLIC;
GRANT SELECT ON ops.e1c_simulated_admission TO c10_definer;
CREATE POLICY e1c_live_marker ON ops.e1c_simulated_admission FOR SELECT TO c10_definer
    USING (isolation_marker_id = sas.live_synthetic_marker());

CREATE FUNCTION ops.e1c_admitted(p_pair text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT sas.live_synthetic_marker() IS NOT NULL AND EXISTS (
        SELECT FROM ops.e1c_simulated_admission a WHERE a.pair_key = p_pair AND a.isolation_marker_id = sas.live_synthetic_marker())
$$;
REVOKE ALL ON FUNCTION ops.e1c_admitted(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.e1c_admitted(text) TO c10_definer;

-- ---------------------------------------------------------------- 2. canonical type-aware digest (b03.opening_import.v1)
-- Each value carries its type; times are UTC epoch microseconds, so the digest does not depend on a time zone.
CREATE FUNCTION ops.opening_import_digest(p_tenant uuid, p_scope uuid, p_source_identity text, p_source_content_hash text,
    p_mapping_version text, p_mapping_digest text, p_as_of timestamptz, p_expires timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT encode(sha256(convert_to(jsonb_build_object(
        'digest_schema', 'b03.opening_import.v1',
        'tenant_id', jsonb_build_object('type','uuid','value',p_tenant::text),
        'scope_id', jsonb_build_object('type','uuid','value',p_scope::text),
        'source_identity', jsonb_build_object('type','text','value',p_source_identity),
        'source_content_hash', jsonb_build_object('type','sha256','value',p_source_content_hash),
        'mapping_version_key', jsonb_build_object('type','text','value',p_mapping_version),
        'mapping_digest', jsonb_build_object('type','sha256','value',p_mapping_digest),
        'as_of_cutoff', jsonb_build_object('type','timestamptz_utc_epoch_us','value',(extract(epoch FROM p_as_of)*1000000)::bigint::text),
        'expires_at', jsonb_build_object('type','timestamptz_utc_epoch_us','value',(extract(epoch FROM p_expires)*1000000)::bigint::text)
    )::text, 'UTF8')), 'hex')
$$;
REVOKE ALL ON FUNCTION ops.opening_import_digest(uuid,uuid,text,text,text,text,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.opening_import_digest(uuid,uuid,text,text,text,text,timestamptz,timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 3. T276 ops.evidence_intent: OPENING_IMPORT
ALTER TABLE ops.evidence_intent DROP CONSTRAINT evidence_intent_intent_kind_check;
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_intent_kind_check
    CHECK (intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT'));
ALTER TABLE ops.evidence_intent
    ADD COLUMN opening_source_content_hash text CHECK (opening_source_content_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    ADD COLUMN opening_mapping_digest text CHECK (opening_mapping_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    ADD COLUMN opening_as_of_cutoff timestamptz CHECK (isfinite(opening_as_of_cutoff));
-- target_key = declared source identity, version_key = mapping/template version, target_digest = the server digest.
ALTER TABLE ops.evidence_intent ADD CONSTRAINT evidence_intent_opening_binding CHECK (
    CASE WHEN intent_kind = 'OPENING_IMPORT'
         THEN num_nonnulls(opening_source_content_hash, opening_mapping_digest, opening_as_of_cutoff) = 3
              AND opening_as_of_cutoff < expires_at
              AND target_digest = ops.opening_import_digest(tenant_id, scope_id, target_key, opening_source_content_hash,
                                                            version_key, opening_mapping_digest, opening_as_of_cutoff, expires_at)
         ELSE num_nonnulls(opening_source_content_hash, opening_mapping_digest, opening_as_of_cutoff) = 0 END);

-- ---------------------------------------------------------------- 4. receipt witness, forward-only
CREATE OR REPLACE FUNCTION ops.evidence_result_hash(action text, revision text, state text, projection jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN state='RECORDED' AND (action,revision) IN
   (('OpenEvidenceIntent','0.11-part02-e10-design-candidate'),
    ('RegisterEvidenceArtifact','0.24r-evidence-pair-design'),
    ('RecordEvidence','0.4-semantic-audit-candidate'),
    ('OpenEvidenceIntent','0.11-b03-e1-opening-import-candidate'),
    ('RegisterEvidenceArtifact','0.24r-b03-e1-addendum-candidate'))
   THEN encode(sha256(convert_to(action||'|'||revision||'|'||ops.flat_evidence_hash(projection),'UTF8')),'hex') END
$$;

-- ---------------------------------------------------------------- 5. T271 ops.artifact_provenance: exact pairs, conditional intent
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_check;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_check CHECK ((kind,subject_kind) IN (
    ('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),
    ('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'),
    ('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),('PARTY_CONSENT_EVIDENCE','PARTY')));
ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_tenant_id_scope_id_subject_ref_intent__fkey;
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind SET EXPRESSION AS
    (CASE subject_kind WHEN 'RULE_DEFINITION_INTENT' THEN 'RULE_DEFINITION' WHEN 'OPENING_IMPORT_INTENT' THEN 'OPENING_IMPORT'
                       WHEN 'PARTY' THEN NULL ELSE subject_kind END);
ALTER TABLE ops.artifact_provenance ALTER COLUMN intent_kind DROP NOT NULL;
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_intent_pairs CHECK ((intent_kind IS NULL) = (subject_kind = 'PARTY'));
ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_tenant_id_scope_id_subject_ref_intent__fkey
    FOREIGN KEY (tenant_id, scope_id, subject_ref, intent_kind) REFERENCES ops.evidence_intent(tenant_id, scope_id, id, intent_kind) ON DELETE RESTRICT;

-- ---------------------------------------------------------------- 6. T422 ops.artifact_typed_subject: two typed columns
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_tenant_id_provenance_id_subject_kin_fkey;
ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_check;
ALTER TABLE ops.artifact_typed_subject ADD COLUMN opening_import_intent_id uuid, ADD COLUMN party_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_check
    CHECK (num_nonnulls(capability_blueprint_id, rule_definition_intent_id, opening_import_intent_id, party_id) = 1);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS
    (CASE WHEN capability_blueprint_id IS NOT NULL THEN 'CAPABILITY_BLUEPRINT'
          WHEN rule_definition_intent_id IS NOT NULL THEN 'RULE_DEFINITION_INTENT'
          WHEN opening_import_intent_id IS NOT NULL THEN 'OPENING_IMPORT_INTENT'
          WHEN party_id IS NOT NULL THEN 'PARTY' END);
ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS
    (coalesce(capability_blueprint_id, rule_definition_intent_id, opening_import_intent_id, party_id));
ALTER TABLE ops.artifact_typed_subject
    ADD CONSTRAINT artifact_typed_subject_tenant_id_provenance_id_subject_kin_fkey FOREIGN KEY (tenant_id, provenance_id, subject_kind, subject_ref)
        REFERENCES ops.artifact_provenance(tenant_id, id, subject_kind, subject_ref) ON DELETE RESTRICT,
    ADD CONSTRAINT artifact_typed_subject_opening_import_intent_fkey FOREIGN KEY (tenant_id, opening_import_intent_id)
        REFERENCES ops.evidence_intent(tenant_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT artifact_typed_subject_party_fkey FOREIGN KEY (tenant_id, party_id)
        REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT;

-- ---------------------------------------------------------------- 7. binder for the two new revisions only
CREATE FUNCTION ops.bind_evidence_source_e1c() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $function$
DECLARE
 source_id uuid; r ops.command_receipt; o ops.occurrence; a ops.evidence_artifact; intent ops.evidence_intent;
 action text; revision text; payload jsonb; result jsonb; ts text; cut text; d text; ca text; ct text;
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
  IF NEW.intent_kind IS DISTINCT FROM 'OPENING_IMPORT' THEN RAISE EXCEPTION 'evidence intent kind not admitted' USING ERRCODE='23514'; END IF;
  action:='OpenEvidenceIntent'; revision:='0.11-b03-e1-opening-import-candidate';
  ts:=NEW.source_payload->>'expires_at'; cut:=NEW.source_payload->>'as_of_cutoff';
  IF ops.evidence_time_matches(ts,NEW.expires_at) IS NOT TRUE OR ops.evidence_time_matches(cut,NEW.opening_as_of_cutoff) IS NOT TRUE THEN
     RAISE EXCEPTION 'invalid opening intent time' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'intent_kind',NEW.intent_kind,'intent_key',NEW.intent_key,
      'source_identity',NEW.target_key,'source_content_hash',NEW.opening_source_content_hash,'mapping_version_key',NEW.version_key,
      'mapping_digest',NEW.opening_mapping_digest,'as_of_cutoff',cut,'expires_at',ts,
      'digest_schema','b03.opening_import.v1','target_digest',NEW.target_digest);
  result:=jsonb_build_object('intent_id',NEW.id,'target_digest',NEW.target_digest);
 ELSIF TG_TABLE_NAME='artifact_provenance' THEN
  IF (NEW.kind,NEW.subject_kind) NOT IN (('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),('PARTY_CONSENT_EVIDENCE','PARTY')) THEN
     RAISE EXCEPTION 'evidence pair not admitted' USING ERRCODE='23514'; END IF;
  action:='RegisterEvidenceArtifact'; revision:='0.24r-b03-e1-addendum-candidate';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  ts:=NEW.source_payload->>'captured_at'; d:=NEW.source_payload->>'source_description';
  IF a.id IS NULL OR a.captured_at>r.created_at OR a.state<>NEW.verification_state OR a.content_hash<>NEW.content_hash
     OR a.retention_policy_id IS NOT NULL OR d IS NULL OR length(d) NOT BETWEEN 1 AND 4000
     OR ops.evidence_time_matches(ts,a.captured_at) IS NOT TRUE THEN
    RAISE EXCEPTION 'artifact content, scope or time mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'captured_at',ts,'source_description',d);
  IF NEW.subject_kind='OPENING_IMPORT_INTENT' THEN
   SELECT * INTO intent FROM ops.evidence_intent
    WHERE (tenant_id,id,scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id) AND intent_kind='OPENING_IMPORT';
   -- the uploaded bytes are the declared source file: same hash as the intent bound
   IF intent.id IS NULL OR NOT (intent.recorded_at<=r.created_at AND r.created_at<intent.expires_at)
      OR NEW.content_hash<>intent.opening_source_content_hash THEN
     RAISE EXCEPTION 'opening artifact does not match its opening import intent' USING ERRCODE='23514'; END IF;
   payload:=payload||jsonb_build_object('intent_target_digest',intent.target_digest);
  ELSE
   -- PARTY: the actual current party with a role at exactly this scope; no evidence_intent row exists or is invented
   ca:=NEW.source_payload->>'consent_assertion'; ct:=NEW.source_payload->>'asserted_at';
   IF NOT EXISTS (SELECT FROM mdm.party p WHERE (p.tenant_id,p.id)=(NEW.tenant_id,NEW.subject_ref) AND p.state='ACTIVE')
      OR NOT EXISTS (SELECT FROM mdm.party_role x WHERE (x.tenant_id,x.party_id,x.scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id)
                     AND x.valid_from<=r.created_at AND (x.valid_to IS NULL OR r.created_at<x.valid_to))
      OR ca IS NULL OR ca NOT IN ('GRANT','WITHDRAW') OR ops.evidence_time_matches(ct,(ct)::timestamptz) IS NOT TRUE
      OR (ct)::timestamptz>r.created_at
      OR coalesce(NEW.source_payload->>'consent_purpose_key','') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
      OR coalesce(NEW.source_payload->>'consent_channel_key','') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
     RAISE EXCEPTION 'consent evidence does not match a current party at this scope' USING ERRCODE='23514'; END IF;
   payload:=payload||jsonb_build_object('consent_purpose_key',NEW.source_payload->>'consent_purpose_key',
       'consent_channel_key',NEW.source_payload->>'consent_channel_key','consent_assertion',ca,'asserted_at',ct);
  END IF;
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSE
  RAISE EXCEPTION 'E-1 candidate binder: unexpected table' USING ERRCODE='23514';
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
REVOKE ALL ON FUNCTION ops.bind_evidence_source_e1c() FROM PUBLIC;
-- The original 011 binder keeps exactly its original rows; the new binder takes only the rest. One fires per row.
DROP TRIGGER bind_evidence_source ON ops.evidence_intent;
DROP TRIGGER bind_evidence_source ON ops.artifact_provenance;
CREATE TRIGGER bind_evidence_source BEFORE INSERT ON ops.evidence_intent FOR EACH ROW
    WHEN (NEW.intent_kind IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION')) EXECUTE FUNCTION ops.bind_evidence_source();
CREATE TRIGGER bind_evidence_source_e1c BEFORE INSERT ON ops.evidence_intent FOR EACH ROW
    WHEN (NEW.intent_kind IS NULL OR NEW.intent_kind NOT IN ('CAPABILITY_BLUEPRINT','RULE_DEFINITION')) EXECUTE FUNCTION ops.bind_evidence_source_e1c();
CREATE TRIGGER bind_evidence_source BEFORE INSERT ON ops.artifact_provenance FOR EACH ROW
    WHEN ((NEW.kind,NEW.subject_kind) IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),
          ('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT'))) EXECUTE FUNCTION ops.bind_evidence_source();
CREATE TRIGGER bind_evidence_source_e1c BEFORE INSERT ON ops.artifact_provenance FOR EACH ROW
    WHEN ((NEW.kind,NEW.subject_kind) NOT IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),
          ('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) OR NEW.kind IS NULL OR NEW.subject_kind IS NULL)
    EXECUTE FUNCTION ops.bind_evidence_source_e1c();

-- ---------------------------------------------------------------- 8. candidate writer: C/301 OpenEvidenceIntent OPENING_IMPORT
-- Holds first (no write): the live marker, then the admission (RD-082 + B03). Then authority, resource admission, replay.
CREATE FUNCTION api._e1c_open_opening_import_intent(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (intent_id uuid, command_receipt_id uuid, target_digest text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; ex timestamptz; cut timestamptz; ok boolean; dg text; h text; pl jsonb; w record;
        prior ops.command_receipt; pi ops.evidence_intent; at timestamptz; s bigint;
        iid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid(); res jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(q) x) = ARRAY['as_of_cutoff','expires_at','intent_key','intent_kind',
              'mapping_digest','mapping_version_key','scope_id','source_content_hash','source_identity']
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE jsonb_typeof(e.value) <> 'string')
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND q->>'intent_kind' = 'OPENING_IMPORT'
          AND (q->>'intent_key') COLLATE "C" ~ kp AND (q->>'source_identity') COLLATE "C" ~ kp AND (q->>'mapping_version_key') COLLATE "C" ~ kp
          AND (q->>'source_content_hash') COLLATE "C" ~ '^[a-f0-9]{64}$' AND (q->>'mapping_digest') COLLATE "C" ~ '^[a-f0-9]{64}$';
    IF ok THEN
        BEGIN ex := (q->>'expires_at')::timestamptz; cut := (q->>'as_of_cutoff')::timestamptz;
              ok := isfinite(ex) AND isfinite(cut) AND cut < ex AND ops.evidence_time_matches(q->>'expires_at', ex) IS TRUE
                    AND ops.evidence_time_matches(q->>'as_of_cutoff', cut) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'opening_import_intent_request_invalid' USING ERRCODE='23514'; END IF;
    IF sas.live_synthetic_marker() IS NULL OR NOT ops.e1c_admitted('OPENING_IMPORT') THEN
        RAISE EXCEPTION 'HELD: OPENING_IMPORT_INTENT_NOT_ADMITTED: OpenEvidenceIntent OPENING_IMPORT is an E-1 design candidate only; re-entry B03 admission + RD-082 held-contract admission listing OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (MC04 2026-12-08 19:53 Q-1(c))'
            USING ERRCODE='55000'; END IF;
    sc := (q->>'scope_id')::uuid;
    dg := ops.opening_import_digest(p_tenant, sc, q->>'source_identity', q->>'source_content_hash', q->>'mapping_version_key',
                                    q->>'mapping_digest', cut, ex);
    pl := q || jsonb_build_object('digest_schema','b03.opening_import.v1','target_digest',dg);
    h := ops.flat_evidence_hash(pl);
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'OpenEvidenceIntent');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('OpenEvidenceIntent');
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'OpenEvidenceIntent',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pi FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.source_receipt_id=prior.id;
        RETURN QUERY SELECT pi.id, prior.id, pi.target_digest,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.evidence_intent' AND r.subject_id=pi.id
               AND r.action_key='OpenEvidenceIntent'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_intent:'||p_tenant::text||':'||sc::text||':OPENING_IMPORT:'||(q->>'intent_key'), 0));
    IF EXISTS (SELECT FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.scope_id=sc AND i.intent_kind='OPENING_IMPORT'
               AND i.intent_key=q->>'intent_key') THEN
        RAISE EXCEPTION 'evidence_intent_key_exists' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    IF ex <= at THEN RAISE EXCEPTION 'evidence_intent_expiry_not_future' USING ERRCODE='23514'; END IF;
    res := jsonb_build_object('intent_id', iid, 'target_digest', dg);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.evidence_intent',iid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'OpenEvidenceIntent',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.11-b03-e1-opening-import-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_intent (id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,
        opening_source_content_hash,opening_mapping_digest,opening_as_of_cutoff,
        source_receipt_id,occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_payload,source_result)
      VALUES (iid,p_tenant,sc,'OPENING_IMPORT',q->>'intent_key',q->>'source_identity',q->>'mapping_version_key',dg,ex,
        q->>'source_content_hash',q->>'mapping_digest',cut,
        rcp,occ,w.actor_id,'ops.evidence_intent',iid::text,at,at,at,pl,
        (SELECT c.native_evidence_result FROM ops.command_receipt c WHERE c.tenant_id=p_tenant AND c.id=rcp));
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'OpenEvidenceIntent', 'ops.evidence_intent', iid, h::char(64));
    RETURN QUERY SELECT iid, rcp, dg, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. candidate writer: C/299 RegisterEvidenceArtifact addendum
-- Only OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT can ever reach a write. The consent pair, the three original B02
-- pairs and every other subject are refused before authority and before any write.
CREATE FUNCTION api._e1c_register_evidence_artifact(p_subject text, p_tenant uuid, p_request jsonb, p_object_bytes bytea, p_idempotency_key text)
RETURNS TABLE (artifact_id uuid, provenance_id uuid, command_receipt_id uuid, content_hash text, status text, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); kp text := '^[A-Za-z0-9_.:/-]{1,160}$';
        q jsonb := p_request; sc uuid; sid uuid; cap timestamptz; ok boolean; h text; ch text; pl jsonb; w record; it ops.evidence_intent;
        prior ops.command_receipt; pp ops.artifact_provenance; at timestamptz; s bigint; res jsonb;
        aid uuid := gen_random_uuid(); pid uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
        base text[] := ARRAY['captured_at','kind','media_type','scope_id','source_description','subject_id','subject_kind'];
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_bound_subject(p_subject);
    PERFORM pol.require_read_committed();
    ok := p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key IS NOT NULL AND p_idempotency_key COLLATE "C" ~ kp
          AND p_object_bytes IS NOT NULL AND octet_length(p_object_bytes) BETWEEN 1 AND 10485760
          AND NOT EXISTS (SELECT FROM jsonb_each(q) e WHERE jsonb_typeof(e.value) <> 'string')
          AND (SELECT bool_and(q ? k) FROM unnest(base) k)
          AND (q->>'scope_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'subject_id') COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (q->>'kind') COLLATE "C" ~ '^[A-Z_]{1,64}$' AND (q->>'subject_kind') COLLATE "C" ~ '^[A-Z_]{1,64}$'
          AND (q->>'media_type') COLLATE "C" ~ kp AND char_length(q->>'source_description') BETWEEN 1 AND 4000;
    IF ok THEN
        BEGIN cap := (q->>'captured_at')::timestamptz; ok := isfinite(cap) AND ops.evidence_time_matches(q->>'captured_at', cap) IS TRUE;
        EXCEPTION WHEN OTHERS THEN ok := false; END;
    END IF;
    IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    -- holds, in this order, before authority and before any write
    IF (q->>'kind', q->>'subject_kind') IN (('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),('CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'),
                                            ('CAPABILITY_TEST_PLAN','CAPABILITY_BLUEPRINT')) THEN
        RAISE EXCEPTION 'HELD: B02_EVIDENCE_PAIR_NOT_REOPENED: the original 0.24r pair %/% keeps its B02 producer; the E-1 addendum does not reopen it (MC04 2026-12-08 19:53 Q-1(c))',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    IF (q->>'kind', q->>'subject_kind') = ('PARTY_CONSENT_EVIDENCE','PARTY') THEN
        RAISE EXCEPTION 'HELD: CONSENT_EVIDENCE_PAIR_HELD: PARTY_CONSENT_EVIDENCE / PARTY is an E-1 design candidate; its writer stays HELD until FE-081 and the B05 COM consent parent and admitted route exist; evidence registration never creates or replaces consent (MC04 2026-12-08 19:53 Q-1; 16:08 C1/A5)'
            USING ERRCODE='55000'; END IF;
    IF (q->>'kind', q->>'subject_kind') IS DISTINCT FROM ('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT') THEN
        RAISE EXCEPTION 'HELD: EVIDENCE_PAIR_NOT_ADMITTED: %/% is not an E-1 candidate pair; master retirement C/170 (re-entry S3b: native MDM owner, exact subject-kind resolver, typed FK, successor, reviewed crosswalk, pair delta), occurrence/dedup C/81, C/83 (re-entry S4: OPS owner proves a sealed capture or reviewed inert typed capture intent) and legacy manifest T478 0.26r (re-entry S5 or later: private producer, source access authorization, immutable digest/cutoff, typed pre-existing provenance, review, exact 0.26r admission) stay HELD (MC04 2026-12-08 19:53 Q-1)',
            q->>'kind', q->>'subject_kind' USING ERRCODE='55000'; END IF;
    IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(q) x) <> base THEN
        RAISE EXCEPTION 'evidence_artifact_request_invalid' USING ERRCODE='23514'; END IF;
    IF sas.live_synthetic_marker() IS NULL OR NOT ops.e1c_admitted('OPENING_IMPORT') THEN
        RAISE EXCEPTION 'HELD: OPENING_EVIDENCE_PAIR_NOT_ADMITTED: OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT is an E-1 design candidate only; re-entry B03 admission + RD-082 held-contract admission listing only the two candidate pairs (MC04 2026-12-08 19:53 Q-1(c))'
            USING ERRCODE='55000'; END IF;
    sc := (q->>'scope_id')::uuid; sid := (q->>'subject_id')::uuid; ch := encode(sha256(p_object_bytes),'hex');
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'RegisterEvidenceArtifact');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('RegisterEvidenceArtifact');
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.evidence_artifact.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RegisterEvidenceArtifact',p_idempotency_key);
    IF FOUND THEN
        SELECT * INTO pp FROM ops.artifact_provenance p WHERE p.tenant_id=p_tenant AND p.producer_receipt_id=prior.id;
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.scope_id<>sc OR pp.subject_ref<>sid OR pp.content_hash<>ch OR pp.source_payload->>'captured_at'<>q->>'captured_at'
           OR pp.source_payload->>'source_description'<>q->>'source_description'
           OR (SELECT x.media_type FROM ops.evidence_artifact x WHERE x.tenant_id=p_tenant AND x.id=pp.artifact_id)<>q->>'media_type' THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT pp.artifact_id, pp.id, prior.id, pp.content_hash, pp.verification_state,
            (SELECT r.seq FROM aud.audit_record r WHERE r.tenant_id=p_tenant AND r.subject_table='ops.artifact_provenance' AND r.subject_id=pp.id
               AND r.action_key='RegisterEvidenceArtifact'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    at := clock_timestamp();
    SELECT * INTO it FROM ops.evidence_intent i WHERE i.tenant_id=p_tenant AND i.id=sid;
    IF it.id IS NULL THEN RAISE EXCEPTION 'opening_import_intent_unknown' USING ERRCODE='23503'; END IF;
    IF it.intent_kind<>'OPENING_IMPORT' OR it.scope_id<>sc THEN RAISE EXCEPTION 'opening_import_intent_kind_or_scope_mismatch' USING ERRCODE='23514'; END IF;
    IF it.expires_at<=at THEN RAISE EXCEPTION 'opening_import_intent_expired' USING ERRCODE='23514'; END IF;
    IF ch<>it.opening_source_content_hash THEN RAISE EXCEPTION 'opening_source_bytes_do_not_match_intent' USING ERRCODE='23514'; END IF;
    IF cap>at THEN RAISE EXCEPTION 'evidence_captured_at_in_future' USING ERRCODE='23514'; END IF;
    pl := jsonb_build_object('scope_id',sc,'kind','OPENING_SOURCE_DOCUMENT','subject_kind','OPENING_IMPORT_INTENT','subject_id',sid,
        'quarantined_object_ref',p_tenant::text||'/'||aid::text,'expected_content_hash',ch,'captured_at',q->>'captured_at',
        'source_description',q->>'source_description','intent_target_digest',it.target_digest);
    h := ops.flat_evidence_hash(pl);
    res := jsonb_build_object('artifact_id',aid,'content_hash',ch,'status','QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'ops.artifact_provenance',pid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RegisterEvidenceArtifact',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.24r-b03-e1-addendum-candidate',
        gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,retention_policy_id,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,p_tenant::text||'/'||aid::text,ch,q->>'media_type',NULL,cap,'QUARANTINED',p_object_bytes);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload,
        occurrence_id,origin_actor_id,origin_namespace,origin_id,origin_occurred_at,origin_submitted_at,recorded_at,source_result)
      VALUES (pid,p_tenant,aid,sc,rcp,'OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT',sid,ch,'QUARANTINED',pl,
        occ,w.actor_id,'ops.artifact_provenance',pid::text,at,at,at,'');
    INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,opening_import_intent_id) VALUES (gen_random_uuid(),p_tenant,pid,sid);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'RegisterEvidenceArtifact', 'ops.artifact_provenance', pid, h::char(64));
    RETURN QUERY SELECT aid, pid, rcp, ch, 'QUARANTINED'::text, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- The single OPS writer inserts the artifact, its provenance and typed subject (the 057 evidence_intent pattern: INSERT for the
-- definer only, within the audited tenant; the app role keeps no privilege).
GRANT INSERT ON ops.evidence_artifact, ops.artifact_provenance, ops.artifact_typed_subject TO c10_definer;
CREATE POLICY c10_definer_insert ON ops.evidence_artifact FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON ops.artifact_provenance FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON ops.artifact_typed_subject FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

-- ---------------------------------------------------------------- 10. ownership and privileges (the 057 pattern)
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE (n.nspname='ops' AND p.proname IN ('bind_evidence_source_e1c'))
                OR (n.nspname='api' AND p.proname IN ('_e1c_open_opening_import_intent','_e1c_register_evidence_artifact')) LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', r.sig);
        IF r.prosecdef THEN
            EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        END IF;
    END LOOP;
END $$;
