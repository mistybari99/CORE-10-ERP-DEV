// B04 card W4 (#180, lane L2, C10-PURCHASE): the private cash shift engine, receipt key b04_pcs_postgres.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain (150 this engine).
// Under test (migration 150, all private, definer-only): the wire contracts C-201 and C-052, api._record_cash_shift_action,
// api._record_cash_handover, api._post_cash_count_difference, api._cash_shift_position and api._cash_day (control's ruling K-146).
//
// Evidence (observed.evidence on every case):
//   SHIPPED_SCHEMA    the database exactly as the migrations leave it.
//   SYNTHETIC         the same database, armed as a synthetic one. No physical hold is lifted: shifts, events, handovers and journals are
//                     written by the real 150 writers and the real 113 engine. Sites, accounts and people are synthetic fixtures. The public
//                     commands (152) have their own suite, so nothing here is an acceptance of a cash shift (acceptance:false).
//
//   PCS-01  structure: private functions, no K-1 / K-5 row, the ruled storage, guards and policies, the only writers, the commands beside them.
//   PCS-02  the two wire contracts.
//   PCS-03  unarmed: shapes first, then the missing marker; nothing written.
//   PCS-04  one day at one drawer, with the amounts worked out by hand: opening, cash from and to the safe, close, difference, day read.
//   PCS-05  OPEN: one active shift per person and site; the new float beside the last count; every refusal with nothing written.
//   PCS-06  HOLD freezes, RELEASE needs another person; every refusal of the three later actions.
//   PCS-07  handovers: between drawers, never more than the drawer holds, never a shift that is held or closed; every refusal.
//   PCS-08  a difference above the setting: stored HELD, released by another person, only then CLOSED.
//   PCS-09  the posting of a shortage and of an excess: approved by someone who neither kept nor counted the drawer, once, at the count's own
//           date and place; at the approval's date when the count's period is closed since.
//   PCS-10  two sessions: two opens, close against handover, two handovers of the same cash, opposite handovers, two postings.
//   PCS-11  idempotent replay on the occurrence; anything else there is 23505.
//   PCS-12  one writer per effect; the second lines behind the writers (constraints, ledger account use).
//   PCS-13  isolation: another tenant, REPEATABLE READ, a suspended tenant, a dead marker, the caller's context, a failing caller.
//   PCS-14  reconciliation of everything above.
//   PCS-15  NOT_RUN with re-entry.
//
// Usage: node tests/b04-pay-cash-shift-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database] = process.argv;
const H=await harness('b04pcs',['clerk','setter','other']);
const {admin,P,nw,test,notRun,setup,finish,seedEvidence}=H;
const empty=c=>Object.keys(c).length===0;
const norm=v=>Array.isArray(v)?v.map(norm):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,norm(v[k])])):v;
const eq=(a,b)=>JSON.stringify(norm(a))===JSON.stringify(norm(b));
const ROLL=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const why=async f=>{try{return {out:'OK',value:await f()};}catch(e){return {out:e?.code?`${e.code}:${e.message}`:String(e?.message??e),detail:e?.detail??null};}};
const SHIPPED='SHIPPED_SCHEMA',SYN='SYNTHETIC: shifts, events, handovers and journals by the real 150 writers and the 113 engine; people, sites and accounts are fixtures (acceptance:false)';

const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk','setter'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId;
const R={
  req:'23514:cash_shift_request_invalid',hand:'23514:cash_handover_request_invalid',post:'23514:cash_shift_post_invalid',dpost:'23514:cash_difference_post_invalid',
  unarmed:'55000:HELD: CASH_NOT_ADMITTED: cash shifts are kept only inside a live synthetic isolation context (H-20.3, 084 Q-1(a))',tenant:'55000:HELD: tenant unknown or not ACTIVE',
  conflict:'23505:cash_shift_effect_conflict',future:'23514:cash_shift_in_future',actor:'23503:cash_shift_actor_unknown',evidence:'23503:cash_shift_evidence_unknown',site:'23503:cash_shift_site_unknown',
  siteState:'23514:cash_shift_site_state',custodian:'23503:cash_shift_custodian_unknown',active:'23505:cash_shift_already_active',before:'23514:cash_shift_before_last_event',account:'23514:cash_shift_account_invalid',
  siteLedger:'23514:cash_shift_site_ledger_mismatch',none:'23503:cash_shift_none',ambiguous:'23514:cash_shift_ambiguous',state:'23514:cash_shift_state',cur:'23514:cash_shift_currency_mismatch',same:'23514:cash_shift_same_person',
  currency:"55000:HELD: CASH_CURRENCY_HELD: a drawer is kept only in the base currency of the site's legal entity (K-146); re-entry the FX rate rule",
  caseHeld:'55000:HELD: CASH_HANDOVER_CASE_HELD: a handover that settles a diversion belongs to ResolveDiversion (C-056); re-entry its discrepancy record',
  evHeld:'55000:HELD: CASH_HANDOVER_EVIDENCE_HELD: a handover stores one evidence document (T-298 evidence_ref); re-entry storage for several',
  several:'55000:HELD: CASH_HANDOVER_SEVERAL_SHIFTS_HELD: this person has an active shift at more than one site, and C-052 names no site; re-entry a site on the request',
  noShift:'55000:HELD: CASH_HANDOVER_WITHOUT_SHIFT_HELD: cash is handed over between two drawers, or a drawer and a safe; what a person without an active shift holds is on no count and at no site; re-entry a rule for cash outside a drawer (courier, bank deposit)',
  sites:"55000:HELD: CASH_HANDOVER_BETWEEN_SITES_HELD: cash that changes its site needs a journal (H-21.2a: every site's cash is its own); re-entry the transfer rule",
  party:'23503:cash_handover_party_unknown',cash:'23514:cash_shift_not_enough_cash',posted:'23505:cash_difference_already_posted',zero:'23514:cash_difference_zero',dAccount:'23514:cash_difference_account_invalid',
  use:'23514:cash_ledger_account_in_other_use',day:'23514:cash_day_invalid',guard:t=>`55000:HELD: ${t} is produced only by its B04 S8 cash writer (D-30)`,rr:'C1E03:',
};
const FN=['_cash_day','_cash_handover_request','_cash_shift_lowest','_cash_shift_position','_cash_shift_request','_post_cash_count_difference','_record_cash_handover','_record_cash_shift_action','_w4_current_member','_w4_enter','_w4_field_fault','_w4_instant'];
const TABLES=['pay.cash_custody','pay.cash_shift','pay.cash_shift_event'];
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing
const ctx={};
const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'pay.cash_shift',${id},${'0'.repeat(64)},${P.clerk},now(),now(),'RECORDED')`;return id;};
const j=(tx,v)=>v===null?null:tx.json(v);
const act=async({T=A.T,o,actor=P.clerk,req,basis={}},tx=admin)=>(await tx`SELECT api._record_cash_shift_action(${T}::uuid,${o===undefined?await occ(T):o}::uuid,${actor}::uuid,${j(tx,req)}::jsonb,${j(tx,basis)}::jsonb) AS r`)[0].r;
const give=async({T=A.T,o,actor=P.clerk,req},tx=admin)=>(await tx`SELECT api._record_cash_handover(${T}::uuid,${o===undefined?await occ(T):o}::uuid,${actor}::uuid,${j(tx,req)}::jsonb) AS r`)[0].r;
const diffPost=async({T=A.T,o,actor=P.setter,policy=POLICY,req,basis},tx=admin)=>(await tx`SELECT api._post_cash_count_difference(${T}::uuid,${o===undefined?await occ(T):o}::uuid,${actor}::uuid,${policy}::uuid,${j(tx,req)}::jsonb,
  ${j(tx,basis===undefined?{over_short_account_id:ctx.OS}:basis)}::jsonb) AS r`)[0].r;
const day=(s,from,to,T=A.T)=>admin`SELECT api._cash_day(${T}::uuid,${s}::uuid,${from}::timestamptz,${to}::timestamptz) AS r`.then(r=>r[0].r);
const fn1=(name,req,tx=admin)=>tx`SELECT ${tx.unsafe('api.'+name)}(${j(tx,req)}::jsonb) AS r`.then(r=>r[0].r);
const position=(id,T=A.T,tx=null)=>{const f=async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;return (await t`SELECT api._cash_shift_position(${T}::uuid,${id}::uuid) AS r`)[0].r;};return tx?f(tx):admin.begin(f);};
const blocked=async()=>{for(let i=0;i<200;i++){if((await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n)return true;await sleep(25);}return false;};
const race=async(first,second)=>{const s1=session(),s2=session();let go,free;const started=new Promise(q=>go=q),gate=new Promise(q=>free=q);
  try{const t1=why(()=>s1.begin(async tx=>{await first(tx);go();await gate;}));t1.then(()=>go());await started;const t2=why(()=>s2.begin(tx=>second(tx)));const waited=await blocked();free();return [waited,(await t1).out,(await t2).out];}
  finally{free();await s1.end();await s2.end();}};

// ======================================================================== structure (the database as migrated)
await test('PCS-01',async(o,ok)=>{
  o.evidence=SHIPPED;
  o.fns=await admin`SELECT p.proname n, p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname = ANY(${FN}) ORDER BY 1`;
  ok(eq(o.fns.map(f=>f.n),FN)&&o.fns.every(f=>f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub&&f.definer),'the twelve functions: definer-owned, pinned search_path, no app, reader or PUBLIC EXECUTE');
  ok(eq(o.fns.filter(f=>f.def).map(f=>[f.n,f.vol]),[['_cash_day','v'],['_post_cash_count_difference','v'],['_record_cash_handover','v'],['_record_cash_shift_action','v']]),'the three writers and the day read are SECURITY DEFINER, the rest SECURITY INVOKER');
  o.k=(await admin`SELECT (SELECT count(*)::int FROM iam.grantable_action WHERE handler = ANY(${FN})) k1,(SELECT count(*)::int FROM sas.action_work_class WHERE handlers && ${FN}::text[]) k5`)[0];
  ok(o.k.k1===0&&o.k.k5===0,'no K-1 and no K-5 row: the core is not a command');
  o.cmds=await admin`SELECT action_key,state FROM iam.grantable_action WHERE action_key IN ('ManageCashShift','RecordCashHandover','RecordCashTender','ResolveDiversion') ORDER BY 1`;
  ok(eq(o.cmds.map(c=>c.action_key+':'+c.state),['ManageCashShift:SUPPORTED','RecordCashHandover:SUPPORTED','RecordCashTender:SUPPORTED','ResolveDiversion:HELD']),'the drawer and the handover have their commands (152), cash from a customer too (178); a diversion stays HELD');
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?pay"?\\s*\\.\\s*"?cash_'} ORDER BY 1`).map(r=>r.f);
  ok(eq(o.writers,['api._post_cash_count_difference','api._record_cash_handover','api._record_cash_shift_action']),'only the three writers write a cash table');
  const MARK='((tenant_id = aud.rls_tenant()) AND (sas.live_synthetic_marker() IS NOT NULL))';
  // since K-203 these select policies ask for the marker once per statement (the form of 122); the rows they admit are the same
  const ONCE=MARK.replace('sas.live_synthetic_marker()','( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)');
  o.tables=await admin`SELECT c.oid::regclass::text t, c.relrowsecurity AND c.relforcerowsecurity forced, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'SELECT') app_r, has_table_privilege('c10_app_writer',c.oid,'INSERT') app_w,
      (SELECT array_agg(g.tgname::text ORDER BY g.tgname) FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND g.tgtype & 7 = 7 AND g.tgenabled='O') trg,
      (SELECT count(*)::int FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgfoid='iam.reject_identity_retarget'::regproc AND g.tgenabled='O') kept,
      (SELECT jsonb_object_agg(q.polname, coalesce(pg_get_expr(q.polqual,q.polrelid),pg_get_expr(q.polwithcheck,q.polrelid))) FROM pg_policy q WHERE q.polrelid=c.oid) pol
    FROM pg_class c WHERE c.oid = ANY(${TABLES}::regclass[]) ORDER BY 1`;
  ok(o.tables.length===3&&o.tables.every(x=>x.forced&&x.ins&&!x.upd&&!x.del&&!x.app_r&&!x.app_w&&x.kept===1&&eq(x.trg,['guard_b04_producer',...(x.t==='pay.cash_custody'?['handover_fits_its_drawers']:x.t==='pay.cash_shift'?['site_not_closed']:[])])&&eq(x.pol,{c10_definer_select:ONCE,c10_definer_insert:MARK})),
    'the three tables: forced row security, INSERT for the definer only, append-only, the producer guard, policies bound to tenant and live marker, nothing for the app role');
  o.uses=(await admin`SELECT tgrelid::regclass::text t FROM pg_trigger WHERE tgname='check_w4_cash_ledger_use' AND tgenabled='O' ORDER BY 1`).map(r=>r.t);ok(eq(o.uses,['fin.open_item','pay.bank_account']),'the ledger account use is also checked from the side of a bank account and of an open item');
  o.fk=(await admin`SELECT conname n FROM pg_constraint WHERE contype='f' AND convalidated AND conname = ANY(${['cash_shift_evidence_id_fkey','cash_shift_occurrence_id_fkey','cash_shift_actor_id_fkey','cash_shift_cash_ledger_account_id_fkey','cash_shift_event_shift_id_fkey',
    'cash_shift_event_evidence_id_fkey','cash_shift_event_occurrence_id_fkey','cash_shift_event_tenant_id_fkey','cash_shift_event_actor_id_fkey','cash_custody_cash_shift_id_fkey','cash_custody_to_cash_shift_id_fkey','cash_custody_actor_id_fkey','tender_cash_shift_id_fkey']})`).length;
  ok(o.fk===13,'thirteen new foreign keys');
});

