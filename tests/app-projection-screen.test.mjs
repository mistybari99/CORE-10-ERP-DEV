import {screenState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {scopedReports,projectionResult,currentReport,projectionConfirmed,publishedMetric} from '../web/app-projections.js';
import {randomUUID} from 'node:crypto';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) test('Limited report choices require one dated revision per scoped key',()=>{
  const row={scope_id:'place',projection_key:'report',dimension:'LOT',revision:1,published_at:'2026-12-21T10:30:00.000123Z'};
  const pick=rows=>scopedReports({as_of:row.published_at,complete:true,rows},'place');
  assert.deepEqual(pick([row]),[{...row,report_key:'report',option:'1'}]);
  assert.throws(()=>pick([row,row]));
  for (const delta of [{published_at:null},{scope_id:'elsewhere'},{revision:0},{dimension:null},{projection_key:''}])
    assert.throws(()=>pick([{...row,...delta}]));
});
if (process.argv.length===2) test('Scoped coverage refuses wrong scope, inconsistent totals and stale keys',()=>{
  const receipt={command_receipt_id:'receipt',snapshot_id:'latest',coverage_state:'PARTIAL',reason_key:'REQUIRED_SOURCE_NOT_COVERED'};
  assert.ok(projectionConfirmed(receipt,receipt));
  for (const delta of [{snapshot_id:'another'},{coverage_state:'COMPLETE'},{reason_key:null}])
    assert.ok(!projectionConfirmed(receipt,{...receipt,...delta}));
  const op={kind:'read',action:'ReadScopedProjection',outcome:'SUPPORTED'};
  const menu={id:'O20',ops:[]};
  assert.equal(screenState({ops:{read_scoped_projection:op}},menu),'LIVE');
  const row={coverage_state:'PARTIAL',source_watermark:'1797854699997851#0',eligible_count:2,covered_count:1,
    unknown_count:1,coverage_ratio:{numerator:1,denominator:2}};
  const body={scope_id:'scope',projection_key:'k',coverage_state:'PARTIAL',reason_key:'REQUIRED_SOURCE_NOT_COVERED',rows:[row],next_cursor:null};
  const published=new Date(1797854699997).toISOString().replace('.997Z','.997851Z');
  const result=delta=>projectionResult({...body,...delta},'scope','k',published);
  const old={scope_id:'scope',report_key:'k',report_definition_id:'one',metric_version_id:'lot',revision:1,published_at:published};
  const next={...old,report_definition_id:'two',metric_version_id:'expiry',revision:2,published_at:published.replace('851Z','852Z')};
  assert.ok(!currentReport({rows:[next,old]},'scope',old));
  assert.ok(currentReport({rows:[next,old]},'scope',next));
  assert.deepEqual(projectionResult(body,'scope','k',next.published_at),{state:'UNKNOWN',reason:'NO_SNAPSHOT'});
  assert.equal(result({}).covered,1);
  assert.equal(result({}).at,1797854699997);
  for (const delta of [{scope_id:'other'},{projection_key:'bad'},{rows:[]},{rows:[{...row,unknown_count:0}]},
    {rows:[{...row,eligible_count:'2'}]},{coverage_state:'COMPLETE'}]) assert.equal(result(delta),null);
  for (const reason_key of ['NO_SNAPSHOT','NO_METRIC_DEFINITION'])
    assert.deepEqual(result({rows:[],reason_key,coverage_state:'UNKNOWN'}),{state:'UNKNOWN',reason:reason_key});
});
if (process.argv.length===2) test('Metric publication pin includes formula, revision, scope and receipt',()=>{
  const row={metric_version_id:'metric',formula_definition_id:'formula',revision:2,scope_id:'tenant',metric_key:'lot',
    published_at:'2026-12-21T12:00:00Z'};
  const check=delta=>publishedMetric({rows:[{...row,...delta}]},row,{formula_definition_id:'formula',expected_revision:1},'tenant','lot');
  assert.deepEqual(check({}),row);
  for (const delta of [{metric_version_id:'other'},{formula_definition_id:'other'},{scope_id:'other'},{revision:3},{metric_key:'other'}])
    assert.equal(check(delta),undefined);
});
if (process.argv.length===2 && ((CONSOLE_OPS.report_definitions && CONSOLE_OPS.read_scoped_projection) || CONSOLE_OPS.metric_definitions)) {
  test('Signed HW5 coverage at the selected business, complete, partial and missing', () => {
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
    if info['metric']:
        editor=open_page('editor')
        editor.goto(origin+'/#/o/reports/O20')
        editor.locator('a[href$="/f/publish_metric_definition"]').click()
        with editor.expect_response(endpoint+'metric_definitions') as formulas:
            editor.select_option('#projection-place',value=info['root'])
        assert formulas.value.status==200
        form=editor.locator('.ap-publish-metric')
        expect(form).to_be_visible()
        def capture_metric(prefix):
            for lang in ['BN','ENG_BNG','EN']:
                editor.select_option('#ap-form-language',lang)
                if prefix=='metric':
                    editor.select_option('#metric-formula',value=info['formula'])
                for width in [320,360,390,768,1280]:
                    editor.set_viewport_size(dict(width=width,height=850))
                    sheet=editor.locator('.ap-sheet')
                    assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                    assert all(x not in sheet.inner_text() for x in [info['scope'],info['formula'],'PublishMetricDefinition','UTC','METRIC_COVERAGE'])
                    if os.getenv('APP_SHOTS') and width in (390,1280):
                        editor.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
        capture_metric('metric')
        with editor.expect_response(endpoint+'publish_metric_definition') as sent_metric:
            form.locator('[type=submit]').click()
        assert sent_metric.value.status==200
        assert sent_metric.value.request.post_data_json['input']==dict(formula_definition_id=info['formula'],expected_revision=1)
        expect(editor.locator('.ap-report-result')).to_contain_text('Version 2')
        capture_metric('metricresult')
        editor.close()
    if not info['lookup']:
        return
    if info['discover']:
        reader=open_page('reader')
        reader.goto(origin+'/#/o/reports/O20')
        reader.locator('a[href$="/f/read_scoped_projection"]').click()
        with reader.expect_response(endpoint+'projection_choices') as selected:
            reader.select_option('#projection-place',value=info['scope'])
        rows=selected.value.json()['rows']
        assert rows and all(x['scope_id']==info['scope'] for x in rows)
        if 'published_at' in rows[0]:
            idx=next(i+1 for i,x in enumerate(rows) if x['dimension']=='LOT')
            reader.select_option('#projection-report',index=idx)
            expect(reader.locator('.ap-coverage')).to_be_visible()
        else:
            expect(reader.locator('.ap-projections [role=alert]')).to_contain_text('প্রকাশের সময়')
            expect(reader.locator('#projection-report')).to_have_count(0)
            expect(reader.locator('.ap-projections .ap-chip-live')).to_have_count(0)
            expect(reader.locator('.ap-projections .ap-chip-built')).to_be_visible()
        for lang in ['BN','ENG_BNG','EN']:
            reader.select_option('#ap-form-language',lang)
            for width in [320,360,390,768,1280]:
                reader.set_viewport_size(dict(width=width,height=850))
                sheet=reader.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['scope'],'tracking-coverage','ReadScopedProjection','UTC','COMPLETE'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    reader.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'limited-{lang}-{width}.png'))
        if 'published_at' in rows[0]:
            expect(reader.locator('.ap-coverage')).to_contain_text('Covered 1 of 1')
        reader.close()
    page=open_page('author')
    page.goto(origin+'/#/o/reports/O20')
    page.locator('a[href$="/f/read_scoped_projection"]').click()
    page.select_option('#projection-place',value=info['scope'])
    result=page.locator('.ap-coverage')
    def select(tag):
        page.select_option('#projection-report',value=info['reports'][tag])
        expect(result).to_be_visible()
    select('LOT')
    for lang in ['BN','ENG_BNG','EN']:
        page.select_option('#ap-form-language',lang)
        for width in [320,360,390,768,1280]:
            page.set_viewport_size(dict(width=width,height=850))
            sheet=page.locator('.ap-sheet')
            assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
            assert all(x not in sheet.inner_text() for x in [info['scope'],'tracking-coverage','ReadScopedProjection','UTC','COMPLETE'])
            if os.getenv('APP_SHOTS') and width in (390,1280):
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'projection-{lang}-{width}.png'))
    expect(result).to_contain_text('Covered 1 of 1')
    select('EXPIRY')
    expect(result).to_contain_text('Covered 1 of 2')
    select('SYNTH')
    expect(result).to_contain_text('A required source is missing')
    assert 'Covered' not in result.inner_text()
    page.route(endpoint+'read_scoped_projection',lambda route:route.fulfill(status=503,json={}),times=1)
    page.select_option('#projection-report',value=info['reports']['LOT'])
    expect(page.locator('.ap-projections [role=alert]')).to_be_visible()
    expect(result).to_have_count(0)
    if info['refresh']:
        page.goto(origin+'/#/o/reports/O20')
        page.locator('a[href$="/f/refresh_projection"]').click()
        page.select_option('#projection-place',value=info['scope'])
        select('LOT')
        def proof(prefix):
            for lang in ['BN','ENG_BNG','EN']:
                page.select_option('#ap-form-language',lang)
                for width in [320,360,390,768,1280]:
                    page.set_viewport_size(dict(width=width,height=850))
                    sheet=page.locator('.ap-sheet')
                    assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                    assert all(x not in sheet.inner_text() for x in [info['scope'],'tracking-coverage','RefreshProjection','UTC','COMPLETE'])
                    if os.getenv('APP_SHOTS') and width in (390,1280):
                        page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
        proof('refresh')
        write=endpoint+'refresh_projection'
        def count():
            return int(psql("SELECT count(*) FROM rpt.source_snapshot WHERE scope_id='"+info['scope']+"'",db='app_report'))
        before=count()
        lost=[]
        def drop(route):
            reply=route.fetch()
            assert reply.status==200
            lost.append(route.request.post_data_json)
            route.fulfill(status=503,json={})
        page.route(write,drop,times=1)
        page.locator('.ap-refresh button').click()
        expect(page.locator('.ap-projections [role=alert]')).to_contain_text('same request')
        with page.expect_response(write) as replay:
            page.locator('.ap-projections button.ap-button:not(.ap-again)').click()
        assert replay.value.status==200 and replay.value.json()['status']=='REPLAYED'
        assert replay.value.request.post_data_json==lost[0]
        assert lost[0]['scope_id']==info['scope'] and lost[0]['input']=={'projection_key':'tracking-coverage-LOT'}
        expect(page.locator('.ap-refresh-result')).to_contain_text('New result confirmed')
        expect(result).to_contain_text('Covered 1 of 1')
        expect(page.locator('.ap-refresh button')).to_have_count(0)
        assert count()==before+1
        proof('refreshed')
        # Fail before commit. A concurrent revision of the same key must prevent replay.
        select('EXPIRY')
        blocked=[]
        def unavailable(route):
            blocked.append(route.request.post_data_json)
            route.fulfill(status=503,json={})
        page.route(write,unavailable)
        page.locator('.ap-refresh button').click()
        expect(page.locator('.ap-projections [role=alert]')).to_contain_text('same request')
        def revised(route):
            data=route.fetch().json()
            previous=next(r for r in data['rows'] if r['report_definition_id']==info['reports']['EXPIRY'])
            lot=next(r for r in data['rows'] if r['report_definition_id']==info['reports']['LOT'])
            data['rows'].insert(0,dict(previous,revision=previous['revision']+1,
                                       report_definition_id=lot['report_definition_id'],metric_version_id=lot['metric_version_id']))
            route.fulfill(status=200,json=data)
        page.route(endpoint+'report_definitions',revised,times=1)
        page.locator('.ap-projections button.ap-button:not(.ap-again)').click()
        expect(page.locator('.ap-projections [role=alert]')).to_contain_text('Report version unconfirmed')
        assert len(blocked)==1 and count()==before+1
    if info['refresh'] and info['publish']:
        # Hold a committed publication response while the same author opens a refresh sheet.
        page.close()
        page=open_page('author')
        result=page.locator('.ap-coverage')
        waiting=[]
        def delay(route):
            waiting.append(route)
        page.route(endpoint+'publish_report',delay,times=1)
        path=origin+'/#/o/reports/O20/'+info['tenant']+'/f/'
        page.goto(path+'publish_report')
        page.select_option('#projection-place',value=info['scope'])
        page.select_option('#report-version',value='new')
        page.select_option('#report-metric',index=1)
        with page.expect_request(endpoint+'publish_report'):
            page.locator('.ap-publish-report button[type=submit]').click()
        expect(page.locator('.ap-publish-report')).to_have_count(0)
        route,=waiting
        response=route.fetch()
        assert response.status==200
        page.goto(path+'refresh_projection')
        page.select_option('#projection-place',value=info['scope'])
        expect(page.locator('#projection-report')).to_be_visible()
        expect(page.locator('#projection-place')).to_be_visible()
        with page.expect_response(endpoint+'report_definitions'):
            route.fulfill(response=response)
        expect(page.locator('#projection-place')).to_have_value('')
        page.select_option('#projection-place',value=info['scope'])
        select('LOT')
        expect(page.locator('.ap-refresh button')).to_be_enabled()
    page.close()
    staff=open_page('staff')
    staff.goto(origin+'/#/o/reports/O20/'+info['tenant']+'/f/read_scoped_projection')
    staff.select_option('#projection-place',value=info['scope'])
    expect(staff.locator('.ap-projections [role=alert]')).to_be_visible()
    expect(staff.locator('#projection-report')).to_have_count(0)
    staff.close()
    if info['publish']:
        pub=open_page('publisher')
        pub.goto(origin+'/#/o/reports/O20')
        pub.locator('a[href$="/f/publish_report"]').click()
        pub.select_option('#projection-place',value=info['scope'])
        write=endpoint+'publish_report'
        sent=[]
        def lost_result(route):
            reply=route.fetch()
            assert reply.status==200
            sent.append(route.request.post_data_json)
            route.fulfill(status=503,json={})
        pub.route(write,lost_result,times=1)
        def capture(prefix):
            for lang in ['BN','ENG_BNG','EN']:
                pub.select_option('#ap-form-language',lang)
                if prefix=='publish':
                    pub.select_option('#report-version',value='new')
                    pub.select_option('#report-metric',index=1)
                for width in [320,360,390,768,1280]:
                    pub.set_viewport_size(dict(width=width,height=850))
                    sheet=pub.locator('.ap-sheet')
                    assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                    assert all(x not in sheet.inner_text() for x in [info['scope'],'tracking-coverage','PublishReport','UTC','METRIC_COVERAGE'])
                    if os.getenv('APP_SHOTS') and width in (390,1280):
                        pub.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
        capture('publish')
        pub.locator('.ap-publish-report button[type=submit]').click()
        expect(pub.locator('.ap-projections [role=alert]')).to_contain_text('same request')
        with pub.expect_response(write) as retry:
            pub.locator('.ap-projections button.ap-button').click()
        assert retry.value.status==200 and retry.value.json()['status']=='REPLAYED'
        assert retry.value.request.post_data_json==sent[0] and sent[0]['input']['expected_revision']==0
        first=retry.value.json()['receipt']['report_definition_id']
        result=pub.locator('.ap-report-result')
        expect(result).to_contain_text('Version 1')
        capture('published')
        pub.locator('.ap-projections button.ap-button').click()
        pub.select_option('#report-version',value=first)
        pub.select_option('#report-metric',index=2)
        with pub.expect_response(write) as updated:
            pub.locator('.ap-publish-report button[type=submit]').click()
        assert updated.value.status==200
        change=updated.value.request.post_data_json['input']
        assert change['report_key']==sent[0]['input']['report_key']
        assert change['expected_revision']==1 and change['metric_version_id']!=sent[0]['input']['metric_version_id']
        expect(result).to_contain_text('Version 2')
        assert change['report_key'] not in result.inner_text()
        pub.close()

