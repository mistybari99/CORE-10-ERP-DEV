import {R, C, H} from './ops-spec.ts';

// E1 (#169, #345): the PostJournal request lines, checked before any database call. Money stays in decimal strings; each line's base amount is
// transaction_amount x fx_rate rounded half up to 8 places, the way PostgreSQL numeric round(_,8) rounds a positive product, so the two sides
// are compared exactly, never as floats. Two lines or more, 200 at most, every line positive, debits equal credits (H-20.3).
export function balancedLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!Array.isArray(value)||value.length<2||value.length>200)return false;
  let net=0n;
  function scaled(x:unknown){
    if(typeof x!=='string'||!/^\d{1,26}(\.\d{1,12})?$/.test(x))return 0n;
    const [whole,fraction='']=x.split('.');
    return BigInt(whole+fraction.padEnd(12,'0'));
  }
  for(const l of value){
    if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).length!==7||
       !uuid(l.account_id)||!uuid(l.business_id)||!uuid(l.site_id)||
       typeof l.currency!=='string'||!/^[A-Z]{3}$/.test(l.currency)||
       (l.side!=='DEBIT'&&l.side!=='CREDIT'))return false;
    const base=(scaled(l.transaction_amount)*scaled(l.fx_rate)+5000000000000000n)/10000000000000000n;
    if(base===0n||base>=10n**38n)return false;
    net+=l.side==='DEBIT'?base:-base;
  }
  return net===0n;
}

// The name of an account: always all three languages, each something a person can read. What makes a name a name is decided by the database (fin.account_name_text).
export function validAccountNames(value:unknown):boolean {
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!=='BN,EN,ENG_BNG')return false;
  return Object.values(value).every(n=>typeof n==='string'&&n.trim().length>0&&[...n].length<=200&&!n.includes('\0'));
}

// C-263: one payment taken off the bill it paid. Only the reason is typed; paid_bills gives the rest.
const offTheBill={allocation_id:'uuid',reversal_amount:'decimal',currency:'key',evidence_id:'uuid',reason:'text'} as const;

// Every account role the books know (fin.account_role_assignment, ara_role_known). A role missing here cannot be set by anybody on a screen, and what needs
// its account is held for ever: tests/app-stock-transfer.test.mjs compares this list with the database.
export const ACCOUNT_ROLES=['INVENTORY','GOODS_RECEIVED_NOT_INVOICED','COST_OF_GOODS','STOCK_WASTE','STOCK_COUNT_DIFFERENCE','OPENING_EQUITY','SUPPLIER_PAYABLE',
  'SUPPLIER_ADVANCE','CASH_OVER_SHORT','CASH_ON_HAND','OWNER_SUSPENSE','SALES_REVENUE','SALES_DISCOUNT','CUSTOMER_RECEIVABLE','CUSTOMER_ADVANCE','WORK_IN_PROGRESS','GOODS_IN_TRANSIT'] as const;
