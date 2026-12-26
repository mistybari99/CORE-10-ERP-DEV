// B5-3, the counter sale (migration 177 PLACEHOLDER; Master C-040, T-058, T-072; H-20.3, H-21.2, H-21.34), receipt key b05_counter_sale_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. The cash shifts are opened by the private engine of 150
// (its public command is C10-PURCHASE's), stock comes in by the stock engine, everything about selling by its own command.
//   CS-01  structure: the command, the private helpers, K-1 and K-5; both tables; the forward links FE-009, FE-013, FE-014, FE-092.
//   CS-02  one sale: goods out, cost, income, receivable, open item, order, lines, one receipt, one audit row; nothing else moved.
//   CS-03  the discount, both sides of the limit; a free sale owes nothing.
//   CS-04  the server's price: another version, a scheduled one, an item or unit not on the list, a price above the list.
//   CS-05  units and rounding: a box, a part of a kilo, an amount that rounds to nothing, an inexact unit.
//   CS-06  lots: first expiry first, over two lots, never an expired one.
//   CS-07  not enough stock, no stock ever, set aside, not for sale any more: refused at the line, nothing written, earlier lines too.
//   CS-08  the walk-in customer, a named customer, credit, and an unpaid sale before the next one: every option both ways.
//   CS-09  the drawer: on hold, closed, another currency; the seller is not the cashier.
//   CS-10  what a sale needs first: settings, where to sell from, account roles, policy, price list, time zone, open period: each HELD or refused by name.
//   CS-11  the members r1 does not carry; every malformed request, with the member or line in DETAIL.
//   CS-12  authorization before field refusal.
//   CS-13  replay, changed payload, another actor; the last piece sold once; numbers without gaps; two shops at once.
//   CS-14  a price approval, a settings change and a closing drawer against a sale at the same moment.
//   CS-15  walls: append-only, no other producer, tenant isolation, no way back by ReverseMovement.
//   CS-17  who was once the walk-in customer never gets credit; the bill of a customer is due on the business's own day, not the UTC day.
//   CS-18  the moving average, a worked example: two receipts, a sale, a third receipt, a sale.
//   CS-16  at the end the books agree with the orders, account by account.
//   CS-19  the reads of a sale: definer-owned, nothing of another tenant, and the day equals the ledger.
//   CS-20  without the live synthetic marker no drawer is seen, so no sale is made and nothing is written.
//   B5-3-INT-NN  the items of H-21.5, each by the cases that prove it.
// Usage: node tests/b05-counter-sale-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05cs',['boss','seller','seller2','kash','kash2','nob','other','cash3']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05cs');
const WRITES=['com.customer_order','com.order_line','fin.cost_layer','fin.journal','fin.journal_line','fin.open_item','inv.movement','ops.command_receipt','ops.occurrence','aud.audit_record','pay.tender'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='',INVALID='23514:commit_order_request_invalid';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','seller','seller2','kash','kash2','nob'],b:[...ROUTE_MEMBERS,'other','cash3']},{beforePin:async o=>H.routePolicy(o.a,'CommitOrder')});
const A=worlds.a,B=worlds.b,POL=worlds.extra.policyVersionId,{sell}=F;

await test('CS-01',async(o,ok)=>{
  o.fn=await F.fn('api.commit_order(text,uuid,jsonb,text)');ok(F.isPublic(o.fn),'definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const s of ['api._commit_order_request(jsonb)','api._sell_from(uuid,uuid,uuid)','api._order_unpaid(uuid,uuid)','api._stands_for_walk_ins(uuid,uuid)'])ok(F.isPrivate(await F.fn(s)),s+': private');
  const k=o.k1=await F.k1('CommitOrder');ok(k.s==='SUPPORTED'&&k.sk==='MONETARY'&&k.h==='commit_order'&&!k.f&&k.k5==='MANDATORY:{commit_order}','K-1 SUPPORTED MONETARY, no default grant, K-5');
  for(const [t,n] of [['com.customer_order',13],['com.order_line',4]]){const x=o[t]=await F.table(t,t==='com.order_line'?['stop_sale_below_cost:O']:[]);ok(x.good&&x.fks===n,t+': row security, guards, policies, indexes');}
  o.links=(await admin`SELECT conrelid::regclass::text||'.'||(SELECT string_agg(a.attname,',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=conrelid AND a.attnum=ANY(conkey) AND a.attname<>'tenant_id')||'>'||confrelid::regclass::text l
    FROM pg_constraint WHERE contype='f' AND confrelid IN ('com.customer_order'::regclass,'com.order_line'::regclass) AND conrelid::regclass::text NOT IN ('com.order_cancellation','com.return_case','com.return_line') ORDER BY 1`).map(r=>r.l);
  ok(o.links.join()==='com.order_line.order_id>com.customer_order,inv.fefo_exception.order_id>com.customer_order,ops.configuration_source_member.com_order_line_id>com.order_line,pay.tender_allocation.order_id>com.customer_order,pay.tender_allocation_line.order_id>com.customer_order','the forward links');
});

await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty']){await A.grant('boss',a);await B.grant('other',a);}
const kg=await F.unit(A,'KG','MASS',3),g=await F.unit(A,'G','MASS',0),pcs=await F.unit(A,'PCS','COUNT',0),box=await F.unit(A,'BOX','COUNT',0);
const X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL});
const I={};for(const [k,u] of [['sweet',kg],['cake',pcs],['milk',pcs],['rare',pcs],['last',pcs],['aside',pcs],['empty',pcs],['unlisted',pcs],['cheap',g]])I[k]=await F.item('boss',A,'Synthetic '+k,u);
await F.conv('boss',A,box,pcs,'12','1',{item_id:I.cake});await F.conv('boss',A,g,kg,'1','1000');await F.conv('boss',A,box,pcs,'1','3',{item_id:I.rare});
for(const k of Object.keys(I))await F.profile('boss',A,X.B,I[k],k==='sweet'?kg:k==='cheap'?g:pcs,k==='milk'?{tracking_mode:'LOT',expiry_required:true}:{});await sleep(400);
const day=n=>new Date(Date.now()+6*3600e3+n*864e5).toISOString().slice(0,10);   // the business is in Asia/Dhaka
const LT={old:await F.lot(A,I.milk,'M-old',day(-1)),soon:await F.lot(A,I.milk,'M-soon',day(1)),late:await F.lot(A,I.milk,'M-late',day(9))};
for(const [k,u,q,v,x] of [['sweet',kg,100,20000],['cake',pcs,500,5000],['rare',pcs,30,300],['last',pcs,1,10],['aside',pcs,5,50],['unlisted',pcs,5,50],['cheap',g,1000,1],['milk',pcs,7,70,{lot_id:LT.late}],['milk',pcs,3,30,{lot_id:LT.soon}],['milk',pcs,5,50,{lot_id:LT.old}]])await X.stock(I[k],u,q,v,x);
const LIST=[[I.sweet,kg,'320'],[I.sweet,g,'0.32'],[I.cake,pcs,'25.50'],[I.cake,box,'290'],[I.milk,pcs,'60'],[I.rare,pcs,'15'],[I.rare,box,'5'],[I.last,pcs,'99.99'],[I.aside,pcs,'10'],[I.empty,pcs,'10'],[I.cheap,g,'0.00333333']];
const V1=await X.publish(LIST);
for(const k of ['seller','seller2','kash'])await F.grantAt(A,k,'CommitOrder',X.S.scope);
await F.shiftAct;let SH=await F.openShift(A,X.S,'kash',X.a.CASH);
await X.set({walk_in_unpaid_stops_next_sale:false});   // cash is the next migration's: here a sale stays open, CS-08 turns the rule on
const order=(ls,over)=>X.order(SH,ls,over),row=id=>admin`SELECT * FROM com.customer_order WHERE id=${id}`.then(r=>r[0]);
const no=ok=>async(label,want,f,line)=>{const x=await nw(f),d=await withDetail(f);ok(d===want+(line?' ['+line+']':'')&&effect(x.changed)===NONE,label+': '+want+(line?' at '+line:'')+(d===want+(line?' ['+line+']':'')?'':' (got '+d+')'));return d;};

