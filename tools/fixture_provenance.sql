-- S05C-0157: observe the original E36-EVID-20 source without disclosing bytes.
-- This query runs only in the recorder's own private disposable cluster.
BEGIN READ ONLY;
SELECT jsonb_build_object(
  'artifact_hash', a.content_hash, 'recomputed_hash', encode(sha256(a.object_bytes),'hex'),
  'intent_digest', i.target_digest, 'source_kind', p.kind, 'subject_kind', p.subject_kind,
  'target_key', i.target_key, 'source_version', i.version_key, 'registration_version', r.contract_version,
  'producer_receipt', r.id, 'occurrence', o.id, 'original_actor', o.actor_id,
  'subject_id', t.rule_definition_intent_id, 'artifact_state', a.state, 'documentary_result', e.result)
FROM ops.evidence_artifact a
JOIN ops.artifact_provenance p ON (p.tenant_id,p.artifact_id,p.content_hash)=(a.tenant_id,a.id,a.content_hash)
JOIN ops.artifact_typed_subject t ON (t.tenant_id,t.provenance_id,t.rule_definition_intent_id)=(p.tenant_id,p.id,p.subject_ref)
JOIN ops.evidence_intent i ON (i.tenant_id,i.scope_id,i.id)=(p.tenant_id,p.scope_id,t.rule_definition_intent_id)
JOIN ops.command_receipt r ON (r.tenant_id,r.scope_id,r.id)=(p.tenant_id,p.scope_id,p.producer_receipt_id)
JOIN ops.occurrence o ON (o.tenant_id,o.id,o.actor_id,o.payload_hash)=(r.tenant_id,r.occurrence_id,r.actor_id,r.payload_hash)
JOIN aud.evidence_receipt e ON (e.tenant_id,e.scope_id,e.artifact_ref,e.artifact_hash)=(p.tenant_id,p.scope_id,a.id,p.content_hash)
WHERE a.tenant_id=:'tenant_id'::uuid AND p.scope_id=:'scope_id'::uuid AND a.id=:'artifact_id'::uuid
  AND p.kind='RULE_DEFINITION_DOCUMENT' AND p.subject_kind='RULE_DEFINITION_INTENT'
  AND i.intent_kind='RULE_DEFINITION' AND r.action_key='RegisterEvidenceArtifact' AND r.state='RECORDED'
  AND r.result_projection=jsonb_build_object('artifact_id',a.id,'content_hash',p.content_hash,'status',a.state)
  AND e.subject_ref_kind='ops.evidence_artifact' AND e.subject_ref=a.id AND e.test_id='rule.plan' AND e.environment='DESIGN';
COMMIT;
