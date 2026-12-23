import {R, C, H} from './ops-spec.ts';

export const LEDGER_OPS = {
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
};
