// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute refresh_projection',async()=>{
    const writerOnly=async()=>new Set(['refresh_projection']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.refresh_projection,undefined);
      assert.equal((await post('refresh_projection')).body.reason,'NOT_RELEASED');
    }
  });
  test('Signed refresh records one snapshot, replays it and refuses an absent report',()=>{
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
        subprocess.run(['node','tests/app-projection-refresh.test.mjs',str(sock),'app_projection'],check=True)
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
    const write='refresh_projection';
    assert.ok(catalog.body.screens.projection.ops.includes(write));
    assert.equal(opState(catalog.body,write),'LIVE');
    assert.equal(denied.body.ops[write],undefined);
    const refresh=async(who,input,extra={})=>route({method:'POST',authorization:await signed(who),
      path:'/api/v1/workspace/'+write,body:{...place,idempotency_key:'refresh-test',input,...extra}});
    const snapshots=async()=>admin`SELECT id FROM rpt.source_snapshot
      WHERE tenant_id=${place.tenant_id} AND scope_id=${place.scope_id} AND projection_key=${query.projection_key}`;
    const before=await snapshots();
    assert.equal((await refresh('nob',query)).status,403);
    assert.equal((await refresh('op',query,{tenant_id:randomUUID()})).status,403);
    assert.equal((await refresh('op',{...query,output:{}})).status,400);
    const missing=await refresh('op',{projection_key:'never-defined'});
    assert.equal(missing.status,409);
    assert.equal(missing.body.reason,'NO_METRIC_DEFINITION');
    assert.equal(missing.body.receipt,undefined);
    const [{n}]=await admin`SELECT count(*)::int AS n FROM rpt.source_snapshot
      WHERE tenant_id=${place.tenant_id} AND scope_id=${place.scope_id} AND projection_key='never-defined'`;
    assert.equal(n,0);
    const recorded=await refresh('op',query,upper);
    assert.equal(recorded.body.status,'COMMITTED',JSON.stringify(recorded.body));
    const replay=await refresh('op',query);
    assert.equal(replay.body.status,'REPLAYED');
    assert.deepEqual(replay.body.receipt,recorded.body.receipt);
    const after=await snapshots();
    const id=recorded.body.receipt.snapshot_id;
    assert.equal(after.length,before.length+1);
    assert.ok(after.some(r=>r.id===id)&&!before.some(r=>r.id===id));
    const latest=await submit('op',query);
    assert.equal(latest.body.snapshot_id,id);
    assert.equal(latest.body.coverage_state,recorded.body.receipt.coverage_state);
    const [manifest]=await admin`SELECT a.content_hash FROM rpt.source_snapshot s
      JOIN ops.evidence_artifact a ON a.tenant_id=s.tenant_id AND a.id=s.source_manifest_ref
      JOIN ops.artifact_provenance p ON p.tenant_id=a.tenant_id AND p.artifact_id=a.id
      WHERE s.id=${id} AND p.producer_receipt_id=${recorded.body.receipt.command_receipt_id}`;
    assert.equal(latest.body.rows[0].manifest_digest,manifest.content_hash);
    console.log(JSON.stringify({projection:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
