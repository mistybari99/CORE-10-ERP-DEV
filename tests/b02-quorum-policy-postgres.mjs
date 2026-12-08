// M041 policy-derived quorum (migration 041; Owner Option 1, 2026-12-06): real PostgreSQL through an ACTUAL restricted LOGIN role.
// The reviewer count is an Owner-configured, versioned decision (approval.required_reviewer_count, whole number 1..20, no default). The database derives
// every new request's stage quorum from stored facts; a caller can only assert it. Covered, one fixture per branch and per switch:
//   parse      pol.quorum_of accepts exactly the JSON whole numbers 1..20
//   roles      application roles cannot execute the three pol.* quorum functions
//   genesis    the first registration/publication uses the proposal's own count (no policy in force yet)
//   effect     a monetary effect approval needs exactly the count of the EFFECTIVE settings for that action; stated mismatch refused, stated equal accepted
//   lowering   an ordinary-route change to a LOWER count still needs the count in force (GREATEST)
//   switch     after the lower count takes effect, NEW requests use it while an OPEN request keeps the count stored when it was opened
//   raising    an ordinary-route change to a HIGHER count needs the new count
//   legacy     settings without a count stay effective but open no new effect approval; a new count is approved under its own count
//   floors     requester independence and one vote per reviewer hold at every count (mandatory floors, not switches)
// SYNTHETIC principals/grants/evidence in a throwaway DB. Usage: node tests/b02-quorum-policy-postgres.mjs local <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {seedPlan,world,makeFlow,decideFor,seedGenesisRoute,DAY} from './lib-settings-flow.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const ACTION='fixture.quorum.order',LEGACY='fixture.quorum.legacy',SECOND='fixture.quorum.second',FORGED='fixture.quorum.forged';
const NAMES=['maker','req','sign','rev1','rev2','rev3','rev4','owner','publisher','adopter','buyer','outsider'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const writer=createPolicyLifecycleWriter(admin);
const run=uuid().slice(0,8),W='c10_q_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,sub=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const sha=s=>createHash('sha256').update(s).digest('hex');
// SQLSTATE plus the exact refusal text, so a different 23514 cannot pass for the quorum refusal.
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'ALLOWED';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const until=()=>new Date(Date.now()+DAY);
const required=async(requestId)=>(await admin`SELECT required_reviewer_count::int n FROM pol.approval_stage_assignment WHERE request_id=${requestId}`)[0].n;
const stageState=async(requestId)=>(await admin`SELECT s.state FROM pol.approval_stage_assignment s WHERE s.request_id=${requestId}`)[0].state;
const results={};

try {
// ================= parse: exactly JSON whole numbers 1..20 =================
const parse={};
for(const [k,v] of Object.entries({one:1,two:2,twenty:20,zero:0,twenty_one:21,negative:-1,fraction:2.5,one_point_zero_text:'1.0',string:'2',boolean:true,null:null,array:[2],absent:undefined})){
  const doc=v===undefined?{}:{required_reviewer_count:v};
  const raw=k==='one_point_zero_text'?'{"required_reviewer_count":1.0}':JSON.stringify(doc);
  parse[k]=(await admin`SELECT pol.quorum_of(${raw}::text::jsonb) q`)[0].q;
}
results.parse=parse;

// ================= roles: the quorum functions are definer-internal =================
const FNS=['pol.quorum_of(jsonb)','pol.policy_quorum(uuid,uuid)','pol.require_quorum(integer,integer)','pol.action_quorum_in_force(uuid,uuid,text)',
  'pol.rule_change_quorum(uuid,uuid,text,jsonb,uuid)','pol.settings_artifact_parameters(uuid,uuid)'];
const roles={};
for(const r of ['c10_app_writer','c10_app_reader','public'])
  roles[r]=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r==='public'?'public':r},f::regprocedure,'EXECUTE')`)[0].n;
roles.writer_calls_require=(await refusal(()=>w`SELECT pol.require_quorum(1,1)`)).split(':')[0];
// every helper is a plain (invoker) function owned by the migrator; none is SECURITY DEFINER
roles.definer_or_foreign_owned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure WHERE pg_get_userbyid(p.proowner)<>'postgres' OR p.prosecdef`)[0].n;
results.roles=roles;

