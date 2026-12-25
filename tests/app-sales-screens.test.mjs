// L2 sale (Center H-21.32): the counter (S12), money from a customer (B40, S12), the price list and the sales choices (B32), a cashier's drawer (S13),
// one voucher and the sales reports (B31, B37, B40). The browser part runs the real app against a scripted server: tests/app-sales-screens-page.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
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
test('A refusal of a sale has its own words, and an unknown one is still explained',()=>{
  assert.equal(salesRefusal('stock_negative_not_allowed'),'ap.sale.no.stock');
  assert.equal(salesRefusal('sale_unpaid_before_next'),'ap.sale.no.unpaid');
  assert.equal(salesRefusal('cancel_order_same_person'),'ap.sale.no.second');
  assert.equal(salesRefusal('accept_return_same_person'),'ap.sale.no.second');
  assert.deepEqual(['return_paper_required','return_slip_mismatch','return_slip_used','return_slip_no_used','return_too_late'].map(x=>salesRefusal(x)),['ap.sale.no.paper','ap.sale.no.paper','ap.sale.no.paper','ap.sale.no.paperTwice','ap.sale.no.late']);
  assert.equal(salesRefusal('return_more_than_sold'),'ap.sale.no.back');
  assert.equal(salesRefusal('cash_refund_not_enough_cash'),'ap.sale.no.till');
  assert.deepEqual(['cash_tender_bills_owed','cash_tender_advance_without_name','customer_advance_used_up','CUSTOMER_ADVANCE_OTHER_SITE_HELD','CUSTOMER_ADVANCE_OFF'].map(x=>salesRefusal(x)),['ap.sale.no.owes','ap.sale.no.named','ap.sale.no.advance','ap.sale.no.far','ap.sale.no.more']);
  assert.equal(salesRefusal('something_new'),'ap.no.other');
});
test('Each task opens with the list it reads, a step inside it is not a task of its own, and a place of work is asked for',()=>{
  const feeds=[['sales_counter',['commit_order','b04_record_cash_tender']],['sales_setup',['set_sales_settings','prepare_price_list','approve_price']],['cash_drawers',['b04_manage_cash_shift']]];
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
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html','<html data-theme="light"',1))   # the real shell always sets a theme
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path=('tests/' if name=='app-sales-screens-page.js' else 'web/')+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844))
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    count=page.evaluate("async words=>(await import('/app-sales-screens-page.js')).start(words)",json.loads(Path('web/app-locales.json').read_text())['messages'])
    assert count>15,count
    for n in range(count):
        name=page.evaluate('n=>window.steps[n]()',n)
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
`],{stdio:['ignore','ignore','inherit']});
});
