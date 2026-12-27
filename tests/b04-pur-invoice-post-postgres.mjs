// B04 card W2 (#178, lane L2, C10-PURCHASE): the private posting writer of C-026 MatchSupplierInvoice, receipt key b04_pip_postgres.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain (116 the E2 stock engine, 117 the invoice
// match core, 118 this writer). The writer under test is api._post_supplier_invoice_match (migration 118): private, definer-only.
//
// TWO KINDS OF EVIDENCE, kept apart (observed.evidence on every case):
//   SHIPPED_SCHEMA        the database exactly as the migrations leave it. Orders and receipts are still held (091), so no invoice can be posted.
//   SIMULATED_ADMISSION   acceptance:false. After PIP-03 this suite drops, in THIS throwaway database only, the physical CHECK (false) of the
//                         four order and receipt tables and inserts synthetic orders and receipts as the owner, because their producers
//                         (AuthorizePurchase, RecordReceiptEvidence) are HELD. It also plays the receipt writer's stock side: one RECEIPT per
//                         receipt line through the REAL 116 engine at (the receipt's occurrence, 'pur.receipt_line:<line_no>'), which credits
//                         goods received not invoiced. Everything after that point is the real writer: the match rows, the journal through
//                         the real 113 engine and the open items are written by api._post_supplier_invoice_match and by nothing else.
//                         The lift is committed (the two-session cases need committed rows); the runner drops the database.
// Other direct synthetic rows, disclosed: legal entities, businesses, sites, locations, the profile version, the method definition (as in
// the 116 suite); C-311 SetBusinessItemProfile is promoted in this throwaway database only (the 116 suite precedent).
//
//   PIP-01  structure: the writer is SECURITY DEFINER, definer-owned, pinned search_path, no app / reader / PUBLIC EXECUTE; no K-1 and no K-5
//           row; exactly four physical holds fewer in the whole database, by name; each opened table has the producer guard, one INSERT policy
//           and a marker-bound SELECT policy; the ruled columns and keys (K-144); the public command is the 091 stub.
//   PIP-02  unarmed database: shape refusals first, then isolation level, marker, tenant; nothing written.
//   PIP-03  the shipped schema, armed: a complete request finds no order (none can exist); nothing written.
//   PIP-04  worked example (bakery raw materials): flour by the gram and sugar by the bag against a posted receipt; one balanced journal
//           (Dr goods received not invoiced / Cr payable), one open item, the exact rows, GRNI back to zero.
//   PIP-05  two branches, partial invoices: one invoice over two sites is four journal lines and two open items; every site balances on its
//           own; the second invoice takes the rest to the gram; one gram more is refused. Two receipts that credited two accounts give two
//           debit lines. A conversion published after the receipt changes nothing.
//   PIP-06  no fictitious payable: a receipt without its stock movement, reversed, returned, for another quantity, item, place or account
//           kind, dated after the invoice, or valued differently (K-140); each refused with the allocation named, nothing written; which fault
//           is named when two are present.
//   PIP-07  held where a rule is missing: tax, another currency, a share that is not exact at 8 places, more than 10000 allocations; and an
//           allocation in the base unit posts (K-144 (1)).
//   PIP-07b a mismatch is stored HELD, never posted (K-144 (4)): price, quantity, above the order, above the limit; no allocation, journal or
//           payable; it takes no quantity and does not hold its number; it replays; the corrected bill posts.
//   PIP-07c a number that resembles another bill's is stored HELD with that bill named (K-151); it posts when exactly those bills are
//           confirmed as other bills, not with one missing or one too many; strictly equal is refused whatever is confirmed.
//   PIP-08  idempotent replay: every field of the first result, nothing written, also after the master data changed; another basis, instant,
//           policy or payload on that occurrence is 23505; one bill however its number is typed; two concurrent callers make one effect.
//   PIP-09  period and accounts: no period, a CLOSED period, a payable account that is not an active liability of the entity, a due date
//           before the invoice date; each refused, nothing written.
//   PIP-10  one transaction: the caller fails after the post, the journal side refuses, the caller's own later statement fails; an independent
//           observer sees no partial effect; REPEATABLE READ refused.
//   PIP-11  concurrency: two invoices for the last units of one receipt line serialize, the second is refused when it may look; five racing
//           invoices of 3 against 10 commit exactly three.
//   PIP-11b goods and payable never part: a receipt already billed cannot be reversed; an invoice and the reversal of its receipt, in either
//           order and at the same time, never both take effect; a receipt that was not billed can still be reversed.
//   PIP-12  one writer per effect: a direct INSERT is refused for the owner, for the definer without the exact flag, for the flag without the
//           definer and for the app role; both INSERT policy conditions bite; update and delete are refused; no flag and no context survives.
//   PIP-13  synthetic never promoted: with a dead marker or in a copied database the writer refuses and the definer sees no row; a tenant
//           that is not ACTIVE is refused.
//   PIP-14  tenant and entity isolation: another tenant cannot post against this tenant's order or see its rows; an account of another
//           tenant or entity is refused.
//   PIP-15  the basis and the request: every malformed argument is 23514 before any read.
//   PIP-16  reconciliation of everything the cases above posted (it needs them): every journal balanced with two lines or more, every business
//           and site balanced inside every invoice journal, no GRNI debit above its receipt's credit on any receipt line, GRNI equals what was
//           received and not yet invoiced, the payable accounts equal the open items.
//   PIP-17  NOT_RUN with re-entry: what needs the public command, a reversal contract, and the held rules.
//
// Usage: node tests/b04-pur-invoice-post-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database] = process.argv;
const H=await harness('b04pip',['clerk','setter','other']);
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
// true once another session waits for an advisory lock in this database (polled, at most 5 s)
const blocked=async()=>{for(let i=0;i<200;i++){if((await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n)return true;await sleep(25);}return false;};
const SHIPPED='SHIPPED_SCHEMA',SIM='SIMULATED_ADMISSION of orders, receipts and the receipt stock movement (throwaway database only; acceptance:false); the invoice writer itself is real';

const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk','setter'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal'),pb:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId,POLICY_B=worlds.extra.pb.policyVersionId;
const R={
  invalid:'23514:supplier_invoice_post_invalid',request:'23514:supplier_invoice_request_invalid',
  unarmed:'55000:HELD: INVOICE_POST_NOT_ADMITTED: supplier invoices are posted only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))',
  po:'23503:supplier_invoice_po_unknown',dup:'23505:supplier_invoice_duplicate',conflict:'23505:supplier_invoice_effect_conflict',over:'23514:supplier_invoice_over_allocated',
  account:'23514:supplier_invoice_account_invalid',confirm:'23514:supplier_invoice_confirmation_mismatch',due:'23514:supplier_invoice_due_date_invalid',
  notPosted:'23514:supplier_invoice_receipt_not_posted',mismatch:'23514:supplier_invoice_receipt_movement_mismatch',reversed:'23514:supplier_invoice_receipt_reversed',
  fx:"55000:HELD: INVOICE_FX_HELD: an order in another currency than the entity's base currency needs the rate source and the FX storage; re-entry the FX rate rule",
  tax:'55000:HELD: INVOICE_TAX_HELD: a tax amount needs the input tax account and the tax rule version (B07); re-entry the tax posting rule',
  size:'55000:HELD: INVOICE_SIZE_HELD: an invoice of more than 10000 receipt allocations is not posted (K-144 (7)); re-entry the performance card for the Master size',
  returned:'23514:supplier_invoice_receipt_returned',early:'23514:supplier_invoice_posted_before_receipt',cond:'23514:supplier_invoice_receipt_condition',
  billed:'55000:HELD: INVOICED_RECEIPT_REVERSAL_HELD: a supplier invoice is matched against this receipt; goods already billed go back through a supplier return and its credit note (C-205, C-298), not through a reversal of the receipt',
  variance:'55000:HELD: INVOICE_PRICE_VARIANCE_HELD: the invoiced value differs from what the receipt credited to goods received not invoiced; the price variance rule is undecided (K-140); re-entry that rule and its account',
  rounding:'55000:HELD: INVOICE_ROUNDING_HELD: an allocation whose share of its line amount is not exact at 8 places needs the undecided rounding rule (K-141); re-entry the approved rounding rule and its account',
  guard:t=>`55000:HELD: ${t} is produced only by its B04 ${t==='fin.open_item'?'S3':'S7'} writer (D-30)`,
  stub:'55000:HELD: POSTING_NOT_ADMITTED: MatchSupplierInvoice produces a FIN journal, payable, receivable or allocation effect; it may post only through the private api._post_native_journal in its own locked transaction with its typed native basis (MC04 combined ruling 2026-12-11 Q-2(i)), and no journal producer is admitted; re-entry B04 admission: the native journal route, the owning writer and its effect kind K-3 handover on 058',
};
const OPENED=['pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation','fin.open_item'];
const HELD4=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line'];
// orders and receipts are opened by the goods receipt stack (E4) for its own two commands; this suite runs before and after it, and still writes its
// order and receipt fixtures directly: with triggers off (the producer guard), every constraint of the tables stays in force
const E4=(await admin`SELECT to_regprocedure('api._goods_receipt_plan(uuid,jsonb,timestamptz)') IS NOT NULL x`)[0].x;
const PUB=(await admin`SELECT state='SUPPORTED' x FROM iam.grantable_action WHERE action_key='MatchSupplierInvoice'`)[0].x;   // the public command (C-026) is admitted by its own migration and has its own suite
const direct=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;return f(tx);});
const receiptLine=(tx,row)=>tx`INSERT INTO pur.receipt_line ${tx(E4?row:(({base_qty,...r})=>r)(row))}`;
const perUnit=u=>({[U.g]:0.001,[U.sack]:50,[U.bag]:25,[U.tin]:4})[u]??1;   // base units in one received unit, as the conversions published below
const SIG='api._post_supplier_invoice_match(uuid,uuid,uuid,timestamptz,jsonb,jsonb)';
const iso=d=>d.toISOString().slice(0,10);
const TODAY=iso(new Date()),DUE=iso(new Date(Date.now()+30*86_400_000));

// the writer, called as the owner (it runs as c10_definer)
let AT0=new Date();let tick=0;const at=()=>new Date(AT0.getTime()+(++tick)*60_000).toISOString();
const ctx={};
const post=({T=A.T,o,policy=POLICY,when,req,basis},tx=admin)=>
  tx`SELECT api._post_supplier_invoice_match(${T}::uuid,${o}::uuid,${policy}::uuid,${when??at()}::timestamptz,${req===null?null:tx.json(req)}::jsonb,${basis===null?null:tx.json(basis??{payable_account_id:ctx.AP,due_date:DUE})}::jsonb) AS r`.then(r=>r[0].r);
const REQ=(over={})=>({po_id:uuid(),supplier_id:uuid(),invoice_number:'INV-PIP-0001',invoice_date:TODAY,currency:'XTS',receipt_ids:[uuid()],
  invoice_lines:[{po_line_id:uuid(),qty:'100',unit_price:'55.5',tax_amount:'0',receipt_allocations:[{receipt_line_id:uuid(),quantity:'100000',uom_id:uuid()}]}],...over});

