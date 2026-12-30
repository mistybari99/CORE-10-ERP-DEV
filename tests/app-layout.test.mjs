// Exercise the actual app module with synthetic workspace replies. No network or signed-in account.
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';

test('S3 Chromium menu across phone, tablet and desktop in each language', () => {
  execFileSync('python3', ['-c', String.raw`
import os, sys, json, re
from pathlib import Path
from playwright.sync_api import sync_playwright
ops = json.loads(sys.argv[1])
catalog = dict(screens=dict(configuration=dict(authority=['ResolveEffectiveConfiguration'])),configuration_settings=ops['resolve_effective_configuration']['fields']['setting_key'],ops={k:v for k,v in ops.items() if v['outcome']=='SUPPORTED'}, explore=dict(ops={k:v for k,v in ops.items() if v['outcome']!='SUPPORTED'}))
business = '11111111-1111-4111-8111-111111111111'
internal = re.compile(r'\b(?:'+ '|'.join(json.loads(Path('web/preview-registry.json').read_text())['commands']) +
                      r')\b|[a-f0-9]{8}-[a-f0-9]{4}-|\bUTC\b|\w+_\w+|\d{4}-\d{2}-\d{2}T')
def check_visible(page):
    visible = page.inner_text('#app')
    match = internal.search(visible)
    assert not match,(page.url,match.group(),visible[:240])
def serve(route):
    name = route.request.url.split('/')[-1]
    if not name:
        html = Path('web/index.html').read_text().replace('src="/shell.js"', '')
        return route.fulfill(content_type='text/html',body=html)
    if name.endswith(('.css','.js','.json')):
        return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page = browser.new_page()
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda e: errors.append(e))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/b/'+business)
    page.evaluate("""async ([id,catalog]) => {
      const {mountApp} = await import('/app-main.js');
      window.front = mountApp(document.querySelector('#app'));
      window.connectAgain = () => front.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Demo'}],
        post:async op=>{if(catalog.ops[op]?.kind==='command'||catalog.explore.ops[op]) throw Error('unexpected command');return {status:200,body:op==='catalog'?catalog:{rows:op==='hierarchy'?
          [{kind:'BUSINESS',id,label:'নমুনা বেকারি',state:'ACTIVE',subkind:'T01'},
           {kind:'SITE',id:'22222222-2222-4222-8222-222222222222',parent_id:id,label:'Shop',state:'ACTIVE'},
           {kind:'SITE',id:'33333333-3333-4333-8333-333333333333',parent_id:id,label:'Second shop',state:'ACTIVE'}]:op==='items'?
           [{kind:'ITEM',id:'44444444-4444-4444-8444-444444444444',label:'নমুনা রুটি',state:'ACTIVE',created_at:'2026-10-01T14:00:00Z'},
            {kind:'UNIT',label:'Unit hidden'},...Array(1998).fill({kind:'BARCODE'})]:op==='parties'?
           [{id,name:'Customer',state:'ACTIVE',roles:['customer']},{id,name:'Supplier',state:'ACTIVE',roles:['supplier']}]:[]}}}});
      connectAgain();
    }""",[business,catalog])
    for profile in ('BN','ENG_BNG','EN'):
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        page.wait_for_selector('.ap-tiles')
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.locator('.ap-tabs a').count()==5
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (profile,width)
            assert page.evaluate("""[...document.querySelectorAll('#app a,#app button,#app input')].every(e=>{
              const r=e.getBoundingClientRect();return r.width>=44 && r.height>=44})"""), (profile,width)
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/{profile}-{width}.png")
        # Android-sized viewport, double default text size, keyboard and spoken names.
        enlarged=page.add_style_tag(content='html{font-size:200%}')
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('''()=>document.documentElement.scrollWidth<=innerWidth &&
                [...document.querySelectorAll('.ap-tab')].every(e=>e.getAttribute('aria-label') &&
                e.scrollWidth<=e.clientWidth+1 && e.clientHeight>=44)'''),(profile,width,'200%')
        enlarged.evaluate('e=>e.remove()')
        assert page.locator('.ap-directory').count()==0
        page.click('.ap-find')
        page.wait_for_selector('.ap-search')
        assert page.evaluate("document.activeElement.classList.contains('ap-search')")
        check_visible(page)
        # Translation metadata such as type=label is not searchable content.
        page.fill('.ap-search','label')
        assert page.locator('.ap-directory .ap-row').count()==0
        # A planned task is counted, not listed, until the person asks for planned tasks too.
        page.fill('.ap-search','cake')
        planned=page.locator('.ap-planned input')
        assert page.locator('.ap-directory .ap-row').count()==(1 if planned.is_checked() else 0)
        planned.check()
        for word in ('কেক','cake'):
            page.fill('.ap-search',word)
            assert page.locator('.ap-directory .ap-row').count()==1
        page.fill('.ap-search','কেক' if profile=='BN' else 'cake')
        assert page.locator('.ap-directory .ap-row').count()==1
        page.fill('.ap-search','')
        plans=page.evaluate("""async ids => (await import('/app-main.js')).MENU.filter(row=>ids.includes(row.id))
          .map(row=>[row.id,row.group.toLowerCase()])""", 'O17 O25 O26 O27 O29 B05 B31 B32 B33 B34 B38 B39 B45 B47 B48 B49 B50 B51 B53 B54 B56 B57 B59 S14 PB1 PB2 PB3 PB6 PB7 PR1 PR2 PR3 PP1 PP2 PP3 PRG PM1 PM2 PM3 PI1 PI2 PC1 PC2 PC3 PC4 PE1 PE2 PS1 PS2 PT1 PT2 PA1 PD1'.split())
        assert len(plans)==53
        # Audit, scenarios, sales, prices and recipes stop being plans as soon as the server has their list.
        opened=[key for key,op in (('O25','evidence_intents'),('O27','scenario_runs'),('B31','sales'),('B32','sales_setup'),('PB1','recipes'),('PB2','work_orders'),('PB3','transformations'),('PM2','release_work_order'),('PP1','transform_lot'),('PB5','stock_transfers')) if op in catalog['ops']]
        plans=[row for row in plans if row[0] not in opened]
        for key,group in plans:
            base='o/' if key.startswith('O') else 'b/'+business+'/'
            if key.startswith('S'): base+='s/22222222-2222-4222-8222-222222222222/'
            if key.startswith('P'): group='packs'
            page.goto('https://screen.invalid/#/'+base+group+'/'+key)
            page.wait_for_function("key=>document.querySelector('.ap-plan') && document.querySelector('.ap-bar').innerText.includes(key)",
                arg=json.loads(Path('web/app-locales.json').read_text())['messages']['ap.screen.'+key][profile])
            check_visible(page)
            assert not page.locator('.ap-page form').count()
            if key=='O29':
                for target in ('O06','O07'): assert page.locator('a[href$="/approvals/'+target+'"]').count()==1
            else:
                links=page.locator('.ap-plan-task')
                assert links.count()>0 and links.evaluate_all("els=>els.every(e=>e.href.includes('/f/') && e.innerText.trim())")
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(profile,key,width)
                if os.getenv('APP_SHOTS') and key in ('O29','B31','S14','PM2','PD1','PI2'):
                    page.screenshot(path=f"{os.environ['APP_SHOTS']}/{key}-{profile}-{width}.png")
        page.goto('https://screen.invalid/#/b/'+business+'/packs/PB4')
        page.wait_for_selector('.ap-context')
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('''()=>{
                const box = key => document.querySelector(key).getBoundingClientRect()
                return box("header").bottom <= box(".ap-bar").top &&
                    box("header").bottom >= box(".ap-context").bottom &&
                    box(".ap-context").right <= box(".ap-find").left &&
                    box(".ap-context").height >= 44 && document.documentElement.scrollWidth <= innerWidth
            }'''), (profile,width)
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/header-{profile}-{width}.png")
        for code,action,shot in [('PB1','PublishRecipeBOM','recipe'),('PB2','ReleaseWorkOrder',None),('PB3','TransformLot',None),
                                 ('PB4','b04_trace_lot_genealogy',None),('PB4','enable_tracking',None),
                                 ('PB5','b04_dispatch_stock','dispatch'),('PB5','b04_confirm_receipt',None),
                                 ('PB6','CommitOrder','cake'),('PB6','RecordDelivery',None),('PB6','AuthorizeRemedy',None),
                                 ('PB7','CompleteTrial',None)]:
            if code in opened or action in catalog['ops']: continue      # the page itself: app-recipe-page, app-making, app-change-goods and app-transfer
            page.goto('https://screen.invalid/#/b/'+business+'/packs/'+code)
            page.click('a[href$="/f/'+action+'"]')
            page.wait_for_selector('.ap-sheet')
            assert page.locator('.ap-sheet fieldset').count()==4
            if code=='PB6' and action=='CommitOrder':
                page.select_option('#ap-field-0',label='Customer')
                assert page.locator('#ap-field-0 option').count()==2
            if action in ('PublishRecipeBOM','ReleaseWorkOrder'):
                page.select_option('.ap-sheet select:has(option[value^="44444444"])',index=1)
            check_visible(page)
            for width in (320,360,390,411,768,1024,1280,1440):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth')
                if shot and width in (390,1280) and os.getenv('APP_SHOTS'):
                    page.screenshot(path=f"{os.environ['APP_SHOTS']}/{shot}-{profile}-{width}.png")
            page.click('.ap-sheet [type=submit]')
            page.wait_for_selector('.ap-sheet [role=status]')
            check_visible(page)
        page.goto('https://screen.invalid/#/b/'+business+'/money/B42/f/b04_post_journal')
        page.wait_for_selector('.ap-sheet')
        assert ('ডেবিট ও ক্রেডিটের বিবরণ' if profile=='BN' else 'Debit and credit entries') in page.inner_text('.ap-sheet')
        for task in ('buying/B15/f/b04_record_purchase_request','sales/B31/f/CommitOrder'):
            page.goto('https://screen.invalid/#/b/'+business+'/'+task)
            page.wait_for_selector('.ap-sheet')
            assert page.locator('.ap-sheet fieldset').count()==4
            for width in (320,360,390,411,768,1024,1280,1440):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth'), (profile,width,task)
                assert page.eval_on_selector('.ap-sheet','s=>s.querySelector("form").clientWidth >= s.clientWidth-40')
                assert page.evaluate('''[...document.querySelectorAll('.ap-sheet input,.ap-sheet select,.ap-sheet button,.ap-sheet a')].every(e=>{
                  const r=e.getBoundingClientRect();return r.width>=44 && r.height>=44})''')
                if width in (390,1280) and os.getenv('APP_SHOTS') and 'buying' in task:
                    page.screenshot(path=f"{os.environ['APP_SHOTS']}/form-{profile}-{width}.png")
            visible = page.inner_text('.ap-sheet')
            assert task.split('/')[-1] not in visible and business not in visible and 'UTC' not in visible
            page.click('.ap-sheet [type=submit]')
            page.wait_for_selector('.ap-sheet [role=status]')
            assert len(page.inner_text('.ap-sheet [role=status]'))>30
            check_visible(page)
            page.goto('https://screen.invalid/#/b/'+business)
            page.wait_for_selector('.ap-tiles')
        page.goto('https://screen.invalid/#/b/'+business+'/setup/B02')
        page.wait_for_selector('.ap-type[open]')
        check_visible(page)
        assert page.locator('.ap-type').count()==12
        assert page.locator('.ap-type[open] a[href$="/packs/PB1"]').count()==1
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/setup-{profile}-{width}.png")
        page.goto('https://screen.invalid/#/o')
        page.wait_for_selector('.ap-kpi[href$="/system/O19"]')
        check_visible(page)
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/board-{profile}-{width}.png")
        page.goto('https://screen.invalid/#/b/'+business+'/items/B06/f/items')
        page.wait_for_selector('.ap-rows a[href$="/44444444-4444-4444-8444-444444444444"]')
        assert 'Unit hidden' not in page.inner_text('#app')
        messages = json.loads(Path('web/app-locales.json').read_text())['messages']
        assert page.locator('.ap-bound').count()==1
        assert messages['ap.list.bound'][profile] in page.inner_text('#app')
        page.fill('.ap-search','no such match')
        assert messages['ap.fig.cappedUnknown'][profile] in page.inner_text('.ap-rows')
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/limit-{profile}-{width}.png")
        page.goto('https://screen.invalid/#/b/'+business+'/items/B06/f/items/55555555-5555-4555-8555-555555555555')
        page.get_by_text(messages['ap.fig.cappedUnknown'][profile],exact=True).wait_for()
        page.goto('https://screen.invalid/#/b/'+business+'/items/B06/f/items')
        page.click('.ap-rows a')
        page.wait_for_selector('.ap-details')
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert 'নমুনা রুটি' in page.inner_text('#app')
            assert '44444444' not in page.inner_text('#app') and '2026-10' not in page.inner_text('#app')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/record-{profile}-{width}.png")
        page.goto('https://screen.invalid/#/b/'+business)
        page.wait_for_selector('.ap-tiles')
        for width in (390,1280):
            page.set_viewport_size(dict(width=width,height=844))
            for code,op,record in [('B06','items','নমুনা রুটি'),('B10','parties','Customer'),('B11','parties','Supplier')]:
                page.goto('https://screen.invalid/#/b/'+business+'/'+op+'/'+code)
                page.wait_for_selector('.ap-tools .ap-add')
                page.get_by_text(record,exact=True).wait_for()
                assert page.locator('.ap-extra:not([open])').count()==1
                assert page.locator('.ap-add').get_attribute('href').endswith('/f/register_'+('item' if code=='B06' else 'party'))
                page.click('.ap-extra summary')
                assert page.locator('.ap-extra a:visible').count()>0
                page.click('.ap-extra summary')
                if code=='B06':
                    if os.getenv('APP_SHOTS'):
                        page.screenshot(path=f"{os.environ['APP_SHOTS']}/products-{profile}-{width}.png")
                    page.click('.ap-page > .ap-rows a')
                    page.wait_for_selector('.ap-details')
                    page.click('.ap-back')
                    page.wait_for_selector('.ap-add')
                else:
                    page.fill('.ap-search','absent')
                    assert messages['ap.empty'][profile] in page.inner_text('.ap-page > .ap-rows')
                    assert page.locator('.ap-add').is_visible()
                    page.locator('.ap-tools a[href$="/f/parties"]').click()
                    for party in ('Customer','Supplier'):
                        page.locator('.ap-party').get_by_text(party,exact=True).wait_for()
                check_visible(page)
            page.goto('https://screen.invalid/#/b/'+business)
            page.wait_for_selector('.ap-tiles')
    # Keep exercising refusal when the database starts admitting root members.
    page.goto('https://screen.invalid/#/o')
    page.evaluate('''([id,catalog])=>{
      front.connect(null);
      front.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT'}],post:async op=>
        ['hierarchy','reviews'].includes(op) ? {status:403,body:{code:'not_authorized'}} :
        {status:200,body:op==='catalog'?catalog:{rows:[]}}});
    }''',[business,catalog])
    for profile in ('BN','ENG_BNG','EN'):
        page.evaluate('p=>front.setProfile(p)',profile)
        for width in (390,1280):
            page.set_viewport_size(dict(width=width,height=844))
            for path in ('#/o','#/o/business/O02'):
                page.goto('https://screen.invalid/'+path)
                page.get_by_text(messages['ap.pending.businesses'][profile],exact=True).wait_for()
                if path=='#/o': page.get_by_text(messages['ap.pending.reviews'][profile],exact=True).wait_for()
                assert messages['ap.readPending'][profile] in page.inner_text('#app')
                assert 'অনুমতি নেই' not in page.inner_text('#app')
                check_visible(page)
    page.evaluate('front.connect(null)')
    page.goto('https://screen.invalid/#/b/'+business)
    page.evaluate('connectAgain()')
    page.click('.ap-tile[href$="/items"]')
    page.click('a[href$="/items/B06"]')
    page.wait_for_selector('a[href$="/f/register_item"]')
    page.goto('https://screen.invalid/#/b/'+business+'/s')
    page.click('a[href$="/f/create_site"]')
    page.click('.ap-back')
    page.wait_for_url('**/s')
    page.click('a[href$="/22222222-2222-4222-8222-222222222222"]')
    page.click('a[href$="/f/pause_site"]')
    context = page.locator('.ap-sheet fieldset').first
    assert 'Shop' in context.inner_text() and 'Second shop' not in context.inner_text()
    assert context.locator('select:enabled').count()==0
    page.click('.ap-back')
    page.wait_for_selector('a[href$="/f/pause_site"]')
    page.goto('https://screen.invalid/#/o')
    page.click('[data-tab=approvals]')
    page.wait_for_selector('a[href$="/approvals/O06"]')
    page.evaluate("""async ([id,catalog])=>{
      front.connect(null);
      window.writes=[];
      catalog.screens.items={ops:['register_item']};
      catalog.screens.parties={ops:['register_party']};
      window.demoSession={workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Demo'}],
        post:async (op,body)=>{
          if(op==='catalog')return {status:200,body:catalog};
          if(op==='my_authority')return {status:200,body:{rows:body.input.actions.map(action_key=>({action_key,allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}))}};
          if(catalog.ops[op]?.kind==='command'){
            writes.push([op,body]);await new Promise(resolve=>window.completeWrite=resolve);return {status:200,body:{status:'COMMITTED',receipt:{}}};
          }
          if (op==='parties' && window.waitList) await new Promise(resolve=>window.completeList=resolve);
          if (op==='hierarchy' && window.waitPicker) await new Promise(resolve=>window.completePicker=resolve);
          const rows=op==='hierarchy'?[{kind:'BUSINESS',id,label:'Demo',state:'ACTIVE'}]:op==='status'?
            [{...body,synthetic:true,synthetic_scope:true,environment_kind:'DEMO',production_allowed:false,
              outbound_allowed:false,operational_activation:false}]:[];
          return {status:200,body:{rows}};
        }};
      front.connect(demoSession);
    }""",[business,catalog])
    for profile in ('BN','ENG_BNG','EN'):
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        if profile=='BN':
            page.evaluate('window.waitList=true')
            page.goto('https://screen.invalid/#/b/'+business+'/parties/B10')
            page.wait_for_function('!!window.completeList')
            page.goto('https://screen.invalid/#/b/'+business+'/parties/B11')
            page.evaluate('completeList()')
        for width in (390,1280):
            page.set_viewport_size(dict(width=width,height=844))
            page.goto('https://screen.invalid/#/b/'+business+'/parties/B11')
            page.get_by_text(messages['ap.empty'][profile],exact=True).first.wait_for()
            assert page.locator('.ap-add').is_visible()
        page.goto('https://screen.invalid/#/b/'+business+'/business/f/create_site')
        page.wait_for_selector('#ap-input-site_name')
        page.select_option('.ap-sheet select',index=1)
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/site-{profile}-{width}.png")
        if profile!='EN':
            page.click('.ap-back')
            page.wait_for_selector('#language')
    page.fill('#ap-input-site_name','Test branch')
    page.select_option('#ap-input-site_kind','SHOP')
    page.fill('#ap-input-site_code','test')
    page.fill('#ap-input-effective_from','2026-12-20T12:30')
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function('typeof window.completeWrite === "function"')
    page.evaluate('front.connect(demoSession)')
    page.evaluate('completeWrite()')
    page.wait_for_selector('.ap-sheet [role=status]')
    writes = page.evaluate('writes')
    assert len(writes)==1 and writes[0][0]=='create_site'
    assert writes[0][1]['input']['business_id']==business
    # A successful submission must not strand a second form waiting on its picker.
    page.click('.ap-back')
    page.wait_for_selector('a[href$="/f/create_site"]')
    page.click('a[href$="/f/create_site"]')
    page.wait_for_selector('#ap-input-site_name')
    page.select_option('.ap-sheet select',index=1)
    page.select_option('#ap-input-site_kind','SHOP')
    for field,value in [('site_name','Another branch'),('site_code','second'),('effective_from','2026-12-21T10:30')]:
        page.fill('#ap-input-'+field,value)
    page.evaluate('window.completeWrite=null')
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function('typeof window.completeWrite === "function"')
    page.evaluate('window.waitPicker=true')
    page.goto('https://screen.invalid/#/b/'+business+'/setup/B03/f/create_site')
    page.wait_for_function('typeof window.completePicker === "function"')
    page.evaluate('completeWrite()')
    page.evaluate('completePicker()')
    page.wait_for_selector('#ap-input-site_name')
    page.evaluate("""()=>{
      window.waitPicker=false;
      const old=demoSession.post;
      demoSession.post=(op,body)=>op==='items'?
        Promise.resolve({status:200,body:{rows:[{kind:'UNIT',id:'55555555-5555-4555-8555-555555555555',code:'kg',label:'kg',state:null}]}}):
        old(op,body);
    }""")
    for profile in ('BN','ENG_BNG','EN'):
        page.goto('https://screen.invalid/#/b/'+business)
        page.wait_for_selector('.ap-tiles')
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        page.goto('https://screen.invalid/#/b/'+business+'/items/B06/f/register_item')
        page.wait_for_selector('#ap-input-base_uom_id')
        page.select_option('#ap-input-base_uom_id',index=1)
        for width in (320,360,390,768,1280):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth')
            assert '55555555' not in page.inner_text('.ap-sheet')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/item-{profile}-{width}.png")
    page.fill('#ap-input-item_name','Synthetic flour')
    page.select_option('#ap-input-item_kind','GOODS')
    page.evaluate('window.completeWrite=null')
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function('typeof window.completeWrite === "function"')
    page.evaluate('completeWrite()')
    assert page.evaluate('writes.at(-1)[1].input')==dict(item_name='Synthetic flour',item_kind='GOODS',base_uom_id='55555555-5555-4555-8555-555555555555')
    page.evaluate("""()=>{
      const old=demoSession.post;
      demoSession.post=async(op,body)=>{
        if(op==='forms')return {status:200,body:{rows:['BOOLEAN','REFERENCE'].map((kind,i)=>({
          kind:'FORM',id:'paper',form_hash:'hash',can_capture:true,in_force:true,fields:[
            {key:'title',kind:'TEXT',sensitive:false,required:true},{key:'flag',kind,sensitive:false,required:i===1},
            {key:'quantity',kind:'INTEGER',sensitive:false,required:false},{key:'price',kind:'DECIMAL',sensitive:false,required:false}]
        }))}};
        if(op==='capture_occurrence'){writes.push([op,body]);return {status:200,body:{status:'REPLAYED',receipt:{state:'CONFLICT'}}}}
        if(op==='duplicates')return {status:200,body:{rows:[{id:'66666666-6666-4666-8666-666666666666',state:'OPEN',can_resolve:true,
          first_at:'2026-06-15T01:00:00Z',second_at:'2026-06-16T03:00:00Z',first_origin:'ORIGIN_CODE'}]}};
        return old(op,body);
      }
    }""")
    page.goto('https://screen.invalid/#/b/'+business+'/capture/B13/f/capture_occurrence')
    target='.ap-sheet fieldset >> nth=0 >> select'
    for profile in ('BN','ENG_BNG','EN'):
        page.evaluate('p=>front.setProfile(p)',profile)
        page.select_option(target,index=1)
        page.fill('#ap-input-origin_id','source')
        page.fill('#ap-input-occurred_at','2026-06-15T01:00')
        page.fill('#ap-input-fact0','রুটি ১২')
        page.fill('#ap-input-fact2','১২')
        page.fill('#ap-input-fact3','১,৫')
        before=page.evaluate('writes.length')
        page.click('.ap-sheet [type=submit]')
        assert page.evaluate('writes.length')==before and page.evaluate('document.activeElement.id')=='ap-input-fact3'
        page.fill('#ap-input-fact3','১২.৫০')
        for width in (390,1280):
            page.set_viewport_size(dict(width=width,height=844))
            page.locator('#ap-input-fact3').scroll_into_view_if_needed()
            assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth')
            if os.getenv('APP_SHOTS'): page.screenshot(path=f"{os.environ['APP_SHOTS']}/digits-{profile}-{width}.png")
    page.click('.ap-sheet [type=submit]')
    page.get_by_text('Possible duplicate.',exact=False).first.wait_for()
    assert page.evaluate('writes.at(-1)[1].input.values')==[dict(key='title',kind='TEXT',value='রুটি ১২'),
        dict(key='quantity',kind='INTEGER',value=12),dict(key='price',kind='DECIMAL',value='12.50')]
    page.click('.ap-sheet .ap-back')
    page.wait_for_selector('.ap-add')
    page.click('.ap-add')
    page.select_option(target,index=2)
    assert page.is_disabled('.ap-sheet [type=submit]')
    page.select_option(target,index=1)
    page.fill('#ap-input-origin_id','source')
    page.fill('#ap-input-occurred_at','2026-06-15T01:00')
    page.fill('#ap-input-fact0','Bread')
    page.click('.ap-sheet [type=submit]')
    page.get_by_text('Possible duplicate.',exact=False).first.wait_for()
    assert page.evaluate('writes.at(-1)[1].input.values')==[dict(key='title',kind='TEXT',value='Bread')]
    page.goto('https://screen.invalid/#/b/'+business+'/capture/B14/f/resolve_duplicate')
    page.wait_for_selector('#ap-input-confirm')
    page.select_option(target,index=1)
    summary=page.inner_text('.ap-sheet')
    assert '15' in summary and '16' in summary and 'ORIGIN_CODE' not in summary and 'permanent' in summary,summary
    page.evaluate("""()=>{
      const old=demoSession.post;
      demoSession.post=async(op,body)=>op==='treasury'?{status:200,body:{rows:[
        {kind:'COMMITMENT',id:'private',state:'RESERVED',amount:'400',remaining:'201.25',currency:'BDT'}
      ]}}:op==='b04_books'?{status:200,body:{rows:[{kind:'ENTITY',id:'private_company',label:'Example Bakery'},...[true,false].map(mine=>({
        kind:'APPROVAL',action_key:'DefineFiscalPeriod',state:'APPROVED',used:false,mine,review_id:'private_review',
        entity_id:'private_company',starts_on:'2026-04-01',ends_on:'2027-03-31'
      }))]}}:old(op,body)
    }""")
    for profile in ('BN','ENG_BNG','EN'):
        page.goto('https://screen.invalid/#/o')
        page.wait_for_selector('#language')
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        page.goto('https://screen.invalid/#/o/money/O23/'+business+'/f/b04_define_fiscal_period')
        page.wait_for_selector('.ap-sheet select')
        assert 'Example Bakery' in page.locator('.ap-sheet select option').nth(1).text_content()
        assert page.locator('.ap-sheet select option').count()==2
        page.select_option('.ap-sheet select',index=1)
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth')
            assert 'private_' not in page.inner_text('.ap-sheet')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/period-{profile}-{width}.png")
    page.evaluate('window.completeWrite=null')
    page.click('.ap-sheet [type=submit]')
    page.wait_for_function('typeof window.completeWrite === "function"')
    page.evaluate('completeWrite()')
    assert page.evaluate('writes.at(-1)[1].input')==dict(review_id='private_review',entity_id='private_company',starts_on='2026-04-01',ends_on='2027-03-31')
    page.goto('https://screen.invalid/#/o/money/O22/'+business+'/f/release_commitment')
    page.wait_for_selector('#ap-input-confirm')
    values=page.locator('.ap-sheet select option').all_text_contents()
    assert '৳201.25' in values[1] and '400' not in values[1],values
    page.evaluate("""()=>{
      const old=demoSession.post;
      demoSession.post=async(op,body)=>{
        const reply = rows => ({status:200,body:{rows},date:'2026-12-20T04:00:00Z'});
        if(op==='work_context')return {...reply([{kind:'CURRENT',scope_kind:'LOCATION',scope_id:'selected',label:'WH-01'}]),
          date:window.missingDate?null:'2026-12-20T04:00:00Z'};
        if(op==='my_authority')return reply([{action_key:'ResolveEffectiveConfiguration',allowed:!window.denied}]);
        if(op==='configuration')return reply(['other','selected'].map(scope_id=>({scope_id,id:body.tenant_id,attribute_key:'private_ref',version:2})));
        if(op==='resolve_effective_configuration'){
          window.lookupBody=body;
          return reply([{state:'ACTIVE',setting_key:body.input.setting_key,reason_keys:[]}])
        }
        return old(op,body)
      }
    }""")
    for profile in ('BN','ENG_BNG','EN'):
        page.goto('https://screen.invalid/#/o')
        page.wait_for_selector('#language')
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        page.goto('https://screen.invalid/#/b/'+business+'/settings/B58/f/resolve_effective_configuration')
        page.select_option('#ap-setting','attribute.schema')
        page.select_option('#ap-attribute',index=1)
        assert page.locator('#ap-attribute option').count()==2
        page.check('.ap-sheet input[type=checkbox]')
        page.click('.ap-sheet button[type=submit]')
        assert page.evaluate('lookupBody.scope_id')=='selected'
        assert page.evaluate('lookupBody.input.selectors')==[dict(kind=k,record_ref=business) for k in ('attribute_key','entity_kind')]
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.eval_on_selector('.ap-sheet','s=>s.scrollWidth<=s.clientWidth')
            visible=page.inner_text('.ap-sheet')
            assert all(x not in visible for x in ('WH-01','attribute.schema','private_ref','2026-12-20T','ResolveEffectiveConfiguration'))
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/settings-{profile}-{width}.png")
        page.select_option('#ap-setting','tracking.dimension')
        assert page.is_disabled('.ap-sheet [type=submit]')
    page.evaluate('window.denied=true')
    page.goto('https://screen.invalid/#/o/settings/O15/'+business+'/f/resolve_effective_configuration')
    page.wait_for_selector('#ap-setting')
    page.select_option('#ap-setting','accounting.chart')
    assert page.is_disabled('.ap-sheet [type=submit]')
    page.evaluate('window.denied=false;window.missingDate=true')
    page.goto('https://screen.invalid/#/b/'+business+'/settings/B58/f/resolve_effective_configuration')
    page.select_option('#ap-setting','accounting.chart')
    assert page.is_disabled('.ap-sheet [type=submit]')
    assert '1970' not in page.inner_text('.ap-sheet')
    for bad in [{},[None],['x','x'],[' '],[]]:
        page.evaluate('''async bad=>{
          const cat=(await demoSession.post('catalog')).body;
          window.realKeys ??= cat.configuration_settings;
          cat.configuration_settings=bad;
          front.connect(null);
          front.connect(demoSession);
        }''',bad)
        page.wait_for_selector('.ap-sheet .ap-note[role='+('status' if bad==[] else 'alert')+']')
        assert not page.locator('#ap-setting, .ap-sheet [type=submit]').count()
    page.evaluate('''async ()=>{
      (await demoSession.post('catalog')).body.configuration_settings=realKeys;
      front.connect(null);
      front.connect(demoSession);
    }''')
    page.wait_for_selector('#ap-setting')
    page.goto('https://screen.invalid/#/o/people/O10/'+business+'/f/my_authority')
    page.wait_for_selector('.ap-rows .ap-card')
    check_visible(page)
    page.goto('https://screen.invalid/#/o/system/O19')
    page.wait_for_selector('.ap-rows')
    check_visible(page)
    for profile in ('BN','ENG_BNG','EN'):
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        check_visible(page)
        for width in (320,360,390,411,768,1024,1280,1440):
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=f"{os.environ['APP_SHOTS']}/ux-{profile}-{width}.png")
    # Proposed #237 contracts. Only these synthetic replies supply numbers in this test.
    page.evaluate("""([id,catalog])=>{
      front.connect(null);
      const site='22222222-2222-4222-8222-222222222222';
      const reports=['receipts','stock_on_hand','journals','trial_balance'];
      for(const op of reports)catalog.ops[op]={kind:'read',outcome:'SUPPORTED'};
      window.reportCalls=[];
      front.connect({workspaces:[{tenant_id:id,scope_id:id,scope_kind:'TENANT',name:'Demo'}],post:async(op,body)=>{
        if(reports.includes(op)){
          reportCalls.push([op,body.input]);
          if(window.refuse)return {status:403,body:{code:'not_authorized'}};
          return {status:200,body:{as_of:'2026-12-21T09:10:00Z',complete:!window.partial,rows:[{
            business_id:window.wrong ? site : id,site_id:site,item_label:'Rice',site_label:'North',unit:'kg',quantity:'120.50',
            document_label:'Receipt 42',account_label:'Cash',received_on:'2024-12-21',posted_on:'2025-12-21',
            debit:'9007199254740993.50',credit:'0.00',currency:'BDT'}]}};
        }
        if(op!='catalog' && catalog.ops[op]?.kind!=='read')throw Error('unexpected operation');
        return {status:200,body:op==='catalog'?catalog:{rows:op==='hierarchy'?
          [{kind:'BUSINESS',id,label:'Demo',state:'ACTIVE'},{kind:'SITE',id:site,parent_id:id,label:'North',state:'ACTIVE'}]:[]}};
      }});
    }""",[business,catalog])
    site='22222222-2222-4222-8222-222222222222'
    root='https://screen.invalid/#/b/'+business+'/'
    for profile in ('BN','ENG_BNG','EN'):
        page.select_option('#language',profile)
        page.evaluate('p=>front.setProfile(p)',profile)
        for path,op in [('buying/B18','receipts'),('stock/B22','stock_on_hand'),('money/B42','journals'),
                        ('reports/B46','trial_balance'),('s/'+site+'/stock/S06','stock_on_hand'),('s/'+site+'/stock/S07','receipts')]:
            page.goto(root+path)
            page.wait_for_selector('.ap-report-row')
            assert page.evaluate('reportCalls.at(-1)')==[op,{'business_id':business,**({'site_id':site} if path.startswith('s/') else {})}]
            visible=page.inner_text('.ap-report')
            assert messages['ap.mstate.LIVE'][profile] in page.inner_text('.ap-company')
            rendered=visible.translate(str.maketrans('০১২৩৪৫৬৭৮৯','0123456789')).replace(',','')
            assert ('2024' in rendered)==(op=='receipts')
            assert ('2025' in rendered)==(op=='journals')
            assert ('9007199254740993.50' if op in ('journals','trial_balance') else '120.50') in rendered
            check_visible(page)
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                if os.getenv('APP_SHOTS'):
                    page.screenshot(path=f"{os.environ['APP_SHOTS']}/{path.split('/')[-1]}-{profile}-{width}.png")
    page.evaluate('window.wrong=true')
    page.goto(root+'stock/B22')
    page.wait_for_selector('.ap-report [role=alert]')
    assert 'Rice' not in page.inner_text('#app')
    page.evaluate('window.wrong=false;window.partial=true')
    page.goto(root+'buying/B18')
    page.wait_for_selector('.ap-report-row')
    assert messages['ap.list.bound']['EN'] in page.inner_text('.ap-report')
    page.evaluate('window.refuse=true')
    page.goto(root+'stock/B22')
    page.wait_for_selector('.ap-report .ap-pending')
    assert 'Rice' not in page.inner_text('#app')
    # An extra tenant segment on a shared page cannot certify an unverified second workspace.
    page.evaluate("""([id,catalog])=>{
      front.connect(null);
      const other='33333333-3333-4333-8333-333333333333';
      front.connect({workspaces:[id,other].map(tenant_id=>({tenant_id,scope_id:tenant_id,scope_kind:'TENANT',name:'Demo'})),
        post:async(op,body)=>({status:200,body:op==='catalog'?catalog:{rows:op==='hierarchy'?
          [{kind:'BUSINESS',id:body.tenant_id,label:body.tenant_id===id?'First shop':'Other shop',state:'ACTIVE'}]:
          op==='status'?[{...body,synthetic:body.tenant_id===id,environment_kind:'DEMO',synthetic_scope:true,
          production_allowed:false,outbound_allowed:false,operational_activation:false}]:[]}})});
    }""",[business,catalog])
    page.goto('https://screen.invalid/#/o/business/O02/'+business)
    page.get_by_text('Other shop',exact=True).wait_for()
    assert not page.locator('#app [data-environment=DEMO]').count()
    page.goto('https://screen.invalid/#/b/'+business)
    page.locator('#app [data-environment=DEMO]').wait_for()
    assert not errors, errors
    browser.close()
`, JSON.stringify(CONSOLE_OPS)], { timeout: 90000 });
});
