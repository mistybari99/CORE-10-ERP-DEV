// Workspace console route (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed): POST /api/v1/workspace/<op>.
// It exists only when a server wires in trusted dependencies (createApp(..., {workspaceConsole})); the default server keeps every /api/v1
// path denied. The route decides NOTHING about business or authority: it checks the request SHAPE, refuses commands whose server outcome is
// HELD or REAL_ONLY before any database call (so a disabled control in the browser is also refused here), forwards a supported request to
// the injected adapter (every adapter call is an api.* function that re-proves the verified subject's authority), and turns a refusal into a
// plain code. The body carries only tenant_id, scope_id, input (the op's typed fields) and, for commands, the caller's idempotency_key.
// Responses: read -> {rows|...}; command -> {status: COMMITTED | REPLAYED, receipt}; refusal -> {code, reason?}. No database text leaks.
import {isUuid} from './contract.ts';
import {R, type OpSpec, type Rule} from './ops-spec.ts';
export type {OpSpec, Outcome} from './ops-spec.ts';
import {ARTIFACT_OPS,EVIDENCE_OPS} from './ops-evidence.ts';
import {OPENING_STAGING_OPS,validOpeningMappings} from './ops-opening-r1.ts';
import {WORKSPACE_OPS, CONFIGURATION_KEYS} from './ops-workspace.ts';
import {MASTER_OPS} from './ops-master.ts';
import {METHOD_OPS} from './ops-methods.ts';
import {CAPTURE_OPS} from './ops-capture.ts';
import {REVIEW_OPS, REQUEST_OPS} from './ops-review.ts';
import {ORGANIZATION_OPS} from './ops-organization.ts';
import {MEMBERSHIP_OPS} from './ops-membership.ts';
import {TREASURY_OPS} from './ops-treasury.ts';
import {LEDGER_OPS, balancedLines, validAccountNames} from './ops-ledger.ts';
import {STOCK_OPS, validIssueLines, validCountLines,validTransferLines,validArrivalLines} from './ops-stock.ts';
import {PRODUCTION_OPS, validUseLines, validMadeLines, validSpoiledLines} from './ops-production.ts';
import {REPORT_OPS} from './ops-reports.ts';
import {MANUAL_PURCHASE_OPS,validPurchaseLines} from './ops-manual-purchase.ts';
import {PURCHASING_OPS, validOrderLines, validReceiptLines,validBoughtLines, validInvoiceLines,validSupplierReturnLines, validCreditLines} from './ops-purchasing.ts';
import {SALES_OPS, validPriceLines, validReturnLines, validSaleLines, validSellFrom} from './ops-sales.ts';
import {PAYMENTS_OPS, paysOneThing, paysABill, usesOneSource, validPaymentLines} from './ops-payments.ts';
import {COSTING_OPS} from './ops-costing.ts';
import {FUNDING_OPS} from './ops-funding.ts';
import {CONSOLIDATION_OPS} from './ops-consolidation.ts';

