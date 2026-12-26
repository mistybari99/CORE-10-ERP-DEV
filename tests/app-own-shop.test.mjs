// What stopped people on the first walk through the demo (C10-FLOW, #112 8084918316): who works in one shop only finds its sales again from the page of the business;
// the cost of a day says what came back; a step carries its own name; a right is named by what it lets a person do.
// The browser part runs the real app against a scripted server that answers per place, as the real one does.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {businessesOf,rightWord,validReport} from '../web/app-main.js';

test('A right is named by the command that carries its name, not by the first one that needs it',()=>{
  const words=new Set(['ap.read.request_receipt_approval','ap.read.b04_record_receipt_evidence','ap.read.set_account_role','ap.design.PublishReport','ap.right.ReviewAction','ws.moneyStep.PublishBudget','ap.read.publish_budget']);
  const has=key=>words.has(key);
  assert.equal(rightWord('RecordReceiptEvidence',has),'ap.read.b04_record_receipt_evidence');
  assert.equal(rightWord('SetAccountRole',has),'ap.read.set_account_role');
  assert.equal(rightWord('PublishReport',has),'ap.design.PublishReport');
  assert.equal(rightWord('ReviewAction',has),'ap.right.ReviewAction');
  assert.equal(rightWord('PublishBudget',has),'ws.moneyStep.PublishBudget','the name of the thing, not of one step of it');
  for (const bad of ['Unknown','',null,undefined,7]) assert.equal(rightWord(bad,has),null);
});
test('Places inside a shop are unknown to who may not see them, and none only for who may',()=>{
  const id=n=>String(n).repeat(8)+'-1111-4111-8111-111111111111', shop=[{kind:'BUSINESS',id:id(1)},{kind:'SITE',id:id(2),parent_id:id(1)}];
  const places=rows=>businessesOf([{workspace:{},rows}])[0].sites[0].locations;
  assert.equal(places(shop),null);
  assert.equal(places([...shop,{kind:'PROFILE',id:id(3)}]),0);
  assert.equal(places([...shop,{kind:'LOCATION',id:id(3),parent_id:id(2)}]),1);
});
test('The day of sales is shown only when the cost that came back is a number too',()=>{
  const B='11111111-1111-4111-8111-111111111111', S='22222222-2222-4222-8222-222222222222';
  const body=back_cost=>({business_id:B,complete:true,as_of:'2026-12-20T10:00:00Z',rows:[{business_id:B,site_id:S,site_label:'Shop',day:'2026-12-20',orders:1,gross:'1',discount:'0',net:'1',received:'1',owed:'0',cost:'1',back_cost,currency:'BDT'}]});
  const ok=x=>validReport(body(x),{screen:'B31',business:B,level:'b'},undefined,'daily_sales');
  assert.equal(ok('75'),true);
  assert.equal(ok(undefined),true);
  assert.equal(ok('many'),false);
});