// ================= world: one tenant, four independent reviewers =================
await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'q',['req','sign','rev1','rev2','rev3','rev4','owner','publisher','adopter','buyer','outsider']);
const decide=decideFor(admin,A,P);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('owner',a);
await A.grant('publisher',K.PUBLISH);await A.grant('adopter',K.ADOPT);await A.grant('sign','pol.genesis.intent');
for(const k of ['sign','rev1','rev2','rev3','rev4','req','buyer'])await A.grant(k,'ReviewAction');
await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');await A.grant('buyer',ACTION);await A.grant('buyer',LEGACY);
for(const k of [ACTION,SECOND,FORGED])await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:k,subjectKind:'MONETARY'});
const params=(o={})=>({action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,...o});
const vote=(who,id,decision='APPROVE')=>rt.life.castReview({authorization:tok(who),tenantId:A.T,requestId:id,decision,reason:'synthetic review'});
const approveBy=async(id,who)=>{let last;for(const k of who)last=await vote(k,id);return last;};
let n=0;
// One proposal through the WHOLE restricted lifecycle; `expect` is the stage quorum the database must derive for its two lifecycle requests.
async function lifecycle(p,expect,reviewers){
  const v=await service.propose(tok('owner'),A.T,A.R,p.action_key,false,p);
  const ev=await seedEvidence(A.T,A.R,A.vf,{key:'q-'+(++n)+'-'+uuid().slice(0,4),body:settingsArtifactBytes(v.parameters).toString('utf8')});
  assert.equal(ev.hash,v.artifactHash);
  const base={tenantId:A.T,scopeId:A.R,actionKey:p.action_key,settingsVersionId:v.id};
  return {v,ev,base,async run({genesis=false,stated={other:expect===1?2:expect-1}}={}){
    if(genesis)await seedGenesisRoute({admin,A,P,decide,ev});
    const out={};
    for(const [k,q] of Object.entries(stated))out['register_stated_'+k]=await refusal(()=>rt.life.requestDefinitionRegistration({...base,quorum:q,authorization:tok('req'),reviewUntil:until()}));
    const reg=await rt.life.requestDefinitionRegistration({...base,authorization:tok('req'),reviewUntil:until()});
    out.register_required=await required(reg.requestId);
    out.register_route_policy=(await admin`SELECT policy_version_id FROM pol.approval_stage_assignment WHERE request_id=${reg.requestId}`)[0].policy_version_id;
    await approveBy(reg.requestId,reviewers.slice(0,expect-1));
    out.register_short_of_quorum=expect>1?(await stageState(reg.requestId)):'n/a';
    const last=await vote(reviewers[expect-1],reg.requestId);
    out.register_at_quorum=last.stageState;
    const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:A.T,scopeId:A.R,approvalId:last.decisionId,versionKey:'q'+n,schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+9000)/1000)*1000);
    const pubBase={...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:until()};
    out.publish_stated_other=await refusal(()=>rt.life.requestPolicyPublication({...pubBase,quorum:expect+1,authorization:tok('req')}));
    const prq=await rt.life.requestPolicyPublication({...pubBase,quorum:expect,authorization:tok('req')});
    out.publish_stated_equal='OK';
    out.publish_required=await required(prq.requestId);
    const pv=await approveBy(prq.requestId,reviewers.slice(0,expect));
    const pub=await rt.life.publishSettings({tenantId:A.T,scopeId:A.R,actionKey:p.action_key,settingsVersionId:v.id,approvalId:pv.decisionId,ruleDefinitionId:def.definitionId,
      proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1',authorization:tok('publisher')});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:p.action_key,publicationId:pub.publicationId});
    assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,p.action_key)).settingsVersionId,v.id);
    return {...out,policyVersionId:pub.policyVersionId};
  }};
}
const effect=(digest,o={})=>rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,amount:'5000',currency:'XTS',effectDigest:digest,reviewUntil:until(),...o});

// ================= genesis: count 3, no policy in force -> the proposal's own count =================
const g=await lifecycle(params({required_reviewer_count:3}),3,['rev1','rev2','rev3']);
results.genesis=await g.run({genesis:true});delete results.genesis.policyVersionId;delete results.genesis.register_route_policy;

