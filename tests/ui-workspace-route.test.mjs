// UI thread (ui/workspace): route tests for POST /api/v1/workspace/<op> (src/workspace-console-route.ts) with injected fakes.
// Every decision stays server-side: the route validates shape only, refuses HELD / real-only commands before any database call,
// forwards a supported request to the injected adapter, and turns database refusals into plain, non-leaking codes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceConsoleRoute,CONSOLE_OPS,CONSOLE_SCREENS,classifyRefusal} from '../src/workspace-console-route.ts';

const T='12345678-1234-4012-8123-123456789001',S='12345678-1234-4012-8123-123456789002',U='12345678-1234-4012-8123-123456789003';
const AUTH='Bearer synthetic';
const fakes=(over={})=>{const calls=[];return {calls,deps:{
  read:async(op,authorization,tenant,scope,input)=>{calls.push(['read',op,authorization,tenant,scope,input]);return over.read?over.read(op,input):{rows:[]};},
  command:async(op,authorization,tenant,scope,input,key)=>{calls.push(['command',op,authorization,tenant,scope,input,key]);return over.command?over.command(op,input):{receipt_id:U,replayed:false};},
}};};
const post=(route,op,body,authorization=AUTH,method='POST')=>route({method,path:'/api/v1/workspace/'+op,authorization,body});
const err=(code,message)=>Object.assign(new Error(message),{code});

