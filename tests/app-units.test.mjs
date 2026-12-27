// Units (C-032, C-330) through the production route, as the restricted application login, in a throwaway synthetic database. Checked:
//   * whoever may make a unit reads the units there are, makes one, and finds it in the list; the same request twice makes one unit;
//   * a unit made here is the unit of a good and of a conversion;
//   * the name of a unit is taken once, in any spelling; every other refusal comes back in its own words and writes nothing;
//   * who may read and make units, and who may not; HELD without the live marker.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole,OP_FUNCTIONS} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2) {
  test('The unit page offers a unit once the command is deployed, and an old database offers none',async()=>{
    assert.deepEqual(OP_FUNCTIONS.publish_unit,['api.publish_unit'],'what makes it deployed');
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status','units',...(live?['publish_unit']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      assert.equal(body.ops.publish_unit!==undefined,live,visibility);
      assert.deepEqual(body.screens.units.ops,live?['publish_unit']:[]);
    }
  });
  test('A unit is made, read and used through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-units-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_units')
        psql(run_pg.migration_sql(Path('migrations')),db='app_units')
        subprocess.run(['node','tests/app-units.test.mjs',str(sock),'app_units'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.units,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','keeper','clerk','nobody'];
  const H=await uiHarness('un',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,X=A,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:X.T,scope_id:X.R,input,...extra}});
    const send=(who,op,input,k=key(op),X=A)=>call(who,op,input,X,{idempotency_key:k});
    const done=async(...a)=>{const r=await send(...a);assert.equal(r.status,200,a[1]+' '+JSON.stringify(r.body));return r.body;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const units=async(who='keeper',X=A)=>{const r=await call(who,'units',{},X);assert.equal(r.status,200,who+' '+JSON.stringify(r.body));return r.body.rows.filter(x=>x.kind==='UNIT').map(x=>[x.code,x.dimension,x.unit_precision]).sort();};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());for(const t of ['mdm.unit','ops.command_receipt'])assert.equal(d[t],undefined,t);};
    const make=(who,unit_code,dimension='MASS',precision=3,k,X)=>send(who,'publish_unit',{unit_code,dimension,precision},k,X);

    // ======================================================================== who: the right for units is its own, and enough to read the list
    await quiet(async()=>{for(const who of ['keeper','clerk','nobody'])assert.equal((await make(who,'kg')).status,403,who);});
    for(const who of ['keeper','clerk','nobody'])assert.equal((await call(who,'units',{})).status,403,who+' reads');
    await A.grant('owner','RegisterBarcode');const was=await units('owner');
    await A.grant('keeper','PublishUnit');await A.grant('clerk','RegisterItem');await B.grant('outsider','PublishUnit');
    assert.deepEqual([await units(),await units('clerk')],[was,was],'the list is read by who makes units, and by who makes goods');
    await quiet(async()=>assert.equal((await make('clerk','kg')).status,403,'goods are not units'));
    const {status,body}=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('keeper'),body:{tenant_id:A.T,scope_id:A.R}});
    assert.deepEqual([status,body.ops.publish_unit.outcome,body.screens.units.ops.includes('publish_unit')],[200,'SUPPORTED',true]);

    // ======================================================================== made, listed, used
    const k=key('unit'),first=await done('keeper','publish_unit',{unit_code:'kilo',dimension:'MASS',precision:3},k),again=await done('keeper','publish_unit',{unit_code:'kilo',dimension:'MASS',precision:3},k);
    assert.deepEqual([first.status,again.status,again.receipt.unit_id],['COMMITTED','REPLAYED',first.receipt.unit_id]);
    const gram=(await done('keeper','publish_unit',{unit_code:'gram',dimension:'MASS',precision:0})).receipt.unit_id;
    assert.deepEqual(await units(),[...was,['gram','MASS',0],['kilo','MASS',3]].sort());
    await A.grant('clerk','PublishConversion');
    const {item_id}=(await done('clerk','register_item',{item_name:'Synthetic yeast',item_kind:'GOODS',base_uom_id:gram})).receipt;assert.ok(item_id);
    await done('clerk','publish_conversion',{from_uom_id:first.receipt.unit_id,to_uom_id:gram,numerator:'1000',denominator:'1',rounding:'HALF_EVEN',effective_from:new Date(Date.now()+60000).toISOString()});

    // ======================================================================== refused in its own words, and nothing is written
    await quiet(async()=>{
      for(const code of ['kilo','KILO','Kilo'])await refused(make('keeper',code,'COUNT',0),409,'unit_code_exists');
      await refused(send('keeper','publish_unit',{unit_code:'kilo',dimension:'MASS',precision:2},k),409,'idempotency_key_reused_with_different_payload');
      for(const [code,precision] of [['5kg',3],['a'.repeat(25),3],['k:g',3],['ton',13]])await refused(make('keeper',code,'MASS',precision),422,'publish_unit_request_invalid');
      for(const bad of [{unit_code:''},{unit_code:'k g'},{unit_code:7},{dimension:'WEIGHT'},{dimension:'mass'},{precision:'3'},{precision:-1},{precision:1.5},{precision:null},{note:'x'}])
        assert.equal((await send('keeper','publish_unit',{unit_code:'ton',dimension:'MASS',precision:3,...bad})).status,400,JSON.stringify(bad));
      for(const X of [B])assert.equal((await make('keeper','ton','MASS',3,undefined,X)).status,403);
      assert.equal((await make('outsider','ton')).status,403);
    });
    // another workspace has its own units
    await done('outsider','publish_unit',{unit_code:'kilo',dimension:'MASS',precision:0},key('b'),B);
    assert.deepEqual([(await units('outsider',B)).filter(u=>u[0]==='kilo'),(await units()).filter(u=>u[0]==='kilo')],[[['kilo','MASS',0]],[['kilo','MASS',3]]]);
    // what nobody may do anywhere: a unit is never changed or taken away by hand
    await assert.rejects(()=>H.as('keeper',tx=>tx`UPDATE mdm.unit SET "precision"=0 WHERE id=${gram}`));

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await quiet(async()=>refused(make('keeper','ton'),409,'ENVIRONMENT_NOT_DEMO'));}
    finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({units:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
