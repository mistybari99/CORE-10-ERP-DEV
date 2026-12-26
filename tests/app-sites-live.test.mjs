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
        p.allow=None
        p.fail_read=False
        def guard(route):
            req=route.request
            if req.url.startswith(origin+'/') and req.method=='GET': return route.continue_()
            if req.url.startswith(endpoint) and req.method=='POST':
                op=req.url[len(endpoint):]
                p.posts.append(op)
                if op=='hierarchy' and p.fail_read:
                    p.fail_read=False
                    return route.fulfill(status=503,json={'code':'unavailable'})
                if op in ['catalog','status','hierarchy','reviews','my_requests'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if actor=='manager' and op==p.allow:
                    p.allow=None
                    data=req.post_data_json['input']
                    if op=='create_site':
                        assert data['business_id']==hierarchy['business'] and data['effective_from']
                        assert data['site_kind']=='SHOP' and data['site_code']=='STATION'
                    elif op=='configure_location':
                        assert data['site_id']==hierarchy['main'] and data['location_kind']=='SAFE' and data['effective_from']
                    else:
                        assert op=='resume_site' and data['site_id']==hierarchy['paused'] and data['effective_at']
                        assert data['review_evidence_id'] and len(data['reconciliation_ids'])==1
                    return route.continue_()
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
    # a member without any right here; the one who writes down papers finds his business
    p=open_page('viewer','EN')
    expect(p.locator('#app [role=alert]')).to_have_count(1)
    expect(p.locator('.ap-hierarchy')).to_have_count(0)
    p.close()
    assert count()==before

    p=open_page('manager','EN')
    row('Synthetic Corner Shop').locator('a[href$="/create_site"]').click()
    form=p.locator('.ap-sheet form')
    submit=form.locator('button[type=submit]')
    form.locator('#ap-input-site_name').fill('Synthetic Station Road Branch')
    submit.click()
    expect(form.locator('[role=alert]:visible')).to_be_visible()
    assert not p.writes
    form.locator('#ap-input-site_code').fill('STATION')
    form.locator('#ap-input-site_kind').select_option('SHOP')
    form.locator('#ap-start-now').check()
    p.allow='create_site'
    submit.click()
    done=p.locator('.ap-site-result')
    expect(done).to_contain_text('Done')
    expect(done).to_contain_text('Synthetic Station Road Branch · STATION')
    expect(done).to_contain_text('Active',use_inner_text=True)
    p.fail_read=True
    done.locator('.ap-again').click()
    expect(done.locator('[role=alert]')).to_be_visible()
    expect(done).to_contain_text('Done')
    done.locator('[role=alert] button.ap-button').click()
    expect(done).to_contain_text('Synthetic Station Road Branch · STATION')
    expect(done).to_contain_text('Done')
    assert p.writes==['create_site']
    p.goto(base)
    expect(row('Synthetic Station Road Branch · STATION')).to_contain_text('Active')
    row('Synthetic Lake Road Branch · LAKE').locator('a[href$="/resume_site"]').click()
    form.locator('#ap-start-now').check()
    form.locator('#ap-input-review_evidence_id').select_option(index=1)
    form.locator('#ap-input-reconciliation_ids').select_option(index=0)
    p.allow='resume_site'
    submit.click()
    expect(done).to_contain_text('Synthetic Lake Road Branch · LAKE')
    expect(done).to_contain_text('Active',use_inner_text=True)
    p.goto(base)
    expect(row('Synthetic Lake Road Branch · LAKE')).to_contain_text('Active')
    assert p.writes==['create_site','resume_site']
    # The safe of a shop (206). The server takes no other moment than now, so the form asks for none.
    row('Synthetic Main Branch · MAIN').locator('a[href$="/configure_location"]').click()
    form.locator('#ap-input-location_kind').select_option('SAFE')
    expect(form.locator('#ap-input-effective_from')).to_be_hidden()
    expect(form.locator('#ap-start-now')).to_be_hidden()
    if os.getenv('APP_SHOTS'):
        for width in (390,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'add-safe-{width}.png'),scale='css',full_page=True)
    p.allow='configure_location'
    with p.expect_response(endpoint+'configure_location') as added: submit.click()
    assert added.value.status==200,added.value.text()
    assert p.writes==['create_site','resume_site','configure_location']
    p.close()
    assert count()==before+3
    for lang in ('EN','BN','ENG_BNG'):
        p=open_page('manager',lang)
        lake=row('Synthetic Lake Road Branch · LAKE')
        expect(lake).to_contain_text(words['ws.value.ACTIVE'][lang])
        expect(lake.locator('a[href$="/resume_site"]')).to_have_count(0)
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                p.set_viewport_size(dict(width=width,height=860))
                lake.evaluate("el=>el.scrollIntoView({block:'center'})")
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'reopened-{lang}-{width}.png'),scale='css')
        p.close()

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
