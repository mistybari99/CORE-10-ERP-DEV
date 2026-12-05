// Real PostgreSQL verification of migration 031 and src/policy-lifecycle-postgres.ts: native request -> review -> RegisterRuleDefinition
// -> PublishPolicy -> policy version, first through the G2 genesis route and then through ordinary policy-version stages.
// Usage: node tests/policy-lifecycle-postgres.mjs <unix-socket-dir> <database>
// SYNTHETIC principals, grants and evidence in a throwaway database. NOTHING is disabled: every 022/024/028/029/031 trigger and
// constraint is live (the earlier fixtures that lifted the 022 hold and dropped the structural CHECKs are not used here).
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createPolicyLifecycleWriter,ORDINARY_ROUTE_DIGEST} from '../src/policy-lifecycle-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const sql=postgres({host:socketDir,user:'postgres',database,max:8,onnotice:()=>{}});
const hex=c=>c.repeat(64);
const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};
const MAKER=uuid(),REQ=uuid(),SIGN=uuid(),REV1=uuid(),REV2=uuid(),REV3=uuid(),STALE=uuid(),NOGRANT=uuid(),REVOKER=uuid(),PLAN=uuid();
const {seedEvidence}=makeFixtures(sql,MAKER);
const writer=createPolicyLifecycleWriter(sql);
const DAY=86_400_000;
const results={};

await sql.begin(async tx=>{
  for(const [p,n] of [[MAKER,'maker'],[REQ,'requester'],[SIGN,'signer'],[REV1,'rev1'],[REV2,'rev2'],[REV3,'rev3'],[STALE,'stale'],[NOGRANT,'nogrant'],[REVOKER,'revoker']])
    await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${'synthetic-'+n},'ACTIVE')`;
  await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
    VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
});
async function world(tag){
  const T=uuid(),R=uuid(),vf=new Date(Date.now()-3*DAY),m={},g={};
  await sql.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      VALUES (${T},1,${vf},${vf},${'Synthetic '+tag},${PLAN},'RESERVED',${'setup-'+tag},${MAKER},${hex(String(tag.length%9+1))})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
    for(const [k,p] of [['req',REQ],['sign',SIGN],['rev1',REV1],['rev2',REV2],['rev3',REV3],['stale',STALE],['nogrant',NOGRANT],['revoker',REVOKER]]){
      m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${p},${R},${vf},NULL,'ACTIVE')`;}
    const grant=async(k,action,{effect='ALLOW',revokedAt=null}={})=>{const id=uuid();
      await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
        VALUES (${id},${T},1,${vf},${vf},${m[k]},${action},${R},NULL,NULL,${vf},NULL,${revokedAt},${effect})`;return id;};
    await grant('sign','pol.genesis.intent');await grant('sign','ReviewAction');await grant('revoker','pol.genesis.revoke');
    for(const k of ['rev1','rev2','rev3'])await grant(k,'ReviewAction');
    await grant('req','RegisterRuleDefinition');await grant('req','PublishPolicy');await grant('req','ReviewAction');
    await grant('stale','ReviewAction',{revokedAt:new Date(Date.now()-3600_000)}); // revoked an hour ago: authority is no longer current
  });
  return {T,R,vf,m};
}
const decide=(w,principal,membership,action,over={})=>sql.begin(async tx=>{const id=uuid();
  await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${w.T},1,now(),now(),${principal},${membership},${over.scope??w.R},${action},${over.allowed??true},'SYNTHETIC',NULL,${over.at??new Date(Date.now()-3600_000)})`;return id;});
const putRoute=r=>sql`INSERT INTO pol.genesis_route ${sql(r)}`;
const routeRow=(w,ev,decision,{created=new Date(Date.now()-3600_000),expires=new Date(Date.now()+DAY),hash=ev.hash,digest=hex('d')}={})=>({
  id:uuid(),tenant_id:w.T,scope_id:w.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',definition_hash:hash,intent_digest:digest,
  intent_actor_id:SIGN,authority_decision_id:decision,verification_receipt_id:ev.receipt,created_at:created,expires_at:expires});
const routeState=async(w,id)=>(await sql`SELECT pol.genesis_route_state(${w.T},${id},clock_timestamp()) s`)[0].s;
const asRoute=r=>({id:r.id,routeVersion:r.route_version,intentDigest:r.intent_digest});
const validUntil=()=>new Date(Date.now()+DAY);

