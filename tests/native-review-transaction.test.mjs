import test from 'node:test';import assert from 'node:assert/strict';
import {semanticHash} from '../src/contract.ts';
import {classificationSubjectKind as kind,classificationIntentVersion as version,classificationSubjectDigest} from '../src/initial-owned-classification.ts';
import {createNativeReviewCoordinator} from '../src/native-review-transaction.ts';
// Synthetic in-memory transaction port. It is never imported by product code
// and supplies no real actor, authority decision, approval or SQL acceptance.
const id=n=>`cccc0000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const subject={tenant_id:id(1),root_scope_id:id(2),tenant_class:'OWNED_EMPIRE',portfolio_id:id(3),membership_id:id(4),
  portfolio_evidence_digest:'a'.repeat(64),membership_evidence_digest:'b'.repeat(64),provisioning_request_digest:'c'.repeat(64)};
const nested={action_key:kind,schema_version:version,payload:subject},payloadDigest=semanticHash(nested),subjectDigest=classificationSubjectDigest(subject);
const route={tenant_id:id(1),scope_id:id(2),route_version_id:id(5),route_policy_digest:'d'.repeat(64),stages:[{stage_key:'fixture.stage',stage_order:0,required_reviewer_count:2,policy_version_id:id(6)}]};
function wire(action,payload,k,env={}){return {envelope:{command_id:id(7),tenant_id:id(1),scope_id:id(2),action,contract_version:'0.3-audit-candidate',idempotency_key:k,occurred_at:'2026-12-04T00:00:00Z',correlation_id:id(8),channel:'API',...env,payload_hash:semanticHash(payload)},payload};}
const request=()=>wire('RequestAction',{action_key:kind,scope_id:id(2),reason:'Synthetic review',requested_payload:nested},'fixture.request');
const vote=(k='fixture.vote',v=1,changes={},env={})=>wire('ReviewAction',{request_id:id(9),decision:'APPROVE',reason:'Synthetic review',expected_request_version:v,review_stage_key:'fixture.stage',request_payload_hash:payloadDigest,route_version_id:id(5),stage_assignment_id:id(10),...changes},k,env);
function fixture(){let committed={locked:null,receipts:{},writes:0},tail=Promise.resolve(),next=20;
 const record=(w,b,v)=>({receiptId:id(next++),requestId:id(9),actorId:b.actorId,tenantId:b.tenantId,scopeId:b.scopeId,action:b.action,idempotencyKey:w.envelope.idempotency_key,commandDigest:b.commandDigest,subjectDigest,routeDigest:route.route_policy_digest,resultVersion:v,effectRefs:[]});
 const store={transaction(work){const result=tail.then(async()=>{const s=structuredClone(committed);const tx={lockCommand:async()=>{},readReceipt:async(t,a,k)=>s.receipts[`${t}:${a}:${k}`]??null,
  lockReview:async(t,sc,r)=>s.locked&&t===id(1)&&sc===id(2)&&r===id(9)?structuredClone(s.locked):null,
  createReview:async(w,b)=>{assert.equal(s.locked,null);s.locked={request:{id:id(9),tenant_id:id(1),scope_id:id(2),version:1,action_key:kind,requested_by:b.actorId,created_at:b.observedAt,state:'SUBMITTED',payload_hash:payloadDigest,payload:w.payload.requested_payload},binding:{tenant_id:id(1),request_id:id(9),scope_id:id(2),intent_key:kind,intent_version:version,mode:'REVIEW_ONLY',target_direct_version:null,intent_payload_digest:payloadDigest,subject_version_digest:subjectDigest,route_policy_digest:route.route_policy_digest,valid_until:b.validUntil},stages:[{...route.stages[0],id:id(10),tenant_id:id(1),request_id:id(9),state:'PENDING'}],decisions:[]};const r=record(w,b,1);s.receipts[`${b.tenantId}:${b.action}:${r.idempotencyKey}`]=r;s.writes++;return r;},
  appendVote:async(w,b,p)=>{assert.equal(s.locked.request.version,p.expected_request_version);s.locked.request.version=p.next_request_version;s.locked.decisions.push({tenant_id:id(1),request_id:id(9),stage_assignment_id:id(10),reviewer_id:p.reviewer_id,policy_version_id:id(6),decision:p.decision,request_payload_digest:payloadDigest,route_policy_digest:route.route_policy_digest});if(p.outcome==='ALL_STAGES_QUORUM')s.locked.stages[0].state='APPROVED';const r=record(w,b,p.next_request_version);s.receipts[`${b.tenantId}:${b.action}:${r.idempotencyKey}`]=r;s.writes++;return r;}};const r=await work(tx);committed=s;return r;});tail=result.catch(()=>{});return result;}};
 const control={deny:false,revoke:false,mutate:null};const authority={qualify:async(tx,auth,action,w)=>{if(control.deny)return null;const b={actorId:auth==='maker'?id(11):auth==='reviewer2'?id(13):id(12),tenantId:id(1),scopeId:id(2),action,commandDigest:semanticHash(w),authorityDecisionId:id(14),subject,route,sourceReleaseDigest:'e'.repeat(64),assignmentDigest:'f'.repeat(64),intentPayloadDigest:payloadDigest,observedAt:'2000000',validUntil:'9000000'};return control.mutate?control.mutate(b):b;},revalidate:async()=>!control.revoke};
 return {store,authority,control,service:createNativeReviewCoordinator(store,authority),read:()=>structuredClone(committed)};}
test('synthetic native review request and vote persistence, exact replay and quorum without business effects',async()=>{
 const f=fixture();const a=await f.service.request(request(),'maker');assert.deepEqual(await f.service.request(request(),'maker'),a);assert.equal(f.read().writes,1);
 const b=await f.service.vote(vote(),'reviewer');assert.deepEqual(await f.service.vote(vote(),'reviewer'),b);assert.equal(f.read().writes,2);
 const c=await f.service.vote(vote('fixture.vote2',2),'reviewer2');assert.equal(c.resultVersion,3);assert.deepEqual(c.effectRefs,[]);assert.equal(f.read().locked.stages[0].state,'APPROVED');assert.equal(f.read().locked.decisions.length,2);
});
test('missing authority, self-review, wrong scope, changed source/digest, revoked replay and rollback fail closed',async()=>{
 const f=fixture();await assert.rejects(createNativeReviewCoordinator(f.store).request(request(),'maker'));f.control.deny=true;await assert.rejects(f.service.request(request(),'maker'));f.control.deny=false;
 f.control.revoke=true;await assert.rejects(f.service.request(request(),'maker'));assert.equal(f.read().writes,0);f.control.revoke=false;await f.service.request(request(),'maker');
 await assert.rejects(f.service.vote(vote(),'maker'));await assert.rejects(f.service.vote(vote('x',1,{}, {tenant_id:id(99)}),'reviewer'));
 f.control.mutate=b=>({...b,intentPayloadDigest:'0'.repeat(64)});await assert.rejects(f.service.vote(vote(),'reviewer'));f.control.mutate=null;
 f.control.revoke=true;await assert.rejects(f.service.vote(vote(),'reviewer'));assert.equal(f.read().writes,1);assert.equal(f.read().locked.decisions.length,0);f.control.revoke=false;
 await f.service.vote(vote(),'reviewer');f.control.revoke=true;await assert.rejects(f.service.vote(vote(),'reviewer'));assert.equal(f.read().writes,2);
});
test('synthetic serialized contention allows only one stale-version vote to commit',async()=>{
 const f=fixture();await f.service.request(request(),'maker');const results=await Promise.allSettled([f.service.vote(vote(),'reviewer'),f.service.vote(vote('fixture.concurrent',1),'reviewer2')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.read().locked.decisions.length,1);assert.equal(f.read().locked.request.version,2);
});
