// Native settings lifecycle writers (LOCAL CANDIDATE, unreviewed): action subject registry, settings->policy publication,
// qualified adoption + business assignment, and the effective-settings read used for enforcement. Every write produces its
// authority decision INSIDE the same transaction (grants share-locked) and is re-proved by the 032 database guards.
// Nothing here creates a grant, a review or an approval; a saved or merely published proposal is never effective.
import {createHash,randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import {isUuid} from './contract.ts';
import {key} from './native-wire.ts';
import type {SettingsAuthority} from './approval-settings.ts';
import type {createPolicyLifecycleWriter} from './policy-lifecycle-postgres.ts';

const fail=(c:string):never=>{throw new TypeError(c);};
export const assignmentDigest=(policyVersionId:string,assignedScopeId:string,actionKey:string,proposalDigest:string)=>
  createHash('sha256').update(`${policyVersionId}|${assignedScopeId}|${actionKey}|${proposalDigest}`,'utf8').digest('hex');
export const settingsPolicyKind=(settingsVersionId:string)=>`approval_settings:${settingsVersionId}`;
export interface EffectiveSettings {readonly settingsVersionId:string;readonly versionNo:number;readonly policyVersionId:string;readonly parameters:Readonly<Record<string,unknown>>;
  readonly proposalDigest:string;readonly assignmentDigest:string;readonly adoptionId:string;
  readonly ruleDefinitionId:string;readonly proofId:string;readonly artifactDigest:string;readonly effectiveFrom:Date;readonly effectiveTo:Date|null}

export function createSettingsLifecycle(sql:postgres.Sql,authority:SettingsAuthority,lifecycle:ReturnType<typeof createPolicyLifecycleWriter>,clock:()=>Date=()=>new Date()){
  const stamp=(d:Date)=>String(BigInt(d.getTime())*1000n);
  async function authorize(tx:postgres.TransactionSql,authorization:string,tenantId:string,scopeId:string,op:'PUBLISH'|'ADOPT'|'REGISTER_ACTION'){
    const who=await authority.authorize(authorization,tenantId,scopeId,op,tx);
    return who??fail('settings_authority_held');
  }
  return {
    async registerActionSubject(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;subjectKind:'MONETARY'|'NONMONETARY'}){
      if(![i.tenantId,i.scopeId].every(isUuid)||!key(i.actionKey)||!['MONETARY','NONMONETARY'].includes(i.subjectKind))return fail('settings_input_invalid');
      return sql.begin(async tx=>{
        const who=await authorize(tx,i.authorization,i.tenantId,i.scopeId,'REGISTER_ACTION');
        await tx`INSERT INTO pol.action_subject_kind (tenant_id,action_key,scope_id,subject_kind,actor_id,authority_decision_id,observed_at)
          VALUES (${i.tenantId},${i.actionKey},${i.scopeId},${i.subjectKind},${who.actorId},${who.authorityDecisionId},${who.observedAt})`;
        return {actionKey:i.actionKey,subjectKind:i.subjectKind};
      });
    },
    // Publishes the policy for ONE exact proposal and links them atomically (policy_version + settings_publication).
    async publishSettings(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;settingsVersionId:string;approvalId:string;ruleDefinitionId:string;proofId:string;
        effectiveFrom:Date;effectiveTo?:Date|null;schemaVersion:string}){
      if(![i.tenantId,i.scopeId,i.settingsVersionId,i.approvalId,i.ruleDefinitionId,i.proofId].every(isUuid)||!key(i.actionKey))return fail('settings_input_invalid');
      return sql.begin(async tx=>{
        const [sv]=await tx<{proposal_digest:string;artifact_hash:string;state:string}[]>`SELECT proposal_digest,artifact_hash,state FROM pol.approval_settings_version
          WHERE tenant_id=${i.tenantId} AND id=${i.settingsVersionId} AND scope_id=${i.scopeId} AND action_key=${i.actionKey}`;
        if(!sv||sv.state!=='PROPOSED')return fail('settings_version_unknown');
        const who=await authorize(tx,i.authorization,i.tenantId,i.scopeId,'PUBLISH');
        const policyVersionId=await lifecycle.publishPolicy({tenantId:i.tenantId,scopeId:i.scopeId,approvalId:i.approvalId,policyKind:settingsPolicyKind(i.settingsVersionId),
          ruleDefinitionId:i.ruleDefinitionId,definitionHash:sv.artifact_hash,proofId:i.proofId,effectiveFrom:i.effectiveFrom,effectiveTo:i.effectiveTo??null,schemaVersion:i.schemaVersion},tx);
        const id=randomUUID();
        await tx`INSERT INTO pol.settings_publication (id,tenant_id,scope_id,action_key,settings_version_id,policy_version_id,proposal_digest,artifact_hash,actor_id,authority_decision_id,observed_at)
          VALUES (${id},${i.tenantId},${i.scopeId},${i.actionKey},${i.settingsVersionId},${policyVersionId},${sv.proposal_digest},${sv.artifact_hash},${who.actorId},${who.authorityDecisionId},${who.observedAt})`;
        return {publicationId:id,policyVersionId};
      });
    },
    // Qualified adoption + assignment of the published policy to the exact scope, by a distinct current authority.
    async adopt(i:{authorization:string;tenantId:string;scopeId:string;actionKey:string;publicationId:string}){
      if(![i.tenantId,i.scopeId,i.publicationId].every(isUuid)||!key(i.actionKey))return fail('settings_input_invalid');
      return sql.begin(async tx=>{
        const [p]=await tx<{policy_version_id:string;proposal_digest:string}[]>`SELECT policy_version_id,proposal_digest FROM pol.settings_publication
          WHERE tenant_id=${i.tenantId} AND id=${i.publicationId} AND scope_id=${i.scopeId} AND action_key=${i.actionKey}`;
        if(!p)return fail('settings_publication_unknown');
        const who=await authorize(tx,i.authorization,i.tenantId,i.scopeId,'ADOPT');
        const id=randomUUID(),digest=assignmentDigest(p.policy_version_id,i.scopeId,i.actionKey,p.proposal_digest);
        await tx`INSERT INTO pol.settings_adoption (id,tenant_id,scope_id,action_key,publication_id,assigned_scope_id,assignment_digest,adopted_by,authority_decision_id,observed_at)
          VALUES (${id},${i.tenantId},${i.scopeId},${i.actionKey},${i.publicationId},${i.scopeId},${digest},${who.actorId},${who.authorityDecisionId},${who.observedAt})`;
        return {adoptionId:id,assignmentDigest:digest};
      });
    },
    // The ONLY effectiveness source: publication + adoption + live window + current publisher/adopter authority (all at `at`).
    async effective(tenantId:string,scopeId:string,actionKey:string,atOrNull:Date|null=null):Promise<EffectiveSettings|null>{
      const at=atOrNull??clock();
      if(![tenantId,scopeId].every(isUuid)||!key(actionKey))return null;
      const [r]=await sql<{settings_version_id:string;version_no:number;policy_version_id:string;parameters:Record<string,unknown>;proposal_digest:string;assignment_digest:string;adoption_id:string;
        rule_definition_id:string;proof_ref:string;definition_hash:string;effective_from:Date;effective_to:Date|null}[]>`
        SELECT e.*,pv.rule_definition_id,pv.proof_ref,pv.definition_hash,pv.effective_from,pv.effective_to FROM pol.effective_approval_settings(${tenantId}::uuid,${scopeId}::uuid,${actionKey}::text,${at}::timestamptz) e
          JOIN pol.policy_version pv ON pv.tenant_id=${tenantId} AND pv.id=e.policy_version_id`;
      return r?Object.freeze({settingsVersionId:r.settings_version_id,versionNo:r.version_no,policyVersionId:r.policy_version_id,parameters:Object.freeze(r.parameters),
        proposalDigest:r.proposal_digest,assignmentDigest:r.assignment_digest,adoptionId:r.adoption_id,ruleDefinitionId:r.rule_definition_id,proofId:r.proof_ref,artifactDigest:r.definition_hash,
        effectiveFrom:r.effective_from,effectiveTo:r.effective_to}):null;
    },
  };
}
