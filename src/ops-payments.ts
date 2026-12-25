import {R,C,H} from './ops-spec.ts';

// The bills a payment names, checked before any database call: each once, with a decimal amount above zero. Empty is refused (a payment without a bill is HELD).
export function validPaymentLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!Array.isArray(value)||value.length<1||value.length>1000)return false;
  return value.every(l=>!!l&&typeof l==='object'&&Object.keys(l).sort().join()==='amount,open_item_id'&&uuid(l.open_item_id)&&
    typeof l.amount==='string'&&/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/.test(l.amount)&&/[1-9]/.test(l.amount))&&
    new Set(value.map(l=>String(l.open_item_id).toLowerCase())).size===value.length;
}
const bank={entity_id:'uuid',account_alias:'key',currency:'key',masked_reference:'text',ledger_account_id:'uuid'} as const;
const advice={bank_account_id:'uuid',external_ref:'key',amount:'decimal',currency:'key',actual_at:'expiry'} as const;
const payment={...advice,party_id:'uuid',evidence_id:'uuid',allocations:'payment_lines'} as const;
const use={open_item_id:'uuid',tender_id:'uuid',amount:'decimal',currency:'key'} as const;

export const PAYMENTS_OPS = {
  // UI-B04-S8 (074): every command HELD by its writer; the key is the writer's own hold key
  b04_record_cash_handover:H('RecordCashHandover','CASH_CUSTODY_NOT_ADMITTED'),
  b04_record_cash_tender:H('RecordCashTender','POSTING_NOT_ADMITTED'),
  // R3 (140 to 142). A new bank account is asked for at the tenant root, approved by others and registered by the person who asked, with the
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
  // C-202 (142): a part of what a payment left with the supplier, used for a later bill of the same shop
  request_advance_use_approval:{...C('AllocateOpenItem',{...use,valid_until:'instant'}),requiresReads:['supplier_payment_desk']},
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
};
