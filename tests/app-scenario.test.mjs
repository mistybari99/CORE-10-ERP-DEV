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
  test('Impact preview requires both deployed reads',async()=>{
    for(const read of ['impact_previews','scenario_runs']){
      const route=createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set([read,'create_impact_preview'])});
      const catalog=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',
        body:{tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'}});
      assert.equal(catalog.body.ops.create_impact_preview,undefined);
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
      SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,grant_key,m.scope_id,NULL,NULL,now(),NULL,NULL,'ALLOW'
      FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
      CROSS JOIN unnest(ARRAY['RunScenario','CreateImpactPreview']) grant_key
      WHERE m.tenant_id=${place.tenant_id} AND m.scope_id=${place.scope_id} AND p.auth_subject IN ('synthetic-req','synthetic-op')`;
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
        parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,'EnableTracking',m.scope_id,NULL,NULL,now(),NULL,NULL,'ALLOW'
      FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
      WHERE m.tenant_id=${place.tenant_id} AND m.scope_id=${place.scope_id} AND p.auth_subject='synthetic-req'`;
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
    const preview='create_impact_preview',history='impact_previews';
    assert.ok(catalog.body.screens.impact.ops.includes(preview));
    assert.equal(opState(catalog.body,preview),'LIVE');
    const options=await call('req',history,{});
    assert.equal(options.body.rows.length,0);
    const policy=options.body.policies[0];
    const target={run_id:row.run_id,policy_version_id:policy.policy_version_id,dimension,mode:'REQUIRED',
      effective_from:new Date(Date.now()+300000).toISOString()};
    const key={idempotency_key:'preview-one'};
    const tracking=async()=>admin`SELECT id FROM pol.tracking_version WHERE tenant_id=${place.tenant_id} ORDER BY id`;
    const before=await tracking();
    assert.equal((await call('req',preview,{...target,target_action_key:'EnableTracking'},key)).status,400);
    assert.equal((await call('nob',preview,target,key)).status,403);
    assert.equal((await call('req',preview,{...target,mode:'OPTIONAL'},key)).status,422);
    const made=await call('req',preview,target,key);
    assert.equal(made.status,200,JSON.stringify(made.body));
    const previewId=made.body.receipt.preview_id;
    assert.equal((await call('req',preview,target,key)).body.receipt.preview_id,previewId);
    assert.equal((await call('req',preview,{...target,mode:'OPTIONAL'},key)).status,409);
    const recorded=await admin`SELECT id FROM sim.impact_preview WHERE tenant_id=${place.tenant_id} AND run_id=${row.run_id}`;
    assert.equal(recorded.length,1);
    assert.equal(recorded[0].id,previewId);
    const advisory=await call('req',history,{});
    const [entry]=advisory.body.rows;
    assert.equal(entry.preview_id,previewId);
    assert.equal(entry.coverage_state,'COMPLETE');
    assert.equal(entry.expired,false);
    assert.ok(!JSON.stringify(advisory.body).includes('private-case'));
    assert.deepEqual((await call('op',history,{})).body.rows,[]);
    const targets='preview_targets';
    assert.equal(opState(catalog.body,targets),'LIVE');
    assert.equal((await call('nob','catalog')).body.ops[targets],undefined);
    const restored=await call('req',targets,{});
    assert.equal(restored.status,200,JSON.stringify(restored.body));
    assert.equal(restored.body.complete,true);
    const selection=restored.body.rows.find(r=>r.preview_id===previewId);
    assert.deepEqual(selection,{preview_id:previewId,scope_id:place.scope_id,run_id:row.run_id,
      scenario_key:row.scenario_key,policy_version_id:policy.policy_version_id,policy_kind:policy.policy_kind,
      dimension,mode:target.mode,effective_from:null,expires_at:selection.expires_at,coverage_state:'COMPLETE'});
    assert.ok(Date.parse(selection.expires_at)>Date.parse(restored.body.as_of));
    assert.deepEqual((await call('op',targets,{})).body.rows,[]);
    assert.equal((await call('maker',targets,{})).body.rows[0].preview_id,previewId);
    assert.equal((await call('req',targets,{},{tenant_id:randomUUID()})).status,403);
    assert.equal((await call('nob',targets,{})).status,403);
    assert.equal((await call('maker',history,{})).body.rows[0].preview_id,previewId);
    assert.equal((await call('req',history,{},{tenant_id:randomUUID()})).status,403);
    assert.deepEqual(await tracking(),before);
    const commit='enable_tracking_synthetic',versions='tracking_versions';
    assert.equal(opState(catalog.body,commit),'LIVE');
    const change={dimension,mode:target.mode,policy_version_id:target.policy_version_id,
      effective_from:target.effective_from,expected_version:0};
    const idempotency={idempotency_key:'tracking-one'};
    assert.equal((await call('op',commit,change,idempotency)).status,403);
    assert.equal((await call('req',commit,{...change,preview_id:previewId},idempotency)).status,400);
    assert.equal((await call('req',commit,{...change,mode:'OPTIONAL'},idempotency)).status,422);
    assert.deepEqual(await tracking(),before);
    const applied=await call('req',commit,change,idempotency);
    assert.equal(applied.status,200,JSON.stringify(applied.body));
    const trackingId=applied.body.receipt.tracking_version_id;
    assert.equal((await call('req',commit,change,idempotency)).body.receipt.tracking_version_id,trackingId);
    const stale=await call('req',commit,change,{idempotency_key:'stale'});
    assert.equal(stale.status,503); // The route classifies native SQLSTATE 40001 as retry.
    assert.equal(stale.body.reason,'stale_expected_version');
    assert.equal((await tracking()).length,before.length+1);
    const [db]=await admin`SELECT id,mode,preview_id,version::int FROM pol.tracking_version
      WHERE tenant_id=${place.tenant_id} AND scope_id=${place.scope_id} AND id=${trackingId}`;
    assert.deepEqual({...db},{id:trackingId,mode:'REQUIRED',preview_id:previewId,version:1});
    for(const role of ['req','maker']){
      const result=await call(role,versions,{});
      assert.equal(result.status,200,JSON.stringify(result.body));
      const v=result.body.rows.find(r=>r.tracking_version_id===trackingId);
      assert.equal(v.preview_id,previewId);
      assert.equal(v.dimension,dimension);
      assert.equal(v.mode,db.mode);
      assert.equal(v.version,db.version);
      assert.equal(Date.parse(v.effective_from),Date.parse(change.effective_from));
    }
    assert.equal((await call('op',versions,{})).status,403);
    assert.equal((await call('req',versions,{},{tenant_id:randomUUID()})).status,403);
    console.log(JSON.stringify({scenario:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
