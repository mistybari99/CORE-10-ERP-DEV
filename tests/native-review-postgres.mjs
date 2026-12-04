// Real PostgreSQL verification of the concrete native review store.
// Usage: node tests/native-review-postgres.mjs <unix-socket-dir> <fixture-database> <held-database>
// Everything here is SYNTHETIC test data in throwaway databases: the qualification
// below is a stand-in for the unavailable native authority and signs nothing.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {semanticHash} from '../src/contract.ts';
import {classificationSubjectKind as kind,classificationIntentVersion as intentVersion,classificationSubjectDigest} from '../src/initial-owned-classification.ts';
import {createNativeReviewCoordinator} from '../src/native-review-transaction.ts';
import {createPostgresReviewStore} from '../src/native-review-postgres.ts';

const [socketDir,fixtureDb,heldDb]=process.argv.slice(2);
const id=n=>`cccc0000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const fixtureSql=readFileSync(new URL('./native_review_postgres_fixture.sql',import.meta.url),'utf8');
// Migration 031 replaced the 022 hold with live guards that this test does not disable. Only the 029 scope-decision producer is
// lifted in the throwaway fixture DB (its synthetic decisions have no grant rows).
const lift=['ALTER TABLE iam.scope_decision DISABLE TRIGGER require_scope_audit_producer'];
const connect=db=>postgres({host:socketDir,user:'postgres',database:db,max:6,onnotice:()=>{},connection:{application_name:'native-review-test'}});

const subject={tenant_id:id(1),root_scope_id:id(2),tenant_class:'OWNED_EMPIRE',portfolio_id:id(3),membership_id:id(4),
  portfolio_evidence_digest:'a'.repeat(64),membership_evidence_digest:'b'.repeat(64),provisioning_request_digest:'c'.repeat(64)};
const nested={action_key:kind,schema_version:intentVersion,payload:subject},payloadDigest=semanticHash(nested);
const route={tenant_id:id(1),scope_id:id(2),route_version_id:id(5),route_policy_digest:'d'.repeat(64),
  stages:[{stage_key:'fixture.stage',stage_order:0,required_reviewer_count:2,policy_version_id:id(6)}]};
const wire=(action,payload,k,env={})=>({envelope:{command_id:id(7),tenant_id:id(1),scope_id:id(2),action,contract_version:'0.3-audit-candidate',
  idempotency_key:k,occurred_at:'2026-12-04T00:00:00Z',correlation_id:id(8),channel:'API',...env,payload_hash:semanticHash(payload)},payload});
const requestWire=k=>wire('RequestAction',{action_key:kind,scope_id:id(2),reason:'Synthetic review',requested_payload:nested},k);
const voteWire=(k,requestId,stageId,version,changes={},env={})=>wire('ReviewAction',{request_id:requestId,decision:'APPROVE',reason:'Synthetic review',
  expected_request_version:version,review_stage_key:'fixture.stage',request_payload_hash:payloadDigest,route_version_id:id(5),stage_assignment_id:stageId,...changes},k,env);

const actors={maker:[id(11),id(16)],reviewer:[id(12),id(14)],reviewer2:[id(13),id(15)]};
const control={revoke:false};
const qualification={
  async qualify(tx,auth,action,w,locked){
    const a=actors[auth];if(!a)return null;const now=BigInt(Date.now())*1000n;
    return {actorId:a[0],tenantId:id(1),scopeId:id(2),action,commandDigest:semanticHash(w),authorityDecisionId:a[1],subject,route,
      sourceReleaseDigest:'e'.repeat(64),assignmentDigest:'f'.repeat(64),intentPayloadDigest:payloadDigest,
      observedAt:String(now-2_000_000n),validUntil:locked?locked.binding.valid_until:String(now+86_400_000_000n)};
  },
  async revalidate(){return !control.revoke;},
};

const results={};
const sql=connect(fixtureDb);
const count=async t=>Number((await sql.unsafe(`SELECT count(*)::int AS c FROM ${t}`))[0].c);
const counts=async()=>({request:await count('pol.action_request'),stage:await count('pol.approval_stage_assignment'),
  binding:await count('pol.review_intent_binding'),decision:await count('pol.review_decision'),receipt:await count("ops.command_receipt WHERE action_key IN ('RequestAction','ReviewAction')")});
const state=async rid=>(await sql`SELECT r.state,r.version::int AS version,s.id AS stage_id,s.state AS stage_state FROM pol.action_request r
  JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${rid}`)[0];
try{
  await sql.unsafe(fixtureSql);for(const s of lift)await sql.unsafe(s);
  const service=createNativeReviewCoordinator(createPostgresReviewStore(sql),qualification);

  // 1. Create + exact replay: one atomic row set; the replay writes nothing.
  const created=await service.request(requestWire('req-1'),'maker');
  assert.equal(created.resultVersion,1);assert.deepEqual(created.effectRefs,[]);assert.equal(created.subjectDigest,classificationSubjectDigest(subject));
  assert.deepEqual(await service.request(requestWire('req-1'),'maker'),created);
  assert.deepEqual(await counts(),{request:1,stage:1,binding:1,decision:0,receipt:1});
  const stageId=(await state(created.requestId)).stage_id;
  // A different actor replaying the same key, or a changed payload for it, must fail closed.
  await assert.rejects(service.request(requestWire('req-1'),'reviewer'));
  await assert.rejects(service.request({...requestWire('req-1'),envelope:{...requestWire('req-1').envelope,correlation_id:id(99)}},'maker'));
  assert.deepEqual(await counts(),{request:1,stage:1,binding:1,decision:0,receipt:1});
  results.create_replay_conflict='pass';

  // 2. Self-review, foreign actor, wrong scope and stale version are refused with no write.
  await assert.rejects(service.vote(voteWire('v-self',created.requestId,stageId,1),'maker'));
  await assert.rejects(service.vote(voteWire('v-nobody',created.requestId,stageId,1),'outsider'));
  await assert.rejects(service.vote(voteWire('v-scope',created.requestId,stageId,1,{},{tenant_id:id(41)}),'reviewer'));
  await assert.rejects(service.vote(voteWire('v-stale',created.requestId,stageId,7),'reviewer'));
  assert.deepEqual(await counts(),{request:1,stage:1,binding:1,decision:0,receipt:1});
  results.negative_authority_scope_version='pass';

  // 3. Rollback: a failed pre-commit revalidation leaves no decision, stage, version or receipt change.
  control.revoke=true;await assert.rejects(service.vote(voteWire('v-rollback',created.requestId,stageId,1),'reviewer'));control.revoke=false;
  assert.deepEqual(await counts(),{request:1,stage:1,binding:1,decision:0,receipt:1});
  assert.deepEqual(await state(created.requestId),{state:'SUBMITTED',version:1,stage_id:stageId,stage_state:'PENDING'});
  results.rollback_on_revalidation_failure='pass';

  // 4. Two-reviewer quorum, exact replay, immutable history.
  const v1=await service.vote(voteWire('v-1',created.requestId,stageId,1),'reviewer');
  assert.equal(v1.resultVersion,2);assert.deepEqual(await service.vote(voteWire('v-1',created.requestId,stageId,1),'reviewer'),v1);
  assert.deepEqual(await state(created.requestId),{state:'SUBMITTED',version:2,stage_id:stageId,stage_state:'PENDING'});
  await assert.rejects(service.vote(voteWire('v-1b',created.requestId,stageId,2),'reviewer')); // same reviewer twice
  const v2=await service.vote(voteWire('v-2',created.requestId,stageId,2),'reviewer2');
  assert.equal(v2.resultVersion,3);
  assert.deepEqual(await state(created.requestId),{state:'APPROVED',version:3,stage_id:stageId,stage_state:'APPROVED'});
  assert.deepEqual(await counts(),{request:1,stage:1,binding:1,decision:2,receipt:3});
  await assert.rejects(sql`UPDATE pol.review_decision SET reason='rewritten'`,/immutable|retarget|identity/i);
  await assert.rejects(sql`UPDATE pol.review_intent_binding SET mode='APPLY_AFTER_REVIEW'`);
  await assert.rejects(sql`UPDATE pol.action_request SET payload_hash=repeat('0',64) WHERE id=${created.requestId}`,/compare-and-set/);
  await assert.rejects(sql`DELETE FROM pol.review_decision`);
  await assert.rejects(service.vote(voteWire('v-late',created.requestId,stageId,3),'reviewer2')); // closed stage
  assert.equal((await sql`SELECT count(*)::int AS c FROM sas.tenant_class_history`)[0].c,0);
  assert.equal((await sql`SELECT count(*)::int AS c FROM sas.entitlement`)[0].c,0);
  results.quorum_replay_immutability_no_effect='pass';

  // 5. Database contention: two reviewers race on the same expected version; exactly one commits.
  const second=await service.request(requestWire('req-2'),'maker');const stage2=(await state(second.requestId)).stage_id;
  const raced=await Promise.allSettled([service.vote(voteWire('race-a',second.requestId,stage2,1),'reviewer'),
    service.vote(voteWire('race-b',second.requestId,stage2,1),'reviewer2')]);
  assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);
  assert.deepEqual(await state(second.requestId),{state:'SUBMITTED',version:2,stage_id:stage2,stage_state:'PENDING'});
  assert.equal(Number((await sql`SELECT count(*) FROM pol.review_decision WHERE request_id=${second.requestId}`)[0].count),1);
  // The same command raced twice serializes on the command lock: both succeed with ONE write.
  const third=await service.request(requestWire('req-3'),'maker');const stage3=(await state(third.requestId)).stage_id;
  const twin=await Promise.all([service.vote(voteWire('twin',third.requestId,stage3,1),'reviewer'),service.vote(voteWire('twin',third.requestId,stage3,1),'reviewer')]);
  assert.deepEqual(twin[0],twin[1]);
  assert.equal(Number((await sql`SELECT count(*) FROM pol.review_decision WHERE request_id=${third.requestId}`)[0].count),1);
  const twins=await Promise.all([service.request(requestWire('req-4'),'maker'),service.request(requestWire('req-4'),'maker')]);
  assert.deepEqual(twins[0],twins[1]);
  assert.equal(Number((await sql`SELECT count(*) FROM pol.action_request WHERE id=${twins[0].requestId}`)[0].count),1);
  results.contention_and_command_idempotency='pass';

  // 6. Tenant isolation: a vote that names another tenant/scope but this tenant's request id is refused and writes nothing.
  const before=await counts();
  const foreignVote=wire('ReviewAction',{request_id:third.requestId,decision:'APPROVE',reason:'Synthetic review',expected_request_version:2,
    review_stage_key:'fixture.stage',request_payload_hash:payloadDigest,route_version_id:id(5),stage_assignment_id:stage3},'foreign-vote',
    {tenant_id:id(41),scope_id:id(42)});
  await assert.rejects(service.vote(foreignVote,'reviewer2'));
  await assert.rejects(service.vote(voteWire('wrong-scope',third.requestId,stage3,2,{},{scope_id:id(42)}),'reviewer2'));
  assert.deepEqual(await counts(),before);
  assert.equal((await sql`SELECT count(*)::int AS c FROM pol.action_request WHERE tenant_id=${id(41)}`)[0].c,0);
  results.tenant_isolation='pass';

  // 7. Durable receipt readback: a receipt whose hash or projection is tampered with is rejected on replay.
  await sql.unsafe('ALTER TABLE ops.command_receipt DISABLE TRIGGER USER');
  await sql`UPDATE ops.command_receipt SET result_projection=jsonb_set(result_projection,'{result_version}','99') WHERE idempotency_key='req-1'`;
  await assert.rejects(service.request(requestWire('req-1'),'maker'));
  await sql.unsafe('ALTER TABLE ops.command_receipt ENABLE TRIGGER USER');
  results.tampered_receipt_rejected='pass';
}finally{await sql.end({timeout:2});}

// 8. Production posture (migration 031): the blanket 022 hold is replaced by live guards. A request kind without a native writer still
// fails closed with 55000 and persists nothing, while the guards above (not a hold) govern the supported classification kind.
const held=connect(heldDb);
try{
  await held.unsafe(fixtureSql);
  await assert.rejects(held`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${id(900)},${id(1)},1,now(),now(),${id(2)},'SomethingUnqualified',${'1'.repeat(64)},'{}'::jsonb,${id(11)},NULL,'SUBMITTED')`,e=>e?.code==='55000');
  for(const t of ['pol.action_request','pol.approval_stage_assignment','pol.review_intent_binding','pol.review_decision'])
    assert.equal(Number((await held.unsafe(`SELECT count(*) FROM ${t}`))[0].count),0);
  assert.equal(Number((await held.unsafe("SELECT count(*) FROM ops.command_receipt WHERE action_key='RequestAction'"))[0].count),0);
  results.held_writer_fails_closed_and_rolls_back='pass';
}finally{await held.end({timeout:2});}
console.log(JSON.stringify(results));
