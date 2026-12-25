-- 132 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): K-158 (1) and (2), ruled 2026-12-25:
-- the default approval route. Until now a money action could be approved only where someone had published and adopted an approval setting for
-- it; without one 041 answered review_route_unavailable and 056 SOURCE_MISSING, so a new workspace could not approve anything.
-- Sources: Center K-158 (1) (2), H-20.3 (independent approval is never relaxed), H-21.28, H-21.34; 028 (the genesis route: the same shape of a
-- review basis that is not a policy version), 031, 035, 036, 041, 052, 056, 085, 118.
--
-- (1) THE DEFAULT ROUTE. Where no approval setting was ever adopted for a money action, one independent reviewer decides.
-- * One reviewer; the requester never reviews and the reviewer never carries the effect out (056 already forces both); the approval counts for
--   24 hours from the review; the amount, the currency and the digest are compared text for text, once, as with a setting.
-- * The currency is that of an ACTIVE legal entity: of the scope's own entity, or at the tenant root of one of the tenant's entities.
-- * An approval is still required. Nothing is allowed below a limit, because the default has no limit.
-- * A setting decides as soon as it is adopted: from then on the default no longer applies to that action, in the whole workspace, and an
--   approval given on the default route no longer counts (a new request goes to the setting's reviewers).
-- * NEVER BACK TO THE DEFAULT: a setting that was adopted and then revoked, suspended, expired or orphaned leaves the action HELD, as today.
--   Otherwise ending a strict setting would be a way to a weaker one.
-- * Not for TransitionCapabilityAssignment (a platform plan has no legal entity's currency) and not for PublishBudget (its row must name a
--   policy version, 095): both need a setting, as today.
-- * One request that is not money: the definition of a method (family method_version_ref, 053), at the tenant root, and only while the workspace
--   never adopted any setting for any action (053 reviews it under whatever setting is in force). Without it no stock can be valued, so no
--   money action could follow (K-159 (1), K-160). 133 is its producer.
-- * Not for the other rules: approval settings (family APPROVAL), PublishPolicy, the chart of accounts, the typed families and the ordinary
--   NONMONETARY requests of 052 keep pol.review_route. The first setting of a workspace still comes only through the Owner's genesis route.
--
-- HOW IT IS RECORDED. The default is not written as a policy version: a policy version names a definition, a proof and a publication that people
-- reviewed (013, 031), and nobody reviewed this one. pol.default_approval_route holds one row per tenant with the fixed content, and a stage, a
-- review, an enforcement and a journal name EITHER a policy version OR that row, exactly one, by CHECK and foreign key. An enforcement on the
-- default route names no settings version. api._enforce_native_effect gives the id of the rule back in its column policy_version_id, so the
-- commands that pass it on to the engines need no change; api._post_native_journal puts it into the right column.
--
-- (2) THE KIND OF AN ACTION. pol.action_subject_kind holds a row only after someone registered the action in the workspace. Without a row the kind
-- of iam.grantable_action counts, at the tenant root only (K-157 (1)). A row that exists decides alone, with its scope.
--
-- FIXED HERE: pol.effect_approval_valid compared a stage's policy with "<>", which is never true for a stage without a policy version. No such
-- stage could belong to a money action before; now it can, so the comparison is IS DISTINCT FROM.
--
-- K-3: replaces pol.require_native_request (085), pol.require_ordinary_stage (031), pol.require_ordinary_review and api.request_action (052),
-- pol.effect_approval_valid and pol.require_enforcement_current (035), api.cast_review and api.review_action (052), api._open_request (036), api.request_effect_approval
-- (041), api._enforce_native_effect (056), api._post_native_journal (118), api.ui_review_queue (114), each checked by hash first; the bodies are
-- the present ones with only the changes above. Those that lacked pg_temp in the search_path get it last, as 110 did for others.
-- Renumbering: the file name only.
-- Tests: tests/b04-eng-default-approval-postgres.mjs (receipt key b04_eh_postgres).

DO $check$ DECLARE f record; BEGIN
    IF to_regclass('pol.default_approval_route') IS NOT NULL OR to_regprocedure('pol.approval_rule_in_force(uuid,uuid,text,timestamptz)') IS NOT NULL THEN
        RAISE EXCEPTION '132 expects none of its objects before it' USING ERRCODE='55000'; END IF;
    FOR f IN SELECT * FROM (VALUES
        ('pol.require_native_request()', 'ad0f72182a46e55204addce66af60352e9eb08936f3e84ee8fd503953e813e76'),
        ('pol.require_ordinary_stage()', '74c94ff0b21a12d5c74788bbfd5c0d75115f53b628ee728be63eea78e17968c6'),
        ('pol.require_ordinary_review()', '13a9f6450c98841279439b5889c0b9af3593c4e4c2283454fb7be26b40ce2511'),
        ('pol.effect_approval_valid(uuid,uuid,text,uuid,text,text,text,uuid,uuid,integer,boolean,timestamptz)', '42706339d0ee6d350a0df9fbf91a5a381bdc35e225417ba4dff58a9adcb32aa4'),
        ('pol.require_enforcement_current()', '9454e933168ca506ee193ab510dd35d8d8090ac853957598c06a48aa99e4dd84'),
        ('api._open_request(text,uuid,uuid,text,jsonb,timestamptz,integer,uuid,uuid,text)', '853e40230573e3f2f866386737e7540abde893be28f487bc973bb8c03346b26a'),
        ('api.request_effect_approval(text,uuid,uuid,text,text,text,text,timestamptz,integer)', '23e9a771c01d65f9f536acbb83c8740282ca57301d1c782c3dde244425655d77'),
        ('api.cast_review(text,uuid,uuid,text,text)', 'bffca3f1845436a0be3ea2870922256299310b10e340335864cd083fcc398217'),
        ('api.review_action(text,uuid,uuid,text,text,uuid[],bigint,text,text,uuid,uuid,text)', 'f72467798a223c3c182707cb70a29903b1e98db14ed54ed3b11756f1912a7ac5'),
        ('api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)', 'a183e82c1c4f0a4bb6e04ac5a3986481f1089b8d64a01a4390a48f558280d030'),
        ('api.request_action(text,uuid,uuid,text,jsonb,text,uuid[],bigint,timestamptz,text)', '530e3b0670ea53c8e7141d59cddab1e7dea30bcc5789aca26d7624ed226cd37a'),
        ('api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)', '48011562812033a08a653dd9bdf9e657dcb324ad855fb89f3d6500fe56ede5e5'),
        ('api.ui_review_queue(text,uuid,uuid)', '80477ed007f3239c73e0cdb0709528c652efb663d835becb9da790842ccdafaf')
        ) v(sig, h) LOOP
        IF to_regprocedure(f.sig) IS NULL
           OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid = to_regprocedure(f.sig)) IS DISTINCT FROM f.h THEN
            RAISE EXCEPTION '132 base differs from the reviewed body of %', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $check$;

