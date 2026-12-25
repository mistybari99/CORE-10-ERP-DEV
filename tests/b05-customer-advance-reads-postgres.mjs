// The sales reads know a customer's advance (migration 191 PLACEHOLDER; H-20.3, H-21.2a, H-21.28), receipt key b05_customer_advance_reads_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Every number is checked against the ledger, not against the read itself.
//   CR-01  structure: the reads replaced in place, still for the application writer only; the helper is private.
//   CR-02  the counter: whose money lies here and how much is left; an open bill names its open item, so the page can use the advance; the choice and the missing account.
//   CR-03  who reads the counter, and only this shop's.
//   CR-04  one sale: a payment out of an advance says so and stands at the moment it was used.
//   CR-05  the payments: each row says what it is, and all but FROM_ADVANCE add up to the cash.
//   CR-06  the day: the cash of every day by its name, and all of it is the balance of the accounts; an advance is used on another day than it came.
//   CR-07  asked to give it back: the question comes back with the advance; outdated, an approval that does not count, done.
//   CR-08  the reviewer reads whose money it is, where and when; the amount only for who votes.
//   CR-09  an old report of the same moment does not change; a new advance changes the fingerprint of a new one.
// Usage: node tests/b05-customer-advance-reads-postgres.mjs local <unix-socket-dir> <database>
import {harness,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05cr',['boss','mina','kash','kash2','rina','nob','other']),database=process.argv[4];
const {admin,P,S,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05cr'),AUTH='42501:authority held';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','rina','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),
  use:await H.routePolicy(o.a,'AllocateOpenItem'),back:await H.routePolicy(o.a,'CancelOrder'),part:await H.routePolicy(o.a,'AcceptReturn'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,POL=worlds.extra.sale.policyVersionId,{sell,tender,refund,useAdvance}=F;
const counter=(who='kash',scope=X.S.scope,site=X.S.id)=>as(who,tx=>tx`SELECT api.ui_sales_counter(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${site}::uuid,NULL::text) r`).then(r=>r[0].r);
const report=(who,scope,s,name,{as_of=null,snapshot=null}={})=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${s}::uuid,${name},${as_of}::timestamptz,0,${snapshot}::text) r`).then(r=>r[0].r);
const sale=(who,id,scope=X.S.scope)=>as(who,tx=>tx`SELECT api.ui_sale(${S(who)},${A.T}::uuid,${scope}::uuid,${id}::uuid) r`).then(r=>r[0].r);
const quiet=async(ok,label,f)=>{let r;const x=await nw(async()=>{r=await f();});ok(x.out==='OK'&&empty(x.changed),label+' changes nothing ('+x.out+')');return r;};
for(const Y of [worlds.a,worlds.b])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${Y.T}`;});
await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const a of ['CreateSite','CreateLocation'])await A.grant('owner',a);for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);for(const a of ['CancelOrder','AcceptReturn'])await A.grant('mina',a);
for(const k of ['kash','kash2'])await A.grant(k,'RecordVerifiedRefund');
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL}),cake=await F.item('boss',A,'Synthetic cake',pcs);
await F.profile('boss',A,X.B,cake,pcs);await sleep(400);await X.stock(cake,pcs,1000,1000);await X.publish([[cake,pcs,'10.50']]);await X.set({customer_credit_allowed:true});
for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund','AllocateOpenItem'])await F.grantAt(A,k,a,X.S.scope);for(const a of ['CancelOrder','AcceptReturn'])await F.grantAt(A,'mina',a,X.S.scope);
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),person=name=>F.party('boss',A,[{role_key:'customer'}],'Synthetic '+name),RAHIM=await person('Rahim'),SALMA=await person('Salma');
const bill=(qty,customer_id=RAHIM)=>sell('kash',A,X.order(SH,[[cake,pcs,String(qty)]],{customer_id})).then(r=>r.order_id);
const pay=(amount,over)=>tender('kash',A,{cash_shift_id:SH,amount:String(amount),currency:'XTS',...over}).then(r=>r.result_id);
const leave=(amount,party_id=RAHIM)=>pay(amount,{party_id,advance_amount:String(amount)});
// as the page builds it: out of what the counter gives
const least=(a,b)=>Number(a)<Number(b)?a:b;
const use=async(order,t,who='kash')=>{const b=await counter(who),u=b.unpaid.find(x=>x.order_id===order),v=b.advances.find(x=>x.tender_id===t);return useAdvance(who,A,{open_item_id:u.open_item_id,tender_id:t,amount:least(u.owed,v.left),currency:u.currency});};
const own=k=>F.balance(X.a[k],X.S.id).then(Number),near=(a,b)=>Math.abs(a-b)<1e-9,sum=(r,k)=>r.reduce((n,x)=>n+Number(x[k]),0);
const move=(sql)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await sql(tx);});

