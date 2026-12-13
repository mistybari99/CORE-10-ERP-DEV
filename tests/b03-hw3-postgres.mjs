// B03 held work HW3 (migration 067 PROVISIONAL, K-3 slice HW3; receipt key b03_hw3_postgres): the value-independent preparation of the
// E-2 formula_version_ref registration and TR-01 / TR-02 / TR-06 under the Owner rule CR-OWNER-SYNTHETIC-COMPLETE-20261211 (MC04 ruling
// CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11 not yet on Drive: "prepare the code paths and tests that do not depend on the missing
// values"). Every write path stays HELD at one single admission point; no value is invented.
// HW4 (068) applied the MC04 final ruling on top of 067 (MC04-TR-MANIFEST-SYN-20261211-r1): the plug point now carries the six ruling values
// (provenance MC04_CORRECTION), the manifest is COMPLETE and formula_version_ref is admitted at the single admission point. The cases below that
// read the plug points assert the 068 state (marked [068]); the rest is unchanged 067 behaviour. The rehearsal now runs on the real manifest
// with a SYNTHETIC profile / pack binding (the catalog is deployment-owned, 043 B-3).
// HW5 (069) admitted formula_ref and set a labelled SYNTHETIC mandatory default inside the isolation context (assertions marked [069]).
// HW6 (070) admitted EnableTracking at the chain admission point (synthetic only; COMPLETE previews of the current authority epoch, consumed
// once) and gave the four sim tables their native producers C/78 / C/300 (assertions marked [070]; the native chain is b03-hw6).
// PRODUCT STATE (067 as shipped, [068] / [069] / [070] where HW4 / HW5 / HW6 changed it):
//   HW3-01  TR-01 manifest plug point: pol.tracking_manifest_supplied() is empty; pol.tracking_manifest_resolved() is INCOMPLETE, missing
//           exactly the four NOT_IN_SOURCE fields, model_input_schema (prose only) and output_schema (not pinned); every SOURCE_DEFINED /
//           SOURCE_DERIVED value is the 066 pin (provenance SOURCE); the four CHAIN_BOUND fields are chain-bound.
//   HW3-02  TR-02 document validator: with the shipped manifest every document is refused manifest_incomplete:model_input_schema.
//   HW3-03  TR-02 chain wiring: formula_version_ref has a family source (07E40R /model_manifest_fields, schema 1.0-cp0023-model-manifest),
//           the typed validator dispatches to the manifest validator, the key is model_key, the command table admits the
//           family; the pins stay immutable code (status MANIFEST_PINNED; the manifest state is the resolver's); the 066 hold is unchanged (C/301 and C/278 HELD TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED, nothing written); HW1 holds unchanged.
//   HW3-04  TR-06 C/8: pol.tracking_chain_admission('EnableTracking') returns exactly the 055 hold; api.enable_tracking raises exactly the 055
//           text (validation and selector holds first, unchanged), nothing written; the mandatory source plug point is UNKNOWN; the producer
//           guard keeps every owner insert out of the nine G tables.
//   HW3-05  purity and privileges of the six new functions; registry (K-1 unchanged, K-5 EnableTracking MANDATORY); the commit's order
//           (chain admission < authority < admission < key lock).
// RE-ENTRY REHEARSAL (HW3-R*: NOT admission, NOT product acceptance, NOT an MC04 value). In this disposable database only, the database owner
// replaces the plug points and admission points with clearly labelled SYNTHETIC values, as the later forward migration would with the MC04
// ruling's values; the R1 qualified reviewer is exercised by labelled synthetic role-holders (rev1, rev2) and recorded SYNTHETIC_ACCEPTANCE.
//   HW3-R01 SYNTHETIC_SETTING manifest: COMPLETE and synthetic; conflicts (a source value replaced, a chain-bound field supplied, an unknown
//           field, a malformed entry, a synthetic setting replacing a SOURCE_DERIVED reading) make it CONFLICT; MC04_SUPPLIED may correct a reading.
//   HW3-R02 the document validator on the complete manifest: the exact document passes; missing / extra / changed / malformed scope refused.
//   HW3-R03 the full typed chain for formula_version_ref: C/301 -> C/299 pair (synthetic fixture) -> request -> two synthetic reviewers ->
//           C/278 register: one immutable pol.registered_definition row (family formula_version_ref, schema 1.0-cp0023-model-manifest);
//           a changed formula_digest and a synthetic value not in the manifest are refused before any write.
//   HW3-R04 the C/8 commit on a synthetic preview chain (scenario / assumption set / run / preview written by the database owner: C/78 and
//           C/300 have no producer): pre_state PREVIEWED, policy, expected version, idempotency, coverage, mandatory guard, authority.
//   HW3-R05 the shipped functions restored: every hold is back, byte for byte.
// Usage: node tests/b03-hw3-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal,DAY} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','nob'];
const H=await harness('hw3',ROLES);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const FAMILY='formula_version_ref',SCHEMA='1.0-cp0023-model-manifest',MODEL='RuleProfileDifference.TrackingCoverageOutcome';
const MANIFEST=['model_key','revision','family_key','model_input_schema','output_schema','unit_and_currency_basis','source_projection_keys_and_versions',
  'readiness_rules','supported_profile_pack_versions','deterministic_algorithm_key_and_version','formula_digest','constraint_spec','fixture_evidence_id',
  'independent_review_id','runtime_compute_limits','effective_scope','effective_interval'];