// ================= effect: the effective count (3) is derived; a stated count is only checked =================
const eff={};
eff.stated_lower=await refusal(()=>effect(sha('e-low'),{quorum:2}));
eff.stated_higher=await refusal(()=>effect(sha('e-high'),{quorum:4}));
const e3=await effect(sha('e-eq'),{quorum:3});eff.stated_equal_required=await required(e3.requestId);
const e1=await effect(sha('e-1'));eff.derived_required=await required(e1.requestId);
eff.requester_votes=await refusal(()=>vote('buyer',e1.requestId));
await approveBy(e1.requestId,['rev1','rev2']);eff.two_of_three=await stageState(e1.requestId);
eff.same_reviewer_twice=(await refusal(()=>vote('rev2',e1.requestId))).split(':')[0];
eff.three_of_three=(await vote('rev3',e1.requestId)).requestState;
await sleep(200);
// M056 (MC04 Q-E2): the approved request (derived quorum 3/3) is only a basis; the caller-basis stub is HELD before any write (was PERMITTED_WITH_APPROVAL)
const enfBefore=(await admin`SELECT count(*)::int n FROM pol.effect_enforcement`)[0].n;
eff.enforced=await refusal(()=>w.begin(q=>q`SELECT * FROM api.enforce_effect(${sub('buyer')},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,'5000','XTS',false,${sha('e-1')},${e1.requestId}::uuid)`));
assert.equal((await admin`SELECT count(*)::int n FROM pol.effect_enforcement`)[0].n,enfBefore,'a HELD enforcement leaves no enforcement row');
results.effect=eff;

// ================= another action (setup for `lowering`): SECOND, count 1, is published AFTER ACTION (count 3) =================
// Its policy becomes the newest in the scope and governs the review route; `lowering` then proves another action never lowers ACTION's quorum.
// SECOND itself needs 3: the route policy's count (ACTION's) can only raise a rule change, never lower one.
const second=await lifecycle(params({action_key:SECOND,required_reviewer_count:1}),3,['rev1','rev2','rev3']);
const sec=await second.run();
results.second_action={register_required:sec.register_required,publish_required:sec.publish_required};

// ================= lowering 3 -> 1: the change itself is approved by the count IN FORCE (3) =================
const open=await effect(sha('e-open'));               // an open obligation opened under count 3, left open across the switch
await vote('rev1',open.requestId);
const lower=await lifecycle(params({required_reviewer_count:1,threshold_amount:'1100'}),3,['rev1','rev2','rev3']);
const lowered=await lower.run({stated:{proposal_count:1,two:2}});
results.lowering={route_governed_by_second_action:lowered.register_route_policy===sec.policyVersionId,publish_stated_other:lowered.publish_stated_other,register_required:lowered.register_required,publish_required:lowered.publish_required,register_stated_proposal_count:lowered.register_stated_proposal_count,
  register_stated_two:lowered.register_stated_two,register_short_of_quorum:lowered.register_short_of_quorum};

// ================= switch: new requests use 1, the open request keeps its stored 3 =================
const sw={};
const fresh=await effect(sha('e-new'));sw.new_required=await required(fresh.requestId);
sw.new_one_vote=(await vote('rev2',fresh.requestId)).requestState;
sw.open_required=await required(open.requestId);
await vote('rev2',open.requestId);sw.open_two_votes=await stageState(open.requestId);
sw.open_third_vote=await refusal(async()=>(await vote('rev3',open.requestId)).requestState);
sw.requester_votes_at_one=await refusal(async()=>{const r=await effect(sha('e-self'));return vote('buyer',r.requestId);});
results.switch=sw;

