// Which shop, and which company, a page works at is what was chosen last (found by C10-FLOW, #112 8084754074): the page was one choice behind, so goods of one shop could be
// taken into another. The counter and the cash drawer had the same fault (C10-REVIEW-2, #496 8085037511). The browser part runs the real app against a scripted server.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('Goods are received, sold and paid for at the shop that was chosen, and an account is given its use in the company that was chosen',()=>{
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
SCRIPT=r"""async()=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,E2,B,S,S2,SS,SS2,ES]=[1,2,3,4,5,6,7,8,9].map(u), [ES2,PO,PO2,LINE,ITEM,KG,SHELF,ACC,ACC2]=['a','b','c','d','e','f'].map(u).concat(['a','b','c'].map(x=>x+'1234567-0000-4000-8000-000000000000'));
  const at='2026-12-20T10:00:00Z', ok=(receipt={})=>({status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:LINE,...receipt}}}), no=(status,code)=>({status,body:{code}});
  Object.assign(window,{ids:{T,E,E2,B,S,S2,SS,SS2,ES,ES2,PO,PO2,LINE,ITEM,KG,SHELF,ACC,ACC2},sent:[],asked:[]});
  const shop={[SS]:{po:PO,code:'PO-ONE',site:S},[SS2]:{po:PO2,code:'PO-TWO',site:S2}}, given={[E]:{},[E2]:{}}, place={[ES]:E,[ES2]:E2};
  const order=({po,code})=>({po_id:po,order_code:code,supplier_label:'Synthetic mill',entity_label:'Synthetic company',ordered_at:at,state:'ORDERED',lines:1});
  const till=site_id=>({as_of:at,complete:true,business_id:B,site_id,site_label:'x',my_id:ACC,currency:'BDT',missing:[],drawers:[{cash_shift_id:site_id===S?PO:PO2,custodian_id:ACC,mine:true,opened_at:site_id===S?'2026-12-20T03:11:00Z':'2026-12-20T03:22:00Z',
    currency:'BDT',state:'OPEN',held_for:null,can_release:false,closed_at:null,counted:null,expected:null,difference:null,unpaid_sales:0}]});
  const answers={
    hierarchy:()=>({rows:[[E,'First company'],[E2,'Second company']].map(([id,label])=>({kind:'ENTITY',id,label,currency:'BDT',state:'ACTIVE'})).concat([{kind:'BUSINESS',id:B,parent_id:E,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North shop',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'South shop',state:'ACTIVE'}])}),
    status:()=>({rows:[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[[SS,'SITE','site_id',S],[SS2,'SITE','site_id',S2],[ES,'ENTITY','entity_id',E],[ES2,'ENTITY','entity_id',E2]].map(([scope_id,scope_kind,field,id])=>({kind:'PLACE',scope_id,scope_kind,label:'x',entity_id:null,business_id:null,site_id:null,[field]:id}))}),
    purchase_orders:(input,scope)=>!shop[scope]?no(403,'forbidden'):input.po_id
      ? input.po_id!==shop[scope].po ? no(403,'forbidden') : {...order(shop[scope]),as_of:at,notes:[],places:[{location_id:SHELF,location_code:'SHELF-1',location_kind:'STORE',site_id:shop[scope].site}],requests:[],
          rows:[{po_line_id:LINE,line_no:1,item_id:ITEM,item_label:'Wheat flour',uom_id:KG,unit:'kg',qty:'10',received:'0',on_hold:'0',refused:'0'}]}
      : {rows:[order(shop[scope])],next_after:null},
    sales_counter:({site_id},scope)=>shop[scope]?.site!==site_id?no(403,'forbidden'):{...till(site_id),settings:{revision:1,max_discount_percent:'0',walk_in_unpaid_stops_next_sale:true,cash_only_into_own_drawer:true},walk_in:{id:ACC,label:'Walk-in'},
      price_list:{id:LINE,currency:'BDT',lines:[{item_id:ITEM,uom_id:KG,item_label:'Synthetic cake',unit:'pcs',unit_price:'12',on_sale:true}]},customers:[],customers_more:1,unpaid:[],unpaid_count:0,advances:[],give_back:[],give_back_count:0,advance_missing:[]},
    cash_drawers:({site_id},scope)=>shop[scope]?.site!==site_id?no(403,'forbidden'):till(site_id),
    account_roles:({entity_id},scope)=>place[scope]!==entity_id?no(403,'forbidden'):{as_of:at,businesses:[],requests:[],accounts:[{account_id:entity_id===E?ACC:ACC2,account_code:entity_id===E?'1111':'2222',account_kind:'ASSET',currency:null},
      {account_id:LINE,account_code:entity_id===E?'1112':'2223',account_kind:'EXPENSE',currency:null}],rows:Object.entries(given[entity_id]).map(([role_key,account_id])=>({role_key,business_id:null,account_id,account_code:'x',revision:1,next:null}))},
    set_account_role:({entity_id,role_key,account_id},scope)=>place[scope]!==entity_id?no(403,'forbidden'):(given[entity_id][role_key]=account_id,ok())};
  const reads=['hierarchy','status','my_authority','grant_places','purchase_orders','account_roles','items','units','parties','sales_counter','cash_drawers'], commands={commit_order:'CommitOrder',b04_manage_cash_shift:'ManageCashShift',open_cash_sheet:'OpenEvidenceIntent',register_cash_sheet:'RegisterCashCountEvidence',b04_record_receipt_evidence:'RecordReceiptEvidence',open_delivery_note:'OpenEvidenceIntent',register_delivery_note:'RegisterDeliveryNote',set_account_role:'SetAccountRole'};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile('BN');
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input,scope_id})=>{
    if (op==='catalog') return {status:200,body:{ops:{...Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',outcome:'SUPPORTED',action}]))},
      screens:{...Object.fromEntries(['sales_counter','cash_drawers','b04_tenders'].map(x=>[x,{ops:Object.keys(commands).slice(0,4),authority:Object.values(commands).slice(0,4)}])),b04_purchase:{ops:Object.keys(commands).slice(4,7),authority:Object.values(commands).slice(4,7)},account_roles:{ops:['set_account_role'],authority:['SetAccountRole']}},explore:{ops:{}}}};
    (commands[op]?sent:asked).push({op,input,scope_id});
    const answer=answers[op]?.(input??{},scope_id) ?? {rows:[]};
    return structuredClone(answer.status ? answer : {status:200,body:answer});
  }});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce')
    page.set_default_timeout(10000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate(SCRIPT)
    ids=page.evaluate('ids')
    desk=page.locator('.ap-desk')
    tap=lambda key:page.get_by_role('button',name=w(key),exact=True).click()
    def go(path,op):
        page.evaluate('x=>{ location.hash=x; }',path)
        page.locator('#app a[href*="/f/'+op+'"]').first.click()
        expect(desk).to_be_visible()
    # ------------------------------------------------ two shops of one business
    go('#/b/'+ids['B']+'/buying/B18','b04_record_receipt_evidence')
    for site,mine,other in (('S','PO-ONE','PO-TWO'),('S2','PO-TWO','PO-ONE'),('S','PO-ONE','PO-TWO'),('S2','PO-TWO','PO-ONE')):
        page.locator('#site').select_option(ids[site])
        expect(desk).to_contain_text(mine)
        expect(desk).not_to_contain_text(other)
        expect(page.locator('#site')).to_have_value(ids[site])
    if os.getenv('APP_SHOTS'):
        for width in (390,1280):
            page.set_viewport_size(dict(width=width,height=844))
            page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'right-shop-{width}.png'),full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
    # An order of the one shop is open. The other shop is chosen: its own orders are shown, never the open one.
    page.locator('.ap-order').click()
    expect(desk).to_contain_text('Wheat flour')
    page.locator('#site').select_option(ids['S'])
    expect(desk).to_contain_text('PO-ONE')
    expect(desk).not_to_contain_text('Wheat flour')
    reads=[x for x in page.evaluate('asked') if x['op']=='purchase_orders']
    assert all(x['input'].get('po_id') in (None,ids['PO'] if x['scope_id']==ids['SS'] else ids['PO2']) for x in reads),reads
    # ------------------------------------------------ the counter and the drawer of two shops
    for path,op,read in (('/sales/S12','commit_order','sales_counter'),('/money/S13','b04_manage_cash_shift','cash_drawers')):
        page.evaluate('x=>{ location.hash=x; }','#/b/'+ids['B']+path+'/f/'+op)      # as the home of the business opens it
        expect(page.locator('#site')).to_be_visible()
        for site,scope in (('S','SS'),('S2','SS2'),('S','SS')):
            page.evaluate('asked.length=0')
            page.locator('#site').select_option(ids[site])
            page.wait_for_function('op=>asked.some(x=>x.op===op)',arg=read)
            expect(page.locator('#site')).to_have_value(ids[site])
            if op=='commit_order' and site=='S2':                    # a name looked for in the one shop is not looked for in the next
                page.locator('#who').fill('Rahima')
                tap('ap.screen.O28')
                page.wait_for_function('op=>asked.filter(x=>x.op===op).length===2',arg=read)
            got=[(x['scope_id'],x['input']['site_id'],x['input'].get('find')) for x in page.evaluate('asked') if x['op']==read]
            assert got==[(ids[scope],ids[site],None)]+([(ids[scope],ids[site],'Rahima')] if len(got)==2 else []),(op,site,got)
    # ------------------------------------------------ two companies of one workspace
    go('#/o/money/O23','account_roles')
    page.locator('#entity').select_option(ids['E2'])
    expect(page.locator('#entity')).to_have_value(ids['E2'])
    for role in ('INVENTORY','STOCK_WASTE'):
        page.locator('.ap-report-row',has_text=w('ap.role.'+role)).get_by_role('button').click()
        tap('ap.back')                                              # looked at and left: the company stays
        tap_again=page.get_by_role('button',name=w('ap.retry'),exact=True)
        expect(tap_again).to_have_count(0)
        page.locator('.ap-report-row',has_text=w('ap.role.'+role)).get_by_role('button').click()
        page.locator('#account').select_option(ids['ACC2'] if role=='INVENTORY' else ids['LINE'])
        tap('ap.desk.save')
        expect(page.locator('.ap-report-row',has_text=w('ap.role.'+role))).not_to_contain_text(w('ap.desk.roleNone'))
        expect(page.locator('#entity')).to_have_value(ids['E2'])
    sent=page.evaluate('sent')
    assert [(x['scope_id'],x['input']['entity_id'],x['input']['role_key']) for x in sent]==[(ids['ES2'],ids['E2'],r) for r in ('INVENTORY','STOCK_WASTE')],sent
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',timeout:300000});
});
