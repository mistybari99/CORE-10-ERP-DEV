import type {OpSpec} from './workspace-console-route.ts';

export const EVIDENCE_OPS = {
  evidence_intents:{kind:'read',outcome:'SUPPORTED',fields:{}},
  open_evidence_intent:{
    kind:'command',requiresRead:'evidence_intents',action:'OpenEvidenceIntent',outcome:'SUPPORTED',
    fields:{intent_kind:['CAPABILITY_BLUEPRINT','RULE_DEFINITION','OPENING_IMPORT'],
      intent_key:'intent_text',target_key:'intent_text',version_key:'intent_text',target_digest:'hash',expires_at:'expiry'}
  }
} satisfies Record<string,OpSpec>;