// ================= raising 1 -> 4: the change needs the NEW count =================
const raise=await lifecycle(params({required_reviewer_count:4,threshold_amount:'1200'}),4,['rev1','rev2','rev3','rev4']);
const stated_in_force=await refusal(()=>rt.life.requestDefinitionRegistration({...raise.base,quorum:1,authorization:tok('req'),reviewUntil:until()}));
const rreg=await rt.life.requestDefinitionRegistration({...raise.base,authorization:tok('req'),reviewUntil:until()});
const without=await service.propose(tok('owner'),A.T,A.R,ACTION,false,(({required_reviewer_count,...r})=>r)(params({threshold_amount:'1250'})));
await seedEvidence(A.T,A.R,A.vf,{key:'q-nocount-'+uuid().slice(0,4),body:settingsArtifactBytes(without.parameters).toString('utf8')});   // reviewed artifact held: only the count is missing
results.raising={register_required:await required(rreg.requestId),stated_in_force,
  proposal_without_count:await refusal(()=>rt.life.requestDefinitionRegistration({...raise.base,settingsVersionId:without.id,authorization:tok('req'),reviewUntil:until()}))};

// ================= artifact binding: a writer that stores a lower count beside the reviewed artifact is refused at publication =================
// The forging store keeps the reviewed artifact hash and chain (count 5) but stores parameters with count 1, and shows the service its own honest
// copy on read-back, as a compromised application writer could. The database does not recompute the application's chain.
const shown=new Map();
const forgingStore={transaction:(work,access)=>rt.store.transaction(tx=>work({...tx,
  async append(v,a){shown.set(v.id,v);return tx.append({...v,parameters:{...v.parameters,required_reviewer_count:1}},a);},
  async versions(t,sc,k){return (await tx.versions(t,sc,k)).map(r=>shown.get(r.id)??r);}}),access)};
const forging=createApprovalSettingsService(forgingStore,rt.authority);
const honest=params({action_key:FORGED,required_reviewer_count:5});
const fv=await forging.propose(tok('owner'),A.T,A.R,FORGED,false,honest);
const fev=await seedEvidence(A.T,A.R,A.vf,{key:'q-forged-'+uuid().slice(0,4),body:settingsArtifactBytes(honest).toString('utf8')});
const art={};
art.stored_count=(await admin`SELECT (parameters->>'required_reviewer_count')::int n FROM pol.approval_settings_version WHERE id=${fv.id}`)[0].n;
art.artifact_matches_hash=fev.hash===(await admin`SELECT artifact_hash FROM pol.approval_settings_version WHERE id=${fv.id}`)[0].artifact_hash;
art.registration_request=await refusal(()=>rt.life.requestDefinitionRegistration({tenantId:A.T,scopeId:A.R,actionKey:FORGED,settingsVersionId:fv.id,authorization:tok('req'),reviewUntil:until()}));
art.requests_opened=(await admin`SELECT count(*)::int n FROM pol.action_request r WHERE r.tenant_id=${A.T} AND r.payload->>'definition_hash'=${fev.hash}`)[0].n;
// an honest proposal whose reviewed artifact is not yet held as evidence opens no review either
const nev=await service.propose(tok('owner'),A.T,A.R,SECOND,false,params({action_key:SECOND,required_reviewer_count:2,threshold_amount:'1600'}));
art.no_evidence_artifact=await refusal(()=>rt.life.requestDefinitionRegistration({tenantId:A.T,scopeId:A.R,actionKey:SECOND,settingsVersionId:nev.id,authorization:tok('req'),reviewUntil:until()}));
results.artifact_binding=art;

