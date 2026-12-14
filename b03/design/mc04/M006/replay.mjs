import assert from 'node:assert/strict';
import {connect,first,boundary} from './world.mjs';
import {change,at} from './candidate.mjs';

const db=connect(true);
try {
  const events=await db`SELECT c.*, b.legal_entity FROM fixture.changes c JOIN fixture.business b
    ON (b.tenant,b.id)=(c.tenant,c.business_id) WHERE c.tenant IN
    (SELECT tenant FROM fixture.changes WHERE request_key='restore-add') ORDER BY revision`;
  assert.equal(events.length,3);
  const [a,,b]=events;
  const who={tenant:a.tenant,actor:a.actor,entity:a.legal_entity,scope:a.scope_id};
  const q={business_id:a.business_id,group_id:a.group_id,effective_from:first,operation:'ADD'};
  const e={expectedVersion:0,key:a.request_key,occurrence:a.occurrence};
  await db.begin(async tx=>{
    await tx`SET TRANSACTION READ ONLY`;
    assert.equal(await at(tx,who,a.business_id,a.group_id,first),a.membership_id);
    assert.equal(await at(tx,who,a.business_id,a.group_id,boundary),null);
    assert.equal(await at(tx,who,a.business_id,b.group_id,boundary),b.membership_id);
  });
  const result=await db.begin(tx=>change(tx,who,q,e));
  assert.deepEqual(result,{state:'RECORDED',result:{group_membership_id:a.membership_id},effect_refs:[]});
  console.log('PASS recovered prior and current memberships and original effect-free result');
} finally {
  await db.end();
}