let O1;
await test('CS-02',async(o,ok)=>{
  const b0=[await F.balance(X.a.INVENTORY),await F.balance(X.a.COST_OF_GOODS)];
  const q=order([[I.sweet,kg,'2.5'],[I.cake,pcs,'4']]),x=await nw(async()=>{O1=await sell('seller',A,q);});o.out=x.out;o.changed=effect(x.changed);
  ok(x.out==='OK'&&o.changed==='customer_order:1,order_line:2,cost_layer:2,journal:3,journal_line:6,open_item:1,movement:2,command_receipt:1,occurrence:1,audit_record:1','two goods lines, one income journal, one open item, one receipt, one audit row; no money');
  o.result=O1;ok(O1.gross_amount==='902'&&O1.discount_amount==='0'&&O1.net_amount==='902'&&!O1.replayed&&/^b05cs-[0-9a-f]{8}-\d{6}-1$/.test(O1.order_code)&&O1.order_code.includes('-'+day(0).slice(2).replaceAll('-','')+'-'),'2.5 kg at 320 and 4 at 25.50; the first number of the day');
  const r=await row(O1.order_id);ok(r.customer_id===X.walkIn&&r.price_version_ref===V1&&r.cash_shift_id===SH&&r.entity_id===X.E.E&&r.business_id===X.B.id&&r.site_id===X.S.id&&r.location_id===X.L&&r.channel==='COUNTER'&&r.delivery_method==='HAND_OVER'&&r.state==='COMMITTED'&&r.sold_by===P.seller&&!r.on_credit&&+r.net_amount===902,'the order');
  const l=await admin`SELECT line_no::int n, line_key k, item_id i, trim_scale(qty)::text q, uom_id u, trim_scale(unit_price)::text p, trim_scale(discount)::text d, tax::numeric::int t, trim_scale(net_amount)::text v FROM com.order_line WHERE order_id=${O1.order_id} ORDER BY 1`;
  ok(JSON.stringify(l.map(z=>Object.values(z)))===JSON.stringify([[1,'l1',I.sweet,'2.5',kg,'320','0',0,'800'],[2,'l2',I.cake,'4',pcs,'25.5','0',0,'102']]),'its lines');
  const j=await admin`SELECT j.effect_slot s, x.account_id a, trim_scale(x.debit_base)::text d, trim_scale(x.credit_base)::text c, x.business_id=${X.B.id} AND x.site_id=${X.S.id} AS here, j.policy_version_id=${POL} AS pol FROM fin.journal j JOIN fin.journal_line x ON x.journal_id=j.id WHERE j.occurrence_id=${r.occurrence_id} ORDER BY 1, x.line_no`;
  const inv='inv.movement:com.order_line:';o.books=j.map(z=>[z.s,Object.keys(X.a).find(k=>X.a[k]===z.a),z.d,z.c].join('|'));
  ok(o.books.join()===['com.sale|CUSTOMER_RECEIVABLE|902|0','com.sale|SALES_REVENUE|0|902',inv+'1|COST_OF_GOODS|500|0',inv+'1|INVENTORY|0|500',inv+'2|COST_OF_GOODS|40|0',inv+'2|INVENTORY|0|40'].join()&&j.every(z=>z.here&&z.pol),'income 902, cost 540, each at the shop, under the policy in force');
  const [i]=await admin`SELECT i.party_id p, trim_scale(i.original_amount)::text a, i.currency c, x.account_id=${X.a.CUSTOMER_RECEIVABLE} r FROM fin.open_item i JOIN fin.journal_line x ON x.id=i.journal_line_id WHERE i.id=${r.open_item_id}`;ok(i.p===X.walkIn&&i.a==='902'&&i.r&&await F.owed(A,r.open_item_id)==='902','the customer owes 902');
  ok(await F.onHand(I.sweet,X.L)==='97.5'&&await F.onHand(I.cake,X.L)==='496'&&+b0[0]-await F.balance(X.a.INVENTORY)===540,'the shelf and the inventory account');
  const [c]=await admin`SELECT result_projection p, scope_id=${X.S.scope} s, state FROM ops.command_receipt WHERE id=${O1.command_receipt_id}`;ok(JSON.stringify(c.p)===JSON.stringify({order_id:O1.order_id,reservation_ids:[]})&&c.s&&c.state==='RECORDED','the result of C-040, no more: a cost is never shown to a seller');
  ok((await F.position(A,SH)).expected==='100','the drawer has not moved');
});

