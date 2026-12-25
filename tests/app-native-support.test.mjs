import test from 'node:test';
import {execFileSync} from 'node:child_process';

test('O14 native support lifecycle requires quorum and shows one saved version in three languages', () => {
  execFileSync('python3', ['-c', String.raw`
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, 'ui/tests')
import run_pg


def exercise(browser, info, psql):
    origin = info['origin']

    def open_page(role,lang='BN',deny=False):
        user=info['users'][role]
        auth=dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,
                  refresh_token='synthetic-not-used',user=dict(id=user['subject'],aud='authenticated',
                  app_metadata={},user_metadata={},is_anonymous=False))
        page=browser.new_page(timezone_id='Asia/Dhaka',viewport=dict(width=390,height=844))
        page.set_default_timeout(10000)
        page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(auth))+");"+
                             "localStorage.setItem('core10.language',"+json.dumps(lang)+");")
        if deny:
            page.route('**/workspace/my_authority',lambda route: route.fulfill(json={'rows':[{'action_key':'ReviewAction','allowed':False}]}))
        with page.expect_response(origin+'/api/v1/approval-settings/overview') as reply:
            page.goto(origin+'/#/o/settings/O14')
        assert reply.value.status == (200 if role=='owner' else 403)
        expect(page.locator('.ap-current')).to_be_visible()
        return page

    def submit(page, key, op, expected):
        with page.expect_response(origin+'/api/v1/approval-settings/'+op) as response:
            page.locator('.ap-support button').filter(has_text=key).click()
        assert response.value.status == expected, (op,response.value.status)
        expect(page.locator('.ap-support [role=status]')).to_be_visible()
        expect(page.locator('.ap-current')).to_be_visible()
        return response.value.json()

    def rows():
        return psql('SELECT tenant_id,scope_id,request_id,id,suspension_mode,version_no '
                    'FROM sas.support_lifecycle_setting', db='app_support')

    owner=open_page('owner')
    expect(owner.locator('.ap-current')).to_have_text('এখনো তথ্য নেই')
    owner.locator('.ap-support [name=suspension_mode]').select_option('REVERSIBLE')
    until=datetime.now(timezone(timedelta(hours=6)))+timedelta(hours=12)
    owner.locator('.ap-support [name=review_until]').fill(until.strftime('%Y-%m-%dT%H:%M'))
    owner.context.set_offline(True)
    expect(owner.locator('.ap-support button').last).to_be_disabled()
    owner.context.set_offline(False)
    expect(owner.locator('.ap-support button').last).to_be_enabled()
    expect(owner.locator('.ap-support [name=suspension_mode]')).to_have_value('REVERSIBLE')
    request=submit(owner,'পরিবর্তনের অনুরোধ করুন','support-lifecycle-request',201)['request_id']
    reader=open_page('rev1',deny=True)
    expect(reader.locator('.ap-support [name=request_id]')).to_be_visible()
    expect(reader.locator('.ap-support [name=reason],.ap-support [name=suspension_mode]')).to_have_count(0)
    expect(reader.locator('.ap-support button')).to_have_count(1)
    reader.close()
    decisions=set()
    for role in ['rev1','rev2']:
        owner.locator('.ap-support [name=request_id]').select_option(request)
        refusal=submit(owner,'কার্যকর করুন','support-lifecycle-apply',403)
        assert refusal['code']=='held' and not rows()
        expect(owner.locator('.ap-support [role=status]')).to_contain_text('কাজটি হয়নি')
        reviewer=open_page(role)
        expect(reviewer.locator('.ap-support [name=suspension_mode]')).to_have_count(0)
        reviewer.locator('.ap-support [name=request_id]').select_option(request)
        reviewer.locator('.ap-support [name=reason]').fill('Synthetic review')
        decisions.add(submit(reviewer,'অনুমোদন দিন','vote',201)['decision_id'])
        reviewer.close()
    assert len(decisions)==2 and not rows()
    owner.locator('.ap-support [name=request_id]').select_option(request)
    applied=submit(owner,'কার্যকর করুন','support-lifecycle-apply',201)
    assert applied['suspension_mode']=='REVERSIBLE' and applied['version_no']==1
    assert rows()=='|'.join([info['tenant'],info['scope'],request,applied['setting_id'],'REVERSIBLE','1'])
    expect(owner.locator('.ap-current time')).to_have_attribute('datetime',applied['effective_from'])
    for lang,title in [('BN','শাখা আবার চালু হওয়া পর্যন্ত বন্ধ'),('ENG_BNG','শাখা চালু হওয়া পর্যন্ত Pause'),('EN','Withhold until the site resumes')]:
        page=open_page('owner',lang)
        expect(page.locator('.ap-current')).to_contain_text(title)
        expect(page.locator('.ap-current time')).to_have_attribute('datetime',applied['effective_from'])
        expect(page.locator('.ap-support li')).to_have_count(1)
        for width in [320,360,390,768,1280]:
            page.set_viewport_size(dict(width=width,height=844))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            content=page.locator('.ap-support').inner_text()
            for hidden in [request,applied['setting_id'],applied['effective_from'],'ConfigureSupportLifecycle','REVERSIBLE']:
                assert hidden not in content
            if os.environ.get('APP_SHOTS') and width in [390,1280]:
                page.screenshot(path=Path(os.environ['APP_SHOTS'])/f'native-support-{lang}-{width}.png',full_page=True)
        if lang=='BN':
            endpoint=origin+'/api/v1/approval-settings/support-lifecycle'
            page.route(endpoint,lambda route: route.abort())
            page.locator('.ap-support button').first.click()
            expect(page.locator('.ap-current')).to_have_count(0)
            expect(page.locator('.ap-support p')).to_be_visible()
            expect(page.locator('.ap-support input:visible')).to_have_count(0)
            page.unroute(endpoint)
            page.locator('.ap-support button').first.click()
            expect(page.locator('.ap-current')).to_contain_text(title)
        page.close()

    # Permanent mode must be acknowledged even when an earlier tab retained a selection.
    owner.locator('.ap-support [name=suspension_mode]').select_option('TERMINAL')
    owner.locator('.ap-support [name=review_until]').fill(until.strftime('%Y-%m-%dT%H:%M'))
    terminal=submit(owner,'পরিবর্তনের অনুরোধ করুন','support-lifecycle-request',201)['request_id']
    owner.locator('.ap-support [name=request_id]').select_option(terminal)
    expect(owner.locator('.ap-terminal')).to_be_visible()
    calls=[]
    owner.on('request',lambda r: calls.append(r.url) if r.url.endswith('/support-lifecycle-apply') else None)
    owner.locator('.ap-support button').filter(has_text='কার্যকর করুন').click()
    expect(owner.locator('.ap-support [role=status]')).to_contain_text('কাজটি হয়নি')
    assert not calls
    reviewer=open_page('rev1')
    reviewer.locator('.ap-support [name=request_id]').select_option(terminal)
    reviewer.locator('.ap-support [name=reason]').fill('Synthetic refusal')
    assert submit(reviewer,'বাতিল করুন','vote',201)['decision_id']
    assert rows()=='|'.join([info['tenant'],info['scope'],request,applied['setting_id'],'REVERSIBLE','1'])
    pending=[]
    owner.route(endpoint,lambda route: pending.append(route))
    with owner.expect_request(endpoint):
        owner.locator('.ap-support button').first.click()
    owner.evaluate("location.hash='#/o'")
    expect(owner.locator('.ap-support')).to_have_count(0)
    # The board draws itself once more when its own figures arrive. Only the late support reply may not redraw it.
    expect(owner.locator('.ap-board-report [role=status]')).to_have_count(0)
    owner.evaluate("document.querySelector('.ap-page').dataset.kept='yes'")
    with owner.expect_response(endpoint):
        pending[0].continue_()
    owner.wait_for_load_state('networkidle')
    expect(owner.locator('.ap-page')).to_have_attribute('data-kept','yes')

with tempfile.TemporaryDirectory(prefix='core10-support-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_support')
        psql(run_pg.migration_sql(Path('migrations')), db='app_support')
        with subprocess.Popen(['node', 'tests/app-support-lifecycle.test.mjs', str(sock)],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                info = json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser = engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
                    exercise(browser, info, psql)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode == 0
        print('ConfigureSupportLifecycle browser proof passed')
    finally:
        subprocess.run([*run_pg.docker, 'stop', cid], check=True, stdout=subprocess.DEVNULL, env=run_pg.env)
`], {stdio:['ignore','inherit','inherit']});
});
