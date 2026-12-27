// Two workspaces from zero, on the public commands only, of trades the demo bakery is not (Center H-21.39 (4) (5)); a test, never on Protected DEV:
//   a paint and hardware shop with a second business that mends houses: litres bought by the gallon, one average cost for both its shops, fractions of
//   a unit sold, and a drill that is stock in the shop and equipment in the other business;
//   a third workspace nobody here has heard of: its names are made up at each run, and it uses the same codes as the first with other meanings.
// Each is made by newWorkspace (ui/tests/lib-ui-money.mjs), without the demo seed and without the demo members option. Then in each: the valuation
// method, the opening, an order, the goods, the bill, a price list, a drawer, sales, and the books. Then nothing of the one is found in the other.
// Last, two cashiers sell the same goods in the same shop at the same time, until the shelf is empty: nothing is sold twice, nothing goes below zero, and the
// drawers and the books say the same. C10_BUSY_SALES=<n> makes it n sales for each cashier and prints how long they took (H-21.39 (6)); 12 without it.
// Between the two, 10 of a thing go from one shop to the other, 8 arrive, and 2 stay on the way until a second person agrees what became of them (W-03, H-21.39 (1));
// it runs as soon as the chain has api.dispatch_stock. Until the console has its operations it calls the public commands directly, as the person whose step it is.
// Any shared change of the engines must keep this file passing. A step without a public command yet is a named stop (KNOWN); there is no other.
// Real PostgreSQL, SYNTHETIC data only.
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID as uuid} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {newWorkspace,platformStaff,registerMethod} from '../ui/tests/lib-ui-money.mjs';

// what a new workspace cannot do by itself yet, each with the ruling that opens it. A stop that is gone needs no change here.
const KNOWN={units:['UNIT_REGISTRY_NOT_ADMITTED'],                            // C-330 PublishUnit (K-201)
  units_console:['UNIT_REGISTRY_NOT_ADMITTED'],                               // the command is there, its operation of the console is not
  fiscal_year:['review_route_unavailable'],                                   // K-196
  chart_paper:['RULE_DEFINITION_FAMILY_NOT_ADMITTED'],chart_request:['review_route_unavailable'],chart_publish:['review_route_unavailable'],   // K-189 (2), then K-196
  transfer:['STOCK_SOURCE_NOT_ADMITTED'],                                     // W-03
  item_profile:['ACTION_HELD']};                                              // K-200
const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
  ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']];
const SELLS=['CommitOrder','RecordCashTender','ManageCashShift','OpenEvidenceIntent','RegisterCashCountEvidence'];

