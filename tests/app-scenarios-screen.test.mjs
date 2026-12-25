import {screenState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {scenarioInput,comparableRun,trackingInput,trackingChoices,appliedVersion} from '../web/app-scenarios.js';
import {randomUUID} from 'node:crypto';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) test('Scenario counts and explicit unknowns are server facts',()=>{
  const op={kind:'command',action:'RunScenario',outcome:'SUPPORTED'};
  assert.equal(screenState({ops:{run_scenario:op}},{id:'O27',ops:[]}),'LIVE');
  const input=cases=>scenarioInput('LOT','UNTRACKED','REQUIRED',cases);
  assert.equal(input([]),null);
  assert.equal(input([{}]),null);
  assert.deepEqual(JSON.parse(input([{mandatory:'unknown',evidence:'no'}])).cases,
    [{case_id:'1',dimension:'LOT',mandatory:null,complete_evidence:false}]);
  const row={coverage:'PARTIAL',changed:1,comparable:2,unknown:1};
  assert.ok(comparableRun(row));
  for(const delta of [{coverage:'AVAILABLE'},{changed:3},{comparable:null},{unknown:0}])
    assert.ok(!comparableRun({...row,...delta}));
});
if (process.argv.length===2) test('Tracking requires complete unexpired evidence, exact scope, run and version',()=>{
  const preview={run_id:'run',scope_id:'scope',coverage_state:'COMPLETE',expired:false,expires_at:'2026-12-21T11:00:00Z'};
  const target={run_id:'run',mode:'REQUIRED',dimension:'LOT',effective_from:'2026-12-21T10:30:00Z',policy_version_id:'policy'};
  const versions={as_of:'2026-12-21T10:00:00Z',complete:true,rows:[]};
  const check=(p={},v={})=>trackingInput('scope',{...preview,...p},target,{...versions,...v});
  assert.equal(check().expected_version,0);
  const older={...preview,preview_id:'first'}, newer={...preview,preview_id:'second',run_id:'other'};
  const lookup=id=>id==='first'?target:{...target,run_id:'other'};
  assert.deepEqual(trackingChoices([newer,older],'scope',lookup,versions),[[newer,check()]]);
  assert.deepEqual(trackingChoices([{...newer,coverage_state:'PARTIAL'},older],'scope',lookup,versions),[]);
  const actual={...target,preview_id:'second',scope_id:'scope',tracking_version_id:'receipt',version:1};
  assert.ok(appliedVersion(actual,'scope','receipt',check()));
  assert.ok(!appliedVersion(actual,'scope','different',check()));
  assert.ok(!appliedVersion({...actual,mode:'OPTIONAL'},'scope','receipt',check()));
  for (const delta of [{scope_id:'other'},{run_id:'other'},{expired:true},{coverage_state:'PARTIAL'},{coverage_state:'UNKNOWN'}])
    assert.equal(check(delta),null);
  assert.equal(check({},{complete:false}),null);
  assert.equal(check({},{as_of:target.effective_from}),null);
  assert.equal(check({},{rows:[{scope_id:'scope',dimension:'LOT',version:3}]}).expected_version,3);
});
if (process.argv.length===2 && CONSOLE_OPS.run_scenario) {
  test('Signed HW5 tracking comparison and scoped receipt readback', () => {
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
    page=open_page('author')
    path=origin+'/#/o/insight/O27'
    page.goto(path)
    page.locator('a[href$="/f/run_scenario"]').click()
    page.select_option('#scenario-place',value=info['root'])
    form=page.locator('.ap-run-form')
    expect(form).to_be_visible()
    page.select_option('#model',index=1)
    for k,v in [('dimension','LOT'),('base','UNTRACKED'),('trial','REQUIRED'),('mandatory-0','yes'),('evidence-0','yes')]:
        page.select_option('#'+k,value=v)
    def proof(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['root'],'UNTRACKED','RunScenario','UTC','AVAILABLE'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    proof('scenario')
    expect(form.locator(':scope > fieldset')).to_have_count(3)
    expect(form.locator('button.ap-info')).to_have_count(6)
    form.locator('button.ap-info').first.click()
    expect(form.locator('.ap-infotext').first).to_be_visible()
    page.route(endpoint+'scenario_runs',lambda route:route.fulfill(status=503,json={}),times=1)
    page.locator('.ap-scenarios .ap-again').click()
    expect(page.locator('.ap-scenarios [role=alert]')).to_be_visible()
    page.locator('.ap-scenarios button.ap-button').click()
    expect(page.locator('#evidence-0')).to_have_value('yes')
    expect(page.locator('#trial')).to_have_value('REQUIRED')
    with page.expect_response(endpoint+'run_scenario') as sent:
        form.locator('[type=submit]').click()
    assert sent.value.status==200,sent.value.status
    run=sent.value.json()['receipt']
    assert run['comparable']==1 and run['coverage']=='AVAILABLE'
    assert json.loads(sent.value.request.post_data_json['input']['model_input'])['cases'][0]['mandatory'] is True
    result=page.locator('.ap-run')
    expect(result).to_contain_text('Comparable 1')
    proof('runresult')
    page.goto(path)
    page.locator('a[href$="/f/scenario_runs"]').click()
    page.select_option('#scenario-place',value=info['root'])
    expect(result).to_contain_text('Comparable 1')
    assert psql("SELECT count(*) FROM sim.simulation_run r JOIN ops.command_receipt c ON c.tenant_id=r.tenant_id AND c.result_projection->>'run_id'=r.id::text WHERE c.action_key='RunScenario' AND r.id='"+run['run_id']+"' AND c.effect_refs='[]'::jsonb",db='app_scenario')=='1'
    if info['impact']:
        def tracking():
            return psql("SELECT count(*) FROM pol.tracking_version WHERE tenant_id='"+info['tenant']+"'",db='app_scenario')
        before=tracking()
        page.goto(path)
        page.locator('a[href$="/f/create_impact_preview"]').click()
        page.select_option('#scenario-place',value=info['root'])
        page.select_option('#comparison',value=run['run_id'])
        page.select_option('#policy',index=1)
        page.select_option('#dimension',value='LOT')
        page.select_option('#trial',value='REQUIRED')
        when=(datetime.now(timezone.utc)+timedelta(minutes=5)).replace(second=0,microsecond=0)
        page.fill('#impact-time',(when+timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M'))
        proof('impact')
        with page.expect_response(endpoint+'create_impact_preview') as created:
            page.locator('.ap-impact-form [type=submit]').click()
        assert created.value.status==200,created.value.status
        target=created.value.request.post_data_json['input']
        assert datetime.fromisoformat(target['effective_from'].replace('Z','+00:00'))==when
        assert target['run_id']==run['run_id'] and target['mode']=='REQUIRED'
        expect(page.locator('.ap-impact')).to_contain_text('Complete impact preview')
        proof('impactresult')
        page.goto(path)
        page.locator('a[href$="/f/impact_previews"]').click()
        page.select_option('#scenario-place',value=info['root'])
        expect(page.locator('.ap-impact')).to_contain_text('Complete impact preview')
        assert tracking()==before
        if info['tracking']:
            page.goto(path)
            page.locator('a[href$="/f/enable_tracking_synthetic"]').click()
            targets=[]
            page.on('response',lambda x:targets.append(x.status) if x.url==endpoint+'preview_targets' else None)
            page.select_option('#scenario-place',value=info['root'])
            page.select_option('#target',value=created.value.json()['receipt']['preview_id'])
            # Saved previews are read back only when the server offers that read.
            assert set(targets)==({200} if info['restore'] else set()),targets
            proof('track')
            if info['restore']:
                expect(page.locator('.ap-restored')).to_have_count(0)
                original=page
                page=open_page('author')
                page.goto(original.url)
                page.reload()
                page.select_option('#scenario-place',value=info['root'])
                card=page.locator('.ap-restored').first
                expect(card).to_be_visible()
                proof('restore')
                expect(card).to_contain_text('Required')
                expect(card).to_contain_text('start time was not saved')
                expect(page.locator('#target,.ap-track-form')).to_have_count(0)
                assert tracking()==before
                page.close()
                page=original
            with page.expect_response(endpoint+'enable_tracking_synthetic') as applied:
                page.locator('.ap-track-form [type=submit]').click()
            assert applied.value.status==200,applied.value.status
            data=applied.value.request.post_data_json['input']
            assert data=={k:v for k,v in target.items() if k!='run_id'}|dict(expected_version=0)
            expect(page.locator('.ap-tracking')).to_contain_text('Version 1')
            proof('tracked')
            page.goto(path)
            page.locator('a[href$="/f/tracking_versions"]').click()
            page.select_option('#scenario-place',value=info['root'])
            expect(page.locator('.ap-tracking')).to_contain_text('Required')
            assert int(tracking())==int(before)+1
    page.close()
    staff=open_page('staff')
    staff.goto(path+'/'+info['tenant']+'/f/run_scenario')
    staff.select_option('#scenario-place',value=info['root'])
    expect(staff.locator('.ap-scenarios [role=alert]')).to_be_visible()
    expect(staff.locator('.ap-run-form')).to_have_count(0)
    staff.close()

with tempfile.TemporaryDirectory(prefix='core10-scr-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_scenario')
        psql(run_pg.migration_sql(Path('migrations')), db='app_scenario')
        with subprocess.Popen(['node', 'tests/app-scenarios-screen.test.mjs', str(sock)],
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
        print('Scenario browser proof passed')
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
  const database='app_scenario';
  const hw=JSON.parse(execFileSync(process.execPath,['tests/b03-hw5-postgres.mjs','local',socketDir,database],{encoding:'utf8'}));
  assert.equal(hw.b03_hw5_postgres,'pass');
  const H=await uiHarness('scr',['author','staff'],{socketDir,database});
  const {admin,w,trust}=H;
  try {
    const jwk=trust.publicKeys.keys[0];
    await admin`INSERT INTO iam.subject_trust_key(issuer,audience,kid,algorithm,public_x,public_y)
      VALUES(${trust.issuer},'authenticated',${jwk.kid},'ES256',${Buffer.from(jwk.x,'base64url')},${Buffer.from(jwk.y,'base64url')})`;
    const [place]=await admin`SELECT tenant_id,scope_id FROM rpt.source_snapshot WHERE id=${hw.tests['HW5-06'].observed.read.snapshot_id}`;
    const {tenant_id:tenant,scope_id:scope}=place;
    const [root]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${tenant} AND scope_kind='TENANT'`;
    for (const role of ['author','staff']) {
      const mid=randomUUID();
      await admin`INSERT INTO iam.principal VALUES (${H.P[role]},1,now(),now(),${H.S(role)},'ACTIVE')`;
      await admin`INSERT INTO iam.membership VALUES (${mid},${tenant},1,now(),now(),${H.P[role]},${root.id},now(),NULL,'ACTIVE')`;
      for (const action of role==='author'?['RunScenario','CreateImpactPreview','EnableTracking']:[])
        await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
          parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
          VALUES (${randomUUID()},${tenant},1,now(),now(),${mid},${action},${root.id},NULL,NULL,now(),NULL,NULL,'ALLOW')`;
    }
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
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant,root:root.id,users,restore:!!CONSOLE_OPS.preview_targets,tracking:!!CONSOLE_OPS.enable_tracking_synthetic,impact:!!CONSOLE_OPS.create_impact_preview}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
