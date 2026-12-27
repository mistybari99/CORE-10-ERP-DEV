// The page for units (K-214, C-330) on the real screens: a signed browser, the real server and a throwaway synthetic PostgreSQL. The owner makes a unit
// by its everyday name and gives it to a new item; somebody without the right is told so and gets no form.
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

if (CONSOLE_OPS.publish_unit?.outcome==='SUPPORTED') test('A unit is made on the page and is the unit of a new item',()=>{
  execFileSync('python3',['-c',String.raw`
import json, os, re, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, 'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']

def walk(info,browser,units):
    origin=info['origin']; base=origin+'/#/o/items/'+info['tenant']+'/f/'
    errors=[]
    def person(role):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
            user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
        page=browser.new_page(locale='en-US',viewport=dict(width=390,height=844))
        page.set_default_timeout(15000)
        page.on('pageerror',lambda e:errors.append(role+': '+str(e)))
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        return page
    def shot(page,name):
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN|COUNT|MASS',page.inner_text('#app')),page.inner_text('#app')
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-{name}-{width}.png'))
            page.set_viewport_size(dict(width=390,height=844))
    add=lambda page:page.get_by_role('button',name=w('ap.newUnit.add'),exact=True).click()
    before=units()
    page=person('owner')
    # The form of an item leads to the units, and the way back is a page that exists.
    page.goto(base+'register_item')
    page.get_by_role('link',name=w('ws.op.publish_unit'),exact=True).click()
    expect(page.locator('#unit')).to_be_visible()
    back=page.locator('a.ap-back').first.get_attribute('href')
    page.goto(origin+'/'+back)
    expect(page.locator('#app')).to_contain_text('DEMO')
    expect(page.locator('#app')).not_to_contain_text(w('ap.err.notFound'))
    page.goto(base+'publish_unit')
    page.locator('#unit').select_option('dozen')
    with page.expect_response(origin+'/api/v1/workspace/publish_unit') as saved: add(page)
    assert saved.value.status==200,saved.value.text()
    made=saved.value.json()['receipt']['unit_id']
    expect(page.locator('.ap-desk-done')).to_have_text(w('ap.newUnit.saved').replace('{name}','ডজন'))
    shot(page,'unit-saved')
    page.get_by_role('link',name=w('ap.newUnit.item'),exact=True).click()
    page.locator('#ap-input-item_name').fill('Synthetic egg')
    page.locator('#ap-input-item_kind').select_option('GOODS')
    page.locator('#ap-input-base_uom_id').select_option(made)
    with page.expect_response(origin+'/api/v1/workspace/register_item') as saved: page.locator('.ap-sheet button[type=submit]').click()
    assert saved.value.status==200,saved.value.text()
    page.goto(base+'units')
    expect(page.locator('#app')).to_contain_text('ডজন')
    shot(page,'unit-list')
    page.goto(base+'publish_unit')
    # The same name in other letters is stopped on the page, before anything is sent.
    page.locator('#unit').select_option('*')
    page.locator('#name').fill('DOZEN')
    page.locator('#kind').select_option('COUNT')
    page.locator('#parts').select_option('0')
    add(page)
    expect(page.locator('.ap-desk [role=alert]')).to_contain_text(w('ap.no.unitTwice'))
    assert units()==before+1
    page.close()
    page=person('staff')
    page.goto(base+'publish_unit')
    expect(page.locator('#app')).to_contain_text(w('ap.desk.noRight'))
    expect(page.locator('#unit')).to_have_count(0)
    page.close()
    assert units()==before+1 and not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-unit-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        db='app_unit_live'
        psql('CREATE DATABASE '+db)
        psql(run_pg.migration_sql(Path('migrations')),db=db)
        server=subprocess.Popen(['node','ui/tests/ui-live-server.mjs',str(sock),db],
                                env=dict(PATH=os.environ['PATH'],HOME=tmp,PGPASSFILE=os.devnull),stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            info=json.loads(server.stdout.readline())
            # The shared server gives its owner no right for units yet: the same grant as for conversions, for this action.
            psql("INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)"
                 " SELECT gen_random_uuid(),tenant_id,1,created_at,updated_at,membership_id,'PublishUnit',scope_id,NULL,NULL,valid_from,NULL,NULL,'ALLOW' FROM iam.authority_grant WHERE action_key='PublishConversion' AND effect='ALLOW'",db=db)
            with sync_playwright() as engine:
                browser=engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
                walk(info,browser,lambda:int(psql('SELECT count(*) FROM mdm.unit',db=db)))
                browser.close()
        finally:
            server.stdin.close()
            server.wait(timeout=20)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],env=run_pg.env,capture_output=True,check=True)
`],{stdio:['ignore','inherit','inherit']});
});
