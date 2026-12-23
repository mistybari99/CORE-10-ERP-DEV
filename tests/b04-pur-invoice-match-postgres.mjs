// B04 card W2 (#178, lane L2): the non-posting core of C-026 MatchSupplierInvoice, receipt key b04_pim_postgres.
// Sources: Center BP_Command_Fields C-026 (request_schema, guard, pre_state, idempotency), BP_Tables T-327 / T-328 / T-329, governance/B04.json
// B04-EG-03 ("exact match by default (tolerance is a setting with no default value)", "mismatch refused, nothing posted"), H-20.3, H-21.2(a),
// H-21.5, MC07 M-556 revision 3 addendum. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain.
//
// TWO KINDS OF EVIDENCE, kept apart (observed.evidence on every case):
//   SHIPPED_SCHEMA        the database exactly as the migrations leave it. Every pur.* hold stands, so no order, receipt or match can exist.
//   SIMULATED_ADMISSION   acceptance:false. After PIM-04 this suite drops, in THIS throwaway database only, the physical CHECK (false) of the
//                         seven tables the matcher reads or a writer would fill, and inserts synthetic orders and receipts as the owner, because
//                         their producers (AuthorizePurchase, RecordReceiptEvidence) are HELD. A test helper then stores a plan's rows the way
//                         a future writer would. Nothing here admits anything: no migration, grant, policy or K-1 row changes.
//
//   PIM-01  structure and authority: both functions private (c10_definer only, pinned search_path, no app / reader / PUBLIC EXECUTE), no K-1 /
//           K-5 row; MatchSupplierInvoice still K-1 HELD at '073' with the 091 stub byte for byte; every pur.* hold of 091 still in place; no
//           function writes the seven tables; c10_definer has no INSERT and no write policy on them.
//   PIM-02  unarmed database: a malformed request is 23514 first; a well-formed one is 55000 INVOICE_MATCH_NOT_ADMITTED; nothing written.
//   PIM-03  the C-026 wire contract: every required field, additionalProperties false at three levels, JSON string decimals with the Master
//           patterns (12 and 8 places), uuid, date, currency, bounds, unique receipt ids and receipt lines, storage range, zero quantity;
//           one canonical form and one payload hash for one semantic payload.
//   PIM-04  the shipped database: the public command is still HELD before authority with its exact 091 reason for a complete Master request,
//           unbound 42501, malformed 23514; the plan finds no order (none can exist); the app role cannot execute the private functions or
//           read the tables; the owner cannot insert a valid row; nothing written.
//   PIM-05  three-way match, exact (bakery raw materials): base quantities, amounts, totals, business and site of every allocation, the
//           conversion row, the derived receipt_line_ids projection; the plan writes nothing.
//   PIM-06  partial delivery and partial invoices over two branches, one supplier with several invoices: earlier matches are respected to the
//           last unit; one unit too many is refused; the stored rows satisfy every key and foreign key of T-327 / T-328 / T-329.
//   PIM-07  exact conversion: the item's own conversion row before the generic one; inexact and missing conversions refused; a conversion not
//           yet in force when the goods were received is not used; a conversion that changed between two receipts of one line is HELD.
//   PIM-08  exact price and quantity (B04-EG-03): any price difference refused, another decimal spelling of the same price accepted;
//           allocations above or below the invoiced quantity refused; more than received refused.
//   PIM-09  duplicate invoice key (T-327): refused for the same supplier and entity on any order; the same number for another supplier or
//           another legal entity is another invoice (similar suppliers across businesses).
//   PIM-10  references and scope: unknown or foreign order, supplier, order state, currency, receipt, receipt state, order line, receipt line,
//           unlisted and unused receipts, a receiving business outside the order's legal entity; the first fault in the fixed order wins.
//   PIM-11  held branches and posting facts: an order line without an item and an amount not exact at 8 places are 55000 HELD; the plan
//           reports foreign currency, tax, same-unit allocations and the fiscal period of the invoice date as facts, deciding nothing.
//   PIM-12  tenant isolation and synthetic never promoted: another tenant's order, receipt and lines are unknown; a tenant not ACTIVE and a
//           dead marker are 55000; the caller's tenant context is restored.
//   PIM-13  concurrency: two simultaneous copies of one invoice serialize and the second is a duplicate; two invoices racing for the same
//           remaining quantity serialize and one is refused; invoices of different orders do not wait for each other.
//   PIM-14  retry, rollback and isolation level: the same request gives the same plan and hash again (also in another spelling) until it is
//           stored; a failure after the rows were written leaves nothing and the match can be planned again; REPEATABLE READ is refused.
//   PIM-15  NOT_RUN with re-entry: what needs the admitted writer (authority, receipt and audit, command replay, the AP journal and open item,
//           closed period at posting, reversal by link).
// Fixture rows that no admitted writer can produce (legal entities, businesses, sites, locations, and after PIM-04 the orders and receipts) are
// direct synthetic rows, disclosed here; units, items, conversions and parties go through their own writers.
// Usage: node tests/b04-pur-invoice-match-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,UNBOUND} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database] = process.argv;
const H=await harness('b04pim',['clerk','setter','other']);
const {admin,w,P,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish,seedEvidence}=H;
const empty=c=>Object.keys(c).length===0;
// deep equality that ignores key order (jsonb returns object keys in its own order)
const norm=v=>Array.isArray(v)?v.map(norm):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,norm(v[k])])):v;
const eq=(a,b)=>JSON.stringify(norm(a))===JSON.stringify(norm(b));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const SHIPPED='SHIPPED_SCHEMA',SIM='SIMULATED_ADMISSION (throwaway database only; acceptance:false)';

const worlds=await setup({a:['owner','clerk','setter'],b:['other']});
const A=worlds.a,B=worlds.b;
const R={
  invalid:'23514:supplier_invoice_request_invalid',
  unarmed:'55000:HELD: INVOICE_MATCH_NOT_ADMITTED: supplier invoices are matched only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))',
  stub:'55000:HELD: POSTING_NOT_ADMITTED: MatchSupplierInvoice produces a FIN journal, payable, receivable or allocation effect; it may post only through the private api._post_native_journal in its own locked transaction with its typed native basis (MC04 combined ruling 2026-12-11 Q-2(i)), and no journal producer is admitted; re-entry B04 admission: the native journal route, the owning writer and its effect kind K-3 handover on 058',
  po:'23503:supplier_invoice_po_unknown',supplier:'23514:supplier_invoice_supplier_mismatch',state:'23514:supplier_invoice_po_state',
  currency:'23514:supplier_invoice_currency_mismatch',dup:'23505:supplier_invoice_duplicate',
  receipt:'23503:supplier_invoice_receipt_unknown',rstate:'23514:supplier_invoice_receipt_state',
  line:'23503:supplier_invoice_po_line_unknown',price:'23514:supplier_invoice_price_mismatch',
  rline:'23503:supplier_invoice_receipt_line_unknown',rmis:'23514:supplier_invoice_receipt_line_mismatch',unused:'23514:supplier_invoice_receipt_not_allocated',
  scope:'23514:supplier_invoice_scope_mismatch',cmiss:'23514:supplier_invoice_conversion_missing',cinexact:'23514:supplier_invoice_conversion_inexact',
  sum:'23514:supplier_invoice_allocation_mismatch',over:'23514:supplier_invoice_over_allocated',
  base:'55000:HELD: INVOICE_BASE_UNIT_HELD: an order line without an item has no certified base unit to normalize its receipt allocations in (C-026 E8); re-entry a Master rule for the base unit of a non-item purchase line',
  rev:'55000:HELD: INVOICE_CONVERSION_REVISION_HELD: the conversion of the order unit changed between two receipts of one invoice line and no approved rule says which one measures the invoiced quantity (C-026 E8); re-entry a Master rule for an invoice line across conversion revisions',
  round:'55000:HELD: INVOICE_ROUNDING_HELD: an invoice line whose quantity times unit price is not exact at 8 places needs the undecided rounding rule (K-141); re-entry the approved rounding rule and its account',
};
const W2=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line','pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation'];
const canon=(req,tx=admin)=>tx`SELECT api._supplier_invoice_request(${tx.json(req)}::jsonb) AS r`.then(r=>r[0].r);
const plan=(T,req,tx=admin)=>tx`SELECT api._plan_supplier_invoice_match(${T}::uuid,${tx.json(req)}::jsonb) AS r`.then(r=>r[0].r);
// a refusal with its DETAIL (the first offending path)
const why=async f=>{try{await f();return {out:'OK'};}catch(e){return {out:e?.code?`${e.code}:${e.message}`:String(e?.message??e),detail:e?.detail??null};}};

