// What the sales screens read (migration 164 PLACEHOLDER; Center H-21.4 R4, H-21.12, K-152 (6), K-155), receipt key b05_sales_reads_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Sales and payments are made by CommitOrder (162) and
// RecordCashTender (163), the drawers by the private shift engine of 156 (its public command is C10-PURCHASE's).
//   SR-01  structure: four reads, definer-owned, for the application writer only; they change nothing.
//   SR-02  the counter tells what a sale needs, and a sale made of exactly that is accepted.
//   SR-03  the counter names what is missing, one by one, until nothing is.
//   SR-04  the bills not paid here and the drawers; no drawer cash and no stock quantity is told.
//   SR-05  sales, dues and payments, row by row.
//   SR-06  the day: sold, taken in, owed and cost equal the ledger; a payment of an older sale counts on the day it is taken in; the business's own day.
//   SR-07  one sale with its lines and payments.
//   SR-08  who reads: the exact scope, the right action, another business, another tenant, unknown things.
//   SR-09  paging: 501 sales in two pages, a snapshot, a report that changed; a day of 501 sales; malformed requests.
//   SR-11  the setup of a business: its lists, the lines of one, what it sells and in which units, its settings; each part only for who may see it.
//   SR-13  more customers than a list holds: the read says how many are left out, and a name finds them; who may owe; a list that was replaced; unpaid sales
//          of a drawer before it is counted.
//   SR-10  (runs first) without the live synthetic marker every read is HELD, never empty.
// Usage: node tests/b05-sales-reads-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,empty,iso,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05sr',['boss','kash','kash2','books','nob','other']),database=process.argv[4];
const {admin,w,P,S,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05sr'),AUTH='42501:authority held';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','kash','kash2','books','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,{sell,tender}=F;
const counter=(who,X,scope,b,s,find=null)=>as(who,tx=>tx`SELECT api.ui_sales_counter(${S(who)},${X.T}::uuid,${scope}::uuid,${b}::uuid,${s}::uuid,${find}::text) r`).then(r=>r[0].r);
const report=(who,X,scope,b,s,name,{as_of=null,page=0,snapshot=null}={})=>as(who,tx=>tx`SELECT api.ui_sales_report(${S(who)},${X.T}::uuid,${scope}::uuid,${b}::uuid,${s}::uuid,${name},${as_of}::timestamptz,${page}::integer,${snapshot}::text) r`).then(r=>r[0].r);
const sale=(who,X,scope,id)=>as(who,tx=>tx`SELECT api.ui_sale(${S(who)},${X.T}::uuid,${scope}::uuid,${id}::uuid) r`).then(r=>r[0].r);
const setup5=(who,X,scope,b,id=null,find=null)=>as(who,tx=>tx`SELECT api.ui_sales_setup(${S(who)},${X.T}::uuid,${scope}::uuid,${b}::uuid,${id}::uuid,${find}::text) r`).then(r=>r[0].r);
const drawers=(who,X,scope,b,s)=>as(who,tx=>tx`SELECT api.ui_cash_drawers(${S(who)},${X.T}::uuid,${scope}::uuid,${b}::uuid,${s}::uuid) r`).then(r=>r[0].r);
const quiet=async(ok,label,f)=>{let r;const x=await nw(async()=>{r=await f();});ok(x.out==='OK'&&empty(x.changed),label+' changes nothing ('+x.out+')');return r;};

// the tenant's own Owner is the person who set it up (114); the suite's worlds are built without that step, so it is said here
for(const X of [A,B])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${X.T}`;});
await test('SR-10',async(o,ok)=>{
  for(const [k,f] of [['counter',()=>counter('owner',A,A.R,null,null)],['report',()=>report('owner',A,A.R,null,null,'sales')],['sale',()=>sale('owner',A,A.R,null)],['setup',()=>setup5('owner',A,A.R,null)],['drawers',()=>drawers('owner',A,A.R,null,null)]]){
    const x=await nw(f);o[k]=x.out;ok(x.out.startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED')&&empty(x.changed),k+': no live marker, no answer');}
});
await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const X of [A,B])for(const a of ['CreateSite','CreateLocation'])await X.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty']){await A.grant('boss',a);await B.grant('other',a);}
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL});
const cake=await F.item('boss',A,'Synthetic cake',pcs),bun=await F.item('boss',A,'Synthetic bun',pcs);
for(const i of [cake,bun])await F.profile('boss',A,X.B,i,pcs);await sleep(400);await X.stock(cake,pcs,5000,20000);await X.stock(bun,pcs,1000,1000);await X.publish([[cake,pcs,'10.50'],[bun,pcs,'3']]);
for(const k of ['kash','kash2'])for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,k,a,X.S.scope);
await F.grantAt(A,'books','PostJournal',X.B.scope);
// PostJournal is K-1 HELD, so nobody reads by it yet; it is promoted inside this throwaway database only
const [pj]=await admin`SELECT handler h, handler_migration m, state s FROM iam.grantable_action WHERE action_key='PostJournal'`;if(pj.s==='HELD')await admin`SELECT iam._promote_grantable_action('PostJournal',${pj.h},${pj.m},'999')`;
const SH=await F.openShift(A,X.S,'kash',X.a.CASH,'100'),SH2=await F.openShift(A,X.S,'kash2',X.a.CASH,'250');
const RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const mine=(name,o)=>report('kash',A,X.S.scope,X.B.id,X.S.id,name,o),whole=(name,o)=>report('owner',A,A.R,X.B.id,null,name,o);
const bill=(lines,over={},shift=SH,who='kash')=>sell(who,A,X.order(shift,lines,over));
const pay=(id,amount,shift=SH,who='kash',over={})=>tender(who,A,{cash_shift_id:shift,order_id:id,amount:String(amount),currency:'XTS',actual_at:iso(),...over});

await test('SR-01',async(o,ok)=>{
  o.fn=(await admin`SELECT p.proname n, p.prosecdef d, pg_get_userbyid(p.proowner) w, 'search_path=pg_catalog, pg_temp'=ANY(p.proconfig) c, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
    has_function_privilege('c10_app_reader',p.oid,'EXECUTE') OR EXISTS(SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0) other FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname IN ('ui_sales_counter','ui_sales_report','ui_sale','ui_sales_setup','ui_cash_drawers') ORDER BY 1`);
  ok(o.fn.length===5&&o.fn.every(f=>f.d&&f.w==='c10_definer'&&f.c&&f.app&&!f.other),'definer-owned, pinned search_path, EXECUTE for the application writer only');
  for(const [k,f] of [['counter',()=>counter('kash',A,X.S.scope,null,null)],['report',()=>report('kash',A,X.S.scope,null,null,'sales')],['sale',()=>sale('kash',A,X.S.scope,null)],['setup',()=>setup5('boss',A,X.B.scope,null)]]){const r=await quiet(ok,k,f);ok(r.complete===false,k+': a probe names nothing and reads nothing');}
});

await test('SR-02',async(o,ok)=>{
  await X.set({max_discount_percent:'10',customer_credit_allowed:true});
  const c=o.c=await quiet(ok,'the counter',()=>counter('kash',A,X.S.scope,X.B.id,X.S.id));
  ok(c.complete&&c.missing.length===0,'nothing is missing');ok(c.walk_in.id===X.walkIn&&c.customers.length===1&&c.customers[0].id===RAHIM,'the walk-in customer apart, the others by name');
  ok(JSON.stringify(c.settings)===JSON.stringify({max_discount_percent:'10',customer_credit_allowed:true,cash_only_into_own_drawer:true,walk_in_unpaid_stops_next_sale:true})||Object.keys(c.settings).length===5&&c.settings.customer_advance_allowed===true,'the options (the fifth with 177)');
  ok(c.settings.max_discount_percent==='10'&&c.settings.customer_credit_allowed===true&&c.settings.cash_only_into_own_drawer===true&&c.settings.walk_in_unpaid_stops_next_sale===true,'as they are set');
  ok(c.price_list.id===X.price&&c.price_list.lines.map(l=>[l.item_id,l.unit_price,l.unit,l.on_sale].join()).join('|')===[[cake,'10.5','PCS',true].join(),[bun,'3','PCS',true].join()].join('|'),'the list in force, line by line');
  const l=c.price_list.lines[0],d=c.drawers.find(x=>x.mine);
  const r=await sell('kash',A,{customer_id:c.walk_in.id,price_version_id:c.price_list.id,cash_shift_id:d.cash_shift_id,currency:c.price_list.currency,channel:'COUNTER',delivery_method:'HAND_OVER',order_lines:[{line_key:'1',item_id:l.item_id,uom_id:l.uom_id,qty:'2'}]});
  ok(r.net_amount==='21','a sale made of what the counter told is accepted');o.first=r.order_id;
  const u=o.u=(await counter('kash',A,X.S.scope,X.B.id,X.S.id));ok(u.unpaid_count===1&&u.unpaid[0].order_id===r.order_id&&u.unpaid[0].owed==='21'&&u.unpaid[0].cash_shift_id===SH&&!u.unpaid[0].on_credit,'and it is now the bill to be paid');
  await pay(u.unpaid[0].order_id,u.unpaid[0].owed);ok((await counter('kash',A,X.S.scope,X.B.id,X.S.id)).unpaid_count===0,'paid: no bill left');
  await F.setProfile('boss',A,{business_id:X.B.id,item_id:bun,expected_revision:1,effective_from:iso(100),roles:['SELLABLE'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',
    expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:pcs,purchase_uom_id:pcs,sales_uom_id:pcs});await sleep(200);
  ok((await counter('kash',A,X.S.scope,X.B.id,X.S.id)).price_list.lines[1].on_sale===false,'an item no longer for sale is marked on the list');
});

await test('SR-03',async(o,ok)=>{
  const E={E:X.E.E,L:X.E.L},Bz=await F.business(A,E.E,'Synthetic new shop'),s=await F.site(A,'owner',Bz),look=async()=>(await counter('owner',A,A.R,Bz.id,s.id)).missing;
  for(const a of ['SetSalesSettings','PreparePriceList','ApprovePrice','SetBusinessItemProfile'])await F.grantAt(A,'boss',a,Bz.scope);
  o.m=[await look()];ok(['SALES_SETTINGS_MISSING','PRICE_LIST_MISSING','BUSINESS_TIMEZONE_HELD','ACCOUNT_ROLE_UNASSIGNED:COST_OF_GOODS','ACCOUNT_ROLE_UNASSIGNED:SALES_REVENUE','ACCOUNT_ROLE_UNASSIGNED:CUSTOMER_RECEIVABLE'].every(k=>o.m[0].includes(k))&&o.m[0].length===6,'everything a new business lacks, by name');
  const loc=await F.location(A,'owner',s);await F.location(A,'owner',s);await F.timezone(A,'owner',Bz);const walk=await F.party('boss',A);await F.settings('boss',A,{business_id:Bz.id,expected_revision:0,walk_in_customer_id:walk});
  o.m.push(await look());ok(!o.m[1].includes('SALES_SETTINGS_MISSING')&&!o.m[1].includes('BUSINESS_TIMEZONE_HELD')&&o.m[1].includes('SELL_FROM_MISSING'),'two stores and none chosen');
  await F.settings('boss',A,{business_id:Bz.id,expected_revision:1,sell_from:[{site_id:s.id,location_id:loc}]});
  for(const k of ['COST_OF_GOODS','CUSTOMER_RECEIVABLE','SALES_REVENUE'])await F.role('boss',A,E,k,X.a[k],{business_id:Bz.id,effective_from:iso(300)});
  await F.profile('boss',A,Bz,cake,pcs);await sleep(400);const d=await F.prepare('boss',A,{scope_id:Bz.scope,expected_revision:0,lines:[{item_id:cake,uom_id:pcs,unit_price:'9'}]});await F.approve('boss',A,{scope_id:Bz.scope,price_rule_id:d.price_rule_id,proof_id:d.proof_id,effective_from:iso(-1000)});
  o.m.push(await look());ok(o.m[2].length===0,'nothing is missing any more');
  await F.settings('boss',A,{business_id:Bz.id,expected_revision:2,max_discount_percent:'5'});o.m.push(await look());ok(o.m[3].join()==='ACCOUNT_ROLE_UNASSIGNED:SALES_DISCOUNT','a discount needs its account');
});

await test('SR-04',async(o,ok)=>{
  const b=await bill([[cake,pcs,3]],{customer_id:RAHIM});await pay(b.order_id,'11.5');const a=await bill([[cake,pcs,1]]);
  const c=o.c=await counter('kash',A,X.S.scope,X.B.id,X.S.id);ok(c.unpaid.map(u=>[u.order_id,u.net,u.owed,u.on_credit].join()).join('|')===[[a.order_id,'10.5','10.5',false].join(),[b.order_id,'31.5','20',true].join()].join('|'),'the walk-in bill first, then the bill on credit with what is left');
  ok(c.drawers.length===2&&c.drawers[0].cash_shift_id===SH&&c.drawers[0].mine&&!c.drawers[1].mine,'both drawers of the shop, one\'s own first');
  ok(!/"(cash|expected|opening|opening_amount|counted|on_hand|quantity|custodian_id|cost)"/.test(JSON.stringify(c)),'no cash of a drawer, no stock quantity, no custodian');
  await pay(a.order_id,'10.5');await F.shiftAct(A,X.S,'kash2','HOLD',{by:'boss'});const h=(await counter('kash2',A,X.S.scope,X.B.id,X.S.id)).drawers.find(d=>d.mine);ok(h.state==='HELD','a drawer on hold is shown as such');
  await F.shiftAct(A,X.S,'kash2','RELEASE',{by:'owner'});o.ids=[a.order_id,b.order_id];
});

await test('SR-05',async(o,ok)=>{
  const free=await bill([[cake,pcs,1,'9.45']]);await pay(free.order_id,'9.45');
  const s=o.s=await quiet(ok,'the sales',()=>mine('sales'));const stored=await admin`SELECT id, order_code c, trim_scale(net_amount)::text n FROM com.customer_order WHERE site_id=${X.S.id} ORDER BY sold_at DESC, id`;
  ok(s.rows.map(r=>r.id+r.order_code+r.net).join()===stored.map(r=>r.id+r.c+r.n).join()&&s.rows.length===4,'every sale, the newest first');
  ok(s.rows[0].gross==='10.5'&&s.rows[0].discount==='1.05'&&s.rows[0].net==='9.45'&&s.rows[0].state==='PAID'&&s.rows[0].site_label==='Synthetic shop'&&s.rows[0].customer_label==='Synthetic walk-in customer','the discount and the state of a paid sale');
  const d=o.d=await mine('customer_dues');ok(d.rows.length===1&&d.rows[0].customer_id===RAHIM&&d.rows[0].paid==='11.5'&&d.rows[0].owed==='20'&&d.rows[0].state==='PARTIAL','one bill is still owed');
  const p=o.p=await mine('customer_payments');const al=await admin`SELECT x.id, trim_scale(x.amount)::text a FROM fin.open_item_allocation x JOIN com.customer_order c ON c.open_item_id=x.open_item_id JOIN pay.tender t ON t.id=x.tender_id WHERE c.site_id=${X.S.id} ORDER BY t.actual_at DESC, x.id`;
  ok(p.rows.map(r=>r.id+r.amount).join()===al.map(r=>r.id+r.a).join()&&p.rows.length===4,'every payment, bill by bill');
  ok((await F.balance(X.a.CUSTOMER_RECEIVABLE,X.S.id))===d.rows[0].owed,'what the list says is owed is the balance of the account');
  for(const n of ['sales','customer_dues','customer_payments'])ok(JSON.stringify((await whole(n)).rows)===JSON.stringify((await mine(n)).rows),n+': the Owner sees the same rows over the whole business');
});

await test('SR-06',async(o,ok)=>{
  const day=(await admin`SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date::text d`)[0].d,r=o.r=(await quiet(ok,'the day',()=>whole('daily_sales'))).rows;
  ok(r.length===1&&r[0].day===day,'one day, the day in Dhaka');const z=r[0],bal=async k=>Number(await F.balance(X.a[k],X.S.id));
  ok(Number(z.gross)===-(await bal('SALES_REVENUE'))&&Number(z.discount)===await bal('SALES_DISCOUNT')&&Number(z.cost)===await bal('COST_OF_GOODS')&&Number(z.owed)===await bal('CUSTOMER_RECEIVABLE')&&Number(z.received)===await bal('CASH'),'gross, discount, cost, owed and received are the balances of their accounts');
  ok(z.orders===4&&Number(z.net)===Number(z.gross)-Number(z.discount)&&Math.abs(Number(z.net)-Number(z.received)-Number(z.owed))<1e-9,'net = gross - discount = received + owed');
  const b=o.b=(await report('books',A,X.B.scope,X.B.id,null,'daily_sales')).rows[0];ok(b.cost===z.cost,'who keeps the books sees the cost');
  const m=o.m=(await report('boss',A,X.B.scope,X.B.id,null,'daily_sales')).rows[0];ok(!('cost' in m)&&m.net===z.net,'who sets the sales settings sees the day, not the cost');
  // an older sale, moved to yesterday inside this throwaway database, is paid today
  const old=await bill([[cake,pcs,2]],{customer_id:RAHIM});await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE com.customer_order SET code_prefix=left(code_prefix,-6)||to_char((now() AT TIME ZONE 'Asia/Dhaka')::date-1,'YYMMDD'), order_code='OLD-1' WHERE id=${old.order_id}`;});
  await pay(old.order_id,'5');const two=o.two=(await whole('daily_sales')).rows;ok(two.length===2&&two[0].day===day&&two[1].orders===1&&two[1].net==='21'&&two[1].received==='0'&&two[1].owed==='16','yesterday: one sale, nothing taken in, 16 still owed');
  ok(Number(two[0].received)===Number(z.received)+5&&two[0].net===z.net,'the money is counted today, the sale is not');const sum=k=>two.reduce((n,x)=>n+Number(x[k]),0);ok(sum('net')===sum('received')+sum('owed'),'over all days: sold = received + owed');
});

