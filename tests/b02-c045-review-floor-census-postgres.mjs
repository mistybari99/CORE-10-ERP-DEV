// C045 (governance/B03.json predecessor_bridge, "Hard floor of independent review", catch_up_part "B02 hard floor"), card #119.
// Test-only census suite. SYNTHETIC ONLY: a throwaway database migrated through the WHOLE migration chain (tests/postgres.py `migration`, as every
// other suite), synthetic principals, tenant, keys and evidence; nothing here is a deployment value or a secret. No migration: it reads the live
// catalog and drives the real api.* writers. The pins below therefore apply to every future migration: a migration that adds a review surface,
// a writer, an approval reader, a view or an overload fails here until a reviewer classifies it (intended).
//
// THE FLOOR (what this suite pins; migration numbers name where each piece was built):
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
//   they are in the census with their own independence basis (reviewer <> actor at consumption, or reviewer <> requester at review), and so are
//   the records that consume them (pol.capability, sas.plan_publication, sas.independent_provisioning, ...).
//
// CENSUS METHOD (fails when a new bypass appears). Everything below is discovered from the catalog, then compared both ways with the pinned maps
// in this file, so an unlisted table, writer or approval reader FAILS until a reviewer classifies it here. Every function body is scanned with
// its comments removed (outside string literals and dollar quotes), and with quoted identifiers and blanks around a qualifying dot normalised:
//   CF-01 review surface   every table with a column matching review|approv|adopt|observer|decided_by, or a foreign key into a review table (the
//                          CORE review and request tables, the platform, resource and inventory review tables, the AUD check and resolution, and
//                          any table with a word starting 'review' in its name; that set of review tables is itself pinned), each pinned to a class:
//                          CORE, RECEIPT, CONSUMER, AUD, PLATFORM, STORAGE (no writer), EVIDENCE (review_id is a pinned evidence-artifact FK, not
//                          a decision), NAME_ONLY ('preview' columns, pinned exactly, no review FK), NULL_REVIEW (113: a review_id pinned
//                          NULL by a named CHECK with no FK, any other review FK pinned with the CHECK that holds it NULL, one pinned writer)
//                          or APPROVER (151: the person who approved a payment, a pinned FK to iam.principal, no review FK, a pinned CHECK).
//   CF-02 write paths      every function whose body INSERTs/UPDATEs/DELETEs/MERGEs/TRUNCATEs a surface or EFFECT table (ops.command_receipt and
//                          NAME_ONLY excepted: CF-04 pins the receipt's CHECK and adoption trigger) equals the pinned writer map, table for table;
//                          STORAGE tables have no writer at all. EFFECT is the set of tables the ADOPT, PLATFORM_CONSUMER and HELD paths write
//                          (directly or through a pinned gateway), discovered and compared with the pinned set (ops.occurrence, the generic
//                          occurrence log, is the one exclusion), so each effect table's exact writer set is pinned.
//   CF-03 floor per path   every write path, every function that reads a review table, and every caller of a review gateway or approval primitive
//                          (pol.effect_approval_valid, pol.request_fully_approved, sas.independent_platform_approval: their callers pinned exactly)
//                          has a pinned role whose floor is verified in its catalog body: REVIEW (requester refusal + distinct-reviewer quorum),
//                          OPEN (derived quorum), ADOPT (gate named per path), HELD, AUD, PLATFORM_*, TRANSITION, NO_REVIEW_REF, SYNTHETIC_GENESIS
//                          (private DEMO fixtures, HELD without the live synthetic marker), RELEASE (returns an unspent reservation only), PLAN (draft
//                          activation plan only), EVIDENCE_REF, READ (no DML), PAYMENT_WRITER (private, pinned callers), APPROVAL_FINDER (private,
//                          reads only, its callers enforce what it finds) or TRIGGER (attached and enabled). Private helpers are not executable
//                          by an app role and every caller of one is itself pinned.
//   CF-04 trigger floor    the floor triggers (the only floor that also binds a direct writer) exist, are enabled, BEFORE on the pinned events,
//                          and their bodies carry the floor predicates (sas.require_published_plan_floor's reviewer <> publisher included); no
//                          surface trigger is disabled or replica-only; the floor primitives keep their bodies.
//   CF-05 privileges       every surface and effect table is owned by postgres; the only non-owner DML is c10_definer's pinned INSERT / UPDATE /
//                          column UPDATE; app roles hold none; no role but postgres is superuser/BYPASSRLS; no function disables triggers, changes
//                          role, alters a table or re-points search_path (K-130's one promotion helper excepted, pinned exactly); no rewrite rule or event trigger; SECURITY DEFINER only in api (plus three
//                          pinned trigger functions); no view, materialized view or foreign table carries a non-owner write grant or reads a
//                          surface or effect table (an auto-updatable view would be a write path with no function body).
//   CF-06 dynamic SQL      every function with dynamic EXECUTE (any form but EXECUTE FUNCTION/PROCEDURE, string literals blanked) is pinned and
//                          read-only (a dynamic write would hide from CF-02).
//   CF-07 scan integrity   every plpgsql/sql function runs with search_path exactly pg_catalog or pg_catalog, pg_temp (an unqualified write under a
//                          widened search_path is invisible to the DML pattern); no two of them share a name and argument count (the census map
//                          is keyed by name/arity); no function in another procedural language.
// Regex over function bodies is the census instrument: a harmless rewrite of a floor function fails here on purpose, so that a person re-reads
// the floor before the pin moves.
// DISCLOSED RESIDUAL (needs-control): a textual census cannot tell a live gateway call or predicate from one in a dead branch (IF false THEN
// ... END IF). Behaviour cases cover the review writers (CB-01/02), the review trigger (CB-03), the quorum and state triggers (CB-04), the
// _adopt_request gateway through a cut-down owning writer (CB-05), R-10 (CB-06) and the gateway call of DefineFiscalPeriod (CB-07). The other
// adoption, held and platform paths are verified textually only: api.adopt_request, api.publish_chart_of_accounts, api.publish_master_attribute, api.publish_budget,
// api.publish_credit_policy, api.reserve_headroom, api.transition_platform_subscription, api.publish_locale_policy, api.register_bank_account,
// api.record_manual_bank_tender, api.allocate_open_item, api.reverse_tender_allocation, api.manage_cash_shift, api.pay_supplier_in_cash, api.reverse_supplier_payment (ADOPT; the last seven are driven by their own B04 suites); api.activate_profile,
// api.transition_capability_assignment, api.post_journal (HELD); the PLATFORM_CONSUMER paths; and the trigger predicates not driven by CB-03..05.
// A dead branch around their gate is not detected here. Likewise the K-130 helper iam._promote_grantable_action is pinned in text only (CF-05):
// an ENABLE inside a dead branch is not detected here; tests/b03-c168-postgres.mjs C-01/C-06 check the trigger is enabled after the real promotion.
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
//   CB-07 DefineFiscalPeriod (an adoption path whose floor is its gateway call, no trigger on fin.fiscal_period checks the approval): with 1 of 2
//         approvals the native writer refuses (23514 request_not_approved) and writes no period, receipt or consumption; a fully approved request
//         is adopted by the same writer (control). Runs last: it arms this throwaway database's synthetic isolation marker and pins a synthetic
//         ES256 provider key.
// FIXTURES. Native wherever a writer exists. NON-NATIVE, disclosed: N-1 grants, memberships, scope decisions, the CB-07 legal entity, its ENTITY
// scope and leaf grant inserted by the database owner (as every B02 suite and tests/b04-s1-postgres.mjs); N-2 e_fixture.adopt_note, a cut-down
// variant of the owning-domain writer of tests/b02-request-lifecycle-postgres.mjs (not the same writer: it adopts through api._adopt_request and
// records one row; created AFTER the census, so it is not part of it); N-3 the CB-03/04/05 direct writes run inside rolled-back transactions.
// CLI: node tests/b02-c045-review-floor-census-postgres.mjs <socket-dir> <database>  -> one receipt JSON {c045_review_floor_census_postgres, failed, tests}
import {randomUUID as uuid,generateKeyPairSync} from 'node:crypto';
import {SignJWT,importJWK} from 'jose';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,decideFor,DAY} from './lib-settings-flow.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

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

// ================================================================ pinned census (the whole migration chain) ================================================================
const CORE=['pol.action_request','pol.approval_stage_assignment','pol.effect_subject','pol.review_decision','pol.review_intent_binding','pol.review_intent_consumption','pol.request_transition'];
const CONSUMER=['com.order_cancellation','com.return_case','fin.account_plan','inv.count_adjustment','inv.count_adjustment_line','inv.count_session','inv.disposition','inv.movement_reversal','inv.transfer_event','mdm.attribute_version','org.locale_policy','pol.effect_enforcement','pol.method_definition_command','pol.policy_version','pol.registered_definition',
  'pol.settings_adoption','pol.typed_definition_command','pro.capability_assignment_event','pro.capability_transition','sas.entitlement','sas.subscription_term_history',
  'sas.subscription_transition','sas.support_lifecycle_setting','sas.tenant_class_history','tre.credit_policy','pur.supplier_credit_note','pur.supplier_credit_reversal','pur.supplier_return'];
const AUD=['aud.discrepancy','aud.discrepancy_correction','aud.discrepancy_resolution','aud.verification_case'];
// platform-plane reviews and the records that consume them (reviewer <> actor at consumption, or reviewer <> requester at review)
const PLATFORM=['pol.capability','pol.capability_registration_review','sas.activation_policy_version','sas.independent_provisioning','sas.plan_publication',
  'sas.platform_command_review','sas.platform_subscription_renewal','sas.resource_degradation_policy','sas.resource_policy_request','sas.resource_policy_review',
  'sas.synthetic_lane_transition'];
// tables that reference a review but have no writer function (held producers; B03/B04/B06 later parts): only the database owner can write them
const STORAGE=['fin.asset_book_version','fin.asset_depreciation_slot','fin.asset_source_event_basis','fin.asset_source_member','fin.certified_source_line',
  'fin.consolidation_perimeter','fin.period_allocation_schedule','fin.period_reopen','fin.source_attribution_correction','fin.supplier_claim_recognition_basis',
  'inv.fefo_exception','inv.quality_inspection_review','inv.recall_case',
  'inv.recall_closure_event','inv.recall_disposition_event','inv.recall_scope_revision','mdm.identity_crosswalk','pay.bank_match_allocation',
  'pay.payroll_payment_reversal','pay.refund_attribution_correction','pol.configuration_assignment_event','pur.noninvoice_credit_basis','pur.purchase_advance_case',
  'pur.purchase_close','pur.supplier_claim_disposition','pur.supplier_qualification','sas.issuer_binding',
  'sas.owned_portfolio_membership','sas.platform_activation_review','sas.platform_configuration_receipt','sas.platform_configuration_source_member',
  'sas.platform_settlement','tre.commitment_purchase_basis','tre.commitment_restoration_binding','tre.fund_close','tre.funding_plan','tre.spend_attribution_correction'];
// review_id here is an EVIDENCE ARTIFACT (FK to ops.evidence_artifact), the cited review document of a lifecycle step, not a review decision; pinned
// column -> referenced table (a change of the FK, or a new matched column, fails CF-01). Their writers are pinned in CF-02 and checked in CF-03.
const EVIDENCE={'org.business_lifecycle':{review_id:'ops.evidence_artifact'},'org.site_lifecycle':{review_id:'ops.evidence_artifact'},
  'sas.tenant_lifecycle':{review_id:'ops.evidence_artifact'}};
