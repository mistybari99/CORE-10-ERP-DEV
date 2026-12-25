// UI thread (ui/workspace): browser-side helpers of the workspace screens and their catalog. No business rule is tested here because the
// browser holds none: these checks cover input shaping, idempotency keys, refusal wording and that every shown control has its words.
import {APP_FIELD_WORDS,APP_PLACEMENTS,servedScreens} from '../web/app-placements.js';
import {APP_LEDGER_SCREENS,MENU,opState,screenOps} from '../web/app-main.js';
import {APP_REQUEST_SCREEN} from '../web/app-actions.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {validateBundle,createLanguage,PROFILE_IDS} from '../web/language.js';
import {SCREENS,buildInput,localInstant,attemptKey,refusalMessage,NOW,FIELD_TYPES,isDemoEnvironment,shownScreens,readsToLoad,menuGroups} from '../web/workspace.js';
import {CONSOLE_OPS,CONSOLE_SCREENS} from '../src/workspace-console-route.ts';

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
  assert.equal(localInstant('2026-02-30T10:00')!==null,true,'calendar normalisation is the server\'s job; shape only here');
  assert.equal(localInstant('10:00'),null);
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
  assert.equal(refusalMessage(413,{code:'request_too_large'}).key,'ws.err.request_too_large');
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
  // approve_opening opened with its own migration (C-22, 122); staging through 064 and the crosswalk stay held
  for(const x of open.actions)assert.equal(CONSOLE_OPS[x.op].outcome,x.op==='approve_opening'?'SUPPORTED':'HELD',x.op);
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
  // The old console is frozen (#168): an op it never had is on the app. The list alone proves nothing, so every place of a served op is
  // checked against the app's own objects. The app lists every command with a design action of the screen, form or no form, so the action is
  // hidden here: the app has to name the op itself. Boards, stock reports and the pick lists of other forms have no exported link yet: they
  // are refused until the app exports one.
  assert.doesNotMatch(readFileSync(new URL('../web/app-placements.js',import.meta.url),'utf8'),/^\s*import\b|\bimport\s*\(/m,'the placements are data only');
  assert.equal(new Set(APP_PLACEMENTS.map(p=>p.op)).size,APP_PLACEMENTS.length,'one entry for each op');
  const catalog={ops:CONSOLE_OPS,screens:Object.fromEntries(Object.entries(CONSOLE_SCREENS).map(([id,s])=>[id,{...s,ops:Object.keys(s.ops)}]))};
  for(const p of APP_PLACEMENTS)if(CONSOLE_OPS[p.op]){
    const spec=CONSOLE_OPS[p.op];
    assert.ok(p.menu.length,p.op+': no screen');
    if(spec.outcome==='SUPPORTED')assert.equal(opState(catalog,p.op),'LIVE',p.op+': the app does not open it');
    // words: its own title, and for a command the label of every field but the business and the entity, which come from the chosen place
    assert.ok(p.words.length&&(p.as!=='task'||['ws.op.'+p.op,'ap.read.'+p.op,'ap.report.'+p.op,'ap.design.'+spec.action].some(k=>p.words.includes(k))),p.op+': its title is not in words');
    if(spec.kind==='command')for(const f of Object.keys(spec.fields??{}).filter(f=>!['business_id','entity_id'].includes(f)))
      for(const k of (APP_FIELD_WORDS[p.op]?.[f]??'ws.field.'+f).split(' '))assert.ok(p.words.includes(k),`${p.op}: no label for ${f}`);
    const named={...catalog,ops:{...CONSOLE_OPS,[p.op]:{...spec,action:null}}};
    if(p.as!=='task')assert.equal(CONSOLE_OPS[p.op].kind,'read',p.op+': a command is a task, never '+p.as);
    for(const id of p.menu){
      const row=MENU.find(r=>r.id===id);
      assert.ok(row,`${p.op}: the app has no screen ${id}`);
      assert.ok(p.as==='task'?screenOps(named,row).includes(p.op)||APP_LEDGER_SCREENS.some(s=>s.id===id&&s.read===p.op)
        :p.as==='choices'&&APP_REQUEST_SCREEN.id===id&&APP_REQUEST_SCREEN.optionsOp===p.op,`${p.op}: the app does not reach it as ${p.as} on ${id}`);
    }
    used.add(p.op);
  }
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

// ---- M1b Owner preview rule: the browser shows only what the server's catalog lists; it decides nothing itself.
const sorted=ops=>Object.fromEntries(Object.entries(ops).map(([k,v])=>[k,[...v].sort()]));
test('PV-C01 the server screen index is exactly the screens, reads, lookups, commands and feeding reads of the browser registry',()=>{
  // What the app needs beyond the frozen console, limited to the ops this server has. An id the console also has is an addition to it.
  const app=servedScreens(CONSOLE_OPS),own=new Set(SCREENS.map(s=>s.id));
  // and only groups the app really looks for: a name in a comment does not count
  const web=new URL('../web/',import.meta.url);
  const code=readdirSync(web).filter(f=>/^app-.*\.js$/.test(f)&&!['app-text.js','app-placements.js'].includes(f))
    .map(f=>readFileSync(new URL(f,web),'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replace(/(^|[^:])\/\/.*$/gm,'')).join('\n');
  for(const id of Object.keys(app))assert.ok(id===APP_REQUEST_SCREEN.source||new RegExp(`\\.screens\\??\\.${id}\\b`).test(code),'the app looks for the group '+id);
  for(const s of SCREENS){
    const every=[...(s.actions??[]),...(s.list?.rowActions??[]),...(s.extraLists??[]).flatMap(x=>x.rowActions??[])];
    const ops={};
    for(const a of every)ops[a.op]=[...new Set([...(ops[a.op]??[]),...(a.fields??[]).map(f=>f.source?.read).filter(Boolean)])].sort();
    const want={group:s.group,...(s.read?{read:s.read}:{}),...(s.link?{link:true}:{}),...(s.always?{always:true}:{}),...(s.lookup?{lookup:s.lookup.op}:{}),...(s.authority?{authority:s.authority}:{}),ops};
    if(app[s.id]){assert.equal(app[s.id].group,s.group,s.id);assert.ok(!app[s.id].read||app[s.id].read===s.read,s.id+': one list');for(const a of app[s.id].authority)assert.ok(Object.keys(app[s.id].ops).some(op=>CONSOLE_OPS[op].action===a),s.id+': no app op needs '+a);assert.deepEqual(Object.keys(app[s.id].ops).filter(op=>Object.hasOwn(ops,op)),[],s.id+': the app cannot replace what the console expects');want.authority=[...app[s.id].authority,...(want.authority??[])];Object.assign(want.ops,sorted(app[s.id].ops));}
    const got=CONSOLE_SCREENS[s.id];
    assert.ok(got,s.id);
    assert.deepEqual({...got,ops:Object.fromEntries(Object.entries(got.ops).map(([k,v])=>[k,[...v].sort()]))},want,s.id);
  }
  const extra=Object.entries(app).filter(([id])=>!own.has(id));
  for(const [id,want] of extra)assert.deepEqual({...CONSOLE_SCREENS[id],ops:sorted(CONSOLE_SCREENS[id]?.ops??{})},{...want,ops:sorted(want.ops)},id);
  assert.deepEqual(Object.keys(CONSOLE_SCREENS).sort(),[...own,...extra.map(([id])=>id)].sort());
});
test('PV-C02 nothing is shown before the server catalog arrives; only the screens, commands, lookups and facts it lists are shown',()=>{
  assert.deepEqual(shownScreens(null),[]);
  assert.deepEqual(shownScreens({ops:{}}),[],'a catalog without a screen list shows nothing');
  const catalog={visibility:'RELEASED_ONLY',ops:{status:{kind:'read',outcome:'SUPPORTED'},parties:{kind:'read',outcome:'SUPPORTED'},register_party:{kind:'command',outcome:'SUPPORTED'}},
    screens:{overview:{group:'B02',ops:[],lookup:false,authority:[]},parties:{group:'B03',ops:['register_party'],lookup:false,authority:['RegisterParty']},
      nonexistent:{group:'B04',ops:['x'],lookup:false,authority:[]}}};
  const shown=shownScreens(catalog);
  assert.deepEqual(shown.map(x=>x.screen.id),['overview','parties'],'registry order; an id the browser does not know is ignored');
  const p=shown[1];
  assert.deepEqual(p.actions.map(a=>a.op),['register_party'],'held branches of the screen are not shown');
  assert.deepEqual(p.rowActions,[]);assert.deepEqual(p.authority,['RegisterParty']);assert.equal(p.lookup,false);
  assert.equal(shown.some(x=>x.screen.group==='B04'),false);
  // a screen listed with an op that is not one of its own commands does not gain that button
  const forged=shownScreens({...catalog,screens:{parties:{group:'B03',ops:['register_party','grant_authority'],lookup:false,authority:[]}}});
  assert.deepEqual(forged[0].actions.map(a=>a.op),['register_party']);
  // local (ALL) catalogs list every screen with every op: the HELD ones are shown disabled, as before
  const all={visibility:'ALL',ops:{},screens:Object.fromEntries(SCREENS.map(s=>[s.id,{group:s.group,ops:[...(s.actions??[]),...(s.list?.rowActions??[]),
    ...(s.extraLists??[]).flatMap(x=>x.rowActions??[])].map(a=>a.op),lookup:!!s.lookup,authority:s.authority??[]}]))};
  const everything=shownScreens(all);
  assert.equal(everything.length,SCREENS.length);
  for(const x of everything){assert.equal(x.actions.length,(x.screen.actions??[]).length,x.screen.id);assert.deepEqual(x.authority,x.screen.authority??[],x.screen.id);}
});

// M1b P1 rework (Owner, 2026-12-14 02:00 Asia/Dhaka): the overview stays visible, but a read the server did not list (it does not answer for
// this person here) is neither requested nor drawn; the authority facts are asked only when my_authority is listed. Local (ALL) is unchanged.
test('PV-C03 a released catalog that lists the overview but not its status read: no status request, no list card; ALL keeps every read',()=>{
  const screens={overview:{group:'B02',ops:[],lookup:false,authority:[]},approval:{group:'B02',ops:[],lookup:false,authority:[]}};
  const bare={visibility:'RELEASED_ONLY',ops:{},screens};
  const shown=shownScreens(bare);
  assert.deepEqual(shown.map(x=>x.screen.id),['overview','approval']);
  assert.equal(shown[0].view.read,undefined,'the overview screen is shown without its status read');
  assert.deepEqual(readsToLoad(shown[0].view,bare),{reads:[],authority:false});
  const withStatus={...bare,ops:{status:{kind:'read',outcome:'SUPPORTED'},my_authority:{kind:'read',outcome:'SUPPORTED'}},
    screens:{...screens,overview:{group:'B02',ops:[],lookup:false,authority:['GrantAuthority']}}};
  const o=shownScreens(withStatus)[0];
  assert.equal(o.view.read,'status');
  assert.deepEqual(readsToLoad(o.view,withStatus),{reads:['status'],authority:true});
  const all={visibility:'ALL',ops:{},screens:{staff:{group:'B02',ops:['grant_authority'],lookup:false,authority:['GrantAuthority']}}};
  const st=shownScreens(all)[0];
  assert.equal(st.view.read,'staff');
  assert.deepEqual(readsToLoad(st.view,all),{reads:['staff','status'],authority:true},'local: every read, as before');
});

// ---- IR-UI-PREVIEW-01 (MC07 review 13:32 Dhaka, 16 Dec; Owner 16 Dec 15:09 UTC: the Lead fixes and releases it). The console is mounted on a
// small stand-in document (no browser) and fed by a fake server whose answers the test releases one by one.
function fakeDocument(){
  const win={navigator:{onLine:true},addEventListener(){}};
  class Node{
    constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.listeners={};this.dataset={};this.textContent='';
      this.className='';this.id='';this.hidden=false;this.value='';this.selected=false;this.disabled=false;this.open=false;this.type='';}
    setAttribute(k,v){this.attrs[k]=String(v);} getAttribute(k){return this.attrs[k]??null;}
    append(...kids){for(const k of kids)this.children.push(typeof k==='string'?Object.assign(new Node('#text'),{textContent:k}):k);}
    replaceChildren(...kids){this.children=[];this.append(...kids);}
    addEventListener(e,f){(this.listeners[e]??=[]).push(f);}
    querySelector(){return null;} querySelectorAll(){return [];}
    focus(){doc.activeElement=this;}
    get all(){return [this,...this.children.flatMap(c=>c.all)];}
    get text(){return this.textContent+this.children.map(c=>c.text).join('');}
  }
  const doc={defaultView:win,createElement:t=>new Node(t)};
  const section=new Node('section');section.ownerDocument=doc;
  return section;
}
function fakeServer(){
  const calls=[],waiting=[];
  const post=(op,body)=>new Promise(resolve=>{calls.push(op);waiting.push({op,body,resolve});});
  const answer=async(op,r)=>{const i=waiting.findLastIndex(w=>w.op===op);assert.ok(i>=0,'a request for '+op+' is waiting: '+waiting.map(w=>w.op));
    waiting.splice(i,1)[0].resolve(r);await new Promise(r=>setTimeout(r,0));};
  return {calls,waiting,post,answer};
}
const tick=(ms=0)=>new Promise(r=>setTimeout(r,ms));
const OVERVIEW=SCREENS.find(s=>s.id==='overview');
const PREVIEW_CATALOG={visibility:'RELEASED_ONLY',ops:{status:{kind:'read',outcome:'SUPPORTED'},my_authority:{kind:'read',outcome:'SUPPORTED'}},
  screens:{overview:{group:'B02',ops:[],lookup:false,authority:OVERVIEW.authority??[]},approval:{group:'B02',ops:[],lookup:false,authority:[]}}};
const T=createLanguage(bundle,'EN').t;
async function mounted(slowMs=60000,profile='EN'){
  const {mountWorkspace}=await import('../web/workspace.js');
  const realFetch=globalThis.fetch;globalThis.fetch=async()=>({json:async()=>bundle});
  const section=fakeDocument(),server=fakeServer();
  const ws=mountWorkspace(section,{catalogSlowMs:slowMs});
  await ws.setProfile(profile);globalThis.fetch=realFetch;
  ws.connect({workspaces:[{tenant_id:'t',scope_id:'s',name:'Demo'}],post:server.post});
  await tick();
  const options=()=>section.all.filter(n=>n.tagName==='OPTION').map(n=>n.value);
  const retry=(t=createLanguage(bundle,profile).t)=>section.all.find(n=>n.tagName==='BUTTON'&&n.text===t('ws.retryList'));
  return {section,server,options,retry,ws};
}
test('PV-C04 the listed screens are drawn as soon as a valid catalog arrives, while status and my_authority are still unanswered',async()=>{
  const {section,server,options}=await mounted();
  assert.deepEqual(server.calls,['catalog']);
  assert.deepEqual(options(),[],'nothing is offered before the catalog');
  await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
  assert.deepEqual(options(),['overview','approval'],'the catalog\'s screens are offered while the screen reads are pending');
  assert.ok(server.waiting.some(w=>w.op==='status')&&server.waiting.some(w=>w.op==='my_authority'),'the reads are still pending');
  assert.ok(section.text.includes(T('ws.screen.overview')),'the screen itself is drawn');
  await server.answer('status',{status:200,body:{rows:[]}});await server.answer('my_authority',{status:200,body:{rows:[]}});
  assert.deepEqual(options(),['overview','approval']);
  assert.ok(!section.text.includes(T('ws.loading')),'loading ends once the reads answer');
});
test('PV-C05 a catalog answer that is not a screen list is said as such, never as endless loading, and can be asked again',async()=>{
  for(const body of [null,{},{screens:[]},'x']){
    const {section,server,options,retry}=await mounted();
    await server.answer('catalog',{status:200,body});
    assert.deepEqual(options(),[]);
    assert.ok(section.text.includes(T('ws.catalogBad')),'malformed catalog is named: '+JSON.stringify(body));
    assert.ok(!section.text.includes(T('ws.loading')),'not left loading: '+JSON.stringify(body));
    assert.ok(retry(),'a retry is offered');
    retry().listeners.click.forEach(f=>f());await tick();
    assert.deepEqual(server.calls,['catalog','catalog'],'retry asks for the catalog again and nothing else');
    assert.ok(section.text.includes(T('ws.loading'))&&!section.text.includes(T('ws.catalogBad'))&&!retry(),'after the click: Loading, not the old failure');
    await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
    assert.deepEqual(options(),['overview','approval']);
  }
});
test('PV-C06 a refused or failed catalog shows its own message with a retry; a slow one says so with a retry and still draws on arrival',async()=>{
  let m=await mounted();
  await m.server.answer('catalog',{status:503,body:{code:'unavailable'}});
  assert.ok(m.section.text.includes(T('ws.err.unavailable'))&&m.retry()&&!m.section.text.includes(T('ws.catalogBad')));
  m=await mounted();
  m.server.waiting[0].resolve(Promise.reject(new Error('network')));await tick();
  assert.ok(m.section.text.includes(T('ws.err.unavailable'))&&m.retry(),'a network failure is said, with a retry');
  m=await mounted(5);
  assert.ok(!m.section.text.includes(T('ws.catalogSlow')));
  await tick(20);
  assert.ok(m.section.text.includes(T('ws.catalogSlow'))&&m.retry(),'a slow catalog is said separately, with a retry');
  m.retry().listeners.click.forEach(f=>f());await tick();
  assert.ok(!m.section.text.includes(T('ws.catalogSlow')),'a retried request starts without the slow note');
  await tick(20);
  assert.ok(m.section.text.includes(T('ws.catalogSlow')),'and gets it again only once it is slow itself');
  await m.server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
  assert.deepEqual(m.options(),['overview','approval']);
  assert.ok(!m.section.text.includes(T('ws.catalogSlow')),'the slow note goes once the list arrives');
  assert.ok(m.server.calls.every(op=>['catalog','status','my_authority'].includes(op)),'no command is ever sent: '+m.server.calls);
});
test('PV-C07 a screen read or authority answer without a row list is shown as not answered; the console never goes blank',async()=>{
  const {section,server,options}=await mounted();
  await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
  await server.answer('status',{status:200,body:null});await server.answer('my_authority',{status:200,body:'x'});
  assert.deepEqual(options(),['overview','approval'],'the screens stay offered');
  assert.ok(section.text.includes(T('ws.err.unavailable')),'the unreadable read is said');
  assert.ok(!section.text.includes(T('ws.loading')));
});

// ---- IR-UI-PREVIEW-01 residual (MC07 reviews 21:14 and 21:31, 16 Dec; MC07-ROUTE-05 step 3). The cases below are SYNTHETIC malformed answers
// fed to the client; the hosted catalog route has not been observed sending them. A catalog is taken only when it has the shape the server
// sends: a known visibility, an ops object of objects, and a screens object that lists the overview and approval screens, every listed entry
// being {group: text, ops: [text], lookup: yes/no, authority: [text]}. Anything else is said as unreadable, with a retry, and nothing is read.
const VALID_ENTRY={group:'B02',ops:[],lookup:false,authority:[]};
const BUILT_CATALOG={...PREVIEW_CATALOG,visibility:'BUILT'};
const BAD_SCREENS=[
  {},                                                                            // review 21:14: screens empty object
  {overview:null},                                                               // review 21:14: overview null
  {overview:[]},                                                                 // review 21:14: overview array
  {overview:{group:'B02',ops:'bad',lookup:false,authority:[]}},                  // review 21:14: invalid ops type
  {overview:PREVIEW_CATALOG.screens.overview,approval:VALID_ENTRY,parties:[]},   // one valid screen list entry, one malformed
  {overview:{...PREVIEW_CATALOG.screens.overview,ops:'bad'},approval:VALID_ENTRY},
  {overview:PREVIEW_CATALOG.screens.overview,approval:null},
  {overview:{...VALID_ENTRY,authority:'GrantAuthority'},approval:VALID_ENTRY},
  {overview:{...VALID_ENTRY,lookup:'yes'},approval:VALID_ENTRY},
  {overview:{...VALID_ENTRY,ops:[1]},approval:VALID_ENTRY},
  {overview:PREVIEW_CATALOG.screens.overview},                                    // review round 1 F2: the approval screen is not listed
  {overview:{...VALID_ENTRY,group:7},approval:VALID_ENTRY},                       // review round 1 F2: a group that is not text
];
test('PV-C08 a catalog whose screen list is malformed is said as unreadable with a retry in every language; no screen read or command is sent',async()=>{
  for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    for(const screens of BAD_SCREENS){
      const label=p+' '+JSON.stringify(screens);
      const {section,server,options,retry}=await mounted(60000,p);
      await server.answer('catalog',{status:200,body:{...BUILT_CATALOG,screens}});
      assert.deepEqual(options(),[],'no screen is offered: '+label);
      assert.ok(section.text.includes(t('ws.catalogBad')),'malformed catalog is named: '+label);
      assert.ok(!section.text.includes(t('ws.empty')),'not shown as an empty list: '+label);
      assert.ok(!section.text.includes(t('ws.loading')),'not left loading: '+label);
      assert.ok(retry(t),'a retry is offered: '+label);
      assert.deepEqual(server.calls,['catalog'],'nothing else is asked: '+label);
      retry(t).listeners.click.forEach(f=>f());await tick();
      assert.deepEqual(server.calls,['catalog','catalog'],'retry asks for the catalog again and nothing else: '+label);
      await server.answer('catalog',{status:200,body:BUILT_CATALOG});
      assert.deepEqual(options(),['overview','approval'],'a valid answer after the retry is drawn: '+label);
    }
  }
  // the top level is checked too: ops must be an object of objects and visibility one of the server's words
  for(const body of [{...BUILT_CATALOG,ops:[]},{...BUILT_CATALOG,ops:null},{...BUILT_CATALOG,ops:{status:'read'}},{...BUILT_CATALOG,visibility:'EVERYTHING'},
    (({ops,...rest})=>rest)(BUILT_CATALOG)])for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    const {section,server,options,retry}=await mounted(60000,p);
    await server.answer('catalog',{status:200,body});
    assert.deepEqual(options(),[]);assert.ok(section.text.includes(t('ws.catalogBad'))&&retry(t),p+' '+JSON.stringify(body));
    assert.deepEqual(server.calls,['catalog']);
  }
});
test('PV-C09 the valid 2-screen and full catalogs are still drawn in every language; a malformed answer survives a language switch',async()=>{
  for(const p of PROFILE_IDS){
    let m=await mounted(60000,p);
    await m.server.answer('catalog',{status:200,body:BUILT_CATALOG});
    assert.deepEqual(m.options(),['overview','approval'],p);
    // a full local catalog (every screen listed, the server's own entry shape) lists all 23 screens
    m=await mounted(60000,p);
    const all={visibility:'ALL',configuration_settings:[],ops:Object.fromEntries(Object.entries(CONSOLE_OPS).map(([k,s])=>[k,{kind:s.kind,outcome:s.outcome,action:s.action??null,reason:s.reason??null}])),
      screens:Object.fromEntries(SCREENS.map(s=>[s.id,{group:s.group,ops:[],lookup:!!s.lookup,authority:s.authority??[]}]))};
    await m.server.answer('catalog',{status:200,body:all});
    // UX-1 §5.2: the box lists the screens in the task menu's groups and order (menuGroups), every registry screen exactly once
    assert.deepEqual(m.options(),menuGroups(SCREENS).flatMap(([,xs])=>xs.map(x=>x.id)),p);assert.deepEqual([...m.options()].sort(),SCREENS.map(s=>s.id).sort(),p);
    // a 23-screen list (the size of the hosted BUILT list reported at 21:14) is drawn whole, in registry order
    m=await mounted(60000,p);
    const ids=['overview','approval',...SCREENS.map(s=>s.id).filter(id=>id!=='overview'&&id!=='approval').slice(0,21)];
    await m.server.answer('catalog',{status:200,body:{...all,visibility:'BUILT',screens:Object.fromEntries(ids.map(id=>[id,all.screens[id]]))}});
    assert.equal(m.options().length,23,p);assert.deepEqual(m.options(),menuGroups(SCREENS.filter(s=>ids.includes(s.id))).flatMap(([,xs])=>xs.map(x=>x.id)),p);
  }
  const m=await mounted(60000,'BN');
  await m.server.answer('catalog',{status:200,body:{...BUILT_CATALOG,screens:{overview:[]}}});
  assert.ok(m.section.text.includes(createLanguage(bundle,'BN').t('ws.catalogBad')));
  const realFetch=globalThis.fetch;globalThis.fetch=async()=>({json:async()=>bundle});
  await m.ws.setProfile('ENG_BNG');globalThis.fetch=realFetch;
  const t=createLanguage(bundle,'ENG_BNG').t;
  assert.ok(m.section.text.includes(t('ws.catalogBad'))&&m.retry(t),'the failure is said again in the new language, with its retry');
  assert.deepEqual(m.server.calls,['catalog'],'a language switch asks nothing');
});
test('PV-C10 a status or authority answer of {} or [] is not answered in every language; rows:[] is a valid empty answer; order does not matter',async()=>{
  for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    for(const body of [{},[]]){
      for(const reverse of [false,true]){
        const label=p+' '+JSON.stringify(body)+(reverse?' (authority first)':'');
        const {section,server,options}=await mounted(60000,p);
        await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
        if(reverse){await server.answer('my_authority',{status:200,body});await server.answer('status',{status:200,body});}
        else{await server.answer('status',{status:200,body});await server.answer('my_authority',{status:200,body});}
        assert.deepEqual(options(),['overview','approval'],label);
        assert.ok(section.text.includes(t('ws.err.unavailable')),'the malformed status is said as not answered: '+label);
        assert.ok(!section.text.includes(t('ws.loading')),label);
        assert.ok(server.calls.every(op=>['catalog','status','my_authority'].includes(op)),'no command is sent: '+server.calls);
      }
    }
    const {section,server}=await mounted(60000,p);
    await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
    await server.answer('my_authority',{status:200,body:{rows:[]}});await server.answer('status',{status:200,body:{rows:[]}});
    assert.ok(!section.text.includes(t('ws.err.unavailable')),'rows:[] is a valid empty answer, not a failure: '+p);
    assert.ok(!section.text.includes(t('ws.loading')),p);
  }
});

