// S12: real counter handlers, controlled reads and command receipts. Signed effects live in app-sales.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

async function counter() {
  const {mountApp}=await import('/app-main.js');
  const pack=await import('/app-text.js');
  const unpack=text=>new Response(new Blob([Uint8Array.from(atob(text),c=>c.charCodeAt(0))])
    .stream().pipeThrough(new DecompressionStream('gzip'))).json();
  const id=()=>crypto.randomUUID();
  const [tenant,entity,business,site,place,walk,pcs,kg,cake,bun,list,till,order]=Array.from({length:13},id);
  const at='2026-12-24T10:00:00Z', currency='BDT', sent=window.sent=[];
  const lines=[[cake,'Cake',pcs,'pcs','10.5'],[bun,'Bun',pcs,'pcs','3'],[cake,'Cake',kg,'kg','8']]
    .map(([item_id,item_label,uom_id,unit,unit_price])=>({item_id,item_label,uom_id,unit,unit_price,on_sale:true}));
  const drawers=[till,id()].map(cash_shift_id=>({cash_shift_id,mine:cash_shift_id===till,state:'OPEN',opened_at:at,currency}));
  const commands={commit_order:'CommitOrder',b04_record_cash_tender:'RecordCashTender'};
  let unpaid=[];
  const reads={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:entity,label:'Demo',currency,state:'ACTIVE'},
      {kind:'BUSINESS',id:business,parent_id:entity,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:site,parent_id:business,label:'Shop',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:tenant,scope_id:tenant,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',
      synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:input.actions.map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:place,scope_kind:'SITE',label:'Shop',entity_id:entity,business_id:business,site_id:site}]}),
    sales_counter:()=>({as_of:at,complete:true,business_id:business,site_id:site,site_label:'Shop',missing:[],
      settings:{walk_in_customer_id:walk,max_discount_percent:'10',cash_only_into_own_drawer:false,walk_in_unpaid_stops_next_sale:true},
      walk_in:{id:walk,label:'Walk in'},customers:[],customers_more:false,sells_from:site,
      price_list:{id:list,effective_from:at,currency,lines},drawers,unpaid_count:unpaid.length,unpaid,
      advance_missing:[],advances_count:0,advances:[],give_back_count:0,give_back:[]})
  };
  const ops=Object.fromEntries([...Object.keys(reads),...Object.keys(commands)].map(op=>[op,
    {kind:commands[op]?'command':'read',action:commands[op],outcome:'SUPPORTED'}]));
  const screen={ops:Object.keys(commands),authority:Object.values(commands)};
  async function post(op,{input,scope_id,idempotency_key}) {
    if (op==='catalog') return {status:200,body:{ops,screens:{sales_counter:screen,b04_tenders:screen},explore:{ops:{}}}};
    if (reads[op]) return {status:200,body:reads[op](input)};
    sent.push({op,input,scope_id,key:idempotency_key});
    if (!commands[op]) throw Error(op);
    const receipt={command_receipt_id:id()};
    if (op==='commit_order') {
      Object.assign(receipt,{order_id:order,order_code:'BK-1',net_amount:'23.7'});
      unpaid=[{order_id:order,order_code:'BK-1',open_item_id:id(),customer_id:walk,customer_label:'Walk in',
        named:false,sold_at:at,on_credit:false,cash_shift_id:till,currency,net:'23.7',owed:'23.7'}];
    } else unpaid=[];
    return {status:200,body:{status:'COMMITTED',receipt}};
  }
  const front=window.front=mountApp(document.querySelector('#app'),{staticAssets:async()=>[await unpack(pack.default),await unpack(pack.layout)]});
  await front.setProfile('BN');
  await front.connect({workspaces:[{tenant_id:tenant,scope_id:tenant,scope_kind:'TENANT',name:'Demo'}],post});
  location.hash='#/b/'+business+'/s/'+site+'/sales/S12/f/commit_order';
  return {place,till,order,walk,list,cake,bun,pcs};
}

