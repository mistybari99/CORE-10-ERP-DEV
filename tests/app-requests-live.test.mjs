import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed requests and reviews preserve held, offline and unverified controls',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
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
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if unverified and op=='status':
                    response=route.fetch()
                    body=response.json()
                    del body['rows'][0]['synthetic_scope']
                    return route.fulfill(response=response,json=body)
                if op in ['catalog','status','hierarchy','reviews','my_requests'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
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
