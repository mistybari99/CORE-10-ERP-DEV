import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {activationReady,samePreview,confirmedPlan} from '../web/app-activation.js';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) test('Profile activation requires exact preview and current proof',()=>{
  const plan={state:'PREVIEWED',activation_plan_id:'plan',business_id:'shop',profile_version_id:'profile',preview_hash:'hash'};
  const status={rows:[plan],proofs:[{evidence_receipt_id:'pass'}],release_identity_id:'current'};
  assert.ok(samePreview(plan,status,'current',['pass']));
  for(const delta of [{business_id:'other'},{state:'ACTIVE'},{preview_hash:'changed'},{profile_version_id:'other'}])
    assert.ok(!samePreview(plan,{...status,rows:[{...plan,...delta}]},'current',['pass']));
  assert.ok(!samePreview(plan,status,'old',['pass']));
  assert.ok(!samePreview(plan,status,'current',['missing']));
  const input={...plan,effective_from:'2026-12-21T01:00:00Z'};
  const row={...input,release_identity_id:'current',state:'RETIRED'};
  for (const state of ['ACTIVE','RETIRED']) {
    const attempt={plan,input,release:'current',receipt:{activation_plan_id:'plan',state}};
    assert.ok(confirmedPlan(row,attempt));
    assert.equal(confirmedPlan({...row,state:'ACTIVE'},attempt),state==='ACTIVE');
    for(const delta of [{state:'PREVIEWED'},{preview_hash:'other'},{release_identity_id:'old'},{effective_from:null}])
      assert.ok(!confirmedPlan({...row,...delta},attempt));
  }
  const read={kind:'read',outcome:'SUPPORTED'}, op='activate_profile_verified';
  const ops={profile:read,activation_status:read,my_authority:read,[op]:{kind:'command',action:'ActivateProfile',outcome:'SUPPORTED'}};
  const screens={verified_profile:{ops:[op],authority:['ActivateProfile']}};
  assert.ok(activationReady({ops,screens}));
  for(const name of Object.keys(ops)) assert.ok(!activationReady({ops:{...ops,[name]:undefined},screens}));
});
if (process.argv.length===2 && CONSOLE_OPS.activate_profile_verified) {
  test('Only the signed author can activate the exact preview and read the active plan', () => {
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
    base=origin+'/#/o/setup/O04/'+info['tenant']+'/f/'
    page=open_page('author')
    page.goto(base+'activate_profile_verified')
    form=page.locator('.ap-activation form')
    expect(form).to_be_visible(timeout=10000)
    expect(page.locator('#proof option')).to_have_count(2)
    def check(prefix):
        for lang in ['BN','ENG_BNG','EN']:
            page.select_option('#ap-form-language',lang)
            if prefix=='activate':
                page.select_option('#plan',index=1)
                page.select_option('#proof',index=1)
            for width in [320,360,390,768,1280]:
                page.set_viewport_size(dict(width=width,height=850))
                sheet=page.locator('.ap-sheet')
                assert sheet.evaluate('s=>s.scrollWidth<=s.clientWidth')
                assert all(x not in sheet.inner_text() for x in [info['tenant'],info['pass'],info['plan'],info['hash'],'ActivateProfile','UTC'])
                if os.getenv('APP_SHOTS') and width in (390,1280):
                    page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'{prefix}-{lang}-{width}.png'))
    check('activate')
    lost=[]
    def drop(route):
        reply=route.fetch()
        assert reply.status==200
        lost.append(route.request.post_data_json)
        route.fulfill(status=503,json={})
    page.route(endpoint+'activate_profile_verified',drop,times=1)
    form.locator('[type=submit]').click()
    expect(page.locator('.ap-activation [role=alert]')).to_be_visible()
    with page.expect_response(endpoint+'activate_profile_verified') as sent:
        page.locator('.ap-activation button.ap-button').click()
    assert sent.value.status==200,sent.value.status
    body=sent.value.request.post_data_json
    assert body==lost[0] and sent.value.json()['status']=='REPLAYED'
    assert body['idempotency_key'] and body['input']['activation_plan_id']==info['plan']
    assert body['input']['proof_ids']==[info['pass']] and body['input']['preview_hash']==info['hash']
    result=page.locator('.ap-activation-row')
    expect(result).to_contain_text('Active')
    check('activated')
    page.goto(base+'activation_status')
    expect(result).to_contain_text('Active')
    assert psql("SELECT count(*) FROM pro.activation_plan WHERE id='"+info['plan']+"' AND state='ACTIVE'",db='app_activate')=='1'
    page.close()
    staff=open_page('staff')
    staff.goto(base+'activate_profile_verified')
    expect(staff.locator('.ap-activation [role=alert]')).to_be_visible()
    expect(staff.locator('.ap-activation form')).to_have_count(0)
    staff.close()

with tempfile.TemporaryDirectory(prefix='core10-activation-') as tmp:
    sock = Path(tmp) / 'socket'
    sock.mkdir()
    cid, psql = run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_activate')
        psql(run_pg.migration_sql(Path('migrations')), db='app_activate')
        with subprocess.Popen(['node', 'tests/app-verified-profile.test.mjs', str(sock)],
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
        print('Activation browser proof passed')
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
  const H=await uiHarness('activ',[...members,'outsider'],{socketDir,database:"app_activate"});
  const {admin,w,bearer,verify,key,trust}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const {business,PROFILE}=await H.profileCatalog(A,'activation');
    for(const action of ['ComposeProfile','PreviewActivation','ActivateProfile'])await A.grant('author',action);
    await A.grant('peer','RecordEvidence');
    const {seedEvidence}=makeFixtures(admin,H.P.maker);
    const sha=x=>createHash('sha256').update(x).digest('hex');
    // Synthetic release registration is a fixture. PASS and FAIL must go through native RecordEvidence.
    const release=async(name,age)=>{
      const id=randomUUID(),at=new Date(Date.now()-age);
      await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,
        repository_artifact_hash,commit_ref,build_manifest_hash,environment)
        VALUES (${id},${A.T},1,${at},${at},${name},${sha(name)},${sha(name).slice(0,40)},${sha('build-'+name)},'SYNTH-STAGING')`;
      return id;
    };
    const verdict=async(rel,tag,result)=>{
      const a=await seedEvidence(A.T,A.R,A.vf,{key:'activation-'+tag,body:JSON.stringify({tag})});
      const [r]=await w.begin(async q=>{
        await q`SELECT api.bind_subject(${await H.token('peer')})`;
        return q`SELECT * FROM api.record_evidence(${H.S('peer')},${A.T}::uuid,${A.R}::uuid,
          'aud.release_identity',${rel}::uuid,'SYNTH-STAGING',${a.hash},${'activation.'+tag},${result},${a.artifact}::uuid,${key(tag)})`;
      });
      return r.evidence_receipt_id;
    };
    const read='activation_status',write='activate_profile_verified';
    const catalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,scope_id:A.R}});
    assert.ok(activationReady(catalog.body));
    const command=(op,input)=>call('author',op,input,{idempotency_key:key(op)});
    const composed=await command('compose_profile',{business_id:business,profile_version_id:PROFILE.basic,
      pack_version_ids:[],method_version_ids:[]});
    assert.equal(composed.status,200,JSON.stringify(composed.body));
    const plan={activation_plan_id:composed.body.receipt.activation_plan_id};
    const preview=await command('preview_activation',plan);
    assert.equal(preview.status,200,JSON.stringify(preview.body));
    assert.deepEqual((await call('author',read,{})).body.proofs,[]);
    const old=await verdict(await release('old',3600000),'old','PASS');
    const current=await release('current',1800000);
    const fail=await verdict(current,'fail','FAIL'),pass=await verdict(current,'current','PASS');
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
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,plan:plan.activation_plan_id,pass,hash:preview.body.receipt.preview_hash,users}));
    for await(const _ of process.stdin) break;
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
