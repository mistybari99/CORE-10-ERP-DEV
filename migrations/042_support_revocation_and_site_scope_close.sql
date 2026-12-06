-- M042 support revocation, site close and the configurable support lifecycle (CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01,
-- Owner-approved A1-A3 2026-12-06; Owner record CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01, 2026-12-06, recommendations 1 and 2).
-- Contract amendment approved by the Owner (CP0025 02_COMMAND_DESIGN_CANDIDATE.json had neither command):
--   * RevokeSupport (SAS / SupportGrant, tenant-administrator branch, action key RevokeSupport at the tenant root): explicit, immediate and
--     final. One append-only sas.support_revocation row per grant; nothing revives it on any resume; audit is kept, nothing is deleted.
--   * CloseSite (ORG / Site, action key CloseSite): ACTIVE or PAUSED -> CLOSED (terminal). The site lifecycle and the SITE scope end at the
--     effective instant (the scope can then never be re-extended or deleted); support grants on that scope are revoked (SITE_CLOSED).
--     No stock or finance effect; history is never deleted. Shape of TransitionBusinessLifecycle: reason, review, reconciliations and the
--     expected version are required.
--   * Paused sites (recommendation 2): support access to a PAUSED site's SITE scope is withheld (fail closed, audited SITE_PAUSED) and returns
--     on resume if the grant is still valid. A new support grant on a PAUSED site is refused.
--
-- Configurable decision D1 SUPPORT_LIFECYCLE.suspension_mode (CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01; per tenant, versioned):
--   * Options: REVERSIBLE (a site pause only withholds access; it returns on resume) or TERMINAL (a site pause revokes the support grants on
--     that site's SITE scope for good: cause SITE_PAUSED; nothing returns on resume; new consent through GrantSupport is needed).
--   * No default. Until the Owner has configured a mode, GrantSupport is refused (23514 support_lifecycle_not_configured).
--   * Configuration family SUPPORT_LIFECYCLE: a request (ConfigureSupportLifecycle) carrying exactly {family_key, suspension_mode} and, once a
--     version exists, prior_setting_id (the newest version it replaces), at the TENANT root, reviewed independently through the review route of the policy in force there (quorum derived
--     as in M041 from the route policy; the requester can never review), then applied by its own requester. Each applied version is an
--     append-only sas.support_lifecycle_setting row; the database refuses any row not backed by such an approved, unused request whose
--     prior setting is still the newest one.
--   * Effect: every new support grant binds the mode (and setting version) in force when it is granted. A pause applies the mode each open
--     grant was made under. Switching affects grants made after the switch only; open grants keep their mode (an open obligation is never
--     re-decided). Grants made before 042 carry no mode and follow REVERSIBLE, the behaviour they were released under (disclosed).
--   * Mandatory floors (not switches): consent evidence, the 72 hour expiry ceiling, granter authority, scope chain, a CLOSED site always
--     ends support, an explicit RevokeSupport is always final, and a PAUSED site never answers support access.
-- Every writer: verified subject first (M040), the exclusive authority barrier taken FIRST wherever support grants can end or the mode can
-- change (no shared->exclusive upgrade), api._mint (current tenant-root grant for the exact action, decision recorded), database clock.

-- 1. The support lifecycle configuration family.
CREATE TABLE sas.support_lifecycle_setting (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    scope_id uuid NOT NULL,
    version_no integer NOT NULL CHECK (version_no >= 1),
    suspension_mode text NOT NULL CHECK (suspension_mode IN ('REVERSIBLE','TERMINAL')),
    supersedes_id uuid,
    request_id uuid NOT NULL,
    approval_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, version_no),
    UNIQUE (tenant_id, request_id),
    CHECK ((version_no = 1) = (supersedes_id IS NULL)),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, supersedes_id) REFERENCES sas.support_lifecycle_setting(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, approval_id) REFERENCES pol.review_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX support_lifecycle_scope_fk ON sas.support_lifecycle_setting (tenant_id, scope_id);
CREATE INDEX support_lifecycle_supersedes_fk ON sas.support_lifecycle_setting (tenant_id, supersedes_id);
CREATE INDEX support_lifecycle_approval_fk ON sas.support_lifecycle_setting (tenant_id, approval_id);
CREATE INDEX support_lifecycle_decision_fk ON sas.support_lifecycle_setting (tenant_id, authority_decision_id);
CREATE INDEX support_lifecycle_actor_fk ON sas.support_lifecycle_setting (actor_id);

