import test from 'node:test';
import assert from 'node:assert/strict';
import { semanticHash } from '../src/contract.ts';
import {buildInitialOwnedClassificationSubject,classificationSubjectDigest,classificationSubjectKind,classificationIntentVersion} from '../src/initial-owned-classification.ts';
import {parseInitialOwnedClassificationReviewIntent,parseDefinitionReviewIntent} from '../src/tenant-review.ts';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const root={id:id(2),tenant_id:id(3),scope_kind:'TENANT',entity_id:null,business_id:null,site_id:null,location_id:null};
const custody={tenant_id:id(3),portfolio_id:id(4),membership_id:id(5),root_record_id:id(6),portfolio_evidence_digest:'a'.repeat(64),membership_evidence_digest:'b'.repeat(64),observed_at:'fixture'};
function provision(changes={}) {
  const payload={tenant_name:'Synthetic',owner_principal_id:id(7),plan_version_id:id(8),setup_key:'fixture.setup',tenant_class:'OWNED_EMPIRE',activation_review_id:id(9),...changes};
  return {envelope:{command_id:id(10),action:'ProvisionTenant',contract_version:'0.3-audit-candidate',idempotency_key:'fixture.provision',occurred_at:'2026-12-04T00:00:00Z',correlation_id:id(11),channel:'API',payload_hash:semanticHash(payload)},payload};
}
function intent(subject) {
  const payload={action_key:classificationSubjectKind,scope_id:root.id,reason:'Synthetic review intent',requested_payload:{action_key:classificationSubjectKind,schema_version:classificationIntentVersion,payload:subject}};
  return {envelope:{command_id:id(12),tenant_id:root.tenant_id,scope_id:root.id,action:'RequestAction',contract_version:'0.3-audit-candidate',idempotency_key:'fixture.review',occurred_at:'2026-12-04T00:00:00Z',correlation_id:id(13),channel:'API',payload_hash:semanticHash(payload)},payload};
}
const expected=()=>buildInitialOwnedClassificationSubject(provision(),root,custody);
test('A/v1 binds the exact server-reserved root, ownership evidence and complete provisioning wire, review only',()=>{
  const a=expected(),b=expected();
  assert.deepEqual(a,b);assert.ok(Object.isFrozen(a));
  assert.equal(a.provisioning_request_digest,semanticHash(provision()));
  assert.notEqual(classificationSubjectDigest(a),classificationSubjectDigest(buildInitialOwnedClassificationSubject(provision({activation_review_id:id(99)}),root,custody)));
  const parsed=parseInitialOwnedClassificationReviewIntent(intent(a),b);
  assert.ok(Object.isFrozen(parsed.payload.requested_payload.payload));
  assert.equal(parsed.envelope.action,'RequestAction');
  assert.throws(()=>parseDefinitionReviewIntent(intent(a)));
});
test('A/v1 denies cross-tenant, non-root, independent class, malformed custody and mismatched subject',()=>{
  for(const [r,c] of [[{...root,tenant_id:id(99)},custody],[{...root,scope_kind:'BUSINESS'},custody],[{...root,site_id:id(99)},custody],[root,{...custody,membership_evidence_digest:'bad'}]]) {
    assert.throws(()=>buildInitialOwnedClassificationSubject(provision(),r,c));
  }
  assert.throws(()=>buildInitialOwnedClassificationSubject(provision({tenant_class:'INDEPENDENT'}),root,custody));
  for(const [field,value] of Object.entries({tenant_id:id(99),root_scope_id:id(99),portfolio_id:id(99),membership_id:id(99),portfolio_evidence_digest:'c'.repeat(64),membership_evidence_digest:'c'.repeat(64),provisioning_request_digest:'c'.repeat(64),tenant_class:'INDEPENDENT',approval_id:id(99)})) {
    assert.throws(()=>parseInitialOwnedClassificationReviewIntent(intent({...expected(),[field]:value}),expected()));
  }
  const wrong=intent(expected());wrong.envelope.tenant_id=id(99);
  assert.throws(()=>parseInitialOwnedClassificationReviewIntent(wrong,expected()));
  const nested=intent(expected());nested.payload.requested_payload.action_key='ProvisionTenant';nested.envelope.payload_hash=semanticHash(nested.payload);
  assert.throws(()=>parseInitialOwnedClassificationReviewIntent(nested,expected()));
  const scope=intent(expected());scope.envelope.business_id=id(99);
  assert.throws(()=>parseInitialOwnedClassificationReviewIntent(scope,expected()));
});
