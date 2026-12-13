// B03 held work HW2 (migration 066, K-3 slice HW2; receipt key b03_hw2_postgres): TR-01..TR-08 of the EnableTracking re-entry (MC04 tracking
// ruling 2026-12-08, Drive 1rXInFhC9ohs5ET6yeDNuGQ9dK2WuXhzJiLzUVluhKco, s7.2), bounded by the combined ruling MC04-COMBINED-B03EXIT-B04-20261211
// (Drive 1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY) s5.3 / s5.4. Re-entry record: governance/B03-PRE-B04-E2-TR.json.
// What this suite proves is a technical prerequisite only: no TR item is PASS without its independent non-author review, the qualified
// stock / food-safety and accounting review, exact-head CI and the final MC04 readback (governance/B03-PRE-B04-E2-TR.json tr).
//   HW2-01  TR-01 source pins: pol.tracking_model_source() holds the selected formula record whose canonical sha256 is the source record hash
//           57a60c90..., the source fixtures (canonical sha256 pinned here), the exact member hashes / pointers, the 17 07E40R manifest fields in
//           source order with their disposition (four NOT_IN_SOURCE, model_input_schema prose only), family formula_version_ref, HELD status.
//   HW2-02  TR-05 fixture reproduction: pol.tracking_coverage_outcome on the pinned new_exact_synthetic_case returns exactly expected_by_case,
//           expected_summary, expected_state PARTIAL and zero native effects.
//   HW2-03  the case evaluator: all 27 mode x mandatory x complete_evidence cases against an independent reading of the source sentence.
//   HW2-04  typed refusals and edges: conflicting duplicate, identical duplicate once, case or rule outside the selected dimension, unknown
//           mode, missing key vs explicit null, wrong type, extra key (callback / effect opcode), empty set, two unknowns (no ratio), all
//           determinate (AVAILABLE), replay identical.
//   HW2-05  purity: immutable, not SECURITY DEFINER, executable by the definer only (the app role is refused), nothing written by any call.
//   HW2-06  TR-02 (HW4, 068): formula_version_ref admitted at the single admission point once the MC04 ruling completed the manifest;
//           C/278 still needs authority; the four other HW1 families keep their HW1 holds ([069] HW5 admitted formula_ref).
//   HW2-07  TR-04 / TR-06: [070 HW6] EnableTracking and CreateImpactPreview admitted (synthetic only), nothing written without a grant or a
//           complete request; [069] rpt.source_snapshot
//           SOURCE_SNAPSHOT_NATIVE_ONLY for an owner insert (HW5 native C/74); sim.* and pol.tracking_version empty.
// Usage: node tests/b03-hw2-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,one,refusal,DAY} from './lib-b03.mjs';

const H=await harness('hw2',['req','op']);
const {admin,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const canon=x=>Array.isArray(x)?'['+x.map(canon).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canon(x[k])).join(',')+'}':JSON.stringify(x);
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const FV='RuleProfileDifference.TrackingCoverageOutcome@1.0-cp0023';
const FORMULA_SHA='57a60c904e29b28b6443a85f6bda2f8986a5131872c5bda17f37357678814c02';
const FIXTURES_SHA='69917c825dba136ebc3fd09765f9057a8e4d27c05403a0d9a71546860c05a1bb';   // canonical /fixtures of G03_39 (computed from the member)
const MANIFEST=['model_key','revision','family_key','model_input_schema','output_schema','unit_and_currency_basis','source_projection_keys_and_versions',
  'readiness_rules','supported_profile_pack_versions','deterministic_algorithm_key_and_version','formula_digest','constraint_spec','fixture_evidence_id',
  'independent_review_id','runtime_compute_limits','effective_scope','effective_interval'];   // 07E40R/03 /model_manifest_fields, source order
