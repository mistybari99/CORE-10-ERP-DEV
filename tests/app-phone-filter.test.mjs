// Chromium, isolated synthetic reads. No cookie or hosted identity.
import test from 'node:test';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
import {execFileSync} from 'node:child_process';

test('B06 unsent search survives a profile change only for the same trusted list',()=>{
  execFileSync('python3',['-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,json,sys
def serve(route):
    name=route.request.url.split('/')[-1]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    if name.endswith(('.css','.js','.json')):
        return route.fulfill(path='web/'+name)
    route.abort()
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport={'width':390,'height':844})
    page.set_default_timeout(4500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    page.evaluate("""async ops=>{
      const {mountApp}=await import('/app-main.js');
      const app=window.front=mountApp(document.querySelector('#app'));
      const key=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
      const read={kind:'read',outcome:'SUPPORTED'};
      window.reads=0;window.unexpected=[];
      const goods=['Roshogolla','Flour','Rice','Salt','Water','Sugar'];
      const post=async (op,body)=>{
        if(window.inline) {
          if(op==='catalog')return {status:200,body:{visibility:'RELEASED_ONLY',screens:{items:{ops:['register_item']}},ops}};
          if(op==='status')return {status:200,body:{rows:[{tenant_id:key(8),scope_id:key(9),synthetic:true,
            environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false}]}};
          if(op==='my_authority' && body.input.actions.join('')==='RegisterItem') {
            window.checks++;
            await new Promise(resolve=>{window.release=resolve;});
            return {status:200,body:{rows:[{action_key:'RegisterItem',allowed:true,fact:'ROOT_ALLOW_FACT',valid_to:null}]}};
          }
        }
        if(op==='catalog')return {status:200,body:{ops:{hierarchy:read,items:read}}};
        if(op==='hierarchy')return {status:200,body:{rows:[1,2].map(n=>({kind:'BUSINESS',id:key(n),state:'ACTIVE',label:'Shop '+n}))}};
        if(op==='items'){
          reads++;
          return {status:200,body:{rows:goods.map((label,i)=>({kind:'ITEM',id:key(i+10),label,state:'ACTIVE'}))}};
        }
        unexpected.push(op);return {status:403};
      };
      window.signIn=(actor,company=8)=>app.connect({subject:key(actor),workspaces:[{tenant_id:key(company),scope_id:key(9),scope_kind:'TENANT',name:'Demo'}],post});
      await app.setProfile('EN');
      signIn(20);
    }""",json.loads(sys.argv[1]))
    def visit(n):
        page.evaluate("n=>location.hash='#/b/11111111-1111-4111-8111-'+String(n).padStart(12,'0')+'/items/B06/f/items'",n)
    search=page.locator('#app input.ap-search')
    rows=page.locator('#app .ap-rows a')
    def clear():
        expect(search).to_have_value('')
        expect(rows).to_have_count(6)
    visit(1)
    clear()
    initial=page.evaluate('reads')
    search.fill('Roshogolla')
    expect(rows).to_have_count(1)
    for profile in ['ENG_BNG','BN','EN']:
        search.evaluate("s=>s.setSelectionRange(2,5)")
        page.evaluate('p=>front.setProfile(p)',profile)
        expect(search).to_have_value('Roshogolla')
        expect(rows).to_have_count(1)
        expect(search).to_be_focused()
        assert search.evaluate('s=>[s.selectionStart,s.selectionEnd]')==[2,5]
        assert page.evaluate('reads')==initial
        assert page.evaluate("!location.href.includes('Roshogolla') && ![localStorage,sessionStorage].some(s=>JSON.stringify(s).includes('Roshogolla'))")
    # A selector can own focus. Do not steal it or split an active composition.
    page.locator('#language').focus()
    page.evaluate("front.setProfile('BN')")
    expect(page.locator('#language')).to_be_focused()
    expect(search).to_have_value('Roshogolla')
    search.focus()
    search.evaluate("s=>{s.dataset.ime='pending';s.dispatchEvent(new CompositionEvent('compositionstart'))}")
    page.evaluate("front.setProfile('ENG_BNG')")
    expect(search).to_have_attribute('data-ime','pending')
    search.fill('Flour')
    search.evaluate("s=>s.dispatchEvent(new CompositionEvent('compositionend'))")
    expect(search).to_have_value('Flour')
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('Flour')
    search.fill('Roshogolla')
    # Ordinary record return still restores a deliberately opened search.
    rows.first.click()
    expect(page.locator('.ap-details')).to_be_visible()
    page.go_back()
    expect(search).to_have_value('Roshogolla')
    search.fill('Rice')
    visit(2)
    clear()
    visit(1)
    clear()
    for change in ['signIn(20)','signIn(21)','signIn(21,7)','front.connect(null);signIn(21,7)']:
        search.fill('Sugar')
        page.evaluate(change)
        clear()
    assert page.evaluate('reads')>initial
    # Inline B06 can receive an Add permission result after the first list render.
    page.evaluate("""()=>{
      front.connect(null);
      window.inline=true;window.checks=0;
      history.replaceState(null,'',location.hash.split('/f/')[0]);
      signIn(20);
    }""")
    clear()
    page.wait_for_function('!!window.release')
    search.fill('Sugar')
    page.evaluate("front.setProfile('BN')")
    expect(search).to_have_value('Sugar')
    page.evaluate('release()')
    expect(page.locator('.ap-add:not(.ap-preview)')).to_be_visible()
    expect(search).to_have_value('Sugar')
    expect(search).to_be_focused()
    expect(rows).to_have_count(1)
    assert page.evaluate('checks')==1
    assert not page.evaluate('unexpected')
    assert not errors,errors
    browser.close()
`,JSON.stringify(Object.fromEntries(['status','my_authority','hierarchy','items','register_item'].map(k=>[k,CONSOLE_OPS[k]])))],{stdio:'inherit'});
});
