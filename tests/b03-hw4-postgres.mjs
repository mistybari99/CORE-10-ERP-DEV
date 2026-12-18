// B03 held work HW4 (migration 068 PROVISIONAL, K-3 slice HW4; receipt key b03_hw4_postgres): TR-A of the MC04 final ruling
// MC04-FINAL-B03EXIT-B04-20261211 (CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11) under CR-OWNER-SYNTHETIC-COMPLETE-20261211:
// TR-01 (manifest supplement MC04-TR-MANIFEST-SYN-20261211-r1, input/output schema, limits, E-5 evaluator choices) and TR-02 (the actual
// formula_version_ref registration through the native C/301 -> C/299 -> POL review -> C/278 chain). Synthetic data only.
//   HW4-01  TR-01 supplement: id, MC04_CORRECTION provenance, digest, ancestry; the ruling's values; resolver COMPLETE, nothing synthetic-setting,
//           the 7 source values and 4 chain-bound fields unchanged; limits within the reviewed hard ceilings.
//   HW4-02  TR-01 / TR-05 r1 adapter: the G03_39 fixture A/B/C reproduced exactly (PARTIAL, 2 / 1 / 1, 1/2, native_effects 0) and equal to
//           the 066 evaluator; the r1 output schema holds; ingress refusals (malformed, duplicate member names, control characters, extra
//           keys, limits) before the evaluator; compound failures follow the pinned order.
//   HW4-03  E-5 evaluator choices 1-6, 11 on the r1 adapter (reasons, AVAILABLE rule, duplicates, ordering, dimension, PARTIAL with unknown).
//   HW4-04  admission and holds: formula_version_ref admitted at the single point; formula_ref and the HW1 families keep their exact holds;
//           C/299 keeps the 058 holds for every other pair; K-1 RegisterEvidenceArtifact still HELD; successor key and K-5 row.
//           [105 B03-RD082-R1] the RD-082 opening pair is native synthetic-only now (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1): its
//           incomplete request is 23514; PARTY_CONSENT_EVIDENCE / PARTY is the other pair that keeps the RD-082 hold.
//   HW4-05  C/299 native RULE_DEFINITION pair (synthetic-only r1 schema): positive write with the 0.24r receipt wire, replay, changed payload,
//           consumed intent, digest / content / media mismatch, expired intent, no grant, outside the synthetic context; nothing written on refusal.
//   HW4-06  TR-02 registration: the exact pack binding (default [] refused, unqualified pair refused), a changed source value refused; the chain
//           with two separately authenticated synthetic reviewers recorded SYNTHETIC_ACCEPTANCE (NOT QUALIFIED / NOT OPERATIONAL); one
//           immutable registered definition; approval consumed once.
//   HW4-07  purity, privileges, order and H09; E-6 pin of pol.tracking_model_source (immutable, invoker, definer-only, body digest).
// Usage: node tests/b03-hw4-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','nob'];
const H=await harness('hw4',ROLES);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const past=(ms=1000)=>iso(Math.floor((Date.now()-ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const FAMILY='formula_version_ref',SCHEMA='1.0-cp0023-model-manifest',MODEL='RuleProfileDifference.TrackingCoverageOutcome';
const SUP_ID='MC04-TR-MANIFEST-SYN-20261211-r1';
const MISSING=['model_input_schema','output_schema','readiness_rules','supported_profile_pack_versions','constraint_spec','runtime_compute_limits'];
const CHAIN=['fixture_evidence_id','independent_review_id','effective_scope','effective_interval'];
const ACCEPT='SYNTHETIC_ACCEPTANCE: NOT QUALIFIED / NOT OPERATIONAL synthetic role-holder (R1 stand-in, OA-R1 real reviewer pending)';
// the ruling's values (s3 E-1), written here independently of the migration
const READINESS={scope:'BUSINESS_OR_SITE',exact_native_version:true,current_authority_epoch:true,source_watermark_pinned:true,mandatory_policy_source_required:true,
  optional_inheritance:false,if_inheritance_enabled:'SITE_THEN_BUSINESS',equal_rank:'CONFLICT',missing_mandatory_source:'TRACKING_MANDATORY_SOURCE_ABSENT',
  preview_eligible:'COMPLETE_ONLY',partial_or_unknown:'ADVISORY_NO_EFFECT',native_effects:0};
const LIMITS={max_cases:1000,max_input_utf8_bytes:1048576,max_case_id_chars:160,max_dimension_chars:160,max_response_utf8_bytes:1048576,statement_timeout_ms:2000};
const CEIL={max_cases:10000,max_input_utf8_bytes:4194304,max_response_utf8_bytes:4194304,statement_timeout_ms:5000};
const G_NAMES=/pol\.attribute_schema|pol\.tracking_version|pol\.configuration_assignment_event|\bsim\.|ops\.configuration_source_member|ops\.configuration_consumption_receipt|api\.define_attribute|api\.enable_tracking|api\.create_impact_preview/;
const NEW_FUNCS=['pol.tracking_manifest_supplement()','pol.tracking_compute_limits()','pol.json_duplicate_member(json)','pol.tracking_coverage_outcome_r1(text)',
  'pol.tracking_output_violation(jsonb)','pol.tracking_pack_binding_violation(uuid,jsonb)','ops.rule_definition_pair_schema()'];

const resolved=()=>admin`SELECT pol.tracking_manifest_resolved() AS r`.then(r=>r[0].r);
const r1=raw=>admin`SELECT pol.tracking_coverage_outcome_r1(${raw}) AS r`.then(r=>r[0].r);
const outv=o=>admin`SELECT pol.tracking_output_violation(${admin.json(o)}::jsonb) AS v`.then(r=>r[0].v);
const ev066=(d,b,t,c)=>admin`SELECT pol.tracking_coverage_outcome(${d},${admin.json(b)}::jsonb,${admin.json(t)}::jsonb,${admin.json(c)}::jsonb) AS r`.then(r=>r[0].r);
const tviol=d=>admin`SELECT pol.typed_definition_violation(${FAMILY},${admin.json(d)}::jsonb) AS v`.then(r=>r[0].v,e=>`${e.code}:${e.message}`);
const fdef=sig=>admin`SELECT pg_get_functiondef(${sig}::regprocedure) AS d`.then(r=>r[0].d);

// a second SYNTHETIC ES256 key pinned for the settings pipeline (as tests/b03-hw1-postgres.mjs)
const ISS='https://synthetic-idp.invalid/auth/v1',KID='hw4-route-'+H.run;
const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),jpub=kp.publicKey.export({format:'jwk'});
const signKey=await importJWK({...kp.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
const TOK={};
const mint=k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience('authenticated')
  .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
const tok=k=>TOK[k];
const verify=async a=>Object.keys(TOK).find(k=>TOK[k]===a)?S(Object.keys(TOK).find(k=>TOK[k]===a)):null;

const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const c299=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${FAMILY},${MODEL},${o.version},
  ${o.schema??SCHEMA},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${new Date(Date.now()+86_400_000)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${FAMILY},${o.approval}::uuid,
  ${o.from}::timestamptz,${null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE',${ACCEPT})`.then(one));

const artReq=(X,intent,body,o={})=>({scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,
  quarantined_object_ref:`${X.T}/${o.artifact??uuid()}`,expected_content_hash:o.hash??sha(Buffer.from(body)),captured_at:o.captured??past(),
  source_description:'SYNTHETIC HW4 rule definition document (NOT OPERATIONAL)',content_base64:Buffer.from(o.bytes??body).toString('base64')});
const intentFor=(X,version,digest,o={})=>open('req',X,{scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'hw4-'+uuid().slice(0,8),target_key:FAMILY,
  version_key:version,target_digest:digest,expires_at:o.expires??future()},key('intent'));
// C/301 -> C/299 (native): the document bytes as evidence
async function evidence(X,version,doc){
  const body=JSON.stringify(doc),h=sha(Buffer.from(body));
  const it=await intentFor(X,version,h);
  const a=await c299('req',X,artReq(X,it.intent_id,body),key('art'));
  return {intent:it.intent_id,artifact:a.artifact_id,hash:h};
}

let A,R,PAIR;
const FX={dimension:'LOT'};
try{
({A}=await setup({A:['owner','req','sign','publisher','adopter','rev1','rev2','op','nob']}));
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);
for(const k of ['req','op'])await A.grant(k,'OpenEvidenceIntent');
const SRC=(await admin`SELECT pol.tracking_model_source() AS s`)[0].s;
Object.assign(FX,{base:SRC.fixtures.new_exact_synthetic_case.base,trial:SRC.fixtures.new_exact_synthetic_case.trial,cases:SRC.fixtures.new_exact_synthetic_case.cases});

await test('HW4-01',async(o,ok)=>{
  const s=(await admin`SELECT pol.tracking_manifest_supplement() AS s`)[0].s;o.supplement={id:s.supplement_id,schema:s.schema_id,provenance:s.provenance,digest:s.digest,ruling:s.ruling};
  ok(s.supplement_id===SUP_ID&&s.schema_id==='mc04.tracking.manifest-supplement.synthetic.r1'&&s.provenance==='MC04_CORRECTION','supplement id, schema id, MC04_CORRECTION');
  ok(s.label.includes('not recovered original'),'labelled: not recovered original bytes');
  const [{d}]=await admin`SELECT encode(sha256(convert_to((pol.tracking_manifest_supplement()->'values')::text,'UTF8')),'hex') d`;ok(s.digest===d,'digest = sha256 of the normalized values');
  ok(s.ancestry.formula_digest==='57a60c904e29b28b6443a85f6bda2f8986a5131872c5bda17f37357678814c02'&&s.ancestry.fixtures_digest==='69917c825dba136ebc3fd09765f9057a8e4d27c05403a0d9a71546860c05a1bb','ancestry: source formula and fixture digests');
  ok(s.ruling.drive_id==='1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI','the ruling document is cited');
  const v=s.values;
  ok(JSON.stringify(Object.keys(v).sort())===JSON.stringify([...MISSING].sort()),'exactly the six missing fields');
  ok(JSON.stringify(v.readiness_rules)===JSON.stringify(Object.fromEntries(Object.keys(v.readiness_rules).map(k=>[k,READINESS[k]])))&&Object.keys(v.readiness_rules).length===Object.keys(READINESS).length,'readiness_rules = the ruling');
  ok(Object.entries(LIMITS).every(([k,x])=>v.runtime_compute_limits[k]===x)&&Object.entries(CEIL).every(([k,x])=>v.runtime_compute_limits.hard_ceilings[k]===x),'runtime_compute_limits and hard ceilings = the ruling');
  ok(Array.isArray(v.supported_profile_pack_versions.default)&&v.supported_profile_pack_versions.default.length===0&&v.supported_profile_pack_versions.kind==='EXACT_ALLOW_LIST','supported_profile_pack_versions: exact allow-list, default []');
  ok(JSON.stringify(v.model_input_schema.required)===JSON.stringify(['dimension','base','trial','cases'])&&v.model_input_schema.additionalProperties===false
    &&v.model_input_schema.properties.dimension.pattern==='^[A-Za-z0-9_.:/-]{1,160}$'&&JSON.stringify(v.model_input_schema.properties.cases.items.required)===JSON.stringify(['case_id','dimension','mandatory','complete_evidence']),'model_input_schema: strict, the ruling keys and pattern');
  ok(JSON.stringify(v.output_schema.required)===JSON.stringify(['formula_version','state','reason_code','results','native_effects'])&&v.output_schema.properties.native_effects.const===0,'output_schema: the corrected envelope');
  ok(v.constraint_spec.no_coercion===true&&v.constraint_spec.no_mutation_or_effect===true&&v.constraint_spec.no_mandatory_policy_downgrade===true&&v.constraint_spec.no_expiry_inference===true,'constraint_spec: the ruling constraints');
  const r=await resolved();o.state=r.state;o.missing=r.missing;o.conflicts=r.conflicts;
  ok(r.state==='COMPLETE'&&r.missing.length===0&&r.conflicts.length===0&&r.synthetic===false,'resolver COMPLETE; no SYNTHETIC_SETTING; no conflict');
  ok(MISSING.every(f=>r.fields[f].provenance==='MC04_CORRECTION'&&r.fields[f].source===SUP_ID),'the six fields carry MC04_CORRECTION from the supplement');
  ok(SRC.manifest.filter(m=>['SOURCE_DEFINED','SOURCE_DERIVED'].includes(m.disposition)).every(m=>JSON.stringify(r.fields[m.field].value)===JSON.stringify(m.value)&&r.fields[m.field].provenance==='SOURCE'),'the 7 source values unchanged, provenance SOURCE');
  ok(CHAIN.every(f=>r.fields[f].provenance==='CHAIN_BOUND'&&r.fields[f].value===null),'the 4 chain-bound fields stay chain-bound');
  o.limits=(await admin`SELECT pol.tracking_compute_limits() l`)[0].l;ok(Object.entries(LIMITS).every(([k,x])=>o.limits[k]===x),'the effective limits');
});

await test('HW4-02',async(o,ok)=>{
  const raw=JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:FX.cases});
  const x=await r1(raw);o.fixture=x;
  ok(x.outcome==='EVALUATED'&&x.native_effects===0&&x.reason_code===null,'the fixture is evaluated');
  const res=x.result;ok(res.state==='PARTIAL'&&res.results.comparable===2&&res.results.changed===1&&res.results.unknown===1
    &&JSON.stringify(res.results.changed_share)==='{"numerator":1,"denominator":2}'&&res.native_effects===0,'G03_39 fixture: PARTIAL, comparable 2, changed 1, unknown 1, 1/2, native_effects 0');
  const exp=SRC.fixtures.new_exact_synthetic_case;
  ok(JSON.stringify(res.results.case_metadata)===JSON.stringify(exp.expected_by_case.map(c=>({base:c.base,trial:c.trial,case_id:c.case_id,base_detail:c.base_detail,trial_detail:c.trial_detail})))||
     JSON.stringify(res.results.case_metadata.map(c=>[c.case_id,c.base,c.trial,c.base_detail,c.trial_detail]))===JSON.stringify(exp.expected_by_case.map(c=>[c.case_id,c.base,c.trial,c.base_detail,c.trial_detail])),'expected_by_case reproduced');
  ok(JSON.stringify(res.results.counts)===JSON.stringify(exp.expected_summary.counts)||JSON.stringify(Object.keys(res.results.counts).sort().map(k=>[k,res.results.counts[k]]))===JSON.stringify(Object.keys(exp.expected_summary.counts).sort().map(k=>[k,exp.expected_summary.counts[k]])),'expected_summary counts reproduced');
  const raw066=await ev066('LOT',FX.base,FX.trial,FX.cases);ok(JSON.stringify(raw066)===JSON.stringify(res),'r1 result = the unchanged 066 evaluator');
  o.schema=await outv(res);ok(o.schema===null,'r1 output schema holds');
  const tampered={...res,results:{...res.results,comparable:3}};o.tampered=await outv(tampered);ok(o.tampered==='comparable','the schema checker catches a wrong count');
  const uns=await r1(JSON.stringify({dimension:'LOT',base:FX.base,trial:{dimension:'SERIAL',mode:'OPTIONAL'},cases:FX.cases}));o.unsupported=uns.result;
  ok(uns.outcome==='EVALUATED'&&uns.result.state==='UNSUPPORTED'&&uns.result.reason_code==='DIMENSION_OUTSIDE_SELECTED'&&uns.result.results===null&&uns.result.native_effects===0,'UNSUPPORTED envelope carries native_effects 0 (the only r1 adaptation)');
  ok(await outv(uns.result)===null,'UNSUPPORTED output holds the schema');
  const refused=async(s,code)=>{const y=await r1(s);return y.outcome==='REFUSED'&&y.reason_code===code&&y.result===null&&y.native_effects===0;};
  o.ingress={
    malformed:await refused('{"dimension":"LOT",','INVALID_INPUT'),
    dup_top:await refused('{"dimension":"LOT","dimension":"LOT","base":'+JSON.stringify(FX.base)+',"trial":'+JSON.stringify(FX.trial)+',"cases":[]}','INVALID_INPUT'),
    dup_nested:await refused('{"dimension":"LOT","base":{"dimension":"LOT","mode":"REQUIRED","mode":"OPTIONAL"},"trial":'+JSON.stringify(FX.trial)+',"cases":[]}','INVALID_INPUT'),
    control_escape:await refused(JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:[{case_id:'A\u0001',dimension:'LOT',mandatory:true,complete_evidence:true}]}),'INVALID_INPUT'),
    extra_key:await refused(JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:[],callback:'x'}),'INVALID_INPUT'),
    not_object:await refused('[]','INVALID_INPUT'),
    too_many_cases:await refused(JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:Array.from({length:1001},(_,i)=>({case_id:'c'+i,dimension:'LOT',mandatory:true,complete_evidence:true}))}),'LIMIT_EXCEEDED'),
    too_many_bytes:await refused(JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:[{case_id:'x'.repeat(10),dimension:'LOT',mandatory:true,complete_evidence:true}],pad:'p'.repeat(1048576)}),'LIMIT_EXCEEDED')};
  ok(Object.values(o.ingress).every(Boolean),'ingress refusals before the evaluator: malformed, duplicate members (top and nested), control characters, extra key, not an object, case and byte limits');
  const ws=await r1(JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:FX.cases}).replace('{','{ \n\t'));ok(ws.outcome==='EVALUATED','JSON whitespace is not a control-character refusal');
  // compound failures: the pinned order (ingress, rule, case dimension / types, duplicates)
  const c1=await r1('{"dimension":"LOT","dimension":"x","base":{"dimension":"LOT","mode":"NOPE"},"trial":'+JSON.stringify(FX.trial)+',"cases":[]}');
  const c2=await r1(JSON.stringify({dimension:'LOT',base:{dimension:'LOT',mode:'NOPE'},trial:FX.trial,cases:[{case_id:'A',dimension:'SERIAL',mandatory:true,complete_evidence:true}]}));
  const c3=await r1(JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:[{case_id:'A',dimension:'SERIAL',mandatory:true,complete_evidence:true},{case_id:'A',dimension:'LOT',mandatory:1,complete_evidence:true}]}));
  o.order=[c1.reason_code,c2.result?.reason_code,c3.result?.reason_code];ok(JSON.stringify(o.order)==='["INVALID_INPUT","INVALID_RULE","DIMENSION_OUTSIDE_SELECTED"]','compound failures: ingress < rule < case dimension');
});