await test('SR-07',async(o,ok)=>{
  const s=await bill([[cake,pcs,2,'10']],{customer_id:RAHIM});await pay(s.order_id,'7');await pay(s.order_id,'13');
  const r=o.r=await quiet(ok,'one sale',()=>sale('kash',A,X.S.scope,s.order_id));ok(r.order_code===s.order_code&&r.gross==='21'&&r.discount==='1'&&r.net==='20'&&r.owed==='0'&&r.customer_label==='Synthetic Rahim','the head');
  ok(r.lines.length===1&&r.lines[0].item_label==='Synthetic cake'&&r.lines[0].qty==='2'&&r.lines[0].unit==='PCS'&&r.lines[0].unit_price==='10.5'&&r.lines[0].discount==='1'&&r.lines[0].net==='20','the line');
  ok(r.payments.map(p=>p.amount).join()==='7,13','both payments in order');for(const [who,sc] of [['owner',A.R],['books',X.B.scope]])ok(JSON.stringify({...await sale(who,A,sc,s.order_id),as_of:r.as_of})===JSON.stringify(r),who+' sees the same');o.id=s.order_id;
});

await test('SR-08',async(o,ok)=>{
  const Y=await F.shop(A,{boss:'boss',owner:'owner',policy:POL,name:'Synthetic second business',entity:X.E,code:'20'});for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,'kash2',a,Y.S.scope);
  const [any]=await admin`SELECT id FROM com.customer_order LIMIT 1`,no=async(label,f)=>{const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),label+': authority held'+(x.out===AUTH?'':' (got '+x.out+')'));};
  await no('nobody, the counter',()=>counter('nob',A,X.S.scope,X.B.id,X.S.id));await no('nobody, the sales',()=>report('nob',A,X.S.scope,X.B.id,X.S.id,'sales'));await no('nobody, a sale',()=>sale('nob',A,X.S.scope,any.id));
  await no('a seller, another shop through his own scope',()=>counter('kash',A,X.S.scope,Y.B.id,Y.S.id));await no('a seller, the scope of another shop',()=>counter('kash',A,Y.S.scope,Y.B.id,Y.S.id));
  await no('a seller, the whole business',()=>report('kash',A,X.S.scope,X.B.id,null,'sales'));await no('a seller, the day',()=>mine('daily_sales'));await no('the books, one shop through the business',()=>report('books',A,X.B.scope,X.B.id,X.S.id,'sales'));
  await no('the books, the counter',()=>counter('books',A,X.B.scope,X.B.id,X.S.id));await F.grantAt(A,'books','CommitOrder',X.B.scope);await no('a seller allowed at the whole business, one shop through it',()=>counter('books',A,X.B.scope,X.B.id,X.S.id));await no('a seller of another shop, this sale',()=>sale('kash2',A,Y.S.scope,any.id));await no('an unknown sale',()=>sale('kash',A,X.S.scope,uuid()));
  await no('an unknown report',()=>mine('everything'));await no('no report',()=>mine(null));await no('a shop of another business',()=>report('owner',A,A.R,X.B.id,Y.S.id,'sales'));await no('the counter without a shop',()=>counter('owner',A,A.R,X.B.id,null));
  await no('another tenant, its own root',()=>report('other',B,B.R,X.B.id,null,'sales'));await no('the Owner of another tenant',()=>report('owner',B,B.R,X.B.id,null,'sales'));await no('another tenant, this one',()=>counter('other',A,X.S.scope,X.B.id,X.S.id));
  ok((await report('owner',A,A.R,Y.B.id,null,'sales')).rows.length===0&&(await report('owner',A,A.R,Y.B.id,null,'daily_sales')).rows.length===0,'a business without a sale: an empty list, and it is complete');
});

