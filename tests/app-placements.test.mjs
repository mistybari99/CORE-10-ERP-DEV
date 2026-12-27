import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,readdirSync} from 'node:fs';
import {APP_PLACEMENTS,APP_SCREENS,servedScreens} from '../web/app-placements.js';
import {APP_REPORTS,APP_STOCK_VIEWS,MENU,screenOps} from '../web/app-main.js';
import {createLanguage,PROFILE_IDS} from '../web/language.js';
import {SCREENS} from '../web/workspace.js';
import {CONSOLE_OPS,CONSOLE_SCREENS} from '../src/workspace-console-route.ts';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const app=readdirSync(new URL('../web/',import.meta.url)).filter(f=>/^app-.*\.js$/.test(f) && !['app-text.js','app-placements.js'].includes(f));
const source=Object.fromEntries(app.map(f=>[f,read('web/'+f)]));
const legacyOps=new Set(SCREENS.flatMap(s=>[s.read,...[...(s.actions??[]),...(s.list?.rowActions??[]),
  ...(s.extraLists??[]).flatMap(l=>l.rowActions??[])].map(a=>a.op)]).filter(Boolean));
// The commands and the permission each one needs. Everything else that is placed is a read.
const COMMANDS={record_purchase_request_synthetic:'RecordPurchaseRequestSynthetic',activate_profile_verified:'ActivateProfile',
  retire_pack:'RetirePack',transition_capability_assignment:'TransitionCapabilityAssignment',
  set_business_reactivation:'ConfigureBusinessReactivation',register_approval_subject:'approval_settings.register_action',
  open_evidence_intent:'OpenEvidenceIntent',register_rule_definition_evidence:'RegisterRuleDefinitionEvidence',
  register_opening_source_evidence:'RegisterOpeningSourceEvidence',stage_opening_r1:'StageOpeningR1',run_scenario:'RunScenario',
  create_impact_preview:'CreateImpactPreview',enable_tracking_synthetic:'EnableTracking',refresh_projection:'RefreshProjection',
  request_opening_approval:'ApproveOpening',set_account_role:'SetAccountRole',set_account_name:'SetAccountName',request_purchase_approval:'AuthorizePurchase',
  open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterGoodsReceiptEvidence',request_receipt_approval:'RecordReceiptEvidence',
  request_stock_reversal:'ReverseStockMovement',request_account_role_change:'SetAccountRole',b04_resolve_invoice_match:'ResolveInvoiceMatch',
  request_bank_account:'RegisterBankAccount',register_bank_account:'RegisterBankAccount',open_bank_advice:'OpenEvidenceIntent',register_bank_advice:'RegisterBankPaymentEvidence',
  request_supplier_payment_approval:'RecordManualBankTender',request_advance_use_approval:'AllocateOpenItem',
  request_payment_off_bill_approval:'ReverseTenderAllocation',request_payment_back_approval:'ReverseSupplierPayment',reverse_supplier_payment:'ReverseSupplierPayment',
  request_supplier_return_approval:'ReturnSupplierGoods',b04_return_supplier_goods:'ReturnSupplierGoods',
  request_supplier_credit_back_approval:'ReverseSupplierCreditNote',reverse_supplier_credit_note:'ReverseSupplierCreditNote',
  open_supplier_credit_paper:'OpenEvidenceIntent',register_supplier_credit_paper:'RegisterBankPaymentEvidence',request_supplier_credit_approval:'RecognizeSupplierCreditNote',recognize_supplier_credit_note:'RecognizeSupplierCreditNote',
  open_purchase_slip:'OpenEvidenceIntent',register_purchase_slip:'RegisterGoodsReceiptEvidence',request_direct_purchase_approval:'RecordDirectPurchase',
  b04_record_direct_purchase:'RecordDirectPurchase',
  open_stock_sheet:'OpenEvidenceIntent',register_stock_sheet:'RegisterStockSheetEvidence',b04_issue_stock:'IssueStock',request_waste_approval:'RecordDisposition',
  b04_record_disposition:'RecordDisposition',b04_record_count:'RecordCount',request_count_approval:'ApproveCountAdjustment',b04_approve_count_adjustment:'ApproveCountAdjustment',
  publish_metric_definition:'PublishMetricDefinition',publish_report:'PublishReport',request_attribute_publication:'PublishMasterAttribute',
  record_release_evidence:'RecordEvidence',review_capability_registration:'ReviewCapabilityRegistration',register_capability:'RegisterCapability',
  request_method_definition:'RegisterRuleDefinition',register_method_definition:'RegisterRuleDefinition',
  commit_order:'CommitOrder',request_sale_return_approval:'CancelOrder',cancel_order:'CancelOrder',request_part_return_approval:'AcceptReturn',accept_return:'AcceptReturn',b04_record_verified_refund:'RecordVerifiedRefund',use_customer_advance:'AllocateOpenItem',request_advance_refund_approval:'RecordVerifiedRefund',prepare_price_list:'PreparePriceList',approve_price:'ApprovePrice',set_sales_settings:'SetSalesSettings',open_return_slip:'OpenEvidenceIntent',register_return_slip:'RegisterSaleReturnEvidence',open_cash_sheet:'OpenEvidenceIntent',register_cash_sheet:'RegisterCashCountEvidence',open_handover_sheet:'OpenEvidenceIntent',register_handover_sheet:'RegisterCashCountEvidence',b04_record_cash_handover:'RecordCashHandover',
  open_expense_voucher:'OpenEvidenceIntent',register_expense_voucher:'RegisterExpenseEvidence',request_operating_expense_approval:'RecordOperatingExpense',
  b04_record_operating_expense:'RecordOperatingExpense',
  open_bank_return_advice:'OpenEvidenceIntent',register_bank_return_advice:'RegisterBankPaymentEvidence',
  request_expense_move_approval:'ReclassifyOperatingExpense',b04_reclassify_operating_expense:'ReclassifyOperatingExpense',
  request_chart_definition:'RegisterRuleDefinition',register_chart_definition:'RegisterRuleDefinition',
  request_lot_expiry:'CorrectLotExpiry',correct_lot_expiry:'CorrectLotExpiry',
  set_account_name:'SetAccountName',set_item_settings:'SetBusinessItemProfile',set_item_aside:'SetBusinessItemProfile',b04_dispatch_stock:'DispatchStock',b04_confirm_receipt:'ConfirmReceipt',
  release_work_order:'ReleaseWorkOrder',consume_inputs:'ConsumeInputs',return_inputs:'ReturnInputs',request_yield_approval:'RecordYield',record_yield:'RecordYield',
  request_work_order_cancellation:'CancelWorkOrder',cancel_work_order:'CancelWorkOrder',request_yield_reversal_approval:'ReverseYield',reverse_yield:'ReverseYield',
  request_transform_approval:'TransformLot',transform_lot:'TransformLot',
  open_supplier_voucher:'OpenEvidenceIntent',register_supplier_voucher:'RegisterExpenseEvidence',request_supplier_cash_approval:'PaySupplierInCash',pay_supplier_in_cash:'PaySupplierInCash',
  publish_unit:'PublishUnit',
  request_transfer_settlement_approval:'SettleTransfer',b04_settle_transfer:'SettleTransfer',
  request_cash_difference_approval:'ManageCashShift',b04_post_cash_difference:'ManageCashShift',
  request_expense_reversal_approval:'ReverseOperatingExpense',b04_reverse_operating_expense:'ReverseOperatingExpense',
  request_recipe:'PublishRecipeBOM',publish_recipe:'PublishRecipeBOM',withdraw_purchase_slip:'WithdrawPurchaseSlip',set_business_option:'SetBusinessOption',request_business_option:'SetBusinessOption'};