// ======================================================================== structure (no marker needed)
await test('PIM-01',async(o,ok)=>{
  o.evidence=SHIPPED;
  o.fns=await admin`SELECT p.proname n, p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_plan_supplier_invoice_match','_supplier_invoice_request') ORDER BY 1`;
  const [pl,rq]=o.fns;
  ok(o.fns.length===2&&o.fns.every(f=>f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub&&f.definer),
    'both functions: definer-owned, pinned search_path, no app, reader or PUBLIC EXECUTE');
  ok(pl?.def&&pl.vol==='v','the plan is SECURITY DEFINER and VOLATILE (it takes transaction locks)');
  ok(rq&&!rq.def&&rq.vol==='i','the wire contract is SECURITY INVOKER and IMMUTABLE (it reads nothing)');
  o.k1_new=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler LIKE '%supplier_invoice%' AND handler<>'match_supplier_invoice'`)[0].n;
  ok(o.k1_new===0,'no K-1 row: the core is not a command');
  [o.k1]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key='MatchSupplierInvoice'`;
  ok(eq(o.k1,{subject_kind:'MONETARY',handler:'match_supplier_invoice',handler_migration:'073',state:'HELD',first_owner_default:false}),'MatchSupplierInvoice stays K-1 MONETARY HELD at 073');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='MatchSupplierInvoice'`)[0].n;ok(o.k5===0,'no K-5 row');
  o.stub=(await admin`SELECT md5(prosrc) m FROM pg_proc WHERE oid='api.match_supplier_invoice(text,uuid,jsonb,text)'::regprocedure`)[0].m;
  ok(o.stub==='e8b673d78d356cb85feefadeada80eba','api.match_supplier_invoice is the 091 HELD stub, byte for byte');
  o.unheld=(await admin`SELECT c.oid::regclass::text t FROM pg_class c WHERE c.relnamespace='pur'::regnamespace AND c.relkind='r'
      AND NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.conname LIKE '%\_unadmitted')`).map(r=>r.t).sort();
  ok(eq(o.unheld,['pur.manual_demand','pur.purchase_request','pur.purchase_request_line']),'only the three 103 tables are without a physical hold; every other pur.* table keeps its CHECK (false)');
  o.holds=(await admin`SELECT conrelid::regclass::text t, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid = ANY(${W2}::regclass[]) AND conname LIKE '%\_unadmitted'`).map(r=>r.t+' '+r.d).sort();
  ok(eq(o.holds,W2.map(t=>t+' CHECK (false)').sort()),'the seven tables of the match keep CHECK (false)');
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?pur"?\\s*\\.\\s*"?('+W2.map(t=>t.split('.')[1]).join('|')+')\\M'}`).map(r=>r.f);
  ok(o.writers.length===0,'no function writes the seven tables');
  o.priv=await admin`SELECT c.oid::regclass::text t, has_table_privilege('c10_definer',c.oid,'INSERT,UPDATE,DELETE') definer_write,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') app,
      (SELECT count(*)::int FROM pg_policies q WHERE q.schemaname='pur' AND q.tablename=c.relname AND q.cmd<>'SELECT') write_policies FROM pg_class c WHERE c.oid = ANY(${W2}::regclass[])`;
  ok(o.priv.length===7&&o.priv.every(x=>!x.definer_write&&!x.app&&x.write_policies===0),'c10_definer has no write privilege and no write policy on them; the app role has nothing');
  o.key=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='pur.invoice_match'::regclass AND conname='invoice_match_key1'`)[0]?.d;
  ok(o.key==='UNIQUE (tenant_id, supplier_id, entity_id, invoice_number)','the T-327 duplicate invoice key');
  o.rows=(await admin`SELECT (SELECT count(*)::int FROM pur.invoice_match) m,(SELECT count(*)::int FROM pur.purchase_order) po,(SELECT count(*)::int FROM pur.receipt_evidence) r`)[0];
  ok(o.rows.m===0&&o.rows.po===0&&o.rows.r===0,'no order, receipt or match exists');
});

// a complete Master request (ids are random: no order can exist in the shipped schema)
const REQ=(over={})=>({po_id:uuid(),supplier_id:uuid(),invoice_number:'INV-SYN-0001',invoice_date:'2026-01-10',currency:'XTS',receipt_ids:[uuid()],
  invoice_lines:[{po_line_id:uuid(),qty:'100',unit_price:'55.5',tax_amount:'0',receipt_allocations:[{receipt_line_id:uuid(),quantity:'100',uom_id:uuid()}]}],...over});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('PIM-02',async(o,ok)=>{
  o.evidence=SHIPPED;o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const a=await nw(()=>plan(A.T,{...REQ(),currency:'xts'}));o.malformed=a.out;ok(a.out===R.invalid&&empty(a.changed),'malformed request: 23514 before the marker check, nothing written');
  const n=await nw(()=>admin`SELECT api._plan_supplier_invoice_match(NULL::uuid,${admin.json(REQ())}::jsonb)`);ok(n.out===R.invalid&&empty(n.changed),'no tenant: 23514');
  const b=await nw(()=>plan(A.T,REQ()));o.unarmed=b.out;ok(b.out===R.unarmed&&empty(b.changed),'no live marker: 55000 INVOICE_MATCH_NOT_ADMITTED, nothing written');
});

const MK=pre??await provisionIsolation(admin,database);

// ======================================================================== the wire contract (pure)
await test('PIM-03',async(o,ok)=>{
  o.evidence=SHIPPED;
  const q=REQ(),L=q.invoice_lines[0],AL=L.receipt_allocations[0];
  const bad=async(label,req,path)=>{const x=await why(()=>canon(req));o[label]=x.detail??x.out;
    ok(x.out===R.invalid&&(path===undefined||x.detail===path),label+': 23514'+(path?' at '+path:'')+' (got '+x.out+' / '+x.detail+')');};
  const line=over=>({...q,invoice_lines:[{...L,...over}]}),alloc=over=>line({receipt_allocations:[{...AL,...over}]});
  const drop=(obj,k)=>{const c={...obj};delete c[k];return c;};
  for(const k of ['po_id','supplier_id','invoice_number','invoice_date','invoice_lines','currency','receipt_ids'])await bad('missing '+k,drop(q,k),k);
  for(const k of ['po_line_id','qty','unit_price','tax_amount','receipt_allocations'])await bad('missing line '+k,{...q,invoice_lines:[drop(L,k)]},'invoice_lines[1].'+k);
  for(const k of ['receipt_line_id','quantity','uom_id'])await bad('missing allocation '+k,line({receipt_allocations:[drop(AL,k)]}),'invoice_lines[1].receipt_allocations[1].'+k);
  await bad('unknown top field',{...q,entity_id:uuid()},'unknown field');
  await bad('unknown line field',line({uom_id:uuid()}),'invoice_lines[1]');
  await bad('unknown allocation field',alloc({note:'x'}),'invoice_lines[1].receipt_allocations[1]');
  await bad('not an object','x','request');await bad('array request',[q],'request');
  await bad('po_id not a uuid',{...q,po_id:'1234'},'po_id');await bad('supplier_id a number',{...q,supplier_id:7},'supplier_id');
  await bad('empty invoice number',{...q,invoice_number:''},'invoice_number');await bad('invoice number over 4000',{...q,invoice_number:'x'.repeat(4001)},'invoice_number');
  for(const d of ['2026-02-30','2026-13-01','26-01-10','2026-1-10','2026-01-10T00:00:00Z','0000-01-01'])await bad('date '+d,{...q,invoice_date:d},'invoice_date');
  for(const c of ['xts','XT','XTSS','X1S'])await bad('currency '+c,{...q,currency:c},'currency');
  await bad('receipt_ids not an array',{...q,receipt_ids:q.receipt_ids[0]},'receipt_ids');
  await bad('receipt id not a uuid',{...q,receipt_ids:['r1']},'receipt_ids');
  await bad('duplicate receipt ids (case-insensitive)',{...q,receipt_ids:[q.receipt_ids[0],q.receipt_ids[0].toUpperCase()]},'receipt_ids: duplicate');
  await bad('1001 receipt ids',{...q,receipt_ids:Array.from({length:1001},()=>uuid())},'receipt_ids');
  await bad('no lines',{...q,invoice_lines:[]},'invoice_lines');
  await bad('1001 lines',{...q,invoice_lines:Array.from({length:1001},()=>L)},'invoice_lines');
  await bad('no allocations',line({receipt_allocations:[]}),'invoice_lines[1].receipt_allocations');
  await bad('1001 allocations',line({receipt_allocations:Array.from({length:1001},()=>({...AL,receipt_line_id:uuid()}))}),'invoice_lines[1].receipt_allocations');
  await bad('second line faulty',{...q,invoice_lines:[L,{...L,qty:'-1'}]},'invoice_lines[2].qty');
  // the Master decimal patterns: JSON strings, no sign, no exponent, no leading zero, 12 places (quantities) and 8 (money)
  for(const v of [100,'-1','+1','1e3','01','1.','.5','1.1234567890123',' 1','1,5',''])await bad('qty '+JSON.stringify(v),line({qty:v}),'invoice_lines[1].qty');
  for(const v of [55.5,'-1','1.123456789','0x10'])await bad('unit_price '+JSON.stringify(v),line({unit_price:v}),'invoice_lines[1].unit_price');
  for(const v of [null,'-0.01','0.123456789'])await bad('tax_amount '+JSON.stringify(v),line({tax_amount:v}),'invoice_lines[1].tax_amount');
  for(const v of [1,'-1','1.1234567890123'])await bad('quantity '+JSON.stringify(v),alloc({quantity:v}),'invoice_lines[1].receipt_allocations[1].quantity');
  await bad('qty over 40 characters',line({qty:'1'.repeat(28)+'.'+'1'.repeat(12)}),'invoice_lines[1].qty');
  // zero matches nothing; the T-328 storage range (numeric(38,12) and numeric(28,8))
  await bad('zero qty',line({qty:'0'}),'invoice_lines[1].qty: out of range');await bad('zero quantity',alloc({quantity:'0.000'}),'invoice_lines[1].receipt_allocations[1].quantity: out of range');
  await bad('qty above numeric(38,12)',line({qty:'1'+'0'.repeat(26)}),'invoice_lines[1].qty: out of range');
  await bad('unit_price above numeric(28,8)',line({unit_price:'1'+'0'.repeat(20)}),'invoice_lines[1].unit_price: out of range');
  await bad('tax_amount above numeric(28,8)',line({tax_amount:'1'+'0'.repeat(20)}),'invoice_lines[1].tax_amount: out of range');
  await bad('one receipt line twice in a line',line({receipt_allocations:[AL,{...AL,receipt_line_id:AL.receipt_line_id.toUpperCase(),quantity:'1'}]}),
    'invoice_lines[1].receipt_allocations[2].receipt_line_id: duplicate');
  // one canonical form, one hash
  const r2=uuid(),rl2=uuid();
  const base={...q,receipt_ids:[q.receipt_ids[0],r2],invoice_lines:[{...L,receipt_allocations:[{...AL,quantity:'60'},{receipt_line_id:rl2,quantity:'40',uom_id:AL.uom_id}]}]};
  const spelled={po_id:base.po_id.toUpperCase(),supplier_id:base.supplier_id.toUpperCase(),currency:'XTS',invoice_date:'2026-01-10',invoice_number:'INV-SYN-0001',
    receipt_ids:[r2.toUpperCase(),q.receipt_ids[0]],
    invoice_lines:[{tax_amount:'0.00',unit_price:'55.50000000',qty:'100.000000000000',po_line_id:L.po_line_id.toUpperCase(),
      receipt_allocations:[{uom_id:AL.uom_id,quantity:'40.0',receipt_line_id:rl2.toUpperCase()},{uom_id:AL.uom_id.toUpperCase(),quantity:'60.00',receipt_line_id:AL.receipt_line_id}]}]};
  const c1=await canon(base),c2=await canon(spelled);o.canonical=c1;
  ok(eq(c1,c2),'another spelling (upper-case uuids, trailing zeros, key order, receipt and allocation order) has the same canonical form');
  ok(c1.invoice_lines[0].qty==='100'&&c1.invoice_lines[0].unit_price==='55.5'&&c1.invoice_lines[0].tax_amount==='0'&&c1.invoice_lines[0].line_no===1,'decimals in canonical spelling, lines numbered from 1');
  ok(eq(c1.receipt_ids,[q.receipt_ids[0],r2].sort())&&eq(c1.invoice_lines[0].receipt_allocations.map(a=>a.receipt_line_id),[AL.receipt_line_id,rl2].sort()),'receipt ids and allocations sorted');
  const h=async x=>(await admin`SELECT api._payload_hash(api._supplier_invoice_request(${admin.json(x)}::jsonb)) h`)[0].h;
  o.hash=await h(base);ok(o.hash===await h(spelled)&&/^[0-9a-f]{64}$/.test(o.hash),'one payload hash for one semantic payload');
  ok(o.hash!==await h({...base,invoice_number:'INV-SYN-0002'})&&o.hash!==await h({...base,invoice_lines:[{...base.invoice_lines[0],qty:'100.000000000001'}]}),'a changed number or quantity is another hash');
  const two={...q,invoice_lines:[L,{...L,po_line_id:uuid()}]},swapped={...two,invoice_lines:[two.invoice_lines[1],two.invoice_lines[0]]};
  ok(await h(two)!==await h(swapped),'line order is part of the payload (line_no is its position)');
  const big=await canon({...q,invoice_lines:Array.from({length:1000},()=>({...L,po_line_id:uuid()})),receipt_ids:Array.from({length:1000},()=>uuid())});
  ok(big.invoice_lines.length===1000&&big.receipt_ids.length===1000&&big.invoice_lines[999].line_no===1000,'the Master maxima are accepted: 1000 lines, 1000 receipt ids');
  ok((await canon({...q,receipt_ids:[]})).receipt_ids.length===0,'an empty receipt_ids array is a valid wire payload (the Master sets no minimum); the match then refuses its allocations');
});

// ======================================================================== the shipped database: every hold stands
await A.grant('clerk','MatchSupplierInvoice');
await test('PIM-04',async(o,ok)=>{
  o.evidence=SHIPPED;
  const full=REQ(),call=(who,conn,req=full)=>conn(tx=>tx`SELECT * FROM api.match_supplier_invoice(${S(who)},${A.T}::uuid,${tx.json(req)},${key('msi')})`);
  const x=await nw(()=>call('clerk',f=>as('clerk',f)));o.public=x.out;ok(x.out===R.stub&&empty(x.changed),'the public command: HELD with the exact 091 reason for a complete Master request, nothing written');
  const y=await nw(()=>call('other',f=>as('other',f)));ok(y.out===R.stub&&empty(y.changed),'HELD before authority (a caller with no grant gets the same answer)');
  const z=await nw(()=>call('clerk',unbound));ok(z.out===UNBOUND&&empty(z.changed),'unbound 42501');
  const m=await nw(()=>call('clerk',f=>as('clerk',f),'x'));ok(m.out==='23514:match_supplier_invoice_request_invalid'&&empty(m.changed),'malformed envelope 23514');
  const p=await nw(()=>plan(A.T,full));o.plan=p.out;ok(p.out===R.po&&empty(p.changed),'the plan: no such order (none can exist while AuthorizePurchase is HELD), nothing written');
  const e1=await refusal(()=>w`SELECT api._plan_supplier_invoice_match(${A.T}::uuid,${w.json(full)}::jsonb)`),e2=await refusal(()=>w`SELECT api._supplier_invoice_request(${w.json(full)}::jsonb)`);
  o.app=[e1,e2];ok(e1.startsWith('42501:')&&e2.startsWith('42501:'),'the app role cannot execute the private functions');
  const e3=await refusal(()=>as('clerk',tx=>tx`SELECT api._plan_supplier_invoice_match(${A.T}::uuid,${tx.json(full)}::jsonb)`));ok(e3.startsWith('42501:'),'a bound, granted subject cannot either');
  for(const t of W2){const r=await refusal(()=>w`SELECT count(*) FROM ${w.unsafe(t)}`);ok(r.startsWith('42501:'),t+': the app role cannot read it');}
  const ins=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state)
      VALUES (${uuid()},${A.T},1,now(),now(),${uuid()},${uuid()},'INV-X','2026-01-10','XTS','MATCHED')`;}));
  o.owner_insert=ins.out;ok(ins.out.startsWith('23514:')&&ins.out.includes('invoice_match_unadmitted')&&empty(ins.changed),'the owner cannot insert a valid match row: the physical hold refuses it');
});