await test('SR-11',async(o,ok)=>{
  const box=await F.unit(A,'BOX','COUNT',0);await as('boss',tx=>tx`SELECT * FROM api.publish_conversion(${S('boss')},${A.T}::uuid,${tx.json({from_uom_id:box,to_uom_id:pcs,numerator:'12',denominator:'1',rounding:'HALF_EVEN',effective_from:iso(-1000),item_id:cake})},${'cv-'+uuid()})`);
  const s=o.s=await quiet(ok,'the setup',()=>setup5('boss',A,X.B.scope,X.B.id));
  ok(s.complete&&s.currency==='XTS'&&s.price_scope_id===X.B.scope&&s.shown===X.price&&s.lists.find(l=>l.price_rule_id===X.price).state==='IN_FORCE','the list in force is shown without being asked for');
  ok(s.lines.map(l=>[l.item_id,l.unit_price,l.unit].join()).join('|')===[[cake,'10.5','PCS'].join(),[bun,'3','PCS'].join()].join('|'),'its lines');
  ok(s.items.length===1&&s.items[0].item_id===cake&&s.items[0].units.map(u=>u.unit+':'+u.usual).join()==='PCS:true,BOX:false','only what the business sells now, its usual unit first, and every unit that can be counted in it');
  ok(s.settings.walk_in_customer_id===X.walkIn&&s.settings.customers.some(c=>c.id===RAHIM)&&s.settings.sites[0].locations.length===1&&s.settings.sites[0].location_id===X.L&&s.settings.sites[0].chosen===false,'the settings, the customers and where each shop sells from');
  const draft=await F.prepare('boss',A,{scope_id:X.B.scope,expected_revision:s.lists.find(l=>l.price_rule_id===X.price).revision,lines:[{item_id:s.items[0].item_id,uom_id:s.items[0].units[1].uom_id,unit_price:'120'}]});
  const d=await setup5('boss',A,X.B.scope,X.B.id,draft.price_rule_id),row=d.lists.find(l=>l.price_rule_id===draft.price_rule_id);ok(row.state==='DRAFT'&&row.prepared_by_me===true&&row.proof_id===draft.proof_id&&d.lines.length===1&&d.lines[0].unit==='BOX'&&d.lines[0].unit_price==='120','a list prepared from what the read gave, and the lines of exactly that one');
  ok((await setup5('owner',A,A.R,X.B.id)).lists.length===d.lists.length,'the Owner reads it from the root');
  await F.grantAt(A,'kash2','ApprovePrice',X.B.scope);const part=await setup5('kash2',A,X.B.scope,X.B.id);ok(part.lists.length===d.lists.length&&part.settings===null,'who may only approve sees the lists and not the settings');
  for(const [k,f] of [['a seller',()=>setup5('kash',A,X.S.scope,X.B.id)],['nobody',()=>setup5('nob',A,X.B.scope,X.B.id)],['another business',()=>setup5('boss',A,X.B.scope,uuid())],['a list of nobody',()=>setup5('boss',A,X.B.scope,X.B.id,uuid())],['another tenant',()=>setup5('other',B,B.R,X.B.id)],['no business',()=>setup5('boss',A,X.B.scope,null,X.price)]]){
    const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),k+': authority held (got '+x.out+')');}
});

