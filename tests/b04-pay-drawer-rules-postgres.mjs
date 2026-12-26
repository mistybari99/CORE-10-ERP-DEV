// K-162 (4) and K-164 (7) (lane L2, C10-PURCHASE), migration 169: the difference of an opening count reaches the ledger after another person approved it (C-201
// POST_DIFFERENCE), and a site is not closed while a drawer there is running. PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain.
// The rest of C-201 is in tests/b04-pay-cash-command-postgres.mjs; the world is that of tests/lib-b04.mjs.
//   PDR-01 structure   PDR-02 opened with less   PDR-03 opened with more, both counts of one shift   PDR-04 refusals   PDR-05 the second person   PDR-06 a closed period
//   PDR-07 a site with a running drawer is not closed   PDR-08 no drawer at a closed site   PDR-09 at the same time   PDR-10 below the command
//   PDR-11 the books at the end   PDR-12 NOT_RUN
// Usage: node tests/b04-pay-drawer-rules-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,ROUTE_MEMBERS,purchaseWorld,sleep} from './lib-b04.mjs';

const H=await harness('b04pdr',['karim','rahim','salma','boss','setter','buyer','shop','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const SHIFT='ManageCashShift',HAND='RecordCashHandover',DOC='RegisterCashCountEvidence',NO='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:cash_shift_same_person [approval]';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','salma','boss','setter','buyer','shop'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({shift:await H.routePolicy(o.a,SHIFT)})});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,EA}=F;
const EXTRA=[];for(let i=0;i<4;i++)EXTRA.push(await F.site(A,'owner',F.BAKERY));                 // shops to close
const AT_SITE=[SHIFT,HAND,DOC,'OpenEvidenceIntent'];
for(const s of [MAIN,BRANCH,...EXTRA])for(const p of ['karim','rahim','salma','boss','rev1'])for(const a of AT_SITE)await F.grantAt(A,p,a,s.scope);
for(const p of ['karim','boss','rev1','rev2','salma'])await A.grant(p,SHIFT);await A.grant('salma','ReviewAction');await A.grant('owner','CloseSite');
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();
const req=async(who,action,custodian,counted,{s=MAIN,by=who,...over}={})=>{const r={site_id:s.id,custodian_id:P[custodian],action,actual_at:at(),currency:'XTS',...(counted===undefined?{}:{counted_amount:String(counted)}),...over};return {...r,evidence_id:await F.sheet(by,SHIFT,r,{s})};};
const act=async(who,action,custodian,counted,o={})=>F.shift(who,A,await req(who,action,custodian,counted,o));
const definer=(f,X=A)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return f(tx);});
const pos=id=>definer(async tx=>(await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r);
// the posting of a difference: the facts and the sheet of the count it is about
const ofOpen=async(id,over={})=>{const [c]=await admin`SELECT site_id, custodian_id, evidence_id, api._w4_instant(opened_at) at FROM pay.cash_shift WHERE id=${id}`;return {site_id:c.site_id,custodian_id:c.custodian_id,action:'POST_DIFFERENCE',actual_at:c.at,currency:'XTS',evidence_id:c.evidence_id,cash_shift_id:id,...over};};
const ofClose=async(id)=>{const q=await ofOpen(id),[c]=await admin`SELECT evidence_id, api._w4_instant(actual_at) at FROM pay.cash_shift_event WHERE shift_id=${id} AND kind='CLOSE'`;return {...q,actual_at:c.at,evidence_id:c.evidence_id};};
const approve=async(who,q,reviewers)=>{const p=await F.diffPlan(A,q);await F.approve(A,who,SHIFT,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
// a drawer closed at `closed`, and opened again by the same person at `opened`; released when it was put on hold
const reopened=async(who,closed,opened,{s=MAIN,by=who,hold=false}={})=>{const [z]=await admin`SELECT trim_scale(e.counted_amount)::text n FROM pay.cash_shift x JOIN pay.cash_shift_event e ON e.shift_id=x.id AND e.kind='CLOSE' WHERE x.custodian_id=${P[who]} AND x.site_id=${s.id} ORDER BY e.actual_at DESC LIMIT 1`;
  await act(who,'OPEN',who,z?.n??closed,{s});await act(who,'CLOSE',who,closed,{s});const v=await act(who,'OPEN',who,opened,{s,by});if(!hold&&(await pos(v.result_id)).state==='HELD')await act('boss','RELEASE',who,undefined,{s,cash_shift_id:v.result_id});return v.result_id;};
const live=()=>new Date(Date.now()-40).toISOString(),old=new Date(Date.now()-3_600_000);
const REVIEW=await H.seedEvidence(A.T,A.R,old,{key:'pdr-review',body:'{"review":true}'}),RECON=await H.seedEvidence(A.T,A.R,old,{key:'pdr-recon',body:'{"recon":true}'});
const closeSite=async(s,at0=live())=>{const [{v}]=await admin`SELECT coalesce(max(seq),0)::int v FROM org.site_lifecycle WHERE site_id=${s.id}`;return as('owner',tx=>tx`SELECT * FROM api.command_close_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${s.id}::uuid,${at0}::timestamptz,'Synthetic lease ended',${REVIEW.artifact}::uuid,${[RECON.artifact]}::uuid[],${v}::integer,${key('close')})`.then(one));};
const siteState=async s=>(await admin`SELECT org.site_state(${A.T}::uuid,${s.id}::uuid,clock_timestamp()) s`)[0].s;
await H.normalMode();await F.open();
const CASH=await F.account(A.T,EA.E,'1010','ASSET'),OS=await F.account(A.T,EA.E,'6900','EXPENSE');await F.role('setter',A,EA,'CASH_ON_HAND',CASH);await F.role('setter',A,EA,'CASH_OVER_SHORT',OS);
const bal=()=>Promise.all([CASH,OS].map(F.balance)).then(x=>x.map(Number));
const ONE={'pay.cash_shift_event':1,'fin.journal':1,'fin.journal_line':2,'pol.effect_enforcement':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};

// ======================================================================== structure
await test('PDR-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const s of ['api._cash_count_is_opening(uuid,uuid,uuid)','api._cash_count(uuid,uuid,boolean)','api._cash_shift_position(uuid,uuid)','api._post_cash_count_difference(uuid,uuid,uuid,uuid,jsonb,jsonb)','api._cash_difference_plan(uuid,jsonb)','pay.guard_site_close_drawers()','pay.guard_drawer_site_open()']){
    const c=await fn(s);ok(c.cfg.includes('pg_catalog')&&!c.app&&!c.reader&&!c.pub&&(s.startsWith('pay.')||c.owner==='c10_definer'),s+': private');}
  o.trg=await admin`SELECT tgrelid::regclass::text t, tgname n, tgenabled e, pg_get_triggerdef(oid) d FROM pg_trigger WHERE tgname IN ('no_drawer_running','site_not_closed') ORDER BY 2`;
  ok(o.trg.length===2&&o.trg.every(t=>t.e==='O'&&t.d.includes('BEFORE INSERT'))&&o.trg[0].t==='org.site_lifecycle'&&o.trg[1].t==='pay.cash_shift','both guards are in place');
});

// ======================================================================== opened with less than the last count
await test('PDR-02',async(o,ok)=>{
  const id=await reopened('karim',1000,990,{hold:true}),q=await ofOpen(id),p0=o.held=await pos(id);ok(p0.state==='HELD'&&p0.opening_difference==='-10'&&p0.opening_difference_posted===false,'10 less than the last count: the drawer is on hold, nothing is posted');
  await refused(o,ok,'while the drawer is on hold',()=>F.shift('boss',A,q),'23514:cash_shift_state');await act('boss','RELEASE','karim',undefined,{cash_shift_id:id});const p1=await pos(id),b0=await bal();
  await refused(o,ok,'no approval',()=>F.shift('boss',A,q),NO);
  const plan=o.plan=await approve('boss',q);ok(plan.count==='OPENING'&&plan.difference==='-10'&&plan.amount==='10'&&plan.counted==='990'&&plan.expected==='1000'&&plan.counted_by===P.karim&&plan.sheet_by===P.karim&&!('close_event_id' in plan),'the plan: the opening count, 10 short, and who counted');
  let v;const k=key('open-diff'),x=await nw(async()=>{v=await F.shift('boss',A,q,k);});o.changed=x.changed;ok(x.out==='OK'&&same(writes(x.changed),ONE),'one event, one journal, one approval spent, one receipt, occurrence and audit row | '+x.out);
  const b1=await bal();ok(b1[0]-b0[0]===-10&&b1[1]-b0[1]===10,'Dr over/short 10, Cr cash 10');
  const r=o.projection=await F.projection(v),[j]=await admin`SELECT j.effect_slot s, j.posted_at=c.opened_at dated, bool_and(l.site_id=${MAIN.id} AND l.business_id=${F.BAKERY.id}) place FROM fin.journal j JOIN fin.journal_line l ON l.journal_id=j.id, pay.cash_shift c WHERE j.id=${r.journal_id} AND c.id=${id} GROUP BY 1,2`;o.j=j;
  ok(j.s==='pay.cash_opening_difference'&&j.dated&&j.place&&r.difference==='-10'&&['rev1','rev2'].some(n=>P[n]===r.approved_by),'dated at the opening, at the drawer\'s shop; the result names the difference and who approved');
  const p2=o.after=await pos(id);ok(p2.state==='OPEN'&&p2.opening_difference_posted&&!p2.difference_posted&&p2.expected===p1.expected&&p2.frozen_until===p1.frozen_until&&p2.last_at===p1.last_at&&p2.event_no===p1.event_no+1,'the drawer runs on: the same expected amount, and nothing before today is frozen');
  let z;const again=await nw(async()=>{z=await F.shift('boss',A,q,k);});ok(again.out==='OK'&&z.replayed&&z.command_receipt_id===v.command_receipt_id&&empty(writes(again.changed)),'the same key: the stored answer');
  await refused(o,ok,'a second posting',()=>F.shift('boss',A,q),'23505:cash_difference_already_posted');
  const c=await act('karim','CLOSE','karim',990);ok((await pos(c.result_id)).close.difference==='0','the day ends at 990 without another difference');
});
await test('PDR-03',async(o,ok)=>{
  const id=await reopened('rahim',500,520);await act('boss','CLOSE','rahim',517);const c=await ofClose(id),q=await ofOpen(id),b0=await bal();             // 20 more at the opening, 3 less at the close, both still unposted
  const pc=o.close_plan=await approve('boss',c);ok(!('count' in pc)&&pc.close_event_id&&pc.difference==='-3','the closing plan is what it was: it names the closing event');
  await refused(o,ok,'the approval of the close, used for the opening',()=>F.shift('boss',A,q),NO);const po=await approve('boss',q);ok(po.difference==='20'&&po.effect_digest!==pc.effect_digest,'the opening is another thing to approve');
  await F.shift('boss',A,q);let p=await pos(id);ok(p.state==='CLOSED'&&p.opening_difference_posted&&!p.difference_posted,'the opening, posted after the drawer was closed: it stays closed');
  await F.shift('boss',A,c);p=o.both=await pos(id);ok(p.state==='CLOSED'&&p.difference_posted&&p.opening_difference_posted,'then the close');const b1=await bal();ok(b1[0]-b0[0]===17&&b1[1]-b0[1]===-17,'20 more and 3 less: cash rises by 17');
  for(const [k,x] of [['opening',q],['close',c]])await refused(o,ok,'the '+k+' once more',()=>F.shift('boss',A,x),'23505:cash_difference_already_posted');
  // the other order, with one amount for both: neither stands in for the other
  const i2=await reopened('salma',100,95);await act('boss','CLOSE','salma',90);const c2=await ofClose(i2),q2=await ofOpen(i2);await approve('boss',c2,['rev1','rev2']);await F.shift('boss',A,c2);
  await refused(o,ok,'5 short at both ends: the opening needs its own approval',()=>F.shift('boss',A,q2),NO);await approve('boss',q2,['rev1','rev2']);await F.shift('boss',A,q2);const p2=await pos(i2);ok(p2.difference_posted&&p2.opening_difference_posted,'both are posted, the close first');
});

// the writer below the command, rolled back
const raw=(id,who='boss')=>why(()=>admin.begin(async tx=>{const O=uuid(),[c]=await tx`SELECT evidence_id e FROM pay.cash_shift WHERE id=${id}`;await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
  await tx`SELECT api._post_cash_count_difference(${A.T}::uuid,${O}::uuid,${P[who]}::uuid,${worlds.extra.shift.policyVersionId}::uuid,${tx.json({cash_shift_id:id,evidence_id:c.e})}::jsonb,${tx.json({over_short_account_id:OS})}::jsonb)`;throw new Error('fine');}));
// ======================================================================== refusals
await test('PDR-04',async(o,ok)=>{
  const f=await act('karim','OPEN','karim',300,{s:BRANCH});await refused(o,ok,'a cashier\'s first drawer at a shop has nothing to differ from',async()=>F.shift('boss',A,await ofOpen(f.result_id)),'23514:cash_difference_zero');
    o.first=await raw(f.result_id);ok(o.first.startsWith('23514:cash_difference_zero'),'nor for the writer itself | '+o.first);await act('karim','CLOSE','karim',300,{s:BRANCH});const e=await act('karim','OPEN','karim',300,{s:BRANCH});const qe=await ofOpen(e.result_id);await refused(o,ok,'opened with exactly the last count',()=>F.shift('boss',A,qe),'23514:cash_difference_zero');
  const id=await reopened('rahim',400,'400.5'),q=await ofOpen(id),wrong=async(k,over)=>{const x=await why(()=>F.shift('boss',A,{...q,...over}));o[k]=x;ok(x===`23514:cash_difference_other_count [${k}]`,'another '+k+' than the opening\'s | '+x);};
  await wrong('actual_at',{actual_at:at()});await wrong('currency',{currency:'XTT'});await refused(o,ok,'another shift with this sheet',()=>F.shift('boss',A,{...q,cash_shift_id:e.result_id,custodian_id:P.karim}),'23503:cash_shift_none');
  const other=await F.sheet('boss',SHIFT,{site_id:MAIN.id,custodian_id:P.rahim,action:'CLOSE',actual_at:at(),currency:'XTS',counted_amount:'1'});await refused(o,ok,'a sheet of no count of this drawer, while it runs',()=>F.shift('boss',A,{...q,evidence_id:other}),'23514:cash_shift_state');
  await act('boss','HOLD','rahim');await refused(o,ok,'a drawer put on hold later',()=>F.shift('boss',A,q),'23514:cash_shift_state');await act('salma','RELEASE','rahim');await act('boss','CLOSE','rahim','400.5');
  const i7=await reopened('rahim','400.5','400.5000001');await refused(o,ok,'a difference of seven places',async()=>F.shift('boss',A,await ofOpen(i7)),'23514:cash_difference_not_enforceable');await act('boss','CLOSE','rahim','400.5000001');
  await approve('boss',q);ok((await F.shift('boss',A,q)).replayed===false,'the sound posting');
});
await test('PDR-05',async(o,ok)=>{
  const t=async(label,q,reviewers,want)=>{await approve('boss',q,reviewers);const x=await nw(()=>F.shift('boss',A,q)),s=x.out==='OK'?'OK':await why(()=>F.shift('boss',A,q));o[label]=s;ok(s===want&&(want==='OK'||empty(writes(x.changed))),label+': '+want+' | '+s);};
  const own=await ofOpen(await reopened('rev1',50,49));await t('approved by the cashier of the drawer',own,['rev1','rev2'],SAME);await sleep(5);await t('approved by two others',own,['rev2','salma'],'OK');await act('boss','CLOSE','rev1',49);
  const sheet=await ofOpen(await reopened('karim',800,790,{by:'salma'}));o.sheet_by=(await F.diffPlan(A,sheet)).sheet_by===P.salma;ok(o.sheet_by,'the plan names who registered the opening\'s sheet');
  await t('approved by the one who registered the opening\'s sheet',sheet,['rev1','salma'],SAME);await sleep(5);await t('approved by two others, after that',sheet,['rev1','rev2'],'OK');await act('boss','CLOSE','karim',790);
  o.self=await why(async()=>{const q=await ofOpen(await reopened('salma',60,59));const p=await F.diffPlan(A,q);await F.approve(A,'salma',SHIFT,{amount:p.amount,currency:p.currency,digest:p.effect_digest},['rev1','rev2']);await F.shift('salma',A,q);});ok(o.self==='OK','the cashier may ask, when two others approve | '+o.self);await act('boss','CLOSE','salma',59);
});

// ======================================================================== dates
await test('PDR-06',async(o,ok)=>{
  const id=await reopened('rahim',700,690),q=await ofOpen(id),POL=worlds.extra.shift.policyVersionId;class Back extends Error{}
  await admin.begin(async tx=>{const day=(await tx`SELECT (now() AT TIME ZONE 'UTC')::date::text d`)[0].d;
    await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pay.cash_shift SET opened_at=opened_at-interval '2 days' WHERE id=${id}`;await tx`UPDATE fin.fiscal_period SET state='CLOSED',starts_on=${day}::date-40,ends_on=${day}::date-1 WHERE entity_id=${EA.E}`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${EA.E}::uuid,${day}::date,${day}::date+40)`;const O=uuid();
    await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.late',${O},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
    const post=async()=>(await tx`SELECT api._post_cash_count_difference(${A.T}::uuid,${O}::uuid,${P.rev1}::uuid,${POL}::uuid,${tx.json({cash_shift_id:id,evidence_id:q.evidence_id})}::jsonb,${tx.json({over_short_account_id:OS})}::jsonb) r`)[0].r;
    const v=o.late=await post(),z=await post(),[d]=await tx`SELECT j.posted_at>=now() late, s.opened_at<now()-interval '1 day' early, ${v.counted_at}::timestamptz=s.opened_at kept, ${v.posted_at}::timestamptz=j.posted_at said FROM fin.journal j, pay.cash_shift s WHERE j.id=${v.journal_id} AND s.id=${id}`;o.d=d;
    ok(d.late&&d.early&&d.kept&&d.said,'an opening whose period is closed since is posted now, and keeps its own date');ok(z.replayed&&!v.replayed&&JSON.stringify({...z,replayed:0})===JSON.stringify({...v,replayed:0}),'the same posting again: the same answer');throw new Back();}).catch(e=>{if(!(e instanceof Back))throw e;});
  await approve('boss',q);await F.shift('boss',A,q);await act('boss','CLOSE','rahim',690);
});

// ======================================================================== a site and its drawers
await test('PDR-07',async(o,ok)=>{
  const s=EXTRA[0],R='23514:site_cash_drawer_running';const a=await act('karim','OPEN','karim',10,{s}),b=await act('salma','OPEN','salma',20,{s});
  const stop=async(label,n)=>{const x=await nw(()=>closeSite(s)),d=await why(()=>closeSite(s));o[label]=d;ok(d===`${R} [${n}]`&&empty(writes(x.changed))&&await siteState(s)==='ACTIVE',label+': refused, nothing written, the shop stays open | '+d);};
  await stop('two running drawers',2);await act('boss','CLOSE','salma',19,{s});await stop('one of them closed',1);await act('boss','HOLD','karim',undefined,{s});await stop('the other on hold',1);await act('salma','RELEASE','karim',undefined,{s});await act('boss','CLOSE','karim',10,{s});
  // the marker is not live: the drawers cannot be seen
  const marker=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);}),[m]=await admin`SELECT id, database_oid::text d FROM foundation.synthetic_isolation_marker`;
  await marker(tx=>tx`UPDATE foundation.synthetic_isolation_marker SET database_oid='1'::oid WHERE id=${m.id}`);try{o.blind=await why(()=>closeSite(s));ok(o.blind.startsWith('55000:HELD: SITE_CASH_DRAWERS_UNKNOWN'),'without a live marker: held, not taken for none | '+o.blind);}finally{await marker(tx=>tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=${m.d}::oid WHERE id=${m.id}`);}
  // a close that waits for its release (no store for the limit yet, so that state is written directly)
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pay.cash_shift_event SET state='HELD' WHERE shift_id=${a.result_id} AND kind='CLOSE'`;});await stop('a close that waits for its release',1);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pay.cash_shift_event SET state='CLOSED' WHERE shift_id=${a.result_id} AND kind='CLOSE'`;});
  // since 200 (K-182 (3)) the difference of 1 has to be posted first; more of that rule in tests/b04-pay-closed-shop-postgres.mjs
  o.unposted=await why(()=>closeSite(s));ok(o.unposted==='23514:site_cash_difference_unposted [1]','no drawer runs, but a difference of 1 is not posted | '+o.unposted);const late=await ofClose(b.result_id);await approve('boss',late);await F.shift('boss',A,late);
  await act('karim','OPEN','karim',10,{s:EXTRA[1]});const x=await nw(()=>closeSite(s));o.closed=x.out;ok(x.out==='OK'&&await siteState(s)==='CLOSED','all closed and posted: the shop is closed, although a drawer runs in another shop | '+x.out);
  o.pause=await why(()=>admin.begin(async tx=>{await tx`INSERT INTO org.site_lifecycle SELECT ${uuid()}::uuid,tenant_id,${EXTRA[1].id}::uuid,1,'PAUSE',clock_timestamp(),'synthetic pause',${REVIEW.artifact}::uuid,NULL,NULL,actor_id,authority_decision_id,clock_timestamp(),${key('p')},payload_hash FROM org.site_lifecycle WHERE site_id=${s.id}`;throw new Error('fine');}));
  ok(o.pause==='fine','a pause is not a closing: the guard says nothing | '+o.pause);
  o.ctx=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;const e=await refusal(()=>tx.savepoint(q=>q`INSERT INTO org.site_lifecycle SELECT ${uuid()}::uuid,tenant_id,${EXTRA[1].id}::uuid,1,'CLOSE',clock_timestamp(),reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,clock_timestamp(),${key('c')},payload_hash FROM org.site_lifecycle WHERE site_id=${s.id}`));
    return [e,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c===B.T];});ok(o.ctx[0].startsWith(R)&&o.ctx[1],'whoever writes the closing, under whatever context: refused | '+o.ctx);
  o.kept=await why(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;await tx`INSERT INTO org.site_lifecycle SELECT ${uuid()}::uuid,tenant_id,${EXTRA[2].id}::uuid,1,'CLOSE',clock_timestamp(),reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,clock_timestamp(),${key('c')},payload_hash FROM org.site_lifecycle WHERE site_id=${s.id}`;
    throw new Error((await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c===B.T?'kept':'lost');}));ok(o.kept==='kept','a closing that goes through gives the writer its own context back | '+o.kept);
});
await test('PDR-08',async(o,ok)=>{
  const s=EXTRA[0],before=new Date(Date.now()-60_000).toISOString();                       // while the shop was still open
  await admin.begin(async tx=>{const O=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.late-open',${O},${'0'.repeat(64)},${P.rahim},now(),now(),'RECORDED')`;
    const [{e}]=await tx`SELECT evidence_id e FROM pay.cash_shift WHERE site_id=${MAIN.id} LIMIT 1`;o.late=await refusal(()=>tx.savepoint(q=>q`SELECT api._record_cash_shift_action(${A.T}::uuid,${O}::uuid,${P.rahim}::uuid,${q.json({site_id:s.id,custodian_id:P.rahim,action:'OPEN',actual_at:before,currency:'XTS',counted_amount:'5',evidence_id:e})}::jsonb,${q.json({cash_ledger_account_id:CASH})}::jsonb)`));});
  ok(o.late.startsWith('23514:cash_shift_site_state'),'a drawer dated before the closing cannot be opened after it | '+o.late);
  o.command=await why(()=>act('rahim','OPEN','rahim',5,{s}));ok(o.command.startsWith('42501:'),'and through the command nobody has the right there any more | '+o.command);
});

