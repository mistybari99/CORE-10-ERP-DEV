// Selected R02 CFG-07 origination/adopt_guard. Private source qualification
// before any assignment, not a policy producer. The original signed native
// format, eligible source rules, live authority and certified handler are
// supplied only by independently qualified server dependencies.
import {createHash} from 'node:crypto';
import {isUuid,semanticHash} from './contract.ts';
import {key,nativeEnvelopeRules} from './native-wire.ts';
import {parseApprovalParameterArtifact,parseAdoptWorkshopRelease} from './approval-policy.ts';
import {parseR2ApprovalDefinitionReviewIntent} from './tenant-review.ts';
const same=(a:unknown,b:unknown)=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const digest=nativeEnvelopeRules.payload_hash;
const fail=():never=>{throw new TypeError('approval_origin_held');};
// Exact pre-effect registration review binding. The approval UUID is read
// from the qualified native receipt, not generated here or trusted from wire.
export function bindR2ReviewedRegistration(intentWire:unknown,applyPayload:unknown,approval:Readonly<{
  decisionId:string; tenantId:string; scopeId:string; intentDigest:string;
}>,intentDigestCodec?:(intent:unknown)=>string){
  const intent=parseR2ApprovalDefinitionReviewIntent(intentWire),original=intent.payload.requested_payload.payload;
  if(!applyPayload||typeof applyPayload!=='object'||Array.isArray(applyPayload)||Object.getPrototypeOf(applyPayload)!==Object.prototype)return fail();
  const {approval_id,...normalized}=structuredClone(applyPayload as Record<string,unknown>);
  if(!same(approval_id,approval.decisionId)||!same(approval.tenantId,intent.envelope.tenant_id)||!same(approval.scopeId,intent.envelope.scope_id)||
     semanticHash(normalized)!==semanticHash(original)||!intentDigestCodec||!digest(approval.intentDigest)||approval.intentDigest!==intentDigestCodec(intent.payload.requested_payload))return fail();
  // Binding is not approval verification; the writer must independently
  // verify signed, current same-tenant proof and exact native digest codec.
  return Object.freeze({status:'BOUND_PAYLOAD_ONLY' as const,payload:Object.freeze({...original,approval_id:approval.decisionId})});
}
export interface OriginalApprovalRelease {
  readonly releaseId:string;readonly sourceTenantId:string;readonly sourceScopeId:string;
  readonly originalPolicyVersionId:string;readonly ruleDefinitionId:string;readonly originalApprovalId:string;
  readonly originalProofId:string;readonly publisherId:string;readonly handlerKey:string;
  readonly schemaVersion:string;readonly handlerCertificationDigest:string;readonly originalReleaseDigest:string;
  readonly parameterArtifactDigest:string;readonly parameterBytes:Uint8Array;
  readonly originalSignedBytes:Uint8Array;
}
export interface ApprovalAdoptionTrust {
  // Verifies the exact original signed bytes, source eligibility and original
  // native definition/PublishPolicy/review/proof lineage; current qualified
  // publisher, certified compatible handler, scope and business assignment;
  // distinct current adopter authority and actual independent test receipt.
  qualify(source:Readonly<OriginalApprovalRelease>,target:Readonly<{
    tenantId:string;scopeId:string;testReceiptId:string;effectiveFrom:string;adopterId:string;
  }>):Promise<{assignmentDigest:string;currentAuthorityDigest:string}|null>;
}
export async function qualifyApprovalAdoption(wire:unknown,source:OriginalApprovalRelease,canonicalAdopterId:string,trust?:ApprovalAdoptionTrust){
  if(!trust||!isUuid(canonicalAdopterId))return fail();const w=parseAdoptWorkshopRelease(wire),s=structuredClone(source);
  if(!same(w.payload.release_id,s.releaseId)||![s.sourceTenantId,s.sourceScopeId,s.originalPolicyVersionId,s.ruleDefinitionId,s.originalApprovalId,s.originalProofId,s.publisherId].every(isUuid)||
     !key(s.handlerKey)||!key(s.schemaVersion)||![s.handlerCertificationDigest,s.originalReleaseDigest,s.parameterArtifactDigest].every(digest)||
     !(s.originalSignedBytes instanceof Uint8Array)||!s.originalSignedBytes.length||s.originalSignedBytes.length>4*1024*1024||
     !(s.parameterBytes instanceof Uint8Array)||!s.parameterBytes.length||s.parameterBytes.length>4*1024*1024||
     createHash('sha256').update(s.originalSignedBytes).digest('hex')!==s.originalReleaseDigest)return fail();
  const params=parseApprovalParameterArtifact(s.parameterBytes,s.parameterArtifactDigest);
  const target={tenantId:w.envelope.tenant_id,scopeId:w.envelope.scope_id,testReceiptId:w.payload.test_receipt_id,effectiveFrom:w.payload.effective_from,adopterId:canonicalAdopterId};
  const qualified=await trust.qualify(structuredClone(s),Object.freeze({...target}));
  if(!qualified||![qualified.assignmentDigest,qualified.currentAuthorityDigest].every(digest))return fail();
  // Never mint a rule_definition_id or treat the source tenant's decision as
  // an approval in the adopter tenant. Only retain immutable original lineage.
  return Object.freeze({status:'QUALIFIED_ORIGIN_INPUT_ONLY' as const,target:Object.freeze(target),parameters:params,
    original:Object.freeze({releaseId:s.releaseId,sourceTenantId:s.sourceTenantId,sourceScopeId:s.sourceScopeId,
      policyVersionId:s.originalPolicyVersionId,ruleDefinitionId:s.ruleDefinitionId,releaseDigest:s.originalReleaseDigest}),
    assignmentDigest:qualified.assignmentDigest,currentAuthorityDigest:qualified.currentAuthorityDigest});
}
