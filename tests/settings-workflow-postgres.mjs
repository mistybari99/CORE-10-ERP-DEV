// Real PostgreSQL end-to-end verification of CR-B02-MC-CP06-CLOSURE-01 item 1 (migration 032 + settings lifecycle):
//   Owner settings proposal -> independent review (genesis, then ordinary route) -> policy publication bound to the exact proposal ->
//   qualified adoption + business assignment by a distinct authority -> effective settings -> actual enforcement -> history/audit.
// SYNTHETIC principals/grants/evidence in a throwaway DB; every 022..032 trigger and constraint is live. The authorization token is a
// fixture stand-in for the verified subject only (the browser E2E uses real GoTrue sign-in). Nothing here is real authority.
// Usage: node tests/settings-workflow-postgres.mjs <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter,ORDINARY_ROUTE_DIGEST} from '../src/policy-lifecycle-postgres.ts';
import {createApprovalSettingsService,settingsArtifactBytes,settingsArtifactHash,verifySettingsChain} from '../src/approval-settings.ts';
import {createPostgresSettingsAuthority,createPostgresSettingsStore,SETTINGS_ACTION_KEYS} from '../src/approval-settings-postgres.ts';
import {createSettingsLifecycle,settingsPolicyKind,assignmentDigest} from '../src/settings-lifecycle-postgres.ts';
import {createApprovalEnforcer} from '../src/approval-enforcement-postgres.ts';
import {produceAuthorityDecision} from '../src/genesis-coordinator-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:8,onnotice:()=>{}});
const hex=c=>c.repeat(64),DAY=86_400_000;
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const ACTION='fixture.purchase.order';
const P={maker:uuid(),req:uuid(),sign:uuid(),rev1:uuid(),rev2:uuid(),revoker:uuid(),owner:uuid(),publisher:uuid(),adopter:uuid(),nogrant:uuid(),otherOwner:uuid()};
const PLAN=uuid();
const {seedEvidence}=makeFixtures(sql,P.maker);
const writer=createPolicyLifecycleWriter(sql);
const results={};

// The token is `sub:<subject>`: a stand-in for the verified subject only. Authority is still the real native grant chain.
const verifySubject=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k;
const authority=createPostgresSettingsAuthority(sql,verifySubject);
const service=createApprovalSettingsService(createPostgresSettingsStore(sql),authority);
const lifecycle=createSettingsLifecycle(sql,authority,writer);
const enforcer=createApprovalEnforcer(sql,lifecycle);

