// The reusable transaction-boundary enforcement contract (CR-B02-MC-CP07 item 3; migration 035, LOCAL CANDIDATE, unreviewed).
//
// How a native module action (future Purchase/Sales/Stock/Accounts writers; none exists in B02) uses it:
//   1. The module's reviewed writer runs ONE transaction. Inside it, BEFORE writing the effect row, it calls `enforce(q, ...)`.
//      The database re-proves the verified subject's CURRENT authority for exactly this action/scope, reads the EFFECTIVE Owner approval
//      settings at its own clock (none => held; ended/expired/unadopted => held), applies the Owner threshold, validates the approval proof for
//      this exact amount/currency/effect digest and policy version, and records an immutable pol.effect_enforcement row.
//   2. The effect row references the returned enforcement id (a foreign key in the module's own table).
//   3. At COMMIT a deferred trigger re-validates authority, settings and approval under the shared authority barrier. If any of them changed in the
//      meantime the whole transaction (effect included) fails with SQLSTATE C1E02 and nothing commits.
//   Revocations/replacements take the exclusive barrier, so they either commit before the check (and are seen) or order after the effect.
// The mandatory-review flag and the effect digest come from the module's own code, never from a client request.
import {createHash} from 'node:crypto';
import type postgres from 'postgres';
import {canonicalJson,isUuid} from './contract.ts';
import {key} from './native-wire.ts';

export class EnforcementHeld extends Error {
  readonly reason:string;
  constructor(reason:string,cause?:unknown){super('enforcement_held:'+reason,{cause});this.name='EnforcementHeld';this.reason=reason;}
}
export interface EnforcementInput {readonly authorization:string;readonly tenantId:string;readonly scopeId:string;readonly actionKey:string;readonly amount:string;readonly currency:string;
  readonly mandatoryReview:boolean;readonly effectDigest:string;readonly approvalRequestId?:string|null}
export interface EnforcementResult {readonly enforcementId:string;readonly outcome:'PERMITTED_BELOW_THRESHOLD'|'PERMITTED_WITH_APPROVAL';readonly settingsVersionId:string;readonly policyVersionId:string;readonly requiresApproval:boolean}

/** The digest the approval request and the enforcement are bound to: sha256 of the canonical JSON of the exact effect. */
export const effectDigest=(effect:unknown):string=>createHash('sha256').update(canonicalJson(effect as never),'utf8').digest('hex');

const map=(e:unknown):never=>{
  const x=e as {code?:string;message?:string};
  if(x?.code==='C1E01')throw new EnforcementHeld(String(x.message).replace(/^enforcement_held:/,''));
  if(x?.code==='C1E02')throw new EnforcementHeld(String(x.message).replace(/^enforcement_revalidation_failed:/,'REVALIDATION_'));
  if(x?.code==='42501')throw new EnforcementHeld('AUTHORITY',e);
  if(x?.code==='23505')throw new EnforcementHeld('EFFECT_ALREADY_ENFORCED');
  throw e;
};

export function createEnforcementContract(verify:(authorization:string)=>Promise<string|null>){
  const check=(i:EnforcementInput)=>{
    if(!isUuid(i.tenantId)||!isUuid(i.scopeId)||!key(i.actionKey)||typeof i.mandatoryReview!=='boolean'||!/^[a-f0-9]{64}$/.test(i.effectDigest)||(i.approvalRequestId!=null&&!isUuid(i.approvalRequestId)))
      throw new EnforcementHeld('INPUT_INVALID');
  };
  /** Call INSIDE the module's own transaction `q`, before writing the effect. */
  async function enforce(q:postgres.TransactionSql,i:EnforcementInput):Promise<EnforcementResult>{
    check(i);
    const subject=typeof i.authorization==='string'&&i.authorization.length?await verify(i.authorization):null;
    if(!subject)throw new EnforcementHeld('UNAUTHENTICATED');
    try{
      const [r]=await q<{enforcement_id:string;outcome:EnforcementResult['outcome'];settings_version_id:string;policy_version_id:string;requires_approval:boolean}[]>`
        SELECT * FROM api.enforce_effect(${subject},${i.tenantId}::uuid,${i.scopeId}::uuid,${i.actionKey}::text,${i.amount}::text,${i.currency}::text,${i.mandatoryReview}::boolean,${i.effectDigest}::text,${i.approvalRequestId??null}::uuid)`;
      return Object.freeze({enforcementId:r.enforcement_id,outcome:r.outcome,settingsVersionId:r.settings_version_id,policyVersionId:r.policy_version_id,requiresApproval:r.requires_approval});
    }catch(e){return map(e);}
  }
  /** Convenience: one transaction = enforcement + the module's effect + the commit-time revalidation. Any failure rolls the effect back. */
  async function withEnforcement<T>(sql:postgres.Sql,i:EnforcementInput,effect:(q:postgres.TransactionSql,enforcement:EnforcementResult)=>Promise<T>):Promise<T>{
    try{return await sql.begin(async q=>effect(q,await enforce(q,i)));}catch(e){return e instanceof EnforcementHeld?Promise.reject(e):map(e);}
  }
  return {enforce,withEnforcement};
}
