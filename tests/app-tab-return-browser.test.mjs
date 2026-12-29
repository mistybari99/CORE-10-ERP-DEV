// P-118 and P-119. Real shell, browser-generated tab transitions, local synthetic replies only.
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';

for (const mode of ['simulated','trusted','races','draft','lifecycle','scope','authority','owner','publication','back']) test('M-586 Chromium tab return • '+mode,()=>{
  execFileSync('python3',['-B','-c',String.raw`
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,sys
sys.path.insert(0,'tests')


# P-119's disposable Chromium profile. Playwright's default focus emulation
# suppresses visibilitychange. Only attach to the browser just launched here.
from contextlib import contextmanager
import subprocess,tempfile,time,re

@contextmanager
def isolated(w):
    with tempfile.TemporaryDirectory(prefix='s01-temporary-profile-') as d:
        args=[os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),'--headless','--user-data-dir='+d,'--no-first-run','--no-default-browser-check',
              '--disable-background-networking','--disable-default-apps','--disable-component-update','--disable-sync',
              '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--remote-debugging-address=127.0.0.1',
              '--remote-debugging-port=0','about:blank']
        child=subprocess.Popen(args,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
        try:
            for msg in child.stderr:
                match=re.search(r'DevTools listening on ws://127[.]0[.]0[.]1:(\d+)/',msg)
                if match:break
                if 'FATAL' in msg or 'sandbox' in msg: print(msg.strip()[:230],flush=True)
            else:raise RuntimeError('Disposable test browser unavailable')
            b=w.chromium.connect_over_cdp('http://127.0.0.1:'+match[1],no_defaults=True)
            ctx=b.contexts[0]
            assert len(ctx.pages)==1 and ctx.pages[0].url=='about:blank'
            try:yield ctx
            finally:
                b.new_browser_cdp_session().send('Browser.close')
        finally:
            try:child.wait(timeout=3)
            except subprocess.TimeoutExpired:child.terminate();child.wait(timeout=3)
def switch(p):
    c=p.context.browser.new_browser_cdp_session()
    other=c.send('Target.createTarget',dict(url='about:blank',newWindow=False,background=False))
    c.send('Target.activateTarget',other)
    p.wait_for_function('document.hidden',polling=25)
    hidden=p.evaluate('document.hidden')
    p.bring_to_front()
    p.wait_for_function('!document.hidden',polling=25)
    c.send('Target.closeTarget',other)
    return hidden
def listen(p):
    p.evaluate("""()=>{
      window.returnProof=[];
      for(const k of ['pagehide','pageshow','visibilitychange']){
        const at=k==='visibilitychange'?document:window;
        at.addEventListener(k,e=>window.returnProof.push([e.type,e.isTrusted,document.visibilityState,e.persisted??null]))
      }
    }""")
key=lambda n:'11111111-1111-4111-8111-'+str(n).zfill(12)
origin='https://screen.invalid/'
business='#/b/'+key(1)
workspace=dict(tenant_id=key(21),scope_id=key(31),scope_kind='TENANT',name='Demo')
headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}
stock='stock_on_hand'
def serve(r):
    q=r.request
    path=q.url.removeprefix(origin)
    def reply(data,status=200):r.fulfill(status=status,json=data,headers=headers)
    if q.url=='https://destination.invalid/':return r.fulfill(content_type='text/html',body='<title>Other page</title>')
    if q.url.startswith(origin) and q.method=='GET':
        if path=='':
            html=Path('web/index.html').read_text().replace('<head>','<head><meta name="core10-auth" content="/test-provider">')
            return r.fulfill(content_type='text/html',body=html,headers=headers)
        if path=='api/v1/session':
            if state['pause']:return sessions.append(r)
            return reply(session())
        if '/' not in path and path.endswith(('.js','.css','.json')):return r.fulfill(path='web/'+path,headers=headers)
    if q.method=='POST' and path.startswith('api/v1/workspace/'):
        op=path.split('/')[-1]
        body=q.post_data_json
        assert body['tenant_id']==key(21) and body['scope_id']==key(31)
        if 'idempotency_key' in body:
            writes.append((op,body['idempotency_key']))
            return r.abort()
        calls.append(op)
        if op=='catalog':
            ops={op:dict(kind='read',outcome='SUPPORTED') for op in ['status','hierarchy','my_authority','items',stock]}
            if state['publication']:
                ops['master_attributes']=dict(kind='read',outcome='SUPPORTED')
                ops['request_attribute_publication']=dict(kind='command',action='PublishMasterAttribute',outcome='SUPPORTED')
            ops['register_item']=dict(kind='command',action='RegisterItem',outcome='SUPPORTED')
            return reply(dict(ops=ops,visibility='RELEASED_ONLY',screens={'items':{'ops':['register_item'],'authority':['RegisterItem']},'publications':{'ops':['request_attribute_publication'] if state['publication'] else []}}))
        if op=='status':
            return reply(dict(rows=[dict(tenant_id=key(21),scope_id=key(31),synthetic=True,environment_kind='DEMO',
                 synthetic_scope=True,production_allowed=False,outbound_allowed=False,operational_activation=False)]))
        if op=='hierarchy':
            return reply(dict(rows=[] if state['narrow'] else [
                dict(kind='BUSINESS',id=key(1),label='Amber Bakery',state='ACTIVE',subkind='T01'),
                dict(kind='SITE',id=key(11),parent_id=key(1),label='Demo Factory',state='ACTIVE',subkind='FACTORY')]))
        if op=='my_authority':
            facts=[dict(action_key=a,allowed=state['allow'],fact='ROOT_ALLOW_FACT',valid_to=None) for a in body['input']['actions']]
            result=dict(rows=facts)
            if state['mismatch']:
                part,k=state['mismatch']
                (result if part=='envelope' else facts[0])[k]=key(777)
            return reply(result)
        if op=='master_attributes':
            row=dict(id=key(88),scope_id=key(31),attribute_schema_id=key(88),state='SCHEMA',
                     action_key='PublishMasterAttribute',kind='SCHEMA',attribute_key='customer_type',
                     subject_kind='mdm.party',effective_from='2026-01-01T00:00:00Z',version=state['rev'])
            schema=dict(rows=[row])
            if state['foreign']:schema[state['foreign']]=key(777)
            return r.fulfill(json=schema,headers={**headers,'Date':'Mon, 21 Dec 2026 04:00:00 GMT'})
        if op in ('items',stock):
            if op==stock:
                assert body['input']['business_id']==key(1)
                assert body['input'].get('site_id')==state['site']
            if state['delay']:return details.append(r)
            return reply(payload(op,state['label']))
    errors.append(path)
    r.abort()
def session():
    places=[workspace,dict(workspace,scope_kind='SITE',scope_id=key(11))]
    return dict(authenticated=True,workspace=None,workspaces=places[::-1] if state['reverse'] else places,admitted_actions=[])
def payload(op,name):
    if op=='items':
        return dict(rows=[dict(kind='ITEM',state='ACTIVE',id=key(40+i),label=name+' '+s) for i,s in enumerate(['Dawn','Rain','Sky','Sun','Lake','Mist'])]
            +[dict(kind='UNIT',id=key(99),code='kg',label='kg',revision=state['rev'])])
    rows=[dict(site_id=key(11),business_id=key(1),item_id=key(40+i),item_label=name+' '+part,
           site_label='Demo Factory',entity_label='Demo',quantity='1',unit='kg') for i,part in enumerate(['Dawn','Rain'])]
    return dict(rows=rows,business_id=key(1),site_id=state['site'],complete=True,page=0,next_page=None,snapshot='a'*64,as_of='2026-12-28T02:45:01.741231+00:00')
def press(x):
    expect(x).to_be_visible()
    if width>=768:
        x.focus()
        expect(x).to_be_focused()
        p.keyboard.press('Enter')
    else:
        x.scroll_into_view_if_needed()
        box=x.bounding_box()
        point={k:box[k]+box[d]/2 for k,d in [('x','width'),('y','height')]}
        dev.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[point]})
        dev.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
def private_absent():
    assert not p.locator('#app a,#app [aria-live],#app input,#app dialog,header .ap-context,header .ap-find,.ap-report-row,.ap-rows a').count()
    assert not any(v in p.locator('body').inner_text() for v in ['Amber Bakery','Demo Factory','Saffron','Dawn','Marigold'])
    assert not p.evaluate("!!document.activeElement.closest('#app,dialog')")
    assert p.locator('[role=status]:visible,[role=alert]:visible').count()
def begin(w,lang,screen):
    global width,rows
    width=w
    rows=p.locator('.ap-rows a' if screen=='B06' else '.ap-report-row')
    state.update(label='Saffron',pause=False,delay=False,narrow=False,allow=True,rev=1,site=None,reverse=False,mismatch=None,publication=False,foreign=None)
    calls.clear();sessions.clear();details.clear()
    dev.send('Emulation.setDeviceMetricsOverride',dict(width=w,height=844,deviceScaleFactor=1,mobile=w<768))
    dev.send('Emulation.setTouchEmulationEnabled',dict(enabled=w<768))
    p.goto('about:blank')
    p.goto(origin+'#/o')
    p.bring_to_front()
    chip=p.locator('button.ap-context')
    expect(chip).to_be_visible()
    p.select_option('#language',lang)
    p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))')
    assert p.evaluate('innerWidth')==w
    press(p.locator('#app a[href="'+business+'"]').first)
    expect(chip).to_contain_text('Amber Bakery')
    press(p.locator('.ap-tabs [data-tab='+('more' if screen=='B06' else 'stock')+']'))
    link=p.locator('.ap-directory a[href$="/'+screen+'"]')
    expect(link).to_have_count(1)
    if not link.is_visible():press(link.locator('xpath=ancestor::details[1]/summary'))
    press(link)
    expect(rows).to_have_count(6 if screen=='B06' else 2)
    expect(field).to_be_visible()
    field.fill('Dawn')
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text('Saffron')
    listen(p)
def toggle():
    state['pause']=True
    start=len(sessions)
    with p.expect_request(origin+'api/v1/session') as request:
        if sys.argv[1]=='simulated':
            p.evaluate("""()=>{
                Object.defineProperty(document,'hidden',{value:true,configurable:true});
                document.dispatchEvent(new Event('visibilitychange'));
            }""")
            private_absent()
            p.evaluate("""()=>{
                delete document.hidden;
                document.dispatchEvent(new Event('visibilitychange'));
            }""")
        else:assert switch(p)
    assert request.value.method=='GET'
    for _ in range(100):
        if len(sessions)>start:break
        p.wait_for_timeout(10)
    assert len(sessions)==start+1,(start,len(sessions),p.url)
    if sys.argv[1]!='simulated':assert p.evaluate('returnProof.slice(-2)')==[['visibilitychange',True,'hidden',None],['visibilitychange',True,'visible',None]],p.evaluate('returnProof')
    private_absent()
def release(op):
    count=len(details)
    state.update(pause=False,delay=True)
    with p.expect_request(origin+'api/v1/workspace/'+op):
        sessions[-1].fulfill(json=session(),headers=headers)
    for _ in range(100):
        if len(details)>count:break
        p.wait_for_timeout(10)
    assert len(details)==count+1
    private_absent()
def matrix(w,lang,screen):
    print('case',sys.argv[1],w,lang,screen,flush=True)
    begin(w,lang,screen)
    op='items' if screen=='B06' else stock
    count=calls.count(op)
    if screen=='B06':
        press(p.locator('button.ap-context'))
        expect(p.locator('dialog[open]')).to_be_visible()
    # Check synchronously at departure and on each frame through both pending reads.
    p.evaluate("""()=>{
        window.exposures=[];
        const inspect=()=>{
            if(!window.checking) return;
            if(document.querySelector('#app a,#app input,#app dialog,header .ap-context,header .ap-find') ||
                /Amber Bakery|Saffron|Dawn|Demo Factory/.test(document.body.innerText)) exposures.push(performance.now());
            requestAnimationFrame(inspect);
        };
        document.addEventListener('visibilitychange',()=>{
            if(document.hidden){window.checking=true; inspect()}
        },{once:true});
    }""")
    toggle()
    p.keyboard.press('Control+k')
    private_absent()
    release(op)
    p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))')
    assert p.evaluate('window.checking=false; exposures')==[]
    capture=os.getenv('M586_CAPTURE') if w in (390,1280) and lang=='BN' and sys.argv[1]=='trusted' else None
    if capture:p.screenshot(path=os.path.join(capture,screen+'-'+str(w)+'-pending.png'))
    details[-1].fulfill(json=payload(op,'Marigold'),headers=headers)
    expect(rows.first).to_contain_text('Marigold')
    expect(field).to_have_value('')
    if capture:p.screenshot(path=os.path.join(capture,screen+'-'+str(w)+'-returned.png'))
    assert calls.count(op)==count+1 and 'Saffron' not in p.locator('body').inner_text()
    assert not writes and not errors,(writes,errors)
def draft():
    name=p.locator('#ap-input-item_name')
    def fill():
        begin(390,'EN','B06')
        press(p.locator('.ap-add:not(.ap-preview)').first)
        expect(name).to_be_visible()
        name.fill('Unsubmitted millet')
        p.select_option('#ap-input-item_kind','GOODS')
        p.select_option('#ap-input-base_uom_id',key(99))
    def resume():
        toggle()
        release('items')
        assert 'Unsubmitted millet' not in p.content()
        details[-1].fulfill(json=payload('items','Marigold'),headers=headers)
    fill()
    resume()
    expect(name).to_have_value('Unsubmitted millet')
    assert not writes and calls.count('my_authority')>=2
    for store in ['localStorage','sessionStorage']:
        assert 'Unsubmitted millet' not in p.evaluate('JSON.stringify('+store+')')
    state['rev']=2
    resume()
    expect(name).to_have_value('')
    name.fill('Unsubmitted millet')
    state['allow']=False
    resume()
    expect(p.locator('#app [role=alert]')).to_be_visible()
    private_absent()
    expect(name).to_have_count(0)
    state['allow']=True
    state.update(delay=False)
    press(p.locator('#app button'))
    expect(name).to_have_value('')
    assert not writes
    fill()
    toggle()
    p.evaluate("window.actor='second-actor'")
    sessions[-1].fulfill(json=session(),headers=headers)
    expect(p.locator('#retry')).to_be_visible()
    state.update(pause=False)
    press(p.locator('#retry'))
    expect(name).to_have_value('')
    fill()
    submit=p.locator('.ap-form button[type=submit]')
    with p.expect_request(origin+'api/v1/workspace/register_item'):press(submit)
    expect(submit).to_be_enabled()
    assert len(writes)==1
    state['reverse']=True
    resume()
    expect(name).to_have_value('Unsubmitted millet')
    assert len(writes)==1
    with p.expect_request(origin+'api/v1/workspace/register_item'):press(submit)
    expect(submit).to_be_enabled()
    assert len(writes)==2 and writes[0]==writes[1] and writes[0][1]
    print('lost response: two explicit synthetic submissions only, identical request key, neither committed')
    writes.clear()
def authority():
    for place in ['envelope','fact']:
        for k in ['scope_id','tenant_id']:
            begin(390,'EN','B06')
            press(p.locator('.ap-add:not(.ap-preview)').first)
            p.fill('#ap-input-item_name','Unsubmitted millet')
            state['mismatch']=(place,k)
            toggle()
            release('items')
            details[-1].fulfill(json=payload('items','Marigold'),headers=headers)
            expect(p.locator('#app > [role=alert]')).to_be_visible()
            private_absent()
            state.update(mismatch=None,delay=False)
            press(p.locator('#app button'))
            expect(p.locator('#ap-input-item_name')).to_have_value('')
def owner():
    begin(390,'BN','B06')
    p.evaluate("location.hash='#/o/system/O19'")
    press(p.locator('.ap-work-check'))
    pick=p.locator('.ap-work-index a[href$="/register_item"]')
    expect(pick.locator('.ap-chip-operational')).to_have_count(1)
    press(pick)
    name=p.locator('#ap-input-item_name')
    name.fill('Private rye')
    for allowed in [True,False]:
        state['allow']=allowed
        toggle()
        release('items')
        details[-1].fulfill(json=payload('items','Marigold'),headers=headers)
        if allowed:expect(name).to_have_value('Private rye')
        else:
            expect(p.locator('#app [role=alert]')).to_be_visible()
            private_absent()
def publication():
    begin(390,'EN','B06')
    state['publication']=True
    p.goto('about:blank')
    p.goto(origin+'#/o/system/O19/'+key(21)+'/f/request_attribute_publication')
    reason=p.locator('.ap-publication-form input[name=reason]')
    choose=p.locator('.ap-publication-form select')
    choose.select_option(index=1)
    reason.fill('Private schema reason')
    listen(p)
    for fieldName in ('scope_id','tenant_id'):
        state['foreign']=fieldName
        toggle()
        state['pause']=False
        sessions[-1].fulfill(json=session(),headers=headers)
        expect(p.locator('.ap-sheet [role=alert]:visible')).to_have_count(1)
        expect(reason).to_have_count(0)
        expect(choose).to_have_count(0)
        state['foreign']=None
        press(p.locator('.ap-sheet .ap-form > button.ap-button'))
        expect(reason).to_have_value('')
        expect(choose).to_have_value('')
        choose.select_option(index=1)
        reason.fill('Private schema reason')
    for rev,allow in [(1,True),(2,True),(2,False)]:
        state.update(rev=rev,allow=allow)
        toggle()
        state['pause']=False
        sessions[-1].fulfill(json=session(),headers=headers)
        if allow:
            expect(reason).to_have_value('Private schema reason' if rev==1 else '')
            expect(choose).to_have_value('0' if rev==1 else '')
            choose.select_option(index=1)
            reason.fill('Private schema reason')
        else:
            expect(p.locator('#app [role=alert]')).to_be_visible()
            expect(reason).to_have_count(0)
def back():
    begin(390,'EN','B06')
    state['pause']=True
    p.goto('https://destination.invalid/')
    with p.expect_request(origin+'api/v1/session'):p.go_back(wait_until='commit')
    expect(p.locator('#state')).to_be_visible()
    private_absent()
    assert len(sessions)==1
    release('items')
    details[-1].fulfill(status=403,json={},headers=headers)
    expect(p.locator('#app [role=alert]')).to_be_visible()
    private_absent()
def races():
    for screen,op in [('B06','items'),('B22',stock)]:
        begin(1280,'EN',screen)
        toggle()
        toggle()
        sessions[-1].fulfill(status=401,json={},headers=headers)
        expect(p.locator('#retry')).to_be_visible()
        sessions[0].fulfill(json=session(),headers=headers)
        p.wait_for_timeout(80)
        private_absent()
        for issue in ['denied','wrong scope','wrong tenant','wrong site','malformed','interrupted']:
            begin(390,'BN',screen)
            toggle()
            release(op)
            if issue=='interrupted':details[-1].abort('timedout')
            elif issue=='denied':details[-1].fulfill(status=403,json={},headers=headers)
            else:
                answer=payload(op,'Marigold')
                if issue=='malformed':answer['rows']=None
                elif issue=='wrong scope':answer['rows'][0]['scope_id']=key(2)
                elif issue=='wrong site':answer['rows'][0]['site_id']=key(99)
                else:answer['tenant_id']=key(8)
                details[-1].fulfill(json=answer,headers=headers)
            expect(p.locator('#app [role=alert]')).to_be_visible()
            private_absent()
            state.update(delay=False,label='Juniper')
            with p.expect_request(origin+'api/v1/session'):press(p.locator('#app button'))
            expect(rows.first).to_contain_text('Juniper')
        begin(360,'ENG_BNG',screen)
        toggle()
        state.update(narrow=True,pause=False)
        sessions[-1].fulfill(json=session(),headers=headers)
        expect(p.locator('#app [role=alert]')).to_be_visible()
        private_absent()
        assert calls.count(op)==1
        begin(768,'EN',screen)
        toggle()
        release(op)
        toggle()
        sessions[-1].fulfill(json=dict(authenticated=False,workspace=None,admitted_actions=[]),headers=headers)
        expect(p.locator('#state')).to_have_text('No workspace available')
        details[-1].fulfill(json=payload(op,'Marigold'),headers=headers)
        private_absent()
def scope():
    begin(390,'EN','B22')
    state.update(site=key(11),label='Juniper')
    p.evaluate("location.hash='"+business+"/s/"+key(11)+"/stock/S06'")
    expect(rows.first).to_contain_text('Juniper')
    toggle()
    release(stock)
    details[-1].fulfill(json=payload(stock,'Marigold'),headers=headers)
    expect(rows.first).to_contain_text('Marigold')
    toggle()
    release(stock)
    wrong=payload(stock,'Saffron')
    wrong['site_id']=None
    details[-1].fulfill(json=wrong,headers=headers)
    expect(p.locator('#app [role=alert]')).to_be_visible()
    private_absent()
    begin(390,'EN','B06')
    toggle()
    sessions[-1].fulfill(json={**session(),'workspaces':[{**workspace,'scope_id':'not-an-id'}]},headers=headers)
    expect(p.locator('#retry')).to_be_visible()
    private_absent()
    begin(1280,'EN','B06')
    toggle()
    release('items')
    # Let the actual read deadline expire, with no fake clocks.
    expect(p.locator('#app [role=alert]')).to_be_visible(timeout=19000)
    private_absent()
    details[-1].fulfill(json=payload('items','Marigold'),headers=headers)
    private_absent()
def lifecycle():
    begin(390,'EN','B06')
    state.update(pause=True)
    with p.expect_request(origin+'api/v1/session'):
        p.evaluate("""()=>{
          dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
          if(document.querySelector('#app input, header .ap-context')) throw Error('pagehide exposure');
          dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
    private_absent()
    release('items')
    assert len(sessions)==1
    with p.expect_request(origin+'api/v1/workspace/items'):p.select_option('#language','BN')
    private_absent()
    details[-1].fulfill(json=payload('items','Juniper'),headers=headers)
    expect(rows.first).to_contain_text('Juniper')
    details[0].fulfill(json=payload('items','Marigold'),headers=headers)
    expect(rows.first).to_contain_text('Juniper')
    assert len(sessions)==1
    toggle()
    release('items')
    with p.expect_request(origin+'api/v1/workspace/'+stock):
        p.evaluate("location.hash='"+business+"/stock/B22'")
    private_absent()
    details[-1].fulfill(json=payload(stock,'Juniper'),headers=headers)
    expect(p.locator('.ap-report-row').first).to_contain_text('Juniper')
    details[-2].fulfill(json=payload('items','Marigold'),headers=headers)
    expect(p.locator('.ap-report-row').first).to_contain_text('Juniper')
    toggle()
    p.evaluate("window.authEvent('SIGNED_OUT')")
    sessions[-1].fulfill(json=session(),headers=headers)
    expect(p.locator('#state')).to_be_visible()
    private_absent()
    begin(411,'EN','B22')
    toggle()
    p.evaluate("window.actor='invented-B'")
    sessions[-1].fulfill(json=session(),headers=headers)
    expect(p.locator('#retry')).to_be_visible()
    private_absent()
    begin(768,'EN','B06')
    p.evaluate("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
    assert switch(p)
    expect(p.locator('#retry')).to_be_visible()
    private_absent()
    begin(411,'EN','B22')
    toggle()
    release(stock)
    p.evaluate("window.actor='changed-before-detail'")
    details[-1].fulfill(json=payload(stock,'Marigold'),headers=headers)
    expect(p.locator('#retry')).to_be_visible()
    private_absent()
    begin(390,'EN','B06')
    state.update(label='Juniper')
    p.goto('https://destination.invalid/')
    with p.expect_request(origin+'api/v1/session'):p.go_back(wait_until='commit')
    expect(rows.first).to_contain_text('Juniper')
    expect(field).to_have_value('')
with sync_playwright() as pw, isolated(pw) as ctx:
    p=ctx.pages[0]
    p.set_default_timeout(4200)
    state={};sessions=[];details=[];calls=[];errors=[];writes=[]
    dev=ctx.new_cdp_session(p)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',serve)
    p.add_init_script("""window.actor='invented-A';window.supabase={AuthClient:class {
       onAuthStateChange(callback){window.authEvent=callback}
       async getSession(){return {data:{session:{user:{id:actor},access_token:'isolated-synthetic'}}}}
    }}""")
    field=p.locator('#app input.ap-search')
    if sys.argv[1] in ('simulated','trusted'):
      for w in (390,1280,320,360,411,768):
        for lang in ('BN','ENG_BNG','EN'):
            for screen in ('B06','B22'):matrix(w,lang,screen)
        print(sys.argv[1],'tab returns',w,'3 languages x 2 screens',flush=True)
    else:
        {'draft':draft,'races':races,'lifecycle':lifecycle,'scope':scope,'authority':authority,\
         'owner':owner,'publication':publication,'back':back}[sys.argv[1]]()
    assert not errors and not writes,(errors,writes)
    print(sys.argv[1],'completed, no unexpected requests or browser errors')
`,mode],{stdio:'inherit'});
});
