import { isUuid, semanticHash, type VerifiedSession } from './contract.ts';

// master/current/02_COMMAND_DESIGN_CANDIDATE.json, shared_request_envelope and
// commands/3 (ResolveScope 0.4-semantic-audit-candidate, TENANT_SCOPE).
export interface ResolveScopeSession extends VerifiedSession {
  scope_id: string;
}
export interface ResolveScopeBackend {
  verifySubject(authorization: string): Promise<string | null>;
  resolveRootMembership(verifiedSubject: string, tenantId: string, scopeId: string): Promise<ResolveScopeSession | null>;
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

type Rule = (v: unknown) => boolean;
function closed<T extends object>(
  value: unknown, required: Record<string, Rule>, optional: Record<string, Rule>
): value is T {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const fields: Record<string, unknown> = value as Record<string, unknown>;
  return Object.keys(required).every(key => Object.hasOwn(fields, key)) &&
    Object.keys(fields).every(key => {
      if (Object.hasOwn(required, key)) return required[key](fields[key]);
      return Object.hasOwn(optional, key) && optional[key](fields[key]);
    });
}
function key(v: unknown): boolean {
  return typeof v === 'string' && /^[A-Za-z0-9_.:/-]{1,160}$/.test(v);
}
function uniqueIds(v: unknown): boolean {
  if (!Array.isArray(v) || v.length > 1000) return false;
  const seen = new Set<string>();
  for (const id of v) {
    if (!isUuid(id)) return false;
    seen.add(id.toLowerCase());
  }
  return seen.size === v.length;
}
function fieldPaths(v: unknown): boolean {
  return Array.isArray(v) && v.length <= 500 && new Set(v).size === v.length &&
    v.every(field => typeof field === 'string' && field.length > 0 && [...field].length <= 300);
}

// UTC insertions pinned by migration 007 and tests/data/leapseconds.
const leapDays = new Set([
  '1972-06-30','1972-12-31','1973-12-31','1974-12-31','1975-12-31','1976-12-31',
  '1977-12-31','1978-12-31','1979-12-31','1981-06-30','1982-06-30','1983-06-30',
  '1985-06-30','1987-12-31','1989-12-31','1990-12-31','1992-06-30','1993-06-30',
  '1994-06-30','1995-12-31','1997-06-30','1998-12-31','2005-12-31','2008-12-31',
  '2012-06-30','2015-06-30','2016-12-31'
]);
const dateTime = /^(\d{4}-\d{2}-\d{2})[Tt]((?:[01]\d|2[0-3]):[0-5]\d):([0-5]\d|60)(?:\.\d+)?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
function instant(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const parts = dateTime.exec(v);
  if (!parts) return false;
  const [, day, hourMinute, seconds, zone] = parts;
  const midnight = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(day+'T')) return false;
  if (seconds !== '60') return true;
  const utc = new Date(day + 'T' + hourMinute + ':59' + zone.toUpperCase()).toISOString();
  return utc.endsWith('T23:59:59.000Z') && leapDays.has(utc.slice(0,10));
}
const channels = new Set(['WEB','PWA','POS','PAPER','API','DEVICE','SYSTEM']);
const envelopeRequired: Record<string, Rule> = {
  command_id:isUuid, tenant_id:isUuid, action:v=>v==='ResolveScope',
  contract_version:v=>v==='0.3-audit-candidate', idempotency_key:key, scope_id:isUuid,
  occurred_at:instant, correlation_id:isUuid,
  payload_hash:v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v),
  channel:v=>typeof v==='string' && channels.has(v)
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
