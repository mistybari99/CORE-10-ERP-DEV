// Card K-162 (1) (lane L2, C10-PURCHASE): the options of a business that purchase, payment and the drawer read (migration 199): the second person of a new bank account,
// the limits of a cash difference, the expenses of a paused shop. The store and its command (169) have their own suite, tests/b04-eng-option-postgres.mjs.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain.
//   POP-01 structure   POP-02 nobody set anything: as before   POP-03 a new bank account   POP-04 the limit when a drawer opens   POP-05 the limit when it closes
//   POP-06 a paused shop   POP-07 a repeated request   POP-08 at the same time   POP-09 another workspace, and the books at the end   POP-10 NOT_RUN
// Usage: node tests/b04-pay-options-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,AUTH,ROUTE_MEMBERS,purchaseWorld,accountRoles,iso,sleep,sha} from './lib-b04.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04pop',['karim','rahim','boss','setter','buyer','shop','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const EXP='RecordOperatingExpense',DOC='RegisterExpenseEvidence',SHIFT='ManageCashShift',OPT='SetBusinessOption',NO='C1E01:enforcement_held:APPROVAL_INVALID';
const SECOND='pay.bank_account_second_person',OPENING='pay.cash_opening_difference_limit',CLOSING='pay.cash_closing_difference_limit',PAUSED='pay.expense_of_paused_shop';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','rahim','boss','setter','buyer','shop'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{await H.routePolicy(o.a,EXP);await H.routePolicy(o.a,SHIFT);}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,BRANCH,EA}=F,{ask,vote}=accountRoles(H);
for(const p of ['karim','rahim','boss','rev1','rev2'])for(const a of [EXP,DOC,SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent'])await F.grantAt(A,p,a,MAIN.scope);
for(const a of [EXP,DOC,'OpenEvidenceIntent'])await F.grantAt(A,'boss',a,BRANCH.scope);
for(const p of ['boss','rev1','rev2'])for(const a of [EXP,SHIFT])await A.grant(p,a);
await F.grantAt(A,'setter','RegisterBankAccount',EA.L);await A.grant('setter','RegisterBankAccount');await F.grantAt(A,'setter',OPT,EA.L);await A.grant('setter',OPT);
await F.grantAt(B,'other',OPT,F.EB.L);await F.grantAt(B,'other','RegisterBankAccount',F.EB.L);
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const refused=async(o,ok,label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();   // now, strictly increasing
const TEXT=(request,over={})=>JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request,...over});
const intent=(who,X,s,text,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'EXPENSE',intent_key:'ex-'+uuid().slice(0,12),target_key:'operating_expense',version_key:'k139-r1',target_digest:sha(text),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one)).then(r=>r.intent_id);
const artifact=(who,X,s,id,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT',subject_id:id,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC expense voucher (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one)).then(r=>r.artifact_id);
const paper=async(who,request,{X=A,s=MAIN}={})=>{const t=TEXT(request);return artifact(who,X,s,await intent(who,X,s,t),t);};
const ACC={};
const req=async(paid_from,amount,{by='boss',s=MAIN,X=A,said={},...over}={})=>{const r={site_id:s.id,expense_account_id:ACC.RENT,amount:String(amount),currency:'XTS',actual_at:at(),paid_from,description:'Synthetic electricity bill',...over};
  return {...r,evidence_id:await paper(by,{...r,...said},{X,s})};};
const plan=async(q,X=A)=>(await admin`SELECT api._operating_expense_plan(${X.T}::uuid,api._operating_expense_request(${admin.json(q)}::jsonb)) p`)[0].p;
const approve=async(who,q,reviewers)=>{const p=await plan(q);await F.approve(A,who,EXP,{amount:p.amount,currency:p.currency,digest:p.effect_digest},reviewers);return p;};
const spend=(who,q,ik=key('ex'),X=A,conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_operating_expense(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const done=async(who,q)=>{await approve(who,q);return F.projection(await spend(who,q));};
const drawer=async(who,action,n)=>{const r={site_id:MAIN.id,custodian_id:P[who],action,actual_at:at(),currency:'XTS',...(n===undefined?{}:{counted_amount:String(n)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r)});};
const pos=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r;});
// ---------------------------------------------------------------- the options
const REV={},place=(k,biz)=>k+':'+(biz??'');
const wish=(k,value,biz=null,over={})=>({entity_id:EA.E,option_key:k,...(value===null?{mode:'NONE'}:value===undefined?{mode:'INHERIT'}:{mode:'VALUE',value}),reason:'Synthetic choice',expected_revision:REV[place(k,biz)]??0,...(biz?{business_id:biz}:{}),...over});
const setOpt=async(q,who='setter',X=A,conn=w)=>{const v=await as(who,tx=>tx`SELECT * FROM api.set_business_option(${S(who)},${X.T}::uuid,${tx.json(q)},${key('op')})`.then(one),conn);if(X===A)REV[place(q.option_key,q.business_id)]=Number(v.revision);return v;};
const reviewed=async q=>{const r=await ask('setter',A,q,OPT);await vote('rev1',A,r.request_id);return {...q,review_id:(await vote('rev2',A,r.request_id)).review_id};};
const ALONE='55000:HELD: OPTION_CHANGE_NEEDS_REVIEW';
const loosen=async(o,ok,k,value,biz)=>{const q=wish(k,value,biz);const e=await refusal(()=>setOpt(q));ok(e.startsWith(ALONE),`${k} to ${value??'none'}: not alone | `+e);return setOpt(await reviewed(q));};
const LAST={},DR={},openWith=async(who,n)=>{const r=await F.projection(await drawer(who,'OPEN',n));DR[who]=r.cash_shift_id;return r;},closeWith=async(who,n)=>{const r=await F.projection(await drawer(who,'CLOSE',n));LAST[who]=n;return r;};
const release=async who=>{const r={site_id:MAIN.id,custodian_id:P[who],action:'RELEASE',actual_at:at(),currency:'XTS',cash_shift_id:DR[who]};return F.projection(await F.shift('boss',A,{...r,evidence_id:await F.sheet('boss',SHIFT,r)}));};
const limitOf=async(id,kind)=>(kind==='OPEN'?await admin`SELECT trim_scale(difference_limit)::text l FROM pay.cash_shift WHERE id=${id}`:await admin`SELECT trim_scale(difference_limit)::text l FROM pay.cash_shift_event WHERE shift_id=${id} AND kind='CLOSE'`)[0].l;
const asReplica=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);});
// a pause or its end, written directly: the command of a pause (038) is not under test here
let seq=0;const life=async(kind,s=BRANCH)=>{const t=at();await asReplica(tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,review_id,reconciliation_ids,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
  VALUES (${uuid()},${A.T},${s.id},${++seq},${kind},${t},${kind==='PAUSE'?'synthetic':null},${kind==='PAUSE'?uuid():null},${kind==='PAUSE'?null:uuid()},${kind==='PAUSE'?null:[uuid()]}::uuid[],${P.owner},${uuid()},${t},${key('life')},${'0'.repeat(64)})`);await sleep(5);return t;};
let led=0;const newAccount=()=>F.account(A.T,EA.E,String(1100+ ++led)),bankReq=async()=>F.bankReq(EA,await newAccount());
const BANKALONE='55000:HELD: BANK_ACCOUNT_NEEDS_REVIEW';
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const until=async(f,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(40);}return false;};
const optionLock=E=>'pol.option:'+A.T+':'+E;
// how many hold the option lock of the entity, and how many wait for it
const locks=async(E=EA.E)=>(await admin`SELECT count(*) FILTER (WHERE granted AND mode='ShareLock')::int shared, count(*) FILTER (WHERE NOT granted)::int waiting FROM pg_locks, (SELECT hashtextextended(${optionLock(E)},0) h) k
  WHERE locktype='advisory' AND ((classid::bigint<<32)|objid::bigint)=k.h`)[0];

// ======================================================================== structure
await test('POP-01',async(o,ok)=>{
  o.options=(await admin`SELECT option_key k, value_kind v, default_value d, none_allowed n, loosens l, place p, handler_migration h FROM pol.option_definition WHERE option_key LIKE 'pay.%' ORDER BY 1`).map(r=>[r.k,r.v,r.d,r.n,r.l,r.p,r.h]);
  ok(JSON.stringify(o.options)===JSON.stringify([[SECOND,'BOOL','true',false,'FALSE','ENTITY','199'],[CLOSING,'AMOUNT',null,true,'HIGHER','BOTH','199'],[OPENING,'AMOUNT','0',false,'HIGHER','BOTH','199'],[PAUSED,'BOOL','true',false,'TRUE','BOTH','199']]),'four options, each with its default and the direction that loosens');
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.provolatile::text vol, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_definer',p.oid,'EXECUTE') own,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const s of ['api.register_bank_account(text,uuid,jsonb,text)','api.manage_cash_shift(text,uuid,jsonb,text)']){const c=await fn(s);ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,s+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._bank_account_needs_review(uuid,uuid)','api._cash_difference_limit(uuid,uuid,text)','api._operating_expense_plan(uuid,jsonb)']){const c=await fn(s);ok(!c.def&&c.owner==='c10_definer'&&c.vol==='v'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.own&&!c.app&&!c.reader&&!c.pub,s+': private');}
});
await H.normalMode();await F.open();
{const acc=(code,kind)=>F.account(A.T,EA.E,code,kind);Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),OS:await acc('5900','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET')});}
await F.role('setter',A,EA,'OWNER_SUSPENSE',ACC.OWN);await F.role('setter',A,EA,'CASH_ON_HAND',ACC.CASH);await F.role('setter',A,EA,'CASH_OVER_SHORT',ACC.OS);
const FIRST=await bankReq(),THIRD=await bankReq(),ACCB=await F.account(B.T,F.EB.E,'1101');

// ======================================================================== nobody set anything
await test('POP-02',async(o,ok)=>{
  await refused(o,ok,'a bank account without another person',()=>F.registerBank('setter',A,FIRST),BANKALONE);
  const a=await openWith('karim',1000);ok(a.state==='OPEN'&&await limitOf(DR.karim,'OPEN')==='0','the first drawer');const b=await closeWith('karim',700);ok(b.state==='CLOSED'&&b.difference==='-300'&&await limitOf(DR.karim,'CLOSE')===null,'a close is closed with whatever difference');
  const c=await openWith('karim',700.01);ok(c.state==='HELD','an opening count that differs by the smallest coin waits for another person');ok((await release('karim')).state==='OPEN','who releases it');await closeWith('karim',700.01);
  await life('PAUSE');const e=o.paused=await why(async()=>{await done('boss',await req('OWNER',10,{s:BRANCH}));});ok(e==='OK','a paused shop has its expenses | '+e);await life('RESUME');
});

// ======================================================================== a new bank account
await test('POP-03',async(o,ok)=>{
  await loosen(o,ok,SECOND,'false');
  let v;const q=await bankReq(),x=await nw(async()=>{v=await F.registerBank('setter',A,q);});ok(x.out==='OK'&&same(writes(x.changed),{'pay.bank_account':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),'off: one person registers it, with receipt, occurrence and audit row | '+x.out);
  const r=await bankReq(),y=await why(async()=>{v=await F.newBank('setter',A,r);});ok(y==='OK','who asks for a review all the same gets it | '+y);
  o.wrong=await refusal(()=>F.registerBank('setter',A,F.bankReq(EA,F.ACC.a.INV)));ok(o.wrong.startsWith('23514:'),'an account that already has a use is still refused | '+o.wrong);
  await setOpt(wish(SECOND,'true'));ok(true,'back on: nobody else is asked');await refused(o,ok,'on again',()=>F.registerBank('setter',A,THIRD),BANKALONE);
  o.biz=await refusal(()=>setOpt(wish(SECOND,'false',F.BAKERY.id)));ok(o.biz==='23514:option_is_of_the_entity','a business has no choice of its own here');
});

// ======================================================================== the limit when a drawer opens
await test('POP-04',async(o,ok)=>{
  await loosen(o,ok,OPENING,'50');
  const a=await openWith('karim',750.01);ok(a.state==='OPEN'&&await limitOf(DR.karim,'OPEN')==='50','exactly 50 more than the last count: open, and the limit stands in the shift');await closeWith('karim',750.01);
  const b=await openWith('karim',800.02);ok(b.state==='HELD','50.01 more: on hold');await release('karim');await closeWith('karim',800.02);
  const c=await openWith('karim',749.99);ok(c.state==='HELD','50.03 less: on hold too');await release('karim');await closeWith('karim',749.99);
  await setOpt(wish(OPENING,'10',F.BAKERY.id));const d=await openWith('karim',760);ok(d.state==='HELD'&&await limitOf(DR.karim,'OPEN')==='10','the business\'s own, stricter value goes first');await release('karim');await closeWith('karim',760);
  const e=await openWith('karim',770);ok(e.state==='OPEN','10 more: open');await closeWith('karim',770);
  await loosen(o,ok,OPENING,undefined,F.BAKERY.id);const f=await openWith('karim',820);ok(f.state==='OPEN'&&await limitOf(DR.karim,'OPEN')==='50','back to the value of the legal entity');await closeWith('karim',820);
  o.none=await refusal(()=>setOpt(wish(OPENING,null)));ok(o.none==='23514:option_needs_a_value','"none" cannot be chosen here');
  await setOpt(wish(OPENING,'0'));ok((await openWith('karim',820.01)).state==='HELD','0 again: any difference waits');await release('karim');await closeWith('karim',820.01);
});

// ======================================================================== the limit when it closes
await test('POP-05',async(o,ok)=>{
  await setOpt(wish(CLOSING,'20'));ok(true,'a first limit tightens: nobody else is asked');
  await openWith('karim',820.01);const a=await closeWith('karim',800.01);ok(a.state==='CLOSED'&&await limitOf(DR.karim,'CLOSE')==='20','20 short: closed');
  const id=DR.karim,[c]=await admin`SELECT e.evidence_id, api._w4_instant(e.actual_at) at FROM pay.cash_shift_event e WHERE e.shift_id=${id} AND e.kind='CLOSE'`,q={site_id:MAIN.id,custodian_id:P.karim,action:'POST_DIFFERENCE',actual_at:c.at,currency:'XTS',evidence_id:c.evidence_id,cash_shift_id:id};
  await refused(o,ok,'a difference below the limit still needs a second person to be posted',()=>F.shift('boss',A,q),NO);
  const p=await F.diffPlan(A,q);await F.approve(A,'boss',SHIFT,{amount:p.amount,currency:p.currency,digest:p.effect_digest});const z=await why(()=>F.shift('boss',A,q));ok(z==='OK'&&await F.balance(ACC.OS)==='20','with that person it is posted | '+z);
  await openWith('karim',800.01);const b=await closeWith('karim',780);ok(b.state==='HELD','20.01 short: the close waits');
  ok((await release('karim')).state==='CLOSED','another person releases it, and it is closed');
  await openWith('karim',780);ok((await closeWith('karim',800.01)).state==='HELD','20.01 too much: the same');await release('karim');
  await setOpt(wish(CLOSING,'0',F.SWEETS.id));await openWith('karim',800.01);ok((await closeWith('karim',790)).state==='CLOSED','the value of another business says nothing here');
  await loosen(o,ok,CLOSING,null);await openWith('karim',790);ok((await closeWith('karim',1)).state==='CLOSED'&&await limitOf(DR.karim,'CLOSE')===null,'none again: closed with whatever difference');
  // the business left its legal entity: its drawer can still be closed, by the options of the last one
  await setOpt(wish(CLOSING,'5'));await openWith('karim',1);await asReplica(tx=>tx`UPDATE org.business_entity SET valid_to=clock_timestamp() WHERE business_id=${F.BAKERY.id}`);
  try{const l=await closeWith('karim',7);ok(l.state==='HELD'&&await limitOf(DR.karim,'CLOSE')==='5','the last legal entity\'s limit | '+l.state);}
  finally{await asReplica(tx=>tx`UPDATE org.business_entity SET valid_to=NULL WHERE business_id=${F.BAKERY.id}`);}
  await release('karim');await openWith('karim',7);await closeWith('karim',2);await openWith('karim',2);await closeWith('karim',1);
});

// ======================================================================== a paused shop
await test('POP-06',async(o,ok)=>{
  const early=await req('OWNER',15,{s:BRANCH});await sleep(5);await life('PAUSE');const during=await req('OWNER',20,{s:BRANCH});await approve('boss',during);
  await setOpt(wish(PAUSED,'false'));ok(true,'forbidding it tightens: nobody else is asked');
  await refused(o,ok,'approved before the choice, asked after it',()=>spend('boss',during),'23514:expense_shop_paused');
  const a=await why(()=>done('boss',early));ok(a==='OK','spent before the pause: recorded | '+a);
  const main=await req('OWNER',25);const b=await why(()=>done('boss',main));ok(b==='OK','another shop of the business, not paused: recorded | '+b);
  await loosen(o,ok,PAUSED,'true',F.BAKERY.id);const c=await why(()=>spend('boss',during));ok(c==='OK','the business allows it for its own shops, and the approval still stands | '+c);
  await setOpt(wish(PAUSED,'false',F.BAKERY.id));await life('RESUME');await sleep(5);const d=await why(async()=>done('boss',await req('OWNER',30,{s:BRANCH})));ok(d==='OK','open again: recorded | '+d);
});

// ======================================================================== a repeated request gets the stored answer
await test('POP-07',async(o,ok)=>{
  const twice=async(name,q,f,change)=>{const k=key('two');const v=await f(q,k);await change();const n=await nw(async()=>{const x=await f(q,k);ok(x.replayed===true&&x.result_id===v.result_id,name+': the stored answer after the option changed');});ok(n.out==='OK'&&empty(writes(n.changed)),name+': nothing written | '+n.out);return v;};
  const sheet=async(action,n)=>{const r={site_id:MAIN.id,custodian_id:P.rahim,action,actual_at:at(),currency:'XTS',counted_amount:String(n)};return {...r,evidence_id:await F.sheet('rahim',SHIFT,r)};};
  await twice('a drawer',await sheet('OPEN',100),(q,k)=>F.shift('rahim',A,q,k),()=>setOpt(wish(OPENING,'0',F.BAKERY.id)));
  const v=await twice('its close',await sheet('CLOSE',96),(q,k)=>F.shift('rahim',A,q,k),()=>setOpt(wish(CLOSING,'1')));ok((await F.projection(v)).state==='CLOSED','as it was judged then');
  await loosen(o,ok,SECOND,'false');await twice('a bank account',await bankReq(),(q,k)=>F.registerBank('setter',A,q,k),()=>setOpt(wish(SECOND,'true')));
});

// ======================================================================== at the same time
await test('POP-08',async(o,ok)=>{
  const s1=session(),s2=session(),s3=session();
  try{
    // each command holds the option before it waits for a lock that others take after theirs
    const waits=async(label,name,f)=>{let go;const gate=new Promise(r=>{go=r;});let held;const locked=new Promise(r=>{held=r;});const holder=s1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${name},0))`;held();await gate;});await locked;
      const running=why(()=>f(s2)),ok1=await until(async()=>(await admin`SELECT count(*)::int n FROM pg_locks, (SELECT hashtextextended(${name},0) h) k WHERE locktype='advisory' AND NOT granted AND ((classid::bigint<<32)|objid::bigint)=k.h`)[0].n===1);
      const l=await locks();go();await holder;const out=await running;o[label]=[ok1,l.shared,out];ok(ok1&&l.shared===1,label+': waits, and holds the option already | '+JSON.stringify(o[label]));return out;};
    const bq=await bankReq(),b=await waits('a bank account','fin.account_role:'+A.T+':'+EA.E,c=>as('setter',tx=>tx`SELECT * FROM api.register_bank_account(${S('setter')},${A.T}::uuid,${tx.json(bq)},${key('ba')})`,c));ok(b.startsWith(BANKALONE),'and is refused for want of another person | '+b);
    const r={site_id:MAIN.id,custodian_id:P.karim,action:'OPEN',actual_at:at(),currency:'XTS',counted_amount:'1'},cq={...r,evidence_id:await F.sheet('karim',SHIFT,r)};
    const c=await waits('a drawer','pay.cash_custodian:'+A.T+':'+P.karim,x=>as('karim',tx=>tx`SELECT * FROM api.manage_cash_shift(${S('karim')},${A.T}::uuid,${tx.json(cq)},${key('sh')})`,x));ok(c==='OK','and opens | '+c);
    await setOpt(await reviewed(wish(PAUSED,'true')));await setOpt(await reviewed(wish(PAUSED,'true',F.BAKERY.id)));await life('PAUSE');const eq=await req('OWNER',5,{s:BRANCH});await approve('boss',eq);const words=(await admin`SELECT api._payload_hash(api._operating_expense_request(${admin.json(eq)}::jsonb)-'evidence_id') h`)[0].h;
    const e=await waits('an expense','fin.expense_voucher:'+A.T+':'+words,x=>as('boss',tx=>tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(eq)},${key('ex')})`,x));ok(e==='OK','and is recorded | '+e);
    // a change of the option waits for a command that has read it, and a command waits for a change that is being made
    let go,ready;const gate=new Promise(z=>{go=z;}),written=new Promise(z=>{ready=z;}),e2=await req('OWNER',6,{s:BRANCH});await approve('boss',e2);
    const slow=as('boss',async tx=>{await tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(e2)},${key('ex')})`;ready();await gate;},s2);await Promise.race([written,slow]);
    const change=setOpt(wish(PAUSED,'false',F.BAKERY.id),'setter',A,s3),w1=await until(async()=>(await locks()).waiting===1);go();await slow;await change;ok(w1,'the change waited until the expense was in the books');
    const e3=await req('OWNER',7,{s:BRANCH});await setOpt(await reviewed(wish(PAUSED,'true',F.BAKERY.id)));await approve('boss',e3);let go2,ready2;const gate2=new Promise(z=>{go2=z;}),set2=new Promise(z=>{ready2=z;});
    const q2=wish(PAUSED,'false',F.BAKERY.id),slow2=as('setter',async tx=>{await tx`SELECT * FROM api.set_business_option(${S('setter')},${A.T}::uuid,${tx.json(q2)},${key('op')})`;ready2();await gate2;},s3);await Promise.race([set2,slow2]);REV[place(PAUSED,F.BAKERY.id)]++;
    const late=why(()=>as('boss',tx=>tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(e3)},${key('ex')})`,s2)),w2=await until(async()=>(await locks()).waiting===1);go2();await slow2;o.late=await late;ok(w2,'the expense waited for the change | '+o.late);
    const after=await why(()=>spend('boss',e3));ok(o.late.startsWith('23514:expense_shop_paused')&&after.startsWith('23514:expense_shop_paused'),'and follows it, as does what is asked next | '+after);
    // a command that stands in line behind a change follows that change, however early it was asked: one command still reads the option, the change waits for it, and this one waits for the change
    const inLine=async(label,q,f)=>{let go,held;const gate=new Promise(z=>{go=z;}),has=new Promise(z=>{held=z;}),reader=s1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock_shared(hashtextextended(${optionLock(EA.E)},0))`;held();await gate;});await has;
      const set=setOpt(q,'setter',A,s3),n1=await until(async()=>(await locks()).waiting===1),late=why(()=>f(s2)),n2=await until(async()=>(await locks()).waiting===2);await sleep(60);go();await reader;await set;const out=await late;ok(n1&&n2,label+': stood behind the change | '+out);return o[label]=out;};
    const L=F.BAKERY.id,e4=await req('OWNER',8,{s:BRANCH});await setOpt(await reviewed(wish(PAUSED,'true',L)));await approve('boss',e4);
    ok((await inLine('an expense in line',wish(PAUSED,'false',L),c=>spend('boss',e4,key('ex'),A,c))).startsWith('23514:expense_shop_paused'),'refused');
    await setOpt(await reviewed(wish(SECOND,'false')));const b4=await bankReq();
    ok((await inLine('a bank account in line',wish(SECOND,'true'),c=>as('setter',tx=>tx`SELECT * FROM api.register_bank_account(${S('setter')},${A.T}::uuid,${tx.json(b4)},${key('ba')})`,c))).startsWith(BANKALONE),'refused');
    const shift=async(action,n)=>{const m={site_id:MAIN.id,custodian_id:P.karim,action,actual_at:at(),currency:'XTS',counted_amount:String(n)},z={...m,evidence_id:await F.sheet('karim',SHIFT,m)};return c=>as('karim',tx=>tx`SELECT * FROM api.manage_cash_shift(${S('karim')},${A.T}::uuid,${tx.json(z)},${key('sh')})`.then(one),c);};
    const last=async()=>(await admin`SELECT s.id, s.state, (SELECT e.kind FROM pay.cash_shift_event e WHERE e.shift_id=s.id ORDER BY e.created_at DESC LIMIT 1) k FROM pay.cash_shift s WHERE s.custodian_id=${P.karim} ORDER BY s.created_at DESC LIMIT 1`)[0];
    await setOpt(await reviewed(wish(CLOSING,'50',L)));await setOpt(await reviewed(wish(OPENING,'50',L)));DR.karim=(await last()).id;
    ok(await inLine('a closing count in line',wish(CLOSING,'5',L),await shift('CLOSE',11))==='OK'&&(o.close=await pos(DR.karim)).state==='HELD'&&await limitOf(DR.karim,'CLOSE')==='5','10 too much: waits for release by the new limit');await release('karim');
    ok(await inLine('an opening count in line',wish(OPENING,'5',L),await shift('OPEN',21))==='OK','counted');DR.karim=(await last()).id;ok((o.open=await pos(DR.karim)).state==='HELD'&&await limitOf(DR.karim,'OPEN')==='5','10 too much: on hold by the new limit');
  }finally{await Promise.all([s1.end(),s2.end(),s3.end()]);}
});

