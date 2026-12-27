// B04 card W4 (#180, lane L2, C10-PURCHASE): a supplier paid in cash out of a drawer, receipt key b04_pcp_postgres.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain (151 this writer).
// Under test (migration 151, private, definer-only): api._cash_payment_request and api._post_supplier_cash_payment (control's rulings K-145 (4),
// (5) and K-146 (3), (5)), together with the helpers of 144 and the drawers of 150 that they use.
//
// Evidence (observed.evidence on every case):
//   SHIPPED_SCHEMA    the database exactly as the migrations leave it.
//   SYNTHETIC         the same database, armed as a synthetic one. Drawers, payments and journals are written by the real 150, 151 and 113
//                     code. The BILLS are fixtures: a real journal of the 113 engine, and its payable open item put in by the definer
//                     through the invoice writer's own flag (the whole chain order, receipt, invoice, payment is the suite of 144). The public
//                     commands stay HELD, so nothing here is an acceptance of a cash payment (acceptance:false).
//
//   PCP-01  structure: private functions, no K-1 / K-5 row, the storage of a cash tender, the commands beside them.
//   PCP-02  the request form.
//   PCP-03  unarmed: shapes first, then the missing marker; nothing written.
//   PCP-04  one payment worked out by hand: two bills and an advance, the drawer, the journals, the close.
//   PCP-05  every refusal of the payment, with nothing written.
//   PCP-06  the drawer decides: HOLD, closed, dates, the cash that is there, one voucher once.
//   PCP-07  a wrong allocation corrected by the 144 reversal: the bill opens again, the drawer does not move.
//   PCP-08  idempotent replay on the occurrence; anything else there is 23505.
//   PCP-09  two sessions: the same cash, the same bill, the same voucher, a close, crossed payments.
//   PCP-10  the tender table behind the writers.
//   PCP-11  isolation: another tenant, REPEATABLE READ, a suspended tenant, a dead marker, the caller's context, a failing caller.
//   PCP-12  reconciliation of everything above.
//   PCP-13  NOT_RUN with re-entry.
//
// Usage: node tests/b04-pay-cash-payment-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database] = process.argv;
const H=await harness('b04pcp',['clerk','setter','other']);
const {admin,P,nw,test,notRun,setup,finish,seedEvidence,as,S}=H;let nkey=0;const key=k=>`${k}-pcp-${++nkey}-${uuid().slice(0,8)}`;
const empty=c=>Object.keys(c).length===0;
const norm=v=>Array.isArray(v)?v.map(norm):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,norm(v[k])])):v;
const eq=(a,b)=>JSON.stringify(norm(a))===JSON.stringify(norm(b));
const ROLL=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const why=async f=>{try{return {out:'OK',value:await f()};}catch(e){return {out:e?.code?`${e.code}:${e.message}`:String(e?.message??e),detail:e?.detail??null};}};
const SHIPPED='SHIPPED_SCHEMA',SYN='SYNTHETIC: drawers, payments and journals by the real 150, 151 and 113 code; bills, people, sites and accounts are fixtures (acceptance:false)';

const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk','setter'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId;
const HB=(k,t)=>`55000:HELD: ${k}: ${t}`;
const R={
  post:'23514:cash_payment_post_invalid',req:'23514:cash_payment_request_invalid',list:'23514:supplier_payment_request_invalid',same:'23514:cash_payment_same_person',conflict:'23505:cash_payment_effect_conflict',
  unarmed:HB('CASH_NOT_ADMITTED','cash shifts are kept only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))'),tenant:'55000:HELD: tenant unknown or not ACTIVE',
  noBill:HB('PAYMENT_WITHOUT_BILL_HELD','a payment that names no bill is a pure advance to the supplier; re-entry a control ruling on advances without a bill'),
  otherSite:HB('CASH_PAYMENT_OTHER_SITE_HELD',"this bill is owed at another site or business than the drawer's, and every site's cash is its own (H-21.2a); re-entry the transfer rule between sites"),
  future:'23514:cash_payment_in_future',actor:'23503:cash_payment_actor_unknown',approver:'23503:cash_payment_approver_unknown',party:'23503:cash_payment_party_unknown',evidence:'23503:cash_payment_evidence_unknown',
  none:'23503:cash_payment_no_shift',state:'23514:cash_payment_shift_state',cur:'23514:cash_payment_currency_mismatch',before:'23514:cash_payment_before_last_event',cash:'23514:cash_payment_not_enough_cash',voucher:'23505:cash_payment_voucher_used',
  basis:'23514:cash_payment_basis_mismatch',account:'23514:cash_payment_account_invalid',exceeds:'23514:supplier_payment_exceeds_tender',item:'23503:supplier_payment_open_item_unknown',entity:'23514:supplier_payment_entity_mismatch',
  itemParty:'23514:supplier_payment_party_mismatch',beforeBill:'23514:supplier_payment_before_bill',over:'23514:supplier_payment_over_allocated',rr:'C1E03:',
};
const FN=['_cash_payment_request','_post_supplier_cash_payment'];
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing
const ctx={};
const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'pay.cash_shift',${id},${'0'.repeat(64)},${P.clerk},now(),now(),'RECORDED')`;return id;};
const j=(tx,v)=>v===null?null:tx.json(v);
const act=async({T=A.T,o,actor=P.clerk,req,basis={}},tx=admin)=>(await tx`SELECT api._record_cash_shift_action(${T}::uuid,${o===undefined?await occ(T):o}::uuid,${actor}::uuid,${j(tx,req)}::jsonb,${j(tx,basis)}::jsonb) AS r`)[0].r;
const give=async({T=A.T,o,actor=P.clerk,req},tx=admin)=>(await tx`SELECT api._record_cash_handover(${T}::uuid,${o===undefined?await occ(T):o}::uuid,${actor}::uuid,${j(tx,req)}::jsonb) AS r`)[0].r;
const fn1=(name,req,tx=admin)=>tx`SELECT ${tx.unsafe('api.'+name)}(${j(tx,req)}::jsonb) AS r`.then(r=>r[0].r);
const position=(id,T=A.T,tx=null)=>{const f=async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;return (await t`SELECT api._cash_shift_position(${T}::uuid,${id}::uuid) AS r`)[0].r;};return tx?f(tx):admin.begin(f);};
const blocked=async()=>{for(let i=0;i<200;i++){if((await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n)return true;await sleep(25);}return false;};
const race=async(first,second)=>{const s1=session(),s2=session();let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);
  try{const t1=why(()=>s1.begin(async tx=>{await first(tx);go();await gate;}));t1.then(()=>go());await started;const t2=why(()=>s2.begin(tx=>second(tx)));const waited=await blocked();free();return [waited,(await t1).out,(await t2).out];}
  finally{free();await s1.end();await s2.end();}};

const pay=async({T=A.T,o,actor=P.clerk,approver=P.setter,policy=POLICY,req,al,basis={}},tx=admin)=>(await tx`SELECT api._post_supplier_cash_payment(${T}::uuid,${o===undefined?await occ(T):o}::uuid,${actor}::uuid,${approver}::uuid,${policy}::uuid,
  ${j(tx,req)}::jsonb,${j(tx,al)}::jsonb,${j(tx,basis)}::jsonb) AS r`)[0].r;

// ======================================================================== structure (the database as migrated)
await test('PCP-01',async(o,ok)=>{
  o.evidence=SHIPPED;
  o.fns=await admin`SELECT p.proname n, p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${FN}) ORDER BY 1`;
  ok(eq(o.fns.map(f=>[f.n,f.def,f.vol]),[[FN[0],false,'s'],[FN[1],true,'v']])&&o.fns.every(f=>f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub&&f.definer),'two functions: definer-owned, pinned search_path, no app, reader or PUBLIC EXECUTE');
  o.k=(await admin`SELECT (SELECT count(*)::int FROM iam.grantable_action WHERE handler = ANY(${FN})) k1,(SELECT count(*)::int FROM sas.action_work_class WHERE handlers && ${FN}::text[]) k5`)[0];ok(o.k.k1===0&&o.k.k5===0,'no K-1 and no K-5 row');
  o.cmds=await admin`SELECT action_key,state FROM iam.grantable_action WHERE action_key IN ('RecordCashTender','ManageCashShift','RecordCashHandover') ORDER BY 1`;ok(o.cmds.length===3&&o.cmds.every(c=>c.state==='SUPPORTED'),'the drawer has its commands (152) and cash from a customer too (178); a payment out of it has none here');
  o.cons=(await admin`SELECT conname n FROM pg_constraint WHERE conrelid='pay.tender'::regclass AND contype IN ('c','f') AND convalidated AND conname = ANY(${['tender_facts_of_one_source','tender_cash_other_approver','tender_cash_out_only','tender_cash_positive','tender_actor_id_fkey','tender_approver_id_fkey','tender_cash_shift_unadmitted','tender_bank_facts_all_or_none','tender_unadmitted']}) ORDER BY 1`).map(r=>r.n);
  ok(eq(o.cons,['tender_actor_id_fkey','tender_approver_id_fkey','tender_cash_other_approver','tender_cash_positive','tender_facts_of_one_source']),'a tender is a bank\'s, a drawer\'s or neither; the hold on cash_shift_id is gone');
  o.ix=(await admin`SELECT pg_get_indexdef('pay.tender_cash_voucher_once'::regclass) d`)[0].d;ok(o.ix.startsWith('CREATE UNIQUE INDEX')&&o.ix.endsWith('(tenant_id, evidence_id) WHERE (cash_shift_id IS NOT NULL)'),'one voucher, one cash payment');
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?pay"?\\s*\\.\\s*"?tender\\M'} ORDER BY 1`).map(r=>r.f);
  ok(eq(o.writers,['api._post_supplier_cash_payment','api._post_supplier_payment','api.record_cash_tender','api.record_operating_expense','api.record_verified_refund','api.reverse_operating_expense','api.reverse_supplier_payment']),'seven writers of a tender: to a supplier from a drawer and from a bank account, an expense, and one that is taken back, into a drawer from a customer (178), back to a customer (181), and a payment to a supplier that came back (253)');
});