-- Every writer, not only api.apply_support_lifecycle: a version exists only as the outcome of its own approved, independently reviewed
-- ConfigureSupportLifecycle request at the tenant root, applied by that request's requester under their own ConfigureSupportLifecycle
-- decision before the request's review window closes, extending exactly the newest version.
CREATE FUNCTION sas.require_reviewed_support_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r pol.action_request%ROWTYPE; d pol.review_decision%ROWTYPE; prev sas.support_lifecycle_setting%ROWTYPE;
BEGIN
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    SELECT * INTO d FROM pol.review_decision WHERE tenant_id=NEW.tenant_id AND id=NEW.approval_id;
    SELECT * INTO prev FROM sas.support_lifecycle_setting s WHERE s.tenant_id=NEW.tenant_id ORDER BY s.version_no DESC LIMIT 1;
    IF r.id IS NULL OR d.id IS NULL OR r.action_key<>'ConfigureSupportLifecycle' OR r.state<>'APPROVED' OR NOT pol.request_fully_approved(r.tenant_id,r.id)
       OR r.scope_id<>NEW.scope_id OR d.request_id<>r.id OR d.decision<>'APPROVE' OR d.reviewer_id=r.requested_by OR NEW.actor_id<>r.requested_by
       OR r.payload IS DISTINCT FROM jsonb_strip_nulls(jsonb_build_object('family_key','SUPPORT_LIFECYCLE','suspension_mode',NEW.suspension_mode,'prior_setting_id',NEW.supersedes_id))
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.scope_id AND s.scope_kind='TENANT')
       OR NEW.version_no<>coalesce(prev.version_no,0)+1 OR NEW.supersedes_id IS DISTINCT FROM prev.id
       OR NEW.effective_from<d.reviewed_at OR NEW.effective_from>clock_timestamp() OR NEW.effective_from<coalesce(prev.effective_from,'-infinity')
       -- applied while the review window the reviewers approved is still open (an approval is not a standing licence)
       OR NEW.effective_from > coalesce((SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=r.tenant_id AND b.request_id=r.id),'-infinity')
       -- bound to the applier's own allowed ConfigureSupportLifecycle decision at this tenant root
       OR NOT EXISTS (SELECT FROM iam.scope_decision x WHERE x.tenant_id=NEW.tenant_id AND x.id=NEW.authority_decision_id AND x.principal_id=NEW.actor_id
                        AND x.action_key='ConfigureSupportLifecycle' AND x.allowed AND x.scope_id=NEW.scope_id) THEN
        RAISE EXCEPTION 'a support lifecycle version requires its own approved, independently reviewed request extending the newest version' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_reviewed_support_lifecycle() FROM PUBLIC;
CREATE TRIGGER authority_barrier BEFORE INSERT ON sas.support_lifecycle_setting FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER reviewed_support_lifecycle BEFORE INSERT ON sas.support_lifecycle_setting FOR EACH ROW EXECUTE FUNCTION sas.require_reviewed_support_lifecycle();
CREATE TRIGGER preserve_support_lifecycle BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.support_lifecycle_setting
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- The mode in force for new grants: the newest version effective at the instant (none = not configured).
CREATE FUNCTION sas.support_lifecycle_at(p_tenant uuid, p_at timestamptz) RETURNS sas.support_lifecycle_setting
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT s FROM sas.support_lifecycle_setting s WHERE s.tenant_id=p_tenant AND s.effective_from<=p_at ORDER BY s.version_no DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION sas.support_lifecycle_at(uuid,timestamptz) FROM PUBLIC;

-- The native request writer (035 body) admits ConfigureSupportLifecycle with exactly its configuration payload at the tenant root.
CREATE OR REPLACE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle');
BEGIN
    IF NOT native AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='MONETARY') THEN
        RAISE EXCEPTION 'qualified native POL writer unavailable for this action' USING ERRCODE='55000';
    END IF;
    IF NEW.version<>1 OR NEW.state NOT IN ('SUBMITTED','PENDING') OR NEW.updated_at<>NEW.created_at OR NEW.created_at>clock_timestamp() THEN
        RAISE EXCEPTION 'a new request must be version 1, SUBMITTED/PENDING and not future-dated' USING ERRCODE='23514';
    END IF;
    IF NEW.action_key='RegisterRuleDefinition' THEN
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

-- Reviews of a configuration request get the same independence guard as the rule-lifecycle and monetary reviews (036 body; one action added).
CREATE OR REPLACE FUNCTION pol.require_ordinary_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; b pol.review_intent_binding%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle')
       AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=r.tenant_id AND k.action_key=r.action_key AND k.scope_id=r.scope_id AND k.subject_kind='MONETARY') THEN RETURN NEW; END IF;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=NEW.stage_assignment_id;
    SELECT * INTO b FROM pol.review_intent_binding WHERE tenant_id=NEW.tenant_id AND request_id=NEW.request_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    IF r.id IS NULL OR s.id IS NULL OR b.id IS NULL OR pv.id IS NULL OR s.request_id<>r.id OR s.state<>'PENDING' OR s.policy_version_id IS DISTINCT FROM NEW.policy_version_id
       OR NEW.reviewer_id=r.requested_by OR r.state NOT IN ('SUBMITTED','PENDING')
       OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at>=b.valid_until OR NEW.reviewed_at>clock_timestamp()
       OR NOT (pv.effective_from<=NEW.reviewed_at AND (pv.effective_to IS NULL OR pv.effective_to>NEW.reviewed_at))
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