// ======================================================================== SIMULATED ADMISSION (this throwaway database only)
for(const t of W2)await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT ${t.split('.')[1]}_unadmitted`);

// fixtures: legal entities, businesses, sites, locations (direct synthetic rows), units, items, conversions, suppliers (their own writers)
const entity=async(T,cur='XTS')=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04pim-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04pim-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
for(const c of ['CreateSite','CreateLocation']){await A.grant('owner',c);await B.grant('other',c);}
const business=async(X,E,name,since='2025-01-01T00:00:00Z')=>{const Bz=uuid();
  await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
    VALUES (${Bz},${X.T},1,now(),now(),${name},${PROFILE},'ACTIVE',${'setup-b04pim-'+Bz.slice(0,8)})`;
  await admin`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
    VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date(since)},NULL)`;return Bz;};
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'pim-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P[who]},${d},${'k-pim-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'pur.invoice_match',${id},${'0'.repeat(64)},${P.clerk},now(),now(),'RECORDED')`;return id;};
const location=async(X,who,SI)=>{const L=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation'),O=await occ(X.T);
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now(),now(),${SI},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now(),${P[who]},${d},${O})`;return L;};
const place=async(X,who,Bz)=>{const s=await site(X,who,Bz);return {site:s,loc:await location(X,who,s)};};
// one legal entity with a bakery (two branches) and a sweet shop; a second legal entity with a paint and hardware business; a business that
// joins the first entity only next month; another tenant
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);
const BAKERY=await business(A,EA,'Synthetic bakery'),SWEETS=await business(A,EA,'Synthetic sweet shop'),PAINT=await business(A,EA2,'Synthetic paint and hardware');
const LATE=await business(A,EA,'Synthetic later business',new Date(Date.now()+30*86_400_000).toISOString()),BB=await business(B,EB,'Synthetic other tenant');
const MAIN=await place(A,'owner',BAKERY),BRANCH=await place(A,'owner',BAKERY),SHOP=await place(A,'owner',SWEETS),STORE=await place(A,'owner',PAINT),LATER=await place(A,'owner',LATE),OTHER=await place(B,'other',BB);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),sack:await unit(A.T,'sack','MASS',0),tola:await unit(A.T,'tola','MASS',0),
  bag:await unit(A.T,'bag','COUNT',0),pc:await unit(A.T,'pc','COUNT',0),ltr:await unit(A.T,'ltr','VOLUME',3),tin:await unit(A.T,'tin','COUNT',0)};
