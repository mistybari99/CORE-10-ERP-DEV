// Selected CFG-07 approval.threshold and original PublishPolicy / AdoptWorkshopRelease
// wire contracts. These functions validate input shape and exact bytes only. They
// cannot authenticate a publisher, qualify a release or authorize a policy write.
import { createHash } from 'node:crypto';
import { isUuid, semanticHash } from './contract.ts';
import { closed, key, nativeEnvelopeRules, uniqueIds, type Rule } from './native-wire.ts';

export interface ApprovalThresholdParameters {
  readonly action_key: string;
  readonly threshold_amount: string;
  readonly currency: string;
  readonly reviewer_role_keys: readonly string[];
  readonly independent: boolean;
  readonly expiry_minutes: number;
  // Maximum age of a current-authority qualification. Owner-entered, validated and versioned with the settings; NO default exists.
  readonly qualification_age_minutes: number;
  // M041 approval.required_reviewer_count: distinct approving reviewers a request under this policy needs (Owner-entered, no default).
  // Optional only so that settings versions proposed before M041 stay readable; every NEW proposal must carry it (the route and the
  // database refuse a request under a policy without one). The database derives each request's quorum from it; callers never choose it.
  readonly required_reviewer_count?: number;
}
export const QUORUM_MIN=1, QUORUM_MAX=20;
export const validQuorum=(v:unknown):v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>=QUORUM_MIN && v<=QUORUM_MAX;
// The origination policy's maxQualificationAgeMicros is derived ONLY from the validated Owner setting (never invented).
export const maxQualificationAgeMicros=(p:Readonly<Pick<ApprovalThresholdParameters,'qualification_age_minutes'>>):string=>String(BigInt(p.qualification_age_minutes)*60_000_000n);
export function parseApprovalThresholdParameters(input: unknown): Readonly<ApprovalThresholdParameters> {
  const valid = closed<ApprovalThresholdParameters>(input, {
    action_key:key,
    threshold_amount:v=>typeof v==='string' && v.length<=36 && /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/.test(v),
    currency:v=>typeof v==='string' && /^[A-Z]{3}$/.test(v),
    reviewer_role_keys:v=>Array.isArray(v) && v.length>0 && v.every(key) && new Set(v).size===v.length,
    independent:v=>typeof v==='boolean',
    expiry_minutes:v=>typeof v==='number' && Number.isSafeInteger(v) && v>=1,
    qualification_age_minutes:v=>typeof v==='number' && Number.isSafeInteger(v) && v>=1 && v<=525600*100,
  },{required_reviewer_count:validQuorum});
  if (!valid) throw new TypeError('invalid_approval_parameters');
  return Object.freeze({...input,reviewer_role_keys:Object.freeze([...input.reviewer_role_keys])});
}
// This helper is for a selected artifact format whose exact registered schema
// stores the typed parameter object directly. It never accepts a caller's
// asserted digest as proof; the caller must obtain both bytes and expected
// digest from the same verified native artifact/intent and qualify that format.
export function parseApprovalParameterArtifact(bytes: Uint8Array, expectedDigest: string) {
  if (!nativeEnvelopeRules.payload_hash(expectedDigest) || createHash('sha256').update(bytes).digest('hex')!==expectedDigest) {
    throw new TypeError('approval_artifact_digest_mismatch');
  }
  return parseApprovalThresholdParameters(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
}

type Action='PublishPolicy'|'AdoptWorkshopRelease';
interface PolicyEnvelope<A extends Action> {
  readonly command_id:string; readonly tenant_id:string; readonly scope_id:string;
  readonly action:A; readonly contract_version:'0.3-audit-candidate'; readonly idempotency_key:string;
  readonly occurred_at:string; readonly correlation_id:string; readonly payload_hash:string;
  readonly channel:'WEB'|'PWA'|'POS'|'PAPER'|'API'|'DEVICE'|'SYSTEM';
  readonly occurrence_id?:string; readonly origin_id?:string; readonly entity_id?:string;
  readonly business_id?:string; readonly site_id?:string; readonly location_id?:string;
  readonly aggregate_id?:string; readonly expected_version?:number; readonly policy_version_id?:string;
  readonly evidence_ids?:readonly string[];
}
interface PublishPayload { readonly policy_kind:string; readonly scope_id:string; readonly definition_version:string;
  readonly effective_from:string; readonly proof_id:string; }
interface AdoptPayload { readonly release_id:string; readonly scope_id:string;
  readonly effective_from:string; readonly test_receipt_id:string; }
const optionalEnvelope={occurrence_id:isUuid,origin_id:key,entity_id:isUuid,business_id:isUuid,site_id:isUuid,
  location_id:isUuid,aggregate_id:isUuid,expected_version:(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0,
  policy_version_id:isUuid,evidence_ids:uniqueIds};
function parseWire<A extends Action,P extends {scope_id:string}>(input:unknown,action:A,payloadRules:Record<string,Rule>) {
  if (!closed<{envelope:unknown;payload:unknown}>(input,{envelope:()=>true,payload:()=>true},{})) throw new TypeError('invalid_envelope');
  const {envelope,payload}=input;
  if (!closed<PolicyEnvelope<A>>(envelope,{...nativeEnvelopeRules,tenant_id:isUuid,scope_id:isUuid,action:v=>v===action},optionalEnvelope) ||
      !closed<P>(payload,payloadRules,{}) || semanticHash(payload)!==envelope.payload_hash ||
      payload.scope_id.toLowerCase()!==envelope.scope_id.toLowerCase()) throw new TypeError('invalid_policy_wire');
  return Object.freeze({envelope:Object.freeze({...envelope,...(envelope.evidence_ids&&{evidence_ids:Object.freeze([...envelope.evidence_ids])})}),
    payload:Object.freeze({...payload})});
}
export function parsePublishPolicy(input:unknown) {
  return parseWire<'PublishPolicy',PublishPayload>(input,'PublishPolicy',{policy_kind:key,scope_id:isUuid,
    definition_version:isUuid,effective_from:nativeEnvelopeRules.occurred_at,proof_id:isUuid});
}
export function parseAdoptWorkshopRelease(input:unknown) {
  return parseWire<'AdoptWorkshopRelease',AdoptPayload>(input,'AdoptWorkshopRelease',{release_id:isUuid,scope_id:isUuid,
    effective_from:nativeEnvelopeRules.occurred_at,test_receipt_id:isUuid});
}
