import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed workplace shows available scopes and delegable rights in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    day=(datetime.now(timezone.utc)+timedelta(days=60)).date().isoformat()
    origin=info['origin']
    base=origin+'/#/o/shell/O11/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'
    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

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
        p.allow=None
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op in ['catalog','status','hierarchy','reviews','my_requests','work_context','my_authority'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if p.allow==op and actor=='manager':
                    p.allow=None
                    data=req.post_data_json['input']
                    if op=='enroll_device':
                        assert data['principal_id']==info['users']['manager']['principal']
                        assert data['public_key_fingerprint'] in ('NOT-A-FINGERPRINT','5e'*32)
                        assert data['valid_from'] and data['valid_to']==day+'T12:00:00.000Z'
                    else:
                        assert op=='revoke_device' and data['device_id']==info['devices']['working']
                        assert data['reason']=='Phone lost on the bus' and data['effective_at']
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'work_context')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('SwitchContext',' · MAIN',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        branch=p.locator('.ap-workplace[data-kind=PLACE]',has_text='Synthetic Main Branch · MAIN')
        mine=p.locator('.ap-workplace[data-kind=MYGRANT]',has_text='SwitchContext ·')
        expect(branch).to_have_count(1)
        expect(p.locator('.ap-workplace[data-kind=CURRENT]')).to_have_count(1)
        for k in ('ws.screen.workplace','ws.places','ws.myGrants'):
            expect(p.locator('#app')).to_contain_text(words[k][lang])
        layout(p,lang,'workplace')
        for item,op in [(branch,'switch_context'),(branch,'check_scope'),(mine.first,'delegate_authority')]:
            link=item.locator('a[href*="/'+op+'/"]')
            expect(link).to_contain_text(words['ws.op.'+op][lang])
            link.click()
            target=p.locator('.ap-sheet form select').first
            expect(target).to_have_value('0')
            expect(target).to_be_disabled()
            layout(p,lang)
            p.goto(base+'work_context')
            expect(branch).to_have_count(1)
        assert not p.writes
        p.close()
    p=open_page('viewer','EN')
    expect(p.locator('.ap-work-rights')).to_have_text('Your authority here: 0 actions allowed')
    expect(p.locator('.ap-workplace .ap-button')).to_have_count(0)
    p.close()
    assert count()==before

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_workplace'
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
