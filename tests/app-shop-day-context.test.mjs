import test from 'node:test';
import {execFileSync} from 'node:child_process';

// Controlled reads only. The real S13 and B43 views share a business with two distinct site scopes.
async function mountDay(lang) {
  const {mountApp}=await import('/app-main.js');
  const pack=await import('/app-text.js');
  const unpack=text=>new Response(new Blob([Uint8Array.from(atob(text),c=>c.charCodeAt(0))])
    .stream().pipeThrough(new DecompressionStream('gzip'))).json();
  const id=()=>crypto.randomUUID();
  const [tenant,entity,business,place,north,south,scopeN,scopeS,sku,shift,keeper]=Array.from({length:11},id);
  const shops=[{id:north,name:'North',scope:scopeN},{id:south,name:'South',scope:scopeS}];
  const today='2026-12-24', prior='2026-12-23', currency='BDT', at='2026-12-24T09:00:00Z';
  const log=window.dayLog={reads:[],commands:[],checks:[],status:200,transfer:200};
  function report(shop,day=today) {
    const over=day<today,empty=day<prior, southShop=shop.id===south;
    const net=southShop ? (over? '410':'310') : (over? '210':'110');
    const received=String(Number(net)-10), cash=String(Number(received)-5);
    const opened_at=day+'T02:00:00Z', counted_at=over ? day+'T10:00:00Z' : null;
    return {as_of:at,business_id:business,site_id:shop.id,site_label:shop.name,day,today,over,currency,
      complete:!southShop,state:empty?'NO_DRAWER':over?'SETTLED':'OPEN',
      drawers:empty?[]:[{cash_shift_id:shift,custodian_id:keeper,mine:true,opened_at,counted_at,currency,
        state:over?'CLOSED':'OPEN',...(over?{opening:'40',tenders_in:received,tenders_out:'5',handovers_in:'0',
          handovers_out:'0',expected:String(Number(cash)+40),counted:String(Number(cash)+37),
          difference:'-3',difference_posted:true,opening_difference:null}:{})}],
      sales:empty?[]:[{currency,orders:2,net,discount:'2',received,owed:'10',back_net:'7',given_back:'5',
        back_cost:'4',back_waste:'0',advance_in:'0',advance_back:'0',from_advance:'0'}],
      cash:empty?[]:[{kind:'CUSTOMERS_IN',amount:received,currency,count:1},{kind:'CUSTOMERS_BACK',amount:'-5',currency,count:1}],
      cash_net:empty?'0':cash,cash_agrees:!southShop,
      stock:empty?[]:[{item_id:sku,item_label:shop.name+' cake',unit:'pcs',began:'18',
        moves:[{kind:'SOLD',qty:'-3'},{kind:'RETURNED',qty:'1'}],left:'16'}],
      open:empty?[]:[...(over?[]:[{kind:'DRAWER_RUNNING',count:1,earlier:0}]),
        {kind:'SALE_UNPAID',count:1,earlier:0,amount:'10'},{kind:'MONEY_TO_GIVE_BACK',count:1,earlier:0,amount:'2'},
        {kind:'GOODS_TO_TAKE_IN',count:1,earlier:0}]};
  }
  const reads={
    status:()=>({rows:[{tenant_id:tenant,scope_id:tenant,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',
      synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}),
    hierarchy:()=>({rows:[{kind:'ENTITY',id:entity,label:'Demo',currency,state:'ACTIVE'},
      {kind:'BUSINESS',id:business,parent_id:entity,label:'Bakery',state:'ACTIVE',subkind:'T01'},
      ...shops.map(s=>({kind:'SITE',id:s.id,parent_id:business,label:s.name,state:'ACTIVE'}))]}),
    my_authority:input=>({rows:(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}),
    grant_places:()=>({rows:[{kind:'PLACE',scope_kind:'BUSINESS',scope_id:place,label:'Bakery',entity_id:entity,business_id:business},
      ...shops.map(s=>({kind:'PLACE',scope_kind:'SITE',scope_id:s.scope,label:s.name,entity_id:entity,business_id:business,site_id:s.id}))]}),
    sales_counter:()=>({rows:[]}),cash_drawers:()=>({rows:[]}),stock_transfers:()=>({rows:[]}),shop_day:()=>({})
  };
  const commands={commit_order:'CommitOrder',b04_record_cash_tender:'RecordCashTender',b04_manage_cash_shift:'ManageCashShift'};
  const ops=Object.fromEntries([...Object.keys(reads),...Object.keys(commands)].map(op=>[op,
    {kind:commands[op]?'command':'read',action:commands[op],outcome:'SUPPORTED'}]));
  const screens=Object.fromEntries(['sales_counter','cash_drawers','shop_day','b04_tenders'].map(k=>
    [k,{ops:Object.keys(commands),authority:Object.values(commands)}]));
  async function post(op,{input,scope_id}) {
    if (op==='catalog') return {status:200,body:{ops,screens,explore:{ops:{}}}};
    if (!reads[op]) { log.commands.push(op); throw Error(op); }
    if (op==='shop_day') {
      log.reads.push({input,scope_id});
      if (log.delay) await new Promise(resolve=>{ log.resume=resolve; });
      if (log.status!==200) return {status:log.status,body:{code:log.status===403?'not_authorized':'unavailable'}};
      return {status:200,body:report(shops.find(s=>s.id===input.site_id),input.day)};
    }
    if (op==='stock_transfers') {
      log.checks.push(scope_id);
      if (log.transfer!==200) return {status:log.transfer,body:{code:log.transfer===403?'not_authorized':'unavailable'}};
    }
    return {status:200,body:reads[op](input)};
  }
  const app=window.front=mountApp(document.querySelector('#app'),{staticAssets:async()=>[await unpack(pack.default),await unpack(pack.layout)]});
  await app.setProfile(lang);
  await app.connect({workspaces:[{tenant_id:tenant,scope_id:tenant,scope_kind:'TENANT',name:'Demo'}],post});
  return {business,north,south,scopeN,scopeS,today,prior};
}

test('S13 and B43 keep totals and follow-up links bound to the applied shop and day',()=>{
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
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    errors=[]
    def open_day(lang,width):
        p=browser.new_page(has_touch=True,viewport=dict(width=width,height=844))
        p.set_default_timeout(4200)
        p.on('pageerror',lambda err:errors.append(str(err)))
        p.route('**/*',serve)
        p.goto('https://screen.invalid/#/o')
        ids=p.evaluate(source,lang)
        return p,ids

    app=json.loads(Path('web/app-locales.json').read_text())['messages']
    workspace=json.loads(Path('web/workspace-locales.json').read_text())['messages']
    def word(k):
        return (app if k in app else workspace)[k][lang]
    def digits(n):
        return str(n).translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯')) if lang=='BN' else str(n)
    def read_count():
        return p.evaluate('dayLog.reads.length')
    def check(shop,date,net,explicit=False,transfer=True):
        day.wait_for()
        past=date!=today
        scope=ids['scopeN' if shop=='north' else 'scopeS']
        request=dict(business_id=ids['business'],site_id=ids[shop])
        if explicit: request['day']=date
        assert p.evaluate('dayLog.reads.at(-1)')==dict(input=request,scope_id=scope)
        assert day.input_value()==date and day.get_attribute('max')==today
        if p.locator('#site').count(): assert p.input_value('#site')==ids[shop]
        text=desk.inner_text()
        assert not p.evaluate('dayLog.commands')
        if net is None:
            assert word('ap.close.state.NO_DRAWER') in text and word('ap.close.noSales') in text
            assert word('ap.close.noCash') in text and not links.count()
            return
        assert word('ap.close.state.'+('SETTLED' if past else 'OPEN')) in text
        assert (word('ap.close.soFar') in text)==(not past)
        assert (word('ap.close.cut') in text)==(shop=='south')
        assert (word('ap.close.disagree') in text)==(shop=='south')
        assert shop.title()+' cake' in text
        assert ('North cake' if shop=='south' else 'South cake') not in text
        for key,n in [('move.SOLD','−3'),('move.RETURNED','1'),('leftThen' if past else 'left','16')]:
            assert word('ap.close.'+key)+' '+digits(n) in text
        facts=desk.locator('dt').evaluate_all('els=>els.map(e=>[e.innerText,e.nextElementSibling.innerText])')
        expected=[('ap.desk.total',net),('ap.sale.received',net-10),('ap.sale.takenBack',7),
                  ('ap.sale.did.GIVEN',5),('ap.close.cash.CUSTOMERS_IN',net-10),
                  ('ap.close.cash.CUSTOMERS_BACK',-5),('ap.close.net',net-15)]
        if past:
            expected.extend([('ap.sale.expected',net+25),('ap.sale.counted',net+22),('ap.sale.difference',-3)])
            assert word('ap.close.posted') in text
        else:
            assert word('ap.close.running') in text
            assert all(label!=word('ap.sale.expected') for label,_ in facts)
        for key,n in expected:
            amount=('−' if n<0 else '')+'৳'+digits(abs(n))
            assert [word(key),amount] in facts,(lang,key,amount,facts)
        waits=desk.locator('li.ap-report-row').all_inner_texts()
        for kind,amount in [('SALE_UNPAID',10),('MONEY_TO_GIVE_BACK',2),('GOODS_TO_TAKE_IN',None)]:
            label=word('ap.close.wait.'+kind).replace('{n}',digits(1))
            assert any(label in row and (amount is None or '৳'+digits(amount) in row) for row in waits)
        paths=['money/S12/f/b04_record_cash_tender','sales/S12/f/commit_order']
        if not past: paths.insert(0,'money/S13/f/b04_manage_cash_shift')
        if transfer: paths.append('stock/S08/f/stock_transfers')
        assert p.evaluate('dayLog.checks.at(-1)')==scope
        assert links.evaluate_all("els=>els.map(e=>e.getAttribute('href'))")==[base+'/s/'+ids[shop]+'/'+path for path in paths]

    def invalid(value):
        snapshot="e=>[dayLog.reads.length,e.innerText,e.querySelector('#day').value,[...e.querySelectorAll('a')].map(a=>a.href)]"
        before=desk.evaluate(snapshot)
        day.focus()
        day.fill(value)
        assert desk.evaluate(snapshot)==before
        assert day.evaluate('e=>e===document.activeElement')
        assert not p.evaluate('dayLog.commands')

    def hidden():
        assert not desk.locator('#day,.ap-card,.ap-sums,a').count()
        assert 'cake' not in desk.inner_text()
        assert not p.evaluate('dayLog.commands')

    def layout(with_site):
        for theme in ('light','dark','system'):
            p.evaluate('t=>document.documentElement.dataset.theme=t',theme)
            for width in (320,360,390,411,1280):
                p.set_viewport_size(dict(width=width,height=844))
                invalid('')
                invalid('2026-12-25')
                n=read_count()
                if width==1280: again.press('Enter')
                else: again.tap()
                check('north',today,110)
                assert read_count()==n+1
                boxes=desk.locator('#day,#site,.ap-again,a').evaluate_all(
                    'els=>els.map(e=>{const r=e.getBoundingClientRect();return [r.left,r.right,r.width,r.height]})')
                assert len(boxes)==(7 if with_site else 6) and all(l>=0 and r<=width and min(w,h)>=44 for l,r,w,h in boxes),(lang,theme,width,boxes)

    for lang in ('EN','BN','ENG_BNG'):
        p,ids=open_day(lang,390)
        base='#/b/'+ids['business']
        today,prior=ids['today'],ids['prior']
        desk=p.locator('.ap-desk')
        day=desk.locator('#day')
        links=desk.locator('a')
        again=desk.locator('.ap-again')
        p.evaluate("path=>location.hash=path",base+'/s/'+ids['north']+'/money/S13/f/shop_day')
        check('north',today,110)
        layout(with_site=False)
        day.fill('2026-12-22')
        check('north','2026-12-22',None,True)
        day.fill(prior)
        check('north',prior,210,True)
        invalid('2026-12-25')
        again.tap()
        check('north',prior,210,True)

        p.evaluate("path=>location.hash=path",base+'/money/B43/f/shop_day')
        p.select_option('#site',value=ids['north'])
        check('north',today,110)
        day.fill(prior)
        check('north',prior,210,True)
        invalid('')
        invalid('2026-12-25')
        # Hold the second shop's reply until the earlier figures and destinations are gone.
        p.evaluate('dayLog.delay=true')
        p.select_option('#site',value=ids['south'])
        p.wait_for_function("typeof dayLog.resume==='function'")
        hidden()
        p.evaluate('()=>{dayLog.delay=false; dayLog.resume()}')
        check('south',today,310)
        again.press('Enter')
        check('south',today,310)
        day.fill(prior)
        check('south',prior,410,True)
        p.go_back()
        check('north',prior,210,True)
        p.go_forward()
        check('south',prior,410,True)
        p.select_option('#site',value=ids['north'])
        check('north',today,110)

        # A transfer refusal suppresses only its link. A failed day read hides the entire report.
        for status in (403,503):
            p.evaluate('s=>dayLog.transfer=s',status)
            again.click()
            check('north',today,110,transfer=status!=403)
        p.evaluate('dayLog.transfer=200')
        for status,key in [(403,'ap.denied'),(503,'ws.err.unavailable')]:
            p.evaluate('s=>dayLog.status=s',status)
            again.click()
            desk.get_by_text(word(key),exact=False).first.wait_for()
            hidden()
            p.evaluate('dayLog.status=200')
            desk.get_by_role('button',name=word('ap.retry'),exact=True).click()
            check('north',today,110)

        # Losing permission on a site switch cannot leave the authorized shop's figures in place.
        p.evaluate('dayLog.status=403')
        p.select_option('#site',value=ids['south'])
        desk.get_by_text(word('ap.denied'),exact=False).first.wait_for()
        hidden()
        assert p.evaluate('dayLog.reads.at(-1)')==dict(input=dict(business_id=ids['business'],site_id=ids['south']),scope_id=ids['scopeS'])
        p.evaluate('dayLog.status=200')
        desk.get_by_role('button',name=word('ap.retry'),exact=True).click()
        check('south',today,310)
        p.select_option('#site',value=ids['north'])
        check('north',today,110)
        layout(with_site=True)
        assert not errors,errors
        p.close()
    browser.close()
`],{input:mountDay.toString(),stdio:['pipe','ignore','inherit']});
});