await test('CR-01',async(o,ok)=>{
  for(const f of ['ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','ui_sale(text,uuid,uuid,uuid)']){
    const [z]=await admin`SELECT p.prosecdef d, pg_get_userbyid(p.proowner) w, 'search_path=pg_catalog, pg_temp'=ANY(p.proconfig) c, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd FROM pg_proc p WHERE p.oid=${'api.'+f}::regprocedure`;
    ok(z.d&&z.w==='c10_definer'&&z.c&&z.app&&!z.rd,f+': as before');}
  for(const f of ['api._customer_advances(uuid,uuid,uuid)','api._ui_names(uuid,uuid[],boolean)'])ok(F.isPrivate(await F.fn(f)),f+': private');
});

let T1,T2,s1,s2;
await test('CR-02',async(o,ok)=>{
  let b=await quiet(ok,'the counter',()=>counter());ok(b.settings.customer_advance_allowed===true&&b.advance_missing.join()==='ACCOUNT_ROLE_UNASSIGNED:CUSTOMER_ADVANCE'&&b.missing.length===0&&b.advances.length===0,'the account is not chosen: told apart, sales go on');
  await X.set({customer_advance_allowed:false});b=await counter();ok(b.settings.customer_advance_allowed===false&&b.advance_missing.length===0,'where the business takes no advance nothing is missing');await X.set({customer_advance_allowed:true});
  X.a.CUSTOMER_ADVANCE=await F.account(A,X.E,'1025','LIABILITY');await F.role('boss',A,X.E,'CUSTOMER_ADVANCE',X.a.CUSTOMER_ADVANCE,{business_id:X.B.id,effective_from:iso(300)});await sleep(350);ok((await counter()).advance_missing.length===0,'chosen');
  T1=await leave(100);s1=await bill(4);T2=await pay(30,{order_id:await bill(2,SALMA),advance_amount:'9'});b=o.b=await quiet(ok,'with two advances',()=>counter());
  const show=x=>[x.tender_id,x.customer_label,x.amount,x.left,x.currency,x.requests.length].join();ok(b.advances_count===2&&b.advances.map(show).join(' ')===[[T1,'Synthetic Rahim','100','100','XTS',0].join(),[T2,'Synthetic Salma','9','9','XTS',0].join()].join(' '),'whose money, oldest first; of 30 only what the sale did not take');
  const w=await bill(1,X.walkIn),z=(await counter()).unpaid;ok(z.find(x=>x.order_id===w).named===false&&z.find(x=>x.order_id===s1).named===true,'nothing can be kept for who has no name');await pay('10.5',{order_id:w});
  ok(b.unpaid.length===1&&b.unpaid[0].order_id===s1&&b.advances[0].customer_id===b.unpaid[0].customer_id,'the bill and the advance of one customer meet by the customer');
  await use(s1,T1);b=await counter();ok(b.unpaid.length===0&&b.advances[0].left==='58'&&b.advances[0].amount==='100','what the page sends is what the command takes');s2=await bill(6);await use(s2,T1);b=await counter();
  ok(b.advances_count===1&&b.advances[0].tender_id===T2&&b.unpaid[0].owed==='5','used up: it is gone; 5 is still owed');
});