// ======================================================================== structure (the database as migrated)
await test('PIP-01',async(o,ok)=>{
  o.evidence=SHIPPED;
  [o.fn]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.oid=${SIG}::regprocedure`;
  ok(eq(o.fn,{def:true,owner:'c10_definer',cfg:'{"search_path=pg_catalog, pg_temp"}',vol:'v',app:false,reader:false,pub:false,definer:true}),
    'the writer: SECURITY DEFINER, owned by c10_definer, pinned search_path, VOLATILE, no app, reader or PUBLIC EXECUTE');
  o.guards=await admin`SELECT p.proname n, p.prosecdef def, p.provolatile vol, p.proconfig::text cfg, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub
    FROM pg_proc p WHERE p.oid IN ('pur.guard_w2_invoice_writer_insert()'::regprocedure,'pur.guard_w2_invoiced_receipt()'::regprocedure) ORDER BY 1`;
  ok(eq(o.guards,['guard_w2_invoice_writer_insert','guard_w2_invoiced_receipt'].map(n=>({n,def:false,vol:'v',cfg:'{"search_path=pg_catalog, pg_temp"}',pub:false}))),'both guards are SECURITY INVOKER and VOLATILE with a pinned search_path and no PUBLIC EXECUTE');
  o.reversal_guard=(await admin`SELECT pg_get_triggerdef(oid) d FROM pg_trigger WHERE tgrelid='inv.movement'::regclass AND tgname='guard_w2_invoiced_receipt' AND tgenabled='O'`)[0]?.d;
  ok(/BEFORE INSERT ON inv\.movement FOR EACH ROW/.test(o.reversal_guard??''),'the reversal guard stands on every inserted stock movement');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler='_post_supplier_invoice_match'`)[0].n;
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='MatchSupplierInvoice'`)[0].n;
  ok(o.k1===0&&o.k5===(PUB?1:0),'no K-1 and no K-5 row: the writer is not a command');
  [o.cmd]=await admin`SELECT subject_kind,handler,handler_migration,state FROM iam.grantable_action WHERE action_key='MatchSupplierInvoice'`;
  o.stub=(await admin`SELECT md5(prosrc) m FROM pg_proc WHERE oid='api.match_supplier_invoice(text,uuid,jsonb,text)'::regprocedure`)[0].m;
  ok(PUB||eq(o.cmd,{subject_kind:'MONETARY',handler:'match_supplier_invoice',handler_migration:'073',state:'HELD'})&&o.stub==='e8b673d78d356cb85feefadeada80eba',
    'MatchSupplierInvoice stays K-1 HELD at 073 and api.match_supplier_invoice is the 091 stub, byte for byte');
  o.unheld_pur=(await admin`SELECT c.oid::regclass::text t FROM pg_class c WHERE c.relnamespace='pur'::regnamespace AND c.relkind='r'
      AND NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.conname LIKE '%\_unadmitted')`).map(r=>r.t).sort();
  ok(eq(o.unheld_pur,[...(E4?HELD4:[]),'pur.invoice_match','pur.invoice_match_line',...(await admin`SELECT to_regclass('pur.invoice_match_resolution') t`)[0].t?['pur.invoice_match_resolution']:[],...(await admin`SELECT to_regclass('pur.direct_note_withdrawal') t`)[0].t?['pur.direct_note_withdrawal']:[],...(await admin`SELECT to_regprocedure('api._supplier_return_plan(uuid,jsonb,timestamptz)') p`)[0].p?['pur.supplier_return','pur.supplier_return_line']:[],...(await admin`SELECT to_regprocedure('api._supplier_credit_plan(uuid,jsonb)') p`)[0].p?['pur.supplier_credit_line','pur.supplier_credit_note']:[],...(await admin`SELECT to_regprocedure('api._supplier_credit_reversal_plan(uuid,jsonb)') p`)[0].p?['pur.supplier_credit_reversal']:[],'pur.invoice_receipt_allocation','pur.manual_demand','pur.purchase_request','pur.purchase_request_line'].sort()),
    'of the pur.* tables only the three match tables (118), the three 103 tables and, since 268 and 269, the return to a supplier and its credit note are without a physical hold');
  o.fin_holds=(await admin`SELECT conrelid::regclass::text t FROM pg_constraint WHERE conrelid = ANY(${['fin.open_item','fin.open_item_allocation']}::regclass[]) AND conname LIKE '%\_unadmitted'`).map(r=>r.t);
  ok(eq(o.fin_holds,[]),'fin.open_item (118) and fin.open_item_allocation (119) are opened');
  // the ruled storage (K-144 (1), (4), (5))
  o.cons=Object.fromEntries((await admin`SELECT conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname IN
    ('invoice_receipt_allocation_identity','invoice_match_state_known','invoice_match_held_has_reason','invoice_match_one_per_occurrence','invoice_match_key1')`).map(r=>[r.n,r.d]));
  ok(eq(o.cons,{invoice_receipt_allocation_identity:'CHECK (((conversion_version_ref IS NULL) = (uom_id = base_uom_id)))',invoice_match_state_known:"CHECK ((state = ANY (ARRAY['MATCHED'::text, 'HELD'::text])))",
    invoice_match_held_has_reason:"CHECK (((state = 'HELD'::text) = (hold_reason IS NOT NULL)))",invoice_match_one_per_occurrence:'UNIQUE (tenant_id, occurrence_id)'}),
    'no conversion row exactly for a same-unit allocation; MATCHED or HELD, a reason exactly when HELD; one invoice per occurrence; the as-written key is gone');
  o.once=(await admin`SELECT pg_get_indexdef('pur.invoice_match_number_once'::regclass) d`)[0].d;
  ok(o.once.startsWith('CREATE UNIQUE INDEX')&&o.once.includes('(tenant_id, supplier_id, api._invoice_number_key(invoice_number))')&&o.once.endsWith("WHERE (state = 'MATCHED'::text)"),'one MATCHED invoice per supplier and strict number key (K-151)');
  o.similar=(await admin`SELECT pg_get_indexdef('pur.invoice_match_number_similar'::regclass) d`)[0].d;ok(o.similar.startsWith('CREATE INDEX')&&o.similar.includes('api._invoice_number_loose_key(invoice_number)'),'the loose key is indexed, not unique');
  o.order=(await admin`SELECT tgname n FROM pg_trigger WHERE tgrelid='fin.open_item'::regclass AND NOT tgisinternal AND tgtype & 7 = 7 ORDER BY tgname`).map(r=>r.n);
  ok(eq(o.order,['a_guard_b04_producer','check_b04_open_item','check_customer_advance','check_w4_cash_ledger_use']),'on fin.open_item the producer guard fires before 087\'s own check');
  o.tables=await admin`SELECT c.oid::regclass::text t, c.relrowsecurity AND c.relforcerowsecurity forced,
      (SELECT pg_get_triggerdef(g.oid) FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname IN ('guard_b04_producer','a_guard_b04_producer') AND g.tgenabled='O') guard,
      has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd, has_table_privilege('c10_definer',c.oid,'DELETE') del,
      has_table_privilege('c10_app_writer',c.oid,'SELECT') app_r, has_table_privilege('c10_app_writer',c.oid,'INSERT') app_w,
      (SELECT jsonb_object_agg(q.polname, coalesce(pg_get_expr(q.polqual,q.polrelid),pg_get_expr(q.polwithcheck,q.polrelid))) FROM pg_policy q WHERE q.polrelid=c.oid) pol
    FROM pg_class c WHERE c.oid = ANY(${OPENED}::regclass[])`;
  const MARK='((tenant_id = aud.rls_tenant()) AND (sas.live_synthetic_marker() IS NOT NULL))';
  // since K-203 these select policies ask for the marker once per statement (the form of 122); the rows they admit are the same
  const ONCE=MARK.replace('sas.live_synthetic_marker()','( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)');
  ok(o.tables.length===4&&o.tables.every(x=>x.forced&&x.ins&&!x.upd&&!x.del&&!x.app_r&&!x.app_w&&eq(x.pol,{c10_definer_select:ONCE,c10_definer_insert:MARK})
      &&x.guard?.includes('BEFORE INSERT')&&x.guard.includes('FOR EACH ROW')&&x.guard.includes(x.t==='fin.open_item'?`pay.guard_w3_payment_writer_insert('S3', 'and W2')`:`pur.guard_w2_invoice_writer_insert('S7')`)),
    'each of the four opened tables: forced row security, the producer guard before every inserted row, INSERT for the definer only (no update, no delete), one insert and one select policy bound to tenant and live marker, nothing for the app role');
  o.held4=(await admin`SELECT conrelid::regclass::text t FROM pg_constraint WHERE conrelid = ANY(${HELD4}::regclass[]) AND conname LIKE '%\_unadmitted'`).map(r=>r.t).sort();
  ok(eq(o.held4,E4?[]:[...HELD4].sort()),'orders, order lines, receipts and receipt lines: CHECK (false), or opened by E4');
  o.rows=(await admin`SELECT (SELECT count(*)::int FROM pur.invoice_match) m,(SELECT count(*)::int FROM fin.open_item) i,(SELECT count(*)::int FROM pur.purchase_order) po`)[0];
  ok(o.rows.m===0&&o.rows.i===0&&o.rows.po===0,'no order, match or open item exists');
});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('PIP-02',async(o,ok)=>{
  o.evidence=SHIPPED;o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const O=uuid(),basis={payable_account_id:uuid(),due_date:DUE};
  const a=await nw(()=>post({o:O,req:REQ(),basis:{due_date:DUE}}));o.basis=a.out;ok(a.out===R.invalid&&empty(a.changed),'a basis without the payable account: 23514 first, nothing written');
  const b=await nw(()=>post({o:O,req:{...REQ(),currency:'xts'},basis}));o.request=b.out;ok(b.out===R.request&&empty(b.changed),'a malformed Master request: 23514 before the marker check');
  const big=REQ();big.invoice_lines=Array.from({length:11},(_,i)=>({...big.invoice_lines[0],receipt_allocations:Array.from({length:i<10?1000:1},()=>({receipt_line_id:'x'}))}));
  const z=await nw(()=>post({o:O,req:big,basis:null}));o.size=z.out;ok(z.out===R.size&&empty(z.changed),'10001 allocations: held before anything is read or normalized, even before the basis');
  big.invoice_lines.pop();ok((await refusal(()=>post({o:O,req:big,basis})))===R.request,'10000 allocations pass the size check (and are then malformed here)');
  const rr=await refusal(()=>admin.begin('isolation level repeatable read',tx=>post({o:O,req:REQ(),basis},tx)));ok(rr.startsWith('C1E03:'),'REPEATABLE READ is named before the missing marker');
  ok((await refusal(()=>post({T:uuid(),o:O,req:REQ(),basis})))===R.unarmed,'the missing marker is named before an unknown tenant');
  const c=await nw(()=>post({o:O,req:REQ(),basis}));o.unarmed=c.out;ok(c.out===R.unarmed&&empty(c.changed),'no live marker: 55000 INVOICE_POST_NOT_ADMITTED, nothing written');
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
await test('PIP-03',async(o,ok)=>{
  o.evidence=SHIPPED;
  const x=await nw(()=>post({o:uuid(),req:REQ()}));o.no_order=x.out;ok(x.out===R.po&&empty(x.changed),'a complete request: no such order (none can exist while AuthorizePurchase is HELD), nothing written');
  const e1=await refusal(()=>w`SELECT api._post_supplier_invoice_match(${A.T}::uuid,${uuid()}::uuid,${POLICY}::uuid,now(),${w.json(REQ())}::jsonb,${w.json({payable_account_id:ctx.AP,due_date:DUE})}::jsonb)`);
  o.app=e1;ok(e1.startsWith('42501:'),'the app role cannot execute the writer');
  const e2=await refusal(()=>as('clerk',tx=>tx`SELECT api._post_supplier_invoice_match(${A.T}::uuid,${uuid()}::uuid,${POLICY}::uuid,now(),${tx.json(REQ())}::jsonb,${tx.json({payable_account_id:ctx.AP,due_date:DUE})}::jsonb)`));
  ok(e2.startsWith('42501:'),'a bound subject cannot either');
  const pub=await nw(()=>as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json(REQ())},${key('msi')})`));
  o.public=pub.out;ok(pub.out===(PUB?'42501:authority held':R.stub)&&empty(pub.changed),'the public command (no such order, once it is admitted) is still HELD with its 091 reason, nothing written');
});