-- 2. A support grant binds the mode in force when it is granted. Rows made before 042 carry neither and follow REVERSIBLE (disclosed).
ALTER TABLE sas.support_grant
    ADD COLUMN lifecycle_setting_id uuid,
    ADD COLUMN suspension_mode text CHECK (suspension_mode IN ('REVERSIBLE','TERMINAL')),
    ADD CONSTRAINT support_grant_lifecycle_pair CHECK ((lifecycle_setting_id IS NULL) = (suspension_mode IS NULL)),
    ADD CONSTRAINT support_grant_lifecycle_fk FOREIGN KEY (tenant_id, lifecycle_setting_id) REFERENCES sas.support_lifecycle_setting(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX support_grant_lifecycle_fk ON sas.support_grant (tenant_id, lifecycle_setting_id);

-- Every writer: a new grant names exactly the version in force at its creation, with that version's mode.
CREATE FUNCTION sas.require_support_grant_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE cur sas.support_lifecycle_setting;
BEGIN
    cur := sas.support_lifecycle_at(NEW.tenant_id, NEW.created_at);
    IF cur.id IS NULL OR NEW.lifecycle_setting_id IS DISTINCT FROM cur.id OR NEW.suspension_mode IS DISTINCT FROM cur.suspension_mode THEN
        RAISE EXCEPTION 'a support grant must bind the support lifecycle version in force when it is granted' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_support_grant_lifecycle() FROM PUBLIC;
CREATE TRIGGER support_grant_lifecycle BEFORE INSERT ON sas.support_grant FOR EACH ROW EXECUTE FUNCTION sas.require_support_grant_lifecycle();

-- 3. Revocation history (append-only; one row per grant = final).
CREATE TABLE sas.support_revocation (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    support_grant_id uuid NOT NULL,
    cause text NOT NULL CHECK (cause IN ('CONSENT_WITHDRAWN','SITE_CLOSED','SITE_PAUSED')),
    reason text CHECK (char_length(reason) BETWEEN 1 AND 4000),
    cause_event_id uuid,                         -- the org.site_lifecycle event for the SITE_* causes
    lifecycle_setting_id uuid,                   -- the TERMINAL support lifecycle version the paused grant was made under
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    revoked_at timestamptz NOT NULL CHECK (isfinite(revoked_at)),
    idempotency_key text CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, support_grant_id),
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((cause = 'CONSENT_WITHDRAWN') = (idempotency_key IS NOT NULL AND payload_hash IS NOT NULL AND reason IS NOT NULL)),
    CHECK ((cause = 'CONSENT_WITHDRAWN') = (cause_event_id IS NULL)),
    CHECK ((cause = 'SITE_PAUSED') = (lifecycle_setting_id IS NOT NULL)),
    FOREIGN KEY (tenant_id, support_grant_id) REFERENCES sas.support_grant(tenant_id, id) ON DELETE RESTRICT,
    -- cause_event_id is checked by trigger, not by FK: an FK onto org.site_lifecycle would turn its released TRUNCATE refusal (23514 from
    -- the history guard, pinned in the 038 receipt) into 0A000. Both tables are append-only, so the check cannot go stale.
    FOREIGN KEY (tenant_id, lifecycle_setting_id) REFERENCES sas.support_lifecycle_setting(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX support_revocation_setting_fk ON sas.support_revocation (tenant_id, lifecycle_setting_id);
CREATE INDEX support_revocation_decision_fk ON sas.support_revocation (tenant_id, authority_decision_id);
CREATE INDEX support_revocation_actor_fk ON sas.support_revocation (actor_id);

-- A revocation is never recorded before its grant existed; a SITE_* cause names the exact lifecycle event of the grant's own site; a
-- SITE_PAUSED revocation applies only to a grant made under the TERMINAL version it records.
CREATE FUNCTION sas.support_revocation_in_order() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=NEW.tenant_id AND g.id=NEW.support_grant_id AND g.created_at <= NEW.revoked_at) THEN
        RAISE EXCEPTION 'support_revocation_out_of_order' USING ERRCODE='23514';
    END IF;
    IF NEW.cause_event_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM org.site_lifecycle l JOIN iam.scope_registry r ON r.tenant_id=l.tenant_id AND r.scope_kind='SITE' AND r.site_id=l.site_id
          JOIN sas.support_grant g ON g.tenant_id=r.tenant_id AND g.scope_id=r.id
         WHERE l.tenant_id=NEW.tenant_id AND l.id=NEW.cause_event_id AND g.id=NEW.support_grant_id
           AND l.kind = CASE NEW.cause WHEN 'SITE_CLOSED' THEN 'CLOSE' WHEN 'SITE_PAUSED' THEN 'PAUSE' END) THEN
        RAISE EXCEPTION 'support_revocation_cause_mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.cause='SITE_PAUSED' AND NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=NEW.tenant_id AND g.id=NEW.support_grant_id
                                                 AND g.lifecycle_setting_id=NEW.lifecycle_setting_id AND g.suspension_mode='TERMINAL') THEN
        RAISE EXCEPTION 'support_revocation_cause_mismatch' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.support_revocation_in_order() FROM PUBLIC;
