// B04 card W3 (#179, lane L2, C10-PURCHASE): the private supplier payment engine, receipt key b04_psp_postgres.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain (118 the invoice posting writer, 119 this engine).
// Under test (migration 119, all private, definer-only): the three wire contracts (C-261, C-202, C-263), api._open_item_position,
// api._plan_supplier_payment, api._post_supplier_payment and api._reverse_supplier_payment_allocation (control's ruling K-145).
//
// TWO KINDS OF EVIDENCE, kept apart (observed.evidence on every case):
//   SHIPPED_SCHEMA        the database exactly as the migrations leave it. No bank account or order can exist, so no payment.
//   SIMULATED_ADMISSION   acceptance:false. After PSP-03b this suite drops, in THIS throwaway database only, the physical CHECK (false) of
//                         orders, receipts and pay.bank_account and inserts synthetic ones as the owner (their producers are HELD or do not
//                         exist). The payables are REAL: each is written by the 118 invoice writer through the 116 and 113 engines. The
//                         payments, allocations, advances and reversals are REAL: the 119 writers through the 113 engine. The lift is
//                         committed (the two-session cases need committed rows); the runner drops the database.
//
//   PSP-01  structure: private functions, no K-1 / K-5 row; the ruled columns and keys; the producer guards and policies; which tables
//           stay held; the only writers; the three public commands are still their HELD stubs.
//   PSP-02  the three Master wire contracts: one canonical form; every malformed field is 23514 with its path.
//   PSP-03  unarmed: shapes first, then the missing marker; nothing written. PSP-03b: armed, the shipped schema has no bank account.
//   PSP-04  the plan of one transfer over three payables at two sites; nothing written.
//   PSP-04b the same transfer posted: one tender, per bill one allocation and one balanced journal at the bill's own site (Dr payable / Cr
//           bank), the remainder Dr supplier advance / Cr bank with its open item; the bank in the books moves by exactly the transfer.
//   PSP-05  refusals of the plan, each with the first offender named; the future, and an instant before the bill.
//   PSP-05b refusals of the writer: arguments, basis, accounts, the advance's place, a closed or missing period; nothing written.
//   PSP-06  outstanding is original minus allocated plus reversed, to the last unit.
//   PSP-06b reversal: the bank does not move, the bill is open again, the supplier owes the amount; the journal is reversed by link; once
//           only; every refusal; the bill can be paid again.
//   PSP-07  two plans against one open item serialize; opposite order does not deadlock.
//   PSP-07b two payments of one bill, two payments with one bank reference, two reversals of one allocation: each pair has one effect.
//   PSP-08  isolation: another tenant, REPEATABLE READ, the caller's context, a dead marker.
//   PSP-08b idempotent replay of a payment and of a reversal: the first result, nothing written, also on one shared occurrence; anything else
//           there is 23505; one bank reference is one payment.
//   PSP-10  one writer per effect: direct INSERT, UPDATE and DELETE refused; the flag opens nothing by itself and does not survive.
//   PSP-11  one transaction: a caller that fails afterwards, a journal that is refused halfway: nothing stays.
//   PSP-12  reconciliation of everything the cases above posted (it needs them): bank = tenders, payables and advances = open items,
//           every journal and every site balanced.
//   PSP-09  NOT_RUN with re-entry: the public commands and what is held.
//
// Usage: node tests/b04-pay-supplier-payment-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database] = process.argv;
const H=await harness('b04psp',['clerk','setter','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish,seedEvidence}=H;
const empty=c=>Object.keys(c).length===0;
const same=(c,want)=>JSON.stringify(Object.entries(c).sort())===JSON.stringify(Object.entries(want).sort());
const norm=v=>Array.isArray(v)?v.map(norm):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,norm(v[k])])):v;
const eq=(a,b)=>JSON.stringify(norm(a))===JSON.stringify(norm(b));
const ROLL=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const why=async f=>{try{return {out:'OK',value:await f()};}catch(e){return {out:e?.code?`${e.code}:${e.message}`:String(e?.message??e),detail:e?.detail??null};}};
const SHIPPED='SHIPPED_SCHEMA',SIM='SIMULATED_ADMISSION of orders, receipts and bank accounts (throwaway database only; acceptance:false); payables, payments and reversals are written by the real 118 and 119 writers';

const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk','setter'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal'),pb:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId,POLICY_B=worlds.extra.pb.policyVersionId;
const R={
  tender:'23514:bank_tender_request_invalid',alloc:'23514:open_item_allocation_request_invalid',rev:'23514:allocation_reversal_request_invalid',request:'23514:supplier_payment_request_invalid',
  unarmed:'55000:HELD: PAYMENT_NOT_ADMITTED: supplier payments are planned only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))',
  inflow:'55000:HELD: PAYMENT_INFLOW_HELD: an INFLOW is a customer collection and belongs to the receivable side (B05); re-entry the receivable producer and its allocation rule',
  fx:"55000:HELD: PAYMENT_FX_HELD: a payment in another currency than the entity's base currency needs an explicit FX basis (C-202) and its rate source; re-entry the FX rate rule",
  bank:'23503:supplier_payment_bank_account_unknown',bankState:'23514:supplier_payment_bank_account_state',currency:'23514:supplier_payment_currency_mismatch',
  party:'23503:supplier_payment_party_unknown',evidence:'23503:supplier_payment_evidence_unknown',item:'23503:supplier_payment_open_item_unknown',
  entity:'23514:supplier_payment_entity_mismatch',partyMismatch:'23514:supplier_payment_party_mismatch',side:'23514:supplier_payment_side_mismatch',
  over:'23514:supplier_payment_over_allocated',exceeds:'23514:supplier_payment_exceeds_tender',future:'23514:supplier_payment_in_future',early:'23514:supplier_payment_before_bill',
  dup:'23505:supplier_payment_duplicate_reference',post:'23514:supplier_payment_post_invalid',basis:'23514:supplier_payment_basis_mismatch',account:'23514:supplier_payment_account_invalid',
  scope:'23514:supplier_payment_scope_mismatch',ledger:'23514:supplier_payment_bank_ledger_mismatch',reopened:'23514:supplier_payment_before_reversal',
  conflict:'23505:supplier_payment_effect_conflict',
  unarmedPost:'55000:HELD: PAYMENT_NOT_ADMITTED: supplier payments are posted only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))',
  rPost:'23514:allocation_reversal_post_invalid',rConflict:'23505:allocation_reversal_effect_conflict',rUnknown:'23503:allocation_reversal_original_unknown',rOfRev:'23514:allocation_reversal_of_reversal',
  rDone:'23505:allocation_reversal_already_reversed',rCur:'23514:allocation_reversal_currency_mismatch',rAbove:'23514:allocation_reversal_above_original',rEvidence:'23503:allocation_reversal_evidence_unknown',
  rFuture:'23514:allocation_reversal_in_future',rBefore:'23514:allocation_reversal_before_original',rAccount:'23514:allocation_reversal_account_invalid',
  rPart:'55000:HELD: PAYMENT_PARTIAL_REVERSAL_HELD: a part of an allocation cannot be reversed by link (a link mirrors a whole journal); reverse it whole and allocate again; re-entry a control ruling on partial reversal',
  rLine:'55000:HELD: PAYMENT_TENDER_LINE_HELD: a PAY_TENDER_LINE belongs to a customer order (B05); re-entry its writer',
  guard:t=>`55000:HELD: ${t} is produced only by its B04 ${t==='pay.tender'?'S8':'S3'} writer (D-30)`,
};
const OPENED=['pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation','fin.open_item'];
const HELD4=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line'];
// orders and receipts are opened by the goods receipt stack (E4) for its own two commands; this suite runs before and after it, and still writes its
// order and receipt fixtures directly: with triggers off (the producer guard), every constraint of the tables stays in force
const E4=(await admin`SELECT to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NOT NULL x`)[0].x;
const direct=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;return f(tx);});
const receiptLine=(tx,row)=>tx`INSERT INTO pur.receipt_line ${tx(E4?row:(({base_qty,...r})=>r)(row))}`;
const perUnit=u=>({[U.g]:0.001,[U.sack]:50,[U.bag]:25,[U.tin]:4})[u]??1;   // base units in one received unit, as the conversions published below
const SIG='api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)';
const iso=d=>d.toISOString().slice(0,10);
const TODAY=iso(new Date()),DUE=iso(new Date(Date.now()+30*86_400_000));

// the writer, called as the owner (it runs as c10_definer)
let AT0=new Date();let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing
const ctx={};
const post=({T=A.T,o,policy=POLICY,when,req,basis},tx=admin)=>
  tx`SELECT api._post_supplier_invoice_match(${T}::uuid,${o}::uuid,${policy}::uuid,${when??at()}::timestamptz,${req===null?null:tx.json(req)}::jsonb,${basis===null?null:tx.json(basis??{payable_account_id:ctx.AP,due_date:DUE})}::jsonb) AS r`.then(r=>r[0].r);
const REQ=(over={})=>({po_id:uuid(),supplier_id:uuid(),invoice_number:'INV-PIP-0001',invoice_date:TODAY,currency:'XTS',receipt_ids:[uuid()],
  invoice_lines:[{po_line_id:uuid(),qty:'100',unit_price:'55.5',tax_amount:'0',receipt_allocations:[{receipt_line_id:uuid(),quantity:'100000',uom_id:uuid()}]}],...over});


const FN=['_allocation_reversal_request','_bank_tender_request','_open_item_allocation_request','_open_item_position','_payment_allocation_list','_payment_effects','_plan_payment_allocations','_plan_supplier_payment','_post_payment_effects','_post_supplier_payment','_reverse_supplier_payment_allocation','_w3_advance_item','_w3_field_fault','_w3_two_lines'];
const PAY_HELD=['pay.bank_account','pay.payment_attempt','pay.clearing_item','pay.tender_allocation','pay.tender_allocation_line'];
const tenderReq=(o={})=>({bank_account_id:uuid(),party_id:uuid(),amount:'1000',currency:'XTS',direction:'OUTFLOW',actual_at:at(),external_ref:'TXN-'+uuid().slice(0,12),evidence_id:uuid(),...o});
// what later migrations opened: each of the three commands in front of this engine, and the bank accounts of RegisterBankAccount
const PUBLIC=Object.fromEntries((await admin`SELECT action_key a, handler_migration m, state s FROM iam.grantable_action WHERE action_key IN ('RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation')`).map(r=>[r.a,r]));
const OPEN=Object.values(PUBLIC).filter(r=>r.s==='SUPPORTED').map(r=>r.a).sort(),BANKS=(await admin`SELECT 1 FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attname='ledger_account_id'`).length===1;
if(BANKS)PAY_HELD.shift();
const planPay=(T,tender,allocs,tx=admin)=>tx`SELECT api._plan_supplier_payment(${T}::uuid,${tender===null?null:tx.json(tender)}::jsonb,${allocs===null?null:tx.json(allocs)}::jsonb) AS r`.then(r=>r[0].r);
const pay=({T=A.T,o,policy=POLICY,t,al,basis},tx=admin)=>tx`SELECT api._post_supplier_payment(${T}::uuid,${o}::uuid,${policy}::uuid,${t===null?null:tx.json(t)}::jsonb,${al===null?null:tx.json(al)}::jsonb,
  ${basis===null?null:tx.json(basis??{bank_ledger_account_id:ctx.BK})}::jsonb) AS r`.then(r=>r[0].r);
const undo=({T=A.T,o,policy=POLICY,when,req,basis},tx=admin)=>tx`SELECT api._reverse_supplier_payment_allocation(${T}::uuid,${o}::uuid,${policy}::uuid,${when??at()}::timestamptz,${tx.json(req)}::jsonb,
  ${tx.json(basis??{advance_account_id:ctx.ADV})}::jsonb) AS r`.then(r=>r[0].r);
