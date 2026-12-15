// Supplemental Q08 integration test. Run on the numbered 001-102 tree with the UI delta.
// Reuse the isolated UB1 registrar fixture, including its synthetic evidence pair. No chart is published here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { uiHarness } from './lib-ui.mjs';
import { moneyFixtures, ROUTE_MEMBERS } from './lib-ui-money.mjs';
import { chartFixtures, chartDocument, SMALL_SHOP_ACCOUNTS } from './lib-ui-chart.mjs';
import { createWorkspaceConsoleRoute } from '../../src/workspace-console-route.ts';
import { createWorkspaceConsole } from '../../src/workspace-console-postgres.ts';
import { SCREENS } from '../../web/workspace.js';
import { createLanguage, PROFILE_IDS } from '../../web/language.js';

const [socketDir, database] = process.argv.slice(2);
const members = ['owner', 'accountant', 'viewer', ...ROUTE_MEMBERS];
const H = await uiHarness('q08b', [...members, 'outsider'], { socketDir, database });
const route = createWorkspaceConsoleRoute(createWorkspaceConsole(H.w, H.verify, { visibility: 'RELEASED_ONLY' }));
const call = async (who, op, body) => route({ method: 'POST', path: '/api/v1/workspace/' + op, authorization: await H.bearer(who), body });
const bundle = JSON.parse(readFileSync(new URL('../../web/workspace-locales.json', import.meta.url), 'utf8'));
const companies = SCREENS.find(s => s.id === 'b04_ledger').extraLists.find(l => l.heading === 'ws.companies');
const picker = companies.rowActions.find(a => a.op === 'b04_request_chart_approval').fields.find(f => f.name === 'account_definition_ref').source;

try {
  const { A, B } = await H.setup({ A: members, B: ['outsider'] });
  await H.normalMode();
  await H.demoMarker();
  const root = { tenant_id: A.T, scope_id: A.R };
  const F = moneyFixtures(H, A);
  await F.routeMoney(['PublishBudget']);
  for (const action of ['PublishChartOfAccounts', 'OpenEvidenceIntent', 'RegisterRuleDefinition']) await A.grant('accountant', action);
  const charts = chartFixtures(H, A, { who: 'accountant' });
  await charts.registerActions();

  await H.test('Q08-Books-01', async o => {
    const before = await H.census();
    const catalog = await call('accountant', 'catalog', root);
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.visibility, 'RELEASED_ONLY');
    assert.equal(catalog.body.ops.b04_books.outcome, 'SUPPORTED');
    o.actions = catalog.body.screens.b04_ledger.ops;
    assert(o.actions.includes('b04_publish_chart_of_accounts'));
    for (const op of ['b04_post_journal', 'b04_register_chart_definition']) assert(!catalog.body.ops[op]);
    const read = await call('accountant', 'b04_books', root);
    assert.equal(read.status, 200);
    assert(Array.isArray(read.body.rows) && read.body.rows.length === 0);
    o.empty = read.body.rows.length;
    assert.deepEqual(H.delta(before, await H.census()), {});
  });

  const leaf = await F.periodLeaf(await F.entity('Synthetic Books Ltd'), ['accountant']);
  // The projection permits NULL. Registration rejects both a missing array and an empty one.
  // Exercise those as actual refusals. Nullable/zero rendering stays a client-only boundary test.
  await H.test('Q08-Books-04', async o => {
    for (const [name, value, reason] of [['missing', undefined, 'keys'], ['empty', [], 'accounts']]) {
      await assert.rejects(charts.register(chartDocument(A.R, 'synthetic-' + name, value)),
        { code: '23514', message: 'chart_definition_invalid: ' + reason });
      o[name] = reason;
    }
  });
  const measured = await charts.register(chartDocument(A.R, 'synthetic-measured', SMALL_SHOP_ACCOUNTS));

  await H.test('Q08-Books-02', async o => {
    const before = await H.census();
    const [a, b] = await Promise.all([call('accountant', 'b04_books', root), call('accountant', 'b04_books', root)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const ordered = response => [...response.body.rows].sort((x, y) => x.id.localeCompare(y.id));
    assert.deepEqual(ordered(b), ordered(a));
    const rows = a.body.rows.filter(picker.rows);
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.id, measured);
    assert.equal(row.accounts, 4);
    assert.equal(row.state, 'CURRENT');
    for (const profile of PROFILE_IDS) {
      const lang = createLanguage(bundle, profile);
      o[profile] = picker.label(row, lang.t);
      assert.equal(o[profile], 'synthetic-measured/1 · 4');
    }
    assert.doesNotMatch(JSON.stringify(a.body), /object_bytes|definition_artifact_id|account_code|parent_code|payload_hash/);
    assert.deepEqual(H.delta(before, await H.census()), {});
  });

  await H.test('Q08-Books-03', async o => {
    const before = await H.census();
    const hidden = await call('viewer', 'catalog', root);
    assert.equal(hidden.status, 200);
    assert(!hidden.body.ops.b04_books && !hidden.body.screens.b04_ledger);
    for (const [name, who, place] of [['noGrant', 'viewer', root], ['nonMember', 'outsider', root],
      ['otherTenant', 'accountant', { tenant_id: B.T, scope_id: B.R }], ['entityScope', 'accountant', { ...root, scope_id: leaf }]]) {
      const denied = await call(who, 'b04_books', place);
      assert.equal(denied.status, 403);
      assert.deepEqual(denied.body, { code: 'not_authorized', effect_refs: [] });
      o[name] = denied.status;
    }
    const extra = await call('accountant', 'b04_books', { ...root, input: { definition_id: measured } });
    assert.equal(extra.status, 400);
    assert.equal(extra.body.code, 'invalid_request');
    o.extraField = extra.status;
    assert.deepEqual(H.delta(before, await H.census()), {});
  });
} finally {
  if (!await H.finish('q08_books')) process.exitCode = 1;
}
