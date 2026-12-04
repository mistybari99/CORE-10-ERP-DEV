// Native genesis coordinator (LOCAL CANDIDATE, unreviewed): turns a VERIFIED signed intent into a pol.genesis_route in one transaction.
//  1. the intent signature is verified against an ACTIVE enrolled trust key bound to the intent actor (never a synthetic key operationally);
//  2. the actor's CURRENT authority decision for 'pol.genesis.intent' is produced natively (iam.scope_decision, guarded by migration 029);
//  3. the verification receipt must be an evidence receipt of the same tenant and scope recording exactly the intent's definition hash;
//  4. the route is inserted; migration 028/031 guards enforce one live route per scope+family, no route after the first policy exists,
//     expiry and replay. Nothing here signs anything or holds a key.
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import {isUuid} from './contract.ts';
import {verifyGenesisIntent} from './signed-intent.ts';
import type {KeyResolver,SignedIntent} from './signed-intent.ts';

const fail=(code:string):never=>{throw new TypeError(code);};
type Q=postgres.Sql|postgres.TransactionSql;

// Current-authority decision production: the principal's single ACTIVE membership in the exact scope, then an ALLOW decision that the
// 029 producer guard re-proves against membership, grant and DENY facts at `at`. A refusal surfaces as the database error.
export async function produceAuthorityDecision(q:Q,i:{tenantId:string;principalId:string;scopeId:string;action:string;at:Date}):Promise<string>{
  if(![i.tenantId,i.principalId,i.scopeId].every(isUuid)||!/^[A-Za-z0-9_.:/-]{1,160}$/.test(i.action))return fail('authority_input_invalid');
  const m=await q`SELECT id FROM iam.membership WHERE tenant_id=${i.tenantId} AND principal_id=${i.principalId} AND scope_id=${i.scopeId} AND state='ACTIVE'
    AND valid_from<=${i.at} AND (valid_to IS NULL OR valid_to>${i.at}) ORDER BY id`;
  if(m.length!==1)return fail('authority_membership_not_unique');
  const id=randomUUID();
  await q`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${id},${i.tenantId},1,${i.at},${i.at},${i.principalId},${m[0].id},${i.scopeId},${i.action},true,'NATIVE_PRODUCER',NULL,${i.at})`;
  return id;
}

export function createGenesisCoordinator(sql:postgres.Sql,resolver:KeyResolver,opts:{allowSynthetic?:boolean;now?:()=>Date}={}){
  const now=opts.now??(()=>new Date());
  return {
    // `verificationReceiptId` is an aud.evidence_receipt recorded through the evidence path for the intent's definition artifact.
    async openRoute(input:{signed:SignedIntent;verificationReceiptId:string}){
      const {signed,verificationReceiptId}=input,i=signed.intent;
      if(!isUuid(verificationReceiptId))return fail('genesis_input_invalid');
      const at=now(),atMicros=String(BigInt(at.getTime())*1000n);
      const verified=await verifyGenesisIntent(resolver,signed,atMicros,{allowSynthetic:opts.allowSynthetic});
      if(!verified)return fail('genesis_intent_unverified');
      return sql.begin(async tx=>{
        const [r]=await tx`SELECT artifact_hash FROM aud.evidence_receipt WHERE tenant_id=${i.tenantId} AND id=${verificationReceiptId} AND scope_id=${i.scopeId}`;
        if(!r||r.artifact_hash!==i.definitionHash)return fail('genesis_receipt_not_bound');
        const decision=await produceAuthorityDecision(tx,{tenantId:i.tenantId,principalId:i.actorId,scopeId:i.scopeId,action:'pol.genesis.intent',at});
        const id=randomUUID();
        await tx`INSERT INTO pol.genesis_route (id,tenant_id,scope_id,family_key,schema_version,route_version,definition_hash,intent_digest,intent_actor_id,authority_decision_id,verification_receipt_id,created_at,expires_at)
          VALUES (${id},${i.tenantId},${i.scopeId},'APPROVAL',${i.schemaVersion},${i.routeVersion},${i.definitionHash},${verified.digest},${i.actorId},${decision},${verificationReceiptId},${at},
            timestamptz 'epoch'+${i.expiresAt}::bigint*interval '1 microsecond')`;
        return {routeId:id,intentDigest:verified.digest,routeVersion:i.routeVersion,keyId:verified.keyId,provenance:verified.provenance};
      });
    },
  };
}