test('UI-R01 unknown ops and wrong methods are refused uniformly; the prefix is not probe-able',async()=>{
  const {deps,calls}=fakes();const route=createWorkspaceConsoleRoute(deps);
  for(const op of ['nope','status/x','../session',''])assert.deepEqual(await post(route,op,{tenant_id:T,scope_id:S}),{status:403,body:{code:'held',effect_refs:[]}});
  assert.equal((await post(route,'status',{tenant_id:T,scope_id:S},AUTH,'GET')).status,403);
  assert.equal(await route({method:'POST',path:'/api/v1/other',authorization:AUTH,body:{}}),null);
  assert.equal(calls.length,0);
});
test('UI-R02 authentication and exact body shape are checked before any adapter call',async()=>{
  const {deps,calls}=fakes();const route=createWorkspaceConsoleRoute(deps);
  assert.equal((await post(route,'status',{tenant_id:T,scope_id:S},null)).status,401);
  assert.equal((await post(route,'status',{tenant_id:T,scope_id:S},'')).status,401);
  for(const body of [null,[],'x',{tenant_id:T},{tenant_id:'x',scope_id:S},{tenant_id:T,scope_id:S,input:{},extra:1},{tenant_id:T,scope_id:S,input:{bogus:1}},
    {tenant_id:T,scope_id:S,input:[]}])
    assert.deepEqual(await post(route,'status',body),{status:400,body:{code:'invalid_request',effect_refs:[]}},JSON.stringify(body));
  assert.equal(calls.length,0);
});
test('UI-R03 the catalog lists every op with its server outcome; HELD and REAL_ONLY commands never reach the database',async()=>{
  const {deps,calls}=fakes();const route=createWorkspaceConsoleRoute(deps);
  const r=await post(route,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(r.status,200);
  for(const [name,spec] of Object.entries(CONSOLE_OPS)){
    assert.deepEqual(r.body.ops[name],{kind:spec.kind,outcome:spec.outcome,action:spec.action??null,reason:spec.reason??null},name);
    assert.ok(['SUPPORTED','HELD','REAL_ONLY'].includes(spec.outcome),name);
    if(spec.outcome!=='SUPPORTED'){assert.equal(spec.kind,'command',name);assert.match(spec.reason,/^[A-Z][A-Z0-9_]{2,80}$/,name);}
  }
  const held=Object.entries(CONSOLE_OPS).filter(([,s])=>s.outcome!=='SUPPORTED');
  assert.ok(held.length>0,'at least one held command is listed (visible, disabled)');
  for(const [name,spec] of held){
    const out=await post(route,name,{tenant_id:T,scope_id:S,input:{},idempotency_key:'ui-x-1'});
    assert.deepEqual(out,{status:403,body:{code:spec.outcome==='HELD'?'held':'real_only',reason:spec.reason,effect_refs:[]}},name);
  }
  assert.equal(calls.length,0);
});
test('UI-R04 a supported command forwards only validated input and the caller key; the receipt is returned as committed or replayed',async()=>{
  let replay=false;
  const {deps,calls}=fakes({command:()=>({grant_id:U,state:'COMMITTED',replayed:replay})});const route=createWorkspaceConsoleRoute(deps);
  const input={subject_id:U,action_key:'ReviewAction',valid_from:'2026-12-11T00:00:00Z',valid_to:'2026-12-12T00:00:00Z',effect:'ALLOW',delegable:false};
  const ok=await post(route,'grant_authority',{tenant_id:T,scope_id:S,input,idempotency_key:'ui-grant-1'});
  assert.deepEqual(ok,{status:200,body:{status:'COMMITTED',receipt:{grant_id:U,state:'COMMITTED'},effect_refs:[]}});
  assert.deepEqual(calls[0],['command','grant_authority',AUTH,T,S,input,'ui-grant-1']);
  replay=true;
  assert.equal((await post(route,'grant_authority',{tenant_id:T,scope_id:S,input,idempotency_key:'ui-grant-1'})).body.status,'REPLAYED');
  // a missing or malformed key, a missing field, a bad enum / instant / uuid never reaches the adapter
  const n=calls.length;
  for(const bad of [{idempotency_key:undefined},{idempotency_key:'bad key'},{input:{...input,effect:'MAYBE'}},{input:{...input,valid_to:'tomorrow'}},
    {input:{...input,subject_id:'x'}},{input:{...input,delegable:'no'}},{input:(({effect,...r})=>r)(input)}]){
    const body={tenant_id:T,scope_id:S,input,idempotency_key:'ui-grant-2',...bad};if(body.idempotency_key===undefined)delete body.idempotency_key;
    assert.equal((await post(route,'grant_authority',body)).status,400,JSON.stringify(bad));
  }
  assert.equal(calls.length,n);
});
test('UI-R05 reads take no idempotency key and return the adapter rows',async()=>{
  const {deps,calls}=fakes({read:()=>({rows:[{tenant_name:'Synthetic',tenant_state:'ACTIVE'}]})});const route=createWorkspaceConsoleRoute(deps);
  assert.deepEqual(await post(route,'status',{tenant_id:T,scope_id:S}),{status:200,body:{rows:[{tenant_name:'Synthetic',tenant_state:'ACTIVE'}]}});
  assert.equal((await post(route,'status',{tenant_id:T,scope_id:S,idempotency_key:'ui-1'})).status,400);
  assert.deepEqual(calls[0],['read','status',AUTH,T,S,{}]);
  const mine=await post(route,'my_authority',{tenant_id:T,scope_id:S,input:{actions:['GrantAuthority','RevokeAuthority']}});
  assert.equal(mine.status,200);
  for(const bad of [[],['bad key'],Array.from({length:65},(_,i)=>'A'+i),'GrantAuthority'])
    assert.equal((await post(route,'my_authority',{tenant_id:T,scope_id:S,input:{actions:bad}})).status,400);
});
test('UI-R06 database refusals become plain codes; no database text, detail or stack leaks',async()=>{
  const cases=[
    [err('42501','authority held'),403,{code:'not_authorized'}],
    [err('55000','HELD: PARTY_KIND_HELD: RegisterParty party_kind PERSON (C034 ...); re-entry ...'),409,{code:'held',reason:'PARTY_KIND_HELD'}],
    [err('55000','HELD: tenant not ACTIVE'),409,{code:'held',reason:null}],
    [err('55000','HELD: provider-signed subject binding is not configured'),409,{code:'held',reason:null}],
    [err('23514','party_request_invalid'),422,{code:'refused_invalid',reason:'party_request_invalid'}],
    [err('22023','bad value'),422,{code:'refused_invalid'}],
    [err('23514','new row for relation "support_grant" violates check constraint "x"'),422,{code:'refused_invalid'}],
    [err('23503','parent_grant_not_in_tenant'),422,{code:'refused_invalid',reason:'parent_grant_not_in_tenant'}],
    [err('23505','idempotency_key_reused_with_different_payload'),409,{code:'conflict',reason:'idempotency_key_reused_with_different_payload'}],
    [err('23505','duplicate key value violates unique constraint "x"'),409,{code:'conflict'}],
    [err('40001','could not serialize access due to concurrent update'),503,{code:'retry'}],[err('40P01','deadlock detected'),503,{code:'retry'}],
    [err('40001','stale_expected_version'),503,{code:'retry',reason:'stale_expected_version'}],
    [new TypeError('restricted_unauthenticated'),401,{code:'unauthenticated'}],
    [new Error('socket hang up'),503,{code:'unavailable'}],
  ];
  for(const [e,status,body] of cases){
    assert.deepEqual(classifyRefusal(e),{status,body:{...body,effect_refs:[]}},e.message);
    const {deps}=fakes({read:()=>{throw e;},command:()=>{throw e;}});const route=createWorkspaceConsoleRoute(deps);
    const r=await post(route,'status',{tenant_id:T,scope_id:S});
    assert.deepEqual(r,{status,body:{...body,effect_refs:[]}});
    if(!body.reason)assert.ok(!JSON.stringify(r).includes(e.message),e.message);   // only a writer's own lowercase refusal token passes, never free text
  }
});
test('UI-R07 receipts carry only primitive, JSON-safe values (no database objects pass through)',async()=>{
  const {deps}=fakes({command:()=>({grant_id:U,at:new Date('2026-12-11T00:00:00Z'),ids:[U],n:3n,nested:{x:1},replayed:false})});
  const route=createWorkspaceConsoleRoute(deps);
  const r=await post(route,'revoke_authority',{tenant_id:T,scope_id:S,input:{grant_id:U,reason:'left the team'},idempotency_key:'ui-rv-1'});
  assert.deepEqual(r.body.receipt,{grant_id:U,at:'2026-12-11T00:00:00.000Z',ids:[U],n:'3'});
});
test('UI-R08 B02-C: DefineAttribute takes only offered kinds and types, allowed values as unique text; held configuration and activation never reach the database',async()=>{
  const {deps,calls}=fakes();const route=createWorkspaceConsoleRoute(deps);
  const input={entity_kind:'mdm.party',attribute_key:'colour',value_type:'ENUM',sensitivity:'internal',allowed_values:['red','blue'],effective_from:'2026-12-11T00:00:00Z'};
  assert.equal((await post(route,'define_attribute',{tenant_id:T,scope_id:S,input,idempotency_key:'ui-def-1'})).status,200);
  assert.deepEqual(calls[0][5],input);
  const n=calls.length;
  for(const bad of [{value_type:'REFERENCE'},{entity_kind:'mdm.location'},{allowed_values:['red','red']},{allowed_values:[]},{allowed_values:[' red']},{precision:-1},{precision:1.5},
    {expected_version:'1'},{units:'kg'},{rule_handler:'x'},{sensitivity:'not ok!'}]){
    assert.equal((await post(route,'define_attribute',{tenant_id:T,scope_id:S,input:{...input,...bad},idempotency_key:'ui-def-2'})).status,400,JSON.stringify(bad));
  }
  for(const [op,reason] of [['define_attribute_reference','ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED'],['define_attribute_units','ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED'],
    ['enable_tracking','PREVIEW_CHAIN_HELD'],['publish_configuration_assignment','PUBLISH_SET_SOURCE_MEMBER_HELD'],['reset_configuration_assignment','PREVIEW_CHAIN_HELD'],
    ['activate_profile','PROFILE_ACTIVATION_PROOF_HELD']]){
    const r=await post(route,op,{tenant_id:T,scope_id:S,input:{},idempotency_key:'ui-h-1'});
    assert.deepEqual(r,{status:403,body:{code:'held',reason,effect_refs:[]}},op);
  }
  assert.equal(calls.length,n);
  assert.equal((await post(route,'preview_activation',{tenant_id:T,scope_id:S,input:{activation_plan_id:U},idempotency_key:'ui-pv-1'})).status,200);
  assert.deepEqual(calls.at(-1).slice(0,2),['command','preview_activation']);
});
test('UI-R09 B03-A: master-data commands forward only their typed fields; malformed input never reaches the database; held branches never do',async()=>{
  const {deps,calls}=fakes();const route=createWorkspaceConsoleRoute(deps);
  const good={register_party:{party_name:'Synthetic Wholesaler',role_key:'supplier'},register_item:{item_name:'Synthetic Rice',item_kind:'GOODS',base_uom_id:U},
    publish_conversion:{from_uom_id:U,to_uom_id:'22222222-2222-4222-8222-222222222222',numerator:'12',denominator:'1',rounding:'HALF_EVEN',effective_from:'2026-12-11T00:00:00Z'},
    register_barcode:{item_id:U,code:'2000000000017',scheme:'EAN13'}};
  for(const [op,input] of Object.entries(good)){
    assert.equal((await post(route,op,{tenant_id:T,scope_id:S,input,idempotency_key:'ui-'+op}).then(r=>r.status)),200,op);
    assert.deepEqual(calls.at(-1).slice(0,2),['command',op]);assert.deepEqual(calls.at(-1)[5],input);
  }
  const n=calls.length;
  for(const [op,bad] of [['register_party',{party_kind:'PERSON'}],['register_party',{roles:[]}],['register_party',{party_name:' x'}],['register_item',{variant_attributes:{}}],
    ['register_item',{base_uom_id:'kg'}],['publish_conversion',{numerator:1.5}],['publish_conversion',{numerator:'1e3'}],['register_barcode',{code:'has space'}],
    ['register_barcode',{variant_id:U}],['register_barcode',{scheme_definition_id:U}]]){
    assert.equal((await post(route,op,{tenant_id:T,scope_id:S,input:{...good[op],...bad},idempotency_key:'ui-bad'})).status,400,op+JSON.stringify(bad));
  }
  for(const [op,reason] of [['register_party_person','PARTY_KIND_HELD'],['register_party_alias','PARTY_ALIAS_HELD'],['register_party_contact','CONTACT_CONSENT_HELD'],
    ['publish_master_attribute','ATTRIBUTE_PUBLICATION_HELD'],['register_item_variant','VARIANT_BRANCH_HELD'],['register_item_alias','ITEM_ALIAS_HELD'],
    ['retire_master_identity','RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'],['publish_unit','UNIT_REGISTRY_NOT_ADMITTED'],['register_barcode_scheme','BARCODE_SCHEME_BRANCH_HELD'],
    ['register_barcode_pack','BARCODE_PACK_BRANCH_HELD'],['register_barcode_variant','BARCODE_VARIANT_BRANCH_HELD']]){
    assert.deepEqual(await post(route,op,{tenant_id:T,scope_id:S,input:{},idempotency_key:'ui-h'}),{status:403,body:{code:'held',reason,effect_refs:[]}},op);
  }
  assert.equal(calls.length,n);
});

test('MC04-UI002-02 bounded CURRENT resolver accepts only the 055 keys, exact selectors and explicit instants',async()=>{
  const {deps,calls}=fakes(),route=createWorkspaceConsoleRoute(deps),op='resolve_effective_configuration';
  const base={tenant_id:T,scope_id:S};
  const attr={kind:'attribute_key',record_ref:U}, entity={kind:'entity_kind',record_ref:U},dim={kind:'dimension',record_ref:U};
  const input={setting_key:'attribute.schema',selectors:[attr],as_of:'2026-12-12T14:00:01.000123+06:00'};
  const resolve=(over={},extra={})=>post(route,op,{...base,input:{...input,...over},...extra});
  const selectors=Array.from({length:30},(_,i)=>({kind:'key.'+i,record_ref:U}));
  for(const over of [{},{selectors:[entity,attr]},{setting_key:'tracking.dimension',selectors:[dim]},{setting_key:'sales.price',selectors:[]},
    {setting_key:'sales.price',selectors}])assert.equal((await resolve(over)).status,200);
  assert.deepEqual(calls[0],['read',op,AUTH,T,S,input]);
  for(const over of [{setting_key:'unregistered'},{setting_key:'_resolve_attribute_schema'},{selectors:[entity]},
    {selectors:[attr,{...entity,record_ref:S}]},{selectors:[attr,attr]},{selectors:[]},{selectors:[{...attr,record_ref:'bad'}]},
    {setting_key:'tracking.dimension',selectors:[attr]},{setting_key:'tracking.dimension',selectors:[dim,attr]},
    {setting_key:'sales.price',selectors:[...selectors,attr]},{setting_key:'sales.price',selectors:[attr,{...attr,record_ref:U.toUpperCase()}]},
    {selectors:[{...attr,tenant:T}]},{selectors:[null]},{selectors:[{kind:'attribute_key,record_ref'}]},
    {selectors:[{kind:' ',record_ref:U}]},{as_of:'infinity'},{as_of:'2026-12-12T12:00:00'},{as_of:'2026-02-30T12:00Z'},
    {as_of:'2026-01-01T24:00:00Z'},{as_of:null},{view_mode:'AUTHORIZED_HISTORICAL'},{occurrence_ref:U},{scope_ref:S},{subject:AUTH}]){
    assert.equal((await resolve(over)).status,400,JSON.stringify(over));
  }
  assert.equal((await resolve({},{idempotency_key:'no'})).status,400);
  assert.equal((await post(route,op,{...base,input},null)).status,401);
  assert.equal((await post(route,'_resolve_attribute_schema',{...base,input})).status,403);
  assert.equal(calls.length,5);
});

// ---- M1b Owner preview rule (2026-12-14 00:30 Asia/Dhaka, MC04-DEMO-M1B-20261213 + A1): the preview shows only screens and actions whose
// backend is deployed; the SERVER decides from the database it is connected to (deps.released), never the browser. Hidden is not deleted:
// the default (local) visibility keeps every op, every HELD reason and every screen.
const released=(ops,over={})=>{const {deps,calls}=fakes(over);return {calls,route:createWorkspaceConsoleRoute({...deps,visibility:'RELEASED_ONLY',
  released:async(authorization,place)=>{calls.push(place===undefined?['released',authorization]:['released',authorization,place]);if(over.releasedThrows)throw over.releasedThrows;
    return new Set(ops);}})};};
const B02_READS=['status','my_authority','staff','support','lifecycle','resource','configuration','profile','reviews','my_requests','roles','devices',
  'work_context','hierarchy'],B03_READS=['parties','items','units','barcodes','forms','duplicates','openings'];
test('PV-01 local visibility (default) keeps every op, every HELD reason and every screen, B04 included',async()=>{
  const {deps}=fakes(),r=await post(createWorkspaceConsoleRoute(deps),'catalog',{tenant_id:T,scope_id:S});
  assert.equal(r.status,200);assert.equal(r.body.visibility,'ALL');
  assert.deepEqual(Object.keys(r.body.ops).sort(),Object.keys(CONSOLE_OPS).sort());
  assert.deepEqual(Object.keys(r.body.screens).sort(),Object.keys(CONSOLE_SCREENS).sort());
  for(const [id,s] of Object.entries(CONSOLE_SCREENS)){
    assert.deepEqual(r.body.screens[id],{group:s.group,ops:Object.keys(s.ops),lookup:!!s.lookup,authority:s.authority??[]},id);
  }
  for(const id of ['b04_treasury','b04_ledger','b04_close','b04_open_items','b04_stock','b04_transfer','b04_quality','b04_purchase','b04_tenders','b04_bank',
    'b04_costing','b04_group'])assert.ok(r.body.screens[id],id);
});
test('PV-02 released visibility: only deployed ops; HELD ops, undeployed B04 screens and their buttons are not listed at all',async()=>{
  const {route,calls}=released([...B02_READS,...B03_READS]);
  const r=await post(route,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(r.status,200);assert.equal(r.body.visibility,'RELEASED_ONLY');
  assert.deepEqual(calls,[['released',AUTH,{tenantId:T,scopeId:S}]],'the catalog asks the adapter what answers for this caller at this place');
  assert.deepEqual(Object.keys(r.body.ops).sort(),[...B02_READS,...B03_READS].sort());
  for(const spec of Object.values(r.body.ops)){assert.equal(spec.outcome,'SUPPORTED');assert.equal(spec.kind,'read');}
  const ids=Object.keys(r.body.screens);
  assert.deepEqual(ids.filter(id=>id.startsWith('b04_')),[],'the 12 PROVISIONAL B04 screens are hidden');
  assert.deepEqual(ids.sort(),['approval','business','configuration','devices','duplicates','forms','items','openings','overview','parties','profile','requests',
    'resource','reviews','roles','staff','support','suspension','units','barcodes','workplace'].sort());
  for(const [id,s] of Object.entries(r.body.screens)){
    assert.deepEqual(s.ops,[],id+': no command is released, so no button');
    assert.equal(s.lookup,false,id);assert.deepEqual(s.authority,[],id+': no fact for an action that is not shown');
  }
});
test('PV-03 released visibility: an op is listed only when it and every read that feeds its fields are deployed; a screen needs its own read and status',async()=>{
  const ops=[...B02_READS,...B03_READS,'register_party','register_item','publish_conversion','grant_authority','resolve_effective_configuration','treasury',
    'stage_opening','register_party_person'];
  const r=await post(released(ops.filter(o=>o!=='units')).route,'catalog',{tenant_id:T,scope_id:S});
  assert.deepEqual(r.body.screens.parties,{group:'B03',ops:['register_party'],lookup:false,authority:['RegisterParty']});
  assert.deepEqual(r.body.screens.items.ops,['register_item']);
  assert.equal(r.body.screens.units,undefined,'its own read is not deployed');
  assert.deepEqual(r.body.screens.staff.ops,['grant_authority']);
  assert.deepEqual(r.body.screens.staff.authority,['GrantAuthority']);
  assert.equal(r.body.screens.configuration.lookup,true);
  assert.deepEqual(r.body.screens.openings.ops,[],'a HELD command is never listed, even when the adapter claims it');
  assert.equal(r.body.ops.stage_opening,undefined);assert.equal(r.body.ops.register_party_person,undefined);
  // b04_treasury (review round 1 F1): its read is deployed but none of its writers: a B04 screen stays hidden until a writer is released
  assert.equal(r.body.screens.b04_treasury,undefined);
  const withWriter=await post(released([...ops,'release_commitment']).route,'catalog',{tenant_id:T,scope_id:S});
  assert.deepEqual(withWriter.body.screens.b04_treasury,{group:'B04',ops:['release_commitment'],lookup:false,authority:['ReleaseCommitment']});
  // M1b P1 rework: a screen needs only its own read; without status the other screens stay, and the overview stays (always listed)
  const none=await post(released(ops.filter(o=>o!=='status')).route,'catalog',{tenant_id:T,scope_id:S});
  assert.ok(none.body.screens.overview&&none.body.screens.approval&&none.body.screens.parties&&none.body.screens.staff);
  assert.equal(none.body.ops.status,undefined);
});
// M1b P1 rework (Owner, 2026-12-14 02:00 Asia/Dhaka): "The Workspace overview ... and the approval-settings page work on the preview now; keep
// them visible." Both are listed whenever the catalog answers, even when nothing else answers here; the overview's own status read is listed
// only when it answers. Only the catalog asks about a place; every other call is checked against deployment alone (the read answers itself).
test('PV-08 released visibility: the overview and approval settings are always listed; every other screen needs its own read to answer',async()=>{
  const empty=await post(released([]).route,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(empty.status,200);
  assert.deepEqual(empty.body.ops,{});
  assert.deepEqual(empty.body.screens,{overview:{group:'B02',ops:[],lookup:false,authority:[]},approval:{group:'B02',ops:[],lookup:false,authority:[]}});
  const {route,calls}=released(['support']);
  const one=await post(route,'catalog',{tenant_id:T,scope_id:S});
  assert.deepEqual(Object.keys(one.body.screens),['overview','support','approval']);
  assert.deepEqual(Object.keys(one.body.ops),['support']);
  assert.equal((await post(route,'support',{tenant_id:T,scope_id:S})).status,200);
  assert.deepEqual((await post(route,'status',{tenant_id:T,scope_id:S})).body,{code:'held',reason:'NOT_RELEASED',effect_refs:[]});
  assert.deepEqual(calls.filter(c=>c[0]==='released'),[['released',AUTH,{tenantId:T,scopeId:S}],['released',AUTH],['released',AUTH]]);
});
test('PV-04 released visibility: a hidden op is refused before the adapter, with the same answer whether it is HELD, undeployed or unknown to the database',async()=>{
  const {route,calls}=released([...B02_READS,...B03_READS,'register_party']);
  const n=()=>calls.filter(c=>c[0]!=='released').length;
  for(const [op,input] of [['treasury',{}],['b04_books',{}],['register_item',{item_name:'DEMO Flour',item_kind:'GOODS',base_uom_id:U}],
    ['stage_opening',{}],['resolve_effective_configuration',{setting_key:'sales.price',selectors:[],as_of:'2026-12-12T14:00:00Z'}]]){
    const body={tenant_id:T,scope_id:S,input,...(CONSOLE_OPS[op].kind==='command'?{idempotency_key:'pv-04'}:{})};
    assert.deepEqual(await post(route,op,body),{status:403,body:{code:'held',reason:'NOT_RELEASED',effect_refs:[]}},op);
  }
  assert.equal(n(),0);
  assert.equal((await post(route,'parties',{tenant_id:T,scope_id:S})).status,200);
  assert.equal((await post(route,'register_party',{tenant_id:T,scope_id:S,input:{party_name:'DEMO Supplier A',role_key:'SUPPLIER'},idempotency_key:'pv-04'})).status,200);
  assert.equal(n(),2);
});
test('PV-05 released visibility fails closed: no release probe, or a failing one, shows nothing and calls nothing',async()=>{
  const {deps,calls}=fakes();
  const noProbe=createWorkspaceConsoleRoute({...deps,visibility:'RELEASED_ONLY'});
  assert.deepEqual(await post(noProbe,'catalog',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}});
  assert.deepEqual(await post(noProbe,'status',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}});
  const failing=released(B02_READS,{releasedThrows:new Error('connection refused')});
  assert.deepEqual(await post(failing.route,'catalog',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}});
  assert.deepEqual(await post(failing.route,'status',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}});
  const unauth=released(B02_READS,{releasedThrows:new TypeError('restricted_unauthenticated')});
  assert.equal((await post(unauth.route,'catalog',{tenant_id:T,scope_id:S})).status,401);
  assert.equal(calls.length+failing.calls.filter(c=>c[0]!=='released').length+unauth.calls.filter(c=>c[0]!=='released').length,0);
  // an unknown visibility value is not ALL: it fails closed too
  const odd=createWorkspaceConsoleRoute({...deps,visibility:'SOMETHING'});
  assert.equal((await post(odd,'catalog',{tenant_id:T,scope_id:S})).status,503);
});
test('PV-06 every op a screen uses is a console op; every SUPPORTED op and every HELD op belongs to a screen',()=>{
  const used=new Set();
  for(const [id,s] of Object.entries(CONSOLE_SCREENS)){
    for(const [op,sources] of Object.entries(s.ops)){assert.ok(CONSOLE_OPS[op],id+' '+op);assert.equal(CONSOLE_OPS[op].kind,'command',id+' '+op);used.add(op);
      for(const x of sources)assert.equal(CONSOLE_OPS[x]?.kind,'read',id+' '+op+' '+x);}
    if(s.read)assert.equal(CONSOLE_OPS[s.read].kind,'read',id);
    if(s.lookup)assert.equal(CONSOLE_OPS[s.lookup].kind,'read',id);
  }
  for(const [op,spec] of Object.entries(CONSOLE_OPS))if(spec.kind==='command')assert.ok(used.has(op),op);
});
test('PV-07 a probe fault that is not "not signed in" is an outage, never not_authorized (review round 1 F11)',async()=>{
  for(const e of [Object.assign(new Error('permission denied for table pg_proc'),{code:'42501'}),Object.assign(new Error('x'),{code:'08006'})]){
    const {route,calls}=released(B02_READS,{releasedThrows:e});
    for(const op of ['catalog','status'])assert.deepEqual(await post(route,op,{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}},op);
    assert.equal(calls.filter(c=>c[0]!=='released').length,0);
  }
});