await test('CS-03',async(o,ok)=>{
  const n=no(ok);o.off=await n('no discount by default','23514:sale_discount_above_limit',()=>sell('seller',A,order([[I.cake,pcs,'1'],[I.cake,pcs,'1','25.49']])),'line 2');
  await X.set({max_discount_percent:'10'});
  o.over=await n('above the limit','23514:sale_discount_above_limit',()=>sell('seller',A,order([[I.sweet,kg,'1','287.99999999']])),'line 1');
  const r=await sell('seller',A,order([[I.sweet,kg,'1','288'],[I.cake,pcs,'2']]));o.at=r;ok(r.gross_amount==='371'&&r.discount_amount==='32'&&r.net_amount==='339','exactly 10 percent');
  const j=await admin`SELECT x.account_id a, trim_scale(x.debit_base)::text d, trim_scale(x.credit_base)::text c FROM fin.journal j JOIN fin.journal_line x ON x.journal_id=j.id JOIN com.customer_order o ON o.journal_id=j.id WHERE o.id=${r.order_id} ORDER BY x.line_no`;
  ok(j.map(z=>[Object.keys(X.a).find(k=>X.a[k]===z.a),z.d,z.c].join('|')).join()==='CUSTOMER_RECEIVABLE|339|0,SALES_DISCOUNT|32|0,SALES_REVENUE|0|371','the discount is shown, the income is the list value');
  await X.set({max_discount_percent:'100'});const f=await nw(async()=>{o.free=await sell('seller',A,order([[I.cake,pcs,'1','0']]));}),z=await row(o.free.order_id);
  ok(f.out==='OK'&&o.free.net_amount==='0'&&z.open_item_id===null&&!f.changed['fin.open_item']&&f.changed['fin.journal']===2,'a free sale: goods and discount, nothing owed');
  await X.set({max_discount_percent:'0'});
});

await test('CS-04',async(o,ok)=>{
  const n=no(ok);o.unlisted=await n('an item that is not on the list','23514:sale_item_not_on_price_list',()=>sell('seller',A,order([[I.cake,pcs,'1'],[I.unlisted,pcs,'1']])),'line 2');
  o.unit=await n('a unit that is not on the list','23514:sale_item_not_on_price_list',()=>sell('seller',A,order([[I.milk,box,'1']])),'line 1');o.above=await n('above the list','23514:sale_price_above_list',()=>sell('seller',A,order([[I.cake,pcs,'1','25.51']])),'line 1');
  o.unknown=await n('no such version','23514:sale_price_version_not_in_force',()=>sell('seller',A,order([[I.cake,pcs,'1']],{price_version_id:uuid()})));
  const V2=await X.publish(LIST.map(([a,b,c])=>[a,b,a===I.cake&&b===pcs?'26':c]),{effective_from:iso(1500)});
  o.scheduled=await n('a version that has not started','23514:sale_price_version_not_in_force',()=>sell('seller',A,order([[I.cake,pcs,'1']],{price_version_id:V2})));
  const r=await sell('seller',A,order([[I.cake,pcs,'1']],{price_version_id:V1}));ok(r.net_amount==='25.5','until then the old one sells');await sleep(1700);
  o.past=await n('a version that has ended','23514:sale_price_version_not_in_force',()=>sell('seller',A,order([[I.cake,pcs,'1']],{price_version_id:V1})));const s=await sell('seller',A,order([[I.cake,pcs,'1']]));ok(s.net_amount==='26','then the new one');
});

await test('CS-05',async(o,ok)=>{
  const before=await F.onHand(I.cake,X.L),r=await sell('seller',A,order([[I.cake,box,'2'],[I.sweet,g,'333'],[I.sweet,kg,'0.125']]));o.r=r;
  ok(r.net_amount==='726.56'&&+before-await F.onHand(I.cake,X.L)===24,'2 boxes 580, 333 g at 0.32 = 106.56, 125 g at 320 = 40');
  const c=await sell('seller',A,order([[I.cheap,g,'1.5'],[I.cheap,g,'4']].slice(1)));ok(c.net_amount==='0.01','4 g at 0.00333333 = 0.01');
  const n=no(ok);o.small=await n('an amount that rounds to nothing','23514:sale_amount_too_small',()=>sell('seller',A,order([[I.cheap,g,'1']])),'line 1');
  o.inexact=await withDetail(()=>sell('seller',A,order([[I.rare,box,'1']])));ok(o.inexact.startsWith('23514:')&&o.inexact.includes('inexact')&&o.inexact.endsWith('[line 1]'),'a unit that does not come out exactly');
  o.part=await withDetail(()=>sell('seller',A,order([[I.cake,pcs,'0.5']])));ok(o.part!=='OK','half a piece: the unit has no parts');
});

