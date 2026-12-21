import test from 'node:test';
import {execFileSync} from 'node:child_process';

// S13 UI002-04 and no-grant boundary. The original tracking test stays pending #266.
test('settings use the server clock, effective and historical states, and exact-scope authority',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser):
    origin=info['origin']
    op='resolve_effective_configuration'
    path=origin+'/api/v1/workspace/'+op
    posts=[]
    def open_settings(actor,lang):
        user=info['users'][actor]
        session=dict(access_token=user['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                     refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                     app_metadata={},user_metadata={},is_anonymous=False))
        page=browser.new_page(viewport={'width':390,'height':860},locale='en-US')
        page.set_default_timeout(12000)
        page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                             "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        page.on('request',lambda r: posts.append(r.url) if r.url==path else None)
        with page.expect_response('**/workspace/work_context') as ctx:
            page.goto(origin+'/#/o/settings/O15/'+info['tenant']+'/f/'+op)
        clock=page.locator('#ap-clock').get_attribute('datetime')
        assert clock.endswith('Z') and page.evaluate('args=>Date.parse(args[0])===Date.parse(args[1])',[clock,ctx.value.headers['date']])
        return page,clock

    def lookup(p,state):
        before=len(posts)
        with p.expect_response(path) as received:
            p.locator('.ap-sheet button[type=submit]').click()
        response=received.value
        assert response.status==200,response.status
        row=response.json()['rows'][0]
        assert row['state']==state and len(posts)==before+1
        body=response.request.post_data_json
        assert set(body)=={'tenant_id','scope_id','input'}
        assert set(body['input'])=={'setting_key','selectors','as_of'}
        result=p.locator('#ap-resolution')
        expect(result).to_have_attribute('data-state',state)
        assert row['definition_version'] not in result.inner_text()
        result.locator('.ap-info').click()
        expect(result).to_contain_text(row['definition_version'])
        for key in ['policy_epoch','effective_value_ref','origin_scope_ref']:
            if row.get(key) is not None:
                expect(result).to_contain_text(str(row[key]))
        result.locator('.ap-info').click()
        expect(result.locator('..').locator('.ws-good')).to_have_count(0)
        assert result.evaluate('el=>el.querySelector("h4").getBoundingClientRect().bottom <= el.querySelector("dl").getBoundingClientRect().top')
        return body,row

    for lang in ('BN','ENG_BNG','EN'):
        posts.clear()
        p,clock=open_settings('owner',lang)
        p.select_option('#ap-setting','attribute.schema')
        ref=p.locator('#ap-attribute option[data-key=customer_grade]').first.get_attribute('value')
        p.select_option('#ap-attribute',ref)
        body,row=lookup(p,'ACTIVE')
        assert row['effective_value_ref']==ref and body['input']['selectors']==[dict(kind='attribute_key',record_ref=ref)]
        assert body['input']['as_of']==clock and body['scope_id']==info['scope']
        for width in (320,360,390,411,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.evaluate('document.fonts.ready')
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            assert p.locator('.ap-sheet').evaluate("""s=>s.scrollWidth<=s.clientWidth &&
              [...s.querySelectorAll('button,summary,input,select,textarea,a')].filter(e=>e.getClientRects().length).every(e=>{
                const t=e.matches('[type=checkbox],[type=radio]')?e.closest('label'):e;
                const {width,height}=t.getBoundingClientRect();return width>=43.5 && height>=43.5;
              })""")
            expect(p.locator('#ap-resolution')).to_be_visible()
            visible=p.locator('.ap-sheet').inner_text()
            assert all(k not in visible for k in [clock,ref,'customer_grade','attribute.schema',op])
            if os.getenv('APP_SHOTS') and width in (390,1280):
                p.locator('#ap-resolution').scroll_into_view_if_needed()
                p.screenshot(path=f"{os.environ['APP_SHOTS']}/settings-history-{lang}-{width}.png")
        p.context.set_offline(True)
        expect(p.locator('.ap-sheet button[type=submit]')).to_be_disabled()
        expect(p.locator('#ap-resolution')).to_have_attribute('data-state','ACTIVE')
        p.context.set_offline(False)
        expect(p.locator('.ap-sheet button[type=submit]')).to_be_enabled()
        p.locator('.ap-sheet input[type=checkbox]').check()
        p.locator('#ap-as-of').fill('2001-01-01T06:00')
        before,_=lookup(p,'NO_CURRENT_EFFECT')
        assert before['input']['as_of']=='2001-01-01T00:00:00.000Z'
        assert before['input']['selectors']==[dict(kind=k,record_ref=ref) for k in ['attribute_key','entity_kind']]
        p.select_option('#ap-setting','sales.price')
        lookup(p,'UNSUPPORTED')
        expect(p.locator('#ap-resolution')).not_to_contain_text('SETTING_FAMILY_NOT_BUILT_IN_G')
        assert len(posts)==3
        p.close()
    posts.clear()
    p,_=open_settings('manager','EN')
    p.select_option('#ap-setting','sales.price')
    body,_=lookup(p,'UNSUPPORTED')
    assert body['scope_id']==info['workplace']['site_scope']
    p.select_option('#ap-setting','tracking.dimension')
    expect(p.locator('.ap-sheet button[type=submit]')).to_be_disabled()
    assert len(posts)==1
    p.close()
    posts.clear()
    p,_=open_settings('viewer','EN')
    p.select_option('#ap-setting','sales.price')
    expect(p.locator('.ap-form .ap-pending')).to_be_visible()
    expect(p.locator('.ap-sheet button[type=submit]')).to_be_disabled()
    expect(p.locator('#ap-resolution')).to_have_count(0)
    assert not posts
    p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_config'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db,'ui_002_browser'],
                                env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            receipts=psql('SELECT count(*) FROM ops.command_receipt',db=db)
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                exercise(info,browser)
                assert psql('SELECT count(*) FROM ops.command_receipt',db=db)==receipts
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:['ignore','inherit','inherit']});
});
