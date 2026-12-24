import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createHash,randomUUID} from 'node:crypto';
// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('Profile composition, preview, activation and the empty assignment boundary under 053/056',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-activation-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_activation')
        psql(run_pg.migration_sql(Path('migrations')),db='app_activation')
        subprocess.run(['node','tests/app-pack-retirement.test.mjs',str(sock),'app_activation'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.activation,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','author','staff','peer'];
  const H=await uiHarness('activ',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key}=H;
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
    assert.equal(opState(catalog.body,write),'LIVE');
    const command=(op,input)=>call('author',op,input,{idempotency_key:key(op)});
    const old=await verdict(await release('old',3600000),'old','PASS');
    const current=await release('current',1800000);
    const fail=await verdict(current,'fail','FAIL'),pass=await verdict(current,'current','PASS');
    await A.grant('author','RetirePack');
    await A.grant('author','TransitionCapabilityAssignment');
    const composed=await command('compose_profile',{business_id:business,profile_version_id:PROFILE.basic,
      pack_version_ids:[],method_version_ids:[]});
    assert.equal(composed.status,200,JSON.stringify(composed.body));
    const plan={activation_plan_id:composed.body.receipt.activation_plan_id};
    const preview=await command('preview_activation',plan);
    assert.equal(preview.status,200,JSON.stringify(preview.body));

    const list=await call('author',read,plan);
    assert.equal(list.body.complete,true);
    assert.deepEqual(list.body.proofs.map(p=>p.evidence_receipt_id),[pass]);
    const [row]=list.body.rows;
    assert.equal(row.state,'PREVIEWED');
    assert.equal(row.preview_hash,preview.body.receipt.preview_hash);
    const input=proof_ids=>({...plan,preview_hash:row.preview_hash,proof_ids,effective_from:new Date().toISOString()});
    for(const ids of [[old],[fail],[pass,old]])assert.equal((await command(write,input(ids))).body.code,'held');
    for(const who of ['maker','staff','outsider']){
      assert.equal((await call(who,write,input([pass]),{idempotency_key:key(who)})).status,403);
    }
    assert.equal((await call('author',read,plan)).body.rows[0].state,'PREVIEWED');
    const exact=input([pass]),saved=await command(write,exact);
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal((await command(write,exact)).body.status,'REPLAYED');
    const [db]=await admin`SELECT id,state,release_identity_id FROM pro.activation_plan WHERE tenant_id=${A.T} AND business_id=${business}`;
    assert.equal(db.release_identity_id,current);
    assert.equal(db.state,'ACTIVE');
    for(const who of ['maker','author']){
      const [active]=(await call(who,read,plan)).body.rows;
      assert.equal(active.activation_plan_id,db.id);
      assert.equal(active.state,db.state);
      assert.equal(active.release_identity_id,current);
    }
    for(const who of ['staff','outsider'])assert.equal((await call(who,read,{})).status,403);
    assert.equal((await call('maker',read,{},{tenant_id:B.T,scope_id:B.R})).status,403);
    const assignments=async who=>{
      const result=await call(who,'pack_assignments',{});
      assert.equal(result.status,200,JSON.stringify(result.body));
      // an empty list still says when it was read and that it is complete
      assert.ok(Date.parse(result.body.as_of)>0);
      assert.equal(result.body.complete,true);
      return result.body.rows;
    };
    for(const who of ['maker','author'])assert.equal((await assignments(who)).length,0);
    assert.equal((await call('staff','pack_assignments',{})).status,403);
    assert.equal((await call('author','pack_assignments',{},{tenant_id:B.T,scope_id:B.R})).status,403);
    const catalogAfter=await route({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,scope_id:A.R}});
    // 053 registers only REGISTERED capabilities, 043 requires ACTIVE. No phantom pack or transition.
    assert.equal(catalogAfter.body.ops.retire_pack,undefined);
    assert.equal(catalogAfter.body.ops.transition_capability_assignment,undefined);
    const built=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'BUILT'}));
    const previewCatalog=await built({method:'POST',path:'/api/v1/workspace/catalog',authorization:await bearer('author'),
      body:{tenant_id:A.T,scope_id:A.R}});
    assert.equal(previewCatalog.body.ops.retire_pack,undefined);
    assert.equal(previewCatalog.body.ops.transition_capability_assignment,undefined);
    const evidence=await seedEvidence(A.T,A.R,A.vf,{key:'disposition-plan',body:'{"disposition":"synthetic"}'});
    const args={assignment_id:randomUUID(),disposition_plan_id:evidence.artifact};
    const before=await H.census();
    assert.equal((await command('retire_pack',{...args,effective_from:new Date().toISOString()})).status,403);
    const transition=await command('transition_capability_assignment',{...args,transition:'PAUSE',expected_version:0,
      policy_version_id:randomUUID(),review_id:randomUUID(),effective_at:new Date().toISOString()});
    assert.equal(transition.body.code,'held');
    const changes=H.delta(before,await H.census());
    for(const table of ['pro.capability_assignment','pro.capability_transition','pro.capability_assignment_event','ops.command_receipt'])
      assert.equal(changes[table]??0,0);
    console.log(JSON.stringify({activation:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
