import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceConsole,OP_FUNCTIONS} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

function fixture(){
  const calls=[];
  const deployed=new Set(Object.values(OP_FUNCTIONS).flat().map(name=>name.slice(4)));
  let verified=0;
  const sql=async (parts,filter)=>{
    assert.match(parts.join('?'),/pg_catalog\.has_function_privilege\(p\.oid,'EXECUTE'\)/);
    calls.push(filter);
    return [...deployed].filter(f=>!filter||filter.includes(f)).map(f=>({f}));
  };
  sql.begin=()=>assert.fail('unexpected transaction');
  const deps=createWorkspaceConsole(sql,async token=>{verified++;return token==='ok'?'subject':null},{visibility:'BUILT'});
  return {calls,deployed,deps,verified:()=>verified};
}

test('cold deployment probe checks every dependency without contaminating catalog or reusing identity',async()=>{
  const {calls,deployed,deps,verified}=fixture();
  deployed.delete('publish_credit_policy');
  assert.equal((await deps.builtFor('ok','publish_credit_policy')).size,0);
  assert.deepEqual(calls[0],['ui_b04_effect_basis','publish_credit_policy']);
  assert.deepEqual([...await deps.builtFor('ok','b04_request_period_approval')],['b04_request_period_approval']);
  assert.deepEqual(calls[1],['request_action','define_fiscal_period']);
  const catalog=await deps.built('ok');
  assert(catalog.has('status') && !catalog.has('publish_credit_policy'));
  assert(calls[2].includes('ui_workspace_status') && calls[2].includes('publish_credit_policy'));
  await assert.rejects(deps.builtFor('revoked','status'),/restricted_unauthenticated/);
  assert.equal(verified(),4);
  assert.equal(calls.length,3);
});

test('route checks only requested deployment on cold start and fails closed before dispatch',async()=>{
  for(const [op,name] of Object.entries({hierarchy:'ui_business_hierarchy',status:'ui_workspace_status',reviews:'ui_review_queue',my_requests:'ui_my_requests'})){
    const {calls,deployed,deps}=fixture();
    deployed.delete(name);
    const id='10000000-0000-4000-8000-000000000001';
    const handle=createWorkspaceConsoleRoute(deps);
    const r=await handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'ok',body:{tenant_id:id,scope_id:id}});
    assert.equal(r.status,403);
    assert.equal(r.body.reason,'NOT_RELEASED');
    assert.deepEqual(calls,[[name]]);
  }
});

test('direct probes after full catalog expiry reuse only bounded deployment facts',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000});
  const {calls,deployed,deps,verified}=fixture();
  await deps.built('ok');
  t.mock.timers.tick(30001);
  for(let i=0;i<2;i++)assert.deepEqual([...await deps.builtFor('ok','status')],['status']);
  await assert.rejects(deps.builtFor('revoked','status'),/restricted_unauthenticated/);
  assert.equal(calls.length,2);
  assert.equal(verified(),4);
  deployed.delete('ui_workspace_status');
  t.mock.timers.tick(30001);
  assert.equal((await deps.builtFor('ok','status')).size,0);
  assert.equal(calls.length,3);
});

test('fresh and reused probes match the full catalog for every operation and each missing dependency',async()=>{
  const warm=fixture();
  const all=await warm.deps.built('ok');
  for(const [op,spec] of Object.entries(CONSOLE_OPS)){
    const expected=spec.outcome==='SUPPORTED'?[op]:[];
    assert.equal(all.has(op),expected.length===1,op);
    assert.deepEqual([...await warm.deps.builtFor('ok',op)],expected,op);
    const cold=fixture();
    assert.deepEqual([...await cold.deps.builtFor('ok',op)],expected,op);
    assert.equal(cold.calls.length,expected.length,op);
    for(const fn of OP_FUNCTIONS[op]??[]){
      const missing=fixture();
      missing.deployed.delete(fn.slice(4));
      assert.equal((await missing.deps.builtFor('ok',op)).size,0,op+' '+fn);
      assert.equal((await missing.deps.built('ok')).has(op),false,op+' '+fn);
    }
  }
  assert.equal(warm.calls.length,1);
  assert.equal(warm.verified(),1+Object.keys(CONSOLE_OPS).length);
});

test('unknown keys cannot populate deployment caches or skip authentication',async()=>{
  const {deps,calls}=fixture();
  for(const key of ['constructor','__proto__','toString','not_registered']){
    assert.equal((await deps.builtFor('ok',key)).size,0);
    await assert.rejects(deps.builtFor('revoked',key),/restricted_unauthenticated/);
  }
  assert.equal(calls.length,0);
});
