// Independent of the generator's SQL recorder and aggregate coverage counts.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {OP_FUNCTIONS} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';

const manifest = JSON.parse(readFileSync(new URL('../ui/reports/COVERAGE.json', import.meta.url), 'utf8'));
// A dependency list is not a call sequence. Pin the actual target explicitly
// whenever a gate, basis lookup or future writer is listed alongside it.
const primary = {
  publish_budget: 'api.publish_budget',
  reserve_headroom: 'api.reserve_headroom',
  publish_credit_policy: 'api.publish_credit_policy',
  request_budget_approval: 'api.request_effect_review',
  request_reserve_approval: 'api.request_effect_review',
  request_credit_approval: 'api.request_effect_review',
  request_opening_approval: 'api.request_effect_review',
  request_purchase_approval: 'api.request_effect_review',
  request_receipt_approval: 'api.request_effect_review',
  request_supplier_payment_approval: 'api.request_effect_review',
  request_advance_use_approval: 'api.request_effect_review',
  request_stock_reversal: 'api.request_action',
  request_account_role_change: 'api.request_action', request_lot_expiry: 'api.request_action',
  request_business_option: 'api.request_action',
  request_recipe: 'api.request_action',
  request_bank_account: 'api.request_action',
  request_direct_purchase_approval: 'api.request_effect_review',
  request_operating_expense_approval: 'api.request_effect_review',
  request_expense_move_approval:'api.request_effect_review',
  request_expense_reversal_approval: 'api.request_effect_review', request_cash_difference_approval: 'api.request_effect_review',
  request_waste_approval: 'api.request_effect_review',
  request_transfer_settlement_approval: 'api.request_effect_review',
  request_supplier_return_approval: 'api.request_effect_review', request_supplier_credit_approval: 'api.request_effect_review', request_supplier_credit_back_approval: 'api.request_effect_review', request_payment_back_approval: 'api.request_effect_review', request_supplier_cash_approval: 'api.request_effect_review', request_transform_approval: 'api.request_effect_review', request_payment_off_bill_approval: 'api.request_effect_review', request_yield_approval: 'api.request_effect_review', request_yield_reversal_approval: 'api.request_effect_review', request_work_order_cancellation: 'api.request_action',
  request_count_approval: 'api.request_effect_review',
  b04_approve_count_adjustment: 'api.approve_count_adjustment',
  request_sale_return_approval: 'api.request_effect_review',
  request_part_return_approval: 'api.request_effect_review',
  request_advance_refund_approval: 'api.request_effect_review',
  use_customer_advance: 'api.allocate_open_item',
  b04_request_period_approval: 'api.request_action',
  b04_request_chart_approval: 'api.request_action',
  b04_define_fiscal_period: 'api.define_fiscal_period',
  b04_publish_chart_of_accounts: 'api.publish_chart_of_accounts',
};

function check(rows) {
  assert.deepEqual(rows.map(r => r.op).sort(), Object.keys(CONSOLE_OPS).sort());
  for (const {op, outcome, database_function: actual} of rows) {
    assert.equal(outcome, CONSOLE_OPS[op].outcome, op);
    if (outcome === 'HELD') {
      assert.equal(actual, null, op);
      continue;
    }
    const deps = OP_FUNCTIONS[op];
    assert.ok(deps?.includes(actual), op + ': undeclared database function ' + actual);
    if (deps.length !== 1) assert.ok(Object.hasOwn(primary, op), op + ': pin the primary call');
    assert.equal(actual, primary[op] ?? deps[0], op);
  }
}

test('every report entry agrees with the operation registry and its SQL dependencies', () => {
  check(manifest.ops);
  for (const op of Object.keys(primary)) assert.equal(manifest.ops.find(r => r.op === op)?.database_function, primary[op], op);
});

for (const [op, wrong] of [
  ['publish_credit_policy', 'api.post_journal'],
  ['b04_request_period_approval', 'api.post_journal'],
  ['b04_request_period_approval', 'api.define_fiscal_period'],
  ['publish_budget', 'api.ui_b04_effect_basis'],
  ['b04_request_chart_approval', null],
  ['b04_post_journal', 'api.post_journal'],
  ['b04_reverse_journal', 'api.reverse_journal'],
]) {
  test('reject ' + op + ' → ' + wrong + ' even with full coverage', () => {
    const copy = structuredClone(manifest);
    const row = copy.ops.find(r => r.op === op);
    assert.ok(row);
    row.database_function = wrong;
    assert.equal(copy.totals.covered, copy.totals.ops);
    assert.throws(() => check(copy.ops), new RegExp(op + '\\b'));
  });
}

test('SQL recorder excludes lookalikes and accepts only the exact readiness probe', async () => {
  const {dispatchTarget} = await import('../ui/tools/coverage.mjs');
  assert.equal(dispatchTarget('SELECT to_regprocedure(?) IS NOT NULL AS f'), null);
  assert.equal(dispatchTarget('SELECT * FROM api.b04_tool2(?)'), 'api.b04_tool2');
  for (const sql of [
    "SELECT 'api.publish_budget('",
    'SELECT /* api.publish_budget() */ 1',
    'SELECT to_regprocedure(?), api.post_journal()',
    'SELECT api.ui_require_demo_environment(), api.post_journal()',
    'SELECT api.request_action(?), api . post_journal(?)',
    'SELECT api.request_action(?), "api"."post_journal"(?)',
    'SELECT api.request_action("api"."post_journal"(?))',
    'SELECT api.request_action(?); SELECT 1',
    'SELECT api.request_action(?) -- api.post_journal()',
  ]) assert.throws(() => dispatchTarget(sql), /ambiguous adapter SQL/);
});