CREATE TRIGGER authority_barrier BEFORE INSERT ON sas.support_revocation FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER support_revocation_in_order BEFORE INSERT ON sas.support_revocation FOR EACH ROW EXECUTE FUNCTION sas.support_revocation_in_order();
CREATE TRIGGER preserve_support_revocation BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.support_revocation
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['sas.support_lifecycle_setting','sas.support_revocation'] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON %s TO c10_definer', t);
        EXECUTE format('CREATE POLICY c10_definer_select ON %s FOR SELECT TO c10_definer USING (true)', t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON %s FOR INSERT TO c10_definer WITH CHECK (true)', t);
    END LOOP;
END $$;

ALTER TABLE sas.support_access_audit DROP CONSTRAINT support_access_audit_reason_code_check,
    ADD CONSTRAINT support_access_audit_reason_code_check CHECK (reason_code IN
        ('ACTIVE_GRANT','EXPIRED','OUT_OF_SCOPE','SCOPE_NOT_CURRENT','TENANT_NOT_ACTIVE','GRANTER_AUTHORITY_ENDED','REVOKED','SITE_PAUSED'));

-- 4. Site lifecycle: terminal CLOSE.
ALTER TABLE org.site_lifecycle
    DROP CONSTRAINT site_lifecycle_kind_check,
    DROP CONSTRAINT site_lifecycle_check1,
    DROP CONSTRAINT site_lifecycle_check2,
    ADD CONSTRAINT site_lifecycle_kind_check CHECK (kind IN ('PAUSE','RESUME','CLOSE')),
    ADD CONSTRAINT site_lifecycle_parity CHECK (kind = 'CLOSE' OR ((seq % 2 = 1) = (kind = 'PAUSE'))),
    ADD CONSTRAINT site_lifecycle_shape CHECK (
        (kind='PAUSE' AND reason IS NOT NULL AND disposition_plan_id IS NOT NULL AND review_id IS NULL AND reconciliation_ids IS NULL)
     OR (kind IN ('RESUME','CLOSE') AND (reason IS NOT NULL) = (kind='CLOSE') AND disposition_plan_id IS NULL AND review_id IS NOT NULL
         AND cardinality(reconciliation_ids) BETWEEN 1 AND 1000 AND array_position(reconciliation_ids, NULL) IS NULL));
CREATE UNIQUE INDEX site_lifecycle_single_close ON org.site_lifecycle (tenant_id, site_id) WHERE kind = 'CLOSE';

CREATE OR REPLACE FUNCTION org.site_lifecycle_contiguous() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE last_seq integer; last_obs timestamptz; last_kind text; created timestamptz;
BEGIN
    SELECT s.created_at INTO created FROM org.site s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.site_id;
    SELECT l.seq, l.observed_at, l.kind INTO last_seq, last_obs, last_kind FROM org.site_lifecycle l
     WHERE l.tenant_id=NEW.tenant_id AND l.site_id=NEW.site_id ORDER BY l.seq DESC LIMIT 1;
    IF last_kind = 'CLOSE' THEN RAISE EXCEPTION 'site_closed_is_final' USING ERRCODE='23514'; END IF;
    IF NEW.seq <> coalesce(last_seq,0)+1 THEN RAISE EXCEPTION 'site_lifecycle_not_contiguous' USING ERRCODE='23514'; END IF;
    IF NEW.effective_at < coalesce(last_obs, created) THEN RAISE EXCEPTION 'site_lifecycle_out_of_order' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION org.site_state(p_tenant uuid, p_site uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE WHEN s.id IS NULL OR p_at < s.effective_from THEN NULL
                ELSE coalesce((SELECT CASE l.kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'CLOSE' THEN 'CLOSED' ELSE 'ACTIVE' END FROM org.site_lifecycle l
                                WHERE l.tenant_id=p_tenant AND l.site_id=p_site AND l.effective_at <= p_at ORDER BY l.seq DESC LIMIT 1), 'ACTIVE') END
    FROM (SELECT NULL) x LEFT JOIN org.site s ON s.tenant_id=p_tenant AND s.id=p_site
$$;

-- A closed site's SITE scope is final: it can be ended earlier but never re-extended, re-opened, re-started, replaced by a new SITE scope
-- or deleted by anyone (the
-- trigger also binds the database owner; only DDL that drops it could bypass it).
CREATE FUNCTION org.closed_site_scope_final() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF EXISTS (SELECT FROM org.site_lifecycle l WHERE l.tenant_id=NEW.tenant_id AND l.site_id=NEW.site_id AND l.kind='CLOSE') THEN
            RAISE EXCEPTION 'closed_site_scope_is_final' USING ERRCODE='23514'; END IF;
        RETURN NEW;
    END IF;
    IF EXISTS (SELECT FROM org.site_lifecycle l WHERE l.tenant_id=OLD.tenant_id AND l.site_id=OLD.site_id AND l.kind='CLOSE')
       AND (TG_OP = 'DELETE' OR NEW.valid_to IS NULL OR NEW.valid_from IS DISTINCT FROM OLD.valid_from
            OR (OLD.valid_to IS NOT NULL AND NEW.valid_to > OLD.valid_to)) THEN
        RAISE EXCEPTION 'closed_site_scope_is_final' USING ERRCODE='23514';
    END IF;
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION org.closed_site_scope_final() FROM PUBLIC;
CREATE TRIGGER closed_site_scope_final BEFORE UPDATE OF valid_from, valid_to OR DELETE ON iam.scope_registry
    FOR EACH ROW WHEN (OLD.scope_kind = 'SITE') EXECUTE FUNCTION org.closed_site_scope_final();
CREATE TRIGGER closed_site_scope_no_new BEFORE INSERT ON iam.scope_registry
    FOR EACH ROW WHEN (NEW.scope_kind = 'SITE') EXECUTE FUNCTION org.closed_site_scope_final();

-- The definer may END a SITE scope (valid_to only; tenant, entity and business scopes stay outside its reach).
GRANT UPDATE (valid_to) ON iam.scope_registry TO c10_definer;
CREATE POLICY c10_definer_end_site_scope ON iam.scope_registry FOR UPDATE TO c10_definer
    USING (scope_kind = 'SITE') WITH CHECK (scope_kind = 'SITE' AND valid_to IS NOT NULL);

-- 5. Internal: revoke the open (unexpired, unrevoked) support grants on one site's SITE scope for one lifecycle event. CLOSE ends every
-- one; PAUSE ends only those made under a TERMINAL version, recording that version.
CREATE FUNCTION api._revoke_site_support(p_tenant uuid, p_site uuid, p_cause text, p_event uuid, p_actor uuid, p_decision uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
    IF p_cause NOT IN ('SITE_CLOSED','SITE_PAUSED') THEN RAISE EXCEPTION 'support_revocation_cause_invalid' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,reason,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,revoked_at,idempotency_key,payload_hash)
    SELECT gen_random_uuid(), g.tenant_id, g.id, p_cause, NULL, p_event, CASE WHEN p_cause='SITE_PAUSED' THEN g.lifecycle_setting_id END,
           p_actor, p_decision, p_at, NULL, NULL
      FROM sas.support_grant g JOIN iam.scope_registry r ON r.tenant_id=g.tenant_id AND r.id=g.scope_id
     WHERE g.tenant_id=p_tenant AND r.scope_kind='SITE' AND r.site_id=p_site AND g.expires_at > p_at
       AND (p_cause='SITE_CLOSED' OR g.suspension_mode='TERMINAL')
       AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=g.tenant_id AND v.support_grant_id=g.id);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- 6. Site events (038 body; CLOSE added; PAUSE applies each open grant's bound mode).
CREATE OR REPLACE FUNCTION api._site_event(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_site uuid, p_kind text, p_effective timestamptz,
                                 p_reason text, p_plan uuid, p_review uuid, p_recon uuid[], p_expected_version integer, p_idempotency_key text, p_payload jsonb)
RETURNS TABLE (site_id uuid, state text, version integer, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64):=api._payload_hash(p_payload); prior org.site_lifecycle; cur integer; last_kind text; at timestamptz; r uuid;
        ev uuid:=gen_random_uuid(); bid uuid;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    -- PAUSE and CLOSE can end or withhold support: take the exclusive authority barrier FIRST, before any shared lock of this transaction,
    -- so in-flight support_access calls finish first and later ones see the result (no shared->exclusive upgrade, no deadlock).
    IF p_kind IN ('PAUSE','CLOSE') AND p_tenant IS NOT NULL THEN PERFORM pol.take_authority_barrier(p_tenant); END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, p_action);
    at := clock_timestamp();
    IF NOT EXISTS (SELECT FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site) THEN RAISE EXCEPTION 'site_not_in_tenant' USING ERRCODE='23503'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('org.site_lifecycle:'||p_tenant::text||':'||p_site::text, 0));
    SELECT * INTO prior FROM org.site_lifecycle l WHERE l.tenant_id=p_tenant AND l.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h OR prior.site_id <> p_site THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.site_id, CASE prior.kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'CLOSE' THEN 'CLOSED' ELSE 'ACTIVE' END, prior.seq, true;
        RETURN;
    END IF;
    SELECT l.seq, l.kind INTO cur, last_kind FROM org.site_lifecycle l WHERE l.tenant_id=p_tenant AND l.site_id=p_site ORDER BY l.seq DESC LIMIT 1;
    cur := coalesce(cur, 0);
    IF last_kind = 'CLOSE' THEN RAISE EXCEPTION 'site_state_does_not_allow_%', lower(p_kind) USING ERRCODE='23514'; END IF;
    -- A stale or missing version is a business conflict (23514), not a serialization failure a driver would retry.
    IF p_kind IN ('RESUME','CLOSE') AND p_expected_version IS NULL THEN RAISE EXCEPTION 'site_expected_version_required' USING ERRCODE='23514'; END IF;
    IF p_expected_version IS NOT NULL AND p_expected_version <> cur THEN RAISE EXCEPTION 'site_version_conflict' USING ERRCODE='23514'; END IF;
    IF p_kind IN ('PAUSE','RESUME') AND (p_kind='PAUSE') <> (cur % 2 = 0) THEN RAISE EXCEPTION 'site_state_does_not_allow_%', lower(p_kind) USING ERRCODE='23514'; END IF;
    PERFORM api._live_instant(p_effective, at);
    IF p_kind='PAUSE' THEN PERFORM api._tenant_artifact(p_tenant, p_plan);
    ELSE
        IF p_kind='CLOSE' AND (p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000) THEN RAISE EXCEPTION 'site_close_reason_required' USING ERRCODE='23514'; END IF;
        PERFORM api._tenant_artifact(p_tenant, p_review);
        IF p_recon IS NULL OR cardinality(p_recon)=0 THEN RAISE EXCEPTION 'site_reconciliation_required' USING ERRCODE='23514'; END IF;
        FOREACH r IN ARRAY p_recon LOOP PERFORM api._tenant_artifact(p_tenant, r); END LOOP;
    END IF;
    INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (ev,p_tenant,p_site,cur+1,p_kind,p_effective,p_reason,p_plan,p_review,p_recon,w.actor_id,w.authority_decision_id,at,p_idempotency_key,h);
    IF p_kind='CLOSE' THEN
        -- Same per-business lock as CreateSite and the scope guard; the SITE scope ends at the effective instant (never extended).
        SELECT s.business_id INTO bid FROM org.site s WHERE s.tenant_id=p_tenant AND s.id=p_site;
        PERFORM org.lock_business_scopes(p_tenant, bid);
        UPDATE iam.scope_registry sr SET valid_to = p_effective
         WHERE sr.tenant_id=p_tenant AND sr.scope_kind='SITE' AND sr.site_id=p_site AND (sr.valid_to IS NULL OR sr.valid_to > p_effective);
        PERFORM api._revoke_site_support(p_tenant, p_site, 'SITE_CLOSED', ev, w.actor_id, w.authority_decision_id, at);
    ELSIF p_kind='PAUSE' THEN
        PERFORM api._revoke_site_support(p_tenant, p_site, 'SITE_PAUSED', ev, w.actor_id, w.authority_decision_id, at);
    END IF;
    RETURN QUERY SELECT p_site, CASE p_kind WHEN 'PAUSE' THEN 'PAUSED' WHEN 'CLOSE' THEN 'CLOSED' ELSE 'ACTIVE' END, cur+1, false;
