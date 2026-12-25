// The sales reads know a sale that was taken back (migration 181 PLACEHOLDER; H-20.3, H-21.28), receipt key b05_return_reads_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Every number is checked against the ledger, not against the read itself.
//   RR-01  structure: three reads replaced in place, still for the application writer only; the helper is private.
//   RR-02  the counter: a sale taken back waits for no money; the cash that is still to go back is listed until it went back.
//   RR-03  one sale: the cancellation, each payment still to be given back and the drawers; after the refund both movements of cash, each at its own time.
//   RR-04  the lists: CANCELLED, owing nothing; the dues without it; the payments with the cash that went back.
//   RR-05  the day: everything on its own day, and all of it is the balance of the accounts; the cost only for who may see it.
//   RR-06  who reads: the right to take back or to give back opens the sale and nothing more; an old report of the same moment does not change.
//   RR-07  the drawers: a sale taken back does not wait at the drawer.
//   RR-08  a return that was asked for comes back with the sale, whole, until it is done; who can finish it, and an approval that does not count.
//   RR-09  the reviewer reads the sale by its number; the amount only for who votes.
// Usage: node tests/b05-return-reads-postgres.mjs local <unix-socket-dir> <database>
import {harness,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,empty,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05rr',['boss','mina','kash','kash2','giver','nob','other']),database=process.argv[4];
const {admin,P,S,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05rr'),AUTH='42501:authority held';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','giver','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),back:await H.routePolicy(o.a,'CancelOrder'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,POL=worlds.extra.sale.policyVersionId,{sell,tender,refund,takeBack}=F;
const counter=(who,scope=X.S.scope)=>as(who,tx=>tx`SELECT api.ui_sales_counter(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${X.S.id}::uuid,NULL::text) r`).then(r=>r[0].r);
const report=(who,scope,s,name,{as_of=null,page=0,snapshot=null}={})=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${s}::uuid,${name},${as_of}::timestamptz,${page}::integer,${snapshot}::text) r`).then(r=>r[0].r);
const sale=(who,scope,id)=>as(who,tx=>tx`SELECT api.ui_sale(${S(who)},${A.T}::uuid,${scope}::uuid,${id}::uuid) r`).then(r=>r[0].r);
const quiet=async(ok,label,f)=>{let r;const x=await nw(async()=>{r=await f();});ok(x.out==='OK'&&empty(x.changed),label+' changes nothing ('+x.out+')');return r;};
for(const Y of [worlds.a,worlds.b])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${Y.T}`;});
await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const a of ['CreateSite','CreateLocation'])await A.grant('owner',a);for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);await A.grant('mina','CancelOrder');
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL}),cake=await F.item('boss',A,'Synthetic cake',pcs);
await F.profile('boss',A,X.B,cake,pcs);await sleep(400);await X.stock(cake,pcs,1000,4000);await X.publish([[cake,pcs,'10.50']]);await X.set({customer_credit_allowed:true,max_discount_percent:'10'});
for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund'])await F.grantAt(A,k,a,X.S.scope);await F.grantAt(A,'mina','CancelOrder',X.S.scope);await F.grantAt(A,'giver','RecordVerifiedRefund',X.S.scope);await F.grantAt(A,'kash','ManageCashShift',X.S.scope);
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),SH2=await F.openShift(A,X.S,'kash2',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const bill=(qty,over={},line=[])=>sell('kash',A,X.order(SH,[[cake,pcs,String(qty),...line]],{customer_id:RAHIM,...over})).then(r=>r.order_id);
const pay=(order_id,amount)=>tender('kash',A,{cash_shift_id:SH,amount:String(amount),currency:'XTS',order_id}).then(r=>r.result_id);
const undo=order_id=>takeBack('mina',A,{order_id,reason:'Synthetic: brought back'}).then(r=>r.cancellation_id);
const give=(refund_id,original_tender_id,amount)=>refund('kash',A,{refund_id,original_tender_id,amount:String(amount),currency:'XTS',cash_shift_id:SH});
const own=k=>F.balance(X.a[k],X.S.id).then(Number),near=(a,b)=>Math.abs(a-b)<1e-9;

await test('RR-01',async(o,ok)=>{
  for(const f of ['ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','ui_sale(text,uuid,uuid,uuid)']){
    const [z]=await admin`SELECT p.prosecdef d, pg_get_userbyid(p.proowner) w, 'search_path=pg_catalog, pg_temp'=ANY(p.proconfig) c, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd FROM pg_proc p WHERE p.oid=${'api.'+f}::regprocedure`;
    ok(z.d&&z.w==='c10_definer'&&z.c&&z.app&&!z.rd,f+': as before');}
  ok(F.isPrivate(await F.fn('api._sales_drawers(uuid,uuid,uuid)')),'the drawers helper is private');
});

let s1,t1,t2,c1,s2,before;
await test('RR-02',async(o,ok)=>{
  s1=await bill(4,{},['10']);t1=await pay(s1,15);t2=await pay(s1,25);s2=await bill(2);const s3=await bill(1);
  const a=await counter('kash');ok(a.unpaid.map(x=>x.order_id).sort().join()===[s2,s3].sort().join()&&a.give_back_count===0&&a.give_back.length===0,'two sales wait, nothing goes back');before=await report('owner',A.R,null,'sales');
  await undo(s3);c1=await undo(s1);const b=o.b=await quiet(ok,'the counter',()=>counter('kash'));
  ok(b.unpaid.map(x=>x.order_id).join()===s2&&b.unpaid_count===1,'the one taken back waits for no money');ok(b.give_back_count===1&&b.give_back[0].order_id===s1&&b.give_back[0].amount==='40'&&b.give_back[0].customer_label==='Synthetic Rahim'&&b.give_back[0].currency==='XTS','what was paid is to go back; the unpaid one owes nobody');
  await give(c1,t1,15);const c=(await counter('kash')).give_back;ok(c.length===1&&c[0].amount==='25','the rest of it');
});

await test('RR-03',async(o,ok)=>{
  const r=o.r=await quiet(ok,'the sale',()=>sale('kash',X.S.scope,s1)),z=r.cancellation;ok(r.owed==='0'&&r.net==='40'&&z.id===c1&&z.reason==='Synthetic: brought back'&&z.paid==='40'&&z.cash_only_from_own_drawer===true,'the cancellation');
  ok(z.give_back.length===1&&z.give_back[0].tender_id===t2&&z.give_back[0].amount==='25','the payment still to go back');ok(z.drawers.length===2&&z.drawers[0].cash_shift_id===SH&&z.drawers[0].mine&&!z.drawers[1].mine,'the drawers, my own first');
  ok(r.payments.map(p=>p.amount).join()==='15,25,-15','what came and what went back, in their order');const [t]=await admin`SELECT id, actual_at FROM pay.tender WHERE direction='OUTFLOW'`;ok(r.payments[2].tender_id===t.id&&new Date(r.payments[2].paid_at).getTime()===t.actual_at.getTime(),'the refund with its own time');
  await give(c1,t2,25);const e=await sale('kash',X.S.scope,s1);ok(e.cancellation.give_back.length===0&&e.payments.length===4&&(await counter('kash')).give_back_count===0,'nothing is left to give');ok((await sale('kash',X.S.scope,s2)).cancellation===null,'a sale that stands has none');
});

await test('RR-04',async(o,ok)=>{
  const s=o.s=(await quiet(ok,'the sales',()=>report('kash',X.S.scope,X.S.id,'sales'))).rows,a=s.find(x=>x.id===s1);ok(s.length===3&&a.state==='CANCELLED'&&a.owed==='0'&&a.to_give_back==='0'&&a.cancelled_at&&a.net==='40','CANCELLED, with its amount');
  const w=s.find(x=>x.id===s2);ok(w.state==='UNPAID'&&w.owed==='21'&&!w.cancelled_at&&w.to_give_back==='0','the other as before');
  const d=(await report('kash',X.S.scope,X.S.id,'customer_dues')).rows;ok(d.length===1&&d[0].id===s2&&Number(d[0].owed)===await own('CUSTOMER_RECEIVABLE'),'the dues are the balance of the account');
  const p=o.p=(await report('kash',X.S.scope,X.S.id,'customer_payments')).rows;ok(p.map(x=>x.amount).sort().join()==='-15,-25,15,25'&&p.reduce((n,x)=>n+Number(x.amount),0)===await own('CASH'),'the payments add up to the cash');
});

await test('RR-05',async(o,ok)=>{
  const s4=await bill(3),t4=await pay(s4,'31.5');await undo(s4);   // paid, taken back, and its cash is still here
  const day=async()=>(await report('owner',A.R,null,'daily_sales')).rows,sum=(r,k)=>r.reduce((n,x)=>n+Number(x[k]),0);
  const tied=async(r,label)=>{ok(near(sum(r,'gross')-sum(r,'discount')-sum(r,'back_net'),-(await own('SALES_REVENUE'))-(await own('SALES_DISCOUNT'))),label+': sold less taken back is the income');ok(near(sum(r,'cost')-sum(r,'back_cost'),await own('COST_OF_GOODS')),label+': the cost');
    ok(near(sum(r,'received')-sum(r,'given_back'),await own('CASH')),label+': the cash');ok(near(sum(r,'owed')-sum(r,'to_give_back'),await own('CUSTOMER_RECEIVABLE')),label+': owed to us less owed by us');};
  const a=o.a=await day();ok(a.length===1&&a[0].orders===4&&a[0].back_orders===3&&a[0].to_give_back==='31.5'&&a[0].given_back==='40'&&a[0].received==='71.5'&&a[0].back_net==='82','one day, each thing by its name');await tied(a,'today');
  // the sale of s1 and its money, moved to yesterday inside this throwaway database: that day keeps them, and what was taken back stays today
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE com.customer_order SET code_prefix=left(code_prefix,-6)||to_char((now() AT TIME ZONE 'Asia/Dhaka')::date-1,'YYMMDD'), order_code='OLD-1' WHERE id=${s1}`;await tx`UPDATE pay.tender SET actual_at=actual_at-interval '1 day' WHERE id IN (${t1},${t2})`;});
  const b=o.b=await day();ok(b.length===2&&b[1].orders===1&&b[1].net==='40'&&b[1].received==='40'&&b[1].back_orders===0&&b[1].given_back==='0'&&b[1].owed==='0','yesterday stays as it was');ok(b[0].orders===3&&b[0].back_orders===3&&b[0].given_back==='40'&&b[0].received==='31.5','what was taken back and given back is of today');await tied(b,'over both days');
  const m=(await report('boss',X.B.scope,null,'daily_sales')).rows[0];ok(!('cost' in m)&&!('back_cost' in m)&&m.back_net===b[0].back_net,'without the right to the books: no cost');o.t4=t4;
});

await test('RR-06',async(o,ok)=>{
  const no=async(label,f)=>{const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),label+': authority held'+(x.out===AUTH?'':' (got '+x.out+')'));};
  for(const k of ['mina','giver']){const r=await sale(k,X.S.scope,s1);ok(r.cancellation?.id===c1,k+' reads the sale');ok((await report(k,X.S.scope,X.S.id,'sales')).rows.length===4,k+' finds it in the list');await no(k+', the day',()=>report(k,X.S.scope,X.S.id,'daily_sales'));}
  ok((await counter('giver')).give_back_count===1,'who gives back sees what is to go back');await no('who takes back, the counter',()=>counter('mina'));await no('nobody',()=>sale('nob',X.S.scope,s1));await no('another tenant',()=>sale('other',X.S.scope,s1));
  const again=await report('owner',A.R,null,'sales',{as_of:before.as_of,snapshot:before.snapshot});ok(again.snapshot===before.snapshot&&again.rows.every(x=>x.state!=='CANCELLED'),'a report of the time before says what it said then');
});

await test('RR-07',async(o,ok)=>{
  const [d]=(await as('kash',tx=>tx`SELECT api.ui_cash_drawers(${S('kash')},${A.T}::uuid,${X.S.scope}::uuid,${X.B.id}::uuid,${X.S.id}::uuid) r`))[0].r.drawers;const [n]=await admin`SELECT count(*)::int n FROM com.customer_order WHERE cash_shift_id=${SH} AND NOT on_credit AND id=${s2}`;
  o.n=[d.unpaid_sales,n.n];ok(d.mine&&d.unpaid_sales===n.n,'only the sale that stands waits');
});
// asked as the page asks (K-156): the document stays with the request
const ask=(who,q,sc=A.R)=>as(who,tx=>tx`SELECT * FROM api.request_effect_review(${S(who)},${A.T}::uuid,${sc}::uuid,'CancelOrder',${tx.json(q)},${new Date(Date.now()+36e5).toISOString()}::timestamptz,${'rr8-'+Math.random()})`).then(r=>r[0].request_id);
const approve=async id=>{for(const v of ['rev1','rev2'])if((await F.vote(v,A,id)).request_state==='APPROVED')return;throw Error('not approved');};
const s8=await bill(1),q8={order_id:s8,reason:'Synthetic: wrong cake'};
await test('RR-08',async(o,ok)=>{
  const of=(who,id=s8)=>sale(who,X.S.scope,id).then(r=>r.requests);
  ok((await quiet(ok,'nothing asked',()=>of('mina'))).length===0,'nothing is asked yet');
  const id=await ask('mina',q8),[w,...more]=o.w=await quiet(ok,'asked',()=>of('mina'));
  ok(more.length===0&&w.request_id===id&&w.state==='SUBMITTED'&&w.mine&&!w.can_finish&&!w.approver_involved&&Object.keys(w.return).length===2&&w.return.order_id===s8&&w.return.reason===q8.reason,'the question comes back as it was asked');
  ok((await of('mina',s2)).length===0,'with its own sale only');ok((await of('kash')).length===0,'who neither asked nor votes is told nothing of it');
  ok((await sale('kash',X.S.scope,s1)).requests.length===0,'a sale taken back has none');
  await approve(id);const [d]=await of('mina');ok(d.state==='APPROVED'&&d.can_finish&&!d.approver_involved,'approved: who asked can finish it');
  // the same approval, had one of the approvers sold the goods: the command refuses it, and the page knows before
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE com.customer_order SET sold_by=${P.rev1} WHERE id=${s8}`;});
  const [v]=await of('mina');ok(v.state==='APPROVED'&&!v.can_finish&&v.approver_involved,'an approver who sold it does not count');const no=await nw(()=>F.cancel('mina',A,q8));ok(no.out==='23514:cancel_order_same_person'&&empty(no.changed),'and the command says the same ('+no.out+')');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE com.customer_order SET sold_by=${P.kash} WHERE id=${s8}`;});
  ok(F.isPrivate(await F.fn('api._ui_may_finish(text,uuid,text,jsonb)')),'the helper is private');
  // the right at the shop is what the command asks for: with the right of the company alone the page promises nothing
  await A.grant('giver','CancelOrder');const g8={order_id:s2,reason:'Synthetic: another person'};await approve(await ask('giver',g8));
  const [g]=(await of('giver',s2));ok(g.state==='APPROVED'&&g.mine&&!g.can_finish,'without the right at this shop: approved, but not for this person to finish');
  const ng=await nw(()=>F.cancel('giver',A,g8));ok(ng.out===AUTH&&empty(ng.changed),'and the command says the same ('+ng.out+')');
  await F.cancel('mina',A,q8);const z=await sale('mina',X.S.scope,s8);ok(z.requests.length===0&&z.cancellation.reason===q8.reason,'done: nothing is asked any more');
});
await test('RR-09',async(o,ok)=>{
  const id=await ask('mina',{order_id:s2,reason:'Synthetic: never fetched'}),subject=who=>as(who,tx=>tx`SELECT api.ui_review_subject(${S(who)},${A.T}::uuid,${A.R}::uuid,${id}::uuid) r`).then(r=>r[0].r);
  const [t]=await admin`SELECT order_code, sold_at FROM com.customer_order WHERE id=${s2}`,name=r=>r.names.find(x=>x.id===s2);
  const v=o.v=name(await quiet(ok,'the reviewer',()=>subject('rev1')));ok(v.kind==='SALE'&&v.label===t.order_code&&v.site_label&&v.customer_label==='Synthetic Rahim'&&v.amount==='21'&&v.currency==='XTS'&&new Date(v.sold_at).getTime()===t.sold_at.getTime(),'the sale by its number, day, shop and customer');
  const m=name(await subject('mina'));ok(m.label===t.order_code&&!('amount' in m),'who only asked reads no amount here');
});
await finish('b05_return_reads_postgres');
