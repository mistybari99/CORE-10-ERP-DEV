// UI thread (ui/workspace): browser-side helpers of the workspace screens and their catalog. No business rule is tested here because the
// browser holds none: these checks cover input shaping, idempotency keys, refusal wording and that every shown control has its words.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateBundle,createLanguage,PROFILE_IDS} from '../web/language.js';
import {SCREENS,buildInput,localInstant,attemptKey,refusalMessage,NOW,FIELD_TYPES,isDemoEnvironment} from '../web/workspace.js';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

const bundle=JSON.parse(readFileSync(new URL('../web/workspace-locales.json',import.meta.url),'utf8'));

test('UI-C01 the workspace catalog passes the full release check of the shared language system', ()=>{
  assert.deepEqual(validateBundle(bundle),[]);
  const shared=JSON.parse(readFileSync(new URL('../web/locales.json',import.meta.url),'utf8'));
  assert.deepEqual(bundle.terms,shared.terms,'same terms and avoid-words as the shared catalog');
  assert.deepEqual(bundle.profiles,shared.profiles);
});

test('UI-C02 every screen, op, hold reason, outcome and field shown has words in all three languages', ()=>{
  const need=new Set(['ws.outcome.HELD','ws.outcome.REAL_ONLY','ws.outcome.NOT_ALLOWED']);
  for(const s of SCREENS){need.add('ws.screen.'+s.id);need.add('ws.intro.'+s.id);if(s.link)need.add('ws.open.'+s.id);
    for(const f of s.list?.fields??[])need.add('ws.field.'+f);
    const acts=[...(s.actions??[]),...(s.list?.rowActions??[])];
    for(const a of acts){assert.ok(CONSOLE_OPS[a.op],'op is in the server registry: '+a.op);need.add('ws.op.'+a.op);
      if(CONSOLE_OPS[a.op].reason)need.add('ws.hold.'+CONSOLE_OPS[a.op].reason);
      for(const f of a.fields??[])need.add('ws.field.'+f.name);}}
  for(const k of need)for(const p of PROFILE_IDS){const r=createLanguage(bundle,p).resolve(k,{});assert.ok(!r.missing&&!r.fallback,`${p}:${k}`);}
});

test('UI-C03 input: only listed fields, nothing defaulted, empty optional left out, start-now marker', ()=>{
  const a={fields:[{name:'reason',type:'text'},{name:'note',type:'text',optional:true},{name:'delegable',type:'bool'},{name:'valid_from',type:'start'},{name:'valid_to',type:'instant'}]};
  assert.deepEqual(buildInput(a,{}).missing,['reason','delegable','valid_from','valid_to']);
  const r=buildInput(a,{reason:'  why  ',note:'',delegable:false,'valid_from:mode':'now',valid_to:'2026-12-20T10:30',extra:'x'});
  assert.deepEqual(r.missing,[]);assert.equal(r.input.reason,'why');assert.equal(r.input.delegable,false);assert.equal(r.input.valid_from,NOW);
  assert.ok(!('note' in r.input)&&!('extra' in r.input));
  assert.match(r.input.valid_to,/^2026-12-20T10:30:00[+-]\d{2}:\d{2}$/);
  assert.equal(buildInput(a,{reason:'x',delegable:true,'valid_from:mode':'later',valid_from:'',valid_to:'bad'}).missing.join(),'valid_from,valid_to');
  assert.equal(localInstant('2026-02-30T10:00'),null,'never send a normalized calendar date');
  assert.equal(localInstant('10:00'),null);
});

