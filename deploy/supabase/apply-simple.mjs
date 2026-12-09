// Apply one rendered release unit as ONE simple-query message, i.e. one implicit transaction, the way the Supabase SQL connector runs
// a multi-statement text (measured on the live project 2026-12-09: one transaction per call). Used by deploy/release-check.py.
// Usage: PGPORT=... node deploy/supabase/apply-simple.mjs <host> <database> <unit.sql>   (local rehearsal: exit 1 and the error on refusal)
// Remote (.github/workflows/protected-dev-db-apply.yml): node deploy/supabase/apply-simple.mjs --remote <unit.sql>, connection only from
// PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment (never argv), TLS required and SCRAM required (the password is
// never sent in clear, even to a server that asks for it), refused before connecting if any is missing. It reports exactly one outcome
// (review 2026-12-10 S2, round 2): "batch committed" as soon as the server confirms; "not committed" only for a server ERROR (severity
// ERROR inside the one simple query aborts its implicit transaction); anything else, including FATAL or pooler errors that can arrive
// after a commit, is "outcome unknown": read foundation.migration before any re-dispatch.
import postgres from 'postgres';
import {readFileSync} from 'node:fs';
const remote = process.argv[2] === '--remote';
const env = ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGPASSWORD'];
if (remote && (process.argv.length !== 4 || env.some(k => !process.env[k]))) {
  console.error('apply-simple: --remote needs PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment and one unit file');
  process.exit(1);
}
const [host, database, file] = remote ? [process.env.PGHOST, process.env.PGDATABASE, process.argv[3]] : process.argv.slice(2);
const sql = postgres({host, port: Number(process.env.PGPORT), user: remote ? process.env.PGUSER : 'postgres', database, max: 1, onnotice: () => {},
  ...(remote ? {password: process.env.PGPASSWORD, ssl: 'require', require_auth: 'scram-sha-256', prepare: false} : {})});
try {
  try { await sql.unsafe(readFileSync(file, 'utf8')).simple(); }
  catch (e) {
    console.error(e.message);
    if (remote) console.error(e instanceof postgres.PostgresError && e.severity === 'ERROR'
      ? 'apply-simple: NOT COMMITTED - refused by the server (error above); a refused batch rolls back its one transaction; nothing applied'
      : 'apply-simple: OUTCOME UNKNOWN - no confirmed result (connection, FATAL or pooler error); read foundation.migration before any re-dispatch');
    process.exitCode = 1;
  }
  if (remote && process.exitCode !== 1) {
    console.log('apply-simple: BATCH COMMITTED (one transaction)');
    try {
      const [l] = await sql.unsafe('SELECT count(*)::int AS n, max(sequence)::int AS m FROM foundation.migration').simple();
      console.log(`ledger after apply: count ${l.n}, max sequence ${l.m}`);
    } catch (e) { console.error(`apply-simple: batch committed, ledger readback failed: ${e.message}`); process.exitCode = 1; }
  }
}
finally { await sql.end(); }