const fn1=(name,req,tx=admin)=>tx`SELECT ${tx.unsafe('api.'+name)}(${req===null?null:tx.json(req)}::jsonb) AS r`.then(r=>r[0].r);
const position=(T,id)=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${T},true)`;return (await tx`SELECT api._open_item_position(${T}::uuid,${id}::uuid) AS r`)[0].r;});

// ======================================================================== structure (the database as migrated)
await test('PSP-01',async(o,ok)=>{
  o.evidence=SHIPPED;
  o.fns=await admin`SELECT p.proname n, p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${FN}) ORDER BY 1`;
  ok(eq(o.fns.map(f=>f.n),FN)&&o.fns.every(f=>f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub&&f.definer),
    'all fourteen functions: definer-owned, pinned search_path, no app, reader or PUBLIC EXECUTE');
  const by=n=>o.fns.find(f=>f.n===n);
  ok(eq(o.fns.filter(f=>f.def).map(f=>[f.n,f.vol]),[['_plan_supplier_payment','v'],['_post_supplier_payment','v'],['_reverse_supplier_payment_allocation','v']]),'the plan and the two writers are SECURITY DEFINER and VOLATILE, the rest SECURITY INVOKER');
  ok(by('_open_item_position').vol==='s'&&by('_bank_tender_request').vol==='s'&&by('_payment_effects').vol==='s'&&['_w3_field_fault','_payment_allocation_list','_open_item_allocation_request','_allocation_reversal_request','_w3_two_lines'].every(n=>by(n).vol==='i'),
    'the position and the tender contract are STABLE, the other contracts IMMUTABLE');
  o.k=(await admin`SELECT (SELECT count(*)::int FROM iam.grantable_action WHERE handler = ANY(${FN})) k1,(SELECT count(*)::int FROM sas.action_work_class WHERE action_key IN ('RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation')) k5`)[0];
  ok(o.k.k1===0&&o.k.k5===OPEN.length,'no K-1 row of its own, and a K-5 row only for a command that is SUPPORTED: the core is not a command');
  o.cmds=await admin`SELECT action_key,handler_migration,state FROM iam.grantable_action WHERE action_key IN ('RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation') ORDER BY 1`;
  ok(o.cmds.length===3&&o.cmds.every(c=>c.state==='SUPPORTED'||(c.state==='HELD'&&c.handler_migration===(c.action_key==='RecordManualBankTender'?'074':'069'))),'each of the three commands is HELD at its own migration or opened by a later one');
  o.holds=(await admin`SELECT conrelid::regclass::text t FROM pg_constraint WHERE conrelid = ANY(${PAY_HELD}::regclass[]) AND conname LIKE '%\_unadmitted' AND pg_get_constraintdef(oid)='CHECK (false)'`).map(r=>r.t).sort();
  ok(eq(o.holds,[...PAY_HELD].sort()),'every other pay.* table keeps CHECK (false), pay.bank_account until RegisterBankAccount (150, card W4, opened the two cash tables)');
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+("?pay"?\\s*\\.|"?fin"?\\s*\\.\\s*"?open_item)'} ORDER BY 1`).map(r=>r.f);
  o.writers=o.writers.filter(f=>!(BANKS&&f==='api.register_bank_account')&&!(OPEN.includes('AllocateOpenItem')&&f==='api._post_advance_use'));
  ok(eq(o.writers,['api._post_cash_count_difference','api._post_payment_effects','api._post_supplier_cash_payment','api._post_supplier_invoice_match','api._post_supplier_payment','api._record_cash_handover','api._record_cash_shift_action','api._reverse_supplier_payment_allocation','api._use_customer_advance','api._w3_advance_item','api.commit_order','api.recognize_supplier_credit_note','api.record_cash_tender','api.record_operating_expense','api.record_verified_refund','api.reverse_operating_expense','api.reverse_supplier_credit_note','api.reverse_supplier_payment']),'only the invoice writer, the two payment writers with their two helpers, the four cash writers of 150 and 151, the two expense commands, the counter sale (177), cash from a customer (178), cash given back (181), the use of a customer advance (190) and a payment to a supplier taken back (264) and a supplier\'s credit note with its way back (269, 270) write a pay.* table, an open item or an allocation');
  // the ruled storage (K-145 (2), (3))
  o.cons=Object.fromEntries((await admin`SELECT conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname IN ('tender_bank_facts_all_or_none','tender_cash_shift_unadmitted','tender_bank_reference_once','tender_direction_known','open_item_allocation_tender_id_fkey')`).map(r=>[r.n,r.d]));
  ok(eq(o.cons,{tender_bank_reference_once:'UNIQUE (tenant_id, bank_account_id, external_ref, reference_no)',
    tender_direction_known:"CHECK ((direction = ANY (ARRAY['INFLOW'::text, 'OUTFLOW'::text])))",open_item_allocation_tender_id_fkey:'FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT'}),'one tender per bank reference (263: its number is 1 unless every earlier one was written wrong), every allocation linked to its tender (151 replaced the bank-facts check by tender_facts_of_one_source; its suite pins that)');
  o.more=(await admin`SELECT conname n FROM pg_constraint WHERE conrelid='pay.tender'::regclass AND convalidated AND conname = ANY(${['tender_actual_at_check','tender_external_ref_check','tender_basis_digest_check',
    'tender_bank_account_id_fkey','tender_party_id_fkey','tender_evidence_id_fkey','tender_bank_ledger_account_id_fkey']}) ORDER BY 1`).map(r=>r.n);ok(o.more.length===7,'three column checks and the four links of a tender (bank account, party, evidence, ledger account)');
  o.basis=(await admin`SELECT pg_get_constraintdef(oid) d, convalidated v FROM pg_constraint WHERE conrelid='fin.open_item_allocation'::regclass AND conname='open_item_allocation_one_basis'`)[0];ok(o.basis?.d==='CHECK ((num_nonnulls(tender_id, supplier_credit_id) = 1))'&&o.basis.v,'an allocation has exactly one basis: a tender, or since 269 a supplier\'s credit note; without one it cannot be stored');
  const MARK='((tenant_id = aud.rls_tenant()) AND (sas.live_synthetic_marker() IS NOT NULL))';
  // since K-203 these select policies ask for the marker once per statement (the form of 122); the rows they admit are the same
  const ONCE=MARK.replace('sas.live_synthetic_marker()','( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)');
  o.tables=await admin`SELECT c.oid::regclass::text t, c.relrowsecurity AND c.relforcerowsecurity forced, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'SELECT') app_r, has_table_privilege('c10_app_writer',c.oid,'INSERT') app_w,
      (SELECT array_agg(g.tgname::text ORDER BY g.tgname) FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND g.tgtype & 7 = 7 AND g.tgenabled='O') trg,
      (SELECT jsonb_object_agg(q.polname, coalesce(pg_get_expr(q.polqual,q.polrelid),pg_get_expr(q.polwithcheck,q.polrelid))) FROM pg_policy q WHERE q.polrelid=c.oid) pol
    FROM pg_class c WHERE c.oid = ANY(${['pay.tender','fin.open_item_allocation','fin.open_item']}::regclass[]) ORDER BY 1`;
  ok(o.tables.length===3&&o.tables.every(x=>x.forced&&x.ins&&!x.upd&&!x.del&&!x.app_r&&!x.app_w&&eq(x.pol,{c10_definer_select:ONCE,c10_definer_insert:MARK})),'the opened tables: forced row security, INSERT for the definer only, policies bound to tenant and live marker, nothing for the app role');
  ok(eq(Object.fromEntries(o.tables.map(x=>[x.t,x.trg])),{'fin.open_item':['a_guard_b04_producer','check_b04_open_item','check_customer_advance','check_w4_cash_ledger_use'],'fin.open_item_allocation':['a_guard_b04_producer','check_b04_open_item_allocation','check_customer_cash_reversal','guard_allocation_not_an_expense','guard_allocation_not_taken_back','guard_open_item_not_taken_back'],'pay.tender':['guard_b04_producer','number_bank_reference','tender_fits_its_drawer','tender_gives_back_a_payment','tender_gives_back_an_advance']}),
    'each has its producer guard, which fires before 087\'s own check');
  o.after=(await admin`SELECT pg_get_triggerdef(g.oid) d, g.tgenabled e FROM pg_trigger g WHERE g.tgname='check_w3_allocation_tender'`)[0];
  ok(o.after?.e==='O'&&/ AFTER INSERT ON fin\.open_item_allocation REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT /.test(o.after.d),'allocations are checked against their tender once per statement');
});

// ======================================================================== the three Master wire contracts (pure)
await test('PSP-02',async(o,ok)=>{
  o.evidence=SHIPPED;
  const B1='0A000000-0000-4000-8000-00000000000A',t=tenderReq({bank_account_id:B1,amount:'1000.50000000',actual_at:'2026-12-24T15:30:00+06:00'});
  o.tender=await fn1('_bank_tender_request',t);
  ok(eq(o.tender,{...t,bank_account_id:B1.toLowerCase(),amount:'1000.5',actual_at:'2026-12-24T09:30:00.000000Z'}),'C-261: uuids in lower case, the amount without trailing zeros, the instant in UTC');
  const dOf=async(fn,req)=>{const x=await why(()=>fn1(fn,req));return [x.out,x.detail];};
  const T=[['a request that is an array',[t],'request'],['an unknown key',{...t,note:'x'},'request: unknown key'],['a missing evidence',(({evidence_id,...r})=>r)(t),'evidence_id'],
    ['an amount as a number',{...t,amount:1000},'amount'],['an amount with 9 places',{...t,amount:'1.000000001'},'amount'],['a leading zero',{...t,amount:'01'},'amount'],['a negative amount',{...t,amount:'-1'},'amount'],
    ['a zero amount',{...t,amount:'0'},'amount: out of range'],['an amount of 10^26',{...t,amount:'1'+'0'.repeat(26)},'amount: out of range'],['an amount of 37 characters',{...t,amount:'1'.repeat(28)+'.'+'1'.repeat(8)},'amount'],
    ['a lower-case currency',{...t,currency:'xts'},'currency'],['another direction',{...t,direction:'OUT'},'direction'],['an instant without offset',{...t,actual_at:'2026-12-24T15:30:00'},'actual_at'],
    ['a date only',{...t,actual_at:'2026-12-24'},'actual_at'],['the 30th of February',{...t,actual_at:'2026-02-30T10:00:00Z'},'actual_at'],['an offset of 16 hours',{...t,actual_at:'2026-12-24T10:00:00+16:00'},'actual_at'],['an offset of -23:59',{...t,actual_at:'2026-12-24T10:00:00-23:59'},'actual_at'],['a bank reference with a space',{...t,external_ref:'TXN 1'},'external_ref'],
    ['an empty bank reference',{...t,external_ref:''},'external_ref'],['a bank reference of 161 characters',{...t,external_ref:'x'.repeat(161)},'external_ref'],['a party that is not a uuid',{...t,party_id:'mills'},'party_id']];
  o.tender_refused={};for(const [label,req,d] of T){const [out,detail]=await dOf('_bank_tender_request',req);o.tender_refused[label]=detail;ok(out===R.tender&&detail===d,'C-261 '+label+': 23514, path '+d);}
  ok((await dOf('_bank_tender_request',null))[0]===R.tender,'C-261 a null request: 23514');
  ok((await fn1('_bank_tender_request',{...t,amount:'9'.repeat(26)+'.99999999',external_ref:'x'.repeat(160)})).amount==='9'.repeat(26)+'.99999999','C-261 the largest amount and a reference of 160 characters are accepted');
  const a={open_item_id:uuid().toUpperCase(),tender_id:uuid(),amount:'600.00',currency:'XTS'};
  o.alloc=await fn1('_open_item_allocation_request',a);ok(eq(o.alloc,{...a,open_item_id:a.open_item_id.toLowerCase(),amount:'600'}),'C-202: the four fields (K-145 (3) drops allocation_basis_id), normalized');
  for(const [label,req,d] of [['with the dropped allocation_basis_id',{...a,allocation_basis_id:uuid()},'request: unknown key'],['without the tender',(({tender_id,...r})=>r)(a),'tender_id'],['a zero amount',{...a,amount:'0.0'},'amount: out of range'],['an unknown key',{...a,evidence_id:uuid()},'request: unknown key'],['a tender that is not a uuid',{...a,tender_id:'1'},'tender_id']]){
    const [out,detail]=await dOf('_open_item_allocation_request',req);ok(out===R.alloc&&detail===d,'C-202 '+label+': 23514, path '+d);}
  const r={allocation_id:uuid(),reversal_amount:'10',currency:'XTS',reason:'Synthetic wrong payable',evidence_id:uuid(),review_id:uuid(),allocation_kind:'FIN_OPEN_ITEM'};
  o.rev=await fn1('_allocation_reversal_request',r);ok(eq(o.rev,r),'C-263: the seven Master fields');
  for(const [label,req,d] of [['another allocation kind',{...r,allocation_kind:'ORDER'},'allocation_kind'],['an empty reason',{...r,reason:''},'reason'],['a reason of 4001 characters',{...r,reason:'x'.repeat(4001)},'reason'],
      ['without the review',(({review_id,...q})=>q)(r),'review_id'],['a zero reversal',{...r,reversal_amount:'0'},'reversal_amount: out of range']]){
    const [out,detail]=await dOf('_allocation_reversal_request',req);ok(out===R.rev&&detail===d,'C-263 '+label+': 23514, path '+d);}
  ok((await fn1('_allocation_reversal_request',{...r,allocation_kind:'PAY_TENDER_LINE',reason:'x'.repeat(4000)})).allocation_kind==='PAY_TENDER_LINE','C-263 PAY_TENDER_LINE and a reason of 4000 characters are accepted');
});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('PSP-03',async(o,ok)=>{
  o.evidence=SHIPPED;o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const one=[{open_item_id:uuid(),amount:'1'}];
  const a=await nw(()=>planPay(A.T,{...tenderReq(),amount:'0'},one));ok(a.out===R.tender&&empty(a.changed),'a malformed tender: 23514 first, nothing written');
  for(const [label,al] of [['a null list',null],['an allocation with an unknown key',[{...one[0],currency:'XTS'}]],['an open item named twice',[one[0],{...one[0],amount:'2'}]],['a zero allocation',[{...one[0],amount:'0'}]]]){
    const x=await nw(()=>planPay(A.T,tenderReq(),al));ok(x.out===R.request&&empty(x.changed),label+': 23514 before the marker check');}
  ctx.BK=uuid();const full={o:uuid(),t:tenderReq(),al:one,basis:{bank_ledger_account_id:uuid()}},b3={advance_account_id:uuid(),business_id:uuid(),site_id:uuid()};
  for(const [label,over] of [['no occurrence',{o:null}],['no policy version',{policy:null}],['no allocations argument',{al:null}],['no basis',{basis:null}],['an empty basis',{basis:{}}],['an unknown basis key',{basis:{...full.basis,due_date:TODAY}}],
      ['a bank ledger account that is not a uuid',{basis:{bank_ledger_account_id:'1000'}}],['an advance account without its place',{basis:{...full.basis,advance_account_id:uuid()}}],['a JSON null in the basis',{basis:{...full.basis,...b3,site_id:null}}],['a basis that is an array',{basis:[]}]]){
    const x=await nw(()=>pay({...full,...over}));ok(x.out===R.post&&empty(x.changed),'the writer with '+label+': 23514, nothing written');}
  const z=await nw(()=>pay({...full,t:{...full.t,amount:'0'}}));ok(z.out===R.tender&&empty(z.changed),'the writer with a malformed tender: 23514');
  const u1=await nw(()=>pay(full));ok(u1.out===R.unarmedPost&&empty(u1.changed),'the writer without a live marker: 55000, nothing written');
  const rq={allocation_id:uuid(),reversal_amount:'1',currency:'XTS',reason:'Synthetic',evidence_id:uuid(),review_id:uuid(),allocation_kind:'FIN_OPEN_ITEM'};
  for(const [label,over,want] of [['no occurrence',{o:null},R.rPost],['an unknown basis key',{basis:{advance_account_id:uuid(),x:1}},R.rPost],['a basis without its account',{basis:{}},R.rPost],['a malformed request',{req:{...rq,reason:''}},R.rev],['no live marker',{},R.unarmedPost]]){
    const x=await nw(()=>undo({o:uuid(),req:rq,basis:{advance_account_id:uuid()},...over}));ok(x.out===want&&empty(x.changed),'the reversal with '+label+': refused, nothing written');}
  const c=await nw(()=>planPay(A.T,tenderReq(),one));o.unarmed=c.out;ok(c.out===R.unarmed&&empty(c.changed),'no live marker: 55000 PAYMENT_NOT_ADMITTED, nothing written');
});