await test('CR-03',async(o,ok)=>{
  const no=async(label,f)=>{const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),label+': authority held'+(x.out===AUTH?'':' (got '+x.out+')'));};
  await no('no grant',()=>counter('nob'));await F.grantAt(A,'nob','AllocateOpenItem',X.S.scope);ok((await counter('nob')).advances.length===1,'who may use an advance at a shop reads its counter');await no('but not one sale',()=>sale('nob',s1));await no('nor the day',()=>report('nob',X.S.scope,X.S.id,'daily_sales'));
  const O=await F.site(A,'owner',X.B,'Second shop'),l2=await F.location(A,'owner',O);for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,'rina',a,O.scope);await X.stock(cake,pcs,50,50,{location_id:l2});X.O=O;
  const sh=await F.openShift(A,O,'rina',X.a.CASH);O.shift=sh;X.T3=await tender('rina',A,{cash_shift_id:sh,amount:'6',currency:'XTS',party_id:SALMA,advance_amount:'6'}).then(r=>r.result_id);
  ok((await counter()).advances.map(x=>x.tender_id).join()===T2,'the money of the other shop is not here');ok((await counter('rina',O.scope,O.id)).advances.map(x=>[x.tender_id,x.left].join()).join()===X.T3+',6','it is there');await no('another shop',()=>counter('nob',X.S.scope,O.id));await no('another tenant',()=>counter('other'));
});

await test('CR-04',async(o,ok)=>{
  await move(tx=>tx`UPDATE pay.tender SET actual_at=actual_at-interval '2 days' WHERE id=${T1}`);await pay(5,{order_id:s2});
  const v=o.v=await quiet(ok,'the sale',()=>sale('kash',s2)),[a,b]=v.payments,[z]=await admin`SELECT x.created_at t FROM fin.open_item_allocation x JOIN com.customer_order c ON c.open_item_id=x.open_item_id WHERE c.id=${s2} AND x.tender_id=${T1}`;
  ok(v.payments.length===2&&a.amount==='58'&&a.from_advance===true&&new Date(a.paid_at)-z.t===0&&b.amount==='5'&&b.from_advance===false,'58 out of the advance, when it was used, not two days ago when it came; then 5 in cash');
  await F.takeBack('mina',A,{order_id:s1,reason:'Synthetic: brought back'});const c=(await sale('kash',s1)).cancellation.give_back;ok(c.length===1&&c[0].from_advance===true&&c[0].amount==='42'&&c[0].tender_id===T1,'taken back: it goes back in cash');
  await refund('kash',A,{refund_id:(await sale('kash',s1)).cancellation.id,original_tender_id:T1,amount:'42',currency:'XTS',cash_shift_id:SH});const e=(await sale('kash',s1)).payments;ok(e.map(x=>[x.amount,x.from_advance].join()).join(' ')==='42,true -42,false','and that is cash');
});

await test('CR-05',async(o,ok)=>{
  const r=o.r=(await quiet(ok,'the payments',()=>report('kash',X.S.scope,X.S.id,'customer_payments'))).rows,of=k=>r.filter(x=>x.kind===k).map(x=>x.amount).sort((a,b)=>a-b).join();
  ok(of('ADVANCE')==='9,100'&&of('BILL')==='5,10.5,21'&&of('FROM_ADVANCE')==='42,58'&&of('GIVEN_BACK')==='-42'&&of('ADVANCE_BACK')==='','each by its name');
  const adv=r.find(x=>x.kind==='ADVANCE'&&x.amount==='100');ok(adv.order_id===null&&adv.order_code===null&&adv.customer_label==='Synthetic Rahim'&&adv.tender_id===T1&&adv.site_label==='Synthetic shop','an advance is for no sale, but has a customer and a shop');
  ok(new Set(r.map(x=>x.id)).size===r.length&&near(sum(r.filter(x=>x.kind!=='FROM_ADVANCE'),'amount'),await own('CASH')),'all but what moved no cash is the cash');
  ok((await report('owner',A.R,null,'customer_payments')).rows.length===r.length+1,'the Owner reads both shops');
});

const day=async()=>(await report('owner',X.S.scope,X.S.id,'daily_sales')).rows;
const tied=async(r,label,ok)=>{ok(near(sum(r,'received')+sum(r,'advance_in')-sum(r,'given_back')-sum(r,'advance_back'),await own('CASH')),label+': the cash');ok(near(sum(r,'owed')-sum(r,'to_give_back'),await own('CUSTOMER_RECEIVABLE')),label+': what is owed');
  ok(near(sum(r,'advance_in')-sum(r,'advance_back')-sum(r,'from_advance'),-(await own('CUSTOMER_ADVANCE'))),label+': the customers\' money');};
