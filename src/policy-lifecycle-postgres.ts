// Native PostgreSQL writers for the approval-policy lifecycle (migration 031). LOCAL CANDIDATE, unreviewed.
// RegisterRuleDefinition -> review (genesis or ordinary) -> definition -> PublishPolicy -> review -> policy version.
// These writers hold no authority of their own: every row they write is checked by the 028/029/031 database guards
// (current membership + ALLOW grant, independence, quorum, exact request/definition/proof binding, genesis route state).
// A rejected guard surfaces as the database error; nothing is swallowed or retried. The caller supplies authenticated actor ids.
import {createHash,randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import {isUuid,semanticHash} from './contract.ts';

const fail=(code:string):never=>{throw new TypeError(code);};
const HASH=/^[a-f0-9]{64}$/;
export type Tx=postgres.TransactionSql;
export interface RegisterInput {readonly tenantId:string;readonly scopeId:string;readonly requesterId:string;readonly definitionHash:string;
  readonly genesisRoute?:{readonly id:string;readonly routeVersion:string;readonly intentDigest:string};readonly validUntil:Date}
export interface PublishInput {readonly tenantId:string;readonly scopeId:string;readonly requesterId:string;readonly definitionHash:string;readonly ruleDefinitionId:string;
  readonly policyKind:string;readonly proofId:string;readonly effectiveFrom:string;
  // The reviewed expiry (null/absent = none). A settings publication must carry exactly this instant (migration 036).
  readonly effectiveTo?:Date|null;
  readonly genesisRoute?:{readonly id:string;readonly routeVersion:string;readonly intentDigest:string};readonly validUntil:Date;
  readonly stage?:{readonly policyVersionId:string};
  // Binds this publication request to one exact settings proposal (verified again by the 032 database guard).
  readonly settings?:{readonly versionId:string;readonly proposalDigest:string;readonly actionKey:string}}
export interface StageInput {readonly tenantId:string;readonly requestId:string;readonly stageKey:string;readonly order:number;readonly required:number;
  readonly policyVersionId?:string;readonly genesisRouteId?:string}
export interface ReviewInput {readonly tenantId:string;readonly requestId:string;readonly stageId:string;readonly reviewerId:string;readonly decision:'APPROVE'|'REJECT'|'RETURN';
  readonly reason:string;readonly authorityDecisionId:string;readonly policyVersionId?:string;readonly genesisRouteId?:string;readonly routePolicyDigest:string;readonly version:number}
export interface RegisterDefinitionInput {readonly tenantId:string;readonly scopeId:string;readonly approvalId:string;readonly versionKey:string;readonly schemaVersion:string;
  readonly artifactId:string;readonly definitionHash:string;readonly effectiveFrom:Date;readonly effectiveTo?:Date|null}
export interface PublishPolicyInput {readonly tenantId:string;readonly scopeId:string;readonly approvalId:string;readonly policyKind:string;readonly ruleDefinitionId:string;
  readonly definitionHash:string;readonly proofId:string;readonly effectiveFrom:Date;readonly effectiveTo?:Date|null;readonly schemaVersion:string}

// Route-policy digest recorded for ordinary (non-genesis) requests; the reviewer must present the same digest.
export const ORDINARY_ROUTE_DIGEST=createHash('sha256').update('CR-B02-POLICY-LIFECYCLE/ordinary-route/v1').digest('hex');
const iso=(d:Date)=>d.toISOString().replace(/\.\d{3}Z$/,'Z');
export function createPolicyLifecycleWriter(sql:postgres.Sql,clock:()=>Date=()=>new Date()){
  const need=(ok:boolean)=>{if(!ok)fail('lifecycle_input_invalid');};
  async function receipt(tx:Tx,tenantId:string,scopeId:string,actor:string,payload:Record<string,unknown>,at:Date){
    const occ=randomUUID(),rcp=randomUUID(),[{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(payload as never)}::jsonb) AS ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${tenantId},1,${at},${at},'policy-lifecycle',${rcp},${ph},${actor},${new Date(at.getTime()-2000)},${new Date(at.getTime()-1000)},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${tenantId},1,${at},${at},${occ},'RequestAction',${rcp},${ph},'RECORDED',${actor},${scopeId},'policy-lifecycle.v1',${randomUUID()},${tx.json({} as never)},'[]','{}')`;
    return rcp;
  }
  async function open(tx:Tx,tenantId:string,scopeId:string,requesterId:string,action:string,payload:Record<string,unknown>,validUntil:Date,routeDigest:string,at:Date){
    need([tenantId,scopeId,requesterId].every(isUuid));
    const id=randomUUID(),ph=semanticHash(payload);
    const dbHash=(await tx`SELECT ops.flat_evidence_hash(${tx.json(payload as never)}::jsonb) AS h`)[0].h as string;
    await tx`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (${id},${tenantId},1,${at},${at},${scopeId},${action},${dbHash},${tx.json(payload as never)},${requesterId},NULL,'SUBMITTED')`;
    const rcp=await receipt(tx,tenantId,scopeId,requesterId,{request:id},at);
    await tx`INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (${randomUUID()},${tenantId},${id},${scopeId},${action},'CR-B02-POLICY-LIFECYCLE/v1',NULL,${dbHash},${createHash('sha256').update(ph).digest('hex')},${routeDigest},'REVIEW_ONLY',${validUntil},${rcp})`;
    return {requestId:id,payloadDigest:dbHash};
  }
  const routeDigestOf=(g?:{intentDigest:string})=>g?g.intentDigest:ORDINARY_ROUTE_DIGEST;
  return {
    async requestRegisterDefinition(i:RegisterInput){
      need(HASH.test(i.definitionHash));
      const payload:Record<string,unknown>={family_key:'APPROVAL',definition_hash:i.definitionHash,...(i.genesisRoute?{genesis_route_id:i.genesisRoute.id,route_version:i.genesisRoute.routeVersion}:{})};
      return sql.begin(tx=>open(tx,i.tenantId,i.scopeId,i.requesterId,'RegisterRuleDefinition',payload,i.validUntil,routeDigestOf(i.genesisRoute),clock()));
    },
    async requestPublishPolicy(i:PublishInput){
      need(HASH.test(i.definitionHash)&&isUuid(i.ruleDefinitionId)&&isUuid(i.proofId));
      const payload:Record<string,unknown>={family_key:'APPROVAL',definition_hash:i.definitionHash,rule_definition_id:i.ruleDefinitionId,policy_kind:i.policyKind,proof_id:i.proofId,effective_from:i.effectiveFrom,...(i.effectiveTo?{effective_to:iso(i.effectiveTo)}:{}),
        ...(i.settings?{settings_version_id:i.settings.versionId,proposal_digest:i.settings.proposalDigest,action_key:i.settings.actionKey}:{}),
        ...(i.genesisRoute?{genesis_route_id:i.genesisRoute.id,route_version:i.genesisRoute.routeVersion}:{})};
      return sql.begin(tx=>open(tx,i.tenantId,i.scopeId,i.requesterId,'PublishPolicy',payload,i.validUntil,routeDigestOf(i.genesisRoute),clock()));
    },
    // An approval request for ONE monetary effect: the exact amount, currency and effect digest the reviewers approve. The action key must be registered
    // MONETARY in this scope and the requester must hold current authority for it (migration 035). Review then runs through the ordinary route.
    async requestEffectApproval(i:{tenantId:string;scopeId:string;requesterId:string;actionKey:string;amount:string;currency:string;effectDigest:string;validUntil:Date}){
      need(HASH.test(i.effectDigest)&&/^[0-9]{1,18}(\.[0-9]{1,6})?$/.test(i.amount)&&/^[A-Za-z0-9._-]{1,16}$/.test(i.currency));
      const payload:Record<string,unknown>={amount:i.amount,currency:i.currency,effect_digest:i.effectDigest};
      return sql.begin(tx=>open(tx,i.tenantId,i.scopeId,i.requesterId,i.actionKey,payload,i.validUntil,ORDINARY_ROUTE_DIGEST,clock()));
    },
    async addStage(i:StageInput){
      need((i.policyVersionId===undefined)!==(i.genesisRouteId===undefined)&&Number.isInteger(i.order)&&Number.isInteger(i.required));
      const id=randomUUID();
      await sql`INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,state)
        VALUES (${id},${i.tenantId},${i.requestId},${i.stageKey},${i.order},${i.required},${i.policyVersionId??null},${i.genesisRouteId??null},'PENDING')`;
      return id;
    },
    // One vote; when the stage quorum is reached the stage, and when every stage is approved the request, move forward.
    async review(i:ReviewInput){
      need(i.version>=1&&HASH.test(i.routePolicyDigest)&&(i.policyVersionId===undefined)!==(i.genesisRouteId===undefined));
      return sql.begin(async tx=>{
        const at=clock();
        const [req]=await tx`SELECT payload_hash FROM pol.action_request WHERE tenant_id=${i.tenantId} AND id=${i.requestId} FOR UPDATE`;
        if(!req)return fail('lifecycle_request_unknown');
        const id=randomUUID();
        await tx`INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,stage_assignment_id,
            review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
          VALUES (${id},${i.tenantId},${i.version},${at},${at},${i.requestId},${i.reviewerId},${i.decision},${i.reason},${i.policyVersionId??null},${i.genesisRouteId??null},${i.stageId},
            ${i.authorityDecisionId},${req.payload_hash},${i.routePolicyDigest},${at})`;
        let stage:'APPROVED'|'REJECTED'|null=null;
        if(i.decision==='REJECT')stage='REJECTED';
        else if(i.decision==='APPROVE'){
          const [{n,need:req2}]=await tx`SELECT count(DISTINCT d.reviewer_id)::int AS n,(SELECT required_reviewer_count::int FROM pol.approval_stage_assignment WHERE tenant_id=${i.tenantId} AND id=${i.stageId}) AS need
            FROM pol.review_decision d WHERE d.tenant_id=${i.tenantId} AND d.stage_assignment_id=${i.stageId} AND d.decision='APPROVE'`;
          if(n>=req2)stage='APPROVED';
        }
        if(stage)await tx`UPDATE pol.approval_stage_assignment SET state=${stage} WHERE tenant_id=${i.tenantId} AND id=${i.stageId} AND state='PENDING'`;
        let request='SUBMITTED';
        if(stage==='REJECTED')request='REJECTED';
        else if(i.decision==='RETURN')request='RETURNED';
        else if((await tx`SELECT pol.request_fully_approved(${i.tenantId},${i.requestId}) AS ok`)[0].ok===true)request='APPROVED';
        if(request!=='SUBMITTED')await tx`UPDATE pol.action_request SET state=${request},version=version+1,updated_at=${at} WHERE tenant_id=${i.tenantId} AND id=${i.requestId}`;
        return {decisionId:id,stage,request};
      });
    },
    async registerDefinition(i:RegisterDefinitionInput){
      need(HASH.test(i.definitionHash));
      const id=randomUUID();
      await sql`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${id},${i.tenantId},'APPROVAL',${i.versionKey},${i.scopeId},${i.schemaVersion},${i.artifactId},${i.definitionHash},${i.approvalId},${i.effectiveFrom},${i.effectiveTo??null})`;
      return id;
    },
    async publishPolicy(i:PublishPolicyInput,q:postgres.Sql|Tx=sql){
      need(HASH.test(i.definitionHash)&&isUuid(i.ruleDefinitionId)&&isUuid(i.proofId));
      const id=randomUUID(),at=clock();
      const definition={family:'POLICY',schema_version:i.schemaVersion,artifact_hash:i.definitionHash,effective_from:iso(i.effectiveFrom),
        parameters:{policy_kind:i.policyKind,scope_id:i.scopeId,handler_key:'approval.route',rule_definition_id:i.ruleDefinitionId,proof_id:i.proofId}};
      await q`INSERT INTO pol.policy_version (id,tenant_id,version,created_at,updated_at,scope_id,policy_kind,definition,effective_from,effective_to,proof_ref,proof_ref_kind,publication_approval_id)
        VALUES (${id},${i.tenantId},1,${at},${at},${i.scopeId},${i.policyKind},${(q as any).json(definition as never)},${i.effectiveFrom},${i.effectiveTo??null},${i.proofId},'aud.evidence_receipt',${i.approvalId})`;
      return id;
    },
  };
}
