// M045 tenant suspension (migration 045: SuspendTenant /commands/102, ResumeTenant /commands/282; D1 SUPPORT_LIFECYCLE reused) on real
// PostgreSQL through an ACTUAL restricted LOGIN role and the real api.* functions. One fixture per branch and per switch:
//   roles         census: SECURITY DEFINER only in api, definer-owned writers with a pinned search path, app EXECUTE only on the three public
//                 writers, no PUBLIC EXECUTE, FORCE RLS, no app table privilege
//   baseline      support access before any suspension (D1 TERMINAL, REVERSIBLE and a pre-042 legacy grant)
//   platform_refusals  platform-owner SuspendTenant: authority first (42501), then OWNED and class-unresolved HELD (55000), input refusals
//   platform_suspend   COMMERCIAL suspension of an INDEPENDENT tenant: D1 TERMINAL grant revoked, REVERSIBLE withheld, replay, conflicts
//   tenant_suspend     tenant-administrator SuspendTenant of an OWNED tenant: refusals, success, own-key replay after suspension
//   resume        ResumeTenant: explicit tenant-specific grant, evidence, version, review independence (recorded registrant), entitlement
//                 re-check (INDEPENDENT: current term + PLAN entitlement; OWNED: certified membership), no revival
//   concurrency   exclusive barrier FIRST: an in-flight support reader delays the suspension; an open resume delays later readers
//   lapsed_term   a suspended INDEPENDENT tenant whose term lapsed: its own administrators cannot renew, resume refused; 044's platform
//                 renewal branch (api.renew_platform_subscription) renews it, then ResumeTenant re-checks the renewed term and succeeds
//   integrity     projection guard binds the database owner; append-only history; forged events and revocations; 042 amendments
//   verified_subject, read_committed, marker_death, unresolved_class, no_history_suspension, plain (operational root / no root)
//   review_fixes  the independent review of 99b44e3, one pin each: M1 version rewind (owner and definer) and version jump; S1 resume review
//                 fresh, single use, not a reconciliation; S2 resume and 044's platform renewal serialised (two sessions, both orders); S3
//                 tenant-administrator suspension of a class-unresolved tenant HELD; C1 no tenant created SUSPENDED; C2 one event per
//                 tenant-administrator decision; C3 the resume payload hash ignores the order of the reconciliation set.
//                 Probes that the pre-fix code would ACCEPT run inside rolled-back transactions, so the run continues on both versions.
// FIXTURES. Native wherever a writer exists, every guard on: route policy, D1 configuration, GrantSupport, the INDEPENDENT tenant (044 lane,
// platform review, ProvisionTenant), the FREE plan (PublishPlatformPlan), the approvals of its subscription transitions (independent), the
// synthetic root and platform grants (M039 harness). NON-NATIVE rows, each disclosed where it is written:
//   N-1 tenant B's OWNED_EMPIRE class row, its certified portfolio and portfolio membership: no writer produces a portfolio membership
//       (owned-provisioning-postgres.mjs seeds the same rows the same way); written with session_replication_role=replica, every reference
//       real (registrar and reviewer grants are native synthetic platform grants of B, the class row cites an APPROVE decision of B), so the
//       database restores with every foreign key validated;
//   N-2 one pre-042 support grant (no bound D1 mode) in tenant B: no writer can produce a pre-042 row on a 042+ schema; replica;
//   N-3 the end of B's portfolio membership, inside a transaction that is rolled back: no writer ends a membership; replica;
//   N-4 tenant L, a tenant row in state SUSPENDED with no history (the shape of a tenant suspended before 045): 045 refuses to create a
//       tenant SUSPENDED (review fix C1) and no writer produces the pre-045 shape; written with session_replication_role=replica.
//   N-5 (M056, MC04 Q-E2) tenant A's subscriptions SA1 (ACTIVE, then CANCELLED) and SA2 (ACTIVE short term): TransitionPlatformSubscription is
//       HELD 55000 at its approval consumer, so each approved call is recorded HELD and the rows it would have written (subscription, term,
//       PLAN entitlements; never a subscription_transition) are written by fixtureSubscription / fixtureCutOver (tests/b02-synthetic-harness.mjs),
//       replica, citing the APPROVE decision of that approval; 044's platform renewal (api.renew_platform_subscription) stays native.
// Every successful resume uses its own review, registered after the suspension it lifts (review fix S1).
// SYNTHETIC principals, tenants and evidence in throwaway databases. Usage:
//   node tests/b02-tenant-suspension-postgres.mjs local <unix-socket-dir> <armed-database> <plain-database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,DAY} from './lib-settings-flow.mjs';
import {supportHarness,fixtureSubscription,fixtureCutOver} from './b02-synthetic-harness.mjs';
import {syntheticRoot,ceremonyRoot,platformGrant} from './lib-synthetic-root.mjs';

