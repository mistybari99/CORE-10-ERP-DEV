// Test lane (CLAUDE-DUET-mst, Center M-549; review N-095 SHOULD on merged PR #128, H-18.1 / Owner E-113).
// The preview (BUILT) catalog also sends `explore`: every op that is NOT live here and every screen with all its ops, for showing only.
// These checks pin what #128 promised and no test held until now (git grep 'explore' in route tests found none):
//   EX-01 explore is sent only for BUILT; ALL (local default) and RELEASED_ONLY never carry it.
//   EX-02 explore.ops is exactly the set of ops that are not live, each with the server's own metadata; live and explore never overlap.
//   EX-03 an op shown only through explore is refused 403 held NOT_RELEASED before the adapter; nothing reaches read() or command().
//   EX-04 BUILT with no built() probe, or a probe that throws, fails closed (503) and sends no explore.
//   EX-05 the client (web/workspace.js exploreOf) ignores a malformed explore and any explore outside BUILT.
// New test file only; no source, migration, workflow or gate change. Uses injected fakes like tests/ui-workspace-route.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceConsoleRoute,CONSOLE_OPS,CONSOLE_SCREENS} from '../src/workspace-console-route.ts';
import {exploreOf,shownScreens,SCREENS} from '../web/workspace.js';

const T='12345678-1234-4012-8123-123456789001',S='12345678-1234-4012-8123-123456789002',U='12345678-1234-4012-8123-123456789003';
const AUTH='Bearer synthetic';
const meta=s=>({kind:s.kind,outcome:s.outcome,action:s.action??null,reason:s.reason??null});
const SUPPORTED=Object.entries(CONSOLE_OPS).filter(([,s])=>s.outcome==='SUPPORTED').map(([k])=>k);
const READS=SUPPORTED.filter(k=>CONSOLE_OPS[k].kind==='read');
const COMMANDS=SUPPORTED.filter(k=>CONSOLE_OPS[k].kind==='command');

function routeWith(over={}){
  const calls=[];
  const deps={
    read:async(op,...a)=>{calls.push(['read',op,...a]);return {rows:[]};},
    command:async(op,...a)=>{calls.push(['command',op,...a]);return {receipt_id:U,replayed:false};},
    ...over,
  };
  return {calls,route:createWorkspaceConsoleRoute(deps)};
}
const catalogOf=async route=>route({method:'POST',path:'/api/v1/workspace/catalog',authorization:AUTH,body:{tenant_id:T,scope_id:S}});
const post=(route,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:AUTH,body});
// A deployment that has half of the supported reads and half of the supported commands (deterministic: every other one).
const deployed=new Set([...READS.filter((_,i)=>i%2===0),...COMMANDS.filter((_,i)=>i%2===0)]);

test('EX-01 explore is sent only in BUILT; ALL and RELEASED_ONLY catalogs never carry it',async()=>{
  for(const [label,over] of [['default',{}],['ALL',{visibility:'ALL'}],
    ['RELEASED_ONLY',{visibility:'RELEASED_ONLY',released:async()=>new Set(SUPPORTED)}]]){
    const {route,calls}=routeWith(over);
    const r=await catalogOf(route);
    assert.equal(r.status,200,label);
    assert.ok(!Object.hasOwn(r.body,'explore'),label+': no explore');
    assert.equal(calls.length,0,label);
  }
  const {route,calls}=routeWith({visibility:'BUILT',built:async()=>deployed});
  const r=await catalogOf(route);
  assert.equal(r.status,200);assert.equal(r.body.visibility,'BUILT');
  assert.ok(Object.hasOwn(r.body,'explore'),'BUILT carries explore');
  assert.equal(calls.length,0,'the catalog runs nothing for the caller');
});