// ======================================================================== the wire contracts
await test('PCS-02',async(o,ok)=>{
  o.evidence=SHIPPED;
  const dOf=async(fn,req)=>{const x=await why(()=>fn1(fn,req));return [x.out,x.detail];};
  const s={site_id:uuid().toUpperCase(),custodian_id:uuid(),action:'OPEN',actual_at:'2026-12-24T09:00:00+06:00',counted_amount:'1000.50',currency:'XTS',evidence_id:uuid()},{counted_amount,...bare}=s;
  o.open=await fn1('_cash_shift_request',s);ok(eq(o.open,{...s,site_id:s.site_id.toLowerCase(),actual_at:'2026-12-24T03:00:00.000000Z',counted_amount:'1000.5'}),'C-201: the seven fields, normalized');
  ok((await fn1('_cash_shift_request',{...s,counted_amount:'0'})).counted_amount==='0'&&(await fn1('_cash_shift_request',{...s,action:'CLOSE',counted_amount:'0.00'})).counted_amount==='0','an empty drawer counts as zero');
  ok((await fn1('_cash_shift_request',{...bare,action:'HOLD'})).counted_amount===null&&(await fn1('_cash_shift_request',{...s,action:'HOLD'})).counted_amount==='1000.5'&&(await fn1('_cash_shift_request',{...bare,action:'RELEASE'})).action==='RELEASE','a HOLD with or without a count, a RELEASE without one');
  ok((await fn1('_cash_shift_request',{...s,counted_amount:'9'.repeat(26)+'.99999999'})).counted_amount==='9'.repeat(26)+'.99999999','the largest count is accepted');
  o.refused={};
  for(const [label,req,d] of [['null',null,'request'],['an array',[s],'request'],['an unknown key',{...s,expected:'1'},'request: unknown key'],['another action',{...s,action:'REOPEN'},'action'],['no action',(({action,...r})=>r)(s),'action'],['an OPEN without a count',bare,'counted_amount'],
      ['a CLOSE without a count',{...bare,action:'CLOSE'},'counted_amount'],['a RELEASE with a count',{...s,action:'RELEASE'},'counted_amount'],['a count as a number',{...s,counted_amount:1000},'counted_amount'],['the number zero',{...s,counted_amount:0},'counted_amount'],['a null count on HOLD',{...s,action:'HOLD',counted_amount:null},'counted_amount'],
      ['a negative count',{...s,counted_amount:'-1'},'counted_amount'],['nine places',{...s,counted_amount:'0.000000001'},'counted_amount'],['nine zero places',{...s,counted_amount:'0.000000000'},'counted_amount'],['10^26',{...s,counted_amount:'1'+'0'.repeat(26)},'counted_amount: out of range'],['a site that is no uuid',{...s,site_id:'main'},'site_id'],
      ['a custodian that is no uuid',{...s,custodian_id:'karim'},'custodian_id'],['a lower-case currency',{...s,currency:'xts'},'currency'],['no evidence',(({evidence_id,...r})=>r)(s),'evidence_id'],['an instant without offset',{...s,actual_at:'2026-12-24T09:00:00'},'actual_at'],['the year 0000',{...s,actual_at:'0000-12-24T09:00:00Z'},'actual_at'],
      ['the 31st of June',{...s,actual_at:'2026-06-31T09:00:00Z'},'actual_at'],['an offset of 16 hours',{...s,actual_at:'2026-12-24T09:00:00+16:00'},'actual_at']]){
    const [out,detail]=await dOf('_cash_shift_request',req);o.refused[label]=detail;ok(out===R.req&&detail===d,'C-201 '+label+': 23514, path '+d);}
  const h={from_custodian_id:uuid(),to_custodian_id:uuid().toUpperCase(),amount:'300.00',currency:'XTS',actual_at:'2026-12-24T09:00:00Z',evidence_ids:[uuid()]};
  o.hand=await fn1('_cash_handover_request',h);ok(eq(o.hand,{...h,to_custodian_id:h.to_custodian_id.toLowerCase(),amount:'300',actual_at:'2026-12-24T09:00:00.000000Z',case_id:null}),'C-052: normalized');
  const two=[uuid().toUpperCase(),uuid()];ok(eq([(await fn1('_cash_handover_request',{...h,evidence_ids:two})).evidence_ids,(await fn1('_cash_handover_request',{...h,evidence_ids:[...two].reverse()})).evidence_ids],[0,1].map(()=>two.map(x=>x.toLowerCase()).sort())),'the evidence list has one canonical order');
  for(const [label,req,d] of [['null',null,'request'],['an unknown key',{...h,site_id:uuid()},'request: unknown key'],['a zero amount',{...h,amount:'0'},'amount: out of range'],['the same holder twice',{...h,to_custodian_id:h.from_custodian_id.toUpperCase()},'to_custodian_id: the same holder'],
      ['no evidence list',(({evidence_ids,...r})=>r)(h),'evidence_ids'],['an empty evidence list',{...h,evidence_ids:[]},'evidence_ids'],['1001 evidence ids',{...h,evidence_ids:Array.from({length:1001},uuid)},'evidence_ids'],['an evidence id that is no uuid',{...h,evidence_ids:['x']},'evidence_ids'],['an evidence id twice',{...h,evidence_ids:[two[0],two[0].toLowerCase()]},'evidence_ids: duplicate'],
      ['a case that is no uuid',{...h,case_id:'x'},'case_id'],['a from that is no uuid',{...h,from_custodian_id:'x'},'from_custodian_id'],['no currency',(({currency,...r})=>r)(h),'currency'],['no instant',(({actual_at,...r})=>r)(h),'actual_at']]){
    const [out,detail]=await dOf('_cash_handover_request',req);ok(out===R.hand&&detail===d,'C-052 '+label+': 23514, path '+d);}
  const s1=session();try{await s1`SET DateStyle='SQL, DMY'`;await s1`SET TimeZone='Asia/Dhaka'`;ok(eq(await fn1('_cash_shift_request',s,s1),o.open),'the canonical form does not depend on the session\'s date style or time zone');}finally{await s1.end();}
});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('PCS-03',async(o,ok)=>{
  o.evidence=SHIPPED;ok(!pre,'the database is not armed yet');
  const sr={site_id:uuid(),custodian_id:P.clerk,action:'OPEN',actual_at:at(),counted_amount:'1',currency:'XTS',evidence_id:uuid()},led={cash_ledger_account_id:uuid()},hr={from_custodian_id:uuid(),to_custodian_id:uuid(),amount:'1',currency:'XTS',actual_at:at(),evidence_ids:[uuid()]};
  const no=async(label,want,f)=>{const x=await nw(f);ok(x.out===want&&empty(x.changed),label+': '+want.slice(0,48)+', nothing written'+(x.out===want?'':' (got '+x.out+')'));};
  const X=uuid(),c=(over={})=>act({o:X,req:sr,basis:led,...over});
  await no('no tenant',R.post,()=>c({T:null}));await no('no occurrence',R.post,()=>c({o:null}));await no('no actor',R.post,()=>c({actor:null}));await no('no basis',R.post,()=>c({basis:null}));await no('a basis that is an array',R.post,()=>c({basis:[]}));
  await no('OPEN without its ledger account',R.post,()=>c({basis:{}}));await no('OPEN with a negative limit',R.post,()=>c({basis:{...led,difference_limit:'-1'}}));await no('OPEN with a null limit',R.post,()=>c({basis:{...led,difference_limit:null}}));await no('OPEN with a limit',R.unarmed,()=>c({basis:{...led,difference_limit:'1'}}));await no('HOLD with a limit',R.post,()=>c({req:{...sr,action:'HOLD'},basis:{difference_limit:'1'}}));await no('CLOSE with a ledger account',R.post,()=>c({req:{...sr,action:'CLOSE'},basis:led}));
  await no('CLOSE with a negative limit',R.post,()=>c({req:{...sr,action:'CLOSE'},basis:{difference_limit:'-1'}}));await no('CLOSE with a null limit',R.post,()=>c({req:{...sr,action:'CLOSE'},basis:{difference_limit:null}}));await no('HOLD with a basis',R.post,()=>c({req:{...sr,action:'HOLD'},basis:{cash_shift_id:uuid()}}));
  await no('RELEASE of a shift that is no uuid',R.post,()=>c({req:(({counted_amount,...r})=>({...r,action:'RELEASE'}))(sr),basis:{cash_shift_id:'x'}}));
  await no('a malformed request',R.req,()=>c({req:{...sr,action:'X'}}));await no('OPEN',R.unarmed,()=>c());
  await no('a handover without its actor',R.post,()=>give({o:X,req:hr,actor:null}));await no('a malformed handover',R.hand,()=>give({o:X,req:{...hr,amount:'0'}}));await no('a handover',R.unarmed,()=>give({o:X,req:hr}));
  const dr={cash_shift_id:uuid(),evidence_id:uuid()},db={over_short_account_id:uuid()},d=(over={})=>diffPost({o:X,req:dr,basis:db,...over});
  for(const [label,over] of [['no actor',{actor:null}],['no policy version',{policy:null}],['no request',{req:null}],['no basis',{basis:null}],['an unknown key',{req:{...dr,amount:'1'}}],['an unknown basis key',{basis:{...db,x:1}}],['no evidence',{req:{cash_shift_id:uuid()}}],['a shift that is no uuid',{req:{...dr,cash_shift_id:'1'}}],['no account',{basis:{}}]])
    await no('a posting with '+label,R.dpost,()=>d(over));
  await no('a posting',R.unarmed,()=>d());await no('the day read',R.unarmed,()=>day(uuid(),'2026-12-24T00:00:00Z','2026-12-25T00:00:00Z'));
});

