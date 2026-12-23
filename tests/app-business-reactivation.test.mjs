import {opState,screenOps} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {matchesSetting} from '../web/app-reactivation.js';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) test('Replacement settings match only the requested business and sequence',()=>{
  const read={kind:'read',outcome:'SUPPORTED'}, key='set_business_reactivation';
  const ops={my_authority:read,business_reactivation:read,[key]:{kind:'command',action:'ConfigureBusinessReactivation',outcome:'SUPPORTED'}};
  const screens={reactivation:{ops:[key]}};
  assert.equal(opState({ops,screens},key),'LIVE');
  assert.equal(opState({ops},key),'BUILT');
  for (const k of ['my_authority','business_reactivation']) for (const unavailable of [undefined,{...read,outcome:'HELD'}])
    assert.equal(opState({ops:{...ops,[k]:unavailable},screens},key),'BUILT');
  const input={business_id:'shop',mode:'REFUSE',expected_seq:2};
  const row={...input,setting_id:'setting',expected_seq:3};
  const receipt={setting_id:'setting',mode:'REFUSE',seq:'3'};
  assert.ok(matchesSetting(row,receipt,input));
  for(const delta of [{business_id:'other'},{mode:'SUPERSEDE'},{setting_id:'other'},{expected_seq:4}])
    assert.ok(!matchesSetting({...row,...delta},receipt,input));
  for(const id of ['B02','O04']) assert.ok(screenOps({ops:{set_business_reactivation:{kind:'command',outcome:'SUPPORTED'}}},
    {id,ops:[]}).includes('set_business_reactivation'));
});
if (process.argv.length===2 && CONSOLE_OPS.set_business_reactivation) {
  test('Signed replacement rule stays distinct from plan activation', () => {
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
    base=origin+'/#/o/setup/O04'
    page=open_page('author')
    page.goto(base)
    page.locator('a[href$="/f/set_business_reactivation"]').click()
    form=page.locator('.ap-reactivation form')
    expect(form).to_be_visible()
    def capture(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            if prefix=='reactivation':
                page.select_option('#company',value=info['business'])
                page.select_option('#mode',value='REFUSE')
                page.fill('#reason','Synthetic rule')
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['tenant'],info['business'],'REFUSE','SUPERSEDE','ConfigureBusinessReactivation','UTC'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    capture('reactivation')
    saved=[]
    def lost(route):
        reply=route.fetch()
        assert reply.status==200
        saved.append(route.request.post_data_json)
        route.fulfill(status=503,json={})
    write=endpoint+'set_business_reactivation'
    page.route(write,lost,times=1)
    form.locator('[type=submit]').click()
    expect(page.locator('.ap-reactivation [role=alert]')).to_contain_text('same request')
    with page.expect_response(write) as replay:
        page.locator('.ap-reactivation button.ap-button').click()
    assert replay.value.json()['status']=='REPLAYED'
    assert replay.value.request.post_data_json==saved[0]
    assert saved[0]['input']==dict(mode='REFUSE',business_id=info['business'],reason='Synthetic rule',expected_seq=0)
    expect(page.locator('.ap-reactivation [role=status]').last).to_contain_text('New rule saved')
    expect(page.locator('.ap-rule')).to_contain_text('Block replacement')
    capture('reactivated')
    page.locator('.ap-reactivation button.ap-button:not(.ap-again)').click()
    page.select_option('#company',value=info['business'])
    expect(page.locator('#mode option[value=REFUSE]')).to_have_count(0)
    page.select_option('#mode',value='SUPERSEDE')
    page.fill('#reason','Synthetic revision')
    with page.expect_response(write) as revised:
        form.locator('[type=submit]').click()
    assert revised.value.request.post_data_json['input']['expected_seq']==1
    expect(page.locator('.ap-rule')).to_contain_text('Allow replacement')
    page.goto(base)
    page.locator('a[href$="/f/business_reactivation"]').click()
    expect(page.locator('.ap-rule')).to_contain_text('Allow replacement')
    assert 'Synthetic revision' not in page.locator('.ap-rule').inner_text()
    assert psql("SELECT count(*) FROM pro.activation_plan WHERE business_id='"+info['business']+"'",db='app_react')=='0'
    page.close()
    staff=open_page('staff')
    staff.goto(base+'/'+info['tenant']+'/f/set_business_reactivation')
    expect(staff.locator('.ap-reactivation [role=alert]')).to_be_visible()
    expect(staff.locator('.ap-reactivation form')).to_have_count(0)
    staff.close()

with tempfile.TemporaryDirectory(prefix='core10-react-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_react')
        psql(run_pg.migration_sql(Path('migrations')), db='app_react')
        with subprocess.Popen(['node', 'tests/app-business-reactivation.test.mjs', str(sock)],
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
        print('Reactivation rule browser proof passed')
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
  const H=await uiHarness('react',[...members,'outsider'],{socketDir,database:"app_react"});
  const {admin,w,bearer,verify,key,trust}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const {business}=await H.profileCatalog(A,'reactivation');
    await A.grant('author','ConfigureBusinessReactivation');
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
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,business,users}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
