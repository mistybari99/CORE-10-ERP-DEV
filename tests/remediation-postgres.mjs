// Real PostgreSQL verification of CR-B02-MC-CP07-B1B3-REMEDIATION-01 (migration 036) through an ACTUAL restricted LOGIN role.
//   B1  authority isolation: READ COMMITTED required on live authority/enforcement paths (C1E03 under REPEATABLE READ / SERIALIZABLE), fresh authority after the barrier,
//       historical (restore-style) verification unaffected.
//   B2  withdrawal protection: a published version can never be withdrawn (service AND database), publication/withdrawal race is totally ordered, unpublished withdrawal still works.
//   B3  restricted approval workflow: request -> stage -> independent votes (quorum) -> definition registration -> publication request -> votes -> publication -> adoption -> effect
//       approval, every step by a restricted-role call for a VERIFIED subject; no administrator-created approval record. The Owner genesis route (ceremony) is the only seeded precondition.
// SYNTHETIC principals/grants/evidence in a throwaway DB. Usage: node tests/remediation-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {createPostgresSettingsStore,SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';
import {code,seedPlan,world,makeFlow,decideFor,seedGenesisRoute,DAY} from './lib-settings-flow.mjs';

const [socketDir,database]=process.argv.slice(2);
const admin=postgres({host:socketDir,user:'postgres',database,max:6,onnotice:()=>{}});
const ACTION='fixture.remediation.order',results={isolation:{},withdrawal:{},workflow:{}};
const NAMES=['maker','req','sign','rev1','rev2','owner','publisher','adopter','buyer','reader','stale_rr','stale_ser','stale_rc','other','outsider','rev_other'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const {seedEvidence}=makeFixtures(admin,P.maker);
const writer=createPolicyLifecycleWriter(admin);
const run=uuid().slice(0,8),W='c10_rm_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:6,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,sub=k=>'synthetic-'+k;
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
const sha=s=>createHash('sha256').update(s).digest('hex');
const sqlstate=async f=>{try{await f();return 'ALLOWED';}catch(e){return e?.code??e?.message;}};

await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'a',['req','sign','rev1','rev2','owner','publisher','adopter','buyer','reader','stale_rr','stale_ser','stale_rc','outsider']);
const B=await world(admin,P,PLAN,'b',['other','rev_other']);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('owner',a);
await A.grant('publisher',K.PUBLISH);await A.grant('publisher',K.READ);await A.grant('adopter',K.ADOPT);await A.grant('reader',K.READ);
await A.grant('sign','pol.genesis.intent');for(const k of ['sign','rev1','rev2','req','buyer'])await A.grant(k,'ReviewAction');
await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');
for(const k of ['buyer','stale_rr','stale_ser','stale_rc'])await A.grant(k,ACTION);
await A.grant('rev1',ACTION);
await B.grant('other',ACTION);await B.grant('rev_other','ReviewAction');
const params=(o={})=>({action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2,...o});
const flow=makeFlow({admin,writer,rt,service,tok,P,A,ACTION,seedEvidence,K,params});
const decide=decideFor(admin,A,P);
const deny=async(who,action)=>{const vf=new Date(Date.now()-3*DAY);
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${vf},${vf},${A.m[who]},${action},${A.R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`;};

// ================= effective settings for ACTION (admin-side review is the pre-existing fixture flow; B3 below replaces it with restricted writers) =================
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});
const f1=await flow.propose_review_publish_adopt(params());
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f1.v.id);
const enf=(q,who,n)=>q`SELECT * FROM api.enforce_effect(${sub(who)},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,'10','XTS',false,${sha('effect-'+n)},NULL)`;
const enfCount=async()=>(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE tenant_id=${A.T}`)[0].n;

// ================= B1 =================
// control: READ COMMITTED (the default). M056 (MC04 Q-E2): a caller-supplied amount is not an effect basis, so api.enforce_effect is HELD 55000
// on entry, before isolation, authority or any write (was PERMITTED_BELOW_THRESHOLD before 056)
const before=await enfCount();
results.isolation.read_committed_control=await sqlstate(()=>w.begin(q=>enf(q,'buyer',1)));
assert.equal(results.isolation.read_committed_control,'55000');assert.equal(await enfCount(),before,'a HELD enforcement leaves no enforcement row');
// the reviewer's scenario: a REPEATABLE READ snapshot is taken, the administrator commits a DENY, the stale transaction tries to enforce -> refused
const stale=async(level,who,n)=>{const b=await enfCount();
  const r=await sqlstate(()=>w.begin(`isolation level ${level}`,async q=>{await q`SELECT 1`;await deny(who,ACTION);return enf(q,who,n);}));
  assert.equal(await enfCount(),b,'a refused stale enforcement leaves no enforcement row');return r;};
results.isolation.repeatable_read_stale=await stale('repeatable read','stale_rr',2);
results.isolation.serializable_stale=await stale('serializable','stale_ser',3);
// READ COMMITTED: the same interleaving is not stale. Before 056 the DENY committed mid-transaction was seen and refused (42501); since 056
// the stub refuses every caller first, so all three are 55000 (the C1E03 isolation proof stays in other_paths_repeatable_read.assert_enforced)
const rcFresh=await sqlstate(()=>w.begin(async q=>{await q`SELECT 1`;await deny('stale_rc',ACTION);return enf(q,'stale_rc',4);}));
results.isolation.read_committed_sees_commit=rcFresh;
assert.deepEqual([results.isolation.repeatable_read_stale,results.isolation.serializable_stale,rcFresh],['55000','55000','55000']);
// every other live authority path refuses a non-READ-COMMITTED transaction
const rr=f=>sqlstate(()=>w.begin('isolation level repeatable read',async q=>{await q`SELECT 1`;return f(q);}));
results.isolation.other_paths_repeatable_read={
  effective_settings:await rr(q=>q`SELECT * FROM api.effective_settings(${sub('owner')},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,clock_timestamp())`),
  settings_versions:await rr(q=>q`SELECT * FROM api.settings_versions(${sub('owner')},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,false)`),
  authorize:await rr(q=>q`SELECT * FROM api.authorize(${sub('owner')},${A.T}::uuid,${A.R}::uuid,'approval_settings.read')`),
  assert_enforced:await rr(q=>q`SELECT api.assert_enforced(${uuid()}::uuid,${A.T}::uuid,${ACTION}::text,${sha('x')}::text)`),
  workspaces:await rr(q=>q`SELECT * FROM api.workspaces(${sub('owner')})`),
  root_membership:await rr(q=>q`SELECT * FROM api.root_membership(${sub('owner')},${A.T}::uuid,${A.R}::uuid)`),
  cast_review:await rr(q=>q`SELECT * FROM api.cast_review(${sub('rev1')},${A.T}::uuid,${uuid()}::uuid,'APPROVE','x')`)};
assert.ok(Object.values(results.isolation.other_paths_repeatable_read).every(c=>c==='C1E03'),JSON.stringify(results.isolation.other_paths_repeatable_read));
// fresh snapshot AFTER the barrier: a revocation holding the exclusive barrier is waited for, and the (formerly STABLE) reader then sees it
const waiter=await (async()=>{let release;const gate=new Promise(r=>release=r);let entered;const inside=new Promise(r=>entered=r);
  const revoking=admin.begin(async tx=>{const vf=new Date(Date.now()-3*DAY);
    await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${uuid()},${A.T},1,${vf},${vf},${A.m.reader},${K.READ},${A.R},NULL,NULL,${new Date(Date.now()-50)},NULL,NULL,'DENY')`;entered();await gate;});
  await inside;let done=false;
  const read=sqlstate(()=>w`SELECT * FROM api.effective_settings(${sub('reader')},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,clock_timestamp())`).then(r=>{done=true;return r;});
  await sleep(700);assert.equal(done,false,'the read is waiting behind the revoking transaction (barrier)');
  release();await revoking;return read;})();
results.isolation.fresh_snapshot_after_barrier=waiter;assert.equal(waiter,'42501');
// historical verification (restore-style, a non-definer role) is NOT subject to the live requirement: it re-proves at the recorded instant, even under REPEATABLE READ
const [hist]=await admin`SELECT d.id,d.principal_id,d.scope_id,d.action_key,d.tenant_id,d.decided_at::text AS decided_at FROM iam.scope_decision d WHERE d.tenant_id=${A.T} AND d.action_key='approval_settings.propose' ORDER BY d.decided_at LIMIT 1`;
const histOk=await admin.begin('isolation level repeatable read',async tx=>{await tx`SELECT 1`;
  return (await tx`SELECT pol.settings_authority_ok(${hist.tenant_id}::uuid,${hist.scope_id}::uuid,${hist.principal_id}::uuid,${hist.id}::uuid,${hist.action_key}::text,${hist.decided_at}::timestamptz) AS ok`)[0].ok;});
assert.equal(histOk,true);results.isolation.historical_restore_preserved=true;

// ================= B2 =================
const h0=await rt.life.effective(tok('owner'),A.T,A.R,ACTION);assert.equal(h0.settingsVersionId,f1.v.id);
results.withdrawal.service_refuses_published=await sqlstate(()=>service.withdraw(tok('owner'),A.T,A.R,ACTION));
// bypass the service check on purpose: the DATABASE refuses (restricted api.settings_append, and the superuser store alike)
const noGuard=store=>({transaction:(work,acc)=>store.transaction(tx=>work({...tx,published:async()=>[]}),acc)});
const refusal=async f=>{try{await f();return 'ALLOWED';}catch(e){return e?.code==='23514'&&/published settings version cannot be withdrawn/.test(e.message)?'23514':(e?.code??e?.message)+': '+e?.message;}};
const raw=createApprovalSettingsService(noGuard(rt.store),rt.authority);
results.withdrawal.database_refuses_published_restricted=await refusal(()=>raw.withdraw(tok('owner'),A.T,A.R,ACTION));
const superAuth={async authorize(){const id=uuid(),at=new Date();
  await admin`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${A.T},1,${at},${at},${P.owner},${A.m.owner},${A.R},'approval_settings.withdraw',true,'SYNTHETIC',NULL,${at})`;
  return {actorId:P.owner,authorityDecisionId:id,observedAt:String(BigInt(at.getTime())*1000n)};}};
const rawAdmin=createApprovalSettingsService(noGuard(createPostgresSettingsStore(admin)),superAuth);
results.withdrawal.database_refuses_published_administrator=await refusal(()=>rawAdmin.withdraw('x',A.T,A.R,ACTION));
assert.deepEqual([results.withdrawal.service_refuses_published,results.withdrawal.database_refuses_published_restricted,results.withdrawal.database_refuses_published_administrator],['approval_settings_held','23514','23514']);
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f1.v.id,'the adopted settings are still effective');
assert.equal((await admin`SELECT count(*)::int n FROM pol.approval_settings_version WHERE tenant_id=${A.T} AND action_key=${ACTION} AND state='WITHDRAWN'`)[0].n,0);
results.withdrawal.adopted_still_effective=true;
// an UNPUBLISHED proposal is still withdrawable, and withdrawing it does not touch the adopted version
const vUn=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params({threshold_amount:'2000'}));
const wd=await service.withdraw(tok('owner'),A.T,A.R,ACTION);assert.equal(wd.supersedesId,vUn.id);
assert.equal((await rt.life.effective(tok('owner'),A.T,A.R,ACTION)).settingsVersionId,f1.v.id);
results.withdrawal.unpublished_withdrawal_preserved=true;
// publication vs withdrawal race: publish (restricted publisher) and withdraw (restricted owner) at the SAME time. Never both; at most one wins.
const flowOf=act=>{const f=makeFlow({admin,writer,rt,service,tok,P,A,ACTION:act,seedEvidence,K,params});f.ordinaryPolicy=flow.ordinaryPolicy;return f;};
const race={trials:0,published:0,withdrawn:0,neither:0,both:0};
for(let i=0;i<6;i++){
  const act=`fixture.remediation.race${i}`;
  await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:act,subjectKind:'MONETARY'});
  const pr=params({action_key:act});const fl=flowOf(act);
  const v=await service.propose(tok('owner'),A.T,A.R,act,false,pr);
  const rv=await fl.reviewForPublication(v,{leadMs:6000});
  const publish=()=>rt.life.publishSettings({authorization:tok('publisher'),tenantId:A.T,scopeId:A.R,actionKey:act,settingsVersionId:v.id,approvalId:rv.approvalId,ruleDefinitionId:rv.definitionId,proofId:rv.proofId,effectiveFrom:rv.effFrom,effectiveTo:null,schemaVersion:rv.schemaVersion});
  const withdraw=()=>raw.withdraw(tok('owner'),A.T,A.R,act);   // the service check is bypassed so the DATABASE decides the race
  const order=i%2?[publish,withdraw]:[withdraw,publish];
  const out=await Promise.allSettled(order.map(f=>f()));
  const pub=(await admin`SELECT count(*)::int n FROM pol.settings_publication WHERE tenant_id=${A.T} AND settings_version_id=${v.id}`)[0].n;
  const wdn=(await admin`SELECT count(*)::int n FROM pol.approval_settings_version WHERE tenant_id=${A.T} AND action_key=${act} AND state='WITHDRAWN'`)[0].n;
  race.trials++;if(pub&&wdn)race.both++;else if(pub)race.published++;else if(wdn)race.withdrawn++;else race.neither++;
  assert.ok(out.filter(o=>o.status==='fulfilled').length<=1,'at most one of publication and withdrawal succeeds');
}
assert.equal(race.both,0);results.withdrawal.race={trials:race.trials,both:race.both,total_order:true};

// ================= B3: the whole approval workflow through restricted writers, qualified signed-in-style subjects only =================
const C=await world(admin,P,PLAN,'c',['req','sign','rev1','rev2','owner','publisher','adopter','buyer','outsider']);
const decideC=decideFor(admin,C,P);
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await C.grant('owner',a);
await C.grant('publisher',K.PUBLISH);await C.grant('adopter',K.ADOPT);await C.grant('sign','pol.genesis.intent');
for(const k of ['sign','rev1','rev2','req','buyer'])await C.grant(k,'ReviewAction');
await C.grant('req','RegisterRuleDefinition');await C.grant('req','PublishPolicy');await C.grant('buyer',ACTION);
await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:C.T,scopeId:C.R,actionKey:ACTION,subjectKind:'MONETARY'});
const vC=await service.propose(tok('owner'),C.T,C.R,ACTION,false,params());
const evC=await seedEvidence(C.T,C.R,C.vf,{key:'wf-'+uuid().slice(0,6),body:settingsArtifactBytes(vC.parameters).toString('utf8')});assert.equal(evC.hash,vC.artifactHash);
const base={tenantId:C.T,scopeId:C.R,actionKey:ACTION,settingsVersionId:vC.id,quorum:2};
const until=()=>new Date(Date.now()+DAY);
const wf={};
// no genesis route yet and no effective policy: there is no review route, so no request can be opened
wf.no_route=await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,authorization:tok('req'),reviewUntil:until()}));
await seedGenesisRoute({admin,A:C,P,decide:decideC,ev:evC});               // the Owner ceremony precondition (Owner-signed in production)
wf.request_negatives={
  no_grant:await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,authorization:tok('outsider'),reviewUntil:until()})),
  forged:await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,authorization:'forged',reviewUntil:until()})),
  other_tenant_subject:await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,authorization:tok('other'),reviewUntil:until()})),
  stale_version:await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,settingsVersionId:uuid(),authorization:tok('req'),reviewUntil:until()})),
  past_deadline:await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,authorization:tok('req'),reviewUntil:new Date(Date.now()-1000)})),
  zero_quorum:await sqlstate(()=>rt.life.requestDefinitionRegistration({...base,quorum:0,authorization:tok('req'),reviewUntil:until()}))};
const reg=await rt.life.requestDefinitionRegistration({...base,authorization:tok('req'),reviewUntil:until()});
const [regReq]=await admin`SELECT requested_by,state,payload FROM pol.action_request WHERE id=${reg.requestId}`;
assert.equal(regReq.requested_by,P.req);assert.equal(regReq.state,'SUBMITTED');assert.equal(regReq.payload.definition_hash,evC.hash);
const vote=(who,id,decision='APPROVE',tenant=C.T)=>rt.life.castReview({authorization:tok(who),tenantId:tenant,requestId:id,decision,reason:'synthetic review'});
wf.vote_negatives={
  requester_cannot_review:await sqlstate(()=>vote('req',reg.requestId)),
  no_review_authority:await sqlstate(()=>vote('outsider',reg.requestId)),
  other_tenant_reviewer:await sqlstate(()=>vote('rev_other',reg.requestId)),
  other_tenant_id:await sqlstate(()=>vote('rev1',reg.requestId,'APPROVE',B.T)),
  forged:await sqlstate(()=>rt.life.castReview({authorization:'forged',tenantId:C.T,requestId:reg.requestId,decision:'APPROVE',reason:'x'})),
  bad_decision:await sqlstate(()=>vote('rev1',reg.requestId,'MAYBE')),
  genesis_intent_actor:await sqlstate(()=>vote('sign',reg.requestId))};
const v1=await vote('rev1',reg.requestId);assert.deepEqual([v1.stageState,v1.requestState],['PENDING','SUBMITTED']);
wf.vote_negatives.same_reviewer_twice=await sqlstate(()=>vote('rev1',reg.requestId));
wf.register_before_quorum=await sqlstate(()=>rt.life.registerDefinition({authorization:tok('req'),tenantId:C.T,scopeId:C.R,approvalId:v1.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:evC.artifact}));
const v2=await vote('rev2',reg.requestId);assert.deepEqual([v2.stageState,v2.requestState],['APPROVED','APPROVED']);
wf.after_approval_vote=await sqlstate(()=>vote('rev2',reg.requestId));
wf.register_negatives={
  reviewer_cannot_register:await sqlstate(()=>rt.life.registerDefinition({authorization:tok('rev1'),tenantId:C.T,scopeId:C.R,approvalId:v2.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:evC.artifact})),
  outsider:await sqlstate(()=>rt.life.registerDefinition({authorization:tok('outsider'),tenantId:C.T,scopeId:C.R,approvalId:v2.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:evC.artifact})),
  unknown_approval:await sqlstate(()=>rt.life.registerDefinition({authorization:tok('req'),tenantId:C.T,scopeId:C.R,approvalId:uuid(),versionKey:'v1',schemaVersion:'fixture.v1',artifactId:evC.artifact}))};
const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:C.T,scopeId:C.R,approvalId:v2.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:evC.artifact});
wf.register_twice=await sqlstate(()=>rt.life.registerDefinition({authorization:tok('req'),tenantId:C.T,scopeId:C.R,approvalId:v2.decisionId,versionKey:'v2',schemaVersion:'fixture.v1',artifactId:evC.artifact}));
// publication request: start AND expiry are part of what the reviewers approve
const effFrom=new Date(Math.ceil((Date.now()+9000)/1000)*1000),effTo=new Date(effFrom.getTime()+DAY);
const pubBase={...base,proofId:evC.receipt,effectiveFrom:effFrom,effectiveTo:effTo,reviewUntil:until()};
wf.publication_request_negatives={
  no_grant:await sqlstate(()=>rt.life.requestPolicyPublication({...pubBase,authorization:tok('publisher')})),
  past_start:await sqlstate(()=>rt.life.requestPolicyPublication({...pubBase,effectiveFrom:new Date(Date.now()-5000),authorization:tok('req')})),
  end_before_start:await sqlstate(()=>rt.life.requestPolicyPublication({...pubBase,effectiveTo:new Date(effFrom.getTime()-1000),authorization:tok('req')})),
  foreign_proof:await sqlstate(()=>rt.life.requestPolicyPublication({...pubBase,proofId:uuid(),authorization:tok('req')}))};
const prq=await rt.life.requestPolicyPublication({...pubBase,authorization:tok('req')});
const [prqRow]=await admin`SELECT payload FROM pol.action_request WHERE id=${prq.requestId}`;
assert.equal(prqRow.payload.rule_definition_id,def.definitionId);assert.ok(prqRow.payload.effective_to);
await vote('rev1',prq.requestId);const p2=await vote('rev2',prq.requestId);assert.equal(p2.requestState,'APPROVED');
const pubArgs={tenantId:C.T,scopeId:C.R,actionKey:ACTION,settingsVersionId:vC.id,approvalId:p2.decisionId,ruleDefinitionId:def.definitionId,proofId:evC.receipt,effectiveFrom:effFrom,effectiveTo:effTo,schemaVersion:'fixture.v1'};
wf.publish_negatives={
  expiry_not_reviewed:await sqlstate(()=>rt.life.publishSettings({...pubArgs,effectiveTo:null,authorization:tok('publisher')})),
  expiry_extended:await sqlstate(()=>rt.life.publishSettings({...pubArgs,effectiveTo:new Date(effTo.getTime()+3600_000),authorization:tok('publisher')})),
  start_changed:await sqlstate(()=>rt.life.publishSettings({...pubArgs,effectiveFrom:new Date(effFrom.getTime()+1000),authorization:tok('publisher')})),
  registration_approval:await sqlstate(()=>rt.life.publishSettings({...pubArgs,approvalId:v2.decisionId,authorization:tok('publisher')}))};
const pub=await rt.life.publishSettings({...pubArgs,authorization:tok('publisher')});
await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));   // a policy is adopted only once its reviewed start has passed
const ad=await rt.life.adopt({authorization:tok('adopter'),tenantId:C.T,scopeId:C.R,actionKey:ACTION,publicationId:pub.publicationId});
const effC=await rt.life.effective(tok('owner'),C.T,C.R,ACTION);assert.equal(effC.settingsVersionId,vC.id);assert.equal(effC.effectiveTo.getTime(),effTo.getTime());
// no row of the workflow was written by an administrator: every approval-chain row names a restricted-API actor with an api-minted decision
const [adminRows]=await admin`SELECT count(*)::int n FROM pol.review_decision d JOIN iam.scope_decision s ON s.tenant_id=d.tenant_id AND s.id=d.review_authority_decision_id WHERE d.tenant_id=${C.T} AND s.reason_code<>'NATIVE_PRODUCER'`;
assert.equal(adminRows.n,0);
wf.chain={definition_registered:true,publication_requested:true,published:true,adopted:Boolean(ad.adoptionId),effective:true,expiry_bound:true,admin_created_approvals:0};
// monetary effect approval through the same restricted writers (then enforcement accepts it)
const effDigest=sha('effect-approval-1');
wf.effect_request_negatives={
  no_action_grant:await sqlstate(()=>rt.life.requestEffectApproval({authorization:tok('outsider'),tenantId:C.T,scopeId:C.R,actionKey:ACTION,amount:'5000',currency:'XTS',effectDigest:effDigest,reviewUntil:until(),quorum:2})),
  bad_amount:await sqlstate(()=>rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:C.T,scopeId:C.R,actionKey:ACTION,amount:'1e9',currency:'XTS',effectDigest:effDigest,reviewUntil:until(),quorum:2})),
  rule_action:await sqlstate(()=>rt.life.requestEffectApproval({authorization:tok('req'),tenantId:C.T,scopeId:C.R,actionKey:'PublishPolicy',amount:'1',currency:'XTS',effectDigest:effDigest,reviewUntil:until(),quorum:2}))};
const er=await rt.life.requestEffectApproval({authorization:tok('buyer'),tenantId:C.T,scopeId:C.R,actionKey:ACTION,amount:'5000',currency:'XTS',effectDigest:effDigest,reviewUntil:until(),quorum:2});
wf.effect_vote_negatives={requester_cannot_review:await sqlstate(()=>vote('buyer',er.requestId)),no_review_authority:await sqlstate(()=>vote('outsider',er.requestId))};
// the same independence guard now protects monetary approvals at the database for EVERY writer (an administrator cannot slip the requester's own vote in either)
const adminSelfVote=await sqlstate(async()=>writer.review({tenantId:C.T,requestId:er.requestId,stageId:er.stageId,reviewerId:P.buyer,decision:'APPROVE',reason:'self',authorityDecisionId:await decideC('buyer','ReviewAction'),
  policyVersionId:pub.policyVersionId,routePolicyDigest:(await import('../src/policy-lifecycle-postgres.ts')).ORDINARY_ROUTE_DIGEST,version:9}));
wf.effect_vote_negatives.administrator_self_vote=adminSelfVote;
await vote('rev1',er.requestId);const e2=await vote('rev2',er.requestId);assert.equal(e2.requestState,'APPROVED');
await sleep(200);
// M056 (MC04 Q-E2): an approved request is only a basis; it cannot manufacture an effect through the caller-basis stub (was PERMITTED_WITH_APPROVAL)
const enfC=async()=>(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE tenant_id=${C.T}`)[0].n,enfBefore=await enfC();
wf.effect_approval_enforced=await w.begin(q=>q`SELECT * FROM api.enforce_effect(${sub('buyer')},${C.T}::uuid,${C.R}::uuid,${ACTION}::text,'5000','XTS',false,${effDigest},${er.requestId}::uuid)`)
  .then(()=>'ALLOWED',e=>`${e.code}:${e.message}`);
assert.equal(wf.effect_approval_enforced,'55000:HELD: effect_basis_not_native');assert.equal(await enfC(),enfBefore,'a HELD enforcement leaves no enforcement row');
results.workflow=wf;
const flat=JSON.stringify(wf);
assert.equal(wf.no_route,'23514',flat);
console.log(JSON.stringify({remediation:'pass',...results}));
await Promise.all([w.end(),admin.end()]);