const [mode,socketDir,database,plainDatabase]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database||!plainDatabase)throw new Error('usage: local <socket-dir> <armed-database> <plain-database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const plain=postgres({host:socketDir,user:'postgres',database:plainDatabase,max:2,onnotice:()=>{}});
const ACTION='TransitionPlatformSubscription';
const NAMES=['maker','owner','req','sign','rev1','rev2','publisher','adopter','staff','buyer','outsider','s1','s2','s3','s4','s5','s6','s7',
  'proot','pwit','psusp','presA','presB','presX','presL','pplat','laneOp','laneRev','prov','provRev','planPub','planRev','renewer','renewRev'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const run=uuid().slice(0,8),W='c10_ts_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const wPlain=postgres({host:socketDir,user:W,database:plainDatabase,max:1,onnotice:()=>{}});
const mon=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
// SQLSTATE plus the exact refusal text, so a different refusal with the same SQLSTATE cannot pass for the one under test.
const refusal=async f=>{try{await f();return 'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const live=()=>new Date(Date.now()-50);                    // the database clock within the 5 s live tolerance (same host)
// An event never takes effect before the previous one was observed: wait until the latest recorded lifecycle event is safely in the past, so a
// live() instant (50 ms back) cannot fall before it even on a fast runner.
const settle=async()=>{const [r]=await admin`SELECT max(observed_at) o FROM sas.tenant_lifecycle`;
  await sleep(Math.max(120,r.o?new Date(r.o).getTime()+250-Date.now():0));};
const until=()=>new Date(Date.now()+DAY);
const results={};
// The pinned receipt (observed on a throwaway PostgreSQL container, 001-045 with the review fixes on 99b44e3): every branch and refusal, exact
// SQLSTATE and text.
const EXPECTED={
  "fixture":{"A_class": "INDEPENDENT", "B_class": "OWNED_EMPIRE", "X_class": null, "A_subscription_transition": "55000:HELD: effect_basis_not_native", "A_subscription": "ACTIVE", "marker_live": true},
  "roles":{"new_security_definer_outside_api": 0, "api_definer_owned_pinned": 7, "app_writer_executable": "platform_suspend_tenant,resume_tenant,suspend_tenant", "app_reader_executable": 0, "public_execute": 0, "forced_rls": true, "app_table_privileges": 0, "app_update_tenant": false, "writer_reads_history": "42501:permission denied for schema sas", "writer_calls_transition": "42501:permission denied for function _tenant_transition", "writer_calls_revoke": "42501:permission denied for function _revoke_support", "writer_calls_actor": "42501:permission denied for function _platform_tenant_actor"},
  "baseline":{"A_s1_terminal": "ACTIVE_GRANT", "A_s2_reversible": "ACTIVE_GRANT", "B_s3_reversible": "ACTIVE_GRANT", "B_s4_legacy": "ACTIVE_GRANT", "X_s5_terminal": "ACTIVE_GRANT"},
  "platform_refusals":{"tenant_member_without_platform_grant": "42501:platform_authority_not_current", "tenant_owner_without_platform_grant": "42501:platform_authority_not_current", "root_principal_holding_grant": "42501:platform_authority_not_current", "resume_only_grant": "42501:platform_authority_not_current", "unknown_subject": "42501:platform_authority_not_current", "null_tenant": "42501:platform_authority_not_current", "nonexistent_tenant": "23503:tenant_not_found", "owned_tenant_held": "55000:HELD: an owned tenant has no commercial suspension; its separate explicit security/operational hold has no contract", "unresolved_class_held": "55000:HELD: tenant class is not resolved; commercial suspension needs a current INDEPENDENT class", "missing_reason": "23514:tenant_suspension_reason_required", "foreign_policy": "23503:tenant_suspension_policy_not_in_force", "absent_policy": "23503:tenant_suspension_policy_not_in_force", "stale_version": "23514:tenant_version_conflict", "backdated": "23514:effective_time_not_live", "future_dated": "23514:effective_time_not_live", "invalid_key": "23514:idempotency_key_invalid", "nothing_written": true},
  "platform_suspend":{"suspend": {"state": "SUSPENDED", "version": 2, "evidence": 0, "effects": 1, "replayed": false}, "projection": "SUSPENDED v1", "event": {"seq": 1, "kind": "SUSPEND", "basis": "COMMERCIAL", "tenant_class": "INDEPENDENT", "branch": "PLATFORM", "actor_is_psusp": true, "grant_and_root_recorded": true, "decision": null, "policy_recorded": true, "effective_at_is_stated": true, "version_next": true, "reason": " arrears  "}, "terminal_revoked": true, "untouched": true, "grant_rows_unchanged": true, "access": {"A_s1_terminal": "REVOKED", "A_s2_reversible": "TENANT_NOT_ACTIVE", "X_s5_terminal": "ACTIVE_GRANT"}, "replay": {"state": "SUSPENDED", "version": 2, "evidence": 0, "effects": 1, "replayed": true}, "other_actor_same_key": "23505:idempotency_key_reused_by_another_actor", "same_key_other_payload": "23505:idempotency_key_reused_with_different_payload", "suspend_suspended": "23514:tenant_state_does_not_allow_suspend", "one_event_one_revocation": "SUSPEND/1", "owner_cannot_act": "42501:authority held", "term_keeps_running": "ACTIVE", "plan_entitlements_unchanged": {"a": 1, "n": 1}},
  "tenant_suspend":{"member_without_grant": "42501:authority held", "outsider": "42501:authority held", "other_tenant_scope": "42501:authority held", "empty_reason": "23514:tenant_suspension_reason_required", "foreign_policy": "23503:tenant_suspension_policy_not_in_force", "stale_version": "23514:tenant_version_conflict", "backdated": "23514:effective_time_not_live", "suspend_without_expected_version": {"state": "SUSPENDED", "version": 2, "evidence": 0, "effects": 0, "replayed": false}, "event": {"kind": "SUSPEND", "basis": "TENANT_ADMINISTRATOR", "tenant_class": "OWNED_EMPIRE", "branch": "TENANT", "actor_is_owner": true, "decision": "SuspendTenant:true", "platform_grant": null}, "revocations": 0, "access": {"B_s3_reversible": "TENANT_NOT_ACTIVE", "B_s4_legacy": "TENANT_NOT_ACTIVE"}, "own_key_replay_after_suspension": {"state": "SUSPENDED", "version": 2, "evidence": 0, "effects": 0, "replayed": true}, "own_key_other_payload": "23505:idempotency_key_reused_with_different_payload", "other_subject_same_key": "42501:authority held", "new_suspension_of_suspended": "42501:authority held"},
  "resume":{"platform_scoped_grant": "42501:platform_authority_not_current", "grant_for_other_tenant_x": "42501:platform_authority_not_current", "grant_for_other_tenant_b": "42501:platform_authority_not_current", "suspend_grant_holder": "42501:platform_authority_not_current", "tenant_owner": "42501:platform_authority_not_current", "expected_version_missing": "23514:tenant_expected_version_required", "stale_version": "23514:tenant_version_conflict", "foreign_review": "23503:evidence_reference_not_in_tenant", "no_review": "23503:evidence_reference_not_in_tenant", "empty_reconciliation": "23514:tenant_reconciliation_required", "duplicate_reconciliation": "23514:tenant_reconciliation_required", "null_reconciliation": "23514:tenant_reconciliation_required", "foreign_reconciliation": "23503:evidence_reference_not_in_tenant", "reconciliations_1001": "23514:tenant_reconciliation_required", "backdated": "23514:effective_time_not_live", "review_registered_by_resumer": "42501:tenant_resume_review_not_independent", "review_registered_by_suspender": "42501:tenant_resume_review_not_independent", "still_suspended": "SUSPENDED:true", "resume_independent": {"state": "ACTIVE", "version": 3, "evidence": 3, "effects": 0, "replayed": false}, "event": {"kind": "RESUME", "basis": null, "resume_basis_kind": "SUBSCRIPTION_TERM", "resume_basis_is_current_term": true, "review_recorded": true, "reconciliations": 2, "actor_is_presA": true, "version_next": true}, "projection": "ACTIVE", "history_state": "ACTIVE,SUSPENDED,SUSPENDED,ACTIVE", "access": {"A_s1_terminal": "REVOKED", "A_s2_reversible": "ACTIVE_GRANT"}, "revocation_row_kept": 1, "replay": {"state": "ACTIVE", "version": 3, "evidence": 3, "effects": 0, "replayed": true}, "same_key_other_reconciliations": "23505:idempotency_key_reused_with_different_payload", "resume_active": "23514:tenant_state_does_not_allow_resume", "owner_acts_again": "OK", "owned_grant_for_other_tenant": "42501:platform_authority_not_current", "resume_owned": {"state": "ACTIVE", "version": 3, "evidence": 2, "effects": 0, "replayed": false}, "owned_basis": "OWNED_MEMBERSHIP:true", "owned_access": {"B_s3_reversible": "ACTIVE_GRANT", "B_s4_legacy": "ACTIVE_GRANT"}, "owned_suspended_again": {"state": "SUSPENDED", "version": 4, "evidence": 0, "effects": 1, "replayed": false}, "owned_terminal_revoked_with_decision": 1, "owned_membership_ended": "23514:owned_membership_not_current"},
  "concurrency":{"reader_first_writer_waited": true, "reader_first_reader_saw": ["ACTIVE_GRANT", "ACTIVE_GRANT"], "reader_first_writer": "SUSPENDED", "reader_first_after": "TENANT_NOT_ACTIVE", "writer_first_reader_waited": true, "writer_first_writer": "ACTIVE", "writer_first_reader_saw": "ACTIVE_GRANT"},
  "verified_subject":{"tenant_suspend": "42501:subject is not verified in this transaction", "platform_suspend": "42501:subject is not verified in this transaction", "resume": "42501:subject is not verified in this transaction", "keys_left": 0},
  "read_committed":{"platform_suspend_repeatable_read": "C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority", "tenant_suspend_serializable": "C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority"},
  "marker_death":{"live_marker": "dead", "resume_owned": "42501:platform_authority_not_current", "platform_suspend_independent": "42501:platform_authority_not_current", "tenant_branch_unaffected": "SUSPENDED_THEN_ROLLED_BACK", "live_again": true, "A_after": "ACTIVE"},
  "unresolved_class":{"tenant_admin_suspend": "55000:HELD: tenant class is not resolved; a suspension needs a current class to be resumable", "nothing_written": "ACTIVE:null:0"},
  "no_history_suspension":{"resume_writer": "55000:HELD: this suspension has no admitted resolution path", "forged_resume_event": "23514:tenant_lifecycle_basis_not_resumable", "superuser_flip": "23514:tenant_suspension_changes_only_through_its_lifecycle", "state": "SUSPENDED"},
  "lapsed_term":{"A_state": "ACTIVE", "cancel": "55000:HELD: effect_basis_not_native", "short_term": "55000:HELD: effect_basis_not_native", "suspend": {"state": "SUSPENDED", "version": 6, "evidence": 0, "effects": 0, "replayed": false}, "own_administrators_cannot_renew": "42501:authority held", "term_state_now": "EXPIRED", "resume_after_lapse": "23514:tenant_entitlement_not_current", "cancelled_state_now": "CANCELLED", "platform_renewal_of_cancelled": "23514:platform_renewal_refused_for_a_cancelled_or_suspended_subscription", "platform_renewal": {"state": "ACTIVE", "renewal_kind": "LAPSED", "effects": 2, "replayed": false}, "tenant_still_suspended": "SUSPENDED", "resume_after_platform_renewal": {"state": "ACTIVE", "version": 7, "evidence": 2, "effects": 0, "replayed": false}, "resume_basis_is_renewed_term": true, "A_final": "ACTIVE:SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME"},
  "integrity":{"superuser_flip_into_suspended": "23514:tenant_suspension_changes_only_through_its_lifecycle", "superuser_flip_out_of_suspended": "23514:tenant_suspension_changes_only_through_its_lifecycle", "superuser_flip_same_version": "23514:tenant_suspension_changes_only_through_its_lifecycle", "superuser_suspended_to_closed": "23514:tenant_suspension_changes_only_through_its_lifecycle", "definer_flip": "23514:tenant_suspension_changes_only_through_its_lifecycle", "definer_other_state": "42501:new row violates row-level security policy for table \"tenant\"", "history_update": "23514:tenant_lifecycle identity is immutable", "history_delete": "23514:tenant_lifecycle identity is immutable", "history_truncate": "23514:tenant_lifecycle identity is immutable", "forged_tenant_event_without_own_decision": "23514:tenant lifecycle event requires the actor's own SuspendTenant decision at the tenant root", "forged_platform_event_wrong_capability": "23514:tenant lifecycle event requires a current live synthetic platform grant for the exact capability and scope", "forged_commercial_of_owned_class": "23514:new row for relation \"tenant_lifecycle\" violates check constraint \"tenant_lifecycle_branch\"", "forged_resume_self_reviewed": "23514:tenant_resume_review_not_independent", "forged_tenant_suspended_revocation": "23514:support_revocation_cause_mismatch", "tenant_suspended_without_setting": "23514:support_revocation_cause_mismatch", "consent_withdrawn_without_decision": "23514:new row for relation \"support_revocation\" violates check constraint \"support_revocation_authority\"", "tenant_cause_through_site_helper": "23514:support_revocation_cause_invalid", "histories": {"A": "SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME", "B": "SUSPEND,RESUME,SUSPEND", "X": null}, "revocations": {"A": 2, "B": 1, "X": 0}, "memberships_untouched": true, "plan_entitlements_only_from_044": false, "plan_entitlements_not_from_044_are_m056_fixtures": true, "other_tenant_untouched": "ACTIVE:ACTIVE_GRANT"},
  "review_fixes":{"s1_review_older_than_suspension": "23514:tenant_resume_review_not_fresh", "s1_review_is_a_reconciliation": "23514:tenant_resume_review_is_a_reconciliation", "c3_replay_reordered_reconciliations": {"state": "ACTIVE", "version": 3, "evidence": 3, "effects": 0, "replayed": true}, "c3_stored_set_sorted": true, "c2_decision_reused_by_forged_event": "23505:duplicate key value violates unique constraint \"tenant_lifecycle_decision_once\"", "s1_review_already_used": "23505:tenant_resume_review_already_used", "s3_tenant_admin_suspend_of_unclassified": "55000:HELD: tenant class is not resolved; a suspension needs a current class to be resumable", "c1_tenant_created_suspended": "23514:tenant_suspension_changes_only_through_its_lifecycle", "s2": {"suspend_1": "SUSPENDED", "renewal_first_resume_wait": "advisory", "renewal_first_renewal": "CONTINUE:ACTIVE", "renewal_first_resume": "ACTIVE", "renewal_first_completion_order": "renewal,resume", "suspend_2": "SUSPENDED", "resume_first_renewal_wait": "advisory", "resume_first_resume": "ACTIVE", "resume_first_renewal": "55000:HELD: the platform renewal branch serves only a SUSPENDED tenant; an ACTIVE tenant renews through TransitionPlatformSubscription", "renewals_recorded": "ts-renew-s2a", "A_final": "ACTIVE:SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME,SUSPEND,RESUME"}, "m1_owner_version_rewind_relift": "23514:tenant_version_must_advance_by_one", "m1_definer_version_rewind_relift": "23514:tenant_version_must_advance_by_one", "m1_owner_version_jump": "23514:tenant_version_must_advance_by_one", "m1_definer_version_rewind": "23514:tenant_version_must_advance_by_one", "m1_B_unchanged": "SUSPENDED:v4"},
  "plain":{"no_live_marker": true, "no_root": "42501:platform_authority_not_current", "root_classification": "OPERATIONAL", "operational_grants_classified": "OPERATIONAL,OPERATIONAL", "operational_root_platform_suspend": "42501:platform_authority_not_current", "operational_root_no_grant": "42501:platform_authority_not_current", "operational_tenant_grant_resume": "42501:platform_authority_not_current", "lifecycle_rows": 0}
};

try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
assert.ok((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m,'the armed database must carry a live marker');
const MEMBERS=['owner','req','sign','rev1','rev2','publisher','adopter','staff'];
const A=await world(admin,P,PLAN,'ts-a',[...MEMBERS,'buyer']);     // becomes INDEPENDENT (native), subscribed (native)
const B=await world(admin,P,PLAN,'ts-b',MEMBERS);                  // OWNED_EMPIRE (N-1, disclosed)
const X=await world(admin,P,PLAN,'ts-x',MEMBERS);                  // never classified (bystander, then unresolved-class probes)
const T={A,B,X};
const root=await syntheticRoot(admin,{rootPrincipal:P.proot,witnessPrincipal:P.pwit});
const pg=(k,capability,tenant=null)=>platformGrant(admin,root,{principal:P[k],capability,tenant});
for(const [k,c,t] of [['psusp','SuspendTenant'],['proot','SuspendTenant'],['presA','ResumeTenant',A.T],['presB','ResumeTenant',B.T],['presB','SuspendTenant'],
  ['presX','ResumeTenant',X.T],['pplat','ResumeTenant'],['laneOp','TransitionActivationLane'],['laneRev','ReviewActivationLane'],['prov','ProvisionTenant'],
  ['provRev','ReviewTenantProvisioning'],['planPub','PublishPlatformPlan'],['planRev','ReviewPlatformPlan'],['renewer','RenewPlatformSubscription'],
  ['renewRev','ReviewPlatformSubscription']])await pg(k,c,t);
const old=new Date(Date.now()-3600_000);
const fx={};
for(const [n,Wd] of Object.entries(T)){
  const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A:Wd});
  fx[n]={H,policy:(await H.routePolicy(n==='A'?{action:ACTION}:{})).policyVersionId,g:{}};
  await H.grant('owner','GrantSupport');await H.grant('owner','SuspendTenant');
  for(const e of ['consent','review','recon1','recon2'])fx[n][e]=(await seedEvidence(Wd.T,Wd.R,old,{key:'ts-'+n+'-'+e,body:JSON.stringify({ts:n+e})})).artifact;
}
const grantSupport=(n,sup,key,o={})=>w`SELECT * FROM api.grant_support(${S(o.who??'owner')},${T[n].T}::uuid,${T[n].R}::uuid,${P[sup]}::uuid,${T[n].R}::uuid,
  ${new Date(Date.now()+48*3600_000)},${fx[n].consent}::uuid,${key})`;
const supportGrant=async(n,sup,tag)=>{fx[n].g[tag]=(await grantSupport(n,sup,'ts-g-'+n+'-'+tag))[0].support_grant_id;};
await fx.A.H.configure('REVERSIBLE');await supportGrant('A','s2','rev');await fx.A.H.configure('TERMINAL');await supportGrant('A','s1','term');
await fx.B.H.configure('REVERSIBLE');await supportGrant('B','s3','rev');
await fx.X.H.configure('TERMINAL');await supportGrant('X','s5','term');

// ---- tenant A becomes INDEPENDENT through the native 044 writers (synthetic lane, independent platform review, ProvisionTenant) ----
const rvUntil=()=>new Date(Date.now()+3600_000);             // a platform review's bounded validity (044: at most 24 h)
const review=async(action,digest,who)=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},${action},${digest},'APPROVE','synthetic review',${rvUntil()})`)[0].review_id;
const laneDigest=(await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text d`)[0].d;     // from revision 0 (no lane row yet)
await w`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${await review('TransitionActivationLane',laneDigest,'laneRev')}::uuid,'ts-lane-on')`;
const provDigest=(await admin`SELECT api._independent_provisioning_digest(${A.T}::uuid,${fx.A.consent}::uuid)::text d`)[0].d;
const provisioned=(await w`SELECT * FROM api.provision_independent_tenant(${S('prov')},${A.T}::uuid,${await review('ProvisionTenant',provDigest,'provRev')}::uuid,${fx.A.consent}::uuid,'ts-prov-a')`)[0];
assert.equal(provisioned.tenant_class,'INDEPENDENT');
// ---- a published FREE plan (PublishPlatformPlan, independent platform review) ----
await sleep(300);                                              // a fast runner: the plan starts after the provisioning it follows
const planFrom=live();
const planDigest=(await admin`SELECT api._plan_request_digest('ts-free','1',ARRAY['cap.alpha']::text[],'FREE','0','XTS',${planFrom}::timestamptz,'NONE','FIXED_TERM','NO_PAYABLE')::text d`)[0].d;
const FREE=(await w`SELECT * FROM api.publish_platform_plan(${S('planPub')},'ts-free','1',ARRAY['cap.alpha']::text[],'FREE','0','XTS',${planFrom},
  ${await review('PublishPlatformPlan',planDigest,'planRev')}::uuid,'NONE','FIXED_TERM','NO_PAYABLE','ts-pub-free')`)[0].subject_ref;
