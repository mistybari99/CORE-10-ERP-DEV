// B5-0 (issue #185, lane L5): fail-first contracts for the B05 cards B5-1..B5-8 (Center H-21.4; Done means H-21.5).
// Static, no database, synthetic only. It reads b05/design/contracts.json and the locked Master extract embedded in
// tools/package_gate.py (MASTER_EXTRACT) at test time, never a hand copy. It is green while every card is DESIGN and no
// migration builds B05 early; it turns red when a card lands silently (DESIGN guard) or is flipped to BUILT without meeting
// its contract (BUILT checker). Every repo read goes through an injectable reader, so the checker's own fixtures never touch disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACTS = 'b05/design/contracts.json';
const RUNNER = 'tests/postgres.py';
const CARD_IDS = ['B5-1', 'B5-2', 'B5-5', 'B5-3', 'B5-7', 'B5-8', 'B5-6', 'B5-4'];   // in the order they build on each other; B5-5 and B5-6 were split from B5-3 (K-163), B5-7 from B5-6 (K-170); B5-8 is the rest of the refund clause (K-175)
// Center H-21.5 "Done means": the engine-card integrity suite and the read checks, in this order (item I-NN).
const H21_5 = [
  'balanced journal of two lines or more', 'idempotent replay', 'one writer per effect with direct INSERT refused',
  'closed period refused', 'reversal by link only', 'movement and journal in one transaction', 'exact conversion',
  'no negative stock without a setting', 'FEFO when tracked', 'tenant RLS', 'authorization before field refusal',
  'one audit row per command', 'synthetic never promoted', 'moving-average worked example', 'rollback test',
  'read: SECURITY DEFINER with search_path pg_catalog, pg_temp', 'read: cross-tenant returns nothing', 'read: totals equal ledger rows',
];

// ---------------------------------------------------------------- readers
export const diskReader = {
  read(rel) { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } },
  migrations() { return fs.readdirSync(path.join(ROOT, 'migrations')).filter(n => /\.sql$/.test(n)).sort().map(n => 'migrations/' + n); },
};
export function memoryReader(files) {
  return {
    read(rel) { return Object.hasOwn(files, rel) ? files[rel] : null; },
    migrations() { return Object.keys(files).filter(k => /^migrations\/[^/]+\.sql$/.test(k)).sort(); },
  };
}

// ---------------------------------------------------------------- Master (tools/package_gate.py MASTER_EXTRACT)
export function loadMaster(reader) {
  const text = reader.read('tools/package_gate.py');
  assert.ok(text, 'tools/package_gate.py not readable');
  const m = /\nMASTER_EXTRACT = r'''\n([\s\S]*?)\n'''\n/.exec(text);
  assert.ok(m, 'MASTER_EXTRACT not found in tools/package_gate.py');
  const sha = /\nMASTER_EXTRACT_SHA256 = '([0-9a-f]{64})'/.exec(text);
  assert.ok(sha, 'MASTER_EXTRACT_SHA256 not found');
  return { ...JSON.parse(m[1]), sha256: sha[1] };
}
export function loadContracts(reader) {
  const text = reader.read(CONTRACTS);
  if (text === null) throw new Error(`${CONTRACTS} is missing`);
  if (!text.trim()) throw new Error(`${CONTRACTS} is empty`);
  return JSON.parse(text);
}
export const snake = action => 'api.' + action.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();

// ---------------------------------------------------------------- SQL reading (comments removed; strings, identifiers and bodies kept)
const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QNAME = String.raw`${IDENT}\s*\.\s*${IDENT}`;
const ONAME = String.raw`(?:${IDENT}\s*\.\s*)?${IDENT}`;   // optionally schema-qualified
const STR = String.raw`'(?:[^']|'')*'`;
// One identifier as PostgreSQL folds it: a quoted name keeps its case, an unquoted one is lower-cased.
export const ident = p => { p = p.trim(); return p[0] === '"' ? p.slice(1, -1).replace(/""/g, '"') : p.toLowerCase(); };
// schema.name; an unqualified name becomes *.name (its schema depends on search_path, so the guard treats it as any schema).
export const normName = q => { const parts = [...q.matchAll(new RegExp(IDENT, 'g'))].map(m => ident(m[0])); return parts.length === 1 ? '*.' + parts[0] : parts.slice(-2).join('.'); };
const unquote = s => s.slice(1, -1).replace(/''/g, "'");
const DOLLAR = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/;

// Splits SQL into top-level statements with comments removed. Dollar-quoted bodies are kept (their own comments removed too),
// so a CREATE TABLE inside a DO block or an EXECUTE string still counts; a name inside a comment never does.
export function sqlStatements(sql, nested = false) {
  const out = []; let cur = ''; let i = 0; const n = sql.length;
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  while (i < n) {
    const c = sql[i], two = sql.slice(i, i + 2);
    if (two === '--') { while (i < n && sql[i] !== '\n') i++; cur += ' '; continue; }
    if (two === '/*') { let depth = 0; do { if (sql.startsWith('/*', i)) { depth++; i += 2; } else if (sql.startsWith('*/', i)) { depth--; i += 2; } else i++; } while (i < n && depth > 0); cur += ' '; continue; }
    if (c === "'" || c === '"') { let j = i + 1; while (j < n) { if (sql[j] === c) { if (sql[j + 1] === c) { j += 2; continue; } break; } j++; } cur += sql.slice(i, j + 1); i = j + 1; continue; }
    if (c === '$' && !/[A-Za-z0-9_]/.test(sql[i - 1] ?? '')) {
      const d = DOLLAR.exec(sql.slice(i));
      if (d) { const tag = d[0]; const end = sql.indexOf(tag, i + tag.length); const stop = end < 0 ? n : end;
        cur += tag + sqlStatements(sql.slice(i + tag.length, stop), true).join(';\n') + tag; i = stop + tag.length; continue; }
    }
    if (c === ';' && !nested) { push(); i++; continue; }
    cur += c; i++;
  }
  if (nested) return [cur]; push(); return out;
}

// The SQL a DO block runs through EXECUTE: a plain string, or format('...%I...' / '...%s...', t) over the ARRAY[...] its loop
// walks (the 060-064 and 084 patterns). A dynamic string the check cannot read is left out (it then counts as not done).
export function executedSql(doSql) {
  const out = [];
  const re = new RegExp(String.raw`\bexecute\s+(?:format\s*\(\s*(${STR})((?:\s*,\s*${STR})*\s*\))?|(${STR}(?:\s*\|\|\s*${STR})*)(?=\s*(?:;|$|using\b|into\b)))`, 'gi');
  for (const m of doSql.matchAll(re)) {
    if (m[3]) { out.push([...m[3].matchAll(new RegExp(STR, 'g'))].map(x => unquote(x[0])).join('')); continue; }   // 'a' || 'b'
    const tpl = unquote(m[1]);
    if (!/%(?:\d+\$)?[Is]/.test(tpl)) { out.push(tpl.replace(/%%/g, '%')); continue; }
    if (m[2]) {   // format('%I.%I', 'mfg', 'bom'): every argument a literal
      const args = [...m[2].matchAll(new RegExp(STR, 'g'))].map(x => unquote(x[0]));
      let k = 0; out.push(tpl.replace(/%(?:\d+\$)?[Is]/g, () => args[k++] ?? '').replace(/%%/g, '%')); continue;
    }
    const arrays = [...doSql.slice(0, m.index).matchAll(/\barray\s*\[([^\]]*)\]/gi)];
    if (!arrays.length) continue;
    for (const [e] of arrays.at(-1)[1].matchAll(new RegExp(STR, 'g'))) {
      const v = unquote(e), asIdent = /^[a-z_][a-z0-9_$]*$/.test(v) ? v : '"' + v.replace(/"/g, '""') + '"';
      out.push(tpl.replace(/%(?:\d+\$)?I/g, () => asIdent).replace(/%(?:\d+\$)?s/g, () => v).replace(/%%/g, '%'));
    }
  }
  return out;
}
// statements of every migration, in file order; what a DO block executes follows it as virtual statements
export function migrationStatements(reader) {
  const all = [];
  for (const file of reader.migrations()) for (const sql of sqlStatements(reader.read(file) ?? '')) {
    all.push({ file, sql });
    if (/^do\b/i.test(sql)) for (const x of executedSql(sql)) for (const v of sqlStatements(x)) all.push({ file, sql: v, virtual: true });
  }
  return all;
}

