// Private A/v1 candidate coordinator. The native root/receipt/state codec and
// real qualified SQL store remain separate mandatory dependencies. No HTTP
// route, signer, platform grant, held-capability activation or migration here.
import {isUuid,semanticHash} from './contract.ts';
import {key,nativeEnvelopeRules} from './native-wire.ts';
import {parseProvisionTenant} from './provision-tenant.ts';
import {buildInitialOwnedClassificationSubject,classificationSubjectDigest,type ReservedTenantRoot} from './initial-owned-classification.ts';
import type {VerifiedOwnedMembership} from './owned-portfolio.ts';

type Wire=ReturnType<typeof parseProvisionTenant>;
interface BootstrapBasis {
  readonly actorId:string; readonly authorityDecisionId:string;
  readonly activationReviewId:string; readonly requestDigest:string;
  readonly authorityRevisionDigest:string; readonly observedAt:string; readonly validUntil:string;
}
export interface OwnedRootReservation {
  readonly root:ReservedTenantRoot; readonly ownerPrincipalId:string;
  readonly setupKey:string; readonly requestDigest:string;
}
export interface OwnedApplicationBasis extends BootstrapBasis {
  readonly custody:VerifiedOwnedMembership;
  readonly nativeReview:{readonly decisionId:string;readonly tenantId:string;readonly scopeId:string;
    readonly requesterId:string;readonly reviewerId:string;readonly subjectDigest:string;
    readonly routeDigest:string;readonly policyVersionId:string;readonly sourceReleaseDigest:string;readonly assignmentDigest:string};
  // Exact current server-approved capability list, after qualified canonical
  // profile/pack applicability and all four held-lane/dependency exclusions.
  readonly capabilities:readonly string[]; readonly capabilityEvidenceDigest:string;
}
export interface OwnedProvisioningRecord {
  readonly receiptId:string; readonly classId:string; readonly auditId:string;
  readonly tenantId:string; readonly scopeId:string; readonly actorId:string;
  readonly ownerPrincipalId:string; readonly setupKey:string; readonly idempotencyKey:string; readonly requestDigest:string;
  readonly tenantClass:'OWNED_EMPIRE'; readonly reviewId:string; readonly membershipId:string;
  readonly entitlements:readonly {readonly id:string;readonly tenantId:string;readonly scopeId:string;
    readonly source:'OWNED_FULL';readonly membershipId:string;readonly capabilityKey:string;readonly planVersionId:null}[];
}
export interface OwnedProvisioningTx {
  // Must serialize on canonical bootstrap identity and root; reservation,
  // first class, receipt and entitlement writes must use the same native locks.
  lockBootstrap(ownerPrincipalId:string,setupKey:string):Promise<void>;
  readReservation(ownerPrincipalId:string,setupKey:string):Promise<OwnedRootReservation|null>;
  reserveRoot(wire:Wire,basis:Readonly<BootstrapBasis>):Promise<OwnedRootReservation>;
  readCompleted(tenantId:string):Promise<OwnedProvisioningRecord|null>;
  hasClass(tenantId:string):Promise<boolean>;
  applyOwned(wire:Wire,reservation:Readonly<OwnedRootReservation>,basis:Readonly<OwnedApplicationBasis>):Promise<OwnedProvisioningRecord>;
}
export interface OwnedProvisioningStore {transaction<T>(work:(tx:OwnedProvisioningTx)=>Promise<T>):Promise<T>}
export interface OwnedProvisioningQualification {
  // Independent verified platform bootstrap and activation review, current
  // authorization and exact request. No self-appointed actor/authority source.
  bootstrap(tx:OwnedProvisioningTx,authorization:string,wire:Wire):Promise<BootstrapBasis|null>;
  revalidateReservation(tx:OwnedProvisioningTx,basis:Readonly<BootstrapBasis>,reservation:Readonly<OwnedRootReservation>):Promise<boolean>;
  // Independently qualified custody, exact native same-tenant signed review
  // including all stages/current authority, current source and entitlement list.
  application(tx:OwnedProvisioningTx,authorization:string,wire:Wire,reservation:Readonly<OwnedRootReservation>):Promise<OwnedApplicationBasis|null>;
  // Recheck current proof and actual persisted class, entitlement, audit and
  // native completed receipt before commit. No transaction may partially apply.
  revalidateApplication(tx:OwnedProvisioningTx,basis:Readonly<OwnedApplicationBasis>,record:Readonly<OwnedProvisioningRecord>):Promise<boolean>;
}
const same=(a:unknown,b:unknown)=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const digest=nativeEnvelopeRules.payload_hash;
const fail=():never=>{throw new TypeError('owned_provisioning_held');};
const micros=(s:unknown):bigint=>{if(typeof s!=='string'||! /^(0|-?[1-9][0-9]{0,19})$/.test(s))return fail();return BigInt(s);};
const heldCapabilities=new Set(['A-01.01','E-10.02','G-02.05','I-06.07']);
function wireDigest(w:Wire){return semanticHash({envelope:w.envelope,payload:w.payload});}
function checkBootstrap<T extends BootstrapBasis>(value:T|null,w:Wire):T{
  if(!value)return fail();const b=structuredClone(value);
  if(!isUuid(b.actorId)||!isUuid(b.authorityDecisionId)||!same(b.activationReviewId,w.payload.activation_review_id)||
     b.requestDigest!==wireDigest(w)||!digest(b.authorityRevisionDigest)||micros(b.observedAt)>=micros(b.validUntil))return fail();
  return b;
}
function checkReservation(value:OwnedRootReservation|null,w:Wire):OwnedRootReservation{
  if(!value)return fail();const r=structuredClone(value),root=r.root;
  if(!same(r.ownerPrincipalId,w.payload.owner_principal_id)||r.setupKey!==w.payload.setup_key||r.requestDigest!==wireDigest(w)||
     !isUuid(root.id)||!isUuid(root.tenant_id)||root.scope_kind!=='TENANT'||root.entity_id!==null||root.business_id!==null||
     root.site_id!==null||root.location_id!==null)return fail();return r;
}
function checkApplication(value:OwnedApplicationBasis|null,w:Wire,r:OwnedRootReservation):OwnedApplicationBasis{
  const b=checkBootstrap(value,w),v=b.nativeReview;
  const subject=buildInitialOwnedClassificationSubject({envelope:w.envelope,payload:w.payload},r.root,b.custody);
  if(!isUuid(b.custody.root_record_id)||micros(b.custody.observed_at)>micros(b.observedAt)||!same(v.tenantId,r.root.tenant_id)||!same(v.scopeId,r.root.id)||!isUuid(v.decisionId)||!isUuid(v.requesterId)||
     !isUuid(v.reviewerId)||same(v.requesterId,v.reviewerId)||same(v.decisionId,b.activationReviewId)||
     v.subjectDigest!==classificationSubjectDigest(subject)||!isUuid(v.policyVersionId)||
     ![v.routeDigest,v.sourceReleaseDigest,v.assignmentDigest,b.capabilityEvidenceDigest].every(digest)||
     !Array.isArray(b.capabilities)||new Set(b.capabilities).size!==b.capabilities.length||
     b.capabilities.some(c=>!key(c)||heldCapabilities.has(c)))return fail();
  return b;
}
function checkRecord(value:OwnedProvisioningRecord,w:Wire,r:OwnedRootReservation,b:OwnedApplicationBasis):OwnedProvisioningRecord{
  const x=structuredClone(value),root=r.root;
  if(![x.receiptId,x.classId,x.auditId].every(isUuid)||!same(x.tenantId,root.tenant_id)||!same(x.scopeId,root.id)||
     !same(x.actorId,b.actorId)||!same(x.ownerPrincipalId,w.payload.owner_principal_id)||x.setupKey!==w.payload.setup_key||
     x.idempotencyKey!==w.envelope.idempotency_key||x.requestDigest!==wireDigest(w)||x.tenantClass!=='OWNED_EMPIRE'||
     !same(x.reviewId,b.nativeReview.decisionId)||!same(x.membershipId,b.custody.membership_id)||
     !Array.isArray(x.entitlements)||x.entitlements.length!==b.capabilities.length||
     new Set(x.entitlements.map(e=>e.id.toLowerCase())).size!==x.entitlements.length||
     new Set(x.entitlements.map(e=>e.capabilityKey)).size!==x.entitlements.length||
     x.entitlements.some(e=>!isUuid(e.id)||!same(e.tenantId,root.tenant_id)||!same(e.scopeId,root.id)||
       e.source!=='OWNED_FULL'||e.planVersionId!==null||!same(e.membershipId,b.custody.membership_id)||!b.capabilities.includes(e.capabilityKey)))return fail();
  return Object.freeze({...x,entitlements:Object.freeze(x.entitlements.map(e=>Object.freeze(e)))});
}
export function createOwnedProvisioningCoordinator(store:OwnedProvisioningStore,qualification?:OwnedProvisioningQualification){
  return {
    async reserve(input:unknown,authorization:string):Promise<OwnedRootReservation>{
      if(!qualification||typeof authorization!=='string'||!authorization.length)return fail();
      const w=parseProvisionTenant(structuredClone(input));if(w.payload.tenant_class!=='OWNED_EMPIRE')return fail();
      return store.transaction(async tx=>{
        await tx.lockBootstrap(w.payload.owner_principal_id,w.payload.setup_key);
        const b=checkBootstrap(await qualification.bootstrap(tx,authorization,w),w);
        const existing=await tx.readReservation(w.payload.owner_principal_id,w.payload.setup_key);
        const r=checkReservation(existing??await tx.reserveRoot(w,structuredClone(b)),w);
        // New reservation cannot pretend first classification already happened.
        if(!existing&&(await tx.hasClass(r.root.tenant_id)||await tx.readCompleted(r.root.tenant_id)))return fail();
        if((await qualification.revalidateReservation(tx,b,r))!==true)return fail();return r;
      });
    },
    async apply(input:unknown,authorization:string):Promise<OwnedProvisioningRecord>{
      if(!qualification||typeof authorization!=='string'||!authorization.length)return fail();
      const w=parseProvisionTenant(structuredClone(input));if(w.payload.tenant_class!=='OWNED_EMPIRE')return fail();
      return store.transaction(async tx=>{
        await tx.lockBootstrap(w.payload.owner_principal_id,w.payload.setup_key);
        const r=checkReservation(await tx.readReservation(w.payload.owner_principal_id,w.payload.setup_key),w);
        const b=checkApplication(await qualification.application(tx,authorization,w,structuredClone(r)),w,r);
        const existing=await tx.readCompleted(r.root.tenant_id);
        if(!existing&&await tx.hasClass(r.root.tenant_id))return fail();
        const record=checkRecord(existing??await tx.applyOwned(w,structuredClone(r),structuredClone(b)),w,r,b);
        const reread=await tx.readCompleted(r.root.tenant_id);
        if(!reread||semanticHash(reread)!==semanticHash(record)||!(await tx.hasClass(r.root.tenant_id))||
           (await qualification.revalidateApplication(tx,b,record))!==true)return fail();return record;
      });
    }
  };
}