test('EX-02 BUILT: explore.ops is exactly the ops that are not live, with the server metadata; explore.screens is every screen',async()=>{
  const {route}=routeWith({visibility:'BUILT',built:async()=>deployed});
  const {body}=await catalogOf(route);
  const live=Object.keys(body.ops),shown=Object.keys(body.explore.ops);
  // live is only SUPPORTED and deployed ops (HELD and REAL_ONLY are never live, even when the probe names them); which of those are listed
  // is the live rule's business (tests/ui-workspace-route.test.mjs PV-*), not explore's
  assert.ok(live.length>0);
  for(const k of live)assert.ok(CONSOLE_OPS[k].outcome==='SUPPORTED'&&deployed.has(k),k);
  for(const k of live)assert.deepEqual(body.ops[k],meta(CONSOLE_OPS[k]),k);
  // no overlap, and together they are the whole registry
  assert.equal(live.filter(k=>Object.hasOwn(body.explore.ops,k)).length,0,'live and explore never overlap');
  assert.deepEqual(new Set([...live,...shown]),new Set(Object.keys(CONSOLE_OPS)));
  for(const k of shown){
    assert.deepEqual(body.explore.ops[k],meta(CONSOLE_OPS[k]),k);
    // a HELD/REAL_ONLY op keeps its reason; a SUPPORTED but undeployed op has none (its api.* function is simply not here)
    if(CONSOLE_OPS[k].outcome==='SUPPORTED')assert.equal(body.explore.ops[k].reason,null,k);
    else assert.match(body.explore.ops[k].reason,/^[A-Z][A-Z0-9_]{2,80}$/,k);
  }
  // every screen of the registry is in explore.screens, each listing all of its ops
  assert.deepEqual(new Set(Object.keys(body.explore.screens)),new Set(Object.keys(CONSOLE_SCREENS)));
  for(const [id,s] of Object.entries(CONSOLE_SCREENS))
    assert.deepEqual(new Set(body.explore.screens[id].ops),new Set(Object.keys(s.ops)),id);
  // a probe that names a HELD op does not make it live
  const held=Object.keys(CONSOLE_OPS).filter(k=>CONSOLE_OPS[k].outcome!=='SUPPORTED');
  assert.ok(held.length>0);
  const all=routeWith({visibility:'BUILT',built:async()=>new Set(Object.keys(CONSOLE_OPS))});
  const b2=(await catalogOf(all.route)).body;
  for(const k of held){assert.ok(!Object.hasOwn(b2.ops,k),k);assert.ok(Object.hasOwn(b2.explore.ops,k),k);}
  // nothing deployed: every op is explore-only, the live set is empty
  const none=routeWith({visibility:'BUILT',built:async()=>new Set()});
  const b3=(await catalogOf(none.route)).body;
  assert.deepEqual(b3.ops,{});
  assert.equal(Object.keys(b3.explore.ops).length,Object.keys(CONSOLE_OPS).length);
});

test('EX-03 BUILT: an op shown only through explore is refused 403 held NOT_RELEASED before the adapter',async()=>{
  const {route,calls}=routeWith({visibility:'BUILT',built:async()=>deployed});
  const notLive=Object.keys(CONSOLE_OPS).filter(k=>!(CONSOLE_OPS[k].outcome==='SUPPORTED'&&deployed.has(k)));
  assert.ok(notLive.some(k=>CONSOLE_OPS[k].kind==='read')&&notLive.some(k=>CONSOLE_OPS[k].kind==='command'),'both kinds are covered');
  for(const op of notLive){
    const body=CONSOLE_OPS[op].kind==='command'?{tenant_id:T,scope_id:S,input:{},idempotency_key:'ex-03-1'}:{tenant_id:T,scope_id:S,input:{}};
    assert.deepEqual(await post(route,op,body),{status:403,body:{code:'held',reason:'NOT_RELEASED',effect_refs:[]}},op);
  }
  // the same answer for a HELD op whatever the body (it is refused before its shape is read)
  const held=Object.keys(CONSOLE_OPS).find(k=>CONSOLE_OPS[k].outcome==='HELD');
  assert.deepEqual(await post(route,held,{tenant_id:T,scope_id:S,input:{bogus:1},idempotency_key:'x'}),
    {status:403,body:{code:'held',reason:'NOT_RELEASED',effect_refs:[]}});
  assert.deepEqual(calls,[],'neither read() nor command() was called');
  // a live op still reaches the adapter (the gate above is not a blanket refusal)
  const liveRead=READS.find(k=>deployed.has(k)&&Object.keys(CONSOLE_OPS[k].fields).every(f=>String(CONSOLE_OPS[k].fields[f]).endsWith('?')));
  assert.ok(liveRead,'a deployed read with only optional fields exists');
  const r=await post(route,liveRead,{tenant_id:T,scope_id:S});
  assert.equal(r.status,200,liveRead);
  assert.equal(calls.length,1);assert.equal(calls[0][0],'read');assert.equal(calls[0][1],liveRead);
});

