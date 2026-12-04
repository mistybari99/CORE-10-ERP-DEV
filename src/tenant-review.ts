// Transport-only preflight. A valid intent or vote request is never a durable
// stage, completed POL review, grant, or permission to apply the target.
import { isUuid, semanticHash } from './contract.ts';
import { closed, key, nativeEnvelopeRules, uniqueIds, type Rule } from './native-wire.ts';
import { classificationSubjectKind, classificationIntentVersion, validClassificationSubject,
  classificationSubjectDigest, type InitialOwnedClassificationSubject } from './initial-owned-classification.ts';

const target = 'RegisterRuleDefinition' as const;
// work/integration/final/review_targets.json#/targets/13
const intentVersion = '0.11-part02-e10-design-candidate-pol-intent-1' as const;
export const r2DefinitionIntentVersion = '0.1-cp0024-r2-design-registerruledefinition-pol-intent-1' as const;
type Action = 'RequestAction' | 'ReviewAction';
interface Envelope<A extends Action> {
  readonly command_id: string; readonly tenant_id: string; readonly scope_id: string;
  readonly action: A; readonly contract_version: '0.3-audit-candidate'; readonly idempotency_key: string;
  readonly occurred_at: string; readonly correlation_id: string; readonly payload_hash: string;
  readonly channel: 'WEB'|'PWA'|'POS'|'PAPER'|'API'|'DEVICE'|'SYSTEM';
  readonly occurrence_id?: string; readonly origin_id?: string; readonly entity_id?: string;
  readonly business_id?: string; readonly site_id?: string; readonly location_id?: string;
  readonly aggregate_id?: string; readonly expected_version?: number; readonly policy_version_id?: string;
  readonly evidence_ids?: readonly string[];
}
interface Definition {
  readonly family_key: string; readonly version_key: string; readonly scope_id: string; readonly schema_version: string;
  readonly definition_artifact_id: string; readonly definition_hash: string; readonly effective_from: string;
  readonly effective_to?: string; readonly evidence_intent_id: string;
}
interface Intent {
  readonly action_key: typeof target; readonly scope_id: string; readonly reason: string;
  readonly requested_payload: {readonly action_key: typeof target; readonly schema_version: typeof intentVersion | typeof r2DefinitionIntentVersion;
    readonly payload: Definition};
  readonly evidence_ids?: readonly string[]; readonly source_expected_version?: number; readonly scenario_decision_version_id?: string;
}
interface Vote {
  readonly request_id: string; readonly decision: 'APPROVE'|'REJECT'|'RETURN'|'ACKNOWLEDGE'; readonly reason: string;
  readonly expected_request_version: number; readonly review_stage_key: string; readonly request_payload_hash: string;
  readonly route_version_id: string; readonly stage_assignment_id: string; readonly evidence_ids?: readonly string[];
}
const version: Rule = v=>typeof v==='number' && Number.isSafeInteger(v) && v>=0;
const reason: Rule = v=>typeof v==='string' && v.length>0 && v.length<=8000 && [...v].length<=4000;
const optionalEnvelope = {
  occurrence_id:isUuid,origin_id:key,entity_id:isUuid,business_id:isUuid,site_id:isUuid,location_id:isUuid,
  aggregate_id:isUuid,expected_version:version,policy_version_id:isUuid,evidence_ids:uniqueIds,
};
function snapshot<T extends object>(value: T): Readonly<T> {
  const copy=structuredClone(value);
  function freeze(object: object): void {
    for (const child of Object.values(object)) if (child && typeof child==='object') freeze(child);
    Object.freeze(object);
  }
  freeze(copy);
  return copy;
}
function wire<A extends Action,P extends object>(
  value: unknown, action: A, required: Record<string,Rule>, optional: Record<string,Rule>,
) {
  if (!closed<{envelope:unknown;payload:unknown}>(value,{envelope:()=>true,payload:()=>true},{})) throw new TypeError('invalid_envelope');
  const {envelope,payload}=value;
  if (!closed<Envelope<A>>(envelope,{...nativeEnvelopeRules,tenant_id:isUuid,scope_id:isUuid,action:v=>v===action},optionalEnvelope) ||
      !closed<P>(payload,required,optional) || semanticHash(payload)!==envelope.payload_hash) throw new TypeError('invalid_envelope');
  return snapshot({envelope,payload});
}