// ======================================================================== fixtures
const MK=pre??await provisionIsolation(admin,database);
const entity=async(T,cur='XTS')=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${T},'ENTITY',${E},now()-interval '600 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04pip-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04pip-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
for(const c of ['CreateSite','CreateLocation']){await A.grant('owner',c);await B.grant('other',c);}
const business=async(X,E,name)=>{const Bz=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${X.T},1,now(),now(),${name},${PROFILE},'ACTIVE',${'setup-b04pip-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},'2025-01-01T00:00:00Z',NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${X.T},'BUSINESS',${E},${Bz},'2025-01-01T00:00:00Z',NULL)`;});
  return Bz;};
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'pip-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P[who]},${d},${'k-pip-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'pur.invoice_match',${id},${'0'.repeat(64)},${P.clerk},now(),now(),'RECORDED')`;return id;};
const location=async(X,who,SI)=>{const L=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation'),O=await occ(X.T);
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now(),now(),${SI},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now(),${P[who]},${d},${O})`;return L;};
const place=async(X,who,Bz,E)=>{const s=await site(X,who,Bz);return {site:s,loc:await location(X,who,s),biz:Bz,ent:E};};
// one legal entity with a bakery (two branches) and a sweet shop; a second legal entity with a paint business; another tenant
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);
const BAKERY=await business(A,EA,'Synthetic bakery'),SWEETS=await business(A,EA,'Synthetic sweet shop'),PAINT=await business(A,EA2,'Synthetic paint and hardware'),BB=await business(B,EB,'Synthetic other tenant');
const MAIN=await place(A,'owner',BAKERY,EA),BRANCH=await place(A,'owner',BAKERY,EA),SHOP=await place(A,'owner',SWEETS,EA),STORE=await place(A,'owner',PAINT,EA2),OTHER=await place(B,'other',BB,EB);
const PLACES=[MAIN,BRANCH,SHOP,STORE,OTHER],placeOf=loc=>PLACES.find(p=>p.loc===loc);
const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const ym=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k,1)).toISOString().slice(0,10);
const endOf=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
const NOW0=new Date();
await period(A.T,EA,ym(NOW0,0),endOf(NOW0,0));await period(A.T,EA,ym(NOW0,1),endOf(NOW0,1));await period(A.T,EA2,ym(NOW0,0),endOf(NOW0,1));await period(B.T,EB,ym(NOW0,0),endOf(NOW0,1));
const monthsAhead=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,10,10));
ctx.INV=await account(A.T,EA,'1300');ctx.GRNI=await account(A.T,EA,'2100','LIABILITY');ctx.AP=await account(A.T,EA,'2000','LIABILITY');ctx.AP_OTHER=await account(A.T,EA,'2001','LIABILITY');
ctx.NOTLIAB=await account(A.T,EA,'1301');ctx.INV2=await account(A.T,EA2,'1300');ctx.GRNI2=await account(A.T,EA2,'2100','LIABILITY');ctx.AP2=await account(A.T,EA2,'2000','LIABILITY');
ctx.INVB=await account(B.T,EB,'1300');ctx.GRNIB=await account(B.T,EB,'2100','LIABILITY');ctx.APB=await account(B.T,EB,'2000','LIABILITY');
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),sack:await unit(A.T,'sack','MASS',0),bag:await unit(A.T,'bag','COUNT',0),ltr:await unit(A.T,'ltr','VOLUME',3),tin:await unit(A.T,'tin','COUNT',0)};
const UB={kg:await unit(B.T,'kg','MASS',3),g:await unit(B.T,'g','MASS',0)};
for(const c of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',c);
for(const c of ['RegisterItem','PublishConversion','RegisterParty'])await B.grant('other',c);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={flour:await regItem('setter',A.T,'Synthetic flour',U.kg),sugar:await regItem('setter',A.T,'Synthetic sugar',U.kg),nails:await regItem('setter',A.T,'Synthetic nails',U.kg),
  paint:await regItem('setter',A.T,'Synthetic emulsion paint',U.ltr)};
const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB.kg);
const conv=(who,X,from,to,n,d,item=null)=>as(who,tx=>tx`SELECT * FROM api.publish_conversion(${S(who)}, ${X.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,
  rounding:'HALF_EVEN',effective_from:new Date(Date.now()-1000).toISOString(),...(item?{item_id:item}:{})})}, ${key('c')})`).then(r=>r[0].conversion_id);
const CV={g:await conv('setter',A,U.g,U.kg,'1','1000'),sack:await conv('setter',A,U.sack,U.kg,'50','1'),sugarBag:await conv('setter',A,U.bag,U.kg,'25','1',I.sugar),tin:await conv('setter',A,U.tin,U.ltr,'4','1',I.paint)};
await conv('other',B,UB.g,UB.kg,'1','1000');
const party=async(who,X,name)=>(await as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)}, ${X.T}::uuid,
  ${tx.json({party_name:name,party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})}, ${key('party')})`))[0].party_id;
const MILLS=await party('setter',A,'Synthetic Mills'),TRADERS=await party('setter',A,'Synthetic Traders'),SUPB=await party('other',B,'Synthetic Mills');
// C-311 SetBusinessItemProfile, promoted in this throwaway database only (the 116 suite precedent), granted at each business scope
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
const scopeOf=async(T,b)=>(await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind='BUSINESS' AND business_id=${b}`)[0].id;
const grantProfile=async(X,who,b)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},'SetBusinessItemProfile',${await scopeOf(X.T,b)},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
for(const b of [BAKERY,SWEETS,PAINT])await grantProfile(A,'setter',b);await grantProfile(B,'other',BB);
const profile=(who,X,b,item,uom)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${X.T}::uuid, ${tx.json({business_id:b,item_id:item,expected_revision:0,
  effective_from:new Date(Date.now()+500).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom})}, ${key('p')})`);
for(const b of [BAKERY,SWEETS])for(const it of [I.flour,I.sugar,I.nails])await profile('setter',A,b,it,U.kg);
await profile('setter',A,PAINT,I.paint,U.ltr);await profile('other',B,BB,IB,UB.kg);
ctx.MREF=uuid();ctx.MREFB=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  for(const [id,X] of [[ctx.MREF,A],[ctx.MREFB,B]])await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref','moving-average/1',${X.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
await sleep(600);AT0=new Date();   // the item profiles are in force 500 ms after they were set
const lines=jid=>admin`SELECT line_no::int line_no,account_id,trim_scale(debit_base)::text dr,trim_scale(credit_base)::text cr,business_id,site_id,currency FROM fin.journal_line WHERE journal_id=${jid} ORDER BY line_no`;
const bal=async(acct,where={})=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${acct}
  AND (${where.site??null}::uuid IS NULL OR site_id=${where.site??null})`)[0].b;
const seen=async T=>admin.begin(async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;
  return (await t`SELECT (SELECT count(*)::int FROM pur.invoice_match) m,(SELECT count(*)::int FROM pur.invoice_match_line) l,(SELECT count(*)::int FROM pur.invoice_receipt_allocation) a,(SELECT count(*)::int FROM fin.open_item) i`)[0];});
const counts=async(c=admin)=>(await c`SELECT (SELECT count(*)::int FROM pur.invoice_match) m,(SELECT count(*)::int FROM pur.invoice_match_line) l,(SELECT count(*)::int FROM pur.invoice_receipt_allocation) a,
  (SELECT count(*)::int FROM fin.open_item) i,(SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM fin.journal_line) jl`)[0];


