import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {MENU,amountText,screenState,stockPage,validReport} from '../web/app-main.js';

const business='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222';
const data = { business_id:business, site_id:site, site_label:'North', item_label:'Rice', unit:'kg',quantity:'20.500',
  account_label:'Cash', debit:'120.30',credit:'0',currency:'BDT',document_label:'Receipt 5',
  received_on:'2026-12-20',posted_on:'2026-12-20' };
const envelope = {as_of:'2026-12-20T16:50:30Z',complete:true,rows:[data]};
for(const [screen,op] of Object.entries({B18:'receipts',S07:'receipts',B22:'stock_on_hand',S06:'stock_on_hand',B42:'journals',B46:'trial_balance'})){
  test(screen+' only opens a supported read for the selected business and site',()=>{
    const route = screen.startsWith('S') ? {level:'s',business,site,screen} : {level:'b',business,screen};
    const row=MENU.find(x=>x.id===screen);
    const ops={[op]:{kind:'read',outcome:'SUPPORTED'}};
    assert.equal(screenState({ops},row),'LIVE');
    assert.equal(screenState({explore:{ops}},row),'BUILT');
    assert.equal(screenState({ops:{[op]:{kind:'command',outcome:'SUPPORTED'}}},row),'BUILT');
    assert.equal(screenState({ops:{[op]:{kind:'read',outcome:'HELD'}}},row),'BUILT');
    assert.ok(validReport(envelope,route,'tenant'));
    assert.ok(validReport({...envelope,rows:[],complete:false},route,'tenant'));
    assert.ok(!validReport({...envelope,as_of:'2026-02-30T16:50:30Z'},route,'tenant'));
    assert.ok(!validReport({...envelope,complete:undefined},route,'tenant'));
    for (const scope of [{tenant_id:'other'},{business_id:site},{site_id:business}])
      for (const rows of [[],[data]]) assert.equal(validReport({...envelope,...scope,rows},route,'tenant'),false);
    for (const change of [{business_id:site},{tenant_id:'other'}, {quantity:4,debit:3}, {quantity:'1e3',credit:'1e3'},
      ...(route.site ? [{site_id:business},{site_id:null}] : [])])
      assert.equal(validReport({...envelope,rows:[data,{...data,...change}]},route,'tenant'),false);
  });
}

