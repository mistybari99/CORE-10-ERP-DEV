-- 110 (card #111; reserved on #113): the 7 plpgsql functions whose search_path lacked pg_temp while reading unqualified catalog
-- relations (scan on #111). Each is re-created from its latest body with exactly two changes: search_path=pg_catalog, pg_temp, and every
-- pg_* catalog relation written pg_catalog.<name>. Same class as #105 M1: with pg_temp first in the effective path, a TEMP view could shadow
-- a catalog. No behaviour change otherwise; owners, grants and comments are kept by CREATE OR REPLACE.

-- pol.authority_barrier_exclusive: latest body from migrations/034_restricted_runtime.sql
CREATE OR REPLACE FUNCTION pol.authority_barrier_exclusive() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN PERFORM pg_advisory_xact_lock(hashtextextended('authority|'||lower(NEW.tenant_id::text),0)); RETURN NEW; END $$;

-- pol.require_native_publication: latest body from migrations/036_authority_isolation_withdrawal_and_review_writers.sql
CREATE OR REPLACE FUNCTION pol.require_native_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        def pol.registered_definition%ROWTYPE;
        v_def uuid := (NEW.definition #>> '{parameters,rule_definition_id}')::uuid; v_hash text := NEW.definition->>'artifact_hash';
BEGIN
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.publication_approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=d.stage_assignment_id;
    SELECT * INTO def FROM pol.registered_definition WHERE tenant_id=NEW.tenant_id AND id=v_def;
    IF d.id IS NULL OR r.id IS NULL OR def.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>'PublishPolicy' OR r.scope_id<>NEW.scope_id
       OR def.family_key<>'APPROVAL' OR def.scope_id<>NEW.scope_id OR def.definition_hash<>v_hash
       OR r.payload->>'family_key' IS DISTINCT FROM def.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM v_hash
       OR r.payload->>'rule_definition_id' IS DISTINCT FROM v_def::text
       OR r.payload->>'policy_kind' IS DISTINCT FROM NEW.policy_kind OR r.payload->>'proof_id' IS DISTINCT FROM NEW.proof_ref::text
       OR r.payload->>'effective_from' IS DISTINCT FROM NEW.definition->>'effective_from'
       OR (NEW.policy_kind LIKE 'approval\_settings:%' AND (NEW.effective_from IS DISTINCT FROM (r.payload->>'effective_from')::timestamptz
                                                         OR NEW.effective_to IS DISTINCT FROM (r.payload->>'effective_to')::timestamptz))
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.created_at<d.reviewed_at OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.policy_version o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.publication_approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id)
       OR NOT EXISTS (SELECT 1 FROM aud.evidence_receipt e WHERE e.tenant_id=NEW.tenant_id AND e.id=NEW.proof_ref AND e.scope_id=NEW.scope_id
                      AND e.artifact_hash=def.definition_hash AND e.artifact_ref=def.definition_artifact_id) THEN
        RAISE EXCEPTION 'policy publication requires an approved, independently reviewed PublishPolicy request bound to its definition, kind, start, expiry and proof' USING ERRCODE='23514';
    END IF;
    IF s.genesis_route_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||s.genesis_route_id,0));
        SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=s.genesis_route_id;
        IF g.id IS NULL OR g.scope_id<>NEW.scope_id OR g.family_key<>def.family_key OR g.definition_hash::text<>v_hash
           OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN' THEN
            RAISE EXCEPTION 'genesis publication requires an OPEN route for exactly this scope, family and definition' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- sas.require_platform_consent_withdrawal: latest body from migrations/047_platform_support_branch.sql
CREATE OR REPLACE FUNCTION sas.require_platform_consent_withdrawal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE c sas.platform_support_consent;
BEGIN
    SELECT * INTO c FROM sas.platform_support_consent x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.consent_id;
    IF c.id IS NULL OR NEW.withdrawn_at < c.created_at
       OR NEW.withdrawn_at > clock_timestamp() OR NEW.withdrawn_at < clock_timestamp() - interval '5 seconds'
       OR EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=NEW.tenant_id AND g.platform_consent_id=NEW.consent_id)
       OR NOT EXISTS (SELECT FROM iam.scope_decision x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.authority_decision_id AND x.principal_id=NEW.actor_id
                        AND x.action_key='GrantSupport' AND x.allowed AND x.scope_id=c.root_scope_id
                        AND x.decided_at BETWEEN NEW.withdrawn_at - interval '5 seconds' AND NEW.withdrawn_at) THEN
        RAISE EXCEPTION 'a consent withdrawal needs an unused consent and the actor''s own GrantSupport decision at its tenant root, now' USING ERRCODE='23514';
    END IF;
    BEGIN
        INSERT INTO sas.grant_support_decision_use (tenant_id, decision_id, used_by, record_id) VALUES (NEW.tenant_id, NEW.authority_decision_id, 'CONSENT_WITHDRAWAL', NEW.id);
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'consent_withdrawal_decision_already_used' USING ERRCODE='23514';
    END;
    RETURN NEW;