const UB=await unit(B.T,'kg','MASS',3);
for(const c of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',c);
for(const c of ['RegisterItem','RegisterParty'])await B.grant('other',c);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={flour:await regItem('setter',A.T,'Synthetic flour',U.kg),sugar:await regItem('setter',A.T,'Synthetic sugar',U.kg),ghee:await regItem('setter',A.T,'Synthetic ghee',U.kg),
  paint:await regItem('setter',A.T,'Synthetic emulsion paint',U.ltr),nails:await regItem('setter',A.T,'Synthetic nails',U.kg)};
const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d,item=null,inMs=-1000)=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,
  rounding:'HALF_EVEN',effective_from:new Date(Date.now()+inMs).toISOString(),...(item?{item_id:item}:{})})}, ${key('c')})`).then(r=>r[0].conversion_id);
const CV={g:await conv(U.g,U.kg,'1','1000'),                    // generic: 1 g = 0.001 kg
  sack:await conv(U.sack,U.kg,'50','1'),                        // generic: 1 sack = 50 kg
  sugarSack:await conv(U.sack,U.kg,'40','1',I.sugar),           // sugar's own: 1 sack = 40 kg
  tola:await conv(U.tola,U.kg,'1','3'),                         // generic: 1 tola = 1/3 kg (inexact for most quantities)
  sugarBag:await conv(U.bag,U.kg,'25','1',I.sugar),             // sugar's own: 1 bag = 25 kg
  tin:await conv(U.tin,U.ltr,'4','1',I.paint)};                 // the paint's own: 1 tin = 4 litres
const party=async(who,X,name)=>(await as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)}, ${X.T}::uuid,
  ${tx.json({party_name:name,party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})}, ${key('party')})`))[0].party_id;
const MILLS=await party('setter',A,'Synthetic Mills'),TRADERS=await party('setter',A,'Synthetic Traders'),SUPB=await party('other',B,'Synthetic Mills');
await sleep(1100);   // the conversions are in force from about now; every receipt below is dated after them

let nOrder=0;
const order=async({X=A,supplier=MILLS,entity=EA,currency='XTS',state='PART_RECEIVED',lines},tx=admin)=>{const id=uuid(),ids=[];let n=0;
  await tx`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
    VALUES (${id},${X.T},1,now(),now(),${supplier},${entity},${'PO-SYN-'+(++nOrder)},${currency},'1000000000',${state})`;
  for(const l of lines){const lid=uuid();ids.push(lid);
    await tx`INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      VALUES (${lid},${X.T},1,now(),now(),${id},${++n},${l.item??null},${l.description??'Synthetic order line'},${l.qty},${l.uom},${l.price})`;}
  return {id,lines:ids,supplier,entity,currency,X};};
const receipt=async(po,{at=new Date(),state='RECORDED',lines})=>{const X=po.X,id=uuid(),ids=[];let n=0;
  const ev=await seedEvidence(X.T,X.R,X.vf,{key:'grn-'+id.slice(0,8),body:JSON.stringify({synthetic_goods_receipt:id})});const O=await occ(X.T);
  await admin`INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
    VALUES (${id},${X.T},1,now(),now(),${po.id},${O},${at},${ev.artifact},${state})`;
  for(const l of lines){const lid=uuid();ids.push(lid);
    await admin`INSERT INTO pur.receipt_line (id,tenant_id,parent_id,line_no,po_line_id,qty_received,uom_id,lot_code,inspection_ref,location_id,condition)
      VALUES (${lid},${X.T},${id},${++n},${po.lines[l.line??0]},${l.qty},${l.uom},NULL,NULL,${l.loc??MAIN.loc},${l.condition??'GOOD'})`;}
  return {id,lines:ids};};
let nInv=0;
// the request a clerk would send: one invoice line per entry, each with its allocations [receipt line, quantity, unit]
const invoice=(po,receipts,lines,over={})=>({po_id:po.id,supplier_id:po.supplier,invoice_number:'INV-SYN-'+(++nInv),invoice_date:'2026-01-10',currency:po.currency,
  receipt_ids:receipts.map(r=>r.id),invoice_lines:lines.map(l=>({po_line_id:po.lines[l.line??0],qty:l.qty,unit_price:l.price,tax_amount:l.tax??'0',
    receipt_allocations:l.alloc.map(([receipt_line_id,quantity,uom_id])=>({receipt_line_id,quantity,uom_id}))})),...over});
// what a future writer would store from a plan (T-327, T-328, T-329), under every key, CHECK and foreign key
const store=async(T,p,tx)=>{const id=uuid(),O=await occ(T,tx);
  await tx`INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state)
    VALUES (${id},${T},1,now(),now(),${p.match.supplier_id},${p.match.entity_id},${p.match.invoice_number},${p.match.invoice_date},${p.match.currency},'MATCHED')`;
  for(const l of p.lines){const lid=uuid();
    await tx`INSERT INTO pur.invoice_match_line (id,tenant_id,parent_id,line_no,po_line_id,qty,unit_price,tax_amount,receipt_line_ids)
      VALUES (${lid},${T},${id},${l.line_no},${l.po_line_id},${l.qty},${l.unit_price},${l.tax_amount},${tx.json(l.receipt_line_ids)})`;
    for(const a of l.allocations)await tx`INSERT INTO pur.invoice_receipt_allocation (id,tenant_id,invoice_line_id,receipt_line_id,base_qty,base_uom_id,conversion_version_ref,occurrence_id)
      VALUES (${uuid()},${T},${lid},${a.receipt_line_id},${a.base_qty},${a.base_uom_id},${a.conversion_version_ref},${O})`;}
  return id;};
const match=(T,req)=>admin.begin(async tx=>{const p=await plan(T,req,tx);return {plan:p,id:await store(T,p,tx)};});
const rows=async()=>(await admin`SELECT (SELECT count(*)::int FROM pur.invoice_match) m,(SELECT count(*)::int FROM pur.invoice_match_line) l,(SELECT count(*)::int FROM pur.invoice_receipt_allocation) a`)[0];

// ---------------------------------------------------------------- PIM-05 bakery raw materials: one order, one delivery, one exact invoice
await test('PIM-05',async(o,ok)=>{
  o.evidence=SIM;
  const po=await order({state:'RECEIVED',lines:[{item:I.flour,qty:'100',uom:U.kg,price:'55.5'},{item:I.sugar,qty:'40',uom:U.bag,price:'3000'}]});
  const r=await receipt(po,{lines:[{line:0,qty:'100',uom:U.kg},{line:1,qty:'40',uom:U.bag}]});
  const req=invoice(po,[r],[{line:0,qty:'100',price:'55.5',alloc:[[r.lines[0],'100',U.kg]]},{line:1,qty:'40',price:'3000',tax:'12.5',alloc:[[r.lines[1],'40',U.bag]]}]);
  const x=await nw(()=>plan(A.T,req));ok(x.out==='OK'&&empty(x.changed),'the plan writes nothing');
  const p=await plan(A.T,req);o.plan=p;
  ok(eq(p.match,{po_id:po.id,supplier_id:MILLS,entity_id:EA,invoice_number:req.invoice_number,invoice_date:'2026-01-10',currency:'XTS'}),'header: the order, its supplier and legal entity');
  const [l1,l2]=p.lines;
  // expected by hand: 100 kg x 55.5 = 5550; 40 bags of 25 kg = 1000 kg, 40 x 3000 = 120000; net 125550, tax 12.5, gross 125562.5
  ok(l1.line_no===1&&l1.qty==='100'&&l1.base_qty==='100'&&l1.base_uom_id===U.kg&&l1.uom_id===U.kg&&l1.amount==='5550'&&l1.item_id===I.flour,'flour: 100 kg, base 100 kg, amount 5550');
  ok(l2.line_no===2&&l2.qty==='40'&&l2.base_qty==='1000'&&l2.base_uom_id===U.kg&&l2.uom_id===U.bag&&l2.amount==='120000'&&l2.tax_amount==='12.5','sugar: 40 bags, base 1000 kg, amount 120000');
  ok(eq(p.totals,{net:'125550',tax:'12.5',gross:'125562.5'}),'totals: net 125550, tax 12.5, gross 125562.5');
  const a1=l1.allocations[0],a2=l2.allocations[0];
  ok(a1.receipt_line_id===r.lines[0]&&a1.receipt_id===r.id&&a1.base_qty==='100'&&a1.conversion_version_ref===null&&a1.business_id===BAKERY&&a1.site_id===MAIN.site&&a1.location_id===MAIN.loc&&a1.condition==='GOOD',
    'flour allocation: same unit (no conversion row), business and site from the receiving location');
  ok(a2.base_qty==='1000'&&a2.quantity==='40'&&a2.uom_id===U.bag&&a2.conversion_version_ref===CV.sugarBag&&a2.business_id===BAKERY,"sugar allocation: through sugar's own bag conversion row");
  ok(eq(l1.receipt_line_ids,[r.lines[0]])&&eq(l2.receipt_line_ids,[r.lines[1]]),'receipt_line_ids is the derived projection of the allocations');
  ok(/^[0-9a-f]{64}$/.test(p.payload_hash)&&p.payload_hash===(await admin`SELECT api._payload_hash(api._supplier_invoice_request(${admin.json(req)}::jsonb)) h`)[0].h,'the payload hash is the hash of the canonical request');
  ok(p.posting_facts.entity_base_currency==='XTS'&&p.posting_facts.fx_required===false&&p.posting_facts.tax_total==='12.5'&&p.posting_facts.identity_allocations===1,'posting facts: no FX, tax 12.5, one same-unit allocation');
  // the K-122 gap, shown: a same-unit allocation has no mdm.conversion row to name, and T-329 needs one
  const g=await why(()=>admin.begin(async tx=>{await store(A.T,p,tx);}));o.same_unit_store=g.out;
  ok(g.out.startsWith('23502:')&&g.out.includes('conversion_version_ref'),'a same-unit allocation cannot be stored: T-329 conversion_version_ref is NOT NULL (remaining gate, K-122)');
  ok(eq(await rows(),{m:0,l:0,a:0}),'the failed store left nothing');
});

