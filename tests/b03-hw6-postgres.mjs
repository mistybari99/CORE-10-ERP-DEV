// B03 held work HW6 (migration 070 PROVISIONAL, K-3 slice HW6; receipt key b03_hw6_postgres): TR-C of the MC04 final ruling
// MC04-FINAL-B03EXIT-B04-20261211 (CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11) under CR-OWNER-SYNTHETIC-COMPLETE-20261211:
// TR-04 (native C/78 RunScenario T/398 / T/390 / T/399 and C/300 CreateImpactPreview T/395), TR-05 (the exact G03_39 fixture A/B/C through
// the native chain) and TR-06 (C/8 EnableTracking from a COMPLETE preview, under lock, current epoch, consumed once). Synthetic data only;
// the model version is registered through the HW4 chain with synthetic role-holders (SYNTHETIC_ACCEPTANCE, NOT QUALIFIED / NOT OPERATIONAL).
//   HW6-00  before the live synthetic isolation marker: validation first, then C/78 and C/300 HELD SYNTHETIC_CONTEXT_REQUIRED, nothing written.
//   HW6-01  TR-04 C/78: the registered model version, effective now; a COMPLETE-able run; replay; changed payload; same input = same run; a
//           refused input writes nothing; unknown / not-effective version; no grant; the producer guard refuses a direct write.
//   HW6-02  TR-05 G03_39 fixture A/B/C through C/78: PARTIAL, comparable 2, changed 1, unknown 1, 1/2, native_effects 0, per-case truth.
//   HW6-03  TR-04 C/300: the preview (server-derived evidence of its own pair and wire, typed subject = the run, epoch, policy digest, 15 min);
//           unknown run, target mismatch, policy not current, duplicate, no grant, outside scope; PARTIAL / UNKNOWN advisory only.
//   HW6-04  TR-06 C/8: a COMPLETE preview commits once; stale epoch (40001); replay; a PARTIAL preview is advisory (no effect); consumed once.
//   HW6-05  concurrency (one run for two parallel same-input calls; one commit for two parallel commits) and zero business mutations.
//   HW6-06  privileges, order, K-1 / K-5 rows, H09 scope of the sim names.
// Usage: node tests/b03-hw6-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {SignJWT,importJWK} from 'jose';
import {harness,uuid,one,refusal} from './lib-b03.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const ROLES=['owner','req','sign','publisher','adopter','op','nob'];
const H=await harness('hw6',ROLES);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const past=(ms=1000)=>iso(Math.floor((Date.now()-ms)/1000)*1000);
const HELD_KEY=(m,k)=>typeof m==='string'&&m.startsWith('55000:HELD: '+k+':');
const empty=c=>Object.keys(c).length===0;
const only=(c,keys)=>JSON.stringify(Object.keys(c).sort())===JSON.stringify([...keys].sort());
const FAMILY='formula_version_ref',SCHEMA='1.0-cp0023-model-manifest',MODEL='RuleProfileDifference.TrackingCoverageOutcome';
const CHAIN=['fixture_evidence_id','independent_review_id','effective_scope','effective_interval'];
const ACCEPT='SYNTHETIC_ACCEPTANCE: NOT QUALIFIED / NOT OPERATIONAL synthetic role-holder (R1 stand-in, OA-R1 real reviewer pending)';
const RUN_WRITES=['sim.scenario','sim.assumption_set','sim.simulation_run','ops.occurrence','ops.command_receipt','aud.audit_record','iam.scope_decision'];
const PREVIEW_WRITES=['sim.impact_preview','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject','ops.occurrence','ops.command_receipt','aud.audit_record','iam.scope_decision'];

// a second SYNTHETIC ES256 key pinned for the settings pipeline (as tests/b03-hw4-postgres.mjs)
const ISS='https://synthetic-idp.invalid/auth/v1',KID='hw6-route-'+H.run;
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
  ${SCHEMA},${o.artifact}::uuid,${o.hash},${o.intent}::uuid,${new Date(Date.now()+86_400_000)}::timestamptz,${o.key})`.then(one));
const treg=(who,X,o)=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${FAMILY},${o.approval}::uuid,
  ${o.from}::timestamptz,${null}::timestamptz,${o.key})`.then(one));
const review=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,'APPROVE',${ACCEPT})`.then(one));
const runS=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.run_scenario(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const prev=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.create_impact_preview(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const enable=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.enable_tracking(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${ik})`.then(one));
const epoch=X=>admin`SELECT pol.tracking_authority_epoch(${X.T}::uuid,${X.R}::uuid) e`.then(r=>Number(r[0].e));