-- ---------------------------------------------------------------- 1. the default route: one fixed row per tenant
CREATE FUNCTION pol.default_route_digest() RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog, pg_temp AS
$$ SELECT encode(sha256(convert_to('K-158/default-approval-route/v1|1 independent reviewer|1440 minutes|entity currency','UTF8')),'hex') $$;
REVOKE ALL ON FUNCTION pol.default_route_digest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pol.default_route_digest() TO c10_definer;

CREATE TABLE pol.default_approval_route (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    route_version text NOT NULL CONSTRAINT default_route_version_fixed CHECK (route_version = 'approval.default.one-reviewer.v1'),
    parameters jsonb NOT NULL CONSTRAINT default_route_parameters_fixed
        CHECK (parameters = '{"independent": true, "expiry_minutes": 1440, "required_reviewer_count": 1}'::jsonb),
    route_digest char(64) NOT NULL CONSTRAINT default_route_digest_fixed CHECK (route_digest = pol.default_route_digest()),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, route_version)
);
ALTER TABLE pol.default_approval_route ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pol.default_approval_route FROM PUBLIC;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON pol.default_approval_route FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON pol.default_approval_route FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
GRANT SELECT, INSERT ON pol.default_approval_route TO c10_definer;
CREATE POLICY c10_definer_select ON pol.default_approval_route FOR SELECT TO c10_definer USING (true);
CREATE POLICY c10_definer_insert ON pol.default_approval_route FOR INSERT TO c10_definer WITH CHECK (true);

-- The tenant's row, written the first time a request needs it. It decides nothing by itself; pol.default_route_applies does.
CREATE FUNCTION api._default_approval_route(p_tenant uuid) RETURNS pol.default_approval_route
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE r pol.default_approval_route;
BEGIN
    INSERT INTO pol.default_approval_route (id,tenant_id,route_version,parameters,route_digest)
      VALUES (gen_random_uuid(),p_tenant,'approval.default.one-reviewer.v1','{"independent": true, "expiry_minutes": 1440, "required_reviewer_count": 1}',pol.default_route_digest())
      ON CONFLICT (tenant_id,route_version) DO NOTHING;
    SELECT * INTO STRICT r FROM pol.default_approval_route x WHERE x.tenant_id=p_tenant AND x.route_version='approval.default.one-reviewer.v1';
    RETURN r;
END $$;
REVOKE ALL ON FUNCTION api._default_approval_route(uuid) FROM PUBLIC;
ALTER FUNCTION api._default_approval_route(uuid) OWNER TO c10_definer;

