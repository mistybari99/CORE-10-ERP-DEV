-- M056 slice Q effect-basis hold (MC04 ruling Q-E2 of 2026-12-08, Part A only; Owner decision 2026-12-08 governance/B02.json
--   foundation_closure_register.owner_decision_b02_exit_path_2026_12_08 decision_ka_qe2; mc04_rulings_2026_12_08/Q-E2; thread contracts
--   K-3 (migration 056 -> slice Q, handover entries api.enforce_effect and api._consume_effect_approval E -> Q)).
-- Sources: migrations/035_policy_lifecycle_and_enforcement.sql:278-307 (api.enforce_effect, never replaced before this migration) and
--   :319-326 (its grant loop); 036 (pol.require_read_committed, api.assert_enforced); 043_pack_catalog_and_profile_activation.sql:432-449
--   (api._consume_effect_approval, never replaced before this migration); design QE2 qe2_delta.md Part A (A1-A5; Part B not built).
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
--     call: 049 api.activate_profile SUPERSEDE branch, 043 api.transition_capability_assignment, 054 api.transition_platform_subscription.
--   * NEW api._enforce_native_effect (private engine; c10_definer, SECURITY DEFINER, search_path pg_catalog, pg_temp; no app, reader or PUBLIC
--     EXECUTE): the 035 body minus p_mandatory and minus the below-threshold branch. Mandatory review is fixed true; an approval is always
--     required (NULL -> 55000 HELD); pol.effect_approval_valid then requires the approved request to EQUAL the writer's own amount, currency,
--     digest, action, scope and policy version. The C1E01 contract is kept for it: INPUT_INVALID, ACTION_NOT_MONETARY, SOURCE_MISSING,
--     CURRENCY_MISMATCH, APPROVAL_INVALID (APPROVAL_REQUIRED can no longer occur). C1E02 commit revalidation (035 constraint trigger) and C1E03
--     (pol.require_read_committed, called first) apply to every row it writes. It has NO caller in B02: it exists only for the first qualified
--     owning-domain writer (below); its signature takes no mandatory flag, and only definer-owned writer code can reach it.
--   * Privileges (A4) by one pg_proc loop over exactly the three names; fail-closed self-check (A5).
--   * K-3: api.enforce_effect and api._consume_effect_approval pass from slice E (052, merged) to slice Q by the recorded handover
--     (thread_contracts.K-3.handover); slice Q owns migration 056 and replaces nothing else. api._enforce_native_effect is created here.
--   * No table, column, FK, trigger, grantable action (K-1), work class (K-5) or support table (K-2) is added or changed.
--
-- HELD (55000 'HELD: effect_basis_not_native'), with re-entry
--   H-56-1 Every direct or TS-contract call of api.enforce_effect (caller basis): enforcement fixtures, remediation amount-10, the restricted
--          quorum workflow, src/enforcement-contract-postgres.ts (no production caller exists). Re-entry: none for a caller basis (the ruling
--          rejects it); a monetary module enforces through its own native writer and api._enforce_native_effect.
--   H-56-2 ActivateProfile SUPERSEDE (049 api.activate_profile, after its lock order, at the consumer): no native amount (FND-B02-18 MONETARY
--          '0' workaround); consistent with the Q-E1 interim. A first activation (no ACTIVE plan) never reaches enforcement and is unchanged.
--   H-56-3 TransitionCapabilityAssignment (043, C-293): same as H-56-2; Q-E1 interim HELD.
--   H-56-4 TransitionPlatformSubscription (054, at the consumer after validation, admission, locks and state checks): request-payload amount.
--          Re-entry: design Part B (the writer derives the plan version's price and currency) only if MC04 accepts O-2/O-3; otherwise stays
--          HELD. Consequence for B02: no subscription, term, entitlement or subscription transition is produced by any writer.
--   Re-entry for every (c) path: the first qualified owning-domain slice (e.g. B04 actual purchase / stock / FIN / PAY basis) whose single
--   owning writer derives amount, currency and digest server-side from durable native facts in its own locked transaction, calls
--   api._enforce_native_effect (or a reviewed consumer passing that derived basis), and proves with its own fail-first suite the ruling's
--   negatives: understated amount, wrong currency, missing / forged basis or approval, below-threshold actual source, exactly threshold / cap,
--   authority or policy revocation between approval and commit, changed payload between approval and commit, direct helper call denied,
--   same-key retry, injected rollback.
--
-- DISCLOSED LIMITS
--   (a) C1E02 commit revalidation, the authority barrier on enforcement and C1E03 on the engine have NO live evidence in B02 without Part B
--       (design O-6): the only ALLOW evidence came from caller-basis paths the ruling invalidates, and a fixture calling the private engine
--       would fabricate a native producer. tests/b02-effect-basis-postgres.mjs proves the engine's refusals (owner probes, rolled back) and
--       that nothing reaches it; no engine ALLOW is produced anywhere.
--   (b) Part B (api._consume_native_effect_approval and the 054 one-line change) is NOT built: it waits for MC04 on O-2/O-3 and needs an
--       H -> Q handover of api.transition_platform_subscription.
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
    IF to_regprocedure('api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)') IS NOT NULL THEN
        RAISE EXCEPTION '056 expects no api._enforce_native_effect before it' USING ERRCODE='55000'; END IF;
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

-- ---------------------------------------------------------------- A5. fail-closed self-check
DO $$ BEGIN
    IF has_function_privilege('c10_app_writer','api._enforce_native_effect(text,uuid,uuid,text,text,text,text,uuid)','EXECUTE')
       OR has_function_privilege('c10_app_writer','api._consume_effect_approval(text,uuid,uuid,text,uuid,uuid,text)','EXECUTE') THEN
        RAISE EXCEPTION 'Q-E2: an internal enforcement helper is executable by c10_app_writer' USING ERRCODE='55000'; END IF;
END $$;
