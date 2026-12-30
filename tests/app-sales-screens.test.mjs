// L2 sale (Center H-21.32): the counter (S12), money from a customer (B40, S12), the price list and the sales choices (B32), a cashier's drawer (S13),
// one voucher and the sales reports (B31, B37, B40). The browser part runs the real app against a scripted server: start, at the end of this file.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {basketTotal,changeDue,openTills,salesRefusal,shortCost,validMoney,validPercent} from '../web/app-sales.js';
import {deskOps,deskReady,placeOps,salesPages,stepOps} from '../web/app-actions.js';
import {APP_REPORTS,MENU,screenOps,screenState,taskOps,validReport} from '../web/app-main.js';

test('The basket and the change are exact, and nothing is guessed',()=>{
  const line=(qty,price)=>({qty,price});
  assert.equal(basketTotal([line('2','10.50'),line('1','3')]),'24');
  assert.equal(basketTotal([line('0.1','0.2'),line('0.1','0.1')]),'0.03');
  assert.equal(basketTotal([line('1','0')]),'0','a gift costs nothing');
  assert.equal(basketTotal([line('0.000000000001','0.00000001')]),null,'finer than can be reckoned exactly');
  for (const bad of [[],[line('','1')],[line('0','1')],[line('1','')],[line('1e3','1')],[line('1','-1')]]) assert.equal(basketTotal(bad),null);
  assert.equal(changeDue('50','23.70'),'26.3');
  assert.equal(changeDue('20','20'),'0');
  assert.equal(changeDue('19.99999999','20'),null);
  assert.equal(changeDue('','20'),null);
  for (const [value,ok] of [['0.00000001',true],['0',false],['01',false],['1.123456789',false],['-1',false],['',false]]) assert.equal(validMoney(value),ok,value);
  assert.ok(validMoney('0',true));
  for (const [value,ok] of [['0',true],['100',true],['100.00000001',false],['12.5',true],['x',false]]) assert.equal(validPercent(value),ok,value);
});
test('A cost of many decimals is shown short enough to compare with a price',()=>{
  for (const [cost,shown] of [['10.76923077','10.77'],['3.5','3.5'],['12','12'],['1.004','1'],['0.00031','0.00031'],['x','x']]) assert.equal(shortCost(cost),shown,cost);
});
test('Money goes into an open drawer of the person, or of another one only where the business has chosen so',()=>{
  const drawers=[{id:1,mine:true,state:'OPEN'},{id:2,mine:false,state:'OPEN'},{id:3,mine:true,state:'HELD'}];
  const ids=settings=>openTills({drawers,settings}).map(x=>x.id);
  assert.deepEqual(ids({cash_only_into_own_drawer:true}),[1]);
  assert.deepEqual(ids({cash_only_into_own_drawer:false}),[1,2]);
  assert.deepEqual(ids(null),[1]);
});
test('Each reason for which the day of a shop says that goods or cash moved has a word',()=>{
  // the newest body of the read says which reasons there are
  const words=JSON.parse(readFileSync('web/app-locales.json','utf8')).messages, head='FUNCTION api.ui_shop_day(', body=readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync('migrations/'+f,'utf8')).filter(x=>x.includes(head)).at(-1).split(head)[1];
  for (const [part,end,name,least] of [['moved','AS kind','move',14],['flows','GROUP BY','cash',8]]) {
    const said=body.split(part+' AS MATERIALIZED (')[1].split(end)[0], kinds=new Set([...said.matchAll(/(?:THEN|ELSE) '([A-Z_]+)'/g)].map(m=>m[1]));
    assert.ok(kinds.size>=least,[...kinds].join(' '));
    for (const k of kinds) assert.ok(words[`ap.close.${name}.${k}`]?.BN,k);
  }
});
test('A refusal of a sale has its own words, and an unknown one is still explained',()=>{
  assert.equal(salesRefusal('stock_negative_not_allowed'),'ap.sale.no.stock');
  assert.equal(salesRefusal('sale_unpaid_before_next'),'ap.sale.no.unpaid');
  assert.equal(salesRefusal('cancel_order_same_person'),'ap.sale.no.second');
  assert.equal(salesRefusal('accept_return_same_person'),'ap.sale.no.second');
  assert.deepEqual(['return_paper_required','return_slip_mismatch','return_slip_used','return_slip_no_used','return_too_late'].map(x=>salesRefusal(x)),['ap.sale.no.paper','ap.sale.no.paper','ap.sale.no.paper','ap.sale.no.paperTwice','ap.sale.no.late']);
  assert.equal(salesRefusal('return_more_than_sold'),'ap.sale.no.back');
  assert.equal(salesRefusal('cash_refund_not_enough_cash'),'ap.sale.no.till');
  assert.deepEqual(['cash_difference_already_posted','cash_difference_other_count'].map(x=>salesRefusal(x)),['ap.sale.no.taken','ap.sale.no.again']);
  assert.deepEqual(['cash_tender_bills_owed','cash_tender_advance_without_name','customer_advance_used_up','CUSTOMER_ADVANCE_OTHER_SITE_HELD','CUSTOMER_ADVANCE_OFF'].map(x=>salesRefusal(x)),['ap.sale.no.owes','ap.sale.no.named','ap.sale.no.advance','ap.sale.no.far','ap.sale.no.more']);
  // the same paper sent twice, a moment that does not fit, a shop that is paused, an approval of another return
  for (const [word,keys] of [['taken','cash_tender_paper_used cash_refund_paper_used cash_sheet_used'],['again','cash_refund_in_future cash_refund_before_cancellation cash_shift_account_changed'],['site','cash_shift_site_state sale_site_not_active'],['back','cancel_order_review_mismatch']])
    for (const key of keys.split(' ')) assert.equal(salesRefusal(key),'ap.sale.no.'+word,key);
  assert.equal(salesRefusal('something_new'),'ap.no.other');
});
test('Each task opens with the list it reads, a step inside it is not a task of its own, and a place of work is asked for',()=>{
  const feeds=[['sales_counter',['commit_order','b04_record_cash_tender']],['sales_setup',['set_sales_settings','prepare_price_list','approve_price']],['cash_drawers',['b04_manage_cash_shift','b04_record_cash_handover']]];
  for (const op of ['sales_counter','sales_setup','cash_drawers','open_cash_sheet','register_cash_sheet','sale','open_return_slip','register_return_slip','request_sale_return_approval','cancel_order','use_customer_advance','request_advance_refund_approval','request_part_return_approval','accept_return','b04_record_verified_refund']) assert.ok(stepOps.includes(op) && salesPages.includes(deskOps[op]),op);
  const ops=Object.fromEntries(Object.keys(deskOps).map(op=>[op,{kind:'command',outcome:'SUPPORTED',action:'CommitOrder'}]));
  for (const [read,commands] of feeds) for (const op of commands) {
    assert.ok(salesPages.includes(deskOps[op]) && placeOps.includes(op),op);
    assert.equal(deskReady({ops:{}},op),false,op);
    assert.equal(deskReady({ops:{[read]:{kind:'read',outcome:'SUPPORTED'}}},op),true,op);
  }
  const at=id=>MENU.find(x=>x.id===id);
  // The server sells over the counter only: a custom order and an online order do not become live with it.
  for (const id of ['PB6','PE2']) assert.equal(screenState({ops:{commit_order:ops.commit_order}},at(id)),'DESIGN',id);
  assert.equal(screenState({ops:{commit_order:ops.commit_order,sales_counter:{kind:'read',outcome:'SUPPORTED'}}},at('S12')),'LIVE');
  for (const id of ['S12','S13','B32','B31']) for (const op of stepOps) assert.ok(!taskOps({ops},at(id)).includes(op),id+' '+op);
  assert.ok(taskOps({ops},at('S12')).includes('commit_order') && taskOps({ops},at('S13')).includes('b04_manage_cash_shift') && taskOps({ops},at('B32')).includes('prepare_price_list'));
  assert.ok(screenOps({ops},at('S13')).includes('open_cash_sheet') && screenOps({ops},at('B31')).includes('sale'),'the screen still reaches the step');
});
test('Sales, dues, payments and the day are shown only when every row is whole',()=>{
  const business='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222',route={level:'b',business};
  const check=(op,row)=>validReport({as_of:'2026-12-24T10:00:00Z',complete:true,rows:[row]},route,'t',op);
  const base={business_id:business,site_id:site,site_label:'WH-1',currency:'BDT'};
  const sale={...base,id:site,order_code:'BK-1',customer_label:'Rahim_2',state:'PARTIAL',gross:'10',discount:'0',net:'10',paid:'4',owed:'6'};
  const paid={...base,id:site,order_id:site,order_code:'BK-1',customer_label:'Rahim_2',amount:'-4'},day={...base,day:'2026-12-24',orders:2,gross:'10',discount:'0',net:'10',received:'4',owed:'6'};
  assert.deepEqual([APP_REPORTS.B31,APP_REPORTS.B37,APP_REPORTS.B40],['sales','customer_dues','customer_payments']);
  assert.ok(check('sales',sale) && check('customer_dues',sale) && check('customer_payments',paid) && check('daily_sales',day) && check('daily_sales',{...day,cost:'3'}) && check('sales',{...sale,state:'CANCELLED',paid:'0',owed:'0'}) &&
    check('sales',{...sale,state:'RETURNED',returned:'10',paid:'0',owed:'0'}) && check('daily_sales',{...day,back_waste:'1.5'}));
  assert.ok(!check('sales',{...sale,returned:3}) && !check('daily_sales',{...day,back_waste:null,cost:3}) && !check('daily_sales',{...day,back_waste:1.5}));
  for (const change of [{state:'NEW'},{owed:undefined},{net:10},{currency:'taka'},{customer_label:null},{order_code:''},{site_id:'x'}]) assert.equal(check('sales',{...sale,...change}),false,JSON.stringify(change));
  assert.equal(check('customer_payments',{...paid,amount:null}),false);
  assert.ok(check('customer_payments',{...paid,kind:'ADVANCE',order_id:null,order_code:null}) && check('customer_payments',{...paid,kind:'FROM_ADVANCE'}) && check('daily_sales',{...day,advance_in:'1',advance_back:'0',from_advance:'2'}));
  assert.ok(!check('customer_payments',{...paid,kind:'BILL',order_id:null,order_code:null}) && !check('customer_payments',{...paid,order_code:null}) && !check('daily_sales',{...day,advance_in:1}));
  const loss={...base,id:site,order_id:site,order_code:'BK-1',day:'2026-12-24',item_label:'Cake',unit:'pcs',qty:'1',net:'8',cost:'10.5',loss:'2.5'};
  assert.ok(check('below_cost',loss));
  for (const change of [{cost:undefined},{loss:2.5},{order_id:'x'},{item_label:null},{unit:null},{day:'24-12-2026'},{currency:'taka'}]) assert.equal(check('below_cost',{...loss,...change}),false,JSON.stringify(change));
  for (const change of [{day:'2026-13-01'},{orders:'2'},{received:undefined},{cost:3}]) assert.equal(check('daily_sales',{...day,...change}),false,JSON.stringify(change));
});
test('Prices, the drawer, a sale, its money and the reports run from the screen, each step once and at its own place',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html','<html data-theme="light"',1))   # the real shell always sets a theme
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844))
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    count=page.evaluate(sys.stdin.read(),json.loads(Path('web/app-locales.json').read_text())['messages'])
    assert count>15,count
    for n in range(count):
        name=page.evaluate('n=>window.steps[n]()',n)
        assert not page.evaluate('lost()'),(n,page.evaluate('lost()'))
        if not name: continue
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_timeout(60)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                fault=page.evaluate('n=>check(n)',name)
                assert not fault,(lang,width,fault)
        page.set_viewport_size(dict(width=390,height=844))
    assert not errors,errors
    browser.close()
