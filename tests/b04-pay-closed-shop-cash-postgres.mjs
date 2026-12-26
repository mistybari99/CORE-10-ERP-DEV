// Card K-193 (4) (lane L2, C10-PURCHASE), migration 212: what a drawer of a shop paid that has closed since comes back into a drawer of another shop of the same business.
// PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. The closed shop itself is in tests/b04-pay-closed-shop-postgres.mjs.
//   PCD-01 structure   PCD-02 the request   PCD-03 the shop is still open   PCD-04 the money comes back   PCD-05 which shop, which drawer   PCD-06 whose right, whose vote
//   PCD-07 asked again   PCD-08 at the same time   PCD-09 below the command   PCD-10 the books at the end   PCD-11 NOT_RUN
// Usage: node tests/b04-pay-closed-shop-cash-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,fmt,one,ROUTE_MEMBERS,purchaseWorld,iso,sha} from './lib-b04.mjs';

const H=await harness('b04pcc',['karim','salma','boss','setter','buyer','shop','head','branch','elder','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const SHIFT='ManageCashShift',EXP='RecordOperatingExpense',BACK='ReverseOperatingExpense',DOC='RegisterExpenseEvidence',HELD='42501:authority held',BAD='23514:expense_reversal_request_invalid [drawer_site_id]',NOSHOP='23514:expense_reversal_drawer_shop';
const worlds=await setup({a:[...ROUTE_MEMBERS,'karim','salma','boss','setter','buyer','shop','head','branch','elder'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{for(const a of [SHIFT,EXP,BACK])await H.routePolicy(o.a,a);}});
const A=worlds.a,B=worlds.b,F=await purchaseWorld(H,A,B),{MAIN,EA,EA2}=F;
const site=()=>F.site(A,'owner',F.BAKERY),SHUT=await site(),SHUT2=await site(),NEXT=await site(),REST=await site(),SWEET=F.SWEET;   // two shops that close, one that takes the money, one that is paused, one of another business
for(const s of [MAIN,SHUT,SHUT2,NEXT,REST,SWEET])for(const p of ['karim','salma','boss','rev1'])for(const a of [SHIFT,'RegisterCashCountEvidence','OpenEvidenceIntent',EXP,DOC])await F.grantAt(A,p,a,s.scope);
for(const s of [MAIN,SHUT,SHUT2,NEXT])for(const p of ['boss','branch'])await F.grantAt(A,p,BACK,s.scope);
for(const p of ['boss','karim','rev1','rev2'])for(const a of [SHIFT,EXP,BACK])await A.grant(p,a);for(const p of ['head','branch','elder'])await A.grant(p,BACK);
await F.grantAt(A,'head',BACK,EA.L);await F.grantAt(A,'elder',BACK,EA2.L);   // head: the right at the legal entity; branch: only at the shops; elder: at another legal entity
await A.grant('boss','ReviewAction');await A.grant('owner','CloseSite');await A.grant('owner','PauseSite');
const refused=async(o,ok,label,f,want)=>{const x=await nw(()=>f()),d=await why(f);o[label]=d;ok(d===want&&empty(writes(x.changed)),label+': '+want+' | '+d);};
let last=0;const at=()=>new Date(last=Math.max(last+1,Date.now()-1)).toISOString();
const act=async(who,action,custodian,counted,s,over={})=>{const r={site_id:s.id,custodian_id:P[custodian],action,actual_at:at(),currency:'XTS',...over,...(counted===undefined?{}:{counted_amount:String(counted)})};return F.shift(who,A,{...r,evidence_id:await F.sheet(who,SHIFT,r,{s})});};
const live=()=>new Date(Date.now()-40).toISOString(),old=new Date(Date.now()-3_600_000);
const REVIEW=await H.seedEvidence(A.T,A.R,old,{key:'pcl-review',body:'{"review":true}'}),RECON=await H.seedEvidence(A.T,A.R,old,{key:'pcl-recon',body:'{"recon":true}'});
const closeSite=async s=>{const [{v}]=await admin`SELECT coalesce(max(seq),0)::int v FROM org.site_lifecycle WHERE site_id=${s.id}`;return as('owner',tx=>tx`SELECT * FROM api.command_close_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${s.id}::uuid,${live()}::timestamptz,'Synthetic lease ended',${REVIEW.artifact}::uuid,${[RECON.artifact]}::uuid[],${v}::integer,${key('close')})`.then(one));};
const siteState=async s=>(await admin`SELECT org.site_state(${A.T}::uuid,${s.id}::uuid,clock_timestamp()) s`)[0].s;
// an expense of a shop, recorded with its voucher and its two approvals
const ACC={},spent=async(paid_from,amount,s,over={})=>{const r={site_id:s.id,expense_account_id:ACC.RENT,amount:String(amount),currency:'XTS',actual_at:at(),paid_from,description:'Synthetic electricity bill',...over},t=JSON.stringify({schema:'c10.expense-voucher.synthetic.r1',label:'SYNTHETIC expense voucher (NOT OPERATIONAL)',request:r});
  const i=await as('boss',tx=>tx`SELECT * FROM api.open_evidence_intent(${S('boss')},${A.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'EXPENSE',intent_key:'ex-'+uuid().slice(0,12),target_key:'operating_expense',version_key:'k139-r1',target_digest:sha(t),expires_at:iso(3_600_000)})}::jsonb,${key('intent')})`.then(one));
  const v=await as('boss',tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('boss')},${A.T}::uuid,${tx.json({scope_id:s.scope,kind:'EXPENSE_VOUCHER',subject_kind:'EXPENSE_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha(t),captured_at:iso(-1000),source_description:'SYNTHETIC expense voucher (NOT OPERATIONAL)',content_base64:Buffer.from(t).toString('base64')})}::jsonb,${key('art')})`.then(one));
  const q={...r,evidence_id:v.artifact_id},p=(await admin`SELECT api._operating_expense_plan(${A.T}::uuid,api._operating_expense_request(${admin.json(q)}::jsonb)) p`)[0].p;await F.approve(A,'boss',EXP,{amount:p.amount,currency:p.currency,digest:p.effect_digest});
  return F.projection(await as('boss',tx=>tx`SELECT * FROM api.record_operating_expense(${S('boss')},${A.T}::uuid,${tx.json(q)},${key('ex')})`.then(one)));};
const of=(e,over={})=>({expense_voucher_id:e.expense_voucher_id,reason:'Synthetic: typed twice',...over});
const agreed=async(who,q)=>{const p=(await admin`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${admin.json(q)}::jsonb)) p`)[0].p;await F.approve(A,who,BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest});return q;};
const back=(who,q,ik=key('bk'),T=A)=>as(who,tx=>tx`SELECT * FROM api.reverse_operating_expense(${S(who)},${T.T}::uuid,${tx.json(q)},${ik})`.then(one));
const pause=s=>as('owner',tx=>tx`SELECT * FROM api.command_pause_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${s.id}::uuid,'Synthetic pause',${live()}::timestamptz,${REVIEW.artifact}::uuid,${key('pause')})`);
const pos=id=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._cash_shift_position(${A.T}::uuid,${id}::uuid) r`)[0].r;});

// ======================================================================== structure
await test('PCD-01',async(o,ok)=>{
  o.fn=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid IN ('api._expense_reversal_request(jsonb)'::regprocedure,'api._expense_reversal_plan(uuid,jsonb)'::regprocedure,'fin.check_expense_reversal()'::regprocedure)`;
  ok(o.fn.length===3&&o.fn.every(f=>!f.def&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.reader&&!f.pub),'the three private parts stay private');
  const [t]=await admin`SELECT count(*)::int n FROM pg_trigger t WHERE t.tgfoid='fin.check_expense_reversal()'::regprocedure AND t.tgenabled='O'`;ok(t.n===1,'the check stands in one trigger');
});
await H.normalMode();await F.open();
{const acc=(code,kind)=>F.account(A.T,EA.E,code,kind);Object.assign(ACC,{RENT:await acc('5100','EXPENSE'),OWN:await acc('2300','LIABILITY'),CASH:await acc('1010','ASSET'),CASH2:await acc('1011','ASSET'),OS:await acc('6900','EXPENSE')});}
for(const [r,a] of [['OWNER_SUSPENSE',ACC.OWN],['CASH_ON_HAND',ACC.CASH],['CASH_OVER_SHORT',ACC.OS]])await F.role('setter',A,EA,r,a);
const E={};
for(const [who,s,names] of [['karim',SHUT,['a','b','c','d','e','f','g','h','i']],['salma',SHUT2,['z']]]){let sum=0;await act(who,'OPEN',who,1000,s);for(const n of names){const amount=10+sum%7;sum+=amount;E[n]=await spent('CASH',amount,s,{custodian_id:P[who]});E[n].n=amount;}
  if(s===SHUT){E.own=await spent('OWNER',40,s);E.bill=await spent('PAYABLE',41,s,{party_id:F.TRADER});E.sum=sum;}await act('boss','CLOSE',who,1000-sum,s);}
const D={};for(const [who,s] of [['karim',NEXT],['salma',NEXT],['karim',SWEET],['karim',REST]])D[who+s.id]=(await act(who,'OPEN',who,200,s)).result_id;
const to=(e,who='karim',s=NEXT,over={})=>of(e,{custodian_id:P[who],drawer_site_id:s.id,...over});

// ======================================================================== the request
await test('PCD-02',async(o,ok)=>{
  const req=async v=>(await admin`SELECT api._expense_reversal_request(${admin.json({...of(E.a,{custodian_id:P.karim}),...v})}::jsonb) q`)[0].q;
  for(const [k,v] of [['no uuid','shop'],['a number',5],['an object',{}],['empty','']]){o[k]=await why(()=>req({drawer_site_id:v}));ok(o[k].startsWith('23514:expense_reversal_request_invalid')&&o[k].includes('drawer_site_id'),k+' | '+o[k]);}
  const none=await req({}),nul=await req({drawer_site_id:null}),up=await req({drawer_site_id:NEXT.id.toUpperCase()});
  ok(!('drawer_site_id' in none)&&JSON.stringify(none)===JSON.stringify(nul),'not named and empty are one: the request of before');ok(up.drawer_site_id===NEXT.id,'one spelling');
});

// ======================================================================== the shop is still open
await test('PCD-03',async(o,ok)=>{
  await refused(o,ok,'another shop, while this one is open',()=>back('boss',to(E.a)),BAD);await refused(o,ok,'this shop, named',()=>back('boss',to(E.a,'karim',SHUT)),BAD);
  await act('karim','OPEN','karim',1000-E.sum,SHUT);const r=await F.projection(await back('boss',await agreed('boss',of(E.i,{custodian_id:P.karim}))));ok(r.site_id===SHUT.id&&!('drawer_site_id' in r),'its own drawer, as before');await act('boss','CLOSE','karim',1000-E.sum+E.i.n,SHUT);
  await pause(SHUT);await refused(o,ok,'a paused shop is not a closed one',()=>back('boss',to(E.a)),BAD);
  for(const s of [SHUT,SHUT2]){o['close '+s.id.slice(0,4)]=await why(()=>closeSite(s));ok(await siteState(s)==='CLOSED','(closed)');}
});

// ======================================================================== the money comes back into a drawer of another shop
await test('PCD-04',async(o,ok)=>{
  const id=D['karim'+NEXT.id],was=await pos(id),rent=Number(await F.balance(ACC.RENT)),cash=Number(await F.balance(ACC.CASH)),q=await agreed('head',to(E.b)),kept={},x=await nw(async()=>{kept.r=await back('head',q);}),r=await F.projection(kept.r);
  o.changed=writes(x.changed);ok(x.out==='OK'&&JSON.stringify(Object.entries(o.changed).sort())===JSON.stringify(Object.entries({'aud.audit_record':1,'fin.expense_reversal':1,'fin.journal':1,'fin.journal_line':2,'ops.command_receipt':1,'ops.occurrence':1,'pay.tender':1,'pol.effect_enforcement':1}).sort()),'exactly what a taking back writes | '+x.out+' '+JSON.stringify(o.changed));
  ok(r.site_id===SHUT.id&&r.drawer_site_id===NEXT.id&&r.cash_shift_id===id&&r.custodian_id===P.karim,'the receipt names both shops, the drawer and the cashier');
  const now=await pos(id);o.count=[was.expected_amount??was.expected,now.expected_amount??now.expected];ok(Number(o.count[1])-Number(o.count[0])===E.b.n,'the drawer has to hold that much more | '+o.count);
  ok(rent-Number(await F.balance(ACC.RENT))===E.b.n&&Number(await F.balance(ACC.CASH))-cash===E.b.n,'the cost is gone, the cash account has it');
  o.lines=await admin`SELECT l.account_id a, l.site_id s, trim_scale(l.debit_base-l.credit_base)::text v FROM fin.journal_line l WHERE l.journal_id=${r.journal_id}`;
  ok(o.lines.length===2&&o.lines.every(l=>l.s===SHUT.id)&&o.lines.find(l=>l.a===ACC.RENT).v===String(-E.b.n)&&o.lines.find(l=>l.a===ACC.CASH).v===String(E.b.n),'the linked opposite of its own journal, at the closed shop');
  const c=await why(()=>act('boss','CLOSE','karim',200+E.b.n,NEXT));ok(c==='OK','the drawer closes with that money in it | '+c);const [ev]=await admin`SELECT trim_scale(expected_amount)::text e, trim_scale(counted_amount)::text c FROM pay.cash_shift_event WHERE shift_id=${id} AND kind='CLOSE'`;ok(ev.e===ev.c&&ev.e===String(200+E.b.n),'nothing is missing and nothing is over');
  D['karim'+NEXT.id]=(await act('karim','OPEN','karim',200+E.b.n,NEXT)).result_id;await refused(o,ok,'twice',()=>back('head',q),'23505:expense_reversal_already');
});

// ======================================================================== which shop, which drawer
await test('PCD-05',async(o,ok)=>{
  await refused(o,ok,'no shop named',()=>back('head',of(E.c,{custodian_id:P.karim})),'23503:expense_reversal_no_shift');await refused(o,ok,'the closed shop itself',()=>back('head',to(E.c,'karim',SHUT)),BAD);
  await refused(o,ok,'a shop of another business, same legal entity, same cash account',()=>back('head',to(E.c,'karim',SWEET)),NOSHOP);await refused(o,ok,'another shop that has closed',()=>back('head',to(E.c,'karim',SHUT2)),NOSHOP);
  await refused(o,ok,'no such shop',()=>back('head',to(E.c,'karim',{id:uuid()})),NOSHOP);await refused(o,ok,'a shop of another tenant',()=>back('head',to(E.c,'karim',F.SB)),NOSHOP);
  await pause(REST);await refused(o,ok,'a paused shop',()=>back('head',to(E.c,'karim',REST)),NOSHOP);
  await refused(o,ok,'nobody runs a drawer there',()=>back('head',to(E.c,'karim',MAIN)),'23503:expense_reversal_no_shift');await refused(o,ok,'a person without a drawer there',()=>back('head',to(E.c,'boss')),'23503:expense_reversal_no_shift');
  await refused(o,ok,'what the owner paid needs no drawer',()=>back('head',of(E.own,{drawer_site_id:NEXT.id})),BAD);await refused(o,ok,'nor what is still owed',()=>back('head',of(E.bill,{drawer_site_id:NEXT.id})),BAD);
  await act('boss','HOLD','salma',undefined,NEXT,{});await refused(o,ok,'a drawer that is held',()=>back('head',to(E.c,'salma')),'23514:expense_reversal_shift_state [HELD]');
  const under=async sql=>{let e;try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;e=await why(()=>tx.savepoint(t=>t`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${t.json(to(E.c))}::jsonb))`));throw new Error('undo');});}catch(x){if(x.message!=='undo')throw x;}return e;};
  o.account=await under(`UPDATE pay.cash_shift SET cash_ledger_account_id='${ACC.CASH2}' WHERE id='${D['karim'+NEXT.id]}'`);ok(o.account==='23514:expense_reversal_cash_account','a drawer on another cash account | '+o.account);
  o.business=await under(`UPDATE org.business SET state='PAUSED' WHERE id='${F.BAKERY.id}'`);ok(o.business===NOSHOP,'a paused business | '+o.business);ok(await under('SELECT 1')==='OK','(without that it is accepted)');
});

