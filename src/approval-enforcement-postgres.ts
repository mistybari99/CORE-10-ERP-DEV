// Actual enforcement of EFFECTIVE Owner approval settings (LOCAL CANDIDATE, unreviewed). Fails closed: no effective settings
// (never published, never adopted, withdrawn, expired, publisher/adopter authority lost, other tenant/scope/action/currency) => HELD.
// A saved or merely published proposal never produces a requirement. The qualification age is the Owner-entered setting; it bounds how
// stale the evaluation instant may be relative to the moment authority was re-proved. No default exists.
import {selectApprovalPolicy,type ApprovalPolicyCandidate,type ApprovalScope} from './approval-policy-selection.ts';
import {parseApprovalThresholdParameters,maxQualificationAgeMicros} from './approval-policy.ts';
import type {EffectiveSettings} from './settings-lifecycle-postgres.ts';
// Any effective-settings source (superuser lifecycle or the restricted runtime bound to one caller): the evaluator holds no database handle of its own.
export interface EffectiveSource {effective(tenantId:string,scopeId:string,actionKey:string,at:Date|null):Promise<EffectiveSettings|null>}

export type EnforcementDecision=Readonly<{decision:'HELD';reason:string}>|Readonly<{
  decision:'REVIEW_REQUIRED'|'NO_REVIEW_BELOW_THRESHOLD';policyVersionId:string;assignmentDigest:string;proposalDigest:string;
  requirement:Readonly<{independent:boolean;reviewerRoleKeys:readonly string[];expiryMinutes:number;qualificationAgeMinutes:number}>}>;
const held=(reason:string):EnforcementDecision=>Object.freeze({decision:'HELD',reason});
const stamp=(d:Date)=>String(BigInt(d.getTime())*1000n);

export function createApprovalEnforcer(settings:EffectiveSource,clock:()=>Date=()=>new Date()){
  return {
    async evaluate(i:{tenantId:string;scopes:readonly ApprovalScope[];actionKey:string;mandatoryReview:boolean;amount:string;currency:string;at?:Date}):Promise<EnforcementDecision>{
      try{
        const now=clock(),at=i.at??now;
        const candidates:ApprovalPolicyCandidate[]=[];
        const evaluated=new Map<string,Awaited<ReturnType<typeof settings.effective>>>();
        for(const s of i.scopes){
          const e=await settings.effective(i.tenantId,s.id,i.actionKey,at);
          evaluated.set(s.id,e);
          if(!e)continue;
          candidates.push({tenantId:i.tenantId,scopeId:s.id,scopeKind:s.kind,policyVersionId:e.policyVersionId,ruleDefinitionId:e.ruleDefinitionId,proofId:e.proofId,
            artifactDigest:e.artifactDigest,sourceReleaseDigest:e.proposalDigest,assignmentDigest:e.assignmentDigest,effectiveFrom:stamp(e.effectiveFrom),
            effectiveTo:e.effectiveTo?stamp(e.effectiveTo):null,parameters:e.parameters});
        }
        // Qualify = the candidate is STILL the effective settings for that scope at this instant (current publisher + adopter authority).
        const qualify=async(c:Readonly<ApprovalPolicyCandidate>)=>{
          const again=await settings.effective(i.tenantId,c.scopeId,i.actionKey,null);
          return !!again&&again.policyVersionId===c.policyVersionId&&again.assignmentDigest===c.assignmentDigest;
        };
        const sel=await selectApprovalPolicy({tenantId:i.tenantId,actionKey:i.actionKey,scopes:i.scopes,observedAt:stamp(at),mandatoryReview:i.mandatoryReview,
          subject:{kind:'MONETARY',amount:i.amount,currency:i.currency}},candidates,qualify);
        if(sel.status==='HELD')return held(sel.reason);
        const p=parseApprovalThresholdParameters(sel.parameters);
        // Owner-configured qualification age: the evaluation instant may not be older than it (authority was re-proved just now).
        if(BigInt(stamp(now))-BigInt(stamp(at))>BigInt(maxQualificationAgeMicros(p)))return held('STALE_EVALUATION');
        const requirement=Object.freeze({independent:p.independent||i.mandatoryReview,reviewerRoleKeys:Object.freeze([...p.reviewer_role_keys]),expiryMinutes:p.expiry_minutes,qualificationAgeMinutes:p.qualification_age_minutes});
        const review=i.mandatoryReview||sel.amountRelation!=='BELOW';
        return Object.freeze({decision:review?'REVIEW_REQUIRED' as const:'NO_REVIEW_BELOW_THRESHOLD' as const,policyVersionId:sel.policyVersionId,
          assignmentDigest:sel.assignmentDigest,proposalDigest:sel.sourceReleaseDigest,requirement});
      }catch{return held('UNAVAILABLE');}
    },
  };
}