const placed=new Set(APP_PLACEMENTS.map(p=>p.op));

test('every placement is a real place in the app: its screens reach the operation',()=>{
  assert.equal(placed.size,APP_PLACEMENTS.length,'one entry per operation');
  // All operations on, the groups as the server lists them.
  const catalog={ops:Object.fromEntries(APP_PLACEMENTS.map(({op})=>[op,
    COMMANDS[op] ? {kind:'command',action:COMMANDS[op],outcome:'SUPPORTED'} : {kind:'read',outcome:'SUPPORTED'}])),
    screens:Object.fromEntries(Object.entries(APP_SCREENS).map(([id,s])=>[id,{ops:Object.keys(s.ops),authority:s.authority}]))};
  for (const {op,as,menu,file} of APP_PLACEMENTS) {
    assert.ok(source[file],op+': '+file);
    assert.match(source[file],new RegExp(`'${op}'`),`${op} is used in ${file}`);
    for (const id of menu) {
      const row=MENU.find(r=>r.id===id);
      assert.ok(row,op+': screen '+id);
      if (as==='task') assert.ok(screenOps(catalog,row).includes(op) || APP_REPORTS[id]===op ||
        (['B22','S06'].includes(id) && APP_STOCK_VIEWS.includes(op)),`${op} is on ${id}`);
    }
    assert.ok(['task','board','choices'].includes(as),op);
  }
});

