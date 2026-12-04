// R02 ReviewAction E5/E7/E9, tables 309/310/316/459, Owner A/v1.
// A deterministic, non-authorizing transition calculation for the native
// writer. It consumes only server-observed rows from the SAME locked
// transaction and the independently resolved current policy route. It does
// not look up permissions, authenticate a caller, sign a decision, update
// rows, consume a review-only intent, or authorize provisioning.
import { isUuid } from './contract.ts';
import { key, nativeEnvelopeRules } from './native-wire.ts';
import { classificationIntentVersion, classificationSubjectDigest, classificationSubjectKind,
  validClassificationSubject } from './initial-owned-classification.ts';
import { parseReviewVoteRequest } from './tenant-review.ts';

type StageState = 'PENDING'|'APPROVED'|'REJECTED'|'EXPIRED';
type Decision = 'APPROVE'|'REJECT'|'RETURN'|'ACKNOWLEDGE';
export interface StageRow {
  readonly id: string; readonly tenant_id: string; readonly request_id: string;
  readonly stage_key: string; readonly stage_order: number; readonly required_reviewer_count: number;
  readonly policy_version_id: string; readonly state: StageState;
}
export interface DecisionRow {
  readonly tenant_id: string; readonly request_id: string; readonly stage_assignment_id: string;
  readonly reviewer_id: string; readonly policy_version_id: string; readonly decision: Decision;
  readonly request_payload_digest: string; readonly route_policy_digest: string;
}
export interface LockedClassificationReview {
  readonly request: { readonly id:string; readonly tenant_id:string; readonly scope_id:string;
    readonly version:number; readonly action_key:string; readonly requested_by:string; readonly created_at:string;
    readonly state:string; readonly payload_hash:string; readonly payload:unknown };
  readonly binding: { readonly tenant_id:string; readonly request_id:string; readonly scope_id:string;
    readonly intent_key:string; readonly intent_version:string; readonly mode:string;
    readonly target_direct_version:string|null; readonly intent_payload_digest:string;
    readonly subject_version_digest:string; readonly route_policy_digest:string;
    // Native DB microseconds, not the client occurred_at value.
    readonly valid_until:string };
  readonly stages: readonly StageRow[];
  readonly decisions: readonly DecisionRow[];
}
export interface CurrentRoutePin {
  // These are observed independently qualified native route facts. The route
  // identity is NOT inferred from a stage's policy_version_id or from a vote.
  readonly tenant_id:string; readonly scope_id:string; readonly route_version_id:string;
  readonly route_policy_digest:string;
  readonly stages: readonly Pick<StageRow,'stage_key'|'stage_order'|'required_reviewer_count'|'policy_version_id'>[];
}
export type ReviewTransition = Readonly<{
  request_id:string; stage_assignment_id:string; expected_request_version:number;
  next_request_version:number; reviewer_id:string; decision:Decision;
  // Deliberately not a database state mapping or a completed receipt.
  outcome:'STAGE_PENDING'|'STAGE_QUORUM'|'ALL_STAGES_QUORUM'|'TERMINATE_REJECT'|'TERMINATE_RETURN';
}>;
const same=(a:unknown,b:unknown):boolean=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const digest=nativeEnvelopeRules.payload_hash;
const fail=():never=>{throw new TypeError('review_stage_basis_mismatch');};
const micros=(value:unknown):bigint=>{
  if(typeof value!=='string'||!/^(-?[1-9][0-9]{0,19}|0)$/.test(value)) return fail();
  return BigInt(value);
};
const votes=new Set<Decision>(['APPROVE','REJECT','RETURN','ACKNOWLEDGE']);

