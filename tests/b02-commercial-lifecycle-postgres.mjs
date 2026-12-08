// M044 platform commercial lifecycle (migration 044; Owner decisions B-1, B-8/B-9, B-13, D-04 of 2026-12-06) on real PostgreSQL through an
// ACTUAL restricted LOGIN role and the real api.* functions. One fixture per branch and per switch:
//   plain      an UNARMED (operational-shaped) database: the synthetic lane producer fails closed, every lane stays OFF, direct writes refused
//   lanes      B-1 synthetic-only TransitionActivationLane: shape, authority, independent synthetic review, single use, replay, ON and OFF again,
//              and a dead marker (provisioner role shape changed) turns every synthetic lane OFF and the producer fails closed
//   provision  INDEPENDENT ProvisionTenant branch: lane OFF refused, independent review, consent, replay, single use, already classified,
//              direct class writes keep the 025 refusal; lane switched OFF again keeps existing tenants and refuses new onboarding
//   plans      PublishPlatformPlan: FREE (D-04 NO_PAYABLE, ZERO_INFORMATIONAL, not configured), PAID_CANDIDATE, floors, review independence
//   subscription  TransitionPlatformSubscription FREE lifecycle with independent single-use approvals, eligibility, owned/unclassified floor,
//              paid and scheduled branches HELD with the lane OFF and ON
//   d04        IssuePlatformInvoice per plan version: NO_PAYABLE -> NOT_APPLICABLE, ZERO_INFORMATIONAL -> HELD (B-8), unset -> refused,
//              switch by a new plan version (existing subscriptions keep their version), paid -> HELD by lane, then B-8/B-9
//   settlement RecordPlatformSettlement channel routing with the lanes OFF and ON; billing tables refuse every direct write
//   renewal   RENEW_FREE (same plan only; the subscription row is not switched early), then CANCEL / SUSPEND after the renewal void it
//             (state and eligibility after the original end), RESUME_FREE restores exactly the suspended span
//   suspended_tenant  the platform-owner renewal branch for a SUSPENDED tenant (M045 resume deadlock); the tenant path stays refused
// Review of 5e81da8 pinned here: operational root refused (plain), bounded platform review validity (expired, revoked reviewer), renewal
// voiding, B-14 renewal plan change, marker death covering subscriptions and PLAN eligibility, named tenant-wide overlap refusal.
// Second review of 44f1ab4 pinned here: M1 (suspended_tenant: a cancelled / suspended subscription stays so after its span and the platform
// renewal refuses it), S1 (lane_revision), S2 (renewal R3), C1 (suspended_tenant cut-over before the term start), C2 (renewal replay state).
// M056 (MC04 Q-E2, Part A): every approved TransitionPlatformSubscription is HELD 55000 at its approval consumer (recorded as such). The
// subscription state later tests stand on (invoicing, the platform renewal branch, cut-over / version / overlap / superuser probes,
// eligibility) is a DISCLOSED NON-NATIVE fixture written after each HELD call (fixtureSubscription / fixtureCutOver in
// tests/b02-synthetic-harness.mjs: superuser, triggers off, the rows the writer would have written, no subscription_transition); state reads
// in subscription, d04, renewal, switch_off, marker_death and suspended_tenant therefore read fixture rows. 044's platform renewal branch
// (api.renew_platform_subscription), invoicing, settlement, lanes and plans stay native.
// SYNTHETIC principals, tenants and evidence in throwaway databases. Usage:
//   node tests/b02-commercial-lifecycle-postgres.mjs local <unix-socket-dir> <armed-database> <plain-database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import util from 'node:util';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,decideFor,seedGenesisRoute,DAY} from './lib-settings-flow.mjs';
import {syntheticRoot,platformGrant,ceremonyRoot} from './lib-synthetic-root.mjs';
import {fixtureSubscription,fixtureCutOver} from './b02-synthetic-harness.mjs';

