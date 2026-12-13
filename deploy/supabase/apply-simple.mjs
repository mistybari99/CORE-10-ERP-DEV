// Apply one rendered release unit as ONE simple-query message, i.e. one implicit transaction, the way the Supabase SQL connector runs
// a multi-statement text (measured on the live project 2026-12-09: one transaction per call). Used by deploy/release-check.py.
// Usage: PGPORT=... node deploy/supabase/apply-simple.mjs <host> <database> <unit.sql>   (local rehearsal: exit 1 and the error on refusal)
// Remote (.github/workflows/protected-dev-db-apply.yml): node deploy/supabase/apply-simple.mjs --remote <unit.sql>, connection only from
// PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment (never argv), refused before connecting if any is missing.
// Q03: the remote path is remote-apply.mjs, given here the pinned Supabase Root 2021 CA and no other authority (TLS verified
// with the host name checked, SCRAM required); outcomes: not connected / batch committed / not committed / outcome unknown.
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { SUPABASE_CA } from './remote-tls.mjs';
import { applyRemote } from './remote-apply.mjs';

if (process.argv[2] === '--remote') {
  if (process.argv.length !== 4 || ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGPASSWORD'].some(k => !process.env[k])) {
    console.error('apply-simple: --remote needs PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment and one unit file');
    process.exit(1);
  }
  let ca, unit;
  try { ca = readFileSync(SUPABASE_CA, 'utf8'); unit = readFileSync(process.argv[3], 'utf8'); }
  catch (e) { console.error(`apply-simple: NOT CONNECTED - ${e.message}; the batch was not sent; nothing applied`); process.exit(1); }
  process.exitCode = await applyRemote(process.env, ca, unit);
} else {
  const [host, database, file] = process.argv.slice(2);
  const sql = postgres({ host, port: Number(process.env.PGPORT), user: 'postgres', database, max: 1, onnotice: () => {} });
  try { await sql.unsafe(readFileSync(file, 'utf8')).simple(); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
  finally { await sql.end(); }
}