// ======================================================================== the request form
await test('PCP-02',async(o,ok)=>{
  o.evidence=SHIPPED;const q={site_id:uuid().toUpperCase(),custodian_id:uuid(),party_id:uuid(),amount:'950.00',currency:'XTS',actual_at:'2026-12-24T09:00:00+06:00',evidence_id:uuid()};
  o.ok=await fn1('_cash_payment_request',q);ok(eq(o.ok,{...q,site_id:q.site_id.toLowerCase(),amount:'950',actual_at:'2026-12-24T03:00:00.000000Z'}),'the seven fields, normalized');
  for(const [label,req,d] of [['null',null,'request'],['an array',[q],'request'],['an unknown key',{...q,note:'x'},'request: unknown key'],['a zero amount',{...q,amount:'0'},'amount: out of range'],['an amount as a number',{...q,amount:5},'amount'],['a site that is no uuid',{...q,site_id:'x'},'site_id'],
      ['no custodian',(({custodian_id,...r})=>r)(q),'custodian_id'],['no supplier',(({party_id,...r})=>r)(q),'party_id'],['no voucher',(({evidence_id,...r})=>r)(q),'evidence_id'],['a lower-case currency',{...q,currency:'xts'},'currency'],['an instant without offset',{...q,actual_at:'2026-12-24T09:00:00'},'actual_at'],['two faults: the first is named',{...q,site_id:'x',amount:'0'},'site_id']]){
    const x=await why(()=>fn1('_cash_payment_request',req));ok(x.out===R.req&&x.detail===d,label+': 23514, '+d);}
});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('PCP-03',async(o,ok)=>{
  o.evidence=SHIPPED;ok(!pre,'the database is not armed yet');const X=uuid(),req={site_id:uuid(),custodian_id:P.clerk,party_id:uuid(),amount:'5',currency:'XTS',actual_at:at(),evidence_id:uuid()},al=[{open_item_id:uuid(),amount:'5'}];
  const no=async(label,want,over)=>{const x=await nw(()=>pay({o:X,req,al,...over}));ok(x.out===want&&empty(x.changed),label+': '+want.slice(0,48)+', nothing written'+(x.out===want?'':' (got '+x.out+')'));};
  for(const [label,over] of [['no tenant',{T:null}],['no occurrence',{o:null}],['no actor',{actor:null}],['no approver',{approver:null}],['no policy version',{policy:null}],['no basis',{basis:null}],['a basis that is an array',{basis:[]}],['an unknown basis key',{basis:{x:1}}],['an advance account that is no uuid',{basis:{advance_account_id:'x'}}],['a null advance account',{basis:{advance_account_id:null}}]])await no(label,R.post,over);
  await no('a malformed request',R.req,{req:{...req,amount:'0'}});await no('a malformed list',R.list,{al:[{}]});await no('no list',R.list,{al:null});
  await no('approved by the one who records it',R.same,{approver:P.clerk});await no('approved by the cashier',R.same,{actor:P.setter,approver:P.clerk});await no('a payment',R.unarmed,{});
});

// ======================================================================== fixtures
if(!pre)await provisionIsolation(admin,database);
const entity=async(T,cur='XTS')=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${T},'ENTITY',${E},now()-interval '600 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04pcp-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04pcp-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
for(const c of ['CreateSite','CreateLocation']){await A.grant('owner',c);await B.grant('other',c);}
const business=async(X,E,name)=>{const Bz=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),${name},${PROFILE},'ACTIVE',${'setup-b04pcp-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},'2025-01-01T00:00:00Z',NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${X.T},'BUSINESS',${E},${Bz},'2025-01-01T00:00:00Z',NULL)`;});
  return Bz;};
