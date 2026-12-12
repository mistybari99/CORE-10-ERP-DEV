import assert from 'node:assert/strict';
import test from 'node:test';
import { semanticHash } from '../src/contract.ts';
import { createApp } from '../src/server.ts';

// ENG-F01, S05C-0002..0005. Selected master/current/02_COMMAND_DESIGN_CANDIDATE.json
// ResolveScope request_schema hash 297fd6c01a6f155ea1c80d34324b05d90716aeba1b86cfbdaf6a46186232c6b4.
const id = n => '00000000-0000-4000-abcd-' + n.toString(16).padStart(12, '0');
const session = {
  actor_id: id(1), scope_id: id(2),
  scope: { tenant_id: id(3), legal_entity_id: null, business_id: null, site_id: null, location_id: null }
};
function request(payloadChanges = {}, envelopeChanges = {}) {
  const payload = {action_key:'ResolveScope', scope_id:id(2), ...payloadChanges};
  return {envelope: {
    command_id:id(5), tenant_id:id(3), action:'ResolveScope', contract_version:'0.3-audit-candidate',
    idempotency_key:'fixture-scope', scope_id:id(2), occurred_at:'2026-12-03T21:00:00Z',
    correlation_id:id(6), payload_hash:semanticHash(payload), channel:'WEB', ...envelopeChanges
  }, payload};
}

test('selected wire preserves exact decimal strings, scoped UUIDs and Unicode field paths', async () => {
  const { parseResolveScope } = await import('../src/resolve-scope.ts');
  const rich = request({
    amount:'999999999999999999999999999.00000001', currency:'BDT', record_refs:[id(7),id(8)],
    requested_field_paths:['বাংলা','😀'.repeat(300)], context_rule_ref:id(10)
  }, {
    origin_id:'fixture:1', occurrence_id:id(11), entity_id:id(4), aggregate_id:id(12),
    expected_version:0, policy_version_id:id(13), evidence_ids:[id(14)]
  });
  for (const r of [request(), rich, request({currency:'USD'}), request({scope_id:id(2).toUpperCase()}),
    request({}, {occurred_at:'2017-01-01t05:59:60.000000001+06:00'})])
    assert.deepEqual(parseResolveScope(r),r);
});

test('closed envelope/payload, protocol version, value bounds and hash fail closed', async () => {
  const { parseResolveScope } = await import('../src/resolve-scope.ts');
  for (const payload of [
    {unknown:true},{action_key:''},{action_key:'Read Workspace'},{action_key:'x'.repeat(161)},
    {scope_id:null},{scope_id:'wrong'},{amount:1,currency:'BDT'},{amount:'01',currency:'BDT'},
    {amount:'1e2',currency:'BDT'},{amount:'0.000000001',currency:'BDT'},
    {amount:'1'},{amount:'9'.repeat(37),currency:'BDT'},{currency:'bdt'},
    {record_refs:[id(1),id(1).toUpperCase()]},{record_refs:[null]},
    {record_refs:Array.from({length:1001},(_,i)=>id(i))}, {context_rule_ref:null},
    {requested_field_paths:['']},{requested_field_paths:['x','x']},{requested_field_paths:['😀'.repeat(301)]},
    {requested_field_paths:Array.from({length:501},(_,i)=>String(i))}
  ]) assert.throws(()=>parseResolveScope(request(payload)), /invalid_envelope/);
  for (const envelope of [
    {actor_id:id(1)}, {tenant_id:12},{contract_version:'0.4-semantic-audit-candidate'},
    {contract_version:'core10.foundation.v1'},{action:'SwitchContext'},{origin_id:''},
    {entity_id:null},{expected_version:-1},{policy_version_id:'x'},{channel:'web'},
    {evidence_ids:[id(1),id(1).toUpperCase()]},{evidence_ids:Array.from({length:1001},(_,i)=>id(i))},
    {payload_hash:'a'.repeat(64)}, {occurred_at:'2026-02-30T12:30:00Z'},
    {occurred_at:'2026-12-03T23:59:60Z'}
  ]) assert.throws(()=>parseResolveScope(request({},envelope)), /invalid_envelope/);
  const r = request();
  for(const k of Object.keys(r.envelope)) {
    const modified=structuredClone(r); delete modified.envelope[k];
    assert.throws(()=>parseResolveScope(modified), /invalid_envelope/);
  }
  assert.throws(()=>parseResolveScope({...r,actor:session.actor_id}), /invalid_envelope/);
  assert.throws(()=>parseResolveScope({...r.envelope,payload:r.payload}), /invalid_envelope/);
});