// ======================================================================== the shipped schema, armed
await test('PSP-03b',async(o,ok)=>{
  o.evidence=SHIPPED;
  const x=await nw(()=>planPay(A.T,tenderReq(),[{open_item_id:uuid(),amount:'1'}]));o.no_bank=x.out;ok(x.out===R.bank&&empty(x.changed),'a complete payment: no such bank account (none can exist), nothing written');
  const e1=await refusal(()=>w`SELECT api._plan_supplier_payment(${A.T}::uuid,${w.json(tenderReq())}::jsonb,${w.json([{open_item_id:uuid(),amount:'1'}])}::jsonb)`),
    e2=await refusal(()=>w`SELECT api._bank_tender_request(${w.json(tenderReq())}::jsonb)`),e3=await refusal(()=>as('clerk',tx=>tx`SELECT api._open_item_position(${A.T}::uuid,${uuid()}::uuid)`));
  const e4=await refusal(()=>w`SELECT api._post_supplier_payment(${A.T}::uuid,${uuid()}::uuid,${POLICY}::uuid,${w.json(tenderReq())}::jsonb,${w.json([])}::jsonb,${w.json({})}::jsonb)`),
    e5=await refusal(()=>w`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${uuid()}::uuid,${POLICY}::uuid,now(),${w.json({})}::jsonb,${w.json({})}::jsonb)`);
  o.app=[e1,e2,e3,e4,e5];ok(o.app.every(e=>e.startsWith('42501:')),'the app role and a bound subject cannot execute a writer, the plan, a contract or the position');
  const stubs=[];for(const [fn,req] of [['record_manual_bank_tender',tenderReq()],['allocate_open_item',{open_item_id:uuid(),tender_id:uuid(),amount:'1',currency:'XTS',allocation_basis_id:uuid()}],['reverse_tender_allocation',{allocation_id:uuid(),reversal_amount:'1',currency:'XTS',reason:'Synthetic',evidence_id:uuid(),review_id:uuid(),allocation_kind:'FIN_OPEN_ITEM'}]]){
    const x2=await nw(()=>as('clerk',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('clerk')},${A.T}::uuid,${tx.json(req)},${key('w3')})`));stubs.push(x2.out);ok((x2.out.startsWith('55000:HELD: ')||(OPEN.length&&/^(42501|23514):/.test(x2.out)))&&empty(x2.changed),'api.'+fn+' is HELD, or refuses this request when a later migration opened it; nothing written');}
  o.stubs=stubs;
});
// ======================================================================== SIMULATED ADMISSION of orders and receipts (this throwaway database only)
for(const t of HELD4)await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${t.split('.')[1]}_unadmitted`);
let nOrder=0;
const order=({X=A,supplier=MILLS,entity=EA,currency='XTS',state='PART_RECEIVED',lines})=>direct(async tx=>{const id=uuid(),ids=[];let n=0;
  await tx`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
    VALUES (${id},${X.T},1,now(),now(),${supplier},${entity},${'PO-PIP-'+(++nOrder)},${currency},'1000000000',${state})`;
  for(const l of lines){const lid=uuid();ids.push(lid);
    await tx`INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      VALUES (${lid},${X.T},1,now(),now(),${id},${++n},${l.item},'Synthetic order line',${l.qty},${l.uom},${l.price})`;}
  return {id,lines:ids,spec:lines,supplier,entity,currency,X};});
// a receipt: evidence and lines (direct rows), and unless posted:false the receipt writer's stock side through the real 116 engine
const receive=async(po,{lines,posted=true,X=po.X}={})=>{const id=uuid(),ids=[];let n=0;
  const ev=await seedEvidence(X.T,X.R,X.vf,{key:'grn-'+id.slice(0,8),body:JSON.stringify({synthetic_goods_receipt:id})});const O=await occ(X.T);
  await direct(tx=>tx`INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
    VALUES (${id},${X.T},1,clock_timestamp(),clock_timestamp(),${po.id},${O},clock_timestamp(),${ev.artifact},'RECORDED')`);
  for(const l of lines){const lid=uuid();ids.push(lid);
    const base_qty=String(Number(l.qty)*perUnit(l.uom));
    await direct(tx=>receiptLine(tx,{id:lid,tenant_id:X.T,parent_id:id,line_no:++n,po_line_id:po.lines[l.line??0],qty_received:l.qty,uom_id:l.uom,location_id:l.loc??MAIN.loc,condition:'ACCEPTED',base_qty}));}
  const r={id,lines:ids,spec:lines,occ:O,po,moves:[]};
  if(posted)for(let i=0;i<lines.length;i++)r.moves.push(await stock(r,i));
  return r;};
// the stock movement of receipt line i: a RECEIPT at (the receipt's occurrence, 'pur.receipt_line:<line_no>') crediting goods received not invoiced
const stock=(r,i,over={},tx=admin)=>{const l=r.spec[i],pl=r.po.spec[l.line??0],pc=placeOf(over.loc??l.loc??MAIN.loc),X=r.po.X,b=X===B;
  return tx`SELECT api._post_stock_movement(${X.T}::uuid,${r.occ}::uuid,${over.slot??'pur.receipt_line:'+(i+1)}::text,${b?POLICY_B:POLICY}::uuid,${at()}::timestamptz,
    ${tx.json({direction:'RECEIPT',entity_id:pc.ent,business_id:pc.biz,location_id:pc.loc,item_id:pl.item,qty:String(over.qty??l.qty),uom_id:l.uom,
      inventory_account_id:over.inv??(b?ctx.INVB:pc.ent===EA2?ctx.INV2:ctx.INV),offset_account_id:over.off??(b?ctx.GRNIB:pc.ent===EA2?ctx.GRNI2:ctx.GRNI),
      method_version_ref:b?ctx.MREFB:ctx.MREF,value:String(over.val??l.val)})}::jsonb,NULL::uuid) AS r`.then(x=>x[0].r);};
let nInv=0;
const invoice=(po,receipts,lns,over={})=>({po_id:po.id,supplier_id:po.supplier,invoice_number:'INV-PIP-'+(++nInv),invoice_date:TODAY,currency:po.currency,
  receipt_ids:receipts.map(r=>r.id),invoice_lines:lns.map(l=>({po_line_id:po.lines[l.line??0],qty:l.qty,unit_price:l.price,tax_amount:l.tax??'0',
    receipt_allocations:l.alloc.map(([receipt_line_id,quantity,uom_id])=>({receipt_line_id,quantity,uom_id}))})),...over});
const send=async(req,o2={},tx=admin)=>post({o:o2.o??await occ(o2.T??A.T,tx),req,...o2},tx);
// a simple case used by many tests: 10 kg of an item at MAIN, received and posted, invoiced by the gram
const simple=async({item=I.nails,qty='10',price='60',loc=MAIN.loc,posted=true}={})=>{const po=await order({lines:[{item,qty,uom:U.kg,price}]});
  const r=await receive(po,{posted,lines:[{qty,uom:U.kg,loc,val:String(Number(qty)*Number(price))}]});
  return {po,r,inv:(g=String(Number(qty)*1000),over={})=>invoice(po,[r],[{qty:String(Number(g)/1000),price,alloc:[[r.lines[0],g,U.g]]}],over)};};


// more simulated admission for this card: bank accounts (no producer exists)
// with the bank accounts of RegisterBankAccount in the chain their own ledger account is lifted here: this suite judges the engine below it
await admin.unsafe(BANKS?`ALTER TABLE pay.tender DROP CONSTRAINT tender_credits_its_bank; ALTER TABLE pay.bank_account ALTER COLUMN ledger_account_id DROP NOT NULL; DROP TRIGGER guard_b04_producer ON pay.bank_account`:'ALTER TABLE pay.bank_account DROP CONSTRAINT bank_account_unadmitted');
ctx.BK=await account(A.T,EA,'1000');ctx.ADV=await account(A.T,EA,'1500');ctx.BK2=await account(A.T,EA2,'1000');ctx.ADV2=await account(A.T,EA2,'1500');ctx.BKB=await account(B.T,EB,'1000');
const bank=async(X,E,cur='XTS',state='ACTIVE')=>{const id=uuid();await admin`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state)
  VALUES (${id},${X.T},${E},${'bank-'+id.replace(/[^a-f0-9]/g,'').replace(/[0-9]/g,d=>'ghijklmnop'[d])},${cur},'****0001',${state})`;return id;};
const evidence=async X=>(await seedEvidence(X.T,X.R,X.vf,{key:'bank-'+uuid().slice(0,8),body:JSON.stringify({synthetic_bank_statement_line:uuid()})})).artifact;
const BANK=await bank(A,EA),BANK2=await bank(A,EA2),BANK_XTT=await bank(A,EA,'XTT'),BANK_OFF=await bank(A,EA,'XTS','CLOSED'),BANKB=await bank(B,EB),EV=await evidence(A),EVB=await evidence(B);
const tender=(o={})=>tenderReq({bank_account_id:BANK,party_id:MILLS,evidence_id:EV,...o});
// a real payable: an order, its receipt and stock movement, and the invoice through the 118 writer; returns the open item ids
const payable=async({qty='10',price='60',supplier=MILLS,loc=MAIN.loc}={})=>{const po=await order({supplier,lines:[{item:I.nails,qty,uom:U.kg,price}]});
  const r=await receive(po,{lines:[{qty,uom:U.kg,loc,val:String(Number(qty)*Number(price))}]});
  return (await send(invoice(po,[r],[{qty,price,alloc:[[r.lines[0],String(Number(qty)*1000),U.g]]}]))).open_item_ids[0];};
const rest=(o={})=>({bank_ledger_account_id:ctx.BK,advance_account_id:ctx.ADV,business_id:BAKERY,site_id:MAIN.site,...o});
// one payment on a new occurrence; amounts as pairs [open item, amount]; a remainder needs the advance basis
const settle=async(pairs,{amount,basis,o,t={},T=A.T,policy}={},tx=admin)=>{const al=pairs.map(([open_item_id,a])=>({open_item_id,amount:a})),sum=pairs.reduce((n,[,a])=>n+Number(a),0);
  return pay({T,policy:policy??(T===A.T?POLICY:POLICY_B),o:o??await occ(T,tx),t:tender({amount:amount??String(sum),...t}),al,basis:basis??(amount&&Number(amount)>sum?rest():undefined)},tx);};
const revReq=(allocation_id,amount,o={})=>({allocation_id,reversal_amount:amount,currency:'XTS',reason:'Synthetic wrong bill',evidence_id:EV,review_id:uuid(),allocation_kind:'FIN_OPEN_ITEM',...o});
// a session of its own waits for an advisory lock (polled, at most 5 s)
const blocked=async()=>{for(let i=0;i<200;i++){if((await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n)return true;await sleep(25);}return false;};
// first and second run in two sessions; the first stays open until the second waits. Returns [did it wait, outcome 1, outcome 2]
const race=async(first,second)=>{const s1=session(),s2=session();let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);
  try{const t1=why(()=>s1.begin(async tx=>{await first(tx);go();await gate;}));t1.then(()=>go());await started;const t2=why(()=>s2.begin(tx=>second(tx)));const w=await blocked();free();return [w,(await t1).out,(await t2).out];}
  finally{free();await s1.end();await s2.end();}};
const jl=async id=>(await lines(id)).map(l=>[Object.keys(ctx).find(k=>ctx[k]===l.account_id),l.dr,l.cr,l.site_id===MAIN.site?'main':l.site_id===BRANCH.site?'branch':l.site_id===SHOP.site?'shop':'?',l.business_id===BAKERY?'bakery':l.business_id===SWEETS?'sweets':'?']);

// ======================================================================== the worked example
await test('PSP-04',async(o,ok)=>{
  o.evidence=SIM;
  const p1=await payable();                                                   // 600 at the main shop
  const po=await order({lines:[{item:I.flour,qty:'200',uom:U.kg,price:'55.5'}]});
  const r1=await receive(po,{lines:[{qty:'120',uom:U.kg,loc:MAIN.loc,val:'6660'}]}),r2=await receive(po,{lines:[{qty:'30',uom:U.kg,loc:BRANCH.loc,val:'1665'}]});
  const two=await send(invoice(po,[r1,r2],[{qty:'150',price:'55.5',alloc:[[r1.lines[0],'120000',U.g],[r2.lines[0],'30000',U.g]]}]));
  const pMain=two.open_items.find(i=>i.site_id===MAIN.site).open_item_id,pBranch=two.open_items.find(i=>i.site_id===BRANCH.site).open_item_id;
  o.before=[await position(A.T,p1),await position(A.T,pMain),await position(A.T,pBranch)].map(p=>[p.side,p.original,p.outstanding,p.state]);
  ok(eq(o.before,[['PAYABLE','600','600','OPEN'],['PAYABLE','6660','6660','OPEN'],['PAYABLE','1665','1665','OPEN']]),'three payables of the supplier: 600 and 6660 at the main shop, 1665 at the branch, all open');
  // one transfer of 8000: 600 in full, 6660 in full, 500 of the 1665; 240 stays unallocated
  const t=tender({amount:'8000',external_ref:'TXN-PSP-04'});let plan;
  const x=await nw(async()=>{plan=await planPay(A.T,t,[{open_item_id:p1,amount:'600'},{open_item_id:pMain,amount:'6660'},{open_item_id:pBranch,amount:'500'}]);});
  o.plan=plan;ok(x.out==='OK'&&empty(x.changed),'the plan writes nothing');
  ok(eq(plan.totals,{tender:'8000',allocated:'7760',unallocated:'240'}),'8000 paid: 7760 allocated, 240 left unallocated');
  ok(eq(plan.allocations.map(a=>[a.open_item_id,a.amount,a.outstanding_before,a.outstanding_after,a.state_after,a.site_id]),
    [[p1,'600','600','0','CLEARED',MAIN.site],[pMain,'6660','6660','0','CLEARED',MAIN.site],[pBranch,'500','1665','1165','PARTIAL',BRANCH.site]]),
    'the first two payables are cleared, the third keeps 1165; each allocation carries the site of its payable');
  ok(plan.allocations.every(a=>a.payable_account_id===ctx.AP&&a.business_id===BAKERY)&&plan.entity_id===EA,'every allocation names the payable account and business of its open item; the entity is the bank account\'s');
  const sites=Object.fromEntries(plan.per_site.map(s=>[s.site_id,s.amount]));
  ok(plan.per_site.length===2&&sites[MAIN.site]==='7260'&&sites[BRANCH.site]==='500','per site: 7260 at the main shop, 500 at the branch');
  ok(eq(plan.tender,{...t,bank_account_id:BANK,amount:'8000',actual_at:new Date(t.actual_at).toISOString().replace(/(\.\d{3})Z$/,'$1000Z')})&&/^[0-9a-f]{64}$/.test(plan.payload_hash),'the canonical tender and a payload hash');
  ok(plan.posting_facts.fx_required===false&&plan.posting_facts.entity_base_currency==='XTS'&&plan.posting_facts.period_at_actual_at?.state==='OPEN','posting facts: no FX, the OPEN period of the payment instant');
  ctx.ex={p1,pMain,pBranch,t};
  const again=await planPay(A.T,t,[{open_item_id:pBranch,amount:'500'},{open_item_id:pMain,amount:'6660.0'},{open_item_id:p1,amount:'600.00'}]);
  ok(again.payload_hash===plan.payload_hash,'the same payment with the allocations in another order and spelling has the same payload hash');
  ok((await planPay(A.T,t,[{open_item_id:p1,amount:'599'}])).payload_hash!==plan.payload_hash,'another allocation is another payload');
  ok((await planPay(A.T,tender({amount:'600'}),[{open_item_id:p1,amount:'600'}])).totals.unallocated==='0','a payment that is allocated in full leaves nothing unallocated');
});

// ======================================================================== the same transfer, posted
await test('PSP-04b',async(o,ok)=>{
  o.evidence=SIM;
  const {p1,pMain,pBranch,t}=ctx.ex,O=await occ(),b0=[await bal(ctx.BK),await bal(ctx.AP),await bal(ctx.ADV)];let r;
  const al=[{open_item_id:p1,amount:'600'},{open_item_id:pMain,amount:'6660'},{open_item_id:pBranch,amount:'500'}];
  const x=await nw(async()=>{r=await pay({o:O,t,al,basis:rest({site_id:BRANCH.site})});});o.result=r;
  ok(x.out==='OK'&&same(x.changed,{'pay.tender':1,'fin.open_item_allocation':3,'fin.open_item':1,'fin.journal':4,'fin.journal_line':8}),'written: one tender, three allocations, one advance open item, four journals of two lines; nothing else');
  ok(eq(Object.keys(r).sort(),['advance','allocations','payload_hash','replayed','state','tender_id','totals'])&&r.state==='RECORDED'&&r.replayed===false&&eq(r.totals,{tender:'8000',allocated:'7760',unallocated:'240'}),'the result: RECORDED, 8000 paid, 7760 on bills, 240 in advance');
  const j=id=>r.allocations.find(a=>a.open_item_id===id).journal_id;
  o.journals=[await jl(j(p1)),await jl(j(pMain)),await jl(j(pBranch)),await jl(r.advance.journal_id)];
  ok(eq(o.journals,[[['AP','600','0','main','bakery'],['BK','0','600','main','bakery']],[['AP','6660','0','main','bakery'],['BK','0','6660','main','bakery']],[['AP','500','0','branch','bakery'],['BK','0','500','branch','bakery']],[['ADV','240','0','branch','bakery'],['BK','0','240','branch','bakery']]]),
    'per bill Dr payable / Cr bank at the bill\'s own business and site; the remainder Dr supplier advance / Cr bank at the place the caller named');
  o.moved=[await bal(ctx.BK),await bal(ctx.AP),await bal(ctx.ADV)].map((v,i)=>Number(v)-Number(b0[i]));ok(eq(o.moved,[-8000,7760,240]),'the bank goes down by exactly the transfer, what we owe by 7760, the supplier owes 240');
  o.dates=await admin`SELECT DISTINCT extract(epoch FROM posted_at)*1000 = ${new Date(t.actual_at).getTime()} same, entity_id, effect_kind, original_journal_id FROM fin.journal WHERE occurrence_id=${O}`;
  ok(eq(o.dates,[{same:true,entity_id:EA,effect_kind:'FIN_JOURNAL',original_journal_id:null}]),'all four journals are dated the instant the bank moved the money');
  [o.tender]=await admin`SELECT occurrence_id,tender_slot,trim_scale(amount)::text amount,currency,kind,attempt_id,bank_account_id,party_id,direction,extract(epoch FROM actual_at)*1000=${new Date(t.actual_at).getTime()} same_at,external_ref,evidence_id,version::int v FROM pay.tender WHERE id=${r.tender_id}`;
  ok(eq(o.tender,{occurrence_id:O,tender_slot:'pay.tender',amount:'8000',currency:'XTS',kind:'MANUAL_BANK',attempt_id:null,bank_account_id:BANK,party_id:MILLS,direction:'OUTFLOW',same_at:true,external_ref:t.external_ref,evidence_id:EV,v:1}),'the tender row, field by field');
  o.alloc=await admin`SELECT id,open_item_id,trim_scale(amount)::text amount,original_allocation_id,tender_id,occurrence_id FROM fin.open_item_allocation WHERE tender_id=${r.tender_id} ORDER BY amount`;
  ok(eq(o.alloc,[[pBranch,'500'],[p1,'600'],[pMain,'6660']].map(([i,a])=>({id:r.allocations.find(z=>z.open_item_id===i).allocation_id,open_item_id:i,amount:a,original_allocation_id:null,tender_id:r.tender_id,occurrence_id:O}))),'three allocation rows, linked to the tender and to their bills');
  o.positions=[];for(const i of [p1,pMain,pBranch,r.advance.open_item_id]){const q=await position(A.T,i);o.positions.push([q.side,q.outstanding,q.state]);}
  ok(eq(o.positions,[['PAYABLE','0','CLEARED'],['PAYABLE','0','CLEARED'],['PAYABLE','1165','PARTIAL'],['RECEIVABLE','240','OPEN']]),'two bills cleared, 1165 left on the third, the advance is an open claim on the supplier');
  const [ai]=await admin`SELECT party_id,entity_id,trim_scale(original_amount)::text a,currency,due_date::text d,state FROM fin.open_item WHERE id=${r.advance.open_item_id}`;ok(eq(ai,{party_id:MILLS,entity_id:EA,a:'240',currency:'XTS',d:t.actual_at.slice(0,10),state:'OPEN'}),'the advance names the supplier, the entity and the day of the payment');
  // a second transfer pays the rest, in full: no advance, no advance basis
  const full=await settle([[pBranch,'1165']]);ok(full.advance===null&&full.totals.unallocated==='0'&&(await position(A.T,pBranch)).state==='CLEARED','a second transfer clears the third bill; nothing in advance');
  const more=await why(()=>settle([[r.advance.open_item_id,'1']]));ok(more.out===R.side,'the advance itself cannot be paid like a bill');
});

// ======================================================================== refusals
await test('PSP-05',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),pt=await payable({supplier:TRADERS});
  const no=async(label,want,t,al,detail)=>{const d=await why(()=>planPay(A.T,t,al));const n=await nw(()=>planPay(A.T,t,al));o[label]=d.out;
    ok(d.out===want&&(detail===undefined||d.detail===detail)&&empty(n.changed),label+': refused'+(detail?', '+detail+' named':'')+', nothing written');};
  await no('one hundred-millionth above the outstanding amount',R.over,tender(),[{open_item_id:p,amount:'600.00000001'}],'allocations[1]');
  await no('allocations above the tender',R.exceeds,tender({amount:'599.99'}),[{open_item_id:p,amount:'600'}]);
  await no('another supplier\'s payable',R.partyMismatch,tender(),[{open_item_id:pt,amount:'1'}],'allocations[1]');
  await no('a payable of another legal entity than the bank account\'s',R.entity,tender({bank_account_id:BANK2}),[{open_item_id:p,amount:'1'}],'allocations[1]');
  await no('a bank account in another currency than the tender',R.currency,tender({currency:'XTT'}),[{open_item_id:p,amount:'1'}],'bank_account');
  await no('a payment in another currency than the entity base',R.fx,tender({bank_account_id:BANK_XTT,currency:'XTT'}),[{open_item_id:p,amount:'1'}]);
  await no('a bank account that is not ACTIVE',R.bankState,tender({bank_account_id:BANK_OFF}),[{open_item_id:p,amount:'1'}]);
  await no('an unknown bank account',R.bank,tender({bank_account_id:uuid()}),[{open_item_id:p,amount:'1'}]);
  await no('an unknown party',R.party,tender({party_id:uuid()}),[{open_item_id:p,amount:'1'}]);
  await no('an unknown evidence artifact',R.evidence,tender({evidence_id:uuid()}),[{open_item_id:p,amount:'1'}]);
  await no('another tenant\'s evidence artifact',R.evidence,tender({evidence_id:EVB}),[{open_item_id:p,amount:'1'}]);
  await no('an unknown open item',R.item,tender(),[{open_item_id:uuid(),amount:'1'}],'allocations[1]');
  await no('a payment a minute in the future',R.future,tender({actual_at:new Date(Date.now()+60_000).toISOString()}),[{open_item_id:p,amount:'1'}]);
  const [{b:billed}]=await admin`SELECT j.posted_at b FROM fin.open_item i JOIN fin.journal_line x ON x.id=i.journal_line_id JOIN fin.journal j ON j.id=x.journal_id WHERE i.id=${p}`;
  await no('a payment a millisecond before its bill',R.early,tender({actual_at:new Date(new Date(billed).getTime()-1).toISOString()}),[{open_item_id:p,amount:'1'}],'allocations[1]');
  ok((await why(()=>planPay(A.T,tender({actual_at:new Date(billed).toISOString()}),[{open_item_id:p,amount:'1'}]))).out==='OK','a payment at the very instant of its bill is accepted');
  {const n=await planPay(A.T,tender(),[]);ok(n.totals.unallocated===n.totals.tender&&n.allocations.length===0,'a payment that names no bill: planned as a whole advance (K-162 (2)); its writer asks for the shop');}
  await no('1001 allocations',R.request,tender(),Array.from({length:1001},()=>({open_item_id:uuid(),amount:'1'})),'allocations');
  await no('an INFLOW',R.inflow,tender({direction:'INFLOW'}),[{open_item_id:p,amount:'1'}]);
  // an open item that is not a payable: one put on the DEBIT line of an invoice journal (through the producer guard's door, as the definer)
  const [dl]=await admin`SELECT x.id FROM fin.journal_line x JOIN fin.open_item i ON i.tenant_id=x.tenant_id WHERE i.id=${p} AND x.journal_id=(SELECT journal_id FROM fin.journal_line WHERE id=i.journal_line_id) AND x.debit_base>0`;
  const odd=uuid();await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w2_invoice_writer','1',true)`;
    await tx`INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state) VALUES (${odd},${A.T},1,now(),now(),${EA},${MILLS},${dl.id},${DUE},'600','XTS','OPEN')`;});
  o.odd_position=(await position(A.T,odd)).side;ok(o.odd_position===null,'an open item on a debit line of a liability account is neither a payable nor a receivable');
  await no('an open item that is not a payable',R.side,tender(),[{open_item_id:odd,amount:'1'}],'allocations[1]');
  // the first offender in document order
  await no('of three allocations the second is unknown and the third too large',R.item,tender(),[{open_item_id:p,amount:'1'},{open_item_id:uuid(),amount:'1'},{open_item_id:pt,amount:'9999'}],'allocations[2]');
  ok((await planPay(A.T,tender(),[{open_item_id:p,amount:'600'}])).allocations[0].state_after==='CLEARED','(the payable itself can be paid in full)');
});

