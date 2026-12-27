// The first opening for a person with several companies (C10-INTEGRATOR, 8098016206: about 17 s on the Owner's phone).
// One business is shown as soon as its own company is in, the company opened last is read first, and nothing that is not in yet is
// ever shown as complete. Isolated Chromium, synthetic answers, each held back until the test lets it go.
import {execFileSync} from 'node:child_process';
import test from 'node:test';

test('one business does not wait for the other companies, and what is not in yet is never shown as complete',()=>{
  execFileSync('python3',['-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,json
def serve(route):
    name=route.request.url.split('/')[-1].split('?')[0]
    if not name:
        return route.fulfill(content_type='text/html',body=Path('web/index.html').read_text().replace('src="/shell.js"',''))
    route.fulfill(path='web/'+name)
words=json.loads(Path('web/app-locales.json').read_text())['messages']
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport=dict(width=390,height=844))
    page.set_default_timeout(4500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://screen.invalid/#/o')
    SETUP="""async ()=>{
      const {mountApp}=await import('/app-main.js');
      const app=window.front=mountApp(document.querySelector('#app'));
      const id=(p,i)=>p.repeat(8)+'-1111-4111-8111-'+String(i).padStart(12,'0');
      window.biz=i=>id('b',i); window.shop=i=>id('c',i); window.root=i=>id('a',i);
      const live={kind:'read',outcome:'SUPPORTED'};
      // held: companies whose answers wait. calls: [company, read]. refused: companies whose list of businesses is refused.
      window.held=new Set(); window.refused=new Set(); window.calls=[]; window.server=null; window.now=0; window.peak=0; let waiting=[];
      window.release=i=>{ held.delete(i); waiting=waiting.filter(([n,go])=>n!==i || go()); };
      window.workspaces=[1,2,3,4,5].map(i=>({tenant_id:id('a',i),scope_id:id('d',i),scope_kind:'TENANT',name:'Company '+i}));
      const post=async (op,body)=>{
        const i=workspaces.findIndex(w=>w.tenant_id===body.tenant_id)+1;
        calls.push([i,op]); peak=Math.max(peak,++now);
        if (held.has(i)) await new Promise(go=>waiting.push([i,go]));
        await new Promise(go=>setTimeout(go,0));
        --now;
        const catalog={ops:{hierarchy:live,status:live,reviews:live,my_requests:live}};
        // server: 'one' sends the asked reads with the catalog, 'old' refuses the question, 'down' answers nothing. Without it the question is passed over.
        if (op==='catalog' && window.server==='down') return {status:503,body:{code:'unavailable'}};
        if (op==='catalog' && window.server==='old' && body.reads) return {status:400,body:{code:'invalid_request'}};
        if (op==='catalog') return {status:200,body:server==='one' && body.reads ? {...catalog,reads:Object.fromEntries(body.reads.map(x=>[x,answer(x,i)]))} : catalog};
        return answer(op,i);
      };
      const answer=(op,i)=>{
        if (op==='status') return {status:200,body:{rows:[{tenant_id:id('a',i),scope_id:id('d',i),tenant_name:'Company '+i,tenant_state:'ACTIVE',synthetic:true}]}};
        if (op==='hierarchy') return refused.has(i) ? {status:403,body:{}} : {status:200,body:{rows:[{kind:'BUSINESS',id:id('b',i),label:'Bakery '+i,subkind:'T01',state:'ACTIVE'},
          {kind:'SITE',id:id('c',i),parent_id:id('b',i),label:'Shop '+i,subkind:'SHOP',state:'ACTIVE',code:'X'}]}};
        return {status:200,body:{rows:[]}};
      };
      // The address first, then a fresh sign-in, as when a saved page is opened.
      window.open_=(hash,hold)=>{ app.connect(null); hold.forEach(i=>held.add(i)); calls.length=0; peak=0; location.hash=hash; app.connect({subject:'s',workspaces:[...workspaces],post}); };
      window.again=()=>app.connect({subject:'s',workspaces:[...workspaces],post});
      await app.setProfile('EN');
    }"""
    page.evaluate(SETUP)
    app=page.locator('#app'); chip=page.locator('button.ap-context'); modal=page.locator('.ap-place-picker')
    loading=words['ap.loading']['EN']
    calls=lambda:page.evaluate('calls')

    # Four companies are slow. The business of the fifth is there at once.
    page.evaluate("open_('#/b/'+biz(3)+'/s/'+shop(3),[1,2,4,5])")
    expect(chip).to_have_text('Shop 3')
    assert not [c for c in calls() if c[0]!=3 and c[1]!='catalog'],'nothing is asked of a company before its catalog'
    assert sorted({c[0] for c in calls()})==[1,2,3,4],'three companies are read at a time'
    # The list of places says that more is coming, and grows without being opened again or losing what was typed.
    chip.click()
    expect(modal).to_contain_text('Bakery 3')
    expect(modal).to_contain_text(loading)
    expect(modal).not_to_contain_text('Bakery 1')
    modal.locator('input').fill('Bakery')
    page.evaluate('release(1)')
    expect(modal).to_contain_text('Bakery 1')
    expect(modal).to_contain_text(loading)
    page.evaluate("window.kept=document.querySelector('#app .ap-page')")
    for i in (2,4,5): page.evaluate('release('+str(i)+')')
    expect(modal).to_contain_text('Bakery 5')
    expect(modal).not_to_contain_text(loading)
    expect(modal.locator('input')).to_have_value('Bakery')
    page.keyboard.press('Escape')
    page.wait_for_timeout(100)
    assert page.evaluate("kept===document.querySelector('#app .ap-page')"),'the page a person is on is not drawn again when the rest arrives'
    assert page.evaluate('peak')<=6,page.evaluate('peak')
    assert len(calls())==15 and len(set(map(tuple,calls())))==15,calls()

    # The board and the page of another business wait: never a part of the companies as if it were all, never "not found".
    page.evaluate("open_('#/b/'+biz(2),[1,4,5])")
    expect(chip).to_have_text('Bakery 2')
    page.evaluate("location.hash='#/o'")
    expect(app).to_contain_text(loading)
    expect(app).not_to_contain_text('Bakery')
    page.evaluate("location.hash='#/b/'+biz(5)")
    expect(app).to_contain_text(loading)
    expect(app).not_to_contain_text(words['ap.err.notFound']['EN'])
    page.evaluate("location.hash='#/b/'+biz(2)")
    expect(chip).to_have_text('Bakery 2')
    page.evaluate("location.hash='#/o'")
    for i in (1,4,5): page.evaluate('release('+str(i)+')')
    for i in range(1,6): expect(app).to_contain_text('Bakery '+str(i))
    page.wait_for_function('calls.length===25')

    # The company opened last on this device is read first at the next opening; signing out forgets it.
    page.evaluate("location.hash='#/b/'+biz(5)")
    expect(chip).to_have_text('Bakery 5')
    page.reload()
    page.evaluate(SETUP)
    page.evaluate("for (const i of [1,2,3,4]) held.add(i); again()")
    expect(chip).to_have_text('Bakery 5')
    assert calls()[0]==[5,'catalog'],calls()
    page.evaluate("front.connect(null)")
    assert page.evaluate("localStorage.getItem('core10.root')") is None

    # A company whose list is refused: the business of another is still there, and the board says that a part could not be read.
    page.evaluate("held.clear(); refused.add(4); open_('#/b/'+biz(1),[])")
    expect(chip).to_have_text('Bakery 1')
    page.wait_for_function('calls.length===15')
    page.evaluate("location.hash='#/o'")
    expect(app).to_contain_text(words['ap.pending.businesses']['EN'])
    # A server that sends both reads with the catalog is asked once for a company; an older one refuses that question once and is asked as before. The page is the same.
    seen={}
    for server in ('one','old'):
        page.evaluate("server=>{window.server=server;refused.clear();refused.add(2);open_('#/b/'+biz(3)+'/s/'+shop(3),[])}",server)
        expect(chip).to_have_text('Shop 3')
        page.wait_for_timeout(300)
        asked=[op for i,op in calls() if i==3 and op in ('catalog','hierarchy','status')]
        assert asked==(['catalog'] if server=='one' else ['catalog','catalog','hierarchy','status']),(server,asked)
        page.evaluate("location.hash='#/o'"); page.wait_for_timeout(300); seen[server]=app.inner_text()
        assert 'Company 3' in seen[server] or 'Bakery 3' in seen[server],seen[server]
    import re
    clock=lambda x:re.sub(r'\d+:\d+( [AP]M)?','',x)
    assert clock(seen['one'])==clock(seen['old']),seen
    # Nothing answers: it is said, and not asked a second time in another way.
    page.evaluate("()=>{window.server='down';open_('#/o',[])}")
    expect(app.locator('[role=alert]').first).to_be_visible()
    assert sorted(calls())==[[i,'catalog'] for i in range(1,6)],calls()
    assert not errors,errors
    browser.close()
`],{stdio:'inherit'});
});
