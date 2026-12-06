-- 045 Tenant suspension: SuspendTenant / ResumeTenant (B02 M045; CHILD-M045 design, ported by the B02 Lead lane, 2026-12-06).
-- Sources: 02_COMMAND_DESIGN_CANDIDATE.json /commands/102 SuspendTenant, /commands/282 ResumeTenant (atomic source
-- C10-DETAIL-GOV-001-tenant-lifecycle); 01_TABLE_DESIGN_CANDIDATE.json tables[386] sas.tenant ("ACTIVE/SUSPENDED/OFFBOARD_PENDING/CLOSED;
-- platform-only provisioning"), tables[387] sas.tenant_class_history; Owner record CR-B02-LEAD-01-OWNER-APPROVAL-M042-M047-RECORD-01;
-- CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01. SYNTHETIC-RUNTIME scope only: nothing here is applied to a hosted or Protected DEV database.
-- DEPENDS ON the final 044 (cd6ac99) only through: sas.current_tenant_class(uuid,timestamptz), sas.subscription_state_at(uuid,uuid,timestamptz),
-- sas.platform_subscription / sas.subscription_term_history, PLAN entitlements (written only by 044's subscription writers), the OWNED
-- portfolio membership of sas.tenant_class_history, the live synthetic platform authority (api._platform_actor, sas.grant_is_live_synthetic)
-- and, for a suspended INDEPENDENT tenant whose term lapsed, 044's platform renewal branch (api.renew_platform_subscription). Every use is
-- marked [DEP-044]; the precondition block refuses to apply without them.
--
-- WHAT THIS MIGRATION DOES
--   * Tenant lifecycle with append-only history: sas.tenant_lifecycle (SUSPEND / RESUME, contiguous, never backdated, never rewritten).
--     sas.tenant.state stays the single read surface (iam.current_root_membership, org.current_entity_scope, api.support_access ...) but
--     becomes a PROJECTION: a change into or out of SUSPENDED is refused for every writer, the database owner included, unless the
--     matching lifecycle event of exactly the next tenant version exists (trigger). Other states (RESERVED -> ACTIVE provisioning,
--     OFFBOARD_PENDING, CLOSED) are untouched by this migration (B09).
--   * SuspendTenant, two branches (actor_classes "platform owner or consented tenant administrator per action"):
--       - tenant administrator (api.suspend_tenant): current tenant-root grant for SuspendTenant (api._mint); basis TENANT_ADMINISTRATOR;
--       - platform owner (api.platform_suspend_tenant): COMMERCIAL suspension, only for a tenant whose current class is INDEPENDENT [DEP-044];
--         an OWNED_EMPIRE tenant is refused HELD (07E19: "Owned commercial suspension has no authority"; the separate explicit
--         security/operational hold has no contract). Authority: 044's api._platform_actor (Lead decision: reuse it), i.e. a PLATFORM-scoped
--         grant under the head root classified under THIS database's live M039 marker; an operational root or grant, a dead marker and no
--         grant all fail closed with the uniform 42501 'platform_authority_not_current' (platform root trust HOLD on Protected DEV).
--     expected_version is optional on SuspendTenant (the /102 request has none; a stated one is checked), as PauseSite (038). Lead decision.
--   * ResumeTenant, platform owner with an explicit TENANT-scoped platform grant for exactly this tenant (the same live synthetic proof as
--     044's api._platform_authority, for a TENANT-scoped grant: api._platform_tenant_actor), review and
--     reconciliations as same-tenant evidence artifacts, expected version mandatory, current class re-checked: INDEPENDENT needs a current
--     ACTIVE qualifying term with a current PLAN entitlement [DEP-044]; OWNED_EMPIRE needs its current CERTIFIED portfolio membership.
--     Nothing is revived: revoked support grants, revoked authority grants and ended memberships stay as they are.
--     Review independence, as far as this schema can prove it: when the review artifact has a recorded registrant
--     (ops.artifact_provenance.origin_actor_id), that registrant must be neither the resuming actor nor the actor of the suspension being
--     lifted (42501 tenant_resume_review_not_independent; re-proved by the history trigger). An artifact without a recorded registrant
--     proves nothing about its author: a signed reviewer identity does not exist yet (OPEN OWNER QUESTION Q-2; not invented here).
--   * D1 SUPPORT_LIFECYCLE (042) applied to tenant suspension: every open support grant of the tenant bound to TERMINAL is revoked
--     (cause TENANT_SUSPENDED, bound setting version recorded); REVERSIBLE and legacy (pre-042, unbound) grants are only withheld
--     (TENANT_NOT_ACTIVE, unchanged 038/042 behaviour) and answer again after ResumeTenant while still valid. No new switch.
--   * Amends 042: sas.support_revocation cause / setting / authority CHECKs (the generated 042 CHECK name is asserted before it is dropped),
--     sas.support_revocation_in_order(), api._revoke_site_support generalised as api._revoke_support (042 signature and ACL kept).
-- Effects: tenant lifecycle and the support revocations above only. No subscription, entitlement, invoice, membership, grant, scope,
-- business or site row is changed; nothing is deleted; no other tenant is touched.
-- House style of 038-044: SECURITY DEFINER api.* owned by c10_definer, search_path pinned, verified subject first, READ COMMITTED,
-- exclusive authority barrier FIRST, per-actor idempotency key plus payload hash, forced RLS, explicit REVOKE/GRANT; no new SECURITY DEFINER
-- outside api; no new switch (D1 is reused).
--
-- INDEPENDENT REVIEW FIXES (on 99b44e3)
--   M1 projection guard: every version change of sas.tenant is +1 (no rewind, owner and definer alike); entering or leaving SUSPENDED needs
--      the LATEST lifecycle event, of the matching kind, at exactly the new version.
--   S1 resume review: registered after the suspension it lifts (sas.resume_review_fresh), used once (unique), never a reconciliation.
--   S2 _tenant_transition takes 044's 'sas.platform_subscription:<tenant>' lock before it reads the tenant (same order as 044).
--   S3 tenant-administrator SuspendTenant of a class-unresolved tenant: 55000 HELD (it could never be resumed).
--   C1 no tenant row is created SUSPENDED; C2 one lifecycle event per tenant-administrator decision; C3 reconciliation set sorted.
--
-- OPEN OWNER QUESTIONS (disclosed, not decided here)
--   Q-1 The tenant-administrator SuspendTenant branch is implemented as designed (the /102 contract allows it; synthetic only). A
--       self-suspension locks the tenant until a platform ResumeTenant, and that resume is refused outside a live synthetic marker (H-45-5). Whether
--       this branch ships before any hosted apply is an open Owner question.
--   Q-2 Resume reviewer independence beyond the recorded registrant (OD-04 "self review denied") needs a signed reviewer identity that the
--       schema does not have.
-- HELD (refused fail-closed, disclosed)
--   H-45-2 SuspendTenant.policy_version_id: no tenant-lifecycle policy family; interim I-45-1 (a same-tenant TENANT-root policy version in
--          force at the effective instant is recorded, not interpreted).
--   H-45-3 security/operational hold of an OWNED tenant: no contract; the platform suspension of an OWNED tenant is refused 55000 HELD.
--   H-45-4 future-dated suspension: no executor; effective time must be live (5 s), backdating refused.
--   H-45-5 the platform branch outside a live synthetic marker (Protected DEV, operational root or grant, restored copy): refused with 044's
--          uniform 42501 platform_authority_not_current (the draft's separate 55000 HELD for an operational root is replaced by the 044
--          refusal, Lead decision of a4f7679: reuse _platform_authority).
--   H-45-6 ExportAndOffboard / OFFBOARD_PENDING / CLOSED from SUSPENDED and legal holds (B09): a SUSPENDED tenant can only be RESUMED here;
--          a suspension whose basis is not COMMERCIAL or TENANT_ADMINISTRATOR (including a tenant already SUSPENDED before 045, which has
--          no history) has no admitted resolution path (55000 HELD).
--   044-dependent: a commercially suspended INDEPENDENT tenant whose term lapsed cannot be renewed by its own administrators (every tenant
--          path needs an ACTIVE tenant) and cannot be resumed (23514 tenant_entitlement_not_current) until 044's platform renewal branch
--          (api.renew_platform_subscription, SUSPENDED tenants only) renews the term; then ResumeTenant re-checks it as usual.
--          The resume check agrees with 044 cd6ac99: it needs a covering ACTIVE term row whose subscription state at the instant is
--          ACTIVE (sas.subscription_state_at) and an ACTIVE PLAN entitlement of that term; a CANCELLED, SUSPENDED or EXPIRED subscription
--          is refused (23514 tenant_entitlement_not_current). 044 renews only an EXPIRED (ended ACTIVE) term, so a suspended INDEPENDENT
--          tenant whose subscription is CANCELLED or SUSPENDED has no resolution path today (residual, disclosed; a platform path for
--          it is a 044/Owner decision).

-- ------------------------------------------------------------------ 0. preconditions
DO $$ BEGIN
    IF to_regclass('sas.support_revocation') IS NULL OR to_regprocedure('api._revoke_site_support(uuid,uuid,text,uuid,uuid,uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '045 requires 042' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('sas.current_tenant_class(uuid,timestamptz)') IS NULL OR to_regprocedure('sas.subscription_state_at(uuid,uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '045 requires 044 (sas.current_tenant_class, sas.subscription_state_at)' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._platform_actor(text,text)') IS NULL OR to_regprocedure('sas.grant_is_live_synthetic(uuid)') IS NULL
       OR to_regprocedure('api.renew_platform_subscription(text,uuid,uuid,uuid,timestamptz,bigint,uuid,text)') IS NULL THEN
        RAISE EXCEPTION '045 requires the final 044 (api._platform_actor, sas.grant_is_live_synthetic, api.renew_platform_subscription)' USING ERRCODE='55000'; END IF;
END $$;

-- ------------------------------------------------------------------ 1. tenant lifecycle history
CREATE TABLE sas.tenant_lifecycle (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    seq integer NOT NULL CHECK (seq >= 1),
    kind text NOT NULL CHECK (kind IN ('SUSPEND','RESUME')),
    basis text CHECK (basis IN ('COMMERCIAL','TENANT_ADMINISTRATOR')),      -- SUSPEND only; why the tenant is suspended
    tenant_class text CHECK (tenant_class IN ('OWNED_EMPIRE','INDEPENDENT')), -- class resolved at the event (NULL: none)
    effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
    observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
    reason text CHECK (char_length(reason) BETWEEN 1 AND 4000),
    policy_version_id uuid,
    review_id uuid,
    reconciliation_ids uuid[],
    resume_basis_kind text CHECK (resume_basis_kind IN ('SUBSCRIPTION_TERM','OWNED_MEMBERSHIP')),
    resume_basis_ref uuid,
    branch text NOT NULL CHECK (branch IN ('TENANT','PLATFORM')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid,                  -- TENANT branch: the actor's own allowed decision at the tenant root
    platform_grant_id uuid,                      -- PLATFORM branch: checked by trigger (no FK onto platform trust tables)
    root_trust_record_id uuid,
    tenant_version bigint NOT NULL CHECK (tenant_version >= 1),   -- sas.tenant.version after this event
    idempotency_key text NOT NULL CHECK (idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$'),
    payload_hash char(64) NOT NULL CHECK (payload_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, seq),
    UNIQUE (tenant_id, tenant_version),
    UNIQUE (tenant_id, idempotency_key),
    CHECK (effective_at <= observed_at),
    CONSTRAINT tenant_lifecycle_parity CHECK ((seq % 2 = 1) = (kind = 'SUSPEND')),
    CONSTRAINT tenant_lifecycle_shape CHECK (
        (kind='SUSPEND' AND basis IS NOT NULL AND reason IS NOT NULL AND policy_version_id IS NOT NULL
            AND review_id IS NULL AND reconciliation_ids IS NULL AND resume_basis_kind IS NULL AND resume_basis_ref IS NULL)
     OR (kind='RESUME' AND basis IS NULL AND reason IS NULL AND policy_version_id IS NULL AND review_id IS NOT NULL
            AND cardinality(reconciliation_ids) BETWEEN 1 AND 1000 AND array_position(reconciliation_ids, NULL) IS NULL
            AND (resume_basis_kind IS NULL) = (resume_basis_ref IS NULL) AND resume_basis_kind IS NOT NULL)),
    CONSTRAINT tenant_lifecycle_review_not_reconciliation CHECK (review_id IS NULL OR NOT (review_id = ANY (reconciliation_ids))),
    CONSTRAINT tenant_lifecycle_branch CHECK (
        (branch='TENANT' AND authority_decision_id IS NOT NULL AND platform_grant_id IS NULL AND root_trust_record_id IS NULL
            AND kind='SUSPEND' AND basis='TENANT_ADMINISTRATOR')
     OR (branch='PLATFORM' AND authority_decision_id IS NULL AND platform_grant_id IS NOT NULL AND root_trust_record_id IS NOT NULL
            AND (kind='RESUME' OR (basis='COMMERCIAL' AND tenant_class='INDEPENDENT')))),
    FOREIGN KEY (tenant_id, policy_version_id) REFERENCES pol.policy_version(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, review_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX tenant_lifecycle_policy_fk ON sas.tenant_lifecycle (tenant_id, policy_version_id) WHERE policy_version_id IS NOT NULL;
-- A resume review is used once; a tenant-administrator decision backs one event (review fixes S1, C2).
CREATE UNIQUE INDEX tenant_lifecycle_review_once ON sas.tenant_lifecycle (tenant_id, review_id) WHERE review_id IS NOT NULL;
CREATE UNIQUE INDEX tenant_lifecycle_decision_once ON sas.tenant_lifecycle (tenant_id, authority_decision_id) WHERE authority_decision_id IS NOT NULL;
CREATE INDEX tenant_lifecycle_actor_fk ON sas.tenant_lifecycle (actor_id);

-- A resume review is fresh when its artifact, and its provenance where one is recorded, were registered after the suspension it lifts was
-- observed. These are the registration instants the evidence writers record (the schema has no signed registration time: see Q-2).
CREATE FUNCTION sas.resume_review_fresh(p_tenant uuid, p_review uuid, p_suspended_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT p_suspended_at IS NOT NULL
       AND EXISTS (SELECT FROM ops.evidence_artifact a WHERE a.tenant_id=p_tenant AND a.id=p_review AND a.created_at>p_suspended_at)
       AND NOT EXISTS (SELECT FROM ops.artifact_provenance v WHERE v.tenant_id=p_tenant AND v.artifact_id=p_review AND v.recorded_at<=p_suspended_at);
END;
REVOKE ALL ON FUNCTION sas.resume_review_fresh(uuid,uuid,timestamptz) FROM PUBLIC;

-- Every writer (not only the api functions): contiguous history from the tenant's current projected state and version, never before an
-- event already observed, an admitted suspension basis to resume, and the event's own authority (TENANT: the actor's allowed SuspendTenant
-- decision at the tenant root; PLATFORM: the actor's current platform grant for the exact capability and scope, classified under THIS
-- database's live synthetic marker (044 sas.grant_is_live_synthetic): SuspendTenant PLATFORM-scoped, ResumeTenant TENANT-scoped to this tenant).
CREATE FUNCTION sas.require_tenant_lifecycle_event() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t sas.tenant; last sas.tenant_lifecycle; g sas.platform_authority_grant;
BEGIN
    SELECT * INTO t FROM sas.tenant x WHERE x.id=NEW.tenant_id;
    SELECT * INTO last FROM sas.tenant_lifecycle l WHERE l.tenant_id=NEW.tenant_id ORDER BY l.seq DESC LIMIT 1;
    IF NEW.seq <> coalesce(last.seq,0)+1 OR NEW.tenant_version <> t.version+1
       OR t.state IS DISTINCT FROM (CASE NEW.kind WHEN 'SUSPEND' THEN 'ACTIVE' ELSE 'SUSPENDED' END) THEN
        RAISE EXCEPTION 'tenant_lifecycle_not_contiguous' USING ERRCODE='23514'; END IF;
    IF NEW.effective_at < coalesce(last.observed_at, t.created_at) OR NEW.observed_at > clock_timestamp() THEN
        RAISE EXCEPTION 'tenant_lifecycle_out_of_order' USING ERRCODE='23514'; END IF;
    IF NEW.kind='RESUME' AND (last.basis IS NULL OR last.basis NOT IN ('COMMERCIAL','TENANT_ADMINISTRATOR')) THEN
        RAISE EXCEPTION 'tenant_lifecycle_basis_not_resumable' USING ERRCODE='23514'; END IF;
    -- Review independence as far as the schema records it: the review's registrant is neither this actor nor the suspending actor.
    IF NEW.kind='RESUME' AND EXISTS (SELECT FROM ops.artifact_provenance v WHERE v.tenant_id=NEW.tenant_id AND v.artifact_id=NEW.review_id
                                       AND v.origin_actor_id IN (NEW.actor_id, last.actor_id)) THEN
        RAISE EXCEPTION 'tenant_resume_review_not_independent' USING ERRCODE='23514'; END IF;
    -- Freshness: the review is registered after the suspension it lifts was observed (artifact and, when recorded, its provenance).
    IF NEW.kind='RESUME' AND NOT sas.resume_review_fresh(NEW.tenant_id, NEW.review_id, last.observed_at) THEN
        RAISE EXCEPTION 'tenant_resume_review_not_fresh' USING ERRCODE='23514'; END IF;
    IF NEW.branch='TENANT' THEN
        IF NOT EXISTS (SELECT FROM iam.scope_decision d JOIN iam.scope_registry r ON r.tenant_id=d.tenant_id AND r.id=d.scope_id AND r.scope_kind='TENANT'
                        WHERE d.tenant_id=NEW.tenant_id AND d.id=NEW.authority_decision_id AND d.principal_id=NEW.actor_id
                          AND d.action_key='SuspendTenant' AND d.allowed AND d.decided_at <= NEW.observed_at) THEN
            RAISE EXCEPTION 'tenant lifecycle event requires the actor''s own SuspendTenant decision at the tenant root' USING ERRCODE='23514'; END IF;
    ELSE
        SELECT * INTO g FROM sas.platform_authority_grant x WHERE x.id=NEW.platform_grant_id;
        IF g.id IS NULL OR g.principal_id<>NEW.actor_id OR g.state<>'ACTIVE' OR g.root_trust_record_id IS DISTINCT FROM NEW.root_trust_record_id
           OR g.capability_key <> (CASE NEW.kind WHEN 'SUSPEND' THEN 'SuspendTenant' ELSE 'ResumeTenant' END)
           OR NOT (g.valid_from <= NEW.observed_at AND NEW.observed_at < g.valid_to)
           OR NOT ((NEW.kind='RESUME' AND g.scope_kind='TENANT' AND g.tenant_id=NEW.tenant_id) OR (NEW.kind='SUSPEND' AND g.scope_kind='PLATFORM'))
           OR NOT sas.trust_row_usable(g.id,'GRANT') OR NOT sas.grant_is_live_synthetic(g.id) THEN       -- [DEP-044]
            RAISE EXCEPTION 'tenant lifecycle event requires a current live synthetic platform grant for the exact capability and scope' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_tenant_lifecycle_event() FROM PUBLIC;
CREATE TRIGGER authority_barrier BEFORE INSERT ON sas.tenant_lifecycle FOR EACH ROW EXECUTE FUNCTION pol.authority_barrier_exclusive();
CREATE TRIGGER tenant_lifecycle_event BEFORE INSERT ON sas.tenant_lifecycle FOR EACH ROW EXECUTE FUNCTION sas.require_tenant_lifecycle_event();
CREATE TRIGGER preserve_tenant_lifecycle BEFORE UPDATE OR DELETE OR TRUNCATE ON sas.tenant_lifecycle
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- sas.tenant.state becomes a projection of the lifecycle for SUSPENDED (binds the database owner and the definer too; only DDL that drops
-- the trigger could bypass it). Review fix M1: (a) the version never moves except forward by exactly one, for every update and every
-- state, so no old event can be matched again by rewinding it; (b) entering or leaving SUSPENDED needs the tenant's LATEST lifecycle event
-- to be of the matching kind and to carry exactly the new version. Other state transitions are unchanged (B09).
CREATE FUNCTION sas.tenant_state_from_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE last sas.tenant_lifecycle;
BEGIN
    IF NEW.version IS DISTINCT FROM OLD.version AND NEW.version IS DISTINCT FROM OLD.version+1 THEN
        RAISE EXCEPTION 'tenant_version_must_advance_by_one' USING ERRCODE='23514'; END IF;
    IF NEW.state IS DISTINCT FROM OLD.state AND (OLD.state='SUSPENDED' OR NEW.state='SUSPENDED') THEN
        SELECT * INTO last FROM sas.tenant_lifecycle l WHERE l.tenant_id=NEW.id ORDER BY l.seq DESC LIMIT 1;
        IF NEW.version IS DISTINCT FROM OLD.version+1 OR NOT (
             (OLD.state='ACTIVE' AND NEW.state='SUSPENDED') OR (OLD.state='SUSPENDED' AND NEW.state='ACTIVE'))
           OR last.id IS NULL OR last.tenant_version IS DISTINCT FROM NEW.version
           OR last.kind IS DISTINCT FROM (CASE NEW.state WHEN 'SUSPENDED' THEN 'SUSPEND' ELSE 'RESUME' END) THEN
            RAISE EXCEPTION 'tenant_suspension_changes_only_through_its_lifecycle' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.tenant_state_from_lifecycle() FROM PUBLIC;
CREATE TRIGGER tenant_state_from_lifecycle BEFORE UPDATE ON sas.tenant FOR EACH ROW EXECUTE FUNCTION sas.tenant_state_from_lifecycle();
-- Review fix C1: a tenant row is never created SUSPENDED (a suspension exists only as a lifecycle event). A restore is unaffected: pg_dump
-- creates triggers after the data.
CREATE FUNCTION sas.tenant_not_created_suspended() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.state='SUSPENDED' THEN RAISE EXCEPTION 'tenant_suspension_changes_only_through_its_lifecycle' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.tenant_not_created_suspended() FROM PUBLIC;
CREATE TRIGGER tenant_not_created_suspended BEFORE INSERT ON sas.tenant FOR EACH ROW EXECUTE FUNCTION sas.tenant_not_created_suspended();

-- State at an instant, derived from history only (ACTIVE before any event; reads the projection's history, not the projection).
CREATE FUNCTION sas.tenant_lifecycle_state(p_tenant uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
BEGIN ATOMIC
    SELECT coalesce((SELECT CASE l.kind WHEN 'SUSPEND' THEN 'SUSPENDED' ELSE 'ACTIVE' END FROM sas.tenant_lifecycle l
                      WHERE l.tenant_id=p_tenant AND l.effective_at<=p_at ORDER BY l.seq DESC LIMIT 1), 'ACTIVE');
END;
REVOKE ALL ON FUNCTION sas.tenant_lifecycle_state(uuid,timestamptz) FROM PUBLIC;

ALTER TABLE sas.tenant_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE sas.tenant_lifecycle FORCE ROW LEVEL SECURITY;
REVOKE ALL ON sas.tenant_lifecycle FROM PUBLIC;
GRANT SELECT, INSERT ON sas.tenant_lifecycle TO c10_definer;
CREATE POLICY c10_definer_select ON sas.tenant_lifecycle FOR SELECT TO c10_definer USING (true);
CREATE POLICY c10_definer_insert ON sas.tenant_lifecycle FOR INSERT TO c10_definer WITH CHECK (true);
-- The definer may move the projection between ACTIVE and SUSPENDED only. It needs UPDATE(version) for the native transition; the trigger above
-- binds every version change to +1 and every SUSPENDED crossing to the latest event (review fix M1), so the grant cannot rewind or skip.
GRANT UPDATE (state, version, updated_at) ON sas.tenant TO c10_definer;
CREATE POLICY c10_definer_suspension ON sas.tenant FOR UPDATE TO c10_definer
    USING (state IN ('ACTIVE','SUSPENDED')) WITH CHECK (state IN ('ACTIVE','SUSPENDED'));

-- ------------------------------------------------------------------ 2. amendments to 042 (support revocation on tenant suspension)
-- (a) cause TENANT_SUSPENDED; (b) the bound setting version is recorded for every mode-driven cause; (c) a platform-branch suspension has no
-- tenant scope decision (iam.scope_decision ALLOW needs a membership, 029), so its revocations carry the actor and the cause event only.
-- The 042 CHECKs replaced here carry generated names; their exact definitions are asserted first, so nothing else is ever dropped.
DO $$ BEGIN
    IF (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_check2')
         IS DISTINCT FROM 'CHECK (((cause = ''SITE_PAUSED''::text) = (lifecycle_setting_id IS NOT NULL)))'
       OR (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='sas.support_revocation'::regclass AND c.conname='support_revocation_cause_check')
         IS DISTINCT FROM 'CHECK ((cause = ANY (ARRAY[''CONSENT_WITHDRAWN''::text, ''SITE_CLOSED''::text, ''SITE_PAUSED''::text])))' THEN
        RAISE EXCEPTION '045: sas.support_revocation CHECKs are not the pinned 042 definitions' USING ERRCODE='55000'; END IF;
END $$;
ALTER TABLE sas.support_revocation
    DROP CONSTRAINT support_revocation_cause_check,
    DROP CONSTRAINT support_revocation_check2,
    ALTER COLUMN authority_decision_id DROP NOT NULL,
    ADD CONSTRAINT support_revocation_cause_check CHECK (cause IN ('CONSENT_WITHDRAWN','SITE_CLOSED','SITE_PAUSED','TENANT_SUSPENDED')),
    ADD CONSTRAINT support_revocation_mode_setting CHECK ((cause IN ('SITE_PAUSED','TENANT_SUSPENDED')) = (lifecycle_setting_id IS NOT NULL)),
    ADD CONSTRAINT support_revocation_authority CHECK (authority_decision_id IS NOT NULL OR cause = 'TENANT_SUSPENDED');

-- (d) 042 body plus: a TENANT_SUSPENDED cause names the SUSPEND event of the grant's own tenant, with that event's actor and decision; the
-- mode check covers both mode-driven causes.
CREATE OR REPLACE FUNCTION sas.support_revocation_in_order() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=NEW.tenant_id AND g.id=NEW.support_grant_id AND g.created_at <= NEW.revoked_at) THEN
        RAISE EXCEPTION 'support_revocation_out_of_order' USING ERRCODE='23514';
    END IF;
    IF NEW.cause IN ('SITE_CLOSED','SITE_PAUSED') AND NOT EXISTS (
        SELECT FROM org.site_lifecycle l JOIN iam.scope_registry r ON r.tenant_id=l.tenant_id AND r.scope_kind='SITE' AND r.site_id=l.site_id
          JOIN sas.support_grant g ON g.tenant_id=r.tenant_id AND g.scope_id=r.id
         WHERE l.tenant_id=NEW.tenant_id AND l.id=NEW.cause_event_id AND g.id=NEW.support_grant_id
           AND l.kind = CASE NEW.cause WHEN 'SITE_CLOSED' THEN 'CLOSE' WHEN 'SITE_PAUSED' THEN 'PAUSE' END) THEN
        RAISE EXCEPTION 'support_revocation_cause_mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.cause='TENANT_SUSPENDED' AND NOT EXISTS (
        SELECT FROM sas.tenant_lifecycle l WHERE l.tenant_id=NEW.tenant_id AND l.id=NEW.cause_event_id AND l.kind='SUSPEND'
           AND l.actor_id=NEW.actor_id AND l.authority_decision_id IS NOT DISTINCT FROM NEW.authority_decision_id AND l.observed_at=NEW.revoked_at) THEN
        RAISE EXCEPTION 'support_revocation_cause_mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.cause IN ('SITE_PAUSED','TENANT_SUSPENDED') AND NOT EXISTS (SELECT FROM sas.support_grant g WHERE g.tenant_id=NEW.tenant_id AND g.id=NEW.support_grant_id
                                                 AND g.lifecycle_setting_id=NEW.lifecycle_setting_id AND g.suspension_mode='TERMINAL') THEN
        RAISE EXCEPTION 'support_revocation_cause_mismatch' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- (e) the 042 helper generalised: one lifecycle event ends the open (unexpired, unrevoked) support grants it covers.
--   SITE_CLOSED      every grant on the site's SITE scope (floor);
--   SITE_PAUSED      grants on the site's SITE scope bound to TERMINAL (D1);
--   TENANT_SUSPENDED every grant of the tenant, any scope, bound to TERMINAL (D1). REVERSIBLE and unbound (pre-042) grants are not touched.
CREATE FUNCTION api._revoke_support(p_tenant uuid, p_site uuid, p_cause text, p_event uuid, p_actor uuid, p_decision uuid, p_at timestamptz)
RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
    IF p_cause NOT IN ('SITE_CLOSED','SITE_PAUSED','TENANT_SUSPENDED') OR (p_cause='TENANT_SUSPENDED') <> (p_site IS NULL) THEN
        RAISE EXCEPTION 'support_revocation_cause_invalid' USING ERRCODE='23514'; END IF;
    WITH ins AS (
      INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,reason,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,revoked_at,idempotency_key,payload_hash)
      SELECT gen_random_uuid(), g.tenant_id, g.id, p_cause, NULL, p_event, CASE WHEN p_cause IN ('SITE_PAUSED','TENANT_SUSPENDED') THEN g.lifecycle_setting_id END,
             p_actor, p_decision, p_at, NULL, NULL
        FROM sas.support_grant g JOIN iam.scope_registry r ON r.tenant_id=g.tenant_id AND r.id=g.scope_id
       WHERE g.tenant_id=p_tenant AND g.expires_at > p_at
         AND (p_cause='TENANT_SUSPENDED' OR (r.scope_kind='SITE' AND r.site_id=p_site))
         AND (p_cause='SITE_CLOSED' OR g.suspension_mode='TERMINAL')
         AND NOT EXISTS (SELECT FROM sas.support_revocation v WHERE v.tenant_id=g.tenant_id AND v.support_grant_id=g.id)
       ORDER BY g.id
      RETURNING id)
    SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO ids FROM ins;
    RETURN ids;
END $$;
-- The 042 entry point keeps its signature and ACL (api._site_event calls it) and delegates.
CREATE OR REPLACE FUNCTION api._revoke_site_support(p_tenant uuid, p_site uuid, p_cause text, p_event uuid, p_actor uuid, p_decision uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF p_cause NOT IN ('SITE_CLOSED','SITE_PAUSED') OR p_site IS NULL THEN RAISE EXCEPTION 'support_revocation_cause_invalid' USING ERRCODE='23514'; END IF;
    RETURN cardinality(api._revoke_support(p_tenant, p_site, p_cause, p_event, p_actor, p_decision, p_at));
END $$;

-- ------------------------------------------------------------------ 3. platform actor (044 live synthetic platform authority)
-- SuspendTenant (platform branch) uses 044's api._platform_actor as it is (a PLATFORM-scoped grant).
-- ResumeTenant needs an explicit TENANT-scoped platform grant for exactly this tenant. 044's api._platform_authority reads PLATFORM-scoped
-- grants only, so this is the same proof for one TENANT-scoped grant, on the same 016/039 evidence reader (sas.provisioning_authority_evidence):
-- the current, usable root head, not REVOKE, not expired, root and witness ACTIVE, the actor neither of them; exactly one current usable grant
-- under that head; the grant classified under THIS database's live synthetic marker (sas.grant_is_live_synthetic). Otherwise the uniform 044
-- refusal 'platform_authority_not_current' (an operational root or grant, a dead marker and no grant all fail closed alike).
CREATE FUNCTION api._platform_tenant_actor(p_subject text, p_capability text, p_tenant uuid) RETURNS TABLE (actor_id uuid, grant_id uuid, root_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ev jsonb; head jsonb; r sas.platform_root_trust_record; pid uuid; g uuid[];
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    ev := sas.provisioning_authority_evidence(p_subject, p_capability);
    IF ev IS NOT NULL AND p_tenant IS NOT NULL AND jsonb_array_length(ev->'history')>=1 THEN
        head := ev->'history'->(jsonb_array_length(ev->'history')-1);
        pid := (ev->>'actor_id')::uuid;
        SELECT * INTO r FROM sas.platform_root_trust_record x WHERE x.id=(head->'record'->>'id')::uuid;
        IF FOUND AND r.event_kind<>'REVOKE' AND (head->>'root_active')::boolean AND (head->>'witness_active')::boolean
           AND (r.valid_until IS NULL OR r.valid_until>statement_timestamp())
           AND pid NOT IN (r.root_principal_id, r.independent_witness_principal_id) THEN
            SELECT array_agg(x.id) INTO g FROM sas.platform_authority_grant x
             WHERE x.principal_id=pid AND x.capability_key=p_capability AND x.scope_kind='TENANT' AND x.tenant_id=p_tenant
               AND x.root_trust_record_id=r.id AND x.state='ACTIVE' AND x.valid_from<=statement_timestamp() AND statement_timestamp()<x.valid_to
               AND sas.trust_row_usable(x.id,'GRANT');
            IF cardinality(g)=1 AND sas.grant_is_live_synthetic(g[1]) THEN                                       -- [DEP-044]
                RETURN QUERY SELECT pid, g[1], r.id; RETURN; END IF;
        END IF;
    END IF;
    RAISE EXCEPTION 'platform_authority_not_current' USING ERRCODE='42501';
END $$;

-- ------------------------------------------------------------------ 4. the transition (internal; called after authority and the barrier)
CREATE FUNCTION api._tenant_transition(p_tenant uuid, p_kind text, p_branch text, p_actor uuid, p_decision uuid, p_grant uuid, p_root uuid,
    p_effective timestamptz, p_reason text, p_policy uuid, p_review uuid, p_recon uuid[], p_expected bigint, p_key text, p_hash char(64))
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE t sas.tenant; prior sas.tenant_lifecycle; last sas.tenant_lifecycle; at timestamptz; cls text; basis text; r uuid; ev uuid:=gen_random_uuid();
        rk text; rref uuid; eff uuid[]:='{}';
BEGIN
    IF p_key IS NULL OR p_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN RAISE EXCEPTION 'idempotency_key_invalid' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.tenant_lifecycle:'||p_tenant::text, 0));
    SELECT * INTO prior FROM sas.tenant_lifecycle l WHERE l.tenant_id=p_tenant AND l.idempotency_key=p_key;
    IF FOUND THEN
        IF prior.actor_id <> p_actor THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> p_hash THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.tenant_id, CASE prior.kind WHEN 'SUSPEND' THEN 'SUSPENDED' ELSE 'ACTIVE' END, prior.tenant_version, prior.id,
            CASE WHEN prior.kind='RESUME' THEN prior.review_id || prior.reconciliation_ids ELSE '{}'::uuid[] END,
            (SELECT coalesce(array_agg(v.id ORDER BY v.id),'{}') FROM sas.support_revocation v WHERE v.tenant_id=prior.tenant_id AND v.cause_event_id=prior.id), true;
        RETURN;
    END IF;
    -- Review fix S2: serialise with 044's subscription writers and platform renewal, which take this lock before they read the tenant state
    -- (order everywhere: authority barrier, then the subscription lock, then the tenant row). A renewal racing a resume therefore either
    -- commits first (the resume re-checks the renewed term) or reads the resumed ACTIVE tenant and is refused.
    PERFORM pg_advisory_xact_lock(hashtextextended('sas.platform_subscription:'||p_tenant::text, 0));    -- [DEP-044]
    SELECT * INTO t FROM sas.tenant x WHERE x.id=p_tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found' USING ERRCODE='23503'; END IF;
    at := clock_timestamp();
    IF t.state IS DISTINCT FROM (CASE p_kind WHEN 'SUSPEND' THEN 'ACTIVE' ELSE 'SUSPENDED' END) THEN
        RAISE EXCEPTION 'tenant_state_does_not_allow_%', lower(p_kind) USING ERRCODE='23514'; END IF;
    -- A stale or missing version is a business conflict (23514), not a serialization failure a driver would retry.
    IF p_kind='RESUME' AND p_expected IS NULL THEN RAISE EXCEPTION 'tenant_expected_version_required' USING ERRCODE='23514'; END IF;
    IF p_expected IS NOT NULL AND p_expected <> t.version THEN RAISE EXCEPTION 'tenant_version_conflict' USING ERRCODE='23514'; END IF;
    PERFORM api._live_instant(p_effective, at);
    cls := sas.current_tenant_class(p_tenant, at);                                                                -- [DEP-044]
    IF p_kind='SUSPEND' THEN
        basis := CASE p_branch WHEN 'PLATFORM' THEN 'COMMERCIAL' ELSE 'TENANT_ADMINISTRATOR' END;
        IF p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'tenant_suspension_reason_required' USING ERRCODE='23514'; END IF;
        -- I-45-1 (interpretation, HELD H-45-2 in the header): the policy the suspension is made under is a same-tenant policy version at the tenant
        -- root in force at the effective instant; it is recorded, not interpreted (no tenant-lifecycle policy family is selected: HELD H-45-2).
        IF p_policy IS NULL OR NOT EXISTS (SELECT FROM pol.policy_version v JOIN iam.scope_registry s ON s.tenant_id=v.tenant_id AND s.id=v.scope_id AND s.scope_kind='TENANT'
                                            WHERE v.tenant_id=p_tenant AND v.id=p_policy AND v.effective_from<=p_effective
                                              AND (v.effective_to IS NULL OR p_effective<v.effective_to)) THEN
            RAISE EXCEPTION 'tenant_suspension_policy_not_in_force' USING ERRCODE='23503'; END IF;
        -- Review fix S3: a suspension that could never be resumed is not made (resume needs a current class).
        IF basis='TENANT_ADMINISTRATOR' AND cls IS NULL THEN
            RAISE EXCEPTION 'HELD: tenant class is not resolved; a suspension needs a current class to be resumable' USING ERRCODE='55000'; END IF;
        IF basis='COMMERCIAL' THEN
            IF cls='OWNED_EMPIRE' THEN
                RAISE EXCEPTION 'HELD: an owned tenant has no commercial suspension; its separate explicit security/operational hold has no contract' USING ERRCODE='55000'; END IF;
            IF cls IS DISTINCT FROM 'INDEPENDENT' THEN
                RAISE EXCEPTION 'HELD: tenant class is not resolved; commercial suspension needs a current INDEPENDENT class' USING ERRCODE='55000'; END IF;
        END IF;
    ELSE
        SELECT * INTO last FROM sas.tenant_lifecycle l WHERE l.tenant_id=p_tenant ORDER BY l.seq DESC LIMIT 1;
        -- Legal/security hold is not lifted by commercial status: only the admitted suspension bases can be resumed here.
        IF last.basis IS DISTINCT FROM 'COMMERCIAL' AND last.basis IS DISTINCT FROM 'TENANT_ADMINISTRATOR' THEN
            RAISE EXCEPTION 'HELD: this suspension has no admitted resolution path' USING ERRCODE='55000'; END IF;
        PERFORM api._tenant_artifact(p_tenant, p_review);
        -- Reviewer independence, only as far as a recorded registrant proves it (Q-2: no signed reviewer identity exists).
        IF EXISTS (SELECT FROM ops.artifact_provenance v WHERE v.tenant_id=p_tenant AND v.artifact_id=p_review
                     AND v.origin_actor_id IN (p_actor, last.actor_id)) THEN
            RAISE EXCEPTION 'tenant_resume_review_not_independent' USING ERRCODE='42501'; END IF;
        -- Review fix S1: one review per resume, registered after the suspension it lifts, and never one of its own reconciliations.
        IF EXISTS (SELECT FROM sas.tenant_lifecycle l WHERE l.tenant_id=p_tenant AND l.review_id=p_review) THEN
            RAISE EXCEPTION 'tenant_resume_review_already_used' USING ERRCODE='23505'; END IF;
        IF NOT sas.resume_review_fresh(p_tenant, p_review, last.observed_at) THEN
            RAISE EXCEPTION 'tenant_resume_review_not_fresh' USING ERRCODE='23514'; END IF;
        IF p_review = ANY (p_recon) THEN RAISE EXCEPTION 'tenant_resume_review_is_a_reconciliation' USING ERRCODE='23514'; END IF;
        IF p_recon IS NULL OR cardinality(p_recon) NOT BETWEEN 1 AND 1000 OR array_position(p_recon, NULL) IS NOT NULL
           OR cardinality(p_recon) <> (SELECT count(DISTINCT x) FROM unnest(p_recon) x) THEN
            RAISE EXCEPTION 'tenant_reconciliation_required' USING ERRCODE='23514'; END IF;
        FOREACH r IN ARRAY p_recon LOOP PERFORM api._tenant_artifact(p_tenant, r); END LOOP;
        -- Resolve the current class; re-check the entitlement basis of that class now. Never an invoice settlement, never a paid activation.
        IF cls='INDEPENDENT' THEN                                                                              -- [DEP-044]
            rk := 'SUBSCRIPTION_TERM';
            SELECT h.id INTO rref FROM sas.platform_subscription s
              JOIN sas.subscription_term_history h ON h.tenant_id=s.tenant_id AND h.subscription_id=s.id
             WHERE s.tenant_id=p_tenant AND h.state='ACTIVE' AND h.term_start<=at AND at<h.term_end
               AND sas.subscription_state_at(p_tenant, s.id, at)='ACTIVE'
               AND EXISTS (SELECT FROM sas.entitlement e WHERE e.tenant_id=p_tenant AND e.entitlement_source='PLAN' AND e.state='ACTIVE'
                             AND e.subscription_term_history_id=h.id AND e.valid_from<=at AND (e.valid_to IS NULL OR at<e.valid_to))
             ORDER BY h.term_start DESC, h.id LIMIT 1;
            IF rref IS NULL THEN RAISE EXCEPTION 'tenant_entitlement_not_current' USING ERRCODE='23514'; END IF;
        ELSIF cls='OWNED_EMPIRE' THEN
            rk := 'OWNED_MEMBERSHIP';
            SELECT m.id INTO rref FROM sas.tenant_class_history h
              JOIN sas.owned_portfolio_membership m ON m.tenant_id=h.tenant_id AND m.id=h.owned_membership_id
              JOIN sas.owned_portfolio p ON p.id=m.portfolio_id
             WHERE h.tenant_id=p_tenant AND h.tenant_class='OWNED_EMPIRE' AND h.effective_from<=at AND (h.effective_to IS NULL OR at<h.effective_to)
               AND m.state='CERTIFIED' AND p.state='CERTIFIED' AND m.effective_from<=at AND (m.effective_to IS NULL OR at<m.effective_to);
            IF rref IS NULL THEN RAISE EXCEPTION 'owned_membership_not_current' USING ERRCODE='23514'; END IF;
        ELSE
            RAISE EXCEPTION 'HELD: tenant class is not resolved; resume needs a current class' USING ERRCODE='55000';
        END IF;
    END IF;
    INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,basis,tenant_class,effective_at,observed_at,reason,policy_version_id,review_id,reconciliation_ids,
                                      resume_basis_kind,resume_basis_ref,branch,actor_id,authority_decision_id,platform_grant_id,root_trust_record_id,tenant_version,idempotency_key,payload_hash)
      VALUES (ev,p_tenant,(SELECT coalesce(max(l.seq),0)+1 FROM sas.tenant_lifecycle l WHERE l.tenant_id=p_tenant),p_kind,basis,cls,p_effective,at,
              CASE WHEN p_kind='SUSPEND' THEN p_reason END, CASE WHEN p_kind='SUSPEND' THEN p_policy END,
              CASE WHEN p_kind='RESUME' THEN p_review END, CASE WHEN p_kind='RESUME' THEN p_recon END, rk, rref,
              p_branch,p_actor,p_decision,p_grant,p_root,t.version+1,p_key,p_hash);
    UPDATE sas.tenant x SET state = CASE p_kind WHEN 'SUSPEND' THEN 'SUSPENDED' ELSE 'ACTIVE' END, version = x.version+1, updated_at = at WHERE x.id=p_tenant;
    IF p_kind='SUSPEND' THEN
        eff := api._revoke_support(p_tenant, NULL, 'TENANT_SUSPENDED', ev, p_actor, p_decision, at);                -- D1 TERMINAL effect
    END IF;
    RETURN QUERY SELECT p_tenant, CASE p_kind WHEN 'SUSPEND' THEN 'SUSPENDED' ELSE 'ACTIVE' END, t.version+1, ev,
        CASE WHEN p_kind='RESUME' THEN p_review || p_recon ELSE '{}'::uuid[] END, eff, false;
END $$;

-- ------------------------------------------------------------------ 5. writers
-- SuspendTenant, tenant-administrator branch (TENANT_SCOPE envelope): the verified subject's current tenant-root SuspendTenant grant.
-- The request schema has no expected version (as PauseSite); a stated one is checked. Because the suspension ends the actor's own
-- membership use (iam.current_root_membership needs an ACTIVE tenant), a same-actor replay is answered from the recorded receipt before
-- authority is re-proved; any other caller is re-authorized first and learns nothing.
CREATE FUNCTION api.suspend_tenant(p_subject text, p_tenant uuid, p_scope uuid, p_reason text, p_effective_from timestamptz, p_policy_version uuid,
                                   p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); rs text; prior sas.tenant_lifecycle;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','SuspendTenant','branch','TENANT','tenant_id',p_tenant,'reason',rs,
            'effective_from',api._instant(p_effective_from),'policy_version_id',p_policy_version,'expected_version',p_expected_version));
    -- Exclusive authority barrier FIRST: in-flight shared readers (support_access, _prove) finish first; later ones see the suspension.
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT l.* INTO prior FROM sas.tenant_lifecycle l JOIN iam.principal p ON p.id=l.actor_id
     WHERE l.tenant_id=p_tenant AND l.idempotency_key=p_idempotency_key AND l.branch='TENANT' AND p.auth_subject=p_subject;
    IF FOUND THEN    -- the verified subject's own key: replay, or 23505 for a different payload (inside _tenant_transition)
        RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'SUSPEND','TENANT',prior.actor_id,NULL,NULL,NULL,p_effective_from,rs,p_policy_version,NULL,NULL,
                                                          p_expected_version,p_idempotency_key,h);
        RETURN;
    END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, 'SuspendTenant');
    RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'SUSPEND','TENANT',w.actor_id,w.authority_decision_id,NULL,NULL,p_effective_from,rs,p_policy_version,
                                                      NULL,NULL,p_expected_version,p_idempotency_key,h);
END $$;

-- SuspendTenant, platform-owner branch: COMMERCIAL suspension of an INDEPENDENT tenant [DEP-044], live synthetic platform authority only.
CREATE FUNCTION api.platform_suspend_tenant(p_subject text, p_tenant uuid, p_reason text, p_effective_from timestamptz, p_policy_version uuid,
                                            p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); rs text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'platform_authority_not_current' USING ERRCODE='42501'; END IF;
    rs := normalize(p_reason, NFC);
    h := api._payload_hash(jsonb_build_object('action','SuspendTenant','branch','PLATFORM','tenant_id',p_tenant,'reason',rs,
            'effective_from',api._instant(p_effective_from),'policy_version_id',p_policy_version,'expected_version',p_expected_version));
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO a FROM api._platform_actor(p_subject, 'SuspendTenant');                    -- [DEP-044] live synthetic PLATFORM grant
    RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'SUSPEND','PLATFORM',a.actor_id,NULL,a.grant_id,a.root_id,p_effective_from,rs,p_policy_version,
                                                      NULL,NULL,p_expected_version,p_idempotency_key,h);
END $$;

-- ResumeTenant (PLATFORM_RESOURCE_CONTROL envelope): platform owner with an explicit TENANT-scoped grant for this tenant, live synthetic only.
CREATE FUNCTION api.resume_tenant(p_subject text, p_tenant uuid, p_effective_at timestamptz, p_review uuid, p_reconciliation_ids uuid[],
                                  p_expected_version bigint, p_idempotency_key text)
RETURNS TABLE (tenant_id uuid, state text, version bigint, event_id uuid, evidence_ids uuid[], effect_refs uuid[], replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE a record; h char(64); rc uuid[];
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_tenant IS NULL THEN RAISE EXCEPTION 'platform_authority_not_current' USING ERRCODE='42501'; END IF;
    -- Review fix C3: the reconciliation set is canonical (sorted) in the payload hash and in the recorded event; order never matters.
    rc := CASE WHEN p_reconciliation_ids IS NULL THEN NULL ELSE coalesce((SELECT array_agg(x ORDER BY x) FROM unnest(p_reconciliation_ids) x),'{}') END;
    h := api._payload_hash(jsonb_build_object('action','ResumeTenant','tenant_id',p_tenant,'effective_at',api._instant(p_effective_at),'review_id',p_review,
            'reconciliation_ids',to_jsonb(rc),'expected_version',p_expected_version));
    PERFORM pol.take_authority_barrier(p_tenant);
    SELECT * INTO a FROM api._platform_tenant_actor(p_subject, 'ResumeTenant', p_tenant);
    RETURN QUERY SELECT * FROM api._tenant_transition(p_tenant,'RESUME','PLATFORM',a.actor_id,NULL,a.grant_id,a.root_id,p_effective_at,NULL,NULL,
                                                      p_review,rc,p_expected_version,p_idempotency_key,h);
END $$;

-- ------------------------------------------------------------------ 6. ownership and grants
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api'
             AND p.proname IN ('_revoke_support','_revoke_site_support','_platform_tenant_actor','_tenant_transition','suspend_tenant',
                               'platform_suspend_tenant','resume_tenant') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF left(r.proname,1)<>'_' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig); END IF;
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION sas.resume_review_fresh(uuid,uuid,timestamptz), sas.tenant_not_created_suspended(), sas.tenant_lifecycle_state(uuid,timestamptz), sas.require_tenant_lifecycle_event(),
    sas.tenant_state_from_lifecycle() TO c10_definer;
