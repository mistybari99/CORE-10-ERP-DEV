import {R,C,H} from './ops-spec.ts';

// One step of a drawer: a count is said when it is opened and closed, and may be said with a hold; a release names the drawer.
const drawerStep={site_id:'uuid',custodian_id:'uuid',action:['OPEN','CLOSE','HOLD','RELEASE'],actual_at:'instant',counted_amount:'decimal?',currency:'key',cash_shift_id:'uuid?'} as const;
const countedDrawer={site_id:'uuid',custodian_id:'uuid',cash_shift_id:'uuid',currency:'key',actual_at:'instant',sheet_id:'uuid'} as const;
// The bills a payment names, checked before any database call: each once, with a decimal amount above zero. Empty is refused (a payment without a bill is HELD).
export function validPaymentLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!Array.isArray(value)||value.length>1000)return false;
  return value.every(l=>!!l&&typeof l==='object'&&Object.keys(l).sort().join()==='amount,open_item_id'&&uuid(l.open_item_id)&&
    typeof l.amount==='string'&&/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(l.amount)&&/[1-9]/.test(l.amount))&&
    new Set(value.map(l=>String(l.open_item_id).toLowerCase())).size===value.length;
}
const bank={entity_id:'uuid',account_alias:'key',currency:'key',masked_reference:'text',ledger_account_id:'uuid'} as const;
const advice={bank_account_id:'uuid',external_ref:'key',amount:'decimal',currency:'key',actual_at:'expiry'} as const;
// 168: a payment names its bills, or one shop it is on account for and then no bill (paysOneThing).
const payment={...advice,party_id:'uuid',evidence_id:'uuid',allocations:'payment_lines',site_id:'uuid?'} as const;
export const paysOneThing=(i:Record<string,unknown>)=>(i.site_id===undefined)===((i.allocations as unknown[]).length>0);
// 167: a shop's running cost. Which of the last six fields belong to it follows from paid_from; the server refuses the others by name.
const expense={site_id:'uuid',expense_account_id:'uuid',amount:'decimal',currency:'key',actual_at:'expiry',paid_from:['CASH','BANK','PAYABLE','OWNER'],description:'text',party_id:'uuid?',
  custodian_id:'uuid?',bank_account_id:'uuid?',external_ref:'key?',bank_evidence_id:'uuid?',due_date:'date?'} as const;
// C-328 (K-212): a supplier's bills paid out of a cashier's drawer. The voucher says the payment word for word; it always names a bill.
const paidInCash={site_id:'uuid',custodian_id:'uuid',party_id:'uuid',amount:'decimal',currency:'key',actual_at:'expiry',allocations:'payment_lines'} as const;
export const paysABill=(i:Record<string,unknown>)=>(i.allocations as unknown[]).length>0;
// C-052 (152, K-155): cash from one holder to another at one shop. A holder is a person with a running drawer there, or a safe; the server refuses the rest.
const handover={from_custodian_id:'uuid',to_custodian_id:'uuid',amount:'decimal',currency:'key',actual_at:'instant'} as const;
const takeBack={expense_id:'uuid',reason:'text',custodian_id:'uuid?',bank_evidence_id:'uuid?'} as const;
// C-329 (K-213): a whole payment to a supplier taken back. Which one of the last three belongs to it, payments_back gives with the whole request; the server refuses the others by name.
const paymentBack={tender_id:'uuid',case:['MONEY_BACK','WRITTEN_WRONG'],reason:'text',bank_evidence_id:'uuid?',custodian_id:'uuid?',evidence_id:'uuid?'} as const;
const moved={expense_id:'uuid',expense_account_id:'uuid',reason:'text'} as const;
const use={open_item_id:'uuid',tender_id:'uuid',amount:'decimal',currency:'key'} as const;
// C-202 for a supplier: what is left with them came from a payment, or (C-298) from their credit note. Exactly one of the two is named.
export const leftWithSupplier={open_item_id:'uuid',tender_id:'uuid?',supplier_credit_id:'uuid?',amount:'decimal',currency:'key'} as const;
export const usesOneSource=(i:Record<string,unknown>)=>(i.tender_id===undefined)!==(i.supplier_credit_id===undefined);

