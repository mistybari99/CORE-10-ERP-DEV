// B5-0 (issue #185, lane L5): fail-first contracts for the B05 cards B5-1..B5-4 (Center H-21.4; Done means H-21.5).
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
const CARD_IDS = ['B5-1', 'B5-2', 'B5-3', 'B5-4'];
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
export const normName = q => q.split(/\s*\.\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(p => p.trim().replace(/^"|"$/g, '').replace(/""/g, '"').toLowerCase()).join('.');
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
// statements of every migration, in file order
export function migrationStatements(reader) {
  const all = [];
  for (const file of reader.migrations()) for (const s of sqlStatements(reader.read(file) ?? '')) all.push({ file, sql: s });
  return all;
}
const createdTableRe = () => new RegExp(String.raw`\bcreate\s+(?:(?:global|local)\s+)?(?:(?:temporary|temp|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?(${QNAME})`, 'gi');
const createdFunctionRe = () => new RegExp(String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(${QNAME})\s*\(`, 'gi');
// Every schema-qualified table / function any migration creates, anywhere in its code (top level, DO body, EXECUTE string).
export function createdNames(stmts) {
  const tables = new Map(), functions = new Map();
  for (const { file, sql } of stmts) {
    for (const m of sql.matchAll(createdTableRe())) { const k = normName(m[1]); if (!tables.has(k)) tables.set(k, file); }
    for (const m of sql.matchAll(createdFunctionRe())) { const k = normName(m[1]); if (!functions.has(k)) functions.set(k, file); }
  }
  return { tables, functions };
}
// DESIGN guard: a DESIGN card must have nothing built early.
export function designViolations(card, stmts) {
  const { tables, functions } = createdNames(stmts);
  const out = [];
  for (const t of Object.keys(card.tables)) if (tables.has(t)) out.push(`early-table:${t} in ${tables.get(t)}`);
  for (const f of card.functions) if (functions.has(f)) out.push(`early-function:${f} in ${functions.get(f)}`);
  return out;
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
const firstIdent = s => { const m = new RegExp('^' + IDENT).exec(s); return m ? normName(m[0]) : null; };
const fkRe = () => new RegExp(String.raw`\bforeign\s+key\s*\(([^)]*)\)\s*references\s+(${QNAME})`, 'gi');
const refRe = new RegExp(String.raw`\breferences\s+(${QNAME})`, 'i');
const alterTableRe = new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QNAME})\s*\*?([\s\S]*)$`, 'i');
const dropTableRe = /^drop\s+table\s+(?:if\s+exists\s+)?([\s\S]*?)(?:\s+(?:cascade|restrict))?$/i;

// The facts a BUILT check needs about one table, from the statements in order (last state wins; a later DROP removes it).
export function tableFacts(table, stmts) {
  const f = { created: false, columns: new Set(), fks: [], rlsEnabled: false, rlsForced: false };
  for (const { sql } of stmts) {
    const head = sql.replace(/^\s+/, '');
    const ct = new RegExp(String.raw`^create\s+(?:(?:global|local)\s+)?(?:(?:temporary|temp|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?(${QNAME})\s*\(`, 'i').exec(head);
    if (ct && normName(ct[1]) === table) {
      const open = ct[0].length - 1, close = closeParen(head, open);
      Object.assign(f, { created: true, columns: new Set(), fks: [], rlsEnabled: false, rlsForced: false });
      for (const item of topLevelItems(head.slice(open + 1, close))) {
        if (CONSTRAINT_START.test(item)) { for (const m of item.matchAll(fkRe())) f.fks.push({ cols: m[1].split(',').map(normName), target: normName(m[2]) }); continue; }
        const col = firstIdent(item); if (!col) continue;
        f.columns.add(col);
        const r = refRe.exec(item); if (r) f.fks.push({ cols: [col], target: normName(r[1]) });
        for (const m of item.matchAll(fkRe())) f.fks.push({ cols: m[1].split(',').map(normName), target: normName(m[2]) });
      }
      continue;
    }
    const dt = dropTableRe.exec(head);
    if (dt && dt[1].split(',').map(normName).includes(table)) { Object.assign(f, { created: false, columns: new Set(), fks: [], rlsEnabled: false, rlsForced: false }); continue; }
    const at = alterTableRe.exec(head);
    if (!at || normName(at[1]) !== table) continue;
    const rest = at[2];
    for (const part of topLevelItems(rest)) {
      const add = /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?([\s\S]*)$/i.exec(part);
      if (add && !CONSTRAINT_START.test(add[1])) { const col = firstIdent(add[1]); if (col) { f.columns.add(col); const r = refRe.exec(add[1]); if (r) f.fks.push({ cols: [col], target: normName(r[1]) }); } }
      const drop = /^drop\s+(?:column\s+)?(?:if\s+exists\s+)?(\S+)/i.exec(part);
      if (drop && !/^constraint$/i.test(drop[1])) f.columns.delete(normName(drop[1]));
      if (/^disable\s+row\s+level\s+security$/i.test(part)) f.rlsEnabled = false;
      if (/^enable\s+row\s+level\s+security$/i.test(part)) f.rlsEnabled = true;
      if (/^no\s+force\s+row\s+level\s+security$/i.test(part)) f.rlsForced = false;
      else if (/^force\s+row\s+level\s+security$/i.test(part)) f.rlsForced = true;
    }
    for (const m of rest.matchAll(fkRe())) f.fks.push({ cols: m[1].split(',').map(normName), target: normName(m[2]) });
  }
  return f;
}
const hasFk = (facts, col, target) => facts.fks.some(k => k.target === target && k.cols.includes(col));

const searchPathRe = /\bset\s+search_path\s*(?:=|to)\s*((?:'[^']*'|"[^"]*"|[A-Za-z_][\w$]*)(?:\s*,\s*(?:'[^']*'|"[^"]*"|[A-Za-z_][\w$]*))*)/i;
const pathList = v => v.split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '').toLowerCase());
const withoutBodies = sql => sql.replace(/\$([A-Za-z_][A-Za-z0-9_]*)?\$[\s\S]*?\$\1\$/g, ' $body$ ');
const nameIn = (list, fn) => [...list.matchAll(new RegExp(QNAME, 'g'))].some(m => normName(m[0]) === fn);