// Review round 1 (independent, 16 Dec) F1 and F3: an answer to an older request (before a retry, or for the workspace left) is never drawn,
// in every language; a workspace switch after a malformed catalog clears its failure and asks the new workspace only.
async function mountedTwo(profile,slowMs=60000){
  const {mountWorkspace}=await import('../web/workspace.js');
  const realFetch=globalThis.fetch;globalThis.fetch=async()=>({json:async()=>bundle});
  const section=fakeDocument(),server=fakeServer();
  const ws=mountWorkspace(section,{catalogSlowMs:slowMs});
  await ws.setProfile(profile);globalThis.fetch=realFetch;
  ws.connect({workspaces:[{tenant_id:'a',scope_id:'sa',name:'A'},{tenant_id:'b',scope_id:'sb',name:'B'}],post:server.post});
  await tick();
  const screenOptions=()=>{const nav=section.all.find(n=>n.tagName==='SELECT'&&n.id==='ws-screen');return nav?nav.all.filter(n=>n.tagName==='OPTION').map(n=>n.value):[];};
  const pick=async i=>{const sel=section.all.find(n=>n.tagName==='SELECT'&&n.id==='ws-workspace');assert.ok(sel,'the workspace picker is shown');sel.value=String(i);sel.listeners.change.forEach(f=>f());await tick();};
  return {section,server,screenOptions,pick};
}
const release=async(server,i,r)=>{const w=server.waiting.splice(i,1)[0];w.resolve(r);await tick();return w;};
test('PV-C11 a catalog answer from before a retry is ignored, malformed or valid, in every language',async()=>{
  for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    // the first (slow) request answers malformed after the retry was sent: it is not shown; the retry's valid answer is drawn
    let m=await mounted(5,p);
    await tick(20);assert.ok(m.retry(t),'slow: a retry is offered');
    m.retry(t).listeners.click.forEach(f=>f());await tick();
    assert.deepEqual(m.server.calls,['catalog','catalog']);
    await release(m.server,0,{status:200,body:{...BUILT_CATALOG,screens:{overview:null}}});
    assert.ok(!m.section.text.includes(t('ws.catalogBad')),p+': the stale malformed answer is not shown');
    assert.ok(m.section.text.includes(t('ws.loading')),p+': the retry is still loading');
    assert.deepEqual(m.options(),[]);
    await m.server.answer('catalog',{status:200,body:BUILT_CATALOG});
    assert.deepEqual(m.options(),['overview','approval'],p);
    // the retry answers malformed first; the first request's valid answer then arrives late: it is not drawn
    m=await mounted(5,p);
    await tick(20);m.retry(t).listeners.click.forEach(f=>f());await tick();
    await m.server.answer('catalog',{status:200,body:{...BUILT_CATALOG,screens:{overview:[]}}});
    assert.ok(m.section.text.includes(t('ws.catalogBad'))&&m.retry(t),p);
    await release(m.server,0,{status:200,body:BUILT_CATALOG});
    assert.deepEqual(m.options(),[],p+': a stale valid catalog is not drawn');
    assert.ok(m.section.text.includes(t('ws.catalogBad'))&&m.retry(t),p+': the current failure stays, with its retry');
    assert.ok(m.server.calls.every(op=>op==='catalog'),'nothing but the catalog is asked: '+m.server.calls);
  }
});
test('PV-C12 a workspace switch after a malformed catalog clears the failure and asks the new workspace; stale answers of the old one are ignored',async()=>{
  for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    const {section,server,screenOptions,pick}=await mountedTwo(p);
    assert.equal(server.waiting.at(-1).body.tenant_id,'a');
    await server.answer('catalog',{status:200,body:{...BUILT_CATALOG,screens:{overview:[]}}});
    assert.ok(section.text.includes(t('ws.catalogBad')),p);assert.deepEqual(screenOptions(),[]);
    await pick(1);
    assert.ok(!section.text.includes(t('ws.catalogBad')),p+': the old failure is gone');
    assert.ok(section.text.includes(t('ws.loading')),p+': the new workspace is loading');
    assert.equal(server.waiting.at(-1).op,'catalog');assert.equal(server.waiting.at(-1).body.tenant_id,'b','the catalog is asked for the new workspace');
    await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
    assert.deepEqual(screenOptions(),['overview','approval'],p);
    assert.ok(server.waiting.filter(w=>w.op!=='catalog').every(w=>w.body.tenant_id==='b'),'the reads go to the new workspace');
    // back to A while B's reads are pending: B's late answers (malformed or not) are not drawn for A
    await pick(0);
    const stale=server.waiting.filter(w=>w.body.tenant_id==='b');assert.ok(stale.length>=2,'B still has pending reads');
    for(const w of stale){server.waiting.splice(server.waiting.indexOf(w),1);w.resolve({status:200,body:{}});}
    await tick();
    assert.ok(!section.text.includes(t('ws.err.unavailable')),p+': a stale read of the workspace left is not shown');
    assert.deepEqual(screenOptions(),[],p+': A has no catalog yet');assert.ok(section.text.includes(t('ws.loading')),p);
    await server.answer('catalog',{status:200,body:PREVIEW_CATALOG});
    assert.equal(server.waiting.at(-1).body.tenant_id,'a');
    assert.deepEqual(screenOptions(),['overview','approval'],p);
    assert.ok(!section.text.includes(t('ws.err.unavailable')),p+': A is drawn without B\'s late answers while its own reads are pending');
    await server.answer('status',{status:200,body:{rows:[]}});await server.answer('my_authority',{status:200,body:{rows:[]}});
    assert.ok(!section.text.includes(t('ws.err.unavailable'))&&!section.text.includes(t('ws.loading')),p+': A\'s own valid empty answers');
    assert.ok(server.calls.every(op=>['catalog','status','my_authority'].includes(op)),'no command is sent: '+server.calls);
  }
});

