// UI thread (ui/workspace): route tests for POST /api/v1/workspace/<op> (src/workspace-console-route.ts) with injected fakes.
// Every decision stays server-side: the route validates shape only, refuses HELD / real-only commands before any database call,
// forwards a supported request to the injected adapter, and turns database refusals into plain, non-leaking codes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceConsoleRoute,CONSOLE_OPS,classifyRefusal} from '../src/workspace-console-route.ts';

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

test('MC04-UI003-02 C301 accepts only the six typed inputs, scope belongs to the envelope',async()=>{
  const {deps,calls}=fakes(), route=createWorkspaceConsoleRoute(deps);
  const send=input=>post(route,'open_evidence_intent',{tenant_id:T,scope_id:S,input,idempotency_key:'ui-evidence-1'});
  const valid={intent_kind:'RULE_DEFINITION',intent_key:'একটি নথি',target_key:'APPROVAL',version_key:'first version',
    target_digest:'b'.repeat(64),expires_at:'2030-02-28T19:12:31+06:00'};
  for(const input of [valid,{...valid,target_key:'method_version_ref'},
    {...valid,intent_kind:'CAPABILITY_BLUEPRINT',target_key:'Planned capability',intent_key:'ক'.repeat(160)}]){
    assert.equal((await send(input)).status,200);
    assert.deepEqual(calls.at(-1),['command','open_evidence_intent',AUTH,T,S,input,'ui-evidence-1']);
  }
  for(const extra of [{intent_key:'x'.repeat(161)},{intent_key:''},{version_key:' '},{target_key:null},{intent_kind:'NOPE'},
    {target_digest:'A'.repeat(64)},{target_digest:'b'.repeat(63)},{scope_id:U},{hash:'x'},{artifact_bytes:[1]},
    ...['2030-02-29T00:00:00Z','2030-01-01T25:00:00Z','2030-01-01T00:00:00','2030-01-01T00:00Z','infinity'].map(expires_at=>({expires_at}))])
    assert.equal((await send({...valid,...extra})).status,400,JSON.stringify(extra));
  for(const field of Object.keys(valid)){
    const input={...valid};delete input[field];assert.equal((await send(input)).status,400);
  }
  assert.equal((await send({...valid,target_key:'formula_ref'})).body.reason,'RULE_DEFINITION_FAMILY_NOT_ADMITTED');
  assert.equal((await send({...valid,intent_kind:'OPENING_IMPORT'})).body.reason,'OPENING_INTENT_KIND_NOT_ADMITTED');
  assert.equal(calls.length,3);
});

test('MC04-UI004-02 only a bounded projection read, no key, cursor, extra scope or refresh',async()=>{
  const {deps,calls}=fakes(),route=createWorkspaceConsoleRoute(deps);
  const op='read_scoped_projection', input={projection_key:'sales.daily'};
  const read=(fields,extra={})=>post(route,op,{tenant_id:T,scope_id:S,input:fields,...extra});
  assert.equal((await read(input)).status,200);
  assert.deepEqual(calls[0],['read',op,AUTH,T,S,{...input,page_size:50}]);
  for(const page_size of [1,500])assert.equal((await read({...input,page_size})).status,200);
  for(const page_size of [0,501,-1,0.5,null,true,'50'])assert.equal((await read({...input,page_size})).status,400);
  for(const projection_key of ['',1,'two words','x'.repeat(161),'x\n'])assert.equal((await read({projection_key})).status,400);
  for(const extra of [{cursor:null},{scope_id:S},{sql:'unavailable'},{idempotency_key:'x'},{page:1}])
    assert.equal((await read({...input,...extra})).status,400);
  assert.equal((await read(input,{idempotency_key:'x'})).status,400);
  assert.equal(calls.length,3);
  assert.equal((await post(route,'refresh_projection',{})).status,403);
  const missing=createWorkspaceConsoleRoute(fakes({read:()=>{throw err('42883','function api.read_scoped_projection(unknown, uuid, jsonb) does not exist');}}).deps);
  const r=await post(missing,op,{tenant_id:T,scope_id:S,input});
  assert.deepEqual(r,{status:409,body:{code:'held',reason:'PROJECTION_NOT_INTEGRATED',effect_refs:[]}});
});

