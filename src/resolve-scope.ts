import { isUuid, semanticHash, type VerifiedSession } from './contract.ts';
import type {DirectScopeDenial} from './resolve-authority.ts';
import { closed, key, nativeEnvelopeRules, uniqueIds, type Rule } from './native-wire.ts';

// master/current/02_COMMAND_DESIGN_CANDIDATE.json, shared_request_envelope and
// commands/3 (ResolveScope 0.4-semantic-audit-candidate, TENANT_SCOPE).
export interface ResolveScopeSession extends VerifiedSession {
  scope_id: string;
}
export interface ResolveScopeBackend {
  verifySubject(authorization: string): Promise<string | null>;
  resolveDirectDenial?(authorization:string,subject:string,actor:string,request:ResolveScopeRequest):Promise<DirectScopeDenial|null>;
  resolveRootMembership(verifiedSubject: string, tenantId: string, scopeId: string, authorization?: string): Promise<ResolveScopeSession | null>;
}
interface ScopeEnvelope {
  command_id: string;
  tenant_id: string;
  action: 'ResolveScope';
  contract_version: '0.3-audit-candidate';
  idempotency_key: string;
  scope_id: string;
  occurred_at: string;
  correlation_id: string;
  payload_hash: string;
  channel: 'WEB' | 'PWA' | 'POS' | 'PAPER' | 'API' | 'DEVICE' | 'SYSTEM';
  occurrence_id?: string;
  origin_id?: string;
  entity_id?: string;
  business_id?: string;
  site_id?: string;
  location_id?: string;
  aggregate_id?: string;
  expected_version?: number;
  policy_version_id?: string;
  evidence_ids?: string[];
}
interface ScopePayload {
  action_key: string;
  scope_id: string;
  amount?: string;
  currency?: string;
  record_refs?: string[];
  requested_field_paths?: string[];
  context_rule_ref?: string;
}
export interface ResolveScopeRequest {
  envelope: ScopeEnvelope;
  payload: ScopePayload;
}
export class ScopeMismatch extends Error {
  constructor() { super('scope_denied'); }
}

function fieldPaths(v: unknown): boolean {
  return Array.isArray(v) && v.length <= 500 && new Set(v).size === v.length &&
    v.every(field => typeof field === 'string' && field.length > 0 && [...field].length <= 300);
}

const envelopeRequired: Record<string, Rule> = {
  ...nativeEnvelopeRules, tenant_id:isUuid, action:v=>v==='ResolveScope', scope_id:isUuid
};
const envelopeOptional: Record<string, Rule> = {
  occurrence_id:isUuid, origin_id:key, entity_id:isUuid, business_id:isUuid, site_id:isUuid,
  location_id:isUuid, aggregate_id:isUuid, policy_version_id:isUuid, evidence_ids:uniqueIds,
  expected_version:v=>typeof v==='number' && Number.isSafeInteger(v) && v>=0
};
const payloadRequired = {action_key:key, scope_id:isUuid};
const payloadOptional: Record<string, Rule> = {
  amount:v=>typeof v==='string' && v.length<=36 && /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/.test(v),
  currency:v=>typeof v==='string' && /^[A-Z]{3}$/.test(v), context_rule_ref:isUuid,
  record_refs:uniqueIds, requested_field_paths:fieldPaths
};
const sameId = (id: string, trusted: string | null): boolean => isUuid(trusted) && id.toLowerCase() === trusted.toLowerCase();

export function parseResolveScope(input: unknown): ResolveScopeRequest {
  const wire = {envelope: () => true, payload: () => true};
  if (!closed<{envelope:unknown; payload:unknown}>(input, wire, {})) throw new TypeError('invalid_envelope');
  const { envelope, payload } = input;
  if (!closed<ScopeEnvelope>(envelope,envelopeRequired,envelopeOptional) ||
      !closed<ScopePayload>(payload,payloadRequired,payloadOptional) ||
      (payload.amount !== undefined && payload.currency === undefined) ||
      semanticHash(payload) !== envelope.payload_hash) throw new TypeError('invalid_envelope');

  if (!sameId(envelope.scope_id,payload.scope_id)) throw new ScopeMismatch();
  return {envelope,payload};
}

export function matchesResolveScopeRoot(request: ResolveScopeRequest, session: ResolveScopeSession | null): boolean {
  if (!session || !isUuid(session.actor_id)) return false;
  const {envelope} = request;
  const scope = session.scope;
  return sameId(envelope.tenant_id,scope.tenant_id) && sameId(envelope.scope_id,session.scope_id) &&
    scope.legal_entity_id === null && scope.business_id === null && scope.site_id === null && scope.location_id === null &&
    envelope.entity_id === undefined && envelope.business_id === undefined &&
    envelope.site_id === undefined && envelope.location_id === undefined;
}
