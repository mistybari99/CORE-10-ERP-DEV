import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {semanticHash} from '../src/contract.ts';
import {parseApprovalThresholdParameters,parseApprovalParameterArtifact,parsePublishPolicy,parseAdoptWorkshopRelease,validQuorum} from '../src/approval-policy.ts';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const params={action_key:'initial_owned_empire_classification',threshold_amount:'0.00000000',currency:'BDT',
  reviewer_role_keys:['synthetic.independent.reviewer'],independent:true,expiry_minutes:15,qualification_age_minutes:9};
const hash=b=>createHash('sha256').update(b).digest('hex');
const wire=(action,payload)=>({envelope:{command_id:id(1),tenant_id:id(3),scope_id:id(2),action,
  contract_version:'0.3-audit-candidate',idempotency_key:'synthetic.policy',occurred_at:'2026-12-04T00:00:00Z',
  correlation_id:id(4),channel:'API',payload_hash:semanticHash(payload)},payload});
test('exact typed approval parameters and bytes; no default policy or invented authority',()=>{
  const original=structuredClone(params);const parsed=parseApprovalThresholdParameters(original);
  assert.deepEqual(parsed,params);assert.ok(Object.isFrozen(parsed.reviewer_role_keys));original.reviewer_role_keys[0]='changed';
  assert.deepEqual(parsed.reviewer_role_keys,params.reviewer_role_keys);
  const bytes=Buffer.from(JSON.stringify(params));assert.deepEqual(parseApprovalParameterArtifact(bytes,hash(bytes)),params);
  assert.throws(()=>parseApprovalParameterArtifact(Buffer.from(JSON.stringify({...params,independent:false})),hash(bytes)));
  const invalid=Buffer.from([0xff]);assert.throws(()=>parseApprovalParameterArtifact(invalid,hash(invalid)));
  for(const changes of [{threshold_amount:0},{threshold_amount:'00'},{threshold_amount:'1.123456789'},
    {threshold_amount:'1'.repeat(37)},{currency:'bdt'},{reviewer_role_keys:[]},{reviewer_role_keys:['a','a']},
    {independent:'true'},{expiry_minutes:0},{qualification_age_minutes:0},{qualification_age_minutes:-1},{qualification_age_minutes:Infinity},{qualification_age_minutes:52560001},{expiry_minutes:1.5},{expiry_minutes:Infinity},{authority:'OWNER'}]) {
    assert.throws(()=>parseApprovalThresholdParameters({...params,...changes}));
  }
});
test('PublishPolicy and AdoptWorkshopRelease exact selected input wire are distinct and immutable',()=>{
  const start='2026-12-04T01:00:00Z';const p={policy_kind:'APPROVAL',scope_id:id(2),definition_version:id(5),effective_from:start,proof_id:id(6)};
  const a={release_id:id(7),scope_id:id(2),effective_from:start,test_receipt_id:id(8)};
  assert.deepEqual(parsePublishPolicy(wire('PublishPolicy',p)).payload,p);
  assert.deepEqual(parseAdoptWorkshopRelease(wire('AdoptWorkshopRelease',a)).payload,a);
  for (const [action,parser,body] of [['PublishPolicy',parsePublishPolicy,p],['AdoptWorkshopRelease',parseAdoptWorkshopRelease,a]]) {
    for(const changes of [{scope_id:id(9)},{effective_from:'2026-02-30T00:00:00Z'},{approved:true},{reviewer_role:'admin'}])
      assert.throws(()=>parser(wire(action,{...body,...changes})));
    const missing=structuredClone(body);delete missing[Object.keys(body)[0]];assert.throws(()=>parser(wire(action,missing)));
    const corrupt=wire(action,body);corrupt.envelope.payload_hash='0'.repeat(64);assert.throws(()=>parser(corrupt));
    assert.throws(()=>parser(wire('ProvisionTenant',body)));
  }
  assert.throws(()=>parseAdoptWorkshopRelease(wire('AdoptWorkshopRelease',p)));
});
test('M041: required_reviewer_count is a whole number 1..20; absent only on versions proposed before M041',()=>{
  const p={action_key:'fixture.purchase',threshold_amount:'1',currency:'XTS',reviewer_role_keys:['fixture.review'],independent:true,expiry_minutes:5,qualification_age_minutes:5};
  assert.equal(parseApprovalThresholdParameters(p).required_reviewer_count,undefined);
  for(const n of [1,2,20])assert.equal(parseApprovalThresholdParameters({...p,required_reviewer_count:n}).required_reviewer_count,n);
  for(const bad of [0,21,-1,1.5,'2',null,Number.NaN])assert.throws(()=>parseApprovalThresholdParameters({...p,required_reviewer_count:bad}),/invalid_approval_parameters/);
  assert.equal(validQuorum(1)&&validQuorum(20)&&!validQuorum(0)&&!validQuorum(21),true);
});