await test('CS-06',async(o,ok)=>{
  const r=await sell('seller',A,order([[I.milk,pcs,'2'],[I.milk,pcs,'4']])),m=await admin`SELECT m.movement_slot s, g.lot_code l, trim_scale(m.qty)::text q FROM com.customer_order o JOIN inv.movement m ON m.occurrence_id=o.occurrence_id JOIN inv.stock_account a ON a.id=m.from_account_id JOIN inv.stock_lot g ON g.id=a.lot_id WHERE o.id=${r.order_id} ORDER BY 1`;
  o.m=m.map(z=>[z.s,z.l,z.q].join('|'));ok(o.m.join()==='com.order_line:1.1|M-soon|2,com.order_line:2.1|M-soon|1,com.order_line:2.2|M-late|3','first expiry first, the second line where the first one left off');
  const n=no(ok);o.expired=await n('only an expired lot is left','23514:stock_only_expired_left',()=>sell('seller',A,order([[I.milk,pcs,'6']])),'line 1');
  const [j]=await admin`SELECT count(*)::int n FROM fin.journal j JOIN com.customer_order o ON o.occurrence_id=j.occurrence_id WHERE o.id=${r.order_id}`;ok(j.n===4,'one journal per lot, one for the income');
});

await test('CS-07',async(o,ok)=>{
  const n=no(ok),c0=await F.onHand(I.cake,X.L);o.short=await n('more than there is','23514:stock_negative_not_allowed',()=>sell('seller',A,order([[I.cake,pcs,'1'],[I.rare,pcs,'31']])),'line 2');
  o.together=await n('two lines that are too much together','23514:stock_negative_not_allowed',()=>sell('seller',A,order([[I.rare,pcs,'20'],[I.rare,pcs,'11']])),'line 2');o.never=await n('nothing ever came in','23514:stock_negative_not_allowed',()=>sell('seller',A,order([[I.empty,pcs,'1']])),'line 1');
  ok(await F.onHand(I.cake,X.L)===c0&&await F.onHand(I.rare,X.L)==='30','the earlier line has not left either');
  await F.setProfile('boss',A,{business_id:X.B.id,item_id:I.aside,expected_revision:1,effective_from:iso(250),state:'SUSPENDED'});await sleep(400);o.aside=await withDetail(()=>sell('seller',A,order([[I.aside,pcs,'1']])));ok(o.aside!=='OK'&&o.aside.includes('line 1'),'an item set aside');
  await F.profile('boss',A,X.B,I.aside,pcs,{expected_revision:2,effective_from:iso(250),can_sell:false,roles:['RAW_MATERIAL']});await sleep(400);o.not_sold=await n('an item that is not for sale any more','23514:sale_item_not_sold_here',()=>sell('seller',A,order([[I.aside,pcs,'1']])),'line 1');
});

const one=()=>order([[I.cake,pcs,'1']]);
await test('CS-08',async(o,ok)=>{
  const n=no(ok),sup=await F.party('boss',A,[{role_key:'supplier'}]),named=await F.party('boss',A,[{role_key:'customer'}],'Synthetic named customer');
  o.supplier=await n('a supplier','23514:sale_customer_not_a_customer',()=>sell('seller',A,{...one(),customer_id:sup}));o.unknown=await n('an unknown person','23514:sale_customer_not_a_customer',()=>sell('seller',A,{...one(),customer_id:uuid()}));
  let r=await row((await sell('seller',A,{...one(),customer_id:named})).order_id);ok(r.customer_id===named&&!r.on_credit,'a named customer, no credit: the bill is to be paid now');
  await X.set({customer_credit_allowed:true});r=await row((await sell('seller',A,{...one(),customer_id:named})).order_id);ok(r.on_credit,'credit on: the named customer may pay later');
  r=await row((await sell('seller',A,one())).order_id);ok(!r.on_credit,'never the walk-in customer');
  await F.shiftAct(A,X.S,'kash','CLOSE',{amount:'100'});SH=await F.openShift(A,X.S,'kash',X.a.CASH);await X.set({walk_in_unpaid_stops_next_sale:true});
  o.credit=[await refusal(()=>sell('seller',A,{...one(),customer_id:named})),await refusal(()=>sell('seller',A,{...one(),customer_id:named}))];ok(o.credit.join()==='OK,OK','on: a bill on credit does not stop the next sale');
  o.first=await refusal(()=>sell('seller',A,one()));o.next=await n('an unpaid walk-in sale','23514:sale_unpaid_before_next',()=>sell('seller',A,one()));o.any=await n('it stops every next sale of the drawer','23514:sale_unpaid_before_next',()=>sell('seller',A,{...one(),customer_id:named}));ok(o.first==='OK','the first one is made');
  await X.set({walk_in_unpaid_stops_next_sale:false,customer_credit_allowed:false});o.off=await refusal(()=>sell('seller',A,one()));ok(o.off==='OK','off: it does not');
});

await test('CS-09',async(o,ok)=>{
  const n=no(ok);o.currency=await n('another currency','23514:sale_currency_mismatch',()=>sell('seller',A,{...one(),currency:'XXX'}));
  await F.shiftAct(A,X.S,'kash','HOLD',{by:'boss'});o.hold=await n('a drawer on hold','23514:sale_shift_not_open',()=>sell('seller',A,one()));await F.shiftAct(A,X.S,'kash','RELEASE',{by:'owner'});
  o.released=await refusal(()=>sell('kash',A,one()));ok(o.released==='OK','released: it sells, by the cashier too');
  const old=SH;await F.shiftAct(A,X.S,'kash','CLOSE',{amount:'100'});o.closed=await n('a closed drawer','23514:sale_shift_not_open',()=>sell('seller',A,X.order(old,[[I.cake,pcs,'1']])));SH=await F.openShift(A,X.S,'kash',X.a.CASH);
});

