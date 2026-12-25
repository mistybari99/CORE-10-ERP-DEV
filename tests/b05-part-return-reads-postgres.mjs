// The sales reads know a sale of which a part came back (migration 185 PLACEHOLDER; H-20.3, H-21.28), receipt key b05_part_return_reads_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Every number is checked against the ledger, not against the read itself.
//   PR-01  structure: the reads replaced in place, still for the application writer only; the helper is private.
//   PR-02  the counter: only what is left of a bill waits; cash owed back for a part is listed until it went back.
//   PR-03  one sale: how much of each line came back and is left, the returns, and the next cash to give back, step by step until nothing is owed.
//   PR-04  the lists: returned, owed, to give back, RETURNED; one payment given back in two steps is told as two steps.
//   PR-05  the day: everything on its own day, and all of it is the balance of the accounts; what was thrown away is told as waste.
//   PR-06  who reads: the right to take goods back opens the sale and the list of sales, nothing more; an old report of the same moment does not change.
//   PR-07  a request for a part comes back with the sale until it is done; outdated when another part came back since; an approval that does not count; not beside a whole one.
//   PR-08  the reviewer reads the goods by name, with how much was sold; the price only for who votes.
//   PR-09  sales below cost: only what the customer kept; a line that is back is no loss any more.
// Usage: node tests/b05-part-return-reads-postgres.mjs local <unix-socket-dir> <database>
import {harness,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,empty,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05pr',['boss','mina','kash','kash2','nob','other']),database=process.argv[4];
const {admin,P,S,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05pr'),AUTH='42501:authority held';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),whole:await H.routePolicy(o.a,'CancelOrder'),part:await H.routePolicy(o.a,'AcceptReturn'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,POL=worlds.extra.sale.policyVersionId,{sell,tender,refund}=F;
const counter=(who,scope=X.S.scope)=>as(who,tx=>tx`SELECT api.ui_sales_counter(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${X.S.id}::uuid,NULL::text) r`).then(r=>r[0].r);
const report=(who,scope,s,name,{as_of=null,page=0,snapshot=null}={})=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${A.T}::uuid,${scope}::uuid,${X.B.id}::uuid,${s}::uuid,${name},${as_of}::timestamptz,${page}::integer,${snapshot}::text) r`).then(r=>r[0].r);
const below=(as_of=null,snapshot=null)=>as('owner',tx=>tx`SELECT api.ui_below_cost(${S('owner')},${A.T}::uuid,${A.R}::uuid,${X.B.id}::uuid,NULL::uuid,${as_of}::timestamptz,0,${snapshot}::text) r`).then(r=>r[0].r);
const sale=(who,id,scope=X.S.scope)=>as(who,tx=>tx`SELECT api.ui_sale(${S(who)},${A.T}::uuid,${scope}::uuid,${id}::uuid) r`).then(r=>r[0].r);
const quiet=async(ok,label,f)=>{let r;const x=await nw(async()=>{r=await f();});ok(x.out==='OK'&&empty(x.changed),label+' changes nothing ('+x.out+')');return r;};
for(const Y of [worlds.a,worlds.b])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${Y.T}`;});
await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const a of ['CreateSite','CreateLocation'])await A.grant('owner',a);for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);for(const a of ['CancelOrder','AcceptReturn'])await A.grant('mina',a);
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL}),cake=await F.item('boss',A,'Synthetic cake',pcs),bun=await F.item('boss',A,'Synthetic bun',pcs);
for(const i of [cake,bun])await F.profile('boss',A,X.B,i,pcs);await sleep(400);await X.stock(cake,pcs,1000,4000);await X.stock(bun,pcs,1000,9000);await X.publish([[cake,pcs,'10.50'],[bun,pcs,'7']]);await X.set({customer_credit_allowed:true,max_discount_percent:'10'});
const WASTE=await F.account(A,X.E,'1055','EXPENSE');await F.role('boss',A,X.E,'STOCK_WASTE',WASTE,{business_id:X.B.id,effective_from:new Date(Date.now()+300).toISOString()});await sleep(400);
for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund'])await F.grantAt(A,k,a,X.S.scope);for(const a of ['CancelOrder','AcceptReturn'])await F.grantAt(A,'mina',a,X.S.scope);
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),SH2=await F.openShift(A,X.S,'kash2',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const bill=(...ls)=>sell('kash',A,X.order(SH,ls.map(([i,q])=>[i,pcs,String(q)]),{customer_id:RAHIM})).then(r=>r.order_id);
const pay=(order_id,amount)=>tender('kash',A,{cash_shift_id:SH,amount:String(amount),currency:'XTS',order_id}).then(r=>r.result_id);
// as the page builds it: out of the lines the read gives
const some=async(id,ls,reason='Synthetic: some of it')=>{const v=await sale('owner',id,A.R);return {order_id:id,reason,return_lines:ls.map(([n,q,d='RESTOCK'])=>{const l=v.lines.find(x=>x.line_no===n);return {original_line_id:l.id,qty:String(q),uom_id:l.uom_id,condition:d==='RESTOCK'?'GOOD':'DAMAGED',disposition:d};})};};
const part=async(id,...ls)=>F.takePart('mina',A,await some(id,ls)).then(r=>r.return_id);
const give=n=>refund('kash',A,{refund_id:n.return_id,original_tender_id:n.tender_id,amount:n.amount,currency:n.currency,cash_shift_id:n.drawers[0].cash_shift_id});
const own=k=>F.balance(X.a[k],X.S.id).then(Number),near=(a,b)=>Math.abs(a-b)<1e-9;

await test('PR-01',async(o,ok)=>{
  for(const f of ['ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','ui_sale(text,uuid,uuid,uuid)','ui_below_cost(text,uuid,uuid,uuid,uuid,timestamptz,integer,text)']){
    const [z]=await admin`SELECT p.prosecdef d, pg_get_userbyid(p.proowner) w, 'search_path=pg_catalog, pg_temp'=ANY(p.proconfig) c, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd FROM pg_proc p WHERE p.oid=${'api.'+f}::regprocedure`;
    ok(z.d&&z.w==='c10_definer'&&z.c&&z.app&&!z.rd,f+': as before');}
  for(const f of ['api._return_request_stands(uuid,uuid,jsonb)','api._ui_may_finish(text,uuid,text,jsonb)','api._ui_names(uuid,uuid[],boolean)'])ok(F.isPrivate(await F.fn(f)),f+': private');
});

let s1,s2,s3,before;
await test('PR-02',async(o,ok)=>{
  s1=await bill([cake,4]);await pay(s1,30);await pay(s1,12);s2=await bill([cake,2],[bun,1]);s3=await bill([cake,1]);before=[await report('owner',A.R,null,'sales'),await report('owner',A.R,null,'daily_sales')];
  await part(s2,[1,1]);await part(s3,[1,1]);let b=o.b=await quiet(ok,'the counter',()=>counter('kash'));ok(b.unpaid_count===1&&b.unpaid[0].order_id===s2&&b.unpaid[0].net==='28'&&b.unpaid[0].owed==='17.5'&&b.give_back_count===0,'only what is left of a bill waits; one that is all back waits for nothing');
  await part(s1,[1,1]);await part(s1,[1,2]);b=await counter('kash');ok(b.give_back_count===1&&b.give_back[0].order_id===s1&&b.give_back[0].amount==='31.5'&&b.give_back[0].whole===false&&b.give_back[0].customer_label==='Synthetic Rahim','what was paid for goods that came back is to go back');
  const w=await bill([cake,1]);await pay(w,'10.5');await F.takeBack('mina',A,{order_id:w,reason:'Synthetic: all of it'});b=await counter('kash');ok(b.give_back.map(x=>[x.amount,x.whole].join()).join(' ')==='31.5,false 10.5,true','beside a sale taken back whole, oldest first');
});

await test('PR-03',async(o,ok)=>{
  const v=o.v=await quiet(ok,'the sale',()=>sale('kash',s1)),l=v.lines[0];ok(l.returned==='3'&&l.left==='1'&&l.qty==='4'&&l.precision===0&&l.id&&l.uom_id===pcs,'three of four came back');ok(v.returned==='31.5'&&v.net==='42'&&v.owed==='0'&&v.cancellation===null,'the bill stays as it was sold, with what came back beside it');
  ok(v.returns.length===2&&v.returns.map(r=>r.net).join()==='10.5,21'&&v.returns[1].reason==='Synthetic: some of it'&&v.returns[1].lines[0].qty==='2'&&v.returns[1].lines[0].disposition==='RESTOCK'&&v.returns[1].lines[0].item_label==='Synthetic cake','the returns in their order');
  const steps=[];let n=v.refund;ok(n.all==='31.5'&&n.amount==='21'&&n.cash_only_from_own_drawer===true&&n.drawers[0].mine&&n.drawers.length===2,'the newest return first, out of the payment that covers it');
  while(n&&steps.length<9){steps.push(n.amount);await give(n);n=(await sale('kash',s1)).refund;}o.steps=steps;ok(steps.reduce((a,x)=>a+Number(x),0)===31.5&&steps.join()==='21,10.5','each step the page names is taken by the command, until nothing is owed');
  const e=await sale('kash',s1);ok(e.payments.length===4&&e.payments.reduce((a,p)=>a+Number(p.amount),0)===10.5&&new Set(e.payments.map(p=>p.tender_id)).size===4,'each movement of cash once');ok(!(await counter('kash')).give_back.some(x=>x.order_id===s1),'and the counter forgets it');
  const u=await sale('kash',s2);ok(u.refund===null&&u.owed==='17.5'&&u.lines.map(x=>x.left).join()==='1,1','unpaid: nothing to give back');
});

await test('PR-04',async(o,ok)=>{
  const r=o.r=(await quiet(ok,'the sales',()=>report('kash',X.S.scope,X.S.id,'sales'))).rows,of=id=>r.find(x=>x.id===id),show=x=>[x.state,x.net,x.returned,x.owed,x.to_give_back].join();
  ok(show(of(s1))==='PAID,42,31.5,0,0','kept one and paid it');ok(show(of(s2))==='UNPAID,28,10.5,17.5,0','two of three left to pay');ok(show(of(s3))==='RETURNED,10.5,10.5,0,0','all of it back, in parts');
  // one payment that goes back in two steps is two rows, not four
  const s4=await bill([cake,3]);await pay(s4,'31.5');for(let i=0;i<2;i++){await part(s4,[1,1]);await give((await sale('kash',s4)).refund);}const e=o.e=(await sale('kash',s4)).payments,f=(await report('kash',X.S.scope,X.S.id,'customer_payments')).rows.filter(x=>x.order_id===s4);
  ok(e.map(x=>x.amount).join()==='31.5,-10.5,-10.5'&&f.map(x=>x.amount).join()==='-10.5,-10.5,31.5','one payment given back in two steps');
  const d=(await report('kash',X.S.scope,X.S.id,'customer_dues')).rows;ok(d.length===1&&d[0].id===s2&&d[0].owed==='17.5','the dues');
  const p=o.p=(await report('kash',X.S.scope,X.S.id,'customer_payments')).rows,mine=p.filter(x=>x.order_id===s1);ok(mine.length===4&&new Set(mine.map(x=>x.id)).size===4&&p.reduce((n,x)=>n+Number(x.amount),0)===await own('CASH'),'the payments add up to the cash');
});

await test('PR-05',async(o,ok)=>{
  const s=await bill([cake,3],[bun,2]);await pay(s,'45.5');await part(s,[1,1]);await part(s,[2,1,'DISCARD']);
  const day=async()=>(await report('owner',A.R,null,'daily_sales')).rows,sum=(r,k)=>r.reduce((n,x)=>n+Number(x[k]),0);
  const tied=async(r,label)=>{ok(near(sum(r,'gross')-sum(r,'discount')-sum(r,'back_net'),-(await own('SALES_REVENUE'))-(await own('SALES_DISCOUNT'))),label+': sold less what came back is the income');ok(near(sum(r,'cost')-sum(r,'back_cost'),await own('COST_OF_GOODS')),label+': the cost');
    ok(near(sum(r,'received')-sum(r,'given_back'),await own('CASH')),label+': the cash');ok(near(sum(r,'owed')-sum(r,'to_give_back'),await own('CUSTOMER_RECEIVABLE')),label+': owed to us less owed by us');ok(near(sum(r,'back_waste'),await F.balance(WASTE).then(Number)),label+': the waste');};
  const a=o.a=await day(),[n]=await admin`SELECT count(*)::int n FROM com.return_case WHERE tenant_id=${A.T}`;ok(a.length===1&&Number(a[0].back_parts)===n.n&&a[0].back_orders===1&&a[0].back_waste==='9'&&a[0].to_give_back==='28','each thing by its name');await tied(a,'today');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE com.customer_order SET code_prefix=left(code_prefix,-6)||to_char((now() AT TIME ZONE 'Asia/Dhaka')::date-1,'YYMMDD'), order_code='OLD-1' WHERE id=${s}`;});
  const b=o.b=await day();ok(b.length===2&&b[1].orders===1&&b[1].net==='45.5'&&b[1].back_net==='0'&&Number(b[1].back_parts)===0&&b[1].to_give_back==='0','yesterday keeps its sale; what came back is of today');await tied(b,'over both days');
  const m=(await report('boss',X.B.scope,null,'daily_sales')).rows[0];ok(!('cost' in m)&&!('back_cost' in m)&&!('back_waste' in m)&&m.back_net===b[0].back_net,'without the right to the books: no cost and no waste');
});

await test('PR-06',async(o,ok)=>{
  const no=async(label,f)=>{const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),label+': authority held'+(x.out===AUTH?'':' (got '+x.out+')'));};
  await F.grantAt(A,'nob','AcceptReturn',X.S.scope);ok((await sale('nob',s1)).returns.length===2&&(await report('nob',X.S.scope,X.S.id,'sales')).rows.length===6,'who takes goods back finds the sale and reads it');
  await no('the day',()=>report('nob',X.S.scope,X.S.id,'daily_sales'));await no('the counter',()=>counter('nob'));await no('another tenant',()=>sale('other',s1));await no('nobody of the shop',()=>sale('boss',s1));
  for(const [i,k] of ['sales','daily_sales'].entries()){if(k==='daily_sales')continue;const again=await report('owner',A.R,null,k,{as_of:before[i].as_of,snapshot:before[i].snapshot});ok(again.snapshot===before[i].snapshot&&JSON.stringify(again.rows)===JSON.stringify(before[i].rows),'a report of the time before says what it said then');}
});

const ask=(who,action,q)=>as(who,tx=>tx`SELECT * FROM api.request_effect_review(${S(who)},${A.T}::uuid,${A.R}::uuid,${action},${tx.json(q)},${new Date(Date.now()+36e5).toISOString()}::timestamptz,${'pr7-'+Math.random()})`).then(r=>r[0].request_id);
const approve=async id=>{for(const v of ['rev1','rev2'])if((await F.vote(v,A,id)).request_state==='APPROVED')return;throw Error('not approved');};
await test('PR-07',async(o,ok)=>{
  const s=await bill([cake,5]),of=who=>sale(who,s).then(r=>r.return_requests),q=await some(s,[[1,1]]);ok((await quiet(ok,'nothing asked',()=>of('mina'))).length===0,'nothing is asked yet');
  const id=await ask('mina','AcceptReturn',q),[w,...more]=o.w=await quiet(ok,'asked',()=>of('mina'));ok(more.length===0&&w.request_id===id&&w.state==='SUBMITTED'&&w.mine&&!w.can_finish&&!w.outdated&&JSON.stringify(Object.keys(w.return).sort())==='["order_id","reason","return_lines"]'&&w.return.return_lines[0].qty==='1','the question comes back as it was asked');
  ok((await of('kash')).length===0&&(await sale('mina',s2)).return_requests.length===0&&(await sale('mina',s)).requests.length===0,'to who asked or votes, with its own sale, apart from the whole ones');
  await approve(id);ok((await of('mina'))[0].can_finish,'approved: who asked can finish it');
  await part(s,[1,2]);const [d]=await of('mina');ok(d.state==='APPROVED'&&d.outdated&&!d.can_finish,'another part came back since: to be asked again');const x=await nw(()=>F.accept('mina',A,q));ok(x.out.startsWith('C1E01')&&empty(x.changed),'and the command says the same ('+x.out+')');
  const q2=await some(s,[[1,1]],'Synthetic: once more');await approve(await ask('mina','AcceptReturn',q2));const seen=z=>z.find(r=>r.return.reason===q2.reason);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE com.customer_order SET sold_by=${P.rev1} WHERE id=${s}`;});const v=seen(await of('mina'));ok(!v.can_finish&&v.approver_involved&&!v.outdated,'an approver who sold it does not count');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE com.customer_order SET sold_by=${P.kash} WHERE id=${s}`;});ok(seen(await of('mina')).can_finish,'it does when somebody else sold it');
  await F.accept('mina',A,q2);ok(!seen(await of('mina')),'done: nothing is asked any more');
  // the right at the shop is what the command asks for: with the right of the company alone the page promises nothing
  await A.grant('boss','AcceptReturn');await F.grantAt(A,'boss','CommitOrder',X.S.scope);const q3=await some(s,[[1,1]],'Synthetic: another person');await approve(await ask('boss','AcceptReturn',q3));const g=(await of('boss')).find(r=>r.return.reason===q3.reason);ok(g.state==='APPROVED'&&g.mine&&!g.can_finish,'without the right at this shop: approved, but not for this person to finish');
  const ng=await nw(()=>F.accept('boss',A,q3));ok(ng.out===AUTH&&empty(ng.changed),'and the command says the same ('+ng.out+')');
  const t=await bill([cake,2]);await ask('mina','CancelOrder',{order_id:t,reason:'Synthetic: all of it'});ok((await sale('mina',t)).requests.length===1,'the whole was asked');await part(t,[1,1]);ok((await sale('mina',t)).requests.length===0,'after a part came back the whole cannot');
});

await test('PR-08',async(o,ok)=>{
  const q=await some(s2,[[2,1,'DISCARD']],'Synthetic: spoiled'),id=await ask('mina','AcceptReturn',q),subject=who=>as(who,tx=>tx`SELECT api.ui_review_subject(${S(who)},${A.T}::uuid,${A.R}::uuid,${id}::uuid) r`).then(r=>r[0].r),name=r=>r.names.find(x=>x.id===q.return_lines[0].original_line_id);
  const r=o.r=await quiet(ok,'the reviewer',()=>subject('rev1')),v=name(r);ok(r.amount==='7'&&r.action_key==='AcceptReturn'&&r.document.return_lines[0].disposition==='DISCARD'&&r.names.some(x=>x.kind==='SALE'&&x.id===s2),'what is asked');ok(v.kind==='SALE_LINE'&&v.label==='Synthetic bun'&&v.sold==='1'&&v.unit==='PCS'&&v.unit_price==='7'&&v.line_no===2,'the goods by name, and how much was sold');
  const m=name(await subject('mina'));ok(m.label==='Synthetic bun'&&!('unit_price' in m),'who only asked reads no price here');
});

await test('PR-09',async(o,ok)=>{
  const s=await bill([bun,4]),of=r=>r.rows.find(x=>x.order_id===s),a=await below();ok([of(a).qty,of(a).net,of(a).cost,of(a).loss].join()==='4,28,36,8','four buns at 7 that cost 9');
  await part(s,[1,1],[1,1,'DISCARD']);const b=o.b=of(await quiet(ok,'the list',()=>below()));ok([b.qty,b.net,b.cost,b.loss].join()==='2,14,18,4','two were kept');
  await part(s,[1,2]);ok(!of(await below()),'all back: no loss of a sale');const c=await below(a.as_of,a.snapshot);ok(JSON.stringify(c.rows)===JSON.stringify(a.rows),'the list of the time before says what it said then');
});
await finish('b05_part_return_reads_postgres');
