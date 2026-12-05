// Shared real-PostgreSQL fixture helpers (SYNTHETIC data, throwaway databases only). The evidence chain below is written through
// the legitimate B01 path with every trigger enabled; nothing is inserted with guards disabled.
import {randomUUID as uuid,createHash} from 'node:crypto';
export function makeFixtures(sql,MAKER){
async function seedEvidence(T,R,validFrom,{key='rule-fixture',body='{"type":"object","additionalProperties":false}'}={}){
  const bytes=Buffer.from(body),h=createHash('sha256').update(bytes).digest('hex');
  const at=new Date(Math.ceil(validFrom.getTime()/1000)*1000),iso=d=>d.toISOString().replace(/\.\d+Z$/,'Z');
  const intent=uuid(),artifact=uuid(),prov=uuid(),receipt=uuid(),ref=`${T}/${artifact}`;
  await sql.begin(async tx=>{
    const src=async(action,contract,payload,result)=>{
      const occ=uuid(),rcp=uuid(),[{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(payload)}::jsonb) AS ph`;
      await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES(${occ},${T},1,${at},${at},'evidence-test',${rcp},${ph},${MAKER},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
      await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
        VALUES(${rcp},${T},1,${at},${at},${occ},${action},${rcp},${ph},'RECORDED',${MAKER},${R},${contract},${uuid()},${tx.json(result)},'[]','{}')`;
      return rcp;
    };
    let p={scope_id:R,intent_kind:'RULE_DEFINITION',intent_key:key,target_key:'APPROVAL',version_key:'v1',target_digest:h,expires_at:iso(new Date(at.getTime()+86400000))};
    let r=await src('OpenEvidenceIntent','0.11-part02-e10-design-candidate',p,{intent_id:intent});
    await tx`INSERT INTO ops.evidence_intent(id,tenant_id,scope_id,intent_kind,intent_key,target_key,version_key,target_digest,expires_at,source_receipt_id,source_payload)
      VALUES(${intent},${T},${R},'RULE_DEFINITION',${key},'APPROVAL','v1',${h},${new Date(at.getTime()+86400000)},${r},${tx.json(p)})`;
    await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES(${artifact},${T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${bytes})`;
    p={scope_id:R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic rule fixture'};
    r=await src('RegisterEvidenceArtifact','0.24r-evidence-pair-design',p,{artifact_id:artifact,content_hash:h,status:'QUARANTINED'});
    await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES(${prov},${T},${artifact},${R},${r},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
    await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${T},${prov},${intent})`;
    p={subject_kind:'ops.evidence_artifact',subject_id:artifact,environment:'DESIGN',artifact_hash:h,test_id:'rule.plan',result:'NOT_RUN',artifact_ref:artifact};
    r=await src('RecordEvidence','0.4-semantic-audit-candidate',p,{evidence_receipt_id:receipt});
    await tx`INSERT INTO aud.evidence_receipt(id,tenant_id,version,created_at,updated_at,subject_ref,environment,test_id,artifact_hash,result,artifact_ref,subject_ref_kind,scope_id,source_receipt_id,source_payload)
      VALUES(${receipt},${T},1,${at},${at},${artifact},'DESIGN','rule.plan',${h},'NOT_RUN',${artifact},'ops.evidence_artifact',${R},${r},${tx.json(p)})`;
  });
  return {receipt,artifact,hash:h};
}
  // One RECORDED no-effect command receipt (+ its occurrence) usable as a review/intent creation receipt.
  async function recordedReceipt(tx,T,R,actor,action,payload,at){
    const occ=uuid(),rcp=uuid(),[{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(payload)}::jsonb) AS ph`;
    await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES(${occ},${T},1,${at},${at},'review-test',${rcp},${ph},${actor},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
    await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
      VALUES(${rcp},${T},1,${at},${at},${occ},${action},${rcp},${ph},'RECORDED',${actor},${R},'review-test.v1',${uuid()},${tx.json({})},'[]','{}')`;
    return {receipt:rcp,occurrence:occ};
  }
  return {seedEvidence,recordedReceipt};
}