// ================= tenant A: genesis end to end =================
const A=await world('lifecycle-a');const ev=await seedEvidence(A.T,A.R,A.vf);
const dSign=await decide(A,SIGN,A.m.sign,'pol.genesis.intent');
const dRev1=await decide(A,REV1,A.m.rev1,'ReviewAction'),dRev2=await decide(A,REV2,A.m.rev2,'ReviewAction'),dRev3=await decide(A,REV3,A.m.rev3,'ReviewAction');
const dReq=await decide(A,REQ,A.m.req,'ReviewAction'),dSignReview=await decide(A,SIGN,A.m.sign,'ReviewAction');
const dStale=await decide(A,STALE,A.m.stale,'ReviewAction',{at:new Date(Date.now()-3*3600_000)}); // decided while the grant was still valid
const route=routeRow(A,ev,dSign);await putRoute(route);

// ---- the production holds are gone but every unqualified write is still refused ----
results.fail_closed={
  unknown_action_request:await code(sql`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'SomeOtherAction',${hex('7')},${sql.json({})},${REQ},NULL,'SUBMITTED')`),
  requester_without_authority:await code(writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:NOGRANT,definitionHash:ev.hash,genesisRoute:asRoute(route),validUntil:validUntil()})),
  non_approval_family_request:await code(sql`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.R},'RegisterRuleDefinition',${hex('7')},${sql.json({family_key:'rate_rule_id',definition_hash:ev.hash})},${REQ},NULL,'SUBMITTED')`),
  definition_without_approval:await code(sql`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
    VALUES (${uuid()},${A.T},'APPROVAL','vx',${A.R},'fixture.v1',${ev.artifact},${ev.hash},${uuid()},now())`),
  non_approval_family_definition:await code(sql`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
    VALUES (${uuid()},${A.T},'rate_rule_id','vx',${A.R},'fixture.v1',${ev.artifact},${ev.hash},${uuid()},now())`),
};
assert.equal(results.fail_closed.unknown_action_request,'55000');assert.equal(results.fail_closed.non_approval_family_definition,'55000');
for(const k of ['requester_without_authority','non_approval_family_request'])assert.equal(results.fail_closed[k],'23514',k);
assert.ok(['23503','23514'].includes(results.fail_closed.definition_without_approval));

// ---- step 1: RegisterRuleDefinition through the genesis route ----
const reg=await writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:REQ,definitionHash:ev.hash,genesisRoute:asRoute(route),validUntil:validUntil()});
const regStage=await writer.addStage({tenantId:A.T,requestId:reg.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id});
const vote=(req,stage,by,dec,over={})=>writer.review({tenantId:A.T,requestId:req,stageId:stage,reviewerId:by,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dec,genesisRouteId:route.id,routePolicyDigest:route.intent_digest,version:1,...over});
results.review_negatives={
  requester_self_approval:await code(vote(reg.requestId,regStage,REQ,dReq)),
  intent_actor_review:await code(vote(reg.requestId,regStage,SIGN,dSignReview)),
  other_reviewers_decision:await code(vote(reg.requestId,regStage,REV1,dRev2)),
  stale_authority_after_grant_revoked:await code(vote(reg.requestId,regStage,STALE,dStale)),
  reviewer_without_any_grant:await code(vote(reg.requestId,regStage,NOGRANT,dRev1)),
  wrong_route_digest:await code(vote(reg.requestId,regStage,REV1,dRev1,{routePolicyDigest:hex('e')})),
};
for(const [k,v] of Object.entries(results.review_negatives))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
const v1=await vote(reg.requestId,regStage,REV1,dRev1);assert.equal(v1.stage,null);assert.equal(v1.request,'SUBMITTED');
results.premature_definition={one_of_two:await code(writer.registerDefinition({tenantId:A.T,scopeId:A.R,approvalId:v1.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:ev.artifact,definitionHash:ev.hash,effectiveFrom:new Date()}))};
assert.equal(results.premature_definition.one_of_two,'23514');
const v2=await vote(reg.requestId,regStage,REV2,dRev2,{version:2});assert.equal(v2.stage,'APPROVED');assert.equal(v2.request,'APPROVED');