// ---- TransitionPlatformSubscription for A, approved independently on A's route policy (requester buyer, reviewers rev1+rev2) ----
await A.grant('buyer',ACTION);
const subDigest=async o=>(await admin`SELECT api._subscription_transition_digest(${A.T}::uuid,${o.sub}::uuid,${o.tr},${FREE}::uuid,NULL::timestamptz,${o.end}::timestamptz,${o.ver}::bigint,NULL::uuid,NULL::timestamptz)::text d`)[0].d;
async function approve(digest){
  const rq=await rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'0',currency:'XTS',effectDigest:digest,reviewUntil:until()});
  let last;for(const k of ['rev1','rev2'])last=await rt.life.castReview({authorization:tok(k),tenantId:A.T,requestId:rq.requestId,decision:'APPROVE',reason:'synthetic review'});
  const [{policy}]=await admin`SELECT policy_version_id AS policy FROM pol.approval_stage_assignment WHERE request_id=${rq.requestId}`;
  return {review:last.decisionId,policy};
}
const tps=(o,ap,key)=>w`SELECT * FROM api.transition_platform_subscription(${S('buyer')},${A.T}::uuid,${A.R}::uuid,${o.sub}::uuid,${o.tr},${FREE}::uuid,${o.start}::timestamptz,
  ${o.end}::timestamptz,${ap.review}::uuid,${ap.policy}::uuid,${o.ver}::bigint,NULL::uuid,NULL::timestamptz,${key})`;
// the term starts (live(), 50 ms back) safely after the provisioning, plan publication and earlier term it follows, also on a fast runner
// M056 (MC04 Q-E2): TransitionPlatformSubscription is HELD 55000 at its approval consumer (the request payload is not an effect basis), so
// subscribe() records the HELD refusal of the real, approved call and returns its approval and start; this suite's later UNRELATED tests
// (platform suspension, ResumeTenant SUBSCRIPTION_TERM basis, lapse and platform renewal) stand on DISCLOSED NON-NATIVE fixture rows written
// by fixtureSubscription / fixtureCutOver (tests/b02-synthetic-harness.mjs: superuser, triggers off, the rows the writer would have written,
// no subscription_transition) under the same approval.
const subscribe=async(o,key)=>{const ap=await approve(await subDigest(o));await sleep(300);const start=live();
  return {held:await refusal(()=>tps({...o,start},ap,key)),ap,start};};
const SA1=uuid(),END1=new Date(Date.now()+30*DAY);
const act1=await subscribe({sub:SA1,tr:'ACTIVATE_FREE',end:END1,ver:0},'ts-sub-a1');
assert.equal(act1.held,'55000:HELD: effect_basis_not_native');
const TERM_A1=(await fixtureSubscription(admin,{tenant:A.T,scope:A.R,sub:SA1,plan:FREE,start:act1.start,end:END1,review:act1.ap.review})).term;

// ---- tenant B: OWNED_EMPIRE. NON-NATIVE N-1 (disclosed above): class row, certified portfolio and membership, triggers off. ----
const PORTFOLIO=uuid(),MEMBERSHIP=uuid(),LEGACY=uuid();
const REGISTRAR=await platformGrant(admin,root,{principal:P.maker,capability:'fixture.registrar',tenant:B.T});
const OWN_REVIEWER=await platformGrant(admin,root,{principal:P.maker,capability:'fixture.independent.reviewer',tenant:B.T});
const [{bReview}]=await admin`SELECT id AS "bReview" FROM pol.review_decision WHERE tenant_id=${B.T} AND decision='APPROVE' ORDER BY reviewed_at, id LIMIT 1`;
assert.ok(bReview,'tenant B has an APPROVE review decision (its D1 configuration)');
await admin.begin(async tx=>{
  await tx`SET LOCAL session_replication_role = replica`;
  await tx`INSERT INTO sas.owned_portfolio VALUES (${PORTFOLIO},${'ts-portfolio-'+run},${'d'.repeat(64)},${REGISTRAR},'CERTIFIED')`;
  await tx`INSERT INTO sas.owned_portfolio_membership (id,portfolio_id,tenant_id,effective_from,effective_to,ownership_evidence_digest,registrar_grant_id,independent_reviewer_grant_id,state,registered_effective_to)
    VALUES (${MEMBERSHIP},${PORTFOLIO},${B.T},now()-interval '2 days',NULL,${'e'.repeat(64)},${REGISTRAR},${OWN_REVIEWER},'CERTIFIED',NULL)`;
  await tx`INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
    VALUES (${uuid()},${B.T},'OWNED_EMPIRE',NULL,now()-interval '2 days',NULL,${bReview},${MEMBERSHIP},${PORTFOLIO})`;
  // NON-NATIVE N-2 (disclosed above): a pre-042 support grant (no bound D1 mode), a copy of B's REVERSIBLE grant for another support principal.
  await tx`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,expires_at,state,granted_by,
                                 granter_authority_grant_id,authority_decision_id,idempotency_key,payload_hash,lifecycle_setting_id,suspension_mode)
    SELECT ${LEGACY},g.tenant_id,1,now(),now(),${P.s4},g.scope_id,g.consent_evidence_ref,now()+interval '48 hours','ACTIVE',g.granted_by,
           g.granter_authority_grant_id,g.authority_decision_id,'ts-g-legacy',${'0'.repeat(64)},NULL,NULL FROM sas.support_grant g WHERE g.id=${fx.B.g.rev}`;
});
fx.B.g.legacy=LEGACY;
const cls=async n=>(await admin`SELECT sas.current_tenant_class(${T[n].T}::uuid,clock_timestamp()) c`)[0].c;
results.fixture={A_class:await cls('A'),B_class:await cls('B'),X_class:await cls('X'),A_subscription_transition:act1.held,
  A_subscription:(await admin`SELECT state FROM sas.platform_subscription WHERE tenant_id=${A.T} AND id=${SA1}`)[0].state,marker_live:true};

// ---- probe helpers ----
const ver=async n=>Number((await admin`SELECT version FROM sas.tenant WHERE id=${T[n].T}`)[0].version);
const state=async n=>(await admin`SELECT state FROM sas.tenant WHERE id=${T[n].T}`)[0].state;
const psus=(who,n,o={})=>o.at===undefined?settle().then(()=>psus(who,n,{...o,at:live()})):w`SELECT * FROM api.platform_suspend_tenant(${S(who)},${o.tenant===undefined?T[n].T:o.tenant}::uuid,${'reason' in o?o.reason:'arrears'},${o.at??live()},
  ${'policy' in o?o.policy:fx[n].policy}::uuid,${o.v??null}::bigint,${o.key})`;
const tsus=(who,n,o={})=>o.at===undefined?settle().then(()=>tsus(who,n,{...o,at:live()})):w`SELECT * FROM api.suspend_tenant(${S(who)},${o.tenant??T[n].T}::uuid,${o.scope??T[n].R}::uuid,${'reason' in o?o.reason:'maintenance'},${o.at??live()},
  ${'policy' in o?o.policy:fx[n].policy}::uuid,${o.v??null}::bigint,${o.key})`;
const resume=(who,n,o={})=>o.at===undefined?settle().then(()=>resume(who,n,{...o,at:live()})):w`SELECT * FROM api.resume_tenant(${S(who)},${o.tenant??T[n].T}::uuid,${o.at??live()},${'review' in o?o.review:fx[n].review}::uuid,
  ${'recon' in o?o.recon:[fx[n].recon1]}::uuid[],${'v' in o?o.v:null}::bigint,${o.key})`;