// The device's zone is part of the input. Restore the test worker's zone even on a failed assertion.
function inZone(zone, check) {
  const before = process.env.TZ;
  try {
    process.env.TZ = zone;
    check();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

test('MC06-UI02-R03 reject skipped and repeated minutes, including half-hour changes', () => {
  inZone('America/New_York', () => {
    for (const minute of ['2027-03-14T02:00','2027-03-14T02:30','2027-03-14T02:59',
      '2027-11-07T01:00','2027-11-07T01:30','2027-11-07T01:59']) {
      assert.equal(localInstant(minute), null, minute);
    }
  });
  inZone('Australia/Lord_Howe', () => {
    assert.equal(localInstant('2027-04-04T01:45'), null);
    assert.equal(localInstant('2027-10-03T02:15'), null);
    assert.equal(localInstant('2027-04-04T02:00'), '2027-04-04T02:00:00+10:30');
  });
  inZone('Pacific/Apia', () => assert.equal(localInstant('2011-12-30T12:00'), null));
});

test('MC06-UI02-R03 reject normalized dates and preserve real local offsets at the boundaries', () => {
  inZone('America/New_York', () => {
    for (const [local, offset] of [['2027-03-14T01:59','-05:00'],['2027-03-14T03:00','-04:00'],
      ['2027-11-07T00:59','-04:00'],['2027-11-07T02:00','-05:00']]) {
      assert.equal(localInstant(local), local + ':00' + offset);
    }
  });
  inZone('Asia/Dhaka', () => {
    for (const local of ['2027-03-14T02:30','2027-11-07T01:30','2028-02-29T00:00']) {
      assert.equal(localInstant(local), local + ':00+06:00');
    }
    for (const bad of ['2027-02-30T12:00','2027-02-29T00:00','2027-00-01T00:00','2027-13-01T12:00',
      '2027-02-01T24:00','2027-03-01T09:60','2027-03-01T09:00Z','0000-01-01T00:00']) {
      assert.equal(localInstant(bad), null, bad);
    }
  });
});

test('MC06-UI02-R03 ambiguous expiry, later start and optional DATETIME facts block submission', () => {
  inZone('America/New_York', () => {
    const action = {fields: [{name:'expires_at',type:'instant'}, {name:'valid_from',type:'start'},
      {name:'fact:seen',type:'fact',fact:{key:'seen',kind:'DATETIME',required:false}}]};
    const entry = local => ({expires_at:local, 'valid_from:mode':'later', valid_from:local, 'fact:seen':local});
    for (const bad of ['2027-11-07T01:30','2027-03-14T02:30','2027-02-30T09:00']) {
      const result = buildInput(action, entry(bad));
      assert.deepEqual(result.missing, ['expires_at','valid_from','fact:seen']);
      assert.deepEqual(result.input, {});
    }
    const iso = '2027-03-14T03:00:00-04:00';
    assert.deepEqual(buildInput(action, entry('2027-03-14T03:00')).input,
      {expires_at:iso, valid_from:iso, values:[{key:'seen',kind:'DATETIME',value:iso}]});
    const now = buildInput(action, {...entry('2027-03-14T03:00'), 'valid_from:mode':'now',
      valid_from:'2027-11-07T01:30', 'fact:seen':''});
    assert.deepEqual(now.missing, []);
    assert.deepEqual(now.input, {expires_at:iso, valid_from:NOW});
  });
});

test('MC06-UI02-R03 invalid local time guidance is available without fallback', () => {
  for (const lang of PROFILE_IDS) {
    const msg = createLanguage(bundle, lang).resolve('ws.invalidLocalTime', {fields:'expiration'});
    assert.ok(!msg.missing && !msg.fallback && msg.text.includes('expiration'), lang);
  }
});

test('UI-C04 one idempotency key per attempt: same input keeps it, a change or a committed receipt renews it', ()=>{
  let n=0;const mint=()=>'k'+(++n);const st={};
  const k1=attemptKey(st,'grant_authority',{a:1},mint);
  assert.equal(attemptKey(st,'grant_authority',{a:1},mint),k1,'retry or second tap replays');
  const k2=attemptKey(st,'grant_authority',{a:2},mint);assert.notEqual(k2,k1);
  st.done=true;assert.notEqual(attemptKey(st,'grant_authority',{a:2},mint),k2,'after a receipt a new attempt is new');
  assert.match(k1,/^ui-grant-authority-k1$/);
});

test('UI-C05 refusals become plain messages; only a well-formed hold key is passed on', ()=>{
  assert.deepEqual(refusalMessage(403,{code:'not_authorized'}),{key:'ws.err.not_authorized',reason:null});
  assert.deepEqual(refusalMessage(409,{code:'held',reason:'PARTY_KIND_HELD'}),{key:'ws.err.held',reason:'PARTY_KIND_HELD'});
  assert.equal(refusalMessage(409,{code:'held',reason:'<script>'}).reason,null);
  assert.deepEqual(refusalMessage(422,{code:'refused_invalid',reason:'support_expiry_outside_policy'}),{key:'ws.err.refused_invalid',reason:'support_expiry_outside_policy'});
  assert.equal(refusalMessage(422,{code:'refused_invalid',reason:'violates "x"'}).reason,null);
  assert.equal(refusalMessage(500,{code:'stack trace here'}).key,'ws.err.unavailable');
  assert.equal(refusalMessage(503,null).key,'ws.err.unavailable');
});

test('UI-C06 the screens add no second status landmark to the shared page (the shell owns role=status)', ()=>{
  const src=readFileSync(new URL('../web/workspace.js',import.meta.url),'utf8');
  assert.doesNotMatch(src,/role: 'status'/);
  assert.match(src,/'aria-live': 'polite'/);
});
test('UI-C07 every writer refusal token the B02 screens can meet has plain words in all three languages', ()=>{
  const tokens=['support_expiry_outside_policy','support_lifecycle_not_configured','support_principal_not_active','support_scope_not_current_in_tenant',
    'support_self_grant','support_site_not_active','support_grant_already_revoked','support_grant_not_in_tenant','support_revocation_reason_required',
    'evidence_reference_not_in_tenant','grant_interval_not_live','grant_interval_invalid','grantee_not_current_member','self_grant_forbidden','owner_protected',
    'grantee_holds_root_grant','grant_already_revoked','owner_bootstrap_grant_protected','revocation_reason_required','self_deny_revocation_forbidden',
    'idempotency_key_reused_with_different_payload','idempotency_key_reused_by_another_actor',
    'attribute_request_invalid','attribute_type_incoherent','effective_time_not_live','attribute_scope_kind_not_allowed','attribute_type_conflict',
    'expected_version_required','stale_expected_version','attribute_version_effective_from_conflict','attribute_version_effective_from_not_later',
    'compose_request_invalid','compose_duplicate_pack_version','compose_subject_not_found','business_scope_not_current','activation_plan_not_found',
    'activation_plan_not_previewable','catalog_changed_since_compose'];
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);}
});
test('UI-C08 input kinds of B02-C: whole numbers, one value per line, ticked server rows', ()=>{
  const a={fields:[{name:'precision',type:'int',optional:true},{name:'allowed_values',type:'list',optional:true},{name:'pack_version_ids',type:'multi'},{name:'expected_version',type:'int'}]};
  const r=buildInput(a,{precision:' 2 ',allowed_values:' red \n\n blue\n',expected_version:'0'});
  assert.deepEqual(r.input,{precision:2,allowed_values:['red','blue'],pack_version_ids:[],expected_version:0});assert.deepEqual(r.missing,[]);
  assert.deepEqual(buildInput(a,{precision:'2.5',expected_version:'-1'}).missing,['precision','expected_version'],'not a whole number: asked again, never rounded');
  const b=buildInput(a,{pack_version_ids:['p1'],expected_version:'3'});
  assert.deepEqual(b.input,{pack_version_ids:['p1'],expected_version:3},'empty optional list and number left out');
  for(const s of SCREENS)for(const x of [...(s.actions??[]),...(s.list?.rowActions??[])])for(const f of x.fields??[])assert.ok(FIELD_TYPES.includes(f.type),f.name+' '+f.type);
});
test('UI-C09 every reason a profile plan can carry (043/053 compile_manifest) has plain words in all three languages', ()=>{
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);
    for(const k of ['business_not_active_with_this_profile','profile_not_published','capability_not_registered','method_version_unresolved','method_version_conflict',
      'pack_dependency_missing','pack_exclusive_conflict','pack_incompatible','pack_not_published','pack_proof_not_pass']){
      const r=l.resolve('ws.composeReason.'+k,{x:'synthetic-pack'});assert.ok(!r.missing&&!r.fallback,id+' '+k);}}
});
test('UI-C10 every writer refusal token the B03 master-data screens can meet has plain words in all three languages', ()=>{
  const tokens=['party_request_invalid','effective_time_not_live','item_request_invalid','unit_unknown','item_unknown','conversion_request_invalid',
    'conversion_exists','conversion_not_later','conversion_inverse_exists','conversion_dimension_mismatch','barcode_request_invalid','barcode_collision',
    'idempotency_key_reused_with_different_payload','idempotency_key_reused_by_another_actor'];
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);
    for(const f of ['role_key','item_kind','rounding','scheme','code','numerator'])assert.ok(l.has('ws.hint.'+f),id+' ws.hint.'+f);}
  // B03 screens add no option the writers do not take: one role per new party, no variant, alias or evidence fields
  const ops=SCREENS.filter(s=>s.group==='B03').flatMap(s=>s.actions??[]);
  assert.deepEqual(ops.find(a=>a.op==='register_party').fields.map(f=>f.name),['party_name','role_key','valid_to']);
  assert.deepEqual(ops.find(a=>a.op==='register_barcode').fields.map(f=>f.name),['item_id','code','scheme']);
});

