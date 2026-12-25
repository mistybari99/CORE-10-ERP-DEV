import {C,H} from './ops-spec.ts';

export const PAYMENTS_OPS = {
  // UI-B04-S8 (074): every command HELD by its writer; the key is the writer's own hold key
  b04_record_cash_handover:H('RecordCashHandover','CASH_CUSTODY_NOT_ADMITTED'),
  // B40, S12 (156): a customer's cash into an open drawer, for one bill, or from a named customer with a paper for the bills they owe
  b04_record_cash_tender:{...C('RecordCashTender',{cash_shift_id:'uuid',order_id:'uuid?',party_id:'uuid?',amount:'decimal',currency:'key',actual_at:'instant',evidence_id:'uuid?'}),
    requiresReads:['sales_counter']},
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
};
