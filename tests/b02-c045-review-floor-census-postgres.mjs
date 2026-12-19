// C045 (governance/B03.json predecessor_bridge, "Hard floor of independent review", catch_up_part "B02 hard floor"), card #119.
// Test-only census suite. SYNTHETIC ONLY: a throwaway database migrated through 108, synthetic principals, tenant and evidence; nothing here is a
// deployment value or a secret. No migration: it reads the live catalog and drives the real api.* writers.
//
// THE FLOOR (as built through 108; what this suite pins):
//   F1 quorum (041)      every review stage's reviewer count is derived in the database (pol.require_quorum over pol.policy_quorum /
//                        pol.rule_change_quorum; 1..20, never stated by the client, never 0); a stage turns APPROVED only with at least that many
//                        DISTINCT approving reviewers and no rejection (031 pol.require_stage_transition, 044 pol.require_genesis_stage_quorum); a
//                        request turns APPROVED only when every stage is (pol.request_fully_approved in 052 pol.require_request_transition).
//   F2 independence      a review decision is never the requester's (031/036/052 pol.require_ordinary_review, 031 pol.require_genesis_review,
//      (031/036/052)     the 025/035 initial-classification guards; the writers' own refusals in api.cast_review 036/052 and api.review_action 052);
//                        the reviewer holds current ReviewAction authority (036 pol.require_live_actor).
//   F3 adoption          an approval is adopted, consumed or applied only when its request is fully approved: pol.request_fully_approved directly,
//                        a request-state check backed by F1's trigger, or a gateway that does so (api._adopt_request 052, pol.effect_approval_valid /
//                        api._enforce_native_effect 056), or the target table's own BEFORE INSERT trigger; a path with no native basis is HELD
//                        (api._consume_effect_approval raises 55000 unconditionally).
//   F4 R-10 (049)        an independent check or a discrepancy resolution is never the checked worker's own under ANOTHER_PERSON, which is the
//                        default for every tenant and work kind (aud.effective_independence; triggers aud.check_verification_case and
//                        aud.check_discrepancy_resolution).
//   Platform-plane reviews (044-047, 053: sas.platform_command_review, pol.capability_registration_review, sas.resource_policy_*) are reviews too;
//   they are in the census with their own independence basis (reviewer <> actor at consumption, or reviewer <> requester at review).
//
// CENSUS METHOD (fails when a new bypass appears). Everything below is discovered from the catalog, then compared both ways with the pinned maps
// in this file, so an unlisted table, writer or approval reader FAILS until a reviewer classifies it here:
//   CF-01 review surface   every table with a reviewer/approver/adopter/observer column or a foreign key to pol.review_decision /
//                          pol.action_request (71 at 108), each pinned to a class: CORE, RECEIPT, CONSUMER, AUD, PLATFORM, STORAGE (no writer).
//   CF-02 write paths      every function in every schema whose body INSERTs/UPDATEs/DELETEs/MERGEs/TRUNCATEs a surface table (ops.command_receipt
//                          excepted: CF-04 pins its CHECK and adoption trigger) equals the pinned writer map, table for table; STORAGE tables have
//                          no writer at all.
//   CF-03 floor per path   every write path, every function that reads pol.review_decision / pol.action_request or a review table, and every
//                          caller of a review gateway, has a pinned role whose floor is verified in its catalog body: REVIEW (requester refusal +
//                          distinct-reviewer quorum), OPEN (derived quorum), ADOPT (gate named per path), HELD, AUD, PLATFORM_*, TRANSITION,
//                          NO_REVIEW_REF, READ (no DML) or TRIGGER (attached and enabled). Private helpers are not executable by an app role
//                          and every caller of one is itself pinned.
//   CF-04 trigger floor    the floor triggers (the only floor that also binds a direct writer) exist, are enabled, BEFORE ROW on the pinned events,
//                          and their bodies carry the floor predicates; no surface trigger is disabled or replica-only; the floor primitives
//                          (pol.request_fully_approved, pol.quorum_of, pol.require_quorum, aud.effective_independence) keep their bodies.
//   CF-05 privileges       every surface table is owned by postgres; the only non-owner DML is c10_definer's pinned INSERT (UPDATE on the two
//                          state tables, column UPDATE on two sas tables); app roles hold none; no role but postgres is superuser/BYPASSRLS; no
//                          function disables triggers, changes role or alters a table; no rewrite rule or event trigger; SECURITY DEFINER only in
//                          api (plus three pinned trigger functions).
//   CF-06 dynamic SQL      every function with dynamic EXECUTE is pinned and read-only (a dynamic write would hide from CF-02).
// Regex over function bodies is the census instrument: a harmless rewrite of a floor function fails here on purpose, so that a person re-reads
// the floor before the pin moves.
// BEHAVIOUR (representative paths, synthetic data, after the census):
//   CB-01 the requester cannot review their own TYPED request through api.review_action (42501 reviewer_not_independent), although they hold
//         ReviewAction; nothing is written; an independent reviewer can.
//   CB-02 the requester cannot review their own MONETARY request through api.cast_review (23514); an independent reviewer can.
//   CB-03 a direct writer (SET ROLE c10_definer, as any new SECURITY DEFINER function would run) cannot insert the requester's own decision on
//         either request: the 031/036/052 trigger refuses it; the same row by an independent reviewer is admitted (rolled back).
//   CB-04 quorum 2 derived from the policy (the client never states it): one approval leaves the stage PENDING; a direct stage or request flip to
//         APPROVED is refused; the same reviewer cannot vote twice; a second distinct reviewer approves.
//   CB-05 adoption: an owning writer cannot adopt a request with 1 of 2 approvals (request_not_approved); a direct consumption row is refused by
//         the trigger; after the second approval the same writer adopts.
//   CB-06 R-10: the default mode is ANOTHER_PERSON (DEFAULT); AssignIndependentCheck with the worker as observer is refused (42501); another
//         member is admitted.
// FIXTURES. Native wherever a writer exists. NON-NATIVE, disclosed: N-1 grants, memberships and scope decisions inserted by the database owner
// (as every B02 suite); N-2 the e_fixture owning-domain writer of tests/b02-request-lifecycle-postgres.mjs (created AFTER the census, so it is not
// part of it); N-3 the CB-03/04/05 direct writes run inside rolled-back transactions.
// CLI: node tests/b02-c045-review-floor-census-postgres.mjs <socket-dir> <database>  -> one receipt JSON {c045_review_floor_census_postgres, failed, tests}
import {randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,decideFor,DAY} from './lib-settings-flow.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';

const [socketDir,database]=process.argv.slice(2);
if(!socketDir||!database)throw new Error('usage: <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const OUT={};
const test=async(id,f)=>{const obs={},fails=[];const ok=(c,l)=>{if(!c)fails.push(l);};
  try{await f(obs,ok);}catch(e){fails.push('threw: '+(e?.code?e.code+':':'')+(e?.message??e));}
  OUT[id]={status:fails.length?'FAIL':'PASS',observed:obs,...(fails.length?{failed:fails}:{})};};
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const ROLLBACK=new Error('rollback');
// a direct write as c10_definer (the role every SECURITY DEFINER writer runs as), always rolled back
const asDefiner=async f=>{let out;try{await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;out=await f(tx);throw ROLLBACK;});}
  catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};