test('UI-C11 B03-B: typed paper-form facts, held capture and duplicate branches, plain words for every refusal', ()=>{
  const d=(key,kind,x={})=>({name:'fact:'+key,type:'fact',fact:{key,kind,label_key:'synthetic.form.'+key,required:false,sensitive:false,...x}});
  const a={fields:[{name:'origin_id',type:'key'},{name:'occurred_at',type:'instant'},d('lot','KEY',{required:true}),d('qty','DECIMAL',{required:true}),
    d('count','INTEGER'),d('ok','BOOLEAN'),d('day','DATE'),d('seen','DATETIME'),d('size','ENUM',{allowed_values:['S','M']}),d('note','TEXT',{sensitive:true}),d('ref','REFERENCE')]};
  const r=buildInput(a,{origin_id:'paper-1',occurred_at:'2026-12-11T10:00','fact:lot':'LOT-1','fact:qty':'5.250','fact:count':'7','fact:ok':false,
    'fact:day':'2026-12-11','fact:seen':'2026-12-11T09:30','fact:size':'M','fact:note':'secret','fact:ref':'00000000-0000-4000-8000-000000000000'});
  assert.deepEqual(r.missing,[]);
  assert.equal(r.input.origin_id,'paper-1');assert.match(r.input.occurred_at,/^2026-12-11T10:00:00[+-]\d{2}:\d{2}$/);
  const v=Object.fromEntries(r.input.values.map(x=>[x.key,x]));
  assert.deepEqual(Object.keys(v),['lot','qty','count','ok','day','seen','size'],'a sensitive or reference fact is never sent (the writer holds both)');
  assert.deepEqual([v.lot.kind,v.lot.value],['KEY','LOT-1']);assert.deepEqual([v.qty.kind,v.qty.value],['DECIMAL','5.250'],'a decimal is sent as typed, never as a float');
  assert.equal(v.count.value,7);assert.equal(v.ok.value,false);assert.equal(v.day.value,'2026-12-11');assert.match(v.seen.value,/^2026-12-11T09:30:00[+-]\d{2}:\d{2}$/);
  assert.deepEqual(buildInput(a,{origin_id:'p',occurred_at:'2026-12-11T10:00','fact:qty':'1','fact:count':'1.5'}).missing,['fact:lot','fact:count'],
    'a required fact missing, a whole number with a fraction: asked again');
  assert.equal(buildInput(a,{origin_id:'p',occurred_at:'2026-12-11T10:00','fact:lot':'L','fact:qty':'1'}).input.values.length,2,'empty optional facts are left out');
  assert.ok(FIELD_TYPES.includes('fact'));
  const forms=SCREENS.find(s=>s.id==='forms'),dups=SCREENS.find(s=>s.id==='duplicates'),open=SCREENS.find(s=>s.id==='openings');
  const capture=forms.list.rowActions.find(x=>x.op==='capture_occurrence');
  assert.deepEqual(capture.fields.map(f=>f.name),['origin_id','occurred_at'],'no evidence field: capture evidence is held');
  const row={id:'f1',form_hash:'a'.repeat(64),can_capture:true,fields:[{key:'lot',kind:'KEY',label_key:'x',required:true,sensitive:false}]};
  assert.deepEqual(capture.fill(row),{form_version_id:'f1',form_hash:'a'.repeat(64)});assert.deepEqual(capture.facts(row).map(f=>f.name),['fact:lot']);
  assert.equal(capture.when({...row,can_capture:false}),false,'no capture row action where the server says capture is not possible');
  const resolve=dups.list.rowActions.find(x=>x.op==='resolve_duplicate');
  assert.deepEqual(resolve.fields.map(f=>f.name),['reason','confirm']);assert.deepEqual(resolve.fill({id:'c1'}),{dedup_case_id:'c1',decision:'SAME_OCCURRENCE'});
  assert.equal(resolve.when({state:'OPEN',can_resolve:false}),false);assert.equal(resolve.when({state:'RESOLVED',can_resolve:true}),false);
  assert.deepEqual(open.actions.map(x=>x.op),['stage_opening','approve_opening','register_identity_crosswalk']);
  for(const x of open.actions)assert.equal(CONSOLE_OPS[x.op].outcome,'HELD',x.op+' held');
  const tokens=['capture_request_invalid','form_version_unknown','occurred_at_in_future','form_not_in_force','form_superseded','capture_form_mismatch',
    'form_action_not_allowed','capture_facts_invalid','occurrence_origin_conflict','occurrence_origin_captured_by_another_actor','dedup_request_invalid',
    'dedup_case_unknown','dedup_case_not_open','dedup_decision_not_resolving'];
  const holds=['CAPTURE_SENSITIVE_FACT_HELD','CAPTURE_REFERENCE_NOT_ADMITTED','DEDUP_EVIDENCE_PAIR_NOT_ADMITTED','DEDUP_DECISION_NOT_PROVEN'];
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);
    for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);for(const k of holds)assert.ok(l.has('ws.hold.'+k),id+' ws.hold.'+k);
    for(const k of ['TEXT','KEY','ID','DECIMAL','INTEGER','BOOLEAN','DATE','DATETIME','ENUM','REFERENCE'])assert.ok(l.has('ws.factKind.'+k),id+' ws.factKind.'+k);
    for(const k of ['factSensitive','factReference','optional','captureList','formLabel.synthetic.form.lot','formLabel.synthetic.form.qty'])assert.ok(l.has('ws.'+k),id+' ws.'+k);
    for(const x of [...forms.extraLists,...[dups.list,forms.list,open.list]])for(const f of x.fields)assert.ok(l.has('ws.field.'+f),id+' ws.field.'+f);
    for(const f of ['origin_id','occurred_at'])assert.ok(l.has('ws.hint.'+f),id+' ws.hint.'+f);}
});

