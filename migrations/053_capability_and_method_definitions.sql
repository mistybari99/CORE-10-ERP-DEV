-- 053 Capability registration, registry reconciliation, method-family status and PreviewActivation diff (slice F; C10-DEC-0013, C10-DEC-0016;
-- MC04 R-11, R-03 part F, R-12, RT-5; FND-B02-19, FND-19 / R-03, FND-B02-20, FND-B02-21). SYNTHETIC-ONLY where it writes anything.
--
-- B-2 STAYS. Operational root trust is not admitted: pol.capability keeps the constraint capability_platform_attestation_dependency under
-- the same name, now the "equivalent explicit fail-closed operational restriction" of R-11: it is false for EVERY row that is not a complete
-- SYNTHETIC registration, so the 013 refusal of an operational row is word for word unchanged (also with triggers off). A SYNTHETIC row is
-- accepted only from the native writer (current_user c10_definer), only under this database's LIVE synthetic isolation marker (039) and only
-- with the exact disposable environment identity (marker, database OID, provisioner OID, database name, release environment) recomputed by
-- the database. No trigger is disabled, no fixture key is used, no operational grant exists. A REGISTERED capability is never ACTIVE: the
-- 043 manifest compiler reads only ACTIVE capabilities, so registration alone never admits activation (C/278 "no runtime activation from
-- registration alone"; RT-5), never creates a grant, an entitlement or an assignment.
--
-- 1. RegisterCapability (C/9, T pol.capability; contract 0.4-semantic-audit-candidate), platform-restricted (044 pattern: verified subject,
--    live synthetic PLATFORM grant 'RegisterCapability', independent bounded synthetic review 'ReviewCapabilityRegistration'). Refused:
--    the four held capabilities A-01.01, E-10.02, G-02.05, I-06.07 (043, RT-5); provider / paid platform capabilities (B-8/B-9); unknown
--    or HELD registry keys; keys with no selected typed schema (HELD); a handler / schema other than the allowlisted one; a proof that is not
--    a native PASS of the proof tenant's exact current release (D 049, 9b); dependencies that are not current. Effects: none (C/9).
-- 2. FND-19 / R-03: iam.action_registration_state (051; K-3) resolves a registered key to its exact synthetic capability, handler, schema,
--    proof release and environment, with its whole dependency DAG; any mismatch (forged row, cycle, dead marker, changed environment) is
--    REGISTRY_DRIFT. A key with no capability row keeps the 048/051 answer (no rename, no automatic grant, no second authority store).
-- 3. FND-B02-20 (method_version_ref family producer): STOPPED, not built here. The 031 trigger pol.require_native_definition refuses every
--    family but APPROVAL and the 052 pol.require_native_request forces RegisterRuleDefinition to APPROVAL; neither is in F's K-3 list.
--    The Lead amends K-3 (or rules) first; the suite pins both refusals.
-- 4. PreviewActivation (C/105; K-3 api.preview_activation, pro.preview_basis): the preview basis carries a before/after diff against the
--    business's ACTIVE plan (capabilities, methods, packs, obligations); screens and roles are HELD (no registry binds them to a plan).
--    Redaction: no capability id, no entitlement detail. The diff is deterministic, so ActivateProfile (049) recomputes the same hash.
-- Disclosed limits: proof currency is checked when the capability is registered (the proof tenant's release head is tenant-RLS data; the
-- reconciliation does not re-read it); api.grant_authority calls iam.grantable_action_check directly (048, slice A), so grant time does not
-- see REGISTRY_DRIFT until that function's owner adopts iam.action_registration_state; the platform writers write no tenant audit chain
-- record and no command receipt (044 platform precedent).

-- ---------------------------------------------------------------- 0. preconditions: B-2 stands and no capability row exists
DO $$ BEGIN
    IF (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='pol.capability'::regclass AND c.conname='capability_platform_attestation_dependency')
       IS DISTINCT FROM 'CHECK (false)' THEN RAISE EXCEPTION '053 expects the 013 B-2 CHECK (false) on pol.capability'; END IF;
    IF EXISTS (SELECT FROM pol.capability) THEN RAISE EXCEPTION '053 expects no pol.capability row (B-2 admitted none)'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. selected typed handler / schema (migration-seeded, immutable)
-- Only actions that are SUPPORTED in the 048 registry AND have a Master command contract (02 design candidate C/n) have a selected
-- schema: the Master contract version. Every other registry key (AddMember, approval_settings.*, CloseSite, ...) has none: HELD.
CREATE TABLE pol.capability_handler_schema (
    action_key text PRIMARY KEY REFERENCES iam.grantable_action(action_key) ON DELETE RESTRICT,
    handler_key text NOT NULL CHECK (handler_key COLLATE "C" ~ '^api\.[a-z_]{1,63}$'),
    schema_version text NOT NULL CHECK (schema_version COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    master_ref text NOT NULL UNIQUE CHECK (master_ref COLLATE "C" ~ '^C/[0-9]{1,4}$')
);
INSERT INTO pol.capability_handler_schema (action_key,handler_key,schema_version,master_ref)
SELECT g.action_key, 'api.'||g.handler, v.schema_version, v.master_ref
  FROM (VALUES ('GrantAuthority','0.4-semantic-audit-candidate','C/0'), ('RevokeAuthority','0.8-part02-e5-semantic-design-candidate','C/1'),
               ('SwitchContext','0.4-semantic-audit-candidate','C/2'), ('PublishPolicy','0.4-semantic-audit-candidate','C/4'),
               ('ReviewAction','0.9-part02-e7-integrated-design-candidate','C/7'), ('CreateSite','0.4-semantic-audit-candidate','C/13'),
               ('PauseSite','0.4-semantic-audit-candidate','C/14'), ('GrantSupport','0.4-semantic-audit-candidate','C/101'),
               ('ComposeProfile','0.4-semantic-audit-candidate','C/104'), ('PreviewActivation','0.4-semantic-audit-candidate','C/105'),
               ('ActivateProfile','0.4-semantic-audit-candidate','C/106'), ('RetirePack','0.4-semantic-audit-candidate','C/107'),
               ('TransitionRequest','0.4-semantic-audit-candidate','C/189'), ('RegisterRuleDefinition','0.11-part02-e10-design-candidate','C/278'),
               ('ResumeSite','0.4-semantic-audit-candidate','C/280'), ('TransitionCapabilityAssignment','0.11-part02-e10-design-candidate','C/293'))
       AS v(action_key,schema_version,master_ref)
  JOIN iam.grantable_action g ON g.action_key=v.action_key AND g.state='SUPPORTED';
DO $$ BEGIN
    IF (SELECT count(*) FROM pol.capability_handler_schema)<>16 THEN RAISE EXCEPTION '053 expects 16 selected handler schemas'; END IF;
END $$;
CREATE TRIGGER immutable_capability_handler_schema BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.capability_handler_schema
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 2. the independent synthetic review of one exact registration request
CREATE TABLE pol.capability_registration_review (
    id uuid PRIMARY KEY,
    request_digest char(64) NOT NULL CHECK (request_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    reviewer_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    reviewed_at timestamptz NOT NULL CHECK (isfinite(reviewed_at)),
    valid_until timestamptz NOT NULL CHECK (isfinite(valid_until) AND valid_until>reviewed_at AND valid_until<=reviewed_at+interval '24 hours'),
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$')
);
CREATE INDEX capability_registration_review_reviewer ON pol.capability_registration_review(reviewer_id);
CREATE INDEX capability_registration_review_grant ON pol.capability_registration_review(platform_grant_id);
CREATE INDEX capability_registration_review_marker ON pol.capability_registration_review(marker_id);
CREATE TRIGGER immutable_capability_registration_review BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.capability_registration_review
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- ---------------------------------------------------------------- 3. pol.capability: the synthetic registration columns and the B-2 boundary
ALTER TABLE pol.capability
    ADD COLUMN attestation_class text CHECK (attestation_class='SYNTHETIC'),
    ADD COLUMN synthetic_marker_id uuid REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    ADD COLUMN environment_digest char(64) CHECK (environment_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    ADD COLUMN release_identity_id uuid,
    ADD COLUMN release_environment text,
    ADD COLUMN registered_by uuid REFERENCES iam.principal(id) ON DELETE RESTRICT,
    ADD COLUMN platform_grant_id uuid REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    ADD COLUMN review_id uuid UNIQUE REFERENCES pol.capability_registration_review(id) ON DELETE RESTRICT,
    ADD COLUMN idempotency_key text UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    ADD COLUMN payload_hash char(64) CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    ADD CONSTRAINT capability_release_fkey FOREIGN KEY (proof_tenant_id,release_identity_id,release_environment)
        REFERENCES aud.release_identity(tenant_id,id,environment) ON DELETE RESTRICT,
    DROP CONSTRAINT capability_platform_attestation_dependency;
ALTER TABLE pol.capability ADD CONSTRAINT capability_platform_attestation_dependency CHECK (
        attestation_class IS NOT DISTINCT FROM 'SYNTHETIC' AND state='REGISTERED' AND version=1 AND updated_at=created_at
        AND synthetic_marker_id IS NOT NULL AND environment_digest IS NOT NULL AND release_identity_id IS NOT NULL AND release_environment IS NOT NULL
        AND registered_by IS NOT NULL AND platform_grant_id IS NOT NULL AND review_id IS NOT NULL AND idempotency_key IS NOT NULL AND payload_hash IS NOT NULL);
CREATE INDEX capability_marker_fk ON pol.capability(synthetic_marker_id);
CREATE INDEX capability_release_fk ON pol.capability(proof_tenant_id,release_identity_id,release_environment);
CREATE INDEX capability_registered_by_fk ON pol.capability(registered_by);
CREATE INDEX capability_platform_grant_fk ON pol.capability(platform_grant_id);

-- The exact disposable environment identity, recomputed by the database (never supplied by a caller).
CREATE FUNCTION pol.capability_environment_digest(p_marker uuid, p_release_environment text) RETURNS char(64)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC   -- pre-parsed (as 044 sas.live_synthetic_marker): the definer needs no USAGE on schema foundation
    SELECT encode(sha256(convert_to(concat_ws('|','c10.pol.capability.environment.v1',p_marker::text,
        (SELECT d.oid::text FROM pg_database d WHERE d.datname=current_database()),foundation.synthetic_provisioner_oid()::text,
        current_database(),p_release_environment),'UTF8')),'hex')::char(64);
END;
REVOKE ALL ON FUNCTION pol.capability_environment_digest(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.capability_environment_digest(uuid,text) TO c10_definer;

-- A row that is not SYNTHETIC passes through untouched, so the B-2 CHECK refuses it with the 013 text. A SYNTHETIC row needs the native
-- writer, the live marker and the exact environment identity.
CREATE FUNCTION pol.check_capability_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE mk uuid;
BEGIN
    IF NEW.attestation_class IS DISTINCT FROM 'SYNTHETIC' THEN RETURN NEW; END IF;
    IF current_user<>'c10_definer' THEN RAISE EXCEPTION 'capability_registration_requires_the_native_writer' USING ERRCODE='42501'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL OR NEW.synthetic_marker_id IS DISTINCT FROM mk THEN RAISE EXCEPTION 'capability_synthetic_marker_not_live' USING ERRCODE='42501'; END IF;
    IF NEW.environment_digest IS DISTINCT FROM pol.capability_environment_digest(NEW.synthetic_marker_id, NEW.release_environment) THEN
        RAISE EXCEPTION 'capability_environment_identity_mismatch' USING ERRCODE='42501'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.check_capability_registration() FROM PUBLIC;
CREATE TRIGGER check_capability_registration BEFORE INSERT ON pol.capability FOR EACH ROW EXECUTE FUNCTION pol.check_capability_registration();
GRANT INSERT ON pol.capability TO c10_definer;
CREATE POLICY c10_definer_insert_synthetic ON pol.capability FOR INSERT TO c10_definer
    WITH CHECK (attestation_class='SYNTHETIC' AND synthetic_marker_id=sas.live_synthetic_marker());

-- ---------------------------------------------------------------- 4. the dependency DAG (edges only to OLDER capabilities: acyclic by construction)
CREATE TABLE pol.capability_dependency (
    capability_id uuid NOT NULL REFERENCES pol.capability(id) ON DELETE RESTRICT,
    dependency_id uuid NOT NULL REFERENCES pol.capability(id) ON DELETE RESTRICT,
    PRIMARY KEY (capability_id,dependency_id),
    CHECK (capability_id<>dependency_id)
);
CREATE INDEX capability_dependency_dependency ON pol.capability_dependency(dependency_id);
CREATE FUNCTION pol.check_capability_dependency() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user<>'c10_definer' THEN RAISE EXCEPTION 'capability_dependency_requires_the_native_writer' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS (SELECT FROM pol.capability c JOIN pol.capability d ON d.id=NEW.dependency_id WHERE c.id=NEW.capability_id AND d.created_at<c.created_at) THEN
        RAISE EXCEPTION 'capability_dependency_not_acyclic' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.check_capability_dependency() FROM PUBLIC;
CREATE TRIGGER check_capability_dependency BEFORE INSERT ON pol.capability_dependency FOR EACH ROW EXECUTE FUNCTION pol.check_capability_dependency();
CREATE TRIGGER immutable_capability_dependency BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.capability_dependency
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['capability_handler_schema','capability_registration_review','capability_dependency'] LOOP
        EXECUTE format('ALTER TABLE pol.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE pol.%I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON pol.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT ON pol.%I TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON pol.%I FOR SELECT TO c10_definer USING (true)', t);
    END LOOP;
END $$;
GRANT INSERT ON pol.capability_registration_review, pol.capability_dependency TO c10_definer;
CREATE POLICY c10_definer_insert ON pol.capability_registration_review FOR INSERT TO c10_definer WITH CHECK (marker_id=sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON pol.capability_dependency FOR INSERT TO c10_definer WITH CHECK (true);

-- ---------------------------------------------------------------- 5. reconciliation (FND-19 / R-03)
-- NONE: no capability row for the key. RECONCILED: exactly one SYNTHETIC REGISTERED row under the live marker and the exact environment,
-- its handler and schema the selected ones of a SUPPORTED registry key whose handler exists, and the same for every capability reachable
-- through its dependencies, with no cycle. DRIFT: anything else.
CREATE FUNCTION pol.capability_reconciliation(p_action text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE mk uuid;
BEGIN
    IF NOT EXISTS (SELECT FROM pol.capability x WHERE x.action_key=p_action) THEN RETURN 'NONE'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL OR (SELECT count(*) FROM pol.capability x WHERE x.action_key=p_action)<>1 THEN RETURN 'DRIFT'; END IF;
    IF EXISTS (
        WITH RECURSIVE r(id, path, cyc) AS (
            SELECT x.id, ARRAY[x.id], false FROM pol.capability x WHERE x.action_key=p_action
            UNION ALL
            SELECT d.dependency_id, r.path||d.dependency_id, d.dependency_id=ANY(r.path)
              FROM r JOIN pol.capability_dependency d ON d.capability_id=r.id WHERE NOT r.cyc)
        SELECT FROM r LEFT JOIN pol.capability x ON x.id=r.id
                      LEFT JOIN iam.grantable_action g ON g.action_key=x.action_key
                      LEFT JOIN pol.capability_handler_schema h ON h.action_key=x.action_key
         WHERE r.cyc OR x.id IS NULL
            OR x.attestation_class IS DISTINCT FROM 'SYNTHETIC' OR x.state<>'REGISTERED' OR x.synthetic_marker_id IS DISTINCT FROM mk
            OR x.environment_digest IS DISTINCT FROM pol.capability_environment_digest(x.synthetic_marker_id, x.release_environment)
            OR g.state IS DISTINCT FROM 'SUPPORTED' OR h.handler_key IS DISTINCT FROM x.handler_key OR x.handler_key IS DISTINCT FROM 'api.'||g.handler
            OR h.schema_version IS DISTINCT FROM x.schema_version
            OR NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname=g.handler)
            OR (SELECT count(*) FROM pol.capability y WHERE y.action_key=x.action_key)<>1) THEN RETURN 'DRIFT'; END IF;
    RETURN 'RECONCILED';
END $$;
REVOKE ALL ON FUNCTION pol.capability_reconciliation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.capability_reconciliation(text) TO c10_definer;

-- 051 body (non-raising registry state) + the reconciliation of a registered key. Unregistered interim keys answer exactly as before.
CREATE OR REPLACE FUNCTION iam.action_registration_state(p_tenant uuid, p_action text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE k text;
BEGIN
    k := iam.grantable_action_check(p_tenant, p_action);
    IF pol.capability_reconciliation(p_action)='DRIFT' THEN RETURN 'REGISTRY_DRIFT'; END IF;
    RETURN k;
EXCEPTION WHEN check_violation THEN
    RETURN CASE SQLERRM WHEN 'action_not_grantable: held' THEN 'HELD' WHEN 'action_not_grantable: handler_missing' THEN 'HANDLER_MISSING'
                        WHEN 'action_not_grantable: registry_drift' THEN 'REGISTRY_DRIFT' ELSE 'UNKNOWN' END;
END $$;

-- ---------------------------------------------------------------- 6. RegisterCapability (C/9) and its review
CREATE FUNCTION api._capability_request_digest(p_action text, p_handler text, p_schema text, p_dependencies uuid[], p_proof uuid, p_proof_tenant uuid)
RETURNS char(64) LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('command','RegisterCapability','action_key',p_action,'handler_key',p_handler,'schema_version',p_schema,
        'dependency_ids',coalesce((SELECT jsonb_agg(d ORDER BY d) FROM unnest(p_dependencies) d),'[]'::jsonb),'proof_id',p_proof,'proof_tenant_id',p_proof_tenant))::char(64)
$$;

CREATE FUNCTION api.review_capability_registration(p_subject text, p_request_digest text, p_decision text, p_reason text, p_valid_until timestamptz, p_idempotency_key text)
RETURNS TABLE (review_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; rid uuid:=gen_random_uuid(); at timestamptz; h char(64); prior pol.capability_registration_review; mk uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    at := clock_timestamp();
    IF p_request_digest IS NULL OR p_request_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT')
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000
       OR p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=at OR p_valid_until>at+interval '24 hours'
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'platform_review_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'ReviewCapabilityRegistration');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit ReviewCapabilityRegistration' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('request_digest',p_request_digest,'decision',p_decision,'reason',p_reason,'valid_until',p_valid_until));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.capability_registration_review:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.capability_registration_review x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.reviewer_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, true; RETURN;
    END IF;
    mk := sas.live_synthetic_marker();
    INSERT INTO pol.capability_registration_review VALUES (rid,p_request_digest,a.actor_id,a.grant_id,mk,p_decision,p_reason,at,p_valid_until,p_idempotency_key,h);
    RETURN QUERY SELECT rid, false;
END $$;

CREATE FUNCTION api.register_capability(p_subject text, p_action_key text, p_handler_key text, p_schema_version text, p_dependency_ids uuid[],
    p_proof_id uuid, p_proof_tenant_id uuid, p_review_id uuid, p_idempotency_key text)
RETURNS TABLE (capability_id uuid, state text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); mk uuid; a record; h char(64); prior pol.capability; g iam.grantable_action;
        hs pol.capability_handler_schema; rel uuid; renv text; rv pol.capability_registration_review; subj text; at timestamptz; cid uuid:=gen_random_uuid();
        pat constant text := '^[A-Za-z0-9_.:/-]{1,160}$';
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- R10 (049): the caller's context is invisible inside and restored on return
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_action_key IS NULL OR p_action_key COLLATE "C" !~ pat OR p_handler_key IS NULL OR p_handler_key COLLATE "C" !~ pat
       OR p_schema_version IS NULL OR p_schema_version COLLATE "C" !~ pat OR p_dependency_ids IS NULL OR cardinality(p_dependency_ids)>1000
       OR array_position(p_dependency_ids, NULL) IS NOT NULL OR (SELECT count(DISTINCT d) FROM unnest(p_dependency_ids) d)<>cardinality(p_dependency_ids)
       OR p_proof_id IS NULL OR p_proof_tenant_id IS NULL OR p_review_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ pat THEN
        RAISE EXCEPTION 'capability_request_invalid' USING ERRCODE='23514'; END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: RegisterCapability has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000'; END IF;
    IF p_action_key IN ('A-01.01','E-10.02','G-02.05','I-06.07') THEN
        RAISE EXCEPTION 'HELD: capability % is one of the four held capabilities', p_action_key USING ERRCODE='55000'; END IF;
    IF p_action_key IN ('PublishPlatformPlan','TransitionPlatformSubscription','IssuePlatformInvoice','RecordPlatformSettlement','TransitionActivationLane',
                        'ProvisionTenant','RenewPlatformSubscription') THEN
        RAISE EXCEPTION 'HELD: provider or paid capability % is not registrable (B-8/B-9)', p_action_key USING ERRCODE='55000'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'RegisterCapability');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit RegisterCapability' USING ERRCODE='55000'; END IF;
    h := api._capability_request_digest(p_action_key, p_handler_key, p_schema_version, p_dependency_ids, p_proof_id, p_proof_tenant_id);
    -- K-4: the command's idempotency-key lock, then the per-action lock its uniqueness check reads under (platform: no tenant barrier)
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.capability:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.capability x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.registered_by<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        RETURN QUERY SELECT prior.id, prior.state, true; RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.capability.action:'||p_action_key, 0));
    SELECT * INTO g FROM iam.grantable_action x WHERE x.action_key=p_action_key;
    IF NOT FOUND THEN RAISE EXCEPTION 'capability_action_not_registered' USING ERRCODE='23514'; END IF;
    IF g.state<>'SUPPORTED' THEN RAISE EXCEPTION 'HELD: action % is held in the registry', p_action_key USING ERRCODE='55000'; END IF;
    SELECT * INTO hs FROM pol.capability_handler_schema x WHERE x.action_key=p_action_key;
    IF NOT FOUND THEN RAISE EXCEPTION 'HELD: no selected typed schema for action %', p_action_key USING ERRCODE='55000'; END IF;
    IF p_handler_key<>hs.handler_key OR p_handler_key<>'api.'||g.handler
       OR NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname=g.handler) THEN
        RAISE EXCEPTION 'capability_handler_not_allowlisted' USING ERRCODE='23514'; END IF;
    IF p_schema_version<>hs.schema_version THEN RAISE EXCEPTION 'capability_schema_not_selected' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM pol.capability x WHERE x.action_key=p_action_key) THEN
        RAISE EXCEPTION 'capability_already_registered' USING ERRCODE='23505'; END IF;
    -- the proof: a native PASS of exactly the proof tenant's current release (049 9b); its existence elsewhere is not disclosed
    PERFORM api._aud_context(p_proof_tenant_id);
    IF NOT EXISTS (SELECT FROM aud.evidence_receipt e WHERE (e.tenant_id,e.id)=(p_proof_tenant_id,p_proof_id)) THEN
        RAISE EXCEPTION 'capability_proof_not_in_tenant' USING ERRCODE='23503'; END IF;
    rel := aud.activation_release(p_proof_tenant_id);
    IF rel IS NULL OR NOT pro.is_release_pass(p_proof_tenant_id, p_proof_id, rel) THEN
        RAISE EXCEPTION 'HELD: capability proof is not a PASS of the exact current release' USING ERRCODE='55000'; END IF;
    SELECT r.environment INTO renv FROM aud.release_identity r WHERE (r.tenant_id,r.id)=(p_proof_tenant_id,rel);
    IF EXISTS (SELECT FROM unnest(p_dependency_ids) d LEFT JOIN pol.capability c ON c.id=d
                WHERE c.id IS NULL OR pol.capability_reconciliation(c.action_key)<>'RECONCILED') THEN
        RAISE EXCEPTION 'capability_dependency_not_current' USING ERRCODE='23514'; END IF;
    -- the independent synthetic review of exactly this request, inside its validity, by a reviewer still current under the same grant
    SELECT * INTO rv FROM pol.capability_registration_review x WHERE x.id=p_review_id;
    IF NOT FOUND OR rv.decision<>'APPROVE' OR rv.request_digest<>h OR rv.reviewer_id=a.actor_id OR rv.marker_id<>mk THEN
        RAISE EXCEPTION 'capability_review_not_independent_synthetic_approval' USING ERRCODE='42501'; END IF;
    IF rv.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'platform_review_expired' USING ERRCODE='42501'; END IF;
    SELECT p.auth_subject INTO subj FROM iam.principal p WHERE p.id=rv.reviewer_id;
    IF NOT EXISTS (SELECT FROM api._platform_authority(subj, 'ReviewCapabilityRegistration') x WHERE x.actor_id=rv.reviewer_id AND x.grant_id=rv.platform_grant_id) THEN
        RAISE EXCEPTION 'platform_review_reviewer_not_current' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT FROM pol.capability x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'capability_review_already_consumed' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id,
        attestation_class,synthetic_marker_id,environment_digest,release_identity_id,release_environment,registered_by,platform_grant_id,review_id,idempotency_key,payload_hash)
    VALUES (cid,1,at,at,p_action_key,p_handler_key,p_schema_version,p_proof_id,'REGISTERED','aud.evidence_receipt',p_proof_tenant_id,
        'SYNTHETIC',mk,pol.capability_environment_digest(mk,renv),rel,renv,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h);
    INSERT INTO pol.capability_dependency (capability_id,dependency_id) SELECT cid, d FROM unnest(p_dependency_ids) d;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT cid, 'REGISTERED'::text, false;
END $$;

-- ---------------------------------------------------------------- 7. PreviewActivation (C/105): the diff against the ACTIVE plan
CREATE FUNCTION pro.preview_diff(p_tenant uuid, p_business uuid, p_manifest jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    WITH act AS (SELECT x.id FROM pro.activation_plan x WHERE (x.tenant_id,x.business_id)=(p_tenant,p_business) AND x.state='ACTIVE'),
    bm AS (SELECT m.action_key, m.method_class, m.method_version_ref::text AS mv, m.decision FROM pro.activation_method_member m
            WHERE m.tenant_id=p_tenant AND m.activation_plan_id IN (SELECT id FROM act)),
    am AS (SELECT e->>'action_key' AS action_key, e->>'method_class' AS method_class, e->>'method_version_ref' AS mv, e->>'decision' AS decision
             FROM jsonb_array_elements(coalesce(p_manifest->'methods','[]'::jsonb)) e),
    bc AS (SELECT DISTINCT action_key FROM bm WHERE decision='ELIGIBLE'),
    ac AS (SELECT DISTINCT action_key FROM am WHERE decision='ELIGIBLE'),
    bp AS (SELECT DISTINCT pk.pack_key, pk.revision FROM pro.activation_pack_member pm JOIN pro.pack_version pk ON (pk.tenant_id,pk.id)=(pm.tenant_id,pm.pack_version_id)
            WHERE pm.tenant_id=p_tenant AND pm.decision='INCLUDED' AND pm.activation_plan_id IN (SELECT id FROM act)),
    ap AS (SELECT DISTINCT pk.pack_key, pk.revision FROM jsonb_array_elements(coalesce(p_manifest->'packs','[]'::jsonb)) e
             JOIN pro.pack_version pk ON (pk.tenant_id,pk.id)=(p_tenant,(e->>'pack_version_id')::uuid)),
    mo AS (SELECT action_key, jsonb_build_object('action_key',action_key,'method_class',method_class,'method_version_ref',mv,'decision',decision) AS o FROM am),
    mb AS (SELECT action_key, jsonb_build_object('action_key',action_key,'method_class',method_class,'method_version_ref',mv,'decision',decision) AS o FROM bm)
    SELECT jsonb_build_object(
      'against_active_plan_id',(SELECT id FROM act),
      'capabilities',jsonb_build_object(
          'added',coalesce((SELECT jsonb_agg(action_key ORDER BY action_key) FROM ac WHERE NOT EXISTS (SELECT FROM bc WHERE bc.action_key=ac.action_key)),'[]'::jsonb),
          'removed',coalesce((SELECT jsonb_agg(action_key ORDER BY action_key) FROM bc WHERE NOT EXISTS (SELECT FROM ac WHERE ac.action_key=bc.action_key)),'[]'::jsonb),
          'kept',coalesce((SELECT jsonb_agg(action_key ORDER BY action_key) FROM ac WHERE EXISTS (SELECT FROM bc WHERE bc.action_key=ac.action_key)),'[]'::jsonb)),
      'methods',jsonb_build_object(
          'added',coalesce((SELECT jsonb_agg(o ORDER BY action_key) FROM mo WHERE NOT EXISTS (SELECT FROM mb WHERE mb.action_key=mo.action_key)),'[]'::jsonb),
          'removed',coalesce((SELECT jsonb_agg(o ORDER BY action_key) FROM mb WHERE NOT EXISTS (SELECT FROM mo WHERE mo.action_key=mb.action_key)),'[]'::jsonb),
          'changed',coalesce((SELECT jsonb_agg(jsonb_build_object('action_key',mo.action_key,'before',mb.o,'after',mo.o) ORDER BY mo.action_key)
                                FROM mo JOIN mb ON mb.action_key=mo.action_key WHERE mb.o<>mo.o),'[]'::jsonb)),
      'packs',jsonb_build_object(
          'added',coalesce((SELECT jsonb_agg(jsonb_build_object('pack_key',pack_key,'revision',revision) ORDER BY pack_key,revision) FROM ap
                             WHERE NOT EXISTS (SELECT FROM bp WHERE (bp.pack_key,bp.revision)=(ap.pack_key,ap.revision))),'[]'::jsonb),
          'removed',coalesce((SELECT jsonb_agg(jsonb_build_object('pack_key',pack_key,'revision',revision) ORDER BY pack_key,revision) FROM bp
                             WHERE NOT EXISTS (SELECT FROM ap WHERE (ap.pack_key,ap.revision)=(bp.pack_key,bp.revision))),'[]'::jsonb),
          'kept',coalesce((SELECT jsonb_agg(jsonb_build_object('pack_key',pack_key,'revision',revision) ORDER BY pack_key,revision) FROM ap
                             WHERE EXISTS (SELECT FROM bp WHERE (bp.pack_key,bp.revision)=(ap.pack_key,ap.revision))),'[]'::jsonb)),
      'obligations',jsonb_build_object(
          'outstanding',coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM pro.capability_assignment a
                                   WHERE (a.tenant_id,a.business_id)=(p_tenant,p_business) AND a.valid_to IS NULL),'[]'::jsonb),
          'of_active_plan',coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM pro.capability_assignment a
                                   JOIN pro.activation_method_member m ON (m.tenant_id,m.id)=(a.tenant_id,a.activation_method_member_id)
                                   WHERE a.tenant_id=p_tenant AND m.activation_plan_id IN (SELECT id FROM act) AND a.valid_to IS NULL),'[]'::jsonb)),
      'screens','HELD: no screen registry is bound to an activation plan',
      'roles','HELD: no role binding is part of an activation plan')
