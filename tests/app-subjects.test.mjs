// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute register_approval_subject',async()=>{
    const writerOnly=async()=>new Set(['register_approval_subject']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.register_approval_subject,undefined);
      assert.equal((await post('register_approval_subject')).body.reason,'NOT_RELEASED');
    }
  });
  test('Native approval classifications, tenant isolation and one-time registration',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-subjects-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_subjects')
        psql(run_pg.migration_sql(Path('migrations')),db='app_subjects')
        subprocess.run(['node','tests/app-subjects.test.mjs',str(sock),'app_subjects'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.subjects,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','author','staff','peer'];
  const H=await uiHarness('subj',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const read='approval_subjects',write='register_approval_subject';
    await A.grant('author','approval_settings.register_action');
    await B.grant('outsider','approval_settings.register_action');
    const catalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,scope_id:A.R}});
    assert.equal(opState(catalog.body,write),'LIVE');
    // Registration only. This test never executes the underlying action.
    const input={action_key:'TransitionCapabilityAssignment'};
    const held=(await admin`SELECT action_key FROM iam.grantable_action WHERE state='HELD' ORDER BY action_key`).map(r=>r.action_key);
    const lookup=async(who,extra={})=>{
      const result=await call(who,read,{},extra);
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.ok(!result.body.rows.some(r=>held.includes(r.action_key)));
      return result.body.rows.find(r=>r.action_key===input.action_key);
    };
    const before=await lookup('author');
    assert.equal(before.subject_kind,'MONETARY');
    assert.equal(before.registered,false);
    assert.ok(Date.parse(before.as_of));
    const id={idempotency_key:key('register')};
    for(const who of ['staff','outsider','maker'])assert.equal((await call(who,write,input,id)).status,403);
    assert.equal((await call('author',write,{...input,subject_kind:'NONMONETARY'},id)).status,400);
    for(const action_key of [...held.slice(0,1),'synthetic.unknown'])assert.equal((await call('author',write,{action_key},id)).status,422);
    assert.equal((await lookup('maker')).registered,false);
    const saved=await call('author',write,input,id);
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal(saved.body.receipt.subject_kind,'MONETARY');
    assert.equal((await call('author',write,input,id)).status,409);
    const stored=await admin`SELECT action_key,subject_kind,scope_id FROM pol.action_subject_kind WHERE tenant_id=${A.T}`;
    assert.equal(stored.length,1);
    assert.deepEqual({...stored[0]},{...input,subject_kind:'MONETARY',scope_id:A.R});
    for(const who of ['author','maker'])assert.equal((await lookup(who)).registered,true);
    assert.equal((await lookup('outsider',{tenant_id:B.T,scope_id:B.R})).registered,false);
    for(const who of ['staff','outsider'])assert.equal((await call(who,read,{})).status,403);
    assert.equal((await call('maker',read,{},{tenant_id:B.T,scope_id:B.R})).status,403);
    const settings=await H.as('author',q=>q`SELECT * FROM api.settings_actions(${H.S('author')},${A.T}::uuid,${A.R}::uuid)`);
    assert.equal(settings.find(r=>r.action_key===input.action_key).subject_kind,'MONETARY');
    console.log(JSON.stringify({subjects:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