const START=new Date(Date.now()-3600_000).toISOString();                                      // the sites exist since an hour, so a day can be told in minutes
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'pcp-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',${START},${P[who]},${d},${'k-pcp-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const safe=async(X,who,SI)=>{const L=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation'),O=await occ(X.T);
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now(),now(),${SI},${'SAFE-'+L.slice(0,8)},'SAFE','ACTIVE',NULL,${START},${P[who]},${d},${O})`;return L;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);
const BAKERY=await business(A,EA,'Synthetic bakery'),PAINT=await business(A,EA2,'Synthetic paint and hardware'),BB=await business(B,EB,'Synthetic other tenant');
const SAFES={};const siteWithSafe=async()=>{const s=await site(A,'owner',BAKERY);SAFES[s]=await safe(A,'owner',s);return s;};
const newSite=siteWithSafe;
const MAIN=await newSite(),BRANCH=await newSite(),STORE=await site(A,'owner',PAINT),SITEB=await site(B,'other',BB),SAFE=await safe(A,'owner',MAIN),SAFE2=await safe(A,'owner',BRANCH),SAFEB=await safe(B,'other',SITEB);
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const NOW0=new Date(),ym=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k,1)).toISOString().slice(0,10),endOf=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [T,E] of [[A.T,EA],[A.T,EA2],[B.T,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${ym(NOW0,-1)}::date,${endOf(NOW0,1)}::date)`;
ctx.CASH=await account(A.T,EA,'1000');ctx.CASH_X=await account(A.T,EA,'1001');ctx.OS=await account(A.T,EA,'6900','EXPENSE');ctx.AP=await account(A.T,EA,'2100','LIABILITY');ctx.GRNI=await account(A.T,EA,'2150','LIABILITY');ctx.ADV=await account(A.T,EA,'1500');
ctx.CASH2=await account(A.T,EA2,'1000');ctx.AP2=await account(A.T,EA2,'2100','LIABILITY');ctx.GRNI2=await account(A.T,EA2,'2150','LIABILITY');ctx.ADV2=await account(A.T,EA2,'1500');
const evidence=async X=>(await seedEvidence(X.T,X.R,X.vf,{key:'voucher-'+uuid().slice(0,8),body:JSON.stringify({synthetic_cash_voucher:uuid()})})).artifact;
const EV=await evidence(A),EVB=await evidence(B);
const KARIM=P.clerk,BOSS=P.setter,RINA=P.rev1,JAMAL=P.rev2,MINA=P.req;                       // cashiers and independent persons, all members of this tenant
const party=async(who,X,name)=>(await as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)}, ${X.T}::uuid,
  ${tx.json({party_name:name,party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})}, ${key('party')})`))[0].party_id;
await A.grant('setter','RegisterParty');await B.grant('other','RegisterParty');
const MILLS=await party('setter',A,'Synthetic Mills'),TRADERS=await party('setter',A,'Synthetic Traders'),SUPB=await party('other',B,'Synthetic Mills');
const sreq=(action,o={})=>({site_id:MAIN,custodian_id:KARIM,action,actual_at:at(),...(['OPEN','CLOSE'].includes(action)?{counted_amount:'0'}:{}),currency:'XTS',evidence_id:EV,...o});
const open=(amount,{s=MAIN,who=KARIM,led=ctx.CASH,...o}={},r={},tx=admin)=>act({actor:who,basis:{cash_ledger_account_id:led},...o,req:sreq('OPEN',{site_id:s,custodian_id:who,counted_amount:amount,...r})},tx);
const close=(amount,{s=MAIN,who=KARIM,limit,...o}={},r={},tx=admin)=>act({actor:who,basis:limit===undefined?{}:{difference_limit:limit},...o,req:sreq('CLOSE',{site_id:s,custodian_id:who,counted_amount:amount,...r})},tx);
const hold=({s=MAIN,who=KARIM,by=BOSS,...o}={},r={},tx=admin)=>act({actor:by,...o,req:sreq('HOLD',{site_id:s,custodian_id:who,...r})},tx);
const release=({s=MAIN,who=KARIM,by=RINA,...o}={},r={},tx=admin)=>act({actor:by,...o,req:sreq('RELEASE',{site_id:s,custodian_id:who,...r})},tx);
// OUT stands for the safe of the site where the other person's drawer runs: cash leaves a drawer for a safe or another drawer, never for a pocket
const OUT='OUT',safeOf=async(who,tx)=>SAFES[(await tx`SELECT s.site_id FROM pay.cash_shift s WHERE s.tenant_id=${A.T} AND s.custodian_id=${who} AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.shift_id=s.id AND e.kind='CLOSE') ORDER BY s.created_at DESC LIMIT 1`)[0].site_id];
const hand=async(from,to,amount,r={},o={},tx=admin)=>give({...o,req:hreq(from===OUT?await safeOf(to,tx):from,to===OUT?await safeOf(from,tx):to,amount,r)},tx);
const expected=async id=>(await position(id)).expected;
const hreq=(from,to,amount,o={})=>({from_custodian_id:from,to_custodian_id:to,amount,currency:'XTS',actual_at:at(),evidence_ids:[EV],...o});
const bal=async(acct,s=null)=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${acct} AND (${s}::uuid IS NULL OR site_id=${s})`)[0].b;
const fresh=async(amount='1000',who=KARIM)=>{const s=await newSite();const r=await open(amount,{s,who});return {s,id:r.cash_shift_id,who};};   // a drawer of its own
const noOf=ok=>async(label,want,f)=>{if(!spare.length)spare.push(await evidence(A));const x=await nw(f);ok(x.out===want&&Object.keys(x.changed).every(k=>k==='ops.occurrence'),label+': '+want.slice(0,60)+', nothing written'+(x.out===want?'':' (got '+x.out+')'));};

// a bill as a fixture: its journal by the 113 engine (Dr received not invoiced / Cr payable) and its open item by the definer under the invoice writer's flag
const bill=async(amount,{s=MAIN,b=BAKERY,E=EA,who=MILLS,ap=ctx.AP,gr=ctx.GRNI,when=at()}={})=>{const O=await occ(),id=uuid(),l=(account_id,side)=>({account_id,business_id:b,site_id:s,side,transaction_amount:amount,currency:'XTS',fx_rate:'1'});
  const jid=(await admin`SELECT api._post_native_journal(${A.T}::uuid,${E}::uuid,${O}::uuid,'FIN_JOURNAL','pcp.bill',${POLICY}::uuid,${when}::timestamptz,${admin.json([l(gr,'DEBIT'),l(ap,'CREDIT')])}::jsonb,NULL) j`)[0].j;
  await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w2_invoice_writer','1',true)`;
    await tx`INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
      SELECT ${id},${A.T},1,now(),now(),${E},${who},x.id,${ym(NOW0,1)}::date,${amount}::numeric,'XTS','OPEN' FROM fin.journal_line x WHERE x.tenant_id=${A.T} AND x.journal_id=${jid} AND x.credit_base>0`;});
  return id;};
