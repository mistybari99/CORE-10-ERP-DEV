// M040 verified-subject binding (migration 040). Hands the caller's provider token (compact JWS from the Authorization header) to the
// database, which verifies the ES256 signature against its own pinned keys and binds the subject to the CURRENT transaction
// (api.bind_subject). Every api.* function then refuses any other subject in that transaction once the database has a pinned key.
// The application's own verification (verified-subject.ts) still runs first; the database result must name the same subject.
import type postgres from 'postgres';

const COMPACT_JWS = /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;

export function bearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string' || authorization.length > 16400) return null;
  const m = COMPACT_JWS.exec(authorization);
  return m && m[0] === authorization ? m[1] : null;
}

// Binds inside the given transaction; throws restricted_unauthenticated unless the database verified exactly `subject`.
export async function bindSubject(q: postgres.TransactionSql, authorization: string, subject: string): Promise<void> {
  const token = bearerToken(authorization);
  if (!token) throw new TypeError('restricted_unauthenticated');
  let bound: string | undefined;
  try {
    [{ subject: bound }] = await q<{ subject: string }[]>`SELECT subject FROM api.bind_subject(${token}::text)`;
  } catch (e) {
    if ((e as { code?: string })?.code === '42501') throw new TypeError('restricted_unauthenticated');
    throw e;
  }
  if (bound !== subject) throw new TypeError('restricted_unauthenticated');
}

// UI-F1 (040 compatibility stage): bind when the database requires it. api.bind_subject is tried inside a savepoint; while no trust key is
// pinned the database itself answers 42501 / not_configured and the call proceeds unbound (exactly the pre-040 behaviour, which is then
// still allowed by api._require_verified_subject). Once a key is pinned every other refusal, a missing token or a different subject is
// restricted_unauthenticated. The database, not this process, decides which stage applies.
export async function bindSubjectWhenRequired(q: postgres.TransactionSql, authorization: string | undefined, subject: string): Promise<void> {
  const token = bearerToken(authorization);
  let bound: string | undefined;
  try {
    bound = await q.savepoint(async sp => (await sp<{ subject: string }[]>`SELECT subject FROM api.bind_subject(${token}::text)`)[0]?.subject);
  } catch (e) {
    const err = e as { code?: string; detail?: string };
    if (err?.code === '42501' && err.detail === 'not_configured') return;
    if (err?.code === '42501') throw new TypeError('restricted_unauthenticated');
    throw e;
  }
  if (bound !== subject) throw new TypeError('restricted_unauthenticated');
}

export type SubjectBinding = boolean | 'when_required';
// The binder for a RestrictedOptions.bindSubject setting: true = always bind (strict), 'when_required' = as the database requires, false = never.
export function subjectBinder(mode: SubjectBinding | undefined):
    ((q: postgres.TransactionSql, authorization: string | undefined, subject: string) => Promise<void>) | null {
  if (mode === 'when_required') return bindSubjectWhenRequired;
  if (mode === true) return (q, authorization, subject) => bindSubject(q, authorization ?? '', subject);
  return null;
}
