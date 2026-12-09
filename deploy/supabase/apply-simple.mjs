// Apply one rendered release unit as ONE simple-query message, i.e. one implicit transaction, the way the Supabase SQL connector runs
// a multi-statement text (measured on the live project 2026-12-09: one transaction per call). Used by deploy/release-check.py.
// Usage: PGPORT=... node deploy/supabase/apply-simple.mjs <host> <database> <unit.sql>   (exit 1 and the error on refusal; nothing applied)
// Remote (.github/workflows/protected-dev-db-apply.yml): node deploy/supabase/apply-simple.mjs --remote <unit.sql>, connection only from
// PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment (never argv), TLS required; refused before connecting if any is
// missing; after a successful apply it prints the ledger count and maximum sequence.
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
  ...(remote ? {password: process.env.PGPASSWORD, ssl: 'require', prepare: false} : {})});
try {
  await sql.unsafe(readFileSync(file, 'utf8')).simple();
  if (remote) {
    const [l] = await sql.unsafe('SELECT count(*)::int AS n, max(sequence)::int AS m FROM foundation.migration').simple();
    console.log(`ledger after apply: count ${l.n}, max sequence ${l.m}`);
  }
}
catch (e) { console.error(e.message); process.exitCode = 1; }
finally { await sql.end(); }