// ---- Owner 17 Dec ("আমি কিচ্ছুই দেখতে পারতেছি না, জাস্ট একটা পেজ"; "আমি শুধু তো ওনার পেজ থেকে ঘুরে ঘুরে প্রিভিউগুলো দেখবো"): the hosted preview
// listed 23 screens, but only inside the small Screen box, and no screen other than the overview was ever opened there. Every screen the
// server lists is also shown as its own button, grouped as in the box, in every language; a tap opens that screen exactly as the box does.
const menuButtons=section=>{const nav=section.all.find(n=>n.tagName==='NAV'&&n.id==='ws-menu');return nav?nav.all.filter(n=>n.tagName==='BUTTON'):null;};
test('PV-C13 every listed screen is a visible button in every language; a tap opens it like the Screen box; nothing before a valid catalog',async()=>{
  const ids=['overview','approval','staff','parties','items'];
  const entry=id=>({...VALID_ENTRY,group:SCREENS.find(s=>s.id===id).group});
  const cat={...BUILT_CATALOG,ops:{...BUILT_CATALOG.ops,staff:{kind:'read',outcome:'SUPPORTED'},parties:{kind:'read',outcome:'SUPPORTED'},items:{kind:'read',outcome:'SUPPORTED'}},
    screens:Object.fromEntries(ids.map(id=>[id,entry(id)]))};
  for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    const m=await mounted(60000,p);
    assert.equal(menuButtons(m.section),null,p+': no menu before the catalog');
    await m.server.answer('catalog',{status:200,body:cat});
    const b=menuButtons(m.section);
    assert.ok(b,p+': the screen menu is shown');
    assert.deepEqual(b.map(x=>x.dataset.screen),m.options(),p+': one button per listed screen, in the order of the Screen box');
    assert.deepEqual(b.map(x=>x.text),m.options().map(id=>t('ws.screen.'+id)),p+': each button says its screen in this language');
    assert.deepEqual(b.filter(x=>x.getAttribute('aria-current')==='page').map(x=>x.dataset.screen),['overview'],p+': the screen shown is marked');
    m.server.calls.length=0;
    const tap=b.find(x=>x.dataset.screen==='parties');tap.focus();tap.listeners.click.forEach(f=>f());await tick(); // a tap focuses the button, as in a browser
    assert.ok(m.server.calls.includes('parties'),p+': a tap opens the screen (its list is asked): '+m.server.calls);
    assert.ok(m.server.calls.every(op=>['parties','status','my_authority'].includes(op)),p+': reads only, no command: '+m.server.calls);
    const after=menuButtons(m.section);
    assert.deepEqual(after.filter(x=>x.getAttribute('aria-current')==='page').map(x=>x.dataset.screen),['parties'],p);
    assert.equal(m.section.all.find(n=>n.tagName==='SELECT'&&n.id==='ws-screen').all.find(n=>n.tagName==='OPTION'&&n.selected)?.value,'parties',p+': the Screen box follows');
    assert.ok(m.section.all.some(n=>n.tagName==='H2'||n.tagName==='H3')&&m.section.text.includes(t('ws.intro.parties')),p+': the parties screen is drawn');
    assert.equal(after.find(x=>x.dataset.screen==='parties').className.split(' ').includes('ws-menu-current'),true,p+': the current button is filled');
    assert.deepEqual(m.section.all.filter(n=>n.tagName==='SPAN'&&n.className==='ws-menu-label').map(n=>n.text),menuGroups(SCREENS.filter(s=>ids.includes(s.id))).map(([g])=>t('ux.group.'+g)),p+': each task group is labelled (UX-1 §5.2)');
    assert.equal(m.section.all.find(n=>n.tagName==='NAV'&&n.id==='ws-menu').getAttribute('aria-label'),t('ws.screenMenu'),p+': the menu has its own name, not the Screen box\'s');
    // review r1 S2: the tapped screen keeps the keyboard focus after the redraw
    const doc=m.section.ownerDocument;
    assert.equal(doc.activeElement,menuButtons(m.section).find(x=>x.dataset.screen==='parties'),p+': focus moves to the redrawn button of the tapped screen');
    // review r1 S3: tapping the screen already shown asks nothing again (as choosing the same option in the box)
    m.server.calls.length=0;
    after.find(x=>x.dataset.screen==='parties').listeners.click.forEach(f=>f());await tick();
    assert.deepEqual(m.server.calls,[],p+': the current screen is not reloaded');
    // review r1 S1: a catalog that no longer lists the chosen screen falls back to the overview in the menu, as in the box
    const m2=await mountedTwo(p);
    await m2.server.answer('catalog',{status:200,body:cat});
    menuButtons(m2.section).find(x=>x.dataset.screen==='parties').listeners.click.forEach(f=>f());await tick();
    const sel=m2.section.all.find(n=>n.tagName==='SELECT'&&n.id==='ws-workspace');sel.value='1';sel.listeners.change.forEach(f=>f());await tick();
    await m2.server.answer('catalog',{status:200,body:{...cat,screens:Object.fromEntries(['overview','approval','staff'].map(id=>[id,entry(id)]))}});
    assert.deepEqual(menuButtons(m2.section).filter(x=>x.getAttribute('aria-current')==='page').map(x=>x.dataset.screen),['overview'],p+': fallback marked in the menu');
    assert.deepEqual(menuButtons(m2.section).filter(x=>x.className.split(' ').includes('ws-menu-current')).map(x=>x.dataset.screen),['overview'],p+': fallback filled in the menu');
    assert.equal(m2.section.all.find(n=>n.tagName==='SELECT'&&n.id==='ws-screen').all.find(n=>n.tagName==='OPTION'&&n.selected)?.value,'overview',p+': and in the box');
    // a malformed catalog shows no menu
    const bad=await mounted(60000,p);
    await bad.server.answer('catalog',{status:200,body:{...BUILT_CATALOG,screens:{overview:[]}}});
    assert.equal(menuButtons(bad.section),null,p+': no menu for an unreadable catalog');
  }
});