const MISSING=['model_input_schema','output_schema','readiness_rules','supported_profile_pack_versions','constraint_spec','runtime_compute_limits'];
const CHAIN=['fixture_evidence_id','independent_review_id','effective_scope','effective_interval'];
const ET_HELD='55000:HELD: PREVIEW_CHAIN_HELD: EnableTracking commit; re-entry before B04 admission (B04 stock lot and expiry stand on it): TR-01..TR-08 of mc04_rulings_2026_12_08';
// SYNTHETIC rehearsal values (CR-OWNER-SYNTHETIC-COMPLETE: settings with SYNTHETIC defaults). NOT MC04 values; never shipped.
const SRCLBL='SYNTHETIC-HW3-REHEARSAL (not an MC04 value)';
const SYN={
  model_input_schema:{$comment:'SYNTHETIC-HW3',type:'object',required:['dimension','base','trial','cases']},
  output_schema:{$comment:'SYNTHETIC-HW3',type:'object',required:['formula_version','state','reason_code','results','native_effects']},
  readiness_rules:['SYNTHETIC-HW3: every case carries mandatory and complete_evidence (boolean or explicit null)'],
  supported_profile_pack_versions:['SYNTHETIC-HW3-PACK@0'],
  constraint_spec:{$comment:'SYNTHETIC-HW3',max_cases:1000},
  runtime_compute_limits:{$comment:'SYNTHETIC-HW3',max_cases:1000,max_ms:1000}};
const supplied=(o=SYN,prov='SYNTHETIC_SETTING')=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,{value:v,provenance:prov,source:SRCLBL}]));
const setSupplied=s=>admin.unsafe(`CREATE OR REPLACE FUNCTION pol.tracking_manifest_supplied() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $q$ SELECT $j$${JSON.stringify(s)}$j$::jsonb $q$`);
const resolved=()=>admin`SELECT pol.tracking_manifest_resolved() AS r`.then(r=>r[0].r);
const mviol=d=>admin`SELECT pol.tracking_manifest_violation(${admin.json(d)}::jsonb) AS v`.then(r=>r[0].v,e=>`${e.code}:${e.message}`);
const tviol=d=>admin`SELECT pol.typed_definition_violation(${FAMILY},${admin.json(d)}::jsonb) AS v`.then(r=>r[0].v,e=>`${e.code}:${e.message}`);
const fdef=sig=>admin`SELECT pg_get_functiondef(${sig}::regprocedure) AS d`.then(r=>r[0].d);

