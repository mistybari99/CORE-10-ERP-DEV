// UI coverage manifest (ui/workspace; MC04 2026-12-11 "UI acceptance"). For every op the workspace route serves it records the route,
// the screen and where on it the op is reached, the caller's action (role/scope is proved server-side per op), the fields and their
// language keys in all three profiles, the adapter's api.* call, the refusal mapping, the tests that name it and the screenshots those
// tests take. It also lists every api.* function in the numbered migrations that no src/ module calls: the registry gap still to screen.
// Usage: node ui/tools/coverage.mjs [--check]    writes ui/reports/COVERAGE.json, or with --check fails when that file is stale.
import {readFileSync, writeFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {CONSOLE_OPS} from '../../src/workspace-console-route.ts';
import {SCREENS} from '../../web/workspace.js';
import {createLanguage, PROFILE_IDS} from '../../web/language.js';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const list = (dir, re) => readdirSync(new URL(dir, root)).filter(f => re.test(f)).sort().map(f => dir + f);
const bundle = JSON.parse(read('web/workspace-locales.json'));
const langs = PROFILE_IDS.map(p => [p, createLanguage(bundle, p)]);
const adapter = read('src/workspace-console-postgres.ts');
const route = read('src/workspace-console-route.ts');
const tests = [...list('ui/tests/', /\.(mjs|py)$/), 'tests/ui-workspace-client.test.mjs', 'tests/ui-workspace-route.test.mjs'];
const testText = Object.fromEntries(tests.map(f => [f, read(f)]));
const shotsOf = Object.fromEntries(tests.map(f => [f, [...testText[f].matchAll(/shot\(\w+,\s*f?'([^']+)'\)/g)].map(m => m[1])]));

const keyOk = k => langs.every(([, l]) => { const r = l.resolve(k, {}); return !r.missing && !r.fallback; });
const place = op => {
  const at = [];
  for (const s of SCREENS) {
    if (s.lookup?.op === op) at.push({screen: s.id, as: s.selected ? 'scoped projection lookup' : 'current settings lookup', fields: s.lookup.fields});
    if (s.lookup && !s.selected && op === 'work_context') at.push({screen: s.id, as: 'current scope for lookup'});
    if (s.read === op) at.push({screen: s.id, as: s.selected ? 'selected place' : 'list'});
    for (const a of s.actions ?? []) if (a.op === op) at.push({screen: s.id, as: 'action', fields: a.fields ?? []});
    for (const a of [...(s.list?.rowActions ?? []), ...(s.extraLists ?? []).flatMap(l => l.rowActions ?? [])]) if (a.op === op) at.push({screen: s.id, as: 'row action', fields: a.fields ?? []});
    for (const a of [...(s.actions ?? []), ...(s.list?.rowActions ?? [])]) for (const f of a.fields ?? []) if (f.source?.read === op) at.push({screen: s.id, as: 'pick list for ' + a.op});
  }
  if (op === 'status' || op === 'my_authority') at.push({screen: '*', as: 'every screen (context, DEMO banner, caller authority)'});
  return at;
};
const apiCall = op => {   // the op's own entry in the adapter: up to the next entry, never past it
  const start = adapter.search(new RegExp(`\\n  ${op}:`));
  if (start < 0) return null;
  const rest = adapter.slice(start + 1), end = rest.search(/\n  [a-z_]+:/), body = end < 0 ? rest : rest.slice(0, end);
  // Factory entries call one shared writer, e.g. review('RETURN') -> api.review_action.
  const helper = body.match(/: *(review|transition)\('/)?.[1];
  if (helper) {
    const call = adapter.slice(adapter.indexOf('const ' + helper + '=')).split('};')[0].match(/api\.([a-z_0-9]+)/);
    return call ? 'api.' + call[1] : null;
  }
  const m = body.match(/api\.([a-z_0-9]+)/) ?? body.match(/b03\('([a-z_0-9]+)'\)/);   // the B03 jsonb writers go through b03('fn')
  return m ? 'api.' + m[1] : null;
};

const ops = Object.entries(CONSOLE_OPS).map(([op, spec]) => {
  const at = place(op), fields = [...new Map(at.flatMap(p => p.fields ?? []).map(f => [f.name, f])).values()];
  const lookup = spec.kind === 'read' && !!spec.action;
  const keys = [...(spec.kind === 'command' || lookup ? ['ws.op.' + op] : []), ...fields.map(f => 'ws.field.' + (f.label ?? f.name)), ...(spec.reason ? ['ws.hold.' + spec.reason.split(':')[0]] : [])];
  const named = tests.filter(f => testText[f].includes(`'${op}'`) || testText[f].includes(`=${op}]`) || testText[f].includes(`/${op}`));
  return {
    op, route: 'POST /api/v1/workspace/' + op, kind: spec.kind, outcome: spec.outcome, action: spec.action ?? null, held_reason: spec.reason ?? null,
    authority: op === 'open_evidence_intent' ? '058 proves OpenEvidenceIntent at the selected scope'
      : op === 'read_scoped_projection' ? '059 proves ReadScopedProjection at the selected scope'
      : op === 'resolve_effective_configuration' ? '055 proves ResolveEffectiveConfiguration at the selected scope'
      : op === 'my_requests' ? 'current member at this root, own requests or lapsed rows with TransitionRequest'
      : spec.kind === 'command' ? 'the writer proves the caller\'s grant for the action at the workspace scope' : 'the UI-xx reader re-proves the caller\'s grant',
    screens: at.map(({screen, as}) => ({screen, as})),
    fields: fields.map(f => ({name: f.name, type: f.type, optional: !!f.optional, sent: f.type !== 'confirm'})),
    database_function: spec.outcome === 'HELD' ? null : apiCall(op),
    demo_gate: (spec.kind === 'command' || lookup) && spec.outcome !== 'HELD' ? 'api.ui_require_demo_environment (UI-06)' : null,
    refusals: 'classifyRefusal: 42501 not allowed · 55000 HELD:KEY held · 22023/23514 invalid · 40001 retry · else unavailable',
    language_keys: keys.map(k => ({message: k, all_profiles: keyOk(k)})),
    tests: named, screenshots: [...new Set(named.flatMap(f => shotsOf[f]))],
    covered: at.length > 0 && keys.every(keyOk) && named.length > 0,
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

const inputs = ['src/workspace-console-route.ts', 'src/workspace-console-postgres.ts', 'web/workspace.js', 'web/workspace-locales.json', ...tests, ...migs];
const digest = createHash('sha256').update(inputs.map(f => f + '\0' + read(f)).join('\0')).digest('hex');
const manifest = {
  manifest: 'CORE10-UI-COVERAGE', ruling: 'MC04 2026-12-11 UI acceptance', branch: 'ui/workspace', status: 'LOCAL_CANDIDATE',
  pinned_to: 'the commit that contains this file; source_sha256 covers every input below', source_sha256: digest, inputs: inputs.length,
  viewports: [320, 360, 390, 411, 1280], languages: PROFILE_IDS, demo_environment: 'DEMO-ENV-r1: server fields from api.ui_workspace_status; commands gated by UI-06',
  totals: {ops: ops.length, covered: ops.filter(o => o.covered).length, held: ops.filter(o => o.outcome === 'HELD').length, gap_functions: gap.length},
  ops, registry_gap: gap,
};
const out = JSON.stringify(manifest, null, 1) + '\n';
const target = new URL('ui/reports/COVERAGE.json', root);
if (process.argv.includes('--check')) {
  let cur = ''; try { cur = readFileSync(target, 'utf8'); } catch {}
  if (cur !== out) { console.error('ui/reports/COVERAGE.json is stale: run node ui/tools/coverage.mjs'); process.exit(1); }
  const bad = ops.filter(o => !o.covered).map(o => o.op);
  if (bad.length) { console.error('ops without screen, words or test: ' + bad.join(', ')); process.exit(1); }
  console.log(JSON.stringify(manifest.totals));
} else { writeFileSync(target, out); console.log(JSON.stringify(manifest.totals)); }