const RELATION = String.raw`(?:(?:or\s+replace\s+)?(?:(?:global|local)\s+)?(?:(?:temporary|temp|unlogged|recursive)\s+)?(?:materialized\s+)?(?:foreign\s+)?(?:table|view))`;
const createdRelationRe = () => new RegExp(String.raw`\bcreate\s+${RELATION}\s+(?:if\s+not\s+exists\s+)?(${ONAME})`, 'gi');
const createdFunctionRe = () => new RegExp(String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(${ONAME})\s*\(`, 'gi');
const movedRe = () => new RegExp(String.raw`\balter\s+(table|view|materialized\s+view|foreign\s+table|function|procedure|routine)\s+(?:if\s+exists\s+)?(?:only\s+)?(${ONAME})\s*(?:\([^()]*\))?\s*(rename\s+to|set\s+schema)\s+(${IDENT})`, 'gi');
const schemaOf = n => n.split('.')[0], bareOf = n => n.split('.')[1];
// Every table-like relation, function and schema any migration creates or moves into place, anywhere in its code (top level,
// DO body, EXECUTE string): CREATE TABLE / VIEW / MATERIALIZED VIEW / FOREIGN TABLE, SELECT ... INTO, RENAME TO, SET SCHEMA.
export function createdNames(stmts) {
  const tables = new Map(), functions = new Map(), schemas = new Map();
  const add = (map, k, file) => { if (!map.has(k)) map.set(k, file); };
  for (const { file, sql } of stmts) {
    for (const m of sql.matchAll(createdRelationRe())) add(tables, normName(m[1]), file);
    for (const m of sql.matchAll(createdFunctionRe())) add(functions, normName(m[1]), file);
    const into = new RegExp(String.raw`^select\b[\s\S]*?\binto\s+(?:(?:temporary|temp|unlogged)\s+)?(?:table\s+)?(${ONAME})`, 'i').exec(sql);
    if (into) add(tables, normName(into[1]), file);
    for (const m of sql.matchAll(movedRe())) {
      const src = normName(m[2]), to = ident(m[4]);
      const landed = /^rename/i.test(m[3]) ? `${schemaOf(src)}.${to}` : `${to}.${bareOf(src)}`;
      add(/^(function|procedure|routine)$/i.test(m[1]) ? functions : tables, landed, file);
    }
    for (const m of sql.matchAll(new RegExp(String.raw`\bcreate\s+schema\s+(?:if\s+not\s+exists\s+)?(${IDENT})`, 'gi')))
      if (!/^authorization$/i.test(m[1])) add(schemas, ident(m[1]), file);
  }
  return { tables, functions, schemas };
}
// DESIGN guard: a DESIGN card must have nothing built early (an unqualified name counts as any schema).
export function designViolations(card, stmts) {
  const { tables, functions } = createdNames(stmts);
  const out = [];
  const hit = (map, n) => map.get(n) ?? map.get('*.' + bareOf(n));
  for (const t of Object.keys(card.tables)) { const f = hit(tables, t); if (f) out.push(`early-table:${t} in ${f}`); }
  for (const fn of card.functions) { const f = hit(functions, fn); if (f) out.push(`early-function:${fn} in ${f}`); }
  return out;
}
// Backstop: no migration creates the schema of B05 tables (mfg, com) while every card owning a table there is DESIGN.
export function schemaViolations(cards, stmts) {
  const { schemas } = createdNames(stmts);
  const owners = new Map();
  for (const c of cards) for (const t of Object.keys(c.tables)) owners.set(schemaOf(t), [...(owners.get(schemaOf(t)) ?? []), c]);
  return [...owners].filter(([s, cs]) => cs.every(c => c.state === 'DESIGN') && schemas.has(s)).map(([s]) => `early-schema:${s} in ${schemas.get(s)}`);
}

// balanced (...) starting at open, skipping quoted text
function closeParen(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '"') { let j = i + 1; while (j < s.length && !(s[j] === c && s[j + 1] !== c)) j += s[j] === c ? 2 : 1; i = j; continue; }
    if (c === '(') depth++; else if (c === ')' && --depth === 0) return i;
  }
  return -1;
}
function topLevelItems(body) {
  const items = []; let depth = 0, cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'" || c === '"') { let j = i + 1; while (j < body.length && !(body[j] === c && body[j + 1] !== c)) j += body[j] === c ? 2 : 1; cur += body.slice(i, j + 1); i = j; continue; }
    if (c === '(') depth++; if (c === ')') depth--;
    if (c === ',' && depth === 0) { items.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}
const CONSTRAINT_START = /^(constraint|primary|unique|foreign|check|exclude|like)\b/i;
const firstIdent = s => { const m = new RegExp('^' + IDENT).exec(s); return m ? ident(m[0]) : null; };
const fkRe = () => new RegExp(String.raw`(?:\bconstraint\s+(${IDENT})\s+)?\bforeign\s+key\s*\(([^)]*)\)\s*references\s+(${QNAME})`, 'gi');
const refRe = new RegExp(String.raw`(?:\bconstraint\s+(${IDENT})\s+)?\breferences\s+(${QNAME})`, 'i');
const alterTableRe = new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QNAME})\s*\*?([\s\S]*)$`, 'i');
const dropTableRe = /^drop\s+table\s+(?:if\s+exists\s+)?([\s\S]*?)(?:\s+(?:cascade|restrict))?$/i;
// PostgreSQL's default constraint name: <table>_<columns>_fkey
const fkName = (table, cols) => `${bareOf(table)}_${cols.join('_')}_fkey`;
const tableFks = (text, table) => [...text.matchAll(fkRe())].map(m => { const cols = m[2].split(',').map(ident); return { name: m[1] ? ident(m[1]) : fkName(table, cols), cols, target: normName(m[3]) }; });
const columnFk = (item, table, col) => { const r = refRe.exec(item); return r ? [{ name: r[1] ? ident(r[1]) : fkName(table, [col]), cols: [col], target: normName(r[2]) }] : []; };

