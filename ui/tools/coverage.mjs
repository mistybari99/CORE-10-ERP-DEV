// UI coverage manifest (ui/workspace; MC04 2026-12-11 "UI acceptance"). For every op the workspace route serves it records the route,
// the screen and where on it the op is reached, the caller's action (role/scope is proved server-side per op), the fields and their
// language keys in all three profiles, the adapter's api.* call, the refusal mapping, the tests that name it and the screenshots those
// tests take. It also lists every api.* function in the numbered migrations that no src/ module calls: the registry gap still to screen.
// Usage: node ui/tools/coverage.mjs [--check]    writes ui/reports/COVERAGE.json, or with --check fails when that file is stale.
import {readFileSync, writeFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {CONSOLE_OPS, CONSOLE_SCREENS} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole, OP_FUNCTIONS} from '../../src/workspace-console-postgres.ts';
import {SCREENS} from '../../web/workspace.js';
import {createLanguage, PROFILE_IDS} from '../../web/language.js';
import {APP_FIELD_WORDS, APP_PLACEMENTS} from '../../web/app-placements.js';
import {APP_LEDGER_SCREENS, MENU, opState, screenOps} from '../../web/app-main.js';
import {APP_REQUEST_SCREEN} from '../../web/app-actions.js';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const list = (dir, re) => readdirSync(new URL(dir, root)).filter(f => re.test(f)).sort().map(f => dir + f);
const bundle = JSON.parse(read('web/workspace-locales.json'));
const langs = PROFILE_IDS.map(p => [p, createLanguage(bundle, p)]);
const tests = [...list('ui/tests/', /\.(mjs|py)$/), 'tests/ui-workspace-client.test.mjs', 'tests/ui-workspace-route.test.mjs'];
const testText = Object.fromEntries(tests.map(f => [f, read(f)]));
const shotsOf = Object.fromEntries(tests.map(f => [f, [...testText[f].matchAll(/shot\(\w+,\s*f?'([^']+)'\)/g)].map(m => m[1])]));

const appBundle = JSON.parse(read('web/app-locales.json'));
const appLangs = PROFILE_IDS.map(p => [p, createLanguage(appBundle, p)]);
const keyIn = (ls, k) => ls.every(([, l]) => { const r = l.resolve(k, {}); return !r.missing && !r.fallback; });
const keyOk = k => keyIn(langs, k);
// The old console is frozen (#168). An operation it never had is on the app instead: web/app-placements.js names its screens, words and
// test. A screen counts only when the app's own objects reach the operation there (UI-C12 asks the same and fails; here the operation stays
// uncovered). The three demands stay the same: a screen, words and a test. The app also lists every command that carries a design action of the
// screen, form or no form, so the action is hidden here: the app has to name the operation itself.
const appPlace = new Map(APP_PLACEMENTS.map(p => [p.op, p]));
// everything the server can list, in the shape the browser receives
const catalog = {ops: CONSOLE_OPS, screens: Object.fromEntries(Object.entries(CONSOLE_SCREENS).map(([id, s]) => [id, {...s, ops: Object.keys(s.ops)}]))};
const reached = (p, id) => {
  const row = MENU.find(r => r.id === id);
  if (!row || (p.as !== 'task' && CONSOLE_OPS[p.op].kind !== 'read')) return false;
  if (CONSOLE_OPS[p.op].outcome === 'SUPPORTED' && opState(catalog, p.op) !== 'LIVE') return false;
  const named = {...catalog, ops: {...CONSOLE_OPS, [p.op]: {...CONSOLE_OPS[p.op], action: null}}};
  if (p.as === 'task') return screenOps(named, row).includes(p.op) || APP_LEDGER_SCREENS.some(s => s.id === id && s.read === p.op);
  return p.as === 'choices' && APP_REQUEST_SCREEN.id === id && APP_REQUEST_SCREEN.optionsOp === p.op;
};
// the words an operation on the app has to have: its own title, and for a command the label of every field
const titles = (op, spec) => ['ws.op.' + op, 'ap.read.' + op, 'ap.report.' + op, 'ap.design.' + spec.action];
const labels = (op, spec) => Object.keys(spec.fields ?? {}).filter(f => !['business_id', 'entity_id'].includes(f))
  .flatMap(f => (APP_FIELD_WORDS[op]?.[f] ?? 'ws.field.' + f).split(' '));
const worded = (p, spec) => p.words.length > 0 && (p.as !== 'task' || titles(p.op, spec).some(k => p.words.includes(k))) &&
  (spec.kind !== 'command' || labels(p.op, spec).every(k => p.words.includes(k)));
const place = op => {
  const at = [];
  for (const s of SCREENS) {
    if (s.lookup?.op === op) at.push({screen: s.id, as: 'current settings lookup', fields: s.lookup.fields});
    if (s.lookup && op === 'work_context') at.push({screen: s.id, as: 'current scope for lookup'});
    if (s.read === op) at.push({screen: s.id, as: 'list'});
    for (const a of s.actions ?? []) if (a.op === op) at.push({screen: s.id, as: 'action', fields: a.fields ?? []});
    for (const a of [...(s.list?.rowActions ?? []), ...(s.extraLists ?? []).flatMap(l => l.rowActions ?? [])]) if (a.op === op) at.push({screen: s.id, as: 'row action', fields: a.fields ?? []});
    for (const a of [...(s.actions ?? []), ...(s.list?.rowActions ?? [])]) for (const f of a.fields ?? []) if (f.source?.read === op) at.push({screen: s.id, as: 'pick list for ' + a.op});
  }
  if (op === 'status' || op === 'my_authority') at.push({screen: '*', as: 'every screen (context, DEMO banner, caller authority)'});
  return at;
};
// Accept only the statement forms used by the adapter. A readiness probe
// checks availability and must never become a reported business call.
export function dispatchTarget(sql) {
  if (sql === 'SELECT to_regprocedure(?) IS NOT NULL AS f') return null;
  const match = /^SELECT\s+(?:\*\s+FROM\s+)?(api\.[a-z_][a-z_0-9]*)\s*\(([^()]*)\)(?: AS [a-z_][a-z_0-9]*)?$/.exec(sql);
  const argument = /^(?:\?|\$[1-9]\d*|NULL|'[a-zA-Z0-9_]+')(?:::[a-z_][a-z_0-9]*(?:\[\])?)?$/;
  if (!match || (match[2] && !match[2].split(',').every(arg => argument.test(arg.trim())))) {
    throw new Error('Unexpected or ambiguous adapter SQL');
  }
  return match[1];
}

// Trace a single operation through the real adapter, including its factories.
// No connection or SQL execution. The report names the terminal call, not a
// prerequisite such as the effect basis or a function checked for presence.
async function traceOperation(op, spec) {
  if (spec.outcome === 'HELD') return null;
  const calls = [];
  function query(strings) {
    const sql = typeof strings === 'string' ? strings : strings.join('?');
    const fn = dispatchTarget(sql);
    if (fn === null) return [{f: true}];
    if (sql === 'SELECT api.ui_require_demo_environment()') return [];
    if (!OP_FUNCTIONS[op]?.includes(fn)) throw new Error(op + ': undeclared call ' + fn);
    calls.push(fn);
    return [{request: {}, result: {state: 'HELD', definition_version: '1', policy_epoch: 1, reason_keys: []}}];
  }
  query.unsafe = query;
  query.json = value => value;
  const deps = createWorkspaceConsole({begin: run => run(query)}, async () => 'synthetic');
  await deps[spec.kind](op, 'synthetic', 'tenant', 'scope', {}, 'key');
  const targets = calls.filter(fn => fn !== 'api.ui_b04_effect_basis');
  if (targets.length !== 1 || targets[0] !== calls.at(-1)) throw new Error(op + ': ambiguous dispatch ' + calls);
  return targets[0];
}

const functions = new Map();
for (const [op, spec] of Object.entries(CONSOLE_OPS)) functions.set(op, await traceOperation(op, spec));
const ops = Object.entries(CONSOLE_OPS).map(([op, spec]) => {
  const old = place(op), own = old.length ? null : appPlace.get(op), at = own ? own.menu.filter(id => reached(own, id)).map(id => ({screen: 'app:' + id, as: own.as})) : old, fields = [...new Map(at.flatMap(p => p.fields ?? []).map(f => [f.name, f])).values()];
  const lookup = op === 'resolve_effective_configuration';
  const keys = [...(own ? own.words : spec.kind === 'command' || lookup ? ['ws.op.' + op] : []), ...fields.map(f => 'ws.field.' + f.name), ...(spec.reason ? ['ws.hold.' + spec.reason.split(':')[0]] : [])];
  const names = (text, op) => text.includes(`'${op}'`) || text.includes(`=${op}]`) || text.includes(`/${op}`);
  const named = tests.filter(f => names(testText[f], op)), app = own && `tests/${own.test}.test.mjs`;
  if (app && names(read(app), op)) named.push(app);
  const wordOk = k => keyOk(k) || (own?.words.includes(k) && keyIn(appLangs, k));
  return {
    op, route: 'POST /api/v1/workspace/' + op, kind: spec.kind, outcome: spec.outcome, action: spec.action ?? null, held_reason: spec.reason ?? null,
    authority: lookup ? '055 proves ResolveEffectiveConfiguration at the selected scope' : op === 'my_requests' ? 'current member at this root, own requests or lapsed rows with TransitionRequest' : spec.kind === 'command' ? 'the writer proves the caller\'s grant for the action at the workspace scope' : 'the UI-xx reader re-proves the caller\'s grant',
    screens: at.map(({screen, as}) => ({screen, as})),
    fields: fields.map(f => ({name: f.name, type: f.type, optional: !!f.optional, sent: f.type !== 'confirm'})),
    database_function: functions.get(op),
    demo_gate: (spec.kind === 'command' || lookup) && spec.outcome !== 'HELD' ? 'api.ui_require_demo_environment (UI-06)' : null,
    refusals: 'classifyRefusal: 42501 not allowed · 55000 HELD:KEY held · 22023/23514 invalid · 40001 retry · else unavailable',
    language_keys: keys.map(k => ({message: k, all_profiles: wordOk(k)})),
    tests: named, screenshots: [...new Set(named.flatMap(f => shotsOf[f] ?? []))],
    covered: at.length > 0 && (!own || worded(own, spec)) && keys.every(wordOk) && named.length > 0,
  };
});

// The registry gap: api.* functions in the numbered chain that no src/ module calls (no Worker route, so no screen can reach them yet).
const migs = list('migrations/', /^\d+.*\.sql$/);
const defined = new Map();
for (const f of migs) for (const m of read(f).matchAll(/CREATE (?:OR REPLACE )?FUNCTION api\.([a-z_0-9]+)/g)) if (!defined.has(m[1])) defined.set(m[1], f);
const src = list('src/', /\.ts$/).map(read).join('\n');
// Not every gap function is a tenant screen: platform-operator, internal and HELD writers are listed too, so nothing is hidden.
const gap = [...defined].filter(([fn]) => !new RegExp(`api\\.${fn}\\b|b03\\('${fn}'\\)`).test(src) && !fn.startsWith('ui_') && !fn.startsWith('_'))
  .map(([fn, file]) => ({function: 'api.' + fn, migration: file.replace('migrations/', '')}));

const inputs = [...list('src/', /^ops-.*\.ts$/), 'src/workspace-console-route.ts', 'src/workspace-console-postgres.ts', 'src/contract.ts', 'src/subject-assertion.ts', 'web/workspace.js', 'web/workspace-locales.json', ...tests, ...migs];
const digest = createHash('sha256').update(inputs.map(f => f + '\0' + read(f)).join('\0')).digest('hex');
// The app's places, its words and the app tests that the places name are fingerprinted on their own: source_sha256 stays the digest of the
// files above, which its own test rebuilds.
const served = APP_PLACEMENTS.filter(p => CONSOLE_OPS[p.op]);
const placeFiles = ['web/app-locales.json', ...[...new Set(served.map(p => `tests/${p.test}.test.mjs`))].sort()];
const places = createHash('sha256').update([JSON.stringify(served), JSON.stringify(APP_FIELD_WORDS), ...placeFiles.map(f => f + '\0' + read(f))].join('\0')).digest('hex');
const manifest = {
  manifest: 'CORE10-UI-COVERAGE', ruling: 'MC04 2026-12-11 UI acceptance', branch: 'ui/workspace', status: 'LOCAL_CANDIDATE',
  pinned_to: 'the commit that contains this file; source_sha256 covers the files counted in inputs; app_places_sha256 covers the app places, web/app-locales.json and the app tests they name', source_sha256: digest, inputs: inputs.length, app_places_sha256: places,
  viewports: [320, 360, 390, 411, 1280], languages: PROFILE_IDS, demo_environment: 'DEMO-ENV-r1: server fields from api.ui_workspace_status; commands gated by UI-06',
  totals: {ops: ops.length, covered: ops.filter(o => o.covered).length, held: ops.filter(o => o.outcome === 'HELD').length, gap_functions: gap.length},
  ops, registry_gap: gap,
};
const out = JSON.stringify(manifest, null, 1) + '\n';
const target = new URL('ui/reports/COVERAGE.json', root);
if (import.meta.main && process.argv.includes('--check')) {
  let cur = ''; try { cur = readFileSync(target, 'utf8'); } catch {}
  if (cur !== out) { console.error('ui/reports/COVERAGE.json is stale: run node ui/tools/coverage.mjs'); process.exit(1); }
  const bad = ops.filter(o => !o.covered).map(o => o.op);
  if (bad.length) { console.error('ops without screen, words or test: ' + bad.join(', ')); process.exit(1); }
  console.log(JSON.stringify(manifest.totals));
} else if (import.meta.main) { writeFileSync(target, out); console.log(JSON.stringify(manifest.totals)); }