`],{input:start.toString(),stdio:['pipe','ignore','inherit']});
});

// The browser side; it runs in the page, not in node: a scripted server and the steps a person takes. Each step is an entry of `steps`; a step
// that ends on a page worth a look returns its name, and the driver then checks that page in every width and language with `check`.
async function start(words) {
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,BS,B,S,SS,WALK,RAHIM,PCS]=[1,2,3,4,5,6,7,8,9].map(u);
  const id=n=>'a'+n.repeat(7)+'-'+n.repeat(4)+'-4'+n.repeat(3)+'-8'+n.repeat(3)+'-'+n.repeat(12);
  const [CAKE,BUN,LIST,PROOF,TILL,ME,OTHER,RECEIPT,SHELF,BACK]=['0','1','2','3','4','5','6','7','8','9'].map(id);
  const SALE=n=>`b0000000-0000-4000-8000-00000000000${n}`;
  const LINE=n=>`c0000000-0000-4000-8000-00000000000${n}`;
  const ids={T,E,BS,B,S,SS,WALK,RAHIM,PCS,CAKE,BUN,LIST,PROOF,TILL,ME,OTHER,RECEIPT,SHELF,BACK};
  const at='2026-12-24T10:00:00.000Z',w=(key,p={})=>Object.entries(p).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',v),words[key].BN);
  const world=window.world={me:ME,settings:null,lists:[],drawers:[],sales:[],drop:null,refuse:{},releasable:false,advances:[]}, sent=window.sent=[], asked=[];
  const ok=receipt=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:RECEIPT,...receipt}}}), no=(status,code,reason)=>({status,body:{code,reason}});
  const lines=()=>world.lists.find(x=>x.state==='IN_FORCE')?.lines ?? [];
  const label={[CAKE]:'Synthetic cake',[BUN]:'T20 bun'}, people={[WALK]:'Synthetic walk-in',[RAHIM]:'Rahim_2'};
  // A long list of customers: the server leaves Rahim out, says so, and finds him by name.
  const crowd=(find,rows)=>{ const found=find ? rows.filter(x=>x.label.toLowerCase().includes(find.toLowerCase())) : world.crowd ? rows.filter(x=>x.id!==RAHIM) : rows; return {customers:found,customers_more:find ? 0 : rows.length-found.length}; };
  const missing=()=>[...(world.settings?[]:['SALES_SETTINGS_MISSING']),...(lines().length?[]:['PRICE_LIST_MISSING']),...(world.noRole?['ACCOUNT_ROLE_UNASSIGNED:SALES_REVENUE']:[])];
  const drawers=()=>world.drawers.filter(d=>d.state!=='CLOSED').map(d=>({cash_shift_id:d.cash_shift_id,mine:d.custodian_id===world.me,opened_at:at,currency:'BDT',state:d.state}));
  const ADVANCE=n=>`d0000000-0000-4000-8000-00000000000${n}`, CASH=n=>`e0000000-0000-4000-8000-00000000000${n}`, OWES=n=>`f0000000-0000-4000-8000-00000000000${n}`;
  const keep=(party,amount)=>{ const n=world.advances.length+1; world.advances.push({id:ADVANCE(n),tender_id:CASH(n),customer_id:party,customer_label:people[party],taken_at:at,currency:'BDT',amount,left:amount,requests:[]}); };
  const bill=x=>({order_id:x.id,order_code:x.order_code,open_item_id:OWES(x.id.at(-1)),named:x.customer_id!==WALK,customer_id:x.customer_id,customer_label:people[x.customer_id],sold_at:at,on_credit:x.on_credit,cash_shift_id:TILL,currency:'BDT',net:x.net,owed:x.owed});
  const unit=()=>'pcs';
  const row=x=>({id:x.id,returned:x.returned ?? '0',business_id:B,site_id:S,site_label:'North WH-1',order_code:x.order_code,customer_id:x.customer_id,customer_label:people[x.customer_id],sold_at:at,on_credit:x.on_credit,
    currency:'BDT',gross:x.gross,discount:'0',net:x.net,paid:x.paid,owed:x.owed,state:x.back?'CANCELLED':x.owed==='0'?'PAID':x.paid==='0'?'UNPAID':'PARTIAL'});
  const list=(input,rows)=>({as_of:at,snapshot:'f'.repeat(64),page:0,next_page:null,complete:true,business_id:input.business_id,site_id:input.site_id??null,rows});
  const commands={set_sales_settings:'SetSalesSettings',prepare_price_list:'PreparePriceList',approve_price:'ApprovePrice',commit_order:'CommitOrder',b04_record_cash_tender:'RecordCashTender',
    open_cash_sheet:'OpenEvidenceIntent',register_cash_sheet:'RegisterCashCountEvidence',b04_manage_cash_shift:'ManageCashShift',open_handover_sheet:'OpenEvidenceIntent',register_handover_sheet:'RegisterCashCountEvidence',b04_record_cash_handover:'RecordCashHandover',
    open_return_slip:'OpenEvidenceIntent',register_return_slip:'RegisterSaleReturnEvidence',request_sale_return_approval:'CancelOrder',cancel_order:'CancelOrder',request_part_return_approval:'AcceptReturn',accept_return:'AcceptReturn',b04_record_verified_refund:'RecordVerifiedRefund',
    use_customer_advance:'AllocateOpenItem',request_advance_refund_approval:'RecordVerifiedRefund',request_cash_difference_approval:'ManageCashShift',b04_post_cash_difference:'ManageCashShift'};
  const shift={}, owedBack=()=>world.sales.filter(x=>x.back?.left);
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North WH-1',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:BS,scope_kind:'BUSINESS',label:'Bakery',entity_id:E,business_id:B},{kind:'PLACE',scope_id:SS,scope_kind:'SITE',label:'North WH-1',entity_id:E,business_id:B,site_id:S}]}),
    sales_setup:input=>{ const shown=world.lists.find(x=>x.price_rule_id===(input.price_rule_id ?? world.lists.find(y=>y.state==='IN_FORCE')?.price_rule_id ?? world.lists[0]?.price_rule_id));
      return {as_of:at,complete:true,business_id:B,business_label:'Bakery',price_scope_id:BS,currency:'BDT',shown:shown?.price_rule_id ?? null,
        lists:world.lists.map(({lines,...x})=>({...x,line_count:lines.length,prepared_by_me:x.by===world.me})),
        lines:(shown?.lines ?? []).map(x=>({...x,item_label:label[x.item_id],unit:'pcs',...(world.noCost?{}:{cost:x.item_id===CAKE?'10.76923077':'2.5',below_cost:x.item_id===CAKE})})),
        items:[CAKE,BUN].map(item_id=>({item_id,item_label:label[item_id],units:[{uom_id:PCS,unit:'pcs',usual:true}]})),items_more:world.items_more ?? 0,
        settings:{revision:world.settings?1:0,walk_in_customer_id:null,max_discount_percent:'0',customer_credit_allowed:false,walk_in_unpaid_stops_next_sale:true,cash_only_into_own_drawer:true,price_needs_second_person:false,sale_below_cost_stops:false,return_paper_required:false,customer_advance_allowed:true,return_days_limit:null,
          ...world.settings,walk_in_customer_label:people[world.settings?.walk_in_customer_id] ?? null,sites:[{site_id:S,site_label:'North WH-1',location_id:world.from ?? SHELF,chosen:!!world.from,locations:[{location_id:SHELF,location_code:'SHELF-1'},{location_id:BACK,location_code:'BACK-2'}]}],
          ...crowd(input.find,[{id:WALK,label:people[WALK]},{id:RAHIM,label:people[RAHIM]}])}}; },
    sales_counter:input=>({as_of:at,complete:true,business_id:B,site_id:S,site_label:'North WH-1',missing:missing(),settings:world.settings,walk_in:world.settings?{id:WALK,label:people[WALK]}:null,sells_from:SHELF,
      price_list:lines().length?{id:LIST,effective_from:at,currency:'BDT',lines:lines().map(x=>({...x,item_label:label[x.item_id],unit:'pcs',on_sale:true}))}:null,
      ...crowd(input.find,[{id:RAHIM,label:people[RAHIM],credit:!world.noCredit}]),drawers:drawers(),unpaid_count:world.sales.filter(x=>x.owed!=='0').length,unpaid:world.sales.filter(x=>x.owed!=='0').map(bill),
      advance_missing:world.noAdvanceRole?['ACCOUNT_ROLE_UNASSIGNED:CUSTOMER_ADVANCE']:[],advances_count:world.advances.filter(x=>x.left!=='0').length,advances:world.advances.filter(x=>x.left!=='0'),
      give_back_count:owedBack().length,give_back:owedBack().map(x=>({order_id:x.id,order_code:x.order_code,customer_label:people[x.customer_id],cancelled_at:at,currency:'BDT',amount:x.back.left}))}),
    cash_drawers:()=>({as_of:at,complete:true,business_id:B,site_id:S,site_label:'North WH-1',my_id:world.me,currency:'BDT',missing:[],...(world.safes?{safes:world.safes}:{}),...(world.offs?{can_post_difference:!world.mayNot}:{}),
      drawers:world.drawers.map(d=>({...d,...(world.offs?{differences:world.offs.filter(x=>x.of===d.cash_shift_id).map(({of,...x})=>x)}:{}),mine:d.custodian_id===world.me,...(world.safes?{handovers:d.custodian_id===world.me?world.handed:world.told ?? null}:{}),can_release:d.state==='HELD' && world.releasable,unpaid_sales:d.state==='CLOSED'?null:world.sales.filter(x=>x.owed!=='0' && !x.on_credit).length}))}),
    sales:input=>list(input,world.sales.map(row)),
    customer_dues:input=>list(input,world.sales.filter(x=>x.owed!=='0').map(row)),
    customer_payments:input=>list(input,[...world.advances.map(x=>({id:x.tender_id,business_id:B,site_id:S,site_label:'North WH-1',kind:'ADVANCE',order_id:null,order_code:null,customer_id:x.customer_id,customer_label:x.customer_label,currency:'BDT',amount:x.amount,paid_at:at})),
      ...world.sales.filter(x=>x.paid!=='0').map(x=>({id:RECEIPT,kind:'BILL',business_id:B,site_id:S,site_label:'North WH-1',order_id:x.id,order_code:x.order_code,customer_id:x.customer_id,customer_label:people[x.customer_id],
      currency:'BDT',amount:x.paid,paid_at:at}))]),
    daily_sales:input=>list(input,[{day:'2026-12-24',business_id:B,site_id:S,site_label:'North WH-1',currency:'BDT',orders:2,gross:'34.5',discount:'0.5',net:'34',received:'24',owed:'10',cost:'14',back_orders:1,back_net:'24',given_back:'9',to_give_back:'15',back_cost:'4',back_parts:1,back_waste:'1.25',advance_in:'7',advance_back:'2',from_advance:'5'}]),
    // A day of a shop: today it still runs, yesterday is settled.
    shop_day:input=>{ const today='2026-12-24',day=input.day ?? today,past=day<today,till=world.closeDrawer ?? {}; return {as_of:at,complete:!world.longDay,business_id:B,site_id:S,site_label:'North WH-1',currency:'BDT',day,today,from_at:at,to_at:at,over:past,state:past?'SETTLED':'OPEN',
      drawers:past ? [] : [{cash_shift_id:TILL,custodian_id:world.me,mine:true,opened_at:at,counted_at:null,state:'OPEN',currency:'BDT'},{cash_shift_id:RECEIPT,custodian_id:OTHER,mine:false,opened_at:at,counted_at:at,state:'CLOSED',currency:'BDT',opening:'100',tenders_in:'24',tenders_out:'7',handovers_in:'0',handovers_out:'50',expected:'67',counted:'64',difference:'-3',difference_posted:false,opening_difference:'2',opening_difference_posted:true,...till}],
      sales:past ? [] : [{currency:'BDT',orders:2,gross:'34.5',discount:'0.5',net:'34',received:'24',owed:'10',cost:'123456.75',back_orders:0,back_parts:0,back_net:'0',back_cost:'3.5',back_waste:'0',given_back:'0',to_give_back:'0',advance_in:'0',advance_back:'0',from_advance:'0'}],
      cash:past ? [] : [{kind:'CUSTOMERS_IN',count:2,amount:'24',currency:'BDT'},{kind:'RUNNING_COST',count:1,amount:'-7',currency:'BDT'},{kind:'TO_SAFE',count:1,amount:'-50',currency:'BDT'},...world.cashBack ?? []],cash_net:past?'0':'-33',cash_agrees:!world.cashOff,
      stock:[{item_id:CAKE,item_label:label[CAKE],unit:'pcs',began:'12',moves:past?[]:[{kind:'SOLD',qty:'-3'},{kind:'WASTED',qty:'-1.5'}],left:past?'12':'7.5'}],
      open:past ? [] : world.waits ? world.waits.map(kind=>({kind,count:1,earlier:0})) : [{kind:'DRAWER_RUNNING',count:1,earlier:0},{kind:'DIFFERENCE_NOT_POSTED',count:1,earlier:0},{kind:'SALE_UNPAID',count:3,earlier:2,amount:'10'}]}; },
    below_cost:input=>list(input,[{id:RECEIPT,order_id:SALE(1),order_code:'BK-1',sold_at:at,day:'2026-12-24',item_id:CAKE,item_label:label[CAKE],qty:'1',unit:'pcs',net:'8',cost:'10.5',loss:'2.5',business_id:B,site_id:S,site_label:'North WH-1',currency:'BDT'}]),
    sale:input=>{ const x=world.sales.find(y=>y.id===input.order_id); return {as_of:at,complete:true,...row(x),business_label:'Bakery',returned:x.returned ?? '0',return_rules:world.rules ?? {paper_required:false,days_limit:null,last_day:null,too_late:false},
      returns:x.parts ?? [],refund:x.refund ? {return_id:SHELF,tender_id:RECEIPT,paid_at:at,currency:'BDT',cash_only_from_own_drawer:true,drawers:drawers(),...x.refund} : null,
      return_requests:world.partAsked?.order_id===x.id ? [{request_id:PROOF,state:world.partState ?? 'SUBMITTED',mine:true,asked_at:at,valid_until:'2099-01-01T00:00:00Z',can_finish:world.partState==='APPROVED' && !world.partOld,approver_involved:false,outdated:!!world.partOld,return:world.partAsked}] : [],
      lines:x.lines.map((l,i)=>({id:LINE(i+1),line_no:i+1,precision:0,left:String(l.qty-(l.back ?? 0)),returned:String(l.back ?? 0),item_id:l.item_id,item_label:label[l.item_id],
      uom_id:PCS,unit:'pcs',qty:l.qty,unit_price:'10.5',discount:'0',net:x.net})),payments:x.paid==='0'?[]:[{id:RECEIPT,amount:x.paid,paid_at:at,from_advance:!!x.fromAdvance}],
      cancellation:x.back?{id:BACK,cancelled_at:at,reason:x.back.reason,paper_no:x.back.paper_no ?? null,paid:x.paid,cash_only_from_own_drawer:true,drawers:drawers(),give_back:x.back.left?[{tender_id:RECEIPT,paid_at:at,amount:x.back.left,currency:'BDT'}]:[]}:null,
      requests:x.back || !world.returnAsked ? [] : [{request_id:PROOF,state:world.approved?'APPROVED':'SUBMITTED',mine:world.mineAsked!==false,asked_at:at,valid_until:'2099-01-01T00:00:00Z',can_finish:!!world.approved && !world.involved,
        approver_involved:!!world.involved,return:world.returnAsked}]}; },
    open_return_slip:()=>ok({intent_id:RECEIPT}),register_return_slip:()=>ok({artifact_id:PROOF}),
    request_sale_return_approval:({valid_until,...input})=>{ world.returnAsked=input; return ok({approval_request_id:PROOF}); },
    cancel_order:input=>{ if (!world.approved) return no(409,'not_approved','APPROVAL_INVALID'); const x=world.sales.find(y=>y.id===input.order_id); Object.assign(x,{back:{reason:input.reason,paper_no:input.evidence_id && last('register_return_slip').input.paper_no,left:x.paid==='0'?null:x.paid},owed:'0'}); return ok({cancellation_id:BACK}); },
    request_part_return_approval:({valid_until,...input})=>{ world.partAsked=input; world.partOld=false; world.partState='SUBMITTED'; return ok({approval_request_id:PROOF}); },
    accept_return:input=>{ const x=world.sales.find(y=>y.id===input.order_id); for (const l of input.return_lines) { const y=x.lines[Number(l.original_line_id.at(-1))-1]; y.back=(y.back ?? 0)+Number(l.qty); }
      Object.assign(x,{returned:'24',refund:{all:'24',amount:'20'},parts:[{id:SHELF,returned_at:at,reason:input.reason,paper_no:input.evidence_ids ? last('register_return_slip').input.paper_no : null,net:'24',lines:input.return_lines.map((l,i)=>({line_no:i+1,item_label:label[x.lines[i].item_id],qty:l.qty,unit:'pcs',condition:l.condition,disposition:l.disposition,net:i?'3':'21'}))}]});
      delete world.partAsked; return ok({return_id:SHELF,amount:'24'}); },
    request_advance_refund_approval:({valid_until,...refund})=>{ world.advances.find(x=>x.id===refund.refund_id).requests=[{request_id:PROOF,state:'SUBMITTED',mine:true,asked_at:at,valid_until,can_finish:false,outdated:false,approver_involved:false,refund}]; return ok({request_id:PROOF}); },
    use_customer_advance:input=>{ const x=world.sales.find(y=>OWES(y.id.at(-1))===input.open_item_id), a=world.advances.find(y=>y.tender_id===input.tender_id); a.left=String(Number(a.left)-Number(input.amount)); x.owed=String(Number(x.owed)-Number(input.amount)); x.paid=String(Number(x.paid)+Number(input.amount)); x.fromAdvance=true; return ok({}); },
    b04_record_verified_refund:input=>{ const mine=world.advances.find(x=>x.id===input.refund_id); if (mine) { mine.left='0'; return ok({}); } const part=world.sales.find(x=>x.refund); if (input.refund_id===SHELF) { part.refund=input.amount==='20' ? {all:'4',amount:'4'} : null; return ok({}); } delete world.sales.find(x=>x.back?.left===input.amount).back.left; return ok({}); },
    set_sales_settings:input=>{ const {business_id,expected_revision,sell_from,...rest}=input; world.settings={walk_in_customer_id:null,max_discount_percent:'0',customer_credit_allowed:false,walk_in_unpaid_stops_next_sale:true,
      cash_only_into_own_drawer:true,price_needs_second_person:false,sale_below_cost_stops:false,return_paper_required:false,customer_advance_allowed:true,return_days_limit:null,...world.settings,...rest}; if (sell_from) world.from=sell_from[0].location_id; return ok({revision:1}); },
    prepare_price_list:input=>{ world.lists.unshift({price_rule_id:LIST,state:'DRAFT',revision:null,effective_from:null,effective_to:null,currency:'BDT',note:input.note ?? null,replaces_waiting:input.replaces_waiting===true,proof_id:PROOF,prepared_at:at,by:world.me,lines:input.lines});
      return ok({price_rule_id:LIST,proof_id:PROOF}); },
    approve_price:input=>{ Object.assign(world.lists[0],{state:'IN_FORCE',revision:1,effective_from:input.effective_from}); return ok({}); },
    commit_order:input=>{ const n=world.sales.length+1, net=n===1?'24':'10.5';
      world.sales.push({id:SALE(n),order_code:'BK-'+n,customer_id:input.customer_id,on_credit:input.customer_id!==WALK,gross:net,net,paid:'0',owed:net,lines:input.order_lines});
      return ok({order_id:SALE(n),order_code:'BK-'+n,net_amount:net}); },
    b04_record_cash_tender:input=>{ const x=world.sales.find(y=>y.id===input.order_id), kept=Number(input.advance_amount ?? 0); if (kept) keep(input.party_id ?? x.customer_id,input.advance_amount); if (x) { x.paid=String(Number(input.amount)-kept); x.owed=String(Number(x.owed)-Number(input.amount)+kept); } return ok({}); },
    open_cash_sheet:()=>ok({intent_id:RECEIPT}),register_cash_sheet:()=>ok({artifact_id:PROOF}),
    request_cash_difference_approval:input=>{ Object.assign(world.offs.find(x=>x.posting?.sheet_id===input.sheet_id),{can_ask:false,requests:[{request_id:PROOF,state:'SUBMITTED',mine:true,asked_at:at,valid_until:input.valid_until,can_finish:false,vote_not_counted:false}]}); return ok({approval_request_id:PROOF}); },
    b04_post_cash_difference:input=>{ Object.assign(world.offs.find(x=>x.posting?.sheet_id===input.sheet_id) ?? world.offs[0],{posted:true,posting:null,can_ask:false,requests:[]}); return ok({result_id:RECEIPT}); },
    open_handover_sheet:()=>ok({intent_id:RECEIPT}),register_handover_sheet:()=>ok({artifact_id:PROOF}),
    b04_record_cash_handover:input=>{ const out=input.from_custodian_id===world.me, other=out?input.to_custodian_id:input.from_custodian_id;
      world.handed.unshift({id:SALE(world.handed.length+1),out,amount:input.amount,currency:'BDT',at,safe:other===BACK?'SAFE-1':null,drawer_opened_at:other===BACK?null:at,drawer_mine:other===BACK?null:false}); return ok({result_id:RECEIPT}); },
    b04_manage_cash_shift:input=>{ const open=world.drawers.find(d=>d.state!=='CLOSED');
      if (input.action==='OPEN') world.drawers.unshift({cash_shift_id:world.drawers.length ? RECEIPT : TILL,custodian_id:input.custodian_id,opened_at:at,currency:'BDT',state:'OPEN',held_for:null,closed_at:null});
      else if (input.action==='CLOSE' && world.withinLimit) Object.assign(open,{state:'CLOSED',closed_at:at,counted:input.counted_amount,expected:'100',difference:'-1'});
      else if (input.action==='CLOSE') Object.assign(open,{state:'HELD',held_for:'CLOSE_COUNT',counted:input.counted_amount,expected:'124',difference:'-4'});
      else if (input.action==='HOLD') Object.assign(open,{state:'HELD',held_for:'HOLD'});
      else Object.assign(open,{state:'CLOSED',held_for:null,closed_at:at,can_release:false});
      return ok({}); }};
  answers.stock_counts=()=>({as_of:at,complete:true,rows:[]});
  answers.stock_transfers=()=>({as_of:at,complete:true,transfers:[],places:[],targets:[],sheets:[],next_after:null});
  const reads=Object.keys(answers).filter(x=>!commands[x]);
  const catalog=()=>({ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
    screens:Object.fromEntries(['sales_setup','sales_counter','cash_drawers','shop_day','b04_tenders','sale_return','customer_advance','b04_bank'].map(x=>[x,{ops:Object.keys(commands),authority:Object.values(commands)}])),explore:{ops:{}}});
  const post=async(op,{input,scope_id,idempotency_key})=>{
    if (op==='catalog') return {status:200,body:catalog()};
    asked.push({op,scope_id,input});
    if (commands[op]) sent.push({op,input,scope_id,key:idempotency_key});
    if (world.refuse[op]) { const x=world.refuse[op]; delete world.refuse[op]; return no(...x); }
    if (world.drop===op) { world.drop=null; answers[op](input,scope_id); throw Error('connection lost'); }
    if (!answers[op]) return {status:200,body:{rows:[]}};
    const answer=answers[op](input ?? {},scope_id);
    return answer.status ? answer : {status:200,body:answer};
  };
  // The words come packed, as the signed-in shell gives them: those of the sales pages arrive with the pages.
  const pack=await import('/app-text.js'),unpack=async text=>new Response(new Blob([Uint8Array.from(atob(text),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  const app=window.front=mountApp(document.querySelector('#app'),{staticAssets:async()=>[await unpack(pack.default),await unpack(pack.layout)]});
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post});

  // ---- hands and eyes
  const root=document.querySelector('#app'), text=()=>root.innerText, pause=ms=>new Promise(r=>setTimeout(r,ms));
  const same=(got,want,why='')=>{ const a=JSON.stringify(got),b=JSON.stringify(want); if (a!==b) throw Error(`${why}\n got ${a}\nwant ${b}`); };
  const until=async(test,why)=>{ for (let i=0;i<200;i++) { try { if (test()) return; } catch {} await pause(25); } throw Error(`${why} did not come: ${text()}`); };
  const sees=(key,p)=>until(()=>text().includes(w(key,p)),key), says=what=>until(()=>text().includes(what),what);
  const hides=key=>{ if (text().includes(w(key))) throw Error(key+' is shown: '+text()); };
  const named=key=>[...root.querySelectorAll('button')].find(b=>b.innerText.trim()===w(key) && !b.disabled);
  const tap=async key=>{ await until(()=>named(key),key+' button'); named(key).click(); await pause(0); };
  const tap2=async(key,p)=>{ const find=()=>[...root.querySelectorAll('button')].find(x=>x.innerText.trim()===w(key,p) && !x.disabled); await until(find,key); find().click(); await pause(0); };
  const fill=async(field,value)=>{ await until(()=>document.getElementById(field),field); const x=document.getElementById(field); x.value=value; x.dispatchEvent(new Event(x.tagName==='SELECT' || x.type==='date'?'change':'input',{bubbles:true})); await pause(0); };
  const go=async hash=>{ location.hash='#/o'; await pause(30); location.hash=hash; await pause(30); };
  const goods=async name=>{ await until(()=>[...root.querySelectorAll('.ap-goods button')].some(b=>b.innerText.includes(name)),name); [...root.querySelectorAll('.ap-goods button')].find(b=>b.innerText.includes(name)).click(); };
  const last0=op=>asked.filter(x=>x.op===op).at(-1); // the last read
  const last=op=>sent.filter(x=>x.op===op).at(-1), count=op=>sent.filter(x=>x.op===op).length;
  const b='#/b/'+B, s=b+'/s/'+S;

  // A word that no language has is shown as this sentence; it must stand on no page.
  const {SAFE_FAILURE}=await import('/language.js');
  window.lost=()=>Object.values(SAFE_FAILURE).some(x=>text().includes(x.missing)) ? 'a word is missing: '+text() : null;
  // An amount stands on one line.
  const broken=()=>[...document.querySelectorAll('.ap-desk-facts dd,.ap-report-row strong')].filter(e=>e.offsetParent && /^−?৳[০-৯\d,.]+$/.test(e.textContent)).filter(e=>{ const x=document.createRange(); x.selectNodeContents(e); return new Set([...x.getClientRects()].map(q=>Math.round(q.top))).size>1; }).map(e=>e.textContent);
  window.check=name=>{
    if (lost()) return name+': '+lost();
    if (broken().length) return name+' breaks an amount: '+broken();
    if (document.documentElement.scrollWidth>innerWidth) return name+' is wider than the screen';
    const small=[...document.querySelectorAll('.ap-desk button:not([hidden]),.ap-desk a,.ap-desk select,.ap-desk input,.ap-report button,.ap-report a')].filter(e=>e.offsetParent && e.getBoundingClientRect().height<44).map(e=>e.textContent.slice(0,30));
    if (small.length) return name+' has small targets: '+small;
    // Every word on a pressed card can be read: its colour stands out from the card (WCAG 4.5).
    const light=c=>{ const [r,g,b]=c.match(/[\d.]+/g).map(Number).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4); return .2126*r+.7152*g+.0722*b; };
    for (const card of document.querySelectorAll('button.ap-row')) for (const e of [card,...card.querySelectorAll('*')]) if (card.offsetParent && e.textContent.trim()) {
      const [x,y]=[light(getComputedStyle(e).color),light(getComputedStyle(card).backgroundColor)].sort((p,q)=>q-p);
      if ((x+.05)/(y+.05)<4.5) return name+' cannot be read: '+e.textContent.slice(0,40);
    }
    const bad=[...Object.values(ids),'UTC','undefined','null','NaN','ap.','CLOSE_COUNT','IN_FORCE','HELD'].filter(x=>text().includes(x));
    return bad.length ? name+' shows '+bad+': '+text() : null;
  };
  // Separate counter journey on the same scripted route. Only the list returned by
  // the server changes. A drawer can disappear even while an order is in flight.
  window.shiftChoice=async()=>{
    const mine={cash_shift_id:TILL,custodian_id:ME,state:'OPEN'}, other={cash_shift_id:SHELF,custodian_id:OTHER,state:'OPEN'};
    const replacement={...mine,cash_shift_id:BACK}, cash='ap.sale.cash', take='ap.sale.take';
    const order='commit_order';
    const enter=async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees(cash); };
    const refresh=async()=>{ await tap('ap.again'); await sees(cash); };
    const chosen=()=>root.querySelector('#till')?.value;
    const silent=async action=>{
      const n=sent.length;
      await tap(action);
      await until(()=>named(cash)||named(take)||sent.length!==n,'selection check');
      same(sent.length,n,'no command on '+action);
    };
    answers.set_sales_settings({walk_in_customer_id:WALK,cash_only_into_own_drawer:false});
    world.lists=[{state:'IN_FORCE',lines:[{item_id:CAKE,uom_id:PCS,unit_price:'24'}]}];
    world.drawers=[mine,other];
    await enter(); await goods('Synthetic cake');
    same(chosen(),'','multiple eligible drawers require a choice'); await silent(cash);
    await fill('till',TILL);
    world.drawers=[other,mine]; await refresh(); same(chosen(),TILL,'same ID after reorder');
    world.drawers=[other]; await enter();
    await silent(cash);
    same(chosen(),'','no silent replacement on reentry');
    await fill('till',SHELF);
    world.settings.cash_only_into_own_drawer=true;
    world.drawers=[mine,other]; await silent(cash); same(chosen(),'','own only');
    await fill('till',TILL);
    world.drawers=[{...mine,state:'HELD'}]; await tap('ap.again'); await sees('ap.sale.drawerHeld'); hides(cash);
    world.drawers=[{...mine,state:'CLOSED'},replacement]; await refresh();
    same(chosen(),'','reopened, same keeper and minute'); await silent(cash);
    world.settings.cash_only_into_own_drawer=false;
    world.drawers=[other,{...other,cash_shift_id:BACK}]; await refresh();
    await silent(cash);
    same([...root.querySelectorAll('#till option')].filter(o=>o.value && !o.disabled).length,0,'indistinguishable');
    world.drawers=[other,mine]; await refresh(); same(chosen(),'');
    await fill('customer',RAHIM); await fill('till',TILL);
    const commit=answers[order];
    answers[order]=input=>{ world.drawers=[other]; return commit(input); };
    await tap(cash); await sees(take);
    same([count(order),last(order).scope_id,last(order).input.cash_shift_id],[1,SS,TILL]);
    same(chosen(),'','selected shift disappeared before collection'); await silent(take);
    return 'counter-choice';
  };
  window.shiftPayment=async()=>{
    const tender='b04_record_cash_tender';
    const take='ap.sale.take', askKeep=async()=>{ await fill('amount','25'); await tap(take); await sees('ap.sale.keepWhy'); };
    await fill('till',SHELF); await askKeep(); await tap('ap.back'); await sees(take);
    same(count(tender),0,'cancel confirmation');
    world.drawers=[{cash_shift_id:BACK,custodian_id:OTHER,state:'OPEN'}];
    await fill('amount','24'); await tap(take); await until(()=>root.querySelector('#till')?.value==='','payment invalidated');
    same(count(tender),0,'shift changed just before payment');
    await fill('till',BACK); await askKeep();
    world.drawers=[{cash_shift_id:SHELF,custodian_id:OTHER,state:'OPEN'}];
    await tap('ap.sale.keepYes'); await sees('ap.sale.take');
    same([count(tender),root.querySelector('#till')?.value],[0,''],'stale keep confirmation');
    await fill('till',SHELF); await fill('amount','24');
    world.drop=tender; await tap('ap.sale.take'); await sees('ap.desk.unknown');
    const first=structuredClone(last(tender));
    same([first.scope_id,first.input],[SS,{cash_shift_id:SHELF,order_id:SALE(1),amount:'24',currency:'BDT'}]);
    if (!first.key) throw Error('missing retry key');
    world.drawers=[]; answers[tender]=()=>ok({});
    await tap('ap.sale.sendAgain'); await sees('ap.sale.noDrawer');
    same(last(tender),first,'unknown outcome keeps the same request and key');
    same([count('commit_order'),count(tender),world.sales.length,world.sales[0].paid,world.sales[0].owed],[1,2,1,'24','0']);
  };
  // Independent scripted B31 voucher. Reuse the native route, renderer and command recorder.
  window.refundCase=async part=>{
    const op='b04_record_verified_refund', link=b+'/sales/B31/f/sale/'+SALE(1);
    const mine={cash_shift_id:TILL,custodian_id:ME,state:'OPEN'}, other={cash_shift_id:LINE(4),custodian_id:OTHER,state:'OPEN'};
    const replacement={...mine,cash_shift_id:LINE(5)};
    const sale={id:SALE(1),order_code:'BK-1',customer_id:WALK,on_credit:false,gross:'24',net:'24',paid:'24',owed:'0',
      lines:[{item_id:CAKE,qty:'2'},{item_id:BUN,qty:'1'}]};
    if (part) Object.assign(sale,{returned:'24',refund:{all:'24',amount:'20'}});
    else sale.back={left:'24',reason:'Synthetic return'};
    world.sales.push(sale);
    const source=answers.sale, secondTender=CASH(2);
    let own=false;
    const project=input=>{
      const x=source(input), due=x.cancellation ?? x.refund;
      if (part) {
        x.payments=[{id:LINE(6),tender_id:RECEIPT,amount:'20',paid_at:at},{id:LINE(7),tender_id:secondTender,amount:'4',paid_at:at}];
        if (due?.amount==='4') due.tender_id=secondTender;
      }
      if (due) due.cash_only_from_own_drawer=own;
      return x;
    };
    answers.sale=project;
    const caption=w('ap.sale.giveNow',{n:part?'৳২০':'৳২৪'});
    const button=()=>[...root.querySelectorAll('button')].find(x=>x.innerText.trim()===caption);
    const enter=async()=>{ await go(link); await sees('ap.sale.giveBack'); };
    const chosen=()=>root.querySelector('#till')?.value;
    world.drawers=[mine,other];
    await enter();
    const choose=async id=>{ await fill('till',id); same(chosen(),id); };
    const invalid=async(label,change)=>{
      const confirm=button(), reads=asked.length;
      if (!confirm) throw Error('no refund button before '+label);
      change();
      confirm.click();
      await until(()=>!confirm.isConnected && (root.querySelector('#till') || named('ap.retry') || !text().includes(w('ap.loading'))),label);
      same(sent.length,0,label);
      if (!asked.slice(reads).some(x=>x.op==='sale')) throw Error('no fresh sale read for '+label);
    };
    const multiple=async()=>{
      answers.sale=project; own=false; world.drawers=[mine,other];
      await enter(); await choose(TILL);
    };
    same(chosen(),'','fresh multiple');
    button().click(); await pause(0); same(sent.length,0);
    await choose(TILL);
    world.drawers=[other,mine]; await enter(); same(chosen(),TILL,'still eligible after reorder');
    world.drawers=[replacement]; await enter();
    same(chosen(),'','replacement on reentry');
    button().click(); await pause(0); same(sent.length,0);
    await choose(replacement.cash_shift_id);
    await go(b+'/sales/B31'); same(sent.length,0,'leave without refund');
    await multiple();
    await invalid('removed before confirmation',()=>{world.drawers=[replacement];});
    same(chosen(),'','must choose replacement');
    for (const state of ['CLOSED','HELD']) {
      await multiple();
      await invalid(state,()=>{world.drawers=[{...mine,state},other];});
      same(chosen(),'',state);
    }
    await multiple(); await choose(other.cash_shift_id);
    await invalid('own only',()=>{own=true;});
    same(chosen(),'','no implicit swap to own drawer');
    await multiple();
    await invalid('same label and minute',()=>{world.drawers=[mine,replacement];});
    same([...root.querySelectorAll('#till option')].filter(x=>x.value).length,0);
    const places=answers.grant_places;
    await multiple();
    await invalid('different site scope',()=>{answers.grant_places=()=>{const d=places(); d.rows[1].scope_id=PROOF; return d;};});
    answers.grant_places=places;
    for (const [name,change] of [
      ['sale',x=>{x.id=SALE(2);}],['business',x=>{x.business_id=E;}],['site',x=>{x.site_id=E;}],
      ['return or cancellation',(_,d)=>{d[part?'return_id':'id']=PROOF;}],
      ['original tender',(_,d,p)=>{p.tender_id=PROOF;}],['amount',(_,d,p)=>{p.amount='1';}],
      ['currency',(_,d,p)=>{p.currency='XTS';}],
      ['no longer owed',(x,d)=>{if (part) x.refund=null; else d.give_back=[];}]
    ]) {
      await multiple();
      await invalid(name,()=>{answers.sale=input=>{
        const x=project(input), d=x.cancellation ?? x.refund;
        change(x,d,part?d:d.give_back[0]); return x;
      };});
    }
    for (const status of [403,503]) {
      await multiple();
      await invalid('read '+status,()=>{answers.sale=()=>no(status,status===403?'not_authorized':'unavailable');});
      await until(()=>named('ap.retry'),'failed read'); same(sent.length,0);
    }
    await multiple();
    await invalid('changed total obligation',()=>{answers.sale=input=>{
      const x=project(input);
      if (part) x.refund.all='21'; else x.cancellation.paid='25';
      return x;
    };});
    await multiple(); await choose(other.cash_shift_id);
    window.finishRefund=async mode=>{
      const original=answers[op], effects=[], receipts=new Map();
      const applied=mode==='applied-removed' || mode==='applied-retained';
      const locked=applied || mode==='lost-removed';
      const verifyRead=(from,to,refundDue=true)=>{
        const reads=asked.slice(from,to);
        const voucher=reads.find(x=>x.op==='sale');
        same([voucher?.scope_id,voucher?.input],[BS,{order_id:sale.id}],'fresh voucher');
        if (!reads.some(x=>x.op==='my_authority' && x.scope_id===SS &&
            x.input.actions.includes(refundDue?'RecordVerifiedRefund':'AcceptReturn'))) throw Error('no current refund authority read');
      };
      // Only an actual invocation of the existing handler can create a receipt.
      const settle=request=>{
        const hit=receipts.get(request.key);
        if (hit) {
          if (JSON.stringify(request)!==JSON.stringify(hit.request)) throw Error('changed replay envelope');
          return {status:200,body:{status:'REPLAYED',receipt:hit.receipt}};
        }
        const reply=original(request.input);
        effects.push(request.input);
        receipts.set(request.key,{request:structuredClone(request),receipt:reply.body.receipt});
        return reply;
      };
      // world.drop loses the reply. In the before-effect cases the handler
      // has not run when the caller observes that loss.
      answers[op]=()=>applied ? settle(last(op)) : undefined;
      world.drop=op;
      const confirm=button();
      confirm.click(); confirm.click();
      await sees('ap.desk.unknown');
      const first=structuredClone(last(op));
      same([first.op,first.scope_id,first.input],[op,SS,{refund_id:part?SHELF:BACK,original_tender_id:RECEIPT,
        cash_shift_id:other.cash_shift_id,amount:part?'20':'24',currency:'BDT'}]);
      if (!first.key) throw Error('missing key');
      same([sent.length,effects.length],[1,applied?1:0],'one double tap');
      answers[op]=()=>settle(last(op));
      const leaving=asked.length;
      if (locked) {
        if (mode!=='applied-retained') world.drawers=[replacement];
        const held=async from=>{
          await sees('ap.proj.UNKNOWN'); await sees('ap.again');
          verifyRead(from,undefined,!applied || part);
          hides('ap.sale.did.GIVEN'); hides('ap.sale.sendAgain'); hides('ap.sale.giveBack');
          if (button() || root.querySelector('#till')) throw Error('new allocation offered');
          same([...root.querySelectorAll('.ap-desk button')].map(x=>x.innerText.trim()),[w('ap.again')],'only a read');
          same([sent.length,effects.length,receipts.size],[1,applied?1:0,applied?1:0],'read only');
          if (last(op).key!==first.key) throw Error('key changed while locked');
        };
        await go(link); await held(leaving);
        const before=asked.length;
        await tap('ap.again'); await held(before);
        return;
      }

      await go(link); await sees('ap.desk.unknown');
      verifyRead(leaving);
      same([sent.length,effects.length],[1,0],'no automatic retry');
      const beforeRetry=asked.length;
      let outcome,atSend;
      answers[op]=()=>{
        atSend=asked.length;
        // In the race the delayed first delivery wins after the fresh read
        // and before the retry is handled. A miss instead commits the retry.
        if (mode==='race') settle(first);
        const reply=settle(last(op));
        outcome=reply.body.status;
        if (part) world.drawers=[replacement];
        return reply;
      };
      await tap('ap.sale.sendAgain'); await sees('ap.sale.did.GIVEN');
      same(last(op),first,'retry is identical'); same([sent.length,effects.length],[2,1]);
      same(outcome,mode==='race'?'REPLAYED':'COMMITTED');
      same(receipts.size,1);
      same(effects[0],first.input,'original allocation');
      verifyRead(beforeRetry,atSend);
      verifyRead(atSend,undefined,part);
      same(last0('sale').input,{order_id:sale.id});
      if (part) {
        await sees('ap.sale.giveNow',{n:'৳৪'}); same(chosen(),'','new drawer still requires a choice');
        await choose(replacement.cash_shift_id);
        answers[op]=()=>settle(last(op));
        await tap2('ap.sale.giveNow',{n:'৳৪'});
        await until(()=>!text().includes(w('ap.sale.giveBack')),'no remaining refund');
        same(effects.map(x=>[x.original_tender_id,x.amount,x.cash_shift_id]),
          [[RECEIPT,'20',other.cash_shift_id],[secondTender,'4',replacement.cash_shift_id]]);
        if (!last(op).key || first.key===last(op).key) throw Error('next allocation needs a distinct key');
        same([last(op).scope_id,last(op).input.refund_id,receipts.size],[SS,SHELF,2]);
      } else hides('ap.sale.giveBack');
      const beforeClose=asked.length;
      await go(link); await sees('ap.sale.got'); hides('ap.sale.giveBack');
      verifyRead(beforeClose,undefined,false);
      same([sent.length,effects.length],part?[3,2]:[2,1]);
    };
  };
  window.steps=[
    // Nothing is set up: the counter says what is missing and where to do it, and sells nothing.
    async()=>{ world.noRole=true; await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.lack.title'); await sees('ap.sale.lack.settings'); await sees('ap.sale.lack.price');
      await sees('ap.sale.lack.role',{name:w('ap.role.SALES_REVENUE')}); if (named('ap.sale.cash')) throw Error('it sells'); same(root.querySelector('.ap-desk a[href*="B32"]')?.getAttribute('href'),b+'/sales/B32'); world.noRole=false; return 'counter-empty'; },
    // B32 in a business without a customer: whoever may add one gets the form for it, and nothing else; anybody else is told whom to ask, without a button that leads nowhere.
    async()=>{ const now=answers.sales_setup, mine=answers.my_authority; answers.sales_setup=input=>{ const x=now(input); x.settings.customers=[]; return x; };
      await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.sale.noCustomer'); const links=()=>[...root.querySelectorAll('.ap-desk a')].map(x=>x.textContent+' '+x.getAttribute('href'));
      same(links(),[w('ap.sale.addCustomer')+' '+b+'/parties/B10/f/register_party']); if (text().includes(w('ap.sale.askCustomer'))) throw Error('it sends to the owner'); window.none={now,mine}; return 'choices-nobody'; },
    async()=>{ let asked; answers.my_authority=input=>{ asked=input.actions; return {rows:input.actions.map(action_key=>({action_key,allowed:action_key!=='RegisterParty',fact:'NO_CURRENT_GRANT',valid_to:null}))}; };
      await go(b+'/sales/B32'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.sale.askCustomer'); same(asked,['RegisterParty']);
      if (root.querySelector('.ap-desk a')) throw Error('a way that is closed'); return 'choices-ask'; },
    // The owner has added one meanwhile: looking again is enough.
    async()=>{ answers.sales_setup=window.none.now; answers.my_authority=window.none.mine; await tap('ap.again'); await sees('ap.sale.maxDiscount'); await go(b+'/sales/B32'); },
    // B32, choices: only what was changed is sent, at the business's own place.
    async()=>{ await go(b+'/sales/B32/f/set_sales_settings'); await tap('ap.desk.save'); await sees('ap.sale.walkInRule'); same(count('set_sales_settings'),0);
      await fill('walkIn',WALK); await fill('discount','১০০.৫'); await tap('ap.desk.save'); await sees('ap.sale.percentRule'); await fill('discount','১০'); await fill('customer_credit_allowed','true');
      await fill('price_needs_second_person','true'); await fill('sale_below_cost_stops','true'); await fill('return_paper_required','true'); for (const x of ['৪০০০','1.5']) { await fill('returnDays',x); await tap('ap.desk.save'); await sees('ap.sale.daysRule'); } await fill('returnDays','৭'); await fill('from-'+S,BACK); return 'choices'; },
    async()=>{ await tap('ap.desk.save'); await sees('ap.desk.saved'); const x=last('set_sales_settings'); same(x.scope_id,BS);
      same(x.input,{business_id:B,expected_revision:0,walk_in_customer_id:WALK,max_discount_percent:'10',customer_credit_allowed:true,price_needs_second_person:true,sale_below_cost_stops:true,return_paper_required:true,return_days_limit:7,sell_from:[{site_id:S,location_id:BACK}]});
      await tap('ap.desk.save'); await sees('ap.sale.no.unchanged'); same(count('set_sales_settings'),1); },
    // A server that does not know a choice yet: the page does not ask about it, and does not send it.
    async()=>{ const now=answers.sales_setup; answers.sales_setup=input=>{ const x=now(input); for (const k of ['sale_below_cost_stops','return_paper_required','customer_advance_allowed','return_days_limit']) delete x.settings[k]; return x; };
      await go(b+'/sales/B32'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.sale.opt.price_needs_second_person'); for (const k of ['opt.sale_below_cost_stops','opt.return_paper_required','opt.customer_advance_allowed','returnDays']) hides('ap.sale.'+k);
      answers.sales_setup=now; await go(b+'/sales/B32'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.sale.opt.sale_below_cost_stops');
      // An empty limit is no limit, and it is sent as that.
      same(document.getElementById('returnDays').value,'৭'); await fill('returnDays',''); await tap('ap.desk.save'); await sees('ap.desk.saved'); same(last('set_sales_settings').input,{business_id:B,expected_revision:1,return_days_limit:null}); },
    // B32, prices: a product without a price stays off the list; the person who prepared it does not start it where the business asks for two.
    async()=>{ await go(b+'/sales/B32/f/prepare_price_list'); await sees('ap.sale.noList'); await tap('ap.sale.firstList'); await tap('ap.sale.saveList'); await sees('ap.sale.oneprice');
      await fill(`price-${CAKE}-${PCS}`,'০'); await tap('ap.sale.saveList'); await sees('ap.sale.badPrice',{name:'Synthetic cake'}); await fill(`price-${CAKE}-${PCS}`,'১০.৫০'); await fill(`price-${BUN}-${PCS}`,'3'); await fill('note','Synthetic list'); return 'prices-form'; },
    async()=>{ await tap('ap.sale.saveList'); await sees('ap.sale.prepared'); const x=last('prepare_price_list'); same(x.scope_id,BS);
      same(x.input,{scope_id:BS,expected_revision:0,lines:[{item_id:CAKE,uom_id:PCS,unit_price:'10.50'},{item_id:BUN,uom_id:PCS,unit_price:'3'}],note:'Synthetic list'});
      await sees('ap.sale.secondPerson'); if (named('ap.sale.publish')) throw Error('the same person starts it'); return 'prices-draft'; },
    async()=>{ world.me=OTHER; await go(b+'/sales/B32/f/approve_price'); await sees('ap.sale.startHint'); world.refuse.approve_price=[409,'conflict','price_list_changed_since_prepared']; await tap('ap.sale.publish'); await sees('ap.sale.no.price');
      same([last('approve_price').input.price_rule_id,last('approve_price').input.proof_id,last('approve_price').scope_id],[LIST,PROOF,BS]);
      const from=Date.parse(last('approve_price').input.effective_from)-Date.parse(at); if (!(from>=0 && from<60000)) throw Error('the first list starts now, by the time of the server: '+from);
      await tap('ap.sale.publish'); await sees('ap.sale.published'); await sees('ap.sale.list.IN_FORCE'); await says(w('ap.sale.cost')+' ৳১০.৭৭'); await says(w('ap.sale.cost')+' ৳২.৫'); same(text().split(w('ap.sale.belowCost')).length,2); world.me=ME; return 'prices'; },
    // B32: a list with a wrong date waits. The next one either follows it or, said in plain words, takes its place.
    async()=>{ world.lists.unshift({...world.lists[0],price_rule_id:RECEIPT,state:'SCHEDULED',revision:2,effective_from:'2027-12-20T04:00:00.000Z',lines:[{item_id:CAKE,uom_id:PCS,unit_price:'99'}]}); await go(b+'/sales/B32/f/prepare_price_list'); await sees('ap.sale.list.SCHEDULED');
      await tap('ap.sale.newList'); await until(()=>document.getElementById(`price-${CAKE}-${PCS}`)?.value==='৯৯','an ordinary next list follows the waiting one'); if (/বাদ যাবে/.test(text())) throw Error('it replaces nothing'); [...root.querySelectorAll('.ap-sheet button')].filter(x=>x.innerText.trim()==='ফিরে যান').at(-1).click();
      world.items_more=3; await tap('ap.sale.replaceList'); await until(()=>document.getElementById(`price-${CAKE}-${PCS}`)?.value.startsWith('১০.৫'),'made from the prices of today'); await says('বাদ যাবে'); await sees('ap.sale.moreItems',{n:'৩'}); return 'prices-replace'; },
    async()=>{ await tap('ap.sale.saveList'); await sees('ap.sale.prepared'); same([last('prepare_price_list').input.replaces_waiting,last('prepare_price_list').input.expected_revision],[true,2]); await says('বাদ যাবে'); return 'prices-replace-draft'; },
    async()=>{ world.lists=world.lists.filter(x=>x.state!=='DRAFT'); world.lists[0].state='REPLACED'; world.items_more=0; await go(b+'/sales/B31'); await go(b+'/sales/B32/f/prepare_price_list'); await sees('ap.sale.list.REPLACED'); await until(()=>!named('ap.sale.replaceList'),'nothing waits'); world.lists.shift(); },
    // S13: no sale without a drawer; it is opened with counted money, in three steps that carry the very same facts.
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.noDrawer'); if (named('ap.sale.cash')) throw Error('it sells without a drawer'); await go(s+'/money/S13/f/b04_manage_cash_shift');
      await tap('ap.sale.do.OPEN'); await sees('ap.sale.countRule'); await says(w('ap.sale.count.OPEN')+' · ৳'); await fill('count','১০০'); await tap('ap.sale.do.OPEN'); await sees('ap.sale.sure.OPEN'); same(sent.filter(x=>/cash_/.test(x.op)).length,0); return 'drawer-sure'; },
    async()=>{ world.drop='register_cash_sheet'; await tap('ap.sale.do.OPEN'); await sees('ap.desk.unknown'); same(count('b04_manage_cash_shift'),0); await tap('ap.sale.sendAgain'); await sees('ap.sale.did.OPEN');
      const [a,c]=sent.filter(x=>x.op==='register_cash_sheet'); same([c.key,c.input],[a.key,a.input],'the same step again'); same(count('open_cash_sheet'),1);
      const facts=({site_id,custodian_id,action,actual_at,counted_amount,currency})=>({site_id,custodian_id,action,actual_at,counted_amount,currency}), want=facts(last('open_cash_sheet').input);
      same({...want,actual_at:0},{site_id:S,custodian_id:ME,action:'OPEN',actual_at:0,counted_amount:'100',currency:'BDT'}); same(facts(c.input),want); same(facts(last('b04_manage_cash_shift').input),want);
      same([c.input.intent_id,last('b04_manage_cash_shift').input.sheet_id,c.scope_id],[RECEIPT,PROOF,SS]); hides('ap.sale.difference'); return 'drawer-open'; },
    // S12: the basket; the total is exact, a lower price is sent only where it was written.
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await tap('ap.sale.cash'); await sees('ap.sale.empty'); await goods('Synthetic cake'); await goods('Synthetic cake'); await goods('bun'); await says('৳২৪'); return 'counter'; },
    async()=>{ await fill('line-1-price','২.৭'); await says('৳২৩.৭'); await fill('line-1-price',''); await says('৳২৪'); await fill('line-0-qty','0'); await tap('ap.sale.cash'); await sees('ap.qtyRule'); await fill('line-0-qty','২');
      world.refuse.commit_order=[409,'conflict','stock_negative_not_allowed']; await tap('ap.sale.cash'); await sees('ap.sale.no.stock'); same(last('commit_order').scope_id,SS);
      same(last('commit_order').input,{customer_id:WALK,price_version_id:LIST,cash_shift_id:TILL,currency:'BDT',channel:'COUNTER',delivery_method:'HAND_OVER',
        order_lines:[{line_key:'1',item_id:CAKE,uom_id:PCS,qty:'2'},{line_key:'2',item_id:BUN,uom_id:PCS,qty:'1'}]}); await says('bun');
      // This business stops a sale below cost: the seller reads that in plain words, and the basket stays.
      world.refuse.commit_order=[422,'rejected','sale_below_cost']; await tap('ap.sale.cash'); await sees('ap.sale.no.cost'); await says('bun'); return 'counter-refused'; },
    // The answer of the sale is lost: nothing but the same sale can be sent, and it is made once.
    async()=>{ world.drop='commit_order'; await tap('ap.sale.cash'); await sees('ap.desk.unknown'); if (root.querySelector('.ap-goods')) throw Error('a new sale is possible'); const key=last('commit_order').key;
      const answer=answers.commit_order; answers.commit_order=()=>ok({order_id:SALE(1),order_code:'BK-1',net_amount:'24'}); await tap('ap.sale.sendAgain'); await sees('ap.sale.payNow'); answers.commit_order=answer;
      same(last('commit_order').key,key); same(world.sales.length,1); await fill('given','২০'); await tap('ap.sale.take'); await sees('ap.sale.givenRule'); await fill('given','৫০'); await says(w('ap.sale.change')+' ৳২৬'); return 'pay'; },
    async()=>{ await says(w('ap.sale.amount')+' · ৳'); await fill('amount','২৪.০১'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); same(count('b04_record_cash_tender'),0); await fill('amount','২৪'); await tap('ap.sale.take'); await sees('ap.sale.paid',{code:'BK-১'}); await says('৳২৬');
      const {input,scope_id}=last('b04_record_cash_tender'); same([input,scope_id],[{cash_shift_id:TILL,order_id:SALE(1),amount:'24',currency:'BDT'},SS],'the server dates the money'); return 'paid'; },
    // A named customer buys on credit, and pays a part of it from the list of dues.
    async()=>{ await goods('Synthetic cake'); if (named('ap.sale.credit')) throw Error('no credit without a name'); await fill('customer',RAHIM); await until(()=>named('ap.sale.credit'),'credit');
      world.noCredit=true; await fill('customer',WALK); await go(b+'/sales/B31'); await go(s+'/sales/S12/f/commit_order'); await goods('Synthetic cake'); await fill('customer',RAHIM); if (named('ap.sale.credit')) throw Error('no credit for who once stood for the walk-in customers');
      world.noCredit=false; await fill('customer',WALK); world.crowd=true; await go(b+'/sales/B31'); await go(s+'/sales/S12/f/commit_order'); await goods('Synthetic cake'); await sees('ap.sale.moreCustomers',{n:'১'}); if (document.querySelector(`#customer option[value="${RAHIM}"]`)) throw Error('he is on the list'); return 'counter-crowd'; },
    async()=>{ await fill('who','rahim'); await tap('ap.screen.O28'); await until(()=>document.querySelector(`#customer option[value="${RAHIM}"]`),'found by name'); await fill('customer',RAHIM); await fill('who',''); await tap('ap.screen.O28');
      await until(()=>document.getElementById('customer')?.value===RAHIM && text().includes(w('ap.sale.moreCustomers',{n:'১'})),'who was chosen stays chosen'); world.crowd=false; await tap('ap.sale.credit'); await sees('ap.sale.soldOnCredit',{code:'BK-২'}); same(last('commit_order').input.customer_id,RAHIM);
      await go(b+'/sales/B37'); await says('Rahim_২'); await says('৳১০.৫'); return 'dues'; },
    async()=>{ root.querySelector('a[href*="b04_record_cash_tender"]').click(); await fill('amount','২'); return 'money'; },
    async()=>{ await tap('ap.sale.take'); await sees('ap.sale.paid',{code:'BK-২'}); same([last('b04_record_cash_tender').input.order_id,last('b04_record_cash_tender').input.amount],[SALE(2),'2']); return 'money-list'; },
    // The day and one voucher.
    async()=>{ await go(b+'/sales/B31'); await says('BK-১'); await sees('ap.sale.onCredit'); return 'sales'; },
    async()=>{ await tap('ap.report.daily_sales'); await sees('ap.sale.cost'); await says('৳১৪'); await says(w('ap.sale.takenBack')+' ৳২৪'); await says(w('ap.sale.did.GIVEN')+' ৳৯'); await says(w('ap.sale.waste')+' ৳১.২৫'); for (const [k,n] of [['ADVANCE','৭'],['ADVANCE_BACK','২'],['FROM_ADVANCE','৫']]) await says(w('ap.sale.kind.'+k)+' ৳'+n); return 'days'; },
    async()=>{ await tap('ap.report.below_cost'); await says(w('ap.sale.loss')+' ৳২.৫'); await says(w('ap.sale.soldFor')+' ৳৮'); await says('BK-১'); same(root.querySelector('.ap-report a[href*="/f/sale/"]').getAttribute('href').includes(SALE(1)),true); return 'below-cost'; },
    async()=>{ await go(b+'/money/B40'); await says('৳২৪'); root.querySelector('a[href*="/f/sale/"]').click(); await sees('ap.sale.got'); await says('BK-১'); await sees('ap.sale.nothingOwed'); return 'voucher'; },
    // Only what this person may ask for is offered: some of the goods, not the whole sale; and without either right the page says whom to ask. The right counts in the workspace and in the shop.
    async()=>{ const mine=answers.my_authority, seen=[]; let has=(action,scope)=>action==='AcceptReturn';
      answers.my_authority=(input,scope_id)=>{ seen.push(scope_id); return {rows:input.actions.map(action_key=>({action_key,allowed:has(action_key,scope_id),fact:'ROOT_ALLOW_FACT',valid_to:null}))}; };
      const again=async()=>{ await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(1)); await sees('ap.sale.got'); };
      await again(); await until(()=>named('ap.sale.partBack'),'some of it'); if (named('ap.sale.takeBack') || text().includes(w('ap.sale.askReturn'))) throw Error('it would be refused'); same(seen.sort(),[T,SS].sort());
      has=(action,scope)=>scope===T; await again(); await sees('ap.sale.askReturn'); if (named('ap.sale.takeBack') || named('ap.sale.partBack')) throw Error('not in the shop');
      window.mine=mine; return 'voucher-ask'; },
    async()=>{ answers.my_authority=window.mine; await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(1)); await until(()=>named('ap.sale.takeBack') && named('ap.sale.partBack'),'both'); if (text().includes(w('ap.sale.askReturn'))) throw Error('it may'); },
    // The whole sale comes back: a reason, the approval of another person, the goods, and then the money out of the person's own drawer.
    async()=>{ await tap('ap.sale.takeBack'); await sees('ap.sale.takeBackWhy'); await tap('ap.desk.ask'); await sees('ap.sale.reasonRule'); same(count('request_sale_return_approval'),0); await fill('reason',' Synthetic wrong cake '); return 'return-form'; },
    async()=>{ await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED'); const {input,scope_id}=last('request_sale_return_approval'); same([input.order_id,input.reason,scope_id],[SALE(1),'Synthetic wrong cake',T]);
      const ends=Date.parse(input.valid_until)-Date.parse(at); if (!(ends>=86400000 && ends<86460000)) throw Error('one day: '+ends); await tap('ap.desk.checkApproval'); await sees('ap.desk.asked.SUBMITTED');
      if (named('ap.sale.takeBack')) throw Error('nothing to press before the approval'); return 'return-waiting'; },
    // The page was closed: the question comes back from the server. An approval by somebody who had a part in the sale does not count, and another person's question waits for that person.
    async()=>{ await go(b+'/sales/B31'); world.approved=world.involved=true; await go(b+'/money/B40'); root.querySelector('a[href*="/f/sale/"]').click(); await sees('ap.sale.approverInvolved'); await says('Synthetic wrong cake'); if (named('ap.sale.takeBack')) throw Error('it would be refused');
      await tap('ap.desk.askNew'); await sees('ap.sale.takeBackWhy'); same(document.getElementById('reason').value,'Synthetic wrong cake'); await tap('ap.back'); await sees('ap.sale.approverInvolved');
      Object.assign(world,{involved:false,approved:false,mineAsked:false}); await tap('ap.desk.checkApproval'); await sees('ap.desk.asked.SUBMITTED'); await sees('ap.desk.askerFinishes'); world.mineAsked=true; return 'return-kept'; },
    async()=>{ world.approved=true; await tap('ap.desk.checkApproval'); await sees('ap.desk.asked.APPROVED'); await tap('ap.sale.takeBack'); await sees('ap.sale.did.BACK'); await sees('ap.sale.giveBack');
      same([last('cancel_order').input,last('cancel_order').scope_id],[{order_id:SALE(1),reason:'Synthetic wrong cake'},SS]); return 'taken-back'; },
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.owedBack',{n:'১'}); return 'counter-owes'; },
    async()=>{ [...root.querySelectorAll('.ap-desk a[href*="/f/sale/"]')][0].click(); await tap2('ap.sale.giveNow',{n:'৳২৪'}); await sees('ap.sale.did.GIVEN'); hides('ap.sale.giveBack');
      same([last('b04_record_verified_refund').input,last('b04_record_verified_refund').scope_id],[{refund_id:BACK,original_tender_id:RECEIPT,cash_shift_id:TILL,amount:'24',currency:'BDT'},SS]); if (named('ap.sale.takeBack')) throw Error('it is taken back once');
      await go(b+'/sales/B31'); await tap('ap.sale.byBill'); await sees('ap.sale.takenBack'); hides('ap.design.CancelOrder'); return 'sales-back'; },
    // Some goods of a paid sale come back: how much of each, good or spoiled, the approval of another person, and then the money in the steps the server names.
    async()=>{ world.sales.push({id:SALE(3),order_code:'BK-3',customer_id:WALK,on_credit:false,gross:'37.5',net:'37.5',paid:'37.5',owed:'0',lines:[{item_id:CAKE,qty:'3'},{item_id:BUN,qty:'2'}]}); await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(3)); await tap('ap.sale.partBack'); await sees('ap.sale.partWhy');
      if (named('ap.sale.takeBack')) throw Error('one thing at a time'); await tap('ap.desk.ask'); await sees('ap.sale.partNone'); await fill('back-1','৪'); await tap('ap.desk.ask'); await sees('ap.sale.partRule',{name:'Synthetic cake',n:'৩ '+unit()}); await fill('back-1','1.5'); await tap('ap.desk.ask'); await sees('ap.sale.partRule',{name:'Synthetic cake',n:'৩ '+unit()});
      await fill('back-1','২'); await fill('back-2','1'); await fill('back-2-goes','DISCARD'); await tap('ap.desk.ask'); await sees('ap.sale.reasonRule'); same(count('request_part_return_approval'),0); await fill('reason',' Synthetic too many '); return 'part-form'; },
    async()=>{ await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED'); const {input,scope_id}=last('request_part_return_approval'), {valid_until,...rest}=input; same(scope_id,T); if (named('ap.sale.partNow')) throw Error('nothing to press before the approval');
      same(rest,{order_id:SALE(3),reason:'Synthetic too many',return_lines:[{original_line_id:LINE(1),qty:'2',uom_id:PCS,condition:'GOOD',disposition:'RESTOCK'},{original_line_id:LINE(2),qty:'1',uom_id:PCS,condition:'DAMAGED',disposition:'DISCARD'}]});
      await sees('ap.sale.goes.DISCARD'); return 'part-waiting'; },
    // Another part came back in between: what was approved is no longer this return.
    async()=>{ world.partOld=true; await tap('ap.desk.checkApproval'); await sees('ap.sale.partOutdated'); if (named('ap.sale.partNow')) throw Error('it would be refused'); await tap('ap.desk.askNew'); same(document.getElementById('reason').value,'Synthetic too many'); await tap('ap.back'); Object.assign(world,{partOld:false,partState:'APPROVED'});
      await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(3)); await sees('ap.desk.asked.APPROVED'); await tap('ap.sale.partNow'); await sees('ap.sale.did.PART'); await sees('ap.sale.partTaken'); await sees('ap.sale.giveSteps'); same([last('accept_return').input.return_lines.length,last('accept_return').scope_id],[2,SS]);
      if (named('ap.sale.takeBack')) throw Error('the whole cannot come back any more'); await until(()=>named('ap.sale.partBack'),'the rest may come back'); return 'part-back'; },
    async()=>{ await tap2('ap.sale.giveNow',{n:'৳২০'}); await tap2('ap.sale.giveNow',{n:'৳৪'}); await until(()=>!text().includes(w('ap.sale.giveBack')),'all is given back'); same(last('b04_record_verified_refund').input,{refund_id:SHELF,original_tender_id:RECEIPT,cash_shift_id:TILL,amount:'4',currency:'BDT'});
      await go(b+'/sales/B31'); await tap('ap.sale.byBill'); await says(w('ap.sale.takenBack')+' ৳২৪'); return 'sales-part'; },
    // The business asks for the customer's slip and sets a last day. The slip is written first, in the words of the request, at the shop; a lost answer sends the same step again.
    async()=>{ world.returnAsked=null; world.approved=false; world.rules={paper_required:true,days_limit:7,last_day:'2099-01-05',too_late:false}; world.sales.push({id:SALE(4),order_code:'BK-4',customer_id:RAHIM,on_credit:true,gross:'31.5',net:'31.5',paid:'0',owed:'31.5',lines:[{item_id:CAKE,qty:'3'}]});
      await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(4)); await sees('ap.sale.returnUntil',{date:'৫ জানুয়ারি, ২০৯৯'}); await tap('ap.sale.takeBack'); await fill('reason','Synthetic slip'); await tap('ap.desk.ask'); await sees('ap.sale.paperRule');
      same([count('open_return_slip'),count('request_sale_return_approval')],[0,1]); await fill('paper',' R-17 '); return 'slip-form'; },
    async()=>{ world.drop='register_return_slip'; await tap('ap.desk.ask'); await sees('ap.desk.unknown'); same(count('request_sale_return_approval'),1); await tap('ap.sale.sendAgain'); await sees('ap.desk.asked.SUBMITTED');
      const [x,y]=sent.filter(z=>z.op==='register_return_slip'),{expires_at,...open}=last('open_return_slip').input,{captured_at,...filed}=y.input,{valid_until,...asks}=last('request_sale_return_approval').input; same([y.key,y.input],[x.key,x.input],'the same step again'); same(count('open_return_slip'),1);
      same([open,filed,asks],[{order_id:SALE(4),reason:'Synthetic slip',paper_no:'R-17'},{order_id:SALE(4),reason:'Synthetic slip',paper_no:'R-17',intent_id:RECEIPT},{order_id:SALE(4),reason:'Synthetic slip',evidence_id:PROOF}]);
      same([last('open_return_slip').scope_id,y.scope_id,last('request_sale_return_approval').scope_id],[SS,SS,T]); return 'slip-asked'; },
    async()=>{ await tap('ap.sale.partBack'); await fill('back-1','1'); await fill('reason','Synthetic one'); await tap('ap.desk.ask'); await sees('ap.sale.paperRule'); await fill('paper','R-18'); await tap('ap.desk.ask'); await sees('ap.sale.goes.RESTOCK');
      const {valid_until,...asks}=last('request_part_return_approval').input,return_lines=[{original_line_id:LINE(1),qty:'1',uom_id:PCS,condition:'GOOD',disposition:'RESTOCK'}]; same(asks,{order_id:SALE(4),reason:'Synthetic one',return_lines,evidence_ids:[PROOF]}); same(last('open_return_slip').input.return_lines,return_lines); },
    // After the last day nobody can ask, but what was asked in time is still finished.
    async()=>{ world.rules.too_late=true; world.partState='APPROVED'; world.returnAsked=null; await go(b+'/sales/B31'); await go(b+'/sales/B31/f/sale/'+SALE(4)); await sees('ap.sale.returnOver',{date:'৫ জানুয়ারি, ২০৯৯'}); if (named('ap.sale.takeBack') || named('ap.desk.askNew')) throw Error('it would be refused');
      world.refuse.accept_return=[422,'invalid_request','return_paper_required']; await tap('ap.sale.partNow'); await sees('ap.sale.no.paper'); world.refuse.accept_return=[409,'conflict','return_slip_no_used']; await tap('ap.sale.partNow'); await sees('ap.sale.no.paperTwice'); if (named('ap.sale.slipNo')) throw Error('nothing came back yet');
      await tap('ap.sale.partNow'); await sees('ap.sale.did.PART'); await sees('ap.sale.slipNo'); await until(()=>/R-(18|১৮)/.test(text()),'the number'); if (named('ap.sale.partBack')) throw Error('it would be refused'); world.rules=null; return 'slip-late'; },
    // More money than the bill: the person says it stays in the customer's name, and only then it is sent. Nobody without a name can leave money.
    async()=>{ for (const x of world.sales) x.owed='0'; const owe=(n,customer_id,net)=>world.sales.push({id:SALE(n),order_code:'BK-'+n,customer_id,on_credit:customer_id!==WALK,gross:net,net,paid:'0',owed:net,lines:[{item_id:CAKE,qty:'1'}]});
      owe(5,RAHIM,'10'); owe(6,WALK,'4'); owe(7,RAHIM,'3'); const n=count('b04_record_cash_tender'), at6=s+'/sales/S12/f/b04_record_cash_tender/'+SALE(6), at5=s+'/sales/S12/f/b04_record_cash_tender/'+SALE(5);
      await go(at6); await fill('amount','৬'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); await tap('ap.back'); await sees('ap.sale.advances',{n:'০'}); await sees('ap.sale.leave');
      world.settings.customer_advance_allowed=false; await go(b+'/sales/B31'); await go(at5); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); await tap('ap.back'); hides('ap.sale.leave');
      world.settings.customer_advance_allowed=true; world.noAdvanceRole=true; await go(b+'/sales/B31'); await go(at5); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.no.more'); await tap('ap.back'); await sees('ap.sale.lack.role',{name:w('ap.role.CUSTOMER_ADVANCE')}); if (named('ap.sale.leave')) throw Error('it would be refused');
      world.noAdvanceRole=false; await go(b+'/sales/B31'); await go(at5); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.keepAsk',{n:'৳৫'}); await tap('ap.back'); await fill('amount','১৫'); await tap('ap.sale.take'); await sees('ap.sale.keepAsk',{n:'৳৫'}); same(count('b04_record_cash_tender'),n); return 'keep-ask'; },
    async()=>{ world.refuse.b04_record_cash_tender=[422,'invalid_request','cash_tender_bills_owed']; await tap('ap.sale.keepYes'); await sees('ap.sale.no.owes'); await tap('ap.sale.take'); await tap('ap.sale.keepYes'); await sees('ap.sale.paid',{code:'BK-৫'}); await sees('ap.sale.kind.ADVANCE'); await sees('ap.sale.advances',{n:'১'});
      same([last('b04_record_cash_tender').input,last('b04_record_cash_tender').scope_id],[{cash_shift_id:TILL,order_id:SALE(5),amount:'15',currency:'BDT',advance_amount:'5'},SS]); return 'keep-done'; },
    // The next bill of the same customer takes it, also while no drawer is open: no cash moves. Another customer's bill is not offered it.
    async()=>{ const d=world.drawers; await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender/'+SALE(6)); await sees('ap.sale.take'); hides('ap.sale.advance'); world.drawers=[]; await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender/'+SALE(7)); await sees('ap.sale.noDrawer'); await until(()=>text().includes(w('ap.sale.useAdvance',{n:'৳৩'})),'use'); world.drawers=d; return 'use-ask'; },
    async()=>{ world.refuse.use_customer_advance=[409,'conflict','customer_advance_used_up']; await tap2('ap.sale.useAdvance',{n:'৳৩'}); await sees('ap.sale.no.advance'); await tap2('ap.sale.useAdvance',{n:'৳৩'}); await sees('ap.sale.paid',{code:'BK-৭'}); await sees('ap.sale.kind.FROM_ADVANCE');
      same([last('use_customer_advance').input,last('use_customer_advance').scope_id],[{open_item_id:OWES(7),tender_id:CASH(1),amount:'3',currency:'BDT'},SS]); return 'use-done'; },
    // Nobody with a name is on the list: no form that cannot be filled in. Whoever may add a customer is led there, anybody else is told whom to ask; looking again is enough.
    async()=>{ const now=answers.sales_counter, mine=answers.my_authority; answers.sales_counter=input=>{ const x=now(input); x.customers=[{id:WALK,label:people[WALK],credit:false}]; x.customers_more=0; return x; };
      await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender'); await tap('ap.sale.leave'); await sees('ap.sale.needName'); await sees('ap.sale.addCustomer');
      if (root.querySelector('#customer,#amount') || named('ap.sale.take')) throw Error('a form nobody can fill in');
      if (text().includes(w('ap.sale.noCustomer'))) throw Error('the customer of the nameless sales does not help here');
      same([...root.querySelectorAll('.ap-desk a')].map(x=>x.getAttribute('href')),[b+'/parties/B10/f/register_party']); window.none={now,mine}; return 'leave-nobody'; },
    async()=>{ answers.my_authority=input=>({rows:input.actions.map(action_key=>({action_key,allowed:action_key!=='RegisterParty',fact:'NO_CURRENT_GRANT',valid_to:null}))});
      await tap('ap.back'); await tap('ap.sale.leave'); await sees('ap.sale.askCustomer'); if (root.querySelector('.ap-desk a')) throw Error('a way that is closed');
      answers.sales_counter=window.none.now; answers.my_authority=window.none.mine; await tap('ap.again'); await sees('ap.sale.keepWhy'); if (!root.querySelector('#customer')) throw Error('no list'); await tap('ap.back'); return 'leave-again'; },
    // Money before any sale needs a name and an amount.
    async()=>{ await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender'); await tap('ap.sale.leave'); await tap('ap.sale.take'); await sees('ap.sale.whoRule'); await fill('customer',RAHIM); await fill('amount','০'); await tap('ap.sale.take'); await sees('ap.sale.amountRule'); await fill('amount','২০'); return 'leave-form'; },
    async()=>{ await tap('ap.sale.take'); await sees('ap.sale.kept',{name:'Rahim_২'}); same(last('b04_record_cash_tender').input,{cash_shift_id:TILL,party_id:RAHIM,amount:'20',currency:'BDT',advance_amount:'20'}); await sees('ap.sale.advances',{n:'২'}); return 'leave-done'; },
    // What is left goes back whole, after another person has allowed exactly that.
    async()=>{ await until(()=>[...root.querySelectorAll('.ap-order')].some(x=>x.innerText.includes('৳২০')),'the advance'); [...root.querySelectorAll('.ap-order')].find(x=>x.innerText.includes('৳২০')).click(); hides('ap.sale.owesHere'); world.advances[1].owes='42'; await tap('ap.back'); await go(b+'/sales/B31'); await go(s+'/sales/S12/f/b04_record_cash_tender'); await until(()=>[...root.querySelectorAll('.ap-order')].some(x=>x.innerText.includes('৳২০')),'the advance again'); [...root.querySelectorAll('.ap-order')].find(x=>x.innerText.includes('৳২০')).click(); await sees('ap.sale.owesHere',{n:'৳৪২'}); await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED');
      const {input,scope_id}=last('request_advance_refund_approval'),{valid_until,...asks}=input; same([asks,scope_id],[{refund_id:ADVANCE(2),original_tender_id:CASH(2),amount:'20',currency:'BDT'},T]); if (text().includes(w('ap.sale.giveNow',{n:'৳২০'}))) throw Error('nobody has approved'); return 'advance-waiting'; },
    async()=>{ const q=world.advances[1].requests[0]; Object.assign(q,{state:'APPROVED',approver_involved:true}); await tap('ap.desk.checkApproval'); await sees('ap.sale.advanceInvolved'); Object.assign(q,{approver_involved:false,outdated:true}); await tap('ap.desk.checkApproval'); await sees('ap.sale.advanceOutdated'); if (text().includes(w('ap.sale.giveNow',{n:'৳২০'}))) throw Error('it would be refused');
      await tap('ap.desk.askNew'); await sees('ap.sale.advanceBackWhy'); await tap('ap.desk.ask'); await sees('ap.desk.asked.SUBMITTED'); same(count('request_advance_refund_approval'),2); Object.assign(world.advances[1].requests[0],{state:'APPROVED',can_finish:true}); await tap('ap.desk.checkApproval'); await sees('ap.sale.giveNow',{n:'৳২০'}); return 'advance-approved'; },
    async()=>{ await tap2('ap.sale.giveNow',{n:'৳২০'}); await sees('ap.sale.did.GIVEN'); await sees('ap.sale.advances',{n:'১'}); same([last('b04_record_verified_refund').input,last('b04_record_verified_refund').scope_id],[{refund_id:ADVANCE(2),original_tender_id:CASH(2),amount:'20',currency:'BDT',cash_shift_id:TILL},SS]); return 'advance-given'; },
    async()=>{ await go(b+'/money/B40'); await sees('ap.sale.kind.ADVANCE'); await go(b+'/sales/B31/f/sale/'+SALE(7)); await sees('ap.sale.kind.FROM_ADVANCE'); for (const x of world.sales) x.owed='0'; return 'voucher-advance'; },
    // S13: cash changes hands between this drawer and a safe, or into another running drawer. A server that does not name the safes offers the other drawers only.
    async()=>{ await go(s+'/money/S13/f/b04_manage_cash_shift'); await tap('ap.sale.hand'); await sees('ap.sale.handNone'); hides('ap.sale.do.HAND'); await tap('ap.back');
      world.safes=[{id:BACK,location_code:'SAFE-1'}]; world.handed=[]; world.drawers.push({cash_shift_id:SHELF,custodian_id:OTHER,opened_at:at,currency:'BDT',state:'OPEN',held_for:null,closed_at:null});
      await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await tap('ap.sale.hand'); await until(()=>document.getElementById('hand'),'the choice');
      const safe=w('ap.key.SAFE')+' SAFE-1'; same([...document.getElementById('hand').options].map(o=>o.value),['','to/'+BACK,'to/'+OTHER,'from/'+BACK]);
      await says(w('ap.sale.handTo',{name:safe.replace('1','১')})); await says(w('ap.sale.handFrom',{name:safe.replace('1','১')}));
      await says(w('ap.sale.handAmount')+' · ৳'); await fill('handed','২০'); await tap('ap.sale.do.HAND'); await sees('ap.sale.handWhoRule'); await fill('hand','to/'+BACK); await fill('handed','০'); await tap('ap.sale.do.HAND'); await sees('ap.sale.amountRule'); same(count('open_handover_sheet'),0); return 'hand-form'; },
    async()=>{ await fill('handed','২০'); await tap('ap.sale.do.HAND'); await sees('ap.sale.sure.HAND'); await sees('ap.sale.handCheck'); await says('৳২০'); same(count('open_handover_sheet'),0); return 'hand-sure'; },
    // No answer after the paper: the same words go again with the same key, and the money moves once.
    async()=>{ world.drop='register_handover_sheet'; await tap('ap.sale.do.HAND'); await sees('ap.desk.unknown'); same(count('b04_record_cash_handover'),0); await tap('ap.sale.sendAgain'); await sees('ap.sale.did.HAND');
      const [a,c]=sent.filter(x=>x.op==='register_handover_sheet'); same([c.key,c.input],[a.key,a.input],'the same step again'); same([count('open_handover_sheet'),count('b04_record_cash_handover')],[1,1]);
      const facts=({from_custodian_id,to_custodian_id,amount,currency,actual_at})=>({from_custodian_id,to_custodian_id,amount,currency,actual_at}), want=facts(last('open_handover_sheet').input), end=last('b04_record_cash_handover');
      same({...want,actual_at:0},{from_custodian_id:ME,to_custodian_id:BACK,amount:'20',currency:'BDT',actual_at:0}); same([facts(c.input),facts(end.input)],[want,want]); same([c.input.intent_id,end.input.sheet_id,end.scope_id],[RECEIPT,PROOF,SS]);
      await sees('ap.sale.handed',{n:'১'}); root.querySelector('.ap-desk details').open=true; await says('−৳২০'); return 'hand-done'; },
    // Out of the safe, and the refusals in plain words; into the other person's drawer.
    async()=>{ await tap('ap.sale.hand'); await fill('hand','from/'+BACK); await fill('handed','5'); await tap('ap.sale.do.HAND'); world.refuse.b04_record_cash_handover=[422,'refused_invalid','cash_handover_party_not_here']; await tap('ap.sale.do.HAND'); await sees('ap.sale.no.hand');
      // Refused: the drawer was read again and nothing stays filled in, so that cash already written after a lost answer is not written twice.
      await sees('ap.sale.hand'); same(document.getElementById('hand'),null);
      for (const [reason,word] of [['cash_shift_not_enough_cash','till'],['cash_shift_state','hand'],['cash_handover_giver_records','giver']]) { world.refuse.b04_record_cash_handover=[422,'refused_invalid',reason]; await tap('ap.sale.hand'); await fill('hand','from/'+BACK); await fill('handed','5'); await tap('ap.sale.do.HAND'); await tap('ap.sale.do.HAND'); await sees('ap.sale.no.'+word); }
      { const n=world.handed.length, m=count('b04_record_cash_handover'); world.drop='b04_record_cash_handover'; await tap('ap.sale.hand'); await fill('hand','from/'+BACK); await fill('handed','5'); await tap('ap.sale.do.HAND'); await tap('ap.sale.do.HAND'); await sees('ap.desk.unknown'); world.refuse.b04_record_cash_handover=[403,'not_authorized']; await tap('ap.sale.sendAgain'); await sees('ap.sale.handUnsure'); await sees('ap.sale.hand'); same([count('b04_record_cash_handover'),document.getElementById('hand')],[m+2,null]);
        const list=[...root.querySelectorAll('.ap-desk details')].find(x=>x.textContent.includes('+৳৫')); same([!!list?.open,world.handed.length],[true,n+1]); if (root.textContent.includes(w('ap.denied'))) throw Error('told that nothing happened'); world.handed=world.handed.slice(-n); }
      await tap('ap.sale.hand'); await fill('hand','from/'+BACK); await fill('handed','5'); await tap('ap.sale.do.HAND'); await tap('ap.sale.do.HAND'); await sees('ap.sale.did.HAND');
      const {input}=last('b04_record_cash_handover'); same([input.from_custodian_id,input.to_custodian_id,input.amount],[BACK,ME,'5']);
      await tap('ap.sale.hand'); await fill('hand','to/'+OTHER); await fill('handed','7'); await tap('ap.sale.do.HAND'); await tap('ap.sale.do.HAND'); await sees('ap.sale.handed',{n:'৩'}); same(last('b04_record_cash_handover').input.to_custodian_id,OTHER);
      // The other drawer closes while the question stands: nothing is sent.
      await tap('ap.sale.hand'); await fill('hand','to/'+OTHER); await fill('handed','7'); world.drawers.pop(); const n=count('open_handover_sheet'); await tap('ap.sale.do.HAND'); await sees('ap.sale.sure.HAND'); await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift');
      await until(()=>document.getElementById('hand'),'the choice again'); hides('ap.sale.sure.HAND'); same([count('open_handover_sheet'),document.getElementById('hand').value],[n,'']);
      // It opens again: the question is asked anew, not left standing.
      world.drawers.push({cash_shift_id:SHELF,custodian_id:OTHER,opened_at:at,currency:'BDT',state:'OPEN',held_for:null,closed_at:null}); await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await until(()=>document.getElementById('hand')?.value==='to/'+OTHER,'the draft'); hides('ap.sale.sure.HAND'); world.drawers.pop(); await tap('ap.back');
      // Somebody else's counted drawer: what went between it and a drawer that still runs has no amount yet.
      world.drawers.push({cash_shift_id:SHELF,custodian_id:OTHER,opened_at:at,currency:'BDT',state:'CLOSED',held_for:null,closed_at:at}); world.told=[{id:SHELF,out:true,amount:null,currency:'BDT',at,safe:null,drawer_opened_at:at,drawer_mine:false}];
      await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await until(()=>root.textContent.includes(w('ap.sale.handed',{n:'১'})),'the list of the counted drawer'); for (const x of root.querySelectorAll('.ap-desk details')) x.open=true; await sees('ap.sale.handLater'); world.drawers.pop(); delete world.told; delete world.safes; delete world.handed; },
    // The drawer is counted before anything about it is told; a difference holds it until another person has looked.
    async()=>{ await go(s+'/money/S13/f/b04_manage_cash_shift'); await sees('ap.sale.countHint.CLOSE'); if (/গোনার আগে দেখে নিন/.test(text())) throw Error('nothing is unpaid'); hides('ap.sale.difference'); await fill('count','১২০'); await tap('ap.sale.do.CLOSE'); await sees('ap.sale.sure.CLOSE'); await tap('ap.sale.do.CLOSE');
      await sees('ap.sale.held.CLOSE_COUNT'); await says('−৳৪'); await sees('ap.sale.otherReleases'); if (named('ap.sale.do.RELEASE')) throw Error('its own keeper releases it'); return 'drawer-held'; },
    async()=>{ await go(s+'/sales/S12/f/commit_order'); await sees('ap.sale.drawerHeld'); world.me=OTHER; world.releasable=true; await go(s+'/money/S13/f/b04_manage_cash_shift'); await tap('ap.sale.do.RELEASE'); await sees('ap.sale.did.RELEASE');
      const {input}=last('b04_manage_cash_shift'); same([input.action,input.cash_shift_id,input.custodian_id,'counted_amount' in input],['RELEASE',TILL,ME,false]); return 'drawer-released'; },
    // A small difference closes the drawer, and the person sees it at once, not only in the list of earlier drawers.
    async()=>{ world.me=ME; world.withinLimit=true; await go(s+'/money/S13/f/b04_manage_cash_shift'); await fill('count','100'); await tap('ap.sale.do.OPEN'); await tap('ap.sale.do.OPEN'); await sees('ap.sale.did.OPEN');
      await fill('count','99'); await tap('ap.sale.do.CLOSE'); await tap('ap.sale.do.CLOSE'); await sees('ap.sale.did.CLOSE'); const told=root.querySelector('.ap-desk-done').innerText;
      for (const x of [w('ap.sale.difference'),'−৳১','৳৯৯']) if (!told.includes(x)) throw Error('the note does not say '+x+': '+told); return 'drawer-closed'; },
    // A counted difference goes into the books: asked for with one press, approved by another person, then posted, with exactly what the count says and no amount written by anybody.
    async()=>{ const here=world.drawers[0].cash_shift_id, posting={site_id:S,custodian_id:ME,cash_shift_id:here,currency:'BDT',actual_at:at,sheet_id:BACK}, page=async()=>{ await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await sees('ap.sale.openMine'); };
      hides('ap.sale.off.title'); world.offs=[{of:here,count:'CLOSE',difference:'-1',counted_at:at,posted:false,why_not:null,posting,can_ask:true,requests:[]},{of:here,count:'OPENING',difference:'5',counted_at:at,posted:true,why_not:null,posting:null,can_ask:false,requests:[]}];
      await page(); await sees('ap.sale.off.title'); await sees('ap.sale.off.CLOSE'); await says('−৳১'); hides('ap.sale.off.OPENING'); hides('ap.sale.off.now'); await tap('ap.desk.ask'); await sees('ap.sale.did.OFF_ASKED'); await sees('ap.desk.asked.SUBMITTED'); hides('ap.desk.ask');
      const {input:{valid_until,...asks},scope_id}=last('request_cash_difference_approval'); same([asks,scope_id],[posting,T]); same(Date.parse(valid_until)>Date.parse(at),true); return 'off-asked'; },
    async()=>{ const q=world.offs[0].requests[0], page=async()=>{ await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await sees('ap.sale.off.title'); };
      // The keeper's own yes does not count: said, and asked for again. Somebody else's request is finished by who asked.
      Object.assign(q,{state:'APPROVED',vote_not_counted:true}); world.offs[0].can_ask=true; await tap('ap.desk.checkApproval'); await sees('ap.sale.off.involved'); hides('ap.sale.off.now'); await until(()=>named('ap.desk.ask'),'to ask again');
      Object.assign(q,{state:'SUBMITTED',vote_not_counted:false,mine:false}); world.offs[0].can_ask=false; await page(); await sees('ap.desk.askerFinishes'); hides('ap.sale.off.now');
      Object.assign(q,{state:'APPROVED',mine:true,can_finish:true}); await tap('ap.desk.checkApproval'); await until(()=>named('ap.sale.off.now'),'the last step'); return 'off-approved'; },
    async()=>{ // No answer: the same words with the same key, and once in the books.
      world.drop='b04_post_cash_difference'; await tap('ap.sale.off.now'); await sees('ap.desk.unknown'); await tap('ap.sale.sendAgain'); await sees('ap.sale.did.OFF_POSTED'); hides('ap.sale.off.title'); const [x,y]=sent.filter(z=>z.op==='b04_post_cash_difference'); same([y.key,y.input,y.scope_id],[x.key,x.input,SS]); same(Object.keys(y.input).length,6);
      // Still on hold, without an account, and for who has no right to it: each says why, and offers nothing.
      const page=async()=>{ await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await sees('ap.sale.off.title'); }, one=Object.assign(world.offs[0],{posted:false,posting:x.input,can_ask:false,requests:[],why_not:'cash_shift_state'});
      await page(); await sees('ap.sale.off.release'); one.why_not='ACCOUNT_ROLE_UNASSIGNED:CASH_OVER_SHORT'; await page(); await sees('ap.sale.lack.role',{name:w('ap.role.CASH_OVER_SHORT')}); one.why_not=null; world.mayNot=true; await page(); await sees('ap.sale.off.other');
      for (const k of ['ap.desk.ask','ap.sale.off.now']) hides(k); delete world.offs; delete world.mayNot; await go(b+'/sales/B31'); await go(s+'/money/S13/f/b04_manage_cash_shift'); await sees('ap.sale.openMine'); hides('ap.sale.off.title'); },
    // The day of a shop: what is still open stands first; a running drawer tells no amount; another day is one touch away.
    async()=>{ await go(s+'/money/S13/f/shop_day'); await sees('ap.close.state.OPEN'); await sees('ap.close.soFar'); await sees('ap.close.wait.DRAWER_RUNNING',{n:'১'}); await sees('ap.close.wait.SALE_UNPAID',{n:'৩'}); await sees('ap.close.earlier',{n:'২'});
      same([last0('shop_day').scope_id,'day' in last0('shop_day').input],[SS,false]); await sees('ap.close.running'); await sees('ap.close.notPosted'); await says('−৳৩'); await says('৳৬৭'); await sees('ap.close.cash.TO_SAFE'); await says('−৳৫০'); await says('−৳৩৩'); hides('ap.close.disagree');
      await sees('ap.sale.costBack'); await says('৳৩.৫'); await says(w('ap.close.move.SOLD')+' −৩'); await says(w('ap.close.move.WASTED')+' −১.৫'); await says(w('ap.close.left')+' ৭.৫'); await sees('ap.sale.till.CLOSED'); return 'day-open'; },
    // Whatever is still open, the page leads to where it is done; also when a difference is all that is left.
    async()=>{ const ways=()=>[...root.querySelectorAll('.ap-desk a')].map(x=>x.getAttribute('href')).filter(x=>x.includes('/f/')), drawer=s+'/money/S13/f/b04_manage_cash_shift';
      for (const [kinds,to] of [[['DIFFERENCE_NOT_POSTED'],[drawer]],[['OPENING_DIFFERENCE_NOT_POSTED'],[drawer]],[['DRAWER_HELD'],[drawer]],[['SALE_UNPAID'],[s+'/money/S12/f/b04_record_cash_tender']],[['MONEY_TO_GIVE_BACK'],[s+'/sales/S12/f/commit_order']],[['COUNT_NOT_SETTLED'],[s+'/stock/S11/f/stock_counts']],[['GOODS_TO_TAKE_IN'],[s+'/stock/S08/f/stock_transfers']],[['GOODS_NOT_TAKEN_IN','GOODS_NOT_SETTLED'],[s+'/stock/S08/f/stock_transfers']],[[],[]],
        [['DIFFERENCE_NOT_POSTED','DRAWER_RUNNING','SALE_UNPAID'],[drawer,s+'/money/S12/f/b04_record_cash_tender']]]) { world.waits=kinds; await tap('ap.again'); for (const k of kinds) await sees('ap.close.wait.'+k,{n:'১'}); if (!kinds.length) await sees('ap.close.nothing'); same(ways(),to,kinds.join()); if (kinds[0]==='DIFFERENCE_NOT_POSTED') await sees(kinds.length>1 ? 'ap.read.b04_manage_cash_shift' : 'ap.sale.off.title'); }
      // Each of them opens its page.
      for (const [kind,seen] of [['DIFFERENCE_NOT_POSTED','ap.read.b04_manage_cash_shift'],['SALE_UNPAID','ap.read.b04_record_cash_tender'],['MONEY_TO_GIVE_BACK','ap.read.commit_order']]) { world.waits=[kind]; await go(s+'/money/S13/f/shop_day'); await sees('ap.close.wait.'+kind,{n:'১'}); [...root.querySelectorAll('.ap-desk a')].find(x=>x.getAttribute('href')===ways()[0]).click(); await until(()=>!location.hash.includes('shop_day'),'the page'); await sees(seen); hides('ap.denied'); }
      // Whoever keeps the books and may not open the shipments is told of them without the way there; a server that does not answer takes the way from nobody.
      { const open=answers.stock_transfers, road=s+'/stock/S08/f/stock_transfers'; world.waits=['GOODS_TO_TAKE_IN','SALE_UNPAID'];
        for (const [status,code,to] of [[403,'not_authorized',[]],[503,'unavailable',[road]]]) { answers.stock_transfers=()=>no(status,code); await go(s+'/money/S13/f/shop_day'); await tap('ap.again'); await sees('ap.close.wait.GOODS_TO_TAKE_IN',{n:'১'}); hides('ap.denied'); same(ways().sort(),[...to,s+'/money/S12/f/b04_record_cash_tender'].sort(),code); }
        answers.stock_transfers=open; const n=asked.length; world.waits=['SALE_UNPAID']; await tap('ap.again'); await sees('ap.close.wait.SALE_UNPAID',{n:'১'}); same(asked.slice(n).filter(x=>x.op==='stock_transfers').length,0); }
      await go(s+'/money/S13/f/shop_day');
      delete world.waits; },
    async()=>{ await fill('day','2026-12-23'); await sees('ap.close.state.SETTLED'); same(last0('shop_day').input,{business_id:B,site_id:S,day:'2026-12-23'}); await sees('ap.close.nothing'); await sees('ap.close.noSales'); await sees('ap.close.noCash'); hides('ap.close.soFar'); hides('ap.sale.myDrawer'); await says(w('ap.close.leftThen')+' ১২'); return 'day-settled'; },
    async()=>{ world.cashOff=true; world.cashBack=[{kind:'SUPPLIERS_BACK',count:1,amount:'9',currency:'BDT'}]; world.longDay=true; world.closeDrawer={difference:'0',opening_difference:null}; await go(b+'/money/B43/f/shop_day'); await fill('day','2026-12-24'); await sees('ap.close.disagree'); await sees('ap.close.cash.SUPPLIERS_BACK'); await says('৳৯'); await sees('ap.close.cut'); await sees('ap.close.even');
      for (const k of ['cashOff','cashBack','longDay','closeDrawer']) delete world[k]; answers.shop_day=()=>no(403,'not_authorized'); await tap('ap.again'); await sees('ap.denied'); return 'day-refused'; },
    // Who sells in one shop only opens a receipt of that shop, though the link says only the business. Who may read it nowhere is told so, and a server that does not answer is not taken for a refusal.
    async()=>{ const one=answers.sale, places=answers.grant_places, link=b+'/sales/B31/f/sale/'+SALE(1), tries=()=>asked.filter(x=>x.op==='sale').length; answers.grant_places=()=>({rows:places().rows.filter(x=>x.scope_kind==='SITE')}); answers.sale=(input,scope)=>scope===SS ? one(input) : no(403,'not_authorized');
      await go(link); await sees('ap.sale.soldAt'); same(last0('sale').scope_id,SS); answers.sale=()=>no(403,'not_authorized'); let n=tries(); await go(b+'/sales/B31'); await go(link); await sees('ap.denied'); same(tries()-n,2);
      answers.sale=()=>no(503,'unavailable'); n=tries(); await go(b+'/sales/B31'); await go(link); await until(()=>named('ap.retry'),'the way to try again'); hides('ap.denied'); same(tries()-n,1); Object.assign(answers,{sale:one,grant_places:places}); await go(b+'/sales/B31'); await go(link); await sees('ap.sale.soldAt'); return 'voucher-clerk'; },
    // Another place than the person's own, and a read the server refuses.
    async()=>{ answers.grant_places=()=>({rows:[]}); await go(b+'/sales/S12/f/commit_order'); await sees('ap.desk.noPlace'); answers.sales_setup=()=>no(403,'not_authorized'); await go(b+'/sales/B32/f/set_sales_settings'); await sees('ap.denied'); }
  ];
  return window.steps.length;
}

