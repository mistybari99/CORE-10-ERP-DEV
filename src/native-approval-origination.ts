// Private APPROVAL origination lifecycle coordinator (LOCAL CANDIDATE, unreviewed, no route, no SQL writer).
// ORIGINATE -> REGISTER -> PUBLISH -> ADOPT, then verifyCurrent for each use. Every step is fail-closed:
//  * the store must be one real atomic transaction with command locks and optimistic version CAS;
//  * signed release/authority/proof/handler qualification is a separate trusted dependency that is never
//    wire-supplied, and nothing here mints a policy version, rule definition, approval, proof or authority;
//  * stages cannot be skipped, repeated or reordered; adoption needs a distinct current authority;
//  * the policy (maximum qualification age) comes from Owner-configured settings and is absent => held.
// The PostgreSQL side is intentionally NOT implemented: the native first-creation producers of
// pol.registered_definition / pol.policy_version / publication proof do not exist (see the amendment note),
// and the 022/013 holds stay in force. Tests use a synthetic in-memory transactional store only.
import {isUuid,semanticHash} from './contract.ts';
import {nativeEnvelopeRules} from './native-wire.ts';
import type {ApprovalPolicyCandidate,ApprovalSelectionContext,QualifyApprovalPolicy} from './approval-policy-selection.ts';

export type OriginStep='ORIGINATE'|'REGISTER'|'PUBLISH'|'ADOPT';
export type OriginStage='ORIGINATED'|'REGISTERED'|'PUBLISHED'|'ADOPTED';
const next:Readonly<Record<OriginStep,{from:OriginStage|null;to:OriginStage}>>=Object.freeze({
  ORIGINATE:{from:null,to:'ORIGINATED'},REGISTER:{from:'ORIGINATED',to:'REGISTERED'},
  PUBLISH:{from:'REGISTERED',to:'PUBLISHED'},ADOPT:{from:'PUBLISHED',to:'ADOPTED'}});
export interface OriginationPolicy {
  // Owner-configured, versioned. No default exists; missing/invalid means every step is held.
  readonly policyVersionId:string; readonly settingsDigest:string; readonly maxQualificationAgeMicros:string;
}
export interface OriginQualifiedBasis {
  readonly step:OriginStep; readonly actorId:string; readonly tenantId:string; readonly scopeId:string;
  readonly releaseId:string; readonly commandDigest:string; readonly authorityDecisionId:string;
  readonly releaseDigest:string; readonly evidenceDigest:string; // reviewed registration / publication proof / assignment digest
  readonly observedAt:string; readonly validUntil:string;
}
export interface OriginRecord {
  readonly id:string; readonly tenantId:string; readonly scopeId:string; readonly releaseId:string;
  readonly stage:OriginStage; readonly version:number; readonly releaseDigest:string;
  readonly actors:Readonly<Record<OriginStep,string|null>>; readonly evidence:Readonly<Record<OriginStep,string|null>>;
}
export interface OriginReceipt {
  readonly receiptId:string; readonly recordId:string; readonly step:OriginStep; readonly actorId:string; readonly tenantId:string;
  readonly idempotencyKey:string; readonly commandDigest:string; readonly resultVersion:number;
}
export interface OriginTx {
  lockCommand(tenantId:string,step:OriginStep,idempotencyKey:string):Promise<void>;
  readReceipt(tenantId:string,step:OriginStep,idempotencyKey:string):Promise<OriginReceipt|null>;
  lockRecord(tenantId:string,releaseId:string):Promise<OriginRecord|null>;
  // Persist the transition and its receipt atomically; CAS on expectedVersion (null for ORIGINATE).
  persist(step:OriginStep,basis:Readonly<OriginQualifiedBasis>,expectedVersion:number|null,idempotencyKey:string):Promise<{record:OriginRecord;receipt:OriginReceipt}>;
}
export interface OriginStore {transaction<T>(work:(tx:OriginTx)=>Promise<T>):Promise<T>;}
export interface OriginQualification {
  policy(tx:OriginTx,tenantId:string):Promise<OriginationPolicy|null>;
  // Verify signed release/authority/proof/handler/assignment for THIS step; return null when anything is missing.
  qualify(tx:OriginTx,authorization:string,step:OriginStep,wire:unknown,record:Readonly<OriginRecord>|null):Promise<OriginQualifiedBasis|null>;
  revalidate(tx:OriginTx,basis:Readonly<OriginQualifiedBasis>,record:Readonly<OriginRecord>):Promise<boolean>;
  // Current-authority check used at every policy use (not only at publication time).
  current(tx:OriginTx,record:Readonly<OriginRecord>,observedAt:string):Promise<{currentAuthorityDigest:string;checkedAt:string}|null>;
}
const same=(a:unknown,b:unknown)=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const digest=nativeEnvelopeRules.payload_hash;
const fail=():never=>{throw new TypeError('approval_origination_held');};
const micros=(s:unknown):bigint=>{if(typeof s!=='string'||!/^(0|-?[1-9][0-9]{0,19})$/.test(s))return fail();return BigInt(s);};
const policyOk=(p:OriginationPolicy|null):OriginationPolicy=>{
  if(!p||!isUuid(p.policyVersionId)||!digest(p.settingsDigest)||micros(p.maxQualificationAgeMicros)<=0n)return fail();return p;};
