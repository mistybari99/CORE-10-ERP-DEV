// B04 card W2 (#178, lane L2): the non-posting core of C-026 MatchSupplierInvoice, receipt key b04_pim_postgres.
// Sources: Center BP_Command_Fields C-026 (request_schema, guard, pre_state, idempotency), BP_Tables T-327 / T-328 / T-329, governance/B04.json
// B04-EG-03 ("exact match by default (tolerance is a setting with no default value)", "mismatch refused, nothing posted"), H-20.3, H-21.2(a),
// H-21.5, MC07 M-556 revision 3 addendum. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain.
//
// TWO KINDS OF EVIDENCE, kept apart (observed.evidence on every case):
//   SHIPPED_SCHEMA        the database exactly as the migrations leave it. Orders and receipts are held, so no order, receipt or match can exist.
//   SIMULATED_ADMISSION   acceptance:false. After PIM-04 this suite drops, in THIS throwaway database only, the physical CHECK (false) of the
//                         four order and receipt tables and inserts synthetic orders and receipts as the owner, because their producers
//                         (AuthorizePurchase, RecordReceiptEvidence) are HELD. A test helper then stores a plan's rows: since 118 opened the
//                         three match tables for its posting writer only, the helper passes the producer guard as the definer with the
//                         writer flag. It is a helper of this suite, not the writer; the writer is proven in tests/b04-pur-invoice-post-postgres.mjs.
//                         Nothing here admits anything: no migration, grant, policy or K-1 row changes.
//                         Unlike T-05 / F-08 / P-05 (one rolled-back transaction) the lift is committed, because the two-session cases
//                         of PIM-13 need committed rows; the database is the throwaway one the runner drops. The pinned case map
//                         carries status only (as for T-05, F-08, P-05); the label is in every case and again in PIM-15's observed block.
//
//   PIM-01  structure and authority: the four functions private (c10_definer only, pinned search_path, no app / reader / PUBLIC EXECUTE), no K-1 /
//           K-5 row; MatchSupplierInvoice still K-1 HELD at '073' with the 091 stub byte for byte; the holds of orders and receipts in place;
//           since 118 the three match tables are opened for one function, api._post_supplier_invoice_match, and for nothing else.
//   PIM-02  unarmed database: a malformed request is 23514 first; a well-formed one is 55000 INVOICE_MATCH_NOT_ADMITTED; more than 10000
//           receipt allocations is 55000 INVOICE_SIZE_HELD before anything else; nothing written.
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
//   PIM-07  exact conversion, at each of the three units (allocation, receipt line, order line): the item's own row before the generic one, the
//           newest in force when the goods were received; inexact, missing and inverse-only conversions refused; a conversion that
//           changed between two receipts of one line is HELD.
//   PIM-07b the first review round's cases: exact (never rounded) above 2x10^8 and 2x10^16 base units; only rows stamped at or before the
//           instant the receipt was recorded; a conversion published after a stored match cannot enlarge a receipt.
//   PIM-07c the second review round's cases for the lookup: only a row into the item's base unit; the item's own row although the generic
//           one is newer; the publication bound at the allocation unit; exactness at the order unit; the storage range at the receipt
//           and order units, just below it and exactly at it (10^26) at each unit; a row stamped at the receipt's own instant; missing
//           before inexact in document order.
//   PIM-08  exact price and quantity (B04-EG-03): any price difference refused, another decimal spelling of the same price accepted;
//           allocations above or below the invoiced quantity refused; more than received refused. K-144 (3): never above what was ordered,
//           earlier bills included; the bills of an order never above its approved limit, tax included; the order of the mismatches.
//   PIM-09  one bill of a supplier once (K-151): on any order and any legal entity, in any letter case, outer or repeated spaces, full-width
//           letters; a number equal but for dashes, slashes, dots or spaces is planned and the bill it resembles is named; another supplier's number is another invoice; a HELD invoice does not hold its number.
//   PIM-10  references and scope: unknown or foreign order, supplier, order state, currency, receipt, receipt state, order line, receipt line,
//           unlisted and unused receipts, a condition other than ACCEPTED (K-149 (4)), a receiving business outside the order's legal entity; the first fault in the fixed order wins.
//   PIM-11  held branches and posting facts: an order line without an item and an amount not exact at 8 places are 55000 HELD; the plan
//           reports foreign currency, tax, same-unit allocations and the fiscal period of the invoice date as facts, deciding nothing.
//   PIM-12  tenant isolation and synthetic never promoted: another tenant's order, receipt and lines are unknown; a tenant not ACTIVE and a
//           dead marker are 55000; the caller's tenant context is restored.
//   PIM-13  concurrency: two simultaneous copies of one invoice serialize and the second is a duplicate; two invoices racing for the same
//           remaining quantity serialize and one is refused; invoices of different orders do not wait for each other.
//   PIM-14  retry, rollback and isolation level: the same request gives the same plan and hash again (also in another spelling) until it is
//           stored; a failure after the TEST HELPER wrote the rows leaves nothing and the match can be planned again (the plan itself writes
//           nothing; the writer's own rollback is PIP-10 of the posting suite); REPEATABLE READ is refused.
//   PIM-15  NOT_RUN with re-entry: what needs the public command (authority, receipt and audit, command replay) or another card.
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
  sum:'23514:supplier_invoice_allocation_mismatch',cond:'23514:supplier_invoice_receipt_condition',ordered:'23514:supplier_invoice_over_ordered',limit:'23514:supplier_invoice_over_limit',over:'23514:supplier_invoice_over_allocated',basis:'23514:supplier_invoice_allocation_basis_conflict',
  amount:'23514:supplier_invoice_amount_out_of_range',
  size:'55000:HELD: INVOICE_SIZE_HELD: an invoice of more than 10000 receipt allocations is not planned by this core (the C-026 request_schema admits 1000 lines of 1000 allocations); re-entry a control ruling on the size the command must support and a plan built for it',
  base:'55000:HELD: INVOICE_BASE_UNIT_HELD: an order line without an item has no certified base unit to normalize its receipt allocations in (C-026 E8); re-entry a Master rule for the base unit of a non-item purchase line',
  rev:'55000:HELD: INVOICE_CONVERSION_REVISION_HELD: the conversion of the order unit changed between two receipts of one invoice line and no approved rule says which one measures the invoiced quantity (C-026 E8); re-entry a Master rule for an invoice line across conversion revisions',
  round:'55000:HELD: INVOICE_ROUNDING_HELD: an invoice line whose quantity times unit price is not exact at 8 places needs the undecided rounding rule (K-141); re-entry the approved rounding rule and its account',
};
const W2=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line','pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation'];
// since 118 (the posting writer): the three match tables are opened for api._post_supplier_invoice_match only; orders and receipts stay held
const HELD4=W2.slice(0,4),OPEN3=W2.slice(4);
// orders and receipts are opened by the goods receipt stack (E4) for its own two commands; this suite runs before and after it, and still writes its
// order and receipt fixtures directly: with triggers off (the producer guard), every constraint of the tables stays in force
const E4=(await admin`SELECT to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NOT NULL x`)[0].x;
const PUB=(await admin`SELECT state='SUPPORTED' x FROM iam.grantable_action WHERE action_key='MatchSupplierInvoice'`)[0].x;   // the public command (C-026) is admitted by its own migration and has its own suite
const direct=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;return f(tx);});
const receiptLine=(tx,row)=>tx`INSERT INTO pur.receipt_line ${tx(E4?row:(({base_qty,...r})=>r)(row))}`;
const canon=(req,tx=admin)=>tx`SELECT api._supplier_invoice_request(${tx.json(req)}::jsonb) AS r`.then(r=>r[0].r);
const plan=(T,req,tx=admin)=>tx`SELECT api._plan_supplier_invoice_match(${T}::uuid,${tx.json(req)}::jsonb) AS r`.then(r=>r[0].r);
// a refusal with its DETAIL (the first offending path)
const why=async f=>{try{return {out:'OK',value:await f()};}catch(e){return {out:e?.code?`${e.code}:${e.message}`:String(e?.message??e),detail:e?.detail??null};}};
// poll a condition for a bounded time (no fixed sleeps in the two-session cases)
const until=async(f,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(25);}return false;};