// ---------------------------------------------------------------- PIM-06 partial delivery, partial invoices, two branches, several invoices
let PO6,R6a,R6b;
await test('PIM-06',async(o,ok)=>{
  o.evidence=SIM;
  PO6=await order({lines:[{item:I.flour,qty:'500',uom:U.kg,price:'60'}]});                     // 500 kg ordered, 350 kg delivered so far
  R6a=await receipt(PO6,{lines:[{qty:'200',uom:U.kg,loc:MAIN.loc}]});R6b=await receipt(PO6,{lines:[{qty:'150',uom:U.kg,loc:BRANCH.loc}]});
  const inv=(alloc,qty)=>invoice(PO6,[...new Set(alloc.map(a=>a[3]))],[{qty,price:'60',alloc:alloc.map(a=>a.slice(0,3))}]);
  const before=await rows();
  const m1=await match(A.T,inv([[R6a.lines[0],'120000',U.g,R6a]],'120'));o.first=m1.plan.totals;                  // invoice 1: 120 kg of the first delivery
  ok(m1.plan.totals.net==='7200'&&m1.plan.lines[0].allocations[0].base_qty==='120'&&m1.plan.lines[0].allocations[0].conversion_version_ref===CV.g,'invoice 1: 120 kg (sent as grams) = 7200');
  const tooMuch=await nw(()=>plan(A.T,inv([[R6a.lines[0],'80001',U.g,R6a]],'80.001')));o.one_gram_over=tooMuch.out;
  ok(tooMuch.out===R.over&&empty(tooMuch.changed),'one gram more than the 80 kg still unmatched: refused, nothing written');
  const m2=await match(A.T,inv([[R6a.lines[0],'80000',U.g,R6a],[R6b.lines[0],'150000',U.g,R6b]],'230'));o.second=m2.plan.totals;   // invoice 2: the rest of both deliveries
  const al=m2.plan.lines[0].allocations;
  ok(m2.plan.totals.net==='13800'&&m2.plan.lines[0].base_qty==='230','invoice 2: exactly the remaining 80 kg and the whole 150 kg = 13800');
  ok(eq(al.map(a=>a.site_id).sort(),[MAIN.site,BRANCH.site].sort())&&al.every(a=>a.business_id===BAKERY),'each allocation carries the branch that received the goods');
  for(const [rl,r,label] of [[R6a.lines[0],R6a,'the first'],[R6b.lines[0],R6b,'the second']]){
    const x=await nw(()=>plan(A.T,inv([[rl,'1',U.g,r]],'0.001')));ok(x.out===R.over&&empty(x.changed),label+' delivery is fully matched: one more gram refused');}
  o.rows=await rows();ok(eq(o.rows,{m:before.m+2,l:before.l+2,a:before.a+3}),'two matches, two lines, three allocations stored under every key and foreign key');
  const [sum]=await admin`SELECT sum(base_qty)::text q FROM pur.invoice_receipt_allocation WHERE receipt_line_id = ANY(${[R6a.lines[0],R6b.lines[0]]}::uuid[])`;
  ok(sum.q==='350.000000000000','matched in total: 350 kg, exactly what was received');
});

// ---------------------------------------------------------------- PIM-07 exact conversion
await test('PIM-07',async(o,ok)=>{
  o.evidence=SIM;
  // sacks: flour uses the generic row (50 kg), sugar its own (40 kg)
  const po=await order({lines:[{item:I.flour,qty:'10',uom:U.sack,price:'2750'},{item:I.sugar,qty:'10',uom:U.sack,price:'2400'}]});
  const r=await receipt(po,{lines:[{line:0,qty:'500',uom:U.kg},{line:1,qty:'400',uom:U.kg}]});
  const good=invoice(po,[r],[{line:0,qty:'10',price:'2750',alloc:[[r.lines[0],'500',U.kg]]},{line:1,qty:'10',price:'2400',alloc:[[r.lines[1],'400',U.kg]]}]);
  const p=await plan(A.T,good);o.sacks=p.lines.map(l=>l.base_qty);
  ok(eq(o.sacks,['500','400'])&&p.totals.net==='51500',"10 sacks of flour are 500 kg (generic row), 10 sacks of sugar are 400 kg (sugar's own row)");
  const generic=await why(()=>plan(A.T,invoice(po,[r],[{line:1,qty:'10',price:'2400',alloc:[[r.lines[1],'500',U.kg]]}])));
  o.generic_sack=generic.out;ok(generic.out===R.sum,"10 sacks of sugar are 400 kg, not the generic 500 kg: an allocation of 500 kg does not add up (the item's own row wins)");
  const po2=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),r2=await receipt(po2,{lines:[{qty:'10',uom:U.kg}]});
  const one=(q,u,qty='1')=>invoice(po2,[r2],[{qty,price:'60',alloc:[[r2.lines[0],q,u]]}]);
  const ine=await nw(()=>plan(A.T,one('1',U.tola)));o.inexact=ine.out;ok(ine.out===R.cinexact&&empty(ine.changed),'1 tola is one third of a kilogram: refused, never rounded');
  ok((await plan(A.T,one('3',U.tola))).lines[0].allocations[0].base_qty==='1','3 tola are exactly 1 kg: accepted');
  ok((await plan(A.T,one('0.000000003',U.tola,'0.000000001'))).lines[0].base_qty==='0.000000001','an exact result at the ninth place is kept');
  const mis=await nw(()=>plan(A.T,one('1',U.pc)));o.missing=mis.out;ok(mis.out===R.cmiss&&empty(mis.changed),'no conversion from pieces to kilograms: refused');
  const fore=await why(()=>plan(A.T,one('1',UB)));ok(fore.out===R.cmiss,"another tenant's unit has no conversion here: refused");
  // goods received before the conversion was in force
  const po3=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),r3=await receipt(po3,{at:new Date(Date.now()-86_400_000),lines:[{qty:'10',uom:U.kg}]});
  const early=await why(()=>plan(A.T,invoice(po3,[r3],[{qty:'1',price:'60',alloc:[[r3.lines[0],'1000',U.g]]}])));o.before_in_force=early.out;
  ok(early.out===R.cmiss,'a conversion that was not in force when the goods were received is not used');
  ok((await plan(A.T,invoice(po3,[r3],[{qty:'1',price:'60',alloc:[[r3.lines[0],'1',U.kg]]}]))).lines[0].base_qty==='1','the same receipt in its own unit needs no conversion');
  // the paint shop: tins of 4 litres, received and invoiced in different units
  const po4=await order({supplier:TRADERS,entity:EA2,lines:[{item:I.paint,qty:'25',uom:U.tin,price:'1800'}]}),r4=await receipt(po4,{lines:[{qty:'100',uom:U.ltr,loc:STORE.loc}]});
  const p4=await plan(A.T,invoice(po4,[r4],[{qty:'25',price:'1800',alloc:[[r4.lines[0],'25',U.tin]]}]));o.paint=p4.totals;
  ok(p4.lines[0].base_qty==='100'&&p4.totals.net==='45000'&&p4.lines[0].allocations[0].business_id===PAINT&&p4.match.entity_id===EA2,'25 tins are the 100 litres received: 45000, for the paint business of the second legal entity');
  // a conversion revised between two deliveries of one order line
  const po5=await order({lines:[{item:I.ghee,qty:'20',uom:U.sack,price:'9000'}]}),r5a=await receipt(po5,{lines:[{qty:'500',uom:U.kg}]});
  await conv(U.sack,U.kg,'45','1',I.ghee,3_600_000);                                              // ghee's own sack, in force in one hour
  const r5b=await receipt(po5,{at:new Date(Date.now()+7_200_000),lines:[{qty:'450',uom:U.kg}]});
  const rev=await nw(()=>plan(A.T,invoice(po5,[r5a,r5b],[{qty:'20',price:'9000',alloc:[[r5a.lines[0],'500',U.kg],[r5b.lines[0],'450',U.kg]]}])));o.revision=rev.out;
  ok(rev.out===R.rev&&empty(rev.changed),'one invoice line over two receipts under different conversion rows: HELD, nothing written');
  ok((await plan(A.T,invoice(po5,[r5a],[{qty:'10',price:'9000',alloc:[[r5a.lines[0],'500',U.kg]]}]))).lines[0].base_qty==='500'
    &&(await plan(A.T,invoice(po5,[r5b],[{qty:'10',price:'9000',alloc:[[r5b.lines[0],'450',U.kg]]}]))).lines[0].base_qty==='450','each delivery alone is measured by the row in force when it arrived (500 kg, then 450 kg)');
});