await test('CS-10',async(o,ok)=>{
  const n=no(ok),H5=s=>'55000:HELD: '+s;
  // a second shop of the business: two shelves, none named
  const s2=await F.site(A,'owner',X.B,'Second shop'),l1=await F.location(A,'owner',s2),l2=await F.location(A,'owner',s2);await F.grantAt(A,'seller','CommitOrder',s2.scope);const sh2=await F.openShift(A,s2,'kash2',X.a.CASH);
  const q=X.order(sh2,[[I.cake,pcs,'1']]);o.from=await n('two shelves, none named',H5('SELL_FROM_MISSING: the site has 2 locations and none is named to sell from; re-entry SetSalesSettings sell_from'),()=>sell('seller',A,q));
  await X.set({sell_from:[{site_id:s2.id,location_id:l2}]});o.empty=await n('the shelf named is empty','23514:stock_negative_not_allowed',()=>sell('seller',A,q),'line 1');await X.stock(I.cake,pcs,3,30,{location_id:l2});
  const r=await sell('seller',A,q);ok((await row(r.order_id)).location_id===l2&&r.order_code.startsWith('b05cs-'+s2.id.slice(0,8))&&r.order_code.endsWith('-1'),'the shelf named; every shop counts its own numbers');
  // a second business of the same entity, built up step by step
  const Y=await F.shop(A,{boss:'boss',owner:'owner',policy:POL,name:'Synthetic second business',entity:X.E,code:'20',tz:null});await F.grantAt(A,'seller','CommitOrder',Y.S.scope);await F.profile('boss',A,Y.B,I.cake,pcs);await sleep(400);
  const shy=await F.openShift(A,Y.S,'nob',Y.a.CASH),y=()=>({...Y.order(shy,[[I.cake,pcs,'1']]),price_version_id:Y.price??uuid()});
  o.zone=await withDetail(()=>sell('seller',A,y()));ok(o.zone.startsWith(H5('BUSINESS_TIMEZONE_HELD')),'no time zone');await F.timezone(A,'owner',Y.B);
  o.list=await n('no price list',H5('PRICE_LIST_MISSING: the business has no price list in force at that time; re-entry PreparePriceList and ApprovePrice'),()=>sell('seller',A,y()));await Y.publish([[I.cake,pcs,'5']]);await Y.stock(I.cake,pcs,2,20);
  const x=await sell('seller',A,y());ok(x.net_amount==='5','then it sells, at its own price');await Y.set({walk_in_unpaid_stops_next_sale:false});o.foreign=await n('the price list of the other business','23514:sale_price_version_not_in_force',()=>sell('seller',A,{...y(),price_version_id:X.price}));
  // nothing said yet, and no account: a third business
  const Z=await F.business(A,X.E.E,'Synthetic third business'),sz=await F.site(A,'owner',Z);await F.location(A,'owner',sz);await F.grantAt(A,'seller','CommitOrder',sz.scope);const shz=await F.openShift(A,sz,'nob',Y.a.CASH);
  o.settings=await n('no settings',H5('SALES_SETTINGS_MISSING: the business has no sales settings yet; re-entry SetSalesSettings'),()=>sell('seller',A,X.order(shz,[[I.cake,pcs,'1']])));
  await F.grantAt(A,'boss','SetSalesSettings',Z.scope);await F.settings('boss',A,{business_id:Z.id,expected_revision:0,walk_in_customer_id:await F.party('boss',A)});
  o.roles=await withDetail(()=>sell('seller',A,X.order(shz,[[I.cake,pcs,'1']])));ok(o.roles===H5('ACCOUNT_ROLE_UNASSIGNED: COST_OF_GOODS has no account at that date; re-entry SetAccountRole for the legal entity or the business')+' [COST_OF_GOODS]','no account for the cost');
  // the other tenant has everything but a policy; its entity has no open period
  const W=await F.shop(B,{boss:'other',owner:'owner',policy:POL,name:'Synthetic other tenant'}),bp=await F.unit(B,'PCS','COUNT',0),bi=await F.item('other',B,'Foreign cake',bp);await F.profile('other',B,W.B,bi,bp);await sleep(400);await W.publish([[bi,bp,'5']]);await F.grantAt(B,'other','CommitOrder',W.S.scope);
  o.b={X:W,sh:await F.openShift(B,W.S,'cash3',W.a.CASH),item:bi,unit:bp};const pol=o.pol=await withDetail(()=>sell('other',B,W.order(o.b.sh,[[bi,bp,'1']])));o.def=await F.hasDefaultRoute();
  // where the chain has the default route of K-158 it serves a tenant without a setting, and the next thing missing is named: the period
  ok(o.def?!pol.includes('SALE_POLICY_HELD')&&pol!=='OK':pol.startsWith(H5('SALE_POLICY_HELD')),'no setting: '+pol.slice(0,90));globalThis.W=o.b;delete o.b;
  // an adopted setting that is not in force: HELD, and the default route of K-158 never stands in for it
  const late=await F.outOfForce(A,'CommitOrder',()=>n('its setting has ended',H5('SALE_POLICY_HELD: no approval policy is in force for CommitOrder; re-entry its settings at the tenant root'),()=>sell('seller',A,one())));o.ended=late.out;
  ok(late.ended,'the setting was adopted and is not in force');ok(await refusal(()=>sell('seller',A,one()))==='OK','in force again: the sale is made');
});

