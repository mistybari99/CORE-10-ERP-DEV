// Reuses the ordinary signed-in GoTrue subject and registered scoped member.
// Call inside the existing disposable provider fixture before sign-out.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {semanticHash} from '../src/contract.ts';

export async function verifyResolveAuthority({tx,backend,app,authorization,subject,actor,membership,tenant,scope}){
  const base='http://127.0.0.1:'+app.address().port;
  const grant=randomUUID();
  function request(action='SwitchContext',extra={}){
    const payload={scope_id:scope,action_key:action,...extra};
    return {envelope:{command_id:randomUUID(),tenant_id:tenant,action:'ResolveScope',contract_version:'0.3-audit-candidate',
      idempotency_key:'local-'+randomUUID(),scope_id:scope,occurred_at:new Date().toISOString(),correlation_id:randomUUID(),
      payload_hash:semanticHash(payload),channel:'WEB'},payload};
  }
  async function post(body,auth=authorization){
    const reply=await fetch(base+'/api/v1/commands/ResolveScope',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify(body)});
    assert.equal(reply.status,403);assert.equal(reply.headers.get('Cache-Control'),'no-store');
    return reply.json();
  }
  const before=(await tx`SELECT count(*)::text n FROM iam.scope_decision`)[0].n;
  const q=request();
  const generic=await post(q);
  assert.equal(generic.envelope.safe_next_action,'Select an authorized workspace.');
  await tx`INSERT INTO iam.authority_grant(id,tenant_id,version,created_at,updated_at,membership_id,action_key,
      scope_id,valid_from,valid_to,effect)
    VALUES(${randomUUID()},${tenant},4,now(),now(),${membership},'SwitchContext',${scope},now()-interval '2 hours',now()+interval '1 hour','ALLOW'),
          (${grant},${tenant},5,now(),now(),${membership},'SwitchContext',${scope},now()-interval '1 hour',now()+interval '1 hour','DENY')`;
  const basis=await backend.resolveDirectDenial(authorization,subject,actor,q);
  assert.ok(basis);assert.equal(basis.allowed,false);assert.equal(basis.source.grant.id,grant);
  assert.equal(basis.source.grant.version,'5');assert.equal(basis.projection_digest,semanticHash(basis.source));
  const result=await post(q);
  assert.equal(result.envelope.status,'REJECTED');assert.equal(result.envelope.error_code,'scope_denied');
  assert.equal(result.envelope.safe_next_action,'Choose another action in this workspace.');
  assert.deepEqual(result.envelope.effect_refs,[]);
  for(const hidden of [actor,membership,grant,tenant,scope,basis.projection_digest])assert.ok(!JSON.stringify(result).includes(hidden));
  assert.deepEqual(Object.keys(result),['envelope']);
  for(const alternate of [request('UnregisteredAction'),request('SwitchContext',{requested_field_paths:['private']}),
                         request('SwitchContext',{record_refs:[randomUUID()]})]){
    assert.equal((await post(alternate)).envelope.safe_next_action,generic.envelope.safe_next_action);
  }
  assert.deepEqual(await post(q,'Bearer invalid-test'),{code:'scope_denied',effect_refs:[]});
  const [changed]=await tx`UPDATE iam.authority_grant SET version=version+1 WHERE id=${grant} RETURNING version`;
  const revised=await backend.resolveDirectDenial(authorization,subject,actor,q);
  assert.equal(revised.source.grant.version,String(changed.version));assert.notEqual(revised.projection_digest,basis.projection_digest);
  await tx`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${grant}`;
  assert.equal(await backend.resolveDirectDenial(authorization,subject,actor,q),null);
  assert.equal((await post(q)).envelope.safe_next_action,generic.envelope.safe_next_action);
  assert.equal((await tx`SELECT count(*)::text n FROM iam.scope_decision`)[0].n,before);
}