// ======================================================================== fixtures
if(!pre)await provisionIsolation(admin,database);
const entity=async(T,cur='XTS')=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${T},'ENTITY',${E},now()-interval '600 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04pcs-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04pcs-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
for(const c of ['CreateSite','CreateLocation']){await A.grant('owner',c);await B.grant('other',c);}
const business=async(X,E,name)=>{const Bz=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),${name},${PROFILE},'ACTIVE',${'setup-b04pcs-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},'2025-01-01T00:00:00Z',NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${X.T},'BUSINESS',${E},${Bz},'2025-01-01T00:00:00Z',NULL)`;});
  return Bz;};
const START=new Date(Date.now()-3600_000).toISOString();                                      // the sites exist since an hour, so a day can be told in minutes
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'pcs-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',${START},${P[who]},${d},${'k-pcs-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const safe=async(X,who,SI,from=START)=>{const L=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation'),O=await occ(X.T);
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now(),now(),${SI},${'SAFE-'+L.slice(0,8)},'SAFE','ACTIVE',NULL,${from},${P[who]},${d},${O})`;return L;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);
const BAKERY=await business(A,EA,'Synthetic bakery'),PAINT=await business(A,EA2,'Synthetic paint and hardware'),BB=await business(B,EB,'Synthetic other tenant');
const SAFES={};const siteWithSafe=async()=>{const s=await site(A,'owner',BAKERY);SAFES[s]=await safe(A,'owner',s);return s;};
const newSite=siteWithSafe;
const MAIN=await newSite(),BRANCH=await newSite(),STORE=await site(A,'owner',PAINT),SITEB=await site(B,'other',BB),SAFE=await safe(A,'owner',MAIN),SAFE2=await safe(A,'owner',BRANCH),SAFEB=await safe(B,'other',SITEB);
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const NOW0=new Date(),ym=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k,1)).toISOString().slice(0,10),endOf=(d,k)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [T,E] of [[A.T,EA],[A.T,EA2],[B.T,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${ym(NOW0,-1)}::date,${endOf(NOW0,1)}::date)`;
ctx.CASH=await account(A.T,EA,'1000');ctx.CASH_X=await account(A.T,EA,'1001');ctx.OS=await account(A.T,EA,'6900','EXPENSE');ctx.INC=await account(A.T,EA,'4900','INCOME');ctx.LIAB=await account(A.T,EA,'2000','LIABILITY');ctx.CASH2=await account(A.T,EA2,'1000');ctx.OS2=await account(A.T,EA2,'6900','EXPENSE');ctx.CASHB=await account(B.T,EB,'1000');
const evidence=async X=>(await seedEvidence(X.T,X.R,X.vf,{key:'cash-'+uuid().slice(0,8),body:JSON.stringify({synthetic_cash_count_sheet:uuid()})})).artifact;
const EV=await evidence(A),EVB=await evidence(B);
const people=(await admin`SELECT DISTINCT m.principal_id p FROM iam.membership m JOIN iam.scope_registry r ON r.id=m.scope_id AND r.scope_kind='TENANT' WHERE m.tenant_id=${A.T} AND m.state='ACTIVE'`).map(r=>r.p);
const KARIM=P.clerk,BOSS=P.setter,RINA=P.rev1,JAMAL=P.rev2,MINA=P.req;                       // cashiers and an independent person, all members of this tenant
const sreq=(action,o={})=>({site_id:MAIN,custodian_id:KARIM,action,actual_at:at(),...(['OPEN','CLOSE'].includes(action)?{counted_amount:'0'}:{}),currency:'XTS',evidence_id:EV,...o});
const open=(amount,{s=MAIN,who=KARIM,led=ctx.CASH,limit,...o}={},r={},tx=admin)=>act({actor:who,basis:{cash_ledger_account_id:led,...(limit===undefined?{}:{difference_limit:limit})},...o,req:sreq('OPEN',{site_id:s,custodian_id:who,counted_amount:amount,...r})},tx);
const close=(amount,{s=MAIN,who=KARIM,limit,...o}={},r={},tx=admin)=>act({actor:who,basis:limit===undefined?{}:{difference_limit:limit},...o,req:sreq('CLOSE',{site_id:s,custodian_id:who,counted_amount:amount,...r})},tx);
const hold=({s=MAIN,who=KARIM,by=BOSS,...o}={},r={},tx=admin)=>act({actor:by,...o,req:sreq('HOLD',{site_id:s,custodian_id:who,...r})},tx);
const release=({s=MAIN,who=KARIM,by=RINA,...o}={},r={},tx=admin)=>act({actor:by,...o,req:sreq('RELEASE',{site_id:s,custodian_id:who,...r})},tx);
const hreq=(from,to,amount,o={})=>({from_custodian_id:from,to_custodian_id:to,amount,currency:'XTS',actual_at:at(),evidence_ids:[EV],...o});
// OUT stands for the safe of the site where the other person's drawer runs: cash leaves a drawer for a safe or another drawer, never for a pocket
const OUT='OUT',safeOf=async(who,tx)=>SAFES[(await tx`SELECT s.site_id FROM pay.cash_shift s WHERE s.tenant_id=${A.T} AND s.custodian_id=${who} AND NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.shift_id=s.id AND e.kind='CLOSE') ORDER BY s.created_at DESC LIMIT 1`)[0].site_id];
const hand=async(from,to,amount,r={},o={},tx=admin)=>give({...o,req:hreq(from===OUT?await safeOf(to,tx):from,to===OUT?await safeOf(from,tx):to,amount,r)},tx);
const settle=(shift,o={},tx=admin)=>diffPost({...o,req:{cash_shift_id:shift,evidence_id:EV,...o.req}},tx);
const expected=async id=>(await position(id)).expected;
const bal=async(acct,s=null)=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${acct} AND (${s}::uuid IS NULL OR site_id=${s})`)[0].b;
const fresh=async(amount='1000',who=KARIM)=>{const s=await newSite();const r=await open(amount,{s,who});return {s,id:r.cash_shift_id,who};};   // a drawer of its own
const noOf=ok=>async(label,want,f)=>{const x=await nw(f);ok(x.out===want&&Object.keys(x.changed).every(k=>k==='ops.occurrence'),label+': '+want.slice(0,60)+', nothing written'+(x.out===want?'':' (got '+x.out+')'));};

// ======================================================================== one day at one drawer
await test('PCS-04',async(o,ok)=>{
  o.evidence=SYN;ok([KARIM,BOSS,RINA,JAMAL,MINA].every(p=>people.includes(p))&&new Set([KARIM,BOSS,RINA,JAMAL,MINA]).size===5,'fixture: five different members');
  const J0=(await admin`SELECT count(*)::int n FROM fin.journal`)[0].n,t0=at(),before=await day(MAIN,t0,'2100-01-01T00:00:00Z');ok(before.closed===false&&before.shifts.length===0,'a day without a shift is not closed');
  // 1000 at the opening; 250.5 from the safe; 700.25 to the safe; expected 550.25; counted 545.25: 5 short
  const O=await occ(),t1=at(),r=await open('1000.00',{o:O},{actual_at:t1});o.open=r;
  ok(eq({...r,cash_shift_id:0,payload_hash:0},{cash_shift_id:0,event_id:null,action:'OPEN',state:'OPEN',opening:'1000',counted:'1000',expected:null,difference:null,payload_hash:0,replayed:false})&&/^[0-9a-f]{64}$/.test(r.payload_hash),'OPEN: the counted float is the opening amount');
  const id=r.cash_shift_id,row=(await admin`SELECT site_id,custodian_id,opened_at,closed_at,trim_scale(opening_amount)::text amount,currency,state,evidence_id,occurrence_id,actor_id,cash_ledger_account_id,version::int v FROM pay.cash_shift WHERE id=${id}`)[0];
  ok(eq({...row,opened_at:row.opened_at.toISOString()},{site_id:MAIN,custodian_id:KARIM,opened_at:t1,closed_at:null,amount:'1000',currency:'XTS',state:'OPEN',evidence_id:EV,occurrence_id:O,actor_id:KARIM,cash_ledger_account_id:ctx.CASH,v:1}),'the shift row, field by field');
  const i=await hand(SAFE,KARIM,'250.50'),u=await hand(KARIM,SAFE,'700.25');o.handovers=[i,u];
  ok(i.cash_shift_id===null&&i.to_cash_shift_id===id&&u.cash_shift_id===id&&u.to_cash_shift_id===null&&eq(i.journal_ids,[])&&!i.replayed,'cash from the safe goes into the drawer, cash to the safe comes out of it; neither has a journal');
  const cr=(await admin`SELECT from_custodian_ref f,from_custodian_ref_kind fk,to_custodian_ref t,to_custodian_ref_kind tk,trim_scale(amount)::text a,currency c,state,evidence_ref e,actor_id w FROM pay.cash_custody WHERE id=${u.custody_id}`)[0];
  ok(eq(cr,{f:KARIM,fk:'iam.principal',t:SAFE,tk:'org.location',a:'700.25',c:'XTS',state:'RECORDED',e:EV,w:KARIM}),'the custody row, field by field');
  const p=await position(id);o.position=p;
  ok(p.opening==='1000'&&p.handovers_in==='250.5'&&p.handovers_out==='700.25'&&p.tenders_in==='0'&&p.tenders_out==='0'&&p.expected==='550.25'&&p.state==='OPEN'&&p.close===null&&p.entity_id===EA&&p.business_id===BAKERY,'1000 + 250.5 - 700.25 = 550.25 expected');
  ok((await day(MAIN,t0,'2100-01-01T00:00:00Z')).closed===false,'the day is open while a drawer runs');
  const CO=await occ(),t2=at(),c=await close('545.25',{o:CO},{actual_at:t2});o.close=c;
  ok(c.state==='CLOSED'&&c.counted==='545.25'&&c.expected==='550.25'&&c.difference==='-5'&&c.cash_shift_id===id&&c.event_id,'CLOSE keeps the count beside the expected amount: 5 short; without a setting nothing is held');
  const ev=(await admin`SELECT event_no,kind,state,actual_at,trim_scale(counted_amount)::text c,trim_scale(expected_amount)::text x,currency,evidence_id,occurrence_id,actor_id FROM pay.cash_shift_event WHERE id=${c.event_id}`)[0];
  ok(eq({...ev,actual_at:ev.actual_at.toISOString()},{event_no:1,kind:'CLOSE',state:'CLOSED',actual_at:t2,c:'545.25',x:'550.25',currency:'XTS',evidence_id:EV,occurrence_id:CO,actor_id:KARIM}),'the event row, field by field');
  ok((await admin`SELECT count(*)::int n FROM fin.journal`)[0].n===J0,'no journal: a count recognizes no cash');
  const d1=await day(MAIN,t0,'2100-01-01T00:00:00Z');o.day=d1;ok(d1.closed===true&&d1.shifts.length===1&&d1.shifts[0].cash_shift_id===id&&d1.shifts[0].close.difference==='-5'&&d1.shifts[0].difference_posted===false,'the day is closed, and the read shows the 5 that is still unexplained');
  // a second drawer the same day keeps the day open again; windows
  const r2=await open('10',{who:RINA});ok((await day(MAIN,t0,'2100-01-01T00:00:00Z')).closed===false,'another cashier\'s running drawer keeps the day open');await close('10',{who:RINA});
  const d2=await day(MAIN,t0,'2100-01-01T00:00:00Z');ok(d2.closed&&eq(d2.shifts.map(x=>x.cash_shift_id),[id,r2.cash_shift_id]),'both closed: the day is closed, shifts in the order they opened');
  const t3=at();ok((await day(MAIN,t3,'2100-01-01T00:00:00Z')).shifts.length===0&&(await day(MAIN,START,t1)).shifts.length===0&&(await day(MAIN,t2,t3)).shifts.length===2&&(await day(BRANCH,t0,t3)).shifts.length===0,'a window shows the shifts that touch it: not one closed before it, not one opened at its end, not another site\'s');
  o.bad_window=[(await why(()=>day(MAIN,t3,t0))).out,(await why(()=>day(MAIN,t3,t3))).out,(await why(()=>day(MAIN,'-infinity',t3))).out,(await why(()=>day(uuid(),t0,t3))).out,(await why(()=>day(SITEB,t0,t3))).out];
  ok(eq(o.bad_window,[R.day,R.day,R.day,R.site,R.site]),'an empty or endless window is refused; so is an unknown or another tenant\'s site');
  ctx.first=id;ctx.firstClose=t2;
});

// ======================================================================== OPEN
await test('PCS-05',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok);
  const s=await newSite(),a=await open('100',{s});
  await no('a second OPEN at the same site',R.active,()=>open('5',{s}));
  const b=await open('5',{s:BRANCH});ok(b.state==='OPEN','the same person may have a drawer at another site');await close('5',{s:BRANCH});
  const c=await open('7',{s,who:RINA});ok(c.state==='OPEN','another person may have a drawer at the same site');await close('7',{s,who:RINA});
  await hold({s});await no('OPEN while the first is on hold',R.active,()=>open('5',{s}));await release({s});
  const tc=at();await close('100',{s},{actual_at:tc});
  await no('OPEN at the instant of the last close',R.before,()=>open('100',{s},{actual_at:tc}));await no('OPEN before the last close',R.before,()=>open('5',{s},{actual_at:new Date(Date.parse(tc)-1000).toISOString()}));
  // the new float beside the last count: 100 was left in the drawer (K-155 (4))
  const again=await open('100',{s});ok(again.state==='OPEN'&&again.event_id===null&&again.expected==='100'&&again.difference==='0','after the close a new shift opens with what was left');await close('99',{s});
  const row=async id=>{const x=(await admin`SELECT trim_scale(previous_count)::text p,trim_scale(difference_limit)::text l FROM pay.cash_shift WHERE id=${id}`)[0];return [x.p,x.l];};
  const less=await open('98.5',{s});o.less=less;ok(less.state==='HELD'&&less.event_id&&less.opening==='98.5'&&less.expected==='99'&&less.difference==='-0.5','half a unit less than the last count, and no setting: the shift is held from its start');
  const pl=await position(less.cash_shift_id);ok(pl.state==='HELD'&&pl.previous_count==='99'&&pl.opening_difference==='-0.5'&&pl.expected==='98.5'&&eq(await row(less.cash_shift_id),['99',null]),'the difference stays readable on the shift, which starts from what was counted');
  o.hold_row=(await admin`SELECT event_no n,kind k,state s,actor_id a,trim_scale(counted_amount)::text c,trim_scale(expected_amount)::text x FROM pay.cash_shift_event WHERE id=${less.event_id}`).map(e=>({...e}));ok(eq(o.hold_row,[{n:1,k:'HOLD',s:'HELD',a:KARIM,c:'98.5',x:'99'}]),'its hold keeps both amounts and who opened');
  await no('a handover out of it',R.state,()=>hand(KARIM,OUT,'1'));await no('its close',R.state,()=>close('98.5',{s}));await no('its release by the cashier who opened it',R.same,()=>release({s,by:KARIM,basis:{cash_shift_id:less.cash_shift_id}}));
  await no('its release as if it were an ordinary hold',R.ambiguous,()=>release({s}));const freed=await release({s,basis:{cash_shift_id:less.cash_shift_id}});ok(freed.state==='OPEN','another person releases it, naming the shift');await close('98.5',{s});
  const more=await open('99',{s,actor:BOSS,limit:'0.49999999'});ok(more.state==='HELD'&&more.difference==='0.5','more than the last count is a difference too, just above the setting');await no('its release by the one who opened it for the cashier',R.same,()=>release({s,by:BOSS,basis:{cash_shift_id:more.cash_shift_id}}));await release({s,basis:{cash_shift_id:more.cash_shift_id}});await close('99',{s});
  const within=await open('98.5',{s,limit:'0.5'});ok(within.state==='OPEN'&&within.event_id===null&&within.difference==='-0.5'&&eq(await row(within.cash_shift_id),['99','0.5']),'a difference of exactly the setting opens, and is stored with the setting in force');const cw=await close('98.5',{s,limit:'0.75'});ok((await admin`SELECT trim_scale(difference_limit)::text l FROM pay.cash_shift_event WHERE id=${cw.event_id}`)[0].l==='0.75','a CLOSE is stored with the setting in force too');
  const others=await open('3',{s,who:MINA});ok(others.state==='OPEN'&&others.expected===null&&others.difference===null&&eq(await row(others.cash_shift_id),[null,null]),'a first shift has nothing to be compared with: another cashier\'s count at this site is not theirs');await close('3',{s,who:MINA});
  await no('OPEN in the future',R.future,()=>open('5',{s},{actual_at:new Date(Date.now()+60_000).toISOString()}));
  await no('an actor who is no member',R.actor,()=>open('5',{s,actor:P.other}));await no('a custodian who is no member here',R.custodian,()=>open('5',{s,who:P.other,actor:KARIM}));
  await no('an unknown evidence artifact',R.evidence,()=>open('5',{s},{evidence_id:uuid()}));await no('another tenant\'s evidence',R.evidence,()=>open('5',{s},{evidence_id:EVB}));
  await no('an unknown site',R.site,()=>open('5',{s:uuid()}));await no('another tenant\'s site',R.site,()=>open('5',{s:SITEB}));
  await no('before the site existed',R.siteState,()=>open('5',{s},{actual_at:'2026-01-01T00:00:00Z'}));
  await no('another currency',R.currency,()=>open('5',{s},{currency:'XTT'}));
  for(const [label,led] of [['an unknown ledger account',uuid()],['another entity\'s ledger account',ctx.CASH2],['a liability',ctx.LIAB],['another tenant\'s ledger account',ctx.CASHB]])await no(label,R.account,()=>open('5',{s,led}));
  await no('another cash account than the site\'s own',R.siteLedger,()=>open('5',{s,led:ctx.CASH_X}));
  const other=await newSite();const x=await open('5',{s:other,led:ctx.CASH_X});ok(x.state==='OPEN','another site may keep its cash in another account');await close('5',{s:other});
  const inactive=async(sql,f)=>{let out;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;out=await refusal(()=>tx.savepoint(q=>f(q)));});return out;};
  const s3=await newSite();
  o.altered=[await inactive(`UPDATE fin.account SET state='INACTIVE' WHERE id='${ctx.CASH}'`,q=>open('5',{s:s3},{},q)),await inactive(`UPDATE iam.principal SET state='SUSPENDED' WHERE id='${JAMAL}'`,q=>open('5',{s:s3,who:JAMAL,actor:KARIM},{},q)),
    await inactive(`UPDATE iam.membership SET state='REVOKED' WHERE tenant_id='${A.T}' AND principal_id='${JAMAL}'`,q=>open('5',{s:s3,who:JAMAL,actor:KARIM},{},q)),await inactive(`UPDATE iam.membership SET valid_to=now()-interval '1 second' WHERE tenant_id='${A.T}' AND principal_id='${JAMAL}'`,q=>open('5',{s:s3,who:JAMAL,actor:KARIM},{},q)),
    await inactive(`UPDATE iam.membership SET valid_from=now()+interval '1 day' WHERE tenant_id='${A.T}' AND principal_id='${JAMAL}'`,q=>open('5',{s:s3,who:JAMAL,actor:KARIM},{},q)),
    await inactive(`UPDATE iam.membership SET scope_id=(SELECT id FROM iam.scope_registry WHERE tenant_id='${A.T}' AND scope_kind='ENTITY' LIMIT 1) WHERE tenant_id='${A.T}' AND principal_id='${JAMAL}'`,q=>open('5',{s:s3,who:JAMAL,actor:KARIM},{},q)),
    await inactive(`UPDATE org.business_entity SET valid_to=now()-interval '2 hours' WHERE business_id='${BAKERY}'`,q=>open('5',{s:s3},{},q))];
  ok(eq(o.altered,[R.account,R.custodian,R.custodian,R.custodian,R.custodian,R.custodian,R.currency]),'an inactive ledger account, a suspended person, a revoked, an ended, a future and a not tenant-wide membership, and a business without a legal entity at that time are refused');
});

// ======================================================================== HOLD, RELEASE, CLOSE
await test('PCS-06',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok);
  const s=await newSite();await no('CLOSE without a shift',R.none,()=>close('0',{s}));await no('HOLD without a shift',R.none,()=>hold({s}));await no('RELEASE without a shift',R.none,()=>release({s}));
  const t0=at(),r=await open('500',{s},{actual_at:t0}),id=r.cash_shift_id;await hand(KARIM,OUT,'120',{});
  await no('RELEASE of a running shift',R.none,()=>release({s}));
  await no('CLOSE before the last handover',R.before,()=>close('380',{s},{actual_at:t0}));await no('CLOSE in another currency',R.cur,()=>close('380',{s},{currency:'XTT'}));
  await no('CLOSE in the future',R.future,()=>close('380',{s},{actual_at:new Date(Date.now()+60_000).toISOString()}));await no('CLOSE by someone who is no member',R.actor,()=>close('380',{s,actor:P.other}));await no('CLOSE with unknown evidence',R.evidence,()=>close('380',{s},{evidence_id:uuid()}));
  const h=await hold({s},{counted_amount:'379'});o.hold=h;ok(h.state==='HELD'&&h.counted==='379'&&h.expected==='380'&&h.difference==='-1'&&h.action==='HOLD','a HOLD with a surprise count keeps it beside the expected amount');
  await no('CLOSE of a held shift',R.state,()=>close('380',{s}));await no('HOLD of a held shift',R.state,()=>hold({s}));await no('a handover out of a held drawer',R.state,()=>hand(KARIM,OUT,'1'));await no('a handover into a held drawer',R.state,()=>hand(OUT,KARIM,'1'));
  await no('RELEASE by the one who held it',R.same,()=>release({s,by:BOSS}));await no('RELEASE by the custodian',R.same,()=>release({s,by:KARIM}));
  const tr=at(),u=await release({s},{actual_at:tr});ok(u.state==='OPEN'&&u.counted===null&&u.expected===null&&u.difference===null,'another person releases it: the shift runs again');
  await no('a handover dated into the hold',R.before,()=>hand(KARIM,OUT,'1',{actual_at:new Date(Date.parse(tr)-1).toISOString()}));await no('CLOSE dated into the hold',R.before,()=>close('380',{s},{actual_at:new Date(Date.parse(tr)-1).toISOString()}));
  const h2=await hold({s,by:KARIM});ok(h2.state==='HELD'&&h2.counted===null&&h2.expected===null,'the custodian may ask for a hold, without a count');await release({s,by:BOSS});
  const c=await close('380',{s,actor:BOSS});ok(c.state==='CLOSED'&&c.difference==='0','an independent person may close it');
  o.trail=(await admin`SELECT event_no n,kind k,state s,actor_id a FROM pay.cash_shift_event WHERE shift_id=${id} ORDER BY event_no`).map(e=>({...e}));
  ok(eq(o.trail,[[1,'HOLD','HELD',BOSS],[2,'RELEASE','OPEN',RINA],[3,'HOLD','HELD',KARIM],[4,'RELEASE','OPEN',BOSS],[5,'CLOSE','CLOSED',BOSS]].map(([n,k,st,a])=>({n,k,s:st,a}))),'the whole life of the shift stays readable, who did what');
  await no('CLOSE a second time',R.none,()=>close('380',{s}));await no('HOLD after the close',R.none,()=>hold({s}));await no('RELEASE after the close',R.none,()=>release({s}));
  await no('a handover after the close',R.noShift,()=>hand(KARIM,BOSS,'1'));
});

// ======================================================================== handovers
await test('PCS-07',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok);
  const s=await newSite(),L=await safe(A,'owner',s),a=(await open('300',{s})).cash_shift_id,b=(await open('50',{s,who:RINA})).cash_shift_id;
  const r=await hand(KARIM,RINA,'120');o.between=r;ok(r.cash_shift_id===a&&r.to_cash_shift_id===b&&await expected(a)==='180'&&await expected(b)==='170','between two drawers: one row, out of the one and into the other');
  await no('more than the drawer holds',R.cash,()=>hand(KARIM,L,'180.00000001'));const all=await hand(KARIM,L,'180');ok(all.cash_shift_id===a&&await expected(a)==='0','the last unit may go');
  await no('out of an empty drawer',R.cash,()=>hand(KARIM,L,'0.00000001'));
  await hand(L,RINA,'5');const m=await hand(L,KARIM,'40');ok(m.cash_shift_id===null&&m.to_cash_shift_id===a&&await expected(a)==='40','a safe may give cash to a drawer');
  // a pocket is no drawer: cash that a person without a shift takes or brings would be on no count and could change its site unseen
  await no('to a person without a drawer',R.noShift,()=>hand(KARIM,MINA,'1'));await no('from a person without a drawer',R.noShift,()=>hand(MINA,KARIM,'999999'));await no('from a safe to a person without a drawer',R.noShift,()=>hand(L,MINA,'1'));
  await no('between two people without a drawer',R.noShift,()=>hand(MINA,BOSS,'1'));await no('between two safes',R.noShift,()=>hand(L,SAFE,'1'));
  await no('from an unknown holder',R.party,()=>hand(uuid(),KARIM,'1'));await no('to an unknown holder',R.party,()=>hand(KARIM,uuid(),'1'));await no('to another tenant\'s person',R.party,()=>hand(KARIM,P.other,'1'));await no('to another tenant\'s safe',R.party,()=>hand(KARIM,SAFEB,'1'));
  o.detail=[(await why(()=>hand(uuid(),KARIM,'1'))).detail,(await why(()=>hand(KARIM,uuid(),'1'))).detail];ok(eq(o.detail,['from','to']),'the refusal says which end');
  const early=at(),newSafe=await safe(A,'owner',s,at());await no('to a safe that did not exist at that moment',R.party,()=>hand(KARIM,newSafe,'1',{actual_at:early}));
  await no('to another site\'s safe',R.sites,()=>hand(KARIM,SAFE,'1'));await no('to another site\'s safe, more than there is',R.sites,()=>hand(KARIM,SAFE,'1000'));
  const s2=await newSite();await open('10',{s:s2,who:JAMAL});await no('to a drawer at another site',R.sites,()=>hand(KARIM,JAMAL,'1'));
  await open('10',{s:s2});await no('by a person with drawers at two sites',R.several,()=>hand(KARIM,RINA,'1'));await close('10',{s:s2});await close('10',{s:s2,who:JAMAL});
  await no('for a diversion case',R.caseHeld,()=>hand(KARIM,L,'1',{case_id:uuid()}));await no('with two evidence documents',R.evHeld,()=>hand(KARIM,L,'1',{evidence_ids:[EV,EVB]}));await no('with another tenant\'s evidence',R.evidence,()=>hand(KARIM,L,'1',{evidence_ids:[EVB]}));
  await no('in another currency',R.cur,()=>hand(KARIM,L,'1',{currency:'XTT'}));await no('in the future',R.future,()=>hand(KARIM,L,'1',{actual_at:new Date(Date.now()+60_000).toISOString()}));await no('recorded by someone who is no member',R.actor,()=>hand(KARIM,L,'1',{},{actor:P.other}));
  const opened=(await admin`SELECT opened_at o FROM pay.cash_shift WHERE id=${a}`)[0].o;await no('before the shift opened',R.before,()=>hand(KARIM,L,'1',{actual_at:new Date(+opened-1).toISOString()}));
  const atOpen={actual_at:opened.toISOString()},late=await hand(L,KARIM,'1.5',atOpen);ok(late.to_cash_shift_id===a&&await expected(a)==='41.5','a handover written down later keeps its own time');
  // since the opening this drawer once held nothing but the 1.5 just added: only that much may leave it dated then, though it holds 41.5 now
  // two movements of one instant count together, and a later one of the drawer lowers what an earlier date may give
  const eve=await newSite();await open('100',{s:eve,who:MINA});const te=at();await hand(OUT,MINA,'50',{actual_at:te});await hand(MINA,OUT,'150',{actual_at:te});ok(await expected((await admin`SELECT id FROM pay.cash_shift WHERE site_id=${eve}`)[0].id)==='0','what came in at that instant may go out at that instant');await close('0',{s:eve,who:MINA});
  const mor=await newSite();await open('100',{s:mor,who:MINA});const tm=at();await hand(MINA,OUT,'100');await no('dated before the drawer was emptied',R.cash,()=>hand(MINA,OUT,'1',{actual_at:tm}));await close('0',{s:mor,who:MINA});
  await no('dated when the drawer did not have it afterwards',R.cash,()=>hand(KARIM,L,'1.50000001',atOpen));await hand(KARIM,L,'1.5',atOpen);
  await hold({s,who:RINA});await no('into a drawer on hold',R.state,()=>hand(KARIM,RINA,'1'));await release({s,who:RINA,by:JAMAL});
  await close('40',{s});await close('175',{s,who:RINA});
});

// ======================================================================== a difference above the setting
await test('PCS-08',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok);
  const run=async(counted,limit)=>{const f=await fresh('100');const c=await close(counted,{s:f.s,limit});return {...f,c};};
  o.limits=[];for(const [counted,limit,want] of [['95','5','CLOSED'],['94.99999999','5','HELD'],['105','5','CLOSED'],['105.00000001','5','HELD'],['99.99999999','0','HELD'],['100','0','CLOSED'],['0',undefined,'CLOSED']]){const x=await run(counted,limit);o.limits.push([counted,limit??null,x.c.state]);ok(x.c.state===want,`counted ${counted} of 100 with the limit ${limit??'empty'}: ${want}`);if(want==='HELD')await release({s:x.s,basis:{cash_shift_id:x.id}});}
  const x=await run('60','10'),t=at();ok(x.c.state==='HELD'&&x.c.difference==='-40','a CLOSE above the setting is stored HELD, with the same facts');
  ok((await day(x.s,START,'2100-01-01T00:00:00Z')).closed===false,'a HELD close keeps the day open');
  await no('its posting before the release',R.state,()=>settle(x.id));await no('a second CLOSE',R.none,()=>close('100',{s:x.s}));await no('a HOLD',R.none,()=>hold({s:x.s}));await no('a handover',R.noShift,()=>hand(KARIM,BOSS,'1'));
  await no('its release without its id',R.ambiguous,()=>release({s:x.s}));await no('its release by the one who closed it',R.same,()=>release({s:x.s,by:KARIM,basis:{cash_shift_id:x.id}}));
  // the ruling lets the custodian open again after a CLOSE; two HELD shifts are then told apart by their id
  await open('20',{s:x.s,limit:'40'});const n=(await admin`SELECT id FROM pay.cash_shift WHERE site_id=${x.s} AND id<>${x.id}`)[0].id;await hold({s:x.s});
  await no('RELEASE with two HELD shifts and no id',R.ambiguous,()=>release({s:x.s}));const f=await fresh('1',JAMAL);await no('RELEASE naming another site\'s shift',R.none,()=>release({s:x.s,basis:{cash_shift_id:f.id}}));await close('1',{s:f.s,who:JAMAL});
  const one=await release({s:x.s,basis:{cash_shift_id:x.id.toUpperCase()}});ok(one.cash_shift_id===x.id&&one.state==='CLOSED','the released close is CLOSED');
  const two=await release({s:x.s});o.two=two;ok(two.cash_shift_id===n&&two.state==='OPEN','the other one runs again');await close('20',{s:x.s});
  const d=await day(x.s,START,'2100-01-01T00:00:00Z');ok(d.closed&&d.shifts.length===2,'now the day is closed');
  const y=await fresh('100');const yc=await close('10',{s:y.s,actor:BOSS,limit:'1'});ok(yc.state==='HELD','closed by an independent person, above the setting');await no('release by that closer',R.same,()=>release({s:y.s,by:BOSS,basis:{cash_shift_id:y.id}}));await no('release by the custodian',R.same,()=>release({s:y.s,by:KARIM,basis:{cash_shift_id:y.id}}));await release({s:y.s,basis:{cash_shift_id:y.id}});
  const p=await settle(x.id);ok(p.difference==='-40','after the release it can be posted');
});

// ======================================================================== the posting of a difference
await test('PCS-09',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok);
  const lines=async id=>(await admin`SELECT account_id a,business_id b,site_id s,trim_scale(debit_base)::text d,trim_scale(credit_base)::text c FROM fin.journal_line WHERE journal_id=${id} ORDER BY debit_base DESC`).map(r=>({...r}));
  const run=await fresh('10');await no('of a running shift',R.state,()=>settle(run.id,{req:{evidence_id:uuid()}}));await hold({s:run.s});await no('of a shift on hold',R.state,()=>settle(run.id));await release({s:run.s});await close('10',{s:run.s});
  const id=ctx.first,cash0=Number(await bal(ctx.CASH,MAIN));
  await no('by the custodian',R.same,()=>settle(id,{actor:KARIM}));await no('by someone who is no member',R.actor,()=>settle(id,{actor:P.other}));await no('with unknown evidence',R.evidence,()=>settle(id,{req:{evidence_id:uuid()}}));await no('of an unknown shift',R.none,()=>settle(uuid()));
  for(const [label,acct] of [['on an asset',ctx.CASH_X],['on a liability',ctx.LIAB],['on another entity\'s account',ctx.OS2],['on an unknown account',uuid()]])await no(label,R.dAccount,()=>settle(id,{basis:{over_short_account_id:acct}}));
  const O=await occ(),r=await settle(id,{o:O});o.short=r;const jr=(await admin`SELECT posted_at,entity_id,occurrence_id,effect_slot,policy_version_id p FROM fin.journal WHERE id=${r.journal_id}`)[0];
  ok(r.difference==='-5'&&r.counted_at===r.posted_at&&Date.parse(r.posted_at)===Date.parse(ctx.firstClose)&&jr.posted_at.toISOString()===ctx.firstClose&&jr.entity_id===EA&&jr.occurrence_id===O&&jr.effect_slot==='pay.cash_count_difference'&&jr.p===POLICY,'the shortage is posted at the date of the count');
  ok(eq(await lines(r.journal_id),[{a:ctx.OS,b:BAKERY,s:MAIN,d:'5',c:'0'},{a:ctx.CASH,b:BAKERY,s:MAIN,d:'0',c:'5'}]),'5 short: Dr over/short, Cr cash, at the shop\'s own business and site');
  ok(Number(await bal(ctx.CASH,MAIN))===cash0-5,'the cash account falls by the shortage');
  const e=(await admin`SELECT kind,state,actor_id a,event_no n,counted_amount c FROM pay.cash_shift_event WHERE id=${r.event_id}`)[0];ok(eq({...e},{kind:'DIFFERENCE',state:'CLOSED',a:BOSS,n:2,c:null}),'the event keeps who approved it');
  const p=await position(id);ok(p.difference_posted===true&&p.state==='CLOSED'&&p.close.difference==='-5','the count itself is unchanged');
  await no('a second time',R.posted,()=>settle(id));await no('a second time by another person on another account',R.posted,()=>settle(id,{actor:RINA,basis:{over_short_account_id:ctx.INC}}));
  const f=await fresh('100');await close('103.5',{s:f.s,actor:BOSS});await no('by the one who counted the drawer',R.same,()=>settle(f.id,{basis:{over_short_account_id:ctx.INC}}));await no('by the custodian of a drawer that another person counted',R.same,()=>settle(f.id,{actor:KARIM,basis:{over_short_account_id:ctx.INC}}));const g=await settle(f.id,{actor:RINA,basis:{over_short_account_id:ctx.INC}});
  ok(g.difference==='3.5'&&eq(await lines(g.journal_id),[{a:ctx.CASH,b:BAKERY,s:f.s,d:'3.5',c:'0'},{a:ctx.INC,b:BAKERY,s:f.s,d:'0',c:'3.5'}]),'3.5 too much: Dr cash, Cr over/short; an income account is accepted');
  const z=await fresh('100');await close('100',{s:z.s});await no('of a drawer that agreed',R.zero,()=>settle(z.id));
  const q=await fresh('100');await close('99',{s:q.s});let shut;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id=${EA}`;await tx`UPDATE fin.account SET state=state`;await tx`SET LOCAL session_replication_role=origin`;shut=await refusal(()=>tx.savepoint(x=>settle(q.id,{},x)));});
  o.closed_period=shut;ok(shut==='23514:journal_period_not_open','when the period of the approval is closed as well, the journal engine refuses it');
  // counted two days ago, that period closed since, a new one open: dated at the approval, the count keeps its own date
  await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pay.cash_shift_event SET actual_at=actual_at-interval '2 days' WHERE shift_id=${q.id}`;await tx`UPDATE fin.fiscal_period SET state='CLOSED',ends_on=(now() AT TIME ZONE 'UTC')::date-1 WHERE entity_id=${EA}`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA}::uuid,(now() AT TIME ZONE 'UTC')::date,${endOf(NOW0,1)}::date)`;const O9=await occ(A.T,tx);
    const late=await settle(q.id,{o:O9},tx),again=await settle(q.id,{o:O9},tx),e=(await tx`SELECT c.actual_at c,j.posted_at p,now() n FROM pay.cash_shift_event c, fin.journal j WHERE c.shift_id=${q.id} AND c.kind='CLOSE' AND j.id=${late.journal_id}`)[0];o.late=late;
    ok(+e.p>=+e.n&&+e.n-e.c>86400_000&&Date.parse(late.counted_at)===+e.c&&Date.parse(late.posted_at)===+e.p,'a count whose period is closed since is posted at the approval, and the count keeps its date');ok(again.replayed&&eq({...again,replayed:false},late),'the same call again gives the same two dates');});
  // neither an older closed period nor another legal entity's closed one moves the date of a count whose own period is open
  await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE entity_id=${EA2}`;await tx`UPDATE fin.fiscal_period SET state='CLOSED',ends_on=(now() AT TIME ZONE 'UTC')::date-1 WHERE entity_id=${EA}`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA}::uuid,(now() AT TIME ZONE 'UTC')::date,${endOf(NOW0,1)}::date)`;const r=await settle(q.id,{},tx);o.own=r;ok(r.posted_at===r.counted_at,'closed periods of another time or another legal entity do not move the date | '+r.posted_at);});
  await no('on an inactive account',R.dAccount,async()=>{let out;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='INACTIVE' WHERE id=${ctx.OS}`;await tx`SET LOCAL session_replication_role=origin`;out=await why(()=>tx.savepoint(x=>settle(q.id,{},x)));});const [code,...m]=out.out.split(':');throw Object.assign(new Error(m.join(':')),{code});});
});

// ======================================================================== two sessions
await test('PCS-10',async(o,ok)=>{
  o.evidence=SYN;
  const s=await newSite(),O=[await occ(),await occ()];
  o.opens=await race(tx=>open('1',{s,o:O[0]},{},tx),tx=>open('2',{s,o:O[1]},{},tx));ok(eq(o.opens,[true,'OK',R.active]),'two OPENs of one drawer: the second waits and is refused');
  await close('1',{s});const f=await fresh('100');
  o.close_then_hand=await race(tx=>close('100',{s:f.s},{},tx),tx=>hand(KARIM,OUT,'10',{},{},tx));ok(o.close_then_hand[0]&&o.close_then_hand[1]==='OK'&&o.close_then_hand[2]===R.noShift,'a handover while the drawer is being closed waits and finds no running shift');
  const g=await fresh('100');
  o.hand_then_close=await race(tx=>hand(KARIM,OUT,'10',{},{},tx),async tx=>{const r=await close('100',{s:g.s},{},tx);if(r.expected!=='90')throw new Error('expected '+r.expected);});ok(eq(o.hand_then_close,[true,'OK','OK']),'a close waits for a handover in progress and counts it');
  const h=await fresh('100');o.same_cash=await race(tx=>hand(KARIM,OUT,'60',{},{},tx),tx=>hand(KARIM,OUT,'60',{},{},tx));ok(eq(o.same_cash,[true,'OK',R.cash])&&await expected(h.id)==='40','the same cash cannot be handed over twice');
  await open('100',{s:h.s,who:RINA});const outs=[];
  for(let i=0;i<8;i++){const s1=session(),s2=session();try{const oo=[await occ(),await occ()];outs.push(...(await Promise.all([why(()=>s1.begin(tx=>hand(KARIM,RINA,'1',{},{o:oo[0]},tx))),why(()=>s2.begin(tx=>hand(RINA,KARIM,'1',{},{o:oo[1]},tx)))])).map(r=>r.out));}finally{await s1.end();await s2.end();}}
  o.opposite=outs;ok(outs.length===16&&outs.every(x=>x==='OK')&&await expected(h.id)==='40','handovers in opposite directions at once: no deadlock, nothing lost');
  // both persons' locks are taken in id order: while the first is busy, the second is not yet taken
  const [lo,hi]=[KARIM,RINA].sort(),lock=k=>`pay.cash_custodian:${A.T}:${k}`,l1=session(),l2=session();try{let free,go;const gate=new Promise(q=>free=q),busy=new Promise(q=>go=q);
    const t1=l1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock(lo)},0))`;go();await gate;});await busy;const t2=why(()=>l2.begin(tx=>hand(hi,lo,'1',{},{},tx)));await sleep(400);
    o.lock_order=(await admin`SELECT pg_try_advisory_xact_lock(hashtextextended(${lock(hi)},0)) f`)[0].f;free();await t1;o.lock_order_after=(await t2).out;ok(o.lock_order===true&&o.lock_order_after==='OK','the two persons are locked in one order whatever the direction');await hand(lo,hi,'1');}finally{await l1.end();await l2.end();}
  await close('35',{s:h.s});await close('100',{s:h.s,who:RINA});
  o.postings=await race(tx=>settle(h.id,{},tx),tx=>settle(h.id,{actor:RINA},tx));ok(eq(o.postings,[true,'OK',R.posted]),'two postings of one difference: one journal');
  // two sites take the same account for cash at once; an account that becomes a site's cash while another site opens with it
  const [x,y]=[await newSite(),await newSite()];o.ledger=await race(tx=>open('1',{s:x},{},tx),tx=>open('1',{s:y,who:RINA},{},tx));ok(eq(o.ledger,[true,'OK','OK']),'two sites on one cash account wait for each other and both open');
  const z=await newSite();o.site_ledger=await race(tx=>open('1',{s:z,who:JAMAL},{},tx),tx=>open('1',{s:z,who:MINA,led:ctx.CASH_X},{},tx));ok(eq(o.site_ledger,[true,'OK',R.siteLedger]),'two people open the first drawers of one site: one cash account');
  // the same call twice at once: the second waits and gets the stored answer
  const w=await newSite(),oo=[await occ(),await occ(),await occ()],tt=[at(),at(),at()],twice=async f=>{let r;const v=await race(f,async tx=>{r=await f(tx);});return [...v,r?.replayed];};
  o.same_call=[await twice(tx=>open('10',{s:w,who:BOSS,o:oo[0]},{actual_at:tt[0]},tx)),await twice(tx=>hand(BOSS,OUT,'1',{actual_at:tt[1]},{o:oo[1]},tx)),await twice(tx=>close('5',{s:w,who:BOSS,o:oo[2]},{actual_at:tt[2]},tx))];
  const ws=(await admin`SELECT id FROM pay.cash_shift WHERE site_id=${w}`)[0].id,wo=await occ();o.same_call.push(await twice(tx=>settle(ws,{o:wo,actor:RINA},tx)));
  ok(o.same_call.every(v=>eq(v,[true,'OK','OK',true])),'one call sent twice at the same moment is done once and answered twice: shift, handover, posting');
  await close('1',{s:x});await close('1',{s:y,who:RINA});await close('1',{s:z,who:JAMAL});
});