await test('CS-11',async(o,ok)=>{
  const n=no(ok),q=one(),l=q.order_lines[0],held=(k,f)=>n(k,'55000:HELD: SALE_MEMBER_HELD: CommitOrder r1 does not carry '+k+'; re-entry the card of that member',f);
  for(const k of ['subscription_id','discount_review_id'])o[k]=await held(k,()=>sell('seller',A,{...q,[k]:uuid()}));o.outside=await held('external_order_id, external_namespace_key',()=>sell('seller',A,{...q,external_order_id:'1',external_namespace_key:'x'}));
  o.quote=await held('accepted_quote_id, accepted_quote_revision, quote_acceptance_evidence_id',()=>sell('seller',A,{...q,accepted_quote_id:uuid(),accepted_quote_revision:1,quote_acceptance_evidence_id:uuid()}));
  o.lines=await held('benefit_ref, menu_selection, service_ref',()=>sell('seller',A,{...q,order_lines:[{line_key:'a',qty:'1',service_ref:uuid()},{...l,benefit_ref:uuid(),menu_selection:{}}]}));
  o.channel=await n('another channel','55000:HELD: SALE_CHANNEL_HELD: CommitOrder r1 sells over the counter only (channel COUNTER); re-entry the card of the channel',()=>sell('seller',A,{...q,channel:'ONLINE'}));
  o.delivery=await n('another delivery','55000:HELD: SALE_DELIVERY_HELD: CommitOrder r1 hands the goods over at once (delivery_method HAND_OVER); re-entry RecordDelivery',()=>sell('seller',A,{...q,delivery_method:'VAN'}));
  const line=over=>({...q,order_lines:[l,{...l,line_key:'b',...over}]});let i=0;
  for(const [k,r] of [['x',{...q,x:1}],['cash_shift_id',{...q,cash_shift_id:undefined}],['cash_shift_id',{...q,cash_shift_id:null}],['customer_id',{...q,customer_id:'me'}],['price_version_id',{...q,price_version_id:null}],['currency',{...q,currency:'xts'}],['channel',{...q,channel:''}],['delivery_method',{...q,delivery_method:5}],
    ['order_lines',{...q,order_lines:{}}],['order_lines',{...q,order_lines:[]}],['order_lines',{...q,order_lines:Array.from({length:1001},(_,z)=>({...l,line_key:'k'+z}))}],['line 2',line({x:1})],['line 2',line({line_key:'l1'})],['line 2',line({line_key:'a b'})],['line 2',line({qty:1})],['line 2',line({qty:'0'})],['line 2',line({qty:'0.0'})],
    ['line 2',line({qty:'-1'})],['line 2',line({qty:'1.1234567890123'})],['line 2',line({qty:'1'.repeat(13)})],['line 2',line({item_id:null})],['line 2',line({uom_id:'x'})],['line 2',line({requested_price:20})],['line 2',line({requested_price:null})],['line 2',line({requested_price:'-1'})],['line 2',{...q,order_lines:[l,5]}]]){
    const d=await withDetail(()=>sell('seller',A,r));o['r'+(++i)]=d;ok(d===INVALID+' ['+k+']',i+': names '+k);}
  for(const r of [[],'x',5]){const x=await nw(()=>sell('seller',A,r));ok(x.out===INVALID&&empty(x.changed),'not a request: 23514');}
});