$$;
REVOKE ALL ON FUNCTION pro.preview_diff(uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pro.preview_diff(uuid,uuid,jsonb) TO c10_definer;

-- 043 body + 'diff'
CREATE OR REPLACE FUNCTION pro.preview_basis(p_tenant uuid, p_business uuid, p_scope uuid, p_manifest jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('manifest_hash',encode(sha256(convert_to(p_manifest::text,'UTF8')),'hex'),'scope_id',p_scope,
      'eligibility',coalesce((SELECT jsonb_agg(jsonb_build_object('action_key',m->>'action_key',
            'eligible',sas.entitlement_eligible(p_tenant,p_scope,m->>'action_key',p_at)) ORDER BY m->>'action_key')
          FROM jsonb_array_elements(p_manifest->'methods') m WHERE m->>'decision'='ELIGIBLE'),'[]'),
      'open_obligations',coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM pro.capability_assignment a
          WHERE (a.tenant_id,a.business_id)=(p_tenant,p_business) AND a.valid_to IS NULL),'[]'),
      'reactivation',jsonb_build_object('mode',pro.business_reactivation_mode(p_tenant,p_business),
          'active_plan_id',(SELECT x.id FROM pro.activation_plan x WHERE (x.tenant_id,x.business_id)=(p_tenant,p_business) AND x.state='ACTIVE')),
      'diff',pro.preview_diff(p_tenant,p_business,p_manifest))