// ======================================================================== whose right, whose vote
await test('PCD-06',async(o,ok)=>{
  await refused(o,ok,'the right at the shop that gets the money, not at the legal entity',()=>back('branch',to(E.c)),HELD);await refused(o,ok,'the right at another legal entity',()=>back('elder',to(E.c)),HELD);
  o.tenant=await why(()=>back('other',to(E.c),key('bk'),B));ok(o.tenant===HELD,'from another tenant: as if it did not exist | '+o.tenant);
  await refused(o,ok,'no approval',()=>back('head',to(E.c)),'C1E01:enforcement_held:APPROVAL_INVALID');
  // the approval says which shop: agreed for the drawer in one shop, asked for the drawer in another
  await act('karim','OPEN','karim',50,MAIN);await agreed('head',to(E.c));await refused(o,ok,'approved for another shop',()=>back('head',to(E.c,'karim',MAIN)),'C1E01:enforcement_held:APPROVAL_INVALID');await act('boss','CLOSE','karim',50,MAIN);
  // the cashier who gets the money approves: that vote does not count
  const vote=async(q,by)=>{const p=(await admin`SELECT api._expense_reversal_plan(${A.T}::uuid,api._expense_reversal_request(${admin.json(q)}::jsonb)) p`)[0].p;await F.approve(A,'head',BACK,{amount:p.amount,currency:p.currency,digest:p.effect_digest},by);return q;};
  await act('rev1','OPEN','rev1',0,NEXT);const q=await vote(to(E.d,'rev1'),['rev1','rev2']);await refused(o,ok,'approved by the cashier who gets the money',()=>back('head',q),'23514:expense_reversal_same_person [approval]');await act('boss','CLOSE','rev1',0,NEXT);
});

