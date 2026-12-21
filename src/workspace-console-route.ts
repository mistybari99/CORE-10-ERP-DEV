import {OPENING_R1_OPS,validOpeningMappings} from './ops-opening-r1.ts';
import {ARTIFACT_OPS,EVIDENCE_OPS} from './ops-evidence.ts';
// Workspace console route (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed): POST /api/v1/workspace/<op>.
// It exists only when a server wires in trusted dependencies (createApp(..., {workspaceConsole})); the default server keeps every /api/v1
// path denied. The route decides NOTHING about business or authority: it checks the request SHAPE, refuses commands whose server outcome is
// HELD or REAL_ONLY before any database call (so a disabled control in the browser is also refused here), forwards a supported request to
// the injected adapter (every adapter call is an api.* function that re-proves the verified subject's authority), and turns a refusal into a
// plain code. The body carries only tenant_id, scope_id, input (the op's typed fields) and, for commands, the caller's idempotency_key.
// Responses: read -> {rows|...}; command -> {status: COMMITTED | REPLAYED, receipt}; refusal -> {code, reason?}. No database text leaks.
import {isUuid} from './contract.ts';

export type Outcome='SUPPORTED'|'HELD'|'REAL_ONLY';
type Rule='uuid'|'uuid?'|'key'|'key?'|'text'|'text?'|'date'|'instant'|'instant?'|'decimal'|'decimal?'|'int'|'int?'|'bool'|'uuid[]'|'key[]'|'text[]?'|'values'|'hash'|'selectors'|'as_of'|'intent_text'|'expiry'|'opening_mappings'|'source_description'|'evidence_bytes'|readonly string[];
export interface OpSpec{readonly kind:'read'|'command';readonly outcome:Outcome;readonly action?:string;readonly reason?:string;readonly requiresRead?:string;readonly fields:Readonly<Record<string,Rule>>}
const R=(fields:Record<string,Rule>={},action?:string):OpSpec=>({kind:'read',outcome:'SUPPORTED',fields,...(action?{action}:{})});
const C=(action:string,fields:Record<string,Rule>):OpSpec=>({kind:'command',outcome:'SUPPORTED',action,fields});
// A HELD command is listed so the screen can show it (disabled, with the plain reason); its key is the writer's own hold key.
const H=(action:string,reason:string):OpSpec=>({kind:'command',outcome:'HELD',action,reason,fields:{}});

// 055 CURRENT resolver allowlist. MC04-UI002-05 checks the complete list against the migration.
const CONFIGURATION_KEYS = Object.freeze([
  'accounting.chart','accounting.consolidation','accounting.fx','accounting.tax','agreement.marketing_contribution',
  'agreement.rebate','agreement.royalty','agriculture.method','ai.cost','approval.threshold','asset.warranty_terms','assets.maintenance',
  'attribute.schema','audit.evidence','authority.action_grant','business.timezone','cash.custody_policy','commerce.remedy','customer.consent',
  'customer.subscription_terms','entity.currency','entity.jurisdiction','finance.period_control','hr.competency_policy','hr.exit_clearance',
  'hr.recruitment_policy','inventory.count_tolerance','inventory.eligibility','inventory.fefo','inventory.replenishment','inventory.valuation',
  'item.uom_conversion','locale.display','offline.form','production.recipe','profile.capabilities','project.boq','project.retention',
  'provider.connection','quality.inspection_method','recovery.retention','report.metric','sales.channel','sales.credit','sales.discount',
  'sales.menu','sales.price','simulation.assumptions','supplier.qualification','support.sla','tender.methods','tracking.dimension',
  'treasury.budget','workforce.calendar','workforce.compensation','workforce.leave','workforce.overtime','workforce.shift','workspace.presentation'
]);

