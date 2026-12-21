import {screenState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {subjectReady} from '../web/app-subjects.js';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) test('Registration requires a supported reader and grant lookup',()=>{
  const read={kind:'read',outcome:'SUPPORTED'};
  const ops={approval_subjects:read,my_authority:read,register_approval_subject:{
    kind:'command',action:'approval_settings.register_action',outcome:'SUPPORTED'}};
  assert.ok(subjectReady({ops}));
  assert.equal(screenState({ops},{id:'O14'}),'LIVE');
  assert.equal(screenState({ops:{approval_subjects:read}},{id:'O14'}),'LIVE');
  assert.equal(screenState({ops:{...ops,approval_subjects:undefined}},{id:'O14'}),'BUILT');
  for (const op of Object.keys(ops)) assert.ok(!subjectReady({ops:{...ops,[op]:undefined}}));
});
if (process.argv.length===2 && CONSOLE_OPS.register_approval_subject) {
  test('Signed root registration sends the key only and confirms native classification without replay', () => {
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
        page.goto(origin + '/#/o/settings/O16')
        return page

    endpoint=origin+'/api/v1/workspace/'
    base=origin+'/#/o/settings/O14/'+info['tenant']+'/f/'
    page=open_page('author')
    page.goto(origin+'/#/o/settings/O14')
    page.locator('a[href$="/f/register_approval_subject"]').click()
    form=page.locator('.ap-subjects form')
    expect(form).to_be_visible(timeout=10000)
    key='TransitionCapabilityAssignment'
    def check(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            if prefix=='subject':
                page.select_option('#subject',value=key)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth'),sheet.evaluate('s=>[...s.querySelectorAll("*")].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>e.tagName+e.className)')
                assert all(x not in sheet.inner_text() for x in [info['tenant'],key,'MONETARY','approval_settings.','UTC'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    check('subject')
    assert set(info['keys'])==set(page.locator('#subject option').evaluate_all('opts=>opts.slice(1).map(o=>o.value)')),set(info['keys'])-set(page.locator('#subject option').evaluate_all('opts=>opts.map(o=>o.value)'))
    expect(form).to_contain_text('Financial')
    lost=[]
    def drop(route):
        reply=route.fetch()
        assert reply.status==200
        lost.append(route.request.post_data_json)
        route.fulfill(status=503,json={})
    page.route(endpoint+'register_approval_subject',drop)
    form.locator('[type=submit]').click()
    result=page.locator('.ap-registered')
    expect(result).to_contain_text('Financial')
    assert len(lost)==1 and lost[0]['input']==dict(action_key=key)
    check('registered')
    assert psql("SELECT count(*) FROM pol.action_subject_kind WHERE tenant_id='"+info['tenant']+"' AND action_key='"+key+"' AND subject_kind='MONETARY'",db='app_subjects')=='1'
    page.close()
    staff=open_page('staff')
    staff.goto(base+'register_approval_subject')
    expect(staff.locator('.ap-subjects [role=alert]')).to_be_visible()
    expect(staff.locator('.ap-subjects form')).to_have_count(0)
    staff.close()

with tempfile.TemporaryDirectory(prefix='core10-subjects-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_subjects')
        psql(run_pg.migration_sql(Path('migrations')), db='app_subjects')
        with subprocess.Popen(['node', 'tests/app-approval-subjects.test.mjs', str(sock)],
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
        print('Approval subject browser proof passed')
    finally:
        subprocess.run([*run_pg.docker, 'stop', cid], check=True, stdout=subprocess.DEVNULL, env=run_pg.env)
`], {stdio:['ignore','pipe','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(process.argv[2]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir) {
  let server;
  const members=['maker','author','staff','peer'];
  const H=await uiHarness('asubj',[...members,'outsider'],{socketDir,database:"app_subjects"});
  const {admin,w,bearer,verify,key,trust}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('author','approval_settings.register_action');
    const keys=(await call('author','approval_subjects',{})).body.rows.filter(x=>!x.registered).map(x=>x.action_key);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for(const k of ['author','staff']) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,keys,users}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