// ======================================================================== asked again
await test('PCD-07',async(o,ok)=>{
  const q=await agreed('head',to(E.e)),k=key('again'),r=await back('head',q,k),x=await nw(()=>back('head',q,k)),y=await back('head',q,k);ok(x.out==='OK'&&empty(writes(x.changed))&&y.replayed&&y.result_id===r.result_id,'the same key: the stored answer, nothing written | '+x.out);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.business SET state='PAUSED' WHERE id=${F.BAKERY.id}`;});const late=await why(async()=>{const z=await back('head',q,k);if(z.result_id!==r.result_id)throw new Error('another answer');});
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.business SET state='ACTIVE' WHERE id=${F.BAKERY.id}`;});ok(late==='OK','asked again after the business was paused: the same answer | '+late);
  await refused(o,ok,'the same key, another shop',()=>back('head',to(E.e,'karim',MAIN),k),'23505:idempotency_key_reused_with_different_payload');
});

// ======================================================================== at the same time
await test('PCD-08',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)})))),q=await agreed('head',to(E.f)),r=await settle([back('head',q),back('head',q)]);o.twice=r.map(x=>x.e??'OK').sort().join();ok(o.twice==='23505:expense_reversal_already,OK','one expense under two keys: once | '+o.twice);
  // the shop that gets the money closes its drawer at that moment: either the money is in the count or it is refused
  const id=D['karim'+NEXT.id],p=await pos(id),have=Number(p.expected_amount??p.expected),q2=await agreed('head',to(E.g)),two=await settle([back('head',q2),act('boss','CLOSE','karim',have,NEXT)]);o.race=two.map(x=>x.e??'OK').join();
  const [ev]=await admin`SELECT trim_scale(expected_amount)::text e FROM pay.cash_shift_event WHERE shift_id=${id} AND kind='CLOSE'`,[t]=await admin`SELECT count(*)::int n FROM pay.tender t JOIN fin.expense_reversal v ON v.tender_id=t.id WHERE v.expense_voucher_id=${E.g.expense_voucher_id}`;
  ok(ev?Number(ev.e)===have+t.n*E.g.n:t.n===1,'no money slips behind the count | '+o.race+' '+(ev?.e??'not closed')+' '+t.n);
});

