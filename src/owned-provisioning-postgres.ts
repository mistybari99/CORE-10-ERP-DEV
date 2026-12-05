// Concrete PostgreSQL store for the private OWNED_EMPIRE provisioning coordinator.
// One caller-owned transaction performs: root reservation (tenant + TENANT scope), audit occurrence,
// OWNED_EMPIRE class history, OWNED_FULL entitlements and the typed COMPLETED ProvisionTenant receipt.
// Migration 025 (LOCAL CANDIDATE, unreviewed) is what makes those writes legal; without it every write
// here fails closed on the original holds (SQLSTATE 55000 / 23514). Not wired to any route. Native
// signature/authority qualification stays in OwnedProvisioningQualification, never here.
// Write ORDER matters and is enforced by 025: class -> entitlements -> receipt (receipt last).
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import {isUuid,semanticHash} from './contract.ts';
import type {OwnedApplicationBasis,OwnedProvisioningRecord,OwnedProvisioningStore,OwnedProvisioningTx,OwnedRootReservation} from './owned-provisioning-transaction.ts';

type Sql=postgres.TransactionSql;
type Wire=Parameters<OwnedProvisioningTx['reserveRoot']>[0];
const fail=():never=>{throw new TypeError('owned_provisioning_held');};
const micros=(m:string)=>{if(!/^(0|-?[1-9][0-9]{0,19})$/.test(m))fail();return m;};
const ENTITLEMENT_REASON='OWNED_FULL initial provisioning';