END $$;

-- iam.grantable_action_check: latest body from migrations/048_staff_authority.sql
CREATE OR REPLACE FUNCTION iam.grantable_action_check(p_tenant uuid, p_action text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE g iam.grantable_action; k text;
BEGIN
    SELECT * INTO g FROM iam.grantable_action x WHERE x.action_key=p_action;
    IF NOT FOUND THEN RAISE EXCEPTION 'action_not_grantable: unknown' USING ERRCODE='23514'; END IF;
    IF g.state<>'SUPPORTED' THEN RAISE EXCEPTION 'action_not_grantable: held' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=g.handler) THEN
        RAISE EXCEPTION 'action_not_grantable: handler_missing' USING ERRCODE='23514'; END IF;
    SELECT x.subject_kind INTO k FROM pol.action_subject_kind x WHERE x.tenant_id=p_tenant AND x.action_key=p_action;
    IF FOUND AND k<>g.subject_kind THEN RAISE EXCEPTION 'action_not_grantable: registry_drift' USING ERRCODE='23514'; END IF;
    RETURN g.subject_kind;
END $$;

-- aud.check_evidence_subject_kind: latest body from migrations/049_evidence_verification_audit.sql
CREATE OR REPLACE FUNCTION aud.check_evidence_subject_kind() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.state='ADMITTED' AND (SELECT count(*) FROM pg_catalog.pg_attribute a WHERE a.attrelid=to_regclass(NEW.kind) AND a.attname IN ('tenant_id','id')
                                   AND a.atttypid='uuid'::regtype AND NOT a.attisdropped)<>2 THEN
        RAISE EXCEPTION 'evidence_subject_kind_not_a_tenant_table' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

-- pol.capability_reconciliation: latest body from migrations/053_capability_and_method_definitions.sql
CREATE OR REPLACE FUNCTION pol.capability_reconciliation(p_action text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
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
            OR NOT EXISTS (SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname=g.handler)
            OR (SELECT count(*) FROM pol.capability y WHERE y.action_key=x.action_key)<>1) THEN RETURN 'DRIFT'; END IF;
    RETURN 'RECONCILED';
END $$;

-- pol.valid_attribute_definition: latest body from migrations/055_configuration_engine.sql
CREATE OR REPLACE FUNCTION pol.valid_attribute_definition(p_definition jsonb, p_scope uuid, p_entity_kind text, p_attribute_key text, p_value_type text,
    p_sensitivity text, p_allowed_values text[], p_precision integer, p_units text, p_rule_handler text, p_effective_from timestamptz)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE pr jsonb;
BEGIN
    IF p_definition IS NULL OR jsonb_typeof(p_definition)<>'object' THEN RETURN false; END IF;
    IF p_allowed_values IS NOT NULL AND (cardinality(p_allowed_values) NOT BETWEEN 1 AND 1000 OR array_ndims(p_allowed_values)<>1
       OR array_position(p_allowed_values, NULL) IS NOT NULL
       OR EXISTS (SELECT FROM unnest(p_allowed_values) v WHERE char_length(v) NOT BETWEEN 1 AND 4000)
       OR (SELECT count(DISTINCT v) FROM unnest(p_allowed_values) v) <> cardinality(p_allowed_values)) THEN RETURN false; END IF;
    pr := jsonb_build_object('entity_kind',p_entity_kind,'attribute_key',p_attribute_key,'value_type',p_value_type,'scope_id',p_scope::text,
                             'sensitivity',p_sensitivity)
          || CASE WHEN p_allowed_values IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('allowed_values',to_jsonb(p_allowed_values)) END
          || CASE WHEN p_precision IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('precision',p_precision) END
          || CASE WHEN p_units IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('units',p_units) END
          || CASE WHEN p_rule_handler IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('rule_handler',p_rule_handler) END;
    RETURN coalesce((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_definition) k) = ARRAY['artifact_hash','effective_from','family','parameters','schema_version']::text[]
           AND p_definition->'family' = '"ATTRIBUTE"'::jsonb
           AND p_definition->'schema_version' = '"0.5-g055-fnd24-attribute-schema"'::jsonb
           AND p_definition->'parameters' = pr
           AND p_definition->>'artifact_hash' = api._payload_hash(pr)::text
           AND p_definition->>'effective_from' = to_char(p_effective_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), false);
END $$;