let A,PAIR,DEF,DEF_FROM,PV,SRC,FX;
const input=(base,trial,cases)=>JSON.stringify({dimension:'LOT',base:{dimension:'LOT',mode:base},trial:{dimension:'LOT',mode:trial},cases});
const runReq=(o={})=>({scope_id:A.R,formula_version_id:DEF,scenario_key:'hw6-'+H.run,model_input:input('UNTRACKED','REQUIRED',[{case_id:'A',dimension:'LOT',mandatory:true,complete_evidence:true}]),...o});
const target=(o={})=>({scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(120_000),policy_version_id:PV.id,...o});
const prevReq=(run,tp,o={})=>({scope_id:A.R,run_id:run,target_action_key:'EnableTracking',target_payload:tp,...o});

try{
({A}=await setup({A:['owner','req','sign','publisher','adopter','rev1','rev2','op','nob']}));
await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
  VALUES (${ISS},'authenticated',${KID},'ES256',${Buffer.from(jpub.x,'base64url')},${Buffer.from(jpub.y,'base64url')})`;
for(const k of ['owner','req','sign','publisher','adopter','rev1','rev2'])TOK[k]='Bearer '+await mint(k);
SRC=(await admin`SELECT pol.tracking_model_source() AS s`)[0].s;FX=SRC.fixtures.new_exact_synthetic_case;

await test('HW6-00',async(o,ok)=>{   // product state outside a live synthetic isolation context
  o.invalid=await refusal(()=>runS('req',A,{scope_id:A.R},key('inv')));ok(o.invalid==='23514:scenario_run_request_invalid','C/78 validation first');
  const r=await nw(()=>runS('req',A,{scope_id:A.R,formula_version_id:uuid(),scenario_key:'pre',model_input:'{}'},key('pre')));o.run=r.out;
  ok(HELD_KEY(r.out,'SYNTHETIC_CONTEXT_REQUIRED')&&r.out.includes('OA-R5')&&empty(r.changed),'C/78 HELD outside the synthetic context, nothing written');
  o.pinvalid=await refusal(()=>prev('req',A,{scope_id:A.R},key('pinv')));ok(o.pinvalid==='23514:impact_preview_request_invalid','C/300 validation first');
  const p=await nw(()=>prev('req',A,prevReq(uuid(),{scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(),policy_version_id:uuid()}),key('pre')));o.preview=p.out;
  ok(HELD_KEY(p.out,'SYNTHETIC_CONTEXT_REQUIRED')&&empty(p.changed),'C/300 HELD outside the synthetic context, nothing written');
  o.admission=(await admin`SELECT pol.tracking_chain_admission('EnableTracking') a`)[0].a;ok(o.admission===null,'EnableTracking admitted at the chain admission point');
  const e=await nw(()=>enable('req',A,{scope_id:A.R,dimension:'LOT',mode:'REQUIRED',effective_from:future(120_000),policy_version_id:uuid()},key('pre')));o.enable=e.out;
  ok(HELD_KEY(e.out,'TRACKING_SYNTHETIC_ONLY')&&empty(e.changed),'C/8 commit still synthetic-only (HW3), nothing written');
});

// ---------------------------------------------------------------- the synthetic context, the route, the registered model version (HW4 chain)
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};
{const rt={store:createRestrictedSettingsStore(w,verify,{bindSubject:true}),authority:createRestrictedSettingsAuthority(w,verify,{bindSubject:true}),
    life:createRestrictedLifecycle(w,verify,undefined,{bindSubject:true})};
  const fx=makeFixtures(admin,P.maker);
  try{const route=await supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence:fx.seedEvidence,tok,P,A}).routePolicy({quorum:2});
    H.OUT.setup_route={status:route?.quorum===2?'PASS':'FAIL',observed:route};}
  catch(e){H.OUT.setup_route={status:'FAIL',observed:{error:`${e.code}:${e.message}`}};}
  const proof=await fx.seedEvidence(A.T,A.R,A.vf,{key:'hw6-pack-proof',body:'{"proof":"SYNTHETIC HW6 pack (NOT OPERATIONAL)"}'});
  PAIR={profile_version_id:uuid(),pack_version_id:uuid()};
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PAIR.profile_version_id},1,now(),now(),${'synthetic-hw6-profile-'+H.run},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{profile_key:'synthetic-hw6-profile-'+H.run,required_methods:[],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
    VALUES (${PAIR.pack_version_id},${A.T},1,now(),now(),'synthetic-hw6-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
      parameters:{pack_key:'synthetic-hw6-pack',action_keys:['EnableTracking'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
  await admin`INSERT INTO pro.compatibility_rule (id,tenant_id,version,created_at,updated_at,profile_version_id,pack_version_id,rule_kind,definition,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${PAIR.profile_version_id},${PAIR.pack_version_id},'COMPATIBLE',${admin.json({family:'COMPATIBILITY_RULE',schema_version:'rule.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},'ACTIVE')`;
}
for(const k of ['req','op'])await A.grant(k,'OpenEvidenceIntent');
await A.grant('req','RegisterRuleDefinitionEvidence');
for(const a of ['RunScenario','CreateImpactPreview','EnableTracking'])await A.grant('req',a);
await A.grant('op','RunScenario');
const RM=(await admin`SELECT pol.tracking_manifest_resolved() AS r`)[0].r;
{ // TR-02 (HW4): one registered formula_version_ref version, reviewed by two synthetic role-holders (SYNTHETIC_ACCEPTANCE)
  const doc={scope_id:A.R};for(const f of RM.order){if(CHAIN.includes(f))continue;doc[f]=f==='supported_profile_pack_versions'?[PAIR]:RM.fields[f].value;}
  const body=JSON.stringify(doc),h=sha(Buffer.from(body)),version=MODEL+'/1';
  const it=await open('req',A,{scope_id:A.R,intent_kind:'RULE_DEFINITION',intent_key:'hw6-'+H.run,target_key:FAMILY,version_key:version,target_digest:h,expires_at:future()},key('intent'));
  const a=await c299('req',A,{scope_id:A.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:it.intent_id,
    quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:h,captured_at:past(),source_description:'SYNTHETIC HW6 model registration document (NOT OPERATIONAL)',
    content_base64:Buffer.from(body).toString('base64')},key('art'));
  const q=await treq('req',A,{version,artifact:a.artifact_id,hash:h,intent:it.intent_id,key:key('q')});
  await review('rev1',A,q.request_id);const d=await review('rev2',A,q.request_id);
  DEF_FROM=future(6000);const g=await treg('req',A,{approval:d.decision_id,from:DEF_FROM,key:key('g')});DEF=g.definition_id;
  H.OUT.setup_definition={status:DEF?'PASS':'FAIL',observed:{definition_id:DEF,acceptance:'SYNTHETIC_ACCEPTANCE (NOT QUALIFIED / NOT OPERATIONAL), reviewers '+[S('rev1'),S('rev2')].join(', '),oa:'OA-R1'}};
}
PV=(await admin`SELECT id, definition_hash FROM pol.policy_version WHERE tenant_id=${A.T} AND scope_id=${A.R} AND effective_from<=now() AND (effective_to IS NULL OR effective_to>now()) ORDER BY effective_from DESC LIMIT 1`)[0];

let RUN1,RUNF;
await test('HW6-01',async(o,ok)=>{
  const ne=await nw(()=>runS('req',A,runReq(),key('ne')));o.not_effective=ne.out;ok(ne.out==='23514:scenario_formula_version_not_effective'&&empty(ne.changed),'a registered version not yet effective: refused, nothing written');
  // Q04 CI fix: future() rounds up to the next second, so wait until the registered instant itself, not a fixed 6.5 s.
  await sleep(Math.max(0,Date.parse(DEF_FROM)-Date.now()+100));
  const unk=await nw(()=>runS('req',A,runReq({formula_version_id:uuid()}),key('unk')));o.unknown=unk.out;ok(unk.out==='23503:scenario_formula_version_unknown'&&empty(unk.changed),'an unknown model version');
  const ng=await nw(()=>runS('nob',A,runReq(),key('ng')));o.no_grant=ng.out;ok(ng.out.startsWith('42501:')&&empty(ng.changed),'no RunScenario grant: authority held, nothing written');
  const dup='{"dimension":"LOT","dimension":"LOT","base":{"dimension":"LOT","mode":"UNTRACKED"},"trial":{"dimension":"LOT","mode":"REQUIRED"},"cases":[]}';
  const rf=await nw(()=>runS('req',A,runReq({model_input:dup}),key('rf')));o.refused=rf.out;
  ok(rf.out==='23514:scenario_input_refused: INVALID_INPUT'&&empty(rf.changed),'an ingress refusal (duplicate member names) rolls back: nothing written');
  const lim=await nw(()=>runS('req',A,runReq({model_input:JSON.stringify({dimension:'LOT',base:{dimension:'LOT',mode:'UNTRACKED'},trial:{dimension:'LOT',mode:'REQUIRED'},cases:Array.from({length:1001},(_,i)=>({case_id:'c'+i,dimension:'LOT',mandatory:true,complete_evidence:true}))})}),key('lim')));
  o.limit=lim.out;ok(lim.out==='23514:scenario_input_refused: LIMIT_EXCEEDED'&&empty(lim.changed),'LIMIT_EXCEEDED: no result, no write');
  const k1=key('r1');let v;const r=await nw(async()=>{v=await runS('req',A,runReq(),k1);});o.write={changed:r.changed,value:v};
  ok(only(r.changed,RUN_WRITES)&&Object.values(r.changed).every(n=>n===1),'one scenario, assumption set, run, receipt, occurrence and audit record');
  ok(v.replayed===false&&v.outcome.outcome==='EVALUATED'&&v.outcome.result.state==='AVAILABLE'&&v.outcome.native_effects===0,'AVAILABLE, native_effects 0');
  RUN1=v.run_id;
  const [row]=await admin`SELECT r.state, r.input_hash, r.result_hash, a.coverage, a.formula_version_ref f, a.revision, s.scenario_key, s.state ss, c.contract_version cv
    FROM sim.simulation_run r JOIN sim.assumption_set a ON a.id=r.assumption_set_id JOIN sim.scenario s ON s.id=r.scenario_id JOIN ops.command_receipt c ON c.id=${v.command_receipt_id} WHERE r.id=${RUN1}`;o.row=row;
  ok(row.state==='EVALUATED'&&row.f===DEF&&row.coverage==='AVAILABLE'&&row.input_hash===sha(runReq().model_input)&&row.cv==='mc04.run-scenario.synthetic.r1','the run binds the exact model version, the input hash and the result');
  let rv;const rp=await nw(async()=>{rv=await runS('req',A,runReq(),k1);});o.replay={changed:rp.changed,replayed:rv?.replayed};
  ok(rv?.replayed===true&&rv.run_id===RUN1&&only(rp.changed,['iam.scope_decision']),'replay: the same run, only the authority decision');
  o.changed_payload=await refusal(()=>runS('req',A,runReq({model_input:input('UNTRACKED','OPTIONAL',[])}),k1));ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload','same key, changed input');
  let sv;const same=await nw(async()=>{sv=await runS('op',A,runReq(),key('same'));});o.same_input={changed:same.changed,run:sv?.run_id===RUN1,replayed:sv?.replayed};
  ok(sv?.run_id===RUN1&&sv.replayed===true&&only(same.changed,['iam.scope_decision']),'the same immutable input of a scenario is the same run (G03_39 common_negatives: same scenario, exact counts)');
  o.direct=await refusal(()=>admin`INSERT INTO sim.scenario (id,tenant_id,version,created_at,updated_at,scope_id,scenario_key,owner_principal_id,baseline_hash,cutoff,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'direct',${P.req},${'0'.repeat(64)},now(),'OPEN')`);
  ok(o.direct==='55000:HELD: a simulation row is produced only by api.run_scenario / api.create_impact_preview','the producer guard refuses a direct write');
});

await test('HW6-02',async(o,ok)=>{   // TR-05: the exact G03_39 fixture A/B/C through the native C/78
  const raw=JSON.stringify({dimension:'LOT',base:FX.base,trial:FX.trial,cases:FX.cases});
  const v=await runS('req',A,runReq({scenario_key:'g03-39-'+H.run,model_input:raw}),key('fx'));RUNF=v.run_id;
  const res=v.outcome.result;o.result=res;
  ok(res.state==='PARTIAL'&&res.results.comparable===2&&res.results.changed===1&&res.results.unknown===1&&JSON.stringify(res.results.changed_share)==='{"numerator":1,"denominator":2}'
     &&res.native_effects===0&&v.outcome.native_effects===0,'PARTIAL, comparable 2, changed 1, unknown 1, ratio 1/2, native_effects 0');
  ok(JSON.stringify(res.results.case_metadata.map(c=>[c.case_id,c.base,c.trial,c.base_detail,c.trial_detail]))===JSON.stringify(FX.expected_by_case.map(c=>[c.case_id,c.base,c.trial,c.base_detail,c.trial_detail])),'expected_by_case');
  ok(['POSITIVE','NEGATIVE','UNKNOWN'].every(r=>['POSITIVE','NEGATIVE','UNKNOWN'].every(c=>res.results.counts[r][c]===FX.expected_summary.counts[r][c])),'expected_summary counts');
  const [a]=await admin`SELECT coverage FROM sim.assumption_set WHERE id=${v.assumption_set_id}`;ok(a.coverage==='PARTIAL','the assumption set records PARTIAL');
  // the remaining dispositions: missing / required / optional / mandatory / dimension (single-case runs, exact 066 semantics)
  const one1=async(b,t,c)=>(await runS('req',A,runReq({scenario_key:'disp-'+H.run,model_input:input(b,t,[c])}),key('d'))).outcome.result;
  const opt=await one1('OPTIONAL','REQUIRED',{case_id:'o',dimension:'LOT',mandatory:false,complete_evidence:false});
  const miss=await one1('REQUIRED','UNTRACKED',{case_id:'m',dimension:'LOT',mandatory:null,complete_evidence:true});
  const dim=await one1('REQUIRED','UNTRACKED',{case_id:'x',dimension:'SERIAL',mandatory:true,complete_evidence:true});
  o.dispositions={optional:[opt.state,opt.results?.case_metadata?.[0]?.base_detail,opt.results?.case_metadata?.[0]?.trial_detail],missing:[miss.state,miss.results?.unknown],dimension:[dim.state,dim.reason_code]};
  ok(opt.state==='AVAILABLE'&&opt.results.case_metadata[0].base_detail==='OPTIONAL_MODE_ELIGIBLE'&&opt.results.case_metadata[0].trial_detail==='REQUIRED_EVIDENCE_MISSING','optional base eligible, required trial with missing evidence');
  ok(miss.state==='PARTIAL'&&miss.results.unknown===1&&miss.reason_code==='NO_DETERMINATE_PAIR','an unknown mandatory flag stays unknown (not false): no determinate pair');
  ok(dim.state==='UNSUPPORTED'&&dim.reason_code==='DIMENSION_OUTSIDE_SELECTED'&&dim.results===null,'a case outside the selected dimension: UNSUPPORTED, no result');
});

let P1;
await test('HW6-03',async(o,ok)=>{   // TR-04 C/300
  const tp=target();
  const nr=await nw(()=>prev('req',A,prevReq(uuid(),tp),key('nr')));o.unknown_run=nr.out;ok(nr.out==='23503:impact_preview_run_unknown'&&empty(nr.changed),'an unknown run, nothing written');
  const mm=await nw(()=>prev('req',A,prevReq(RUN1,target({mode:'OPTIONAL'})),key('mm')));o.mismatch=mm.out;ok(mm.out==='23514:impact_preview_run_target_mismatch','the run models another target');
  const bm=await nw(()=>prev('req',A,prevReq(RUNF,target({mode:'UNTRACKED'})),key('bm')));o.base_mismatch=bm.out;ok(bm.out==='23514:impact_preview_run_target_mismatch','base mode REQUIRED is not the current mode (none yet: UNTRACKED)');
  const pol=await nw(()=>prev('req',A,prevReq(RUN1,target({policy_version_id:uuid()})),key('pol')));o.policy=pol.out;ok(pol.out==='23514:impact_preview_policy_not_current','policy version not current');
  const sc=await nw(()=>prev('req',A,prevReq(RUN1,target({scope_id:uuid()})),key('sc')));o.scope_payload=sc.out;ok(sc.out==='23514:impact_preview_request_invalid','the target scope must be the preview scope');
  const os=uuid(),osq=await nw(()=>prev('req',A,{...prevReq(RUN1,target({scope_id:os})),scope_id:os},key('os')));o.outside_scope=osq.out;ok(osq.out.startsWith('42501:')&&empty(osq.changed),'outside the caller\'s scope: authority held, nothing written');
  const ng=await nw(()=>prev('nob',A,prevReq(RUN1,tp),key('ng')));o.no_grant=ng.out;ok(ng.out.startsWith('42501:')&&empty(ng.changed),'no CreateImpactPreview grant');
  const k=key('p1');let v;const r=await nw(async()=>{v=await prev('req',A,prevReq(RUN1,tp),k);});P1=v.preview_id;o.write=r.changed;
  ok(only(r.changed,PREVIEW_WRITES)&&Object.values(r.changed).every(n=>n===1),'one preview, its server-derived evidence (artifact, provenance, typed subject), receipt and audit');
  const [x]=await admin`SELECT p.coverage_state, p.authority_epoch, p.policy_digest, p.run_id, p.target_payload_hash th, p.expires_at-p.created_at ttl, pv.kind, pv.subject_kind, pv.subject_ref,
      ts.simulation_run_id, c.action_key, c.contract_version, c.native_evidence_result IS NOT NULL ner, convert_from(e.object_bytes,'UTF8')::jsonb ev
    FROM sim.impact_preview p JOIN ops.artifact_provenance pv ON pv.artifact_id=p.preview_evidence_id JOIN ops.artifact_typed_subject ts ON ts.provenance_id=pv.id
    JOIN ops.command_receipt c ON c.id=pv.producer_receipt_id JOIN ops.evidence_artifact e ON e.id=p.preview_evidence_id WHERE p.id=${P1}`;
  o.row={...x,ev:undefined,ttl:String(x.ttl)};o.evidence=x.ev;
  const th=(await admin`SELECT pol.enable_tracking_target_hash(${A.T}::uuid,${admin.json(tp)}::jsonb) h`)[0].h;
  ok(x.coverage_state==='COMPLETE'&&x.run_id===RUN1&&x.th===th&&x.policy_digest===PV.definition_hash&&Number(x.authority_epoch)===await epoch(A),'COMPLETE preview of exactly this target, policy digest and current epoch');
  ok(x.kind==='IMPACT_PREVIEW_EVIDENCE'&&x.subject_kind==='SERVER_DERIVED'&&x.subject_ref===RUN1&&x.simulation_run_id===RUN1,'its own pair; the typed subject is the run');
  ok(x.action_key==='CreateImpactPreview'&&x.contract_version==='mc04.impact-preview.synthetic.r1'&&x.ner,'its own receipt wire (never a C/299 upload)');
  ok(x.ev.native_effects===0&&x.ev.preview_eligible===true&&x.ev.coverage_state==='COMPLETE'&&x.ev.base_mode==='UNTRACKED','the evidence: eligible, native_effects 0');
  let rv;const rp=await nw(async()=>{rv=await prev('req',A,prevReq(RUN1,tp),k);});ok(rv?.preview_id===P1&&only(rp.changed,['iam.scope_decision']),'replay returns the preview');
  o.changed_payload=await refusal(()=>prev('req',A,prevReq(RUNF,tp),k));ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload','same key, another run');
  const dup=await nw(()=>prev('req',A,prevReq(RUN1,tp),key('dup')));o.duplicate=dup.out;ok(dup.out==='23505:impact_preview_exists'&&empty(dup.changed),'one preview per run, target, policy and epoch');
});

await test('HW6-04',async(o,ok)=>{   // TR-06 C/8
  const cnt=async()=>(await admin`SELECT count(*)::int n FROM pol.tracking_version WHERE tenant_id=${A.T}`)[0].n;
  const tp=target();
  // stale epoch: an authority change of the scope after the preview
  const v=await runS('req',A,runReq({scenario_key:'tr06-'+H.run}),key('r'));
  const p=await prev('req',A,prevReq(v.run_id,tp),key('p'));
  const e0=await epoch(A);await A.grant('op','CreateImpactPreview');const e1=await epoch(A);o.epochs=[e0,e1];ok(e1>e0,'a grant moves the scope epoch');
  const st=await nw(()=>enable('req',A,tp,key('st')));o.stale=st.out;ok(st.out==='40001:tracking_preview_stale'&&empty(st.changed),'a preview of an older epoch is stale, nothing written');
  // a fresh preview under the current epoch, then the commit
  const p2=await prev('req',A,prevReq(v.run_id,tp),key('p2'));
  const k1=key('c1');const c=await nw(()=>enable('req',A,tp,k1));o.commit=c.changed;
  ok(c.out==='OK'&&c.changed['pol.tracking_version']===1&&c.changed['ops.command_receipt']===1&&c.changed['aud.audit_record']===1,'one immutable tracking version, receipt, audit');
  const [t]=await admin`SELECT t.*, c.result_projection rp FROM pol.tracking_version t JOIN ops.command_receipt c ON c.id=t.command_receipt_id WHERE t.tenant_id=${A.T} ORDER BY t.version DESC LIMIT 1`;
  o.row={version:t.version,mode:t.mode,preview:t.preview_id===p2.preview_id,policy:t.policy_version_id===PV.id,coverage:t.rp.coverage_state};
  ok(t.version==1&&t.mode==='REQUIRED'&&t.preview_id===p2.preview_id&&t.policy_version_id===PV.id&&t.rp.coverage_state==='COMPLETE'&&t.preview_id!==p.preview_id,'bound to the fresh COMPLETE preview, not the stale one');
  const rp=await nw(()=>enable('req',A,tp,k1));o.replay=rp.changed;ok(rp.out==='OK'&&only(rp.changed,['iam.scope_decision']),'replay: no new version');
  const again=await nw(()=>enable('req',A,{...tp,expected_version:1},key('again')));o.again=again.out;ok(again.out.startsWith('23514:')&&empty(again.changed),'the consumed preview commits nothing again');
  o.once_index=(await admin`SELECT indexdef d FROM pg_indexes WHERE schemaname='pol' AND indexname='tracking_version_preview_once'`)[0]?.d;
  ok(/UNIQUE INDEX .*\(tenant_id, preview_id\)/.test(o.once_index??''),'one tracking version per preview (unique index)');
  // TR-05 through C/300 -> C/8: the fixture run (base REQUIRED = now the current mode) previews PARTIAL: advisory only, no effect
  const tf=target({mode:'UNTRACKED',effective_from:future(600_000)});
  const pf=await nw(async()=>{o.fixture_preview=(await prev('req',A,prevReq(RUNF,tf),key('pf'))).preview_id;});
  const [fp]=await admin`SELECT p.coverage_state, convert_from(e.object_bytes,'UTF8')::jsonb ev FROM sim.impact_preview p JOIN ops.evidence_artifact e ON e.id=p.preview_evidence_id WHERE p.id=${o.fixture_preview}`;
  ok(pf.out==='OK'&&fp.coverage_state==='PARTIAL'&&fp.ev.preview_eligible===false&&fp.ev.native_effects===0&&fp.ev.outcome.result.results.comparable===2,'the fixture preview is PARTIAL, not eligible, native_effects 0');
  const n0=await cnt();
  const pc=await nw(()=>enable('req',A,{...tf,expected_version:1},key('pc')));o.partial_commit=pc.out;
  ok(pc.out==='23514:tracking_preview_not_complete'&&empty(pc.changed)&&await cnt()===n0,'PARTIAL is advisory: the commit is refused, nothing written');
  o.count=await cnt();ok(o.count===1,'exactly one tracking version exists');
});

await test('HW6-05',async(o,ok)=>{   // concurrency and zero business mutations
  const req=runReq({scenario_key:'conc-'+H.run,model_input:input('UNTRACKED','REQUIRED',[{case_id:'K',dimension:'LOT',mandatory:false,complete_evidence:true}])});
  const before=await H.census();
  const rs=await Promise.all([runS('req',A,req,key('ca')).catch(e=>e.code),runS('op',A,req,key('cb')).catch(e=>e.code)]);
  const runs=new Set(rs.map(r=>r?.run_id));o.concurrent_runs=[...runs].length;o.replayed=rs.map(r=>r?.replayed);
  ok(runs.size===1&&!runs.has(undefined)&&rs.filter(r=>r.replayed===false).length===1,'two parallel same-input calls: one run, the other returns it');
  const after=await H.census();const d=H.delta(before,after);o.delta=d;
  ok(only(d,RUN_WRITES)&&d['sim.simulation_run']===1&&d['iam.scope_decision']===2,'no business table changed: only the sim chain, its receipt, audit and two authority decisions');
  // two parallel commits of one fresh COMPLETE preview: one version
  const v=await runS('req',A,runReq({scenario_key:'conc2-'+H.run,model_input:input('UNTRACKED','REQUIRED',[{case_id:'A',dimension:'LOT',mandatory:true,complete_evidence:true}])}),key('cr'));
  // [071] Use the 069 known SERIAL dimension for the race. TR-001-05 independently refuses SERIAL_CONC.
  const tq={scope_id:A.R,dimension:'SERIAL',mode:'REQUIRED',effective_from:future(300_000),policy_version_id:PV.id};
  o.mismatch_dim=await refusal(()=>prev('req',A,prevReq(v.run_id,tq),key('cp')));ok(o.mismatch_dim==='23514:impact_preview_run_target_mismatch','a run of LOT does not preview SERIAL');
  const v2=await runS('req',A,runReq({scenario_key:'conc3-'+H.run,model_input:JSON.stringify({dimension:'SERIAL',base:{dimension:'SERIAL',mode:'UNTRACKED'},trial:{dimension:'SERIAL',mode:'REQUIRED'},
    cases:[{case_id:'A',dimension:'SERIAL',mandatory:true,complete_evidence:true}]})}),key('cr2'));
  await prev('req',A,prevReq(v2.run_id,tq),key('cp2'));
  const n0=(await admin`SELECT count(*)::int n FROM pol.tracking_version WHERE tenant_id=${A.T}`)[0].n;
  const cs=await Promise.all([refusal(()=>enable('req',A,tq,key('x1'))),refusal(()=>enable('req',A,tq,key('x2')))]);o.commits=cs;
  const n1=(await admin`SELECT count(*)::int n FROM pol.tracking_version WHERE tenant_id=${A.T}`)[0].n;
  ok(n1===n0+1&&cs.filter(x=>x==='OK').length===1,'two parallel commits: exactly one version under the domain lock');
});

await test('HW6-06',async(o,ok)=>{
  const SIG=['api.run_scenario(text,uuid,jsonb,text)','api.create_impact_preview(text,uuid,jsonb,text)','api.enable_tracking(text,uuid,jsonb,text)'];
  o.props=(await admin`SELECT p.oid::regprocedure::text s, pg_get_userbyid(p.proowner) o, p.prosecdef d, has_function_privilege('public',p.oid,'EXECUTE') pub,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') a FROM pg_proc p WHERE p.oid = ANY (${SIG}::regprocedure[]) ORDER BY 1`);
  ok(o.props.length===3&&o.props.every(p=>p.o==='c10_definer'&&p.d&&!p.pub&&p.a),'three definer commands owned by c10_definer, not PUBLIC, app-writer EXECUTE');
  const fdef=async s=>(await admin`SELECT prosrc s FROM pg_proc WHERE oid=${s}::regprocedure`)[0].s;
  for(const [n,s,keyl] of [['run',SIG[0],"'sim.simulation_run.key:'"],['preview',SIG[1],"'sim.impact_preview.key:'"]]){
    const f=await fdef(s),at=x=>f.indexOf(x);o[n]=['live_synthetic_marker','_mint_scoped','resource_admission',keyl,'INSERT INTO ops.occurrence'].map(at);
    ok(o[n].every((x,i,a)=>x>0&&(i===0||a[i-1]<x)),`${n}: synthetic context < authority < admission < key lock < write`);}
  const et=await fdef(SIG[2]),at=x=>et.indexOf(x);o.enable=['tracking_preview_coverage_unknown','tracking_preview_not_complete','tracking_preview_stale','tracking_preview_consumed','INSERT INTO pol.tracking_version'].map(at);
  ok(o.enable.every((x,i,a)=>x>0&&(i===0||a[i-1]<x)),'C/8: UNKNOWN < COMPLETE only < current epoch < consumed once < write');
  o.k1=(await admin`SELECT action_key||':'||state||':'||handler_migration k FROM iam.grantable_action WHERE action_key IN ('RunScenario','CreateImpactPreview','EnableTracking') ORDER BY 1`).map(r=>r.k);
  ok(JSON.stringify(o.k1)===JSON.stringify(['CreateImpactPreview:SUPPORTED:070','EnableTracking:SUPPORTED:055','RunScenario:SUPPORTED:070']),'K-1 rows');
  o.k5=(await admin`SELECT action_key||':'||work_class k FROM sas.action_work_class WHERE action_key IN ('RunScenario','CreateImpactPreview','EnableTracking') ORDER BY 1`).map(r=>r.k);
  ok(JSON.stringify(o.k5)===JSON.stringify(['CreateImpactPreview:MANDATORY','EnableTracking:MANDATORY','RunScenario:MANDATORY']),'K-5 MANDATORY');
  o.privs=(await admin`SELECT t, has_table_privilege('c10_definer',t,'INSERT') i, has_table_privilege('c10_app_writer',t,'INSERT') a FROM unnest(ARRAY['sim.scenario','sim.assumption_set','sim.simulation_run','sim.impact_preview']) t`);
  ok(o.privs.every(g=>g.i&&!g.a),'definer-only INSERT on the four sim tables');
  o.sim_users=(await admin`SELECT p.oid::regprocedure::text s FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('api','pol','ops','rpt','iam','sas') AND p.prosrc ~ '\\msim\\.' ORDER BY 1`).map(r=>r.s);
  ok(o.sim_users.every(s=>['api.run_scenario(text,uuid,jsonb,text)','api.create_impact_preview(text,uuid,jsonb,text)','api.enable_tracking(text,uuid,jsonb,text)'].includes(s)||s.startsWith('api._resolve')||s.startsWith('pol.guard')),
    'only the three commands (and the 055 readers) name a sim object');
});
}catch(e){H.OUT.fatal={status:'FAIL',observed:{error:`${e.code}:${e.message}`,stack:String(e.stack).split('\n').slice(0,4)}};}
await finish('b03_hw6_postgres');