// ======================================================================== below the command: the table refuses what does not agree
await test('PCD-09',async(o,ok)=>{
  const [{r,shift}]=await admin`SELECT to_jsonb(v) r, t.cash_shift_id shift FROM fin.expense_reversal v JOIN pay.tender t ON t.id=v.tender_id WHERE v.expense_voucher_id=${E.b.expense_voucher_id}`;
  const put=async sql=>why(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.expense_reversal WHERE id=${r.id}`;if(sql)await tx.unsafe(sql);await tx`SET LOCAL session_replication_role=origin`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;
    await tx`INSERT INTO fin.expense_reversal SELECT * FROM jsonb_populate_record(NULL::fin.expense_reversal, ${tx.json(r)}::jsonb)`;throw new Error('accepted, rolled back');}));
  const is=(k,x,want)=>{o[k]=x;ok(x.includes(want),k+': '+want+' | '+x);},NO='23514:expense_reversal_tender_mismatch';
  is('as it was written',await put(''),'accepted, rolled back');is('a drawer of another business',await put(`UPDATE pay.cash_shift SET site_id='${SWEET.id}' WHERE id='${shift}'`),NO);
  is('the shop of the expense is only paused',await put(`DELETE FROM org.site_lifecycle WHERE site_id='${SHUT.id}' AND kind='CLOSE'`),NO);is('the shop of the expense is open',await put(`DELETE FROM org.site_lifecycle WHERE site_id='${SHUT.id}'`),NO);
  is('a paused shop',await put(`UPDATE pay.cash_shift SET site_id='${REST.id}' WHERE id='${shift}'`),NO);is('a paused business',await put(`UPDATE org.business SET state='PAUSED' WHERE id='${F.BAKERY.id}'`),NO);is('another cash account',await put(`UPDATE pay.cash_shift SET cash_ledger_account_id='${ACC.CASH2}' WHERE id='${shift}'`),NO);
});

// ======================================================================== the books at the end
await test('PCD-10',async(o,ok)=>{
  const [z]=o.end=await admin`SELECT (SELECT trim_scale(sum(debit_base-credit_base))::text FROM fin.journal_line) net,
      (SELECT trim_scale(sum(v.amount))::text FROM fin.expense_voucher v WHERE NOT EXISTS (SELECT FROM fin.expense_reversal r WHERE r.expense_voucher_id=v.id)) stands,
      (SELECT count(*)::int FROM fin.expense_reversal r JOIN fin.expense_voucher v ON v.id=r.expense_voucher_id JOIN pay.tender t ON t.id=r.tender_id JOIN pay.cash_shift s ON s.id=t.cash_shift_id WHERE s.site_id<>v.site_id) moved`;
  ok(z.net==='0'&&await F.balance(ACC.RENT)===z.stands,'all books balance; the expense account holds exactly the vouchers that stand | '+z.stands);ok(z.moved>=3,'(expenses that came back in another shop | '+z.moved+')');
});
notRun('PCD-11','Not built in r1: the ledger\'s cash by shop (the cash line stays with the closed shop; a journal between shops needs a ruling); a drawer of another business or on another cash account; money of a closed shop that somebody still holds outside any drawer; a list of a closed shop\'s expenses for whoever has only the right at the legal entity (K-193 (5), with the page).',
  ['a screen card of C10-CONNECT','a card for moving the cash account (K-164 (6))','Operational Activation']);

await finish('b04_pcd_postgres');