// ---- Owner 2026-12-16 (Asia/Dhaka, Lead 5 session): "তাহলে আসল সফটওয়্যার এ দেখার স্ক্রিন এর ব্যবস্থা করো" — the screens already built are
// shown in the real preview. BUILT visibility (the composed runtime since then) lists every SUPPORTED op whose api.* functions are deployed in
// the connected database, with no DEMO, bound-subject or per-caller answer filter; the server still refuses at call time exactly as before (the
// DEMO gate refuses a command, a read that needs a bound subject answers HELD). HELD and REAL_ONLY steps stay unlisted; unlisted ops stay refused
// before the adapter; no probe, a failing probe or an unknown value still fails closed. Supersedes the M1b P1 per-caller listing on the preview.
const built=(ops,over={})=>{const {deps,calls}=fakes(over);return {calls,route:createWorkspaceConsoleRoute({...deps,visibility:'BUILT',
  built:async(...args)=>{calls.push(['built',...args]);if(over.builtThrows)throw over.builtThrows;return new Set(ops);}})};};
test('PV-09 built visibility: every deployed SUPPORTED op is listed, commands included; the catalog asks deployment only, never a per-caller probe',async()=>{
  const ops=[...B02_READS,...B03_READS,'register_party','register_item','publish_conversion','grant_authority','resolve_effective_configuration','stage_opening',
    'register_party_person','release_commitment','treasury'];
  const {route,calls}=built(ops);
  const r=await post(route,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(r.status,200);assert.equal(r.body.visibility,'BUILT');
  assert.deepEqual(calls,[['built',AUTH]],'deployment only: no place, no read run for this caller');
  assert.deepEqual(Object.keys(r.body.ops).sort(),ops.filter(o=>CONSOLE_OPS[o].outcome==='SUPPORTED').sort());
  assert.equal(r.body.ops.stage_opening,undefined,'a HELD step is never listed');assert.equal(r.body.ops.register_party_person,undefined);
  assert.equal(r.body.ops.register_party.kind,'command','a built command is listed (the server still refuses it without the DEMO marker)');
  assert.deepEqual(r.body.screens.parties,{group:'B03',ops:['register_party'],lookup:false,authority:['RegisterParty']});
  assert.deepEqual(r.body.screens.staff.ops,['grant_authority']);
  assert.ok(r.body.screens.overview&&r.body.screens.approval&&r.body.screens.units&&r.body.screens.openings);
  assert.deepEqual(r.body.screens.b04_treasury,{group:'B04',ops:['release_commitment'],lookup:false,authority:['ReleaseCommitment']});
  // a listed op reaches the adapter; an unlisted one is refused before it, the same way as RELEASED_ONLY
  assert.equal((await post(route,'register_party',{tenant_id:T,scope_id:S,input:{party_name:'DEMO Supplier A',role_key:'SUPPLIER'},idempotency_key:'pv-09'})).status,200);
  assert.deepEqual(await post(route,'b04_books',{tenant_id:T,scope_id:S}),{status:403,body:{code:'held',reason:'NOT_RELEASED',effect_refs:[]}});
  assert.deepEqual(calls.filter(c=>c[0]!=='built').map(c=>c[0]),['command']);
  assert.deepEqual(calls.filter(c=>c[0]==='built'),[['built',AUTH],['built',AUTH],['built',AUTH]]);
});
test('PV-10 built visibility fails closed: no probe, a failing probe or a signed-out caller shows nothing and calls nothing',async()=>{
  const {deps,calls}=fakes();
  const noProbe=createWorkspaceConsoleRoute({...deps,visibility:'BUILT'});
  assert.deepEqual(await post(noProbe,'catalog',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}});
  const onlyReleased=createWorkspaceConsoleRoute({...deps,visibility:'BUILT',released:async()=>new Set(B02_READS)});
  assert.deepEqual(await post(onlyReleased,'status',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}},'BUILT never falls back to released()');
  const failing=built(B02_READS,{builtThrows:new Error('connection refused')});
  assert.deepEqual(await post(failing.route,'catalog',{tenant_id:T,scope_id:S}),{status:503,body:{code:'unavailable',effect_refs:[]}});
  const unauth=built(B02_READS,{builtThrows:new TypeError('restricted_unauthenticated')});
  assert.equal((await post(unauth.route,'catalog',{tenant_id:T,scope_id:S})).status,401);
  assert.equal(calls.length+failing.calls.filter(c=>c[0]!=='built').length+unauth.calls.filter(c=>c[0]!=='built').length,0);
});