const [mode,socketDir,database,plainDatabase]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database||!plainDatabase)throw new Error('usage: local <socket-dir> <armed-database> <plain-database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const plain=postgres({host:socketDir,user:'postgres',database:plainDatabase,max:2,onnotice:()=>{}});
const ACTION='TransitionPlatformSubscription';
const NAMES=['maker','req','sign','rev1','rev2','owner','publisher','adopter','buyer','outsider','laneOp2','provRev2',
  'planPub','planRev','laneOp','laneRev','prov','provRev','invoicer','settler','planRev2','renewer','renewRev','laneRev2','suspender','resumer'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_cl_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const wPlain=postgres({host:socketDir,user:W,database:plainDatabase,max:1,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const sha=s=>createHash('sha256').update(s).digest('hex');
// SQLSTATE plus the exact refusal text.
const refusal=async f=>{try{await f();return 'ALLOWED';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const live=()=>new Date(Date.now()-50);                    // the database clock within the 5 s live tolerance (same host)
const until=()=>new Date(Date.now()+DAY);
const rvUntil=()=>new Date(Date.now()+3600_000);             // a platform review's validity (bounded: at most 24 h)
const LANES=['OWNED_OPERATION','INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PUBLIC_CHANNEL','PROVIDER','PAID_INFRA','IMG_BRIDGE'];
const lanesOn=async(db=admin)=>Object.fromEntries(await Promise.all(LANES.map(async l=>[l,(await db`SELECT sas.activation_lane_active(${l},clock_timestamp()) a`)[0].a])));
const census=async db=>(await db`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname<>'api'`)[0].n;
const results={};
// The pinned receipt (observed on c43pg, PostgreSQL image sha256:1eff563f..., then fixed here): every branch and refusal, exact SQLSTATE and text.
// M056: subscription, d04, renewal, switch_off and suspended_tenant re-pinned from a run on 001-056 (same image): the HELD values, subscription.key_reused_other_payload
// (40001: no idempotency record can be committed) and the new suspended_tenant.xa_activate / xb_activate keys; nothing else changed.
const EXPECTED={
  "plain":{"no_live_marker": true, "lane_producer": "55000:TransitionActivationLane has no admitted executable producer", "lanes_on": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": false, "COMMERCIAL_BILLING": false, "PUBLIC_CHANNEL": false, "PROVIDER": false, "PAID_INFRA": false, "IMG_BRIDGE": false}, "superuser_lane_insert": "55000:TransitionActivationLane has no admitted executable producer", "superuser_independent_class": "55000:qualified native class writer unavailable for this class", "publish_without_platform_grant": "42501:platform_authority_not_current", "operational_root": "OPERATIONAL", "operational_review": "42501:platform_authority_not_current", "operational_publish": "42501:platform_authority_not_current", "operational_rows": 0, "lane_rows": 0, "security_definer_outside_api": 3},
  "lanes":{"before": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": false, "COMMERCIAL_BILLING": false, "PUBLIC_CHANNEL": false, "PROVIDER": false, "PAID_INFRA": false, "IMG_BRIDGE": false}, "no_producer_for_lane": "55000:HELD: no synthetic producer for this lane", "invalid_state": "23514:lane_request_invalid", "no_platform_grant": "42501:platform_authority_not_current", "review_of_other_request": "42501:lane_review_not_independent_synthetic_approval", "self_review": "42501:lane_review_not_independent_synthetic_approval", "reviewer_without_grant": "42501:platform_authority_not_current", "on": {"lane": "INDEPENDENT_ONBOARDING", "state": "ACTIVE", "revision": "1", "replayed": false}, "replay": true, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "review_reused_new_key": "40001:stale_expected_revision", "other_actor_same_key": "23505:idempotency_key_reused_by_another_actor", "operator_without_grant": "42501:platform_authority_not_current", "after_on": true, "superuser_insert_still_held": "55000:TransitionActivationLane has no admitted executable producer", "app_role_insert": "42501:permission denied for schema sas", "lane_row_update": "23514:activation_policy_version identity is immutable"},
  "provision":{"lane_off": "55000:HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE", "no_grant": "42501:platform_authority_not_current", "review_of_other_request": "42501:provisioning_review_not_independent_approval_of_this_request", "self_review": "42501:provisioning_review_not_independent_approval_of_this_request", "positive": {"tenant_class": "INDEPENDENT", "replayed": false}, "replay": true, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "review_reused_new_key": "23505:provisioning_review_already_consumed", "already_classified": "23514:tenant_already_classified", "consent_from_other_tenant": "23503:evidence_reference_not_in_tenant", "class_now": "INDEPENDENT", "superuser_independent_class": "55000:qualified native class writer unavailable for this class", "class_row_update": "23514:tenant_class_history identity is immutable"},
  "plans":{"free_no_payable": {"state": "PUBLISHED_CANDIDATE", "replayed": false}, "replay": true, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "review_reused_new_key": "23505:plan_review_already_consumed", "free_zero_informational": "PUBLISHED_CANDIDATE", "free_not_configured": "PUBLISHED_CANDIDATE", "paid_candidate": "PUBLISHED_CANDIDATE", "free_nonzero_price": "23514:plan_price_floor", "paid_zero_price": "23514:plan_price_floor", "paid_with_free_statement": "23514:free_statement_only_on_free_plan", "unknown_free_statement": "23514:plan_request_invalid", "held_capability": "55000:HELD: held capability cannot be published in a plan", "review_of_other_request": "42501:plan_review_not_independent_approval_of_this_request", "self_review": "42501:plan_review_not_independent_approval_of_this_request", "no_grant": "42501:platform_authority_not_current", "review_validity_over_24h": "23514:platform_review_invalid", "review_validity_past": "23514:platform_review_invalid", "expired_review": "42501:platform_review_expired", "revoked_reviewer": "42501:platform_review_reviewer_not_current", "published_plan_update": "55000:published plan version is immutable", "unpublished_fixture_plan_update": "ALLOWED", "free_statement_by_version": {"free-a/1": "NO_PAYABLE", "free-n/1": "UNSET", "free-z/1": "ZERO_INFORMATIONAL", "paid-std/1": "UNSET"}},
  "subscription":{"eligible_before": false, "unclassified_tenant": "55000:HELD: platform subscription requires a current INDEPENDENT tenant class", "no_grant": "42501:authority held", "paid_plan_on_free_transition": "23514:free_transition_requires_zero_price_plan", "invalid_interval": "23514:subscription_request_invalid", "unknown_transition": "23514:subscription_request_invalid", "activate_paid_lane_off": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "renew_paid_without_commercial_review": "23514:subscription_request_invalid", "schedule_plan_change": "55000:HELD: no selected executor applies a future-effective plan change (B-14)", "unapproved": "55000:HELD: effect_basis_not_native", "approval_of_other_transition": "55000:HELD: effect_basis_not_native", "policy_mismatch": "55000:HELD: effect_basis_not_native", "activate": "55000:HELD: effect_basis_not_native", "replay": "55000:HELD: effect_basis_not_native", "key_reused_other_payload": "40001:stale_expected_version", "stale_version": "40001:stale_expected_version", "approval_reused_directly": "55000:HELD: effect_basis_not_native", "eligible_after_activate": {"alpha": true, "beta": true, "uncovered": false}, "plan_entitlements": 2, "self_approval": "55000:HELD: effect_basis_not_native", "suspend": "55000:HELD: effect_basis_not_native", "eligible_after_suspend": false, "resume": "55000:HELD: effect_basis_not_native", "eligible_after_resume": true, "propose_paid": "55000:HELD: effect_basis_not_native", "eligible_after_proposal": true, "cancel": "55000:HELD: effect_basis_not_native", "eligible_after_cancel": false, "state_now": "CANCELLED", "term_states": "ACTIVE,SUSPENDED,ACTIVE,CANCELLED,PROPOSED", "superuser_subscription_insert": "55000:qualified native entitlement writer unavailable", "superuser_plan_entitlement": "55000:qualified native entitlement writer unavailable for this source", "superuser_entitlement_rewrite": "55000:qualified native entitlement writer unavailable", "superuser_term_rewrite": "55000:qualified native entitlement writer unavailable", "app_role_term_insert": "42501:permission denied for schema sas"},
  "d04":{"option_a_no_payable": "NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)", "option_b_zero_informational": "55000:HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)", "concurrent_overlapping_subscription": "55000:HELD: effect_basis_not_native", "option_b_cancelled": "55000:HELD: effect_basis_not_native", "not_configured": "23514:free_statement_not_configured", "not_configured_cancelled": "55000:HELD: effect_basis_not_native", "switch_published": "PUBLISHED_CANDIDATE", "switch_existing_subscription_keeps_version": "NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)", "switch_new_subscription": "55000:HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)", "configure_published": "PUBLISHED_CANDIDATE", "unset_version_subscription_still_refused": "23514:free_statement_not_configured", "configured_version_subscription": "NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)", "open_obligations": 0, "paid_proposal_new_subscription": "55000:HELD: effect_basis_not_native", "paid_proposal_access": false, "paid_invoice_lane_off": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "no_grant": "42501:platform_authority_not_current", "unknown_subscription": "23503:subscription_not_found"},
  "renewal":{"renew": "55000:HELD: effect_basis_not_native", "renew_row_not_switched": {"term_kept": true, "plan_kept": true, "state": "ACTIVE", "version": 2}, "renewed_state_after_original_end": "ACTIVE", "renewed_eligible_after_original_end": true, "renew_twice_from_original_end": "23514:renewal_must_continue_the_active_term", "renew_onto_other_plan": "55000:HELD: a renewal onto another plan version is a future-effective plan change (B-14)", "cancel_up_to_original_end_only": "23514:cut_over_must_keep_term_end_and_plan", "cancel": "55000:HELD: effect_basis_not_native", "cancelled_eligible_now": false, "cancelled_state_after_original_end": "CANCELLED", "cancelled_eligible_after_original_end": false, "cancelled_terms": "ACTIVE,CANCELLED,CANCELLED", "cancelled_entitlements": "ACTIVE,VOID", "suspend": "55000:HELD: effect_basis_not_native", "suspended_eligible_now": false, "suspended_state_after_original_end": "SUSPENDED", "suspended_eligible_after_original_end": false, "resume_to_original_end_only": "23514:resume_restores_exactly_the_suspended_span", "resume": "55000:HELD: effect_basis_not_native", "resumed_eligible_now": true, "resumed_state_after_original_end": "ACTIVE", "resumed_eligible_after_original_end": true, "resumed_terms": "ACTIVE,SUSPENDED,ACTIVE,CANCELLED", "final_cancel": "55000:HELD: effect_basis_not_native", "final_state_after_original_end": "CANCELLED", "final_terms": "ACTIVE,SUSPENDED,ACTIVE,CANCELLED,CANCELLED", "final_entitlements": "ACTIVE,ACTIVE,VOID", "renew_from_voided_instant": "55000:HELD: effect_basis_not_native", "voided_and_live_at_that_instant": "ACTIVE,VOID", "renewed_y_cancelled": "55000:HELD: effect_basis_not_native", "superuser_void_rewrite": "55000:qualified native entitlement writer unavailable"},
  "settlement":{"lanes_off": {"provider_receipt": "55000:HELD: PROVIDER lane is not ACTIVE (no activated adapter)", "cash_receipt": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "manual_bank_refund": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "credit_note": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE"}, "refund_without_original": "23514:settlement_request_invalid", "credit_note_with_channel": "23514:settlement_request_invalid", "zero_amount": "23514:settlement_amount_must_be_positive (FREE yields no payable)", "no_grant": "42501:platform_authority_not_current", "billing_direct_insert": {"issuer_binding": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "platform_invoice": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "platform_invoice_line": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "platform_settlement": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "issuer_posting_receipt": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)"}},
  "lanes_on":{"COMMERCIAL_BILLING": "ACTIVE", "PROVIDER": "ACTIVE", "lanes": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": true, "COMMERCIAL_BILLING": true, "PUBLIC_CHANNEL": false, "PROVIDER": true, "PAID_INFRA": false, "IMG_BRIDGE": false}, "activate_paid": "55000:HELD: no admitted issuer binding / commercial activation review writer (B-8)", "paid_invoice": "55000:HELD: issuer binding and FIN/PAY posting not admitted (B-8, B-9)", "settlement": {"provider_receipt": "23503:platform_invoice_not_found", "cash_receipt": "23503:platform_invoice_not_found", "manual_bank_refund": "23503:platform_invoice_not_found", "credit_note": "23503:platform_invoice_not_found"}},
  "switch_off":{"disabled": "2", "lane_on": false, "new_onboarding": "55000:HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE", "existing_class": "INDEPENDENT", "existing_tenant_can_still_subscribe": "55000:HELD: effect_basis_not_native", "lane_revisions": "COMMERCIAL_BILLING#1=ACTIVE,INDEPENDENT_ONBOARDING#1=ACTIVE,INDEPENDENT_ONBOARDING#2=DISABLED,PROVIDER#1=ACTIVE"},
  "lane_revision":{"disable": "2", "stale_approval_old_revision": "40001:stale_expected_revision", "stale_approval_current_revision": "42501:lane_review_not_independent_synthetic_approval", "lane_still_off": false, "same_reviewer_reapproves": "3", "lane_on_again": true},
  "marker_death":{"live_marker": "dead", "lanes": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": false, "COMMERCIAL_BILLING": false, "PUBLIC_CHANNEL": false, "PROVIDER": false, "PAID_INFRA": false, "IMG_BRIDGE": false}, "lane_producer": "55000:TransitionActivationLane has no admitted executable producer", "publish": "42501:platform_authority_not_current", "plan_eligible": false, "activate": "55000:HELD: platform commercial state requires the live synthetic marker", "renew": "55000:HELD: platform commercial state requires the live synthetic marker", "history_kept": "ACTIVE", "live_again": true, "lanes_again": true, "plan_eligible_again": true},
  "suspended_tenant":{"s6_cancelled": "55000:HELD: effect_basis_not_native", "cancel_cut_before_current_term_start": "23514:cut_over_must_follow_the_current_term_start", "xa_cancel": "55000:HELD: effect_basis_not_native", "suspend_cut_before_current_term_start": "23514:cut_over_must_follow_the_current_term_start", "xb_suspend": "55000:HELD: effect_basis_not_native", "short_term": "55000:HELD: effect_basis_not_native", "platform_branch_for_active_tenant": "55000:HELD: the platform renewal branch serves only a SUSPENDED tenant; an ACTIVE tenant renews through TransitionPlatformSubscription", "lapsed_state": "EXPIRED", "cancelled_state_after_span": "CANCELLED", "suspended_state_after_span": "SUSPENDED", "tenant_renew_after_cancelled_span": "23514:renewal_must_continue_the_active_term", "tenant_admin_renew_while_suspended": "42501:authority held", "tenant_admin_activate_while_suspended": "42501:authority held", "platform_no_grant": "42501:platform_authority_not_current", "platform_renew_cancelled": "23514:platform_renewal_refused_for_a_cancelled_or_suspended_subscription", "platform_renew_suspended": "23514:platform_renewal_refused_for_a_cancelled_or_suspended_subscription", "cancelled_terms": "ACTIVE,CANCELLED", "suspended_terms": "ACTIVE,SUSPENDED", "eligible_after_refusals": false, "platform_self_review": "42501:platform_renewal_review_not_independent_approval_of_this_request", "platform_other_plan": "55000:HELD: a renewal onto another plan version is a future-effective plan change (B-14)", "platform_renew": {"state": "ACTIVE", "renewal_kind": "LAPSED", "effects": 3, "replayed": false}, "platform_replay": {"state": "ACTIVE", "renewal_kind": "LAPSED", "effects": 3, "replayed": true}, "platform_review_reused": "23505:platform_renewal_review_already_consumed", "state_now": "ACTIVE", "plan_eligible": true, "term_link": true, "platform_renew_continue": {"state": "ACTIVE", "renewal_kind": "CONTINUE", "effects": 3, "replayed": false}, "terms": "ACTIVE,ACTIVE,ACTIVE", "tenant_state": {"state": "SUSPENDED", "unchanged": true}, "xl_cancel": "55000:HELD: effect_basis_not_native", "platform_replay_after_cancel": {"state": "CANCELLED", "renewal_kind": "LAPSED", "effects": 3, "replayed": true}, "xa_activate": "55000:HELD: effect_basis_not_native", "xb_activate": "55000:HELD: effect_basis_not_native"},
  "security_definer_outside_api":3,
  "api_functions_owned_by_definer":17,
  "app_writer_executable":"issue_platform_invoice,provision_independent_tenant,publish_platform_plan,record_platform_settlement,renew_platform_subscription,review_platform_command,transition_activation_lane,transition_platform_subscription",
  "forced_rls":11
};

try {
// ================= plain: an unarmed database (no live isolation marker) =================
const pl={};
pl.no_live_marker=(await plain`SELECT foundation.live_synthetic_marker() m`)[0].m===null;
pl.lane_producer=await refusal(()=>wPlain`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',0,${uuid()}::uuid,'plain-lane-1')`);
pl.lanes_on=await lanesOn(plain);
pl.superuser_lane_insert=await refusal(()=>plain`INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
  VALUES(${uuid()},'fixture.lane',1,'INDEPENDENT_ONBOARDING','ACTIVE',now(),${uuid()},${'a'.repeat(64)})`);
pl.superuser_independent_class=await refusal(()=>plain`INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
  VALUES (${uuid()},${uuid()},'INDEPENDENT',NULL,now(),NULL,${uuid()},NULL,NULL)`);
pl.publish_without_platform_grant=await refusal(()=>wPlain`SELECT * FROM api.publish_platform_plan(${S('planPub')},'free-plain','1',ARRAY['cap.alpha'],'FREE','0','XTS',${live()},${uuid()}::uuid,'NONE','FIXED_TERM','NO_PAYABLE','plain-pub-1')`);
// review must-fix 2: an OPERATIONAL (unmarked) root ceremony with platform grants admits neither a platform reviewer nor a platform writer
{
  const opRoot=await ceremonyRoot(plain),OP={pub:uuid(),rev:uuid()};
  pl.operational_root=opRoot.marker===null?'OPERATIONAL':'MARKED';
  for(const [k,id] of Object.entries(OP))await plain`INSERT INTO iam.principal VALUES (${id},1,now(),now(),${'synthetic-op-'+k},'ACTIVE')`;
  for(const [id,c] of [[OP.pub,'PublishPlatformPlan'],[OP.rev,'ReviewPlatformPlan']])
    await plain`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
      VALUES (${uuid()},${id},${c},'PLATFORM',NULL,now()-interval '1 hour',now()+interval '1 day','ACTIVE',${'c'.repeat(64)},${opRoot.id})`;
  const from=live();
  const [{d}]=await plain`SELECT api._plan_request_digest('op-free','1',ARRAY['cap.x']::text[],'FREE','0','XTS',${from}::timestamptz,'NONE','FIXED_TERM','NO_PAYABLE')::text d`;
  pl.operational_review=await refusal(()=>wPlain`SELECT * FROM api.review_platform_command('synthetic-op-rev','PublishPlatformPlan',${d},'APPROVE','operational review',${rvUntil()})`);
  pl.operational_publish=await refusal(()=>wPlain`SELECT * FROM api.publish_platform_plan('synthetic-op-pub','op-free','1',ARRAY['cap.x']::text[],'FREE','0','XTS',${from}::timestamptz,${uuid()}::uuid,'NONE','FIXED_TERM','NO_PAYABLE','op-pub-1')`);
  pl.operational_rows=(await plain`SELECT ((SELECT count(*) FROM sas.platform_command_review)+(SELECT count(*) FROM sas.plan_publication))::int n`)[0].n;
}
pl.lane_rows=(await plain`SELECT count(*)::int n FROM sas.activation_policy_version`)[0].n;
pl.security_definer_outside_api=await census(plain);
results.plain=pl;

// ================= world: platform root + grants (armed database), subscriber tenants, settings for the transition action =================
await seedPlan(admin,P,PLAN);
assert.ok((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m,'the armed database must carry a live marker');
const root=await syntheticRoot(admin);
const pgrant=(k,capability)=>platformGrant(admin,root,{principal:P[k],capability});
for(const [k,c] of [['planPub','PublishPlatformPlan'],['planPub','ReviewPlatformPlan'],['planRev','ReviewPlatformPlan'],['laneOp','TransitionActivationLane'],
  ['laneOp','ReviewActivationLane'],['laneRev','ReviewActivationLane'],['prov','ProvisionTenant'],['prov','ReviewTenantProvisioning'],['provRev','ReviewTenantProvisioning'],['provRev2','ReviewTenantProvisioning'],['laneOp2','TransitionActivationLane'],
  ['invoicer','IssuePlatformInvoice'],['settler','RecordPlatformSettlement'],['planRev2','ReviewPlatformPlan'],
  ['renewer','RenewPlatformSubscription'],['renewer','ReviewPlatformSubscription'],['renewRev','ReviewPlatformSubscription'],['laneRev2','ReviewActivationLane'],
  ['suspender','SuspendTenant']])await pgrant(k,c);
const I=await world(admin,P,PLAN,'indep',['req','sign','rev1','rev2','owner','publisher','adopter','buyer']);    // becomes INDEPENDENT
const I2=await world(admin,P,PLAN,'indep2',['buyer']);                                                            // onboarding after the lane is OFF again
const A=await world(admin,P,PLAN,'unclassified',['buyer']);                                                       // never classified INDEPENDENT
const decide=decideFor(admin,I,P);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await I.grant('owner',a);
await I.grant('publisher',K.PUBLISH);await I.grant('adopter',K.ADOPT);await I.grant('sign','pol.genesis.intent');
for(const k of ['sign','rev1','rev2','req','buyer'])await I.grant(k,'ReviewAction');
await I.grant('req','RegisterRuleDefinition');await I.grant('req','PublishPolicy');await I.grant('buyer',ACTION);await I.grant('req',ACTION);await A.grant('buyer',ACTION);
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:I.T,scopeId:I.R,actionKey:ACTION,subjectKind:'MONETARY'});
// The approval route for the action: Owner-configured settings with two independent reviewers, through the whole restricted lifecycle (genesis).
{
  const p={action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2};
  const v=await service.propose(tok('owner'),I.T,I.R,ACTION,false,p);
  const ev=await seedEvidence(I.T,I.R,I.vf,{key:'cl-settings',body:settingsArtifactBytes(v.parameters).toString('utf8')});
  await seedGenesisRoute({admin,A:I,P,decide,ev});
  const base={tenantId:I.T,scopeId:I.R,actionKey:ACTION,settingsVersionId:v.id};
  const vote=(who,id)=>rt.life.castReview({authorization:tok(who),tenantId:I.T,requestId:id,decision:'APPROVE',reason:'synthetic review'});
  const reg=await rt.life.requestDefinitionRegistration({...base,authorization:tok('req'),reviewUntil:until()});
  await vote('rev1',reg.requestId);const last=await vote('rev2',reg.requestId);
  const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:I.T,scopeId:I.R,approvalId:last.decisionId,versionKey:'cl1',schemaVersion:'fixture.v1',artifactId:ev.artifact});
  const effFrom=new Date(Math.ceil((Date.now()+9000)/1000)*1000);
  const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:until(),quorum:2,authorization:tok('req')});
  await vote('rev1',prq.requestId);const pv=await vote('rev2',prq.requestId);
  const pub=await rt.life.publishSettings({tenantId:I.T,scopeId:I.R,actionKey:ACTION,settingsVersionId:v.id,approvalId:pv.decisionId,ruleDefinitionId:def.definitionId,
    proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1',authorization:tok('publisher')});
  await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
  await rt.life.adopt({authorization:tok('adopter'),tenantId:I.T,scopeId:I.R,actionKey:ACTION,publicationId:pub.publicationId});
}
// One independent approval of one exact effect digest: requested by the buyer, approved by rev1 and rev2 (quorum 2 from the settings).
async function approve(digest,{requester='buyer',reviewers=['rev1','rev2']}={}){
  const rq=await rt.life.requestEffectApproval({authorization:tok(requester),tenantId:I.T,scopeId:I.R,actionKey:ACTION,amount:'0',currency:'XTS',effectDigest:digest,reviewUntil:until()});
  let last;for(const k of reviewers)last=await rt.life.castReview({authorization:tok(k),tenantId:I.T,requestId:rq.requestId,decision:'APPROVE',reason:'synthetic review'});
  const [{policy}]=await admin`SELECT policy_version_id AS policy FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`;
  return {requestId:rq.requestId,review:last.decisionId,policy,state:last.requestState};
}

// ================= lanes: B-1 synthetic-only producer =================
const ln={};
// A lane request names the revision it transitions from (second review S1): rev is the expected current revision of synthetic:<lane>.
const laneDigest=async(l,s,rev)=>(await admin`SELECT api._lane_request_digest(${l},${s},${rev}::bigint)::text d`)[0].d;
const laneReview=async(l,s,rev,who='laneRev')=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'TransitionActivationLane',${await laneDigest(l,s,rev)},'APPROVE','synthetic lane review',${rvUntil()})`)[0].review_id;
const lane=(l,s,rev,review,key,who='laneOp')=>w`SELECT * FROM api.transition_activation_lane(${S(who)},${l},${s},${rev}::bigint,${review}::uuid,${key})`;
ln.before=await lanesOn();
ln.no_producer_for_lane=await refusal(()=>lane('OWNED_OPERATION','ACTIVE',0,uuid(),'lane-x'));
ln.invalid_state=await refusal(()=>lane('INDEPENDENT_ONBOARDING','AUTHORIZED',0,uuid(),'lane-x'));
ln.no_platform_grant=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',0,uuid(),'lane-x','outsider'));
const rvOn=await laneReview('INDEPENDENT_ONBOARDING','ACTIVE',0);
ln.review_of_other_request=await refusal(()=>lane('INDEPENDENT_ONBOARDING','DISABLED',0,rvOn,'lane-x'));
const rvSelf=await laneReview('INDEPENDENT_ONBOARDING','ACTIVE',0,'laneOp');
ln.self_review=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',0,rvSelf,'lane-x'));
ln.reviewer_without_grant=await refusal(()=>laneReview('INDEPENDENT_ONBOARDING','ACTIVE',0,'outsider'));
// (Provisioning with the lane still OFF is recorded in `provision` below.)
const consent=await seedEvidence(I.T,I.R,new Date(Date.now()-3600_000),{key:'independent-consent',body:'{"consent":true}'});
const provDigest=async(T,c)=>(await admin`SELECT api._independent_provisioning_digest(${T}::uuid,${c}::uuid)::text d`)[0].d;
const provReview=async(T,c,who='provRev')=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'ProvisionTenant',${await provDigest(T,c)},'APPROVE','synthetic onboarding review',${rvUntil()})`)[0].review_id;
const provision=(T,review,c,key,who='prov')=>w`SELECT * FROM api.provision_independent_tenant(${S(who)},${T}::uuid,${review}::uuid,${c}::uuid,${key})`;
const pv={};
const rvProv=await provReview(I.T,consent.artifact);
pv.lane_off=await refusal(()=>provision(I.T,rvProv,consent.artifact,'prov-1'));
const on=(await lane('INDEPENDENT_ONBOARDING','ACTIVE',0,rvOn,'lane-on-1'))[0];
ln.on={lane:on.lane_key,state:on.state,revision:on.revision,replayed:on.replayed};
ln.replay=(await lane('INDEPENDENT_ONBOARDING','ACTIVE',0,rvOn,'lane-on-1'))[0].replayed;
ln.key_reused_other_payload=await refusal(()=>lane('COMMERCIAL_BILLING','ACTIVE',0,rvOn,'lane-on-1'));
// a consumed lane review binds a revision that is no longer current: reusing it is refused as stale before its consumption is even reached
ln.review_reused_new_key=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',0,rvOn,'lane-on-2'));
ln.other_actor_same_key=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',0,rvOn,'lane-on-1','laneOp2'));
ln.operator_without_grant=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',1,rvOn,'lane-on-3','laneRev'));
ln.after_on=(await lanesOn()).INDEPENDENT_ONBOARDING;
ln.superuser_insert_still_held=await refusal(()=>admin`INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
  VALUES(${uuid()},'fixture.lane',1,'COMMERCIAL_BILLING','ACTIVE',now(),${uuid()},${'a'.repeat(64)})`);
ln.app_role_insert=await refusal(()=>w`INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
  VALUES(${uuid()},'fixture.lane',1,'COMMERCIAL_BILLING','ACTIVE',now(),${uuid()},${'a'.repeat(64)})`);
ln.lane_row_update=await refusal(()=>admin`UPDATE sas.activation_policy_version SET state='DISABLED'`);
results.lanes=ln;

// ================= provision: INDEPENDENT ProvisionTenant branch =================
pv.no_grant=await refusal(()=>provision(I.T,rvProv,consent.artifact,'prov-1','outsider'));
pv.review_of_other_request=await refusal(()=>provision(I.T,rvProv,uuid(),'prov-1'));
pv.self_review=await refusal(async()=>{const r=(await w`SELECT review_id FROM api.review_platform_command(${S('prov')},'ProvisionTenant',${await provDigest(I.T,consent.artifact)},'APPROVE','self',${rvUntil()})`)[0].review_id;return provision(I.T,r,consent.artifact,'prov-1');});
const pOk=(await provision(I.T,rvProv,consent.artifact,'prov-1'))[0];
pv.positive={tenant_class:pOk.tenant_class,replayed:pOk.replayed};
pv.replay=(await provision(I.T,rvProv,consent.artifact,'prov-1'))[0].replayed;
pv.key_reused_other_payload=await refusal(()=>provision(A.T,rvProv,consent.artifact,'prov-1'));
pv.review_reused_new_key=await refusal(()=>provision(I.T,rvProv,consent.artifact,'prov-2'));
pv.already_classified=await refusal(async()=>provision(I.T,await provReview(I.T,consent.artifact,'provRev2'),consent.artifact,'prov-3'));
const consentA=await seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'a-consent',body:'{"consent":"a"}'});
pv.consent_from_other_tenant=await refusal(async()=>provision(A.T,await provReview(A.T,consent.artifact),consent.artifact,'prov-4'));
pv.class_now=(await admin`SELECT sas.current_tenant_class(${I.T}::uuid,clock_timestamp()) c`)[0].c;
pv.superuser_independent_class=await refusal(()=>admin`INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
  VALUES (${uuid()},${A.T},'INDEPENDENT',NULL,now(),NULL,${uuid()},NULL,NULL)`);
pv.class_row_update=await refusal(()=>admin`UPDATE sas.tenant_class_history SET effective_to=now()+interval '1 day' WHERE tenant_id=${I.T}`);
results.provision=pv;

// ================= plans: PublishPlatformPlan (D-04 chosen per plan version) =================
const pl2={};
const CAPS=['cap.alpha','cap.beta'];
const planDigest=async(o)=>(await admin`SELECT api._plan_request_digest(${o.key},${o.rev},${o.caps??CAPS}::text[],${o.kind??'FREE'},${o.price??'0'},'XTS',${o.from}::timestamptz,${o.interval??'NONE'},${o.basis??'FIXED_TERM'},${o.fs??null}::text)::text d`)[0].d;
const planReview=async(o,who='planRev',vu=rvUntil())=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'PublishPlatformPlan',${await planDigest(o)},'APPROVE','synthetic plan review',${vu})`)[0].review_id;
const publish=(o,review,key,who='planPub')=>w`SELECT * FROM api.publish_platform_plan(${S(who)},${o.key},${o.rev},${o.caps??CAPS}::text[],${o.kind??'FREE'},${o.price??'0'},'XTS',${o.from}::timestamptz,${review}::uuid,${o.interval??'NONE'},${o.basis??'FIXED_TERM'},${o.fs??null}::text,${key})`;
const plans={};
async function publishOk(name,o,key){const rv=await planReview(o);const r=(await publish(o,rv,key))[0];plans[name]=r.subject_ref;return {rv,r};}
const fa={key:'free-a',rev:'1',fs:'NO_PAYABLE',from:live()};
const {rv:rvFa,r:rFa}=await publishOk('freeA1',fa,'pub-free-a-1');
pl2.free_no_payable={state:rFa.state,replayed:rFa.replayed};
pl2.replay=(await publish(fa,rvFa,'pub-free-a-1'))[0].replayed;
pl2.key_reused_other_payload=await refusal(()=>publish({...fa,rev:'9'},rvFa,'pub-free-a-1'));
pl2.review_reused_new_key=await refusal(()=>publish(fa,rvFa,'pub-free-a-again'));
pl2.free_zero_informational=(await publishOk('freeZ',{key:'free-z',rev:'1',fs:'ZERO_INFORMATIONAL',from:live()},'pub-free-z-1')).r.state;
pl2.free_not_configured=(await publishOk('freeN',{key:'free-n',rev:'1',fs:null,from:live()},'pub-free-n-1')).r.state;
pl2.paid_candidate=(await publishOk('paid',{key:'paid-std',rev:'1',kind:'PAID_CANDIDATE',price:'12.5',interval:'MONTH',from:live()},'pub-paid-1')).r.state;
pl2.free_nonzero_price=await refusal(async()=>{const o={key:'free-bad',rev:'1',price:'1',fs:'NO_PAYABLE',from:live()};return publish(o,await planReview(o),'pub-bad-1');});
pl2.paid_zero_price=await refusal(async()=>{const o={key:'paid-bad',rev:'1',kind:'PAID_CANDIDATE',price:'0',interval:'MONTH',from:live()};return publish(o,await planReview(o),'pub-bad-2');});
pl2.paid_with_free_statement=await refusal(async()=>{const o={key:'paid-bad',rev:'2',kind:'PAID_CANDIDATE',price:'3',interval:'MONTH',fs:'NO_PAYABLE',from:live()};return publish(o,await planReview(o),'pub-bad-3');});
pl2.unknown_free_statement=await refusal(async()=>{const o={key:'free-bad',rev:'2',fs:'SILENT',from:live()};return publish(o,uuid(),'pub-bad-4');});
pl2.held_capability=await refusal(async()=>{const o={key:'free-bad',rev:'3',caps:['A-01.01'],fs:'NO_PAYABLE',from:live()};return publish(o,await planReview(o),'pub-bad-5');});
pl2.review_of_other_request=await refusal(()=>publish({key:'free-other',rev:'1',fs:'NO_PAYABLE',from:live()},rvFa,'pub-bad-6'));
pl2.self_review=await refusal(async()=>{const o={key:'free-self',rev:'1',fs:'NO_PAYABLE',from:live()};return publish(o,await planReview(o,'planPub'),'pub-bad-7');});
pl2.no_grant=await refusal(()=>publish(fa,rvFa,'pub-bad-8','outsider'));
// review should-fix 7: a platform review has a bounded validity and is re-checked at consumption
pl2.review_validity_over_24h=await refusal(()=>planReview({key:'free-v',rev:'1',fs:'NO_PAYABLE',from:live()},'planRev',new Date(Date.now()+25*3600_000)));
pl2.review_validity_past=await refusal(()=>planReview({key:'free-v',rev:'2',fs:'NO_PAYABLE',from:live()},'planRev',new Date(Date.now()-1000)));
{
  const o={key:'free-exp',rev:'1',fs:'NO_PAYABLE',from:live()};
  const rv=await planReview(o,'planRev',new Date(Date.now()+2500));   // expires inside the plan's 5 s live window
  await sleep(2900);
  pl2.expired_review=await refusal(()=>publish(o,rv,'pub-exp-1'));
  const o2={key:'free-rvk',rev:'1',fs:'NO_PAYABLE',from:live()};
  const rv2=await planReview(o2,'planRev2');
  await admin`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE principal_id=${P.planRev2}`;
  pl2.revoked_reviewer=await refusal(()=>publish(o2,rv2,'pub-rvk-1'));
}
pl2.published_plan_update=await refusal(()=>admin`UPDATE sas.plan_version SET price=1 WHERE id=${plans.freeA1}`);
pl2.unpublished_fixture_plan_update=await refusal(async()=>{await admin`UPDATE sas.plan_version SET updated_at=now() WHERE id=${PLAN}`;return 'OK';});
pl2.free_statement_by_version=Object.fromEntries((await admin`SELECT p.plan_key||'/'||p.version k, coalesce(p.definition->'parameters'->>'free_statement','UNSET') v
  FROM sas.plan_version p JOIN sas.plan_publication u ON u.plan_version_id=p.id ORDER BY 1`).map(r=>[r.k,r.v]));
results.plans=pl2;

// ================= subscription: TransitionPlatformSubscription FREE lifecycle =================
const sb={};
const digest=async(T,o)=>(await admin`SELECT api._subscription_transition_digest(${T}::uuid,${o.sub}::uuid,${o.tr},${o.plan}::uuid,${o.start??null}::timestamptz,${o.end}::timestamptz,${o.ver}::bigint,${o.cr??null}::uuid,${o.cea??null}::timestamptz)::text d`)[0].d;
const tps=(T,R,o,ap,key,who='buyer')=>w`SELECT * FROM api.transition_platform_subscription(${S(who)},${T}::uuid,${R}::uuid,${o.sub}::uuid,${o.tr},${o.plan}::uuid,${o.start}::timestamptz,${o.end}::timestamptz,
  ${ap.review}::uuid,${ap.policy}::uuid,${o.ver}::bigint,${o.cr??null}::uuid,${o.cea??null}::timestamptz,${key})`;
const shape=r=>({state:r.state,effects:r.effect_refs.length,replayed:r.replayed});
const eligible=async(cap='cap.alpha',T=I.T,R=I.R)=>(await admin`SELECT sas.entitlement_eligible(${T}::uuid,${R}::uuid,${cap},clock_timestamp()) e`)[0].e;
const NOAP={review:uuid(),policy:uuid()};
// M056 (MC04 Q-E2): TransitionPlatformSubscription is HELD 55000 at its approval consumer (the request payload is not an effect basis): every
// approved call below that committed before 056 is recorded HELD. Where a LATER test of another writer or guard stands on a subscription
// (invoicing, the platform renewal branch, eligibility, cut-over / version / superuser probes), the rows that call would have written are a
// DISCLOSED NON-NATIVE fixture (fixtureSubscription / fixtureCutOver, tests/b02-synthetic-harness.mjs: superuser, triggers off, no
// subscription_transition, citing the APPROVE decision of the HELD call's approval). TPS's own lifecycle results (renewal, voiding) get no
// fixture: they are re-pinned to what the HELD calls leave (nothing).
const fxActivate=(sub,plan,start,end,ap,state='ACTIVE',T=I.T,R=I.R)=>fixtureSubscription(admin,{tenant:T,scope:R,sub,plan,start,end,state,review:ap.review});
const fxCut=(sub,cut,state,ap,T=I.T,R=I.R)=>fixtureCutOver(admin,{tenant:T,scope:R,sub,cut,state,review:ap.review});
const fxRenew=(sub,plan,start,end,ap)=>fixtureSubscription(admin,{tenant:I.T,scope:I.R,sub,plan,start,end,review:ap.review,renewal:true});
const cutNow=async()=>{await sleep(150);return live();};   // a cut-over instant safely after the fixture term it follows
const S1=uuid(),END=new Date(Date.now()+30*DAY);
sb.eligible_before=await eligible();
sb.unclassified_tenant=await refusal(()=>tps(A.T,A.R,{sub:uuid(),tr:'ACTIVATE_FREE',plan:plans.freeA1,start:live(),end:END,ver:0},NOAP,'a-1'));
sb.no_grant=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'ACTIVATE_FREE',plan:plans.freeA1,start:live(),end:END,ver:0},NOAP,'s-x','outsider'));
sb.paid_plan_on_free_transition=await refusal(()=>tps(I.T,I.R,{sub:uuid(),tr:'ACTIVATE_FREE',plan:plans.paid,start:live(),end:END,ver:0},NOAP,'s-paid-free'));
sb.invalid_interval=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'ACTIVATE_FREE',plan:plans.freeA1,start:END,end:live(),ver:0},NOAP,'s-x'));
sb.unknown_transition=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'EXPIRE',plan:plans.freeA1,start:live(),end:END,ver:0},NOAP,'s-x'));
sb.activate_paid_lane_off=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'ACTIVATE_PAID',plan:plans.paid,start:live(),end:END,ver:0,cr:uuid()},NOAP,'s-x'));
sb.renew_paid_without_commercial_review=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'RENEW_PAID',plan:plans.paid,start:live(),end:END,ver:0},NOAP,'s-x'));
sb.schedule_plan_change=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'SCHEDULE_PLAN_CHANGE',plan:plans.freeA1,start:live(),end:END,ver:0,cea:END},NOAP,'s-x'));
const act={sub:S1,tr:'ACTIVATE_FREE',plan:plans.freeA1,end:END,ver:0};
const apAct=await approve(await digest(I.T,act));
sb.unapproved=await refusal(()=>tps(I.T,I.R,{...act,start:live()},NOAP,'s-1'));
sb.approval_of_other_transition=await refusal(async()=>{const other=await approve(sha('other'));return tps(I.T,I.R,{...act,start:live()},other,'s-1');});
sb.policy_mismatch=await refusal(()=>tps(I.T,I.R,{...act,start:live()},{...apAct,policy:uuid()},'s-1'));
const st1=live();
sb.activate=await refusal(async()=>shape((await tps(I.T,I.R,{...act,start:st1},apAct,'s-1'))[0]));
sb.replay=await refusal(async()=>shape((await tps(I.T,I.R,{...act,start:st1},apAct,'s-1'))[0]));
// M056 fixture: S1 ACTIVE v1, the rows sb.activate would have written; each later S1 step is likewise HELD and then the disclosed fixture, so
// the version, eligibility, term-state and superuser probes below read FIXTURE rows (not 044's writes)
await fxActivate(S1,plans.freeA1,st1,END,apAct);
sb.key_reused_other_payload=await refusal(()=>tps(I.T,I.R,{...act,start:live()},apAct,'s-1'));
sb.stale_version=await refusal(()=>tps(I.T,I.R,{...act,start:live()},apAct,'s-again'));
sb.approval_reused_directly=await refusal(async()=>w`SELECT * FROM api.enforce_effect(${S('buyer')},${I.T}::uuid,${I.R}::uuid,${ACTION},'0','XTS',true,${await digest(I.T,act)},${apAct.requestId}::uuid)`);
sb.eligible_after_activate={alpha:await eligible('cap.alpha'),beta:await eligible('cap.beta'),uncovered:await eligible('cap.gamma')};
sb.plan_entitlements=(await admin`SELECT count(*)::int n FROM sas.entitlement WHERE tenant_id=${I.T} AND entitlement_source='PLAN'`)[0].n;
// self approval: the executing buyer is one of the approvers
const sus={sub:S1,tr:'SUSPEND',plan:plans.freeA1,end:END,ver:1};
sb.self_approval=await refusal(async()=>tps(I.T,I.R,{...sus,start:live()},await approve(await digest(I.T,sus),{requester:'req',reviewers:['buyer','rev2']}),'s-2'));
const apSus=await approve(await digest(I.T,sus));
{const cut=await cutNow();sb.suspend=await refusal(async()=>shape((await tps(I.T,I.R,{...sus,start:cut},apSus,'s-2'))[0]));await fxCut(S1,cut,'SUSPENDED',apSus);}
sb.eligible_after_suspend=await eligible();
const res={sub:S1,tr:'RESUME_FREE',plan:plans.freeA1,end:END,ver:2};
{const ap=await approve(await digest(I.T,res)),cut=await cutNow();sb.resume=await refusal(async()=>shape((await tps(I.T,I.R,{...res,start:cut},ap,'s-3'))[0]));await fxCut(S1,cut,'ACTIVE',ap);}
sb.eligible_after_resume=await eligible();
const prop={sub:S1,tr:'PROPOSE_PAID',plan:plans.paid,start:new Date(END.getTime()),end:new Date(END.getTime()+30*DAY),ver:3};
{const ap=await approve(await digest(I.T,prop));sb.propose_paid=await refusal(async()=>shape((await tps(I.T,I.R,prop,ap,'s-4'))[0]));
 await fxActivate(S1,plans.paid,prop.start,prop.end,ap,'PROPOSED');}
sb.eligible_after_proposal=await eligible();
const can={sub:S1,tr:'CANCEL',plan:plans.freeA1,end:END,ver:4};
{const ap=await approve(await digest(I.T,can)),cut=await cutNow();sb.cancel=await refusal(async()=>shape((await tps(I.T,I.R,{...can,start:cut},ap,'s-5'))[0]));
 await fxCut(S1,cut,'CANCELLED',ap);}
sb.eligible_after_cancel=await eligible();
sb.state_now=(await admin`SELECT sas.subscription_state_at(${I.T}::uuid,${S1}::uuid,clock_timestamp()) s`)[0].s;
sb.term_states=(await admin`SELECT string_agg(state,',' ORDER BY term_start,effective_at) s FROM sas.subscription_term_history WHERE subscription_id=${S1}`)[0].s;
sb.superuser_subscription_insert=await refusal(()=>admin`INSERT INTO sas.platform_subscription (id,tenant_id,version,created_at,updated_at,plan_version_id,term_start,term_end,state)
  VALUES (${uuid()},${I.T},1,now(),now(),${plans.freeA1},now(),now()+interval '1 day','ACTIVE')`);
sb.superuser_plan_entitlement=await refusal(()=>admin`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
  SELECT ${uuid()},${I.T},1,now(),now(),${plans.freeA1},'cap.alpha',now(),now()+interval '1 day','ACTIVE','PLAN',${I.R},'raw',NULL,h.id,NULL FROM sas.subscription_term_history h WHERE h.subscription_id=${S1} LIMIT 1`);
sb.superuser_entitlement_rewrite=await refusal(()=>admin`UPDATE sas.entitlement SET valid_to=valid_to+interval '1 day' WHERE tenant_id=${I.T}`);
sb.superuser_term_rewrite=await refusal(()=>admin`UPDATE sas.subscription_term_history SET term_end=term_end+interval '1 day' WHERE tenant_id=${I.T}`);
sb.app_role_term_insert=await refusal(()=>w`INSERT INTO sas.subscription_term_history (id) VALUES (${uuid()})`);
results.subscription=sb;

// ================= d04: the FREE-plan document, per plan version (no default) =================
const d4={};
const invoice=(T,sub,who='invoicer')=>w`SELECT * FROM api.issue_platform_invoice(${S(who)},${T}::uuid,${sub}::uuid,${new Date(Date.now()-DAY)},${new Date()},'inv-1',${uuid()}::uuid,${uuid()}::uuid,${uuid()}::uuid)`;
const inv=async(T,sub)=>{try{const [r]=await invoice(T,sub);return `${r.state}:${r.reason}`;}catch(e){return `${e.code}:${e.message}`;}};
// M056: activate() records the HELD call and then (fx) writes the disclosed fixture; cancel() records the HELD call and cuts the fixture.
const activate=async(plan,key,fx=true)=>{const sub=uuid();const o={sub,tr:'ACTIVATE_FREE',plan,end:END,ver:0};const ap=await approve(await digest(I.T,o));const start=live();
  const held=await refusal(async()=>shape((await tps(I.T,I.R,{...o,start},ap,key))[0]));if(fx)await fxActivate(sub,plan,start,END,ap);return {sub,held,ap};};
// One FREE subscription holds a capability at a time (025 exclusion per tenant, scope, capability and source): each fixture ends its own.
const cancel=async({sub},plan,key,ver=1)=>{const o={sub,tr:'CANCEL',plan,end:END,ver};const ap=await approve(await digest(I.T,o));const cut=live();
  const held=await refusal(async()=>shape((await tps(I.T,I.R,{...o,start:cut},ap,key))[0]).state);await fxCut(sub,cut,'CANCELLED',ap);return held;};
d4.option_a_no_payable=await inv(I.T,S1);
const SZ=await activate(plans.freeZ,'d4-z');d4.option_b_zero_informational=await inv(I.T,SZ.sub);
d4.concurrent_overlapping_subscription=(await activate(plans.freeN,'d4-overlap',false)).held;   // M056: HELD at the consumer, before the overlap check
d4.option_b_cancelled=await cancel(SZ,plans.freeZ,'d4-z-end');
const SN=await activate(plans.freeN,'d4-n');d4.not_configured=await inv(I.T,SN.sub);
d4.not_configured_cancelled=await cancel(SN,plans.freeN,'d4-n-end');
// switch A -> B: a NEW version of free-a carries ZERO_INFORMATIONAL; the existing subscription keeps its version (and its document rule)
const {r:rFa2}=await publishOk('freeA2',{key:'free-a',rev:'2',fs:'ZERO_INFORMATIONAL',from:live()},'pub-free-a-2');
d4.switch_published=rFa2.state;
d4.switch_existing_subscription_keeps_version=await inv(I.T,S1);
const SA2=await activate(plans.freeA2,'d4-a2');d4.switch_new_subscription=await inv(I.T,SA2.sub);
await cancel(SA2,plans.freeA2,'d4-a2-end');
// switch unset -> A for the not-configured plan: a new version sets NO_PAYABLE; the subscription on the unset version stays refused
const {r:rFn2}=await publishOk('freeN2',{key:'free-n',rev:'2',fs:'NO_PAYABLE',from:live()},'pub-free-n-2');
d4.configure_published=rFn2.state;
d4.unset_version_subscription_still_refused=await inv(I.T,SN.sub);
const SN2=await activate(plans.freeN2,'d4-n2');d4.configured_version_subscription=await inv(I.T,SN2.sub);
await cancel(SN2,plans.freeN2,'d4-n2-end');
d4.open_obligations=(await admin`SELECT ((SELECT count(*) FROM sas.platform_invoice)+(SELECT count(*) FROM sas.platform_settlement)+(SELECT count(*) FROM sas.issuer_binding)+(SELECT count(*) FROM sas.issuer_posting_receipt))::int n`)[0].n;
const SP=uuid();
const pp={sub:SP,tr:'PROPOSE_PAID',plan:plans.paid,start:new Date(END.getTime()),end:new Date(END.getTime()+30*DAY),ver:0};
const apPP=await approve(await digest(I.T,pp));
d4.paid_proposal_new_subscription=await refusal(async()=>shape((await tps(I.T,I.R,pp,apPP,'d4-paid'))[0]));
await fxActivate(SP,plans.paid,pp.start,pp.end,apPP,'PROPOSED');  // M056 fixture: the PROPOSED subscription the invoice probes read
d4.paid_proposal_access=await eligible('cap.alpha');
d4.paid_invoice_lane_off=await inv(I.T,SP);
d4.no_grant=await refusal(()=>invoice(I.T,S1,'outsider'));
d4.unknown_subscription=await inv(I.T,uuid());
results.d04=d4;

// ================= renewal: RENEW_FREE, and SUSPEND / CANCEL / RESUME_FREE after a renewal (review must-fix 1, should-fix 4) =================
const rn={};
const stateAt=async(sub,at)=>(await admin`SELECT sas.subscription_state_at(${I.T}::uuid,${sub}::uuid,${at}::timestamptz) s`)[0].s;
const eligAt=async(cap,at)=>(await admin`SELECT sas.entitlement_eligible(${I.T}::uuid,${I.R}::uuid,${cap},${at}::timestamptz) e`)[0].e;
// M056: every run1 is HELD at the consumer; lastAp keeps its approval for a fixture (suspended-tenant section only)
let lastAp=null;
const run1=async(o,key)=>{lastAp=await approve(await digest(I.T,o));return refusal(async()=>shape((await tps(I.T,I.R,o,lastAp,key))[0]));};
const terms=async sub=>(await admin`SELECT string_agg(state,',' ORDER BY term_start,effective_at) s FROM sas.subscription_term_history WHERE subscription_id=${sub}`)[0].s;
const ents=async sub=>(await admin`SELECT string_agg(e.state,',' ORDER BY e.valid_from) s FROM sas.entitlement e JOIN sas.subscription_term_history h ON h.id=e.subscription_term_history_id WHERE h.subscription_id=${sub}`)[0].s;
await publishOk('freeR',{key:'free-r',rev:'1',caps:['cap.zeta'],fs:'NO_PAYABLE',from:live()},'pub-free-r-1');
await publishOk('freeR2',{key:'free-r2',rev:'1',caps:['cap.eta'],fs:'NO_PAYABLE',from:live()},'pub-free-r2-1');
const R1E1=new Date(Date.now()+DAY);
// M056: each R step is HELD at the consumer; the state each step would have produced is the disclosed fixture (fxActivate / fxRenew / fxCut),
// so the pre-consumer guards below (renew_twice_*, renew_onto_other_plan, cancel_up_to_original_end_only, resume_to_original_end_only) still
// meet the state they guard. The state reads in R1-R3 (row, states, eligibility, terms, entitlements) read those FIXTURE rows, not 044's writes.
{ // R1: activate, renew (positive), then CANCEL after the renewal
  const X=uuid(),E1=R1E1,E2=new Date(Date.now()+2*DAY),later=new Date(E1.getTime()+3600_000);
  {const st=live();await run1({sub:X,tr:'ACTIVATE_FREE',plan:plans.freeR,start:st,end:E1,ver:0},'rn1-a');await fxActivate(X,plans.freeR,st,E1,lastAp);}
  rn.renew=await run1({sub:X,tr:'RENEW_FREE',plan:plans.freeR,start:E1,end:E2,ver:1},'rn1-r');await fxRenew(X,plans.freeR,E1,E2,lastAp);
  const row=(await admin`SELECT term_end=${E1}::timestamptz AS term_kept, plan_version_id=${plans.freeR}::uuid AS plan_kept, state, version::int FROM sas.platform_subscription WHERE id=${X}`)[0];
  rn.renew_row_not_switched={...row};
  rn.renewed_state_after_original_end=await stateAt(X,later);
  rn.renewed_eligible_after_original_end=await eligAt('cap.zeta',later);
  rn.renew_twice_from_original_end=await refusal(()=>tps(I.T,I.R,{sub:X,tr:'RENEW_FREE',plan:plans.freeR,start:E1,end:new Date(E2.getTime()+DAY),ver:2},NOAP,'rn1-r2'));
  rn.renew_onto_other_plan=await refusal(()=>tps(I.T,I.R,{sub:X,tr:'RENEW_FREE',plan:plans.freeR2,start:E2,end:new Date(E2.getTime()+DAY),ver:2},NOAP,'rn1-r3'));
  rn.cancel_up_to_original_end_only=await refusal(()=>tps(I.T,I.R,{sub:X,tr:'CANCEL',plan:plans.freeR,start:live(),end:E1,ver:2},NOAP,'rn1-c0'));
  {const cut=await cutNow();rn.cancel=await run1({sub:X,tr:'CANCEL',plan:plans.freeR,start:cut,end:E2,ver:2},'rn1-c');await fxCut(X,cut,'CANCELLED',lastAp);}
  rn.cancelled_eligible_now=await eligible('cap.zeta');
  rn.cancelled_state_after_original_end=await stateAt(X,later);
  rn.cancelled_eligible_after_original_end=await eligAt('cap.zeta',later);
  rn.cancelled_terms=await terms(X);rn.cancelled_entitlements=await ents(X);
}
{ // R2: activate, renew, SUSPEND after the renewal, RESUME_FREE (restores the whole suspended span), then CANCEL
  const X=uuid(),E1=new Date(Date.now()+DAY),E2=new Date(Date.now()+2*DAY),later=new Date(E1.getTime()+3600_000);
  {const st=live();await run1({sub:X,tr:'ACTIVATE_FREE',plan:plans.freeR,start:st,end:E1,ver:0},'rn2-a');await fxActivate(X,plans.freeR,st,E1,lastAp);}
  await run1({sub:X,tr:'RENEW_FREE',plan:plans.freeR,start:E1,end:E2,ver:1},'rn2-r');await fxRenew(X,plans.freeR,E1,E2,lastAp);
  {const cut=await cutNow();rn.suspend=await run1({sub:X,tr:'SUSPEND',plan:plans.freeR,start:cut,end:E2,ver:2},'rn2-s');await fxCut(X,cut,'SUSPENDED',lastAp);}
  rn.suspended_eligible_now=await eligible('cap.zeta');
  rn.suspended_state_after_original_end=await stateAt(X,later);
  rn.suspended_eligible_after_original_end=await eligAt('cap.zeta',later);
  rn.resume_to_original_end_only=await refusal(()=>tps(I.T,I.R,{sub:X,tr:'RESUME_FREE',plan:plans.freeR,start:live(),end:E1,ver:3},NOAP,'rn2-u0'));
  {const cut=await cutNow();rn.resume=await run1({sub:X,tr:'RESUME_FREE',plan:plans.freeR,start:cut,end:E2,ver:3},'rn2-u');await fxCut(X,cut,'ACTIVE',lastAp);}
  rn.resumed_eligible_now=await eligible('cap.zeta');
  rn.resumed_state_after_original_end=await stateAt(X,later);
  rn.resumed_eligible_after_original_end=await eligAt('cap.zeta',later);
  rn.resumed_terms=await terms(X);
  {const cut=await cutNow();rn.final_cancel=await run1({sub:X,tr:'CANCEL',plan:plans.freeR,start:cut,end:E2,ver:4},'rn2-c');await fxCut(X,cut,'CANCELLED',lastAp);}
  rn.final_state_after_original_end=await stateAt(X,later);
  rn.final_terms=await terms(X);rn.final_entitlements=await ents(X);
}
{ // R3 (second review S2): a new subscription renews from the exact instant R1's voided renewal started; VOID rows hold no uniqueness slot
  const Y=uuid();
  {const st=live();await run1({sub:Y,tr:'ACTIVATE_FREE',plan:plans.freeR,start:st,end:R1E1,ver:0},'rn3-a');await fxActivate(Y,plans.freeR,st,R1E1,lastAp);}
  rn.renew_from_voided_instant=await run1({sub:Y,tr:'RENEW_FREE',plan:plans.freeR,start:R1E1,end:new Date(R1E1.getTime()+DAY),ver:1},'rn3-r');
  await fxRenew(Y,plans.freeR,R1E1,new Date(R1E1.getTime()+DAY),lastAp);
  rn.voided_and_live_at_that_instant=(await admin`SELECT string_agg(e.state,',' ORDER BY e.state) s FROM sas.entitlement e WHERE e.tenant_id=${I.T} AND e.capability_key='cap.zeta' AND e.valid_from=${R1E1}::timestamptz`)[0].s;
  {const cut=await cutNow();rn.renewed_y_cancelled=await run1({sub:Y,tr:'CANCEL',plan:plans.freeR,start:cut,end:new Date(R1E1.getTime()+DAY),ver:2},'rn3-c');
   await fxCut(Y,cut,'CANCELLED',lastAp);}
}
rn.superuser_void_rewrite=await refusal(()=>admin`UPDATE sas.subscription_term_history SET state='ACTIVE' WHERE state='CANCELLED'`);
results.renewal=rn;

// ================= settlement: channel routing (D-05) with the lanes OFF =================
const st={};
const settle=(o,who='settler')=>w`SELECT * FROM api.record_platform_settlement(${S(who)},${I.T}::uuid,${uuid()}::uuid,${o.amount??'10'},'XTS',${o.kind},${uuid()}::uuid,'src-1',${uuid()}::uuid,${uuid()}::uuid,${o.channel??null}::text,${o.original??null}::uuid)`;
const settleAll=async()=>({
  provider_receipt:await refusal(()=>settle({kind:'VERIFIED_RECEIPT',channel:'PROVIDER'})),
  cash_receipt:await refusal(()=>settle({kind:'VERIFIED_RECEIPT',channel:'CASH'})),
  manual_bank_refund:await refusal(()=>settle({kind:'VERIFIED_REFUND',channel:'MANUAL_BANK',original:uuid()})),
  credit_note:await refusal(()=>settle({kind:'CREDIT_NOTE'}))});
st.lanes_off=await settleAll();
st.refund_without_original=await refusal(()=>settle({kind:'VERIFIED_REFUND',channel:'CASH'}));
st.credit_note_with_channel=await refusal(()=>settle({kind:'CREDIT_NOTE',channel:'CASH'}));
st.zero_amount=await refusal(()=>settle({kind:'VERIFIED_RECEIPT',channel:'CASH',amount:'0'}));
st.no_grant=await refusal(()=>settle({kind:'VERIFIED_RECEIPT',channel:'CASH'},'outsider'));
const billing={};
for(const t of ['issuer_binding','platform_invoice','platform_invoice_line','platform_settlement','issuer_posting_receipt'])
  billing[t]=await refusal(()=>admin.unsafe(`INSERT INTO sas.${t} SELECT * FROM sas.${t} WHERE false`));
st.billing_direct_insert=billing;
results.settlement=st;

// ================= lanes ON (synthetic): the paid branches move to the next named prerequisite (B-8, B-9) =================
const lon={};
for(const l of ['COMMERCIAL_BILLING','PROVIDER'])lon[l]=(await lane(l,'ACTIVE',0,await laneReview(l,'ACTIVE',0),'lane-'+l+'-on'))[0].state;
lon.lanes=await lanesOn();
lon.activate_paid=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'ACTIVATE_PAID',plan:plans.paid,start:live(),end:END,ver:5,cr:uuid()},NOAP,'s-x'));
lon.paid_invoice=await inv(I.T,SP);
lon.settlement=await settleAll();
results.lanes_on=lon;

// ================= switch OFF: INDEPENDENT_ONBOARDING DISABLED keeps existing tenants, refuses new onboarding =================
const off={};
off.disabled=(await lane('INDEPENDENT_ONBOARDING','DISABLED',1,await laneReview('INDEPENDENT_ONBOARDING','DISABLED',1),'lane-io-off'))[0].revision;
off.lane_on=(await lanesOn()).INDEPENDENT_ONBOARDING;
const consent2=await seedEvidence(I2.T,I2.R,new Date(Date.now()-3600_000),{key:'i2-consent',body:'{"consent":"i2"}'});
off.new_onboarding=await refusal(async()=>provision(I2.T,await provReview(I2.T,consent2.artifact),consent2.artifact,'prov-i2'));
off.existing_class=(await admin`SELECT sas.current_tenant_class(${I.T}::uuid,clock_timestamp()) c`)[0].c;
const S6=await activate(plans.freeA2,'off-a2');off.existing_tenant_can_still_subscribe=S6.held;   // M056: HELD at the consumer (fixture S6 follows)
off.lane_revisions=(await admin`SELECT string_agg(lane_key||'#'||revision||'='||state,',' ORDER BY lane_key,revision) s FROM sas.activation_policy_version`)[0].s;
results.switch_off=off;

// ================= lane revision (second review S1): a lane review binds the revision it transitions from =================
const lr={};
{
  // PROVIDER is ACTIVE at revision 1. A second reviewer's approval of the original OFF -> ACTIVE step (revision 0) is held back unused.
  const rvStock=await laneReview('PROVIDER','ACTIVE',0,'laneRev2');
  lr.disable=(await lane('PROVIDER','DISABLED',1,await laneReview('PROVIDER','DISABLED',1),'lane-pv-off'))[0].revision;
  lr.stale_approval_old_revision=await refusal(()=>lane('PROVIDER','ACTIVE',0,rvStock,'lane-pv-stock-0'));
  lr.stale_approval_current_revision=await refusal(()=>lane('PROVIDER','ACTIVE',2,rvStock,'lane-pv-stock-2'));
  lr.lane_still_off=(await lanesOn()).PROVIDER;
  // the same reviewer approves the same (lane, state) again for the new revision
  lr.same_reviewer_reapproves=(await lane('PROVIDER','ACTIVE',2,await laneReview('PROVIDER','ACTIVE',2),'lane-pv-on-2'))[0].revision;
  lr.lane_on_again=(await lanesOn()).PROVIDER;
}
results.lane_revision=lr;

// ================= marker death: a changed provisioner role shape kills the marker; every synthetic lane is OFF and the producer fails closed =================
const md={};
await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
try{
  md.live_marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null?'dead':'live';
  md.lanes=await lanesOn();
  md.lane_producer=await refusal(()=>lane('COMMERCIAL_BILLING','DISABLED',1,uuid(),'lane-dead'));
  md.publish=await refusal(async()=>publish({key:'free-dead',rev:'1',fs:'NO_PAYABLE',from:live()},uuid(),'pub-dead'));
  // should-fix 3: subscriptions and PLAN eligibility follow the marker; the rows stay as history
  md.plan_eligible=await eligible('cap.alpha');
  md.activate=await refusal(()=>tps(I.T,I.R,{sub:uuid(),tr:'ACTIVATE_FREE',plan:plans.freeA2,start:live(),end:END,ver:0},NOAP,'md-a'));
  md.renew=await refusal(()=>tps(I.T,I.R,{sub:S6.sub,tr:'RENEW_FREE',plan:plans.freeA2,start:END,end:new Date(END.getTime()+DAY),ver:1},NOAP,'md-r'));
  md.history_kept=(await admin`SELECT string_agg(h.state,',') s FROM sas.subscription_term_history h WHERE h.subscription_id=${S6.sub}`)[0].s;
} finally { await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN'); }
md.live_again=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m!==null;
md.lanes_again=(await lanesOn()).COMMERCIAL_BILLING;
md.plan_eligible_again=await eligible('cap.alpha');
results.marker_death=md;

// ================= suspended tenant: the platform-owner renewal branch (Lead decision for the M045 resume deadlock) =================
const su={};
su.s6_cancelled=await cancel(S6,plans.freeA2,'su-s6-end');
// second review M1/C1 fixtures: XA is CANCELLED and XB SUSPENDED, both with short spans that end before the tenant is suspended. A cut-over
// at the current row's start (inside the live tolerance and the plan's effective window, also on a fast runner) is refused by name, with a valid approval that is then used for the real cut.
const XA=uuid(),endA=new Date(Date.now()+30000),stA=live();
su.xa_activate=await run1({sub:XA,tr:'ACTIVATE_FREE',plan:plans.freeA2,start:stA,end:endA,ver:0},'su-xa-a');await fxActivate(XA,plans.freeA2,stA,endA,lastAp);
const cA={sub:XA,tr:'CANCEL',plan:plans.freeA2,end:endA,ver:1},apA=await approve(await digest(I.T,cA));
su.cancel_cut_before_current_term_start=await refusal(()=>tps(I.T,I.R,{...cA,start:stA},apA,'su-xa-c0'));
{const cut=live();su.xa_cancel=await refusal(async()=>shape((await tps(I.T,I.R,{...cA,start:cut},apA,'su-xa-c'))[0]));await fxCut(XA,cut,'CANCELLED',apA);}
const XB=uuid(),endB=new Date(Date.now()+25000),stB=live();
su.xb_activate=await run1({sub:XB,tr:'ACTIVATE_FREE',plan:plans.freeA2,start:stB,end:endB,ver:0},'su-xb-a');await fxActivate(XB,plans.freeA2,stB,endB,lastAp);
const sB={sub:XB,tr:'SUSPEND',plan:plans.freeA2,end:endB,ver:1},apB=await approve(await digest(I.T,sB));
su.suspend_cut_before_current_term_start=await refusal(()=>tps(I.T,I.R,{...sB,start:stB},apB,'su-xb-s0'));
{const cut=live();su.xb_suspend=await refusal(async()=>shape((await tps(I.T,I.R,{...sB,start:cut},apB,'su-xb-s'))[0]));await fxCut(XB,cut,'SUSPENDED',apB);}
await sleep(Math.max(0,endB.getTime()-Date.now()+300));      // C-275: XB's suspended span is live until endB
const XL=uuid(),endL=new Date(Date.now()+15000);
{const stL=live();su.short_term=await run1({sub:XL,tr:'ACTIVATE_FREE',plan:plans.freeA2,start:stL,end:endL,ver:0},'su-a');await fxActivate(XL,plans.freeA2,stL,endL,lastAp);}
const prDigest=async o=>(await admin`SELECT api._platform_renewal_digest(${I.T}::uuid,${o.sub}::uuid,${o.plan}::uuid,${o.end}::timestamptz,${o.ver}::bigint)::text d`)[0].d;
const prReview=async(o,who='renewRev')=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'RenewPlatformSubscription',${await prDigest(o)},'APPROVE','synthetic renewal review',${rvUntil()})`)[0].review_id;
const prenew=(o,review,key,who='renewer')=>w`SELECT * FROM api.renew_platform_subscription(${S(who)},${I.T}::uuid,${o.sub}::uuid,${o.plan}::uuid,${o.end}::timestamptz,${o.ver}::bigint,${review}::uuid,${key})`;
const prShape=r=>({state:r.state,renewal_kind:r.renewal_kind,effects:r.effect_refs.length,replayed:r.replayed});
const oR={sub:XL,plan:plans.freeA2,end:new Date(Date.now()+10*DAY),ver:1};
const rvR=await prReview(oR);
su.platform_branch_for_active_tenant=await refusal(()=>prenew(oR,rvR,'pr-0'));
await sleep(Math.max(0,endL.getTime()-Date.now()+300));
su.lapsed_state=await stateAt(XL,new Date());
// M1: once their spans end, a cancelled or suspended subscription stays CANCELLED / SUSPENDED (never EXPIRED); the tenant's own RENEW_FREE
// of the cancelled one is refused (no ACTIVE term to continue)
su.cancelled_state_after_span=await stateAt(XA,new Date());
su.suspended_state_after_span=await stateAt(XB,new Date());
su.tenant_renew_after_cancelled_span=await refusal(()=>tps(I.T,I.R,{sub:XA,tr:'RENEW_FREE',plan:plans.freeA2,start:endA,end:oR.end,ver:2},NOAP,'su-xa-r'));
// the tenant is SUSPENDED through M045's native writer (platform COMMERCIAL SuspendTenant of the INDEPENDENT tenant, synthetic platform
// grant, the tenant-root policy version in force); 045's projection guard refuses a direct state write, for the database owner too.
{
  const [{pv}]=await admin`SELECT v.id AS pv FROM pol.policy_version v JOIN iam.scope_registry r ON r.tenant_id=v.tenant_id AND r.id=v.scope_id AND r.scope_kind='TENANT'
    WHERE v.tenant_id=${I.T} AND v.effective_from<=now() AND (v.effective_to IS NULL OR now()<v.effective_to) ORDER BY v.effective_from DESC, v.id LIMIT 1`;
  const [sp]=await w`SELECT * FROM api.platform_suspend_tenant(${S('suspender')},${I.T}::uuid,'synthetic arrears',${live()},${pv}::uuid,NULL::bigint,'su-suspend')`;
  assert.equal(sp.state,'SUSPENDED');
}
const tBefore=(await admin`SELECT state, version::int, updated_at FROM sas.tenant WHERE id=${I.T}`)[0];
// (b) the tenant-admin path stays closed while SUSPENDED, with the existing refusal
su.tenant_admin_renew_while_suspended=await refusal(()=>tps(I.T,I.R,{sub:XL,tr:'RENEW_FREE',plan:plans.freeA2,start:endL,end:oR.end,ver:1},NOAP,'su-t-r'));
su.tenant_admin_activate_while_suspended=await refusal(()=>tps(I.T,I.R,{sub:uuid(),tr:'ACTIVATE_FREE',plan:plans.freeA2,start:live(),end:oR.end,ver:0},NOAP,'su-t-a'));
// (a) the platform branch renews the lapsed term
su.platform_no_grant=await refusal(()=>prenew(oR,rvR,'pr-1','outsider'));
// M1 probes A and B: the platform branch never reactivates the cancelled XA or the suspended XB (no RESUME_FREE bypass)
{
  const oA={sub:XA,plan:plans.freeA2,end:oR.end,ver:2},oB={sub:XB,plan:plans.freeA2,end:oR.end,ver:2};
  su.platform_renew_cancelled=await refusal(async()=>prenew(oA,await prReview(oA),'pr-xa'));
  su.platform_renew_suspended=await refusal(async()=>prenew(oB,await prReview(oB),'pr-xb'));
  su.cancelled_terms=await terms(XA);su.suspended_terms=await terms(XB);
  su.eligible_after_refusals=await eligible('cap.alpha');
}
su.platform_self_review=await refusal(async()=>prenew(oR,await prReview(oR,'renewer'),'pr-1'));
su.platform_other_plan=await refusal(async()=>{const o={...oR,plan:plans.freeR};return prenew(o,await prReview(o),'pr-1');});
su.platform_renew=prShape((await prenew(oR,rvR,'pr-1'))[0]);
su.platform_replay=prShape((await prenew(oR,rvR,'pr-1'))[0]);
su.platform_review_reused=await refusal(()=>prenew(oR,rvR,'pr-2'));
su.state_now=await stateAt(XL,new Date());
su.plan_eligible=await eligible('cap.alpha');
su.term_link=(await admin`SELECT h.review_id IS NULL AND h.platform_review_id=${rvR}::uuid AS platform_review FROM sas.subscription_term_history h WHERE h.subscription_id=${XL} ORDER BY h.effective_at DESC LIMIT 1`)[0].platform_review;
const oC={sub:XL,plan:plans.freeA2,end:new Date(oR.end.getTime()+10*DAY),ver:2};
su.platform_renew_continue=prShape((await prenew(oC,await prReview(oC),'pr-3'))[0]);
su.terms=await terms(XL);
// (c) the tenant's own state is untouched by the branch
const tAfter=(await admin`SELECT state, version::int, updated_at FROM sas.tenant WHERE id=${I.T}`)[0];
su.tenant_state={state:tAfter.state,unchanged:tAfter.version===tBefore.version&&tAfter.updated_at.getTime()===tBefore.updated_at.getTime()};
// C2: a renewal replay reports the subscription's CURRENT state (the tenant is made ACTIVE again and the tenant cancels XL). The resume is
// M045's native ResumeTenant (TENANT-scoped synthetic platform grant, review and reconciliation evidence of the tenant, expected version; it
// re-checks the renewed term), since 045's projection guard refuses a direct state write.
{
  await platformGrant(admin,root,{principal:P.resumer,capability:'ResumeTenant',tenant:I.T});
  const old=new Date(Date.now()-3600_000);
  const rc=(await seedEvidence(I.T,I.R,old,{key:'su-resume-recon',body:'{"reconciliation":"su"}'})).artifact;
  // 045 review fix S1: the resume review is registered after the suspension it lifts (evidence times are whole seconds: next second)
  await sleep(1000-Date.now()%1000+20);
  const rv=(await seedEvidence(I.T,I.R,new Date(Math.floor(Date.now()/1000)*1000),{key:'su-resume-review',body:'{"review":"su"}'})).artifact;
  const [{v}]=await admin`SELECT version::int AS v FROM sas.tenant WHERE id=${I.T}`;
  const [rs]=await w`SELECT * FROM api.resume_tenant(${S('resumer')},${I.T}::uuid,${live()},${rv}::uuid,${[rc]}::uuid[],${v}::bigint,'su-resume')`;
  assert.equal(rs.state,'ACTIVE');
}
{ // the cut must fall after the current (just renewed) term's start, also on a fast runner: wait until that start is 200 ms in the past
  const cs=(await admin`SELECT max(term_start) t FROM sas.subscription_term_history WHERE subscription_id=${XL} AND term_start<=now()`)[0].t;
  await sleep(Math.max(0,new Date(cs).getTime()+250-Date.now()));
}
{const cut=live();su.xl_cancel=await run1({sub:XL,tr:'CANCEL',plan:plans.freeA2,start:cut,end:oC.end,ver:3},'su-xl-c');await fxCut(XL,cut,'CANCELLED',lastAp);}
su.platform_replay_after_cancel=prShape((await prenew(oR,rvR,'pr-1'))[0]);
results.suspended_tenant=su;

results.security_definer_outside_api=await census(admin);
results.api_functions_owned_by_definer=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname IN ('review_platform_command','transition_activation_lane','provision_independent_tenant','publish_platform_plan','transition_platform_subscription',
  'issue_platform_invoice','record_platform_settlement','_platform_actor','_lane_request_digest','_independent_provisioning_digest','_plan_request_digest','_subscription_transition_digest',
  '_platform_authority','_platform_review_capability','_require_platform_review','_platform_renewal_digest','renew_platform_subscription')
  AND pg_get_userbyid(p.proowner)='c10_definer'`)[0].n;
results.app_writer_executable=(await admin`SELECT string_agg(p.proname,',' ORDER BY p.proname) s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname IN ('review_platform_command','transition_activation_lane','provision_independent_tenant','publish_platform_plan','transition_platform_subscription',
  'issue_platform_invoice','record_platform_settlement','_platform_actor','_lane_request_digest','_independent_provisioning_digest','_plan_request_digest','_subscription_transition_digest',
  '_platform_authority','_platform_review_capability','_require_platform_review','_platform_renewal_digest','renew_platform_subscription')
  AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`)[0].s;
results.forced_rls=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='sas' AND c.relname IN
  ('platform_command_review','synthetic_lane_transition','independent_provisioning','plan_publication','subscription_transition','platform_subscription_renewal','issuer_binding','platform_invoice',
   'platform_invoice_line','platform_settlement','issuer_posting_receipt') AND c.relrowsecurity AND c.relforcerowsecurity`)[0].n;

{ // on a mismatch, name every differing leaf first (a full actual/expected dump is too long to survive a CI log tail)
  const diff=(x,y,path,out)=>{
    if(x!==null&&y!==null&&typeof x==='object'&&typeof y==='object'&&Array.isArray(x)===Array.isArray(y)){
      for(const k of new Set([...Object.keys(x),...Object.keys(y)]))diff(x[k],y[k],path+'.'+k,out);
    }else if(!util.isDeepStrictEqual(x,y))out.push(path+': got '+JSON.stringify(x)+' expected '+JSON.stringify(y));
    return out;};
  const d=diff(JSON.parse(JSON.stringify(results)),EXPECTED,'results',[]);
  if(d.length)console.error('commercial lifecycle mismatch:\n'+d.join('\n')+'\nOBSERVED '+JSON.stringify(results));
}
assert.deepEqual(results,EXPECTED);
console.log(JSON.stringify(results));
} finally {
  await w.end();await wPlain.end();
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await plain.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();await plain.end();
}
