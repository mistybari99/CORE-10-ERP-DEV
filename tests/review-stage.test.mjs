import test from 'node:test';
import assert from 'node:assert/strict';
import {semanticHash} from '../src/contract.ts';
import {classificationIntentVersion as intentVersion,classificationSubjectKind as kind,
  classificationSubjectDigest} from '../src/initial-owned-classification.ts';
import {planInitialOwnedReviewVote} from '../src/review-stage.ts';
const id=n=>`abcd0000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const subject={tenant_id:id(1),root_scope_id:id(2),tenant_class:'OWNED_EMPIRE',portfolio_id:id(3),membership_id:id(4),
  portfolio_evidence_digest:'a'.repeat(64),membership_evidence_digest:'b'.repeat(64),provisioning_request_digest:'c'.repeat(64)};
const subjectDigest=classificationSubjectDigest(subject);
const nested={action_key:kind,schema_version:intentVersion,payload:subject};
const requestHash=semanticHash(nested);const routeDigest='d'.repeat(64);
const make=()=>({request:{id:id(5),tenant_id:id(1),scope_id:id(2),version:1,action_key:kind,requested_by:id(6),
  state:'SUBMITTED',created_at:'1000000',payload_hash:requestHash,payload:structuredClone(nested)},
  binding:{tenant_id:id(1),request_id:id(5),scope_id:id(2),intent_key:kind,intent_version:intentVersion,mode:'REVIEW_ONLY',
    target_direct_version:null,intent_payload_digest:requestHash,subject_version_digest:subjectDigest,route_policy_digest:routeDigest,valid_until:'9000000'},
  stages:[{id:id(7),tenant_id:id(1),request_id:id(5),stage_key:'first',stage_order:0,required_reviewer_count:2,policy_version_id:id(8),state:'PENDING'},
    {id:id(9),tenant_id:id(1),request_id:id(5),stage_key:'second',stage_order:1,required_reviewer_count:1,policy_version_id:id(10),state:'PENDING'}],decisions:[]});
const route={tenant_id:id(1),scope_id:id(2),route_version_id:id(11),route_policy_digest:routeDigest,
  stages:make().stages.map(({stage_key,stage_order,required_reviewer_count,policy_version_id})=>({stage_key,stage_order,required_reviewer_count,policy_version_id}))};
const wire=(body={},env={})=>{const payload={request_id:id(5),decision:'APPROVE',reason:'Synthetic reviewed evidence',expected_request_version:1,
  review_stage_key:'first',request_payload_hash:requestHash,route_version_id:id(11),stage_assignment_id:id(7),...body};
  return {envelope:{command_id:id(12),tenant_id:id(1),scope_id:id(2),action:'ReviewAction',contract_version:'0.3-audit-candidate',
    idempotency_key:'fixture.review.stage',occurred_at:'2026-12-04T01:00:00Z',correlation_id:id(13),channel:'API',...env,payload_hash:semanticHash(payload)},payload};};
const past=(reviewer,change={})=>({tenant_id:id(1),request_id:id(5),stage_assignment_id:id(7),reviewer_id:id(reviewer),policy_version_id:id(8),decision:'APPROVE',
  request_payload_digest:requestHash,route_policy_digest:routeDigest,...change});
const plan=(locked=make(),body={},env={},reviewer=id(14),pinned=route,dig=subjectDigest,at='2000000')=>
  planInitialOwnedReviewVote(wire(body,env),reviewer,locked,pinned,dig,at);

test('independent distinct canonical quorum and ordered stages; no database write or approval receipt',()=>{
  const state=make();const snapshot=structuredClone(state);
  assert.deepEqual(plan(state),{request_id:id(5),stage_assignment_id:id(7),expected_request_version:1,next_request_version:2,
    reviewer_id:id(14),decision:'APPROVE',outcome:'STAGE_PENDING'});
  assert.deepEqual(state,snapshot);assert.ok(Object.isFrozen(plan(state)));
  state.decisions=[past(15)];assert.equal(plan(state).outcome,'STAGE_QUORUM');
  state.decisions.push(past(14));state.stages[0].state='APPROVED';state.request.version=3;
  assert.equal(plan(state,{stage_assignment_id:id(9),review_stage_key:'second',expected_request_version:3},{},id(16)).outcome,'ALL_STAGES_QUORUM');
  assert.equal(plan(make(),{decision:'ACKNOWLEDGE'}).outcome,'STAGE_PENDING');
  assert.equal(plan(make(),{decision:'REJECT'}).outcome,'TERMINATE_REJECT');
  assert.equal(plan(make(),{decision:'RETURN'}).outcome,'TERMINATE_RETURN');
});
test('cross-tenant, changed digest, route drift, stale version, scope and self-review fail closed',()=>{
  for(const [body,env] of [[{request_id:id(99)},{}],[{expected_request_version:0},{}],[{request_payload_hash:'e'.repeat(64)},{}],
    [{route_version_id:id(99)},{}],[{review_stage_key:'second'},{}],[{stage_assignment_id:id(99)},{}],
    [{},{tenant_id:id(99)}],[{},{scope_id:id(99)}],[{},{entity_id:id(99)}],[{},{policy_version_id:id(99)}],[{},{expected_version:2}]])
    assert.throws(()=>plan(make(),body,env));
  assert.throws(()=>plan(make(),{}, {},id(6).toUpperCase()));
  assert.throws(()=>plan(make(),{}, {},id(14),{...route,route_policy_digest:'e'.repeat(64)}));
  assert.throws(()=>plan(make(),{}, {},id(14),{...route,stages:route.stages.slice(0,1)}));
  assert.throws(()=>plan(make(),{}, {},id(14),route,'e'.repeat(64)));
  assert.throws(()=>plan(make(),{}, {},id(14),route,subjectDigest,'9000000'));
  assert.throws(()=>plan(make(),{}, {},id(14),route,subjectDigest,'999999'));
});
test('altered or forged history cannot satisfy a prior stage, admit duplicates or reopen a terminal stage',()=>{
  for(const mutate of [s=>{s.request.state='REJECTED';},s=>{s.binding.mode='APPLY_AFTER_REVIEW';},
    s=>{s.request.payload.payload.membership_id=id(99);},s=>{s.binding.subject_version_digest='e'.repeat(64);},
    s=>{s.stages[0].required_reviewer_count=1;},s=>{s.stages[1].stage_order=0;},s=>{s.stages[0].tenant_id=id(99);},
    s=>{s.decisions=[past(14,{reviewer_id:id(14).toUpperCase()})];},s=>{s.decisions=[past(6)];},
    s=>{s.decisions=[past(15),past(15,{reviewer_id:id(15).toUpperCase()})];},s=>{s.decisions=[past(15,{decision:'REJECT'})];},
    s=>{s.decisions=[past(15,{tenant_id:id(99)})];},s=>{s.decisions=[past(15,{route_policy_digest:'e'.repeat(64)})];},
    s=>{s.stages[0].state='APPROVED';},s=>{s.decisions=[past(15,{stage_assignment_id:id(9),policy_version_id:id(10)})];}]){
    const state=make();mutate(state);assert.throws(()=>plan(state));
  }
  const s=make();s.stages[0].state='APPROVED';s.decisions=[past(15)];
  assert.throws(()=>plan(s,{stage_assignment_id:id(9),review_stage_key:'second'}));
  s.decisions.push(past(16,{decision:'ACKNOWLEDGE'}));assert.throws(()=>plan(s,{stage_assignment_id:id(9),review_stage_key:'second'}));
});