// ======================================================================== structure (no marker needed)
await test('PIM-01',async(o,ok)=>{
  o.evidence=SHIPPED;
  o.fns=await admin`SELECT p.proname n, p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('_plan_supplier_invoice_match','_supplier_invoice_request','_base_conversion_at','_invoice_number_key','_invoice_number_loose_key') ORDER BY 1`;
  const byName=n=>o.fns.find(f=>f.n===n),cv=byName('_base_conversion_at'),pl=byName('_plan_supplier_invoice_match'),rq=byName('_supplier_invoice_request');
  ok(o.fns.length===5&&o.fns.every(f=>f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub&&f.definer),
    'the five functions: definer-owned, pinned search_path, no app, reader or PUBLIC EXECUTE');
  ok(pl?.def&&pl.vol==='v','the plan is SECURITY DEFINER and VOLATILE (it takes transaction locks)');
  ok(rq&&!rq.def&&rq.vol==='i','the wire contract is SECURITY INVOKER and IMMUTABLE (it reads nothing)');
  ok(['_invoice_number_key','_invoice_number_loose_key'].every(n=>byName(n)&&!byName(n).def&&byName(n).vol==='i'),'both invoice number keys are SECURITY INVOKER and IMMUTABLE (118 indexes them)');
  ok(cv&&!cv.def&&cv.vol==='s','the conversion lookup is SECURITY INVOKER and STABLE (it runs as the plan)');
  o.lookup_rows=(await admin`SELECT prorows r FROM pg_proc WHERE oid='api._base_conversion_at(uuid,uuid,uuid,uuid,timestamptz,timestamptz)'::regprocedure`)[0].r;
  ok(o.lookup_rows===1,'the conversion lookup is declared ROWS 1 (a default estimate of 1000 rows makes the planner start JIT compilation for every match)');
  // the isolation layer the plan relies on: forced row security with the definer's tenant policy on what it reads
  o.rls=Object.fromEntries((await admin`SELECT c.oid::regclass::text t, c.relrowsecurity AND c.relforcerowsecurity f,
      (SELECT pg_get_expr(q.polqual,q.polrelid) FROM pg_policy q WHERE q.polrelid=c.oid AND q.polname='c10_definer_select') u
    FROM pg_class c WHERE c.oid = ANY(${[...W2,'mdm.conversion','mdm.item','org.location','fin.fiscal_period']}::regclass[])`).map(r=>[r.t,r.f?r.u:'NOT FORCED']));
  ok([...(E4?[]:HELD4),'mdm.conversion','mdm.item','org.location'].every(t=>o.rls[t]==='(tenant_id = aud.rls_tenant())')
    &&[...(E4?HELD4:[]),...OPEN3].every(t=>o.rls[t]==='((tenant_id = aud.rls_tenant()) AND (( SELECT sas.live_synthetic_marker() AS live_synthetic_marker) IS NOT NULL))')
    &&o.rls['fin.fiscal_period']==='((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = ( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)))',
    'forced row security with the definer tenant policy on the tenant tables the plan reads; the three match tables (118) and fiscal periods are bound to the live marker too');
  o.k1_new=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler LIKE '%supplier_invoice%' AND handler<>'match_supplier_invoice'`)[0].n;
  ok(o.k1_new===0,'no K-1 row: the core is not a command');
  [o.k1]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key='MatchSupplierInvoice'`;
  ok(o.k1.subject_kind==='MONETARY'&&o.k1.handler==='match_supplier_invoice'&&!o.k1.first_owner_default&&(PUB||(o.k1.state==='HELD'&&o.k1.handler_migration==='073')),'MatchSupplierInvoice: K-1 MONETARY, HELD at 073 or admitted by its own migration');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='MatchSupplierInvoice'`)[0].n;ok(o.k5===(PUB?1:0),'no K-5 row before the command is admitted');
  o.stub=(await admin`SELECT md5(prosrc) m FROM pg_proc WHERE oid='api.match_supplier_invoice(text,uuid,jsonb,text)'::regprocedure`)[0].m;
  ok(PUB||o.stub==='e8b673d78d356cb85feefadeada80eba','api.match_supplier_invoice is the 091 HELD stub, byte for byte, until its own migration');
  o.unheld=(await admin`SELECT c.oid::regclass::text t FROM pg_class c WHERE c.relnamespace='pur'::regnamespace AND c.relkind='r'
      AND NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.conname LIKE '%\_unadmitted')`).map(r=>r.t).sort();
  ok(eq(o.unheld,[...(E4?HELD4:[]),...OPEN3,...(await admin`SELECT to_regclass('pur.invoice_match_resolution') t`)[0].t?['pur.invoice_match_resolution']:[],...(await admin`SELECT to_regclass('pur.direct_note_withdrawal') t`)[0].t?['pur.direct_note_withdrawal']:[],...(await admin`SELECT to_regprocedure('api._supplier_return_plan(uuid,jsonb,timestamptz)') p`)[0].p?['pur.supplier_return','pur.supplier_return_line']:[],...(await admin`SELECT to_regprocedure('api._supplier_credit_plan(uuid,jsonb)') p`)[0].p?['pur.supplier_credit_line','pur.supplier_credit_note']:[],...(await admin`SELECT to_regprocedure('api._supplier_credit_reversal_plan(uuid,jsonb)') p`)[0].p?['pur.supplier_credit_reversal']:[],'pur.manual_demand','pur.purchase_request','pur.purchase_request_line'].sort()),'without a physical hold: the three 103 tables and, since 118, the three match tables, since 263 the return to a supplier and since 264 its credit note; every other pur.* table keeps its CHECK (false)');
  o.holds=(await admin`SELECT conrelid::regclass::text t, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid = ANY(${W2}::regclass[]) AND conname LIKE '%\_unadmitted'`).map(r=>r.t+' '+r.d).sort();
  ok(eq(o.holds,E4?[]:HELD4.map(t=>t+' CHECK (false)').sort()),'orders, order lines, receipts and receipt lines: CHECK (false), or opened by E4');
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?pur"?\\s*\\.\\s*"?('+W2.map(t=>t.split('.')[1]).join('|')+')\\M'}`).map(r=>r.f);
  ok(eq(o.writers.sort(),[...(E4?['api.authorize_purchase','api.record_receipt_evidence','pur.order_state_after_reversal']:[]),...((await admin`SELECT to_regprocedure('api.record_direct_purchase(text,uuid,jsonb,text)') f`)[0].f?['api.record_direct_purchase']:[]),'api._post_supplier_invoice_match'].sort()),'one function writes the match tables, the posting writer; orders and receipts are written by nobody, or by the E4 commands and the direct purchase (K-138)');
  o.priv=await admin`SELECT c.oid::regclass::text t, has_table_privilege('c10_definer',c.oid,'INSERT,UPDATE,DELETE') definer_write,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') app,
      (SELECT count(*)::int FROM pg_policies q WHERE q.schemaname='pur' AND q.tablename=c.relname AND q.cmd<>'SELECT') write_policies FROM pg_class c WHERE c.oid = ANY(${W2}::regclass[])`;
  o.ins=await admin`SELECT c.oid::regclass::text t, has_table_privilege('c10_definer',c.oid,'INSERT') i, has_table_privilege('c10_definer',c.oid,'UPDATE') u, has_table_privilege('c10_definer',c.oid,'DELETE') d
      FROM pg_class c WHERE c.oid = ANY(${W2}::regclass[])`;
  ok(o.priv.length===7&&o.priv.every(x=>!x.app&&x.write_policies===(OPEN3.includes(x.t)?1:E4?(x.t==='pur.purchase_order'?2:1):0))&&o.ins.every(x=>x.i===(E4||OPEN3.includes(x.t))&&!x.u&&!x.d),
    'c10_definer may INSERT only into the three match tables (one insert policy each, 118) and may update or delete nothing; the app role has nothing');
  o.key=(await admin`SELECT pg_get_indexdef('pur.invoice_match_number_once'::regclass) d`)[0].d;
  ok(o.key==="CREATE UNIQUE INDEX invoice_match_number_once ON pur.invoice_match USING btree (tenant_id, supplier_id, api._invoice_number_key(invoice_number)) WHERE (state = 'MATCHED'::text)",
    'one MATCHED invoice per supplier and normalized number (118, K-144 (5)): the key the plan looks up');
  o.guards=(await admin`SELECT tgrelid::regclass::text t FROM pg_trigger WHERE tgname='guard_b04_producer' AND tgenabled='O' AND tgrelid = ANY(${OPEN3}::regclass[])`).map(r=>r.t).sort();
  ok(eq(o.guards,[...OPEN3].sort()),'each of the three match tables has its producer guard (its conditions are proven in tests/b04-pur-invoice-post-postgres.mjs)');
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
  const many=k=>({...REQ(),invoice_lines:Array.from({length:k},()=>({po_line_id:uuid(),qty:'1',unit_price:'1',tax_amount:'0',
    receipt_allocations:Array.from({length:1000},()=>({receipt_line_id:uuid(),quantity:'0.001',uom_id:uuid()}))}))});
  const big=many(10);big.invoice_lines.push({...big.invoice_lines[0],receipt_allocations:[big.invoice_lines[0].receipt_allocations[0]]});
  const s1=await nw(()=>plan(A.T,big));o.size=s1.out;ok(s1.out===R.size&&empty(s1.changed),'10001 receipt allocations: 55000 INVOICE_SIZE_HELD, nothing written');
  const s2=await nw(()=>plan(A.T,{...big,currency:'xts'}));ok(s2.out===R.size,'the size is refused before the wire contract is read');
  // the size check must not get in the way of the wire contract on malformed shapes
  {const q0=REQ(),L0=q0.invoice_lines[0];
   for(const [label,req,path] of [['receipt_allocations a string',{...q0,invoice_lines:[{...L0,receipt_allocations:'x'}]},'invoice_lines[1].receipt_allocations'],
       ['receipt_allocations an object',{...q0,invoice_lines:[{...L0,receipt_allocations:{}}]},'invoice_lines[1].receipt_allocations'],
       ['receipt_allocations a number',{...q0,invoice_lines:[{...L0,receipt_allocations:7}]},'invoice_lines[1].receipt_allocations'],
       ['invoice_lines a string',{...q0,invoice_lines:'x'},'invoice_lines'],['invoice_lines an object',{...q0,invoice_lines:{}},'invoice_lines'],
       ['a line that is a string',{...q0,invoice_lines:['x']},'invoice_lines[1]'],['a line that is an array',{...q0,invoice_lines:[[L0]]},'invoice_lines[1]'],
       ['request a string','x','request'],['request an array',[q0],'request'],['request null',null,'request']]){
     const x=await why(()=>plan(A.T,req));ok(x.out===R.invalid&&x.detail===path,label+' through the plan: 23514 at '+path+' (got '+x.out+' / '+x.detail+')');}}
  const s3=await nw(()=>plan(A.T,many(10)));o.at_limit=s3.out;ok(s3.out===R.unarmed&&empty(s3.changed),'exactly 10000 allocations pass the size check (and stop at the marker here)');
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
  // the first offending path
  {const AL2={...AL,receipt_line_id:uuid()};
   await bad('two repeated receipt lines: the first repeat is named',line({receipt_allocations:[AL,AL2,{...AL,quantity:'1'},{...AL2,quantity:'2'}]}),'invoice_lines[1].receipt_allocations[3].receipt_line_id: duplicate');
   await bad('a repeated receipt line before a later fault of the same line',line({receipt_allocations:[AL,{...AL,quantity:'1'},{...AL2,quantity:'-1'}]}),'invoice_lines[1].receipt_allocations[2].receipt_line_id: duplicate');
   await bad('an earlier fault before a repeated receipt line',line({receipt_allocations:[{...AL2,quantity:'-1'},AL,{...AL,quantity:'1'}]}),'invoice_lines[1].receipt_allocations[1].quantity');
   await bad('an allocation fault on line 1 before a fault on line 2',{...q,invoice_lines:[{...L,receipt_allocations:[{...AL,quantity:'-1'}]},{...L,qty:'-1'}]},'invoice_lines[1].receipt_allocations[1].quantity');
   await bad('an allocation fault on line 1 with a good line 2',{...q,invoice_lines:[{...L,receipt_allocations:[{...AL,quantity:'-1'}]},L]},'invoice_lines[1].receipt_allocations[1].quantity');}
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
  const x=await nw(()=>call('clerk',f=>as('clerk',f)));o.public=x.out;ok(x.out===(PUB?'42501:authority held':R.stub)&&empty(x.changed),'the public command (no such order, once it is admitted): HELD with the exact 091 reason for a complete Master request, nothing written');
  const y=await nw(()=>call('other',f=>as('other',f)));ok(y.out===(PUB?'42501:authority held':R.stub)&&empty(y.changed),'HELD before authority (a caller with no grant gets the same answer)');
  const z=await nw(()=>call('clerk',unbound));ok(z.out===UNBOUND&&empty(z.changed),'unbound 42501');
  const m=await nw(()=>call('clerk',f=>as('clerk',f),'x'));ok(m.out==='23514:match_supplier_invoice_request_invalid'&&empty(m.changed),'malformed envelope 23514');
  const p=await nw(()=>plan(A.T,full));o.plan=p.out;ok(p.out===R.po&&empty(p.changed),'the plan: no such order (none can exist while AuthorizePurchase is HELD), nothing written');
  const e1=await refusal(()=>w`SELECT api._plan_supplier_invoice_match(${A.T}::uuid,${w.json(full)}::jsonb)`),e2=await refusal(()=>w`SELECT api._supplier_invoice_request(${w.json(full)}::jsonb)`);
  o.app=[e1,e2];ok(e1.startsWith('42501:')&&e2.startsWith('42501:'),'the app role cannot execute the private functions');
  const e3=await refusal(()=>as('clerk',tx=>tx`SELECT api._plan_supplier_invoice_match(${A.T}::uuid,${tx.json(full)}::jsonb)`));ok(e3.startsWith('42501:'),'a bound, granted subject cannot either');
  for(const t of W2){const r=await refusal(()=>w`SELECT count(*) FROM ${w.unsafe(t)}`);ok(r.startsWith('42501:'),t+': the app role cannot read it');}
  const ins=await nw(()=>admin`INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state)
      VALUES (${uuid()},${A.T},1,now(),now(),${uuid()},${uuid()},'INV-X','2026-01-10','XTS','MATCHED')`);
  o.owner_insert=ins.out;ok(ins.out==='55000:HELD: pur.invoice_match is produced only by its B04 S7 writer (D-30)'&&empty(ins.changed),'the owner cannot insert a match row: the producer guard of 118 refuses it');
  // since 118 the match tables are held by a trigger: a superuser who disables triggers is not refused by it (as for the 116 tables)
  o.superuser_no_triggers=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state,occurrence_id,basis_digest)
      VALUES (${uuid()},${A.T},1,now(),now(),${uuid()},${uuid()},'INV-X','2026-01-10','XTS','MATCHED',${uuid()},${'0'.repeat(64)})`;throw new Error('accepted, rolled back');}));
  ok(o.superuser_no_triggers==='accepted, rolled back','(the boundary of the guard, recorded: with triggers disabled a superuser insert is accepted)');
  const po=await nw(()=>admin.begin(async tx=>{if(!E4)await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
      VALUES (${uuid()},${A.T},1,now(),now(),${uuid()},${uuid()},'PO-X','XTS','1','RECEIVED')`;}));
  o.owner_order=po.out;ok(E4?po.out.startsWith('55000:HELD: '):po.out.startsWith('23514:')&&po.out.includes('purchase_order_unadmitted'),'the owner cannot insert an order: the physical hold, or the producer guard of E4, refuses it');ok(empty(po.changed),'nothing written');
});

