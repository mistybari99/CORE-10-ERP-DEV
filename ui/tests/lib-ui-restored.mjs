// Only invoked after native.py restores the real marked database into a different database OID.
// A fresh signed test session can bind there, but its copied marker cannot authorize a DEMO operation.
import assert from 'node:assert/strict';
import {uiHarness,uuid} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
assert.ok(database.endsWith('_restored'));
const H=await uiHarness('uirestore',['member'],{socketDir,database});
try{
  const {admin,w,trust,verify,bearer,census,delta}=H;
  const [marker]=await admin`SELECT database_oid,foundation.live_synthetic_marker() AS live FROM foundation.synthetic_isolation_marker`;
  assert.ok(marker&&marker.live===null);
  const [j]=trust.publicKeys.keys;
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
    VALUES (${trust.issuer},${trust.audience},${j.kid},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
  const before=await census();
  const body={tenant_id:uuid(),scope_id:uuid(),input:{intent_kind:'RULE_DEFINITION',intent_key:'copied',
    target_key:'APPROVAL',version_key:'v1',target_digest:'a'.repeat(64),expires_at:new Date(Date.now()+3600000).toISOString()},
    idempotency_key:'copied-marker'};
  const read={tenant_id:body.tenant_id,scope_id:body.scope_id,input:{projection_key:'sales.daily',page_size:50}};
  for(const [op,request] of [['open_evidence_intent',body],['read_scoped_projection',read]]){
    const response=await route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer('member'),body:request});
    assert.equal(response.status,409);
    assert.equal(response.body.reason,'ENVIRONMENT_NOT_DEMO');
    console.log('Copied marker, restricted route',op,JSON.stringify(response));
  }
  assert.deepEqual(delta(before,await census()),{});
  console.log('No persistent changes');
}finally{await H.w.end();await H.admin.end();}
