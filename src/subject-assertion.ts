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