const shape=r=>({state:r.state,version:Number(r.version),evidence:r.evidence_ids.length,effects:r.effect_refs.length,replayed:r.replayed});
const acc=async(sup,n,c=w)=>{const [r]=await c`SELECT * FROM api.support_access(${S(sup)},${T[n].T}::uuid,${T[n].R}::uuid,'diagnose a sync issue')`;
  return (await admin`SELECT reason_code FROM sas.support_access_audit WHERE id=${r.audit_id}`)[0].reason_code;};
const events=async n=>(await admin`SELECT string_agg(kind,',' ORDER BY seq) k FROM sas.tenant_lifecycle WHERE tenant_id=${T[n].T}`)[0].k;
const revocations=async n=>(await admin`SELECT count(*)::int c FROM sas.support_revocation WHERE tenant_id=${T[n].T} AND cause='TENANT_SUSPENDED'`)[0].c;
const dbNow=async()=>(await admin`SELECT clock_timestamp() t`)[0].t;
// A resume review registered after the suspension it lifts: evidence times are whole seconds, so wait for the next second (same host clock).
const freshReview=async(n,key)=>{await sleep(1000-Date.now()%1000+20);
  return (await seedEvidence(T[n].T,T[n].R,new Date(Math.floor(Date.now()/1000)*1000),{key,body:JSON.stringify({review:key})})).artifact;};
const ROLLBACK=new Error('rollback');
// A probe the pre-fix code accepts: run it in a transaction that is always rolled back; 'ACCEPTED_THEN_ROLLED_BACK' when nothing refused it.
const probe=async(c,f)=>{const r=await refusal(()=>c.begin(async tx=>{await f(tx);throw ROLLBACK;}));return r==='rollback'?'ACCEPTED_THEN_ROLLED_BACK':r;};
const outcome=async f=>{try{return shape((await f())[0]);}catch(e){return `${e.code}:${e.message}`;}};
const rf={};                                                       // review_fixes

// ================================================================= roles =================================================================
const NEW_API=['_revoke_support','_revoke_site_support','_platform_tenant_actor','_tenant_transition','suspend_tenant','platform_suspend_tenant','resume_tenant'];
const NEW_SAS=['tenant_lifecycle_state','require_tenant_lifecycle_event','tenant_state_from_lifecycle','resume_review_fresh','tenant_not_created_suspended'];
const ro={};
ro.new_security_definer_outside_api=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname='sas' AND p.proname=ANY(${NEW_SAS})`)[0].n;
ro.api_definer_owned_pinned=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api' AND p.proname=ANY(${NEW_API})
  AND p.prosecdef AND pg_get_userbyid(p.proowner)='c10_definer' AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
ro.app_writer_executable=(await admin`SELECT string_agg(p.proname,',' ORDER BY p.proname) s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
  WHERE ((s.nspname='api' AND p.proname=ANY(${NEW_API})) OR (s.nspname='sas' AND p.proname=ANY(${NEW_SAS}))) AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`)[0].s;
ro.app_reader_executable=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
  WHERE ((s.nspname='api' AND p.proname=ANY(${NEW_API})) OR (s.nspname='sas' AND p.proname=ANY(${NEW_SAS}))) AND has_function_privilege('c10_app_reader',p.oid,'EXECUTE')`)[0].n;