const owed=async id=>{const f=async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${A.T},true)`;return (await t`SELECT api._open_item_position(${A.T}::uuid,${id}::uuid) AS r`)[0].r;};return admin.begin(f);};
const spare=[],voucher=async()=>spare.pop()??evidence(A);                              // a refusal is measured with its voucher made beforehand
const preq=(o={})=>({site_id:MAIN,custodian_id:KARIM,party_id:MILLS,amount:'1',currency:'XTS',actual_at:at(),evidence_id:uuid(),...o});
// one cash payment on a new occurrence with a new voucher; pairs [open item, amount]; larger than its pairs = with the advance account
const cashOut=async(d,pairs,{amount,basis,q={},...o}={},tx=admin)=>{const sum=pairs.reduce((n,[,a])=>n+Number(a),0),total=amount??String(sum);
  return pay({...o,req:preq({site_id:d.s,custodian_id:d.who,amount:total,...(q.evidence_id===undefined?{evidence_id:await voucher()}:{}),...q}),al:pairs.map(([open_item_id,a])=>({open_item_id,amount:a})),basis:basis??(Number(total)>sum?{advance_account_id:ctx.ADV}:{})},tx);};
const undo=async(allocation_id,amount,adv=ctx.ADV)=>(await admin`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${await occ()}::uuid,${POLICY}::uuid,${at()}::timestamptz,
  ${admin.json({allocation_id,reversal_amount:amount,currency:'XTS',reason:'Synthetic wrong bill',evidence_id:EV,review_id:uuid(),allocation_kind:'FIN_OPEN_ITEM'})}::jsonb,${admin.json({advance_account_id:adv})}::jsonb) r`)[0].r;
const lines=async id=>(await admin`SELECT account_id a,business_id b,site_id s,trim_scale(debit_base)::text d,trim_scale(credit_base)::text c FROM fin.journal_line WHERE journal_id=${id} ORDER BY debit_base DESC`).map(r=>({...r}));

// ======================================================================== one payment, by hand
await test('PCP-04',async(o,ok)=>{
  o.evidence=SYN;const d=await fresh('1000'),b1=await bill('600',{s:d.s}),b2=await bill('400',{s:d.s}),t=at(),V=await voucher(),O=await occ();
  // 950 out of 1000: 600 clears the first bill, 300 of 400 the second, 50 is an advance; 50 stay in the drawer
  const r=await cashOut(d,[[b2,'300'],[b1,'600.00']],{amount:'950',o:O,q:{actual_at:t,evidence_id:V}});o.result=r;
  ok(r.state==='RECORDED'&&r.cash_shift_id===d.id&&eq(r.totals,{tender:'950',allocated:'900',unallocated:'50'})&&r.allocations.length===2&&r.advance.amount==='50'&&!r.replayed,'950 paid: 600 and 300 on two bills, 50 as an advance');
  const row=(await admin`SELECT * FROM pay.tender WHERE id=${r.tender_id}`)[0];
  ok(eq({k:row.kind,a:Number(row.amount),c:row.currency,p:row.party_id,dir:row.direction,at:row.actual_at.toISOString(),e:row.evidence_id,sh:row.cash_shift_id,w:row.actor_id,ap:row.approver_id,o:row.occurrence_id,slot:row.tender_slot,ba:row.bank_account_id,ref:row.external_ref,led:row.bank_ledger_account_id,at0:row.attempt_id},
    {k:'MANUAL_CASH',a:950,c:'XTS',p:MILLS,dir:'OUTFLOW',at:t,e:V,sh:d.id,w:KARIM,ap:BOSS,o:O,slot:'pay.tender',ba:null,ref:null,led:null,at0:null}),'the tender row, field by field: the shift, the voucher, who recorded and who approved');
  const of=id=>r.allocations.find(a=>a.open_item_id===id);
  for(const [id,amt] of [[b1,'600'],[b2,'300']])ok(eq(await lines(of(id).journal_id),[{a:ctx.AP,b:BAKERY,s:d.s,d:amt,c:'0'},{a:ctx.CASH,b:BAKERY,s:d.s,d:'0',c:amt}]),`${amt}: Dr payable, Cr cash, at the shop's own business and site`);
  ok(eq(await lines(r.advance.journal_id),[{a:ctx.ADV,b:BAKERY,s:d.s,d:'50',c:'0'},{a:ctx.CASH,b:BAKERY,s:d.s,d:'0',c:'50'}]),'50: Dr supplier advance, Cr cash');
  o.dates=(await admin`SELECT count(*)::int n FROM fin.journal WHERE occurrence_id=${O} AND posted_at=${t}::timestamptz AND policy_version_id=${POLICY} AND entity_id=${EA}`)[0].n;ok(o.dates===3,'three journals, all at the moment of the payment');
  o.owed=[await owed(b1),await owed(b2),await owed(r.advance.open_item_id)].map(x=>[x.state,x.outstanding,x.side]);ok(eq(o.owed,[['CLEARED','0','PAYABLE'],['PARTIAL','100','PAYABLE'],['OPEN','50','RECEIVABLE']]),'the first bill is paid, the second still owes 100, the supplier owes 50');
  const p=await position(d.id);ok(p.tenders_out==='950'&&p.tenders_in==='0'&&p.expected==='50'&&p.last_at===t.replace('Z','000Z'),'the drawer: 1000 - 950 = 50 expected');
  ok(await bal(ctx.CASH,d.s)==='-950','the cash account fell by exactly what was handed out');
  const c=await close('50',{s:d.s});ok(c.expected==='50'&&c.difference==='0','the count agrees');
  const e=await fresh('10'),b3=await bill('10',{s:e.s}),x=await cashOut(e,[[b3,'10']],{actor:BOSS,approver:RINA});ok(x.advance===null&&await expected(e.id)==='0','someone else may record it, a third person approves; the last unit may go');await close('0',{s:e.s});
  const F=await fresh('5',KARIM),b4=await bill('5',{s:F.s});const y=await cashOut(F,[[b4,'2.5']]),z=await cashOut(F,[[b4,'2.5']]);ok(y.tender_id!==z.tender_id&&(await owed(b4)).state==='CLEARED','one bill in two payments');await close('0',{s:F.s});
});

