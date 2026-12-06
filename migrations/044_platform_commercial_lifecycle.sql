-- 044 Platform commercial lifecycle (B02 M044; CHILD-M043-044-IMPL, 2026-12-06).
-- Sources: 02_COMMAND_DESIGN_CANDIDATE.json /commands/274 PublishPlatformPlan, /275 TransitionPlatformSubscription, /276 IssuePlatformInvoice,
-- /277 RecordPlatformSettlement, /283 TransitionActivationLane, /99 ProvisionTenant (INDEPENDENT branch); tables[373,374,377..381,384,368].
-- Owner decisions recorded 2026-12-06:
--   B-1  TransitionActivationLane gets a SYNTHETIC-ONLY producer: it writes a lane revision only in a database armed with the M039 isolation
--        marker, by a platform actor whose grant is classified under that live marker, on an independent synthetic review. Without the marker
--        it refuses (fails closed). A lane row written this way counts only while its marker is live, so a restored copy is inert.
--   B-8/B-9  paid, manual and provider settlement stay refused: every such branch ends in an exact, named 55000 refusal. No positive path.
--   B-13 the INDEPENDENT ProvisionTenant branch is a database writer here (api.provision_independent_tenant); src/provision-tenant.ts is unchanged.
--   D-04 the FREE-plan invoice document (NO_PAYABLE or ZERO_INFORMATIONAL) is chosen per plan version; NO default: unset is refused.
-- Review of 5e81da8 (Lead decisions, same date):
--   * every 044 platform writer and reviewer needs a grant classified under THIS database's live synthetic marker (api._platform_authority);
--     an operational root/grant fails closed with the uniform 'platform_authority_not_current'.
--   * platform reviews have a bounded validity (valid_until <= 24 h) and are re-checked at consumption (expiry; reviewer still current).
--   * SUSPEND and CANCEL end the current term AND void every already made renewal (term -> CANCELLED, PLAN entitlements -> VOID);
--     RESUME_FREE restores exactly the suspended span; RENEW_FREE keeps the plan version (another plan is B-14) and does not switch the
--     subscription row before the renewal starts; state at an instant is the covering row recorded last.
--   * subscription writers that create or extend access, and PLAN eligibility, need the live synthetic marker (a restored copy is inert).
--   * C-275: one live (ACTIVE/SUSPENDED) term per tenant at any instant (exclusion + named refusal).
--   * platform-owner renewal branch for a SUSPENDED tenant (M045 resume deadlock): api.renew_platform_subscription; tenant state untouched.
-- Second review of 44f1ab4 (Lead decisions, same date):
--   * after its span ends a subscription stays CANCELLED or SUSPENDED (state at an instant with no covering row is the last recorded row's
--     state; EXPIRED only when that row is an ended ACTIVE term). The platform renewal never reactivates a CANCELLED or SUSPENDED subscription.
--   * a lane review binds the expected current revision of the lane's synthetic policy (a stale review is refused; a reviewer may approve the
--     same lane and state again at a later revision).
--   * 023's entitlement uniqueness no longer counts VOID rows (same name, now a partial unique index), like the 025 exclusion above.
--   * named refusals for a cut-over at or before the current term's start; the renewal replay returns the subscription's current state.
-- Kept floors: owned tenants never subscribe; a FREE plan has price exactly 0; a paid candidate never activates; held capabilities are never
-- entitled; plan entitlements exist only as effects of a recorded transition; history is append-only.

DO $$ BEGIN
    IF to_regprocedure('api._consume_effect_approval(text,uuid,uuid,text,uuid,uuid,text)') IS NULL OR to_regprocedure('foundation.live_synthetic_marker()') IS NULL THEN
        RAISE EXCEPTION '044 requires 039 and 043' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- 1. platform actor and the generic independent platform review
-- This database's live synthetic marker for plpgsql bodies that run as c10_definer. The body is pre-parsed (BEGIN ATOMIC), so the definer needs
-- no USAGE on schema foundation: it gets the marker value only, exactly as 039's own policies and sas.trust_row_usable do.
CREATE FUNCTION sas.live_synthetic_marker() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT foundation.live_synthetic_marker();
END;
REVOKE ALL ON FUNCTION sas.live_synthetic_marker() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.live_synthetic_marker() TO c10_definer;
-- A grant classified under THIS database's live synthetic marker (never an operational grant, never a dead marker's grant).
CREATE FUNCTION sas.grant_is_live_synthetic(p_grant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT FROM sas.trust_isolation_class c WHERE c.record_id=p_grant AND c.record_kind='GRANT'
                   AND c.isolation_marker_id IS NOT NULL AND c.isolation_marker_id=foundation.live_synthetic_marker());