test('MC04-UI004-03 safe projection parser only, no claim of an integrated metric producer',async t=>{
  const {projectScopedResult}=await import('../src/workspace-console-postgres.ts');
  const base={scope_id:S,projection_key:'sales.daily',coverage_state:'UNKNOWN',reason_key:'NO_METRIC_DEFINITION',rows:[],next_cursor:null};
  const parse=value=>projectScopedResult(value,S,base.projection_key);
  assert.deepEqual(parse(base),base);
  const held={...base,coverage_state:'HELD',reason_key:'PROJECTION_READ_NOT_BUILT'};
  assert.deepEqual(parse(held),held);
  const row={eligible_count:5,covered_count:4,unknown_count:1,coverage_state:'PARTIAL',
    coverage_ratio:{numerator:4,denominator:5},source_watermark:'1797114657535449#0',manifest_digest:'b'.repeat(64)};
  const part={...base,snapshot_id:U,coverage_state:'PARTIAL',reason_key:'REQUIRED_SOURCE_NOT_COVERED',rows:[row]};
  assert.deepEqual(parse(part),part);
  const full={...part,coverage_state:'COMPLETE',reason_key:null,
    rows:[{...row,coverage_state:'COMPLETE',covered_count:5,unknown_count:0,coverage_ratio:{numerator:5,denominator:5}}]};
  assert.deepEqual(parse(full),full);
  // MC04-UI02-R01. These cases pin the reviewed 069 wire without installing a producer.
  const noSnapshot={...base,reason_key:'NO_SNAPSHOT'};
  const unknown={...row,coverage_state:'UNKNOWN',coverage_ratio:null};
  const absent={...base,snapshot_id:U,reason_key:'TRACKING_MANDATORY_SOURCE_ABSENT',
    rows:[{...unknown,eligible_count:null,covered_count:null,unknown_count:null}]};
  const empty={...base,snapshot_id:U,reason_key:'NO_ELIGIBLE_SET',
    rows:[{...unknown,eligible_count:0,covered_count:0,unknown_count:0}]};
  const uncovered={...part,rows:[{...row,covered_count:0,unknown_count:5,coverage_ratio:{numerator:0,denominator:5}}]};
  for(const wire of [noSnapshot,absent,empty,uncovered]){
    await t.test('preserves '+wire.reason_key,()=>assert.deepEqual(parse(wire),wire));
  }
  for(const wire of [part,full]){
    await t.test(wire.coverage_state+' requires the exact ratio',()=>{
      for(const coverage_ratio of [null,undefined,{numerator:0,denominator:5},{numerator:1,denominator:1}]){
        assert.throws(()=>parse({...wire,rows:[{...wire.rows[0],coverage_ratio}]}),/^Error: unavailable$/);
      }
    });
  }
  await t.test('rejects contradictory reasons, counts and snapshot presence',()=>{
    for(const wire of [noSnapshot,absent,empty,part,full]){
      for(const reason_key of [null,'NO_SNAPSHOT','TRACKING_MANDATORY_SOURCE_ABSENT','NO_ELIGIBLE_SET',
        'REQUIRED_SOURCE_NOT_COVERED','PARTIAL_COVERAGE','UNREVIEWED_REASON']){
        if(reason_key!==wire.reason_key)assert.throws(()=>parse({...wire,reason_key}),/^Error: unavailable$/);
      }
    }
    for(const wire of [{...noSnapshot,snapshot_id:U},{...noSnapshot,rows:empty.rows},{...absent,rows:[]},
      {...empty,rows:[{...unknown,eligible_count:5,covered_count:0,unknown_count:5}]},
      {...part,rows:[{...row,covered_count:5,unknown_count:0,coverage_ratio:{numerator:5,denominator:5}}]},
      {...full,rows:[{...full.rows[0],covered_count:4,unknown_count:1,coverage_ratio:{numerator:4,denominator:5}}]},
      {...uncovered,rows:[{...uncovered.rows[0],coverage_ratio:null}]}]){
      assert.throws(()=>parse(wire),/^Error: unavailable$/);
    }
    for(const wire of [absent,empty]){
      for(const key of ['eligible_count','covered_count','unknown_count','coverage_ratio']){
        const wrong=key==='coverage_ratio'?{numerator:0,denominator:1}:wire===absent?0:null;
        assert.throws(()=>parse({...wire,rows:[{...wire.rows[0],[key]:wrong}]}),/^Error: unavailable$/);
      }
    }
  });
  const badRows=[{payload:'private'},{covered_count:5},{unknown_count:-1},{eligible_count:1.2},{eligible_count:'5'},
    {covered_count:6},{coverage_state:'COMPLETE'},{coverage_state:'UNKNOWN'},{source_watermark:{raw:true}},
    {source_watermark:-1},{manifest_digest:'B'.repeat(64)},{unknown_count:9},{eligible_count:2**53},
    {coverage_ratio:{numerator:4,denominator:0}},{coverage_ratio:{numerator:3,denominator:5}},
    {coverage_ratio:{numerator:4,denominator:5,source:'private'}},{coverage_ratio:{numerator:'4',denominator:5}}];
  for(const value of [null,[],{}, {...base,scope_id:U},{...base,projection_key:'something_else'},{...base,rows:[row]},
    {...base,reason_key:'raw payload'},{...base,coverage_state:'COMPLETE'},{...base,coverage_state:'PARTIAL'},
    {...part,source_payload:'private'},{...part,rows:[]},{...part,rows:[row,row]},{...part,next_cursor:{sequence:1}},
    {...part,snapshot_id:'invalid'},{...part,snapshot_id:undefined},{...part,coverage_state:'COMPLETE'},
    {...full,rows:[{...row,coverage_state:'COMPLETE'}]},...badRows.map(r=>({...part,rows:[{...row,...r}]}))]){
    assert.throws(()=>parse(value),/^Error: unavailable$/);
  }
});

