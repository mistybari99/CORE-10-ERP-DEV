// Center H-21.38 (1), (5), (6): the first stock is written by hand. A person says which product, where, how much and what it is worth; the
// app makes the paper, its digest and the three commands. No code, file or digest is ever asked for. Synthetic data only.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

test('the working pages take the time from the server, not from the phone',()=>{
  const page=readFileSync(new URL('../web/app-buying.js',import.meta.url),'utf8');
  assert.equal(page.split('Date.now()').length-1,2,'only heard() and clock() read the clock of the device');
  assert.ok(!page.includes('new Date()'));
});
test('a person writes the opening stock line by line; the app makes the paper once, sends it once, and says who is next',()=>{
  execFileSync('python3',['-c',String.raw`
import base64,hashlib,json,os,re
from datetime import datetime
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
shots=os.getenv('APP_SHOTS')
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html ','<html data-theme="system" '))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
SCRIPT=r"""async([lang,closed,fast])=>{
  const {mountApp}=await import('/app-main.js');
  const real=Date;      // the server's clock; the phone's may run ahead of it
  if (fast) window.Date=class extends real { constructor(...a) { a.length?super(...a):super(real.now()+fast); } static now() { return real.now()+fast; } };
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,B,S,S2,L,L2,F,G]=[1,2,3,4,5,6,7,8,9].map(u);
  const goods=[{item_id:F,item_code:'RM-FLOUR',item_label:'Demo flour',units:[{code:'kg',decimals:3},{code:'bag',decimals:0}],opened:[]},
    {item_id:G,item_code:'RM-SUGAR',item_label:'Demo sugar',units:[{code:'kg',decimals:3}],opened:[S2]}];
  const places=[{location_id:L,location_code:'STORE-1',site_id:S,site_code:'NORTH-01',site_label:'North shop'},{location_id:L2,location_code:'STORE-9',site_id:S2,site_code:'SOUTH-02',site_label:'South shop'}];
  const steps=['open_evidence_intent','register_opening_source_evidence','stage_opening_r1'];
  Object.assign(window,{ids:{T,E,B,S,S2,L,L2,F,G},sent:[],world:{closed,papers:[],lose:null,refuse:null,batches:[],
    sheet:{business_label:'Demo bakery',entity_label:'Synthetic company',currency:'BDT',scope_id:E,can:steps,held:null,accounts:{stock:'1300',offset:'3100'},places,goods}}});
  const reads=['hierarchy','status','my_authority','opening_sheet','openings','opening_plan','method_definitions','account_roles','opening_staging','evidence_places','business_home'];
  const commands={pause_site:'PauseSite',open_evidence_intent:'OpenEvidenceIntent',register_opening_source_evidence:'RegisterOpeningSourceEvidence',stage_opening_r1:'StageOpeningR1',request_opening_approval:'ApproveOpening',approve_opening:'ApproveOpening'};
  const answers={
    hierarchy:()=>[...world.papers,{kind:'ENTITY',id:E,label:'Synthetic company',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Demo bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North shop',code:'NORTH-01',subkind:'SHOP',state:'ACTIVE'},{kind:'SITE',id:S2,parent_id:B,label:'South shop',code:'SOUTH-02',subkind:'SHOP',state:'ACTIVE'}],
    status:()=>[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}],
    my_authority:input=>(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null})),
    openings:()=>world.batches};
  const app=window.front=mountApp(document.querySelector('#app'));
  await app.setProfile(lang);
  const post=async(op,{input,scope_id,idempotency_key})=>{
    const date=new real().toUTCString();
    if (op==='catalog') return {status:200,date,body:{configuration_settings:[],ops:{...Object.fromEntries(reads.filter(x=>!world.closed.includes(x)).map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),
      ...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',action,outcome:'SUPPORTED'}]))},
      screens:{business:{ops:['pause_site'],authority:['PauseSite']},openings:{ops:['request_opening_approval','approve_opening'],authority:['ApproveOpening']},evidence:{ops:['open_evidence_intent'],authority:['OpenEvidenceIntent']},
        opening_evidence:{ops:['register_opening_source_evidence'],authority:['RegisterOpeningSourceEvidence']},opening_staging:{ops:['stage_opening_r1'],authority:['StageOpeningR1']}},explore:{ops:{}}}};
    if (op==='opening_sheet') return world.sheet.status ? {date,...world.sheet} : {status:200,date,body:{as_of:new real().toISOString(),business_id:input.business_id,...world.sheet}};
    if (op==='business_home') return {status:200,date,body:{as_of:new real().toISOString(),business_id:input.business_id,figures:null,
      steps:[{no:2,key:'opening',state:'YOURS',task:'STAGE',op:'stage_opening_r1',waits_on:[]}]}};
    if (op==='opening_plan') return {status:200,date,body:{state:'READY',batch_id:input.batch_id,entity_label:'Synthetic company',as_of:world.batches.find(x=>x.id===input.batch_id).as_of,currency:'BDT',total:'9720',staged_by_me:true,approval:null,rows:[]}};
    if (commands[op]) {
      sent.push({op,input,scope_id,key:idempotency_key});
      if (Date.parse(input.captured_at ?? input.as_of)>real.now()) return {status:422,date,body:{code:'invalid',reason:'evidence_artifact_capture_time_invalid'}};
      if (world.refuse?.[0]===op) { const reason=world.refuse[1]; world.refuse=null; return {status:409,date,body:{code:'held',reason}}; }
      if (op==='stage_opening_r1') world.batches.push({kind:'BATCH',id:u(world.batches.length+1),as_of:input.as_of,state:'VALIDATED',row_count:2});
      if (world.lose===op) { world.lose=null; throw Error('connection lost'); }
      return {status:200,date,body:{status:'COMMITTED',receipt:{command_receipt_id:G,intent_id:L,artifact_id:L2,batch_id:F}}};
    }
    return {status:200,date,body:{rows:answers[op]?.(input??{}) ?? []}};
  };
  await app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post});
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    def seat(lang,width=390,closed=(),fast=0):
        page=browser.new_context(viewport=dict(width=width,height=844),reduced_motion='reduce',device_scale_factor=2 if shots else 1).new_page()
        page.set_default_timeout(10000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',serve)
        page.goto(root+'/o')
        page.evaluate(SCRIPT,[lang,list(closed),fast])
        return page
    errors=[]
    root='https://screen.invalid/#'
    page=seat('BN')
    ids=page.evaluate('ids')
    app=page.locator('#app')
    language='BN'
    def said(key,**params):
        text=words[key][language]
        for k,v in params.items(): text=text.replace('{'+k+'}',v)
        return text
    def go(path): page.evaluate('p=>{location.hash=p}',path)
    def shot(name):
        if not shots: return
        for width in (390,1280):
            page.set_viewport_size(dict(width=width,height=844)); page.wait_for_timeout(150)
            page.screenshot(path=f'{shots}/{name}-{width}.png',full_page=True)
        page.set_viewport_size(dict(width=390,height=844))
    def fits():
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
            small=page.evaluate("""[...document.querySelectorAll('.ap-sheet :is(button,a,select,input)')].filter(e=>e.offsetParent&&(e.getBoundingClientRect().height<43.5||e.getBoundingClientRect().width<43.5)).map(e=>e.outerHTML.slice(0,120))""")
            assert not small,(width,small)
        page.set_viewport_size(dict(width=390,height=844))
    f=lambda i,name: page.locator(f'#open-{i}-{name}')
    send=page.locator('.ap-buy-send')
    form=page.locator('.ap-desk')

    # The path on the home of the business opens this page, not the one that wants a prepared file.
    go('#/b/'+ids['B'])
    app.get_by_role('link',name=said('ap.home.do')).click()
    expect(form).to_contain_text(said('ap.open.lead'))
    assert page.url.endswith('/opening/B12/f/opening_sheet'),page.url
    # Names only: no code, account, digest or file on the page.
    assert not re.search('NORTH-01|SOUTH-02|RM-|1300|3100',form.inner_text()),form.inner_text()
    expect(page.locator('input[type=file]')).to_have_count(0)
    send.click()
    expect(page.get_by_role('alert')).to_contain_text(said('ap.open.line',n='১',what=said('ap.open.pick')))

    # Price of one unit.
    expect(f(0,'item')).to_have_count(0)
    f(0,'place').select_option(ids['L'])
    f(0,'item').select_option(ids['F'])
    expect(f(0,'unit')).to_have_value('kg')
    f(0,'qty').fill('৯০.৫'); f(0,'price').fill('৬০')
    expect(form).to_contain_text('৳৫,৪৩০')
    fits()
    # The second product keeps the place. It has already started at the other shop, so there it is not offered.
    page.get_by_role('button',name=said('ap.addItem')).click()
    expect(f(1,'place')).to_have_value(ids['L'])
    expect(f(1,'item').locator('option')).to_have_count(3)
    f(1,'item').select_option(ids['G'])
    f(1,'place').select_option(ids['L2'])
    expect(f(1,'item').locator('option')).to_have_count(2)
    expect(f(1,'item')).to_have_value('')
    f(1,'place').select_option(ids['L']); f(1,'item').select_option(ids['F'])
    # Another product starts with its own unit, and there is no total while a line has no price.
    f(1,'unit').select_option('bag'); f(1,'item').select_option(ids['G'])
    expect(f(1,'unit')).to_have_count(0)
    expect(form.locator('label[for="open-1-qty"]')).to_contain_text(words['ap.unit.kg'][language] if 'ap.unit.kg' in words else 'কেজি')
    expect(form.locator('.ap-desk-sum')).to_contain_text('—')
    f(1,'item').select_option(ids['F'])
    f(1,'qty').fill('2'); f(1,'price').fill('5')
    send.click()
    expect(page.get_by_role('alert')).to_contain_text(said('ap.open.twice'))
    f(1,'item').select_option(ids['G'])
    # A third of a taka cannot be kept: the page says to write the sum, and takes it.
    f(1,'qty').fill('1.2345'); send.click()
    expect(page.get_by_role('alert')).to_contain_text(said('ap.unitScale',n='৩'))
    f(1,'qty').fill('0.333'); f(1,'price').fill('1.00000001'); send.click()
    expect(page.get_by_role('alert')).to_contain_text(said('ap.open.sumRule'))
    f(1,'qty').fill('30'); f(1,'price').fill('0'); send.click()
    expect(page.get_by_role('alert')).to_contain_text(said('ap.open.priceRule'))
    f(1,'how').select_option('all'); f(1,'price').fill('4290')
    expect(form.locator('.ap-desk-sum')).to_contain_text('৳৯,৭২০')
    shot('opening-write')
    send.click()
    expect(form).to_contain_text(said('ap.open.check'))
    for text in ('৯০.৫ কেজি · ৳৫,৪৩০','৩০ কেজি · ৳৪,২৯০','৳৯,৭২০','North shop · STORE-১'): expect(form).to_contain_text(text)
    assert page.evaluate('sent.length')==0
    fits(); shot('opening-check')
    # Back to correct: nothing written is lost.
    page.get_by_role('button',name=said('ap.buy.change')).click()
    expect(f(1,'price')).to_have_value('৪২৯০')
    send.click()

    # The answer to the second step is lost. The same paper goes again under the same key and the first step is not repeated.
    page.evaluate("world.lose='register_opening_source_evidence'")
    send.click()
    expect(page.get_by_role('alert')).to_contain_text(said('ap.desk.unknown'))
    send.click()
    expect(form).to_contain_text(said('ap.open.saved'))
    expect(form).to_contain_text(said('ap.open.next'))
    shot('opening-sent')
    sent=page.evaluate('sent')
    assert [x['op'] for x in sent]==['open_evidence_intent','register_opening_source_evidence','register_opening_source_evidence','stage_opening_r1'],sent
    assert sent[1]==sent[2] and all(x['scope_id']==ids['E'] for x in sent)
    intent,paper,stage=sent[0]['input'],sent[2]['input'],sent[3]['input']
    body=base64.b64decode(paper['content_base64']); doc=json.loads(body); digest=hashlib.sha256(body).hexdigest()
    assert digest==intent['target_digest']==paper['expected_content_hash']==stage['source_hash']
    assert sorted(doc)==['header','label','rows','schema'] and doc['schema']=='c21.opening-source.synthetic.r1',doc
    assert doc['rows']==[['NORTH-01','STORE-1','RM-FLOUR','kg','90.5','5430','1300','3100'],['NORTH-01','STORE-1','RM-SUGAR','kg','30','4290','1300','3100']],doc['rows']
    assert (intent['intent_kind'],intent['target_key'],paper['intent_id'],stage['artifact_id'])==('OPENING_IMPORT','opening_batch',ids['L'],ids['L2'])
    assert [(m['source_column'],m['required']) for m in stage['mappings']]==[(h['column'],True) for h in doc['header']] and stage['blank_policy']=='REJECT_REQUIRED_BLANK'
    assert [m['target_key'] for m in stage['mappings']]==['stock.site_code','stock.location_code','stock.item_code','stock.uom_code','stock.qty','stock.value','stock.inventory_account_code','stock.offset_account_code']
    assert [h['kind'] for h in doc['header']]==['KEY']*4+['DECIMAL']*2+['KEY']*2
    assert datetime.fromisoformat(stage['as_of'].replace('Z','+00:00')).timestamp()<=page.evaluate('Date.now()/1000')

    # The next page opens the list written last, though an older one waits too.
    page.evaluate("world.batches.unshift({kind:'BATCH',id:ids.S,as_of:'2026-01-01T00:00:00Z',state:'VALIDATED',row_count:1})")
    form.get_by_role('link',name=said('ap.open.home')).click()
    expect(app.get_by_role('link',name=said('ap.home.do'))).to_be_visible()
    go('#/b/'+ids['B']+'/opening/B12/f/opening_plan')
    expect(page.locator('#batch')).to_have_value('1'*8+'-1111-4111-8111-'+'1'*12)
    expect(form).to_contain_text(said('ap.desk.openingSelf'))
    # The list was sent and that was said once: the page starts empty.
    page.evaluate('sent.length=0'); go('#/b/'+ids['B']+'/opening/B12/f/opening_sheet')
    expect(f(0,'place')).to_have_value('')

    # Refused: the reason in words, what was written stays, and the next try is a new paper with a new time.
    f(0,'place').select_option(ids['L']); f(0,'item').select_option(ids['F']); f(0,'qty').fill('5'); f(0,'price').fill('60'); send.click()
    page.evaluate("world.refuse=['stage_opening_r1','OPENING_SIZE_HELD']"); send.click()
    expect(page.get_by_role('alert')).to_be_visible()
    send.click()
    expect(form).to_contain_text(said('ap.open.saved'))
    sent=page.evaluate('sent')
    assert [x['op'] for x in sent]==['open_evidence_intent','register_opening_source_evidence','stage_opening_r1']*2
    assert sent[0]['input']['intent_key']!=sent[3]['input']['intent_key'] and sent[2]['key']!=sent[5]['key']

    # What stands in the way is said before anybody writes a line.
    def world(**change):
        page.evaluate('x=>{world.sheet={...world.sheet,...x}}',change)
        go('#/b/'+ids['B']); go('#/b/'+ids['B']+'/opening/B12/f/opening_sheet')
    keep=page.evaluate('world.sheet')
    link=lambda key: form.get_by_role('link',name=said(key))
    world(held='OPENING_METHOD_NOT_REGISTERED',accounts=None); expect(form).to_contain_text(said('ap.no.method')); expect(link('ap.read.method_definitions')).to_be_visible(); expect(send).to_have_count(0)
    world(held='ACCOUNT_ROLE_UNASSIGNED'); expect(form).to_contain_text(said('ap.no.account')); expect(link('ap.read.account_roles')).to_be_visible()
    world(held=None,accounts=keep['accounts'],can=keep['can'][:2]); expect(form).to_contain_text(said('ap.open.noRight')); expect(send).to_have_count(0)
    world(can=keep['can'],places=[]); expect(form).to_contain_text(said('ap.desk.noStore'))
    world(places=keep['places'],goods=[]); expect(form).to_contain_text(said('ap.open.noGoods')); expect(link('ap.screen.B06')).to_be_visible()
    world(goods=[dict(g,opened=[ids['S'],ids['S2']]) for g in keep['goods']]); expect(form).to_contain_text(said('ap.open.allOpen'))
    # Goods kept by lot are named, never offered; a list that was cut says so.
    lots=[dict(keep['goods'][0],by_lot=True),keep['goods'][1]]
    world(goods=lots,more_goods=True); expect(form).to_contain_text(said('ap.open.byLot').replace('{names}','Demo flour')); expect(form).to_contain_text(said('ap.open.more'))
    f(0,'place').select_option(index=1); expect(f(0,'item').locator('option')).to_have_text([said('ap.choose'),'Demo sugar'])
    world(goods=lots[:1],more_goods=False); expect(form).to_contain_text(said('ap.open.onlyLots')); expect(send).to_have_count(0); expect(form).not_to_contain_text(said('ap.open.more'))
    # One place: it is not asked for. Accounts missing without a reason: not shown as a page to fill in.
    world(goods=keep['goods'],places=keep['places'][:1]); expect(f(0,'place')).to_have_count(0); expect(f(0,'item')).to_be_visible()
    world(accounts=None); expect(form).to_contain_text(said('ws.err.unavailable')); expect(send).to_have_count(0)
    world(accounts=keep['accounts'],business_id=ids['S']); expect(form).to_contain_text(said('ws.err.unavailable')); expect(send).to_have_count(0)      # the answer is about another business
    world(business_id=ids['B'],status=403,body=dict(code='denied')); expect(form).to_contain_text(said('ap.desk.noRight'))

    # Pausing a shop asks for a stored record. Without any the form says so at once and cannot be sent.
    go('#/b/'+ids['B']+'/s/'+ids['S']+'/setup/S04/f/pause_site')
    pause=page.locator('form.ap-form')
    expect(pause).to_contain_text(said('ap.noRecord'))
    expect(pause.locator('button[type=submit]')).to_be_disabled()
    page.evaluate(SCRIPT.replace('papers:[],',"papers:[{kind:'EVIDENCE',id:G,label:'Synthetic count',state:'ACCEPTED',created_at:'2026-12-01T00:00:00Z'}],"),['BN',[],0])
    expect(pause.locator('button[type=submit]')).to_be_enabled()
    expect(pause).not_to_contain_text(said('ap.noRecord'))
    # Without this read the page for a prepared file is offered, as before.
    page=seat('EN',1280,['opening_sheet']); language='EN'; app=page.locator('#app'); form=page.locator('.ap-desk')
    go('#/b/'+ids['B']+'/opening/B12/f/opening_plan')
    expect(form.get_by_role('link',name=said('ap.read.stage_opening_r1'))).to_be_visible()
    expect(form.get_by_role('link',name=said('ap.read.opening_sheet'))).to_have_count(0)
    for lang,fast in (('ENG_BNG',0),('EN',240000)):
        page=seat(lang,fast=fast); language=lang; form=page.locator('.ap-desk'); f=lambda i,name: page.locator(f'#open-{i}-{name}')
        go('#/b/'+ids['B']+'/opening/B12/f/opening_plan')
        form.get_by_role('link',name=said('ap.read.opening_sheet')).click()
        f(0,'place').select_option(ids['L']); f(0,'item').select_option(ids['F']); f(0,'unit').select_option('bag')
        f(0,'qty').fill('2.5'); f(0,'price').fill('100'); page.locator('.ap-buy-send').click()
        expect(page.get_by_role('alert')).to_contain_text(said('ap.unitScale',n='0'))
        f(0,'qty').fill('2'); page.locator('.ap-buy-send').click()
        expect(form).to_contain_text(said('ap.open.check'))
        if lang=='EN': assert not re.search('[\u0980-\u09e5]',form.inner_text().replace('৳','')),form.inner_text()
        fits()
        page.locator('.ap-buy-send').click()
        expect(form).to_contain_text(said('ap.open.saved'))
    assert not errors,errors
    browser.close()
`],{stdio:'inherit',env:process.env});
});