test('A stock value needs an exact amount and its currency, for the selected place only',()=>{
  const route={level:'b',business,screen:'B22'},value={...data,value:'-288.24000000'};
  const check=(row,to=route)=>validReport({...envelope,rows:[row]},to,'tenant','stock_valuation');
  assert.ok(check(value));
  assert.ok(check(value,{level:'s',business,site,screen:'S06'}));
  for (const change of [{value:12},{value:'1e3'},{value:undefined},{currency:'taka'},{currency:undefined},{quantity:null},{site_id:null},
    {business_id:site}]) assert.equal(check({...value,...change}),false,JSON.stringify(change));
  assert.equal(check(value,{level:'s',business,site:business,screen:'S06'}),false);
});
test('A stock page is used only when it answers the page that was asked',()=>{
  const hash='a'.repeat(64),full=Array(500).fill(data),body=(page,next,rows=[data])=>({page,next_page:next,complete:page===0 && next===null,rows,as_of:'2026-12-24T10:00:00Z',snapshot:hash});
  const at={as_of:'2026-12-24T10:00:00Z',snapshot:hash};
  assert.equal(stockPage({complete:true,rows:[]},{}),null);
  assert.equal(stockPage({complete:true,rows:[]},{page:1}),false);
  assert.deepEqual(stockPage(body(0,null),{}),{page:0,next:null,...at});
  assert.deepEqual(stockPage(body(0,1,full),{}),{page:0,next:1,...at});
  assert.deepEqual(stockPage(body(1,null),{page:1}),{page:1,next:null,...at});
  for (const [b,input] of [[body(0,null),{page:1}],[body(0,1),{}],[body(0,2,full),{}],[body(0,null,[...full,data]),{}],
    [{...body(0,1,full),complete:true},{}],[{...body(0,null),snapshot:undefined},{}],[body(1,null),{page:1,snapshot:'b'.repeat(64)}],[{...body(1,null),complete:true},{page:1}]]) assert.equal(stockPage(b,input),false);
});
test('B22 and S06 change between quantity and value, page by page, and say so when the value cannot be read',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844))
    page.set_default_timeout(10000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate('''async()=>{
      const {mountApp}=await import('/app-main.js');
      const id='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222';
      window.calls=[];window.fail=false;window.value=true;
      const app=window.front=mountApp(document.querySelector('#app'));
      const row=(n,extra)=>({business_id:id,site_id:site,site_label:'North',item_id:site,item_label:n<500?'Rice':'Oil_5L',unit:'kg',quantity:'20.5',...(n===500?{cost_basis:'BUSINESS_AVERAGE'}:{}),...extra});
      window.connect=()=>app.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input})=>{
        const reads=['hierarchy','status','stock_on_hand',...(value?['stock_valuation']:[])];
        if (op==='catalog') return {status:200,body:{ops:Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),explore:{ops:{}}}};
        if (op==='hierarchy') return {status:200,body:{rows:[{kind:'BUSINESS',id,label:'Bakery',state:'ACTIVE',subkind:'T01'},
          {kind:'SITE',id:site,parent_id:id,label:'North',state:'ACTIVE'}]}};
        if (!op.startsWith('stock_')) return {status:200,body:{rows:[]}};
        calls.push([op,input]);
        if (fail && op==='stock_valuation') return {status:503,body:{code:'unavailable'}};
        const extra=op==='stock_valuation'?{value:'-1234567.5',currency:'BDT'}:{},n=input.page??0;
        return {status:200,body:{as_of:'2026-12-24T10:00:00Z',snapshot:'c'.repeat(64),page:n,next_page:n?null:1,complete:false,business_id:id,site_id:input.site_id??null,
          rows:n?[row(500,extra)]:Array.from({length:500},(_,i)=>row(i,extra))}};
      }});
      await app.setProfile('BN');await connect();
    }''')
    business,site='11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'
    rows=page.locator('.ap-report-row')
    views=page.locator('.ap-stock-views button')
    for path,scope in [('b/'+business+'/stock/B22',dict(business_id=business)),('b/'+business+'/s/'+site+'/stock/S06',dict(business_id=business,site_id=site))]:
        page.evaluate('calls.length=0')
        page.goto('https://screen.invalid/#/'+path)
        expect(rows).to_have_count(500)
        expect(rows.first).to_contain_text('২০.৫')
        assert page.locator('.ap-stock-value').count()==0
        views.nth(1).click()
        expect(rows.first.locator('.ap-stock-value')).to_have_text('৳−১২,৩৪,৫৬৭.৫')
        expect(rows.first).to_contain_text('২০.৫')
        page.get_by_role('button',name=words['ap.ledger.next']['BN']).click()
        expect(rows).to_have_count(1)
        expect(rows).to_contain_text('Oil_৫L')
        expect(rows).to_contain_text(words['ap.avgCost']['BN'])
        for lang in ('BN','ENG_BNG','EN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            expect(rows).to_have_count(1)
            expect(page.locator('.ap-report')).to_contain_text(words['ap.stockValueNote'][lang])
            expect(views.nth(1)).to_have_attribute('aria-pressed','true')
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(lang,width)
                assert page.evaluate("[...document.querySelectorAll('.ap-report button')].every(e=>{const r=e.getBoundingClientRect();return r.width>=44&&r.height>=44})"),(lang,width)
                text=page.inner_text('#app')
                assert all(x not in text for x in ('stock_','UTC',business,site)),text
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.locator('.ap-report').scroll_into_view_if_needed()
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/('stockvalue-'+path[-3:]+'-'+lang+'-'+str(width)+'.png')))
        page.set_viewport_size(dict(width=390,height=844))
        page.evaluate("front.setProfile('BN')")
        views.nth(0).click()
        expect(rows).to_have_count(500)
        # A redraw may read the same page again. What was asked, in which order, is what counts.
        sent=[x for i,x in enumerate(page.evaluate('calls')) if not i or x!=page.evaluate('i=>calls[i-1]',i)]
        assert sent[0]==['stock_on_hand',scope] and sent[1]==['stock_valuation',scope] and sent[2]==['stock_valuation',dict(scope,page=1,as_of='2026-12-24T10:00:00Z',snapshot='c'*64)] and sent[-1]==['stock_on_hand',scope],sent
        # Only the value fails: its own message and retry, and the quantity still opens.
        page.evaluate('fail=true')
        views.nth(1).click()
        expect(page.locator('.ap-report [role=alert]')).to_be_visible()
        expect(rows).to_have_count(0)
        views.nth(0).click()
        expect(rows).to_have_count(500)
        page.evaluate('fail=false')
    # Without the value read on the server there is no choice to make.
    page.evaluate('async()=>{value=false;front.connect(null);await connect()}')
    expect(rows).to_have_count(500)
    expect(views).to_have_count(0)
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
test('An amount keeps every real decimal and drops only the zeros that pad the column',()=>{
  for (const [raw,shown] of [['18450.00000000','18,450.00'],['21300.50000000','21,300.50'],['-288.24000000','−288.24'],['0.00000000','0.00'],
    ['1.23450000','1.2345'],['0.00000001','0.00000001'],['1.05000000','1.05'],['250000.00','2,50,000.00'],['300000','3,00,000'],['7.5','7.5']])
    assert.equal(amountText(raw,'BDT',false),'৳'+shown);
  assert.equal(amountText('1234567.10000000','BDT',true),'৳১২,৩৪,৫৬৭.১০');
});
test('The books show full names and plain amounts, and a live task never says it is off',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words=json.loads(Path('web/app-locales.json').read_text())['messages']
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844))
    page.set_default_timeout(10000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate('''async()=>{
      const {mountApp}=await import('/app-main.js');
      const id='11111111-1111-4111-8111-111111111111',site='22222222-2222-4222-8222-222222222222';
      const app=window.front=mountApp(document.querySelector('#app'));
      const line=(n,account_label,debit,credit)=>({business_id:id,site_id:site,account_label,currency:'BDT',debit,credit,
        document_label:'Journal 1',visible_line_no:n,is_reversal:false,reversal_of_label:null,reversed_by_label:null,posted_on:'2026-12-24'});
      const reads=['hierarchy','status','items','journals'];
      await app.setProfile('BN');
      await app.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Demo'}],post:async(op,{input})=>{
        if (op==='catalog') return {status:200,body:{visibility:'BUILT',ops:Object.fromEntries(reads.map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),explore:{ops:{register_item_alias:{kind:'command',outcome:'HELD',action:'RegisterItem'}}}}};
        if (op==='hierarchy') return {status:200,body:{rows:[{kind:'BUSINESS',id,label:'Bakery',state:'ACTIVE',subkind:'T01'},
          {kind:'SITE',id:site,parent_id:id,label:'North',state:'ACTIVE'}]}};
        if (op!=='journals') return {status:200,body:{rows:[]}};
        return {status:200,body:{as_of:'2026-12-24T10:00:00Z',from_at:null,page:0,next_page:null,complete:true,snapshot:'f'.repeat(64),
          business_id:id,site_id:input.site_id??null,rows:[line(1,'নগদ','18450.00000000','0.00000000'),line(2,'Account 7','0.00000000','18450.00000000')]}};
      }});
    }''')
    business='11111111-1111-4111-8111-111111111111'
    page.goto('https://screen.invalid/#/b/'+business+'/more')
    badge=page.locator('.ap-directory a[href$="/B06"] .ap-chip')
    expect(badge).to_have_text(words['ap.mstate.OPEN']['BN'])
    def look(name):
        for lang in ('BN','ENG_BNG','EN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
                if os.getenv('APP_SHOTS') and width in (390,1280): page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{name}-{lang}-{width}.png'))
            yield lang
    for lang in look('menu-open'):
        expect(badge).to_have_text(words['ap.mstate.OPEN'][lang])
    page.goto('https://screen.invalid/#/b/'+business+'/items/B06')
    extra=page.locator('.ap-extra')
    extra.locator('summary').click()
    page.evaluate("front.setProfile('EN')")
    expect(extra.locator('summary')).to_have_text(words['ap.moreActions']['EN'])
    assert extra.evaluate('e=>e.open')
    extra.locator('summary').click()
    page.evaluate("front.setProfile('BN')")
    expect(extra.locator('summary')).to_have_text(words['ap.moreActions']['BN'])
    assert not extra.evaluate('e=>e.open')
    page.goto('https://screen.invalid/#/b/'+business+'/money/B42')
    rows=page.locator('.ap-report-row')
    expect(rows).to_have_count(2)
    for lang in look('journal-names'):
        expect(rows).to_have_count(2)
        assert [x.inner_text() for x in rows.locator('strong').all()]==(
            ['নগদ','৳১৮,৪৫০.০০','৳০.০০','হিসাব ৭','৳০.০০','৳১৮,৪৫০.০০'] if lang=='BN' else ['নগদ','৳18,450.00','৳0.00','Account 7','৳0.00','৳18,450.00'])
        expect(rows.first).to_contain_text('জাবেদা ১' if lang=='BN' else 'Journal 1')
    assert not errors,errors
    browser.close()
`],{stdio:['ignore','inherit','inherit']});
});
