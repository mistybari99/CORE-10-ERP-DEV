// Controlled service, real open-bill screens. Signed route coverage runs separately.
import test from 'node:test';
import {execFileSync} from 'node:child_process';

async function openBill(lang) {
  const {mountApp}=await import('/app-main.js');
  const pack=await import('/app-text.js');
  const unpack=text=>new Response(new Blob([Uint8Array.from(atob(text),c=>c.charCodeAt(0))])
    .stream().pipeThrough(new DecompressionStream('gzip'))).json();
  const id=()=>crypto.randomUUID();
  const [tenant,entity,business,shopScope,site,place,customer,order,a,b]=Array.from({length:10},id);
  const at='2026-12-24T10:00:00Z',currency='BDT';
  const bill={order_id:order,order_code:'BK-1',open_item_id:id(),customer_id:customer,customer_label:'Demo buyer',
    named:true,sold_at:at,on_credit:true,cash_shift_id:a,currency,net:'24',owed:'24'};
  const drawers=[b,a].map(cash_shift_id=>({cash_shift_id,mine:cash_shift_id===b,state:'OPEN',opened_at:at,currency}));
  const sim=window.sim={bill,drawers,base:structuredClone(drawers),place,site,sent:[],effects:[],balances:[]};
  const commands={b04_record_cash_tender:'RecordCashTender'};
  const reads={
    hierarchy:()=>({rows:[{kind:'ENTITY',id:entity,label:'Demo',currency,state:'ACTIVE'},
      {kind:'BUSINESS',id:business,parent_id:entity,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:site,parent_id:business,label:'Shop',state:'ACTIVE'}]}),
    status:()=>({rows:[{tenant_id:tenant,scope_id:tenant,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',
      synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    my_authority:input=>({rows:input.actions.map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_id:shopScope,scope_kind:'BUSINESS',label:'Bakery',entity_id:entity,business_id:business},
      {kind:'PLACE',scope_id:sim.place,scope_kind:'SITE',label:'Shop',entity_id:entity,business_id:business,site_id:site}]}),
    customer_dues:input=>({as_of:at,snapshot:'f'.repeat(64),page:0,next_page:null,complete:true,business_id:business,site_id:null,
      rows:[{id:order,business_id:business,site_id:site,site_label:'Shop',order_code:'BK-1',customer_id:customer,
        customer_label:'Demo buyer',sold_at:at,on_credit:true,currency,gross:'24',discount:'0',net:'24',
        paid:'0',owed:'24',returned:'0',state:'UNPAID'}]}),
    sales_counter:()=>{
      const unpaid=bill.owed==='0'||sim.missing?[]:[structuredClone(bill)];
      sim.balances.push(bill.owed);
      return {as_of:at,complete:true,business_id:business,site_id:sim.site,site_label:'Shop',missing:[],
        settings:{cash_only_into_own_drawer:!!sim.own,customer_advance_allowed:true},
        drawers:structuredClone(sim.drawers),unpaid_count:unpaid.length,unpaid,advance_missing:[],
        advances:[],advances_count:0,customers:[],give_back:[],give_back_count:0};
    }
  };
  const receipts=new Map();
  const ops=Object.fromEntries([...Object.keys(reads),...Object.keys(commands)].map(op=>[op,
    {kind:commands[op]?'command':'read',action:commands[op],outcome:'SUPPORTED'}]));
  const screen={ops:Object.keys(commands),authority:Object.values(commands)};
  async function post(op,{input,scope_id,idempotency_key}) {
    if (op==='catalog') return {status:200,body:{ops,screens:{sales_counter:screen,b04_tenders:screen},explore:{ops:{}}}};
    if (op==='sales_counter') {
      if (sim.denied || scope_id!==sim.place || input.site_id!==site || input.business_id!==business)
        return {status:403,body:{code:'not_authorized'}};
    }
    if (reads[op]) return {status:200,body:reads[op](input)};
    sim.sent.push({op,input,scope_id,key:idempotency_key});
    if (op!=='b04_record_cash_tender' || !idempotency_key) throw Error('unexpected command');
    if (sim.refuse) return {status:403,body:{code:'not_authorized'}};
    const replay=receipts.has(idempotency_key);
    if (!replay) {
      sim.effects.push(input);
      bill.owed=String(Number(bill.owed)-Number(input.amount)+Number(input.advance_amount??0));
      receipts.set(idempotency_key,{command_receipt_id:id()});
    }
    if (sim.drop) { sim.drop=false; throw Error('reply lost'); }
    return {status:200,body:{status:replay?'REPLAYED':'COMMITTED',receipt:receipts.get(idempotency_key)}};
  }
  const front=window.front=mountApp(document.querySelector('#app'),{staticAssets:async()=>[await unpack(pack.default),await unpack(pack.layout)]});
  await front.setProfile(lang);
  await front.connect({workspaces:[{tenant_id:tenant,scope_id:tenant,scope_kind:'TENANT',name:'Demo'}],post});
  const base='#/b/'+business;
  return {list:base+'/s/'+site+'/money/S12/f/b04_record_cash_tender',dues:base+'/sales/B37',a,b,order,place,site,customer};
}

test('Open bills require a current eligible drawer through selection, Take and retained change',()=>{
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

source=sys.stdin.read()
words=json.loads(Path('web/app-locales.json').read_text())['messages']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    errors=[]
    def click(e):
        if width==390:e.tap()
        else:e.press('Enter')
    def button(key):
        return p.locator('.ap-desk').get_by_role('button',name=words[key][lang],exact=True)
    def go(route):
        p.evaluate('h=>location.hash=h',route)
    def leave():
        go('#/o')
        p.locator('.ap-desk').wait_for(state='detached')
    def enter(link):
        go(ids['dues' if link else 'list'])
        if link: click(p.locator('a[href*="b04_record_cash_tender/"]').first)
        else:
            p.wait_for_selector('.ap-desk .ap-order,#amount')
            if not p.locator('#amount').count(): click(row)
        till.wait_for()
    def silent():
        assert p.evaluate('[sim.sent.length,sim.effects.length]')==[0,0]
    def blank():
        assert till.input_value()==''
        silent()
    def choose():
        till.select_option(value=ids['a'])
        assert till.input_value()==ids['a']
    def start():
        p=browser.new_page(has_touch=True,viewport=dict(width=width,height=844))
        p.set_default_timeout(4200)
        p.on('pageerror',lambda err:errors.append(str(err)))
        p.route('**/*',serve)
        p.goto('https://screen.invalid/#/o')
        p.evaluate("document.documentElement.dataset.theme='light'")
        return p,p.evaluate(source,lang)
    for width,lang in [(390,'BN'),(1280,'EN')]:
        p,ids=start()
        row=p.locator('.ap-desk .ap-order')
        till=p.locator('#till')
        take=button('ap.sale.take')
        for link in (False,True):
            p.evaluate('sim.drawers=structuredClone(sim.base)')
            enter(link)
            blank()
            choose()
            leave()
            p.evaluate('sim.drawers.reverse()')
            enter(link)
            assert till.input_value()==ids['a']
            leave()
            p.evaluate('sim.drawers=sim.base.slice(0,1)')
            enter(link)
            blank()
            click(take)
            blank()
            assert p.locator('label[for=till]').inner_text()==words['ap.sale.drawer'][lang]
            till.focus()
            assert till.evaluate('e=>e===document.activeElement')
            for el in (till,take,p.locator('#amount')):
                box=el.bounding_box()
                assert min(box['height'],box['width'])>=44 and box['x']>=0 and box['x']+box['width']<=width
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            leave()
        p.evaluate('sim.drawers=structuredClone(sim.base)')
        enter(False)
        choose()
        p.fill('#amount','25')
        click(take)
        click(button('ap.back'))
        silent()
        click(take)
        button('ap.sale.keepYes').wait_for()
        p.evaluate('sim.drawers.shift();sim.drawers[0].state="HELD"')
        click(button('ap.sale.keepYes'))
        p.locator('#amount').wait_for(state='detached')
        silent()
        leave()
        p.evaluate('sim.drawers=structuredClone(sim.base)')
        enter(False)
        blank()
        choose()
        p.fill('#amount','10')
        click(take)
        row.wait_for()
        assert ('১৪' if lang=='BN' else '14') in row.inner_text()
        click(row)
        assert p.input_value('#amount')==('১৪' if lang=='BN' else '14')
        choose()
        click(take)
        p.get_by_text(words['ap.sale.noBill'][lang],exact=False).first.wait_for()
        orders=p.evaluate('sim.sent')
        assert len(orders)==2 and orders[0]['key'] and orders[0]['key']!=orders[1]['key']
        for sent,amount in zip(orders,['10','14']):
            assert sent['scope_id']==ids['place'] and sent['op']=='b04_record_cash_tender'
            assert sent['input']==dict(cash_shift_id=ids['a'],order_id=ids['order'],amount=amount,currency='BDT')
        assert p.evaluate('[sim.effects.length,sim.bill.owed,sim.balances.slice(-3)]')==[2,'0',['14','14','0']]
        p.close()

    # Change the authorized read after opening the form, before Take.
    p,ids=start()
    till=p.locator('#till')
    row=p.locator('.ap-desk .ap-order')
    take=button('ap.sale.take')
    for change in ['sim.drawers.pop()', 'sim.drawers[1].state="CLOSED"', 'sim.own=true',
                   'sim.drawers.push(sim.drawers[1])','sim.drawers[0].mine=false',
                   'sim.drawers[1].currency="USD"','sim.place=crypto.randomUUID()',
                   'sim.bill.owed="18"','sim.bill.customer_id=crypto.randomUUID()',
                   'sim.bill.currency="USD"','sim.missing=true','sim.denied=true','sim.site=crypto.randomUUID()']:
        p.evaluate("""v=>{
            Object.assign(sim,{drawers:structuredClone(sim.base),place:v.place,site:v.site,own:false,missing:false,denied:false})
            Object.assign(sim.bill,{customer_id:v.customer,currency:'BDT',owed:'24'})
        }""",ids)
        enter(False)
        choose()
        p.fill('#amount','25' if change=='sim.own=true' else '10')
        p.evaluate(change)
        click(take)
        p.wait_for_selector('#till,.ap-desk [role=alert] p,.ap-desk .ap-lead')
        if till.count():blank()
        silent()
        leave()
    p.close()

    # The drawer and bill must still match at confirmation. A server refusal has no effect.
    p,ids=start()
    till=p.locator('#till')
    enter(True)
    choose()
    p.fill('#amount','25')
    click(button('ap.sale.take'))
    button('ap.sale.keepYes').wait_for()
    p.evaluate("sim.bill.owed='19'")
    click(button('ap.sale.keepYes'))
    blank()
    assert p.input_value('#amount')=='19'
    choose()
    p.evaluate('sim.refuse=true')
    click(button('ap.sale.take'))
    notice=p.locator('.ap-desk [role=alert] > p.ap-note')
    notice.wait_for()
    assert words['ap.denied'][lang] in notice.inner_text()
    assert p.evaluate('[sim.sent.length,sim.effects.length,sim.bill.owed]')==[1,0,'19']
    p.close()

    # A lost response cannot silently collect twice or be redirected to B.
    p,ids=start()
    till=p.locator('#till')
    row=p.locator('.ap-desk .ap-order')
    enter(True)
    choose()
    p.evaluate('sim.drop=true')
    click(button('ap.sale.take'))
    retry=button('ap.sale.sendAgain')
    retry.wait_for()
    assert p.evaluate('[sim.sent.length,sim.effects.length]')==[1,1]
    p.evaluate('sim.drawers.pop()')
    click(retry)
    p.get_by_text(words['ap.sale.noBill'][lang],exact=False).first.wait_for()
    first,second=p.evaluate('sim.sent')
    assert first==second and first['key'] and first['input']['cash_shift_id']==ids['a']
    assert p.evaluate('[sim.effects.length,sim.balances.at(-1)]')==[1,'0']
    assert not errors,errors
    browser.close()
`],{input:openBill.toString(),stdio:['pipe','ignore','inherit']});
});
