import {reactivationRead,reactivationReady,reactivationWrite} from './app-actions.js';
// Match routes without downloading the report and simulation editors.
const scenarioRead='scenario_runs',scenarioWrite='run_scenario';
const impactRead='impact_previews',impactWrite='create_impact_preview';
const trackingRead='tracking_versions',trackingWrite='enable_tracking_synthetic';
const projectionRead='read_scoped_projection',projectionWrite='refresh_projection',reportWrite='publish_report',metricWrite='publish_metric_definition';
import {subjectRead,subjectReady,subjectWrite} from './app-actions.js';
// CORE 10 app (card S1, Center H-21.1..H-21.6, Owner E-117): the Owner's own app, built fresh, separate from the old
// workspace console (web/workspace.js), which now opens only in the hidden test mode (/?console).
//
// Levels and addresses (H-21.1): #/o owner board -> #/b/{business} business board -> #/b/{business}/s/{site} site board;
// below either board: /{module} (a task hub of 07E38R) and /{module}/f/{op} (one task's form).
// Rules kept here: every list and state comes from the server (the session's workspaces, the 'hierarchy' read and the
// 'catalog' answer); no number is made up; a task that is not live opens and says so in plain words, never sends anything
// (H-21.6 b); technical names appear only behind the ⓘ button. Engine, permission, review and audit rules are unchanged
// (H-21.6 c): only confirmed synthetic actions can submit through the existing workspace route.
import {activationRead,activationReady,activationWrite,packRead,packWrites} from './app-actions.js';
import {placesRead,intentRead,intentReady,stageRead,stageReady,evidencePairs,evidencePair,artifactReady,stageWrite,intentWrite} from './app-actions.js';
import {productFinder,purchaseReady,APP_REQUEST_SCREEN,requestOp,optionsOp,resultsOp} from './app-actions.js';
import {deskMenu,deskOps,deskReady,ownScope,salesPages,stepOps,placeOps} from './app-actions.js';
import { isMethodRight, publicationInstant, valuationTarget, valuationFacts, checkedValuation, actionPlan, actionSheet, keyWord, jobFor, jobSheet, synthetic, sendAttempt } from './app-actions.js';
import {deviceKeysWork,deviceKind,deviceNameKind,makeDevice,savedDevice} from './app-actions.js';
import { createLanguage, validateBundle, isProfileId, SAFE_FAILURE } from './language.js';

// The task hubs of the experience layer (07E38R 01_TASK_HUB_REGISTRY, EXTERNAL left out: it opens only with its own purpose
// and authority). Each lists the existing console screens whose tasks belong to it; a hub with none is DESIGN only.
export const HUBS = Object.freeze([
  { id: 'BUSINESS', screens: ['business', 'profile', 'configuration', 'parties', 'items', 'units', 'barcodes', 'forms', 'duplicates', 'openings'] },
  { id: 'SALES', screens: [] },
  { id: 'PURCHASE', screens: ['b04_purchase'] },
  { id: 'STOCK', screens: ['b04_stock', 'b04_transfer', 'b04_quality'] },
  { id: 'OPERATIONS', screens: [] },
  { id: 'MONEY', screens: ['b04_treasury', 'b04_ledger', 'b04_close', 'b04_open_items', 'b04_tenders', 'b04_bank', 'b04_costing', 'b04_group'] },
  { id: 'PEOPLE', screens: ['staff', 'roles', 'devices', 'workplace', 'support'] },
  { id: 'INSIGHTS', screens: [] },
  { id: 'CONTROL', screens: ['overview', 'approval', 'reviews', 'requests', 'suspension', 'resource'] },
].map(h => Object.freeze({ ...h, screens: Object.freeze(h.screens) })));
// Center S_Screen_map. The last column records the profile hints in the sheet.
// Unassigned designs remain browsable under All pack designs, never inferred from a company name.
export const MENU = [
  ['O01', 'Home', 'status hierarchy reviews my_requests', ''],
  ['O02', 'Business', 'hierarchy', ''],
  ['O03', 'Setup', 'provision_business compose_profile preview_activation provision_legal_entity create_site configure_location', ''],
  ['O04', 'Setup', 'profile compose_profile preview_activation activate_profile', ''],
  ['O05', 'Setup', 'hierarchy provision_legal_entity', ''],
  ['O06', 'Approvals', 'reviews review_subject review_approve review_reject review_return review_acknowledge', ''],
  ['O07', 'Approvals', 'my_requests review_subject withdraw_request expire_request return_request adopt_request', ''],
  ['O08', 'People', 'staff grant_places grant_authority revoke_authority grant_authority_below_root add_member delegate_authority', ''],
  ['O09', 'People', 'roles register_role_key assign_role revoke_role', ''],
  ['O10', 'People', 'work_context my_authority grant_authority grant_authority_below_root check_scope delegate_authority', ''],
  ['O11', 'Shell', 'work_context switch_context', ''],
  ['O12', 'Devices', 'devices enroll_device revoke_device', ''],
  ['O13', 'Security', 'support grant_support revoke_support', ''],
  ['O14', 'Settings', '', ''],
  ['O15', 'Settings', 'configuration resolve_effective_configuration', ''],
  ['O16', 'Settings', 'configuration define_attribute define_attribute_reference define_attribute_units enable_tracking publish_configuration_assignment reset_configuration_assignment', ''],
  ['O17', 'Settings', '', ''],
  ['O18', 'System', 'resource lifecycle suspend_tenant resume_tenant', ''],
  ['O19', 'System', '', ''],
  ['O20', 'Reports', 'b04_define_consolidation_perimeter b04_generate_consolidated_close', ''],
  ['O21', 'Group', 'b04_match_intercompany', ''],
  ['O22', 'Money', 'treasury request_budget_approval publish_budget request_reserve_approval reserve_headroom release_commitment b04_consume_commitment', ''],
  ['O23', 'Money', 'b04_books account_roles set_account_role b04_request_period_approval b04_define_fiscal_period b04_request_chart_approval b04_publish_chart_of_accounts b04_register_chart_definition b04_publish_fx_rate', ''],
  ['O24', 'Money', 'b04_approve_funding_plan b04_assign_restricted_fund', ''],
  ['O25', 'Audit', '', ''],
  ['O26', 'Backup', '', ''],
  ['O27', 'Insight', '', ''],
  ['O28', 'Shell', '', ''],
  ['O29', 'Shell', '', ''],
  ['B01', 'Home', 'hierarchy', ''],
  ['B02', 'Setup', 'profile compose_profile preview_activation activate_profile', ''],
  ['B03', 'Setup', 'hierarchy create_site pause_site resume_site close_site', ''],
  ['B04', 'Setup', 'hierarchy transition_business_lifecycle', ''],
  ['B05', 'Setup', '', ''],
  ['B06', 'Items', 'items register_item register_item_variant register_item_alias', ''],
  ['B07', 'Items', 'items register_item register_item_variant register_item_alias retire_master_identity', ''],
  ['B08', 'Items', 'units publish_conversion publish_unit', ''],
  ['B09', 'Items', 'barcodes register_barcode register_barcode_variant register_barcode_scheme register_barcode_pack', ''],
  ['B10', 'Parties', 'parties register_party register_party_person register_party_alias register_party_contact publish_master_attribute', ''],
  ['B11', 'Parties', 'parties register_party register_party_person register_party_alias register_party_contact publish_master_attribute b04_approve_supplier_qualification', ''],
  ['B12', 'Opening', 'openings stage_opening opening_plan approve_opening register_identity_crosswalk', ''],
  ['B13', 'Capture', 'forms capture_occurrence publish_form_version capture_with_evidence offline_replay', ''],
  ['B14', 'Capture', 'duplicates resolve_duplicate resolve_duplicate_distinct', ''],
  ['B15', 'Buying', 'b04_record_purchase_request', ''],
  ['B16', 'Buying', 'b04_publish_rfq b04_record_supplier_quote', ''],
  ['B17', 'Buying', 'purchase_orders b04_authorize_purchase b04_close_purchase_order', ''],
  ['B18', 'Buying', 'b04_confirm_receipt b04_record_receipt_evidence', ''],
  ['B19', 'Buying', 'b04_match_supplier_invoice', ''],
  ['B20', 'Buying', 'b04_return_supplier_goods', ''],
  ['B21', 'Buying', 'b04_resolve_advance', ''],
  ['B22', 'Stock', '', ''],
  ['B23', 'Stock', 'b04_confirm_receipt b04_dispatch_stock', ''],
  ['B24', 'Stock', 'b04_approve_count_adjustment b04_record_count', ''],
  ['B25', 'Stock', 'b04_reserve_stock b04_release_reservation', ''],
  ['B26', 'Stock', 'b04_open_recall b04_place_quality_hold b04_record_inspection b04_release_quality', ''],
  ['B27', 'Stock', 'b04_record_disposition', ''],
  ['B28', 'Stock', 'b04_pack_stock', ''],
  ['B29', 'Stock', 'b04_approve_fefo_exception', ''],
  ['B30', 'Stock', 'b04_reverse_stock_movement', ''],
  ['B31', 'Sales', '', ''],
  ['B32', 'Sales', '', ''],
  ['B33', 'Sales', '', ''],
  ['B34', 'Sales', '', ''],
  ['B35', 'Sales', 'b04_authorize_refund b04_record_verified_refund', ''],
  ['B36', 'Sales', 'treasury request_credit_approval publish_credit_policy', ''],
  ['B37', 'Sales', 'b04_recognize_receivable b04_allocate_open_item', ''],
  ['B38', 'Sales', '', ''],
  ['B39', 'Sales', '', ''],
  ['B40', 'Money', 'b04_record_cash_tender b04_split_tender', ''],
  ['B41', 'Money', 'b04_record_manual_bank_tender b04_import_bank_statement b04_match_bank_statement', ''],
  ['B42', 'Money', 'b04_post_journal b04_reverse_journal', ''],
  ['B43', 'Money', 'b04_close_period b04_reopen_period', ''],
  ['B44', 'Money', 'b04_allocate_cost b04_publish_period_allocation_schedule', ''],
  ['B45', 'Money', '', ''],
  ['B46', 'Reports', '', ''],
  ['B47', 'HR', '', ''],
  ['B48', 'HR', '', ''],
  ['B49', 'HR', '', ''],
  ['B50', 'HR', '', ''],
  ['B51', 'HR', '', ''],
  ['B52', 'HR', 'b04_record_payroll_payment', ''],
  ['B53', 'HR', '', ''],
  ['B54', 'HR', '', ''],
  ['B55', 'Assets', 'b04_publish_asset_book_version', ''],
  ['B56', 'Assets', '', ''],
  ['B57', 'Agreements', '', ''],
  ['B58', 'Settings', 'business_options resolve_effective_configuration', ''],
  ['B59', 'Guide', '', ''],
  ['S01', 'Home', 'hierarchy', ''],
  ['S02', 'Home', 'my_requests', ''],
  ['S03', 'Setup', 'hierarchy configure_location', ''],
  ['S04', 'Setup', 'hierarchy pause_site resume_site close_site', ''],
  ['S05', 'People', 'grant_authority_below_root', ''],
  ['S06', 'Stock', '', ''],
  ['S07', 'Stock', 'b04_confirm_receipt b04_record_receipt_evidence', ''],
  ['S08', 'Stock', 'b04_dispatch_stock', ''],
  ['S09', 'Stock', 'b04_move_stock_within_site', ''],
  ['S10', 'Stock', 'b04_issue_stock', ''],
  ['S11', 'Stock', 'b04_record_count', ''],
  ['S12', 'Sales', 'b04_record_cash_tender b04_split_tender', ''],
  ['S13', 'Money', 'b04_record_cash_handover b04_resolve_diversion b04_manage_cash_shift', ''],
  ['S14', 'Devices', '', ''],
  ['S15', 'Offline', 'offline_replay', ''],
  ['S16', 'Settings', 'resolve_effective_configuration publish_form_version', ''],
  ['PB1', 'Production', 'recipes', 'T01 T02 T05'],
  ['PB2', 'Production', 'work_orders release_work_order', 'T01 T02 T05'],
  ['PB3', 'Production', 'transformations transform_lot', 'T01 T02 T05'],
  ['PB4', 'Stock', '', 'T01 T02 T05'],
  ['PB5', 'Stock', '', 'T01 T02 T05'],
  ['PB6', 'Sales', '', 'T01 T02 T05'],
  ['PB7', 'Production', '', 'T01 T02 T05'],
  ['PR1', 'Sales', '', 'T02'],
  ['PR2', 'Sales', '', 'T02'],
  ['PR3', 'Kitchen', '', 'T02'],
  ['PP1', 'Production', '', 'T04'],
  ['PP2', 'Sales', '', 'T04'],
  ['PP3', 'Stock', '', 'T03 T04'],
  ['PRG', 'Service', '', 'T03 T04 T09'],
  ['PM1', 'Production', '', 'T05'],
  ['PM2', 'Production', '', 'T05'],
  ['PM3', 'Production', '', 'T05'],
  ['PI1', 'Import', '', 'T07'],
  ['PI2', 'Import', '', 'T07'],
  ['PC1', 'Project', '', 'T06'],
  ['PC2', 'Project', '', 'T06'],
  ['PC3', 'Project', '', 'T06'],
  ['PC4', 'Project', '', 'T06'],
  ['PE1', 'Online', '', 'T08'],
  ['PE2', 'Online', '', 'T08'],
  ['PS1', 'Service', '', 'T09'],
  ['PS2', 'Service', '', 'T09'],
  ['PT1', 'Tech', '', 'T10'],
  ['PT2', 'Tech', '', 'T10'],
  ['PA1', 'Rental', '', '-'],
  ['PD1', 'Collection', '', 'DAIRY'],
].map(([id, group, ops, profiles]) => ({ id, group, ops: ops.split(' ').filter(Boolean), profiles: profiles.split(' ').filter(Boolean) }));
// Unbound designs from Center. A design can never acquire a command handler through this index.
const DESIGN_TASKS = {
  O03: 'ProvisionBusinessHierarchy',
  O14: 'PublishPolicy RegisterRuleDefinition',
  O17: 'PublishLocalePolicy',
  O18: 'SetResourceMode EvaluateResourceBudget',
  O20: 'ReadScopedProjection PublishReport',
  O21: 'ChangeGroup',
  O24: 'RegisterAgreement ApproveDistributionBasis',
  O25: 'RecordEvidence AssignIndependentCheck ResolveDiscrepancy',
  O26: 'CreateBackupManifest RequestExport VerifyRestore ApproveRestore PlaceLegalHold',
  O27: 'RunScenario CreateImpactPreview PublishForecast',
  B02: 'RetirePack',
  B05: 'PublishBrand PublishWorkspaceLayout',
  B19: 'RecognizeSupplierCreditNote',
  B26: 'CloseRecall',
  B31: 'CommitOrder CancelOrder AcceptReturn',
  B32: 'ApprovePrice',
  B33: 'PublishBenefit',
  B34: 'RecordDelivery',
  B35: 'AuthorizeRemedy',
  B38: 'RecordLead AdvanceOpportunity BuildAudience DispatchCampaign',
  B39: 'OpenSupportCase EscalateSupportCase',
  B45: 'CalculateTax ClassifyTaxLine PrepareTaxWorkpaper',
  B46: 'PublishMetricDefinition PublishReport RefreshProjection',
  B47: 'RegisterWorker LinkWorkerIdentity PublishEmploymentVersion',
  B48: 'RecordPunch DeriveAttendance RecordWorkTime',
  B49: 'PublishShift PublishWorkCalendar AssignCoverage',
  B50: 'PublishLeavePolicy ApproveLeave AccrueLeave',
  B51: 'ApproveOvertime ApproveWorkforceAdvance',
  B52: 'PublishCompensationVersion CalculatePayRun FreezePayRun',
  B53: 'OpenRecruitment RecordTrainingEvidence RecordPerformanceReview',
  B54: 'StartExitClearance ProposeFinalSettlement',
  B55: 'RegisterAsset AssignAsset RetireAsset',
  B56: 'PublishMaintenancePlan RecordMaintenance RecordWarrantyClaim',
  B57: 'RegisterAgreement CalculateRoyalty BindFranchiseOutlet',
  B59: 'GenerateGuide',
  S05: 'AssignWorkerSite',
  S12: 'CommitOrder',
  S14: 'IngestDeviceReading',
  S16: 'PublishLocalePolicy',
  PB1: 'PublishRecipeBOM',
  PB2: 'ReleaseWorkOrder ConsumeInputs RecordYield ReturnInputs',
  PB3: 'TransformLot',
  PB6: 'CommitOrder RecordDelivery AuthorizeRemedy',
  PB7: 'CompleteTrial',
  PR1: 'PublishMenu',
  PR2: 'ManageTableSession MergeGuestChecks PartitionGuestCheck',
  PR3: 'DispatchKitchenTicket TransitionKitchenTicketLine VoidPreparedOrder',
  PP1: 'PublishRecipeBOM TransformLot',
  PP2: 'RecordDealerRebate',
  PP3: 'RecordWarrantyClaim',
  PRG: 'IntakeRepair ReturnCustomerProperty RegisterServiceJob AcceptService',
  PM1: 'PublishRecipeBOM ScheduleOperation',
  PM2: 'ReleaseWorkOrder RecordOperationProgress RecordDowntime ConsumeInputs RecordYield',
  PM3: 'RecordSubcontractIssue RecordSubcontractReceipt',
  PI1: 'RecordCustomsStatus',
  PC1: 'RegisterProject RecordProjectDocument CloseProject',
  PC2: 'PublishBOQ ApproveVariation',
  PC3: 'CertifyProgress RecordMilestoneEvidence ReleaseRetention',
  PC4: 'ReturnProjectMaterial',
  PE1: 'PublishChannelPage RollbackChannelPage',
  PE2: 'CommitOrder RecordDelivery',
  PS1: 'RegisterServiceJob PublishQuote ScheduleService RecordWorkTime AcceptService',
  PS2: 'RecordFieldActivity',
  PT1: 'GrantCustomerEntitlement RenewCustomerContract AmendCustomerSubscription',
  PT2: 'OpenSupportCase EscalateSupportCase',
  PA1: 'BookAsset DispatchRentalAsset AcceptAssetReturn RegisterLeaseTerms',
  PD1: 'RegisterGrowerContract ReconcileGrowerSettlement',
  O19: 'AccrueIncentive AdoptWorkshopRelease AmendPayRun ApproveEligiblePurge AuthorizeDriveScope CancelLeave CarryLeaveBalance ChangeEntitlement ConfigureProviderConnection DispatchProviderIntent EvaluateObligation EvaluateReleaseGate ExportAndOffboard ExportDocumentRevision ExtendRecallScope IssuePlatformInvoice ManageRoomFolio OpenEvidenceIntent PrepareMarketingContributionBasis PreviewPurge ProposeBridge ProposeDecision ProposeRegulatedPack ProposeReplenishment ProposeRetentionPolicy ProvisionTenant PublishCropPlan PublishDonorReport PublishFranchiseTerms PublishPlatformPlan PublishProjectBillingBasis PublishVerifiedRule ReconcileAmbiguousUpload ReconcileFranchiseSettlement ReconcileProviderAttempt RecordAssetDowntime RecordAssetMeterReading RecordCandidateDecision RecordComplianceEvidence RecordConsent RecordDonation RecordMarketingContribution RecordMigrationReceipt RecordParityEvidence RecordPartnerEvidence RecordPlatformSettlement RecordRecallDisposition RecordRegulatoryCertification RecordScenarioReviewAndMonitor RecordVehicleService RegisterAdapterVersion RegisterBaselineEvidence RegisterCapability RegisterCapabilityBlueprint RegisterEvidenceArtifact RegisterFixture ReleaseLegalHold RequestAIAnalysis RequestAction RequestPartialDayLeave RequestUpgradeApproval ResetFixture RevokeCustomerEntitlement RevokeWorkerIdentity SubmitFilingIntent TransitionActivationLane TransitionCapabilityAssignment TransitionFranchiseOutlet TransitionPayRun TransitionPlatformSubscription VerifyCallback VerifyExchangeAdapter',
};
const designsFor = screen => (DESIGN_TASKS[screen] ?? '').split(' ').filter(Boolean);
const HUB_IDS = new Set(['MORE', 'PACKS', ...HUBS.map(h => h.id), ...MENU.map(x => x.group.toUpperCase())]);
// Group links to native routes only. These are navigation steps, never
// completion flags, implicit transfers, site assignments or pack activation.
export function workflowGroups(type) {
  const bakery=type==='T01';
  if (!bakery && type!=='T04') return [];
  return [
    ['catalog',['B06','B08','B09','B11']],
    ['buy',['B15','B16','B17','B18','B19','B20']],
    ['stock',bakery?['B22','S06','PB4','B24']:['B22','S06','PP3','B24']],
    bakery?['production',['PB1','PB2','PB3','PB7','B26']]:['paint',['PP1','B26']],
    ['transfer',[...(bakery?['PB5']:[]),'B23','S08','S07','S09']],
    ['sale',['B31','B32',...(bakery?['PB6']:['PP2']),'S12','B34','B35']],
    ['close',['B40','S13','B42','B46']],
    ['control',['O06','O25','B13','B02','B58']]
  ];
}
export function menuFor(level, type, packs = false) {
  return MENU.filter(x => packs ? level === 'b' && x.id.startsWith('P')
    : x.id[0] === level.toUpperCase() || (level === 'b' && x.profiles.includes(typeOf(type))));
}
// The Center currently supplies profile associations. No pack is activated by viewing its design.
export const PROFILE_TYPES = ['T01','T02','T03','T04','T05','T06','T07','T08','T09','T10','DAIRY','IMG'];
const PACK_ACTIONS = {
  PB1: 'PublishRecipeBOM',
  PB2: 'ReleaseWorkOrder ConsumeInputs RecordYield ReturnInputs',
  PB3: 'TransformLot',
  PB4: 'TraceLotGenealogy EnableTracking',
  PB5: 'DispatchStock ConfirmReceipt',
  PB6: 'CommitOrder RecordDelivery AuthorizeRemedy',
  PB7: 'CompleteTrial',
  PR1: 'PublishMenu',
  PR2: 'ManageTableSession MergeGuestChecks PartitionGuestCheck',
  PR3: 'DispatchKitchenTicket TransitionKitchenTicketLine VoidPreparedOrder',
  PP1: 'PublishRecipeBOM ValidateMaterialCompatibility TransformLot',
  PP2: 'RecordDealerRebate',
  PP3: 'RecordWarrantyClaim',
  PRG: 'IntakeRepair ReturnCustomerProperty RegisterServiceJob AcceptService',
  PM1: 'PublishRecipeBOM ScheduleOperation',
  PM2: 'ReleaseWorkOrder RecordOperationProgress RecordDowntime ConsumeInputs RecordYield',
  PM3: 'RecordSubcontractIssue RecordSubcontractReceipt',
  PI1: 'RegisterTradeShipment RecordTradeDocument RegisterBankInstrument RecordCustomsStatus',
  PI2: 'AllocateLandedCost PublishFXRate',
  PC1: 'RegisterProject RecordProjectDocument CloseProject',
  PC2: 'PublishBOQ ApproveVariation',
  PC3: 'CertifyProgress RecordMilestoneEvidence ReleaseRetention',
  // Material for a project is its own task. The plain issue of stock (B24) carries no project, so it does not open this page.
  PC4: 'ReturnProjectMaterial',
  PE1: 'PublishChannelPage RollbackChannelPage',
  PE2: 'CommitOrder ReserveStock RecordDelivery MatchSettlement',
  PS1: 'RegisterServiceJob PublishQuote ScheduleService RecordWorkTime AcceptService',
  PS2: 'RecordFieldActivity',
  PT1: 'GrantCustomerEntitlement RenewCustomerContract AmendCustomerSubscription',
  PT2: 'OpenSupportCase EscalateSupportCase',
  PA1: 'BookAsset DispatchRentalAsset AcceptAssetReturn RegisterLeaseTerms',
  PD1: 'CertifyGrowerDelivery RegisterGrowerContract ReconcileGrowerSettlement',
};
export function screenOps(catalog, row) {
  const actions = new Set((PACK_ACTIONS[row.id] ?? DESIGN_TASKS[row.id] ?? '').split(' ').filter(Boolean));
  const ops = new Set(row.ops);
  if (row.id==='B01') ops.add('business_home');
  if (['B02','O04'].includes(row.id)) {ops.add(reactivationRead);ops.add(reactivationWrite);}
  if (['O16','O27'].includes(row.id)) {ops.add(trackingRead);ops.add(trackingWrite);}
  if (row.id==='O27') {ops.add(scenarioRead);ops.add(impactRead);}
  if (['O16','B06','B10','B11'].includes(row.id))
    ops.add(opState(catalog,'master_attributes')==='LIVE' ? 'master_attributes' : 'publish_master_attribute');
  if (row.id==='O20') {ops.add(projectionRead);ops.add(projectionWrite);ops.add(metricWrite);}
  if (row.id==='O14') {ops.add(subjectRead);ops.add(subjectWrite);}
  if (['O04','B02'].includes(row.id)) for (const op of [activationRead,activationWrite,packRead,...packWrites]) ops.add(op);
  if (['O25','B12'].includes(row.id)) {ops.add(stageRead);ops.add(stageWrite);}
  if (row.id==='O25') {
    ops.add(intentRead); ops.add(intentWrite); ops.add(placesRead);
    for (const pair of evidencePairs) { ops.add(pair.list);ops.add(pair.write); }
  }
  if (row.id===APP_REQUEST_SCREEN.id) { ops.add(requestOp); ops.add(resultsOp); }
  // A treasurer without the business hierarchy can still inspect journal holds.
  if (row.id==='O23') for (const op of ['b04_post_journal','b04_reverse_journal']) {
    if ((catalog?.ops?.[op] ?? catalog?.explore?.ops?.[op])?.outcome==='HELD') ops.add(op);
  }
  if (actions.size) {
    for (const source of [catalog?.ops, catalog?.explore?.ops]) {
      for (const [op, meta] of Object.entries(source ?? {}))
        // The server sells over the counter only. A custom order (PB6) or an online order (PE2) is still a design.
        if (meta?.kind === 'command' && actions.has(meta.action) && !(op==='commit_order' && row.id.startsWith('P'))) ops.add(op);
    }
  }
  // The report a screen shows by itself, and the pages with several steps.
  if (REPORTS[row.id]) ops.add(REPORTS[row.id]);
  for (const op of APP_REPORT_VIEWS[REPORTS[row.id]] ?? []) ops.add(op);
  for (const op of Object.keys(deskOps)) if (deskMenu[deskOps[op]].includes(row.id)) ops.add(op);
  // An advance to a supplier is used under B21, not among what customers owe (B37).
  if (row.id==='B37') ops.delete('b04_allocate_open_item');
  return [...ops].filter(op => opState(catalog, op));
}
// What a screen lists as tasks: not the report it shows by itself, and not a step inside a page.
export const taskOps = (catalog, row) => screenOps(catalog, row)
  .filter(op => !stepOps.includes(op) && op !== REPORTS[row.id] && !Object.values(APP_REPORT_VIEWS).flat().includes(op));
const bestState = states => states.includes('LIVE') ? 'LIVE' : states.includes('BUILT') ? 'BUILT' : 'DESIGN';
// #237, #181, #182. A read becoming available must never enable its corresponding writer.
// Actual routes used by the app. These descriptors carry no permission facts.
export const APP_LEDGER_SCREENS=Object.freeze([
  Object.freeze({id:'B42',group:'B04',read:'journals'}),
  Object.freeze({id:'B46',group:'B04',read:'trial_balance'})
]);
export const APP_REPORTS = Object.freeze({B18:'receipts', S07:'receipts', B22:'stock_on_hand', S06:'stock_on_hand', B30:'stock_movements',
  B19:'supplier_bills', B21:'supplier_payables', B41:'supplier_payments', B31:'sales', B37:'customer_dues', B40:'customer_payments',
  ...Object.fromEntries(APP_LEDGER_SCREENS.map(({id,read})=>[id,read]))});

// Keep the server's exact instant (including microseconds). Never page a
// changed report or carry its continuation into another business or site.
export function ledgerPage(body,input) {
  if (body.page===undefined && body.snapshot===undefined && body.next_page===undefined)
    return !input.page && !input.snapshot && !input.from_at && !input.as_of && body.from_at==null && body.complete ? null : false;
  // Date.parse truncates fractional milliseconds. The filters are whole
  // seconds but a continuation can include all six PostgreSQL digits.
  const sameTime=(a,b)=>typeof a==='string' && typeof b==='string' && Date.parse(a)===Date.parse(b) &&
    (a.match(/\.(\d+)/)?.[1]??'').padEnd(6,'0')===(b.match(/\.(\d+)/)?.[1]??'').padEnd(6,'0');
  const page=input.page??0;
  if (body.page!==page || !/^[0-9a-f]{64}$/.test(body.snapshot) ||
      body.business_id!==input.business_id || body.site_id!==(input.site_id??null) ||
      body.rows.length>500 || body.complete!==(page===0 && body.next_page===null) ||
      (body.next_page!==null && (body.next_page!==page+1 || body.rows.length!==500)) ||
      (input.snapshot && (body.snapshot!==input.snapshot || body.as_of!==input.as_of || !body.rows.length)) ||
      (input.from_at ? !sameTime(body.from_at,input.from_at) : body.from_at!=null) ||
      (input.as_of && !sameTime(body.as_of,input.as_of))) return false;
  return {page,next:body.next_page,as_of:body.as_of,snapshot:body.snapshot};
}
// Stock, documents and supplier accounts come in pages of 500 rows. The next page belongs to the same moment: it is asked for with
// the time and the fingerprint of the first page. null: the server sent no page. false: the page does not fit the request.
export function stockPage(body,input) {
  const page=input.page??0;
  if (body.page===undefined && body.next_page===undefined) return page ? false : null;
  if (body.page!==page || body.rows.length>500 || body.complete!==(page===0 && body.next_page===null) ||
      !/^[0-9a-f]{64}$/.test(body.snapshot) || (input.snapshot && body.snapshot!==input.snapshot) ||
      (body.next_page!==null && (body.next_page!==page+1 || body.rows.length!==500))) return false;
  return {page,next:body.next_page,as_of:body.as_of,snapshot:body.snapshot};
}
// The stock screens can show the same places by quantity or by value.
export const APP_STOCK_VIEWS=Object.freeze(['stock_on_hand','stock_valuation']);
// A screen with two reports of the same places: stock by quantity or by value, sales one by one or by the day. Each has its own read.
export const APP_REPORT_VIEWS=Object.freeze({stock_on_hand:APP_STOCK_VIEWS,sales:Object.freeze(['sales','daily_sales','below_cost'])});
const VIEW_WORDS={stock_on_hand:'ap.stockQty',stock_valuation:'ap.stockValue',sales:'ap.sale.byBill',daily_sales:'ap.report.daily_sales',below_cost:'ap.report.below_cost'};
const REPORTS = APP_REPORTS;
function reportState(catalog, op) {
  return catalog?.ops?.[op]?.kind === 'read' && opState(catalog,op) === 'LIVE' ? 'LIVE' : 'BUILT';
}
const calendarDay = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
// Why goods moved. Some sources go both ways, and each way has a word of its own; a source this app does not know yet says so instead of nothing.
export const moveSource=({source,direction})=>['OPENING','RECEIPT','REVERSAL','ISSUE','WASTE','COUNT','SALE','SALE_BACK'].includes(source) ? source
  : ['TRANSFER','MAKING','MADE','CHANGED'].includes(source) && ['IN','OUT'].includes(direction) ? source+'.'+direction : 'OTHER';
export function validReport(body, route, tenant, op = REPORTS[route.screen]) {
  if (!op || !UUID.test(route.business) || (route.level === 's' && !UUID.test(route.site)) ||
      !Array.isArray(body?.rows) ||
      (body.tenant_id !== undefined && body.tenant_id !== tenant) ||
      (body.business_id !== undefined && body.business_id !== route.business) ||
      (body.site_id !== undefined && body.site_id !== (route.site ?? null)) ||
      typeof body.complete !== 'boolean' ||
      typeof body.as_of !== 'string' || !calendarDay(body.as_of.slice(0,10)) ||
      !/T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(body.as_of) || !Number.isFinite(Date.parse(body.as_of))) return false;
  const exact = v => typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v);
  const named = v => !!typedName(v);
  return body.rows.every(row => {
    if (row?.business_id !== route.business || (row.tenant_id !== undefined && row.tenant_id !== tenant) ||
        (route.site && row.site_id !== route.site) || (row.site_id !== null && !UUID.test(row.site_id))) return false;
    if (op.startsWith('supplier_')) return named(row.supplier_label) && exact(row.amount) && /^[A-Z]{3}$/.test(row.currency ?? '') &&
      (op === 'supplier_payments' ? ['PAYMENT','ADVANCE','ADVANCE_USED','REVERSAL'].includes(row.kind)
        : ['BILL','ADVANCE'].includes(row.kind) && ['OPEN','PARTIAL','CLEARED'].includes(row.state) && exact(row.paid) && exact(row.open));
    if (['sales','customer_dues'].includes(op)) return UUID.test(row.id) && UUID.test(row.site_id) && named(row.site_label) && named(row.customer_label) && !!row.order_code &&
      ['PAID','UNPAID','PARTIAL','CANCELLED','RETURNED'].includes(row.state) && [row.gross,row.discount,row.net,row.paid,row.owed,row.returned ?? '0'].every(exact) && /^[A-Z]{3}$/.test(row.currency ?? '');
    if (op === 'customer_payments') return (['ADVANCE','ADVANCE_BACK'].includes(row.kind) || UUID.test(row.order_id) && !!row.order_code) && named(row.customer_label) && exact(row.amount) && /^[A-Z]{3}$/.test(row.currency ?? '');
    if (op === 'below_cost') return UUID.test(row.id) && UUID.test(row.order_id) && calendarDay(row.day) && !!row.order_code && named(row.site_label) && named(row.item_label) && named(row.unit) &&
      [row.qty,row.net,row.cost,row.loss].every(exact) && /^[A-Z]{3}$/.test(row.currency ?? '');
    if (op === 'daily_sales') return calendarDay(row.day) && UUID.test(row.site_id) && named(row.site_label) && Number.isSafeInteger(row.orders) &&
      [row.gross,row.discount,row.net,row.received,row.owed,row.back_waste ?? '0',row.back_cost ?? '0',row.from_advance ?? '0',row.advance_in ?? '0',row.advance_back ?? '0'].every(exact) && (row.cost === undefined || exact(row.cost)) && /^[A-Z]{3}$/.test(row.currency ?? '');
    if (op === 'stock_movements') return UUID.test(row.movement_id) && ['IN','OUT'].includes(row.direction) && typeof row.can_reverse === 'boolean' &&
      !!row.site_id && named(row.site_label) && named(row.item_label) && named(row.unit) && exact(row.quantity);
    if (op === 'receipts' || APP_STOCK_VIEWS.includes(op))
      return !!row.site_id && named(row.site_label) && named(row.item_label) && named(row.unit) && exact(row.quantity) &&
        (op !== 'stock_valuation' || (exact(row.value) && /^[A-Z]{3}$/.test(row.currency ?? ''))) &&
        (op !== 'receipts' || (named(row.document_label) && calendarDay(row.received_on)));
    return named(row.account_label) && exact(row.debit) && exact(row.credit) && typeof row.currency === 'string' &&
      /^[A-Z]{3}$/.test(row.currency) && (op !== 'journals' || (calendarDay(row.posted_on) && named(row.document_label)));
  });
}
// Deployment coverage (screenState) is the Master inventory, not a permission.
// These display facts never authorize a post. A catalog in BUILT mode lists
// installed functions even for callers who cannot use them.
export function operationCapability(catalog, op, ctx) {
  const deployed = opState(catalog,op);
  if (!deployed) return 'PLANNED';
  if (deployed !== 'LIVE') return 'BUILT_HELD';
  const meta=catalog.ops[op];
  if (meta.kind==='read') {
    const part=ctx.reads?.[op];
    if (part?.failed!==undefined) return part.failed===403 ? 'NOT_GIVEN' : 'VERIFICATION_FAILED';
    if (Array.isArray(part?.rows)) return 'READ_ONLY';
    // Live, but not read here yet. That is neither access nor "not live": the person has to open it.
    return catalog.visibility==='RELEASED_ONLY' && !ctx.scoped ? 'READ_ONLY' : 'OPEN';
  }
  const grant=commandGrant(catalog,op,ctx);
  // Given at a site or a legal entity, so the company's own permission list cannot tell. The page asks at that place.
  if (!grant.plan && placeOps.includes(op) && !ctx.offline && !ctx.pack && ctx.ws && synthetic(ctx.marker,ctx.ws)) return 'OPEN';
  if (!grant.plan) return grant;
  const {plan}=grant;
  for (const source of plan.reads) {
    if (catalog.ops?.[source]?.kind!=='read') return 'BUILT_HELD';
    const state=operationCapability(catalog,source,ctx);
    if (state!=='READ_ONLY') return state;
  }
  return 'OPERATIONAL';
}
// A grant permits checking picker dependencies. It cannot establish readiness by itself.
function commandGrant(catalog,op,ctx) {
  const meta=catalog.ops[op];
  if (meta.kind!=='command' || !meta.action) return 'VERIFICATION_FAILED';
  if (ctx.offline || !ctx.ws || !synthetic(ctx.marker,ctx.ws) || ctx.pack) return 'BUILT_HELD';
  const plan=actionPlan(op,ctx.registry?.operations?.[op],catalog,ctx.marker,ctx.ws);
  if (!plan || !Object.values(catalog.screens??{}).some(s=>s.ops?.includes(op))) return 'BUILT_HELD';
  const facts=ctx.authority;
  if (!facts) return 'BUILT_HELD';
  if (facts.failed===403) return 'NOT_GIVEN';
  if (!Array.isArray(facts.rows)) return 'VERIFICATION_FAILED';
  const matches=facts.rows.filter(f=>f?.action_key===meta.action);
  if (matches.length!==1 || typeof matches[0].allowed!=='boolean') return 'VERIFICATION_FAILED';
  const [grant]=matches;
  if (!grant.allowed) return 'NOT_GIVEN';
  if (!['ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'].includes(grant.fact)) return 'VERIFICATION_FAILED';
  if (['grant_authority','grant_authority_below_root'].includes(op) && grant.fact!=='ROOT_ALLOW_FACT') return 'NOT_GIVEN';
  if (grant.valid_to!=null) {
    if (publicationInstant(grant.valid_to)===null || !Number.isFinite(facts.now?.())) return 'VERIFICATION_FAILED';
    if (Date.parse(grant.valid_to)<=facts.now()) return 'NOT_GIVEN';
  }
  return {plan};
}
export function capabilitySummary(states) {
  // One successful read cannot hide another failure or establish write access.
  return ['VERIFICATION_FAILED','OPERATIONAL','OPEN','READ_ONLY','NOT_GIVEN','BUILT_HELD'].find(s=>states.includes(s)) ?? 'PLANNED';
}
export function screenCapability(catalog,row,ctx) {
  if (!catalog || ctx.failed) return 'VERIFICATION_FAILED';
  const report=REPORTS[row.id];
  if (report) return reportState(catalog,report)==='LIVE'
    ? operationCapability(catalog,report,{...ctx,scoped:true}) : 'BUILT_HELD';
  if (row.id==='O14' && (catalog.approvalFailed || catalog.support===null)) return 'VERIFICATION_FAILED';
  const coverage=screenState(catalog,row);
  if (coverage==='DESIGN') return 'PLANNED';
  if (coverage==='BUILT') return 'BUILT_HELD';
  if (['O19','O28'].includes(row.id)) return 'READ_ONLY';
  const states=taskOps(catalog,row).map(op=>operationCapability(catalog,op,{...ctx,pack:row.id.startsWith('P')}));
  if (row.id==='O14' && (catalog.approvalOverview || catalog.support)) states.push('READ_ONLY');
  return capabilitySummary(states);
}

export function screenState(catalog, row) {
  if (REPORTS[row.id]) return reportState(catalog, REPORTS[row.id]);
  if (row.id === 'O14') return catalog?.approvalOverview || catalog?.support ||
    [subjectRead,subjectWrite].some(op=>opState(catalog,op)==='LIVE') ? 'LIVE' : 'BUILT';
  if (catalog?.ops && ['O19','O28'].includes(row.id)) return 'LIVE';
  const state = bestState(taskOps(catalog, row).map(op => opState(catalog, op)));
  // Center PB4 and PB5 map directly to the stock tasks in the server's preview inventory.
  if (['PB4','PB5'].includes(row.id) && state === 'BUILT' &&
      taskOps(catalog,row).some(op => Object.hasOwn(catalog?.explore?.ops ?? {},op))) return 'BUILT';
  // A held shared operation alone does not establish that a pack is built.
  return row.id.startsWith('P') && state !== 'LIVE' ? 'DESIGN' : state;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OP = /^[a-z][a-z0-9_]{0,63}$/;

// Some SQL labels contain a location, account or chart code rather than a name.
// Display server-supplied names only. Raw identifiers stay in the information disclosure.
export function readableName(value, bangla = false, actions = new Set()) {
  if (typeof value !== 'string' || !value.trim() ||
    /[\da-f]{8}-[\da-f]{4}-|\d{4}-\d\d-\d\d|\bUTC\b|\b(?:WH-|FAC-|T)\d+\b|\bapi\.|_/i.test(value) ||
    value.split(/[^a-zA-Z0-9]+/).some(word => actions.has(word))) return null;
  return bangla ? value.replace(/\d/g, n => '০১২৩৪৫৬৭৮৯'[n]) : value;
}
// The name of a business, site, product, supplier or shelf was typed by a person, so Oil_5L, T20 biscuit and WH-1 are names, not codes.
// Hiding one makes two products look the same. Only a missing name or a machine identifier has nothing to show.
export function typedName(value, bangla = false) {
  if (typeof value !== 'string' || !value.trim() || /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-/i.test(value)) return null;
  return bangla ? value.replace(/\d/g, n => '০১২৩৪৫৬৭৮৯'[n]) : value;
}
export function rightWord(action, has) {
  if (typeof action!=='string' || !action) return null;
  const op=action.replace(/([a-z0-9])([A-Z])/g,'$1_$2').replace(/([A-Z])([A-Z][a-z])/g,'$1_$2').toLowerCase();
  return ['ap.right.'+action,'ws.moneyStep.'+action,'ap.read.'+op,'ap.read.b04_'+op,'ws.op.'+op,'ws.op.b04_'+op,'ap.design.'+action].find(has) ?? null;
}
export function humanLabel(op, row) {
  const kinds = { hierarchy: ['BUSINESS','ENTITY','SITE'], items: ['ITEM'], treasury: ['ENTITY','CREDIT'], b04_books: ['ENTITY'] };
  return kinds[op]?.includes(row.kind) ? row.label : null;
}

// Parameterless list contracts only. The server must independently list the operation as a live read.
const LIST_READS = new Set(['status','hierarchy','reviews','my_requests','staff','grant_places','support','lifecycle',
  'resource','configuration','profile','parties','items','units','barcodes','forms','duplicates','openings','roles',
  'devices','work_context','treasury','b04_books']);
const latinDigits = text => text.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
const numericBarcode = row => row?.kind === 'BARCODE' && typeof row.code === 'string' && /^\d{1,160}$/.test(row.code);
export function itemBarcodes(rows) {
  const byItem = new Map();
  for (const row of rows) {
    if (!numericBarcode(row) || row.state !== 'ACTIVE' || !UUID.test(row.item_id)) continue;
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, new Set());
    byItem.get(row.item_id).add(row.code);
  }
  return byItem;
}
// ui_item_master marks current rules in each scope. Do not infer precedence or inverse rates.
export function itemConversions(item, rows) {
  return rows.filter(row => row?.kind === 'CONVERSION' && row.in_effect === true &&
    (row.item_id === null || row.item_id === item.id) && item.base_uom_id &&
    (row.from_uom_id === item.base_uom_id || row.to_uom_id === item.base_uom_id));
}
// Migration 103 accepts canonical positive decimal strings, never binary floats.
export function requestGoods(rows) {
  const units = new Map(rows.filter(row => row?.kind === 'UNIT' && Number.isInteger(row.unit_precision) &&
    row.unit_precision >= 0 && row.unit_precision <= 12).map(row => [row.id,row.unit_precision]));
  return rows.filter(row => row?.kind === 'ITEM' && row.item_kind === 'GOODS' && row.state === 'ACTIVE')
    .map(row => ({...row, precision:units.get(row.base_uom_id) ?? null}));
}
// Lot metadata is optional and local to one purchased line (088 and 091).
export function validReceiptLot(value) {
  return value === '' || /^[A-Za-z0-9_.:/-]{1,160}$/.test(latinDigits(value));
}
export function validExpiry(value) {
  if (value === '') return true;
  const parts = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(latinDigits(value));
  if (!parts) return false;
  const [,day,month,year] = parts.map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return year > 0 && day > 0 && day <= [0,31,leap ? 29 : 28,31,30,31,30,31,31,30,31,30,31][month];
}
// Receipt and transfer storage (089, 091) allows zero, unlike manual demand.
export function validReceiptQuantity(value, precision) {
  if (typeof value !== 'string' || !Number.isInteger(precision) || precision < 0 || precision > 12) return false;
  const text = latinDigits(value);
  return /^\d{1,26}(\.\d{1,12})?$/.test(text) && (text.split('.')[1]?.length ?? 0) <= precision;
}
export function validRequestQuantity(value, precision = 12) {
  if (typeof value !== 'string') return false;
  const text = latinDigits(value);
  return Number.isInteger(precision) && (text.split('.')[1]?.length ?? 0) <= precision &&
    text !== '0' && /^(0|[1-9][0-9]{0,25})(\.[0-9]{0,11}[1-9])?$/.test(text);
}
export function activeSuppliers(rows) {
  return rows.filter(row => row?.state === 'ACTIVE' && UUID.test(row.id) &&
    Array.isArray(row.roles) && row.roles.includes('supplier'));
}
export function partyRoleName(role) {
  return typeof role==='string' && /^[a-z][a-z0-9_]{0,63}$/.test(role) ? role.replace(/_+/g,' ').trim() : null;
}
const partyReferences = row => ['roles','roles_later','roles_ended'].flatMap(k=>Array.isArray(row[k]) ? row[k] : []);
export function roleStatus(row) {
  if (row.kind!=='ASSIGNMENT' || typeof row.holds_role!=='boolean') return null;
  return row.holds_role ? 'ws.field.in_effect' : 'ap.notInEffect';
}
export function listRows(rows, r) {
  return rows.filter(row => {
    if (!row || typeof row !== 'object') return false;
    if (r.op === 'work_context') return ['CURRENT','PLACE','MYGRANT'].includes(row.kind);
    if (r.op === 'treasury') return ['BUDGET','APPROVAL','COMMITMENT','CREDIT'].includes(row.kind);
    if (r.op === 'roles') return row.kind !== 'MEMBER';
    if (r.op === 'items') return row.kind === 'ITEM';
    if (r.op === 'units') return ['UNIT','CONVERSION'].includes(row.kind);
    if (r.op === 'barcodes') return row.kind === 'BARCODE';
    if (r.op === 'parties' && ['B10','B11'].includes(r.screen))
      return Array.isArray(row.roles) && row.roles.some(role => String(role).toUpperCase() === (r.screen === 'B10' ? 'CUSTOMER' : 'SUPPLIER'));
    if (r.op === 'hierarchy') {
      if (r.site) return (r.screen !== 'S03' && row.id === r.site) || (row.kind === 'LOCATION' && row.parent_id === r.site);
      if (r.business) return row.id === r.business || (row.kind === 'SITE' && row.parent_id === r.business);
      return row.kind !== 'PROFILE' && row.kind !== 'EVIDENCE';
    }
    if (r.op === 'my_requests') return row.kind === 'MINE' || (r.screen==='O07' && row.kind==='LAPSED' && row.window_passed===true);
    return true;
  });
}
// Preserve exact decimals from the database. No coercion to Number, rounding or assumed currency.
// Only zeros after the second decimal are left out: they are column padding, not part of the amount.
export function amountText(amount, currency, bn) {
  if (typeof amount !== 'string' || !/^-?\d+(\.\d+)?$/.test(amount) || !/^[A-Z]{3}$/.test(currency ?? '')) return null;
  const [whole, fraction] = amount.replace(/^-/, '').split('.');
  const prefix = whole.slice(0,-3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const value = (amount.startsWith('-') ? '−' : '') + (prefix ? prefix + ',' : '') + whole.slice(-3)
    + (fraction ? '.' + fraction.replace(/^(\d{2}\d*?)0+$/, '$1') : '');
  return (currency === 'BDT' ? '৳' : currency + ' ') + (bn ? value.replace(/\d/g, n => '০১২৩৪৫৬৭৮৯'[n]) : value);
}

// app-text.js carries a message as [BN,ENG_BNG,EN] (0 or 2 in the middle: the same text as there), followed by what differs from a plain label. The locale files pass through unchanged.
export function unpackBundle(bundle) {
  return {...bundle,messages:Object.fromEntries(Object.entries(bundle?.messages ?? {}).map(([key,m])=>
    [key,Array.isArray(m) ? {type:'label',terms:[],BN:m[0],ENG_BNG:m[m[1]] ?? m[1],EN:m[2],...m[3]} : m]))};
}
// Address -> place. Anything that does not parse is the owner board (never an error page for a typed address).
export function parseRoute(hash) {
  const s = String(hash ?? '').replace(/^#\/?/, '').split('/').filter(Boolean);
  const home = { level: 'o' };
  if (s[0] !== 'o' && (s[0] !== 'b' || !UUID.test(s[1] ?? ''))) return home;
  const r = s[0] === 'o' ? home : { level: 'b', business: s[1] };
  let i = r.level === 'o' ? 1 : 2;
  // #/b/{id}/s alone is the Sites tab (B03): the business's own site list, not a copy of the business board (S1 NIT).
  if (r.level === 'b' && s[i] === 's' && s.length === i + 1) return { ...r, view: 'sites' };
  if (r.level === 'b' && s[i] === 's') { if (!UUID.test(s[i + 1] ?? '')) return r; r.level = 's'; r.site = s[i + 1]; i += 2; }
  const hub = (s[i] ?? '').toUpperCase();
  if (!HUB_IDS.has(hub)) return r;
  r.hub = hub; i += 1;
  if (MENU.some(x => x.id === s[i])) r.screen = s[i++];
  if (r.level === 'o' && UUID.test(s[i] ?? '')) r.tenant = s[i++];
  if (s[i] === 'f' && (OP.test(s[i + 1] ?? '') || designsFor(r.screen).includes(s[i + 1]))) r.op = s[i + 1];
  if (r.op && UUID.test(s[i + 2] ?? '')) r.record = s[i + 2];
  return r;
}
export function routeHash(r) {
  if (!r || (r.level !== 'o' && !r.business)) return '#/o';
  if (r.view === 'sites' && r.level === 'b' && !r.hub) return '#/b/' + r.business + '/s';
  let h = r.level === 'o' ? '#/o' : '#/b/' + r.business + (r.site ? '/s/' + r.site : '');
  if (r.hub) h += '/' + r.hub.toLowerCase() + (r.screen ? '/' + r.screen : '') + (r.tenant ? '/' + r.tenant : '') + (r.op ? '/f/' + r.op + (r.record ? '/' + r.record : '') : '');
  return h;
}

// State of one task from the catalog answer: LIVE when the server lists it as runnable here, BUILT when it is only in the
// explore list (it exists but is held, real-data only or not deployed here). Nothing else is claimed.
export function opState(catalog, op) {
  if (op===reactivationWrite && catalog?.ops?.[op] && !reactivationReady(catalog)) return 'BUILT';
  if (op===subjectWrite && catalog?.ops?.[op] && !subjectReady(catalog)) return 'BUILT';
  if (op===activationWrite && catalog?.ops?.[op] && !activationReady(catalog)) return 'BUILT';
  if (op===stageWrite && catalog?.ops?.[op] && !stageReady(catalog)) return 'BUILT';
  const pair=evidencePair(op);
  if (pair && op===pair.write && catalog?.ops?.[op] && !artifactReady(catalog,pair)) return 'BUILT';
  if (op===intentWrite && catalog?.ops?.[op] && !intentReady(catalog)) return 'BUILT';
  if ([resultsOp,optionsOp].includes(op) && catalog?.ops?.[op] &&
      ![resultsOp,optionsOp].every(k=>catalog.ops[k]?.kind==='read' && catalog.ops[k].outcome==='SUPPORTED')) return 'BUILT';
  if (op===requestOp && catalog?.ops?.[op] && !purchaseReady(catalog)) return 'BUILT';
  if (['request_attribute_publication','publish_master_attribute'].includes(op) && catalog?.ops?.[op] &&
      (catalog.ops[op].kind!=='command' || catalog.ops[op].action!=='PublishMasterAttribute' ||
       catalog.ops.master_attributes?.kind!=='read' || catalog.ops.master_attributes.outcome!=='SUPPORTED' ||
       !catalog.screens?.publications?.ops?.includes(op))) return 'BUILT';
  // LIVE only when the server says the task is SUPPORTED here; a listed task with any other outcome is held (review of #196, SHOULD 2).
  if (catalog?.ops && Object.hasOwn(catalog.ops, op)) return catalog.ops[op]?.outcome === 'SUPPORTED' ? 'LIVE' : 'BUILT';
  if (catalog?.explore?.ops && Object.hasOwn(catalog.explore.ops, op)) return 'BUILT';
  return null;
}
// The tasks of a hub, from the screens the server describes (all screens in the explore list, else the live ones).
export function hubOps(catalog, hub) {
  const screens = catalog?.explore?.screens ?? catalog?.screens ?? {};
  const out = [];
  for (const id of HUBS.find(h => h.id === hub)?.screens ?? []) {
    const ops = Array.isArray(screens[id]?.ops) ? screens[id].ops.filter(op => opState(catalog, op)) : [];
    if (ops.length) out.push({ screen: id, ops });
  }
  return out;
}
export function hubState(catalog, hub) {
  const groups = hubOps(catalog, hub);
  if (!groups.length) return 'DESIGN';
  return groups.some(g => g.ops.some(op => opState(catalog, op) === 'LIVE')) ? 'LIVE' : 'BUILT';
}
// Businesses and their sites from the 'hierarchy' read rows (api.ui_business_hierarchy: kind ENTITY / BUSINESS / SITE / LOCATION), with
// the workspace each came from. Card S2 adds what the same rows already carry: the business type key (subkind = profile key), the legal
// entity's name, the start date, and per site its kind and code (shown only behind the info button), start date and number of locations.
const str = v => typeof v === 'string' && v.length ? v : null;
export function businessesOf(results) {
  const list = [];
  for (const { workspace, rows } of results) {
    const all = Array.isArray(rows) ? rows : [];
    const entities = new Map(all.filter(r => r?.kind === 'ENTITY').map(e => [e.id, String(e.label ?? '')]));
    const locations = new Map();
    // Who does not see everything gets no places inside a shop, and no list of business types either. Then nothing is said: "none" would be wrong.
    const sees = all.some(r => ['LOCATION','PROFILE'].includes(r?.kind));
    for (const l of all.filter(r => r?.kind === 'LOCATION')) locations.set(l.parent_id, (locations.get(l.parent_id) ?? 0) + 1);
    for (const b of all.filter(r => r?.kind === 'BUSINESS' && UUID.test(r.id ?? '')))
      list.push({ id: b.id, name: String(b.label ?? ''), state: String(b.state ?? ''), workspace, type: str(b.subkind),
        entity: entities.get(b.parent_id) || null, since: str(b.effective_from),
        sites: all.filter(r => r?.kind === 'SITE' && r.parent_id === b.id && UUID.test(r.id ?? ''))
          .map(s => ({ id: s.id, name: String(s.label ?? ''), state: String(s.state ?? ''), kind: str(s.subkind), code: str(s.code),
            since: str(s.effective_from), locations: sees ? locations.get(s.id) ?? 0 : null })) });
  }
  return list;
}
// Distinct command routes across company catalogs. Reads and explore-only entries never count.
export function availableCommands(catalogs) {
  const names = new Set();
  for (const catalog of catalogs) {
    if (!catalog?.ops) return { kind: 'off' };
    for (const [op, meta] of Object.entries(catalog.ops))
      if (meta.kind === 'command' && opState(catalog, op) === 'LIVE') names.add(op);
  }
  return names.size ? { kind: 'count', n: names.size } : { kind: 'none' };
}
const SITE_STATES = ['ACTIVE', 'PAUSED', 'CLOSED'];
export function siteCounts(b) {
  const c = { total: b.sites.length, ACTIVE: 0, PAUSED: 0, CLOSED: 0, other: 0 };
  for (const s of b.sites) c[SITE_STATES.includes(s.state) ? s.state : 'other'] += 1;
  return c;
}

// Row-based summaries. Scoped reports have a separate, non-row response.
export const READS = Object.freeze(['hierarchy', 'status', 'reviews', 'my_requests']);
// One board figure from the parts read for each company workspace: 'off' (the read is not live here), { rows } (answered), or
// { failed: status, code?, reason? } (refused or failed). A count is shown only when every live part answered: a refused part is never
// read as zero (#150, U7). 'none' is a real, answered zero; the card then says so in words.
// A zero where some part is not live is not a real zero: 'unknown' (review of #202, SHOULD 2). A read the server caps (ui_review_queue and
// ui_my_requests return at most 200 rows) that comes back full gives a floor, shown as 'n+', never an exact number (SHOULD 4).
export const ROW_CAP = 200;
// SQL limits in 068–071, 073 and 078 apply before role, kind or text filtering.
// A full response may be complete, so never claim more rows definitely exist.
const listLimits = new Map(Object.entries({
  duplicates: 200, openings: 200, lifecycle: 200, configuration: 500, profile: 1000, parties: 500,
  items: 2000, units: 2000, barcodes: 2000, reviews: ROW_CAP, my_requests: ROW_CAP, grant_places: 500
}));
// 114 bounds the places.
// 067, 071, 074, 101 and 102 bound individual kinds within a mixed response.
const kindLimits = new Map([
  ['staff', { MEMBER: 500, GRANT: 500 }], ['forms', { CAPTURE: 200 }],
  ['treasury', { APPROVAL: 200 }], ['b04_books', { APPROVAL: 200 }], ['hierarchy', { EVIDENCE: 200 }]
]);
// 'only': the one kind a choice is made from. Another kind of the same answer being full says nothing about it.
export function possiblyLimited(op, rows, route = {}, only = null) {
  if (op === 'hierarchy' && (route.business || route.site)) return false;
  if (listLimits.has(op)) return rows.length >= listLimits.get(op);
  return Object.entries(kindLimits.get(op) ?? {}).some(([kind, cap]) =>
    (!only || kind === only) && rows.filter(row => row?.kind === kind).length >= cap);
}
export function countFigure(parts, keep = () => true, cap = Infinity) {
  if (!parts.length || parts.every(p => p === 'off')) return { kind: 'off' };
  const bad = parts.find(p => p && typeof p === 'object' && 'failed' in p);
  if (bad) return { kind: 'error', status: bad.failed, ...(bad.code ? { code: bad.code } : {}), ...(bad.reason ? { reason: bad.reason } : {}) };
  const read = parts.filter(p => p && Array.isArray(p.rows));
  const n = read.reduce((a, p) => a + p.rows.filter(keep).length, 0);
  const partial = parts.some(p => p === 'off'), capped = read.some(p => p.rows.length >= cap);
  if (!n && capped) return { kind: 'unknown', partial, capped: true };
  if (!n && partial) return { kind: 'unknown', partial: true };
  return { kind: n ? 'count' : 'none', n, partial, ...(capped ? { capped: true } : {}) };
}
// Times on screen: Dhaka time, the profile's own digits, never UTC or an ISO stamp.
const ZONE = 'Asia/Dhaka';
// A date picker supplies wall time without an offset. Check the offsets on both
// sides of a transition and refuse gaps or repeated wall times rather than guess.
export function dhakaInstant(value) {
  const wall = Date.parse(value+'Z');
  if (!Number.isFinite(wall)) return null;
  const clock = new Intl.DateTimeFormat('en-GB',{timeZone:ZONE,hourCycle:'h23',year:'numeric',
    month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});
  function offset(ms) {
    const date = new Date(ms);
    const p = Object.fromEntries(clock.formatToParts(date).map(x=>[x.type,Number(x.value)]));
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second,date.getUTCMilliseconds())-ms;
  }
  const offsets = new Set([offset(wall-86400000),offset(wall+86400000)]);
  const matches = [...offsets].filter(delta=>offset(wall-delta)===delta);
  return matches.length===1 ? new Date(wall-matches[0]) : null;
}
export function formatAsOf(at, profile, year = undefined) {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return '';
  // Bangla profiles use the 24-hour clock: no Latin 'AM'/'PM' in Bangla text (review of #202, NIT 5).
  const bn = /^bn\b/i.test(profile.formatter);
  return new Intl.DateTimeFormat(profile.formatter, { numberingSystem: profile.numbering, timeZone: ZONE, year, day: 'numeric', month: 'short',
    hour: bn ? '2-digit' : 'numeric', minute: '2-digit', ...(bn ? { hourCycle: 'h23' } : {}) }).format(at);
}
export function formatDay(value, profile) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(profile.formatter, { numberingSystem: profile.numbering, timeZone: ZONE, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}
// The business type from its profile key (the Master profiles T01-T10 and DAIRY); any other key is 'other type', its key behind the info button.
const TYPE = /^(T0[1-9]|T10|DAIRY|IMG)(?![A-Za-z0-9])/;
export const typeOf = key => key ? (TYPE.exec(key)?.[1] ?? 'other') : 'none';

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') n.textContent = v; else if (k === 'className') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
};

const workspaceKey = s => JSON.stringify([s.subject,s.workspaces.map(w => [w.tenant_id, w.scope_id, w.scope_kind]).sort()]);
export function mountApp(root, options = {}) {
  let attempts = new Map();
  const decisions = new Map();
  const resolutions = new Map();
  const bookReceipts = new Map();
  let registry = null;
  let actionNames = new Set();
  let session = null, lang = null, bundles = null, bundlesLoading = null, profile = null;
  let data = null; // { businesses, catalogs: Map(tenant -> catalog) } once loaded for this session
  let loading = null, failed = null, version = 0;
  // While companies are still being read: what is in so far. It is shown only for a business that is in it, never for the board or a list.
  let part = null;
  let returning=null;
  const sameSeat=(a,b)=>a && b && a.tenant_id===b.tenant_id && a.scope_id===b.scope_id;
  const ownerSeat=r=>session?.workspaces.find(w=>w.scope_kind==='TENANT' && w.tenant_id===r.tenant);
  const actionKey=(ws,r)=>[ws.tenant_id,ws.scope_id,routeHash(r)].join('/');
  // Keep only the active unsent form and its picker identities. Never keep the
  // previous DOM, a catalog, read permission or list of display rows.
  const revisions=rows=>JSON.stringify(Object.entries(rows).map(([name,values])=>{
    // Reordering a master list doesn't change a revision. Keep every row and
    // every scope discriminator in the return check.
    const list=['items','units','barcodes'].includes(name) ?
      values.toSorted((a,b)=>String(a?.id).localeCompare(String(b?.id))) : values;
    return [name,list.map(x=>[x?.id,x?.kind,x?.version,x?.revision,x?.form_hash,x?.state,x?.scope_id,x?.effective_from,x?.created_at,
      x?.precision,x?.base_uom_id,x?.attribute_schema_id,x?.attribute_key,x?.subject_kind,x?.can_capture,x?.in_force,
      x?.tenant_id,x?.business_id,x?.site_id])];
  }));
  function suspend() {
    if (!returning) {
      const r=parseRoute(location.hash);
      const ws=data && (r.level==='o' ? ownerSeat(r) : findBusiness(r)?.workspace);
      const entry=ws && r.op && data.actions.get(actionKey(ws,r));
      // A Home grant is a single visit. Its values must never be restored
      // without the guide, member and live authority checks that bound them.
      const fromHome=entry?.guide || entry?.prefill?.home || entry?.prefill?.job?.business ||
        entry?.attempt?.guide || entry?.attempt?.home || entry?.attempt?.job?.business;
      const draft=!fromHome && entry?.attempt?.draft;
      returning={address:location.hash,principal:session && workspaceKey(session),
        seat:ws && {tenant_id:ws.tenant_id,scope_id:ws.scope_id}};
      if (ws && r.op && (fromHome || data?.expiredGrant===actionKey(ws,r))) returning.expiredGrant=actionKey(ws,r);
      else if (ws && data.restore?.key===actionKey(ws,r)) returning.form=data.restore;
      if (draft && entry.rows && !entry.error && !entry.attempt.busy && !entry.attempt.done && session.subject)
        returning.form={key:actionKey(ws,r),draft,revision:revisions(entry.rows)};
      const publication=ws && r.op==='request_attribute_publication' && data.publications?.get(actionKey(ws,r));
      if (publication?.draft && publication.part?.rows && publication.allowed && !publication.busy && !publication.done)
        returning.form={key:actionKey(ws,r),draft:publication.draft,revision:revisions({schemas:publication.part.rows})};
    }
    pendingMore=null;
    redrawFilter=languageStock=null;
    focusSearch=false;
    ++version;
    session=null;
    loading=false;
    failed=data=part=null;
    invalidateReads();
    routeReads.abort();
    routeReads=new AbortController();
    decisions.clear(); resolutions.clear(); bookReceipts.clear();
    root.hidden=true;
    root.inert=true;
    if (picker) {
      const modal=picker.modal;
      picker=null;
      modal.close();
      modal.remove();
    }
    document.querySelector('header .ap-context')?.remove();
    document.querySelector('header .ap-find')?.remove();
    root.replaceChildren();
  }
  const LAST='core10.root'; // The company opened last on this device. It only decides which one is read first.
  let showPlanned = false;
  try { showPlanned = localStorage.getItem('core10.planned') === '1'; } catch { /* Hidden, as by default. */ }
  const t = (k, p) => lang ? lang.t(k, p) : '';
  let focusSearch = false;
  const itemFilters = new WeakMap();
  let redrawFilter=null;
  const stockFilters=new WeakMap();
  let languageStock=null;
  const go = r => { const h = routeHash(r); if (location.hash !== h) location.hash = h; else draw(); };

  async function loadBundles() {
    if (bundles) return bundles;
    if (bundlesLoading) return bundlesLoading; // one download even when asked twice at start (review of #196, NIT 3)
    bundlesLoading = fetchBundles().finally(() => { bundlesLoading = null; });
    return bundlesLoading;
  }
  async function fetchBundles() {
    const get = async path => {
      const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),20000);
      try {
        const r=await fetch(path,{cache:'no-store',signal:controller.signal});
        if (!r.ok) throw new Error('locale');
        return await r.json();
      } finally { clearTimeout(timer); }
    };
    const [labels,preview]=await (options.staticAssets?.() ?? Promise.all([
      options.labels?.() ?? Promise.all([get('/app-locales.json'),get('/workspace-locales.json')]),
      get('/preview-registry.json').catch(()=>null)]));
    const [app,ws]=labels.map(unpackBundle);
    registry = preview;
    actionNames = new Set([...Object.keys(preview?.commands ?? {}), ...Object.values(preview?.operations ?? {}).map(x => x.action)]);
    if (validateBundle(app, { structuralOnly: true }).length || validateBundle(ws, { structuralOnly: true }).length) throw new Error('locale');
    // One bundle: the app's own texts and profiles, plus the reviewed screen and task names of the workspace bundle.
    bundles = { ...app, terms: { ...ws.terms, ...app.terms }, messages: { ...ws.messages, ...app.messages } };
    return bundles;
  }
  // Words that come with a page loaded later. A text the app already has stays.
  function addWords(messages) {
    bundles={...bundles,messages:{...unpackBundle({messages}).messages,...bundles.messages}};
    lang=createLanguage(bundles,profile);
  }
  // Reads only (H-21.6 c): the catalog and the READS above, through the session's read route. Any answer but 200 is a refusal that
  // keeps its status and code (shown behind the info button), never an empty list (#150, U7).
  let lifetime=new AbortController(), routeReads=new AbortController();
  const pending=new Map();
  function invalidateReads() {
    lifetime.abort();
    lifetime=new AbortController();
    pending.clear();
  }
  async function read(ws, op, input = {}, onDate, routeSignal) {
    const client=session, epoch=lifetime;
    const body={tenant_id:ws.tenant_id,scope_id:ws.scope_id,...(op!=='catalog' ? {input} : input.reads ? {reads:input.reads} : {})};
    // Only overlapping display reads can share work. Never coalesce authority,
    // session checks, commands or confirmation reads after a write.
    const key=routeSignal && LIST_READS.has(op) ? JSON.stringify([op,body,location.hash]) : null;
    let flight=key && pending.get(key);
    if (!flight) {
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      const timer=setTimeout(cancel,op==='catalog'?30000:15000);
      epoch.signal.addEventListener('abort',cancel);
      routeSignal?.addEventListener('abort',cancel);
      flight=new Promise((resolve,reject)=>{
        controller.signal.addEventListener('abort',()=>reject(new Error('read interrupted')),{once:true});
        Promise.resolve(client.post(op,body,controller.signal)).then(resolve,reject);
      }).finally(()=>{
        clearTimeout(timer);
        epoch.signal.removeEventListener('abort',cancel);
        routeSignal?.removeEventListener('abort',cancel);
      });
      if (key) pending.set(key,flight);
    }
    let r;
    try { r=await flight; } catch { r=null; }
    finally { if (key && pending.get(key)===flight) pending.delete(key); }
    if (epoch!==lifetime) throw new Error('obsolete');
    if (r?.status === 200 && r.body && typeof r.body === 'object') {
      // Check the optional reply scope before readPart or actionFacts
      // extracts rows. Schema records also have their own row-level filter.
      if (['my_authority','master_attributes','duplicates','items','units','barcodes'].includes(op)) {
        const agrees=x=>x && (x.tenant_id===undefined || x.tenant_id===ws.tenant_id) &&
          (x.scope_id===undefined || x.scope_id===ws.scope_id);
        if (!agrees(r.body) || !Array.isArray(r.body.rows) || (['my_authority','duplicates'].includes(op) && !r.body.rows.every(agrees)))
          throw Object.assign(Error('authority scope'),{failure:{failed:403}});
        if (op==='duplicates') {
          const ids=new Set(r.body.rows.map(row=>row.id));
          if (ids.size!==r.body.rows.length || !r.body.rows.every(row=>UUID.test(row.id)))
            throw Object.assign(Error('duplicates'),{failure:{failed:200,code:'shape'}});
        }
      }
      onDate?.(r.date);
      return r.body;
    }
    const b = r?.body && typeof r.body === 'object' ? r.body : {};
    throw Object.assign(new Error('read'), { failure: { failed: Number(r?.status) || 0, ...(str(b.code) ? { code: b.code } : {}), ...(str(b.reason) ? { reason: b.reason } : {}) } });
  }
  const failureOf = e => e?.failure ?? { failed: 0 };
  async function readPart(ws, op, onDate, routeSignal) {
    try { const body = await read(ws, op, {}, onDate, routeSignal); return Array.isArray(body.rows) ? { rows: body.rows } : { failed: 200, code: 'shape' }; }
    catch (e) { return failureOf(e); }
  }
  // What a company needs before anything of it can be drawn comes with its catalog. A server that does not know the question refuses it: then the catalog alone.
  const FIRST_READS=['hierarchy','status'];
  async function readCatalog(ws) {
    try { return await read(ws,'catalog',{reads:FIRST_READS}); }
    catch (e) { if (e?.failure?.failed===400) return read(ws,'catalog'); throw e; }
  }
  const answeredPart=answer=>answer.status!==200 ? {failed:Number(answer.status) || 0,...(str(answer.body?.code) ? {code:answer.body.code} : {}),...(str(answer.body?.reason) ? {reason:answer.body.reason} : {})}
    : Array.isArray(answer.body?.rows) ? {rows:answer.body.rows} : {failed:200,code:'shape'};
  async function authorityRows(ws,catalog) {
    const client = session;
    const actions = [...new Set(Object.values(catalog.screens ?? {}).flatMap(s => s.authority ?? []))];
    const rows = [];
    try {
      for (let i=0; i<actions.length; i+=64) {
        if (session !== client) return {failed:0};
        const requested = actions.slice(i,i+64);
        const answer = await read(ws,'my_authority',{actions:requested});
        if (!Array.isArray(answer.rows)) return {failed:200,code:'shape'};
        rows.push(...answer.rows.filter(row => requested.includes(row.action_key)));
      }
    } catch (e) { return failureOf(e); }
    return { rows };
  }
  async function menuAuthority(ws,catalog,parts) {
    const client=session;
    if (!synthetic(parts.status?.rows?.[0],ws) || catalog?.ops?.my_authority?.kind!=='read' ||
        opState(catalog,'my_authority')!=='LIVE') return null;
    const actions=[...new Set(Object.values(catalog.screens??{}).flatMap(s=>s.ops??[])
      .map(op=>catalog.ops[op]).filter(meta=>meta?.kind==='command' && meta.outcome==='SUPPORTED' && meta.action)
      .map(meta=>meta.action))];
    if (!actions.length) return null;
    let now;
    try {
      const groups=[];
      for (let i=0;i<actions.length;i+=64) groups.push(actions.slice(i,i+64));
      const answers=await Promise.all(groups.map(group=>read(ws,'my_authority',{actions:group},date=>{
        const stamp=Date.parse(date), received=performance.now();
        if (Number.isFinite(stamp)) now=()=>stamp+performance.now()-received;
      })));
      if (session!==client) return null;
      if (answers.some(answer=>!Array.isArray(answer.rows))) return {failed:200};
      const rows=answers.flatMap(answer=>answer.rows);
      return {rows,now};
    } catch(e) { return failureOf(e); }
  }
  const masterOps=new Set(['register_item','register_party','publish_conversion','register_barcode']);
  // A list or a deep link is never proof of write permission. Read just the
  // relevant fact, in this session and scope, even if the menu was bypassed.
  async function masterAuthority(ws,catalog,op,signal) {
    return actionFacts(ws,catalog,[catalog.ops?.[op]?.action],signal);
  }
  async function actionFacts(ws,catalog,actions,signal) {
    if (!actions.length || actions.some(key=>!key) || catalog.ops?.my_authority?.kind!=='read' || opState(catalog,'my_authority')!=='LIVE')
      return {failed:403};
    try {
      let now;
      const result=await read(ws,'my_authority',{actions},date=>{
        const stamp=Date.parse(date), received=performance.now();
        if (Number.isFinite(stamp)) now=()=>stamp+performance.now()-received;
      },signal);
      if (!Array.isArray(result.rows) || result.rows.length!==actions.length ||
          !actions.every(action=>result.rows.filter(row=>row?.action_key===action).length===1))
        return {failed:200};
      return {rows:result.rows,now};
    } catch(e) { return failureOf(e); }
  }
  function context(ws,r) {
    const key=[ws.tenant_id,ws.scope_id].join('/')+'/';
    const reads={...data.initial.get(ws.tenant_id)};
    for (const [id,part] of data.lists) if (id.startsWith(key)) reads[id.slice(key.length)]=part;
    const scoped=data.scopedReads.get([key,r.business,r.site].join('/'));
    return {ws,reads:{...reads,...scoped},authority:data.authorities.get(ws.tenant_id),
      registry,marker:data.markers.get(ws.tenant_id),offline:options.offline?.()};
  }
  function capability(ws,row,r) {
    return screenCapability(data.catalogs.get(ws.tenant_id),row,context(ws,r));
  }
  // Everything the pages know of the companies in the list.
  function facts(list) {
    for (const {catalog} of list) for (const meta of Object.values(catalog?.ops ?? {}))
      if (meta.action) actionNames.add(meta.action);
    const read = list.filter(p => Array.isArray(p.parts.hierarchy?.rows));
    const hier = list.map(p => p.parts.hierarchy);
    return { initial:new Map(list.map(p=>[p.ws.tenant_id,p.parts])),
      markers:new Map(list.map(p => [p.ws.tenant_id,p.parts.status?.rows?.[0]])), asOf: new Date(), businesses: businessesOf(read.map(p => ({ workspace: p.ws, rows: p.parts.hierarchy.rows }))),
      parents:new Map(read.flatMap(p=>p.parts.hierarchy.rows.filter(x=>x?.kind==='BUSINESS')
        .map(x=>[p.ws.tenant_id+'/'+x.id,x.parent_id]))),
      catalogs: new Map(list.filter(p => p.catalog).map(p => [p.ws.tenant_id, p.catalog])),
      companies: list.flatMap(p => Array.isArray(p.parts.status?.rows) ? p.parts.status.rows : [])
        .map(c => ({ name: String(c?.tenant_name ?? ''), state: String(c?.tenant_state ?? ''), demo: c?.synthetic === true })).filter(c => c.name),
      figures: {
        hierarchy: countFigure(hier),
        available: availableCommands(list.map(p => p.catalog)),
        businesses: countFigure(hier, r => r?.kind === 'BUSINESS'),
        sites: countFigure(hier, r => r?.kind === 'SITE'),
        company: countFigure(list.map(p => p.parts.status)),
        reviews:{kind:'pending'},requests:{kind:'pending'},
      } };
  }
  const holds = (owner,r) => {
    const b=r.level!=='o' && owner.businesses.find(x=>x.id===r.business);
    return !!b && (!r.site || b.sites.some(x=>x.id===r.site));
  };
  // Session membership is not a list grant. Populate only this new owner's
  // first page, before making any part of the workspace interactive.
  async function checkReturn(owner,r,gate,signal) {
    if (options.offline?.() || !session.subject) throw Error('unverified');
    const atOwner=r.level==='o';
    if (atOwner && !r.tenant) return;
    const matches=owner.businesses.filter(b=>b.id===r.business);
    const ws=atOwner ? ownerSeat(r) : matches[0]?.workspace;
    if (!ws || (!atOwner && (matches.length!==1 || !holds(owner,r))) ||
        (gate.seat && gate.address===location.hash && !sameSeat(ws,gate.seat)))
      throw Object.assign(Error('scope'),{failure:{failed:403}});
    const catalog=owner.catalogs.get(ws.tenant_id);
    const items=r.screen==='B06' || r.op==='items' || r.op==='register_item';
    const stock=!atOwner && REPORTS[r.screen]==='stock_on_hand';
    async function verifyForm() {
      // The publication editor has its own schema and permission check.
      if (r.op==='request_attribute_publication' || (!masterOps.has(r.op) && !gate.form)) return;
      if (opState(catalog,r.op)!=='LIVE') throw Object.assign(Error('held'),{failure:{failed:403}});
      const authority=await masterAuthority(ws,catalog,r.op,signal);
      if (authority.failed!==undefined) throw Object.assign(Error('authority'),{failure:authority});
      const grant=commandGrant(catalog,r.op,{ws,marker:owner.markers.get(ws.tenant_id),registry,authority});
      if (!grant.plan) throw Object.assign(Error('authority'),{failure:{failed:403}});
      owner.returnedForm={key:actionKey(ws,r),authority};
    }
    if (!items && !stock) return verifyForm();
    const op=items?'items':'stock_on_hand';
    if (catalog?.ops?.[op]?.kind!=='read' || opState(catalog,op)!=='LIVE')
      throw Object.assign(Error('held'),{failure:{failed:403}});
    const input=stock ? {business_id:r.business,...(r.site?{site_id:r.site}:{})} : {};
    const body=await read(ws,op,input,undefined,signal);
    const matchesPlace=x=>x && (x.tenant_id===undefined || x.tenant_id===ws.tenant_id) &&
      (x.business_id===undefined || x.business_id===r.business) &&
      (x.scope_id===undefined || x.scope_id===ws.scope_id);
    if (!matchesPlace(body) || (body.site_id!==undefined && body.site_id!==(r.site??null)) ||
        !Array.isArray(body.rows)) throw Error('invalid reply');
    await verifyForm();
    if (stock) {
      if (!validReport(body,r,ws.tenant_id,op) || !stockPage(body,input) ||
          body.business_id!==r.business || body.site_id!==(r.site??null) ||
          !body.rows.every(x=>matchesPlace(x) && (x.site_id===null || matches[0].sites.some(s=>s.id===x.site_id)))) throw Error('invalid stock');
      owner.firstStock={address:location.hash,body};
    } else {
      // ui_item_master 258 returns NULL scope for tenant-wide items and
      // units. A barcode's own scope is an attribute of that alias.
      if (!body.rows.every(x=>x && UUID.test(x.id) && ['ITEM','UNIT','CONVERSION','BARCODE'].includes(x.kind) &&
          matchesPlace({...x,scope_id:x.kind==='BARCODE'?undefined:x.scope_id??undefined}) &&
          (x.site_id===undefined || x.site_id===(r.site??null)) &&
          (x.kind!=='ITEM' || str(x.label)))) throw Error('invalid items');
      owner.lists.set([ws.tenant_id,ws.scope_id,op].join('/'),{rows:body.rows,at:new Date()});
    }
  }
  async function load() {
    const gate=returning, address=location.hash, language=profile;
    const mine = ++version;
    let first=data && findBusiness(parseRoute(location.hash))?.workspace.tenant_id;
    try { first ||= localStorage.getItem(LAST); } catch { /* The order the server gave. */ }
    invalidateReads();
    loading = true; failed = null; data = null; part = null;
    if (lang) draw();
    else if (options.loadingText) {
      root.hidden=false;
      root.replaceChildren(el('p',{role:'status',text:options.loadingText()}));
    }
    const texts=loadBundles().catch(()=>null);
    try {
      const roots = session.workspaces.filter(w => w.scope_kind === 'TENANT')
        .sort((a,b)=>(b.tenant_id===first)-(a.tenant_id===first));
      // One catalog per root, at most three roots and two dependent reads
      // per root in progress. A failed catalog cannot trigger probes.
      const per=roots.map(ws=>({ws,catalog:null,catFail:null,parts:{}}));
      async function eachRoot(work) {
        let next=0;
        async function worker() {
          while (mine===version && next<per.length) await work(per[next++]);
        }
        await Promise.all([worker(),worker(),worker()]);
      }
      async function readOne(p,op,came) {
        const meta=p.catalog?.ops?.[op];
        p.parts[op]=p.catFail ?? (meta?.kind==='read' && opState(p.catalog,op)==='LIVE'
          ? came?.[op] ? answeredPart(came[op]) : await readPart(p.ws,op) : 'off');
      }
      // The page of one business does not wait for the other companies. A company that could not be read counts only at the end.
      const come=async p=>{
        p.done=true;
        const labels=await texts;
        if (gate || mine!==version || !labels || per.every(x=>x.done)) return;
        const now=facts(per.filter(x=>x.done && Array.isArray(x.parts.hierarchy?.rows) && Array.isArray(x.parts.status?.rows)));
        part=Object.assign(part ?? blank(),now);
        if (data) picker?.arrived?.();
        else if (holds(part,parseRoute(location.hash))) {
          if (!lang) lang=createLanguage(labels,profile);
          data=part;
          draw();
        }
      };
      const blank=()=>({scopedReads:new Map(),authorities:new Map(),reports:new Map(),actions:new Map(),lists:new Map()});
      await eachRoot(async p=>{
        let came;
        try { ({reads:came,...p.catalog}=await readCatalog(p.ws)); } catch(e) { p.catFail=failureOf(e); }
        if (mine===version) await Promise.all(FIRST_READS.map(op=>readOne(p,op,came)));
        if (mine===version) await come(p);
      });
      if (mine!==version) return;
      const labels=await texts;
      if (mine!==version) return;
      if (!labels) throw Error('locale');
      if (lang?.profile!==profile) lang=createLanguage(labels,profile);
      // No company-level workspace: there is no access (review of #196, NIT 5). No catalog readable: the whole page could not be read.
      if (!roots.length) failed = { failed: 403 };
      else if (per.every(p => p.catFail)) failed = per[0].catFail;
      else {
        const shown=!!data, owner=Object.assign(part ?? blank(),facts(per));
        if (gate) {
          // Reject failed or mixed workspace replies, including bundled reads.
          if (new Set(roots.map(w=>w.tenant_id)).size!==roots.length) throw Error('ambiguous tenant');
          for (const {ws,catalog,parts} of per) {
            for (const answer of [parts.hierarchy,parts.status]) {
              if (answer?.failed!==undefined) throw Object.assign(Error('access'),{failure:answer});
            }
            if (!catalog?.ops || !Array.isArray(parts.hierarchy?.rows) ||
                !parts.hierarchy.rows.every(x=>x && (x.tenant_id===undefined || x.tenant_id===ws.tenant_id)) ||
                (parts.status!=='off' && (parts.status?.rows?.length!==1 || !sameSeat(parts.status.rows[0],ws))))
              throw Error('invalid workspace');
          }
          await checkReturn(owner,parseRoute(address),gate,routeReads.signal);
          if (mine!==version) return;
          if (address!==location.hash || language!==profile || options.offline?.()) throw Error('obsolete');
          if (gate.expiredGrant && gate.address===address) owner.expiredGrant=gate.expiredGrant;
          if (gate.form && gate.address===address) owner.restore=gate.form;
          returning=null;
        }
        data=owner;
        part=null;
        owner.loadCounts=()=>{
          owner.loadCounts=null;
          void eachRoot(p=>Promise.all([readOne(p,'reviews'),readOne(p,'my_requests')])).then(()=>{
            if (mine!==version || owner!==data) return;
            owner.figures.reviews=countFigure(per.map(p=>p.parts.reviews),undefined,ROW_CAP);
            owner.figures.requests=countFigure(per.map(p=>p.parts.my_requests),
              r=>r?.kind==='MINE' && (r.state==='SUBMITTED' || r.state==='PENDING'),ROW_CAP);
            owner.updateCounts?.();
            owner.updateCounts=null;
          });
        };
        // What a person is writing on the page stays: only the list of places learns of the rest.
        if (shown) { loading=false; picker?.arrived?.(); return; }
        if (owner.dirty) { void load(); return; }
      }
    } catch (e) { if (mine === version) { part=null; failed = failureOf(e); } }
    finally { if (mine === version && loading) {
      if (gate && [401,403].includes(failed?.failed)) delete gate.form;
      loading = false; draw();
    } }
  }
  const refresh = () => { if (session) void load(); };

  // ---- drawing ----
  const chip = state => el('span', { className: 'ap-chip ap-chip-' + state.toLowerCase(), text: t('ap.mstate.' + state) });
  // Center H-21.35 (2): a list shows the tasks a person can do. What this person was not given, and what is built but not live, is one line each with a count.
  // What is only designed is left out, until this device asks for it: 'core10.planned' is '1' (shown) or absent (hidden, the default).
  const isHeld = state => ['BUILT','BUILT_HELD','NOT_GIVEN'].includes(state), isPlanned = state => ['DESIGN','PLANNED'].includes(state);
  function fold(key, title, n, open, ...body) {
    const folds=data.folds ??= new Set();
    return el('details',{className:'ap-fold',open:open || folds.has(key),
      ontoggle:e=>{ if (!open) folds[e.target.open?'add':'delete'](key); }},el('summary',{text:title+' · '+num(n)}),...body);
  }
  // rows: [state, <li>], held ones only.
  const heldFolds = (key, rows, open) => ['NOT_GIVEN','BUILT_HELD'].map(state=>{
    const items=rows.filter(([own])=>(own==='NOT_GIVEN')===(state==='NOT_GIVEN'));
    return items.length ? fold(key+(state==='NOT_GIVEN' ? ' given' : ''),t('ap.mstate.'+state),items.length,open,el('ul',{className:'ap-rows'},items.map(([,node])=>node))) : null;
  });
  const plannedSwitch = (n, changed = draw) => n ? el('label',{className:'ap-planned'},el('input',{type:'checkbox',checked:showPlanned,onchange:e=>{
    showPlanned=e.target.checked;
    try { if (showPlanned) localStorage.setItem('core10.planned','1'); else localStorage.removeItem('core10.planned'); } catch { /* This visit only. */ }
    changed();
    root.querySelector('.ap-planned input')?.focus();
  }}),el('span',{text:t('ap.plannedShow',{n})})) : null;
  // rows: [state, <li>]. alone: a page with nothing else to do shows what is built without a fold.
  function taskList(key, rows, alone = false) {
    const held=rows.filter(([state])=>isHeld(state)), others=rows.filter(([state])=>!isHeld(state));
    const list=items=>el('ul',{className:'ap-rows'},items.map(([,node])=>node));
    if (alone && !others.length) return [list(held)];
    return [others.length ? list(others) : null, ...heldFolds(key,held,false)].filter(Boolean);
  }
  // On its own page a task is already open, so the badge says only that the server has it on.
  const pageChip = state => chip(state==='OPEN' ? 'LIVE' : state);
  const bchip = state => el('span', { className: 'ap-chip ap-chip-' + (SITE_STATES.includes(state) ? state.toLowerCase() : 'other'),
    text: t('ap.bstate.' + (SITE_STATES.includes(state) ? state : 'other')) });
  const link = (r, cls, ...kids) => el('a', { className: cls, href: routeHash(r) }, ...kids);
  const info = (ref, lazy = false) => {
    const box = el('p', { className: 'ap-infotext', hidden: true }, el('small', { text: lazy ? '' : t('ap.infoRef', { ref }) }));
    const b = el('button', { type: 'button', className: 'ap-info', 'aria-label': t('ap.info'), title: t('ap.info'), 'aria-expanded': 'false', text: 'ⓘ',
      onclick: () => { box.hidden = !box.hidden; if (lazy) box.firstChild.textContent = box.hidden ? '' : t('ap.infoRef',{ref}); b.setAttribute('aria-expanded', String(!box.hidden)); } });
    return el('span', { className: 'ap-infobox' }, b, box);
  };
  const label = (key, fallback) => lang?.has(key) ? t(key) : fallback;
  const opLabel = op => {
    if (op==='publish_master_attribute') return t('ap.masterPublish');
    if (op==='request_attribute_publication') return t('ap.masterRequest');
    if (op==='master_attributes') return t('ap.masterPage');
    if (lang.has('ap.read.'+op)) return t('ap.read.'+op);
    const read = { status: 'overview', my_authority: 'staff', grant_places: 'staff', lifecycle: 'suspension',
      my_requests: 'requests', hierarchy: 'business', work_context: 'workplace', treasury: 'b04_treasury', b04_books: 'b04_ledger' };
    return label('ws.op.' + op, label('ws.screen.' + (read[op] ?? op), t('ap.task')));
  };
  // What a right lets a person do. Several commands can need one right: the one that carries its name says it, never the first one found.
  const rightName = (action,catalog) => {
    const key=rightWord(action,key=>lang.has(key));
    if (key) return t(key);
    const op=Object.keys(catalog?.ops ?? {}).find(op=>action && catalog.ops[op]?.action===action), name=op && opLabel(op);
    return name && name!==t('ap.task') ? name : t('ap.right.unnamed');
  };
  const prof = () => bundles?.profiles?.find(p => p.id === profile) ?? { formatter: 'en', numbering: 'latn' };
  const num = n => lang.formatCount(n);
  const unitName = unit => profile === 'BN' && lang.has('ap.unit.'+unit) ? t('ap.unit.'+unit) : publicName(unit);
  const publicName = name => readableName(name,profile === 'BN',actionNames);
  const nameOf = name => typedName(name,profile === 'BN');
  const paperName = row => row.form_name==='synthetic-goods-received-v1' ? t('ap.goodsForm')
    : publicName(row.form_name)?.replaceAll('-',' ') || t('ws.screen.forms');
  // The server numbers an entry, and an account whose own name it does not send. Say the number in the reader's language.
  const ledgerName = name => {
    const [,kind,n]=/^(Account|Journal) (\d+)$/.exec(name ?? '') ?? [];
    return kind ? t('ap.ledger.'+kind.toLowerCase(),{n:profile==='BN' ? publicName(n) : n}) : publicName(name);
  };
  const displayName = (name, fallback = 'ap.task') => nameOf(name) || t(fallback);
  const unitChoice=code=>unitName(code) || nameOf(code);
  const choiceTitle=row=>row.kind==='UNIT' ? unitChoice(row.code) :
    [...new Set([nameOf(row.name ?? row.label),nameOf(row.code),unitChoice(row.base_unit)])].filter(Boolean).join(' · ');
  // A label helps identify a choice, but never binds it. Admit only unambiguous
  // IDs and labels from the current read, within the current seat.
  function masterChoices(rows,ws,r) {
    const ids=new Set(), titles=new Set(), clashes=new Set();
    const eligible=rows.filter(x=>{
      if (!x || !['ITEM','UNIT'].includes(x.kind) || !UUID.test(x.id) ||
          (x.state!=='ACTIVE' && !(x.kind==='UNIT' && x.state==null)) ||
          // ui_item_master projects NULL scope for tenant-wide items and units.
          (x.tenant_id!==undefined && x.tenant_id!==ws.tenant_id) || (x.scope_id!=null && x.scope_id!==ws.scope_id) ||
          (x.business_id!=null && x.business_id!==r.business) || (x.site_id!=null && x.site_id!==r.site)) return false;
      const label=choiceTitle(x);
      if (!label) return false;
      const id=x.kind+'/'+x.id, title=x.kind+':'+label;
      if (ids.has(id)) clashes.add(id);
      if (titles.has(title)) clashes.add(title);
      ids.add(id);
      titles.add(title);
      return true;
    });
    return eligible.filter(x=>!clashes.has(x.kind+'/'+x.id) && !clashes.has(x.kind+':'+choiceTitle(x)));
  }
  // The pack editor keeps a draft across navigation. A lost item must not
  // turn an item-specific conversion into a conversion for every item.
  function checkPack(ws,r) {
    const key=[ws.tenant_id,ws.scope_id,r.business,r.site,'pack',r.record].join('/');
    const pack=data.desks?.get(key);
    if (!pack?.ready || pack.loading || pack.signal?.aborted || !pack.may) return;
    pack.units=masterChoices(pack.units,ws,r);
    pack.goods=masterChoices(pack.goods,ws,r).map(row=>({...row,name:row.name ?? row.label,label:choiceTitle(row)}));
    const d=pack.draft;
    const lost=['big','small'].filter(k=>d[k] && !pack.units.some(u=>u.id===d[k]));
    if (lost.length || (d.who && d.who!=='*' &&
        !pack.goods.some(x=>x.id===d.who && [d.big,d.small].includes(x.base_uom_id)))) {
      for (const k of lost) delete d[k];
      delete d.who;
      pack.error={word:'ap.none.gone'};
    }
  }
  // A refused or failed read: 'could not read', the plain reason, and its status and code behind the info button (#150, U7).
  // A workspace has no reliable role flag. A refused read cannot establish missing membership.
  const failRef = f => ['HTTP ' + (f.status ?? f.failed), f.code, f.reason].filter(Boolean).join(' · ');
  function readMessage(f, op) {
    const status = f.status ?? f.failed;
    if (op === 'staff' && f.code === 'not_authorized') return el('span',{text:t('ws.err.not_authorized')});
    if (status === 403 || f.code === 'not_authorized') {
      const pending = op === 'hierarchy' ? 'businesses' : op === 'reviews' ? 'reviews' : 'data';
      return el('span', { className:'ap-pending' }, el('b', { text:t('ap.readPending') }),
        el('span', { text:t('ap.pending.' + pending) }));
    }
    return el('span', {text:t('ap.fig.error') + ' — ' + t('ap.why.' + (status === 0 ? 'none' : [401,409].includes(status) ? status : 'other'))});
  }
  const failNote = (f, retry, op, again = refresh) => el('div', { className: 'ap-note', role: 'alert' },
    readMessage(f,op), info(failRef(f)),
    retry ? el('button', { type: 'button', className: 'ap-button', text: t('ap.retry'), onclick: again }) : null);

  function appBar(r, title, back) {
    return el('div', { className: 'ap-bar' },
      back ? link(back, 'ap-back', el('span', { 'aria-hidden': 'true', text: '‹' }), el('span', { className: 'ap-sr', text: t('ap.back') })) : null,
      el('h2', { className: 'ap-title', text: title }));
  }
  // Navigation only. SwitchContext is a distinct audited action and never
  // supplies permission to list a business or a sibling site.
  const siteKind = site => {
    const key={SHOP:'shop',SHOWROOM:'showroom',FACTORY:'factory',WAREHOUSE:'warehouse',BRANCH:'branch'}[site.kind];
    return key && typeof key==='string' ? t('ap.pick.'+key) : t('ap.site');
  };
  let picker=null;
  function choosePlace(r) {
    if (!data || data.figures.hierarchy.kind==='error' || r.op) return;
    // A native close event is queued. Rapid re-entry can precede it.
    if (picker?.modal.open) return;
    const redraw=picker?.redraw ?? false;
    picker?.modal.remove();
    const heading=t('ap.pick.title');
    const modal=el('dialog',{className:'ap-place-picker','aria-label':heading});
    const close=()=>{ modal.close(); modal.remove(); };
    modal.addEventListener('keydown',e=>{ if (e.key==='Escape') { e.preventDefault(); close(); } });
    const results=el('div',{className:'ap-place-results'});
    const search=el('input',{type:'search',className:'ap-search',placeholder:t('ap.pick.search'),
      'aria-label':t('ap.pick.search'),oninput:()=>render()});
    const choice=(route,name,detail,current,state)=>{
      const a=link(route,'ap-place-link',el('span',{},el('strong',{text:name}),detail && el('small',{text:detail})),
        current ? el('span',{className:'ap-chip ap-chip-active',text:t('ap.current')}) : state && bchip(state));
      if (current) a.setAttribute('aria-current','location');
      a.addEventListener('click',event=>{
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        close();
        // The new route survives reload. Drop every previous data snapshot
        // before rendering it, including when an assignment was just revoked.
        const next=routeHash(route);
        if (location.hash!==next) location.hash=next;
        refresh();
      });
      return a;
    };
    // A late root replaces the results while keyboard users may already
    // be on a site. Keep disclosure and focus only for the same workspace
    // and route still present in this picker. Never activate a choice here.
    let partialGroups=new Map();
    function render(arrival=false) {
      const active=arrival && results.contains(document.activeElement) ? document.activeElement : null;
      const nextGroups=new Map();
      let restore;
      const query=search.value.trim().toLocaleLowerCase();
      const found=(...fields)=>fields.join(' ').toLocaleLowerCase().includes(query);
      const groups=[];
      for (const b of data.businesses) {
        const company=displayName(data.markers.get(b.workspace.tenant_id)?.tenant_name || b.workspace.name,'ap.companyInfo');
        const name=displayName(b.name,'ap.screen.B01');
        const detail=[company,typeText(b)].join(' · ');
        const show=found(name,detail);
        const business={level:'b',business:b.id};
        const sites=b.sites.flatMap(s=>{
          const label=displayName(s.name,'ap.site');
          const kind=siteKind(s);
          if (!show && !found(label,kind)) return [];
          return [choice({...business,level:'s',site:s.id},label,kind,r.business===b.id && r.site===s.id,s.state)];
        });
        if (!show && !sites.length) continue;
        const board=choice(business,name,detail,b.id===r.business && !r.site,b.state);
        const prior=arrival && partialGroups.get(b.id);
        const same=prior && prior.workspace===b.workspace;
        const summary=sites.length ? el('summary',{text:t('ap.count.sites',{n:sites.length})}) : null;
        const open=same && prior.details ? prior.details.open : !!query || b.id===r.business || data.businesses.length===1;
        const details=sites.length ? el('details',{open},summary,sites) : null;
        if (same && active && prior.group.contains(active)) {
          if (active===prior.board) restore=board;
          else if (details && active===prior.summary) restore=summary;
          else if (open) restore=sites.find(a=>a.hash===active.hash);
        }
        const group=el('div',{className:'ap-place-group'},board,details);
        if (part) nextGroups.set(b.id,{workspace:b.workspace,group,board,summary,details});
        groups.push(group);
      }
      if (part) groups.push(el('p',{role:'status',text:t('ap.loading')}));
      partialGroups=nextGroups;
      results.replaceChildren(...(groups.length ? groups : [el('p',{role:'status',text:t('ap.empty')})]));
      if (active) (restore ?? search).focus();
    }
    modal.append(el('div',{className:'ap-place-top'},el('h2',{text:heading}),
      el('button',{type:'button',className:'ap-button',text:t('ap.pick.close'),onclick:close})),
      search,choice({level:'o'},t('ap.board.title'),null,r.level==='o'),results);
    render();
    const open=picker={modal,owner:data,session,address:location.hash,profile,redraw,arrived:()=>render(true)};
    modal.addEventListener('close',()=>{
      modal.remove();
      if (picker!==open) return;
      picker=null;
      if (open.redraw && open.owner===data && open.session===session && open.address===location.hash) {
        draw();
        document.querySelector('header .ap-context')?.focus();
      }
    },{once:true});
    root.append(modal);
    modal.showModal();
    search.focus();
  }
  function headerTools(r) {
    const brand = document.querySelector?.('header .brand');
    if (!brand) return;
    const b = data && findBusiness(r);
    const site = b?.sites.find(x => x.id === r.site);
    const home = b && (!r.site || site) ? {level:r.level,business:r.business,site:r.site} : {level:'o'};
    const place = site ? displayName(site.name,'ap.site') : b ? displayName(b.name,'ap.screen.B01') : t('ap.board.title');
    const canChoose=!r.op && data?.businesses.length && data.figures.hierarchy.kind!=='error';
    const contextChip=canChoose ? el('button',{type:'button',className:'ap-context','aria-haspopup':'dialog',
      'aria-label':place+' · '+t('ap.pick.title'),text:place,onclick:()=>choosePlace(r)}) : link(home,'ap-context',place);
    brand.after(contextChip, el('button', { type:'button',className:'ap-find','aria-keyshortcuts':'Control+k Meta+k','aria-label':t('ap.screen.O28'),
      onclick:() => {
        const search = root.querySelector('.ap-search');
        if (search) { search.scrollIntoView({block:'center'}); search.focus(); }
        else {
          focusSearch = true;
          go({...home,hub:'MORE'});
        }
      } }));
  }
  // CORE 10 Design System 01. Icons supplement text, never replace its accessible name.
  const paths={
    home:'M3 10L12 3L21 10V21H15V14H9V21H3Z',
    business:'M3 21H21M5 21V4H15V21M15 10H20V21M9 8H11M9 12H11M9 16H11',
    items:'M3 4H10V11H3ZM14 4H21V11H14ZM3 15H10V21H3ZM14 15H21V21H14Z',
    stock:'M3 7L12 2L21 7V17L12 22L3 17ZM3 7L12 12L21 7M12 12V22M8 5L17 9',
    sales:'M2 4H5L8 16H19L22 8H6M10 20H9M19 20H18',
    approvals:'M8 4H4V21H20V4H16M8 2H16V6H8ZM8 13L11 16L16 10',
    reports:'M3 3V21H21M8 16V12M13 16V6M18 16V9',
    money:'M3 6H20V20H3ZM4 6L17 2V6M20 11H14V15H20',
    more:'M4 4H9V9H4ZM15 4H20V9H15ZM4 15H9V20H4ZM15 15H20V20H15Z',
    star:'M12 3L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z',
    sidebar:'M3 4H21V20H3ZM9 4V20M13 9L16 12L13 15'
  };
  function icon(key) {
    if (!document.createElementNS) return null;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('class','ap-icon');
    svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[key]??paths.more);
    svg.append(path);
    return svg;
  }
  const account = () => {
    const theme=el('select',{'aria-label':t('ap.ds.theme'),onchange:e=>{
      document.documentElement.dataset.theme=e.target.value;
      try { localStorage.setItem('core10.theme',e.target.value); } catch {}
    }},['system','light','dark'].map(k=>el('option',{value:k,text:t('ap.ds.'+k),
      selected:k===document.documentElement?.dataset?.theme})));
    return el('section', { className:'ap-account' }, el('h3',{className:'ap-h',text:t('ap.account')}),
      el('label',{},t('ap.ds.theme'),' ',theme),
      el('button', { type:'button', className:'ap-signout',text:t('ap.signOut'),onclick:() => options.signOut?.() }));
  };
  // Shortcuts contain menu destinations only, scoped to this authorized snapshot.
  function shortcuts(r) {
    const map=data.shortcuts ??= new Map();
    const key=[r.level,r.business,r.site].join('/');
    if (!map.has(key)) map.set(key,{pins:new Map(),recent:new Map()});
    return map.get(key);
  }
  function shortcutLists(r) {
    const {pins,recent}=shortcuts(r);
    return [['favorites',pins],['recent',recent]].filter(([,items])=>items.size).map(([k,items])=>
      el('select',{className:'ap-jump','data-jump':k,'aria-label':t('ap.ds.'+k),
        onchange:e=>{const target=items.get(e.target.value); if (target) go(target);}},
        el('option',{value:'',text:t('ap.ds.'+k)}),
        [...items].reverse().map(([id])=>el('option',{value:id,text:t('ap.screen.'+id)}))));
  }
  let collapsed=false;
  let pendingMore=null;
  // Home replaces its focused link. Start keyboard users at the new
  // context button, without opening the picker or intercepting navigation.
  const keyboardHomes=new WeakSet();
  const focusPlace=()=>document.querySelector?.('header button.ap-context')?.focus({preventScroll:true});
  function homeClick(event) {
    const link=event.currentTarget;
    if (event.detail!==0 || event.defaultPrevented || document.activeElement!==link ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (location.hash!==link.hash) keyboardHomes.add(link);
    // A second Enter can arrive after the URL changes but before hashchange.
    // Leave focus on the pending link until its replacement is mounted.
    else if (!keyboardHomes.has(link)) focusPlace();
  }
  function bottomBar(r, current, waitForPlace) {
    const home = { level: r.level, business: r.business, site: r.site };
    const tabs = r.level === 'o' ? ['home','business','approvals','reports','more'] : ['home','sales','stock','money','more'];
    const side=el('div',{className:'ap-side'});
    const nav=el('nav', { className: 'ap-tabs', 'aria-label': t('ap.nav.label'),'data-collapsed':String(collapsed) },
      side,tabs.map(k => {
        if (waitForPlace && k==='more') {
          const address=location.hash;
          return el('button',{type:'button',className:'ap-tab','data-tab':k,'aria-label':t('ap.nav.more'),
            onclick:event=>{
              if (!event.currentTarget.isConnected || address!==location.hash || !loading || data) return;
              pendingMore={address,session,version};
              event.currentTarget.setAttribute('aria-busy','true');
            }},icon(k),el('span',{text:t('ap.nav.more')}));
        }
        const hub = k === 'home' ? undefined : k.toUpperCase();
        return el('a', { className: 'ap-tab', 'data-tab': k, href: routeHash({ ...home, hub }),
          onclick:k==='home' && current ? homeClick : null,
          'aria-label':t('ap.nav.'+k),'aria-current': current && r.hub === hub && !r.view ? 'page' : null },
          icon(k),el('span',{text:t('ap.nav.'+k)}));
      }),el('div',{className:'ap-side ap-shortcuts'},data?shortcutLists(r):null));
    const title=t('ap.ds.sidebar');
    const toggle=el('summary',{'aria-label':title,title});
    const control=el('details',{className:'ap-collapse',open:!collapsed},toggle);
    toggle.append(...[icon('sidebar'),el('span',{text:'CORE 10'})].filter(Boolean));
    control.addEventListener('toggle',()=>{
      if (!control.isConnected) return;
      collapsed=!control.open;
      nav.setAttribute('data-collapsed',String(collapsed));
    });
    side.append(control);
    return nav;
  }
  function stateBlock() {
    if (failed) return failNote(failed, true);
    return el('p', { className: 'ap-note', role: 'status', text: t('ap.loading') });
  }
  // When the figures were read (the time the reads answered on this device unless the server returns its own time) and 'Check again'.
  const asOfRow = (at = data.asOf, again = refresh) => el('div', { className: 'ap-asof' }, el('span', { role: 'status', text: t('ap.asOf', { time: formatAsOf(at, prof()) }) }),
    el('button', { type: 'button', className: 'ap-button ap-again', text: t('ap.again'), onclick: again }));
  // One board card. count: the number (a real zero only as words, noneKey); off: shown once live; error: could not read + reason.
  function kpi(labelKey, fig, { to, noneKey, sub, offKey = 'ap.fig.off', ref } = {}) {
    const name = el('span', { className: 'ap-kpi-label', text: t(labelKey) });
    if (fig.kind === 'error') return el('div', { className: 'ap-kpi ap-kpi-error' }, name,
      el('span', { className: 'ap-kpi-note' }, readMessage(fig, labelKey === 'ap.kpi.reviews' ? 'reviews' : ['ap.kpi.businesses','ap.kpi.sites'].includes(labelKey) ? 'hierarchy' : null)), info(failRef(fig)));
    if (fig.kind === 'unknown') return el('div', { className: 'ap-kpi' }, name, el('span', { className: 'ap-kpi-note', text: t(fig.capped ? 'ap.fig.cappedUnknown' : 'ap.fig.partialNone') }));
    const value = fig.kind === 'count' ? [el('span', { className: 'ap-kpi-n', text: num(fig.n) + (fig.capped ? '+' : '') }), sub ? el('span', { className: 'ap-kpi-note', text: sub }) : null,
      fig.partial ? el('span', { className: 'ap-kpi-note', text: t('ap.fig.partial') }) : null]
      : [el('span', { className: 'ap-kpi-note', text: t(fig.kind === 'none' ? noneKey : offKey) })];
    if (to && fig.kind !== 'off') return link(to, 'ap-kpi', name, value);
    return el('div', { className: 'ap-kpi' }, name, value, ref ? info(ref) : null);
  }
  const typeText = b => t('ap.btype.' + typeOf(b.type));
  const stateLine = counts => SITE_STATES.filter(k => counts[k]).map(k => t('ap.sub.' + k, { n: counts[k] })).join(' · ');
  // #267. Each tenant report has its own authority and timestamp. Never sum
  // snapshots or substitute the device clock for a missing report time.
  function boardReport(ws, op, input, keys, title, to, money = 'ap.empty') {
    const catalog=data.catalogs.get(ws.tenant_id);
    if (opState(catalog,op)!=='LIVE' || catalog.ops[op].kind!=='read') return null;
    const address=routeHash(parseRoute(location.hash));
    const reports=data.reports;
    const key=JSON.stringify([ws.tenant_id,ws.scope_id,op,input]);
    const panel=(...kids)=>el('div',{className:'ap-board-report'},title && el('h3',{className:'ap-h',text:title}),...kids);
    if (!reports.has(key)) {
      reports.set(key,null);
      read(ws,op,input).then(body=>{
        if (body.tenant_id!==ws.tenant_id || body.scope_id!==ws.scope_id ||
            body.business_id!==(input.business_id??null) || body.site_id!==(input.site_id??null) ||
            publicationInstant(body.as_of)===null || !keys.every(k=>{
              const m=body.measures?.[k];
              return m?.available===false ? m.value===null :
                m?.available===true && Number.isSafeInteger(m.value) && m.value>=0;
            })) reports.set(key,{failed:200,code:'shape'});
        else reports.set(key,body);
      },e=>reports.set(key,failureOf(e))).then(()=>{
        if (data?.reports!==reports || routeHash(parseRoute(location.hash))!==address) return;
        // Leave the business workflow, focus and expanded site choices in place.
        const pending=data.pendingBusinessReport;
        if (op==='business_board' && pending?.key===key && pending.node.isConnected) {
          pending.node.replaceWith(boardReport(ws,op,input,keys,title,to,money));
          data.pendingBusinessReport=null;
        } else {
          // Only restore the header control still in keyboard use when
          // this same board is redrawn. The user may have tabbed to Search.
          const focused=['header button.ap-context','header button.ap-find']
            .find(selector=>document.activeElement?.matches?.(selector+':focus-visible'));
          draw();
          if (focused) document.querySelector(focused)?.focus({preventScroll:true});
        }
      });
    }
    const report=reports.get(key);
    if (!report) {
      const node=panel(el('p',{role:'status',text:t('ap.loading')}));
      if (op==='business_board') data.pendingBusinessReport={key,node};
      return node;
    }
    if (report.failed!==undefined) return panel(failNote(report,true,op));
    const time=formatAsOf(new Date(report.as_of),prof(),'numeric');
    return panel(el('div',{className:'ap-asof'},chip('LIVE'),
      el('time',{datetime:report.as_of,text:t('ap.asOf',{time})}),
      input.business_id && el('button',{type:'button',className:'ap-button ap-again',text:t('ap.again'),onclick:refresh})),
      el('div',{className:'ap-kpis'},keys.map(k=>{
        const m=report.measures[k];
        return kpi('ap.kpi.'+k,m.available?{kind:'count',n:m.value}:{kind:'off'},{offKey:'ap.empty',to});
      }),input.site_id && kpi('ap.kpi.today',{kind:'off'},{offKey:'ap.empty'}),
        money && kpi('ap.kpi.money',{kind:'off'},{offKey:money})));
  }
  function ownerBoard(r) {
    const page = [el('h2',{className:'ap-sr',text:t('ap.board.title')})];
    if (!data) return [...page, stateBlock()];
    // The status read (company name, state, test-data mark) failed: say so with the reason, like every figure (review of #202, SHOULD 3).
    if (data.figures.company.kind === 'error') { const cf = data.figures.company;
      page.push(el('p', { className: 'ap-company' }, el('b', { text: t('ap.companyInfo') }), ' ', readMessage(cf), info(failRef(cf)))); }
    for (const c of data.companies) page.push(el('p', { className: 'ap-company' }, el('b', { text: displayName(c.name,'ap.companyInfo') }), ' ',
      el('span', { className: 'ap-chip ap-chip-' + (c.state === 'ACTIVE' ? 'active' : 'paused'), text: t('ap.tstate.' + (c.state === 'ACTIVE' ? 'ACTIVE' : 'other')) }),
      c.demo ? el('span', { className: 'ap-chip ap-demo', text: t('ap.demo') }) : null));
    // Put the authorized destinations ahead of the slower optional reports.
    if (data.figures.hierarchy.kind !== 'error') page.push(...businessCards());
    const reports=session.workspaces.filter(ws=>ws.scope_kind==='TENANT').map(ws=>
      boardReport(ws,'owner_board',{},['businesses','sites','active_sites','locations'],
        displayName(data.markers.get(ws.tenant_id)?.tenant_name || ws.name,'ap.companyInfo'),undefined,
        homeReady(data.catalogs.get(ws.tenant_id)) ? 'ap.home.inside' : undefined)).filter(Boolean);
    page.push(...reports,el('div',{className:'ap-overview'},el('h3',{text:t('ap.ds.overview')}),asOfRow()));
    const f = data.figures;
    // The server's own count stands alone. The list's count returns only when a company has no such answer.
    const counted=reports.length>0 && reports.length===session.workspaces.filter(ws=>ws.scope_kind==='TENANT').length &&
      ![...data.reports].some(([key,part])=>JSON.parse(key)[2]==='owner_board' && part?.failed!==undefined);
    const owner = (hub, screen) => ({ level: 'o', hub, screen });
    const counts=()=>[
      kpi('ap.kpi.reviews', f.reviews, { to: owner('APPROVALS','O06'), noneKey: 'ap.fig.none.reviews' }),
      kpi('ap.kpi.requests', f.requests, { to: owner('APPROVALS','O07'), noneKey: 'ap.fig.none.requests' })];
    const slots=['ap.kpi.reviews','ap.kpi.requests'].map(key=>el('div',{className:'ap-kpi ap-count-wait',role:'status'},
      el('span',{className:'ap-kpi-label',text:t(key)}),el('span',{className:'ap-kpi-note',text:t('ap.loading')})));
    if (f.reviews.kind==='pending') {
      data.updateCounts=()=>{
        if (!slots[0].replaceWith) { draw(); return; }
        counts().forEach((node,i)=>slots[i].replaceWith(node));
      };
      data.loadCounts?.();
    }
    page.push(el('div', { className: 'ap-kpis' },
      counted ? null : kpi('ap.kpi.businesses', f.businesses, { to: owner('BUSINESS','O02'), noneKey: 'ap.board.none' }),
      counted || f.hierarchy.status === 403 ? null : kpi('ap.kpi.sites', f.sites, { to: owner('BUSINESS','O02'), noneKey: 'ap.fig.none.sites' }),
      ...(f.reviews.kind==='pending' ? slots : counts()),
      kpi('ap.available', f.available, { to: owner('SYSTEM','O19'), noneKey: 'ap.noneAvailable' }),
      reports.length ? null : kpi('ap.kpi.money', { kind: 'off' }, { offKey: 'ap.fig.moneyOff', ref: 'api.ui_owner_board' })));
    // Platform-only members need a way to inspect O23 without a business
    // directory. A shared method read never identifies a checker or registrar.
    for (const ws of session.workspaces) {
      const catalog=data.catalogs.get(ws.tenant_id);
      if (ws.scope_kind==='TENANT' && synthetic(data.markers.get(ws.tenant_id),ws) &&
          deskReady(catalog,'method_definitions') && opState(catalog,'method_definitions')==='LIVE')
        page.push(link({level:'o',hub:'MONEY',screen:'O23',tenant:ws.tenant_id,op:'method_definitions'},'ap-card ap-method-view',
          el('strong',{text:displayName(data.markers.get(ws.tenant_id).tenant_name || ws.name,'ap.companyInfo')}),
          el('span',{className:'ap-card-note',text:t('ap.home.step.price_rule')+' · '+t('ap.home.path')})));
    }
    return page;
  }
  function businessCards() {
    const f = data.figures;
    const page = [el('h3', { className: 'ap-h', text: t('ap.board.businesses') })];
    if (f.hierarchy.kind === 'error') return [...page, failNote(f.hierarchy,false,'hierarchy')];
    if (f.hierarchy.kind === 'off') return [...page, el('p', { className: 'ap-note', text: t('ap.fig.off') })];
    const list = data.businesses;
    if (!list.length) page.push(el('p', { className: 'ap-note', text: t('ap.board.none') }));
    page.push(el('ul', { className: 'ap-cards' }, list.map(b => el('li', {},
      link({ level: 'b', business: b.id }, 'ap-card ap-hero',
        el('span', { className: 'ap-card-name' }, icon('business'), displayName(b.name,'ap.screen.B01')),
        el('span', { className: 'ap-card-meta' }, bchip(b.state), el('span', { text: typeText(b) }),
          el('span', { text: b.sites.length ? t('ap.count.sites', { n: b.sites.length }) : t('ap.fig.none.sites') })),
        b.entity ? el('span', { className: 'ap-card-note', text: t('ap.entity', { name: displayName(b.entity) }) }) : null,
        b.sites.length ? el('span', { className: 'ap-card-note', text:b.sites.map(s => displayName(s.name,'ap.site')).join(' · ') }) : null)))));
    return page;
  }
  function directory(r, b, workflow) {
    const home = { level: r.level, business: r.business, site: r.site };
    const packs = r.hub === 'PACKS';
    const screens = menuFor(r.level, b?.type, packs);
    const groups = new Map();
    for (const row of screens) {
      if (!groups.has(row.group)) groups.set(row.group, []);
      groups.get(row.group).push(row);
    }
    const catalogs = b ? [data.catalogs.get(b.workspace.tenant_id)] : [...data.catalogs.values()];
    const workspaces=b ? [b.workspace] : session.workspaces.filter(ws=>ws.scope_kind==='TENANT');
    // Only fetch menu facts when showing a directory. Opening a record or a
    // held form directly must not probe permissions for unrelated operations.
    const owner=data;
    for (const ws of workspaces) {
      const id=ws.tenant_id;
      if (owner.authorities.has(id) || !synthetic(owner.markers.get(id),ws)) continue;
      const requests=owner.pendingAuthorities ??= new Map();
      if (!requests.has(id)) requests.set(id,menuAuthority(ws,owner.catalogs.get(id),owner.initial.get(id)));
      void requests.get(id).then(answer=>{
        if (owner!==data) return;
        requests.delete(id);
        owner.authorities.set(id,answer);
        if (answer && listRoot.isConnected) updateBadges();
        if (answer) owner.rightsArrived?.();
      });
    }
    const stateOf = rows => {
      const states=workspaces.map(ws=>capabilitySummary(rows.map(row=>capability(ws,row,r))));
      return states.every(x=>x===states[0]) ? states[0] :
        states.includes('VERIFICATION_FAILED') ? 'VERIFICATION_FAILED' :
        states.some(x=>['OPERATIONAL','OPEN','READ_ONLY'].includes(x)) ? 'OPEN' : 'BUILT_HELD';
    };
    const badge = rows => {
      const node=chip(stateOf(rows));
      node.capabilityRows=rows;
      node.setAttribute('data-coverage',bestState(rows.flatMap(row=>catalogs.map(cat=>screenState(cat,row)))));
      return node;
    };
    const list = el('div', { className: 'ap-directory' });
    const search = el('input', { className: 'ap-search', type: 'search', placeholder: t('ap.screen.O28'),
      'aria-label': t('ap.screen.O28'), oninput: e => render(e.target.value.trim().toLowerCase()) });
    // Only index menu labels for this context. No background record enumeration.
    const aliases=new Map();
    function matchesLabel(row,query) {
      if (!query) return true;
      if (!aliases.has(row)) {
        const keys=['ap.group.'+row.group,'ap.screen.'+row.id];
        const names=keys.flatMap(k=>['BN','ENG_BNG','EN'].map(code=>bundles.messages[k]?.[code]));
        aliases.set(row,names.filter(name=>typeof name==='string').join(' ').toLowerCase());
      }
      return aliases.get(row).includes(query);
    }
    let shownQuery='', placed='';
    const placing=()=>screens.map(row=>{ const state=stateOf([row]); return state==='NOT_GIVEN' ? 3 : isHeld(state) ? 1 : isPlanned(state) ? 2 : 0; }).join('');
    function render(query) {
      const sections = [];
      let planned=0;
      shownQuery=query;
      placed=placing();
      for (const [group, rows] of groups) {
        const hub = group.toUpperCase();
        if (!query && r.hub && !['MORE','PACKS'].includes(r.hub) && r.hub !== hub) continue;
        const title = t('ap.group.' + group);
        const matches = rows.filter(row => matchesLabel(row,query));
        if (!matches.length) continue;
        const open=[], held=[];
        for (const row of matches) {
          const state=stateOf([row]);
          if (isPlanned(state)) planned++;
          if (isPlanned(state) && !showPlanned) continue;
          const target = ['O01','B01','S01'].includes(row.id) ? home : row.id === 'B03' ? { ...home, view: 'sites' }
            : { ...home, hub: packs ? 'PACKS' : hub, screen: row.id };
          const item=el('li', {}, link(target, 'ap-row', el('span', { className: 'ap-row-name', text: t('ap.screen.' + row.id) }), badge([row])));
          if (isHeld(state)) held.push([state,item]); else open.push(item);
        }
        if (!open.length && !held.length) continue;
        sections.push(el('section', { className: 'ap-group' }, el('h3', { className: 'ap-h', text: title }),
          open.length ? el('ul', { className: 'ap-rows' }, open) : null,
          heldFolds('menu '+group,held,!!query)));
      }
      list.replaceChildren(...(sections.length ? sections : [el('p', { text: t('ap.empty') })]),
        ...[plannedSwitch(planned,()=>render(shownQuery))].filter(Boolean));
    }
    if (r.hub) render('');
    const entries = [...groups].filter(([, rows]) => showPlanned || !isPlanned(stateOf(rows))).map(([group, rows]) => el('li', {}, link({ ...home, hub: group.toUpperCase() }, 'ap-tile',
      el('span', { className: 'ap-tile-name' },icon(({Buying:'sales',Items:'items',Parties:'business',Setup:'more'})[group]??group.toLowerCase()),t('ap.group.' + group)), badge(rows))));
    function updateBadges() {
      workflow?.refreshBadges();
      // The answer about rights can move a task out of, or into, the folded line.
      if (r.hub && placed!==placing()) {
        const at=list.contains(document.activeElement) ? document.activeElement.hash : null;
        render(shownQuery);
        if (at) [...list.querySelectorAll('a')].find(a=>a.hash===at)?.focus();
      }
      for (const node of listRoot.querySelectorAll('[data-coverage]')) node.replaceWith(badge(node.capabilityRows));
    }
    const listRoot=el('div', { className: 'ap-browser' }, r.hub ? search : null,
      !r.hub ? el('ul', { className: 'ap-tiles','aria-label':t('ap.ds.tasks') }, entries) : null,
      r.level === 'b' && !packs ? link({ ...home, hub: 'PACKS' }, 'ap-button', t('ap.packs')) : null, r.hub ? list : null);
    return listRoot;
  }

  function setupTypes(b) {
    const current = typeOf(b?.type);
    const items = PROFILE_TYPES.map(type => {
      const screens = menuFor('b', type).filter(row => row.id.startsWith('P'));
      const links = screens.map(row => {
        const name = t('ap.screen.' + row.id);
        if (!b) return el('li', { text: name });
        const state = capability(b.workspace,row,{business:b.id});
        return el('li', {}, link({ level:'b', business:b.id, hub:'PACKS', screen:row.id }, 'ap-row',
          el('span', { className:'ap-row-name', text:name }), chip(state)));
      });
      return el('details', { className:'ap-type', open: current === type },
        el('summary', {}, t('ap.btype.' + type), current === type ? el('span', { className:'ap-chip ap-chip-active', text:t('ap.current') }) : null),
        links.length ? el('ul', { className:'ap-rows' }, links) : el('p', { text:t(type === 'IMG' ? 'ap.boundary' : 'ap.empty') }));
    });
    return el('div', { className:'ap-browser' }, b ? el('h3', { className:'ap-h', text:typeText(b) }) : null,
      el('p', { className:'ap-note', text:t('ap.typeNotice') }), items,
      b ? link({ level:'b', business:b.id, hub:'PACKS' }, 'ap-button', t('ap.packs')) : null);
  }

  function reportPanel(r, ws, catalog, sites = []) {
    const op = REPORTS[r.screen];
    const panel = el('section',{className:'ap-card ap-report','aria-live':'polite'},
      el('h3',{className:'ap-h',text:t('ap.report.'+op)}));
    if (reportState(catalog,op) !== 'LIVE') {
      panel.append(el('span',{className:'ap-stock-balance',text:t('ap.empty')}),
        el('span',{className:'ap-card-note',text:t('ap.report.wait')}),
        el('button',{type:'button',className:'ap-button',text:t('ap.again'),onclick:refresh}));
      return panel;
    }
    const status = el('div',{role:'status',text:t('ap.loading')});
    panel.append(status);
    const current = data;
    const input = {business_id:r.business,...(r.site ? {site_id:r.site} : {})};
    const active = () => data === current && panel.isConnected;
    const record = part => {
      const key=[ws.tenant_id+'/'+ws.scope_id+'/',r.business,r.site].join('/');
      current.scopedReads.set(key,{...current.scopedReads.get(key),[op]:part});
      const badge=chip(capability(ws,MENU.find(x=>x.id===r.screen),r));
      if (part.rows) badge.textContent=t('ap.reportLive');
      panel.previousElementSibling?.querySelector('.ap-chip')?.replaceWith(badge);
    };
    const money = op === 'journals' || op === 'trial_balance';
    // Quantity or value. The value has its own read and its own time, so the two are never shown side by side as one moment.
    const stock = op === 'stock_on_hand';
    const plain = !money && !stock;
    const views=APP_REPORT_VIEWS[op]?.filter((view,i)=>!i || reportState(catalog,view)==='LIVE');
    const placeKey=[ws.tenant_id,ws.scope_id,r.business,r.site,op].join('/');
    if (views && current.reportView?.key!==placeKey) current.reportView={key:placeKey,op};
    const shownOp=()=>views ? current.reportView.op : op;
    const signal=routeReads.signal;
    const scope={...input};
    const output=el('div',{className:'ap-report-output'});
    // Keep edits separate from the applied window across language redraws.
    // The session and route own this selection. Always reread the server.
    const viewKey=[ws.tenant_id,ws.scope_id,r.business,r.site,op].join('/');
    if (money && current.ledgerView?.key!==viewKey) current.ledgerView={key:viewKey};
    const view=money ? current.ledgerView : null;
    const time=id=>el('input',{type:'datetime-local',step:1,id,value:view?.[id]??'',
      oninput:event=>{view[id]=event.target.value;}});
    const from=time('ap-from'),until=time('ap-until');
    let generation=0;
    const action=(key,onclick)=>el('button',{className:'ap-button',type:'button',text:t(key),onclick});
    if (money) {
      if (!r.site && sites.length) panel.insertBefore(el('details',{className:'ap-ledger-sites'},
        el('summary',{text:t('ap.site')}),sites.map(site=>
          link({...r,level:'s',site:site.id},'ap-row',displayName(site.name,'ap.site')))),status);
      const form=el('form',{className:'ap-report-period'},
        el('label',{className:'ap-field'},t('ap.ledger.start'),from),
        el('label',{className:'ap-field'},t('ap.ledger.end'),until),
        el('button',{className:'ap-button',type:'submit',text:t('ap.ledger.show')}));
      const error=el('p',{role:'alert'});
      form.addEventListener('submit',event=>{
        event.preventDefault();
        const a=from.value && dhakaInstant(from.value), z=until.value && dhakaInstant(until.value);
        if ((from.value && !a) || (until.value && !z) || (a && z && a>z)) {
          error.textContent=t('ap.ledger.range');
          return;
        }
        error.textContent='';
        load({...scope,...(a?{from_at:a.toISOString()}:{}),...(z?{as_of:z.toISOString()}:{})});
      });
      panel.insertBefore(el('details',{open:view.open,ontoggle:event=>{view.open=event.target.open;}},
        el('summary',{text:t('ap.ledger.period')}),form,error),status);
    }
    if (views?.length>1) {
      const buttons=views.map(view=>el('button',{type:'button',className:'ap-button','aria-pressed':String(view===shownOp()),
        text:t(VIEW_WORDS[view]),onclick:()=>{
          if (view===shownOp()) return;
          Object.assign(current.reportView,{op:view,request:null});
          buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(views[i]===view)));
          load(input);
        }}));
      panel.insertBefore(el('div',{className:'ap-stock-views',role:'group','aria-label':t('ap.report.'+op)},buttons),status);
    } else if (views) current.reportView.op=op;
    panel.append(output);
    // Who works at one site or business holds the permission there, so a refusal at the company is asked once more at that place.
    let seat=ws, own={};
    async function ask(name,params,exactScope) {
      if (current.firstStock?.address===location.hash && name==='stock_on_hand') {
        const fresh=current.firstStock.body;
        delete current.firstStock;
        return fresh;
      }
      try { return await read(seat,name,{...params,...own},undefined,signal); }
      catch (error) {
        if (exactScope || seat!==ws || failureOf(error).failed!==403) throw error;
        const lists=new Map(), placeOf=(kind,id)=>ownScope(op=>lists.get(op) ?? lists.set(op,read(ws,op,{},undefined,signal)).get(op),catalog,kind,id).catch(()=>null);
        const at=async(scope_id,more={})=>{ const body=await read({...ws,scope_id},name,{...params,...more},undefined,signal); seat={...ws,scope_id}; own=more; return body; };
        const place=await placeOf(r.site?'SITE':'BUSINESS',r.site ?? r.business);
        if (place) try { return await at(place); }
        catch (refused) { if (r.site || failureOf(refused).failed!==403) throw refused; }
        if (r.site) throw error;
        // Who works in one shop only reads there. With several shops the person picks one: figures of two shops are never added up here.
        const mine=[];
        for (const x of sites) { const id=await placeOf('SITE',x.id); if (id) mine.push({site:x,id}); }
        if (mine.length>1) throw Object.assign(error,{shops:mine});
        if (!mine.length) throw error;
        return await at(mine[0].id,{site_id:mine[0].site.id});
      }
    }
    function load(request,filter=null) {
      stockFilters.delete(panel);
      const serial=++generation;
      const live=()=>active() && !signal.aborted && generation===serial;
      const reading=shownOp(), value=reading==='stock_valuation';
      if (money) view.request=request;
      if (views) current.reportView.request=request;
      // Re-authorize the exact displayed stock page on a language change.
      // Keep its snapshot out of normal refresh, view and navigation requests.
      if (filter) {
        stockFilters.set(panel,filter);
        request={...request,page:filter.page.page,snapshot:filter.page.snapshot,as_of:filter.page.as_of};
      }
      const {cutoff,...params}=request;
      const windowEnd=params.snapshot ? cutoff : params.as_of;
      const restart=()=>load(money ? {...scope,...(params.from_at?{from_at:params.from_at}:{}),
        ...(windowEnd?{as_of:windowEnd}:{})} : input);
      output.replaceChildren();
      status.replaceChildren(t('ap.loading'));
      void ask(reading,params,!!filter).then(body => {
        if (!live()) return;
        if (!validReport(body,own.site_id ? {...r,site:own.site_id} : r,ws.tenant_id,reading)) throw Error('shape');
        if (stock) {
          const wrongScope=x=>x.scope_id!==undefined && x.scope_id!==seat.scope_id;
          if (wrongScope(body) || body.rows.some(wrongScope)) throw Error('scope');
        }
        const page=money ? ledgerPage(body,params) : stockPage(body,params);
        if (page===false || (filter && (!page || page.as_of!==filter.page.as_of || seat.scope_id!==filter.scope))) throw Error('page');
        stockFilters.delete(panel);
        const list=el('ul',{className:'ap-rows'});
        const render=query=>{
          const entries=[];
          for (const row of body.rows) {
            const name=money ? ledgerName(row.account_label) : nameOf(!plain || op==='receipts' ? row.item_label
              : row.supplier_label || row.customer_label || row.item_label || row.site_label);
            const relation=row.reversal_of_label ? t('ap.ledger.undo')+' '+ledgerName(row.reversal_of_label)
              : row.reversed_by_label ? t('ap.ledger.reversed')+' '+ledgerName(row.reversed_by_label)
              : row.is_reversal ? t('ap.ledger.reversal') : '';
            const entity=money && publicName(row.entity_label);
            const details=plain ? documentFacts(reading,row) : [entity && t('ap.evScope')+' · '+entity,
              money ? ledgerName(row.document_label) : nameOf(row.document_label),row.visible_line_no ? t('ap.ledger.line')+' '+num(row.visible_line_no) : '',
              relation,nameOf(row.site_label),nameOf(row.lot_label),
              row.cost_basis==='BUSINESS_AVERAGE' ? t('ap.avgCost') : '',
              op==='journals' ? t('ap.ledger.bookDate')+' '+formatDay(row.posted_on,prof()) : ''].filter(Boolean).join(' · ');
            if (query && !latinDigits(name+' '+details).toLowerCase().includes(query)) continue;
            entries.push({row,name,details});
          }
          list.replaceChildren();
          let shown=0;
          const add=()=>{
            const end=money ? Math.min(shown+25,entries.length) : entries.length;
            while (shown<end) {
              const {row,name,details}=entries[shown++];
              const amount=n=>amountText(n,row.currency,profile==='BN');
              const qty=codeText(row.quantity);
              list.append(el('li',{className:'ap-report-row'},
                el('div',{},el('strong',{text:name}),el('small',{className:'ap-card-note',text:details})),
                plain ? documentFigures(reading,row,r,catalog) : money ? el('div',{className:'ap-balances'},...['debit','credit'].map(side =>
                  el('span',{},t('ap.report.'+side)+' ',el('strong',{text:amount(row[side])}))))
                  : value ? el('div',{className:'ap-balances'},el('strong',{className:'ap-stock-value',text:amount(row.value)}),
                      el('span',{text:qty+' '+unitName(row.unit)}))
                  : el('strong',{className:'ap-stock-balance',text:qty+' '+unitName(row.unit)})));
            }
            if (shown<entries.length) {
              const more=el('li',{},el('button',{className:'ap-button',type:'button',
                text:t('ap.moreRows',{n:entries.length-shown}),onclick:()=>{more.remove();add();}}));
              list.append(more);
            }
          };
          add();
          if (!entries.length) list.append(el('li',{text:t(body.complete ? 'ap.empty' : 'ap.fig.cappedUnknown')}));
        };
        const initial=filter?.query ?? '';
        const searchFor=q=>render(latinDigits(q.trim().toLowerCase()));
        searchFor(initial);
        if (reading===op) record({rows:[]});
        status.replaceChildren(asOfRow(new Date(body.as_of),money || plain?restart:refresh));
        if (value) output.append(el('p',{className:'ap-card-note',text:t('ap.stockValueNote')}));
        if (money && (params.from_at || windowEnd)) {
          const clock=new Intl.DateTimeFormat(prof().formatter,{timeZone:ZONE,numberingSystem:prof().numbering,
            year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
          const bound=(key,value)=>value && t('ap.ledger.'+key)+' '+clock.format(new Date(value));
          output.append(el('p',{className:'ap-card-note ap-applied-period',
            text:[t('ap.dhaka'),bound('start',params.from_at),bound('end',windowEnd)].filter(Boolean).join(' · ')}));
        }
        if (page && !body.complete) {
          const move=n=>load({...scope,...(params.from_at?{from_at:params.from_at}:{}),
            page:n,snapshot:page.snapshot,as_of:page.as_of,cutoff:windowEnd});
          output.append(el('div',{className:'ap-ledger-pages'},
            el('span',{text:t('ap.ledger.page')+' '+num(page.page+1)}),
            page.page ? action('ap.ledger.previous',()=>move(page.page-1)) : null,
            page.next ? action('ap.ledger.next',()=>move(page.next)) : null));
        } else if (!body.complete) output.append(el('p',{className:'ap-note',text:t('ap.list.bound')}));
        if (body.rows.length) {
          const field=el('input',{type:'search',className:'ap-search',placeholder:t('ap.screen.O28'),
            'aria-label':t('ap.screen.O28'),oninput:e=>searchFor(e.target.value)});
          field.value=initial;
          output.append(field);
          if (stock && page && seat===ws) {
            field.autocomplete='off';
            const state={current,session,signal,placeKey,reading,scope:seat.scope_id,page,field};
            stockFilters.set(panel,state);
            field.addEventListener('compositionstart',()=>{ state.composing=true; });
            field.addEventListener('compositionend',()=>{
              state.composing=false;
              if (state.deferred && field.isConnected) redrawLanguage();
            });
            if (filter?.selection && document.activeElement===document.body) {
              field.focus({preventScroll:true});
              field.setSelectionRange(...filter.selection);
            }
          }
        }
        output.append(list);
      }).catch(e=>{
        if (!live()) return;
        stockFilters.delete(panel);
        const failure=failureOf(e);
        output.replaceChildren();
        if (e.shops) {
          const buttons=e.shops.map(x=>el('button',{type:'button',className:'ap-button','aria-pressed':'false',text:displayName(x.site.name,'ap.site'),onclick:event=>{
            seat={...ws,scope_id:x.id}; own={site_id:x.site.id};
            buttons.forEach(b=>b.setAttribute('aria-pressed',String(b===event.target)));
            load(input);
          }}));
          panel.querySelector('.ap-report-shops')?.remove();
          panel.insertBefore(el('div',{className:'ap-stock-views ap-report-shops',role:'group','aria-label':t('ap.site')},buttons),status);
          return status.replaceChildren(el('p',{className:'ap-lead',text:t('ap.report.pickShop')}));
        }
        // The badge speaks for the first list. A failed second list says so in its own place.
        if (reading===op) record(failure);
        status.replaceChildren(failure.reason==='REPORT_CHANGED'
          ? el('div',{role:'alert',className:'ap-note'},t('ap.ledger.changed'),action('ap.again',restart))
          : failNote(failure,true,reading,restart));
      });
    }
    const carry=stock && languageStock?.current===current && languageStock.session===session &&
      languageStock.signal===signal && languageStock.placeKey===placeKey && languageStock.reading===shownOp();
    load(view?.request ?? (views ? current.reportView.request : null) ?? input,carry ? languageStock : null);
    return panel;
  }

  const codeText = value => typeof value === 'string' && value.length <= 80 && !UUID.test(value) ? (profile === 'BN' ? value.replace(/\d/g,n=>'০১২৩৪৫৬৭৮৯'[n]) : value) : '';
  const dayOf = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? formatAsOf(new Date(value),prof(),'numeric') : '';
  // The second line of one document: what it is, where and when. A document number is what people wrote on the paper.
  function documentFacts(op,row) {
    if (op==='daily_sales') return [formatDay(row.day,prof()),t('ap.sale.orders',{n:num(row.orders)})].join(' · ');
    if (op==='below_cost') return [codeText(row.qty)+' '+unitName(row.unit),codeText(row.order_code),nameOf(row.site_label),formatDay(row.day,prof())].join(' · ');
    if (['sales','customer_dues','customer_payments'].includes(op)) return [['ADVANCE','ADVANCE_BACK','FROM_ADVANCE'].includes(row.kind) ? t('ap.sale.kind.'+row.kind) : '',codeText(row.order_code),nameOf(row.site_label),dayOf(row.sold_at ?? row.paid_at),row.on_credit ? t('ap.sale.onCredit') : ''].filter(Boolean).join(' · ');
    const supplier=op.startsWith('supplier_');
    return [op==='receipts' ? nameOf(row.document_label) : '',
      op==='stock_movements' ? t('ap.desk.source.'+moveSource(row)) : '',
      supplier && row.kind!=='BILL' && row.kind!=='PAYMENT' ? t('ap.desk.kind.'+row.kind) : '',
      row.waste_kind && ['DAMAGED','EXPIRED','SPOILED'].includes(row.waste_kind) ? t('ap.desk.condition.'+row.waste_kind) : '',
      row.sheet_no ? t('ap.desk.sheetNo')+' '+codeText(row.sheet_no) : '',
      row.note_no ? t('ap.desk.note')+' '+codeText(row.note_no) : '', row.bill_number ? t('ap.desk.bill')+' '+codeText(row.bill_number) : nameOf(row.description),
      op==='receipts' ? nameOf(row.supplier_label) : '', nameOf(row.site_label), nameOf(row.location_code),
      op==='receipts' ? formatDay(row.received_on,prof()) : '', dayOf(row.occurred_at), dayOf(row.paid_at),
      row.bill_date ? formatDay(row.bill_date,prof()) : '', row.due_date ? t('ap.desk.due')+' '+formatDay(row.due_date,prof()) : '',
      row.bank_reference ? t('ap.desk.bankRef')+' '+codeText(row.bank_reference) : '',
      row.reversed_at && op!=='receipts' ? t('ap.desk.undone') : op==='stock_movements' && row.billed===true ? t('ap.desk.billedAlready') : op==='stock_movements' && row.counted_after===true ? t('ap.desk.countedSince') : ''].filter(Boolean).join(' · ');
  }
  // Only goods that were accepted and not taken back are in stock. Any other line says so beside its quantity, which is struck out.
  function receiptFigure(row) {
    const words=[row.condition==='ACCEPTED' ? '' : t(['DAMAGED','REJECTED','HOLD'].includes(row.condition) ? 'ap.desk.condition.'+row.condition : 'ap.desk.conditionUnknown'),
      row.reversed_at ? t('ap.desk.undone') : ''].filter(Boolean), quantity=codeText(row.quantity)+' '+unitName(row.unit);
    if (!words.length) return el('strong',{className:'ap-stock-balance',text:quantity});
    return el('div',{className:'ap-balances ap-not-in-stock'},el('span',{className:'ap-chip',text:words.join(' · ')}),
      el('s',{className:'ap-stock-balance',text:quantity}),el('small',{className:'ap-card-note',text:t('ap.desk.notInStock')}));
  }
  function documentFigures(op,row,r,catalog) {
    if (op==='receipts') return receiptFigure(row);
    const amount=n=>amountText(n,row.currency,profile==='BN');
    const figure=(word,n)=>el('span',{},t(word)+' ',el('strong',{text:amount(n)}));
    if (op==='daily_sales') return el('div',{className:'ap-balances'},el('strong',{text:amount(row.net)}),figure('ap.sale.received',row.received),figure('ap.desk.open',row.owed),
      /[1-9]/.test(row.back_net ?? '') ? figure('ap.sale.takenBack',row.back_net) : null,/[1-9]/.test(row.given_back ?? '') ? figure('ap.sale.did.GIVEN',row.given_back) : null,
      ...[['ADVANCE',row.advance_in],['ADVANCE_BACK',row.advance_back],['FROM_ADVANCE',row.from_advance]].map(([k,n])=>/[1-9]/.test(n ?? '') ? figure('ap.sale.kind.'+k,n) : null),
      row.cost===undefined ? null : figure('ap.sale.cost',row.cost),/[1-9]/.test(row.back_cost ?? '') ? figure('ap.sale.costBack',row.back_cost) : null,/[1-9]/.test(row.back_waste ?? '') ? figure('ap.sale.waste',row.back_waste) : null);
    if (op==='below_cost') return el('div',{className:'ap-balances'},el('strong',{text:t('ap.sale.loss')+' '+amount(row.loss)}),figure('ap.sale.soldFor',row.net),figure('ap.sale.cost',row.cost),
      opState(catalog,'sale')==='LIVE' ? link({...r,op:'sale',record:row.order_id},'ap-button',t('ap.sale.seeVoucher')) : null);
    if (row.order_code) {
      const owing=/[1-9]/.test(row.owed ?? '');
      return el('div',{className:'ap-balances'},el('strong',{text:amount(op==='customer_dues' ? row.owed : row.net ?? row.amount)}),
        op==='sales' ? owing ? figure('ap.desk.open',row.owed) : el('span',{className:'ap-chip',text:t(row.state==='CANCELLED' || row.state==='RETURNED' ? 'ap.sale.takenBack' : 'ap.desk.state.CLEARED')}) : null,
        op==='sales' && /[1-9]/.test(row.returned ?? '') && row.state!=='RETURNED' ? figure('ap.sale.takenBack',row.returned) : null,
        owing && opState(catalog,'b04_record_cash_tender')==='LIVE' && opState(catalog,'sales_counter')==='LIVE'
          ? link({level:'s',business:r.business,site:row.site_id,hub:'MONEY',screen:'S12',op:'b04_record_cash_tender',record:row.id},'ap-button',t('ap.sale.take')) : null,
        opState(catalog,'sale')==='LIVE' ? link({...r,op:'sale',record:row.order_id ?? row.id},'ap-button',t('ap.sale.seeVoucher')) : null);
    }
    if (op==='stock_movements') return el('div',{className:'ap-balances'},
      el('strong',{className:'ap-stock-balance',text:(row.direction==='IN'?'+':'−')+codeText(row.quantity)+' '+unitName(row.unit)}),
      row.can_reverse || typeof row.counted_at==='string' || row.request && !row.reversed_at
        ? link({...r,op:'b04_reverse_stock_movement',record:row.movement_id},'ap-button ap-undo',t(row.request?'ap.desk.undoState':'ap.desk.undo')) : null);
    return el('div',{className:'ap-balances'},el('strong',{text:amount(row.amount)}),
      row.open===undefined ? null : el('span',{},t(row.kind==='ADVANCE'?'ap.desk.unused':'ap.desk.open')+' ',el('strong',{text:amount(row.open)})),
      row.state ? el('span',{className:'ap-chip',text:t('ap.desk.state.'+row.state)}) : null);
  }

  function stockHome(r,b,catalog,rows) {
    const sections = [];
    if (r.site) {
      sections.push(link({level:'b',business:b.id,hub:'STOCK',screen:'B22'},'ap-row',t('ap.screen.B22')));
    } else {
      sections.push(el('div',{className:'ap-overview'},el('h3',{className:'ap-h',text:t('ap.stockSelect')}),asOfRow()));
      sections.push(b.sites.length ? el('ul',{className:'ap-cards'},b.sites.map(site =>
        el('li',{},link({level:'s',business:b.id,site:site.id,hub:'STOCK',screen:'S06'},'ap-row',
          el('span',{className:'ap-row-name',text:displayName(site.name,'ap.site')}),bchip(site.state)))))
        : el('p',{className:'ap-note',text:t('ap.sitesNone')}));
    }
    const targets = r.site ? ['S07','S08','S09','S10','S11'] : ['B18','B23','B24','B25','B26','B29'];
    const tasks = targets.map(id => rows.find(row => row.id === id)).filter(Boolean);
    sections.push(el('h3',{className:'ap-h',text:t('ap.stockWork')}),
      el('ul',{className:'ap-cards'},tasks.map(task => el('li',{},
        link({...r,hub:task.group.toUpperCase(),screen:task.id},'ap-row',
          el('span',{className:'ap-row-name',text:t('ap.screen.'+task.id)}),chip(capability(b.workspace,task,r)))))));
    return sections;
  }

  function plannedTask(base, op, command, state) {
    const fields = registry?.operations?.[op]?.fields ?? registry?.commands?.[command]?.fields ?? [];
    const names = fields.filter(([, , group]) => group === 1).map(([name]) =>
      label('ap.field.'+name, label('ws.field.'+name, ''))).filter(Boolean);
    return el('li', {}, link({ ...base, op }, 'ap-row ap-plan-task',
      el('strong',{text:label('ap.design.'+command,opLabel(op))}),
      names.length ? el('small',{text:[...new Set(names)].slice(0,4).join(' · ')}) : null,
      state === 'DESIGN' ? null : chip(state)));
  }
  function supportPanel(ws, catalog) {
    const configure = catalog.settingsCaps.has('ConfigureSupportLifecycle');
    // Review-only users can read support_lifecycle without access to the wider overview.
    // The support read alone conveys no right to vote or configure.
    const review = catalog.settingsCaps.has('ReviewAction');
    if (!options.support) return null;
    const panel = el('section',{className:'ap-support'});
    const mine = version;
    const valid = () => mine === version && data?.catalogs.get(ws.tenant_id) === catalog;
    const mode = value => value === 'REVERSIBLE' ? t('ap.supportPause') : value === 'TERMINAL' ? t('ap.supportEnd') : '';
    const dated = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
    const row = v => v && mode(v.suspension_mode) && Number.isInteger(v.version_no) && dated(v.effective_from);
    const time = value => el('time',{datetime:value,text:formatAsOf(new Date(value),prof())});
    const rule = v => [mode(v.suspension_mode),' · ',t('ap.supportVersion')+' '+num(v.version_no),' · ',time(v.effective_from)];
    const button = (key, onclick) => el('button',{type:'button',className:'ap-button',text:t(key),onclick,disabled:options.offline?.()});
    const warningOffline = el('div',{role:'alert',text:t('ws.offline'),hidden:!options.offline?.()});
    panel.append(warningOffline);
    panel.addEventListener('connectivity',()=>{
      warningOffline.hidden = !options.offline?.();
      for (const control of panel.querySelectorAll('button')) control.disabled = catalog.supportBusy || !warningOffline.hidden;
    });
    const field = (key,node) => el('label',{className:'ap-field'},t(key),node);
    const option = (value,text) => el('option',{value,text});
    async function update(op, fields, success) {
      if (!valid() || catalog.supportBusy) return;
      const reading = !op;
      if (!reading && (!panel.isConnected || !synthetic(data.markers.get(ws.tenant_id),ws) || options.offline?.())) {
        if (panel.isConnected) panel.querySelector('[role=status]').textContent = t('ap.supportHeld');
        return;
      }
      catalog.supportBusy = true;
      for (const control of panel.querySelectorAll('button,input,select')) control.disabled = true;
      let message;
      try {
        if (op) {
          const reply = await options.support(ws,op,fields);
          if (!valid()) return;
          const id = op === 'vote' ? 'decision_id' : op === 'support-lifecycle-request' ? 'request_id' : 'setting_id';
          message = reply.status === 201 && UUID.test(reply.body?.[id]) ? success
            : reply.status >= 400 && reply.status < 500 ? 'ap.supportHeld' : 'ap.supportUnknown';
        }
        const reply = await options.support(ws,'support-lifecycle',{});
        if (!valid()) return;
        const b = reply.status === 200 && reply.body;
        catalog.support = b && (b.current === null || row(b.current)) && Array.isArray(b.versions) && b.versions.every(row)
          && Array.isArray(b.requests) && b.requests.every(r => r && UUID.test(r.request_id) && mode(r.suspension_mode)
            && dated(r.at) && typeof r.state === 'string') ? b : null;
      } catch {
        catalog.support = null;
        if (op) message ??= 'ap.supportUnknown';
      } finally {
        catalog.supportBusy = false;
        if (valid()) {
          catalog.supportMessage = message;
          catalog.renderApproval?.();
        }
      }
    }
    panel.append(el('h3',{text:t('ap.supportRule')}),el('div',{role:'status',text:catalog.supportMessage ? t(catalog.supportMessage) : ''}));
    if (catalog.supportBusy) return panel;
    if (catalog.support === undefined) { void update(); return panel; }
    panel.append(button('ap.supportCheck',()=>update()));
    const b = catalog.support;
    if (!b) { panel.append(el('p',{text:t('ap.fig.error')})); return panel; }
    panel.append(el('strong',{text:t('ap.supportCurrent')}),el('div',{className:'ap-current'},b.current ? rule(b.current) : t('ap.empty')));
    if (b.versions.length) panel.append(el('details',{},el('summary',{text:t('ap.supportHistory')}),
      el('ol',{},b.versions.map(v=>el('li',{},rule(v))))));
    if (!synthetic(data.markers.get(ws.tenant_id),ws)) return panel;
    const held = () => { panel.querySelector('[role=status]').textContent = t('ap.supportHeld'); };
    if (configure) {
      const choice = el('select',{name:'suspension_mode'},['','REVERSIBLE','TERMINAL'].map(m=>option(m,mode(m)||'—')));
      const until = el('input',{name:'review_until',type:'datetime-local'});
      panel.append(field('ap.supportRule',choice),field('ap.supportTime',until),button('ap.supportRequest',()=>{
        const deadline = dhakaInstant(until.value);
        if (!mode(choice.value) || !(deadline?.getTime()>Date.now())) return held();
        void update('support-lifecycle-request',{suspension_mode:choice.value,review_until:deadline.toISOString()},'ap.supportSent');
      }));
    }
    const requests = b.requests.filter(r=>['SUBMITTED','APPROVED'].includes(r.state));
    if (!requests.length) return panel;
    const select = el('select',{name:'request_id'},option('','—'),requests.map((r,i)=>option(r.request_id,
      [num(i+1),mode(r.suspension_mode),formatAsOf(new Date(r.at),prof()),t(r.state==='SUBMITTED'?'ap.supportPending':'ap.supportApproved')].join(' · '))));
    const summary = el('div',{'aria-live':'polite'});
    const confirm = el('input',{type:'checkbox'});
    const warning = el('label',{className:'ap-terminal',hidden:true},confirm,t('ap.supportConfirm'));
    select.addEventListener('change',()=>{
      summary.textContent = select.value ? select.selectedOptions[0].textContent : '';
      confirm.checked = false;
      warning.hidden = !configure || selected()?.suspension_mode !== 'TERMINAL';
    });
    panel.append(field('ap.supportChoose',select),summary,warning);
    const selected = () => requests.find(r=>r.request_id===select.value);
    if (review) {
      const reason = el('input',{name:'reason'});
      panel.append(field('ap.supportReason',reason));
      for (const decision of ['APPROVE','REJECT']) panel.append(button(decision==='APPROVE'?'ap.supportApprove':'ap.supportReject',()=>{
        if (!selected() || !reason.value.trim()) return held();
        void update('vote',{action_key:'ConfigureSupportLifecycle',request_id:select.value,decision,reason:reason.value.trim()},'ap.supportVoted');
      }));
    }
    if (configure) panel.append(button('ap.supportApply',()=>{
      if (!selected() || (selected().suspension_mode === 'TERMINAL' && !confirm.checked)) return held();
      void update('support-lifecycle-apply',{request_id:select.value},'ap.supportApplied');
    }));
    return panel;
  }
  function masterButton(ws,catalog,op,base,readOp) {
    const marker=data.markers.get(ws.tenant_id);
    const preview=()=>link({...base,op},'ap-button ap-add ap-preview','ⓘ',
      el('span',{className:'ap-sr',text:opLabel(op)}));
    if (!synthetic(marker,ws) || opState(catalog,op)!=='LIVE') return preview();
    const owner=data;
    const key=JSON.stringify([ws.tenant_id,ws.scope_id,base.business,base.site,op]);
    const facts=owner.masterFacts ??= new Map();
    if (!facts.has(key)) {
      facts.set(key,null);
      void masterAuthority(ws,catalog,op).then(result=>{
        if (owner!==data) return;
        facts.set(key,result);
        const current=parseRoute(location.hash);
        if (current.screen===base.screen && !current.op && current.business===base.business && current.site===base.site) {
          if (readOp==='items') redrawWithItemFilter(); else draw();
        }
      });
    }
    const authority=facts.get(key);
    if (!authority) return el('span',{role:'status',text:t('ap.loading')});
    const ctx=context(ws,base);
    const state=operationCapability(catalog,op,{...ctx,authority});
    const part=ctx.reads[readOp];
    if (state==='VERIFICATION_FAILED' || (part?.failed!==undefined && part.failed!==403))
      return failNote({failed:authority.failed??part?.failed??200},true,op);
    if (!Array.isArray(part?.rows)) return null;
    if (state!=='OPERATIONAL') return chip('READ_ONLY');
    return link({...base,op},'ap-button ap-add','+',el('span',{className:'ap-sr',text:opLabel(op)}));
  }
  // O19 is an inventory. Check the four master forms on demand, never at startup.
  // No grant, picker rows or success flag is copied into a destination form.
  function workIndex(ws,catalog,base,ops) {
    const owner=data, signal=routeReads.signal;
    const box=el('div',{className:'ap-work-index'});
    const current=()=>box.isConnected && owner===data && !signal.aborted;
    const marker=owner.markers.get(ws.tenant_id);
    const candidates=[...masterOps].filter(op=>ops.includes(op) && opState(catalog,op)==='LIVE' &&
      actionPlan(op,registry?.operations?.[op],catalog,marker,ws));
    const names=new Map(ops.map(op=>[op,op===activationWrite ? opLabel(op) :
      label('ap.design.'+(catalog.ops?.[op] ?? catalog.explore?.ops?.[op])?.action,opLabel(op))]));
    const result=el('div',{className:'ap-work-groups'});
    const status=el('p',{className:'ap-lead',role:'status',text:t('ap.work.explain')});
    const search=el('input',{className:'ap-search',type:'search',placeholder:t('ap.work.search'),
      'aria-label':t('ap.work.search'),oninput:render});
    const check=el('button',{type:'button',className:'ap-button ap-work-check',text:t('ap.work.check'),onclick:verify});
    const verified=new Map();
    let expiry, generation=0;
    check.disabled=!!options.offline?.();
    box.addEventListener('connectivity',()=>{
      generation++;
      check.disabled=!!options.offline?.();
      reset();
      if (check.disabled) status.textContent=t('ws.offline');
    });
    function reset() {
      clearTimeout(expiry);
      verified.clear();
      status.textContent=t('ap.work.explain');
      render();
    }
    function render() {
      const groups=new Map(['OPERATIONAL','can','needs','READ_ONLY','OPEN','VERIFICATION_FAILED','open','denied','BUILT_HELD'].map(k=>[k,[]]));
      const facts=owner.authorities.get(ws.tenant_id), now=facts?.now?.();
      const query=search.value.trim().toLowerCase();
      for (const op of ops) {
        if (!names.get(op).toLowerCase().includes(query)) continue;
        const initial=owner.initial.get(ws.tenant_id)?.[op];
        const state=opState(catalog,op)!=='LIVE' ? 'BUILT_HELD' : verified.get(op) ??
          (catalog.ops[op].kind==='read' ? operationCapability(catalog,op,{reads:{[op]:initial},scoped:true}) : given(op,facts,now));
        groups.get(state==='NOT_GIVEN' ? 'denied' : state).push(op);
      }
      result.replaceChildren();
      for (const [state,items] of groups) {
        if (!items.length) continue;
        const own=['can','open','denied','needs'].includes(state), folded=['open','denied','BUILT_HELD'].includes(state);
        const title=t((own?'ap.work.':'ap.mstate.')+state);
        const list=el('ul',{className:'ap-rows'});
        const more=el('button',{type:'button',className:'ap-button',onclick:()=>append(true)});
        const section=folded ? fold('work '+ws.tenant_id+state,title,items.length,!!query,list)
          : el('section',{className:'ap-group'},el('h3',{className:'ap-h',text:title+' · '+num(items.length)}),list);
        let index=0;
        function append(focus) {
          const before=index;
          for (const op of items.slice(index,index+8)) {
            const badge=own ? null : chip(state);
            list.append(el('li',{},link({...base,op},'ap-row',el('span',{className:'ap-row-name',text:names.get(op)}),badge)));
            index++;
          }
          if (focus) list.children[before].firstChild.focus();
          if (index<items.length) {
            more.textContent=t('ap.moreRows',{n:items.length-index});
            section.append(more);
          } else more.remove();
        }
        append(false);
        result.append(section);
      }
      if (!result.childElementCount) result.append(el('p',{text:t('ap.empty')}));
    }
    // The menu asked about rights and the answer comes only now: sort the tasks again, and keep the place of the keyboard.
    owner.rightsArrived=()=>{
      if (!current()) return;
      const at=result.contains(document.activeElement) ? document.activeElement.hash : null;
      render();
      if (at) [...result.querySelectorAll('a')].find(a=>a.hash===at)?.focus();
    };
    // The rights the menu already asked for. A right at one branch or company is not in that answer, so such a task stays to be opened.
    function given(op,facts,now) {
      const rows=facts?.rows?.filter(x=>x?.action_key===catalog.ops[op].action);
      if (rows?.length!==1 || typeof rows[0].allowed!=='boolean') return 'open';
      const ended=rows[0].valid_to!=null && !(Date.parse(rows[0].valid_to)>now);
      return rows[0].allowed && !ended ? 'can' : placeOps.includes(op) ? 'open' : 'denied';
    }
    async function verify() {
      if (check.disabled || !current() || options.offline?.()) return;
      const request=++generation;
      check.disabled=true;
      reset();
      status.textContent=t('ap.loading');
      const actions=candidates.map(op=>catalog.ops[op].action);
      const authority=await actionFacts(ws,catalog,actions,signal);
      if (!current() || request!==generation) return;
      const reads={};
      const sources={register_item:'items',publish_conversion:'units',register_barcode:'barcodes'};
      const ctx={ws,marker,registry,authority,reads,scoped:true,offline:options.offline?.()};
      // Confirm the grant before fetching a selector. At most two reads at once.
      const allowed=candidates.filter(op=>commandGrant(catalog,op,ctx).plan);
      const required=allowed.map(op=>sources[op]).filter(key=>key && catalog.ops[key]?.kind==='read' && opState(catalog,key)==='LIVE');
      for (let i=0;i<required.length;i+=2) {
        await Promise.all(required.slice(i,i+2).map(async key=>{reads[key]=await readPart(ws,key,undefined,signal);}));
        if (!current() || request!==generation) return;
      }
      for (const key of required) verified.set(key,operationCapability(catalog,key,ctx));
      for (const op of candidates) {
        let state=operationCapability(catalog,op,{...ctx,offline:options.offline?.()});
        if (state==='OPERATIONAL' && sources[op]) {
          const codes=new Set(reads[sources[op]].rows.filter(row=>UUID.test(row?.id ?? '') &&
            (op==='register_barcode' ? row.kind==='ITEM' && row.state==='ACTIVE' : row.kind==='UNIT')).map(row=>row.id));
          if (codes.size<(op==='publish_conversion'?2:1)) state='needs';
        }
        verified.set(op,['BUILT_HELD','NOT_GIVEN'].includes(state)?'denied':state==='OPEN'?'open':state);
      }
      const remaining=authority.rows?.filter(row=>row.valid_to && row.allowed).map(row=>Date.parse(row.valid_to)-authority.now?.())
        .filter(ms=>Number.isFinite(ms) && ms>0) ?? [];
      expiry=setTimeout(()=>{if(current()) reset();},Math.min(60000,...remaining));
      check.disabled=false;
      status.textContent=t([...verified.values()].includes('VERIFICATION_FAILED')?'ap.mstate.VERIFICATION_FAILED':'ap.work.checked');
      render();
    }
    box.append(status);
    if (candidates.length) box.append(check);
    box.append(search,result);
    render();
    return box;
  }
  function modulePage(r, b, place) {
    const home = { level: r.level, business: r.business, site: r.site };
    // Site drill-down is a read only view. Never inherit business command links.
    if (r.site && APP_LEDGER_SCREENS.some(s=>s.id===r.screen)) {
      const report=MENU.find(x=>x.id===r.screen && x.group.toUpperCase()===r.hub);
      if (report) {
        const ws=b.workspace, catalog=data.catalogs.get(ws.tenant_id);
        return [appBar(r,t('ap.screen.'+report.id),{...r,level:'b',site:undefined}),
          el('div',{className:'ap-company'},displayName(b.sites.find(s=>s.id===r.site)?.name,'ap.site'),
            pageChip(capability(ws,report,r))),reportPanel(r,ws,catalog)];
      }
    }
    const rows = menuFor(r.level, b?.type, r.hub === 'PACKS');
    const group = rows.find(x => x.group.toUpperCase() === r.hub)?.group;
    // Center H-21.38 (4): the Businesses tab is the list of businesses, not a page with a link to it.
    const screen = r.screen ?? (r.level === 'o' && r.hub === 'BUSINESS' && !b ? 'O02' : undefined);
    const row = rows.find(x => x.id === screen && (x.group === group || r.hub === 'PACKS'));
    const title = row ? t('ap.screen.' + row.id) : r.hub === 'PACKS' ? t('ap.packs') : group ? t('ap.group.' + group) : t('ap.menu');
    const page = [appBar(r, title, row && r.screen && row.id !== 'O02' ? { ...home, hub: r.hub } : home)];
    if (r.screen && !row) return [...page, el('p', { text: t('ap.err.notFound') })];
    if (!row) return [...page, ...(r.hub === 'MORE' ? [account(),...shortcutLists(r)] : []), directory(r, b)];
    const {pins,recent}=shortcuts(r);
    recent.delete(row.id);
    recent.set(row.id,{...home,hub:r.hub,screen:row.id});
    if (recent.size>6) recent.delete(recent.keys().next().value);
    const pin=el('button',{type:'button',className:'ap-pin'},icon('star'));
    const sync=()=>{
      pin.setAttribute('aria-pressed',String(pins.has(row.id)));
      pin.setAttribute('aria-label',t(pins.has(row.id)?'ap.ds.unpin':'ap.ds.pin'));
    };
    pin.addEventListener('click',()=>{
      if (pins.has(row.id)) pins.delete(row.id); else pins.set(row.id,recent.get(row.id));
      sync();
      root.querySelector?.('.ap-shortcuts')?.replaceChildren(...shortcutLists(r));
    });
    sync();
    page[0].append(pin);
    if (lang.has('ap.bakery.'+row.id)) page.push(el('p',{className:'ap-lead',text:t('ap.bakery.'+row.id)}));
    const planned = (lang.has('ap.plan.'+row.id) || designsFor(row.id).length && row.id.startsWith('P')) &&
      ![...data.catalogs.values()].some(c => screenState(c,row) !== 'DESIGN');
    if (planned) {
      page.push(el('section',{className:'ap-plan'},chip('DESIGN'),
        lang.has('ap.plan.'+row.id) ? el('p',{text:t('ap.plan.'+row.id)}) : null,
        row.id === 'O29' ? null : el('small',{text:t('ap.plan.preview')})));
      if (row.id === 'O29') return [...page,el('ul',{className:'ap-rows'},['O06','O07'].map(screen =>
        el('li',{},link({level:'o',hub:'APPROVALS',screen},'ap-row',t('ap.screen.'+screen)))))];
    }
    if (row.id === 'O02') return [...page, asOfRow(), ...businessCards()];
    if (row.id === 'O04' || row.id === 'B02') page.push(setupTypes(b));
    if (row.id === 'O28') return [...page, directory({...home, hub:'MORE'})];
    const bound = new Set();
    const actions = [];
    const addOp = { B06:'register_item', B07:'register_item', B08:'publish_conversion', B09:'register_barcode',
      B10:'register_party', B11:'register_party', B12:'stage_opening', B13:'capture_occurrence',
      O09:'register_role_key', S03:'configure_location' }[row.id];
    let firstToolbar;
    for (const ws of (b ? [b.workspace] : session.workspaces.filter(w => w.scope_kind === 'TENANT'))) {
      const catalog = data.catalogs.get(ws.tenant_id);
      if (!catalog) { page.push(el('p', { text: t('ap.fig.error') })); continue; }
      const ops = row.id === 'O19' ? [...new Set([...Object.keys(catalog.ops ?? {}), ...Object.keys(catalog.explore?.ops ?? {})])] : taskOps(catalog, row);
      let shown = ops.filter(op => opState(catalog, op));
      for (const op of shown) bound.add((catalog.ops?.[op] ?? catalog.explore?.ops?.[op])?.action);
      // A live step inside a page is no plan any more, though it is no task of its own here.
      for (const op of screenOps(catalog, row)) if (stepOps.includes(op) && opState(catalog, op) === 'LIVE') bound.add(catalog.ops[op].action);
      const base = { ...r, tenant: b ? undefined : ws.tenant_id };
      if (row.id==='O19') {
        page.push(el('h2',{className:'ap-h',text:displayName(ws.name)}),workIndex(ws,catalog,base,shown));
        continue;
      }
      const readOp = row.ops[0];
      const inline = row.id !== 'O04' && LIST_READS.has(readOp) && catalog.ops?.[readOp]?.kind === 'read' && opState(catalog,readOp) === 'LIVE';
      const destination = inline ? actions : page;
      if (inline) {
        const primary = addOp && shown.includes(addOp) ? addOp : null;
        const items=b && row.id==='B06';
        const toolbar = el('div',{className:items?'ap-tools ap-trail':'ap-tools'},
          items ? businessTrail(b) : b ? null : el('strong',{text:displayName(ws.name)}));
        firstToolbar ??= toolbar;
        if (masterOps.has(primary)) {
          const button=masterButton(ws,catalog,primary,base,readOp);
          if (button) toolbar.append(button);
          // Two things to add here, so a plain + would not say which.
          if (primary==='publish_conversion' && opState(catalog,'publish_unit')==='LIVE') {
            if (button?.matches('.ap-add:not(.ap-preview)')) { button.classList.remove('ap-add'); button.textContent=opLabel(primary); }
            toolbar.prepend(link({...base,op:'publish_unit'},'ap-button',opLabel('publish_unit')));
          }
        } else if (primary) toolbar.append(link({...base,op:primary},'ap-button ap-add', '+', el('span',{className:'ap-sr',text:opLabel(primary)})));
        if (readOp==='parties') toolbar.append(link({...base,screen:undefined,op:'parties'},'ap-button',opLabel('parties')));
        if (readOp==='openings' && b && opState(catalog,'opening_plan')==='LIVE') toolbar.append(link({...base,op:'opening_plan'},'ap-button',opLabel('opening_plan')));
        page.push(toolbar,...recordPage({...base,op:readOp},ws,place,true));
        const extras = shown.filter(op => op !== readOp && op !== primary && !(op==='publish_unit' && opState(catalog,op)==='LIVE') && !['opening_plan','review_subject','enroll_device'].includes(op));
        if (!extras.length) continue;
        if (!b) actions.push(el('h4',{text:displayName(ws.name)}));
        shown = extras;
      } else if (!planned) {
        const stock=b && row.id==='B22';
        page.push(el('div',{className:stock?'ap-company ap-trail':'ap-company'},
          stock ? businessTrail(b) : b ? null : displayName(ws.name),pageChip(capability(ws,row,r))));
      }
      if (b && REPORTS[row.id]) page.push(reportPanel(r,ws,catalog,b.sites));
      if (b && ['B22','S06'].includes(row.id) && !shown.length) {
        page.push(...stockHome(r,b,catalog,rows));
      } else if (row.id === 'O14') {
        // Never redraw a different workspace or a newly opened form on a late reply.
        const host = el('div');
        const company = page.at(-1);
        page.push(host);
        for (const op of shown.filter(op=>[subjectRead,subjectWrite].includes(op)))
          page.push(link({...base,op},'ap-row',el('span',{className:'ap-row-name',text:opLabel(op)}),chip(opState(catalog,op))));
        catalog.renderApproval = () => {
          if (!host.isConnected) return;
          company.querySelector('.ap-chip')?.replaceWith(pageChip(capability(ws,row,r)));
          host.replaceChildren();
          if (catalog.approvalOverview) host.append(el('p',{text:catalog.approvalOverview.length
            ? t('ap.count.tasks',{n:catalog.approvalOverview.length}) : t('ap.empty')}));
          if (catalog.settingsCaps) {
            const panel = supportPanel(ws,catalog);
            if (panel) host.append(panel);
          } else if (catalog.approvalFailed) host.append(el('p',{text:t('ap.fig.error')}));
        };
        if (options.overview && !catalog.approvalRequested) {
          catalog.approvalRequested = true;
          const mine = version;
          void options.overview(ws).then(async reply => {
            if (mine !== version) return;
            if (reply?.status === 200 && Array.isArray(reply.body?.actions)) {
              catalog.approvalOverview = reply.body.actions;
              catalog.settingsCaps = new Set(Array.isArray(reply.body.capabilities) ? reply.body.capabilities : []);
            } else if (reply?.status === 403 && options.support) {
              const actions = ['ReviewAction','ConfigureSupportLifecycle'];
              const grants = opState(catalog,'my_authority') === 'LIVE'
                ? await read(ws,'my_authority',{actions}).catch(()=>null) : null;
              if (mine !== version) return;
              catalog.settingsCaps = new Set(Array.isArray(grants?.rows)
                ? grants.rows.filter(g=>g?.allowed===true && actions.includes(g.action_key)).map(g=>g.action_key) : []);
            } else catalog.approvalFailed = true;
          }).catch(()=>{ catalog.approvalFailed = true; }).finally(()=>{ if (mine===version) catalog.renderApproval(); });
        } else queueMicrotask(catalog.renderApproval);
      } else if (planned) {
        if (shown.length) page.push(el('ul',{className:'ap-rows'},shown.map(op =>
          plannedTask(base,op,(catalog.ops?.[op] ?? catalog.explore?.ops?.[op]).action,opState(catalog,op)))));
      } else if (!shown.length && !designsFor(row.id).length) page.push(el('p', { className: 'ap-note', text: t('ap.hubEmpty') }));
      else destination.push(...taskList('page '+row.id+ws.tenant_id, shown.map(op => [opState(catalog,op), el('li', {},
        link({ ...r, tenant: b ? undefined : ws.tenant_id, op }, 'ap-row',
          el('span', { className: 'ap-row-name', text: op===activationWrite ? opLabel(op) : label('ap.design.' + (catalog.ops?.[op] ?? catalog.explore?.ops?.[op])?.action, opLabel(op)) }),
          [requestOp,resultsOp].includes(op) && opState(catalog,op)==='LIVE'
            ? el('span',{className:'ap-kpi-note',text:t('ap.work.open')}) : chip(opState(catalog, op))))]), true));
    }
    const designs = designsFor(row.id).filter(action => !bound.has(action));
    if (planned && designs.length) page.push(el('ul',{className:'ap-rows'},
      designs.map(op => plannedTask(r,op,op,'DESIGN'))));
    else if (designs.length) actions.push(plannedSwitch(designs.length));
    if (!planned && designs.length && showPlanned) actions.push(el('h3', { className: 'ap-h', text: t('ap.designs') }),
      el('ul', { className: 'ap-rows' }, designs.map(op => el('li', {}, link({ ...r, op }, 'ap-row',
        el('span', { className: 'ap-row-name', text: t('ap.design.' + op) }), chip('DESIGN'))))));
    if (firstToolbar && actions.length) {
      // A list that arrives late redraws the page. It must not close what the person just opened.
      const address=routeHash(r);
      firstToolbar.append(el('details',{className:'ap-extra',open:data.openExtra===address},
        el('summary',{text:t('ap.moreActions'),onclick:()=>{ data.openExtra=data.openExtra===address ? null : address; }}),actions));
    } else page.push(...actions);
    return page;
  }
  // Site tasks (B03, S04) open their own form; the server's catalog decides each one's state (live, built but held, or not listed).
  function taskRows(catalog, base, ops) {
    const shown = ops.filter(op => opState(catalog, op));
    if (!shown.length) return null;
    return el('div',{},...taskList('site', shown.map(op => [opState(catalog,op), el('li', {}, link({ ...base, hub: 'BUSINESS', op }, 'ap-row',
      el('span', { className: 'ap-row-name', text: opLabel(op) }), chip(opState(catalog, op))))])));
  }
  function findBusiness(r) { return data?.businesses.find(b => b.id === r.business) ?? null; }
  function profileWorkflow(b) {
    const type=typeOf(b.type);
    // The seeded shop is not a T01 profile. Offer only its shared catalog
    // navigation and use the actual business name, without enabling a pack.
    const demoShop=b.type==='synthetic-basic-shop' && synthetic(data.markers.get(b.workspace.tenant_id),b.workspace);
    const groups=demoShop ? [['catalog',['B06','B08','B09','B11']]] : workflowGroups(type);
    if (!groups.length) return null;
    const key=[b.workspace.tenant_id,b.workspace.scope_id,b.id,type].join('/');
    const memory=data.workflows ??= new Map();
    if (!memory.has(key)) memory.set(key,{open:false,group:groups[0][0]});
    const state=memory.get(key);
    const heading=t('ap.flow.title',{type:demoShop ? displayName(b.name,'ap.screen.B01') : typeText(b)});
    const panel=el('details',{className:'ap-flow',open:state.open});
    const summary=el('summary',{text:heading});
    const body=el('div',{className:'ap-flow-body'});
    const steps=el('div',{className:'ap-flow-steps'});
    const pick=el('select',{'aria-label':t('ap.flow.step')},groups.map(([group],i)=>
      el('option',{value:group,selected:group===state.group,text:num(i+1)+' · '+t('ap.flow.'+group)})));
    // Refresh only badges when the directory permission check resolves.
    // Keep keyboard focus and any expanded site lists intact.
    const badges=[];
    panel.refreshBadges=()=>{ for (const update of badges) update(); };
    function render() {
      badges.length=0;
      const ids=groups.find(([group])=>group===state.group)[1];
      const targets=ids.map(id=>{
        const row=MENU.find(item=>item.id===id);
        const owner=id.startsWith('O');
        const name=t('ap.screen.'+id);
        const route={level:owner?'o':'b',business:owner?undefined:b.id,hub:row.group.toUpperCase(),screen:id};
        const task=(target,title)=>{
          const badge=()=>chip(capability(b.workspace,row,target));
          const anchor=link(target,'ap-row',el('span',{className:'ap-row-name',text:title}),badge());
          badges.push(()=>anchor.lastElementChild.replaceWith(badge()));
          return anchor;
        };
        if (owner) {
          // The inbox spans all workspaces. Do not imply a business filter.
          return link(route,'ap-row',el('span',{className:'ap-row-name',text:name}),
            el('small',{text:t('ap.flow.owner')}));
        }
        if (!id.startsWith('S')) return task(route,name);
        const choices=b.sites.map(s=>task({...route,level:'s',site:s.id},
          displayName(s.name,'ap.site')+' · '+siteKind(s)+' · '+t('ap.bstate.'+(SITE_STATES.includes(s.state)?s.state:'other'))));
        return el('details',{className:'ap-flow-sites'},
          el('summary',{text:name+' · '+t('ap.flow.choose')}),
          choices.length ? choices : el('p',{text:t('ap.sitesNone')}));
      });
      steps.replaceChildren(...targets);
    }
    pick.addEventListener('change',()=>{ state.group=pick.value; render(); });
    summary.addEventListener('click',()=>{ state.open=!panel.open; });
    panel.addEventListener('toggle',()=>{
      if (!panel.isConnected) return;
      state.open=panel.open;
      if (panel.open) render();
    });
    body.append(pick,steps);
    panel.append(summary,body);
    if (state.open) render();
    return panel;
  }
  // Center H-21.38 (3) and (5): what the business has, owes and has ordered, and the way to work, step by step.
  // Every number, state and turn is the server's; the page adds nothing up and guesses nobody's right.
  const homeReady = catalog => opState(catalog,'business_home')==='LIVE' && catalog.ops.business_home.kind==='read';
  const STEP_PAGES={price_rule:['B12','method_definitions'],opening:['B12'],order:['B17','purchase_orders'],receipt:['B18'],bill:['B19'],
    payment:['B41','supplier_payment_desk'],books:['B42'],
    // The rest of the way through a day (H-21.39). The last word is the page of the shop, where the server names one.
    expense:['B41','operating_expenses','S13'],making:['PB2','work_orders'],transfer:['B23','stock_transfers','S08'],sale:['B31','commit_order','S12'],sale_back:['B31'],day_end:['B40',undefined,'S13']};
  const STEP_STATES=['DONE','YOURS','WAITING','LATER','HELD'];
  // A step a business need not take (it makes nothing, nobody brought goods back) keeps nobody waiting.
  const stepOver=x=>x.state==='DONE' || x.optional===true;
  function stepRoute(b,catalog,step) {
    const site=b.sites.find(x=>x.id===step.site_id)?.id;
    const page=(id,op,shop)=>{
      if (site && shop) id=shop;
      const row=MENU.find(x=>x.id===id), owner=id[0]==='O', inShop=id[0]==='S';
      return {level:owner?'o':inShop?'s':'b',business:owner?undefined:b.id,site:inShop?site:undefined,hub:row.group.toUpperCase(),screen:id,
        tenant:owner && op?b.workspace.tenant_id:undefined,op:op && opState(catalog,op)==='LIVE'?op:undefined};
    };
    // A list of opening stock is written by hand. The page for a prepared file stays in the menu.
    const wanted=step.op==='stage_opening_r1' && opState(catalog,'opening_sheet')==='LIVE' ? 'opening_sheet' : step.op;
    const op=step.state==='YOURS' && !step.give && typeof wanted==='string' && opState(catalog,wanted)==='LIVE' ? wanted : null;
    if (!op) return page(...STEP_PAGES[step.key]);
    if (['reviews','review_approve'].includes(op)) return page('O06');
    // Money for a sale, or back to the customer, opens at that very sale.
    const sale=UUID.test(step.order_id ?? '') ? step.order_id : undefined;
    if (sale && deskOps[op]==='voucher' && opState(catalog,'sale')==='LIVE') return {...page('B31','sale'),record:sale};
    const own=deskMenu[deskOps[op]] ?? [], id=(site && own.find(x=>x[0]==='S')) ?? own.find(x=>x[0]==='B' || x[0]==='P') ??
      ['B','O'].map(level=>MENU.find(row=>row.id[0]===level && taskOps(catalog,row).includes(op))?.id).find(Boolean);
    return id ? {...page(id,op),record:deskOps[op]==='money' ? sale : undefined} : page(...STEP_PAGES[step.key]);
  }
  const homeShape=(body,b)=>body?.business_id===b.id && publicationInstant(body.as_of)!==null && Array.isArray(body.steps) &&
    body.steps.every(x=>Object.hasOwn(STEP_PAGES,x?.key) && STEP_STATES.includes(x.state)) &&
    (body.figures===null || ['stock','owed'].every(k=>Array.isArray(body.figures?.[k])) && Array.isArray(body.figures.orders?.amounts));
  function homePart(b) {
    const ws=b.workspace, catalog=data.catalogs.get(ws.tenant_id), current=data;
    if (!homeReady(catalog)) return null;
    const homes=data.homes ??= new Map(), box=el('div',{className:'ap-home'});
    const money=rows=>rows.map(x=>amountText(x[0],x[1],profile==='BN')).filter(Boolean).join(' + ');
    function tile(name,value,notes,to) {
      const body=[el('span',{className:'ap-kpi-label',text:t('ap.home.'+name)}),value && el('span',{className:'ap-home-n',text:value}),
        ...notes.filter(Boolean).map(text=>el('span',{className:'ap-kpi-note',text}))];
      return to ? link(to,'ap-kpi',body) : el('div',{className:'ap-kpi'},body);
    }
    const page=(id,op)=>({level:'b',business:b.id,hub:MENU.find(x=>x.id===id).group.toUpperCase(),screen:id,op:op && opState(catalog,op)==='LIVE'?op:undefined});
    function figures(home) {
      const {stock,owed,orders}=home.figures;
      const ahead=owed.filter(x=>/[1-9]/.test(x.paid_ahead ?? ''));
      const bills=owed.reduce((n,x)=>n+(Number.isSafeInteger(x.bills)?x.bills:0),0);
      return el('div',{className:'ap-kpis'},
        tile('stock',money(stock.map(x=>[x.value,x.currency])),[!stock.length && t('ap.home.stockNone')],page('B22')),
        tile('owed',money(owed.map(x=>[x.owed,x.currency])),[!owed.length && t('ap.home.owedNone'),bills>0 && t('ap.home.bills',{n:bills}),
          ahead.length>0 && t('ap.home.ahead',{amount:money(ahead.map(x=>[x.paid_ahead,x.currency]))})],page('B41','supplier_payment_desk')),
        tile('orders',orders.open>0 ? num(orders.open) : '',[!orders.open && t('ap.home.ordersNone'),orders.open>0 && money(orders.amounts.map(x=>[x.total,x.currency])),
          orders.part_received>0 && t('ap.home.part',{n:orders.part_received}),
          home.entity_businesses>1 && t('ap.home.entity',{name:displayName(home.entity_label)})],page('B17','purchase_orders')),
        opState(catalog,'sales')==='LIVE' ? tile('sales','',[t('ap.home.salesOpen')],page('B31')) : tile('sales','',[t('ap.empty')]));
    }
    function path(home) {
      const next=home.steps.find(x=>x.state==='YOURS' && x.optional!==true);
      const name=key=>t('ap.home.step.'+key);
      const list=el('ol',{className:'ap-path'},home.steps.map((step,i)=>{
        const who=(Array.isArray(step.waits_on)?step.waits_on:[]).map(x=>label('ap.home.who.'+x,'')).filter(Boolean).join(', ');
        const alone=step.state==='WAITING' && step.task==='START' && !who;
        const text=alone ? t('ap.home.startsSelf') : step.state==='WAITING' ? t(who ? 'ap.home.WAITING' : 'ap.home.waits',who ? {who} : undefined)
          : step.state==='LATER' && Object.hasOwn(STEP_PAGES,step.after ?? '') ? t('ap.home.LATER',{step:name(step.after)}) : t('ap.home.state.'+step.state);
        const starts=step.starts_at ? t('ap.home.starts',{date:formatAsOf(new Date(step.starts_at),prof(),'numeric')}) : '';
        const role=step.task==='SWITCH_ON' && step.role_key ? label('ap.role.'+step.role_key,'') : '';
        const job=!step.task || alone || !['YOURS','WAITING'].includes(step.state) ? '' : role ? t('ap.home.role',{role})
          : (step.task==='SWITCH_ON' && label('ap.home.switch.'+step.op,'')) || label('ap.home.task.'+step.task,'');
        const free=step.optional===true && step.state!=='DONE' ? t('ap.home.optional') : '';
        const why=step.reason ? label('ap.home.why.'+step.reason,label('ws.hold.'+step.reason,label('ws.reason.'+step.reason,''))) : '';
        // Valuation rights require an individual confirmation and fresh Home after each grant.
        const give=step.give, rights=give && Array.isArray(give.rights) ? give.rights : [], first=rights[0];
        const valuation=rights.some(x=>isMethodRight(x?.action_key)) || step.key==='price_rule' || step.then==='record_release_evidence';
        const guide=valuation && step.key==='price_rule' && opState(catalog,'record_release_evidence')==='LIVE' &&
          catalog.ops.record_release_evidence.action==='RecordEvidence' && valuationTarget(ws,b.id,home);
        const grant=(!valuation || guide) && give?.to_id && first && ['grant_authority_below_root','grant_authority'].find(op=>(op==='grant_authority')===(first.place_kind==='TENANT') && opState(catalog,op)==='LIVE');
        const toWhom=give && label('ap.home.who.'+give.to,t('ap.home.who.MEMBER')), main='ap-button'+(step===next?' ap-buy-send':'');
        const whole=!valuation && grant && ['grant_authority_below_root','grant_authority'].every(op=>opState(catalog,op)==='LIVE') ? jobFor(rights,give.to) : null;
        // No one job holds them all: the rights the server named are given together, just those.
        const together=!valuation && grant && !whole && rights.length>1 && ['grant_authority_below_root','grant_authority'].every(op=>opState(catalog,op)==='LIVE');
        const all=list=>openJob(ws,b,{id:give.to_id,name:toWhom,title:name(step.key),rights:list.map(x=>({action_key:x.action_key,kind:x.place_kind,place_id:x.place_id,place_label:x.place_label}))});
        return el('li',{'data-state':step.state,'aria-current':step===next?'step':null},
          link(stepRoute(b,catalog,step),'ap-row',el('span',{className:'ap-path-n','aria-hidden':'true',text:step.state==='DONE'?'✓':num(i+1)}),
            el('span',{className:'ap-row-name'},name(step.key),el('small',{text:[free,free && step.state==='YOURS' ? '' : text,job,why,starts].filter(Boolean).join(' · ')}))),
          step.state==='YOURS' && !give ? link(stepRoute(b,catalog,step),main,t('ap.home.do')) : null,
          give ? el('p',{className:'ap-note',text:give.to_id ? [t('ap.home.give',{who:toWhom}),
            rights.length>1 && !whole && !together && t('ap.home.giveMany',{n:rights.length})].filter(Boolean).join(' · ') : t('ap.home.needPerson')}) : null,
          give && valuation && !grant ? el('p',{className:'ap-note',text:t('ap.mstate.VERIFICATION_FAILED')}) : null,
          whole ? el('button',{type:'button',className:main,text:t('ap.home.giveJob',{job:t('ap.job.'+whole)}),onclick:()=>openJob(ws,b,{id:give.to_id,kind:whole,site:rights.find(x=>x.place_kind==='SITE')?.place_id})}) : null,
          together ? el('button',{type:'button',className:main,text:t('ap.home.giveAll',{n:rights.length}),onclick:()=>all(rights)}) : null,
          grant ? el('button',{type:'button',className:whole || together ? 'ap-button' : main,text:t('ap.home.giveOpen'),onclick:()=>openGrant(ws,b,grant,{id:give.to_id,name:toWhom},first,home.as_of,guide,together && {n:rights.length-1,go:()=>all(rights.slice(1))})}) : null);
      }));
      const all=home.steps.every(stepOver);
      return el('details',{className:'ap-path-box',open:!all},el('summary',{className:'ap-h',text:t(all?'ap.home.allDone':'ap.home.path')}),list);
    }
    function render() {
      const home=homes.get(b.id);
      if (!home || home.loading) { box.replaceChildren(el('p',{role:'status',text:t('ap.loading')})); return; }
      if (home.failed!==undefined) { box.replaceChildren(failNote(home,true,'business_home')); return; }
      const parts=[home.steps.length ? path(home) : null,home.figures ? figures(home) : null].filter(Boolean);
      // With nothing left to do the money comes first; so it does above the long way of a whole day, where nobody would scroll down to it.
      if (home.steps.length>7 || home.steps.every(stepOver)) parts.reverse();
      box.replaceChildren(...parts);
    }
    const fetched=()=>read(ws,'business_home',{business_id:b.id});
    // What starts by itself in a few minutes is read again at its moment, counted by the server's clock. Another page forgets the home, so only an open one gets here.
    (data.homeViews ??= new Map()).set(b.id,render);
    function comeBack(home) {
      const left=Math.min(...(home.steps ?? []).filter(x=>x.state==='WAITING' && x.task==='START').map(x=>Date.parse(x.starts_at)-Date.parse(home.as_of)));
      if (!(left<=600000)) return;
      setTimeout(()=>{
        const mine=()=>current===data && data.homes===homes && homes.get(b.id)===home;
        if (!mine()) return;
        fetched().then(body=>{
          if (!mine() || !homeShape(body,b)) return;
          homes.set(b.id,body);
          data.homeViews.get(b.id)();
          comeBack(body);
        },()=>{});
      },Math.max(left+1500,5000));
    }
    if (!homes.has(b.id)) {
      homes.set(b.id,{loading:true});
      fetched().then(body=>homes.set(b.id,homeShape(body,b) ? body : {failed:200,code:'shape'}),
        e=>homes.set(b.id,failureOf(e))).then(()=>{
        if (current!==data || data.homes!==homes) return;
        comeBack(homes.get(b.id));
        if (box.isConnected) render(); else draw();
      });
    }
    render();
    return box;
  }
  // All the rights of one job at once: person, job and shop are filled in, and every right is read out before anything is given.
  function openJob(ws,b,{id,...job}) {
    const row=MENU.find(x=>x.id==='O08');
    const to={level:'o',hub:row.group.toUpperCase(),screen:row.id,tenant:ws.tenant_id,op:'grant_authority_below_root'};
    const key=actionKey(ws,to);
    if (data.actions.get(key)?.attempt?.busy || data.actions.get(key)?.attempt?.job?.busy) return;
    data.actions.set(key,{prefill:{job:{who:id,...job,business:b.id,fresh:true}}});
    go(to);
  }
  // The right named by the server is filled in; the person looks it over and sends it.
  function openGrant(ws,b,op,person,right,asOf,guide,rest) {
    // One year from the server's day; the form reads this field by the clock of Dhaka.
    const end=new Date(Date.parse(asOf)+365*864e5);
    const until=new Date(+end+6*36e5).toISOString().slice(0,16);
    const row=MENU.find(x=>x.id==='O08');
    const to={level:'o',hub:row.group.toUpperCase(),screen:row.id,tenant:ws.tenant_id,op};
    const key=[ws.tenant_id,ws.scope_id,routeHash(to)].join('/');
    if (data.actions.get(key)?.attempt?.busy || data.actions.get(key)?.attempt?.job?.busy) return;
    data.actions.set(key,{guide,asOf,prefill:{home:guide ? null : {business:b.id,rest,person:person.id,right},now:true,who:person,values:{subject_id:person.id,action_key:right.action_key,
      place_id:right.place_id,valid_to:until,effect:'ALLOW',delegable:'no'}}});
    go(to);
  }
  // The board links to existing lists, never to a command or another scope.
  function browseBusiness(b) {
    const home={level:'b',business:b.id};
    const catalog=data.catalogs.get(b.workspace.tenant_id);
    const entries=[];
    for (const row of menuFor('b',b.type)) {
      if (row.id!=='B06' && row.id!=='B22') continue;
      const op=APP_REPORTS[row.id] ?? row.ops[0];
      if (catalog?.ops?.[op]?.kind!=='read' || opState(catalog,op)!=='LIVE') continue;
      const target={...home,hub:row.group.toUpperCase(),screen:row.id};
      entries.push(link(target,'ap-button',icon(row.id==='B06'?'items':'stock'),t('ap.screen.'+row.id)));
    }
    return entries.length ? el('nav',{className:'ap-launch','aria-label':t('ap.ds.tasks')},entries) : null;
  }
  function businessTrail(b) {
    return el('span',{className:'ap-place-name'},
      link({level:'b',business:b.id},'ap-button',icon('business'),
        el('span',{text:displayName(b.name,'ap.screen.B01')})));
  }
  function businessBoard(r, b) {
    const workflow=profileWorkflow(b);
    const home=homePart(b);
    const counts = siteCounts(b), places = b.sites.some(s => s.locations===null) ? null : b.sites.reduce((a, s) => a + s.locations, 0);
    return [appBar(r, displayName(b.name,'ap.screen.B01'), { level: 'o' }),
      el('div',{className:'ap-overview'},
        el('p',{className:'ap-lead'},bchip(b.state),' ',el('span',{text:typeText(b)}),b.type ? info(b.type) : null),
        link({level:'b',business:b.id,view:'sites'},'ap-button ap-sites',t('ap.sites'))),
      b.entity ? el('p', { className: 'ap-lead', text: t('ap.entity', { name: displayName(b.entity) }) }) : null,
      b.since ? el('p', { className: 'ap-lead', text: t('ap.since', { date: formatDay(b.since, prof()) }) }) : null,
      browseBusiness(b), home,
      ...[boardReport(b.workspace,'business_board',{business_id:b.id},['sites','active_sites','locations'],
        null,{level:'b',business:b.id,view:'sites'},home ? null : undefined) ?? [asOfRow(),
      el('div', { className: 'ap-kpis' },
        kpi('ap.kpi.sites', { kind: counts.total ? 'count' : 'none', n: counts.total }, { to: { level: 'b', business: b.id, view: 'sites' }, noneKey: 'ap.fig.none.sites', sub: stateLine(counts) }),
        places===null ? null : kpi('ap.kpi.locations', { kind: places ? 'count' : 'none', n: places }, { to: { ...r, view: 'sites' }, noneKey: 'ap.fig.none.places' }),
        home ? null : kpi('ap.kpi.money', { kind: 'off' }, { offKey: 'ap.fig.moneyOff', ref: 'api.ui_business_board' }))]].flat(),
      workflow,
      el('h3', { className: 'ap-h', text: t('ap.hub.BUSINESS') }), directory(r, b, workflow)];
  }
  function sitesPage(r, b) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const page = [el('nav', { className: 'ap-crumbs' },
      el('a', { className: 'ap-tab', 'data-tab': 'business', href: '#/b/' + b.id, text: displayName(b.name,'ap.screen.B01') }),
      el('a', { className: 'ap-tab', 'data-tab': 'sites', 'aria-current': 'page', href: routeHash(r), text: t('ap.sites') })),
      appBar(r, t('ap.sites'), { level: 'b', business: b.id }), el('p', { className: 'ap-lead', text: displayName(b.name,'ap.screen.B01') }), asOfRow()];
    if (!b.sites.length) page.push(el('p', { className: 'ap-note', text: t('ap.sitesNone') }));
    for (const st of [...SITE_STATES, 'other']) {
      const group = b.sites.filter(s => (SITE_STATES.includes(s.state) ? s.state : 'other') === st);
      if (!group.length) continue;
      page.push(el('section', { className: 'ap-group' }, el('h3', { className: 'ap-h', text: t('ap.bstate.' + st) + ' · ' + num(group.length) }),
        el('ul', { className: 'ap-cards' }, group.map(s => el('li', {}, link({ level: 's', business: b.id, site: s.id }, 'ap-card',
          el('span', { className: 'ap-card-name', text: displayName(s.name,'ap.site') }),
          el('span',{className:'ap-card-note',text:siteKind(s)}),
          el('span', { className: 'ap-card-meta' }, bchip(s.state), s.locations===null ? null : el('span', { text: s.locations ? t('ap.count.places', { n: s.locations }) : t('ap.fig.none.places') })),
          s.since ? el('span', { className: 'ap-card-note', text: t('ap.since', { date: formatDay(s.since, prof()) }) }) : null))))));
    }
    const tasks = taskRows(catalog, { level: 'b', business: b.id }, ['create_site']);
    if (tasks) page.push(el('h3', { className: 'ap-h', text: t('ap.siteTasks') }), tasks);
    return page;
  }
  function siteBoard(r, b, s) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const ref = [s.kind, s.code].filter(Boolean).join(' · ');
    const ops = s.state === 'ACTIVE' ? ['pause_site', 'close_site', 'configure_location'] : s.state === 'PAUSED' ? ['resume_site', 'close_site'] : [];
    const tasks = taskRows(catalog, { level: 's', business: b.id, site: s.id }, ops);
    return [appBar(r, displayName(s.name,'ap.site'), { level: 'b', business: b.id, view: 'sites' }),
      el('p', { className: 'ap-lead' }, el('span', { text: displayName(b.name,'ap.screen.B01') + ' · ' + t('ap.site') }), ' ', bchip(s.state), ref ? info(ref) : null),
      s.since ? el('p', { className: 'ap-lead', text: t('ap.since', { date: formatDay(s.since, prof()) }) }) : null,
      ...[boardReport(b.workspace,'site_board',{business_id:b.id,site_id:s.id},['locations'],
        null,{...r,hub:'SETUP',screen:'S03',op:'hierarchy'}) ?? [asOfRow(),
      el('div', { className: 'ap-kpis' },
        kpi('ap.kpi.today', { kind: 'off' }, { offKey: 'ap.fig.moneyOff', ref: 'api.ui_site_board' }),
        s.locations===null ? null : kpi('ap.kpi.places', { kind: s.locations ? 'count' : 'none', n: s.locations }, { to: { ...r, hub: 'SETUP', screen: 'S03', op: 'hierarchy' }, noneKey: 'ap.fig.none.places' }))]].flat(),
      tasks ? el('h3', { className: 'ap-h', text: t('ap.siteTasks') }) : null, tasks,
      el('h3', { className: 'ap-h', text: t('ap.menu') }), directory(r, b)];
  }
  function hubPage(r, b, place) {
    const catalog = data.catalogs.get(b.workspace.tenant_id);
    const groups = hubOps(catalog, r.hub);
    const back = { level: r.site ? 's' : 'b', business: b.id, site: r.site };
    const page = [appBar(r, t('ap.hub.' + r.hub), back), el('p', { className: 'ap-lead', text: place })];
    if (!groups.length) return [...page, el('p', { className: 'ap-note' }, chip('DESIGN'), ' ', t('ap.hubEmpty'))];
    for (const g of groups) page.push(el('section', { className: 'ap-group' }, el('h3', { className: 'ap-h', text: label('ws.screen.' + g.screen, t('ap.task')) }),
      ...taskList('hub '+g.screen, g.ops.map(op => [opState(catalog,op), el('li', {}, link({ ...r, op }, 'ap-row',
        el('span', { className: 'ap-row-name', text: opLabel(op) }), chip(opState(catalog, op))))]))));
    return page;
  }
  async function workplaceRows(ws,catalog) {
    const part = await readPart(ws,'work_context');
    const keys = catalog.screens?.workplace?.authority;
    if (!part.rows || !keys?.length || opState(catalog,'my_authority')!=='LIVE') return part;
    try {
      const answer = await read(ws,'my_authority',{actions:keys});
      const facts = answer?.rows;
      if (Array.isArray(facts) && facts.length===keys.length &&
          keys.every(key=>facts.filter(f=>f.action_key===key && typeof f.allowed==='boolean').length===1))
        return {...part,allowed:facts.filter(f=>f.allowed).length};
    } catch { /* A failed authority read does not establish zero access. */ }
    return part;
  }
  // A name this app made says what kind of device it is. A name a person typed stays as typed.
  const deviceName = row => {
    const kind=deviceNameKind(row.device_key);
    return kind ? t('ap.device.kind.'+kind.replace('-','_')) : publicName(row.device_key)?.replaceAll('-',' ') || t('ws.field.device_key');
  };
  // Center H-21.38 (2): nobody can know a fingerprint. One button adds the device in hand; the page makes the rest.
  function deviceCard(ws,catalog,part,self) {
    const id=[ws.tenant_id,self.principal_id].join('/'), kept=data.handsets ??= new Map(), current=data;
    if (!kept.has(id)) kept.set(id,{});
    const state=kept.get(id);
    const kind=deviceKind(), size=/phone$/.test(kind) ? 'phone' : /tablet$|ipad$/.test(kind) ? 'tablet' : /computer$/.test(kind) ? 'computer' : 'device';
    const card=el('article',{className:'ap-card ap-this-device'});
    const known=()=>state.saved && part.rows.find(x=>x.kind==='DEVICE' && x.principal_id===self.principal_id &&
      x.device_key===state.saved.device_key && x.fingerprint_prefix && state.saved.fingerprint.startsWith(x.fingerprint_prefix));
    const until=value=>t('ap.device.until',{date:formatDay(value,prof())});
    const end=()=>new Date(part.serverNow()+365*864e5).toISOString();
    async function add() {
      if (state.busy || options.offline?.()) return;
      state.busy=true; state.refused=null; render();
      let reply;
      try {
        // A second press after no answer sends the same request again, never a second device.
        const row=known();
        if (row) state.input=null;
        if (!state.input) {
          if (!state.saved || row) state.saved=await makeDevice(id);
          state.input={principal_id:self.principal_id,device_key:state.saved.device_key,
            public_key_fingerprint:state.saved.fingerprint,valid_from:new Date(part.serverNow()).toISOString(),valid_to:end()};
        }
        const attempt={};
        reply=await sendAttempt(attempt,(op,body)=>current===data ? session.post(op,body) : null,'enroll_device',ws,state.input,attempts);
        if (attempt.done) {
          state.input=null; state.busy=false;
          if (current===data) { data.dirty=true; data.lists.clear(); draw(); }
          return;
        }
        if (reply?.status>=400 && reply.status<500) state.input=null;
        state.refused=reply?.status===403 ? t('ap.denied') : label('ws.reason.'+reply?.body?.reason,label('ws.err.'+reply?.body?.code,t('ws.err.unavailable')));
      } catch { state.refused=t('ap.device.noKeys'); }
      state.busy=false;
      render();
    }
    function render() {
      const row=known(), live=row?.state==='ACTIVE' && !(Date.parse(row.valid_to)<=part.serverNow?.());
      const head=el('strong',{className:'ap-row-name',text:t('ap.device.kind.'+kind.replace('-','_'))});
      const refused=state.refused ? el('p',{className:'ap-note',role:'alert',text:state.refused}) : null;
      const body=!deviceKeysWork() || state.broken || !part.serverNow ? [el('p',{className:'ap-note',text:t('ap.device.noKeys')})]
        : state.saved===undefined ? [el('p',{role:'status',text:t('ap.loading')})]
        : live ? [el('p',{className:'ap-device-have',role:'status',text:t('ap.device.have.'+size)}),el('small',{text:until(row.valid_to)}),info([row.device_key,row.id,state.saved.fingerprint].join(' · '))]
        : opState(catalog,'enroll_device')!=='LIVE' ? [el('p',{className:'ap-note',text:t('ap.denied')})]
        : [el('p',{text:t('ap.device.how')}),el('small',{text:until(end())}),
          el('button',{type:'button',className:'ap-button ap-buy-send',disabled:!!state.busy || !!options.offline?.(),text:t(state.busy ? 'ap.device.adding' : 'ap.device.add.'+size),onclick:add})];
      card.replaceChildren(...[head,...body,refused].filter(Boolean));
    }
    if (state.saved===undefined && !state.looking && deviceKeysWork()) {
      state.looking=true;
      savedDevice(id).then(x=>{ state.saved=x ?? null; },()=>{ state.broken=true; }).finally(()=>{ if (card.isConnected) render(); else if (current===data) draw(); });
    }
    render();
    return card;
  }
  function recordPage(r, ws, place, inline = false) {
    const catalog = data.catalogs.get(ws.tenant_id);
    const fromModule = MENU.some(row => row.id === r.screen && row.ops[0] === r.op && row.id[0] === r.level.toUpperCase());
    const back = r.record && !fromModule ? { ...r, record: undefined } : { ...r, record:undefined, op: undefined, tenant: undefined };
    const page = inline ? [] : [appBar(r, opLabel(r.op), back), el('p', { className: 'ap-lead', text: place })];
    if ((!LIST_READS.has(r.op) && r.op !== 'my_authority') || catalog?.ops?.[r.op]?.kind !== 'read' || opState(catalog, r.op) !== 'LIVE')
      return [...page, el('p', { className: 'ap-note', text: t('ap.fig.off') })];
    const key = [ws.tenant_id, ws.scope_id, r.op].join('/');
    const cache = data.lists;
    const part = cache.get(key);
    const digits = text => profile === 'BN' ? text.replace(/\d/g, n => '০১২৩৪৫৬৭৮৯'[n]) : text;
    const receipts = new Map();
    const fallback = el('div',{className:'ap-receipts'});
    if (r.op==='duplicates') {
      for (const [id,saved] of resolutions) {
        if (!id.startsWith(key+'/')) continue;
        if (saved.closed) {
          const decided=part?.rows?.some(row=>row.id===saved.dedup_case_id && row.state==='RESOLVED');
          receipts.set(saved.dedup_case_id,el('p',{role:'alert',text:t('ws.reason.dedup_case_not_open')+
            (decided?'':' · '+t('ws.value.UNKNOWN'))}));
          continue;
        }
        receipts.set(saved.dedup_case_id,el('section',{className:'ap-resolution',role:'status','data-form':'resolve_duplicate:'+saved.dedup_case_id},
              el('strong',{text:t('ws.value.COMMITTED')}),
              el('dl',{className:'ap-details'},['version','audit_seq'].map(k=>el('div',{},
                el('dt',{text:t('ws.field.'+k)}),el('dd',{text:digits(String(saved[k]))})))),
              info(['dedup_case_id','receipt_id'].map(k=>t('ws.field.'+k)+' · '+saved[k]).join(' · '))));
      }
      fallback.append(...receipts.values());
      page.push(fallback);
    }
    if (!part) {
      const signal=routeReads.signal;
      let serverNow;
      cache.set(key, { loading: true, signal });
      void (r.op === 'my_authority' ? authorityRows(ws,catalog) : r.op==='work_context' ? workplaceRows(ws,catalog) : readPart(ws, r.op,r.op!=='devices' ? undefined : date=>{
        const at=Date.parse(date), received=performance.now();
        if (Number.isFinite(at)) serverNow=()=>at+performance.now()-received;
      },signal)).then(answer => {
        if (signal.aborted || data?.lists !== cache || cache.get(key)?.signal!==signal) return;
        cache.set(key, { ...answer, serverNow, at: new Date() });
        const current = parseRoute(location.hash);
        // B10 and B11 (and B06/B07) share a pending read across navigation.
        // The device in hand is added on the list of devices itself, so both addresses open that list.
        const activeRead = current.op === 'enroll_device' ? 'devices' : current.op ?? MENU.find(row => row.id === current.screen)?.ops[0];
        if (activeRead === r.op) draw();
      });
    }
    const committed = bookReceipts.get(key);
    if (committed && (!r.record || r.record===committed.id || r.record===committed.approval) && synthetic(data.markers.get(ws.tenant_id),ws)) {
      page.push(el('section',{role:'status',className:'ap-card ap-book-receipt','data-form':committed.op+':'+committed.id},
        el('strong',{text:opLabel(committed.op)+' · '+t('ws.value.COMMITTED')}),
        committed.status ? el('p',{text:label('ws.value.'+committed.status,t('ws.value.UNKNOWN'))}) : null,
        info([committed.approval,committed.id,committed.receipt].filter(Boolean).join(' · '))));
    }
    if (!part || part.loading) return [...page, el('p', { role: 'status', text: t('ap.loading') })];
    if (['treasury','b04_books'].includes(r.op)) page.push(el('p',{className:'ap-note',role:'note'},
      el('strong',{text:t('ws.provisionalMark')}),' ',t('ws.provisional')));
    if (part.failed !== undefined) return [...page, failNote(part, true, r.op)];
    if (r.business && r.op !== 'hierarchy') page.push(el('p', { className: 'ap-note', text: t('ap.sharedList') }));
    page.push(asOfRow(part.at));
    const rows = listRows(part.rows, r);
    const recent = decisions.get(key);
    if (recent && (!r.record || r.record===recent.request.id) && synthetic(data.markers.get(ws.tenant_id),ws)) page.push(decisionReceipt(recent));
    const limited = possiblyLimited(r.op, r.op==='hierarchy' ? rows : part.rows, r);
    const empty = limited ? 'ap.fig.cappedUnknown' : 'ap.empty';
    if (limited && !r.record) page.push(el('p', { className: 'ap-note ap-bound', text: t('ap.list.bound') }));
    if (r.op==='profile') rows.sort((a,b)=>Number(b.kind==='PLAN')-Number(a.kind==='PLAN'));
    if (r.op==='devices') rows.sort((a,b)=>Number(b.kind==='SELF')-Number(a.kind==='SELF'));
    const safe = v => publicName(v);
    const equation = rule => {
      const from = unitName(rule.from_unit), to = unitName(rule.to_unit);
      if (!from || !to || ![rule.denominator, rule.numerator].every(n => typeof n === 'string' && /^\d+(\.\d+)?$/.test(n))) return null;
      return digits(rule.denominator)+' '+from+' = '+digits(rule.numerator)+' '+to;
    };
    const unitCodes = row => row.kind === 'UNIT' ? [row.code] : [row.from_unit,row.to_unit];
    const factList = facts => el('ul',{className:'ap-facts'},(Array.isArray(facts) ? facts : []).flatMap(f=>{
      if (!f || f.sensitive || f.kind==='REFERENCE') return [];
      const title = label('ws.formLabel.'+f.label_key,label('ws.factKind.'+f.kind,t('ap.task')));
      const value = f.kind==='BOOLEAN' ? (f.value==='true' ? t('ws.yes') : f.value==='false' ? t('ws.no') : null)
        : f.kind==='DATETIME' && Number.isFinite(Date.parse(f.value)) ? formatAsOf(new Date(f.value),prof(),'numeric')
        : f.kind==='DATE' ? formatDay(f.value,prof()) : safe(f.value);
      if (!value && typeof f.value==='string' && f.value.length)
        return [el('li',{},title+' · ',info(f.value,true))];
      return [el('li',{text:title+': '+(value || t('ap.empty'))})];
    }));
    const title = row => {
      if (r.op === 'profile' && row.kind==='PLAN') {
        const business = part.rows.find(x=>x.kind==='BUSINESS' && x.id===row.business_id);
        return safe(business?.label) || t('ap.profilePlan');
      }
      if (r.op === 'configuration') return [label('ws.value.entity_kind.'+row.entity_kind,t('ws.configAttribute')),
        row.version != null && Number.isSafeInteger(Number(row.version)) ? t('ws.field.version')+' '+num(Number(row.version)) : null].filter(Boolean).join(' · ');
      if (r.op==='duplicates') return [safe(row.first_origin),safe(row.second_origin)].filter(Boolean).join(' / ') || opLabel(r.op);
      if (r.op==='forms') return row.kind==='FORM' ? paperName(row) : safe(row.origin_id) || t('ws.captureList');
      // Opening lists have no name of their own. The day they are for and their size tell them apart.
      if (r.op==='openings' && row.kind==='BATCH') return [t('ws.value.BATCH'),dayOf(row.as_of),
        Number.isSafeInteger(row.row_count) ? t('ap.desk.rows',{n:num(row.row_count)}) : '',
        // No total means that it is not for this person, or that a row has no proper value. It is never shown as zero.
        row.total && row.currency ? amountText(row.total,row.currency,profile==='BN') : ''].filter(Boolean).join(' · ');
      if (r.op==='work_context') return (row.scope_kind!=='LOCATION' && safe(row.label?.split(' · ')[0])) ||
        label('ws.value.'+row.scope_kind,t('ws.places'));
      if (r.op==='devices') return row.kind==='SELF' ? t('ws.deviceSelf') : deviceName(row);
      if (r.op==='roles' && row.reviewer_role) return label('ap.role.'+row.reviewer_role,t('ws.field.reviewer_role'));
      if (r.op === 'resource') return label('ws.value.'+row.resource_mode,t('ws.value.UNKNOWN'));
      if (r.op === 'support') return row.kind === 'CONSENT' ? t('ws.consents') : opLabel(r.op);
      if (r.op === 'units') {
        if (row.kind === 'UNIT') return unitName(row.code) || opLabel(r.op);
        if (row.item_id === null) return t('ap.sharedRule');
        return safe(row.item_label) || t('ap.itemRule');
      }
      const action = Object.keys(catalog.ops).find(op => row.action_key && catalog.ops[op]?.action === row.action_key);
      if (r.op==='b04_books') {
        if (row.kind==='APPROVAL') return label('ws.moneyStep.'+row.action_key,t('ws.approvals'));
        if (row.kind==='PERIOD') return safe(row.label?.split(' · ')[0]) || opLabel(r.op);
        if (row.kind==='ACCOUNT') return label('ws.value.'+row.account_kind,t('ws.moneyStep.PublishChartOfAccounts'));
        if (['CHART','PLAN'].includes(row.kind)) return t('ws.moneyStep.PublishChartOfAccounts');
      }
      if (r.op==='treasury') {
        if (row.kind==='BUDGET') {
          const [company,period] = (row.label ?? '').split(' · ');
          const dates = period?.split(' – ').filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).map(d=>formatDay(d,prof()));
          return [safe(company),dates?.join(' – '),safe(row.purpose_key?.replace(/[._]/g,' '))]
            .filter(Boolean).join(' · ') || t('ws.moneyStep.PublishBudget');
        }
        if (row.kind==='COMMITMENT') return safe(row.label?.replace(/[._]/g,' ')) || t('ws.commitments');
        if (row.kind==='APPROVAL') return label('ws.moneyStep.'+row.action_key,t('ws.approvals'));
      }
      if (row.action_key && (r.op === 'my_authority' && action || ['ACTION','GRANT'].includes(row.kind))) return rightName(row.action_key,catalog);
      return safe(row.name) || safe(row.form_name) || safe(row.item_label) || safe(row.tenant_name)
        || nameOf(humanLabel(r.op, row)) || (action && opLabel(action)) || label('ws.value.' + row.kind, opLabel(r.op));
    };
    const details = row => {
      const pairs = [];
      const add = (field, value) => {
        if (value && lang.has('ws.field.' + field)) pairs.push(el('div', {}, el('dt', { text: t('ws.field.' + field) }), el('dd', { text: value })));
      };
      if (r.op === 'my_authority' && typeof row.allowed === 'boolean')
        pairs.push(el('p',{text:t(row.allowed ? 'ap.permitted' : 'ap.denied')}));
      for (const k of ['state','item_kind','party_kind','dimension','account_kind','resource_mode','effect','decision'])
        if (row[k]) add(k, label('ws.value.' + row[k], null));
      if (['reviews','my_requests'].includes(r.op) && row.valid_until)
        add('valid_until',formatAsOf(new Date(row.valid_until),prof(),'numeric'));
      if (r.op === 'profile' && row.kind==='PLAN') {
        const profileRow = part.rows.find(x=>x.kind==='PROFILE' && x.id===row.profile_version_id);
        if (profileRow?.label) add('profile_version_id',t('ap.btype.'+typeOf(profileRow.label)));
        if (row.result) add('result',label('ws.value.'+row.result,null));
        if (typeof row.previewed==='boolean') add('previewed',t(row.previewed?'ws.yes':'ws.no'));
        if (Array.isArray(row.reasons) && row.reasons.length) {
          const reasons = row.reasons.map(reason=>{
            const match = /^([a-z][a-z_]{2,60})(?::(.{1,160}))?$/.exec(reason);
            const key = match && 'ws.composeReason.'+match[1];
            if (!key || !lang.has(key)) return t('ap.reasonUnknown');
            // A suffix may be an internal pack or capability reference.
            return lang.has('ap.plan.'+match[1]) ? t('ap.plan.'+match[1]) : t(key);
          });
          add('reasons',[...new Set(reasons)].join(' '));
        }
      }
      if (r.op === 'configuration') {
        add('value_type',label('ws.value.value_type.'+row.value_type,t('ws.value.UNKNOWN')));
        if (typeof row.in_effect==='boolean') add('in_effect',t(row.in_effect?'ws.yes':'ws.no'));
        if (row.effective_state) add('effective_state',label('ws.value.'+row.effective_state,null));
        if (Array.isArray(row.allowed_values)) add('allowed_values',row.allowed_values.map(v=>safe(v)||t('ap.info')).join(', '));
        if (Number.isSafeInteger(row.precision)) add('precision',num(row.precision));
        if (row.valid_until) add('valid_until',formatDay(row.valid_until,prof()));
      }
      if (r.op === 'resource') {
        for (const k of ['optional_work','mandatory_work','export_work'])
          add(k,label('ws.value.'+row[k],t('ws.value.UNKNOWN')));
        add('stale',typeof row.stale==='boolean' ? t(row.stale ? 'ws.yes' : 'ws.no') : t('ws.value.UNKNOWN'));
        add('measured_at',row.measured_at ? formatAsOf(new Date(row.measured_at),prof(),'numeric') : t('ap.empty'));
        if (Number.isSafeInteger(row.mode_version)) add('mode_version',num(row.mode_version));
      }
      if (r.op === 'support') {
        for (const k of ['branch','suspension_mode','end_cause']) if (row[k]) add(k,label('ws.value.'+row[k],null));
        for (const k of ['created_at','expires_at','ended_at']) if (row[k]) add(k,formatAsOf(new Date(row[k]),prof(),'numeric'));
      }
      for (const k of ['created_at','valid_from','valid_to','effective_from','starts_on','ends_on','as_of','expires_at'])
        if (!['support','devices','treasury'].includes(r.op) && row[k]) add(k, digits(formatDay(row[k], prof())));
      if (r.op==='b04_books') {
        if (['ACCOUNT','APPROVAL','PLAN'].includes(row.kind)) {
          const company = part.rows.find(x=>x.kind==='ENTITY' && x.id===row.entity_id);
          add('entity_id',safe(company?.label) || t('ap.empty'));
        }
        for (const k of ['used','mine']) if (typeof row[k]==='boolean') add(k,t(row[k]?'ws.yes':'ws.no'));
        if (/^[A-Z]{3}$/.test(row.currency ?? '')) add('currency',row.currency);
        // api.ui_b04_books projects NULL into columns that don't apply to this kind.
        const count=row.kind==='CHART' ? 'accounts' : ['ENTITY','PLAN'].includes(row.kind) ||
          (row.kind==='APPROVAL' && row.action_key==='PublishChartOfAccounts') ? 'revision' : null;
        if (count) {
          const value=row[count];
          add(count,Number.isSafeInteger(value) && value>=0 ? num(value) :
            count==='revision' && typeof value==='string' && /^\d+$/.test(value) ? digits(value) : t('ws.value.UNKNOWN'));
        }
      }
      if (r.op==='treasury') {
        add('headroom',amountText(row.headroom,row.currency,profile==='BN'));
        if (row.version != null && Number.isSafeInteger(Number(row.version))) add('version',num(Number(row.version)));
        for (const k of ['used','mine','is_current']) if (typeof row[k]==='boolean') add(k,t(row[k]?'ws.yes':'ws.no'));
        for (const k of ['created_at','valid_from','valid_to','expires_at']) if (row[k]) add(k,formatAsOf(new Date(row[k]),prof(),'numeric'));
      }
      for (const k of ['amount','remaining','open_amount']) add(k, amountText(row[k], row.currency, profile === 'BN'));
      for (const k of ['row_count','revision','accounts','approvals','required'])
        if (r.op!=='b04_books' && Number.isSafeInteger(row[k])) add(k, num(row[k]));
      for (const k of ['base_unit','from_unit','to_unit']) add(k, unitName(row[k]));
      for (const k of ['item_label','form_name']) add(k, k==='form_name' && row[k] ? paperName(row) : safe(row[k]));
      for (const k of ['numerator','denominator']) {
        if (typeof row[k] === 'string' && /^\d+(\.\d+)?$/.test(row[k])) add(k, safe(row[k]));
      }
      if (r.op === 'units') {
        if (row.kind === 'UNIT' && Number.isSafeInteger(row.unit_precision)) add('unit_precision',num(row.unit_precision));
        if (row.kind === 'CONVERSION' && typeof row.in_effect === 'boolean') add('in_effect',t(row.in_effect ? 'ws.yes' : 'ws.no'));
      }
      if (r.op==='parties') {
        for (const field of ['roles','roles_later','roles_ended']) {
          if (!Array.isArray(row[field])) continue;
          const labels = row[field].map(role=>role==='customer' ? t('ap.screen.B10') :
            role==='supplier' ? t('ap.screen.B11') : safe(partyRoleName(role)) || t('ws.field.role_key'));
          if (labels.length) add(field,labels.join(' · '));
        }
        if (row.role_until) add('role_until',formatAsOf(new Date(row.role_until),prof(),'numeric'));
      }
      if (r.op==='duplicates') {
        add('reason',safe(row.reason));
        for (const field of ['first_at','second_at']) if (row[field]) add(field,formatAsOf(new Date(row[field]),prof(),'numeric'));
      }
      if (r.op==='my_requests') {
        if (row.version != null && Number.isSafeInteger(Number(row.version))) add('version',num(Number(row.version)));
        if (typeof row.window_passed==='boolean') add('window_passed',t(row.window_passed ? 'ws.yes' : 'ws.no'));
        for (const k of ['reason','decision_reason']) add(k,safe(row[k]));
      }
      if (r.op==='work_context') {
        add('scope_kind',label('ws.value.'+row.scope_kind,null));
        if (row.kind==='CURRENT' && Number.isSafeInteger(row.version)) add('version',num(row.version));
      }
      if (r.op==='devices' && row.kind==='DEVICE') {
        if (typeof row.own_device==='boolean') add('own_device',t(row.own_device ? 'ws.yes' : 'ws.no'));
        for (const k of ['created_at','valid_from','valid_to','revoked_at']) if (row[k]) add(k,formatAsOf(new Date(row[k]),prof(),'numeric'));
        add('reason',safe(row.reason));
        for (const k of ['queue_disposition','remote_wipe']) if (row[k]) add(k,label('ws.value.'+row[k],null));
      }
      if (r.op==='roles' && roleStatus(row)) add('in_effect',t(row.holds_role ? 'ws.yes' : 'ws.no'));
      if (numericBarcode(row)) add('code',digits(row.code));
      return el('dl', { className: 'ap-details' }, pairs);
    };
    if (r.record) {
      const row = rows.find(x => x.id === r.record);
      if (!row) return [...page, el('p', { text: t(limited ? 'ap.fig.cappedUnknown' : 'ap.err.notFound') })];
      page.push(el('article', { className: 'ap-card' }, el('h3', { text: title(row) }),
        r.op === 'units' && row.kind === 'CONVERSION' && equation(row)
          ? el('strong', { className:'ap-conversion', text:equation(row) }) : null, details(row),
        info([row.id, row.label, r.op === 'configuration' ? row.attribute_key : null,
          ...(r.op==='parties' ? partyReferences(row) : []),
          ...(r.op==='devices' ? [row.device_key,row.principal_id,row.fingerprint_prefix?.slice(0,12)] : []),
          ...(r.op==='roles' ? [row.reviewer_role,row.principal_id] : []),
          ...(r.op === 'profile' && row.kind === 'PLAN' ? [row.profile_version_id,...(Array.isArray(row.reasons)?row.reasons:[])] : [])
        ].filter(Boolean).join(' · '))));
      if (r.op==='parties' && r.screen==='B11' && activeSuppliers([row]).length && nameOf(row.name)) {
        // Demand has no supplier field. Pass the reference only to held
        // supplier pickers, never as qualification or authority to order.
        const demand=purchaseReady(catalog) ? requestOp : 'b04_record_purchase_request';
        if (opState(catalog,demand)) page.push(el('div',{className:'ap-card ap-supplier-demand'},
          el('p',{text:t('ap.buy.scope')}),
          link({...r,hub:'BUYING',screen:'B15',op:demand,record:undefined},'ap-row',
            el('span',{className:'ap-row-name',text:t('ap.screen.B15')}),
            demand===requestOp ? el('span',{text:t('ap.work.open')}) : chip('BUILT_HELD'))));
        const steps=[['B11','b04_approve_supplier_qualification'],['B16','b04_publish_rfq'],
          ['B16','b04_record_supplier_quote'],['B17','b04_authorize_purchase'],['B19','b04_match_supplier_invoice']];
        const links=steps.filter(([,op])=>opState(catalog,op)==='BUILT' || deskOps[op] && deskReady(catalog,op)).map(([screen,op])=>
          link({...r,hub:screen==='B11'?'PARTIES':'BUYING',screen,op},'ap-row ap-supplier-step',
            el('span',{className:'ap-row-name',text:opLabel(op)}),opState(catalog,op)==='BUILT' ? chip('BUILT') : el('span',{text:t('ap.work.open')})));
        if (links.length) page.push(el('div',{className:'ap-cards'},links));
      }
      if (r.op === 'units' && row.kind === 'UNIT') {
        const related = rows.filter(rule => rule.kind === 'CONVERSION' && UUID.test(rule.id) &&
          (rule.from_uom_id === row.id || rule.to_uom_id === row.id));
        if (limited) page.push(el('p',{className:'ap-note ap-bound',text:t('ap.list.bound')}));
        if (related.length) page.push(el('ul',{className:'ap-rows ap-unit-rules'},related.map(rule =>
          el('li',{},link({...r,record:rule.id},'ap-row',
            el('span',{className:'ap-row-name'},title(rule),el('strong',{className:'ap-conversion',text:equation(rule) ?? t('ap.empty')})),
            typeof rule.in_effect === 'boolean' ? el('span',{className:'ap-chip ap-chip-other',
              text:t(rule.in_effect ? 'ws.field.in_effect' : 'ap.notInEffect')}) : null)))));
      }
      // All three reads return the same bounded item master. Link only
      // unambiguous rows present here, and recheck the destination read.
      const relatedLink=(op,screen,target,content)=>{
        if (!UUID.test(target?.id ?? '') || catalog.ops?.[op]?.kind!=='read' || opState(catalog,op)!=='LIVE' ||
            listRows(part.rows,{op}).filter(x=>x.id===target.id).length!==1) return null;
        return link({...r,hub:'ITEMS',op,screen,record:target.id},'ap-row ap-related',content);
      };
      if ((r.op==='barcodes' || r.op==='units') && row.item_id) {
        const item=part.rows.find(x=>x?.kind==='ITEM' && x.id===row.item_id);
        const target=relatedLink('items','B06',item,t('ap.screen.B06')+' · '+displayName(item?.label,'ap.screen.B06'));
        if (target) page.push(target);
      }
      if (r.op === 'items') {
        const codes = itemBarcodes(part.rows).get(row.id);
        const rules = [];
        const unit=part.rows.find(x=>x?.kind==='UNIT' && x.id===row.base_uom_id);
        const baseLink=relatedLink('units','B08',unit,t('ws.field.base_uom_id')+' · '+(unitName(row.base_unit) || t('ap.screen.B08')));
        if (baseLink) rules.push(baseLink);
        for (const rule of itemConversions(row, part.rows)) {
          const value = equation(rule);
          if (!value) continue;
          const detail=el('div', {}, el('span', { className:'ap-card-note', text:t(rule.item_id ? 'ap.itemRule' : 'ap.sharedRule') }),
            el('strong', { className:'ap-conversion', text:value }));
          rules.push(relatedLink('units','B08',rule,detail) ?? detail);
        }
        const panel = (key, values, cls = '') => el('section', { className:'ap-card '+cls },
          el('h3', { className:'ap-h', text:t(key) }), values.length ? values : el('span', { text:t('ap.empty') }));
        if (limited) page.push(el('p', { className:'ap-note', text:t('ap.itemLimited') }));
        page.push(el('div', { className:'ap-cards ap-item-data' },
          panel('ap.screen.B08',rules), panel('ap.screen.B09',
            [...(codes ?? [])].map(code => {
              const entries=part.rows.filter(x=>numericBarcode(x) && x.state==='ACTIVE' && x.item_id===row.id && x.code===code);
              const value=el('strong',{text:digits(code)});
              return relatedLink('barcodes','B09',entries.length===1 ? entries[0] : null,value) ?? value;
            }), 'ap-item-codes'),
          panel('ap.nav.stock',[])));
      }
      return page;
    }
    if (r.op === 'my_authority') {
      const overview = new Set(catalog.screens?.overview?.authority ?? []);
      const facts = rows.filter(row=>overview.has(row.action_key));
      if (synthetic(data.markers.get(ws.tenant_id),ws)) page.push(el('p',{className:'ap-note ap-practice',text:t('ws.demo')}));
      // Report only the overview subset. Never count missing or repeated decisions as denials.
      if (overview.size && facts.length === overview.size && new Set(facts.map(f=>f.action_key)).size === overview.size &&
          facts.every(f=>typeof f.allowed === 'boolean')) {
        const allowed = facts.filter(f=>f.allowed);
        page.push(el('details',{className:'ap-authority',open:true},
          el('summary',{text:t('ws.yourAuthority',{n:allowed.length})}),
          el('ul',{},facts.map(f=>el('li',{'data-allowed':String(f.allowed)},
            el('span',{text:title(f)}),el('small',{text:f.allowed
              ? (f.valid_to ? t('ws.allowedUntil',{until:formatAsOf(new Date(f.valid_to),prof(),'numeric')}) : t('ws.allowedOpen'))
              : label('ws.fact.'+f.fact,t('ap.denied'))}),info(f.action_key))))));
      } else if (overview.size) page.push(el('p',{className:'ap-note',text:t('ap.fig.error')}));
    }
    if (r.op==='work_context' && Number.isSafeInteger(part.allowed))
      page.push(el('p',{className:'ap-work-rights',text:t('ws.yourAuthority',{n:part.allowed})}));
    if (!rows.length) return [...page, el('p', { className: 'ap-note', text: t(empty) })];
    const list = el('ul', { className: 'ap-rows' });
    const codes = r.op === 'items' ? itemBarcodes(part.rows) : null;
    const hint = t(codes || r.op === 'barcodes' ? 'ap.findBarcode' : 'ap.screen.O28');
    const more=el('button',{type:'button',className:'ap-button',text:t('ap.moreActions'),hidden:true});
    const indexed=new Map();
    function searchable(row) {
      if (!indexed.has(row)) indexed.set(row,latinDigits(title(row).toLowerCase()));
      return indexed.get(row);
    }
    const filter = (query,limit=50) => {
      const needle = latinDigits(query);
      const matches = rows.filter(row => !needle || searchable(row).includes(needle)
        || (r.op === 'units' && unitCodes(row).some(code => safe(code) &&
          [code,unitName(code)].some(name => latinDigits(name.toLowerCase()).includes(needle))))
        || codes?.get(row.id)?.has(needle) || (r.op === 'barcodes' && numericBarcode(row) && row.code === needle));
      if (r.op==='treasury') {
        list.replaceChildren();
        const publish = r.screen==='O22' && actionPlan('publish_budget',registry?.operations?.publish_budget,catalog,data.markers.get(ws.tenant_id),ws);
        for (const [kind,heading] of [['BUDGET','ws.moneyStep.PublishBudget'],['APPROVAL','ws.approvals'],
            ['COMMITMENT','ws.commitments'],['CREDIT','ws.creditPolicies']]) {
          const group = matches.filter(row=>row.kind===kind);
          if (needle && !group.length) continue;
          list.append(el('li',{'data-kind':kind},el('h4',{text:t(heading)}),
            group.length ? group.map(row=>el('article',{className:'ap-card'},
              UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',title(row)) : el('strong',{text:title(row)}),
              details(row),info([row.label,row.action_key,row.id].filter(Boolean).join(' · ')),
              publish && UUID.test(row.id ?? '') && publish.context[1](row)
                ? link({...r,op:'publish_budget',record:row.id},'ap-button',opLabel('publish_budget')) : null)) : el('p',{text:t(empty)})));
        }
        if (!matches.length) list.append(el('li',{text:t(empty)}));
        return;
      }
      if (receipts.size) fallback.append(...receipts.values());
      const paged=['items','units','barcodes','parties'].includes(r.op) && matches.length>limit;
      more.hidden=!paged;
      if (paged) {
        more.textContent=t('ap.moreRows',{n:matches.length-limit});
        more.onclick=()=>filter(query,limit+50);
      }
      list.replaceChildren(...(paged ? matches.slice(0,limit) : matches).map(row => {
        const name = el('span', { className: 'ap-row-name', text: title(row) });
        if (r.op==='items' && row.base_unit && unitName(row.base_unit))
          name.append(el('small',{className:'ap-unit-name',text:unitName(row.base_unit)}));
        if (r.op === 'barcodes' && numericBarcode(row)) {
          const digits = profile === 'BN' ? row.code.replace(/\d/g, n => '০১২৩৪৫৬৭৮৯'[n]) : row.code;
          name.append(el('small', { className: 'ap-barcode', text: digits }));
        }
        let summary = label('ws.value.' + row.state, '') || amountText(row.amount, row.currency, profile === 'BN');
        if (r.op==='openings' && row.posted_at) summary = t('ap.desk.billReleased');
        if (r.op === 'units' && row.kind === 'CONVERSION') {
          const value = equation(row);
          if (value) name.append(el('strong', { className:'ap-conversion', text:value }));
          if (typeof row.in_effect === 'boolean') summary = t(row.in_effect ? 'ws.field.in_effect' : 'ap.notInEffect');
        }
        if (r.op==='b04_books') {
          const ops = ['b04_request_chart_approval','b04_define_fiscal_period','b04_publish_chart_of_accounts'].filter(op=>
            UUID.test(row.id ?? '') && actionPlan(op,registry?.operations?.[op],catalog,data.markers.get(ws.tenant_id),ws)?.context?.[1](row));
          return el('li',{'data-kind':row.kind},el('article',{className:'ap-card'},
            UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
            details(row),info([row.label,row.id,row.action_key,row.starts_on,row.ends_on].filter(Boolean).join(' · ')),
            ops.map(op=>link({...r,op,record:row.id},'ap-button',opLabel(op)))));
        }
        if (r.op==='duplicates') {
          const saved = receipts.get(row.id);
          const canResolve = !saved && row.state==='OPEN' && row.can_resolve===true && UUID.test(row.id ?? '') && opState(catalog,'resolve_duplicate');
          return el('li',{},el('article',{className:'ap-card ap-case','data-state':row.state},
            el('strong',{text:title(row)}),details(row),factList(row.identity),
            info([row.first_origin,row.second_origin,row.id,!safe(row.reason) && row.reason].filter(Boolean).join(' · ')),
            canResolve ? link({...r,op:'resolve_duplicate',record:row.id},'ap-button',opLabel('resolve_duplicate')) : null,
            saved ?? null));
        }
        if (r.op==='forms') {
          const form = row.kind==='FORM';
          const fields = form && Array.isArray(row.fields) ? row.fields : [];
          const ref = form ? row.form_name+' · r'+row.revision : row.origin_id;
          return el('li',{className:'ap-paper'},el('article',{className:'ap-card'},
            el('strong',{text:title(row)}),
            el('small',{text:[!form && paperName(row),Number.isSafeInteger(row.revision) && t('ws.field.version')+' '+num(row.revision)].filter(Boolean).join(' · ')}),
            form && row.effective_from ? el('p',{text:t('ws.field.effective_from')+' '+formatAsOf(new Date(row.effective_from),prof(),'numeric')}) : null,
            form ? ['in_force','can_capture'].filter(k=>typeof row[k]==='boolean').map(k=>
              el('p',{text:t('ws.field.'+k)+' · '+t(row[k] ? 'ws.yes' : 'ws.no')})) : null,
            form ? el('ul',{className:'ap-facts'},fields.map(f=>el('li',{text:f.sensitive!==false ? t('ws.factSensitive') :
              label('ws.formLabel.'+f.label_key,label('ws.factKind.'+f.kind,t('ap.task'))) + (f.required ? '' : ' · '+t('ws.optional'))})))
              : factList(row.facts),
            row.capture_state ? el('p',{text:label('ws.value.'+row.capture_state,t('ap.empty'))}) : null,
            row.occurred_at ? el('p',{text:formatAsOf(new Date(row.occurred_at),prof(),'numeric')}) : null,
            info([ref,row.id].filter(Boolean).join(' · ')),
            form && row.can_capture===true && row.in_force===true && UUID.test(row.id ?? '') && opState(catalog,'capture_occurrence')
              ? link({...r,op:'capture_occurrence',record:row.id},'ap-button',opLabel('capture_occurrence')) : null));
        }
        if (r.op==='parties') return el('li',{className:'ap-party'},el('article',{className:'ap-card'},
          UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
          details(row),info([row.party_code,row.id,...partyReferences(row)].filter(Boolean).join(' · '))));
        if (r.op==='work_context') {
          const grant = row.kind==='MYGRANT';
          const ops = grant ? ['delegate_authority'] : row.kind==='PLACE' ? ['switch_context','check_scope'] : [];
          const task = grant && Object.keys(catalog.ops).find(op=>catalog.ops[op].action===row.action_key);
          return el('li',{className:'ap-workplace','data-kind':row.kind},el('article',{className:'ap-card'},
            el('small',{text:t(grant ? 'ws.myGrants' : row.kind==='PLACE' ? 'ws.places' : 'ws.value.CURRENT')}),
            name,task ? el('strong',{text:rightName(row.action_key,catalog)}) : null,details(row),
            info([row.action_key,row.label,row.id,row.scope_id].filter(Boolean).join(' · ')),
            el('div',{className:'ap-review-actions'},ops.filter(op=>UUID.test(row.id ?? '') && opState(catalog,op))
              .map(op=>link({...r,op,record:row.id},'ap-button',opLabel(op))))));
        }
        if (r.op==='devices') {
          if (row.kind==='SELF') return el('li',{className:'ap-device'},deviceCard(ws,catalog,part,row));
          const op = row.kind==='DEVICE' && row.state==='ACTIVE' && UUID.test(row.id ?? '') ? 'revoke_device' : null;
          return el('li',{className:'ap-device'},el('article',{className:'ap-card'},
            UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
            details(row),info([row.device_key,row.id,row.principal_id,row.fingerprint_prefix?.slice(0,12)].filter(Boolean).join(' · ')),
            op && opState(catalog,op) ? link({...r,op,record:row.id},'ap-button',opLabel(op)) : null));
        }
        if (r.op==='roles' && row.reviewer_role) {
          const op = row.kind==='ROLE' || row.holds_role===false ? 'assign_role' : row.holds_role===true ? 'revoke_role' : null;
          const ref = [row.reviewer_role,row.principal_id?.slice(0,8),row.id,row.principal_id].filter(Boolean);
          return el('li',{className:'ap-role'},el('article',{className:'ap-card'},
            UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
            row.operation ? el('p',{className:'ap-chip',text:label('ws.value.'+row.operation,t('ap.empty'))}) : null,
            roleStatus(row) ? el('strong',{text:t(roleStatus(row))}) : null,
            info(ref.join(' · ')),
            op && UUID.test(row.id ?? '') && opState(catalog,op) ? link({...r,op,record:row.id},'ap-button',opLabel(op)) : null));
        }
        if (r.op==='hierarchy' && ['ENTITY','BUSINESS','SITE','LOCATION'].includes(row.kind)) {
          const site = row.kind==='SITE';
          const base = site ? {level:'s',business:row.parent_id,site:row.id} : {level:'b',business:row.id};
          const ops = site && row.state==='ACTIVE' ? ['pause_site','close_site','configure_location']
            : site && row.state==='PAUSED' ? ['resume_site','close_site']
            : row.kind==='BUSINESS' && row.state==='ACTIVE' ? ['create_site'] : [];
          return el('li',{className:'ap-hierarchy'},el('article',{className:'ap-card'},
            UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
            summary ? el('span',{className:'ap-chip',text:summary}) : null,
            row.kind==='ENTITY' && /^[A-Z]{3}$/.test(row.currency ?? '') ? el('strong',{text:row.currency}) : null,
            info([row.label,site && row.code,row.id].filter(Boolean).join(' · ')),
            ops.length && UUID.test(base.business ?? '') && (!site || UUID.test(row.id ?? '')) ? taskRows(catalog,base,ops) : null));
        }
        if (r.op==='my_requests') {
          const ops = [];
          if (row.kind==='MINE' && row.can_withdraw===true) ops.push('withdraw_request');
          if (row.window_passed===true && (row.kind==='LAPSED' || row.can_withdraw===true)) ops.push('expire_request');
          const task = Object.keys(catalog.ops).find(op=>row.action_key && catalog.ops[op].action===row.action_key);
          return el('li',{className:'ap-request','data-kind':row.kind},el('article',{className:'ap-card'},
            row.kind==='LAPSED' ? el('p',{className:'ap-note',text:t('ws.lapsedRequests')}) : null,
            el('strong',{text:task ? rightName(row.action_key,catalog) : t(row.kind==='LAPSED' ? 'ws.op.expire_request' : 'ws.screen.requests')}),
            details(row),info([row.action_key,row.id,amountText(row.amount,row.currency,false) && row.amount+' '+row.currency].filter(Boolean).join(' · ')),
            el('div',{className:'ap-review-actions'},subjectLink(r,catalog,row),ops.filter(op=>UUID.test(row.id ?? '') && opState(catalog,op))
              .map(op=>link({...r,op,record:row.id},'ap-button',opLabel(op))))));
        }
        if (r.op==='reviews' && row.kind==='REQUEST') {
          const actions = ['review_approve','review_reject','review_return','review_acknowledge']
            .filter(op=>UUID.test(row.id ?? '') && opState(catalog,op));
          const task = Object.keys(catalog.ops).find(op=>row.action_key && catalog.ops[op].action===row.action_key);
          return el('li',{className:'ap-review'},el('article',{className:'ap-card'},
            el('strong',{text:label('ws.moneyStep.'+row.action_key,task ? rightName(row.action_key,catalog) : t('ap.screen.O06'))}),details(row),
            info([row.action_key,row.id,amountText(row.amount,row.currency,false) && row.amount+' '+row.currency].filter(Boolean).join(' · ')),
            el('div',{className:'ap-review-actions'},subjectLink(r,catalog,row),actions.map(op=>
              link({...r,op,record:row.id},'ap-button',opLabel(op))))));
        }
        if (r.op === 'profile' && row.kind==='PLAN') return el('li',{'data-state':row.state},
          el('article',{className:'ap-card'},UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
            details(row),info([row.id,row.profile_version_id,...(Array.isArray(row.reasons)?row.reasons:[])].join(' · ')),
            ['COMPATIBLE','PREVIEWED'].includes(row.state) && UUID.test(row.id ?? '') && opState(catalog,'preview_activation')==='LIVE' &&
            (!r.business || row.business_id===r.business) ? link({...r,op:'preview_activation',record:row.id},
              'ap-button ap-preview-plan',opLabel('preview_activation')) : null));
        if (r.op === 'configuration') return el('li',{},el('article',{className:'ap-card'},
          UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
          details(row),info([row.attribute_key,row.id,...(Array.isArray(row.allowed_values)?row.allowed_values:[])].filter(Boolean).join(' · '))));
        if (r.op === 'resource') return el('li',{},el('article',{className:'ap-card'},
          el('h4',{text:title(row)}),details(row),row.environment ? info(row.environment) : null));
        if (r.op === 'support') return el('li',{'data-state':row.state,'data-kind':row.kind},
          el('article',{className:'ap-card'},
            UUID.test(row.id ?? '') ? link({...r,record:row.id},'ap-row',name) : name,
            details(row),info([row.id,row.support_principal_id,row.actor_id].filter(Boolean).join(' · '))));
        return el('li', r.op === 'staff' ? {'data-state':row.state,'data-action':row.kind === 'GRANT' ? row.action_key : undefined} : {}, UUID.test(row.id ?? '') ? link({ ...r, record: row.id }, 'ap-row', name,
          summary ? el('span', { className: 'ap-chip ap-chip-other', text: summary }) : null)
          : el('article', { className: 'ap-card' }, name, details(row)));
      }));
      if (!matches.length) list.append(el('li', { text: t(empty) }));
    };
    // Keep the query only in this signed read's memory. A new session,
    // refresh or replacement response starts with an empty search.
    const remember=['items','units','barcodes','parties'].includes(r.op);
    const address=routeHash(r);
    const saved=redrawFilter ?? data.search;
    const initial=remember && saved?.part===part && saved.address===address ? saved.value : '';
    const search=el('input',{type:'search',className:'ap-search',placeholder:hint,'aria-label':hint});
    search.value=initial;
    if (remember) search.autocomplete='off';
    const saveSearch=()=>{
      if (remember && data?.lists===cache) data.search=search.value ? {part,address,value:search.value} : null;
    };
    if (r.op==='items') {
      const field={part,address};
      itemFilters.set(search,field);
      search.addEventListener('compositionstart',()=>{ field.composing=true; });
      search.addEventListener('compositionend',()=>{
        field.composing=false;
        if (field.deferred && search.isConnected) redrawWithItemFilter();
      });
    }
    // Only carry a filter into a detail that the user actually opened.
    if (remember) list.addEventListener('click',event=>{
      if (event.target.closest('a[href]')) saveSearch();
    });
    search.addEventListener('input',()=>{
      if (remember && data?.lists===cache) data.search=null;
      filter(search.value.trim().toLowerCase());
    });
    if (codes || r.op==='barcodes') {
      search.enterKeyHint='search';
      search.addEventListener('keydown',event=>{
        if (event.key!=='Enter' || event.isComposing || event.repeat || limited) return;
        const code=latinDigits(search.value.trim());
        if (!/^\d{1,160}$/.test(code)) return;
        const hits=rows.filter(row=>codes ? codes.get(row.id)?.has(code) :
          numericBarcode(row) && row.state==='ACTIVE' && row.code===code);
        if (hits.length!==1 || !UUID.test(hits[0].id ?? '')) return;
        event.preventDefault();
        saveSearch();
        go({...r,record:hits[0].id});
      });
    }
    filter(initial.trim().toLowerCase());
    return [...page,search,list,more];
  }

  // Held forms can inspect only the reads listed for this workspace.
  function previewChoices(b, source, host, render) {
    const current = data;
    const ws = b?.workspace;
    const catalog = ws && current.catalogs.get(ws.tenant_id);
    if (opState(catalog,source) !== 'LIVE' || catalog.ops[source].kind !== 'read') {
      host.textContent = t('ap.noPicker');
      return;
    }
    host.textContent = t('ap.loading');
    void readPart(ws,source,undefined,routeReads.signal).then(answer => {
      if (current !== data || !host.isConnected) return;
      if (!answer.rows) { host.textContent = t('ws.err.unavailable'); return; }
      const limited = possiblyLimited(source, answer.rows);
      const controls = render(answer.rows);
      host.replaceChildren(controls ?? el('span', { text:t(limited ? 'ap.fig.cappedUnknown' : 'ap.empty') }));
      host.append(el('small', { text:t('ap.sharedList') }));
      if (controls && limited) host.append(el('small', { text:t('ap.pickerLimited') }));
    });
  }

  function supplierField(b, name, title, id, record) {
    const host = el('div', { className:'ap-suppliers' });
    previewChoices(b, 'parties', host, rows => {
      const suppliers = activeSuppliers(rows).filter(row => nameOf(row.name));
      if (!suppliers.length) return null;
      const selected=suppliers.filter(row=>row.id===record).length===1 ? record : null;
      if (name === 'supplier_ids') {
        return el('div', { className:'ap-supplier-list', role:'group', 'aria-labelledby':id },
          suppliers.map(row => el('label', {}, el('input',{type:'checkbox',value:row.id,checked:row.id===selected}), nameOf(row.name))));
      }
      return el('select', { 'aria-labelledby':id, 'aria-required':'true' },
        el('option',{value:'',text:t('ap.choose')}),
        suppliers.map(row => el('option', {value:row.id,selected:row.id===selected,text:nameOf(row.name)})));
    });
    return el('div', { className:'ap-field' }, el('div',{className:'ap-field-title'},
      el('strong',{id,text:title}),info(label('ws.hint.'+name,title)+' · '+name)),host);
  }

  function lotFields(key, product) {
    const optional = (name, title, check, message, props) => {
      const id = key+'-'+name;
      const warning = el('small',{id:id+'-warning',text:t(message),hidden:true});
      const input = el('input',{id,type:'text',autocomplete:'off',disabled:true,'aria-describedby':warning.id,...props});
      input.oninput = () => {
        const cursor = input.selectionStart;
        const value = latinDigits(input.value);
        input.value = profile === 'BN' ? value.replace(/\d/g,n => '০১২৩৪৫৬৭৮৯'[n]) : value;
        input.setSelectionRange(cursor,cursor);
        warning.hidden = check(value);
        input.setAttribute('aria-invalid',String(!warning.hidden));
      };
      product.addEventListener('change',() => {
        input.value = '';
        input.disabled = !product.value;
        input.oninput();
      });
      return el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},
        el('label',{for:id,text:t(title)}),info(t(message)+' · '+name)),input,warning);
    };
    return [optional('lot_code','ap.lotNumber',validReceiptLot,'ap.badLot',{maxlength:160}),
      optional('expiry_date','ap.expiryDay',validExpiry,'ap.badExpiry',{maxlength:10,placeholder:t('ap.dateHint')})];
  }

  function purchaseLines(b, id, name, draft) {
    const receiving = name !== 'lines';
    const valid = receiving ? validReceiptQuantity : validRequestQuantity;
    const title = !receiving ? 'ap.requestItems' : name === 'receipt_lines' ? 'ap.receivePurchase' : 'ap.receiveTransfer';
    const host = el('div',{className:receiving ? 'ap-field ap-receive' : 'ap-field ap-request'});
    previewChoices(b,'items',host,rows => {
      const items = requestGoods(rows).filter(item =>
        UUID.test(item.id) && UUID.test(item.base_uom_id) && nameOf(item.label) && unitName(item.base_unit));
      if (!items.length) return null;
      const list = el('div');
      const codes=itemBarcodes(rows);
      const add = el('button',{className:'ap-button ap-line-add',type:'button',text:t('ap.addItem')});
      let serial = 0;
      const refresh = () => {
        add.disabled = list.children.length >= 1000;
        Array.from(list.children).forEach((line,index) => {
          line.querySelector('legend').textContent = t('ws.field.item_id')+' '+num(index+1);
          line.querySelector('.ap-line-remove').disabled = list.children.length === 1;
        });
      };
      const appendLine = (saved) => {
        const key = id+'-'+(++serial);
        const field = (name,input) => {
          input.id = key+'-'+name;
          input.setAttribute('aria-required','true');
          return el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},
            el('label',{for:input.id,text:t(receiving && name === 'qty' ? 'ap.receivedQty' : 'ws.field.'+name)}),info(label('ws.hint.'+name,t('ws.field.'+name))+' · '+name)),input);
        };
        const unit = el('strong',{className:'ap-unit'});
        const product = el('select',{},el('option',{text:t('ap.choose'),value:''}),
          items.map(item => el('option',{text:nameOf(item.label),value:item.id})));
        let precision = null;
        product.onchange = () => {
          const item = items.find(item => item.id === product.value);
          unit.textContent = unitName(item?.base_unit) ?? '';
          precision = item?.precision ?? null;
          qty.disabled = precision === null;
          qty.oninput();
        };
        const warning = el('small',{id:key+'-warning',hidden:true,text:t('ap.qtyRule')});
        const qty = el('input',{disabled:true,type:'text',inputmode:'decimal',autocomplete:'off','aria-describedby':warning.id});
        qty.oninput = () => {
          if (profile === 'BN' && /[0-9]/.test(qty.value)) {
            const cursor = qty.selectionStart;
            qty.value = qty.value.replace(/[0-9]/g,n => '০১২৩৪৫৬৭৮৯'[n]);
            qty.setSelectionRange(cursor,cursor);
          }
          warning.textContent = precision === null ? t('ap.noPrecision') :
            valid(qty.value,12) ? t('ap.unitScale',{n:precision}) : t(receiving ? 'ap.receiptRule' : 'ap.qtyRule');
          warning.hidden = !product.value || (precision !== null && (!qty.value || valid(qty.value,precision)));
          qty.setAttribute('aria-invalid',String(!warning.hidden));
        };
        const descWarning = el('small',{id:key+'-desc',hidden:true,text:t('ap.descRule')});
        const description = el('textarea',{maxlength:1000,'aria-describedby':descWarning.id});
        description.oninput = description.onblur = () => {
          descWarning.hidden = !!description.value && description.value.trim() === description.value;
          description.setAttribute('aria-invalid',String(!descWarning.hidden));
        };
        const remove = el('button',{className:'ap-line-remove',type:'button',text:t('ap.removeItem')});
        const line = el('fieldset',{className:'ap-request-line'},el('legend'),field('item_id',product),productFinder({el,t,latinDigits},product,qty,codes),
          el('div',{className:'ap-field-title'},t('ws.field.base_unit'),unit,info('uom_id')),
          field('qty',qty),warning,receiving ? null : [field('description',description),descWarning],
          name === 'receipt_lines' ? lotFields(key,product) : null, remove);
        const remember=()=>{
          if (!draft || !host.isConnected) return;
          draft.lines=Array.from(list.children,row=>row.readDraft());
        };
        if (draft) {
          line.readDraft=()=>({
            item:product.value, unit:items.find(x=>x.id===product.value)?.base_uom_id,
            qty:latinDigits(qty.value),description:description.value
          });
          line.addEventListener('input',remember);
          line.addEventListener('change',remember);
          if (saved) {
            // Restore only an unambiguous match in the new authorized picker.
            if (!saved.item || items.filter(x=>x.id===saved.item && x.base_uom_id===saved.unit).length===1) {
              product.value=saved.item;
              qty.value=saved.qty;
              description.value=saved.description;
              product.onchange();
              if (description.value) description.oninput();
            } else line.append(el('small',{role:'alert',text:t('ap.itemFlow.noMatch')}));
          }
        }
        remove.onclick = () => { line.remove(); refresh(); remember(); add.focus(); };
        list.append(line);
        if (!saved) {
          refresh();
          if (serial > 1) { remember(); product.focus(); }
        }
      };
      add.onclick = ()=>appendLine();
      if (draft?.lines?.length) { draft.lines.forEach(appendLine); refresh(); }
      else appendLine();
      return el('div',{},el('div',{className:'ap-field-title'},el('strong',{text:t(title)}),info(name)),list,add);
    });
    return host;
  }

  function previewField([name, type, group], b, index, site, screen, command, record, draft) {
    const production = ['PB1','PB2','PB3'].includes(screen);
    const source = production && name === 'output_item_id' ? 'items'
      : screen === 'PB6' && name === 'customer_id' ? 'parties' : null;
    const fallback = label('ws.field.' + name,t('ap.task'));
    const title = production || ['PB4','PB5','PB6','PB7'].includes(screen) || ['RetirePack','TransitionCapabilityAssignment'].includes(command)
      ? label('ap.field.'+name,fallback)
      : command === 'PostJournal' && name === 'lines' ? t('ap.journalLines') : fallback;
    const id = 'ap-field-' + index;
    if (type === 'array' && group === 1) {
      if (command === 'RecordPurchaseRequest' && name === 'lines') return purchaseLines(b,id,name,draft);
      if ((command === 'RecordReceiptEvidence' && name === 'receipt_lines') ||
          (command === 'ConfirmReceipt' && name === 'received_lines'))
        return el('div',{className:'ap-field'},el('p',{className:'ap-note',text:t('ap.receiveNote')}),purchaseLines(b,id,name));
    }
    if (['supplier_id','supplier_ids'].includes(name) && group === 1 &&
      ['ApproveSupplierQualification','RecordSupplierQuote','PublishRFQ','AuthorizePurchase','MatchSupplierInvoice'].includes(command))
      return supplierField(b,name,title,id,record);
    const attrs = { id, autocomplete: 'off', 'aria-required': group === 1 ? 'true' : null };
    let control;
    if (group === 0 && ['business_id','site_id'].includes(name)) {
      const current = name === 'business_id' ? b?.name : b?.sites?.find(s => s.id === site)?.name;
      return el('div', { className: 'ap-field-title' }, el('span', { text: title + ' · ' + displayName(current,'ap.empty') }), info(name));
    }
    const picker = /^(uuid|select|choice|bool|boolean|key|array|list|object|structured|hash|values|confirm)/.test(type)
      || /(_ids?|_refs?|_key|_hash|_digest)$/.test(name);
    if (picker) {
      const options = type === 'boolean' ? [{id:'yes',name:t('ws.yes')},{id:'no',name:t('ws.no')}] : name === 'business_id' && b?.id ? [b] : name === 'site_id' ? (b?.sites ?? []).filter(s=>!draft || !site || s.id===site) : [];
      control = el('select', { ...attrs, disabled: group === 0 || !options.length },
        el('option', { value: '', text: t(options.length ? 'ap.choose' : 'ap.noPicker') }),
        options.map(x => el('option', { value: x.id, text: displayName(x.name) })));
      if (source && b && group !== 0) {
        const ws = b.workspace;
        const current = data;
        const cat = current.catalogs.get(ws.tenant_id);
        if (opState(cat,source) === 'LIVE' && cat.ops[source].kind === 'read') {
          void readPart(ws,source,undefined,routeReads.signal).then(answer => {
            if (current !== data || !control.isConnected) return;
            const titleOf = row => nameOf(source === 'items' ? row.label : row.name);
            const items = answer.rows?.filter(row => row?.state === 'ACTIVE' && UUID.test(row.id) && titleOf(row) &&
              (source === 'items' ? row.kind === 'ITEM' : Array.isArray(row.roles) && row.roles.includes('customer')));
            control.replaceChildren(el('option',{value:'',text:t(items?.length ? 'ap.choose' : items ? 'ap.empty' : 'ws.err.unavailable')}));
            for (const row of items ?? []) control.append(el('option',{value:row.id,text:titleOf(row)}));
            control.disabled = !items?.length;
          });
        }
      }
    } else {
      const kind = draft && type==='date-time' ? 'datetime-local' : profile === 'BN' ? 'text' : type === 'date' ? 'date' : ['instant','date-time','start'].includes(type) ? 'datetime-local' : 'text';
      control = el('input', { ...attrs, type: kind, inputmode: ['int','integer','decimal'].includes(type) ? 'decimal' : 'text',
        readOnly: group === 0 });
    }
    if (draft && name==='site_id') {
      control.value=draft.site_id;
      if (site) control.disabled=true;
      else control.addEventListener('change',()=>{
        if (control.isConnected) draft.selectSite(control.value);
      });
    }
    if (draft && ['needed_at','reason'].includes(name) && !control.disabled) {
      if (draft[name]) control.value=draft[name];
      const remember=()=>{ if (control.isConnected) draft[name]=control.value; };
      control.addEventListener('input',remember);
      control.addEventListener('change',remember);
    }
    return el('div', { className: 'ap-field' }, el('div', { className: 'ap-field-title' },
      el('label', { for: id, text: title }), info(label('ux.infoText.' + name, label('ws.hint.' + name, title)) + ' · ' + name)), control,
      source ? el('small',{text:t('ap.sharedList')}) : null);
  }

  function decisionReceipt({decision,request_status,stage_state,request}) {
    return el('section',{className:'ap-card ap-decision',role:'status'},
      el('p',{text:t('ws.value.COMMITTED')}),
      el('strong',{text:label('ws.value.'+decision,t('ap.saved'))}),
      el('p',{text:[amountText(request.amount,request.currency,profile==='BN'),
        request.until && t('ws.field.valid_until')+' '+formatAsOf(new Date(request.until),prof(),'numeric')].filter(Boolean).join(' · ')}),
      info(request.id),
      el('p',{text:label('ws.value.'+request_status,t('ap.empty'))}),
      stage_state && stage_state!==request_status ? el('p',{text:label('ws.value.'+stage_state,'')}) : null);
  }
  function commandForm(r, b, place, plan, spec, catalog, marker, bar) {
    const ws = b.workspace;
    const current = data;
    const route = routeHash(r);
    const key = actionKey(ws,r);
    const caseList=[ws.tenant_id,ws.scope_id,'duplicates'].join('/');
    const closed=id=>resolutions.get(caseList+'/'+id)?.closed;
    if (r.op==='resolve_duplicate' && r.record && closed(r.record)) return [bar,
      el('p',{role:'alert',text:t('ws.reason.dedup_case_not_open')}),
      link({...r,op:'duplicates',record:undefined},'ap-button',opLabel('duplicates'))];
    if (current.expiredGrant===key || current.actions.get(key)?.expired) return [bar,el('p',{role:'alert',text:t('ap.mstate.VERIFICATION_FAILED')}),
      link({level:'o'},'ap-button',t('ap.open.home'))];
    const visit=routeReads.signal;
    const active = () => current === data && !visit.aborted && routeHash(parseRoute(location.hash)) === route;
    const cache = data.actions;
    const cached = cache.get(key);
    // A return from the index needs fresh grants and picker rows. Keep the input
    // and idempotent attempt, including any command still awaiting its receipt.
    const stale=cached?.signal?.aborted && !cached.attempt?.busy && !cached.attempt?.done;
    const entry = stale || cached?.prefill ? null : cached;
    if (!entry) {
      const signal=masterOps.has(r.op) ? routeReads.signal : undefined;
      const pending = { loading:true, signal, attempt:cached?.attempt ?? (cached?.prefill ? cached.prefill.job ? cached.prefill : { draft:cached.prefill,home:cached.prefill.home } : {}) };
      if (cached?.guide) Object.assign(pending.attempt,{guide:cached.guide,asOf:cached.asOf});
      cache.set(key,pending);
      // Staff is visible to either a grantor or a revoker. It cannot prove grant permission.
      const reads = ['grant_authority','grant_authority_below_root'].includes(r.op) ? [...plan.reads,'my_authority']
        : r.op === 'define_attribute' ? [...plan.reads,'status',...(opState(catalog,'configuration')==='LIVE' ? ['configuration'] : [])] : [...plan.reads];
      if (masterOps.has(r.op)) reads.push('my_authority');
      // People have no names here: the list of the staff knows what each one does. Whoever may not read it still gets the form.
      const parts = ['roles','work_context'].includes(plan.context?.[0]) && !plan.reads.includes('staff') && opState(catalog,'staff')==='LIVE';
      if (parts) reads.push('staff');
      void Promise.all(reads.map(async op => {
        if (op==='items' && current.returnedForm?.key===key) {
          const fresh=current.lists.get([ws.tenant_id,ws.scope_id,op].join('/'));
          if (fresh?.rows) return [op,fresh];
        }
        if (op==='my_authority' && (masterOps.has(r.op) || current.returnedForm?.key===key)) {
          pending.authority=current.returnedForm?.key===key ? current.returnedForm.authority : await masterAuthority(ws,catalog,r.op,signal);
          return [op,pending.authority];
        }
        if (op === 'my_authority') {
          if (catalog.ops?.[op]?.kind !== 'read' || opState(catalog,op) !== 'LIVE') return [op,{failed:403}];
          try {
            const answer = await read(ws,op,{actions:[spec.action]});
            const fact = answer?.rows?.[0];
            if (!Array.isArray(answer?.rows) || answer.rows.length!==1 || fact?.action_key!==spec.action ||
                typeof fact.allowed!=='boolean') return [op,{failed:200,code:'shape'}];
            return [op,answer];
          } catch (e) { return [op,failureOf(e)]; }
        }
        if (!LIST_READS.has(op) || catalog.ops?.[op]?.kind !== 'read' || opState(catalog,op) !== 'LIVE')
          return [op,{ failed:403 }];
        const optional = parts && op==='staff' ? answer => 'failed' in answer ? {rows:[]} : answer : answer => answer;
        return [op,optional(await readPart(ws,op,date=>{
          if (!['staff','status','hierarchy','devices','work_context','units','treasury','b04_books','parties'].includes(op) || !Number.isFinite(Date.parse(date))) return;
          const at = Date.parse(date), received = performance.now();
          pending.serverNow = () => new Date(at + performance.now() - received).toISOString();
        },signal))];
      })).then(parts => {
        if (current !== data || cache.get(key) !== pending) return;
        const failure = parts.find(([,answer]) => 'failed' in answer);
        cache.set(key,{ signal,authority:pending.authority,serverNow:pending.serverNow,error:failure?.[1], rows:Object.fromEntries(parts.map(([op,x]) => [op,x.rows])), attempt:pending.attempt });
        delete current.returnedForm;
        if (active()) draw();
      });
    }
    const deciding = ['reviews','my_requests'].includes(plan.context?.[0]);
    if ((deciding || r.op==='capture_occurrence' || ['register_item','register_barcode','register_party','grant_authority','grant_authority_below_root','define_attribute','preview_activation'].includes(r.op)) && options.languagePicker)
      bar.append(options.languagePicker());
    const wrap = (...body) => [el('div', { className:'ap-shade' }, el('section', { className:'ap-sheet', 'aria-label':opLabel(r.op) }, bar, ...body))];
    if (deciding && entry?.attempt?.busy) return wrap(el('form',{className:'ap-form',onsubmit:e=>e.preventDefault()},
      el('p',{'aria-live':'polite',text:t('ap.loading')}),
      el('button',{type:'submit',className:'ap-button',disabled:true,text:opLabel(r.op)})));
    // A → B → A: only the pinned form still waiting on this exact entry
    // can take over the refusal. Its own visit expires on the next navigation.
    if (r.op==='resolve_duplicate' && r.record && entry?.attempt?.busy) {
      const pending=entry.pendingCase;
      if (pending?.client!==session || pending.id!==r.record) return wrap(
        el('p',{role:'alert',text:t('ap.mstate.VERIFICATION_FAILED')}),
        link({...r,op:'duplicates',record:undefined},'ap-button',opLabel('duplicates')));
      pending.here=active;
    }
    if (!entry || entry.loading || entry.attempt?.busy) return wrap(el('p', { text:t('ap.loading') }));
    if (entry.error) {
      if ([401,403].includes(entry.error.failed)) delete current.restore;
      return wrap(failNote(entry.error,true));
    }
    if (r.op==='define_attribute' && !synthetic(entry.rows.status?.[0],ws)) return wrap(el('p',{text:t('ap.denied')}));
    function masterState() {
      const ctx=context(ws,r);
      for (const source of plan.reads) if (entry.rows[source]) ctx.reads[source]={rows:entry.rows[source]};
      return operationCapability(catalog,r.op,{...ctx,authority:entry.authority});
    }
    if (masterOps.has(r.op) && !entry.attempt.done) {
      const state=masterState();
      if (state!=='OPERATIONAL') delete current.restore;
      if (state!=='OPERATIONAL') return wrap(el('section',{className:'ap-card'},chip(state),
        el('p',{role:'alert',text:t(entry.authority?.rows?.[0]?.allowed===false?'ap.noMasterWrite':'ap.denied')}),
        el('button',{type:'button',className:'ap-button',text:t('ap.again'),onclick:refresh})));
    }
    const attempt=entry.attempt, guide=attempt.guide;
    if (r.op==='resolve_duplicate') entry.rows.duplicates=entry.rows.duplicates.filter(row=>!closed(row.id));
    const homeLink=()=>link({level:'b',business:guide.business},'ap-button ap-buy-send',t('ap.open.home'));
    const stopped=()=>wrap(el('p',{role:'alert',className:'ap-note',text:t('ap.mstate.VERIFICATION_FAILED')}),homeLink());
    if (guide && !attempt.done) {
      const facts=valuationFacts(guide,entry.rows.staff,entry.rows.my_authority,attempt.asOf);
      if (attempt.stopped || !facts || !entry.serverNow || JSON.stringify(facts.missing)!==JSON.stringify(guide.missing) ||
          guide.tenant!==ws.tenant_id || guide.scope!==ws.scope_id || r.op!=='grant_authority' || spec.action!=='GrantAuthority') return stopped();
      attempt.member ??= facts.member;
      if (attempt.member!==facts.member) return stopped();
    }
    const permission = !masterOps.has(r.op) && entry.rows.my_authority?.[0];
    if (permission && (!permission.allowed || permission.fact !== 'ROOT_ALLOW_FACT')) return wrap(el('section',{className:'ap-card'},
      el('h3',{text:t('ws.outcome.NOT_ALLOWED')}),
      el('p',{role:'alert',text:permission.allowed ? t('ap.rootRequired') : label('ws.fact.'+permission.fact,t('ap.denied'))}),
      el('button',{type:'submit',disabled:true,className:'ap-button',text:opLabel(r.op)})));
    async function reloadSite() {
      if (current!==data || cache.get(key)!==entry || entry.readingSite) return;
      entry.readingSite = true;
      entry.siteRead = null;
      if (active()) draw();
      const answer = await readPart(ws,'hierarchy');
      if (current!==data || cache.get(key)!==entry) return;
      entry.readingSite = false;
      entry.siteRead = {...answer,at:new Date()};
      if (active()) draw();
    }
    if (entry.attempt.done) {
      const saved = el('p',{role:'status',text:t(entry.attempt.result)});
      if (r.op==='preview_activation' && entry.attempt.result==='ws.value.COMMITTED') {
        saved.append(el('span',{className:'ap-work-count'},t('ws.field.open_obligations'),
          el('strong',{text:entry.attempt.openWork==null ? t('ap.empty') : num(entry.attempt.openWork)})));
        return wrap(saved);
      }
      if (entry.attempt.masterReceipt) {
        const {id,receipt}=entry.attempt.masterReceipt;
        const item=r.op==='register_item';
        const record={...r,op:item?'items':'barcodes',record:id};
        const result=el('section',{className:'ap-card ap-master-result'},saved,info([id,receipt].filter(Boolean).join(' · ')),
          link(record,'ap-button ap-record-link',t(item?'ap.itemFlow.viewItem':'ap.itemFlow.viewCode')));
        if (item && actionPlan('register_barcode',registry.operations.register_barcode,catalog,marker,ws) &&
            catalog.ops?.barcodes?.kind==='read' && opState(catalog,'barcodes')==='LIVE') {
          // Recheck both the action and its picker. The destination rechecks again before accepting input.
          const signal=routeReads.signal;
          const next=el('div',{role:'status',text:t('ap.loading')});
          result.append(next);
          void Promise.all([masterAuthority(ws,catalog,'register_barcode',signal),readPart(ws,'barcodes',undefined,signal)])
            .then(([authority,part])=>{
              if (signal.aborted || !active() || !next.isConnected) return;
              const ctx=context(ws,r);
              ctx.reads.barcodes=part;
              const state=operationCapability(catalog,'register_barcode',{...ctx,authority});
              const matches=part.rows?.filter(x=>x.kind==='ITEM' && x.state==='ACTIVE' && x.id===id);
              const target={...r,hub:'ITEMS',screen:'B09',op:'register_barcode',record:id};
              next.replaceChildren(state==='OPERATIONAL' && matches?.length===1
                ? link(target,'ap-button ap-next-code',t('ap.itemFlow.addCode'))
                : state==='VERIFICATION_FAILED' ? chip(state) : '');
            });
        }
        return wrap(result);
      }
      if (entry.attempt.captureId) return wrap(el('section',{className:'ap-card ap-capture-result'},saved,
        info(entry.attempt.captureId),link({...r,op:'forms',record:undefined},'ap-button',opLabel('forms'))));
      if (entry.attempt.conversionId) return wrap(el('section',{className:'ap-card ap-conversion-result'},saved,
        info(entry.attempt.conversionId),link({...r,op:'units',record:undefined},'ap-button',opLabel('units'))));
      if (entry.attempt.partyId) return wrap(el('section',{className:'ap-card ap-party-result'},saved,
        info(entry.attempt.partyId),link({...r,op:'parties',screen:undefined,record:undefined},'ap-button',opLabel('parties'))));
      if (entry.attempt.workReceipt) {
        const {reason} = entry.attempt.workReceipt;
        return wrap(el('section',{className:'ap-card ap-work-result'},saved,
          reason ? el('p',{text:label('ws.value.reason_code.'+reason,t('ap.reasonUnknown'))}) : null,
          link({...r,op:'work_context',record:undefined},'ap-button',opLabel('work_context'))));
      }
      if (entry.attempt.deviceReceipt) {
        const {status,queue_disposition,remote_wipe} = entry.attempt.deviceReceipt;
        return wrap(el('section',{className:'ap-card ap-device-result'},saved,
          [status,queue_disposition,remote_wipe].filter(Boolean).map(value=>el('p',{text:label('ws.value.'+value,t('ap.empty'))})),
          link({...r,op:'devices',record:undefined},'ap-button',opLabel('devices'))));
      }
      if (entry.attempt.roleReceipt) {
        const {id,operation,key,person} = entry.attempt.roleReceipt;
        return wrap(el('section',{className:'ap-card ap-role-result'},saved,
          el('strong',{text:label('ap.role.'+key,t('ws.field.reviewer_role'))}),
          el('p',{text:label('ws.value.'+operation,t('ap.empty'))}),
          info([key,person,id].join(' · ')),
          link({...r,op:'roles',record:undefined},'ap-button',opLabel('roles'))));
      }
      if (entry.attempt.siteId) {
        const row = entry.siteRead?.rows?.find(x=>x.kind==='SITE' && x.id===entry.attempt.siteId &&
          (!r.business || x.parent_id===r.business) && (!r.site || x.id===r.site));
        return wrap(el('section',{className:'ap-card ap-site-result'},saved,
          !entry.siteRead ? t('ap.loading') : entry.siteRead.failed!==undefined ? failNote(entry.siteRead,true,'hierarchy',reloadSite)
            : row ? el('article',{},el('strong',{text:displayName(row.label,'ap.site')}),bchip(row.state),
              info([row.label,row.code,row.id].filter(Boolean).join(' · ')),asOfRow(entry.siteRead.at,reloadSite)) : t('ap.empty')));
      }
      // A decision is one step of somebody's work: it says who goes on, and leads to what else waits and to the home of the only business.
      if (entry.attempt.review) {
        const own=data.businesses.filter(x=>x.workspace.tenant_id===ws.tenant_id), inbox=plan.context[0]==='reviews' ? 'O06' : 'O07';
        return wrap([decisionReceipt(entry.attempt.review),r.op==='review_approve' && entry.attempt.review.request_status==='APPROVED' ? el('p',{className:'ap-note',text:t('ap.desk.askerMay')}) : null,
          el('div',{className:'ap-review-actions'},link({level:'o',hub:'APPROVALS',screen:inbox},'ap-button',t('ap.screen.'+inbox)),
            own.length===1 && homeReady(catalog) ? link({level:'b',business:own[0].id},'ap-button',t('ap.open.home')) : null)].filter(Boolean));
      }
      // Opened from a step of the home: what the step still needs is said and is one press away, and so is the home.
      const grant=entry.attempt.grant, from=entry.attempt.home;
      const rest=grant && from && grant.person===from.person && grant.action===from.right.action_key &&
        grant.effect==='ALLOW' && !grant.delegable && (grant.place ?? ws.scope_id)===from.right.place_id && from.rest;
      const onward=from ? el('div',{className:'ap-desk ap-review-actions'},
        rest ? [el('p',{className:'ap-note',role:'status',text:t('ap.home.giveLeft',{n:rest.n})}),
          el('button',{type:'button',className:'ap-button ap-buy-send',text:t(rest.n>1 ? 'ap.home.giveAll' : 'ap.home.giveLast',{n:rest.n}),onclick:()=>{ if (active() && cache.get(key)===entry) rest.go(); }})] : null,
        el('button',{type:'button',className:'ap-button'+(rest ? '' : ' ap-buy-send'),text:t('ap.open.home'),onclick:()=>{ cache.delete(key); go({level:'b',business:from.business}); }})) : null;
      if (!grant) return wrap(saved,onward);
      return wrap(el('section',{className:'ap-card'},saved,
        el('strong',{text:rightName(grant.action,catalog)}),
        el('p',{text:label('ws.value.'+grant.effect,t('ap.saved'))}),
        el('p',{text:t('ws.field.valid_to')+' · '+formatAsOf(new Date(grant.until),prof(),'numeric')}),
        info([grant.person,grant.action,grant.place].filter(Boolean).join(' · ')),guide ? homeLink() : null),onward);
    }
    const partOf = person => entry.rows.staff?.find(x => x.kind==='MEMBER' && x.principal_id===person)?.part;
    // What has a name of its own is known by it. The day it was made stands with it only where two have the same name.
    const named = ['ENTITY','BUSINESS','SITE','LOCATION','ITEM','UNIT'], times = new Map();
    const nameKey = row => named.includes(row?.kind) && row.label ? row.kind+' '+row.label.split(' · ')[0] : row?.party_kind && row.name ? 'PARTY '+row.name : null;
    for (const row of Object.values(entry.rows).flat()) if (nameKey(row)) times.set(nameKey(row),(times.get(nameKey(row)) ?? new Set()).add(row.id));
    // brief: only the name, where the page has already said what it is.
    const rowTitle = (row,index,brief) => {
      if (row.kind==='UNIT' || row.kind==='ITEM') return choiceTitle(row);
      const days = row.kind === 'PERIOD' && /^\d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}$/.test(row.label) ? row.label.split(' – ').map(day => formatDay(day,prof())).join(' – ') : null;
      if (row.kind === 'ACTION') return rightName(row.action_key,catalog);
      // A line of the budget is known by what it is for, for when and whose. What tells two apart comes first: a phone cuts the rest.
      const [owner,span] = row.kind==='BUDGET' ? (row.label ?? '').split(' · ') : [], word = keyWord('purpose_key',row.purpose_key);
      const line = row.kind==='BUDGET' ? [word ? t(word) : publicName(row.purpose_key?.replace(/[._]/g,' ')),span?.split(' – ').map(day=>formatDay(day,prof())).join(' – '),publicName(owner)].filter(Boolean).join(' · ') : null;
      if (brief) return line || days || publicName(row.name ?? row.label);
      if (line) return [num(index+1),line,row.state==='ACTIVE' ? null : label('ws.value.'+row.state,''),amountText(row.amount,row.currency,profile==='BN')].filter(Boolean).join(' · ');
      const action = Object.keys(catalog.ops).find(op => row.action_key && catalog.ops[op]?.action === row.action_key);
      const name = row.kind==='FORM' ? paperName(row) : row.kind==='UNIT' ? unitName(row.code) : row.kind==='DEVICE' ? deviceName(row) : row.reviewer_role ? label('ap.role.'+row.reviewer_role,t('ws.field.reviewer_role')) : ['ENTITY','SITE','BUSINESS','ITEM','UNIT'].includes(row.kind) && row.label ? row.label.split(' · ')[0]
        : row.kind === 'PROFILE' ? t('ap.btype.' + typeOf(row.label)) : row.name || row.form_name
          || (row.kind==='MEMBER' && entry.attempt?.draft?.who?.id===row.principal_id ? entry.attempt.draft.who.name : null)
          || (['MEMBER','GRANT','ASSIGNMENT'].includes(row.kind) && partOf(row.principal_id) ? label('ap.home.who.'+partOf(row.principal_id),'') : null)
          || (row.kind==='LOCATION' ? [label('ap.key.'+row.subkind,''),publicName(row.label)].filter(Boolean).join(' ') : null);
      const place = ['PLACE','MYGRANT'].includes(row.kind) && ['TENANT','BUSINESS','SITE','ENTITY'].includes(row.scope_kind)
        ? row.label?.split(' · ')[0] : null;
      const companies = row.kind==='PERIOD' ? entry.rows.treasury : row.kind==='APPROVAL' ? entry.rows.b04_books : null;
      const company = companies?.find(x => x.kind === 'ENTITY' && x.id === row.entity_id);
      const evidence = row.kind === 'EVIDENCE' ? t('ap.evidence') : null;
      if (nameKey(row) && publicName(name) && times.get(nameKey(row))?.size===1)
        return [num(index+1),publicName(name),['ACTIVE','CURRENT'].includes(row.state) ? null : label('ws.value.'+row.state,'')].filter(Boolean).join(' · ');
      return [num(index+1),publicName(name),publicName(place),
        label('ws.value.'+row.scope_kind,''),evidence,action ? rightName(row.action_key,catalog) : null,
        label('ws.value.'+row.kind,''),label('ws.value.'+row.state,''),amountText(row.kind === 'COMMITMENT' ? row.remaining : row.amount,row.currency,profile === 'BN'),
        company && publicName(humanLabel('b04_books',company)), row.revision != null ? t('ws.field.version')+' '+num(Number(row.revision)) : null,
        days ? null : formatDay(row.starts_on ?? row.effective_from ?? row.created_at,prof()), formatDay(row.ends_on,prof()), days].filter(Boolean).join(' · ');
    };
    // Nobody has to approve an amount alone: what was asked stands above the decision.
    const asked = plan.context?.[0]==='reviews' && r.record && opState(catalog,'review_subject')==='LIVE' ? subjectPanel(ws,r.record) : null;
    if (current.restore?.key===key) {
      const saved=current.restore;
      delete current.restore;
      if (saved.revision===revisions(entry.rows)) entry.attempt.draft=saved.draft;
    }
    const post=(op,body)=>{
      if (!active() || cache.get(key)!==entry || (masterOps.has(op) && masterState()!=='OPERATIONAL')) return null;
      if (op==='resolve_duplicate') entry.pendingCase={client:session,id:body.input.dedup_case_id};
      return session.post(op,body);
    };
    const signal=routeReads.signal;
    async function confirmValuation(body) {
      const here=()=>active() && !signal.aborted && cache.get(key)===entry;
      const reload=async()=>{
        let clock;
        const [home,staff,authority,status]=await Promise.all([
          read(ws,'business_home',{business_id:guide.business},date=>{ clock=Date.parse(date); }),read(ws,'staff'),
          read(ws,'my_authority',{actions:['GrantAuthority']}),read(ws,'status')]);
        if (!here() || !homeShape(home,{id:guide.business}) || !synthetic(status.rows?.[0],ws) ||
            !(Math.abs(clock-Date.parse(home.as_of))<15000) || Date.parse(home.as_of)<Date.parse(attempt.asOf)) return null;
        return {ws,home,facts:valuationFacts(guide,staff.rows,authority.rows,home.as_of)};
      };
      let answer;
      try {
        answer=await checkedValuation(guide,attempt.member,body,{active:here,reload,attempts,send:request=>post(r.op,request)});
        return answer;
      } catch {
        return null;
      } finally {
        if (!answer) attempt.stopped=true;
        if (here()) {
          delete current.homes;
          current.lists.clear();
        } else if (cache.get(key)===entry) cache.delete(key);
      }
    }
    // Several rights of one job are given on one page. The form below stays for a single right.
    const jobs=!guide && !attempt.home && ['grant_authority','grant_authority_below_root'].includes(r.op) ? jobSheet({data:entry.rows,route:r,ws,catalog,el,t,info,num,label,rowTitle,publicName,dhakaInstant,active,post,attempts,localTime:v=>formatAsOf(new Date(v),prof()),
      rightName:action=>rightName(action,catalog),state:entry.attempt,serverNow:entry.serverNow,readAt:async scope_id=>(await read({...ws,scope_id},'staff')).rows,redraw:draw,
      reload:()=>{ cache.delete(key); draw(); },home:business=>{ cache.delete(key); go({level:'b',business}); },changed:()=>{
        Object.assign(current,{dirty:true}); current.lists.clear(); delete current.homes;
        for (const [other,value] of cache) if (other!==key && !value.loading && !value.attempt?.busy && !value.attempt?.job?.busy) cache.delete(other);
      }}) : null;
    if (entry.attempt.job) return wrap(jobs || el('p',{role:'alert',text:t('ap.mstate.VERIFICATION_FAILED')}));
    const businessName=guide && current.businesses.find(x=>x.id===guide.business && x.workspace.tenant_id===guide.tenant)?.name;
    const review=guide ? el('section',{className:'ap-card'},el('strong',{text:t('ap.home.step.price_rule')+' · '+t('ap.home.who.CLERK')}),
      el('p',{text:displayName(businessName,'ap.screen.B01')+' · '+t('ap.job.company')}),
      el('ol',{},guide.missing.map((name,i)=>el('li',{text:rightName(name,catalog)+(i===0?' · '+t('ap.home.giveOpen'):'')})))) : null;
    const discard=r.op==='register_item' ? el('button',{type:'button',className:'ap-button ap-discard',text:t('ap.pick.close')+' · '+t('ap.screen.B06'),onclick:()=>{
      if (!active() || attempt.busy || attempt.done) return;
      cache.delete(key);
      go({...r,op:undefined,record:undefined});
    }}) : null;
    return wrap([asked,jobs,review].filter(Boolean), actionSheet({ first:op => opState(catalog,op)==='LIVE' ? link({...r,op,record:undefined},'ap-button',opLabel(op)) : null,serverNow:entry.serverNow,dhakaInstant,limited:possiblyLimited,makeUnit:opState(catalog,'publish_unit')==='LIVE' ? link({...r,hub:'ITEMS',screen:r.level==='o' ? undefined : 'B08',op:'publish_unit',record:undefined},'ap-button',opLabel('publish_unit')) : null,badge:chip('LIVE'), plan, spec, data:entry.rows, route:r, ws, catalog, marker, el, t, label, info, num, rowTitle,
      masterChoices:rows=>masterChoices(rows,ws,r),
      localTime:(v,year) => formatAsOf(new Date(v),prof(),year), active, post, state:entry.attempt, place, groups:registry.groups,
      attempts, confirmValuation, finished:attached => {
        if (current !== data) return;
        const pending=entry.pendingCase;
        if (pending) delete entry.pendingCase;
        if (entry.attempt.closedCase) {
          const id=entry.attempt.closedCase;
          if (cache.get(key)!==entry) return;
          cache.delete(key);
          if (pending?.client!==session || pending.id!==id || (r.record && r.record!==id)) return;
          if (!active() && !(r.record===id && pending.here?.())) return;
          resolutions.set(caseList+'/'+id,{closed:true,dedup_case_id:id});
          current.lists.delete(caseList);
          go({...r,op:'duplicates',record:undefined});
          return;
        }
        if (!entry.attempt.done) {
          if (active() && (!attached || guide)) draw();
          return;
        }
        if (entry.attempt.review) decisions.set([ws.tenant_id,ws.scope_id,plan.context[0]].join('/'),entry.attempt.review);
        current.dirty = true;
        current.lists.clear();
        // A second route may still be waiting on a picker. Its completion must retain the pending entry.
        for (const [other, value] of cache) {
          if (other !== key && !value.loading && !value.attempt?.busy && !value.attempt?.job?.busy) cache.delete(other);
        }
        if (entry.attempt.bookReceipt) {
          bookReceipts.set([ws.tenant_id,ws.scope_id,'b04_books'].join('/'),entry.attempt.bookReceipt);
          if (active()) { go({...r,op:'b04_books',record:undefined}); return; }
        }
        if (entry.attempt.resolution) {
          const saved = entry.attempt.resolution;
          resolutions.set([ws.tenant_id,ws.scope_id,'duplicates',saved.dedup_case_id].join('/'),saved);
          if (active()) { go({...r,op:'duplicates',record:undefined}); return; }
        }
        if (entry.attempt.siteId) void reloadSite();
        if (active()) { if (!attached || entry.attempt.masterReceipt || entry.attempt.captureId || entry.attempt.conversionId || entry.attempt.partyId || entry.attempt.workReceipt || entry.attempt.deviceReceipt || entry.attempt.roleReceipt || entry.attempt.review || entry.attempt.grant || r.op==='preview_activation') draw(); }
        else if (!parseRoute(location.hash).op) refresh();
      } }),discard);
  }

  function settingsPage(r, ws, catalog, bar) {
    const form = el('form',{ className:'ap-form' });
    const result = el('div',{ className:'ap-note',role:'status',text:t('ap.loading') });
    const keys = catalog.configuration_settings;
    const sheet=content=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,content))];
    if (!Array.isArray(keys) || keys.some(k=>typeof k!=='string' || !k || k.trim()!==k) ||
        new Set(keys).size!==keys.length) return sheet(failNote({failed:200},true));
    if (!keys.length) return sheet(el('p',{className:'ap-note',role:'status',text:t('ap.empty')}));
    const key = el('select',{ id:'ap-setting',required:true },el('option',{value:'',text:t('ap.choose')}),
      keys.map((k,i) => el('option',{ value:k,text:label('ap.setting.'+k,t('ws.field.setting_key')+' '+num(i+1)) })));
    const context = el('p');
    const extras = el('div');
    const submit = el('button',{ type:'submit',className:'ap-button',disabled:true,text:opLabel(r.op) });
    const at = el('input',{id:'ap-as-of',type:'datetime-local',step:1});
    const history = el('label',{className:'ap-field'},t('ap.historyTime'),at);
    form.append(context,history,el('label',{ className:'ap-field',for:key.id },t('ws.field.setting_key'),key),extras,submit,result);
    const mine = data;
    const client = session;
    const live = () => form.isConnected && data === mine && client === session;
    const ask = async (op,scope_id,input = {}) => {
      if (opState(catalog,op) !== 'LIVE' || catalog.ops[op].kind !== 'read') throw Error();
      const reply = await client.post(op,{tenant_id:ws.tenant_id,scope_id,input});
      if (reply?.status === 403) throw Object.assign(new Error('read'),{failure:{failed:403,code:reply.body?.code}});
      if (!live() || reply?.status !== 200 || !Array.isArray(reply.body?.rows)) throw Error();
      return reply;
    };
    let ready = false, unavailable = false, attrs = [], scope, ref, pair, stamp, serial = 0;
    let busy = false;
    function enable() {
      submit.disabled = !ready || busy || !!options.offline?.() || !keys.includes(key.value) ||
        key.value === 'tracking.dimension' || (key.value === 'attribute.schema' && !ref);
    }
    function clear() {
      serial++;
      busy = false;
      if (ready) result.replaceChildren();
      enable();
    }
    form.addEventListener('connectivity',enable);
    at.oninput = clear;
    function select() {
      extras.replaceChildren();
      ref = pair = null;
      clear();
      if (!key.value) return;
      extras.append(info(key.value));
      if (key.value === 'tracking.dimension' || (key.value === 'attribute.schema' && !attrs.length)) {
        extras.append(el('p',{ text:t(key.value === 'attribute.schema' && unavailable ? 'ws.err.unavailable' : 'ap.noPicker') }));
        submit.disabled = true;
      } else if (key.value === 'attribute.schema') {
        ref = el('select',{ id:'ap-attribute',required:true },el('option',{value:'',text:t('ap.choose')}),
          attrs.map((a,i) => el('option',{ value:a.id,'data-key':a.attribute_key,text:[num(i+1),label('ws.value.'+a.entity_kind,t('ws.configAttribute')),
            t('ws.field.version'),num(Number(a.version))].join(' · ') })));
        pair = el('input',{type:'checkbox'});
        const details = el('div');
        ref.onchange = () => details.replaceChildren(...(ref.value ? [info(attrs[ref.selectedIndex-1].attribute_key)] : []));
        extras.append(el('label',{className:'ap-field'},t('ws.configAttribute'),ref),details,
          el('label',{className:'ap-field'},pair,t('ws.configPair')));
      }
      enable();
    }
    key.onchange = select;
    extras.onchange = clear;
    void (async () => {
      if (!synthetic(data.markers.get(ws.tenant_id),ws)) throw Error();
      const ctx = await ask('work_context',ws.scope_id);
      const current = ctx.body.rows.find(x => x.kind === 'CURRENT');
      scope = current?.scope_id ?? ws.scope_id;
      if (typeof ctx.date !== 'string' || !Number.isFinite(Date.parse(ctx.date))) throw Error();
      stamp = new Date(ctx.date).toISOString();
      const display = current?.scope_kind !== 'LOCATION' && current?.label?.split(' · ')[0];
      context.append(t('ap.currentScope')+' · '+(publicName(display) ||
        label('ws.value.'+(current?.scope_kind ?? ws.scope_kind),t('ap.task')))+' · ',el('time',{id:'ap-clock',datetime:stamp,text:formatAsOf(new Date(stamp),prof())}),info([scope,current?.label].filter(Boolean).join(' · ')));
      const auth = await ask('my_authority',scope,{actions:['ResolveEffectiveConfiguration']});
      if (!auth.body.rows.some(x => x.action_key === 'ResolveEffectiveConfiguration' && x.allowed === true)) {
        result.replaceChildren(readMessage({status:403}));
        return;
      }
      const list = await ask('configuration',ws.scope_id).catch(() => null);
      unavailable = !list;
      attrs = (list?.body.rows ?? []).filter(a => a.scope_id === scope && UUID.test(a.id));
      ready = true;
      select();
    })().catch(e => { result.replaceChildren(e.failure ? failNote(e.failure) : t('ws.err.unavailable')); });
    form.onsubmit = async event => {
      event.preventDefault();
      if (!live() || submit.disabled || !ready || !keys.includes(key.value) || !form.reportValidity()) return;
      const instant = at.value ? dhakaInstant(at.value) : new Date(stamp);
      if (!instant) { result.textContent = t('ap.ambiguousTime'); return; }
      const request = ++serial;
      busy = true;
      const kinds = !ref ? [] : pair.checked ? ['attribute_key','entity_kind'] : ['attribute_key'];
      const input = {setting_key:key.value,selectors:kinds.map(kind => ({kind,record_ref:ref.value})),as_of:instant.toISOString()};
      submit.disabled = true;
      result.textContent = t('ap.loading');
      try {
        const {body} = await ask(r.op,scope,input);
        if (serial !== request) return;
        const [row] = body.rows;
        if (body.rows.length !== 1 || row.setting_key !== input.setting_key) throw Error();
        const reasons = (row.reason_keys ?? []).map(reason=>label('ws.value.'+reason,'')).filter(Boolean);
        result.replaceChildren(el('article',{id:'ap-resolution','data-state':row.state},
          el('h4',{text:label('ws.value.'+row.state,t('ap.empty'))}),
          el('dl',{},el('dt',{text:t('ws.field.as_of')}),
            el('dd',{},el('time',{datetime:input.as_of,text:formatAsOf(instant,prof(),'numeric')})),
            reasons.length ? [el('dt',{text:t('ws.field.reason_keys')}),el('dd',{text:reasons.join(' · ')})] : null,
            row.definition_version ? [el('dt',{text:t('ws.field.definition_version')}),el('dd',{},info(JSON.stringify(row),true))] : null)));
      } catch (e) { if (serial === request) result.replaceChildren(e.failure ? failNote(e.failure) : t('ws.err.unavailable')); }
      finally { if (serial === request) { busy = false; enable(); } }
    };
    return sheet(form);
  }

  // The connector's APPROVED rows are scoped to the caller and exclude consumed requests.
  // Do not infer eligibility from party, configuration or generic review permissions.
  function publicationPage(r,ws,place,catalog,bar) {
    if (options.languagePicker) bar.append(options.languagePicker());
    const source = 'master_attributes', request = 'request_attribute_publication', publish = 'publish_master_attribute';
    const asking = r.op===request, listing = r.op===source;
    const current = data;
    const key = [ws.tenant_id,ws.scope_id,routeHash(r)].join('/');
    const here = () => data===current && routeHash(parseRoute(location.hash))===routeHash(r);
    const ready = () => synthetic(current.markers.get(ws.tenant_id),ws) &&
      catalog?.ops?.[source]?.kind==='read' && opState(catalog,source)==='LIVE' && opState(catalog,r.op)==='LIVE';
    const title = opLabel(r.op);
    const wrap = (...kids) => [el('div',{className:'ap-shade'},el('section',{className:'ap-sheet','aria-label':title},bar,
      el('div',{className:'ap-form'},el('strong',{text:place}),...kids)))];
    if (!ready()) return wrap(chip('BUILT'),el('p',{className:'ap-note',text:t('ap.masterOff')}),
      el('button',{type:'button',className:'ap-button ap-held-control',disabled:true,text:title+' · '+t('ws.outcome.HELD')}));
    const cache = current.publications ??= new Map();
    const state = cache.get(key) ?? {};
    cache.set(key,state);
    const clock = () => state.now?.() ?? NaN;
    async function reload() {
      if (!here() || state.loading || state.busy || !ready()) return;
      state.loading=true;
      state.now=null;
      state.part=await readPart(ws,source,date=>{
        const time=Date.parse(date), start=performance.now();
        if (Number.isFinite(time)) state.now=()=>time+performance.now()-start;
      });
      if (current!==data) return;
      const grants=!state.done ? await actionFacts(ws,catalog,['PublishMasterAttribute']) : null;
      if (current!==data) return;
      const grant=grants?.rows?.[0];
      state.permissionFailed=!grant;
      state.allowed=grant?.allowed===true &&
        (grant.fact===undefined || ['ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'].includes(grant.fact)) &&
        (grant.valid_to==null ||
        (publicationInstant(grant.valid_to)!==null && Date.parse(grant.valid_to)>grants.now?.()));
      if (!state.allowed || [401,403].includes(state.part.failed)) {
        delete state.draft;
        if (current.restore?.key===key) delete current.restore;
      }
      state.at=new Date();
      state.loading=false;
      if (here()) draw();
    }
    if (!state.part && !state.loading) void reload();
    if (state.loading || state.busy) return wrap(el('p',{role:'status',text:t('ap.loading')}));
    const refreshButton = el('button',{className:'ap-button',type:'button',text:t('ap.retry'),onclick:reload});
    const receipt = state.receipt;
    const proof = receipt ? info([receipt.command_receipt_id,receipt.subject_ref,receipt.request_id].filter(Boolean).join(' · ')) : null;
    if (state.part.failed!==undefined) return wrap(receipt ? t('ap.masterWait') : null,proof,
      el('p',{role:'alert',text:t(state.part.failed===403?'ap.denied':'ws.err.unavailable')}),refreshButton);
    const rows = state.part.rows.filter(row=>row && row.scope_id===ws.scope_id &&
      (row.tenant_id===undefined || row.tenant_id===ws.tenant_id) && UUID.test(row.attribute_schema_id) && UUID.test(row.id) && row.action_key==='PublishMasterAttribute' &&
      ['mdm.party','mdm.item_variant'].includes(row.subject_kind) && typeof row.attribute_key==='string' &&
      row.attribute_key.trim() && publicationInstant(row.effective_from)!==null);
    const schemaFor = row=>rows.find(s=>s.state==='SCHEMA' && s.kind==='SCHEMA' && s.attribute_schema_id===row.attribute_schema_id &&
      s.attribute_key===row.attribute_key && s.subject_kind===row.subject_kind);
    const versions = rows.filter(row=>row.state==='ACTIVE' && row.kind==='VERSION' && /^[1-9]\d*$/.test(row.version));
    const eligible = row=>{
      const schema=schemaFor(row);
      return row.state==='APPROVED' && row.kind==='APPROVAL' && row.mine===true && row.used===false && schema && UUID.test(row.review_id) && Date.parse(row.effective_from)>clock() &&
        publicationInstant(row.effective_from)>=publicationInstant(schema.effective_from);
    };
    const choices = rows.filter(row=>asking ? row.state==='SCHEMA' && row.kind==='SCHEMA' : eligible(row));
    const name = row => publicName(row.attribute_key.replace(/[._]+/g,' ')) || t('ap.masterField');
    const kind = row => t(row.subject_kind==='mdm.party'?'ap.masterParty':'ap.masterItem');
    const when = row => formatAsOf(new Date(row.effective_from),profile==='BN'?{...prof(),numbering:'beng'}:prof(),'numeric');
    const card = row => el('article',{className:'ap-card ap-publication'},
      el('strong',{text:name(row)+' · '+kind(row)}),
      row.state==='ACTIVE' ? el('p',{text:t('ws.field.version')+' '+(profile==='BN'?String(row.version).replace(/\d/g,n=>'০১২৩৪৫৬৭৮৯'[n]):row.version)+' · '+t('ws.value.ACTIVE')}) : null,
      el('p',{text:t('ap.masterWhen')+' · '+when(row)+' · '+t('ap.dhaka')}),
      info([row.attribute_key,row.attribute_schema_id,row.review_id,row.subject_kind,row.scope_id].filter(Boolean).join(' · ')));
    const results = [el('h3',{text:t('ap.masterResults')}),...(versions.length?versions.map(card):[t('ap.empty')])];
    if (listing) return wrap(asOfRow(state.at,reload),[request,publish].filter(op=>state.allowed && opState(catalog,op)==='LIVE')
      .map(op=>link({...r,op},'ap-button',opLabel(op))),...results);
    if (state.done) {
      if (asking) return wrap(el('section',{role:'status',className:'ap-publication-result'},
        el('h3',{text:label('ws.value.'+receipt?.state,t('ap.saved'))}),el('p',{text:t('ap.masterSoon')}),proof),
        link({...r,op:source},'ap-button',t('ap.masterPage')),
        el('button',{className:'ap-button',type:'button',text:t('ap.masterRequest'),onclick:()=>{ cache.delete(key); draw(); }}));
      const match = versions.find(v=>v.id===receipt?.subject_ref && v.attribute_schema_id===state.input.attribute_schema_id &&
        v.subject_kind===state.input.subject_kind && v.attribute_key===state.attributeKey &&
        publicationInstant(v.effective_from)===publicationInstant(state.input.effective_from));
      return wrap(el('section',{role:'status',className:'ap-publication-result'},
        el('h3',{text:t(match?'ap.masterResults':'ap.masterWait')}),match ? card(match) : null,proof),
        asOfRow(state.at,reload),match ? el('button',{className:'ap-button',type:'button',text:t('ap.masterSelect'),
          onclick:()=>{ cache.delete(key); draw(); }}) : null);
    }
    if (!state.allowed) return wrap(el('p',{role:'alert',text:t(state.permissionFailed?'ws.err.unavailable':'ap.denied')}),refreshButton,...results);
    if (!Number.isFinite(clock())) return wrap(t('ws.err.unavailable'),refreshButton);
    const pickLabel=t(asking?'ap.masterChoose':'ap.masterSelect');
    const pick = el('select',{required:true,'aria-label':pickLabel},
      el('option',{value:'',text:t('ap.choose')}),choices.map((row,i)=>el('option',{value:String(i),
        text:num(i+1)+' · '+name(row)+' · '+kind(row)+' · '+when(row)})));
    const checked = el('div'), warning=el('p',{role:'alert',hidden:true});
    const submit = el('button',{className:'ap-button',type:'submit',disabled:true,text:title});
    const field = (name,type) => el('label',{className:'ap-field'},t('ws.field.'+name)+(type==='text'?'':' · '+t('ap.dhaka')),
      el('input',{type,name,required:true}),info(name));
    const form = el('form',{className:'ap-publication-form'},el('label',{className:'ap-field'},pickLabel,pick),
      checked,asking ? [field('effective_from','datetime-local'),field('reason','text'),field('valid_until','datetime-local')] : null,
      warning,submit);
    const update = () => {
      const row = choices[pick.value];
      checked.replaceChildren(...(row ? [card(row),asking ? null : el('p',{text:t('ap.masterReview')})].filter(Boolean) : []));
      submit.disabled = !row || !!options.offline?.() || !!state.busy || !!state.loading;
    };
    if (asking) {
      if (current.restore?.key===key) {
        const saved=current.restore;
        delete current.restore;
        if (rows.length===state.part.rows.length && saved.revision===revisions({schemas:state.part.rows}) &&
            (!saved.draft.schema || choices.some(row=>row.id===saved.draft.schema))) state.draft=saved.draft;
      }
      const draft=state.draft ??= {};
      for (const input of form.querySelectorAll('input')) {
        input.value=draft[input.name] ?? '';
        input.addEventListener('input',()=>{ draft[input.name]=input.value; });
      }
      const selected=choices.findIndex(row=>row.id===draft.schema);
      if (selected>=0) pick.value=String(selected);
      pick.addEventListener('change',()=>{ draft.schema=choices[pick.value]?.id; });
      update();
    }
    pick.addEventListener('change',update);
    form.addEventListener('connectivity',update);
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      const row = choices[pick.value];
      if (!row || submit.disabled || !form.isConnected || cache.get(key)!==state || !here() || !ready() || state.loading || state.busy || state.done || options.offline?.()) return;
      const {attribute_schema_id,subject_kind,scope_id,effective_from,review_id} = row;
      const error = message=>{ warning.hidden=false; warning.textContent=t(message); };
      const input={attribute_schema_id,subject_kind,scope_id,effective_from};
      if (asking) {
        const fields=new FormData(form);
        const start=dhakaInstant(fields.get('effective_from')), end=dhakaInstant(fields.get('valid_until'));
        if (!start || !end || start.getTime()<=clock() || end.getTime()<=clock() ||
            publicationInstant(start.toISOString())<publicationInstant(effective_from)) return error('ap.masterBounds');
        const reason=fields.get('reason').trim();
        if (!reason) return error('ws.err.invalid_request');
        Object.assign(input,{effective_from:start.toISOString(),valid_until:end.toISOString(),reason});
      } else {
        if (!eligible(row)) return error('ap.masterExpired');
        input.review_id=review_id;
      }
      state.input=input;
      state.attributeKey=row.attribute_key;
      pick.disabled=submit.disabled=true;
      const reply=await sendAttempt(state,(op,body)=>here() ? session.post(op,body) : null,r.op,ws,input,attempts);
      if (current!==data) return;
      if (state.done && state.result==='ap.saved') {
        state.receipt=reply.body.receipt;
        delete state.draft;
        current.lists.clear();
        for (const [other,entry] of cache) if (entry!==state && !entry.busy && !entry.done) cache.delete(other);
        if (!asking) state.part=null;
      } else {
        state.done=false;
        state.refused=reply?.status===403?'ap.denied':'ws.err.unavailable';
      }
      if (here() || (state.done && [source,request,publish].includes(parseRoute(location.hash).op))) draw();
    });
    return wrap(chip('LIVE'),asOfRow(state.at,reload),
      state.refused ? el('p',{role:'alert',text:t(state.refused)}) : null,
      choices.length ? form : el('p',{className:'ap-note',text:t(asking?'ap.masterNoSchema':'ap.masterNone')}),...results);
  }

  const editors=new Map();
  function loadEditor(r,bar,key,fetchModule) {
    const owner=data, address=routeHash(r);
    const active=()=>data===owner && routeHash(parseRoute(location.hash))===address;
    const host=el('p',{role:'status',text:t('ap.loading')});
    if (!editors.has(key)) editors.set(key,fetchModule());
    editors.get(key).then(module=>{
      editors.set(key,module);
      if (module.words) addWords(module.words);
      if (active() && host.isConnected) draw();
    },()=>{
      if (!active()) return;
      host.replaceChildren(t('ws.err.unavailable'),el('button',{className:'ap-button',text:t('ap.retry'),
        onclick:()=>{ editors.delete(key); draw(); }}));
    });
    return [bar,host];
  }
  const subjectLink = (r, catalog, row) => UUID.test(row.id ?? '') && opState(catalog,'review_subject')==='LIVE'
    ? link({...r,op:'review_subject',record:row.id},'ap-button',opLabel('review_subject')) : null;
  // What was asked, read when the page opens. The words for it live with the pages that ask.
  function subjectPanel(ws, id, actions) {
    const owner=data, signal=routeReads.signal, cache=data.subjects ??= new Map(), key=ws.tenant_id+'/'+id;
    const box=el('div',{className:'ap-subject-box','aria-live':'polite'});
    const show=()=>{
      const part=cache.get(key), view=editors.get('buying')?.subjectView;
      box.replaceChildren(part?.failed===403 ? el('p',{className:'ap-note',role:'note'},t('ap.desk.paperVoters'),info(['HTTP 403',part.code].filter(Boolean).join(' · ')))
        : part?.failed!==undefined ? failNote(part,true,'review_subject',()=>{ cache.delete(key); start(); })
        : part?.body && view ? view({el,t,profile,has:k=>lang.has(k),info,body:part.body,chart:part.chart,uuid:UUID,displayName,publicName:nameOf,unitName,code:codeText,day:value=>formatDay(value,prof()),
          stamp:value=>formatAsOf(new Date(value),prof(),'numeric'),money:(amount,currency)=>amountText(amount,currency,profile==='BN'),
          actions:actions?.(part.body) ?? []}) : el('p',{role:'status',text:t('ap.loading')}));
    };
    const start=async()=>{
      show();
      const part=cache.get(key);
      if (part && part.signal===signal && editors.get('buying')?.subjectView) return;
      try {
        if (!editors.has('buying')) editors.set('buying',import('./app-buying.js'));
        const [module,body]=await Promise.all([editors.get('buying'),read(ws,'review_subject',{request_id:id},undefined,signal)]);
        editors.set('buying',module);
        addWords(module.words);
        // The accounts of a list are read on their own. Whoever may not read them is told what is known without them.
        const lists=['RegisterRuleDefinition','PublishChartOfAccounts'].includes(body?.action_key) && opState(data.catalogs.get(ws.tenant_id),'charts')==='LIVE';
        const chart=lists ? await module.chartAsked(input=>read(ws,'charts',input,undefined,signal),body).catch(e=>{ if (failureOf(e).failed===403) return null; throw e; }) : null;
        cache.set(key,body?.request_id===id ? {body,chart,signal} : {failed:200,code:'shape'});
      } catch(e) {
        if (signal.aborted) return;
        if (!editors.get('buying')?.subjectView) editors.delete('buying');
        cache.set(key,failureOf(e));
      }
      if (owner===data && !signal.aborted) show();
    };
    void start();
    return box;
  }
  function formPage(r, b, place) {
    const source=data;
    const post=(op,body)=>source===data && routeHash(parseRoute(location.hash))===routeHash(r) ? session.post(op,body) : null;
    const catalog = b && data.catalogs.get(b.workspace.tenant_id);
    const design = designsFor(r.screen).includes(r.op);
    const state = design ? 'DESIGN' : opState(catalog, r.op);
    const back = r.hub === 'BUSINESS' && !r.screen && r.level !== 'o'
      ? { level: r.level, business: r.business, site: r.site, view: r.site ? undefined : 'sites' }
      : { ...r, op: undefined, tenant: undefined };
    const entry = catalog?.ops?.[r.op] ?? catalog?.explore?.ops?.[r.op];
    // A step of a page has no name of its own: the page's name stands there. Several rights given at once are a job, not an authority for a branch.
    const stepTitle=op=>opLabel([op,...Object.keys(deskOps).filter(x=>deskOps[x]===deskOps[op])].find(x=>opLabel(x)!==t('ap.task')) ?? op);
    const opened=b && data.actions.get([b.workspace.tenant_id,b.workspace.scope_id,routeHash(r)].join('/')), job=opened?.prefill?.job ?? opened?.attempt?.job, from=job?.business ?? (opened?.prefill?.home ?? opened?.attempt?.home)?.business;
    const title = [activationWrite,'master_attributes','request_attribute_publication','publish_master_attribute'].includes(r.op) ? opLabel(r.op) : design ? t('ap.design.' + r.op) : deskOps[r.op] ? stepTitle(r.op) : job ? t('ap.job.title') : label('ap.design.' + entry?.action, opLabel(r.op));
    // What was opened from the home of a business goes back there.
    const bar = appBar(r, title, from ? {level:'b',business:from} : back);
    if (!state) return [bar, el('p', { className: 'ap-note', text: t('ap.err.notFound') })];
    if (b && r.op==='review_subject' && state==='LIVE') return [el('div',{className:'ap-shade'},el('section',{className:'ap-sheet','aria-label':title},bar,
      el('div',{className:'ap-form ap-desk'},el('strong',{text:place}),r.record ? subjectPanel(b.workspace,r.record,body=>
        (body.mine ? ['withdraw_request'] : ['review_approve','review_reject','review_return','review_acknowledge'])
          .filter(op=>['SUBMITTED','PENDING'].includes(body.state) && opState(catalog,op) && !(op==='review_approve' && body.involved===true))
          .map(op=>link({...r,op,screen:body.mine ? 'O07' : 'O06'},'ap-button',opLabel(op))))
        : el('p',{},t('ap.desk.pickRequest'),' ',link({level:'o',hub:'APPROVALS',screen:'O06'},'ap-button',t('ap.screen.O06'))))))];
    if (b && [activationRead,activationWrite].includes(r.op)) {
      const ws=b.workspace, owner=data;
      const activationPage=editors.get('activation')?.activationPage;
      if (!activationPage) return loadEditor(r,bar,'activation',()=>import('./app-activation.js'));
      return activationPage({ws,r,bar,place,el,info,chip,read,post,
        active:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),
        activationOpen:()=>owner===data && [activationRead,activationWrite].includes(parseRoute(location.hash).op),
        clearLists:()=>owner.lists.clear(),cache:data.activations ??= new Map(),catalog,marker:data.markers.get(ws.tenant_id),
        options,draw,asOfRow,t,label,num,uuid:UUID,stamp:value=>formatAsOf(new Date(value),prof(),'numeric'),
        publicName,profileName:key=>t('ap.btype.'+typeOf(key)),attempts});
    }
    if (b && r.op===packRead) {
      const ws=b.workspace, owner=data;
      const packPage=editors.get('activation')?.packPage;
      if (!packPage) return loadEditor(r,bar,'activation',()=>import('./app-activation.js'));
      return packPage({ws,r,bar,place,el,info,chip,read,active:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),
        cache:data.activations ??= new Map(),catalog,options,draw,asOfRow,t,label,num,uuid:UUID,publicName,
        stamp:value=>formatAsOf(new Date(value),prof(),'numeric')});
    }
    if (b && ([placesRead,intentRead,intentWrite,stageRead,stageWrite].includes(r.op) || evidencePair(r.op))) {
      const ws=b.workspace, owner=data;
      const evidencePage=editors.get('evidence')?.evidencePage;
      if (!evidencePage) return loadEditor(r,bar,'evidence',()=>import('./app-evidence.js'));
      return evidencePage({el,t,info,ws,r,place,bar,entity:data.parents.get(ws.tenant_id+'/'+r.business),historyOpen:(op=intentRead)=>data===owner && parseRoute(location.hash).op===op,cache:data.evidence ??= new Map(),read,
        post,draw,active:()=>data===owner && routeHash(parseRoute(location.hash))===routeHash(r),
        chip,marker:data.markers.get(ws.tenant_id),catalog,options,asOfRow,uuid:UUID,displayName,
        stamp:value=>formatAsOf(new Date(value),prof(),'numeric'),groups:registry.groups,attempts,dhakaInstant,num});
    }
    if (b && [requestOp,optionsOp,resultsOp].includes(r.op)) {
      const ws=b.workspace, owner=data;
      const current=()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r);
      const purchasePage=editors.get('buying')?.purchasePage;
      if (!purchasePage) return loadEditor(r,bar,'buying',()=>import('./app-buying.js'));
      return purchasePage({el,t,info,num,ws,r,bar,place,catalog,marker:data.markers.get(ws.tenant_id),
        read,post,current,draw,chip,asOfRow,uuid:UUID,
        displayName,unitName,validRequestQuantity,latinDigits,dhakaInstant,
        stamp:value=>formatAsOf(new Date(value),prof(),'numeric'),
        digits:value=>profile==='BN'?value.replace(/\d/g,n=>'০১২৩৪৫৬৭৮৯'[n]):value,
        purchaseOpen:()=>owner===data && [requestOp,optionsOp,resultsOp].includes(parseRoute(location.hash).op),
        attempts,groups:registry?.groups,signal:routeReads.signal,options,cache:data.purchases ??= new Map()});
    }
    if (b && deskOps[r.op] && deskReady(catalog,r.op) && !(['publish_unit','publish_conversion'].includes(r.op) && opState(catalog,r.op)!=='LIVE') && synthetic(data.markers.get(b.workspace.tenant_id),b.workspace)) {
      const ws=b.workspace, owner=data;
      const selling=salesPages.includes(deskOps[r.op]);
      const deskPage=selling ? editors.get('sales')?.salesPage : editors.get('buying')?.deskPage;
      if (!deskPage) return selling ? loadEditor(r,bar,'sales',()=>import('./app-sales.js')) : loadEditor(r,bar,'buying',()=>import('./app-buying.js'));
      const rows=(data.initial.get(ws.tenant_id)?.hierarchy?.rows ?? []);
      const own=r.business ?? (list=>list.length===1 ? list[0].id : undefined)(data.businesses.filter(x=>x.workspace.tenant_id===ws.tenant_id));
      if (r.op==='publish_conversion') checkPack(ws,r);
      return deskPage({el,t,profile,has:key=>lang.has(key),info,num,ws,r,bar,place,catalog,read,post,
        current:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),draw,chip,asOfRow,uuid:UUID,displayName,publicName:nameOf,unitName:r.op==='publish_conversion'?unitChoice:unitName,
        validRequestQuantity,latinDigits,dhakaInstant,activeSuppliers,requestGoods,itemConversions,limited:possiblyLimited,code:codeText,
        stamp:value=>formatAsOf(new Date(value),prof(),'numeric'),money:(amount,currency)=>amountText(amount,currency,profile==='BN'),day:value=>formatDay(value,prof()),
        // The business of this page, or the only one of the company; its home says whose turn it is.
        business:own,home:own && homeReady(catalog) ? {level:'b',business:own} : null,
        entity:data.parents.get(ws.tenant_id+'/'+r.business),entities:rows.filter(x=>x?.kind==='ENTITY' && UUID.test(x.id)),sites:b.sites ?? data.businesses.filter(x=>x.workspace.tenant_id===ws.tenant_id).flatMap(x=>x.sites ?? []),
        attempts,signal:routeReads.signal,options,languagePicker:options.languagePicker,cache:data.desks ??= new Map(),
        open:(route,text)=>link(route,'ap-button',text),go:route=>{ location.hash=routeHash(route); }});
    }
    if (b && ['publish_master_attribute','request_attribute_publication','master_attributes'].includes(r.op)) return publicationPage(r,b.workspace,place,catalog,bar);
    const spec = registry?.operations?.[r.op];
    const meta = catalog?.ops?.[r.op] ?? catalog?.explore?.ops?.[r.op];
    if (b && [reactivationRead,reactivationWrite].includes(r.op)) {
      const ws=b.workspace, owner=data;
      const reactivationPage=editors.get('reactivation')?.reactivationPage;
      if (!reactivationPage) return loadEditor(r,bar,'reactivation',()=>import('./app-reactivation.js'));
      return reactivationPage({ws,r,bar,place,el,info,chip,read,post,
        active:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),
        readOpen:()=>owner===data && parseRoute(location.hash).op===reactivationRead,
        cache:data.reactivations ??= new Map(),catalog,marker:data.markers.get(ws.tenant_id),
        options,draw,asOfRow,t,num,uuid:UUID,publicName,stamp:value=>formatAsOf(new Date(value),prof(),'numeric'),attempts});
    }
    if (b && [scenarioRead,scenarioWrite,impactRead,impactWrite,trackingRead,trackingWrite].includes(r.op)) {
      const ws=b.workspace, owner=data;
      const scenarioPage=editors.get('scenario')?.scenarioPage;
      if (!scenarioPage) return loadEditor(r,bar,'scenario',()=>import('./app-scenarios.js'));
      return scenarioPage({ws,bar,place,el,info,chip,read,business:r.business,targets:data.trackingTargets ??= new Map(),post,
        active:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),
        dhakaInstant,historyOpen:()=>owner===data && [scenarioRead,impactRead,trackingRead,trackingWrite,impactWrite].includes(parseRoute(location.hash).op),
        cache:data.scenarios ??= new Map(),marker:data.markers.get(ws.tenant_id),attempts,op:r.op,
        options,draw,asOfRow,t,num,uuid:UUID,publicName,stamp:value=>formatAsOf(new Date(value),prof(),'numeric')});
    }
    if (b && [projectionRead,projectionWrite,reportWrite,metricWrite].includes(r.op)) {
      const ws=b.workspace, owner=data;
      const projectionPage=editors.get('projection')?.projectionPage;
      if (!projectionPage) return loadEditor(r,bar,'projection',()=>import('./app-projections.js'));
      return projectionPage({ws,discover:reportState(catalog,'projection_choices')==='LIVE',bar,place,el,info,chip,read,business:r.business,writing:r.op===projectionWrite,publishing:r.op===reportWrite || r.op===metricWrite,metricMode:r.op===metricWrite,
        post,attempts,
        active:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),
        readOpen:()=>owner===data && [projectionRead,projectionWrite,reportWrite,metricWrite].includes(parseRoute(location.hash).op),
        cache:data.projections ??= new Map(),marker:data.markers.get(ws.tenant_id),
        options,draw,asOfRow,t,num,uuid:UUID,publicName,stamp:value=>formatAsOf(new Date(value),prof(),'numeric')});
    }
    if (b && [subjectRead,subjectWrite].includes(r.op)) {
      const ws=b.workspace, owner=data;
      const subjectPage=editors.get('subjects')?.subjectPage;
      if (!subjectPage) return loadEditor(r,bar,'subjects',()=>import('./app-subjects.js'));
      return subjectPage({ws,bar,place,el,info,chip,read,post,
        active:()=>owner===data && routeHash(parseRoute(location.hash))===routeHash(r),
        listOpen:()=>owner===data && parseRoute(location.hash).op===subjectRead,
        cache:data.subjects ??= new Map(),catalog,marker:data.markers.get(ws.tenant_id),
        options,draw,asOfRow,t,label,attempts,registry,writing:r.op===subjectWrite});
    }
    if (state === 'LIVE' && r.op === 'resolve_effective_configuration') return settingsPage(r,b.workspace,catalog,bar);
    if (!design && meta?.kind === 'read') return recordPage(r, b.workspace, place);
    if (state === 'LIVE' && b && r.op === 'enroll_device') return recordPage({...r,op:'devices',record:undefined},b.workspace,place);
    if (state === 'LIVE' && b && !r.screen?.startsWith('P')) {
      const marker = data.markers.get(b.workspace.tenant_id);
      const plan = actionPlan(r.op,spec,catalog,marker,b.workspace);
      if (plan) return commandForm(r,b,place,plan,spec,catalog,marker,bar);
      // Center H-21.38 (1): a form that could only ask for an id nobody knows is not offered. The page says what is missing.
      if (meta?.kind==='command' && ['add_member','grant_support'].includes(r.op)) return [el('div',{className:'ap-shade'},el('section',{className:'ap-sheet','aria-label':title},
        bar,el('p',{className:'ap-note',role:'status',text:t('ap.key.needNames')}),info(r.op)))];
    }
    // Operation variants are authoritative. A design schema is for inspection only.
    const command = design ? r.op : spec?.action ?? entry?.action;
    const fields = spec?.fields?.length ? spec.fields : registry?.commands?.[command]?.fields ?? [];
    const result = el('div', { className: 'ap-note', role: 'status', hidden: true });
    const explain = e => {
      e.preventDefault();
      result.hidden = false;
      if (design) result.textContent = t('ap.designWhy');
      else {
        const reason = meta?.outcome === 'HELD' ? 'HELD' : meta?.outcome === 'REAL_ONLY' ? 'REAL_ONLY' : 'NOT_DEPLOYED';
        const why = reason === 'HELD' ? label('ws.hold.' + meta.reason, t('ws.holdUnnamed'))
          : reason === 'REAL_ONLY' ? t('ws.explore.realOnly') : t('ws.explore.notDeployed');
        result.textContent = [t('ap.form.notLive'), why, t('ws.explore.unlock.' + reason)].join(' ');
      }
      result.scrollIntoView?.({ block: 'nearest' });
    };
    const heldBooks = meta?.outcome==='HELD' && ['b04_post_journal','b04_reverse_journal','b04_register_chart_definition','b04_publish_fx_rate'].includes(r.op);
    const heldControl = heldBooks || meta?.outcome === 'HELD' && ['b04_consume_commitment','stage_opening','approve_opening','register_identity_crosswalk',
      'resolve_duplicate_distinct','publish_form_version','capture_with_evidence','offline_replay','register_item_variant','register_item_alias','retire_master_identity',
      'publish_unit','register_barcode_scheme','register_barcode_pack','register_barcode_variant','register_party_person','register_party_alias','register_party_contact','publish_master_attribute',
      'return_request','adopt_request','suspend_tenant','resume_tenant','define_attribute_reference',
      'define_attribute_units','enable_tracking',...packWrites,'publish_configuration_assignment','reset_configuration_assignment','activate_profile'].includes(r.op);
    const form = el('form', { className: 'ap-form', novalidate: true, onsubmit: explain },
      el('div', { className: 'ap-field-title' }, chip(state), info([r.op, meta?.reason].filter(Boolean).join(' · '))),
      heldBooks ? el('p',{className:'ap-note',role:'note'},el('strong',{text:t('ws.provisionalMark')}),' ',t('ws.provisional')) : null,
      heldControl ? el('div',{className:'ap-note'},
        el('button',{className:'ap-button ap-held-control',type:'button',disabled:true,text:title+' · '+t('ws.outcome.HELD')}),
        el('p',{text:label('ws.hold.'+meta.reason,t('ws.holdUnnamed'))})) : null,
      fields.length ? null : el('p', { text: t('ap.noLayout') }));
    let draft;
    if (b && r.op==='b04_record_purchase_request' && state==='BUILT') {
      // No local storage. A new session, reload or workspace refresh drops this held draft.
      const drafts=data.demandDrafts ??= new Map();
      const key=JSON.stringify([b.workspace.tenant_id,b.workspace.scope_id,r.business,r.site]);
      if (!drafts.has(key)) drafts.set(key,{selected:r.site ?? '',bySite:new Map()});
      const scope=drafts.get(key);
      const selected=scope.selected;
      if (!scope.bySite.has(selected)) scope.bySite.set(selected,{
        site_id:selected,
        selectSite(id) {
          if (r.site || (id && !b.sites?.some(s=>s.id===id))) return;
          scope.selected=id;
          draw();
          document.getElementById('ap-field-0')?.focus();
        }
      });
      draft=scope.bySite.get(selected);
      if (options.languagePicker) bar.append(options.languagePicker());
      form.append(el('p',{className:'ap-note',text:t('ap.buy.draft')}));
    }
    for (const [i, key] of (registry?.groups ?? []).entries()) {
      const inputs = fields.flatMap((f, j) => f[2] === i ? [previewField(f, b, j, r.site, r.screen, command, r.record, draft)] : []);
      form.append(el('fieldset', {}, el('legend', { text: t('ux.formGroup.' + key) }),
        i === 0 ? el('p', { text: place }) : null, inputs.length ? inputs : i ? el('small', { text: t('ap.noneFields') }) : null));
    }
    if (state === 'LIVE') form.append(el('p', { className: 'ap-note', text: t('ap.pending') }));
    form.append(
      el('button', { className: 'ap-button', type: heldBooks ? 'button' : 'submit', ...(heldBooks ? { onclick:explain } : {}), disabled: state === 'LIVE', text: t('ap.check') }), result);
    return [el('div', { className: 'ap-shade' }, el('section', { className: 'ap-sheet', 'aria-label': title,
      onkeydown: e => { if (e.key === 'Escape') go(back); } }, bar, form))];
  }
  const listContext=r=>[r.level,r.business,r.site,r.tenant].join('/');
  function draw() {
    if (!root) return;
    // A response may finish behind the picker. Defer only for this exact view.
    if (picker) {
      if (picker.modal.open && picker.owner===data && picker.session===session &&
          picker.address===location.hash && picker.profile===profile) {
        picker.redraw=true;
        return;
      }
      picker.modal.close();
      picker=null;
    }
    document.querySelector?.('header .ap-context')?.remove();
    document.querySelector?.('header .ap-find')?.remove();
    if (!session) { root.hidden = true; root.replaceChildren(); return; }
    root.inert=false;
    if (returning) {
      root.hidden=false;
      root.replaceChildren(el('p',{role:failed?'alert':'status',
        text:failed?(t('ap.fig.error') || SAFE_FAILURE[profile].status):options.loadingText?.() ?? t('ap.loading')}));
      if (failed) root.append(el('button',{type:'button',className:'ap-button',text:t('ap.retry') || SAFE_FAILURE[profile].retry,
        onclick:()=>{ suspend(); options.recheck?.(); }}));
      return;
    }
    root.hidden = false;
    if (!lang) {
      // The app's texts could not load: the built-in safe text, never a blank page or a raw key.
      const safe = SAFE_FAILURE[profile] ?? SAFE_FAILURE.EN;
      root.replaceChildren(el('div', { className: 'ap-page' }, el('p', { className: 'ap-note', role: 'alert', text: safe.status }),
        el('button', { type: 'button', className: 'ap-button', text: safe.retry, onclick: () => { bundles = null; void this_.setProfile(profile); } })));
      return;
    }
    root.hidden = false;
    const r = parseRoute(location.hash);
    // A post-write refresh temporarily has no place. Only the fresh hierarchy
    // may resolve a More tap, and only for the same visit and signed-in user.
    if (pendingMore && (data || !loading)) {
      const intent=pendingMore;
      pendingMore=null;
      if (intent.session===session && intent.version===version && intent.address===location.hash &&
          data?.figures.hierarchy.kind==='count' && holds(data,r)) {
        go({level:r.level,business:r.business,site:r.site,hub:'MORE'});
        return;
      }
    }
    if (data) data.listContext ??= listContext(r);
    if (data && data.openExtra!==routeHash(r)) data.openExtra=null;
    if (data?.search) {
      const op=r.op ?? MENU.find(row=>row.id===r.screen)?.ops[0];
      if (routeHash({...r,op,record:undefined})!==data.search.address) data.search=null;
    }
    let page, renderedWorkspace;
    if (!data && r.hub === 'MORE') page = [appBar(r,t('ap.nav.more'),{level:'o'}),account(),stateBlock()];
    else if (r.level === 'o') {
      const ws = ownerSeat(r);
      if (!data) page = ownerBoard(r);
      else if (r.op && designsFor(r.screen).includes(r.op)) page = formPage(r, null, t('ap.board.title'));
      else if (r.op && ws) {
        renderedWorkspace = ws;
        page = formPage(r, { workspace: ws }, displayName(ws.name));
      }
      else if (r.hub) page = modulePage(r, null, t('ap.board.title'));
      else page = [...ownerBoard(r), directory(r)];
    }
    else if (r.hub === 'MORE' && !r.screen && !findBusiness(r)) page = [account(), directory({level:'o',hub:'MORE'})];
    else if (!data) page = [appBar(r, t('ap.board.title'), { level: 'o' }), stateBlock()];
    else if (data.figures.hierarchy.kind !== 'count') {
      // The business list could not be read (or is not live): say so with the reason, never 'not found' and never an empty board.
      const f = data.figures.hierarchy;
      page = [appBar(r, t('ap.board.title'), { level: 'o' }), f.kind === 'error' ? failNote(f, true, 'hierarchy') : el('p', { className: 'ap-note', text: t(f.kind === 'off' ? 'ap.fig.off' : 'ap.err.notFound') })];
    } else {
      const b = findBusiness(r), s = b && r.site ? b.sites.find(x => x.id === r.site) : null;
      if (!b || (r.site && !s)) page = [appBar(r, t('ap.board.title'), { level: 'o' }), el('p', { className: 'ap-note', text: t('ap.err.notFound') })];
      else {
        renderedWorkspace = b.workspace;
        try { localStorage.setItem(LAST,b.workspace.tenant_id); } catch { /* This visit only. */ }
        const place = [displayName(b.name,'ap.screen.B01'),s && displayName(s.name,'ap.site')].filter(Boolean).join(' · ');
        page = r.op ? formPage(r, b, place) : r.hub ? (MENU.some(x => x.group.toUpperCase() === r.hub) || ['PACKS','MORE'].includes(r.hub) ? modulePage(r, b, place) : hubPage(r, b, place)) : s ? siteBoard(r, b, s) : r.view === 'sites' ? sitesPage(r, b) : businessBoard(r, b);
      }
    }
    // Keep the requested URL for retry, but never build shortcuts from an
    // unresolved business/site pair. Home and Back both reach the owner board.
    const navigation = r.level === 'o' || renderedWorkspace ? r : { level: 'o' };
    headerTools(navigation);
    root.replaceChildren(el('div', { className: 'ap-page' }, page), bottomBar(navigation, navigation === r, loading && !data && r.level!=='o'));
    // UI-00: certify the selected tenant, or every visible root on a shared board.
    const scopes = renderedWorkspace ? [renderedWorkspace] : session.workspaces.filter(ws => ws.scope_kind === 'TENANT');
    if (data && scopes.length && scopes.every(ws => synthetic(data.markers.get(ws.tenant_id),ws))) {
      const banner = el('strong',{className:'ap-env',role:'note','data-environment':'DEMO',text:t('ws.demoMark')});
      const surface = root.querySelector('.ap-sheet') ?? root.querySelector('.ap-page');
      const bar = surface.querySelector('.ap-bar');
      if (bar) bar.after(banner); else surface.prepend(banner);
    }
    if (data && renderedWorkspace && r.screen==='O07' && !synthetic(data.markers.get(renderedWorkspace.tenant_id),renderedWorkspace))
      (root.querySelector('.ap-sheet') ?? root.querySelector('.ap-page')).prepend(
        el('strong',{className:'ap-env',role:'note','data-environment':'UNVERIFIED',text:t('ws.envUnverified')}));
    root.lang = lang.lang;
    if (focusSearch) {
      focusSearch = false;
      root.querySelector?.('.ap-search')?.focus();
    }
    if (r.op) root.querySelector?.('.ap-sheet .ap-back')?.focus();
  }
  // Only update the attached sheet. Redrawing would discard unsent inputs.
  globalThis.addEventListener?.('keydown',event=>{
    if (root.hidden || !session || returning || picker || event.defaultPrevented || event.isComposing ||
        !(event.ctrlKey || event.metaKey) || event.key?.toLowerCase()!=='k' ||
        event.target?.closest?.('form,[contenteditable],input,textarea,select') ||
        root.querySelector?.('.ap-sheet,dialog[open]')) return;
    const find=document.querySelector?.('header .ap-find');
    if (find) { event.preventDefault(); find.click(); }
  });
  const connectivity = () => {
    root.querySelector?.('.ap-sheet .ap-publication-form')?.dispatchEvent(new Event('connectivity'));
    root.querySelector?.('.ap-sheet .ap-form')?.dispatchEvent(new Event('connectivity'));
    for (const panel of root.querySelectorAll?.('.ap-support,.ap-work-index,.ap-purchase form,.ap-demand-review') ?? []) panel.dispatchEvent(new Event('connectivity'));
  };
  globalThis.addEventListener?.('online', connectivity);
  globalThis.addEventListener?.('offline', connectivity);
  globalThis.addEventListener?.('hashchange', () => {
    pendingMore=null;
    if (returning) {
      delete returning.form; delete returning.expiredGrant;
      if (session) void load();
      return;
    }
    if (data) { delete data.expiredGrant; delete data.restore; delete data.returnedForm; delete data.firstStock; }
    const active=document.activeElement;
    const focusHome=keyboardHomes.delete(active) && active.hash===location.hash;
    const next=parseRoute(location.hash);
    const contextKey=listContext(next);
    const kept=part ?? data;
    if (kept && kept.listContext!==contextKey) {
      kept.lists.clear();
      kept.listContext=contextKey;
    }
    // The home is read anew each time it is opened: a step may have been done in between.
    if (kept) { delete kept.ledgerView; delete kept.homes; }
    // A Home confirmation belongs to this visit, not a future visit to O08.
    for (const [key,entry] of kept?.actions ?? []) {
      const a=entry.attempt;
      if (a?.guide || a?.home || a?.job?.business) {
        if (a.busy || a.job?.busy) entry.expired=true;
        else kept.actions.delete(key);
      }
    }
    routeReads.abort();
    routeReads=new AbortController();
    pending.clear();
    for (const [key,entry] of kept?.lists ?? []) if (entry.signal?.aborted) kept.lists.delete(key);
    // Re-check permissions and fresh approvals on re-entry. Preserve pending writes and their receipts.
    for (const [key,entry] of kept?.publications ?? []) {
      if (!entry.busy && !entry.done && !entry.loading) kept.publications.delete(key);
    }
    if (part) data=holds(part,next) ? part : null;
    if (kept?.dirty) refresh(); else draw();
    globalThis.scrollTo?.(0, 0);
    if (focusHome && data && (next.level==='o' || holds(data,next))) focusPlace();
  });

  // Transfer text only for a profile redraw. Never restore stock from storage
  // or carry a snapshot into a fallback scope if permission is refused.
  function redrawLanguage() {
    const state=stockFilters.get(root?.querySelector?.('.ap-report'));
    if (!state) return redrawWithItemFilter();
    if (state.composing) { state.deferred=true; return; }
    const {field,...metadata}=state;
    if (!field) languageStock=state; // another language while the fresh read is pending
    else if (field.value) languageStock={...metadata,query:field.value,
      selection:document.activeElement===field ? [field.selectionStart,field.selectionEnd,field.selectionDirection] : null};
    try { draw(); } finally { languageStock=null; }
  }

  // Language and delayed Add checks replace the list DOM. Transfer a query only
  // between the same live read and address, never through URL or storage.
  function redrawWithItemFilter() {
    const input=root?.querySelector?.('input.ap-search');
    const field=itemFilters.get(input);
    if (!field || !data || !session || !lang) return draw();
    if (field.composing) { field.deferred=true; return; }
    const focused=document.activeElement===input;
    redrawFilter={...field,value:input.value};
    try { draw(); } finally { redrawFilter=null; }
    const next=root.querySelector('input.ap-search');
    const target=itemFilters.get(next);
    if (focused && target && target.part===field.part && target.address===field.address) {
      next.focus({preventScroll:true});
      next.setSelectionRange(input.selectionStart,input.selectionEnd,input.selectionDirection);
    }
  }

  const this_ = {
    suspend,
    connect(next) {
      if (next!==session) pendingMore=null;
      const was = session;
      if (next?.renewed && !returning) returning={address:location.hash};
      const same=next && Array.isArray(next.workspaces) &&
        (returning?.principal ?? (was && workspaceKey(was)))===workspaceKey(next);
      if (!same) {
        attempts=new Map(); decisions.clear(); resolutions.clear(); bookReceipts.clear();
        if (returning) delete returning.form;
      }
      if (!next) returning=null;
      session = next && Array.isArray(next.workspaces) && next.workspaces.length && typeof next.post === 'function' ? next : null;
      // The same signed-in workspaces again (a page refresh check): keep what was read, redraw only (review of #196, MUST 1).
      if (!returning && session && was && same) {
        if (data) { draw(); return; }
        if (loading) return;
      }
      if (!next) try { localStorage.removeItem(LAST); } catch { /* Nothing was kept. */ }
      invalidateReads(); loading=false; data = null; part = null; failed = null; ++version;
      if (session && profile) void load(); else draw();
    },
    async setProfile(id) {
      if (!isProfileId(id)) return;
      if (profile===id && session && (loading || (lang && (data || failed)))) return;
      const changed=profile!==id;
      profile = id;
      if (changed && returning && session) { void load(); return; }
      // Texts are fetched only for a signed-in session with workspaces: a visitor who is not signed in loads nothing extra.
      if (!session) { if (lang && lang.profile !== id) lang = null; return; }
      if (!data && !loading && !failed && !lang) return load();
      try { const b = await loadBundles(); if (profile !== id) return; lang = createLanguage(b, id); }
      catch { lang = null; }
      if (session && lang && !data && !loading && !failed) void load(); else redrawLanguage();
    },
    go,
  };
  return this_;
}
