// Private A/v1 transaction coordinator. No HTTP route or writer admission.
// The store must supply a real atomic transaction with locks and a qualified
// native receipt writer. Source/current authority proof is a separate trusted
// dependency; neither client wire nor a syntactically valid vote can supply it.
import {isUuid,semanticHash} from './contract.ts';
import {key,nativeEnvelopeRules} from './native-wire.ts';
import {classificationIntentVersion,classificationSubjectDigest,classificationSubjectKind,
  type InitialOwnedClassificationSubject} from './initial-owned-classification.ts';
import {parseInitialOwnedClassificationReviewIntent,parseReviewVoteRequest} from './tenant-review.ts';
import {planInitialOwnedReviewVote,type CurrentRoutePin,type LockedClassificationReview,type ReviewTransition} from './review-stage.ts';

type RequestWire=ReturnType<typeof parseInitialOwnedClassificationReviewIntent>;
type VoteWire=ReturnType<typeof parseReviewVoteRequest>;
type Action='RequestAction'|'ReviewAction';
export interface ReviewQualifiedBasis {
  readonly actorId:string; readonly tenantId:string; readonly scopeId:string;
  readonly action:Action; readonly commandDigest:string; readonly authorityDecisionId:string;
  readonly subject:Readonly<InitialOwnedClassificationSubject>; readonly route:Readonly<CurrentRoutePin>;
  readonly sourceReleaseDigest:string; readonly assignmentDigest:string;
  readonly intentPayloadDigest:string; readonly observedAt:string; readonly validUntil:string;
}
// Internal persistence receipt reference, not a new public response contract.
// Its native source must be verified by the adapter in the locked transaction.
export interface ReviewRecordedRef {
  readonly receiptId:string; readonly requestId:string; readonly actorId:string; readonly tenantId:string;
  readonly scopeId:string; readonly action:Action; readonly idempotencyKey:string; readonly commandDigest:string;
  readonly subjectDigest:string; readonly routeDigest:string;
  readonly resultVersion:number; readonly effectRefs:readonly never[];
}
export interface ReviewTransaction {
  // Lock exact command idempotency key and its tenant scope; reject a competing
  // canonical principal/command rather than exposing another actor's receipt.
  lockCommand(tenantId:string,action:Action,idempotencyKey:string):Promise<void>;
  readReceipt(tenantId:string,action:Action,idempotencyKey:string):Promise<ReviewRecordedRef|null>;
  lockReview(tenantId:string,scopeId:string,requestId:string):Promise<LockedClassificationReview|null>;
  // These operations must persist native rows, CAS/immutable basis, and the
  // no-effect receipt atomically using the selected native state/receipt codec.
  // The old blanket SQL holds are not removed here.
  createReview(wire:RequestWire,basis:Readonly<ReviewQualifiedBasis>):Promise<ReviewRecordedRef>;
  appendVote(wire:VoteWire,basis:Readonly<ReviewQualifiedBasis>,plan:ReviewTransition):Promise<ReviewRecordedRef>;
}
export interface ReviewTransactionStore {
  transaction<T>(work:(tx:ReviewTransaction)=>Promise<T>):Promise<T>;
}
export interface NativeReviewQualification {
  // Verify signed native IAM authority, exact current tenant/root, role and
  // hard denial/revocation, independently qualified policy/source/assignment,
  // server reconstructed subject, route/stages, time and source digest codec.
  // On a vote, independently verify historical decisions/stage authority too.
  // This MUST be a private trusted server dependency, not wire-supplied facts.
  qualify(tx:ReviewTransaction,authorization:string,action:Action,wire:unknown,
    locked:Readonly<LockedClassificationReview>|null):Promise<ReviewQualifiedBasis|null>;
  // Revalidate all qualified current facts and actual persisted row/receipt
  // semantics before transaction commit. Returns false on expiry/revocation,
  // mapping disagreement, partial writes or any missing native proof.
  revalidate(tx:ReviewTransaction,basis:Readonly<ReviewQualifiedBasis>,record:Readonly<ReviewRecordedRef>):Promise<boolean>;
}
const same=(a:unknown,b:unknown)=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const digest=nativeEnvelopeRules.payload_hash;
const fail=():never=>{throw new TypeError('native_review_held');};
const micros=(s:unknown):bigint=>{if(typeof s!=='string'||! /^(0|-?[1-9][0-9]{0,19})$/.test(s))return fail();return BigInt(s);};
function validatedBasis(value:ReviewQualifiedBasis|null,action:Action,wire:RequestWire|VoteWire):ReviewQualifiedBasis{
  if(!value)return fail();
  const b=structuredClone(value),e=wire.envelope;
  if(!isUuid(b.actorId)||!isUuid(b.authorityDecisionId)||b.action!==action||
     !same(b.tenantId,e.tenant_id)||!same(b.scopeId,e.scope_id)||b.commandDigest!==semanticHash(wire)||
     ![b.sourceReleaseDigest,b.assignmentDigest,b.intentPayloadDigest,b.route.route_policy_digest].every(digest)||
     !same(b.subject.tenant_id,b.tenantId)||!same(b.subject.root_scope_id,b.scopeId)||
     !same(b.route.tenant_id,b.tenantId)||!same(b.route.scope_id,b.scopeId)||!isUuid(b.route.route_version_id)||
     micros(b.observedAt)>=micros(b.validUntil)||!Array.isArray(b.route.stages)||!b.route.stages.length)return fail();
  classificationSubjectDigest(b.subject);
  const orders=new Set<number>(),keys=new Set<string>();
  for(const s of b.route.stages){if(!key(s.stage_key)||!Number.isSafeInteger(s.stage_order)||s.stage_order<0||
    !Number.isSafeInteger(s.required_reviewer_count)||s.required_reviewer_count<1||!isUuid(s.policy_version_id)||
    orders.has(s.stage_order)||keys.has(s.stage_key))return fail();orders.add(s.stage_order);keys.add(s.stage_key);}
  return b;
}
function verifyRecord(record:ReviewRecordedRef,b:ReviewQualifiedBasis,wire:RequestWire|VoteWire,requestId?:string):ReviewRecordedRef{
  const e=wire.envelope,r=structuredClone(record);
  if(!isUuid(r.receiptId)||!isUuid(r.requestId)||(requestId!==undefined&&!same(r.requestId,requestId))||
     !same(r.actorId,b.actorId)||!same(r.tenantId,b.tenantId)||!same(r.scopeId,b.scopeId)||r.action!==b.action||
     r.idempotencyKey!==e.idempotency_key||r.commandDigest!==b.commandDigest||
     r.subjectDigest!==classificationSubjectDigest(b.subject)||r.routeDigest!==b.route.route_policy_digest||
     !Number.isSafeInteger(r.resultVersion)||r.resultVersion<0||!Array.isArray(r.effectRefs)||r.effectRefs.length!==0)return fail();
  return Object.freeze({...r,effectRefs:Object.freeze([])});
}
function validateCreated(locked:LockedClassificationReview|null,b:ReviewQualifiedBasis,wire:RequestWire,r:ReviewRecordedRef){
  if(!locked)return fail();const {request:q,binding:v,stages,decisions}=locked;
  if(!same(q.id,r.requestId)||!same(q.tenant_id,b.tenantId)||!same(q.scope_id,b.scopeId)||!same(q.requested_by,b.actorId)||
     q.action_key!==classificationSubjectKind||q.version!==r.resultVersion||!['SUBMITTED','RECORDED'].includes(q.state)||
     q.payload_hash!==b.intentPayloadDigest||semanticHash(q.payload)!==semanticHash(wire.payload.requested_payload)||
     !same(v.tenant_id,b.tenantId)||!same(v.request_id,q.id)||!same(v.scope_id,b.scopeId)||v.intent_key!==classificationSubjectKind||
     v.intent_version!==classificationIntentVersion||v.mode!=='REVIEW_ONLY'||v.target_direct_version!==null||
     v.intent_payload_digest!==b.intentPayloadDigest||v.subject_version_digest!==classificationSubjectDigest(b.subject)||
     v.route_policy_digest!==b.route.route_policy_digest||v.valid_until!==b.validUntil||micros(q.created_at)>micros(b.observedAt)||
     decisions.length!==0||stages.length!==b.route.stages.length||new Set(stages.map(s=>s.id.toLowerCase())).size!==stages.length||
     new Set(stages.map(s=>s.stage_key)).size!==stages.length)return fail();
  for(const s of stages){const p=b.route.stages.find(x=>x.stage_key===s.stage_key);if(!p||!isUuid(s.id)||!same(s.tenant_id,b.tenantId)||
    !same(s.request_id,q.id)||s.state!=='PENDING'||p.stage_order!==s.stage_order||p.required_reviewer_count!==s.required_reviewer_count||
    !same(p.policy_version_id,s.policy_version_id))return fail();}
}
export function createNativeReviewCoordinator(store:ReviewTransactionStore,qualification?:NativeReviewQualification){
  return {
    async request(wire:unknown,authorization:string):Promise<ReviewRecordedRef>{
      if(!qualification||typeof authorization!=='string'||!authorization.length)return fail();
      const raw=structuredClone(wire);
      return store.transaction(async tx=>{
        const proof=await qualification.qualify(tx,authorization,'RequestAction',structuredClone(raw),null);
        if(!proof)return fail();
        const parsed=parseInitialOwnedClassificationReviewIntent(raw,proof.subject),e=parsed.envelope;
        const basis=validatedBasis(proof,'RequestAction',parsed);
        await tx.lockCommand(e.tenant_id,e.action,e.idempotency_key);
        const old=await tx.readReceipt(e.tenant_id,e.action,e.idempotency_key);
        if(old){const r=verifyRecord(old,basis,parsed);const current=await tx.lockReview(basis.tenantId,basis.scopeId,r.requestId);
          if(!current||!same(current.request.id,r.requestId)||!same(current.request.tenant_id,basis.tenantId)||!same(current.request.scope_id,basis.scopeId)||
             !same(current.request.requested_by,basis.actorId)||current.binding.intent_payload_digest!==basis.intentPayloadDigest||
             current.binding.subject_version_digest!==r.subjectDigest||current.binding.route_policy_digest!==r.routeDigest||
             (await qualification.revalidate(tx,basis,r))!==true)return fail();return r;}
        const r=verifyRecord(await tx.createReview(parsed,structuredClone(basis)),basis,parsed);
        validateCreated(await tx.lockReview(basis.tenantId,basis.scopeId,r.requestId),basis,parsed,r);
        if((await qualification.revalidate(tx,basis,r))!==true)return fail();return r;
      });
    },
    async vote(wire:unknown,authorization:string):Promise<ReviewRecordedRef>{
      if(!qualification||typeof authorization!=='string'||!authorization.length)return fail();
      const parsed=parseReviewVoteRequest(structuredClone(wire)),e=parsed.envelope;
      return store.transaction(async tx=>{
        await tx.lockCommand(e.tenant_id,e.action,e.idempotency_key);
        const locked=await tx.lockReview(e.tenant_id,e.scope_id,parsed.payload.request_id);
        if(!locked)return fail();
        const before=structuredClone(locked);
        if(!same(before.request.tenant_id,e.tenant_id)||!same(before.request.scope_id,e.scope_id)||!same(before.request.id,parsed.payload.request_id))return fail();
        const basis=validatedBasis(await qualification.qualify(tx,authorization,'ReviewAction',parsed,structuredClone(before)),'ReviewAction',parsed);
        if(same(basis.actorId,before.request.requested_by)||!same(basis.route.route_version_id,parsed.payload.route_version_id)||basis.intentPayloadDigest!==before.binding.intent_payload_digest||
           basis.validUntil!==before.binding.valid_until||basis.route.route_policy_digest!==before.binding.route_policy_digest||
           classificationSubjectDigest(basis.subject)!==before.binding.subject_version_digest)return fail();
        const old=await tx.readReceipt(e.tenant_id,e.action,e.idempotency_key);
        if(old){const r=verifyRecord(old,basis,parsed,parsed.payload.request_id);if((await qualification.revalidate(tx,basis,r))!==true)return fail();return r;}
        const plan=planInitialOwnedReviewVote(parsed,basis.actorId,before,basis.route,classificationSubjectDigest(basis.subject),basis.observedAt);
        const r=verifyRecord(await tx.appendVote(parsed,structuredClone(basis),plan),basis,parsed,plan.request_id);
        if(r.resultVersion!==plan.next_request_version)return fail();
        const after=await tx.lockReview(basis.tenantId,basis.scopeId,plan.request_id);
        if(!after||!same(after.request.id,plan.request_id)||after.request.version!==plan.next_request_version||
           semanticHash(after.binding)!==semanticHash(before.binding)||after.decisions.length!==before.decisions.length+1||
           before.decisions.some(d=>!after.decisions.some(a=>semanticHash(a)===semanticHash(d))))return fail();
        const stableRequest=(r:LockedClassificationReview['request'])=>{const {version,state,...rest}=r;return semanticHash(rest);};
        if(stableRequest(after.request)!==stableRequest(before.request)||after.stages.length!==before.stages.length)return fail();
        for(const stage of before.stages){const current=after.stages.find(s=>same(s.id,stage.id));
          if(!current)return fail();const {state:oldState,...oldPins}=stage,{state:newState,...newPins}=current;
          if(semanticHash(oldPins)!==semanticHash(newPins)||(!same(stage.id,plan.stage_assignment_id)&&oldState!==newState))return fail();
          if(same(stage.id,plan.stage_assignment_id)&&((plan.outcome==='STAGE_PENDING'&&newState!=='PENDING')||
            (['STAGE_QUORUM','ALL_STAGES_QUORUM'].includes(plan.outcome)&&newState!=='APPROVED')))return fail();}
        const added=after.decisions.filter(d=>same(d.reviewer_id,plan.reviewer_id)&&same(d.stage_assignment_id,plan.stage_assignment_id));
        if(added.length!==1||added[0].decision!==plan.decision||!same(added[0].policy_version_id,before.stages.find(s=>same(s.id,plan.stage_assignment_id))?.policy_version_id)||!same(added[0].tenant_id,basis.tenantId)||
           !same(added[0].request_id,plan.request_id)||added[0].request_payload_digest!==basis.intentPayloadDigest||
           added[0].route_policy_digest!==basis.route.route_policy_digest)return fail();
        // Qualified adapter validates exact stage/state, immutable request basis,
        // signed authority decision linkage and native receipt/audit readback.
        if((await qualification.revalidate(tx,basis,r))!==true)return fail();return r;
      });
    }
  };
}