test('membership selection binds actor and exactly one current tenant root', async () => {
  const { parseResolveScope, matchesResolveScopeRoot } = await import('../src/resolve-scope.ts');
  const ordinary = parseResolveScope(request());
  assert(matchesResolveScopeRoot(ordinary,session));
  for (const changes of [{tenant_id:id(99)}, {entity_id:id(4)}, {business_id:id(99)}, {site_id:id(99)}, {location_id:id(99)}])
    assert.equal(matchesResolveScopeRoot(parseResolveScope(request({},changes)),session),false);
  for (const other of [null,{...session,actor_id:'unverified'}, {...session,scope_id:id(99)},
    {...session,scope:{...session.scope,legal_entity_id:id(4)}}])
    assert.equal(matchesResolveScopeRoot(ordinary,other),false);
  assert.throws(()=>parseResolveScope(request({scope_id:id(99)})), /scope_denied/);
});

async function serve(t, authenticate) {
  const app=createApp(authenticate);
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  return 'http://127.0.0.1:'+app.address().port+'/api/v1/commands/ResolveScope';
}

test('HTTP authenticates before parsing, keeps default shell locked and grants no effects', async t=>{
  const locked=await serve(t);
  let subject='existing-subject';
  let current=session;
  let unavailable=false;
  const lookups=[];
  const local=await serve(t,{
    verifySubject:async authorization=>authorization==='Bearer fixture' ? subject : null,
    resolveRootMembership:async (...args)=>{
      lookups.push(args);
      if (unavailable) throw new Error('private database unavailable');
      return current;
    }
  });
  const post=(url,body,headers={})=>fetch(url,{method:'POST',body,headers:{'Content-Type':'application/json',Authorization:'Bearer fixture',...headers}});
  async function denied(response) {
    assert.equal(response.status,403);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    assert.deepEqual(await response.json(),{code:'scope_denied',effect_refs:[]});
  }
  await denied(await post(locked,'{',{'x-actor-id':id(1),'x-role':'owner'}));
  for (const bad of ['{',JSON.stringify(request({role:'owner'})),JSON.stringify(request({}, {payload_hash:'0'.repeat(64)}))]) {
    const response=await post(local,bad);
    assert.equal(response.status,400);
    assert.deepEqual(await response.json(),{code:'invalid_envelope',effect_refs:[]});
  }
  assert.equal(lookups.length,0);
  const receiptIds = new Set();
  async function rejected(r, status='REJECTED') {
    const response=await post(local,JSON.stringify(r));
    assert.equal(response.status,status==='REJECTED' ? 403 : 503);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    const body=await response.json();
    assert.deepEqual(Object.keys(body),['envelope']);
    const {receipt_id,...fields}=body.envelope;
    assert.match(receipt_id,/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.notEqual(receipt_id,r.envelope.command_id);
    assert.notEqual(receipt_id,r.envelope.correlation_id);
    assert(!receiptIds.has(receipt_id));
    receiptIds.add(receipt_id);
    assert.deepEqual(fields,{
      status,
      error_code: status==='REJECTED' ? 'scope_denied' : 'unavailable',
      safe_next_action: status==='REJECTED' ? 'Select an authorized workspace.' : 'Retry the request.',
      effect_refs:[]
    });
  }
  for(const r of [request(), request({action_key:'UnregisteredAction'}), request({}, {tenant_id:id(99)})])
    await rejected(r);
  // UI-F1: the caller's own bearer travels with the lookup so a binding backend can bind it (040); the subject is still the verified one.
  assert.deepEqual(lookups,[['existing-subject',id(3),id(2),'Bearer fixture'],['existing-subject',id(3),id(2),'Bearer fixture'],['existing-subject',id(99),id(2),'Bearer fixture']]);
  current={...session,scope_id:id(99)};
  await rejected(request());
  current=null;
  await rejected(request());
  await rejected(request({scope_id:id(99)}));
  assert.equal(lookups.length,5);
  unavailable=true;
  await rejected(request(),'RETRYABLE_FAILURE');
  assert.equal(lookups.length,6);
  subject=null;
  await denied(await post(local,'{'));
  assert.equal(lookups.length,6);
});

test('existing backends can own a database connection', async t => {
  const authorizations = [];
  const url = await serve(t, {
    sql: {},
    verifySubject: async authorization => { authorizations.push(authorization); return null; },
    resolveRootMembership: async () => assert.fail('an unverified subject cannot reach the database'),
  });
  const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer fixture' } });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { code: 'scope_denied', effect_refs: [] });
  assert.deepEqual(authorizations, ['Bearer fixture']);
});