test('EX-04 BUILT fails closed: no probe or a failing probe gives 503 and no explore; an unsigned probe gives 401',async()=>{
  for(const over of [{visibility:'BUILT'},{visibility:'BUILT',built:async()=>{throw new Error('down');}}]){
    const {route,calls}=routeWith(over);
    assert.deepEqual(await catalogOf(route),{status:503,body:{code:'unavailable',effect_refs:[]}});
    const op=READS[0];
    assert.equal((await post(route,op,{tenant_id:T,scope_id:S})).status,503);
    assert.equal(calls.length,0);
  }
  const {route}=routeWith({visibility:'BUILT',built:async()=>{throw new TypeError('restricted_unauthenticated');}});
  assert.equal((await catalogOf(route)).status,401);
});

test('EX-05 client: exploreOf takes explore only from a BUILT catalog of the server shape; anything else is ignored',async()=>{
  const {route}=routeWith({visibility:'BUILT',built:async()=>deployed});
  const good=(await catalogOf(route)).body;
  assert.deepEqual(exploreOf(good),good.explore,'the real server answer is taken as is');
  const entry={group:'B02',ops:['status'],lookup:false,authority:[]};
  const bad=[
    {...good,visibility:'ALL'},{...good,visibility:'RELEASED_ONLY'},             // explore outside BUILT is ignored
    {...good,explore:null},{...good,explore:[]},{...good,explore:'x'},
    {...good,explore:{ops:{}}},{...good,explore:{screens:{}}},                     // one half missing
    {...good,explore:{ops:[],screens:{}}},{...good,explore:{ops:{},screens:[]}},
    {...good,explore:{ops:{a:'read'},screens:{}}},{...good,explore:{ops:{a:null},screens:{}}},
    {...good,explore:{ops:{},screens:{x:null}}},{...good,explore:{ops:{},screens:{x:{...entry,ops:'status'}}}},
    {...good,explore:{ops:{},screens:{x:{...entry,lookup:'no'}}}},{...good,explore:{ops:{},screens:{x:{...entry,authority:'A'}}}},
    {...good,explore:{ops:{},screens:{x:{...entry,group:1}}}},
  ];
  for(const c of bad)assert.equal(exploreOf(c),null,JSON.stringify(c.explore)?.slice(0,80)+' '+c.visibility);
  for(const c of [null,undefined,[],'BUILT',{visibility:'BUILT'}])assert.equal(exploreOf(c),null,String(c));
  // with a malformed explore the live list alone is shown, exactly as without explore
  const {explore,...plain}=good;
  for(const c of bad.filter(c=>c.visibility==='BUILT'))assert.deepEqual(shownScreens(c),shownScreens(plain));
  // with the real explore every client screen is offered (H-18.1: every screen opens), without it only the live ones
  assert.deepEqual(shownScreens(good).map(x=>x.screen.id),SCREENS.map(x=>x.id));
  assert.ok(shownScreens(plain).length<SCREENS.length,'the live list alone is smaller in this deployment');
});
