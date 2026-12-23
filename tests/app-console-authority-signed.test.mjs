import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if(process.argv.length===2){
  test('BUILT probes never authorize writes or retain revoked access across signed calls',()=>{
    execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-authority-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_authority')
        psql(run_pg.migration_sql(Path('migrations')),db='app_authority')
        subprocess.run(['node','tests/app-console-authority-signed.test.mjs',str(sock),'app_authority'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:'inherit'});
  });
}else{
  const [socketDir,database]=process.argv.slice(2);
  assert(socketDir.startsWith('/')&&database==='app_authority');
  const H=await uiHarness('fresh',['staff','outside'],{socketDir,database});
  const {admin,w,key}=H;
  try{
    const {A,B}=await H.setup({A:['maker','staff'],B:['outside']});
    await H.normalMode();
    await H.demoMarker();
    const actions=['RegisterItem','RegisterParty','PublishConversion','RegisterBarcode'];
    for(const action of [...actions,'GrantAuthority','RevokeAuthority'])await A.grant('maker',action);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,H.verify,{visibility:'BUILT'}));
    const maker=await H.bearer('maker'),staff=await H.bearer('staff');
    const call=(authorization,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization,body:{tenant_id:A.T,scope_id:A.R,...(input?{input}:{}),...extra}});
    async function allowed(auth,expected,keys=actions){
      const r=await call(auth,'my_authority',{actions:keys});
      assert.equal(r.status,200);
      assert.deepEqual(r.body.rows.map(x=>x.action_key).sort(),[...keys].sort());
      assert.deepEqual(r.body.rows.filter(x=>x.allowed).map(x=>x.action_key).sort(),[...expected].sort());
    }
    async function command(op,input){
      const r=await call(maker,op,input,{idempotency_key:key(op)});
      assert.equal(r.body.status,'COMMITTED',JSON.stringify(r.body));
      return r.body.receipt;
    }
    assert.equal((await call(undefined,'items',{})).status,401);
    await allowed(maker,actions);
    await allowed(staff,[]);
    const catalog=await call(staff,'catalog');
    assert.equal(catalog.body.visibility,'BUILT');
    assert.ok(catalog.body.ops.register_barcode);
    const [{id:base_uom_id}]=await admin`SELECT api._publish_synthetic_unit(${A.T},'kg','WEIGHT',3) id`;
    const {item_id}=await command('register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id});
    const code='2000000000017',idempotency_key=key('barcode');
    const write=(extra={})=>call(staff,'register_barcode',{item_id,code,scheme:'EAN13'},{idempotency_key,...extra});
    assert.equal((await write()).status,403);
    const {grant_id}=await command('grant_authority',{subject_id:H.P.staff,action_key:'RegisterBarcode',
      valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString(),
      effect:'ALLOW',delegable:false});
    await allowed(staff,['RegisterBarcode']);
    await allowed(staff,['RegisterBarcode'],['RegisterBarcode']);
    for(const scope of [{scope_id:B.R},{tenant_id:B.T,scope_id:B.R}]){
      assert.equal((await call(staff,'items',{},scope)).status,403);
      assert.equal((await write(scope)).status,403);
    }
    assert.equal((await write()).body.status,'COMMITTED');
    assert.equal((await write()).body.status,'REPLAYED');
    const checkRead=async auth=>{
      const r=await call(auth,'items',{});
      assert.equal(r.status,200);
      assert.deepEqual(r.body.rows.filter(x=>x.kind==='BARCODE').map(x=>[x.item_id,x.code,x.scope_id]),[[item_id,code,A.R]]);
    };
    await checkRead(staff);
    await command('revoke_authority',{grant_id,reason:'Synthetic access ended'});
    await allowed(staff,[]);
    assert.equal((await call(staff,'items',{})).status,403);
    assert.equal((await write()).status,403);
    assert.equal((await write({idempotency_key:key('again')})).status,403);
    assert.equal((await call('Bearer invalid','items',{})).status,401);
    await allowed(maker,actions);
    await checkRead(maker);
    const [counts]=await admin`SELECT
      (SELECT count(*)::int FROM mdm.barcode_alias WHERE tenant_id=${A.T} AND code=${code}) aliases,
      (SELECT count(*)::int FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='RegisterBarcode') receipts`;
    assert.equal(counts.aliases,1);
    assert.equal(counts.receipts,1);
  }finally{await w.end();await admin.end();}
}