test('MC04-UI02-R02 preserve C190 watermarks from ordinary native outputs through display',async t=>{
  const {projectScopedResult}=await import('../src/workspace-console-postgres.ts');
  const {projectionDetails}=await import('../web/workspace.js');
  // MC04-TR002A-01 ordinary.log at 1744d7c6. Only the local scope/key envelope is supplied here.
  const cases=[
    {name:'LOT',id:'6e1005fa-1f46-4578-9722-ef03dbd373e3',reason:null,
      output:{eligible_count:1,covered_count:1,unknown_count:0,coverage_state:'COMPLETE',
        coverage_ratio:{numerator:1,denominator:1},source_watermark:'1797114657350498#0',
        manifest_digest:'fd180a557f083e110aafdc1672b0602c96ebe0cd9d5d2967ce63c350409abedc'}},
    {name:'EXPIRY',id:'533775ef-f13b-485b-b7ee-5b1c231cbe7d',reason:'REQUIRED_SOURCE_NOT_COVERED',
      output:{eligible_count:2,covered_count:1,unknown_count:1,coverage_state:'PARTIAL',
        coverage_ratio:{numerator:1,denominator:2},source_watermark:'1797114657535449#0',
        manifest_digest:'57bb812330aa987ef51a45154a9947224ba84b25b6b2229786160c24b7cc5679'}},
    {name:'SYNTH_DIM',id:'85bf8638-3092-4ee2-b4b1-28f365ab4d85',reason:'TRACKING_MANDATORY_SOURCE_ABSENT',
      output:{eligible_count:null,covered_count:null,unknown_count:null,coverage_state:'UNKNOWN',
        coverage_ratio:null,source_watermark:'1797114657680149#0',
        manifest_digest:'2600ad47746e5823fd43d9267db63ca477ca34f1fc80a7a4ca092c38c24ae2be'}},
  ];
  const parse=({id,reason,output})=>projectScopedResult({scope_id:S,projection_key:'sales.daily',snapshot_id:id,
    coverage_state:output.coverage_state,reason_key:reason,rows:[output],next_cursor:null},S,'sales.daily');
  for(const sample of cases){
    await t.test(sample.name+' '+sample.output.coverage_state,()=>{
      const [row]=parse(sample).rows;
      assert.deepEqual(row,sample.output);
      assert.deepEqual(projectionDetails(row).at(-1),['source_watermark',sample.output.source_watermark]);
    });
  }
  const withMark=source_watermark=>parse({...cases[0],output:{...cases[0].output,source_watermark}});
  await t.test('canonical microseconds and nonnegative bigint sequence stay exact',()=>{
    for(const mark of ['1797114657350498#7','9007199254740993#9007199254740993','0#0','-1#1',
      '-210866803200000000#0','9224318016000000000#9223372036854775807']){
      const [row]=withMark(mark).rows;
      assert.equal(row.source_watermark,mark);
      assert.deepEqual(projectionDetails(row).at(-1),['source_watermark',mark]);
    }
  });
  await t.test('non-native types, noncanonical decimals and out-of-range components are unavailable',()=>{
    for(const mark of [17,0,1797114657350498,null,undefined,false,[],{},'','17','17#','#0','1#0#0','-0#0',
      '01#0','+1#0','1#+1','1#01','1#-1','1.0#1','1#1.0','1e6#0',' 1#0','1#0 ','1#0\n','1#০',
      '-210866803200000001#0','9224318016000000001#0','0#9223372036854775808','9'.repeat(200)+'#0']){
      assert.throws(()=>withMark(mark),/^Error: unavailable$/);
    }
  });
});