// ======================================================================== refusals of the writer
await test('PSP-05b',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),pay1=over=>async()=>pay({o:await occ(),t:tender({amount:'700'}),al:[{open_item_id:p,amount:'600'}],basis:rest(),...over});
  const no=async(label,want,over,detail)=>{const d=await why(pay1(over)),n=await nw(pay1(over));o[label]=d.out;ok(d.out===want&&(detail===undefined||d.detail===detail)&&same(n.changed,{'ops.occurrence':1}),label+': refused'+(detail?', '+detail+' named':'')+', nothing written');};
  await no('a remainder without the advance basis',R.basis,{basis:{bank_ledger_account_id:ctx.BK}});
  await no('an advance basis without a remainder',R.basis,{t:tender({amount:'600'})});
  await no('a bank ledger account that is a liability',R.account,{basis:rest({bank_ledger_account_id:ctx.AP})},'bank_ledger_account_id');
  await no('a bank ledger account of another entity',R.account,{basis:rest({bank_ledger_account_id:ctx.BK2})},'bank_ledger_account_id');
  await no('a bank ledger account of another tenant',R.account,{basis:rest({bank_ledger_account_id:ctx.BKB})},'bank_ledger_account_id');
  await no('an advance account that is a liability',R.account,{basis:rest({advance_account_id:ctx.AP})},'advance_account_id');
  await no('the bank account as its own advance account',R.account,{basis:rest({advance_account_id:ctx.BK})},'advance_account_id');
  await no('one new ledger account for both the bank and the advance',R.account,{t:tender({amount:'700',bank_account_id:await bank(A,EA)}),basis:(n=>rest({bank_ledger_account_id:n,advance_account_id:n}))(await account(A.T,EA,'1011'))},'advance_account_id');
  // one use per ledger account (this bank already posts to BK, and ADV already carries advances: PSP-04b)
  await no('another ledger account for the same bank account',R.ledger,{basis:rest({bank_ledger_account_id:ctx.NOTLIAB})});
  await no('the advance account as the ledger account of a new bank account',R.account,{t:tender({amount:'600',bank_account_id:await bank(A,EA)}),basis:{bank_ledger_account_id:ctx.ADV}},'bank_ledger_account_id');
  const nb=await bank(A,EA),NL=await account(A.T,EA,'1010');await settle([[await payable(),'600']],{t:{bank_account_id:nb},basis:{bank_ledger_account_id:NL}});ctx.OTHERBANK=NL;
  await no('the ledger account of another bank account as the advance account',R.account,{basis:rest({advance_account_id:NL})},'advance_account_id');
  await no('both accounts wrong: the bank is named',R.account,{basis:rest({bank_ledger_account_id:ctx.AP,advance_account_id:ctx.AP})},'bank_ledger_account_id');
  await no('an advance at a site of another business',R.scope,{basis:rest({business_id:SWEETS})});
  await no('an advance in a business of another entity',R.scope,{basis:rest({business_id:PAINT,site_id:STORE.site})});
  await no('a refusal of the plan (a cent too much)',R.over,{al:[{open_item_id:p,amount:'600.01'}]},'allocations[1]');
  let st;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='INACTIVE' WHERE id=${ctx.BK}`;await tx`SET LOCAL session_replication_role=origin`;
    st=await why(()=>tx.savepoint(async q=>pay({o:await occ(A.T,q),t:tender({amount:'600'}),al:[{open_item_id:p,amount:'600'}]},q)));});ok(st.out===R.account,'an inactive bank ledger account: refused');
  let closed;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id=${EA}`;await tx`SET LOCAL session_replication_role=origin`;
    closed=await refusal(()=>tx.savepoint(async q=>pay({o:await occ(A.T,q),t:tender({amount:'600'}),al:[{open_item_id:p,amount:'600'}]},q)));});o.closed=closed;ok(closed==='23514:journal_period_not_open','a CLOSED period: refused by the journal engine');
  let susp;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    susp=await refusal(()=>tx.savepoint(async q=>pay({o:await occ(A.T,q),t:tender({amount:'600'}),al:[{open_item_id:p,amount:'600'}]},q)));});ok(susp==='55000:HELD: tenant unknown or not ACTIVE','a tenant that is not ACTIVE: refused');
  const under=async(sql,f)=>{let e;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(q=>f(q)));});return e;};
  o.later=await under(`UPDATE org.business_entity SET valid_from=now()+interval '1 day' WHERE business_id='${SWEETS}'`,async q=>pay({o:await occ(A.T,q),t:tender({amount:'700'}),al:[{open_item_id:p,amount:'600'}],basis:rest({business_id:SWEETS,site_id:SHOP.site})},q));
  ok(o.later===R.scope,'an advance in a business that joins the entity only after the payment: refused');
  ok(await under(`UPDATE sas.tenant SET state='SUSPENDED' WHERE id='${A.T}'`,q=>planPay(A.T,tender({amount:'600'}),[{open_item_id:p,amount:'600'}],q))==='55000:HELD: tenant unknown or not ACTIVE','the plan by itself, for a tenant that is not ACTIVE: refused');
  ok((await position(A.T,p)).outstanding==='600','after all of them the bill still owes 600');
  // another business of the entity pays from the same bank: its own site carries the journal
  const ps=await payable({loc:SHOP.loc}),r=await settle([[ps,'600']]);o.shop=await jl(r.allocations[0].journal_id);ok(eq(o.shop,[['AP','600','0','shop','sweets'],['BK','0','600','shop','sweets']]),'a bill of the sweet shop paid from the same bank account is posted at the sweet shop');
});

// ======================================================================== earlier allocations and reversals
await test('PSP-06',async(o,ok)=>{
  o.evidence=SIM;
  // the writer never stores a partial reversal, but 087 can hold one: its journal by the 113 engine and the row as the definer, with the writer's flag
  const part=async(item,amount,original,tid)=>admin.begin(async tx=>{const O=await occ(A.T,tx),l=(account_id,side)=>({account_id,business_id:BAKERY,site_id:MAIN.site,side,transaction_amount:amount,currency:'XTS',fx_rate:'1'});
    await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${O}::uuid,'FIN_JOURNAL','fin.partial',${POLICY}::uuid,${at()}::timestamptz,${tx.json([l(ctx.GRNI,'DEBIT'),l(ctx.AP,'CREDIT')])}::jsonb,NULL)`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id) VALUES (${uuid()},${A.T},1,now(),now(),${item},${O},'fin.partial',${amount},${original},${tid})`;});
  const p=await payable();const s1=await settle([[p,'200']]),a1=s1.allocations[0].allocation_id;
  o.after_200=await position(A.T,p);ok(eq([o.after_200.allocated,o.after_200.reversed,o.after_200.outstanding,o.after_200.state],['200','0','400','PARTIAL']),'after an allocation of 200: 400 outstanding, PARTIAL');
  const over=await why(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'400.00000001'}]));ok(over.out===R.over,'one hundred-millionth above the 400 still outstanding: refused');
  const fit=await planPay(A.T,tender(),[{open_item_id:p,amount:'400'}]);ok(fit.allocations[0].outstanding_before==='400'&&fit.allocations[0].state_after==='CLEARED','the remaining 400 clears it');
  await part(p,'50',a1,s1.tender_id);
  o.after_reversal=await position(A.T,p);ok(eq([o.after_reversal.allocated,o.after_reversal.reversed,o.after_reversal.outstanding,o.after_reversal.state],['200','50','450','PARTIAL']),'after a reversal of 50 of that allocation: 450 outstanding');
  ok((await planPay(A.T,tender(),[{open_item_id:p,amount:'450'}])).allocations[0].state_after==='CLEARED'&&(await why(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'450.01'}]))).out===R.over,'450 fits, 450.01 does not');
  await settle([[p,'450']]);
  o.cleared=await position(A.T,p);ok(o.cleared.state==='CLEARED'&&o.cleared.outstanding==='0','fully allocated: CLEARED, nothing outstanding');
  ok((await why(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'0.00000001'}]))).out===R.over,'a cleared payable takes nothing more');
});