// ======================================================================== idempotent replay
await test('PCS-11',async(o,ok)=>{
  o.evidence=SYN;const no=noOf(ok),s=await newSite();
  const calls=[];const twice=async(label,f)=>{const O=await occ(),t=at(),r1=await f(O,t),x=await nw(()=>f(O,t).then(r=>{calls.push([label,r1,r]);}));ok(x.out==='OK'&&empty(x.changed)&&eq({...calls.at(-1)[2],replayed:false},r1)&&calls.at(-1)[2].replayed===true&&r1.replayed===false,label+': the same call gives the same answer and writes nothing');return [O,t,r1];};
  const [O1,t1,r1]=await twice('OPEN',(o,t)=>open('100.0',{s,o},{actual_at:t}));
  ok((await open('100',{s,o:O1,led:ctx.CASH.toUpperCase()},{actual_at:t1})).replayed,'another spelling is the same call');
  await no('OPEN with another count on that occurrence',R.conflict,()=>open('101',{s,o:O1},{actual_at:t1}));await no('OPEN by another actor',R.conflict,()=>open('100',{s,o:O1,actor:BOSS},{actual_at:t1}));await no('OPEN on another account',R.conflict,()=>open('100',{s,o:O1,led:ctx.CASH_X},{actual_at:t1}));
  await no('a CLOSE on the OPEN\'s occurrence',R.conflict,()=>close('100',{s,o:O1}));
  const [O2,t2]=await twice('a handover',(o,t)=>hand(KARIM,OUT,'40',{actual_at:t},{o}));await no('another handover there',R.conflict,()=>hand(KARIM,OUT,'41',{actual_at:t2},{o:O2}));await no('the same handover by another actor',R.conflict,()=>hand(KARIM,OUT,'40',{actual_at:t2},{o:O2,actor:BOSS}));
  await twice('HOLD',(o,t)=>hold({s,o},{actual_at:t}));await twice('RELEASE',(o,t)=>release({s,o},{actual_at:t}));
  const [O3,t3]=await twice('CLOSE',(o,t)=>close('55',{s,o,limit:'10.0'},{actual_at:t}));for(const limit of ['1','11',undefined]){const y=await close('55',{s,o:O3,limit},{actual_at:t3});ok(y.replayed&&y.state==='CLOSED',`the limit is a setting: a retry with the limit ${limit??'empty'} gets the stored answer`);}await no('CLOSE with another count there',R.conflict,()=>close('54',{s,o:O3,limit:'10'},{actual_at:t3}));
  ok((await open('100',{s,o:O1},{actual_at:t1})).state==='OPEN','an OPEN replayed after the close still gives its own answer');
  const [O5,t5]=await twice('an OPEN that is held',(o,t)=>open('50',{s,o},{actual_at:t}));ok(calls.at(-1)[1].state==='HELD','it was held');ok((await open('50',{s,o:O5,limit:'9'},{actual_at:t5})).state==='HELD','its limit is a setting too: a retry gets the stored answer');await release({s,basis:{cash_shift_id:calls.at(-1)[1].cash_shift_id}});ok((await open('50',{s,o:O5},{actual_at:t5})).state==='HELD','also after the release');await close('50',{s});
  const [O4]=await twice('the posting',o=>settle(r1.cash_shift_id,{o}));await no('another approver on that occurrence',R.conflict,()=>settle(r1.cash_shift_id,{o:O4,actor:RINA}));await no('another policy version on that occurrence',R.conflict,()=>settle(r1.cash_shift_id,{o:O4,policy:uuid()}));await no('another account on that occurrence',R.conflict,()=>settle(r1.cash_shift_id,{o:O4,basis:{over_short_account_id:ctx.INC}}));await no('a HOLD on the posting\'s occurrence',R.conflict,()=>hold({s,o:O4}));
});

