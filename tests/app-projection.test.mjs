// Throwaway synthetic database only. The restricted application login handles every report.
import assert from 'node:assert/strict';
import {opState} from '../web/app-main.js';
import {uiHarness} from '../ui/tests/lib-ui.mjs';

import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The writer alone cannot expose or execute publish_report',async()=>{
    const writerOnly=async()=>new Set(['publish_report']);
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const handle=createWorkspaceConsoleRoute({visibility,built:writerOnly,released:writerOnly});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.publish_report,undefined);
      assert.equal((await post('publish_report')).body.reason,'NOT_RELEASED');
    }
  });
  test('Signed projection returns the native snapshot or explicit UNKNOWN',()=>{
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
        subprocess.run(['node','tests/app-projection.test.mjs',str(sock),'app_projection'],check=True)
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
    const read='report_definitions',write='publish_report';
    const call=async(who,operation,input,extra={})=>route({method:'POST',authorization:await signed(who),
      path:'/api/v1/workspace/'+operation,body:{...place,input,...extra}});
    const pubCatalog=await submit('publisher');
    assert.ok(pubCatalog.body.screens.report_publication.ops.includes(write));
    assert.equal(opState(pubCatalog.body,write),'LIVE');
    const list=await call('publisher',read,{});
    assert.equal(list.status,200,JSON.stringify(list.body));
    assert.equal(list.body.complete,true);
    const metric=list.body.metrics.find(m=>m.metric_key==='METRIC_COVERAGE:LOT');
    assert.equal(metric.compatible,true);
    assert.equal(metric.scope_kind,'BUSINESS');
    const [root]=await admin`SELECT id AS scope_id FROM iam.scope_registry WHERE tenant_id=${place.tenant_id} AND scope_kind='TENANT'`;
    const rootList=await call('publisher',read,{},root);
    assert.deepEqual(rootList.body.metrics,[]);
    assert.deepEqual(rootList.body.rows,[]);
    assert.equal((await call('op',read,{})).status,403);
    assert.equal((await call('publisher',read,{},{tenant_id:randomUUID()})).status,403);
    const input={report_key:'signed-new',metric_version_id:metric.metric_version_id.toUpperCase(),expected_revision:0};
    const id={idempotency_key:'publish-one'};
    assert.equal((await call('op',write,input,id)).status,403);
    assert.equal((await call('publisher',write,{...input,expected_revision:1000000000},id)).status,400);
    const saved=await call('publisher',write,input,{...upper,...id});
    assert.equal(saved.body.status,'COMMITTED',JSON.stringify(saved.body));
    assert.equal((await call('publisher',write,input,id)).body.status,'REPLAYED');
    assert.equal((await call('publisher',write,input,{idempotency_key:'stale'})).body.reason,'stale_expected_revision');
    const rows=await admin`SELECT id FROM rpt.report_definition WHERE tenant_id=${place.tenant_id}
      AND scope_id=${place.scope_id} AND report_key=${input.report_key} AND state='PUBLISHED'`;
    assert.equal(rows.length,1);
    assert.equal(rows[0].id,saved.body.receipt.report_definition_id);
    const latest=await call('publisher',read,{});
    const row=latest.body.rows.find(r=>r.report_definition_id===rows[0].id);
    assert.equal(row.revision,1);
    assert.equal(row.metric_version_id,metric.metric_version_id);
    assert.equal((await submit('op',{projection_key:input.report_key})).body.reason_key,'NO_SNAPSHOT');
    await admin`INSERT INTO iam.membership SELECT gen_random_uuid(),id,1,now(),now(),bootstrap_principal_id,
      ${root.scope_id}::uuid,now(),NULL,'ACTIVE' FROM sas.tenant WHERE id=${place.tenant_id}`;
    const owner=await call('maker',read,{},root);
    assert.ok(owner.body.rows.some(r=>r.report_definition_id===rows[0].id));
    assert.ok(owner.body.metrics.some(m=>m.metric_version_id===metric.metric_version_id&&!m.compatible));
    assert.equal((await call('maker',write,input,id)).status,403);
    // A fresh business-only reader can enter via tenant root without publisher or context-switch rights.
    const choices='projection_choices';
    assert.equal((await call('nob',choices,{},root)).status,403);
    // H-21.12: the root Owner is not refused. He sees what is published under the tenant, and each row says whether he may open it.
    const ownerChoices=await call('maker',choices,{},root);
    assert.equal(ownerChoices.status,200,JSON.stringify(ownerChoices.body));
    assert.ok(ownerChoices.body.rows.some(r=>r.projection_key===input.report_key&&r.scope_id===place.scope_id));
    assert.ok(ownerChoices.body.rows.every(r=>typeof r.can_read==='boolean'));
    // A reader with a place and nothing published there gets an empty list, not a refusal: the grant is at the root, the reports are not.
    const grantAt=scope=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
        parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      SELECT gen_random_uuid(),m.tenant_id,1,now(),now(),m.id,'ReadScopedProjection',${scope},NULL,NULL,now(),NULL,NULL,'ALLOW'
        FROM iam.membership m JOIN iam.principal p ON p.id=m.principal_id
        WHERE m.tenant_id=${place.tenant_id} AND p.auth_subject='synthetic-nob'`;
    await grantAt(root.scope_id);
    const nothing=await call('nob',choices,{},root);
    assert.equal(nothing.status,200,JSON.stringify(nothing.body));
    assert.deepEqual(nothing.body.rows,[]);
    assert.equal(nothing.body.complete,true);
    await grantAt(place.scope_id);
    assert.equal(opState((await submit('nob',undefined,root)).body,choices),'LIVE');
    const picked=await call('nob',choices,{},root);
    assert.equal(picked.status,200,JSON.stringify(picked.body));
    assert.ok(picked.body.complete&&Date.parse(picked.body.as_of)>0);
    assert.ok(picked.body.rows.every(r=>r.scope_id===place.scope_id&&r.label&&r.scope_kind==='BUSINESS'));
    const choice=picked.body.rows.find(r=>r.projection_key===query.projection_key);
    assert.ok(choice.dimension);
    assert.equal(choice.can_read,true);
    assert.deepEqual(Object.keys(choice).sort(),['can_read','dimension','label','projection_key','published_at','revision','scope_id','scope_kind']);
    assert.equal((await submit('nob',{projection_key:choice.projection_key},{scope_id:choice.scope_id})).status,200);
    // A new revision of the same key must supersede its old snapshot watermark.
    const forKey=report=>report.rows.filter(r=>r.projection_key===input.report_key);
    assert.equal(forKey(picked.body)[0].published_at,row.published_at);
    const next=await call('publisher',write,{...input,expected_revision:1},{idempotency_key:'publish-two'});
    assert.equal(next.body.status,'COMMITTED',JSON.stringify(next.body));
    const revised=forKey((await call('nob',choices,{},root)).body);
    assert.equal(revised.length,1);
    assert.equal(revised[0].revision,2);
    const [proof]=await admin`SELECT created_at=${revised[0].published_at}::timestamptz AS exact,
        created_at>${row.published_at}::timestamptz AS newer FROM rpt.report_definition
      WHERE tenant_id=${place.tenant_id} AND scope_id=${place.scope_id} AND id=${next.body.receipt.report_definition_id}`;
    assert.ok(proof.exact&&proof.newer);
    // Republishing even the same metric invalidates the preceding report's snapshot.
    const republish=await call('publisher',write,{report_key:choice.projection_key,
      metric_version_id:metric.metric_version_id,expected_revision:choice.revision},{idempotency_key:'supersede'});
    assert.equal(republish.body.status,'COMMITTED',JSON.stringify(republish.body));
    const stale=await submit('nob',query);
    assert.equal(stale.status,200);
    assert.deepEqual(stale.body,{scope_id:place.scope_id,projection_key:choice.projection_key,
      coverage_state:'UNKNOWN',reason_key:'NO_SNAPSHOT',rows:[],next_cursor:null});
    assert.equal((await call('nob',read,{})).status,403);
    assert.equal((await call('nob',choices,{},{tenant_id:randomUUID()})).status,403);
    assert.equal((await call('nob',choices,{},{scope_id:randomUUID()})).status,403);
    console.log(JSON.stringify({projection:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
