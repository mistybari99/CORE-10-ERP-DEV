import {readdirSync,readFileSync} from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionPlan, eligibleRows, sendAttempt, numericInput } from '../web/app-actions.js';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';
import registry from '../web/preview-registry.json' with { type:'json' };
const ws = { tenant_id:'company', scope_id:'root' };
const marker = { ...ws, synthetic:true, environment_kind:'DEMO', synthetic_scope:true, production_allowed:false,
  outbound_allowed:false, operational_activation:false };
const catalog = { ops:CONSOLE_OPS };
test('B14 only the exact closed-case refusal ends the attempt without a receipt',async()=>{
  const id='22222222-2222-4222-8222-222222222222';
  const input={dedup_case_id:id,decision:'SAME_OCCURRENCE',reason:'Synthetic duplicate'};
  const body={code:'refused_invalid',reason:'dedup_case_not_open'};
  for (const reply of [{status:403,body},{status:422,body:{...body,reason:'another'}},
      {status:422,body:{...body,code:'other'}},{status:422,body:{...body,dedup_case_id:'different'}},
      {status:422,body:{...body,scope_id:'other'}},{status:422,body:{...body,tenant_id:'other'}},
      {status:200,body:{status:'COMMITTED',receipt:{state:'RESOLVED',dedup_case_id:'different'}}},
      {status:422,body}]) {
    const terminal=reply.status===422 && reply.body===body, state={};
    let writes=0;
    const send=()=>sendAttempt(state,async()=>{writes++;return reply;},'resolve_duplicate',ws,input);
    await Promise.all([send(),send()]);
    assert.equal(writes,1);
    assert.equal(state.result,null);
    assert.equal(!!state.done,terminal);
    if (terminal) {
      assert.equal(state.closedCase,id);
      await send();
      assert.equal(writes,1);
      assert.equal(state.attempts.size,0);
    }
  }
});
test('S9a writes need a listed command and a complete synthetic marker for that exact workspace', () => {
  const op = 'pause_site', spec = registry.operations[op];
  for (const key of Object.keys(marker)) assert.equal(actionPlan(op,spec,catalog,{ ...marker,[key]:undefined },ws),null);
  assert.equal(actionPlan(op,spec,{ explore:catalog },marker,ws),null);
  assert.equal(actionPlan(op,{ ...spec,action:'Other' },catalog,marker,ws),null);
  const plan = actionPlan(op,spec,catalog,marker,ws);
  const a = { id:'a', parent_id:'one', kind:'SITE', state:'ACTIVE' };
  const data = { hierarchy:[a,{ ...a,id:'b' },{ ...a,parent_id:'two' },{ ...a,state:'CLOSED' }] };
  assert.deepEqual(eligibleRows(plan,data,{ business:'one',site:'a' }),[a]);
});
test('S9a double taps are ignored and uncertain outcomes reuse the original key', async () => {
  const calls = [], state = {};
  const post = async (op,body) => {
    calls.push(body);
    if (calls.length===1) throw Error('offline');
    return { status:200,body:{ status:'REPLAYED',receipt:{} } };
  };
  const run = () => sendAttempt(state,post,'create_site',ws,{ site_name:'Test' });
  await Promise.all([run(),run()]);
  assert.equal(calls.length,1);
  await run(); await run();
  assert.equal(calls.length,2);
  assert.equal(calls[0].idempotency_key,calls[1].idempotency_key);
  assert.equal(state.done,true);
});
test('S9a aliases share the same pending send and uncertain retry even with reordered input', async () => {
  const attempts = new Map(), keys = [];
  const post = async (_, body) => { keys.push(body.idempotency_key); throw Error('offline'); };
  const send = input => sendAttempt({},post,'create_site',ws,input,attempts);
  await Promise.all([send({ name:'A', code:'B' }),send({ code:'B', name:'A' })]);
  assert.equal(keys.length,1);
  await send({ name:'A', code:'B' });
  assert.equal(keys.length,2);
  assert.equal(keys[0],keys[1]);
});
test('S9a permission denial and unknown response cannot look like permission granted', async () => {
  for (const [allowed,expected] of [[false,'ap.denied'],[true,'ap.permitted'],[null,'ap.unknownDecision']]) {
    const state = {};
    await sendAttempt(state,async () => ({ status:200,body:{ status:'COMMITTED',receipt:{ allowed } } }),'check_scope',ws,{});
    assert.equal(state.result,expected);
  }
});
test('S9b capture binds the selected active form hash and excludes private and reference inputs', async () => {
  const { paperFields } = await import('../web/app-actions.js');
  const row = { kind:'FORM', id:'form-one', can_capture:true,in_force:true,form_hash:'hash',
    fields:[{ key:'qty', kind:'DECIMAL', sensitive:false },{ key:'hidden', kind:'TEXT', sensitive:true },
      { key:'ref', kind:'REFERENCE', sensitive:false },{ key:'other', kind:'TEXT' }] };
  const plan = actionPlan('capture_occurrence',registry.operations.capture_occurrence,catalog,marker,ws);
  assert.deepEqual(plan.context[2](row),{ form_version_id:row.id,form_hash:'hash' });
  assert.deepEqual(paperFields(row),[row.fields[0]]);
  assert.deepEqual(paperFields({ ...row,can_capture:false }),[]);
  assert.deepEqual(actionPlan('register_item',registry.operations.register_item,catalog,marker,ws).reads,['items']);
});

