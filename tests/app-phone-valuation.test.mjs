// Isolated negative contract tests. Only app-phone-home uses the real socket server.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID as id} from 'node:crypto';
import {valuationTarget,valuationFacts,checkedValuation,sendAttempt} from '../web/app-actions.js';

const now='2026-12-20T05:00:00Z', from='2026-12-01T00:00:00Z', end='2027-01-31T00:00:00Z';
const rights=['RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition'];
const intent='OpenEvidenceIntent';
function setup(count=1) {
  const tenant_id=id(),scope_id=id(),business_id=id(),principal_id=id(),membership_id=id();
  const ws={scope_kind:'TENANT',tenant_id,scope_id};
  const person={scope_id,principal_id,membership_id,ended_at:null,valid_from:from,valid_to:null};
  const member={...person,kind:'MEMBER',id:membership_id,part:'CLERK',state:'ACTIVE'};
  const grant=action_key=>({...person,id:id(),kind:'GRANT',action_key,effect:'ALLOW',parent_grant_id:null,state:'CURRENT'});
  const open=grant(intent);
  const staff=[member,open,...[intent,...rights].map(action_key=>({kind:'ACTION',action_key,state:'SUPPORTED'})),...rights.slice(0,count).map(grant)];
  const authority=[{action_key:'GrantAuthority',fact:'ROOT_ALLOW_FACT',allowed:true,valid_to:null}];
  const missing=rights.slice(count);
  const give={to:'CLERK',to_id:principal_id,rights:missing.map(action_key=>({place_kind:'TENANT',place_id:scope_id,action_key}))};
  const step={key:'price_rule',state:'YOURS',task:'GIVE_RIGHT',op:'grant_authority',then:'record_release_evidence',give};
  const home={business_id,as_of:now,steps:[step]};
  const target=valuationTarget(ws,business_id,home);
  const body={tenant_id,scope_id,input:{action_key:missing[0],subject_id:principal_id,effect:'ALLOW',delegable:false,valid_to:end}};
  const calls=[];
  let reads=0;
  const io={
    active:()=>true,attempts:new Map(),
    reload:async()=>{reads++; return {ws,home,facts:valuationFacts(target,staff,authority,home.as_of)};},
    send:async request=>{
      calls.push(request);
      const {valid_from,valid_to,delegable}=request.input;
      const g={...grant(request.input.action_key),valid_from,valid_to,delegable};
      staff.push(g);
      give.rights=missing.filter(k=>!staff.some(x=>x.kind==='GRANT' && x.action_key===k)).map(action_key=>({place_kind:'TENANT',place_id:scope_id,action_key}));
      if (!give.rights.length) Object.assign(step,{state:'WAITING',task:'PROOF',op:step.then,give:undefined,waits_on:['CLERK']});
      return {status:200,body:{status:'COMMITTED',receipt:{state:'COMMITTED',grant_id:g.id,command_id:id()}}};
    }
  };
  return {ws,target,body,grant,io,step,give,person,open,staff,member,home,authority,calls,reads:()=>reads,
    confirm:()=>checkedValuation(target,membership_id,body,io)};
}

for (const count of [0,1,3]) test('Only one outstanding right can be confirmed with '+count+' already held',async()=>{
  const f=setup(count);
  if (count===3) return assert.equal(f.target,null);
  assert.deepEqual(f.target.missing,rights.slice(count));
  assert.equal((await f.confirm()).status,200);
  assert.equal(f.reads(),2);
  assert.equal(await f.confirm(),null);
  assert.deepEqual(f.calls.map(x=>x.input.action_key),[rights[count]]);
});

for (const [caseName,change] of Object.entries({
  absent:f=>f.staff.shift(),role:f=>f.member.part='APPROVER',recipient:f=>f.give.to_id=id(),
  noRecipient:f=>delete f.give.to_id,wrongRole:f=>f.give.to='REGISTRAR',
  stale:f=>f.open.membership_id=id(),inactive:f=>f.member.state='ENDED',expired:f=>f.member.valid_to=now,
  changedMembership:f=>{const newer=id();for(const x of f.staff) if(x.membership_id)x.membership_id=newer;f.member.id=newer;},
  missingIntent:f=>f.staff.splice(1,1),deniedIntent:f=>f.open.effect='DENY',futureIntent:f=>f.open.valid_from=end,
  ambiguous:f=>f.staff.push({...f.member}),denied:f=>f.staff.push({...f.grant(rights[1]),effect:'DENY'}),
  revoked:f=>f.authority[0].allowed=false,notRoot:f=>f.authority[0].fact='SCOPED_ALLOW_FACT',
  missingAuthority:f=>f.authority.pop(),wrongAuthority:f=>f.authority[0].action_key='RevokeAuthority',
  unavailable:f=>f.io.reload=async()=>null,truncated:f=>f.staff.push(...Array(500).fill(f.member)),
  wrongOperation:f=>f.step.op='grant_authority_below_root',successor:f=>f.step.then='register_capability',
  business:f=>f.home.business_id=id(),workspace:f=>f.ws.tenant_id=id(),owner:f=>f.step.state='WAITING',
  scope:f=>f.give.rights[0].place_id=id(),wrongPlace:f=>f.open.scope_id=id(),
  changedStep:f=>f.step.key='sale',reordered:f=>f.give.rights.reverse(),otherPurpose:f=>f.step.task='PROOF',
  extra:f=>f.give.rights.push(f.give.rights[0]),duplicateStep:f=>f.home.steps.push(f.step),
  newlyHeld:f=>f.staff.push(f.grant(rights[1])),input:f=>f.body.input.action_key=rights[2],
  wrongInput:f=>f.body.input.subject_id=id(),tenant:f=>f.body.tenant_id=id(),delegate:f=>f.body.input.delegable=true,
  interrupted:f=>f.io.active=()=>!f.reads()
})) test('No send on '+caseName,async()=>{
  const f=setup(); change(f);
  assert.equal(await f.confirm(),null); assert.deepEqual(f.calls,[]);
});