// ======================================================================== another workspace, and the books
await test('POP-09',async(o,ok)=>{
  const q={entity_id:F.EB.E,option_key:CLOSING,mode:'VALUE',value:'3',reason:'Synthetic choice',expected_revision:0};await setOpt(q,'other',B);
  const read=async(X,E,k,biz=null)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT value v, source s FROM pol.option_in_force(${X.T}::uuid,${E}::uuid,${biz}::uuid,${k},clock_timestamp())`)[0];});
  o.b=await read(B,F.EB.E,CLOSING);o.a=await read(A,EA.E,CLOSING);ok(o.b.v==='3'&&o.a.v==='1','each workspace has its own');
  await refused(o,ok,'the bank account of another workspace',()=>F.registerBank('other',B,F.bankReq(F.EB,ACCB)),BANKALONE);await refused(o,ok,'somebody else\'s option',()=>setOpt(wish(CLOSING,'9'),'other',B),AUTH);
  const [z]=o.z=await admin`SELECT (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net, (SELECT count(*)::int FROM pay.cash_shift s WHERE s.difference_limit IS NULL) nolimit, (SELECT count(*)::int FROM pay.cash_shift) n`;ok(z.net==='0'&&z.nolimit===0&&z.n>15,'the books balance; every drawer says which limit it was opened under');
});

notRun('POP-10','Not here: the screens of the options and the list of options (SetBusinessOption and its read are of C10-ENGINE and C10-CONNECT); an amount below which an expense or a payment needs no second person (K-167 (5)): no such option exists.',
  ['a screen of the options','a ruling on a limit for petty cash','Operational Activation']);

await finish('b04_pop_postgres');
