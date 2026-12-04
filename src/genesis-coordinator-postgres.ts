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
        // Atomic revalidation (CP06 R3): the signature was verified outside this transaction, so everything it relied on is re-proved HERE, under the
        // same advisory lock the trust service takes for enrollment/revocation, and bound into the route row. A revocation that lands first makes this
        // fail; one that lands after is a later, separately recorded event.
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-key|'+verified.keyId},0))`;
        const live=BigInt(Date.now())*1000n;
        if(live>=BigInt(i.expiresAt))return fail('genesis_intent_expired');
        const [k]=await tx<{id:string;principal_id:string;provenance:string;active:boolean;head:string|null}[]>`
          SELECT k.id,k.principal_id,k.provenance,sas.platform_trust_key_active(k.key_id,clock_timestamp()) AS active,
                 (SELECT e.chain FROM sas.platform_trust_key_event e WHERE e.key_ref=k.id ORDER BY e.seq DESC LIMIT 1) AS head
            FROM sas.platform_trust_key k WHERE k.key_id=${verified.keyId}`;
        if(!k||!k.active||!k.head||k.principal_id!==i.actorId)return fail('genesis_key_not_current');
        if(k.provenance!==verified.provenance||(k.provenance==='SYNTHETIC_TEST'&&!opts.allowSynthetic))return fail('genesis_key_not_current');
        await tx`SELECT 1 FROM iam.authority_grant g JOIN iam.membership m ON m.tenant_id=g.tenant_id AND m.id=g.membership_id
          WHERE m.tenant_id=${i.tenantId} AND m.principal_id=${i.actorId} AND g.scope_id=${i.scopeId} AND g.action_key='pol.genesis.intent' FOR SHARE OF g`;
        const decision=await produceAuthorityDecision(tx,{tenantId:i.tenantId,principalId:i.actorId,scopeId:i.scopeId,action:'pol.genesis.intent',at});
        const [auth]=await tx<{ok:boolean}[]>`SELECT pol.authorized_at(${i.tenantId}::uuid,${i.actorId}::uuid,${i.scopeId}::uuid,'pol.genesis.intent',clock_timestamp()) AS ok`;
        if(!auth?.ok)return fail('genesis_authority_not_current');
        const id=randomUUID();
        await tx`INSERT INTO pol.genesis_route (id,tenant_id,scope_id,family_key,schema_version,route_version,definition_hash,intent_digest,intent_actor_id,authority_decision_id,verification_receipt_id,created_at,expires_at,signing_key_id,key_head_chain)
          VALUES (${id},${i.tenantId},${i.scopeId},'APPROVAL',${i.schemaVersion},${i.routeVersion},${i.definitionHash},${verified.digest},${i.actorId},${decision},${verificationReceiptId},${at},
            timestamptz 'epoch'+${i.expiresAt}::bigint*interval '1 microsecond',${verified.keyId},${k.head})`;
        return {routeId:id,intentDigest:verified.digest,routeVersion:i.routeVersion,keyId:verified.keyId,provenance:verified.provenance};
      });
    },
  };
}
