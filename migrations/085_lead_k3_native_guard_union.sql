-- 085 LEAD-K3-UNION (Lead-authored, CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 section 6; Q06). No table, grant, grantable action or receipt change.
-- Two functions were redefined from the same canonical 065 body by both lanes:
--   TR  (081, lane 069, K-3 slice HW5) adds formula_version_ref and formula_ref to the typed family lists;
--   FIN (084, lane 067, K-3 slice B04-S1) adds the CHART_OF_ACCOUNTS arms (family account_definition_ref).
-- 084 is kept byte-identical to the reviewed lane blob, so applied after 081 it drops the TR families. This migration restores the union:
-- each body below is the three-way merge (base 065, ours 081, theirs 084) with no other change. The one conflict, the DECLARE line of
-- pol.require_native_definition, keeps TR's six-family tf line and adds FIN's coa line. Comments inside the bodies keep their lane numbers
-- (FIN "067" is canonical 084). 084-087 always ship in one batch and one PR, so the moment between 084 and 085 never exists outside a
-- single transaction.
-- K-3 (slice LEAD-K3-UNION): replaces pol.require_native_request and pol.require_native_definition (handover B04-S1 -> LEAD-K3-UNION).
DO $$ BEGIN
    IF to_regclass('fin.account_plan') IS NULL
       OR to_regprocedure('pol.require_native_request()') IS NULL
       OR to_regprocedure('pol.require_native_definition()') IS NULL THEN
        RAISE EXCEPTION 'LEAD-K3-UNION requires B04-S1 (084)' USING ERRCODE='55000';
    END IF;
END $$;

-- 081 body (K-3 HW5) with the 084 account_definition_ref arm (K-3 B04-S1)
CREATE OR REPLACE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle');
        typed boolean;
