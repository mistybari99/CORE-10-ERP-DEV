// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';

import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('Board measures distinguish unavailable sources from authorized zero counts',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-boards-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_boards')
        psql(run_pg.migration_sql(Path('migrations')),db='app_boards')
        subprocess.run(['node','tests/app-board-measures.test.mjs',str(sock),'app_boards'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.boards,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff'];
  const H=await uiHarness('boards',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();


    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:"RELEASED_ONLY"}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    await A.grant('owner','CreateSite');
    const initial=await call('maker','owner_board',{});
    assert.equal(initial.status,200,JSON.stringify(initial.body));
    assert.deepEqual(initial.body.measures.businesses,{available:true,value:0});
    const {business}=await H.profileCatalog(A,'board');
    async function site(code) {
      const r=await call('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',
        site_code:code,effective_from:new Date().toISOString()},{idempotency_key:key(code)});
      assert.equal(r.status,200,JSON.stringify(r.body));
      return r.body.receipt.site_id;
    }
    const site_id=await site('ONE');
    await site('TWO');
    const business_id=business;
    for(const [op,input,n] of [['owner_board',{},2],['business_board',{business_id},2],['site_board',{business_id,site_id},1]]){
      const response=await call('maker',op,input);
      assert.equal(response.status,200,JSON.stringify(response.body));
      const report=response.body;
      assert.equal(report.tenant_id,A.T);
      assert.equal(report.scope_id,A.R);
      assert.equal(report.business_id,input.business_id??null);
      assert.equal(report.site_id,input.site_id??null);
      assert.ok(Number.isFinite(Date.parse(report.as_of)));
      for(const name of ['money','stock','daily_sales','tasks'])
        assert.deepEqual(report.measures[name],{available:false,value:null});
      assert.deepEqual(report.measures.locations,{available:true,value:0});
      for(const name of ['sites','active_sites'])assert.deepEqual(report.measures[name],{available:true,value:n});
      assert.equal((await call('staff',op,input)).status,403);
      assert.equal((await call('outsider',op,input)).status,403);
      assert.equal((await call('maker',op,input,{tenant_id:B.T,scope_id:B.R})).status,403);
    }
    assert.equal((await call('maker','site_board',{business_id:B.T,site_id})).status,403);
    assert.equal((await call('maker','site_board',{business_id})).status,400);
    console.log(JSON.stringify({boards:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
