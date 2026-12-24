// B04 card W3 (#179, lane L2, C10-PURCHASE): the non-posting core of a supplier payment, receipt key b04_psp_postgres.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain (118 the invoice posting writer, 119 this core).
// Under test (migration 119, all private, definer-only): api._bank_tender_request (C-261), api._open_item_allocation_request (C-202),
// api._allocation_reversal_request (C-263), api._open_item_position and api._plan_supplier_payment. They write nothing.
//
// TWO KINDS OF EVIDENCE, kept apart (observed.evidence on every case):
//   SHIPPED_SCHEMA        the database exactly as the migrations leave it. No bank account, tender or open item can exist.
//   SIMULATED_ADMISSION   acceptance:false. After PSP-03 this suite drops, in THIS throwaway database only, the physical CHECK (false) of
//                         orders, receipts, pay.bank_account and fin.open_item_allocation, and inserts synthetic orders, receipts and bank
//                         accounts as the owner (their producers are HELD or do not exist). The payables it plans against are REAL open
//                         items: each is written by the real invoice posting writer of 118 through the real 116 and 113 engines.
//                         Earlier allocations (PSP-06) are direct rows a future allocation writer would store, under the 087 triggers.
//                         The lift is committed (the two-session case needs committed rows); the runner drops the database.
//
//   PSP-01  structure: six private functions (definer-owned, pinned search_path, no app / reader / PUBLIC EXECUTE), no K-1 / K-5 row; the
//           plan is SECURITY DEFINER, the rest SECURITY INVOKER; every pay.* table and fin.open_item_allocation keep CHECK (false); the three
//           public commands are still their HELD stubs.
//   PSP-02  the three Master wire contracts: a complete request is normalized to one canonical form; every malformed field is 23514 with
//           its path; zero and out-of-range amounts and an instant without offset are refused.
//   PSP-03  unarmed, then the shipped schema: 55000 PAYMENT_NOT_ADMITTED; armed, no bank account can exist; nothing written.
//   PSP-04  worked example: three real payables of one supplier over two sites; one transfer pays one in full, one in part and leaves a
//           remainder: positions before and after, CLEARED / PARTIAL, the sums per site, the unallocated remainder; nothing written.
//   PSP-05  refusals: one unit above the outstanding amount, allocations above the tender, another party's payable, another entity's
//           payable, an open item that is not a payable, another currency, an inactive bank account, unknown ids, an open item named twice;
//           INFLOW and another currency than the entity base are HELD; the first offender in document order is named.
//   PSP-06  earlier allocations and reversals are respected to the last unit: outstanding is original minus allocated plus reversed.
//   PSP-07  two plans against one open item serialize on the open item's own lock (the key of the 087 trigger).
//   PSP-08  isolation: another tenant sees nothing and can pay nothing here; REPEATABLE READ refused; the caller's context is restored;
//           the app role cannot execute anything.
//   PSP-09  NOT_RUN with re-entry: everything that needs storage the Master does not have yet, and the public commands.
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
const SHIPPED='SHIPPED_SCHEMA',SIM='SIMULATED_ADMISSION of orders, receipts, bank accounts and earlier allocations (throwaway database only; acceptance:false); the payables are written by the real 118 invoice writer';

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
  over:'23514:supplier_payment_over_allocated',exceeds:'23514:supplier_payment_exceeds_tender',
};
const OPENED=['pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation','fin.open_item'];
const HELD4=['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line'];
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