await test('HW4-03',async(o,ok)=>{
  const ev=async(cases,b=FX.base,t=FX.trial)=>(await r1(JSON.stringify({dimension:'LOT',base:b,trial:t,cases}))).result;
  const C=(id,m,e,d='LOT')=>({case_id:id,dimension:d,mandatory:m,complete_evidence:e});
  const all=await ev([C('A',false,true),C('B',false,false)],{dimension:'LOT',mode:'REQUIRED'},{dimension:'LOT',mode:'OPTIONAL'});o.available=all;
  ok(all.state==='AVAILABLE'&&all.reason_code===null,'choice 2: AVAILABLE iff >=1 comparable and all determinate');
  const emp=await ev([]);ok(emp.state==='PARTIAL'&&emp.reason_code==='EMPTY_CASE_SET'&&emp.results.changed_share===null,'choice 1: PARTIAL EMPTY_CASE_SET, null share');
  const nd=await ev([C('A',null,null)]);ok(nd.state==='PARTIAL'&&nd.reason_code==='NO_DETERMINATE_PAIR','choice 1: PARTIAL NO_DETERMINATE_PAIR');
  const dup=await ev([C('A',true,true),C('A',true,true)]);ok(dup.results.comparable+dup.results.unknown===1,'choice 3: an exact duplicate counts once');
  const cdup=await ev([C('A',true,true),C('A',true,false)]);ok(cdup.state==='UNSUPPORTED'&&cdup.reason_code==='CONFLICTING_DUPLICATE_CASE'&&cdup.results===null,'choice 3: a conflicting duplicate is UNSUPPORTED, no result');
  const ord=await ev([C('b',true,true),C('B',true,true),C('a',true,true)]);o.order=ord.results.case_metadata.map(c=>c.case_id);ok(JSON.stringify(o.order)==='["B","a","b"]','choice 4: case_metadata in bytewise (COLLATE C) order');
  const out=await ev([C('A',true,true,'SERIAL')]);ok(out.state==='UNSUPPORTED'&&out.reason_code==='DIMENSION_OUTSIDE_SELECTED'&&out.results===null,'choice 5: a case outside the selected dimension rejects the whole request');
  const rd=await ev([C('A',true,true)],{dimension:'SERIAL',mode:'REQUIRED'});ok(rd.state==='UNSUPPORTED'&&rd.reason_code==='DIMENSION_OUTSIDE_SELECTED','choice 6: both rule dimensions equal the selected dimension');
  const mixed=await ev(FX.cases);ok(mixed.state==='PARTIAL'&&mixed.reason_code===null&&mixed.results.unknown>0&&mixed.results.comparable>0,'choice 11: PARTIAL with unknown and comparable, reason null');
  const ty=await ev([{case_id:'A',dimension:'LOT',mandatory:'yes',complete_evidence:true}]);ok(ty.state==='UNSUPPORTED'&&ty.reason_code==='UNSUPPORTED_TYPE','choice 7 / 8: no coercion of a string boolean');
  const long=await ev([C('x'.repeat(161),true,true)]);ok(long.state==='UNSUPPORTED'&&long.reason_code==='UNSUPPORTED_TYPE','choice 8: case_id longer than 160 refused');
});