function checkBasis(b:OriginQualifiedBasis|null,step:OriginStep,tenantId:string,scopeId:string,releaseId:string,commandDigest:string,record:OriginRecord|null,policy:OriginationPolicy):OriginQualifiedBasis{
  if(!b)return fail();const c=structuredClone(b);
  if(c.step!==step||!same(c.tenantId,tenantId)||!same(c.scopeId,scopeId)||!same(c.releaseId,releaseId)||c.commandDigest!==commandDigest||
     !isUuid(c.actorId)||!isUuid(c.authorityDecisionId)||!digest(c.releaseDigest)||!digest(c.evidenceDigest)||
     micros(c.observedAt)>=micros(c.validUntil)||micros(c.validUntil)-micros(c.observedAt)>micros(policy.maxQualificationAgeMicros))return fail();
  if(record&&(!same(record.tenantId,c.tenantId)||!same(record.scopeId,c.scopeId)||record.releaseDigest!==c.releaseDigest))return fail();
  // Maker-checker: the adopter must be a distinct current authority from the publisher.
  if(step==='ADOPT'&&record&&same(record.actors.PUBLISH,c.actorId))return fail();
  return c;
}
function checkRecord(r:OriginRecord,b:OriginQualifiedBasis,step:OriginStep,expectedVersion:number|null){
  if(!r||!isUuid(r.id)||!same(r.tenantId,b.tenantId)||!same(r.scopeId,b.scopeId)||!same(r.releaseId,b.releaseId)||r.releaseDigest!==b.releaseDigest||
     r.stage!==next[step].to||r.version!==(expectedVersion===null?1:expectedVersion+1)||!same(r.actors[step],b.actorId)||r.evidence[step]!==b.evidenceDigest)return fail();
}
function checkReceipt(rc:OriginReceipt,r:OriginRecord,b:OriginQualifiedBasis,key:string){
  if(!isUuid(rc.receiptId)||!same(rc.recordId,r.id)||rc.step!==b.step||!same(rc.actorId,b.actorId)||!same(rc.tenantId,b.tenantId)||
     rc.idempotencyKey!==key||rc.commandDigest!==b.commandDigest||rc.resultVersion!==r.version)return fail();
}
export interface OriginStepRequest {
  readonly wire:unknown; readonly tenantId:string; readonly scopeId:string; readonly releaseId:string; readonly idempotencyKey:string;
}
export function createApprovalOriginationCoordinator(store:OriginStore,qualification?:OriginQualification){
  async function advance(step:OriginStep,req:OriginStepRequest,authorization:string):Promise<OriginReceipt>{
    if(!qualification||typeof authorization!=='string'||!authorization.length||!isUuid(req.tenantId)||!isUuid(req.scopeId)||!isUuid(req.releaseId)||
       typeof req.idempotencyKey!=='string'||!req.idempotencyKey)return fail();
    const wire=structuredClone(req.wire),commandDigest=semanticHash(wire);
    return store.transaction(async tx=>{
      const policy=policyOk(await qualification.policy(tx,req.tenantId));
      await tx.lockCommand(req.tenantId,step,req.idempotencyKey);
      const record=await tx.lockRecord(req.tenantId,req.releaseId);
      const basis=checkBasis(await qualification.qualify(tx,authorization,step,wire,record?structuredClone(record):null),step,req.tenantId,req.scopeId,req.releaseId,commandDigest,record,policy);
      const old=await tx.readReceipt(req.tenantId,step,req.idempotencyKey);
      if(old){ // replay: identical command only, still authority-checked and revalidated, never a second write
        if(!record||old.commandDigest!==commandDigest||old.idempotencyKey!==req.idempotencyKey||!same(old.actorId,basis.actorId)||!same(old.recordId,record.id))return fail();
        if((await qualification.revalidate(tx,basis,record))!==true)return fail();return old;}
      const t=next[step];
      if(t.from===null?record!==null:(!record||record.stage!==t.from))return fail();
      const expected=record?record.version:null;
      const {record:after,receipt}=await tx.persist(step,structuredClone(basis),expected,req.idempotencyKey);
      checkRecord(after,basis,step,expected);checkReceipt(receipt,after,basis,req.idempotencyKey);
      const locked=await tx.lockRecord(req.tenantId,req.releaseId);
      if(!locked||semanticHash(locked)!==semanticHash(after))return fail();
      if(record){for(const s of ['ORIGINATE','REGISTER','PUBLISH','ADOPT'] as OriginStep[]){ // earlier stages are immutable
        if(record.actors[s]!==null&&(after.actors[s]!==record.actors[s]||after.evidence[s]!==record.evidence[s]))return fail();}}
      if((await qualification.revalidate(tx,basis,after))!==true)return fail();
      return receipt;
    });
  }
  return {
    originate:(r:OriginStepRequest,a:string)=>advance('ORIGINATE',r,a),
    register:(r:OriginStepRequest,a:string)=>advance('REGISTER',r,a),
    publish:(r:OriginStepRequest,a:string)=>advance('PUBLISH',r,a),
    adopt:(r:OriginStepRequest,a:string)=>advance('ADOPT',r,a),
    // Current-authority verification for one use; never a grant to execute.
    async verifyCurrent(tenantId:string,releaseId:string,observedAt:string):Promise<Readonly<{status:'CURRENT_QUALIFIED';record:OriginRecord;currentAuthorityDigest:string}>|Readonly<{status:'HELD'}>>{
      try{
        if(!qualification||!isUuid(tenantId)||!isUuid(releaseId))return Object.freeze({status:'HELD' as const});
        return await store.transaction(async tx=>{
          const policy=policyOk(await qualification.policy(tx,tenantId));
          const record=await tx.lockRecord(tenantId,releaseId);
          if(!record||record.stage!=='ADOPTED'||!same(record.tenantId,tenantId))return fail();
          const cur=await qualification.current(tx,structuredClone(record),observedAt);
          if(!cur||!digest(cur.currentAuthorityDigest)||micros(observedAt)-micros(cur.checkedAt)>micros(policy.maxQualificationAgeMicros)||micros(cur.checkedAt)>micros(observedAt))return fail();
          return Object.freeze({status:'CURRENT_QUALIFIED' as const,record:Object.freeze(structuredClone(record)),currentAuthorityDigest:cur.currentAuthorityDigest});
        });
      }catch{return Object.freeze({status:'HELD' as const});}
    }
  };
}
// Bridge into selectApprovalPolicy: a candidate qualifies only when its release is ADOPTED in the same tenant and
// authority is currently verified for the observed time. The coordinator's answer is the sole input; no default.
export function approvalQualifierFor(coordinator:ReturnType<typeof createApprovalOriginationCoordinator>,
  releaseOf:(candidate:Readonly<ApprovalPolicyCandidate>)=>string|null):QualifyApprovalPolicy{
  return async(candidate,context:Readonly<ApprovalSelectionContext>)=>{
    const releaseId=releaseOf(candidate);if(!releaseId)return false;
    const r=await coordinator.verifyCurrent(context.tenantId,releaseId,context.observedAt);
    return r.status==='CURRENT_QUALIFIED'&&same(r.record.tenantId,candidate.tenantId)&&same(r.record.scopeId,candidate.scopeId);
  };
}