const FN=['_allocation_reversal_request','_bank_tender_request','_open_item_allocation_request','_open_item_position','_plan_supplier_payment','_w3_field_fault'];
const PAY_HELD=['pay.bank_account','pay.cash_custody','pay.cash_shift','pay.payment_attempt','pay.tender','pay.clearing_item','pay.tender_allocation','pay.tender_allocation_line','fin.open_item_allocation'];
const tenderReq=(o={})=>({bank_account_id:uuid(),party_id:uuid(),amount:'1000',currency:'XTS',direction:'OUTFLOW',actual_at:new Date(Date.now()-60_000).toISOString(),external_ref:'TXN-0001',evidence_id:uuid(),...o});
const planPay=(T,tender,allocs,tx=admin)=>tx`SELECT api._plan_supplier_payment(${T}::uuid,${tender===null?null:tx.json(tender)}::jsonb,${allocs===null?null:tx.json(allocs)}::jsonb) AS r`.then(r=>r[0].r);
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
    'the six functions: definer-owned, pinned search_path, no app, reader or PUBLIC EXECUTE');
  const by=n=>o.fns.find(f=>f.n===n);
  ok(by('_plan_supplier_payment').def&&by('_plan_supplier_payment').vol==='v'&&o.fns.filter(f=>f.def).length===1,'only the plan is SECURITY DEFINER; it is VOLATILE (it takes transaction locks)');
  ok(by('_open_item_position').vol==='s'&&by('_bank_tender_request').vol==='s'&&['_w3_field_fault','_open_item_allocation_request','_allocation_reversal_request'].every(n=>by(n).vol==='i'),
    'the position and the tender contract are STABLE, the other contracts IMMUTABLE');
  o.k=(await admin`SELECT (SELECT count(*)::int FROM iam.grantable_action WHERE handler_migration='119' OR handler = ANY(${FN})) k1,(SELECT count(*)::int FROM sas.action_work_class WHERE handler_migration='119') k5`)[0];
  ok(o.k.k1===0&&o.k.k5===0,'no K-1 and no K-5 row: the core is not a command');
  o.cmds=await admin`SELECT action_key,handler_migration,state FROM iam.grantable_action WHERE action_key IN ('RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation') ORDER BY 1`;
  ok(eq(o.cmds,[{action_key:'AllocateOpenItem',handler_migration:'069',state:'HELD'},{action_key:'RecordManualBankTender',handler_migration:'074',state:'HELD'},{action_key:'ReverseTenderAllocation',handler_migration:'069',state:'HELD'}]),
    'RecordManualBankTender, AllocateOpenItem and ReverseTenderAllocation stay K-1 HELD at their own migrations');
  o.holds=(await admin`SELECT conrelid::regclass::text t FROM pg_constraint WHERE conrelid = ANY(${PAY_HELD}::regclass[]) AND conname LIKE '%\_unadmitted' AND pg_get_constraintdef(oid)='CHECK (false)'`).map(r=>r.t).sort();
  ok(eq(o.holds,[...PAY_HELD].sort()),'every pay.* table of the payment path and fin.open_item_allocation keep CHECK (false)');
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+("?pay"?\\s*\\.|"?fin"?\\s*\\.\\s*"?open_item_allocation)'}`).map(r=>r.f);
  ok(o.writers.length===0,'no function writes a pay.* table or fin.open_item_allocation');
  o.src=(await admin`SELECT string_agg(p.prosrc,' ') s FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${FN})`)[0].s;
  ok(!/\b(insert|update|delete|merge)\b/i.test(o.src.replace(/--[^\n]*/g,'')),'the six functions contain no write statement');delete o.src;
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
    ['a date only',{...t,actual_at:'2026-12-24'},'actual_at'],['the 30th of February',{...t,actual_at:'2026-02-30T10:00:00Z'},'actual_at'],['a bank reference with a space',{...t,external_ref:'TXN 1'},'external_ref'],
    ['an empty bank reference',{...t,external_ref:''},'external_ref'],['a bank reference of 161 characters',{...t,external_ref:'x'.repeat(161)},'external_ref'],['a party that is not a uuid',{...t,party_id:'mills'},'party_id']];
  o.tender_refused={};for(const [label,req,d] of T){const [out,detail]=await dOf('_bank_tender_request',req);o.tender_refused[label]=detail;ok(out===R.tender&&detail===d,'C-261 '+label+': 23514, path '+d);}
  ok((await dOf('_bank_tender_request',null))[0]===R.tender,'C-261 a null request: 23514');
  ok((await fn1('_bank_tender_request',{...t,amount:'9'.repeat(26)+'.99999999',external_ref:'x'.repeat(160)})).amount==='9'.repeat(26)+'.99999999','C-261 the largest amount and a reference of 160 characters are accepted');
  const a={open_item_id:uuid().toUpperCase(),tender_id:uuid(),amount:'600.00',currency:'XTS',allocation_basis_id:uuid()};
  o.alloc=await fn1('_open_item_allocation_request',a);ok(eq(o.alloc,{...a,open_item_id:a.open_item_id.toLowerCase(),amount:'600'}),'C-202: the five Master fields, normalized');
  for(const [label,req,d] of [['without allocation_basis_id',(({allocation_basis_id,...r})=>r)(a),'allocation_basis_id'],['a zero amount',{...a,amount:'0.0'},'amount: out of range'],['an unknown key',{...a,evidence_id:uuid()},'request: unknown key'],['a tender that is not a uuid',{...a,tender_id:'1'},'tender_id']]){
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
  for(const [label,al] of [['no allocation',[]],['a null list',null],['an allocation with an unknown key',[{...one[0],currency:'XTS'}]],['an open item named twice',[one[0],{...one[0],amount:'2'}]],['a zero allocation',[{...one[0],amount:'0'}]]]){
    const x=await nw(()=>planPay(A.T,tenderReq(),al));ok(x.out===R.request&&empty(x.changed),label+': 23514 before the marker check');}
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
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'118')`;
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
    VALUES (${id},${X.T},'method_version_ref','moving-average/1',${X.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
await sleep(1500);AT0=new Date();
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
  for(const f of FN){const e=await refusal(()=>w`SELECT count(*) FROM pg_proc WHERE has_function_privilege(current_user, ('api.'||${f})::regproc, 'EXECUTE')`);ok(e==='OK','(privilege lookup for '+f+')');}
  const e1=await refusal(()=>w`SELECT api._plan_supplier_payment(${A.T}::uuid,${w.json(tenderReq())}::jsonb,${w.json([{open_item_id:uuid(),amount:'1'}])}::jsonb)`),
    e2=await refusal(()=>w`SELECT api._bank_tender_request(${w.json(tenderReq())}::jsonb)`),e3=await refusal(()=>as('clerk',tx=>tx`SELECT api._open_item_position(${A.T}::uuid,${uuid()}::uuid)`));
  o.app=[e1,e2,e3];ok([e1,e2,e3].every(e=>e.startsWith('42501:')),'the app role and a bound subject cannot execute the plan, a contract or the position');
  const stubs=[];for(const [fn,req] of [['record_manual_bank_tender',tenderReq()],['allocate_open_item',{open_item_id:uuid(),tender_id:uuid(),amount:'1',currency:'XTS',allocation_basis_id:uuid()}]]){
    const x2=await nw(()=>as('clerk',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('clerk')},${A.T}::uuid,${tx.json(req)},${key('w3')})`));stubs.push(x2.out);ok(x2.out.startsWith('55000:HELD: ')&&empty(x2.changed),'api.'+fn+' is still HELD, nothing written');}
  o.stubs=stubs;
});
// ======================================================================== SIMULATED ADMISSION of orders and receipts (this throwaway database only)
for(const t of HELD4)await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT ${t.split('.')[1]}_unadmitted`);
let nOrder=0;
const order=async({X=A,supplier=MILLS,entity=EA,currency='XTS',state='PART_RECEIVED',lines})=>{const id=uuid(),ids=[];let n=0;
  await admin`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
    VALUES (${id},${X.T},1,now(),now(),${supplier},${entity},${'PO-PIP-'+(++nOrder)},${currency},'1000000000',${state})`;
  for(const l of lines){const lid=uuid();ids.push(lid);
    await admin`INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
      VALUES (${lid},${X.T},1,now(),now(),${id},${++n},${l.item},'Synthetic order line',${l.qty},${l.uom},${l.price})`;}
  return {id,lines:ids,spec:lines,supplier,entity,currency,X};};
// a receipt: evidence and lines (direct rows), and unless posted:false the receipt writer's stock side through the real 116 engine
const receive=async(po,{lines,posted=true,X=po.X}={})=>{const id=uuid(),ids=[];let n=0;
  const ev=await seedEvidence(X.T,X.R,X.vf,{key:'grn-'+id.slice(0,8),body:JSON.stringify({synthetic_goods_receipt:id})});const O=await occ(X.T);
  await admin`INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
    VALUES (${id},${X.T},1,clock_timestamp(),clock_timestamp(),${po.id},${O},clock_timestamp(),${ev.artifact},'RECORDED')`;
  for(const l of lines){const lid=uuid();ids.push(lid);
    await admin`INSERT INTO pur.receipt_line (id,tenant_id,parent_id,line_no,po_line_id,qty_received,uom_id,lot_code,inspection_ref,location_id,condition)
      VALUES (${lid},${X.T},${id},${++n},${po.lines[l.line??0]},${l.qty},${l.uom},NULL,NULL,${l.loc??MAIN.loc},'GOOD')`;}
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


// more simulated admission for this card: bank accounts (no producer exists) and, for PSP-06, earlier allocations (their writer is not built)
for(const [t,c] of [['pay.bank_account','bank_account_unadmitted'],['fin.open_item_allocation','open_item_allocation_unadmitted']])await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT ${c}`);
const bank=async(X,E,cur='XTS',state='ACTIVE')=>{const id=uuid();await admin`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state)
  VALUES (${id},${X.T},${E},${'bank-'+id.slice(0,8)},${cur},'****0001',${state})`;return id;};
