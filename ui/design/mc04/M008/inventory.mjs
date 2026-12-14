import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {admission, CONSOLE_SCREENS, CONSOLE_OPS, OP_FUNCTIONS, SCREENS, paths} from './snapshot.mjs';

const master = JSON.parse(execFileSync('python3', ['-B', '-c',
  'import json; from tools.package_gate import load_master; print(json.dumps(load_master()))']));
const coverage = JSON.parse(readFileSync('ui/reports/COVERAGE.json'));
const rows = readFileSync(new URL('./references.tsv', import.meta.url), 'utf8').trim().split('\n')
  .slice(1).map(line => line.split('\t'));
const refs = new Map(rows.map(([ref, action]) => [ref, action]));
const actions = [...refs.values()].sort();
assert.equal(rows.length, 79);
assert.equal(refs.size, 79);
assert.equal(new Set(actions).size, 79);
assert.equal(admission.status, 'ADMITTED_SYNTHETIC');
assert.equal(admission.admission_receipt.commit, '616d94c730c5d9f2b6719c6f1d73c8cdb8011c42');
const plan = admission.synthetic_completion_plan.commands;
const {command_tests, dod_plan} = admission.package_gate.admission;
assert.deepEqual(actions, master.packages.B04.actions.toSorted());
assert.deepEqual(actions, Object.keys(plan).sort());
assert.deepEqual(actions, Object.keys(command_tests).sort());
assert.deepEqual(Object.keys(dod_plan), master.dod_ids);
assert.equal(master.dod_ids.length, 25);
assert.equal(master.sources['06_FEATURE_LEVEL_TEST_AND_DOD_ASSIGNMENTS.json'],
  '3b2ed933eaba2538ca01ea05d1fbbd48b653e13fc4f48ba2981d71c1ee928290');
assert.deepEqual(coverage.viewports, [320, 360, 390, 411, 1280]);
assert.deepEqual(coverage.languages, ['BN', 'ENG_BNG', 'EN']);
const counts = {};
for (const [ref, action, status] of rows) {
  // Match action names, not op counts. Approval helpers may name the same action.
  const entries = coverage.ops.filter(o => o.action === action);
  const ops = Object.entries(CONSOLE_OPS).filter(([, o]) => o.action === action);
  assert.deepEqual(entries.map(o => o.op).sort(), ops.map(([op]) => op).sort(), ref);
  for (const o of entries) assert.equal(o.outcome, CONSOLE_OPS[o.op].outcome, ref);
  const actual = !entries.length ? 'NOT_STARTED' :
    entries.some(o => o.outcome === 'SUPPORTED') ? 'LANE_REAL' : 'LANE_HELD';
  assert.equal(status, actual, ref);
  counts[actual] = (counts[actual] ?? 0) + 1;
}
assert.deepEqual(counts, {LANE_HELD: 70, LANE_REAL: 5, NOT_STARTED: 4});
console.log('Q08-00 PASS 79 exact names and plan entries, 25 DoD IDs, lane inventory only', counts);
for (const [ref, slice, screen, op, action, reason] of paths) {
  assert.equal(refs.get('C' + ref), action);
  assert.equal(plan[action].ui, 'UI-B04-' + slice);
  assert.equal(command_tests[action][0], 'tests/b04-' + slice.toLowerCase() + '-postgres.mjs');
  const o = coverage.ops.find(x => x.op === op);
  assert.equal(o.route, 'POST /api/v1/workspace/' + op);
  assert.equal(o.action, action);
  assert.equal(o.held_reason, reason);
  assert.ok(o.screens.some(s => s.screen === screen));
  assert.deepEqual(CONSOLE_OPS[op], {action, reason, kind: 'command', outcome: 'HELD', fields: {}});
  const source = CONSOLE_SCREENS[screen];
  assert.ok(Object.hasOwn(source.ops, op));
  assert.ok(source.authority.includes(action));
  assert.equal(source.read, screen === 'b04_ledger' ? 'b04_books' : undefined);
  assert.equal(SCREENS.find(s => s.id === screen).read, source.read);
}
assert.deepEqual(OP_FUNCTIONS.b04_books, ['api.ui_b04_books']);
console.log('Q08-00 PASS five held paths mapped to existing screens and upstream test plans');