// ======================================================================== the reversal of one allocation
await test('PSP-06b',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),q=await payable({loc:BRANCH.loc}),pd=await settle([[p,'600'],[q,'250']]),a=pd.allocations.find(x=>x.open_item_id===p),aq=pd.allocations.find(x=>x.open_item_id===q);
  const b0=[await bal(ctx.BK),await bal(ctx.AP),await bal(ctx.ADV)],O=await occ(),when=at();let r;
  const x=await nw(async()=>{r=await undo({o:O,when,req:revReq(a.allocation_id,'600')});});o.result=r;
  ok(x.out==='OK'&&same(x.changed,{'fin.open_item_allocation':1,'fin.open_item':1,'fin.journal':2,'fin.journal_line':4}),'written: one reversing allocation, one advance, two journals; no tender (the bank did nothing)');
  ok(r.state==='REVERSED'&&r.original_allocation_id===a.allocation_id&&r.open_item_id===p&&r.amount==='600'&&r.replayed===false,'the result names the original allocation and its bill');
  o.moved=[await bal(ctx.BK),await bal(ctx.AP),await bal(ctx.ADV)].map((v,i)=>Number(v)-Number(b0[i]));ok(eq(o.moved,[0,-600,600]),'the bank does not move; we owe the bill again, and the supplier owes us the 600');
  o.journals=[await jl(r.reversal_journal_id),await jl(r.advance.journal_id)];
  ok(eq(o.journals[0].map(l=>l.slice(0,4)).sort(),[['AP','0','600','main'],['BK','600','0','main']])&&eq(o.journals[1],[['ADV','600','0','main','bakery'],['BK','0','600','main','bakery']]),'the payment journal is mirrored, then the amount stands as an advance at the same place');
  o.dated=(await admin`SELECT count(*)::int n FROM fin.journal WHERE id = ANY(${[r.reversal_journal_id,r.advance.journal_id]}::uuid[]) AND posted_at=${when}::timestamptz`)[0].n;ok(o.dated===2,'both journals are dated when the correction was made, not when the bank paid');
  o.same_tender=(await admin`SELECT tender_id=${pd.tender_id} s FROM fin.open_item_allocation WHERE id=${r.allocation_id}`)[0].s;ok(o.same_tender,'the reversing row names the tender of its original');
  o.link=(await admin`SELECT original_journal_id l FROM fin.journal WHERE id=${r.reversal_journal_id}`)[0].l;ok(o.link===a.journal_id,'the first journal is a reversal by link of the payment journal');
  ok((await position(A.T,p)).state==='OPEN'&&(await position(A.T,p)).outstanding==='600'&&(await position(A.T,q)).outstanding==='350','that bill is open again in full; the other bill of the same transfer is untouched');
  const adv=await position(A.T,r.advance.open_item_id);ok(adv.side==='RECEIVABLE'&&adv.party_id===MILLS&&adv.outstanding==='600','the advance is an open claim on the same supplier');
  const no=async(label,want,req,over={})=>{const n=await nw(async()=>undo({o:await occ(),req,...over}));o[label]=n.out;ok(n.out===want&&same(n.changed,{'ops.occurrence':1}),label+': refused, nothing written');};
  await no('the same allocation again',R.rDone,revReq(a.allocation_id,'600'));
  await no('the reversal itself',R.rOfRev,revReq(r.allocation_id,'600'));
  await no('an unknown allocation',R.rUnknown,revReq(uuid(),'1'));
  await no('more than was allocated',R.rAbove,revReq(aq.allocation_id,'250.00000001'));
  await no('a part of the allocation',R.rPart,revReq(aq.allocation_id,'249.99999999'));
  await no('another currency',R.rCur,revReq(aq.allocation_id,'250',{currency:'XTT'}));
  await no('an unknown evidence artifact',R.rEvidence,revReq(aq.allocation_id,'250',{evidence_id:uuid()}));
  await no('another tenant\'s evidence',R.rEvidence,revReq(aq.allocation_id,'250',{evidence_id:EVB}));
  await no('a line of a customer order',R.rLine,revReq(aq.allocation_id,'250',{allocation_kind:'PAY_TENDER_LINE'}));
  await no('dated infinity',R.rPost,revReq(aq.allocation_id,'250'),{when:'infinity'});
  await no('dated in the future',R.rFuture,revReq(aq.allocation_id,'250'),{when:new Date(Date.now()+60_000).toISOString()});
  const [{t0}]=await admin`SELECT posted_at t0 FROM fin.journal WHERE id=${aq.journal_id}`;
  await no('dated before the payment',R.rBefore,revReq(aq.allocation_id,'250'),{when:new Date(new Date(t0).getTime()-1).toISOString()});
  await no('the bank as the advance account',R.rAccount,revReq(aq.allocation_id,'250'),{basis:{advance_account_id:ctx.BK}});
  await no('the ledger account of another bank account as the advance account',R.rAccount,revReq(aq.allocation_id,'250'),{basis:{advance_account_id:ctx.OTHERBANK}});
  await no('an advance account that is a liability',R.rAccount,revReq(aq.allocation_id,'250'),{basis:{advance_account_id:ctx.AP}});
  await no('an advance account of another entity',R.rAccount,revReq(aq.allocation_id,'250'),{basis:{advance_account_id:ctx.ADV2}});
  const altered=async(sql,id=aq.allocation_id)=>{let e;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;
    e=await refusal(()=>tx.savepoint(async z=>undo({o:await occ(A.T,z),req:revReq(id,'250')},z)));});return e;};
  o.altered=[await altered(`UPDATE fin.account SET state='INACTIVE' WHERE id='${ctx.ADV}'`),await altered(`UPDATE sas.tenant SET state='SUSPENDED' WHERE id='${A.T}'`),await altered(`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA}'`)];
  ok(eq(o.altered,[R.rAccount,'55000:HELD: tenant unknown or not ACTIVE','23514:journal_period_not_open']),'an inactive advance account, a tenant that is not ACTIVE, a CLOSED period: each refused');
  ok(await altered(`UPDATE sas.tenant SET state='SUSPENDED' WHERE id='${A.T}'`,uuid())==='55000:HELD: tenant unknown or not ACTIVE','the tenant is judged before the allocation is looked up');
  const cross=await nw(async()=>undo({T:B.T,policy:POLICY_B,o:await occ(B.T),req:revReq(aq.allocation_id,'250',{evidence_id:EVB})}));ok(cross.out===R.rUnknown,'tenant B naming tenant A\'s allocation: no such allocation');
  const rr=await refusal(async()=>{const O2=await occ();return admin.begin('isolation level repeatable read',tx=>undo({o:O2,req:revReq(aq.allocation_id,'250')},tx));});ok(rr.startsWith('C1E03:'),'REPEATABLE READ refused');
  // the reopened bill was not owed before the correction: a payment dated between the two is refused, one at the instant of the correction fits
  const early=await why(()=>planPay(A.T,tender({amount:'600',actual_at:new Date(new Date(when).getTime()-1).toISOString()}),[{open_item_id:p,amount:'600'}]));o.early=[early.out,early.detail];
  ok(eq(o.early,[R.reopened,'allocations[1]'])&&(await why(()=>planPay(A.T,tender({amount:'600',actual_at:when}),[{open_item_id:p,amount:'600'}]))).out==='OK','a payment dated before the correction that reopened the bill: refused; at its instant: accepted');
  ok((await why(()=>planPay(A.T,tender({actual_at:new Date(new Date(t0).getTime()+1).toISOString()}),[{open_item_id:q,amount:'350'}]))).out==='OK','a bill without a reversal takes what it still owes at any date after the bill');
  // at every moment from its date on, not only today: [bill, date and amount] against its own history
  const tick=async(b,a,when)=>settle([[b,a]],{t:{actual_at:when}}),back=async(r,a,when)=>undo({o:await occ(),when,req:revReq(r.allocations[0].allocation_id,a)}),fits=async(b,a,when)=>(await why(()=>planPay(A.T,tender({amount:a,actual_at:when}),[{open_item_id:b,amount:a}]))).out;
  const hist=async f=>{const b=await payable();const base=(await admin`SELECT to_char(j.posted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') t FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id JOIN fin.journal j ON j.id=l.journal_id WHERE i.id=${b}`)[0].t;
    await sleep(8);const d=k=>new Date(new Date(base).getTime()+1+k).toISOString();return f(b,d);};
  o.history=await hist(async(b,d)=>{const r=await tick(b,'300',d(1));await back(r,'300',d(3));await tick(b,'300',d(4));return [await fits(b,'300',d(2)),await fits(b,'300.00000001',d(2)),await fits(b,'300',d(0)),(await tick(b,'300',d(2))).state,(await position(A.T,b)).state];});
  ok(eq(o.history,['OK',R.over,'OK','RECORDED','CLEARED']),'300 paid, reversed, paid again; a payment of 300 dated before the reversal, entered last: the bill owed it all the time, so it is taken');
  o.later_dip=await hist(async(b,d)=>{await tick(b,'200',d(1));const r=await tick(b,'400',d(3));await back(r,'400',d(4));return [await fits(b,'0.01',d(2)),await fits(b,'0.01',d(3)),await fits(b,'400',d(4)),await fits(b,'400.01',d(4))];});
  ok(eq(o.later_dip,[R.reopened,R.reopened,'OK',R.over]),'a bill that was cleared for a while after the payment\'s date: refused before that, taken from the reversal on');
  o.part=await hist(async(b,d)=>{const r=await tick(b,'600',d(1));await back(r,'600',d(3));await tick(b,'300',d(4));return [await fits(b,'300',d(2)),await fits(b,'300',d(3)),await fits(b,'300.01',d(3)),await fits(b,'300',d(0))];});
  ok(eq(o.part,[R.reopened,'OK',R.over,R.reopened]),'a bill paid whole, reopened and paid in part: only from the reversal on, and only what is left');
  const again=await settle([[p,'600']]);ok(again.state==='RECORDED'&&(await position(A.T,p)).state==='CLEARED','the reopened bill can be paid by another transfer');
});