// ---- step 2: definition registration binds exactly to the approved request ----
const defIn=(over={})=>({tenantId:A.T,scopeId:A.R,approvalId:v1.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:ev.artifact,definitionHash:ev.hash,effectiveFrom:new Date(),...over});
results.definition_negatives={
  other_hash:await code(writer.registerDefinition(defIn({definitionHash:hex('9')}))),
  effective_before_review:await code(writer.registerDefinition(defIn({effectiveFrom:new Date(Date.now()-DAY)}))),
  foreign_tenant_approval:await code(writer.registerDefinition(defIn({tenantId:uuid()}))),
  unknown_approval:await code(writer.registerDefinition(defIn({approvalId:uuid()}))),
};
for(const [k,v] of Object.entries(results.definition_negatives))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
const definitionId=await writer.registerDefinition(defIn());
results.definition_negatives.second_definition_from_same_request=await code(writer.registerDefinition(defIn({approvalId:v2.decisionId,versionKey:'v1b'})));
results.definition_negatives.second_definition_same_approval=await code(writer.registerDefinition(defIn({versionKey:'v1c'})));
results.definition_negatives.genesis_definition_twice=await code(writer.registerDefinition(defIn({approvalId:v2.decisionId,versionKey:'v1d'})));
for(const k of ['second_definition_from_same_request','second_definition_same_approval','genesis_definition_twice'])assert.ok(['23514','23505'].includes(results.definition_negatives[k]),k);
assert.equal(await routeState(A,route.id),'OPEN','the route stays OPEN until the first originating POLICY exists');

// ---- step 3: PublishPolicy through the same genesis route ----
const effFrom=new Date(Math.ceil((Date.now()+500)/1000)*1000);
const pub={tenantId:A.T,scopeId:A.R,requesterId:REQ,definitionHash:ev.hash,ruleDefinitionId:definitionId,policyKind:'approval.route',proofId:ev.receipt,effectiveFrom:effFrom.toISOString().replace(/\.\d{3}Z$/,'Z'),genesisRoute:asRoute(route),validUntil:validUntil()};
results.publish_request_negatives={
  other_definition_hash:await code(writer.requestPublishPolicy({...pub,definitionHash:hex('9')}).then(r=>writer.addStage({tenantId:A.T,requestId:r.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id}))),
  unregistered_rule_definition:await code(writer.requestPublishPolicy({...pub,ruleDefinitionId:uuid()}).then(r=>writer.addStage({tenantId:A.T,requestId:r.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id}))),
};
for(const [k,v] of Object.entries(results.publish_request_negatives))assert.equal(v,'23514',k);
const pr=await writer.requestPublishPolicy(pub);
const pubStage=await writer.addStage({tenantId:A.T,requestId:pr.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id});
results.publish_request_negatives.second_publish_stage_on_route=await code(writer.addStage({tenantId:A.T,requestId:(await writer.requestPublishPolicy(pub)).requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id}));
assert.equal(results.publish_request_negatives.second_publish_stage_on_route,'23505');
const p1=await vote(pr.requestId,pubStage,REV1,dRev1);const p2=await vote(pr.requestId,pubStage,REV2,dRev2,{version:2});assert.equal(p2.request,'APPROVED');
const policyIn=(over={})=>({tenantId:A.T,scopeId:A.R,approvalId:p1.decisionId,policyKind:'approval.route',ruleDefinitionId:definitionId,definitionHash:ev.hash,proofId:ev.receipt,effectiveFrom:effFrom,schemaVersion:'fixture.v1',...over});
const ev2=await seedEvidence(A.T,A.R,A.vf,{key:'rule-other',body:'{"type":"object","title":"other"}'}); // a second receipt for the same tenant+scope, but for another artifact hash? (same bytes): used only as a wrong-proof control below
results.publication_negatives={
  other_kind:await code(writer.publishPolicy(policyIn({policyKind:'approval.other'}))),
  other_proof:await code(writer.publishPolicy(policyIn({proofId:ev2.receipt}))),
  other_start:await code(writer.publishPolicy(policyIn({effectiveFrom:new Date(effFrom.getTime()+1000)}))),
  other_definition_hash:await code(writer.publishPolicy(policyIn({definitionHash:hex('9')}))),
  unknown_rule_definition:await code(writer.publishPolicy(policyIn({ruleDefinitionId:uuid()}))),
  approval_of_register_request:await code(writer.publishPolicy(policyIn({approvalId:v1.decisionId}))),
  unknown_approval:await code(writer.publishPolicy(policyIn({approvalId:uuid()}))),
};
for(const [k,v] of Object.entries(results.publication_negatives))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
const policyId=await writer.publishPolicy(policyIn());
results.publication_negatives.second_policy_same_approval=await code(writer.publishPolicy(policyIn({policyKind:'approval.route'})));
results.publication_negatives.second_policy_same_request=await code(writer.publishPolicy(policyIn({approvalId:p2.decisionId,policyKind:'approval.route2'})));
for(const k of ['second_policy_same_approval','second_policy_same_request'])assert.ok(['23514','23505','23P01'].includes(results.publication_negatives[k]),k);
assert.equal(await routeState(A,route.id),'CONSUMED');
results.genesis_consumed=true;

