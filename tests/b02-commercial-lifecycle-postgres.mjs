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
// SYNTHETIC principals, tenants and evidence in throwaway databases. Usage:
//   node tests/b02-commercial-lifecycle-postgres.mjs local <unix-socket-dir> <armed-database> <plain-database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,decideFor,seedGenesisRoute,DAY} from './lib-settings-flow.mjs';
import {syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';

const [mode,socketDir,database,plainDatabase]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database||!plainDatabase)throw new Error('usage: local <socket-dir> <armed-database> <plain-database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const plain=postgres({host:socketDir,user:'postgres',database:plainDatabase,max:2,onnotice:()=>{}});
const ACTION='TransitionPlatformSubscription';
const NAMES=['maker','req','sign','rev1','rev2','owner','publisher','adopter','buyer','outsider','laneOp2','provRev2',
  'planPub','planRev','laneOp','laneRev','prov','provRev','invoicer','settler'];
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
const LANES=['OWNED_OPERATION','INDEPENDENT_ONBOARDING','COMMERCIAL_BILLING','PUBLIC_CHANNEL','PROVIDER','PAID_INFRA','IMG_BRIDGE'];
const lanesOn=async(db=admin)=>Object.fromEntries(await Promise.all(LANES.map(async l=>[l,(await db`SELECT sas.activation_lane_active(${l},clock_timestamp()) a`)[0].a])));
const census=async db=>(await db`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname<>'api'`)[0].n;
const results={};
// The pinned receipt (observed on c43pg, PostgreSQL image sha256:1eff563f..., then fixed here): every branch and refusal, exact SQLSTATE and text.
const EXPECTED={
  "plain":{"no_live_marker": true, "lane_producer": "55000:TransitionActivationLane has no admitted executable producer", "lanes_on": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": false, "COMMERCIAL_BILLING": false, "PUBLIC_CHANNEL": false, "PROVIDER": false, "PAID_INFRA": false, "IMG_BRIDGE": false}, "superuser_lane_insert": "55000:TransitionActivationLane has no admitted executable producer", "superuser_independent_class": "55000:qualified native class writer unavailable for this class", "publish_without_platform_grant": "42501:platform_authority_not_current", "lane_rows": 0, "security_definer_outside_api": 3},
  "lanes":{"before": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": false, "COMMERCIAL_BILLING": false, "PUBLIC_CHANNEL": false, "PROVIDER": false, "PAID_INFRA": false, "IMG_BRIDGE": false}, "no_producer_for_lane": "55000:HELD: no synthetic producer for this lane", "invalid_state": "23514:lane_request_invalid", "no_platform_grant": "42501:platform_authority_not_current", "review_of_other_request": "42501:lane_review_not_independent_synthetic_approval", "self_review": "42501:lane_review_not_independent_synthetic_approval", "reviewer_without_grant": "42501:platform_authority_not_current", "on": {"lane": "INDEPENDENT_ONBOARDING", "state": "ACTIVE", "revision": "1", "replayed": false}, "replay": true, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "review_reused_new_key": "23505:lane_review_already_consumed", "other_actor_same_key": "23505:idempotency_key_reused_by_another_actor", "operator_without_grant": "42501:platform_authority_not_current", "after_on": true, "superuser_insert_still_held": "55000:TransitionActivationLane has no admitted executable producer", "app_role_insert": "42501:permission denied for schema sas", "lane_row_update": "23514:activation_policy_version identity is immutable"},
  "provision":{"lane_off": "55000:HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE", "no_grant": "42501:platform_authority_not_current", "review_of_other_request": "42501:provisioning_review_not_independent_approval_of_this_request", "self_review": "42501:provisioning_review_not_independent_approval_of_this_request", "positive": {"tenant_class": "INDEPENDENT", "replayed": false}, "replay": true, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "review_reused_new_key": "23505:provisioning_review_already_consumed", "already_classified": "23514:tenant_already_classified", "consent_from_other_tenant": "23503:evidence_reference_not_in_tenant", "class_now": "INDEPENDENT", "superuser_independent_class": "55000:qualified native class writer unavailable for this class", "class_row_update": "23514:tenant_class_history identity is immutable"},
  "plans":{"free_no_payable": {"state": "PUBLISHED_CANDIDATE", "replayed": false}, "replay": true, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "review_reused_new_key": "23505:plan_review_already_consumed", "free_zero_informational": "PUBLISHED_CANDIDATE", "free_not_configured": "PUBLISHED_CANDIDATE", "paid_candidate": "PUBLISHED_CANDIDATE", "free_nonzero_price": "23514:plan_price_floor", "paid_zero_price": "23514:plan_price_floor", "paid_with_free_statement": "23514:free_statement_only_on_free_plan", "unknown_free_statement": "23514:plan_request_invalid", "held_capability": "55000:HELD: held capability cannot be published in a plan", "review_of_other_request": "42501:plan_review_not_independent_approval_of_this_request", "self_review": "42501:plan_review_not_independent_approval_of_this_request", "no_grant": "42501:platform_authority_not_current", "published_plan_update": "55000:published plan version is immutable", "unpublished_fixture_plan_update": "ALLOWED", "free_statement_by_version": {"free-a/1": "NO_PAYABLE", "free-n/1": "UNSET", "free-z/1": "ZERO_INFORMATIONAL", "paid-std/1": "UNSET"}},
  "subscription":{"eligible_before": false, "unclassified_tenant": "55000:HELD: platform subscription requires a current INDEPENDENT tenant class", "no_grant": "42501:authority held", "paid_plan_on_free_transition": "23514:free_transition_requires_zero_price_plan", "invalid_interval": "23514:subscription_request_invalid", "unknown_transition": "23514:subscription_request_invalid", "activate_paid_lane_off": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "renew_paid_without_commercial_review": "23514:subscription_request_invalid", "schedule_plan_change": "55000:HELD: no selected executor applies a future-effective plan change (B-14)", "unapproved": "42501:review_not_an_approval_of_this_effect", "approval_of_other_transition": "42501:review_not_an_approval_of_this_effect", "policy_mismatch": "23514:review_policy_version_mismatch", "activate": {"state": "ACTIVE", "effects": 3, "replayed": false}, "replay": {"state": "ACTIVE", "effects": 3, "replayed": true}, "key_reused_other_payload": "23505:idempotency_key_reused_with_different_payload", "stale_version": "40001:stale_expected_version", "approval_reused_directly": "23505:duplicate key value violates unique constraint \"effect_enforcement_tenant_id_scope_id_action_key_effect_dig_key\"", "eligible_after_activate": {"alpha": true, "beta": true, "uncovered": false}, "plan_entitlements": 2, "self_approval": "C1E01:enforcement_held:APPROVAL_INVALID", "suspend": {"state": "SUSPENDED", "effects": 1, "replayed": false}, "eligible_after_suspend": false, "resume": {"state": "ACTIVE", "effects": 3, "replayed": false}, "eligible_after_resume": true, "propose_paid": {"state": "ACTIVE", "effects": 1, "replayed": false}, "eligible_after_proposal": true, "cancel": {"state": "CANCELLED", "effects": 1, "replayed": false}, "eligible_after_cancel": false, "state_now": "CANCELLED", "term_states": "ACTIVE,SUSPENDED,ACTIVE,CANCELLED,PROPOSED", "superuser_subscription_insert": "55000:qualified native entitlement writer unavailable", "superuser_plan_entitlement": "55000:qualified native entitlement writer unavailable for this source", "superuser_entitlement_rewrite": "55000:qualified native entitlement writer unavailable", "superuser_term_rewrite": "55000:qualified native entitlement writer unavailable", "app_role_term_insert": "42501:permission denied for schema sas"},
  "d04":{"option_a_no_payable": "NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)", "option_b_zero_informational": "55000:HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)", "concurrent_overlapping_subscription": "23P01:conflicting key value violates exclusion constraint \"entitlement_tenant_identity_range_tenant_identity_range1_e_excl\"", "option_b_cancelled": "CANCELLED", "not_configured": "23514:free_statement_not_configured", "not_configured_cancelled": "CANCELLED", "switch_published": "PUBLISHED_CANDIDATE", "switch_existing_subscription_keeps_version": "NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)", "switch_new_subscription": "55000:HELD: zero informational statement needs an issuer binding; no issuer binding writer is admitted (B-8)", "configure_published": "PUBLISHED_CANDIDATE", "unset_version_subscription_still_refused": "23514:free_statement_not_configured", "configured_version_subscription": "NOT_APPLICABLE:FREE plan: no payable, no document (D-04 NO_PAYABLE)", "open_obligations": 0, "paid_proposal_new_subscription": {"state": "PROPOSED", "effects": 1, "replayed": false}, "paid_proposal_access": false, "paid_invoice_lane_off": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "no_grant": "42501:platform_authority_not_current", "unknown_subscription": "23503:subscription_not_found"},
  "settlement":{"lanes_off": {"provider_receipt": "55000:HELD: PROVIDER lane is not ACTIVE (no activated adapter)", "cash_receipt": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "manual_bank_refund": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE", "credit_note": "55000:HELD: COMMERCIAL_BILLING lane is not ACTIVE"}, "refund_without_original": "23514:settlement_request_invalid", "credit_note_with_channel": "23514:settlement_request_invalid", "zero_amount": "23514:settlement_amount_must_be_positive (FREE yields no payable)", "no_grant": "42501:platform_authority_not_current", "billing_direct_insert": {"issuer_binding": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "platform_invoice": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "platform_invoice_line": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "platform_settlement": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)", "issuer_posting_receipt": "55000:HELD: platform billing writer not admitted (commercial gate, issuer binding, FIN/PAY posting)"}},
  "lanes_on":{"COMMERCIAL_BILLING": "ACTIVE", "PROVIDER": "ACTIVE", "lanes": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": true, "COMMERCIAL_BILLING": true, "PUBLIC_CHANNEL": false, "PROVIDER": true, "PAID_INFRA": false, "IMG_BRIDGE": false}, "activate_paid": "55000:HELD: no admitted issuer binding / commercial activation review writer (B-8)", "paid_invoice": "55000:HELD: issuer binding and FIN/PAY posting not admitted (B-8, B-9)", "settlement": {"provider_receipt": "23503:platform_invoice_not_found", "cash_receipt": "23503:platform_invoice_not_found", "manual_bank_refund": "23503:platform_invoice_not_found", "credit_note": "23503:platform_invoice_not_found"}},
  "switch_off":{"disabled": "2", "lane_on": false, "new_onboarding": "55000:HELD: INDEPENDENT_ONBOARDING lane is not ACTIVE", "existing_class": "INDEPENDENT", "existing_tenant_can_still_subscribe": "ACTIVE", "lane_revisions": "COMMERCIAL_BILLING#1=ACTIVE,INDEPENDENT_ONBOARDING#1=ACTIVE,INDEPENDENT_ONBOARDING#2=DISABLED,PROVIDER#1=ACTIVE"},
  "marker_death":{"live_marker": "dead", "lanes": {"OWNED_OPERATION": false, "INDEPENDENT_ONBOARDING": false, "COMMERCIAL_BILLING": false, "PUBLIC_CHANNEL": false, "PROVIDER": false, "PAID_INFRA": false, "IMG_BRIDGE": false}, "lane_producer": "55000:TransitionActivationLane has no admitted executable producer", "publish": "42501:platform_authority_not_current", "live_again": true, "lanes_again": true},
  "security_definer_outside_api":3,
  "api_functions_owned_by_definer":12,
  "app_writer_executable":"issue_platform_invoice,provision_independent_tenant,publish_platform_plan,record_platform_settlement,review_platform_command,transition_activation_lane,transition_platform_subscription",
  "forced_rls":10
};

try {
// ================= plain: an unarmed database (no live isolation marker) =================
const pl={};
pl.no_live_marker=(await plain`SELECT foundation.live_synthetic_marker() m`)[0].m===null;
pl.lane_producer=await refusal(()=>wPlain`SELECT * FROM api.transition_activation_lane(${S('laneOp')},'INDEPENDENT_ONBOARDING','ACTIVE',${uuid()}::uuid,'plain-lane-1')`);
pl.lanes_on=await lanesOn(plain);
pl.superuser_lane_insert=await refusal(()=>plain`INSERT INTO sas.activation_policy_version(id,policy_key,revision,lane_key,state,effective_from,review_id,release_manifest_hash)
  VALUES(${uuid()},'fixture.lane',1,'INDEPENDENT_ONBOARDING','ACTIVE',now(),${uuid()},${'a'.repeat(64)})`);
pl.superuser_independent_class=await refusal(()=>plain`INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
  VALUES (${uuid()},${uuid()},'INDEPENDENT',NULL,now(),NULL,${uuid()},NULL,NULL)`);
pl.publish_without_platform_grant=await refusal(()=>wPlain`SELECT * FROM api.publish_platform_plan(${S('planPub')},'free-plain','1',ARRAY['cap.alpha'],'FREE','0','XTS',${live()},${uuid()}::uuid,'NONE','FIXED_TERM','NO_PAYABLE','plain-pub-1')`);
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
  ['invoicer','IssuePlatformInvoice'],['settler','RecordPlatformSettlement']])await pgrant(k,c);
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
const laneDigest=async(l,s)=>(await admin`SELECT api._lane_request_digest(${l},${s})::text d`)[0].d;
const laneReview=async(l,s,who='laneRev')=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'TransitionActivationLane',${await laneDigest(l,s)},'APPROVE','synthetic lane review')`)[0].review_id;
const lane=(l,s,review,key,who='laneOp')=>w`SELECT * FROM api.transition_activation_lane(${S(who)},${l},${s},${review}::uuid,${key})`;
ln.before=await lanesOn();
ln.no_producer_for_lane=await refusal(()=>lane('OWNED_OPERATION','ACTIVE',uuid(),'lane-x'));
ln.invalid_state=await refusal(()=>lane('INDEPENDENT_ONBOARDING','AUTHORIZED',uuid(),'lane-x'));
ln.no_platform_grant=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',uuid(),'lane-x','outsider'));
const rvOn=await laneReview('INDEPENDENT_ONBOARDING','ACTIVE');
ln.review_of_other_request=await refusal(()=>lane('INDEPENDENT_ONBOARDING','DISABLED',rvOn,'lane-x'));
const rvSelf=await laneReview('INDEPENDENT_ONBOARDING','ACTIVE','laneOp');
ln.self_review=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',rvSelf,'lane-x'));
ln.reviewer_without_grant=await refusal(()=>laneReview('INDEPENDENT_ONBOARDING','ACTIVE','outsider'));
// (Provisioning with the lane still OFF is recorded in `provision` below.)
const consent=await seedEvidence(I.T,I.R,new Date(Date.now()-3600_000),{key:'independent-consent',body:'{"consent":true}'});
const provDigest=async(T,c)=>(await admin`SELECT api._independent_provisioning_digest(${T}::uuid,${c}::uuid)::text d`)[0].d;
const provReview=async(T,c,who='provRev')=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'ProvisionTenant',${await provDigest(T,c)},'APPROVE','synthetic onboarding review')`)[0].review_id;
const provision=(T,review,c,key,who='prov')=>w`SELECT * FROM api.provision_independent_tenant(${S(who)},${T}::uuid,${review}::uuid,${c}::uuid,${key})`;
const pv={};
const rvProv=await provReview(I.T,consent.artifact);
pv.lane_off=await refusal(()=>provision(I.T,rvProv,consent.artifact,'prov-1'));
const on=(await lane('INDEPENDENT_ONBOARDING','ACTIVE',rvOn,'lane-on-1'))[0];
ln.on={lane:on.lane_key,state:on.state,revision:on.revision,replayed:on.replayed};
ln.replay=(await lane('INDEPENDENT_ONBOARDING','ACTIVE',rvOn,'lane-on-1'))[0].replayed;
ln.key_reused_other_payload=await refusal(()=>lane('COMMERCIAL_BILLING','ACTIVE',rvOn,'lane-on-1'));
ln.review_reused_new_key=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',rvOn,'lane-on-2'));
ln.other_actor_same_key=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',rvOn,'lane-on-1','laneOp2'));
ln.operator_without_grant=await refusal(()=>lane('INDEPENDENT_ONBOARDING','ACTIVE',rvOn,'lane-on-3','laneRev'));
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
pv.self_review=await refusal(async()=>{const r=(await w`SELECT review_id FROM api.review_platform_command(${S('prov')},'ProvisionTenant',${await provDigest(I.T,consent.artifact)},'APPROVE','self')`)[0].review_id;return provision(I.T,r,consent.artifact,'prov-1');});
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
const planReview=async(o,who='planRev')=>(await w`SELECT review_id FROM api.review_platform_command(${S(who)},'PublishPlatformPlan',${await planDigest(o)},'APPROVE','synthetic plan review')`)[0].review_id;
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
sb.activate=shape((await tps(I.T,I.R,{...act,start:st1},apAct,'s-1'))[0]);
sb.replay=shape((await tps(I.T,I.R,{...act,start:st1},apAct,'s-1'))[0]);
sb.key_reused_other_payload=await refusal(()=>tps(I.T,I.R,{...act,start:live()},apAct,'s-1'));
sb.stale_version=await refusal(()=>tps(I.T,I.R,{...act,start:live()},apAct,'s-again'));
sb.approval_reused_directly=await refusal(async()=>w`SELECT * FROM api.enforce_effect(${S('buyer')},${I.T}::uuid,${I.R}::uuid,${ACTION},'0','XTS',true,${await digest(I.T,act)},${apAct.requestId}::uuid)`);
sb.eligible_after_activate={alpha:await eligible('cap.alpha'),beta:await eligible('cap.beta'),uncovered:await eligible('cap.gamma')};
sb.plan_entitlements=(await admin`SELECT count(*)::int n FROM sas.entitlement WHERE tenant_id=${I.T} AND entitlement_source='PLAN'`)[0].n;
// self approval: the executing buyer is one of the approvers
const sus={sub:S1,tr:'SUSPEND',plan:plans.freeA1,end:END,ver:1};
sb.self_approval=await refusal(async()=>tps(I.T,I.R,{...sus,start:live()},await approve(await digest(I.T,sus),{requester:'req',reviewers:['buyer','rev2']}),'s-2'));
const apSus=await approve(await digest(I.T,sus));
sb.suspend=shape((await tps(I.T,I.R,{...sus,start:live()},apSus,'s-2'))[0]);
sb.eligible_after_suspend=await eligible();
const res={sub:S1,tr:'RESUME_FREE',plan:plans.freeA1,end:END,ver:2};
sb.resume=shape((await tps(I.T,I.R,{...res,start:live()},await approve(await digest(I.T,res)),'s-3'))[0]);
sb.eligible_after_resume=await eligible();
const prop={sub:S1,tr:'PROPOSE_PAID',plan:plans.paid,start:new Date(END.getTime()),end:new Date(END.getTime()+30*DAY),ver:3};
sb.propose_paid=shape((await tps(I.T,I.R,prop,await approve(await digest(I.T,prop)),'s-4'))[0]);
sb.eligible_after_proposal=await eligible();
const can={sub:S1,tr:'CANCEL',plan:plans.freeA1,end:END,ver:4};
sb.cancel=shape((await tps(I.T,I.R,{...can,start:live()},await approve(await digest(I.T,can)),'s-5'))[0]);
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
const activate=async(plan,key)=>{const sub=uuid();const o={sub,tr:'ACTIVATE_FREE',plan,end:END,ver:0};const ap=await approve(await digest(I.T,o));
  return {sub,r:shape((await tps(I.T,I.R,{...o,start:live()},ap,key))[0])};};
// One FREE subscription holds a capability at a time (025 exclusion per tenant, scope, capability and source): each fixture ends its own.
const cancel=async({sub},plan,key,ver=1)=>{const o={sub,tr:'CANCEL',plan,end:END,ver};return shape((await tps(I.T,I.R,{...o,start:live()},await approve(await digest(I.T,o)),key))[0]).state;};
d4.option_a_no_payable=await inv(I.T,S1);
const SZ=await activate(plans.freeZ,'d4-z');d4.option_b_zero_informational=await inv(I.T,SZ.sub);
d4.concurrent_overlapping_subscription=await refusal(()=>activate(plans.freeN,'d4-overlap'));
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
d4.paid_proposal_new_subscription=shape((await tps(I.T,I.R,pp,await approve(await digest(I.T,pp)),'d4-paid'))[0]);
d4.paid_proposal_access=await eligible('cap.alpha');
d4.paid_invoice_lane_off=await inv(I.T,SP);
d4.no_grant=await refusal(()=>invoice(I.T,S1,'outsider'));
d4.unknown_subscription=await inv(I.T,uuid());
results.d04=d4;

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
for(const l of ['COMMERCIAL_BILLING','PROVIDER'])lon[l]=(await lane(l,'ACTIVE',await laneReview(l,'ACTIVE'),'lane-'+l+'-on'))[0].state;
lon.lanes=await lanesOn();
lon.activate_paid=await refusal(()=>tps(I.T,I.R,{sub:S1,tr:'ACTIVATE_PAID',plan:plans.paid,start:live(),end:END,ver:5,cr:uuid()},NOAP,'s-x'));
lon.paid_invoice=await inv(I.T,SP);
lon.settlement=await settleAll();
results.lanes_on=lon;

// ================= switch OFF: INDEPENDENT_ONBOARDING DISABLED keeps existing tenants, refuses new onboarding =================
const off={};
off.disabled=(await lane('INDEPENDENT_ONBOARDING','DISABLED',await laneReview('INDEPENDENT_ONBOARDING','DISABLED'),'lane-io-off'))[0].revision;
off.lane_on=(await lanesOn()).INDEPENDENT_ONBOARDING;
const consent2=await seedEvidence(I2.T,I2.R,new Date(Date.now()-3600_000),{key:'i2-consent',body:'{"consent":"i2"}'});
off.new_onboarding=await refusal(async()=>provision(I2.T,await provReview(I2.T,consent2.artifact),consent2.artifact,'prov-i2'));
off.existing_class=(await admin`SELECT sas.current_tenant_class(${I.T}::uuid,clock_timestamp()) c`)[0].c;
const S6=await activate(plans.freeA2,'off-a2');off.existing_tenant_can_still_subscribe=S6.r.state;
off.lane_revisions=(await admin`SELECT string_agg(lane_key||'#'||revision||'='||state,',' ORDER BY lane_key,revision) s FROM sas.activation_policy_version`)[0].s;
results.switch_off=off;

// ================= marker death: a changed provisioner role shape kills the marker; every synthetic lane is OFF and the producer fails closed =================
const md={};
await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
try{
  md.live_marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null?'dead':'live';
  md.lanes=await lanesOn();
  md.lane_producer=await refusal(()=>lane('COMMERCIAL_BILLING','DISABLED',uuid(),'lane-dead'));
  md.publish=await refusal(async()=>publish({key:'free-dead',rev:'1',fs:'NO_PAYABLE',from:live()},uuid(),'pub-dead'));
} finally { await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN'); }
md.live_again=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m!==null;
md.lanes_again=(await lanesOn()).COMMERCIAL_BILLING;
results.marker_death=md;

results.security_definer_outside_api=await census(admin);
results.api_functions_owned_by_definer=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname IN ('review_platform_command','transition_activation_lane','provision_independent_tenant','publish_platform_plan','transition_platform_subscription',
  'issue_platform_invoice','record_platform_settlement','_platform_actor','_lane_request_digest','_independent_provisioning_digest','_plan_request_digest','_subscription_transition_digest')
  AND pg_get_userbyid(p.proowner)='c10_definer'`)[0].n;
results.app_writer_executable=(await admin`SELECT string_agg(p.proname,',' ORDER BY p.proname) s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='api'
  AND p.proname IN ('review_platform_command','transition_activation_lane','provision_independent_tenant','publish_platform_plan','transition_platform_subscription',
  'issue_platform_invoice','record_platform_settlement','_platform_actor','_lane_request_digest','_independent_provisioning_digest','_plan_request_digest','_subscription_transition_digest')
  AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE')`)[0].s;
results.forced_rls=(await admin`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='sas' AND c.relname IN
  ('platform_command_review','synthetic_lane_transition','independent_provisioning','plan_publication','subscription_transition','issuer_binding','platform_invoice',
   'platform_invoice_line','platform_settlement','issuer_posting_receipt') AND c.relrowsecurity AND c.relforcerowsecurity`)[0].n;

assert.deepEqual(results,EXPECTED);
console.log(JSON.stringify(results));
} finally {
  await w.end();await wPlain.end();
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await plain.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();await plain.end();
}