await test('CR-06',async(o,ok)=>{
  const r=o.r=await quiet(ok,'the days',day);await tied(r,'both days',ok);ok(r.length===2&&r[1].advance_in==='100'&&Number(r[1].orders)===0&&r[1].net==='0'&&r[1].received==='0','two days ago: money came, nothing was sold');
  ok(r[0].received==='36.5'&&r[0].advance_in==='9'&&r[0].from_advance==='100'&&r[0].given_back==='42'&&r[0].advance_back==='0','today: 36.5 for sales, 9 kept, 100 of old money used, 42 given back');
  ok((await report('owner',A.R,null,'daily_sales')).rows.find(x=>x.site_id===X.O.id).advance_in==='6','the other shop has its own row');
});

const ask=(who,q)=>as(who,tx=>tx`SELECT * FROM api.request_effect_review(${S(who)},${A.T}::uuid,${A.R}::uuid,'RecordVerifiedRefund',${tx.json(q)},${iso(36e5)}::timestamptz,${'cr7-'+Math.random()})`).then(r=>r[0].request_id);
const approve=async id=>{for(const v of ['rev1','rev2'])if((await F.vote(v,A,id)).request_state==='APPROVED')return;throw Error('not approved');};
const back=a=>({refund_id:a.id,original_tender_id:a.tender_id,amount:a.left,currency:a.currency,cash_shift_id:SH});let R1;
await test('CR-07',async(o,ok)=>{
  const of=async(t,who='kash')=>(await counter(who)).advances.find(x=>x.tender_id===t),t=await leave(40,SALMA),a=await of(t),q=back(a),id=await ask('kash',q);
  const [w,...more]=o.w=(await quiet(ok,'asked',()=>of(t))).requests;ok(more.length===0&&w.request_id===id&&w.state==='SUBMITTED'&&w.mine&&!w.can_finish&&!w.outdated&&!w.approver_involved&&w.refund.refund_id===a.id&&w.refund.original_tender_id===t&&w.refund.amount==='40'&&!('cash_shift_id' in w.refund),'the question comes back as it was asked; the drawer is chosen when it is given');
  ok((await of(T2)).requests.length===0&&(await of(t,'nob')).requests.length===0,'with its own advance only, to who asked or votes');await approve(id);ok((await of(t)).requests[0].can_finish,'approved: who asked can finish it');
  await use(await bill(1,SALMA),t);const [d]=(await of(t)).requests;ok(d.state==='APPROVED'&&d.outdated&&!d.can_finish,'used in between: to be asked again');const x=await nw(()=>refund('kash',A,q));ok(x.out.startsWith('23514:cash_refund_amount_mismatch')&&empty(x.changed),'and the command says the same ('+x.out+')');
  const q2=back(await of(t));R1=await ask('kash',q2);await approve(R1);const seen=async()=>(await of(t)).requests.find(r=>r.request_id===R1);ok((await seen()).can_finish,'asked again for what is left');
  const [{actor_id}]=await admin`SELECT actor_id FROM pay.tender WHERE id=${t}`;await move(tx=>tx`UPDATE pay.tender SET actor_id=${P.rev1} WHERE id=${t}`);const v=await seen();ok(!v.can_finish&&v.approver_involved&&!v.outdated,'an approver who took the money does not count');
  const y=await nw(()=>refund('kash',A,q2));ok(y.out!=='OK'&&empty(y.changed),'and the command says the same ('+y.out+')');await move(tx=>tx`UPDATE pay.tender SET actor_id=${actor_id} WHERE id=${t}`);
  await refund('kash',A,{...(await seen()).refund,cash_shift_id:SH});ok(!(await of(t)),'given: it is gone from the counter');const r=await day();ok(r[0].advance_back==='29.5','and the day tells it by its name');await tied(r,'after it',ok);
  const p=(await report('kash',X.S.scope,X.S.id,'customer_payments')).rows;ok(p.filter(z=>z.kind==='ADVANCE_BACK').map(z=>z.amount).join()==='-29.5'&&near(sum(p.filter(z=>z.kind!=='FROM_ADVANCE'),'amount'),await own('CASH')),'the payments too');
});

