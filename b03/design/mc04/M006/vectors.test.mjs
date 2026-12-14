import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {connect,world,census,first,boundary} from './world.mjs';
import {change,at} from './candidate.mjs';

const db = connect();
after(()=>db.end());
const apply = (w,q=w.request(),e=w.envelope(),who=w.session)=>db.begin(tx=>change(tx,who,q,e));
const read = (w,g,time,rev=null,who=w.session)=>db.begin(tx=>at(tx,who,w.business,g,time,rev));
async function count(w) {
  return (await db`SELECT count(*)::int AS n FROM fixture.changes WHERE tenant=${w.session.tenant}`)[0].n;
}
async function rejects(w,fn,code) {
  const before=await count(w);
  await assert.rejects(fn,{message:code});
  assert.equal(await count(w),before);
}

test('P03-ENG-03 | adjacent move preserves posted facts and versioned membership identity',async()=>{
  const w=await world(db), initial=await census(db);
  const a=await apply(w,w.request(),w.envelope(0,'restore-add'));
  const end=await apply(w,w.request(w.left,'END',boundary),w.envelope(1));
  const b=await apply(w,w.request(w.right,'ADD',boundary),w.envelope(2));
  const original=a.result.group_membership_id, current=b.result.group_membership_id;
  assert.deepEqual(Object.keys(a.result),['group_membership_id']);
  assert.equal(a.state,'RECORDED');
  assert.deepEqual(a.effect_refs,[]);
  assert.equal(original,end.result.group_membership_id);
  assert.notEqual(original,current);
  assert.equal(await read(w,w.left,'2090-01-01T00:00:00Z'),null);
  assert.equal(await read(w,w.left,first),original);
  assert.equal(await read(w,w.left,'2090-01-02T00:00:00.000001Z'),original);
  assert.equal(await read(w,w.left,boundary),null);
  assert.equal(await read(w,w.right,boundary),current);
  assert.equal(await read(w,w.left,boundary,1),original);
  assert.equal(await read(w,w.right,boundary,1),null);
  assert.equal(await count(w),3);
  assert.deepEqual(await census(db),initial);
});

test('overlap, duplicate ADD, orphan END and unreviewed partition fail closed',async()=>{
  const w=await world(db);
  await rejects(w,()=>apply(w,w.request(w.left,'END')),'NO_OPEN_INTERVAL');
  await rejects(w,()=>apply(w,w.request(w.noRule)),'RULE_HELD');
  await rejects(w,()=>apply(w,w.request(w.unknown)),'AUTHORITY_HELD');
  await apply(w);
  for(const g of [w.left,w.right]) {
    await rejects(w,()=>apply(w,w.request(g,'ADD',boundary),w.envelope(1)),'OVERLAP');
  }
  await rejects(w,()=>apply(w,w.request(w.right,'END',boundary),w.envelope(1)),'NO_OPEN_INTERVAL');
  await rejects(w,()=>apply(w,w.request(w.left,'END',first),w.envelope(1)),'EMPTY_INTERVAL');
  await apply(w,w.request(w.other),w.envelope(1));
  assert.ok(await read(w,w.other,first));
  assert.ok(await read(w,w.left,first));
});

test('future schedule cannot rewrite prior membership, business or books',async()=>{
  const w=await world(db);
  const a=await apply(w);
  await apply(w,w.request(w.left,'END',boundary),w.envelope(1));
  await rejects(w,()=>apply(w,w.request(w.right),w.envelope(2)),'OUT_OF_ORDER');
  await rejects(w,()=>apply(w,w.request(w.left,'END',boundary),w.envelope(2)),'NO_OPEN_INTERVAL');
  await rejects(w,()=>apply(w,w.request(w.right,'ADD','2000-01-01T00:00:00Z'),w.envelope(2)),'RETROSPECTIVE');
  for(const verb of ['UPDATE fixture.changes SET revision=revision','DELETE FROM fixture.changes','TRUNCATE fixture.changes']) {
    await assert.rejects(db.unsafe(verb),{code:'23514'});
  }
  assert.equal(await read(w,w.left,first),a.result.group_membership_id);
  assert.equal(await count(w),2);
});

test('exact wire and mandatory external expected version',async()=>{
  const w=await world(db);
  for(const bad of [{tenant_id:id()},{role:'owner'},{expected_version:0},{operation:'MOVE'},
    {group_id:null},{business_id:'x'},{effective_from:'2090-02-29T15:30:00Z'},
    {effective_from:'2090-01-01'},{effective_from:'2090-01-01T00:00:00.1234567Z'}]) {
    await rejects(w,()=>apply(w,{...w.request(),...bad}),'INVALID_WIRE');
  }
  for(const field of Object.keys(w.request())) {
    const q=w.request(); delete q[field];
    await rejects(w,()=>apply(w,q),'INVALID_WIRE');
  }
  for(const version of [null,-1,'0',1.5,Number.MAX_SAFE_INTEGER+1]) {
    await rejects(w,()=>apply(w,w.request(),w.envelope(version)),'INVALID_ENVELOPE');
  }
  await rejects(w,()=>apply(w,w.request(),w.envelope(5)),'VERSION_CONFLICT');
});

