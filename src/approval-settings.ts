// Owner-configurable approval settings (CR-B02-OWNER-CONFIGURABLE-OPTIONS-20261204-01). LOCAL CANDIDATE, private
// service, no HTTP route and no client-accessible write path. It records versioned, hash-chained, audited PROPOSALS only.
// A proposal is never an effective policy: effectiveness comes solely from native publication + adoption + current authority
// (native-approval-origination.ts) and is checked through an injected callback. No default value of any kind exists:
// amounts, currencies, reviewer roles and expiries are Owner-entered custom values; only the independence flag has a
// recommended option (Option A: independent same-tenant review) and one alternative that is refused where review is mandatory.
import {canonicalJson,isUuid,semanticHash} from './contract.ts';
import {key,nativeEnvelopeRules} from './native-wire.ts';
import {parseApprovalThresholdParameters,type ApprovalThresholdParameters} from './approval-policy.ts';
import {prepareApprovalSettingsProposal} from './approval-policy-selection.ts';

export type SettingsFieldKey=keyof ApprovalThresholdParameters;
export interface SettingsOption {readonly id:string; readonly value:unknown; readonly kind:'RECOMMENDED'|'ALTERNATIVE'}
export interface SettingsField {readonly field:SettingsFieldKey; readonly options:readonly SettingsOption[]; readonly custom:boolean; readonly required:true}
// Static, value-free catalog. Presentation text lives in web/locales.json (Bangla, English, Eng-Bng).
export function approvalSettingsCatalog(mandatoryReview:boolean):readonly SettingsField[]{
  const independent:SettingsOption[]=[{id:'independent.required',value:true,kind:'RECOMMENDED'}];
  if(!mandatoryReview)independent.push({id:'independent.not_required',value:false,kind:'ALTERNATIVE'});
  const custom=(field:SettingsFieldKey):SettingsField=>Object.freeze({field,options:Object.freeze([]),custom:true,required:true as const});
  return Object.freeze([
    Object.freeze({field:'independent' as const,options:Object.freeze(independent.map(o=>Object.freeze(o))),custom:false,required:true as const}),
    custom('threshold_amount'),custom('currency'),custom('reviewer_role_keys'),custom('required_reviewer_count'),custom('expiry_minutes'),custom('qualification_age_minutes')]);
}
// The canonical artifact a reviewed registration/publication must carry for exactly these parameters.
export const settingsArtifactBytes=(parameters:Readonly<ApprovalThresholdParameters>):Buffer=>Buffer.from(canonicalJson({kind:'approval-settings-artifact.v1',parameters}),'utf8');
export const settingsArtifactHash=(parameters:Readonly<ApprovalThresholdParameters>):string=>semanticHash({kind:'approval-settings-artifact.v1',parameters});
export type SettingsState='PROPOSED'|'WITHDRAWN';
export interface SettingsVersion {
  readonly id:string; readonly tenantId:string; readonly scopeId:string; readonly actionKey:string; readonly versionNo:number;
  readonly state:SettingsState; readonly supersedesId:string|null; readonly priorChain:string|null; readonly chain:string;
  readonly proposalDigest:string; readonly artifactHash:string; readonly parameters:Readonly<ApprovalThresholdParameters>; readonly basePolicyVersionId:string|null;
  readonly actorId:string; readonly authorityDecisionId:string; readonly at:string;
}
export interface SettingsAudit {readonly id:string; readonly versionId:string; readonly event:'PROPOSED'|'WITHDRAWN'; readonly actorId:string; readonly at:string; readonly chain:string}
export interface SettingsTx {
  lock(tenantId:string,scopeId:string,actionKey:string):Promise<void>;
  versions(tenantId:string,scopeId:string,actionKey:string):Promise<readonly SettingsVersion[]>; // ordered by versionNo
  append(version:SettingsVersion,audit:SettingsAudit):Promise<void>; // atomic, append-only, unique (scope,action,versionNo)
  // Ids of the versions of this scope/action that already have a publication. A published version is never withdrawn (end it by revoke/suspend).
  published(tenantId:string,scopeId:string,actionKey:string):Promise<readonly string[]>;
  newId():string;
  // Authoritative server state for THIS scope/action at the observation instant: registered subject kind and the currently effective policy.
  derive(tenantId:string,scopeId:string,actionKey:string,atMicros:string):Promise<{subjectKind:'MONETARY'|'NONMONETARY'|null;baseId:string|null}>;
  // The open transaction, when the store has one, so authority is produced and revalidated in the SAME transaction as the write.
  readonly q?:unknown;
}
// `access` carries the caller's authorization so a restricted store can bind every database call to the verified subject; superuser stores ignore it.
export interface SettingsStore {transaction<T>(work:(tx:SettingsTx)=>Promise<T>,access?:{readonly authorization:string}):Promise<T>;}
export type SettingsOperation='PROPOSE'|'WITHDRAW'|'READ'|'PUBLISH'|'ADOPT'|'REGISTER_ACTION';
export interface SettingsAuthority {
  // Trusted server dependency: current signed Owner authority for this tenant/scope and operation. Never wire-supplied.
  authorize(authorization:string,tenantId:string,scopeId:string,operation:SettingsOperation,q?:unknown):Promise<{actorId:string;authorityDecisionId:string;observedAt:string}|null>;
}
export type SettingsStatus='SETUP_REQUIRED'|'PROPOSED'|'EFFECTIVE';
const fail=():never=>{throw new TypeError('approval_settings_held');};
const micros=(s:unknown):bigint=>{if(typeof s!=='string'||!/^(0|-?[1-9][0-9]{0,19})$/.test(s))return fail();return BigInt(s);};
const same=(a:unknown,b:unknown)=>isUuid(a)&&isUuid(b)&&a.toLowerCase()===b.toLowerCase();
const chainOf=(prior:string|null,v:Pick<SettingsVersion,'proposalDigest'|'artifactHash'|'state'|'actorId'|'at'|'versionNo'|'parameters'|'basePolicyVersionId'|'authorityDecisionId'|'supersedesId'>)=>
  semanticHash({prior,proposal:v.proposalDigest,artifact:v.artifactHash,state:v.state,actor:v.actorId,at:v.at,no:v.versionNo,parameters:v.parameters,base:v.basePolicyVersionId,authority:v.authorityDecisionId,supersedes:v.supersedesId});
