import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2 && !CONSOLE_OPS.master_attributes) {
  test('C168 stays unavailable until the publication read is registered',()=>{
    assert.notEqual(CONSOLE_OPS.publish_master_attribute?.outcome,'SUPPORTED');
    assert.notEqual(CONSOLE_OPS.request_attribute_publication?.outcome,'SUPPORTED');
  });
} else if (process.argv.length === 2) {
  test('C168 signed browser requests, independently approves twice and verifies one stored version', () => {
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
    base=origin+'/#/o/settings/O16/'+info['tenant']+'/f/'
    def launch(page):
        page.goto(origin+'/#/o/settings/O16')
        link=page.locator('a[href$="/master_attributes"]')
        expect(link).to_have_count(1)
        if not link.is_visible(): page.locator('.ap-extra summary').click()
        link.click()
        expect(page.locator('.ap-sheet')).to_be_visible()
    owner=open_page('owner')
    launch(owner)
    owner.locator('.ap-sheet a[href$="/request_attribute_publication"]').click()
    form=owner.locator('.ap-publication-form')
    form.locator('select').select_option('0')
    future=datetime.now(timezone.utc)+timedelta(days=2)
    for field,value in [('reason','Synthetic grade review'),('effective_from',(future+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M')),
                        ('valid_until',(future+timedelta(hours=12)).strftime('%Y-%m-%dT%H:%M'))]:
        form.locator('[name='+field+']').fill(value)
    for lang in ['EN','BN']:
        owner.select_option('#ap-form-language',lang)
        expect(form.locator('select')).to_have_value('0')
        expect(form.locator('[name=reason]')).to_have_value('Synthetic grade review')
    with owner.expect_response(endpoint+'request_attribute_publication') as sent:
        form.locator('button[type=submit]').click()
    assert sent.value.status==200, sent.value.json()
    request=sent.value.json()['receipt']['request_id']
    terms=sent.value.request.post_data_json['input']
    assert terms['effective_from']==future.strftime('%Y-%m-%dT%H:%M:00.000Z')
    expect(owner.locator('.ap-publication-result')).to_be_visible()
    for user in ['rev1','rev2']:
        reviewer=open_page(user)
        reviewer.goto(origin+'/#/o/approvals/O06/'+info['tenant']+'/f/reviews')
        reviewer.locator('a[href$="/review_approve/'+request+'"]').click()
        reviewer.fill('#ap-input-reason','Synthetic checked')
        with reviewer.expect_response(endpoint+'review_approve') as vote:
            reviewer.locator('.ap-sheet button[type=submit]').click()
        assert vote.value.status==200
        reviewer.close()
    owner.goto(base+'master_attributes')
    with owner.expect_response(endpoint+'master_attributes') as loaded:
        owner.locator('.ap-sheet a[href$="/publish_master_attribute"]').click()
    approval,=[r for r in loaded.value.json()['rows'] if r['state']=='APPROVED']
    form.locator('select').select_option('0')
    expect(form.locator('input,textarea')).to_have_count(0)
    def layout(name):
        for lang in ['BN','ENG_BNG','EN']:
            owner.select_option('#ap-form-language',lang)
            if name=='publication': form.locator('select').select_option('0')
            for width in [320,360,390,768,1280]:
                owner.set_viewport_size(dict(width=width,height=850))
                sheet=owner.locator('.ap-sheet')
                expect(sheet).to_be_visible()
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [request,approval['review_id'],approval['attribute_key'],'PublishMasterAttribute','mdm.party',terms['effective_from']])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    owner.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{name}-{lang}-{width}.png'))
    layout('publication')
    with owner.expect_response(endpoint+'publish_master_attribute') as sent, owner.expect_response(endpoint+'master_attributes') as stored:
        form.locator('button[type=submit]').click()
    assert sent.value.status==200,sent.value.json()
    assert sent.value.request.post_data_json['input']=={k:approval[k] for k in ('attribute_schema_id','subject_kind','scope_id','effective_from','review_id')}
    active,=[r for r in stored.value.json()['rows'] if r['state']=='ACTIVE']
    assert active['attribute_key']=='synthetic_grade' and str(active['version'])=='1'
    result=owner.locator('.ap-publication-result')
    expect(result).to_contain_text('synthetic grade',use_inner_text=True)
    expect(result).to_contain_text('Active')
    expect(result).to_contain_text('Version 1')
    layout('published')
    assert psql("SELECT count(*) FROM mdm.attribute_version WHERE tenant_id='"+info['tenant']+"' AND review_id='"+approval['review_id']+"'",db='app_support')=='1'
    reader=open_page('maker')
    launch(reader)
    expect(reader.locator('.ap-publication')).to_have_count(1)
    expect(reader.locator('.ap-sheet a[href$="/publish_master_attribute"]')).to_have_count(0)
    reader.close()
    owner.close()

with tempfile.TemporaryDirectory(prefix='core10-support-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_support')
        psql(run_pg.migration_sql(Path('migrations')), db='app_support')
        with subprocess.Popen(['node', 'tests/app-master-publication-signed.test.mjs', str(sock)],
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
        print('C168 browser proof passed')
    finally:
        subprocess.run([*run_pg.docker, 'stop', cid], check=True, stdout=subprocess.DEVNULL, env=run_pg.env)
`], {stdio:['ignore','pipe','inherit']});
  });
} else {
  await serve(process.argv[2]);
}

// Only the disposable, socket-only database created above.
async function serve(socketDir) {
  const roles=['maker','owner','staff',...ROUTE_MEMBERS];
  const H=await uiHarness('supportui',roles,{socketDir,database:'app_support'});
  const {admin,w,verify,trust}=H;
  let server;
  try {
    const {A}=await H.setup({A:roles});
    await H.normalMode();
    await H.demoMarker();
    await moneyFixtures(H,A).routeMoney(['PostJournal']);
    await A.grant('maker','DefineAttribute');
    await A.grant('owner','PublishMasterAttribute');
    await H.as('owner',q=>q`SELECT api.register_action(${H.S('owner')},${A.T},${A.R},'PublishMasterAttribute','NONMONETARY')`);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
    const schema=await route({method:'POST',path:'/api/v1/workspace/define_attribute',authorization:await H.bearer('maker'),
      body:{tenant_id:A.T,scope_id:A.R,idempotency_key:H.key('schema'),input:{entity_kind:'mdm.party',
        attribute_key:'synthetic_grade',value_type:'TEXT',sensitivity:'internal',effective_from:new Date(Date.now()+60000).toISOString()}}});
    assert.equal(schema.status,200);
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for(const k of ['maker','owner','rev1','rev2']) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,scope:A.R,users}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
