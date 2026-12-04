// Concrete PostgreSQL store for the Owner-configurable approval-settings service (migration 027, LOCAL CANDIDATE).
// Persists hash-chained PROPOSED/WITHDRAWN versions plus an atomic audit row in ONE caller-owned transaction.
// It stores proposals only: nothing here is, or can become, an effective policy. Chain verification stays in
// approval-settings.ts (verifySettingsChain); SQL enforces linkage, ordering, atomic audit and immutability.
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import type {SettingsAudit,SettingsStore,SettingsTx,SettingsVersion} from './approval-settings.ts';

type Row={id:string;tenant_id:string;scope_id:string;action_key:string;version_no:number;state:'PROPOSED'|'WITHDRAWN';supersedes_id:string|null;
  prior_chain:string|null;chain:string;proposal_digest:string;parameters:SettingsVersion['parameters'];base_policy_version_id:string|null;
  actor_id:string;authority_decision_id:string;observed_at:string};
const toVersion=(r:Row):SettingsVersion=>Object.freeze({id:r.id,tenantId:r.tenant_id,scopeId:r.scope_id,actionKey:r.action_key,versionNo:r.version_no,state:r.state,
  supersedesId:r.supersedes_id,priorChain:r.prior_chain,chain:r.chain,proposalDigest:r.proposal_digest,parameters:r.parameters,
  basePolicyVersionId:r.base_policy_version_id,actorId:r.actor_id,authorityDecisionId:r.authority_decision_id,at:r.observed_at});

function adapt(sql:postgres.TransactionSql):SettingsTx{
  return {
    async lock(tenantId,scopeId,actionKey){
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`approval-settings|${tenantId.toLowerCase()}|${scopeId.toLowerCase()}|${actionKey}`},0))`;
    },
    async versions(tenantId,scopeId,actionKey){
      const rows=await sql<Row[]>`SELECT id,tenant_id,scope_id,action_key,version_no,state,supersedes_id,prior_chain,chain,proposal_digest,parameters,
          base_policy_version_id,actor_id,authority_decision_id,observed_at
        FROM pol.approval_settings_version WHERE tenant_id=${tenantId} AND scope_id=${scopeId} AND action_key=${actionKey} ORDER BY version_no`;
      return rows.map(toVersion);
    },
    async append(v:SettingsVersion,a:SettingsAudit){
      await sql`INSERT INTO pol.approval_settings_version (id,tenant_id,scope_id,action_key,version_no,state,supersedes_id,prior_chain,chain,proposal_digest,
          parameters,base_policy_version_id,actor_id,authority_decision_id,observed_at)
        VALUES (${v.id},${v.tenantId},${v.scopeId},${v.actionKey},${v.versionNo},${v.state},${v.supersedesId},${v.priorChain},${v.chain},${v.proposalDigest},
          ${sql.json(v.parameters as never)},${v.basePolicyVersionId},${v.actorId},${v.authorityDecisionId},${v.at})`;
      await sql`INSERT INTO pol.approval_settings_audit (id,tenant_id,version_id,event,actor_id,observed_at,chain)
        VALUES (${a.id},${v.tenantId},${a.versionId},${a.event},${a.actorId},${a.at},${a.chain})`;
    },
    newId:()=>randomUUID()
  };
}
export function createPostgresSettingsStore(sql:postgres.Sql):SettingsStore{
  return {transaction:<T>(work:(tx:SettingsTx)=>Promise<T>)=>sql.begin(async tx=>work(adapt(tx))) as Promise<T>};
}

// Current-authority for settings operations, derived ONLY from server-verified facts: the verified provider subject, exactly one
// current root membership in the exact tenant/scope, a current root ALLOW grant fact (no DENY, no unresolved delegation) for the
// operation's action key, and a natively produced ALLOW decision that the 029 producer guard re-proves. Anything else is null.
// The three action keys are authority identifiers a grant must name; no grant is created or assumed here.
import {produceAuthorityDecision} from './genesis-coordinator-postgres.ts';
export const SETTINGS_ACTION_KEYS=Object.freeze({READ:'approval_settings.read',PROPOSE:'approval_settings.propose',WITHDRAW:'approval_settings.withdraw'} as const);
export function createPostgresSettingsAuthority(sql:postgres.Sql,verifySubject:(authorization:string)=>Promise<string|null>,now:()=>Date=()=>new Date()){
  return {
    async authorize(authorization:string,tenantId:string,scopeId:string,operation:'PROPOSE'|'WITHDRAW'|'READ'){
      const action=SETTINGS_ACTION_KEYS[operation];
      if(!action||typeof authorization!=='string'||!authorization.length)return null;
      const subject=await verifySubject(authorization);
      if(!subject)return null;
      try{
        return await sql.begin(async tx=>{
          const [fact]=await tx<{principal_id:string|null;grant_fact:string|null}[]>`
            SELECT (SELECT m.principal_id FROM iam.current_root_membership(${subject}::text,${tenantId}::uuid,${scopeId}::uuid) AS m) AS principal_id,
                   iam.root_grant_fact(${subject}::text,${tenantId}::uuid,${scopeId}::uuid,${action}::text) AS grant_fact`;
          if(!fact?.principal_id||fact.grant_fact!=='ROOT_ALLOW_FACT')return null;
          const at=now();
          const decisionId=await produceAuthorityDecision(tx,{tenantId,principalId:fact.principal_id,scopeId,action,at});
          return {actorId:fact.principal_id,authorityDecisionId:decisionId,observedAt:String(BigInt(at.getTime())*1000n)};
        });
      }catch{return null;}
    }
  };
}
