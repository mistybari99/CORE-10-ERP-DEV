// The day of one shop on one page (migration 229; H-21.39 (2), H-16.21 (3), H-20.3, H-21.2a, H-21.28), receipt key b05_shop_day_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Sales, returns, advances, drawers, hand-overs and the difference of a count
// are made by their own writers. Written straight into the tables, and named as such: the cash of a running cost, of a supplier and of a cost taken back, a stock count,
// the namespace of a stock movement whose command belongs to another lane, the name of the valuation method, and rows moved to another day.
//   SD-01  structure: one definer read for the application writer only; it writes nothing.
//   SD-02  who reads it: the Owner, and who keeps the books at exactly this site; not who only sets the sales choices or keeps a drawer.
//   SD-03  a day without a drawer; a running drawer says neither what is in it nor what should be.
//   SD-04  the sales are the rows of daily_sales, and the cash of the customers is the same number from the drawers; when it is not, the page says so.
//   SD-05  every other cash by its reason, also a supplier's payment taken back; from one drawer to another nothing leaves the shop.
//   SD-06  stock: what each item began with, how it moved and what is left, which is what stock_on_hand says.
//   SD-07  the day is settled when every drawer is closed and every difference is in the books, the one of the opening too.
//   SD-08  what is still open, and how much of it is from earlier days.
//   SD-09  a day begins and ends at the business's own midnight; a drawer kept over midnight stands on both days.
//   SD-10  another shop's day is not in it.
//   SD-11  every row policy asks for the live marker once (259), and the tables a day reads show the same rows as before; the calls do not grow with the rows.
//   SD-12  the next sale of a drawer works out what is owed only for a bill that got less than its price (260), and still finds each unpaid one.
//   SD-13  goods on the way between two shops (251): who has to take them in, who still waits for it, and what never arrived, until it is settled.
// Usage: node tests/b05-shop-day-postgres.mjs local <unix-socket-dir> <database>
import {harness,ROUTE_MEMBERS,uuid} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,empty,iso,sha,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05sd',['boss','mina','kash','kash2','rina','book','nob','other']),database=process.argv[4];
const {admin,P,S,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05sd'),AUTH='42501:authority held';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','kash2','rina','book','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),
  use:await H.routePolicy(o.a,'AllocateOpenItem'),back:await H.routePolicy(o.a,'CancelOrder'),part:await H.routePolicy(o.a,'AcceptReturn'),out:await H.routePolicy(o.a,'RecordVerifiedRefund'),shift:await H.routePolicy(o.a,'ManageCashShift')})});