await test('CR-08',async(o,ok)=>{
  const a=(await counter()).advances.find(x=>x.tender_id===T2),id=await ask('kash',back(a)),subject=who=>as(who,tx=>tx`SELECT api.ui_review_subject(${S(who)},${A.T}::uuid,${A.R}::uuid,${id}::uuid) r`).then(r=>r[0].r),name=(r,k)=>r.names.find(x=>x.id===k);
  const r=o.r=await quiet(ok,'the reviewer',()=>subject('rev1')),v=name(r,a.id),t=name(r,T2);ok(r.action_key==='RecordVerifiedRefund'&&r.amount==='9','what is asked');ok(r.names.filter(x=>x.id===a.id).length===1&&v.kind==='CUSTOMER_ADVANCE'&&v.label==='Synthetic Salma'&&v.site_label==='Synthetic shop'&&v.amount==='9'&&!!v.taken_at&&!('supplier_label' in v),'whose money, where, when');
  ok(t.kind==='PAYMENT'&&t.label===null&&t.customer_label==='Synthetic Salma','the cash that brought it');const m=await subject('kash');ok(name(m,a.id).label==='Synthetic Salma'&&!('amount' in name(m,a.id)),'who only asked reads no amount here');
});

// K-186 (1): the advance may go back all the same, but who gives it and who approves it are told what the customer still owes this shop
await test('CR-10',async(o,ok)=>{
  const of=async(t,who='kash')=>(await counter(who)).advances.find(x=>x.tender_id===t),t=await leave(12,SALMA),a=await of(t),was=Number(a.owes),s=await bill(4,SALMA);await pay(2,{order_id:s});
  o.owes=(await of(t)).owes;ok(Number(o.owes)===was+40&&(await counter()).advances.filter(x=>x.customer_id!==SALMA).every(x=>x.owes==='0'),'40 of this sale more than before, and nothing of it beside another customer');
  await sell('rina',A,X.order(X.O.shift,[[cake,pcs,'3']],{customer_id:SALMA}));ok((await of(t)).owes===o.owes,'what is owed to the other shop is not told here (H-21.2a)');
  ok((await counter('rina',X.O.scope,X.O.id)).advances.find(x=>x.tender_id===X.T3).owes==='31.5','and the other shop reads its own alone');
  const id=await ask('kash',back(a)),subject=who=>as(who,tx=>tx`SELECT api.ui_review_subject(${S(who)},${A.T}::uuid,${A.R}::uuid,${id}::uuid) r`).then(r=>r[0].r.names.find(x=>x.id===a.id));
  ok((await subject('rev1')).owes===o.owes,'who approves reads the same');ok(!('owes' in await subject('kash')),'who only asked reads no amount here');await approve(id);
  await tender('kash',A,{cash_shift_id:SH,order_id:s,amount:'40',currency:'XTS'});ok(Number((await of(t)).owes)===was,'paid: nothing of it is left');await refund('kash',A,{...back(a)});ok(!(await of(t)),'and what was approved still goes back');
});
await test('CR-09',async(o,ok)=>{
  for(const k of ['customer_payments','daily_sales']){const a=await report('owner',A.R,null,k);await leave(3,SALMA);
    const again=await report('owner',A.R,null,k,{as_of:a.as_of,snapshot:a.snapshot});ok(JSON.stringify(again.rows)===JSON.stringify(a.rows)&&again.snapshot===a.snapshot,k+': the report of the time before says what it said then');
    const x=await nw(async()=>report('owner',A.R,null,k,{as_of:(await report('owner',A.R,null,k)).as_of,snapshot:a.snapshot}));ok(x.out.startsWith('55000:HELD: REPORT_CHANGED'),k+': a new advance is a new report');}
  // an advance that was being written while page one was read, and stands before its moment: the next page is of another report
  const r1=await report('owner',X.S.scope,X.S.id,'customer_payments'),late=await leave(3),again=()=>report('owner',X.S.scope,X.S.id,'customer_payments',{as_of:r1.as_of,snapshot:r1.snapshot});ok((await again()).rows.length===r1.rows.length,'what came later is not in it');
  await move(tx=>tx`UPDATE fin.open_item i SET created_at=${r1.as_of}::timestamptz-interval '1 second' FROM pay.tender t JOIN fin.journal j ON j.occurrence_id=t.occurrence_id JOIN fin.journal_line l ON l.journal_id=j.id WHERE t.id=${late} AND i.journal_line_id=l.id`);
  o.late=(await nw(again)).out;ok(o.late.startsWith('55000:HELD: REPORT_CHANGED'),'begun again ('+o.late+')');
});
await finish('b05_customer_advance_reads_postgres');
