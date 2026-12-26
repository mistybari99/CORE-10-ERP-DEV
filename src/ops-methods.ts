import {R, C, type OpSpec} from './ops-spec.ts';

// The method definition path of 053 as 132 opened it for the stock valuation method (Center K-159 (1), K-160). The paper itself goes through
// OpenEvidenceIntent and the rule evidence command. method_definitions says what each step needs: the next version key, the release to
// prove, the digest a platform person reviews, the review to register with, the request, its approval and the definition in force.
// Every command needs that read: without it nobody can name the rows it takes.
const M=(action:string,fields:OpSpec['fields']):OpSpec=>({...C(action,fields),requiresReads:['method_definitions']});
export const METHOD_OPS = {
  // no action: the valuation of the stock; PublishRecipeBOM: the method of recipes (196, K-209 (4))
  method_definitions:R({action_key:'key?'}),
  record_release_evidence:M('RecordEvidence',{release_id:'uuid',environment:'key',artifact_id:'uuid',artifact_hash:'hash',test_key:'key',result:['PASS','FAIL']}),
  review_capability_registration:M('ReviewCapabilityRegistration',{registration_digest:'hash',decision:['APPROVE','REJECT'],reason:'text',valid_until:'instant'}),
  // no method registered here depends on another capability: the writer's dependency list is empty and is not offered
  register_capability:M('RegisterCapability',{action_key:'key',handler_key:'key',schema_version:'key',proof_id:'uuid',review_id:'uuid'}),
  request_method_definition:M('RegisterRuleDefinition',{action_key:'key',version_key:'key',schema_version:'key',artifact_id:'uuid',artifact_hash:'hash',intent_id:'uuid',valid_until:'instant'}),
  register_method_definition:M('RegisterRuleDefinition',{approval_id:'uuid',effective_from:'instant',effective_to:'instant?'}),
} satisfies Record<string,OpSpec>;