// a second SYNTHETIC ES256 key pinned for the settings pipeline (as tests/b03-hw1-postgres.mjs)
const ISS='https://synthetic-idp.invalid/auth/v1',KID='hw3-route-'+H.run;
const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),jpub=kp.publicKey.export({format:'jwk'});
const signKey=await importJWK({...kp.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
const TOK={};
const mint=k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience('authenticated')
  .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
const tok=k=>TOK[k];
const verify=async a=>Object.keys(TOK).find(k=>TOK[k]===a)?S(Object.keys(TOK).find(k=>TOK[k]===a)):null;

const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.family??FAMILY},${o.dkey??MODEL},${o.version},
  ${o.schema??SCHEMA},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${new Date(Date.now()+DAY)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${FAMILY},${o.approval}::uuid,
  ${o.from}::timestamptz,${null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE','SYNTHETIC_ACCEPTANCE: synthetic HW3 role-holder (R1 qualified reviewer stand-in)')`.then(one));
const enable=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.enable_tracking(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));

// a receipt-backed synthetic artifact (C/299 is K-1 HELD: synthetic fixture by the database owner, as the 053 / HW1 suites)
async function seedArtifact(X,body,{intent=null}={}){
  const b=Buffer.from(body),h=sha(b),at=new Date(Math.ceil((Date.now()+1)/1000)*1000);
  await sleep(Math.max(0,at.getTime()-Date.now()+20));
  const artifact=uuid(),prov=uuid(),ref=`${X.T}/${artifact}`;
  await admin.begin(async tx=>{
    const occ=uuid(),rcp=uuid();
    const p={scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent??uuid(),quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic HW3 artifact'};
    const [{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(p)}::jsonb) AS ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${X.T},1,${at},${at},'evidence-test',${rcp},${ph},${P.maker},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${X.T},1,${at},${at},${occ},'RegisterEvidenceArtifact',${rcp},${ph},'RECORDED',${P.maker},${X.R},'0.24r-evidence-pair-design',${uuid()},${tx.json({artifact_id:artifact,content_hash:h,status:'QUARANTINED'})},'[]','{}')`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${artifact},${X.T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${b})`;
    if(intent){
      await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
        VALUES(${prov},${X.T},${artifact},${X.R},${rcp},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
      await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${X.T},${prov},${intent})`;}
  });
  return {artifact,hash:h};
}
async function evidence(X,version,doc,{digest=null}={}){
  const body=JSON.stringify(doc),h=sha(Buffer.from(body));
  const it=await open('req',X,{scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'hw3-'+uuid().slice(0,8),target_key:FAMILY,version_key:version,
    target_digest:digest??h,expires_at:future()},key('intent'));
  const pr=await seedArtifact(X,body,{intent:it.intent_id});
  return {intent:it.intent_id,artifact:pr.artifact,hash:h};
}

let A,SRC,route,PV,DEF,DEFART,PAIR,RM;
// the registration document, built independently of the resolver: the 066 source values and the SYNTHETIC constants above
// [068] the 066 source values and the ruling's values (read from the shipped resolver), with the SYNTHETIC profile / pack binding below
const docOf=(o={})=>{const d={scope_id:A.R};for(const m of SRC.manifest){if(CHAIN.includes(m.field))continue;
  d[m.field]=m.field==='supported_profile_pack_versions'?[PAIR]:MISSING.includes(m.field)?RM.fields[m.field].value:m.value;}return {...d,...o};};
const base=(o={})=>({scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(120_000),policy_version_id:PV.id,...o});
const th=q=>admin`SELECT pol.enable_tracking_target_hash(${A.T}::uuid,${admin.json(q)}::jsonb) AS h`.then(r=>r[0].h);
// the synthetic preview chain C/78 / C/300 would produce (no producer: the database owner writes it, the producer guard off for these rows only).
// preview_evidence_id: 011 has no provenance kind for preview evidence (the C/300 data contract ops.artifact_provenance is part of the unbuilt
// C/300), so the registered model definition's artifact stands in for the FK.
async function seedPreview(q,{coverage='COMPLETE',expires=3_600_000,digest=null,scope=null}={}){
  // [071] Only a genuine COMPLETE C/300 artifact can commit. Keep the original
  // expired, mismatched and non-COMPLETE fixtures for their specific negatives.
  if(coverage==='COMPLETE'&&expires>0&&!digest&&!scope){
    const dimension=q.dimension;
    const [current]=await admin`SELECT mode FROM pol.tracking_version WHERE tenant_id=${A.T} AND scope_id=${A.R}
      AND dimension_key=${dimension} AND selector_kind='SCOPE' ORDER BY version DESC LIMIT 1`;
    const model_input=JSON.stringify({dimension,base:{dimension,mode:current?.mode??'UNTRACKED'},trial:{dimension,mode:q.mode},
      cases:[{case_id:'hw3',dimension,mandatory:true,complete_evidence:true}]});
    const run={scope_id:A.R,formula_version_id:DEF,scenario_key:key('hw3'),model_input};
    const [r]=await as('req',tx=>tx`SELECT * FROM api.run_scenario(${S('req')},${A.T},${tx.json(run)},${key('run')})`);
    const preview={scope_id:A.R,run_id:r.run_id,target_action_key:'EnableTracking',target_payload:q};
    const [p]=await as('req',tx=>tx`SELECT * FROM api.create_impact_preview(${S('req')},${A.T},${tx.json(preview)},${key('preview')})`);
    return p.preview_id;
  }
  const h=await th(q);
  const sc=uuid(),as_=uuid(),run=uuid(),pv=uuid(),now=new Date();
  await admin.begin(async tx=>{
    for(const t of ['sim.scenario','sim.assumption_set','sim.simulation_run','sim.impact_preview'])await tx.unsafe(`ALTER TABLE ${t} DISABLE TRIGGER guard_configuration_producer`);
    await tx`INSERT INTO sim.scenario (id,tenant_id,version,created_at,updated_at,scope_id,scenario_key,owner_principal_id,baseline_hash,cutoff,state)
      VALUES (${sc},${A.T},1,${now},${now},${A.R},${'synthetic-hw3-'+sc.slice(0,8)},${P.req},${sha('baseline'+sc)},${now},'SYNTHETIC_FIXTURE')`;
    await tx`INSERT INTO sim.assumption_set (id,tenant_id,version,created_at,updated_at,scenario_id,revision,typed_inputs,formula_version_ref,coverage)
      VALUES (${as_},${A.T},1,${now},${now},${sc},1,${tx.json({synthetic:true})},${DEF},${coverage})`;
    await tx`INSERT INTO sim.simulation_run (id,tenant_id,version,created_at,updated_at,scenario_id,assumption_set_id,input_hash,result_hash,state)
      VALUES (${run},${A.T},1,${now},${now},${sc},${as_},${sha('in'+run)},${sha('out'+run)},'SYNTHETIC_FIXTURE')`;
    await tx`INSERT INTO sim.impact_preview (id,tenant_id,scope_id,run_id,target_action_key,target_payload_hash,input_snapshot_hash,policy_digest,authority_epoch,preview_evidence_id,created_at,expires_at,coverage_state)
      VALUES (${pv},${A.T},${scope??A.R},${run},'EnableTracking',${h},${sha('snap'+pv)},${digest??PV.definition_hash},${(await tx`SELECT pol.tracking_authority_epoch(${A.T}::uuid,${A.R}::uuid) e`)[0].e},${DEFART},${new Date(Date.now()-60_000)},${new Date(Date.now()+expires)},${coverage})`;
    for(const t of ['sim.scenario','sim.assumption_set','sim.simulation_run','sim.impact_preview'])await tx.unsafe(`ALTER TABLE ${t} ENABLE TRIGGER guard_configuration_producer`);
  });
  return pv;
}

try{
({A}=await setup({A:['owner','req','sign','publisher','adopter','rev1','rev2','op','nob']}));
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);
for(const k of ['req','op'])await A.grant(k,'OpenEvidenceIntent');
SRC=(await admin`SELECT pol.tracking_model_source() AS s`)[0].s;

await test('HW3-01',async(o,ok)=>{
  const sup=(await admin`SELECT pol.tracking_manifest_supplied() AS s`)[0].s;o.supplied=Object.fromEntries(Object.entries(sup).map(([k,v])=>[k,[v.provenance,v.source]]));
  ok(JSON.stringify(Object.keys(sup).sort())===JSON.stringify([...MISSING].sort())&&Object.values(sup).every(v=>v.provenance==='MC04_CORRECTION'&&v.source==='MC04-TR-MANIFEST-SYN-20261211-r1'),
    '[068] the plug point carries exactly the six ruling values, provenance MC04_CORRECTION');
  const r=await resolved();o.state=r.state;o.missing=r.missing;o.conflicts=r.conflicts;
  ok(r.state==='COMPLETE','[068] COMPLETE');ok(r.missing.length===0,'[068] nothing missing');
  ok(r.conflicts.length===0&&r.synthetic===false,'no conflict, nothing synthetic');ok(JSON.stringify(r.order)===JSON.stringify(MANIFEST),'all 17 fields, source order');
  o.source=SRC.manifest.filter(m=>['SOURCE_DEFINED','SOURCE_DERIVED'].includes(m.disposition)).map(m=>[m.field,JSON.stringify(r.fields[m.field].value)===JSON.stringify(m.value)&&r.fields[m.field].provenance==='SOURCE']);
  ok(o.source.length===7&&o.source.every(x=>x[1]),'every source value is the 066 pin, provenance SOURCE');
  ok(CHAIN.every(f=>r.fields[f].provenance==='CHAIN_BOUND'&&r.fields[f].value===null),'the four chain-bound fields stay chain-bound');
  ok(MISSING.every(f=>r.fields[f].value!==null&&r.fields[f].provenance==='MC04_CORRECTION'),'[068] every formerly missing field carries the ruling value');
});

await test('HW3-02',async(o,ok)=>{
  o.doc=await mviol({scope_id:A.R});ok(o.doc==='required:model_key','[068] the complete manifest validates field by field (first: model_key)');
  o.typed=await tviol({scope_id:A.R});ok(o.typed===o.doc,'the typed validator dispatches formula_version_ref to the manifest validator');
});

await test('HW3-03',async(o,ok)=>{
  const s=(await admin`SELECT pol.definition_family_source(${FAMILY}) AS s`)[0].s;o.source=s;
  ok(s?.schema_version===SCHEMA&&s.status==='MANIFEST_PINNED'&&s.resolver==='pol.tracking_manifest_resolved','family source: schema 1.0-cp0023-model-manifest, pins only, state from the resolver');
  o.fs_volatile=(await admin`SELECT provolatile v FROM pg_proc WHERE oid='pol.definition_family_source(text)'::regprocedure`)[0].v;ok(o.fs_volatile==='i','the pins stay immutable code');
  ok(s.member==='cp0025/master/experience/07E40R/03_SIM_MODEL_AND_CONTEXT_CONTRACTS.json'&&s.member_sha256==='89f0fd32a3a63d1a3866683834be80820381438df3ee1827d7ac007c38808c02'&&s.pointer==='/model_manifest_fields','07E40R /model_manifest_fields pinned');
  o.key=(await admin`SELECT pol.typed_definition_key(${FAMILY},${admin.json({model_key:MODEL})}::jsonb) AS k`)[0].k;ok(o.key===MODEL,'definition key = model_key');
  o.check=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname='typed_definition_command_family_key_check'`)[0].d;ok(o.check.includes("'formula_version_ref'"),'command table admits the family');
  const r=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'hw3-held',target_key:FAMILY,version_key:MODEL+'/1',target_digest:sha('x'),expires_at:future()},key('held')));
  o.open=r.out;ok(HELD_KEY(r.out,'SYNTHETIC_CONTEXT_REQUIRED')&&empty(r.changed),'[068] C/301 admitted for the family, still synthetic-only (066 B-2) outside the isolation context, nothing written');
  const q=await nw(()=>treq('req',A,{version:MODEL+'/1',artifact:uuid(),hash:sha('x'),intent:uuid(),key:key('heldq')}));
  o.request=q.out;ok(HELD_KEY(q.out,'TYPED_DEFINITION_SYNTHETIC_ONLY')&&empty(q.changed),'[068] C/278 admitted for the family, still synthetic-only outside the isolation context, nothing written');
  o.hw1=(await admin`SELECT f, coalesce(split_part(pol.typed_definition_admission(f),':',1),'') AS why FROM unnest(ARRAY['formula_version_ref','formula_ref','TRADE_SCAN_SCHEME','UNIT_AND_ALIASES','other_ref']) f`).map(x=>[x.f,x.why]);
  ok(JSON.stringify(o.hw1)===JSON.stringify([['formula_version_ref',''],['formula_ref',''],
    ['TRADE_SCAN_SCHEME','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['UNIT_AND_ALIASES','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['other_ref','UNKNOWN_TYPED_FAMILY']]),'[069] the single admission point admits formula_version_ref and formula_ref only');
});

await test('HW3-04',async(o,ok)=>{
  o.admission=(await admin`SELECT pol.tracking_chain_admission('EnableTracking') a, pol.tracking_chain_admission('RunScenario') b`)[0];
  ok(o.admission.a===null,'[070] the chain admission point admits EnableTracking');ok(o.admission.b.startsWith('UNKNOWN_TRACKING_CHAIN_STEP:'),'an unknown step is not admitted');
  await A.grant('req','EnableTracking');
  const r=await nw(()=>enable('req',A,{scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(),policy_version_id:uuid()},key('et')));
  o.enable=r.out;ok(HELD_KEY(r.out,'TRACKING_SYNTHETIC_ONLY'),'[070] EnableTracking is synthetic only: HELD outside the isolation context');ok(empty(r.changed),'nothing written');
  o.invalid=await refusal(()=>enable('req',A,{scope_id:A.R,dimension:'LOT',mode:'MAYBE',effective_from:future(),policy_version_id:uuid()},key('et')));ok(o.invalid==='23514:tracking_request_invalid','validation first, unchanged');
  o.item=await refusal(()=>enable('req',A,{scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(),policy_version_id:uuid(),selector:{kind:'ITEM',item_id:uuid()}},key('et')));
  ok(HELD_KEY(o.item,'TRACKING_SELECTOR_ITEM_PARENT_NOT_ADMITTED'),'selector holds unchanged and before the chain admission point');
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.enable_tracking(${S('req')},${A.T}::uuid,'{}'::jsonb,'k')`));ok(o.unbound.startsWith('42501:'),'an unbound caller is refused first');
  o.mandatory=(await admin`SELECT pol.tracking_mandatory_source(${A.T}::uuid,${A.R}::uuid,'LOT',now()) m`)[0].m;ok(o.mandatory==='UNKNOWN','the mandatory source plug point is UNKNOWN');
  o.owner_insert=await refusal(()=>admin`INSERT INTO pol.tracking_version (id,tenant_id,version,created_at,updated_at,scope_id,dimension_key,mode,effective_from,policy_version_id,selector_kind,preview_id,command_receipt_id)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'LOT','REQUIRED',now(),${uuid()},'SCOPE',${uuid()},${uuid()})`);
  ok(o.owner_insert==='55000:HELD: a tracking version is produced only by api.enable_tracking','the guard admits only the native writer');
  o.scenario=await refusal(()=>admin`INSERT INTO sim.scenario (id) VALUES (${uuid()})`);ok(o.scenario==='55000:HELD: a simulation row is produced only by api.run_scenario / api.create_impact_preview','[070] sim.* are written only by their native producers');
});

await test('HW3-05',async(o,ok)=>{
  const sigs=['pol.tracking_manifest_supplied()','pol.tracking_manifest_resolved()','pol.tracking_manifest_violation(jsonb)','pol.tracking_chain_admission(text)',
    'pol.tracking_mandatory_source(uuid,uuid,text,timestamptz)','pol.enable_tracking_target_hash(uuid,jsonb)'];
  o.fn=await admin`SELECT p.oid::regprocedure::text f, provolatile v, prosecdef d, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') def, prosrc ~* '(insert|update|delete)[[:space:]]|execute[[:space:]]' writes,
      prosrc ~ '(pol\\.tracking_version|\\msim\\.|api\\.enable_tracking|api\\.create_impact_preview|pol\\.attribute_schema)' g
    FROM pg_proc p WHERE p.oid = ANY(${sigs}::regprocedure[]) ORDER BY 1`;
  ok(o.fn.length===6,'six new functions');ok(o.fn.every(r=>!r.d&&!r.app&&r.def&&!r.writes),'invoker, definer-only, no write statement');
  ok(o.fn.every(r=>!r.g),'H09: no new function names a G object');
  ok(o.fn.every(r=>r.v==='s'),'all STABLE: a replaced plug point is never served from a folded value in a cached plan');
  o.app_call=await refusal(()=>as('req',tx=>tx`SELECT pol.tracking_manifest_resolved()`));ok(o.app_call.startsWith('42501:'),'the app role cannot call them');
  o.k1=(await admin`SELECT handler_migration||':'||state AS r FROM iam.grantable_action WHERE action_key='EnableTracking'`)[0].r;ok(o.k1==='055:SUPPORTED','K-1 row unchanged');
  o.k5=(await admin`SELECT work_class||':'||array_to_string(handlers,'+')||':'||handler_migration AS r FROM sas.action_work_class WHERE action_key='EnableTracking'`).map(r=>r.r);
  ok(JSON.stringify(o.k5)===JSON.stringify(['MANDATORY:enable_tracking:067']),'K-5 EnableTracking MANDATORY');
  const src=(await admin`SELECT prosrc s FROM pg_proc WHERE oid='api.enable_tracking(text,uuid,jsonb,text)'::regprocedure`)[0].s,pos=x=>src.indexOf(x);
  o.order=[pos("pol.tracking_chain_admission('EnableTracking')"),pos('api._mint_scoped('),pos("sas.resource_admission('EnableTracking')"),pos("'pol.tracking_version.key:'"),pos('INSERT INTO pol.tracking_version')];
  ok(o.order[0]>0&&o.order.every((v,i)=>i===0||v>o.order[i-1]),'chain admission < authority < admission < key lock < write');
  o.privs=(await admin`SELECT has_table_privilege('c10_definer','pol.tracking_version','INSERT') i, has_table_privilege('c10_definer','sim.impact_preview','INSERT') p,
    has_table_privilege('c10_app_writer','pol.tracking_version','INSERT') a`)[0];ok(o.privs.i&&o.privs.p&&!o.privs.a,'[070] definer INSERT on pol.tracking_version and the sim tables (C/300), none for the app role');
});

// ---------------------------------------------------------------- RE-ENTRY REHEARSAL (disposable database; not admission; SYNTHETIC values)
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}
  // a SYNTHETIC profile + pack + compatibility rule for the exact binding (the catalog is deployment-owned, 043 B-3: database owner)
  const proof=await fx.seedEvidence(A.T,A.R,A.vf,{key:'hw3-pack-proof',body:'{"proof":"SYNTHETIC HW3 pack (NOT OPERATIONAL)"}'});
  PAIR={profile_version_id:uuid(),pack_version_id:uuid()};
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PAIR.profile_version_id},1,now(),now(),${'synthetic-hw3-profile-'+H.run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-hw3-profile-'+H.run,required_methods:[],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${PAIR.pack_version_id},${A.T},1,now(),now(),'synthetic-hw3-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'synthetic-hw3-pack',action_keys:['EnableTracking'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${PAIR.profile_version_id},${PAIR.pack_version_id},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;}
RM=await resolved();
PV=(await admin`SELECT id, definition_hash FROM pol.policy_version WHERE tenant_id=${A.T} AND scope_id=${A.R} AND effective_from<=now() AND (effective_to IS NULL OR effective_to>now()) ORDER BY effective_from DESC LIMIT 1`)[0];
const SHIPPED={};
for(const s of ['pol.tracking_manifest_supplied()','pol.typed_definition_admission(text)','pol.tracking_chain_admission(text)','pol.tracking_mandatory_source(uuid,uuid,text,timestamptz)'])SHIPPED[s]=await fdef(s);

await test('HW3-R01',async(o,ok)=>{
  await setSupplied(supplied());const r=await resolved();o.state=r.state;o.synthetic=r.synthetic;
  ok(r.state==='COMPLETE'&&r.synthetic===true&&r.missing.length===0,'SYNTHETIC_SETTING values complete the manifest, labelled synthetic');
  ok(MISSING.every(f=>r.fields[f].provenance==='SYNTHETIC_SETTING'&&r.fields[f].source===SRCLBL),'every supplied field carries its provenance and source');
  const formula=SRC.manifest.find(m=>m.field==='formula_digest').value,basis=SRC.manifest.find(m=>m.field==='unit_and_currency_basis').value;
  const cases={source_replaced:{...supplied(),formula_digest:{value:sha('other'),provenance:'MC04_SUPPLIED',source:SRCLBL}},
    source_restated:{...supplied(),formula_digest:{value:formula,provenance:'MC04_SUPPLIED',source:SRCLBL}},
    chain_bound:{...supplied(),effective_scope:{value:A.R,provenance:'SYNTHETIC_SETTING',source:SRCLBL}},
    unknown:{...supplied(),callback_handler:{value:'api.enable_tracking',provenance:'SYNTHETIC_SETTING',source:SRCLBL}},
    malformed:{...supplied(),readiness_rules:{value:['x'],provenance:'GUESS',source:SRCLBL}},
    null_value:{...supplied(),constraint_spec:{value:null,provenance:'SYNTHETIC_SETTING',source:SRCLBL}},
    synthetic_reading:{...supplied(),unit_and_currency_basis:{value:'SYNTHETIC money basis',provenance:'SYNTHETIC_SETTING',source:SRCLBL}},
    mc04_reading:{...supplied(),unit_and_currency_basis:{value:basis+' (MC04 wording)',provenance:'MC04_SUPPLIED',source:'MC04 test label'}}};
  o.cases={};for(const [k,v] of Object.entries(cases)){await setSupplied(v);const x=await resolved();o.cases[k]=[x.state,x.conflicts];}
  ok(o.cases.source_replaced[0]==='CONFLICT'&&o.cases.source_replaced[1][0]==='source_value_replaced:formula_digest','a source-defined value is never replaced');
  ok(o.cases.source_restated[0]==='COMPLETE','restating a source value identically is allowed');
  ok(o.cases.chain_bound[0]==='CONFLICT'&&o.cases.chain_bound[1][0]==='chain_bound_supplied:effective_scope','a chain-bound field cannot be supplied');
  ok(o.cases.unknown[0]==='CONFLICT'&&o.cases.unknown[1][0]==='unknown_field:callback_handler','an unknown field is a conflict');
  ok(o.cases.malformed[1][0]==='supplied_shape:readiness_rules'&&o.cases.null_value[1][0]==='supplied_shape:constraint_spec','malformed entries are conflicts');
  ok(o.cases.synthetic_reading[1][0]==='source_value_replaced:unit_and_currency_basis','a synthetic setting cannot replace a source reading');
  ok(o.cases.mc04_reading[0]==='COMPLETE','MC04 may correct a SOURCE_DERIVED reading');
  await setSupplied(cases.source_replaced);o.conflict_doc=await mviol(docOf());ok(o.conflict_doc==='manifest_conflict:source_value_replaced:formula_digest','a conflicting manifest refuses every document');
  await admin.unsafe(SHIPPED['pol.tracking_manifest_supplied()']);o.restored=(await resolved()).state;ok(o.restored==='COMPLETE','[068] the shipped (ruling) plug point restored');
});

await test('HW3-R02',async(o,ok)=>{
  o.valid=await mviol(docOf());ok(o.valid===null,'the exact document passes');
  o.missing=await mviol((({readiness_rules,...d})=>d)(docOf()));ok(o.missing==='required:readiness_rules','a missing field');
  o.extra=await mviol(docOf({effect:'WRITE'}));ok(o.extra==='unknown_property:effect','an extra field (effect opcode)');
  o.chain=await mviol(docOf({effective_scope:A.R}));ok(o.chain==='unknown_property:effective_scope','a chain-bound field is not in the document');
  o.changed=await mviol(docOf({formula_digest:sha('other')}));ok(o.changed==='const:formula_digest','a changed source value');
  o.changed_syn=await mviol(docOf({runtime_compute_limits:{max_cases:1}}));ok(o.changed_syn==='const:runtime_compute_limits','a changed ruling value');
  o.scope=await mviol(docOf({scope_id:'not-a-uuid'}));ok(o.scope==='format:scope_id','scope format');
  o.not_object=await mviol([]);ok(o.not_object==='type:','not an object');
});

await test('HW3-R03',async(o,ok)=>{
  // the rehearsal admission: exactly formula_version_ref; every other family keeps a hold
  await admin.unsafe(`CREATE OR REPLACE FUNCTION pol.typed_definition_admission(p_family text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $q$
    SELECT CASE WHEN p_family='formula_version_ref' THEN NULL ELSE 'HW3_REHEARSAL_HELD: only formula_version_ref is admitted in this rehearsal' END $q$`);
  o.acl=(await admin`SELECT proacl::text a FROM pg_proc WHERE oid='pol.typed_definition_admission(text)'::regprocedure`)[0].a;ok(!String(o.acl).includes('c10_app_writer'),'definer-only ACL kept');
  const version=MODEL+'/1',doc=docOf();
  // negatives before any write
  const bad=await evidence(A,version,docOf({formula_digest:sha('other')}));
  const b=await nw(()=>treq('req',A,{version,...bad,key:key('bad')}));o.bad_digest=b.out;ok(b.out==='23514:typed_definition_parameters_invalid: const:formula_digest'&&empty(b.changed),'a changed formula digest is refused, nothing written');
  const bad2=await evidence(A,version,docOf({supported_profile_pack_versions:['REAL-PACK@9']}));
  const b2=await nw(()=>treq('req',A,{version,...bad2,key:key('bad2')}));o.bad_value=b2.out;ok(b2.out==='23514:typed_definition_parameters_invalid: binding_item:supported_profile_pack_versions'&&empty(b2.changed),'[068] a pack reference that is not an exact binding is refused');
  const ws=await nw(()=>treq('req',A,{version,...bad,schema:'x.v1',key:key('ws')}));o.wrong_schema=ws.out;ok(ws.out==='23514:typed_definition_schema_not_selected','wrong schema version');
  // the chain
  const ev=await evidence(A,version,doc);
  const q=await treq('req',A,{version,...ev,key:key('q')});o.request=q;ok(q.required_reviewers===2&&q.replayed===false,'request on the ordinary route, policy quorum 2');
  const self=await refusal(()=>review('req',A,q.request_id));o.self_review=self;ok(self.startsWith('42501:')||self.startsWith('23514:'),'the requester cannot review');
  await review('rev1',A,q.request_id);const d=await review('rev2',A,q.request_id);
  o.acceptance={kind:'SYNTHETIC_ACCEPTANCE',reviewers:[S('rev1'),S('rev2')],role:'R1 qualified / independent reviewer (synthetic role-holders)'};
  const g=await treg('req',A,{approval:d.decision_id,from:future(5000),key:key('g')});o.register=g;
  const [row]=await admin`SELECT family_key,version_key,schema_version,definition_hash FROM pol.registered_definition WHERE id=${g.definition_id}`;o.row=row;
  ok(row.family_key===FAMILY&&row.version_key===version&&row.schema_version===SCHEMA&&row.definition_hash===ev.hash,'one registered formula_version_ref definition, exactly the reviewed artifact');
  DEF=g.definition_id;DEFART=(await admin`SELECT definition_artifact_id a FROM pol.registered_definition WHERE id=${DEF}`)[0].a;
  o.consumed=await refusal(()=>treg('req',A,{approval:d.decision_id,from:future(5000),key:key('g2')}));ok(o.consumed==='23505:approval_already_consumed','an approval is consumed once');
  o.cmd=(await admin`SELECT command FROM pol.typed_definition_command WHERE family_key=${FAMILY} ORDER BY recorded_at`).map(r=>r.command);
  ok(JSON.stringify(o.cmd)===JSON.stringify(['RequestTypedDefinition','RegisterTypedDefinition']),'one request and one register command row');
});

await test('HW3-R04',async(o,ok)=>{
  ok(PV?.id&&/^[0-9a-f]{64}$/.test(PV.definition_hash),'the scope has a current policy version');
  await admin.unsafe(`CREATE OR REPLACE FUNCTION pol.tracking_chain_admission(p_step text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $q$
    SELECT CASE WHEN p_step='EnableTracking' THEN NULL ELSE 'UNKNOWN_TRACKING_CHAIN_STEP: rehearsal' END $q$`);
  const cnt=async()=>(await admin`SELECT count(*)::int n FROM pol.tracking_version WHERE tenant_id=${A.T}`)[0].n;
  // [071] Exercise the real 070 producers with the approved definition once effective.
  for(const action of ['RunScenario','CreateImpactPreview'])await A.grant('req',action);
  const [model]=await admin`SELECT effective_from FROM pol.registered_definition WHERE id=${DEF}`;
  await sleep(Math.max(0,model.effective_from.getTime()-Date.now()+50));
  const q1=base();
  o.no_preview=(await nw(()=>enable('req',A,q1,key('np')))).out;ok(o.no_preview==='23514:tracking_preview_required','pre_state PREVIEWED: no preview, refused');
  await seedPreview(q1,{expires:-1000});o.expired=await refusal(()=>enable('req',A,q1,key('ex')));ok(o.expired==='23514:tracking_preview_required','an expired preview does not count');
  await seedPreview(q1,{digest:sha('other policy')});o.mismatch=await refusal(()=>enable('req',A,q1,key('mm')));ok(o.mismatch==='23514:tracking_preview_policy_mismatch','a preview under another policy digest');
  const qU=base({dimension:'SYNTH_UNKNOWN'});await seedPreview(qU,{coverage:'UNKNOWN'});o.unknown=await refusal(()=>enable('req',A,qU,key('un')));ok(o.unknown==='23514:tracking_preview_coverage_unknown','coverage UNKNOWN refused');
  o.policy=await refusal(()=>enable('req',A,base({policy_version_id:uuid()}),key('pol')));ok(o.policy==='23514:tracking_policy_not_current','policy not current');
  o.past=await refusal(()=>enable('req',A,base({effective_from:iso(Date.now()-3_600_000)}),key('past')));ok(o.past==='23514:effective_time_not_live','effective time not live');
  o.no_grant=await refusal(()=>enable('nob',A,q1,key('ng')));ok(o.no_grant.startsWith('42501:'),'no EnableTracking grant: authority held');
  ok(await cnt()===0,'nothing committed by a refusal');
  // the commit
  const pv1=await seedPreview(q1);const k1=key('c1');
  const r1=await nw(()=>enable('req',A,q1,k1));o.commit=r1;
  const [t1]=await admin`SELECT * FROM pol.tracking_version WHERE tenant_id=${A.T} ORDER BY version DESC LIMIT 1`;o.row=t1&&{version:t1.version,mode:t1.mode,dimension:t1.dimension_key,preview:t1.preview_id===pv1,policy:t1.policy_version_id===PV.id,selector:t1.selector_kind};
  ok(r1.changed['pol.tracking_version']===1&&r1.changed['ops.command_receipt']===1&&r1.changed['aud.audit_record']===1,'one tracking version, its receipt and audit');
  ok(t1?.version==1&&t1.mode==='REQUIRED'&&t1.preview_id===pv1&&t1.policy_version_id===PV.id&&t1.selector_kind==='SCOPE','the row binds the preview and the policy');
  const rc=(await admin`SELECT result_projection p, contract_version c FROM ops.command_receipt WHERE id=${t1.command_receipt_id}`)[0];o.receipt=rc;
  ok(rc.p.tracking_version_id===t1.id&&rc.p.coverage_state==='COMPLETE'&&rc.c==='EnableTracking/0.4-semantic-audit-candidate','receipt names the result and the coverage');
  const rp=await nw(()=>enable('req',A,q1,k1));o.replay=rp;ok(rp.out==='OK'&&JSON.stringify(rp.changed)==='{"iam.scope_decision":1}','replay: same key, same payload: only the authority decision of the call (authority first, as api.define_attribute), no new version');
  const rpv=(await enable('req',A,q1,k1));ok(rpv.tracking_version_id===t1.id,'replay returns the original id');
  o.changed_payload=await refusal(()=>enable('req',A,base({dimension:'OTHER'}),k1));ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload','same key, changed payload: conflict');
  // the next version
  const q2=base({mode:'OPTIONAL',effective_from:future(600_000)});await seedPreview(q2);
  o.no_expected=await refusal(()=>enable('req',A,q2,key('ne')));ok(o.no_expected==='23514:expected_version_required','expected version required');
  o.stale=await refusal(()=>enable('req',A,{...q2,expected_version:0},key('st')));ok(o.stale==='40001:stale_expected_version','stale expected version');
  const q2e={...q2,expected_version:1};
  const m0=await nw(()=>enable('req',A,q2e,key('m0')));o.mandatory_unknown=m0.out;
  ok(m0.out==='23514:tracking_mandatory_cannot_disable'&&empty(m0.changed),'[069] OPTIONAL LOT under the labelled SYNTHETIC mandatory default: refused, nothing written');
  await admin.unsafe(`CREATE OR REPLACE FUNCTION pol.tracking_mandatory_source(p_tenant uuid, p_scope uuid, p_dimension text, p_at timestamptz) RETURNS text
    LANGUAGE sql STABLE SET search_path=pg_catalog AS $q$ SELECT CASE p_dimension WHEN 'LOT' THEN 'MANDATORY' ELSE 'NOT_MANDATORY' END $q$`);   // SYNTHETIC setting
  o.mandatory=await refusal(()=>enable('req',A,q2e,key('m1')));ok(o.mandatory==='23514:tracking_mandatory_cannot_disable','a mandatory dimension cannot be disabled');
  const q3=base({dimension:'SYNTH_BATCH',mode:'UNTRACKED'});await seedPreview(q3,{coverage:'PARTIAL'});
  const p3=await nw(()=>enable('req',A,q3,key('p3')));o.partial_refused=p3.out;ok(p3.out==='23514:tracking_preview_not_complete'&&empty(p3.changed),'[070] a PARTIAL preview is advisory: refused, nothing written');
  await seedPreview(q3,{coverage:'COMPLETE'});
  const r3=await enable('req',A,q3,key('c3'));o.partial=r3;
  const [t3]=await admin`SELECT t.mode, t.version, c.result_projection->>'coverage_state' cov FROM pol.tracking_version t JOIN ops.command_receipt c ON c.id=t.command_receipt_id WHERE t.id=${r3.tracking_version_id}`;
  ok(t3?.mode==='UNTRACKED'&&t3.version==1&&t3.cov==='COMPLETE','[070] a non-mandatory dimension commits from a COMPLETE preview');
  const q4=base({effective_from:future(900_000)});await seedPreview(q4);
  const r4=await enable('req',A,{...q4,expected_version:1},key('c4'));const [t4]=await admin`SELECT version FROM pol.tracking_version WHERE id=${r4.tracking_version_id}`;
  ok(t4.version==2,'REQUIRED with a known mandatory source; the next version is 2');
  o.owner_update=await refusal(()=>admin`UPDATE pol.tracking_version SET mode='UNTRACKED' WHERE tenant_id=${A.T}`);ok(o.owner_update.endsWith('identity is immutable'),'append-only');
  o.resolver_note='api._resolve_tracking_dimension (055) still reports BLOCKED TRACKING_MANDATORY_SOURCE_ABSENT: reading a committed version is not part of HW3';
});

await test('HW3-R05',async(o,ok)=>{
  for(const d of Object.values(SHIPPED))await admin.unsafe(d);
  o.restored={};for(const [s,d] of Object.entries(SHIPPED))o.restored[s]=(await fdef(s))===d;ok(Object.values(o.restored).every(Boolean),'the shipped functions restored byte for byte');
  const r=await resolved();ok(r.state==='COMPLETE'&&r.synthetic===false,'[068] the manifest is the ruling manifest again');
  const e=await nw(()=>enable('req',A,base(),key('after')));o.enable=e.out;ok(e.out!=='OK'&&empty(e.changed),'[070] EnableTracking is admitted (b03-hw6): without a fresh preview and expected version nothing is committed');
  o.chain=(await admin`SELECT pol.tracking_chain_admission('EnableTracking') a`)[0].a;ok(o.chain===null,'[070] the shipped chain admission point admits EnableTracking');
  const op=await nw(()=>open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'hw3-after',target_key:FAMILY,version_key:MODEL+'/2',target_digest:sha('y'),expires_at:future()},key('after')));
  o.open=op.out;o.admission=(await admin`SELECT f, coalesce(split_part(pol.typed_definition_admission(f),':',1),'') w FROM unnest(ARRAY['formula_version_ref','formula_ref']) f`).map(x=>[x.f,x.w]);
  ok(JSON.stringify(o.admission)==='[["formula_version_ref",""],["formula_ref",""]]','[069] the shipped admission point again: both admitted');
  o.mandatory=(await admin`SELECT pol.tracking_mandatory_source(${A.T}::uuid,${A.R}::uuid,'LOT',now()) m`)[0].m;ok(o.mandatory==='MANDATORY','[069] the shipped plug point again: LOT MANDATORY by the labelled SYNTHETIC default (inside the isolation context)');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_hw3_postgres');