const MEMBERS={selected_formula:'0fcdb6121e53f60fa4cb5469a762429efd13664626bed0ce327ef1eadf092fda',fixtures:'0fcdb6121e53f60fa4cb5469a762429efd13664626bed0ce327ef1eadf092fda',
  model_contract:'89f0fd32a3a63d1a3866683834be80820381438df3ee1827d7ac007c38808c02',binding:'4c67b2c0bf7f3a596b97101ea804c8b1f2ef309f8d680260abd8884fbaf0fa19',
  native_command:'e2870d327e21eb36c239ed6eddb948ea5ccb1ff844522f4bda01b765cd4c5897'};
const evalq=(dim,base,trial,cases)=>admin`SELECT pol.tracking_coverage_outcome(${dim},${admin.json(base)}::jsonb,${admin.json(trial)}::jsonb,${admin.json(cases)}::jsonb) AS r`
  .then(r=>r[0].r,e=>`${e.code}:${e.message}`);
const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.family},${o.dkey},${o.version},
  ${o.schema},${uuid()}::uuid,${sha('x')},${uuid()}::uuid,${new Date(Date.now()+DAY)}::timestamptz,${o.key})`.then(one));
const LOT=(mode)=>({dimension:'LOT',mode});
const kase=(id,mandatory,complete,dimension='LOT')=>({case_id:id,dimension,mandatory,complete_evidence:complete});

let A,SRC;
try{
({A}=await setup({A:['req','op']}));
await A.grant('req','OpenEvidenceIntent');
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};

await test('HW2-01',async(o,ok)=>{
  SRC=await admin`SELECT pol.tracking_model_source() AS s`.then(r=>r[0].s);
  o.formula_sha256=sha(canon(SRC.selected_native_formula));ok(o.formula_sha256===FORMULA_SHA,'the stored formula is exactly the pinned source record');
  ok(SRC.selected_native_formula.version===FV&&SRC.formula_version===FV,'formula version');
  o.fixtures_sha256=sha(canon(SRC.fixtures));ok(o.fixtures_sha256===FIXTURES_SHA,'the stored fixtures are exactly the source fixtures');
  const src=Object.fromEntries(SRC.sources.map(s=>[s.role,s]));o.roles=Object.keys(src);
  for(const [r,h] of Object.entries(MEMBERS))ok(src[r]?.member_sha256===h,`${r}: member sha256 pinned`);
  ok(src.selected_formula.record_sha256===FORMULA_SHA&&src.fixtures.record_sha256===FIXTURES_SHA,'record hashes pinned');
  ok(src.native_command.record_sha256==='57b456fce3f3422ad51e69eeb3882be9c0e9fd118c10296ecc1ef4fc60e5f176'&&src.native_command.pointer==='/commands/8','C/8 record pinned');
  o.manifest=SRC.manifest.map(m=>[m.field,m.disposition]);
  ok(JSON.stringify(SRC.manifest.map(m=>m.field))===JSON.stringify(MANIFEST),'exactly the 17 source manifest fields, in source order');
  o.not_in_source=SRC.manifest.filter(m=>m.disposition==='NOT_IN_SOURCE').map(m=>m.field);
  ok(JSON.stringify(o.not_in_source)===JSON.stringify(['readiness_rules','supported_profile_pack_versions','constraint_spec','runtime_compute_limits']),'four fields have no source value');
  ok(SRC.manifest.filter(m=>m.disposition==='NOT_IN_SOURCE').every(m=>m.value===null),'no invented value');
  ok(SRC.manifest.find(m=>m.field==='model_input_schema').disposition==='SOURCE_PROSE_ONLY','input schema is prose only in the source');
  ok(SRC.manifest.find(m=>m.field==='formula_digest').value===FORMULA_SHA,'formula digest is the source record hash');
  // review round 1 S3/S4: a SOURCE_DEFINED row carries its source value (paraphrases are SOURCE_DERIVED, an unpinned schema is SOURCE_NOT_PINNED);
  // every source is hash-pinned or says it is not
  o.source_defined_without_value=SRC.manifest.filter(m=>m.disposition==='SOURCE_DEFINED'&&m.value===null).map(m=>m.field);
  ok(o.source_defined_without_value.length===0,'no SOURCE_DEFINED row without its source value');
  o.unpinned=SRC.sources.filter(s=>!s.member_sha256).map(s=>[s.role,s.pin_status??null]);
  ok(o.unpinned.every(([,p])=>typeof p==='string'&&p.startsWith('NOT_PINNED')),'every unpinned source says NOT_PINNED');
  ok(SRC.family_key==='formula_version_ref'&&SRC.publication_status==='HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW','family and held publication status');
  o.fn=(await admin`SELECT provolatile v, prosecdef d FROM pg_proc WHERE oid='pol.tracking_model_source()'::regprocedure`)[0];ok(o.fn.v==='i'&&o.fn.d===false,'immutable code');
});

await test('HW2-02',async(o,ok)=>{
  const fx=SRC.fixtures.new_exact_synthetic_case;
  const r=await evalq('LOT',fx.base,fx.trial,fx.cases);o.result=r;
  ok(r.formula_version===FV,'formula version');
  ok(r.state===fx.expected_state,`state ${fx.expected_state}`);
  ok(canon(r.results.case_metadata)===canon(fx.expected_by_case),'every case exactly as expected_by_case');
  const s=fx.expected_summary,x=r.results;
  ok(canon(x.counts)===canon(s.counts),'3x3 matrix');ok(x.comparable===s.comparable&&x.changed===s.changed&&x.unknown===s.unknown,'comparable / changed / unknown');
  ok(canon(x.changed_share)===canon(s.changed_share),'exact share 1/2');ok(r.native_effects===fx.expected_native_effects,'zero native effects');
});

await test('HW2-03',async(o,ok)=>{
  // independent reading of /selected_native_formula/case_evaluator
  const want=(mode,m,c)=>mode==='REQUIRED'?(c===null?['UNKNOWN','UNKNOWN']:c?['POSITIVE','REQUIRED_EVIDENCE_COMPLETE']:['NEGATIVE','REQUIRED_EVIDENCE_MISSING'])
    :(m===null?['UNKNOWN','UNKNOWN']:m?['NEGATIVE','MANDATORY_MODE_INELIGIBLE']:['POSITIVE','OPTIONAL_MODE_ELIGIBLE']);
  o.bad=[];
  for(const mode of ['REQUIRED','OPTIONAL','UNTRACKED'])for(const m of [true,false,null])for(const c of [true,false,null]){
    const r=await evalq('LOT',LOT(mode),LOT('REQUIRED'),[kase('X',m,c)]);const d=r.results.case_metadata[0];
    const [oc,det]=want(mode,m,c);if(d.base!==oc||d.base_detail!==det)o.bad.push({mode,m,c,got:[d.base,d.base_detail]});}
  ok(o.bad.length===0,'27 cases follow the source case evaluator');
});

await test('HW2-04',async(o,ok)=>{
  const U=r=>r&&r.state==='UNSUPPORTED'&&r.results===null;
  o.conflict=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[kase('A',true,true),kase('A',true,false)]);ok(U(o.conflict)&&o.conflict.reason_code==='CONFLICTING_DUPLICATE_CASE','conflicting duplicate key UNSUPPORTED');
  o.identical=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[kase('A',true,true),kase('A',true,true)]);ok(o.identical.results.comparable===1&&o.identical.results.case_metadata.length===1,'identical duplicate counts once');
  o.case_dim=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[kase('A',true,true,'SERIAL')]);ok(U(o.case_dim)&&o.case_dim.reason_code==='DIMENSION_OUTSIDE_SELECTED','case outside the selected dimension');
  o.rule_dim=await evalq('LOT',{dimension:'SERIAL',mode:'REQUIRED'},LOT('OPTIONAL'),[kase('A',true,true)]);ok(U(o.rule_dim),'rule outside the selected dimension');
  o.mode=await evalq('LOT',LOT('PREFERRED'),LOT('OPTIONAL'),[kase('A',true,true)]);ok(U(o.mode)&&o.mode.reason_code==='INVALID_RULE','unknown mode');
  o.missing=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[{case_id:'A',dimension:'LOT',mandatory:true}]);ok(U(o.missing)&&o.missing.reason_code==='UNSUPPORTED_TYPE','a missing key is not null');
  o.explicit_null=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[kase('A',null,null)]);ok(o.explicit_null.results.unknown===1,'explicit null is unknown');
  o.string_bool=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[kase('A','true',true)]);ok(U(o.string_bool),'no coercion of "true"');
  o.callback=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[{...kase('A',true,true),handler:'api.enable_tracking'}]);ok(U(o.callback),'an extra key (callback / effect opcode) is refused');
  o.rule_extra=await evalq('LOT',{...LOT('REQUIRED'),effect:'WRITE'},LOT('OPTIONAL'),[kase('A',true,true)]);ok(U(o.rule_extra),'an extra rule key is refused');
  o.empty=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[]);
  ok(o.empty.state==='PARTIAL'&&o.empty.reason_code==='EMPTY_CASE_SET'&&o.empty.results.comparable===0&&o.empty.results.changed_share===null&&o.empty.results.unknown===0,'empty set: zero counts, null share');
  o.two_unknown=await evalq('LOT',LOT('REQUIRED'),LOT('OPTIONAL'),[kase('A',null,null),kase('B',null,null)]);
  ok(o.two_unknown.results.changed_share===null&&o.two_unknown.results.unknown===2&&o.two_unknown.state==='PARTIAL','two unknowns yield no ratio');
  o.all_known=await evalq('LOT',LOT('REQUIRED'),LOT('UNTRACKED'),[kase('A',true,true),kase('B',false,false)]);
  ok(o.all_known.state==='AVAILABLE'&&o.all_known.reason_code===null&&canon(o.all_known.results.changed_share)===canon({numerator:2,denominator:2}),'all determinate: AVAILABLE, exact unreduced share');
  const fx=SRC.fixtures.new_exact_synthetic_case;
  ok(canon(await evalq('LOT',fx.base,fx.trial,fx.cases))===canon(await evalq('LOT',fx.base,fx.trial,[...fx.cases].reverse())),'replay (any order) is identical');
  o.null_args=await evalq(null,LOT('REQUIRED'),LOT('OPTIONAL'),[]);ok(U(o.null_args),'null dimension refused');
});

await test('HW2-05',async(o,ok)=>{
  o.fn=(await admin`SELECT p.oid::regprocedure::text f, provolatile v, prosecdef d, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') def, prosrc ~* '(insert|update|delete)[[:space:]]|perform[[:space:]]+api|execute[[:space:]]' writes
    FROM pg_proc p WHERE p.oid IN ('pol.tracking_coverage_outcome(text,jsonb,jsonb,jsonb)'::regprocedure,'pol.tracking_case_outcome(text,jsonb)'::regprocedure,'pol.tracking_model_source()'::regprocedure) ORDER BY 1`);
  ok(o.fn.length===3&&o.fn.every(r=>r.v==='i'&&r.d===false&&r.app===false&&r.def===true&&r.writes===false),'immutable, invoker, definer-only, no write statement');
  o.app_call=await refusal(()=>as('req',tx=>tx`SELECT pol.tracking_coverage_outcome('LOT','{}'::jsonb,'{}'::jsonb,'[]'::jsonb)`));ok(o.app_call.startsWith('42501:'),'the app role cannot call the evaluator');
  const fx=SRC.fixtures.new_exact_synthetic_case;
  const r=await nw(()=>evalq('LOT',fx.base,fx.trial,fx.cases));o.changed=r.changed;ok(empty(r.changed),'an evaluation writes nothing');
});

await test('HW2-06',async(o,ok)=>{
  // HW4 (068): the MC04 final ruling (MC04-TR-MANIFEST-SYN-20261211-r1) completes the manifest; formula_version_ref is admitted at the single
  // admission point (registration itself: tests/b03-hw4-postgres.mjs). The HW1 families keep their holds.
  o.admission=(await admin`SELECT pol.typed_definition_admission('formula_version_ref') AS a`)[0].a;ok(o.admission===null,'formula_version_ref admitted (068)');
  o.manifest=(await admin`SELECT pol.tracking_manifest_resolved()->>'state' AS s`)[0].s;ok(o.manifest==='COMPLETE','the manifest is COMPLETE');
  const q=await nw(()=>treq('req',A,{family:'formula_version_ref',dkey:'x',version:'x/1',schema:'x.v1',key:key('fvrq')}));
  o.request=q.out;ok(q.out.startsWith('42501:')&&empty(q.changed),'C/278 without a grant: authority held, nothing written');
  o.hw1=(await admin`SELECT f, pol.typed_definition_admission(f) AS why FROM unnest(ARRAY['formula_ref','TRADE_SCAN_SCHEME','TRADE_MEASUREMENT_METHOD','UNIT_AND_ALIASES','UNIT_ROLE_AND_PACKAGE','other_ref']) f`)
    .map(x=>[x.f,(x.why||'').split(':')[0]]);
  ok(JSON.stringify(o.hw1)===JSON.stringify([['formula_ref',''],['TRADE_SCAN_SCHEME','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['TRADE_MEASUREMENT_METHOD','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],
    ['UNIT_AND_ALIASES','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['UNIT_ROLE_AND_PACKAGE','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['other_ref','UNKNOWN_TYPED_FAMILY']]),'the four HW1 holds are unchanged; [069] formula_ref admitted (HW5)');
  o.registered=(await admin`SELECT count(*)::int n FROM pol.registered_definition WHERE family_key='formula_version_ref'`)[0].n;ok(o.registered===0,'no formula_version_ref definition in this suite');
});

await test('HW2-07',async(o,ok)=>{
  const et=await nw(()=>as('req',tx=>tx`SELECT * FROM api.enable_tracking(${S('req')},${A.T}::uuid,${tx.json({scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(),policy_version_id:uuid()})}::jsonb,${key('et')})`));
  // [070 HW6] TR-04 / TR-06 are admitted (synthetic only; b03-hw6 proves the chain): here, without a grant and without a preview, nothing is written
  o.enable_tracking=et.out;ok(et.out.startsWith('42501:')&&empty(et.changed),'[070] TR-06: EnableTracking admitted; no grant: authority held, nothing written');
  const pv=await nw(()=>as('req',tx=>tx`SELECT * FROM api.create_impact_preview(${S('req')},${A.T}::uuid,${tx.json({scope_id:A.R})}::jsonb,${key('pv')})`));
  o.create_preview=pv.out;ok(pv.out==='23514:impact_preview_request_invalid'&&empty(pv.changed),'[070] TR-04: CreateImpactPreview admitted; an incomplete request is invalid, nothing written');
  o.source_snapshot=await refusal(()=>admin`INSERT INTO rpt.source_snapshot (id,tenant_id,scope_id,projection_key,metric_version_id,source_cutoff,filter_digest,source_manifest_ref,snapshot_hash,coverage_state)
    VALUES (${uuid()},${A.T},${A.R},'tracking.coverage',${uuid()},now(),${sha('f')},${uuid()},${sha('s')},'UNKNOWN')`);
  ok(HELD_KEY(o.source_snapshot,'SOURCE_SNAPSHOT_NATIVE_ONLY'),'[069] TR-03: T/366 written only by its native C/74 producer (b03-hw5 proves it); an owner insert is HELD');
  o.rows=(await admin`SELECT (SELECT count(*) FROM pol.tracking_version)::int t,(SELECT count(*) FROM sim.scenario)::int s,(SELECT count(*) FROM sim.assumption_set)::int a,
      (SELECT count(*) FROM sim.simulation_run)::int r,(SELECT count(*) FROM sim.impact_preview)::int p`)[0];
  ok(Object.values(o.rows).every(v=>v===0),'no tracking version, scenario, assumption, run or preview exists');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_hw2_postgres');
