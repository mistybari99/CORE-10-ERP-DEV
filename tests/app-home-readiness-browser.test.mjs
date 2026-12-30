// M615 / Q142. Browser controls only the transport and synthetic provider.
// Keep the real shell, app modules, session checks and DOM on both paths.
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {SAFE_FAILURE} from '../web/language.js';

test('Home keeps access recoverable until the app takes a verified workspace',()=>{
  execFileSync('python3',['-B','-c',String.raw`
import json, os, sys, time
failure=json.load(sys.stdin)
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

origin='https://screen.invalid/'
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
labels=json.loads(Path('web/locales.json').read_text())['messages']
workspace=dict(tenant_id=key(21),scope_id=key(31),scope_kind='TENANT',name='Synthetic shop')
session=dict(authenticated=True,workspace=None,workspaces=[workspace],admitted_actions=[])
headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
         'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}
module='app-main.js'
access='api/v1/session'

class Home:
    def __init__(self,browser,case,width,lang,theme,*hold):
        self.width,self.lang=width,lang
        self.hold=set(hold)
        self.pending={}
        self.calls=[]
        self.documents=0
        self.membership=session
        self.errors=[]
        self.refuse=set()
        self.title='Amber Bakery'
        self.p=p=browser.new_page(viewport=dict(width=width,height=844),has_touch=True,color_scheme='dark')
        self.cdp=p.context.new_cdp_session(p)
        p.set_default_timeout(4200)
        p.add_init_script("localStorage.setItem('core10.language','"+lang+"');localStorage.setItem('core10.theme','"+theme+"')")
        p.add_init_script("""window.actor='test-one';window.supabase={AuthClient:class {
            async getSession(){return {data:{session:actor ? {user:{id:actor},access_token:'synthetic'} : null}}}
            onAuthStateChange(f){window.authEvent=f}
            async signOut(){window.actor=null;return {error:null}}
        }}""")
        p.on('pageerror',lambda e:self.errors.append(type(e).__name__))
        p.route('**/*',self.serve)
        self.chip=p.locator('button.ap-context')
        self.panel=p.locator('section[aria-labelledby=access]')
        self.signout=p.locator('#sign-out')
        self.retry=p.locator('#retry')
        self.state=p.locator('#state')
        self.start=time.monotonic()
        self.events=[]
        self.case=case+' '+str(width)+' '+lang+' '+theme
        p.on('load',lambda:self.mark('load'))
        p.on('requestfinished',lambda q:self.network(q,'finished'))
        p.on('requestfailed',lambda q:self.network(q,'failed'))
        self.mark('navigate')
        p.goto(origin+'#/o',wait_until='commit' if hold else 'load')
        self.mark('goto returned')

    def mark(self,name):
        self.events.append([name,round((time.monotonic()-self.start)*1000,1)])
    def network(self,q,event):
        part=q.url.split('/')[-1]
        if part in (module,'session','app-text.js','catalog','status','hierarchy'):
            self.mark(part+' '+event)
    def serve(self,r):
        q=r.request
        path=q.url.removeprefix(origin)
        if q.url.startswith(origin):
            if q.method=='GET':
                if not path:
                    self.documents+=1
                    html=Path('web/index.html').read_text().replace('<head>','<head><meta name="core10-auth" content="/test-provider">')
                    return r.fulfill(content_type='text/html',body=html,headers=headers)
                if path==access or ('/' not in path and path.endswith(('.js','.json','.css'))):
                    return self.handle(path,r)
            if q.method=='POST' and path.startswith('api/v1/workspace/'):
                op=path.split('/')[-1]
                body=q.post_data_json
                if (op in ('catalog','hierarchy','status') and 'idempotency_key' not in body and
                    body.get('tenant_id')==key(21) and body.get('scope_id')==key(31)):
                    return self.handle(op,r)
        self.errors.append('unexpected request')
        r.abort()
    def handle(self,op,r):
        self.calls.append(op)
        if op in self.hold:
            self.hold.remove(op)
            self.pending[op]=r
            self.mark('held '+op)
            self.p.evaluate('op=>console.debug("holding:"+op)',op)
            return
        self.reply(op,r)
    def reply(self,op,r):
        def send(data,status=200):
            r.fulfill(json=data,headers=headers,status=status)
        if op in self.refuse:return send({},403)
        if op==access:
            if not r.request.headers.get('authorization'):
                return send(dict(authenticated=False,workspace=None,admitted_actions=[]))
            return send(self.membership)
        if op=='catalog':
            return send(dict(ops={k:dict(kind='read',outcome='SUPPORTED') for k in ('hierarchy','status')},
                             visibility='RELEASED_ONLY',screens={}))
        if op=='hierarchy':
            return send(dict(rows=[dict(kind='BUSINESS',id=key(1),label=self.title,state='ACTIVE',subkind='T01')]))
        if op=='status':
            return send(dict(rows=[dict(tenant_id=key(21),scope_id=key(31),synthetic=True,environment_kind='DEMO',
                synthetic_scope=True,production_allowed=False,outbound_allowed=False,operational_activation=False)]))
        r.fulfill(path='web/'+op,headers=headers)
    def barrier(self,op):
        if op not in self.pending:
            self.p.wait_for_event('console',predicate=lambda msg:msg.text=='holding:'+op)
        assert op in self.pending,(op,self.calls,self.events)
    def release(self,op,abort=False):
        self.barrier(op)
        r=self.pending.pop(op)
        self.mark(('abort ' if abort else 'release ')+op)
        if abort:
            with self.p.expect_event('requestfailed',predicate=lambda q:q.url==origin+op):r.abort()
        else:self.reply(op,r)
    def frames(self):
        self.p.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    def mounts(self):
        # This listener is installed once inside mountApp. Inspect without changing it.
        return self.cdp.send('Runtime.evaluate',dict(expression='(getEventListeners(window).hashchange||[]).length',
            includeCommandLineAPI=True,returnByValue=True))['result']['value']
    def shot(self,name):
        if os.getenv('APP_SHOTS'):
            self.p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/(str(self.width)+'-'+name+'.png')))
    def private_absent(self):
        assert not self.chip.count()
        assert not self.p.locator('#app a,.ap-place-picker').count()
        assert self.title not in self.p.locator('body').inner_text()
    def press(self,el):
        expect(el).to_be_visible()
        box=el.bounding_box()
        assert min(box['width'],box['height'])>=44,box
        if self.width<768:el.tap()
        else:
            el.focus()
            expect(el).to_be_focused()
            assert el.evaluate("e=>getComputedStyle(e).outlineStyle!='none' || getComputedStyle(e).boxShadow!='none'")
            self.p.keyboard.press('Enter')
    def healthy(self):
        self.mark('expect chip start')
        expect(self.chip).to_be_visible()
        self.mark('chip visible')
        expect(self.chip).to_have_count(1)
        assert self.mounts()==1
        self.mark('one mount confirmed')
        expect(self.panel).to_be_hidden()
        assert self.calls.count('catalog')==self.calls.count('hierarchy')==self.calls.count('status')==1
        assert self.p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        self.press(self.chip)
        choice=self.p.locator('dialog a[href="#/b/'+key(1)+'"]')
        expect(choice).to_contain_text(self.title)
        self.press(choice)
        expect(self.chip).to_contain_text(self.title)
        self.mark('business chosen')
    def close(self):
        print(self.case,json.dumps(self.events),flush=True)
        assert not self.errors and not self.pending,(self.errors,list(self.pending))
        self.p.context.close()

def compare(browser,w,lang):
    observations=[]
    for failed in (False,True):
        home=Home(browser,'abort' if failed else 'release',w,lang,'light',module)
        home.barrier(module)
        # The shell has accepted this session. app-main.js is still held.
        home.p.locator('#sign-out:not([hidden])').wait_for(state='attached')
        home.mark('access verified')
        assert not home.mounts() and 'catalog' not in home.calls
        pending=home.state.is_visible() and home.state.inner_text()==labels['lcLoading'][lang]
        home.mark('progress visible' if pending else 'progress absent')
        home.shot('pending')
        home.private_absent()
        assert not home.retry.is_visible() and home.signout.is_visible()
        home.release(module,abort=failed)
        home.p.wait_for_load_state()
        if failed:
            home.frames()
            home.mark('rejected import observed')
            assert not home.mounts() and 'catalog' not in home.calls
            home.shot('rejected')
            home.private_absent()
            assert home.documents==1 and home.calls.count(access)==1
            expect(home.p.locator('#explanation')).to_have_text(failure[lang]['detail'])
            expect(home.retry).to_have_text(labels['retry'][lang])
            observations.append((pending,home.state.is_visible(),home.retry.is_visible(),home.signout.is_visible()))
            # Only a real Retry may start the fresh session. Neither an old
            # token nor a second check in the broken document suffices.
            home.hold.add(access)
            home.mark('retry and sign-out visible')
            home.mark('retry')
            with home.p.expect_navigation(wait_until='commit'):
                home.press(home.retry)
            home.barrier(access)
            assert home.documents==2 and home.calls.count(access)==2
            assert 'catalog' not in home.calls
            home.private_absent()
            home.release(access)
            home.healthy()
            assert home.calls.count(module)==2
        else:
            home.healthy()
            observations.append((pending,))
        home.close()
    return observations

def module_first(browser):
    home=Home(browser,'session last',390,'EN','system',access)
    home.barrier(access)
    # Observe the native hash handler, not just the download finishing.
    start=time.monotonic()
    while home.mounts()==0:
        assert time.monotonic()-start<5
        home.frames()
    home.mark('mounted before session')
    home.private_absent()
    assert 'catalog' not in home.calls
    home.release(access)
    home.healthy()
    home.close()

def failure_matrix(browser,theme):
    home=Home(browser,'recovery controls',390,'EN',theme,module)
    p=home.p
    home.barrier(module)
    home.release(module,abort=True)
    expect(home.retry).to_be_visible()
    for lang in ('BN','ENG_BNG','EN'):
        p.select_option('#language',lang)
        expect(p.locator('#explanation')).to_have_text(failure[lang]['detail'])
        expect(home.retry).to_have_text(labels['retry'][lang])
        expect(home.signout).to_have_text(labels['signOut'][lang])
        for w in (320,360,390,411,1280):
            p.set_viewport_size(dict(width=w,height=844))
            assert p.locator('html').get_attribute('data-theme')==theme
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            for button in (home.retry,home.signout):
                box=button.bounding_box()
                assert box and min(box['height'],box['width'])>=44
                assert box['x']>=0 and box['x']+box['width']<=w
    home.width=1280
    home.signout.focus()
    p.keyboard.press('Tab')
    expect(home.retry).to_be_focused()
    p.keyboard.press('Shift+Tab')
    expect(home.signout).to_be_focused()
    home.mark('sign out')
    home.press(home.signout)
    expect(home.state).to_have_text(labels['closed']['EN'])
    expect(p.locator('#sign-in')).to_be_visible()
    expect(home.retry).to_be_hidden()
    home.private_absent()
    assert home.documents==1 and home.calls.count(access)==2 and 'catalog' not in home.calls
    home.close()

def healthy_matrix(browser,theme):
    titles=json.loads(Path('web/app-locales.json').read_text())['messages']['ap.board.title']
    home=Home(browser,'healthy controls',320,'BN',theme)
    p=home.p
    home.mark('expect chip start')
    expect(home.chip).to_be_visible()
    home.mark('chip visible')
    for lang in ('BN','ENG_BNG','EN'):
        p.select_option('#language',lang)
        expect(home.chip).to_have_text(titles[lang])
        for w in (320,360,390,411,1280):
            home.width=w
            p.set_viewport_size(dict(width=w,height=844))
            assert p.locator('html').get_attribute('data-theme')==theme
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            home.press(home.chip)
            choice=p.locator('dialog a[href="#/b/'+key(1)+'"]')
            expect(choice).to_contain_text(home.title)
            if lang=='EN' and w==1280:
                home.press(choice)
                expect(home.chip).to_contain_text(home.title)
            else:
                p.keyboard.press('Escape')
                expect(choice).to_be_hidden()
                expect(home.chip).to_have_text(titles[lang])
        home.mark(lang+' five widths')
    assert home.mounts()==1 and home.documents==1
    home.close()

def blocked_read(browser,op):
    home=Home(browser,'delay '+op,360,'ENG_BNG','dark',op)
    home.barrier(op)
    home.private_absent()
    if op==access:
        expect(home.state).to_have_text(labels['loading'][home.lang])
        assert 'catalog' not in home.calls
    else:
        expect(home.p.locator('#app [role=status]').first).to_be_visible()
    if op not in ('status','app-text.js'):
        home.refuse.add(op)
    home.release(op)
    if op==access:
        expect(home.state).to_have_text(labels['error'][home.lang])
        assert 'catalog' not in home.calls
        home.private_absent()
    elif op in home.refuse:
        # A link back to Home is not a workplace chooser.
        link=home.p.locator('header a.ap-context')
        expect(link).to_be_visible()
        expect(link).to_have_attribute('href','#/o')
        assert not home.chip.count() and not home.p.locator('.ap-place-picker').count()
        assert home.title not in home.p.locator('body').inner_text()
        links=home.p.locator('#app a').evaluate_all("items=>items.map(e=>e.getAttribute('href'))")
        assert all(h.startswith('#/o') and '/f/' not in h and key(1) not in h for h in links),links
        home.mark('fallback link only')
    else:home.healthy()
    home.close()

def stale(browser,kind):
    # Separate synthetic lifecycle ordering from the unchanged trusted tab gate.
    op=access if kind=='late session' else 'hierarchy'
    home=Home(browser,kind,411,'EN','system',op)
    p=home.p
    home.barrier(op)
    home.private_absent()
    if kind=='logout':
        p.evaluate("()=>{actor=null;authEvent('SIGNED_OUT',null)}")
        expect(home.state).to_have_text(labels['closed']['EN'])
    elif kind=='new principal':
        home.refuse.add(access)
        p.evaluate("()=>{actor='test-two';authEvent('SIGNED_IN',{user:{id:actor}})}")
        expect(home.state).to_have_text(labels['error']['EN'])
    else:
        p.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        home.private_absent()
        if kind=='offline':p.context.set_offline(True)
        elif kind=='lost scope':home.membership=dict(session,workspaces=[])
        else:home.refuse.add(access)
        p.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
        expected='signedIn' if kind=='lost scope' else 'error'
        expect(home.state).to_have_text(labels[expected]['EN'])
        home.private_absent()
        if kind=='offline':p.context.set_offline(False)
    home.mark('old answer released')
    home.refuse.clear()
    home.release(op)
    home.frames()
    home.private_absent()
    assert home.calls.count('catalog')==(0 if op==access else 1)
    assert home.calls.count(access)==(1 if kind in ('offline','logout') else 2)
    home.close()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    print('Chromium',browser.version,flush=True)
    results=[compare(browser,w,lang) for w,lang in [(390,'BN'),(1280,'EN')]]
    assert all(all(check) for pair in results for check in pair),results
    module_first(browser)
    for theme in ('system','dark','light'):
        failure_matrix(browser,theme)
        healthy_matrix(browser,theme)
    for op in (access,'app-text.js','catalog','hierarchy','status'):blocked_read(browser,op)
    for kind in ('late session','offline','lost scope','logout','new principal'):stale(browser,kind)
    browser.close()
`],{input:JSON.stringify(SAFE_FAILURE),stdio:['pipe','inherit','inherit']});
});