with tempfile.TemporaryDirectory(prefix='core10-pscr-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_report')
        psql(run_pg.migration_sql(Path('migrations')), db='app_report')
        with subprocess.Popen(['node', 'tests/app-projection-screen.test.mjs', str(sock)],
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
        print('Projection browser proof passed')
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
  const database='app_report';
  const hw=JSON.parse(execFileSync(process.execPath,['tests/b03-hw5-postgres.mjs','local',socketDir,database],{encoding:'utf8'}));
  assert.equal(hw.b03_hw5_postgres,'pass');
  const H=await uiHarness('pscr',['author','staff','publisher','editor','reader'],{socketDir,database});
  const {admin,w,trust}=H;
  try {
    const jwk=trust.publicKeys.keys[0];
    await admin`INSERT INTO iam.subject_trust_key(issuer,audience,kid,algorithm,public_x,public_y)
      VALUES(${trust.issuer},'authenticated',${jwk.kid},'ES256',${Buffer.from(jwk.x,'base64url')},${Buffer.from(jwk.y,'base64url')})`;
    const [place]=await admin`SELECT tenant_id,scope_id FROM rpt.source_snapshot WHERE id=${hw.tests['HW5-06'].observed.read.snapshot_id}`;
    const {tenant_id:tenant,scope_id:scope}=place;
    const [root]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${tenant} AND scope_kind='TENANT'`;
    const rows=await admin`SELECT id,report_key FROM rpt.report_definition WHERE tenant_id=${tenant} AND scope_id=${scope}`;
    const reports=Object.fromEntries(rows.map(x=>[x.report_key.split('-').at(-1),x.id]));
    for (const role of ['author','staff','publisher','editor','reader']) {
      const mid=randomUUID();
      await admin`INSERT INTO iam.principal VALUES (${H.P[role]},1,now(),now(),${H.S(role)},'ACTIVE')`;
      await admin`INSERT INTO iam.membership VALUES (${mid},${tenant},1,now(),now(),${H.P[role]},${root.id},now(),NULL,'ACTIVE')`;
      for (const action of role==='author'?['SwitchContext','ReadScopedProjection','PublishReport','RefreshProjection']:
        role==='reader'?['ReadScopedProjection']:role==='publisher'?['SwitchContext','PublishReport']:role==='editor'?['PublishMetricDefinition']:['SwitchContext'])
        await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
          parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
          VALUES (${randomUUID()},${tenant},1,now(),now(),${mid},${action},${role==='editor'?root.id:scope},NULL,NULL,now(),NULL,NULL,'ALLOW')`;
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{
      id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
    }},error:null})};
    const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
      authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
    server=runtime.app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const [definition]=await admin`SELECT formula_ref FROM rpt.metric_definition WHERE tenant_id=${tenant} AND metric_key='METRIC_COVERAGE:LOT' AND revision=1`;
    const users={};
    for(const k of ['author','staff','publisher','editor','reader']) users[k]={token:await H.token(k),subject:H.S(k)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant,scope,reports,users,root:root.id,discover:!!CONSOLE_OPS.projection_choices,lookup:!!CONSOLE_OPS.report_definitions,metric:!!CONSOLE_OPS.publish_metric_definition,formula:definition.formula_ref,publish:!!CONSOLE_OPS.publish_report,refresh:!!CONSOLE_OPS.refresh_projection}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