END $$;

CREATE FUNCTION api.close_site(p_subject text, p_tenant uuid, p_scope uuid, p_site uuid, p_effective_at timestamptz, p_reason text,
                               p_review uuid, p_reconciliation_ids uuid[], p_expected_version integer, p_idempotency_key text)
RETURNS TABLE (site_id uuid, state text, version integer, replayed boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
    SELECT * FROM api._site_event(p_subject,p_tenant,p_scope,'CloseSite',p_site,'CLOSE',p_effective_at,normalize(p_reason, NFC),NULL,p_review,p_reconciliation_ids,
        p_expected_version,p_idempotency_key,
        jsonb_build_object('action','CloseSite','site_id',p_site,'effective_at',api._instant(p_effective_at),'reason',normalize(p_reason, NFC),
                           'reconciliation_ids',to_jsonb(p_reconciliation_ids),'review_id',p_review,'expected_version',p_expected_version))
$$;

-- 7. RevokeSupport: explicit, immediate, final.
CREATE FUNCTION api.revoke_support(p_subject text, p_tenant uuid, p_scope uuid, p_support_grant uuid, p_reason text, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, revocation_id uuid, revoked_at timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); rs text; prior sas.support_revocation; rid uuid:=gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','RevokeSupport','tenant_id',p_tenant,'support_grant_id',p_support_grant,'reason',rs));
    -- Exclusive authority barrier FIRST: every support_access already holding the shared barrier finishes before this commits, and every
    -- later one waits for the commit and then sees the revocation (immediate; no window in which the revoked grant answers).
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'RevokeSupport');
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_revocation:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_revocation v WHERE v.tenant_id=p_tenant AND v.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.support_grant_id, prior.id, prior.revoked_at, true; RETURN;
    END IF;
    IF rs IS NULL OR char_length(rs) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'support_revocation_reason_required' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.id=p_support_grant) THEN
        RAISE EXCEPTION 'support_grant_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=p_tenant AND v.support_grant_id=p_support_grant) THEN
        RAISE EXCEPTION 'support_grant_already_revoked' USING ERRCODE='23514'; END IF;
    INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,reason,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,revoked_at,idempotency_key,payload_hash)
      VALUES (rid,p_tenant,p_support_grant,'CONSENT_WITHDRAWN',rs,NULL,NULL,w.actor_id,w.authority_decision_id,at,p_idempotency_key,h);
    RETURN QUERY SELECT p_support_grant, rid, at, false;
