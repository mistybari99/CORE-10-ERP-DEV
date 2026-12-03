import assert from 'node:assert/strict';
import test from 'node:test';
import { semanticHash } from '../src/contract.ts';
import { parseProvisionTenant, provisionTenantVersion } from '../src/provision-tenant.ts';

// /commands/99 request_schema a31375ed248fdc151f776f665cccd4bb7e61f7c5dd44e953e47328b7093c5c42
// /platform_bootstrap_envelope 951abe2096ecb83adb585afa5212806ffd1150c229e6db11977f300f65b51848
const id = n => '00000000-0000-4000-a000-' + n.toString(16).padStart(12, '0');
const fullHash = '31865d1222f7abdc0c3f0ffb3a191c9ab1da327394020390e103c905dbf12a62';
const reviewHash = '09df9869d2e35bf7953e38569bdc76c47fbda813d79ac288381f6587d1b552be';
function request(changes = {}, envelopeChanges = {}) {
  const payload = {
    tenant_name:'Synthetic বাংলা 🚀', owner_principal_id:id(1), plan_version_id:id(2),
    setup_key:'fixture.owner:/01', tenant_class:'OWNED_EMPIRE', activation_review_id:id(3), ...changes
  };
  return {envelope:{
    command_id:id(4), action:'ProvisionTenant', contract_version:'0.3-audit-candidate',
    idempotency_key:'fixture.attempt-1', occurred_at:'2026-12-03T12:00:00Z', correlation_id:id(5),
    payload_hash:semanticHash(payload), channel:'API', ...envelopeChanges
  }, payload};
}
const invalid = value => assert.throws(() => parseProvisionTenant(value), {name:'TypeError', message:'invalid_envelope'});

test('platform bootstrap separates native version, canonical payload hash and review basis', () => {
  const wire = request();
  assert.equal(provisionTenantVersion,'0.4-semantic-audit-candidate');
  assert.equal(wire.envelope.payload_hash,fullHash);
  const result = parseProvisionTenant(wire);
  assert.deepEqual(result.envelope,wire.envelope);
  assert.deepEqual(result.payload,wire.payload);
  assert.equal(result.reviewRequestDigest,reviewHash);
  assert.deepEqual(Object.keys(result).sort(),['envelope','payload','reviewRequestDigest']);
  const retry = request({activation_review_id:id(9)}, {command_id:id(10),idempotency_key:'retry',channel:'PWA'});
  assert.equal(parseProvisionTenant(retry).reviewRequestDigest,reviewHash);
  assert.notEqual(retry.envelope.payload_hash,fullHash);
  invalid({...retry,envelope:{...retry.envelope,payload_hash:fullHash}});
  const reversed = Object.fromEntries(Object.entries(wire.payload).reverse());
  assert.equal(parseProvisionTenant({...wire,payload:reversed}).reviewRequestDigest,reviewHash);
  for (const changed of [
    {tenant_name:'Another'}, {owner_principal_id:id(6)}, {plan_version_id:id(7)},
    {setup_key:'CaseSensitive'}, {tenant_class:'INDEPENDENT'}
  ]) assert.notEqual(parseProvisionTenant(request(changed)).reviewRequestDigest,reviewHash);
});

test('canonical hashes preserve submitted strings and cover the exact review field set', () => {
  const original=request();
  // Typed identity lookup may normalize UUID spelling later. The existing
  // canonical JSON algorithm does not rewrite case, spaces or Unicode.
  const upper=request({owner_principal_id:id(1).toUpperCase()});
  const spaced=request({tenant_name:' '+original.payload.tenant_name+' '});
  const caseKey=request({setup_key:original.payload.setup_key.toUpperCase()});
  for(const wire of [upper,spaced,caseKey]) {
    const result=parseProvisionTenant(wire);
    assert.deepEqual(result.payload,wire.payload);
    assert.notEqual(result.envelope.payload_hash,fullHash);
    assert.notEqual(result.reviewRequestDigest,reviewHash);
  }
  const reviewCase=request({activation_review_id:id(3).toUpperCase()});
  assert.notEqual(parseProvisionTenant(reviewCase).envelope.payload_hash,fullHash);
  assert.equal(parseProvisionTenant(reviewCase).reviewRequestDigest,reviewHash);
});

