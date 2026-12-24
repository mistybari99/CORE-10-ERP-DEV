import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed opening list and held controls stay read-only in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    base=origin+'/#/o/opening/B12/'+info['tenant']+'/f/'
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
                if op in ['catalog','status','hierarchy','reviews','my_requests','forms','duplicates','openings'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'openings')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('StageOpening','stage_opening','ApproveOpening','approve_opening','register_identity_crosswalk',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    for lang in ('BN','ENG_BNG','EN'):
        p=open_page('staff',lang)
        empty='No data yet' if lang!='BN' else 'এখনো তথ্য নেই'
        held='Not open yet' if lang=='EN' else 'এখনো চালু হয়নি'
        expect(p.locator('#app .ap-note',has_text=empty)).to_have_count(1)
        expect(p.locator('.ap-asof')).to_be_visible()
        assert 'openings' in p.posts
        layout(p,lang)
        for op in ('stage_opening','register_identity_crosswalk'):
            p.goto(base+op)
            control=p.locator('.ap-held-control')
            expect(control).to_be_disabled()
            expect(control).to_contain_text(held)
            layout(p,lang,'opening' if op=='stage_opening' else None)
            p.locator('.ap-sheet button[type=submit]').click()
            expect(p.locator('.ap-form [role=status]')).to_be_visible()
        # ApproveOpening is open (C-22, 122): no held control. The form says that sending from it is still to come, and sends nothing.
        p.goto(base+'approve_opening')
        expect(p.locator('.ap-form')).to_be_visible()
        expect(p.locator('.ap-held-control')).to_have_count(0)
        expect(p.locator('#app')).to_contain_text({'EN':'Submission from this form is pending','ENG_BNG':'Submission from this form is pending','BN':'এই ফর্ম থেকে জমা দেওয়ার সুবিধা এখনো'}[lang])
        expect(p.locator('.ap-sheet button[type=submit]')).to_be_disabled()
        layout(p,lang)
        assert not p.writes
        p.close()
        p=open_page('owner',lang)
        expect(p.locator('.ap-asof')).to_be_visible()
        layout(p,lang)
        assert not p.writes
        p.close()
    assert count()==before

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_opening'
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