// ======================================================================== two plans, one open item
await test('PSP-07',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),c1=session(),c2=session();
  try{
    let release,started;const gate=new Promise(r=>release=r),go=new Promise(r=>started=r);
    const t1=c1.begin(async tx=>{const r=await planPay(A.T,tender(),[{open_item_id:p,amount:'600'}],tx);started();await gate;return r;});t1.catch(()=>started());
    await go;
    const t2=why(()=>c2.begin(tx=>planPay(A.T,tender(),[{open_item_id:p,amount:'600'}],tx)));
    o.second_waited=await blocked();ok(o.second_waited,'a second plan against the same open item waits while the first transaction is open');
    // the lock is the one the 087 insert trigger takes: a direct allocation insert waits on it too, so a plan and a stored allocation cannot interleave
    release();const [r1,r2]=await Promise.all([t1,t2]);
    ok(r1.totals.allocated==='600'&&r2.out==='OK'&&r2.value.totals.allocated==='600','both plans are answered once the first transaction ends (a plan reserves nothing)');
  }finally{await c1.end();await c2.end();}
  // two payments naming the same 40 payables in opposite order do not deadlock (locks are taken in id order); 8 rounds, so they really cross
  const ids=[];for(let i=0;i<40;i++)ids.push(await payable());ids.sort();const d1=session(),d2=session();
  try{
    o.opposite={};for(let n=0;n<8;n++)for(const x of await Promise.all([ids,[...ids].reverse()].map((l,i)=>why(()=>[d1,d2][i].begin(tx=>planPay(A.T,tender({amount:'24000'}),l.map(id=>({open_item_id:id,amount:'600'})),tx))))))o.opposite[x.out]=(o.opposite[x.out]??0)+1;
    ok(eq(o.opposite,{OK:16}),'two payments naming the same 40 payables in opposite order, 8 times: all 16 answered, no deadlock');
    // and the order itself: while the first bill (by id) is busy, a payment naming it last holds no lock on the other
    const [lo,hi]=ids,key=id=>`fin.open_item:${A.T}:${id}`;let free,go;const gate=new Promise(q=>free=q),busy=new Promise(q=>go=q);
    const t1=d1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key(lo)},0))`;go();await gate;});await busy;
    const t2=why(()=>d2.begin(tx=>planPay(A.T,tender({amount:'2'}),[hi,lo].map(id=>({open_item_id:id,amount:'1'})),tx)));o.waits=await blocked();
    o.other_free=(await admin`SELECT pg_try_advisory_xact_lock(hashtextextended(${key(hi)},0)) f`)[0].f;free();await t1;ok(o.waits&&o.other_free===true&&(await t2).out==='OK','bills are locked in id order whatever order the request has');
  }finally{await d1.end();await d2.end();}
});

// ======================================================================== two writers, one effect
await test('PSP-07b',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),XB=await bank(A,EA),XL=await account(A.T,EA,'1050'),other={t:{bank_account_id:XB},basis:{bank_ledger_account_id:XL}};o.one_bill=await race(tx=>settle([[p,'400']],{},tx),tx=>settle([[p,'400']],other,tx));
  ok(eq(o.one_bill,[true,'OK',R.over])&&(await position(A.T,p)).outstanding==='200','payments of 400 from two bank accounts against a bill of 600: the second waits, then is refused; 200 left');
  const a=await payable(),b=await payable(),ref='TXN-RACE-'+uuid().slice(0,8);o.one_reference=await race(tx=>settle([[a,'600']],{t:{external_ref:ref}},tx),tx=>settle([[b,'600']],{t:{external_ref:ref}},tx));
  ok(eq(o.one_reference,[true,'OK',R.dup])&&(await position(A.T,b)).state==='OPEN','one bank reference used for two bills at the same time: the second waits, then is refused');
  const c=await payable(),pc=await settle([[c,'600']]),id=pc.allocations[0].allocation_id,ADV3=await account(A.T,EA,'1060');o.one_reversal=await race(tx=>occ(A.T,tx).then(O=>undo({o:O,req:revReq(id,'600')},tx)),tx=>occ(A.T,tx).then(O=>undo({o:O,req:revReq(id,'600'),basis:{advance_account_id:ADV3}},tx)));
  ok(eq(o.one_reversal,[true,'OK',R.rDone])&&(await position(A.T,c)).outstanding==='600','two reversals of one allocation, with two advance accounts: the second waits for the bill, then is refused');
  const d=await payable(),pd=await settle([[d,'600']]);o.reversal_then_payment=await race(tx=>occ(A.T,tx).then(O=>undo({o:O,req:revReq(pd.allocations[0].allocation_id,'600')},tx)),tx=>settle([[d,'600']],{},tx));
  ok(eq(o.reversal_then_payment,[true,'OK','OK'])&&(await position(A.T,d)).state==='CLEARED','a payment waits for the open reversal of the same bill, then pays the reopened bill');
  const e=await payable(),O=await occ(),t=tender({amount:'600'}),call=tx=>pay({o:O,t,al:[{open_item_id:e,amount:'600'}]},tx);o.same_call=await race(call,call);
  o.same_call_rows=(await admin`SELECT count(*)::int n FROM pay.tender WHERE occurrence_id=${O}`)[0].n;ok(eq(o.same_call,[true,'OK','OK'])&&o.same_call_rows===1,'the same call twice at the same time: one tender, the second is its replay');
  const g=await payable(),pg=await settle([[g,'600']]),Og=await occ(),rq=revReq(pg.allocations[0].allocation_id,'600'),wg=at(),und=tx=>undo({o:Og,when:wg,req:rq},tx);o.same_reversal=await race(und,und);
  ok(eq(o.same_reversal,[true,'OK','OK'])&&(await position(A.T,g)).outstanding==='600','the same reversal twice at the same time: one effect, the second is its replay');
  // the use of a ledger account is decided once, also when two first uses meet
  const h=await payable(),h2=await payable(),NB=await bank(A,EA),L1=await account(A.T,EA,'1020'),L2=await account(A.T,EA,'1030'),NB2=await bank(A,EA),NB3=await bank(A,EA);
  o.first_ledger=await race(tx=>settle([[h,'100']],{t:{bank_account_id:NB},basis:{bank_ledger_account_id:L1}},tx),tx=>settle([[h2,'100']],{t:{bank_account_id:NB},basis:{bank_ledger_account_id:L2}},tx));
  ok(eq(o.first_ledger,[true,'OK',R.ledger]),'two first payments of one bank account with two ledger accounts: the second waits, then is refused');
  o.first_use=await race(tx=>settle([[h,'100']],{t:{bank_account_id:NB2},basis:{bank_ledger_account_id:L2}},tx),tx=>settle([[h2,'100']],{amount:'150',basis:rest({advance_account_id:L2})},tx));
  ok(eq(o.first_use,[true,'OK',R.account]),'one ledger account taken as a bank and as the advance account at the same time: the second waits, then is refused');
  const u=await payable(),pu=await settle([[u,'600']]),L3=await account(A.T,EA,'1040');
  o.first_use_reversal=await race(tx=>settle([[h,'100']],{t:{bank_account_id:NB3},basis:{bank_ledger_account_id:L3}},tx),tx=>occ(A.T,tx).then(Q=>undo({o:Q,req:revReq(pu.allocations[0].allocation_id,'600'),basis:{advance_account_id:L3}},tx)));
  ok(eq(o.first_use_reversal,[true,'OK',R.rAccount]),'the same with a reversal: refused');
  // two payments of one bank account in one transaction, and a single one that meets the second bill in between
  const v=await payable(),w=await payable(),b1=session(),b2=session();try{let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);
    const t1=why(()=>b1.begin(async tx=>{await settle([[v,'100']],{},tx);go();await gate;await settle([[w,'100']],{},tx);}));await started;const t2=why(()=>b2.begin(tx=>settle([[w,'100']],{},tx)));const waited=await blocked();free();o.batch=[waited,(await t1).out,(await t2).out];}finally{await b1.end();await b2.end();}
  ok(eq(o.batch,[true,'OK','OK'])&&(await position(A.T,w)).outstanding==='400','two payments of one bank account in one transaction beside a single one of the same account: both take effect');
  // a reversal takes the advance account before the bill, as a payment does
  const y=await payable(),py=await settle([[y,'600']]),r1=session(),r2=session();try{let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);
    const t1=r1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`pay.ledger_account:${A.T}:${ctx.ADV}`},0))`;go();await gate;});await started;
    const t2=why(()=>r2.begin(tx=>occ(A.T,tx).then(Q=>undo({o:Q,req:revReq(py.allocations[0].allocation_id,'600')},tx))));const waited=await blocked();
    const f1=(await admin`SELECT pg_try_advisory_xact_lock(hashtextextended(${`fin.open_item:${A.T}:${y}`},0)) f`)[0].f;free();await t1;o.reversal_order=[waited,f1,(await t2).out];}finally{await r1.end();await r2.end();}
  ok(eq(o.reversal_order,[true,true,'OK']),'a reversal that waits for the advance account holds no bill');
  // five transfers of 150 against 600, all at once: exactly four fit
  const f=await payable(),ss=Array.from({length:5},session);try{o.five=(await Promise.all(ss.map(c5=>refusal(()=>c5.begin(tx=>settle([[f,'150']],{},tx)))))).sort();}finally{for(const c5 of ss)await c5.end();}
  ok(eq(o.five,[R.over,'OK','OK','OK','OK'].sort())&&(await position(A.T,f)).state==='CLEARED','five transfers of 150 against 600 at the same time: four take effect, the bill is cleared, never overpaid');
});

// ======================================================================== isolation
await test('PSP-08',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable();
  const tb=o2=>tenderReq({bank_account_id:BANKB,party_id:SUPB,evidence_id:EVB,...o2});
  const x1=await nw(()=>planPay(B.T,tender(),[{open_item_id:p,amount:'1'}]));ok(x1.out===R.bank&&empty(x1.changed),'tenant B naming tenant A\'s bank account: no such bank account');
  const x2=await nw(()=>planPay(B.T,tb(),[{open_item_id:p,amount:'1'}]));o.cross=x2.out;ok(x2.out===R.item&&empty(x2.changed),'tenant B paying tenant A\'s payable from its own bank account: no such open item');
  const x3=await nw(()=>planPay(B.T,tb({party_id:MILLS}),[{open_item_id:p,amount:'1'}]));ok(x3.out===R.party,'tenant A\'s party named under tenant B: unknown');
  o.position_b=await position(B.T,p);ok(o.position_b===null&&(await position(A.T,p)).outstanding==='600','the position of tenant A\'s open item is visible under tenant A only');
  const rr=await nw(()=>admin.begin('isolation level repeatable read',tx=>planPay(A.T,tender(),[{open_item_id:p,amount:'1'}],tx)));ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),'REPEATABLE READ refused');
  const kept=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;await planPay(A.T,tender(),[{open_item_id:p,amount:'1'}],tx);
    const c1=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;const bad=await refusal(()=>tx.savepoint(s=>planPay(A.T,tender(),[{open_item_id:p,amount:'601'}],s)));
    return [c1,bad,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c];});
  o.ctx=kept;ok(eq(kept,['caller-context',R.over,'caller-context']),'the caller\'s tenant context is restored after a plan and after a refusal inside a savepoint');
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{const d=await nw(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'1'}]));ok(d.out===R.unarmed&&empty(d.changed),'dead marker: 55000 PAYMENT_NOT_ADMITTED');}
  finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
});

