// Concrete PostgreSQL store for the private APPROVAL origination coordinator (migration 027, LOCAL CANDIDATE).
// It persists the lifecycle RECORD and per-step RECEIPTS with CAS, locking and one-stage-at-a-time progression.
// It does NOT mint a policy version, rule definition, publication proof, approval or authority: those native
// first-creation producers remain held (see the genesis decision record). Qualification stays a separate trusted dependency.
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import type {OriginQualifiedBasis,OriginReceipt,OriginRecord,OriginStage,OriginStep,OriginStore,OriginTx} from './native-approval-origination.ts';

type Sql=postgres.TransactionSql;
const STAGE:Readonly<Record<OriginStep,OriginStage>>=Object.freeze({ORIGINATE:'ORIGINATED',REGISTER:'REGISTERED',PUBLISH:'PUBLISHED',ADOPT:'ADOPTED'});
const fail=():never=>{throw new TypeError('approval_origination_held');};
type RecRow={id:string;tenant_id:string;scope_id:string;release_id:string;stage:OriginStage;version:number;release_digest:string;
  actors:Record<OriginStep,string|null>;evidence:Record<OriginStep,string|null>};
type RcpRow={id:string;record_id:string;step:OriginStep;actor_id:string;tenant_id:string;idempotency_key:string;command_digest:string;result_version:number};
const toRecord=(r:RecRow):OriginRecord=>Object.freeze({id:r.id,tenantId:r.tenant_id,scopeId:r.scope_id,releaseId:r.release_id,stage:r.stage,version:r.version,
  releaseDigest:r.release_digest,actors:Object.freeze({...r.actors}),evidence:Object.freeze({...r.evidence})});
const toReceipt=(r:RcpRow):OriginReceipt=>Object.freeze({receiptId:r.id,recordId:r.record_id,step:r.step,actorId:r.actor_id,tenantId:r.tenant_id,
  idempotencyKey:r.idempotency_key,commandDigest:r.command_digest,resultVersion:r.result_version});

function adapt(sql:Sql):OriginTx{
  const lockRecord=async(tenantId:string,releaseId:string):Promise<OriginRecord|null>=>{
    const rows=await sql<RecRow[]>`SELECT id,tenant_id,scope_id,release_id,stage,version,release_digest,actors,evidence
      FROM pol.approval_origination_record WHERE tenant_id=${tenantId} AND release_id=${releaseId} FOR UPDATE`;
    return rows.length?toRecord(rows[0]):null;
  };
  return {
    async lockCommand(tenantId,step,key){
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`approval-origination|${tenantId.toLowerCase()}|${step}|${key}`},0))`;
    },
    async readReceipt(tenantId,step,key){
      const rows=await sql<RcpRow[]>`SELECT id,record_id,step,actor_id,tenant_id,idempotency_key,command_digest,result_version
        FROM pol.approval_origination_receipt WHERE tenant_id=${tenantId} AND step=${step} AND idempotency_key=${key}`;
      return rows.length?toReceipt(rows[0]):null;
    },
    lockRecord,
    async persist(step,basis:Readonly<OriginQualifiedBasis>,expectedVersion,key){
      let rec:RecRow;
      if(expectedVersion===null){
        if(step!=='ORIGINATE')return fail();
        const actors={ORIGINATE:basis.actorId,REGISTER:null,PUBLISH:null,ADOPT:null},evidence={ORIGINATE:basis.evidenceDigest,REGISTER:null,PUBLISH:null,ADOPT:null};
        const rows=await sql<RecRow[]>`INSERT INTO pol.approval_origination_record (id,tenant_id,scope_id,release_id,stage,version,release_digest,actors,evidence)
          VALUES (${randomUUID()},${basis.tenantId},${basis.scopeId},${basis.releaseId},'ORIGINATED',1,${basis.releaseDigest},${sql.json(actors)},${sql.json(evidence)})
          RETURNING id,tenant_id,scope_id,release_id,stage,version,release_digest,actors,evidence`;
        rec=rows[0];
      }else{
        const rows=await sql<RecRow[]>`UPDATE pol.approval_origination_record
          SET stage=${STAGE[step]},version=version+1,
              actors=jsonb_set(actors,ARRAY[${step}::text],to_jsonb(${basis.actorId}::text)),
              evidence=jsonb_set(evidence,ARRAY[${step}::text],to_jsonb(${basis.evidenceDigest}::text))
          WHERE tenant_id=${basis.tenantId} AND release_id=${basis.releaseId} AND version=${expectedVersion} AND release_digest=${basis.releaseDigest}
          RETURNING id,tenant_id,scope_id,release_id,stage,version,release_digest,actors,evidence`;
        if(rows.length!==1)return fail(); // lost CAS, wrong digest, or unknown release
        rec=rows[0];
      }
      const rcp=await sql<RcpRow[]>`INSERT INTO pol.approval_origination_receipt (id,tenant_id,record_id,step,actor_id,authority_decision_id,idempotency_key,command_digest,evidence_digest,result_version)
        VALUES (${randomUUID()},${basis.tenantId},${rec.id},${step},${basis.actorId},${basis.authorityDecisionId},${key},${basis.commandDigest},${basis.evidenceDigest},${rec.version})
        RETURNING id,record_id,step,actor_id,tenant_id,idempotency_key,command_digest,result_version`;
      return {record:toRecord(rec),receipt:toReceipt(rcp[0])};
    }
  };
}
export function createPostgresOriginStore(sql:postgres.Sql):OriginStore{
  return {transaction:<T>(work:(tx:OriginTx)=>Promise<T>)=>sql.begin(async tx=>work(adapt(tx))) as Promise<T>};
}
