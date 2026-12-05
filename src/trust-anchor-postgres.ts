// PostgreSQL store for the trust-anchor service (migration 030). Public keys only. `syntheticTestGuc` is set ONLY by isolated tests.
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import type {RootRecord,TrustEvent,TrustKey,TrustStore,TrustTx,Provenance,KeyEvent} from './trust-anchor.ts';

type KRow={id:string;principal_id:string;key_id:string;public_key_spki:Buffer;provenance:Provenance;root_trust_record_id:string;enrolled_by:string;created_at:Date};
type ERow={id:string;key_ref:string;seq:number;event_kind:KeyEvent;actor_id:string;witness_id:string|null;successor_key_ref:string|null;evidence_digest:string;at:Date;prior_chain:string|null;chain:string};
const toKey=(r:KRow):TrustKey=>Object.freeze({id:r.id,principalId:r.principal_id,keyId:r.key_id,spki:Buffer.from(r.public_key_spki),provenance:r.provenance,rootRecordId:r.root_trust_record_id,enrolledBy:r.enrolled_by,createdAt:r.created_at});
const toEvent=(r:ERow):TrustEvent=>Object.freeze({id:r.id,keyRef:r.key_ref,seq:r.seq,kind:r.event_kind,actorId:r.actor_id,witnessId:r.witness_id,successorKeyRef:r.successor_key_ref,evidenceDigest:r.evidence_digest,at:r.at,priorChain:r.prior_chain,chain:r.chain});
function adapt(sql:postgres.TransactionSql):TrustTx{
  const K=`id,principal_id,key_id,public_key_spki,provenance,root_trust_record_id,enrolled_by,created_at`;
  return {
    async lock(keyId){await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-key|'+keyId},0))`;},
    async key(keyId){const r=await sql<KRow[]>`SELECT ${sql.unsafe(K)} FROM sas.platform_trust_key WHERE key_id=${keyId}`;return r.length?toKey(r[0]):null;},
    async keyByRef(ref){const r=await sql<KRow[]>`SELECT ${sql.unsafe(K)} FROM sas.platform_trust_key WHERE id=${ref}`;return r.length?toKey(r[0]):null;},
    async root(id){const r=await sql<{id:string;root_principal_id:string;independent_witness_principal_id:string;event_kind:string;policy_version_key:string}[]>`
      SELECT id,root_principal_id,independent_witness_principal_id,event_kind,policy_version_key FROM sas.platform_root_trust_record WHERE id=${id}`;
      return r.length?Object.freeze({id:r[0].id,rootPrincipalId:r[0].root_principal_id,witnessPrincipalId:r[0].independent_witness_principal_id,kind:r[0].event_kind,policyVersionKey:r[0].policy_version_key}) as RootRecord:null;},
    async events(keyRef){const r=await sql<ERow[]>`SELECT id,key_ref,seq,event_kind,actor_id,witness_id,successor_key_ref,evidence_digest,at,prior_chain,chain FROM sas.platform_trust_key_event WHERE key_ref=${keyRef} ORDER BY seq`;return r.map(toEvent);},
    async insertKey(k,first){
      await sql`INSERT INTO sas.platform_trust_key (id,principal_id,key_id,algorithm,public_key_spki,provenance,root_trust_record_id,enrolled_by,possession_proof_digest,created_at)
        VALUES (${k.id},${k.principalId},${k.keyId},'ed25519',${k.spki},${k.provenance},${k.rootRecordId},${k.enrolledBy},${first.evidenceDigest},${k.createdAt})`;
      await this.insertEvent(first);
    },
    async insertEvent(e){
      await sql`INSERT INTO sas.platform_trust_key_event (id,key_ref,seq,event_kind,actor_id,witness_id,successor_key_ref,evidence_digest,at,prior_chain,chain)
        VALUES (${e.id},${e.keyRef},${e.seq},${e.kind},${e.actorId},${e.witnessId},${e.successorKeyRef},${e.evidenceDigest},${e.at},${e.priorChain},${e.chain})`;
    },
    async isActive(keyId,at){const r=await sql<{a:boolean}[]>`SELECT sas.platform_trust_key_active(${keyId},${at}) AS a`;return r[0].a===true;},
    newId:()=>randomUUID()
  };
}
export function createPostgresTrustStore(sql:postgres.Sql,opts:{syntheticTestGuc?:boolean}={}):TrustStore{
  return {transaction:<T>(work:(tx:TrustTx)=>Promise<T>)=>sql.begin(async tx=>{
    if(opts.syntheticTestGuc)await tx`SELECT set_config('core10.allow_synthetic_trust','on',true)`;
    return work(adapt(tx));}) as Promise<T>};
}