// ======================================================================== SIMULATED ADMISSION (this throwaway database only)
for(const t of HELD4)await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${t.split('.')[1]}_unadmitted`);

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
const order=({X=A,supplier=MILLS,entity=EA,currency='XTS',state='PART_RECEIVED',limit='9'.repeat(30),lines})=>direct(async tx=>{const id=uuid(),ids=[];let n=0;
  await tx`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
    VALUES (${id},${X.T},1,now(),now(),${supplier},${entity},${'PO-SYN-'+(++nOrder)},${currency},${limit},${state})`;
  for(const l of lines){const lid=uuid();ids.push(lid);
    await tx`INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      VALUES (${lid},${X.T},1,now(),now(),${id},${++n},${l.item??null},${l.description??'Synthetic order line'},${l.qty},${l.uom},${l.price})`;}
  return {id,lines:ids,spec:lines,supplier,entity,currency,X};});
// what the receipt command stores as the base quantity: the factor in force for the order line's item at the receipt (1 for the base unit itself)
const toBase=(T,line,uom,at,tx=admin)=>tx`SELECT i.base_uom_id b, c.numerator n, c.denominator d FROM pur.purchase_line pl JOIN mdm.item i ON i.id=pl.item_id LEFT JOIN LATERAL (
    SELECT z.numerator, z.denominator FROM mdm.conversion z WHERE z.tenant_id=${T} AND z.from_uom_id=${uom} AND z.to_uom_id=i.base_uom_id AND (z.item_id=i.id OR z.item_id IS NULL) AND z.effective_from<=${at}
     ORDER BY z.item_id NULLS LAST, z.effective_from DESC LIMIT 1) c ON true WHERE pl.id=${line}`.then(([r])=>!r||r.b===uom||r.n===null?1:Number(r.n)/Number(r.d));
const receipt=async(po,{at=new Date(),state='RECORDED',lines})=>{const X=po.X,id=uuid(),ids=[];let n=0;
  const ev=await seedEvidence(X.T,X.R,X.vf,{key:'grn-'+id.slice(0,8),body:JSON.stringify({synthetic_goods_receipt:id})});const O=await occ(X.T);
  await direct(tx=>tx`INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
    VALUES (${id},${X.T},1,now(),now(),${po.id},${O},${at},${ev.artifact},${state})`);
  for(const l of lines){const lid=uuid();ids.push(lid);
    const base_qty=String(Math.min(9e25,Number((Number(l.qty)*await toBase(X.T,po.lines[l.line??0],l.uom,at)).toFixed(12))));   // the plan does not read it
    await direct(tx=>receiptLine(tx,{id:lid,tenant_id:X.T,parent_id:id,line_no:++n,po_line_id:po.lines[l.line??0],qty_received:l.qty,uom_id:l.uom,location_id:l.loc??MAIN.loc,condition:l.condition??'ACCEPTED',base_qty}));}
  return {id,lines:ids,at};};
let nInv=0;
// the request a clerk would send: one invoice line per entry, each with its allocations [receipt line, quantity, unit]
const invoice=(po,receipts,lines,over={})=>({po_id:po.id,supplier_id:po.supplier,invoice_number:'INV-SYN-'+(++nInv),invoice_date:'2026-01-10',currency:po.currency,
  receipt_ids:receipts.map(r=>r.id),invoice_lines:lines.map(l=>({po_line_id:po.lines[l.line??0],qty:l.qty,unit_price:l.price,tax_amount:l.tax??'0',
    receipt_allocations:l.alloc.map(([receipt_line_id,quantity,uom_id])=>({receipt_line_id,quantity,uom_id}))})),...over});
// what the 118 writer stores from a plan (T-327, T-328, T-329), written here by a test helper under every key, CHECK and foreign key
const store=async(T,p,tx,state='MATCHED')=>{const id=uuid(),O=await occ(T,tx);
  const [{c:ctx0}]=await tx`SELECT current_setting('c10.aud_tenant',true) c`;
  await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${T},true), set_config('c10.w2_invoice_writer','1',true)`;
  await tx`INSERT INTO pur.invoice_match (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,invoice_number,invoice_date,currency,state,occurrence_id,basis_digest,hold_reason)
    VALUES (${id},${T},1,now(),now(),${p.match.supplier_id},${p.match.entity_id},${p.match.invoice_number},${p.match.invoice_date},${p.match.currency},${state},${O},${'0'.repeat(64)},${state==='HELD'?'supplier_invoice_price_mismatch':null})`;
  for(const l of p.lines){const lid=uuid();
    await tx`INSERT INTO pur.invoice_match_line (id,tenant_id,parent_id,line_no,po_line_id,qty,unit_price,tax_amount,receipt_line_ids)
      VALUES (${lid},${T},${id},${l.line_no},${l.po_line_id},${l.qty},${l.unit_price},${l.tax_amount},${tx.json(l.receipt_line_ids)})`;
    for(const a of l.allocations)await tx`INSERT INTO pur.invoice_receipt_allocation (id,tenant_id,invoice_line_id,receipt_line_id,base_qty,base_uom_id,uom_id,conversion_version_ref,occurrence_id)
      VALUES (${uuid()},${T},${lid},${a.receipt_line_id},${a.base_qty},${a.base_uom_id},${a.uom_id},${a.conversion_version_ref},${O})`;}
  await tx`SELECT set_config('c10.aud_tenant',${ctx0??''},true), set_config('c10.w2_invoice_writer','',true)`;await tx`RESET ROLE`;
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
  ok(a1.receipt_line_id===r.lines[0]&&a1.receipt_id===r.id&&a1.base_qty==='100'&&a1.conversion_version_ref===null&&a1.business_id===BAKERY&&a1.site_id===MAIN.site&&a1.location_id===MAIN.loc&&a1.condition==='ACCEPTED',
    'flour allocation: same unit (no conversion row), business and site from the receiving location');
  ok(a2.base_qty==='1000'&&a2.quantity==='40'&&a2.uom_id===U.bag&&a2.conversion_version_ref===CV.sugarBag&&a2.business_id===BAKERY,"sugar allocation: through sugar's own bag conversion row");
  ok(eq(l1.receipt_line_ids,[r.lines[0]])&&eq(l2.receipt_line_ids,[r.lines[1]]),'receipt_line_ids is the derived projection of the allocations');
  ok(new Date(a1.received_at).getTime()===r.at.getTime()&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(a1.received_at),'received_at is the receipt time, in UTC');
  ok(/^[0-9a-f]{64}$/.test(p.payload_hash)&&p.payload_hash===(await admin`SELECT api._payload_hash(api._supplier_invoice_request(${admin.json(req)}::jsonb)) h`)[0].h,'the payload hash is the hash of the canonical request');
  ok(p.posting_facts.entity_base_currency==='XTS'&&p.posting_facts.fx_required===false&&p.posting_facts.tax_total==='12.5'&&p.posting_facts.identity_allocations===1,'posting facts: no FX, tax 12.5, one same-unit allocation');
  // K-144 (1): an allocation in the base unit names no conversion row, any other allocation names one
  const g=await why(()=>admin.begin(async tx=>{await store(A.T,p,tx);throw ROLL;}));
  ok(g.out==='rollback','the plan of an invoice with a same-unit allocation can be stored (rolled back here)');
  const bad=async f=>(await why(()=>admin.begin(async tx=>{const c=structuredClone(p);f(c.lines[0].allocations[0]);await store(A.T,c,tx);}))).out;
  o.identity=[await bad(a=>{a.conversion_version_ref=CV.g;}),await bad(a=>{a.uom_id=U.g;})];
  ok(o.identity.every(x=>x.startsWith('23514:')&&x.includes('invoice_receipt_allocation_identity')),'a conversion row on a same-unit allocation, or none on another unit: refused by the storage');
  ok(eq(await rows(),{m:0,l:0,a:0}),'nothing of these was kept');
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
  // the 091 append-only triggers still stand on the stored rows
  for(const t of ['pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation']){const n=t.split('.')[1];
    const u=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET id=id`),d=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)}`);
    ok(u===`23514:${n} identity is immutable`&&d===u,t+': a stored row cannot be changed or deleted (091 history trigger)');}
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
  o.generic_sack=generic.out;ok(generic.out===R.over,"10 sacks of sugar received are 400 kg, not the generic 500 kg: an allocation of 500 kg is more than was received (the item's own row wins)");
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