import { actionResult } from '../web/app-actions.js';
test('capture conflict and pending receipts never announce completion', () => {
  for (const status of ['COMMITTED','REPLAYED']) {
    for (const [state,result] of [['CAPTURED','ap.saved'],['CONFLICT','ap.conflict'],['HELD','ap.waiting']])
      assert.equal(actionResult('capture_occurrence',{status:200,body:{status,receipt:{state}}}),result);
  }
});

test('S9c approved terms come from the matching unused row, books require own approval', () => {
  for (const op of ['publish_budget','reserve_headroom','publish_credit_policy','b04_define_fiscal_period','b04_publish_chart_of_accounts']) {
    const spec = registry.operations[op];
    const plan = actionPlan(op,spec,catalog,marker,ws);
    const [read,,fill] = plan.context;
    const row = { kind:'APPROVAL', action_key:spec.action, used:false, mine:true, review_id:'review', state:'APPROVED',
      amount:'78901234567891234.12', currency:'BDT', revision:'4', entity_id:'entity', definition_id:'chart', effective_from:'2026-05-05' };
    const list = [row,...[{ used:true },{ review_id:null },{ action_key:'Other' },{ state:'PENDING' },
      ...(read === 'b04_books' ? [{ mine:false }] : [])].map(change => ({ ...row,...change }))];
    assert.deepEqual(eligibleRows(plan,{ [read]:list },{}),[row]);
    assert.deepEqual(Object.keys(fill(row)).sort(),spec.fields.filter(f => !f[2]).map(f => f[0]).sort());
    if (read === 'treasury') assert.ok(Object.values(fill(row)).includes(row.amount));
  }
  // What the server says was approved is not asked again: all of it, or none.
  const of = (op,row) => actionPlan(op,registry.operations[op],catalog,marker,ws).context[2](row);
  const budget = { review_id:'r', amount:'9', entity_id:'e', period_id:'p', purpose_key:'purchases' };
  assert.deepEqual(of('publish_budget',budget),{ entity_id:'e', period_id:'p', purpose_key:'purchases', review_id:'r', approved_amount:'9' });
  assert.deepEqual(of('publish_budget',{ ...budget,period_id:null }),{ review_id:'r', approved_amount:'9' });
  assert.deepEqual(of('reserve_headroom',{ amount:'9', budget_envelope_id:'b' }),{ budget_envelope_id:'b', amount:'9' });
  assert.equal(of('publish_credit_policy',{ review_id:'r', amount:'9', currency:'BDT', party_id:'c' }).party_id,'c');
  // The dates are part of what was approved: how long the money is kept aside, and from when to when a limit stands. No last day is an answer too.
  assert.deepEqual(of('reserve_headroom',{ amount:'9', budget_envelope_id:'b', expires_at:'2027-01-05T12:30:00Z' }),{ budget_envelope_id:'b', commitment_until:'2027-01-05T12:30:00Z', amount:'9' });
  const limit={ review_id:'r', amount:'9', currency:'BDT', party_id:'c', valid_from:'2027-01-01T04:00:00Z' }, told=of('publish_credit_policy',limit);
  assert.ok(told.valid_from===limit.valid_from && 'valid_to' in told && told.valid_to===undefined);
  assert.equal(of('publish_credit_policy',{ ...limit,valid_to:'2027-02-01T04:00:00Z' }).valid_to,'2027-02-01T04:00:00Z');
  assert.ok(!('valid_to' in of('publish_credit_policy',{ ...limit,valid_from:null })),'without the dates the form asks');
});

test('S9a numeric inputs accept both scripts without rounding amounts or changing retry identity', async () => {
  assert.equal(numericInput('int','১২3'),123);
  assert.equal(numericInput('int','-৪',true),-4);
  assert.equal(numericInput('decimal','-০.৫০০',true),'-0.500');
  const amount = '১২৩৪৫৬৭৮৯০১২৩৪৫৬৭৮৯০১২৩৪.০০০০০০০০০০০১';
  assert.equal(numericInput('decimal',amount),'123456789012345678901234.000000000001');
  const keys = [], state = {};
  for (const raw of ['১২.৩0','12.30']) {
    await sendAttempt(state,async (_,body) => {
      keys.push(body.idempotency_key);
      throw Error('offline');
    },'request_budget_approval',ws,{ approved_amount:numericInput('decimal',raw) });
  }
  assert.equal(keys.length,2);
  assert.equal(keys[0],keys[1]);
});

test('S9a rejects malformed or out-of-range numbers before sending, respecting signed paper facts', () => {
  for (const raw of ['৯০০৭১৯৯২৫৪৭৪০৯৯২','১.০','১e২','১,০০০','-২']) assert.equal(numericInput('int',raw),null);
  for (const raw of ['-১','১.','০১','১,২','২e৩','৩.০০০০০০০০০০০০১','9'.repeat(25)])
    assert.equal(numericInput('decimal',raw),null);
  assert.equal(numericInput('decimal','9'.repeat(40),true),'9'.repeat(40));
  assert.equal(numericInput('decimal','9'.repeat(41),true),null);
  assert.equal(numericInput('int','০'),0);
});