// Verifies the append-only chain; any gap, reorder, edit or foreign row holds the whole scope.
export function verifySettingsChain(rows:readonly SettingsVersion[]):boolean{
  let prior:string|null=null;
  for(let i=0;i<rows.length;i++){const r=rows[i];
    if(r.versionNo!==i+1||r.priorChain!==prior||r.chain!==chainOf(prior,r)||!nativeEnvelopeRules.payload_hash(r.chain))return false;prior=r.chain;}
  return true;
}
export function createApprovalSettingsService(store:SettingsStore,authority?:SettingsAuthority){
  const ctx=(tenantId:string,scopeId:string,actionKey:string)=>{if(!isUuid(tenantId)||!isUuid(scopeId)||!key(actionKey))fail();};
  async function write(operation:'PROPOSE'|'WITHDRAW',authorization:string,tenantId:string,scopeId:string,actionKey:string,build:(rows:readonly SettingsVersion[],derived:{subjectKind:'MONETARY'|'NONMONETARY'|null;baseId:string|null;published:ReadonlySet<string>})=>{state:SettingsState;digest:string;artifact:string;parameters:Readonly<ApprovalThresholdParameters>;base:string|null}){
    if(!authority||typeof authorization!=='string'||!authorization.length)return fail();ctx(tenantId,scopeId,actionKey);
    return store.transaction(async tx=>{
      await tx.lock(tenantId,scopeId,actionKey);
      const rows=await tx.versions(tenantId,scopeId,actionKey);
      if(!verifySettingsChain(rows)||rows.some(r=>!same(r.tenantId,tenantId)||!same(r.scopeId,scopeId)||r.actionKey!==actionKey))return fail();
      const who=await authority.authorize(authorization,tenantId,scopeId,operation,tx.q);
      if(!who||!isUuid(who.actorId)||!isUuid(who.authorityDecisionId)||micros(who.observedAt)<=0n)return fail();
      const last=rows.at(-1)??null;if(last&&micros(who.observedAt)<micros(last.at))return fail();
      const derived=await tx.derive(tenantId,scopeId,actionKey,who.observedAt);
      const published=new Set(await tx.published(tenantId,scopeId,actionKey));
      const b=build(rows,{...derived,published});
      const v:SettingsVersion={id:tx.newId(),tenantId,scopeId,actionKey,versionNo:(last?.versionNo??0)+1,state:b.state,supersedesId:last?.id??null,priorChain:last?.chain??null,chain:'',
        proposalDigest:b.digest,artifactHash:b.artifact,parameters:b.parameters,basePolicyVersionId:b.base,actorId:who.actorId,authorityDecisionId:who.authorityDecisionId,at:who.observedAt};
      const sealed=Object.freeze({...v,chain:chainOf(v.priorChain,v)});
      const audit:SettingsAudit=Object.freeze({id:tx.newId(),versionId:sealed.id,event:b.state,actorId:sealed.actorId,at:sealed.at,chain:sealed.chain});
      await tx.append(sealed,audit);
      const after=await tx.versions(tenantId,scopeId,actionKey); // readback inside the same transaction
      if(!verifySettingsChain(after)||after.length!==rows.length+1||after.at(-1)?.chain!==sealed.chain)return fail();
      return sealed;
    },{authorization});
  }
  return {
    catalog:approvalSettingsCatalog,
    // Structured custom values are validated by the same parser the policy selector uses; unknown/missing fields are rejected.
    propose(authorization:string,tenantId:string,scopeId:string,actionKey:string,mandatoryReview:boolean,input:unknown){
      return write('PROPOSE',authorization,tenantId,scopeId,actionKey,(rows,derived)=>{
        // Subject kind and base policy come from authoritative server state, never a constant or null.
        if(derived.subjectKind!=='MONETARY')return fail();
        const p=prepareApprovalSettingsProposal(input,{policyVersionId:derived.baseId,scopeId,actionKey,mandatoryReview,subjectKind:derived.subjectKind});
        const open=[...rows].reverse().find(r=>r.state==='PROPOSED');
        if(open&&open.proposalDigest===p.proposalDigest)return fail(); // identical open proposal: no churn
        return {state:'PROPOSED' as const,digest:p.proposalDigest,artifact:settingsArtifactHash(p.parameters),parameters:p.parameters,base:p.basePolicyVersionId};});
    },
    withdraw(authorization:string,tenantId:string,scopeId:string,actionKey:string){
      return write('WITHDRAW',authorization,tenantId,scopeId,actionKey,(rows,{published})=>{
        const last=rows.at(-1);if(!last||last.state!=='PROPOSED'||published.has(last.id))return fail(); // a published version is never withdrawn
        return {state:'WITHDRAWN' as const,digest:last.proposalDigest,artifact:last.artifactHash,parameters:last.parameters,base:last.basePolicyVersionId};});
    },
    // Reads are tenant-private: current signed authority for READ on this tenant/scope is required before anything is returned.
    async authorizeRead(authorization:string,tenantId:string,scopeId:string,actionKey:string):Promise<boolean>{
      try{if(!authority||typeof authorization!=='string'||!authorization.length)return false;ctx(tenantId,scopeId,actionKey);
        const who=await authority.authorize(authorization,tenantId,scopeId,'READ');
        return !!who&&isUuid(who.actorId)&&isUuid(who.authorityDecisionId)&&micros(who.observedAt)>0n;
      }catch{return false;}
    },
    // Read-only history and audit. Chain failure or a foreign row reports HELD data, never partial history.
    async history(tenantId:string,scopeId:string,actionKey:string,authorization?:string):Promise<Readonly<{status:'OK';versions:readonly SettingsVersion[]}>|Readonly<{status:'HELD'}>>{
      try{ctx(tenantId,scopeId,actionKey);
        const rows=await store.transaction(tx=>tx.versions(tenantId,scopeId,actionKey),authorization?{authorization}:undefined);
        if(!verifySettingsChain(rows)||rows.some(r=>!same(r.tenantId,tenantId)||!same(r.scopeId,scopeId)||r.actionKey!==actionKey))return Object.freeze({status:'HELD' as const});
        return Object.freeze({status:'OK' as const,versions:Object.freeze(rows.map(r=>Object.freeze(structuredClone(r))))});
      }catch{return Object.freeze({status:'HELD' as const});}
    },
    // SETUP_REQUIRED until a proposal exists; PROPOSED until native publication+adoption+current authority is verified.
    // `isEffective` is injected from the origination coordinator; this service can never declare a proposal effective itself.
    async status(tenantId:string,scopeId:string,actionKey:string,isEffective?:(v:Readonly<SettingsVersion>)=>Promise<boolean>,authorization?:string):Promise<SettingsStatus>{
      const h=await this.history(tenantId,scopeId,actionKey,authorization);
      if(h.status!=='OK')return 'SETUP_REQUIRED';
      // EFFECTIVE iff some proposal that was not withdrawn is proven effective (publication + adoption + current authority) by the injected check.
      // A later pending proposal never disables an adopted one; withdrawing the open proposal never removes an adopted one.
      const withdrawn=new Set(h.versions.filter(v=>v.state==='WITHDRAWN').map(v=>v.supersedesId));
      if(isEffective)for(const v of [...h.versions].reverse()){
        if(v.state!=='PROPOSED'||withdrawn.has(v.id))continue;
        try{if((await isEffective(v))===true)return 'EFFECTIVE';}catch{/* held */}
      }
      const open=h.versions.at(-1);
      if(!open||open.state!=='PROPOSED')return 'SETUP_REQUIRED';
      return 'PROPOSED';
    }
  };
}

// Effectiveness is never decided here. This adapter lets the route/status ask the origination coordinator whether the
// release backing a settings version is ADOPTED, same-tenant, fresh and currently authorized (verifyCurrent).
// `releaseOf` maps a version to its published release (null => no release => never effective). No mapping is invented.
export function effectivenessFrom(coordinator:{verifyCurrent(tenantId:string,releaseId:string,observedAt:string):Promise<{status:string}>},
  releaseOf:(v:Readonly<SettingsVersion>)=>string|null,now:()=>string):(v:Readonly<SettingsVersion>)=>Promise<boolean>{
  return async v=>{const release=releaseOf(v);if(!release||!isUuid(release))return false;
    return (await coordinator.verifyCurrent(v.tenantId,release,now())).status==='CURRENT_QUALIFIED';};
}
