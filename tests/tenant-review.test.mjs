import test from 'node:test';
import assert from 'node:assert/strict';
import { semanticHash } from '../src/contract.ts';
import { parseDefinitionReviewIntent, parseReviewVoteRequest } from '../src/tenant-review.ts';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const intentVersion='0.11-part02-e10-design-candidate-pol-intent-1';
const definition={family_key:'APPROVAL',version_key:'fixture.1',scope_id:id(2),schema_version:'fixture.approval.1',
  definition_artifact_id:id(4),definition_hash:'a'.repeat(64),effective_from:'2026-12-01T00:00:00Z',evidence_intent_id:id(5)};
const intent={action_key:'RegisterRuleDefinition',scope_id:id(2),requested_payload:{
  action_key:'RegisterRuleDefinition',schema_version:intentVersion,payload:definition},reason:'Review fixture threshold policy'};
const vote={request_id:id(6),decision:'APPROVE',reason:'Fixture assessment',expected_request_version:2,
  review_stage_key:'fixture.stage.1',request_payload_hash:semanticHash(definition),route_version_id:id(7),stage_assignment_id:id(8)};
function wire(action,payload) {
  return {envelope:{command_id:id(1),tenant_id:id(3),scope_id:id(2),action,contract_version:'0.3-audit-candidate',
    idempotency_key:'fixture.review.1',occurred_at:'2026-12-01T00:01:00Z',correlation_id:id(9),channel:'API',
    payload_hash:semanticHash(payload)},payload};
}
test('selected rule-definition review-only wire and tenant ReviewAction wire are parsed without producing a vote',()=>{
  const draft=wire('RequestAction',structuredClone(intent));
  const accepted=parseDefinitionReviewIntent(draft);
  assert.deepEqual(accepted,draft);draft.payload.requested_payload.payload.family_key='changed';
  assert.equal(accepted.payload.requested_payload.payload.family_key,'APPROVAL');
  assert.ok(Object.isFrozen(accepted.payload.requested_payload.payload));
  for (const decision of ['APPROVE','REJECT','RETURN','ACKNOWLEDGE']) {
    const v=wire('ReviewAction',{...vote,decision,evidence_ids:[id(10)]});
    const parsed=parseReviewVoteRequest(v);
    assert.deepEqual(parsed,v);v.payload.evidence_ids[0]=id(99);assert.equal(parsed.payload.evidence_ids[0],id(10));
  }
});
test('bootstrap, apply version, minted approval, wrong scope and unbound extra fields fail the scoped input parser',()=>{
  for(const change of [
    p=>{p.action_key='ProvisionTenant';p.requested_payload.action_key='ProvisionTenant';},
    p=>{p.requested_payload.schema_version='0.11-part02-e10-design-candidate';},
    p=>{p.requested_payload.payload.approval_id=id(15);},
    p=>{p.requested_payload.payload.scope_id=id(3);},p=>{p.scope_id=id(3);},
    p=>{p.reason='';},p=>{delete p.requested_payload.payload.evidence_intent_id;},
    p=>{p.requested_payload.payload.effective_from='2026-02-30T00:00:00Z';},
    p=>{p.evidence_ids=[id(8),id(8)];},p=>{p.requested_payload.payload.definition_hash='00';}
  ]) {const p=structuredClone(intent);change(p);assert.throws(()=>parseDefinitionReviewIntent(wire('RequestAction',p)));}
  const v=wire('ReviewAction',vote);v.envelope.payload_hash='0'.repeat(64);assert.throws(()=>parseReviewVoteRequest(v));
  for(const change of [p=>{p.expected_request_version=-1;},p=>{p.reviewer_id=id(14);},
    p=>{delete p.stage_assignment_id;},p=>{p.decision='APPROVED';},p=>{p.evidence_ids=[id(10),id(10)];},
    p=>{p.reason='🚀'.repeat(4001);},p=>{p.request_payload_hash='a';}]) {
    const p=structuredClone(vote);change(p);assert.throws(()=>parseReviewVoteRequest(wire('ReviewAction',p)));
  }
});
