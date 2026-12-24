import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

// A same-name overload from an earlier read contract must never qualify the
// current adapter. Only disposable PG databases, no role or grant changes to
// the real readers. Old test doubles raise if ever called.
if(process.argv.length===2){
  test('Signed deployment probes require the adapter signature in BUILT and RELEASED_ONLY',()=>{
    execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-signatures-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        base=Path(tmp)/'base'
        base.mkdir()
        ledger,=Path('migrations').glob('*_ui_ledger_report.sql')
        for f in Path('migrations').glob('*.sql'):
            if f.name<ledger.name: (base/f.name).symlink_to(f.resolve())
        psql('CREATE DATABASE sig_old')
        psql(run_pg.migration_sql(base),db='sig_old')
        psql("""
          CREATE FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text)
            RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'obsolete ledger'; END $$;
          GRANT EXECUTE ON FUNCTION api.ui_ledger_report(text,uuid,uuid,uuid,uuid,text) TO c10_app_writer;
          CREATE FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid,uuid,integer,uuid,uuid)
            RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'obsolete purchase'; END $$;
          GRANT EXECUTE ON FUNCTION api.ui_purchase_requests(text,uuid,uuid,uuid,uuid,integer,uuid,uuid) TO c10_app_writer;
        """,db='sig_old')
        psql('CREATE DATABASE sig_current TEMPLATE sig_old')
        psql(run_pg.migration_sql(Path('migrations')),db='sig_current')
        for db in ('sig_old','sig_current'):
            subprocess.run(['node','tests/app-read-signatures.test.mjs',str(sock),db],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:'inherit'});
  });
}else{
  const [socketDir,database]=process.argv.slice(2);
  assert.ok(socketDir.startsWith('/')&&['sig_old','sig_current'].includes(database));
  const current=database==='sig_current';
  const H=await uiHarness('sig',['maker','outside'],{socketDir,database});
  const {admin,w,bearer,verify}=H;
  try{
    const {A}=await H.setup({A:['maker'],B:['outside']});
    await H.normalMode();
    await H.demoMarker();
    const auth=await bearer('maker');
    const {business}=await H.profileCatalog(A,'probe');
    await A.grant('maker','CreateSite');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'BUILT'}));
    const site=await route({method:'POST',path:'/api/v1/workspace/create_site',authorization:auth,
      body:{tenant_id:A.T,scope_id:A.R,idempotency_key:H.key('probe'),input:{business_id:business,
        site_code:'ONE',site_kind:'SHOP',site_name:'Synthetic ONE',effective_from:new Date().toISOString()}}});
    assert.equal(site.status,200,JSON.stringify(site.body.code));
    const ops=['journals','trial_balance','manual_purchase_options','purchase_requests'];
    const writer='record_purchase_request_synthetic';
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const deps=createWorkspaceConsole(w,verify,{visibility});
      const run=createWorkspaceConsoleRoute(deps);
      const call=op=>run({method:'POST',path:'/api/v1/workspace/'+op,authorization:auth,
        body:{tenant_id:A.T,scope_id:A.R}});
      if(visibility==='BUILT'){
        for(const op of ops)assert.equal((await deps.builtFor(auth,op)).has(op),current,'cold '+op);
      }
      // Migration 103 is already installed. Its writer still requires both
      // current selectors through the route even with an executable old read.
      if(!current)assert.equal((await call(writer)).body.reason,'NOT_RELEASED');
      if(!current){
        for(const op of ops)assert.equal((await call(op)).body.reason,'NOT_RELEASED',visibility+' '+op);
      }
      const catalog=await call('catalog');
      assert.equal(catalog.status,200,JSON.stringify(catalog.body.code));
      assert.equal(Object.hasOwn(catalog.body.ops,writer),current,visibility+' '+writer);
      for(const op of ops){
        assert.equal(Object.hasOwn(catalog.body.ops,op),current,visibility+' '+op);
        if(!current)assert.equal((await call(op)).body.reason,'NOT_RELEASED',op);
      }
    }
  }finally{await w.end();await admin.end();}
}