ro.public_execute=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE a.grantee=0 AND ((s.nspname='api' AND p.proname=ANY(${NEW_API})) OR (s.nspname='sas' AND p.proname=ANY(${NEW_SAS})))`)[0].n;
ro.forced_rls=(await admin`SELECT relrowsecurity AND relforcerowsecurity f FROM pg_class WHERE oid='sas.tenant_lifecycle'::regclass`)[0].f;
ro.app_table_privileges=(await admin`SELECT count(*)::int n FROM pg_roles r, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) pr
  WHERE r.rolname IN ('c10_app_writer','c10_app_reader') AND has_table_privilege(r.oid,'sas.tenant_lifecycle',pr)`)[0].n;
ro.app_update_tenant=(await admin`SELECT has_table_privilege('c10_app_writer','sas.tenant','UPDATE') OR has_table_privilege('c10_app_reader','sas.tenant','UPDATE') u`)[0].u;
ro.writer_reads_history=await refusal(()=>w`SELECT count(*) FROM sas.tenant_lifecycle`);
ro.writer_calls_transition=await refusal(()=>w`SELECT * FROM api._tenant_transition(${A.T}::uuid,'SUSPEND','PLATFORM',${P.psusp}::uuid,NULL,NULL,NULL,now(),'x',${fx.A.policy}::uuid,NULL,NULL,NULL,'k',${'0'.repeat(64)})`);
ro.writer_calls_revoke=await refusal(()=>w`SELECT api._revoke_support(${A.T}::uuid,NULL,'TENANT_SUSPENDED',${uuid()}::uuid,${P.psusp}::uuid,NULL,now())`);
ro.writer_calls_actor=await refusal(()=>w`SELECT * FROM api._platform_tenant_actor(${S('presA')},'ResumeTenant',${A.T}::uuid)`);
results.roles=ro;

// ================================================================ baseline ===============================================================
results.baseline={A_s1_terminal:await acc('s1','A'),A_s2_reversible:await acc('s2','A'),B_s3_reversible:await acc('s3','B'),B_s4_legacy:await acc('s4','B'),X_s5_terminal:await acc('s5','X')};

// ========================================================= platform SuspendTenant: refusals ===========================================================
const pr={};
const vA=await ver('A'),vB=await ver('B'),vX=await ver('X');
pr.tenant_member_without_platform_grant=await refusal(()=>psus('staff','A',{v:vA,key:'ts-p-1'}));
pr.tenant_owner_without_platform_grant=await refusal(()=>psus('owner','A',{v:vA,key:'ts-p-1'}));
pr.root_principal_holding_grant=await refusal(()=>psus('proot','A',{v:vA,key:'ts-p-1'}));
pr.resume_only_grant=await refusal(()=>psus('presA','A',{v:vA,key:'ts-p-1'}));
pr.unknown_subject=await refusal(()=>w`SELECT * FROM api.platform_suspend_tenant('synthetic-nobody',${A.T}::uuid,'arrears',${live()},${fx.A.policy}::uuid,NULL::bigint,'ts-p-1')`);
pr.null_tenant=await refusal(()=>psus('psusp','A',{tenant:null,v:vA,key:'ts-p-1'}));
pr.nonexistent_tenant=await refusal(()=>psus('psusp','A',{tenant:uuid(),key:'ts-p-1'}));
pr.owned_tenant_held=await refusal(()=>psus('psusp','B',{v:vB,key:'ts-p-b'}));
pr.unresolved_class_held=await refusal(()=>psus('psusp','X',{v:vX,key:'ts-p-x'}));
pr.missing_reason=await refusal(()=>psus('psusp','A',{reason:null,v:vA,key:'ts-p-1'}));
pr.foreign_policy=await refusal(()=>psus('psusp','A',{policy:fx.B.policy,v:vA,key:'ts-p-1'}));
pr.absent_policy=await refusal(()=>psus('psusp','A',{policy:null,v:vA,key:'ts-p-1'}));
pr.stale_version=await refusal(()=>psus('psusp','A',{v:vA+7,key:'ts-p-1'}));
pr.backdated=await refusal(()=>psus('psusp','A',{at:new Date(Date.now()-3600_000),v:vA,key:'ts-p-1'}));
pr.future_dated=await refusal(()=>psus('psusp','A',{at:new Date(Date.now()+DAY),v:vA,key:'ts-p-1'}));
pr.invalid_key=await refusal(()=>psus('psusp','A',{v:vA,key:'bad key!'}));
pr.nothing_written=(await admin`SELECT NOT EXISTS (SELECT FROM sas.tenant_lifecycle) AND NOT EXISTS (SELECT FROM sas.support_revocation WHERE cause='TENANT_SUSPENDED')
  AND (SELECT bool_and(state='ACTIVE') FROM sas.tenant WHERE id IN (${A.T},${B.T},${X.T})) ok`)[0].ok;
results.platform_refusals=pr;

// ============================================ platform COMMERCIAL SuspendTenant of the INDEPENDENT tenant A ============================================
const ps={};
await settle();
const tA1=live();
ps.suspend=shape((await psus('psusp','A',{reason:' arrears  ',at:tA1,v:vA,key:'ts-p-1'}))[0]);
ps.projection=`${await state('A')} v${(await ver('A'))-vA}`;
const [evA1]=await admin`SELECT * FROM sas.tenant_lifecycle WHERE tenant_id=${A.T} AND seq=1`;
ps.event={seq:evA1.seq,kind:evA1.kind,basis:evA1.basis,tenant_class:evA1.tenant_class,branch:evA1.branch,actor_is_psusp:evA1.actor_id===P.psusp,
  grant_and_root_recorded:!!evA1.platform_grant_id&&evA1.root_trust_record_id===root.id,decision:evA1.authority_decision_id,policy_recorded:evA1.policy_version_id===fx.A.policy,
  effective_at_is_stated:evA1.effective_at.getTime()===tA1.getTime(),version_next:Number(evA1.tenant_version)===vA+1,reason:evA1.reason};
const revA=await admin`SELECT v.*, g.lifecycle_setting_id AS bound FROM sas.support_revocation v JOIN sas.support_grant g ON g.tenant_id=v.tenant_id AND g.id=v.support_grant_id WHERE v.tenant_id=${A.T}`;
ps.terminal_revoked=revA.length===1&&revA[0].support_grant_id===fx.A.g.term&&revA[0].cause==='TENANT_SUSPENDED'&&revA[0].lifecycle_setting_id===revA[0].bound&&revA[0].bound!==null
  &&revA[0].cause_event_id===evA1.id&&revA[0].actor_id===P.psusp&&revA[0].authority_decision_id===null&&revA[0].revoked_at.getTime()===evA1.observed_at.getTime();
ps.untouched=(await admin`SELECT NOT EXISTS (SELECT FROM sas.support_revocation WHERE support_grant_id IN (${fx.A.g.rev},${fx.X.g.term},${fx.B.g.rev},${LEGACY}))
  AND NOT EXISTS (SELECT FROM sas.tenant_lifecycle WHERE tenant_id IN (${X.T},${B.T})) ok`)[0].ok;
ps.grant_rows_unchanged=(await admin`SELECT bool_and(state='ACTIVE') ok FROM sas.support_grant WHERE id IN (${fx.A.g.term},${fx.A.g.rev})`)[0].ok;
ps.access={A_s1_terminal:await acc('s1','A'),A_s2_reversible:await acc('s2','A'),X_s5_terminal:await acc('s5','X')};
ps.replay=shape((await psus('psusp','A',{reason:' arrears  ',at:tA1,v:vA,key:'ts-p-1'}))[0]);
ps.other_actor_same_key=await refusal(()=>psus('presB','A',{reason:' arrears  ',at:tA1,v:vA,key:'ts-p-1'}));
ps.same_key_other_payload=await refusal(()=>psus('psusp','A',{reason:'other reason',at:tA1,v:vA,key:'ts-p-1'}));
ps.suspend_suspended=await refusal(()=>psus('psusp','A',{key:'ts-p-2'}));
ps.one_event_one_revocation=`${await events('A')}/${await revocations('A')}`;
ps.owner_cannot_act=await refusal(()=>grantSupport('A','s3','ts-g-blocked'));
ps.term_keeps_running=(await admin`SELECT sas.subscription_state_at(${A.T}::uuid,${SA1}::uuid,clock_timestamp()) s`)[0].s;
ps.plan_entitlements_unchanged=(await admin`SELECT count(*) FILTER (WHERE state='ACTIVE' AND valid_to=${END1})::int a, count(*)::int n FROM sas.entitlement WHERE tenant_id=${A.T} AND entitlement_source='PLAN'`)[0];
results.platform_suspend=ps;

// ================================================== tenant-administrator SuspendTenant of the OWNED tenant B ==================================================
const ts={};
ts.member_without_grant=await refusal(()=>tsus('staff','B',{v:vB,key:'ts-t-1'}));
ts.outsider=await refusal(()=>tsus('outsider','B',{v:vB,key:'ts-t-1'}));
ts.other_tenant_scope=await refusal(()=>tsus('owner','B',{tenant:X.T,key:'ts-t-1'}));
ts.empty_reason=await refusal(()=>tsus('owner','B',{reason:'',v:vB,key:'ts-t-1'}));
ts.foreign_policy=await refusal(()=>tsus('owner','B',{policy:fx.A.policy,v:vB,key:'ts-t-1'}));
ts.stale_version=await refusal(()=>tsus('owner','B',{v:vB-1,key:'ts-t-1'}));
ts.backdated=await refusal(()=>tsus('owner','B',{at:new Date(Date.now()-600_000),v:vB,key:'ts-t-1'}));
await settle();
const tB1=live();
ts.suspend_without_expected_version=shape((await tsus('owner','B',{at:tB1,key:'ts-t-1'}))[0]);
const [evB1]=await admin`SELECT l.*, (SELECT d.action_key||':'||d.allowed FROM iam.scope_decision d WHERE d.tenant_id=l.tenant_id AND d.id=l.authority_decision_id) dec FROM sas.tenant_lifecycle l WHERE tenant_id=${B.T} AND seq=1`;
ts.event={kind:evB1.kind,basis:evB1.basis,tenant_class:evB1.tenant_class,branch:evB1.branch,actor_is_owner:evB1.actor_id===P.owner,decision:evB1.dec,platform_grant:evB1.platform_grant_id};
ts.revocations=await revocations('B');
ts.access={B_s3_reversible:await acc('s3','B'),B_s4_legacy:await acc('s4','B')};
ts.own_key_replay_after_suspension=shape((await tsus('owner','B',{at:tB1,key:'ts-t-1'}))[0]);
ts.own_key_other_payload=await refusal(()=>tsus('owner','B',{reason:'other',at:tB1,key:'ts-t-1'}));
ts.other_subject_same_key=await refusal(()=>tsus('staff','B',{at:tB1,key:'ts-t-1'}));
ts.new_suspension_of_suspended=await refusal(()=>tsus('owner','B',{reason:'again',key:'ts-t-2'}));
results.tenant_suspend=ts;

// ====================================================================== ResumeTenant ======================================================================
const rs={};
let vA2=await ver('A');
const oldReviewA=fx.A.review;                                      // seeded an hour before A's suspension
fx.A.review=await freshReview('A','ts-a-review-r1');               // S1: registered after the suspension it lifts
const reviewA1=fx.A.review;
rs.platform_scoped_grant=await refusal(()=>resume('pplat','A',{v:vA2,key:'ts-r-1'}));
rs.grant_for_other_tenant_x=await refusal(()=>resume('presX','A',{v:vA2,key:'ts-r-1'}));
rs.grant_for_other_tenant_b=await refusal(()=>resume('presB','A',{v:vA2,key:'ts-r-1'}));
rs.suspend_grant_holder=await refusal(()=>resume('psusp','A',{v:vA2,key:'ts-r-1'}));
rs.tenant_owner=await refusal(()=>resume('owner','A',{v:vA2,key:'ts-r-1'}));
rs.expected_version_missing=await refusal(()=>resume('presA','A',{v:null,key:'ts-r-1'}));
rs.stale_version=await refusal(()=>resume('presA','A',{v:vA2-1,key:'ts-r-1'}));
rs.foreign_review=await refusal(()=>resume('presA','A',{review:fx.B.review,v:vA2,key:'ts-r-1'}));
rs.no_review=await refusal(()=>resume('presA','A',{review:null,v:vA2,key:'ts-r-1'}));
rs.empty_reconciliation=await refusal(()=>resume('presA','A',{recon:[],v:vA2,key:'ts-r-1'}));
rs.duplicate_reconciliation=await refusal(()=>resume('presA','A',{recon:[fx.A.recon1,fx.A.recon1],v:vA2,key:'ts-r-1'}));
await settle();rs.null_reconciliation=await refusal(()=>w`SELECT * FROM api.resume_tenant(${S('presA')},${A.T}::uuid,${live()},${fx.A.review}::uuid,ARRAY[${fx.A.recon1}::uuid,NULL],${vA2}::bigint,'ts-r-1')`);
rs.foreign_reconciliation=await refusal(()=>resume('presA','A',{recon:[fx.A.recon1,fx.B.recon1],v:vA2,key:'ts-r-1'}));
rs.reconciliations_1001=await refusal(()=>resume('presA','A',{recon:Array.from({length:1001},()=>uuid()),v:vA2,key:'ts-r-1'}));
rs.backdated=await refusal(()=>resume('presA','A',{at:new Date(Date.now()-3600_000),v:vA2,key:'ts-r-1'}));
// Review independence (recorded registrant): a review registered by the resuming actor, or by the actor of the suspension being lifted.
const byResumer=(await makeFixtures(admin,P.presA).seedEvidence(A.T,A.R,old,{key:'ts-a-review-by-presA',body:'{"review":"presA"}'})).artifact;
const bySuspender=(await makeFixtures(admin,P.psusp).seedEvidence(A.T,A.R,old,{key:'ts-a-review-by-psusp',body:'{"review":"psusp"}'})).artifact;
rs.review_registered_by_resumer=await refusal(()=>resume('presA','A',{review:byResumer,v:vA2,key:'ts-r-1'}));
rs.review_registered_by_suspender=await refusal(()=>resume('presA','A',{review:bySuspender,v:vA2,key:'ts-r-1'}));
// S1: a review registered before the suspension, and a review that is also one of its own reconciliations (pre-fix: accepted)
await settle();rf.s1_review_older_than_suspension=await probe(w,tx=>tx`SELECT * FROM api.resume_tenant(${S('presA')},${A.T}::uuid,${live()},${oldReviewA}::uuid,${[fx.A.recon1]}::uuid[],${vA2}::bigint,'ts-r-s1a')`);
await settle();rf.s1_review_is_a_reconciliation=await probe(w,tx=>tx`SELECT * FROM api.resume_tenant(${S('presA')},${A.T}::uuid,${live()},${fx.A.review}::uuid,${[fx.A.review,fx.A.recon1]}::uuid[],${vA2}::bigint,'ts-r-s1b')`);
rs.still_suspended=`${await state('A')}:${(await ver('A'))===vA2}`;
await settle();
const tA2=live();
const reconDesc=[fx.A.recon1,fx.A.recon2].sort().reverse();           // given in descending order (C3)
rs.resume_independent=shape((await resume('presA','A',{at:tA2,recon:reconDesc,v:vA2,key:'ts-r-1'}))[0]);
const [evA2]=await admin`SELECT * FROM sas.tenant_lifecycle WHERE tenant_id=${A.T} AND seq=2`;
rs.event={kind:evA2.kind,basis:evA2.basis,resume_basis_kind:evA2.resume_basis_kind,resume_basis_is_current_term:evA2.resume_basis_ref===TERM_A1,
  review_recorded:evA2.review_id===fx.A.review,reconciliations:evA2.reconciliation_ids.length,actor_is_presA:evA2.actor_id===P.presA,version_next:Number(evA2.tenant_version)===vA2+1};
rs.projection=await state('A');
rs.history_state=(await admin`SELECT sas.tenant_lifecycle_state(${A.T}::uuid,${tA1}::timestamptz-interval '1 second') a, sas.tenant_lifecycle_state(${A.T}::uuid,${tA1}::timestamptz) b,
  sas.tenant_lifecycle_state(${A.T}::uuid,${tA2}::timestamptz-interval '1 millisecond') c, sas.tenant_lifecycle_state(${A.T}::uuid,clock_timestamp()) d`).map(r=>[r.a,r.b,r.c,r.d].join(','))[0];
rs.access={A_s1_terminal:await acc('s1','A'),A_s2_reversible:await acc('s2','A')};
rs.revocation_row_kept=(await admin`SELECT count(*)::int c FROM sas.support_revocation WHERE tenant_id=${A.T} AND support_grant_id=${fx.A.g.term}`)[0].c;
rs.replay=shape((await resume('presA','A',{at:tA2,recon:reconDesc,v:vA2,key:'ts-r-1'}))[0]);
rs.same_key_other_reconciliations=await refusal(()=>resume('presA','A',{at:tA2,recon:[fx.A.recon1],v:vA2,key:'ts-r-1'}));
// C3: the same reconciliation set in another order is the same command (a replay), not a different payload
rf.c3_replay_reordered_reconciliations=await outcome(()=>resume('presA','A',{at:tA2,recon:[...reconDesc].reverse(),v:vA2,key:'ts-r-1'}));
rf.c3_stored_set_sorted=(await admin`SELECT reconciliation_ids=(SELECT array_agg(x ORDER BY x) FROM unnest(reconciliation_ids) x) ok FROM sas.tenant_lifecycle WHERE tenant_id=${A.T} AND seq=2`)[0].ok;
rs.resume_active=await refusal(()=>resume('presA','A',{v:vA2+1,key:'ts-r-2'}));
rs.owner_acts_again=await refusal(()=>grantSupport('A','s6','ts-g-after'));
// OWNED tenant B: the current certified portfolio membership is re-checked
let vB2=await ver('B');
rs.owned_grant_for_other_tenant=await refusal(()=>resume('presA','B',{v:vB2,key:'ts-r-b'}));
fx.B.review=await freshReview('B','ts-b-review-r1');
rs.resume_owned=shape((await resume('presB','B',{v:vB2,key:'ts-r-b'}))[0]);
const [evB2]=await admin`SELECT * FROM sas.tenant_lifecycle WHERE tenant_id=${B.T} AND seq=2`;
rs.owned_basis=`${evB2.resume_basis_kind}:${evB2.resume_basis_ref===MEMBERSHIP}`;
rs.owned_access={B_s3_reversible:await acc('s3','B'),B_s4_legacy:await acc('s4','B')};
// C2: a tenant-administrator decision backs one lifecycle event. Forge a second SUSPEND of the now ACTIVE B on the owner's earlier decision.
rf.c2_decision_reused_by_forged_event=await probe(admin,tx=>tx`INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,basis,tenant_class,effective_at,observed_at,reason,policy_version_id,branch,actor_id,authority_decision_id,tenant_version,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),${B.T},3,'SUSPEND','TENANT_ADMINISTRATOR','OWNED_EMPIRE',now(),now(),'forged',${fx.B.policy},'TENANT',${P.owner},${evB1.authority_decision_id},t.version+1,'ts-forged-c2',${'0'.repeat(64)}
    FROM sas.tenant t WHERE t.id=${B.T}`);
// a TERMINAL grant of B (s7), so a tenant-administrator suspension revokes one with its authority decision (formerly shown on X; see S3)
await fx.B.H.configure('TERMINAL');await supportGrant('B','s7','term');
await settle();
rs.owned_suspended_again=shape((await tsus('owner','B',{v:await ver('B'),key:'ts-t-3'}))[0]);
rs.owned_terminal_revoked_with_decision=(await admin`SELECT count(*)::int c FROM sas.support_revocation v JOIN sas.tenant_lifecycle l ON l.tenant_id=v.tenant_id AND l.id=v.cause_event_id
  WHERE v.support_grant_id=${fx.B.g.term} AND v.cause='TENANT_SUSPENDED' AND v.authority_decision_id=l.authority_decision_id AND l.seq=3`)[0].c;
vB2=await ver('B');
fx.B.review=await freshReview('B','ts-b-review-r2');
// NON-NATIVE N-3 (disclosed above): end B's portfolio membership inside a transaction that is rolled back, then resume as the app role.
await assert.rejects(admin.begin(async tx=>{
  await tx`SET LOCAL session_replication_role = replica`;
  await tx`UPDATE sas.owned_portfolio_membership SET effective_to=now()-interval '1 minute' WHERE id=${MEMBERSHIP}`;
  await tx`SET LOCAL session_replication_role = origin`;
  await tx`SET LOCAL ROLE c10_app_writer`;
  await settle();rs.owned_membership_ended=await refusal(()=>tx.savepoint(sp=>sp`SELECT * FROM api.resume_tenant(${S('presB')},${B.T}::uuid,${live()},${fx.B.review}::uuid,${[fx.B.recon1]}::uuid[],${vB2}::bigint,'ts-r-b2')`));
  throw ROLLBACK;}),e=>e===ROLLBACK);
results.resume=rs;

// ==================================================== concurrency: exclusive barrier FIRST (tenant A) ====================================================
const cc={};
const waitBlocked=async()=>{for(let i=0;i<600;i++){
  const [{c}]=await mon`SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory'`;
  if(c>0)return true;await sleep(25);} return false;};
