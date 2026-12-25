import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {workflowGroups,menuFor} from '../web/app-main.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

test('Profile steps resolve only to the native menu of that business or its owner and sites',()=>{
  for(const type of ['T01','T04']) {
    const all=['o','b','s'].flatMap(level=>menuFor(level,type).map(x=>x.id));
    const ids=workflowGroups(type).flatMap(([,ids])=>ids);
    for(const id of ids) assert.ok(all.includes(id),id);
    for(const id of 'B06 B08 B09 B11 B15 B17 B18 B22 B26 B23 S08 S07 S12 B35 S13 B42 B46 O06 O25 B58'.split(' '))
      assert.ok(ids.includes(id),id);
    assert.equal(ids.includes('PB2'),type==='T01');
    assert.equal(ids.includes('PP1'),type==='T04');
  }
  assert.deepEqual(workflowGroups('other'),[]);
});

test('Isolated workflow navigation: five widths, three profiles of language, two businesses, no writes',()=>{
  execFileSync('python3',['-c',String.raw`
import sys,json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
def serve(route):
    path=route.request.url.split('/')[-1]
    if not path:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    route.fulfill(path='web/'+path)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page()
    page.set_default_timeout(5000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate("""async ops=>{
      const {mountApp}=await import('/app-main.js');
      const app=window.front=mountApp(document.querySelector('#app'));
      await app.setProfile('BN');
      const id=i=>'11111111-1111-4111-8111-11111111111'+i;
      window.writes=[];
      ops.business_board={kind:'read',outcome:'SUPPORTED'};
      window.bases=[1,2].map(i=>'#/b/'+id(i));
      const hierarchy=[1,2].flatMap(i=>[
        {kind:'BUSINESS',id:id(i),label:i===1?'মিষ্টির দোকান':'রঙের ঘর',state:'ACTIVE',subkind:i===1?'T01':'T04'},
        {kind:'SITE',id:id(i+2),parent_id:id(i),label:i===1?'গোলাপ':'শাপলা',state:'ACTIVE',subkind:'WAREHOUSE'}]);
      app.connect({workspaces:[{tenant_id:id(6),scope_id:id(7),scope_kind:'TENANT'}],post:async op=>{
        if(op==='catalog')return {status:200,body:{visibility:'RELEASED_ONLY',ops:Object.fromEntries(Object.entries(ops).filter(([,v])=>v.outcome==='SUPPORTED')),explore:{ops}}};
        if(op==='business_board'){
          if(!window.finishReport) await new Promise(resolve=>window.finishReport=resolve);
          const m=value=>({available:true,value});
          return {status:200,body:{tenant_id:id(6),scope_id:id(7),business_id:location.hash.split('/')[2],site_id:null,
            as_of:'2026-01-02T10:00:00Z',measures:{sites:m(1),active_sites:m(1),locations:m(0)}}};
        }
        if(ops[op]?.kind!=='read')writes.push(op);
        return {status:200,body:{rows:op==='hierarchy'?hierarchy:[]}};
      }});
    }""",json.loads(sys.argv[1]))
    bases=page.evaluate('bases')
    flow=page.locator('.ap-flow')
    select=flow.locator('select')
    for i,base in enumerate(bases):
        page.goto('https://screen.invalid/'+base)
        flow.locator('summary').first.click()
        expect(select).to_have_value('catalog')
        if not i:
            select.select_option('transfer')
            flow.locator('.ap-flow-sites summary').first.click()
            site=flow.locator('.ap-flow-sites a').first
            site.focus()
            page.evaluate('finishReport()')
            expect(page.locator('.ap-board-report time')).to_be_visible()
            expect(site).to_be_visible()
            expect(site).to_be_focused()
        for lang in ['BN','ENG_BNG','EN']:
            page.evaluate('lang=>front.setProfile(lang)',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size({'width':width,'height':844})
                for stage in ['catalog','buy','stock','paint' if i else 'production','transfer','sale','close','control']:
                    select.select_option(stage)
                    if stage=='transfer':
                        flow.locator('.ap-flow-sites summary').first.click()
                        assert ('গোলাপ' if i else 'শাপলা') not in flow.inner_text()
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                    assert flow.evaluate("""(d,base)=>[...d.querySelectorAll('a')].every(a=>
                      (a.hash.startsWith(base+'/')||a.hash.startsWith('#/o/')) &&
                      (!a.offsetHeight || (a.offsetHeight>=44 && a.offsetWidth>=44)))""",base)
                    assert '11111111-' not in flow.inner_text() and '{type}' not in flow.inner_text()
                    if stage in ('production','paint'):
                        assert ('PP1' if i else 'PB2') in flow.locator('a').first.get_attribute('href') or (not i and flow.locator('a[href$="/PB2"]').count()==1)
                        if width in [390,1280] and os.getenv('APP_SHOTS'):
                            flow.scroll_into_view_if_needed()
                            page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{stage}-{lang}-{width}.png'))
        select.select_option('buy')
        flow.locator('a[href$="/B15"]').click()
        page.wait_for_url('**/buying/B15')
        page.wait_for_selector('.ap-fold')
        if page.locator('.ap-fold:not([open])').count(): page.locator('.ap-fold>summary').click()
        expect(page.locator('a[href$="/f/b04_record_purchase_request"]')).to_be_visible()
        page.go_back()
        expect(select).to_have_value('buy')
        select.select_option('transfer')
        flow.locator('.ap-flow-sites summary').first.click()
        flow.locator('.ap-flow-sites a').first.click()
        page.wait_for_url('**/stock/S08')
        expect(page.locator('a[href$="/f/b04_dispatch_stock"]')).to_be_visible()
    assert not errors,errors
    assert not page.evaluate('writes')
    browser.close()
`,JSON.stringify(CONSOLE_OPS)],{stdio:'inherit'});
});
