import type {OpSpec} from './workspace-console-route.ts';

export const EVIDENCE_OPS = {
  evidence_places:{kind:'read',outcome:'SUPPORTED',fields:{}},
  evidence_intents:{kind:'read',outcome:'SUPPORTED',fields:{}},
  open_evidence_intent:{
    kind:'command',requiresRead:'evidence_intents',action:'OpenEvidenceIntent',outcome:'SUPPORTED',
    fields:{intent_kind:['CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT'],
      intent_key:'intent_text',target_key:'intent_text',version_key:'intent_text',target_digest:'hash',expires_at:'expiry'}
  }
} satisfies Record<string,OpSpec>;

const artifactFields={intent_id:'uuid',quarantine_id:'uuid',expected_content_hash:'hash',captured_at:'expiry',
  source_description:'source_description',content_base64:'evidence_bytes'} as const;
export const ARTIFACT_OPS={
  rule_evidence:{kind:'read',outcome:'SUPPORTED',fields:{}},
  opening_evidence:{kind:'read',outcome:'SUPPORTED',fields:{}},
  register_rule_definition_evidence:{kind:'command',action:'RegisterRuleDefinitionEvidence',requiresRead:'rule_evidence',
    outcome:'SUPPORTED',fields:artifactFields},
  register_opening_source_evidence:{kind:'command',action:'RegisterOpeningSourceEvidence',requiresRead:'opening_evidence',
    outcome:'SUPPORTED',fields:artifactFields}
} satisfies Record<string,OpSpec>;
