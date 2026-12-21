import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('signed site actions follow the hierarchy and site lifecycle in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    origin=info['origin']
    hierarchy=info['hierarchy']
    base=origin+'/#/o/setup/O05/'+info['tenant']+'/f/hierarchy'
    business='#/b/'+hierarchy['business']
    endpoint=origin+'/api/v1/workspace/'
    words=json.loads(Path('web/workspace-locales.json').read_text())['messages']

    def open_page(actor,lang):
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
                if op in ['catalog','status','hierarchy','reviews','my_requests'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
            route.abort()
        p.route('**/*',guard)
        p.goto(base)
        return p

    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        def row(text):
            return p.locator('.ap-hierarchy',has_text=text)
        main=row('Synthetic Main Branch · MAIN')
        lake=row('Synthetic Lake Road Branch · LAKE')
        expect(main).to_have_count(1)
        expect(p.locator('#app')).to_contain_text(words['ws.screen.business'][lang])
        expect(main).to_contain_text(words['ws.value.ACTIVE'][lang],use_inner_text=True)
        expect(lake).to_contain_text(words['ws.value.PAUSED'][lang],use_inner_text=True)
        def action(item,path,op):
            link=item.locator('a[href="'+path+'/business/f/'+op+'"]')
            expect(link).to_contain_text(words['ws.op.'+op][lang])
        for op in ('pause_site','close_site','configure_location'):
            action(main,business+'/s/'+hierarchy['main'],op)
        action(lake,business+'/s/'+hierarchy['paused'],'resume_site')
        expect(lake.locator('a[href$="/pause_site"]')).to_have_count(0)
        action(row('Synthetic Corner Shop'),business,'create_site')
        expect(row('Synthetic Traders Ltd')).to_contain_text('BDT',use_inner_text=True)
        expect(row('SHELF-A')).to_have_count(1)
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert not any(token in p.locator('#app').inner_text() for token in ('SHELF-A',hierarchy['main'],'pause_site'))
            if os.getenv('APP_SHOTS') and width in (390,1280):
                main.evaluate("el=>el.scrollIntoView({block:'center'})")
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'hierarchy-{lang}-{width}.png'),scale='css')
        links=p.locator('.ap-hierarchy a[href*="/business/f/"]').evaluate_all('els=>els.map(e=>e.href)')
        assert len(links)>=6
        for url in links:
            p.goto(url)
            sheet=p.locator('.ap-sheet')
            expect(sheet.locator('form')).to_be_visible()
            sheet.locator('details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            for width in (320,360,390,768,1280):
                p.set_viewport_size(dict(width=width,height=860))
                assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),(url,width)
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth'),(url,width)
        assert not p.writes
        p.close()
    p=open_page('staff','EN')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    expect(p.locator('.ap-hierarchy')).to_have_count(0)
    p.close()
    assert count()==before

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_sites'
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