export const LEDGER_OPS = {
  // UI-B04-S1 (067): every command HELD by its writer; the key is the writer's own hold key.
  // E1 (#169, #345): the two journal commands carry their request fields now, so admission is one change here (HELD -> SUPPORTED) plus the
  // writer's name in OP_FUNCTIONS, made only after the public writers are genuinely admitted (#344). Until then the route refuses both before
  // any database call, and the 084 writers refuse again (55000 POSTING_NOT_ADMITTED).
  b04_post_journal:{...C('PostJournal',{entity_id:'uuid',period_id:'uuid',posting_basis_id:'uuid',posting_basis_digest:'hash',lines:'ledger_lines',evidence_ids:'uuid[]',review_id:'uuid'}),outcome:'HELD' as const,reason:'POSTING_NOT_ADMITTED'},
  b04_reverse_journal:{...C('ReverseJournal',{journal_id:'uuid',reason:'text',correction_period_id:'uuid',evidence_ids:'uuid[]'}),outcome:'HELD' as const,reason:'POSTING_NOT_ADMITTED'},
  // UI-B04-S1 (PROVISIONAL; reads UI-13): fiscal periods and the chart of accounts through the native S1 writers (067, D-36). Each step is a
  // 052 request for exactly the payload the writer will adopt, two independent reviews on the Reviews screen, then the writer with the
  // final review. Registering a chart document needs C/299 RegisterEvidenceArtifact, which is HELD (058).
  b04_books:R(),
  b04_request_period_approval:C('DefineFiscalPeriod',{entity_id:'uuid',starts_on:'date',ends_on:'date',reason:'text',valid_until:'instant'}),
  b04_define_fiscal_period:C('DefineFiscalPeriod',{entity_id:'uuid',starts_on:'date',ends_on:'date',review_id:'uuid'}),
  b04_request_chart_approval:C('PublishChartOfAccounts',{entity_id:'uuid',revision:'int',account_definition_ref:'uuid',effective_from:'date',reason:'text',valid_until:'instant'}),
  b04_publish_chart_of_accounts:C('PublishChartOfAccounts',{entity_id:'uuid',revision:'int',account_definition_ref:'uuid',effective_from:'date',review_id:'uuid'}),
  // E4 (124): which account a legal entity, or one business of it, uses for a role. account_id is always said: null takes a business back to
  // the entity's default. expected_revision is the row's revision, 0 when nobody has set the role there yet.
  account_roles:R({entity_id:'uuid'}),
  // K-189 (5), K-191 (7) (217, 241): an account has a number; here a person gives it a name in all three languages. expected_revision is 0 for the first name.
  account_names:R({entity_id:'uuid'}),
  set_account_name:{...C('SetAccountName',{account_id:'uuid',names:'account_names',expected_revision:'int'}),requiresReads:['account_names']},
  set_account_role:{...C('SetAccountRole',{entity_id:'uuid',business_id:'uuid?',role_key:ACCOUNT_ROLES,account_id:'uuid_or_null',expected_revision:'int',effective_from:'instant',review_id:'uuid?'}),
    requiresReads:['account_roles']},
  // The first account of a role needs nobody else. A change of it, and a business's own account beside the entity's, is asked for here, approved
  // by other people, and then carried out by the person who asked: set_account_role with the same fields and the review_id the read gives.
  request_account_role_change:{...C('SetAccountRole',{entity_id:'uuid',business_id:'uuid?',role_key:ACCOUNT_ROLES,account_id:'uuid_or_null',expected_revision:'int',effective_from:'instant',
    reason:'text',valid_until:'instant'}),requiresReads:['account_roles']},
  // The options of a business (C-321, K-162 (1), K-176): what may be chosen, what is in force and what waits. A value belongs to the legal entity or
  // to one business of it. mode NONE is no limit, INHERIT goes back to the entity's value or the product's default. expected_revision is the
  // row's. Without effective_from the change counts from the moment it is carried out. A change that loosens a control is asked for first, approved
  // by another person, then carried out by the person who asked: the fields of `asked` in the read and its review_id.
  business_options:R({entity_id:'uuid'}),
  set_business_option:{...C('SetBusinessOption',{entity_id:'uuid',business_id:'uuid?',option_key:'key',mode:['VALUE','NONE','INHERIT'],value:'text?',reason:'text',expected_revision:'int',
    effective_from:'instant?',review_id:'uuid?'}),requiresReads:['business_options']},
  request_business_option:{...C('SetBusinessOption',{entity_id:'uuid',business_id:'uuid?',option_key:'key',mode:['VALUE','NONE','INHERIT'],value:'text?',reason:'text',expected_revision:'int',
    effective_from:'instant?',valid_until:'instant'}),requiresReads:['business_options']},
  // K-189 (2), K-196 (222, 223): a chart of accounts on the public way: the paper (open_evidence_intent and register_rule_definition_evidence, family account_definition_ref),
  // the request, another person's review, the registration by who asked. b04_publish_chart_of_accounts then gives it to a legal entity. charts names every value these take,
  // and with artifact_id the accounts of that paper, for the one who votes and for the next version.
  charts:R({artifact_id:'uuid?'}),
  request_chart_definition:{...C('RegisterRuleDefinition',{chart_key:'key',version_key:'key',artifact_id:'uuid',artifact_hash:'hash',intent_id:'uuid',valid_until:'instant'}),requiresReads:['charts']},
  register_chart_definition:{...C('RegisterRuleDefinition',{approval_id:'uuid',effective_from:'instant'}),requiresReads:['charts']},
  b04_register_chart_definition:H('PublishChartOfAccounts','EVIDENCE_PRODUCER_HELD'),
  b04_publish_fx_rate:H('PublishFXRate','FX_SOURCE_EVIDENCE_NOT_ADMITTED'),
  // UI-B04-S2 (068): every command HELD by its writer; the key is the writer's own hold key
  b04_close_period:H('ClosePeriod','RECONCILIATION_EVIDENCE_NOT_ADMITTED'),
  b04_reopen_period:H('ReopenPeriod','PERIOD_NOT_CLOSABLE'),
  // UI-B04-S3 (069): every command HELD by its writer; the key is the writer's own hold key
  b04_recognize_receivable:H('RecognizeReceivable','RECOGNITION_BASIS_NOT_ADMITTED'),
  b04_allocate_open_item:{...C('AllocateOpenItem',{open_item_id:'uuid',tender_id:'uuid',amount:'decimal',currency:'key'}),requiresReads:['supplier_payment_desk']},
  // C-263 (248, #511): what a payment paid of a supplier's bill comes off it again, whole, always with another person's approval. No money moves: it waits as money paid ahead
  // for another bill (request_advance_use_approval). paid_bills gives the whole request of each row; a person only writes the reason.
  paid_bills:R({entity_id:'uuid?',supplier_id:'uuid?'}),
  request_payment_off_bill_approval:{...C('ReverseTenderAllocation',{...offTheBill,valid_until:'instant'}),requiresReads:['paid_bills']},
  b04_reverse_tender_allocation:{...C('ReverseTenderAllocation',offTheBill),requiresReads:['paid_bills']},
};