// ======================================================================== refusals
await test('PCP-05',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok),d=await fresh('1000'),b=await bill('600',{s:d.s}),pr=[[b,'600']];
  await no('no bill at all',R.noBill,()=>cashOut(d,[],{amount:'5',basis:{}}));await no('in the future',R.future,()=>cashOut(d,pr,{q:{actual_at:new Date(Date.now()+60_000).toISOString()}}));
  await no('recorded by someone who is no member',R.actor,()=>cashOut(d,pr,{actor:P.other}));await no('approved by someone who is no member',R.approver,()=>cashOut(d,pr,{approver:P.other}));
  await no('approved by the cashier',R.same,()=>cashOut(d,pr,{actor:RINA,approver:KARIM}));await no('approved by the recorder',R.same,()=>cashOut(d,pr,{actor:RINA,approver:RINA}));
  await no('an unknown supplier',R.party,()=>cashOut(d,pr,{q:{party_id:uuid()}}));await no('another tenant\'s supplier',R.party,()=>cashOut(d,pr,{q:{party_id:SUPB}}));
  await no('an unknown voucher',R.evidence,()=>cashOut(d,pr,{q:{evidence_id:uuid()}}));await no('another tenant\'s voucher',R.evidence,()=>cashOut(d,pr,{q:{evidence_id:EVB}}));await no('another currency',R.cur,()=>cashOut(d,pr,{q:{currency:'XTT'}}));
  await no('an unknown bill',R.item,()=>cashOut(d,[[uuid(),'5']]));await no('another supplier\'s bill',R.itemParty,()=>cashOut(d,pr,{q:{party_id:TRADERS}}));await no('more than the bill owes',R.over,()=>cashOut(d,[[b,'600.00000001']]));
  const b2=await bill('5',{s:STORE,b:PAINT,E:EA2,ap:ctx.AP2,gr:ctx.GRNI2}),b3=await bill('5',{s:BRANCH});await no('another legal entity\'s bill',R.entity,()=>cashOut(d,[[b2,'5']]));await no('a bill of another site',R.otherSite,()=>cashOut(d,[[b3,'5']]));
  const x=await why(()=>cashOut(d,[[b,'5'],[b3,'5']]));ok(x.detail==='allocations[2]','the refusal names the bill of the other site');
  const late=await bill('5',{s:d.s});await no('before its bill',R.beforeBill,async()=>cashOut(d,[[late,'5']],{q:{actual_at:(await admin`SELECT posted_at p FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id JOIN fin.open_item i ON i.journal_line_id=l.id WHERE i.id=${late}`)[0].p.toISOString().replace(/(\d{3})Z$/,(_,m)=>String(m-1).padStart(3,'0')+'Z')}}));
  await no('less than its bills',R.exceeds,()=>cashOut(d,pr,{amount:'599'}));await no('a remainder without an advance account',R.basis,()=>cashOut(d,pr,{amount:'601',basis:{}}));await no('an advance account without a remainder',R.basis,()=>cashOut(d,pr,{basis:{advance_account_id:ctx.ADV}}));
  const adv=a=>({amount:'601',basis:{advance_account_id:a}});for(const [label,a] of [['an unknown advance account',uuid()],['a liability',ctx.AP],['another entity\'s account',ctx.ADV2],['this drawer\'s own cash account',ctx.CASH]])await no(label,R.account,()=>cashOut(d,pr,adv(a)));
  const under=async(sql,f)=>{let e;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(q=>f(q)));});return e;};
  o.inactive=await under(`UPDATE fin.account SET state='INACTIVE' WHERE id='${ctx.ADV}'`,q=>cashOut(d,pr,adv(ctx.ADV),q));ok(o.inactive===R.account,'an inactive advance account is refused');
  const BK=await account(A.T,EA,'1510');o.bank=await under('SELECT 1',async q=>{await q`SELECT set_config('c10.aud_tenant',${A.T},true)`;await q`SET LOCAL ROLE c10_definer`;
    await q`INSERT INTO pay.bank_account ${q({id:uuid(),tenant_id:A.T,entity_id:EA,account_alias:'pcp-bank',currency:'XTS',masked_reference:'**1',state:'ACTIVE',ledger_account_id:BK})}`;await q`RESET ROLE`;return cashOut(d,pr,adv(BK),q);});ok(o.bank===R.account,'a bank\'s ledger account as the advance account is refused | '+o.bank);
  o.bank_doc=await under(`ALTER TABLE pay.tender DROP CONSTRAINT tender_bank_account_id_fkey, DROP CONSTRAINT tender_credits_its_bank`,async q=>{const O2=await occ(A.T,admin),V=await voucher();await q`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await q`SET LOCAL ROLE c10_definer`;
    await q`INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,bank_account_id,party_id,direction,actual_at,external_ref,evidence_id,bank_ledger_account_id,basis_digest)
      VALUES (${uuid()},${A.T},1,now(),now(),${O2},'pay.tender',1,'XTS','MANUAL_BANK',${uuid()},${MILLS},'OUTFLOW',now(),'T-8',${V},${ctx.CASH_X},${'a'.repeat(64)})`;await q`RESET ROLE`;await q`SELECT set_config('c10.w3_payment_writer','',true)`;return cashOut(d,pr,{q:{evidence_id:V}},q);});ok(o.bank_doc==='OK','a document that stands under a bank payment is no used cash voucher: one voucher, one cash payment');
  o.other_business=await under(`UPDATE org.site SET business_id='${PAINT}' WHERE id='${BRANCH}'`,q=>cashOut(d,[[b3,'5']],{},q));ok(o.other_business===R.otherSite,'the site decides, whatever its business');
  const TWIN=await business(A,EA,'Synthetic second business of the same entity');o.moved_business=await under(`UPDATE org.site SET business_id='${TWIN}' WHERE id='${d.s}'`,q=>cashOut(d,pr,{},q));ok(o.moved_business===R.otherSite,'a bill of this very site, but of the business it belonged to before, is not paid from the drawer of the new one');
  o.closed=await under(`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id='${EA}'`,q=>cashOut(d,pr,{},q));ok(o.closed==='23514:journal_period_not_open','into a closed period the journal engine refuses it');
  ok((await owed(b)).outstanding==='600'&&await expected(d.id)==='1000','after all of them the bill still owes 600 and the drawer still holds 1000');await close('1000',{s:d.s});
});

// ======================================================================== the drawer decides
await test('PCP-06',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok),s=await newSite(),b=await bill('900',{s}),d={s,who:KARIM},one=[[b,'1']];
  await no('without a running shift',R.none,()=>cashOut(d,one));const t0=at();await open('500',{s},{actual_at:t0});const id=(await admin`SELECT id FROM pay.cash_shift WHERE site_id=${s}`)[0].id;
  await no('from another person\'s drawer',R.none,()=>cashOut({s,who:RINA},one));await no('from another site\'s drawer',R.none,()=>cashOut({s:BRANCH,who:KARIM},one));
  const old=await bill('5',{s,when:new Date(Date.parse(t0)-60_000).toISOString()});await no('dated before the shift opened',R.before,()=>cashOut(d,[[old,'5']],{q:{actual_at:new Date(Date.parse(t0)-1).toISOString()}}));
  await no('more than the drawer holds',R.cash,()=>cashOut(d,[[b,'500.00000001']]));
  const V=await voucher();await cashOut(d,[[b,'100']],{q:{evidence_id:V}});await no('the same voucher again',R.voucher,()=>cashOut(d,[[b,'100']],{q:{evidence_id:V}}));await no('more than what is left',R.cash,()=>cashOut(d,[[b,'401']]));
  await hold({s});await no('from a drawer on hold',R.state,()=>cashOut(d,one));const tr=at();await release({s},{actual_at:tr});await no('dated into the hold',R.before,()=>cashOut(d,one,{q:{actual_at:new Date(Date.parse(tr)-1).toISOString()}}));
  await close('400',{s});await no('from a closed drawer',R.none,()=>cashOut(d,one));
  const f=await fresh('100'),fb=await bill('100',{s:f.s}),tp=at();await cashOut(f,[[fb,'40']],{q:{actual_at:tp}});await no('the close dated before the payment it has to count','23514:cash_shift_before_last_event',()=>close('60',{s:f.s},{actual_at:new Date(Date.parse(tp)-1).toISOString()}));
  const c=await close('55',{s:f.s});ok(c.expected==='60'&&c.difference==='-5','a close expects what the payments left: 60, and shows 5 missing');
  // judged at the payment's own moment, not only today: 100 at the opening, 100 more later
  const g=await newSite(),t1=at();await open('100',{s:g},{actual_at:t1});const gb=await bill('500',{s:g,when:t1}),t2=at();await hand(OUT,KARIM,'100');const D={s:g,who:KARIM};
  await no('more than the drawer held at that moment',R.cash,()=>cashOut(D,[[gb,'100.00000001']],{q:{actual_at:t2}}));await cashOut(D,[[gb,'70']],{q:{actual_at:t2}});await cashOut(D,[[gb,'130']]);
  await no('cash that later payments already used',R.cash,()=>cashOut(D,[[gb,'1']],{q:{actual_at:t2}}));await no('the same by a handover','23514:cash_shift_not_enough_cash',()=>hand(KARIM,OUT,'1',{actual_at:t2}));await close('0',{s:g});
  // a suspended cashier's drawer pays nobody
  const z=await fresh('10'),zb=await bill('5',{s:z.s}),V9=await voucher();o.suspended=await (async()=>{let e;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.membership SET state='SUSPENDED' WHERE tenant_id=${A.T} AND principal_id=${KARIM}`;await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(q=>cashOut(z,[[zb,'5']],{actor:RINA,q:{evidence_id:V9}},q)));});return e;})();
  ok(o.suspended==='23503:cash_payment_custodian_unknown','the drawer of a cashier who is no longer an active member does not pay');await close('10',{s:z.s});
});

// ======================================================================== a wrong allocation corrected
await test('PCP-07',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok),d=await fresh('300'),wrong=await bill('200',{s:d.s}),right=await bill('200',{s:d.s}),r=await cashOut(d,[[wrong,'200']]),cash0=await bal(ctx.CASH,d.s);
  await no('with the drawer\'s cash account as the advance account','23514:cash_ledger_account_in_other_use',()=>undo(r.allocations[0].allocation_id,'200',ctx.CASH));
  const u=await undo(r.allocations[0].allocation_id,'200');o.undo=u;const sx=await newSite();await no('a drawer on the account that carries supplier advances','23514:cash_shift_account_invalid',()=>open('5',{s:sx,who:RINA,led:ctx.ADV}));ok(u.state==='REVERSED'&&(await owed(wrong)).outstanding==='200'&&(await owed(u.advance.open_item_id)).outstanding==='200','the bill is open again and the supplier owes 200');
  ok(await expected(d.id)==='100'&&await bal(ctx.CASH,d.s)===cash0,'the drawer and the cash account do not move: the cash is gone');
  await no('paying the right bill again takes cash that must be there',R.cash,()=>cashOut(d,[[right,'200']]));const c=await close('100',{s:d.s});ok(c.difference==='0','the count agrees');
});

