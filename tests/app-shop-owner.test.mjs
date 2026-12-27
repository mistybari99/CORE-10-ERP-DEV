// Center H-21.38: the screens are for people. A form never asks for a value a person cannot know; one button adds the phone in hand;
// the Businesses tab is the list; the business home shows the server's own figures and the way to work. Synthetic data only.
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {deviceKind,deviceNameKind,freeCode,keyText} from '../web/app-actions.js';

test('the app names the device, writes the code and turns a typed name into a key',()=>{
  const ua={android:'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',tab:'Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
    iphone:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)',mac:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',win:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',linux:'Mozilla/5.0 (X11; Linux x86_64)'};
  assert.deepEqual([[ua.android,5],[ua.tab,5],[ua.iphone,5],[ua.mac,5],[ua.mac,0],[ua.win,0],[ua.linux,0],['',0]].map(x=>deviceKind(...x)),
    ['android-phone','android-tablet','iphone','ipad','mac-computer','windows-computer','linux-computer','device']);
  assert.equal(deviceNameKind('android-phone-0a1b2c3d'),'android-phone');
  for (const typed of ['shop-phone-1','counter-0a1b2c3d','android-phone',null,undefined]) assert.equal(deviceNameKind(typed),null);
  assert.equal(freeCode('SHOP',[]),'SHOP-1');
  assert.equal(freeCode('SHOP',[{code:'SHOP-1'},{code:'shop-2'},{label:'SHOP-3'},null]),'SHOP-4');
  assert.equal(freeCode('',undefined),'PLACE-1');
  assert.equal(keyText('  shelf  life days '),'shelf_life_days');
});

