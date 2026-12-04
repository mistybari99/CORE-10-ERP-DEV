// Concrete PostgreSQL store for the private native review coordinator.
// It persists pol.action_request / approval_stage_assignment / review_intent_binding
// / review_decision and the no-effect ops.command_receipt in ONE caller-owned
// transaction, under row locks and compare-and-set. It is NOT wired into any HTTP
// route and it does not qualify authority: the NativeReviewQualification
// (signed native authority, source release, route) remains a separate trusted
// dependency. Migration 022's blanket `held_native_writer` triggers still reject
// every write in a production database until a reviewed change lifts them, so this
// store fails closed (SQLSTATE 55000) unless that hold is deliberately admitted.
//
// Review receipts are B01 evidence-only receipts (state RECORDED, committed_at NULL,
// no effect_refs) as required by constraint b01_receipt_evidence (migration 006);
// a COMPLETED effect receipt is not writable until that constraint is amended by a
// reviewed migration. Receipt/state mapping below is ADAPTER-LOCAL and provisional: the native
// receipt/state codec is an open finding (see handover WP-E) and must be
// ratified before the holds are lifted. It adds no public response contract.
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import {isUuid,semanticHash} from './contract.ts';
import {classificationIntentVersion,classificationSubjectDigest,classificationSubjectKind} from './initial-owned-classification.ts';
import type {LockedClassificationReview,ReviewTransition} from './review-stage.ts';
import type {ReviewQualifiedBasis,ReviewRecordedRef,ReviewTransaction,ReviewTransactionStore} from './native-review-transaction.ts';

type Sql=postgres.TransactionSql;
type RequestWire=Parameters<ReviewTransaction['createReview']>[0];
type VoteWire=Parameters<ReviewTransaction['appendVote']>[0];
type Action='RequestAction'|'ReviewAction';

const fail=(code:string):never=>{throw new TypeError(code);};
// Provisional adapter-local mapping; see header.
const requestStateAfter:Readonly<Record<ReviewTransition['outcome'],string>>=Object.freeze({
  STAGE_PENDING:'SUBMITTED',STAGE_QUORUM:'SUBMITTED',ALL_STAGES_QUORUM:'APPROVED',
  TERMINATE_REJECT:'REJECTED',TERMINATE_RETURN:'RETURNED'});
const stageStateAfter:Readonly<Record<ReviewTransition['outcome'],string|null>>=Object.freeze({
  STAGE_PENDING:null,STAGE_QUORUM:'APPROVED',ALL_STAGES_QUORUM:'APPROVED',TERMINATE_REJECT:'REJECTED',TERMINATE_RETURN:null});
const micros=(m:string)=>{if(!/^(0|-?[1-9][0-9]{0,19})$/.test(m))fail('native_review_held');return m;};
interface Projection{request_id:string;subject_digest:string;route_digest:string;result_version:number;effect_refs:[]}
const projectionKeys=['effect_refs','request_id','result_version','route_digest','subject_digest'];

function decodeReceipt(row:{id:string;tenant_id:string;scope_id:string;action_key:string;idempotency_key:string;
  payload_hash:string;actor_id:string;result_hash:string|null;result_projection:unknown;effect_refs:unknown;state:string}):ReviewRecordedRef{
  const p=row.result_projection as Projection|null;
  if(!p||typeof p!=='object'||Object.keys(p).sort().join()!==projectionKeys.join()||semanticHash(p)!==row.result_hash||
     row.state!=='RECORDED'||!Array.isArray(row.effect_refs)||row.effect_refs.length!==0||!Array.isArray(p.effect_refs)||p.effect_refs.length!==0||
     !isUuid(p.request_id)||!Number.isSafeInteger(p.result_version)||(row.action_key!=='RequestAction'&&row.action_key!=='ReviewAction'))return fail('native_review_held');
  return Object.freeze({receiptId:row.id,requestId:p.request_id,actorId:row.actor_id,tenantId:row.tenant_id,scopeId:row.scope_id,
    action:row.action_key as Action,idempotencyKey:row.idempotency_key,commandDigest:row.payload_hash,subjectDigest:p.subject_digest,
    routeDigest:p.route_digest,resultVersion:p.result_version,effectRefs:Object.freeze([]) as readonly never[]});
}