// The facts a BUILT check needs about one table, from the statements in order (last state wins; a later DROP removes it).
// ALTER TABLE run through a DO EXECUTE counts like a top-level one (migrationStatements expands it).
export function tableFacts(table, stmts) {
  const fresh = () => ({ created: false, columns: new Set(), fks: [], rlsEnabled: false, rlsForced: false });
  let f = fresh();
  for (const { sql } of stmts) {
    const head = sql.replace(/^\s+/, '');
    const ct = new RegExp(String.raw`^create\s+(?:(?:global|local)\s+)?(?:(?:temporary|temp|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?(${QNAME})\s*\(`, 'i').exec(head);
    if (ct && normName(ct[1]) === table) {
      const open = ct[0].length - 1, close = closeParen(head, open);
      f = { ...fresh(), created: true };
      for (const item of topLevelItems(head.slice(open + 1, close))) {
        if (CONSTRAINT_START.test(item)) { f.fks.push(...tableFks(item, table)); continue; }
        const col = firstIdent(item); if (!col) continue;
        f.columns.add(col); f.fks.push(...columnFk(item, table, col));
      }
      continue;
    }
    const dt = dropTableRe.exec(head);
    if (dt && dt[1].split(',').map(normName).includes(table)) { f = fresh(); continue; }
    const at = alterTableRe.exec(head);
    if (!at || normName(at[1]) !== table) continue;
    for (const part of topLevelItems(at[2])) {
      const add = /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?([\s\S]*)$/i.exec(part);
      if (add) {
        if (CONSTRAINT_START.test(add[1])) f.fks.push(...tableFks(add[1], table));
        else { const col = firstIdent(add[1]); if (col) { f.columns.add(col); f.fks.push(...columnFk(add[1], table, col)); } }
        continue;
      }
      const dc = new RegExp(String.raw`^drop\s+constraint\s+(?:if\s+exists\s+)?(${IDENT})`, 'i').exec(part);
      if (dc) { const n = ident(dc[1]); f.fks = f.fks.filter(k => k.name !== n); continue; }
      const drop = new RegExp(String.raw`^drop\s+(?:column\s+)?(?:if\s+exists\s+)?(${IDENT})`, 'i').exec(part);
      if (drop) { const c = ident(drop[1]); f.columns.delete(c); f.fks = f.fks.filter(k => !k.cols.includes(c)); continue; }
      if (/^disable\s+row\s+level\s+security$/i.test(part)) f.rlsEnabled = false;
      if (/^enable\s+row\s+level\s+security$/i.test(part)) f.rlsEnabled = true;
      if (/^no\s+force\s+row\s+level\s+security$/i.test(part)) f.rlsForced = false;
      else if (/^force\s+row\s+level\s+security$/i.test(part)) f.rlsForced = true;
    }
  }
  return f;
}
const hasFk = (facts, col, target) => facts.fks.some(k => k.target === target && k.cols.includes(col));

// search_path: a quoted element is ONE schema name with its case kept ('pg_catalog, pg_temp' is a single schema in PostgreSQL);
// only unquoted elements are lower-cased.
const SP_ELEM = String.raw`(?:'(?:[^']|'')*'|"(?:[^"]|"")*"|[A-Za-z_][\w$]*)`;
const searchPathRe = new RegExp(String.raw`\bset\s+search_path\s*(?:=|to)\s*(${SP_ELEM}(?:\s*,\s*${SP_ELEM})*)`, 'i');
export const pathList = v => [...v.matchAll(new RegExp(SP_ELEM, 'g'))].map(([e]) => e[0] === "'" ? unquote(e) : e[0] === '"' ? e.slice(1, -1).replace(/""/g, '"') : e.toLowerCase());
const withoutBodies = sql => sql.replace(/\$([A-Za-z_][A-Za-z0-9_]*)?\$[\s\S]*?\$\1\$/g, ' $body$ ');

// Identity signature of an argument list (input types only, names and defaults dropped), so overloads are told apart.
const TYPE_ALIAS = { int: 'integer', int4: 'integer', int8: 'bigint', int2: 'smallint', bool: 'boolean', varchar: 'character varying', timestamptz: 'timestamp with time zone', float8: 'double precision', float4: 'real', decimal: 'numeric' };
const MULTI_WORD_TYPE = /^(double|character|char|national|timestamp|time|bit|interval)$/i;
export function argSignature(list) {
  const out = [];
  for (let a of topLevelItems(list)) {
    a = a.replace(/\s+(?:default\b|=)[\s\S]*$/i, '').trim(); if (!a) continue;
    let toks = a.split(/\s+/), mode = 'in';
    if (/^(in|out|inout|variadic)$/i.test(toks[0])) { mode = toks[0].toLowerCase(); toks = toks.slice(1); }
    if (mode === 'out') continue;
    if (toks.length > 1 && !MULTI_WORD_TYPE.test(toks[0])) toks = toks.slice(1);
    const t = toks.join(' ').toLowerCase().replace(/\s*\([^)]*\)/g, '').replace(/\s*\[\s*\]/g, '[]').replace(/"/g, '').replace(/\s+/g, ' ');
    out.push(TYPE_ALIAS[t] ?? t);
  }
  return out.join(',');
}
// function references in a GRANT / REVOKE / ALTER / DROP object list: [{name, sig}] (sig null when no argument list is given)
function functionRefs(list) {
  const refs = [], re = new RegExp(String.raw`(${ONAME})\s*(\()?`, 'g');
  let m;
  while ((m = re.exec(list))) {
    let sig = null;
    if (m[2]) { const open = m.index + m[0].length - 1, close = closeParen(list, open); sig = argSignature(list.slice(open + 1, close)); re.lastIndex = close + 1; }
    refs.push({ name: normName(m[1]), sig });
  }
  return refs;
}
const PUBLIC_GRANTEE = g => topLevelItems(g).some(x => /^(group\s+)?public$/i.test(x.trim()));

// The facts a BUILT check needs about one api function, per overload (identity signature): each overload's last definition,
// and the ALTER / GRANT / REVOKE / DROP statements after it. A CREATE OR REPLACE with the same signature keeps its ACL; a
// different argument list is a new overload with PUBLIC EXECUTE until revoked.
export function functionFacts(fn, stmts) {
  const sigs = new Map();
  const [schema, bare] = fn.split('.');
  const targets = refs => [...new Set(refs.filter(r => r.name === fn).flatMap(r => r.sig === null ? [...sigs.keys()] : sigs.has(r.sig) ? [r.sig] : []))];
  const inSchemaList = list => topLevelItems(list).map(ident).includes(schema);
  for (const { sql } of stmts) {
    const head = sql.replace(/^\s+/, '');
    const cf = new RegExp(String.raw`^create\s+(or\s+replace\s+)?(?:function|procedure)\s+(${ONAME})\s*\(`, 'i').exec(head);
    if (cf && normName(cf[2]) === fn) {
      const open = cf[0].length - 1, sig = argSignature(head.slice(open + 1, closeParen(head, open)));
      const attrs = withoutBodies(head), sp = searchPathRe.exec(attrs), before = sigs.get(sig);
      sigs.set(sig, { definer: /\bsecurity\s+definer\b/i.test(attrs), searchPath: sp ? pathList(sp[1]) : null, publicRevoked: cf[1] && before ? before.publicRevoked : false });
      continue;
    }
    if (!sigs.size) continue;
    const df = /^drop\s+(?:function|procedure|routine)\s+(?:if\s+exists\s+)?([\s\S]*?)(?:\s+(?:cascade|restrict))?$/i.exec(head);
    if (df) { for (const s of targets(functionRefs(df[1]))) sigs.delete(s); continue; }
    const af = new RegExp(String.raw`^alter\s+(?:function|procedure|routine)\s+(${ONAME}\s*(?:\([^()]*(?:\([^()]*\)[^()]*)*\))?)([\s\S]*)$`, 'i').exec(head);
    if (af) {
      for (const s of targets(functionRefs(af[1]))) {
        const x = sigs.get(s), rest = af[2];
        if (/^\s*(rename\s+to|set\s+schema)\b/i.test(rest)) { sigs.delete(s); continue; }
        if (/\bsecurity\s+definer\b/i.test(rest)) x.definer = true;
        if (/\bsecurity\s+invoker\b/i.test(rest)) x.definer = false;
        const sp = searchPathRe.exec(rest); if (sp) x.searchPath = pathList(sp[1]);
        if (/\breset\s+(?:search_path|all)\b/i.test(rest)) x.searchPath = null;
      }
      continue;
    }
    const acl = /^(revoke|grant)\s+(grant\s+option\s+for\s+)?(?:all(?:\s+privileges)?|execute)\s+on\s+([\s\S]*?)\s+(from|to)\s+([\s\S]*?)(?:\s+with\s+grant\s+option)?(?:\s+granted\s+by\s+\S+)?(?:\s+(?:cascade|restrict))?$/i.exec(head);
    if (acl && !acl[2] && PUBLIC_GRANTEE(acl[5])) {
      const on = acl[3];
      const all = /^all\s+(?:functions|procedures|routines)\s+in\s+schema\s+([\s\S]*)$/i.exec(on);
      const hit = all ? (inSchemaList(all[1]) ? [...sigs.keys()] : []) : /^(?:function|procedure|routine)s?\s/i.test(on) ? targets(functionRefs(on.replace(/^\S+\s+/, ''))) : [];
      for (const s of hit) sigs.get(s).publicRevoked = /^revoke$/i.test(acl[1]);
      continue;
    }
    // A loop that revokes by name (the 092 pattern): REVOKE ... ON FUNCTION %s FROM PUBLIC in a DO block whose pg_proc query keeps
    // nspname = '<schema>' and proname = '<name>' or proname IN (..., '<name>', ...). NOT IN, <> and != never count.
    if (/^do\b/i.test(head) && /revoke\s+(?:all(?:\s+privileges)?|execute)\s+on\s+(?:function|procedure|routine)\s+%s\s+from\s+public\b/i.test(head)
        && new RegExp(String.raw`\bnspname\s*(?:=\s*'${schema}'|in\s*\([^)]*'${schema}'[^)]*\))`, 'i').test(head)
        && (new RegExp(String.raw`\bproname\s*=\s*'${bare}'`, 'i').test(head) || [...head.matchAll(/\bproname\s+in\s*\(([^)]*)\)/gi)].some(m => new RegExp(String.raw`'${bare}'`).test(m[1]))))
      for (const x of sigs.values()) x.publicRevoked = true;
  }
  const all = [...sigs.values()];
  return { created: all.length > 0, overloads: sigs, definer: all.length > 0 && all.every(x => x.definer),
    searchPath: all.length > 0 && all.every(x => JSON.stringify(x.searchPath) === JSON.stringify(all[0].searchPath)) ? all[0].searchPath : null,
    searchPathOk: all.length > 0 && all.every(x => JSON.stringify(x.searchPath) === '["pg_catalog","pg_temp"]'),
    publicRevoked: all.length > 0 && all.every(x => x.publicRevoked) };
}