const evidence=async X=>(await seedEvidence(X.T,X.R,X.vf,{key:'bank-'+uuid().slice(0,8),body:JSON.stringify({synthetic_bank_statement_line:uuid()})})).artifact;
const BANK=await bank(A,EA),BANK2=await bank(A,EA2),BANK_XTT=await bank(A,EA,'XTT'),BANK_OFF=await bank(A,EA,'XTS','CLOSED'),BANKB=await bank(B,EB),EV=await evidence(A),EVB=await evidence(B);
const tender=(o={})=>tenderReq({bank_account_id:BANK,party_id:MILLS,evidence_id:EV,...o});
// a real payable: an order, its receipt and stock movement, and the invoice through the 118 writer; returns the open item ids
const payable=async({qty='10',price='60',supplier=MILLS,loc=MAIN.loc}={})=>{const po=await order({supplier,lines:[{item:I.nails,qty,uom:U.kg,price}]});
  const r=await receive(po,{lines:[{qty,uom:U.kg,loc,val:String(Number(qty)*Number(price))}]});
  return (await send(invoice(po,[r],[{qty,price,alloc:[[r.lines[0],String(Number(qty)*1000),U.g]]}]))).open_item_ids[0];};
const allocate=async(item,amount,original=null)=>{const id=uuid();await admin`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id)
  VALUES (${id},${A.T},1,now(),now(),${item},${await occ()},'fin.allocation',${amount},${original})`;return id;};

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
  ok(plan.posting_facts.fx_required===false&&plan.posting_facts.entity_base_currency==='XTS'&&plan.posting_facts.period_at_actual_at?.state==='OPEN'&&plan.posting_facts.bank_reference_checked===false,
    'posting facts: no FX, the OPEN period of the payment instant, and the bank reference was NOT checked for a duplicate (no storage to check against)');
  const again=await planPay(A.T,t,[{open_item_id:pBranch,amount:'500'},{open_item_id:pMain,amount:'6660.0'},{open_item_id:p1,amount:'600.00'}]);
  ok(again.payload_hash===plan.payload_hash,'the same payment with the allocations in another order and spelling has the same payload hash');
  ok((await planPay(A.T,t,[{open_item_id:p1,amount:'599'}])).payload_hash!==plan.payload_hash,'another allocation is another payload');
  ok((await planPay(A.T,tender({amount:'600'}),[{open_item_id:p1,amount:'600'}])).totals.unallocated==='0','a payment that is allocated in full leaves nothing unallocated');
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