const codeOf=async id=>(await admin`SELECT reason_code FROM sas.support_access_audit WHERE id=${id}`)[0].reason_code;
{ // reader first: a support reader holds the shared barrier of A; the suspension must wait for it, then win.
  let release;const gate=new Promise(r=>{release=r;});let readerIn;const inside=new Promise(r=>{readerIn=r;});
  const reader=w2.begin(async tx=>{const [a]=await tx`SELECT * FROM api.support_access(${S('s2')},${A.T}::uuid,${A.R}::uuid,'diagnose')`;readerIn();await gate;
    const [b]=await tx`SELECT * FROM api.support_access(${S('s2')},${A.T}::uuid,${A.R}::uuid,'diagnose')`;return [a.audit_id,b.audit_id];});
  await inside;await settle();
  const writer=psus('psusp','A',{reason:'race',v:await ver('A'),at:await settle().then(live),key:'ts-conc-1'}).execute();   // postgres.js queries are lazy: start it now
  cc.reader_first_writer_waited=await waitBlocked();
  release();
  const ids=await reader;cc.reader_first_reader_saw=[await codeOf(ids[0]),await codeOf(ids[1])];
  cc.reader_first_writer=(await writer)[0].state;
  cc.reader_first_after=await acc('s2','A');
}
// S1: the review of A's first resume, used again to lift this later suspension (pre-fix: accepted)
{await settle();const v=await ver('A');
await settle();rf.s1_review_already_used=await probe(w,tx=>tx`SELECT * FROM api.resume_tenant(${S('presA')},${A.T}::uuid,${live()},${reviewA1}::uuid,${[fx.A.recon2]}::uuid[],${v}::bigint,'ts-r-s1c')`);}
fx.A.review=await freshReview('A','ts-a-review-r2');
{ // writer first: an open ResumeTenant holds the exclusive barrier; a reader started meanwhile waits and then sees the committed resume.
  let release;const gate=new Promise(r=>{release=r;});let resumed;const done=new Promise(r=>{resumed=r;});
  await settle();
  const v=await ver('A');
  await settle();const writer=w.begin(async tx=>{const [r]=await tx`SELECT * FROM api.resume_tenant(${S('presA')},${A.T}::uuid,${live()},${fx.A.review}::uuid,${[fx.A.recon2]}::uuid[],${v}::bigint,'ts-conc-2')`;
    resumed();await gate;return r.state;});
  await done;
  const reader=acc('s2','A',w2);
  cc.writer_first_reader_waited=await waitBlocked();
  release();
  cc.writer_first_writer=await writer;
  cc.writer_first_reader_saw=await reader;
}
results.concurrency=cc;

// ====================================================== verified subject first (040), READ COMMITTED ======================================================
const vs={};
const pinnedKey=async call=>refusal(()=>admin.begin(async tx=>{
  await tx`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES ('https://issuer.invalid','ts045','k1','ES256',
    decode('6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296','hex'),decode('4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5','hex'))`;
  await tx`SET LOCAL ROLE c10_app_writer`;await call(tx);}));
await settle();vs.tenant_suspend=await pinnedKey(tx=>tx`SELECT * FROM api.suspend_tenant(${S('owner')},${A.T}::uuid,${A.R}::uuid,'x',${live()},${fx.A.policy}::uuid,NULL::bigint,'ts-u-1')`);
await settle();vs.platform_suspend=await pinnedKey(tx=>tx`SELECT * FROM api.platform_suspend_tenant(${S('psusp')},${A.T}::uuid,'x',${live()},${fx.A.policy}::uuid,NULL::bigint,'ts-u-1')`);
await settle();vs.resume=await pinnedKey(tx=>tx`SELECT * FROM api.resume_tenant(${S('presB')},${B.T}::uuid,${live()},${fx.B.review}::uuid,${[fx.B.recon1]}::uuid[],${vB2}::bigint,'ts-u-1')`);
vs.keys_left=(await admin`SELECT count(*)::int c FROM iam.subject_trust_key`)[0].c;
results.verified_subject=vs;
await settle();results.read_committed={platform_suspend_repeatable_read:await refusal(()=>w.begin('isolation level repeatable read',tx=>tx`SELECT * FROM api.platform_suspend_tenant(${S('psusp')},${A.T}::uuid,'x',${live()},${fx.A.policy}::uuid,NULL::bigint,'ts-rr')`)),
  tenant_suspend_serializable:await refusal(()=>w.begin('isolation level serializable',tx=>tx`SELECT * FROM api.suspend_tenant(${S('owner')},${A.T}::uuid,${A.R}::uuid,'x',${live()},${fx.A.policy}::uuid,NULL::bigint,'ts-rr')`))};

