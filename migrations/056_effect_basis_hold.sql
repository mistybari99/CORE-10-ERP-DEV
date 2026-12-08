-- M056 slice Q effect basis (MC04 ruling Q-E2 of 2026-12-08: Part A, and Part B under the MC04 Part B ruling of 2026-12-08 12:06 Asia/Dhaka,
--   ACCEPT conditional, Drive doc 1sJCr8kO1ZGk2Jmjp7zSbxNW1HjFLXP7XW2OAin5c6QI; Owner decision 2026-12-08 governance/B02.json
--   foundation_closure_register.owner_decision_b02_exit_path_2026_12_08 decision_ka_qe2; mc04_rulings_2026_12_08/Q-E2; thread contracts
--   K-3 (migration 056 -> slice Q, handover entries api.enforce_effect and api._consume_effect_approval E -> Q, and
--   api.transition_platform_subscription H -> Q for Part B)).
-- Sources: migrations/035_policy_lifecycle_and_enforcement.sql:278-307 (api.enforce_effect, never replaced before this migration) and
--   :319-326 (its grant loop); 036 (pol.require_read_committed, api.assert_enforced); 043_pack_catalog_and_profile_activation.sql:432-449
--   (api._consume_effect_approval, never replaced before this migration); design QE2 qe2_delta.md Part A (A1-A5) and Part B (B1-B3);
--   054_guards.sql:952-1101 (api.transition_platform_subscription, latest definition before this migration).
-- Ruling (verbatim): "REJECT option (b): a caller-supplied amount, even capped, is not an effect basis. Option (a): with no real native
--   effect-basis producer and no exact qualified approval/apply basis, HELD 55000 before any effect or committed receipt; (c) only where the
--   single owning writer derives amount, currency and digest server-side from durable native facts in its locked transaction."
--
-- WHAT THIS CHANGES
--   * api.enforce_effect (public, 035): same signature, owner c10_definer, SECURITY DEFINER, pinned search_path and c10_app_writer EXECUTE
--     grant; its body now raises 55000 'HELD: effect_basis_not_native' (DETAIL names Q-E2) on entry, before any read or write: no
--     api._mint (no iam.scope_decision row), no pol.effect_enforcement row, no effect. A retry with the same arguments gets the same 55000.
--     Precedent for a public HELD stub that keeps its grant: 052 api.adopt_request. Every caller amount, currency, effect digest, mandatory
--     flag and approval id is ignored. PERMITTED_BELOW_THRESHOLD can no longer be produced in B02 (the 035 table CHECK still admits it, for a
--     future reviewed below-threshold branch of a qualified native writer).
--   * api._consume_effect_approval (private, 043): same signature and owner, no app grant; raises 55000 'HELD: effect_basis_not_native' on
--     entry (DETAIL: an approval request payload alone is not an effect basis). Its three callers stay byte-identical and are HELD at the
--     call: 049 api.activate_profile SUPERSEDE branch and 043 api.transition_capability_assignment. (054 api.transition_platform_subscription
--     no longer calls it: Part B below.)
--   * NEW api._enforce_native_effect (private engine; c10_definer, SECURITY DEFINER, search_path pg_catalog, pg_temp; no app, reader or PUBLIC
--     EXECUTE): the 035 body minus p_mandatory and minus the below-threshold branch. Mandatory review is fixed true; an approval is always
--     required (NULL -> 55000 HELD); pol.effect_approval_valid then requires the approved request to EQUAL the writer's own amount, currency,
--     digest, action, scope and policy version. The C1E01 contract is kept for it: INPUT_INVALID, ACTION_NOT_MONETARY, SOURCE_MISSING,
--     CURRENCY_MISMATCH, APPROVAL_INVALID (APPROVAL_REQUIRED can no longer occur). C1E02 commit revalidation (035 constraint trigger) and C1E03
--     (pol.require_read_committed, called first) apply to every row it writes. Its only caller in B02 is the Part B consumer below; its
--     signature takes no mandatory flag, and only definer-owned writer code can reach it.
--   * Part B (MC04 Part B ruling, ACCEPT conditional; O-2, O-3, O-8):
--     - NEW api._consume_native_effect_approval (private; c10_definer, SECURITY DEFINER, pinned search_path, no app / reader / PUBLIC EXECUTE):
--       043's consumer body, but the amount and currency are the WRITER's arguments, never the request payload; it serves only the action
--       TransitionPlatformSubscription (any other action: 55000 HELD). The approved request is only an independently matching basis:
--       pol.effect_approval_valid compares amount and currency TEXTUALLY (a non-canonical '12.50' or '0.0' approval fails closed).
--     - api.transition_platform_subscription (054, H-owned; K-3 handover H -> Q) verbatim except (1) a new subscription naming another
--       tenant's subscription id is refused 42501 subscription_not_in_tenant before any approval is consumed (O-3), and (2) the consumer
--       line: the writer passes trim_scale(p.price)::text and p.currency of the exact, digest-bound, published, immutable plan version p it
--       read after the tenant-wide subscription lock and before which the subscription row is locked FOR UPDATE by (tenant_id, id). FREE
--       branches: amount 0 (the FREE floor). PROPOSE_PAID: the PAID_CANDIDATE declared price (not a billing effect). trim_scale drops
--       trailing zeros only (12.50000000 -> 12.5); 7-8 fractional or more than 18 integer digits: C1E01 INPUT_INVALID (no rounding,
--       truncation, regex widening or payload fallback). The catalog row is the referenced native source, not reclassified tenant-owned.
--     - Unchanged: the paid activation / renewal / resume and scheduled-change HELD gates, the synthetic-only gate, commercial review,
--       entitlement restrictions, the idempotent replay (no second consumption), C1E02 / barrier / C1E03 (now live through this writer).
--     - Digest and cut-over timing (044:714-722): the digest binds tenant, subscription, transition, plan version, term end, expected
--       version, and term start for RENEW_FREE / PROPOSE_PAID. The live-instant branches (ACTIVATE_FREE, SUSPEND, RESUME_FREE, CANCEL)
--       omit the start, which the writer constrains by api._live_instant to [now - 5 s, now] (038:253-259, the existing tolerance) and,
--       for cut-overs, after the current row's start: the cut-over cannot be moved outside that tolerance, so no branch is HELD for timing
--       and the digest contract is not expanded.
--   * Privileges (A4, B3) by pg_proc loops over exactly the named functions; fail-closed self-check (A5) of owner, SECURITY DEFINER, pinned
--     search_path and the absence of app writer / app reader / PUBLIC EXECUTE on every private helper, and of the kept app-writer grant on
--     the two public writers.
--   * K-3: api.enforce_effect and api._consume_effect_approval pass from slice E (052, merged) and api.transition_platform_subscription from
--     slice H (054, merged) to slice Q by the recorded handovers (thread_contracts.K-3.handover); slice Q owns migration 056 and replaces
--     nothing else. api._enforce_native_effect and api._consume_native_effect_approval are created here.
--   * No table, column, FK, trigger, grantable action (K-1), work class (K-5) or support table (K-2) is added or changed.
--
-- HELD (55000 'HELD: effect_basis_not_native'), with re-entry
--   H-56-1 Every direct or TS-contract call of api.enforce_effect (caller basis): enforcement fixtures, remediation amount-10, the restricted
--          quorum workflow, src/enforcement-contract-postgres.ts (no production caller exists). Re-entry: none for a caller basis (the ruling
--          rejects it); a monetary module enforces through its own native writer and api._enforce_native_effect.
--   H-56-2 ActivateProfile SUPERSEDE (049 api.activate_profile, after its lock order, at the consumer): no native amount (FND-B02-18 MONETARY
--          '0' workaround); consistent with the Q-E1 interim. A first activation (no ACTIVE plan) never reaches enforcement and is unchanged.
--   H-56-3 TransitionCapabilityAssignment (043, C-293): same as H-56-2; Q-E1 interim HELD.
--   (H-56-4, TransitionPlatformSubscription at the request-payload consumer, is lifted by Part B in this same migration: the writer is the
--          (c) path. Its paid activation / renewal / resume and SCHEDULE_PLAN_CHANGE branches stay HELD by 044/054 as before.)
--   Re-entry for every (c) path: the first qualified owning-domain slice (e.g. B04 actual purchase / stock / FIN / PAY basis) whose single
--   owning writer derives amount, currency and digest server-side from durable native facts in its own locked transaction, calls
--   api._enforce_native_effect (or a reviewed consumer passing that derived basis), and proves with its own fail-first suite the ruling's
--   negatives: understated amount, wrong currency, missing / forged basis or approval, below-threshold actual source, exactly threshold / cap,
--   authority or policy revocation between approval and commit, changed payload between approval and commit, direct helper call denied,
--   same-key retry, injected rollback.
--
-- DISCLOSED LIMITS
--   (a) C1E02 commit revalidation, the authority barrier and C1E03 on the engine are proved live ONLY through the Part B subscription
--       writer (tests/b02-effect-basis-postgres.mjs subscription section); no other engine caller exists and no fixture calls the engine.
--   (b) Reviewer-authority revalidation at commit is not added (design O-11): pol.effect_approval_valid checks independence and expiry, as
--       before; nothing beyond the existing contract is claimed. A grant amount_cap is not consulted by the engine (as 035).
--   (c) src/enforcement-contract-postgres.ts map() is NOT updated (not on the CI allow-list): its callers see the raw 55000 PostgresError,
--       not EnforcementHeld('EFFECT_BASIS_NOT_NATIVE'); its own refusals before the database call (UNAUTHENTICATED) are unchanged.
--   (d) governance/storage-sources.json pol.effect_enforcement writers / sole_writer (api.enforce_effect -> api._enforce_native_effect) is
--       Lead-owned (K-2) and not changed here.
--   (e) tests/enforcement-postgres.mjs is the B01 CP07 contract baseline: it is run on 001-055 only (tests/postgres.py) and re-proved on the
--       full ledger by the new suite (every formerly ALLOW call HELD, nothing written).
--   (f) Header comments of 035 (enforce_effect "Call it from the native writer"), 043:428 and 052:50 ("enforce_effect stays callable by
--       c10_app_writer": still true, it is callable and HELD) are history; this header records the change.
--   (g) api.request_effect_approval stays app-callable with a caller amount and digest (design O-9): an approved request is only the basis a
--       native effect must match; it can no longer produce an effect.

DO $$ BEGIN
    IF to_regprocedure('api.enforce_effect(text,uuid,uuid,text,text,text,boolean,text,uuid)') IS NULL
       OR to_regprocedure('api._consume_effect_approval(text,uuid,uuid,text,uuid,uuid,text)') IS NULL
       OR to_regprocedure('api._mint(text,uuid,uuid,text)') IS NULL OR to_regprocedure('pol.require_read_committed()') IS NULL
       OR to_regprocedure('pol.effect_approval_valid(uuid,uuid,text,uuid,text,text,text,uuid,uuid,integer,boolean,timestamptz)') IS NULL
       OR to_regclass('pol.effect_enforcement') IS NULL OR to_regclass('pol.attribute_schema') IS NULL THEN
        RAISE EXCEPTION '056 requires 035, 036, 043 and 055' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api.transition_platform_subscription(text,uuid,uuid,uuid,text,uuid,timestamptz,timestamptz,uuid,uuid,bigint,uuid,timestamptz,text)') IS NULL
       OR to_regprocedure('sas.published_plan(uuid,timestamptz)') IS NULL OR to_regprocedure('sas.resource_admission(text)') IS NULL THEN
        RAISE EXCEPTION '056 Part B requires 044 and 054' USING ERRCODE='55000'; END IF;
    IF to_regprocedure('api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)') IS NOT NULL
       OR to_regprocedure('api._consume_native_effect_approval(text,uuid,uuid,text,uuid,uuid,text,text,text)') IS NOT NULL THEN
        RAISE EXCEPTION '056 expects no api._enforce_native_effect or api._consume_native_effect_approval before it' USING ERRCODE='55000'; END IF;
END $$;

-- ---------------------------------------------------------------- A1. private approval-only engine
-- Approval path only (mandatory review fixed true). Amount, currency and digest must come from the owning writer's own server-side derivation;
-- the approved request is the basis they must match (pol.effect_approval_valid compares amount, currency, digest, action, scope, policy
-- version, full approval, expiry and independence). Body = 035:278-307 minus p_mandatory and minus the below-threshold branch.
CREATE FUNCTION api._enforce_native_effect(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text,
    p_effect_digest text, p_approval_request uuid)
RETURNS TABLE (enforcement_id uuid, outcome text, settings_version_id uuid, policy_version_id uuid, requires_approval boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; nowt timestamptz:=clock_timestamp(); e record; kind text; prm jsonb; eid uuid:=gen_random_uuid();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_approval_request IS NULL THEN RAISE EXCEPTION 'HELD: effect_basis_not_native' USING ERRCODE='55000'; END IF;
    IF p_amount IS NULL OR p_amount COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$' OR p_currency IS NULL OR p_currency COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$' OR p_action IS NULL THEN
        RAISE EXCEPTION 'enforcement_held:INPUT_INVALID' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,p_scope,p_action);   -- 42501 'authority held' unless the subject has current authority for THIS action in THIS scope
    SELECT k.subject_kind INTO kind FROM pol.action_subject_kind k WHERE k.tenant_id=p_tenant AND k.action_key=p_action AND k.scope_id=p_scope;
    IF kind IS DISTINCT FROM 'MONETARY' THEN RAISE EXCEPTION 'enforcement_held:ACTION_NOT_MONETARY' USING ERRCODE='C1E01'; END IF;
    SELECT * INTO e FROM pol.effective_approval_settings(p_tenant,p_scope,p_action,nowt);
    IF NOT FOUND THEN RAISE EXCEPTION 'enforcement_held:SOURCE_MISSING' USING ERRCODE='C1E01'; END IF;
    prm:=e.parameters;
    IF prm->>'currency' IS DISTINCT FROM p_currency THEN RAISE EXCEPTION 'enforcement_held:CURRENCY_MISMATCH' USING ERRCODE='C1E01'; END IF;
    IF NOT pol.effect_approval_valid(p_tenant,p_scope,p_action,p_approval_request,p_effect_digest,p_amount,p_currency,e.policy_version_id,w.actor_id,
            (prm->>'expiry_minutes')::integer,true,nowt) THEN
        RAISE EXCEPTION 'enforcement_held:APPROVAL_INVALID' USING ERRCODE='C1E01'; END IF;
    INSERT INTO pol.effect_enforcement (id,tenant_id,scope_id,action_key,actor_id,authority_decision_id,amount,currency,effect_digest,mandatory_review,outcome,
        settings_version_id,policy_version_id,assignment_digest,proposal_digest,approval_request_id,observed_at)
      VALUES (eid,p_tenant,p_scope,p_action,w.actor_id,w.authority_decision_id,p_amount,p_currency,p_effect_digest,true,'PERMITTED_WITH_APPROVAL',
        e.settings_version_id,e.policy_version_id,e.assignment_digest,e.proposal_digest,p_approval_request,w.observed_at);
    RETURN QUERY SELECT eid,'PERMITTED_WITH_APPROVAL'::text,e.settings_version_id,e.policy_version_id,true;
END $$;

-- ---------------------------------------------------------------- A2. public surface: HELD before any read or write
-- Signature, owner, SECURITY DEFINER, search_path and the c10_app_writer grant are kept, so a caller gets one stable named refusal (not 42501).
CREATE OR REPLACE FUNCTION api.enforce_effect(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_amount text, p_currency text,
    p_mandatory boolean, p_effect_digest text, p_approval_request uuid)
RETURNS TABLE (enforcement_id uuid, outcome text, settings_version_id uuid, policy_version_id uuid, requires_approval boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    RAISE EXCEPTION 'HELD: effect_basis_not_native' USING ERRCODE='55000',
        DETAIL='MC04 Q-E2: a caller-supplied amount, currency, effect digest, mandatory flag or approval is not an effect basis';
END $$;

-- ---------------------------------------------------------------- A3. the request-payload consumer: HELD on entry
-- Same signature: 043 api.transition_capability_assignment, 049 api.activate_profile and 054 api.transition_platform_subscription stay
-- byte-identical and are HELD at their call of it.
CREATE OR REPLACE FUNCTION api._consume_effect_approval(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_review uuid, p_policy uuid, p_digest text)
RETURNS TABLE (enforcement_id uuid, request_id uuid, policy_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    RAISE EXCEPTION 'HELD: effect_basis_not_native' USING ERRCODE='55000',
        DETAIL='MC04 Q-E2: an approval request payload alone is not an effect basis; the owning writer must derive the amount and currency';
END $$;

-- ---------------------------------------------------------------- A4. privileges
-- The public stub keeps its app grant; every internal helper is c10_definer-owned with no app, reader or PUBLIC grant.
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('enforce_effect','_consume_effect_approval','_enforce_native_effect') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
        IF r.proname='enforce_effect' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_app_writer', r.sig);
        ELSE EXECUTE format('REVOKE ALL ON FUNCTION %s FROM c10_app_writer, c10_app_reader', r.sig); END IF;
    END LOOP;
END $$;

-- ---------------------------------------------------------------- B1. private consumer for a writer that derives its own basis
-- Body = 043:432-449 (api._consume_effect_approval before this migration), except: the amount and currency are the WRITER's arguments (never
-- the request payload), the engine is A1, and it serves exactly one binding: TransitionPlatformSubscription (MC04 Part B O-3, "exception only
-- for this P6 binding"; any other action is HELD). The named review must be an APPROVE decision of THIS tenant whose request is of this action,
-- scope and exact server digest; pol.effect_approval_valid (inside A1) then requires the approved payload amount and currency to EQUAL the
-- derived values textually: an understated, overstated, non-canonical or wrong-currency approval is C1E01 APPROVAL_INVALID.
CREATE FUNCTION api._consume_native_effect_approval(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_review uuid, p_policy uuid,
    p_digest text, p_amount text, p_currency text)
RETURNS TABLE (enforcement_id uuid, request_id uuid, policy_version_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE d pol.review_decision; r pol.action_request; e record;
BEGIN
    IF p_action IS DISTINCT FROM 'TransitionPlatformSubscription' THEN
        RAISE EXCEPTION 'HELD: effect_basis_not_native' USING ERRCODE='55000',
            DETAIL='MC04 Q-E2 Part B: only the TransitionPlatformSubscription writer derives a native effect basis in B02'; END IF;
    PERFORM api._require_verified_subject(p_subject);
    SELECT * INTO d FROM pol.review_decision x WHERE (x.tenant_id,x.id)=(p_tenant,p_review);
    IF FOUND THEN SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(d.tenant_id,d.request_id); END IF;
    IF d.id IS NULL OR r.id IS NULL OR d.decision<>'APPROVE' OR r.action_key<>p_action OR r.scope_id<>p_scope
       OR r.payload->>'effect_digest' IS DISTINCT FROM p_digest THEN
        RAISE EXCEPTION 'review_not_an_approval_of_this_effect' USING ERRCODE='42501'; END IF;
    IF d.policy_version_id IS DISTINCT FROM p_policy THEN RAISE EXCEPTION 'review_policy_version_mismatch' USING ERRCODE='23514'; END IF;
    SELECT * INTO e FROM api._enforce_native_effect(p_subject,p_tenant,p_scope,p_action,p_amount,p_currency,p_digest,r.id);
    IF e.policy_version_id IS DISTINCT FROM p_policy THEN RAISE EXCEPTION 'review_policy_version_mismatch' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT e.enforcement_id, r.id, e.policy_version_id;
END $$;

-- ---------------------------------------------------------------- B2. api.transition_platform_subscription (K-3 handover H -> Q)
-- Latest definition 054_guards.sql:952-1101, verbatim except two places, each marked "056 Part B" below:
--   (1) after the expected-version check: a new subscription naming another tenant's subscription id is refused (42501 subscription_not_in_tenant)
--       before any approval is consumed (it was refused only by the primary key at the INSERT, after the consumer);
--   (2) the consumer line (054:1048): api._consume_effect_approval(..., dg) -> api._consume_native_effect_approval(..., dg, trim_scale(p.price)::text,
--       p.currency::text). p is the plan version bound in dg and read by sas.published_plan after the tenant-wide subscription lock; the
--       subscription row is locked FOR UPDATE by (tenant_id, id); both happen before the consumer. Owner, SECURITY DEFINER, search_path and the
--       c10_app_writer grant (044) are kept by CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION api.transition_platform_subscription(p_subject text, p_tenant uuid, p_scope uuid, p_subscription uuid, p_transition text,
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
    PERFORM sas.resource_admission('TransitionPlatformSubscription');   -- 054 F4: after authority, before any effect (K-4 step 4)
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
    -- 056 Part B (MC04 O-3): a new subscription (no row of THIS tenant; expected version 0, under the tenant-wide lock above) must not name a
    -- subscription id of another tenant: refused by name before any approval is consumed.
    IF s.id IS NULL AND EXISTS (SELECT FROM sas.platform_subscription x WHERE x.id=p_subscription) THEN
        RAISE EXCEPTION 'subscription_not_in_tenant' USING ERRCODE='42501'; END IF;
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
    -- 056 Part B (MC04 O-2/O-8): the effect basis is the writer's own native fact, never the request payload: the exact price and currency of
    -- the digest-bound, published, immutable plan version p (FREE branches: 0; PROPOSE_PAID: the PAID_CANDIDATE price). trim_scale drops
    -- trailing zeros only; more than 6 fractional or 18 integer digits is C1E01 INPUT_INVALID in the engine (no rounding, no fallback).
    SELECT * INTO c FROM api._consume_native_effect_approval(p_subject, p_tenant, p_scope, 'TransitionPlatformSubscription', p_review, p_policy_version_id, dg,
        trim_scale(p.price)::text, p.currency::text);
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

-- ---------------------------------------------------------------- B3. privileges of the new private consumer
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname='_consume_native_effect_approval' LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, c10_app_writer, c10_app_reader', r.sig);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
    END LOOP;
END $$;

-- ---------------------------------------------------------------- A5. fail-closed self-check (Part A and Part B)
-- Every private helper: owner c10_definer, SECURITY DEFINER, search_path pinned to pg_catalog, pg_temp, and no EXECUTE for c10_app_writer,
-- c10_app_reader or PUBLIC. The two public writers keep the same owner, SECURITY DEFINER and pinned search_path, and their c10_app_writer grant.
DO $$ DECLARE f record; BEGIN
    FOR f IN SELECT x.sig, x.private, to_regprocedure(x.sig) AS oid FROM (VALUES
        ('api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)',true),
        ('api._consume_effect_approval(text,uuid,uuid,text,uuid,uuid,text)',true),
        ('api._consume_native_effect_approval(text,uuid,uuid,text,uuid,uuid,text,text,text)',true),
        ('api.enforce_effect(text,uuid,uuid,text,text,text,boolean,text,uuid)',false),
        ('api.transition_platform_subscription(text,uuid,uuid,uuid,text,uuid,timestamptz,timestamptz,uuid,uuid,bigint,uuid,timestamptz,text)',false)) x(sig,private) LOOP
        IF f.oid IS NULL OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f.oid AND p.prosecdef AND pg_get_userbyid(p.proowner)='c10_definer'
                                         AND p.proconfig='{"search_path=pg_catalog, pg_temp"}'::text[]) THEN
            RAISE EXCEPTION 'Q-E2: % is not c10_definer-owned SECURITY DEFINER with a pinned search_path', f.sig USING ERRCODE='55000'; END IF;
        IF f.private AND (has_function_privilege('c10_app_writer',f.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',f.oid,'EXECUTE')
                          OR has_function_privilege('public',f.oid,'EXECUTE')) THEN
            RAISE EXCEPTION 'Q-E2: internal enforcement helper % is executable by an app role or PUBLIC', f.sig USING ERRCODE='55000'; END IF;
        IF NOT f.private AND NOT has_function_privilege('c10_app_writer',f.oid,'EXECUTE') THEN
            RAISE EXCEPTION 'Q-E2: % lost its c10_app_writer grant', f.sig USING ERRCODE='55000'; END IF;
    END LOOP;
END $$;