test('accepts each selected channel, bounded Unicode name and optional origin and evidence', () => {
  for (const channel of ['WEB','PWA','POS','PAPER','API','DEVICE','SYSTEM']) {
    const wire=request({tenant_name:'🚀'.repeat(4000),setup_key:'a'.repeat(160),tenant_class:'INDEPENDENT'},
      {channel,origin_id:'origin-001',occurred_at:'2017-01-01T00:59:60+01:00',
        evidence_ids:Array.from({length:1000},(_,i)=>id(i))});
    const out=parseProvisionTenant(wire);
    assert.equal(out.payload.tenant_name,wire.payload.tenant_name);
    assert.deepEqual(out.envelope.evidence_ids,wire.envelope.evidence_ids);
  }
});

test('closed pre-tenant envelope rejects scope, identity, consent and grant assertions', () => {
  const wire=request();
  for (const field of Object.keys(wire.envelope)) {
    const w=request(); delete w.envelope[field]; invalid(w);
  }
  for (const field of Object.keys(wire.payload)) {
    const w=request(); delete w.payload[field]; w.envelope.payload_hash=semanticHash(w.payload); invalid(w);
  }
  for (const field of ['tenant_id','scope_id','actor_id','acting_for','entity_id','expected_version','policy_version_id',
    'occurrence_id','authenticated','owner_consent','authority_grant_id','platform_root','reviewer_principal_id'])
    invalid(request({},{[field]:id(12)}));
  for (const field of ['tenant_id','scope_id','owner_consent','owner_approved','claim','owner_email','reviewer_id',
    'activation_review_digest','entitlement_ids','tenant_class_source','policy_version_id','issuer'])
    invalid(request({[field]:id(12)}));
  invalid({...wire,authority:{}});
  invalid(wire.envelope);
  invalid({payload:wire.payload});
  invalid({envelope:wire.envelope});
});

test('rejects wrong formats, contradictory hash, unknown version and invalid dates', () => {
  for (const changes of [
    {tenant_name:''}, {tenant_name:0}, {tenant_name:'🚀'.repeat(4001)}, {owner_principal_id:'owner'},
    {plan_version_id:null}, {setup_key:' '}, {setup_key:'a'.repeat(161)}, {tenant_class:'owned'},
    {activation_review_id:'not-a-review'}
  ]) invalid(request(changes));
  for (const changes of [
    {command_id:'bad'}, {correlation_id:null}, {action:'SwitchContext'},
    {contract_version:'0.4-semantic-audit-candidate'}, {contract_version:'core10.foundation.v1'},
    {payload_hash:'a'.repeat(64)}, {payload_hash:fullHash.toUpperCase()}, {idempotency_key:'x y'},
    {origin_id:''}, {evidence_ids:[id(1),id(1).toUpperCase()]}, {evidence_ids:[3]},
    {evidence_ids:Array.from({length:1001},(_,i)=>id(i))}, {channel:'CLI'},
    {occurred_at:'2026-02-30T12:00:00Z'}, {occurred_at:'2026-12-03T23:59:60Z'}
  ]) invalid(request({},changes));
});

test('checked input cannot change while an authoritative caller looks up its review', () => {
  const wire=request({},{evidence_ids:[id(1)]});
  const result=parseProvisionTenant(wire);
  wire.payload.tenant_name='Different';
  wire.envelope.evidence_ids.push(id(8));
  assert.throws(() => {result.payload.setup_key='mutated';},TypeError);
  assert.throws(() => result.envelope.evidence_ids.push(id(9)),TypeError);
  assert.equal(result.payload.tenant_name,'Synthetic বাংলা 🚀');
  assert.deepEqual(result.envelope.evidence_ids,[id(1)]);
  assert.equal(result.reviewRequestDigest,reviewHash);
});