// UI-00 (MC04 2026-12-11 §7/§8): DEMO-ENV-r1 from the server row only, confirmation of what cannot be undone, offline words, no hidden route.
test('UI-C12 UI-00: DEMO environment only from every ruled server field; confirm tick; offline words; every server op is on a screen', ()=>{
  const demo={environment_kind:'DEMO',synthetic_scope:true,production_allowed:false,outbound_allowed:false,operational_activation:false};
  assert.equal(isDemoEnvironment(demo),true);
  for(const [k,v] of [['environment_kind','UNVERIFIED'],['synthetic_scope',false],['production_allowed',true],['outbound_allowed',true],['operational_activation',true],['environment_kind',undefined]])
    assert.equal(isDemoEnvironment({...demo,[k]:v}),false,k);
  assert.equal(isDemoEnvironment(null),false);assert.equal(isDemoEnvironment({synthetic:true}),false,'the old flag alone is not the ruled marker');
  // confirm: required, never sent
  const a={fields:[{name:'reason',type:'text'},{name:'confirm',type:'confirm'}]};
  assert.deepEqual(buildInput(a,{reason:'gone'}),{input:{reason:'gone'},missing:['confirm']});
  assert.deepEqual(buildInput(a,{reason:'gone',confirm:'yes'}).missing,['confirm'],'only a real tick counts');
  assert.deepEqual(buildInput(a,{reason:'gone',confirm:true}),{input:{reason:'gone'},missing:[]});
  // every revoking or merging row action asks for the tick
  const row=op=>SCREENS.flatMap(x=>x.list?.rowActions??[]).find(r=>r.op===op);
  for(const op of ['revoke_authority','revoke_support','resolve_duplicate'])assert.ok(row(op).fields.some(f=>f.type==='confirm'),op);
  for(const k of ['ws.demoMark','ws.demo','ws.envUnverified','ws.envUnverifiedWhy','ws.envUnverifiedAction','ws.offline','ws.offlineNotSent','ws.field.confirm','ws.hold.ENVIRONMENT_NOT_DEMO'])
    for(const p of PROFILE_IDS){const r=createLanguage(bundle,p).resolve(k,{});assert.ok(!r.missing&&!r.fallback,`${p}:${k}`);}
  // no hidden route: every op the server route serves is reached from a screen (its read, a lookup, a pick list, an action or a row action)
  const used=new Set(['status','my_authority']);
  for(const x of SCREENS){if(x.read)used.add(x.read);
    if(x.lookup){
      const spec=CONSOLE_OPS[x.lookup.op];
      assert.equal(spec?.kind,'read');
      assert.deepEqual(x.lookup.fields.map(f=>f.name).sort(),Object.keys(spec.fields).sort());
      used.add(x.lookup.op);
    }
    for(const a of [...(x.actions??[]),...(x.list?.rowActions??[]),...(x.extraLists??[]).flatMap(l=>l.rowActions??[])]){used.add(a.op);for(const f of a.fields??[])if(f.source?.read)used.add(f.source.read);}}
  assert.deepEqual(Object.keys(CONSOLE_OPS).filter(k=>!used.has(k)),[],'every console op is on a screen');
  assert.deepEqual([...used].filter(k=>!CONSOLE_OPS[k]),[],'every screen op is a console op');
});

test('UI-C13 MC04 UI acceptance: the coverage manifest is current and every route op has a screen, words in three languages and a test', async()=>{
  const {execFileSync}=await import('node:child_process');
  const out=execFileSync(process.execPath,[new URL('../ui/tools/coverage.mjs',import.meta.url).pathname,'--check'],{encoding:'utf8'});
  const t=JSON.parse(out);assert.equal(t.covered,t.ops);
});