$$;

-- 043 body + K-5 admission + the diff column (a new result column: DROP and CREATE, owner and grants as 043)
DROP FUNCTION api.preview_activation(text,uuid,uuid,uuid);
CREATE FUNCTION api.preview_activation(p_subject text, p_tenant uuid, p_scope uuid, p_activation_plan_id uuid)
RETURNS TABLE (activation_plan_id uuid, preview_hash text, eligibility jsonb, open_obligations jsonb, reactivation jsonb, diff jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; p pro.activation_plan; at timestamptz:=clock_timestamp(); m jsonb; b jsonb; ph text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'PreviewActivation');
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) NOT IN ('ADMIT','WARN') THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit PreviewActivation' USING ERRCODE='55000'; END IF;
    SELECT * INTO p FROM pro.activation_plan x WHERE (x.tenant_id,x.id)=(p_tenant,p_activation_plan_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'activation_plan_not_found' USING ERRCODE='23503'; END IF;
    IF p.state NOT IN ('COMPATIBLE','PREVIEWED') THEN RAISE EXCEPTION 'activation_plan_not_previewable' USING ERRCODE='23514'; END IF;
    m := pro.compile_manifest(p_tenant, p.business_id, p.profile_version_id, p.request_pack_ids, p.request_method_ids, at);
    IF api._payload_hash(m)<>p.manifest_hash THEN RAISE EXCEPTION 'catalog_changed_since_compose' USING ERRCODE='40001'; END IF;
    b := pro.preview_basis(p_tenant, p.business_id, p.scope_id, m, at);
    ph := api._payload_hash(b);
    UPDATE pro.activation_plan x SET version=x.version+1, updated_at=at, state='PREVIEWED', preview_hash=ph WHERE (x.tenant_id,x.id)=(p_tenant,p.id);
    RETURN QUERY SELECT p.id, ph, b->'eligibility', b->'open_obligations', b->'reactivation', b->'diff';
END $$;

-- ---------------------------------------------------------------- 8. ownership, grants, registry rows (K-1: platform-only, HELD for tenants)
ALTER FUNCTION api._capability_request_digest(text,text,text,uuid[],uuid,uuid) OWNER TO c10_definer;
ALTER FUNCTION api.review_capability_registration(text,text,text,text,timestamptz,text) OWNER TO c10_definer;
ALTER FUNCTION api.register_capability(text,text,text,text,uuid[],uuid,uuid,uuid,text) OWNER TO c10_definer;
ALTER FUNCTION api.preview_activation(text,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._capability_request_digest(text,text,text,uuid[],uuid,uuid), api.review_capability_registration(text,text,text,text,timestamptz,text),
    api.register_capability(text,text,text,text,uuid[],uuid,uuid,uuid,text), api.preview_activation(text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.review_capability_registration(text,text,text,text,timestamptz,text), api.register_capability(text,text,text,text,uuid[],uuid,uuid,uuid,text),
    api.preview_activation(text,uuid,uuid,uuid) TO c10_app_writer;
-- RegisterCapability and ReviewCapabilityRegistration are PLATFORM capabilities (sas.platform_authority_grant); in the tenant registry
-- they are HELD, so no tenant grant can ever name them.
INSERT INTO iam.grantable_action VALUES
    ('RegisterCapability','NONMONETARY','register_capability','053','HELD',false),
    ('ReviewCapabilityRegistration','NONMONETARY','review_capability_registration','053','HELD',false);