export function planInitialOwnedReviewVote(wire:unknown, canonicalReviewerId:string,
  locked:Readonly<LockedClassificationReview>, route:Readonly<CurrentRoutePin>, currentSubjectDigest:string, observedAt:string):ReviewTransition {
  const {envelope,payload:vote}=parseReviewVoteRequest(wire);
  const {request:r,binding:b,stages,decisions}=locked;
  if (!isUuid(canonicalReviewerId)||!isUuid(r.requested_by)||same(canonicalReviewerId,r.requested_by)||
      !same(r.id,vote.request_id)||!same(r.tenant_id,envelope.tenant_id)||!same(r.scope_id,envelope.scope_id)||
      [envelope.entity_id,envelope.business_id,envelope.site_id,envelope.location_id].some(v=>v!==undefined)||
      (envelope.expected_version!==undefined&&envelope.expected_version!==vote.expected_request_version)||
      !integer(r.version)||r.version===Number.MAX_SAFE_INTEGER||r.version!==vote.expected_request_version||
      !['SUBMITTED','RECORDED'].includes(r.state)||r.action_key!==classificationSubjectKind||
      !same(b.tenant_id,r.tenant_id)||!same(b.request_id,r.id)||!same(b.scope_id,r.scope_id)||
      b.intent_key!==classificationSubjectKind||b.intent_version!==classificationIntentVersion||
      b.mode!=='REVIEW_ONLY'||b.target_direct_version!==null||!digest(r.payload_hash)||
      r.payload_hash!==b.intent_payload_digest||vote.request_payload_hash!==r.payload_hash||
      !digest(b.route_policy_digest)||!same(route.tenant_id,r.tenant_id)||!same(route.scope_id,r.scope_id)||
      !same(route.route_version_id,vote.route_version_id)||route.route_policy_digest!==b.route_policy_digest||
      !digest(currentSubjectDigest)||currentSubjectDigest!==b.subject_version_digest||
      micros(observedAt)<micros(r.created_at)||micros(observedAt)>=micros(b.valid_until)) return fail();

  // Table 309 stores the nested action intent; its binding pins its subject.
  // The source-specific digest convention is checked by the native writer;
  // this calculation does not invent a second route/payload digest algorithm.
  const nested=r.payload as {action_key?:unknown;schema_version?:unknown;payload?:unknown}|null;
  if (!nested||typeof nested!=='object'||Array.isArray(nested)||Object.keys(nested).length!==3||
      nested.action_key!==classificationSubjectKind||nested.schema_version!==classificationIntentVersion||
      !validClassificationSubject(nested.payload)||!same(nested.payload.tenant_id,r.tenant_id)||
      !same(nested.payload.root_scope_id,r.scope_id)||classificationSubjectDigest(nested.payload)!==b.subject_version_digest) return fail();
  if(!Array.isArray(stages)||!stages.length||!Array.isArray(decisions)||
      !Array.isArray(route.stages)||route.stages.length!==stages.length) return fail();
  const currentStageKeys=new Set<string>();
  for(const stage of route.stages){
    if(!key(stage.stage_key)||currentStageKeys.has(stage.stage_key)||!integer(stage.stage_order)||
        !integer(stage.required_reviewer_count)||stage.required_reviewer_count===0||!isUuid(stage.policy_version_id)) return fail();
    currentStageKeys.add(stage.stage_key);
  }
  const byId=new Map<string,StageRow>();
  const orders=new Set<number>();const stageKeys=new Set<string>();
  for(const stage of stages){
    if(!isUuid(stage.id)||!same(stage.tenant_id,r.tenant_id)||!same(stage.request_id,r.id)||
        !key(stage.stage_key)||!integer(stage.stage_order)||!integer(stage.required_reviewer_count)||
        stage.required_reviewer_count===0||!isUuid(stage.policy_version_id)||
        !['PENDING','APPROVED','REJECTED','EXPIRED'].includes(stage.state)||
        byId.has(stage.id.toLowerCase())||orders.has(stage.stage_order)||stageKeys.has(stage.stage_key)) return fail();
    const current=route.stages.find(s=>s.stage_key===stage.stage_key);
    if(!current||current.stage_order!==stage.stage_order||current.required_reviewer_count!==stage.required_reviewer_count||
        !same(current.policy_version_id,stage.policy_version_id)) return fail();
    byId.set(stage.id.toLowerCase(),stage);orders.add(stage.stage_order);stageKeys.add(stage.stage_key);
  }
  const active=byId.get(vote.stage_assignment_id.toLowerCase());
  if(!active||active.stage_key!==vote.review_stage_key||active.state!=='PENDING'||
      (envelope.policy_version_id!==undefined&&!same(envelope.policy_version_id,active.policy_version_id))) return fail();
  const history=new Map<string,Map<string,Decision>>();
  for(const d of decisions){
    if(!isUuid(d.stage_assignment_id)||!isUuid(d.reviewer_id)||same(d.reviewer_id,r.requested_by)||
        !same(d.tenant_id,r.tenant_id)||!same(d.request_id,r.id)||!votes.has(d.decision)||
        d.request_payload_digest!==b.intent_payload_digest||d.route_policy_digest!==b.route_policy_digest) return fail();
    const stage=byId.get(d.stage_assignment_id.toLowerCase());
    if(!stage||!same(stage.policy_version_id,d.policy_version_id)) return fail();
    const prior=history.get(stage.id.toLowerCase())??new Map<string,Decision>();
    if(prior.has(d.reviewer_id.toLowerCase())) return fail();
    prior.set(d.reviewer_id.toLowerCase(),d.decision);history.set(stage.id.toLowerCase(),prior);
  }
  let approvals=0;
  for(const stage of stages){
    const prior=history.get(stage.id.toLowerCase())??new Map<string,Decision>();
    const count=[...prior.values()].filter(v=>v==='APPROVE').length;
    if([...prior.values()].some(v=>v==='REJECT'||v==='RETURN')||count>stage.required_reviewer_count) return fail();
    if(stage.stage_order<active.stage_order){
      if(stage.state!=='APPROVED'||count!==stage.required_reviewer_count) return fail();
    } else if(stage.stage_order>active.stage_order){
      if(stage.state!=='PENDING'||prior.size!==0) return fail();
    } else {
      if(count>=stage.required_reviewer_count||prior.has(canonicalReviewerId.toLowerCase())) return fail();
      approvals=count;
    }
  }
  let outcome:ReviewTransition['outcome']='STAGE_PENDING';
  if(vote.decision==='REJECT') outcome='TERMINATE_REJECT';
  else if(vote.decision==='RETURN') outcome='TERMINATE_RETURN';
  else if(vote.decision==='APPROVE'&&approvals+1===active.required_reviewer_count){
    outcome=stages.some(s=>s.stage_order>active.stage_order)?'STAGE_QUORUM':'ALL_STAGES_QUORUM';
  }
  return Object.freeze({request_id:r.id,stage_assignment_id:active.id,expected_request_version:r.version,
    next_request_version:r.version+1,reviewer_id:canonicalReviewerId.toLowerCase(),decision:vote.decision,outcome});
}