// ======================================================================== one writer per effect, and the second lines
await test('PCS-12',async(o,ok)=>{
  o.evidence=SYN;const f=await fresh('100');await hand(KARIM,OUT,'10');const live=await fresh('100',JAMAL),h=await hand(JAMAL,OUT,'10');await hold({s:f.s});await release({s:f.s});await close('80',{s:f.s});await settle(f.id);
  const rows={'pay.cash_shift':(await admin`SELECT * FROM pay.cash_shift WHERE id=${f.id}`)[0],'pay.cash_shift_event':(await admin`SELECT * FROM pay.cash_shift_event WHERE shift_id=${f.id} AND kind='HOLD'`)[0],'pay.cash_custody':(await admin`SELECT * FROM pay.cash_custody WHERE id=${h.custody_id}`)[0]};
  const freshOf={'pay.cash_shift':()=>({opened_at:new Date()}),'pay.cash_shift_event':()=>({event_no:9}),'pay.cash_custody':()=>({})};
  const ins=async(t,{role='c10_definer',flag=null,T=A.T,pre=null,x={}}={})=>{const O2=await occ();return refusal(()=>admin.begin(async tx=>{if(pre)await pre(tx);if(role)await tx.unsafe('SET LOCAL ROLE '+role);await tx`SELECT set_config('c10.aud_tenant',${T},true)`;if(flag!==null)await tx`SELECT set_config('c10.w4_cash_writer',${flag},true)`;
    await tx`INSERT INTO ${tx(t)} ${tx({...rows[t],id:uuid(),occurrence_id:O2,...freshOf[t](),...x})}`;throw new Error('accepted, rolled back');}));};
  const dead=async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;};
  o.direct={};for(const t of TABLES){const v=o.direct[t]={flag:await ins(t,{flag:'1'}),none:await ins(t),zero:await ins(t,{flag:'0'}),owner:await ins(t,{role:null,flag:'1'}),app:await ins(t,{role:'c10_app_writer',flag:'1'}),tenant:await ins(t,{flag:'1',T:B.T}),dead:await ins(t,{flag:'1',pre:dead})};
    ok(v.flag==='accepted, rolled back'&&[v.none,v.zero,v.owner].every(e=>e===R.guard(t))&&v.app.startsWith('42501:')&&[v.tenant,v.dead].every(e=>e.startsWith('42501:new row violates row-level security policy')),t+': only the definer with the exact flag, in its own tenant, under a live marker');
    for(const sql of [`UPDATE ${t} SET version=version+1`,`DELETE FROM ${t}`,`TRUNCATE ${t} CASCADE`]){const e=await refusal(()=>admin.unsafe(sql));ok(e!=='OK',t+': '+sql.split(' ')[0]+' is refused, also for the owner');}}
  const con=async(t,x)=>{const e=await ins(t,{flag:'1',x,pre:t==='pay.cash_custody'?tx=>tx`ALTER TABLE pay.cash_custody DISABLE TRIGGER handover_fits_its_drawers`:null});return /constraint "([^"]+)"/.exec(e)?.[1]??e;};
  o.lines={closed:await con('pay.cash_shift',{closed_at:new Date()}),state:await con('pay.cash_shift',{state:'CLOSED'}),occ:await con('pay.cash_shift',{occurrence_id:rows['pay.cash_shift'].occurrence_id}),
    pair:await con('pay.cash_shift_event',{kind:'HOLD',state:'OPEN'}),close_twice:await con('pay.cash_shift_event',{kind:'CLOSE',state:'CLOSED',counted_amount:'1',expected_amount:'1'}),close_no_count:await con('pay.cash_shift_event',{kind:'CLOSE',state:'CLOSED'}),half:await con('pay.cash_shift_event',{counted_amount:'1'}),limit_elsewhere:await con('pay.cash_shift_event',{difference_limit:'1'}),
    release_count:await con('pay.cash_shift_event',{kind:'RELEASE',state:'OPEN',counted_amount:'1',expected_amount:'1'}),diff_twice:await con('pay.cash_shift_event',{kind:'DIFFERENCE',state:'CLOSED'}),order:await con('pay.cash_shift_event',{event_no:1}),
    no_shift:await con('pay.cash_custody',{cash_shift_id:null,to_cash_shift_id:null}),self:await con('pay.cash_custody',{to_custodian_ref:JAMAL,to_custodian_ref_kind:'iam.principal',to_cash_shift_id:ctx.first}),pocket:await con('pay.cash_custody',{to_custodian_ref:MINA,to_custodian_ref_kind:'iam.principal'}),pocket_from:await con('pay.cash_custody',{from_custodian_ref:SAFE,from_custodian_ref_kind:'org.location',to_custodian_ref:JAMAL,to_custodian_ref_kind:'iam.principal'}),from_pocket:await con('pay.cash_custody',{cash_shift_id:null,to_custodian_ref:KARIM,to_custodian_ref_kind:'iam.principal',to_cash_shift_id:ctx.first}),one_drawer:await con('pay.cash_custody',{to_cash_shift_id:live.id}),zero:await con('pay.cash_custody',{amount:'0'}),done:await con('pay.cash_custody',{state:'DISPUTED'})};
  ok(eq(o.lines,{closed:'cash_shift_written_at_open',state:'cash_shift_written_at_open',occ:'cash_shift_occurrence_once',pair:'cash_shift_event_kind_state',close_twice:'cash_shift_event_one_close',close_no_count:'cash_shift_event_count',half:'cash_shift_event_count',limit_elsewhere:'cash_shift_event_count',release_count:'cash_shift_event_count',
    diff_twice:'cash_shift_event_one_difference',order:'cash_shift_event_in_order',no_shift:'cash_custody_of_a_shift',self:'cash_custody_two_parties',pocket:'cash_custody_person_has_shift',pocket_from:'cash_custody_person_has_shift',from_pocket:'cash_custody_person_has_shift',one_drawer:'cash_custody_of_a_shift',zero:'cash_custody_recorded',done:'cash_custody_recorded'}),'the tables themselves refuse what the writers never write');
  // a handover against its drawers, whoever writes the row; the base row is 10 out of a drawer of 100 to its site's safe
  const M='23514:cash_custody_drawer_mismatch',fit=x=>ins('pay.cash_custody',{flag:'1',x}),toDrawer={from_custodian_ref:SAFES[live.s],from_custodian_ref_kind:'org.location',cash_shift_id:null,to_custodian_ref:JAMAL,to_custodian_ref_kind:'iam.principal',to_cash_shift_id:live.id};
  o.fits=[await fit({amount:'90'}),await fit({...toDrawer,amount:'1000'})];ok(o.fits.every(e=>e==='accepted, rolled back'),'all that is left may go, and a drawer may get more than it holds');
  o.custody={above:await fit({amount:'90.00000001'}),other_safe:await fit({to_custodian_ref:SAFE}),not_his:await fit({from_custodian_ref:KARIM}),currency:await fit({currency:'XTT'}),worker:await fit({from_custodian_ref_kind:'hr.worker'}),worker_gets:await fit({to_custodian_ref_kind:'hr.worker',to_custodian_ref:uuid()}),unknown_safe:await fit({to_custodian_ref:uuid()}),
    closed:await fit({from_custodian_ref:KARIM,cash_shift_id:f.id,to_custodian_ref:SAFES[f.s],amount:'1'}),future:await fit({actual_at:new Date(Date.now()+60_000)}),early:await fit({actual_at:new Date(rows['pay.cash_custody'].actual_at-3600_000)}),gets_elsewhere:await fit({...toDrawer,from_custodian_ref:SAFE}),no_drawer:await fit({cash_shift_id:null}),gets_early:await fit({...toDrawer,actual_at:new Date(rows['pay.cash_custody'].actual_at-3600_000)})};
  await hold({s:live.s,who:JAMAL});o.custody.held=await fit({actual_at:new Date()});await release({s:live.s,who:JAMAL});ok(Object.values(o.custody).every(e=>e===M),'more than the drawer holds, another site\'s safe, another person\'s drawer, another currency, a worker, an unknown safe, a closed or held drawer, a wrong moment: refused by the table');
  ok((await fit({cash_shift_id:uuid()})).includes('cash_custody_cash_shift_id_fkey'),'an unknown shift is the foreign key\'s');await close('90',{s:live.s,who:JAMAL});
  const later=await refusal(()=>admin.begin(async tx=>{const s=await newSite();await open('1',{s,who:JAMAL},{},tx);await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`INSERT INTO pay.cash_shift ${tx(rows['pay.cash_shift'])}`;}));
  ok(later===R.guard('pay.cash_shift'),'after the writer ran, a direct insert in the same transaction is still refused');
  // the second line against another writer at the same time, and against its own past
  const direct=async(tx,x)=>{const O2=await occ();await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w4_cash_writer','1',true)`;await tx`INSERT INTO pay.cash_custody ${tx({...rows['pay.cash_custody'],id:uuid(),occurrence_id:O2,...x})}`;throw new Error('accepted, rolled back');};
  const m=await fresh('100',MINA),out=(amount,when)=>({from_custodian_ref:MINA,cash_shift_id:m.id,to_custodian_ref:SAFES[m.s],amount,actual_at:when??new Date()}),t9=new Date(at());
  o.race=await race(tx=>hand(MINA,OUT,'60',{},{},tx),tx=>direct(tx,out('60')));ok(eq(o.race,[true,'OK',M]),'60 through the writer and 60 written directly at the same time, of 100: the second waits and is refused | '+o.race);
  const rr=session();try{o.stale=(await why(()=>rr.begin('isolation level repeatable read',async tx=>{await tx`SELECT count(*) FROM pay.cash_custody`;await hand(MINA,OUT,'40');await direct(tx,out('40'));}))).out;}finally{await rr.end();}ok(o.stale.startsWith(R.rr),'a writer with an old picture of the drawer is refused | '+o.stale);
  await hand(OUT,MINA,'100');o.past=await refusal(()=>admin.begin(tx=>direct(tx,out('50',t9))));ok(o.past===M,'dated before the drawer was emptied, what it holds again now is not there | '+o.past);
  await hold({s:m.s,who:MINA});const t8=new Date(at());await release({s:m.s,who:MINA});o.in_hold=await refusal(()=>admin.begin(tx=>direct(tx,out('1',t8))));ok(o.in_hold===M,'dated into a hold that is over: refused | '+o.in_hold);
  const t7=new Date(at());await sleep(20);const LATER=await safe(A,'owner',m.s,new Date().toISOString());o.no_safe_yet=await refusal(()=>admin.begin(tx=>direct(tx,{...out('1',t7),to_custodian_ref:LATER})));ok(o.no_safe_yet===M,'into a safe that does not exist yet at that moment: refused | '+o.no_safe_yet);await close('100',{s:m.s,who:MINA});
  // one use per ledger account, from both sides: a bank account (147) and a drawer
  const under=async(f2)=>{let out;await rolledBack(async tx=>{out=await why(()=>tx.savepoint(q=>f2(q)));});return out;};
  const bank=async(tx,led)=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`INSERT INTO pay.bank_account ${tx({id:uuid(),tenant_id:A.T,entity_id:EA,account_alias:'w4-'+uuid().slice(0,2).replace(/[0-9]/g,'x'),currency:'XTS',masked_reference:'**1',state:'ACTIVE',ledger_account_id:led})}`;await tx`RESET ROLE`;};
  const s9=await newSite(),FREE=await account(A.T,EA,'1002');o.use_bank=(await under(async tx=>{await open('1',{s:s9,led:FREE},{},tx);await bank(tx,FREE);})).out;ok(o.use_bank===R.use,'a drawer\'s ledger account does not become a bank\'s | '+o.use_bank);
  o.use_free=(await under(tx=>bank(tx,FREE))).out;ok(o.use_free==='OK','any other account may | '+o.use_free);
  o.cash_on_bank=(await under(async tx=>{await bank(tx,FREE);await open('1',{s:s9,led:FREE},{},tx);})).out;ok(o.cash_on_bank===R.account,'a drawer on a bank\'s ledger account is refused, also before the first payment | '+o.cash_on_bank);
});