-- ---------------------------------------------------------------- 2. the questions every part of the route asks
-- K-158 (2): the kind of an action in a scope: the workspace's own row decides, with its scope; without a row the registry's kind, at the root.
CREATE FUNCTION pol.action_kind_in_force(p_tenant uuid, p_scope uuid, p_action text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN EXISTS (SELECT FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action)
                THEN (SELECT k.subject_kind FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action AND k.scope_id=p_scope)
                ELSE (SELECT g.subject_kind FROM iam.grantable_action g WHERE g.action_key=p_action
                        AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')) END
$$;
-- Which actions the default serves: a money action of the registry for which this tenant never adopted a setting, at any scope.
CREATE FUNCTION pol.default_route_applies(p_tenant uuid, p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=p_action AND g.subject_kind='MONETARY'
                     AND g.action_key NOT IN ('TransitionCapabilityAssignment','PublishBudget'))
       AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant AND a.action_key=p_action)
$$;
-- Which requests may have a default stage: a money action the default serves, or a method definition of a workspace without any setting.
CREATE FUNCTION pol.default_route_serves(p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT CASE WHEN p_action='RegisterRuleDefinition'
                THEN p_payload->>'family_key' IS NOT DISTINCT FROM 'method_version_ref'
                     AND EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT')
                     AND NOT EXISTS (SELECT FROM pol.settings_adoption a WHERE a.tenant_id=p_tenant)
                ELSE pol.action_kind_in_force(p_tenant,p_scope,p_action) IS NOT DISTINCT FROM 'MONETARY' AND pol.default_route_applies(p_tenant,p_action) END
$$;
CREATE FUNCTION pol.entity_currency(p_tenant uuid, p_scope uuid, p_currency text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT EXISTS (SELECT FROM iam.scope_registry s JOIN org.legal_entity e ON e.tenant_id=s.tenant_id AND (s.entity_id IS NULL OR e.id=s.entity_id)
                    WHERE s.tenant_id=p_tenant AND s.id=p_scope AND e.state='ACTIVE' AND e.base_currency::text=p_currency)
$$;
-- The rule that decides an approval now: the setting in force, else the default route. The two never answer together.
CREATE FUNCTION pol.approval_rule_in_force(p_tenant uuid, p_scope uuid, p_action text, p_at timestamptz)
RETURNS TABLE (is_default boolean, rule_id uuid, settings_version_id uuid, parameters jsonb, proposal_digest text, assignment_digest text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT false, e.policy_version_id, e.settings_version_id, e.parameters, e.proposal_digest, e.assignment_digest
      FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,p_at) e
    UNION ALL
    SELECT true, d.id, NULL::uuid, d.parameters, d.route_digest::text, d.route_digest::text
      FROM pol.default_approval_route d
     WHERE d.tenant_id=p_tenant AND d.route_version='approval.default.one-reviewer.v1' AND pol.default_route_applies(p_tenant,p_action)
$$;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['pol.action_kind_in_force(uuid,uuid,text)','pol.default_route_applies(uuid,text)','pol.default_route_serves(uuid,uuid,text,jsonb)','pol.entity_currency(uuid,uuid,text)',
                             'pol.approval_rule_in_force(uuid,uuid,text,timestamptz)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 3. a stage, a review, an enforcement and a journal name exactly one rule
ALTER TABLE pol.approval_stage_assignment ADD COLUMN default_route_id uuid;
ALTER TABLE pol.approval_stage_assignment DROP CONSTRAINT stage_basis_exactly_one;
ALTER TABLE pol.approval_stage_assignment
    ADD CONSTRAINT stage_basis_exactly_one CHECK (num_nonnulls(policy_version_id,genesis_route_id,default_route_id)=1),
    ADD CONSTRAINT stage_default_route_fk FOREIGN KEY (tenant_id,default_route_id) REFERENCES pol.default_approval_route(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT stage_default_identity UNIQUE (tenant_id,id,request_id,default_route_id);
CREATE INDEX approval_stage_default_fk ON pol.approval_stage_assignment(tenant_id,default_route_id);

ALTER TABLE pol.review_decision ADD COLUMN default_route_id uuid;
ALTER TABLE pol.review_decision DROP CONSTRAINT decision_basis_exactly_one;
ALTER TABLE pol.review_decision
    ADD CONSTRAINT decision_basis_exactly_one CHECK (num_nonnulls(policy_version_id,genesis_route_id,default_route_id)=1),
    ADD CONSTRAINT decision_default_route_fk FOREIGN KEY (tenant_id,default_route_id) REFERENCES pol.default_approval_route(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT decision_default_stage_fk FOREIGN KEY (tenant_id,stage_assignment_id,request_id,default_route_id)
        REFERENCES pol.approval_stage_assignment(tenant_id,id,request_id,default_route_id) ON DELETE RESTRICT;
CREATE INDEX review_decision_default_fk ON pol.review_decision(tenant_id,default_route_id);

ALTER TABLE pol.effect_enforcement ADD COLUMN default_route_id uuid;
ALTER TABLE pol.effect_enforcement ALTER COLUMN policy_version_id DROP NOT NULL, ALTER COLUMN settings_version_id DROP NOT NULL;
ALTER TABLE pol.effect_enforcement
    ADD CONSTRAINT enforcement_basis_exactly_one CHECK (num_nonnulls(policy_version_id,default_route_id)=1 AND num_nonnulls(settings_version_id,default_route_id)=1),
    ADD CONSTRAINT enforcement_default_needs_approval CHECK (default_route_id IS NULL OR (mandatory_review AND outcome='PERMITTED_WITH_APPROVAL')),
    ADD CONSTRAINT enforcement_default_route_fk FOREIGN KEY (tenant_id,default_route_id) REFERENCES pol.default_approval_route(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX effect_enforcement_default_fk ON pol.effect_enforcement(tenant_id,default_route_id);

ALTER TABLE fin.journal ADD COLUMN default_route_id uuid;
ALTER TABLE fin.journal ALTER COLUMN policy_version_id DROP NOT NULL;
ALTER TABLE fin.journal
    ADD CONSTRAINT journal_rule_exactly_one CHECK (num_nonnulls(policy_version_id,default_route_id)=1),
    ADD CONSTRAINT journal_default_route_fk FOREIGN KEY (tenant_id,default_route_id) REFERENCES pol.default_approval_route(tenant_id,id) ON DELETE RESTRICT;
CREATE INDEX journal_default_route ON fin.journal(tenant_id,default_route_id);

-- ---------------------------------------------------------------- 4. the guards
CREATE OR REPLACE FUNCTION pol.require_native_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle');
        typed boolean;
BEGIN
    typed := NOT native AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
             AND pol.action_kind_in_force(NEW.tenant_id,NEW.scope_id,NEW.action_key) IS NOT DISTINCT FROM 'NONMONETARY';
    IF NOT native AND NOT typed AND pol.action_kind_in_force(NEW.tenant_id,NEW.scope_id,NEW.action_key) IS DISTINCT FROM 'MONETARY' THEN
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

CREATE OR REPLACE FUNCTION pol.require_ordinary_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE r pol.action_request%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF NEW.default_route_id IS NOT NULL THEN   -- the default route: one reviewer, for a request the default serves, never beside an adopted setting
        IF r.id IS NULL OR NEW.state<>'PENDING' OR r.state NOT IN ('SUBMITTED','PENDING') OR NEW.required_reviewer_count<>1 OR NEW.stage_order<>1 OR NEW.stage_key<>'review.1'
           OR NOT pol.default_route_serves(r.tenant_id,r.scope_id,r.action_key,r.payload) THEN
            RAISE EXCEPTION 'a default review stage requires a request the default route serves, without an adopted approval setting' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    IF r.id IS NULL OR pv.id IS NULL OR pv.scope_id<>r.scope_id OR NEW.state<>'PENDING' OR NEW.required_reviewer_count<1
       OR r.state NOT IN ('SUBMITTED','PENDING')
       OR NOT (pv.effective_from<=clock_timestamp() AND (pv.effective_to IS NULL OR pv.effective_to>clock_timestamp())) THEN
        RAISE EXCEPTION 'ordinary stage requires a currently effective policy version of the request scope' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION pol.require_ordinary_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; b pol.review_intent_binding%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle')
       AND NEW.default_route_id IS NULL AND pol.action_kind_in_force(r.tenant_id,r.scope_id,r.action_key) IS DISTINCT FROM 'MONETARY'
       AND NOT EXISTS (SELECT 1 FROM pol.review_intent_binding x WHERE x.tenant_id=r.tenant_id AND x.request_id=r.id AND x.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1') THEN
        RETURN NEW; END IF;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=NEW.stage_assignment_id;
    SELECT * INTO b FROM pol.review_intent_binding WHERE tenant_id=NEW.tenant_id AND request_id=NEW.request_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    IF r.id IS NULL OR s.id IS NULL OR b.id IS NULL OR (NEW.default_route_id IS NULL AND pv.id IS NULL) OR s.request_id<>r.id OR s.state<>'PENDING' OR s.policy_version_id IS DISTINCT FROM NEW.policy_version_id
       OR s.default_route_id IS DISTINCT FROM NEW.default_route_id
       OR NEW.reviewer_id=r.requested_by OR r.state NOT IN ('SUBMITTED','PENDING')
       OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at>=b.valid_until OR NEW.reviewed_at>clock_timestamp()
       OR (NEW.default_route_id IS NULL AND NOT (pv.effective_from<=NEW.reviewed_at AND (pv.effective_to IS NULL OR pv.effective_to>NEW.reviewed_at)))
       OR EXISTS (SELECT 1 FROM pol.approval_stage_assignment p WHERE p.tenant_id=r.tenant_id AND p.request_id=r.id AND p.stage_order<s.stage_order AND p.state<>'APPROVED')
       OR NOT pol.authorized_at(NEW.tenant_id,NEW.reviewer_id,r.scope_id,'ReviewAction',NEW.reviewed_at)
       OR NOT EXISTS (SELECT 1 FROM iam.scope_decision a JOIN iam.membership m ON m.tenant_id=a.tenant_id AND m.id=a.membership_id
            WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.review_authority_decision_id AND a.allowed AND a.action_key='ReviewAction'
              AND a.principal_id=NEW.reviewer_id AND a.scope_id=r.scope_id AND a.decided_at<=NEW.reviewed_at
              AND m.principal_id=NEW.reviewer_id AND m.scope_id=r.scope_id AND m.state='ACTIVE') THEN
        RAISE EXCEPTION 'review requires an independent, currently authorized reviewer, a pending stage and the exact request binding' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION pol.effect_approval_valid(p_tenant uuid, p_scope uuid, p_action text, p_request uuid, p_effect_digest text, p_amount text, p_currency text, p_policy uuid, p_actor uuid, p_expiry_minutes integer, p_independent boolean, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path=pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM pol.action_request r
        WHERE r.tenant_id=p_tenant AND r.id=p_request AND r.scope_id=p_scope AND r.action_key=p_action AND r.state='APPROVED'
          AND r.payload->>'effect_digest'=p_effect_digest AND r.payload->>'amount'=p_amount AND r.payload->>'currency'=p_currency
          AND pol.request_fully_approved(p_tenant,r.id)
          AND NOT EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=r.tenant_id AND s.request_id=r.id AND coalesce(s.policy_version_id,s.default_route_id) IS DISTINCT FROM p_policy)
          AND (SELECT max(d.reviewed_at) FROM pol.review_decision d WHERE d.tenant_id=r.tenant_id AND d.request_id=r.id AND d.decision='APPROVE') + make_interval(mins => p_expiry_minutes) > p_at
          AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=r.tenant_id AND d.request_id=r.id AND d.decision='APPROVE'
                           AND p_independent AND (d.reviewer_id=r.requested_by OR d.reviewer_id=p_actor)))
$$;

CREATE OR REPLACE FUNCTION pol.require_enforcement_current()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE nowt timestamptz:=clock_timestamp(); e record; prm jsonb;
BEGIN
    -- a row written by an earlier transaction is history (restore/verification): only an enforcement written in THIS transaction is a live effect
    IF NEW.xact_id<>pg_current_xact_id() THEN RETURN NULL; END IF;
    PERFORM pol.authority_barrier_shared(NEW.tenant_id);
    IF NOT pol.authorized_at(NEW.tenant_id,NEW.actor_id,NEW.scope_id,NEW.action_key,nowt) THEN
        RAISE EXCEPTION 'enforcement_revalidation_failed:ACTOR_AUTHORITY' USING ERRCODE='C1E02'; END IF;
    SELECT * INTO e FROM pol.approval_rule_in_force(NEW.tenant_id,NEW.scope_id,NEW.action_key,nowt);
    IF NOT FOUND OR e.rule_id IS DISTINCT FROM coalesce(NEW.policy_version_id,NEW.default_route_id) OR e.is_default IS DISTINCT FROM (NEW.default_route_id IS NOT NULL)
       OR e.assignment_digest<>NEW.assignment_digest OR e.settings_version_id IS DISTINCT FROM NEW.settings_version_id THEN
        RAISE EXCEPTION 'enforcement_revalidation_failed:SETTINGS_CHANGED' USING ERRCODE='C1E02'; END IF;
    prm:=e.parameters;
    IF NEW.approval_request_id IS NOT NULL AND NOT pol.effect_approval_valid(NEW.tenant_id,NEW.scope_id,NEW.action_key,NEW.approval_request_id,NEW.effect_digest,NEW.amount,NEW.currency,
            e.rule_id,NEW.actor_id,(prm->>'expiry_minutes')::integer,coalesce((prm->>'independent')::boolean,true) OR NEW.mandatory_review,
            -- the approval must have been valid at the moment the enforcement was recorded; its own expiry is measured to that instant, not to commit
            pol.micros_to_ts(NEW.observed_at)) THEN
        RAISE EXCEPTION 'enforcement_revalidation_failed:APPROVAL' USING ERRCODE='C1E02'; END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 5. the writers
CREATE OR REPLACE FUNCTION api._open_request(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_payload jsonb, p_valid_until timestamp with time zone, p_required integer, p_policy uuid, p_route uuid, p_route_digest text)
 RETURNS TABLE(request_id uuid, stage_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE w record; at timestamptz; rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); ph text; rph text; dr uuid;
BEGIN
    IF p_valid_until IS NULL OR p_valid_until<=clock_timestamp() OR p_required IS NULL OR p_required<1 OR p_required>100 OR p_route_digest COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR (p_policy IS NULL)=(p_route IS NULL) THEN RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT x.id INTO dr FROM pol.default_approval_route x WHERE x.tenant_id=p_tenant AND x.id=p_route;   -- p_route names a genesis route or the tenant's default route
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,p_action);      -- the requester: verified subject, root membership, current ALLOW grant for THIS action and scope
    at:=clock_timestamp();
    ph:=ops.flat_evidence_hash(p_payload); rph:=ops.flat_evidence_hash(jsonb_build_object('request',rid));
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'policy-lifecycle',rcp::text,rph,w.actor_id,at-interval '2 seconds',at-interval '1 second','CAPTURED');
    INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (rid,p_tenant,1,at,at,p_scope,p_action,ph,p_payload,w.actor_id,NULL,'SUBMITTED');
    INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RequestAction',rcp::text,rph,'RECORDED',w.actor_id,p_scope,'policy-lifecycle.v1',gen_random_uuid(),'{}'::jsonb,'[]'::jsonb,'{}'::jsonb);
    INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (gen_random_uuid(),p_tenant,rid,p_scope,p_action,'CR-B02-POLICY-LIFECYCLE/v1',NULL,ph,encode(sha256(convert_to(p_payload::text,'UTF8')),'hex'),p_route_digest,'REVIEW_ONLY',p_valid_until,rcp);
    INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,default_route_id,state)
      VALUES (sid,p_tenant,rid,CASE WHEN p_route IS NULL OR dr IS NOT NULL THEN 'review.1' ELSE 'genesis.review' END,CASE WHEN p_route IS NULL OR dr IS NOT NULL THEN 1 ELSE 0 END,p_required,p_policy,
        CASE WHEN dr IS NULL THEN p_route END,dr,'PENDING');
    RETURN QUERY SELECT rid,sid;
END $$;

CREATE OR REPLACE FUNCTION api.request_effect_approval(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text, p_valid_until timestamp with time zone, p_required integer)
 RETURNS TABLE(request_id uuid, stage_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE e record; dr pol.default_approval_route;
BEGIN
    IF p_action IS NOT NULL THEN PERFORM api._prove(p_subject,p_tenant,p_scope,p_action); END IF;
    IF p_amount IS NULL OR p_amount COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_action IS NULL OR p_action IN ('RegisterRuleDefinition','PublishPolicy','initial_owned_empire_classification') THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,clock_timestamp());
    IF NOT FOUND THEN
        -- K-158 (1): no setting was ever adopted for this action: the default route, one independent reviewer in the legal entity's currency
        IF pol.action_kind_in_force(p_tenant,p_scope,p_action) IS DISTINCT FROM 'MONETARY' OR NOT pol.default_route_applies(p_tenant,p_action) THEN
            RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
        IF NOT pol.entity_currency(p_tenant,p_scope,p_currency) THEN RAISE EXCEPTION 'review_currency_not_the_entitys' USING ERRCODE='23514'; END IF;
        dr:=api._default_approval_route(p_tenant);
        RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,p_action,jsonb_build_object('amount',p_amount,'currency',p_currency,'effect_digest',p_effect_digest),
            p_valid_until,pol.require_quorum(pol.quorum_of(dr.parameters),p_required),NULL::uuid,dr.id,dr.route_digest::text);
        RETURN;
    END IF;
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,p_action,jsonb_build_object('amount',p_amount,'currency',p_currency,'effect_digest',p_effect_digest),
        p_valid_until,pol.require_quorum(pol.quorum_of(e.parameters),p_required),e.policy_version_id,NULL::uuid,pol.ordinary_route_digest());
END $$;

CREATE OR REPLACE FUNCTION api.cast_review(p_subject text, p_tenant uuid, p_request uuid, p_decision text, p_reason text)
 RETURNS TABLE(decision_id uuid, stage_state text, request_state text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE r pol.action_request; s pol.approval_stage_assignment; g pol.genesis_route; w record; at timestamptz; did uuid:=gen_random_uuid(); ver integer; digest text; newstage text; newreq text; n integer;
        sc uuid;
BEGIN
    PERFORM pol.require_read_committed();
    IF p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT','RETURN') OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT x.scope_id INTO sc FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- an unknown request is indistinguishable from one the caller may not review
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,sc,'ReviewAction');    -- reviewer authority in the REQUEST's tenant and scope, at the database clock (K-4: authority graph first)
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));   -- K-4 (5): request domain lock
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    IF EXISTS (SELECT FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id) AND b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1') THEN
        RAISE EXCEPTION 'typed_request_requires_review_action' USING ERRCODE='23514'; END IF;   -- no receipt/audit/version/hash path for a typed request
    SELECT * INTO s FROM pol.approval_stage_assignment a WHERE a.tenant_id=p_tenant AND a.request_id=r.id AND a.state='PENDING' ORDER BY a.stage_order LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'review_stage_unavailable' USING ERRCODE='23514'; END IF;
    IF w.actor_id=r.requested_by THEN RAISE EXCEPTION 'the requester cannot review their own request' USING ERRCODE='23514'; END IF;
    IF s.genesis_route_id IS NOT NULL THEN SELECT * INTO g FROM pol.genesis_route x WHERE x.tenant_id=p_tenant AND x.id=s.genesis_route_id; digest:=g.intent_digest::text;
    ELSIF s.default_route_id IS NOT NULL THEN digest:=pol.default_route_digest();
    ELSE digest:=pol.ordinary_route_digest(); END IF;
    SELECT coalesce(max(d.version),0)+1 INTO ver FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id;
    at:=clock_timestamp();
    INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,default_route_id,stage_assignment_id,
        review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
      VALUES (did,p_tenant,ver,at,at,r.id,w.actor_id,p_decision,p_reason,s.policy_version_id,s.genesis_route_id,s.default_route_id,s.id,w.authority_decision_id,r.payload_hash,digest,at);
    IF p_decision='REJECT' THEN newstage:='REJECTED';
    ELSIF p_decision='APPROVE' THEN
        SELECT count(DISTINCT d.reviewer_id) INTO n FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE';
        IF n>=s.required_reviewer_count THEN newstage:='APPROVED'; END IF;
    END IF;
    IF newstage IS NOT NULL THEN UPDATE pol.approval_stage_assignment a SET state=newstage WHERE a.tenant_id=p_tenant AND a.id=s.id AND a.state='PENDING'; END IF;
    newreq:='SUBMITTED';
    IF newstage='REJECTED' THEN newreq:='REJECTED';
    ELSIF p_decision='RETURN' THEN newreq:='RETURNED';
    ELSIF pol.request_fully_approved(p_tenant,r.id) THEN newreq:='APPROVED'; END IF;
    IF newreq<>'SUBMITTED' THEN UPDATE pol.action_request x SET state=newreq,version=x.version+1,updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id; END IF;
    RETURN QUERY SELECT did,coalesce(newstage,'PENDING'),newreq;