// ---- Owner 2026-12-19 (E-113, Center H-18.1; review N-095 SHOULD 1-2, card #137): in BUILT visibility the catalog also carries `explore`, the
// ops that are NOT live here (with their HELD/REAL_ONLY reason) and the full screen map, so the preview can open every form. It is for showing
// only: the live `ops` and `screens` stay exactly the BUILT set, `explore` appears in no other visibility, and an op that is only in `explore`
// is still refused 403 held NOT_RELEASED before the adapter, whatever its outcome, so nothing is written.
const EXPLORE_LIVE=[...B02_READS,...B03_READS,'register_party','register_item','grant_authority','stage_opening'];
test('PV-11 explore is sent only in BUILT visibility; ALL and RELEASED_ONLY catalogs never carry it',async()=>{
  const local=createWorkspaceConsoleRoute(fakes().deps);
  const rl=await post(local,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(rl.body.visibility,'ALL');assert.equal(Object.hasOwn(rl.body,'explore'),false,'ALL: no explore');
  const rel=released(B02_READS);
  const rr=await post(rel.route,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(rr.body.visibility,'RELEASED_ONLY');assert.equal(Object.hasOwn(rr.body,'explore'),false,'RELEASED_ONLY: no explore');
  const b=built(EXPLORE_LIVE);
  const rb=await post(b.route,'catalog',{tenant_id:T,scope_id:S});
  assert.equal(rb.body.visibility,'BUILT');assert.ok(Object.hasOwn(rb.body,'explore'),'BUILT: explore present');
  assert.deepEqual(Object.keys(rb.body.explore).sort(),['ops','screens']);
});
test('PV-12 explore lists exactly the ops that are not live, with their outcome and reason, and the full screen map; the live set is unchanged',async()=>{
  const {route}=built(EXPLORE_LIVE);
  const r=await post(route,'catalog',{tenant_id:T,scope_id:S});
  const live=Object.keys(r.body.ops),shown=Object.keys(r.body.explore.ops),all=Object.keys(CONSOLE_OPS);
  // live ops: only SUPPORTED and deployed (stage_opening is HELD, so it stays out of ops even though the probe names it)
  assert.deepEqual(live.sort(),EXPLORE_LIVE.filter(o=>CONSOLE_OPS[o].outcome==='SUPPORTED').sort());
  assert.equal(live.filter(o=>shown.includes(o)).length,0,'no op is both live and explore-only');
  assert.deepEqual([...live,...shown].sort(),[...all].sort(),'live and explore together are every console op');
  for(const op of shown){
    const s=CONSOLE_OPS[op];
    assert.deepEqual(r.body.explore.ops[op],{kind:s.kind,outcome:s.outcome,action:s.action??null,reason:s.reason??null},op);
  }
  assert.equal(r.body.explore.ops.stage_opening.outcome,'HELD');assert.match(r.body.explore.ops.stage_opening.reason,/^[A-Z][A-Z0-9_]{2,80}$/);
  // the full screen map is the same as the local (ALL) catalog's; the live screen map is still the BUILT one
  const full=await post(createWorkspaceConsoleRoute(fakes().deps),'catalog',{tenant_id:T,scope_id:S});
  assert.deepEqual(r.body.explore.screens,full.body.screens);
  // the live screen map stays the BUILT one: a screen whose read is not deployed here is absent from screens but present in explore.screens
  assert.ok(r.body.screens.parties&&r.body.screens.staff&&r.body.screens.openings);
  assert.deepEqual(r.body.screens.parties.ops,['register_party'],'live screen lists live ops only');
  assert.ok(r.body.explore.screens.parties.ops.includes('register_party_person'),'explore screen lists every op');
  for(const name of ['b04_treasury','b04_ledger','b04_stock']){
    assert.equal(r.body.screens[name],undefined,name+' is not live here');assert.ok(r.body.explore.screens[name],name+' opens in explore');
  }
});
test('PV-13 every explore-only op posted in BUILT is refused held NOT_RELEASED before the adapter, whatever its outcome',async()=>{
  const {route,calls}=built(EXPLORE_LIVE);
  const r=await post(route,'catalog',{tenant_id:T,scope_id:S});
  const shown=Object.keys(r.body.explore.ops);
  const outcomes=new Set(shown.map(o=>CONSOLE_OPS[o].outcome));
  assert.ok(outcomes.has('SUPPORTED')&&outcomes.has('HELD'),'the set covers a built-but-undeployed op and a HELD op');
  // every outcome a non-live op can have is covered by the loop below (shown is pinned to all ops minus the live ones by PV-12; REAL_ONLY too, if any)
  for(const op of shown){
    const body=CONSOLE_OPS[op].kind==='command'?{tenant_id:T,scope_id:S,input:{},idempotency_key:'pv-13-'+op.replace(/_/g,'-').slice(0,40)}:{tenant_id:T,scope_id:S};
    assert.deepEqual(await post(route,op,body),{status:403,body:{code:'held',reason:'NOT_RELEASED',effect_refs:[]}},op);
  }
  assert.deepEqual(calls.filter(c=>c[0]!=='built'),[],'the adapter is never called for an explore-only op');
});
// Commands of slice 1 that the frozen console also names, so coverage asks for their route test here.
const passes=async(op,input,bads)=>{
  const {deps,calls}=fakes(),route=createWorkspaceConsoleRoute(deps),key='ui-'+op.replaceAll('_','-');
  const send=q=>post(route,op,{tenant_id:T,scope_id:S,input:q,idempotency_key:key});
  assert.equal((await send(input)).status,200,op);
  assert.deepEqual(calls,[['command',op,AUTH,T,S,input,key]]);
  for(const [i,bad] of bads.entries()){const q={...input,...bad};for(const f of Object.keys(q))if(q[f]===undefined)delete q[f];
    assert.equal((await send(q)).status,400,op+' '+i);}
  assert.equal(calls.length,1,op+': what is malformed never reaches the database');
};
test('UI-R10 an order and a receipt forward exactly their fields and lines; malformed ones never reach the database',async()=>{
  const line={line_key:'a',item_id:U,uom_id:U,qty:'10',unit_price:'5.5'},got={po_line_id:U,qty_received:'4',uom_id:U,location_id:U,condition:'ACCEPTED'};
  await passes('b04_authorize_purchase',{entity_id:U,supplier_id:U,currency:'XTS',approved_limit:'55',lines:[line]},
    [{lines:[]},{lines:[line,line]},{lines:[{...line,qty:'0'}]},{lines:[{...line,unit_price:5.5}]},{lines:[{...line,note:'x'}]},{approved_limit:'x'},{supplier_id:undefined},{amount:'55'}]);
  // goods kept by lot: the lot and its date go through as they are
  await passes('b04_record_receipt_evidence',{po_id:U,note_id:U,actual_at:'2026-12-24T10:00:00Z',receipt_lines:[got,{...got,lot_code:'L-1',expiry_date:'2030-01-31'}]},[{receipt_lines:[{...got,lot_code:'L-1',expiry_date:'2030-02-30'}]}]);
  await passes('b04_record_receipt_evidence',{po_id:U,note_id:U,actual_at:'2026-12-24T10:00:00Z',receipt_lines:[got]},
    [{receipt_lines:[]},{receipt_lines:[{...got,condition:'LOST'}]},{receipt_lines:[{...got,qty_received:'-1'}]},{receipt_lines:[{...got,lot_code:'L 1'}]},{receipt_lines:[{...got,expiry_date:'2030-01-31'}]},{receipt_lines:[{...got,serial_code:'S'}]},{actual_at:'today'},{note_id:undefined},{evidence_ids:[U]}]);
});
test('UI-R13 goods used, waste, a count and its differences forward exactly their fields; malformed ones never reach the database',async()=>{
  const at='2026-12-24T10:00:00Z',line={line_key:'1',item_id:U,uom_id:U,qty:'1.5'},seen={account_id:U,observed_qty:'0',uom_id:U};
  await passes('open_stock_sheet',{sheet_kind:'COUNT',sheet_no:'CT-1',expires_at:at},[{sheet_kind:'OTHER'},{sheet_no:''},{expires_at:'soon'},{location_id:U}]);
  await passes('b04_issue_stock',{location_id:U,purpose_ref:U,lines:[line],actual_at:at,sheet_id:U},[{lines:[]},{lines:[line,line]},{lines:[{...line,qty:'0'}]},{lines:[{...line,lot_id:U}]},{sheet_id:undefined},{evidence_id:U}]);
  await passes('b04_record_disposition',{item_id:U,uom_id:U,location_id:U,qty:'1.5',disposition_kind:'DAMAGED',reason:'Wet bag',sheet_id:U},[{disposition_kind:'STOLEN'},{qty:1.5},{reason:undefined},{approved_limit:'5'}]);
  await passes('b04_record_count',{location_id:U,snapshot_at:at,observations:[seen],sheet_id:U},[{observations:[]},{observations:[seen,seen]},{observations:[{...seen,observed_qty:0}]},{snapshot_at:'now'},{observer_id:U}]);
  await passes('b04_approve_count_adjustment',{count_id:U,discrepancy_ids:[U],reason:'Counted twice'},[{discrepancy_ids:[]},{discrepancy_ids:[U,U]},{discrepancy_ids:U},{review_id:U},{approved_limit:'5'}]);
});
test('UI-R14 a running cost and its voucher forward exactly their fields; malformed ones never reach the database',async()=>{
  const at='2026-12-24T10:00:00Z',cost={site_id:U,expense_account_id:U,amount:'120.5',currency:'XTS',actual_at:at,paid_from:'CASH',description:'Synthetic fare',custodian_id:U};
  const bad=[{amount:5},{amount:'-5'},{paid_from:'CARD'},{description:''},{actual_at:'today'},{due_date:'31-12-2026'},{custodian_id:'x'},{site_id:undefined},{evidence_id:U}];
  await passes('open_expense_voucher',{...cost,expires_at:at},bad);
  await passes('register_expense_voucher',{...cost,intent_id:U,captured_at:at},[...bad,{intent_id:undefined}]);
  await passes('b04_record_operating_expense',{...cost,voucher_id:U},[...bad,{voucher_id:undefined}]);
  await passes('b04_record_operating_expense',{site_id:U,expense_account_id:U,amount:'1',currency:'XTS',actual_at:at,paid_from:'PAYABLE',description:'Synthetic rent',party_id:U,due_date:'2026-12-31',voucher_id:U},[{due_date:'2026-02-30'},{party_id:1}]);
});
test('UI-R12 a purchase slip and a purchase at the market forward exactly their fields; malformed ones never reach the database',async()=>{
  const line={line_key:'1',item_id:U,uom_id:U,qty:'1.5',unit_price:'10.25',location_id:U};
  await passes('open_purchase_slip',{supplier_id:U,slip_no:'M-1',total:'15.375',expires_at:'2026-12-24T10:00:00Z'},[{total:15},{slip_no:''},{supplier_id:'x'},{po_id:U}]);
  await passes('b04_record_direct_purchase',{supplier_id:U,slip_id:U,bought_at:'2026-12-24T10:00:00Z',lines:[line]},
    [{lines:[]},{lines:[line,line]},{lines:[{...line,location_id:undefined}]},{lines:[{...line,qty:'0'}]},{bought_at:'today'},{slip_id:undefined},{total:'15.375'}]);
});
test('UI-R11 a bill, a payment and the use of an advance forward exactly their fields; malformed ones never reach the database',async()=>{
  const part={receipt_line_id:U,quantity:'4',uom_id:U},line={po_line_id:U,qty:'4',unit_price:'5.5',tax_amount:'0',receipt_allocations:[part]};
  await passes('b04_match_supplier_invoice',{po_id:U,supplier_id:U,invoice_number:'INV-1',invoice_date:'2026-12-24',currency:'XTS',receipt_ids:[U],invoice_lines:[line]},
    [{invoice_lines:[]},{invoice_lines:[{...line,receipt_allocations:[]}]},{invoice_lines:[{...line,qty:4}]},{invoice_date:'24-12-2026'},{receipt_ids:U},{supplier_id:undefined},{due_date:'2026-12-31'}]);
  await passes('b04_record_manual_bank_tender',{bank_account_id:U,party_id:U,external_ref:'TXN-1',amount:'22',currency:'XTS',actual_at:'2026-12-24T10:00:00Z',evidence_id:U,allocations:[],site_id:U},[{site_id:undefined},{site_id:'x'},{allocations:undefined},{allocations:[{open_item_id:U,amount:'22'}]}]);
  await passes('b04_record_manual_bank_tender',{bank_account_id:U,party_id:U,external_ref:'TXN-1',amount:'22',currency:'XTS',actual_at:'2026-12-24T10:00:00Z',evidence_id:U,allocations:[{open_item_id:U,amount:'22'}]},
    [{allocations:[]},{allocations:[{open_item_id:U,amount:'0'}]},{allocations:[{open_item_id:U,amount:'1'},{open_item_id:U,amount:'1'}]},{amount:22},{evidence_id:undefined},{direction:'INFLOW'}]);
  await passes('b04_allocate_open_item',{open_item_id:U,tender_id:U,amount:'5',currency:'XTS'},[{amount:'x'},{tender_id:undefined},{allocation_kind:'X'}]);
});

test('UI-R12 money from a customer and a step of the drawer forward exactly their fields; malformed ones never reach the database',async()=>{
  await passes('b04_record_cash_tender',{cash_shift_id:U,order_id:U,amount:'16.50',currency:'XTS',actual_at:'2026-12-24T10:00:00Z'},
    [{amount:16.5},{amount:'1,650'},{currency:undefined},{order_id:'x'},{cash_shift_id:undefined},{actual_at:'today'},{customer_id:U}]);
  const step={site_id:U,custodian_id:U,action:'CLOSE',actual_at:'2026-12-24T10:00:00Z',counted_amount:'0',currency:'XTS',sheet_id:U};
  await passes('b04_manage_cash_shift',step,[{action:'POST_DIFFERENCE'},{action:'close'},{counted_amount:'many'},{sheet_id:undefined},{custodian_id:'x'},{difference:'1'}]);
});
