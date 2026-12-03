import { isUuid } from './contract.ts';

export type Rule = (v: unknown) => boolean;
export function closed<T extends object>(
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
export function key(v: unknown): boolean {
  return typeof v === 'string' && /^[A-Za-z0-9_.:/-]{1,160}$/.test(v);
}
export function uniqueIds(v: unknown): boolean {
  if (!Array.isArray(v) || v.length > 1000) return false;
  const seen = new Set<string>();
  for (const id of v) {
    if (!isUuid(id)) return false;
    seen.add(id.toLowerCase());
  }
  return seen.size === v.length;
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
export const nativeEnvelopeRules: Readonly<Record<string, Rule>> = Object.freeze({
  command_id: isUuid,
  contract_version: (value: unknown) => value === '0.3-audit-candidate',
  idempotency_key: key,
  occurred_at: instant,
  correlation_id: isUuid,
  payload_hash: (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value),
  channel: (value: unknown) => typeof value === 'string' && channels.has(value)
});
