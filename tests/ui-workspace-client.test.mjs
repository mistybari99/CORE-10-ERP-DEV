// UI thread (ui/workspace): browser-side helpers of the workspace screens and their catalog. No business rule is tested here because the
// browser holds none: these checks cover input shaping, idempotency keys, refusal wording and that every shown control has its words.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateBundle,createLanguage,PROFILE_IDS} from '../web/language.js';
import {SCREENS,buildInput,localInstant,attemptKey,refusalMessage,NOW,FIELD_TYPES} from '../web/workspace.js';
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
