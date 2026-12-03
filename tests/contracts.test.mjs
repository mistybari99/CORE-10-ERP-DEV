import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateEnvelope, decideAdmission, contractVersion, semanticHash } from '../src/contract.ts';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export function example() {
  return { contract_version:'core10.foundation.v1', command_id:id(1), tenant_id:id(2), actor_id:id(3),
    legal_entity_id:id(4), business_id:id(5), site_id:id(6), location_id:null, acting_for:null,
    capability_id:'fixture', action:'FixtureOnly', aggregate_id:id(7), expected_version:0,
    occurrence_id:id(8), idempotency_key:'example-1', payload:{}, payload_hash:createHash('sha256').update('{}').digest('hex'),
    occurred_at:'2026-12-03T00:00:00Z', submitted_at:'2026-12-03T00:01:00Z',
    policy_version:id(9), evidence_refs:[], channel:'online', correlation_id:id(10) };
}
test('exact versioned envelope and deterministic semantic payload hash', () => {
  const e=example();
  assert.equal(contractVersion,e.contract_version);
  assert.deepEqual(validateEnvelope(e),e);
  assert.equal(semanticHash({z:[1,2],a:3}),semanticHash({a:3,z:[1,2]}));
});
test('unknown version, malformed values and undeclared fields fail validation', () => {
  for(const change of [{contract_version:'future'},{tenant_id:null},{actor_id:'unknown'},{expected_version:-1},{expected_version:0.1},{idempotency_key:''},{occurred_at:'2026-02-31T00:00:00Z'},{payload_hash:'a'.repeat(64)},{evidence_refs:[0]},{admin:true},{channel:3}])
    assert.throws(()=>validateEnvelope({...example(),...change}));
});
test('current principal and scope are required, including every supplied dimension', () => {
  const e=example(), scope={tenant_id:e.tenant_id,legal_entity_id:e.legal_entity_id,business_id:e.business_id,site_id:e.site_id,location_id:e.location_id};
  const verified={actor_id:e.actor_id,scope};
  assert.equal(decideAdmission(e,null).code,'scope_denied');
  for(const key of Object.keys(scope))
    assert.equal(decideAdmission(e,{...verified,scope:{...scope,[key]:id(22)}}).code,'scope_denied',key);
  assert.equal(decideAdmission(e,{...verified,actor_id:id(23)}).code,'scope_denied');
  assert.equal(decideAdmission({...e,acting_for:id(22)},verified).code,'scope_denied');
  assert.deepEqual(decideAdmission(e,verified),{code:'writer_not_admitted',effect_refs:[]});
});