test('UI-C14 money steps: a C1E01 enforcement refusal is "not approved" with its key, and every S11 and review refusal has plain words', async()=>{
  const {classifyRefusal}=await import('../src/workspace-console-route.ts');
  const e=Object.assign(new Error('enforcement_held:APPROVAL_INVALID'),{code:'C1E01'});
  assert.deepEqual(classifyRefusal(e),{status:409,body:{code:'not_approved',reason:'APPROVAL_INVALID',effect_refs:[]}});
  assert.deepEqual(refusalMessage(409,{code:'not_approved',reason:'APPROVAL_INVALID'}),{key:'ws.err.not_approved',reason:'APPROVAL_INVALID'});
  const odd=Object.assign(new Error('enforcement_held: something else'),{code:'C1E01'});
  assert.equal(classifyRefusal(odd).body.reason,null,'only a key is passed on, never other text');
  const holds=['APPROVAL_INVALID','APPROVAL_REQUIRED','CURRENCY_MISMATCH','NOT_ENFORCED','SOURCE_MISSING','ACTION_NOT_MONETARY','INPUT_INVALID','B04_NOT_ON_CANONICAL'];
  const reasons=['budget_envelope_unknown','commitment_unknown','commitment_not_reserved','credit_policy_review_invalid','currency_not_budget','currency_not_entity_base',
    'headroom_insufficient','publish_budget_request_invalid','publish_credit_policy_request_invalid','release_commitment_request_invalid','reserve_headroom_request_invalid',
    'request_payload_mismatch','route_version_mismatch','reviewer_not_independent','reviewer_already_decided','review_window_closed','request_not_reviewable','review_stage_unavailable'];
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);
    for(const k of holds)assert.ok(l.has('ws.hold.'+k),id+' ws.hold.'+k);for(const k of reasons)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);}
});

test('UI-C15 B02-E business and sites: every refusal token the hierarchy and site writers raise has plain words in all three languages', async()=>{
  const {readdirSync}=await import('node:fs');
  const dir=new URL('../migrations/',import.meta.url),files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  const body=fn=>{let last=null;for(const f of files){const s=readFileSync(new URL(f,dir),'utf8');let i=-1;
    while((i=s.indexOf('FUNCTION api.'+fn+'(',i+1))>=0){const e=s.indexOf('\nCREATE ',i+10);last=s.slice(i,e<0?s.length:e);}}
    assert.ok(last,'writer '+fn+' found');return last;};
  const fns=['provision_legal_entity','provision_business','_provision_business','configure_location','_create_location','transition_business_lifecycle',
    'command_create_site','create_site','command_pause_site','command_resume_site','command_close_site','_site_event','_tenant_artifact','_live_instant'];
  const tokens=new Set();
  for(const fn of fns)for(const m of body(fn).matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_%]+)'/g)){
    const t=m[1];if(!t.endsWith('_%')){tokens.add(t);continue;}
    const opts=t.startsWith('site_')?['pause','resume','close']:['pause','resume','archive'];for(const o of opts)tokens.add(t.slice(0,-1)+o);}
  assert.ok(tokens.size>=30,'tokens found: '+tokens.size);
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);}
  // The screen's own read is said once when refused (UI-F16), and the hierarchy ops are on the business screen.
  const s=SCREENS.find(x=>x.id==='business');assert.equal(s.read,'hierarchy');
  const ops=new Set([...(s.actions??[]),...(s.list.rowActions??[]),...s.extraLists.flatMap(x=>x.rowActions??[])].map(a=>a.op));
  for(const op of ['provision_legal_entity','provision_business','transition_business_lifecycle','create_site','configure_location','pause_site','resume_site','close_site'])
    assert.ok(ops.has(op)&&CONSOLE_OPS[op]?.outcome==='SUPPORTED',op);
});

test('UI-C16 B02-F members and reviewer roles: every refusal token of AddMember, RegisterRoleKey and AssignRoleKey has plain words', async()=>{
  const {readdirSync}=await import('node:fs');
  const dir=new URL('../migrations/',import.meta.url),files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  const tokens=new Set();
  for(const fn of ['add_member','register_role_key','assign_role_key']){let last=null;
    for(const f of files){const s=readFileSync(new URL(f,dir),'utf8');let i=-1;while((i=s.indexOf('FUNCTION api.'+fn+'(',i+1))>=0){const e=s.indexOf('\nCREATE ',i+10);last=s.slice(i,e<0?s.length:e);}}
    assert.ok(last,fn);for(const m of last.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]+)'/g))tokens.add(m[1]);}
  tokens.delete('self_role_assignment_forbidden');   // 42501: "not allowed" (classifyRefusal passes no reason for 42501)
  assert.ok(tokens.size>=13,'tokens found: '+tokens.size);
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);}
  const s=SCREENS.find(x=>x.id==='roles');assert.equal(s.read,'roles');
  assert.ok(SCREENS.find(x=>x.id==='staff').actions.some(a=>a.op==='add_member'),'AddMember on the staff screen');
});

