// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute set_business_reactivation',async()=>{
    const writerOnly=async()=>new Set(['set_business_reactivation']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.set_business_reactivation,undefined);
      assert.equal((await post('set_business_reactivation')).body.reason,'NOT_RELEASED');
    }
  });
  test('Business reactivation mode, sequence and isolation',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-reactivation-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_reactivation')
        psql(run_pg.migration_sql(Path('migrations')),db='app_reactivation')
        subprocess.run(['node','tests/app-reactivation.test.mjs',str(sock),'app_reactivation'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.reactivation,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','author','staff','peer'];
  const H=await uiHarness('reactiv',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const {business}=await H.profileCatalog(A,'reactivation');
    await A.grant('author','ConfigureBusinessReactivation');
    const read='business_reactivation',write='set_business_reactivation';
    const catalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,scope_id:A.R}});
    assert.equal(catalog.status,200,JSON.stringify(catalog.body));
    assert.ok(catalog.body.screens.reactivation.ops.includes(write));
    assert.equal(opState(catalog.body,write),'LIVE');
    const list=await call('author',read,{});
    assert.equal(list.body.complete,true);
    const [option]=list.body.rows;
    assert.equal(option.business_id,business);
    assert.equal(option.mode,null);
    assert.equal(option.expected_seq,0);
    const input={business_id:business,mode:'REFUSE',expected_seq:option.expected_seq,reason:'Synthetic setting'};
    const id={idempotency_key:key('set')};
    for(const who of ['maker','staff','outsider'])assert.equal((await call(who,write,input,id)).status,403);
    assert.equal((await call('author',write,{...input,mode:'ACTIVATE'},id)).status,400);
    const saved=await call('author',write,input,id);
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal((await call('author',write,input,id)).body.status,'REPLAYED');
    assert.equal((await call('author',write,{...input,mode:'SUPERSEDE'},{idempotency_key:key('stale')})).body.reason,'stale_expected_version');
    const rows=await admin`SELECT id FROM pro.business_reactivation_setting WHERE tenant_id=${A.T} AND business_id=${business}`;
    assert.equal(rows.length,1);
    assert.equal(rows[0].id,saved.body.receipt.setting_id);
    for(const who of ['maker','author']){
      const [current]=(await call(who,read,{})).body.rows;
      assert.equal(current.setting_id,rows[0].id);
      assert.equal(current.mode,'REFUSE');
      assert.equal(current.expected_seq,1);
      assert.equal(current.reason,undefined);
    }
    const change=await call('author',write,{...input,mode:'SUPERSEDE',expected_seq:1},{idempotency_key:key('change')});
    assert.equal(change.body.status,'COMMITTED');
    const [current]=(await call('maker',read,{})).body.rows;
    assert.equal(current.expected_seq,2);
    assert.equal(current.mode,'SUPERSEDE');
    for(const who of ['staff','outsider'])assert.equal((await call(who,read,{})).status,403);
    assert.equal((await call('maker',read,{},{tenant_id:B.T,scope_id:B.R})).status,403);
    const [{scope}]=await admin`SELECT id AS scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='BUSINESS'`;
    assert.equal((await call('maker',read,{},{scope_id:scope})).status,403);
    console.log(JSON.stringify({reactivation:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