// the same rules at the other two units, the newest row, and the edges (the non-author review's cases)
await test('PIM-07b',async(o,ok)=>{
  o.evidence=SIM;
  const out=async req=>(await why(()=>plan(A.T,req)));
  // the allocation unit: the item's own row before the generic one
  const pa=await order({lines:[{item:I.sugar,qty:'400',uom:U.kg,price:'60'}]}),ra=await receipt(pa,{lines:[{qty:'400',uom:U.kg}]});
  const a=await out(invoice(pa,[ra],[{qty:'400',price:'60',alloc:[[ra.lines[0],'10',U.sack]]}]));o.alloc_unit=a.out;
  ok(a.out==='OK'&&a.value.lines[0].allocations[0].base_qty==='400'&&a.value.lines[0].allocations[0].conversion_version_ref===CV.sugarSack,"10 sacks of sugar allocated against 400 kg: through sugar's own row");
  // the receipt unit: the item's own row before the generic one
  const pb=await order({lines:[{item:I.sugar,qty:'600',uom:U.kg,price:'60'}]}),rb=await receipt(pb,{lines:[{qty:'10',uom:U.sack}]});
  ok((await out(invoice(pb,[rb],[{qty:'400',price:'60',alloc:[[rb.lines[0],'400',U.kg]]}]))).out==='OK','400 kg of the 10 sugar sacks received: accepted');
  ok((await out(invoice(pb,[rb],[{qty:'401',price:'60',alloc:[[rb.lines[0],'401',U.kg]]}]))).out===R.over,'401 kg against 10 sugar sacks (400 kg): over-allocated');
  // the newest row in force when the goods were received; a receipt exactly at a row's start uses it
  const crate=await unit(A.T,'crate','MASS',0);
  const v1=await conv(crate,U.kg,'10','1',I.flour,-1000);const tMid=new Date();await sleep(1500);
  const v2=await conv(crate,U.kg,'12','1',I.flour,-300);await sleep(100);
  const [{at:v2From}]=await admin`SELECT effective_from at FROM mdm.conversion WHERE id=${v2}`;
  const pc=await order({lines:[{item:I.flour,qty:'500',uom:U.kg,price:'60'}]});
  const rNow=await receipt(pc,{lines:[{qty:'120',uom:U.kg}]}),rOld=await receipt(pc,{at:tMid,lines:[{qty:'100',uom:U.kg}]}),rEdge=await receipt(pc,{at:v2From,lines:[{qty:'120',uom:U.kg}]});
  const cNow=await out(invoice(pc,[rNow],[{qty:'120',price:'60',alloc:[[rNow.lines[0],'10',crate]]}]));
  ok(cNow.out==='OK'&&cNow.value.lines[0].allocations[0].conversion_version_ref===v2,'received now: 10 crates are 120 kg by the revised row');
  const cOld=await out(invoice(pc,[rOld],[{qty:'100',price:'60',alloc:[[rOld.lines[0],'10',crate]]}]));
  ok(cOld.out==='OK'&&cOld.value.lines[0].allocations[0].conversion_version_ref===v1,'received before the revision: 10 crates are 100 kg by the row then in force');
  const cEdge=await out(invoice(pc,[rEdge],[{qty:'120',price:'60',alloc:[[rEdge.lines[0],'10',crate]]}]));o.edge=cEdge.out;
  ok(cEdge.out==='OK'&&cEdge.value.lines[0].allocations[0].conversion_version_ref===v2,"received exactly at the revised row's start: that row is in force");
  // missing and inexact at the receipt unit and at the order unit
  const pd=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),rd=await receipt(pd,{at:new Date(Date.now()-86_400_000),lines:[{qty:'1000',uom:U.g}]});
  ok((await out(invoice(pd,[rd],[{qty:'1',price:'60',alloc:[[rd.lines[0],'1',U.kg]]}]))).out===R.cmiss,'received in grams yesterday, before the gram conversion was in force: conversion missing');
  const pg=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),rg=await receipt(pg,{lines:[{qty:'1',uom:U.tola}]});
  ok((await out(invoice(pg,[rg],[{qty:'0.1',price:'60',alloc:[[rg.lines[0],'0.1',U.kg]]}]))).out===R.cinexact,'received 1 tola (one third of a kilogram): inexact');
  const ph=await order({lines:[{item:I.flour,qty:'1',uom:U.tola,price:'60'}]}),rh=await receipt(ph,{lines:[{qty:'1',uom:U.kg}]});
  ok((await out(invoice(ph,[rh],[{qty:'1',price:'60',alloc:[[rh.lines[0],'0.333333333333',U.kg]]}]))).out===R.cinexact,'invoiced 1 tola (order unit): inexact');
  const pi=await order({lines:[{item:I.flour,qty:'1000',uom:U.kg,price:'60'}]}),ri=await receipt(pi,{lines:[{qty:'5',uom:U.pc}]});
  ok((await out(invoice(pi,[ri],[{qty:'900',price:'60',alloc:[[ri.lines[0],'900',U.kg]]}]))).out===R.cmiss,'received 5 pieces of flour (no conversion to kg): conversion missing');
  const pj=await order({lines:[{item:I.flour,qty:'5',uom:U.pc,price:'60'}]}),rj=await receipt(pj,{lines:[{qty:'5',uom:U.kg}]});
  ok((await out(invoice(pj,[rj],[{qty:'5',price:'60',alloc:[[rj.lines[0],'5',U.kg]]}]))).out===R.cmiss,'ordered in pieces (no conversion to kg): conversion missing');
  // a conversion published only in the other direction is not read (open contract point; 062 refuses the inverse row)
  const ml=await unit(A.T,'ml','VOLUME',0);await conv(U.ltr,ml,'1000','1');await sleep(1100);
  const pk=await order({supplier:TRADERS,entity:EA2,lines:[{item:I.paint,qty:'10',uom:U.ltr,price:'5'}]}),rk=await receipt(pk,{lines:[{qty:'10',uom:U.ltr,loc:STORE.loc}]});
  o.inverse_only=(await out(invoice(pk,[rk],[{qty:'10',price:'5',alloc:[[rk.lines[0],'10000',ml]]}]))).out;
  ok(o.inverse_only===R.cmiss,'1 litre = 1000 ml is published, millilitres to litres is not: an allocation in ml is conversion missing (open contract point)');
  // a result outside the T-329 storage range
  const pq=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),rq=await receipt(pq,{lines:[{qty:'10',uom:U.kg}]});
  o.beyond_storage=(await out(invoice(pq,[rq],[{qty:'1',price:'60',alloc:[[rq.lines[0],'9000000000000000000000000',U.sack]]}]))).out;
  ok(o.beyond_storage===R.cinexact,'9x10^24 sacks are 4.5x10^26 kg, beyond numeric(38,12): refused as not representable');
  // exact, never rounded, far above everyday sizes (a division would round from 2x10^8 base units)
  const big=await order({lines:[{item:I.flour,qty:'900000000',uom:U.kg,price:'1000'}]}),rbig=await receipt(big,{lines:[{qty:'300000000.000000001',uom:U.kg}]});
  const wrong=await out(invoice(big,[rbig],[{qty:'300000000',price:'1000',alloc:[[rbig.lines[0],'300000000000.000001',U.g]]}]));o.big_unequal=wrong.out;
  ok(wrong.out===R.sum,'300000000 kg invoiced with 300000000000.000001 g allocated (one billionth of a kilogram more): refused, not rounded away');
  const right=await out(invoice(big,[rbig],[{qty:'300000000.000000001',price:'1000',alloc:[[rbig.lines[0],'300000000000.000001',U.g]]}]));o.big_equal=right.out;
  ok(right.out==='OK'&&right.value.lines[0].base_qty==='300000000.000000001'&&right.value.lines[0].allocations[0].base_qty==='300000000.000000001'&&right.value.totals.net==='300000000000.000001',
    'the exactly equal invoice is accepted with base quantity 300000000.000000001 and net 300000000000.000001');
  const huge=await order({lines:[{item:I.flour,qty:'90000000000000000',uom:U.kg,price:'1'},{item:I.flour,qty:'900000000000000',uom:U.sack,price:'1'}]});
  const rhuge=await receipt(huge,{lines:[{line:0,qty:'20000000000000000.4',uom:U.kg},{line:1,qty:'400000000000000.01',uom:U.sack}]});
  ok((await out(invoice(huge,[rhuge],[{line:0,qty:'20000000000000000',price:'1',alloc:[[rhuge.lines[0],'20000000000000000400',U.g]]}]))).out===R.sum,'at 2x10^16 kg: 0.4 kg more allocated than invoiced is refused');
  const hOk=await out(invoice(huge,[rhuge],[{line:0,qty:'20000000000000000.4',price:'1',alloc:[[rhuge.lines[0],'20000000000000000400',U.g]]}]));
  ok(hOk.out==='OK'&&hOk.value.lines[0].base_qty==='20000000000000000.4','and the exact invoice of 20000000000000000.4 kg is accepted');
  o.huge_over=(await out(invoice(huge,[rhuge],[{line:1,qty:'400000000000000.02',price:'1',alloc:[[rhuge.lines[1],'20000000000000001',U.kg]]}]))).out;
  ok(o.huge_over===R.over,'400000000000000.01 sacks received are 20000000000000000.5 kg: 20000000000000001 kg is half a kilogram too much, refused');
  // what a receipt line received cannot grow under stored matches: a conversion published after the receipt was recorded is not read
  const cr2=await unit(A.T,'drum','MASS',0);await conv(cr2,U.kg,'50','1');await sleep(1100);
  const pf=await order({lines:[{item:I.nails,qty:'10',uom:cr2,price:'100'}]}),rf=await receipt(pf,{at:new Date(Date.now()+7_200_000),lines:[{qty:'10',uom:cr2}]});
  await match(A.T,invoice(pf,[rf],[{qty:'10',price:'100',alloc:[[rf.lines[0],'500000',U.g]]}]));               // all 10 drums (500 kg) matched and stored
  await conv(cr2,U.kg,'60','1',I.nails,3_600_000);                                                           // nails' own drum = 60 kg, in force before the receipt's date
  o.later_row=(await out(invoice(pf,[rf],[{qty:'1',price:'100',alloc:[[rf.lines[0],'60000',U.g]]}]))).out;
  ok(o.later_row===R.over,'a conversion published after the receipt was recorded is not read: an eleventh drum measured as 60 kg is more than was received (a drum is still 50 kg for this receipt)');
  ok((await out(invoice(pf,[rf],[{qty:'1',price:'100',alloc:[[rf.lines[0],'50000',U.g]]}]))).out===R.over,'and measured as 50 kg it is refused too: the receipt stays fully matched');
  const [st]=await admin`SELECT sum(base_qty)::text q FROM pur.invoice_receipt_allocation WHERE receipt_line_id=${rf.lines[0]}`;ok(st.q==='500.000000000000','stored for that receipt: 500 kg, the 10 drums received');
});

