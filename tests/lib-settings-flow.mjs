// Shared SYNTHETIC fixture flow for CP07 PostgreSQL tests: owner proposal -> independent review -> publication -> adoption, all application-side
// steps through the RESTRICTED adapters, administrator-side steps (principals, grants, native review writers) through the migrator connection.
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {settingsArtifactBytes} from '../src/approval-settings.ts';
import {ORDINARY_ROUTE_DIGEST} from '../src/policy-lifecycle-postgres.ts';
export const hex=c=>c.repeat(64),DAY=86_400_000;
export const code=async p=>{try{await p;}catch(e){return e?.code??e?.message;}throw new Error('expected rejection');};

export async function seedPlan(admin,P,PLAN,subjects={}){
  await admin.begin(async tx=>{
    for(const [k,p] of Object.entries(P))await tx`INSERT INTO iam.principal VALUES (${p},1,now(),now(),${subjects[k]??'synthetic-'+k},'ACTIVE')`;
    await tx`INSERT INTO sas.plan_version (id,version,created_at,updated_at,plan_key,monthly_cost,currency,definition,revision,effective_from,term_kind,price_basis,billing_interval,price)
      VALUES (${PLAN},1,now(),now(),'fixture',0,'BDT',${tx.json({family:'SAAS_PLAN',schema_version:'fixture.v1',artifact_hash:hex('a'),effective_from:'2026-01-01T00:00:00Z',parameters:{}})},1,now(),'synthetic','synthetic','synthetic',0)`;
  });
}
export async function world(admin,P,PLAN,tag,members){
  const T=uuid(),R=uuid(),vf=new Date(Date.now()-3*DAY),m={};
  await admin.begin(async tx=>{
    await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      VALUES (${T},1,${vf},${vf},${'Synthetic '+tag},${PLAN},'RESERVED',${'setup-'+tag+'-'+T.slice(0,6)},${P.maker},${hex(T.slice(0,1)==='a'?'1':'2')})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${vf})`;
    await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${T}`;
    for(const k of members){m[k]=uuid();await tx`INSERT INTO iam.membership VALUES (${m[k]},${T},1,${vf},${vf},${P[k]},${R},${vf},NULL,'ACTIVE')`;}
  });
  const grant=async(k,action,{effect='ALLOW',from=vf}={})=>{const id=uuid();
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${id},${T},1,${vf},${vf},${m[k]},${action},${R},NULL,NULL,${from},NULL,NULL,${effect})`;return id;};
  return {T,R,vf,m,grant};
}
export const decideFor=(admin,A,P)=>(who,action)=>admin.begin(async tx=>{const id=uuid();
  await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${A.T},1,now(),now(),${P[who]},${A.m[who]},${A.R},${action},true,'SYNTHETIC',NULL,${new Date(Date.now()-3600_000)})`;return id;});

// The Owner-ceremony PRECONDITION of the first policy: a genesis route for exactly this artifact, created by the Owner (`sign`) under a ceremony decision.
// Not an approval record: it authorises nothing by itself and every request/stage/vote/registration under it still needs independent reviewers.
export async function seedGenesisRoute({admin,A,P,decide,ev}){
  const dSign=await decide('sign','pol.genesis.intent');
  const route={id:uuid(),tenant_id:A.T,scope_id:A.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',definition_hash:ev.hash,intent_digest:hex('d'),
    intent_actor_id:P.sign,authority_decision_id:dSign,verification_receipt_id:ev.receipt,created_at:new Date(Date.now()-3600_000),expires_at:new Date(Date.now()+DAY)};
  await admin`INSERT INTO pol.genesis_route ${admin(route)}`;
  return {route,asRoute:{id:route.id,routeVersion:route.route_version,intentDigest:route.intent_digest}};
}