// ======================================================================== isolation
await test('PCS-13',async(o,ok)=>{
  o.evidence=SYN;const f=await fresh('100');
  const other=await nw(async()=>act({T:B.T,actor:P.other,basis:{},req:sreq('CLOSE',{site_id:f.s,counted_amount:'100',evidence_id:EVB})}));ok(other.out===R.none,'another tenant does not see the shift');
  ok((await nw(()=>open('5',{T:B.T,s:SITEB,who:P.other,led:ctx.CASHB},{evidence_id:EVB}))).out==='OK','the other tenant opens its own');
  ok(await position(f.id,B.T)===null&&(await position(f.id)).expected==='100','the position is the tenant\'s own');
  const rr=session();try{o.rr=(await why(()=>rr.begin('isolation level repeatable read',tx=>close('100',{s:f.s},{},tx)))).out;ok(o.rr.startsWith(R.rr),'REPEATABLE READ is refused: a decision on a stale picture is not taken');}finally{await rr.end();}
  const state=async(sql,g)=>{let out;await rolledBack(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;out=await refusal(()=>tx.savepoint(q=>g(q)));});return out;};
  const susp=`UPDATE sas.tenant SET state='SUSPENDED' WHERE id='${A.T}'`,deadSql='UPDATE foundation.synthetic_isolation_marker SET database_oid=0',all=[q=>close('100',{s:f.s},{},q),q=>hand(uuid(),uuid(),'1',{},{},q),q=>settle(uuid(),{},q),q=>q`SELECT api._cash_day(${A.T}::uuid,${f.s}::uuid,now()-interval '1 day',now())`];
  o.suspended=[];o.dead=[];for(const g of all){o.suspended.push(await state(susp,g));o.dead.push(await state(deadSql,g));}
  ok(o.suspended.every(x=>x===R.tenant)&&o.dead.every(x=>x===R.unarmed),'a suspended tenant and a dead marker stop every function before anything else');
  await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;const see=async()=>(await tx`SELECT current_setting('c10.aud_tenant',true) t, coalesce(current_setting('c10.w4_cash_writer',true),'') f`)[0];const s=await newSite(),O=[];for(let i=0;i<4;i++)O.push(await occ());
    const r=await open('10',{s,who:JAMAL,o:O[0]},{},tx);o.ctx=[await see()];await hand(JAMAL,OUT,'1',{},{o:O[1]},tx);o.ctx.push(await see());await close('8',{s,who:JAMAL,o:O[2]},{},tx);o.ctx.push(await see());await settle(r.cash_shift_id,{o:O[3]},tx);o.ctx.push(await see());
    await tx`SELECT api._cash_day(${A.T}::uuid,${s}::uuid,now()-interval '1 day',now())`;o.ctx.push(await see());});
  ok(o.ctx.length===5&&o.ctx.every(c=>c.t===B.T&&c.f===''),'the caller\'s tenant context and flag are handed back every time');
  const boom=await nw(()=>admin.begin(async tx=>{await close('90',{s:f.s},{},tx);await settle(f.id,{},tx);throw Object.assign(new Error('later step'),{code:'XX999'});}));ok(boom.out==='XX999:later step'&&Object.keys(boom.changed).every(k=>k==='ops.occurrence'),'a caller that fails afterwards leaves nothing: no event, no journal');
  ok((await position(f.id)).state==='OPEN','the shift is still open');await close('100',{s:f.s});
});