// ---------------------------------------------------------------- PIM-08 exact price and quantity (B04-EG-03)
await test('PIM-08',async(o,ok)=>{
  o.evidence=SIM;
  const po=await order({state:'RECEIVED',lines:[{item:I.flour,qty:'100',uom:U.kg,price:'55.5'}]}),r=await receipt(po,{lines:[{qty:'100',uom:U.kg}]});
  const inv=(price,qty='100',alloc='100')=>invoice(po,[r],[{qty,price,alloc:[[r.lines[0],alloc,U.kg]]}]);
  for(const pr of ['55.51','55.49','55.50000001','0','56']){const x=await nw(()=>plan(A.T,inv(pr)));o['price '+pr]=x.out;ok(x.out===R.price&&empty(x.changed),'unit price '+pr+' against the ordered 55.5: refused, nothing written');}
  const d=await why(()=>plan(A.T,inv('55.51')));ok(d.detail==='invoice_lines[1]','the refusal names the line');
  ok((await plan(A.T,inv('55.50'))).totals.net==='5550'&&(await plan(A.T,inv('55.50000000'))).totals.net==='5550','55.50 and 55.50000000 are the ordered price');
  for(const [qty,alloc,label] of [['100','99','allocations below the invoiced quantity'],['99','100','allocations above the invoiced quantity'],['100','99.999999999999','short by the twelfth place']]){
    const x=await nw(()=>plan(A.T,inv('55.5',qty,alloc)));ok(x.out===R.sum&&empty(x.changed),label+': refused');}
  const over=await nw(()=>plan(A.T,inv('55.5','101','101')));o.over=over.out;ok(over.out===R.over&&empty(over.changed),'101 kg invoiced against 100 kg received: refused');
  ok((await plan(A.T,inv('55.5','40','40'))).totals.net==='2220','a partial invoice of 40 kg: 2220');
});

// ---------------------------------------------------------------- PIM-09 the duplicate invoice key (T-327)
await test('PIM-09',async(o,ok)=>{
  o.evidence=SIM;
  const mk=async(supplier,entity,loc)=>{const po=await order({supplier,entity,lines:[{item:I.flour,qty:'50',uom:U.kg,price:'60'}]});return {po,r:await receipt(po,{lines:[{qty:'50',uom:U.kg,loc}]})};};
  const a=await mk(MILLS,EA,MAIN.loc),a2=await mk(MILLS,EA,SHOP.loc),t=await mk(TRADERS,EA,SHOP.loc),e2=await mk(MILLS,EA2,STORE.loc);
  const inv=(x,number,g='1000')=>invoice(x.po,[x.r],[{qty:String(Number(g)/1000),price:'60',alloc:[[x.r.lines[0],g,U.g]]}],{invoice_number:number});
  await match(A.T,inv(a,'INV-DUP-9'));
  const again=await nw(()=>plan(A.T,inv(a,'INV-DUP-9','2000')));o.same_order=again.out;ok(again.out===R.dup&&empty(again.changed),'the same supplier invoice number again on the same order: 23505, nothing written');
  const other=await nw(()=>plan(A.T,inv(a2,'INV-DUP-9')));o.other_order=other.out;ok(other.out===R.dup&&empty(other.changed),'the same number on another order of that supplier and entity (the sweet shop): 23505');
  ok((await plan(A.T,inv(t,'INV-DUP-9'))).match.supplier_id===TRADERS,"another supplier's invoice with the same number is another invoice");
  ok((await plan(A.T,inv(e2,'INV-DUP-9'))).match.entity_id===EA2,'the same supplier invoicing another legal entity with the same number is another invoice');
  ok((await plan(A.T,inv(a,'INV-DUP-10'))).match.invoice_number==='INV-DUP-10','one supplier, a second invoice with its own number');
  // the Master key is the exact string: these are different invoices today (an open contract point, listed in the card)
  o.exact_key={lower:(await why(()=>plan(A.T,inv(a,'inv-dup-9')))).out,spaced:(await why(()=>plan(A.T,inv(a,'INV-DUP-9 ')))).out};
  ok(o.exact_key.lower==='OK'&&o.exact_key.spaced==='OK','the key compares the invoice number exactly as written (T-327)');
});

// ---------------------------------------------------------------- PIM-10 references and scope
await test('PIM-10',async(o,ok)=>{
  o.evidence=SIM;
  const po=await order({lines:[{item:I.flour,qty:'100',uom:U.kg,price:'60'},{item:I.sugar,qty:'100',uom:U.kg,price:'90'}]});
  const r=await receipt(po,{lines:[{line:0,qty:'60',uom:U.kg},{line:1,qty:'60',uom:U.kg}]}),r2=await receipt(po,{lines:[{line:0,qty:'40',uom:U.kg}]});
  const other=await order({lines:[{item:I.flour,qty:'100',uom:U.kg,price:'60'}]}),ro=await receipt(other,{lines:[{qty:'10',uom:U.kg}]});
  const good=()=>invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10',U.kg]]}]);
  const deny=async(label,req,want,detail)=>{const x=await nw(()=>plan(A.T,req)),d=detail===undefined?null:await why(()=>plan(A.T,req));o[label]=x.out;
    ok(x.out===want&&empty(x.changed)&&(d===null||d.detail===detail),label+': '+want+', nothing written (got '+x.out+(d?' / '+d.detail:'')+')');};
  ok((await plan(A.T,good())).totals.net==='600','the reference request is good');
  await deny('unknown order',{...good(),po_id:uuid()},R.po);
  await deny("another supplier's name on the order",{...good(),supplier_id:TRADERS},R.supplier);
  await deny('an unknown supplier',{...good(),supplier_id:uuid()},R.supplier);
  for(const st of ['REQUESTED','ORDERED','CLOSED','HELD']){const p2=await order({state:st,lines:[{item:I.flour,qty:'1',uom:U.kg,price:'60'}]});
    await deny('order state '+st,invoice(p2,[],[{qty:'1',price:'60',alloc:[[uuid(),'1',U.kg]]}]),R.state);}
  await deny('invoice in another currency than the order',{...good(),currency:'XTT'},R.currency);
  await deny('unknown receipt',{...good(),receipt_ids:[r.id,uuid()]},R.receipt);
  await deny('a receipt of another order',{...good(),receipt_ids:[r.id,ro.id]},R.receipt,ro.id);
  const rd=await receipt(po,{state:'DISPUTED',lines:[{line:0,qty:'5',uom:U.kg}]});
  await deny('a receipt that is not RECORDED',invoice(po,[rd],[{line:0,qty:'5',price:'60',alloc:[[rd.lines[0],'5',U.kg]]}]),R.rstate,rd.id);
  await deny('an order line of another order',invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10',U.kg]]}],{invoice_lines:[{...good().invoice_lines[0],po_line_id:other.lines[0]}]}),R.line,'invoice_lines[1]');
  await deny('an unknown order line',{...good(),invoice_lines:[{...good().invoice_lines[0],po_line_id:uuid()}]},R.line);
  await deny('an unknown receipt line',invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[uuid(),'10',U.kg]]}]),R.rline);
  await deny('a line of a receipt that is not listed',invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r2.lines[0],'10',U.kg]]}]),R.rline,'invoice_lines[1] receipt_line '+r2.lines[0]);
  await deny('a receipt line of another order',invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[ro.lines[0],'10',U.kg]]}]),R.rline);
  await deny('a receipt line of another order line',invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r.lines[1],'10',U.kg]]}]),R.rmis,'invoice_lines[1] receipt_line '+r.lines[1]);
  await deny('a listed receipt that no allocation uses',invoice(po,[r,r2],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10',U.kg]]}]),R.unused,r2.id);
  // the receiving business must belong to the order's legal entity when the goods arrived
  const rl=await receipt(po,{lines:[{line:0,qty:'5',uom:U.kg,loc:LATER.loc}]});
  await deny('received at a business that joins the legal entity only next month',invoice(po,[rl],[{line:0,qty:'5',price:'60',alloc:[[rl.lines[0],'5',U.kg]]}]),R.scope,'invoice_lines[1] receipt_line '+rl.lines[0]);
  const rx=await receipt(po,{lines:[{line:0,qty:'5',uom:U.kg,loc:STORE.loc}]});
  await deny('received at a business of another legal entity',invoice(po,[rx],[{line:0,qty:'5',price:'60',alloc:[[rx.lines[0],'5',U.kg]]}]),R.scope);
  // the fixed order of refusals: the earlier kind wins whatever else is wrong
  const multi={...good(),supplier_id:TRADERS,currency:'XTT',receipt_ids:[uuid()],invoice_lines:[{...good().invoice_lines[0],unit_price:'1'}]};
  await deny('several faults: supplier first',multi,R.supplier);
  await deny('several faults: then currency',{...multi,supplier_id:MILLS},R.currency);
  await deny('several faults: then the receipt',{...multi,supplier_id:MILLS,currency:'XTS'},R.receipt);
  await deny('several faults: then the price',{...multi,supplier_id:MILLS,currency:'XTS',receipt_ids:[r.id]},R.price);
  const two=invoice(po,[r],[{line:0,qty:'10',price:'61',alloc:[[r.lines[0],'10',U.kg]]},{line:1,qty:'10',price:'90',alloc:[[r.lines[1],'10',U.kg]]}]);
  two.invoice_lines[1].po_line_id=uuid();
  await deny('an unknown order line on line 2 before a price fault on line 1',two,R.line,'invoice_lines[2]');
  // one receipt line shared by two invoice lines of the same order line is added up
  const split=invoice(po,[r2],[{line:0,qty:'25',price:'60',alloc:[[r2.lines[0],'25',U.kg]]},{line:0,qty:'16',price:'60',alloc:[[r2.lines[0],'16',U.kg]]}]);
  await deny('two lines taking 25 kg and 16 kg of a 40 kg receipt line',split,R.over,r2.lines[0]);
  split.invoice_lines[1].qty='15';split.invoice_lines[1].receipt_allocations[0].quantity='15';
  ok((await plan(A.T,split)).totals.net==='2400','25 kg and 15 kg of the 40 kg receipt line: accepted, 2400');
});