// ======================================================================== idempotent replay
await test('PSP-08b',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),q=await payable({loc:BRANCH.loc}),O=await occ(),t=tender({amount:'1300'}),al=[{open_item_id:p,amount:'600'},{open_item_id:q,amount:'600'}],c={o:O,t,al,basis:rest()};
  const first=await pay(c);let again;const x=await nw(async()=>{again=await pay(c);});ok(x.out==='OK'&&empty(x.changed)&&eq(again,{...first,replayed:true})&&eq(again.allocations,first.allocations),'the same call again: every field of the first result, nothing written');
  const spelled=await pay({...c,t:{...t,amount:'1300.00',party_id:MILLS.toUpperCase()},al:[{open_item_id:q.toUpperCase(),amount:'600.0'},al[0]],basis:rest({advance_account_id:ctx.ADV.toUpperCase()})});ok(spelled.replayed&&spelled.payload_hash===first.payload_hash,'another order and spelling of the same payment is the same payment');
  for(const [label,over] of [['another amount',{t:{...t,amount:'1301'}}],['another instant',{t:{...t,actual_at:at()}}],['another bank reference',{t:{...t,external_ref:'TXN-OTHER'}}],['another evidence',{t:{...t,evidence_id:uuid()}}],['another allocation',{al:[{open_item_id:p,amount:'599'},al[1]]}],['one allocation less',{al:[al[0]]}],
      ['another bank ledger account',{basis:rest({bank_ledger_account_id:ctx.NOTLIAB})}],['another place of the advance',{basis:rest({site_id:BRANCH.site})}],['another policy version',{policy:uuid()}],['no advance basis',{basis:{bank_ledger_account_id:ctx.BK}}],]){
    const n=await nw(()=>pay({...c,...over}));ok(n.out===R.conflict&&empty(n.changed),label+' on that occurrence: 23505');}
    for(const [label,bad] of [['a malformed list of allocations',[{}]],['an extra member in an allocation',[{...al[0],note:'x'},al[1]]],['an amount given as a number',[{...al[0],amount:600},al[1]]],['a list that is no list',{}]]){
      const n=await nw(()=>pay({...c,al:bad}));ok(n.out===R.request&&empty(n.changed),label+' is refused as malformed, on a used occurrence too');}
  const other=await payable(),dup=await nw(async()=>settle([[other,'600']],{t:{external_ref:t.external_ref}}));ok(dup.out===R.dup&&same(dup.changed,{'ops.occurrence':1}),'the same bank reference on another occurrence: 23505, one bank transaction is one payment');
  const b2=await bank(A,EA);ok((await settle([[other,'600']],{t:{external_ref:t.external_ref,bank_account_id:b2}})).state==='RECORDED','the same reference at another bank account is another payment');
  // the replay needs no master data any more
  let late;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='INACTIVE'`;await tx`UPDATE pay.bank_account SET state='CLOSED'`;await tx`UPDATE fin.fiscal_period SET state='CLOSED'`;await tx`SET LOCAL session_replication_role=origin`;late=await pay(c,tx);});
  ok(eq(late,{...first,replayed:true}),'the replay still answers after the accounts, the bank account and the period are closed');
  // a reversal, on the payment's own occurrence: neither replay reads the other's rows
  const id=first.allocations.find(a=>a.open_item_id===p).allocation_id,rv={o:O,when:at(),req:revReq(id,'600')},r1=await undo(rv);let r2;const y=await nw(async()=>{r2=await undo(rv);});
  ok(empty(y.changed)&&eq(r2,{...r1,replayed:true}),'the same reversal again: the first result, nothing written');
  ok(eq(await pay(c),{...first,replayed:true}),'the payment on that shared occurrence still replays exactly');
  for(const [label,over] of [['another reason',{req:{...rv.req,reason:'Synthetic other reason'}}],['another instant',{when:at()}],['another advance account',{basis:{advance_account_id:ctx.NOTLIAB}}],['another policy version',{policy:uuid()}]]){
    const n=await nw(()=>undo({...rv,...over}));ok(n.out===R.rConflict&&empty(n.changed),'the reversal with '+label+' on that occurrence: 23505');}
  const kept=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;const g=async()=>(await tx`SELECT current_setting('c10.aud_tenant',true) c, coalesce(current_setting('c10.w3_payment_writer',true),'') f`)[0],out=[];
    const z=await payable();for(const f of [()=>pay(c,tx),()=>undo(rv,tx),()=>settle([[z,'600']],{},tx)]){await f();out.push(await g());}
    const na=(await tx`SELECT a.id FROM fin.open_item_allocation a WHERE a.open_item_id=${z}`)[0].id;await undo({o:await occ(A.T,tx),req:revReq(na,'600')},tx);out.push(await g());return out;});
  ok(kept.length===4&&kept.every(k=>eq(k,{c:'caller-context',f:''})),'after a payment, a reversal and both replays the caller\'s context is the caller\'s and no writer flag is left');
});

// ======================================================================== one writer per effect
await test('PSP-10',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),r=await settle([[p,'600']],{amount:'700'}),pick=async(t,id)=>(await admin`SELECT * FROM ${admin.unsafe(t)} WHERE id=${id}`)[0];
  const occOf=async id=>(await admin`SELECT occurrence_id o FROM pay.tender WHERE id=${id}`)[0].o,own={[r.tender_id]:await occOf(r.tender_id)};   // a bill is allocated where its tender was recorded
  const q=await payable(),[ln]=await admin`SELECT x.id FROM fin.journal_line x WHERE x.journal_id=${r.allocations[0].journal_id} AND x.debit_base>0`;
  const rows={'pay.tender':{...await pick('pay.tender',r.tender_id),id:uuid(),occurrence_id:await occ(),external_ref:'TXN-DIRECT'},
    'fin.open_item_allocation':{...await pick('fin.open_item_allocation',r.allocations[0].allocation_id),id:uuid(),occurrence_id:own[r.tender_id],allocation_slot:'x.direct',open_item_id:q,amount:'100'},
    'fin.open_item':{...await pick('fin.open_item',r.advance.open_item_id),id:uuid(),journal_line_id:ln.id}};
  const ins=(t,{role='c10_definer',flag=null,name='c10.w3_payment_writer',T=A.T,pre=null}={})=>refusal(()=>admin.begin(async tx=>{if(pre)await pre(tx);if(role)await tx.unsafe('SET LOCAL ROLE '+role);await tx`SELECT set_config('c10.aud_tenant',${T},true)`;
    if(flag!==null)await tx`SELECT set_config(${name},${flag},true)`;await tx`INSERT INTO ${tx.unsafe(t)} ${tx(rows[t])}`;throw new Error('accepted, rolled back');}));
  const dead=async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;};
  o.direct={};for(const t of Object.keys(rows)){const v=o.direct[t]={flag:await ins(t,{flag:'1'}),none:await ins(t),zero:await ins(t,{flag:'0'}),owner:await ins(t,{role:null,flag:'1'}),app:await ins(t,{role:'c10_app_writer',flag:'1'}),
      invoice:await ins(t,{flag:'1',name:'c10.w2_invoice_writer'}),tenant:await ins(t,{flag:'1',T:B.T}),dead:await ins(t,{flag:'1',pre:dead})};
    ok(v.flag==='accepted, rolled back'&&[v.none,v.zero,v.owner].every(e=>e===R.guard(t))&&v.app.startsWith('42501:'),t+': only the definer with the exact flag may insert; not the owner, not the app role');
    ok(v.invoice===(t==='fin.open_item'?'accepted, rolled back':R.guard(t)),t+(t==='fin.open_item'?': the invoice writer may also write open items':': the invoice writer\'s flag opens nothing here'));
    ok([v.tenant,v.dead].every(e=>e.startsWith('42501:new row violates row-level security policy')),t+': another tenant context or a dead marker is refused by the INSERT policy');
    for(const sql of [`UPDATE ${t} SET version=version+1`,`DELETE FROM ${t}`]){const e=await refusal(()=>admin.unsafe(sql));ok(e!=='OK',t+': '+sql.split(' ')[0]+' is refused, also for the owner');}}
  // behind the writers: an allocation against its tender (100 of the 700 are free: they are the advance)
  const row=(o2,extra)=>{const x={...rows['fin.open_item_allocation'],id:uuid(),allocation_slot:'x.'+uuid(),...extra};return {...x,occurrence_id:x.original_allocation_id?o2:own[x.tender_id]??o2};},direct=async(...extras)=>{const O2=await occ(),O3=await occ();return refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;for(const [i,x] of extras.entries())await tx`INSERT INTO fin.open_item_allocation ${tx(row([O2,O3][i],x))}`;throw new Error('accepted, rolled back');}));};
  const tq=await settle([[q,'100']]),pt=await payable({supplier:TRADERS}),orig=r.allocations[0].allocation_id;
  o.second_line={whole:await direct({amount:'100'}),above:await direct({amount:'100.00000001'}),together:await direct({amount:'60'},{amount:'41'}),party:await direct({amount:'1',open_item_id:pt}),
    reversal:await direct({open_item_id:p,amount:'600',original_allocation_id:orig}),other_tender:await direct({open_item_id:p,amount:'600',original_allocation_id:orig,tender_id:tq.tender_id}),
    freed:await direct({open_item_id:p,amount:'600',original_allocation_id:orig},{amount:'400'})};
  ok(eq(o.second_line,{whole:'accepted, rolled back',above:'23514:open_item_allocation_exceeds_tender',together:'23514:open_item_allocation_exceeds_tender',party:'23514:open_item_allocation_tender_mismatch',
    reversal:'accepted, rolled back',other_tender:'23514:open_item_allocation_reversal_other_tender',freed:'accepted, rolled back'}),
    'even the definer with the flag: never above the tender, never another supplier\'s bill, a reversal only under its original\'s tender; what a reversal freed can be allocated again');
  // one statement with rows of two tenders, each with 100 free: whichever of the two is above its amount, the whole statement is refused
  const t2=await settle([[await payable(),'100']],{amount:'200',basis:rest()});own[t2.tender_id]=await occOf(t2.tender_id);const pair=async(a1,a2)=>{const O2=await occ(),O3=await occ();return refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO fin.open_item_allocation ${tx([row(O2,{amount:a1}),row(O3,{amount:a2,tender_id:t2.tender_id})])}`;throw new Error('accepted, rolled back');}));};
  o.two_tenders=[await pair('100','100'),await pair('100.00000001','1'),await pair('1','100.00000001')];ok(eq(o.two_tenders,['accepted, rolled back','23514:open_item_allocation_exceeds_tender','23514:open_item_allocation_exceeds_tender']),'every tender of a statement is checked, not only the first');
  const fx=await refusal(async()=>{const O2=await occ(),id=uuid();return admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO pay.tender ${tx({...rows['pay.tender'],id,occurrence_id:O2,external_ref:'FX-'+id.slice(0,8),currency:'XTT'})}`;await tx`INSERT INTO fin.open_item_allocation ${tx(row(O2,{amount:'1',tender_id:id}))}`;throw new Error('accepted, rolled back');});});
  ok(fx==='23514:open_item_allocation_tender_mismatch','nor a bill in another currency than the tender');
  const np=await refusal(async()=>{const O2=await occ(),id=uuid();return admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO pay.tender ${tx({...rows['pay.tender'],id,occurrence_id:O2,kind:'OTHER',external_ref:null,bank_account_id:null,party_id:null,direction:null,actual_at:null,evidence_id:null,bank_ledger_account_id:null})}`;await tx`INSERT INTO fin.open_item_allocation ${tx(row(O2,{amount:'1',tender_id:id}))}`;throw new Error('accepted, rolled back');});});
  ok(np==='23514:open_item_allocation_tender_mismatch','nor any bill under a tender that names no supplier');
  // two bills, one tender with 100 free: the bills have different locks, so only the tender's own lock keeps them apart
  const q2=await payable(),oo=[await occ(),await occ()],raw=(id,o2)=>async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await tx`INSERT INTO fin.open_item_allocation ${tx(row(o2,{open_item_id:id,amount:'70'}))}`;await tx`RESET ROLE`;};
  const s1=session(),s2=session();let two;try{let go,free;const started=new Promise(z=>go=z),gate=new Promise(z=>free=z);const t1=why(()=>s1.begin(async tx=>{await raw(q,oo[0])(tx);go();await gate;throw ROLL;}));t1.then(()=>go());await started;const t2=why(()=>s2.begin(async tx=>{await raw(q2,oo[1])(tx);throw ROLL;}));two=await blocked();free();await t1;await t2;}finally{await s1.end();await s2.end();}
  ok(two,'two allocations of one tender to two bills wait for each other');
  const later=await refusal(()=>admin.begin(async tx=>{await settle([[q,'500']],{},tx);await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`INSERT INTO pay.tender ${tx(rows['pay.tender'])}`;}));
  ok(later===R.guard('pay.tender'),'after the writer ran, a direct insert in the same transaction is still refused');
});

// ======================================================================== one transaction
await test('PSP-11',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),q=await payable();
  const x=await nw(()=>admin.begin(async tx=>{const r=await settle([[p,'600']],{amount:'650'},tx);if(r.state!=='RECORDED')throw new Error('not posted');throw new Error('caller failed');}));
  ok(x.out==='caller failed'&&empty(x.changed),'the caller fails after the payment: nothing stays, not even the occurrence');
  // the second journal of a payment is refused: the tender and the first journal go with it
  const O=await occ(),[lo,hi]=[p,q].sort();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    const [j]=await tx`SELECT * FROM fin.journal WHERE occurrence_id<>${O} LIMIT 1`;await tx`INSERT INTO fin.journal ${tx({...j,id:uuid(),occurrence_id:O,entity_id:EA,effect_slot:'pay.allocation:'+hi})}`;});
  const half=await nw(()=>pay({o:O,t:tender({amount:'1200'}),al:[{open_item_id:lo,amount:'600'},{open_item_id:hi,amount:'600'}]}));o.half=half.out;
  ok(half.out.startsWith('23505:')&&empty(half.changed)&&(await position(A.T,lo)).state==='OPEN','the journal of the second bill is refused: no tender, no first journal, no allocation stays');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.journal WHERE occurrence_id=${O}`;});
  // an observer in another session sees nothing until the commit, then all of it
  const s1=session();try{let go,free;const started=new Promise(z=>go=z),gate=new Promise(z=>free=z),O2=await occ();const t1=s1.begin(async tx=>{const r=await settle([[p,'600']],{amount:'650',o:O2},tx);go();await gate;return r;});t1.catch(()=>go());await started;
    const see=async()=>(await admin`SELECT (SELECT count(*)::int FROM pay.tender WHERE occurrence_id=${O2}) t,(SELECT count(*)::int FROM fin.journal WHERE occurrence_id=${O2}) j,(SELECT count(*)::int FROM fin.open_item_allocation WHERE occurrence_id=${O2}) a`)[0];
    const during=await see();free();await t1;o.seen=[during,await see()];ok(eq(o.seen,[{t:0,j:0,a:0},{t:1,j:2,a:1}]),'another session sees nothing before the commit and everything after it');
  }finally{await s1.end();}
});

// ======================================================================== reconciliation of everything the cases above posted
await test('PSP-12',async(o,ok)=>{
  o.evidence=SIM;
  const bad=await admin`SELECT l.journal_id FROM fin.journal_line l GROUP BY l.journal_id,l.business_id,l.site_id HAVING sum(l.debit_base)<>sum(l.credit_base)`;ok(bad.length===0,'every journal in the database balances at every business and site');
  const byLedger=await admin`SELECT bank_ledger_account_id a, count(*)::int n, trim_scale(sum(amount))::text paid FROM pay.tender WHERE tenant_id=${A.T} GROUP BY 1`;o.tenders=byLedger;const books=[];for(const l of byLedger)books.push(Number(await bal(l.a))===-Number(l.paid));
  ok(byLedger.length===5&&byLedger.reduce((n,l)=>n+l.n,0)>20&&books.every(Boolean),'every bank ledger account fell by exactly what left the bank, tender by tender; no reversal moved it');
  const two=await admin`SELECT bank_account_id FROM pay.tender GROUP BY 1 HAVING count(DISTINCT bank_ledger_account_id)>1`;ok(two.length===0,'no bank account posts to two ledger accounts');
  const off=await admin`SELECT t.id FROM pay.tender t WHERE t.amount <> (SELECT sum(a.amount) FROM fin.open_item_allocation a WHERE a.tender_id=t.id AND a.original_allocation_id IS NULL)
      + coalesce((SELECT sum(i.original_amount) FROM fin.journal j JOIN fin.journal_line x ON x.journal_id=j.id JOIN fin.open_item i ON i.journal_line_id=x.id WHERE j.occurrence_id=t.occurrence_id AND j.effect_slot='pay.advance'),0)`;
  ok(off.length===0,'every tender equals its allocations plus its advance');
  const pos=await admin`SELECT x.account_id a, trim_scale(sum(i.original_amount - coalesce((SELECT sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) FROM fin.open_item_allocation o WHERE o.open_item_id=i.id),0)))::text v
    FROM fin.open_item i JOIN fin.journal_line x ON x.id=i.journal_line_id WHERE x.account_id = ANY(${[ctx.AP,ctx.ADV]}::uuid[]) GROUP BY 1`;const of=a=>Number(pos.find(r=>r.a===a).v);
  o.payable={ledger:await bal(ctx.AP),open_items:of(ctx.AP)};o.advance={ledger:await bal(ctx.ADV),open_items:of(ctx.ADV)};
  ok(-Number(o.payable.ledger)===of(ctx.AP),'the payable account equals what the open bills still owe');
  ok(Number(o.advance.ledger)===of(ctx.ADV)&&of(ctx.ADV)>0,'the supplier advance account equals the open advances');
  const neg=await admin`SELECT i.id FROM fin.open_item i JOIN fin.open_item_allocation o ON o.open_item_id=i.id GROUP BY i.id,i.original_amount HAVING sum(CASE WHEN o.original_allocation_id IS NULL THEN o.amount ELSE -o.amount END) NOT BETWEEN 0 AND i.original_amount`;
  ok(neg.length===0,'no bill is paid beyond its amount or below zero');
  const jr=await admin`SELECT count(*)::int n FROM fin.open_item_allocation a WHERE a.allocation_slot<>'fin.partial' AND NOT EXISTS (SELECT FROM fin.journal j WHERE j.occurrence_id=a.occurrence_id AND j.effect_slot=a.allocation_slot)`;ok(jr[0].n===0,'every allocation and every reversal has its own journal');
});

// ======================================================================== the public commands and what is held
notRun('PSP-09','the public commands of the payment path stay HELD: this card builds the private engine only. Orders, receipts and bank accounts were simulated, so nothing here is an acceptance of a payment.',[
  'the public commands RecordManualBankTender, AllocateOpenItem and ReverseTenderAllocation: K-1 promotion with a K-5 work class, authorization before field refusal, a second person, command receipt and audit row (which also keeps the reason, evidence and review of a reversal)',
  'the producer of pay.bank_account rows: no Master command creates one',
  'the evidence kind BANK_PAYMENT_ADVICE on C/299 (K-145 (6), its own small migration); here an artifact only has to exist',
  'the account roles (K-149 (1), fin.account_role_assignment, lane L1): until then the bank ledger account and the supplier advance account are given by the caller',
  'applying an advance to a later bill (K-145 (5), a C-202 allocation with a second person), a payment with no bill at all, and the refund of an advance (C-027)',
  'the reversal of a part of an allocation: a link mirrors a whole journal; a ruling is for control',
  'cash payment to a supplier (K-145 (4), card W4), customer collections (INFLOW, B05), another currency (rate source, FX storage)',
  'the commit-time balance check as the app role (PR #416); every case here commits as the cluster owner',
]);
H.OUT['PSP-09'].observed.simulated_cases=['PSP-04','PSP-04b','PSP-05','PSP-05b','PSP-06','PSP-06b','PSP-07','PSP-07b','PSP-08','PSP-08b','PSP-10','PSP-11','PSP-12'];
H.OUT['PSP-09'].observed.acceptance=false;

await finish('b04_psp_postgres');