// ---- genesis is unavailable once the first policy exists ----
results.after_genesis={
  new_route:await code(putRoute(routeRow(A,ev,dSign,{hash:hex('c')}))),
  stage_on_consumed_route:await code(writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:REQ,definitionHash:ev.hash,genesisRoute:asRoute(route),validUntil:validUntil()})
     .then(r=>writer.addStage({tenantId:A.T,requestId:r.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:route.id}))),
  review_on_consumed_route:await code(vote(reg.requestId,regStage,REV3,dRev3,{version:3})),
};
for(const [k,v] of Object.entries(results.after_genesis))assert.ok(['23514','23505'].includes(v),`${k}:${v}`);

// ---- ordinary lifecycle on the published policy (no genesis route, normal policy-version stages) ----
await sleep(Math.max(0,effFrom.getTime()-Date.now()+300)); // the policy becomes effective
const ord=async(action,payload,stagePolicy=policyId)=>{
  const r=action==='register'?await writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:REQ,definitionHash:ev.hash,validUntil:validUntil()})
    :await writer.requestPublishPolicy({...pub,genesisRoute:undefined,policyKind:'approval.route.b',...payload});
  return {...r,stage:await writer.addStage({tenantId:A.T,requestId:r.requestId,stageKey:'review.1',order:1,required:2,policyVersionId:stagePolicy})};
};
const ovote=(o,by,dec,version)=>writer.review({tenantId:A.T,requestId:o.requestId,stageId:o.stage,reviewerId:by,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dec,policyVersionId:policyId,routePolicyDigest:ORDINARY_ROUTE_DIGEST,version});
const ordReg=await ord('register');
results.ordinary={
  requester_self_approval:await code(ovote(ordReg,REQ,dReq,1)),
  wrong_policy_in_stage:await code(ord('register',{},uuid())),
};
assert.ok(['23514','23503'].includes(results.ordinary.requester_self_approval));assert.ok(['23514','23503'].includes(results.ordinary.wrong_policy_in_stage));
await ovote(ordReg,REV1,dRev1,1);const o2=await ovote(ordReg,REV2,dRev2,2);assert.equal(o2.request,'APPROVED');
results.ordinary.stage_resolved_is_final=await code(sql`UPDATE pol.approval_stage_assignment SET state='PENDING' WHERE id=${ordReg.stage}`);
results.ordinary.request_resolved_is_final=await code(sql`UPDATE pol.action_request SET state='SUBMITTED',version=version+1 WHERE id=${ordReg.requestId}`);
for(const k of ['stage_resolved_is_final','request_resolved_is_final'])assert.equal(results.ordinary[k],'23514',k);
const def2=await writer.registerDefinition({tenantId:A.T,scopeId:A.R,approvalId:(await sql`SELECT id FROM pol.review_decision WHERE request_id=${ordReg.requestId} ORDER BY version LIMIT 1`)[0].id,versionKey:'v2',schemaVersion:'fixture.v1',artifactId:ev.artifact,definitionHash:ev.hash,effectiveFrom:new Date()});
const eff2=new Date(Math.ceil((Date.now()+500)/1000)*1000);
const ordPub=await ord('publish',{ruleDefinitionId:def2,policyKind:'approval.route.b',effectiveFrom:eff2.toISOString().replace(/\.\d{3}Z$/,'Z')});
await ovote(ordPub,REV1,dRev1,1);const q2=await ovote(ordPub,REV2,dRev2,2);assert.equal(q2.request,'APPROVED');
const policy2=await writer.publishPolicy({tenantId:A.T,scopeId:A.R,approvalId:(await sql`SELECT id FROM pol.review_decision WHERE request_id=${ordPub.requestId} ORDER BY version LIMIT 1`)[0].id,policyKind:'approval.route.b',ruleDefinitionId:def2,definitionHash:ev.hash,proofId:ev.receipt,effectiveFrom:eff2,schemaVersion:'fixture.v1'});
assert.ok(policy2);results.ordinary.second_policy_published=true;
results.ordinary.mixed_up_genesis_on_ordinary=await code(writer.addStage({tenantId:A.T,requestId:ordReg.requestId,stageKey:'x',order:5,required:1,genesisRouteId:route.id}));
assert.ok(['23514','23505'].includes(results.ordinary.mixed_up_genesis_on_ordinary));