await test('SR-12',async(o,ok)=>{
  await F.grantAt(A,'nob','ManageCashShift',X.S.scope);const look=(who='nob',scope=X.S.scope)=>drawers(who,A,scope,X.B.id,X.S.id);
  const a=o.a=await quiet(ok,'the drawers',()=>look());ok(a.complete&&a.my_id===P.nob&&a.currency==='XTS'&&a.site_id===X.S.id&&a.missing.join()==='ACCOUNT_ROLE_UNASSIGNED:CASH_ON_HAND','who I am, the currency, and what still stops a new drawer');
  const run=a.drawers.filter(d=>d.state==='OPEN');ok(run.length>=2&&run.every(d=>!d.mine&&!d.can_release&&!('expected' in d)&&!('counted' in d)&&!('difference' in d)),'a running drawer tells nobody what is in it');
  ok(!JSON.stringify((await drawers('owner',A,A.R,X.B.id,X.S.id)).drawers.filter(d=>d.state==='OPEN')).match(/expected|counted|opening/),'not the Owner either: the count comes first');
  const id=a.drawers.find(d=>d.custodian_id===P.kash2&&d.state==='OPEN').cash_shift_id,row=async who=>(await look(who??'nob',who==='owner'?A.R:X.S.scope)).drawers.find(d=>d.cash_shift_id===id);
  await F.shiftAct(A,X.S,'kash2','HOLD',{by:'boss'});let h=o.held=await row();ok(h.state==='HELD'&&h.held_for==='HOLD'&&h.can_release&&!('expected' in h),'on hold without a count: held, and still nothing told');
  await F.shiftAct(A,X.S,'kash2','RELEASE',{by:'nob'});
  await F.shiftAct(A,X.S,'kash2','CLOSE',{by:'nob',amount:'1000',basis:{difference_limit:'0'}});h=await row();ok(h.state==='HELD'&&h.held_for==='CLOSE_COUNT'&&h.counted==='1000'&&h.expected!==undefined&&Number(h.difference)===1000-Number(h.expected)&&!h.can_release,'a count that differs is on hold: count, expected, difference; who counted it does not release it');
  ok((await row('owner')).can_release===true,'another person may');await F.shiftAct(A,X.S,'kash2','RELEASE',{by:'owner',basis:{cash_shift_id:id}});h=o.closed=await row();ok(h.state==='CLOSED'&&h.held_for===null&&h.closed_at!==null&&h.counted==='1000','closed, with its count');
  await F.shiftAct(A,X.S,'kash2','OPEN',{amount:'900',basis:{cash_ledger_account_id:X.a.CASH}});const n=o.next=(await look()).drawers.find(d=>d.custodian_id===P.kash2&&d.state!=='CLOSED');ok(n.state==='HELD'&&n.held_for==='OPEN_COUNT'&&n.counted==='900'&&n.expected==='1000'&&n.difference==='-100','opened with another amount than counted last');
  await F.shiftAct(A,X.S,'kash2','RELEASE',{by:'owner',basis:{cash_shift_id:n.cash_shift_id}});
  for(const [k,f] of [['a seller without the right',()=>drawers('kash',A,X.S.scope,X.B.id,X.S.id)],['another shop',()=>drawers('nob',A,X.S.scope,X.B.id,uuid())],['the business of nobody',()=>drawers('nob',A,X.S.scope,uuid(),X.S.id)],['no shop',()=>drawers('nob',A,X.S.scope,X.B.id,null)],['another tenant',()=>drawers('other',B,B.R,X.B.id,X.S.id)]]){
    const x=await nw(f);ok(x.out===AUTH&&empty(x.changed),k+': authority held (got '+x.out+')');}
});

