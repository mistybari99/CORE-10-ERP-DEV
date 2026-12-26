// A sale below what the goods cost (migration 183 PLACEHOLDER; K-163 (6), H-20.3, H-21.34), receipt key b05_below_cost_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. Every cost is checked against the ledger, not against the read itself.
//   BC-01  structure: the option and its default, the guard, the read for the application writer, the helpers private.
//   BC-02  the option at no: the sale is made as before, and its line stands in the list with the loss the ledger has.
//   BC-03  the option at yes: a line below cost stops the whole sale by its number; exactly at cost and above is sold; nothing is written of a refused one.
//   BC-04  goods of several lots: the line's cost is that of all of them together, as the ledger has it.
//   BC-05  a sale that was taken back is not a loss; the list of an earlier moment does not change.
//   BC-06  who sees a cost: the Owner and the bookkeeper at exactly that place; nobody else, and nobody of another tenant.
//   BC-07  the price list: beside each price the cost of its own unit; no stock, no cost; who may not see costs gets none.
//   BC-08  a cost for each shop: the dearest shop counts for the list, the shop's own goods for the sale.
//   BC-09  the option is kept when it is not sent, replays, and takes yes or no only.
//   BC-10  every malformed request of the read; more than one page; a list that changed in between.
//   BC-11  without the live synthetic marker nothing is told.
// Usage: node tests/b05-below-cost-postgres.mjs local <unix-socket-dir> <database>
import {harness,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,sleep,iso} from './b05-sales-fixtures.mjs';