END;
REVOKE ALL ON FUNCTION sas.grant_is_live_synthetic(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.grant_is_live_synthetic(uuid) TO c10_definer;

-- The platform authority of one auth subject for one capability: one row, or none. Everything 016/039 require (one current grant under the
-- current, usable root head; root and witness active; the actor is neither of them) AND (Lead decision, review must-fix 2) the grant is
-- classified under THIS database's live synthetic marker. An operational (unmarked) root or grant never admits a 044 platform writer or
-- reviewer, in an armed or an unarmed database; a dead marker (a restored copy) admits nobody.
CREATE FUNCTION api._platform_authority(p_auth_subject text, p_capability text) RETURNS TABLE (actor_id uuid, grant_id uuid, root_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ev jsonb; head jsonb; r sas.platform_root_trust_record; g uuid;
BEGIN
    ev := sas.provisioning_authority_evidence(p_auth_subject, p_capability);
    IF ev IS NULL OR jsonb_array_length(ev->'grants')<>1 OR jsonb_array_length(ev->'history')<1 THEN RETURN; END IF;
    head := ev->'history'->(jsonb_array_length(ev->'history')-1);
    SELECT * INTO r FROM sas.platform_root_trust_record x WHERE x.id=(head->'record'->>'id')::uuid;
    IF NOT FOUND OR r.event_kind='REVOKE' OR NOT (head->>'root_active')::boolean OR NOT (head->>'witness_active')::boolean
       OR (r.valid_until IS NOT NULL AND r.valid_until<=statement_timestamp())
       OR (ev->>'actor_id')::uuid IN (r.root_principal_id, r.independent_witness_principal_id) THEN RETURN; END IF;
    g := (ev->'grants'->0->'record'->>'id')::uuid;
    IF NOT sas.grant_is_live_synthetic(g) THEN RETURN; END IF;
    RETURN QUERY SELECT (ev->>'actor_id')::uuid, g, r.id;
END $$;
-- Every 044 platform writer and reviewer: the verified subject, then its live synthetic platform authority; else the uniform refusal.
CREATE FUNCTION api._platform_actor(p_subject text, p_capability text) RETURNS TABLE (actor_id uuid, grant_id uuid, root_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    RETURN QUERY SELECT * FROM api._platform_authority(p_subject, p_capability);
    IF NOT FOUND THEN RAISE EXCEPTION 'platform_authority_not_current' USING ERRCODE='42501'; END IF;
END $$;

-- One independent platform review of one exact request digest (PROVISIONAL B-6 store; /274 "approved plan proposal", /283, /99, and the
-- platform renewal branch). A review is valid for a bounded time (valid_until, at most 24 hours after it is recorded).
CREATE TABLE sas.platform_command_review (
    id uuid PRIMARY KEY,
    action_key text NOT NULL CHECK (action_key IN ('PublishPlatformPlan','TransitionActivationLane','ProvisionTenant','RenewPlatformSubscription')),
    request_digest char(64) NOT NULL CHECK (request_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    reviewer_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    decision text NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
    reviewed_at timestamptz NOT NULL CHECK (isfinite(reviewed_at)),
    valid_until timestamptz NOT NULL CHECK (isfinite(valid_until) AND valid_until>reviewed_at AND valid_until<=reviewed_at+interval '24 hours'),
    UNIQUE (action_key,request_digest,reviewer_id)
);
CREATE INDEX platform_command_review_grant ON sas.platform_command_review(platform_grant_id);
CREATE INDEX platform_command_review_reviewer ON sas.platform_command_review(reviewer_id);

CREATE FUNCTION api._platform_review_capability(p_action text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT CASE p_action WHEN 'PublishPlatformPlan' THEN 'ReviewPlatformPlan' WHEN 'TransitionActivationLane' THEN 'ReviewActivationLane'
                         WHEN 'ProvisionTenant' THEN 'ReviewTenantProvisioning' WHEN 'RenewPlatformSubscription' THEN 'ReviewPlatformSubscription' END
$$;

CREATE FUNCTION api.review_platform_command(p_subject text, p_action text, p_request_digest text, p_decision text, p_reason text, p_valid_until timestamptz)
RETURNS TABLE (review_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; rid uuid:=gen_random_uuid(); cap text; at timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    cap := api._platform_review_capability(p_action);
    at := clock_timestamp();
    IF cap IS NULL OR p_request_digest IS NULL OR p_request_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT')
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000
       OR p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=at OR p_valid_until>at+interval '24 hours' THEN
        RAISE EXCEPTION 'platform_review_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, cap);
    INSERT INTO sas.platform_command_review VALUES (rid,p_action,p_request_digest,a.actor_id,a.grant_id,p_decision,p_reason,at,p_valid_until);
    RETURN QUERY SELECT rid;
END $$;
-- An APPROVE of exactly this action and digest by someone other than the executing actor.
CREATE FUNCTION sas.independent_platform_approval(p_review uuid, p_action text, p_digest text, p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT FROM sas.platform_command_review r WHERE r.id=p_review AND r.action_key=p_action AND r.decision='APPROVE'
                   AND r.request_digest=p_digest AND r.reviewer_id<>p_actor);
END;
REVOKE ALL ON FUNCTION sas.independent_platform_approval(uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.independent_platform_approval(uuid,text,text,uuid) TO c10_definer;
-- At consumption: the independent approval of this exact request (else the writer's own named refusal), still inside its validity, by a
-- reviewer whose live synthetic platform authority (the same grant it reviewed under) is still current now.
CREATE FUNCTION api._require_platform_review(p_review uuid, p_action text, p_digest text, p_actor uuid, p_refusal text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE r sas.platform_command_review; subj text;
BEGIN
    IF NOT sas.independent_platform_approval(p_review, p_action, p_digest, p_actor) THEN RAISE EXCEPTION '%', p_refusal USING ERRCODE='42501'; END IF;
    SELECT * INTO r FROM sas.platform_command_review x WHERE x.id=p_review;
    IF r.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'platform_review_expired' USING ERRCODE='42501'; END IF;
    SELECT p.auth_subject INTO subj FROM iam.principal p WHERE p.id=r.reviewer_id;
    IF NOT EXISTS (SELECT FROM api._platform_authority(subj, api._platform_review_capability(p_action)) x
                   WHERE x.actor_id=r.reviewer_id AND x.grant_id=r.platform_grant_id) THEN
        RAISE EXCEPTION 'platform_review_reviewer_not_current' USING ERRCODE='42501'; END IF;
END $$;

-- ---------------------------------------------------------------- 2. TransitionActivationLane (/283): synthetic-only producer (B-1)
CREATE TABLE sas.synthetic_lane_transition (
    lane_policy_version_id uuid PRIMARY KEY REFERENCES sas.activation_policy_version(id) ON DELETE RESTRICT,
    marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    review_id uuid NOT NULL UNIQUE REFERENCES sas.platform_command_review(id) ON DELETE RESTRICT,
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at))
);
CREATE INDEX synthetic_lane_transition_marker ON sas.synthetic_lane_transition(marker_id);
CREATE INDEX synthetic_lane_transition_actor ON sas.synthetic_lane_transition(actor_id);
CREATE INDEX synthetic_lane_transition_grant ON sas.synthetic_lane_transition(platform_grant_id);

-- A lane is ON at an instant only if its newest revision effective then is ACTIVE and either bound to the registered platform review basis
-- (020; no producer exists for it) or written by the synthetic producer under THIS database's live marker. No GUC, flag or tenant setting.
CREATE FUNCTION sas.activation_lane_active(p_lane text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT FROM sas.activation_policy_version v
      WHERE v.lane_key=p_lane AND v.state='ACTIVE' AND v.effective_from<=p_at AND (v.effective_to IS NULL OR p_at<v.effective_to)
        AND ((v.registered_scope_id IS NOT NULL AND v.platform_review_id IS NOT NULL)
             OR EXISTS (SELECT FROM sas.synthetic_lane_transition s WHERE s.lane_policy_version_id=v.id AND s.marker_id=foundation.live_synthetic_marker()))
        AND NOT EXISTS (SELECT FROM sas.activation_policy_version x WHERE x.policy_key=v.policy_key AND x.revision>v.revision AND x.effective_from<=p_at));
END;
REVOKE ALL ON FUNCTION sas.activation_lane_active(text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.activation_lane_active(text,timestamptz) TO c10_definer;

-- 020's statement hold now admits exactly one writer: the restricted definer (only api.* functions run as it) in an armed database.
-- Every other role, and the definer in an unarmed database, keeps the 020 refusal word for word.
CREATE OR REPLACE FUNCTION sas.hold_lane_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user='c10_definer' AND sas.live_synthetic_marker() IS NOT NULL THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'TransitionActivationLane has no admitted executable producer' USING ERRCODE='55000';
END $$;
-- Commit-time: a lane revision without the registered basis must be a recorded synthetic transition.
CREATE FUNCTION sas.require_synthetic_lane_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.platform_review_id IS NULL AND NOT EXISTS (SELECT FROM sas.synthetic_lane_transition s WHERE s.lane_policy_version_id=NEW.id) THEN
        RAISE EXCEPTION 'lane revision is neither registered nor a recorded synthetic transition' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.require_synthetic_lane_basis() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER lane_requires_basis AFTER INSERT ON sas.activation_policy_version
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sas.require_synthetic_lane_basis();

-- The reviewed request binds the revision it transitions FROM (0 before the first): an approval is for one step of the lane's history, so an
-- old approval cannot be replayed after a later revision, and the same reviewer can approve the same (lane, state) again at a new revision.
CREATE FUNCTION api._lane_request_digest(p_lane text, p_state text, p_expected_revision bigint) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','TransitionActivationLane','lane_key',p_lane,'state',p_state,'producer','SYNTHETIC/B-1',
        'expected_revision',p_expected_revision))
$$;

CREATE FUNCTION api.transition_activation_lane(p_subject text, p_lane text, p_state text, p_expected_revision bigint, p_review_id uuid, p_idempotency_key text)
RETURNS TABLE (lane_policy_version_id uuid, lane_key text, state text, revision bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE mk uuid; a record; h char(64); prior sas.synthetic_lane_transition; at timestamptz; rev bigint; vid uuid:=gen_random_uuid(); v sas.activation_policy_version;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'TransitionActivationLane has no admitted executable producer' USING ERRCODE='55000'; END IF;
    IF p_lane IS NULL OR p_lane NOT IN ('INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PROVIDER') THEN
        RAISE EXCEPTION 'HELD: no synthetic producer for this lane' USING ERRCODE='55000'; END IF;
    IF p_state IS NULL OR p_state NOT IN ('DISABLED','ACTIVE','SUSPENDED') OR p_review_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'lane_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'TransitionActivationLane');
    h := api._lane_request_digest(p_lane, p_state, p_expected_revision);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.activation_policy_version:'||p_lane, 0));
    SELECT * INTO prior FROM sas.synthetic_lane_transition x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO v FROM sas.activation_policy_version x WHERE x.id=prior.lane_policy_version_id;
        RETURN QUERY SELECT v.id, v.lane_key, v.state, v.revision, true; RETURN;
    END IF;
    SELECT coalesce(max(x.revision),0) INTO rev FROM sas.activation_policy_version x WHERE x.policy_key='synthetic:'||p_lane;
    IF rev<>p_expected_revision THEN RAISE EXCEPTION 'stale_expected_revision' USING ERRCODE='40001'; END IF;
    PERFORM api._require_platform_review(p_review_id,'TransitionActivationLane',h,a.actor_id,'lane_review_not_independent_synthetic_approval');
    IF EXISTS (SELECT FROM sas.synthetic_lane_transition x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'lane_review_already_consumed' USING ERRCODE='23505'; END IF;
    at := clock_timestamp();
    rev := rev+1;
    INSERT INTO sas.activation_policy_version (id,policy_key,revision,lane_key,state,effective_from,effective_to,review_id,release_manifest_hash,scope_ref,registered_scope_id,platform_review_id,migration_version)
      VALUES (vid,'synthetic:'||p_lane,rev,p_lane,p_state,at,NULL,p_review_id,h,NULL,NULL,NULL,NULL);
    INSERT INTO sas.synthetic_lane_transition VALUES (vid,mk,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h,at);
    SET CONSTRAINTS sas.lane_requires_basis IMMEDIATE; SET CONSTRAINTS sas.lane_requires_basis DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT vid, p_lane, p_state, rev, false;
END $$;

-- ---------------------------------------------------------------- 3. INDEPENDENT ProvisionTenant branch (/99, B-13)
-- The 025 OWNED_EMPIRE rules are kept unchanged for OWNED_EMPIRE rows (same trigger names, now scoped by WHEN). An INDEPENDENT row is
-- written only by the restricted definer (api.provision_independent_tenant), only while INDEPENDENT_ONBOARDING is ON, and commits only
-- with its provisioning record. Every other writer keeps the 025 refusal word for word.
CREATE TABLE sas.independent_provisioning (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    class_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    review_id uuid NOT NULL UNIQUE REFERENCES sas.platform_command_review(id) ON DELETE RESTRICT,
    consent_evidence_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id), UNIQUE (tenant_id,class_id),
    FOREIGN KEY (tenant_id,class_id) REFERENCES sas.tenant_class_history(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,consent_evidence_id) REFERENCES ops.evidence_artifact(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX independent_provisioning_actor ON sas.independent_provisioning(actor_id);
CREATE INDEX independent_provisioning_grant ON sas.independent_provisioning(platform_grant_id);
CREATE INDEX independent_provisioning_consent ON sas.independent_provisioning(tenant_id,consent_evidence_id);
CREATE INDEX independent_provisioning_occurrence ON sas.independent_provisioning(tenant_id,occurrence_id);

-- 022's class_native_review_fk bound EVERY class row to a same-tenant pol.review_decision. An INDEPENDENT row is approved by a platform review
-- (sas.platform_command_review), not a tenant review, so the link is split by class with two generated columns. The 022 constraint keeps its
-- name and target for every non-INDEPENDENT row; an INDEPENDENT row must name an existing platform review. review_id itself is unchanged.
ALTER TABLE sas.tenant_class_history
    ADD COLUMN tenant_review_id uuid GENERATED ALWAYS AS (CASE WHEN tenant_class IS DISTINCT FROM 'INDEPENDENT' THEN review_id END) STORED,
    ADD COLUMN platform_review_id uuid GENERATED ALWAYS AS (CASE WHEN tenant_class='INDEPENDENT' THEN review_id END) STORED;
ALTER TABLE sas.tenant_class_history DROP CONSTRAINT class_native_review_fk;
ALTER TABLE sas.tenant_class_history ADD CONSTRAINT class_native_review_fk
    FOREIGN KEY (tenant_id,tenant_review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT;
ALTER TABLE sas.tenant_class_history ADD CONSTRAINT class_platform_review_fk
    FOREIGN KEY (platform_review_id) REFERENCES sas.platform_command_review(id) ON DELETE RESTRICT;
ALTER TABLE sas.tenant_class_history ADD CONSTRAINT class_review_link_complete
    CHECK (num_nonnulls(tenant_review_id,platform_review_id)=1);
CREATE INDEX tenant_class_platform_review ON sas.tenant_class_history(platform_review_id);
DROP TRIGGER native_owned_classification ON sas.tenant_class_history;
CREATE TRIGGER native_owned_classification BEFORE INSERT ON sas.tenant_class_history
    FOR EACH ROW WHEN (NEW.tenant_class IS DISTINCT FROM 'INDEPENDENT') EXECUTE FUNCTION sas.require_native_owned_classification();
DROP TRIGGER class_requires_completion ON sas.tenant_class_history;
CREATE CONSTRAINT TRIGGER class_requires_completion AFTER INSERT ON sas.tenant_class_history
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.tenant_class IS DISTINCT FROM 'INDEPENDENT') EXECUTE FUNCTION sas.require_class_completion();
CREATE FUNCTION sas.require_independent_classification() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user<>'c10_definer' THEN RAISE EXCEPTION 'qualified native class writer unavailable for this class' USING ERRCODE='55000'; END IF;
    IF NOT sas.activation_lane_active('INDEPENDENT_ONBOARDING', statement_timestamp()) THEN
        RAISE EXCEPTION 'HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_independent_classification() FROM PUBLIC;
CREATE TRIGGER independent_classification BEFORE INSERT ON sas.tenant_class_history
    FOR EACH ROW WHEN (NEW.tenant_class='INDEPENDENT') EXECUTE FUNCTION sas.require_independent_classification();
CREATE FUNCTION sas.require_independent_provisioning() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.independent_provisioning p WHERE (p.tenant_id,p.class_id)=(NEW.tenant_id,NEW.id)) THEN
        RAISE EXCEPTION 'class transition committed without completed provisioning record' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.require_independent_provisioning() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER independent_class_requires_provisioning AFTER INSERT ON sas.tenant_class_history
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.tenant_class='INDEPENDENT') EXECUTE FUNCTION sas.require_independent_provisioning();

CREATE FUNCTION api._independent_provisioning_digest(p_tenant uuid, p_consent uuid) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','ProvisionTenant','tenant_class','INDEPENDENT','tenant_id',p_tenant,'consent_evidence_id',p_consent))
$$;

CREATE FUNCTION api.provision_independent_tenant(p_subject text, p_tenant uuid, p_review_id uuid, p_consent_evidence_id uuid, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, class_id uuid, tenant_class text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.independent_provisioning; at timestamptz; cid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_review_id IS NULL OR p_consent_evidence_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'provisioning_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'ProvisionTenant');
    h := api._independent_provisioning_digest(p_tenant, p_consent_evidence_id);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.independent_provisioning:'||p_tenant::text, 0));
    SELECT * INTO prior FROM sas.independent_provisioning x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.tenant_id, prior.class_id, 'INDEPENDENT'::text, true; RETURN;
    END IF;
    at := clock_timestamp();
    IF NOT sas.activation_lane_active('INDEPENDENT_ONBOARDING', at) THEN
        RAISE EXCEPTION 'HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    PERFORM api._require_platform_review(p_review_id,'ProvisionTenant',h,a.actor_id,'provisioning_review_not_independent_approval_of_this_request');
    IF EXISTS (SELECT FROM sas.independent_provisioning x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'provisioning_review_already_consumed' USING ERRCODE='23505'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t JOIN iam.scope_registry r ON r.tenant_id=t.id AND r.scope_kind='TENANT'
                   WHERE t.id=p_tenant AND t.state='ACTIVE' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)) THEN
        RAISE EXCEPTION 'tenant_not_active_with_root' USING ERRCODE='23503'; END IF;
    IF EXISTS (SELECT FROM sas.tenant_class_history c WHERE c.tenant_id=p_tenant AND (c.effective_to IS NULL OR c.effective_to>at)) THEN
        RAISE EXCEPTION 'tenant_already_classified' USING ERRCODE='23514'; END IF;
    PERFORM api._tenant_artifact(p_tenant, p_consent_evidence_id);
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'sas.independent_provisioning',cid::text,h,a.actor_id,at,at,'RECORDED');
    INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
      VALUES (cid,p_tenant,'INDEPENDENT',NULL,at,NULL,p_review_id,NULL,NULL);
    INSERT INTO sas.independent_provisioning VALUES (gen_random_uuid(),p_tenant,cid,a.actor_id,a.grant_id,p_review_id,p_consent_evidence_id,occ,p_idempotency_key,h,at);
    SET CONSTRAINTS sas.independent_class_requires_provisioning IMMEDIATE; SET CONSTRAINTS sas.independent_class_requires_provisioning DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT p_tenant, cid, 'INDEPENDENT'::text, false;
END $$;

-- ---------------------------------------------------------------- 4. PublishPlatformPlan (/274) with the D-04 per-version statement choice
CREATE TABLE sas.plan_publication (
    plan_version_id uuid PRIMARY KEY REFERENCES sas.plan_version(id) ON DELETE RESTRICT,
    publisher_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    review_id uuid NOT NULL UNIQUE REFERENCES sas.platform_command_review(id) ON DELETE RESTRICT,   -- single consumption
    idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    published_at timestamptz NOT NULL CHECK (isfinite(published_at))
);
CREATE INDEX plan_publication_grant ON sas.plan_publication(platform_grant_id);
CREATE INDEX plan_publication_publisher ON sas.plan_publication(publisher_id);

-- Floors of a PUBLISHED plan, checked on the publication row (unpublished fixture plans of earlier suites are untouched).
CREATE FUNCTION sas.require_published_plan_floor() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p sas.plan_version; rv sas.platform_command_review;
BEGIN
    SELECT * INTO p FROM sas.plan_version x WHERE x.id=NEW.plan_version_id;
    SELECT * INTO rv FROM sas.platform_command_review x WHERE x.id=NEW.review_id;
    IF p.definition->>'family' IS DISTINCT FROM 'PLATFORM_PLAN' OR p.term_kind NOT IN ('FREE','PAID_CANDIDATE')
       OR p.billing_interval NOT IN ('MONTH','YEAR','NONE') OR p.price_basis NOT IN ('FIXED_TERM','SEAT_TERM','USAGE_TIER')
       OR (p.term_kind='FREE' AND (p.price<>0 OR p.monthly_cost<>0))
       OR (p.term_kind='PAID_CANDIDATE' AND (p.price<=0 OR p.billing_interval='NONE' OR p.definition->'parameters'->>'free_statement' IS NOT NULL))
       OR coalesce(p.definition->'parameters'->>'free_statement','NO_PAYABLE') NOT IN ('NO_PAYABLE','ZERO_INFORMATIONAL')
       OR jsonb_typeof(p.definition->'parameters'->'capability_keys')<>'array' OR jsonb_array_length(p.definition->'parameters'->'capability_keys')<1 THEN
        RAISE EXCEPTION 'published plan violates its floor' USING ERRCODE='23514'; END IF;
    IF rv.action_key<>'PublishPlatformPlan' OR rv.decision<>'APPROVE' OR rv.reviewer_id=NEW.publisher_id OR rv.request_digest<>NEW.payload_hash THEN
        RAISE EXCEPTION 'plan publication requires an independent approving review of the exact request' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_published_plan_floor() FROM PUBLIC;
CREATE TRIGGER published_plan_floor BEFORE INSERT ON sas.plan_publication FOR EACH ROW EXECUTE FUNCTION sas.require_published_plan_floor();
CREATE FUNCTION sas.reject_published_plan_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT FROM sas.plan_publication x WHERE x.plan_version_id=OLD.id) THEN
        RAISE EXCEPTION 'published plan version is immutable' USING ERRCODE='55000'; END IF;
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION sas.reject_published_plan_change() FROM PUBLIC;
CREATE TRIGGER published_plan_immutable BEFORE UPDATE OR DELETE ON sas.plan_version FOR EACH ROW EXECUTE FUNCTION sas.reject_published_plan_change();

CREATE FUNCTION api._plan_request_digest(p_plan_key text, p_revision text, p_capability_keys text[], p_term_kind text, p_price text, p_currency text,
    p_effective_from timestamptz, p_billing_interval text, p_price_basis text, p_free_statement text) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','PublishPlatformPlan','plan_key',p_plan_key,'revision',p_revision,
        'capability_keys',(SELECT jsonb_agg(k ORDER BY k) FROM unnest(p_capability_keys) k),'term_kind',p_term_kind,'price',p_price,'currency',p_currency,
        'effective_from',api._instant(p_effective_from),'billing_interval',p_billing_interval,'price_basis',p_price_basis,'free_statement',p_free_statement))
$$;

CREATE FUNCTION api.publish_platform_plan(p_subject text, p_plan_key text, p_revision text, p_capability_keys text[], p_term_kind text,
    p_price text, p_currency text, p_effective_from timestamptz, p_review_id uuid, p_billing_interval text, p_price_basis text,
    p_free_statement text, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.plan_publication; pid uuid:=gen_random_uuid(); at timestamptz; pr numeric; rev bigint;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    SELECT * INTO a FROM api._platform_actor(p_subject,'PublishPlatformPlan');
    IF p_plan_key IS NULL OR p_plan_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_revision IS NULL OR p_revision COLLATE "C" !~ '^[0-9]{1,18}$'
       OR p_capability_keys IS NULL OR cardinality(p_capability_keys)<1 OR EXISTS (SELECT FROM unnest(p_capability_keys) k WHERE k IS NULL OR k COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$')
       OR (SELECT count(DISTINCT k) FROM unnest(p_capability_keys) k)<>cardinality(p_capability_keys)
       OR p_term_kind IS NULL OR p_term_kind NOT IN ('FREE','PAID_CANDIDATE') OR p_price IS NULL OR p_price COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,8})?$'
       OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Z]{3}$'
       OR p_billing_interval IS NULL OR p_billing_interval NOT IN ('MONTH','YEAR','NONE') OR p_price_basis IS NULL OR p_price_basis NOT IN ('FIXED_TERM','SEAT_TERM','USAGE_TIER')
       OR p_effective_from IS NULL OR NOT isfinite(p_effective_from) OR p_free_statement NOT IN ('NO_PAYABLE','ZERO_INFORMATIONAL')
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'plan_request_invalid' USING ERRCODE='23514'; END IF;
    pr := p_price::numeric; rev := p_revision::bigint;
    -- Floors (not switches): FREE price exactly zero; PAID_CANDIDATE never zero; a paid candidate has no free statement; held capabilities never in a plan.
    IF (p_term_kind='FREE' AND pr<>0) OR (p_term_kind='PAID_CANDIDATE' AND (pr<=0 OR p_billing_interval='NONE')) THEN
        RAISE EXCEPTION 'plan_price_floor' USING ERRCODE='23514'; END IF;
    IF p_term_kind='PAID_CANDIDATE' AND p_free_statement IS NOT NULL THEN RAISE EXCEPTION 'free_statement_only_on_free_plan' USING ERRCODE='23514'; END IF;
    IF p_capability_keys && ARRAY['A-01.01','E-10.02','G-02.05','I-06.07'] THEN
        RAISE EXCEPTION 'HELD: held capability cannot be published in a plan' USING ERRCODE='55000'; END IF;
    h := api._plan_request_digest(p_plan_key,p_revision,p_capability_keys,p_term_kind,p_price,p_currency,p_effective_from,p_billing_interval,p_price_basis,p_free_statement);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.plan_publication:'||p_idempotency_key, 0));
    SELECT * INTO prior FROM sas.plan_publication x WHERE x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.publisher_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.plan_version_id, 'PUBLISHED_CANDIDATE'::text, ARRAY[prior.plan_version_id], true; RETURN;
    END IF;
    at := clock_timestamp();
    IF p_effective_from < at - interval '5 seconds' THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    PERFORM api._require_platform_review(p_review_id,'PublishPlatformPlan',h,a.actor_id,'plan_review_not_independent_approval_of_this_request');
    IF EXISTS (SELECT FROM sas.plan_publication x WHERE x.review_id=p_review_id) THEN RAISE EXCEPTION 'plan_review_already_consumed' USING ERRCODE='23505'; END IF;
    INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,effective_to,term_kind,price_basis,billing_interval,price)
      VALUES (pid,rev,at,at,p_plan_key,
        CASE WHEN p_term_kind='FREE' THEN 0 WHEN p_billing_interval='MONTH' THEN pr ELSE round(pr/12,8) END,
        p_currency,
        jsonb_build_object('family','PLATFORM_PLAN','schema_version','CR-B02-M044/platform_plan/v1','artifact_hash',h,
          'effective_from',api._instant(p_effective_from),
          'parameters',jsonb_build_object('plan_key',p_plan_key,'capability_keys',(SELECT jsonb_agg(k ORDER BY k) FROM unnest(p_capability_keys) k),
            'limits_ref',NULL,'term_rule_ref',NULL,'price_rule_ref',NULL,          -- B-7: not in the /274 request; explicit nulls
            'free_first',p_term_kind='FREE','free_statement',p_free_statement)),
        rev,p_effective_from,NULL,p_term_kind,p_price_basis,p_billing_interval,pr);
    INSERT INTO sas.plan_publication VALUES (pid,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h,at);
    RETURN QUERY SELECT pid, 'PUBLISHED_CANDIDATE'::text, ARRAY[pid], false;
END $$;

CREATE FUNCTION sas.published_plan(p_plan uuid, p_at timestamptz) RETURNS sas.plan_version
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT p.* FROM sas.plan_version p JOIN sas.plan_publication u ON u.plan_version_id=p.id
     WHERE p.id=p_plan AND p.effective_from<=p_at AND (p.effective_to IS NULL OR p_at<p.effective_to);
END;
REVOKE ALL ON FUNCTION sas.published_plan(uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.published_plan(uuid,timestamptz) TO c10_definer;

-- ---------------------------------------------------------------- 5. subscription / term / PLAN entitlement floors
CREATE FUNCTION sas.current_tenant_class(p_tenant uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT h.tenant_class FROM sas.tenant_class_history h WHERE h.tenant_id=p_tenant AND h.effective_from<=p_at AND (h.effective_to IS NULL OR p_at<h.effective_to);
END;
REVOKE ALL ON FUNCTION sas.current_tenant_class(uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.current_tenant_class(uuid,timestamptz) TO c10_definer;

-- 023's statement hold now admits only the restricted definer (only reviewed api.* writers run as it). Every other role keeps 55000 word for word.
CREATE OR REPLACE FUNCTION sas.hold_entitlement_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user<>'c10_definer' THEN RAISE EXCEPTION 'qualified native entitlement writer unavailable' USING ERRCODE='55000'; END IF;
    RETURN NULL;
END $$;

CREATE TABLE sas.subscription_transition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    subscription_id uuid NOT NULL,
    transition text NOT NULL CHECK (transition IN ('ACTIVATE_FREE','RENEW_FREE','SUSPEND','RESUME_FREE','CANCEL','PROPOSE_PAID')),
    term_history_id uuid NOT NULL,
    review_id uuid NOT NULL,
    policy_version_id uuid NOT NULL,
    enforcement_id uuid NOT NULL UNIQUE REFERENCES pol.effect_enforcement(id) ON DELETE RESTRICT,   -- one transition per approval
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    effect_refs jsonb NOT NULL CHECK (jsonb_typeof(effect_refs)='array'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id,idempotency_key),
    FOREIGN KEY (tenant_id,subscription_id) REFERENCES sas.platform_subscription(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,term_history_id) REFERENCES sas.subscription_term_history(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,policy_version_id) REFERENCES pol.policy_version(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX subscription_transition_sub ON sas.subscription_transition(tenant_id,subscription_id);
CREATE INDEX subscription_transition_term ON sas.subscription_transition(tenant_id,term_history_id);
CREATE INDEX subscription_transition_review ON sas.subscription_transition(tenant_id,review_id);
CREATE INDEX subscription_transition_policy ON sas.subscription_transition(tenant_id,policy_version_id);
CREATE INDEX subscription_transition_decision ON sas.subscription_transition(tenant_id,authority_decision_id);
CREATE INDEX subscription_transition_actor ON sas.subscription_transition(actor_id);

-- A term row is approved either by a tenant review (023's FK, unchanged for every tenant-path row) or, for the platform renewal branch
-- (sas.platform_subscription_renewal, below), by a platform review. Exactly one of the two.
ALTER TABLE sas.subscription_term_history ALTER COLUMN review_id DROP NOT NULL;
ALTER TABLE sas.subscription_term_history ADD COLUMN platform_review_id uuid REFERENCES sas.platform_command_review(id) ON DELETE RESTRICT;
ALTER TABLE sas.subscription_term_history ADD CONSTRAINT term_review_link_complete CHECK (num_nonnulls(review_id,platform_review_id)=1);
CREATE INDEX subscription_term_platform_review ON sas.subscription_term_history(platform_review_id);
-- C-275: at most one live (ACTIVE or SUSPENDED) term per tenant at any instant, across all of its subscriptions. Within one subscription the
-- writers keep live rows disjoint (a cut-over narrows the current row; a voided future term becomes CANCELLED), so this holds for every row.
-- The writers refuse an overlap first with the named refusal 'tenant_has_an_overlapping_subscription_term'.
ALTER TABLE sas.subscription_term_history ADD CONSTRAINT subscription_term_one_live_per_tenant
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&, tstzrange(term_start,term_end,'[)') WITH &&)
    WHERE (state IN ('ACTIVE','SUSPENDED'));

-- The platform-owner renewal branch (Lead decision for the M045 resume deadlock): one record per renewal, approved by an independent
-- platform review (single use), written by a live synthetic platform actor. The renewal's PLAN entitlements are its effects.
CREATE TABLE sas.platform_subscription_renewal (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    subscription_id uuid NOT NULL,
    term_history_id uuid NOT NULL,
    renewal_kind text NOT NULL CHECK (renewal_kind IN ('CONTINUE','LAPSED')),
    observed_tenant_state text NOT NULL CHECK (observed_tenant_state='SUSPENDED'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    platform_grant_id uuid NOT NULL REFERENCES sas.platform_authority_grant(id) ON DELETE RESTRICT,
    review_id uuid NOT NULL UNIQUE REFERENCES sas.platform_command_review(id) ON DELETE RESTRICT,   -- single consumption
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    effect_refs jsonb NOT NULL CHECK (jsonb_typeof(effect_refs)='array'),
    recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
    UNIQUE (tenant_id,idempotency_key),
    FOREIGN KEY (tenant_id,subscription_id) REFERENCES sas.platform_subscription(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,term_history_id) REFERENCES sas.subscription_term_history(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX platform_subscription_renewal_sub ON sas.platform_subscription_renewal(tenant_id,subscription_id);
CREATE INDEX platform_subscription_renewal_term ON sas.platform_subscription_renewal(tenant_id,term_history_id);
CREATE INDEX platform_subscription_renewal_actor ON sas.platform_subscription_renewal(actor_id);
CREATE INDEX platform_subscription_renewal_grant ON sas.platform_subscription_renewal(platform_grant_id);

-- Term rows: INDEPENDENT tenant only; published plan; a paid candidate can only be PROPOSED; ACTIVE needs FREE with price exactly zero.
CREATE FUNCTION sas.require_commercial_term() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p sas.plan_version;
BEGIN
    IF sas.current_tenant_class(NEW.tenant_id, NEW.effective_at) IS DISTINCT FROM 'INDEPENDENT' THEN
        RAISE EXCEPTION 'platform subscription requires a current INDEPENDENT tenant class' USING ERRCODE='55000'; END IF;
    SELECT x.* INTO p FROM sas.plan_version x JOIN sas.plan_publication u ON u.plan_version_id=x.id WHERE x.id=NEW.plan_version_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'term requires a published plan version' USING ERRCODE='23514'; END IF;
    IF NEW.state IN ('ACTIVE','SUSPENDED','CANCELLED') AND (p.term_kind<>'FREE' OR p.price<>0) THEN
        RAISE EXCEPTION 'HELD: paid term cannot be activated without the commercial gate' USING ERRCODE='55000'; END IF;
    IF NEW.state='PROPOSED' AND p.term_kind<>'PAID_CANDIDATE' THEN RAISE EXCEPTION 'only a paid candidate is proposed' USING ERRCODE='23514'; END IF;
    IF NEW.state='EXPIRED' THEN RAISE EXCEPTION 'EXPIRED is derived from the term interval, never written' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_commercial_term() FROM PUBLIC;
CREATE TRIGGER commercial_term_floor BEFORE INSERT ON sas.subscription_term_history FOR EACH ROW EXECUTE FUNCTION sas.require_commercial_term();
CREATE FUNCTION sas.require_term_narrowing() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    -- Two changes only: narrowing a live (ACTIVE or SUSPENDED) term at a cut-over, and voiding a not-yet-started ACTIVE term (an already made
    -- renewal) to CANCELLED by a suspension or cancellation. Nothing else of a term row ever changes.
    IF (to_jsonb(NEW)-'term_end'-'state') IS DISTINCT FROM (to_jsonb(OLD)-'term_end'-'state')
       OR NOT coalesce((OLD.state IN ('ACTIVE','SUSPENDED') AND NEW.state=OLD.state AND NEW.term_end<OLD.term_end)
                    OR (OLD.state='ACTIVE' AND NEW.state='CANCELLED' AND NEW.term_end=OLD.term_end AND OLD.term_start>statement_timestamp()), false) THEN
        RAISE EXCEPTION 'term history is append-only except narrowing a live term or voiding a future term' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_term_narrowing() FROM PUBLIC;
CREATE TRIGGER term_narrowing_only BEFORE UPDATE ON sas.subscription_term_history FOR EACH ROW EXECUTE FUNCTION sas.require_term_narrowing();
CREATE FUNCTION sas.require_subscription_cas() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.id<>OLD.id OR NEW.tenant_id<>OLD.tenant_id OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1 THEN
        RAISE EXCEPTION 'subscription changes only by compare-and-swap' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_subscription_cas() FROM PUBLIC;
CREATE TRIGGER subscription_cas BEFORE UPDATE ON sas.platform_subscription FOR EACH ROW EXECUTE FUNCTION sas.require_subscription_cas();

-- Entitlement insert: OWNED_FULL and APPROVED_OVERRIDE keep the 025/026 rules unchanged (same trigger names, scoped by WHEN). PLAN only from
-- the definer writer, bound to an ACTIVE FREE term of an INDEPENDENT tenant, inside that term, for a capability of that published plan, at
-- the tenant root scope, and only as an effect of a recorded transition (commit-time).
DROP TRIGGER native_owned_full_entitlement ON sas.entitlement;
CREATE TRIGGER native_owned_full_entitlement BEFORE INSERT ON sas.entitlement
    FOR EACH ROW WHEN (NEW.entitlement_source IS DISTINCT FROM 'PLAN') EXECUTE FUNCTION sas.require_owned_full_entitlement();
DROP TRIGGER entitlement_requires_effect_ref ON sas.entitlement;
CREATE CONSTRAINT TRIGGER entitlement_requires_effect_ref AFTER INSERT ON sas.entitlement
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.entitlement_source IS DISTINCT FROM 'PLAN') EXECUTE FUNCTION sas.require_entitlement_effect_ref();
CREATE FUNCTION sas.require_plan_entitlement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t sas.subscription_term_history; p sas.plan_version;
BEGIN
    IF current_user<>'c10_definer' THEN RAISE EXCEPTION 'qualified native entitlement writer unavailable for this source' USING ERRCODE='55000'; END IF;
    IF NEW.capability_key IN ('A-01.01','E-10.02','G-02.05','I-06.07') OR NEW.state<>'ACTIVE' OR NEW.valid_to IS NULL THEN
        RAISE EXCEPTION 'held capability or unbounded plan entitlement' USING ERRCODE='55000'; END IF;
    SELECT * INTO t FROM sas.subscription_term_history x WHERE (x.tenant_id,x.id,x.plan_version_id)=(NEW.tenant_id,NEW.subscription_term_history_id,NEW.plan_version_id);
    SELECT * INTO p FROM sas.plan_version x WHERE x.id=NEW.plan_version_id;
    IF t.state IS DISTINCT FROM 'ACTIVE' OR NEW.valid_from<t.term_start OR NEW.valid_to>t.term_end OR p.term_kind<>'FREE' OR p.price<>0
       OR NOT (p.definition->'parameters'->'capability_keys' ? NEW.capability_key)
       OR sas.current_tenant_class(NEW.tenant_id,NEW.valid_from) IS DISTINCT FROM 'INDEPENDENT'
       OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.scope_id) AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'plan entitlement not bound to an active free term of an independent tenant' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_plan_entitlement() FROM PUBLIC;
CREATE TRIGGER plan_entitlement BEFORE INSERT ON sas.entitlement
    FOR EACH ROW WHEN (NEW.entitlement_source='PLAN') EXECUTE FUNCTION sas.require_plan_entitlement();
CREATE FUNCTION sas.require_plan_entitlement_effect_ref() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.subscription_transition r WHERE r.tenant_id=NEW.tenant_id AND r.term_history_id=NEW.subscription_term_history_id
                   AND r.effect_refs @> jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',NEW.id::text)))
       AND NOT EXISTS (SELECT FROM sas.platform_subscription_renewal r WHERE r.tenant_id=NEW.tenant_id AND r.term_history_id=NEW.subscription_term_history_id
                   AND r.effect_refs @> jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',NEW.id::text))) THEN
        RAISE EXCEPTION 'plan entitlement is not an effect of a recorded subscription transition' USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sas.require_plan_entitlement_effect_ref() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER plan_entitlement_requires_transition AFTER INSERT ON sas.entitlement
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.entitlement_source='PLAN') EXECUTE FUNCTION sas.require_plan_entitlement_effect_ref();
-- Entitlement update: the statement hold admits only the definer; per row, only closing (narrowing valid_to) a PLAN row.
CREATE FUNCTION sas.require_plan_entitlement_closure() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    -- Closing (narrowing valid_to) a PLAN row, or voiding a not-yet-started PLAN row (ACTIVE -> VOID) whose future term was voided.
    IF OLD.entitlement_source<>'PLAN' OR NEW.version<>OLD.version+1
       OR (to_jsonb(NEW)-'valid_to'-'version'-'updated_at'-'state') IS DISTINCT FROM (to_jsonb(OLD)-'valid_to'-'version'-'updated_at'-'state')
       OR NOT coalesce((NEW.state=OLD.state AND NEW.valid_to IS NOT NULL AND NEW.valid_to<coalesce(OLD.valid_to,'infinity'))
                    OR (OLD.state='ACTIVE' AND NEW.state='VOID' AND NEW.valid_to IS NOT DISTINCT FROM OLD.valid_to AND OLD.valid_from>statement_timestamp()), false) THEN
        RAISE EXCEPTION 'entitlement history is immutable except closing or voiding a plan entitlement' USING ERRCODE='55000'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_plan_entitlement_closure() FROM PUBLIC;
CREATE TRIGGER plan_entitlement_closure_only BEFORE UPDATE ON sas.entitlement FOR EACH ROW EXECUTE FUNCTION sas.require_plan_entitlement_closure();
-- 025's exclusion (same name, same columns) no longer counts a VOID row: a voided future entitlement holds no capacity, so a later
-- subscription may entitle the same capability for that interval. Only the definer's voiding above produces VOID.
ALTER TABLE sas.entitlement DROP CONSTRAINT entitlement_tenant_identity_range_tenant_identity_range1_e_excl;
ALTER TABLE sas.entitlement ADD CONSTRAINT entitlement_tenant_identity_range_tenant_identity_range1_e_excl
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id,tenant_id,'[]') WITH &&, iam.tenant_identity_range(scope_id,scope_id,'[]') WITH &&,
        sas.entitlement_key_range(capability_key,capability_key,'[]') WITH &&, sas.entitlement_key_range(entitlement_source,entitlement_source,'[]') WITH &&,
        tstzrange(valid_from,valid_to,'[)') WITH &&) WHERE (state<>'VOID');
-- 023's uniqueness (tenant, scope, capability, source, valid_from) likewise no longer counts a VOID row: a new subscription's renewal may start
-- at the very instant a voided renewal would have. Same name and columns, now a partial unique index (nothing references or conflicts on it).
ALTER TABLE sas.entitlement DROP CONSTRAINT entitlement_tenant_id_scope_id_capability_key_entitlement_s_key;
CREATE UNIQUE INDEX entitlement_tenant_id_scope_id_capability_key_entitlement_s_key
    ON sas.entitlement (tenant_id,scope_id,capability_key,entitlement_source,valid_from) WHERE (state<>'VOID');

-- Effective subscription state at an instant: of the term rows covering it, the one recorded LAST (a cut-over, a resumption or a voiding is
-- recorded after the rows it overrides). With no covering row: the state of the last recorded row that started by then, so a CANCELLED or
-- SUSPENDED subscription stays CANCELLED or SUSPENDED after its span ends; EXPIRED (derived, B-10: /275 has no EXPIRE) only when that row is an
-- ACTIVE term that has ended. NONE before any term.
CREATE FUNCTION sas.subscription_state_at(p_tenant uuid, p_subscription uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT coalesce(
      (SELECT h.state FROM sas.subscription_term_history h WHERE h.tenant_id=p_tenant AND h.subscription_id=p_subscription AND h.state<>'PROPOSED'
         AND h.term_start<=p_at AND p_at<h.term_end ORDER BY h.effective_at DESC, h.term_start DESC LIMIT 1),
      (SELECT CASE WHEN h.state='ACTIVE' THEN 'EXPIRED' ELSE h.state END FROM sas.subscription_term_history h
         WHERE h.tenant_id=p_tenant AND h.subscription_id=p_subscription AND h.state<>'PROPOSED' AND h.term_start<=p_at
         ORDER BY h.effective_at DESC, h.term_start DESC LIMIT 1),
      'NONE');
END;
REVOKE ALL ON FUNCTION sas.subscription_state_at(uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.subscription_state_at(uuid,uuid,timestamptz) TO c10_definer;
-- A live (ACTIVE or SUSPENDED) term of the tenant, of any of its subscriptions, overlapping [p_start,p_end).
CREATE FUNCTION sas.tenant_live_term_overlaps(p_tenant uuid, p_start timestamptz, p_end timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT FROM sas.subscription_term_history h WHERE h.tenant_id=p_tenant AND h.state IN ('ACTIVE','SUSPENDED')
                   AND h.term_start<p_end AND p_start<h.term_end);
END;
REVOKE ALL ON FUNCTION sas.tenant_live_term_overlaps(uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sas.tenant_live_term_overlaps(uuid,timestamptz,timestamptz) TO c10_definer;

-- B-16 eligibility (043), restated for PLAN entitlements: the term row is ACTIVE and covers the instant, the subscription's effective state
-- then is ACTIVE, and the plan was published by a platform grant classified under THIS database's live synthetic marker. A restored copy
-- (dead marker) keeps every row as history, and no PLAN entitlement counts in it. Other sources are unchanged.
CREATE OR REPLACE FUNCTION sas.entitlement_eligible(p_tenant uuid, p_scope uuid, p_capability text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT EXISTS (SELECT FROM sas.entitlement e JOIN iam.scope_registry r ON (r.tenant_id,r.id)=(e.tenant_id,e.scope_id) AND r.scope_kind='TENANT'
      WHERE e.tenant_id=p_tenant AND e.capability_key=p_capability AND e.state='ACTIVE'
        AND e.valid_from<=p_at AND (e.valid_to IS NULL OR p_at<e.valid_to)
        AND e.capability_key NOT IN ('A-01.01','E-10.02','G-02.05','I-06.07')
        AND EXISTS (SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(p_tenant,p_scope)
                    AND s.valid_from<=p_at AND (s.valid_to IS NULL OR p_at<s.valid_to))
        AND (e.entitlement_source<>'PLAN' OR (
              EXISTS (SELECT FROM sas.subscription_term_history h
                WHERE (h.tenant_id,h.id)=(e.tenant_id,e.subscription_term_history_id) AND h.state='ACTIVE' AND h.term_start<=p_at AND p_at<h.term_end
                  AND sas.subscription_state_at(h.tenant_id,h.subscription_id,p_at)='ACTIVE')
              AND EXISTS (SELECT FROM sas.plan_publication u WHERE u.plan_version_id=e.plan_version_id AND sas.grant_is_live_synthetic(u.platform_grant_id)))));
END;

-- The approval digest of one transition (the effect_digest its approval request carries). A transition that starts now (ACTIVATE_FREE,
-- SUSPEND, RESUME_FREE, CANCEL) proves its start live at execution, so the start is not in the digest; RENEW_FREE and PROPOSE_PAID bind it.
CREATE FUNCTION api._subscription_transition_digest(p_tenant uuid, p_subscription uuid, p_transition text, p_plan uuid, p_term_start timestamptz,
    p_term_end timestamptz, p_expected_version bigint, p_commercial_review uuid, p_change_effective_at timestamptz) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','TransitionPlatformSubscription','tenant_id',p_tenant,'subscription_id',p_subscription,
        'transition',p_transition,'plan_version_id',p_plan,
        'term_start',CASE WHEN p_transition IN ('RENEW_FREE','PROPOSE_PAID','RENEW_PAID','SCHEDULE_PLAN_CHANGE') THEN api._instant(p_term_start) END,
        'term_end',api._instant(p_term_end),'expected_version',p_expected_version,'commercial_activation_review_id',p_commercial_review,
        'change_effective_at',api._instant(p_change_effective_at)))
$$;

CREATE FUNCTION api.transition_platform_subscription(p_subject text, p_tenant uuid, p_scope uuid, p_subscription uuid, p_transition text,
    p_plan uuid, p_term_start timestamptz, p_term_end timestamptz, p_review uuid, p_policy_version_id uuid, p_expected_version bigint,
    p_commercial_review uuid, p_change_effective_at timestamptz, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; dg char(64); h char(64); prior sas.subscription_transition; at timestamptz; s sas.platform_subscription; p sas.plan_version; c record;
        cur sas.subscription_term_history; tid uuid:=gen_random_uuid(); eff jsonb; k text; eid uuid; newstate text; cut timestamptz; ids uuid[];
        span_end timestamptz; v uuid; ins_end timestamptz;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_transition IS NULL OR p_transition NOT IN ('ACTIVATE_FREE','RENEW_FREE','SUSPEND','RESUME_FREE','CANCEL','PROPOSE_PAID','ACTIVATE_PAID','RENEW_PAID','RESUME_PAID','SCHEDULE_PLAN_CHANGE')
       OR p_subscription IS NULL OR p_plan IS NULL OR p_review IS NULL OR p_policy_version_id IS NULL OR p_expected_version IS NULL OR p_expected_version<0
       OR p_term_start IS NULL OR p_term_end IS NULL OR NOT isfinite(p_term_start) OR NOT isfinite(p_term_end) OR p_term_end<=p_term_start
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR (p_transition IN ('ACTIVATE_PAID','RENEW_PAID','RESUME_PAID') AND p_commercial_review IS NULL)
       OR (p_transition='SCHEDULE_PLAN_CHANGE' AND p_change_effective_at IS NULL) THEN
        RAISE EXCEPTION 'subscription_request_invalid' USING ERRCODE='23514'; END IF;
    dg := api._subscription_transition_digest(p_tenant,p_subscription,p_transition,p_plan,p_term_start,p_term_end,p_expected_version,p_commercial_review,p_change_effective_at);
    h := api._payload_hash(jsonb_build_object('digest',dg,'term_start',api._instant(p_term_start),'review_id',p_review,'policy_version_id',p_policy_version_id));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'TransitionPlatformSubscription');
    IF NOT EXISTS (SELECT FROM iam.scope_registry r WHERE (r.tenant_id,r.id)=(p_tenant,p_scope) AND r.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'subscription_requires_tenant_root_scope' USING ERRCODE='42501'; END IF;
    -- Paid and scheduled branches (B-8, B-9, B-14): exact named refusal in prerequisite order. Nothing is written, no access changes.
    IF p_transition IN ('ACTIVATE_PAID','RENEW_PAID','RESUME_PAID') THEN
        IF NOT sas.activation_lane_active('COMMERCIAL_BILLING', clock_timestamp()) THEN
            RAISE EXCEPTION 'HELD: COMMERCIAL_BILLING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
        RAISE EXCEPTION 'HELD: no admitted issuer binding / commercial activation review writer (B-8)' USING ERRCODE='55000';
    END IF;
    IF p_transition='SCHEDULE_PLAN_CHANGE' THEN
        RAISE EXCEPTION 'HELD: no selected executor applies a future-effective plan change (B-14)' USING ERRCODE='55000'; END IF;
    -- Restore inertness (B-1): a transition that creates or extends commercial state needs THIS database's live synthetic marker. SUSPEND and
    -- CANCEL only remove access and stay available.
    IF p_transition IN ('ACTIVATE_FREE','RENEW_FREE','RESUME_FREE','PROPOSE_PAID') AND sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: platform commercial state requires the live synthetic marker' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.subscription_transition:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM sas.subscription_transition x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT coalesce(array_agg((e->>'id')::uuid),'{}') INTO ids FROM jsonb_array_elements(prior.effect_refs) e;
        RETURN QUERY SELECT prior.subscription_id, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,prior.subscription_id)), ids, true;
        RETURN;
    END IF;
    -- C-275: every subscription write of a tenant is serialized (the tenant-wide live-term check below then reads committed state).
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription:'||p_tenant::text, 0));
    at := clock_timestamp();
    -- Floor: owned tenants are never subscribers; their entitlement never depends on a commercial subscription.
    IF sas.current_tenant_class(p_tenant, at) IS DISTINCT FROM 'INDEPENDENT' THEN
        RAISE EXCEPTION 'HELD: platform subscription requires a current INDEPENDENT tenant class' USING ERRCODE='55000'; END IF;
    SELECT * INTO p FROM sas.published_plan(p_plan, greatest(p_term_start, at - interval '5 seconds'));
    IF p.id IS NULL THEN RAISE EXCEPTION 'plan_not_published_or_not_effective' USING ERRCODE='23514'; END IF;
    IF p_transition<>'PROPOSE_PAID' AND (p.term_kind<>'FREE' OR p.price<>0) THEN RAISE EXCEPTION 'free_transition_requires_zero_price_plan' USING ERRCODE='23514'; END IF;
    IF p_transition='PROPOSE_PAID' AND p.term_kind<>'PAID_CANDIDATE' THEN RAISE EXCEPTION 'paid_proposal_requires_paid_candidate' USING ERRCODE='23514'; END IF;
    SELECT * INTO s FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription) FOR UPDATE;
    IF coalesce(s.version,0)<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    -- The current row: of the rows covering now, the one recorded last (as sas.subscription_state_at). The live span ends at the latest end of
    -- a live row of this subscription: an already made renewal extends it.
    SELECT * INTO cur FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription AND x.state<>'PROPOSED'
       AND x.term_start<=at AND at<x.term_end ORDER BY x.effective_at DESC, x.term_start DESC LIMIT 1;
    SELECT max(x.term_end) INTO span_end FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription
       AND x.state IN ('ACTIVE','SUSPENDED') AND x.term_end>at;
    CASE p_transition
    WHEN 'ACTIVATE_FREE' THEN
        IF s.id IS NOT NULL AND coalesce(cur.state,'NONE') IN ('ACTIVE','SUSPENDED') THEN RAISE EXCEPTION 'subscription_already_active' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='ACTIVE'; ins_end:=p_term_end;
    WHEN 'RENEW_FREE' THEN
        -- A renewal continues the live span exactly where it ends, on the SAME plan version. Another plan is a future-effective plan change (B-14).
        IF cur.state IS DISTINCT FROM 'ACTIVE' OR p_term_start IS DISTINCT FROM span_end THEN RAISE EXCEPTION 'renewal_must_continue_the_active_term' USING ERRCODE='23514'; END IF;
        IF p_plan<>cur.plan_version_id THEN
            RAISE EXCEPTION 'HELD: a renewal onto another plan version is a future-effective plan change (B-14)' USING ERRCODE='55000'; END IF;
        newstate:='ACTIVE'; ins_end:=p_term_end;
    WHEN 'RESUME_FREE' THEN
        -- RESUME_FREE restores exactly the suspended span: from the resumption instant to the end of the SUSPENDED row (which a suspension
        -- extended over every renewal it voided). The approval binds that end; a different end or plan is refused.
        IF cur.state IS DISTINCT FROM 'SUSPENDED' THEN RAISE EXCEPTION 'resume_requires_suspended' USING ERRCODE='23514'; END IF;
        IF p_term_end<>cur.term_end OR p_plan<>cur.plan_version_id THEN RAISE EXCEPTION 'resume_restores_exactly_the_suspended_span' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='ACTIVE'; ins_end:=p_term_end;
    WHEN 'SUSPEND' THEN
        IF cur.state IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'suspend_requires_active' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='SUSPENDED'; ins_end:=span_end;
    WHEN 'CANCEL' THEN
        IF coalesce(cur.state,'NONE') NOT IN ('ACTIVE','SUSPENDED') THEN RAISE EXCEPTION 'cancel_requires_active_or_suspended' USING ERRCODE='23514'; END IF;
        PERFORM api._live_instant(p_term_start, at); newstate:='CANCELLED'; ins_end:=span_end;
    WHEN 'PROPOSE_PAID' THEN newstate:='PROPOSED'; ins_end:=p_term_end;     -- a proposal never changes access; a new subscription starts (and stays) PROPOSED
    END CASE;
    -- A cut-over (inside the live tolerance, so never after now and never at or after the current row's end) must also fall after the current
    -- row's start: the narrowed row keeps a non-empty term.
    IF p_transition IN ('SUSPEND','CANCEL','RESUME_FREE') AND p_term_start<=cur.term_start THEN
        RAISE EXCEPTION 'cut_over_must_follow_the_current_term_start' USING ERRCODE='23514'; END IF;
    -- A suspension or cancellation covers the WHOLE live span (the current term and every already made renewal); its approval binds that end.
    IF newstate IN ('SUSPENDED','CANCELLED') AND (p_term_end IS DISTINCT FROM span_end OR p_plan<>cur.plan_version_id) THEN
        RAISE EXCEPTION 'cut_over_must_keep_term_end_and_plan' USING ERRCODE='23514'; END IF;
    -- Independent, single-use approval of the exact transition (requester and every approver differ from the executing actor).
    SELECT * INTO c FROM api._consume_effect_approval(p_subject, p_tenant, p_scope, 'TransitionPlatformSubscription', p_review, p_policy_version_id, dg);
    eff := jsonb_build_array(jsonb_build_object('kind','sas.subscription_term_history','id',tid::text));
    IF p_transition IN ('SUSPEND','CANCEL','RESUME_FREE') THEN
        cut := p_term_start;
        -- the current live row ends at the cut (with its PLAN entitlements)
        UPDATE sas.subscription_term_history x SET term_end=cut WHERE (x.tenant_id,x.id)=(p_tenant,cur.id);
        UPDATE sas.entitlement e SET valid_to=cut, version=e.version+1, updated_at=at
         WHERE e.tenant_id=p_tenant AND e.entitlement_source='PLAN' AND e.subscription_term_history_id=cur.id AND e.state='ACTIVE' AND e.valid_to>cut;
    END IF;
    IF p_transition IN ('SUSPEND','CANCEL') THEN
        -- every not-yet-started ACTIVE term (an already made renewal) is voided with its PLAN entitlements: nothing outlives the cut-over
        FOR v IN SELECT x.id FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription AND x.state='ACTIVE'
                   AND x.term_start>=cut AND x.id<>cur.id ORDER BY x.term_start LOOP
            UPDATE sas.subscription_term_history x SET state='CANCELLED' WHERE (x.tenant_id,x.id)=(p_tenant,v);
            eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.subscription_term_history','id',v::text,'change','VOIDED'));
            FOR eid IN UPDATE sas.entitlement e SET state='VOID', version=e.version+1, updated_at=at
                        WHERE e.tenant_id=p_tenant AND e.entitlement_source='PLAN' AND e.subscription_term_history_id=v AND e.state='ACTIVE' RETURNING e.id LOOP
                eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',eid::text,'change','VOIDED'));
            END LOOP;
        END LOOP;
    END IF;
    IF newstate IN ('ACTIVE','SUSPENDED') AND sas.tenant_live_term_overlaps(p_tenant, p_term_start, ins_end) THEN
        RAISE EXCEPTION 'tenant_has_an_overlapping_subscription_term' USING ERRCODE='23514'; END IF;
    IF s.id IS NULL THEN
        INSERT INTO sas.platform_subscription (id,tenant_id,version,created_at,updated_at,plan_version_id,term_start,term_end,state)
          VALUES (p_subscription,p_tenant,1,at,at,p_plan,p_term_start,ins_end,newstate);
    ELSE
        -- The row carries the CURRENT period. A proposal and a renewal (a future term) do not switch it before they start (invoicing reads it).
        UPDATE sas.platform_subscription x SET version=x.version+1, updated_at=at,
               plan_version_id=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.plan_version_id ELSE p_plan END,
               term_start=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.term_start ELSE p_term_start END,
               term_end=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.term_end ELSE ins_end END,
               state=CASE WHEN p_transition IN ('PROPOSE_PAID','RENEW_FREE') THEN x.state ELSE newstate END
         WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription);
    END IF;
    INSERT INTO sas.subscription_term_history (id,tenant_id,subscription_id,plan_version_id,term_start,term_end,state,terms_hash,effective_at,review_id)
      VALUES (tid,p_tenant,p_subscription,p_plan,p_term_start,ins_end,newstate,p.definition->>'artifact_hash',at,p_review);
    IF newstate='ACTIVE' THEN
        FOR k IN SELECT x FROM jsonb_array_elements_text(p.definition->'parameters'->'capability_keys') x ORDER BY 1 LOOP
            IF EXISTS (SELECT FROM sas.entitlement e WHERE e.tenant_id=p_tenant AND e.scope_id=p_scope AND e.capability_key=k AND e.entitlement_source='PLAN'
                       AND e.state<>'VOID' AND e.valid_from<ins_end AND p_term_start<coalesce(e.valid_to,'infinity')) THEN
                RAISE EXCEPTION 'capability_already_entitled_by_another_subscription' USING ERRCODE='23514'; END IF;
            eid := gen_random_uuid();
            INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
              VALUES (eid,p_tenant,1,at,at,p_plan,k,p_term_start,ins_end,'ACTIVE','PLAN',p_scope,'TransitionPlatformSubscription '||p_transition,NULL,tid,NULL);
            eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',eid::text));
        END LOOP;
    END IF;
    INSERT INTO sas.subscription_transition VALUES (gen_random_uuid(),p_tenant,p_subscription,p_transition,tid,p_review,p_policy_version_id,c.enforcement_id,
        w.actor_id,w.authority_decision_id,p_idempotency_key,h,eff,at);
    SELECT array_agg((e->>'id')::uuid) INTO ids FROM jsonb_array_elements(eff) e;
    SET CONSTRAINTS sas.plan_entitlement_requires_transition IMMEDIATE; SET CONSTRAINTS sas.plan_entitlement_requires_transition DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT p_subscription, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription)), ids, false;
END $$;

-- ---------------------------------------------------------------- 5b. platform-owner renewal branch (Lead decision: M045 resume deadlock)
-- A SUSPENDED tenant has no tenant writer (every tenant path proves an ACTIVE tenant, so TransitionPlatformSubscription is refused with the
-- existing 'authority held'), and M045 ResumeTenant re-checks a current ACTIVE term. This branch lets a live synthetic platform actor, on an
-- independent platform review (single use, bounded validity, reviewer still current), renew the term of a SUSPENDED INDEPENDENT tenant:
-- CONTINUE (the span is live: the new term starts where it ends) or LAPSED (the last recorded term was ACTIVE and has ended: the new term
-- starts now). Never a CANCELLED or SUSPENDED subscription, whether or not its span has ended. Same plan version only (B-14). It never changes sas.tenant (the tenant stays SUSPENDED until M045 resumes it). An ACTIVE tenant keeps its own approval route.
CREATE FUNCTION api._platform_renewal_digest(p_tenant uuid, p_subscription uuid, p_plan uuid, p_term_end timestamptz, p_expected_version bigint) RETURNS char(64)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT api._payload_hash(jsonb_build_object('action','RenewPlatformSubscription','tenant_id',p_tenant,'subscription_id',p_subscription,
        'plan_version_id',p_plan,'term_end',api._instant(p_term_end),'expected_version',p_expected_version))
$$;

CREATE FUNCTION api.renew_platform_subscription(p_subject text, p_tenant uuid, p_subscription uuid, p_plan uuid, p_term_end timestamptz,
    p_expected_version bigint, p_review_id uuid, p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, renewal_kind text, effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); prior sas.platform_subscription_renewal; at timestamptz; s sas.platform_subscription; p sas.plan_version; ts text; st text;
        last sas.subscription_term_history; start_at timestamptz; kind text; tid uuid:=gen_random_uuid(); eff jsonb; k text; eid uuid; ids uuid[]; sc uuid;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL OR p_subscription IS NULL OR p_plan IS NULL OR p_term_end IS NULL OR NOT isfinite(p_term_end) OR p_expected_version IS NULL
       OR p_expected_version<1 OR p_review_id IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'platform_renewal_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO a FROM api._platform_actor(p_subject, 'RenewPlatformSubscription');
    h := api._platform_renewal_digest(p_tenant, p_subscription, p_plan, p_term_end, p_expected_version);
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription_renewal:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM sas.platform_subscription_renewal x WHERE x.tenant_id=p_tenant AND x.idempotency_key=p_idempotency_key;
    IF FOUND THEN
        IF prior.actor_id<>a.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT coalesce(array_agg((e->>'id')::uuid),'{}') INTO ids FROM jsonb_array_elements(prior.effect_refs) e;
        RETURN QUERY SELECT prior.subscription_id, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,prior.subscription_id)),
                            prior.renewal_kind, ids, true; RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription:'||p_tenant::text, 0));
    at := clock_timestamp();
    PERFORM api._require_platform_review(p_review_id,'RenewPlatformSubscription',h,a.actor_id,'platform_renewal_review_not_independent_approval_of_this_request');
    IF EXISTS (SELECT FROM sas.platform_subscription_renewal x WHERE x.review_id=p_review_id) THEN
        RAISE EXCEPTION 'platform_renewal_review_already_consumed' USING ERRCODE='23505'; END IF;
    IF sas.current_tenant_class(p_tenant, at) IS DISTINCT FROM 'INDEPENDENT' THEN
        RAISE EXCEPTION 'HELD: platform subscription requires a current INDEPENDENT tenant class' USING ERRCODE='55000'; END IF;
    SELECT t.state INTO ts FROM sas.tenant t WHERE t.id=p_tenant;
    IF ts IS DISTINCT FROM 'SUSPENDED' THEN
        RAISE EXCEPTION 'HELD: the platform renewal branch serves only a SUSPENDED tenant; an ACTIVE tenant renews through TransitionPlatformSubscription' USING ERRCODE='55000'; END IF;
    SELECT * INTO s FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE='23503'; END IF;
    IF s.version<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    -- A renewal never reactivates a cancelled or suspended subscription (its span having ended changes nothing): that is the tenant's own
    -- RESUME_FREE or a new subscription, never this branch.
    IF s.state IN ('CANCELLED','SUSPENDED') THEN
        RAISE EXCEPTION 'platform_renewal_refused_for_a_cancelled_or_suspended_subscription' USING ERRCODE='23514'; END IF;
    -- CONTINUE while the subscription is ACTIVE now; LAPSED only when its last recorded term is an ACTIVE term that has ended (EXPIRED).
    st := sas.subscription_state_at(p_tenant, p_subscription, at);
    SELECT * INTO last FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription AND x.state='ACTIVE'
       ORDER BY x.term_end DESC, x.effective_at DESC LIMIT 1;
    IF st='ACTIVE' THEN
        kind := 'CONTINUE';
        SELECT max(x.term_end) INTO start_at FROM sas.subscription_term_history x WHERE x.tenant_id=p_tenant AND x.subscription_id=p_subscription
           AND x.state IN ('ACTIVE','SUSPENDED') AND x.term_end>at;
    ELSIF st='EXPIRED' THEN
        kind := 'LAPSED'; start_at := at;
    ELSE
        RAISE EXCEPTION 'platform_renewal_requires_an_active_or_lapsed_term' USING ERRCODE='23514';
    END IF;
    IF p_plan<>last.plan_version_id THEN
        RAISE EXCEPTION 'HELD: a renewal onto another plan version is a future-effective plan change (B-14)' USING ERRCODE='55000'; END IF;
    IF p_term_end<=start_at THEN RAISE EXCEPTION 'platform_renewal_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO p FROM sas.published_plan(p_plan, start_at);
    IF p.id IS NULL THEN RAISE EXCEPTION 'plan_not_published_or_not_effective' USING ERRCODE='23514'; END IF;
    IF p.term_kind<>'FREE' OR p.price<>0 THEN RAISE EXCEPTION 'free_transition_requires_zero_price_plan' USING ERRCODE='23514'; END IF;
    SELECT r.id INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.scope_kind='TENANT' AND r.valid_from<=at AND (r.valid_to IS NULL OR at<r.valid_to)
     ORDER BY r.valid_from DESC LIMIT 1;
    IF sc IS NULL THEN RAISE EXCEPTION 'tenant_not_active_with_root' USING ERRCODE='23503'; END IF;
    IF sas.tenant_live_term_overlaps(p_tenant, start_at, p_term_end) THEN
        RAISE EXCEPTION 'tenant_has_an_overlapping_subscription_term' USING ERRCODE='23514'; END IF;
    UPDATE sas.platform_subscription x SET version=x.version+1, updated_at=at,
           plan_version_id=CASE WHEN kind='LAPSED' THEN p_plan ELSE x.plan_version_id END,
           term_start=CASE WHEN kind='LAPSED' THEN start_at ELSE x.term_start END,
           term_end=CASE WHEN kind='LAPSED' THEN p_term_end ELSE x.term_end END,
           state=CASE WHEN kind='LAPSED' THEN 'ACTIVE' ELSE x.state END
     WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription);
    INSERT INTO sas.subscription_term_history (id,tenant_id,subscription_id,plan_version_id,term_start,term_end,state,terms_hash,effective_at,review_id,platform_review_id)
      VALUES (tid,p_tenant,p_subscription,p_plan,start_at,p_term_end,'ACTIVE',p.definition->>'artifact_hash',at,NULL,p_review_id);
    eff := jsonb_build_array(jsonb_build_object('kind','sas.subscription_term_history','id',tid::text));
    FOR k IN SELECT x FROM jsonb_array_elements_text(p.definition->'parameters'->'capability_keys') x ORDER BY 1 LOOP
        IF EXISTS (SELECT FROM sas.entitlement e WHERE e.tenant_id=p_tenant AND e.scope_id=sc AND e.capability_key=k AND e.entitlement_source='PLAN'
                   AND e.state<>'VOID' AND e.valid_from<p_term_end AND start_at<coalesce(e.valid_to,'infinity')) THEN
            RAISE EXCEPTION 'capability_already_entitled_by_another_subscription' USING ERRCODE='23514'; END IF;
        eid := gen_random_uuid();
        INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
          VALUES (eid,p_tenant,1,at,at,p_plan,k,start_at,p_term_end,'ACTIVE','PLAN',sc,'RenewPlatformSubscription '||kind,NULL,tid,NULL);
        eff := eff || jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',eid::text));
    END LOOP;
    INSERT INTO sas.platform_subscription_renewal VALUES (gen_random_uuid(),p_tenant,p_subscription,tid,kind,ts,a.actor_id,a.grant_id,p_review_id,p_idempotency_key,h,eff,at);
    SELECT array_agg((e->>'id')::uuid) INTO ids FROM jsonb_array_elements(eff) e;
    SET CONSTRAINTS sas.plan_entitlement_requires_transition IMMEDIATE; SET CONSTRAINTS sas.plan_entitlement_requires_transition DEFERRED;   -- run the commit-time check now, as the definer
    RETURN QUERY SELECT p_subscription, (SELECT x.state FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_tenant,p_subscription)), kind, ids, false;