// ======================================================================== earlier allocations and reversals
await test('PSP-06',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable();const a1=await allocate(p,'200');
  o.after_200=await position(A.T,p);ok(eq([o.after_200.allocated,o.after_200.reversed,o.after_200.outstanding,o.after_200.state],['200','0','400','PARTIAL']),'after an allocation of 200: 400 outstanding, PARTIAL');
  const over=await why(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'400.00000001'}]));ok(over.out===R.over,'one hundred-millionth above the 400 still outstanding: refused');
  const fit=await planPay(A.T,tender(),[{open_item_id:p,amount:'400'}]);ok(fit.allocations[0].outstanding_before==='400'&&fit.allocations[0].state_after==='CLEARED','the remaining 400 clears it');
  await allocate(p,'50',a1);
  o.after_reversal=await position(A.T,p);ok(eq([o.after_reversal.allocated,o.after_reversal.reversed,o.after_reversal.outstanding,o.after_reversal.state],['200','50','450','PARTIAL']),'after a reversal of 50 of that allocation: 450 outstanding');
  ok((await planPay(A.T,tender(),[{open_item_id:p,amount:'450'}])).allocations[0].state_after==='CLEARED'&&(await why(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'450.01'}]))).out===R.over,'450 fits, 450.01 does not');
  await allocate(p,'450');
  o.cleared=await position(A.T,p);ok(o.cleared.state==='CLEARED'&&o.cleared.outstanding==='0','fully allocated: CLEARED, nothing outstanding');
  ok((await why(()=>planPay(A.T,tender(),[{open_item_id:p,amount:'0.00000001'}]))).out===R.over,'a cleared payable takes nothing more');
  const a3=await allocate(await payable(),'600');const full=(await admin`SELECT open_item_id FROM fin.open_item_allocation WHERE id=${a3}`)[0].open_item_id;await allocate(full,'600',a3);
  o.reopened=await position(A.T,full);ok(o.reopened.state==='OPEN'&&o.reopened.outstanding==='600','an allocation reversed in full leaves the payable OPEN again');
});