test('every placement has its words in the three languages, and the app shows them',()=>{
  const bundle=JSON.parse(read('web/app-locales.json')),console_=JSON.parse(read('web/workspace-locales.json'));
  const all=Object.values(source).join('\n');
  for (const profile of PROFILE_IDS) {
    const own=createLanguage(bundle,profile),shared=createLanguage(console_,profile);
    for (const {op,words} of APP_PLACEMENTS) for (const key of words) {
      const hit=[own,shared].map(l=>l.resolve(key,{})).find(r=>!r.missing);
      assert.ok(hit && !hit.fallback,`${profile} ${op}: ${key}`);
    }
  }
  for (const {op,words} of APP_PLACEMENTS) for (const key of words) {
    const parts=key.split('.');
    const shown=all.includes(`'${key}'`) || parts.some((_,i)=>i>1 && all.includes(`'${parts.slice(0,i).join('.')}.'+`)) ||
      all.includes(`'${parts.slice(0,-1).join('.')}.' + `);
    assert.ok(shown,`${op}: the app shows ${key}`);
  }
});

test('every placement names an app test that uses the operation',()=>{
  for (const {op,test:name} of APP_PLACEMENTS) {
    const text=read(`tests/${name}.test.mjs`);
    // The coverage gate counts a test only when it names the operation like this, so ask for the same here.
    assert.ok([`'${op}'`,`=${op}]`,'/'+op].some(x=>text.includes(x)),`${name} uses ${op}`);
  }
});

test('the catalog groups the app looks for are complete and use placed operations only',()=>{
  const old=new Set(SCREENS.map(s=>s.id));
  for (const [id,s] of Object.entries(APP_SCREENS)) for (const op of [s.read,...Object.keys(s.ops),...Object.values(s.ops).flat()].filter(Boolean))
    assert.ok(placed.has(op) || legacyOps.has(op),`${id}: ${op}`);
  const wanted=new Set(Object.values(source).flatMap(t=>[...t.matchAll(/\.screens\??\.\??([a-z]\w*)/g)].map(m=>m[1])));
  assert.ok(wanted.size>4,'the app reads groups of the catalog');
  for (const id of wanted) assert.ok(old.has(id) || APP_SCREENS[id],'the app looks for '+id);
});

test('the operations the server already has are placed and grouped exactly as the app expects',()=>{
  const old=new Set(SCREENS.map(s=>s.id));
  for (const {op} of APP_PLACEMENTS) if (CONSOLE_OPS[op]) {
    assert.equal(CONSOLE_OPS[op].kind,COMMANDS[op]?'command':'read',op);
    if (COMMANDS[op]) assert.equal(CONSOLE_OPS[op].action,COMMANDS[op],op);
  }
  for (const [id,want] of Object.entries(servedScreens(CONSOLE_OPS))) {
    const got=CONSOLE_SCREENS[id];
    assert.ok(got,'the server lists the group '+id);
    if (old.has(id)) {
      for (const [op,reads] of Object.entries(want.ops)) assert.deepEqual([...got.ops[op]].sort(),[...reads].sort(),id+': '+op);
      for (const action of want.authority) assert.ok(got.authority.includes(action),id+': '+action);
    } else assert.deepEqual({...got,authority:[...got.authority].sort()},{...want,authority:[...want.authority].sort()},id);
  }
  assert.deepEqual(servedScreens({}),{},'nothing is served without operations');
});