// ======================================================================== at the same time
await test('PDR-09',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)}))));
  for(const s of EXTRA.slice(2)){const q=await req('rahim','OPEN','rahim',5,{s}),r=await settle([closeSite(s),F.shift('rahim',A,q)]),[c,d]=r.map(x=>x.e??'OK');(o.race??=[]).push([c,d]);
    ok((c==='OK'&&d!=='OK')||(c.startsWith('23514:site_cash_drawer_running')&&d==='OK'),'a shop closed while a drawer opens: exactly one of the two | '+[c,d]);const [{n}]=await admin`SELECT count(*)::int n FROM pay.cash_shift WHERE site_id=${s.id}`;ok((await siteState(s)==='CLOSED')===(n===0),'no closed shop has a running drawer');}
  // the two sides wait for each other also below the command, where the authority barrier does not order them
  const s=BRANCH;let go,free;const gate=new Promise(z=>free=z),started=new Promise(z=>go=z),holder=admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended('pay.site_cash:'||${A.T}::text||':'||${s.id}::text,0))`;go();await gate;});await started;
  let done=false;const c=closeSite(s).then(()=>'OK',e=>fmt(e)).finally(()=>done=true);await sleep(500);o.waits=!done;free();await holder;o.after=await c;ok(o.waits&&o.after.startsWith('23514:site_cash_drawer_running'),'the closing waits for the shop\'s cash lock, then sees the drawer | '+o.after);
  const id=await reopened('rahim',900,890),q=await ofOpen(id);await approve('boss',q);const k=key('same'),z=await settle([1,2,3].map(()=>F.shift('boss',A,q,k)));o.key=z.map(x=>x.e??x.v.replayed);ok(z.every(x=>x.v)&&z.filter(x=>!x.v.replayed).length===1,'one key sent three times: one posting | '+o.key);await act('boss','CLOSE','rahim',890);
});

// ======================================================================== below the command
await test('PDR-10',async(o,ok)=>{
  const id=await reopened('salma',200,190),q=await ofOpen(id);await approve('boss',q);await F.shift('boss',A,q);const [e]=await admin`SELECT * FROM pay.cash_shift_event WHERE shift_id=${id} AND kind='OPENING_DIFFERENCE'`;o.event=e&&[e.kind,e.state,e.counted_amount,e.expected_amount];
  ok(e.state==='OPEN'&&e.counted_amount===null&&e.expected_amount===null&&e.evidence_id===q.evidence_id,'the event keeps the state, the sheet and no second count');
  const put=over=>refusal(()=>definer(async tx=>{const O=uuid();await tx`RESET ROLE`;await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.w4_cash_writer','1',true)`;await tx`INSERT INTO pay.cash_shift_event ${tx({...e,id:uuid(),occurrence_id:O,event_no:e.event_no+1,...over})}`;throw new Error('fine');}));
  for(const [k,over,want] of [['a second opening difference of one shift',{},'23505:'],['one on a drawer that is on hold',{state:'HELD'},'23514:'],['one that counts again',{counted_amount:'1',expected_amount:'1'},'23514:']]){o[k]=await put(over);ok(o[k].startsWith(want),k+': '+want+' | '+o[k]);}
  const [cust,boss]=[P.salma,P.boss],i2=(await act('salma','CLOSE','salma',190),await reopened('salma',190,180)),q2=await ofOpen(i2),POL=worlds.extra.shift.policyVersionId;
  const post=(who,acct=OS)=>why(()=>admin.begin(async tx=>{const O=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.boss},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_cash_count_difference(${A.T}::uuid,${O}::uuid,${who}::uuid,${POL}::uuid,${tx.json({cash_shift_id:i2,evidence_id:q2.evidence_id})}::jsonb,${tx.json({over_short_account_id:acct})}::jsonb)`;throw new Error('fine');}));
  o.cust=await post(cust);ok(o.cust.startsWith('23514:cash_shift_same_person'),'the writer itself takes no approval of the cashier | '+o.cust);o.acct=await post(boss,CASH);ok(o.acct.startsWith('23514:cash_difference_account_invalid'),'nor another kind of account | '+o.acct);o.fine=await post(boss);ok(o.fine==='fine','with another person and the right account it posts | '+o.fine);await act('boss','CLOSE','salma',180);
});

// ======================================================================== the books at the end
await test('PDR-11',async(o,ok)=>{
  o.books=(await admin`SELECT (SELECT trim_scale(sum(l.debit_base-l.credit_base))::text FROM fin.journal_line l WHERE l.account_id=${CASH}) cash, (SELECT trim_scale(sum(l.credit_base-l.debit_base))::text FROM fin.journal_line l WHERE l.account_id=${OS}) os,
      (SELECT trim_scale(sum(CASE e.kind WHEN 'DIFFERENCE' THEN c.counted_amount-c.expected_amount ELSE s.opening_amount-s.previous_count END))::text FROM pay.cash_shift_event e JOIN pay.cash_shift s ON s.id=e.shift_id LEFT JOIN pay.cash_shift_event c ON c.shift_id=s.id AND c.kind='CLOSE' WHERE e.kind IN ('DIFFERENCE','OPENING_DIFFERENCE')) counted`)[0];
  ok(o.books.cash===o.books.os&&o.books.cash===o.books.counted,'the cash account moved by exactly the posted differences, against over/short');
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT j.id FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id GROUP BY j.id, l.site_id HAVING sum(l.debit_base-l.credit_base)<>0) x`;ok(z.n===0,'every journal balances in its shop');
});

notRun('PDR-12','Not built: a question when another cashier opens with less than the first one left; a limit below which nobody is asked; posting a difference after the shop was closed; a check of stock, open orders or unpaid bills before a shop is closed; a screen; a real count sheet.',
  ['a card for the change of cashiers','K-162 (1) the store of options','a ruling on closing a site','lane L3 screens','Operational Activation']);
await finish('b04_pdr_postgres');