function adapt(sql:Sql):ReviewTransaction{
  async function writeReceipt(wire:RequestWire|VoteWire,basis:ReviewQualifiedBasis,requestId:string,version:number):Promise<{id:string;ref:ReviewRecordedRef}>{
    const e=wire.envelope,id=randomUUID();
    const projection:Projection={request_id:requestId,subject_digest:classificationSubjectDigest(basis.subject),
      route_digest:basis.route.route_policy_digest,result_version:version,effect_refs:[]};
    const [row]=await sql<{id:string;tenant_id:string;scope_id:string;action_key:string;idempotency_key:string;payload_hash:string;
      actor_id:string;result_hash:string;result_projection:unknown;effect_refs:unknown;state:string}[]>`
      INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,
        actor_id,committed_at,scope_id,contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (${id},${basis.tenantId},1,timestamptz 'epoch'+${micros(basis.observedAt)}::bigint*interval '1 microsecond',
        timestamptz 'epoch'+${micros(basis.observedAt)}::bigint*interval '1 microsecond',NULL,${e.action},${e.idempotency_key},${basis.commandDigest},
        'RECORDED',${basis.actorId},NULL,${basis.scopeId},
        ${e.contract_version},${e.correlation_id},${semanticHash(projection)},${sql.json(projection as never)},'[]'::jsonb,
        ${sql.json({'pol.action_request':version} as never)})
      RETURNING id,tenant_id,scope_id,action_key,idempotency_key,payload_hash,actor_id,result_hash,result_projection,effect_refs,state`;
    return {id,ref:decodeReceipt(row)};
  }
  return {
    async lockCommand(tenantId,action,idempotencyKey){
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId.toLowerCase()}|${action}|${idempotencyKey}`},0))`;
    },
    async readReceipt(tenantId,action,idempotencyKey){
      const rows=await sql<Parameters<typeof decodeReceipt>[0][]>`
        SELECT id,tenant_id,scope_id,action_key,idempotency_key,payload_hash,actor_id,result_hash,result_projection,effect_refs,state
        FROM ops.command_receipt WHERE tenant_id=${tenantId} AND action_key=${action} AND idempotency_key=${idempotencyKey}`;
      return rows.length===0?null:decodeReceipt(rows[0]);
    },
    async lockReview(tenantId,scopeId,requestId):Promise<LockedClassificationReview|null>{
      const [request]=await sql<LockedClassificationReview['request'][]>`
        SELECT id,tenant_id,scope_id,version::int AS version,action_key,requested_by,
               (extract(epoch FROM created_at)*1000000)::bigint::text AS created_at,state,payload_hash,payload
        FROM pol.action_request WHERE tenant_id=${tenantId} AND scope_id=${scopeId} AND id=${requestId} FOR UPDATE`;
      if(!request)return null;
      const [binding]=await sql<LockedClassificationReview['binding'][]>`
        SELECT tenant_id,request_id,scope_id,intent_key,intent_version,mode,target_direct_version,intent_payload_digest,
               subject_version_digest,route_policy_digest,(extract(epoch FROM valid_until)*1000000)::bigint::text AS valid_until
        FROM pol.review_intent_binding WHERE tenant_id=${tenantId} AND request_id=${requestId} FOR UPDATE`;
      if(!binding)return fail('native_review_held');
      const stages=await sql<LockedClassificationReview['stages'][number][]>`
        SELECT id,tenant_id,request_id,stage_key,stage_order::int AS stage_order,required_reviewer_count::int AS required_reviewer_count,
               policy_version_id,state
        FROM pol.approval_stage_assignment WHERE tenant_id=${tenantId} AND request_id=${requestId} ORDER BY stage_order FOR UPDATE`;
      const decisions=await sql<LockedClassificationReview['decisions'][number][]>`
        SELECT tenant_id,request_id,stage_assignment_id,reviewer_id,policy_version_id,decision,request_payload_digest,route_policy_digest
        FROM pol.review_decision WHERE tenant_id=${tenantId} AND request_id=${requestId} ORDER BY version,id`;
      return {request,binding,stages,decisions};
    },
    async createReview(wire,basis){
      if(basis.action!=='RequestAction'||wire.payload.action_key!==classificationSubjectKind||
         semanticHash(wire.payload.requested_payload)!==basis.intentPayloadDigest)return fail('native_review_held');
      const requestId=randomUUID(),at=micros(basis.observedAt);
      const {id:receiptId,ref}=await writeReceipt(wire,basis,requestId,1);
      await sql`INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
        VALUES (${requestId},${basis.tenantId},1,timestamptz 'epoch'+${at}::bigint*interval '1 microsecond',timestamptz 'epoch'+${at}::bigint*interval '1 microsecond',
          ${basis.scopeId},${classificationSubjectKind},${basis.intentPayloadDigest},${sql.json(wire.payload.requested_payload as never)},${basis.actorId},NULL,'SUBMITTED')`;
      for(const s of basis.route.stages)
        await sql`INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,state)
          VALUES (${randomUUID()},${basis.tenantId},${requestId},${s.stage_key},${s.stage_order},${s.required_reviewer_count},${s.policy_version_id},'PENDING')`;
      await sql`INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,
          intent_payload_digest,subject_version_digest,route_policy_digest,mode,valid_until,creation_receipt_id)
        VALUES (${randomUUID()},${basis.tenantId},${requestId},${basis.scopeId},${classificationSubjectKind},${classificationIntentVersion},NULL,
          ${basis.intentPayloadDigest},${classificationSubjectDigest(basis.subject)},${basis.route.route_policy_digest},'REVIEW_ONLY',
          timestamptz 'epoch'+${micros(basis.validUntil)}::bigint*interval '1 microsecond',${receiptId})`;
      return ref;
    },
    async appendVote(wire,basis,plan){
      if(basis.action!=='ReviewAction'||plan.request_id!==wire.payload.request_id||plan.expected_request_version!==wire.payload.expected_request_version||
         plan.next_request_version!==plan.expected_request_version+1)return fail('native_review_held');
      const at=micros(basis.observedAt);
      const [stage]=await sql<{policy_version_id:string}[]>`
        SELECT policy_version_id FROM pol.approval_stage_assignment
        WHERE tenant_id=${basis.tenantId} AND request_id=${plan.request_id} AND id=${plan.stage_assignment_id} AND state='PENDING' FOR UPDATE`;
      if(!stage)return fail('native_review_held');
      // Native A/v1 and 024 triggers inspect the stage and request as they are
      // BEFORE this vote, so the decision row is inserted first.
      await sql`INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,
          stage_assignment_id,review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
        VALUES (${randomUUID()},${basis.tenantId},${plan.next_request_version},timestamptz 'epoch'+${at}::bigint*interval '1 microsecond',
          timestamptz 'epoch'+${at}::bigint*interval '1 microsecond',${plan.request_id},${plan.reviewer_id},${plan.decision},${(wire.payload as {reason:string}).reason},
          ${stage.policy_version_id},${plan.stage_assignment_id},${basis.authorityDecisionId},${basis.intentPayloadDigest},${basis.route.route_policy_digest},
          timestamptz 'epoch'+${at}::bigint*interval '1 microsecond')`;
      const stageState=stageStateAfter[plan.outcome];
      if(stageState){
        const moved=await sql`UPDATE pol.approval_stage_assignment SET state=${stageState}
          WHERE tenant_id=${basis.tenantId} AND request_id=${plan.request_id} AND id=${plan.stage_assignment_id} AND state='PENDING'`;
        if(moved.count!==1)return fail('native_review_held');
      }
      // Compare-and-set on the version observed under FOR UPDATE.
      const cas=await sql`UPDATE pol.action_request SET version=${plan.next_request_version},state=${requestStateAfter[plan.outcome]},
          updated_at=timestamptz 'epoch'+${at}::bigint*interval '1 microsecond'
        WHERE tenant_id=${basis.tenantId} AND scope_id=${basis.scopeId} AND id=${plan.request_id} AND version=${plan.expected_request_version}`;
      if(cas.count!==1)return fail('native_review_held');
      return (await writeReceipt(wire,basis,plan.request_id,plan.next_request_version)).ref;
    },
  };
}

// The caller supplies the connection (server-side secret, never request-derived).
export function createPostgresReviewStore(sql:postgres.Sql):ReviewTransactionStore{
  return {transaction:<T>(work:(tx:ReviewTransaction)=>Promise<T>)=>sql.begin(async tx=>work(adapt(tx))) as Promise<T>};
}
