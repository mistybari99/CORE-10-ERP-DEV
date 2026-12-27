import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed reviewer roles bind each action to its current assignment in all three languages',()=>{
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
    base=origin+'/#/o/people/O09/'+info['tenant']+'/f/'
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
                if op in ['catalog','status','hierarchy','reviews','my_requests','roles','staff'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if actor=='manager' and p.allow==op:
                    p.allow=None
                    value=req.post_data_json['input']
                    if op=='assign_role' and value['reviewer_role']=='stock_checker':
                        assert value['expected_version']==2 and value['principal_id']==info['users']['staff']['principal']
                    elif op=='assign_role':
                        assert value['valid_to']==day+'T12:00:00.000Z'
                        assert value['expected_version']==0 and value['reviewer_role']=='cash_checker'
                        assert value['principal_id']==info['users']['rev1']['principal']
                    else:
                        assert op=='revoke_role' and value['reviewer_role']=='stock_checker'
                        assert value['principal_id']==info['users']['staff']['principal']
                        assert value['reason']=='Moved to another shop' and value['expected_version']==1
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'roles')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('stock_checker','cash_checker',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        given=p.locator('.ap-role',has_text='stock_checker · '+info['users']['staff']['principal'][:8])
        free=p.locator('.ap-role',has_text='cash_checker')
        expect(given).to_have_count(1)
        expect(p.locator('#app')).to_contain_text(words['ws.screen.roles'][lang])
        expect(given).to_contain_text(words['ws.value.ASSIGN'][lang],use_inner_text=True)
        expect(free).to_have_count(1)
        layout(p,lang,'roles')
        for item,op in [(given,'revoke_role'),(free,'assign_role')]:
            link=item.locator('a[href*="/'+op+'/"]')
            expect(link).to_contain_text(words['ws.op.'+op][lang])
            link.click()
            target=p.locator('.ap-sheet form select').first
            expect(target).to_have_value('0')
            expect(target).to_be_disabled()
            layout(p,lang)
            p.goto(base+'roles')
            expect(given).to_have_count(1)
        p.goto(base+'register_role_key')
        expect(p.locator('.ap-sheet form')).to_be_visible()
        layout(p,lang)
        assert not p.writes
        p.close()
    p=open_page('viewer','EN')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    expect(p.locator('.ap-role')).to_have_count(0)
    p.close()
    assert count()==before

    # Who may give and take back duties, and may not read the list of the staff, still gets the form.
    p=open_page('manager','BN')
    asked=[]
    def closed(route):
        asked.append(1); route.fulfill(status=403,content_type='application/json',body=json.dumps(dict(code='not_authorized')))
    p.route(endpoint+'staff',closed)
    p.locator('.ap-role',has_text='stock_checker').locator('a[href*="/revoke_role/"]').click()
    expect(p.locator('#ap-input-reason')).to_be_visible(); expect(p.locator('.ap-sheet button[type=submit]')).to_be_enabled(); assert asked
    p.close()

    p=open_page('manager','EN')
    def assignment(key,person):
        return p.locator('.ap-role',has_text=key+' · '+info['users'][person]['principal'][:8])
    p.locator('.ap-role',has_text='cash_checker').locator('a[href*="/assign_role/"]').click()
    p.select_option('#ap-input-principal_id',info['users']['rev1']['principal'])
    p.fill('#ap-input-valid_to',day+'T18:00')
    p.allow='assign_role'
    submit=p.locator('.ap-sheet button[type=submit]')
    done=p.locator('.ap-role-result')
    submit.click()
    expect(done).to_contain_text('Done')
    expect(done).to_contain_text('Given')
    done.locator('a').click()
    expect(assignment('cash_checker','rev1')).to_contain_text('Given')
    assignment('stock_checker','staff').locator('a[href*="/revoke_role/"]').click()
    submit.click()
    expect(p.locator('.ap-sheet [role=alert]:visible',has_text='Reason')).to_be_visible()
    assert p.writes==['assign_role']
    p.fill('#ap-input-reason','Moved to another shop')
    submit.click()
    expect(p.locator('.ap-confirm-warning')).to_be_visible()
    assert p.writes==['assign_role']
    p.check('#ap-input-confirm')
    p.allow='revoke_role'
    submit.click()
    expect(done).to_contain_text('Done')
    expect(done).to_contain_text('Taken back')
    done.locator('a').click()
    expect(assignment('stock_checker','staff')).to_contain_text('Taken back')
    assert p.writes==['assign_role','revoke_role']
    p.close()
    assert count()==before+2
    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        expect(assignment('cash_checker','rev1')).to_contain_text(words['ws.value.ASSIGN'][lang])
        expect(assignment('stock_checker','staff')).to_contain_text(words['ws.value.REVOKE'][lang])
        assignment('stock_checker','staff').evaluate("el=>el.scrollIntoView({block:'center'})")
        layout(p,lang,'rolechange')
        p.close()

    p=open_page('manager','EN')
    p.locator('.ap-role',has_text='stock_checker').filter(has_not_text=info['users']['staff']['principal']).locator('a[href*="/assign_role/"]').click()
    expect(p.locator('#ap-input-principal_id')).to_be_visible()
    expect(p.locator('#ap-input-principal_id option[value="'+info['users']['staff']['principal']+'"]')).to_have_count(0)
    p.goto(base+'roles')
    assignment('stock_checker','staff').locator('a[href*="/assign_role/"]').click()
    expect(p.locator('.ap-sheet form select').first).to_be_disabled()
    expect(p.locator('#ap-input-principal_id')).to_have_count(0)
    p.allow='assign_role'
    p.locator('.ap-sheet button[type=submit]').click()
    expect(p.locator('.ap-role-result')).to_contain_text('Given')
    p.locator('.ap-role-result a').click()
    expect(assignment('stock_checker','staff')).to_contain_text('Given')
    assert p.writes==['assign_role'] and count()==before+3
    p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_roles'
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
