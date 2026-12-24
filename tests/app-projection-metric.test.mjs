// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute publish_metric_definition',async()=>{
    const writerOnly=async()=>new Set(['publish_metric_definition']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.publish_metric_definition,undefined);
      assert.equal((await post('publish_metric_definition')).body.reason,'NOT_RELEASED');
    }
  });
  test('Signed metric publication offers effective formulas, publishes by revision and replays',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-projection-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_projection')
        psql(run_pg.migration_sql(Path('migrations')),db='app_projection')
        subprocess.run(['node','tests/app-projection-metric.test.mjs',str(sock),'app_projection'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.projection,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database){
  // Use the real HW5 production path in this disposable database, including the reviewed formula and refresh.
  const hw=JSON.parse(execFileSync(process.execPath,['tests/b03-hw5-postgres.mjs','local',socketDir,database],{encoding:'utf8'}));
  assert.equal(hw.b03_hw5_postgres,'pass',JSON.stringify(hw.failed));
  const expected=hw.tests['HW5-06'].observed.read;
  const {admin,w,verify}=await uiHarness('proj',[],{socketDir,database});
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
    const [place]=await admin`SELECT tenant_id,scope_id FROM rpt.source_snapshot WHERE id=${expected.snapshot_id}`;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
    const op='read_scoped_projection';
    const submit=async(who,input,extra={})=>route({method:'POST',authorization:await signed(who),
      path:'/api/v1/workspace/'+(input?op:'catalog'),body:{...place,...extra,...(input?{input}:{})}});
    const catalog=await submit('op');
    assert.equal(catalog.status,200,JSON.stringify(catalog.body));
    assert.ok(catalog.body.screens.projection.authority.includes('ReadScopedProjection'));
    assert.equal(opState(catalog.body,op),'LIVE');
    const query={projection_key:expected.projection_key};
    const result=await submit('op',query);
    assert.deepEqual(result.body,expected);
    const upper={scope_id:place.scope_id.toUpperCase()};
    const mixed=await submit('op',undefined,upper);
    assert.equal(mixed.status,200);
    assert.equal(opState(mixed.body,op),'LIVE');
    assert.deepEqual((await submit('op',query,upper)).body,expected);
    assert.equal(result.body.coverage_state,'COMPLETE');
    const unknown=await submit('op',{projection_key:'tracking-coverage-SYNTH',page_size:500});
    assert.equal(unknown.body.coverage_state,'UNKNOWN');
    assert.equal(unknown.body.reason_key,'TRACKING_MANDATORY_SOURCE_ABSENT');
    const absent=await submit('op',{projection_key:'never-defined',page_size:1});
    assert.equal(absent.body.reason_key,'NO_METRIC_DEFINITION');
    assert.deepEqual(absent.body.rows,[]);
    for(const page_size of [0,501,-1,1.5,'10',null])assert.equal((await submit('op',{...query,page_size})).status,400);
    assert.equal((await submit('op',{...query,scope_id:place.scope_id})).status,400);
    const denied=await submit('nob');
    assert.equal(denied.status,200);
    assert.equal(denied.body.ops[op],undefined);
    assert.equal(denied.body.screens.projection,undefined);
    assert.equal((await submit('nob',query)).status,403);
    assert.equal((await submit('op',query,{tenant_id:randomUUID()})).status,403);
    const read='metric_definitions',write='publish_metric_definition';
    const [root]=await admin`SELECT id AS scope_id FROM iam.scope_registry WHERE tenant_id=${place.tenant_id} AND scope_kind='TENANT'`;
    const call=async(who,operation,input,extra={})=>route({method:'POST',authorization:await signed(who),
      path:'/api/v1/workspace/'+operation,body:{...place,...root,input,...extra}});
    const pubCatalog=await submit('publisher',undefined,root);
    assert.equal(pubCatalog.status,200,JSON.stringify(pubCatalog.body));
    assert.ok(pubCatalog.body.screens.metric_publication.ops.includes(write));
    assert.equal(opState(pubCatalog.body,write),'LIVE');
    const list=await call('publisher',read,{});
    assert.equal(list.status,200,JSON.stringify(list.body));
    assert.equal(list.body.complete,true);
    const formula=list.body.formulas.find(f=>f.metric_key==='METRIC_COVERAGE:LOT');
    assert.equal(formula.expected_revision,1);
    assert.deepEqual(Object.keys(formula).sort(),['effective_from','effective_to','expected_revision','formula_definition_id','metric_key','version_key']);
    assert.equal((await call('publisher',read,{},place)).status,403);
    assert.equal((await call('op',read,{})).status,403);
    assert.equal((await call('publisher',read,{},{tenant_id:randomUUID()})).status,403);
    const input={formula_definition_id:formula.formula_definition_id.toUpperCase(),expected_revision:formula.expected_revision};
    const id={idempotency_key:'metric-new'};
    assert.equal((await call('op',write,input,id)).status,403);
    assert.equal((await call('publisher',write,{...input,expected_revision:1000000000},id)).status,400);
    const saved=await call('publisher',write,input,{scope_id:root.scope_id.toUpperCase(),...id});
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal((await call('publisher',write,input,id)).body.status,'REPLAYED');
    assert.equal((await call('publisher',write,input,{idempotency_key:'stale'})).body.reason,'stale_expected_revision');
    const rows=await admin`SELECT id FROM rpt.metric_definition WHERE tenant_id=${place.tenant_id}
      AND metric_key=${formula.metric_key} AND state='PUBLISHED' ORDER BY revision`;
    assert.equal(rows.length,2);
    assert.equal(rows[1].id,saved.body.receipt.metric_version_id);
    const latest=await call('publisher',read,{});
    const row=latest.body.rows.find(r=>r.metric_version_id===rows[1].id);
    assert.equal(row.revision,2);
    assert.equal(row.formula_definition_id,formula.formula_definition_id);
    assert.equal(latest.body.formulas.find(f=>f.metric_key===formula.metric_key).expected_revision,2);
    await admin`INSERT INTO iam.membership SELECT gen_random_uuid(),id,1,now(),now(),bootstrap_principal_id,
      ${root.scope_id}::uuid,now(),NULL,'ACTIVE' FROM sas.tenant WHERE id=${place.tenant_id}`;
    const owner=await call('maker',read,{});
    assert.ok(owner.body.rows.some(r=>r.metric_version_id===rows[1].id));
    assert.equal((await call('maker',write,input,id)).status,403);
    console.log(JSON.stringify({projection:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