// ======================================================================== SIMULATED ADMISSION of orders and receipts (this throwaway database only)
for(const t of HELD4)await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${t.split('.')[1]}_unadmitted`);
let nOrder=0;
const order=({X=A,supplier=MILLS,entity=EA,currency='XTS',state='PART_RECEIVED',limit='1000000000',lines})=>direct(async tx=>{const id=uuid(),ids=[];let n=0;
  await tx`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
    VALUES (${id},${X.T},1,now(),now(),${supplier},${entity},${'PO-PIP-'+(++nOrder)},${currency},${limit},${state})`;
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
    await direct(tx=>receiptLine(tx,{id:lid,tenant_id:X.T,parent_id:id,line_no:++n,po_line_id:po.lines[l.line??0],qty_received:l.qty,uom_id:l.uom,location_id:l.loc??MAIN.loc,condition:l.condition??'ACCEPTED',base_qty}));}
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
const reverse=async(r,i=0,tx=admin)=>tx`SELECT api._post_stock_movement(${r.po.X.T}::uuid,${await occ(r.po.X.T,tx)}::uuid,'undo',${POLICY}::uuid,${at()}::timestamptz,NULL::jsonb,${r.moves[i].movement_id}::uuid) AS r`.then(x=>x[0].r);
const send=async(req,o2={},tx=admin)=>post({o:o2.o??await occ(o2.T??A.T,tx),req,...o2},tx);
// a simple case used by many tests: 10 kg of an item at MAIN, received and posted, invoiced by the gram
// second: another line of the same receipt, so that the order stays part received when the first line is reversed (E4 derives the order's state)
const simple=async({item=I.nails,qty='10',price='60',loc=MAIN.loc,posted=true,second=false}={})=>{const more=second?[{item,qty:'1',uom:U.kg,price}]:[];
  const po=await order({lines:[{item,qty,uom:U.kg,price},...more]});
  const r=await receive(po,{posted,lines:[{qty,uom:U.kg,loc,val:String(Number(qty)*Number(price))},...more.map(m=>({line:1,qty:m.qty,uom:U.kg,loc,val:price}))]});if(second&&!posted)await stock(r,1);
  return {po,r,inv:(g=String(Number(qty)*1000),over={})=>invoice(po,[r],[{qty:String(Number(g)/1000),price,alloc:[[r.lines[0],g,U.g]]}],over)};};

// ======================================================================== the worked example
await test('PIP-04',async(o,ok)=>{
  o.evidence=SIM;
  // 100 kg of flour at 55.5 and 40 bags of sugar (25 kg each) at 3000 a bag, received at the bakery's main shop
  const po=await order({state:'RECEIVED',lines:[{item:I.flour,qty:'100',uom:U.kg,price:'55.5'},{item:I.sugar,qty:'40',uom:U.bag,price:'3000'}]});
  const r=await receive(po,{lines:[{line:0,qty:'100',uom:U.kg,val:'5550'},{line:1,qty:'40',uom:U.bag,val:'120000'}]});
  o.receipt_moves=r.moves.map(m=>[m.qty,m.value]);ok(eq(o.receipt_moves,[['100','5550'],['1000','120000']]),'the receipt posted 100 kg worth 5550 and 1000 kg (40 bags) worth 120000');
  const b0={ap:Number(await bal(ctx.AP))};ok(await bal(ctx.GRNI)==='-125550'&&await bal(ctx.INV)==='125550','before the invoice: inventory 125550 debit, goods received not invoiced 125550 credit');
  const req=invoice(po,[r],[{line:0,qty:'100',price:'55.5',alloc:[[r.lines[0],'100000',U.g]]},{line:1,qty:'40',price:'3000',alloc:[[r.lines[1],'40',U.bag]]}]);
  const O=await occ(),when=at();let res;const t0=Date.now();
  const x=await nw(async()=>{res=await post({o:O,when,req});});const t1=Date.now();o.changed=x.changed;o.result=res;
  ok(x.out==='OK'&&same(x.changed,{'pur.invoice_match':1,'pur.invoice_match_line':2,'pur.invoice_receipt_allocation':2,'fin.journal':1,'fin.journal_line':2,'fin.open_item':1}),
    'one call writes exactly: 1 match, 2 lines, 2 allocations, 1 journal of 2 lines, 1 open item; nothing else (no receipt, audit or effect row)');
  ok(res.replayed===false&&eq(res.totals,{net:'125550',tax:'0',gross:'125550'})&&res.open_items.length===1&&res.open_items[0].amount==='125550'
    &&res.open_items[0].business_id===BAKERY&&res.open_items[0].site_id===MAIN.site,'the result: net 125550 (100 x 55.5 + 40 x 3000), one open item of 125550 at the bakery main shop');
  ok(eq(Object.keys(res).sort(),['hold_reason','journal_ids','match_id','open_item_ids','open_items','payload_hash','replayed','state','totals'])&&res.journal_ids.length===1
    &&eq(res.open_item_ids,res.open_items.map(i=>i.open_item_id)),'the result carries the Master result fields match_id, journal_ids and open_item_ids');
  ok(res.state==='MATCHED'&&res.hold_reason===null&&res.payload_hash===(await admin`SELECT api._payload_hash(api._supplier_invoice_request(${admin.json(req)}::jsonb))::text h`)[0].h,'MATCHED, and the payload hash is the hash of the canonical request');
  o.stamps=await admin`SELECT extract(epoch FROM created_at)*1000 c, created_at=updated_at same FROM pur.invoice_match WHERE id=${res.match_id}
    UNION ALL SELECT extract(epoch FROM created_at)*1000, created_at=updated_at AND version=1 FROM fin.open_item WHERE id=${res.open_items[0].open_item_id}`;
  ok(o.stamps.length===2&&o.stamps.every(x=>x.same&&Number(x.c)>t0-2000&&Number(x.c)<t1+2000),'the match and the open item are stamped with the time of the call, version 1');
  o.lines=await lines(res.journal_ids[0]);
  ok(eq(o.lines,[{line_no:1,account_id:ctx.GRNI,dr:'125550',cr:'0',business_id:BAKERY,site_id:MAIN.site,currency:'XTS'},
                 {line_no:2,account_id:ctx.AP,dr:'0',cr:'125550',business_id:BAKERY,site_id:MAIN.site,currency:'XTS'}]),
    'the journal: Dr goods received not invoiced 125550, Cr payable 125550, both at the bakery main shop');
  [o.journal]=await admin`SELECT entity_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posting_route,original_journal_id,posted_at FROM fin.journal WHERE id=${res.journal_ids[0]}`;
  ok(o.journal.entity_id===EA&&o.journal.occurrence_id===O&&o.journal.effect_kind==='FIN_JOURNAL'&&o.journal.effect_slot==='pur.invoice_match:'+res.payload_hash
    &&o.journal.policy_version_id===POLICY&&o.journal.posting_route==='SUBLEDGER'&&o.journal.original_journal_id===null&&new Date(o.journal.posted_at).toISOString()===when,
    'the journal: the SUBLEDGER route, the caller\'s occurrence, policy and instant, effect slot pur.invoice_match:<payload hash>');
  [o.match]=await admin`SELECT supplier_id,entity_id,invoice_number,invoice_date::text d,currency,state,version::int version FROM pur.invoice_match WHERE id=${res.match_id}`;
  ok(eq(o.match,{supplier_id:MILLS,entity_id:EA,invoice_number:req.invoice_number,d:TODAY,currency:'XTS',state:'MATCHED',version:1}),
    'T-327: the supplier, entity, number, date and currency of the invoice, state MATCHED');
  o.stored=await admin`SELECT l.line_no::int n, l.po_line_id, trim_scale(l.qty)::text qty, trim_scale(l.unit_price)::text price, trim_scale(l.tax_amount)::text tax, l.receipt_line_ids rl,
      a.receipt_line_id, trim_scale(a.base_qty)::text base, a.base_uom_id, a.uom_id u, a.conversion_version_ref cv, a.occurrence_id
    FROM pur.invoice_match_line l JOIN pur.invoice_receipt_allocation a ON a.invoice_line_id=l.id WHERE l.parent_id=${res.match_id} ORDER BY l.line_no`;
  ok(eq(o.stored,[{n:1,po_line_id:po.lines[0],qty:'100',price:'55.5',tax:'0',rl:[r.lines[0]],receipt_line_id:r.lines[0],base:'100',base_uom_id:U.kg,u:U.g,cv:CV.g,occurrence_id:O},
                  {n:2,po_line_id:po.lines[1],qty:'40',price:'3000',tax:'0',rl:[r.lines[1]],receipt_line_id:r.lines[1],base:'1000',base_uom_id:U.kg,u:U.bag,cv:CV.sugarBag,occurrence_id:O}]),
    'T-328 / T-329: the invoiced quantities and prices, 100 kg by the gram row and 1000 kg by sugar\'s own bag row, on the caller\'s occurrence');
  [o.item]=await admin`SELECT i.entity_id,i.party_id,i.due_date::text due,trim_scale(i.original_amount)::text amt,i.currency,i.state,x.account_id,trim_scale(x.credit_base)::text cr
    FROM fin.open_item i JOIN fin.journal_line x ON x.id=i.journal_line_id WHERE i.id=${res.open_items[0].open_item_id}`;
  ok(eq(o.item,{entity_id:EA,party_id:MILLS,due:DUE,amt:'125550',currency:'XTS',state:'OPEN',account_id:ctx.AP,cr:'125550'}),'the open item: the supplier\'s payable of 125550 on the journal\'s credit line, due as given, OPEN');
  o.after={grni:await bal(ctx.GRNI),ap:await bal(ctx.AP),inv:await bal(ctx.INV)};
  ok(eq(o.after,{grni:'0',ap:'-125550',inv:'125550'}),'after the invoice: goods received not invoiced is back to zero, the payable is 125550 credit, inventory unchanged');
});

// ======================================================================== two branches, partial invoices
await test('PIP-05',async(o,ok)=>{
  o.evidence=SIM;
  const po=await order({supplier:TRADERS,lines:[{item:I.flour,qty:'200',uom:U.kg,price:'55.5'}]});
  const r1=await receive(po,{lines:[{qty:'120',uom:U.kg,loc:MAIN.loc,val:'6660'}]}),r2=await receive(po,{lines:[{qty:'80',uom:U.kg,loc:BRANCH.loc,val:'4440'}]});
  const g0={main:await bal(ctx.GRNI,{site:MAIN.site}),branch:await bal(ctx.GRNI,{site:BRANCH.site})};
  // invoice 1: all 120 kg of the main shop and 30 kg of the branch
  const a=await send(invoice(po,[r1,r2],[{qty:'150',price:'55.5',alloc:[[r1.lines[0],'120000',U.g],[r2.lines[0],'30000',U.g]]}]));
  o.first=await lines(a.journal_ids[0]);
  const want=[[ctx.GRNI,MAIN.site,'6660','0'],[ctx.GRNI,BRANCH.site,'1665','0'],[ctx.AP,MAIN.site,'0','6660'],[ctx.AP,BRANCH.site,'0','1665']];
  ok(o.first.length===4&&want.every(([acc,s,dr,cr])=>o.first.some(l=>l.account_id===acc&&l.site_id===s&&l.dr===dr&&l.cr===cr&&l.business_id===BAKERY)),
    'one invoice over two sites: Dr GRNI 6660 main and 1665 branch, Cr payable 6660 main and 1665 branch');
  ok(o.first.slice(0,2).every(l=>l.cr==='0')&&o.first.slice(2).every(l=>l.dr==='0'),'debits first, then credits');
  o.items=a.open_items.map(i=>[i.site_id===MAIN.site?'main':'branch',i.amount]).sort();
  ok(eq(o.items,[['branch','1665'],['main','6660']])&&a.totals.net==='8325','two open items, one per site: 6660 and 1665; net 8325');
  o.per_site=await admin`SELECT site_id, trim_scale(sum(debit_base))::text dr, trim_scale(sum(credit_base))::text cr FROM fin.journal_line WHERE journal_id=${a.journal_ids[0]} GROUP BY site_id`;
  ok(o.per_site.length===2&&o.per_site.every(s=>s.dr===s.cr),'inside the invoice journal each site balances on its own');
  // invoice 2: the remaining 50 kg of the branch; one gram more is refused
  const over=await nw(async()=>send(invoice(po,[r2],[{qty:'50.001',price:'55.5',alloc:[[r2.lines[0],'50001',U.g]]}])));
  o.over=over.out;ok(over.out===R.over&&same(over.changed,{'ops.occurrence':1}),'one gram more than the branch still has: refused, only the test\'s own occurrence remains');
  const b=await send(invoice(po,[r2],[{qty:'50',price:'55.5',alloc:[[r2.lines[0],'50000',U.g]]}]));
  ok(b.totals.net==='2775'&&b.open_items.length===1&&b.open_items[0].site_id===BRANCH.site,'the second invoice takes the remaining 50 kg of the branch: 2775, one open item');
  o.grni={main:await bal(ctx.GRNI,{site:MAIN.site}),branch:await bal(ctx.GRNI,{site:BRANCH.site})};
  ok(Number(o.grni.main)-Number(g0.main)===6660&&Number(o.grni.branch)-Number(g0.branch)===4440,'what the two receipts credited to GRNI (6660 and 4440) is debited back exactly, site by site');
  const none=await nw(async()=>send(invoice(po,[r1],[{qty:'0.001',price:'55.5',alloc:[[r1.lines[0],'1',U.g]]}])));
  ok(none.out===R.over&&same(none.changed,{'ops.occurrence':1}),'a fully invoiced receipt line takes nothing more');
  // two receipt lines at one site that credited two different accounts: two debit lines, one payable
  const p2=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'},{item:I.sugar,qty:'10',uom:U.kg,price:'70'}]});
  const q=await receive(p2,{posted:false,lines:[{line:0,qty:'10',uom:U.kg,val:'600'},{line:1,qty:'10',uom:U.kg,val:'700'}]});await stock(q,0);await stock(q,1,{off:ctx.AP_OTHER});
  const c=await send(invoice(p2,[q],[{line:0,qty:'10',price:'60',alloc:[[q.lines[0],'10000',U.g]]},{line:1,qty:'10',price:'70',alloc:[[q.lines[1],'10000',U.g]]}]));
  o.two_accounts=(await lines(c.journal_ids[0])).map(l=>[l.account_id===ctx.GRNI?'grni':l.account_id===ctx.AP_OTHER?'other':l.account_id===ctx.AP?'ap':'?',l.dr,l.cr]).sort();
  ok(eq(o.two_accounts,[['ap','0','1300'],['grni','600','0'],['other','700','0']]),'each receipt is cleared on the account it credited: Dr 600 and Dr 700, Cr payable 1300');
  // a conversion published after the receipt does not change what was received
  const p3=await order({lines:[{item:I.sugar,qty:'4',uom:U.bag,price:'3000'}]}),r3=await receive(p3,{lines:[{qty:'4',uom:U.bag,val:'12000'}]});
  await conv('setter',A,U.bag,U.kg,'26','1',I.sugar);
  const d=await send(invoice(p3,[r3],[{qty:'4',price:'3000',alloc:[[r3.lines[0],'4',U.bag]]}]));ok(d.totals.net==='12000','4 bags received at 25 kg are billed at 25 kg although the bag is 26 kg by now: 12000');
});

// ======================================================================== no fictitious payable
await test('PIP-06',async(o,ok)=>{
  o.evidence=SIM;
  const refused=async(label,want,x,detailOf)=>{const d=await why(()=>send(x.inv()));const n=await nw(()=>send(x.inv()));o[label]=d.out;
    ok(d.out===want&&d.detail==='invoice_lines[1] receipt_line '+(detailOf??x.r.lines[0])&&same(n.changed,{'ops.occurrence':1}),label+': '+want.split(':').slice(1,2).join('')+', the allocation named, nothing written');};
  const a=await simple({posted:false});await refused('a receipt whose stock was never posted',R.notPosted,a);
  await stock(a.r,0);const fine=await send(a.inv());ok(fine.replayed===false&&fine.totals.net==='600','once its stock movement exists the same receipt is invoiced: 600');
  const b=await simple({second:true});await reverse(b.r);
  await refused('a receipt whose stock movement was reversed',R.reversed,b);
  const c=await simple({posted:false});await stock(c.r,0,{qty:'9',val:'540'});await refused('a stock movement for another quantity than the receipt line',R.mismatch,c);
  const d=await simple({posted:false});await stock(d.r,0,{loc:BRANCH.loc});await refused('a stock movement into another location than the receipt line',R.mismatch,d);
  const e=await simple({posted:false});await stock(e.r,0,{slot:'pur.receipt_line:2'});await refused('a stock movement under another receipt line\'s slot',R.notPosted,e);
  const f=await simple({posted:false});await stock(f.r,0,{off:ctx.AP});await refused('a receipt that credited the payable account itself',R.account,f);
  const g=await simple({posted:false});await stock(g.r,0,{val:'599.99'});await refused('a receipt valued a cent below the invoice (price variance)',R.variance,g);
  const h=await simple({posted:false});await stock(h.r,0,{val:'600.01'});await refused('a receipt valued a cent above the invoice (price variance)',R.variance,h);
  // an issue is never a receipt: the slot of the receipt line holds an ISSUE of other stock
  const i=await simple({posted:false});await simple({item:I.nails,qty:'50'});
  await admin`SELECT api._post_stock_movement(${A.T}::uuid,${i.r.occ}::uuid,'pur.receipt_line:1',${POLICY}::uuid,${at()}::timestamptz,
    ${admin.json({direction:'ISSUE',entity_id:EA,business_id:BAKERY,location_id:MAIN.loc,item_id:I.nails,qty:'10',uom_id:U.kg,inventory_account_id:ctx.INV,offset_account_id:ctx.GRNI,method_version_ref:ctx.MREF})}::jsonb,NULL::uuid)`;
  await refused('an issue under the receipt line\'s slot',R.mismatch,i);
  const raw=(r2,req,original=null)=>admin`SELECT api._post_stock_movement(${A.T}::uuid,${r2.occ}::uuid,'pur.receipt_line:1',${POLICY}::uuid,${at()}::timestamptz,${req===null?null:admin.json(req)}::jsonb,${original}::uuid)`;
  const mv={direction:'RECEIPT',entity_id:EA,business_id:BAKERY,location_id:MAIN.loc,item_id:I.sugar,qty:'10',uom_id:U.kg,inventory_account_id:ctx.INV,offset_account_id:ctx.GRNI,method_version_ref:ctx.MREF,value:'600'};
  const j=await simple({posted:false});await raw(j.r,mv);await refused('a stock movement of another item',R.mismatch,j);
  const k=await simple({posted:false});const [{r:iss}]=await admin`SELECT api._post_stock_movement(${A.T}::uuid,${await occ()}::uuid,'iss',${POLICY}::uuid,${at()}::timestamptz,
    ${admin.json((({value,...q})=>({...q,direction:'ISSUE',item_id:I.nails}))(mv))}::jsonb,NULL::uuid) r`;await raw(k.r,null,iss.movement_id);
  await refused('the reversal of an issue under the slot',R.mismatch,k);
  const l=await simple({posted:false});await stock(l.r,0,{qty:'11',val:'660'});await refused('a stock movement for more than the receipt line',R.mismatch,l);
  const l2=await simple({posted:false});await stock(l2.r,0,{qty:'11',val:'600'});await refused('11 kg in stock for a receipt line of 10 kg, at the billed value',R.mismatch,l2);
  const m=await simple({posted:false});await stock(m.r,0,{off:ctx.NOTLIAB});await refused('a receipt that credited an account that is no liability',R.account,m);
  // goods of the receipt line went back to the supplier (268, K-220 (6)): the row is placed beside its writer, in a rolled-back transaction; the writer's own cases are in b04-eng-supplier-return
  const n1=await simple();let ret;await rolledBack(async tx=>{
    const cols=(await tx`SELECT attname a, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pur.supplier_return_line'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull`);
    const row={};for(const c of cols)row[c.a]=c.a==='tenant_id'?A.T:c.a==='receipt_line_id'?n1.r.lines[0]:c.t==='uuid'?uuid():/^timestamp/.test(c.t)?new Date():/^(numeric|bigint|integer)/.test(c.t)?1:c.t==='jsonb'?tx.json([]):'X';row.base_uom_id=row.unit_id;      // 1 of the 10 went back, counted in the base unit
    await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pur.supplier_return_line ${tx(row)}`;await tx`SET LOCAL session_replication_role=origin`;
    ret=await why(()=>tx.savepoint(x=>send(n1.inv(),{},x)));});
  o.returned=ret.out;ok(ret.out===R.returned&&ret.detail==='invoice_lines[1] receipt_line '+n1.r.lines[0],'1 of 10 went back: a bill for all 10 is refused (K-144 (2), K-220 (6))');
  // the payable is never dated before the goods
  const e1=await simple(),first=(await admin`SELECT occurred_at o FROM inv.movement WHERE id=${e1.r.moves[0].movement_id}`)[0].o,before=new Date(new Date(first).getTime()-1);
  const ey=await why(()=>send(e1.inv(),{when:before.toISOString()}));o.early=ey.out;ok(ey.out===R.early&&ey.detail==='invoice_lines[1] receipt_line '+e1.r.lines[0],'an invoice dated a millisecond before its receipt movement: refused');
  ok((await send(e1.inv(),{when:new Date(first).toISOString()})).totals.net==='600','dated at the very instant of the receipt movement: accepted');
  // of two faults on one allocation the one listed first is named
  const two1=await simple({posted:false,second:true});two1.r.moves=[await stock(two1.r,0,{qty:'9',val:'540'})];await reverse(two1.r);await refused('another quantity and reversed: the mismatch is named',R.mismatch,two1);
  const two2=await simple({posted:false,second:true});two2.r.moves=[await stock(two2.r,0,{off:ctx.AP})];await reverse(two2.r);await refused('credited the payable account and reversed: reversed is named',R.reversed,two2);
  const two3=await simple({posted:false});await stock(two3.r,0,{off:ctx.AP,val:'599'});await refused('credited the payable account at another value: the account is named',R.account,two3);
  const late=await simple({posted:false});await stock(late.r,0,{off:ctx.AP});
  ok((await refusal(()=>send(late.inv(),{when:new Date(AT0.getTime()).toISOString()})))===R.early,'dated before the receipt and credited the payable account: the date is named');
  const np=await simple({posted:false});const both=await why(()=>send(np.inv(),{basis:{payable_account_id:ctx.NOTLIAB,due_date:DUE}}));
  ok(both.out===R.account&&both.detail==='payable_account_id','a wrong payable account is named before a receipt without its stock movement');
  // the first offender in document order: line 1 is fine, line 2 names a receipt line that was never posted
  const po=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'},{item:I.sugar,qty:'10',uom:U.kg,price:'70'}]});
  const r=await receive(po,{posted:false,lines:[{line:0,qty:'10',uom:U.kg,val:'600'},{line:1,qty:'10',uom:U.kg,val:'700'}]});await stock(r,0);
  const two=await why(()=>send(invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10000',U.g]]},{line:1,qty:'10',price:'70',alloc:[[r.lines[1],'10000',U.g]]}])));
  o.second_line=[two.out,two.detail];ok(two.out===R.notPosted&&two.detail==='invoice_lines[2] receipt_line '+r.lines[1],'of two lines the one without its stock movement is named');
  const po2=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'},{item:I.sugar,qty:'10',uom:U.kg,price:'70'}]}),r9=await receive(po2,{posted:false,lines:[{line:0,qty:'5',uom:U.kg},{line:1,qty:'5',uom:U.kg}]});
  const none2=await why(()=>send(invoice(po2,[r9],[{line:0,qty:'5',price:'60',alloc:[[r9.lines[0],'5000',U.g]]},{line:1,qty:'5',price:'70',alloc:[[r9.lines[1],'5000',U.g]]}])));
  ok(none2.out===R.notPosted&&none2.detail==='invoice_lines[1] receipt_line '+r9.lines[0],'of two lines without a stock movement the first is named');
});

// ======================================================================== held where the sources are silent
await test('PIP-07',async(o,ok)=>{
  o.evidence=SIM;
  const held=async(label,want,req)=>{const n=await nw(()=>send(req));o[label]=n.out;ok(n.out===want&&same(n.changed,{'ops.occurrence':1}),label+': 55000 with its re-entry, nothing written');};
  const a=await simple();
  await held('a tax amount',R.tax,invoice(a.po,[a.r],[{qty:'10',price:'60',tax:'90',alloc:[[a.r.lines[0],'10000',U.g]]}]));
  const fx=await order({currency:'XTT',lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'}]}),rf=await receive(fx,{lines:[{qty:'10',uom:U.kg,val:'600'}]});
  await held('an order in another currency than the entity base',R.fx,invoice(fx,[rf],[{qty:'10',price:'60',alloc:[[rf.lines[0],'10000',U.g]]}]));
  // a share that is not exact at 8 places: 2 kg at 0.00000001 is 0.00000002; 500 g of it is 0.000000005
  const po=await order({lines:[{item:I.nails,qty:'3',uom:U.kg,price:'0.00000001'}]}),r=await receive(po,{lines:[{qty:'1',uom:U.kg,val:'0.00000001'},{qty:'2',uom:U.kg,val:'0.00000002'}]});
  await held('an allocation whose share is not exact at 8 places',R.rounding,invoice(po,[r],[{qty:'2',price:'0.00000001',alloc:[[r.lines[0],'500',U.g],[r.lines[1],'1500',U.g]]}]));
  const exact=await send(invoice(po,[r],[{qty:'3',price:'0.00000001',alloc:[[r.lines[0],'1000',U.g],[r.lines[1],'2000',U.g]]}]));
  ok(exact.totals.net==='0.00000003'&&exact.open_items[0].amount==='0.00000003','the same order invoiced in whole receipt lines is exact: 0.00000003');
  // the order of the holds: another currency before tax before the accounts
  ok((await refusal(()=>send(invoice(fx,[rf],[{qty:'10',price:'60',tax:'1',alloc:[[rf.lines[0],'10',U.kg]]}]))))===R.fx,'another currency is named before tax');
  ok((await refusal(()=>send(invoice(a.po,[a.r],[{qty:'10',price:'60',tax:'1',alloc:[[a.r.lines[0],'10',U.kg]]}]),{basis:{payable_account_id:ctx.NOTLIAB,due_date:DUE}})))===R.tax,'tax is named before a wrong payable account');
  // K-144 (1): receive kg, bill kg, the commonest invoice: posted, with no conversion row
  const kg=await send(invoice(a.po,[a.r],[{qty:'10',price:'60',alloc:[[a.r.lines[0],'10',U.kg]]}]));
  o.same_unit=await admin`SELECT trim_scale(a.base_qty)::text q, a.uom_id u, a.base_uom_id b, a.conversion_version_ref cv FROM pur.invoice_receipt_allocation a JOIN pur.invoice_match_line l ON l.id=a.invoice_line_id WHERE l.parent_id=${kg.match_id}`;
  ok(kg.totals.net==='600'&&kg.open_items[0].amount==='600'&&eq(o.same_unit,[{q:'10',u:U.kg,b:U.kg,cv:null}]),'10 kg received, 10 kg billed: posted, 600 payable, the allocation names no conversion row');
});

// ======================================================================== a mismatch is stored HELD, never posted
await test('PIP-07b',async(o,ok)=>{
  o.evidence=SIM;
  const row=async id=>(await admin`SELECT m.state,m.hold_reason,m.supplier_id,m.entity_id,m.invoice_number,m.currency,m.occurrence_id,(SELECT jsonb_agg(jsonb_build_array(l.line_no,l.po_line_id,trim_scale(l.qty)::text,trim_scale(l.unit_price)::text,l.receipt_line_ids) ORDER BY l.line_no) FROM pur.invoice_match_line l WHERE l.parent_id=m.id) lines FROM pur.invoice_match m WHERE m.id=${id}`)[0];
  const holds=async(label,reason,req,net)=>{let res;const O=await occ(),when=at();const x=await nw(async()=>{res=await post({o:O,when,req});});o[label]=res??x.out;
    ok(x.out==='OK'&&same(x.changed,{'pur.invoice_match':1,'pur.invoice_match_line':req.invoice_lines.length}),label+': stored, one match and its lines; no allocation, no journal, no payable');
    ok(res?.state==='HELD'&&res.hold_reason===reason&&eq([res.journal_ids,res.open_item_ids,res.open_items],[[],[],[]])&&res.totals.net===net&&res.replayed===false,label+': HELD with the reason '+reason);
    const again=await nw(async()=>JSON.stringify(norm(await post({o:O,when,req}))));ok(again.out===JSON.stringify(norm({...res,replayed:true}))&&empty(again.changed),label+': the same call again returns the stored answer');
    const s2=await row(res.match_id);ok(s2.state==='HELD'&&s2.hold_reason===reason&&s2.occurrence_id===O&&s2.invoice_number===req.invoice_number&&s2.entity_id===EA&&s2.supplier_id===MILLS
      &&eq(s2.lines,req.invoice_lines.map((l,i)=>[i+1,l.po_line_id,String(Number(l.qty)),String(Number(l.unit_price)),l.receipt_allocations.map(q=>q.receipt_line_id)])),label+': the bill is kept as it was sent');return res;};
  const a=await simple(),g0=await bal(ctx.GRNI);
  const bill=(qty,price,g,over={})=>invoice(a.po,[a.r],[{qty,price,alloc:[[a.r.lines[0],g,U.g]]}],over);
  await holds('a price a cent above the order','supplier_invoice_price_mismatch: invoice_lines[1]',bill('10','60.01','10000',{invoice_number:'INV-HELD-1'}),'600.1');
  await holds('billed 10 kg, 9 kg of it received','supplier_invoice_allocation_mismatch: invoice_lines[1]',bill('10','60','9000'),'600');
  const b=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'}]}),rb=await receive(b,{lines:[{qty:'12',uom:U.kg,val:'720'}]});
  await holds('billed 12 kg of 10 ordered','supplier_invoice_over_ordered: invoice_lines[1]',invoice(b,[rb],[{qty:'12',price:'60',alloc:[[rb.lines[0],'12000',U.g]]}]),'720');
  const c=await order({limit:'500',lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'}]}),rc=await receive(c,{lines:[{qty:'10',uom:U.kg,val:'600'}]});
  await holds('billed 600 against a limit of 500','supplier_invoice_over_limit',invoice(c,[rc],[{qty:'10',price:'60',alloc:[[rc.lines[0],'10000',U.g]]}]),'600');
  ok(await bal(ctx.GRNI)===String(Number(g0)-1320),'goods received not invoiced moved by the two receipts only, by none of the four bills');
  // no effect: the quantity and the number are free, the corrected bill posts
  const fixed=await send(bill('10','60','10000',{invoice_number:'INV-HELD-1'}));ok(fixed.state==='MATCHED'&&fixed.totals.net==='600','the corrected bill with the same number posts in full');
  ok((await refusal(()=>send(bill('10','60.01','10000',{invoice_number:' inv-held-1 '}))))===R.dup,'after that the number is taken, also for a bill that would be held');
  // a held bill on an occurrence: another payload or basis there is a conflict, never a second row
  const O2=await occ(),w2=at(),d=await simple(),bad=invoice(d.po,[d.r],[{qty:'10',price:'61',alloc:[[d.r.lines[0],'10000',U.g]]}]);await post({o:O2,when:w2,req:bad});
  for(const [label,over] of [['the corrected bill',{req:d.inv()}],['another due date',{basis:{payable_account_id:ctx.AP,due_date:TODAY}}]]){const x=await nw(()=>post({o:O2,when:w2,req:bad,...over}));ok(x.out===R.conflict&&empty(x.changed),label+' on the occurrence of a held bill: 23505');}
  // only the four mismatches are held: a wrong reference is refused and stores nothing, whatever the price
  const wrong=await nw(()=>send(invoice(d.po,[d.r],[{qty:'11',price:'61',alloc:[[d.r.lines[0],'11000',U.g]]}])));ok(wrong.out===R.over&&same(wrong.changed,{'ops.occurrence':1}),'billed above what was received: refused outright, never held (K-144 (3))');
  const dmg=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'}]}),rd=await receive(dmg,{posted:false,lines:[{qty:'10',uom:U.kg,condition:'DAMAGED'}]});
  const dx=await nw(()=>send(invoice(dmg,[rd],[{qty:'10',price:'61',alloc:[[rd.lines[0],'10000',U.g]]}])));ok(dx.out===R.cond&&same(dx.changed,{'ops.occurrence':1}),'goods received damaged: refused');
  const kept=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;const r=await send(invoice(d.po,[d.r],[{qty:'10',price:'62',alloc:[[d.r.lines[0],'10000',U.g]]}]),{},tx);
    return [r.state,(await tx`SELECT current_setting('c10.aud_tenant',true) c, coalesce(current_setting('c10.w2_invoice_writer',true),'') f`)[0]];});
  ok(eq(kept,['HELD',{c:'caller-context',f:''}]),'after a held bill the caller context is the caller\'s and no writer flag is left');
  // two sessions, one order: the second waits although the first only stored a held bill (the locks are kept past the caught refusal)
  const e=await simple(),s1=session(),s2=session();
  try{let go,free;const started=new Promise(r=>go=r),gate=new Promise(r=>free=r);
    const t1=s1.begin(async tx=>{const r=await send(invoice(e.po,[e.r],[{qty:'10',price:'61',alloc:[[e.r.lines[0],'10000',U.g]]}]),{},tx);go();await gate;return r.state;});t1.catch(()=>go());await started;
    const t2=why(()=>s2.begin(tx=>send(e.inv(),{},tx)));o.waited=await blocked();free();
    ok(o.waited&&(await t1)==='HELD'&&(await t2).value?.state==='MATCHED','a bill of the same order waits for a held one still open, then posts');
  }finally{await s1.end();await s2.end();}
});

// ======================================================================== a number that resembles another bill's
await test('PIP-07c',async(o,ok)=>{
  o.evidence=SIM;
  const held=async(req,ids,basis)=>{let r;const x=await nw(async()=>{r=await send(req,basis?{basis}:{});});
    ok(x.out==='OK'&&same(x.changed,{'ops.occurrence':1,'pur.invoice_match':1,'pur.invoice_match_line':1})&&r.state==='HELD'&&r.hold_reason==='supplier_invoice_number_similar: '+[...ids].sort().join(', ')&&eq([r.journal_ids,r.open_item_ids],[[],[]]),
      req.invoice_number+': stored HELD, '+ids.length+' bill(s) named, no journal, no payable');return r;};
  const B0={payable_account_id:ctx.AP,due_date:DUE},ok_=(...ids)=>({...B0,confirmed_other_bills:ids});
  for(const [n1,n2] of [['INV-1-21','INV-12-1'],['2026-1-12','2026-11-2']]){
    const a=await simple(),b=await simple(),first=await send(a.inv('10000',{invoice_number:n1}));ok(first.state==='MATCHED',n1+' posts');
    const q=b.inv('10000',{invoice_number:n2});await held(q,[first.match_id]);
    const done=await send(q,{basis:ok_(first.match_id.toUpperCase())});ok(done.state==='MATCHED'&&done.totals.net==='600'&&done.open_items.length===1,n2+' posts after a second person confirmed that it is another bill');
    if(n1==='INV-1-21'){o.pair=[first.match_id,done.match_id];
      const c=await simple(),r=c.inv('10000',{invoice_number:'INV 121'});await held(r,o.pair);
      await held(r,[done.match_id],ok_(first.match_id));                                                     // one of two confirmed: the other still holds it
      const odd=await nw(()=>send(r,{basis:ok_(...o.pair,uuid())}));ok(odd.out===R.confirm&&same(odd.changed,{'ops.occurrence':1}),'a confirmed bill that this one does not resemble: refused, nothing stored');
      const O=await occ(),when=at(),p=await post({o:O,when,req:r,basis:ok_(...o.pair)});ok(p.state==='MATCHED','both confirmed: INV 121 posts');
      const again=await nw(()=>post({o:O,when,req:r,basis:ok_(...[...o.pair].reverse(),o.pair[0])}));ok(again.out==='OK'&&empty(again.changed),'the same confirmation in another order is the same call');
      const less=await nw(()=>post({o:O,when,req:r,basis:ok_(o.pair[0])}));ok(less.out===R.conflict&&empty(less.changed),'another confirmation on that occurrence: 23505');
      const d=await simple(),dup=await nw(()=>send(d.inv('10000',{invoice_number:'inv 121'}),{basis:ok_(p.match_id)}));ok(dup.out===R.dup&&same(dup.changed,{'ops.occurrence':1}),"'inv 121' is INV 121: refused, whatever is confirmed");
    }}
  // eleven bills that differ only in where the dash stands: the reason names eight and counts the rest, and the next answer names the others
  const D='123456789012',ids=[];for(let i=1;i<=10;i++){const z=await simple(),r=await send(z.inv('10000',{invoice_number:'LM-'+D.slice(0,i)+'-'+D.slice(i)}),ids.length?{basis:ok_(...ids)}:{});ids.push(r.match_id);}
  const z=await simple(),z11=z.inv('10000',{invoice_number:'LM-'+D.slice(0,11)+'-'+D.slice(11)}),srt=[...ids].sort(),many=await send(z11);o.many=many.hold_reason;
  ok(many.state==='HELD'&&many.hold_reason==='supplier_invoice_number_similar: '+srt.slice(0,8).join(', ')+' and 2 more','the eleventh similar number: held, eight bills named and two counted');
  const rest=await send(z11,{basis:ok_(...srt.slice(0,8))});ok(rest.hold_reason==='supplier_invoice_number_similar: '+srt.slice(8).join(', ')&&(await send(z11,{basis:ok_(...ids)})).state==='MATCHED','with those eight confirmed the last two are named; with all ten it posts');
  const e=await simple();ok((await refusal(()=>send(e.inv('10000',{invoice_number:'INV-PLAIN-77'}),{basis:ok_(uuid())})))===R.confirm,'a confirmation for a number that resembles nothing: refused');
  for(const [label,v] of [['an empty list',[]],['not a list','x'],['a null',null],['an id that is no uuid',['1']],['a number',[1]],['a null among the ids',[null]],['101 ids',Array.from({length:101},uuid)]])
    ok((await refusal(()=>send(e.inv(),{basis:{...B0,confirmed_other_bills:v}})))===R.invalid,'confirmed_other_bills '+label+': 23514');
  // two similar numbers at the same moment: the second waits, sees the first, and is held
  const f=await simple(),g=await simple(),s1=session(),s2=session();
  try{let go,free;const started=new Promise(z=>go=z),gate=new Promise(z=>free=z);const t1=s1.begin(async tx=>{const r=await send(f.inv('10000',{invoice_number:'INV-9-81'}),{},tx);go();await gate;return r;});t1.catch(()=>go());await started;
    const t2=why(()=>s2.begin(tx=>send(g.inv('10000',{invoice_number:'INV-98-1'}),{},tx)));o.waited=await blocked();free();const r1=await t1,r2=await t2;
    ok(o.waited&&r1.state==='MATCHED'&&r2.value?.state==='HELD'&&r2.value.hold_reason.endsWith(r1.match_id),'two similar numbers at the same moment: the second waits, then is held');
  }finally{await s1.end();await s2.end();}
});

// ======================================================================== idempotent replay
await test('PIP-08',async(o,ok)=>{
  o.evidence=SIM;
  const a=await simple(),req=a.inv(),O=await occ(),when=at(),first=await post({o:O,when,req});
  const again=await nw(async()=>{const r=await post({o:O,when,req});return [r.match_id===first.match_id,r.journal_ids[0]===first.journal_ids[0],r.replayed,eq(r.open_items,first.open_items),eq(r.totals,first.totals),r.payload_hash===first.payload_hash].join(' ');});
  o.replay=again.out;ok(again.out==='true true true true true true'&&empty(again.changed),'the same request on the same occurrence: the first result, replayed, nothing written');
  // a two-site invoice: the replay returns every field of the first result
  {const po=await order({lines:[{item:I.flour,qty:'20',uom:U.kg,price:'55.5'}]}),r1=await receive(po,{lines:[{qty:'12',uom:U.kg,val:'666'}]}),r2=await receive(po,{lines:[{qty:'8',uom:U.kg,loc:BRANCH.loc,val:'444'}]});
   const q=invoice(po,[r1,r2],[{qty:'20',price:'55.5',alloc:[[r1.lines[0],'12000',U.g],[r2.lines[0],'8000',U.g]]}]),O2=await occ(),w2=at(),f=await post({o:O2,when:w2,req:q}),g=await post({o:O2,when:w2,req:q});
   o.two_site=g;ok(f.open_items.length===2&&eq(g,{...f,replayed:true})&&JSON.stringify(g.open_items)===JSON.stringify(f.open_items),'two sites, two open items: the replay equals the first result in every field and order');
   ok((await refusal(()=>admin.begin('isolation level repeatable read',tx=>post({o:O2,when:w2,req:q},tx)))).startsWith('C1E03:'),'a replay under REPEATABLE READ is refused');
   const kept=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;const x=await post({o:O2,when:w2,req:q},tx);return [x.replayed,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c];});
   ok(eq(kept,[true,'caller-context']),'after a replay the caller context is the caller\'s again');
   let susp;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;susp=await refusal(()=>tx.savepoint(s=>post({o:O2,when:w2,req:q},s)));});
   ok(susp==='55000:HELD: tenant unknown or not ACTIVE','a replay for a tenant no longer ACTIVE is refused');
   // an occurrence that already carries another effect (the receipt's own) still takes its one invoice
   const x=await simple(),rq=x.inv(),wx=at(),p1=await post({o:x.r.occ,when:wx,req:rq}),p2=await post({o:x.r.occ,when:wx,req:rq});ok(p1.replayed===false&&p1.totals.net==='600'&&eq(p2,{...p1,replayed:true}),'an invoice on the receipt\'s own occurrence posts, and replays with its own journal');}
  // another spelling of the same request is the same normalized payload
  const spelled={...req,invoice_lines:[{...req.invoice_lines[0],qty:'10.000',unit_price:'60.00'}]};
  const sp=await nw(async()=>(await post({o:O,when,req:spelled})).replayed);ok(sp.out==='OK'&&empty(sp.changed),'another decimal spelling of the same request replays too');
  for(const [label,over] of [['another due date',{basis:{payable_account_id:ctx.AP,due_date:iso(new Date(Date.now()+31*86_400_000))}}],['another payable account',{basis:{payable_account_id:ctx.AP_OTHER,due_date:DUE}}],
      ['another instant',{when:at()}],['another policy version',{policy:POLICY_B}]]){
    const x=await nw(()=>post({o:O,when,req,...over}));ok(x.out===R.conflict&&empty(x.changed),label+' on the same occurrence: 23505, nothing written');}
  const b=await simple();const other=await nw(()=>post({o:O,when,req:b.inv()}));o.other_payload=other.out;
  ok(other.out===R.conflict&&empty(other.changed),'another invoice on an occurrence that already carries one: 23505, nothing written');
  const dup=await nw(()=>send(req));o.other_occurrence=dup.out;ok(dup.out===R.dup&&same(dup.changed,{'ops.occurrence':1}),'the same invoice on another occurrence: the duplicate invoice key, 23505');
  const typed=await nw(()=>send({...req,invoice_number:' '+req.invoice_number.toLowerCase()+'  '}));ok(typed.out===R.dup&&same(typed.changed,{'ops.occurrence':1}),'the same number in small letters with outer spaces is the same bill: 23505');
  // the replay is decided before any master data: the payable account closed and the period closed since
  await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE fin.account SET state='INACTIVE' WHERE id=${ctx.AP}`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id=${EA}`;await tx`UPDATE pur.purchase_order SET state='CLOSED' WHERE id=${a.po.id}`;
    await tx`SET LOCAL session_replication_role=origin`;
    const x=await post({o:O,when,req},tx);const fresh=await refusal(()=>tx.savepoint(async s=>send(b.inv(),{},s)));o.after_master=[x.match_id===first.match_id,x.replayed,fresh];});
  ok(o.after_master[0]&&o.after_master[1]===true&&o.after_master[2]===R.account,'a retry after the account, the period and the order were closed still returns the first result; a new invoice is refused');
  // two concurrent callers of one occurrence: one effect
  const c=await simple(),rq=c.inv(),OC=await occ(),wc=at(),s1=session(),s2=session();
  try{
    const before=await counts();
    const outs=await Promise.all([s1,s2].map(s=>why(()=>s.begin(tx=>post({o:OC,when:wc,req:rq},tx)))));
    o.race=outs.map(x=>x.out==='OK'?x.value.replayed:x.out).sort();const after=await counts();
    ok(eq(o.race,[false,true])&&outs[0].value.match_id===outs[1].value.match_id&&after.m-before.m===1&&after.j-before.j===1&&after.i-before.i===1,
      'two concurrent callers of one occurrence: one writes, the other replays the same match; one match, one journal, one open item');
  }finally{await s1.end();await s2.end();}
});

// ======================================================================== period and accounts
await test('PIP-09',async(o,ok)=>{
  o.evidence=SIM;
  const a=await simple();
  const np=await nw(()=>send(a.inv(),{when:monthsAhead(4).toISOString()}));o.no_period=np.out;
  ok(np.out==='23514:journal_no_period_for_posted_at'&&same(np.changed,{'ops.occurrence':1}),'no period for the posting instant: the journal engine refuses, no match row survives');
  let closed,inside;
  await rolledBack(async tx=>{
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id) VALUES (${uuid()},${A.T},1,now(),now(),${EA},${ym(NOW0,3)},${endOf(NOW0,3)},'CLOSED',${MK})`;
    await tx`RESET ROLE`;await tx`SELECT set_config('c10.aud_tenant','',true)`;
    closed=await refusal(()=>tx.savepoint(async s=>send(a.inv(),{when:monthsAhead(3).toISOString()},s)));
    inside=(await tx`SELECT count(*)::int n FROM pur.invoice_match`)[0].n-(await admin`SELECT count(*)::int n FROM pur.invoice_match`)[0].n;});
  o.closed=closed;ok(closed==='23514:journal_period_not_open'&&inside===0,'a CLOSED period: refused by the journal engine, no match row kept');
  for(const [label,acct] of [['an asset account as the payable',ctx.NOTLIAB],['a payable account of another entity',ctx.AP2],['an unknown payable account',uuid()],['a payable account of another tenant',ctx.APB]]){
    const x=await why(()=>send(a.inv(),{basis:{payable_account_id:acct,due_date:DUE}}));ok(x.out===R.account&&x.detail==='payable_account_id',label+': refused');}
  let inactive;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='INACTIVE' WHERE id=${ctx.AP}`;await tx`SET LOCAL session_replication_role=origin`;
    inactive=await refusal(()=>tx.savepoint(async s=>send(a.inv(),{},s)));});
  o.inactive=inactive;ok(inactive===R.account,'an inactive payable account: refused');
  const yesterday=iso(new Date(Date.parse(TODAY)-86_400_000));
  const early=await nw(()=>send(a.inv(),{basis:{payable_account_id:ctx.AP,due_date:yesterday}}));o.due=early.out;ok(early.out===R.due&&same(early.changed,{'ops.occurrence':1}),'a due date before the invoice date: refused, nothing written');
  const ad=await why(()=>send(a.inv(),{basis:{payable_account_id:ctx.NOTLIAB,due_date:yesterday}}));ok(ad.out===R.account&&ad.detail==='payable_account_id','a wrong payable account is named before a wrong due date');
  const sameDay=await send(a.inv(),{basis:{payable_account_id:ctx.AP,due_date:TODAY}});ok(sameDay.replayed===false,'a due date on the invoice date is accepted');
});

// ======================================================================== one transaction
await test('PIP-10',async(o,ok)=>{
  o.evidence=SIM;
  const obs=session();
  try{
    const look=()=>counts(obs);const a=await simple();const base=await look(),before=await census();
    // 1. the caller fails after a successful post: while open the observer sees nothing, after the rollback nothing
    let inside,during;
    await rolledBack(async tx=>{const r=await send(a.inv(),{},tx);inside=(await tx`SELECT count(*)::int n FROM fin.open_item WHERE id=${r.open_items[0].open_item_id}`)[0].n;during=await look();});
    o.caller_fail={inside,during};ok(inside===1&&eq(during,base),'inside the transaction the open item exists; the observer sees nothing while it is open');
    // 2. the journal side refuses (no period for the instant)
    const j=await refusal(()=>admin.begin(tx=>send(a.inv(),{when:monthsAhead(5).toISOString()},tx)));ok(j==='23514:journal_no_period_for_posted_at','the journal side refuses');
    // 3. a later statement of the caller fails after the post (a second invoice of the same receipt for more than is left)
    const s=await refusal(()=>admin.begin(async tx=>{await send(a.inv('6000'),{},tx);return send(a.inv('6000'),{},tx).then(()=>send(a.inv('1'),{},tx));}));o.later=s;
    ok(s===R.over,'the caller\'s third invoice is refused after two were posted in the same transaction');
    o.after=await look();o.changed=delta(before,await census());
    ok(eq(o.after,base)&&empty(o.changed),'the independent observer sees no partial effect of any of the three: no match, line, allocation, journal, open item or occurrence');
  }finally{await obs.end();}
  const b=await simple();const rr=await nw(()=>admin.begin('isolation level repeatable read',async tx=>send(b.inv(),{},tx)));o.repeatable_read=rr.out;
  ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),'REPEATABLE READ refused before any write');
});

// ======================================================================== concurrency
await test('PIP-11',async(o,ok)=>{
  o.evidence=SIM;
  const a=await simple(),c1=session(),c2=session();
  try{
    let release,started;const gate=new Promise(r=>release=r),go=new Promise(r=>started=r);
    const t1=c1.begin(async tx=>{const r=await send(a.inv('6000'),{},tx);started();await gate;return r;});t1.catch(()=>started());
    await go;
    const t2=refusal(()=>c2.begin(tx=>send(a.inv('6000'),{},tx)));
    o.second_waited=await blocked();ok(o.second_waited,'the second invoice of the same order waits on the order lock while the first is open');
    release();const [r1,r2]=await Promise.all([t1,t2]);
    o.first=r1?.totals?.net;o.second=r2;ok(r1?.totals?.net==='360'&&r2===R.over,'the first takes 6 of the 10 kg (360), the second is refused when it may look');
  }finally{await c1.end();await c2.end();}
  const b=await simple(),cs=[0,1,2,3,4].map(()=>session());
  try{
    const outs=await Promise.all(cs.map(c=>refusal(async()=>(await c.begin(tx=>send(b.inv('3000'),{},tx))).totals.net)));
    o.race=outs;ok(outs.filter(x=>x==='180').length===3&&outs.filter(x=>x===R.over).length===2,'five concurrent invoices of 3 kg against 10 kg received: exactly three commit at 180 each, two are refused');
  }finally{for(const c of cs)await c.end();}
});

// ======================================================================== goods and payable never part
await test('PIP-11b',async(o,ok)=>{
  o.evidence=SIM;
  // 1. billed, then reversed: refused, books and open item untouched
  const a=await simple();await send(a.inv('4000'));const g1=await bal(ctx.GRNI),i1=await bal(ctx.INV);
  const x=await nw(()=>reverse(a.r));o.billed=x.out;ok(x.out===R.billed&&same(x.changed,{'ops.occurrence':1})&&await bal(ctx.GRNI)===g1&&await bal(ctx.INV)===i1,'a receipt of which 4 of 10 kg are billed cannot be reversed: 55000, no movement, no journal');
  // 2. not billed, or billed only on another line, or a bill only stored HELD: the reversal is free
  const b=await simple();await send(invoice(b.po,[b.r],[{qty:'10',price:'61',alloc:[[b.r.lines[0],'10000',U.g]]}]));
  ok((await refusal(()=>reverse(b.r)))==='OK','a receipt whose only bill is HELD can be reversed');
  const po=await order({lines:[{item:I.nails,qty:'10',uom:U.kg,price:'60'},{item:I.sugar,qty:'10',uom:U.kg,price:'70'}]}),r=await receive(po,{lines:[{line:0,qty:'10',uom:U.kg,val:'600'},{line:1,qty:'10',uom:U.kg,val:'700'}]});
  await send(invoice(po,[r],[{line:0,qty:'10',price:'60',alloc:[[r.lines[0],'10000',U.g]]}]));
  o.other_line=[await refusal(()=>reverse(r,1)),await refusal(()=>reverse(r,0))];ok(eq(o.other_line,['OK',R.billed]),'the line that was not billed can be reversed, the billed one cannot');
  // 3. at the same time, reversal first: the invoice waits, then sees the reversal
  const race=async(first,second)=>{const s1=session(),s2=session();let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);
    try{const t1=why(()=>s1.begin(async tx=>{await first(tx);go();await gate;}));t1.then(()=>go());await started;const t2=why(()=>s2.begin(tx=>second(tx)));const w=await blocked();free();return [w,(await t1).out,(await t2).out];}
    finally{await s1.end();await s2.end();}};
  const c=await simple({second:true});o.reversal_first=await race(tx=>reverse(c.r,0,tx),tx=>send(c.inv(),{},tx));ok(eq(o.reversal_first,[true,'OK',R.reversed]),'the reversal is open: the invoice waits, then is refused as reversed');
  const d=await simple();o.invoice_first=await race(tx=>send(d.inv(),{},tx),tx=>reverse(d.r,0,tx));ok(eq(o.invoice_first,[true,'OK',R.billed]),'the invoice is open: the reversal waits, then is refused as billed');
  // 4. another receipt is not held up
  const e=await simple(),f=await simple();const s1=session();let free;const gate=new Promise(q=>free=q);let go;const started=new Promise(q=>go=q);
  try{const t=s1.begin(async tx=>{await send(e.inv(),{},tx);go();await gate;});t.catch(()=>go());await started;ok((await refusal(()=>send(f.inv())))==='OK','an invoice of another receipt does not wait for an open one');free();await t;}finally{free();await s1.end();}
});

// ======================================================================== one writer per effect
await test('PIP-12',async(o,ok)=>{
  o.evidence=SIM;
  const own1=await simple(),mine=await send(own1.inv());
  const [m]=await admin`SELECT * FROM pur.invoice_match WHERE id=${mine.match_id}`,[l]=await admin`SELECT * FROM pur.invoice_match_line WHERE parent_id=${m.id} LIMIT 1`,
    [al]=await admin`SELECT * FROM pur.invoice_receipt_allocation WHERE invoice_line_id=${l.id} LIMIT 1`,[it]=await admin`SELECT * FROM fin.open_item WHERE id=${mine.open_item_ids[0]}`;
  const [free]=await admin`SELECT x.id FROM fin.journal_line x WHERE NOT EXISTS (SELECT FROM fin.open_item i WHERE i.journal_line_id=x.id) AND x.journal_id=(SELECT journal_id FROM fin.journal_line WHERE id=${it.journal_line_id}) LIMIT 1`;
  const rows={'pur.invoice_match':{...m,id:uuid(),invoice_number:'INV-DIRECT',occurrence_id:await occ()},'pur.invoice_match_line':{...l,id:uuid(),line_no:99,receipt_line_ids:admin.json(l.receipt_line_ids)},
    'pur.invoice_receipt_allocation':{...al,id:uuid(),invoice_line_id:l.id,receipt_line_id:al.receipt_line_id},'fin.open_item':{...it,id:uuid(),journal_line_id:free.id}};
  for(const t of OPENED){
    const own=await nw(()=>admin`INSERT INTO ${admin.unsafe(t)} ${admin(rows[t])}`);o[t+':owner']=own.out;
    ok(own.out===R.guard(t)&&empty(own.changed),t+': the owner\'s direct insert is refused by the producer guard');
    const def=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`INSERT INTO ${tx.unsafe(t)} ${tx(rows[t])}`;}));
    ok(def.out===R.guard(t)&&empty(def.changed),t+': the definer without the writer flag is refused');
    const flag=await nw(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.w2_invoice_writer','1',true)`;await tx`INSERT INTO ${tx.unsafe(t)} ${tx(rows[t])}`;}));
    ok(flag.out===R.guard(t)&&empty(flag.changed),t+': the writer flag alone (not the definer) is refused');
    const app=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);ok(app.startsWith('42501:'),t+': the app role 42501');
    const up=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET id=id`),del=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)}`);
    ok(up.endsWith('identity is immutable')&&del===up,t+': update and delete refused');}
  // the flag has one value, and both conditions of the INSERT policy bite (the rows are otherwise good: the control insert goes through)
  const def=(t,flag,T=A.T,pre=null)=>refusal(()=>admin.begin(async tx=>{if(pre)await pre(tx);await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${T},true), set_config('c10.w2_invoice_writer',${flag},true)`;
    await tx`INSERT INTO ${tx.unsafe(t)} ${tx(rows[t])}`;throw new Error('accepted, rolled back');}));
  const copied=async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;};
  o.flags={};for(const t of ['pur.invoice_match','pur.invoice_match_line']){const v=[await def(t,'1'),await def(t,'0'),await def(t,'true'),await def(t,'1',B.T),await def(t,'1',A.T,copied)];o.flags[t]=v;
    ok(v[0]==='accepted, rolled back'&&v[1]===R.guard(t)&&v[2]===R.guard(t),t+': only the exact flag value opens the guard');
    ok(v.slice(3).every(e=>e.startsWith('42501:new row violates row-level security policy')),t+': another tenant context, or no live marker, is refused by the INSERT policy');}
  const a=await simple();
  const kept=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;await send(a.inv(),{},tx);
    const c2=(await tx`SELECT current_setting('c10.aud_tenant',true) c, coalesce(current_setting('c10.w2_invoice_writer',true),'') f, coalesce(current_setting('c10.e1_native_journal',true),'') j`)[0];
    const later=await refusal(()=>tx.savepoint(async s=>{await s`SET LOCAL ROLE c10_definer`;await s`SELECT set_config('c10.aud_tenant',${A.T},true)`;await s`INSERT INTO pur.invoice_match ${s(rows['pur.invoice_match'])}`;}));throw Object.assign(new Error('rollback'),{v:{...c2,later}});}).catch(e=>e.v);
  o.ctx=kept;ok(kept?.c==='caller-context'&&kept.f===''&&kept.j===''&&kept.later===R.guard('pur.invoice_match'),'the caller context and both engine flags are restored; a later direct insert in the same transaction, even as the definer, is still refused');
});

// ======================================================================== synthetic never promoted
await test('PIP-13',async(o,ok)=>{
  o.evidence=SIM;
  await send((await simple()).inv());const a=await simple();
  o.live=await seen(A.T);ok(o.live.m>0&&o.live.l>0&&o.live.a>0&&o.live.i>0,'with the live marker the definer sees tenant A matches, lines, allocations and open items');
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
    const x=await nw(()=>send(a.inv()));o.dead_call=x.out;ok(x.out===R.unarmed&&same(x.changed,{'ops.occurrence':1}),'dead marker: the writer refuses 55000, no row');
    o.dead_seen=await seen(A.T);ok(eq(o.dead_seen,{m:0,l:0,a:0,i:0}),'dead marker: no match, line, allocation or open item visible to the definer');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.again=await seen(A.T);ok(eq(o.again,o.live),'marker live again: visible again');
  await rolledBack(async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;
    o.copied_call=await refusal(()=>tx.savepoint(async s=>send(a.inv(),{},s)));
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    o.copied_seen=(await tx`SELECT (SELECT count(*)::int FROM pur.invoice_match) m,(SELECT count(*)::int FROM pur.invoice_match_line) l,(SELECT count(*)::int FROM pur.invoice_receipt_allocation) a,(SELECT count(*)::int FROM fin.open_item) i`)[0];});
  ok(o.copied_call===R.unarmed&&eq(o.copied_seen,{m:0,l:0,a:0,i:0}),'copied database: the writer refuses and nothing is visible');
  const RT=uuid();await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${RT},1,now(),now(),'Synthetic reserved',${H.PLAN},'RESERVED',${'setup-b04pip-r-'+RT.slice(0,6)},${P.maker},${'3'.repeat(64)})`;
  const r=await nw(()=>post({T:RT,o:uuid(),req:REQ()}));ok(r.out==='55000:HELD: tenant unknown or not ACTIVE'&&empty(r.changed),'a tenant not ACTIVE: 55000');
});