// The outcome of every command follows the merged matrices: governance/B03.json#package_gate.exit.outcome_matrix (B03) and the B02 writers
// with their iam.grantable_action registry state (B02). Changing an outcome here never admits anything: the api.* writer decides again.
export const CONSOLE_OPS:Readonly<Record<string,OpSpec>>=Object.freeze({
  // Board reads stay explicit here for the read-only surface contract (S2-10).
  status:R(),
  ...WORKSPACE_OPS,
  ...EVIDENCE_OPS,
  ...ARTIFACT_OPS,
  ...OPENING_STAGING_OPS,
  ...MASTER_OPS,
  ...METHOD_OPS,
  ...CAPTURE_OPS,
  reviews:R(),
  // 138 (K-156): one request with exactly what was asked and the names behind its ids; for who may vote on it and who asked.
  review_subject:R({request_id:'uuid'}),
  ...REVIEW_OPS,
  my_requests:R(),
  ...REQUEST_OPS,
  hierarchy:R(),
  // H-21.38: the home of one business: its figures (the Owner), and the seven steps from the first rule to the books with whose turn it is.
  business_home:R({business_id:'uuid'}),
  // H-21.38: what a shop's first stock is written down with: open places, goods with units, the two account codes; the page writes the codes, a person chooses names.
  opening_sheet:R({business_id:'uuid'}),
  ...ORGANIZATION_OPS,
  ...MEMBERSHIP_OPS,
  ...TREASURY_OPS,
  ...LEDGER_OPS,
  ...STOCK_OPS,
  ...PRODUCTION_OPS,
  ...PURCHASING_OPS,
  ...SALES_OPS,
  ...REPORT_OPS,
  ...MANUAL_PURCHASE_OPS,
  ...PAYMENTS_OPS,
  ...COSTING_OPS,
  ...FUNDING_OPS,
  ...CONSOLIDATION_OPS,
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
  item_settings:{group:'B03',read:'item_settings',authority:['SetBusinessItemProfile'],ops:{set_item_settings:['item_settings'],set_item_aside:['item_settings']}},
  units:{group:'B03',read:'units',authority:['PublishConversion'],ops:{publish_conversion:['units'],publish_unit:[]}},
  barcodes:{group:'B03',read:'barcodes',authority:['RegisterBarcode'],ops:{register_barcode:['barcodes'],register_barcode_scheme:[],register_barcode_pack:[],register_barcode_variant:[]}},
  forms:{group:'B03',read:'forms',authority:['CaptureOccurrence','PublishFormVersion'],ops:{publish_form_version:[],capture_with_evidence:[],offline_replay:[],capture_occurrence:[]}},
  duplicates:{group:'B03',read:'duplicates',authority:['ResolveDuplicate','CaptureOccurrence'],ops:{resolve_duplicate_distinct:[],resolve_duplicate:[]}},
  openings:{group:'B03',read:'openings',authority:['StageOpening','ApproveOpening'],ops:{stage_opening:[],request_opening_approval:['opening_plan'],approve_opening:[],register_identity_crosswalk:[]}},
  method_definitions:{group:'B03',read:'method_definitions',authority:['RecordEvidence','ReviewCapabilityRegistration','RegisterCapability','RegisterRuleDefinition'],ops:{record_release_evidence:['method_definitions'],review_capability_registration:['method_definitions'],register_capability:['method_definitions'],request_method_definition:['method_definitions'],register_method_definition:['method_definitions']}},
  evidence_places:{group:'B03',read:'evidence_places',authority:['OpenEvidenceIntent','RegisterOpeningSourceEvidence','RegisterRuleDefinitionEvidence'],ops:{}},
  evidence:{group:'B03',read:'evidence_intents',authority:['OpenEvidenceIntent'],ops:{open_evidence_intent:[]}},
  rule_evidence:{group:'B03',read:'rule_evidence',authority:['RegisterRuleDefinitionEvidence'],ops:{register_rule_definition_evidence:[]}},
  opening_evidence:{group:'B03',read:'opening_evidence',authority:['RegisterOpeningSourceEvidence'],ops:{register_opening_source_evidence:[]}},
  opening_staging:{group:'B03',read:'opening_staging',authority:['StageOpeningR1'],ops:{stage_opening_r1:[]}},
  b04_treasury:{group:'B04',read:'treasury',authority:['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy','ReviewAction'],ops:{request_budget_approval:['treasury'],request_reserve_approval:['treasury'],request_credit_approval:['parties'],b04_consume_commitment:[],b04_approve_funding_plan:[],b04_assign_restricted_fund:[],b04_close_restricted_fund:[],b04_register_bank_instrument:[],b04_validate_restricted_spend:[],publish_budget:['treasury'],reserve_headroom:['treasury'],publish_credit_policy:['parties'],release_commitment:[]}},
  charts:{group:'B04',read:'charts',authority:['RegisterRuleDefinition','RegisterRuleDefinitionEvidence','PublishChartOfAccounts'],ops:{request_chart_definition:['charts'],register_chart_definition:['charts']}},
  b04_ledger:{group:'B04',read:'b04_books',authority:['DefineFiscalPeriod','PublishChartOfAccounts','PostJournal','ReverseJournal','PublishFXRate'],ops:{b04_request_period_approval:['b04_books'],b04_register_chart_definition:[],b04_post_journal:[],b04_reverse_journal:[],b04_publish_fx_rate:[],b04_define_fiscal_period:[],b04_publish_chart_of_accounts:[],b04_request_chart_approval:['b04_books']}},
  account_roles:{group:'B04',read:'account_roles',authority:['SetAccountRole'],ops:{set_account_role:['account_roles'],request_account_role_change:['account_roles']}},
  business_options:{group:'B04',read:'business_options',authority:['SetBusinessOption'],ops:{set_business_option:['business_options'],request_business_option:['business_options']}},
  recipes:{group:'B04',read:'recipes',authority:['PublishRecipeBOM'],ops:{request_recipe:['recipes'],publish_recipe:['recipes']}},
  account_names:{group:'B04',read:'account_names',authority:['SetAccountName'],ops:{set_account_name:['account_names']}},
  b04_close:{group:'B04',authority:['ClosePeriod','ReopenPeriod'],ops:{b04_close_period:[],b04_reopen_period:[]}},
  b04_open_items:{group:'B04',authority:['RecognizeReceivable','AllocateOpenItem','ReverseTenderAllocation'],ops:{b04_recognize_receivable:[],request_advance_use_approval:['supplier_payment_desk'],b04_allocate_open_item:[],request_payment_off_bill_approval:['paid_bills'],b04_reverse_tender_allocation:[]}},
  lots:{group:'B04',read:'lots',authority:['CorrectLotExpiry'],ops:{request_lot_expiry:['lots'],correct_lot_expiry:['lots']}},
  b04_stock:{group:'B04',authority:['ReserveStock','ReleaseReservation','ReverseStockMovement','RecordDisposition'],ops:{b04_reserve_stock:[],b04_release_reservation:[],request_stock_reversal:['stock_movements'],b04_reverse_stock_movement:[],request_waste_approval:['stock_places'],b04_record_disposition:[]}},
  b04_transfer:{group:'B04',authority:['SettleTransfer','DispatchStock','ConfirmReceipt','IssueStock','MoveStockWithinSite','RecordCount','ApproveCountAdjustment'],ops:{request_transfer_settlement_approval:['stock_transfers'],b04_settle_transfer:['stock_transfers'],open_stock_sheet:['stock_places'],register_stock_sheet:['stock_places'],b04_dispatch_stock:[],b04_confirm_receipt:[],b04_issue_stock:[],b04_move_stock_within_site:[],b04_record_count:[],request_count_approval:['stock_counts'],b04_approve_count_adjustment:[]}},
  production:{group:'B04',read:'work_orders',authority:['ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield','CancelWorkOrder','ReverseYield'],ops:{release_work_order:['work_orders'],consume_inputs:['work_orders'],return_inputs:['work_orders'],record_yield:['work_orders'],request_yield_approval:['work_orders'],request_work_order_cancellation:['work_orders'],cancel_work_order:['work_orders'],request_yield_reversal_approval:['work_orders'],reverse_yield:['work_orders']}},
  transformations:{group:'B04',read:'transformations',authority:['TransformLot'],ops:{request_transform_approval:['transformations'],transform_lot:['transformations']}},
  b04_quality:{group:'B04',authority:['PlaceQualityHold','RecordInspection','ReleaseQuality','OpenRecall','PrepareRecallTraceSnapshot','TraceLotGenealogy','PackStock','ApproveFEFOException','ValidateMaterialCompatibility'],ops:{b04_place_quality_hold:[],b04_record_inspection:[],b04_release_quality:[],b04_open_recall:[],b04_prepare_recall_trace_snapshot:[],b04_trace_lot_genealogy:[],b04_pack_stock:[],b04_approve_fefo_exception:[],b04_validate_material_compatibility:[]}},
  b04_purchase:{group:'B04',authority:['RecordPurchaseRequestSynthetic','ResolveInvoiceMatch','RecordDirectPurchase','WithdrawPurchaseSlip','RecordPurchaseRequest','PublishRFQ','RecordSupplierQuote','ApproveSupplierQualification','AuthorizePurchase','RecordReceiptEvidence','MatchSupplierInvoice','ClosePurchaseOrder','ReturnSupplierGoods','RegisterNonInvoiceSupplierCreditBasis','ResolveAdvance','CertifyGrowerDelivery','RecordTradeDocument','RegisterTradeShipment'],ops:{record_purchase_request_synthetic:['manual_purchase_options','purchase_requests'],b04_record_purchase_request:[],b04_publish_rfq:[],b04_record_supplier_quote:[],b04_approve_supplier_qualification:[],request_purchase_approval:['purchase_orders'],b04_authorize_purchase:[],open_delivery_note:['purchase_orders'],register_delivery_note:['purchase_orders'],request_receipt_approval:['purchase_orders'],b04_record_receipt_evidence:[],open_purchase_slip:['direct_purchases'],register_purchase_slip:['direct_purchases'],withdraw_purchase_slip:['direct_purchases'],request_direct_purchase_approval:['direct_purchases'],b04_record_direct_purchase:[],b04_match_supplier_invoice:[],b04_resolve_invoice_match:['supplier_invoices'],b04_close_purchase_order:[],b04_return_supplier_goods:[],b04_register_non_invoice_supplier_credit_basis:[],b04_resolve_advance:[],b04_certify_grower_delivery:[],b04_record_trade_document:[],b04_register_trade_shipment:[]}},
  b04_tenders:{group:'B04',authority:['RegisterBankAccount','RecordOperatingExpense','ReverseOperatingExpense','ReclassifyOperatingExpense','RecordCashTender','RecordManualBankTender','RecordVerifiedCapture','ManageCashShift','RecordCashHandover','ResolveDiversion'],ops:{b04_record_cash_tender:[],request_bank_account:['bank_accounts'],register_bank_account:['bank_accounts'],open_bank_advice:['supplier_payment_desk'],register_bank_advice:['supplier_payment_desk'],request_supplier_payment_approval:['supplier_payment_desk'],b04_record_manual_bank_tender:[],open_expense_voucher:['operating_expenses'],register_expense_voucher:['operating_expenses'],request_operating_expense_approval:['operating_expenses'],b04_record_operating_expense:[],request_expense_reversal_approval:['operating_expenses'],b04_reverse_operating_expense:[],open_bank_return_advice:['operating_expenses'],register_bank_return_advice:['operating_expenses'],request_expense_move_approval:['operating_expenses'],b04_reclassify_operating_expense:[],b04_record_verified_capture:[],b04_manage_cash_shift:[],b04_record_cash_handover:[],b04_resolve_diversion:[]}},
  supplier_cash:{group:'B04',read:'supplier_cash',authority:['PaySupplierInCash'],ops:{open_supplier_voucher:['supplier_cash'],register_supplier_voucher:['supplier_cash'],request_supplier_cash_approval:['supplier_cash'],pay_supplier_in_cash:['supplier_cash']}},
  supplier_returns:{group:'B04',read:'supplier_returns',authority:['ReturnSupplierGoods'],ops:{request_supplier_return_approval:['supplier_returns']}},
  supplier_credits:{group:'B04',read:'supplier_credits',authority:['RecognizeSupplierCreditNote'],ops:{open_supplier_credit_paper:['supplier_credits'],register_supplier_credit_paper:['supplier_credits'],request_supplier_credit_approval:['supplier_credits'],recognize_supplier_credit_note:['supplier_credits']}},
  supplier_credits_back:{group:'B04',read:'supplier_credits_back',authority:['ReverseSupplierCreditNote'],ops:{request_supplier_credit_back_approval:['supplier_credits_back'],reverse_supplier_credit_note:['supplier_credits_back']}},
  payments_back:{group:'B04',read:'payments_back',authority:['ReverseSupplierPayment'],ops:{request_payment_back_approval:['payments_back'],reverse_supplier_payment:['payments_back']}},
  cash_drawers:{group:'B04',read:'cash_drawers',authority:['ManageCashShift','RegisterCashCountEvidence','RecordCashHandover'],ops:{open_cash_sheet:['cash_drawers'],register_cash_sheet:['cash_drawers'],b04_manage_cash_shift:['cash_drawers'],request_cash_difference_approval:['cash_drawers'],b04_post_cash_difference:['cash_drawers'],open_handover_sheet:['cash_drawers'],register_handover_sheet:['cash_drawers'],b04_record_cash_handover:['cash_drawers']}},
  b04_bank:{group:'B04',authority:['ImportBankStatement','MatchBankStatement','MatchSettlement','SplitTender','AuthorizeRefund','RecordVerifiedRefund','RecordPayrollPayment','ReversePayrollPayment'],ops:{b04_import_bank_statement:[],b04_match_bank_statement:[],b04_match_settlement:[],b04_split_tender:[],b04_authorize_refund:[],b04_record_verified_refund:[],b04_record_payroll_payment:[],b04_reverse_payroll_payment:[]}},
  sales_setup:{group:'B04',read:'sales_setup',authority:['SetSalesSettings','PreparePriceList','ApprovePrice'],ops:{set_sales_settings:['sales_setup'],prepare_price_list:['sales_setup'],approve_price:['sales_setup']}},
  sales_counter:{group:'B04',read:'sales_counter',authority:['CommitOrder'],ops:{commit_order:['sales_counter']}},
  customer_advance:{group:'B04',read:'sales_counter',authority:['AllocateOpenItem','RecordVerifiedRefund'],ops:{use_customer_advance:['sales_counter'],request_advance_refund_approval:['sales_counter']}},
  sale_return:{group:'B04',read:'sale',authority:['CancelOrder','AcceptReturn','RegisterSaleReturnEvidence'],ops:{open_return_slip:['sale'],register_return_slip:['sale'],request_sale_return_approval:['sale'],cancel_order:['sale'],request_part_return_approval:['sale'],accept_return:['sale']}},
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
  builtFor?(authorization:string,only:string):Promise<ReadonlySet<string>>;
}
// The ops shown: in RELEASED_ONLY only SUPPORTED ops the probe names; with no probe, or any other visibility value, nothing (fail closed).
async function visibleOps(deps:WorkspaceConsoleDeps,authorization:string,place?:{readonly tenantId:string;readonly scopeId:string},only?:string):Promise<ReadonlySet<string>>{
  const all=Object.keys(CONSOLE_OPS);
  if(deps.visibility===undefined||deps.visibility==='ALL')return new Set(all);
  const available=(ops:ReadonlySet<string>)=>new Set(all.filter(op=>{
    const spec=CONSOLE_OPS[op];
    return spec.outcome==='SUPPORTED'&&ops.has(op)&&
      (spec.requiresReads??[]).every(k=>CONSOLE_OPS[k]?.kind==='read'&&CONSOLE_OPS[k].outcome==='SUPPORTED'&&ops.has(k));
  }));
  if(deps.visibility==='BUILT'){
    if(typeof deps.built!=='function')throw new Error('unavailable');
    const b=await (only!==undefined&&!CONSOLE_OPS[only].requiresReads&&deps.builtFor?deps.builtFor(authorization,only):deps.built(authorization));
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
    case 'ledger_lines':return balancedLines(v,isUuid);
    // C-301 / C-299 (#270, #280): intent words, an expiry with seconds, a source note and base64 bytes of at most 1 MiB decoded.
    case 'intent_text':return typeof v==='string'&&v.trim().length>0&&[...v].length<=160&&!v.includes('\0');
    case 'source_description':return typeof v==='string'&&v.length>0&&v.length<=8000&&[...v].length<=4000&&!v.includes('\0');
    case 'evidence_bytes':return typeof v==='string'&&v.length>0&&v.length<=1398104&&v.length%4===0&&
      /^[A-Za-z0-9+/]+={0,2}$/.test(v);
    case 'expiry':return typeof v==='string'&&v[16]===':'&&check('as_of',v);
    case 'opening_mappings':return validOpeningMappings(v);
    case 'order_lines':return validOrderLines(v,isUuid);
    case 'receipt_lines':return validReceiptLines(v,isUuid);
    case 'issue_lines':return validIssueLines(v,isUuid);
    case 'count_lines':return validCountLines(v,isUuid);
    case 'transfer_lines':return validTransferLines(v,isUuid);
    case 'arrival_lines':return validArrivalLines(v,isUuid);
    case 'use_lines':return validUseLines(v,isUuid);
    case 'made_lines':return validMadeLines(v,isUuid);
    case 'spoiled_lines':return validSpoiledLines(v,isUuid);
    case 'price_lines':return validPriceLines(v,isUuid);
    case 'account_names':return validAccountNames(v);
    case 'sale_lines':return validSaleLines(v,isUuid);
    case 'return_lines':return validReturnLines(v,isUuid);
    case 'supplier_return_lines':return validSupplierReturnLines(v,isUuid);
    case 'credit_lines':return validCreditLines(v,isUuid);
    // a number of days, or null: no limit
    case 'day_limit':return v===null||check('int',v)&&(v as number)<=3650;
    case 'sell_from':return validSellFrom(v,isUuid);
    case 'uuid_list':return Array.isArray(v)&&v.length>=1&&v.length<=1000&&v.every(isUuid)&&new Set(v.map(x=>x.toLowerCase())).size===v.length;
    case 'bought_lines':return validBoughtLines(v,isUuid);
    case 'invoice_lines':return validInvoiceLines(v,isUuid);
    case 'payment_lines':return validPaymentLines(v,isUuid);
    case 'uuid_or_null':return v===null||isUuid(v);
    case 'uuid':return isUuid(v);
    case 'hash':return typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
    case 'key':return typeof v==='string'&&KEY.test(v);
    case 'text':return text(v);
    // a calendar day that exists (2027-02-30 does not): the request writer takes any payload, so the shape is checked here
    case 'date':return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
    case 'selectors':return validSelectors(v);
    case 'purchase_reason':return typeof v==='string'&&v.length>=1&&v.length<=4000&&v===v.trim();
    case 'purchase_time':return typeof v==='string'&&/T\d\d:\d\d:\d\d/.test(v)&&check('as_of',v);
    case 'purchase_lines':return validPurchaseLines(v);
    case 'as_of':return typeof v==='string'&&INSTANT.test(v)&&check('date',v.slice(0,10))&&!v.startsWith('0000-')&&
      Number(v.slice(11,13))<24&&Number.isFinite(Date.parse(v))&&(!/[+-]\d\d:\d\d$/.test(v)||Number(v.slice(-5,-3))<=15);
    case 'instant':return typeof v==='string'&&INSTANT.test(v)&&!Number.isNaN(Date.parse(v));
    case 'decimal':return typeof v==='string'&&DECIMAL.test(v);
    // more than nothing, and a revision counts from 1: said before other people are asked to agree
    case 'quantity':return typeof v==='string'&&DECIMAL.test(v)&&/[1-9]/.test(v);
    case 'revision':return Number.isSafeInteger(v)&&(v as number)>=1;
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
  if(spec===CONSOLE_OPS.manual_purchase_options||spec===CONSOLE_OPS.purchase_requests){
    if(typeof input.page==='number'&&input.page>2147483647)return false;
    if(input.after_request_id!==undefined&&(input.page!==undefined||input.purchase_request_id!==undefined))return false;
    if(input.purchase_request_id!==undefined&&input.page!==undefined&&input.page!==0)return false;
  }
  // Paged reports: a later page names the snapshot and the instant of the first one.
  if((Object.values(REPORT_OPS) as OpSpec[]).includes(spec)){
    const page=(input.page as number|undefined)??0;
    return page<=2147483647&&(page===0||input.snapshot!==undefined)&&
      (input.snapshot===undefined||input.as_of!==undefined);
  }
  if((spec===CONSOLE_OPS.request_supplier_payment_approval||spec===CONSOLE_OPS.b04_record_manual_bank_tender)&&!paysOneThing(input))return false;
  if((spec===CONSOLE_OPS.request_advance_use_approval||spec===CONSOLE_OPS.b04_allocate_open_item)&&!usesOneSource(input))return false;
  // a return is asked about together with its bill, and quantities belong to such a pair
  if(spec===CONSOLE_OPS.supplier_credits&&((input.supplier_return_id===undefined)!==(input.original_supplier_document_id===undefined)||input.credit_lines!==undefined&&input.supplier_return_id===undefined))return false;
  if([CONSOLE_OPS.open_supplier_voucher,CONSOLE_OPS.register_supplier_voucher,CONSOLE_OPS.request_supplier_cash_approval,CONSOLE_OPS.pay_supplier_in_cash].includes(spec)&&!paysABill(input))return false;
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

// What a page needs of every company before it can draw anything. The catalog carries the answers of these reads when it is asked to (body.reads):
// one request in place of three, and one look at what is deployed. Each read answers or refuses for itself, exactly as when it is called alone.
const OPENING_READS:ReadonlySet<string>=new Set(['hierarchy','status']);

export function createWorkspaceConsoleRoute(deps:WorkspaceConsoleDeps){
  return async function handle(req:RouteRequest):Promise<RouteResponse|null>{
    if(!req.path.startsWith(PREFIX))return null;
    const op=req.path.slice(PREFIX.length);
    const held=refuse(403,'held');
    if(req.method!=='POST'||(op!=='catalog'&&!Object.hasOwn(CONSOLE_OPS,op)))return held;
    if(typeof req.authorization!=='string'||!req.authorization.length)return refuse(401,'unauthenticated');
    const b=req.body;
    if(!plain(b)||!isUuid(b.tenant_id)||!isUuid(b.scope_id))return invalid;
    const asked=op==='catalog'&&Object.hasOwn(b,'reads')?b.reads:undefined;
    if(op==='catalog'&&(Object.keys(b).length!==(asked===undefined?2:3)||
      asked!==undefined&&!(Array.isArray(asked)&&asked.length>0&&asked.every(x=>typeof x==='string'&&OPENING_READS.has(x))&&new Set(asked).size===asked.length)))return invalid;
    let ops:ReadonlySet<string>;
    // A probe fault is an outage; only a subject that is not signed in is 401 (review round 1 F11).
    try{ops=await visibleOps(deps,req.authorization,op==='catalog'?{tenantId:b.tenant_id as string,scopeId:b.scope_id as string}:undefined,op==='catalog'?undefined:op);}catch(e){return e instanceof TypeError&&e.message==='restricted_unauthenticated'?refuse(401,'unauthenticated'):refuse(503,'unavailable');}
    if(op==='catalog'){
      const alone=async(x:string):Promise<RouteResponse>=>{
        if(!ops.has(x))return refuse(403,'held',{reason:'NOT_RELEASED'});
        try{return {status:200,body:await deps.read(x,req.authorization as string,b.tenant_id as string,b.scope_id as string,{})};}catch(e){return classifyRefusal(e);}
      };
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
        screens:screensOf(ops),...explore,
        ...(asked===undefined?{}:{reads:Object.fromEntries(await Promise.all((asked as string[]).map(async x=>[x,await alone(x)])))})}};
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
      // 103 re-proves tenant and site authority inside the write. It has no workspace
      // parameter. Check the specific site even if it moved off the picker page.
      // Only the internal preflight can select an exact site. A supplied business
      // narrows the accepted match without changing the 103 command identity.
      if(op==='record_purchase_request_synthetic'){
        const options=await deps.read('manual_purchase_options',req.authorization,b.tenant_id,b.scope_id,{site_id:input.site_id});
        if(!plain(options)||!Array.isArray(options.rows))return refuse(503,'unavailable');
        if(!options.rows.some(row=>plain(row)&&row.kind==='SITE'&&row.can_request===true&&
          row.site_id===(input.site_id as string).toLowerCase()&&
          (input.business_id===undefined||row.business_id===(input.business_id as string).toLowerCase())&&
          row.entity_id===(input.entity_id as string).toLowerCase()))return refuse(403,'not_authorized');
      }
      // 106 takes its scope from the source document, not from the request. The chosen source must belong to the workspace scope before the
      // writer runs: the staging read in its for-stage mode refuses otherwise (42501), and its refusal is the answer.
      if(op==='stage_opening_r1')await deps.read('opening_staging',req.authorization,b.tenant_id,b.scope_id,{artifact_id:input.artifact_id,for_stage:true});
      const r=await deps.command(op,req.authorization,b.tenant_id,b.scope_id,input,b.idempotency_key);
      return {status:200,body:{status:r.replayed===true?'REPLAYED':'COMMITTED',receipt:receiptOf(r),effect_refs:[]}};
    }catch(e){return classifyRefusal(e);}
  };
}
