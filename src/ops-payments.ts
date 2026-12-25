import {R,C,H} from './ops-spec.ts';

// One step of a drawer: a count is said when it is opened and closed, and may be said with a hold; a release names the drawer.
const drawerStep={site_id:'uuid',custodian_id:'uuid',action:['OPEN','CLOSE','HOLD','RELEASE'],actual_at:'instant',counted_amount:'decimal?',currency:'key',cash_shift_id:'uuid?'} as const;

export const PAYMENTS_OPS = {
  // UI-B04-S8 (074): every command HELD by its writer; the key is the writer's own hold key
  b04_record_cash_handover:H('RecordCashHandover','CASH_CUSTODY_NOT_ADMITTED'),
  // B40, S12 (156): a customer's cash into an open drawer, for one bill, or from a named customer with a paper for the bills they owe
  b04_record_cash_tender:{...C('RecordCashTender',{cash_shift_id:'uuid',order_id:'uuid?',party_id:'uuid?',amount:'decimal',currency:'key',actual_at:'instant?',evidence_id:'uuid?'}),
    requiresReads:['sales_counter']},
  b04_record_manual_bank_tender:H('RecordManualBankTender','POSTING_NOT_ADMITTED'),
  b04_record_verified_capture:H('RecordVerifiedCapture','PROVIDER_BRANCH_HELD'),
  b04_resolve_diversion:H('ResolveDiversion','CASH_CUSTODY_NOT_ADMITTED'),
  // S13 (149, 151, 157): a cashier's drawer at one shop. Each step has its count sheet, opened and registered with the same facts as the step itself.
  // POST_DIFFERENCE is not offered here: it needs an approval of its own.
  cash_drawers:R({business_id:'uuid',site_id:'uuid'}),
  open_cash_sheet:{...C('OpenEvidenceIntent',{...drawerStep,expires_at:'instant'}),requiresReads:['cash_drawers']},
  register_cash_sheet:{...C('RegisterCashCountEvidence',{...drawerStep,intent_id:'uuid',captured_at:'instant'}),requiresReads:['cash_drawers']},
  b04_manage_cash_shift:{...C('ManageCashShift',{...drawerStep,sheet_id:'uuid'}),requiresReads:['cash_drawers']},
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