// ======================================================================== two plans, one open item
await test('PSP-07',async(o,ok)=>{
  o.evidence=SIM;
  const p=await payable(),c1=session(),c2=session();
  try{
    let release,started;const gate=new Promise(r=>release=r),go=new Promise(r=>started=r);
    const t1=c1.begin(async tx=>{const r=await planPay(A.T,tender(),[{open_item_id:p,amount:'600'}],tx);started();await gate;return r;});
    await go;
    const t2=why(()=>c2.begin(tx=>planPay(A.T,tender(),[{open_item_id:p,amount:'600'}],tx)));
    let waiting=0;for(let i=0;i<100&&!waiting;i++){waiting=(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n;if(!waiting)await sleep(50);}
    o.second_waited=waiting>0;ok(o.second_waited,'a second plan against the same open item waits while the first transaction is open');
    // the lock is the one the 087 insert trigger takes: a direct allocation insert waits on it too, so a plan and a stored allocation cannot interleave
    release();const [r1,r2]=await Promise.all([t1,t2]);
    ok(r1.totals.allocated==='600'&&r2.out==='OK'&&r2.value.totals.allocated==='600','both plans are answered once the first transaction ends (a plan reserves nothing)');
  }finally{await c1.end();await c2.end();}
  // two payments naming the same two payables in opposite order do not deadlock (locks are taken in id order)
  const pa=await payable(),pb=await payable(),d1=session(),d2=session();
  try{
    const outs=await Promise.all([[pa,pb],[pb,pa]].map((ids,i)=>why(()=>[d1,d2][i].begin(async tx=>{const r=await planPay(A.T,tender({amount:'1200'}),ids.map(id=>({open_item_id:id,amount:'600'})),tx);await sleep(300);return r.totals.allocated;}))));
    o.opposite=outs.map(x=>x.out==='OK'?x.value:x.out);ok(eq(o.opposite,['1200','1200']),'two payments naming the same payables in opposite order: both answered, no deadlock');
  }finally{await d1.end();await d2.end();}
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

// ======================================================================== what needs storage the Master does not have yet
notRun('PSP-09','a supplier payment cannot be stored or posted yet: the Master has no columns for it (K-145) and every public command of the path is HELD. This card builds the non-posting core only; nothing here is an acceptance of a payment.',[
  'T-307 pay.tender columns for bank_account_id, party_id, direction, actual_at, external_ref and evidence_id, and the unique key (bank account, external reference): K-145 item 2; until then a duplicate bank reference cannot be refused',
  'the link from a tender to an open item allocation (T-103 has no tender_id, currency or allocation_basis_id; allocation_basis_id references nothing in the Master; T-308 / T-309 need a customer order, K-036): K-145 item 3',
  'the posting rule: does the tender post the bank side (with which business and site, H-21.2a) and each allocation only clear the payable, or does each allocation post Dr payable / Cr bank at the payable\'s own business and site; the clearing account for an unallocated remainder, an advance or an overpayment; the ledger account of a bank account',
  'the producer of pay.bank_account rows and the bank evidence kind pair on C/299 (K-145 item 6); here an artifact only has to exist',
  'the writers: the tender and the allocation in one locked transaction through the private api._post_native_journal, one writer per effect with direct INSERT refused, idempotent replay, closed period refused, reversal by link (C-263: original-linked reversal, no bank movement), rollback',
  'cash payment to a supplier (C-260 is inflow only; K-139), customer collections (INFLOW, B05), another currency (FX basis explicit)',
  'the public commands RecordManualBankTender, AllocateOpenItem and ReverseTenderAllocation: K-1 promotion, authorization before field refusal, command receipt and audit row',
]);
H.OUT['PSP-09'].observed.simulated_cases=['PSP-04','PSP-05','PSP-06','PSP-07','PSP-08'];
H.OUT['PSP-09'].observed.acceptance=false;

await finish('b04_psp_postgres');