// The facts a BUILT check needs about one api function: its last definition, and the ACL / ALTER statements after it.
export function functionFacts(fn, stmts) {
  const f = { created: false, definer: false, searchPath: null, publicRevoked: false };
  const bare = fn.split('.')[1];
  for (const { sql } of stmts) {
    const head = sql.replace(/^\s+/, '');
    const cf = new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(${QNAME})\s*\(`, 'i').exec(head);
    if (cf && normName(cf[1]) === fn) {
      const attrs = withoutBodies(head);
      const sp = searchPathRe.exec(attrs);
      Object.assign(f, { created: true, definer: /\bsecurity\s+definer\b/i.test(attrs), searchPath: sp ? pathList(sp[1]) : null, publicRevoked: f.created && /^create\s+or\s+replace\b/i.test(head) ? f.publicRevoked : false });
      continue;
    }
    if (!f.created) continue;
    const df = new RegExp(String.raw`^drop\s+(?:function|procedure)\s+(?:if\s+exists\s+)?([\s\S]*)$`, 'i').exec(head);
    if (df && nameIn(df[1], fn)) { Object.assign(f, { created: false, definer: false, searchPath: null, publicRevoked: false }); continue; }
    const af = new RegExp(String.raw`^alter\s+(?:function|procedure)\s+(${QNAME})\s*\(`, 'i').exec(head);
    if (af && normName(af[1]) === fn) {
      if (/\bsecurity\s+definer\b/i.test(head)) f.definer = true;
      if (/\bsecurity\s+invoker\b/i.test(head)) f.definer = false;
      const sp = searchPathRe.exec(head); if (sp) f.searchPath = pathList(sp[1]);
      if (/\breset\s+(?:search_path|all)\b/i.test(head)) f.searchPath = null;
      continue;
    }
    const rv = /^revoke\s+(?:grant\s+option\s+for\s+)?(all(?:\s+privileges)?|execute)\s+on\s+(functions?\s+[\s\S]*?|all\s+functions\s+in\s+schema\s+[\s\S]*?)\s+from\s+([\s\S]*?)(?:\s+(?:cascade|restrict))?$/i.exec(head);
    if (rv && /\bpublic\b/i.test(rv[3]) && (nameIn(rv[2], fn) || new RegExp(String.raw`^all\s+functions\s+in\s+schema\s+[\s\S]*\b${fn.split('.')[0]}\b`, 'i').test(rv[2]))) { f.publicRevoked = true; continue; }
    const gr = /^grant\s+(all(?:\s+privileges)?|execute)\s+on\s+(functions?\s+[\s\S]*?|all\s+functions\s+in\s+schema\s+[\s\S]*?)\s+to\s+([\s\S]*)$/i.exec(head);
    if (gr && /\bpublic\b/i.test(gr[3]) && (nameIn(gr[2], fn) || /^all\s+functions/i.test(gr[2]))) { f.publicRevoked = false; continue; }
    // A loop that revokes by name (the 092 pattern): REVOKE ... ON FUNCTION %s FROM PUBLIC inside a DO block that names 'fn' in schema api.
    if (/^do\b/i.test(head) && /revoke\s+(?:all|execute)\s+on\s+function\s+%s\s+from\s+public/i.test(head)
        && new RegExp(String.raw`'${bare}'`).test(head) && new RegExp(String.raw`nspname\s*=\s*'${fn.split('.')[0]}'`, 'i').test(head)) f.publicRevoked = true;
  }
  return f;
}

// Python / shell runner code lines only (the tools/ci_lanes.py rule): comment lines never register a suite.
const codeLines = text => text.split('\n').filter(l => !/^\s*(#|\/\/)/.test(l)).join('\n');
const namedToken = (name, text) => new RegExp(String.raw`(?<![\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\w.-])`).test(text);
const jsCode = text => text.replace(/\/\*[\s\S]*?\*\//g, ' ').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');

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
    if (!f.searchPath || f.searchPath.join(',') !== 'pg_catalog,pg_temp') out.push(`search-path:${fn}`);
    if (!f.publicRevoked) out.push(`public-not-revoked:${fn}`);
  }
  const suite = reader.read(card.suite);
  if (suite === null) out.push(`suite-missing:${card.suite}`);
  else {
    const code = jsCode(suite);
    for (const c of card.integrity_cases) if (!new RegExp(String.raw`(?<![\w-])${c.id}(?![\w-])`).test(code)) out.push(`case-missing:${c.id}`);
  }
  const runner = reader.read(RUNNER) ?? '';
  if (!namedToken(path.basename(card.suite), codeLines(runner))) out.push(`suite-not-registered:${card.suite}`);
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
  const runner = `# synthetic runner\nfor slice, suite in (('x', '${card.suite}'),):\n    run(suite)\n`;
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

test('B5-0-01 the contract file parses; cards are exactly B5-1..B5-4, each DESIGN or BUILT, synthetic', () => {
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
  const b54 = cards()[3];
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
  assert.deepEqual(v, [], 'a DESIGN card is built early: land it with its suite and flip it to BUILT');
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
  ].filter(c => c[2]);
  if (fkCol) cases.push(['pinned FK missing', f => { f[mig] = f[mig].replace(new RegExp(`,\\n    CONSTRAINT ${t.split('.')[1]}_${fkCol[0]}_fkey [^\\n]*?(?=,\\n|\\n\\))`), ''); }, `fk-missing:${t}.${fkCol[0]}->${fkCol[1]}`]);
  for (const [name, breakIt, reason] of cases) {
    const f = base(); breakIt(f);
    const v = builtViolations(card, memoryReader(f));
    assert.ok(v.includes(reason), `${name}: expected ${reason}, got ${JSON.stringify(v)}`);
  }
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
  assert.ok(seen(`CREATE OR REPLACE FUNCTION ${fs_.toUpperCase()} . "${fb}" (x int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`).length);
  assert.deepEqual(seen(`-- CREATE TABLE ${t} (id uuid);\n/* CREATE FUNCTION ${fn}() */ SELECT 1;`), []);
  assert.deepEqual(seen(`CREATE TABLE ${t}_history (id uuid); CREATE FUNCTION ${fn}_read() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`), []);
});
