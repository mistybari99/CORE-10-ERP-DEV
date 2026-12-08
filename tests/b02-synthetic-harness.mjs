// Shared B02 synthetic harness (SYNTHETIC data, throwaway databases only; every guard enabled, nothing written with triggers off).
// The real restricted-role pipeline that
//   * puts an approval-settings policy in force at a tenant root (Owner genesis route -> independent review -> register -> publish -> adopt), so the
//     tenant root has an ordinary review route whose policy carries a reviewer count (M041), and
//   * configures the support lifecycle mode D1 (migration 042) through its own ConfigureSupportLifecycle request, independent review and apply.
// Member keys (`who`) must be members of the tenant world (tests/lib-settings-flow.mjs world()).
import {randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {settingsArtifactBytes} from '../src/approval-settings.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {decideFor,hex,DAY} from './lib-settings-flow.mjs';

export const ROUTE_ROLES=Object.freeze({owner:'owner',req:'req',sign:'sign',publisher:'publisher',adopter:'adopter',reviewers:Object.freeze(['rev1','rev2'])});

export function supportHarness({admin,rt,service,seedEvidence,tok,P,A,who=ROUTE_ROLES}){
  const granted=new Set();
  const grant=async(k,action)=>{if(granted.has(k+'|'+action))return;granted.add(k+'|'+action);await A.grant(k,action);};
  const vote=(k,requestId)=>rt.life.castReview({authorization:tok(k),tenantId:A.T,requestId,decision:'APPROVE',reason:'synthetic review'});
  const decide=decideFor(admin,A,P);
  // One MONETARY action's approval settings with `quorum` reviewers, published and adopted at the tenant root: the ordinary review route there.
  async function routePolicy({quorum=2,action='fixture.route.policy'}={}){
    for(const a of [K.READ,K.PROPOSE,K.REGISTER_ACTION])await grant(who.owner,a);
    await grant(who.publisher,K.PUBLISH);await grant(who.adopter,K.ADOPT);await grant(who.sign,'pol.genesis.intent');
    for(const k of who.reviewers)await grant(k,'ReviewAction');
    await grant(who.req,'RegisterRuleDefinition');await grant(who.req,'PublishPolicy');
    await rt.life.registerActionSubject({authorization:tok(who.owner),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
    const params={action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,
      qualification_age_minutes:5,required_reviewer_count:quorum};
    const v=await service.propose(tok(who.owner),A.T,A.R,action,false,params);
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'route-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(ev.hash!==v.artifactHash)throw new Error('artifact hash mismatch');
    // The Owner-ceremony precondition of the first policy (not an approval: every request, stage and vote under it is still reviewed).
    const dSign=await decide(who.sign,'pol.genesis.intent');
    await admin`INSERT INTO pol.genesis_route ${admin({id:uuid(),tenant_id:A.T,scope_id:A.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',
      definition_hash:ev.hash,intent_digest:hex('d'),intent_actor_id:P[who.sign],authority_decision_id:dSign,verification_receipt_id:ev.receipt,
      created_at:new Date(Date.now()-3600_000),expires_at:new Date(Date.now()+DAY)})}`;
    const base={tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,authorization:tok(who.req)};
    const approve=async id=>{let last;for(const k of who.reviewers.slice(0,quorum))last=await vote(k,id);return last;};
    const reg=await rt.life.requestDefinitionRegistration({...base,reviewUntil:new Date(Date.now()+DAY)});
    const r=await approve(reg.requestId);
    const def=await rt.life.registerDefinition({authorization:tok(who.req),tenantId:A.T,scopeId:A.R,approvalId:r.decisionId,versionKey:'route-'+uuid().slice(0,6),
      schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+3000)/1000)*1000);
    const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:new Date(Date.now()+DAY)});
    const p=await approve(prq.requestId);
    const pub=await rt.life.publishSettings({authorization:tok(who.publisher),tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,approvalId:p.decisionId,
      ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1'});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    await rt.life.adopt({authorization:tok(who.adopter),tenantId:A.T,scopeId:A.R,actionKey:action,publicationId:pub.publicationId});
    return {policyVersionId:pub.policyVersionId,quorum};
  }
  // ConfigureSupportLifecycle: request by `configurer`, independent approval by `reviewers`, apply by the requester. Returns the applied version.
  async function configure(mode,{configurer=who.owner,reviewers=who.reviewers}={}){
    await grant(configurer,'ConfigureSupportLifecycle');
    for(const k of reviewers)await grant(k,'ReviewAction');
    const rq=await rt.life.requestSupportLifecycle({authorization:tok(configurer),tenantId:A.T,scopeId:A.R,mode,reviewUntil:new Date(Date.now()+DAY)});
    for(const k of reviewers)await vote(k,rq.requestId);
    return rt.life.applySupportLifecycle({authorization:tok(configurer),tenantId:A.T,scopeId:A.R,requestId:rq.requestId});
  }
  return {routePolicy,configure,vote,grant};
}
