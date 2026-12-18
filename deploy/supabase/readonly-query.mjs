// Read-only query path (H-13.5, Lead G-15.1): runs ONE unit that is wrapped BEGIN READ ONLY; ... ROLLBACK; and prints every result row as one
// JSON line {"result": <statement index>, "row": {...}} on stdout. It never writes and never prints connection details.
// Before anything is connected the unit is checked statically (readOnlyRefusal): comments, quoted strings, quoted identifiers and dollar-quoted
// bodies (a DO block's plpgsql BEGIN/END included) are set aside; the remaining text must be exactly
//   BEGIN READ ONLY;  then only SELECT / WITH / VALUES / TABLE / SHOW / DO statements;  then ROLLBACK;  and nothing after it.
// So no statement can end the read-only transaction early (a DO block inside an explicit transaction cannot commit or roll back: PostgreSQL
// refuses transaction control there), and the raw text may not name read-write mode, the read-only settings or session characteristics, or
// carry a psql meta-command. The server then refuses every data write inside the READ ONLY transaction, which is rolled back. A read-only
// transaction does not stop side-effecting functions, so the known ones (SIDE_EFFECT below) are refused in code and dollar-quoted bodies,
// and so is every Unicode-escaped identifier U&"..." (it can spell any name, e.g. U&"pg\005fadvisory\005flock"; round 3 SHOULD-1);
// disclosed: a name inside a string given to a dynamic-SQL function is not seen; the units run here are pinned and reviewed like every other
// unit. A server error prints its SQLSTATE (and statement) only, never the server's message.
// Usage: node deploy/supabase/readonly-query.mjs --check <unit.sql>        (static check only; no connection)
//        node deploy/supabase/readonly-query.mjs --remote <unit.sql>       (PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD from the environment
//                                                                          only; the same verified TLS + SCRAM connection as remote-apply.mjs)
//        PGPORT=... [PGUSER=...] node deploy/supabase/readonly-query.mjs <host-or-socket-dir> <database> <unit.sql>   (local rehearsal)
// Outcomes on stderr: REFUSED (the unit is not read-only; nothing connected) / NOT CONNECTED / REFUSED BY THE SERVER / DONE.
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { SUPABASE_CA } from './remote-tls.mjs';
import { remoteConnection } from './remote-apply.mjs';

const ALLOWED = new Set(['SELECT', 'WITH', 'VALUES', 'TABLE', 'SHOW', 'DO']);
const RAW_BANNED = [[/read[\s_]*write/i, 'read-write mode'], [/read_only/i, 'a read-only setting'], [/session\s+characteristics/i, 'session characteristics'],
  [/^\s*\\/m, 'a psql meta-command']];

// Lexes a unit: `out` is the text with comments, strings, quoted identifiers and dollar-quoted bodies blanked out, LENGTH-PRESERVING (so a
// server error position maps to its statement); `scan` is the code text searched for side-effect functions: like `out`, but a dollar-quoted
// body (a DO or function body) is lexed again and kept as code, and a quoted identifier keeps its name between its double quotes (so a
// U&"..." identifier stays visible as U&" in code). null if anything is unterminated.
function lex(text) {
  let out = '', scan = '', i = 0;
  const blank = (n, keep = ' ') => { out += ' '.repeat(n); scan += keep; };
  while (i < text.length) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === '--') { const e = text.indexOf('\n', i), j = e < 0 ? text.length : e; blank(j - i); i = j; continue; }
    if (two === '/*') { let depth = 0, j = i;
      while (j < text.length) { if (text.startsWith('/*', j)) { depth++; j += 2; } else if (text.startsWith('*/', j)) { depth--; j += 2; if (!depth) break; } else j++; }
      if (depth) return null; blank(j - i); i = j; continue; }
    if (c === "'") { const esc = /[eE]$/.test(out) && !/[A-Za-z0-9_][eE]$/.test(out); let j = i + 1;
      for (;;) { if (j >= text.length) return null;
        if (esc && text[j] === '\\') { j += 2; continue; }
        if (text[j] === "'") { if (text[j + 1] === "'") { j += 2; continue; } break; }
        j++; }
      blank(j + 1 - i); i = j + 1; continue; }
    if (c === '"') { const j = text.indexOf('"', i + 1); if (j < 0) return null;
      out += 'x' + ' '.repeat(j - i); scan += '"' + text.slice(i + 1, j) + '"'; i = j + 1; continue; }
    if (c === '$') { const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i));
      if (m && !/[A-Za-z0-9_]$/.test(out)) { const j = text.indexOf(m[0], i + m[0].length); if (j < 0) return null;
        const body = lex(text.slice(i + m[0].length, j)); if (!body) return null;
        out += ' '.repeat(j + m[0].length - i); scan += ' ' + body.scan + ' '; i = j + m[0].length; continue; } }
    out += c; scan += c; i++;
  }
  return { out, scan };
}
const statements = text => { const l = lex(text); return l && l.out.split(';').map(s => s.replace(/\s+/g, ' ').trim().toUpperCase()).filter(Boolean); };
// Known functions with effects a READ ONLY transaction does not stop (signalling backends, advisory locks, other connections, large
// objects, settings, notifications, sequences; round 3 NIT-2: sleeping, configuration reload, statistics reset, logical WAL messages,
// replication slots, WAL switch), in code text and in dollar-quoted bodies (round 2 NIT 1). Strings and comments are not code: a name inside
// a string passed to a dynamic-SQL function is not seen (disclosed; the units run here are pinned and reviewed).
const SIDE_EFFECT = new RegExp('\\b(pg_terminate_backend|pg_cancel_backend|pg_(?:try_)?advisory_[a-z_]*|dblink[a-z_]*|lo_[a-z0-9_]+|set_config|pg_notify'
  + '|nextval|setval|pg_sleep(?:_for|_until)?|pg_reload_conf|pg_stat_reset[a-z_]*|pg_logical_emit_message|pg_create_[a-z_]*replication_slot|pg_switch_wal)\\b', 'i');