// The outcome of every command follows the merged matrices: governance/B03.json#package_gate.exit.outcome_matrix (B03) and the B02 writers
// with their iam.grantable_action registry state (B02). Changing an outcome here never admits anything: the api.* writer decides again.
export const CONSOLE_OPS:Readonly<Record<string,OpSpec>>=Object.freeze({
  // ---- B02 workspace and authority (slice B02-A; reads UI-01)
  status:R(),
  my_authority:R({actions:'key[]'}),
  staff:R(),
  grant_places:R(),
  grant_authority:C('GrantAuthority',{subject_id:'uuid',action_key:'key',valid_from:'instant',valid_to:'instant',effect:['ALLOW','DENY'],delegable:'bool'}),
  revoke_authority:C('RevokeAuthority',{grant_id:'uuid',reason:'text'}),
  // C-001 below the tenant root (051): one place (entity, business, site or location) from grant_places; the writer re-checks the place.
  grant_authority_below_root:C('GrantAuthority',{subject_id:'uuid',action_key:'key',place_id:'uuid',valid_from:'instant',valid_to:'instant',effect:['ALLOW','DENY'],delegable:'bool'}),
  // ---- B02 support access, tenant suspension and resume, resource mode, configuration, profile (slices B02-B, B02-C)
  support:R(),
  grant_support:C('GrantSupport',{support_principal_id:'uuid',expires_at:'instant',consent_evidence_id:'uuid'}),
  revoke_support:C('RevokeSupport',{support_grant_id:'uuid',reason:'text'}),
  // SuspendTenant is HELD in the 048 grantable-action registry (no workspace member can be given it); ResumeTenant is a platform-side
  // writer (045 _platform_tenant_actor). Both are shown, disabled, with the plain reason; the platform branch is not a workspace screen.
  suspend_tenant:H('SuspendTenant','TENANT_SUSPEND_ACTION_HELD'),
  resume_tenant:H('ResumeTenant','RESUME_IS_PLATFORM_ACTION'),
  lifecycle:R(),
  resource:R(),
  // ---- B02 configuration settings (055) and profile activation preview (043/053) (slice B02-C; reads UI-03)
  configuration:R(),
  resolve_effective_configuration:R({setting_key:CONFIGURATION_KEYS,selectors:'selectors',as_of:'as_of'},'ResolveEffectiveConfiguration'),
  define_attribute:C('DefineAttribute',{entity_kind:['mdm.party','mdm.item_variant'],attribute_key:'key',value_type:['TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM'],
    sensitivity:'key',allowed_values:'text[]?',precision:'int?',effective_from:'instant',expected_version:'int?'}),
  define_attribute_reference:H('DefineAttribute','ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED'),
  define_attribute_units:H('DefineAttribute','ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED'),
  enable_tracking:H('EnableTracking','PREVIEW_CHAIN_HELD'),
  publish_configuration_assignment:H('PublishConfigurationAssignment','PUBLISH_SET_SOURCE_MEMBER_HELD'),
  reset_configuration_assignment:H('ResetConfigurationAssignment','PREVIEW_CHAIN_HELD'),
  profile:R(),
  compose_profile:C('ComposeProfile',{business_id:'uuid',profile_version_id:'uuid',pack_version_ids:'uuid[]',method_version_ids:'uuid[]'}),
  // PreviewActivation records the preview on the plan (state PREVIEWED, preview hash): a command; repeating it recomputes the same preview.
  preview_activation:C('PreviewActivation',{activation_plan_id:'uuid'}),
  // 043 kept hold B-15: no evidence receipt can PASS, so ActivateProfile cannot complete; the key is the console's name for that hold.
  activate_profile:H('ActivateProfile','PROFILE_ACTIVATION_PROOF_HELD'),
  // ---- B03 master data (slice B03-A; reads UI-04). The adapter adds only the writers' sole admitted options: an ORGANIZATION party with
  // one role at the workspace root, a barcode at the workspace root on the plain (unselected-scheme) branch.
  parties:R(),
  register_party:C('RegisterParty',{party_name:'text',role_key:'key',valid_to:'instant?'}),
  register_party_person:H('RegisterParty','PARTY_KIND_HELD'),
  register_party_alias:H('RegisterParty','PARTY_ALIAS_HELD'),
  register_party_contact:H('RegisterPartyContact','CONTACT_CONSENT_HELD'),
  publish_master_attribute:H('PublishMasterAttribute','ATTRIBUTE_PUBLICATION_HELD'),
  items:R(),
  register_item:C('RegisterItem',{item_name:'text',item_kind:'key',base_uom_id:'uuid'}),
  register_item_variant:H('RegisterItem','VARIANT_BRANCH_HELD'),
  register_item_alias:H('RegisterItem','ITEM_ALIAS_HELD'),
  retire_master_identity:H('RetireMasterIdentity','RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'),
  units:R(),
  publish_conversion:C('PublishConversion',{from_uom_id:'uuid',to_uom_id:'uuid',numerator:'decimal',denominator:'decimal',rounding:'key',effective_from:'instant',item_id:'uuid?'}),
  // Units have no workspace writer: 061 publishes them only in a synthetic database (private genesis); the screen says so.
  publish_unit:H('PublishUnit','UNIT_REGISTRY_NOT_ADMITTED'),
  barcodes:R(),
  register_barcode:C('RegisterBarcode',{item_id:'uuid',code:'key',scheme:'key'}),
  register_barcode_variant:H('RegisterBarcode','BARCODE_VARIANT_BRANCH_HELD'),
  register_barcode_scheme:H('RegisterBarcode','BARCODE_SCHEME_BRANCH_HELD'),
  register_barcode_pack:H('RegisterBarcode','BARCODE_PACK_BRANCH_HELD'),
  // ---- B03 paper forms and capture, duplicate review, opening import (slice B03-B; reads UI-05). Capture sends no evidence ids (non-empty
  // evidence is HELD by the writer); a duplicate is resolved as the same event only (DISTINCT needs proof the writer cannot take yet).
  forms:R(),
  capture_occurrence:C('CaptureOccurrence',{form_version_id:'uuid',form_hash:'hash',origin_id:'key',occurred_at:'instant',values:'values'}),
  publish_form_version:H('PublishFormVersion','FORM_PRINT_MAPPING_HELD'),
  capture_with_evidence:H('CaptureOccurrence','CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED'),
  offline_replay:H('ReplayEnvelope','OFFLINE_ACTIONS_OFF'),
  duplicates:R(),
  resolve_duplicate:C('ResolveDuplicate',{dedup_case_id:'uuid',decision:['SAME_OCCURRENCE'],reason:'text'}),
  resolve_duplicate_distinct:H('ResolveDuplicate','DEDUP_DECISION_NOT_PROVEN'),
  ...EVIDENCE_OPS,
  ...ARTIFACT_OPS,
  ...OPENING_R1_OPS,
  openings:R(),
  stage_opening:H('StageOpening','OPENING_EVIDENCE_PAIR_NOT_ADMITTED'),
  approve_opening:H('ApproveOpening','OPENING_POSTING_HELD'),
  register_identity_crosswalk:H('RegisterIdentityCrosswalk','CROSSWALK_HELD'),
  // ---- B02 catch-up: the review queue (read UI-08) and the merged ReviewAction writer (052 api.review_action). The row fills the request's
  // version, stage, payload hash and route exactly as read; the writer compares each again. Evidence ids are not offered (sent empty).
  reviews:R(),
  review_approve:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  review_reject:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  // B02 catch-up, slice B02-I: the other two ReviewAction decisions (052). RETURN sends the request back to the requester; ACKNOWLEDGE records
  // that the reviewer saw it, never counts towards the quorum and never moves the request.
  review_return:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  review_acknowledge:C('ReviewAction',{request_id:'uuid',reason:'text',expected_request_version:'int',review_stage_key:'key',request_payload_hash:'hash',route_version_id:'uuid',stage_assignment_id:'uuid'}),
  // B02 catch-up, slice B02-I: "My requests" (read UI-14) and TransitionRequest (052, C/189): the requester withdraws their own open request;
  // any TransitionRequest holder marks a request expired once its review window has passed (the writer rechecks the clock at commit).
  // RETURN through TransitionRequest is not decided (the writer holds it: a reviewer returns a request with ReviewAction RETURN). The public
  // AdoptRequest has no handler: an approval is used only inside the owning step's own writer (e.g. B04 "use the approval").
  my_requests:R(),
  withdraw_request:C('TransitionRequest',{request_id:'uuid',expected_version:'int',reason:'text'}),
  expire_request:C('TransitionRequest',{request_id:'uuid',expected_version:'int',reason:'text'}),
  return_request:H('TransitionRequest','REVIEWER_RETURNS_REQUEST'),
  adopt_request:H('AdoptRequest','ADOPTED_BY_ITS_OWN_STEP'),
  // ---- B02 catch-up, slice B02-E: business and sites (read UI-09). The merged writers decide everything: 050 ProvisionLegalEntity (the
  // caller's key is the setup key; registration numbers stay HELD by R-06 and are never sent), ProvisionBusiness, ConfigureLocation,
  // TransitionBusinessLifecycle; the 051 command routes of the 038/042 site writers. Evidence records go by id; the read lists them.
  hierarchy:R(),
  provision_legal_entity:C('ProvisionLegalEntity',{legal_name:'text',base_currency:'key',jurisdiction_key:'key',effective_from:'instant',evidence_id:'uuid?'}),
  provision_business:C('ProvisionBusiness',{entity_id:'uuid',business_name:'text',profile_version_id:'uuid',locale:['BN','ENG_BNG','EN'],base_currency:'key',timezone:'key',effective_from:'instant'}),
  transition_business_lifecycle:C('TransitionBusinessLifecycle',{business_id:'uuid',transition:['PAUSE','RESUME','ARCHIVE'],effective_at:'instant',reason:'text',
    review_evidence_id:'uuid',reconciliation_ids:'uuid[]',expected_version:'int'}),
  create_site:C('CreateSite',{business_id:'uuid',site_name:'text',site_kind:'key',site_code:'key',effective_from:'instant'}),
  configure_location:C('ConfigureLocation',{site_id:'uuid',parent_location_id:'uuid?',location_code:'key',location_kind:'key',custodian_id:'uuid?',effective_from:'instant'}),
  pause_site:C('PauseSite',{site_id:'uuid',reason:'text',effective_from:'instant',disposition_plan_id:'uuid'}),
  resume_site:C('ResumeSite',{site_id:'uuid',effective_at:'instant',review_evidence_id:'uuid',reconciliation_ids:'uuid[]',expected_version:'int'}),
  close_site:C('CloseSite',{site_id:'uuid',effective_at:'instant',reason:'text',review_evidence_id:'uuid',reconciliation_ids:'uuid[]',expected_version:'int'}),
  // ---- B02 catch-up, slice B02-F: members (048 AddMember, on the staff screen) and reviewer roles (051 R-09; read UI-10). A role is given
  // or taken back at the workspace's root scope; the row fills the assignment's version exactly as read and the writer compares it again.
  add_member:C('AddMember',{principal_id:'uuid',valid_to:'instant?'}),
  roles:R(),
  register_role_key:C('RegisterRoleKey',{reviewer_role:'key',role_kind:['REVIEWER']}),
  assign_role:C('AssignRoleKey',{reviewer_role:'key',principal_id:'uuid',expected_version:'int',valid_to:'instant?'}),
  revoke_role:C('AssignRoleKey',{reviewer_role:'key',principal_id:'uuid',expected_version:'int',reason:'text'}),
  devices:R(),
  enroll_device:C('EnrollDevice',{principal_id:'uuid',device_key:'key',public_key_fingerprint:'hash',valid_from:'instant',valid_to:'instant'}),
  revoke_device:C('RevokeDevice',{device_id:'uuid',reason:'text',effective_at:'instant'}),
  work_context:R(),
  switch_context:C('SwitchContext',{entity_id:'uuid?',business_id:'uuid?',site_id:'uuid?',location_id:'uuid?'}),
  // "May I do this here?": the 051 resolver records the decision and answers allowed or not with its own fact. Amount resolution is HELD by
  // the writer (H3), so the console has no amount field.
  check_scope:C('ResolveScope',{place_id:'uuid',action_key:'key'}),
  // Passing on (delegating) one's own passable grant (051 GrantAuthority, delegation branch): same action and place as the parent, ALLOW
  // only, within the parent's time; the writer checks the holder, the chain and every limit again.
  delegate_authority:C('GrantAuthority',{parent_grant_id:'uuid',subject_id:'uuid',action_key:'key',place_id:'uuid',valid_from:'instant',valid_to:'instant',delegable:'bool'}),
  // ---- B04 (PROVISIONAL: the writers are on b04/workspace, migrations 067-078, not on canonical; read and basis helper UI-07). Without the
  // B04 chain in the database every B04 op answers HELD B04_NOT_ON_CANONICAL from the adapter. Money commands are MONETARY (056): the
  // effect basis (amount, currency, digest) is computed by the writer's own digest function on the server (api.ui_b04_effect_basis), never
  // by the browser; an approval needs two independent reviewers, then the writer checks it again (one use only).
  treasury:R(),
  request_budget_approval:C('PublishBudget',{entity_id:'uuid',period_id:'uuid',purpose_key:'key',approved_amount:'decimal',valid_until:'instant'}),
  publish_budget:C('PublishBudget',{entity_id:'uuid',period_id:'uuid',purpose_key:'key',approved_amount:'decimal',review_id:'uuid'}),
  request_reserve_approval:C('ReserveHeadroom',{budget_envelope_id:'uuid',amount:'decimal',purpose_ref:'uuid',commitment_until:'instant',valid_until:'instant'}),
  reserve_headroom:C('ReserveHeadroom',{budget_envelope_id:'uuid',amount:'decimal',purpose_ref:'uuid',commitment_until:'instant'}),
  release_commitment:C('ReleaseCommitment',{commitment_id:'uuid',reason:'text'}),
  request_credit_approval:C('PublishCreditPolicy',{party_id:'uuid',credit_limit:'decimal',currency:'key',valid_from:'instant',valid_to:'instant?',valid_until:'instant'}),
  publish_credit_policy:C('PublishCreditPolicy',{party_id:'uuid',credit_limit:'decimal',currency:'key',valid_from:'instant',valid_to:'instant?',review_id:'uuid'}),
  // ReleaseCommitment CONSUME (actual spend) is held by the same writer; EXPIRE has no command (a live schedule, Operational Activation R6).
  b04_consume_commitment:H('ReleaseCommitment','ACTUAL_SPEND_NOT_ADMITTED'),
  // UI-B04-S1 (067): every command HELD by its writer; the key is the writer's own hold key
  b04_post_journal:H('PostJournal','POSTING_NOT_ADMITTED'),
  b04_reverse_journal:H('ReverseJournal','POSTING_NOT_ADMITTED'),
  // UI-B04-S1 (PROVISIONAL; reads UI-13): fiscal periods and the chart of accounts through the native S1 writers (067, D-36). Each step is a
  // 052 request for exactly the payload the writer will adopt, two independent reviews on the Reviews screen, then the writer with the
  // final review. Registering a chart document needs C/299 RegisterEvidenceArtifact, which is HELD (058).
  b04_books:R(),
  b04_request_period_approval:C('DefineFiscalPeriod',{entity_id:'uuid',starts_on:'date',ends_on:'date',reason:'text',valid_until:'instant'}),
  b04_define_fiscal_period:C('DefineFiscalPeriod',{entity_id:'uuid',starts_on:'date',ends_on:'date',review_id:'uuid'}),
  b04_request_chart_approval:C('PublishChartOfAccounts',{entity_id:'uuid',revision:'int',account_definition_ref:'uuid',effective_from:'date',reason:'text',valid_until:'instant'}),
  b04_publish_chart_of_accounts:C('PublishChartOfAccounts',{entity_id:'uuid',revision:'int',account_definition_ref:'uuid',effective_from:'date',review_id:'uuid'}),
  b04_register_chart_definition:H('PublishChartOfAccounts','EVIDENCE_PRODUCER_HELD'),
  b04_publish_fx_rate:H('PublishFXRate','FX_SOURCE_EVIDENCE_NOT_ADMITTED'),
  // UI-B04-S2 (068): every command HELD by its writer; the key is the writer's own hold key
  b04_close_period:H('ClosePeriod','RECONCILIATION_EVIDENCE_NOT_ADMITTED'),
  b04_reopen_period:H('ReopenPeriod','PERIOD_NOT_CLOSABLE'),
  // UI-B04-S3 (069): every command HELD by its writer; the key is the writer's own hold key
  b04_recognize_receivable:H('RecognizeReceivable','RECOGNITION_BASIS_NOT_ADMITTED'),
  b04_allocate_open_item:H('AllocateOpenItem','TENDER_NOT_ADMITTED'),
  b04_reverse_tender_allocation:H('ReverseTenderAllocation','ALLOCATION_NOT_ADMITTED'),
  // UI-B04-S4 (070): every command HELD by its writer; the key is the writer's own hold key
  b04_reserve_stock:H('ReserveStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_release_reservation:H('ReleaseReservation','STOCK_SOURCE_NOT_ADMITTED'),
  b04_reverse_stock_movement:H('ReverseStockMovement','STOCK_SOURCE_NOT_ADMITTED'),
  b04_record_disposition:H('RecordDisposition','LOT_BRANCH_HELD'),
  // UI-B04-S5 (071): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_count_adjustment:H('ApproveCountAdjustment','STOCK_SOURCE_NOT_ADMITTED'),
  b04_confirm_receipt:H('ConfirmReceipt','STOCK_SOURCE_NOT_ADMITTED'),
  b04_dispatch_stock:H('DispatchStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_issue_stock:H('IssueStock','STOCK_SOURCE_NOT_ADMITTED'),
  b04_move_stock_within_site:H('MoveStockWithinSite','STOCK_SOURCE_NOT_ADMITTED'),
  b04_record_count:H('RecordCount','EVIDENCE_PRODUCER_HELD'),
  // UI-B04-S6 (072): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_fefo_exception:H('ApproveFEFOException','FORWARD_LINK_HELD'),
  b04_open_recall:H('OpenRecall','LOT_BRANCH_HELD'),
  b04_pack_stock:H('PackStock','LOT_BRANCH_HELD'),
  b04_place_quality_hold:H('PlaceQualityHold','LOT_BRANCH_HELD'),
  b04_record_inspection:H('RecordInspection','LOT_BRANCH_HELD'),
  b04_release_quality:H('ReleaseQuality','LOT_BRANCH_HELD'),
  b04_prepare_recall_trace_snapshot:H('PrepareRecallTraceSnapshot','LOT_BRANCH_HELD'),
  b04_trace_lot_genealogy:H('TraceLotGenealogy','LOT_BRANCH_HELD'),
  b04_validate_material_compatibility:H('ValidateMaterialCompatibility','LOT_BRANCH_HELD'),
  // UI-B04-S7 (073): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_supplier_qualification:H('ApproveSupplierQualification','EVIDENCE_PRODUCER_HELD'),
  b04_authorize_purchase:H('AuthorizePurchase','MASTER_CONTRACT_GAP'),
  b04_certify_grower_delivery:H('CertifyGrowerDelivery','FORWARD_LINK_HELD'),
  b04_close_purchase_order:H('ClosePurchaseOrder','POSTING_NOT_ADMITTED'),
  b04_match_supplier_invoice:H('MatchSupplierInvoice','POSTING_NOT_ADMITTED'),
  b04_publish_rfq:H('PublishRFQ','PURCHASE_REQUEST_SOURCE_HELD'),
  b04_record_receipt_evidence:H('RecordReceiptEvidence','EVIDENCE_PRODUCER_HELD'),
  b04_record_supplier_quote:H('RecordSupplierQuote','EVIDENCE_PRODUCER_HELD'),
  b04_record_trade_document:H('RecordTradeDocument','FORWARD_LINK_HELD'),
  b04_register_trade_shipment:H('RegisterTradeShipment','FORWARD_LINK_HELD'),
  b04_resolve_advance:H('ResolveAdvance','FORWARD_LINK_HELD'),
  b04_return_supplier_goods:H('ReturnSupplierGoods','STOCK_SOURCE_NOT_ADMITTED'),
  b04_record_purchase_request:H('RecordPurchaseRequest','DEMAND_SOURCE_HELD'),
  b04_register_non_invoice_supplier_credit_basis:H('RegisterNonInvoiceSupplierCreditBasis','EVIDENCE_PRODUCER_HELD'),
  // UI-B04-S8 (074): every command HELD by its writer; the key is the writer's own hold key
  b04_record_cash_handover:H('RecordCashHandover','CASH_CUSTODY_NOT_ADMITTED'),
  b04_record_cash_tender:H('RecordCashTender','POSTING_NOT_ADMITTED'),
  b04_record_manual_bank_tender:H('RecordManualBankTender','POSTING_NOT_ADMITTED'),
  b04_record_verified_capture:H('RecordVerifiedCapture','PROVIDER_BRANCH_HELD'),
  b04_resolve_diversion:H('ResolveDiversion','CASH_CUSTODY_NOT_ADMITTED'),
  b04_manage_cash_shift:H('ManageCashShift','CASH_CUSTODY_NOT_ADMITTED'),
  // UI-B04-S9 (075): every command HELD by its writer; the key is the writer's own hold key
  b04_authorize_refund:H('AuthorizeRefund','FORWARD_LINK_HELD'),
  b04_import_bank_statement:H('ImportBankStatement','EVIDENCE_PRODUCER_HELD'),
  b04_match_settlement:H('MatchSettlement','TENDER_NOT_ADMITTED'),
  b04_record_payroll_payment:H('RecordPayrollPayment','FORWARD_LINK_HELD'),
  b04_record_verified_refund:H('RecordVerifiedRefund','FORWARD_LINK_HELD'),
  b04_reverse_payroll_payment:H('ReversePayrollPayment','FORWARD_LINK_HELD'),
  b04_split_tender:H('SplitTender','FORWARD_LINK_HELD'),
  b04_match_bank_statement:H('MatchBankStatement','TENDER_NOT_ADMITTED'),
  // UI-B04-S10 (076): every command HELD by its writer; the key is the writer's own hold key
  b04_allocate_cost:H('AllocateCost','POSTING_NOT_ADMITTED'),
  b04_allocate_landed_cost:H('AllocateLandedCost','FORWARD_LINK_HELD'),
  b04_execute_period_allocation_slot:H('ExecutePeriodAllocationSlot','POSTING_NOT_ADMITTED'),
  b04_publish_period_allocation_schedule:H('PublishPeriodAllocationSchedule','POSTING_NOT_ADMITTED'),
  // UI-B04-S11 (077): every command HELD by its writer; the key is the writer's own hold key
  b04_approve_funding_plan:H('ApproveFundingPlan','FORWARD_LINK_HELD'),
  b04_assign_restricted_fund:H('AssignRestrictedFund','FORWARD_LINK_HELD'),
  b04_close_restricted_fund:H('CloseRestrictedFund','FORWARD_LINK_HELD'),
  b04_register_bank_instrument:H('RegisterBankInstrument','EVIDENCE_PRODUCER_HELD'),
  b04_validate_restricted_spend:H('ValidateRestrictedSpend','FORWARD_LINK_HELD'),
  // UI-B04-S12 (078): every command HELD by its writer; the key is the writer's own hold key
  b04_define_consolidation_perimeter:H('DefineConsolidationPerimeter','HELD_CONTRACT'),
  b04_generate_consolidated_close:H('GenerateConsolidatedClose','POSTING_NOT_ADMITTED'),
  b04_match_intercompany:H('MatchIntercompany','POSTING_NOT_ADMITTED'),
  b04_recognize_asset_effect:H('RecognizeAssetEffect','FORWARD_LINK_HELD'),
  b04_prepare_asset_effect_basis:H('PrepareAssetEffectBasis','FORWARD_LINK_HELD'),
  b04_publish_asset_book_version:H('PublishAssetBookVersion','FORWARD_LINK_HELD'),
});

// Screen index (M1b Owner preview rule, 2026-12-14 00:30 Asia/Dhaka): for every workspace screen, its list read, the configuration lookup it
// offers, the action keys whose facts it shows, and each command it can start with the reads that feed that command's pick lists. It mirrors
// web/workspace.js SCREENS exactly (tests/ui-workspace-client.test.mjs PV-C01), so the SERVER can say which screens and buttons to show.
export interface ScreenSpec{readonly group:'B02'|'B03'|'B04';readonly read?:string;readonly link?:true;readonly always?:true;readonly lookup?:string;
  readonly authority?:readonly string[];readonly ops:Readonly<Record<string,readonly string[]>>}
export const CONSOLE_SCREENS:Readonly<Record<string,ScreenSpec>>=Object.freeze({
  overview:{group:'B02',read:'status',always:true,authority:['GrantAuthority','RevokeAuthority','AddMember','GrantSupport','RevokeSupport','SuspendTenant','ResumeTenant','ComposeProfile','PreviewActivation','ActivateProfile','RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','CaptureOccurrence','ResolveDuplicate','StageOpening','ApproveOpening','ReviewAction'],ops:{}},
  staff:{group:'B02',read:'staff',authority:['GrantAuthority','RevokeAuthority','AddMember'],ops:{grant_authority:['staff'],grant_authority_below_root:['staff','grant_places'],add_member:[],revoke_authority:[]}},
  support:{group:'B02',read:'support',authority:['GrantSupport','RevokeSupport'],ops:{grant_support:[],revoke_support:[]}},
  suspension:{group:'B02',read:'lifecycle',authority:['SuspendTenant','ResumeTenant'],ops:{suspend_tenant:[],resume_tenant:[]}},
  resource:{group:'B02',read:'resource',ops:{}},
  configuration:{group:'B02',read:'configuration',lookup:'resolve_effective_configuration',authority:['ResolveEffectiveConfiguration','DefineAttribute','EnableTracking'],ops:{define_attribute:[],define_attribute_reference:[],define_attribute_units:[],enable_tracking:[],publish_configuration_assignment:[],reset_configuration_assignment:[]}},
  profile:{group:'B02',read:'profile',authority:['ComposeProfile','PreviewActivation','ActivateProfile'],ops:{compose_profile:['profile'],activate_profile:[],preview_activation:[]}},
  approval:{group:'B02',link:true,ops:{}},
  reviews:{group:'B02',read:'reviews',authority:['ReviewAction'],ops:{review_approve:[],review_reject:[],review_return:[],review_acknowledge:[]}},
  requests:{group:'B02',read:'my_requests',authority:['TransitionRequest'],ops:{return_request:[],adopt_request:[],withdraw_request:[],expire_request:[]}},
  roles:{group:'B02',read:'roles',authority:['RegisterRoleKey','AssignRoleKey'],ops:{register_role_key:[],revoke_role:[],assign_role:['roles']}},
  devices:{group:'B02',read:'devices',authority:['EnrollDevice','RevokeDevice'],ops:{revoke_device:[],enroll_device:[]}},
  workplace:{group:'B02',read:'work_context',authority:['SwitchContext'],ops:{switch_context:[],check_scope:['work_context'],delegate_authority:['work_context']}},
  business:{group:'B02',read:'hierarchy',authority:['ProvisionLegalEntity','ProvisionBusiness','TransitionBusinessLifecycle','CreateSite','ConfigureLocation','PauseSite','ResumeSite','CloseSite'],ops:{provision_legal_entity:['hierarchy'],provision_business:['hierarchy'],configure_location:['hierarchy'],pause_site:['hierarchy'],resume_site:['hierarchy'],close_site:['hierarchy'],create_site:[],transition_business_lifecycle:['hierarchy']}},
  parties:{group:'B03',read:'parties',authority:['RegisterParty','RegisterPartyContact','PublishMasterAttribute'],ops:{register_party:[],register_party_person:[],register_party_alias:[],register_party_contact:[],publish_master_attribute:[]}},
  items:{group:'B03',read:'items',authority:['RegisterItem','RetireMasterIdentity'],ops:{register_item:['items'],register_item_variant:[],register_item_alias:[],retire_master_identity:[]}},
  units:{group:'B03',read:'units',authority:['PublishConversion'],ops:{publish_conversion:['units'],publish_unit:[]}},
  barcodes:{group:'B03',read:'barcodes',authority:['RegisterBarcode'],ops:{register_barcode:['barcodes'],register_barcode_scheme:[],register_barcode_pack:[],register_barcode_variant:[]}},
  forms:{group:'B03',read:'forms',authority:['CaptureOccurrence','PublishFormVersion'],ops:{publish_form_version:[],capture_with_evidence:[],offline_replay:[],capture_occurrence:[]}},
  duplicates:{group:'B03',read:'duplicates',authority:['ResolveDuplicate','CaptureOccurrence'],ops:{resolve_duplicate_distinct:[],resolve_duplicate:[]}},
  rule_evidence:{group:'B03',read:'rule_evidence',authority:['RegisterRuleDefinitionEvidence'],ops:{register_rule_definition_evidence:[]}},
  opening_evidence:{group:'B03',read:'opening_evidence',authority:['RegisterOpeningSourceEvidence'],ops:{register_opening_source_evidence:[]}},
  evidence:{group:'B03',read:'evidence_intents',authority:['OpenEvidenceIntent'],ops:{open_evidence_intent:[]}},
  opening_staging:{group:'B03',read:'opening_staging',authority:['StageOpeningR1'],ops:{stage_opening_r1:[]}},
  openings:{group:'B03',read:'openings',authority:['StageOpening','ApproveOpening'],ops:{stage_opening:[],approve_opening:[],register_identity_crosswalk:[]}},
  b04_treasury:{group:'B04',read:'treasury',authority:['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy','ReviewAction'],ops:{request_budget_approval:['treasury'],request_reserve_approval:['treasury'],request_credit_approval:['parties'],b04_consume_commitment:[],b04_approve_funding_plan:[],b04_assign_restricted_fund:[],b04_close_restricted_fund:[],b04_register_bank_instrument:[],b04_validate_restricted_spend:[],publish_budget:['treasury'],reserve_headroom:['treasury'],publish_credit_policy:['parties'],release_commitment:[]}},
  b04_ledger:{group:'B04',read:'b04_books',authority:['DefineFiscalPeriod','PublishChartOfAccounts','PostJournal','ReverseJournal','PublishFXRate'],ops:{b04_request_period_approval:['b04_books'],b04_register_chart_definition:[],b04_post_journal:[],b04_reverse_journal:[],b04_publish_fx_rate:[],b04_define_fiscal_period:[],b04_publish_chart_of_accounts:[],b04_request_chart_approval:['b04_books']}},
  b04_close:{group:'B04',authority:['ClosePeriod','ReopenPeriod'],ops:{b04_close_period:[],b04_reopen_period:[]}},
  b04_open_items:{group:'B04',authority:['RecognizeReceivable','AllocateOpenItem','ReverseTenderAllocation'],ops:{b04_recognize_receivable:[],b04_allocate_open_item:[],b04_reverse_tender_allocation:[]}},
  b04_stock:{group:'B04',authority:['ReserveStock','ReleaseReservation','ReverseStockMovement','RecordDisposition'],ops:{b04_reserve_stock:[],b04_release_reservation:[],b04_reverse_stock_movement:[],b04_record_disposition:[]}},
  b04_transfer:{group:'B04',authority:['DispatchStock','ConfirmReceipt','IssueStock','MoveStockWithinSite','RecordCount','ApproveCountAdjustment'],ops:{b04_dispatch_stock:[],b04_confirm_receipt:[],b04_issue_stock:[],b04_move_stock_within_site:[],b04_record_count:[],b04_approve_count_adjustment:[]}},
  b04_quality:{group:'B04',authority:['PlaceQualityHold','RecordInspection','ReleaseQuality','OpenRecall','PrepareRecallTraceSnapshot','TraceLotGenealogy','PackStock','ApproveFEFOException','ValidateMaterialCompatibility'],ops:{b04_place_quality_hold:[],b04_record_inspection:[],b04_release_quality:[],b04_open_recall:[],b04_prepare_recall_trace_snapshot:[],b04_trace_lot_genealogy:[],b04_pack_stock:[],b04_approve_fefo_exception:[],b04_validate_material_compatibility:[]}},
  b04_purchase:{group:'B04',authority:['RecordPurchaseRequest','PublishRFQ','RecordSupplierQuote','ApproveSupplierQualification','AuthorizePurchase','RecordReceiptEvidence','MatchSupplierInvoice','ClosePurchaseOrder','ReturnSupplierGoods','RegisterNonInvoiceSupplierCreditBasis','ResolveAdvance','CertifyGrowerDelivery','RecordTradeDocument','RegisterTradeShipment'],ops:{b04_record_purchase_request:[],b04_publish_rfq:[],b04_record_supplier_quote:[],b04_approve_supplier_qualification:[],b04_authorize_purchase:[],b04_record_receipt_evidence:[],b04_match_supplier_invoice:[],b04_close_purchase_order:[],b04_return_supplier_goods:[],b04_register_non_invoice_supplier_credit_basis:[],b04_resolve_advance:[],b04_certify_grower_delivery:[],b04_record_trade_document:[],b04_register_trade_shipment:[]}},
  b04_tenders:{group:'B04',authority:['RecordCashTender','RecordManualBankTender','RecordVerifiedCapture','ManageCashShift','RecordCashHandover','ResolveDiversion'],ops:{b04_record_cash_tender:[],b04_record_manual_bank_tender:[],b04_record_verified_capture:[],b04_manage_cash_shift:[],b04_record_cash_handover:[],b04_resolve_diversion:[]}},
  b04_bank:{group:'B04',authority:['ImportBankStatement','MatchBankStatement','MatchSettlement','SplitTender','AuthorizeRefund','RecordVerifiedRefund','RecordPayrollPayment','ReversePayrollPayment'],ops:{b04_import_bank_statement:[],b04_match_bank_statement:[],b04_match_settlement:[],b04_split_tender:[],b04_authorize_refund:[],b04_record_verified_refund:[],b04_record_payroll_payment:[],b04_reverse_payroll_payment:[]}},
  b04_costing:{group:'B04',authority:['AllocateCost','AllocateLandedCost','PublishPeriodAllocationSchedule','ExecutePeriodAllocationSlot'],ops:{b04_allocate_cost:[],b04_allocate_landed_cost:[],b04_publish_period_allocation_schedule:[],b04_execute_period_allocation_slot:[]}},
  b04_group:{group:'B04',authority:['DefineConsolidationPerimeter','MatchIntercompany','GenerateConsolidatedClose','PublishAssetBookVersion','PrepareAssetEffectBasis','RecognizeAssetEffect'],ops:{b04_define_consolidation_perimeter:[],b04_match_intercompany:[],b04_generate_consolidated_close:[],b04_publish_asset_book_version:[],b04_prepare_asset_effect_basis:[],b04_recognize_asset_effect:[]}},
});

// Visibility. ALL (the default: local servers and suites) lists every op, every HELD reason and every screen, as before. RELEASED_ONLY (the
// composed runtime until 2026-12-16; kept for local suites that select it) lists only what is deployed in the database the server is connected to: deps.released()
// answers which ops' api.* functions exist there and, for commands and gated reads, whether that database passes the DEMO gate. HELD ops are
// never listed there (a step that is still held does not appear), and an op that is not listed is refused before the adapter. Hiding is not
// deleting: the code, the HELD reasons and the local tests stay.
// BUILT (Owner 2026-12-16, "তাহলে আসল সফটওয়্যার এ দেখার স্ক্রিন এর ব্যবস্থা করো"; the composed runtime since then): every SUPPORTED op whose
// api.* functions are deployed in the connected database is listed (deps.built()), with no DEMO, bound-subject or per-caller filter: the screens
// already built are shown. Each call is still decided by the database exactly as before (a command meets the DEMO gate, a read that needs a
// bound subject answers HELD). HELD and REAL_ONLY steps stay unlisted, and an unlisted op is refused before the adapter, as in RELEASED_ONLY.
// Disclosed (review r1 S2): in BUILT a B04 (PROVISIONAL) screen is shown once one of its SUPPORTED writers is deployed in the connected
// database, not once it is released; the hosted database carries only canonical (merged and applied) migrations, and each such writer is still
// refused there by the DEMO gate.
export type Visibility='ALL'|'RELEASED_ONLY'|'BUILT';
export interface WorkspaceConsoleDeps{
  read(op:string,authorization:string,tenantId:string,scopeId:string,input:Readonly<Record<string,unknown>>):Promise<unknown>;
  command(op:string,authorization:string,tenantId:string,scopeId:string,input:Readonly<Record<string,unknown>>,idempotencyKey:string):Promise<Record<string,unknown>>;
  readonly visibility?:Visibility;
  // place: given for the catalog only; the adapter then also runs each released read for this caller there (M1b P1 rework).
  released?(authorization:string,place?:{readonly tenantId:string;readonly scopeId:string}):Promise<ReadonlySet<string>>;
  // BUILT: the ops whose every api.* function is deployed and executable here (deployment only; nothing is run for the caller).
  built?(authorization:string):Promise<ReadonlySet<string>>;
}
// The ops shown: in RELEASED_ONLY only SUPPORTED ops the probe names; with no probe, or any other visibility value, nothing (fail closed).
async function visibleOps(deps:WorkspaceConsoleDeps,authorization:string,place?:{readonly tenantId:string;readonly scopeId:string}):Promise<ReadonlySet<string>>{
  const all=Object.keys(CONSOLE_OPS);
  if(deps.visibility===undefined||deps.visibility==='ALL')return new Set(all);
  // A form requiring a read cannot run with just its writer deployed.
  const available=(ops:ReadonlySet<string>)=>new Set(all.filter(op=>{
    const spec=CONSOLE_OPS[op];
    return spec.outcome==='SUPPORTED'&&ops.has(op)&&(!spec.requiresRead||ops.has(spec.requiresRead));
  }));
  if(deps.visibility==='BUILT'){
    if(typeof deps.built!=='function')throw new Error('unavailable');
    const b=await deps.built(authorization);
    return available(b);
  }
  if(deps.visibility!=='RELEASED_ONLY'||typeof deps.released!=='function')throw new Error('unavailable');
  const r=await (place===undefined?deps.released(authorization):deps.released(authorization,place));
  return available(r);
}
// Screens shown (M1b P1 rework, Owner 2026-12-14 02:00): the Workspace overview and the link screen (approval settings, its own route) are
// always listed; any other screen with a list needs that read (listed only when it answers here); a screen without a list needs one shown
// command. A command is listed when it and every read feeding it are. Authority facts are listed only when my_authority answers too.
function screensOf(ops:ReadonlySet<string>){
  const actions=new Set([...ops].map(op=>CONSOLE_OPS[op].kind==='command'||CONSOLE_OPS[op].action?CONSOLE_OPS[op].action:undefined).filter((x):x is string=>!!x));
  const out:Record<string,{group:string;ops:string[];lookup:boolean;authority:string[]}>={};
  for(const [id,s] of Object.entries(CONSOLE_SCREENS)){
    const shown=Object.entries(s.ops).filter(([op,sources])=>ops.has(op)&&sources.every(x=>ops.has(x))).map(([op])=>op);
    if(!s.link&&!s.always&&(s.read?!ops.has(s.read):!shown.length))continue;
    // B04 (PROVISIONAL) screens stay hidden until one of their writers is listed (released, or in BUILT deployed), even when their read is
    // deployed (review round 1 F1).
    if(s.group==='B04'&&!shown.length)continue;
    out[id]={group:s.group,ops:shown,lookup:!!s.lookup&&ops.has(s.lookup),authority:ops.has('my_authority')?(s.authority??[]).filter(k=>actions.has(k)):[]};
  }
  return out;
}
export interface RouteRequest{readonly method:string;readonly path:string;readonly authorization:string|undefined;readonly body:unknown}
export interface RouteResponse{readonly status:number;readonly body:unknown}

const PREFIX='/api/v1/workspace/';
const KEY=/^[A-Za-z0-9_.:/-]{1,160}$/;
const INSTANT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const DECIMAL=/^(0|[1-9][0-9]{0,23})(\.[0-9]{1,12})?$/;
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const refuse=(status:number,code:string,extra:Record<string,unknown>={}):RouteResponse=>({status,body:{code,...extra,effect_refs:[]}});
const invalid=refuse(400,'invalid_request');
const text=(v:unknown)=>typeof v==='string'&&v.length>=1&&v.length<=2000&&v===v.trim();
const value=(v:unknown)=>{
  if(!plain(v)||Object.keys(v).sort().join()!=='key,kind,value'||typeof v.key!=='string'||!KEY.test(v.key))return false;
  const x=v.value;
  switch(v.kind){
    case 'TEXT':return typeof x==='string'&&x.length>=1&&x.length<=4000;
    case 'KEY':case 'ENUM':return typeof x==='string'&&KEY.test(x);
    case 'ID':return isUuid(x);
    case 'DECIMAL':return typeof x==='string'&&x.length<=40&&/^-?(0|[1-9][0-9]*)(\.[0-9]{1,12})?$/.test(x);
    case 'INTEGER':return Number.isSafeInteger(x);
    case 'BOOLEAN':return typeof x==='boolean';
    case 'DATE':return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
    case 'DATETIME':return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(x)&&!Number.isNaN(Date.parse(x));
    default:return false; // REFERENCE and unknown kinds: the writer holds REFERENCE; the console does not offer it
  }
};
function validSelectors(v:unknown):v is {kind:string;record_ref:string}[]{
  if(!Array.isArray(v)||v.length>30)return false;
  const seen=new Set<string>();
  for(const x of v){
    if(!plain(x)||Object.keys(x).length!==2||!Object.hasOwn(x,'kind')||!Object.hasOwn(x,'record_ref')||
      typeof x.kind!=='string'||!KEY.test(x.kind)||!isUuid(x.record_ref))return false;
    const pair=x.kind+' '+x.record_ref.toLowerCase();
    if(seen.has(pair))return false;
    seen.add(pair);
  }
  return true;
}
function check(rule:Rule,v:unknown):boolean{
  if(Array.isArray(rule))return typeof v==='string'&&rule.includes(v);
  const optional=typeof rule==='string'&&rule.endsWith('?');
  if(optional&&v===undefined)return true;
  switch((rule as string).replace('?','')){
    case 'uuid':return isUuid(v);
    case 'intent_text':return typeof v==='string'&&v.trim().length>0&&[...v].length<=160&&!v.includes('\0');
    case 'opening_mappings':return validOpeningMappings(v);
    case 'source_description':return typeof v==='string'&&v.length>0&&v.length<=8000&&[...v].length<=4000&&!v.includes('\0');
    case 'evidence_bytes':return typeof v==='string'&&v.length>0&&v.length<=1398104&&v.length%4===0&&
      /^[A-Za-z0-9+/]+={0,2}$/.test(v);
    case 'expiry':return typeof v==='string'&&v[16]===':'&&check('as_of',v);
    case 'hash':return typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
    case 'key':return typeof v==='string'&&KEY.test(v);
    case 'text':return text(v);
    // a calendar day that exists (2027-02-30 does not): the request writer takes any payload, so the shape is checked here
    case 'date':return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
    case 'selectors':return validSelectors(v);
    case 'as_of':return typeof v==='string'&&INSTANT.test(v)&&check('date',v.slice(0,10))&&!v.startsWith('0000-')&&
      Number(v.slice(11,13))<24&&Number.isFinite(Date.parse(v))&&(!/[+-]\d\d:\d\d$/.test(v)||Number(v.slice(-5,-3))<=15);
    case 'instant':return typeof v==='string'&&INSTANT.test(v)&&!Number.isNaN(Date.parse(v));
    case 'decimal':return typeof v==='string'&&DECIMAL.test(v);
    case 'int':return Number.isSafeInteger(v)&&(v as number)>=0;
    case 'bool':return typeof v==='boolean';
    case 'uuid[]':return Array.isArray(v)&&v.length<=200&&v.every(isUuid)&&new Set(v).size===v.length;
    case 'text[]':return Array.isArray(v)&&v.length>=1&&v.length<=1000&&v.every(text)&&new Set(v).size===v.length;
    case 'key[]':return Array.isArray(v)&&v.length>=1&&v.length<=64&&v.every(x=>typeof x==='string'&&KEY.test(x))&&new Set(v).size===v.length;
    case 'values':return Array.isArray(v)&&v.length>=1&&v.length<=200&&v.every(value)&&new Set(v.map(x=>(x as {key:string}).key)).size===v.length;
    default:return false;
  }
}
function validInput(spec:OpSpec,input:unknown):input is Record<string,unknown>{
  if(!plain(input))return false;
  if(!Object.keys(input).every(k=>Object.hasOwn(spec.fields,k)))return false;
  if(!Object.entries(spec.fields).every(([k,rule])=>check(rule,input[k])))return false;
  if(spec===CONSOLE_OPS.resolve_effective_configuration){
    const sel=input.selectors as {kind:string;record_ref:string}[];
    if(input.setting_key==='tracking.dimension')return sel.length===1&&sel[0].kind==='dimension';
    if(input.setting_key==='attribute.schema')return sel.length===1?sel[0].kind==='attribute_key':
      sel.length===2&&sel.map(x=>x.kind).sort().join()==='attribute_key,entity_kind'&&sel[0].record_ref.toLowerCase()===sel[1].record_ref.toLowerCase();
  }
  return true;
}
// JSON-safe receipt: primitives, ISO instants and arrays of them only; `replayed` becomes the response status.
function receiptOf(r:Record<string,unknown>):Record<string,unknown>{
  const out:Record<string,unknown>={};
  const prim=(v:unknown):unknown=>v instanceof Date?v.toISOString():typeof v==='bigint'?String(v):
    (v===null||typeof v==='string'||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))?v:undefined;
  for(const [k,v] of Object.entries(r)){
    if(k==='replayed'||!/^[a-z][a-z0-9_]{0,63}$/.test(k))continue;
    if(Array.isArray(v)){const a=v.map(prim);if(a.every(x=>x!==undefined))out[k]=a;continue;}
    const p=prim(v);if(p!==undefined)out[k]=p;
  }
  return out;
}
// Database refusal -> plain code. Only the writer's own hold key (HELD: <KEY>: ...) is passed on, so the screen can name the hold.
export function classifyRefusal(e:unknown):RouteResponse{
  const code=(e as {code?:unknown})?.code,message=String((e as {message?:unknown})?.message??'');
  if(e instanceof TypeError&&message==='restricted_unauthenticated')return refuse(401,'unauthenticated');
  if(code==='42501')return refuse(403,'not_authorized');
  if(code==='55000'){const m=/^HELD: ([A-Z][A-Z0-9_]{2,80}):/.exec(message);return refuse(409,'held',{reason:m?m[1]:null});}
  // C1E01 (035 effect enforcement): the money step was not admitted by its approval check; only its key (e.g. APPROVAL_INVALID) is passed on.
  if(code==='C1E01'){const m=/^enforcement_held:([A-Z][A-Z0-9_]{2,80})$/.exec(message);return refuse(409,'not_approved',{reason:m?m[1]:null});}
  // A writer's own refusal token (lower-case words joined by '_', e.g. support_expiry_outside_policy) is passed on so the screen can say WHICH
  // rule refused, in plain words; any other database text (constraint names, values, detail) is never passed on.
  const token=/^[a-z][a-z0-9_]{2,80}$/.test(message)?{reason:message}:{};
  if(code==='23505')return refuse(409,'conflict',token);
  // 23P01 (exclusion, e.g. fiscal_period_overlap of the S1 writer) is a refusal of the request too, not an outage.
  if(typeof code==='string'&&(code.startsWith('22')||code==='23514'||code==='23503'||code==='23502'||code==='23P01'))return refuse(422,'refused_invalid',code.startsWith('22')?{}:token);
  if(code==='40001'||code==='40P01')return refuse(503,'retry',token);
  return refuse(503,'unavailable');
}

export function createWorkspaceConsoleRoute(deps:WorkspaceConsoleDeps){
  return async function handle(req:RouteRequest):Promise<RouteResponse|null>{
    if(!req.path.startsWith(PREFIX))return null;
    const op=req.path.slice(PREFIX.length);
    const held=refuse(403,'held');
    if(req.method!=='POST'||(op!=='catalog'&&!Object.hasOwn(CONSOLE_OPS,op)))return held;
    if(typeof req.authorization!=='string'||!req.authorization.length)return refuse(401,'unauthenticated');
    const b=req.body;
    if(!plain(b)||!isUuid(b.tenant_id)||!isUuid(b.scope_id))return invalid;
    if(op==='catalog'&&Object.keys(b).length!==2)return invalid;
    let ops:ReadonlySet<string>;
    // A probe fault is an outage; only a subject that is not signed in is 401 (review round 1 F11).
    try{ops=await visibleOps(deps,req.authorization,op==='catalog'?{tenantId:b.tenant_id as string,scopeId:b.scope_id as string}:undefined);}catch(e){return e instanceof TypeError&&e.message==='restricted_unauthenticated'?refuse(401,'unauthenticated'):refuse(503,'unavailable');}
    if(op==='catalog'){
      const all=deps.visibility===undefined||deps.visibility==='ALL';
      const meta=(s:OpSpec)=>({kind:s.kind,outcome:s.outcome,action:s.action??null,reason:s.reason??null});
      // Owner 2026-12-19 (E-113, Center H-18.1): in the preview every screen and every action opens, live or not. explore lists, for showing
      // only, every op that is NOT live here (with its HELD/REAL_ONLY reason, or null when its api.* function is simply not deployed) and every
      // screen with all its ops. It opens nothing: ops and screens above stay the live set, and an op that is not live is still refused below
      // before the adapter (code held, reason NOT_RELEASED), so nothing is written.
      const explore=deps.visibility==='BUILT'?{explore:{ops:Object.fromEntries(Object.entries(CONSOLE_OPS).filter(([k])=>!ops.has(k)).map(([k,s])=>[k,meta(s)])),
        screens:screensOf(new Set(Object.keys(CONSOLE_OPS)))}}:{};
      return {status:200,body:{visibility:all?'ALL':deps.visibility==='BUILT'?'BUILT':'RELEASED_ONLY',configuration_settings:CONFIGURATION_KEYS,
        ops:Object.fromEntries(Object.entries(CONSOLE_OPS).filter(([k])=>ops.has(k)).map(([k,s])=>[k,meta(s)])),
        screens:screensOf(ops),...explore}};
    }
    if(!ops.has(op))return refuse(403,'held',{reason:'NOT_RELEASED'});
    const spec=CONSOLE_OPS[op];
    const allowed=spec.kind==='command'?['tenant_id','scope_id','input','idempotency_key']:['tenant_id','scope_id','input'];
    if(!Object.keys(b).every(k=>allowed.includes(k)))return invalid;
    if(spec.kind==='command'&&spec.outcome!=='SUPPORTED')return refuse(403,spec.outcome==='HELD'?'held':'real_only',{reason:spec.reason});
    const input=b.input===undefined?{}:b.input;
    if(!validInput(spec,input))return invalid;
    try{
      if(spec.kind==='read')return {status:200,body:await deps.read(op,req.authorization,b.tenant_id,b.scope_id,input)};
      if(typeof b.idempotency_key!=='string'||!KEY.test(b.idempotency_key))return invalid;
      const r=await deps.command(op,req.authorization,b.tenant_id,b.scope_id,input,b.idempotency_key);
      return {status:200,body:{status:r.replayed===true?'REPLAYED':'COMMITTED',receipt:receiptOf(r),effect_refs:[]}};
    }catch(e){return classifyRefusal(e);}
  };
}
