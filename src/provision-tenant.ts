import { isUuid, semanticHash } from './contract.ts';
import { closed, key, nativeEnvelopeRules, uniqueIds } from './native-wire.ts';

// master/current/02_COMMAND_DESIGN_CANDIDATE.json#/commands/99 and /platform_bootstrap_envelope
export const provisionTenantVersion = '0.4-semantic-audit-candidate' as const;

export interface ProvisionTenantEnvelope {
  readonly command_id: string;
  readonly action: 'ProvisionTenant';
  readonly contract_version: '0.3-audit-candidate';
  readonly idempotency_key: string;
  readonly occurred_at: string;
  readonly correlation_id: string;
  readonly payload_hash: string;
  readonly channel: 'WEB' | 'PWA' | 'POS' | 'PAPER' | 'API' | 'DEVICE' | 'SYSTEM';
  readonly origin_id?: string;
  readonly evidence_ids?: readonly string[];
}

export interface ProvisionTenantPayload {
  readonly tenant_name: string;
  readonly owner_principal_id: string;
  readonly plan_version_id: string;
  readonly setup_key: string;
  readonly tenant_class: 'OWNED_EMPIRE' | 'INDEPENDENT';
  readonly activation_review_id: string;
}

export interface ProvisionTenantRequest {
  readonly envelope: ProvisionTenantEnvelope;
  readonly payload: ProvisionTenantPayload;
  readonly reviewRequestDigest: string;
}

const envelopeRequired = {
  ...nativeEnvelopeRules,
  action: (value: unknown) => value === 'ProvisionTenant'
};
const envelopeOptional = {origin_id: key, evidence_ids: uniqueIds};
const payloadRequired = {
  tenant_name: (value: unknown) => typeof value === 'string' && value.length > 0 &&
    value.length <= 8000 && [...value].length <= 4000,
  owner_principal_id: isUuid,
  plan_version_id: isUuid,
  setup_key: key,
  tenant_class: (value: unknown) => value === 'OWNED_EMPIRE' || value === 'INDEPENDENT',
  activation_review_id: isUuid
};

export function parseProvisionTenant(input: unknown): ProvisionTenantRequest {
  if (!closed<{envelope: unknown; payload: unknown}>(input, {envelope: () => true, payload: () => true}, {})) {
    throw new TypeError('invalid_envelope');
  }
  if (!closed<ProvisionTenantEnvelope>(input.envelope, envelopeRequired, envelopeOptional) ||
      !closed<ProvisionTenantPayload>(input.payload, payloadRequired, {})) {
    throw new TypeError('invalid_envelope');
  }

  const payload = Object.freeze({...input.payload});
  const envelope = Object.freeze({
    ...input.envelope,
    ...(input.envelope.evidence_ids && {evidence_ids: Object.freeze([...input.envelope.evidence_ids])})
  });
  if (semanticHash(payload) !== envelope.payload_hash) throw new TypeError('invalid_envelope');

  // Table 415 binds the independent review to the business request, with the
  // review's own identity omitted. The wire hash above covers all six fields.
  const {activation_review_id: _reviewId, ...reviewBasis} = payload;
  return Object.freeze({envelope, payload, reviewRequestDigest: semanticHash(reviewBasis)});
}