// ===================================== dead M039 marker (provisioner role reshaped): the platform branch fails closed =====================================
const md={};
await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
try{
  md.live_marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null?'dead':'live';
  md.resume_owned=await refusal(()=>resume('presB','B',{v:vB2,key:'ts-d-1'}));
  md.platform_suspend_independent=await refusal(()=>psus('psusp','A',{key:'ts-d-1'}));
  await settle();md.tenant_branch_unaffected=await refusal(()=>w.begin(async tx=>{const [r]=await tx`SELECT * FROM api.suspend_tenant(${S('owner')},${A.T}::uuid,${A.R}::uuid,'x',${live()},${fx.A.policy}::uuid,NULL::bigint,'ts-d-1')`;
    if(r.state!=='SUSPENDED')throw new Error('not suspended');throw ROLLBACK;})).then(r=>r==='undefined'||r==='rollback'?'SUSPENDED_THEN_ROLLED_BACK':r);
} finally { await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN'); }
md.live_again=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m!==null;
md.A_after=await state('A');
results.marker_death=md;

// =================== class-unresolved X: a tenant-administrator suspension is HELD (review fix S3: it could never be resumed) ===================
const ux={};
await settle();rf.s3_tenant_admin_suspend_of_unclassified=await probe(w,tx=>tx`SELECT * FROM api.suspend_tenant(${S('owner')},${X.T}::uuid,${X.R}::uuid,'x',${live()},${fx.X.policy}::uuid,${vX}::bigint,'ts-x-1')`);
ux.tenant_admin_suspend=rf.s3_tenant_admin_suspend_of_unclassified;
ux.nothing_written=`${await state('X')}:${await events('X')}:${await revocations('X')}`;
results.unresolved_class=ux;

// ========================= a tenant SUSPENDED without history (the shape of a tenant suspended before 045): no admitted resolution path =========================
const nh={};
const L={T:uuid(),R:uuid()};
// C1: a tenant row is never created SUSPENDED (pre-fix: accepted natively)
rf.c1_tenant_created_suspended=await probe(admin,tx=>tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${uuid()},1,now(),now(),'Synthetic created suspended',${PLAN},'SUSPENDED',${'setup-ts-c1-'+run},${P.maker},${'5'.repeat(64)})`);
await admin.begin(async tx=>{                                            // NON-NATIVE N-4 (disclosed above): replica, the pre-045 shape
  await tx`SET LOCAL session_replication_role = replica`;
  await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${L.T},1,now()-interval '3 days',now()-interval '3 days','Synthetic legacy suspended',${PLAN},'SUSPENDED',${'setup-ts-l-'+run},${P.maker},${'3'.repeat(64)})`;
  await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${L.R},${L.T},'TENANT',now()-interval '3 days')`;
});
await platformGrant(admin,root,{principal:P.presL,capability:'ResumeTenant',tenant:L.T});
const evL=await seedEvidence(L.T,L.R,old,{key:'ts-l-review',body:'{"review":"l"}'});
await settle();nh.resume_writer=await refusal(()=>w`SELECT * FROM api.resume_tenant(${S('presL')},${L.T}::uuid,${live()},${evL.artifact}::uuid,${[evL.artifact]}::uuid[],1::bigint,'ts-l-1')`);
nh.forged_resume_event=await refusal(()=>admin`INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,effective_at,observed_at,review_id,reconciliation_ids,resume_basis_kind,resume_basis_ref,
    branch,actor_id,platform_grant_id,root_trust_record_id,tenant_version,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),${L.T},1,'RESUME',now(),now(),${evL.artifact},ARRAY[${evL.artifact}::uuid],'OWNED_MEMBERSHIP',gen_random_uuid(),'PLATFORM',${P.presL},g.id,${root.id},2,'ts-forged-l',${'0'.repeat(64)}
    FROM sas.platform_authority_grant g WHERE g.principal_id=${P.presL}`);
nh.superuser_flip=await refusal(()=>admin`UPDATE sas.tenant SET state='ACTIVE', version=version+1 WHERE id=${L.T}`);
nh.state=(await admin`SELECT state FROM sas.tenant WHERE id=${L.T}`)[0].state;
results.no_history_suspension=nh;

// =================== lapsed term: a suspended INDEPENDENT tenant whose term lapsed (needs the final 044's platform renewal branch) ===================
const lt={};
lt.A_state=await state('A');
// M056: both HELD at the consumer; the cancellation and the short term are then the disclosed fixtures under the same approvals
const cA1=await subscribe({sub:SA1,tr:'CANCEL',end:END1,ver:1},'ts-sub-a1-cancel');lt.cancel=cA1.held;
await fixtureCutOver(admin,{tenant:A.T,sub:SA1,cut:cA1.start,state:'CANCELLED',review:cA1.ap.review});
const SA2=uuid(),END2=new Date(Math.ceil((Date.now()+9000)/1000)*1000);
const aA2=await subscribe({sub:SA2,tr:'ACTIVATE_FREE',end:END2,ver:0},'ts-sub-a2');lt.short_term=aA2.held;
await fixtureSubscription(admin,{tenant:A.T,scope:A.R,sub:SA2,plan:FREE,start:aA2.start,end:END2,review:aA2.ap.review});
await settle();
lt.suspend=shape((await psus('psusp','A',{reason:'term ending',v:await ver('A'),key:'ts-p-3'}))[0]);
fx.A.review=await freshReview('A','ts-a-review-r3');
lt.own_administrators_cannot_renew=await refusal(()=>tps({sub:SA2,tr:'RENEW_FREE',start:END2,end:new Date(END2.getTime()+30*DAY),ver:1},{review:uuid(),policy:uuid()},'ts-sub-a2-renew'));
while((await dbNow())<=END2)await sleep(250);
lt.term_state_now=(await admin`SELECT sas.subscription_state_at(${A.T}::uuid,${SA2}::uuid,clock_timestamp()) s`)[0].s;
const vLapsed=await ver('A');
lt.resume_after_lapse=await refusal(()=>resume('presA','A',{v:vLapsed,key:'ts-r-lapsed'}));
// 044's platform-owner renewal branch (api.renew_platform_subscription, SUSPENDED tenants only) renews the lapsed term on an independent
// platform review; the tenant stays SUSPENDED until ResumeTenant re-checks the renewed term.
// 044 (cd6ac99) renews only an EXPIRED (ended ACTIVE) term: A's CANCELLED subscription SA1 is refused, so a suspended tenant whose only
// subscription is CANCELLED or SUSPENDED has no resolution path (disclosed residual in the 045 header).
const sa1Ver=Number((await admin`SELECT version FROM sas.platform_subscription WHERE tenant_id=${A.T} AND id=${SA1}`)[0].version);
const oC={sub:SA1,plan:FREE,end:new Date(Date.now()+30*DAY),ver:sa1Ver};
const prDigestC=(await admin`SELECT api._platform_renewal_digest(${A.T}::uuid,${oC.sub}::uuid,${oC.plan}::uuid,${oC.end}::timestamptz,${oC.ver}::bigint)::text d`)[0].d;
const reviewC=await review('RenewPlatformSubscription',prDigestC,'renewRev');
lt.cancelled_state_now=(await admin`SELECT sas.subscription_state_at(${A.T}::uuid,${SA1}::uuid,clock_timestamp()) s`)[0].s;
lt.platform_renewal_of_cancelled=await refusal(()=>w`SELECT * FROM api.renew_platform_subscription(${S('renewer')},${A.T}::uuid,${oC.sub}::uuid,${oC.plan}::uuid,${oC.end}::timestamptz,${oC.ver}::bigint,
  ${reviewC}::uuid,'ts-renew-a1')`);
const sa2Ver=Number((await admin`SELECT version FROM sas.platform_subscription WHERE tenant_id=${A.T} AND id=${SA2}`)[0].version);
const oR={sub:SA2,plan:FREE,end:new Date(Date.now()+30*DAY),ver:sa2Ver};
const prDigest=(await admin`SELECT api._platform_renewal_digest(${A.T}::uuid,${oR.sub}::uuid,${oR.plan}::uuid,${oR.end}::timestamptz,${oR.ver}::bigint)::text d`)[0].d;
const renewed=(await w`SELECT * FROM api.renew_platform_subscription(${S('renewer')},${A.T}::uuid,${oR.sub}::uuid,${oR.plan}::uuid,${oR.end}::timestamptz,${oR.ver}::bigint,
  ${await review('RenewPlatformSubscription',prDigest,'renewRev')}::uuid,'ts-renew-a2')`)[0];
lt.platform_renewal={state:renewed.state,renewal_kind:renewed.renewal_kind,effects:renewed.effect_refs.length,replayed:renewed.replayed};
lt.tenant_still_suspended=await state('A');
await settle();
const vRenewed=await ver('A');
lt.resume_after_platform_renewal=shape((await resume('presA','A',{v:vRenewed,recon:[fx.A.recon2],key:'ts-r-renewed'}))[0]);
const [evRenewed]=await admin`SELECT * FROM sas.tenant_lifecycle WHERE tenant_id=${A.T} ORDER BY seq DESC LIMIT 1`;
lt.resume_basis_is_renewed_term=evRenewed.resume_basis_kind==='SUBSCRIPTION_TERM'&&evRenewed.resume_basis_ref===renewed.effect_refs[0];
lt.A_final=`${await state('A')}:${await events('A')}`;
results.lapsed_term=lt;

// ============ review fix S2: ResumeTenant and 044's platform renewal serialise on 'sas.platform_subscription:<tenant>' (two sessions) ============
// The blocked session's wait event, or NOT_BLOCKED once it finished (or after 10 s) without waiting on a lock.
const waitLock=async p=>{let done=false;p.then(()=>{done=true;},()=>{done=true;});
  for(let i=0;i<400&&!done;i++){const r=await mon`SELECT wait_event FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' LIMIT 1`;
    if(r.length)return r[0].wait_event;await sleep(25);} return 'NOT_BLOCKED';};
const renewPrep=async days=>{
  const sv=Number((await admin`SELECT version FROM sas.platform_subscription WHERE tenant_id=${A.T} AND id=${SA2}`)[0].version);
  const o={sub:SA2,plan:FREE,end:new Date(Date.now()+days*DAY),ver:sv};
  const d=(await admin`SELECT api._platform_renewal_digest(${A.T}::uuid,${o.sub}::uuid,${o.plan}::uuid,${o.end}::timestamptz,${o.ver}::bigint)::text d`)[0].d;
  return {o,rv:await review('RenewPlatformSubscription',d,'renewRev')};};
const renewCall=(c,{o,rv},key)=>c`SELECT * FROM api.renew_platform_subscription(${S('renewer')},${A.T}::uuid,${o.sub}::uuid,${o.plan}::uuid,${o.end}::timestamptz,${o.ver}::bigint,${rv}::uuid,${key})`;
const s2={};
{ // renewal first: an open renewal of suspended A holds the subscription lock; a resume started meanwhile waits, then re-checks the renewed term
  await settle();
  s2.suspend_1=(await psus('psusp','A',{reason:'race 1',v:await ver('A'),key:'ts-p-s2a'}))[0].state;
  const rv=await freshReview('A','ts-a-review-s2a');const ren=await renewPrep(60);
  let release;const gate=new Promise(r=>{release=r;});let inside;const entered=new Promise(r=>{inside=r;});
  const renewal=w.begin(async tx=>{const [r]=await renewCall(tx,ren,'ts-renew-s2a');inside();await gate;return r;});
  await entered;
  const v=await ver('A');
  const order=[];
  const res=resume('presA','A',{review:rv,recon:[fx.A.recon1],v,at:await settle().then(live),key:'ts-r-s2a'}).execute();
  res.then(()=>order.push('resume'),()=>order.push('resume'));renewal.then(()=>order.push('renewal'),()=>order.push('renewal'));
  s2.renewal_first_resume_wait=await waitLock(res);
  release();
  const r=await renewal;
  s2.renewal_first_renewal=`${r.renewal_kind}:${r.state}`;
  s2.renewal_first_resume=(await res)[0].state;
  s2.renewal_first_completion_order=order.join(',');     // the resume completes only after the renewal committed
}
{ // resume first: an open resume holds the subscription lock; a renewal started meanwhile waits and then finds the tenant ACTIVE (HELD)
  await settle();
  s2.suspend_2=(await psus('psusp','A',{reason:'race 2',v:await ver('A'),key:'ts-p-s2b'}))[0].state;
  const rv=await freshReview('A','ts-a-review-s2b');const ren=await renewPrep(90);
  const v=await ver('A');
  let release;const gate=new Promise(r=>{release=r;});let inside;const entered=new Promise(r=>{inside=r;});
  await settle();const resumed=w.begin(async tx=>{const [r]=await tx`SELECT * FROM api.resume_tenant(${S('presA')},${A.T}::uuid,${live()},${rv}::uuid,${[fx.A.recon2]}::uuid[],${v}::bigint,'ts-r-s2b')`;
    inside();await gate;return r.state;});
  await entered;
  const renewal=renewCall(w,ren,'ts-renew-s2b').execute();
  s2.resume_first_renewal_wait=await waitLock(renewal);
  release();
  s2.resume_first_resume=await resumed;
  s2.resume_first_renewal=await refusal(()=>renewal);
}
s2.renewals_recorded=(await admin`SELECT string_agg(idempotency_key,',' ORDER BY idempotency_key) k FROM sas.platform_subscription_renewal WHERE tenant_id=${A.T} AND idempotency_key LIKE 'ts-renew-s2%'`)[0].k;
s2.A_final=`${await state('A')}:${await events('A')}`;
rf.s2=s2;

// ============================================== integrity: projection guard, append-only history, 042 amendments ==============================================
const ig={};
// M1: rewind B's version to re-match its old RESUME@3, then lift the suspension without a new event (database owner, then the definer)
const rewind=asDefiner=>probe(admin,async tx=>{if(asDefiner)await tx`SET LOCAL ROLE c10_definer`;
  await tx`UPDATE sas.tenant SET version=version-2 WHERE id=${B.T}`;
  await tx`UPDATE sas.tenant SET state='ACTIVE', version=version+1 WHERE id=${B.T}`;
  const [r]=await tx`SELECT state FROM sas.tenant WHERE id=${B.T}`;if(r.state==='ACTIVE')throw new Error('LIFTED_WITHOUT_EVENT');});
