import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

// Publishing an attribute leaves this list when the server admits it. tests/app-master-publication-signed.test.mjs proves the live form.
const held=['register_party_person','register_party_alias','register_party_contact',
  ...(CONSOLE_OPS.publish_master_attribute.outcome==='HELD'?['publish_master_attribute']:[])];

test('signed party list shows organizations, current roles and held controls in all three languages',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg

def exercise(info,browser,count):
    before=count()
    day=(datetime.now(timezone.utc)+timedelta(days=20)).date().isoformat()
    origin=info['origin']
    base=origin+'/#/o/parties/'+info['tenant']+'/f/'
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
                if op=='my_authority':
                    body=req.post_data_json
                    assert set(body)=={'tenant_id','scope_id','input'} and body['tenant_id']==info['tenant']
                    assert body['input'] in [dict(actions=[key]) for key in ['RegisterParty']]
                    return route.continue_()
                if op in ['catalog','status','hierarchy','reviews','my_requests','parties'] and 'idempotency_key' not in req.post_data_json:
                    return route.continue_()
                p.writes.append(op)
                if op=='register_party' and actor=='owner' and p.allow:
                    data=req.post_data_json['input']
                    assert data['party_name']=='Synthetic Transport Co' and data['role_key']==p.allow
                    assert data['valid_to']==day+'T12:00:00.000Z'
                    p.allow=None
                    return route.continue_()
            route.abort()
        p.route('**/*',guard)
        p.goto(base+'parties')
        return p

    def layout(p,lang,shot=None):
        for width in (320,360,390,768,1280):
            p.set_viewport_size(dict(width=width,height=860))
            p.locator('#app details').evaluate_all('els=>els.forEach(e=>e.open=true)')
            assert p.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert p.locator('.ap-sheet').evaluate_all('els=>els.every(s=>s.scrollWidth<=s.clientWidth)')
            assert not any(token in p.locator('#app').inner_text() for token in ('RegisterParty','register_party',info['users']['staff']['principal'][:8]))
            if shot and os.getenv('APP_SHOTS') and width in (390,1280):
                p.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{shot}-{lang}-{width}.png'),scale='css')

    labels=json.loads(Path('web/app-locales.json').read_text())['messages']
    for lang in ('BN','ENG_BNG','EN'):
        p=open_page('owner',lang)
        supplier=p.locator('.ap-party',has_text='Synthetic Wholesale Ltd')
        customer=p.locator('.ap-party',has_text='Synthetic Corner Shop')
        expect(supplier).to_have_count(1)
        expect(supplier).to_contain_text('প্রতিষ্ঠান' if lang=='BN' else 'Organisation',use_inner_text=True)
        for item,role,screen in ((supplier,'supplier','B11'),(customer,'customer','B10')):
            expect(item).to_contain_text(role)
            expect(item).to_contain_text(labels['ap.screen.'+screen][lang],use_inner_text=True)
        layout(p,lang,'parties')
        for op in ${JSON.stringify(held)}:
            p.goto(base+op)
            held=p.locator('.ap-held-control')
            expect(held).to_have_count(1)
            expect(held).to_be_disabled()
            expect(held).to_contain_text('Not open yet' if lang=='EN' else 'এখনো চালু হয়নি')
            layout(p,lang)
        assert not p.writes
        p.close()
    assert count()==before

    for lang in ('BN','ENG_BNG','EN'):
        p=open_page('viewer',lang)
        p.goto(base+'register_party')
        expect(p.locator('.ap-sheet [role=alert]')).to_be_visible()
        expect(p.locator('.ap-sheet form,.ap-sheet button[type=submit]')).to_have_count(0)
        assert not p.writes and count()==before
        p.close()
    p=open_page('owner','EN')
    p.goto(base+'register_party')
    p.fill('#ap-input-party_name','Synthetic Transport Co')
    p.select_option('#ap-input-role_key','*')
    p.fill('#ap-role-other','Carrier')
    p.fill('#ap-input-valid_to',day+'T18:00')
    submit=p.locator('.ap-sheet button[type=submit]')
    p.allow='Carrier'
    submit.click()
    expect(p.locator('.ap-sheet form [role=status]')).to_contain_text('A role uses small letters and _ only')
    assert count()==before
    p.select_option('#ap-form-language','BN')
    expect(p.locator('#ap-role-other')).to_have_value('Carrier')
    expect(p.locator('#ap-input-party_name')).to_have_value('Synthetic Transport Co')
    assert p.writes==['register_party']
    p.fill('#ap-role-other','carrier')
    p.allow='carrier'
    submit.click()
    done=p.locator('.ap-party-result')
    expect(done).to_contain_text('হয়ে গেছে')
    assert p.posts.count('register_party')==2 and count()==before+1
    done.locator('a').click()
    expect(p.locator('.ap-party',has_text='Synthetic Transport Co')).to_contain_text('carrier',use_inner_text=True)
    p.close()
    for lang in ('BN','ENG_BNG','EN'):
        p=open_page('owner',lang)
        row=p.locator('.ap-party',has_text='Synthetic Transport Co')
        expect(row).to_contain_text('carrier',use_inner_text=True)
        row.evaluate("el=>el.scrollIntoView({block:'center'})")
        layout(p,lang,'carrier')
        p.close()

with tempfile.TemporaryDirectory(prefix='core10-app-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_parties'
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