// ======================================================================== tenant and entity isolation
await test('PIP-14',async(o,ok)=>{
  o.evidence=SIM;
  await send((await simple()).inv());await send((await simple()).inv());const a=await simple();
  const cross=await nw(()=>send(a.inv(),{T:B.T,policy:POLICY_B,basis:{payable_account_id:ctx.APB,due_date:DUE}}));o.cross=cross.out;
  ok(cross.out===R.po&&same(cross.changed,{'ops.occurrence':1}),'tenant B posting against tenant A\'s order: no such order, nothing written');
  // tenant B's own invoice, through its own order, receipt, stock and accounts
  const pb=await order({X:B,supplier:SUPB,entity:EB,lines:[{item:IB,qty:'10',uom:UB.kg,price:'60'}]}),rb=await receive(pb,{lines:[{qty:'10',uom:UB.kg,loc:OTHER.loc,val:'600'}]});
  const b=await send(invoice(pb,[rb],[{qty:'10',price:'60',alloc:[[rb.lines[0],'10000',UB.g]]}]),{T:B.T,policy:POLICY_B,basis:{payable_account_id:ctx.APB,due_date:DUE}});
  ok(b.totals.net==='600'&&b.open_items[0].business_id===BB,'tenant B posts its own invoice: 600');
  o.seen_b=await seen(B.T);o.seen_a=await seen(A.T);ok(eq(o.seen_b,{m:1,l:1,a:1,i:1})&&o.seen_a.m>1,'the definer in tenant B sees only B\'s match, line, allocation and open item');
  const pb2=await order({X:B,supplier:SUPB,entity:EB,lines:[{item:IB,qty:'10',uom:UB.kg,price:'60'}]}),rb2=await receive(pb2,{lines:[{qty:'10',uom:UB.kg,loc:OTHER.loc,val:'600'}]});
  const foreign=await why(()=>send(invoice(pb2,[rb2],[{qty:'10',price:'60',alloc:[[rb2.lines[0],'10000',UB.g]]}]),{T:B.T,policy:POLICY_B,basis:{payable_account_id:ctx.AP,due_date:DUE}}));
  o.foreign_account=foreign.out;ok(foreign.out===R.account&&foreign.detail==='payable_account_id','tenant A\'s payable account named under tenant B: refused');
  // the second legal entity of tenant A: its own accounts; the first entity's payable account is refused
  const pp=await order({supplier:TRADERS,entity:EA2,lines:[{item:I.paint,qty:'25',uom:U.tin,price:'1200'}]}),rp=await receive(pp,{lines:[{qty:'25',uom:U.tin,loc:STORE.loc,val:'30000'}]});
  const pin=invoice(pp,[rp],[{qty:'25',price:'1200',alloc:[[rp.lines[0],'25',U.tin]]}]);
  const wrongEntity=await why(()=>send(pin,{basis:{payable_account_id:ctx.AP,due_date:DUE}}));ok(wrongEntity.out===R.account,'the paint business invoice with the first entity\'s payable account: refused');
  const paint=await send(pin,{basis:{payable_account_id:ctx.AP2,due_date:DUE}});o.paint=await lines(paint.journal_ids[0]);
  ok(paint.totals.net==='30000'&&o.paint.every(l=>l.business_id===PAINT&&l.site_id===STORE.site)&&o.paint[0].account_id===ctx.GRNI2&&o.paint[1].account_id===ctx.AP2,
    '25 tins of 4 litres at 1200: 30000 in the second entity\'s own accounts, at the paint store');
});