rf.m1_owner_version_rewind_relift=await rewind(false);
rf.m1_definer_version_rewind_relift=await rewind(true);
rf.m1_owner_version_jump=await probe(admin,tx=>tx`UPDATE sas.tenant SET version=version+5 WHERE id=${X.T}`);
rf.m1_definer_version_rewind=await probe(admin,async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`UPDATE sas.tenant SET version=version-1 WHERE id=${X.T}`;});
rf.m1_B_unchanged=`${await state('B')}:v${await ver('B')}`;
ig.superuser_flip_into_suspended=await refusal(()=>admin`UPDATE sas.tenant SET state='SUSPENDED', version=version+1 WHERE id=${X.T}`);
ig.superuser_flip_out_of_suspended=await refusal(()=>admin`UPDATE sas.tenant SET state='ACTIVE', version=version+1 WHERE id=${B.T}`);
ig.superuser_flip_same_version=await refusal(()=>admin`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${B.T}`);
ig.superuser_suspended_to_closed=await refusal(()=>admin`UPDATE sas.tenant SET state='CLOSED', version=version+1 WHERE id=${B.T}`);
ig.definer_flip=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`UPDATE sas.tenant SET state='SUSPENDED', version=version+1 WHERE id=${X.T}`;}));
ig.definer_other_state=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;
  const r=await tx`UPDATE sas.tenant SET state='CLOSED', version=version+1 WHERE id=${X.T} RETURNING id`;if(r.length===0)throw Object.assign(new Error('no row visible to the definer policy'),{code:'NOROW'});}));
ig.history_update=await refusal(()=>admin`UPDATE sas.tenant_lifecycle SET reason='x' WHERE tenant_id=${A.T}`);
ig.history_delete=await refusal(()=>admin`DELETE FROM sas.tenant_lifecycle WHERE tenant_id=${A.T}`);
ig.history_truncate=await refusal(()=>admin`TRUNCATE sas.tenant_lifecycle`);
ig.forged_tenant_event_without_own_decision=await refusal(()=>admin`INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,basis,effective_at,observed_at,reason,policy_version_id,branch,actor_id,authority_decision_id,tenant_version,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),${X.T},1,'SUSPEND','TENANT_ADMINISTRATOR',now(),now(),'forged',${fx.X.policy},'TENANT',${P.staff},
         (SELECT d.id FROM iam.scope_decision d WHERE d.tenant_id=${X.T} LIMIT 1),t.version+1,'ts-forged',${'0'.repeat(64)} FROM sas.tenant t WHERE t.id=${X.T}`);
ig.forged_platform_event_wrong_capability=await refusal(()=>admin`INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,basis,tenant_class,effective_at,observed_at,reason,policy_version_id,branch,actor_id,platform_grant_id,root_trust_record_id,tenant_version,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),${X.T},1,'SUSPEND','COMMERCIAL','INDEPENDENT',now(),now(),'forged',${fx.X.policy},'PLATFORM',${P.presX},
         (SELECT id FROM sas.platform_authority_grant WHERE principal_id=${P.presX}),${root.id},t.version+1,'ts-forged',${'0'.repeat(64)} FROM sas.tenant t WHERE t.id=${X.T}`);
ig.forged_commercial_of_owned_class=await refusal(()=>admin`INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,basis,tenant_class,effective_at,observed_at,reason,policy_version_id,branch,actor_id,platform_grant_id,root_trust_record_id,tenant_version,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),${X.T},1,'SUSPEND','COMMERCIAL','OWNED_EMPIRE',now(),now(),'forged',${fx.X.policy},'PLATFORM',${P.psusp},
         (SELECT id FROM sas.platform_authority_grant WHERE principal_id=${P.psusp}),${root.id},t.version+1,'ts-forged',${'0'.repeat(64)} FROM sas.tenant t WHERE t.id=${X.T}`);
const byPresB=(await makeFixtures(admin,P.presB).seedEvidence(B.T,B.R,old,{key:'ts-b-review-by-presB',body:'{"review":"presB"}'})).artifact;
ig.forged_resume_self_reviewed=await refusal(()=>admin`INSERT INTO sas.tenant_lifecycle (id,tenant_id,seq,kind,effective_at,observed_at,review_id,reconciliation_ids,resume_basis_kind,resume_basis_ref,branch,actor_id,platform_grant_id,root_trust_record_id,tenant_version,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),${B.T},4,'RESUME',now(),now(),${byPresB},ARRAY[${fx.B.recon1}::uuid],'OWNED_MEMBERSHIP',${MEMBERSHIP},'PLATFORM',${P.presB},
         (SELECT id FROM sas.platform_authority_grant WHERE principal_id=${P.presB} AND capability_key='ResumeTenant'),${root.id},t.version+1,'ts-forged',${'0'.repeat(64)} FROM sas.tenant t WHERE t.id=${B.T}`);
ig.forged_tenant_suspended_revocation=await refusal(()=>admin`INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,revoked_at)
  SELECT gen_random_uuid(),g.tenant_id,g.id,'TENANT_SUSPENDED',gen_random_uuid(),g.lifecycle_setting_id,${P.psusp},NULL,now() FROM sas.support_grant g WHERE g.id=${fx.X.g.term}`);
ig.tenant_suspended_without_setting=await refusal(()=>admin`INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,cause_event_id,lifecycle_setting_id,actor_id,authority_decision_id,revoked_at)
  SELECT gen_random_uuid(),g.tenant_id,g.id,'TENANT_SUSPENDED',gen_random_uuid(),NULL,${P.psusp},NULL,now() FROM sas.support_grant g WHERE g.id=${fx.X.g.term}`);
ig.consent_withdrawn_without_decision=await refusal(()=>admin`INSERT INTO sas.support_revocation (id,tenant_id,support_grant_id,cause,reason,actor_id,authority_decision_id,revoked_at,idempotency_key,payload_hash)
  SELECT gen_random_uuid(),g.tenant_id,g.id,'CONSENT_WITHDRAWN','x',${P.owner},NULL,now(),'ts-forged',${'0'.repeat(64)} FROM sas.support_grant g WHERE g.id=${fx.X.g.term}`);
ig.tenant_cause_through_site_helper=await refusal(()=>admin`SELECT api._revoke_site_support(${X.T}::uuid,${uuid()}::uuid,'TENANT_SUSPENDED',${uuid()}::uuid,${P.psusp}::uuid,NULL,now())`);
ig.histories={A:await events('A'),B:await events('B'),X:await events('X')};
ig.revocations={A:await revocations('A'),B:await revocations('B'),X:await revocations('X')};
ig.memberships_untouched=(await admin`SELECT bool_and(state='ACTIVE') ok FROM iam.membership WHERE tenant_id IN (${A.T},${B.T},${X.T})`)[0].ok;
// every PLAN entitlement of A is the effect of a 044 subscription transition or platform renewal (045 writes none)
ig.plan_entitlements_only_from_044=(await admin`SELECT bool_and(EXISTS (SELECT FROM sas.subscription_transition t WHERE t.tenant_id=e.tenant_id AND t.effect_refs @> jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',e.id::text)))
  OR EXISTS (SELECT FROM sas.platform_subscription_renewal r WHERE r.tenant_id=e.tenant_id AND r.effect_refs @> jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',e.id::text)))) ok
  FROM sas.entitlement e WHERE e.tenant_id=${A.T} AND e.entitlement_source='PLAN'`)[0].ok;
// M056: the PLAN entitlements no recorded transition or renewal produced are exactly the disclosed fixtures (above)
ig.plan_entitlements_not_from_044_are_m056_fixtures=(await admin`SELECT bool_and(e.reason='fixture: TransitionPlatformSubscription HELD (M056)') ok
  FROM sas.entitlement e WHERE e.tenant_id=${A.T} AND e.entitlement_source='PLAN'
   AND NOT EXISTS (SELECT FROM sas.subscription_transition t WHERE t.tenant_id=e.tenant_id AND t.effect_refs @> jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',e.id::text)))
   AND NOT EXISTS (SELECT FROM sas.platform_subscription_renewal r WHERE r.tenant_id=e.tenant_id AND r.effect_refs @> jsonb_build_array(jsonb_build_object('kind','sas.entitlement','id',e.id::text)))`)[0].ok;
ig.other_tenant_untouched=`${await state('X')}:${await acc('s5','X')}`;
results.integrity=ig;
results.review_fixes=rf;

// ============================== plain: an unarmed database (Protected DEV shape): no root, then an OPERATIONAL root ==============================
const pl={};
pl.no_live_marker=(await plain`SELECT foundation.live_synthetic_marker() m`)[0].m===null;
const PT=uuid(),PLAN_P=uuid();
await seedPlan(plain,{psusp:P.psusp,staff:P.staff,maker:P.maker},PLAN_P);
await plain`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
  VALUES (${PT},1,now()-interval '3 days',now()-interval '3 days','Synthetic plain tenant',${PLAN_P},'ACTIVE',${'setup-ts-p-'+run},${P.maker},${'4'.repeat(64)})`;
const plainSuspend=who=>wPlain`SELECT * FROM api.platform_suspend_tenant(${S(who)},${uuid()}::uuid,'x',${live()},${uuid()}::uuid,NULL::bigint,'ts-o-1')`;
pl.no_root=await refusal(()=>plainSuspend('psusp'));
const opRoot=await ceremonyRoot(plain);                                     // an OPERATIONAL root: the database has no live marker
pl.root_classification=opRoot.marker===null?'OPERATIONAL':String(opRoot.marker);
await plain`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${P.psusp},'SuspendTenant','PLATFORM',NULL,now()-interval '1 hour',now()+interval '1 day','ACTIVE',${'c'.repeat(64)},${opRoot.id})`;
await plain`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${P.psusp},'ResumeTenant','TENANT',${PT},now()-interval '1 hour',now()+interval '1 day','ACTIVE',${'c'.repeat(64)},${opRoot.id})`;
pl.operational_grants_classified=(await plain`SELECT string_agg(coalesce(c.isolation_marker_id::text,'OPERATIONAL'),',') s FROM sas.platform_authority_grant g
  JOIN sas.trust_isolation_class c ON c.record_id=g.id WHERE g.principal_id=${P.psusp}`)[0].s;
pl.operational_root_platform_suspend=await refusal(()=>plainSuspend('psusp'));
pl.operational_root_no_grant=await refusal(()=>plainSuspend('staff'));
pl.operational_tenant_grant_resume=await refusal(()=>wPlain`SELECT * FROM api.resume_tenant(${S('psusp')},${PT}::uuid,${live()},${uuid()}::uuid,${[uuid()]}::uuid[],1::bigint,'ts-o-2')`);
pl.lifecycle_rows=(await plain`SELECT count(*)::int n FROM sas.tenant_lifecycle`)[0].n;
results.plain=pl;
assert.deepEqual(results,EXPECTED);
console.log(JSON.stringify(results));
} finally {
  await w.end();await w2.end();await wPlain.end();await mon.end();
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await plain.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();await plain.end();
}
