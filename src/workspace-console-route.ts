// Workspace console route (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed): POST /api/v1/workspace/<op>.
// It exists only when a server wires in trusted dependencies (createApp(..., {workspaceConsole})); the default server keeps every /api/v1
// path denied. The route decides NOTHING about business or authority: it checks the request SHAPE, refuses commands whose server outcome is
// HELD or REAL_ONLY before any database call (so a disabled control in the browser is also refused here), forwards a supported request to
// the injected adapter (every adapter call is an api.* function that re-proves the verified subject's authority), and turns a refusal into a
// plain code. The body carries only tenant_id, scope_id, input (the op's typed fields) and, for commands, the caller's idempotency_key.
// Responses: read -> {rows|...}; command -> {status: COMMITTED | REPLAYED, receipt}; refusal -> {code, reason?}. No database text leaks.
import {isUuid} from './contract.ts';

export type Outcome='SUPPORTED'|'HELD'|'REAL_ONLY';
type Rule='uuid'|'uuid?'|'key'|'key?'|'text'|'text?'|'date'|'instant'|'instant?'|'decimal'|'decimal?'|'int'|'int?'|'bool'|'uuid[]'|'key[]'|'text[]?'|'values'|'hash'|'selectors'|'as_of'|'intent_text'|'expiry'|readonly string[];
export interface OpSpec{readonly kind:'read'|'command';readonly outcome:Outcome;readonly action?:string;readonly reason?:string;readonly fields:Readonly<Record<string,Rule>>}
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
  grant_authority:C('GrantAuthority',{subject_id:'uuid',action_key:'key',valid_from:'instant',valid_to:'instant',effect:['ALLOW','DENY'],delegable:'bool'}),
  revoke_authority:C('RevokeAuthority',{grant_id:'uuid',reason:'text'}),
  grant_authority_below_root:H('GrantAuthority','SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED'),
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
  // UI-003 / C301. The envelope supplies the selected scope. No artifact or caller-supplied hash of the request.
  open_evidence_intent:C('OpenEvidenceIntent',{intent_kind:['RULE_DEFINITION','CAPABILITY_BLUEPRINT'],
    intent_key:'intent_text',target_key:'intent_text',version_key:'intent_text',target_digest:'hash',expires_at:'expiry'}),
  register_evidence_artifact:H('RegisterEvidenceArtifact','EVIDENCE_PAIR_NOT_ADMITTED'),
  open_opening_intent:H('OpenEvidenceIntent','OPENING_INTENT_KIND_NOT_ADMITTED'),
  open_other_rule_intent:H('OpenEvidenceIntent','RULE_DEFINITION_FAMILY_NOT_ADMITTED'),
  read_scoped_projection:R({projection_key:'key',page_size:'int?'},'ReadScopedProjection'),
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

export interface WorkspaceConsoleDeps{
  read(op:string,authorization:string,tenantId:string,scopeId:string,input:Readonly<Record<string,unknown>>):Promise<unknown>;
  command(op:string,authorization:string,tenantId:string,scopeId:string,input:Readonly<Record<string,unknown>>,idempotencyKey:string):Promise<Record<string,unknown>>;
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
    case 'hash':return typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
    case 'key':return typeof v==='string'&&KEY.test(v);
    case 'text':return text(v);
    case 'intent_text':return typeof v==='string'&&v.trim().length>0&&[...v].length<=160&&!v.includes('\0');
    case 'expiry':return typeof v==='string'&&v[16]===':'&&check('as_of',v);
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
  if(spec===CONSOLE_OPS.read_scoped_projection&&input.page_size!==undefined)
    return typeof input.page_size==='number'&&input.page_size>=1&&input.page_size<=500;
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
    if(op==='catalog'){
      if(Object.keys(b).length!==2)return invalid;
      return {status:200,body:{configuration_settings:CONFIGURATION_KEYS,ops:Object.fromEntries(Object.entries(CONSOLE_OPS).map(([k,s])=>[k,{kind:s.kind,outcome:s.outcome,action:s.action??null,reason:s.reason??null}]))}};
    }
    const spec=CONSOLE_OPS[op];
    const allowed=spec.kind==='command'?['tenant_id','scope_id','input','idempotency_key']:['tenant_id','scope_id','input'];
    if(!Object.keys(b).every(k=>allowed.includes(k)))return invalid;
    if(spec.kind==='command'&&spec.outcome!=='SUPPORTED')return refuse(403,spec.outcome==='HELD'?'held':'real_only',{reason:spec.reason});
    const input=b.input===undefined?{}:b.input;
    // Distinguish the named opening hold without admitting it into the C301 kind list.
    if(op==='open_evidence_intent'&&plain(input)&&input.intent_kind==='OPENING_IMPORT'&&
      validInput(spec,{...input,intent_kind:'RULE_DEFINITION'})&&typeof b.idempotency_key==='string'&&KEY.test(b.idempotency_key))
      return refuse(409,'held',{reason:'OPENING_INTENT_KIND_NOT_ADMITTED'});
    if(!validInput(spec,input))return invalid;
    try{
      if(spec.kind==='read'){
        const fields=op==='read_scoped_projection'?{projection_key:input.projection_key,page_size:input.page_size??50}:input;
        return {status:200,body:await deps.read(op,req.authorization,b.tenant_id,b.scope_id,fields)};
      }
      if(typeof b.idempotency_key!=='string'||!KEY.test(b.idempotency_key))return invalid;
      if(op==='open_evidence_intent'){
        if(input.intent_kind==='RULE_DEFINITION'&&input.target_key!=='APPROVAL'&&input.target_key!=='method_version_ref')
          return refuse(409,'held',{reason:'RULE_DEFINITION_FAMILY_NOT_ADMITTED'});
      }
      const r=await deps.command(op,req.authorization,b.tenant_id,b.scope_id,input,b.idempotency_key);
      return {status:200,body:{status:r.replayed===true?'REPLAYED':'COMMITTED',receipt:receiptOf(r),effect_refs:[]}};
    }catch(e){
      if(op==='read_scoped_projection'&&(e as {code?:unknown})?.code==='42883'&&
        /^function api\.read_scoped_projection\(/.test(String((e as Error).message)))
        return refuse(409,'held',{reason:'PROJECTION_NOT_INTEGRATED'});
      return classifyRefusal(e);
    }
  };
}