// ======================================================================== the basis and the request
await test('PIP-15',async(o,ok)=>{
  o.evidence=SIM;
  const a=await simple(),req=a.inv(),good={payable_account_id:ctx.AP,due_date:DUE},O=await occ();
  const bad=[['a null tenant',{T:null}],['a null occurrence',{o:null}],['a null policy version',{policy:null}],['an infinite instant',{when:'infinity'}],['a null request',{req:null}],
    ['a null basis',{basis:null}],['a basis that is an array',{basis:[good]}],['a basis with an unknown key',{basis:{...good,grni_account_id:ctx.GRNI}}],['a payable account that is not a uuid',{basis:{...good,payable_account_id:'2000'}}],
    ['a payable account given as a number',{basis:{...good,payable_account_id:2000}}],['a due date with a time',{basis:{...good,due_date:DUE+'T00:00:00Z'}}],['a due date that is not a date',{basis:{...good,due_date:'2026-02-30'}}],
    ['a due date in month 13',{basis:{...good,due_date:'2026-13-01'}}],['a due date in year 0000',{basis:{...good,due_date:'0000-01-01'}}],['a missing due date',{basis:{payable_account_id:ctx.AP}}]];
  o.cases={};for(const [label,over] of bad){const x=await nw(()=>post({o:O,req,basis:good,...over}));o.cases[label]=x.out;ok(x.out===R.invalid&&empty(x.changed),label+': 23514 supplier_invoice_post_invalid, nothing written');}
  const wire=await nw(()=>post({o:O,req:{...req,extra:1}}));ok(wire.out===R.request&&empty(wire.changed),'an unknown request key: the wire contract of 117 refuses it');
  const unknownOcc=await nw(()=>post({o:uuid(),req}));o.unknown_occurrence=unknownOcc.out;ok(unknownOcc.out.startsWith('23503:')&&empty(unknownOcc.changed),'an occurrence that does not exist: a foreign key refuses it, nothing written');
});

