import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed journal and chart holds show reasons without a write in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/money/O23/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'

    def open_page(actor,lang):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        p=browser.new_page(viewport={'width':390,'height':860},device_scale_factor=2,locale='en-US',timezone_id='America/New_York')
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
                if op in ['catalog','status','hierarchy','reviews','my_requests','forms','duplicates','b04_books'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'b04_books')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('PostJournal','ReverseJournal','b04_post_journal','b04_reverse_journal','b04_publish_fx_rate','b04_register_chart_definition','PublishFxRate','PublishFXRate',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

    for lang in ('BN','ENG_BNG','EN'):
        for actor in ('accountant','treasurer'):
            p=open_page(actor,lang)
            p.goto(origin+'/#/o/money/O23')
            expect(p.locator('#app .ap-asof' if actor=='accountant' else '#app [role=alert]')).to_be_visible()
            expect(p.locator('#app p[role=note]')).to_contain_text(words['ws.provisionalMark'][lang])
            layout(p,lang)
            assert not p.writes
            p.close()
        p=open_page('treasurer',lang)
        for op,reason in [('b04_post_journal','POSTING_NOT_ADMITTED'),('b04_reverse_journal','POSTING_NOT_ADMITTED'),
                          ('b04_register_chart_definition','EVIDENCE_PRODUCER_HELD'),('b04_publish_fx_rate','FX_SOURCE_EVIDENCE_NOT_ADMITTED')]:
            p.goto(origin+'/#/o/money/O23')
            p.wait_for_selector('#app [role=alert]')
            p.locator('.ap-extra>summary').click()
            p.wait_for_selector('.ap-extra .ap-fold')
            if p.locator('.ap-extra .ap-fold:not([open])').count(): p.locator('.ap-extra .ap-fold>summary').click()      # built, not live: one line with a count
            p.locator('a[href="'+base[len(origin)+1:]+op+'"]').click()
            sheet=p.locator('.ap-sheet')
            expect(sheet.locator('p[role=note]')).to_contain_text(words['ws.provisionalMark'][lang])
            expect(sheet.locator('.ap-held-control')).to_be_disabled()
            expect(sheet.locator('.ap-held-control')).to_contain_text(words['ws.outcome.HELD'][lang])
            expect(sheet).to_contain_text(words['ws.hold.'+reason][lang],use_inner_text=True)
            expect(sheet.locator('button[type=submit]:enabled')).to_have_count(0)
            sheet.locator('form > button.ap-button').click()
            expect(sheet.locator('form [role=status]')).to_contain_text(words['ws.explore.unlock.HELD'][lang])
            layout(p,lang,'journal' if op=='b04_post_journal' else None)
        assert not p.writes
        p.close()
    assert count()==before

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_book_holds'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db],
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