test('UI-C17 B02-G devices: every refusal token of EnrollDevice and RevokeDevice has plain words; the screen fills the holder from the server', async()=>{
  const {readdirSync}=await import('node:fs');
  const dir=new URL('../migrations/',import.meta.url),files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  const tokens=new Set();
  for(const fn of ['enroll_device','revoke_device']){let last=null;
    for(const f of files){const s=readFileSync(new URL(f,dir),'utf8');let i=-1;while((i=s.indexOf('FUNCTION api.'+fn+'(',i+1))>=0){const e=s.indexOf('\nCREATE ',i+10);last=s.slice(i,e<0?s.length:e);}}
    assert.ok(last,fn);for(const m of last.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]+)'/g))tokens.add(m[1]);}
  assert.ok(tokens.size>=8,'tokens found: '+tokens.size);
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);
    for(const v of ['PRESERVED_FOR_REVIEW','NOT_CLAIMED'])assert.ok(l.has('ws.value.'+v),id+' ws.value.'+v);}
  const s=SCREENS.find(x=>x.id==='devices');assert.equal(s.read,'devices');
  const enroll=s.extraLists[0].rowActions.find(a=>a.op==='enroll_device');
  assert.deepEqual(enroll.fill({kind:'SELF',principal_id:'p-1'}),{principal_id:'p-1'},'the holder comes from the server row, not a typed field');
  assert.ok(!enroll.fields.some(f=>f.name==='principal_id'),'no person field to type');
  assert.ok(s.list.rowActions.find(a=>a.op==='revoke_device').fields.some(f=>f.type==='confirm'),'ending a device needs the tick');
});

test('UI-C18 B02-H where I work: every refusal token of SwitchContext, ResolveScope and GrantAuthority has plain words; places and grants are filled from the server', async()=>{
  const {readdirSync}=await import('node:fs');
  const dir=new URL('../migrations/',import.meta.url),files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
  const tokens=new Set();
  for(const fn of ['switch_context','resolve_scope','grant_authority']){let last=null;
    for(const f of files){const s=readFileSync(new URL(f,dir),'utf8');let i=-1;while((i=s.indexOf('FUNCTION api.'+fn+'(',i+1))>=0){const e=s.indexOf('\nCREATE ',i+10);last=s.slice(i,e<0?s.length:e);}}
    assert.ok(last,fn);for(const m of last.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]+)'/g))tokens.add(m[1]);}
  // 42501 refusals: "not allowed" (classifyRefusal passes no reason for 42501)
  for(const k of ['authority','self_grant_forbidden','owner_protected','delegation_requires_parent_holder','delegator_denied'])tokens.delete(k);
  assert.ok(tokens.size>=20,'tokens found: '+tokens.size);
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);
    for(const f of ['ROOT_ALLOW_FACT','ANCESTOR_GRANT_NOT_INHERITED','NO_CURRENT_GRANT','DENY_FACT'])assert.ok(l.has('ws.value.reason_code.'+f),id+' reason_code '+f);}
  const s=SCREENS.find(x=>x.id==='workplace');assert.equal(s.read,'work_context');
  const places=s.extraLists.find(x=>x.heading==='ws.places'),grants=s.extraLists.find(x=>x.heading==='ws.myGrants');
  assert.deepEqual(places.rowActions.find(a=>a.op==='switch_context').fill({kind:'PLACE',scope_id:'s',entity_id:'e',business_id:'b',site_id:'x',location_id:null}),{entity_id:'e',business_id:'b',site_id:'x'});
  assert.ok(!places.rowActions.find(a=>a.op==='check_scope').fields.some(f=>/amount|currency/.test(f.name)),'no amount field (the writer holds amount resolution)');
  assert.deepEqual(grants.rowActions[0].fill({id:'g',action_key:'SwitchContext',scope_id:'s'}),{parent_grant_id:'g',action_key:'SwitchContext',place_id:'s'});
});