// ======================================================================== idempotent replay
await test('PCP-08',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok),d=await fresh('100'),b=await bill('30',{s:d.s}),b2=await bill('30',{s:d.s}),O=await occ(),V=await voucher(),t=at(),c={amount:'70',o:O,q:{actual_at:t,evidence_id:V}},pr=[[b,'30'],[b2,'30']];
  const r=await cashOut(d,pr,c);let again;const same=async(label,f)=>{const x=await nw(async()=>{again=await f();});ok(x.out==='OK'&&empty(x.changed)&&again.replayed&&eq({...again,replayed:false},r),label+': the same answer, nothing written');};
  await same('the same call',()=>cashOut(d,pr,c));await same('the bills in another order and spelling',()=>cashOut({s:d.s.toUpperCase(),who:KARIM},[[b2.toUpperCase(),'30.0'],[b,'30']],{...c,amount:'70.00',basis:{advance_account_id:ctx.ADV.toUpperCase()}}));
  for(const [label,over,pairs] of [['another amount',{amount:'71'}],['another recorder',{actor:RINA}],['another approver',{approver:RINA}],['another policy version',{policy:uuid()}],['another advance account',{basis:{advance_account_id:ctx.CASH_X}}],['another voucher',{q:{...c.q,evidence_id:uuid()}}],['other bills',{},[[b,'30']]]])await no(label+' on that occurrence',R.conflict,()=>cashOut(d,pairs??pr,{...c,...over}));
  await no('a bank payment on that occurrence','23505:supplier_payment_effect_conflict',()=>admin`SELECT api._post_supplier_payment(${A.T}::uuid,${O}::uuid,${POLICY}::uuid,${admin.json({bank_account_id:uuid(),party_id:MILLS,amount:'70',currency:'XTS',direction:'OUTFLOW',actual_at:t,external_ref:'T-1',evidence_id:V})}::jsonb,
    ${admin.json([{open_item_id:b,amount:'30'}])}::jsonb,${admin.json({bank_ledger_account_id:ctx.CASH_X})}::jsonb)`);
  const O2=await occ(),b9=await bill('5',{s:d.s}),t2=at(),V2=await voucher();let r2;o.same_call=await race(tx=>cashOut(d,[[b9,'5']],{o:O2,q:{actual_at:t2,evidence_id:V2}},tx),async tx=>{r2=await cashOut(d,[[b9,'5']],{o:O2,q:{actual_at:t2,evidence_id:V2}},tx);});ok(eq(o.same_call,[true,'OK','OK'])&&r2.replayed,'one call sent twice at the same moment pays once');
  await close('25',{s:d.s});await same('the same call after the close',()=>cashOut(d,pr,c));
});