await test('CS-12',async(o,ok)=>{
  const q=one(),wrong={cash_shift_id:SH,x:1};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.commit_order(${S('seller')},${A.T}::uuid,${tx.json(q)},${key('u')})`),UNBOUND],['no_grant',()=>sell('nob',A,wrong),AUTH],['boss_without_a_grant',()=>sell('boss',A,q),AUTH],['unknown_shift',()=>sell('seller',A,{...q,cash_shift_id:uuid()}),AUTH],
    ['foreign_tenant',()=>sell('other',A,q),AUTH],['foreign_shift',()=>sell('seller',A,{...q,cash_shift_id:globalThis.W.sh}),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want);}
  const s2=await admin`SELECT s.id FROM pay.cash_shift s WHERE s.tenant_id=${A.T} AND s.site_id<>${X.S.id} LIMIT 1`;o.other_shop=await refusal(()=>sell('seller2',A,{...q,cash_shift_id:s2[0].id}));ok(o.other_shop===AUTH,'a grant at one shop is no grant at another');
});

await test('CS-13',async(o,ok)=>{
  const k=key('s'),q=one(),a=await sell('seller',A,q,k);
  const x=await nw(async()=>{const r=await sell('seller',A,{...q,order_lines:[{...q.order_lines[0],qty:'1.000'}]},k);ok(r.replayed&&r.order_id===a.order_id&&r.order_code===a.order_code&&r.net_amount===a.net_amount&&r.command_receipt_id===a.command_receipt_id&&String(r.audit_seq)===String(a.audit_seq),'the same sale again: the stored result');});ok(x.out==='OK'&&effect(x.changed)===NONE,'the replay moves nothing');
  o.changed=await refusal(()=>sell('seller',A,order([[I.cake,pcs,'2']]),k));o.actor=await refusal(()=>sell('seller2',A,q,k));ok(o.changed==='23505:idempotency_key_reused_with_different_payload'&&o.actor==='23505:idempotency_key_reused_by_another_actor','another sale or person under the key');
  await X.publish(LIST.filter(l=>l[0]!==I.aside));const k2=key('r'),q2=one();o.one_key=(await Promise.all([1,2,3].map(()=>sell('seller',A,q2,k2).then(r=>r.replayed?'replay':'sold',fmt)))).sort();ok(o.one_key.join()==='replay,replay,sold','three at once with one key: one sale');
  // a second drawer in the same shop, so the two sales meet at the goods and at the number, not at the drawer
  const sh2=await F.openShift(A,X.S,'nob',X.a.CASH);const last=s=>X.order(s,[[I.last,pcs,'1']]);o.last=(await Promise.all([refusal(()=>sell('seller',A,last(SH))),refusal(()=>sell('seller2',A,last(sh2)))])).sort();ok(o.last.join()==='23514:stock_negative_not_allowed,OK','the last piece is sold once');
  await Promise.all(Array.from({length:12},(_,i)=>sell(i%2?'seller':'seller2',A,X.order(i%2?SH:sh2,[[i%3?I.cake:I.sweet,i%3?pcs:kg,'1']]))));
  const c=await admin`SELECT array_agg(code_no::int ORDER BY code_no) n, count(DISTINCT order_code)::int d FROM com.customer_order WHERE site_id=${X.S.id}`;o.numbers=c[0].n.length;ok(c[0].n.every((v,i)=>v===i+1)&&c[0].d===c[0].n.length,'numbers without gaps, also after refused and parallel sales');
});

await test('CS-14',async(o,ok)=>{
  const race=async(hold,later)=>{const s=F.session();let done=null,p;try{await s.begin(async tx=>{await hold(tx);p=later().then(()=>{done='OK';},e=>{done=fmt(e);});o.w=await F.waiting();if(done)throw new Error('it did not wait: '+done);});await p;return done;}finally{await s.end();}};
  const inSession=(tx,who,q)=>tx`SELECT set_config('c10.aud_tenant',${A.T},true)`.then(()=>sell(who,A,q,key('h'),tx.savepoint?{begin:f=>tx.savepoint(f)}:tx));
  o.settings=await race(tx=>tx`SELECT pg_advisory_xact_lock(hashtextextended(${'com.sales_setting:'+A.T+':'+X.B.id},0))`,()=>sell('seller',A,one()));ok(o.settings==='OK','a sale waits for a settings change');
  o.price=await race(tx=>tx`SELECT pg_advisory_xact_lock(hashtextextended(${'com.price_rule:'+A.T+':'+X.B.scope},0))`,()=>sell('seller',A,one()));ok(o.price==='OK','and for an approval');
  const old=one();o.drawer=await race(async tx=>{const occ=await F.occurrence(A);await tx`SELECT api._record_cash_shift_action(${A.T}::uuid,${occ}::uuid,${P.kash}::uuid,${tx.json({site_id:X.S.id,custodian_id:P.kash,action:'CLOSE',actual_at:iso(-1),counted_amount:'100',currency:'XTS',evidence_id:await F.proof(A)})}::jsonb,'{}'::jsonb)`;},()=>sell('seller',A,old));
  ok(o.drawer==='23514:sale_shift_not_open','and a drawer that is being closed takes no more sales');SH=await F.openShift(A,X.S,'kash',X.a.CASH);delete o.w;void inSession;
});

await test('CS-15',async(o,ok)=>{
  for(const t of ['com.customer_order','com.order_line']){for(const s of [`UPDATE ${t} SET id=id`,`DELETE FROM ${t}`,`TRUNCATE ${t} CASCADE`]){const x=await refusal(()=>admin.begin(tx=>tx.unsafe(s)));o[s]=x;ok(x!=='OK',s+': refused');}
    const x=await refusal(()=>admin.begin(tx=>tx.unsafe(`INSERT INTO ${t} SELECT * FROM ${t} LIMIT 1`)));ok(x.startsWith('55000:HELD: '+t+' is produced only by its B05 command'),t+': no other producer');}
  o.open_item=await refusal(()=>F.inside(A.T,tx=>tx`INSERT INTO fin.open_item SELECT * FROM fin.open_item LIMIT 1`));ok(o.open_item.startsWith('55000:HELD: fin.open_item is produced only by'),'the flag of the open items is not left on');
  const seen=await F.inside(B.T,tx=>tx`SELECT (SELECT count(*)::int FROM com.customer_order) o, (SELECT count(*)::int FROM com.order_line) l`);ok(seen[0].o===0&&seen[0].l===0,'the other tenant sees nothing');
  o.back=(await admin`SELECT api._reversible_stock_sources() s`)[0].s;ok(!o.back.some(s=>s.startsWith('com.')),'a sale does not go back by ReverseMovement');
});

await test('CS-17',async(o,ok)=>{
  // a business whose day is never the UTC day at this hour
  const tz=new Date().getUTCHours()>=11?'Pacific/Kiritimati':'Pacific/Pago_Pago',Y=await F.shop(A,{boss:'boss',owner:'owner',policy:POL,name:'Synthetic far shop',entity:X.E,code:'70',tz});
  await F.profile('boss',A,Y.B,I.cake,pcs);await sleep(400);await Y.stock(I.cake,pcs,20,100);await Y.publish([[I.cake,pcs,'10']]);await F.grantAt(A,'seller2','CommitOrder',Y.S.scope);
  const old=Y.walkIn,next=await F.party('boss',A,[{role_key:'customer'}],'Synthetic new walk-in'),named=await F.party('boss',A,[{role_key:'customer'}],'Synthetic regular');await Y.set({walk_in_customer_id:next,customer_credit_allowed:true,walk_in_unpaid_stops_next_sale:false});
  const sh=await F.openShift(A,Y.S,'boss',Y.a.CASH),buy=async c=>row((await sell('seller2',A,Y.order(sh,[[I.cake,pcs,'1']],{customer_id:c}))).order_id);
  o.credit=[];for(const c of [next,old,named])o.credit.push((await buy(c)).on_credit);ok(o.credit.join()==='false,false,true','the walk-in customer of today, the one of before, a named customer');
  await Y.set({walk_in_unpaid_stops_next_sale:true});o.next=await refusal(()=>buy(named));ok(o.next==='23514:sale_unpaid_before_next','the bill of the former one is to be paid now, like every walk-in bill');
  const [d]=await admin`SELECT i.due_date::text due, (c.sold_at AT TIME ZONE ${tz})::date::text own, (c.sold_at AT TIME ZONE 'UTC')::date::text utc FROM com.customer_order c JOIN fin.open_item i ON i.id=c.open_item_id WHERE c.customer_id=${named} AND c.site_id=${Y.S.id}`;o.day=d;ok(d.due===d.own&&d.own!==d.utc,'due on the day of the business');
});

await test('CS-18',async(o,ok)=>{
  const Y=o.y=await F.shop(A,{boss:'boss',owner:'owner',policy:POL,name:'Synthetic average shop',entity:X.E,code:'80'});delete o.y;await F.profile('boss',A,Y.B,I.cake,pcs);await sleep(400);await Y.publish([[I.cake,pcs,'20']]);
  await F.grantAt(A,'seller2','CommitOrder',Y.S.scope);await Y.set({walk_in_unpaid_stops_next_sale:false});const sh=await F.openShift(A,Y.S,'boss',Y.a.CASH);
  const cost=async q=>{const b=+await F.balance(Y.a.COST_OF_GOODS);await sell('seller2',A,Y.order(sh,[[I.cake,pcs,q]]));return +await F.balance(Y.a.COST_OF_GOODS)-b;},left=async()=>[await F.onHand(I.cake,Y.L),+await F.balance(Y.a.INVENTORY)].join();
  await Y.stock(I.cake,pcs,10,100);await Y.stock(I.cake,pcs,30,200);o.a=await cost('4');ok(o.a===30&&await left()==='36,270','10 for 100 and 30 for 200: 7.50 each, 4 sold cost 30');
  await Y.stock(I.cake,pcs,4,90);o.b=await cost('10');ok(o.b===90&&await left()==='30,270','4 more for 90: 9 each, 10 sold cost 90, 30 left worth 270');
  o.c=await cost('30');ok(o.c===270&&await left()==='0,0','the last one takes the last of the value');
});

await test('CS-16',async(o,ok)=>{
  const [t]=await admin`SELECT trim_scale(sum(gross_amount))::text g, trim_scale(sum(discount_amount))::text d, trim_scale(sum(net_amount))::text n, count(*)::int c FROM com.customer_order WHERE business_id=${X.B.id}`;o.orders=t;
  const b={};for(const k of ['SALES_REVENUE','SALES_DISCOUNT','CUSTOMER_RECEIVABLE','COST_OF_GOODS','INVENTORY','EQUITY','CASH'])b[k]=await F.balance(X.a[k]);o.books=b;
  ok(-b.SALES_REVENUE===+t.g&&+b.SALES_DISCOUNT===+t.d&&+b.CUSTOMER_RECEIVABLE===+t.n&&+b.CASH===0,'income, discount and receivable are the orders');
  const [l]=await admin`SELECT trim_scale(sum(l.gross_amount))::text g, trim_scale(sum(l.net_amount))::text n FROM com.order_line l JOIN com.customer_order o ON o.id=l.order_id WHERE o.business_id=${X.B.id}`;ok(l.g===t.g&&l.n===t.n,'the lines add up to the orders');
  const [v]=await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=a.id THEN c.amount ELSE -c.amount END),0))::text v FROM fin.cost_layer c JOIN inv.movement m ON m.id=c.movement_id JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) JOIN org.location p ON p.id=a.location_id JOIN org.site s ON s.id=p.site_id WHERE s.business_id=${X.B.id}`.catch(e=>[{v:fmt(e)}]);o.layers=v.v;
  ok((+b.INVENTORY).toFixed(8)===(-b.EQUITY-b.COST_OF_GOODS).toFixed(8),'what came in is on the shelf or in the cost of goods');
  const [z]=await admin`SELECT count(*)::int n FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY 1 HAVING sum(debit_base)<>sum(credit_base) OR count(*)<2) q`;ok(z.n===0,'every journal balances');
});

