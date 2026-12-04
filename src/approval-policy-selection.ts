// R02 approval_persistence.json: exact action, qualified original policy and
// assignment, mandatory gate first, then scope specificity. This server-side
// selection NEVER returns permission to execute. No defaults or signing keys.
import {isUuid, semanticHash} from './contract.ts';
import {key, nativeEnvelopeRules} from './native-wire.ts';
import {parseApprovalThresholdParameters, type ApprovalThresholdParameters} from './approval-policy.ts';

export type ApprovalScopeKind = 'TENANT'|'ENTITY'|'BUSINESS'|'SITE';
export interface ApprovalScope {readonly kind:ApprovalScopeKind; readonly id:string}
export interface ApprovalSelectionContext {
  readonly tenantId:string; readonly actionKey:string;
  // Current canonical ancestry from trusted server lookup, never the client.
  readonly scopes:readonly ApprovalScope[]; readonly observedAt:string;
  readonly mandatoryReview:boolean;
  readonly subject: {readonly kind:'NONMONETARY'}|{readonly kind:'MONETARY'; readonly amount:string; readonly currency:string};
}
export interface ApprovalPolicyCandidate {
  readonly tenantId:string; readonly scopeId:string; readonly scopeKind:ApprovalScopeKind;
  readonly policyVersionId:string; readonly ruleDefinitionId:string; readonly proofId:string;
  readonly artifactDigest:string; readonly sourceReleaseDigest:string; readonly assignmentDigest:string;
  readonly effectiveFrom:string; readonly effectiveTo:string|null;
  readonly parameters:unknown;
}
// This dependency must independently verify ORIGINAL signed release, typed
// handler certification, rule definition, current native authority, eligible
// assignment and hard denials/revocation at the same locked observation.
// Returning true is NOT implemented by this module. No default is supplied.
export type QualifyApprovalPolicy = (candidate:Readonly<ApprovalPolicyCandidate>, context:Readonly<ApprovalSelectionContext>)=>Promise<boolean>;
const rank:Readonly<Record<ApprovalScopeKind,number>>=Object.freeze({TENANT:0,ENTITY:1,BUSINESS:2,SITE:3});
const same=(a:unknown,b:unknown)=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const digest=nativeEnvelopeRules.payload_hash;
const decimal=(value:unknown):value is string=>typeof value==='string'&&value.length<=36&&/^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/.test(value);
const micros=(s:unknown):bigint=>{if(typeof s!=='string'||! /^(0|-?[1-9][0-9]{0,19})$/.test(s))throw new TypeError('invalid_observation');return BigInt(s);};
const amountUnits=(s:string):bigint=>{const [whole,fraction='']=s.split('.');return BigInt(whole)*100000000n+BigInt(fraction.padEnd(8,'0'));};
type HoldReason='INVALID_CONTEXT'|'NONMONETARY_ROUTE_REQUIRED'|'SOURCE_MISSING'|'UNQUALIFIED_SOURCE'|'SCOPE_CONFLICT'|'MANDATORY_INDEPENDENCE'|'CURRENCY_MISMATCH';
export type ApprovalSelection=Readonly<{status:'HELD';reason:HoldReason}>|Readonly<{
  status:'ROUTE_INPUT_ONLY'; policyVersionId:string; ruleDefinitionId:string; proofId:string;
  scopeId:string; assignmentDigest:string; sourceReleaseDigest:string; parameters:Readonly<ApprovalThresholdParameters>;
  amountRelation:'BELOW'|'EQUAL'|'ABOVE'; mandatoryReview:boolean;
}>;
const hold=(reason:HoldReason):ApprovalSelection=>Object.freeze({status:'HELD',reason});
export async function selectApprovalPolicy(input:ApprovalSelectionContext, rows:readonly ApprovalPolicyCandidate[], qualify?:QualifyApprovalPolicy):Promise<ApprovalSelection>{
  // Snapshots prevent async verification from observing caller mutations.
  try {
    const ctx=structuredClone(input);const candidates=structuredClone(rows);
    if(!isUuid(ctx.tenantId)||!key(ctx.actionKey)||typeof ctx.mandatoryReview!=='boolean'||!Array.isArray(ctx.scopes)||
       !ctx.scopes.length||ctx.scopes.filter(s=>s.kind==='TENANT').length!==1||
       new Set(ctx.scopes.map(s=>s.kind)).size!==ctx.scopes.length||
       ctx.scopes.some(s=>!Object.hasOwn(rank,s.kind)||!isUuid(s.id))||new Set(ctx.scopes.map(s=>s.id.toLowerCase())).size!==ctx.scopes.length||!Array.isArray(candidates))return hold('INVALID_CONTEXT');
    const at=micros(ctx.observedAt);
    // Nonmonetary classification requires its own exact qualified native route.
    // Never inject amount zero or a currency into Option A.
    if(ctx.subject.kind==='NONMONETARY'||ctx.actionKey==='initial_owned_empire_classification')return hold('NONMONETARY_ROUTE_REQUIRED');
    if(ctx.subject.kind!=='MONETARY'||!decimal(ctx.subject.amount)||!/^[A-Z]{3}$/.test(ctx.subject.currency))return hold('INVALID_CONTEXT');
    const eligible:{row:ApprovalPolicyCandidate;params:Readonly<ApprovalThresholdParameters>}[]=[];
    for(const row of candidates){
      // Only exact tenant/current canonical scope can participate. Do not
      // silently reuse an adopted policy from a different tenant.
      if(!same(row.tenantId,ctx.tenantId)||!ctx.scopes.some(s=>s.kind===row.scopeKind&&same(s.id,row.scopeId)))continue;
      const from=micros(row.effectiveFrom),to=row.effectiveTo===null?null:micros(row.effectiveTo);
      if(to!==null&&to<=from)return hold('UNQUALIFIED_SOURCE');
      if(at<from||(to!==null&&at>=to))continue;
      const params=parseApprovalThresholdParameters(row.parameters);
      if(params.action_key!==ctx.actionKey)continue;
      if(![row.policyVersionId,row.ruleDefinitionId,row.proofId].every(isUuid)||![row.artifactDigest,row.sourceReleaseDigest,row.assignmentDigest].every(digest))return hold('UNQUALIFIED_SOURCE');
      eligible.push({row,params});
    }
    if(!eligible.length)return hold('SOURCE_MISSING');
    const bestRank=Math.max(...eligible.map(x=>rank[x.row.scopeKind]));
    const best=eligible.filter(x=>rank[x.row.scopeKind]===bestRank);
    if(best.length!==1)return hold('SCOPE_CONFLICT');
    // A revoked/unqualified higher-specificity source must not silently fall
    // back to a less specific policy. A current hard deny is checked by qualifier.
    const {row,params}=best[0];
    if(ctx.mandatoryReview&&!params.independent)return hold('MANDATORY_INDEPENDENCE');
    if(params.currency!==ctx.subject.currency)return hold('CURRENCY_MISMATCH');
    // Verify a detached snapshot, then return only the original exact pins.
    // Qualifier is private server dependency; never supplied by the wire.
    if(!qualify||(await qualify(structuredClone(row),structuredClone(ctx)))!==true)return hold('UNQUALIFIED_SOURCE');
    const amount=amountUnits(ctx.subject.amount),threshold=amountUnits(params.threshold_amount);
    return Object.freeze({status:'ROUTE_INPUT_ONLY',policyVersionId:row.policyVersionId,ruleDefinitionId:row.ruleDefinitionId,
      proofId:row.proofId,scopeId:row.scopeId,assignmentDigest:row.assignmentDigest,sourceReleaseDigest:row.sourceReleaseDigest,
      parameters:params,amountRelation:amount<threshold?'BELOW':amount===threshold?'EQUAL':'ABOVE',mandatoryReview:ctx.mandatoryReview});
  }catch{return hold('UNQUALIFIED_SOURCE');}
}