END $$;

CREATE OR REPLACE FUNCTION api.review_action(p_subject text, p_tenant uuid, p_request uuid, p_decision text, p_reason text, p_evidence_ids uuid[], p_expected_request_version bigint, p_review_stage_key text, p_request_payload_hash text, p_route_version_id uuid, p_stage_assignment_id uuid, p_idempotency_key text)
 RETURNS TABLE(review_id uuid, request_status text, stage_state text, request_version bigint, audit_seq bigint, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; r pol.action_request; s pol.approval_stage_assignment;
        b pol.review_intent_binding; g pol.genesis_route; sc uuid; at timestamptz; did uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); ver integer; digest text;
        newstage text; newreq text; newver bigint; n integer; sq bigint; proj jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_request IS NULL OR p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT','RETURN','ACKNOWLEDGE')
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_evidence_ids IS NULL OR coalesce(array_ndims(p_evidence_ids),1)<>1 OR array_position(p_evidence_ids,NULL) IS NOT NULL OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids)
       OR p_expected_request_version IS NULL OR p_expected_request_version<0
       OR p_review_stage_key IS NULL OR p_review_stage_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_request_payload_hash IS NULL OR p_request_payload_hash COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR p_route_version_id IS NULL OR p_stage_assignment_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ReviewAction','request_id',p_request,'decision',p_decision,'reason',p_reason,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y),
            'expected_request_version',p_expected_request_version,'review_stage_key',p_review_stage_key,'request_payload_hash',p_request_payload_hash,
            'route_version_id',p_route_version_id,'stage_assignment_id',p_stage_assignment_id));
    SELECT x.scope_id INTO sc FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- unknown = not reviewable by this caller
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, sc, 'ReviewAction');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.review_action.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ReviewAction',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'review_id')::uuid, prior.result_projection->>'request_status', prior.result_projection->>'stage_state',
            (prior.result_projection->>'request_version')::bigint,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.review_decision',(prior.result_projection->>'review_id')::uuid)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    IF r.version<>p_expected_request_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF r.payload_hash<>p_request_payload_hash THEN RAISE EXCEPTION 'request_payload_mismatch' USING ERRCODE='23514'; END IF;
    IF r.state NOT IN ('SUBMITTED','PENDING') THEN RAISE EXCEPTION 'request_not_reviewable' USING ERRCODE='23514'; END IF;
    SELECT * INTO b FROM pol.review_intent_binding x WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id);
    at := clock_timestamp();
    IF b.id IS NULL OR at >= b.valid_until THEN RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514'; END IF;   -- expiry rechecked under the lock
    SELECT * INTO s FROM pol.approval_stage_assignment a WHERE (a.tenant_id,a.id,a.request_id)=(p_tenant,p_stage_assignment_id,r.id);
    IF NOT FOUND OR s.stage_key<>p_review_stage_key OR s.state<>'PENDING'
       OR EXISTS (SELECT FROM pol.approval_stage_assignment p WHERE (p.tenant_id,p.request_id)=(p_tenant,r.id) AND p.stage_order<s.stage_order AND p.state<>'APPROVED') THEN
        RAISE EXCEPTION 'review_stage_unavailable' USING ERRCODE='23514'; END IF;
    IF coalesce(s.genesis_route_id,s.default_route_id,s.policy_version_id) IS DISTINCT FROM p_route_version_id THEN
        RAISE EXCEPTION 'route_version_mismatch' USING ERRCODE='23514'; END IF;
    IF w.actor_id=r.requested_by THEN RAISE EXCEPTION 'reviewer_not_independent' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision d WHERE (d.tenant_id,d.stage_assignment_id,d.reviewer_id)=(p_tenant,s.id,w.actor_id)) THEN
        RAISE EXCEPTION 'reviewer_already_decided' USING ERRCODE='23505'; END IF;   -- one decision per reviewer and stage: no second vote
    IF EXISTS (SELECT FROM unnest(p_evidence_ids) e WHERE NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,e))) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF s.genesis_route_id IS NOT NULL THEN SELECT * INTO g FROM pol.genesis_route x WHERE x.tenant_id=p_tenant AND x.id=s.genesis_route_id; digest:=g.intent_digest::text;
    ELSIF s.default_route_id IS NOT NULL THEN digest:=pol.default_route_digest();
    ELSE digest:=pol.ordinary_route_digest(); END IF;
    SELECT coalesce(max(d.version),0)+1 INTO ver FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id;
    at := clock_timestamp();
    INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,default_route_id,stage_assignment_id,
        review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
      VALUES (did,p_tenant,ver,at,at,r.id,w.actor_id,p_decision,p_reason,s.policy_version_id,s.genesis_route_id,s.default_route_id,s.id,w.authority_decision_id,r.payload_hash,digest,at);
    IF p_decision='REJECT' THEN newstage:='REJECTED';
    ELSIF p_decision='APPROVE' THEN
        SELECT count(DISTINCT d.reviewer_id) INTO n FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE';
        IF n>=s.required_reviewer_count THEN newstage:='APPROVED'; END IF;
    END IF;   -- ACKNOWLEDGE and RETURN never change the stage; ACKNOWLEDGE never counts towards the quorum
    IF newstage IS NOT NULL THEN UPDATE pol.approval_stage_assignment a SET state=newstage WHERE a.tenant_id=p_tenant AND a.id=s.id AND a.state='PENDING'; END IF;
    newreq := r.state;
    IF newstage='REJECTED' THEN newreq:='REJECTED';
    ELSIF p_decision='RETURN' THEN newreq:='RETURNED';
    ELSIF p_decision='APPROVE' AND pol.request_fully_approved(p_tenant,r.id) THEN newreq:='APPROVED'; END IF;
    newver := r.version;
    IF newreq<>r.state THEN
        UPDATE pol.action_request x SET state=newreq,version=x.version+1,updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id;
        newver := r.version+1;
    END IF;
    proj := jsonb_build_object('review_id',did::text,'request_status',newreq,'stage_state',coalesce(newstage,'PENDING'),'request_version',newver,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y));
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,NULL,'ReviewAction',p_idempotency_key,h,'RECORDED',w.actor_id,r.scope_id,'CR-B02-REQUEST-LIFECYCLE-E/v1',gen_random_uuid(),
        api._payload_hash(proj),proj,'[]','{}');
    sq := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'ReviewAction', 'pol.review_decision', did, h);
    RETURN QUERY SELECT did, newreq, coalesce(newstage,'PENDING'), newver, sq, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api._enforce_native_effect(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text, p_effect_digest text, p_approval_request uuid)
 RETURNS TABLE(enforcement_id uuid, outcome text, settings_version_id uuid, policy_version_id uuid, requires_approval boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE w record; nowt timestamptz:=clock_timestamp(); e record; kind text; prm jsonb; eid uuid:=gen_random_uuid();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_approval_request IS NULL THEN RAISE EXCEPTION 'HELD: effect_basis_not_native' USING ERRCODE='55000'; END IF;
    IF p_amount IS NULL OR p_amount COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_action IS NULL THEN
        RAISE EXCEPTION 'enforcement_held:INPUT_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,p_action);   -- 42501 'authority held' unless the subject has current authority for THIS action in THIS scope
    kind:=pol.action_kind_in_force(p_tenant,p_scope,p_action);
    IF kind IS DISTINCT FROM 'MONETARY' THEN RAISE EXCEPTION 'enforcement_held:ACTION_NOT_MONETARY' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO e FROM pol.approval_rule_in_force(p_tenant,p_scope,p_action,nowt);
    IF NOT FOUND THEN RAISE EXCEPTION 'enforcement_held:SOURCE_MISSING' USING ERRCODE='C1E01'; END IF;
    prm:=e.parameters;
    IF NOT (CASE WHEN e.is_default THEN pol.entity_currency(p_tenant,p_scope,p_currency) ELSE prm->>'currency' IS NOT DISTINCT FROM p_currency END) THEN RAISE EXCEPTION 'enforcement_held:CURRENCY_MISMATCH' USING ERRCODE='C1E01'; END IF;
    IF NOT pol.effect_approval_valid(p_tenant,p_scope,p_action,p_approval_request,p_effect_digest,p_amount,p_currency,e.rule_id,w.actor_id,
            (prm->>'expiry_minutes')::integer,true,nowt) THEN
        RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    INSERT INTO pol.effect_enforcement (id,tenant_id,scope_id,action_key,actor_id,authority_decision_id,amount,currency,effect_digest,mandatory_review,outcome,
        settings_version_id,policy_version_id,default_route_id,assignment_digest,proposal_digest,approval_request_id,observed_at)
      VALUES (eid,p_tenant,p_scope,p_action,w.actor_id,w.authority_decision_id,p_amount,p_currency,p_effect_digest,true,'PERMITTED_WITH_APPROVAL',
        e.settings_version_id,CASE WHEN NOT e.is_default THEN e.rule_id END,CASE WHEN e.is_default THEN e.rule_id END,e.assignment_digest,e.proposal_digest,p_approval_request,w.observed_at);
    RETURN QUERY SELECT eid,'PERMITTED_WITH_APPROVAL'::text,e.settings_version_id,e.rule_id,true;
END $$;

CREATE OR REPLACE FUNCTION api.request_action(p_subject text, p_tenant uuid, p_scope uuid, p_action_key text, p_requested_payload jsonb, p_reason text, p_evidence_ids uuid[], p_source_expected_version bigint, p_review_until timestamp with time zone, p_idempotency_key text)
 RETURNS TABLE(request_id uuid, version bigint, state text, stage_id uuid, required_reviewers integer, request_payload_hash character, route_version_id uuid, audit_seq bigint, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; rt record; kind text; prior ops.command_receipt; pr pol.action_request;
        pb pol.review_intent_binding; ps pol.approval_stage_assignment; pl jsonb; ph char(64); h char(64); q integer; at timestamptz; s bigint;
        rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return (049 H2)
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_action_key IS NULL OR p_action_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_requested_payload IS NULL OR jsonb_typeof(p_requested_payload) IS DISTINCT FROM 'object' OR octet_length(p_requested_payload::text) > 65536
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_evidence_ids IS NULL OR coalesce(array_ndims(p_evidence_ids),1)<>1 OR array_position(p_evidence_ids,NULL) IS NOT NULL OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids)
       OR p_source_expected_version < 0
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'request_action_invalid' USING ERRCODE='23514'; END IF;
    IF p_action_key IN ('RequestAction','ReviewAction','TransitionRequest','AdoptRequest','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle',
                        'initial_owned_empire_classification','ProvisionTenant') OR p_action_key LIKE 'approval\_settings.%' THEN
        RAISE EXCEPTION 'request_action_reserved' USING ERRCODE='23514'; END IF;
    pl := jsonb_build_object('family_key','NONMONETARY_REQUEST','action_key',p_action_key,'requested_payload',p_requested_payload,'reason',p_reason,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y))
          || CASE WHEN p_source_expected_version IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('source_expected_version',p_source_expected_version::text) END;
    ph := api._payload_hash(pl);
    h := api._payload_hash(jsonb_build_object('action','RequestAction','scope_id',p_scope,'request_payload_hash',ph,'review_until',api._instant(p_review_until)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, p_action_key);   -- the requester's current authority for the requested action
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.request_action.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RequestAction',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT * INTO pb FROM pol.review_intent_binding b WHERE (b.tenant_id,b.creation_receipt_id)=(p_tenant,prior.id);
        IF prior.payload_hash<>h OR pb.id IS NULL OR pb.intent_key<>p_action_key THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pr FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,pb.request_id);
        SELECT * INTO ps FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.request_id)=(p_tenant,pr.id) ORDER BY x.stage_order LIMIT 1;
        RETURN QUERY SELECT pr.id, pr.version, pr.state, ps.id, ps.required_reviewer_count::integer, pr.payload_hash, ps.policy_version_id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.action_request',pr.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    kind := pol.action_kind_in_force(p_tenant, p_scope, p_action_key);   -- K-158 (2)
    IF kind IS NULL THEN RAISE EXCEPTION 'action_not_registered' USING ERRCODE='23514'; END IF;
    IF kind<>'NONMONETARY' THEN RAISE EXCEPTION 'action_is_monetary' USING ERRCODE='23514'; END IF;   -- a monetary effect is reviewed as an effect approval
    IF EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=p_action_key AND g.subject_kind<>'NONMONETARY') THEN
        RAISE EXCEPTION 'action_subject_kind_drift' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM unnest(p_evidence_ids) e WHERE NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,e))) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, ph::text, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);   -- M041: derived from the policy, 1..20, never stated by the client
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.action_request',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (rid,p_tenant,1,at,at,p_scope,p_action_key,ph,pl,w.actor_id,occ,'SUBMITTED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RequestAction',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'CR-B02-REQUEST-LIFECYCLE-E/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('request_id',rid::text,'version',1)),jsonb_build_object('request_id',rid::text,'version',1),'[]','{}');
    INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,
        route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (gen_random_uuid(),p_tenant,rid,p_scope,p_action_key,'CR-B02-REQUEST-LIFECYCLE-E/v1','CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',ph,ph,rt.route_digest,
        'APPLY_AFTER_REVIEW',p_review_until,rcp);
    INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,state)
      VALUES (sid,p_tenant,rid,'review.1',1,q,rt.policy_version_id,NULL,'PENDING');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RequestAction', 'pol.action_request', rid, h);
    RETURN QUERY SELECT rid, 1::bigint, 'SUBMITTED'::text, sid, q, ph, rt.policy_version_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE OR REPLACE FUNCTION api._post_native_journal(p_tenant uuid, p_entity uuid, p_occurrence uuid, p_effect_kind text, p_effect_slot text, p_policy_version uuid, p_posted_at timestamp with time zone, p_lines jsonb, p_original_journal uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
DECLARE dr uuid; ctx0 text := current_setting('c10.aud_tenant', true); flag0 text := current_setting('c10.e1_native_journal', true);
        mk uuid; jid uuid := gen_random_uuid(); pid uuid; at timestamptz; lines jsonb; l jsonb; n int := 0; digest text; old record;
        amt numeric; fx numeric; base numeric; slotted boolean := starts_with(p_effect_slot, 'inv.movement:');
BEGIN
    IF p_tenant IS NULL OR p_entity IS NULL OR p_occurrence IS NULL OR p_policy_version IS NULL OR p_posted_at IS NULL OR NOT isfinite(p_posted_at)
       OR p_effect_kind IS NULL OR p_effect_kind COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_effect_slot IS NULL OR p_effect_slot COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (p_original_journal IS NULL) = (p_lines IS NULL) THEN
        RAISE EXCEPTION 'journal_request_invalid' USING ERRCODE='23514'; END IF;
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN
        RAISE EXCEPTION 'HELD: JOURNAL_NOT_ADMITTED: the native journal engine posts only inside a live synthetic isolation context (H-21.2, 084 Q-1(a))'
            USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN
        RAISE EXCEPTION 'HELD: tenant unknown or not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM set_config('c10.aud_tenant', p_tenant::text, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('fin.journal:'||p_tenant::text||':'||p_entity::text||':'||p_occurrence::text||':'
                                                   ||p_effect_kind||':'||p_effect_slot, 0));

    -- the lines: given, or mirrored from the original for a reversal (reversal by link only)
    IF p_original_journal IS NOT NULL THEN
        SELECT o.entity_id, o.effect_slot INTO old FROM fin.journal o WHERE o.tenant_id = p_tenant AND o.id = p_original_journal;
        IF NOT FOUND THEN RAISE EXCEPTION 'journal_reversal_original_unknown' USING ERRCODE='23503'; END IF;
        IF starts_with(old.effect_slot, 'inv.movement:') AND NOT slotted THEN RAISE EXCEPTION 'journal_reversal_of_stock_movement' USING ERRCODE='23514'; END IF;
        SELECT jsonb_agg(jsonb_build_object('account_id', x.account_id, 'business_id', x.business_id, 'site_id', x.site_id,
                         'side', CASE WHEN x.debit_base > 0 THEN 'CREDIT' ELSE 'DEBIT' END, 'transaction_amount', trim_scale(x.transaction_amount)::text,
                         'currency', x.currency, 'fx_rate', trim_scale(x.fx_rate)::text) ORDER BY x.line_no)
          INTO lines FROM fin.journal_line x WHERE x.tenant_id = p_tenant AND x.journal_id = p_original_journal;
    ELSE
        IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) < 2 THEN
            RAISE EXCEPTION 'journal_needs_two_lines' USING ERRCODE='23514'; END IF;
        lines := '[]'::jsonb;
        FOR l IN SELECT e FROM jsonb_array_elements(p_lines) e LOOP
            IF jsonb_typeof(l) <> 'object' OR l->>'side' IS NULL OR l->>'side' NOT IN ('DEBIT','CREDIT')
               OR coalesce(l->>'account_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' OR coalesce(l->>'business_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
               OR coalesce(l->>'site_id', '') COLLATE "C" !~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
               OR l->>'currency' IS NULL OR (l->>'currency') COLLATE "C" !~ '^[A-Z]{3}$'
               OR l->>'transaction_amount' IS NULL OR l->>'fx_rate' IS NULL
               OR (l->>'transaction_amount') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' OR (l->>'fx_rate') COLLATE "C" !~ '^[0-9]{1,26}(\.[0-9]{1,12})?$' THEN
                RAISE EXCEPTION 'journal_line_invalid' USING ERRCODE='23514'; END IF;
            lines := lines || jsonb_build_array(jsonb_build_object('account_id', (l->>'account_id')::uuid, 'business_id', (l->>'business_id')::uuid,
                     'site_id', (l->>'site_id')::uuid, 'side', l->>'side', 'transaction_amount', trim_scale((l->>'transaction_amount')::numeric)::text,
                     'currency', l->>'currency', 'fx_rate', trim_scale((l->>'fx_rate')::numeric)::text));
        END LOOP;
    END IF;
    digest := encode(sha256(convert_to(jsonb_build_object('entity_id', p_entity, 'occurrence_id', p_occurrence, 'effect_kind', p_effect_kind,
                     'effect_slot', p_effect_slot, 'policy_version_id', p_policy_version,
                     'posted_at', to_char(p_posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                     'original_journal_id', p_original_journal, 'lines', lines)::text, 'UTF8')), 'hex');

    -- idempotent replay on the effect slot
    SELECT j.id, j.posted_at, j.posting_basis_digest INTO old FROM fin.journal j
     WHERE j.tenant_id = p_tenant AND j.entity_id = p_entity AND j.occurrence_id = p_occurrence AND j.effect_kind = p_effect_kind
       AND j.effect_slot = p_effect_slot;
    IF FOUND THEN
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
        -- The formatted UTC year in the basis does not encode the era. Compare the instant too.
        IF old.posted_at = p_posted_at AND old.posting_basis_digest = digest THEN RETURN old.id; END IF;
        RAISE EXCEPTION 'journal_effect_slot_conflict' USING ERRCODE='23505';
    END IF;

    SELECT f.id INTO pid FROM fin.fiscal_period f WHERE f.tenant_id = p_tenant AND f.entity_id = p_entity
       AND (p_posted_at AT TIME ZONE 'UTC')::date BETWEEN f.starts_on AND f.ends_on;
    IF NOT FOUND THEN RAISE EXCEPTION 'journal_no_period_for_posted_at' USING ERRCODE='23514'; END IF;

    PERFORM set_config('c10.e1_native_journal', '1', true);
    at := clock_timestamp();
    -- the approval rule the journal names: a policy version, or the tenant's default route (K-158); an id that is neither fails the foreign key
    SELECT x.id INTO dr FROM pol.default_approval_route x WHERE x.tenant_id = p_tenant AND x.id = p_policy_version;
    INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,default_route_id,
                             original_journal_id,posted_at,posting_basis_digest,posting_route,posting_basis_request_id,review_id,synthetic_marker_id)
      VALUES (jid,p_tenant,1,at,at,p_entity,pid,p_occurrence,p_effect_kind,p_effect_slot,CASE WHEN dr IS NULL THEN p_policy_version END,dr,
              p_original_journal,p_posted_at,digest,'SUBLEDGER',NULL,NULL,mk);
    -- the journal of a stock movement is written and reversed only with the movement: its slot belongs to a movement that exists. The stock
    -- engine writes the movement and, in the same call, this one journal, so nobody else ever finds a movement whose slot is still free.
    -- Read after the insert, because the row policy of inv.movement (116) shows a movement only with its journal
    IF slotted AND (p_effect_kind <> 'FIN_JOURNAL' OR NOT EXISTS (
           SELECT FROM inv.movement m JOIN inv.stock_account a ON a.tenant_id = m.tenant_id AND a.id = coalesce(m.to_account_id, m.from_account_id)
            WHERE m.tenant_id = p_tenant AND m.occurrence_id = p_occurrence AND 'inv.movement:'||m.movement_slot = p_effect_slot
              AND a.title_entity_id = p_entity)) THEN
        RAISE EXCEPTION 'journal_slot_of_stock_movement' USING ERRCODE='23514'; END IF;
    FOR l IN SELECT e FROM jsonb_array_elements(lines) e LOOP
        n := n + 1;
        amt := (l->>'transaction_amount')::numeric; fx := (l->>'fx_rate')::numeric; base := round(amt * fx, 8);
        INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,
                                      transaction_amount,currency,fx_rate,dimension_ref,business_id,site_id)
          VALUES (gen_random_uuid(),p_tenant,1,at,at,jid,n,(l->>'account_id')::uuid,
                  CASE WHEN l->>'side' = 'DEBIT' THEN base ELSE 0 END, CASE WHEN l->>'side' = 'CREDIT' THEN base ELSE 0 END,
                  amt,l->>'currency',fx,NULL,(l->>'business_id')::uuid,(l->>'site_id')::uuid);
    END LOOP;
    PERFORM set_config('c10.e1_native_journal', coalesce(flag0, ''), true);
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN jid;
END $$;

-- ---------------------------------------------------------------- 6. the review queue names the rule of every request
CREATE OR REPLACE FUNCTION api.ui_review_queue(p_subject text, p_tenant uuid, p_scope uuid)
 RETURNS TABLE(kind text, id uuid, action_key text, amount text, currency text, state text, stage_key text, stage_assignment_id uuid, route_version_id uuid, request_version bigint, request_payload_hash text, required integer, approvals integer, valid_until timestamp with time zone, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); me uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT api._ui_owner_reads(p_subject, p_tenant, p_scope) THEN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, 'ReviewAction'); END IF;
    SELECT a.principal_id INTO me FROM iam._tenant_actor(p_subject, p_tenant) a LIMIT 1;
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'REQUEST'::text, r.id, r.action_key, r.payload->>'amount', r.payload->>'currency', r.state, s.stage_key, s.id,
             coalesce(s.genesis_route_id, s.policy_version_id, s.default_route_id), r.version, r.payload_hash::text, s.required_reviewer_count::integer,
             (SELECT count(*)::integer FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE'),
             (SELECT b.valid_until FROM pol.review_intent_binding b WHERE (b.tenant_id, b.request_id) = (p_tenant, r.id)), r.created_at
        FROM pol.action_request r
        JOIN LATERAL (SELECT s.* FROM pol.approval_stage_assignment s WHERE s.tenant_id=p_tenant AND s.request_id=r.id AND s.state='PENDING'
                       ORDER BY s.stage_order LIMIT 1) s ON true
       WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope
         AND EXISTS (SELECT FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id) AND b.valid_until>clock_timestamp())
         AND NOT EXISTS (SELECT FROM pol.approval_stage_assignment p WHERE (p.tenant_id,p.request_id)=(p_tenant,r.id)
                         AND p.stage_order<s.stage_order AND p.state<>'APPROVED')
         AND r.state IN ('SUBMITTED','PENDING') AND r.requested_by IS DISTINCT FROM me
         AND NOT EXISTS (SELECT FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.reviewer_id=me)
       ORDER BY r.created_at DESC LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