await test('CS-19',async(o,ok)=>{
  for(const s of ['api.ui_sales_counter(text,uuid,uuid,uuid,uuid,text)','api.ui_sales_report(text,uuid,uuid,uuid,uuid,text,timestamptz,integer,text)','api.ui_sale(text,uuid,uuid,uuid)']){const f=await F.fn(s);ok(f.def&&f.owner==='c10_definer'&&f.cfg.includes('search_path=pg_catalog, pg_temp')&&f.app&&!f.pub,s+': definer-owned, pinned search_path');}
  const day=(who,T,scope)=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${T}::uuid,${scope}::uuid,${X.B.id}::uuid,NULL::uuid,'daily_sales',NULL::timestamptz,0,NULL::text) r`).then(r=>r[0].r);
  const rows=(await day('boss',A.T,X.B.scope)).rows,sum=k=>rows.reduce((n,r)=>n+Math.round(+r[k]*100),0)/100;o.day=rows;
  ok(rows.length>=1&&sum('gross')===-(await F.balance(X.a.SALES_REVENUE))&&sum('discount')===+(await F.balance(X.a.SALES_DISCOUNT))&&sum('owed')===+(await F.balance(X.a.CUSTOMER_RECEIVABLE)),'sold, discount and owed are the balances of the ledger');
  o.foreign=[await refusal(()=>day('other',B.T,B.R)),await refusal(()=>day('other',A.T,X.B.scope)),await refusal(()=>as('other',tx=>tx`SELECT api.ui_sale(${S('other')},${B.T}::uuid,${B.R}::uuid,${O1.order_id}::uuid)`))];ok(o.foreign.every(x=>x===AUTH),'another tenant reads nothing, by its own place or by this one');
});

await test('CS-20',async(o,ok)=>{
  const q=order([[I.cake,pcs,'1']]);await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');let x;try{x=await nw(()=>sell('seller',A,q));}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.out=x.out;ok(x.out===AUTH&&effect(x.changed)===NONE,'the marker is not live: the drawer itself is out of sight, nothing written');ok(await refusal(()=>sell('seller',A,q))==='OK','live again: the same sale is made');
});

await F.integrity({'B5-3-INT-01':['CS-02','CS-16'],'B5-3-INT-02':['CS-13'],'B5-3-INT-03':['CS-15'],'B5-3-INT-04':['CS-10'],'B5-3-INT-05':['CS-15'],'B5-3-INT-06':['CS-02','CS-07'],'B5-3-INT-07':['CS-05'],'B5-3-INT-08':['CS-07'],'B5-3-INT-09':['CS-06'],
  'B5-3-INT-10':['CS-01','CS-15'],'B5-3-INT-11':['CS-12'],'B5-3-INT-12':['CS-02','CS-13'],'B5-3-INT-13':['CS-20'],'B5-3-INT-14':['CS-18'],'B5-3-INT-15':['CS-07'],'B5-3-INT-16':['CS-19'],'B5-3-INT-17':['CS-19'],'B5-3-INT-18':['CS-16','CS-19']});
await finish('b05_counter_sale_postgres');