// ---- UX-1 P0 (Owner E-114, Center H-19.1-H-19.3): the new shell and the Items and Stock screens. Presentation only: the same reads and steps
// are asked as before. Every language: the bottom buttons, a home that says "no data yet" instead of a made-up number, count cards from the
// screen's own read, one main step with its form in the Master's groups and an info button per field, the rest under "more", and no internal
// code on the screen outside the info button.
test('UX1-C01 shell, home, Items and Stock in the new layout in every language; codes only inside the info button',async()=>{
  const held={kind:'command',outcome:'HELD',action:null,reason:'NOT_RELEASED'};
  const heldOps=['register_item_variant','register_item_alias','retire_master_identity','b04_reserve_stock','b04_release_reservation','b04_reverse_stock_movement','b04_record_disposition'];
  const cat={visibility:'BUILT',ops:{status:{kind:'read',outcome:'SUPPORTED'},my_authority:{kind:'read',outcome:'SUPPORTED'},items:{kind:'read',outcome:'SUPPORTED'},
      register_item:{kind:'command',outcome:'SUPPORTED',action:'RegisterItem',reason:null}},
    screens:{overview:{...VALID_ENTRY,authority:[]},approval:VALID_ENTRY,items:{group:'B03',ops:['register_item'],lookup:false,authority:[]}},
    explore:{ops:Object.fromEntries(heldOps.map(o=>[o,held])),screens:{items:{group:'B03',ops:['register_item','register_item_variant','register_item_alias','retire_master_identity'],lookup:false,authority:[]},
      b04_stock:{group:'B04',ops:heldOps.slice(3),lookup:false,authority:[]}}}};
  const textOutsideInfo=n=>n.className==='ws-codeinfo'?'':n.textContent+n.children.map(textOutsideInfo).join('');
  for(const p of PROFILE_IDS){
    const t=createLanguage(bundle,p).t;
    const m=await mounted(60000,p);
    await m.server.answer('catalog',{status:200,body:cat});
    await m.server.answer('status',{status:200,body:{rows:[{tenant_name:'Demo shop',scope_kind:'TENANT',tenant_state:'ACTIVE'}]}});
    const bottom=m.section.all.find(n=>n.tagName==='NAV'&&n.id==='ux-bottom');
    assert.ok(bottom,p+': the bottom buttons are drawn');
    assert.deepEqual(bottom.all.filter(n=>n.tagName==='BUTTON').map(n=>n.dataset.tab),['today','stock','search','more'],p+': money is not drawn, its screens are not listed');
    assert.ok(m.section.text.includes(t('ux.home.hello'))&&m.section.text.includes(t('ux.noData')),p+': home says "no data yet", no made-up number');
    m.ws.show('items');await tick();
    assert.deepEqual([...m.server.waiting.map(w=>w.op)].sort(),['items','status'],p+': the same reads as before, no command');
    await m.server.answer('items',{status:200,body:{rows:[{kind:'ITEM',id:'i1',label:'Demo rice',code:'D-1',item_kind:'GOODS',base_unit:'kg',state:'ACTIVE'},
      {kind:'ITEM',id:'i2',label:'Demo oil',code:'D-2',item_kind:'GOODS',base_unit:'l',state:'RETIRED'},{kind:'UNIT',id:'u1',code:'kg',dimension:'MASS'}]}});
    await m.server.answer('status',{status:200,body:{rows:[{tenant_name:'Demo shop',scope_kind:'TENANT',tenant_state:'ACTIVE'}]}});
    const cards=m.section.all.filter(n=>n.className==='ux-card-value').map(n=>n.textContent);
    assert.deepEqual(cards,['2','1'],p+': counts come from the read (2 items, 1 active)');
    const main=m.section.all.filter(n=>n.tagName==='DETAILS'&&n.className.split(' ').includes('ws-main'));
    assert.equal(main.length,1,p+': one main step');assert.equal(main[0].getAttribute('data-op'),'register_item',p);
    assert.deepEqual(main[0].all.filter(n=>n.tagName==='FIELDSET'&&n.getAttribute('data-group')).map(n=>n.getAttribute('data-group')),['CONTEXT_READBACK','REQUIRED_INPUT','OPTIONAL_DETAILS'],p+': the Master groups in order');
    assert.equal(main[0].all.filter(n=>n.className==='ws-info').length,3,p+': an info button for every field');
    assert.ok(main[0].text.includes('Demo shop'),p+': the place is read back');
    const more=m.section.all.find(n=>n.tagName==='DETAILS'&&n.className==='ux-more');
    assert.deepEqual(more.all.filter(n=>n.tagName==='DETAILS'&&n.getAttribute('data-op')).map(n=>n.getAttribute('data-op')),['register_item_variant','register_item_alias','retire_master_identity'],p+': every other step under "more"');
    assert.ok(m.section.text.includes('NOT_RELEASED'),p+': the code is there, for support');
    assert.ok(!textOutsideInfo(m.section).includes('NOT_RELEASED'),p+': but only inside the info button');
    m.ws.show('b04_stock');await tick();
    for(const w of [...m.server.waiting]) await m.server.answer(w.op,{status:200,body:{rows:[]}});
    const smain=m.section.all.filter(n=>n.tagName==='DETAILS'&&n.className.split(' ').includes('ws-main'));
    assert.equal(smain.length,1,p);assert.equal(smain[0].getAttribute('data-live'),'false',p+': the main stock step is not live, and says so');
    assert.ok(m.section.text.includes(t('ux.stockListPending')),p+': the missing stock list is said in plain words');
    assert.ok(!textOutsideInfo(m.section).includes('NOT_RELEASED'),p+': no code outside the info button');
    assert.ok(m.server.calls.every(op=>['catalog','status','my_authority','items'].includes(op)),p+': reads only: '+m.server.calls);
  }
});