// ======================================================================== reconciliation of everything above
await test('PCS-14',async(o,ok)=>{
  o.evidence=SYN;
  const bad=await admin`SELECT journal_id FROM fin.journal_line GROUP BY journal_id,business_id,site_id HAVING sum(debit_base)<>sum(credit_base)`;ok(bad.length===0,'every journal balances at every business and site');
  const all=await admin`SELECT s.id,s.tenant_id,s.site_id,s.custodian_id FROM pay.cash_shift s`;o.shifts=all.length;ok(all.length>30,'the cases above opened many shifts');
  // expected worked out a second time, from the rows
  const re=await admin`SELECT e.id FROM pay.cash_shift_event e JOIN pay.cash_shift s ON s.id=e.shift_id WHERE e.kind='CLOSE' AND e.expected_amount <> s.opening_amount
      - coalesce((SELECT sum(amount) FROM pay.cash_custody c WHERE c.cash_shift_id=s.id),0) + coalesce((SELECT sum(amount) FROM pay.cash_custody c WHERE c.to_cash_shift_id=s.id),0)`;ok(re.length===0,'every close expected exactly the opening, less what went out, plus what came in');
  const posted=await admin`SELECT s.site_id, trim_scale(sum(c.counted_amount-c.expected_amount))::text d, trim_scale(sum((SELECT sum(l.debit_base-l.credit_base) FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id WHERE j.occurrence_id=d.occurrence_id AND l.account_id=s.cash_ledger_account_id)))::text l
      FROM pay.cash_shift_event d JOIN pay.cash_shift s ON s.id=d.shift_id JOIN pay.cash_shift_event c ON c.shift_id=s.id AND c.kind='CLOSE' WHERE d.kind='DIFFERENCE' GROUP BY 1`;
  o.posted=posted.length;ok(posted.length>=6&&posted.every(p=>p.d===p.l),'the cash account moved by exactly the approved differences, site by site');
  ok(Number(await bal(ctx.CASH))===(await admin`SELECT coalesce(sum(c.counted_amount-c.expected_amount),0)::float8 v FROM pay.cash_shift_event d JOIN pay.cash_shift_event c ON c.shift_id=d.shift_id AND c.kind='CLOSE' WHERE d.kind='DIFFERENCE' AND d.tenant_id=${A.T}`)[0].v,'and by nothing else: no count, float or handover posted anything');
  const act2=await admin`SELECT site_id,custodian_id FROM pay.cash_shift s WHERE NOT EXISTS (SELECT FROM pay.cash_shift_event e WHERE e.shift_id=s.id AND e.kind='CLOSE') GROUP BY 1,2 HAVING count(*)>1`;ok(act2.length===0,'nobody has two active shifts at one site');
  const self=await admin`SELECT r.id FROM pay.cash_shift_event r JOIN pay.cash_shift s ON s.id=r.shift_id WHERE r.kind IN ('RELEASE','DIFFERENCE') AND (r.actor_id=s.custodian_id OR (r.kind='RELEASE' AND r.actor_id=(SELECT h.actor_id FROM pay.cash_shift_event h WHERE h.shift_id=r.shift_id AND h.event_no=r.event_no-1)))`;ok(self.length===0,'no release and no posting by the person concerned');
  const judge=await admin`SELECT d.id FROM pay.cash_shift_event d JOIN pay.cash_shift_event c ON c.shift_id=d.shift_id AND c.kind='CLOSE' WHERE d.kind='DIFFERENCE' AND d.actor_id=c.actor_id`;ok(judge.length===0,'nobody approved the difference of a count of their own');
  const floats=await admin`SELECT s.id FROM pay.cash_shift s LEFT JOIN LATERAL (SELECT c.counted_amount v FROM pay.cash_shift p JOIN pay.cash_shift_event c ON c.shift_id=p.id AND c.kind='CLOSE' WHERE p.site_id=s.site_id AND p.custodian_id=s.custodian_id AND c.actual_at<s.opened_at ORDER BY c.actual_at DESC LIMIT 1) l ON true
      LEFT JOIN pay.cash_shift_event e ON e.shift_id=s.id AND e.occurrence_id=s.occurrence_id WHERE s.previous_count IS DISTINCT FROM l.v OR (e.id IS NOT NULL)<>(coalesce(abs(s.opening_amount-l.v),0)>coalesce(s.difference_limit,0))`;ok(floats.length===0,'every opening stands beside the last count of its cashier there, and is held exactly when it differs by more than the setting');
  const gaps=await admin`SELECT shift_id FROM pay.cash_shift_event GROUP BY 1 HAVING max(event_no)<>count(*)`;ok(gaps.length===0,'no gap in any shift\'s events');
  const pocket=await admin`SELECT c.id FROM pay.cash_custody c LEFT JOIN pay.cash_shift f ON f.id=c.cash_shift_id LEFT JOIN pay.cash_shift t ON t.id=c.to_cash_shift_id LEFT JOIN org.location lf ON lf.id=c.from_custodian_ref LEFT JOIN org.location lt ON lt.id=c.to_custodian_ref
      WHERE coalesce(f.site_id,lf.site_id) IS DISTINCT FROM coalesce(t.site_id,lt.site_id)`;ok(pocket.length===0,'both ends of every handover are at one site');
});

// ======================================================================== what is held
notRun('PCS-15','the public cash commands stay HELD: this card builds the private engine only, so nothing here is an acceptance of a cash shift.',[
  'the public commands ManageCashShift, RecordCashHandover and RecordCashTender: K-1 promotion with a K-5 work class, authority at the site, the approval of the second person, command receipt and audit row',
  'the evidence pair CASH_COUNT_SHEET on C/299 (K-146 (2), synthetic DEV only, its own small migration on top of the engine lane\'s evidence functions); here an artifact only has to exist',
  'the account role CASH_OVER_SHORT (fin.account_role_assignment, lane L1) and a role for the cash account itself (a ruling is for control); here the caller names both accounts',
  'the setting for a difference above which an opening or a close is HELD (it ships empty); here the caller passes its value',
  'cash from customers (B05); cash paid to a supplier out of a drawer is migration 151 with its own suite (pcp)',
  'cash that leaves its site, cash outside a drawer (a safe, a courier), several evidence documents, ResolveDiversion (C-056)',
  'a posting for an opening that differs from the last close: the difference is stored and released by a second person, but no journal moves it yet (for control)',
]);
H.OUT['PCS-15'].observed.acceptance=false;

await finish('b04_pcs_postgres');