if (process.argv.length===2) test('Two workspaces of other trades start from zero on public commands, and neither sees the other',t=>{
  const out=JSON.parse(execFileSync('python3',['-c',String.raw`
import subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-new-') as tmp:
    sock=Path(tmp)/'socket'; sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE flow'); psql(run_pg.migration_sql(Path('migrations')),db='flow')
        subprocess.run(['node','tests/app-new-workspaces.test.mjs',str(sock)],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8',maxBuffer:1<<26,stdio:['ignore','pipe','inherit']}));
  t.diagnostic('stops: '+JSON.stringify(out.stops));
  t.diagnostic('two cashiers: '+JSON.stringify(out.busy));
  assert.deepEqual(out.done,['paint','third','apart','transfer','busy']);
});
else await exercise(process.argv[2]);

async function exercise(host) {
  const year=(()=>{const y=new Date().getUTCFullYear();return [`${y-1}-07-01`,`${y+1}-06-30`];})();
  const PAINT={key:'paint',name:'কাল্পনিক রঙ ও হার্ডওয়্যার',staff:['c1','c2'],
    entity:{name:'রংধনু হার্ডওয়্যার (কাল্পনিক)',currency:'BDT',country:'BD',timezone:'Asia/Dhaka',locale:'BN',year},
    businesses:[{key:'shop',name:'রংধনু দোকান',sites:[{code:'S-1',name:'বড় দোকান',kind:'SHOP',store:'RACK'},{code:'S-2',name:'ছোট দোকান',kind:'SHOP',store:'RACK'}]},
      {key:'works',name:'রংধনু মিস্ত্রি সেবা',sites:[{code:'W-1',name:'মিস্ত্রি ঘর',kind:'SHOP',store:'TOOLS'}]}],
    units:[['l','VOLUME',3],['gal','VOLUME',3],['kg','MASS',3],['pc','COUNT',0]],conversions:[['gal','l','4','1']],
    accounts:[['10','ASSET','CASH_ON_HAND'],['20','ASSET','INVENTORY'],['30','ASSET','CUSTOMER_RECEIVABLE'],['40','LIABILITY','GOODS_RECEIVED_NOT_INVOICED'],['50','LIABILITY','SUPPLIER_PAYABLE'],
      ['60','EQUITY','OPENING_EQUITY'],['70','INCOME','SALES_REVENUE'],['80','EXPENSE','COST_OF_GOODS'],['90','EXPENSE','SALES_DISCOUNT'],['91','ASSET',null],['92','EXPENSE',null]],
    parties:[['supplier','কাল্পনিক রঙ কোম্পানি','supplier'],['walkin','খুচরা খদ্দের (রঙ)','customer']],
    items:[{key:'enamel',name:'এনামেল রঙ সাদা',unit:'l',use:{shop:{stock_cost_per_site:false,purchase_uom_id:'gal'}}},{key:'nail',name:'তারকাঁটা',unit:'kg',use:{shop:{stock_cost_per_site:false}}},
      {key:'drill',name:'ড্রিল মেশিন',unit:'pc',use:{shop:{stock_cost_per_site:false},works:{roles:['EQUIPMENT'],can_sell:false,can_stock:false,can_maintain:true,accounting_class:'ASSET'}}}]};
  // one average for the business: 40 at 400 and 20 at 460 are 60 at 420; five gallons (20 litres) for 6,800 make it 80 at 400
  const PAINT_WALK={business:'shop',site:'S-2',opening:[['S-1','enamel','40','16000'],['S-2','enamel','20','9200'],['S-1','nail','25.5','3060'],['S-1','drill','3','15000']],opened:'43260',
    order:{at:'S-1',lines:[['enamel','gal','5','1360']],total:'6800',base:'20'},prices:{enamel:'550',nail:'160',drill:'6500'},
    sale:{lines:[['enamel','2.5']],net:'1375',cost:'1000'},left:[['S-1','enamel','60'],['S-2','enamel','17.5'],['S-1','nail','25.5'],['S-1','drill','3']],
    books:{'10':1375,'20':49060,'30':0,'40':0,'50':-6800,'60':-43260,'70':-1375,'80':1000}};
  // the same codes with other meanings; names nobody has seen; another money, clock and number of digits; one cost for each shop
  const word=()=>'Zq'+randomBytes(5).toString('hex'),n=Object.fromEntries(['ws','le','b','s1','s2','sup','cus','i1','i2'].map(k=>[k,word()]));
  const THIRD={key:'third',name:n.ws,staff:['c1','c2'],entity:{name:n.le,currency:'NZD',country:'NZ',timezone:'Pacific/Auckland',locale:'EN',year:[`${year[0].slice(0,4)}-04-01`,`${year[1].slice(0,4)}-03-31`]},
    businesses:[{key:'only',name:n.b,sites:[{code:'S-1',name:n.s1,kind:'SHOP',store:'RACK'},{code:'S-2',name:n.s2,kind:'SHOP',store:'RACK'}]}],
    units:[['kg','COUNT',0],['l','LENGTH',2]],
    accounts:[['10','EXPENSE','COST_OF_GOODS'],['20','LIABILITY','SUPPLIER_PAYABLE'],['30','EQUITY','OPENING_EQUITY'],['40','ASSET','INVENTORY'],['50','ASSET','CASH_ON_HAND'],['60','INCOME','SALES_REVENUE'],
      ['70','ASSET','CUSTOMER_RECEIVABLE'],['80','LIABILITY','GOODS_RECEIVED_NOT_INVOICED'],['90','EXPENSE','SALES_DISCOUNT'],['91','ASSET',null],['92','EXPENSE',null]],
    parties:[['supplier',n.sup,'supplier'],['walkin',n.cus,'customer']],
    items:[{key:'a',name:n.i1,unit:'kg',use:{only:{stock_cost_per_site:true}}},{key:'b',name:n.i2,unit:'l',use:{only:{stock_cost_per_site:true}}}]};
  const THIRD_WALK={business:'only',site:'S-2',opening:[['S-1','a','40','16000'],['S-2','a','20','9200'],['S-2','b','12.25','49']],opened:'25249',
    order:{at:'S-1',lines:[['a','kg','20','340']],total:'6800',base:'20'},prices:{a:'550',b:'7'},
    sale:{lines:[['a','2'],['b','0.5']],net:'1103.5',cost:'922'},left:[['S-1','a','60'],['S-2','a','18'],['S-2','b','11.75']],
    books:{'10':922,'20':-6800,'30':-25249,'40':31127,'50':1103.5,'60':-1103.5,'70':0,'80':0}};
  const people=[PAINT,THIRD].flatMap(w=>['owner','partner','approver',...w.staff].map(k=>w.key+'_'+k)),staff={operator:'operator',reviewer:'reviewer',registrar:'registrar',checker:'checker'};
  const H=await uiHarness('nw',[...Object.values(staff),...people],{socketDir:host,database:'flow'}),{admin,w,verify,P,key}=H,out={done:[],stops:{}};
  try {
    await H.setup({});await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),platform=await platformStaff(H,staff);
    const paint=await newWorkspace(H,platform,route,PAINT,staff);await walk(H,paint,PAINT_WALK,staff);out.done.push('paint');
    const third=await newWorkspace(H,platform,route,THIRD,staff);await walk(H,third,THIRD_WALK,staff);out.done.push('third');
    await equipment(H,paint);await apart(H,paint,third);await apart(H,third,paint);out.done.push('apart');
    // 80 litres that cost 400 each on average, and what did not come is found on the shelf it left; 60 at 380 in the shop it leaves (40 at 400, 20 at 340), and what did not come is lost
    await tenEightTwo(H,paint,paint.owner,third,{item:'enamel',value:['4000','3200','800'],end:'RETURNED'});
    await tenEightTwo(H,third,third.owner,paint,{item:'a',value:['3800','3040','760'],end:'LOST'});out.done.push('transfer');
    out.busy=await busy(H,paint,Number(process.env.C10_BUSY_SALES??12));out.done.push('busy');
    for(const x of [paint,third]){out.stops[x.key]=x.stops;for(const [k,v] of Object.entries(x.stops))assert.ok(KNOWN[k]?.includes(v),x.key+' stops at '+k+': '+v);}
  } finally {await w.end();await admin.end();}
  console.log(JSON.stringify(out));
}

// Opening, order, goods, bill, prices, drawer, sale and books of one workspace, with its own figures.
async function walk(H,W,plan,staff) {
  const {admin,P,key}=H,{T,R,owner,partner,entity,leaf,sites,items,units,parties,send,done,read,review,give,now,until}=W,[c1]=W.clerks,business=W.businesses[plan.business],second=t=>t.replace(/\.\d+Z$/,'Z');
  const code=k=>W.accountOf[k],currency=W.currency;
  await registerMethod(H,{T,R,who:owner,...staff,done,send,read,review,capability:W.key==='paint'});
  // ---- the opening: a clerk hands the sheet in, the Owner posts it after the approver's yes
  await give(partner,c1,['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'],leaf);
  const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),
    rows:plan.opening.map(([s,i,qty,value])=>[s,sites[s].store,items[i].code,items[i].unit,qty,value,code('INVENTORY'),code('OPENING_EQUITY')])}),hash=createHash('sha256').update(body).digest('hex');
  const {intent_id}=await done(c1,'open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:until()},leaf);
  const {artifact_id}=await done(c1,'register_opening_source_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),source_description:'synthetic opening',
    content_base64:Buffer.from(body).toString('base64')},leaf);
  const {batch_id}=await done(c1,'stage_opening_r1',{artifact_id,source_hash:hash,as_of:now(-100),template_version_id:uuid(),source_timezone:W.timezone,blank_policy:'REJECT_REQUIRED_BLANK',
    mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))},leaf);
  const ready=await read(owner,'opening_plan',{batch_id});assert.deepEqual([ready.state,ready.total],['READY',plan.opened],W.key+JSON.stringify(ready));
  await review((await done(owner,'request_opening_approval',{batch_id,valid_until:until()})).approval_request_id);
  assert.equal((await done(owner,'approve_opening',{batch_id,review_receipt_id:(await read(owner,'opening_plan',{batch_id})).approval.review_id})).state,'POSTED');

  // ---- an order in the unit it is bought by, the goods on the shelf in the unit it is kept by, and the bill
  const {order}=plan,at=sites[order.at],bought=order.lines.map(([i,unit,qty,unit_price])=>({line_key:i,item_id:items[i].id,uom_id:units[unit],qty,unit_price}));
  await give(partner,owner,['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'],at.scope);await give(partner,owner,['MatchSupplierInvoice'],leaf);
  const place=async(lines,total)=>{const q={entity_id:entity,supplier_id:parties.supplier,currency,approved_limit:total,lines};
    await review((await done(owner,'request_purchase_approval',{...q,valid_until:until()})).approval_request_id);return (await done(owner,'b04_authorize_purchase',q)).result_id;};
  const receive=async(po_id,site,qtys)=>{const open=(await read(owner,'purchase_orders',{po_id},site.scope)).rows,note={po_id,note_no:'N-'+key('n').slice(-6)},paper=await done(owner,'open_delivery_note',{...note,expires_at:until()},site.scope);
    const note_id=(await done(owner,'register_delivery_note',{...note,intent_id:paper.intent_id,captured_at:now(-200)},site.scope)).artifact_id;
    return send(owner,'b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-100),receipt_lines:qtys.map(([i,qty_received,unit])=>({po_line_id:open.find(r=>r.item_label===items[i].name).po_line_id,qty_received,uom_id:units[unit],
      location_id:site.place,condition:'ACCEPTED'}))},site.scope);};
  const po_id=await place(bought,order.total),came=await receive(po_id,at,order.lines.map(([i,unit,qty])=>[i,qty,unit]));assert.equal(came.status,200,JSON.stringify(came.body));
  const d=await read(owner,'supplier_invoices',{entity_id:entity,po_id},leaf);
  const sum=(rows,f)=>String(rows.reduce((n,r)=>n+Number(r[f]),0)),bill={po_id,supplier_id:d.supplier_id,invoice_number:'INV-1',invoice_date:now().slice(0,10),currency,
    receipt_ids:[...new Set(d.receipt_lines.map(r=>r.receipt_id))],invoice_lines:d.rows.map(l=>{const parts=d.receipt_lines.filter(r=>r.po_line_id===l.po_line_id);
      return {po_line_id:l.po_line_id,qty:sum(parts,'left_in_order_unit'),unit_price:l.unit_price,tax_amount:'0',receipt_allocations:parts.map(r=>({receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}))};})};
  assert.equal(sum(d.receipt_lines,'left'),order.base,'kept in its own unit');
  await done(owner,'b04_match_supplier_invoice',bill,leaf);
  // ---- the prices of this business, a drawer, and one sale
  const shop=sites[plan.site];
  await give(partner,owner,['SetSalesSettings','PreparePriceList','ApprovePrice'],business.scope);await give(partner,c1,SELLS,shop.scope);
  await done(owner,'set_sales_settings',{business_id:business.id,expected_revision:0,walk_in_customer_id:parties.walkin},business.scope);
  const setup=await read(owner,'sales_setup',{business_id:business.id},business.scope);
  assert.deepEqual([setup.currency,setup.items.map(i=>i.item_id).sort()],[currency,Object.keys(plan.prices).map(k=>items[k].id).sort()],'sells what its own profiles say');
  const list=await done(owner,'prepare_price_list',{scope_id:setup.price_scope_id,expected_revision:0,lines:Object.entries(plan.prices).map(([i,unit_price])=>({item_id:items[i].id,uom_id:items[i].uom,unit_price}))},business.scope);
  await done(owner,'approve_price',{scope_id:setup.price_scope_id,price_rule_id:list.price_rule_id,proof_id:list.proof_id,effective_from:now(-100)},business.scope);
  const openDrawer=async who=>{const count={site_id:shop.id,custodian_id:P[who],action:'OPEN',actual_at:now(-300),counted_amount:'0',currency},sheet=await done(who,'open_cash_sheet',{...count,expires_at:until()},shop.scope);
    const sheet_id=(await done(who,'register_cash_sheet',{...count,intent_id:sheet.intent_id,captured_at:now(-100)},shop.scope)).artifact_id;
    return (await done(who,'b04_manage_cash_shift',{...count,sheet_id},shop.scope)).result_id;};
  const drawer=await openDrawer(c1);
  const basket=(lines,over={})=>({customer_id:parties.walkin,price_version_id:list.price_rule_id,cash_shift_id:drawer,currency,channel:'COUNTER',delivery_method:'HAND_OVER',
    order_lines:lines.map(([i,qty],n)=>({line_key:String(n+1),item_id:items[i].id,uom_id:items[i].uom,qty})),...over});
  const sale=W.sale=await done(c1,'commit_order',basket(plan.sale.lines),shop.scope);assert.equal(sale.net_amount,plan.sale.net);
  await done(c1,'b04_record_cash_tender',{cash_shift_id:drawer,amount:plan.sale.net,currency,order_id:sale.order_id},shop.scope);
  // ---- the shelves and the books, by the figures worked out by hand above
  assert.deepEqual((await read(owner,'stock_on_hand',{business_id:business.id})).rows.map(r=>[r.site_label,r.item_label,r.quantity]).sort(),plan.left.map(([s,i,q])=>[sites[s].name.normalize('NFC'),items[i].name.normalize('NFC'),q]).sort());
  const books=Object.fromEntries((await admin`SELECT a.account_code c,sum(l.debit_base-l.credit_base)::float8 v FROM fin.journal_line l JOIN fin.account a ON a.id=l.account_id WHERE l.tenant_id=${T} GROUP BY 1`).map(r=>[r.c,r.v]));
  assert.deepEqual(books,plan.books,W.key);
  const [day]=(await read(owner,'daily_sales',{business_id:business.id,site_id:shop.id},business.scope)).rows;assert.deepEqual([Number(day.net),Number(day.cost)],[Number(plan.sale.net),Number(plan.sale.cost)]);
  Object.assign(W,{openDrawer,po_id,place,receive,basket,shop,drawer,list,business});
}

// The same drill: stock in the shop, equipment in the other business of the same legal entity. The shop takes it in; the other does not put it on a shelf.
async function equipment(H,W) {
  const {admin}=H,{owner,partner,give,sites,items,units,place,receive,T}=W,works=sites['W-1'];
  await give(partner,owner,['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'],works.scope);
  const line=[{line_key:'1',item_id:items.drill.id,uom_id:units.pc,qty:'2',unit_price:'5000'}],po=await place(line,'10000'),before=await H.census();
  const no=await receive(po,works,[['drill','1','pc']]);
  if(no.status===200)throw new Error('goods as equipment are received now: say here what the books and the shelf must show');
  assert.deepEqual([no.status,no.body.reason],[409,'RECEIPT_NOT_STOCK_HELD'],'an asset has its own rule, and never lands on a shelf');
  const d=H.delta(before,await H.census());for(const t of ['inv.movement','fin.journal','fin.cost_layer','pur.receipt_evidence'])assert.equal(d[t],undefined,t);
  const yes=await receive(po,sites['S-1'],[['drill','2','pc']]);assert.equal(yes.status,200,JSON.stringify(yes.body));
}

// Nothing of `other` is found by the Owner of `me`, whatever read is asked and wherever it is asked; and no command of `me` takes a thing of `other`.
async function apart(H,me,other) {
  const {admin}=H,{owner}=me,[c1]=me.clerks,reads=Object.entries(CONSOLE_OPS).filter(([,o])=>o.kind==='read'&&o.outcome==='SUPPORTED');
  const things=W=>({business_id:W.business.id,site_id:W.shop.id,entity_id:W.entity,location_id:W.shop.place,supplier_id:W.parties.supplier,customer_id:W.parties.walkin,party_id:W.parties.supplier,po_id:W.po_id,
    order_id:W.sale.order_id,item_id:W.items[Object.keys(W.items)[0]].id,price_rule_id:W.list.price_rule_id,cash_shift_id:W.drawer});
  // every id and every name the other workspace has: none may be read here
  const strange=new Set([other.T,other.R]),tables=[];
  for(const {t} of await admin`SELECT c.oid::regclass::text t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND n.nspname NOT IN ('pg_catalog','information_schema')
      AND (SELECT count(*) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname IN ('id','tenant_id') AND a.atttypid='uuid'::regtype)=2`){
    tables.push(t);for(const {id} of await admin.unsafe(`SELECT id::text id FROM ${t} WHERE tenant_id=$1`,[other.T]))strange.add(id);}
  for(const v of [...Object.values(other.items),...Object.values(other.sites)])strange.add(v.name.normalize('NFC'));
  const found=(body,said)=>{const text=JSON.stringify(body);return [...strange].filter(x=>!said.includes(x)&&text.includes(x));},input=(o,W)=>Object.fromEntries(Object.keys(o.fields).filter(f=>things(W)[f]).map(f=>[f,things(W)[f]]));
  const scopes=W=>[W.R,W.leaf,W.business.scope,W.shop.scope],open=new Set();
  for(const [op,o] of reads)for(let n=0;n<4;n++){
    const mine=await me.call(owner,op,input(o,me),scopes(me)[n]);assert.deepEqual(found(mine.body,[]),[],op+' shows another workspace');if(mine.status===200)open.add(op);
    const asked=input(o,other),theirs=await me.call(owner,op,asked,scopes(me)[n]);assert.deepEqual(found(theirs.body,Object.values(asked)),[],op+' answers about another workspace');
    const there=await me.call(owner,op,asked,scopes(other)[n]);assert.deepEqual(found(there.body,Object.values(asked)),[],op+' at a place of another workspace');
    const inside=await other.call(owner,op,asked,scopes(other)[n]);assert.notEqual(inside.status,200,op+' opens another workspace');
  }
  // the four that need a thing of their own to answer (an opening, a request, a setting) are the only ones that gave nothing here
  const silent=reads.map(([op])=>op).filter(op=>!open.has(op));assert.ok(silent.every(op=>['my_authority','resolve_effective_configuration','opening_plan','review_subject'].includes(op)),silent.join(' '));
  assert.ok(strange.size>200,'the scan knows what to look for');
  // ---- no command takes a thing of the other
  const theirRows=async()=>(await Promise.all(tables.map(t=>admin.unsafe(`SELECT count(*)::int n,max(updated)::text u FROM (SELECT x.*,to_jsonb(x)->>'updated_at' updated FROM ${t} x WHERE x.tenant_id=$1) y`,[other.T])))).map(([r],i)=>[tables[i],r.n,r.u]);
  const before=await H.census(),untouched=await theirRows(),line=(W,qty='1')=>{const [k]=Object.keys(W.items);return [{line_key:'1',item_id:W.items[k].id,uom_id:W.items[k].uom,qty}];};
  const no=async(what,r)=>{const x=await r;assert.notEqual(x.status,200,what+' '+JSON.stringify(x.body));return [what,x.status,x.body.reason??x.body.code];},own=[[Object.keys(me.items)[0],'1']],sell=over=>me.send(c1,'commit_order',me.basket(own,over),me.shop.scope);
  const said=[await no('their goods',sell({order_lines:line(other)})),await no('their customer',sell({customer_id:other.parties.walkin})),await no('their prices',sell({price_version_id:other.list.price_rule_id})),
    await no('their drawer',sell({cash_shift_id:other.drawer})),
    await no('in their workspace',other.send(c1,'commit_order',other.basket([[Object.keys(other.items)[0],'1']]),other.shop.scope)),
    await no('money for their sale',me.send(c1,'b04_record_cash_tender',{cash_shift_id:me.drawer,amount:'1',currency:me.currency,order_id:other.sale.order_id},me.shop.scope)),
    await no('from their supplier',me.send(owner,'request_purchase_approval',{entity_id:me.entity,supplier_id:other.parties.supplier,currency:me.currency,approved_limit:'10',lines:line(me).map(l=>({...l,unit_price:'10'})),valid_until:me.until()})),
    await no('for their company',me.send(owner,'request_purchase_approval',{entity_id:other.entity,supplier_id:me.parties.supplier,currency:me.currency,approved_limit:'10',lines:line(me).map(l=>({...l,unit_price:'10'})),valid_until:me.until()})),
    await no('their account',me.send(owner,'set_account_role',{entity_id:me.entity,role_key:'STOCK_WASTE',account_id:other.accounts['10'],expected_revision:0,effective_from:me.now(-1000)},me.leaf)),
    await no('a right at their shop',me.send(me.partner,'grant_authority_below_root',{subject_id:H.P[c1],action_key:'CommitOrder',place_id:other.shop.scope,valid_from:me.now(-25),valid_to:me.now(60000),effect:'ALLOW',delegable:false}))];
  assert.equal(said.length,10);
  const d=H.delta(before,await H.census());assert.deepEqual(d,{},'nothing is written by any of them');
  // a sale is made where its drawer stands: naming a shop of the other beside it changes nothing there
  const mine=await me.send(c1,'commit_order',me.basket(own),other.shop.scope);
  if(mine.status===200){assert.deepEqual((await admin`SELECT tenant_id t,site_id s FROM com.customer_order WHERE id=${mine.body.receipt.order_id}`).map(r=>[r.t,r.s]),[[me.T,me.shop.id]]);
    await me.done(c1,'b04_record_cash_tender',{cash_shift_id:me.drawer,amount:mine.body.receipt.net_amount,currency:me.currency,order_id:mine.body.receipt.order_id},me.shop.scope);}
  assert.deepEqual(await theirRows(),untouched,'the other workspace is as it was');
}

// `each` sales for each of two cashiers, one litre at a time, both at once; the shelf holds one litre less than they want.
async function busy(H,W,each) {
  const {admin,P,key}=H,{T,owner,partner,clerks:[c1,c2],shop,items,units,business,currency,basket}=W,qty=async()=>Number((await W.read(owner,'stock_on_hand',{business_id:business.id,site_id:shop.id})).rows.find(r=>r.item_id===items.enamel.id||r.item_label===items.enamel.name.normalize('NFC'))?.quantity??0);
  const {give,send,done,read}=W;
  await give(partner,c2,SELLS,shop.scope);await give(partner,owner,['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence'],shop.scope);
  const gallons=Math.ceil(each/2)+1,po=await W.place([{line_key:'1',item_id:items.enamel.id,uom_id:units.gal,qty:String(gallons),unit_price:'1600'}],String(gallons*1600));
  assert.equal((await W.receive(po,shop,[['enamel',String(gallons),'gal']])).status,200);
  const drawers={[c1]:W.drawer,[c2]:await W.openDrawer(c2)},start=await qty(),spare=start-(2*each-1),price=550,one=(who,q,k)=>send(who,'commit_order',basket([['enamel',q]],{cash_shift_id:drawers[who]}),shop.scope,k);
  const paid=(who,r)=>done(who,'b04_record_cash_tender',{cash_shift_id:drawers[who],amount:r.body.receipt.net_amount,currency,order_id:r.body.receipt.order_id},shop.scope);
  // what is too much goes in one sale, its button pressed twice at the same moment: it is one sale
  assert.ok(spare>0);const k=key('twice'),twice=await Promise.all([one(c1,String(spare),k),one(c1,String(spare),k)]);
  assert.deepEqual([twice.map(r=>r.status),twice.map(r=>r.body.status).sort(),new Set(twice.map(r=>r.body.receipt.order_id)).size],[[200,200],['COMMITTED','REPLAYED'],1],JSON.stringify(twice.map(r=>r.body)));
  assert.equal(await qty(),2*each-1);await paid(c1,twice[0]);
  const cash0=await admin`SELECT coalesce(sum(debit_base-credit_base),0)::float8 v FROM fin.journal_line l JOIN fin.account a ON a.id=l.account_id WHERE l.tenant_id=${T} AND a.account_code=${W.accountOf.CASH_ON_HAND}`.then(r=>r[0].v);
  const ms=[],took=async f=>{const t=performance.now(),r=await f();return [performance.now()-t,r];};
  const sell=async who=>{const out=[];for(let n=0;n<each;n++){const [t,r]=await took(()=>one(who,'1'));out.push(r);if(r.status===200){ms.push(t);await paid(who,r);}}return out;};
  const began=performance.now(),said=(await Promise.all([sell(c1),sell(c2)])).flat(),seconds=(performance.now()-began)/1000,sold=said.filter(r=>r.status===200),not=said.filter(r=>r.status!==200);
  assert.deepEqual([sold.length,not.length,await qty()],[2*each-1,1,0],JSON.stringify(not.map(r=>r.body)));
  assert.equal(new Set(sold.map(r=>r.body.receipt.order_id)).size,sold.length);assert.equal(new Set(sold.map(r=>r.body.receipt.order_code)).size,sold.length,'no two sales with one number');
  const books=await admin`SELECT a.account_code c,sum(l.debit_base-l.credit_base)::float8 v FROM fin.journal_line l JOIN fin.account a ON a.id=l.account_id WHERE l.tenant_id=${T} GROUP BY 1`.then(r=>Object.fromEntries(r.map(x=>[x.c,x.v])));
  assert.equal(books[W.accountOf.CASH_ON_HAND]-cash0,sold.length*price);assert.ok(Math.abs(Object.values(books).reduce((a,b)=>a+b,0))<1e-6,'the books balance');
  const [{below}]=await admin`SELECT count(*)::int below FROM (SELECT a.id,sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END) q FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id)
    WHERE a.tenant_id=${T} GROUP BY 1) x WHERE q<0`;assert.equal(below,0);
  const mid=a=>Math.round([...a].sort((x,y)=>x-y)[Math.floor(a.length/2)]),reads={};
  for(const [op,input] of [['stock_on_hand',{business_id:business.id}],['stock_valuation',{business_id:business.id}],['journals',{business_id:business.id}],['trial_balance',{business_id:business.id}],
    ['daily_sales',{business_id:business.id,site_id:shop.id}],['sales',{business_id:business.id,site_id:shop.id}],['stock_movements',{business_id:business.id}]]){const [t,r]=await took(()=>W.call(owner,op,input,business.scope));assert.equal(r.status,200,op+JSON.stringify(r.body));reads[op]=Math.round(t);}
  return {sales:sold.length,seconds:Math.round(seconds*10)/10,sale_ms:mid(ms),first_ms:mid(ms.slice(0,20)),last_ms:mid(ms.slice(-20)),longest_ms:Math.round(Math.max(...ms)),refused:not[0].body.reason,read_ms:reads};
}

// 10 sent from S-1, 8 received at S-2, 2 on the way under that shipment; a repeated request changes nothing; then the 2 are settled with another person's yes.
async function tenEightTwo(H,W,sender,other,{item,value:[sent,came,open],end}) {
  const {admin,w,S,P,key,as}=H,{T,R,partner,approver,clerks:[,taker],entity,leaf,sites,items,accounts,currency,give,done,review,now,until}=W,from=sites['S-1'],to=sites['S-2'];
  const [{ready}]=await admin`SELECT to_regprocedure('api.dispatch_stock(text,uuid,jsonb,text)') IS NOT NULL AND EXISTS (SELECT FROM iam.grantable_action WHERE action_key='DispatchStock' AND state='SUPPORTED') ready`;
  if(!ready){W.stops.transfer='STOCK_SOURCE_NOT_ADMITTED';return;}
  const call=(fn,who,q,k=key('tr'))=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${T}::uuid,${tx.json(q)},${k})`.then(r=>r[0])),refused=async(want,f)=>{const before=await H.census();await assert.rejects(f,e=>e.message.includes(want)||assert.fail(e.message));
    const d=H.delta(before,await H.census());for(const t of ['inv.movement','inv.transfer','inv.transfer_event','fin.journal'])assert.equal(d[t],undefined,want+' writes '+t);};
  const PAPER=['OpenEvidenceIntent','RegisterStockSheetEvidence'];
  await give(partner,sender,[...PAPER,'DispatchStock','ConfirmReceipt','SettleTransfer'],from.scope);await give(partner,sender,['ConfirmReceipt'],to.scope);await give(partner,taker,[...PAPER,'ConfirmReceipt'],to.scope);
  await give(partner,sender,['SettleTransfer']);
  for(const [role_key,code] of [['GOODS_IN_TRANSIT','91'],['STOCK_WASTE','92']])await call('set_account_role',sender,{entity_id:entity,role_key,account_id:accounts[code],expected_revision:0,effective_from:now(-1000)});
  const sheet=async(who,at,sheet_kind)=>{const body=Buffer.from(JSON.stringify({schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'T-'+uuid().slice(0,6),sheet_kind})),hash=createHash('sha256').update(body).digest('hex');
    const i=await call('open_evidence_intent',who,{scope_id:at.scope,intent_kind:'STOCK_SHEET',intent_key:key('sheet'),target_key:'stock_sheet',version_key:'e5-r1',target_digest:hash,expires_at:until()});
    return (await call('register_evidence_artifact',who,{scope_id:at.scope,kind:'STOCK_SHEET',subject_kind:'STOCK_SHEET_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${T}/${uuid()}`,expected_content_hash:hash,captured_at:now(-1000),
      source_description:'কাল্পনিক মজুতের কাগজ',content_base64:body.toString('base64')})).artifact_id;};
  const it=items[item],line=(qty,over={})=>({line_key:key('l').slice(-12),item_id:it.id,qty,uom_id:it.uom,...over}),shelf=async at=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END),0))::float8 q
    FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${it.id} AND a.location_id=${at.place}`)[0].q;
  const book=async(code,at)=>(await admin`SELECT coalesce(sum(debit_base-credit_base),0)::float8 v FROM fin.journal_line WHERE account_id=${accounts[code]} AND (${at?.id??null}::uuid IS NULL OR site_id=${at?.id??null}::uuid)`)[0].v;
  const goods=async()=>[await shelf(from),await shelf(to)],inventory=W.accountOf.INVENTORY,start=await goods(),stock0=await book(inventory),before=await book('92');
  const read=(who,at,X=W)=>as(who,tx=>tx`SELECT * FROM api.stock_transfers(${S(who)},${X.T}::uuid,${at.id}::uuid)`),mine=async at=>(await read(sender,at)).find(r=>r.transfer_id===transfer_id);

  // ---- 10 leave
  const transfer_id=uuid(),out={transfer_id,from_location_id:from.place,to_location_id:to.place,lines:[line('10')],dispatched_at:now(-50),evidence_ids:[await sheet(sender,from,'TRANSFER_OUT')]},k1=key('out');
  const one=await call('dispatch_stock',sender,out,k1),same=await call('dispatch_stock',sender,out,k1);assert.deepEqual([same.result_id,same.replayed],[one.result_id,true]);
  assert.deepEqual([await goods(),await book('91'),await book(inventory)-stock0],[[start[0]-10,start[1]],Number(sent),-Number(sent)],'10 have left, and nobody has them yet');
  await refused('transfer_already_dispatched',()=>call('dispatch_stock',sender,{...out,evidence_ids:[out.evidence_ids[0]]}));                 // the same shipment is not sent twice
  // ---- 8 arrive, said by somebody else
  const [{source_line_id}]=(await mine(to)).lines;
  const arrived=async(who,qty)=>({transfer_id,received_lines:[line(qty,{source_line_id})],received_at:now(-20),evidence_ids:[await sheet(who,to,'TRANSFER_IN')]});
  await give(partner,sender,PAPER,to.scope);const own=await arrived(sender,'8');await refused('transfer_received_by_its_sender',()=>call('confirm_receipt',sender,own));
  const tooMany=await arrived(taker,'11');await refused('transfer_more_than_on_the_way',()=>call('confirm_receipt',taker,tooMany));
  const eight=await arrived(taker,'8'),k2=key('in'),got=await call('confirm_receipt',taker,eight,k2);assert.equal((await call('confirm_receipt',taker,eight,k2)).result_id,got.result_id);
  assert.deepEqual([await goods(),await book('91'),await book('91',from),await book('91',to)],[[start[0]-10,start[1]+8],Number(open),Number(open),0],'8 are on the other shelf, and 2 with their value wait at the shop they left');
  assert.equal(await book(inventory)-stock0,Number(came)-Number(sent));
  const seen=await mine(from),[left]=seen.lines;assert.deepEqual([seen.state,left.sent_qty,left.received_qty,left.on_the_way_qty],['PART_RECEIVED','10','8','2'],JSON.stringify(seen));
  // An id, a time, a name and the number of a paper are made up anew on every run and may hold these digits by chance: they are left out, everything else is looked at, the names of the fields too.
  const fields=new Set(),shown=JSON.stringify(seen,(k,v)=>{fields.add(k);return /_id$|_at$|_name$|^sheet_no$/.test(k)?undefined:v;});
  for(const money of [sent,came,open])assert.ok(!shown.includes(money),'the read shows no money: '+shown);
  assert.deepEqual([...fields].filter(k=>/value|cost|price|amount|worth|currency|debit|credit/.test(k)),[],'the read has no field for money');
  const again=await arrived(taker,'2');await refused('transfer_already_received',()=>call('confirm_receipt',taker,again));
  // ---- the 2: one person says what became of them, another agrees to exactly that
  const last={transfer_id,settlement_kind:end,lines:[line('2',{source_line_id})],reason:'কাল্পনিক: দুজনে মিলে খুঁজে দেখা হয়েছে',actual_at:now(-5),evidence_ids:[await sheet(sender,from,'TRANSFER_SETTLE')]};
  await refused('APPROVAL',()=>call('settle_transfer',sender,last));
  const [{p:plan}]=await admin`SELECT api._transfer_event_plan(${T}::uuid,api._transfer_request(${admin.json(last)}::jsonb,'SettleTransfer'),${end},clock_timestamp()) p`;assert.equal(String(plan.value),open);   // the console will ask with it
  const [ask]=await as(sender,tx=>tx`SELECT * FROM api.request_effect_approval(${S(sender)},${T}::uuid,${R}::uuid,'SettleTransfer',${open},${currency},${plan.effect_digest},${new Date(Date.now()+3_600_000)},NULL)`);await review(ask.request_id);
  const k3=key('end'),settled=await call('settle_transfer',sender,last,k3);assert.equal((await call('settle_transfer',sender,last,k3)).result_id,settled.result_id);
  const back=end==='RETURNED'?2:0;
  assert.deepEqual([await goods(),await book('91'),await book('92')-before],[[start[0]-10+back,start[1]+8],0,end==='LOST'?Number(open):0]);assert.equal(await book(inventory)-stock0,end==='LOST'?-Number(open):0);
  assert.equal((await mine(from)).state,'SETTLED');
  // ---- the other workspace learns nothing of it and cannot touch it
  await assert.rejects(()=>read(other.owner,from));await assert.rejects(()=>read(other.owner,from,other));
  await refused('authority held',()=>as(other.owner,tx=>tx`SELECT * FROM api.confirm_receipt(${S(other.owner)},${other.T}::uuid,${tx.json(again)},${key('no')})`));
}
