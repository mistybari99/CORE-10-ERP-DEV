import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed requests and reviews preserve held, offline and unverified controls',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, re, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    request=info['review']
    base=origin+'/#/o/approvals/O06/'+info['tenant']+'/f/'
    mine=base.replace('/O06/','/O07/')
    endpoint=origin+'/api/v1/workspace/'
    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

    def open_page(actor,lang,unverified=False):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        p=browser.new_page(viewport={'width':390,'height':860},device_scale_factor=2,locale='en-US')
        p.set_default_timeout(12000)
        p.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                          "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        p.posts=[]
        p.writes=[]
        p.allow=None
        p.held=[]
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op=='my_authority':
                    # The Owner directory reads current action facts after navigation.
                    # Permit only this read at this exact root, never a command envelope.
                    body=req.post_data_json
                    actions=body['input']['actions']
                    assert body==dict(tenant_id=info['tenant'],scope_id=info['scope'],input=dict(actions=actions))
                    assert isinstance(actions,list) and 1<=len(actions)<=64 and len(set(actions))==len(actions)
                    assert all(isinstance(k,str) and re.fullmatch('[A-Za-z0-9_.:/-]{1,160}',k) for k in actions)
                    return route.continue_()
                if unverified and op in ('catalog','status'):   # the state of a company comes with its catalog, or alone: neither says here that it is synthetic
                    response=route.fetch()
                    body=response.json()
                    state=body['reads']['status']['body'] if op=='catalog' else body
                    del state['rows'][0]['synthetic_scope']
                    return route.fulfill(response=response,json=body)
                if op in ['catalog','status','hierarchy','reviews','my_requests','review_subject'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if p.allow==op:
                    p.allow=None
                    p.held.append(route)
                    return
            route.abort()
        p.route('**/*',guard)
        p.goto(mine+'my_requests' if actor!='rev1' else base+'reviews')
        return p

    def withdraw(p):
        return p.locator('.ap-request',has_text='400 XTS').locator('a[href*="/withdraw_request/"]')

    for lang,title in [('EN','My requests'),('BN','আমার অনুরোধ'),('ENG_BNG','My requests · আমার অনুরোধ')]:
        p=open_page('req',lang)
        reviewer=open_page('rev1',lang)
        expect(p.locator('.ap-title')).to_have_text(title)
        expect(withdraw(p)).to_have_count(1)
        expect(p.locator('.ap-request[data-kind=LAPSED]')).to_have_count(0)
        expect(p.locator('.ap-request').first).to_contain_text(words['ws.field.version'][lang],use_inner_text=True)
        expect(reviewer.locator('.ap-review',has_text='fixture.note.publish').locator('a[href*="/review_return/"]')).to_have_count(1)
        reviewer.goto(mine+'my_requests')
        lapsed=reviewer.locator('.ap-request[data-kind=LAPSED]',has_text='fixture.note.lapsed')
        expect(lapsed).to_contain_text(words['ws.lapsedRequests'][lang],use_inner_text=True)
        expect(lapsed.locator('a[href*="/expire_request/"]')).to_have_count(1)
        reviewer.goto(base+'reviews')
        expect(reviewer.locator('.ap-review',has_text='fixture.note.publish')).to_have_count(1)
        assert 'my_requests' in p.posts and 'reviews' in reviewer.posts
        for page in (p,reviewer):
            for width in (320,360,390,768,1280):
                page.set_viewport_size(dict(width=width,height=860))
                page.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
                page.evaluate('document.fonts.ready')
                assert page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
                bad=page.locator('#app :is(button,summary,input,select,textarea,a):visible').evaluate_all(
                    'els=>els.filter(e=>{const r=e.getBoundingClientRect();return r.width<43.5||r.height<43.5}).map(e=>e.className)')
                assert not bad,(width,bad)
                if page==p and os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'requests-{lang}-{width}.png'),scale='css')
            assert not page.writes
            page.close()
    p=open_page('viewer','EN')
    expect(p.locator('.ap-asof')).to_be_visible()
    expect(p.locator('#app article')).to_have_count(0)
    p.goto(base+'reviews')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    p.close()
    p=open_page('req','EN')
    for op in ('return_request','adopt_request'):
        p.goto(mine+op)
        expect(p.locator('.ap-held-control')).to_be_disabled()
    p.goto(mine+'my_requests')
    withdraw(p).click()
    submit=p.locator('.ap-sheet button[type=submit]')
    expect(submit).to_be_enabled()
    p.context.set_offline(True)
    expect(submit).to_be_disabled()
    p.context.set_offline(False)
    expect(submit).to_be_enabled()
    assert not p.writes
    p.close()
    p=open_page('req','EN',True)
    withdraw(p).click()
    expect(p.locator('[data-environment=UNVERIFIED]')).to_be_visible()
    expect(p.locator('.ap-sheet button[type=submit]')).to_be_disabled()
    assert 'withdraw_request' not in p.posts
    expect(p.locator('.ap-sheet [role=status]:visible')).to_have_count(0)
    p.close()
    assert count()==before

    def decide(actor,op,title,reason,expected):
        p=open_page(actor,'EN')
        listing=base+'reviews' if op.startswith('review_') else mine+'my_requests'
        p.goto(listing)
        p.locator('#app article',has_text=title).locator('a[href*="/'+op+'/"]').click()
        submit=p.locator('.ap-sheet button[type=submit]')
        submit.click()
        expect(p.locator('.ap-sheet [role=alert]:visible',has_text='Reason')).to_be_visible()
        p.fill('#ap-input-reason',reason)
        if op!='review_acknowledge':
            submit.click()
            expect(p.locator('.ap-confirm-warning')).to_contain_text('I understand')
            p.check('#ap-input-confirm')
        assert not p.writes
        p.allow=op
        submit.click()
        expect(submit).to_be_disabled()
        p.select_option('#ap-form-language','BN')
        expect(p.locator('.ap-sheet [aria-live]')).to_be_visible()
        p.locator('.ap-sheet form').evaluate('f=>f.requestSubmit()')
        p.select_option('#ap-form-language','EN')
        assert len(p.held)==1
        p.held[0].continue_()
        done=p.locator('.ap-decision')
        expect(done).to_have_count(1)
        expect(done).to_contain_text(expected)
        p.goto(origin+'/#/o')
        expect(p.locator('.ap-sheet')).to_have_count(0)
        p.goto(listing)
        expect(done).to_contain_text(expected)
        for lang in ('ENG_BNG','EN'):
            p.select_option('#language',lang)
            expect(done).to_have_count(1)
        assert p.posts.count(op)==1 and p.writes==[op]
        if op=='review_acknowledge':
            assert request['request_id'] not in done.text_content()
            p.goto(listing+'/'+request['request_id'])
            expect(p.locator('.ap-asof')).to_be_visible()
            expect(done).to_have_count(0)
        if op=='withdraw_request':
            expect(done).to_contain_text('XTS 400',use_inner_text=True)
            assert request['request_id'] not in done.inner_text()
            done.locator('.ap-info').click()
            expect(done).to_contain_text(request['request_id'],use_inner_text=True)
        p.close()

    decide('rev1','review_acknowledge','fixture.note.publish','Seen','Acknowledged')
    decide('rev2','review_return','fixture.note.publish','Attach the quote','Returned')
    decide('req','withdraw_request','400 XTS','Duplicate','Withdrawn')
    decide('rev1','expire_request','fixture.note.lapsed','Window ended','Expired')
    for lang in ('EN','ENG_BNG','BN'):
        p=open_page('req',lang)
        expect(p.locator('#app')).to_contain_text('Attach the quote',use_inner_text=True)
        if lang=='EN':
            for word in ('Returned','Withdrawn','Expired','Version'):
                expect(p.locator('#app')).to_contain_text(word,use_inner_text=True)
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                p.set_viewport_size(dict(width=width,height=860))
                p.locator('.ap-request',has_text='Attach the quote').first.evaluate("el=>el.scrollIntoView({block:'center'})")
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'feedback-{lang}-{width}.png'),scale='css')
        p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_requests'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db,'ui_b02i_browser'],
                                env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            def count(): return int(psql('SELECT count(*) FROM ops.command_receipt',db=db))
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(info,browser,count)
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:['ignore','inherit','inherit']});
});