await sql.begin(async tx=>{
  for(const [k,p] of Object.entries(P))await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-'+k},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});
async function world(tag,members){
  const T=uuid(),R=uuid(),vf=new Date(Date.now()-3*DAY),m={},grants={};
  await sql.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      VALUES (${T},1,${vf},${vf},${'Synthetic '+tag},${PLAN},'RESERVED',${'setup-'+tag},${P.maker},${hex(tag==='a'?'1':'2')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
    await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${T}`;
    for(const k of members){m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${P[k]},${R},${vf},NULL,'ACTIVE')`;}
  });
  const grant=async(k,action,{effect='ALLOW',from=vf}={})=>{const id=uuid();
    await sql`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${id},${T},1,${vf},${vf},${m[k]},${action},${R},NULL,NULL,${from},NULL,NULL,${effect})`;return id;};
  return {T,R,vf,m,grant};
}
const decide=(w,principal,membership,action)=>sql.begin(async tx=>{const id=uuid();
  await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${w.T},1,now(),now(),${principal},${membership},${w.R},${action},true,'SYNTHETIC',NULL,${new Date(Date.now()-3600_000)})`;return id;});

// ================= tenant A =================
const A=await world('a',['req','sign','rev1','rev2','revoker','owner','publisher','adopter','nogrant']);
const K=SETTINGS_ACTION_KEYS;
await A.grant('sign','pol.genesis.intent');await A.grant('revoker','pol.genesis.revoke');
for(const k of ['sign','rev1','rev2','req'])await A.grant(k,'ReviewAction');
await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');
for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION,K.ADOPT])await A.grant('owner',a); // owner also holds ADOPT so the DB independence rule (not a missing grant) is what refuses
for(const a of [K.PUBLISH,K.ADOPT])await A.grant('publisher',a);
await A.grant('adopter',K.ADOPT);
const params=(o={})=>({action_key:ACTION,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,qualification_age_minutes:5,...o});
const scopes=[{kind:'TENANT',id:A.R}];
const evaluate=(o={})=>enforcer.evaluate({tenantId:A.T,scopes,actionKey:ACTION,mandatoryReview:false,amount:'500',currency:'XTS',...o});

// ---- 0. fail-closed before anything exists ----
assert.equal(await lifecycle.effective(A.T,A.R,ACTION),null);
assert.deepEqual(await evaluate(),{decision:'HELD',reason:'SOURCE_MISSING'},'unconfigured: held');
results.unconfigured={held:true};

// ---- 1. action subject registry: settings only for an action registered MONETARY by an authorized principal ----
results.register_negatives={
  proposal_before_registration:await service.propose(tok('owner'),A.T,A.R,ACTION,false,params()).then(()=>'accepted',e=>e?.code??e.message),
  register_without_grant:await lifecycle.registerActionSubject({authorization:tok('nogrant'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'}).then(()=>'accepted',e=>e.message),
  forged_token:await lifecycle.registerActionSubject({authorization:'forged',tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'}).then(()=>'accepted',e=>e?.code??e.message),
  empire_classification_monetary:await lifecycle.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:'initial_owned_empire_classification',subjectKind:'MONETARY'}).then(()=>'accepted',e=>e?.code??e.message),
};
for(const [k,v] of Object.entries(results.register_negatives))assert.notEqual(v,'accepted',k);
await lifecycle.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});
assert.equal(await code(lifecycle.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'NONMONETARY'})),'23505','a registered subject kind is never rewritten');

// ---- 2. Owner proposal v1: saved is NOT effective ----
const v1=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params());
assert.equal(v1.versionNo,1);assert.equal(v1.baseId??v1.basePolicyVersionId??null,null);assert.equal(v1.artifactHash,settingsArtifactHash(v1.parameters));
assert.equal(await service.status(A.T,A.R,ACTION,async v=>!!(await lifecycle.effective(A.T,A.R,ACTION))),'PROPOSED');
assert.deepEqual(await evaluate(),{decision:'HELD',reason:'SOURCE_MISSING'});
results.proposal_saved_not_effective=true;

// ---- 3. independent review through the genesis route, bound to this exact proposal ----
const body=settingsArtifactBytes(v1.parameters).toString('utf8');
const ev=await seedEvidence(A.T,A.R,A.vf,{key:'settings-v1',body});
assert.equal(ev.hash,v1.artifactHash,'the reviewed artifact IS the proposal artifact');
const dSign=await decide(A,P.sign,A.m.sign,'pol.genesis.intent');
const dRev1=await decide(A,P.rev1,A.m.rev1,'ReviewAction'),dRev2=await decide(A,P.rev2,A.m.rev2,'ReviewAction');
const route={id:uuid(),tenant_id:A.T,scope_id:A.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',definition_hash:ev.hash,intent_digest:hex('d'),
  intent_actor_id:P.sign,authority_decision_id:dSign,verification_receipt_id:ev.receipt,created_at:new Date(Date.now()-3600_000),expires_at:new Date(Date.now()+DAY)};
await sql`INSERT INTO pol.genesis_route ${sql(route)}`;
const asRoute={id:route.id,routeVersion:route.route_version,intentDigest:route.intent_digest};
const validUntil=()=>new Date(Date.now()+DAY);
const vote=(req,stage,by,dec,version)=>writer.review({tenantId:A.T,requestId:req,stageId:stage,reviewerId:by,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dec,genesisRouteId:route.id,routePolicyDigest:route.intent_digest,version});
const reg=await writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:ev.hash,genesisRoute:asRoute,validUntil:validUntil()});
const regStage=await writer.addStage({tenantId:A.T,requestId:reg.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id});
const r1=await vote(reg.requestId,regStage,P.rev1,dRev1,1);const r2=await vote(reg.requestId,regStage,P.rev2,dRev2,2);assert.equal(r2.request,'APPROVED');
const definitionId=await writer.registerDefinition({tenantId:A.T,scopeId:A.R,approvalId:r1.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:ev.artifact,definitionHash:ev.hash,effectiveFrom:new Date()});
const effFrom=new Date(Math.ceil((Date.now()+500)/1000)*1000);
const settingsRef=(v)=>({versionId:v.id,proposalDigest:v.proposalDigest,actionKey:ACTION});
const pubIn=(v,e,defId,kindOver)=>({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:e.hash,ruleDefinitionId:defId,policyKind:kindOver??settingsPolicyKind(v.id),proofId:e.receipt,
  effectiveFrom:effFrom.toISOString().replace(/\.\d{3}Z$/,'Z'),validUntil:validUntil(),settings:settingsRef(v)});
const pr=await writer.requestPublishPolicy({...pubIn(v1,ev,definitionId),genesisRoute:asRoute});
const prStage=await writer.addStage({tenantId:A.T,requestId:pr.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id});
const p1=await vote(pr.requestId,prStage,P.rev1,dRev1,1);const p2=await vote(pr.requestId,prStage,P.rev2,dRev2,2);assert.equal(p2.request,'APPROVED');

// ---- 4. publication binds the approved request to THE proposal (negatives first; each refusal leaves no row) ----
const pubCount=async()=>(await sql`SELECT count(*)::int n FROM pol.settings_publication WHERE tenant_id=${A.T}`)[0].n;
const polCount=async()=>(await sql`SELECT count(*)::int n FROM pol.policy_version WHERE tenant_id=${A.T}`)[0].n;
const pubArgs={tenantId:A.T,scopeId:A.R,actionKey:ACTION,settingsVersionId:v1.id,approvalId:p1.decisionId,ruleDefinitionId:definitionId,proofId:ev.receipt,effectiveFrom:effFrom,schemaVersion:'fixture.v1'};
const refuse=async(f)=>{const b=[await pubCount(),await polCount()];const r=await f().then(()=>'accepted',e=>e?.code??e?.message);assert.notEqual(r,'accepted');assert.deepEqual([await pubCount(),await polCount()],b,'refusal left nothing');return r;};
results.publication_negatives={
  no_authority:await refuse(()=>lifecycle.publishSettings({...pubArgs,authorization:tok('nogrant')})),
  proposer_cannot_publish:await refuse(()=>lifecycle.publishSettings({...pubArgs,authorization:tok('owner')})),
  forged_token:await refuse(()=>lifecycle.publishSettings({...pubArgs,authorization:'forged'})),
  unknown_proposal:await refuse(()=>lifecycle.publishSettings({...pubArgs,authorization:tok('publisher'),settingsVersionId:uuid()})),
  other_tenant:await refuse(()=>lifecycle.publishSettings({...pubArgs,authorization:tok('publisher'),tenantId:uuid()})),
  approval_of_register_request:await refuse(()=>lifecycle.publishSettings({...pubArgs,authorization:tok('publisher'),approvalId:r1.decisionId})),
};
const pub1=await lifecycle.publishSettings({...pubArgs,authorization:tok('publisher')});
assert.ok(pub1.publicationId&&pub1.policyVersionId);
results.publication_negatives.second_publication_of_same_proposal=await code(lifecycle.publishSettings({...pubArgs,authorization:tok('publisher')}));
assert.ok(['23505','23514','23P01'].includes(results.publication_negatives.second_publication_of_same_proposal));
// the published policy is bound to the exact proposal artifact + kind
const [pv1]=await sql`SELECT policy_kind,definition_hash,rule_definition_id FROM pol.policy_version WHERE id=${pub1.policyVersionId}`;
assert.equal(pv1.policy_kind,settingsPolicyKind(v1.id));assert.equal(pv1.definition_hash,v1.artifactHash);

// published is still NOT effective: no adoption/assignment yet
await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
assert.equal(await lifecycle.effective(A.T,A.R,ACTION),null);
assert.deepEqual(await evaluate(),{decision:'HELD',reason:'SOURCE_MISSING'});
results.published_not_effective=true;

// ---- 5. qualified adoption + business assignment ----
const adoptArgs={tenantId:A.T,scopeId:A.R,actionKey:ACTION,publicationId:pub1.publicationId};
const adoptCount=async()=>(await sql`SELECT count(*)::int n FROM pol.settings_adoption WHERE tenant_id=${A.T}`)[0].n;
const refuseAdopt=async f=>{const b=await adoptCount();const r=await f().then(()=>'accepted',e=>e?.code??e?.message);assert.notEqual(r,'accepted');assert.equal(await adoptCount(),b);return r;};
results.adoption_negatives={
  no_authority:await refuseAdopt(()=>lifecycle.adopt({...adoptArgs,authorization:tok('nogrant')})),
  proposer_cannot_adopt:await refuseAdopt(()=>lifecycle.adopt({...adoptArgs,authorization:tok('owner')})),
  publisher_cannot_adopt:await refuseAdopt(()=>lifecycle.adopt({...adoptArgs,authorization:tok('publisher')})),
  forged_token:await refuseAdopt(()=>lifecycle.adopt({...adoptArgs,authorization:'forged'})),
  unknown_publication:await refuseAdopt(()=>lifecycle.adopt({...adoptArgs,authorization:tok('adopter'),publicationId:uuid()})),
};
assert.equal(results.adoption_negatives.proposer_cannot_adopt,'23514');assert.equal(results.adoption_negatives.publisher_cannot_adopt,'23514');
const ad1=await lifecycle.adopt({...adoptArgs,authorization:tok('adopter')});
assert.equal(ad1.assignmentDigest,assignmentDigest(pub1.policyVersionId,A.R,ACTION,v1.proposalDigest));
results.adoption_negatives.second_adoption=await code(lifecycle.adopt({...adoptArgs,authorization:tok('adopter')}));
assert.ok(['23505','23514'].includes(results.adoption_negatives.second_adoption));

// ---- 6. effective settings + actual enforcement ----
const e1=await lifecycle.effective(A.T,A.R,ACTION);
assert.ok(e1&&e1.settingsVersionId===v1.id&&e1.policyVersionId===pub1.policyVersionId&&e1.proposalDigest===v1.proposalDigest&&e1.assignmentDigest===ad1.assignmentDigest);
assert.equal(await service.status(A.T,A.R,ACTION,async v=>!!(await lifecycle.effective(A.T,A.R,ACTION))&&v.id===v1.id),'EFFECTIVE');
const dec=async o=>(await evaluate(o));
const below=await dec({amount:'999.99'}),equal=await dec({amount:'1000'}),above=await dec({amount:'5000'});
assert.equal(below.decision,'NO_REVIEW_BELOW_THRESHOLD');assert.equal(equal.decision,'REVIEW_REQUIRED');assert.equal(above.decision,'REVIEW_REQUIRED');
assert.equal(above.requirement.independent,true);assert.deepEqual(above.requirement.reviewerRoleKeys,['fixture.reviewer']);assert.equal(above.requirement.expiryMinutes,30);assert.equal(above.requirement.qualificationAgeMinutes,5);
assert.equal(above.policyVersionId,pub1.policyVersionId);assert.equal(above.assignmentDigest,ad1.assignmentDigest);
assert.equal((await dec({amount:'1',mandatoryReview:true})).decision,'REVIEW_REQUIRED','mandatory review forces review below the threshold');
assert.equal((await dec({currency:'USD'})).decision,'HELD','other currency is never converted');
const stale=await dec({at:new Date(Date.now()-10*60_000)});assert.equal(stale.decision,'HELD');
assert.equal((await enforcer.evaluate({tenantId:A.T,scopes,actionKey:'fixture.other.action',mandatoryReview:false,amount:'1',currency:'XTS'})).decision,'HELD','other action');
assert.equal((await enforcer.evaluate({tenantId:uuid(),scopes,actionKey:ACTION,mandatoryReview:false,amount:'1',currency:'XTS'})).decision,'HELD','other tenant');
results.enforcement={below:below.decision,equal:equal.decision,above:above.decision,mandatory:'REVIEW_REQUIRED',other_currency:'HELD',stale:'HELD'};

// ---- 7. cross-tenant isolation: tenant B has the same action name and an owner but nothing published ----
const B=await world('b',['owner','publisher','adopter']);
for(const a of [K.REGISTER_ACTION,K.PROPOSE,K.READ])await B.grant('owner',a);
assert.equal(await lifecycle.effective(B.T,B.R,ACTION),null);
assert.equal((await enforcer.evaluate({tenantId:B.T,scopes:[{kind:'TENANT',id:B.R}],actionKey:ACTION,mandatoryReview:false,amount:'1',currency:'XTS'})).decision,'HELD');
assert.equal(await code(lifecycle.adopt({authorization:tok('adopter'),tenantId:B.T,scopeId:B.R,actionKey:ACTION,publicationId:pub1.publicationId})),'settings_publication_unknown');
results.cross_tenant='isolated';

// ---- 8. v2: proposal supersedes; base policy is DERIVED from authoritative state; v1 stays effective while v2 is only proposed ----
const v2=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params({threshold_amount:'2000'}));
assert.equal(v2.versionNo,2);assert.equal(v2.basePolicyVersionId,pub1.policyVersionId);
assert.equal((await lifecycle.effective(A.T,A.R,ACTION)).settingsVersionId,v1.id);
assert.equal((await evaluate({amount:'1500'})).decision,'REVIEW_REQUIRED','v2 is only proposed: v1 still governs');
// the database refuses a client-chosen base policy (null) and a base from another scope/tenant
const realDecision=await produceAuthorityDecision(sql,{tenantId:A.T,principalId:P.owner,scopeId:A.R,action:K.PROPOSE,at:new Date()});
const hist=await service.history(A.T,A.R,ACTION);assert.equal(hist.status,'OK');const last=hist.versions.at(-1);
const row=(over={})=>({id:uuid(),tenant_id:A.T,scope_id:A.R,action_key:ACTION,version_no:3,state:'PROPOSED',supersedes_id:last.id,prior_chain:last.chain,chain:hex('1'),proposal_digest:hex('2'),artifact_hash:hex('3'),
  parameters:params(),base_policy_version_id:pub1.policyVersionId,actor_id:P.owner,authority_decision_id:realDecision,observed_at:String(BigInt(Date.now())*1000n),...over});
const withAudit=r=>sql.begin(async tx=>{await tx`INSERT INTO pol.approval_settings_version ${tx(r)}`;await tx`INSERT INTO pol.approval_settings_audit (id,tenant_id,version_id,event,actor_id,observed_at,chain) VALUES (${uuid()},${r.tenant_id},${r.id},${r.state},${r.actor_id},${r.observed_at},${r.chain})`;});
results.settings_authority_negatives={
  null_base_policy:await code(withAudit(row({base_policy_version_id:null}))),
  foreign_base_policy:await code(withAudit(row({base_policy_version_id:uuid()}))),
  fabricated_decision:await code(withAudit(row({authority_decision_id:uuid()}))),
  decision_for_other_action:await code(withAudit(row({authority_decision_id:await produceAuthorityDecision(sql,{tenantId:A.T,principalId:P.owner,scopeId:A.R,action:K.READ,at:new Date()})}))),
  actor_without_grant:await code(withAudit(row({actor_id:P.nogrant}))),
  missing_artifact_hash:await code(withAudit(row({artifact_hash:null}))),
};
for(const [k,v] of Object.entries(results.settings_authority_negatives))assert.ok(['23514','23502','23503'].includes(v),`${k}:${v}`);
assert.equal((await service.history(A.T,A.R,ACTION)).versions.length,2);

// ---- 9. v2 through the ORDINARY route (genesis is consumed; stages use the effective policy version) ----
const ev2=await seedEvidence(A.T,A.R,A.vf,{key:'settings-v2',body:settingsArtifactBytes(v2.parameters).toString('utf8')});
assert.equal(ev2.hash,v2.artifactHash);
const dRev1b=await decide(A,P.rev1,A.m.rev1,'ReviewAction'),dRev2b=await decide(A,P.rev2,A.m.rev2,'ReviewAction');
const ordVote=(o,by,dec,version)=>writer.review({tenantId:A.T,requestId:o.requestId,stageId:o.stage,reviewerId:by,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dec,policyVersionId:pub1.policyVersionId,routePolicyDigest:ORDINARY_ROUTE_DIGEST,version});
const ordReg=await writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:ev2.hash,validUntil:validUntil()});
const ordRegO={...ordReg,stage:await writer.addStage({tenantId:A.T,requestId:ordReg.requestId,stageKey:'review.1',order:1,required:2,policyVersionId:pub1.policyVersionId})};
const o1=await ordVote(ordRegO,P.rev1,dRev1b,1);const o2=await ordVote(ordRegO,P.rev2,dRev2b,2);assert.equal(o2.request,'APPROVED');
const def2=await writer.registerDefinition({tenantId:A.T,scopeId:A.R,approvalId:o1.decisionId,versionKey:'v2',schemaVersion:'fixture.v1',artifactId:ev2.artifact,definitionHash:ev2.hash,effectiveFrom:new Date()});
const eff2=new Date(Math.ceil((Date.now()+500)/1000)*1000);
const ordPub=await writer.requestPublishPolicy({...pubIn(v2,ev2,def2),effectiveFrom:eff2.toISOString().replace(/\.\d{3}Z$/,'Z')});
const ordPubO={...ordPub,stage:await writer.addStage({tenantId:A.T,requestId:ordPub.requestId,stageKey:'review.1',order:1,required:2,policyVersionId:pub1.policyVersionId})};
const dRev1c=await decide(A,P.rev1,A.m.rev1,'ReviewAction'),dRev2c=await decide(A,P.rev2,A.m.rev2,'ReviewAction');
const q1=await ordVote(ordPubO,P.rev1,dRev1c,1);const q2=await ordVote(ordPubO,P.rev2,dRev2c,2);assert.equal(q2.request,'APPROVED');
// a proposal that is no longer the newest cannot be published: propose v3, try v2, then withdraw v3
const v3=await service.propose(tok('owner'),A.T,A.R,ACTION,false,params({threshold_amount:'3000'}));
const pub2Args={tenantId:A.T,scopeId:A.R,actionKey:ACTION,settingsVersionId:v2.id,approvalId:q1.decisionId,ruleDefinitionId:def2,proofId:ev2.receipt,effectiveFrom:eff2,schemaVersion:'fixture.v1',authorization:tok('publisher')};
results.stale_proposal_publication=await code(lifecycle.publishSettings(pub2Args));
assert.equal(results.stale_proposal_publication,'23514');
const wd3=await service.withdraw(tok('owner'),A.T,A.R,ACTION);assert.equal(wd3.state,'WITHDRAWN');
// v2 is now superseded by withdrawn v3 history: v2 is not the newest version -> still refused; v2 needs re-proposal
results.stale_after_withdraw=await code(lifecycle.publishSettings(pub2Args));assert.equal(results.stale_after_withdraw,'23514');
assert.equal((await lifecycle.effective(A.T,A.R,ACTION)).settingsVersionId,v1.id,'withdrawing the open proposal never touches the adopted settings');
assert.equal((await service.history(A.T,A.R,ACTION)).versions.length,4);
results.v2_ordinary_route={stale_refused:true};
const finalHist=await service.history(A.T,A.R,ACTION);assert.equal(finalHist.status,'OK');assert.equal(verifySettingsChain(finalHist.versions),true);
assert.equal((await sql`SELECT count(*)::int n FROM pol.approval_settings_audit WHERE tenant_id=${A.T}`)[0].n,4);

// ---- 10. revocation: lose the adopter's authority -> enforcement holds at once; the history still shows what happened ----
const t0=new Date();await sleep(100);
await A.grant('adopter',K.ADOPT,{effect:'DENY',from:new Date(Date.now()-50)});
assert.equal(await lifecycle.effective(A.T,A.R,ACTION),null,'adopter authority revoked: no longer effective');
assert.equal((await evaluate()).decision,'HELD');
assert.ok(await lifecycle.effective(A.T,A.R,ACTION,t0),'before the revocation instant it was effective (history is not rewritten)');
results.revocation={held_after:true,history_preserved:true};

// ---- 11. immutability of the new tables ----
results.immutability={
  publication_update:await code(sql`UPDATE pol.settings_publication SET observed_at='1'`),
  publication_delete:await code(sql`DELETE FROM pol.settings_publication`),
  adoption_update:await code(sql`UPDATE pol.settings_adoption SET observed_at='1'`),
  adoption_delete:await code(sql`DELETE FROM pol.settings_adoption`),
  subject_update:await code(sql`UPDATE pol.action_subject_kind SET subject_kind='NONMONETARY'`),
  subject_truncate:await code(sql`TRUNCATE pol.action_subject_kind CASCADE`),
};
for(const [k,v] of Object.entries(results.immutability))assert.equal(v,'23514',k);
console.log(JSON.stringify({settings_workflow:'pass',...results}));
await sql.end();