// A Unicode-escaped identifier (U&"...", any letter case, also in a dollar-quoted body): its escapes can spell any name (round 3 SHOULD-1).
const UNICODE_IDENT = /(^|[^A-Za-z0-9_$])U&"/i;
// The 0-based statement index of a 1-based server error position, or null.
const statementAt = (text, position) => { const p = Number(position), l = lex(text);
  return l && Number.isInteger(p) && p >= 1 ? (l.out.slice(0, p - 1).match(/;/g) ?? []).length : null; };

// null when the unit is a read-only unit, else the reason (never echoing the unit).
export function readOnlyRefusal(text) {
  if (typeof text !== 'string' || !text.trim()) return 'empty unit';
  for (const [re, what] of RAW_BANNED) if (re.test(text)) return 'the unit names ' + what;
  const st = statements(text);
  if (!st) return 'unterminated quote, comment or dollar-quoted body';
  const { scan } = lex(text);
  if (UNICODE_IDENT.test(scan)) return 'the unit uses a Unicode-escaped identifier (U&"...")';
  const fx = SIDE_EFFECT.exec(scan);
  if (fx) return 'the unit calls a side-effect function (' + fx[1].toLowerCase().slice(0, 40) + ')';
  if (st.length < 3) return 'not wrapped in BEGIN READ ONLY ... ROLLBACK';
  if (!/^(BEGIN( WORK| TRANSACTION)?|START TRANSACTION) READ ONLY$/.test(st[0])) return 'the first statement is not BEGIN READ ONLY';
  if (st.at(-1) !== 'ROLLBACK') return 'the last statement is not ROLLBACK';
  for (const s of st.slice(1, -1)) if (!ALLOWED.has(s.split(/[ (]/)[0])) return 'a statement between BEGIN READ ONLY and ROLLBACK is not a read (' + s.split(/[ (]/)[0].slice(0, 20) + ')';
  return null;
}

const refuse = why => { console.error('readonly-query: REFUSED - ' + why + '; nothing connected'); process.exitCode = 1; };
// Runs the checked unit as ONE simple-query message and prints its rows; connection errors are reported by class only (no host, user or text).
export async function runReadOnly(connect, unit) {
  const why = readOnlyRefusal(unit);
  if (why) return refuse(why);
  let sql, sent = false;
  try {
    sql = connect();
    sent = true;
    const r = await sql.unsafe(unit).simple();
    const results = r.length && Array.isArray(r[0]) ? r : [r];
    results.forEach((rows, i) => { for (const row of rows) process.stdout.write(JSON.stringify({ result: i, row }) + '\n'); });
    console.error('readonly-query: DONE (read only, rolled back)');
  } catch (e) {
    const server = e instanceof postgres.PostgresError && e.severity === 'ERROR' && sent;
    const code = typeof e?.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(e.code) ? e.code : 'unknown';
    // round 2 NIT 2: the SQLSTATE (and the statement, when the server gives a position) only, never the server's message, which can quote data
    const at = server ? statementAt(unit, e.position) : null;
    console.error(server ? `readonly-query: REFUSED BY THE SERVER - SQLSTATE ${code}${at === null ? '' : `, statement ${at}`}; the read-only transaction was rolled back`
      : `readonly-query: NOT CONNECTED - connection or session failed (${code}); nothing ran`);
    process.exitCode = 1;
  } finally {
    if (sql) await sql.end({ timeout: 5 }).catch(() => {});
  }
}

const args = process.argv.slice(2);
const read = f => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
if (args[0] === '--check' && args.length === 2) {
  const unit = read(args[1]);
  const why = unit === null ? 'the unit file cannot be read' : readOnlyRefusal(unit);
  if (why) refuse(why); else console.log('readonly-query: read-only unit ok');
} else if (args[0] === '--remote' && args.length === 2) {
  const unit = read(args[1]);
  const why = unit === null ? 'the unit file cannot be read' : readOnlyRefusal(unit);
  if (why) refuse(why);
  else if (['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGPASSWORD'].some(k => !process.env[k])) {
    console.error('readonly-query: --remote needs PGHOST, PGPORT, PGUSER, PGDATABASE and PGPASSWORD in the environment and one unit file');
    process.exitCode = 1;
  } else {
    const ca = read(SUPABASE_CA);
    if (ca === null) { console.error('readonly-query: NOT CONNECTED - the pinned authority cannot be read; nothing ran'); process.exitCode = 1; }
    else await runReadOnly(() => remoteConnection(process.env, ca), unit);
  }
} else if (args.length === 3 && !args[0].startsWith('--')) {
  const [host, database, file] = args, unit = read(file);
  if (unit === null) refuse('the unit file cannot be read');
  else await runReadOnly(() => postgres({ host, port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', database, max: 1, onnotice: () => {} }), unit);
} else {
  console.error('usage: readonly-query.mjs --check <unit.sql> | --remote <unit.sql> | <host> <database> <unit.sql>');
  process.exitCode = 1;
}