// Runner registration uses the tools/ci_lanes.py rule exactly (code_lines drops whole-line # and // comments; named matches the
// whole file name), so this check and the CI lane check never disagree. A suite's case ids must be in code: block comments,
// whole-line and trailing // comments are left out.
const codeLines = text => text.split('\n').filter(l => !/^\s*(#|\/\/)/.test(l)).join('\n');
const namedToken = (name, text) => new RegExp(String.raw`(?<![\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\w.-])`).test(text);
function stripLineComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; }
    else if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}
const jsCode = text => text.replace(/\/\*[\s\S]*?\*\//g, ' ').split('\n').map(stripLineComment).join('\n');

// BUILT checker: [] when the card meets its contract on what the reader sees, else one reason per gap.
export function builtViolations(card, reader, stmts = migrationStatements(reader)) {
  const out = [];
  for (const [table, spec] of Object.entries(card.tables)) {
    const f = tableFacts(table, stmts);
    if (!f.created) { out.push(`table-missing:${table}`); continue; }
    if (!f.columns.has('tenant_id')) out.push(`tenant-id-missing:${table}`);
    if (!f.rlsEnabled) out.push(`rls-not-enabled:${table}`);
    if (!f.rlsForced) out.push(`rls-not-forced:${table}`);
    for (const [col, target] of spec.fk_columns) {
      if (!f.columns.has(col)) out.push(`fk-column-missing:${table}.${col}`);
      else if (!hasFk(f, col, target)) out.push(`fk-missing:${table}.${col}->${target}`);
    }
  }
  for (const e of card.forward_edges ?? []) {
    const f = tableFacts(e.table, stmts);
    if (!e.column.split(',').every(c => hasFk(f, c.trim(), e.target))) out.push(`forward-fk-missing:${e.fe}:${e.table}.${e.column}->${e.target}`);
  }
  for (const fn of card.functions) {
    const f = functionFacts(fn, stmts);
    if (!f.created) { out.push(`function-missing:${fn}`); continue; }
    if (!f.definer) out.push(`not-security-definer:${fn}`);
    if (!f.searchPathOk) out.push(`search-path:${fn}`);
    if (!f.publicRevoked) out.push(`public-not-revoked:${fn}`);
  }
  const suite = reader.read(card.suite);
  if (suite === null) out.push(`suite-missing:${card.suite}`);
  else {
    const code = jsCode(suite);
    for (const c of card.integrity_cases) if (!new RegExp(String.raw`(?<![\w-])${c.id}(?![\w-])`).test(code)) out.push(`case-missing:${c.id}`);
  }
  const runner = codeLines(reader.read(RUNNER) ?? '');
  if (!namedToken(path.basename(card.suite), runner)) out.push(`suite-not-registered:${card.suite}`);
  if (!new RegExp(String.raw`(?<![\w])${card.receipt_key}(?![\w])`).test(runner)) out.push(`receipt-key-not-registered:${card.receipt_key}`);
  return out;
}

// ---------------------------------------------------------------- synthetic fixture for the checker's own self-test
export function fixtureFor(card) {
  const sql = [];
  for (const [table, spec] of Object.entries(card.tables)) {
    const cols = ['id uuid PRIMARY KEY', 'tenant_id uuid NOT NULL REFERENCES sas.tenant(id)'];
    const fks = [];
    for (const [col, target] of spec.fk_columns) {
      if (col !== 'tenant_id') cols.push(`${col} uuid NOT NULL`);
      if (col !== 'tenant_id' || target !== 'sas.tenant') fks.push(`CONSTRAINT ${table.split('.')[1]}_${col}_fkey FOREIGN KEY (tenant_id, ${col}) REFERENCES ${target}(tenant_id, id)`);
    }
    sql.push(`-- synthetic fixture table ${table}\nCREATE TABLE ${table} (\n    ${[...cols, ...fks].join(',\n    ')}\n);`,
      `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`, `REVOKE ALL ON ${table} FROM PUBLIC;`);
  }
  for (const e of card.forward_edges ?? []) sql.push(`ALTER TABLE ${e.table} ADD CONSTRAINT ${e.fe.toLowerCase().replace('-', '_')}_fkey FOREIGN KEY (tenant_id, ${e.column}) REFERENCES ${e.target}(tenant_id, id);`);
  for (const fn of card.functions) sql.push(
    `CREATE FUNCTION ${fn}(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)\nRETURNS TABLE (result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)\nLANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$\nBEGIN\n    -- synthetic body; a comment ; with a semicolon\n    RAISE EXCEPTION 'synthetic' USING ERRCODE='55000';\nEND $$;`,
    `REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`);
  const suite = `// synthetic suite for ${card.card}\nconst cases = {\n${card.integrity_cases.map(c => `  '${c.id}': async () => {},`).join('\n')}\n};\nexport default cases;\n`;
  const runner = `# synthetic runner\nfor key, suite in (('${card.receipt_key}', '${card.suite}'),):\n    run(key, suite)\n`;
  return { 'migrations/900_synthetic_b05.sql': sql.join('\n\n') + '\n', [card.suite]: suite, [RUNNER]: runner };
}

// ---------------------------------------------------------------- tests
const master = loadMaster(diskReader);
const B05 = master.packages.B05;
const stmts = migrationStatements(diskReader);
let contracts = null, loadError = null;
try { contracts = loadContracts(diskReader); } catch (e) { loadError = e; }
const C = () => { if (!contracts) throw loadError; return contracts; };
const cards = () => C().cards;
const ownerOf = kind => { const m = new Map(); for (const c of cards()) for (const x of kind === 'actions' ? c.actions : Object.keys(c.tables)) m.set(x, [...(m.get(x) ?? []), c.card]); return m; };
const packageOfTable = t => Object.entries(master.packages).find(([, p]) => p.tables.includes(t))?.[0] ?? null;

test('B5-0-01 the contract file parses; cards are exactly B5-1..B5-8, each DESIGN or BUILT, synthetic', () => {
  const c = C();
  assert.equal(c.package, 'B05');
  assert.equal(c.synthetic, true);
  assert.deepEqual(cards().map(x => x.card), CARD_IDS);
  for (const card of cards()) {
    assert.ok(['DESIGN', 'BUILT'].includes(card.state), `${card.card} state ${card.state}`);
    assert.ok(card.title && card.title.startsWith(card.card + ' '), `${card.card} title`);
    for (const k of ['actions', 'functions', 'tables', 'forward_edges', 'suite', 'integrity_cases', 'integrity_not_applicable', 'depends_on', 'exit_gate_clauses'])
      assert.ok(k in card, `${card.card} lacks ${k}`);
  }
});

test('B5-0-02 the contract is pinned to the Master extract it was derived from', () => {
  assert.equal(C().master.extract_sha256, master.sha256, 'Master extract changed: re-derive b05/design/contracts.json');
  assert.equal(C().master.actions, B05.actions.length);
  assert.equal(C().master.tables, B05.tables.length);
  assert.deepEqual(B05.depends_on, ['B04']);
});

test('B5-0-03 every owned action and table is in the B05 Master; functions are api.<snake_case action>', () => {
  for (const card of cards()) {
    for (const a of card.actions) assert.ok(B05.actions.includes(a), `${card.card}: ${a} not a B05 Master action`);
    for (const t of Object.keys(card.tables)) assert.ok(B05.tables.includes(t), `${card.card}: ${t} not a B05 Master table`);
    assert.deepEqual(card.functions, card.actions.map(snake), `${card.card} functions`);
  }
  assert.equal(snake('PublishRecipeBOM'), 'api.publish_recipe_bom');
  assert.equal(snake('ApproveFEFOException'), 'api.approve_fefo_exception');
});

test('B5-0-04 no action or table is owned by two cards', () => {
  for (const kind of ['actions', 'tables'])
    for (const [x, owners] of ownerOf(kind)) assert.equal(owners.length, 1, `${x} owned by ${owners.join(', ')}`);
});

test('B5-0-05 complete partition: every B05 Master action and table is owned by one card or listed in not_in_b5_cards with a reason', () => {
  const nin = C().not_in_b5_cards;
  for (const [kind, all] of [['actions', B05.actions], ['tables', B05.tables]]) {
    const owned = ownerOf(kind), left = nin[kind];
    for (const x of all) assert.ok(owned.has(x) !== Object.hasOwn(left, x), `${x}: ${owned.has(x) ? 'owned and also in not_in_b5_cards' : 'neither owned nor in not_in_b5_cards'}`);
    for (const [x, why] of Object.entries(left)) {
      assert.ok(all.includes(x), `not_in_b5_cards.${kind}: ${x} is not a B05 Master ${kind.slice(0, -1)}`);
      assert.ok(typeof why === 'string' && why.trim().length >= 10, `not_in_b5_cards.${kind}.${x}: reason missing`);
    }
    assert.equal(owned.size + Object.keys(left).length, all.length);
  }
});

test('B5-0-06 pinned FK columns of every owned table equal the Master FK map', () => {
  const key = p => p.map(x => x.join('>')).sort();
  for (const card of cards())
    for (const [t, spec] of Object.entries(card.tables)) {
      assert.ok(Array.isArray(master.fk_cross[t]), `${t}: no Master FK map entry`);
      assert.deepEqual(key(spec.fk_columns), key(master.fk_cross[t]), `${card.card} ${t} FK columns differ from the Master`);
    }
});

test('B5-0-07 held contracts stay HELD and no card owns a held action', () => {
  const held = C().held_contracts;
  assert.deepEqual(held.map(h => h.contract).sort(), [...B05.held_contracts].sort());
  for (const h of held) {
    assert.equal(h.state, 'HELD');
    const action = h.contract.split('@')[0];
    assert.ok(B05.actions.includes(action));
    assert.ok(!ownerOf('actions').has(action), `${action} is held and must not be owned by a card`);
    assert.ok(Object.hasOwn(C().not_in_b5_cards.actions, action));
  }
});

test('B5-0-08 integrity cases: each card partitions the H-21.5 items into case ids and reasoned non-applicable items', () => {
  const cat = C().integrity_catalog;
  assert.deepEqual(cat.map(x => x.text), H21_5);
  assert.deepEqual(cat.map(x => x.item), H21_5.map((_, i) => 'I-' + String(i + 1).padStart(2, '0')));
  const ids = new Set();
  for (const card of cards()) {
    const applies = card.integrity_cases.map(c => c.item), na = card.integrity_not_applicable.map(c => c.item);
    assert.deepEqual([...applies, ...na].sort(), cat.map(x => x.item), `${card.card}: every item exactly once`);
    for (const c of card.integrity_cases) {
      assert.equal(c.id, `${card.card}-INT-${c.item.slice(2)}`);
      assert.ok(!ids.has(c.id)); ids.add(c.id);
    }
    for (const c of card.integrity_not_applicable) assert.ok(typeof c.reason === 'string' && c.reason.length >= 10, `${card.card} ${c.item}: reason`);
    for (const must of ['I-02', 'I-03', 'I-10', 'I-11', 'I-12', 'I-13', 'I-15', 'I-16', 'I-17'])
      assert.ok(applies.includes(must), `${card.card}: ${must} applies to every command card`);
  }
});

test('B5-0-09 suites: tests/b05-<name>-postgres.mjs, unique, never an npm-test file, with a receipt key', () => {
  const seen = new Set();
  for (const card of cards()) {
    assert.match(card.suite, /^tests\/b05-[a-z0-9-]+-postgres\.mjs$/);
    assert.ok(!card.suite.endsWith('.test.mjs'), 'a database suite must not run under npm test');
    assert.ok(!seen.has(card.suite)); seen.add(card.suite);
    assert.equal(card.receipt_key, path.basename(card.suite, '.mjs').replace(/-/g, '_'));
  }
});

test('B5-0-10 dependencies: earlier cards only, named actions exist in that earlier package\'s Master, B5-4 tender/day-close gap is a needs-control', () => {
  for (const [i, card] of cards().entries()) {
    for (const d of card.depends_on.cards) assert.ok(CARD_IDS.slice(0, i).includes(d), `${card.card} depends on ${d}`);
    for (const e of card.depends_on.packages) {
      assert.ok(['B02', 'B03', 'B04'].includes(e.package), `${card.card}: ${e.package} is not an earlier package`);
      assert.ok(e.actions.length > 0);
      for (const a of e.actions) assert.ok(master.packages[e.package].actions.includes(a), `${card.card}: ${a} is not a ${e.package} Master action`);
    }
    for (const n of card.needs_control) assert.ok(/^[A-Z_]+$/.test(n.code) && n.text.length >= 20, `${card.card}: needs_control entry`);
  }
  const b54 = cards().find(c => c.card === 'B5-4');
  if (!b54.actions.some(a => /tender|shift|close/i.test(a)))
    assert.ok(b54.needs_control.some(n => n.code === 'MASTER_CONTRACT_GAP'), 'B5-4 owns no B05 tender/day-close action: record needs-control MASTER_CONTRACT_GAP');
});

test('B5-0-11 forward edges: each equals the Master; every earlier-package edge into an owned table is closed by exactly one card', () => {
  const owner = ownerOf('tables'), listed = new Map();
  for (const card of cards())
    for (const e of card.forward_edges) {
      assert.deepEqual([e.table, e.column, e.target], master.fe_edges[e.fe], `${e.fe} differs from the Master`);
      const o = owner.get(e.target)?.[0];
      assert.ok(o === card.card || card.depends_on.cards.includes(o), `${card.card} closes ${e.fe} into ${e.target} owned by ${o}`);
      assert.ok(!listed.has(e.fe), `${e.fe} listed twice`); listed.set(e.fe, card.card);
    }
  const later = new Set(['B06', 'B07', 'B08', 'B09', 'B10', 'B11', 'B12']);
  for (const [fe, [src, , target]] of Object.entries(master.fe_edges))
    if (owner.has(target) && !B05.tables.includes(src) && !later.has(packageOfTable(src)))
      assert.ok(listed.has(fe), `${fe} (${src} -> ${target}) is not closed by any card`);
});

test('B5-0-12 exit gate: the Master text, every clause served by a card or recorded as a needs-control gap', () => {
  const g = C().exit_gate;
  assert.equal(g.text, B05.exit_gate);
  for (const cl of g.clauses) {
    for (const s of cl.served_by) assert.ok(CARD_IDS.includes(s));
    assert.ok(cl.served_by.length > 0 || (cl.needs_control && cl.needs_control.length > 0), `exit clause "${cl.clause}" unserved without a needs-control`);
    for (const card of cards()) assert.equal(card.exit_gate_clauses.includes(cl.clause), cl.served_by.includes(card.card), `${card.card} / "${cl.clause}"`);
  }
  for (const card of cards()) for (const cl of card.exit_gate_clauses) assert.ok(g.clauses.some(x => x.clause === cl), `${card.card}: unknown clause ${cl}`);
});

test('B5-0-13 DESIGN guard: no migration creates a DESIGN card\'s tables or api functions (no early or silent build)', () => {
  const v = cards().filter(c => c.state === 'DESIGN').flatMap(card => designViolations(card, stmts).map(x => `${card.card} ${x}`));
  assert.deepEqual([...v, ...schemaViolations(cards(), stmts)], [], 'a DESIGN card is built early: land it with its suite and flip it to BUILT');
});

test('B5-0-14 BUILT cards meet their contract on the repo', () => {
  const v = cards().filter(c => c.state === 'BUILT').flatMap(card => builtViolations(card, diskReader, stmts).map(x => `${card.card} ${x}`));
  assert.deepEqual(v, [], 'a BUILT card misses its contract');
});

test('B5-0-15 fail-first proof: each card flipped to BUILT in memory fails on the current repo, with specific reasons', () => {
  for (const card of cards().filter(c => c.state === 'DESIGN')) {
    const v = builtViolations({ ...card, state: 'BUILT' }, diskReader, stmts);
    assert.ok(v.length > 0, `${card.card} would pass as BUILT with nothing built`);
    for (const t of Object.keys(card.tables)) assert.ok(v.includes(`table-missing:${t}`), `${card.card}: ${t}`);
    for (const f of card.functions) assert.ok(v.includes(`function-missing:${f}`), `${card.card}: ${f}`);
    assert.ok(v.includes(`suite-missing:${card.suite}`), `${card.card}: suite`);
    assert.ok(v.includes(`suite-not-registered:${card.suite}`), `${card.card}: registration`);
    for (const e of card.forward_edges) assert.ok(v.some(x => x.startsWith(`forward-fk-missing:${e.fe}:`)), `${card.card}: ${e.fe}`);
  }
});

// the fixture plus the earlier-package source tables its forward edges point from
const completeFixture = card => {
  const files = fixtureFor(card);
  for (const e of card.forward_edges) files['migrations/001_synthetic_source.sql'] = (files['migrations/001_synthetic_source.sql'] ?? '') + `CREATE TABLE ${e.table} (tenant_id uuid NOT NULL, ${e.column} uuid);\n`;
  return files;
};

test('B5-0-16 BUILT checker self-test: a synthetic fixture that meets each contract passes', () => {
  for (const card of cards()) assert.deepEqual(builtViolations(card, memoryReader(completeFixture(card))), [], card.card);
});

test('B5-0-17 BUILT checker self-test: each broken synthetic fixture fails with its reason', () => {
  const card = cards().find(c => Object.keys(c.tables).length && c.functions.length);
  const [t] = Object.keys(card.tables), [fn] = card.functions, [c0] = card.integrity_cases;
  const fkCol = card.tables[t].fk_columns.find(([c]) => c !== 'tenant_id');
  const mig = 'migrations/900_synthetic_b05.sql';
  const base = () => completeFixture(card);
  assert.deepEqual(builtViolations(card, memoryReader(base())), []);
  const cases = [
    ['RLS not forced', f => { f[mig] = f[mig].replace(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`, `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`); }, `rls-not-forced:${t}`],
    ['RLS forced then NO FORCE', f => { f[mig] += `\nALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY;\n`; }, `rls-not-forced:${t}`],
    ['RLS not enabled', f => { f[mig] = f[mig].replace(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`, `ALTER TABLE ${t} FORCE ROW LEVEL SECURITY;`); }, `rls-not-enabled:${t}`],
    ['tenant_id missing', f => { f[mig] = f[mig].replace(new RegExp(`(CREATE TABLE ${t.replace('.', '\\.')} \\(\\n    id uuid PRIMARY KEY),\\n    tenant_id uuid NOT NULL REFERENCES sas\\.tenant\\(id\\)`), '$1'); }, `tenant-id-missing:${t}`],
    ['table only in a comment', f => { f[mig] = f[mig].replace(new RegExp(`CREATE TABLE ${t.replace('.', '\\.')} \\(`), `-- CREATE TABLE ${t} (\nCREATE TABLE synthetic.other (`); }, `table-missing:${t}`],
    ['table dropped later', f => { f[mig] += `\nDROP TABLE ${t};\n`; }, `table-missing:${t}`],
    ['search_path missing', f => { f[mig] = f[mig].replace(new RegExp(`(CREATE FUNCTION ${fn.replace('.', '\\.')}\\([\\s\\S]*?)SECURITY DEFINER SET search_path=pg_catalog, pg_temp`), '$1SECURITY DEFINER'); }, `search-path:${fn}`],
    ['search_path with public', f => { f[mig] = f[mig].replace(new RegExp(`(CREATE FUNCTION ${fn.replace('.', '\\.')}\\([\\s\\S]*?)search_path=pg_catalog, pg_temp`), '$1search_path=pg_catalog, public, pg_temp'); }, `search-path:${fn}`],
    ['not SECURITY DEFINER', f => { f[mig] = f[mig].replace(new RegExp(`(CREATE FUNCTION ${fn.replace('.', '\\.')}\\([\\s\\S]*?)SECURITY DEFINER `), '$1'); }, `not-security-definer:${fn}`],
    ['PUBLIC not revoked', f => { f[mig] = f[mig].replace(`REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`, `-- REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`); }, `public-not-revoked:${fn}`],
    ['PUBLIC granted again', f => { f[mig] += `\nGRANT EXECUTE ON FUNCTION ${fn}(text, uuid, jsonb, text) TO PUBLIC;\n`; }, `public-not-revoked:${fn}`],
    ['function missing', f => { f[mig] = f[mig].replace(`CREATE FUNCTION ${fn}(`, `CREATE FUNCTION api.synthetic_other(`); }, `function-missing:${fn}`],
    ['case id missing', f => { f[card.suite] = f[card.suite].replace(`'${c0.id}'`, `'synthetic-other'`); }, `case-missing:${c0.id}`],
    ['case id only in a comment', f => { f[card.suite] = f[card.suite].replace(`'${c0.id}': async () => {},`, `// '${c0.id}' planned`); }, `case-missing:${c0.id}`],
    ['suite missing', f => { delete f[card.suite]; }, `suite-missing:${card.suite}`],
    ['suite not registered', f => { f[RUNNER] = '# synthetic runner\nrun_nothing()\n'; }, `suite-not-registered:${card.suite}`],
    ['suite named only in a comment', f => { f[RUNNER] = `# synthetic runner: ${card.suite} planned\n    # run('${card.suite}')\nrun_nothing()\n`; }, `suite-not-registered:${card.suite}`],
    ['suite named only as a longer file name', f => { f[RUNNER] = `run('${card.suite}.bak')\n`; }, `suite-not-registered:${card.suite}`],
    ['forward FK missing', f => { f[mig] = f[mig].split('\n').filter(l => !l.includes(`${card.forward_edges[0]?.fe.toLowerCase().replace('-', '_')}_fkey`)).join('\n'); },
      card.forward_edges.length ? `forward-fk-missing:${card.forward_edges[0].fe}:${card.forward_edges[0].table}.${card.forward_edges[0].column}->${card.forward_edges[0].target}` : null],
    ['RLS disabled later through a DO EXECUTE', f => { f[mig] += `\nDO $$ BEGIN EXECUTE 'ALTER TABLE ${t} DISABLE ROW LEVEL SECURITY'; END $$;\n`; }, `rls-not-enabled:${t}`],
    ['NO FORCE later through a DO loop', f => { f[mig] += `\nDO $$ DECLARE x text; BEGIN FOREACH x IN ARRAY ARRAY['${t.split('.')[1]}'] LOOP EXECUTE format('ALTER TABLE ${t.split('.')[0]}.%I NO FORCE ROW LEVEL SECURITY', x); END LOOP; END $$;\n`; }, `rls-not-forced:${t}`],
    ['search_path as one quoted string (one schema in PostgreSQL)', f => { f[mig] = f[mig].replace('search_path=pg_catalog, pg_temp', "search_path='pg_catalog, pg_temp'"); }, `search-path:${fn}`],
    ['search_path with a quoted upper-case name', f => { f[mig] = f[mig].replace('search_path=pg_catalog, pg_temp', 'search_path="PG_CATALOG", pg_temp'); }, `search-path:${fn}`],
    ['a new overload through CREATE OR REPLACE is not revoked', f => { f[mig] += `\nCREATE OR REPLACE FUNCTION ${fn}(p text) RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$ SELECT 1 $$;\n`; }, `public-not-revoked:${fn}`],
    ['DO revoke loop that excludes the function (NOT IN)', f => { f[mig] = f[mig].replace(`REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`, () => `DO $$ DECLARE r record; BEGIN FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname NOT IN ('${fn.split('.')[1]}') LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig); END LOOP; END $$;`); }, `public-not-revoked:${fn}`],
    ['DO revoke loop over another schema (<>)', f => { f[mig] = f[mig].replace(`REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`, () => `DO $$ DECLARE r record; BEGIN FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname<>'api' AND p.proname <> '${fn.split('.')[1]}' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig); END LOOP; END $$;`); }, `public-not-revoked:${fn}`],
    ['GRANT on all functions in schema api to PUBLIC later', f => { f[mig] += `\nGRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA api TO PUBLIC;\n`; }, `public-not-revoked:${fn}`],
    ['case id only in a trailing // comment', f => { f[card.suite] = f[card.suite].replace(`  '${c0.id}': async () => {},`, `  run(); // ${c0.id} later`); }, `case-missing:${c0.id}`],
    ['receipt key not in the runner', f => { f[RUNNER] = `run('${card.suite}')\n`; }, `receipt-key-not-registered:${card.receipt_key}`],
    ['receipt key only in a comment line', f => { f[RUNNER] = `# ${card.receipt_key}\nrun('${card.suite}')\n`; }, `receipt-key-not-registered:${card.receipt_key}`],
  ].filter(c => c[2]);
  if (fkCol) cases.push(['pinned FK constraint dropped later', f => { f[mig] += `\nALTER TABLE ${t} DROP CONSTRAINT ${t.split('.')[1]}_${fkCol[0]}_fkey;\n`; }, `fk-missing:${t}.${fkCol[0]}->${fkCol[1]}`]);
  if (fkCol) cases.push(['pinned FK missing', f => { f[mig] = f[mig].replace(new RegExp(`,\\n    CONSTRAINT ${t.split('.')[1]}_${fkCol[0]}_fkey [^\\n]*?(?=,\\n|\\n\\))`), ''); }, `fk-missing:${t}.${fkCol[0]}->${fkCol[1]}`]);
  const missed = [];
  for (const [name, breakIt, reason] of cases) {
    const f = base(); breakIt(f);
    const v = builtViolations(card, memoryReader(f));
    if (!v.includes(reason)) missed.push(`${name}: expected ${reason}, got ${JSON.stringify(v)}`);
  }
  assert.deepEqual(missed, [], 'broken fixtures the checker did not refuse');
  // the 092 pattern (REVOKE in a DO loop over the api function names) counts as revoked
  const f = base();
  f[mig] = f[mig].replace(`REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`, () =>
    `DO $$ DECLARE r record; BEGIN\n FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace\n WHERE n.nspname='api' AND p.proname IN ('${fn.split('.')[1]}') LOOP\n EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);\n END LOOP; END $$;`);
  assert.ok(!builtViolations(card, memoryReader(f)).some(x => x.startsWith('public-not-revoked')));
});

test('B5-0-18 DESIGN guard self-test: quoted, spaced and mixed-case creations are seen; comments are not', () => {
  const card = cards().find(c => Object.keys(c.tables).length && c.functions.length);
  const [t] = Object.keys(card.tables), [fn] = card.functions;
  const [s, b] = t.split('.'), [fs_, fb] = fn.split('.');
  const seen = sql => designViolations(card, migrationStatements(memoryReader({ 'migrations/900_x.sql': sql })));
  assert.ok(seen(`create  table "${s}" . "${b}" (id uuid);`).length);
  assert.ok(seen(`CREATE UNLOGGED TABLE IF NOT EXISTS ${s.toUpperCase()}.${b.toUpperCase()} (id uuid);`).length);
  assert.ok(seen(`DO $$ BEGIN EXECUTE 'CREATE TABLE ${t} (id uuid)'; END $$;`).length);
  assert.ok(seen(`DO $x$ BEGIN EXECUTE format('CREATE TABLE %I.%I (id uuid)', '${s}', '${b}'); END $x$;`).length);
  assert.ok(seen(`DO $$ BEGIN EXECUTE 'CREATE TABLE ${s}.' || '${b} (id uuid)'; END $$;`).length);
  assert.ok(seen(`CREATE OR REPLACE FUNCTION ${fs_.toUpperCase()} . "${fb}" (x int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`).length);
  assert.deepEqual(seen(`-- CREATE TABLE ${t} (id uuid);\n/* CREATE FUNCTION ${fn}() */ SELECT 1;`), []);
  assert.deepEqual(seen(`CREATE TABLE ${t}_history (id uuid); CREATE FUNCTION ${fn}_read() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`), []);
});

test('B5-0-19 DESIGN guard backstop: schema creation, renames, schema moves, views, foreign tables, SELECT INTO and unqualified names', () => {
  const card = cards().find(c => Object.keys(c.tables).length && c.functions.length);
  const [t] = Object.keys(card.tables), [fn] = card.functions;
  const [s, b] = t.split('.'), fb = fn.split('.')[1];
  const read = sql => migrationStatements(memoryReader({ 'migrations/900_x.sql': sql }));
  const seen = sql => designViolations(card, read(sql));
  const missed = [];
  for (const sql of [
    `CREATE TABLE ${s}.tmp (id uuid); ALTER TABLE ${s}.tmp RENAME TO ${b};`,
    `CREATE TABLE public.${b} (id uuid); ALTER TABLE public.${b} SET SCHEMA ${s};`,
    `CREATE VIEW ${t} AS SELECT 1 AS id;`,
    `CREATE OR REPLACE MATERIALIZED VIEW ${t} AS SELECT 1 AS id;`.replace('OR REPLACE ', ''),
    `CREATE FOREIGN TABLE ${t} (id uuid) SERVER s;`,
    `SELECT 1 AS id INTO ${t};`,
    `SET search_path=${s}; CREATE TABLE ${b} (id uuid);`,
    `CREATE FUNCTION api.x(x int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$; ALTER FUNCTION api.x(int) RENAME TO ${fb};`,
    `CREATE FUNCTION public.${fb}(x int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$; ALTER FUNCTION public.${fb}(int) SET SCHEMA api;`,
    `SET search_path=api; CREATE FUNCTION ${fb}(x int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`,
  ]) missed.push(...(seen(sql).length ? [] : [`not seen: ${sql}`]));
  assert.deepEqual(missed, [], 'early builds the DESIGN guard did not see');
  for (const sql of [`CREATE TABLE ${s}."${b.toUpperCase()}" (id uuid);`, `CREATE FUNCTION api.x(x int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$; ALTER FUNCTION api.x(int) SET SCHEMA api;`])
    assert.deepEqual(seen(sql), [], `false alarm: ${sql}`);
  // CREATE SCHEMA of a schema whose every owning card is DESIGN
  const design = cards().map(c => ({ ...c, state: 'DESIGN' }));
  for (const sql of [`CREATE SCHEMA ${s};`, `create schema if not exists "${s}";`, `CREATE SCHEMA ${s.toUpperCase()} CREATE TABLE ${b} (id uuid);`])
    assert.ok(schemaViolations(design, read(sql)).length, `not seen: ${sql}`);
  assert.deepEqual(schemaViolations(design, read('CREATE SCHEMA other;')), []);
  assert.deepEqual(schemaViolations(design.map(c => c.card === card.card ? { ...c, state: 'BUILT' } : c).filter(c => c.card === card.card || !Object.keys(c.tables).some(x => x.startsWith(s + '.'))), read(`CREATE SCHEMA ${s};`)), []);
});

test('B5-0-20 BUILT checker self-test: the forms the repo really uses are accepted', () => {
  const card = cards().find(c => Object.keys(c.tables).length && c.functions.length);
  const tables = Object.keys(card.tables), [fn] = card.functions, [c0] = card.integrity_cases;
  const [sch] = tables[0].split('.');
  const mig = 'migrations/900_synthetic_b05.sql', SP = 'SET search_path=pg_catalog, pg_temp';
  const noRls = f => { for (const t of tables) f[mig] = f[mig].replace(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`, ''); };
  const variants = [
    ['RLS through the 084 loop (schema.%I over bare names)', f => { noRls(f); f[mig] += `\nDO $$ DECLARE t text; BEGIN\n    FOREACH t IN ARRAY ARRAY[${tables.map(t => `'${t.split('.')[1]}'`).join(',')}] LOOP\n        EXECUTE format('ALTER TABLE ${sch}.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);\n    END LOOP;\nEND $$;\n`; }],
    ['RLS through the 060 loop (%s over qualified names)', f => { noRls(f); f[mig] += `\nDO $$ DECLARE t text; BEGIN\n    FOREACH t IN ARRAY ARRAY[${tables.map(t => `'${t}'`).join(',')}] LOOP\n        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);\n    END LOOP;\nEND $$;\n`; }],
    ['RLS in two statements, one with ONLY', f => { noRls(f); for (const t of tables) f[mig] += `\nALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;\nALTER TABLE ONLY ${t} FORCE ROW LEVEL SECURITY;\n`; }],
    ['SET search_path TO pg_catalog, pg_temp', f => { f[mig] = f[mig].replace(SP, 'SET search_path TO pg_catalog, pg_temp'); }],
    ["SET search_path TO 'pg_catalog', 'pg_temp' (migrations 040, 042, 047)", f => { f[mig] = f[mig].replace(SP, "SET search_path TO 'pg_catalog', 'pg_temp'"); }],
    ['SET search_path=pg_catalog,pg_temp', f => { f[mig] = f[mig].replace(SP, 'SET search_path=pg_catalog,pg_temp'); }],
    ['attributes after the body', f => { f[mig] = f[mig].replace(`SECURITY DEFINER ${SP} AS $$`, () => 'AS $$').replace('END $$;', () => `END $$ SECURITY DEFINER ${SP};`); }],
    ['REVOKE ON ROUTINE', f => { f[mig] = f[mig].replace('REVOKE ALL ON FUNCTION', 'REVOKE ALL ON ROUTINE'); }],
    ['REVOKE EXECUTE on a list of functions from PUBLIC and a role', f => { f[mig] = f[mig].replace(`REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`, `REVOKE EXECUTE ON FUNCTION api.other(int), ${fn}(text,uuid,jsonb,text) FROM PUBLIC, c10_app;`); }],
    ['REVOKE ALL ON ALL FUNCTIONS IN SCHEMA api', f => { f[mig] = f[mig].replace(`REVOKE ALL ON FUNCTION ${fn}(text, uuid, jsonb, text) FROM PUBLIC;`, 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA api FROM PUBLIC;'); }],
    ['an unrelated GRANT on all functions in another schema', f => { f[mig] += '\nGRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ui TO PUBLIC;\n'; }],
    ['CREATE OR REPLACE with the same signature keeps the revoke', f => { f[mig] += `\nCREATE OR REPLACE FUNCTION ${fn}(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text) RETURNS TABLE (result_id uuid) LANGUAGE plpgsql VOLATILE SECURITY DEFINER ${SP} AS $$ BEGIN RETURN; END $$;\n`; }],
    ['table created through a DO EXECUTE string', f => { f[mig] = f[mig].replace(new RegExp(`CREATE TABLE ${tables[0].replace('.', '\\.')} \\(([^;]*)\\);`), (m, body) => `DO $x$ BEGIN EXECUTE '${m.slice(0, -1).replace(/--[^\n]*/g, '').replace(/'/g, "''")}'; END $x$;`); }],
    ['case id with a trailing comment after the code', f => { f[card.suite] = f[card.suite].replace(`  '${c0.id}': async () => {},`, `  '${c0.id}': async () => {}, // first case`); }],
    ['runner line with a trailing # comment (the tools/ci_lanes.py code_lines rule)', f => { f[RUNNER] = `run('${card.receipt_key}', '${card.suite}')  # B05\n`; }],
  ];
  const refused = [];
  for (const [name, change] of variants) {
    const f = completeFixture(card); change(f);
    const v = builtViolations(card, memoryReader(f));
    if (v.length) refused.push(`${name}: ${JSON.stringify(v)}`);
  }
  assert.deepEqual(refused, [], 'accepted forms the checker refused');
});

test('B5-0-21 independent positive control: real B03/B04 objects pass the RLS, definer, search_path and revoke rules', () => {
  const real = {
    'fin.journal': '084 loop over bare names (fin.%I)', 'fin.journal_line': '084 loop', 'mdm.party': '060 loop over qualified names (%s)',
    'mdm.item': '062 loop', 'pay.cash_shift': '092 direct ALTER TABLE', 'inv.stock_lot': '088',
  };
  const fns = ['api.record_cash_tender', 'api.manage_cash_shift', 'api.post_journal', 'api.capture_occurrence'];
  const { tables, functions } = createdNames(stmts);
  for (const t of Object.keys(real)) assert.ok(tables.has(t), `${t} is not created at this commit`);
  for (const f of fns) assert.ok(functions.has(f), `${f} is not created at this commit`);
  const probe = { card: 'B5-X', tables: Object.fromEntries(Object.keys(real).map(t => [t, { fk_columns: [] }])), forward_edges: [], functions: fns,
    suite: 'tests/b05-contracts.test.mjs', receipt_key: 'unused', integrity_cases: [] };
  const v = builtViolations(probe, diskReader, stmts).filter(x => !/^(suite|receipt-key)-/.test(x));
  assert.deepEqual(v, [], 'a real, correctly secured object is reported as broken');
});