// the column pattern matches 'preview': a simulation preview, no review reference (exact matched columns pinned; no FK into a review table)
// 176 (B05-5): approved_by of a price list is the member who published it (org.member), no review reference
const NAME_ONLY={'com.price_rule':['approved_by'],'pol.tracking_version':['preview_id'],'sim.impact_preview':['preview_evidence_id']};
// 151 (card #180 W4): approver_id is the person whose approval a cash payment carries (iam.principal), never a review reference: the table has no foreign
// key into a review table, and a CHECK keeps the approver apart from the person who paid. Its writers are the two private payment writers (CF-02, CF-03).
const APPROVER={'pay.tender':{cols:{approver_id:'iam.principal'},check:['tender_cash_other_approver','CHECK ((approver_id <> actor_id))']},
  'fin.expense_voucher':{cols:{approver_id:'iam.principal'},check:['expense_voucher_other_approver','CHECK ((approver_id <> actor_id))']},   // 167: a shop's running cost
  'fin.expense_reversal':{cols:{approver_id:'iam.principal'},check:['expense_reversal_other_approver','CHECK ((approver_id <> actor_id))']},   // 172: one that was taken back
  'pay.supplier_payment_reversal':{cols:{approver_id:'iam.principal'},check:['supplier_payment_reversal_other_approver','CHECK ((approver_id <> actor_id))']},   // 263: a payment to a supplier that was taken back
  'fin.expense_reclassification':{cols:{approver_id:'iam.principal'},check:['expense_reclassification_other_approver','CHECK ((approver_id <> actor_id))']}};   // 210: one that was moved to another account
// 113 (card #169 E1): review_id here can never hold a value: a CHECK pins it NULL (084 D-10, no Master target) and it has no foreign key. The
// table's one FK into a review table, posting_basis_request_id -> pol.action_request (the Q-2 MANUAL route), is NULL on every row while the MANUAL
// route is held by journal_manual_route_held (with journal_manual_names_request: a SUBLEDGER journal names no request). It is no longer STORAGE
// because the private journal engine writes it (writer and floor role pinned in CF-02 / CF-03: SYNTHETIC_ENGINE).
const NULL_REVIEW={'fin.journal':{check:'journal_review_unadmitted',fks:['pol.action_request'],held:['journal_manual_route_held',"CHECK ((posting_route = 'SUBLEDGER'::text))"]}};
// EFFECT: the tables written by the ADOPT, PLATFORM_CONSUMER and HELD paths (directly or through a pinned gateway), other than the surface itself.
// Their exact writer sets are pinned in CF-02 and every writer has a CF-03 role. ops.occurrence (the generic occurrence log every command appends
// to, no approval meaning) is the only excluded table.
const EFFECT=['com.return_line','fin.account','fin.account_role_assignment','fin.fiscal_period','fin.open_item','fin.open_item_allocation','inv.lot_expiry_correction','inv.stock_lot','mfg.bom','mfg.bom_line',
  'mfg.recipe_version','mfg.transform_input_line','mfg.transform_loss_line','mfg.transform_output_line','mfg.transformation','mfg.work_order','mfg.work_order_cancellation','mfg.yield','mfg.yield_output_line',
  'mfg.yield_reversal','mfg.yield_waste_line','ops.committed_effect_slot','ops.effect_binding','pay.bank_account','pol.capability_dependency','pol.option_value','pol.settings_publication','pro.activation_plan',
  'pro.capability_assignment','pur.purchase_line','pur.purchase_order','pur.receipt_evidence','pur.receipt_line','pur.supplier_credit_line','pur.supplier_return_line','sas.plan_version','sas.platform_subscription','tre.budget_envelope','tre.commitment_event',
  'tre.spend_commitment'];
const EFFECT_EXCLUDED=['ops.occurrence'];
const SURFACE=Object.fromEntries([...CORE.map(t=>[t,'CORE']),['ops.command_receipt','RECEIPT'],...CONSUMER.map(t=>[t,'CONSUMER']),...AUD.map(t=>[t,'AUD']),
  ...PLATFORM.map(t=>[t,'PLATFORM']),...STORAGE.map(t=>[t,'STORAGE']),...Object.keys(EVIDENCE).map(t=>[t,'EVIDENCE']),...Object.keys(NAME_ONLY).map(t=>[t,'NAME_ONLY']),
  ...Object.keys(NULL_REVIEW).map(t=>[t,'NULL_REVIEW']),...Object.keys(APPROVER).map(t=>[t,'APPROVER']),
  ...EFFECT.map(t=>[t,'EFFECT'])]);
const CLASSES=['CORE','RECEIPT','CONSUMER','AUD','PLATFORM','STORAGE','EVIDENCE','NAME_ONLY','NULL_REVIEW','APPROVER','EFFECT'];
// CF-01 column pattern and the review tables a foreign key is followed into (pinned, plus every table whose name has a word starting 'review';
// 'preview' is not one)
const REVIEW_COL='(review|approv|adopt|observer|decided_by)';
const REVIEW_FK=[...CORE,'pol.capability_registration_review','sas.platform_command_review','sas.platform_activation_review','sas.resource_policy_review',
  'sas.resource_policy_request','inv.quality_inspection_review','aud.verification_case','aud.discrepancy_resolution'];
const REVIEW_NAMED=['inv.quality_inspection_review','pol.capability_registration_review','pol.review_decision','pol.review_intent_binding','pol.review_intent_consumption',
  'sas.platform_activation_review','sas.platform_command_review','sas.resource_policy_review'];
// CF-03 discovery: readers of these tables are approval readers
const REVIEW_TABLES=['pol.review_decision','pol.action_request','sas.platform_command_review','pol.capability_registration_review','sas.resource_policy_review',
  'sas.resource_policy_request','aud.verification_case','aud.discrepancy_resolution','sas.platform_activation_review','inv.quality_inspection_review'];