END $$;

-- 8. GrantSupport (038 body): refused until a support lifecycle mode is configured, and on a site that is not ACTIVE; binds the mode.
CREATE OR REPLACE FUNCTION api.grant_support(p_subject text, p_tenant uuid, p_scope uuid, p_support_principal uuid, p_support_scope uuid,
                                  p_expires_at timestamptz, p_consent_evidence uuid, p_idempotency_key text)
RETURNS TABLE (support_grant_id uuid, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior sas.support_grant; gid uuid:=gen_random_uuid(); at timestamptz; ag uuid; mode sas.support_lifecycle_setting; sc iam.scope_registry;
BEGIN
    PERFORM pol.require_read_committed();
    h := api._payload_hash(jsonb_build_object('action','GrantSupport','tenant_id',p_tenant,'support_principal_id',p_support_principal,
                                              'scope_id',p_support_scope,'expires_at',api._instant(p_expires_at),'consent_evidence_id',p_consent_evidence));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'GrantSupport');
    at := clock_timestamp();
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.support_grant:'||p_tenant::text||':'||coalesce(p_idempotency_key,''), 0));
    SELECT * INTO prior FROM sas.support_grant g WHERE g.tenant_id=p_tenant AND g.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.granted_by <> w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.id, true; RETURN;
    END IF;
    IF p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= at OR p_expires_at > at + interval '72 hours' THEN
        RAISE EXCEPTION 'support_expiry_outside_policy' USING ERRCODE='23514'; END IF;
    IF p_support_principal = w.actor_id THEN RAISE EXCEPTION 'support_self_grant' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM iam.principal p WHERE p.id=p_support_principal AND p.state='ACTIVE') THEN
        RAISE EXCEPTION 'support_principal_not_active' USING ERRCODE='23503'; END IF;
    IF NOT api._support_scope_current(p_tenant, p_support_scope) THEN
        RAISE EXCEPTION 'support_scope_not_current_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_support_scope;
    IF sc.scope_kind='SITE' AND org.site_state(p_tenant, sc.site_id, at) IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'support_site_not_active' USING ERRCODE='23514'; END IF;
    PERFORM api._tenant_artifact(p_tenant, p_consent_evidence);
    -- D1 has no default: without a configured support lifecycle mode no support grant can be made
    -- (judged after the input checks, so every earlier refusal keeps its 038 code).
    mode := sas.support_lifecycle_at(p_tenant, at);
    IF mode.id IS NULL THEN RAISE EXCEPTION 'support_lifecycle_not_configured' USING ERRCODE='23514'; END IF;
    -- The exact authority grant this decision rests on (the most recent current one if the granter holds several).
    SELECT g.id INTO ag FROM iam.current_root_membership(p_subject, p_tenant, p_scope) m
      JOIN iam.authority_grant g ON g.tenant_id=p_tenant AND g.membership_id=m.membership_id
     WHERE g.scope_id=p_scope AND g.action_key='GrantSupport' AND g.effect='ALLOW' AND g.parent_grant_id IS NULL AND g.amount_cap IS NULL
       AND g.revoked_at IS NULL AND g.valid_from <= statement_timestamp() AND (g.valid_to IS NULL OR statement_timestamp() < g.valid_to)
     ORDER BY g.valid_from DESC, g.id LIMIT 1;
    IF ag IS NULL OR NOT api._support_granter_current(p_tenant, w.actor_id, ag, p_scope) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,granter_authority_grant_id,authority_decision_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
      VALUES (gid,p_tenant,1,at,at,p_support_principal,p_support_scope,p_consent_evidence,p_expires_at,'ACTIVE',w.actor_id,ag,w.authority_decision_id,p_idempotency_key,h,mode.id,mode.suspension_mode);
    RETURN QUERY SELECT gid, false;
