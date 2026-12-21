// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute run_scenario',async()=>{
    const writerOnly=async()=>new Set(['run_scenario']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.run_scenario,undefined);
      assert.equal((await post('run_scenario')).body.reason,'NOT_RELEASED');
    }
  });
  test('Scenario submission preserves the model input and reads aggregate counts',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-scenario-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_scenario')
        psql(run_pg.migration_sql(Path('migrations')),db='app_scenario')
        subprocess.run(['node','tests/app-scenario.test.mjs',str(sock),'app_scenario'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.scenario,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database){
  // Use the real HW5 native formula registration in this disposable database.
  const hw=JSON.parse(execFileSync(process.execPath,['tests/b03-hw5-postgres.mjs','local',socketDir,database],{encoding:'utf8'}));
  assert.equal(hw.b03_hw5_postgres,'pass',JSON.stringify(hw.failed));
  const {admin,w,verify}=await uiHarness('scenario',[],{socketDir,database});
  try {
    const {randomUUID,generateKeyPairSync}=await import('node:crypto');
    const {SignJWT}=await import('jose');
    const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
    const jwk=publicKey.export({format:'jwk'});
    const iss='https://synthetic-idp.invalid/auth/v1',kid=randomUUID();
    await admin`INSERT INTO iam.subject_trust_key(issuer,audience,kid,algorithm,public_x,public_y)
      VALUES(${iss},'authenticated',${kid},'ES256',${Buffer.from(jwk.x,'base64url')},${Buffer.from(jwk.y,'base64url')})`;
    const signed=async who=>'Bearer '+await new SignJWT({session_id:randomUUID()}).setProtectedHeader({alg:'ES256',kid})
      .setIssuer(iss).setAudience('authenticated').setSubject('synthetic-'+who).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    const [place]=await admin`SELECT tenant_id,scope_id FROM pol.registered_definition WHERE family_key='formula_version_ref' AND effective_from<=now()
      AND (effective_to IS NULL OR now()<effective_to) LIMIT 1`;
    // Synthetic fixture grants only. Each actual call still proves its own bound subject.
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
        parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,'RunScenario',m.scope_id,NULL,NULL,now(),NULL,NULL,'ALLOW'
      FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
      WHERE m.tenant_id=${place.tenant_id} AND m.scope_id=${place.scope_id} AND p.auth_subject IN ('synthetic-req','synthetic-op')`;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
    const read='scenario_runs',write='run_scenario';
    const call=async(who,op,input,extra={})=>route({method:'POST',authorization:await signed(who),
      path:'/api/v1/workspace/'+op,body:{...place,...extra,...(input?{input}:{})}});
    const catalog=await call('req','catalog');
    assert.equal(catalog.status,200,JSON.stringify(catalog.body));
    assert.ok(catalog.body.screens.scenarios.ops.includes(write));
    assert.equal(opState(catalog.body,write),'LIVE');
    const list=await call('req',read,{});
    assert.equal(list.status,200,JSON.stringify(list.body));
    const model=list.body.models[0];
    const dimension='LOT';
    const model_input=JSON.stringify({dimension,base:{dimension,mode:'UNTRACKED'},trial:{dimension,mode:'REQUIRED'},
      cases:[{case_id:'private-case',dimension,mandatory:true,complete_evidence:true}]},null,2);
    const input={scenario_key:'signed-scenario',formula_version_id:model.formula_version_id.toUpperCase(),model_input};
    const id={idempotency_key:'signed-scenario-run'};
    assert.equal((await call('nob',write,input,id)).status,403);
    assert.equal((await call('req',write,{...input,model_input:{}},id)).status,400);
    assert.equal((await call('req',write,{...input,model_input:'{}'},id)).status,422);
    const saved=await call('req',write,input,{...id,scope_id:place.scope_id.toUpperCase()});
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal((await call('req',write,input,id)).body.status,'REPLAYED');
    assert.equal((await call('req',write,{...input,model_input:model_input+' '},id)).status,409);
    // 082 reuses a run for identical entitled input even for a different actor and a fresh key.
    const reused=await call('op',write,input,{idempotency_key:'peer-run'});
    assert.equal(reused.body.status,'REPLAYED',JSON.stringify(reused.body));
    assert.equal(reused.body.receipt.command_receipt_id,null);
    assert.equal(reused.body.receipt.run_id,saved.body.receipt.run_id);
    assert.equal(reused.body.receipt.coverage,'AVAILABLE');
    assert.equal(reused.body.receipt.comparable,1);
    assert.ok(!JSON.stringify(reused.body).includes('private-case'));
    const rows=await admin`SELECT r.id,c.effect_refs,r.input_hash,c.result_projection#>'{outcome,result,results}' AS counts
      FROM sim.simulation_run r JOIN sim.scenario s ON s.tenant_id=r.tenant_id AND s.id=r.scenario_id
      JOIN ops.command_receipt c ON c.tenant_id=r.tenant_id AND c.result_projection->>'run_id'=r.id::text
      WHERE r.tenant_id=${place.tenant_id} AND s.scenario_key=${input.scenario_key} AND c.action_key='RunScenario'`;
    assert.equal(rows.length,1);
    assert.equal(rows[0].id,saved.body.receipt.run_id);
    assert.deepEqual(rows[0].effect_refs,[]);
    const {createHash}=await import('node:crypto');
    assert.equal(rows[0].input_hash,createHash('sha256').update(model_input).digest('hex'));
    const latest=await call('req',read,{});
    const row=latest.body.rows.find(r=>r.run_id===rows[0].id);
    assert.equal(row.coverage,'AVAILABLE');
    assert.equal(row.comparable,1);
    for(const k of ['changed','comparable','unknown','changed_share'])assert.deepEqual(row[k],rows[0].counts[k]);
    for(const k of ['changed','comparable','unknown'])assert.equal(reused.body.receipt[k],row[k]);
    assert.equal(reused.body.receipt.changed_numerator,row.changed_share.numerator);
    assert.equal(reused.body.receipt.changed_denominator,row.changed_share.denominator);
    const [{n}]=await admin`SELECT count(*)::int AS n FROM sim.simulation_run WHERE tenant_id=${place.tenant_id}
      AND scenario_id=${saved.body.receipt.scenario_id}`;
    assert.equal(n,1);
    assert.ok(!JSON.stringify(latest.body).includes('private-case'));
    const peer=await call('op',read,{});
    assert.equal(peer.status,200);
    assert.ok(!peer.body.rows.some(r=>r.run_id===row.run_id));
    assert.equal((await call('nob',read,{})).status,403);
    assert.equal((await call('req',read,{},{tenant_id:randomUUID()})).status,403);
    await admin`INSERT INTO iam.membership SELECT gen_random_uuid(),id,1,now(),now(),bootstrap_principal_id,
      ${place.scope_id}::uuid,now(),NULL,'ACTIVE' FROM sas.tenant WHERE id=${place.tenant_id}`;
    const owner=await call('maker',read,{});
    assert.ok(owner.body.rows.some(r=>r.run_id===row.run_id));
    assert.equal((await call('maker',write,input,id)).status,403);
    console.log(JSON.stringify({scenario:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