test('one button adds the phone, a form offers names, and the business home shows real figures and the next step in three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
shots=os.getenv('APP_SHOTS')
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name: return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"','').replace('<html ','<html data-theme="system" '))
    if route.request.method=='GET' and name.endswith(('.js','.css','.json')): return route.fulfill(path='web/'+name)
    route.abort()
SCRIPT=r"""async(before)=>{
  const {mountApp}=await import('/app-main.js');
  const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
  const [T,E,B,S,P,D,Q]=[1,2,3,4,5,6,7].map(u);
  Object.assign(window,{ids:{T,E,B,S,P,D,Q},sent:[],asked:[],world:{devices:[],home:null,closed:[],drop:false,refuse:null}});
  if (before) Object.assign(world,before);
  const reads=['hierarchy','status','my_authority','devices','business_home','purchase_orders','method_definitions','supplier_payment_desk','staff','grant_places','sales','sale','configuration','reviews',
    'operating_expenses','work_orders','stock_transfers','sales_counter','cash_drawers'];
  const commands={enroll_device:'EnrollDevice',revoke_device:'RevokeDevice',create_site:'CreateSite',configure_location:'ConfigureLocation',define_attribute:'DefineAttribute',
    provision_legal_entity:'ProvisionLegalEntity',register_role_key:'RegisterRoleKey',add_member:'AddMember',grant_support:'GrantSupport',
    grant_authority:'GrantAuthority',grant_authority_below_root:'GrantAuthority',b04_authorize_purchase:'AuthorizePurchase',request_purchase_approval:'AuthorizePurchase',
    b04_dispatch_stock:'DispatchStock',b04_manage_cash_shift:'ManageCashShift',record_yield:'RecordYield',set_business_option:'SetBusinessOption',set_account_role:'SetAccountRole',open_expense_voucher:'OpenEvidenceIntent',commit_order:'CommitOrder',
    set_item_settings:'SetBusinessItemProfile',set_sales_settings:'SetSalesSettings',b04_record_cash_tender:'RecordCashTender',b04_record_verified_refund:'RecordVerifiedRefund'};
  const answers={
    hierarchy:()=>[{kind:'ENTITY',id:E,label:'Synthetic company',state:'ACTIVE'},{kind:'BUSINESS',id:B,parent_id:E,label:'Demo bakery',state:'ACTIVE',subkind:'T01'},
      {kind:'SITE',id:S,parent_id:B,label:'North shop',code:'SHOP-1',subkind:'SHOP',state:'ACTIVE'},{kind:'LOCATION',id:Q,parent_id:S,label:'STORE-1',subkind:'STORE',state:'ACTIVE'}],
    status:()=>[{tenant_id:T,scope_id:T,tenant_name:'Demo',synthetic:true,environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}],
    my_authority:input=>(input.actions??[]).map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null})),
    devices:()=>[...world.devices,{kind:'SELF',id:null,principal_id:P}],
    staff:()=>[{kind:'MEMBER',id:Q,principal_id:Q,state:'ACTIVE'},{kind:'MEMBER',id:D,principal_id:D,state:'ACTIVE',part:'APPROVER'},{kind:'ACTION',action_key:'AuthorizePurchase',state:'SUPPORTED'}],
    grant_places:()=>[{kind:'PLACE',scope_id:S,scope_kind:'SITE',label:'North shop',entity_id:E,business_id:B,site_id:S}],
    configuration:()=>[{id:Q,scope_id:T,entity_kind:'mdm.item_variant',attribute_key:'shelf_life_days',version:3},{id:D,scope_id:T,entity_kind:'mdm.item_variant',attribute_key:'shelf_life_days',version:2}]};
  const app=window.front=mountApp(document.querySelector('#app'),{offline:()=>!!world.offline});
  await app.setProfile(before?.lang ?? 'BN');
  const post=async(op,{input,scope_id,idempotency_key})=>{
    const date=new Date().toUTCString();
    if (op==='catalog') return {status:200,date,body:{configuration_settings:[],ops:{...Object.fromEntries(reads.filter(x=>!world.closed.includes(x)).map(x=>[x,{kind:'read',outcome:'SUPPORTED'}])),
      ...Object.fromEntries(Object.entries(commands).map(([x,action])=>[x,{kind:'command',action,outcome:'SUPPORTED'}]))},
      screens:{devices:{ops:['enroll_device','revoke_device'],authority:['EnrollDevice']},business:{ops:['create_site','configure_location','define_attribute','provision_legal_entity'],authority:[]},
        staff:{ops:['add_member','grant_support','grant_authority','grant_authority_below_root','register_role_key'],authority:['GrantAuthority']}},explore:{ops:{}}}};
    asked.push([op,scope_id,input]);
    if (op==='business_home') return world.home?.status ? {date,...world.home} : {status:200,date,body:{...world.home,business_id:input.business_id}};
    if (commands[op]) {
      sent.push({op,input,scope_id,key:idempotency_key});
      if (op==='enroll_device') {
        if (world.refuse) return {status:422,date,body:{code:'invalid',reason:world.refuse}};
        if (!world.devices.some(x=>x.device_key===input.device_key)) world.devices.push({kind:'DEVICE',id:D,principal_id:P,device_key:input.device_key,fingerprint_prefix:input.public_key_fingerprint.slice(0,12),
          state:'ACTIVE',version:1,valid_from:input.valid_from,valid_to:input.valid_to,own_device:true,created_at:input.valid_from});
        if (world.drop) { world.drop=false; throw Error('connection lost'); }
      }
      if (world.late?.op===op && world.late.times-->0) return {status:422,date,body:{code:'invalid',reason:'effective_time_not_live'}};
      return {status:200,date,body:{status:'COMMITTED',receipt:{command_receipt_id:Q,site_id:S,device_id:D}}};
    }
    return {status:200,date,body:{rows:answers[op]?.(input??{}) ?? []}};
  };
  window.join=()=>app.connect({workspaces:[{tenant_id:T,scope_id:T,scope_kind:'TENANT',name:'Demo'}],post});
  await join();
}"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    PHONE='Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    seat=browser.new_context(viewport=dict(width=390,height=844),user_agent=PHONE,reduced_motion='reduce',device_scale_factor=2 if shots else 1)
    page=seat.new_page()
    page.set_default_timeout(10000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    root='https://screen.invalid/#'
    page.goto(root+'/o')
    page.evaluate(SCRIPT)
    ids=page.evaluate('ids')
    app=page.locator('#app')
    go=lambda path:page.evaluate('h=>{location.hash=h}',path)
    sent=lambda op:[x for x in page.evaluate('sent') if x['op']==op]
    def layout(name,lang):
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(name,lang,width)
            small=page.evaluate("[...document.querySelectorAll('.ap-home a,.ap-home button,.ap-home summary,.ap-this-device button,.ap-sheet button')].filter(e=>e.offsetParent && e.getBoundingClientRect().height<44).map(e=>e.className+' '+e.textContent)")
            assert not small,(name,width,small)
            if shots and width in (390,1280): page.screenshot(path=str(Path(shots)/f'{name}-{lang}-{width}.png'),full_page=width==390)
        page.set_viewport_size(dict(width=390,height=844))
    def every(name):
        for lang in ('EN','ENG_BNG','BN'):
            page.evaluate('l=>front.setProfile(l)',lang)
            layout(name,lang)
            text=app.inner_text()
            assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}|[0-9a-f]{32}|\{\w+\}|ap\.[a-z]+\.|undefined|null',text),text
            if lang=='BN': assert not re.search(r'(?<![A-Za-z-])[0-9]',text),text

    # 4. The Businesses tab is the list itself.
    app.locator('[data-tab=business]').click()
    expect(app.locator('.ap-card-name',has_text='Demo bakery')).to_be_visible()
    expect(app.locator('.ap-directory')).to_have_count(0)
    every('businesses')
    app.locator('.ap-card',has_text='Demo bakery').click()
    page.wait_for_function('b=>location.hash==="#/b/"+b',arg=ids['B'])

    # 2. One button. Nothing to type, nothing to understand.
    go('#/o/devices/O12')
    add=page.get_by_role('button',name=words['ap.device.add.phone']['BN'],exact=True)
    expect(add).to_be_visible()
    expect(app.locator('.ap-add')).to_have_count(0)
    expect(app.locator('a[href$="/f/enroll_device"]')).to_have_count(0)
    expect(app.locator('.ap-this-device input,.ap-this-device select,.ap-this-device textarea')).to_have_count(0)
    every('device-add')
    # The line went away after the button was drawn: a press then starts nothing.
    page.evaluate("world.offline=true")
    add.click()
    page.wait_for_timeout(200)
    assert page.evaluate('sent.length')==0
    expect(app.locator('.ap-this-device [role=alert]')).to_have_count(0)
    page.evaluate("world.offline=false")
    # Refused: the reason is said, and the next press asks anew.
    page.evaluate("world.refuse='device_request_invalid'")
    add.click()
    expect(app.locator('.ap-this-device [role=alert]')).to_contain_text(words['ws.reason.device_request_invalid']['BN'])
    page.evaluate("world.refuse=null; world.drop=true")
    # No answer came though the server has it. The same press again is the same request.
    add.click()
    expect(app.locator('.ap-this-device [role=alert]')).to_contain_text(words['ws.err.unavailable']['BN'])
    add.click()
    have=app.locator('.ap-device-have')
    expect(have).to_have_text(words['ap.device.have.phone']['BN'])
    tries=sent('enroll_device')
    assert len(tries)==3 and tries[1]['key']==tries[2]['key'] and tries[1]['input']==tries[2]['input'],tries
    made=tries[2]['input']
    assert made['principal_id']==ids['P'] and re.fullmatch('[0-9a-f]{64}',made['public_key_fingerprint'])
    assert made['device_key']=='android-phone-'+made['public_key_fingerprint'][:8]
    assert 364<=(page.evaluate('x=>(Date.parse(x.valid_to)-Date.parse(x.valid_from))/864e5',made))<=366
    assert sorted(made)==['device_key','principal_id','public_key_fingerprint','valid_from','valid_to'],'nothing but the public half leaves the phone'
    kept=page.evaluate("""async id=>{
      const db=await new Promise(ok=>{const r=indexedDB.open('core10-device',1);r.onsuccess=()=>ok(r.result);});
      const row=await new Promise(ok=>{const r=db.transaction('keys').objectStore('keys').get(id);r.onsuccess=()=>ok(r.result);}); db.close();
      const out=await crypto.subtle.exportKey('pkcs8',row.privateKey).then(()=>'read out',e=>e.name);
      const mark=new TextEncoder().encode('synthetic'),alg={name:'ECDSA',hash:'SHA-256'};
      const print=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await crypto.subtle.exportKey('spki',row.publicKey)))].map(x=>x.toString(16).padStart(2,'0')).join('');
      return {out,print,pair:await crypto.subtle.verify(alg,row.publicKey,await crypto.subtle.sign(alg,row.privateKey,mark),mark)};
    }""",ids['T']+'/'+ids['P'])
    assert kept==dict(out='InvalidAccessError',print=made['public_key_fingerprint'],pair=True),kept
    expect(app.locator('.ap-device').nth(1)).to_contain_text(words['ap.device.kind.android_phone']['BN'])
    expect(add).to_have_count(0)
    every('device-added')
    # The phone knows itself after the page is opened again. Ended, it can be added again, with a new key.
    devices=page.evaluate('world.devices')
    page.reload()
    page.evaluate(SCRIPT,dict(devices=devices))
    expect(have).to_be_visible()
    # Its year is over: it is not said to be added, though nobody ended it.
    page.reload()
    page.evaluate(SCRIPT,dict(devices=[dict(devices[0],valid_to='2026-01-01T00:00:00Z')]))
    expect(add).to_be_visible(); expect(have).to_have_count(0)
    devices[0].update(state='REVOKED',revoked_at=devices[0]['valid_from'])
    page.reload()
    page.evaluate(SCRIPT,dict(devices=devices))
    add.click()
    expect(have).to_be_visible()
    again=sent('enroll_device')
    assert len(again)==1 and again[0]['input']['public_key_fingerprint']!=made['public_key_fingerprint']
    # Added without an answer and ended on another phone since: the next press is a new device, not the old request once more.
    page.evaluate("world.devices=[]")
    page.reload(); page.evaluate(SCRIPT)
    page.evaluate("world.drop=true")
    add.click()
    expect(app.locator('.ap-this-device [role=alert]')).to_be_visible()
    page.evaluate("world.devices[0].state='REVOKED'")
    go('#/b/'+ids['B']); expect(app.locator('[data-tab=stock],[data-tab=money]').first).to_be_visible(); go('#/o/devices/O12')
    expect(app.locator('.ap-device').nth(1)).to_contain_text(words['ws.value.REVOKED']['BN'])
    add.click()
    page.wait_for_function("sent.filter(x=>x.op==='enroll_device').length===2")
    twice=sent('enroll_device')
    assert twice[0]['key']!=twice[1]['key'] and twice[0]['input']['public_key_fingerprint']!=twice[1]['input']['public_key_fingerprint'],twice
    # A row of the same name with another fingerprint is not this phone.
    expect(have).to_be_visible()
    page.evaluate("world.devices.forEach(x=>{x.state='ACTIVE';x.fingerprint_prefix='000000000000';})")
    app.get_by_role('button',name='আবার দেখুন').first.click()
    expect(add).to_be_visible()
    expect(have).to_have_count(0)
    # The old address of the form opens the same list with the same button.
    page.evaluate("world.devices=[]")
    page.goto(root+'/o/devices/O12/'+ids['T']+'/f/enroll_device')
    page.evaluate('join()')
    expect(add).to_be_visible()
    # A browser that keeps no keys says so and offers no button.
    page.reload()
    page.evaluate("Object.defineProperty(window,'indexedDB',{value:undefined})")
    page.evaluate(SCRIPT)
    expect(app.locator('.ap-this-device')).to_contain_text(words['ap.device.noKeys']['BN'])
    expect(add).to_have_count(0)

    # 1. Names instead of keys; the code is already there; the last change is known to the app, not asked.
    page.reload(); page.evaluate(SCRIPT)
    go('#/b/'+ids['B']+'/setup/B03/f/create_site')
    kind=page.locator('#ap-input-site_kind'); code=page.locator('#ap-input-site_code')
    expect(kind).to_be_visible()
    assert kind.locator('option').all_inner_texts()[1:6]==[words['ap.pick.'+k]['BN'] for k in ('shop','showroom','factory','warehouse','branch')]
    kind.select_option('SHOP'); expect(code).to_have_value('SHOP-2')
    kind.select_option('FACTORY'); expect(code).to_have_value('FACTORY-1')
    every('site-form')
    kind.select_option('SHOP')
    page.fill('#ap-input-site_name','New shop'); expect(page.locator('#ap-input-effective_from')).to_be_hidden()
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function("sent.some(x=>x.op==='create_site')")
    site=sent('create_site')[0]['input']
    assert (site['site_kind'],site['site_code'],site['site_name'])==('SHOP','SHOP-2','New shop'),site
    go('#/b/'+ids['B']+'/s/'+ids['S']+'/setup/S03/f/configure_location')
    page.locator('#ap-input-location_kind').select_option('STORE'); expect(page.locator('#ap-input-location_code')).to_have_value('STORE-2')
    page.fill('#ap-input-location_code','MY-ROOM'); page.locator('#ap-input-location_kind').select_option('ROOM')
    expect(page.locator('#ap-input-location_code')).to_have_value('MY-ROOM')      # what the person typed stays
    go('#/o/setup/O05/'+ids['T']+'/f/provision_legal_entity')
    expect(page.locator('#ap-input-base_currency')).to_have_value('BDT')
    expect(page.locator('#ap-input-jurisdiction_key')).to_have_value('BD')
    page.locator('#ap-input-base_currency').select_option('*')
    page.fill('#ap-other-base_currency','XTS')
    page.fill('#ap-input-legal_name','Synthetic two')
    expect(page.locator('#ap-input-effective_from')).to_be_hidden()      # the server takes no other moment than now
    # The page stood open too long. Nobody is told to choose a later time that the server refuses; sending again takes a new moment.
    page.evaluate("()=>{ world.late={op:'provision_legal_entity',times:2}; }")
    page.click('.ap-sheet [type=submit]')
    expect(page.locator('.ap-sheet')).to_contain_text(words['ap.startNowAgain']['BN'])
    expect(page.locator('.ap-sheet')).not_to_contain_text('পরের কোনো সময়')
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function("sent.filter(x=>x.op==='provision_legal_entity').length===3")
    late,_,again=sent('provision_legal_entity')
    assert late['input']['effective_from']<again['input']['effective_from'] and late['key']!=again['key'],(late,again)
    entity=sent('provision_legal_entity')[0]['input']
    assert (entity['base_currency'],entity['jurisdiction_key'])==('XTS','BD') and entity['effective_from'],entity
    go('#/o/settings/O16/'+ids['T']+'/f/define_attribute')
    expect(page.locator('#ap-input-attribute_key')).to_be_visible()
    expect(page.locator('#ap-input-expected_version')).to_have_count(0)
    page.locator('#ap-input-entity_kind').select_option('mdm.item_variant'); page.locator('#ap-input-value_type').select_option('INTEGER')
    page.fill('#ap-input-attribute_key','shelf life days'); page.locator('#ap-input-sensitivity').select_option('internal'); page.check('#ap-start-now')
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function("sent.some(x=>x.op==='define_attribute')")
    field=sent('define_attribute')[0]['input']
    assert (field['attribute_key'],field['expected_version'],field['sensitivity'])==('shelf_life_days',3,'internal'),field
    # A form that could only ask for an id nobody knows is not offered.
    go('#/o/people/O08/'+ids['T']+'/f/add_member')
    expect(page.locator('.ap-sheet')).to_contain_text(words['ap.key.needNames']['BN'])
    expect(page.locator('.ap-sheet input,.ap-sheet form')).to_have_count(0)
    go('#/o/people/O08'); expect(app.locator('.ap-tools')).to_be_visible(); expect(app.locator('.ap-add')).to_have_count(0)

    # 3 and 5. The server's figures and the way to work.
    steps=[dict(no=1,key='price_rule',state='DONE',waits_on=[]),dict(no=2,key='opening',state='WAITING',op='request_purchase_approval',waits_on=['APPROVER','OWNER']),
      dict(no=3,key='order',state='YOURS',task='REQUEST',op='request_purchase_approval',waits_on=[]),dict(no=4,key='receipt',state='LATER',after='order',waits_on=[]),
      dict(no=5,key='bill',state='HELD',reason='nobody_knows_this',waits_on=[]),dict(no=6,key='payment',state='YOURS',waits_on=[],
        task='GIVE_RIGHT',op='grant_authority_below_root',then='b04_record_manual_bank_tender',give=dict(to='CLERK',to_id=ids['Q'],
        rights=[dict(action_key='AuthorizePurchase',place_id=ids['S'],place_kind='SITE',place_label='North shop'),dict(action_key='RecordManualBankTender',place_id=ids['T'],place_kind='TENANT')])),
      dict(no=7,key='books',state='LATER',after='bill',waits_on=[])]
    home=dict(as_of='2026-12-26T04:00:00Z',business_label='Demo bakery',entity_label='Synthetic company',entity_businesses=2,steps=steps,
      figures=dict(stock=[dict(currency='BDT',value='18920.00')],owed=[dict(currency='BDT',owed='3160.00',bills=2,paid_ahead='200.00')],
        orders=dict(open=3,part_received=1,amounts=[dict(currency='BDT',total='125000.50')])))
    page.evaluate('h=>{world.home=h}',home)
    go('#/b/'+ids['B'])
    path=app.locator('.ap-path li')
    expect(path).to_have_count(7)
    assert page.evaluate("document.querySelector('.ap-home').firstElementChild.className")=='ap-path-box'
    said=lambda key,lang='BN',**kw:words[key][lang].format(**kw)
    expect(path.nth(0)).to_contain_text(said('ap.home.state.DONE'))
    expect(path.nth(1)).to_contain_text(said('ap.home.WAITING',who=said('ap.home.who.APPROVER')+', '+said('ap.home.who.OWNER')))
    expect(path.nth(2)).to_have_attribute('aria-current','step')
    do=path.get_by_role('link',name=said('ap.home.do'),exact=True)      # only where it is this person's turn
    expect(do).to_have_count(1); expect(path.nth(2).get_by_role('link',name=said('ap.home.do'),exact=True)).to_have_count(1)
    expect(path.nth(3)).to_contain_text(said('ap.home.LATER',step=said('ap.home.step.order')))
    expect(path.nth(4)).to_contain_text(said('ap.home.state.HELD'))
    assert 'nobody_knows_this' not in app.inner_text()
    for text in ('৳১৮,৯২০','৳৩,১৬০','৳২০০','৳১,২৫,০০০.৫০',said('ap.home.bills',n='২'),said('ap.home.part',n='১'),said('ap.home.entity',name='Synthetic company')):
        expect(app.locator('.ap-home')).to_contain_text(text)
    expect(app.locator('.ap-home .ap-buy-send')).to_have_count(1)
    expect(app).not_to_contain_text(words['ap.kpi.money']['BN'])
    every('business-home')
    asked=[x for x in page.evaluate('asked') if x[0]=='business_home']
    assert asked==[['business_home',ids['T'],dict(business_id=ids['B'])]],asked
    hrefs=[path.nth(i).locator('a').first.get_attribute('href').split('/',3)[3] for i in range(7)]
    assert hrefs==['opening/B12/f/method_definitions','opening/B12','buying/B17/f/request_purchase_approval','buying/B18','buying/B19','money/B41/f/supplier_payment_desk','money/B42'],hrefs
    # The right nobody holds yet: the form opens filled in.
    expect(path.nth(2)).to_contain_text(said('ap.home.task.REQUEST'))
    expect(path.nth(5)).to_contain_text(said('ap.home.give',who=said('ap.home.who.CLERK')))
    expect(path.nth(5)).not_to_contain_text(said('ap.home.giveMany',n='২').split('২')[1])
    expect(path.nth(5).get_by_role('button')).to_have_text([said('ap.home.giveAll',n='২'),said('ap.home.giveOpen')])
    expect(path.nth(5).locator('a')).to_have_count(1)
    path.nth(5).get_by_role('button',name=said('ap.home.giveOpen'),exact=True).click()
    expect(page.locator('#ap-input-subject_id')).to_have_value(ids['Q'])
    expect(page.locator('#ap-input-subject_id option:checked')).to_contain_text(said('ap.home.who.CLERK'))
    assert page.locator('#ap-input-valid_to').input_value()=='2027-12-26T10:00'
    expect(page.locator('#ap-input-action_key')).to_have_value('AuthorizePurchase')
    expect(page.locator('#ap-input-place_id')).to_have_value(ids['S'])
    expect(page.locator('#ap-input-effect')).to_have_value('ALLOW'); expect(page.locator('#ap-start-now')).to_be_checked()
    # A person has no name yet, but the list says the part: that stands before the choice.
    expect(page.locator('#ap-input-subject_id option').nth(2)).to_have_text('২ · '+said('ap.home.who.APPROVER')+' · '+said('ws.value.ACTIVE'))
    # Nobody in the team who could get the right: said in words, and no form that cannot be filled in.
    alone=[dict(x,op='add_member',give=dict(to=None,to_id=None,rights=x['give']['rights'])) if x.get('give') else x for x in steps]
    held=[dict(x,reason=why) if x['key']=='bill' else x for x,why in [(x,'NO_OPEN_SITE') for x in alone]]
    page.evaluate('h=>{world.home=h}',dict(home,steps=held)); go('#/o'); go('#/b/'+ids['B'])
    expect(path.nth(5)).to_contain_text(said('ap.home.needPerson'))
    expect(path.nth(5).get_by_role('button')).to_have_count(0)
    expect(path.nth(4)).to_contain_text(said('ap.home.why.NO_OPEN_SITE'))
    # The rest of the way through a day (H-21.39): each step has a name and its own page, at the shop where the server names one.
    more=[dict(no=8,key='expense',state='DONE',waits_on=[]),dict(no=9,key='making',state='YOURS',task='YIELD',op='record_yield',waits_on=[]),
      dict(no=10,key='transfer',state='YOURS',task='SEND',op='b04_dispatch_stock',site_id=ids['S'],waits_on=[]),dict(no=11,key='sale',state='LATER',after='transfer',site_id=ids['S'],waits_on=[]),
      dict(no=12,key='sale_back',state='LATER',after='sale',waits_on=[]),dict(no=13,key='day_end',state='WAITING',task='DRAWER_CLOSE',site_id=ids['S'],waits_on=['CLERK'])]
    page.evaluate('h=>{world.home=h}',dict(home,steps=steps+more)); go('#/o'); go('#/b/'+ids['B'])
    expect(path).to_have_count(13)
    assert page.evaluate("document.querySelector('.ap-home').firstElementChild.className")=='ap-kpis'
    for i,key in enumerate(('expense','making','transfer','sale','sale_back','day_end')): expect(path.nth(7+i)).to_contain_text(said('ap.home.step.'+key))
    expect(path.nth(8)).to_contain_text(said('ap.home.task.YIELD')); expect(path.nth(12)).to_contain_text(said('ap.home.task.DRAWER_CLOSE'))
    expect(path.nth(10)).to_contain_text(said('ap.home.LATER',step=said('ap.home.step.transfer')))
    leads=lambda n:[path.nth(n+i).locator('a').first.get_attribute('href').split('/',3)[3] for i in range(6)]
    shop='s/'+ids['S']+'/'
    assert leads(7)==['money/B41/f/operating_expenses','production/PB2/f/record_yield',shop+'stock/S08/f/b04_dispatch_stock',shop+'sales/S12/f/commit_order','sales/B31',shop+'money/S13'],leads(7)
    every('business-home-day')
    # What a business need not do is said so, never stands in the way, and is not the main button while something else waits.
    day=[dict(no=8,key='expense',state='YOURS',task='VOUCHER',op='open_expense_voucher',site_id=ids['S'],waits_on=[]),
      dict(no=9,key='making',state='YOURS',task='SWITCH_ON',op='set_business_option',optional=True,waits_on=[]),
      dict(no=10,key='transfer',state='YOURS',task='SWITCH_ON',op='set_account_role',role_key='GOODS_IN_TRANSIT',waits_on=[]),
      dict(no=11,key='sale',state='YOURS',task='SELL',op='commit_order',site_id=ids['S'],waits_on=[]),
      dict(no=12,key='sale_back',state='LATER',after='sale',optional=True,waits_on=[]),dict(no=13,key='day_end',state='HELD',reason='SALE_POLICY_HELD',waits_on=[])]
    show=lambda value:(page.evaluate('h=>{world.home=h}',value),go('#/o'),go('#/b/'+ids['B']))      # opened again, the home is read again
    show(dict(home,steps=[day[1],day[0],*day[2:]]))
    expect(path.nth(0)).to_contain_text(said('ap.home.optional')+' · '+said('ap.home.switch.set_business_option'))
    expect(path.nth(1)).to_have_attribute('aria-current','step')
    expect(path.nth(1)).to_contain_text(said('ap.home.task.VOUCHER')); expect(path.nth(1)).not_to_contain_text(said('ap.home.optional'))
    expect(path.nth(2)).to_contain_text(said('ap.home.role',role=said('ap.role.GOODS_IN_TRANSIT'))); expect(path.nth(2)).not_to_contain_text(said('ap.home.task.SWITCH_ON'))
    expect(path.nth(3)).to_contain_text(said('ap.home.task.SELL'))
    expect(path.nth(5)).to_contain_text(said('ap.home.why.SALE_POLICY_HELD'))
    expect(app.locator('.ap-home .ap-buy-send')).to_have_count(1)
    assert 'GOODS_IN' not in app.inner_text()
    every('business-home-choice')
    assert leads(0)==['settings/B58/f/set_business_option',shop+'money/S13/f/open_expense_voucher','O23/'+ids['T']+'/f/set_account_role',shop+'sales/S12/f/commit_order','sales/B31','money/B40'],leads(0)
    # The other things to switch on, the customer's money, and the reasons nothing can be done about here.
    other=[dict(day[1],op='set_item_settings',optional=False),dict(day[3],task='SWITCH_ON',op='set_sales_settings'),dict(day[3],key='sale_back',task='TAKE_CASH',op='b04_record_cash_tender'),
      dict(day[5],reason='REVIEW_ROUTE_MISSING'),dict(day[5],key='bill',reason='BUSINESS_TIMEZONE_HELD'),dict(day[1],key='transfer',op='something_new')]
    show(dict(home,steps=other))
    for i,key in enumerate(('switch.set_item_settings','switch.set_sales_settings','task.TAKE_CASH','why.REVIEW_ROUTE_MISSING','why.BUSINESS_TIMEZONE_HELD','task.SWITCH_ON')): expect(path.nth(i)).to_contain_text(said('ap.home.'+key))
    expect(path.nth(0)).to_have_attribute('aria-current','step')
    # Money for a sale and money back open at that very sale: the counter of the shop, and the voucher.
    order='7'*8+'-7777-4777-8777-'+'7'*12
    show(dict(home,steps=[dict(day[3],task='TAKE_CASH',op='b04_record_cash_tender',order_id=order),dict(day[3],key='sale_back',task='GIVE_CASH',op='b04_record_verified_refund',order_id=order),
      dict(day[3],task='TAKE_CASH',op='b04_record_cash_tender',order_id='made up')]))
    expect(path.nth(1)).to_contain_text(said('ap.home.task.GIVE_CASH'))
    to=[path.nth(i).locator('a').first.get_attribute('href').split('/',3)[3] for i in range(3)]
    assert to==[shop+'sales/S12/f/b04_record_cash_tender/'+order,'sales/B31/f/sale/'+order,shop+'sales/S12/f/b04_record_cash_tender'],to
    # Only what one need not do is left: the way is done, and no step is pressed on anybody.
    show(dict(home,steps=[dict(day[0],state='DONE',optional=True),day[1],day[4]]))
    expect(app.locator('.ap-home')).to_contain_text(said('ap.home.allDone'))
    expect(path.nth(0)).not_to_contain_text(said('ap.home.optional')); expect(path.nth(1)).to_contain_text(said('ap.home.optional'))
    expect(app.locator('.ap-path-box')).not_to_have_attribute('open','')
    expect(app.locator('.ap-home .ap-buy-send')).to_have_count(0)
    # A shop that is not in the list is not made up: the page of the business opens.
    page.evaluate('h=>{world.home=h}',dict(home,steps=[dict(x,site_id=ids['Q']) for x in more])); go('#/o'); go('#/b/'+ids['B'])
    assert leads(0)==['money/B41/f/operating_expenses','production/PB2/f/record_yield','stock/B23/f/b04_dispatch_stock','sales/B31/f/commit_order','sales/B31','money/B40'],leads(0)
    # Everything done: the money stands first. Nothing in the lists means nothing, not unknown.
    done=[dict(x,state='DONE',give=None) for x in steps]
    show(dict(home,steps=done,entity_businesses=1,figures=dict(stock=[],owed=[],orders=dict(open=0,part_received=0,amounts=[]))))
    for key in ('ap.home.allDone','ap.home.stockNone','ap.home.owedNone','ap.home.ordersNone'): expect(app.locator('.ap-home')).to_contain_text(said(key))
    assert page.evaluate("document.querySelector('.ap-home').firstElementChild.className")=='ap-kpis'
    expect(app.locator('.ap-path-box')).not_to_have_attribute('open','')
    # Someone who is not the owner gets the steps and no figures, not a line that figures are missing.
    show(dict(home,figures=None)); expect(path).to_have_count(7); expect(app.locator('.ap-home .ap-kpis')).to_have_count(0); expect(app.locator('.ap-home')).not_to_contain_text(said('ap.empty'))
    # A rule that comes into force by itself keeps nobody waiting for a person, and the page moves on without a press when its moment has come.
    soon=[dict(key='price_rule',no=1,state='WAITING',task='START',waits_on=[],starts_at='2026-12-24T06:00:02.000Z'),*[dict(x,state='LATER',after='price_rule',give=None) for x in steps[1:]]]
    show(dict(home,as_of='2026-12-24T06:00:00.000Z',steps=soon))
    expect(path.first).to_contain_text(said('ap.home.startsSelf'))
    expect(path.first).not_to_contain_text(said('ap.home.waits')); expect(path.first).not_to_contain_text(said('ap.home.task.START'))
    before=page.evaluate("asked.filter(x=>x[0]==='business_home').length")
    page.evaluate('h=>{world.home=h}',dict(home,as_of='2026-12-24T06:00:04.000Z',steps=steps)); page.wait_for_timeout(1500)
    expect(path.first).to_contain_text(said('ap.home.startsSelf'))
    expect(path.first).to_contain_text(said('ap.home.state.DONE'),timeout=8000)
    page.wait_for_timeout(6000)
    assert page.evaluate("asked.filter(x=>x[0]==='business_home').length")==before+1      # read once more, not again and again
    # A read that fails then leaves what was there. A start that is days away is not waited for.
    show(dict(home,as_of='2026-12-24T06:00:00.000Z',steps=soon)); expect(path.first).to_contain_text(said('ap.home.startsSelf'))
    page.evaluate("world.home={status:503,body:{code:'unavailable'}}"); page.wait_for_timeout(6000)
    expect(path.first).to_contain_text(said('ap.home.startsSelf')); expect(app.locator('.ap-home [role=alert]')).to_have_count(0)
    show(dict(home,as_of='2026-12-24T06:00:00.000Z',steps=[dict(soon[0],starts_at='2027-02-24T06:00:00.000Z'),*soon[1:]]))
    before=page.evaluate("asked.filter(x=>x[0]==='business_home').length"); page.wait_for_timeout(6000)
    assert page.evaluate("asked.filter(x=>x[0]==='business_home').length")==before
    every('business-home-starts')
    # Only what starts by itself is said to: another wait that names nobody stays a wait.
    show(dict(home,steps=[dict(soon[0],task='REVIEW'),*soon[1:]]))
    expect(path.first).to_contain_text(said('ap.home.waits')); expect(path.first).not_to_contain_text(said('ap.home.startsSelf'))
    # An answer that is not this shape, or none, is said to be unread. No zero is made of it.
    for bad in (dict(status=403,body=dict(code='forbidden')),dict(home,steps=[dict(key='other',state='DONE')]),dict(home,as_of=None)):
        show(bad); expect(app.locator('.ap-home [role=alert]')).to_be_visible(); expect(app.locator('.ap-home .ap-kpi')).to_have_count(0)
    # A server without the read: the home stays as it was.
    page.evaluate("world.closed=['business_home'];front.connect(null);join()"); go('#/b/'+ids['B'])
    expect(app.locator('.ap-title')).to_be_visible(); expect(app.locator('.ap-home')).to_have_count(0)
    expect(app).to_contain_text(words['ap.kpi.money']['BN'])
    assert not errors,errors
    browser.close()
`],{stdio:'inherit'});
});