test('S12 steps and repeated goods protect unfinished quantities until deliberate correction',()=>{
  execFileSync('python3',['-B','-c',String.raw`
import json,os,sys
from pathlib import Path
from playwright.sync_api import sync_playwright

def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')):
        return route.fulfill(path='web/'+name)
    route.abort()

rules=json.loads(Path('web/app-locales.json').read_text())['messages']['ap.qtyRule']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    p=browser.new_page(has_touch=True)
    errors=[]
    p.on('pageerror',lambda err:errors.append(str(err)))
    p.route('**/*',serve)
    p.goto('https://screen.invalid/#/o')
    ids=p.evaluate(sys.stdin.read())
    goods=p.locator('.ap-goods button')
    goods.first.click()
    goods.nth(1).click()
    p.select_option('#till',value=ids['till'])
    p.fill('#line-1-price','2.7')
    qty=p.locator('#line-0-qty')
    minus,plus=[p.locator('.ap-step button').nth(i) for i in range(2)]
    def basket():
        return p.evaluate("""()=>[...document.querySelectorAll('.ap-buy-line input,#till')].map(x=>x.value)""")
    def refused(value,control):
        qty.fill(value)
        old=basket()
        assert len(old)==5 and old[-1]==ids['till'] and old[3] in ('2.7','২.৭')
        if width==1280: control.press('Enter')
        else: control.tap()
        assert basket()==old,(lang,theme,width,value)
        assert p.evaluate('document.activeElement.id')=='line-0-qty'
        assert qty.get_attribute('aria-describedby')=='line-0-rule'
        assert p.inner_text('#line-0-rule')==rules[lang]
        assert p.evaluate('sent.length')==0

    for lang in ('BN','ENG_BNG','EN'):
        p.evaluate('l=>front.setProfile(l)',lang)
        qty.wait_for()
        for theme in ('system','dark','light'):
            p.evaluate('t=>document.documentElement.dataset.theme=t',theme)
            for width in (320,360,390,411,1280):
                p.set_viewport_size(dict(width=width,height=844))
                for control in (minus,plus,goods.first):
                    refused('2.',control)
                assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(lang,theme,width)
                for control in (minus,plus,qty,goods.first):
                    box=control.bounding_box()
                    assert min(box['width'],box['height'])>=44,(lang,theme,width,box)

    for value in ('','0','০','01','-1','2.0','১.','1.0000000000001','1'+'0'*26):
        for control in (minus,plus,goods.first): refused(value,control)
    p.click('.ap-till .ap-buy-send')
    assert p.evaluate('sent.length')==0
    for control in (plus,goods.first): refused('9'*26,control)
    qty.fill('0.000000000001')
    assert not qty.get_attribute('aria-describedby')
    plus.click()
    assert qty.input_value()=='1.000000000001'
    qty.fill('২.৫')
    goods.first.click()
    assert qty.input_value()=='3.5'
    minus.click()
    assert qty.input_value()=='2.5'
    goods.nth(2).click()
    goods.nth(2).click()
    assert basket()==['2.5','','1','2.7','2','',ids['till']]
    p.fill('#line-2-qty','2.')  # explicit removal is still available on a partial draft
    p.locator('.ap-buy-line').nth(2).locator('button').last.click()
    goods.nth(2).click()
    p.locator('.ap-step').nth(2).locator('button').first.click()
    assert basket()==['2.5','','1','2.7',ids['till']]
    qty.fill('২')
    assert '23.7' in p.inner_text('.ap-till .ap-desk-total')
    assert p.evaluate('sent.length')==0
    p.click('.ap-till .ap-buy-send')
    assert p.input_value('#amount')=='23.7'
    assert p.evaluate('sent.length')==1
    p.click('.ap-buy-send')
    goods.first.wait_for()
    order,payment=p.evaluate('sent')
    assert order['op']=='commit_order' and payment['op']=='b04_record_cash_tender'
    assert order['scope_id']==payment['scope_id']==ids['place']
    assert order['key'] and payment['key'] and order['key']!=payment['key']
    assert order['input']==dict(customer_id=ids['walk'],price_version_id=ids['list'],cash_shift_id=ids['till'],
        currency='BDT',channel='COUNTER',delivery_method='HAND_OVER',order_lines=[
          dict(line_key='1',item_id=ids['cake'],uom_id=ids['pcs'],qty='2'),
          dict(line_key='2',item_id=ids['bun'],uom_id=ids['pcs'],qty='1',requested_price='2.7')])
    assert payment['input']==dict(cash_shift_id=ids['till'],order_id=ids['order'],amount='23.7',currency='BDT')
    assert not errors,errors
    browser.close()
`],{input:counter.toString(),stdio:['pipe','ignore','inherit']});
});