await test('SR-13',async(o,ok)=>{
  const c0=await counter('kash',A,X.S.scope,X.B.id,X.S.id);ok(c0.customers_more===0&&c0.customers.find(c=>c.id===RAHIM).credit===true,'all are shown, and a regular customer may owe');
  const ids=Array.from({length:505},()=>uuid());await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO mdm.party SELECT (jsonb_populate_record(p,jsonb_build_object('id',t.id,'name','Synthetic AA crowd '||lpad(t.n::text,3,'0'),'party_code','CROWD-'||t.n,'command_receipt_id',gen_random_uuid(),'occurrence_id',gen_random_uuid()))).* FROM mdm.party p, unnest(${ids}::uuid[]) WITH ORDINALITY t(id,n) WHERE p.id=${RAHIM}`;
    await tx`INSERT INTO mdm.party_role SELECT (jsonb_populate_record(r,jsonb_build_object('id',gen_random_uuid(),'party_id',t.id))).* FROM mdm.party_role r, unnest(${ids}::uuid[]) t(id) WHERE r.party_id=${RAHIM}`;});
  const n=c0.customers.length,c=await quiet(ok,'a long list',()=>counter('kash',A,X.S.scope,X.B.id,X.S.id));o.n=[n,c.customers.length,c.customers_more];ok(c.customers.length===500&&c.customers_more===n+5,'500 shown, and how many are not');
  ok(!c.customers.some(x=>x.id===RAHIM),'one is not among them');const f=await counter('kash',A,X.S.scope,X.B.id,X.S.id,'rahim');ok(f.customers.map(x=>x.id).join()===RAHIM&&f.customers_more===0,'his name finds him');
  ok((await counter('kash',A,X.S.scope,X.B.id,X.S.id,'%')).customers.length===0,'a sign is a sign, not a wildcard');
  const s=await setup5('boss',A,X.B.scope,X.B.id),g=await setup5('boss',A,X.B.scope,X.B.id,null,'Rahim');ok(s.settings.customers_more===n+6&&s.items_more===0&&g.settings.customers.map(x=>x.id).join()===RAHIM,'the settings page says and finds the same');
  const sh=(await drawers('nob',A,X.S.scope,X.B.id,X.S.id)).drawers.find(d=>d.custodian_id===P.kash2&&d.state==='OPEN').cash_shift_id;
  const own=async()=>(await drawers('nob',A,X.S.scope,X.B.id,X.S.id)).drawers.find(d=>d.cash_shift_id===sh),before=(await own()).unpaid_sales,lent=await bill([[cake,pcs,1]],{customer_id:RAHIM},sh,'kash2');
  ok((await own()).unpaid_sales===before&&(await admin`SELECT on_credit c FROM com.customer_order WHERE id=${lent.order_id}`)[0].c===true,'a sale on credit is not counted among the unpaid ones');
  await X.set({walk_in_customer_id:RAHIM});const w=(await counter('kash',A,X.S.scope,X.B.id,X.S.id,'walk-in')).customers.find(x=>x.id===X.walkIn);ok(w&&w.credit===false,'the walk-in customer of before is marked: no credit');await X.set({walk_in_customer_id:X.walkIn});
  const top=async()=>Math.max(...(await setup5('boss',A,X.B.scope,X.B.id)).lists.map(l=>Number(l.revision??0))),put=async(ms,over={})=>{const d=await F.prepare('boss',A,{scope_id:X.B.scope,expected_revision:await top(),lines:[{item_id:cake,uom_id:pcs,unit_price:'10.5'}],...over});await F.approve('boss',A,{scope_id:X.B.scope,price_rule_id:d.price_rule_id,proof_id:d.proof_id,effective_from:iso(ms)});return d.price_rule_id;};
  const wrong=await put(300*864e5),right=await put(864e5,{replaces_waiting:true}),l=(await setup5('boss',A,X.B.scope,X.B.id)).lists,at=id=>l.find(x=>x.price_rule_id===id);ok(at(wrong).state==='REPLACED'&&at(right).state==='SCHEDULED'&&at(right).replaces_waiting===true&&at(wrong).replaces_waiting===false,'a replaced list is told as such');
  const was=o.was=(await own()).unpaid_sales;const u=await bill([[cake,pcs,1]],{},sh,'kash2');
  const d=await own();ok(d.state==='OPEN'&&d.unpaid_sales===was+1&&!('expected' in d),'a sale of the drawer without money is counted before the count, without an amount');await pay(u.order_id,'10.5',sh,'kash2');ok((await own()).unpaid_sales===was,'paid: not any more');
});

await test('SR-09',async(o,ok)=>{
  // 501 more sales of one seller; the rows are copies of a real one inside this throwaway database, so that paging is measured, not selling
  const n=(await admin`SELECT count(*)::int n FROM com.customer_order WHERE site_id=${X.S.id}`)[0].n;
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO com.customer_order SELECT r.* FROM (SELECT * FROM com.customer_order WHERE site_id=${X.S.id} AND open_item_id IS NOT NULL ORDER BY sold_at DESC LIMIT 1) c, generate_series(1,501) g,
    LATERAL jsonb_populate_record(NULL::com.customer_order, to_jsonb(c)||jsonb_build_object('id',gen_random_uuid(),'order_code','COPY-'||g,'code_no',10000+g,'open_item_id',NULL,'command_receipt_id',gen_random_uuid(),'occurrence_id',gen_random_uuid(),
      'journal_id',gen_random_uuid(),'net_amount',0,'discount_amount',c.gross_amount)) r`;});
  const t=Date.now(),one=await mine('sales');o.ms=Date.now()-t;ok(one.rows.length===500&&one.next_page===1&&!one.complete,'the first 500');const two=await mine('sales',{as_of:one.as_of,page:1,snapshot:one.snapshot});
  ok(two.rows.length===n+1&&two.next_page===null&&new Set([...one.rows,...two.rows].map(r=>r.id)).size===n+501,'the rest, none twice and none missing');const d=await whole('daily_sales');ok(d.complete&&d.rows.reduce((k,r)=>k+r.orders,0)===n+501,'the days count them all');ok(o.ms<4000,'in reasonable time: '+o.ms+' ms');
  ok((await refusal(()=>mine('sales',{as_of:one.as_of,page:1,snapshot:'0'.repeat(64)}))).startsWith('55000:HELD: REPORT_CHANGED'),'another list than the one begun: start again');
  for(const [k,v] of [['a page without its snapshot',{page:1}],['a snapshot without its moment',{snapshot:one.snapshot}],['a page below zero',{page:-1}],['the future',{as_of:iso(60000)}],['no page',{page:null}]])ok((await refusal(()=>mine('sales',v)))==='22023:invalid sales report request',k+': refused');
});

await finish('b05_sales_reads_postgres');
