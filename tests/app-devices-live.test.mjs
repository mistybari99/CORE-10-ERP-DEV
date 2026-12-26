import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed devices show revocation, retained work and self enrollment in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, re, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/devices/O12/'+info['tenant']+'/f/'
    endpoint=origin+'/api/v1/workspace/'
    words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
    made=[]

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
        p.spoil=False
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op in ['catalog','status','hierarchy','reviews','my_requests','devices'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if p.allow==op and actor=='manager':
                    p.allow=None
                    data=req.post_data_json['input']
                    if op=='enroll_device':
                        assert data['principal_id']==info['users']['manager']['principal']
                        assert re.fullmatch('[0-9a-f]{64}',data['public_key_fingerprint']) and data['device_key'].endswith('-'+data['public_key_fingerprint'][:8])
                        life=datetime.fromisoformat(data['valid_to'])-datetime.fromisoformat(data['valid_from'])
                        assert abs(life.total_seconds()/86400-365)<0.01
                        made.append(data)
                        if p.spoil:
                            p.spoil=False
                            return route.continue_(post_data=json.dumps({**req.post_data_json,'input':{**data,'public_key_fingerprint':'NOT-A-FINGERPRINT'}}))
                    else:
                        assert op=='revoke_device' and data['device_id']==info['devices']['working']
                        assert data['reason']=='Phone lost on the bus' and data['effective_at']
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'devices')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('synthetic-shop-phone','synthetic-old-tablet',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        working=p.locator('.ap-device',has_text='synthetic-shop-phone')
        ended=p.locator('.ap-device',has_text='synthetic-old-tablet')
        expect(working).to_have_count(1)
        prefix='7c'*6
        assert prefix not in working.inner_text()
        working.locator('.ap-info').click()
        expect(working.locator('.ap-infotext:visible')).to_contain_text(prefix)
        working.locator('.ap-info').click()
        assert prefix not in working.inner_text()
        expect(p.locator('#app')).to_contain_text(words['ws.screen.devices'][lang])
        expect(working).to_contain_text(words['ws.value.ACTIVE'][lang],use_inner_text=True)
        for key in ('REVOKED','PRESERVED_FOR_REVIEW','NOT_CLAIMED'):
            expect(ended).to_contain_text(words['ws.value.'+key][lang],use_inner_text=True)
        expect(ended).to_contain_text('Screen broken',use_inner_text=True)
        expect(ended.locator('.ap-button')).to_have_count(0)
        layout(p,lang,'devices')
        # The device in hand is added with one button. No form asks for a key or a fingerprint.
        expect(p.locator('.ap-this-device .ap-buy-send')).to_have_text(words['ap.device.add.computer'][lang])
        expect(p.locator('a[href*="/enroll_device"]')).to_have_count(0)
        link=working.locator('a[href*="/revoke_device"]')
        expect(link).to_contain_text(words['ws.op.revoke_device'][lang])
        link.click()
        target=p.locator('.ap-sheet form select').first
        expect(target).to_have_value('0')
        expect(target).to_be_disabled()
        layout(p,lang)
        p.goto(base+'devices')
        expect(working).to_have_count(1)
        assert not p.writes
        p.close()
    p=open_page('viewer','EN')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    expect(p.locator('.ap-device')).to_have_count(0)
    p.close()
    assert count()==before

    p=open_page('manager','EN')
    add=p.locator('.ap-this-device .ap-buy-send')
    submit=p.locator('.ap-sheet button[type=submit]')
    done=p.locator('.ap-device-result')
    # What the server refuses is said on the page and leaves nothing behind.
    p.allow='enroll_device'
    p.spoil=True
    with p.expect_response(endpoint+'enroll_device') as refused:
        add.click()
    assert refused.value.status==400
    expect(p.locator('.ap-this-device [role=alert]')).to_be_visible()
    assert count()==before
    p.allow='enroll_device'
    add.click()
    expect(p.locator('.ap-device-have')).to_have_text(words['ap.device.have.computer']['EN'])
    expect(p.locator('.ap-device',has_text='Linux computer').last).to_contain_text('Active')
    # The server keeps exactly the fingerprint this browser made, and the browser knows itself after a reload.
    p.locator('.ap-this-device .ap-info').click()
    expect(p.locator('.ap-this-device .ap-infotext')).to_contain_text(made[-1]['public_key_fingerprint'])
    p.reload()
    expect(p.locator('.ap-device-have')).to_be_visible()
    expect(add).to_have_count(0)
    working=p.locator('.ap-device',has_text='synthetic-shop-phone')
    working.locator('.ap-button').click()
    submit.click()
    expect(p.locator('.ap-sheet [role=alert]:visible',has_text='Reason')).to_be_visible()
    assert 'revoke_device' not in p.writes
    p.fill('#ap-input-reason','Phone lost on the bus')
    p.check('#ap-start-now')
    submit.click()
    expect(p.locator('.ap-confirm-warning')).to_be_visible()
    assert 'revoke_device' not in p.writes
    p.check('#ap-input-confirm')
    p.allow='revoke_device'
    submit.click()
    expect(done).to_contain_text('Done')
    expect(done).to_contain_text('Kept for review')
    done.locator('a').click()
    for value in ('Phone lost on the bus','Revoked','Kept for review'):
        expect(working).to_contain_text(value,use_inner_text=True)
    assert p.writes==['enroll_device','enroll_device','revoke_device']
    assert count()==before+2
    p.close()
    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        ended=p.locator('.ap-device',has_text='synthetic-shop-phone')
        expect(ended).to_contain_text(words['ws.value.REVOKED'][lang])
        ended.evaluate("el=>el.scrollIntoView({block:'center'})")
        layout(p,lang,'ended')
        p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_devices'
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