// First creation goes through the genesis route (one route covers RegisterRuleDefinition + PublishPolicy); later versions use the ORDINARY route
// under the policy version that is currently effective.
export function makeFlow({admin,writer,rt,service,tok,P,A,ACTION,seedEvidence,K,params}){
  const decide=decideFor(admin,A,P);
  let genesis=null,ordinaryPolicy=null,n=0;
  const iso=d=>d.toISOString().replace(/\.\d{3}Z$/,'Z');
  async function genesisSetup(ev){genesis=await seedGenesisRoute({admin,A,P,decide,ev});}
  // Independent review of an ALREADY-PROPOSED version, up to (not including) the application-side publication: definition registered, publication
  // request approved. Administrator-side (native review writers). Returns exactly what the application-side publisher must be handed.
  async function reviewForPublication(v,{effectiveTo=null,leadMs=2000}={}){
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'flow-v'+(++n)+'-'+uuid().slice(0,4),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(ev.hash!==v.artifactHash)throw new Error('artifact hash mismatch');
    if(!genesis&&!ordinaryPolicy)await genesisSetup(ev);
    const ord=!!ordinaryPolicy;
    const vote=async(req,stage,by,version)=>{const d=await decide(by,'ReviewAction');
      return writer.review({tenantId:A.T,requestId:req,stageId:stage,reviewerId:P[by],decision:'APPROVE',reason:'synthetic',authorityDecisionId:d,...(ord?{policyVersionId:ordinaryPolicy,routePolicyDigest:ORDINARY_ROUTE_DIGEST}:{genesisRouteId:genesis.route.id,routePolicyDigest:genesis.route.intent_digest}),version});};
    const stageOf=(req)=>writer.addStage({tenantId:A.T,requestId:req,stageKey:ord?'review.1':'genesis.review',order:ord?1:0,required:2,...(ord?{policyVersionId:ordinaryPolicy}:{genesisRouteId:genesis.route.id})});
    const reg=await writer.requestRegisterDefinition({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:ev.hash,validUntil:new Date(Date.now()+DAY),...(ord?{}:{genesisRoute:genesis.asRoute})});
    const rs=await stageOf(reg.requestId);const r1=await vote(reg.requestId,rs,'rev1',1);await vote(reg.requestId,rs,'rev2',2);
    const definitionId=await writer.registerDefinition({tenantId:A.T,scopeId:A.R,approvalId:r1.decisionId,versionKey:'v'+n+'-'+uuid().slice(0,4),schemaVersion:'fixture.v1',artifactId:ev.artifact,definitionHash:ev.hash,effectiveFrom:new Date()});
    // The database refuses effective_from earlier than the approval's reviewed_at, so the lead time must exceed the time the votes take.
    const effFrom=new Date(Math.ceil((Date.now()+leadMs)/1000)*1000);
    const pr=await writer.requestPublishPolicy({tenantId:A.T,scopeId:A.R,requesterId:P.req,definitionHash:ev.hash,ruleDefinitionId:definitionId,policyKind:'approval_settings:'+v.id,proofId:ev.receipt,
      effectiveFrom:iso(effFrom),effectiveTo,validUntil:new Date(Date.now()+DAY),settings:{versionId:v.id,proposalDigest:v.proposalDigest,actionKey:ACTION},...(ord?{}:{genesisRoute:genesis.asRoute})});
    const ps=await stageOf(pr.requestId);const p1=await vote(pr.requestId,ps,'rev1',1);await vote(pr.requestId,ps,'rev2',2);
    return {ev,definitionId,effFrom,effectiveTo,approvalId:p1.decisionId,proofId:ev.receipt,schemaVersion:'fixture.v1'};
  }
  // Propose params -> reviewed -> published -> adopted. Returns the identifiers. `effectiveTo` bounds the policy window (expiry).
  async function propose_review_publish_adopt(p,{effectiveTo=null,adopt=true}={}){
    const v=await service.propose(tok('owner'),A.T,A.R,ACTION,false,p);
    const {ev,definitionId,effFrom,approvalId,proofId,schemaVersion}=await reviewForPublication(v,{effectiveTo});
    const pub=await rt.life.publishSettings({authorization:tok('publisher'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,settingsVersionId:v.id,approvalId,ruleDefinitionId:definitionId,
      proofId,effectiveFrom:effFrom,effectiveTo,schemaVersion});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    let ad=null;if(adopt)ad=await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:ACTION,publicationId:pub.publicationId});
    if(adopt&&!ordinaryPolicy)ordinaryPolicy=pub.policyVersionId;
    return {v,ev,pub,ad,effFrom,definitionId};
  }
  // ordinary-route review of ONE monetary effect (the approval proof api.enforce_effect validates)
  async function approveEffect({requester='buyer',reviewers=['rev1','rev2'],amount,currency,effectDigest,policyVersionId=ordinaryPolicy}){
    const rq=await writer.requestEffectApproval({tenantId:A.T,scopeId:A.R,requesterId:P[requester],actionKey:ACTION,amount,currency,effectDigest,validUntil:new Date(Date.now()+DAY)});
    const st=await writer.addStage({tenantId:A.T,requestId:rq.requestId,stageKey:'review.1',order:1,required:reviewers.length,policyVersionId});
    let last;for(const [i,by] of reviewers.entries()){const d=await decide(by,'ReviewAction');
      last=await writer.review({tenantId:A.T,requestId:rq.requestId,stageId:st,reviewerId:P[by],decision:'APPROVE',reason:'synthetic',authorityDecisionId:d,policyVersionId,routePolicyDigest:ORDINARY_ROUTE_DIGEST,version:i+1});}
    return {requestId:rq.requestId,state:last.request};
  }
  return {propose_review_publish_adopt,reviewForPublication,approveEffect,decide,get ordinaryPolicy(){return ordinaryPolicy;},set ordinaryPolicy(x){ordinaryPolicy=x;}};
}