// ================= tenant D: partial genesis (definition registered, route revoked, resumed) =================
const D=await world('lifecycle-d');const evD=await seedEvidence(D.T,D.R,D.vf);
const sD=await decide(D,SIGN,D.m.sign,'pol.genesis.intent'),rvD=await decide(D,REVOKER,D.m.revoker,'pol.genesis.revoke');
const dr1=await decide(D,REV1,D.m.rev1,'ReviewAction'),dr2=await decide(D,REV2,D.m.rev2,'ReviewAction');
const rD=routeRow(D,evD,sD);await putRoute(rD);
const regD=await writer.requestRegisterDefinition({tenantId:D.T,scopeId:D.R,requesterId:REQ,definitionHash:evD.hash,genesisRoute:asRoute(rD),validUntil:validUntil()});
const stD=await writer.addStage({tenantId:D.T,requestId:regD.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:rD.id});
const voteD=(req,st,route,by,dec,version)=>writer.review({tenantId:D.T,requestId:req,stageId:st,reviewerId:by,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dec,genesisRouteId:route.id,routePolicyDigest:route.intent_digest,version});
const a1=await voteD(regD.requestId,stD,rD,REV1,dr1,1);await voteD(regD.requestId,stD,rD,REV2,dr2,2);
const defD=await writer.registerDefinition({tenantId:D.T,scopeId:D.R,approvalId:a1.decisionId,versionKey:'v1',schemaVersion:'fixture.v1',artifactId:evD.artifact,definitionHash:evD.hash,effectiveFrom:new Date()});
await sql`INSERT INTO pol.genesis_route_revocation (id,tenant_id,route_id,authority_decision_id,revoked_at,reason) VALUES (${uuid()},${D.T},${rD.id},${rvD},now(),'synthetic revocation before publication')`;
assert.equal(await routeState(D,rD.id),'REVOKED');
await sleep(20);
results.partial_genesis={
  publish_stage_on_revoked_route:await code(writer.requestPublishPolicy({tenantId:D.T,scopeId:D.R,requesterId:REQ,definitionHash:evD.hash,ruleDefinitionId:defD,policyKind:'approval.route',proofId:evD.receipt,effectiveFrom:'2030-01-01T00:00:00Z',genesisRoute:asRoute(rD),validUntil:validUntil()})
    .then(r=>writer.addStage({tenantId:D.T,requestId:r.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:rD.id}))),
  replacement_with_other_hash:await code(putRoute(routeRow(D,evD,sD,{hash:hex('c'),created:new Date()}))),
};
for(const [k,v] of Object.entries(results.partial_genesis))assert.equal(v,'23514',k);
const rD2=routeRow(D,evD,sD,{created:new Date(),digest:hex('f')});await putRoute(rD2);results.partial_genesis.replacement_resumes_with_same_hash=true;
const effD=new Date(Math.ceil((Date.now()+500)/1000)*1000);
const pubD=await writer.requestPublishPolicy({tenantId:D.T,scopeId:D.R,requesterId:REQ,definitionHash:evD.hash,ruleDefinitionId:defD,policyKind:'approval.route',proofId:evD.receipt,effectiveFrom:effD.toISOString().replace(/\.\d{3}Z$/,'Z'),genesisRoute:asRoute(rD2),validUntil:validUntil()});
const stPD=await writer.addStage({tenantId:D.T,requestId:pubD.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:rD2.id});
const b1=await voteD(pubD.requestId,stPD,rD2,REV1,dr1,1);await voteD(pubD.requestId,stPD,rD2,REV2,dr2,2);
await writer.publishPolicy({tenantId:D.T,scopeId:D.R,approvalId:b1.decisionId,policyKind:'approval.route',ruleDefinitionId:defD,definitionHash:evD.hash,proofId:evD.receipt,effectiveFrom:effD,schemaVersion:'fixture.v1'});
assert.equal(await routeState(D,rD2.id),'CONSUMED');results.partial_genesis.resumed_and_published=true;

