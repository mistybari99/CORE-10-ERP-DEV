// B03 held work HW5 (migration 069 PROVISIONAL, K-3 slice HW5; receipt key b03_hw5_postgres): TR-B of the MC04 final ruling
// MC04-FINAL-B03EXIT-B04-20261211 (CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11) s3 E-2 MC04-METRIC-COVERAGE-SYN-20261211-r1 and TR-03,
// under CR-OWNER-SYNTHETIC-COMPLETE-20261211. Synthetic data only; the qualified reviewer (R1) is a SYNTHETIC_ACCEPTANCE stand-in (OA-R1).
//   HW5-01  formula_ref METRIC_COVERAGE family: admitted at the single admission point; family source; definition key; the strict parameter
//           schema (every constant, enum, type, uniqueness, extra and missing key refused).
//   HW5-02  registration through C/301 -> C/299 -> POL review (two synthetic role-holders) -> C/278: native parents (an unregistered or
//           foreign source version refused before any write); one immutable formula_ref definition.
//   HW5-03  C/192 PublishMetricDefinition (T/363): authority, family, stale revision, replay, changed payload, nothing written on refusal.
//   HW5-04  C/75 PublishReport (T/365): scope kind of the metric (BUSINESS), scope tree, unknown metric, replay.
//   HW5-05  C/74 RefreshProjection (T/366 + T/364): COMPLETE (1/1), PARTIAL (1/2: a source not yet effective), UNKNOWN (no mandatory source:
//           no guessed counts); the server-derived manifest artifact (RPT_SOURCE_MANIFEST / SERVER_DERIVED pair, its own receipt wire), the
//           snapshot, the cursor (insert, then a monotonic update), replay; an uploaded RPT manifest (C/299) refused.
//   HW5-06  C/190 ReadScopedProjection returns the latest snapshot's output; the private status job reports the cursor.
//   HW5-07  purity, privileges, H09, the writers' order, the SYNTHETIC-default mandatory source (OA-R7 legal values stay REAL-ONLY).
// Usage: node tests/b03-hw5-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','nob','adm'];
const H=await harness('hw5',ROLES);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const past=(ms=1000)=>iso(Math.floor((Date.now()-ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const FVR='formula_version_ref',FVR_SCHEMA='1.0-cp0023-model-manifest',MODEL='RuleProfileDifference.TrackingCoverageOutcome';
const FREF='formula_ref',MC_SCHEMA='mc04.metric-coverage.synthetic.r1';
const CHAIN=['fixture_evidence_id','independent_review_id','effective_scope','effective_interval'];
const ACCEPT='SYNTHETIC_ACCEPTANCE: NOT QUALIFIED / NOT OPERATIONAL synthetic role-holder (R1 stand-in, OA-R1 real reviewer pending)';
const G_NAMES=/pol\.attribute_schema|pol\.tracking_version|pol\.configuration_assignment_event|\bsim\.|ops\.configuration_source_member|ops\.configuration_consumption_receipt|api\.define_attribute|api\.enable_tracking|api\.create_impact_preview/;

const tviol=(f,d)=>admin`SELECT pol.typed_definition_violation(${f},${admin.json(d)}::jsonb) AS v`.then(r=>r[0].v,e=>`${e.code}:${e.message}`);
const fdef=sig=>admin`SELECT pg_get_functiondef(${sig}::regprocedure) AS d`.then(r=>r[0].d);

const ISS='https://synthetic-idp.invalid/auth/v1',KID='hw5-route-'+H.run;
const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),jpub=kp.publicKey.export({format:'jwk'});
const signKey=await importJWK({...kp.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
const TOK={};
const mint=k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience('authenticated')
  .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
const tok=k=>TOK[k];
const verify=async a=>Object.keys(TOK).find(k=>TOK[k]===a)?S(Object.keys(TOK).find(k=>TOK[k]===a)):null;

const open=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const c299=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const treq=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.family},${o.dkey},${o.version},
  ${o.schema},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${new Date(Date.now()+86_400_000)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.family},${o.approval}::uuid,
  ${o.from}::timestamptz,${o.to??null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE',${ACCEPT})`.then(one));
const pubMetric=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.publish_metric_definition(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const pubReport=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.publish_report(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const refresh=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.refresh_scoped_projection(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const read=(who,X,q)=>as(who,tx=>tx`SELECT api.read_scoped_projection(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb) AS r`.then(r=>r[0].r));

const artReq=(X,intent,body)=>({scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,
  quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:sha(Buffer.from(body)),captured_at:past(),
  source_description:'SYNTHETIC HW5 rule definition document (NOT OPERATIONAL)',content_base64:Buffer.from(body).toString('base64')});
// C/301 -> C/299 (native, 068)
async function evidence(X,family,version,doc){
  const body=JSON.stringify(doc),h=sha(Buffer.from(body));
  const it=await open('req',X,{scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'hw5-'+uuid().slice(0,8),target_key:family,version_key:version,target_digest:h,expires_at:future()},key('intent'));
  const a=await c299('req',X,artReq(X,it.intent_id,body),key('art'));
  return {intent:it.intent_id,artifact:a.artifact_id,hash:h};
}
// the whole typed chain, two synthetic reviewers
async function register(X,family,dkey,version,schema,doc,from,to){
  const ev=await evidence(X,family,version,doc);
  const q=await treq('req',X,{family,dkey,version,schema,...ev,key:key('q')});
  await review('rev1',X,q.request_id);const d=await review('rev2',X,q.request_id);
  const g=await treg('req',X,{family,approval:d.decision_id,from,to,key:key('g')});
  return {id:g.definition_id,request:q.request_id,decision:d.decision_id,...ev,from};
}

let A,R,PAIR,BIZ,V1,V2;
const mdoc=(o={})=>({scope_id:A.R,metric_key:'METRIC_COVERAGE',schema_version:MC_SCHEMA,source_key:'TRACKING_NATIVE_SOURCE',dimension_key:'LOT',scope_kind:'BUSINESS',
  coverage_basis:'EXACT_ELIGIBLE_CASE_SET',unit:'CASE',value_kind:'EXACT_RATIO',missing_policy:'UNKNOWN',required_source_version_ids:[V1.id],
  required_evidence_kinds:['RULE_DEFINITION_DOCUMENT'],window_basis:'PINNED_WATERMARK',allow_partial:false,...o});
try{
({A}=await setup({A:['owner','req','sign','publisher','adopter','rev1','rev2','op','nob','adm']}));
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);
for(const k of ['req','op'])await A.grant(k,'OpenEvidenceIntent');
await A.grant('req','RegisterRuleDefinitionEvidence');

await test('HW5-01',async(o,ok)=>{
  o.admission=(await admin`SELECT f, coalesce(split_part(pol.typed_definition_admission(f),':',1),'ADMITTED') AS why FROM unnest(ARRAY['formula_ref','formula_version_ref','TRADE_SCAN_SCHEME','UNIT_AND_ALIASES','other_ref']) f`).map(x=>[x.f,x.why]);
  ok(JSON.stringify(o.admission)===JSON.stringify([['formula_ref','ADMITTED'],['formula_version_ref','ADMITTED'],['TRADE_SCAN_SCHEME','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],
    ['UNIT_AND_ALIASES','TYPED_FAMILY_CONSUMER_NOT_PROVEN'],['other_ref','UNKNOWN_TYPED_FAMILY']]),'formula_ref admitted; the HW1 holds unchanged');
  const s=(await admin`SELECT pol.definition_family_source('formula_ref') AS s`)[0].s;o.source=s;
  ok(s.schema_version===MC_SCHEMA&&s.status==='MC04_CORRECTION'&&s.correction==='MC04-METRIC-COVERAGE-SYN-20261211-r1'&&s.label.includes('not a CP0025 source schema'),'family source: the MC04 correction, labelled');
  o.key=(await admin`SELECT pol.typed_definition_key('formula_ref',${admin.json({metric_key:'METRIC_COVERAGE',dimension_key:'LOT'})}::jsonb) k`)[0].k;ok(o.key==='METRIC_COVERAGE:LOT','definition key metric_key:dimension_key');
  const u=uuid(),base={scope_id:u,metric_key:'METRIC_COVERAGE',schema_version:MC_SCHEMA,source_key:'TRACKING_NATIVE_SOURCE',dimension_key:'LOT',scope_kind:'SITE',
    coverage_basis:'EXACT_ELIGIBLE_CASE_SET',unit:'CASE',value_kind:'EXACT_RATIO',missing_policy:'UNKNOWN',required_source_version_ids:[uuid()],
    required_evidence_kinds:['RULE_DEFINITION_DOCUMENT'],window_basis:'PINNED_WATERMARK',allow_partial:false};
  const V=async(d)=>tviol(FREF,d);
  o.valid=await V(base);ok(o.valid===null,'the strict document passes');
  const cases={metric_key:['const:metric_key',{metric_key:'OTHER'}],schema:['const:schema_version',{schema_version:'x'}],source:['const:source_key',{source_key:'EXTERNAL'}],
    dimension:['format:dimension_key',{dimension_key:'x'.repeat(161)}],dimension_type:['type:dimension_key',{dimension_key:7}],scope_kind:['enum:scope_kind',{scope_kind:'TENANT'}],
    basis:['const:coverage_basis',{coverage_basis:'SAMPLE'}],unit:['const:unit',{unit:'KG'}],value:['const:value_kind',{value_kind:'ESTIMATE'}],missing:['const:missing_policy',{missing_policy:'ZERO'}],
    ids_empty:['empty:required_source_version_ids',{required_source_version_ids:[]}],ids_dup:['duplicate:required_source_version_ids',{required_source_version_ids:[u,u]}],
    ids_fmt:['format:required_source_version_ids',{required_source_version_ids:['not-a-uuid']}],ids_upper:['format:required_source_version_ids',{required_source_version_ids:[u.toUpperCase()]}],
    kinds_empty:['empty:required_evidence_kinds',{required_evidence_kinds:[]}],kinds_dup:['duplicate:required_evidence_kinds',{required_evidence_kinds:['RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_DOCUMENT']}],
    kinds_unknown:['enum:required_evidence_kinds',{required_evidence_kinds:['UPLOADED_PDF']}],window:['const:window_basis',{window_basis:'ROLLING'}],
    partial:['const:allow_partial',{allow_partial:true}],partial_str:['const:allow_partial',{allow_partial:'false'}],
    extra:['unknown_property:expression',{expression:'eligible/covered'}],provider:['unknown_property:provider_url',{provider_url:'https://x.invalid'}]};
  o.cases={};for(const [k,[exp,patch]] of Object.entries(cases))o.cases[k]=[await V({...base,...patch}),exp];
  ok(Object.values(o.cases).every(([a,b])=>a===b),'every constant, enum, type, uniqueness and extra key refused');
  const miss=await V((({window_basis,...d})=>d)(base));ok(miss==='required:window_basis','a missing key');
  ok(await V([])==='type:','not an object');
});

// ---------------------------------------------------------------- the synthetic isolation context, review route, pack binding, a BUSINESS scope
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
const grantAt=async(k,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
  parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect) VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m[k]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{const route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}
  const proof=await fx.seedEvidence(A.T,A.R,A.vf,{key:'hw5-pack-proof',body:'{"proof":"SYNTHETIC HW5 pack (NOT OPERATIONAL)"}'});
  PAIR={profile_version_id:uuid(),pack_version_id:uuid()};
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PAIR.profile_version_id},1,now(),now(),${'synthetic-hw5-profile-'+H.run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-hw5-profile-'+H.run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${PAIR.pack_version_id},${A.T},1,now(),now(),'synthetic-hw5-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'synthetic-hw5-pack',action_keys:['EnableTracking'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${PAIR.profile_version_id},${PAIR.pack_version_id},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
  for(const a of ['ProvisionLegalEntity','ProvisionBusiness'])await A.grant('adm',a);
  const e1=one(await as('adm',tx=>tx`SELECT * FROM api.provision_legal_entity(${S('adm')},${A.T}::uuid,${A.R}::uuid,'Synthetic Legal Name HW5','XTS','XJ-SYNTH',NULL,${key('e1')},${new Date()}::timestamptz,NULL)`));
  const b1=one(await as('adm',tx=>tx`SELECT * FROM api.provision_business(${S('adm')},${A.T}::uuid,${A.R}::uuid,${e1.entity_id}::uuid,'Synthetic Business HW5',${PAIR.profile_version_id}::uuid,'EN','XTS','UTC',${key('b1')},${new Date()}::timestamptz)`));
  BIZ=b1.business_scope_id;
}
R=(await admin`SELECT pol.tracking_manifest_resolved() AS r`)[0].r;
const fvrDoc=()=>{const d={scope_id:A.R};for(const f of R.order){if(CHAIN.includes(f))continue;d[f]=f==='supported_profile_pack_versions'?[PAIR]:R.fields[f].value;}return d;};
// #272: a definition must still lie in the future when the last of its reviewers signs, so every window here starts LEAD later; on a loaded machine the two
// seconds of before ran out on the way (23514 typed_definition_effective_window_invalid). HW5-03 waits until the latest of them has begun.
const LEAD=12_000;
// TR-02 sources: V1 effective in LEAD, V2 effective only tomorrow (registered, not yet effective)
const TOMORROW=future(86_400_000);
// one definition key: V1 [now+LEAD, tomorrow), V2 [tomorrow, open) (no overlap; V2 registered but not yet effective)
V1=await register(A,FVR,MODEL,MODEL+'/1',FVR_SCHEMA,fvrDoc(),future(LEAD),TOMORROW);
V2=await register(A,FVR,MODEL,MODEL+'/2',FVR_SCHEMA,fvrDoc(),TOMORROW);
H.OUT.setup_sources={status:V1.id&&V2.id?'PASS':'FAIL',observed:{V1:V1.id,V2:V2.id,biz:BIZ}};
let M1,M2,M3,MV1,MV2,MV3,RP1;

await test('HW5-02',async(o,ok)=>{
  const ver='METRIC_COVERAGE:LOT/1';
  const bad=await evidence(A,FREF,ver,mdoc({required_source_version_ids:[uuid()]}));
  const b=await nw(()=>treq('req',A,{family:FREF,dkey:'METRIC_COVERAGE:LOT',version:ver,schema:MC_SCHEMA,...bad,key:key('bad')}));o.unregistered=b.out;
  ok(b.out==='23503:typed_definition_parent_unknown'&&empty(b.changed),'an unregistered source version is refused before any write');
  const wrongFam=await evidence(A,FREF,ver,mdoc({required_source_version_ids:[V1.id,(await admin`SELECT id FROM pol.registered_definition WHERE tenant_id=${A.T} AND family_key<>'formula_version_ref' LIMIT 1`)[0]?.id??uuid()]}));
  const f=await nw(()=>treq('req',A,{family:FREF,dkey:'METRIC_COVERAGE:LOT',version:ver,schema:MC_SCHEMA,...wrongFam,key:key('fam')}));o.foreign=f.out;
  ok(f.out==='23503:typed_definition_parent_unknown'&&empty(f.changed),'a version of another family is not a tracking source');
  const ws=await nw(()=>treq('req',A,{family:FREF,dkey:'METRIC_COVERAGE:LOT',version:ver,schema:'x.v1',...bad,key:key('ws')}));ok(ws.out==='23514:typed_definition_schema_not_selected','schema version pinned');
  M1=await register(A,FREF,'METRIC_COVERAGE:LOT',ver,MC_SCHEMA,mdoc(),future(LEAD));
  const [row]=await admin`SELECT family_key,version_key,schema_version,definition_hash,definition_artifact_id FROM pol.registered_definition WHERE id=${M1.id}`;o.row=row;
  ok(row.family_key===FREF&&row.version_key===ver&&row.schema_version===MC_SCHEMA&&row.definition_hash===M1.hash&&row.definition_artifact_id===M1.artifact,'one formula_ref definition: exactly the reviewed native artifact');
  o.acceptance={kind:'SYNTHETIC_ACCEPTANCE',label:'NOT QUALIFIED / NOT OPERATIONAL',reviewers:[S('rev1'),S('rev2')],oa:'OA-R1 real qualified reviewer pending'};
  M2=await register(A,FREF,'METRIC_COVERAGE:EXPIRY','METRIC_COVERAGE:EXPIRY/1',MC_SCHEMA,mdoc({dimension_key:'EXPIRY',required_source_version_ids:[V1.id,V2.id]}),future(LEAD));
  M3=await register(A,FREF,'METRIC_COVERAGE:SYNTH_DIM','METRIC_COVERAGE:SYNTH_DIM/1',MC_SCHEMA,mdoc({dimension_key:'SYNTH_DIM'}),future(LEAD));
  ok(M2.id&&M3.id,'three metric definitions (LOT, EXPIRY, SYNTH_DIM)');
  o.immutable=await refusal(()=>admin`UPDATE pol.registered_definition SET effective_to=now()+interval '1 day' WHERE id=${M1.id}`);ok(o.immutable!=='OK','immutable');
});

await test('HW5-03',async(o,ok)=>{
  // Q04 CI fix: future() rounds up to the next second, so wait until the latest registered instant itself (V1, M1..M3), not a fixed 2.5 s.
  await sleep(Math.max(0,Math.max(...[V1,M1,M2,M3].map(x=>Date.parse(x.from)))-Date.now()+100));
  const cnt=async()=>(await admin`SELECT count(*)::int n FROM rpt.metric_definition WHERE tenant_id=${A.T}`)[0].n;
  const q={scope_id:A.R,formula_definition_id:M1.id,expected_revision:0};
  const ng=await nw(()=>pubMetric('nob',A,q,key('ng')));o.no_grant=ng.out;ok(ng.out.startsWith('42501:')&&empty(ng.changed),'no PublishMetricDefinition grant: refused, nothing written');
  await A.grant('publisher','PublishMetricDefinition');
  const wf=await nw(()=>pubMetric('publisher',A,{...q,formula_definition_id:V1.id},key('wf')));o.wrong_family=wf.out;ok(wf.out==='23503:metric_formula_definition_unknown'&&empty(wf.changed),'a non-formula_ref definition is unknown, nothing written');
  const st=await nw(()=>pubMetric('publisher',A,{...q,expected_revision:1},key('st')));o.stale=st.out;ok(st.out==='40001:stale_expected_revision','stale expected revision');
  const bad=await nw(()=>pubMetric('publisher',A,{...q,metric_version_id:uuid()},key('bad')));o.client_id=bad.out;ok(bad.out==='23514:metric_publish_request_invalid','no client-created metric version id');
  const k1=key('m1');const r=await pubMetric('publisher',A,q,k1);MV1=r.metric_version_id;o.publish=r;
  const [m]=await admin`SELECT metric_key,revision,formula_ref,units,basis,coverage_rule,state FROM rpt.metric_definition WHERE id=${MV1}`;o.row=m;
  ok(m.metric_key==='METRIC_COVERAGE:LOT'&&m.revision==1&&m.formula_ref===M1.id&&m.units==='CASE'&&m.basis==='EXACT_ELIGIBLE_CASE_SET'&&m.state==='PUBLISHED','T/363 row from the registered definition');
  ok(m.coverage_rule.family==='METRIC_COVERAGE'&&m.coverage_rule.definition_hash===M1.hash&&JSON.stringify(m.coverage_rule.required_source_version_ids)===JSON.stringify([V1.id]),'coverage rule = the reviewed parameters + definition hash');
  const rc=(await admin`SELECT action_key,contract_version,result_projection p FROM ops.command_receipt WHERE id=${r.command_receipt_id}`)[0];o.receipt=rc;
  ok(rc.action_key==='PublishMetricDefinition'&&rc.contract_version==='mc04.rpt-metric.synthetic.r1'&&rc.p.metric_version_id===MV1,'C/192 receipt');
  let rv;const rp=await nw(async()=>{rv=await pubMetric('publisher',A,q,k1);});ok(rv.replayed===true&&rv.metric_version_id===MV1&&JSON.stringify(rp.changed)==='{"iam.scope_decision":1}','replay');
  const chg=await refusal(()=>pubMetric('publisher',A,{...q,formula_definition_id:M3.id},k1));ok(chg==='23505:idempotency_key_reused_with_different_payload','changed payload');
  const n0=await cnt();
  MV2=(await pubMetric('publisher',A,{scope_id:A.R,formula_definition_id:M2.id,expected_revision:0},key('m2'))).metric_version_id;
  MV3=(await pubMetric('publisher',A,{scope_id:A.R,formula_definition_id:M3.id,expected_revision:0},key('m3'))).metric_version_id;
  ok(await cnt()===n0+2,'one row per publish');
  o.owner_insert=await refusal(()=>admin`INSERT INTO rpt.metric_definition (id,tenant_id,version,created_at,updated_at,metric_key,revision,formula_ref,units,basis,coverage_rule,state)
    VALUES (${uuid()},${A.T},1,now(),now(),'X',9,${M1.id},'CASE','B','{"family":"METRIC_COVERAGE"}','PUBLISHED')`);
  ok(o.owner_insert.startsWith('55000:HELD: METRIC_DEFINITION_NATIVE_ONLY'),'only the native writer inserts T/363');
});

await test('HW5-04',async(o,ok)=>{
  await A.grant('publisher','PublishReport');await grantAt('publisher','PublishReport',BIZ);
  const q={scope_id:BIZ,report_key:'tracking-coverage-LOT',metric_version_id:MV1,expected_revision:0};
  const tk=await nw(()=>pubReport('publisher',A,{...q,scope_id:A.R},key('tk')));o.tenant_scope=tk.out;ok(tk.out==='23514:report_scope_kind_mismatch','the metric is BUSINESS-scoped');
  const um=await nw(()=>pubReport('publisher',A,{...q,metric_version_id:uuid()},key('um')));o.unknown=um.out;ok(um.out==='23503:report_metric_unknown','unknown metric version');
  const r=await pubReport('publisher',A,q,key('r1'));RP1=r.report_definition_id;o.report=r;
  const [x]=await admin`SELECT scope_id,report_key,revision,metric_version_ref,definition,state FROM rpt.report_definition WHERE id=${RP1}`;o.row=x;
  ok(x.scope_id===BIZ&&x.report_key===q.report_key&&x.revision==1&&x.metric_version_ref===MV1&&x.definition.projection_key===q.report_key&&x.state==='PUBLISHED','T/365 row');
  await pubReport('publisher',A,{...q,report_key:'tracking-coverage-EXPIRY',metric_version_id:MV2},key('r2'));
  await pubReport('publisher',A,{...q,report_key:'tracking-coverage-SYNTH',metric_version_id:MV3},key('r3'));
  const st=await refusal(()=>pubReport('publisher',A,q,key('r4')));ok(st==='40001:stale_expected_revision','a second revision needs expected_revision 1');
});

const RPT=['ops.occurrence','ops.command_receipt','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject','rpt.source_snapshot','aud.audit_record'];
await test('HW5-05',async(o,ok)=>{
  const q={scope_id:BIZ,projection_key:'tracking-coverage-LOT'};
  const ng=await nw(()=>refresh('op',A,q,key('ng')));ok(ng.out.startsWith('42501:')&&empty(ng.changed),'no RefreshProjection grant: refused');
  await grantAt('op','RefreshProjection',BIZ);
  const none=await nw(()=>refresh('op',A,{...q,projection_key:'no-such-report'},key('none')));o.none=none.out;
  const k1=key('f1');let r1;const ch=await nw(async()=>{r1=await refresh('op',A,q,k1);});o.lot=r1;o.changed=ch.changed;
  ok(RPT.every(t=>ch.changed[t]>=1)&&ch.changed['rpt.projection_cursor']===1,'one refresh: receipt, manifest artifact + provenance, snapshot, cursor, audit');
  const out=r1.output;ok(out.coverage_state==='COMPLETE'&&out.eligible_count===1&&out.covered_count===1&&out.unknown_count===0&&JSON.stringify(out.coverage_ratio)==='{"numerator":1,"denominator":1}','LOT: COMPLETE 1/1');
  const [sn]=await admin`SELECT s.coverage_state,s.metric_version_id,s.source_manifest_ref,s.snapshot_hash,a.content_hash,encode(a.object_bytes,'escape') bytes,p.kind,p.subject_kind,p.subject_ref,c.action_key,c.contract_version
    FROM rpt.source_snapshot s JOIN ops.evidence_artifact a ON a.id=s.source_manifest_ref JOIN ops.artifact_provenance p ON p.artifact_id=a.id JOIN ops.command_receipt c ON c.id=p.producer_receipt_id WHERE s.id=${r1.snapshot_id}`;
  o.snapshot={state:sn.coverage_state,kind:sn.kind,subject:sn.subject_kind,action:sn.action_key,contract:sn.contract_version};
  ok(sn.coverage_state==='COMPLETE'&&sn.metric_version_id===MV1&&sn.kind==='RPT_SOURCE_MANIFEST'&&sn.subject_kind==='SERVER_DERIVED'&&sn.subject_ref===RP1,'T/366 bound to the server-derived manifest pair');
  ok(sn.action_key==='RefreshProjection'&&sn.contract_version==='mc04.rpt-source-manifest.synthetic.r1','the manifest has its own native receipt wire, not a C/299 upload');
  const man=JSON.parse(sn.bytes);o.manifest_keys=Object.keys(man);
  ok(sn.content_hash===out.manifest_digest&&man.schema==='mc04.rpt-source-manifest.synthetic.r1'&&man.report_definition_id===RP1&&man.sources.length===1&&man.sources[0].registered_definition_id===V1.id&&man.sources[0].covered===true,'manifest digest = artifact hash; the sources');
  ok(JSON.stringify(man.output)===JSON.stringify((({manifest_digest,...x})=>x)(out)),'the manifest carries the output it certifies');
  const [cu]=await admin`SELECT version,last_sequence,state,updated_through FROM rpt.projection_cursor WHERE tenant_id=${A.T} AND scope_id=${BIZ} AND projection_key=${q.projection_key}`;o.cursor=cu;ok(cu.version==1&&cu.state==='CURRENT','cursor written');
  let rv;const rp=await nw(async()=>{rv=await refresh('op',A,q,k1);});ok(rv.replayed===true&&rv.snapshot_id===r1.snapshot_id&&JSON.stringify(rp.changed)==='{"iam.scope_decision":1}','replay returns the original snapshot');
  const r2=await refresh('op',A,q,key('f2'));const [cu2]=await admin`SELECT version FROM rpt.projection_cursor WHERE tenant_id=${A.T} AND scope_id=${BIZ} AND projection_key=${q.projection_key}`;
  ok(r2.snapshot_id!==r1.snapshot_id&&cu2.version==2,'a second refresh: a new snapshot, the cursor advances');
  const e=await refresh('op',A,{...q,projection_key:'tracking-coverage-EXPIRY'},key('f3'));o.expiry=e.output;
  ok(e.output.coverage_state==='PARTIAL'&&e.output.eligible_count===2&&e.output.covered_count===1&&e.output.unknown_count===1&&JSON.stringify(e.output.coverage_ratio)==='{"numerator":1,"denominator":2}','EXPIRY: PARTIAL 1/2 (V2 registered, not yet effective)');
  const u=await refresh('op',A,{...q,projection_key:'tracking-coverage-SYNTH'},key('f4'));o.unknown=u.output;
  ok(u.output.coverage_state==='UNKNOWN'&&u.output.eligible_count===null&&u.output.covered_count===null&&u.output.coverage_ratio===null&&u.reason_key==='TRACKING_MANDATORY_SOURCE_ABSENT'&&!('reason_key' in u.output),'SYNTH_DIM: UNKNOWN, no guessed counts');
  const up=await nw(()=>c299('req',A,{scope_id:A.R,kind:'RPT_SOURCE_MANIFEST',subject_kind:'SERVER_DERIVED',subject_id:RP1,quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha('m'),captured_at:past(),source_description:'upload'},key('up')));
  o.upload=up.out;ok(HELD_KEY(up.out,'EVIDENCE_PAIR_NOT_ADMITTED')&&empty(up.changed),'an uploaded RPT manifest is refused (never a C/299 pair)');
  const cr=await refusal(()=>admin`UPDATE rpt.projection_cursor SET last_sequence=0 WHERE tenant_id=${A.T}`);o.cursor_owner=cr;ok(cr!=='OK','the cursor moves only through the native writer');
});

await test('HW5-06',async(o,ok)=>{
  await grantAt('op','ReadScopedProjection',BIZ);
  const r=await read('op',A,{scope_id:BIZ,projection_key:'tracking-coverage-LOT',page_size:10});o.read=r;
  ok(r.coverage_state==='COMPLETE'&&r.rows.length===1&&r.rows[0].coverage_state==='COMPLETE'&&r.reason_key===null,'C/190 returns the latest snapshot');
  const u=await read('op',A,{scope_id:BIZ,projection_key:'tracking-coverage-SYNTH',page_size:10});ok(u.coverage_state==='UNKNOWN'&&u.reason_key==='TRACKING_MANDATORY_SOURCE_ABSENT','UNKNOWN stays UNKNOWN');
  const n=await read('op',A,{scope_id:BIZ,projection_key:'never-defined',page_size:10});ok(n.coverage_state==='UNKNOWN'&&n.reason_key==='NO_METRIC_DEFINITION','no definition: UNKNOWN');
  o.status=(await admin`SELECT rpt.refresh_projection(${A.T}::uuid,${admin.json({scope_id:BIZ,projection_key:'tracking-coverage-LOT'})}::jsonb) s`)[0].s;
  ok(['CURRENT','LAGGING'].includes(o.status.state)&&o.status.reason_key===null,'the private status job reports the cursor');
});

await test('HW5-07',async(o,ok)=>{
  const NEW=['pol.metric_coverage_violation(jsonb)','api.publish_metric_definition(text,uuid,jsonb,text)','api.publish_report(text,uuid,jsonb,text)','api.refresh_scoped_projection(text,uuid,jsonb,text)',
    'rpt.metric_coverage_output(uuid,uuid,uuid,timestamptz)','pol.tracking_mandatory_default()'];
  o.fn=(await admin`SELECT p.oid::regprocedure::text s, p.prosecdef d, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') a, has_function_privilege('c10_definer',p.oid,'EXECUTE') x, p.prosrc src
    FROM pg_proc p WHERE p.oid = ANY (${NEW}::regprocedure[]) ORDER BY 1`).map(r=>({s:r.s,d:r.d,a:r.a,x:r.x,g:G_NAMES.test(r.src)}));
  ok(o.fn.length===6&&o.fn.every(f=>!f.g),'six new functions; none names a G object (H09)');
  ok(o.fn.every(f=>f.s.startsWith('api.')?(f.d&&f.a):(!f.d&&!f.a&&f.x)),'api writers: definer, app-callable; helpers: invoker, definer-only');
  for(const [f,steps] of [['api.refresh_scoped_projection(text,uuid,jsonb,text)',['live_synthetic_marker','_mint_scoped','resource_admission','rpt.projection.key:','INSERT INTO ops.occurrence']],
      ['api.publish_metric_definition(text,uuid,jsonb,text)',['live_synthetic_marker','_mint_scoped','resource_admission','rpt.metric_definition.key:','INSERT INTO ops.occurrence']]]){
    const d=await fdef(f),pos=steps.map(s=>d.indexOf(s));o[f]=pos;ok(pos.every((x,i,a)=>x>0&&(i===0||a[i-1]<x)),`${f}: synthetic context < authority < admission < key lock < write`);}
  o.default=(await admin`SELECT pol.tracking_mandatory_default() d`)[0].d;
  ok(o.default.label.includes('SYNTHETIC DEFAULT')&&o.default.label.includes('OA-R7')&&o.default.dimensions.LOT==='MANDATORY'&&o.default.dimensions.EXPIRY==='MANDATORY','the mandatory source is a labelled SYNTHETIC default (legal values OA-R7)');
  o.ms=(await admin`SELECT d, pol.tracking_mandatory_source(${A.T}::uuid,${BIZ}::uuid,d,now()) m FROM unnest(ARRAY['LOT','EXPIRY','SERIAL','SYNTH_DIM']) d`).map(r=>[r.d,r.m]);
  ok(JSON.stringify(o.ms)==='[["LOT","MANDATORY"],["EXPIRY","MANDATORY"],["SERIAL","NOT_MANDATORY"],["SYNTH_DIM","UNKNOWN"]]','mandatory source per dimension; unknown stays UNKNOWN');
  o.k1=(await admin`SELECT action_key||':'||handler_migration||':'||state r FROM iam.grantable_action WHERE action_key IN ('PublishMetricDefinition','PublishReport','RefreshProjection') ORDER BY 1`).map(r=>r.r);
  ok(JSON.stringify(o.k1)==='["PublishMetricDefinition:069:SUPPORTED","PublishReport:069:SUPPORTED","RefreshProjection:069:SUPPORTED"]','K-1');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key IN ('PublishMetricDefinition','PublishReport','RefreshProjection') AND work_class='MANDATORY'`)[0].n;ok(o.k5===3,'K-5');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_hw5_postgres');