const definition: Rule = v=>closed<Definition>(v,{
  family_key:key,version_key:key,scope_id:isUuid,schema_version:key,definition_artifact_id:isUuid,
  definition_hash:nativeEnvelopeRules.payload_hash,effective_from:nativeEnvelopeRules.occurred_at,evidence_intent_id:isUuid,
},{effective_to:nativeEnvelopeRules.occurred_at});
const nestedIntentFor = (selectedVersion:string):Rule => v=>closed<Intent['requested_payload']>(v,{
  action_key:v=>v===target,schema_version:v=>v===selectedVersion,payload:definition,
},{});

function parseDefinitionIntent(input:unknown, selectedVersion:string) {
  const request=wire<'RequestAction',Intent>(input,'RequestAction',{
    action_key:v=>v===target,scope_id:isUuid,requested_payload:nestedIntentFor(selectedVersion),reason,
  },{evidence_ids:uniqueIds,source_expected_version:version,scenario_decision_version_id:isUuid});
  const scope=request.envelope.scope_id.toLowerCase();
  if (request.payload.scope_id.toLowerCase()!==scope || request.payload.requested_payload.payload.scope_id.toLowerCase()!==scope) {
    throw new TypeError('invalid_review_scope');
  }
  return request;
}

export function parseDefinitionReviewIntent(input:unknown) {return parseDefinitionIntent(input,intentVersion);}
// The selected R02 registration intent is separate from the historical wire.
export function parseR2ApprovalDefinitionReviewIntent(input:unknown) {
  const request=parseDefinitionIntent(input,r2DefinitionIntentVersion);
  if(request.payload.requested_payload.payload.family_key!=="APPROVAL")throw new TypeError("invalid_approval_family");
  return request;
}

// Owner amendment A/v1 is a review-only subject, not a nested business command.
interface ClassificationIntent {
  readonly action_key: typeof classificationSubjectKind; readonly scope_id: string; readonly reason: string;
  readonly requested_payload: {readonly action_key: typeof classificationSubjectKind;
    readonly schema_version: typeof classificationIntentVersion; readonly payload: InitialOwnedClassificationSubject};
  readonly evidence_ids?: readonly string[];
}
const classificationNested: Rule = v=>closed<ClassificationIntent['requested_payload']>(v,{
  action_key:v=>v===classificationSubjectKind,schema_version:v=>v===classificationIntentVersion,
  payload:validClassificationSubject,
},{});

// Parse and compare against the exact server-reconstructed subject. Passing this
// preflight never creates a POL request, decision, approval or permitted effect.
export function parseInitialOwnedClassificationReviewIntent(input: unknown, expected: Readonly<InitialOwnedClassificationSubject>) {
  const request=wire<'RequestAction',ClassificationIntent>(input,'RequestAction',{
    action_key:v=>v===classificationSubjectKind,scope_id:isUuid,requested_payload:classificationNested,reason,
  },{evidence_ids:uniqueIds});
  const {envelope,payload}=request;
  const subject=payload.requested_payload.payload;
  if (envelope.entity_id!==undefined || envelope.business_id!==undefined || envelope.site_id!==undefined ||
      envelope.location_id!==undefined || envelope.tenant_id.toLowerCase()!==subject.tenant_id.toLowerCase() ||
      envelope.scope_id.toLowerCase()!==subject.root_scope_id.toLowerCase() ||
      payload.scope_id.toLowerCase()!==subject.root_scope_id.toLowerCase() ||
      classificationSubjectDigest(subject)!==classificationSubjectDigest(expected)) {
    throw new TypeError('invalid_classification_binding');
  }
  return request;
}

// master/current/02_COMMAND_DESIGN_CANDIDATE.json#/commands/7/request_schema
export function parseReviewVoteRequest(input: unknown) {
  return wire<'ReviewAction',Vote>(input,'ReviewAction',{
    request_id:isUuid,decision:v=>v==='APPROVE'||v==='REJECT'||v==='RETURN'||v==='ACKNOWLEDGE',reason,
    expected_request_version:version,review_stage_key:key,request_payload_hash:nativeEnvelopeRules.payload_hash,
    route_version_id:isUuid,stage_assignment_id:isUuid,
  },{evidence_ids:uniqueIds});
}
