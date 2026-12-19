// The remote batch path (Q03): one rendered release unit to the Protected DEV database as ONE simple-query message (one transaction),
// over TLS verified against the given authority with the host name checked (remote-tls.mjs) and SCRAM required (the password is never
// sent in clear, even to a server that asks for it). The command line, apply-simple.mjs --remote (run only by
// .github/workflows/protected-dev-db-apply.yml), passes only the pinned Supabase Root 2021 CA; deploy/release-check.py passes a throwaway
// authority to run this same function end to end on a disposable PostgreSQL. It reports exactly one outcome (review 2026-12-10 S2; Q03):
// - "not connected": nothing was sent yet (TLS, authentication, network, or the ledger read before the batch was refused);
// - "batch committed" as soon as the server confirms the batch;
// - "not committed" only for a server ERROR (severity ERROR inside the one simple query aborts its implicit transaction); a server error is
//   printed as its SQLSTATE only, never the server message (H-16.3, describeError below);
// - anything else once the batch was sent, including FATAL or pooler errors that can arrive after a commit, is "outcome unknown":
//   read foundation.migration before any re-dispatch.
import postgres from 'postgres';
import { verifiedTls } from './remote-tls.mjs';

const LEDGER = 'SELECT count(*)::int AS n, max(sequence)::int AS m FROM foundation.migration';
const text = e => String(e?.message ?? e);
// H-16.3: an error the SERVER sent (a refusal) is printed as its SQLSTATE only, never the server's message, which can quote data (as
// readonly-query.mjs does); a client-side error (TLS, network, authentication setup) keeps its own text, which names no data.
export function describeError(e) {
  if (e instanceof postgres.PostgresError) {
    const code = typeof e.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(e.code) ? e.code : 'unknown';
    return `server error, SQLSTATE ${code}`;
  }
  return text(e);
}

// The one connection shape of the remote path (also used by readonly-query.mjs): verified TLS against the given authority with the host name
// checked, SCRAM required, one connection, no prepared statements. verifiedTls refuses an address or a malformed authority before any socket.
export function remoteConnection(env, ca) {
  return postgres({ host: env.PGHOST, port: Number(env.PGPORT), user: env.PGUSER, database: env.PGDATABASE, max: 1, onnotice: () => {},
    password: env.PGPASSWORD, ssl: verifiedTls(ca, env.PGHOST), require_auth: 'scram-sha-256', prepare: false });
}

export async function applyRemote(env, ca, unit) {
  let sql, sent = false, committed = false;
  try {
    sql = remoteConnection(env, ca);
    const [before] = await sql.unsafe(LEDGER).simple();
    console.log(`ledger before apply: count ${before.n}, max sequence ${before.m}`);
    sent = true;
    try { await sql.unsafe(unit).simple(); }
    catch (e) {
      console.error(describeError(e));
      console.error(e instanceof postgres.PostgresError && e.severity === 'ERROR'
        ? 'apply-simple: NOT COMMITTED - refused by the server (error above); a refused batch rolls back its one transaction; nothing applied'
        : 'apply-simple: OUTCOME UNKNOWN - no confirmed result (connection, FATAL or pooler error); read foundation.migration before any re-dispatch');
      return 1;
    }
    committed = true;
    console.log('apply-simple: BATCH COMMITTED (one transaction)');
    const [after] = await sql.unsafe(LEDGER).simple();
    console.log(`ledger after apply: count ${after.n}, max sequence ${after.m}`);
    return 0;
  } catch (e) {
    console.error(describeError(e));
    console.error(committed ? 'apply-simple: batch committed, ledger readback failed (error above)'
      : sent ? 'apply-simple: OUTCOME UNKNOWN - no confirmed result (error above); read foundation.migration before any re-dispatch'
      : 'apply-simple: NOT CONNECTED - the session or the ledger read before the batch failed (error above); the batch was not sent; nothing applied');
    return 1;
  } finally {
    if (sql) await sql.end({ timeout: 5 }).catch(() => {});   // the outcome is already printed and returned
  }
}
