import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority} from '../src/restricted-runtime-postgres.ts';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length === 2) {
  test('ConfigureSupportLifecycle requires quorum and shows one saved version in Bangla', () => {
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

    def open_page(role):
        user = info['users'][role]
        session = json.dumps(dict(access_token=user['token'], token_type='bearer', expires_in=3600,
                                  expires_at=4102444800, refresh_token='synthetic-not-used',
                                  user=dict(id=user['subject'], aud='authenticated', app_metadata={},
                                            user_metadata={}, is_anonymous=False)))
        page = browser.new_page(locale='en-US')
        page.set_default_timeout(30000)
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        page.goto(origin + '/?console')
        expect(page.locator('#settings-workspace option')).to_have_count(1)
        expect(page.locator('#support-lifecycle-form')).to_be_visible(timeout=30000)
        return page

    def submit(page, button, op, expected):
        with page.expect_response(origin + '/api/v1/approval-settings/' + op) as response:
            page.locator('#support-lifecycle-' + button).click()
        assert response.value.status == expected, (op, response.value.status)
        return response.value.json()

    def rows():
        return psql('SELECT tenant_id,scope_id,request_id,id,suspension_mode,version_no '
                    'FROM sas.support_lifecycle_setting', db='app_support')

    owner = open_page('owner')
    form = owner.locator('#support-lifecycle-form')
    form.locator('[value=REVERSIBLE]').check()
    until = datetime.now(timezone.utc) + timedelta(hours=12)
    form.locator('[name=review_until]').fill(until.strftime('%Y-%m-%dT%H:%M:%SZ'))
    request = submit(owner, 'request', 'support-lifecycle-request', 201)['request_id']
    expect(form.locator('[name=request_id]')).to_have_value(request)
    decisions = set()
    for role in ['rev1', 'rev2']:
        refusal = submit(owner, 'apply', 'support-lifecycle-apply', 403)
        assert refusal['code'] == 'held' and not rows()
        reviewer = open_page(role)
        fields = reviewer.locator('#support-lifecycle-form')
        fields.locator('[name=request_id]').fill(request)
        fields.locator('[name=reason]').fill('Synthetic review')
        decisions.add(submit(reviewer, 'approve', 'vote', 201)['decision_id'])
    assert len(decisions) == 2 and not rows()
    applied = submit(owner, 'apply', 'support-lifecycle-apply', 201)
    assert applied['suspension_mode'] == 'REVERSIBLE' and applied['version_no'] == 1
    assert rows() == '|'.join([info['tenant'], info['scope'], request, applied['setting_id'], 'REVERSIBLE', '1'])
    rendered = 'এখন কার্যকর: পজ থাকাকালীন বন্ধ · ভার্সন 1 · শুরু ' + applied['effective_from']
    expect(owner.locator('#support-lifecycle-state')).to_have_text(rendered)
    fresh = open_page('owner')
    expect(fresh.locator('#support-lifecycle-state')).to_have_text(rendered)
    expect(fresh.locator('#support-lifecycle-versions li')).to_have_count(1)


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
`], {stdio:['ignore','pipe','inherit']});
  });
} else {
  await serve(process.argv[2]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir) {
  const roles=['owner','req','sign','publisher','adopter','rev1','rev2'];
  const H=await uiHarness('supportui',roles,{socketDir,database:'app_support'});
  const {admin,w,verify,trust}=H;
  let server;
  try {
    const {A}=await H.setup({A:roles});
    await H.normalMode();
    await H.demoMarker();
    const tokens={};
    for(const role of roles) tokens[role]=await H.bearer(role);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
    const opts={bindSubject:true};
    const rt={store:createRestrictedSettingsStore(w,verify,opts),
      authority:createRestrictedSettingsAuthority(w,verify,opts),life:runtime.lifecycle};
    const sh=supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),
      seedEvidence:makeFixtures(admin,H.P.maker).seedEvidence,tok:k=>tokens[k],P:H.P,A});
    await sh.routePolicy({quorum:2});
    await sh.grant('owner','ConfigureSupportLifecycle');
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for(const k of ['owner','rev1','rev2']) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,scope:A.R,users}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