END $$;

-- 9. support_access (040 body): a revoked grant never answers (REVOKED is audited when only revoked unexpired grants remain), a PAUSED site
-- never answers (SITE_PAUSED), and the instant is read again after the shared barrier (judged after any wait behind a revocation).
CREATE OR REPLACE FUNCTION api.support_access(p_subject text, p_tenant uuid, p_scope uuid, p_purpose text)
 RETURNS TABLE(allowed boolean, support_grant_id uuid, audit_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE pid uuid; sc uuid; gr sas.support_grant; first_id uuid; revoked_id uuid; allowed_id uuid; code text; groot uuid; site uuid;
        aid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_purpose IS NULL OR char_length(p_purpose) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'support_purpose_required' USING ERRCODE='23514'; END IF;
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.authority_barrier_shared(p_tenant);
    at := clock_timestamp();
    SELECT p.id INTO pid FROM iam.principal p WHERE p.auth_subject=p_subject AND p.state='ACTIVE';
    IF pid IS NULL OR NOT EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.support_principal_id=pid) THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    SELECT r.id, CASE WHEN r.scope_kind='SITE' THEN r.site_id END INTO sc, site FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    SELECT x.id INTO first_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
       AND x.state='ACTIVE' AND x.expires_at > at
       AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
     ORDER BY x.expires_at DESC, x.id LIMIT 1;
    IF first_id IS NULL THEN
        SELECT x.id INTO revoked_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
           AND x.expires_at > at AND EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
         ORDER BY x.expires_at DESC, x.id LIMIT 1;
        code := CASE WHEN revoked_id IS NOT NULL THEN 'REVOKED'
                     WHEN EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid) THEN 'EXPIRED'
                     ELSE 'OUT_OF_SCOPE' END;
    ELSIF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN code := 'TENANT_NOT_ACTIVE';
    ELSIF NOT api._support_scope_current(p_tenant, sc) THEN code := 'SCOPE_NOT_CURRENT';
    ELSIF site IS NOT NULL AND org.site_state(p_tenant, site, at) IS DISTINCT FROM 'ACTIVE' THEN code := 'SITE_PAUSED';
    ELSE
        code := 'GRANTER_AUTHORITY_ENDED';
        FOR gr IN SELECT x.* FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
                     AND x.state='ACTIVE' AND x.expires_at > at
                     AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=x.tenant_id AND v.support_grant_id=x.id)
                   ORDER BY x.expires_at DESC, x.id LOOP
            SELECT d.scope_id INTO groot FROM iam.scope_decision d WHERE d.tenant_id=gr.tenant_id AND d.id=gr.authority_decision_id;
            IF groot IS NOT NULL AND api._support_granter_current(p_tenant, gr.granted_by, gr.granter_authority_grant_id, groot) THEN
                code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
            END IF;
        END LOOP;
    END IF;
    INSERT INTO sas.support_access_audit (id,tenant_id,scope_id,support_principal_id,support_grant_id,purpose,allowed,reason_code,observed_at)
      VALUES (aid,p_tenant,sc,pid,coalesce(allowed_id, first_id, revoked_id),p_purpose,code='ACTIVE_GRANT',code,at);
    RETURN QUERY SELECT code='ACTIVE_GRANT', allowed_id, aid;
END $$;

-- 10. The SUPPORT_LIFECYCLE configuration writers and reader.
-- Request: the verified subject with current ConfigureSupportLifecycle authority at the tenant root asks for one mode. The review route is
-- the policy in force at that scope (never a genesis route) and its quorum is derived from that policy (M041); a stated quorum must equal it.
CREATE FUNCTION api.request_support_lifecycle(p_subject text, p_tenant uuid, p_scope uuid, p_mode text, p_valid_until timestamptz, p_required integer)
RETURNS TABLE (request_id uuid, stage_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE rt record; cur sas.support_lifecycle_setting; q integer; payload jsonb;
BEGIN
    PERFORM api._prove(p_subject,p_tenant,p_scope,'ConfigureSupportLifecycle');   -- actor first: nothing is disclosed to a caller without authority
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope AND r.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'support_lifecycle_scope_not_tenant_root' USING ERRCODE='23514'; END IF;
    IF p_mode IS NULL OR p_mode NOT IN ('REVERSIBLE','TERMINAL') THEN RAISE EXCEPTION 'support_lifecycle_mode_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO cur FROM sas.support_lifecycle_setting s WHERE s.tenant_id=p_tenant ORDER BY s.version_no DESC LIMIT 1;
    IF cur.suspension_mode = p_mode THEN RAISE EXCEPTION 'support_lifecycle_unchanged' USING ERRCODE='23514'; END IF;
    payload := jsonb_strip_nulls(jsonb_build_object('family_key','SUPPORT_LIFECYCLE','suspension_mode',p_mode,'prior_setting_id',cur.id));
    SELECT * INTO rt FROM pol.review_route(p_tenant,p_scope,api._payload_hash(payload)::text,clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), p_required);
    RETURN QUERY SELECT * FROM api._open_request(p_subject,p_tenant,p_scope,'ConfigureSupportLifecycle',payload,p_valid_until,q,rt.policy_version_id,NULL::uuid,rt.route_digest);
END $$;