// ======================================================================== reconciliation of everything this suite posted
await test('PIP-16',async(o,ok)=>{
  o.evidence=SIM;
  const bad=await admin`SELECT j.id FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id GROUP BY j.id HAVING sum(l.debit_base)<>sum(l.credit_base) OR count(*)<2`;
  ok(bad.length===0,'every journal in the database is balanced and has two lines or more');
  const inv=await admin`SELECT j.id FROM fin.journal j WHERE starts_with(j.effect_slot,'pur.invoice_match:')`;o.invoice_journals=inv.length;
  const site=await admin`SELECT l.journal_id,l.site_id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE starts_with(j.effect_slot,'pur.invoice_match:')
    GROUP BY l.journal_id,l.business_id,l.site_id HAVING sum(l.debit_base)<>sum(l.credit_base)`;
  ok(inv.length>10&&site.length===0,'inside every invoice journal every business and site balances on its own');
  const one=await admin`SELECT (SELECT count(*)::int FROM pur.invoice_match WHERE state='MATCHED') m,(SELECT count(*)::int FROM fin.journal j WHERE starts_with(j.effect_slot,'pur.invoice_match:')) j,
    (SELECT count(DISTINCT occurrence_id)::int FROM pur.invoice_receipt_allocation) occs,(SELECT count(*)::int FROM fin.journal WHERE original_journal_id IS NOT NULL AND starts_with(effect_slot,'pur.invoice_match:')) rev`;
  o.one=one[0];ok(one[0].m>10&&one[0].m===one[0].j&&one[0].m===one[0].occs&&one[0].rev===0,'one journal and one occurrence per MATCHED invoice; no invoice journal is a reversal');
  // the payable accounts equal the open items (PIP-06 let stock receipts credit the payable account on purpose: those lines are no invoice)
  const ap=await admin`SELECT x.account_id, trim_scale(sum(x.credit_base-x.debit_base))::text invoiced,
      (SELECT trim_scale(coalesce(sum(i.original_amount),0))::text FROM fin.open_item i JOIN fin.journal_line y ON y.id=i.journal_line_id WHERE y.account_id=x.account_id) items
    FROM fin.journal_line x JOIN fin.journal j ON j.id=x.journal_id WHERE starts_with(j.effect_slot,'pur.invoice_match:') AND x.account_id = ANY(${[ctx.AP,ctx.AP2,ctx.APB]}::uuid[]) GROUP BY x.account_id ORDER BY 2`;
  o.payables=ap;ok(ap.length===3&&ap.every(r=>r.invoiced===r.items&&Number(r.items)>0),'what the invoices credited to each payable account equals the sum of its open items');
  const orphans=await admin`SELECT count(*)::int n FROM fin.journal_line x JOIN fin.journal j ON j.id=x.journal_id WHERE starts_with(j.effect_slot,'pur.invoice_match:') AND x.credit_base>0
    AND NOT EXISTS (SELECT FROM fin.open_item i WHERE i.journal_line_id=x.id)`;
  ok(orphans[0].n===0,'every credit line of an invoice journal carries exactly one open item');
  // goods received not invoiced: the invoices debited each account by exactly the billed share of what the receipt movements credited to it,
  // computed here from the stored allocations and the stock engine's own values (not from the invoice journals)
  const cleared=await admin`WITH al AS (SELECT a.id, a.base_qty, a.receipt_line_id, m.id mv, m.qty, c.base_value, x.account_id,
        EXISTS (SELECT FROM inv.movement rv WHERE rv.original_movement_id=m.id) reversed
      FROM pur.invoice_receipt_allocation a JOIN pur.receipt_line rl ON rl.id=a.receipt_line_id JOIN pur.receipt_evidence re ON re.id=rl.parent_id
      LEFT JOIN inv.movement m ON m.occurrence_id=re.occurrence_id AND m.movement_slot='pur.receipt_line:'||rl.line_no AND m.to_account_id IS NOT NULL AND m.original_movement_id IS NULL
      LEFT JOIN fin.cost_layer c ON c.movement_id=m.id LEFT JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot
      LEFT JOIN fin.journal_line x ON x.journal_id=j.id AND x.credit_base>0)
    SELECT (SELECT count(*)::int FROM al) n, (SELECT count(*)::int FROM al WHERE mv IS NULL OR reversed) without_goods,
      (SELECT count(*)::int FROM (SELECT 1 FROM al GROUP BY receipt_line_id HAVING sum(base_qty)>min(qty)) z) above_received,
      (SELECT jsonb_object_agg(account_id, v) FROM (SELECT account_id, trim_scale(sum(base_value*base_qty/qty))::text v FROM al GROUP BY 1) z) expected,
      (SELECT jsonb_object_agg(account_id, v) FROM (SELECT x.account_id, trim_scale(sum(x.debit_base))::text v FROM fin.journal_line x JOIN fin.journal j ON j.id=x.journal_id
          WHERE starts_with(j.effect_slot,'pur.invoice_match:') AND x.debit_base>0 GROUP BY 1) z) debited`;
  o.cleared=cleared[0];
  ok(cleared[0].n>15&&cleared[0].without_goods===0&&cleared[0].above_received===0,'every billed quantity has its goods: a receipt movement, not reversed, never billed above what it brought');
  const near=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Math.abs(Number(a[k])-Number(b[k]))<1e-9);
  ok(Object.keys(cleared[0].debited).length===4&&near(cleared[0].expected,cleared[0].debited),'the invoices debited each account by exactly the billed share of what the receipts credited to it');
});