END $$;

-- ---------------------------------------------------------------- 6. invoice / settlement / issuer physical contracts (no writer admitted: B-8, B-9)
CREATE TABLE sas.issuer_binding (
    id uuid PRIMARY KEY,
    issuer_tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    issuer_entity_id uuid NOT NULL,
    jurisdiction_key text NOT NULL CHECK (jurisdiction_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    base_currency char(3) NOT NULL CHECK (base_currency COLLATE "C" ~ '^[A-Z]{3}$'),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    effective_to timestamptz CHECK (isfinite(effective_to) AND effective_to>effective_from),
    review_id uuid NOT NULL,
    UNIQUE (issuer_tenant_id,issuer_entity_id,effective_from),
    FOREIGN KEY (issuer_tenant_id,issuer_entity_id) REFERENCES org.legal_entity(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (issuer_tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    EXCLUDE USING gist (iam.tenant_identity_range(issuer_tenant_id,issuer_tenant_id,'[]') WITH &&,
        sas.entitlement_key_range(jurisdiction_key,jurisdiction_key,'[]') WITH &&, tstzrange(effective_from,effective_to,'[)') WITH &&)
);
CREATE INDEX issuer_binding_review ON sas.issuer_binding(issuer_tenant_id,review_id);
CREATE TABLE sas.platform_invoice (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    subscription_id uuid NOT NULL,
    invoice_code text NOT NULL CHECK (invoice_code COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    period_start date NOT NULL,
    period_end date NOT NULL CHECK (period_end>=period_start),
    amount numeric(38,8) NOT NULL,
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    state text NOT NULL CHECK (state IN ('RECORDED','HELD','VOID')),
    issuer_binding_id uuid NOT NULL REFERENCES sas.issuer_binding(id) ON DELETE RESTRICT,
    basis_hash char(64) NOT NULL CHECK (basis_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    net_amount numeric(38,8) NOT NULL CHECK (net_amount>=0),
    tax_amount numeric(38,8) NOT NULL CHECK (tax_amount>=0),
    gross_amount numeric(38,8) NOT NULL CHECK (gross_amount=net_amount+tax_amount AND amount=gross_amount),
    original_invoice_id uuid,
    UNIQUE (tenant_id,id), UNIQUE (tenant_id,invoice_code),
    FOREIGN KEY (tenant_id,subscription_id) REFERENCES sas.platform_subscription(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,original_invoice_id) REFERENCES sas.platform_invoice(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX platform_invoice_subscription ON sas.platform_invoice(tenant_id,subscription_id);
CREATE INDEX platform_invoice_issuer ON sas.platform_invoice(issuer_binding_id);
CREATE INDEX platform_invoice_original ON sas.platform_invoice(tenant_id,original_invoice_id);
CREATE TABLE sas.platform_invoice_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    platform_invoice_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no>0),
    term_history_id uuid NOT NULL,
    charge_kind text NOT NULL CHECK (charge_kind IN ('BASE','SEAT','USAGE','PRORATION','TAX','CREDIT')),
    quantity numeric NOT NULL, unit_price numeric NOT NULL, net_amount numeric NOT NULL, tax_amount numeric NOT NULL,
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    basis_hash text NOT NULL CHECK (basis_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    UNIQUE (tenant_id,platform_invoice_id,line_no),
    FOREIGN KEY (tenant_id,platform_invoice_id) REFERENCES sas.platform_invoice(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,term_history_id) REFERENCES sas.subscription_term_history(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX platform_invoice_line_term ON sas.platform_invoice_line(tenant_id,term_history_id);
CREATE TABLE sas.platform_settlement (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version>=0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at>=created_at),
    platform_invoice_id uuid NOT NULL,
    amount numeric(36,8) NOT NULL CHECK (amount>0),
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    settlement_kind text NOT NULL CHECK (settlement_kind IN ('VERIFIED_RECEIPT','VERIFIED_REFUND','CREDIT_NOTE')),
    evidence_id uuid NOT NULL,
    source_key text NOT NULL CHECK (source_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    review_id uuid NOT NULL,
    state text NOT NULL CHECK (state IN ('RECORDED','HELD')),
    settlement_channel text CHECK (settlement_channel IN ('CASH','MANUAL_BANK','PROVIDER')),
    original_settlement_id uuid,
    issuer_binding_id uuid NOT NULL REFERENCES sas.issuer_binding(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id,id), UNIQUE (issuer_binding_id,source_key),
    CONSTRAINT settlement_kind_shape CHECK (
        (settlement_kind='VERIFIED_RECEIPT' AND settlement_channel IS NOT NULL AND original_settlement_id IS NULL)
     OR (settlement_kind='VERIFIED_REFUND' AND settlement_channel IS NOT NULL AND original_settlement_id IS NOT NULL)
     OR (settlement_kind='CREDIT_NOTE' AND settlement_channel IS NULL AND original_settlement_id IS NULL)),
    FOREIGN KEY (tenant_id,platform_invoice_id) REFERENCES sas.platform_invoice(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,evidence_id) REFERENCES ops.evidence_artifact(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,review_id) REFERENCES pol.review_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,original_settlement_id) REFERENCES sas.platform_settlement(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX platform_settlement_invoice ON sas.platform_settlement(tenant_id,platform_invoice_id);
CREATE INDEX platform_settlement_evidence ON sas.platform_settlement(tenant_id,evidence_id);
CREATE INDEX platform_settlement_review ON sas.platform_settlement(tenant_id,review_id);
CREATE INDEX platform_settlement_original ON sas.platform_settlement(tenant_id,original_settlement_id);
CREATE TABLE sas.issuer_posting_receipt (
    id uuid PRIMARY KEY,
    subscriber_tenant_id uuid NOT NULL,
    platform_invoice_id uuid NOT NULL,
    settlement_id uuid,
    issuer_binding_id uuid NOT NULL REFERENCES sas.issuer_binding(id) ON DELETE RESTRICT,
    issuer_occurrence_id uuid NOT NULL,
    effect_kind text NOT NULL CHECK (effect_kind IN ('INVOICE','RECEIPT','REFUND','CREDIT','REVERSAL')),
    source_key text NOT NULL CHECK (source_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    commit_hash text NOT NULL CHECK (commit_hash COLLATE "C" ~ '^[a-f0-9]{64}$'),
    issuer_tenant_id uuid NOT NULL,
    UNIQUE (issuer_binding_id,effect_kind,source_key),
    FOREIGN KEY (subscriber_tenant_id,platform_invoice_id) REFERENCES sas.platform_invoice(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (subscriber_tenant_id,settlement_id) REFERENCES sas.platform_settlement(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (issuer_tenant_id,issuer_occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX issuer_posting_invoice ON sas.issuer_posting_receipt(subscriber_tenant_id,platform_invoice_id);
CREATE INDEX issuer_posting_settlement ON sas.issuer_posting_receipt(subscriber_tenant_id,settlement_id);
CREATE INDEX issuer_posting_occurrence ON sas.issuer_posting_receipt(issuer_tenant_id,issuer_occurrence_id);
-- Issuer FIN/PAY posting is a downstream hold (B-9): every insert into these five tables is refused for every role.
CREATE FUNCTION sas.hold_platform_billing_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)' USING ERRCODE='55000'; END $$;
REVOKE ALL ON FUNCTION sas.hold_platform_billing_writer() FROM PUBLIC;

-- ---------------------------------------------------------------- 7. IssuePlatformInvoice / RecordPlatformSettlement: exact branch routing
CREATE FUNCTION api.issue_platform_invoice(p_subject text, p_subscription_tenant uuid, p_subscription uuid, p_period_start timestamptz, p_period_end timestamptz,
    p_invoice_key text, p_review_id uuid, p_issuer_entity_id uuid, p_invoice_basis_version_id uuid)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; s sas.platform_subscription; p sas.plan_version; fs text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    SELECT * INTO a FROM api._platform_actor(p_subject,'IssuePlatformInvoice');
    IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end<=p_period_start OR p_invoice_key IS NULL OR p_invoice_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_review_id IS NULL OR p_issuer_entity_id IS NULL OR p_invoice_basis_version_id IS NULL THEN
        RAISE EXCEPTION 'invoice_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO s FROM sas.platform_subscription x WHERE (x.tenant_id,x.id)=(p_subscription_tenant,p_subscription);
    IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE='23503'; END IF;
    SELECT * INTO p FROM sas.plan_version x WHERE x.id=s.plan_version_id;
    IF p.term_kind='FREE' THEN
        -- D-04 (Owner): the plan VERSION's own parameter selects the document. No default: a version without it is refused.
        fs := p.definition->'parameters'->>'free_statement';
        IF fs IS NULL THEN RAISE EXCEPTION 'free_statement_not_configured' USING ERRCODE='23514'; END IF;
        IF fs='ZERO_INFORMATIONAL' THEN
            RAISE EXCEPTION 'HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)' USING ERRCODE='55000'; END IF;
        RETURN QUERY SELECT NULL::uuid,'NOT_APPLICABLE'::text,'{}'::uuid[],'FREE plan: no payable, no document (D-04 NO_PAYABLE)'::text; RETURN;
    END IF;
    IF NOT sas.activation_lane_active('COMMERCIAL_BILLING', clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: COMMERCIAL_BILLING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    RAISE EXCEPTION 'HELD: issuer binding and FIN/PAY posting not admitted (B-8, B-9)' USING ERRCODE='55000';
END $$;

CREATE FUNCTION api.record_platform_settlement(p_subject text, p_tenant uuid, p_platform_invoice_id uuid, p_amount text, p_currency text, p_settlement_kind text,
    p_evidence_id uuid, p_source_key text, p_review_id uuid, p_issuer_entity_id uuid, p_settlement_channel text, p_original_settlement_id uuid)
RETURNS TABLE (subject_ref uuid, state text, effect_refs uuid[], reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM api._platform_actor(p_subject,'RecordPlatformSettlement');
    IF p_platform_invoice_id IS NULL OR p_amount IS NULL OR p_amount COLLATE "C" !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,8})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Z]{3}$'
       OR p_evidence_id IS NULL OR p_source_key IS NULL OR p_source_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' OR p_review_id IS NULL OR p_issuer_entity_id IS NULL
       OR p_settlement_kind IS NULL OR NOT coalesce(
            (p_settlement_kind='VERIFIED_RECEIPT' AND p_settlement_channel IN ('CASH','MANUAL_BANK','PROVIDER') AND p_original_settlement_id IS NULL)
         OR (p_settlement_kind='VERIFIED_REFUND' AND p_settlement_channel IN ('CASH','MANUAL_BANK','PROVIDER') AND p_original_settlement_id IS NOT NULL)
         OR (p_settlement_kind='CREDIT_NOTE' AND p_settlement_channel IS NULL AND p_original_settlement_id IS NULL), false) THEN
        RAISE EXCEPTION 'settlement_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_amount::numeric=0 THEN RAISE EXCEPTION 'settlement_amount_must_be_positive (FREE yields no payable)' USING ERRCODE='23514'; END IF;
    -- Channel switch (D-05). PROVIDER needs the PROVIDER lane; CASH/MANUAL_BANK/CREDIT_NOTE need the COMMERCIAL_BILLING lane. With the lanes ON
    -- (synthetic only) the next prerequisite refuses: no platform invoice can exist, and issuer posting is not admitted (B-8, B-9).
    IF p_settlement_channel='PROVIDER' AND NOT sas.activation_lane_active('PROVIDER', clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: PROVIDER lane is not ACTIVE (no activated adapter)' USING ERRCODE='55000'; END IF;
    IF NOT sas.activation_lane_active('COMMERCIAL_BILLING', clock_timestamp()) THEN
        RAISE EXCEPTION 'HELD: COMMERCIAL_BILLING lane is not ACTIVE' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.platform_invoice i WHERE (i.tenant_id,i.id)=(p_tenant,p_platform_invoice_id)) THEN
        RAISE EXCEPTION 'platform_invoice_not_found' USING ERRCODE='23503'; END IF;
    RAISE EXCEPTION 'HELD: settlement posting to issuer legal books not admitted (B-9)' USING ERRCODE='55000';
END $$;

-- ---------------------------------------------------------------- 8. privileges, RLS, append-only
DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['platform_command_review','synthetic_lane_transition','independent_provisioning','plan_publication','subscription_transition',
                             'platform_subscription_renewal','issuer_binding','platform_invoice','platform_invoice_line','platform_settlement','issuer_posting_receipt'] LOOP
        EXECUTE format('ALTER TABLE sas.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE sas.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON sas.%I FROM PUBLIC',t);
        EXECUTE format('GRANT SELECT ON sas.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_select ON sas.%I FOR SELECT TO c10_definer USING (true)',t);
        EXECUTE format('CREATE TRIGGER retain_history BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['issuer_binding','platform_invoice','platform_invoice_line','platform_settlement','issuer_posting_receipt'] LOOP
        EXECUTE format('CREATE TRIGGER held_platform_billing_writer BEFORE INSERT ON sas.%I FOR EACH STATEMENT EXECUTE FUNCTION sas.hold_platform_billing_writer()',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['platform_command_review','synthetic_lane_transition','independent_provisioning','plan_publication','subscription_transition',
                             'platform_subscription_renewal'] LOOP
        EXECUTE format('GRANT INSERT ON sas.%I TO c10_definer',t);
        EXECUTE format('CREATE POLICY c10_definer_insert ON sas.%I FOR INSERT TO c10_definer WITH CHECK (true)',t);
    END LOOP;
END $$;
GRANT INSERT ON sas.activation_policy_version TO c10_definer;
CREATE POLICY c10_definer_insert_synthetic_lane ON sas.activation_policy_version FOR INSERT TO c10_definer
    WITH CHECK (platform_review_id IS NULL AND registered_scope_id IS NULL AND lane_key IN ('INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PROVIDER'));
GRANT INSERT ON sas.tenant_class_history TO c10_definer;
CREATE POLICY c10_definer_insert_independent ON sas.tenant_class_history FOR INSERT TO c10_definer WITH CHECK (tenant_class='INDEPENDENT');
GRANT INSERT ON sas.plan_version TO c10_definer;
CREATE POLICY c10_definer_insert_platform_plan ON sas.plan_version FOR INSERT TO c10_definer WITH CHECK (definition->>'family'='PLATFORM_PLAN');
GRANT INSERT, UPDATE ON sas.platform_subscription TO c10_definer;
CREATE POLICY c10_definer_insert ON sas.platform_subscription FOR INSERT TO c10_definer WITH CHECK (true);
CREATE POLICY c10_definer_update ON sas.platform_subscription FOR UPDATE TO c10_definer USING (true) WITH CHECK (true);
GRANT INSERT, UPDATE (term_end, state) ON sas.subscription_term_history TO c10_definer;
CREATE POLICY c10_definer_insert ON sas.subscription_term_history FOR INSERT TO c10_definer WITH CHECK (state<>'EXPIRED');
CREATE POLICY c10_definer_update ON sas.subscription_term_history FOR UPDATE TO c10_definer USING (state IN ('ACTIVE','SUSPENDED'))
    WITH CHECK (state IN ('ACTIVE','SUSPENDED','CANCELLED'));
GRANT INSERT, UPDATE (valid_to, version, updated_at, state) ON sas.entitlement TO c10_definer;
CREATE POLICY c10_definer_insert_plan ON sas.entitlement FOR INSERT TO c10_definer WITH CHECK (entitlement_source='PLAN');
CREATE POLICY c10_definer_close_plan ON sas.entitlement FOR UPDATE TO c10_definer USING (entitlement_source='PLAN') WITH CHECK (entitlement_source='PLAN');

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_platform_authority','_platform_actor','_platform_review_capability','review_platform_command','_require_platform_review',
                               '_lane_request_digest','transition_activation_lane','_independent_provisioning_digest',
                               'provision_independent_tenant','_plan_request_digest','publish_platform_plan','_subscription_transition_digest',
                               'transition_platform_subscription','_platform_renewal_digest','renew_platform_subscription',
                               'issue_platform_invoice','record_platform_settlement') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
