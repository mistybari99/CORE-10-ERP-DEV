// Apply one rendered release unit as ONE simple-query message, i.e. one implicit transaction, the way the Supabase SQL connector runs
// a multi-statement text (measured on the live project 2026-12-09: one transaction per call). Used by deploy/release-check.py.
// Usage: PGPORT=... node deploy/supabase/apply-simple.mjs <host> <database> <unit.sql>   (local rehearsal: exit 1 and the error on refusal)
// Remote (.github/workflows/protected-dev-db-apply.yml): node deploy/supabase/apply-simple.mjs --remote <unit.sql>, connection only from
// PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment (never argv), refused before connecting if any is missing.
// Q03: TLS is verified against the pinned Supabase Root 2021 CA with the host name checked (remote-tls.mjs; the command line has no other
// authority and no fallback), and SCRAM is required (the password is never sent in clear, even to a server that asks for it).
// It reports exactly one outcome (review 2026-12-10 S2, round 2; Q03):
// - "not connected" when the ledger read before the batch fails (TLS, authentication, network): the batch was not sent;
// - "batch committed" as soon as the server confirms the batch;
// - "not committed" only for a server ERROR (severity ERROR inside the one simple query aborts its implicit transaction);
// - anything else, including FATAL or pooler errors that can arrive after a commit, is "outcome unknown": read foundation.migration
//   before any re-dispatch.
import postgres from 'postgres';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifiedTls, SUPABASE_CA } from './remote-tls.mjs';

const LEDGER = 'SELECT count(*)::int AS n, max(sequence)::int AS m FROM foundation.migration';

// The remote path. `ca` is the authority to verify against: the command line below passes only the pinned file; the rehearsal on a
// disposable PostgreSQL (deploy/release-check.py) passes its own throwaway authority to run this same function end to end.
export async function applyRemote(env, ca, unit) {
  const sql = postgres({ host: env.PGHOST, port: Number(env.PGPORT), user: env.PGUSER, database: env.PGDATABASE, max: 1, onnotice: () => {},
    password: env.PGPASSWORD, ssl: verifiedTls(ca, env.PGHOST), require_auth: 'scram-sha-256', prepare: false });
  try {
    let before;
    try { [before] = await sql.unsafe(LEDGER).simple(); }
    catch (e) {
      console.error(e.message);
      console.error('apply-simple: NOT CONNECTED - no verified, authenticated session (error above); the batch was not sent; nothing applied');
      return 1;
    }
    console.log(`ledger before apply: count ${before.n}, max sequence ${before.m}`);
    try { await sql.unsafe(unit).simple(); }
    catch (e) {
      console.error(e.message);
      console.error(e instanceof postgres.PostgresError && e.severity === 'ERROR'
        ? 'apply-simple: NOT COMMITTED - refused by the server (error above); a refused batch rolls back its one transaction; nothing applied'
        : 'apply-simple: OUTCOME UNKNOWN - no confirmed result (connection, FATAL or pooler error); read foundation.migration before any re-dispatch');
      return 1;
    }
    console.log('apply-simple: BATCH COMMITTED (one transaction)');
    try {
      const [after] = await sql.unsafe(LEDGER).simple();
      console.log(`ledger after apply: count ${after.n}, max sequence ${after.m}`);
    } catch (e) { console.error(`apply-simple: batch committed, ledger readback failed: ${e.message}`); return 1; }
    return 0;
  } finally { await sql.end().catch(() => {}); }   // the outcome is already printed and returned
}

const isMain = (() => { try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; } })();
if (isMain) {
  if (process.argv[2] === '--remote') {
    if (process.argv.length !== 4 || ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGPASSWORD'].some(k => !process.env[k])) {
      console.error('apply-simple: --remote needs PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment and one unit file');
      process.exit(1);
    }
    try { process.exitCode = await applyRemote(process.env, readFileSync(SUPABASE_CA, 'utf8'), readFileSync(process.argv[3], 'utf8')); }
    catch (e) { console.error(`apply-simple: NOT CONNECTED - ${e.message}; the batch was not sent; nothing applied`); process.exitCode = 1; }
  } else {
    const [host, database, file] = process.argv.slice(2);
    const sql = postgres({ host, port: Number(process.env.PGPORT), user: 'postgres', database, max: 1, onnotice: () => {} });
    try { await sql.unsafe(readFileSync(file, 'utf8')).simple(); }
    catch (e) { console.error(e.message); process.exitCode = 1; }
    finally { await sql.end(); }
  }
}