await test('HW4-04',async(o,ok)=>{
  o.admission=(await admin`SELECT f, split_part(coalesce(pol.typed_definition_admission(f),'ADMITTED'),':',1) AS why FROM unnest(ARRAY['formula_version_ref','formula_ref','TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','other_ref']) f`).map(x=>[x.f,x.why]);
  ok(JSON.stringify(o.admission)===JSON.stringify([['formula_version_ref','ADMITTED'],['formula_ref','ADMITTED'],['TRADE_SCAN_SCHEME','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],
    ['TRADE_MEASUREMENT_METHOD','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['UNIT_AND_ALIASES','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['UNIT_ROLE_AND_PACKAGE','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['other_ref','UNKNOWN_TYPED_FAMILY']]),'formula_version_ref admitted ([069] and formula_ref, HW5); the other holds unchanged');
  o.vol=(await admin`SELECT provolatile v FROM pg_proc WHERE oid='pol.typed_definition_admission(text)'::regprocedure`)[0].v;ok(o.vol==='i','the admission point stays immutable');
  await A.grant('req','RegisterRuleDefinitionEvidence');
  const cap=await nw(()=>c299('req',A,{scope_id:A.R,kind:'CAPABILITY_SCHEMA',subject_kind:'CAPABILITY_BLUEPRINT',subject_id:uuid(),quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha('c'),captured_at:past(),source_description:'x'},key('cap')));
  o.capability=cap.out;ok(HELD_KEY(cap.out,'EVIDENCE_PAIR_NOT_ADMITTED')&&cap.out.includes('is a 0.24r original pair')&&empty(cap.changed),'the capability pairs keep the 058 hold');
  const op=await nw(()=>c299('req',A,{scope_id:A.R,kind:'PARTY_CONSENT_EVIDENCE',subject_kind:'PARTY',subject_id:uuid(),quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha('o'),captured_at:past(),source_description:'x'},key('opn')));
  o.other=op.out;ok(HELD_KEY(op.out,'EVIDENCE_PAIR_NOT_ADMITTED')&&op.out.includes('RD-082')&&empty(op.changed),'every other pair keeps the 058 RD-082 hold');
  const opn=await nw(()=>c299('req',A,{scope_id:A.R,kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'OPENING_IMPORT_INTENT',subject_id:uuid(),quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha('o'),captured_at:past(),source_description:'x'},key('opn105')));
  o.opening=opn.out;ok(opn.out==='23514:evidence_artifact_request_invalid'&&empty(opn.changed),'[105] the opening pair is native: its incomplete request is 23514, nothing written');
  o.k1=(await admin`SELECT action_key||':'||handler||':'||handler_migration||':'||state AS r FROM iam.grantable_action WHERE action_key IN ('RegisterEvidenceArtifact','RegisterRuleDefinitionEvidence') ORDER BY 1`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['RegisterEvidenceArtifact:register_evidence_artifact:058:HELD','RegisterRuleDefinitionEvidence:register_evidence_artifact:068:SUPPORTED']),'K-1: the original row stays HELD; the narrow successor key is SUPPORTED');
  o.k5=(await admin`SELECT work_class||':'||array_to_string(handlers,',')||':'||handler_migration AS r FROM sas.action_work_class WHERE action_key='RegisterRuleDefinitionEvidence'`).map(r=>r.r);
  ok(JSON.stringify(o.k5)===JSON.stringify(['MANDATORY:register_evidence_artifact:068']),'K-5 MANDATORY');
  o.pair=(await admin`SELECT ops.rule_definition_pair_schema() p`)[0].p;ok(o.pair.recovered_original===false&&o.pair.schema_id==='mc04.rule-definition-pair.synthetic.r1'&&o.pair.label.includes('NOT the recovered'),'the pair schema is labelled synthetic-only, not the recovered original');
});

// ---------------------------------------------------------------- native chain (inside the live synthetic isolation context)
await test('HW4-00',async(o,ok)=>{   // before the live synthetic isolation marker exists: the native C/299 pair is synthetic-only
  const body=JSON.stringify({pre:true});
  const i=await nw(()=>intentFor(A,MODEL+'/0',sha(body)));o.c301=i.out;ok(HELD_KEY(i.out,'SYNTHETIC_CONTEXT_REQUIRED')&&empty(i.changed),'C/301 (066) is synthetic-only too');
  const r=await nw(()=>c299('req',A,artReq(A,uuid(),body),key('pre')));o.out=r.out;
  ok(HELD_KEY(r.out,'SYNTHETIC_CONTEXT_REQUIRED')&&r.out.includes('OA-R5')&&empty(r.changed),'outside the synthetic context: HELD (real evidence bytes are OA-R5), nothing written');
});
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{const route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}
  // a SYNTHETIC profile + pack + compatibility rule: the catalog is deployment-owned (043 B-3, no writer), inserted by the database owner
  const proof=await fx.seedEvidence(A.T,A.R,A.vf,{key:'hw4-pack-proof',body:'{"proof":"SYNTHETIC HW4 pack (NOT OPERATIONAL)"}'});
  PAIR={profile_version_id:uuid(),pack_version_id:uuid()};
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PAIR.profile_version_id},1,now(),now(),${'synthetic-hw4-profile-'+H.run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-hw4-profile-'+H.run,required_methods:[],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${PAIR.pack_version_id},${A.T},1,now(),now(),'synthetic-hw4-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'synthetic-hw4-pack',action_keys:['EnableTracking'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${PAIR.profile_version_id},${PAIR.pack_version_id},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
}
R=await resolved();
const docOf=(o={})=>{const d={scope_id:A.R};for(const f of R.order){if(CHAIN.includes(f))continue;d[f]=f==='supported_profile_pack_versions'?[PAIR]:R.fields[f].value;}return {...d,...o};};

await test('HW4-05',async(o,ok)=>{
  const cnt=async()=>(await admin`SELECT (SELECT count(*) FROM ops.evidence_artifact WHERE tenant_id=${A.T})::int a,(SELECT count(*) FROM ops.artifact_provenance WHERE tenant_id=${A.T})::int p`)[0];
  const body=JSON.stringify(docOf()),h=sha(Buffer.from(body));
  const it=await intentFor(A,MODEL+'/9',h);
  const req=artReq(A,it.intent_id,body),ik=key('a1');
  const a=await c299('req',A,req,ik);o.write=a;ok(a.replayed===false&&a.artifact_id&&a.command_receipt_id,'the native C/299 write');
  const [row]=await admin`SELECT c.action_key,c.contract_version,c.result_projection,a.content_hash,a.media_type,a.state,p.kind,p.subject_kind,p.subject_ref,encode(sha256(a.object_bytes),'hex') bh
    FROM ops.command_receipt c JOIN ops.artifact_provenance p ON p.producer_receipt_id=c.id JOIN ops.evidence_artifact a ON a.id=p.artifact_id WHERE c.id=${a.command_receipt_id}`;o.row=row;
  ok(row.action_key==='RegisterEvidenceArtifact'&&row.contract_version==='0.24r-evidence-pair-design'&&row.result_projection.status==='QUARANTINED','the 0.24r receipt wire is preserved');
  ok(row.content_hash===h&&row.bh===h&&row.kind==='RULE_DEFINITION_DOCUMENT'&&row.subject_ref===it.intent_id,'artifact bytes, digest and typed subject bound to the intent');
  o.audit=(await admin`SELECT count(*)::int n FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='ops.evidence_artifact' AND subject_id=${a.artifact_id}`)[0].n;ok(o.audit===1,'one audit record');
  let rv;const rp=await nw(async()=>{rv=await c299('req',A,req,ik);});o.replay={value:rv,changed:rp.changed};
  ok(rv?.replayed===true&&rv.artifact_id===a.artifact_id&&rv.command_receipt_id===a.command_receipt_id&&JSON.stringify(rp.changed)==='{"iam.scope_decision":1}','same-actor replay returns the original; only the authority decision is recorded');
  const n0=await cnt();
  const chg=await nw(()=>c299('req',A,{...req,source_description:'changed'},ik));ok(chg.out==='23505:idempotency_key_reused_with_different_payload','changed payload under the same key');
  const again=await nw(()=>c299('req',A,artReq(A,it.intent_id,body),key('a2')));o.consumed=again.out;ok(again.out==='23505:evidence_intent_already_consumed','one artifact per intent');
  const it2=await intentFor(A,MODEL+'/8',h);
  const mm=await nw(()=>c299('req',A,artReq(A,it2.intent_id,body,{bytes:body+' '}),key('a3')));o.content=mm.out;ok(mm.out==='23514:evidence_artifact_content_mismatch','bytes that do not hash to the expected digest');
  const it3=await intentFor(A,MODEL+'/7',sha('other'));
  const dg=await nw(()=>c299('req',A,artReq(A,it3.intent_id,body),key('a4')));o.digest=dg.out;ok(dg.out==='23514:evidence_intent_digest_mismatch','the intent target digest binds the bytes');
  const nj='not json',it4=await intentFor(A,MODEL+'/6',sha(nj));
  const md=await nw(()=>c299('req',A,artReq(A,it4.intent_id,nj),key('a5')));o.media=md.out;ok(md.out==='23514:evidence_artifact_media_invalid','only a UTF-8 JSON object');
  const ng=await nw(()=>c299('nob',A,artReq(A,it2.intent_id,body),key('a6')));o.no_grant=ng.out;ok(String(ng.out).startsWith('42501:'),'no RegisterRuleDefinitionEvidence grant: refused');
  const un=await nw(()=>c299('req',A,artReq(A,uuid(),body),key('a7')));o.unknown_intent=un.out;ok(un.out==='23503:evidence_intent_unknown','an unknown intent');
  const fut=await nw(()=>c299('req',A,artReq(A,it2.intent_id,body,{captured:future(120_000)}),key('a8')));o.future_capture=fut.out;ok(fut.out==='23514:evidence_artifact_capture_time_invalid','a capture time in the future');
  const ref=await nw(()=>c299('req',A,{...artReq(A,it2.intent_id,body),quarantined_object_ref:`${uuid()}/${uuid()}`},key('a9')));ok(ref.out==='23514:evidence_artifact_request_invalid','an object ref outside the tenant');
  const it5=await intentFor(A,MODEL+'/5',h,{expires:future(1500)});await sleep(2600);
  const ex=await nw(()=>c299('req',A,artReq(A,it5.intent_id,body),key('a10')));o.expired=ex.out;ok(ex.out==='23514:evidence_intent_expired','an expired intent');
  const n1=await cnt();ok(n1.a===n0.a&&n1.p===n0.p,'nothing written by any refusal');
});

await test('HW4-06',async(o,ok)=>{
  const version=MODEL+'/1';
  o.empty=await tviol(docOf({supported_profile_pack_versions:[]}));ok(o.empty==='binding_empty:supported_profile_pack_versions','the default [] is refused: no qualified pair');
  o.unqualified=await tviol(docOf({supported_profile_pack_versions:[{profile_version_id:PAIR.profile_version_id,pack_version_id:uuid()}]}));ok(o.unqualified==='binding_unqualified:supported_profile_pack_versions','an unregistered pack id is refused');
  o.policy_value=await tviol(docOf({supported_profile_pack_versions:R.fields.supported_profile_pack_versions.value}));ok(o.policy_value==='binding_type:supported_profile_pack_versions','the policy object is not a binding');
  o.digest=await tviol(docOf({formula_digest:sha('other')}));ok(o.digest==='const:formula_digest','a changed source value is refused');
  o.limits=await tviol(docOf({runtime_compute_limits:{...R.fields.runtime_compute_limits.value,max_cases:10000}}));ok(o.limits==='const:runtime_compute_limits','a caller cannot override the limits');
  o.exact=await tviol(docOf());ok(o.exact===null,'the exact document passes');
  const bad=await evidence(A,version,docOf({readiness_rules:{...READINESS,optional_inheritance:true}}));
  const b=await nw(()=>treq('req',A,{version,...bad,key:key('bad')}));o.bad=b.out;ok(b.out==='23514:typed_definition_parameters_invalid: const:readiness_rules'&&empty(b.changed),'a changed readiness rule is refused before any write');
  const ev=await evidence(A,version,docOf());
  const q=await treq('req',A,{version,...ev,key:key('q')});o.request=q;ok(q.required_reviewers===2&&q.replayed===false,'request on the ordinary route, policy quorum 2');
  const self=await refusal(()=>review('req',A,q.request_id));o.self_review=self;ok(self.startsWith('42501:')||self.startsWith('23514:'),'the author cannot review');
  const r1v=await review('rev1',A,q.request_id);const d=await review('rev2',A,q.request_id);
  o.acceptance={kind:'SYNTHETIC_ACCEPTANCE',label:'NOT QUALIFIED / NOT OPERATIONAL',reviewers:[S('rev1'),S('rev2')],decision:d.decision_id,oa:'OA-R1 real qualified reviewer pending'};
  o.review_comments=(await admin`SELECT count(*)::int n FROM pol.review_vote WHERE tenant_id=${A.T} AND comment=${ACCEPT}`.catch(()=>[{n:null}]))[0].n;
  const g=await treg('req',A,{approval:d.decision_id,from:future(5000),key:key('g')});o.register=g;
  const [row]=await admin`SELECT family_key,version_key,schema_version,definition_hash,definition_artifact_id FROM pol.registered_definition WHERE id=${g.definition_id}`;o.row=row;
  ok(row.family_key===FAMILY&&row.version_key===version&&row.schema_version===SCHEMA&&row.definition_hash===ev.hash&&row.definition_artifact_id===ev.artifact,'one registered formula_version_ref definition: exactly the reviewed native artifact');
  o.consumed=await refusal(()=>treg('req',A,{approval:d.decision_id,from:future(5000),key:key('g2')}));ok(o.consumed==='23505:approval_already_consumed','an approval is consumed once');
  o.immutable=await refusal(()=>admin`UPDATE pol.registered_definition SET effective_to=now()+interval '1 day' WHERE id=${g.definition_id}`);ok(o.immutable.startsWith('55000:')||o.immutable.endsWith('immutable'),'the registered definition is immutable');
  o.cmd=(await admin`SELECT command FROM pol.typed_definition_command WHERE tenant_id=${A.T} AND family_key=${FAMILY} ORDER BY recorded_at`).map(r=>r.command);
  ok(JSON.stringify(o.cmd)===JSON.stringify(['RequestTypedDefinition','RegisterTypedDefinition']),'one request and one register command row');
  H.OUT.tr02_definition={status:'PASS',observed:{definition_id:g.definition_id,artifact:ev.artifact,hash:ev.hash}};
});

await test('HW4-07',async(o,ok)=>{
  o.props=(await admin`SELECT p.oid::regprocedure::text s, p.provolatile v, p.prosecdef d, coalesce(array_to_string(p.proconfig,','),'') c,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') a, has_function_privilege('c10_definer',p.oid,'EXECUTE') x, p.prosrc src
    FROM pg_proc p WHERE p.oid = ANY (${NEW_FUNCS}::regprocedure[]) ORDER BY 1`).map(r=>({s:r.s,v:r.v,d:r.d,c:r.c,a:r.a,x:r.x,g:G_NAMES.test(r.src)}));
  ok(o.props.length===7&&o.props.every(p=>!p.d&&p.c==='search_path=pg_catalog'&&!p.a&&p.x&&!p.g),'seven new functions: invoker, pinned search_path, definer-only, no G object named (H09)');
  ok(o.props.every(p=>p.s==='pol.json_duplicate_member(json)'?p.v==='i':p.v==='s'),'STABLE plug points and validators (IMMUTABLE only for the pure duplicate scan)');
  const f=await fdef('api.register_evidence_artifact(text,uuid,jsonb,text)');
  const at=s=>f.indexOf(s);o.order=['live_synthetic_marker','_mint_scoped','resource_admission','ops.evidence_artifact.key:','INSERT INTO ops.occurrence'].map(at);
  ok(o.order.every((x,i,a)=>x>0&&(i===0||a[i-1]<x)),'C/299 order: synthetic context < authority < admission < key lock < write');
  ok(!G_NAMES.test(f),'C/299 names no G object');
  const [m]=await admin`SELECT md5(prosrc) m, encode(sha256(convert_to(prosrc,'UTF8')),'hex') h, provolatile v, prosecdef d, array_to_string(proconfig,',') c,
      has_function_privilege('c10_app_writer',oid,'EXECUTE') a, (SELECT count(*)::int FROM pg_proc q WHERE q.proname='tracking_model_source') n FROM pg_proc WHERE oid='pol.tracking_model_source()'::regprocedure`;
  o.e6=m;ok(m.m==='1209f09d4c872fd5196071c894cf7881'&&m.h==='0a9d775cb84f722b4013ec3ae97a4cdc7f979c6160b7a2800b41aaa165cbda5a'&&m.v==='i'&&!m.d&&m.c==='search_path=pg_catalog'&&!m.a&&m.n===1,
    'E-6: pol.tracking_model_source pinned (body md5 + sha256), IMMUTABLE, invoker, definer-only, one signature');
  o.grants=(await admin`SELECT t, has_table_privilege('c10_definer',t,'INSERT') i, has_table_privilege('c10_app_writer',t,'INSERT') a FROM unnest(ARRAY['ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject']) t`);
  ok(o.grants.every(g=>g.i&&!g.a),'definer-only INSERT on the three evidence tables');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_hw4_postgres');