BEGIN
    typed := NOT native AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
             AND EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='NONMONETARY');
    IF NOT native AND NOT typed AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='MONETARY') THEN
        RAISE EXCEPTION 'qualified native POL writer unavailable for this action' USING ERRCODE='55000';
    END IF;
    IF NEW.version<>1 OR NEW.state NOT IN ('SUBMITTED','PENDING') OR NEW.updated_at<>NEW.created_at OR NEW.created_at>clock_timestamp() THEN
        RAISE EXCEPTION 'a new request must be version 1, SUBMITTED/PENDING and not future-dated' USING ERRCODE='23514';
    END IF;
    IF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'method_version_ref' THEN
        -- 053 (FND-B02-20): the method_version_ref family, only under the live synthetic isolation marker (B-2), with exactly its typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','action_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','action_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'action_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'version_key') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'action_key')+1) COLLATE "C" <> ((NEW.payload->>'action_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'action_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR (NEW.payload->>'schema_version') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a method_version_ref RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref','formula_ref') THEN
        -- 065 (HW1, MC04 Q1/Q2 s2): the four typed families, only under the live synthetic isolation marker, with exactly their typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2)', NEW.payload->>'family_key' USING ERRCODE='55000';
        END IF;
        IF pol.typed_definition_admission(NEW.payload->>'family_key') IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the % family is not admitted (MC04 combined ruling 2026-12-11 s5.2)', NEW.payload->>'family_key' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'definition_key') COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+1) COLLATE "C" <> ((NEW.payload->>'definition_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR NEW.payload->>'schema_version' IS DISTINCT FROM pol.definition_family_source(NEW.payload->>'family_key')->>'schema_version'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed definition RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'account_definition_ref' THEN
        -- 067 (B04 S1, MC04 final verification 2026-12-11 s6 S1): the CHART_OF_ACCOUNTS definition family (family key account_definition_ref,
        -- schema b04.chart_of_accounts.r1), only under the live synthetic isolation marker (DEMO), with exactly its typed payload
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000';
        END IF;
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object'
           OR NOT (NEW.payload ?& ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'])
           OR NEW.payload - ARRAY['family_key','definition_key','version_key','schema_version','definition_artifact_id','definition_hash','evidence_intent_id'] <> '{}'::jsonb
           OR EXISTS (SELECT 1 FROM jsonb_each(NEW.payload) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'string')
           OR (NEW.payload->>'definition_key') COLLATE "C" !~ '^[A-Za-z0-9_.:-]{1,150}$'
           OR left(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+1) COLLATE "C" <> ((NEW.payload->>'definition_key')||'/') COLLATE "C"
           OR substr(NEW.payload->>'version_key', char_length(NEW.payload->>'definition_key')+2) COLLATE "C" !~ '^[1-9][0-9]{0,8}$'
           OR NEW.payload->>'schema_version' IS DISTINCT FROM 'b04.chart_of_accounts.r1'
           OR (NEW.payload->>'definition_artifact_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'evidence_intent_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a chart of accounts RegisterRuleDefinition request requires exactly its typed payload, a live synthetic isolation context and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='RegisterRuleDefinition' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL' OR (NEW.payload->>'definition_hash') IS NULL
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='PublishPolicy' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL'
           OR (NEW.payload->>'definition_hash') IS NULL OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'rule_definition_id') IS NULL OR (NEW.payload->>'rule_definition_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'proof_id') IS NULL OR (NEW.payload->>'proof_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'policy_kind') IS NULL OR (NEW.payload->>'policy_kind') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'effective_from') IS NULL
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'PublishPolicy request requires the APPROVAL family, definition, rule definition, proof, kind, start and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='ConfigureSupportLifecycle' THEN
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' OR NOT (NEW.payload ?& ARRAY['family_key','suspension_mode'])
           OR NEW.payload - ARRAY['family_key','suspension_mode','prior_setting_id'] <> '{}'::jsonb
           OR NEW.payload->>'family_key' IS DISTINCT FROM 'SUPPORT_LIFECYCLE'
           OR coalesce(NEW.payload->>'suspension_mode','') NOT IN ('REVERSIBLE','TERMINAL')
           OR (NEW.payload ? 'prior_setting_id' AND (jsonb_typeof(NEW.payload->'prior_setting_id') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'prior_setting_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
           OR NOT EXISTS (SELECT 1 FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.scope_id AND s.scope_kind='TENANT')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'ConfigureSupportLifecycle request requires exactly the SUPPORT_LIFECYCLE family, a mode, the prior setting, the tenant root and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF typed THEN
        -- exactly the typed family: target payload, reason (not blank), evidence (unique uuids), optional source version; NO amount/currency
        IF NOT (NEW.payload ?& ARRAY['family_key','action_key','requested_payload','reason','evidence_ids'])
           OR NEW.payload - ARRAY['family_key','action_key','requested_payload','reason','evidence_ids','source_expected_version'] <> '{}'::jsonb
           OR NEW.payload->>'action_key' IS DISTINCT FROM NEW.action_key
           OR jsonb_typeof(NEW.payload->'requested_payload') IS DISTINCT FROM 'object' OR octet_length((NEW.payload->'requested_payload')::text) > 65536
           OR jsonb_typeof(NEW.payload->'reason') IS DISTINCT FROM 'string' OR char_length(NEW.payload->>'reason') NOT BETWEEN 1 AND 4000
           OR (NEW.payload->>'reason') !~ '[^[:space:]]'
           OR jsonb_typeof(NEW.payload->'evidence_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.payload->'evidence_ids') > 1000
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.payload->'evidence_ids') e
                       WHERE jsonb_typeof(e) IS DISTINCT FROM 'string' OR (e#>>'{}') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           OR (SELECT count(DISTINCT e) FROM jsonb_array_elements(NEW.payload->'evidence_ids') e) <> jsonb_array_length(NEW.payload->'evidence_ids')
           OR (NEW.payload ? 'source_expected_version' AND (jsonb_typeof(NEW.payload->'source_expected_version') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'source_expected_version') COLLATE "C" !~ '^(0|[1-9][0-9]{0,18})$'))
           OR EXISTS (SELECT 1 FROM iam.grantable_action g WHERE g.action_key=NEW.action_key AND g.subject_kind<>'NONMONETARY')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NOT native THEN
        IF (NEW.payload->>'amount') IS NULL OR (NEW.payload->>'amount') COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$'
           OR (NEW.payload->>'currency') IS NULL OR (NEW.payload->>'currency') COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
           OR (NEW.payload->>'effect_digest') IS NULL OR (NEW.payload->>'effect_digest') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'an effect approval request requires the exact amount, currency, effect digest and the requester''s current authority for the action' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- 081 body (K-3 HW5) with the 084 coa arms (K-3 B04-S1)
CREATE OR REPLACE FUNCTION pol.require_native_definition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE d pol.review_decision%ROWTYPE; r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; g pol.genesis_route%ROWTYPE;
        tf boolean := NEW.family_key IN ('TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','formula_version_ref','formula_ref');
        coa boolean := NEW.family_key = 'account_definition_ref';   -- 067 (B04 S1): the CHART_OF_ACCOUNTS family
BEGIN
    IF NEW.family_key NOT IN ('APPROVAL','method_version_ref') AND NOT tf AND NOT coa THEN
        RAISE EXCEPTION 'qualified native definition writer unavailable for this family' USING ERRCODE='55000';
    END IF;
    IF NEW.family_key='method_version_ref' THEN   -- 053 (FND-B02-20): only the native writer, only under the live synthetic isolation marker (B-2)
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'method_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: the method_version_ref family has no admitted producer outside a live synthetic isolation context (B-2)' USING ERRCODE='55000';
        END IF;
    END IF;
    IF tf THEN   -- 065 (HW1): the same boundary for the four typed families
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'typed_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: TYPED_DEFINITION_SYNTHETIC_ONLY: the % family has no admitted producer outside a live synthetic isolation context (B-2)', NEW.family_key USING ERRCODE='55000';
        END IF;
        IF pol.typed_definition_admission(NEW.family_key) IS NOT NULL THEN
            RAISE EXCEPTION 'HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED: the % family is not admitted (MC04 combined ruling 2026-12-11 s5.2)', NEW.family_key USING ERRCODE='55000';
        END IF;
    END IF;
    IF coa THEN   -- 067 (B04 S1): only the native chart writer, only under the live marker (DEMO), only the pinned schema
        IF current_user<>'c10_definer' THEN
            RAISE EXCEPTION 'chart_definition_requires_the_native_writer' USING ERRCODE='42501';
        END IF;
        IF sas.live_synthetic_marker() IS NULL THEN
            RAISE EXCEPTION 'HELD: CHART_DEFINITION_SYNTHETIC_ONLY: the CHART_OF_ACCOUNTS family has no admitted producer outside a live synthetic isolation context (DEMO, MC04 final verification 2026-12-11 s6 S1, s8)' USING ERRCODE='55000';
        END IF;
    END IF;
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.approval_id;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=d.request_id;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=d.stage_assignment_id;
    IF d.id IS NULL OR r.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>'RegisterRuleDefinition' OR r.scope_id<>NEW.scope_id
       OR r.payload->>'family_key' IS DISTINCT FROM NEW.family_key OR r.payload->>'definition_hash' IS DISTINCT FROM NEW.definition_hash
       OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR d.reviewer_id=r.requested_by OR NEW.effective_from<d.reviewed_at
       OR EXISTS (SELECT 1 FROM pol.registered_definition o JOIN pol.review_decision od ON (od.tenant_id,od.id)=(o.tenant_id,o.approval_id)
                  WHERE o.tenant_id=NEW.tenant_id AND od.request_id=d.request_id) THEN
        RAISE EXCEPTION 'definition registration requires an approved, independently reviewed RegisterRuleDefinition request for exactly this definition' USING ERRCODE='23514';
    END IF;
    IF NEW.family_key='method_version_ref' AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text
       OR pol.capability_reconciliation(r.payload->>'action_key') IS DISTINCT FROM 'RECONCILED') THEN
        RAISE EXCEPTION 'a method_version_ref definition requires exactly the reviewed version, schema and artifact, an ordinary review route and a reconciled synthetic capability' USING ERRCODE='23514';
    END IF;
    IF tf AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text
       OR NEW.schema_version IS DISTINCT FROM pol.definition_family_source(NEW.family_key)->>'schema_version') THEN
        RAISE EXCEPTION 'a typed definition requires exactly the reviewed version, pinned schema and artifact and an ordinary review route' USING ERRCODE='23514';
    END IF;
    IF coa AND (s.genesis_route_id IS NOT NULL
       OR r.payload->>'version_key' IS DISTINCT FROM NEW.version_key OR r.payload->>'schema_version' IS DISTINCT FROM NEW.schema_version
       OR r.payload->>'definition_artifact_id' IS DISTINCT FROM NEW.definition_artifact_id::text OR NEW.schema_version IS DISTINCT FROM 'b04.chart_of_accounts.r1') THEN
        RAISE EXCEPTION 'a chart of accounts definition requires exactly the reviewed version, pinned schema and artifact and an ordinary review route' USING ERRCODE='23514';
    END IF;
    IF s.genesis_route_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('genesis-route|'||s.genesis_route_id,0));
        SELECT * INTO g FROM pol.genesis_route WHERE tenant_id=NEW.tenant_id AND id=s.genesis_route_id;
        IF g.id IS NULL OR g.scope_id<>NEW.scope_id OR g.family_key<>NEW.family_key OR g.definition_hash::text<>NEW.definition_hash
           OR pol.genesis_route_state(g.tenant_id,g.id,clock_timestamp())<>'OPEN'
           OR EXISTS (SELECT 1 FROM pol.registered_definition o WHERE o.tenant_id=NEW.tenant_id AND o.scope_id=NEW.scope_id AND o.family_key=NEW.family_key) THEN
            RAISE EXCEPTION 'genesis definition requires an OPEN route for exactly this scope, family and hash and no prior definition' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