function adapt(sql:Sql):OwnedProvisioningTx{
  const at=(m:string)=>sql`timestamptz 'epoch'+${micros(m)}::bigint*interval '1 microsecond'`;
  return {
    async lockBootstrap(owner,setupKey){
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`bootstrap|${owner.toLowerCase()}|${setupKey}`},0))`;
    },
    async readReservation(owner,setupKey):Promise<OwnedRootReservation|null>{
      const rows=await sql<{tenant_id:string;root_id:string;fingerprint:string}[]>`
        SELECT t.id AS tenant_id,s.id AS root_id,t.bootstrap_fingerprint AS fingerprint
        FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT'
        WHERE t.bootstrap_principal_id=${owner} AND t.setup_key=${setupKey}`;
      if(rows.length===0)return null;
      if(rows.length!==1)return fail();
      const r=rows[0];
      return Object.freeze({root:Object.freeze({id:r.root_id,tenant_id:r.tenant_id,scope_kind:'TENANT' as const,entity_id:null,business_id:null,site_id:null,location_id:null}),
        ownerPrincipalId:owner,setupKey,requestDigest:r.fingerprint});
    },
    async reserveRoot(wire:Wire,basis){
      const tenantId=randomUUID(),rootId=randomUUID();
      await sql`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
        VALUES (${tenantId},1,${at(basis.observedAt)},${at(basis.observedAt)},${wire.payload.tenant_name},${wire.payload.plan_version_id},'RESERVED',
          ${wire.payload.setup_key},${wire.payload.owner_principal_id},${basis.requestDigest})`;
      await sql`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${rootId},${tenantId},'TENANT',${at(basis.observedAt)})`;
      return Object.freeze({root:Object.freeze({id:rootId,tenant_id:tenantId,scope_kind:'TENANT' as const,entity_id:null,business_id:null,site_id:null,location_id:null}),
        ownerPrincipalId:wire.payload.owner_principal_id,setupKey:wire.payload.setup_key,requestDigest:basis.requestDigest});
    },
    async hasClass(tenantId){
      return (await sql`SELECT 1 FROM sas.tenant_class_history WHERE tenant_id=${tenantId}`).length>0;
    },
    async readCompleted(tenantId):Promise<OwnedProvisioningRecord|null>{
      const rows=await sql<{id:string;scope_id:string;actor_id:string;idempotency_key:string;payload_hash:string;occurrence_id:string;
        result_projection:{class_id:string;review_decision_id:string};effect_refs:{kind:string;id:string}[];owner:string;setup_key:string;membership_id:string}[]>`
        SELECT r.id,r.scope_id,r.actor_id,r.idempotency_key,r.payload_hash,r.occurrence_id,r.result_projection,r.effect_refs,
               t.bootstrap_principal_id AS owner,t.setup_key,h.owned_membership_id AS membership_id
        FROM ops.command_receipt r JOIN sas.tenant t ON t.id=r.tenant_id
        JOIN sas.tenant_class_history h ON (h.tenant_id,h.id)=(r.tenant_id,(r.result_projection->>'class_id')::uuid)
        WHERE r.tenant_id=${tenantId} AND r.action_key='ProvisionTenant' AND r.state='COMPLETED'`;
      if(rows.length===0)return null;
      const r=rows[0];
      const ent=await sql<{id:string;capability_key:string}[]>`
        SELECT id,capability_key FROM sas.entitlement WHERE tenant_id=${tenantId} AND entitlement_source='OWNED_FULL' ORDER BY capability_key`;
      return Object.freeze({receiptId:r.id,classId:r.result_projection.class_id,auditId:r.occurrence_id,tenantId,scopeId:r.scope_id,actorId:r.actor_id,
        ownerPrincipalId:r.owner,setupKey:r.setup_key,idempotencyKey:r.idempotency_key,requestDigest:r.payload_hash,tenantClass:'OWNED_EMPIRE' as const,
        reviewId:r.result_projection.review_decision_id,membershipId:r.membership_id,
        entitlements:Object.freeze(ent.map(e=>Object.freeze({id:e.id,tenantId,scopeId:r.scope_id,source:'OWNED_FULL' as const,membershipId:r.membership_id,
          capabilityKey:e.capability_key,planVersionId:null})))});
    },
    async applyOwned(wire:Wire,reservation:Readonly<OwnedRootReservation>,basis:Readonly<OwnedApplicationBasis>){
      const root=reservation.root,tenantId=root.tenant_id,scopeId=root.id,observed=micros(basis.observedAt);
      if(!isUuid(basis.nativeReview.decisionId)||!isUuid(basis.custody.membership_id))return fail();
      const auditId=randomUUID(),classId=randomUUID(),receiptId=randomUUID();
      await sql`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state,policy_version_id)
        VALUES (${auditId},${tenantId},1,${at(observed)},${at(observed)},'ProvisionTenant',${wire.envelope.idempotency_key},${basis.requestDigest},${basis.actorId},
          ${at(observed)},${at(observed)},'CAPTURED',NULL)`;
      await sql`INSERT INTO sas.tenant_class_history (id,tenant_id,tenant_class,portfolio_ref,effective_from,effective_to,review_id,owned_membership_id,certified_portfolio_id)
        VALUES (${classId},${tenantId},'OWNED_EMPIRE',NULL,${at(observed)},NULL,${basis.nativeReview.decisionId},${basis.custody.membership_id},${basis.custody.portfolio_id})`;
      const entitlements:{id:string;capabilityKey:string}[]=[];
      for(const capabilityKey of [...basis.capabilities].sort()){
        const id=randomUUID();entitlements.push({id,capabilityKey});
        await sql`INSERT INTO sas.entitlement (id,tenant_id,version,created_at,updated_at,plan_version_id,capability_key,valid_from,valid_to,state,entitlement_source,
            scope_id,reason,owned_membership_id,subscription_term_history_id,override_review_id)
          VALUES (${id},${tenantId},1,${at(observed)},${at(observed)},NULL,${capabilityKey},${at(observed)},NULL,'ACTIVE','OWNED_FULL',${scopeId},${ENTITLEMENT_REASON},
            ${basis.custody.membership_id},NULL,NULL)`;
      }
      const projection={capabilities:[...basis.capabilities].sort(),class_id:classId,review_decision_id:basis.nativeReview.decisionId};
      const effects=[{kind:'sas.tenant_class_history',id:classId},...entitlements.map(e=>({kind:'sas.entitlement',id:e.id}))];
      await sql`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,
          committed_at,scope_id,contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
        VALUES (${receiptId},${tenantId},1,${at(observed)},${at(observed)},${auditId},'ProvisionTenant',${wire.envelope.idempotency_key},${basis.requestDigest},'COMPLETED',
          ${basis.actorId},${at(observed)},${scopeId},${wire.envelope.contract_version},${wire.envelope.correlation_id},${semanticHash({projection,effects})},
          ${sql.json(projection as never)},${sql.json(effects as never)},${sql.json({'sas.tenant_class_history':1} as never)})`;
      return Object.freeze({receiptId,classId,auditId,tenantId,scopeId,actorId:basis.actorId,ownerPrincipalId:wire.payload.owner_principal_id,setupKey:wire.payload.setup_key,
        idempotencyKey:wire.envelope.idempotency_key,requestDigest:basis.requestDigest,tenantClass:'OWNED_EMPIRE' as const,reviewId:basis.nativeReview.decisionId,
        membershipId:basis.custody.membership_id,
        entitlements:Object.freeze(entitlements.map(e=>Object.freeze({id:e.id,tenantId,scopeId,source:'OWNED_FULL' as const,membershipId:basis.custody.membership_id,
          capabilityKey:e.capabilityKey,planVersionId:null})))});
    },
  };
}

// The caller supplies the connection (server-side secret, never request-derived).
export function createPostgresOwnedProvisioningStore(sql:postgres.Sql):OwnedProvisioningStore{
  return {transaction:<T>(work:(tx:OwnedProvisioningTx)=>Promise<T>)=>sql.begin(async tx=>work(adapt(tx))) as Promise<T>};
}