// ---------------------------------------------------------------- PIM-11 held branches and posting facts
await test('PIM-11',async(o,ok)=>{
  o.evidence=SIM;
  const svc=await order({lines:[{item:null,description:'Synthetic delivery charge',qty:'1',uom:U.pc,price:'500'}]}),rs=await receipt(svc,{lines:[{qty:'1',uom:U.pc}]});
  const b=await nw(()=>plan(A.T,invoice(svc,[rs],[{qty:'1',price:'500',alloc:[[rs.lines[0],'1',U.pc]]}])));o.no_item=b.out;
  ok(b.out===R.base&&empty(b.changed),'an order line without an item: 55000 HELD with its re-entry, nothing written');
  const po=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'0.333'}]}),r=await receipt(po,{lines:[{qty:'10',uom:U.kg}]});
  const nine=await nw(()=>plan(A.T,invoice(po,[r],[{qty:'0.333333333',price:'0.333',alloc:[[r.lines[0],'0.333333333',U.kg]]}])));o.rounding=nine.out;
  ok(nine.out===R.round&&empty(nine.changed),'0.333333333 kg at 0.333 is 0.110999999889: not exact at 8 places, 55000 HELD (K-141), nothing written');
  ok((await plan(A.T,invoice(po,[r],[{qty:'0.5',price:'0.333',alloc:[[r.lines[0],'0.5',U.kg]]}]))).totals.net==='0.1665','0.5 kg at 0.333 is 0.1665: exact, accepted');
  // posting facts (facts, not decisions)
  const fx=await order({currency:'XTT',lines:[{item:I.flour,qty:'10',uom:U.kg,price:'2'}]}),rf=await receipt(fx,{lines:[{qty:'10',uom:U.kg}]});
  const pf=await plan(A.T,invoice(fx,[rf],[{qty:'10',price:'2',tax:'1.5',alloc:[[rf.lines[0],'10000',U.g]]}]));o.fx=pf.posting_facts;
  ok(pf.posting_facts.fx_required===true&&pf.posting_facts.entity_base_currency==='XTS'&&pf.match.currency==='XTT','an order in another currency than the entity base: fx_required');
  ok(pf.posting_facts.tax_total==='1.5'&&pf.totals.gross==='21.5'&&pf.posting_facts.identity_allocations===0,'tax carried as a fact; no same-unit allocation');
  ok(pf.posting_facts.period_at_invoice_date===null,'no fiscal period covers the invoice date: reported, not decided');
  const pid=(await admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA}::uuid,'2026-01-01'::date,'2026-01-31'::date) AS id`)[0].id;
  const pp=await plan(A.T,invoice(fx,[rf],[{qty:'10',price:'2',alloc:[[rf.lines[0],'10000',U.g]]}]));
  ok(eq(pp.posting_facts.period_at_invoice_date,{id:pid,state:'OPEN'}),'the OPEN fiscal period of the invoice date is reported');
  ok((await plan(A.T,invoice(fx,[rf],[{qty:'10',price:'2',alloc:[[rf.lines[0],'10000',U.g]]}],{invoice_date:'2026-02-01'}))).posting_facts.period_at_invoice_date===null,'a date outside it: none');
});

// ---------------------------------------------------------------- PIM-12 tenant isolation, synthetic never promoted
await test('PIM-12',async(o,ok)=>{
  o.evidence=SIM;
  const pa=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),ra=await receipt(pa,{lines:[{qty:'10',uom:U.kg}]});
  const pb=await order({X:B,supplier:SUPB,entity:EB,lines:[{item:IB,qty:'10',uom:UB,price:'60'}]}),rb=await receipt(pb,{lines:[{qty:'10',uom:UB,loc:OTHER.loc}]});
  const reqA=invoice(pa,[ra],[{qty:'10',price:'60',alloc:[[ra.lines[0],'10',U.kg]]}]),reqB=invoice(pb,[rb],[{qty:'10',price:'60',alloc:[[rb.lines[0],'10',UB]]}]);
  ok((await plan(B.T,reqB)).match.entity_id===EB,"tenant B plans its own order");
  const x=await nw(()=>plan(A.T,reqB));o.foreign_order=x.out;ok(x.out===R.po&&empty(x.changed),"tenant B's order is unknown in tenant A");
  const y=await nw(()=>plan(B.T,reqA));ok(y.out===R.po&&empty(y.changed),"tenant A's order is unknown in tenant B");
  ok((await why(()=>plan(A.T,{...reqA,receipt_ids:[rb.id]}))).out===R.receipt,"tenant B's receipt is unknown in tenant A");
  ok((await why(()=>plan(A.T,invoice(pa,[ra],[{qty:'10',price:'60',alloc:[[rb.lines[0],'10',U.kg]]}])))).out===R.rline,"tenant B's receipt line is unknown in tenant A");
  ok((await why(()=>plan(A.T,{...reqA,invoice_lines:[{...reqA.invoice_lines[0],po_line_id:pb.lines[0]}]}))).out===R.line,"tenant B's order line is unknown in tenant A");
  const RT=uuid();await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${RT},1,now(),now(),'Synthetic reserved',${H.PLAN},'RESERVED',${'setup-b04pim-r-'+RT.slice(0,6)},${P.maker},${'3'.repeat(64)})`;
  ok((await why(()=>plan(RT,reqA))).out==='55000:HELD: tenant unknown or not ACTIVE'&&(await why(()=>plan(uuid(),reqA))).out==='55000:HELD: tenant unknown or not ACTIVE','a tenant that is not ACTIVE or unknown: 55000');
  // the caller's tenant context is restored
  o.ctx=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;await plan(A.T,reqA,tx);return (await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;});
  ok(o.ctx===B.T,"the caller's tenant context is restored after the plan");
  // marker death (the 061 U-06 / b04-s1 F-10 precedent)
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
    const d=await nw(()=>plan(A.T,reqA));o.dead_plan=d.out;ok(d.out===R.unarmed&&empty(d.changed),'dead marker: 55000, nothing written');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  ok((await plan(A.T,reqA)).totals.net==='600','marker live again: planned again');
  // a copied or restored database: the marker attested for another database (simulated, rolled back)
  try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;
    o.copied=await refusal(()=>tx.savepoint(s=>plan(A.T,reqA,s)));throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
  ok(o.copied===R.unarmed,'a copied database: 55000');
});