// Owner configurable options are explicit proposals, never a default or an
// effective policy. A qualified authority must publish the selected version.
// This is a local DTO for review, NOT a new native wire/schema or persisted ID.
export function prepareApprovalSettingsProposal(input:unknown, basis:Readonly<{policyVersionId:string|null;scopeId:string;actionKey:string;mandatoryReview:boolean;subjectKind:'MONETARY'}>) {
  const b=structuredClone(basis);
  if(b.subjectKind!=='MONETARY'||b.actionKey==='initial_owned_empire_classification'||(b.policyVersionId!==null&&!isUuid(b.policyVersionId))||!isUuid(b.scopeId)||!key(b.actionKey)||typeof b.mandatoryReview!=='boolean')throw new TypeError('invalid_settings_basis');
  const params=parseApprovalThresholdParameters(input);
  if(params.action_key!==b.actionKey||(b.mandatoryReview&&!params.independent))throw new TypeError('invalid_settings_applicability');
  return Object.freeze({status:'NONOPERATIVE_PROPOSAL' as const,basePolicyVersionId:b.policyVersionId,scopeId:b.scopeId,
    parameters:params,proposalDigest:semanticHash({basis:b,parameters:params}),
    consequences:Object.freeze({independent:params.independent,expiryMinutes:params.expiry_minutes,qualificationAgeMinutes:params.qualification_age_minutes,
      monetaryThreshold:params.threshold_amount,currency:params.currency,reviewerRoles:params.reviewer_role_keys}),
    activation:'REQUIRES_QUALIFIED_NATIVE_REVIEW_AND_PUBLICATION' as const});
}