// ======================================================================== two sessions
await test('PCP-09',async(o,ok)=>{
  o.evidence=SYN;const s=await newSite();await open('100',{s});await open('100',{s,who:RINA});const K={s,who:KARIM},N={s,who:RINA},b=await bill('500',{s}),c=await bill('500',{s}),V=await voucher(),V2=[await voucher(),await voucher()];
  o.cash=await race(tx=>cashOut(K,[[b,'60']],{},tx),tx=>cashOut(K,[[c,'60']],{},tx));ok(eq(o.cash,[true,'OK',R.cash]),'the same cash cannot pay two bills');
  const e=await bill('50',{s});o.bill=await race(tx=>cashOut(K,[[e,'40']],{},tx),tx=>cashOut(N,[[e,'40']],{approver:BOSS},tx));ok(eq(o.bill,[true,'OK',R.over]),'two drawers paying one bill: never above what it owes');
  // two different drawers, bills and custodians: only the voucher is shared
  const s1=session(),s2=session();try{let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);await open('20',{s,who:JAMAL});const J={s,who:JAMAL};
    const t1=why(()=>s1.begin(async tx=>{await cashOut(N,[[b,'5']],{q:{evidence_id:V}},tx);go();await gate;}));t1.then(()=>go());await started;const t2=why(()=>s2.begin(tx=>cashOut(J,[[c,'5']],{q:{evidence_id:V}},tx)));await sleep(400);free();o.voucher=[(await t1).out,(await t2).out];
    ok(o.voucher[0]==='OK'&&o.voucher[1]===R.voucher,'one voucher at two drawers at once pays once');await close('20',{s,who:JAMAL});}finally{await s1.end();await s2.end();}
  const g=await fresh('100'),gb=await bill('100',{s:g.s});o.close=await race(tx=>cashOut(g,[[gb,'30']],{},tx),async tx=>{const r=await close('70',{s:g.s},{},tx);if(r.difference!=='0')throw new Error('difference '+r.difference);});ok(eq(o.close,[true,'OK','OK']),'a close waits for a payment in progress and counts it');
  const h=await fresh('100'),hb=await bill('100',{s:h.s});o.closed=await race(tx=>close('100',{s:h.s},{},tx),tx=>cashOut(h,[[hb,'30']],{},tx));ok(eq(o.closed,[true,'OK',R.none]),'a payment while the drawer is being closed waits and finds no running shift');
  // two drawers pay the same two bills in opposite order, many times
  const outs=[];await hand(OUT,RINA,'100');for(let i=0;i<8;i++){const a1=session(),a2=session();try{outs.push(...(await Promise.all([why(()=>a1.begin(tx=>cashOut(K,[[b,'0.5'],[c,'0.5']],{},tx))),why(()=>a2.begin(tx=>cashOut(N,[[c,'0.5'],[b,'0.5']],{},tx)))])).map(x=>x.out));}finally{await a1.end();await a2.end();}}
  o.crossed=outs;ok(outs.every(x=>x==='OK'||x===R.cash)&&outs.includes('OK')&&!outs.some(x=>x.startsWith('40P01')),'two drawers paying the same bills in opposite order: no deadlock');
  // the locks themselves: bills in id order whatever order the request has; the advance account before the bills and shared with an OPEN on it
  const [lo,hi]=[b,c].sort(),probe=async(held,free1,f)=>{const l1=session(),l2=session();try{let free,go;const gate=new Promise(q=>free=q),busy=new Promise(q=>go=q),t1=l1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${held},0))`;go();await gate;});await busy;
    const t2=why(()=>l2.begin(f)),waits=await blocked(),other=(await admin`SELECT pg_try_advisory_xact_lock(hashtextextended(${free1},0)) f`)[0].f;free();await t1;return [waits,other,(await t2).out];}finally{await l1.end();await l2.end();}};
  const item=id=>`fin.open_item:${A.T}:${id}`;o.item_order=await probe(item(lo),item(hi),tx=>cashOut(N,[[hi,'1'],[lo,'1']],{},tx));ok(eq(o.item_order,[true,true,'OK']),'while the first bill is busy the second is not taken yet');
  o.advance_first=await probe(`pay.ledger_account:${A.T}:${ctx.ADV}`,item(lo),tx=>cashOut(N,[[lo,'1']],{amount:'2'},tx));ok(eq(o.advance_first,[true,true,'OK']),'a payment with a remainder waits for the advance account and holds no bill meanwhile');
  const FREE=await account(A.T,EA,'1599'),sz=await newSite();o.account_race=await race(tx=>cashOut(N,[[lo,'1']],{amount:'2',basis:{advance_account_id:FREE}},tx),tx=>open('5',{s:sz,who:MINA,led:FREE},{},tx));ok(eq(o.account_race,[true,'OK','23514:cash_shift_account_invalid']),'an account that receives an advance cannot become a drawer\'s at the same moment');
  await close(await expected((await admin`SELECT id FROM pay.cash_shift WHERE site_id=${s} AND custodian_id=${KARIM}`)[0].id),{s});await close(await expected((await admin`SELECT id FROM pay.cash_shift WHERE site_id=${s} AND custodian_id=${RINA}`)[0].id),{s,who:RINA});
});

// ======================================================================== the table behind the writers
await test('PCP-10',async(o,ok)=>{
  o.evidence=SYN;const d=await fresh('100'),b=await bill('50',{s:d.s}),r=await cashOut(d,[[b,'50']]),row=(await admin`SELECT * FROM pay.tender WHERE id=${r.tender_id}`)[0];
  const ins=async(x={},flag='1')=>{const O2=await occ(),V=await voucher();return refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer',${flag},true)`;
    await tx`INSERT INTO pay.tender ${tx({...row,id:uuid(),occurrence_id:O2,evidence_id:V,...x})}`;throw new Error('accepted, rolled back');}));};
  const con=async x=>{const e=await ins(x);return /constraint "([^"]+)"/.exec(e)?.[1]??e;};
  o.base=[await ins(),await ins({},'')];ok(o.base[0]==='accepted, rolled back'&&o.base[1].startsWith('55000:HELD: pay.tender is produced only by'),'the row itself fits, and only under the writer\'s flag');
  o.lines={};for(const [label,x,want] of [['no approver',{approver_id:null},'tender_facts_of_one_source'],['no recorder',{actor_id:null},'tender_facts_of_one_source'],['no voucher',{evidence_id:null},'tender_facts_of_one_source'],['no supplier',{party_id:null},'tender_facts_of_one_source'],['no moment',{actual_at:null},'tender_facts_of_one_source'],['no direction',{direction:null},'tender_facts_of_one_source'],
      ['a bank reference on a cash tender',{external_ref:'T-1'},'tender_facts_of_one_source'],['a bank ledger account on a cash tender',{bank_ledger_account_id:ctx.CASH_X},'tender_facts_of_one_source'],['both sources',{bank_account_id:uuid(),external_ref:'T-1',bank_ledger_account_id:ctx.CASH_X},'tender_facts_of_one_source'],['neither source, but a supplier',{cash_shift_id:null},'tender_facts_of_one_source'],
      ['approved by the recorder',{actor_id:RINA,approver_id:RINA},'tender_cash_other_approver'],['cash coming in with an approver',{direction:'INFLOW'},'tender_facts_of_one_source'],['nothing paid',{amount:'0'},'tender_cash_positive'],['the same voucher',{evidence_id:row.evidence_id},'tender_cash_voucher_once'],['an unknown shift',{cash_shift_id:uuid()},'tender_cash_shift_id_fkey'],['a bank kind on a drawer',{kind:'MANUAL_BANK'},'tender_facts_of_one_source'],['no digest',{basis_digest:null},'tender_facts_of_one_source']]){o.lines[label]=await con(x);ok(o.lines[label]===want,label+': '+want);}
  o.none=await ins({cash_shift_id:null,party_id:null,direction:null,actual_at:null,evidence_id:null,actor_id:null,approver_id:null,kind:'CARD'});ok(o.none==='accepted, rolled back','neither source and no fact: the form B05 will use');
  o.half=[await con({cash_shift_id:null,party_id:null,direction:null,actual_at:null,evidence_id:null,actor_id:KARIM,approver_id:null,kind:'CARD'}),await con({cash_shift_id:null,party_id:null,direction:null,actual_at:null,evidence_id:null,actor_id:null,approver_id:BOSS,kind:'CARD'})];ok(o.half.every(x=>x==='tender_facts_of_one_source'),'neither source, but a person of a cash payment: refused');
  const bankRow={kind:'MANUAL_BANK',cash_shift_id:null,actor_id:null,approver_id:null,external_ref:'T-1',bank_ledger_account_id:ctx.CASH_X,bank_account_id:uuid()};o.bank=[await con(bankRow),await con({...bankRow,actor_id:KARIM}),await con({...bankRow,external_ref:null}),await con({...bankRow,basis_digest:null})];ok(eq(o.bank,['tender_bank_account_id_fkey','tender_facts_of_one_source','tender_facts_of_one_source','tender_facts_of_one_source']),'a bank tender carries all bank facts and no cash fact');
  const bare={cash_shift_id:null,party_id:null,direction:null,actual_at:null,evidence_id:null,actor_id:null,approver_id:null};o.nameless=[await con({...bare,kind:'MANUAL_CASH'}),await con({...bare,kind:'MANUAL_BANK'}),await con({...bankRow,kind:'MANUAL_CASH'})];ok(o.nameless.every(x=>x==='tender_facts_of_one_source'),'a cash or bank tender without its source is refused');
  // the drawer's own second line, whoever writes the row
  const T='23514:tender_cash_shift_mismatch';o.drawer={cur:await ins({currency:'XTT'}),above:await ins({amount:'50.00000001'}),custodian:await ins({actor_id:RINA,approver_id:KARIM}),early:await ins({actual_at:new Date(row.actual_at.getTime()-86400000)}),future:await ins({actual_at:new Date(Date.now()+60_000)})};
  await hold({s:d.s});o.drawer.held=await ins();const inHold=new Date(at());await release({s:d.s});o.drawer.past_hold=await ins({actual_at:inHold,amount:'1'});ok((await ins({actual_at:new Date()}))==='accepted, rolled back','released, it fits again');
  await close('50',{s:d.s});o.drawer.closed=await ins({actual_at:new Date(),amount:'1'});ok(Object.values(o.drawer).every(x=>x===T),'another currency, more than the drawer holds, its cashier as approver, before the opening, in the future, on hold, after the close: refused by the table');
  // against another writer at the same time, and against its own past
  const direct=async(tx,x)=>{const O2=await occ(),V=await voucher();await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await tx`INSERT INTO pay.tender ${tx({...row,id:uuid(),occurrence_id:O2,evidence_id:V,actual_at:new Date(),...x})}`;throw new Error('accepted, rolled back');};
  const g=await fresh('100'),b7=await bill('60',{s:g.s}),b8=await bill('40',{s:g.s}),t9=new Date(at());
  o.race=await race(tx=>cashOut(g,[[b7,'60']],{},tx),tx=>direct(tx,{cash_shift_id:g.id,amount:'60'}));ok(eq(o.race,[true,'OK',T]),'60 through the writer and 60 written directly at the same time, of 100: the second waits and is refused | '+o.race);
  const rr=session();try{o.stale=(await why(()=>rr.begin('isolation level repeatable read',async tx=>{await tx`SELECT count(*) FROM pay.tender`;await cashOut(g,[[b8,'40']]);await direct(tx,{cash_shift_id:g.id,amount:'40'});}))).out;}finally{await rr.end();}ok(o.stale.startsWith('C1E03'),'a writer with an old picture of the drawer is refused | '+o.stale);
  await hand(OUT,g.who,'100');o.past=await refusal(()=>admin.begin(tx=>direct(tx,{cash_shift_id:g.id,amount:'50',actual_at:t9})));ok(o.past===T,'dated before the drawer was emptied, what it holds again now is not there | '+o.past);await close('100',{s:g.s});
  // customer cash comes in through its own command (178); written directly for one transaction, the drawer already counts it the right way round
  const e=await fresh('100');await rolledBack(async tx=>{const O2=await occ(A.T,tx),V=await voucher(),t1=at();await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO pay.tender ${tx({...row,id:uuid(),occurrence_id:O2,evidence_id:V,cash_shift_id:e.id,direction:'INFLOW',approver_id:null,amount:'250',actual_at:t1})}`;const p=(await tx`SELECT api._cash_shift_position(${A.T}::uuid,${e.id}::uuid) AS r, api._cash_shift_lowest(${A.T}::uuid,${e.id}::uuid,${t1}::timestamptz)::float8 AS l`)[0];o.inflow=p;
    ok(p.r.tenders_in==='250'&&p.r.tenders_out==='0'&&p.r.expected==='350'&&p.r.last_at===t1.replace('Z','000Z')&&p.l===350,'cash that comes in may be more than the drawer held, and raises what it holds from that moment on');});await close('100',{s:e.s});
});

// ======================================================================== isolation
await test('PCP-11',async(o,ok)=>{
  o.evidence=SYN;const d=await fresh('100'),b=await bill('50',{s:d.s}),pr=[[b,'50']];
  const other=await nw(async()=>pay({T:B.T,actor:P.other,approver:P.other2??P.owner,req:preq({site_id:d.s,party_id:SUPB,evidence_id:EVB}),al:[{open_item_id:b,amount:'1'}]}));o.other=other.out;ok(other.out==='23503:cash_payment_custodian_unknown'&&Object.keys(other.changed).every(k=>k==='ops.occurrence'),'another tenant knows neither the cashier nor the drawer');
  const rr=session();try{o.rr=(await why(()=>rr.begin('isolation level repeatable read',tx=>cashOut(d,pr,{},tx)))).out;ok(o.rr.startsWith(R.rr),'REPEATABLE READ is refused');}finally{await rr.end();}
  const state=async sql=>{let e;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await refusal(()=>tx.savepoint(q=>cashOut(d,pr,{},q)));});return e;};
  o.state=[await state(`UPDATE sas.tenant SET state='SUSPENDED' WHERE id='${A.T}'`),await state('UPDATE foundation.synthetic_isolation_marker SET database_oid=0')];ok(eq(o.state,[R.tenant,R.unarmed]),'a suspended tenant and a dead marker are refused');
  const boom=await nw(()=>admin.begin(async tx=>{await cashOut(d,pr,{amount:'60'},tx);throw Object.assign(new Error('later step'),{code:'XX999'});}));ok(boom.out==='XX999:later step'&&!Object.keys(boom.changed).some(k=>/^(pay|fin)\./.test(k)),'a caller that fails afterwards leaves no tender, no allocation, no journal');
  await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;const O=await occ(),V=await voucher(),t=at(),see=async()=>(await tx`SELECT current_setting('c10.aud_tenant',true) t, coalesce(current_setting('c10.w3_payment_writer',true),'') f`)[0];o.ctx=[];for(let i=0;i<2;i++){await cashOut(d,pr,{o:O,q:{evidence_id:V,actual_at:t}},tx);o.ctx.push(await see());}});
  ok(o.ctx.every(c=>c.t===B.T&&c.f===''),'the caller\'s tenant context and flag are handed back, also by a replay');await close('50',{s:d.s});
});

// ======================================================================== reconciliation of everything above
await test('PCP-12',async(o,ok)=>{
  o.evidence=SYN;
  o.sites=await admin`SELECT s.site_id, trim_scale(sum(t.amount))::text paid, (SELECT trim_scale(coalesce(sum(l.credit_base-l.debit_base),0))::text FROM fin.journal_line l WHERE l.site_id=s.site_id AND l.account_id=${ctx.CASH}) cash
      FROM pay.tender t JOIN pay.cash_shift s ON s.id=t.cash_shift_id GROUP BY 1`;ok(o.sites.length>=8&&o.sites.every(x=>x.paid===x.cash),'site by site the cash account fell by exactly what the drawers paid');
  const split=await admin`SELECT t.id FROM pay.tender t WHERE t.cash_shift_id IS NOT NULL AND t.amount<>coalesce((SELECT sum(a.amount) FROM fin.open_item_allocation a WHERE a.tender_id=t.id AND a.original_allocation_id IS NULL),0)
      +coalesce((SELECT sum(i.original_amount) FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id JOIN fin.open_item i ON i.journal_line_id=l.id WHERE j.occurrence_id=t.occurrence_id AND j.effect_slot='pay.advance'),0)`;ok(split.length===0,'every payment is its bills plus its advance');
  const ap=await admin`SELECT x.site_id FROM fin.open_item i JOIN fin.journal_line x ON x.id=i.journal_line_id LEFT JOIN LATERAL (SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) v FROM fin.open_item_allocation a WHERE a.open_item_id=i.id) al ON true
      WHERE x.account_id=${ctx.AP} GROUP BY 1 HAVING sum(i.original_amount-coalesce(al.v,0))<>(SELECT sum(l.credit_base-l.debit_base) FROM fin.journal_line l WHERE l.account_id=${ctx.AP} AND l.site_id=x.site_id)`;ok(ap.length===0,'what the open bills say equals the payable account, site by site');
  const neg=await admin`SELECT s.id FROM pay.cash_shift s WHERE s.opening_amount-coalesce((SELECT sum(amount) FROM pay.tender t WHERE t.cash_shift_id=s.id),0)-coalesce((SELECT sum(amount) FROM pay.cash_custody c WHERE c.cash_shift_id=s.id),0)+coalesce((SELECT sum(amount) FROM pay.cash_custody c WHERE c.to_cash_shift_id=s.id),0)<0`;ok(neg.length===0,'no drawer ends below zero');
  const low=await admin`SELECT x.id FROM (SELECT v.id, v.o+sum(sum(v.m)) OVER (PARTITION BY v.id ORDER BY v.at) b FROM (SELECT s.id,s.opening_amount o,s.opened_at at,0::numeric m FROM pay.cash_shift s UNION ALL SELECT s.id,s.opening_amount,t.actual_at,-t.amount FROM pay.tender t JOIN pay.cash_shift s ON s.id=t.cash_shift_id
      UNION ALL SELECT s.id,s.opening_amount,c.actual_at,CASE WHEN c.cash_shift_id=s.id THEN -c.amount ELSE c.amount END FROM pay.cash_custody c JOIN pay.cash_shift s ON s.id IN (c.cash_shift_id,c.to_cash_shift_id)) v GROUP BY v.id,v.o,v.at) x WHERE x.b<0`;ok(low.length===0,'and at no moment of its day did a drawer hold less than nothing');
  const bad=await admin`SELECT journal_id FROM fin.journal_line GROUP BY journal_id,business_id,site_id HAVING sum(debit_base)<>sum(credit_base)`;ok(bad.length===0,'every journal balances at every business and site');
  const who=await admin`SELECT t.id FROM pay.tender t JOIN pay.cash_shift s ON s.id=t.cash_shift_id WHERE t.approver_id IN (t.actor_id,s.custodian_id)`;ok(who.length===0,'nobody approved their own payment');
});

// ======================================================================== what is held
notRun('PCP-13','no public command pays a supplier in cash: the Master names none (K-139), so this is the private writer only and nothing here is an acceptance.',[
  'a public command for a cash payment to a supplier (the Master\'s "separate cash expense action", K-139), its authority at the site, the approval record of the second person, receipt and audit row',
  'a voucher evidence kind on C/299 (synthetic DEV, with CASH_COUNT_SHEET and BANK_PAYMENT_ADVICE); here an artifact only has to exist',
  'the account roles for the supplier advance and the cash account (fin.account_role_assignment, lane L1); here the caller names the advance account',
  'a bill of another site paid from this drawer (needs the transfer rule between sites), a payment that names no bill, cash back from a supplier, cash from customers (B05)',
]);
H.OUT['PCP-13'].observed.acceptance=false;

await finish('b04_pcp_postgres');