// ================= legacy: settings without a count (pre-041 shape) =================
// A second tenant whose effective settings were published before migration 041 (no count). The privileged fixture writer reproduces the pre-041
// lifecycle exactly; the parameters themselves are whatever the earlier contract accepted.
const L=await world(admin,P,PLAN,'l',['req','sign','rev1','rev2','rev3','owner','publisher','adopter','buyer']);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await L.grant('owner',a);
await L.grant('publisher',K.PUBLISH);await L.grant('adopter',K.ADOPT);await L.grant('sign','pol.genesis.intent');
for(const k of ['sign','rev1','rev2','rev3','req','buyer'])await L.grant(k,'ReviewAction');
await L.grant('req','RegisterRuleDefinition');await L.grant('req','PublishPolicy');await L.grant('buyer',LEGACY);
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:L.T,scopeId:L.R,actionKey:LEGACY,subjectKind:'MONETARY'});
const legacyParams=(o={})=>({...params({action_key:LEGACY}),...o});
const lflow=makeFlow({admin,writer,rt,service,tok,P,A:L,ACTION:LEGACY,seedEvidence,K,params:legacyParams});
const lv=await lflow.propose_review_publish_adopt(legacyParams());
assert.equal((await rt.life.effective(tok('owner'),L.T,L.R,LEGACY)).settingsVersionId,lv.v.id);
const leg={};
leg.effective_still=(await rt.life.effective(tok('owner'),L.T,L.R,LEGACY)).settingsVersionId===lv.v.id;
leg.effect_unstated=await refusal(()=>rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:L.T,scopeId:L.R,actionKey:LEGACY,amount:'5000',currency:'XTS',effectDigest:sha('l-1'),reviewUntil:until()}));
leg.effect_stated=await refusal(()=>rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:L.T,scopeId:L.R,actionKey:LEGACY,amount:'5000',currency:'XTS',effectDigest:sha('l-2'),reviewUntil:until(),quorum:2}));
const lreg=async p=>{const v=await service.propose(tok('owner'),L.T,L.R,LEGACY,false,p);
  await seedEvidence(L.T,L.R,L.vf,{key:'l-'+uuid().slice(0,6),body:settingsArtifactBytes(v.parameters).toString('utf8')});
  return refusal(async()=>{const r=await rt.life.requestDefinitionRegistration({tenantId:L.T,scopeId:L.R,actionKey:LEGACY,settingsVersionId:v.id,authorization:tok('req'),reviewUntil:until()});return 'required:'+(await required(r.requestId));});};
leg.change_without_count=await lreg(legacyParams({threshold_amount:'1300'}));
leg.change_with_count=await lreg(legacyParams({threshold_amount:'1400',required_reviewer_count:2}));
results.legacy=leg;

// ================= the SECURITY DEFINER census is unchanged (the quorum functions are plain, definer-internal helpers) =================
results.no_security_definer_added=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE p.prosecdef AND s.nspname<>'api'`)[0].n;

// ---- exact expectations (the gate re-pins these) ----
const Q=(m)=>'23514:review_quorum_'+m;
assert.deepEqual(results.parse,{one:1,two:2,twenty:20,zero:null,twenty_one:null,negative:null,fraction:null,one_point_zero_text:null,string:null,boolean:null,null:null,array:null,absent:null});
assert.deepEqual(results.roles,{c10_app_writer:0,c10_app_reader:0,public:0,writer_calls_require:'42501',definer_or_foreign_owned:0});
assert.deepEqual(results.genesis,{register_stated_other:Q('mismatch'),register_required:3,register_short_of_quorum:'PENDING',register_at_quorum:'APPROVED',publish_stated_other:Q('mismatch'),publish_stated_equal:'OK',publish_required:3});
assert.deepEqual(results.second_action,{register_required:3,publish_required:3});
assert.deepEqual(results.effect,{stated_lower:Q('mismatch'),stated_higher:Q('mismatch'),stated_equal_required:3,derived_required:3,requester_votes:'23514:the requester cannot review their own request',two_of_three:'PENDING',same_reviewer_twice:'23505',three_of_three:'APPROVED',enforced:'55000:HELD: effect_basis_not_native'});
assert.deepEqual(results.lowering,{route_governed_by_second_action:true,publish_stated_other:Q('mismatch'),register_required:3,publish_required:3,register_stated_proposal_count:Q('mismatch'),register_stated_two:Q('mismatch'),register_short_of_quorum:'PENDING'});
assert.deepEqual(results.switch,{new_required:1,new_one_vote:'APPROVED',open_required:3,open_two_votes:'PENDING',open_third_vote:'APPROVED',requester_votes_at_one:'23514:the requester cannot review their own request'});
assert.deepEqual(results.raising,{register_required:4,stated_in_force:Q('mismatch'),proposal_without_count:Q('not_configured')});
assert.deepEqual(results.artifact_binding,{stored_count:1,artifact_matches_hash:true,registration_request:'23514:review_artifact_mismatch',requests_opened:0,no_evidence_artifact:'23514:review_artifact_mismatch'});
assert.deepEqual(results.legacy,{effective_still:true,effect_unstated:Q('not_configured'),effect_stated:Q('not_configured'),change_without_count:Q('not_configured'),change_with_count:'required:2'});
assert.equal(results.no_security_definer_added,3);
console.log(JSON.stringify(results));
} finally {
  await w.end();
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();
}