// ======================================================================== what needs the public command and the open rulings
notRun('PIP-17','the public command MatchSupplierInvoice stays HELD (091): this card builds the private writer only. Orders and receipts were simulated (their producers are HELD), so nothing here is an acceptance of a real purchase.',[
  'authorization before field refusal, wrong scope and no grant, a grant revoked between request and commit (K-1 MatchSupplierInvoice HELD at 073; promotion through iam._promote_grantable_action with its K-5 work class)',
  'one command receipt and one audit row per command in the same transaction as this writer; a retry returns the original receipt (the command that first calls the writer)',
  'the commit-time balance check as the app role: 084 check_b04_journal_balanced is SECURITY INVOKER; the definer checker is PR #416 (EJ-13); every case here commits as the cluster owner',
  'a real order and a real receipt: C-024 AuthorizePurchase r1 and C-025 RecordReceiptEvidence (K-149, lane L1), which posts its stock movements at (receipt occurrence, pur.receipt_line:<line_no>) and credits goods received not invoiced',
  'the review of a HELD invoice by a second person (K-144 (3), K-151): the command must check who confirmed; here the writer only gets the confirmed bills, and a corrected bill is entered again',
  'reversal by link of a posted match: T-327 has no reversal link; credit note C-298 has no route; a contract for it is for control',
  'tax (input tax account, tax rule version), another currency (rate source, FX storage), a value that differs from what the receipt credited (K-140) and rounding (K-141): each HELD with its re-entry',
  'ops.committed_effect_slot FIN_JOURNAL / FIN_OPEN_ITEM and the FE-070 effect binding (095 guard unchanged, as in 116)',
  'the account roles (K-149 (1), fin.account_role_assignment, lane L1): until then the payable account and the due date are given by the caller',
]);
H.OUT['PIP-17'].observed.simulated_cases=['PIP-04','PIP-05','PIP-06','PIP-07','PIP-07b','PIP-07c','PIP-08','PIP-09','PIP-10','PIP-11','PIP-11b','PIP-12','PIP-13','PIP-14','PIP-15','PIP-16'];
H.OUT['PIP-17'].observed.acceptance=false;

await finish('b04_pip_postgres');