test('S12 keeps an eligible shift and refuses a replacement before sale and collection',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html','<html data-theme="light"',1))   # the real shell always sets a theme
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844))
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    count=page.evaluate(sys.stdin.read(),json.loads(Path('web/app-locales.json').read_text())['messages'])
    name=page.evaluate('shiftChoice()')
    for lang in ('EN','ENG_BNG','BN'):
        page.evaluate('l=>front.setProfile(l)',lang)
        page.wait_for_selector('#till')
        for width in (320,360,390,411,1280):
            page.set_viewport_size(dict(width=width,height=844))
            fault=page.evaluate('n=>check(n)',name)
            assert not fault,(lang,width,fault)
            assert page.locator('#till').input_value()==''
    page.evaluate('shiftPayment()')
    assert not errors,errors
    browser.close()
`],{input:start.toString(),stdio:['pipe','ignore','inherit']});
});

for (const part of [false,true]) test('B31 voucher drawer binding and retry: '+(part?'partial':'whole'),()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html','<html data-theme="light"',1))   # the real shell always sets a theme
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    start,partial=json.load(sys.stdin)
    for mode in ('applied-removed','lost-removed','applied-retained','miss','race'):
        page=browser.new_page(viewport=dict(width=390,height=844))
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/o')
        page.evaluate(start,json.loads(Path('web/app-locales.json').read_text())['messages'])
        page.evaluate('part=>refundCase(part)',partial)
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            page.wait_for_selector('#till')
            for width in (320,360,390,411,1280):
                page.set_viewport_size(dict(width=width,height=844))
                fault=page.evaluate("check('voucher drawer')")
                assert not fault,(lang,width,fault)
        page.evaluate('mode=>finishRefund(mode)',mode)
        assert not errors,errors
        page.close()
    browser.close()
`],{input:JSON.stringify([start.toString(),part]),stdio:['pipe','ignore','inherit']});
});