test('UI-C19 UI-B04-S1 books (PROVISIONAL): refusal words, dates, and approvals used only as approved', async()=>{
  const {readdirSync}=await import('node:fs');
  // The S1 writers' refusal tokens (067, b04/workspace af3476a). Where 067 is in the checkout the list is read from it; on canonical (no 067)
  // the list below is the one the screen ships words for.
  const S1=['define_fiscal_period_request_invalid','fiscal_period_entity_unknown','fiscal_period_overlap','request_already_adopted','review_not_an_approval',
    'publish_chart_of_accounts_request_invalid','account_plan_entity_unknown','account_definition_unknown','account_definition_not_a_chart',
    'account_definition_scope_mismatch','account_definition_not_current','account_definition_bytes_altered','account_definition_invalid',
    'chart_revision_not_next','chart_revision_changes_account'];
  const dir=new URL('../migrations/',import.meta.url),f067=readdirSync(dir).find(f=>/^067_.*\.sql$/.test(f));
  const tokens=new Set(S1);
  if(f067){const s=readFileSync(new URL(f067,dir),'utf8');
    for(const fn of ['define_fiscal_period','publish_chart_of_accounts']){const i=s.indexOf('FUNCTION api.'+fn+'(');if(i<0)continue;
      const e=s.indexOf('\nCREATE ',i+10);for(const m of s.slice(i,e<0?s.length:e).matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]+)[':]/g))tokens.add(m[1]);}}
  for(const id of PROFILE_IDS){const l=createLanguage(bundle,id);for(const k of tokens)assert.ok(l.has('ws.reason.'+k),id+' ws.reason.'+k);
    for(const v of ['ASSET','LIABILITY','EQUITY','INCOME','EXPENSE','ADOPTED'])assert.ok(l.has('ws.value.'+v),id+' '+v);}
  assert.ok(FIELD_TYPES.includes('date'));
  assert.equal(buildInput({fields:[{name:'starts_on',type:'date'}]},{starts_on:'2027-01-01'}).input.starts_on,'2027-01-01');
  assert.deepEqual(buildInput({fields:[{name:'starts_on',type:'date'}]},{starts_on:'01/01/2027'}).missing,['starts_on']);
  const s=SCREENS.find(x=>x.id==='b04_ledger');assert.equal(s.read,'b04_books');assert.ok(s.provisional);
  const ap=s.extraLists.find(x=>x.heading==='ws.approvals'),use=ap.rowActions.find(a=>a.op==='b04_define_fiscal_period'),pub=ap.rowActions.find(a=>a.op==='b04_publish_chart_of_accounts');
  const row={kind:'APPROVAL',action_key:'DefineFiscalPeriod',state:'APPROVED',used:false,mine:true,review_id:'r',entity_id:'e',starts_on:'2027-01-01',ends_on:'2027-01-31'};
  assert.ok(use.when(row));assert.ok(!use.when({...row,mine:false}),'only the requester');assert.ok(!use.when({...row,used:true}),'once');
  assert.deepEqual(use.fill(row),{entity_id:'e',starts_on:'2027-01-01',ends_on:'2027-01-31',review_id:'r'});assert.equal(use.fields.length,0,'nothing typed');
  assert.deepEqual(pub.fill({...row,action_key:'PublishChartOfAccounts',revision:'0',definition_id:'d',effective_from:'2027-01-01'}),
    {entity_id:'e',revision:0,account_definition_ref:'d',effective_from:'2027-01-01',review_id:'r'});
  assert.equal(pub.fields.length,0);
  assert.ok(s.actions.some(a=>a.op==='b04_register_chart_definition'),'registering a chart is shown (HELD)');
});

test('UI-C20 MC04-UI001-01 request and review words, version, held paths and confirmations',()=>{
  const keys=['screen.requests','intro.requests','lapsedRequests'];
  for(const [group,names] of Object.entries({
    op:'withdraw_request expire_request return_request adopt_request review_return review_acknowledge',
    field:'window_passed decision_reason transition transition_id request_id version state approvals required valid_until',
    value:'RETURNED RETURN ACKNOWLEDGE WITHDRAW EXPIRE WITHDRAWN EXPIRED',
    hold:'REVIEWER_RETURNS_REQUEST ADOPTED_BY_ITS_OWN_STEP',
    reason:'request_transition_invalid request_transition_not_allowed request_not_expired request_withdrawn request_expired'
  })) for(const name of names.split(' '))keys.push(group+'.'+name);
  for(const p of PROFILE_IDS){
    const lang=createLanguage(bundle,p);
    const missing=keys.filter(k=>{const r=lang.resolve('ws.'+k,{});return r.missing||r.fallback;});
    assert.deepEqual(missing,[],p+' needs direct words');
  }
  const s=SCREENS.find(x=>x.id==='requests'),review=SCREENS.find(x=>x.id==='reviews');
  for(const f of ['version','state','approvals','required','valid_until','window_passed','decision_reason'])assert.ok(s.list.fields.includes(f),f);
  for(const a of [...s.list.rowActions,...s.extraLists[0].rowActions,...review.list.rowActions]){
    assert.ok(buildInput(a,{confirm:true,reason:' '}).missing.includes('reason'));
    if(['withdraw_request','expire_request','review_return'].includes(a.op)){
      assert.deepEqual(buildInput(a,{reason:'test'}).missing,['confirm']);
      assert.deepEqual(buildInput(a,{reason:'test',confirm:true}).input,{reason:'test'});
    }
    if(a.op==='expire_request')assert.equal(a.when({window_passed:false,can_withdraw:true}),false);
  }
  for(const op of ['return_request','adopt_request'])assert.equal(CONSOLE_OPS[op].outcome,'HELD');
});

test('MC04-UI002-03/05 native configuration keys, words and no command or private helper',()=>{
  const spec=CONSOLE_OPS.resolve_effective_configuration;
  assert.equal(spec?.kind,'read');
  assert.equal(spec.action,'ResolveEffectiveConfiguration');
  const source=readFileSync(new URL('../migrations/055_configuration_engine.sql',import.meta.url),'utf8');
  const keys=source.split('CREATE FUNCTION api.resolve_effective_configuration(')[1].split('keys text[] := ARRAY[')[1].split('];')[0];
  assert.deepEqual(spec.fields.setting_key,[...keys.matchAll(/'([^']+)'/g)].map(m=>m[1]));
  assert.ok(Object.keys(CONSOLE_OPS).every(op=>!op.startsWith('_')));
  for(const p of PROFILE_IDS){
    const lang=createLanguage(bundle,p);
    for(const [group,words] of Object.entries({
      op:'resolve_effective_configuration',field:'setting_key selectors as_of definition_version policy_epoch reason_keys effective_value_ref origin_scope_ref',
      value:'ACTIVE INHERITED HELD UNKNOWN BLOCKED UNSUPPORTED NO_CURRENT_EFFECT NO_SOURCE_ROW_AT_AS_OF TRACKING_MANDATORY_SOURCE_ABSENT SETTING_FAMILY_NOT_BUILT_IN_G',
      reason:'configuration_request_invalid configuration_selector_unknown configuration_scope_kind_not_allowed configuration_selector_unsupported',
      hold:'RESOLVE_HISTORICAL_VIEW_HELD'
    }))for(const word of words.split(' ')){
      const k='ws.'+group+'.'+word,r=lang.resolve(k,{});
      assert.ok(!r.missing&&!r.fallback,p+' '+k);
    }
  }
});

test('MC04-UI003-04 evidence records only a confirmed intent and keeps the other branches held',()=>{
  const s=SCREENS.find(x=>x.id==='evidence');
  assert.deepEqual(s.authority,['OpenEvidenceIntent']);
  const form=s.actions.find(x=>x.op==='open_evidence_intent');
  const input={intent_kind:'RULE_DEFINITION',intent_key:'proof',target_key:'APPROVAL',version_key:'r1',
    target_digest:'0'.repeat(64),expires_at:'2030-03-01T14:00'};
  const built=buildInput(form,{...input,scope_id:'wrong',artifact:'never'});
  assert.deepEqual(built.missing,['confirm']);
  assert.deepEqual(built.input,{...input,expires_at:localInstant(input.expires_at)});
  for(const op of ['register_evidence_artifact','open_opening_intent','open_other_rule_intent']){
    assert.ok(s.actions.some(a=>a.op===op));assert.equal(CONSOLE_OPS[op].outcome,'HELD');
  }
  for(const lang of PROFILE_IDS)for(const key of ['ws.intentRecorded','ws.intentReplay','ws.field.intent_id','ws.field.intent_expiry',
    'ws.value.CAPABILITY_BLUEPRINT','ws.value.RULE_DEFINITION','ws.value.state.RECORDED','ws.reason.evidence_intent_expiry_not_future'])
    assert.ok(createLanguage(bundle,lang).has(key),key);
});

test('MC04-UI004-05 scoped projection is a read with translated coverage states and no publication controls',()=>{
  const screen=SCREENS.find(s=>s.id==='projections');
  assert.deepEqual(screen.authority,['ReadScopedProjection']);
  assert.equal(screen.lookup.op,'read_scoped_projection');
  assert.equal(screen.actions,undefined);
  assert.equal(CONSOLE_OPS[screen.lookup.op].kind,'read');
  for(const lang of PROFILE_IDS){
    const l=createLanguage(bundle,lang);
    for(const key of ['ws.value.NO_METRIC_DEFINITION','ws.field.source_watermark','ws.hold.PROJECTION_NOT_INTEGRATED',
      'ws.hold.PROJECTION_READ_NOT_BUILT','ws.field.projection_key','ws.field.page_size',
      ...['UNKNOWN','HELD','COMPLETE','PARTIAL'].map(k=>'ws.value.coverage_state.'+k)])assert.ok(l.has(key),key);
  }
});

test('MC04-UI02-R01 projection reasons are distinct and localized without fallback',()=>{
  const reasons=['NO_METRIC_DEFINITION','NO_SNAPSHOT','TRACKING_MANDATORY_SOURCE_ABSENT',
    'NO_ELIGIBLE_SET','REQUIRED_SOURCE_NOT_COVERED','PROJECTION_READ_NOT_BUILT'];
  for(const profile of PROFILE_IDS){
    const l=createLanguage(bundle,profile);
    const text=reasons.map(reason=>{
      const r=l.resolve('ws.value.'+reason,{});
      assert.ok(!r.missing&&!r.fallback&&r.text.trim()&&!r.text.includes(reason),profile+' '+reason);
      if(profile!=='EN')assert.match(r.text,/\p{Script=Bengali}/u);
      return r.text;
    });
    assert.equal(new Set(text).size,reasons.length);
    assert.doesNotMatch(l.t('ws.value.coverage_state.PARTIAL'),/কিছু তথ্য পাওয়া গেছে/);
  }
});

test('MC04-UI02-R01 show the actual zero eligible count only when supplied, preserve a zero numerator',async()=>{
  const {projectionDetails}=await import('../web/workspace.js');
  const missing={coverage_state:'UNKNOWN',eligible_count:null,covered_count:null,unknown_count:null,
    coverage_ratio:null,source_watermark:'1797114657680149#0'};
  assert.deepEqual(projectionDetails(missing),[['source_watermark','1797114657680149#0']]);
  assert.deepEqual(projectionDetails({...missing,eligible_count:0,covered_count:0,unknown_count:0}),
    [['eligible_count','0'],['source_watermark','1797114657680149#0']]);
  assert.deepEqual(projectionDetails({...missing,coverage_state:'PARTIAL',eligible_count:5,covered_count:0,
    unknown_count:5,coverage_ratio:{numerator:0,denominator:5}}),[
    ['eligible_count','5'],['covered_count','0'],['unknown_count','5'],['coverage_ratio','0 / 5'],['source_watermark','1797114657680149#0']]);
});

test('UI-PAPER-INTEGER-01 safe integer facts use exact supported numeric values', () => {
  const action = {fields: [{name: 'fact:count', type: 'fact', fact: {key: 'count', kind: 'INTEGER', required: true, sensitive: false}}]};
  for (const raw of ['1000000000000000', '-1000000000000000', '9007199254740991', '-9007199254740991']) {
    const result = buildInput(action, {'fact:count': raw});
    assert.deepEqual(result.missing, []);
    assert.equal(BigInt(JSON.parse(JSON.stringify(result.input.values[0])).value), BigInt(raw));
  }
});

test('UI-PAPER-INTEGER-02 unsafe and malformed facts remain unsent inputs', () => {
  const action = {fields: [{name: 'fact:count', type: 'fact', fact: {key: 'count', kind: 'INTEGER', required: true, sensitive: false}}]};
  for (const raw of ['9007199254740992', '9007199254740993', '-9007199254740992', '999999999999999999', '1.5', '1e3']) {
    const result = buildInput(action, {'fact:count': raw});
    assert.deepEqual(result.missing, ['fact:count']);
    assert.equal(result.input.values, undefined);
  }
});

test('UI-PAPER-INTEGER-03 invalid integer guidance is localized and distinct from required input', () => {
  for (const profile of PROFILE_IDS) {
    const lang = createLanguage(bundle, profile);
    const invalid = lang.resolve('ws.invalidInteger', {fields: 'count'});
    const required = lang.resolve('ws.missing', {fields: 'count'});
    assert.equal(invalid.missing, false);
    assert.equal(invalid.fallback, false);
    assert.match(invalid.text, /-9007199254740991/);
    assert.match(invalid.text, /9007199254740991/);
    assert.ok(invalid.text.includes('count'));
    assert.notEqual(invalid.text, required.text);
  }
});