const H=await harness('b05bc',['boss','kash','books','shopbooks','mina','nob','other']),database=process.argv[4];
const {admin,P,S,key,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05bc'),AUTH='42501:authority held',BELOW='23514:sale_below_cost';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','kash','books','shopbooks','mina','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),back:await H.routePolicy(o.a,'CancelOrder')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId;
for(const Y of [A,B])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.owner} WHERE id=${Y.T}`;});
await provisionIsolation(admin,database);await F.profileVersion();await F.profilesOn();
for(const a of ['CreateSite','CreateLocation'])await A.grant('owner',a);for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);await A.grant('mina','CancelOrder');
const pcs=await F.unit(A,'PCS','COUNT',0),box=await F.unit(A,'BOX','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL});
const I={};for(const k of ['cake','bun','milk','none'])I[k]=await F.item('boss',A,'Synthetic '+k,pcs);await F.conv('boss',A,box,pcs,'12','1',{item_id:I.cake});
for(const k of Object.keys(I))await F.profile('boss',A,X.B,I[k],pcs,k==='milk'?{tracking_mode:'LOT',expiry_required:true}:{});await sleep(400);
const day=n=>new Date(Date.now()+6*3600e3+n*864e5).toISOString().slice(0,10),LT={soon:await F.lot(A,I.milk,'M-soon',day(1)),late:await F.lot(A,I.milk,'M-late',day(9))};
await X.stock(I.cake,pcs,100,1000);await X.stock(I.bun,pcs,100,200);await X.stock(I.milk,pcs,2,60,{lot_id:LT.soon});await X.stock(I.milk,pcs,50,500,{lot_id:LT.late});
await X.publish([[I.cake,pcs,'12'],[I.cake,box,'110'],[I.bun,pcs,'5'],[I.milk,pcs,'25'],[I.none,pcs,'7']]);await X.set({max_discount_percent:'100',customer_credit_allowed:true});
for(const a of ['CommitOrder','RecordCashTender'])await F.grantAt(A,'kash',a,X.S.scope);await F.grantAt(A,'mina','CancelOrder',X.S.scope);await F.grantAt(A,'books','PostJournal',X.B.scope);await F.grantAt(A,'shopbooks','PostJournal',X.S.scope);
// PostJournal is K-1 HELD, so nobody but the Owner reads by it yet; it is promoted inside this throwaway database only
const [pj]=await admin`SELECT handler h, handler_migration m, state s FROM iam.grantable_action WHERE action_key='PostJournal'`;if(pj.s==='HELD')await admin`SELECT iam._promote_grantable_action('PostJournal',${pj.h},${pj.m},'999')`;
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const q=(ls,over={})=>X.order(SH,ls,{customer_id:RAHIM,...over}),bill=(ls,over)=>F.sell('kash',A,q(ls,over));
const list=(who,scope,{b=X.B.id,s=null,as_of=null,page=0,snapshot=null,T=A.T}={})=>as(who,tx=>tx`SELECT api.ui_below_cost(${S(who)},${T}::uuid,${scope}::uuid,${b}::uuid,${s}::uuid,${as_of}::timestamptz,${page}::integer,${snapshot}::text) r`).then(r=>r[0].r);
const prices=(who,scope,b=X.B.id)=>as(who,tx=>tx`SELECT api.ui_sales_setup(${S(who)},${A.T}::uuid,${scope}::uuid,${b}::uuid,NULL::uuid,NULL::text) r`).then(r=>r[0].r);
// what the goods of one sale cost, by the balance of the account
const booked=async f=>{const b=Number(await F.balance(X.a.COST_OF_GOODS));const r=await f();return {r,cost:Math.round((Number(await F.balance(X.a.COST_OF_GOODS))-b)*1e6)/1e6};};
const near=(a,b)=>Math.abs(Number(a)-Number(b))<1e-9;

await test('BC-01',async(o,ok)=>{
  const [c]=await admin`SELECT attnotnull n, pg_get_expr(d.adbin,d.adrelid) v, format_type(atttypid,atttypmod) t FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=attrelid AND d.adnum=attnum WHERE attrelid='com.sales_setting'::regclass AND attname='sale_below_cost_stops'`;
  ok(c.n&&c.v==='false'&&c.t==='boolean','the option: yes or no, never unknown, no by default');
  const read=async f=>{const [z]=await admin`SELECT p.prosecdef d, pg_get_userbyid(p.proowner) w, 'search_path=pg_catalog, pg_temp'=ANY(p.proconfig) c, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${f}::regprocedure`;return z;};
  for(const f of ['api.ui_below_cost(text,uuid,uuid,uuid,uuid,timestamptz,integer,text)','api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)','api.sales_settings(text,uuid,uuid)','api.set_sales_settings(text,uuid,jsonb,text)']){
    const z=await read(f);ok(z.d&&z.w==='c10_definer'&&z.c&&z.app&&!z.rd&&!z.pub,f+': definer-owned, for the application writer only');}
  for(const f of ['api._order_line_costs(uuid,uuid[])','api._sees_sale_cost(text,uuid,uuid)','api._price_costs_now(uuid,uuid,uuid,timestamptz)']){const z=await read(f);ok(!z.d&&z.w==='c10_definer'&&z.c&&!z.app&&!z.rd&&!z.pub,f+': private');}
  const [t]=await admin`SELECT tgenabled e, tgtype::int k, tgnewtable n FROM pg_trigger WHERE tgrelid='com.order_line'::regclass AND tgname='stop_sale_below_cost'`;ok(t.e==='O'&&t.k===4&&t.n==='sold','the guard: once for all lines of a sale, after they are written');
});

let one,before;
await test('BC-02',async(o,ok)=>{
  const s=await prices('owner',A.R);ok(s.settings.sale_below_cost_stops===false,'nobody chose: no');
  ok((await list('owner',A.R)).rows.length===0,'nothing sold yet');
  const {r,cost}=await booked(()=>bill([[I.bun,pcs,3],[I.cake,pcs,2,'7.5']]));one=r;ok(near(cost,26),'the ledger: 3 buns at 2 and 2 cakes at 10');
  const l=o.list=await list('owner',A.R),x=l.rows[0];ok(l.complete&&l.rows.length===1,'one line of two is below cost');
  ok(x.order_id===r.order_id&&x.order_code===r.order_code&&x.item_id===I.cake&&x.item_label==='Synthetic cake'&&x.qty==='2'&&x.unit==='PCS'&&x.net==='15'&&x.cost==='20'&&x.loss==='5'&&x.currency==='XTS'&&x.site_id===X.S.id&&x.site_label==='Synthetic shop','which goods, how many, what came in, what they cost, the loss');
  await bill([[I.bun,pcs,1,'2']]);ok((await list('owner',A.R)).rows.length===1,'sold exactly at cost: no loss');
  await bill([[I.bun,pcs,1,'0']]);const g=(await list('owner',A.R)).rows[0];ok(g.net==='0'&&g.loss==='2','given away: the whole cost is the loss');
  const p=await bill([[I.cake,box,1]]);const b=(await list('owner',A.R)).rows[0];ok(b.order_id===p.order_id&&b.unit==='BOX'&&b.qty==='1'&&b.net==='110'&&b.cost==='120'&&b.loss==='10','the published price itself may be below cost');
});
await test('BC-03',async(o,ok)=>{
  await X.set({sale_below_cost_stops:true});
  const n=o.refused=await nw(()=>bill([[I.bun,pcs,1],[I.cake,pcs,1,'9.99']]));ok(n.out===BELOW&&empty(n.changed),'refused, nothing written ('+n.out+')');
  o.line=await withDetail(()=>bill([[I.bun,pcs,1],[I.cake,pcs,1,'9.99'],[I.bun,pcs,1,'1']]));ok(o.line===BELOW+' [line 2]','the first line below cost is named');
  ok(await withDetail(()=>bill([[I.cake,box,1]]))===BELOW+' [line 1]','the published price is stopped too');ok(await refusal(()=>bill([[I.bun,pcs,1,'0']]))===BELOW,'and goods for nothing');
  for(const [k,l] of [['at cost',[I.cake,pcs,3,'10']],['above',[I.cake,pcs,1]]])ok(await refusal(()=>bill([l]))==='OK',k+': sold');
  const k=key('replay'),r=q([[I.cake,pcs,1]]),a=await F.sell('kash',A,r,k);await X.stock(I.cake,pcs,10,1000);
  const z=await nw(async()=>{const b=await F.sell('kash',A,r,k);ok(b.replayed&&b.order_id===a.order_id,'the same order');});o.replay=z;ok(z.out==='OK'&&Object.keys(z.changed).join()==='iam.scope_decision','a sale that is made stays made when goods get dearer');
  ok(await refusal(()=>bill([[I.cake,pcs,1]]))===BELOW,'the next one stops at the new average');
  await X.set({sale_below_cost_stops:false});ok(await refusal(()=>bill([[I.cake,pcs,1]]))==='OK','back to no: sold');
});
await test('BC-04',async(o,ok)=>{
  // 52 bottles for 560: 10.77 each. Four of them leave from two lots, two and two, each with its own journal of 21.54
  await X.set({sale_below_cost_stops:true});ok(await refusal(()=>bill([[I.milk,pcs,4,'8']]))===BELOW,'32 is more than either lot and less than both');
  const {r,cost}=await booked(()=>bill([[I.milk,pcs,4,'10.8']]));o.cost=cost;ok(Math.abs(cost-43.076923)<1e-5,'43.20 for what cost 43.08');
  const [m]=await admin`SELECT count(*)::int n FROM inv.movement v JOIN com.customer_order y ON y.occurrence_id=v.occurrence_id WHERE y.id=${r.order_id}`;ok(m.n===2,'two lots, two movements');
  await X.set({sale_below_cost_stops:false});const b=await booked(()=>bill([[I.milk,pcs,2,'0.01']])),x=(await list('owner',A.R)).rows.find(z=>z.order_id===b.r.order_id);
  ok(Math.abs(Number(x.cost)-b.cost)<1e-5&&near(x.loss,Number(x.cost)-0.02),'the list says what the ledger says ('+x.cost+')');
});
await test('BC-05',async(o,ok)=>{
  const l=await list('owner',A.R);before=l;ok(l.rows.some(x=>x.order_id===one.order_id),'it is in the list');
  await F.takeBack('mina',A,{order_id:one.order_id,reason:'Synthetic: brought back'});
  const n=await list('owner',A.R);ok(!n.rows.some(x=>x.order_id===one.order_id)&&n.rows.length===l.rows.length-1,'taken back: the goods are here again, nothing is lost');
  const t=await list('owner',A.R,{as_of:l.as_of});ok(t.snapshot===l.snapshot&&JSON.stringify(t.rows)===JSON.stringify(l.rows),'the list of that moment is the same as then');
});
await test('BC-06',async(o,ok)=>{
  const n=(await list('owner',A.R)).rows.length;ok(n>0,'the Owner of the tenant');ok((await list('owner',A.R,{s:X.S.id})).rows.length===n,'of one shop');
  ok((await list('books',X.B.scope)).rows.length===n,'the bookkeeper of the business');ok((await list('shopbooks',X.S.scope,{s:X.S.id})).rows.length===n,'the bookkeeper of the shop');
  o.no={};for(const [k,f] of Object.entries({seller:()=>list('kash',X.S.scope,{s:X.S.id}),boss:()=>list('boss',X.B.scope),'who takes back':()=>list('mina',X.S.scope,{s:X.S.id}),nobody:()=>list('nob',X.B.scope),
    'the business from the shop':()=>list('shopbooks',X.S.scope),'the shop from the business':()=>list('books',X.B.scope,{s:X.S.id}),'the root without a right there':()=>list('books',A.R),
    'another tenant':()=>list('other',B.R,{T:B.T}),'another tenant\'s owner':()=>list('owner',B.R,{T:B.T}),'into this tenant':()=>list('other',A.R)})){const x=await nw(f);o.no[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': '+x.out);}
});
await test('BC-07',async(o,ok)=>{
  const row=(s,i,u='PCS')=>s.lines.find(x=>x.item_id===i&&x.unit===u),[c]=await admin`SELECT sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)::text q, sum(CASE WHEN m.to_account_id=a.id THEN l.base_value ELSE -l.base_value END)::text v
    FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) JOIN fin.cost_layer l ON l.movement_id=m.id WHERE a.item_id=${I.cake}`;
  const s=o.setup=(await prices('owner',A.R)),avg=Number(c.v)/Number(c.q);
  ok(Math.abs(Number(row(s,I.cake).cost)-avg)<1e-7&&row(s,I.cake).below_cost===(12<avg),'one cake: the average of what is here');
  ok(Math.abs(Number(row(s,I.cake,'BOX').cost)-12*avg)<1e-6&&row(s,I.cake,'BOX').below_cost===true,'a box: twelve times that');
  ok(row(s,I.bun).cost==='2'&&row(s,I.bun).below_cost===false,'a bun is above its cost');ok(row(s,I.none).cost===null&&row(s,I.none).below_cost===null,'never in stock: nothing is said');
  await F.grantAt(A,'books','SetSalesSettings',X.B.scope);await F.grantAt(A,'books','ApprovePrice',X.B.scope);ok(row(await prices('books',X.B.scope),I.bun).cost==='2','the bookkeeper who may open the page');
  const z=await prices('boss',X.B.scope);ok(z.lines.length===5&&z.lines.every(x=>!('cost' in x)&&!('below_cost' in x)),'who sets prices without that right: no cost and no hint');
});
await test('BC-08',async(o,ok)=>{
  const S2=await F.site(A,'owner',X.B),L2=await F.location(A,'owner',S2),pie=await F.item('boss',A,'Synthetic pie',pcs);
  await F.profile('boss',A,X.B,pie,pcs,{stock_cost_per_site:true});await sleep(400);await X.stock(pie,pcs,10,40);await X.stock(pie,pcs,10,90,{location_id:L2});
  await X.publish([[I.bun,pcs,'5'],[pie,pcs,'6']]);const l=(await prices('owner',A.R)).lines.find(x=>x.item_id===pie);o.line=l;ok(l.cost==='9'&&l.below_cost===true,'the dearest shop');
  await X.set({sale_below_cost_stops:true});ok(await refusal(()=>bill([[pie,pcs,1]]))==='OK','the first shop has it for 4 and sells it for 6');
  await F.grantAt(A,'kash','CommitOrder',S2.scope);const D2=await F.openShift(A,S2,'mina',X.a.CASH);
  o.second=await refusal(()=>F.sell('kash',A,X.order(D2,[[pie,pcs,1]],{customer_id:RAHIM})));ok(o.second===BELOW,'the second paid 9: stopped ('+o.second+')');
  await X.set({sale_below_cost_stops:false});
});
await test('BC-09',async(o,ok)=>{
  const now=async()=>(await as('boss',tx=>tx`SELECT * FROM api.sales_settings(${S('boss')},${A.T}::uuid,${X.B.id}::uuid)`))[0];
  await X.set({sale_below_cost_stops:true});await X.set({max_discount_percent:'50'});let r=await now();ok(r.sale_below_cost_stops===true&&r.max_discount_percent==='50','not sent: it stays');
  ok(await refusal(()=>X.set({sale_below_cost_stops:true}))==='23514:sales_settings_unchanged','the same again: nothing to change');
  for(const v of ['yes',1,null])ok(await withDetail(()=>X.set({sale_below_cost_stops:v}))==='23514:sales_settings_request_invalid [sale_below_cost_stops]','only yes or no: '+JSON.stringify(v));
  const k=key('opt'),x={business_id:X.B.id,expected_revision:Number(r.revision),sale_below_cost_stops:false},a=await F.settings('boss',A,x,k),b=await F.settings('boss',A,x,k);ok(b.replayed&&b.setting_id===a.setting_id,'replay');
  ok(await refusal(()=>F.settings('boss',A,{...x,sale_below_cost_stops:true},k))==='23505:idempotency_key_reused_with_different_payload','another choice under the key');
  r=await now();ok(r.sale_below_cost_stops===false,'back to no');await X.set({max_discount_percent:'100'});
});
await test('BC-10',async(o,ok)=>{
  const BAD='22023:invalid sales report request';for(const x of [{page:-1},{page:1},{snapshot:'x'},{as_of:iso(60000)},{as_of:'infinity'}])ok(await refusal(()=>list('owner',A.R,x))===BAD,JSON.stringify(x));
  ok((await list('owner',A.R,{b:null})).complete===false,'no business chosen: nothing yet');ok(await refusal(()=>list('owner',A.R,{b:null,s:X.S.id}))===AUTH,'a shop without its business');
  const l=await list('owner',A.R);ok(await refusal(()=>list('owner',A.R,{as_of:l.as_of,page:0,snapshot:'0'.repeat(64)}))==='55000:HELD: REPORT_CHANGED: restart the report','another snapshot');
  await X.stock(I.bun,pcs,2000,4000);for(let i=0;i<1;i++)await bill(Array.from({length:501},()=>[I.bun,pcs,1,'1']));
  const a=await list('owner',A.R);ok(!a.complete&&a.rows.length===500&&a.next_page===1,'five hundred on a page');const z=await list('owner',A.R,{as_of:a.as_of,page:1,snapshot:a.snapshot});
  ok(z.next_page===null&&new Set([...a.rows,...z.rows].map(x=>x.id)).size===a.rows.length+z.rows.length&&a.rows.length+z.rows.length===l.rows.length+501,'the rest on the next, each line once');
});
await test('BC-11',async(o,ok)=>{
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');let x;try{x=await nw(()=>list('owner',A.R));}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.out=x.out;ok(/^55000:HELD: SYNTHETIC_CONTEXT_REQUIRED/.test(x.out)&&empty(x.changed),'held');ok((await list('owner',A.R)).rows.length===500,'live again');
});
await finish('b05_below_cost_postgres');
