// Q08 UI-13 projects a nullable account count. Exercise the actual Books picker in each workspace profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLanguage, PROFILE_IDS } from '../web/language.js';
import { SCREENS } from '../web/workspace.js';

const bundle = JSON.parse(readFileSync(new URL('../web/workspace-locales.json', import.meta.url), 'utf8'));
const company = SCREENS.find(s => s.id === 'b04_ledger').extraLists.find(s => s.heading === 'ws.companies');
const request = company.rowActions.find(a => a.op === 'b04_request_chart_approval');
const picker = request.fields.find(f => f.name === 'account_definition_ref').source;

for (const profile of PROFILE_IDS) {
  test(`Books chart picker distinguishes unknown, zero and measured counts in ${profile}`, () => {
    const lang = createLanguage(bundle, profile);
    const unknown = lang.resolve('ws.value.UNKNOWN');
    assert.equal(unknown.missing || unknown.fallback, false);
    const chart = { kind: 'CHART', id: 'chart-id', label: 'synthetic-shop-chart/1', state: 'CURRENT' };
    for (const accounts of [null, undefined, 0, 4]) {
      const row = { ...chart, accounts };
      assert.equal(picker.label(row, lang.t), chart.label + ' · ' + (accounts ?? unknown.text));
      assert.equal(picker.value(row), chart.id);
      assert.equal(picker.disabled(row), false);
      assert.equal(picker.disabled({ ...row, state: 'EXPIRED' }), true);
    }
  });
}