const asOwner=async f=>{let out;try{await admin.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}
  catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const diff=(found,pinned)=>({unpinned:[...found].filter(x=>!pinned.has(x)).sort(),missing:[...pinned].filter(x=>!found.has(x)).sort()});
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

// ================================================================ pinned census (migrations 001..108) ================================================================
const CORE=['pol.action_request','pol.approval_stage_assignment','pol.review_decision','pol.review_intent_binding','pol.review_intent_consumption','pol.request_transition'];
const CONSUMER=['fin.account_plan','org.locale_policy','pol.effect_enforcement','pol.method_definition_command','pol.policy_version','pol.registered_definition',
  'pol.settings_adoption','pol.typed_definition_command','pro.capability_assignment_event','pro.capability_transition','sas.entitlement','sas.subscription_term_history',
  'sas.subscription_transition','sas.support_lifecycle_setting','sas.tenant_class_history','tre.credit_policy'];
const AUD=['aud.discrepancy_resolution','aud.verification_case'];
const PLATFORM=['pol.capability_registration_review','sas.platform_command_review','sas.resource_degradation_policy','sas.resource_policy_request','sas.resource_policy_review'];
// tables that reference a review but have no writer function at 108 (held producers; B03/B04/B06 later parts): only the database owner can write them
const STORAGE=['fin.asset_book_version','fin.asset_depreciation_slot','fin.asset_source_event_basis','fin.asset_source_member','fin.certified_source_line',
  'fin.consolidation_perimeter','fin.journal','fin.period_allocation_schedule','fin.period_reopen','fin.source_attribution_correction','fin.supplier_claim_recognition_basis',
  'inv.count_adjustment','inv.count_adjustment_line','inv.count_session','inv.fefo_exception','inv.movement_reversal','inv.quality_inspection_review','inv.recall_case',
  'inv.recall_closure_event','inv.recall_disposition_event','inv.recall_scope_revision','mdm.attribute_version','mdm.identity_crosswalk','pay.bank_match_allocation',
  'pay.payroll_payment_reversal','pay.refund_attribution_correction','pol.configuration_assignment_event','pur.noninvoice_credit_basis','pur.purchase_close',
  'pur.supplier_claim_disposition','pur.supplier_credit_note','pur.supplier_qualification','sas.issuer_binding','sas.owned_portfolio_membership',
  'sas.platform_activation_review','sas.platform_settlement','tre.commitment_purchase_basis','tre.commitment_restoration_binding','tre.fund_close','tre.funding_plan',
  'tre.spend_attribution_correction'];
const SURFACE=Object.fromEntries([...CORE.map(t=>[t,'CORE']),['ops.command_receipt','RECEIPT'],...CONSUMER.map(t=>[t,'CONSUMER']),...AUD.map(t=>[t,'AUD']),
  ...PLATFORM.map(t=>[t,'PLATFORM']),...STORAGE.map(t=>[t,'STORAGE'])]);
const REVIEW_TABLES=['pol.review_decision','pol.action_request','sas.platform_command_review','pol.capability_registration_review','sas.resource_policy_review',
  'sas.resource_policy_request','aud.verification_case','aud.discrepancy_resolution','sas.platform_activation_review'];

// every function that writes a surface table (ops.command_receipt excepted), name/argument-count -> tables
const WRITERS={
  'api._adopt_request/10':['pol.action_request','pol.review_intent_consumption'],
  'api._enforce_native_effect/8':['pol.effect_enforcement'],
  'api._open_request/10':['pol.action_request','pol.approval_stage_assignment','pol.review_intent_binding'],
  'api._provision_business/11':['org.locale_policy'],
  'api._publish_locale/12':['org.locale_policy'],
  'api.activate_profile/10':['pro.capability_assignment_event','pro.capability_transition'],
  'api.adopt_settings/5':['pol.settings_adoption'],
  'api.apply_resource_policy/2':['sas.resource_degradation_policy'],
  'api.apply_support_lifecycle/4':['sas.support_lifecycle_setting'],
  'api.assign_independent_check/8':['aud.verification_case'],
  'api.cast_review/5':['pol.action_request','pol.approval_stage_assignment','pol.review_decision'],
  'api.provision_independent_tenant/5':['sas.tenant_class_history'],
  'api.publish_chart_of_accounts/4':['fin.account_plan'],
  'api.publish_credit_policy/4':['tre.credit_policy'],
  'api.publish_settings/11':['pol.policy_version'],
  'api.register_definition/7':['pol.registered_definition'],
  'api.register_method_definition/7':['pol.method_definition_command','pol.registered_definition'],
  'api.register_method_definition/8':['pol.registered_definition','pol.typed_definition_command'],
  'api.renew_platform_subscription/8':['sas.entitlement','sas.subscription_term_history'],
  'api.request_action/10':['pol.action_request','pol.approval_stage_assignment','pol.review_intent_binding'],
  'api.request_method_definition/11':['pol.method_definition_command'],
  'api.request_method_definition/12':['pol.typed_definition_command'],
  'api.request_resource_policy/8':['sas.resource_policy_request'],
  'api.resolve_discrepancy/8':['aud.discrepancy_resolution'],
  'api.retire_pack/6':['pro.capability_assignment_event','pro.capability_transition'],
  'api.review_action/12':['pol.action_request','pol.approval_stage_assignment','pol.review_decision'],
  'api.review_capability_registration/6':['pol.capability_registration_review'],
  'api.review_platform_command/6':['sas.platform_command_review'],
  'api.review_resource_policy/4':['sas.resource_policy_review'],
  'api.transition_capability_assignment/11':['pro.capability_assignment_event','pro.capability_transition'],
  'api.transition_platform_subscription/14':['sas.entitlement','sas.subscription_term_history','sas.subscription_transition'],
  'api.transition_request/7':['pol.action_request','pol.approval_stage_assignment','pol.request_transition'],
  'fin._register_chart_definition/8':['pol.registered_definition'],
};

// floor gates, as regexes over a function body
const G={
  FULLY_APPROVED:/pol\.request_fully_approved\s*\(/,
  STATE_APPROVED:/\b[a-z]+\.state\s*(<>|!=)\s*'APPROVED'/,                 // a request-state check: APPROVED is reachable only through F1's trigger
  SELF_REVIEW:/IF\s+w\.actor_id\s*=\s*r\.requested_by\s+THEN\s+RAISE\s+EXCEPTION/,
  DISTINCT_QUORUM:/count\(DISTINCT\s+d\.reviewer_id\)\s+INTO\s+n\s+FROM\s+pol\.review_decision[\s\S]*?IF\s+n\s*>=\s*s\.required_reviewer_count\s+THEN\s+newstage\s*:=\s*'APPROVED'/,
  DERIVED_QUORUM:/pol\.require_quorum\s*\(/,
  HELD:/RAISE\s+EXCEPTION\s+'HELD:/,
};
const HELD_GATE='api._consume_effect_approval';
// role -> pinned functions; each role's verifier runs against the catalog
const ROLE={
  REVIEW:['api.cast_review/5','api.review_action/12'],
  OPEN_CORE:['api._open_request/10'],
  OPEN:['api.request_action/10','api.request_definition_registration/7','api.request_effect_approval/9','api.request_method_definition/11',
    'api.request_method_definition/12','api.request_policy_publication/10','api.request_support_lifecycle/6','fin._request_chart_definition/12'],
  GATE:['api._adopt_request/10','pol.effect_approval_valid/12','api._enforce_native_effect/8','api._consume_native_effect_approval/9'],
  HELD:['api.activate_profile/10','api.transition_capability_assignment/11','api.post_journal/4'],
  TRANSITION:['api.transition_request/7'],
  NO_REVIEW_REF:['api._provision_business/11','api.provision_business/11','api.provision_business_hierarchy/4','api.retire_pack/6'],
  PRIVATE_LOCALE:['api._publish_locale/12'],
  AUD:['api.assign_independent_check/8','api.resolve_discrepancy/8'],
  PLATFORM_GATE:['sas.independent_platform_approval/4','api._require_platform_review/5'],
  PLATFORM_CONSUMER:['api.provision_independent_tenant/5','api.renew_platform_subscription/8','api.publish_platform_plan/13','api.transition_activation_lane/6',
    'api.register_capability/9'],
  PLATFORM_REVIEW_AHEAD:['api.review_platform_command/6','api.review_capability_registration/6'],
  PLATFORM_RESOURCE:['api.request_resource_policy/8','api.review_resource_policy/4','api.apply_resource_policy/2'],
  READ:['api.support_lifecycle/3','api.ui_b04_books/3','api.ui_b04_treasury/3','api.ui_my_requests/3','api.ui_review_queue/3','api.resource_policy/1',
    'sas.owned_config_source_digest/7','sas.owned_config_source_spec/1','sas.owned_review_basis/10'],
  TRIGGER:['aud.check_discrepancy/0','aud.check_discrepancy_correction/0','aud.check_discrepancy_resolution/0','ops.require_provision_tenant_completion/0',
    'ops.require_typed_adoption_receipt/0','pol.require_apply_consumption_basis/0','pol.require_binding_basis/0','pol.require_current_initial_review_membership/0',
    'pol.require_genesis_review/0','pol.require_genesis_stage/0','pol.require_genesis_stage_quorum/0','pol.require_initial_owned_review_binding/0',
    'pol.require_live_actor/0','pol.require_native_definition/0','pol.require_native_publication/0','pol.require_ordinary_review/0','pol.require_ordinary_stage/0',
    'pol.require_request_transition/0','pol.require_request_transition_basis/0','pol.require_settings_publication/0','pol.require_stage_transition/0',
    'sas.require_native_owned_classification/0','sas.require_owned_full_entitlement/0','sas.require_published_plan_floor/0','sas.require_resource_policy_review/0',
    'sas.require_reviewed_resource_policy/0','sas.require_reviewed_support_lifecycle/0'],
};
// ADOPT: the gate of each adoption path. via = calls this gateway; trigger = 'table:function' (an enabled BEFORE INSERT trigger whose body carries
// FULLY_APPROVED or the named predicate); body = a gate regex in the path's own body.
const ADOPT={
  'api.adopt_request/9':{via:'api._adopt_request'},                     // then HELD: no owning-domain handler (052)
  'api.define_fiscal_period/4':{via:'api._adopt_request'},
  'api.publish_chart_of_accounts/4':{via:'api._adopt_request'},
  'api.publish_budget/4':{via:'api._enforce_native_effect'},
  'api.publish_credit_policy/4':{via:'api._enforce_native_effect'},
  'api.reserve_headroom/4':{via:'api._enforce_native_effect'},
  'api.transition_platform_subscription/14':{via:'api._consume_native_effect_approval'},
  'api.apply_support_lifecycle/4':{trigger:'sas.support_lifecycle_setting:sas.require_reviewed_support_lifecycle',body:'STATE_APPROVED'},
  'api.publish_settings/11':{trigger:'pol.policy_version:pol.require_native_publication'},
  'api.register_definition/7':{trigger:'pol.registered_definition:pol.require_native_definition',body:'STATE_APPROVED'},
  'api.register_method_definition/7':{trigger:'pol.registered_definition:pol.require_native_definition',body:'STATE_APPROVED'},
  'api.register_method_definition/8':{trigger:'pol.registered_definition:pol.require_native_definition',body:'STATE_APPROVED'},
  'fin._register_chart_definition/8':{trigger:'pol.registered_definition:pol.require_native_definition',body:'STATE_APPROVED'},
  'api.publish_locale_policy/11':{body:'STATE_APPROVED',extra:/d\.reviewer_id\s*=\s*w\.actor_id\s+THEN\s+RAISE/},
  // settings adoption is a THIRD authority: the adopter is neither the proposer nor the publisher (the publication itself is ADOPT-gated above)
  'api.adopt_settings/5':{trigger:'pol.settings_adoption:pol.require_settings_adoption',pred:/NEW\.adopted_by\s*=\s*sv\.actor_id\s+OR\s+NEW\.adopted_by\s*=\s*sp\.actor_id/},
};
ROLE.ADOPT=Object.keys(ADOPT);
const GATEWAYS=['api._open_request','api._adopt_request','api._enforce_native_effect','api._consume_native_effect_approval','api._consume_effect_approval',
  'api._require_platform_review','api._publish_locale','api._provision_business','fin._request_chart_definition','fin._register_chart_definition'];
// private helpers: never executable by an app role or PUBLIC (only reachable through a pinned caller)
const PRIVATE=['api._open_request/10','api._adopt_request/10','api._enforce_native_effect/8','api._consume_native_effect_approval/9','api._consume_effect_approval/7',
  'api._provision_business/11','api._publish_locale/12','fin._request_chart_definition/12','fin._register_chart_definition/8','api._require_platform_review/5'];

// floor triggers: table, trigger, function, BEFORE ROW events (I insert, U update, D delete, T truncate; statement level for D/T), body predicates
const FLOOR_TRIGGERS=[
  ['pol.review_decision','ordinary_review_basis','pol.require_ordinary_review','I',[/OR\s+NEW\.reviewer_id\s*=\s*r\.requested_by\s+OR/,/NOT\s+pol\.authorized_at\(NEW\.tenant_id,\s*NEW\.reviewer_id,\s*r\.scope_id,\s*'ReviewAction'/]],
  ['pol.review_decision','genesis_review_basis','pol.require_genesis_review','I',[/OR\s+NEW\.reviewer_id\s*=\s*r\.requested_by\s+OR\s+NEW\.reviewer_id\s*=\s*g\.intent_actor_id/]],
  ['pol.review_decision','initial_owned_review_binding','pol.require_initial_owned_review_binding','I',[/r\.requested_by\s*<>\s*NEW\.reviewer_id/]],
  ['pol.review_decision','current_initial_review_membership','pol.require_current_initial_review_membership','I',[/r\.requested_by\s*<>\s*p\.id/]],
  ['pol.review_decision','live_actor','pol.require_live_actor','I',[/act\s*:=\s*'ReviewAction'/,/NOT\s+pol\.authorized_at\(NEW\.tenant_id,\s*who,\s*sc,\s*act,\s*clock_timestamp\(\)\)/]],
  ['pol.review_decision','immutable_review_decision','iam.reject_identity_retarget','U',[]],
  ['pol.review_decision','retain_native_review','iam.reject_identity_retarget','DT',[]],
  ['pol.approval_stage_assignment','stage_transition','pol.require_stage_transition','U',[/NEW\.genesis_route_id\s+IS\s+NULL\s+AND\s+NEW\.state\s*=\s*'APPROVED'\s+AND\s+\(\s*\(SELECT\s+count\(DISTINCT\s+d\.reviewer_id\)[^;]*d\.decision\s*=\s*'APPROVE'\)\s*<\s*NEW\.required_reviewer_count/]],
  ['pol.approval_stage_assignment','genesis_stage_quorum','pol.require_genesis_stage_quorum','U',[/NEW\.genesis_route_id\s+IS\s+NOT\s+NULL\s+AND\s+NEW\.state\s*=\s*'APPROVED'\s+AND\s+\(\s*\(SELECT\s+count\(DISTINCT\s+d\.reviewer_id\)[^;]*d\.decision\s*=\s*'APPROVE'\)\s*<\s*NEW\.required_reviewer_count/]],
  ['pol.approval_stage_assignment','ordinary_stage_basis','pol.require_ordinary_stage','I',[/NEW\.state\s*<>\s*'PENDING'\s+OR\s+NEW\.required_reviewer_count\s*<\s*1/]],
  ['pol.approval_stage_assignment','genesis_stage_basis','pol.require_genesis_stage','I',[/NEW\.required_reviewer_count\s*<\s*1/]],
  ['pol.approval_stage_assignment','retain_native_review','iam.reject_identity_retarget','DT',[]],
  ['pol.action_request','request_transition','pol.require_request_transition','U',[/\(NEW\.state\s*=\s*'APPROVED'\s+AND\s+NOT\s+pol\.request_fully_approved\(NEW\.tenant_id,\s*NEW\.id\)\)/]],
  ['pol.action_request','native_request_writer','pol.require_native_request','I',[/NEW\.version\s*<>\s*1\s+OR\s+NEW\.state\s+NOT\s+IN\s+\('SUBMITTED','PENDING'\)/]],
  ['pol.action_request','live_actor','pol.require_live_actor','I',[]],
  ['pol.action_request','retain_native_review','iam.reject_identity_retarget','DT',[]],
  ['pol.review_intent_binding','binding_basis','pol.require_binding_basis','I',[/c\.actor_id\s*=\s*r\.requested_by/]],
  ['pol.review_intent_binding','immutable_review_intent','iam.reject_identity_retarget','U',[]],
  ['pol.review_intent_consumption','consumption_stages','pol.require_consumption_stages','I',[/pol\.request_fully_approved\(b\.tenant_id,\s*b\.request_id\)/]],
  ['pol.review_intent_consumption','exact_apply_consumption_basis','pol.require_apply_consumption_basis','I',[/d\.decision\s*=\s*'APPROVE'/]],
  ['pol.review_intent_consumption','immutable_review_consumption','iam.reject_identity_retarget','U',[]],
  ['ops.command_receipt','typed_adoption_receipt','ops.require_typed_adoption_receipt','I',[/r\.state\s*=\s*'APPROVED'\s+AND\s+pol\.request_fully_approved\(r\.tenant_id,\s*r\.id\)/,/r\.requested_by\s*=\s*NEW\.actor_id/]],
  ['pol.registered_definition','native_definition_writer','pol.require_native_definition','I',[/NOT\s+pol\.request_fully_approved\(r\.tenant_id,\s*r\.id\)/,/d\.reviewer_id\s*=\s*r\.requested_by/]],
  ['pol.policy_version','native_publication_writer','pol.require_native_publication','I',[G.FULLY_APPROVED]],
  ['sas.support_lifecycle_setting','reviewed_support_lifecycle','sas.require_reviewed_support_lifecycle','I',[/NOT\s+pol\.request_fully_approved\(r\.tenant_id,\s*r\.id\)/,/d\.reviewer_id\s*=\s*r\.requested_by/]],
  ['pol.settings_adoption','settings_adoption_basis','pol.require_settings_adoption','I',[/NEW\.adopted_by\s*=\s*sv\.actor_id\s+OR\s+NEW\.adopted_by\s*=\s*sp\.actor_id/]],
  ['sas.resource_policy_review','b_policy_review','sas.require_resource_policy_review','I',[/NEW\.reviewer_id\s*=\s*r\.requested_by/]],
  ['aud.verification_case','check_verification_case','aud.check_verification_case','I',[/aud\.effective_independence\(NEW\.tenant_id,\s*NEW\.work_kind\)/,
    /NEW\.independence\s*=\s*'SELF_CHECK'\s+AND\s+NEW\.mode\s*<>\s*'SELF_CHECK_ALLOWED'\s+THEN\s+RAISE\s+EXCEPTION\s+'verification_observer_not_independent'/]],
  ['aud.verification_case','immutable_verification_case','iam.reject_identity_retarget','UDT',[]],
  ['aud.discrepancy_resolution','check_discrepancy_resolution','aud.check_discrepancy_resolution','I',[/eff\.mode\s*=\s*'ANOTHER_PERSON'\s+AND\s+NEW\.actor_id\s*=\s*c\.worker_id\s+THEN\s+RAISE/,
    /eff\.mode\s*=\s*'ANOTHER_PERSON'\s+AND\s+e\.origin_actor_id\s+IN\s+\(NEW\.actor_id,\s*c\.worker_id\)/]],
  ['aud.discrepancy_resolution','immutable_discrepancy_resolution','iam.reject_identity_retarget','UDT',[]],
  ['aud.verification_work_kind','guard_separation_floor','aud.guard_separation_floor','UD',[]],
];
// floor primitives: their bodies are pinned (a weaker primitive weakens every path that calls it)
const PRIMITIVES={
  'pol.request_fully_approved/2':[/SELECT\s+EXISTS\s+\(SELECT\s+1\s+FROM\s+pol\.approval_stage_assignment\s+s\s+WHERE\s+s\.tenant_id\s*=\s*p_tenant\s+AND\s+s\.request_id\s*=\s*p_request\)\s+AND\s+NOT\s+EXISTS\s+\(SELECT\s+1\s+FROM\s+pol\.approval_stage_assignment\s+s\s+WHERE\s+s\.tenant_id\s*=\s*p_tenant\s+AND\s+s\.request_id\s*=\s*p_request\s+AND\s+s\.state\s*<>\s*'APPROVED'\)\s*$/],
  'pol.quorum_of/1':[/~ '\^\[1-9\]\[0-9\]\?\$'::text\)/,/::integer >= 1\) AND \(\(\(p_parameters ->> 'required_reviewer_count'::text\)\)::integer <= 20\)/],
  'pol.require_quorum/2':[/IF\s+p_derived\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'review_quorum_not_configured'/,/p_stated\s+IS\s+DISTINCT\s+FROM\s+p_derived\s+THEN\s+RAISE\s+EXCEPTION\s+'review_quorum_mismatch'/],
  'aud.effective_independence/2':[/CASE\s+WHEN\s+f\.m\s+THEN\s+'ANOTHER_PERSON'\s+WHEN\s+s\.id\s+IS\s+NOT\s+NULL\s+THEN\s+s\.mode\s+ELSE\s+'ANOTHER_PERSON'\s+END/,
    /CASE\s+WHEN\s+f\.m\s+THEN\s+'MANDATORY_FLOOR'\s+WHEN\s+s\.id\s+IS\s+NOT\s+NULL\s+THEN\s+'SETTING'\s+ELSE\s+'DEFAULT'\s+END/],
  'pol.effect_approval_valid/12':[/r\.state\s*=\s*'APPROVED'/,G.FULLY_APPROVED,/p_independent\s+AND\s+\(d\.reviewer_id\s*=\s*r\.requested_by\s+OR\s+d\.reviewer_id\s*=\s*p_actor\)/],
  'sas.independent_platform_approval/4':[/r\.decision\s*=\s*'APPROVE'::text/,/r\.reviewer_id\s*<>\s*independent_platform_approval\.p_actor/],
};
// the only non-owner DML on the surface (table -> sorted 'role:PRIVILEGE[(column)]')
const DML_ACL=Object.fromEntries(Object.entries(SURFACE).map(([t,c])=>[t,c==='STORAGE'?[]:['c10_definer:INSERT']]));
for(const t of ['pol.action_request','pol.approval_stage_assignment'])DML_ACL[t]=['c10_definer:INSERT','c10_definer:UPDATE'];
DML_ACL['sas.entitlement']=['c10_definer:INSERT','c10_definer:UPDATE(state)','c10_definer:UPDATE(updated_at)','c10_definer:UPDATE(valid_to)','c10_definer:UPDATE(version)'];
DML_ACL['sas.subscription_term_history']=['c10_definer:INSERT','c10_definer:UPDATE(state)','c10_definer:UPDATE(term_end)'];
// SECURITY DEFINER outside api (trigger functions that read the settings audit / enforcement history across RLS)
const DEFINER_OUTSIDE_API=['pol.require_enforcement_current/0','pol.require_settings_audit/0','pol.require_settings_audit_matches/0'];
// dynamic SQL: read-only existence probes of a registered subject table
const DYNAMIC={'aud.check_discrepancy/0':/EXECUTE\s+format\('SELECT EXISTS \(SELECT FROM %s s WHERE s\.tenant_id=\$1 AND s\.id=\$2\)'/,
  'aud.evidence_subject_check/6':/EXECUTE\s+format\('SELECT EXISTS \(SELECT FROM %s s WHERE s\.tenant_id=\$1 AND s\.id=\$2\)'/};

// ================================================================ catalog ================================================================
const SYS=`n.nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND n.nspname !~ '^pg_temp' AND n.nspname !~ '^pg_toast'`;
const FNS=await admin.unsafe(`SELECT n.nspname||'.'||p.proname AS nm, n.nspname||'.'||p.proname||'/'||p.pronargs AS fn, p.prosecdef AS sd, pg_get_userbyid(p.proowner) AS owner,
    p.prorettype='trigger'::regtype AS trg, l.lanname AS lang, CASE WHEN p.prosqlbody IS NOT NULL THEN pg_get_function_sqlbody(p.oid) ELSE p.prosrc END AS body,
    has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS w_exec, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') AS r_exec,
    (p.proacl IS NULL OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0)) AS public_exec
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE ${SYS}`);
const BY=new Map(FNS.map(f=>[f.fn,f]));
const byName=nm=>FNS.filter(f=>f.nm===nm);
const DML=/(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)/gi;
const CALL=/\b([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(/gi;
for(const f of FNS){f.writes=new Set();f.calls=new Set();
  if(!['plpgsql','sql'].includes(f.lang))continue;
  for(const m of f.body.matchAll(DML))f.writes.add(m[2].toLowerCase());
  for(const m of f.body.matchAll(CALL))f.calls.add(m[1].toLowerCase());}
const callersOf=nm=>FNS.filter(f=>f.calls.has(nm)&&f.nm!==nm).map(f=>f.fn).sort();
const TRG=await admin.unsafe(`SELECT g.tgrelid::regclass::text AS tbl, g.tgname AS name, n.nspname||'.'||p.proname AS fn, g.tgenabled AS en, g.tgtype AS type
  FROM pg_trigger g JOIN pg_proc p ON p.oid=g.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE NOT g.tgisinternal`);
const events=t=>(t&4?'I':'')+(t&16?'U':'')+(t&8?'D':'')+(t&32?'T':'');   // pg_trigger.tgtype bits
const before=t=>(t&2)===2, rowLevel=t=>(t&1)===1;
const trigOn=(tbl,name)=>TRG.find(t=>t.tbl===tbl&&t.name===name);
const insertGate=(tbl,fn,pred)=>{const t=TRG.find(x=>x.tbl===tbl&&x.fn===fn&&['O','A'].includes(x.en)&&before(x.type)&&rowLevel(x.type)&&(x.type&4));
  const b=byName(fn)[0]?.body??'';return !!t&&(pred?pred.test(b):G.FULLY_APPROVED.test(b));};

let ok=false,roleW=null,connW=null;
try{
// ================================================================ census ================================================================
await test('CF-01',async(o,ok)=>{
  const found=(await admin.unsafe(`SELECT c.oid::regclass::text AS t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND ${SYS} AND (
      EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND a.attname ~ '(reviewer|approver|approved_by|adopted_by|observer_id)')
      OR EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.confrelid IN ('pol.review_decision'::regclass,'pol.action_request'::regclass))
      OR c.oid IN ('pol.action_request'::regclass,'pol.review_decision'::regclass,'aud.discrepancy_resolution'::regclass))`)).map(r=>r.t);
  o.count=found.length;o.classes=Object.fromEntries(['CORE','RECEIPT','CONSUMER','AUD','PLATFORM','STORAGE'].map(c=>[c,Object.values(SURFACE).filter(x=>x===c).length]));
  const d=diff(new Set(found),new Set(Object.keys(SURFACE)));o.unclassified=d.unpinned;o.vanished=d.missing;
  ok(d.unpinned.length===0,'every review-surface table is classified (an unlisted table may be a new review or adoption path)');
  ok(d.missing.length===0,'every pinned surface table still exists');
});

await test('CF-02',async(o,ok)=>{
  const found={};
  for(const f of FNS)for(const t of f.writes)if(SURFACE[t]&&SURFACE[t]!=='RECEIPT')(found[f.fn]??=new Set()).add(t);
  const got=Object.fromEntries(Object.entries(found).map(([k,v])=>[k,[...v].sort()]));
  o.writers=Object.keys(got).length;
  const d=diff(new Set(Object.keys(got)),new Set(Object.keys(WRITERS)));o.unpinned_writers=d.unpinned.map(k=>k+' -> '+got[k].join(','));o.vanished=d.missing;
  ok(d.unpinned.length===0,'no write path to a review-surface table outside the pinned census');
  ok(d.missing.length===0,'every pinned writer still exists');
  o.changed_targets=Object.keys(WRITERS).filter(k=>got[k]&&!eq(got[k],[...WRITERS[k]].sort())).map(k=>k+': '+got[k].join(','));
  ok(o.changed_targets.length===0,'each pinned writer writes exactly its pinned tables');
  o.storage_writers=Object.entries(got).filter(([,ts])=>ts.some(t=>SURFACE[t]==='STORAGE')).map(([k])=>k);
  ok(o.storage_writers.length===0,'no function writes a STORAGE table (their producers are held)');
});

await test('CF-03',async(o,ok)=>{
  // discovery: writers, readers of the review tables and callers of a gateway
  const refRe=new RegExp('\\b('+REVIEW_TABLES.map(esc).join('|')+')\\b','i');
  const found=new Set([...Object.keys(WRITERS).filter(k=>BY.has(k)),
    ...FNS.filter(f=>['plpgsql','sql'].includes(f.lang)&&(refRe.test(f.body)||GATEWAYS.some(g=>f.calls.has(g)))).map(f=>f.fn)]);
  // dynamic overloads must not hide: every pinned name/arity must exist exactly once
  const pinned=new Map();for(const [r,fs] of Object.entries(ROLE))for(const f of fs){if(pinned.has(f))throw new Error('pinned twice: '+f);pinned.set(f,r);}
  const d=diff(found,new Set(pinned.keys()));o.discovered=found.size;o.unpinned=d.unpinned;o.vanished=d.missing;
  ok(d.unpinned.length===0,'every write path, approval reader and gateway caller is pinned to a floor role');
  ok(d.missing.length===0,'every pinned floor function still exists');
  const bad=[];const chk=(c,f,why)=>{if(!c)bad.push(f+': '+why);};
  const body=f=>BY.get(f)?.body??'';const calls=(f,g)=>!!BY.get(f)?.calls.has(g);
  const privateOk=f=>{const x=BY.get(f);return !!x&&!x.w_exec&&!x.r_exec&&!x.public_exec;};
  for(const f of ROLE.REVIEW){chk(G.SELF_REVIEW.test(body(f)),f,'requester refusal');chk(G.DISTINCT_QUORUM.test(body(f)),f,'distinct-reviewer quorum');
    chk(calls(f,'pol.request_fully_approved'),f,'request APPROVED only when fully approved');chk(BY.get(f)?.sd&&BY.get(f)?.owner==='c10_definer',f,'definer-owned');}
  for(const f of ROLE.OPEN)chk(G.DERIVED_QUORUM.test(body(f)),f,'derived quorum (pol.require_quorum)');
  for(const f of ROLE.OPEN_CORE){chk(privateOk(f),f,'private');chk(/p_required\s+IS\s+NULL\s+OR\s+p_required\s*<\s*1/.test(body(f)),f,'refuses a missing or zero quorum');
    const cs=callersOf('api._open_request');o.open_request_callers=cs;chk(cs.every(c=>ROLE.OPEN.includes(c)),f,'every caller derives the quorum: '+cs.filter(c=>!ROLE.OPEN.includes(c)));}
  // gateways
  chk(G.FULLY_APPROVED.test(body('api._adopt_request/10'))&&/IF\s+r\.state\s*<>\s*'APPROVED'\s+OR\s+NOT\s+pol\.request_fully_approved\(p_tenant,\s*r\.id\)\s+THEN\s+RAISE\s+EXCEPTION\s+'request_not_approved'/.test(body('api._adopt_request/10')),
    'api._adopt_request/10','refuses an unapproved request');
  chk(/pol\.effect_approval_valid\([^;]*,\s*true\s*,\s*nowt\)/.test(body('api._enforce_native_effect/8')),'api._enforce_native_effect/8','checks the approval with independence on');
  chk(calls('api._consume_native_effect_approval/9','api._enforce_native_effect'),'api._consume_native_effect_approval/9','enforces through _enforce_native_effect');
  for(const f of ROLE.GATE)if(f!=='pol.effect_approval_valid/12')chk(privateOk(f),f,'private');
  for(const g of ['api._adopt_request','api._enforce_native_effect','api._consume_native_effect_approval']){
    const cs=callersOf(g);o['callers '+g]=cs;chk(cs.every(c=>ROLE.ADOPT.includes(c)||ROLE.GATE.includes(c)),g,'every caller is a pinned adoption path: '+cs.filter(c=>!ROLE.ADOPT.includes(c)&&!ROLE.GATE.includes(c)));}
  // the HELD gateway raises unconditionally
  const held=BY.get('api._consume_effect_approval/7');
  chk(!!held&&/^\s*BEGIN\s+RAISE\s+EXCEPTION\s+'HELD:[^']*'\s+USING\s+ERRCODE\s*=\s*'55000'(\s*,\s*DETAIL\s*=\s*'[^']*')?\s*;\s*END\s*$/.test(held.body),HELD_GATE,'unconditional HELD');
  chk(privateOk('api._consume_effect_approval/7'),HELD_GATE,'private');
  for(const f of ROLE.HELD)chk(calls(f,HELD_GATE)||(G.HELD.test(body(f))&&![...BY.get(f).writes].length),f,'reaches only a HELD gate');
  for(const [f,a] of Object.entries(ADOPT)){
    if(a.via)chk(calls(f,a.via),f,'adopts through '+a.via);
    if(a.trigger){const [t,fn]=a.trigger.split(':');chk(insertGate(t,fn,a.pred),f,'gated by the enabled BEFORE INSERT trigger '+a.trigger);}
    if(a.body)chk(G[a.body].test(body(f)),f,'body gate '+a.body);
    if(a.extra)chk(a.extra.test(body(f)),f,'adopter is not the reviewer');}
  // transition: only WITHDRAWN / EXPIRED, never APPROVED
  const tr=body('api.transition_request/7');
  chk(/tostate\s*:=\s*CASE\s+p_transition\s+WHEN\s+'WITHDRAW'\s+THEN\s+'WITHDRAWN'\s+ELSE\s+'EXPIRED'\s+END/.test(tr)&&[...tr.matchAll(/SET\s+state\s*=\s*([^,\s]+)/gi)].map(m=>m[1]).every(v=>["'EXPIRED'",'tostate'].includes(v)),
    'api.transition_request/7','writes WITHDRAWN/EXPIRED only');
  // no review reference: bootstrap locale and pack retirement
  chk(/p_effective_from,\s*NULL,\s*lp\.profile_key[^;]*'BOOTSTRAP'/.test(body('api._provision_business/11'))&&privateOk('api._provision_business/11'),'api._provision_business/11','BOOTSTRAP locale, review_id NULL, private');
  for(const f of ['api.provision_business/11','api.provision_business_hierarchy/4'])chk(calls(f,'api._provision_business')&&![...BY.get(f)?.writes??[]].some(t=>SURFACE[t]&&SURFACE[t]!=='RECEIPT'),f,'writes no review reference itself');
  chk(/'RETIRE_PACK',\s*w\.actor_id,\s*w\.authority_decision_id,\s*NULL,\s*NULL/.test(body('api.retire_pack/6'))&&/'WITHDRAW',\s*p_effective_from,\s*NULL,\s*NULL/.test(body('api.retire_pack/6')),'api.retire_pack/6','review_id NULL');
  chk(privateOk('api._publish_locale/12')&&eq(callersOf('api._publish_locale'),['api.publish_locale_policy/11']),'api._publish_locale/12','private; only publish_locale_policy (ADOPT) calls it');
  for(const f of ROLE.AUD){const t=WRITERS[f][0];chk(TRG.some(x=>x.tbl===t&&['O','A'].includes(x.en)&&before(x.type)&&rowLevel(x.type)&&(x.type&4)&&/aud\.effective_independence/.test(byName(x.fn)[0]?.body??'')),f,'R-10 trigger on '+t);}
  chk(calls('api._require_platform_review/5','sas.independent_platform_approval'),'api._require_platform_review/5','reviewer <> actor gate');
  for(const f of ROLE.PLATFORM_CONSUMER)chk(f==='api.register_capability/9'?/rv\.reviewer_id\s*=\s*a\.actor_id/.test(body(f)):calls(f,'api._require_platform_review'),f,'consumes a review of another person');
  for(const f of ROLE.PLATFORM_REVIEW_AHEAD)chk(![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)),f,'records a review only (independence is checked where it is consumed)');
  o.review_ahead_consumers={'sas.platform_command_review':callersOf('sas.independent_platform_approval'),'pol.capability_registration_review':FNS.filter(x=>/FROM\s+pol\.capability_registration_review/.test(x.body)&&!x.writes.has('pol.capability_registration_review')).map(x=>x.fn)};
  chk(eq(o.review_ahead_consumers['pol.capability_registration_review'],['api.register_capability/9']),'pol.capability_registration_review','its only reader is register_capability (reviewer <> actor)');
  chk(/r\.requested_by\s*=\s*a\.actor_id\s+THEN\s+RAISE\s+EXCEPTION\s+'review_by_requester'/.test(body('api.review_resource_policy/4')),'api.review_resource_policy/4','requester refusal');
  chk(/q\s*:=\s*GREATEST\(p_required_reviewer_count,\s*coalesce\(cur\.required_reviewer_count,\s*0\)\)/.test(body('api.request_resource_policy/8')),'api.request_resource_policy/8','quorum floor: at least the count in force');
  chk(/n\s*<\s*r\.required_reviewer_count[^;]*THEN\s+RAISE\s+EXCEPTION\s+'resource_policy_not_approved'/.test(body('api.apply_resource_policy/2'))&&/r\.requested_by\s*<>\s*a\.actor_id/.test(body('api.apply_resource_policy/2')),'api.apply_resource_policy/2','quorum of approvals, requester applies');
  for(const f of ROLE.READ)chk(BY.has(f)&&BY.get(f).writes.size===0&&![...BY.get(f).calls].some(c=>Object.keys(WRITERS).some(w=>w.startsWith(c+'/'))||GATEWAYS.includes(c)),f,'reads only');
  for(const f of ROLE.TRIGGER)chk(TRG.some(t=>t.fn+'/0'===f&&['O','A'].includes(t.en)),f,'attached by an enabled trigger');
  for(const f of PRIVATE)chk(privateOk(f),f,'private (no app role or PUBLIC EXECUTE)');
  o.violations=bad;ok(bad.length===0,'every path carries its floor');
});

await test('CF-04',async(o,ok)=>{
  const bad=[];
  for(const [tbl,name,fn,ev,preds] of FLOOR_TRIGGERS){const t=trigOn(tbl,name);
    if(!t){bad.push(`${tbl}.${name}: missing`);continue;}
    if(t.fn!==fn)bad.push(`${tbl}.${name}: function ${t.fn}`);
    if(!['O','A'].includes(t.en))bad.push(`${tbl}.${name}: not enabled (${t.en})`);
    if(!before(t.type))bad.push(`${tbl}.${name}: not BEFORE`);
    const stmt=fn==='iam.reject_identity_retarget';   // the 0xx immutability guards refuse UPDATE/DELETE/TRUNCATE per statement
    if(rowLevel(t.type)===stmt)bad.push(`${tbl}.${name}: ${stmt?'not FOR EACH STATEMENT':'not FOR EACH ROW'}`);
    if(events(t.type)!==ev)bad.push(`${tbl}.${name}: events ${events(t.type)} not ${ev}`);
    const b=byName(fn)[0]?.body??'';for(const p of preds)if(!p.test(b))bad.push(`${tbl}.${name}: ${fn} lacks ${p.source.slice(0,90)}`);}
  for(const [f,ps] of Object.entries(PRIMITIVES)){const b=BY.get(f)?.body;if(!b){bad.push(f+': missing');continue;}for(const p of ps)if(!p.test(b))bad.push(`${f}: lacks ${p.source.slice(0,90)}`);}
  const ck=(await admin`SELECT conname, pg_get_constraintdef(oid) d FROM pg_constraint WHERE (conrelid,conname) IN
    (('ops.command_receipt'::regclass,'command_receipt_request_ref_check'),('aud.verification_case'::regclass,'verification_case_floor'))`).map(r=>r.conname+': '+r.d).sort();
  o.checks=ck;
  if(!eq(ck,["command_receipt_request_ref_check: CHECK (((request_ref IS NULL) OR ((state = 'COMMITTED'::text) AND (contract_version = 'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1'::text))))",
    "verification_case_floor: CHECK (((mode_source <> 'MANDATORY_FLOOR'::text) OR (mode = 'ANOTHER_PERSON'::text)))"]))bad.push('CHECK constraints changed');
  o.disabled=TRG.filter(t=>SURFACE[t.tbl]&&!['O','A'].includes(t.en)).map(t=>t.tbl+'.'+t.name+':'+t.en);
  if(o.disabled.length)bad.push('disabled or replica-only surface triggers: '+o.disabled.join(','));
  o.floor_triggers=FLOOR_TRIGGERS.length;o.violations=bad;ok(bad.length===0,'the trigger floor binds every writer, direct DML included');
});

await test('CF-05',async(o,ok)=>{
  const acl=await admin.unsafe(`SELECT c.oid::regclass::text AS t, pg_get_userbyid(c.relowner) AS owner,
      coalesce((SELECT array_agg(x ORDER BY x) FROM (
        SELECT pg_get_userbyid(a.grantee)||':'||a.privilege_type AS x FROM aclexplode(c.relacl) a
         WHERE a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER') AND a.grantee<>c.relowner
        UNION SELECT pg_get_userbyid(a.grantee)||':'||a.privilege_type||'('||t.attname||')' FROM pg_attribute t, aclexplode(t.attacl) a
         WHERE t.attrelid=c.oid AND t.attacl IS NOT NULL AND a.privilege_type IN ('INSERT','UPDATE') AND a.grantee<>c.relowner) s),'{}') AS dml
    FROM pg_class c WHERE c.oid::regclass::text = ANY($1)`,[Object.keys(SURFACE)]);
  const bad=[];
  for(const r of acl){if(r.owner!=='postgres')bad.push(r.t+' owned by '+r.owner);if(!eq(r.dml,DML_ACL[r.t]))bad.push(r.t+' DML '+JSON.stringify(r.dml));}
  o.tables=acl.length;
  const roles=await admin`SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname !~ '^pg_' AND (rolsuper OR rolbypassrls) ORDER BY 1`;
  o.superusers=roles.map(r=>r.rolname);if(!eq(o.superusers,['postgres']))bad.push('superuser/BYPASSRLS roles: '+o.superusers);
  o.app_members=(await admin`SELECT r.rolname||' in '||b.rolname AS m FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member JOIN pg_roles b ON b.oid=m.roleid
    WHERE b.rolname IN ('postgres','c10_definer') ORDER BY 1`).map(x=>x.m);
  if(o.app_members.length)bad.push('members of postgres/c10_definer: '+o.app_members);
  o.trigger_or_role_changes=FNS.filter(f=>/session_replication_role|DISABLE\s+TRIGGER|ALTER\s+TABLE|SET\s+(LOCAL\s+|SESSION\s+)?ROLE|SET\s+SESSION\s+AUTHORIZATION/i.test(f.body)).map(f=>f.fn);
  if(o.trigger_or_role_changes.length)bad.push('functions that can switch off the floor: '+o.trigger_or_role_changes);
  o.rules=(await admin.unsafe(`SELECT count(*)::int n FROM pg_rewrite r JOIN pg_class c ON c.oid=r.ev_class JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${SYS} AND r.ev_type<>'1'`))[0].n;
  o.event_triggers=(await admin`SELECT count(*)::int n FROM pg_event_trigger`)[0].n;
  if(o.rules||o.event_triggers)bad.push('rewrite rules or event triggers present');
  o.definer_outside_api=FNS.filter(f=>f.sd&&!f.nm.startsWith('api.')).map(f=>f.fn).sort();
  if(!eq(o.definer_outside_api,DEFINER_OUTSIDE_API))bad.push('SECURITY DEFINER outside api: '+o.definer_outside_api);
  o.definer_not_definer_owned=FNS.filter(f=>f.sd&&f.owner!=='c10_definer').map(f=>f.fn);
  if(o.definer_not_definer_owned.length)bad.push('SECURITY DEFINER not owned by c10_definer: '+o.definer_not_definer_owned);
  o.violations=bad;ok(bad.length===0,'only the pinned definer paths can write the surface; nothing can switch the floor off');
});

await test('CF-06',async(o,ok)=>{
  const dyn=FNS.filter(f=>f.lang==='plpgsql'&&/\bEXECUTE\s+(?!FUNCTION\b|PROCEDURE\b)/i.test(f.body)).map(f=>f.fn).sort();
  o.dynamic=dyn;const d=diff(new Set(dyn),new Set(Object.keys(DYNAMIC)));
  ok(d.unpinned.length===0,'no unpinned dynamic SQL (a dynamic write would escape CF-02): '+d.unpinned);
  for(const [f,re] of Object.entries(DYNAMIC))ok(!BY.has(f)||(re.test(BY.get(f).body)&&[...BY.get(f).body.matchAll(/\bEXECUTE\s+/gi)].length===1),f+' is a read-only existence probe');
});

// ================================================================ behaviour ================================================================
const NAMES=['owner','req','sign','publisher','adopter','rev1','rev2','maker','obs','asg'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));const PLAN=uuid();
const W='c10_c045_w_'+uuid().slice(0,8);roleW=W;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:2,onnotice:()=>{}});connW=w;
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
let nk=0;const key=t=>`c045-${t}-${++nk}`;
const NOTE='fixture.note.publish',MONEY='fixture.route.policy',NOTE_PAYLOAD={note:'synthetic c045 note'};
let A,route,decide,setupError=null;
try{
  await seedPlan(admin,P,PLAN);
  A=await world(admin,P,PLAN,'c045',NAMES);
  decide=decideFor(admin,A,P);
  const {seedEvidence}=makeFixtures(admin,P.maker);
  const H=supportHarness({admin,rt,service,seedEvidence,tok,P,A});
  route=await H.routePolicy({quorum:2});                    // MONEY: MONETARY settings with quorum 2, published and adopted at the tenant root
  await H.grant('owner','approval_settings.register_action');
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:NOTE,subjectKind:'NONMONETARY'});
  await H.grant('req',NOTE);await H.grant('req',MONEY);
  await H.grant('req','ReviewAction');                       // the requester HOLDS ReviewAction: a refusal below is the independence floor, not missing authority
  await A.grant('asg','AssignIndependentCheck');
  A.seedEvidence=seedEvidence;
  // N-2: the synthetic owning-domain writer of tests/b02-request-lifecycle-postgres.mjs (created after the census)
  await admin.unsafe(`CREATE SCHEMA e_fixture;
CREATE TABLE e_fixture.effect (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, request_id uuid NOT NULL, effect jsonb NOT NULL);
GRANT USAGE ON SCHEMA e_fixture TO c10_app_writer, c10_definer; GRANT SELECT, INSERT ON e_fixture.effect TO c10_definer;
CREATE FUNCTION e_fixture.adopt_note(p_subject text, p_tenant uuid, p_request uuid, p_version bigint, p_hash text, p_effect jsonb, p_key text)
RETURNS TABLE (state text, replayed boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $f$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); eid uuid := gen_random_uuid(); a record;
BEGIN
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, p_request, '${NOTE}', p_version, p_hash, api._payload_hash(p_effect),
        ARRAY[eid], jsonb_build_object('note_id', eid::text), p_key);
    IF NOT a.replayed THEN INSERT INTO e_fixture.effect VALUES (eid, p_tenant, p_request, p_effect); END IF;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
    RETURN QUERY SELECT a.state, a.replayed;
END $f$;
ALTER FUNCTION e_fixture.adopt_note(text,uuid,uuid,bigint,text,jsonb,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION e_fixture.adopt_note(text,uuid,uuid,bigint,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION e_fixture.adopt_note(text,uuid,uuid,bigint,text,jsonb,text) TO c10_app_writer;`);
}catch(e){setupError=(e?.code?e.code+':':'')+(e?.message??e);}
const needSetup=ok=>ok(!setupError,'setup: '+setupError);

const reqAction=(who,o={})=>w`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${A.R}::uuid,${NOTE},${NOTE_PAYLOAD}::jsonb,'synthetic c045 request',
  '{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ra')})`.then(r=>r[0]);
const info=async id=>(await admin`SELECT r.version::int v, r.payload_hash::text h, r.state, r.requested_by, s.id stage, s.stage_key sk, s.state stage_state,
    s.required_reviewer_count::int q, s.policy_version_id pv, b.route_policy_digest::text rd, coalesce(s.genesis_route_id,s.policy_version_id) route
  FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id)
  JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(r.tenant_id,r.id) WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`)[0];
const review=async(who,id,decision='APPROVE')=>{const i=await info(id);return w`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${id}::uuid,${decision},
  'synthetic c045 review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(r=>r[0]);};
const money=async digest=>(await w`SELECT * FROM api.request_effect_approval(${S('req')},${A.T}::uuid,${A.R}::uuid,${MONEY},'1500','XTS',${digest},
  ${new Date(Date.now()+DAY)}::timestamptz,NULL)`)[0].request_id;
const castReview=(who,id)=>w`SELECT * FROM api.cast_review(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic c045 legacy review')`.then(r=>r[0]);
const adoptOwner=async(who,id)=>{const i=await info(id);return w`SELECT * FROM e_fixture.adopt_note(${S(who)},${A.T}::uuid,${id}::uuid,${i.v}::bigint,${i.h},
  ${NOTE_PAYLOAD}::jsonb,${key('ad')})`.then(r=>r[0]);};
const decisions=async id=>(await admin`SELECT count(*)::int n FROM pol.review_decision WHERE request_id=${id}`)[0].n;
// the review row a direct writer would insert for `who` on request `id` (every other field exact)
const directDecision=async(tx,who,id,dec)=>{const i=await info(id);const v=(await tx`SELECT coalesce(max(version),0)+1 AS v FROM pol.review_decision WHERE request_id=${id}`)[0].v;
  return tx`INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,
      stage_assignment_id,review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
    VALUES (${uuid()},${A.T},${v},clock_timestamp(),clock_timestamp(),${id},${P[who]},'APPROVE','synthetic direct',${i.pv},NULL,${i.stage},${dec},${i.h},${i.rd},clock_timestamp())`.then(()=>'OK');};
const SELF_TRIGGER='23514:review requires an independent, currently authorized reviewer, a pending stage and the exact request binding';
let R1,M1,R2;

await test('CB-01',async(o,ok)=>{needSetup(ok);if(setupError)return;
  R1=(await reqAction('req')).request_id;
  o.authority=(await admin`SELECT pol.authorized_at(${A.T}::uuid,${P.req}::uuid,${A.R}::uuid,'ReviewAction',clock_timestamp()) a`)[0].a;
  ok(o.authority===true,'the requester holds current ReviewAction authority');
  o.self=await refusal(()=>review('req',R1));ok(o.self==='42501:reviewer_not_independent','api.review_action refuses the requester');
  o.after=await info(R1);o.decisions=await decisions(R1);
  ok(o.decisions===0&&o.after.stage_state==='PENDING'&&o.after.v===1&&o.after.state==='SUBMITTED','nothing written');
  o.independent=(await review('rev1',R1))?.stage_state;ok(o.independent==='PENDING','an independent reviewer approves (1 of 2: the stage stays PENDING)');
});

await test('CB-02',async(o,ok)=>{needSetup(ok);if(setupError)return;
  M1=await money('c'.repeat(64));
  o.self=await refusal(()=>castReview('req',M1));ok(o.self==='23514:the requester cannot review their own request','api.cast_review refuses the requester');
  o.decisions=await decisions(M1);ok(o.decisions===0,'nothing written');
  const r=await castReview('rev1',M1);o.independent={stage:r?.stage_state,request:r?.request_state};
  ok(o.independent.stage==='PENDING'&&o.independent.request==='SUBMITTED','an independent reviewer votes (1 of 2)');
});

await test('CB-03',async(o,ok)=>{needSetup(ok);if(setupError)return;
  const dReq=await decide('req','ReviewAction'),dRev=await decide('rev2','ReviewAction');
  o.typed_self=await asDefiner(tx=>directDecision(tx,'req',R1,dReq));ok(o.typed_self===SELF_TRIGGER,'a direct self-review of a typed request is refused by the trigger');
  o.money_self=await asDefiner(tx=>directDecision(tx,'req',M1,dReq));ok(o.money_self===SELF_TRIGGER,'a direct self-review of a monetary request is refused by the trigger');
  o.typed_independent=await asDefiner(tx=>directDecision(tx,'rev2',R1,dRev));ok(o.typed_independent==='OK','the same row by an independent reviewer is admitted (control, rolled back)');
  o.money_independent=await asDefiner(tx=>directDecision(tx,'rev2',M1,dRev));ok(o.money_independent==='OK','control on the monetary request (rolled back)');
  o.rewrite_definer=await asDefiner(tx=>tx`UPDATE pol.review_decision SET reviewer_id=${P.req} WHERE request_id=${R1}`.then(()=>'OK'));
  ok(o.rewrite_definer==='42501:permission denied for table review_decision','a definer writer cannot re-attribute a recorded decision (no UPDATE)');
  o.rewrite_owner=await asOwner(tx=>tx`UPDATE pol.review_decision SET reviewer_id=${P.req} WHERE request_id=${R1}`.then(()=>'OK'));
  ok(o.rewrite_owner.endsWith(':review_decision identity is immutable'),'nor can the table owner (immutability trigger)');
  o.decisions={typed:await decisions(R1),money:await decisions(M1)};ok(o.decisions.typed===1&&o.decisions.money===1,'only the independent votes remain');
});

await test('CB-04',async(o,ok)=>{needSetup(ok);if(setupError)return;
  const i=await info(R1);
  o.quorum={stage:i.q,policy:(await admin`SELECT pol.policy_quorum(${A.T}::uuid,${route.policyVersionId}::uuid) q`)[0].q};
  ok(i.q===2&&o.quorum.policy===2,'the stage quorum is the policy quorum (2), derived in the database');
  o.signature=(await admin`SELECT pg_get_function_identity_arguments('api.request_action'::regproc) a`)[0].a;
  ok(!/required|quorum/.test(o.signature),'RequestAction takes no reviewer count from the client');
  o.after_one={stage:i.stage_state,request:i.state};ok(i.stage_state==='PENDING'&&i.state==='SUBMITTED','one approval of two: not approved');
  o.flip_stage=await asDefiner(tx=>tx`UPDATE pol.approval_stage_assignment SET state='APPROVED' WHERE id=${i.stage}`.then(()=>'OK'));
  ok(o.flip_stage==='23514:stage approval requires an APPROVE quorum, no rejection and every earlier stage approved','a direct stage flip is refused');
  o.flip_request=await asDefiner(tx=>tx`UPDATE pol.action_request SET state='APPROVED',version=version+1 WHERE id=${R1}`.then(()=>'OK'));
  ok(o.flip_request==='23514:request state transition is not backed by its stages and decisions','a direct request flip is refused');
  o.second_vote=await refusal(()=>review('rev1',R1));ok(o.second_vote!=='OK'&&(await decisions(R1))===1,'the same reviewer cannot count twice');
  const r=await review('rev2',R1);o.after_two={stage:r?.stage_state,request:r?.request_status??r?.request_state};
  const j=await info(R1);ok(j.stage_state==='APPROVED'&&j.state==='APPROVED','a second distinct reviewer completes the quorum');
});

await test('CB-05',async(o,ok)=>{needSetup(ok);if(setupError)return;
  R2=(await reqAction('req')).request_id;await review('rev1',R2);
  o.partial=await refusal(()=>adoptOwner('req',R2));ok(o.partial==='23514:request_not_approved','an owning writer cannot adopt 1 of 2 approvals');
  const b=(await admin`SELECT id FROM pol.review_intent_binding WHERE request_id=${R2}`)[0].id,d=(await admin`SELECT id FROM pol.review_decision WHERE request_id=${R2}`)[0].id;
  o.direct=await asDefiner(tx=>tx`INSERT INTO pol.review_intent_consumption (id,tenant_id,binding_id,final_review_decision_id,apply_receipt_id,normalized_apply_digest,approved_stage_set_digest)
    VALUES (${uuid()},${A.T},${b},${d},${uuid()},${'a'.repeat(64)},${'a'.repeat(64)})`.then(()=>'OK'));
  ok(o.direct==='23514:review consumption requires every stage approved','a direct consumption row is refused');
  o.effects=(await admin`SELECT count(*)::int n FROM e_fixture.effect WHERE request_id=${R2}`)[0].n;ok(o.effects===0,'no effect written');
  await review('rev2',R2);
  const a=await adoptOwner('req',R2);o.adopted=a?.state;ok(o.adopted==='ADOPTED','after the second approval the owning writer adopts');
});

await test('CB-06',async(o,ok)=>{needSetup(ok);if(setupError)return;
  const pop=await A.seedEvidence(A.T,A.R,new Date(Date.now()-3600_000),{key:'c045-pop-'+uuid().slice(0,8),body:JSON.stringify({c045:uuid()})});
  const kind=(await admin`SELECT kind FROM ops.artifact_provenance WHERE artifact_id=${pop.artifact}`)[0].kind;
  o.default=(await admin`SELECT mode, mode_source FROM aud.effective_independence(${A.T}::uuid,${kind})`)[0];
  ok(o.default?.mode==='ANOTHER_PERSON'&&o.default?.mode_source==='DEFAULT','R-10 default: ANOTHER_PERSON');
  const assign=(observer)=>w`SELECT * FROM api.assign_independent_check(${S('asg')},${A.T}::uuid,${A.R}::uuid,${pop.artifact}::uuid,${new Date(Date.now()-60_000)}::timestamptz,
    'every-10th',${observer}::uuid,${key('asg')})`.then(r=>r[0]);
  o.self=await refusal(()=>assign(P.maker));ok(o.self==='42501:verification_observer_not_independent','the worker cannot check their own work');
  o.cases=(await admin`SELECT count(*)::int n FROM aud.verification_case WHERE population_ref=${pop.artifact}`)[0].n;ok(o.cases===0,'nothing written');
  const c=await assign(P.obs);o.independent={independence:c?.independence,mode_source:c?.mode_source};
  ok(c?.independence==='INDEPENDENT'&&c?.mode_source==='DEFAULT','another member is assigned');
});
}catch(e){OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+(e?.message??e)]};}
finally{
  if(connW)await connW.end().catch(()=>{});
  if(roleW)await admin.unsafe(`DROP ROLE IF EXISTS ${roleW}`).catch(e=>{OUT.cleanup={status:'FAIL',failed:['cleanup: '+e.message]};});
  await admin.end();
  const failed=Object.entries(OUT).filter(([,v])=>v.status!=='PASS').map(([k])=>k);
  console.log(JSON.stringify({c045_review_floor_census_postgres:failed.length?'fail':'pass',failed,tests:OUT},null,1));
  ok=failed.length===0;
}
process.exit(ok?0:1);