-- Apply: only the request's own requester, with current authority, after independent approval, before the review window the reviewers
-- approved closes (an old approval is not a standing licence), while the prior setting it names is still the newest one (a stale
-- approval never overwrites a newer configuration). The exclusive barrier orders it against every GrantSupport.
CREATE FUNCTION api.apply_support_lifecycle(p_subject text, p_tenant uuid, p_scope uuid, p_request uuid)
RETURNS TABLE (setting_id uuid, version_no integer, suspension_mode text, effective_from timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; r pol.action_request; d pol.review_decision; cur sas.support_lifecycle_setting; sid uuid:=gen_random_uuid(); at timestamptz;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,'ConfigureSupportLifecycle');
    at := clock_timestamp();
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND OR r.action_key<>'ConfigureSupportLifecycle' OR r.scope_id<>p_scope OR r.state<>'APPROVED' THEN
        RAISE EXCEPTION 'review_request_unknown' USING ERRCODE='23514'; END IF;
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT FROM sas.support_lifecycle_setting s WHERE s.tenant_id=p_tenant AND s.request_id=r.id) THEN
        RAISE EXCEPTION 'support_lifecycle_request_used' USING ERRCODE='23514'; END IF;
    SELECT * INTO cur FROM sas.support_lifecycle_setting s WHERE s.tenant_id=p_tenant ORDER BY s.version_no DESC LIMIT 1;
    IF (r.payload->>'prior_setting_id') IS DISTINCT FROM cur.id::text THEN RAISE EXCEPTION 'support_lifecycle_stale' USING ERRCODE='23514'; END IF;
    IF at > coalesce((SELECT b.valid_until FROM pol.review_intent_binding b WHERE b.tenant_id=p_tenant AND b.request_id=r.id),'-infinity') THEN
        RAISE EXCEPTION 'support_lifecycle_review_window_closed' USING ERRCODE='23514'; END IF;
    SELECT * INTO d FROM pol.review_decision x WHERE x.tenant_id=p_tenant AND x.request_id=r.id AND x.decision='APPROVE' ORDER BY x.reviewed_at DESC, x.version DESC LIMIT 1;
    INSERT INTO sas.support_lifecycle_setting (id,tenant_id,scope_id,version_no,suspension_mode,supersedes_id,request_id,approval_id,actor_id,authority_decision_id,effective_from)
      VALUES (sid,p_tenant,p_scope,coalesce(cur.version_no,0)+1,r.payload->>'suspension_mode',cur.id,r.id,d.id,w.actor_id,w.authority_decision_id,at);
    RETURN QUERY SELECT sid, coalesce(cur.version_no,0)+1, r.payload->>'suspension_mode', at;
END $$;

-- Read: the configured versions (newest last) and the configuration requests not yet applied, for a caller holding
-- ConfigureSupportLifecycle, ReviewAction or any approval-settings authority at that scope. Nothing for anyone else.
CREATE FUNCTION api.support_lifecycle(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, version_no integer, suspension_mode text, state text, at timestamptz, requested_by uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ok boolean:=false; a text;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    FOREACH a IN ARRAY ARRAY['ConfigureSupportLifecycle','ReviewAction'] LOOP
        BEGIN PERFORM api._prove(p_subject,p_tenant,p_scope,a); ok:=true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN PERFORM api._any_settings(p_subject,p_tenant,p_scope); END IF;
    RETURN QUERY
      SELECT 'SETTING'::text, s.id, s.version_no, s.suspension_mode, 'EFFECTIVE'::text, s.effective_from, s.actor_id
        FROM sas.support_lifecycle_setting s WHERE s.tenant_id=p_tenant AND s.scope_id=p_scope
      UNION ALL
      SELECT 'REQUEST'::text, r.id, NULL::integer, r.payload->>'suspension_mode', r.state, r.created_at, r.requested_by
        FROM pol.action_request r WHERE r.tenant_id=p_tenant AND r.scope_id=p_scope AND r.action_key='ConfigureSupportLifecycle'
         AND NOT EXISTS (SELECT FROM sas.support_lifecycle_setting s WHERE s.tenant_id=r.tenant_id AND s.request_id=r.id)
      ORDER BY 1 DESC, 3, 6;
END $$;

-- 10b. settings_capabilities (037 body): the caller's own capabilities also list ConfigureSupportLifecycle, so the settings UI shows the
-- support lifecycle request and apply controls only to a caller who holds it. Display only: every write re-authorizes in the database.
CREATE OR REPLACE FUNCTION api.settings_capabilities(p_subject text, p_tenant uuid, p_scope uuid) RETURNS TABLE (action_key text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._any_settings(p_subject,p_tenant,p_scope);
    RETURN QUERY SELECT a FROM unnest(ARRAY['approval_settings.read','approval_settings.propose','approval_settings.withdraw','approval_settings.publish',
        'approval_settings.adopt','approval_settings.register_action','approval_settings.revoke','approval_settings.resume',
        'RegisterRuleDefinition','PublishPolicy','ReviewAction','ConfigureSupportLifecycle']) AS a
      WHERE iam.root_grant_fact(p_subject,p_tenant,p_scope,a)='ROOT_ALLOW_FACT' ORDER BY a;
END $$;

-- 11. Ownership and grants (the replaced functions keep their ACLs; the new ones get exactly theirs).
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_revoke_site_support','_site_event','close_site','revoke_support','grant_support','support_access',
                               'request_support_lifecycle','apply_support_lifecycle','support_lifecycle') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION org.site_state(uuid,uuid,timestamptz) TO c10_definer;
GRANT EXECUTE ON FUNCTION sas.support_lifecycle_at(uuid,timestamptz) TO c10_definer;
GRANT EXECUTE ON FUNCTION sas.require_reviewed_support_lifecycle(), sas.require_support_grant_lifecycle(), sas.support_revocation_in_order(),
    org.closed_site_scope_final() TO c10_definer;