test('same occurrence and normalized payload replay, changed key or contents conflict',async()=>{
  const w=await world(db), e=w.envelope(), q=w.request();
  const a=await apply(w,q,e);
  await apply(w,w.request(w.left,'END',boundary),w.envelope(1));
  const normalized={...q,group_id:w.left.toUpperCase(),effective_from:'2090-01-01T06:00:00.000001+06:00'};
  assert.deepEqual(await apply(w,normalized,e),a);
  for(const [request,env] of [[w.request(w.right),e],[q,{...e,occurrence:id()}],[q,{...e,key:id()}],
    [q,{...e,expectedVersion:1}],[{...q,operation:'END'},e],[{...q,effective_from:boundary},e]]) {
    await rejects(w,()=>apply(w,request,env),'IDEMPOTENCY_CONFLICT');
  }
  assert.equal(await count(w),2);
});

test('foreign or missing references, wrong entity/scope, inactive business, denied read and replay',async()=>{
  const w=await world(db), x=await world(db), e=w.envelope();
  for (const who of [x.session,{...w.session,actor:id()},{...w.session,entity:id()},{...w.session,scope:id()}]) {
    await rejects(w,()=>apply(w,w.request(),e,who),'AUTHORITY_HELD');
    await rejects(w,()=>read(w,w.left,first,null,who),'AUTHORITY_HELD');
  }
  for (const q of [w.request(x.left),w.request(w.denied),w.request(id()),{...w.request(),business_id:x.business}]) {
    await rejects(w,()=>apply(w,q,e),'AUTHORITY_HELD');
  }
  await apply(w,w.request(),e);
  const deny=async()=>{
    await rejects(w,()=>apply(w,w.request(),e),'AUTHORITY_HELD');
    await rejects(w,()=>read(w,w.left,first),'AUTHORITY_HELD');
  };
  await db`UPDATE fixture.access SET ancestor_deny=true WHERE tenant=${w.session.tenant}`;
  await deny();
  await db`UPDATE fixture.access SET ancestor_deny=false, permitted=false WHERE tenant=${w.session.tenant}`;
  await deny();
  await db`UPDATE fixture.access SET permitted=true, valid_to=clock_timestamp() WHERE tenant=${w.session.tenant}`;
  await deny();
  await db`UPDATE fixture.access SET valid_to=null WHERE tenant=${w.session.tenant}`;
  await db`UPDATE fixture.business SET active=false WHERE tenant=${w.session.tenant}`;
  await deny();
});

// Hold a real row lock until PostgreSQL itself observes all contenders queued.
async function blocked(w,jobs,whileBlocked=async()=>{}) {
  let pending;
  await db.begin(async tx=>{
    const [{pid}]=await tx`SELECT pg_backend_pid() AS pid FROM fixture.business
      WHERE tenant=${w.session.tenant} AND id=${w.business} FOR UPDATE`;
    pending=Promise.allSettled(jobs.map(f=>f()));
    for(let i=0;i<200;i++) {
      const [{n}]=await tx`SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname=current_database() AND pid<>${pid} AND cardinality(pg_blocking_pids(pid))>0`;
      if (n===jobs.length) {
        await whileBlocked(tx);
        return;
      }
      await sleep(10);
    }
    assert.fail('no observed lock contention');
  });
  return pending;
}

for(const op of ['ADD','END']) {
  test('concurrent '+op+' has one winner, one stale version and no extra event',async()=>{
    const w=await world(db), end=op==='END';
    if(end) await apply(w);
    const run=()=>apply(w,w.request(w.left,op,boundary),w.envelope(end?1:0));
    const results=await blocked(w,[run,run]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.deepEqual(results.filter(r=>r.status==='rejected').map(r=>r.reason.message),['VERSION_CONFLICT']);
    assert.equal(await count(w),end?2:1);
  });
}

test('ADD racing END uses the same aggregate version across partitions',async()=>{
  const w=await world(db);
  await apply(w);
  const results=await blocked(w,[
    ()=>apply(w,w.request(w.left,'END',boundary),w.envelope(1)),
    ()=>apply(w,w.request(w.other,'ADD',boundary),w.envelope(1))]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.message,'VERSION_CONFLICT');
  assert.equal(await count(w),2);
});

test('concurrent identical retry returns the original result once',async()=>{
  const w=await world(db), e=w.envelope();
  const run=()=>apply(w,w.request(),e);
  const [a,b]=await blocked(w,[run,run]);
  assert.equal(a.status,'fulfilled');
  assert.deepEqual(b,a);
  assert.equal(await count(w),1);
});

test('recheck current authority after waiting for business owner lock',async()=>{
  const w=await world(db);
  const [r]=await blocked(w,[()=>apply(w)],async tx=>{
    await tx`UPDATE fixture.access SET permitted=false WHERE tenant=${w.session.tenant}`;
  });
  assert.equal(r.status,'rejected');
  assert.equal(r.reason.message,'AUTHORITY_HELD');
  assert.equal(await count(w),0);
});

test('rollback does not spend the occurrence or change the ledger',async()=>{
  const w=await world(db), e=w.envelope(), initial=await census(db);
  await rejects(w,()=>db.begin(async tx=>{
    await change(tx,w.session,w.request(),e);
    throw Error('ABORT_FIXTURE');
  }),'ABORT_FIXTURE');
  await apply(w,w.request(),e);
  assert.equal(await count(w),1);
  assert.deepEqual(await census(db),initial);
});