// the second review round's cases for the conversion lookup (written by the non-author reviewer, adapted)
await test('PIM-07c',async(o,ok)=>{
  o.evidence=SIM;
  const out=async req=>(await why(()=>plan(A.T,req)));
  // only a row from the unit INTO the item's base unit is used (a litre -> ml row exists since PIM-07b; there is no litre -> kg row)
  const pa=await order({lines:[{item:I.flour,qty:'1000',uom:U.kg,price:'60'}]}),ra=await receipt(pa,{lines:[{qty:'1000',uom:U.kg}]});
  o.other_target=(await out(invoice(pa,[ra],[{qty:'1000',price:'60',alloc:[[ra.lines[0],'1',U.ltr]]}]))).out;
  ok(o.other_target===R.cmiss,'1 litre allocated against 1000 kg of flour: a row into another unit than the base is not used');
  // the item's own row wins even when the generic row is newer
  const box=await unit(A.T,'box','MASS',0),own=await conv(box,U.kg,'20','1',I.sugar,-2000);await sleep(50);await conv(box,U.kg,'30','1',null,-500);await sleep(600);
  const pb=await order({lines:[{item:I.sugar,qty:'200',uom:U.kg,price:'60'}]}),rb=await receipt(pb,{lines:[{qty:'200',uom:U.kg}]});
  const b=await out(invoice(pb,[rb],[{qty:'200',price:'60',alloc:[[rb.lines[0],'10',box]]}]));
  ok(b.out==='OK'&&b.value.lines[0].allocations[0].conversion_version_ref===own,"10 boxes of sugar are 200 kg by sugar's own row although the generic row (30 kg) is newer");
  // the publication bound at the allocation unit; a row in force at a future receipt date and published before the receipt was recorded
  const pail=await unit(A.T,'pail','MASS',0),keg=await unit(A.T,'keg','MASS',0);await conv(keg,U.kg,'10','1',null,3_600_000);
  const pc=await order({lines:[{item:I.nails,qty:'100',uom:U.kg,price:'60'},{item:I.nails,qty:'100',uom:U.kg,price:'60'}]});
  const rc=await receipt(pc,{at:new Date(Date.now()+7_200_000),lines:[{line:0,qty:'100',uom:U.kg},{line:1,qty:'10',uom:keg}]});
  await conv(pail,U.kg,'5','1',null,3_600_000);
  ok((await out(invoice(pc,[rc],[{line:0,qty:'5',price:'60',alloc:[[rc.lines[0],'1',pail]]}]))).out===R.cmiss,'allocation in pails, the pail row published after the receipt was recorded: conversion missing');
  ok((await out(invoice(pc,[rc],[{line:1,qty:'100',price:'60',alloc:[[rc.lines[1],'100',U.kg]]}]))).out==='OK','10 kegs received (row in force at the receipt date, published before it was recorded) are 100 kg: accepted');
  // exact at the ORDER unit above 2x10^16
  const pe=await order({lines:[{item:I.flour,qty:'900000000000000',uom:U.sack,price:'1'}]}),re3=await receipt(pe,{lines:[{qty:'30000000000000000',uom:U.kg}]});
  const e=await out(invoice(pe,[re3],[{qty:'400000000000000.01',price:'1',alloc:[[re3.lines[0],'20000000000000000.5',U.kg]]}]));
  ok(e.out==='OK'&&e.value.lines[0].base_qty==='20000000000000000.5','400000000000000.01 sacks invoiced are 20000000000000000.5 kg: the equal allocation is accepted');
  ok((await out(invoice(pe,[re3],[{qty:'400000000000000.01',price:'1',alloc:[[re3.lines[0],'20000000000000001',U.kg]]}]))).out===R.sum,'and half a kilogram more does not add up');
  // the storage range at the receipt unit and at the order unit, and just below it at the allocation unit
  const pn=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),rn=await receipt(pn,{lines:[{qty:'9000000000000000000000000',uom:U.sack}]});
  ok((await out(invoice(pn,[rn],[{qty:'1',price:'60',alloc:[[rn.lines[0],'1',U.kg]]}]))).out===R.cinexact,'9x10^24 sacks received are 4.5x10^26 kg: not representable');
  const N='90000000000000000000000000';
  const po2=await order({lines:[{item:I.flour,qty:'9000000000000000000000000',uom:U.sack,price:'0.00000001'}]}),ro2=await receipt(po2,{lines:[1,2,3,4,5].map(()=>({qty:N,uom:U.kg}))});
  ok((await out(invoice(po2,[ro2],[{qty:'9000000000000000000000000',price:'0.00000001',alloc:ro2.lines.map(l=>[l,N,U.kg])}]))).out===R.cinexact,'9x10^24 sacks invoiced are 4.5x10^26 kg: not representable');
  // just below the storage limit a converted quantity is representable at each unit (a division by 10^12 would round it up to the limit)
  const K='99999999999999999999999999.6',KS='1999999999999999999999999.992';        // KS sacks of 50 kg are exactly K kg
  const pk=await order({lines:[{item:I.flour,qty:K,uom:U.kg,price:'1'},{item:I.flour,qty:'10',uom:U.kg,price:'60'},{item:I.flour,qty:KS,uom:U.sack,price:'1'}]});
  const rk=await receipt(pk,{lines:[{line:0,qty:K,uom:U.kg},{line:1,qty:KS,uom:U.sack},{line:2,qty:K,uom:U.kg}]});
  const k1=await out(invoice(pk,[rk],[{line:0,qty:K,price:'1',alloc:[[rk.lines[0],KS,U.sack]]}]));o.below_limit=[k1.out];
  ok(k1.out==='OK'&&k1.value.lines[0].allocations[0].base_qty===K,KS+' sacks allocated are '+K+' kg, inside numeric(38,12): accepted');
  const k2=await out(invoice(pk,[rk],[{line:1,qty:'1',price:'60',alloc:[[rk.lines[1],'1',U.kg]]}]));o.below_limit.push(k2.out);
  ok(k2.out==='OK','the same quantity as a receipt in sacks: representable, 1 kg of it is matched');
  const k3=await out(invoice(pk,[rk],[{line:2,qty:KS,price:'1',alloc:[[rk.lines[2],K,U.kg]]}]));o.below_limit.push(k3.out);
  ok(k3.out==='OK'&&k3.value.lines[0].base_qty===K,'and as an invoiced quantity in sacks: representable, it adds up to '+K+' kg');
  // exactly at the storage limit (third review round): 2x10^24 sacks of 50 kg are exactly 10^26 kg, which numeric(38,12) cannot hold
  const TW='2000000000000000000000000',HF='50000000000000000000000000';
  const pl1=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'1'}]}),rl1=await receipt(pl1,{lines:[{qty:'99999999999999999999999999',uom:U.kg}]});
  const l1=await out(invoice(pl1,[rl1],[{qty:'10',price:'1',alloc:[[rl1.lines[0],TW,U.sack]]}]));o.at_limit=[l1.out];
  ok(l1.out===R.cinexact,'2x10^24 sacks allocated are exactly 10^26 kg: not representable');
  const pl2=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'1'}]}),rl2=await receipt(pl2,{lines:[{qty:TW,uom:U.sack}]});
  const l2=await out(invoice(pl2,[rl2],[{qty:'1',price:'1',alloc:[[rl2.lines[0],'1',U.kg]]}]));o.at_limit.push(l2.out);
  ok(l2.out===R.cinexact,'2x10^24 sacks received are exactly 10^26 kg: not representable');
  const pl3=await order({lines:[{item:I.flour,qty:TW,uom:U.sack,price:'0.00000001'}]}),rl3=await receipt(pl3,{lines:[{qty:HF,uom:U.kg},{qty:HF,uom:U.kg}]});
  const l3=await out(invoice(pl3,[rl3],[{qty:TW,price:'0.00000001',alloc:[[rl3.lines[0],HF,U.kg],[rl3.lines[1],HF,U.kg]]}]));o.at_limit.push(l3.out);
  ok(l3.out===R.cinexact,'2x10^24 sacks invoiced are exactly 10^26 kg: not representable');
  // a row stamped at the very instant the receipt was recorded counts as published by then (simulated, rolled back)
  const pt=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),rt=await receipt(pt,{lines:[{qty:'10',uom:U.kg}]});
  try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE pur.receipt_evidence SET created_at=(SELECT created_at FROM mdm.conversion WHERE id=${CV.tola}), updated_at=now(), actual_at=now() WHERE id=${rt.id}`;await tx`SET LOCAL session_replication_role=origin`;
    o.same_instant=(await why(()=>tx.savepoint(sp=>plan(A.T,invoice(pt,[rt],[{qty:'1',price:'60',alloc:[[rt.lines[0],'3',U.tola]]}]),sp)))).out;throw ROLL;});}catch(err){if(err!==ROLL)throw err;}
  ok(o.same_instant==='OK','receipt recorded at the very instant the tola row was stamped: the row is read');
  // missing before inexact, and the first offender in document order
  const pq=await order({lines:[1,2,3].map(()=>({item:I.flour,qty:'10',uom:U.kg,price:'60'}))}),rq=await receipt(pq,{lines:[0,1,2].map(line=>({line,qty:'10',uom:U.kg}))});
  const q=await out(invoice(pq,[rq],[{line:0,qty:'1',price:'60',alloc:[[rq.lines[0],'1',U.tola]]},{line:1,qty:'1',price:'60',alloc:[[rq.lines[1],'1',U.pc]]},{line:2,qty:'1',price:'60',alloc:[[rq.lines[2],'1',U.pc]]}]));
  ok(q.out===R.cmiss&&q.detail==='invoice_lines[2] receipt_line '+rq.lines[1],'inexact on line 1, missing on lines 2 and 3: missing, line 2 named');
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
  // K-144 (3): never more on an order line than was ordered, earlier bills included; the bills of an order never above its approved limit
  const p1=await order({lines:[{item:I.flour,qty:'10',uom:U.kg,price:'60'},{item:I.sugar,qty:'10',uom:U.kg,price:'90'}]}),q1=await receipt(p1,{lines:[{line:0,qty:'12',uom:U.kg},{line:1,qty:'10',uom:U.kg}]});
  const bill=(kg,over)=>invoice(p1,[q1],[{line:0,qty:kg,price:'60',alloc:[[q1.lines[0],String(Number(kg)*1000),U.g]]}],over);
  const twelve=await nw(()=>plan(A.T,bill('12')));o.over_ordered=twelve.out;ok(twelve.out===R.ordered&&empty(twelve.changed),'10 kg ordered, 12 kg received, 12 kg billed: above the order, refused');
  await match(A.T,bill('7'));const three=await why(()=>plan(A.T,bill('3.001')));
  ok(three.out===R.ordered&&three.detail==='invoice_lines[1]'&&(await plan(A.T,bill('3'))).totals.net==='180','7 kg billed before: 3 kg more fit the order, one gram above them does not');
  const both=invoice(p1,[q1],[{line:1,qty:'1',price:'90',alloc:[[q1.lines[1],'1000',U.g]]},{line:0,qty:'2',price:'60',alloc:[[q1.lines[0],'2000',U.g]]},{line:0,qty:'1.001',price:'60',alloc:[[q1.lines[0],'1001',U.g]]}]);
  const bo=await why(()=>plan(A.T,both));ok(bo.out===R.ordered&&bo.detail==='invoice_lines[2]','two lines of one invoice on the same order line are added up; the first of them is named');
  const p3=await order({limit:'1000',lines:[{item:I.flour,qty:'100',uom:U.kg,price:'60'}]}),q3=await receipt(p3,{lines:[{qty:'100',uom:U.kg}]});
  const lim=(kg,tax='0')=>invoice(p3,[q3],[{qty:kg,price:'60',tax,alloc:[[q3.lines[0],String(Number(kg)*1000),U.g]]}]);
  const above=await nw(()=>plan(A.T,lim('17')));o.over_limit=above.out;ok(above.out===R.limit&&empty(above.changed),'a bill of 1020 against an approved limit of 1000: refused');
  ok((await why(()=>plan(A.T,lim('16','40.00000001')))).out===R.limit&&(await plan(A.T,lim('16','40'))).totals.gross==='1000','tax counts: 960 plus 40 is exactly the limit, one hundred-millionth more is above it');
  // a HELD invoice (stored by the writer, no effect) counts neither against the order nor against the limit
  const held=async req=>admin.begin(async tx=>{const p=await plan(A.T,req,tx);p.lines.forEach(l=>{l.allocations=[];});await store(A.T,p,tx,'HELD');});
  await held(bill('3'));ok((await plan(A.T,bill('3'))).totals.net==='180','3 kg stored HELD: the same 3 kg still fit the order');
  await held(lim('16','40'));ok((await plan(A.T,lim('16','40'))).totals.gross==='1000','1000 stored HELD: the limit is still free');
  await match(A.T,lim('10','40'));ok((await why(()=>plan(A.T,lim('6','0.00000001')))).out===R.limit&&(await plan(A.T,lim('6'))).totals.net==='360','600 and 40 tax billed before: 360 more reach the limit exactly, one hundred-millionth above it is refused');
  // the order of the mismatches: price, quantity, order, limit
  const m4=async(pr,q,al)=>(await why(()=>plan(A.T,invoice(p3,[q3],[{qty:q,price:pr,alloc:[[q3.lines[0],al,U.kg]]}])))).out;
  o.order=[await m4('61','101','90'),await m4('60','101','90')];ok(eq(o.order,[R.price,R.sum]),'price before quantity before the order and the limit');
  const p5=await order({limit:'1',lines:[{item:I.flour,qty:'1',uom:U.kg,price:'60'}]}),q5=await receipt(p5,{lines:[{qty:'2',uom:U.kg}]});
  ok((await why(()=>plan(A.T,invoice(p5,[q5],[{qty:'2',price:'60',alloc:[[q5.lines[0],'2',U.kg]]}])))).out===R.ordered,'above the order before above the limit');
  // a received quantity that is not a number (the 091 CHECK qty_received >= 0 admits NaN) must refuse, not pass
  const pn=await order({lines:[{item:I.flour,qty:'100',uom:U.kg,price:'60'}]}),rn=await receipt(pn,{lines:[{qty:'NaN',uom:U.kg}]});
  const nan=await nw(()=>plan(A.T,invoice(pn,[rn],[{qty:'99999999',price:'60',alloc:[[rn.lines[0],'99999999',U.kg]]}])));o.nan=nan.out;
  ok(nan.out===R.over&&empty(nan.changed),'a receipt line whose received quantity is NaN: refused (fails closed)');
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
  const e=await nw(()=>plan(A.T,inv(e2,'INV-DUP-9')));ok(e.out===R.dup&&empty(e.changed),'the same supplier number on an order of another legal entity: the check is per supplier (K-144 (5)), 23505');
  ok((await plan(A.T,inv(a,'INV-DUP-10'))).match.invoice_number==='INV-DUP-10','one supplier, a second invoice with its own number');
  // equal on the strict key (K-151): letter case, outer spaces, runs of spaces, full-width letters: the same bill
  const id9=(await admin`SELECT id FROM pur.invoice_match WHERE invoice_number='INV-DUP-9'`)[0].id;
  o.typed={};for(const n of ['inv-dup-9','INV-DUP-9 ','  Inv-Dup-9\n','\uff29\uff2e\uff36-DUP-9','INV-DUP\u200b-9','\ufeffINV-DUP-9']){
    const x=await nw(()=>plan(A.T,inv(a,n)));o.typed[JSON.stringify(n)]=x.out;ok(x.out===R.dup&&empty(x.changed),JSON.stringify(n)+' is the same bill: 23505');}
  const similar=async n=>(await plan(A.T,inv(a,n))).posting_facts.similar_bills;
  for(const [n1,n2] of [['INV-1-21','INV-12-1'],['2026-1-12','2026-11-2']]){const m=await match(A.T,inv(a,n1));ok(eq(await similar(n2),[m.id]),n1+' and '+n2+': two numbers, one resemblance');}
  await match(A.T,inv(a,'INV 121'));for(const n of ['inv 121','INV  121','INV\u00a0121','INV\t121'])ok((await why(()=>plan(A.T,inv(a,n)))).out===R.dup,JSON.stringify(n)+' and INV 121 are the same bill');
  // equal only on the loose key: planned, and the bill it resembles is named for a second person
  for(const n of ['INVDUP9','inv dup 9','INV\u2013DUP\u20139','INV/DUP/9','INV.DUP.9','INV\\DUP\\9','--INV-DUP-9--','INV-DUP -9','I-N-V-D-U-P-9'])ok(eq(await similar(n),[id9]),JSON.stringify(n)+' may be INV-DUP-9: planned, that bill is named');
  for(const n of ['INV-DUP-90','INV-DUP-09','INV_DUP_9','INV-DUP-9A'])ok(eq(await similar(n),[]),n+' is another bill (leading zeros and other signs count)');
  const both=(await admin`SELECT id FROM pur.invoice_match WHERE invoice_number IN ('INV 121','INV-1-21') ORDER BY id`).map(r=>r.id);ok(both.length===2&&eq(await similar('INV121'),both),'every bill it resembles is named, in id order');
  ok(eq((await plan(A.T,inv(t,'INVDUP9'))).posting_facts.similar_bills,[]),"another supplier's bill is never named");
  ok((await plan(A.T,inv(a,' inv 77 '))).match.invoice_number===' inv 77 ','the number is kept exactly as written');
  for(const [n,d] of [['- -','invoice_number: blank'],[' ./\\','invoice_number: blank'],['\u2013\u00a0','invoice_number: blank'],['x'.repeat(1001),'invoice_number: too long'],['\u0995'.repeat(334),'invoice_number: too long']]){
    const x=await why(()=>plan(A.T,inv(a,n)));ok(x.out===R.invalid&&x.detail===d,'a number '+d.split(': ')[1]+': 23514');}
  ok((await why(()=>plan(A.T,inv(a,'\u0995'.repeat(333))))).out==='OK','333 Bangla letters (999 bytes) are accepted');
  // only a MATCHED invoice holds its number: a HELD one has no effect (K-144 (4))
  await admin.begin(async tx=>{const p=await plan(A.T,inv(a,'INV-HELD-9'),tx);await store(A.T,p,tx,'HELD');});
  ok((await plan(A.T,inv(a,'INV-HELD-9'))).totals.net==='60'&&eq(await similar('INVHELD9'),[]),'an invoice stored HELD does not block its number and is not named');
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
  let disputed;if(!E4){const rd=await receipt(po,{state:'DISPUTED',   // E4 admits recorded receipts only
   lines:[{line:0,qty:'5',uom:U.kg}]});
  await deny('a receipt that is not RECORDED',invoice(po,[rd],[{line:0,qty:'5',price:'60',alloc:[[rd.lines[0],'5',U.kg]]}]),R.rstate,rd.id);disputed=rd.id;}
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
  // only goods received in the condition ACCEPTED can be billed (K-144 (3), K-149 (4))
  for(const c of ['DAMAGED','REJECTED','HOLD',...(E4?[]:['accepted','GOOD'])]){const rc0=await receipt(po,{lines:[{line:0,qty:'5',uom:U.kg,condition:c}]});
    await deny('received in the condition '+c,invoice(po,[rc0],[{line:0,qty:'5',price:'60',alloc:[[rc0.lines[0],'5',U.kg]]}]),R.cond,'invoice_lines[1] receipt_line '+rc0.lines[0]);}
  const rlc=await receipt(po,{lines:[{line:0,qty:'5',uom:U.kg,loc:LATER.loc,condition:'DAMAGED'}]});
  await deny('damaged and received outside the legal entity: the condition first',invoice(po,[rlc],[{line:0,qty:'5',price:'60',alloc:[[rlc.lines[0],'5',U.kg]]}]),R.cond);
  await deny('a listed receipt nothing uses before a damaged line',invoice(po,[r2,rlc],[{line:0,qty:'5',price:'60',alloc:[[rlc.lines[0],'5',U.kg]]}]),R.unused,r2.id);
  // the fixed order of refusals: the earlier kind wins whatever else is wrong
  const multi={...good(),supplier_id:TRADERS,currency:'XTT',receipt_ids:[uuid()],invoice_lines:[{...good().invoice_lines[0],unit_price:'1'}]};
  await deny('several faults: supplier first',multi,R.supplier);
  await deny('several faults: then currency',{...multi,supplier_id:MILLS},R.currency);
  await deny('several faults: then the receipt',{...multi,supplier_id:MILLS,currency:'XTS'},R.receipt);
  await deny('several faults: then the price',{...multi,supplier_id:MILLS,currency:'XTS',receipt_ids:[r.id]},R.price);
  const two=invoice(po,[r],[{line:0,qty:'10',price:'61',alloc:[[r.lines[0],'10',U.kg]]},{line:1,qty:'10',price:'90',alloc:[[r.lines[1],'10',U.kg]]}]);
  two.invoice_lines[1].po_line_id=uuid();
  await deny('an unknown order line on line 2 before a price fault on line 1',two,R.line,'invoice_lines[2]');
  // adjacent kinds of the fixed order, each pair in one request
  const unknownId='ffffffff-0000-4000-8000-000000000001',unknownId2='00000000-0000-4000-8000-000000000002';
  if(!E4)await deny('an unknown receipt and a DISPUTED one: unknown first',{...good(),receipt_ids:[disputed,unknownId,r.id]},R.receipt,unknownId);
  await deny('two unknown receipts: the first in canonical (sorted) order is named',{...good(),receipt_ids:[unknownId,unknownId2,r.id]},R.receipt,unknownId2);
  await deny('a missing conversion on line 2 before an inexact one on line 1',
    invoice(po,[r],[{line:0,qty:'1',price:'60',alloc:[[r.lines[0],'1',U.tola]]},{line:1,qty:'1',price:'90',alloc:[[r.lines[1],'1',U.pc]]}]),R.cmiss,'invoice_lines[2] receipt_line '+r.lines[1]);
  await deny('an inexact conversion alone on line 1',invoice(po,[r],[{line:0,qty:'1',price:'60',alloc:[[r.lines[0],'1',U.tola]]}]),R.cinexact);
  await deny('an over-allocation on line 1 before allocations that do not add up on line 2',
    invoice(po,[r],[{line:0,qty:'61',price:'60',alloc:[[r.lines[0],'61',U.kg]]},{line:1,qty:'2',price:'90',alloc:[[r.lines[1],'1',U.kg]]}]),R.over,r.lines[0]);
  await deny('an over-allocation before an amount that needs rounding',
    invoice(po,[r],[{line:0,qty:'60.000000001',price:'60',alloc:[[r.lines[0],'60.000000001',U.kg]]}]),R.over,r.lines[0]);
  // a stored allocation of a receipt line in another base unit than the item's: refused before the quantity test
  const rc=await receipt(po,{lines:[{line:0,qty:'7',uom:U.kg}]});
  await admin.begin(async tx=>{const p=await plan(A.T,invoice(po,[rc],[{line:0,qty:'1',price:'60',alloc:[[rc.lines[0],'1000',U.g]]}]),tx);p.lines[0].allocations[0].base_uom_id=U.g;p.lines[0].allocations[0].uom_id=U.kg;await store(A.T,p,tx);});
  await deny('a stored allocation in another base unit, even when the quantity would fit',invoice(po,[rc],[{line:0,qty:'1',price:'60',alloc:[[rc.lines[0],'1000',U.g]]}]),R.basis,rc.lines[0]);
  await deny('and before the quantity test when it would not fit',invoice(po,[rc],[{line:0,qty:'100',price:'60',alloc:[[rc.lines[0],'100000',U.g]]}]),R.basis,rc.lines[0]);
  // more first-offender rules of the refusal list
  {const u1=await receipt(po,{lines:[{line:0,qty:'1',uom:U.kg}]}),u2=await receipt(po,{lines:[{line:0,qty:'1',uom:U.kg}]});
   await deny('two listed receipts that nothing uses: the first in canonical order is named',invoice(po,[u1,r,u2],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10',U.kg]]}]),R.unused,[u1.id,u2.id].sort()[0]);
   const ra=await receipt(po,{lines:[{line:0,qty:'5',uom:U.kg}]});
   await deny('an over-allocation on line 1 and a basis conflict on line 2: the conflict first',
     invoice(po,[ra,rc],[{line:0,qty:'6',price:'60',alloc:[[ra.lines[0],'6000',U.g]]},{line:0,qty:'1',price:'60',alloc:[[rc.lines[0],'1000',U.g]]}]),R.basis,rc.lines[0]);
   const un=uuid();
   await deny('an unknown receipt line on line 2 before a receipt line of another order line on line 1',
     invoice(po,[r],[{line:0,qty:'1',price:'60',alloc:[[r.lines[1],'1',U.kg]]},{line:1,qty:'1',price:'90',alloc:[[un,'1',U.kg]]}]),R.rline,'invoice_lines[2] receipt_line '+un);
   const ps=await order({lines:[{item:null,description:'Synthetic charge',qty:'1',uom:U.pc,price:'500'},{item:I.flour,qty:'10',uom:U.kg,price:'60'}]}),rs2=await receipt(ps,{lines:[{line:0,qty:'1',uom:U.pc},{line:1,qty:'10',uom:U.kg}]});
   await deny('an order line without an item on line 1 before a price fault on line 2',
     invoice(ps,[rs2],[{line:0,qty:'1',price:'500',alloc:[[rs2.lines[0],'1',U.pc]]},{line:1,qty:'1',price:'61',alloc:[[rs2.lines[1],'1',U.kg]]}]),R.base,'invoice_lines[1]');}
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
  // the edge of the 8-place rule
  const pe=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'0.00000001'}]}),re2=await receipt(pe,{lines:[{qty:'10',uom:U.kg}]});
  o.nine_places=(await why(()=>plan(A.T,invoice(pe,[re2],[{qty:'0.1',price:'0.00000001',alloc:[[re2.lines[0],'0.1',U.kg]]}])))).out;
  ok(o.nine_places===R.round,'0.1 kg at 0.00000001 is 0.000000001 (9 places): HELD');
  ok((await plan(A.T,invoice(pe,[re2],[{qty:'1',price:'0.00000001',alloc:[[re2.lines[0],'1',U.kg]]}]))).totals.net==='0.00000001','1 kg at 0.00000001 is exact at 8 places: accepted');
  // an amount no journal line can hold (transaction_amount numeric(38,12), the 113 engine: below 10^26): its own refusal, for a line
  // and for net plus tax, each before the rounding hold
  const E16='10000000000000000',E10='10000000000',H15='5000000000000000',N16='9999999999999999';
  const px=await order({lines:[{item:I.nails,qty:E16,uom:U.kg,price:E10},{item:I.nails,qty:E16,uom:U.kg,price:E10},{item:I.nails,qty:'10',uom:U.kg,price:'0.333'},{item:I.nails,qty:'10',uom:U.kg,price:'0.333'}]});
  const rx=await receipt(px,{lines:[{line:0,qty:E16,uom:U.kg},{line:1,qty:E16,uom:U.kg},{line:2,qty:'10',uom:U.kg},{line:3,qty:'10',uom:U.kg}]});
  const nineAt=l=>({line:l,qty:'0.333333333',price:'0.333',alloc:[[rx.lines[l],'0.333333333',U.kg]]}),nineL=nineAt(2);
  const bigAt=l=>({line:l,qty:E16,price:E10,alloc:[[rx.lines[l],E16,U.kg]]});
  const line26=await why(()=>plan(A.T,invoice(px,[rx],[{line:0,qty:E16,price:E10,alloc:[[rx.lines[0],E16,U.kg]]}])));o.amount_line=line26.out;
  ok(line26.out===R.amount&&line26.detail==='invoice_lines[1]','10^16 kg at 10^10 is 10^26: amount out of range, named line');
  const tot26=await why(()=>plan(A.T,invoice(px,[rx],[{line:0,qty:H15,price:E10,alloc:[[rx.lines[0],H15,U.kg]]},{line:1,qty:H15,price:E10,alloc:[[rx.lines[1],H15,U.kg]]}])));o.amount_total=tot26.out;
  ok(tot26.out===R.amount&&tot26.detail==='totals','two lines of 5x10^25: net plus tax is out of range');
  ok((await plan(A.T,invoice(px,[rx],[{line:0,qty:H15,price:E10,alloc:[[rx.lines[0],H15,U.kg]]}]))).totals.net==='50000000000000000000000000','one line of 5x10^25 is inside the range');
  const taxed=await why(()=>plan(A.T,invoice(px,[rx],[{line:0,qty:N16,price:E10,tax:E10,alloc:[[rx.lines[0],N16,U.kg]]}])));o.amount_tax=taxed.out;
  ok(taxed.out===R.amount&&taxed.detail==='totals','net 10^26 - 10^10 plus tax 10^10 is 10^26: the tax counts in the total');
  const under=await why(()=>plan(A.T,invoice(px,[rx],[{line:0,qty:N16,price:E10,tax:'9999999999.99999999',alloc:[[rx.lines[0],N16,U.kg]]}])));
  ok(under.out==='OK'&&under.value.totals.gross==='99999999999999999999999999.99999999','one hundred-millionth below 10^26: accepted');
  const rangeFirst=await why(()=>plan(A.T,invoice(px,[rx],[nineL,{line:1,qty:E16,price:E10,alloc:[[rx.lines[1],E16,U.kg]]}])));o.range_before_rounding=rangeFirst.out;
  ok(rangeFirst.out===R.amount&&rangeFirst.detail==='invoice_lines[2]','an amount out of range on line 2 before a rounding hold on line 1');
  const totFirst=await why(()=>plan(A.T,invoice(px,[rx],[{line:0,qty:H15,price:E10,alloc:[[rx.lines[0],H15,U.kg]]},{line:1,qty:H15,price:E10,alloc:[[rx.lines[1],H15,U.kg]]},nineL])));
  ok(totFirst.out===R.amount&&totFirst.detail==='totals','a total out of range before a rounding hold on a later line');
  // of two offenders the first in document order is named (third review round)
  const twoBig=await why(()=>plan(A.T,invoice(px,[rx],[bigAt(0),bigAt(1)])));
  ok(twoBig.out===R.amount&&twoBig.detail==='invoice_lines[1]','two lines out of range: the first is named');
  const twoNine=await why(()=>plan(A.T,invoice(px,[rx],[nineAt(2),nineAt(3)])));o.two_rounding=twoNine.detail;
  ok(twoNine.out===R.round&&twoNine.detail==='invoice_lines[1]','two lines that need rounding: the first is named');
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
  const fact=async(d,tx=admin)=>(await plan(A.T,invoice(fx,[rf],[{qty:'10',price:'2',alloc:[[rf.lines[0],'10000',U.g]]}],{invoice_date:d}),tx)).posting_facts.period_at_invoice_date;
  ok(await fact('2025-12-31')===null,'the day before the period starts: none');
  ok((await fact('2026-01-01'))?.state==='OPEN'&&(await fact('2026-01-31'))?.state==='OPEN','the first and the last day of the period: reported');
  try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE id=${pid}`;await tx`SET LOCAL session_replication_role=origin`;
    o.closed=await fact('2026-01-10',tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
  ok(o.closed?.state==='CLOSED','a CLOSED period is reported as CLOSED (simulated, rolled back): a fact for the writer, which must refuse it');
  const p2=await order({supplier:TRADERS,entity:EA2,lines:[{item:I.paint,qty:'10',uom:U.ltr,price:'5'}]}),r2=await receipt(p2,{lines:[{qty:'10',uom:U.ltr,loc:STORE.loc}]});
  ok((await plan(A.T,invoice(p2,[r2],[{qty:'10',price:'5',alloc:[[r2.lines[0],'10',U.ltr]]}]))).posting_facts.period_at_invoice_date===null,"an order of the second legal entity: the first entity's period is not reported");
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
  const s1=session(),s2=session(),open=[];
  // session 1 plans, signals, and keeps its transaction open until released; every promise has a handler from the start
  const hold=(req,then)=>{let planned,release;const P=new Promise(r=>{planned=r;}),G=new Promise(r=>{release=r;});
    const done=why(()=>s1.begin(async tx=>{const p=await plan(A.T,req,tx);planned(true);await G;return then?then(p,tx):p;}));
    open.push(release);return {planned:Promise.race([P,done.then(()=>false)]),release,done};};
  const waiting=async()=>(await admin`SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory'`)[0].n;
  try{
    const mk=async(qty='10')=>{const po=await order({lines:[{item:I.flour,qty,uom:U.kg,price:'60'}]});return {po,r:await receipt(po,{lines:[{qty,uom:U.kg}]})};};
    const inv=(x,g,number)=>invoice(x.po,[x.r],[{qty:String(Number(g)/1000),price:'60',alloc:[[x.r.lines[0],g,U.g]]}],number?{invoice_number:number}:{});
    const second=req=>why(()=>s2.begin(async tx=>store(A.T,await plan(A.T,req,tx),tx)));
    // (a) one invoice sent twice at the same moment (a retry after a lost answer racing the first attempt)
    const a=await mk(),reqA=inv(a,'6000');
    const h1=hold(reqA,(p,tx)=>store(A.T,p,tx));ok(await h1.planned,'the first copy is planned and holds the order');
    const d2=second(reqA);o.dup_waiting=await until(async()=>await waiting()===1);ok(o.dup_waiting,'the second copy waits for the first (order lock)');
    h1.release();const d1=await h1.done,d=await d2;o.dup_first=d1.out;o.dup_second=d.out;
    ok(d1.out==='OK'&&d.out===R.dup,'the first is stored; the second copy is then a duplicate: 23505');
    ok((await admin`SELECT count(*)::int n FROM pur.invoice_match WHERE invoice_number=${reqA.invoice_number}`)[0].n===1,'exactly one match stored');
    // (b) two different invoices racing for the same remaining 4 kg
    const h2=hold(inv(a,'4000'),(p,tx)=>store(A.T,p,tx));ok(await h2.planned,'the first invoice is planned');
    const y2=second(inv(a,'4000'));ok(await until(async()=>await waiting()===1),'the second invoice waits for the first');
    h2.release();const y1=await h2.done,ry=await y2;o.race_first=y1.out;o.race_second=ry.out;
    ok(y1.out==='OK'&&ry.out===R.over,'the 4 kg were taken by the first: the second is refused');
    const [t]=await admin`SELECT sum(base_qty)::text q FROM pur.invoice_receipt_allocation WHERE receipt_line_id=${a.r.lines[0]}`;ok(t.q==='10.000000000000','10 kg received, 10 kg matched, never more');
    // (c) invoices of different orders do not wait for each other
    const b=await mk(),c=await mk();
    const h3=hold(inv(b,'1000'));ok(await h3.planned,'the first order is planned and its transaction stays open');
    const pc=why(()=>s2.begin(tx=>plan(A.T,inv(c,'1000'),tx)));
    o.independent=await Promise.race([pc.then(()=>true),sleep(3000).then(()=>false)]);o.waiting_c=await waiting();
    h3.release();const b1=await h3.done,c1=await pc;
    ok(o.independent&&o.waiting_c===0&&c1.out==='OK'&&c1.value.totals.net==='60','another order is planned while the first transaction is still open, without waiting');
    ok(b1.out==='OK'&&b1.value.totals.net==='60','the first finishes on its own');
    // (d) the same invoice number on two orders at the same moment: serialized by the invoice key lock
    const e=await mk(),f=await mk();
    const h4=hold(inv(e,'1000','INV-RACE-13'),(p,tx)=>store(A.T,p,tx));ok(await h4.planned,'the first order with the number is planned');
    const f2=second(inv(f,'1000','INV-RACE-13'));ok(await until(async()=>await waiting()===1),'the same invoice number on another order waits (invoice key lock)');
    h4.release();const e1=await h4.done,rf=await f2;o.key_race=rf.out;ok(e1.out==='OK'&&rf.out===R.dup,'and is then a duplicate: 23505');
    const h5=hold(inv(e,'1000','INV-RACE-14'),(p,tx)=>store(A.T,p,tx));ok(await h5.planned,'a first number is planned');
    const f3=why(()=>s2.begin(tx=>plan(A.T,inv(f,'1000','INV/RACE/14'),tx)));ok(await until(async()=>await waiting()===1),'a number that only resembles it waits too (the lock is on the loose key)');
    h5.release();await h5.done;const r3=await f3;o.similar_race=r3.out;ok(r3.out==='OK'&&r3.value.posting_facts.similar_bills.length===1,'and then names the bill it resembles');
  }finally{for(const r of open)r();await s1.end();await s2.end();}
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
  // a failure after the rows were written (by the test helper: the plan writes nothing; the real writer's rollback is PIP-10 of the posting suite)
  const before=await census();
  const boom=await why(()=>admin.begin(async tx=>{const p=await plan(A.T,req,tx);await store(A.T,p,tx);
    o.inside=(await tx`SELECT count(*)::int n FROM pur.invoice_receipt_allocation WHERE receipt_line_id = ANY(${r.lines}::uuid[])`)[0].n;throw new Error('synthetic failure after the write');}));
  o.failure=boom.out;o.after_failure=delta(before,await census());
  ok(o.inside===2&&boom.out==='synthetic failure after the write'&&empty(o.after_failure),'a failure after the test helper wrote the match rows: the transaction leaves nothing');
  ok(eq(await plan(A.T,req),p1),'and the same match can be planned again, unchanged');
  // a failure in the middle of the rows (the second allocation cannot be stored)
  const mid=await why(()=>admin.begin(async tx=>{const p=await plan(A.T,req,tx);p.lines[1].allocations[0].base_uom_id=uuid();await store(A.T,p,tx);}));
  o.mid_failure=mid.out;ok(mid.out.startsWith('23503:')&&empty(delta(before,await census())),'a foreign-key failure on the last row: nothing of the earlier rows survives');
  // stored once; the same invoice afterwards is a duplicate for the matcher (replaying the original answer is the writer's part, PIP-08)
  const m=await match(A.T,req);ok(Boolean(m.id)&&(await why(()=>plan(A.T,req))).out===R.dup,'once stored, the same invoice is a duplicate');
  const rr=await why(()=>admin.begin('isolation level repeatable read',tx=>plan(A.T,invoice(po,[r],[{line:0,qty:'1',price:'60',alloc:[[r.lines[0],'1000',U.g]]}]),tx)));
  o.repeatable_read=rr.out;ok(rr.out.startsWith('C1E03:'),'REPEATABLE READ is refused before anything is read');
});