const A=worlds.a,POL=worlds.extra.sale.policyVersionId,{sell,tender,refund}=F;
for(const Y of [worlds.a,worlds.b])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${Y.T}`;});
await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const a of ['CreateSite','CreateLocation'])await A.grant('owner',a);for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);for(const a of ['CancelOrder','AcceptReturn'])await A.grant('mina',a);
for(const k of ['kash','kash2'])await A.grant(k,'RecordVerifiedRefund');
// it is about noon in this business whenever the suite runs, so no step falls over its midnight
const off=12-new Date().getUTCHours(),ZONE='Etc/GMT'+(off>0?'-'+off:off<0?'+'+-off:'');
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL,tz:ZONE}),cake=await F.item('boss',A,'Synthetic cake',pcs),bun=await F.item('boss',A,'Synthetic bun',pcs);
for(const i of [cake,bun])await F.profile('boss',A,X.B,i,pcs);await sleep(400);
const move=sql=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;return sql(tx);});
const m0=await X.stock(cake,pcs,1000,2000);await X.stock(bun,pcs,40,40);await X.publish([[cake,pcs,'10.50'],[bun,pcs,'5']]);await X.set({customer_credit_allowed:true,customer_advance_allowed:true});
X.a.CUSTOMER_ADVANCE=await F.account(A,X.E,'1025','LIABILITY');X.a.OVER_SHORT=await F.account(A,X.E,'1060','EXPENSE');await F.role('boss',A,X.E,'CUSTOMER_ADVANCE',X.a.CUSTOMER_ADVANCE,{business_id:X.B.id,effective_from:iso(300)});await sleep(400);
for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund','AllocateOpenItem'])await F.grantAt(A,k,a,X.S.scope);for(const a of ['CancelOrder','AcceptReturn'])await F.grantAt(A,'mina',a,X.S.scope);
// PostJournal is on hold (074); it is promoted inside this throwaway database only
const [pj]=await admin`SELECT handler h, handler_migration m, state s FROM iam.grantable_action WHERE action_key='PostJournal'`;if(pj.s==='HELD')await admin`SELECT iam._promote_grantable_action('PostJournal',${pj.h},${pj.m},'999')`;
await F.grantAt(A,'book','PostJournal',X.S.scope);
const shopDay=(who='owner',{T=A.T,scope=X.S.scope,business=X.B.id,site=X.S.id,day=null}={})=>as(who,tx=>tx`SELECT api.ui_shop_day(${S(who)},${T}::uuid,${scope}::uuid,${business}::uuid,${site}::uuid,${day}::date) r`).then(r=>r[0].r);
const daily=(site=X.S.id)=>as('owner',tx=>tx`SELECT api.ui_sales_report(${S('owner')},${A.T}::uuid,${A.R}::uuid,${X.B.id}::uuid,${site}::uuid,'daily_sales',NULL::timestamptz,0,NULL::text) r`).then(r=>r[0].r.rows);
const quiet=async(ok,label,f)=>{let r;const x=await nw(async()=>{r=await f();});ok(x.out==='OK'&&empty(x.changed),label+' changes nothing ('+x.out+')');return r;};
const at=(r,k)=>r.cash.find(x=>x.kind===k)?.amount,wait=(r,k)=>r.open.find(x=>x.kind===k),good=(r,i)=>r.stock.find(x=>x.item_id===i),went=(r,i,k)=>good(r,i).moves.find(x=>x.kind===k)?.qty,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ago=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')-n*864e5).toISOString().slice(0,10);
const bill=(shift,ls,over={},who='kash')=>sell(who,A,X.order(shift,ls.map(([i,q])=>[i,pcs,String(q)]),over)).then(r=>r.order_id);
const pay=(shift,amount,over,who='kash')=>tender(who,A,{cash_shift_id:shift,amount:String(amount),currency:'XTS',...over}).then(r=>r.result_id);
let SH,SH2,DAY;const GONE=uuid();

await test('SD-01',async(o,ok)=>{
  const [z]=o.z=await admin`SELECT p.prosecdef d, pg_get_userbyid(p.proowner) w, p.proconfig::text c, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd,
    EXISTS(SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid='api.ui_shop_day(text,uuid,uuid,uuid,uuid,date)'::regprocedure`;
  ok(z.d&&z.w==='c10_definer'&&z.c.includes('search_path=pg_catalog, pg_temp')&&z.app&&!z.rd&&!z.pub,'a definer read, for the application writer only');
  const r=await quiet(ok,'a catalog probe',()=>shopDay('owner',{business:null,site:null}));ok(r.complete===false&&Object.keys(r).sort().join()==='as_of,complete','names no shop: it reads nothing');
});

await test('SD-02',async(o,ok)=>{
  const no=async(label,f,want=AUTH)=>{const x=await nw(f);ok(x.out===want&&empty(x.changed),label+': '+want+(x.out===want?'':' (got '+x.out+')'));};
  const r=await quiet(ok,'the Owner',()=>shopDay());DAY=r.day;ok(r.complete&&r.site_label==='Synthetic shop'&&r.currency==='XTS'&&r.day===r.today&&!r.over,'the Owner reads it, today when no day is named');
  ok(same((await shopDay('owner',{scope:A.R})).stock,r.stock)&&same((await shopDay('owner',{scope:X.B.scope})).stock,r.stock),'from the workspace and from the business too');ok((await shopDay('book')).complete,'who keeps the books of this site');
  await no('no grant',()=>shopDay('nob'));await F.grantAt(A,'nob','SetSalesSettings',X.S.scope);await F.grantAt(A,'nob','ManageCashShift',X.S.scope);await no('the sales choices and a drawer are not the books',()=>shopDay('nob'));
  await F.grantAt(A,'nob','PostJournal',X.B.scope);await no('the books of the business, not of the site: a grant is not handed down (R-08)',()=>shopDay('nob',{scope:X.B.scope}));
  await no('no site',()=>shopDay('owner',{site:null}));await no('no business',()=>shopDay('owner',{business:null}));await no('this site under the name of another business',()=>shopDay('owner',{scope:A.R,business:uuid()}));await no('a site that is not there',()=>shopDay('owner',{site:uuid()}));await no('another tenant',()=>shopDay('other'));await no('a scope of another tenant',()=>shopDay('other',{T:worlds.b.T}));
  for(const d of [ago(DAY,-1),'infinity','-infinity','1999-12-31'])await no('the day '+d,()=>shopDay('owner',{day:d}),'22023:invalid shop day request');
});

await test('SD-03',async(o,ok)=>{
  let r=await quiet(ok,'an empty day',()=>shopDay());ok(r.state==='NO_DRAWER'&&!r.drawers.length&&!r.sales.length&&!r.cash.length&&r.cash_net==='0'&&r.cash_agrees&&!r.open.length,'nothing happened: no drawer, no sale, no cash');
  SH=await F.openShift(A,X.S,'kash',X.a.CASH,'100');r=o.r=await shopDay();ok(r.state==='OPEN'&&wait(r,'DRAWER_RUNNING').count===1&&wait(r,'DRAWER_RUNNING').earlier===0,'a running drawer holds the day');
  ok(Object.keys(r.drawers[0]).sort().join()==='cash_shift_id,counted_at,currency,custodian_id,mine,opened_at,state'&&r.drawers[0].custodian_id===P.kash&&r.drawers[0].mine===false&&r.drawers[0].counted_at===null,'it says whose it is, and no amount');
});

let s1,s2,s3,RAHIM;
await test('SD-04',async(o,ok)=>{
  RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');s1=await bill(SH,[[cake,4],[bun,2]]);await pay(SH,52,{order_id:s1});s2=await bill(SH,[[cake,2]]);await pay(SH,21,{order_id:s2});await pay(SH,60,{party_id:RAHIM,advance_amount:'60'});s3=await bill(SH,[[cake,3]],{customer_id:RAHIM});
  await F.takeBack('mina',A,{order_id:s2,reason:'Synthetic: brought back'});
  const r=o.r=await quiet(ok,'a day with sales',()=>shopDay()),[d]=await daily(),{id,day,business_id,site_id,site_label,entity_label,...rest}=d;
  ok(day===DAY&&r.sales.length===1&&same(Object.entries(r.sales[0]).sort(),Object.entries(rest).sort()),'the row of daily_sales, number by number');ok(r.sales[0].orders===3&&r.sales[0].net==='104.5'&&r.sales[0].received==='73'&&r.sales[0].back_net==='21'&&r.sales[0].to_give_back==='21','three sales, one taken back');
  ok(at(r,'CUSTOMERS_IN')==='133'&&at(r,'CUSTOMERS_BACK')===undefined&&r.cash_net==='133'&&r.cash_agrees===true,'133 came from customers, the same from both sides');
  const [{z}]=await admin`SELECT z.id z FROM com.order_cancellation z WHERE z.order_id=${s2}`,[{t}]=await admin`SELECT x.tender_id t FROM fin.open_item_allocation x JOIN com.customer_order c ON c.open_item_id=x.open_item_id WHERE c.id=${s2}`;
  const waiting=wait(r,'MONEY_TO_GIVE_BACK');ok(waiting.count===1&&waiting.amount==='21','21 is still to be given back');await refund('kash',A,{refund_id:z,original_tender_id:t,amount:'21',currency:'XTS',cash_shift_id:SH});
  const b=await shopDay();ok(at(b,'CUSTOMERS_BACK')==='-21'&&b.cash.find(x=>x.kind==='CUSTOMERS_BACK').count===1&&b.cash_net==='112'&&b.cash_agrees&&!wait(b,'MONEY_TO_GIVE_BACK'),'given back: 112 stays');
  const [k]=await admin`SELECT id, amount FROM pay.tender WHERE cash_shift_id=${SH} ORDER BY created_at LIMIT 1`;await move(tx=>tx`UPDATE pay.tender SET direction='OUTFLOW', refund_of_advance_id=${uuid()}, approver_id=${P.rev1} WHERE id=${k.id}`);
  ok((await shopDay()).cash_agrees===false,'cash that the sales do not know: the two sides do not agree, and the page says so');await move(tx=>tx`UPDATE pay.tender SET direction='INFLOW', refund_of_advance_id=NULL, approver_id=NULL WHERE id=${k.id}`);ok((await shopDay()).cash_agrees,'put back');
});

const paper=async(shift,amount,over)=>{const id=uuid(),oc=await F.occurrence(A,'synthetic.direct');await move(tx=>tx`INSERT INTO pay.tender ${tx({id,tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),occurrence_id:oc,tender_slot:'t1',kind:'MANUAL_CASH',amount:String(amount),currency:'XTS',
  cash_shift_id:shift,actual_at:new Date(),actor_id:P.kash,approver_id:P.rev1,basis_digest:'0'.repeat(64),direction:'OUTFLOW',...over})}`);return id;};
const hand=async(from,to,amount)=>(await admin`SELECT api._record_cash_handover(${A.T}::uuid,${await F.occurrence(A,'pay.cash_custody')}::uuid,${P.kash}::uuid,${admin.json({from_custodian_id:from,to_custodian_id:to,amount:String(amount),currency:'XTS',actual_at:iso(-1),
  evidence_ids:[(await H.seedEvidence(A.T,A.R,A.vf,{key:'hand-'+uuid().slice(0,8),body:JSON.stringify({synthetic_handover:uuid()})})).artifact]})}::jsonb) r`)[0].r;
await test('SD-05',async(o,ok)=>{
  await paper(SH,7,{expense_account_id:X.a.OVER_SHORT,evidence_id:uuid()});await paper(SH,20,{party_id:RAHIM,evidence_id:uuid()});await paper(SH,2,{direction:'INFLOW',expense_reversal_id:uuid()});
  await hand(P.kash,X.L,50);await hand(X.L,P.kash,5);SH2=await F.openShift(A,X.S,'kash2',X.a.CASH,'0');await hand(P.kash,P.kash2,10);
  const r=o.r=await shopDay();ok(at(r,'RUNNING_COST')==='-7'&&at(r,'SUPPLIERS')==='-20'&&at(r,'COST_BACK')==='2'&&at(r,'TO_SAFE')==='-50'&&at(r,'FROM_SAFE')==='5','each by its reason');
  ok(r.cash.length===7&&r.cash_net==='42','from one drawer to the other is no cash of the shop: 112-7-20+2-50+5 = 42');ok(r.cash_agrees,'and none of it touches the customers\' cash');
  const p=[await F.position(A,SH),await F.position(A,SH2)];ok(Number(p[0].expected)+Number(p[1].expected)===100+Number(r.cash_net),'what the two drawers should hold is what they opened with and the cash of the day');
  // a payment to a supplier that is taken back (C-329): it came in, and no customer brought it
  const sb=await paper(SH,3,{direction:'INFLOW',supplier_reversal_id:uuid()}),z=o.back=await shopDay();
  ok(at(z,'SUPPLIERS_BACK')==='3'&&at(z,'SUPPLIERS')==='-20'&&at(z,'CUSTOMERS_IN')===at(r,'CUSTOMERS_IN')&&z.cash_net==='45','it has its own row, and the cash of the day counts it');ok(z.cash_agrees,'the drawers and the sales still agree');
  ok(Number((await F.position(A,SH)).expected)===Number(p[0].expected)+3,'the drawer holds it');await move(tx=>tx`DELETE FROM pay.tender WHERE id=${sb}`);ok(same((await shopDay()).cash,r.cash),'put back');
});

const onHand=()=>as('owner',tx=>tx`SELECT api.ui_stock_report(${S('owner')},${A.T}::uuid,${A.R}::uuid,${X.B.id}::uuid,${X.S.id}::uuid,'stock_on_hand') r`).then(r=>r[0].r.rows);
await test('SD-06',async(o,ok)=>{
  let r=o.r=await shopDay();ok(good(r,cake).began==='0'&&went(r,cake,'SOLD')==='-9'&&went(r,cake,'RETURNED')==='2'&&good(r,cake).left==='993'&&good(r,cake).unit==='PCS'&&good(r,cake).item_label==='Synthetic cake','nine sold, two came back, 993 left');ok(went(r,bun,'SOLD')==='-2'&&good(r,bun).left==='38','two buns sold');
  const names=[['mdm.opening_posting','OPENING'],['pur.receipt_evidence','RECEIVED'],['inv.count_adjustment','COUNTED'],['inv.movement_reversal','UNDONE'],['inv.disposition','WASTED'],['inv.stock_issue','USED'],['synthetic.other','OTHER'],
    // goods that are made here and goods that go to another place, by the names their own migrations write (trains 11 and 12)
    ['mfg.yield','MADE'],['mfg.wip_record','FOR_MAKING'],['mfg.input_return','FOR_MAKING'],['mfg.transformation','MADE'],['inv.transfer','SENT'],['inv.transfer_event','ARRIVED'],['mfg.yield_reversal','UNDONE'],['pur.supplier_return','SENT_BACK']];
  for(const [i,[ns]] of names.entries()){const id=await X.stock(cake,pcs,i+1,i+1);await move(tx=>tx`UPDATE ops.occurrence SET origin_namespace=${ns} WHERE id=(SELECT occurrence_id FROM inv.movement WHERE id=${id.movement_id??id})`);}
  r=await shopDay();for(const [ns,k] of names)ok(Number(went(r,cake,k))===names.reduce((n,x,i)=>n+(x[1]===k?i+1:0),k==='OTHER'?1000:0),ns+' is '+k);
  // what a transformation takes from the shelf is not what it makes
  const as2=(from,to)=>move(tx=>tx`UPDATE ops.occurrence SET origin_namespace=${to} WHERE tenant_id=${A.T} AND origin_namespace=${from}`);await as2('com.customer_order','mfg.transformation');const t=await shopDay();ok(went(t,bun,'FOR_MAKING')==='-2'&&!went(t,bun,'MADE')&&!went(t,bun,'SOLD'),'a transformation takes');
  await move(tx=>tx`UPDATE ops.occurrence o SET origin_namespace='com.customer_order' WHERE o.tenant_id=${A.T} AND o.origin_namespace='mfg.transformation' AND EXISTS (SELECT FROM inv.movement m WHERE m.occurrence_id=o.id AND m.from_account_id IS NOT NULL)`);
  // the line that keeps the shelf as counted (231, 255) is the count's own, whichever document wrote it; the document keeps its other line
  for(const [ns,slot,k] of [['pur.receipt_evidence','pur.receipt_counted:1','RECEIVED'],['mfg.yield','mfg.yield_counted:1','MADE'],['inv.movement_reversal','inv.reversal_counted','UNDONE']]){const [m]=await admin`SELECT m.id,m.movement_slot s,m.qty::float q FROM inv.movement m JOIN ops.occurrence o ON o.id=m.occurrence_id WHERE o.tenant_id=${A.T} AND o.origin_namespace=${ns} LIMIT 1`;
    const name=s=>move(async tx=>{await tx`UPDATE fin.journal j SET effect_slot='inv.movement:'||${s} FROM inv.movement x WHERE x.id=${m.id} AND j.occurrence_id=x.occurrence_id AND j.effect_slot='inv.movement:'||x.movement_slot`;await tx`UPDATE inv.movement SET movement_slot=${s} WHERE id=${m.id}`;});await name(slot);const c=await shopDay();ok(Number(went(c,cake,'COUNTED'))===Number(went(r,cake,'COUNTED'))+m.q&&Number(went(c,cake,k)??0)===Number(went(r,cake,k))-m.q&&good(c,cake).left===good(r,cake).left,slot+' is a count');await name(m.s);}
  // goods that may not be sold are not on the shelf
  const shelf=status=>move(tx=>tx`UPDATE inv.stock_account SET status=${status} WHERE item_id=${bun}`);await shelf('QUARANTINE');const held=await shopDay();ok(!good(held,bun)&&good(held,cake).left===good(r,cake).left,'what is put aside is not counted as left to sell');await shelf('AVAILABLE');
  const h=await onHand();ok(h.length===r.stock.length&&h.every(x=>good(r,x.item_id).left===x.quantity),'what is left is what stock_on_hand says');for(const g of r.stock)ok(Number(g.began)+g.moves.reduce((n,x)=>n+Number(x.qty),0)===Number(g.left),g.item_label+': it adds up');
  await move(tx=>tx`UPDATE inv.movement SET occurred_at=occurred_at-interval '1 day' WHERE id=${m0.movement_id??m0}`);r=await shopDay();ok(good(r,cake).began==='1000'&&went(r,cake,'OTHER')==='7'&&good(r,cake).left==='1113','what came yesterday is what today began with');
  const y=await shopDay('owner',{day:ago(DAY,1)});ok(y.stock.length===1&&good(y,cake).began==='0'&&good(y,cake).left==='1000'&&y.over===true,'and yesterday ended with it');
});

// every count has a paper of its own: the writer of the difference knows the count by its paper
const close=async(who,amount)=>(await admin`SELECT api._record_cash_shift_action(${A.T}::uuid,${await F.occurrence(A)}::uuid,${P[who]}::uuid,${admin.json({site_id:X.S.id,custodian_id:P[who],action:'CLOSE',actual_at:iso(-1),counted_amount:String(amount),currency:'XTS',
  evidence_id:(await H.seedEvidence(A.T,A.R,A.vf,{key:'count-'+uuid().slice(0,8),body:JSON.stringify({synthetic_cash_count:uuid()})})).artifact})}::jsonb,'{}'::jsonb) r`)[0].r;
const post=(shift,opening=false)=>admin.begin(async tx=>{const [c]=await tx`SELECT CASE WHEN ${opening} THEN s.evidence_id ELSE (SELECT v.evidence_id FROM pay.cash_shift_event v WHERE v.shift_id=s.id AND v.kind='CLOSE') END e FROM pay.cash_shift s WHERE s.id=${shift}`;
  await tx`SELECT api._post_cash_count_difference(${A.T}::uuid,${await F.occurrence(A)}::uuid,${P.boss}::uuid,${worlds.extra.shift.policyVersionId}::uuid,${tx.json({cash_shift_id:shift,evidence_id:c.e})}::jsonb,${tx.json({over_short_account_id:X.a.OVER_SHORT})}::jsonb)`;});
await test('SD-07',async(o,ok)=>{
  const e=(await F.position(A,SH)).expected;await close('kash',Number(e)-3);await close('kash2',10);let r=o.r=await shopDay(),d=r.drawers.find(x=>x.cash_shift_id===SH);
  o.state=d.state;if(d.state==='HELD'){ok(wait(r,'DRAWER_HELD').count===1&&r.state==='OPEN','held until another person releases it');await F.shiftAct(A,X.S,'kash','RELEASE',{by:'owner',basis:{cash_shift_id:SH}});r=await shopDay();d=r.drawers.find(x=>x.cash_shift_id===SH);}
  ok(d.state==='CLOSED'&&d.opening==='100'&&d.tenders_in==='135'&&d.tenders_out==='48'&&d.handovers_in==='5'&&d.handovers_out==='60'&&d.expected==='132'&&d.counted==='129'&&d.difference==='-3'&&d.difference_posted===false,'counted: now the drawer says everything');
  ok(r.state==='OPEN'&&wait(r,'DIFFERENCE_NOT_POSTED').count===1&&!wait(r,'DRAWER_RUNNING'),'all closed, but 3 short is in no book: the day is not settled');await post(SH);
  r=await shopDay();ok(r.state==='SETTLED'&&!wait(r,'DIFFERENCE_NOT_POSTED')&&r.drawers.every(x=>x.state==='CLOSED')&&r.drawers.find(x=>x.cash_shift_id===SH).difference_posted===true&&r.over===false,'posted: settled, though the day has not ended');
  const n=await F.openShift(A,X.S,'kash2',X.a.CASH,'8');await close('kash2',8);r=await shopDay();const q=r.drawers.find(x=>x.cash_shift_id===n);
  ok(r.state==='OPEN'&&q.opening_difference==='-2'&&q.opening_difference_posted===false&&q.difference==='0'&&wait(r,'OPENING_DIFFERENCE_NOT_POSTED').count===1,'opened with 2 less than the last count: that waits too');await post(n,true);
  r=await shopDay();ok(r.state==='SETTLED'&&r.drawers.find(x=>x.cash_shift_id===n).opening_difference_posted===true,'posted as well: settled again');
});

await test('SD-08',async(o,ok)=>{
  let r=o.r=await shopDay();const owes=(await daily())[0].owed;ok(owes==='31.5'&&!wait(r,'SALE_UNPAID'),'a sale on credit waits for nobody at the counter');await move(tx=>tx`UPDATE com.customer_order SET on_credit=false WHERE id=${s3}`);
  r=await shopDay();ok(wait(r,'SALE_UNPAID').count===1&&wait(r,'SALE_UNPAID').amount===owes&&wait(r,'SALE_UNPAID').earlier===0&&r.state==='SETTLED','an unpaid one is told and does not hold the day');
  const [acct]=await admin`SELECT a.id FROM inv.stock_account a WHERE a.item_id=${cake} AND a.location_id=${X.L}`,count=async(ms,delta)=>{const h=uuid(),b=uuid();await move(async tx=>{const t=new Date(Date.now()+ms);
    await tx`INSERT INTO inv.count_session ${tx({id:h,tenant_id:A.T,version:1,created_at:t,updated_at:t,location_id:X.L,snapshot_at:t,state:'OBSERVED',observer_id:P.boss,evidence_id:uuid(),sheet_no:'S-'+h.slice(0,8)})}`;
    await tx`INSERT INTO inv.count_observation ${tx({id:b,tenant_id:A.T,parent_id:h,line_no:1,account_id:acct.id,observed_qty:'5',uom_id:pcs,base_qty:'5'})}`;
    if(delta)await tx`INSERT INTO inv.count_discrepancy ${tx({id:uuid(),tenant_id:A.T,observation_id:b,snapshot_id:uuid(),comparison_version:1,ordinal:1,signed_base_delta:String(delta),base_uom_id:pcs,kind:'QUANTITY',basis_hash:'0'.repeat(64)})}`;});return h;};
  await count(-864e5,-4);r=await shopDay();ok(wait(r,'COUNT_NOT_SETTLED').count===1&&wait(r,'COUNT_NOT_SETTLED').earlier===1&&r.state==='SETTLED','a count of yesterday that nobody settled');ok(wait(await shopDay('owner',{day:ago(DAY,1)}),'COUNT_NOT_SETTLED').earlier===0,'on its own day it is no earlier one');
  await count(-6e4,-2);r=await shopDay();ok(wait(r,'COUNT_NOT_SETTLED').count===1&&wait(r,'COUNT_NOT_SETTLED').earlier===0,'counted again: the newer one takes its place');await count(-3e4,0);ok(!wait(await shopDay(),'COUNT_NOT_SETTLED'),'and one without a difference settles it');
  await F.takePart('mina',A,{order_id:s1,reason:'Synthetic: one bun',return_lines:[{original_line_id:(await admin`SELECT id FROM com.order_line WHERE order_id=${s1} AND item_id=${bun}`)[0].id,qty:'1',uom_id:pcs,condition:'GOOD',disposition:'RESTOCK'}]});
  r=await shopDay();ok(wait(r,'MONEY_TO_GIVE_BACK').amount==='5'&&r.sales[0].to_give_back==='5'&&went(r,bun,'RETURNED')==='1','a bun came back: 5 to give back, as daily_sales says');
});

await test('SD-09',async(o,ok)=>{
  const [{a,b}]=await admin`SELECT ${DAY}::date::timestamp AT TIME ZONE ${ZONE} a, (${DAY}::date+1)::timestamp AT TIME ZONE ${ZONE} b`;let r=await shopDay();ok(new Date(r.from_at)-a===0&&new Date(r.to_at)-b===0,'from midnight to midnight of the business');
  const ids=(await admin`SELECT id FROM pay.tender WHERE cash_shift_id=${SH} AND party_id=${RAHIM} AND direction='INFLOW'`).map(x=>x.id),y=ago(DAY,1),to=(id,t)=>move(tx=>tx`UPDATE pay.tender SET actual_at=${t} WHERE id=${id}`),had=Number(at(r,'CUSTOMERS_IN'));ok(ids.length===1,'the 60 a customer left');
  await to(ids[0],new Date(+a));r=await shopDay();ok(Number(at(r,'CUSTOMERS_IN'))===had&&r.cash_agrees,'at midnight it is of this day');await to(ids[0],new Date(+a-1));r=await shopDay();ok(Number(at(r,'CUSTOMERS_IN'))===had-60&&r.cash_agrees,'a moment before, of the day before');
  await move(tx=>tx`UPDATE pay.cash_shift SET opened_at=${new Date(+a-36e5)} WHERE id=${SH}`);const z=o.z=await shopDay('owner',{day:y});ok(at(z,'CUSTOMERS_IN')==='60'&&z.cash_agrees&&z.sales[0].advance_in==='60'&&z.sales[0].orders===0,'yesterday has it, on both sides');
  ok(z.drawers.map(x=>x.cash_shift_id).join()===SH&&(await shopDay()).drawers.some(x=>x.cash_shift_id===SH),'the drawer kept over midnight stands on both days');ok((await shopDay('owner',{day:ago(DAY,2)})).state==='NO_DRAWER','and not on the day before that');
  await move(tx=>tx`UPDATE pay.cash_shift_event SET shift_id=${GONE} WHERE shift_id=${SH} AND kind='DIFFERENCE'`);const w=await shopDay();ok(w.state==='OPEN'&&wait(w,'DIFFERENCE_NOT_POSTED').earlier===0,'its difference belongs to the day it was counted');await move(tx=>tx`UPDATE pay.cash_shift_event SET shift_id=${SH} WHERE shift_id=${GONE}`);
  // counted before midnight, it is no drawer of the next day
  const close=t=>move(tx=>tx`UPDATE pay.cash_shift_event SET actual_at=${t} WHERE shift_id=${SH} AND kind='CLOSE'`),[{was}]=await admin`SELECT actual_at was FROM pay.cash_shift_event WHERE shift_id=${SH} AND kind='CLOSE'`,on=async day=>(await shopDay('owner',{day})).drawers.some(x=>x.cash_shift_id===SH);
  await close(new Date(+a-1));ok(!await on(null)&&await on(y),'a drawer counted a moment before midnight is only on the day before');await close(new Date(+a));ok(await on(null)&&await on(y),'counted at midnight, it is on both');await close(was);
});

await test('SD-10',async(o,ok)=>{
  const before=await shopDay(),O=await F.site(A,'owner',X.B,'Second shop'),l2=await F.location(A,'owner',O);for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,'rina',a,O.scope);await X.stock(cake,pcs,50,50,{location_id:l2});
  const sh=await F.openShift(A,O,'rina',X.a.CASH2,'9'),s=await bill(sh,[[cake,2]],{},'rina');await pay(sh,11,{order_id:s},'rina');
  const r=o.r=await shopDay('owner',{scope:O.scope,site:O.id}),own=x=>same([x.state,x.drawers,x.sales,x.cash,x.stock,x.open],[before.state,before.drawers,before.sales,before.cash,before.stock,before.open]);
  ok(own(await shopDay()),'the first shop reads what it read before');ok(r.site_label==='Second shop'&&r.drawers.length===1&&at(r,'CUSTOMERS_IN')==='11'&&r.sales[0].net==='21'&&good(r,cake).left==='48'&&wait(r,'SALE_UNPAID').amount==='10','the second one its own');
  const no=async(label,f)=>{const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),label+': authority held ('+x.out+')');};await no('the bookkeeper of the first shop',()=>shopDay('book',{scope:O.scope,site:O.id}));await no('with their own scope',()=>shopDay('book',{site:O.id}));
});
await test('SD-11',async(o,ok)=>{
  const T=['fin.open_item','fin.open_item_allocation','pay.tender','pay.cash_shift','pay.cash_shift_event','pay.cash_custody','inv.count_session','inv.count_observation','inv.count_discrepancy','inv.count_adjustment_line'];
  o.pol=await admin`SELECT c.oid::regclass::text t, c.relrowsecurity AND c.relforcerowsecurity f, (SELECT jsonb_object_agg(q.polname::text||':'||q.polcmd::text||':'||array_to_string(q.polroles::regrole[],','),coalesce(pg_get_expr(q.polqual,q.polrelid),pg_get_expr(q.polwithcheck,q.polrelid))) FROM pg_policy q WHERE q.polrelid=c.oid) p
    FROM pg_class c WHERE c.oid=ANY(${T}::text[]::regclass[])`;
  const M='((tenant_id = aud.rls_tenant()) AND (sas.live_synthetic_marker() IS NOT NULL))',once=M.replace('sas.live_synthetic_marker()','( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)');
  ok(o.pol.length===T.length&&o.pol.every(x=>x.f&&same(Object.entries(x.p).sort(),[['c10_definer_insert:a:c10_definer',M],['c10_definer_select:r:c10_definer',once]])),'the select policy asks once; its name, command and role, the insert policy and forced row security are as they were');
  o.bare=(await admin`SELECT p.polrelid::regclass::text t FROM pg_policy p WHERE replace(pg_get_expr(p.polqual,p.polrelid),'( SELECT sas.live_synthetic_marker() AS live_synthetic_marker)','') LIKE '%live_synthetic_marker%'`).map(x=>x.t);
  o.all=(await admin`SELECT count(*)::int n FROM pg_policy p WHERE pg_get_expr(p.polqual,p.polrelid) LIKE '%SELECT sas.live_synthetic_marker()%'`)[0].n;ok(!o.bare.length&&o.all>=50,'no policy asks for it row by row ('+o.bare.join(' ')+')');
  // what the definer sees of each table in the context of a tenant; the marker is dead where its own table says so, inside a transaction that is rolled back
  const seen=async(tenant,dead=false)=>{const out={};class Back extends Error{}await admin.begin(async tx=>{if(dead){await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe('CREATE OR REPLACE FUNCTION sas.live_synthetic_marker() RETURNS uuid LANGUAGE sql STABLE AS $f$SELECT NULL::uuid$f$');}
    await tx`SELECT set_config('c10.aud_tenant',${tenant??''},true)`;await tx`SET LOCAL ROLE c10_definer`;for(const t of T)out[t]=Number((await tx.unsafe('SELECT count(*) n FROM '+t))[0].n);throw new Back();}).catch(e=>{if(!(e instanceof Back))throw e;});return out;};
  const real={};for(const t of T)real[t]=Number((await admin.unsafe('SELECT count(*) n FROM '+t+" WHERE tenant_id='"+A.T+"'"))[0].n);o.real=real;
  ok(same(await seen(A.T),real)&&real['pay.tender']>5&&real['inv.count_observation']===3,'every row of the tenant');const none=x=>Object.values(x).every(n=>n===0);
  ok(none(await seen(worlds.b.T)),'none of them in the context of another tenant');ok(none(await seen(null)),'none without a tenant');ok(none(await seen(A.T,true)),'none without a live marker');
  // the number of calls of the marker does not grow with the rows
  const count=async tx=>Number((await tx`SELECT coalesce(sum(calls),0) n FROM pg_stat_xact_user_functions WHERE schemaname='sas' AND funcname='live_synthetic_marker'`)[0].n);
  const calls=()=>as('owner',async tx=>{await tx`SET LOCAL track_functions='all'`;const was=await count(tx);await tx`SELECT api.ui_shop_day(${S('owner')},${A.T}::uuid,${X.S.scope}::uuid,${X.B.id}::uuid,${X.S.id}::uuid,NULL::date)`;return await count(tx)-was;},admin);
  const few=await calls();await move(tx=>tx`INSERT INTO pay.tender SELECT r.* FROM generate_series(1,300) n, LATERAL jsonb_populate_record(NULL::pay.tender,(SELECT to_jsonb(z) FROM pay.tender z WHERE z.cash_shift_id=${SH} AND z.direction='INFLOW' ORDER BY z.created_at LIMIT 1)||jsonb_build_object('id',gen_random_uuid(),'tender_slot','more-'||n,'evidence_id',NULL,'cash_shift_id',${GONE}::text)) r`);
  const many=await calls();o.calls=[few,many];ok(few>0&&many===few,'300 payments more, and the marker is asked as often: '+few+' and '+many);
});

await test('SD-12',async(o,ok)=>{
  const sh=await F.openShift(A,X.S,'kash',X.a.CASH,'0');
  const next=()=>X.order(sh,[[bun,pcs,'1']]),sale=tx=>tx`SELECT * FROM api.commit_order(${S('kash')},${A.T}::uuid,${tx.json(next())}::jsonb,${'sd12-'+uuid()})`;
  const once=()=>as('kash',async tx=>{await tx`SET LOCAL track_functions='all'`;const n=async()=>Number((await tx`SELECT coalesce(sum(calls),0) n FROM pg_stat_xact_user_functions WHERE schemaname='api' AND funcname='_order_unpaid'`)[0].n),was=await n(),r=(await sale(tx))[0];return [await n()-was,r.order_id];},admin);
  const [n0,a]=await once();await pay(sh,5,{order_id:a});const more=[];for(let i=0;i<4;i++){const b=await bill(sh,[[bun,1]]);await pay(sh,5,{order_id:b});more.push(b);}
  const [n5,b]=await once();o.asks=[n0,n5];ok(n5===n0,'five paid bills before it cost it nothing: '+n0+' and '+n5);
  const stop=async label=>{const x=await nw(()=>bill(sh,[[bun,1]]));ok(x.out==='23514:sale_unpaid_before_next'&&empty(x.changed),label+' ('+x.out+')');};
  await stop('nothing paid yet');await pay(sh,2,{order_id:b});await stop('2 of 5 paid');
  await F.takeBack('mina',A,{order_id:b,reason:'Synthetic: not wanted'}).then(()=>o.back=true,e=>o.back=String(e.message));if(o.back===true){const c=await bill(sh,[[bun,1]]);await pay(sh,5,{order_id:c});}else await pay(sh,3,{order_id:b});
  const d=await bill(sh,[[bun,2]]);await pay(sh,5,{order_id:d});await stop('one bun of two paid');
  await F.takePart('mina',A,{order_id:d,reason:'Synthetic: one of two',return_lines:[{original_line_id:(await admin`SELECT id FROM com.order_line WHERE order_id=${d}`)[0].id,qty:'1',uom_id:pcs,condition:'GOOD',disposition:'RESTOCK'}]});
  const last=await bill(sh,[[bun,1]]).then(x=>x,e=>'refused '+e.message);ok(/^[0-9a-f-]{36}$/.test(last),'the bun that was not paid came back: nothing is owed, and the next sale goes on ('+last+')');
});

// goods between two shops, by their own commands: a paper for every step, and another person's yes for what never arrived
await test('SD-13',async(o,ok)=>{
  const T2=await F.site(A,'owner',X.B,'Third shop'),l3=await F.location(A,'owner',T2),day=(s=X.S)=>shopDay('owner',{scope:s.scope,site:s.id}),there=()=>day(T2),roads=r=>r.open.filter(x=>x.kind.startsWith('GOODS_')).map(x=>[x.kind,x.count,x.earlier].join(' ')).join();
  const nobody=o.before=roads(await day());ok(nobody===''&&roads(await there())==='','nothing is on the way');X.a.WAY=await F.account(A,X.E,'1070');X.a.LOSS=await F.account(A,X.E,'1080','EXPENSE');for(const [k,v] of [['GOODS_IN_TRANSIT',X.a.WAY],['STOCK_WASTE',X.a.LOSS],['INVENTORY',X.a.INVENTORY]])await F.role('boss',A,X.E,k,v,{business_id:X.B.id,effective_from:iso(300)});await sleep(400);
  await move(tx=>tx`UPDATE pol.registered_definition SET version_key='ApproveOpening/1', schema_version='c10.stock-valuation-method.r1' WHERE id=${X.m}`);   // the method under the name the engine asks for
  for(const s of [X.S,T2])for(const [who,a] of [['mina','DispatchStock'],['rina','ConfirmReceipt'],['boss','SettleTransfer']])await F.grantAt(A,who,a,s.scope);
  for(const s of [X.S,T2])for(const who of ['mina','rina','boss'])for(const a of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])await F.grantAt(A,who,a,s.scope);await A.grant('boss','SettleTransfer');
  let n=0;const paper=async(who,s,kind)=>{const text=JSON.stringify({schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'SD-'+(++n),sheet_kind:kind}),key=()=>'sd13-'+uuid();
    const i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'STOCK_SHEET',intent_key:key(),target_key:'stock_sheet',version_key:'e5-r1',target_digest:sha(text),expires_at:iso(36e5)})}::jsonb,${key()})`);
    return (await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${A.T}::uuid,${tx.json({scope_id:s.scope,kind:'STOCK_SHEET',subject_kind:'STOCK_SHEET_INTENT',subject_id:i[0].intent_id,quarantined_object_ref:A.T+'/'+uuid(),expected_content_hash:sha(text),captured_at:iso(-1000),
      source_description:'SYNTHETIC paper (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64')})}::jsonb,${key()})`))[0].artifact_id;};
  const run=(fn,who,q)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),A.T,tx.json(q),'sd13-'+uuid()]));
  const send=async q=>{const id=uuid();await run('dispatch_stock','mina',{transfer_id:id,from_location_id:X.L,to_location_id:l3,lines:[{line_key:'a',item_id:cake,qty:String(q),uom_id:pcs}],dispatched_at:iso(-20),evidence_ids:[await paper('mina',X.S,'TRANSFER_OUT')]});return id;};
  const part=async(id,q)=>[{line_key:'b',source_line_id:(await admin`SELECT id FROM inv.transfer_line WHERE parent_id=${id}`)[0].id,item_id:cake,qty:String(q),uom_id:pcs}];
  const left=async()=>Number(good(await day(),cake).left),had=await left();
  const t=await send(10);let a=o.a=await day(),b=o.b=await there();ok(roads(a)==='GOODS_NOT_TAKEN_IN 1 0'&&roads(b)==='GOODS_TO_TAKE_IN 1 0','ten are sent: one shop waits, the other has to take them in');ok(Number(good(a,cake).left)===had-10&&Number(went(a,cake,'SENT'))===12-10&&!good(b,cake),'they left the shelf here (SD-06 left 12 under that name) and are on none there');
  await run('confirm_receipt','rina',{transfer_id:t,received_lines:await part(t,8),received_at:iso(-5),evidence_ids:[await paper('rina',T2,'TRANSFER_IN')]});
  a=await day();b=o.b2=await there();ok(roads(a)==='GOODS_NOT_SETTLED 1 0'&&roads(b)==='GOODS_NOT_SETTLED 1 0','eight came: both shops see that two are missing');ok(went(b,cake,'ARRIVED')==='8'&&good(b,cake).left==='8'&&good(b,cake).began==='0','eight stand on the shelf there');
  const v=await send(3);ok(roads(await day())==='GOODS_NOT_SETTLED 1 0,GOODS_NOT_TAKEN_IN 1 0'&&roads(await there())==='GOODS_NOT_SETTLED 1 0,GOODS_TO_TAKE_IN 1 0','a second shipment stands beside the first');
  // it stays open on the next day and is told as an older one; a day before it was sent knows nothing of it
  const [{was}]=await admin`SELECT dispatched_at was FROM inv.transfer WHERE id=${v}`,to=x=>move(tx=>tx`UPDATE inv.transfer SET dispatched_at=${x} WHERE id=${v}`),y=ago(DAY,1),past=s=>shopDay('owner',{scope:s.scope,site:s.id,day:y});
  ok(roads(await past(X.S))==='','yesterday there was none');await to(new Date(Date.now()-864e5));ok(roads(await there())==='GOODS_NOT_SETTLED 1 0,GOODS_TO_TAKE_IN 1 1'&&roads(await past(T2))==='GOODS_TO_TAKE_IN 1 0','sent yesterday, it is open on both days');await to(was);
  const lost=async(id,n,mid=()=>{})=>{const q={transfer_id:id,settlement_kind:'LOST',lines:await part(id,n),reason:'synthetic: looked for it together',actual_at:iso(-3),evidence_ids:[await paper('boss',X.S,'TRANSFER_SETTLE')]};
    const [e]=await as('boss',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('boss')},${A.T}::uuid,${A.R}::uuid,'SettleTransfer',${tx.json(q)})`),[ask]=await as('boss',tx=>tx`SELECT * FROM api.request_effect_approval(${S('boss')},${A.T}::uuid,${A.R}::uuid,'SettleTransfer',${e.amount},${e.currency},${e.effect_digest},${iso(864e5)}::timestamptz,NULL)`);
    for(const k of ['rev1','rev2'])if((await F.vote(k,A,ask.request_id)).request_state==='APPROVED')break;await mid();await run('settle_transfer','boss',q);};
  await lost(t,2,async()=>ok(roads(await day()).startsWith('GOODS_NOT_SETTLED 1'),'a yes alone settles nothing'));
  ok(roads(await day())==='GOODS_NOT_TAKEN_IN 1 0'&&roads(await there())==='GOODS_TO_TAKE_IN 1 0','settled: only the second shipment is left');
  await lost(v,1);ok(roads(await day())==='GOODS_NOT_TAKEN_IN 1 0'&&roads(await there())==='GOODS_TO_TAKE_IN 1 0','one fell off the truck and that is settled: the other two still have to be taken in');
  // it is told and does not hold the day: every drawer of the third shop is counted and right
  const cash=await F.openShift(A,T2,'mina',X.a.CASH2,'5');ok((await there()).state==='OPEN','a drawer runs there');await F.shiftAct(A,T2,'mina','CLOSE',{amount:'5'});b=o.settled=await there();ok(b.state==='SETTLED'&&b.drawers[0].cash_shift_id===cash&&roads(b)==='GOODS_TO_TAKE_IN 1 0','the day is settled, and the shipment is still told');
  await run('confirm_receipt','rina',{transfer_id:v,received_lines:await part(v,2),received_at:iso(-2),evidence_ids:[await paper('rina',T2,'TRANSFER_IN')]});ok(roads(await day())===''&&roads(await there())==='','all of it came: nothing is open');
  // from one place of a shop to another: one shop, told once
  const l4=await F.location(A,'owner',X.S),w=uuid();await run('dispatch_stock','mina',{transfer_id:w,from_location_id:X.L,to_location_id:l4,lines:[{line_key:'a',item_id:cake,qty:'1',uom_id:pcs}],dispatched_at:iso(-20),evidence_ids:[await paper('mina',X.S,'TRANSFER_OUT')]});
  a=o.inside=await day();ok(roads(a)==='GOODS_TO_TAKE_IN 1 0','inside one shop it is told once');
});
await finish('b05_shop_day_postgres');
