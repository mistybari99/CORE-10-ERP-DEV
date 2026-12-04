import { createHash } from 'node:crypto';

export const contractVersion = 'core10.foundation.v1' as const;
export interface Scope {
  tenant_id: string;
  legal_entity_id: string | null;
  business_id: string | null;
  site_id: string | null;
  location_id: string | null;
}
type Json = null | boolean | string | number | Json[] | { [key: string]: Json };
export interface CommandEnvelope extends Scope {
  contract_version: typeof contractVersion;
  command_id: string;
  actor_id: string;
  acting_for: string | null;
  capability_id: string;
  action: string;
  aggregate_id: string;
  expected_version: number;
  occurrence_id: string;
  idempotency_key: string;
  payload: Record<string, Json>;
  payload_hash: string;
  occurred_at: string;
  submitted_at: string;
  policy_version: string;
  evidence_refs: string[];
  channel: string;
  correlation_id: string;
}
export interface VerifiedSession { actor_id: string; scope: Scope }
export interface Denial {
  code: 'scope_denied' | 'writer_not_admitted';
  effect_refs: [];
}
function invalid(): never { throw new TypeError('invalid_envelope'); }
function object(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}
function canonical(value: unknown, depth: number): string {
  if (depth > 48) return invalid();
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonical(v, depth+1)).join(',') + ']';
  if (!object(value)) return invalid();
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k], depth+1)).join(',') + '}';
}
export const canonicalJson = (payload: unknown): string => canonical(payload, 0);
export function semanticHash(payload: unknown): string {
  return createHash('sha256').update(canonical(payload, 0)).digest('hex');
}
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
function instant(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const m = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(v);
  if (!m || !Number.isFinite(Date.parse(v))) return false;
  const day = new Date(m[1]+'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(m[1]+'T');
}
const dimensions = ['legal_entity_id','business_id','site_id','location_id'] as const;
const requiredIds = ['command_id','tenant_id','actor_id','aggregate_id','occurrence_id','policy_version','correlation_id'] as const;
const labels = ['capability_id','action','idempotency_key','channel'] as const;
const keys = new Set([...requiredIds,...dimensions,...labels,'acting_for','payload','payload_hash','contract_version',
  'expected_version','occurred_at','submitted_at','evidence_refs']);
export function validateEnvelope(v: unknown): CommandEnvelope {
  if (!object(v) || Object.keys(v).length !== keys.size || !Object.keys(v).every(k=>keys.has(k))) return invalid();
  if (v.contract_version !== contractVersion || !requiredIds.every(k=>isUuid(v[k]))) return invalid();
  if (![...dimensions,'acting_for'].every(k=>v[k] === null || isUuid(v[k]))) return invalid();
  if (!labels.every(k=>typeof v[k] === 'string' && /^[A-Za-z0-9_.:/-]{1,160}$/.test(v[k]))) return invalid();
  if (typeof v.expected_version !== 'number' || !Number.isSafeInteger(v.expected_version) || v.expected_version < 0) return invalid();
  if (!instant(v.occurred_at) || !instant(v.submitted_at)) return invalid();
  if (!Array.isArray(v.evidence_refs) || !v.evidence_refs.every(isUuid) || new Set(v.evidence_refs).size !== v.evidence_refs.length) return invalid();
  if (!object(v.payload) || semanticHash(v.payload) !== v.payload_hash) return invalid();
  return v as unknown as CommandEnvelope;
}
// A future credential adapter supplies the verified session. Request fields never create it.
export function decideAdmission(e: CommandEnvelope, session: VerifiedSession | null): Denial {
  if (!session || e.acting_for !== null || session.actor_id !== e.actor_id ||
      session.scope.tenant_id !== e.tenant_id || dimensions.some(k=>session.scope[k] !== e[k])) {
    return {code:'scope_denied', effect_refs:[]};
  }
  return {code:'writer_not_admitted', effect_refs:[]};
}