// ======================================================================== what needs the admitted writer
notRun('PIM-15','the public command MatchSupplierInvoice is HELD (091) and stays HELD here. This suite proves the plan; the private writer is proven in tests/b04-pur-invoice-post-postgres.mjs (journal and payable PIP-04 / 05, replay PIP-08, closed period PIP-09, rollback PIP-10). What still needs the public command or another card:',[
  'authorization before field refusal, wrong scope and no grant (K-1 MatchSupplierInvoice HELD at 073; promotion through iam._promote_grantable_action with its K-5 work class)',
  'a grant revoked or expired between the request and the commit is refused (C-026: revalidate grants and policy at commit)',
  'one command receipt and one audit row per command; a retry with the same key returns the original receipt',
  'a real order and receipt: C-024 AuthorizePurchase r1 and C-025 RecordReceiptEvidence (K-149, lane L1)',
  'tax: carried by the plan, HELD by the writer until a tax card exists (K-144 (3))',
  'the base quantity a receipt line received is not stored (C-025, K-144 (6)); the plan derives it from conversion rows stamped at or before the instant the receipt was recorded; a publish still uncommitted while the receipt is first matched, or a clock set back, can still change it; the receipt writer must stamp created_at with clock_timestamp()',
]);
// the split of the evidence, once more, where the pinned not-run block carries it
H.OUT['PIM-15'].observed.simulated_cases=['PIM-05','PIM-06','PIM-07','PIM-07b','PIM-07c','PIM-08','PIM-09','PIM-10','PIM-11','PIM-12','PIM-13','PIM-14'];
H.OUT['PIM-15'].observed.acceptance=false;

await finish('b04_pim_postgres');
