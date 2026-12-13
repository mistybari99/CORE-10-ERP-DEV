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

// UI-F1: the composed runtime binds every session, workspace and settings call it makes for a caller, but only where the database asks for it.
// Compatibility stage (no provider key pinned in iam.subject_trust_key): api.bind_subject refuses with DETAIL not_configured and every api.*
// function accepts the unbound subject, so nothing is bound and the call goes on. Once a key is pinned the token MUST bind to exactly
// `subject`, otherwise restricted_unauthenticated. A missing or malformed bearer binds nothing: the database then refuses the unbound subject
// itself (42501) wherever a key is pinned. The attempt runs in a savepoint so a refusal never aborts the caller's transaction.
// Returns whether the subject is now bound: false for no bearer token or no subject key pinned here (the M1b release probe reads it).
export async function bindSubjectIfRequired(q: postgres.TransactionSql, authorization: string, subject: string): Promise<boolean> {
  const token = bearerToken(authorization);
  if (!token) return false;
  let bound: string | undefined;
  try {
    [{ subject: bound }] = await q.savepoint(sp => sp<{ subject: string }[]>`SELECT subject FROM api.bind_subject(${token}::text)`);
  } catch (e) {
    // Only api.bind_subject's own refusal ('subject assertion refused', 42501, reason in DETAIL) is read here (review round 1 F3): its
    // not_configured reason goes on unbound, any other reason is unauthenticated. Every other fault, a 42501 privilege fault included, is
    // rethrown, so a grant or configuration fault surfaces as an outage and never as "not signed in".
    const err = e as { code?: string; message?: string; detail?: string };
    if (err?.code !== '42501' || err.message !== 'subject assertion refused') throw e;
    if (err.detail === 'not_configured') return false;
    throw new TypeError('restricted_unauthenticated');
  }
  if (bound !== subject) throw new TypeError('restricted_unauthenticated');
  return true;
}