export const PAYMENTS_OPS = {
  // B40, S12 (178): a customer's cash into an open drawer, for one bill, or from a named customer with a paper for the bills they owe.
  // advance_amount (190): what is left over and stays in the customer's name, said exactly; a pure advance names the customer and no bill.
  b04_record_cash_tender:{...C('RecordCashTender',{cash_shift_id:'uuid',order_id:'uuid?',party_id:'uuid?',amount:'decimal',currency:'key',actual_at:'instant?',evidence_id:'uuid?',advance_amount:'decimal?'}),
    requiresReads:['sales_counter']},
  // C-202 at a counter (190): what a customer left pays a bill of the same customer at the same shop. No cash moves and nobody approves it.
  use_customer_advance:{...C('AllocateOpenItem',use),requiresReads:['sales_counter']},
  // C-262 (191): the rest of a customer's advance goes back in cash, after another person allowed exactly that. The drawer is chosen when it is given.
  request_advance_refund_approval:{...C('RecordVerifiedRefund',{refund_id:'uuid',original_tender_id:'uuid',amount:'decimal',currency:'key',verified_evidence_id:'uuid?',valid_until:'instant'}),
    requiresReads:['sales_counter']},
  // R3 (147 to 149). A new bank account is asked for at the tenant root, approved by others and registered by the person who asked, with the
  // same fields and the review_id bank_accounts gives.
  bank_accounts:R({entity_id:'uuid?'}),
  request_bank_account:{...C('RegisterBankAccount',{...bank,reason:'text',valid_until:'instant'}),requiresReads:['bank_accounts']},
  register_bank_account:{...C('RegisterBankAccount',{...bank,review_id:'uuid?'}),requiresReads:['bank_accounts']},
  // The bank's document is opened and registered at the legal entity's scope with the same five facts; the payment repeats them and names it.
  supplier_payment_desk:R({entity_id:'uuid?',supplier_id:'uuid?'}),
  open_bank_advice:{...C('OpenEvidenceIntent',{...advice,expires_at:'instant'}),requiresReads:['supplier_payment_desk']},
  register_bank_advice:{...C('RegisterBankPaymentEvidence',{...advice,intent_id:'uuid',captured_at:'instant'}),requiresReads:['supplier_payment_desk']},
  request_supplier_payment_approval:{...C('RecordManualBankTender',{...payment,valid_until:'instant'}),requiresReads:['supplier_payment_desk']},
  b04_record_manual_bank_tender:{...C('RecordManualBankTender',payment),requiresReads:['supplier_payment_desk']},
  // C-202 (149): a part of what a payment, or a credit note, left with the supplier, used for a later bill of the same shop
  request_advance_use_approval:{...C('AllocateOpenItem',{...leftWithSupplier,valid_until:'instant'}),requiresReads:['supplier_payment_desk']},
  // C-328 (K-212): the same bills paid in cash. The voucher is registered at the shop; the payment always needs the approval of another person, asked for at the tenant root.
  supplier_cash:R({site_id:'uuid?',supplier_id:'uuid?'}),
  open_supplier_voucher:{...C('OpenEvidenceIntent',{...paidInCash,expires_at:'instant'}),requiresReads:['supplier_cash']},
  register_supplier_voucher:{...C('RegisterExpenseEvidence',{...paidInCash,intent_id:'uuid',captured_at:'instant'}),requiresReads:['supplier_cash']},
  request_supplier_cash_approval:{...C('PaySupplierInCash',{...paidInCash,voucher_id:'uuid',valid_until:'instant'}),requiresReads:['supplier_cash']},
  pay_supplier_in_cash:{...C('PaySupplierInCash',{...paidInCash,voucher_id:'uuid'}),requiresReads:['supplier_cash']},
  // C-329 (K-213): money that came back, or a payment written wrong. With tender_id the read gives the ways there are for that payment. Always another person's approval, asked for at the tenant root; its bills come off first (paid_bills).
  payments_back:R({entity_id:'uuid?',supplier_id:'uuid?',tender_id:'uuid?'}),
  request_payment_back_approval:{...C('ReverseSupplierPayment',{...paymentBack,valid_until:'instant'}),requiresReads:['payments_back']},
  reverse_supplier_payment:{...C('ReverseSupplierPayment',paymentBack),requiresReads:['payments_back']},
  // C-318 (167, K-139): the voucher is opened, then registered at the shop with the same facts. The expense repeats them and names the voucher; it always needs
  // the approval of another person, asked for at the tenant root. A bank expense also names the bank's own document (register_bank_advice).
  operating_expenses:R({after_expense_id:'uuid?'}),
  open_expense_voucher:{...C('OpenEvidenceIntent',{...expense,expires_at:'instant'}),requiresReads:['operating_expenses']},
  register_expense_voucher:{...C('RegisterExpenseEvidence',{intent_id:'uuid',...expense,captured_at:'instant'}),requiresReads:['operating_expenses']},
  request_operating_expense_approval:{...C('RecordOperatingExpense',{...expense,voucher_id:'uuid',valid_until:'instant'}),requiresReads:['operating_expenses']},
  b04_record_operating_expense:{...C('RecordOperatingExpense',{...expense,voucher_id:'uuid'}),requiresReads:['operating_expenses']},
  // 172 (K-167 (8)): a cost recorded wrongly is taken back whole, always with another person's approval, asked for at the tenant root. custodian_id only when a drawer
  // paid: whose drawer gets the money, one of the drawers its take_back names.
  request_expense_reversal_approval:{...C('ReverseOperatingExpense',{...takeBack,valid_until:'instant'}),requiresReads:['operating_expenses']},
  b04_reverse_operating_expense:{...C('ReverseOperatingExpense',takeBack),requiresReads:['operating_expenses']},
  // K-199 (211): the bank's own document of money that came back, registered at the legal entity of the account; then the cost it paid can be taken back.
  open_bank_return_advice:{...C('OpenEvidenceIntent',{...advice,expires_at:'instant'}),requiresReads:['operating_expenses']},
  register_bank_return_advice:{...C('RegisterBankPaymentEvidence',{...advice,intent_id:'uuid',captured_at:'instant'}),requiresReads:['operating_expenses']},
  // C-326 (210, K-198): the whole cost moves to another expense account, with the approval of another person. No money moves.
  request_expense_move_approval:{...C('ReclassifyOperatingExpense',{...moved,valid_until:'instant'}),requiresReads:['operating_expenses']},
  b04_reclassify_operating_expense:{...C('ReclassifyOperatingExpense',moved),requiresReads:['operating_expenses']},
  b04_record_verified_capture:H('RecordVerifiedCapture','PROVIDER_BRANCH_HELD'),
  b04_resolve_diversion:H('ResolveDiversion','CASH_CUSTODY_NOT_ADMITTED'),
  // S13 (150, 152, 179): a cashier's drawer at one shop. Each step has its count sheet, opened and registered with the same facts as the step itself.
  // POST_DIFFERENCE has operations of its own (below): it needs an approval.
  cash_drawers:R({business_id:'uuid',site_id:'uuid'}),
  open_cash_sheet:{...C('OpenEvidenceIntent',{...drawerStep,expires_at:'instant'}),requiresReads:['cash_drawers']},
  register_cash_sheet:{...C('RegisterCashCountEvidence',{...drawerStep,intent_id:'uuid',captured_at:'instant'}),requiresReads:['cash_drawers']},
  b04_manage_cash_shift:{...C('ManageCashShift',{...drawerStep,sheet_id:'uuid'}),requiresReads:['cash_drawers']},
  // K-206 (5) (210): what was counted too much or too little goes into the books. The read gives these fields of the count; a person only confirms.
  request_cash_difference_approval:{...C('ManageCashShift',{...countedDrawer,valid_until:'instant'}),requiresReads:['cash_drawers']},
  b04_post_cash_difference:{...C('ManageCashShift',countedDrawer),requiresReads:['cash_drawers']},
  // S13 (152, 200): cash handed over. Its paper is a count sheet too, opened and registered with the same facts; one of the two holders records it.
  open_handover_sheet:{...C('OpenEvidenceIntent',{...handover,expires_at:'instant'}),requiresReads:['cash_drawers']},
  register_handover_sheet:{...C('RegisterCashCountEvidence',{...handover,intent_id:'uuid',captured_at:'instant'}),requiresReads:['cash_drawers']},
  b04_record_cash_handover:{...C('RecordCashHandover',{...handover,sheet_id:'uuid'}),requiresReads:['cash_drawers']},
  // UI-B04-S9 (075): every command HELD by its writer; the key is the writer's own hold key
  b04_authorize_refund:H('AuthorizeRefund','FORWARD_LINK_HELD'),
  b04_import_bank_statement:H('ImportBankStatement','EVIDENCE_PRODUCER_HELD'),
  b04_match_settlement:H('MatchSettlement','TENDER_NOT_ADMITTED'),
  b04_record_payroll_payment:H('RecordPayrollPayment','FORWARD_LINK_HELD'),
  // C-262 (181, 185, 191): one payment of a sale that was taken back goes out of an open drawer, whole. refund_id names the taking back, the return or the advance.
  b04_record_verified_refund:{...C('RecordVerifiedRefund',{refund_id:'uuid',original_tender_id:'uuid',cash_shift_id:'uuid',amount:'decimal',currency:'key',actual_at:'instant?',verified_evidence_id:'uuid?'}),
    requiresReads:['sale']},
  b04_reverse_payroll_payment:H('ReversePayrollPayment','FORWARD_LINK_HELD'),
  b04_split_tender:H('SplitTender','FORWARD_LINK_HELD'),
  b04_match_bank_statement:H('MatchBankStatement','TENDER_NOT_ADMITTED'),
};