// ---------------------------------------------------------------- PIM-13 concurrency
await test('PIM-13',async(o,ok)=>{
  o.evidence=SIM;
  const s1=session(),s2=session();
  try{
    const mk=async(qty='10')=>{const po=await order({lines:[{item:I.flour,qty,uom:U.kg,price:'60'}]});return {po,r:await receipt(po,{lines:[{qty,uom:U.kg}]})};};
    const inv=(x,g,number)=>invoice(x.po,[x.r],[{qty:String(Number(g)/1000),price:'60',alloc:[[x.r.lines[0],g,U.g]]}],number?{invoice_number:number}:{});
    const waiting=async()=>(await admin`SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory'`)[0].n;
    // (a) one invoice sent twice at the same moment (a retry after a lost answer racing the first attempt)
    const a=await mk(),reqA=inv(a,'6000');let second,release;const gate=new Promise(r=>{release=r;});
    const first=s1.begin(async tx=>{const p=await plan(A.T,reqA,tx);await gate;return store(A.T,p,tx);});
    await sleep(150);second=why(()=>s2.begin(async tx=>store(A.T,await plan(A.T,reqA,tx),tx)));
    await sleep(400);o.dup_waiting=await waiting();ok(o.dup_waiting===1,'the second copy waits for the first (order lock)');
    release();await first;const d=await second;o.dup_second=d.out;ok(d.out===R.dup,'after the first is stored the second copy is a duplicate: 23505');
    ok((await admin`SELECT count(*)::int n FROM pur.invoice_match WHERE invoice_number=${reqA.invoice_number}`)[0].n===1,'exactly one match stored');
    // (b) two different invoices racing for the same remaining 4 kg
    let rel2;const gate2=new Promise(r=>{rel2=r;});const x=inv(a,'4000'),y=inv(a,'4000');
    const fx=s1.begin(async tx=>{const p=await plan(A.T,x,tx);await gate2;return store(A.T,p,tx);});
    await sleep(150);const fy=why(()=>s2.begin(async tx=>store(A.T,await plan(A.T,y,tx),tx)));
    await sleep(400);ok(await waiting()===1,'the second invoice waits for the first');
    rel2();await fx;const ry=await fy;o.race_second=ry.out;ok(ry.out===R.over,'the 4 kg were taken by the first: the second is refused');
    const [t]=await admin`SELECT sum(base_qty)::text q FROM pur.invoice_receipt_allocation WHERE receipt_line_id=${a.r.lines[0]}`;ok(t.q==='10.000000000000','10 kg received, 10 kg matched, never more');
    // (c) invoices of different orders do not wait for each other
    const b=await mk(),c=await mk();let rel3;const gate3=new Promise(r=>{rel3=r;});
    const fb=s1.begin(async tx=>{const p=await plan(A.T,inv(b,'1000'),tx);await gate3;return p.totals.net;});
    await sleep(150);const t0=Date.now();const pc=await s2.begin(tx=>plan(A.T,inv(c,'1000'),tx));o.independent_ms=Date.now()-t0;
    ok(pc.totals.net==='60'&&await waiting()===0,'another order is planned at once while the first transaction is still open');
    rel3();ok(await fb==='60','the first finishes on its own');
    // (d) the same invoice number on two orders at the same moment: serialized by the invoice key lock
    const e=await mk(),f=await mk();let rel4;const gate4=new Promise(r=>{rel4=r;});
    const fe=s1.begin(async tx=>{const p=await plan(A.T,inv(e,'1000','INV-RACE-13'),tx);await gate4;return store(A.T,p,tx);});
    await sleep(150);const ff=why(()=>s2.begin(async tx=>store(A.T,await plan(A.T,inv(f,'1000','INV-RACE-13'),tx),tx)));
    await sleep(400);ok(await waiting()===1,'the same invoice number on another order waits (invoice key lock)');
    rel4();await fe;const rf=await ff;o.key_race=rf.out;ok(rf.out===R.dup,'and is then a duplicate: 23505');
  }finally{await s1.end();await s2.end();}
});

// ---------------------------------------------------------------- PIM-14 retry, rollback, isolation level
await test('PIM-14',async(o,ok)=>{
  o.evidence=SIM;
  const po=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'},{item:I.sugar,qty:'4',uom:U.bag,price:'3000'}]});
  const r=await receipt(po,{lines:[{line:0,qty:'10',uom:U.kg},{line:1,qty:'4',uom:U.bag}]});
  const req=invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10000',U.g]]},{line:1,qty:'4',price:'3000',alloc:[[r.lines[1],'4',U.bag]]}]);
  const p1=await plan(A.T,req),p2=await plan(A.T,req);o.hash=p1.payload_hash;
  ok(eq(p1,p2),'a retry after a lost answer: the same plan, byte for byte');
  const spelled={...req,po_id:req.po_id.toUpperCase(),invoice_lines:req.invoice_lines.map(l=>({...l,qty:l.qty+'.000',unit_price:l.unit_price+'.00'}))};
  const p3=await plan(A.T,spelled);ok(eq(p1,p3),'the same request in another spelling: the same plan and the same payload hash');
  const other=await plan(A.T,invoice(po,[r],[{line:0,qty:'9',price:'60',alloc:[[r.lines[0],'9000',U.g]]}],{invoice_number:req.invoice_number}));
  ok(other.payload_hash!==p1.payload_hash,'a changed payload under the same invoice number has another hash (a writer answers it with a conflict)');
  // a failure after the rows were written
  const before=await census();
  const boom=await why(()=>admin.begin(async tx=>{const p=await plan(A.T,req,tx);await store(A.T,p,tx);
    o.inside=(await tx`SELECT count(*)::int n FROM pur.invoice_receipt_allocation WHERE receipt_line_id = ANY(${r.lines}::uuid[])`)[0].n;throw new Error('synthetic failure after the write');}));
  o.failure=boom.out;o.after_failure=delta(before,await census());
  ok(o.inside===2&&boom.out==='synthetic failure after the write'&&empty(o.after_failure),'a failure after the match rows were written: the transaction leaves nothing');
  ok(eq(await plan(A.T,req),p1),'and the same match can be planned again, unchanged');
  // a failure in the middle of the rows (the second allocation cannot be stored)
  const mid=await why(()=>admin.begin(async tx=>{const p=await plan(A.T,req,tx);p.lines[1].allocations[0].base_uom_id=uuid();await store(A.T,p,tx);}));
  o.mid_failure=mid.out;ok(mid.out.startsWith('23503:')&&empty(delta(before,await census())),'a foreign-key failure on the last row: nothing of the earlier rows survives');
  // stored once; the same invoice afterwards is a duplicate for the matcher (replaying the original answer is the writer's part, PIM-15)
  const m=await match(A.T,req);ok(Boolean(m.id)&&(await why(()=>plan(A.T,req))).out===R.dup,'once stored, the same invoice is a duplicate');
  const rr=await why(()=>admin.begin('isolation level repeatable read',tx=>plan(A.T,invoice(po,[r],[{line:0,qty:'1',price:'60',alloc:[[r.lines[0],'1000',U.g]]}]),tx)));
  o.repeatable_read=rr.out;ok(rr.out.startsWith('C1E03:'),'REPEATABLE READ is refused before anything is read');
});

// ======================================================================== what needs the admitted writer
notRun('PIM-15','the public command MatchSupplierInvoice is HELD (091) and stays HELD here: no order or receipt producer is admitted, FIN_JOURNAL is not opened on 058, no account roles, typed basis or AP open item producer exist. These H-21.5 items need the admitted writer and are not proven by this suite.',[
  'authorization before field refusal, wrong scope and no grant (K-1 MatchSupplierInvoice HELD at 073; promotion through iam._promote_grantable_action with its K-5 work class)',
  'one committed command: occurrence, command receipt, audit row and the T-327 / T-328 / T-329 rows once (the pur.* CHECK (false) holds lifted for a producer-guarded writer; S7.json built entry)',
  'idempotent command replay: the same key returns the original receipt, a changed payload is 23505, concurrent contenders serialize (needs the command receipt)',
  'AP recognition once through the private api._post_native_journal with business and site on every line (needs FIN_JOURNAL opened on 058 with its K-3 handover, an approved account-role map for GRNI / payable / input tax / price variance, the definer balance checker of EJ-13 / #379, and the fin.open_item producer)',
  'closed period refused at posting and reversal by link only (inherit from the 113 engine once the writer posts)',
  'a real order and receipt: W1 #177 AuthorizePurchase (MASTER_CONTRACT_GAP) or the proposed direct purchase K-138, and the supplier receipt producer C-025 RecordReceiptEvidence (EVIDENCE_PRODUCER_HELD) or E4 #172',
  'T-329 conversion_version_ref for a same-unit allocation (K-122 makes it a NOT NULL foreign key to mdm.conversion, which has no identity row): shown in PIM-05',
]);

await finish('b04_pim_postgres');