// B31 trusted tab transitions with the actual shell and controlled, synthetic replies.
// The handler counts effects separately from attempted requests, without logging keys.
test('B31 voucher tab return preserves choices and contains unknown refunds',()=>{
  execFileSync('python3',['-B','-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright
import os,sys,json

# P-119's disposable Chromium profile. Playwright's default focus emulation
# suppresses visibilitychange. Only attach to the browser just launched here.
from contextlib import contextmanager
import subprocess,tempfile,re

@contextmanager
def isolated(w):
    with tempfile.TemporaryDirectory(prefix='s01-refund-profile-') as d:
        args=[os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),'--headless','--user-data-dir='+d,'--no-first-run','--no-default-browser-check',
              '--disable-background-networking','--disable-default-apps','--disable-component-update','--disable-sync',
              '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--remote-debugging-address=127.0.0.1',
              '--remote-debugging-port=0','about:blank']
        child=subprocess.Popen(args,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
        try:
            for msg in child.stderr:
                match=re.search(r'DevTools listening on ws://127[.]0[.]0[.]1:(\d+)/',msg)
                if match:break
                if 'FATAL' in msg or 'sandbox' in msg: print(msg.strip()[:230],flush=True)
            else:raise RuntimeError('Disposable test browser unavailable')
            b=w.chromium.connect_over_cdp('http://127.0.0.1:'+match[1],no_defaults=True)
            ctx=b.contexts[0]
            assert len(ctx.pages)==1 and ctx.pages[0].url=='about:blank'
            try:yield ctx
            finally:
                b.new_browser_cdp_session().send('Browser.close')
        finally:
            try:child.wait(timeout=3)
            except subprocess.TimeoutExpired:child.terminate();child.wait(timeout=3)
def switch(p):
    c=p.context.browser.new_browser_cdp_session()
    other=c.send('Target.createTarget',dict(url='about:blank',newWindow=False,background=False))
    c.send('Target.activateTarget',other)
    p.wait_for_function('document.hidden',polling=25)
    hidden=p.evaluate('document.hidden')
    p.bring_to_front()
    p.wait_for_function('!document.hidden',polling=25)
    c.send('Target.closeTarget',other)
    return hidden
def listen(p):
    p.evaluate("""()=>{
      window.returnProof=[];
      for(const k of ['pagehide','pageshow','visibilitychange']){
        const at=k==='visibilitychange'?document:window;
        at.addEventListener(k,e=>window.returnProof.push([e.type,e.isTrusted,document.visibilityState,e.persisted??null]))
      }
    }""")
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
origin='https://screen.invalid/'
workspace=dict(tenant_id=key(21),scope_id=key(31),scope_kind='TENANT',name='Demo')
headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}
T,BS,B,S,SS,A,D,order,refund,tender=[key(i) for i in range(21,31)]
workspace.update(tenant_id=T,scope_id=T)
op='b04_record_verified_refund'
def serve(r):
    global sessions,amount,original
    q=r.request
    path=q.url.removeprefix(origin)
    def reply(data,status=200):r.fulfill(status=status,json=data,headers=headers)
    if not q.url.startswith(origin):return r.abort()
    if q.method=='GET':
        if not path:
            html=Path('web/index.html').read_text().replace('<head>','<head><meta name="core10-auth" content="/test-provider">')
            return r.fulfill(content_type='text/html',body=html,headers=headers)
        if path=='api/v1/session':
            sessions+=1
            return reply(dict(authenticated=True,subject=principal,workspace=None,workspaces=[workspace],admitted_actions=[]))
        if '/' not in path and path.endswith(('.js','.css','.json')):return r.fulfill(path='web/'+path,headers=headers)
        return r.abort()
    name=path.split('/')[-1]
    body=q.post_data_json
    if name=='catalog':
        ops={k:dict(kind='read',outcome='SUPPORTED') for k in ['status','hierarchy','my_authority','grant_places','sale']}
        ops[op]=dict(kind='command',outcome='SUPPORTED',action='RecordVerifiedRefund')
        return reply(dict(ops=ops,screens={'b04_bank':dict(ops=[op],authority=['RecordVerifiedRefund']),'sale_return':dict(ops=[],authority=[])}))
    if name=='status':return reply(dict(rows=[dict(tenant_id=T,scope_id=T,tenant_name='Demo',synthetic=True,environment_kind='DEMO',synthetic_scope=True,production_allowed=False,outbound_allowed=False,operational_activation=False)]))
    if name=='hierarchy':return reply(dict(rows=[dict(kind='BUSINESS',id=B,label='Bakery',state='ACTIVE',subkind='T01'),dict(kind='SITE',id=S,parent_id=B,label='Shop',state='ACTIVE')]))
    if name=='my_authority':return reply(dict(rows=[dict(action_key=a,allowed=allowed,fact='ROOT_ALLOW_FACT' if allowed else 'NO_ALLOW_FACT',valid_to=None) for a in body['input']['actions']]))
    if name=='grant_places':return reply(dict(rows=[dict(kind='PLACE',scope_id=BS,scope_kind='BUSINESS',business_id=B),dict(kind='PLACE',scope_id=scope,scope_kind='SITE',business_id=B,site_id=S)]))
    if name=='sale':
        at='2026-12-24T10:00:00.000Z'
        sale=dict(id=order,order_code='BK-1',customer_label='Demo',business_id=B,business_label='Bakery',site_id=S,site_label='Shop',as_of=at,complete=True,sold_at=at,currency='BDT',gross='24',discount='0',paid='24',net='24',owed='0',returned='24',lines=[],payments=[dict(id=tender,amount='24',paid_at=at)],requests=[],returns=[],return_requests=[],return_rules=dict(paper_required=False,too_late=False),cancellation=None,refund=None)
        due=dict(cash_only_from_own_drawer=False,drawers=[dict(cash_shift_id=i,state='OPEN',mine=i==A,opened_at=at,currency='BDT') for i in drawers])
        line=dict(tender_id=original,amount=amount,currency='BDT',paid_at=at)
        if part:
            sale['payments']=[dict(id=key(85),tender_id=tender,amount='20',paid_at=at),
                              dict(id=key(86),tender_id=key(88),amount='4',paid_at=at)]
            sale['refund']=dict(**due,**line,all='4' if amount=='4' else '24',return_id=refund) if amount else None
        else:sale['cancellation']=dict(**due,id=refund,reason='Demo return',paid='24',cancelled_at=at,give_back=[line] if amount else [])
        return reply(sale)
    if name==op:
        writes.append(body)
        if loss=='before':return r.abort()
        effects.append((body['input']['cash_shift_id'],body['input']['amount']))
        amount='4' if amount=='20' else None
        original=key(88)
        if loss=='after':return r.abort()
        return reply(dict(status='COMMITTED',receipt=dict(command_receipt_id=key(90+len(effects)))))
    return reply(dict(rows=[]))
with sync_playwright() as pw, isolated(pw) as ctx:
    p=ctx.pages[0]
    p.set_default_timeout(5000)
    p.route('**/*',serve)
    errors=[]; p.on('pageerror',lambda e:errors.append(e))
    p.add_init_script("""window.actor='invented-A';window.supabase={AuthClient:class {
       onAuthStateChange(callback){window.authEvent=callback}
       async getSession(){return {data:{session:{user:{id:actor},access_token:'isolated-synthetic'}}}}
    }}""")
    give=p.get_by_role('button',name=re.compile('Give back'))
    again=p.get_by_role('button',name='Send again')
    check=p.get_by_role('button',name='Check again')
    till=p.locator('#till')
    messages=json.loads(Path('web/app-locales.json').read_text())['messages']
    def matrix(message):
        n=len(writes)
        for lang in ('BN','ENG_BNG','EN'):
            p.locator('#ap-form-language').select_option(lang)
            button=p.get_by_role('button',name=messages[message][lang],exact=True)
            button.wait_for()
            for width in (320,360,390,411,1280):
                p.set_viewport_size(dict(width=width,height=844))
                assert button.evaluate("""e=>e.getBoundingClientRect().height>=44 &&
                    document.documentElement.scrollWidth<=innerWidth"""),(message,lang,width)
        assert len(writes)==n
    def resume(ready):
        before=(sessions,len(writes),len(effects))
        p.evaluate('returnProof.length=0')
        assert switch(p)
        ready.wait_for()
        assert sessions>before[0] and (len(writes),len(effects))==before[1:]
        assert p.evaluate("returnProof.filter(e=>e[0]==='visibilitychange' && e[1]).map(e=>e[2])")==['hidden','visible']
    def double(btn):
        btn.evaluate('e=>{e.click();e.click()}')
    for part in (False,True):
      for case in ('keep','replace','retry','removed','after','after-removed','denied','scope','principal','missing','tender','amount','late'):
        print('part' if part else 'whole',case,flush=True,file=sys.stderr)
        sessions=0; writes=[]; effects=[]; drawers=[A,D]; scope=SS; allowed=True
        principal='invented-A'; original=tender; first='20' if part else '24'; amount=first
        loss='after' if case.startswith('after') else 'before'
        p.set_viewport_size(dict(width=390,height=844))
        p.goto('about:blank')
        p.goto(origin+'#/b/'+B+'/sales/B31/f/sale/'+order)
        p.bring_to_front()
        p.locator('#language').evaluate("e=>{e.value='EN';e.dispatchEvent(new Event('change'))}")
        till.select_option(A)
        listen(p)
        if case in ('keep','replace'):
            drawers=[D,A] if case=='keep' else [D]
            resume(till)
            if case=='keep':
                assert till.input_value()==A
                continue
            assert till.input_value()==''
            give.click()
            assert not writes
            till.select_option(D)
            loss=None
            double(give)
            p.get_by_text('BK-1',exact=True).wait_for()
            assert effects==[(D,first)] and len(writes)==1
            continue
        if case=='missing':
            # Remove just the live refund key after loss. No payload or key leaves the page.
            p.evaluate("""()=>{
              const set=Map.prototype.set;
              Map.prototype.set=function(k,v){
                if(typeof k==='string' && k.startsWith('["b04_record_verified_refund",')){
                  Map.prototype.set=set;
                  window.forgetRefund=()=>this.delete(k);
                }
                return set.call(this,k,v);
              }
            }""")
        double(give)
        again.wait_for()
        assert len(writes)==1 and writes[0]['idempotency_key']
        assert writes[0]['scope_id']==SS and writes[0]['tenant_id']==T
        assert writes[0]['input']==dict(cash_shift_id=A,refund_id=refund,original_tender_id=tender,amount=first,currency='BDT')
        if case=='missing':assert p.evaluate('forgetRefund()')
        if case in ('removed','after-removed'):drawers=[D]
        if case=='denied':allowed=False
        if case=='scope':scope=key(75)
        if case=='tender':original=key(76)
        if case=='amount':amount='19'
        if case=='principal':
            principal='invented-B'
            p.evaluate("actor='invented-B'")
            resume(p.locator('#retry'))
            assert not till.count() and not again.count() and not check.count() and 'BK-1' not in p.locator('body').inner_text()
        elif case in ('retry','late'):
            resume(again)
            if case=='retry':matrix('ap.sale.sendAgain')
            if case=='late':
                drawers=[D]
                again.click()
                check.wait_for()
                assert len(writes)==1 and not effects
                continue
            double(again)
            again.wait_for()
            assert len(writes)==2 and writes[1]==writes[0] and not effects
            resume(again)
            loss=None
            double(again)
            p.get_by_text('BK-1',exact=True).wait_for()
            assert len(writes)==3 and writes[2]==writes[0] and effects==[(A,first)]
            if part:
                assert till.input_value()==''
                till.select_option(D)
                double(give)
                p.get_by_text('BK-1',exact=True).wait_for()
                assert effects==[(A,'20'),(D,'4')] and len(writes)==4
                assert writes[-1]['idempotency_key']!=writes[0]['idempotency_key']
                assert writes[-1]['input']['original_tender_id']==key(88)
            assert not give.count()
            continue
        else:
            resume(check)
            if case=='after':matrix('ap.again')
            assert not give.count() and not again.count()
            check.click()
            check.wait_for()
            assert not give.count() and not again.count()
        assert len(writes)==1 and effects==([(A,first)] if loss=='after' else [])
    assert not errors
`],{stdio:['ignore','ignore','inherit']});
});