// ================= concurrency: duplicate genesis route, duplicate registration =================
const C=await world('lifecycle-c');const evC=await seedEvidence(C.T,C.R,C.vf);const sC=await decide(C,SIGN,C.m.sign,'pol.genesis.intent');
const raced=await Promise.allSettled([putRoute(routeRow(C,evC,sC)),putRoute(routeRow(C,evC,sC)),putRoute(routeRow(C,evC,sC))]);
results.concurrency={duplicate_routes_created:raced.filter(r=>r.status==='fulfilled').length};assert.equal(results.concurrency.duplicate_routes_created,1);
const [{r:liveRoute}]=await sql`SELECT id AS r FROM pol.genesis_route WHERE tenant_id=${C.T}`;
const rowC=(await sql`SELECT * FROM pol.genesis_route WHERE id=${liveRoute}`)[0];
const regC=await writer.requestRegisterDefinition({tenantId:C.T,scopeId:C.R,requesterId:REQ,definitionHash:evC.hash,genesisRoute:{id:rowC.id,routeVersion:rowC.route_version,intentDigest:rowC.intent_digest},validUntil:validUntil()});
const dc1=await decide(C,REV1,C.m.rev1,'ReviewAction'),dc2=await decide(C,REV2,C.m.rev2,'ReviewAction');
const stC=await writer.addStage({tenantId:C.T,requestId:regC.requestId,stageKey:'genesis.review',order:0,required:2,genesisRouteId:rowC.id});
const c1=await writer.review({tenantId:C.T,requestId:regC.requestId,stageId:stC,reviewerId:REV1,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dc1,genesisRouteId:rowC.id,routePolicyDigest:rowC.intent_digest,version:1});
await writer.review({tenantId:C.T,requestId:regC.requestId,stageId:stC,reviewerId:REV2,decision:'APPROVE',reason:'synthetic',authorityDecisionId:dc2,genesisRouteId:rowC.id,routePolicyDigest:rowC.intent_digest,version:2});
const regRace=await Promise.allSettled([1,2,3].map(n=>writer.registerDefinition({tenantId:C.T,scopeId:C.R,approvalId:c1.decisionId,versionKey:'race'+n,schemaVersion:'fixture.v1',artifactId:evC.artifact,definitionHash:evC.hash,effectiveFrom:new Date()})));
results.concurrency.duplicate_definitions_registered=regRace.filter(r=>r.status==='fulfilled').length;assert.equal(results.concurrency.duplicate_definitions_registered,1);

// ================= tenant isolation =================
results.isolation={
  tenant_d_uses_tenant_a_approval:await code(writer.registerDefinition({tenantId:D.T,scopeId:D.R,approvalId:v2.decisionId,versionKey:'iso',schemaVersion:'fixture.v1',artifactId:evD.artifact,definitionHash:evD.hash,effectiveFrom:new Date()})),
  tenant_d_uses_tenant_a_route:await code(writer.addStage({tenantId:D.T,requestId:(await writer.requestRegisterDefinition({tenantId:D.T,scopeId:D.R,requesterId:REQ,definitionHash:evD.hash,validUntil:validUntil()})).requestId,stageKey:'genesis.review',order:0,required:1,genesisRouteId:route.id})),
};
for(const [k,v] of Object.entries(results.isolation))assert.ok(['23514','23503'].includes(v),`${k}:${v}`);
// Counts that prove the native rows exist (used again after dump/restore).
const [{defs,pols,decs}]=await sql`SELECT (SELECT count(*)::int FROM pol.registered_definition) defs,(SELECT count(*)::int FROM pol.policy_version) pols,(SELECT count(*)::int FROM pol.review_decision) decs`;
results.census={definitions:defs,policies:pols,decisions:decs};
console.log(JSON.stringify({lifecycle:'pass',...results}));
await sql.end();
