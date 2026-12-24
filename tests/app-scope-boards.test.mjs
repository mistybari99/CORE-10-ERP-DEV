import {execFileSync} from 'node:child_process';
import test from 'node:test';

test('Owner, business and site measures use the current workspace and server time only',()=>{
  execFileSync('python3',['-c',String.raw`
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    route.fulfill(path='web/'+name)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate("""async ()=>{
      const {mountApp}=await import('/app-main.js');
      const app=window.front=mountApp(document.querySelector('#app'));
      await app.setProfile('BN');
      window.calls=[];
      const tenants=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
      window.start=mode=>{
        app.connect(null);
        app.connect({workspaces:tenants.map((tenant_id,i)=>({tenant_id,scope_id:tenants[1-i],scope_kind:'TENANT',name:['নদী','সাগর'][i]})),
          post:async(op,{tenant_id,scope_id,input})=>{
            if(op==='catalog') return {status:200,body:{ops:{owner_board:{kind:'read',outcome:mode==='held'?'HELD':'SUPPORTED'}}}};
            calls.push([op,tenant_id,scope_id,input]);
            if(mode==='denied') return {status:403,body:{code:'not_authorized'}};
            const measure=value=>({available:true,value});
            const missing={available:false,value:null};
            return {status:200,body:{tenant_id,scope_id:mode==='wrong'?tenant_id:scope_id,business_id:null,site_id:null,
              as_of:mode==='date'?null:'2026-01-02T15:47:00+00:00',measures:{
                businesses:measure(2),sites:measure(tenants[0]===tenant_id?7:9),active_sites:measure(0),
                locations:mode==='bad'?measure(-1):missing,stock:missing,money:missing,daily_sales:missing,tasks:missing}}};
          }});
      };
      start('held');
    }""")
    page.wait_for_selector('.ap-kpis')
    assert not page.evaluate('calls')
    page.evaluate("start('live')")
    panel=page.locator('.ap-board-report')
    panel.nth(1).locator('time').wait_for()
    assert page.evaluate("calls.length===2 && calls.every(([op,t,s,i])=>op==='owner_board' && t!==s && !Object.keys(i).length)")
    words=json.loads(Path('web/app-locales.json').read_text())['messages']
    shown=lambda key,lang:page.locator('.ap-kpi-label').all_inner_texts().count(words[key][lang])
    for lang in ['BN','ENG_BNG','EN']:
        page.evaluate('lang=>front.setProfile(lang)',lang)
        # One count per company, from the server. The list's own count is not put beside it.
        assert shown('ap.kpi.businesses',lang)==2 and shown('ap.kpi.sites',lang)==2
        for width in [320,360,390,768,1280]:
            page.set_viewport_size({'width':width,'height':850})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            for i in range(2):
                text=panel.nth(i).inner_text()
                assert ('এখনো তথ্য নেই' if lang=='BN' else 'No data yet') in text
                assert ('২১:৪৭' if lang=='BN' else '9:47' if lang=='EN' else '21:47') in text,text
                assert panel.nth(i).locator('.ap-kpi-n').all_text_contents()==([ '২','৭৯'[i],'০'] if lang=='BN' else ['2','79'[i],'0'])
                assert '11111111' not in text and 'owner_board' not in text
            if width in (390,1280) and os.getenv('APP_SHOTS'):
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'owner267-{lang}-{width}.png'))
    for mode in ['denied','wrong','bad','date']:
        page.evaluate('mode=>start(mode)',mode)
        panel.nth(1).locator('[role=alert]').wait_for()
        assert not panel.locator('.ap-kpi-n,time').count()
        assert shown('ap.kpi.businesses','EN')==1
    page.evaluate("""()=>{
      const business='33333333-3333-4333-8333-333333333333',site='44444444-4444-4444-8444-444444444444';
      window.businessHash='#/b/'+business;
      window.siteHash=businessHash+'/s/'+site;
      front.connect(null);
      window.placeCalls=[];
      front.connect({workspaces:[{tenant_id:business,scope_id:site,scope_kind:'TENANT'}],
        post:async(op,{tenant_id,scope_id,input})=>{
          const read={kind:'read',outcome:'SUPPORTED'};
          if(op==='catalog') return {status:200,body:{ops:{business_board:read,site_board:read,hierarchy:read}}};
          if(op==='hierarchy') return {status:200,body:{rows:[
            {kind:'BUSINESS',id:business,label:'নদী',state:'ACTIVE',subkind:'T01'},
            {kind:'SITE',id:site,parent_id:business,label:'শাখা',state:'ACTIVE'}]}};
          placeCalls.push(op);
          const scoped=op==='site_board';
          if(input.business_id!==business || input.site_id!==(scoped?site:undefined)) throw Error('scope');
          const n=value=>({available:true,value});
          return {status:200,body:{tenant_id,scope_id,business_id:business,site_id:scoped&&!window.mismatch?site:null,
            as_of:'2026-01-02T09:13:00Z',measures:{sites:n(1),active_sites:n(1),locations:n(scoped?4:6)}}};
        }});
    }""")
    for kind in ['business','site']:
        page.evaluate('kind=>location.hash=window[kind+"Hash"]',kind)
        page.wait_for_function("n=>document.querySelector('.ap-board-report .ap-kpi-n')?.textContent===n",arg='1' if kind=='business' else '4')
        for lang in ['BN','ENG_BNG','EN']:
            page.evaluate('lang=>front.setProfile(lang)',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size({'width':width,'height':850})
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                assert panel.locator('a.ap-kpi').last.inner_text().endswith(('৬' if kind=='business' else '৪') if lang=='BN' else ('6' if kind=='business' else '4'))
                assert ('১৫:১৩' if lang=='BN' else '3:13' if lang=='EN' else '15:13') in panel.inner_text()
                if width in (390,1280) and os.getenv('APP_SHOTS'):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{kind}267-{lang}-{width}.png'))
    assert page.evaluate('placeCalls')==['business_board','site_board']
    page.evaluate('window.mismatch=true')
    panel.locator('.ap-again').click()
    panel.locator('[role=alert]').wait_for()
    assert not panel.locator('.ap-kpi-n,time').count()
    assert not errors,errors
    browser.close()
`],{stdio:'inherit'});
});
