// Apply one rendered release unit as ONE simple-query message, i.e. one implicit transaction, the way the Supabase SQL connector runs
// a multi-statement text (measured on the live project 2026-12-09: one transaction per call). Used by deploy/release-check.py.
// Usage: PGPORT=... node deploy/supabase/apply-simple.mjs <host> <database> <unit.sql>   (exit 1 and the error on refusal; nothing applied)
import postgres from 'postgres';
import {readFileSync} from 'node:fs';
const [host, database, file] = process.argv.slice(2);
const sql = postgres({host, port: Number(process.env.PGPORT), user: 'postgres', database, max: 1, onnotice: () => {}});
try { await sql.unsafe(readFileSync(file, 'utf8')).simple(); }
catch (e) { console.error(e.message); process.exitCode = 1; }
finally { await sql.end(); }