test('Who works in one shop finds its sales from the page of the business, and who works in two picks one',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
SCRIPT=r"""async held=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,B,S,S2,SS,SS2,O,O2]=[1,2,3,4,5,6,7,8,9].map(u), BS=u('a'), shop={[SS]:[S,'North shop','SO-ONE',O],[SS2]:[S2,'South shop','SO-TWO',O2]};
  const as_of='2026-12-20T10:00:00Z', no=(status,code)=>({status,body:{code}});
  Object.assign(window,{ids:{T,E,B,S,S2,SS,SS2},asked:[]});
  const list=(scope,input,row)=>{
    const [site_id,site_label,order_code,id]=shop[scope] ?? [];
    // The server gives a list for one shop only to who works there, and only when that shop is named.
    return !held.includes(scope) || !site_id || input.site_id!==site_id ? no(403,'not_authorized')
      : {business_id:B,site_id,as_of,complete:true,next_page:null,page:0,snapshot:'a'.repeat(64),rows:[{business_id:B,site_id,site_label,currency:'BDT',...row(order_code,id)}]};
  };
  const answers={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:E,label:'Synthetic company',currency:'BDT',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North shop',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'South shop',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'SCOPED_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>no(403,'not_authorized'),
    work_context:()=>({rows:held.map(scope_id=>scope_id===BS ? {kind:'PLACE',scope_id,scope_kind:'BUSINESS',business_id:B,label:'x'} : ({kind:'PLACE',scope_id,scope_kind:'SITE',site_id:shop[scope_id][0],label:'x'}))}),
    sales:(input,scope)=>list(scope,input,(order_code,id)=>({id,order_code,customer_label:'Walk-in',state:'PAID',sold_at:as_of,gross:'140',discount:'0',net:'140',paid:'140',owed:'0',returned:'0'})),
    daily_sales:(input,scope)=>list(scope,input,()=>({id:'2026-12-20',day:'2026-12-20',orders:2,gross:'240',discount:'0',net:'240',received:'240',owed:'0',back_net:'100',given_back:'100',back_waste:'0',cost:'105',back_cost:'75'}))};
  const reads=['hierarchy','status','my_authority','grant_places','work_context','sales','daily_sales','sale','purchase_orders'], commands={open_delivery_note:'OpenEvidenceIntent',b04_record_receipt_evidence:'RecordReceiptEvidence'};
  const app=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{b04_purchase:{ops:Object.keys(commands),authority:Object.values(commands)}},explore:{ops:{}}}};
    asked.push({op,input,scope_id});
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return structuredClone(answer.status ? answer : {status:200,body:answer});
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    errors=[]
    n=lambda x:'-'.join([x*8,x*4,'4'+x*3,'8'+x*3,x*12])
    B,S,S2,SS,SS2=[n(x) for x in '34567']
    def start(held):
        page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
        page.set_default_timeout(10000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',serve)
        page.goto('https://screen.invalid/#/b/'+B+'/sales/B31')
        page.evaluate(SCRIPT,held)
        return page
    def shot(page,name):
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{name}-{width}.png'),full_page=True)
            page.set_viewport_size(dict(width=390,height=844))
    # ------------------------------------------------ one shop: its sales are there at once, and the day too
    page=start([SS])
    report=page.locator('.ap-report')
    expect(report).to_contain_text('SO-ONE')
    expect(report).not_to_contain_text('SO-TWO')
    report.get_by_role('button',name=w('ap.report.daily_sales'),exact=True).click()
    expect(report).to_contain_text(w('ap.sale.cost')+' ৳১০৫')
    expect(report).to_contain_text(w('ap.sale.costBack')+' ৳৭৫')
    shot(page,'day-cost-back')
    last=[x for x in page.evaluate('asked') if x['op']=='daily_sales'][-1]
    assert (last['scope_id'],last['input'].get('site_id'))==(SS,S),last
    # A step of the work says its own name, not that of the paper behind it.
    page.evaluate('x=>{ location.hash=x; }','#/b/'+B+'/buying/B18/f/open_delivery_note')
    expect(page.locator('.ap-sheet')).to_contain_text(w('ap.read.open_delivery_note'))
    expect(page.locator('.ap-sheet')).not_to_contain_text(w('ap.design.OpenEvidenceIntent'))
    page.close()
    # ------------------------------------------------ two shops: nothing is added up; the person picks
    page=start([SS,SS2])
    report=page.locator('.ap-report')
    expect(report).to_contain_text(w('ap.report.pickShop'))
    expect(report).not_to_contain_text('SO-')
    report.get_by_role('button',name=w('ap.report.daily_sales'),exact=True).click()
    expect(report).to_contain_text(w('ap.report.pickShop'))
    report.get_by_role('button',name=w('ap.sale.byBill'),exact=True).click()
    expect(report).to_contain_text(w('ap.report.pickShop'))
    expect(report.get_by_role('button',name='South shop',exact=True)).to_have_count(1)
    shot(page,'pick-shop')
    for name,mine,other in (('South shop','SO-TWO','SO-ONE'),('North shop','SO-ONE','SO-TWO')):
        report.get_by_role('button',name=name,exact=True).click()
        expect(report).to_contain_text(mine)
        expect(report).not_to_contain_text(other)
        expect(report.get_by_role('button',name=name,exact=True)).to_have_attribute('aria-pressed','true')
        expect(report.locator('[aria-pressed=true]')).to_have_count(2)       # the shop, and the kind of list
    shot(page,'shop-picked')
    # The other list is of the same shop.
    report.get_by_role('button',name=w('ap.report.daily_sales'),exact=True).click()
    expect(report).to_contain_text(w('ap.sale.costBack'))
    last=[x for x in page.evaluate('asked') if x['op']=='daily_sales'][-1]
    assert (last['scope_id'],last['input'].get('site_id'))==(SS,S),last
    page.close()
    # ------------------------------------------------ a place at the business too, for the prices, which does not open its sales: the shop still does
    page=start([n('a'),SS])
    report=page.locator('.ap-report')
    expect(report).to_contain_text('SO-ONE')
    asked=[x['scope_id'] for x in page.evaluate('asked') if x['op']=='sales']
    assert asked==[n('1'),n('a'),SS],asked
    page.close()
    page=start([n('a'),SS,SS2])
    expect(page.locator('.ap-report')).to_contain_text(w('ap.report.pickShop'))
    page.close()
    page=start([n('a')])
    expect(page.locator('.ap-report')).to_contain_text(w('ap.readPending'))
    page.close()
    # ------------------------------------------------ no shop: refused as before
    page=start([])
    expect(page.locator('.ap-report')).to_contain_text(w('ap.readPending'))
    expect(page.locator('.ap-report')).not_to_contain_text(w('ap.report.pickShop'))
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