// every function that writes a surface or effect table (ops.command_receipt and NAME_ONLY excepted), name/argument-count -> tables
const WRITERS={
  'api._adopt_request/10':['pol.action_request','pol.review_intent_consumption'],
  'api._enforce_native_effect/8':['pol.effect_enforcement'],
  'api._open_request/10':['pol.action_request','pol.approval_stage_assignment','pol.review_intent_binding'],
  'api._post_native_journal/9':['fin.journal'],                         // 113 E1: the private SUBLEDGER journal engine (review_id always NULL)
  'api._provision_business/11':['org.locale_policy'],
  'api._publish_locale/12':['org.locale_policy'],
  'api._publish_synthetic_account/5':['fin.account'],
  'api._publish_synthetic_fiscal_period/4':['fin.fiscal_period'],
  'api._site_event/14':['org.site_lifecycle'],
  'api._tenant_transition/15':['sas.tenant_lifecycle'],
  'api.activate_profile/10':['pro.activation_plan','pro.capability_assignment','pro.capability_assignment_event','pro.capability_transition'],
  'api.adopt_settings/5':['pol.settings_adoption'],
  'api.apply_resource_policy/2':['sas.resource_degradation_policy'],
  'api.apply_support_lifecycle/4':['sas.support_lifecycle_setting'],
  'api.assign_independent_check/8':['aud.verification_case'],
  'api.cancel_order/4':['com.order_cancellation'],                          // 180 C-268: a whole sale taken back, with its approval
  'api.return_supplier_goods/4':['pur.supplier_return','pur.supplier_return_line'],                   // 263 C-205: goods go back to a supplier, with their approval
  'api.reverse_supplier_credit_note/4':['fin.open_item_allocation','pur.supplier_credit_reversal'],   // 265 K-223: a supplier's credit note taken back, with its approval
  'api.recognize_supplier_credit_note/4':['fin.open_item_allocation','pur.supplier_credit_line','pur.supplier_credit_note'],   // 264 C-298: a supplier's credit note, with its approval
  'api.accept_return/4':['com.return_case','com.return_line'],              // 184 C-043: some goods of a sale come back, with their approval
  'api.approve_count_adjustment/4':['inv.count_adjustment','inv.count_adjustment_line'],   // 160 E6: C-209, the approved difference of a count
  'api.authorize_purchase/4':['pur.purchase_line','pur.purchase_order'],  // 135 K-149 (2): the order, C-024
  'api.cast_review/5':['pol.action_request','pol.approval_stage_assignment','pol.review_decision'],
  'api.compose_profile/8':['pro.activation_plan'],
  'api.define_fiscal_period/4':['fin.fiscal_period'],
  'api.preview_activation/4':['pro.activation_plan'],
  'api.provision_independent_tenant/5':['sas.independent_provisioning','sas.tenant_class_history'],
  'api.publish_budget/4':['tre.budget_envelope'],
  'api.publish_chart_of_accounts/4':['fin.account','fin.account_plan'],
  'api.publish_credit_policy/4':['tre.credit_policy'],
  'api.publish_master_attribute/4':['mdm.attribute_version'],
  'api.publish_platform_plan/13':['sas.plan_publication','sas.plan_version'],
  'api.publish_settings/11':['pol.policy_version','pol.settings_publication'],
  'api.register_capability/9':['pol.capability','pol.capability_dependency'],
  'api.register_definition/7':['pol.registered_definition'],
  'api.register_method_definition/7':['pol.method_definition_command','pol.registered_definition'],
  'api.register_method_definition/8':['pol.registered_definition','pol.typed_definition_command'],
  'api.record_direct_purchase/4':['pur.purchase_line','pur.purchase_order'],   // 141 K-138: goods bought without an order, the order and its receipt at once
  'api.record_count/4':['inv.count_session'],                            // 160 E6: C-031, a count names its counter; it approves nothing
  'api.record_disposition/4':['inv.disposition'],                         // 159 E5: C-033, waste with its approval
  'api.record_receipt_evidence/4':['inv.stock_lot','pur.purchase_order','pur.receipt_evidence','pur.receipt_line'],   // 137 E4: C-025, the goods of an approved order
  'pur.order_state_after_reversal/0':['pur.purchase_order'],              // 137 E4: only the state, after a receipt was reversed
  'api.release_commitment/4':['ops.committed_effect_slot','ops.effect_binding','tre.commitment_event'],
  'api.renew_platform_subscription/8':['sas.entitlement','sas.platform_subscription','sas.platform_subscription_renewal','sas.subscription_term_history'],
  'api.request_action/10':['pol.action_request','pol.approval_stage_assignment','pol.review_intent_binding'],
  'api.request_method_definition/11':['pol.method_definition_command'],
  'api.request_method_definition/12':['pol.typed_definition_command'],
  'api.request_resource_policy/8':['sas.resource_policy_request'],
  'api.reserve_headroom/4':['ops.committed_effect_slot','ops.effect_binding','tre.commitment_event','tre.spend_commitment'],
  'api.resolve_discrepancy/8':['aud.discrepancy','aud.discrepancy_correction','aud.discrepancy_resolution'],
  'api.retire_pack/6':['pro.capability_assignment','pro.capability_assignment_event','pro.capability_transition'],
  'api.reverse_stock_movement/4':['inv.movement_reversal'],             // 123 E8 (K-130): the approved reversal, one row per reversed movement
  'api.review_action/12':['pol.action_request','pol.approval_stage_assignment','pol.review_decision'],
  'api.request_effect_review/7':['pol.effect_subject'],                   // 134 K-156: the document of a money approval
  'api.review_capability_registration/6':['pol.capability_registration_review'],
  'api.review_platform_command/6':['sas.platform_command_review'],
  'api.review_resource_policy/4':['sas.resource_policy_review'],
  'api.transition_activation_lane/6':['sas.activation_policy_version','sas.synthetic_lane_transition'],
  'api.transition_business_lifecycle/11':['org.business_lifecycle'],
  'api.transition_capability_assignment/11':['pro.capability_assignment','pro.capability_assignment_event','pro.capability_transition'],
  'api.transition_platform_subscription/14':['sas.entitlement','sas.platform_subscription','sas.subscription_term_history','sas.subscription_transition'],
  'api.transition_request/7':['pol.action_request','pol.approval_stage_assignment','pol.request_transition'],
  'fin._register_chart_definition/8':['pol.registered_definition'],
  'api._post_supplier_payment/6':['pay.tender'],                         // 144 W3: the private writer of a bank payment (no approver)
  'api._post_supplier_cash_payment/8':['pay.tender'],                    // 151 W4: the private writer of a cash payment (approver_id)
  'api.commit_order/4':['fin.open_item'],                                   // 177 C-040: a sale and what the customer owes for it (no approver; a price below the list has its limit)
  'api.record_cash_tender/4':['fin.open_item','fin.open_item_allocation','pay.tender'],   // 178 C-260: cash from a customer, and what the customer leaves with us (no approver)
  'api.record_verified_refund/4':['fin.open_item_allocation','pay.tender'],  // 181 C-262: cash given back (approver_id)
  'api._use_customer_advance/6':['fin.open_item_allocation'],               // 190: a customer's own advance pays the customer's bill
  'api._post_payment_effects/13':['fin.open_item_allocation'],              // 144 W3
  'api._post_advance_use/6':['fin.open_item_allocation'],                   // 149
  'api._reverse_supplier_payment_allocation/6':['fin.open_item_allocation'],   // 144 W3
  'api.record_operating_expense/4':['fin.expense_voucher','fin.open_item','pay.tender'],   // 167 C-318: a running cost, its voucher (approver_id) and what paid it, or what is owed
  'api.reclassify_operating_expense/4':['fin.expense_reclassification'],   // 210 K-185 (6), C-326: a running cost moved to another expense account (approver_id)
  'api.reverse_operating_expense/4':['fin.expense_reversal','pay.tender'],   // 172 K-167 (8): a running cost taken back (approver_id), and the money put back into a drawer
  'api.reverse_supplier_payment/4':['pay.supplier_payment_reversal','pay.tender'],   // 263 C-329 (K-213): a payment to a supplier taken back (approver_id), and the money that came in
  // fin.open_item is an effect table since 167, whose command writes one itself; the two private writers it had before
  'api._post_supplier_invoice_match/6':['fin.open_item'],                // 143 W2: what is owed for a supplier's bill
  'api._w3_advance_item/6':['fin.open_item'],                            // 144 W3: what a supplier holds of ours
  'api.register_bank_account/4':['pay.bank_account'],                    // 147 C-314
  'api.correct_lot_expiry/4':['inv.lot_expiry_correction'],                 // 194 K-171 (1): the expiry date of a lot, C-319
  'api.publish_recipe_bom/4':['mfg.bom','mfg.bom_line','mfg.recipe_version'],   // 196 B5-1 (K-150): a recipe version and its list of materials, C-211
  'api.release_work_order/4':['mfg.work_order'],                        // 213 B5-2: an order, C-035; the state of an order is written by the three below
  'api.consume_inputs/4':['mfg.work_order'],                            // 213 B5-2: materials taken, C-036
  'api.record_yield/4':['mfg.work_order','mfg.yield','mfg.yield_output_line','mfg.yield_waste_line'],   // 214 B5-2: the goods an order made, C-037
  'api._made_lot/5':['inv.stock_lot'],                                  // 214 B5-2: the lot of goods that were made, private, for the two above and below
  'api.transform_lot/4':['mfg.transform_input_line','mfg.transform_loss_line','mfg.transform_output_line','mfg.transformation'],   // 215 B5-2: goods that become other goods, C-038
  'api._post_transfer_event/11':['inv.transfer_event'],                  // 224 W-03: what became of goods that were sent, private, for ConfirmReceipt and SettleTransfer
  'api.reverse_yield/4':['mfg.work_order','mfg.yield_reversal'],          // 216 K-174 (5): a yield taken back
  'api.cancel_work_order/4':['mfg.work_order','mfg.work_order_cancellation'],   // 216 K-174 (5): an order closed with nothing in the pot
  'api.set_account_role/4':['fin.account_role_assignment'],              // 124 K-149 (1): the account roles of an entity, C-312
  'api.set_business_option/4':['pol.option_value'],                     // 165 K-162 (1): the options of a business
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
const AUD_TABLE={'api.assign_independent_check/8':'aud.verification_case','api.resolve_discrepancy/8':'aud.discrepancy_resolution'};
// role -> pinned functions; each role's verifier runs against the catalog
const ROLE={
  REVIEW:['api.cast_review/5','api.review_action/12'],
  // 134 (K-156): asks through the OPEN path and keeps the asked document; it brings no quorum, amount or digest of its own
  ASK:['api.request_effect_review/7'],
  // 135: finds the approved request a command stands on; it decides nothing, its callers enforce it
  LOOKUP:['api._approved_ceiling/6','api._approved_request/7'],
  // 138 (K-156 (5)): shows which approved requests the 056 gate would still take. It decides nothing: private, writes nothing, and every caller is
  // a console read that writes nothing and calls no writer and no gateway of its own (checked below)
  LISTER:['api._ui_open_effects/2','api._ui_open_requests/3'],
  // 242 (K-195 (5)): the word a page shows for a request, "ask again" where the approver may not approve now. It decides nothing: private, writes nothing,
  // asks only whether the approvers still stand, and every caller is a read that writes nothing (checked below)
  STATE_WORD:['api._ui_request_state/3'],
  OPEN_CORE:['api._open_request/10'],
  OPEN:['api.request_action/10','api.request_definition_registration/7','api.request_effect_approval/9','api.request_method_definition/11',
    'api.request_method_definition/12','api.request_policy_publication/10','api.request_support_lifecycle/6','fin._request_chart_definition/12'],
  GATE:['api._adopt_request/10','pol.effect_approval_valid/12','api._enforce_native_effect/8','api._consume_native_effect_approval/9'],
  // 218 (K-185 (8)): whether the people who approved may still approve; reads only, and stands behind every use of a vote (checked below)
  STANDING:['pol.approvers_current/3'],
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
  // private DEMO fixtures of the two S1 effects: no app role, no caller, HELD outside a live synthetic isolation marker (b04-s1 F-05/F-10)
  SYNTHETIC_GENESIS:['api._publish_synthetic_account/5','api._publish_synthetic_fiscal_period/4'],
  // 113 (card #169 E1): the private SUBLEDGER journal engine: no app role, its callers pinned in ENGINE_CALLERS (116 E2: the private stock engine;
  // each later subledger writer is pinned there when it lands), HELD outside a live synthetic isolation marker, the journal it writes names no
  // request and no review
  SYNTHETIC_ENGINE:['api._post_native_journal/9'],
  // the private writers of pay.tender and fin.open_item: pinned with the other purchase and payment writers (W2W3_WRITERS)
  PAYMENT_WRITER:['api._post_supplier_payment/6','api._post_supplier_cash_payment/8','api._post_supplier_invoice_match/6','api._w3_advance_item/6'],
  // the private writers of an allocation: a supplier's payment, the use of an advance of either side and a correction (W2W3_WRITERS as well)
  ALLOCATION_WRITER:['api._post_payment_effects/13','api._post_advance_use/6','api._reverse_supplier_payment_allocation/6','api._use_customer_advance/6'],
  // 178 C-260: cash that comes in from a customer needs no second person (K-163 (5)); it names no approver and consumes no approval
  CASH_IN:['api.record_cash_tender/4'],
  // 177 C-040: a sale over the counter needs no second person either (K-163 (5), K-168): prices come from the approved list and a discount has its limit
  SALE:['api.commit_order/4'],
  // 152: finds the approved request that a command then hands to api._enforce_native_effect; reads only, decides nothing
  APPROVAL_FINDER:['api._approved_request_without/8'],
  // 168 (K-162 (3)): takes what the finder found and refuses it when an involved person voted; reads only, and its callers enforce the request it returns
  APPROVAL_CHECK:['api._payment_approval/8'],
  // 168: who approved a payment that is already recorded; reads only. 171: the payment page also asks, to say which bills an advance never pays; it writes nothing
  APPROVER_READ:['api._payment_approved_by/2','api._supplier_credit_approved_by/2'],   // 264: the same question about a supplier's credit note
  // ReleaseCommitment: returns the unspent remainder of a commitment reserved through the ADOPT-gated ReserveHeadroom (lowers exposure, consumes no
  // approval); it never writes the commitment or the envelope, and CONSUME (actual spend) is HELD
  RELEASE:['api.release_commitment/4'],
  // ComposeProfile / PreviewActivation: draft an activation plan (no capability is assigned); activation itself is ActivateProfile, whose supersede
  // review is HELD
  PLAN:['api.compose_profile/8','api.preview_activation/4'],
  // 160 E6: RecordCount stores what was counted and who counted; it books nothing. The difference is C-209 (ADOPT), which refuses the counter
  COUNT:['api.record_count/4'],
  // 213 B5-2: an order is opened, its materials leave the shelf: both write the order (state, version) and consume no approval. What an order may make
  // or take is the adopted recipe (ADOPT), a departure from it is judged at RecordYield (ADOPT), which alone completes an order
  ORDER_STEP:['api.consume_inputs/4','api.release_work_order/4'],
  // 214 B5-2: opens or finds the lot of goods that were made; it decides nothing, its two callers are ADOPT
  LOT_OPENER:['api._made_lot/5'],
  // 224 W-03: writes a receipt, which needs no approval, or a settlement, whose approval its caller consumed; it decides nothing
  TRANSFER_WRITER:['api._post_transfer_event/11'],
  // lifecycle steps citing a review document (an evidence artifact of the tenant), not a review decision
  EVIDENCE_REF:['api.transition_business_lifecycle/11','api._site_event/14','api._tenant_transition/15'],
  READ:['api.ui_transformations/5','api.ui_recipes/5','api.ui_lots/4','api._ui_business_steps/6','api._ui_day_steps/7','api._ui_rule_task/2','api._ui_vote_void/4','api.chart_definitions/4','api.lot_expiry_dates/3','api.support_lifecycle/3','api.ui_account_roles/4','api.ui_b04_books/3','api.ui_b04_effect_basis/5','api.ui_bank_accounts/4','api.ui_business_options/4','api.ui_b04_treasury/3','api.ui_method_definitions/4','api.ui_my_requests/3','api.ui_opening_plan/4','api.ui_review_queue/3','api.ui_review_subject/4','api.ui_sale/4','api.ui_sales_counter/6','api.ui_stock_counts/5','api.ui_stock_documents/9','api.ui_stock_places/5','api.ui_stock_transfers/5','api.ui_work_orders/6','api.resource_policy/1',
    'sas.owned_config_source_digest/7','sas.owned_config_source_spec/1','sas.owned_review_basis/10'],
  // 188: a return after the last day of the business is refused; it reads when the approval was asked for
  TRIGGER:['com.check_return_in_time/0','aud.check_discrepancy/0','aud.check_discrepancy_correction/0','aud.check_discrepancy_resolution/0','ops.require_provision_tenant_completion/0',
    'ops.require_typed_adoption_receipt/0','pol.require_apply_consumption_basis/0','pol.require_binding_basis/0','pol.require_consumption_stages/0','pol.require_current_approvers/0','pol.require_current_initial_review_membership/0',
    'pol.require_enforcement_current/0','pol.guard_effect_subject_insert/0','pur.order_state_after_reversal/0',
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
  'api.publish_master_attribute/4':{via:'api._adopt_request'},   // 112 (K-130)
  'api.publish_budget/4':{via:'api._enforce_native_effect'},
  'api.approve_opening/4':{via:'api._enforce_native_effect'},      // 119 E3 (K-130): C-22 opening stock posting, the 056 effect approval
  'api.cancel_order/4':{via:'api._enforce_native_effect'},         // 180 C-268: an approval of exactly this sale taken back
  'api.record_verified_refund/4':{via:'api._enforce_native_effect'},   // 191 C-262: a customer's advance given back, an approval of exactly this rest
  'api.return_supplier_goods/4':{via:'api._enforce_native_effect'},   // 263 C-205: always with an approval of exactly this return
  'api.reverse_supplier_credit_note/4':{via:'api._enforce_native_effect'},   // 265 K-223: always with an approval of exactly this reversal
  'api.recognize_supplier_credit_note/4':{via:'api._enforce_native_effect'},   // 264 C-298: always with an approval of exactly this credit note
  'api.accept_return/4':{via:'api._enforce_native_effect'},        // 184 C-043: an approval of exactly these goods coming back
  'api.record_direct_purchase/4':{via:'api._enforce_native_effect'},   // 141 K-138: always with an approval of its own
  'api.approve_count_adjustment/4':{via:'api._enforce_native_effect'},   // 160 E6: C-209, always with an approval, never by the counter
  'api.record_disposition/4':{via:'api._enforce_native_effect'},       // 159 E5: C-033, always with an approval of its own
  'api.record_receipt_evidence/4':{via:'api._enforce_native_effect'},  // 137 E4: C-025; an approval of its own only above the order
  'api.authorize_purchase/4':{via:'api._enforce_native_effect'},    // 135 K-149 (2): C-024, the 056 effect approval
  'api.reverse_stock_movement/4':{via:'api._adopt_request'},        // 123 E8 (K-130): C-210, adopted by its requester
  'api.correct_lot_expiry/4':{via:'api._adopt_request'},            // 194 K-171 (1): C-319, a lot's date, always with another person, adopted by its requester
  'api.set_account_role/4':{via:'api._adopt_request'},              // 124 K-149 (1): C-312, a change of an account role, adopted by its requester
  'api.register_bank_account/4':{via:'api._adopt_request'},         // 147 K-161: C-314, a bank account, adopted by its requester
  'api.record_manual_bank_tender/4':{via:'api._enforce_native_effect'},   // 148 C-261
  'api.pay_supplier_in_cash/4':{via:'api._enforce_native_effect'},       // 252 C-328 (K-212): a supplier's bills paid out of a drawer; whose vote does not count is asked by api._payment_approval (168)
  'api.reverse_supplier_payment/4':{via:'api._enforce_native_effect'},   // 263 C-329 (K-213): a payment to a supplier taken back; whose vote does not count is asked by api._payment_approval (168)
  'api.allocate_open_item/4':{via:'api._enforce_native_effect'},    // 149 C-202
  'api.reverse_tender_allocation/4':{via:'api._enforce_native_effect'},   // 248 C-263
  // 167 C-318: always with an approval; a vote of an involved person does not count
  'api.record_operating_expense/4':{via:'api._enforce_native_effect',extra:/IF\s+v\.involved\s+IS\s+NOT\s+FALSE\s+THEN\s+RAISE\s+EXCEPTION\s+'expense_same_person'/},
  // 172 and 210: the same, and a vote of who recorded the expense does not count either
  'api.reclassify_operating_expense/4':{via:'api._enforce_native_effect',extra:/IF\s+v\.involved\s+IS\s+NOT\s+FALSE\s+THEN\s+RAISE\s+EXCEPTION\s+'expense_reclassification_same_person'/},
  'api.reverse_operating_expense/4':{via:'api._enforce_native_effect',extra:/IF\s+v\.involved\s+IS\s+NOT\s+FALSE\s+THEN\s+RAISE\s+EXCEPTION\s+'expense_reversal_same_person'/},
  // 152 C-201: only the posting of a counted difference is approved; a vote of an involved person does not count
  'api.manage_cash_shift/4':{via:'api._enforce_native_effect',extra:/IF\s+v\.involved\s+IS\s+NOT\s+FALSE\s+THEN\s+RAISE\s+EXCEPTION\s+'cash_shift_same_person'/},
  'api.set_business_option/4':{via:'api._adopt_request'},           // 165 K-162 (1): a change that loosens a control, adopted by its requester (a change that does not needs no request)
  'api.publish_recipe_bom/4':{via:'api._adopt_request'},            // 196 B5-1 (K-150 (7)): C-211, a recipe, adopted by its requester
  'api.record_yield/4':{via:'api._enforce_native_effect'},          // 214 B5-2: C-037, the 056 effect approval when the recipe was not followed
  'api.transform_lot/4':{via:'api._enforce_native_effect'},         // 215 B5-2: C-038, the 056 effect approval, always
  'api.reverse_yield/4':{via:'api._enforce_native_effect',extra:/RAISE EXCEPTION 'yield_reversal_approved_by_its_writer'/},   // 216 K-174 (5): always, and never by whoever wrote the yield
  'api.settle_transfer/4':{via:'api._enforce_native_effect',extra:/RAISE EXCEPTION 'transfer_settled_by_a_handler'/},   // 224 W-03: always, and never by whoever sent or received the goods
  'api.cancel_work_order/4':{via:'api._adopt_request'},             // 216 K-174 (5): always, adopted by its requester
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
  'api._require_platform_review','api._publish_locale','api._provision_business','fin._request_chart_definition','fin._register_chart_definition',
  'pol.effect_approval_valid','pol.request_fully_approved','pol.approvers_current','sas.independent_platform_approval'];
// the approval primitives: their callers are pinned exactly (a new caller is a new adoption or review path)
// the private subledger engines and their only callers (116, card #170 E2: api._post_stock_movement posts its journal through the E1 engine;
// the stock engine itself is private, writes no review column and is called by C-22 ApproveOpening r1 (119), C-210 ReverseStockMovement r1 (123), C-025 RecordReceiptEvidence r1 (137), C-206 IssueStock r1, C-033 RecordDisposition r1 (159), C-209 ApproveCountAdjustment r1 (160), C-040 CommitOrder (177), C-268 CancelOrder (180) C-043 AcceptReturn (184) and C-205 ReturnSupplierGoods (263) only; the last one and C-210 also post the difference between a return and the average)
const ENGINE_CALLERS={'api._post_native_journal/9':['api._post_advance_use/6','api._post_cash_count_difference/6','api._post_payment_effects/13','api._post_stock_movement/7','api._post_supplier_invoice_match/6','api._post_transfer_event/11','api._reverse_supplier_payment_allocation/6','api._use_customer_advance/6','api.accept_return/4','api.cancel_order/4','api.commit_order/4','api.reclassify_operating_expense/4','api.recognize_supplier_credit_note/4','api.record_cash_tender/4','api.record_operating_expense/4','api.record_verified_refund/4','api.record_yield/4','api.return_supplier_goods/4','api.reverse_operating_expense/4','api.reverse_stock_movement/4','api.reverse_supplier_credit_note/4','api.reverse_supplier_payment/4','api.reverse_yield/4'],'api._post_stock_movement/7':['api._post_transfer_event/11','api.accept_return/4','api.approve_count_adjustment/4','api.approve_opening/4','api.cancel_order/4','api.commit_order/4','api.consume_inputs/4','api.dispatch_stock/4','api.issue_stock/4','api.record_disposition/4','api.record_receipt_evidence/4','api.record_yield/4','api.return_inputs/4','api.return_supplier_goods/4','api.reverse_stock_movement/4','api.reverse_yield/4','api.transform_lot/4']};   // 119 E3, 123 E8 and 137 E4: the public writers on the stock engine; 177 and 178: a counter sale and the cash for it need no second person (K-163 (5), for control; the price list is approved and the discount has a limit); 180 and 181: the sale taken back has its approval, the money given back is bound to it; 190: a customer's own advance pays the customer's bill, called by allocate_open_item alone
// the private purchase and payment writers and their only callers: 143 (card #178 W2) a supplier's bill; 144 (#179 W3) a bank payment, its effects and a
// corrected allocation; 149 the use of an advance; 150 and 151 (#180 W4) a cashier's drawer, a handover, a counted difference and a cash payment. They call
// no gateway and consume no approval: the public command that calls them does (ADOPT), or needs none (145 MatchSupplierInvoice, 146 ResolveInvoiceMatch,
// 152 RecordCashHandover). 257 (K-212) calls the payment in cash (151).
const W2W3_WRITERS={'api._post_supplier_invoice_match/6':['api.match_supplier_invoice/4','api.resolve_invoice_match/4'],'api._post_supplier_payment/6':['api.record_manual_bank_tender/4'],
  'api._reverse_supplier_payment_allocation/6':['api.reverse_tender_allocation/4'],'api._post_payment_effects/13':['api._post_supplier_cash_payment/8','api._post_supplier_payment/6'],'api._post_advance_use/6':['api.allocate_open_item/4'],
  'api._record_cash_shift_action/5':['api.manage_cash_shift/4'],'api._record_cash_handover/5':['api.record_cash_handover/4'],'api._post_cash_count_difference/6':['api.manage_cash_shift/4'],
  'api._post_supplier_cash_payment/8':['api.pay_supplier_in_cash/4'],'api._w3_advance_item/6':['api._post_payment_effects/13','api._reverse_supplier_payment_allocation/6','api.recognize_supplier_credit_note/4'],'api._use_customer_advance/6':['api.allocate_open_item/4']};
// these four run as their caller (SECURITY INVOKER) and leave the live marker to it, or to the caller of that caller; every other writer refuses outside a live marker itself
const W2W3_HELPERS=['api._post_advance_use/6','api._post_payment_effects/13','api._use_customer_advance/6','api._w3_advance_item/6'];
const PRIMITIVE_CALLERS={
  'pol.effect_approval_valid':['api._approved_ceiling/6','api._approved_request/7','api._approved_request_without/8','api._enforce_native_effect/8','api._ui_open_effects/2','api._ui_open_requests/3','pol.require_enforcement_current/0'],
  'pol.request_fully_approved':['api._adopt_request/10','api.cast_review/5','api.review_action/12','ops.require_typed_adoption_receipt/0','pol.effect_approval_valid/12',
    'pol.require_consumption_stages/0','pol.require_native_definition/0','pol.require_native_publication/0','pol.require_request_transition/0',
    'sas.require_reviewed_support_lifecycle/0'],
  'pol.approvers_current':['api._ui_request_state/3','pol.effect_approval_valid/12','pol.require_current_approvers/0'],
  'sas.independent_platform_approval':['api._require_platform_review/5'],
};
// private helpers: never executable by an app role or PUBLIC (only reachable through a pinned caller)
const PRIVATE=['api._open_request/10','api._adopt_request/10','api._enforce_native_effect/8','api._consume_native_effect_approval/9','api._consume_effect_approval/7',
  'api._provision_business/11','api._publish_locale/12','fin._request_chart_definition/12','fin._register_chart_definition/8','api._require_platform_review/5',
  'api._publish_synthetic_account/5','api._publish_synthetic_fiscal_period/4','api._site_event/14','api._tenant_transition/15'];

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
  ['sas.plan_publication','published_plan_floor','sas.require_published_plan_floor','I',[/rv\.decision\s*<>\s*'APPROVE'\s+OR\s+rv\.reviewer_id\s*=\s*NEW\.publisher_id\s+OR/]],
];
// floor primitives: their bodies are pinned (a weaker primitive weakens every path that calls it)
const PRIMITIVES={
  'pol.request_fully_approved/2':[/SELECT\s+EXISTS\s+\(SELECT\s+1\s+FROM\s+pol\.approval_stage_assignment\s+s\s+WHERE\s+s\.tenant_id\s*=\s*p_tenant\s+AND\s+s\.request_id\s*=\s*p_request\)\s+AND\s+NOT\s+EXISTS\s+\(SELECT\s+1\s+FROM\s+pol\.approval_stage_assignment\s+s\s+WHERE\s+s\.tenant_id\s*=\s*p_tenant\s+AND\s+s\.request_id\s*=\s*p_request\s+AND\s+s\.state\s*<>\s*'APPROVED'\)\s*$/],
  'pol.quorum_of/1':[/~ '\^\[1-9\]\[0-9\]\?\$'::text\)/,/::integer >= 1\) AND \(\(\(p_parameters ->> 'required_reviewer_count'::text\)\)::integer <= 20\)/],
  'pol.require_quorum/2':[/IF\s+p_derived\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'review_quorum_not_configured'/,/p_stated\s+IS\s+DISTINCT\s+FROM\s+p_derived\s+THEN\s+RAISE\s+EXCEPTION\s+'review_quorum_mismatch'/],
  'aud.effective_independence/2':[/CASE\s+WHEN\s+f\.m\s+THEN\s+'ANOTHER_PERSON'\s+WHEN\s+s\.id\s+IS\s+NOT\s+NULL\s+THEN\s+s\.mode\s+ELSE\s+'ANOTHER_PERSON'\s+END/,
    /CASE\s+WHEN\s+f\.m\s+THEN\s+'MANDATORY_FLOOR'\s+WHEN\s+s\.id\s+IS\s+NOT\s+NULL\s+THEN\s+'SETTING'\s+ELSE\s+'DEFAULT'\s+END/],
  'pol.effect_approval_valid/12':[/AND\s+pol\.approvers_current\(p_tenant,\s*r\.id,\s*p_at\)/,/r\.state\s*=\s*'APPROVED'/,G.FULLY_APPROVED,/p_independent\s+AND\s+\(d\.reviewer_id\s*=\s*r\.requested_by\s+OR\s+d\.reviewer_id\s*=\s*p_actor\)/],
  'sas.independent_platform_approval/4':[/r\.decision\s*=\s*'APPROVE'::text/,/r\.reviewer_id\s*<>\s*independent_platform_approval\.p_actor/],
};
// the only non-owner DML on the surface (table -> sorted 'role:PRIVILEGE[(column)]')
const DML_ACL=Object.fromEntries(Object.entries(SURFACE).map(([t,c])=>[t,c==='STORAGE'?[]:['c10_definer:INSERT']]));
for(const t of ['pol.action_request','pol.approval_stage_assignment'])DML_ACL[t]=['c10_definer:INSERT','c10_definer:UPDATE'];
DML_ACL['sas.entitlement']=['c10_definer:INSERT','c10_definer:UPDATE(state)','c10_definer:UPDATE(updated_at)','c10_definer:UPDATE(valid_to)','c10_definer:UPDATE(version)'];
DML_ACL['sas.subscription_term_history']=['c10_definer:INSERT','c10_definer:UPDATE(state)','c10_definer:UPDATE(term_end)'];
for(const t of ['pro.activation_plan','sas.platform_subscription'])DML_ACL[t]=['c10_definer:INSERT','c10_definer:UPDATE'];
DML_ACL['pur.purchase_order']=['c10_definer:INSERT','c10_definer:UPDATE(state)','c10_definer:UPDATE(updated_at)','c10_definer:UPDATE(version)'];   // 137: the state follows the receipts
DML_ACL['mfg.work_order']=['c10_definer:INSERT','c10_definer:UPDATE(state)','c10_definer:UPDATE(updated_at)','c10_definer:UPDATE(version)'];   // 213: the state follows the steps
DML_ACL['pro.capability_assignment']=['c10_definer:INSERT','c10_definer:UPDATE(updated_at)','c10_definer:UPDATE(valid_to)','c10_definer:UPDATE(version)'];
DML_ACL['aud.discrepancy']=['c10_definer:UPDATE(state)','c10_definer:UPDATE(updated_at)','c10_definer:UPDATE(version)'];   // no function opens one (held producer); ResolveDiscrepancy only sets it RESOLVED
// SECURITY DEFINER outside api (trigger functions that read the settings audit / enforcement history across RLS)
const DEFINER_OUTSIDE_API=['pol.require_enforcement_current/0','pol.require_settings_audit/0','pol.require_settings_audit_matches/0'];
// dynamic SQL: read-only existence probes of a registered subject table
const DYNAMIC={'aud.check_discrepancy/0':/EXECUTE\s+format\('SELECT EXISTS \(SELECT FROM %s s WHERE s\.tenant_id=\$1 AND s\.id=\$2\)'/,
  'aud.evidence_subject_check/6':/EXECUTE\s+format\('SELECT EXISTS \(SELECT FROM %s s WHERE s\.tenant_id=\$1 AND s\.id=\$2\)'/};

// ================================================================ catalog ================================================================
const SYS=`n.nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND n.nspname !~ '^pg_temp' AND n.nspname !~ '^pg_toast'`;
// Function bodies are scanned AFTER their comments are removed (-- and nested /* */, outside string literals, quoted identifiers and dollar
// quotes): a commented-out gateway call or predicate does not count. `body` keeps the text (string literals included) for the floor predicates;
// `norm` also drops the quotes of plain identifiers and the blanks around a qualifying dot (discovery of writes, calls and approval reads);
// `code` additionally blanks every string literal (the EXECUTE scan, so that a literal 'EXECUTE' is no dynamic SQL).
const scrub=(src,blank)=>{let o='',i=0;const n=src.length,idc=/[A-Za-z0-9_$]/;
  while(i<n){const c=src[i],d=src[i+1];
    if(c==='-'&&d==='-'){const j=src.indexOf('\n',i);i=j<0?n:j;o+=' ';continue;}
    if(c==='/'&&d==='*'){let depth=1,j=i+2;while(j<n&&depth){if(src[j]==='/'&&src[j+1]==='*'){depth++;j+=2;}else if(src[j]==='*'&&src[j+1]==='/'){depth--;j+=2;}else j++;}i=j;o+=' ';continue;}
    if(c==="'"){const e=/[eE]/.test(src[i-1]??'')&&!idc.test(src[i-2]??'');let j=i+1;
      while(j<n){if(e&&src[j]==='\\'){j+=2;continue;}if(src[j]==="'"){if(src[j+1]==="'"){j+=2;continue;}break;}j++;}
      o+=blank?"''":src.slice(i,j+1);i=j+1;continue;}
    if(c==='"'){let j=i+1;while(j<n){if(src[j]==='"'){if(src[j+1]==='"'){j+=2;continue;}break;}j++;}o+=src.slice(i,j+1);i=j+1;continue;}
    if(c==='$'&&!idc.test(src[i-1]??'')){const m=/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(src.slice(i,i+64));
      if(m){const e=src.indexOf(m[0],i+m[0].length);const j=e<0?n:e+m[0].length;o+=blank?"''":src.slice(i,j);i=j;continue;}}
    o+=c;i++;}
  return o;};
const normIdent=s=>s.replace(/"([a-z_][a-z0-9_]*)"/g,'$1').replace(/([a-z0-9_])\s*\.\s*([a-z_])/gi,'$1.$2');
const FNS=await admin.unsafe(`SELECT n.nspname||'.'||p.proname AS nm, n.nspname||'.'||p.proname||'/'||p.pronargs AS fn, p.oid::regprocedure::text AS sig, p.prosecdef AS sd,
    pg_get_userbyid(p.proowner) AS owner, p.prorettype='trigger'::regtype AS trg, l.lanname AS lang, p.proconfig AS cfg,
    CASE WHEN p.prosqlbody IS NOT NULL THEN pg_get_function_sqlbody(p.oid) ELSE p.prosrc END AS raw,
    has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS w_exec, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') AS r_exec,
    (p.proacl IS NULL OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0)) AS public_exec,
    EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner AND a.privilege_type='EXECUTE') AS nonowner_exec
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE ${SYS} ORDER BY 2, 3`);
const SCANNED=new Set(['plpgsql','sql']);
const DML=/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?("?[a-z_][a-z0-9_]*"?\s*\.\s*"?[a-z_][a-z0-9_]*"?)/gi;
const CALL=/(?<![a-z0-9_$."])("?[a-z_][a-z0-9_]*"?\s*\.\s*"?[a-z_][a-z0-9_]*"?)\s*\(/gi;
const qname=s=>s.replace(/["\s]/g,'').toLowerCase();
for(const f of FNS){f.writes=new Set();f.calls=new Set();
  const scan=SCANNED.has(f.lang);
  f.body=scan?scrub(f.raw,false):f.raw;f.norm=scan?normIdent(f.body):'';f.code=scan?normIdent(scrub(f.raw,true)):'';
  if(!scan)continue;
  for(const m of f.norm.matchAll(DML))f.writes.add(qname(m[2]));
  for(const m of f.norm.matchAll(CALL))f.calls.add(qname(m[1]));}
const BY=new Map(FNS.map(f=>[f.fn,f]));
const byName=nm=>FNS.filter(f=>f.nm===nm);
const callersOf=nm=>FNS.filter(f=>f.calls.has(nm)&&f.nm!==nm).map(f=>f.fn).sort();
const TRG=await admin.unsafe(`SELECT g.tgrelid::regclass::text AS tbl, g.tgname AS name, n.nspname||'.'||p.proname AS fn, g.tgenabled AS en, g.tgtype AS type
  FROM pg_trigger g JOIN pg_proc p ON p.oid=g.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE NOT g.tgisinternal ORDER BY 1, 2`);
const events=t=>(t&4?'I':'')+(t&16?'U':'')+(t&8?'D':'')+(t&32?'T':'');   // pg_trigger.tgtype bits
const before=t=>(t&2)===2, rowLevel=t=>(t&1)===1;
const trigOn=(tbl,name)=>TRG.find(t=>t.tbl===tbl&&t.name===name);
const insertGate=(tbl,fn,pred)=>{const t=TRG.find(x=>x.tbl===tbl&&x.fn===fn&&['O','A'].includes(x.en)&&before(x.type)&&rowLevel(x.type)&&(x.type&4));
  const b=byName(fn)[0]?.body??'';return !!t&&(pred?pred.test(b):G.FULLY_APPROVED.test(b));};

let ok=false,roleW=null,connW=null;
try{
// ================================================================ census ================================================================
await test('CF-01',async(o,ok)=>{
  // a table is on the review surface when a column name matches the pattern or a foreign key leads into a review table: the pinned ones and any
  // table whose name contains 'review'
  const rows=await admin.unsafe(`WITH rv AS (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind IN ('r','p') AND ${SYS} AND (c.oid::regclass::text = ANY($1) OR c.relname ~ '(^|_)review'))
    SELECT c.oid::regclass::text AS t,
      coalesce((SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND a.attname ~ $2),'{}') AS cols,
      coalesce((SELECT array_agg(DISTINCT k.confrelid::regclass::text ORDER BY k.confrelid::regclass::text) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f'
        AND k.confrelid IN (SELECT oid FROM rv)),'{}') AS fks,
      coalesce((SELECT array_agg(DISTINCT a.attname::text||'>'||k.confrelid::regclass::text ORDER BY a.attname::text||'>'||k.confrelid::regclass::text) FROM pg_constraint k
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey) WHERE k.conrelid=c.oid AND k.contype='f' AND a.attname ~ $2),'{}') AS col_fks
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND ${SYS} AND (
      EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND a.attname ~ $2)
      OR EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.confrelid IN (SELECT oid FROM rv))
      OR c.oid IN (SELECT oid FROM rv)) ORDER BY 1`,[REVIEW_FK,REVIEW_COL]);
  const found=rows.map(r=>r.t);const row=Object.fromEntries(rows.map(r=>[r.t,r]));
  o.count=found.length;o.classes=Object.fromEntries(CLASSES.map(c=>[c,Object.values(SURFACE).filter(x=>x===c).length]));
  // EFFECT tables carry no review reference of their own (most are not found here); CF-02 discovers and pins them
  const expected=new Set(Object.keys(SURFACE).filter(t=>SURFACE[t]!=='EFFECT'));
  const d=diff(new Set(found),new Set(Object.keys(SURFACE)));o.unclassified=d.unpinned;o.vanished=[...expected].filter(t=>!row[t]).sort();
  ok(d.unpinned.length===0,'every review-surface table is classified (an unlisted table may be a new review or adoption path)');
  ok(o.vanished.length===0,'every pinned surface table is still on the surface');
  o.review_named=(await admin.unsafe(`SELECT c.oid::regclass::text AS t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND ${SYS} AND c.relname ~ '(^|_)review' ORDER BY 1`)).map(r=>r.t);
  ok(eq(o.review_named,REVIEW_NAMED),'the review tables are exactly the pinned ones (a new review table is classified here first)');
  o.review_fk_missing=REVIEW_FK.filter(t=>!row[t]);ok(o.review_fk_missing.length===0,'every pinned review table exists');
  // NAME_ONLY: exactly the pinned matched columns and no foreign key into a review table; EVIDENCE: the matched columns reference exactly the pinned table
  o.name_only=Object.fromEntries(Object.keys(NAME_ONLY).map(t=>[t,row[t]?{cols:row[t].cols,fks:row[t].fks}:null]));
  for(const [t,cols] of Object.entries(NAME_ONLY))ok(!!row[t]&&eq(row[t].cols,cols)&&row[t].fks.length===0,t+': a preview column only, no review reference');
  // NULL_REVIEW: exactly one matched column, review_id, with no foreign key at all and the pinned CHECK (review_id IS NULL)
  o.null_review={};
  for(const [t,m] of Object.entries(NULL_REVIEW)){const con=async n=>(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${n}`)[0]?.d??null;
    const k=await con(m.check),h=await con(m.held[0]);
    o.null_review[t]=row[t]?{cols:row[t].cols,fks:row[t].fks,col_fks:row[t].col_fks,check:k,held:h}:null;
    ok(!!row[t]&&eq(row[t].cols,['review_id'])&&row[t].col_fks.length===0&&k==='CHECK ((review_id IS NULL))',t+': review_id is NULL-only by CHECK, never a review reference');
    ok(!!row[t]&&eq(row[t].fks,m.fks)&&h===m.held[1],t+': its only review-table FK is the held MANUAL route request (pinned CHECK '+m.held[0]+')');}
  // APPROVER: exactly the pinned person columns, each to its pinned table, no foreign key into a review table, and the pinned CHECK
  o.approver={};
  for(const [t,m] of Object.entries(APPROVER)){const c=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${m.check[0]}`)[0]?.d??null;
    o.approver[t]=row[t]?{cols:row[t].cols,fks:row[t].fks,col_fks:row[t].col_fks,check:c}:null;
    ok(!!row[t]&&eq(row[t].cols,Object.keys(m.cols).sort())&&row[t].fks.length===0&&eq(row[t].col_fks,Object.entries(m.cols).map(([k,r])=>k+'>'+r).sort())&&c===m.check[1],
      t+': the approver is a person other than the payer, never a review reference');}
  o.evidence=Object.fromEntries(Object.keys(EVIDENCE).map(t=>[t,row[t]?{cols:row[t].cols,fks:row[t].fks,col_fks:row[t].col_fks}:null]));
  for(const [t,m] of Object.entries(EVIDENCE))ok(!!row[t]&&eq(row[t].cols,Object.keys(m).sort())&&row[t].fks.length===0
    &&eq(row[t].col_fks,Object.entries(m).map(([c,r])=>c+'>'+r).sort()),t+': review_id is an evidence artifact, never a review decision');
});

await test('CF-02',async(o,ok)=>{
  const pinnedTable=t=>SURFACE[t]&&!['RECEIPT','NAME_ONLY'].includes(SURFACE[t]);
  const found={};
  for(const f of FNS)for(const t of f.writes)if(pinnedTable(t))(found[f.fn]??=new Set()).add(t);
  const got=Object.fromEntries(Object.entries(found).map(([k,v])=>[k,[...v].sort()]));
  o.writers=Object.keys(got).length;
  const d=diff(new Set(Object.keys(got)),new Set(Object.keys(WRITERS)));o.unpinned_writers=d.unpinned.map(k=>k+' -> '+got[k].join(','));o.vanished=d.missing;
  ok(d.unpinned.length===0,'no write path to a review-surface or effect table outside the pinned census');
  ok(d.missing.length===0,'every pinned writer still exists');
  o.changed_targets=Object.keys(WRITERS).filter(k=>got[k]&&!eq(got[k],[...WRITERS[k]].sort())).map(k=>k+': '+got[k].join(','));
  ok(o.changed_targets.length===0,'each pinned writer writes exactly its pinned tables');
  o.storage_writers=Object.entries(got).filter(([,ts])=>ts.some(t=>SURFACE[t]==='STORAGE')).map(([k])=>k);
  ok(o.storage_writers.length===0,'no function writes a STORAGE table (their producers are held)');
  // EFFECT: the tables written by the ADOPT, PLATFORM_CONSUMER and HELD paths, directly or through a pinned gateway they call, are exactly the
  // surface plus the pinned effect tables (plus the excluded occurrence log); each effect table's writer set is pinned
  const paths=[...ROLE.ADOPT,...ROLE.PLATFORM_CONSUMER,...ROLE.HELD];
  const reach=new Set();for(const f of paths){const x=BY.get(f);if(!x)continue;for(const t of x.writes)reach.add(t);
    for(const g of GATEWAYS)if(x.calls.has(g))for(const y of byName(g))for(const t of y.writes)reach.add(t);}
  o.effect_reached=[...reach].filter(t=>!SURFACE[t]||SURFACE[t]==='EFFECT').sort();
  ok(eq(o.effect_reached,[...EFFECT,...EFFECT_EXCLUDED].sort()),'the effect tables of the adoption, platform and held paths are exactly the pinned EFFECT set');
  const writersOf=t=>Object.entries(got).filter(([,ts])=>ts.includes(t)).map(([k])=>k).sort();
  o.effect_writers=Object.fromEntries(EFFECT.map(t=>[t,writersOf(t)]));
  ok(EFFECT.every(t=>o.effect_writers[t].length>0),'every effect table has a pinned writer');
});

await test('CF-03',async(o,ok)=>{
  // discovery: writers, readers of the review tables and callers of a gateway
  const refRe=new RegExp('\\b('+REVIEW_TABLES.map(esc).join('|')+')\\b','i');
  const found=new Set([...Object.keys(WRITERS).filter(k=>BY.has(k)),
    ...FNS.filter(f=>SCANNED.has(f.lang)&&(refRe.test(f.norm)||GATEWAYS.some(g=>f.calls.has(g)))).map(f=>f.fn)]);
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
  for(const f of ROLE.ASK)chk(/FROM\s+api\.ui_b04_effect_basis\(p_subject,[\s\S]*?FROM\s+api\.request_effect_approval\(p_subject, p_tenant, p_scope, p_action, b\.amount, b\.currency, b\.effect_digest, p_valid_until, NULL::integer\)/.test(body(f)),f,'opens the request through request_effect_approval with the server\'s own basis and no quorum of its own');
  for(const f of ROLE.LOOKUP){const cs=callersOf(f.split('/')[0]);chk(privateOk(f)&&BY.get(f).writes.size===0&&cs.length>0&&cs.every(c=>calls(c,'api._enforce_native_effect')),f,'private, writes nothing, and every caller enforces what it finds: '+cs);}
  // the lister of 138: only console reads take its answer
  const showsOnly=f=>BY.has(f)&&BY.get(f).writes.size===0&&![...BY.get(f).calls].some(c=>Object.keys(WRITERS).some(w=>w.startsWith(c+'/')));
  for(const f of ROLE.LISTER){const cs=callersOf(BY.get(f)?.nm);o['callers '+f]=cs;chk(privateOk(f)&&showsOnly(f),f,'private and writes nothing');
    for(const c of cs)chk(/^api\.ui_/.test(c)&&showsOnly(c)&&![...BY.get(c).calls].some(x=>GATEWAYS.includes(x)),c,'a console read that writes nothing');chk(cs.length>0,f,'has a caller');}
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
  // 218: a used vote is the vote of somebody who may still approve, on both routes
  for(const f of ROLE.STANDING)chk(privateOk(f)&&BY.get(f).writes.size===0&&/pol\.authorized_at\(p_tenant,\s*d\.reviewer_id,\s*r\.scope_id,\s*'ReviewAction',\s*p_at\)/.test(body(f))&&/count\(DISTINCT\s+d\.reviewer_id\)/i.test(body(f)),f,'private, writes nothing, counts the different people who may approve now');
  for(const t of ['pol.review_intent_consumption','pol.registered_definition','pol.policy_version','sas.support_lifecycle_setting','org.locale_policy'])chk(insertGate(t,'pol.require_current_approvers',/NOT\s+pol\.approvers_current\(NEW\.tenant_id,\s*rq,\s*clock_timestamp\(\)\)\s+THEN\s+RAISE/),t,'a used vote is asked for again');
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
  for(const f of ROLE.AUD){const t=AUD_TABLE[f];chk(TRG.some(x=>x.tbl===t&&['O','A'].includes(x.en)&&before(x.type)&&rowLevel(x.type)&&(x.type&4)&&/aud\.effective_independence/.test(byName(x.fn)[0]?.body??'')),f,'R-10 trigger on '+t);}
  chk(calls('api._require_platform_review/5','sas.independent_platform_approval'),'api._require_platform_review/5','reviewer <> actor gate');
  for(const f of ROLE.PLATFORM_CONSUMER)chk(f==='api.register_capability/9'?/rv\.reviewer_id\s*=\s*a\.actor_id/.test(body(f)):calls(f,'api._require_platform_review'),f,'consumes a review of another person');
  for(const f of ROLE.PLATFORM_REVIEW_AHEAD)chk(![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)),f,'records a review only (independence is checked where it is consumed)');
  o.review_ahead_consumers={'sas.platform_command_review':callersOf('sas.independent_platform_approval'),'pol.capability_registration_review':FNS.filter(x=>/FROM\s+pol\.capability_registration_review/.test(x.body)&&!x.writes.has('pol.capability_registration_review')).map(x=>x.fn)};
  chk(eq(o.review_ahead_consumers['pol.capability_registration_review'],['api._ui_rule_task/2','api.register_capability/9','api.ui_method_definitions/4'])&&['api._ui_rule_task/2','api.ui_method_definitions/4'].every(f=>ROLE.READ.includes(f)),
    'pol.capability_registration_review','its only consumer is register_capability (reviewer <> actor); 133 has the read that shows these rows and the home of a business asks only whether one is there, both pinned READ (write nothing)');
  chk(/r\.requested_by\s*=\s*a\.actor_id\s+THEN\s+RAISE\s+EXCEPTION\s+'review_by_requester'/.test(body('api.review_resource_policy/4')),'api.review_resource_policy/4','requester refusal');
  chk(/q\s*:=\s*GREATEST\(p_required_reviewer_count,\s*coalesce\(cur\.required_reviewer_count,\s*0\)\)/.test(body('api.request_resource_policy/8')),'api.request_resource_policy/8','quorum floor: at least the count in force');
  chk(/n\s*<\s*r\.required_reviewer_count[^;]*THEN\s+RAISE\s+EXCEPTION\s+'resource_policy_not_approved'/.test(body('api.apply_resource_policy/2'))&&/r\.requested_by\s*<>\s*a\.actor_id/.test(body('api.apply_resource_policy/2')),'api.apply_resource_policy/2','quorum of approvals, requester applies');
  for(const f of ROLE.READ)chk(BY.has(f)&&BY.get(f).writes.size===0&&![...BY.get(f).calls].some(c=>Object.keys(WRITERS).some(w=>w.startsWith(c+'/'))||GATEWAYS.includes(c)),f,'reads only');
  for(const f of ROLE.TRIGGER)chk(TRG.some(t=>t.fn+'/0'===f&&['O','A'].includes(t.en)),f,'attached by an enabled trigger');
  for(const f of PRIVATE)chk(privateOk(f),f,'private (no app role or PUBLIC EXECUTE)');
  // the approval primitives: every caller pinned exactly
  for(const [g,cs] of Object.entries(PRIMITIVE_CALLERS)){const got=callersOf(g);o['callers '+g]=got;chk(eq(got,cs),g,'callers are exactly the pinned ones: '+JSON.stringify(diff(new Set(got),new Set(cs))));}
  // synthetic genesis fixtures: private, uncalled, HELD without a live synthetic isolation marker, the row carries the marker
  for(const f of ROLE.SYNTHETIC_ENGINE){const got=callersOf(BY.get(f)?.nm);o['callers '+f]=got;
    chk(privateOk(f)&&eq(got,ENGINE_CALLERS[f]??[]),f,'private and called only by its pinned subledger writers: '+JSON.stringify(diff(new Set(got),new Set(ENGINE_CALLERS[f]??[]))));
    chk(/mk\s*:=\s*sas\.live_synthetic_marker\(\);\s*IF\s+mk\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'HELD:/.test(body(f)),f,'HELD outside a live synthetic marker');
    chk(/'SUBLEDGER',\s*NULL,\s*NULL,\s*mk\)/.test(body(f))&&![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)),f,'writes a SUBLEDGER journal with no request, no review, the live marker; consumes no approval');}
  {const f='api._post_stock_movement/7',got=callersOf(BY.get(f)?.nm);chk(BY.has(f)&&eq(got,ENGINE_CALLERS[f]??[]),f,'the stock engine is called only by its pinned writers: '+JSON.stringify(got));}
  // HELD outside a live synthetic marker: in its own words, or through the common entry of the cash writers (150)
  const ownMark=f=>/IF\s+sas\.live_synthetic_marker\(\)\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'HELD:/.test(body(f));
  const marked=f=>ownMark(f)||(/PERFORM\s+api\._w4_enter\(p_tenant\)\s*;/.test(body(f))&&ownMark('api._w4_enter/1'));
  chk([...ROLE.PAYMENT_WRITER,...ROLE.ALLOCATION_WRITER].every(f=>W2W3_WRITERS[f]),'PAYMENT_WRITER, ALLOCATION_WRITER','each is pinned in W2W3_WRITERS');
  for(const f of ROLE.SALE)chk(/mk\s*:=\s*sas\.live_synthetic_marker\(\);\s*IF\s+mk\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'HELD:/.test(body(f))&&!/approver_id/.test(body(f))&&!/INSERT\s+INTO\s+(pay\.|fin\.open_item_allocation)/.test(body(f))&&![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)),f,'a sale: HELD outside a live synthetic marker, takes no money itself, no approver, no approval consumed');
  for(const f of ROLE.CASH_IN)chk(/mk\s*:=\s*sas\.live_synthetic_marker\(\);\s*IF\s+mk\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'HELD:/.test(body(f))&&/'INFLOW'/.test(body(f))&&!/'OUTFLOW'|approver_id/.test(body(f))&&![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)),f,'only cash that comes in: HELD outside a live synthetic marker, no approver, no approval consumed');
  for(const f of ROLE.APPROVAL_FINDER){const cs=callersOf(BY.get(f)?.nm);o['callers '+f]=cs;
    chk(privateOk(f)&&BY.get(f).writes.size===0&&eq([...BY.get(f).calls].filter(c=>GATEWAYS.includes(c)),['pol.effect_approval_valid']),f,'private, reads only, asks nothing but pol.effect_approval_valid');
    chk(/r\.state\s*=\s*'APPROVED'/.test(body(f))&&/pol\.effect_approval_valid\([^;]*,\s*true\s*,\s*clock_timestamp\(\)\)/.test(body(f)),f,'only an APPROVED request, with independence on');
    chk(cs.length>0&&cs.every(c=>ADOPT[c]?.via==='api._enforce_native_effect'||ROLE.APPROVAL_CHECK.includes(c)),f,'every caller enforces what it finds, or checks it for one that does: '+cs);}
  for(const f of ROLE.STATE_WORD){const cs=callersOf(BY.get(f)?.nm);o['callers '+f]=cs;
    chk(privateOk(f)&&BY.get(f).writes.size===0&&eq([...BY.get(f).calls].filter(c=>GATEWAYS.includes(c)),['pol.approvers_current']),f,'private, reads only, asks nothing but pol.approvers_current');
    chk(cs.length>0&&cs.every(c=>(ROLE.READ.includes(c)||ROLE.LISTER.includes(c))&&BY.get(c)?.writes.size===0),f,'every caller is a read that writes nothing: '+cs);}
  for(const f of ROLE.APPROVAL_CHECK){const cs=callersOf(BY.get(f)?.nm);o['callers '+f]=cs;
    chk(privateOk(f)&&BY.get(f).writes.size===0&&![...BY.get(f).calls].some(c=>GATEWAYS.includes(c)),f,'private, reads only, no gateway of its own');
    chk(/IF\s*\(SELECT\s+bool_or\(d\.reviewer_id\s*=\s*ANY\s*\(p_people\)\)[^;]*d\.decision\s*=\s*'APPROVE'\)\s+IS\s+NOT\s+FALSE\s+THEN\s+RAISE\s+EXCEPTION\s+'payment_same_person'/.test(body(f)),f,'a vote of an involved person, or none on record, is refused');
    chk(cs.length>0&&cs.every(c=>ADOPT[c]?.via==='api._enforce_native_effect'),f,'every caller enforces what it returns: '+cs);}
  for(const f of ROLE.APPROVER_READ){const cs=callersOf(BY.get(f)?.nm);o['callers '+f]=cs;
    chk(privateOk(f)&&BY.get(f).writes.size===0&&![...BY.get(f).calls].some(c=>GATEWAYS.includes(c))&&cs.some(c=>ADOPT[c]?.via==='api._enforce_native_effect')&&
      cs.every(c=>ADOPT[c]?.via==='api._enforce_native_effect'||c==='api.ui_supplier_payment_desk/5'&&BY.get(c).writes.size===0&&![...BY.get(c).calls].some(x=>GATEWAYS.includes(x))),
      f,'private, reads only, asked only by a command that has its own approval and by the one page that writes nothing: '+cs);}
  for(const [f,want] of Object.entries(W2W3_WRITERS)){const got=callersOf(BY.get(f)?.nm);o['callers '+f]=got;
    chk(privateOk(f)&&eq(got,want),f,'a purchase or payment writer: private, called only by '+JSON.stringify(want)+': '+JSON.stringify(got));
    if(W2W3_HELPERS.includes(f))chk(BY.get(f)?.sd===false&&got.every(c=>marked(c)||W2W3_HELPERS.includes(c)),f,'runs as its caller, and every caller is HELD outside a live synthetic marker');
    else chk(marked(f),f,'HELD outside a live synthetic marker');
    chk(BY.has(f)&&![...BY.get(f).calls].some(c=>GATEWAYS.includes(c)),f,'calls no review gateway and consumes no approval (its journals are SUBLEDGER journals of the 113 engine)');}
  for(const f of ROLE.SYNTHETIC_GENESIS){chk(privateOk(f)&&callersOf(BY.get(f)?.nm).length===0,f,'private and called by no function');
    chk(/mk\s*:=\s*sas\.live_synthetic_marker\(\);\s*IF\s+mk\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'HELD:/.test(body(f))&&/'(OPEN|ACTIVE)',\s*mk\)/.test(body(f)),f,'HELD outside a live synthetic marker');}
  // release: only the unspent remainder of an existing reservation, never the commitment or the envelope; CONSUME is HELD
  const rl=body('api.release_commitment/4');
  chk(/IF\s+rem\s*<=\s*0\s+THEN\s+RAISE\s+EXCEPTION\s+'commitment_not_reserved'/.test(rl)&&/IF\s+q\s*\?\s*'actual_spend_receipt_id'\s+THEN\s+RAISE\s+EXCEPTION\s+'HELD:/.test(rl)
    &&/'RELEASE',\s*rem,\s*sc\.currency,\s*rem,\s*0,\s*NULL\)/.test(rl)&&!callersOf('api.release_commitment').length,'api.release_commitment/4','releases the remainder only; CONSUME HELD');
  // plans: write the draft plan only, never a capability assignment, and call no writer or gateway
  for(const f of ROLE.PLAN)chk(!BY.get(f)?.writes.has('pro.capability_assignment')&&![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)||Object.keys(WRITERS).some(w=>w.startsWith(c+'/'))),f,'drafts a plan only');
  // evidence-cited lifecycle steps: the cited review is a tenant evidence artifact; a resume is never reviewed by its own actor's evidence
  for(const f of ROLE.COUNT){chk(![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)||Object.keys({...WRITERS,...ENGINE_CALLERS}).some(w=>w.startsWith(c+'/'))),f,'records a count only: no gateway, no other writer and no stock or journal engine');
    chk(/IF w\.actor_id = \(plan->>'observer_id'\)::uuid THEN RAISE EXCEPTION/.test(body('api.approve_count_adjustment/4'))&&/d\.reviewer_id = \(plan->>'observer_id'\)::uuid\) THEN\s+RAISE EXCEPTION/.test(body('api.approve_count_adjustment/4')),f,'the counter neither books nor approves the difference');}
  for(const f of ROLE.ORDER_STEP){chk(![...BY.get(f)?.calls??[]].some(c=>GATEWAYS.includes(c)||Object.keys(WRITERS).some(w=>w.startsWith(c+'/'))),f,'a step of an order only: no gateway and no other writer');
    chk([...body(f).matchAll(/SET\s+state\s*=\s*([^,\s]+)/gi)].every(m=>m[1]==="'IN_PROGRESS'")&&!/'COMPLETED'(?!\s+THEN\s+RAISE)/.test(body(f)),f,'never completes an order');}
  for(const f of ROLE.LOT_OPENER){const cs=callersOf(BY.get(f)?.nm);chk(privateOk(f)&&eq(cs,['api.record_yield/4','api.transform_lot/4'])&&cs.every(c=>ROLE.ADOPT.includes(c)),f,'private; only the two adoption paths that make goods open a lot: '+cs);}
  for(const f of ROLE.TRANSFER_WRITER){const cs=callersOf(BY.get(f)?.nm);
    chk(privateOk(f)&&eq(cs,['api.confirm_receipt/4','api.settle_transfer/4'])&&![...BY.get(f).calls].some(c=>GATEWAYS.includes(c)),f,'private, no gateway of its own, called by the receipt and the settlement only: '+cs);
    chk(/_post_transfer_event\(p_tenant, rid, occ, tr\.id, 'RECEIVED', /.test(body('api.confirm_receipt/4'))&&!/RECEIVED_LATER|RETURNED|LOST/.test(body('api.confirm_receipt/4')),'api.confirm_receipt/4','writes a receipt only, never a settlement');
    chk(/IF sender IS NOT DISTINCT FROM w\.actor_id THEN RAISE EXCEPTION 'transfer_received_by_its_sender'/.test(body('api.confirm_receipt/4')),'api.confirm_receipt/4','whoever sent the goods does not confirm them');}
  for(const f of ROLE.EVIDENCE_REF)chk(calls(f,'api._tenant_artifact')&&/api\._tenant_artifact\(p_tenant,\s*p_review\)/.test(body(f)),f,'review_id is a tenant evidence artifact');
  chk(/RAISE\s+EXCEPTION\s+'tenant_resume_review_not_independent'/.test(body('api._tenant_transition/15')),'api._tenant_transition/15','resume review not the actor\'s own');
  for(const f of ['api._site_event/14','api._tenant_transition/15'])chk(privateOk(f),f,'private');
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
  // K-130 (control ruling 2026-12-20): the one standard HELD -> SUPPORTED path, iam._promote_grantable_action, disables preserve_grantable_action
  // around its one UPDATE and enables it again. Pinned exactly: it exists, is SECURITY INVOKER, EXECUTE is held by its owner alone (no PUBLIC, no
  // other role), it is owned by postgres (like every surface table), it carries exactly one DISABLE and one ENABLE of that one trigger (counted with
  // string literals blanked, so a quoted statement is not a toggle), and with those two statements removed its body matches the
  // pattern below like every other function (any other trigger, table, role or search_path change in it still fails).
  const PROMOTE='iam._promote_grantable_action/4',PROMOTE_STMT=/ALTER\s+TABLE\s+iam\.grantable_action\s+(?:DISABLE|ENABLE)\s+TRIGGER\s+preserve_grantable_action\s*;/gi;
  const pf=BY.get(PROMOTE);
  o.promote_helper=pf?{security_definer:pf.sd,public_exec:pf.public_exec,nonowner_exec:pf.nonowner_exec,
    owner:pf.owner,
    toggles:(pf.code.match(PROMOTE_STMT)||[]).map(x=>x.replace(/\s+/g,' ').toUpperCase())}:null;
  if(!pf||pf.sd||pf.owner!=='postgres'||pf.public_exec||pf.nonowner_exec||!eq(o.promote_helper.toggles,['ALTER TABLE IAM.GRANTABLE_ACTION DISABLE TRIGGER PRESERVE_GRANTABLE_ACTION;',
      'ALTER TABLE IAM.GRANTABLE_ACTION ENABLE TRIGGER PRESERVE_GRANTABLE_ACTION;']))
    bad.push('K-130 promotion helper not as pinned: '+JSON.stringify(o.promote_helper));
  // comments are already gone (scrub), so a commented mention neither counts nor hides; a body that re-points search_path could write unqualified
  o.trigger_or_role_changes=FNS.filter(f=>/session_replication_role|DISABLE\s+TRIGGER|ALTER\s+TABLE|SET\s+(LOCAL\s+|SESSION\s+)?ROLE|SET\s+SESSION\s+AUTHORIZATION|\bsearch_path\b/i
    .test(f.fn===PROMOTE?f.norm.replace(PROMOTE_STMT,''):f.norm)).map(f=>f.fn);
  if(o.trigger_or_role_changes.length)bad.push('functions that can switch off the floor: '+o.trigger_or_role_changes);
  o.rules=(await admin.unsafe(`SELECT count(*)::int n FROM pg_rewrite r JOIN pg_class c ON c.oid=r.ev_class JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ${SYS} AND r.ev_type<>'1'`))[0].n;
  o.event_triggers=(await admin`SELECT count(*)::int n FROM pg_event_trigger`)[0].n;
  if(o.rules||o.event_triggers)bad.push('rewrite rules or event triggers present');
  o.definer_outside_api=FNS.filter(f=>f.sd&&!f.nm.startsWith('api.')).map(f=>f.fn).sort();
  if(!eq(o.definer_outside_api,DEFINER_OUTSIDE_API))bad.push('SECURITY DEFINER outside api: '+o.definer_outside_api);
  o.definer_not_definer_owned=FNS.filter(f=>f.sd&&f.owner!=='c10_definer').map(f=>f.fn);
  if(o.definer_not_definer_owned.length)bad.push('SECURITY DEFINER not owned by c10_definer: '+o.definer_not_definer_owned);
  // views, materialized views and foreign tables: no non-owner write grant at all, and no view over a surface or effect table (an auto-updatable
  // view would be a write path that no function body shows)
  const rel=await admin.unsafe(`SELECT c.oid::regclass::text AS t, c.relkind::text AS k,
      coalesce((SELECT array_agg(x ORDER BY x) FROM (
        SELECT pg_get_userbyid(a.grantee)||':'||a.privilege_type AS x FROM aclexplode(c.relacl) a
         WHERE a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE') AND a.grantee<>c.relowner
        UNION SELECT pg_get_userbyid(a.grantee)||':'||a.privilege_type||'('||t.attname||')' FROM pg_attribute t, aclexplode(t.attacl) a
         WHERE t.attrelid=c.oid AND t.attacl IS NOT NULL AND a.privilege_type IN ('INSERT','UPDATE') AND a.grantee<>c.relowner) s),'{}') AS dml,
      coalesce((SELECT array_agg(DISTINCT d.refobjid::regclass::text) FROM pg_rewrite r JOIN pg_depend d ON d.classid='pg_rewrite'::regclass AND d.objid=r.oid
         AND d.refclassid='pg_class'::regclass AND d.refobjid<>c.oid WHERE r.ev_class=c.oid),'{}') AS deps
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('v','m','f') AND ${SYS} ORDER BY 1`);
  o.views=rel.length;
  o.writable_views=rel.filter(r=>r.dml.length).map(r=>r.t+' '+r.dml.join(','));
  if(o.writable_views.length)bad.push('write grants on a view or foreign table: '+o.writable_views);
  o.views_over_surface=rel.filter(r=>r.deps.some(t=>SURFACE[t])).map(r=>r.t+' over '+r.deps.filter(t=>SURFACE[t]).sort().join(','));
  if(o.views_over_surface.length)bad.push('views over a surface or effect table: '+o.views_over_surface);
  o.violations=bad;ok(bad.length===0,'only the pinned definer paths can write the surface; nothing can switch the floor off');
});

await test('CF-06',async(o,ok)=>{
  const EXEC=/\bEXECUTE\b(?!\s+(FUNCTION|PROCEDURE)\b)/gi;   // EXECUTE format(...), EXECUTE(...), EXECUTE 'literal': outside string literals and comments
  const dyn=FNS.filter(f=>SCANNED.has(f.lang)&&[...f.code.matchAll(EXEC)].length).map(f=>f.fn).sort();
  o.dynamic=dyn;const d=diff(new Set(dyn),new Set(Object.keys(DYNAMIC)));
  ok(d.unpinned.length===0,'no unpinned dynamic SQL (a dynamic write would escape CF-02): '+d.unpinned);
  for(const [f,re] of Object.entries(DYNAMIC))ok(!BY.has(f)||(re.test(BY.get(f).body)&&[...BY.get(f).code.matchAll(EXEC)].length===1),f+' is a read-only existence probe');
});

await test('CF-07',async(o,ok)=>{
  // the scan sees what runs: every scanned function resolves names only in pg_catalog (and pg_temp), so a write the DML pattern cannot see as
  // schema.table (an unqualified name under a widened search_path) cannot reach an application table; and each name/arity is one function, so
  // the census map never shadows one overload with another
  const sp=f=>(f.cfg??[]).filter(c=>c.startsWith('search_path=')).map(c=>c.slice(12));
  o.search_path=Object.entries(FNS.filter(f=>SCANNED.has(f.lang)).reduce((m,f)=>{const k=JSON.stringify(sp(f));m[k]=(m[k]??0)+1;return m;},{})).sort().map(([k,n])=>k+' x'+n);
  o.bad_search_path=FNS.filter(f=>SCANNED.has(f.lang)&&!(sp(f).length===1&&['pg_catalog','pg_catalog, pg_temp'].includes(sp(f)[0]))).map(f=>f.sig+' '+JSON.stringify(sp(f)));
  ok(o.bad_search_path.length===0,'every plpgsql/sql function runs with search_path pg_catalog or pg_catalog, pg_temp');
  const seen={};for(const f of FNS)if(SCANNED.has(f.lang))(seen[f.fn]??=[]).push(f.sig);
  o.overloads=Object.entries(seen).filter(([,v])=>v.length>1).map(([k,v])=>k+': '+v.join(' | '));
  ok(o.overloads.length===0,'no two plpgsql/sql functions share a name and argument count');
  o.other_languages=FNS.filter(f=>!SCANNED.has(f.lang)&&!['internal','c'].includes(f.lang)).map(f=>f.fn+':'+f.lang);
  ok(o.other_languages.length===0,'no function in another procedural language (its body would not be scanned)');
  o.scanned=FNS.filter(f=>SCANNED.has(f.lang)).length;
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
  // N-2: a cut-down variant of the owning-domain writer of tests/b02-request-lifecycle-postgres.mjs (created after the census; not the same writer)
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

const reqAction=who=>w`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${A.R}::uuid,${NOTE},${NOTE_PAYLOAD}::jsonb,'synthetic c045 request',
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

// an adoption path whose floor is its gateway call, not a trigger on its table: a dead or removed gateway call is invisible to the census, so the
// path is driven here. Runs LAST: it arms the synthetic isolation marker of this throwaway database (DefineFiscalPeriod is DEMO-only).
await test('CB-07',async(o,ok)=>{needSetup(ok);if(setupError)return;
  const DFP='DefineFiscalPeriod',E=uuid(),ES=uuid();
  o.marker_live=Boolean(await provisionIsolation(admin,database));
  // N-1: the legal entity, its ENTITY scope and the leaf grant are inserted by the database owner (as tests/b04-s1-postgres.mjs)
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${A.T},1,now(),now(),'Synthetic c045 legal entity',NULL,'XTS','ACTIVE',${'le-c045-'+E.slice(0,8)},'XX',now()-interval '30 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${ES},${A.T},'ENTITY',${E},now()-interval '1 day')`;
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:DFP,subjectKind:'NONMONETARY'});
  await A.grant('req',DFP);
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,valid_to,effect)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.m.req},${DFP},${ES},now()-interval '1 hour',NULL,'ALLOW')`;
  // two requests for two periods, both before the provider key is pinned (afterwards every api call must be bound): one with 1 of 2 approvals,
  // one fully approved (the control)
  const ask=async pl=>{const r=(await w`SELECT * FROM api.request_action(${S('req')},${A.T}::uuid,${A.R}::uuid,${DFP},${pl}::jsonb,'synthetic c045 fiscal period',
    '{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ra')})`)[0];return {pl,id:r.request_id};};
  const half=await ask({entity_id:E,starts_on:'2031-01-01',ends_on:'2031-01-31'}),full=await ask({entity_id:E,starts_on:'2031-02-01',ends_on:'2031-02-28'});
  o.quorum=(await info(half.id)).q;ok(o.quorum===2,'DefineFiscalPeriod takes the policy quorum (2)');
  half.review=(await review('rev1',half.id)).review_id;
  full.review=(await review('rev1',full.id)).review_id;full.review=(await review('rev2',full.id)).review_id;
  // DefineFiscalPeriod requires a provider-signed subject: a SYNTHETIC ES256 key pinned here (as tests/lib-b04.mjs), the token bound per transaction
  const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='c045-'+uuid().slice(0,8);
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  const signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
    VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD)
    .setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
  const define=async x=>{const t=await token('req');return w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${t})`;
    return (await tx`SELECT * FROM api.define_fiscal_period(${S('req')},${A.T}::uuid,${{...x.pl,review_id:x.review}}::jsonb,${key('dfp')})`)[0];});};
  const written=async x=>({periods:(await admin`SELECT count(*)::int n FROM fin.fiscal_period WHERE tenant_id=${A.T} AND entity_id=${E} AND starts_on=${x.pl.starts_on}::date`)[0].n,
    receipts:(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE request_ref=${x.id}`)[0].n,
    consumptions:(await admin`SELECT count(*)::int n FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b ON (b.tenant_id,b.id)=(c.tenant_id,c.binding_id)
      WHERE b.request_id=${x.id}`)[0].n,request:(await admin`SELECT state FROM pol.action_request WHERE id=${x.id}`)[0].state});
  o.partial=await refusal(()=>define(half));ok(o.partial==='23514:request_not_approved','DefineFiscalPeriod refuses 1 of 2 approvals');
  o.after_partial=await written(half);ok(eq(o.after_partial,{periods:0,receipts:0,consumptions:0,request:'SUBMITTED'}),'nothing written');
  const x=await define(full);o.adopted=x?.state;o.after_full=await written(full);
  ok(x?.state==='OPEN'&&eq(o.after_full,{periods:1,receipts:1,consumptions:1,request:'ADOPTED'}),'the same writer adopts a fully approved request (control)');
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