test('start now uses one server instant and key across transport failure and retry',async()=>{
  const attempts=new Map(), seen=[];
  const post=async(_,body)=>{seen.push(body);return null;};
  let calls=0;
  const run=()=>sendAttempt({},post,'grant_authority',{tenant_id:'demo',scope_id:'root'},
    {effect:'ALLOW'},attempts,()=>new Date(++calls*1000).toISOString());
  await run();
  await run();
  assert.equal(calls,1);
  assert.equal(seen[0].input.valid_from,'1970-01-01T00:00:01.000Z');
  assert.deepEqual(seen[1],seen[0]);
});

test('a start the server calls too late is sent once more with a new moment and a new key, and never twice as itself',async()=>{
  const committed={status:200,body:{status:'COMMITTED',receipt:{command_receipt_id:'r'}}}, late=reason=>({status:422,body:{code:'invalid',reason}});
  for (const [op,field,reason] of [['configure_location','effective_from','effective_time_not_live'],['grant_authority','valid_from','grant_interval_not_live']]) {
    const attempts=new Map(), seen=[], replies=[null,late(reason),committed,late(reason),late(reason),late(reason),committed]; let calls=0;
    const press=async()=>{ const state={}; await sendAttempt(state,async(_,body)=>{ seen.push(body); return replies.shift(); },op,{tenant_id:'demo',scope_id:'root'},{x:1},attempts,()=>new Date(++calls*1000).toISOString()); return !!state.done; };
    assert.equal(await press(),false);                      // the line dropped: the same key and moment go again
    assert.equal(await press(),true);
    assert.deepEqual(seen[1],seen[0]);
    assert.notEqual(seen[2].idempotency_key,seen[1].idempotency_key);
    assert.ok(seen[2].input[field]>seen[1].input[field]);
    assert.equal(await press(),false); assert.equal(seen.length,5);     // still late: the person is told, no endless sending
    assert.equal(await press(),true); assert.equal(new Set(seen.slice(2).map(x=>x.idempotency_key)).size,5);
  }
  // A time the person chose is not changed behind their back.
  const seen=[], attempts=new Map();
  await sendAttempt({},async(_,body)=>{ seen.push(body); return late('grant_interval_not_live'); },'grant_authority',{tenant_id:'demo',scope_id:'root'},{valid_from:'2026-01-01T00:00:00Z'},attempts);
  assert.equal(seen.length,1);
});

test('missing item or inactive barcode receipts retain the attempt for a verified replay',async()=>{
  const id='12345678-1234-1234-1234-123456789abc';
  for (const op of ['register_item','register_barcode']) {
    const state={}, keys=[];
    const post=async(_,body)=>{
      keys.push(body.idempotency_key);
      const receipt={command_receipt_id:id,barcode_id:id,state:'UNKNOWN'};
      if (keys.length===2) Object.assign(receipt,{item_id:id,state:'ACTIVE'});
      return {status:200,body:{status:keys.length===1?'COMMITTED':'REPLAYED',receipt}};
    };
    await sendAttempt(state,post,op,ws,{});
    assert.equal(state.result,null);
    assert.ok(!state.done);
    await sendAttempt(state,post,op,ws,{});
    assert.equal(state.done,true);
    assert.equal(keys[0],keys[1]);
  }
});

// 038 api._live_instant: the server takes no other moment than now. Whatever form it is, the app writes that moment itself.
test('no form asks for a time that the server would only refuse',async()=>{
  const {LIVE_NOW}=await import('../web/app-actions.js'),{SCREENS}=await import('../web/workspace.js');
  const bodies={};
  for (const file of readdirSync(new URL('../migrations/',import.meta.url)).sort()) {
    const sql=readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8');
    for (const m of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION api\.(\w+)\(.*?AS \$(\w*)\$(.*?)\$\2\$/gs)) bodies[m[1]]=m[3];
  }
  const live=(name,seen=[])=>!!bodies[name] && !seen.includes(name) && (/_live_instant\(p_|_live_instant\(eff/.test(bodies[name]) ||
    [...bodies[name].matchAll(/api\.(_site_event|_create_native_site)\(/g)].some(m=>live(m[1],[...seen,name])));
  const starts=new Map(),walk=x=>{ if (!x || typeof x!=='object') return;
    if (typeof x.op==='string' && Array.isArray(x.fields)) { const f=x.fields.find(f=>f?.type==='start'); if (f) starts.set(x.op,f.name); }
    for (const v of Object.values(x)) walk(v); };
  walk(SCREENS);
  const want=Object.fromEntries([...starts].filter(([op])=>live(op)));
  assert.ok(Object.keys(want).length>=8,JSON.stringify(want));
  assert.deepEqual(Object.fromEntries(Object.entries(LIVE_NOW).sort()),Object.fromEntries(Object.entries(want).sort()));
});