for (const mode of ['lost','mismatched receipt','no readback','interrupted after send']) test(mode+' cannot report success or replay',async()=>{
  const f=setup(),{send,reload}=f.io;
  f.io.active=()=>mode!=='interrupted after send' || f.calls.length===0;
  f.io.reload=()=>mode==='no readback' && f.calls.length ? null : reload();
  f.io.send=async body=>{
    const result=await send(body);
    if (mode==='lost') throw Error('response lost');
    if (mode==='mismatched receipt') result.body.receipt.grant_id=id();
    return result;
  };
  assert.equal(await f.confirm(),null);
  if (mode==='lost') assert.equal(f.reads(),2);
  assert.equal(await f.confirm(),null);
  assert.equal(f.calls.length,1);
});
test('Concurrent taps share a single command and reread',async()=>{
  const f=setup(),state={};
  const submit=()=>sendAttempt(state,()=>f.confirm(),'grant_authority',f.ws,f.body.input);
  await Promise.all([submit(),submit()]); assert.equal(f.calls.length,1); assert.equal(f.reads(),2);
});

test('Preflight does not start a clock. Explicit stale-start refusal requires another confirmation',async()=>{
  const f=setup(),send=f.io.send;
  f.authority[0].allowed=false;
  assert.equal(await f.confirm(),null);
  assert.equal(f.io.attempts.size,0);
  f.authority[0].allowed=true;
  const failed=[];
  f.io.send=async request=>{
    failed.push(request);
    return {status:422,body:{reason:'grant_interval_not_live'}};
  };
  assert.equal(await f.confirm(),null);
  assert.equal(failed.length,1);
  assert.equal(f.io.attempts.size,0);
  f.home.as_of='2026-12-20T05:00:10.000Z';
  f.io.send=send;
  assert.equal((await f.confirm()).status,200);
  assert.equal(f.calls[0].input.valid_from,f.home.as_of);
  assert.notEqual(failed[0].idempotency_key,f.calls[0].idempotency_key);
});
test('No automatic replay after transport failure. Reconfirmation after fresh reads retains exact uncertain request',async()=>{
  const f=setup(), requests=[];
  f.io.send=async request=>{requests.push(request);throw Error('lost');};
  assert.equal(await f.confirm(),null);
  assert.equal(requests.length,1);
  f.home.as_of='2026-12-20T05:00:10.000Z';
  assert.equal(await f.confirm(),null);
  assert.equal(f.reads(),4);
  assert.deepEqual(requests[0],requests[1]);
});

for (const wrong of [{state:'DONE'},{task:'REQUEST'},{op:'register_capability'},{waits_on:['REGISTRAR']}]) {
  test('The final readback cannot substitute '+Object.keys(wrong)[0]+' for the clerk proof step',async()=>{
    const f=setup(2),send=f.io.send;
    f.io.send=async body=>{const result=await send(body); Object.assign(f.step,wrong); return result;};
    assert.equal(await f.confirm(),null);
    assert.equal(f.calls.length,1);
  });
}

// Change only the readback, keeping the receipt and every other grant intact.
for (const [term,value] of [
  ['valid_from','2026-12-20T04:59:59Z'],
  ['valid_to','2027-01-30T00:00:00Z'],
  ['delegable',true],
  ['valid_to',null],
  ['delegable',null],
  ['valid_to','2027-01-31T00:00:00.000001Z']
]) test('Unverified terms stop without replay when '+term+' becomes '+value,async()=>{
  const f=setup(),send=f.io.send;
  f.io.send=async request=>{
    const result=await send(request);
    const row=f.staff.find(x=>x.id===result.body.receipt.grant_id);
    row[term]=value;
    return result;
  };
  assert.equal(await f.confirm(),null);
  assert.equal(f.reads(),2);
  assert.equal(f.calls.length,1);
  assert.equal(await f.confirm(),null);
  assert.equal(f.calls.length,1);
});

test('Matching instants with different offsets verify and supply the refreshed expiry',async()=>{
  const f=setup(),send=f.io.send;
  f.io.send=async request=>{
    const result=await send(request);
    const row=f.staff.find(x=>x.id===result.body.receipt.grant_id);
    row.valid_from='2026-12-20T11:00:00.000000+06:00';
    row.valid_to='2027-01-31T06:00:00+06:00';
    return result;
  };
  const reply=await f.confirm();
  assert.equal(reply.status,200);
  assert.equal(reply.verifiedUntil,'2027-01-31T06:00:00+06:00');
  assert.equal(f.calls.length,1);
});

test('Explicit reconfirmation verifies the retained start, not the new preflight time',async()=>{
  const f=setup(),send=f.io.send;
  let lost;
  f.io.send=async request=>{lost=request;throw Error('lost');};
  assert.equal(await f.confirm(),null);
  f.home.as_of='2026-12-20T05:00:10.000Z';
  f.io.send=send;
  assert.equal((await f.confirm()).status,200);
  assert.deepEqual(f.calls,[lost]);
});
