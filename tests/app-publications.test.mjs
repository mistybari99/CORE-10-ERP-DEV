import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('C168 signed form through two independent approvals to a stored, scoped attribute version',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-publications-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_publications')
        psql(run_pg.migration_sql(Path('migrations')),db='app_publications')
        subprocess.run(['node','tests/app-publications.test.mjs',str(sock),'app_publications'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.publications,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff',...ROUTE_MEMBERS];
  const H=await uiHarness('pub', [...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,as,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    await moneyFixtures(H,A).routeMoney(['PostJournal']);
    await A.grant('maker','DefineAttribute');
    await A.grant('owner','PublishMasterAttribute');
    await as('owner',q=>q`SELECT api.register_action(${S('owner')},${A.T},${A.R},'PublishMasterAttribute','NONMONETARY')`);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,...(input?{input}:{}),...extra}});
    const write='publish_master_attribute',read='attribute_publications';
    const catalog=await call('owner','catalog');
    assert.equal(opState(catalog.body,write),'LIVE');
    const future=ms=>new Date(Date.now()+ms).toISOString().replace(/\.\d+Z$/,'Z');
    const schema=await call('maker','define_attribute',{entity_kind:'mdm.party',attribute_key:'synthetic_grade',
      value_type:'TEXT',sensitivity:'internal',effective_from:future(60000)},{idempotency_key:key('schema')});
    assert.equal(schema.status,200,JSON.stringify(schema.body));
    assert.ok(catalog.body.screens.publications.ops.includes(write));
    const picker=(await call('owner',read,{})).body.rows.find(r=>r.state==='SCHEMA');
    assert.equal(picker.attribute_schema_id,schema.body.receipt.attribute_schema_id);
    const fields={attribute_schema_id:picker.attribute_schema_id,subject_kind:'mdm.party',
      scope_id:A.R,effective_from:future(3600000)};
    const request=await call('owner','request_attribute_publication',{...fields,reason:'synthetic approval',
      valid_until:future(86400000)},{idempotency_key:key('ask')});
    assert.equal(request.status,200,JSON.stringify(request.body));
    const id=request.body.receipt.request_id;
    const list=async()=>{const r=await call('owner',read,{});assert.equal(r.status,200,JSON.stringify(r.body));return r.body.rows.filter(row=>row.state!=='SCHEMA');};
    for(const reviewer of ['rev1','rev2']){
      assert.equal((await list()).length,0);
      const [i]=await admin`SELECT r.version v,r.payload_hash h,s.id stage,s.stage_key sk,s.policy_version_id route
        FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id)
        WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`;
      const decision=await call(reviewer,'review_approve',{request_id:id,reason:'synthetic review',
        expected_request_version:Number(i.v),review_stage_key:i.sk,request_payload_hash:i.h,
        route_version_id:i.route,stage_assignment_id:i.stage},{idempotency_key:key('review')});
      assert.equal(decision.status,200,JSON.stringify(decision.body));
    }
    const [approved]=await list();
    assert.equal(approved.state,'APPROVED');
    const form=new FormData();
    for(const field of [...Object.keys(fields),'review_id'])form.set(field,approved[field]);
    const input=Object.fromEntries(form),opts={idempotency_key:key('publish')};
    assert.equal((await call('staff',read,{})).status,403);
    assert.equal((await call('owner',read,{},{tenant_id:B.T,scope_id:B.R})).status,403);
    assert.equal((await call('owner',write,{...input,scope_id:B.R},opts)).status,400);
    assert.notEqual((await call('owner',write,{...input,effective_from:future(7200000)},opts)).status,200);
    const result=await call('owner',write,input,opts);
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.status,'COMMITTED');
    assert.equal((await call('owner',write,input,opts)).body.status,'REPLAYED');
    const stored=await admin`SELECT id,version,effective_from FROM mdm.attribute_version WHERE tenant_id=${A.T} AND review_id=${input.review_id}`;
    assert.equal(stored.length,1);
    assert.equal(stored[0].id,result.body.receipt.subject_ref);
    const ownerRead=await call('maker',read,{});
    assert.equal(ownerRead.body.rows.filter(row=>row.state==='ACTIVE').length,1);
    assert.equal((await call('maker','catalog')).body.ops[write],undefined);
    const rows=await list();
    assert.equal(rows.length,1);
    assert.equal(rows[0].attribute_key,'synthetic_grade');
    assert.equal(rows[0].state,'ACTIVE');
    assert.equal(rows[0].review_id,null);
    assert.equal(Number(rows[0].version),1);
    assert.equal(Date.parse(rows[0].effective_from),Date.parse(fields.effective_from));
    console.log(JSON.stringify({publications:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
