// Run with the lane's rootless PostgreSQL runner. No hosted calls or native B04 fixtures.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {uiHarness} from '../../../tests/lib-ui.mjs';
import {createApprovalSettingsRoute} from '../../../../src/approval-settings-route.ts';
import {createApprovalSettingsService} from '../../../../src/approval-settings.ts';
import {createRestrictedLifecycle, createRestrictedSettingsAuthority,
  createRestrictedSettingsStore} from '../../../../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsole, createWorkspaceConsoleRoute, shownScreens, readsToLoad, paths} from './snapshot.mjs';

const [socketDir, database] = process.argv.slice(2);
const h = await uiHarness('q08', ['member', 'reader', 'outside'], {socketDir, database});
try {
  const {A, B} = await h.setup({A: ['member', 'reader'], B: ['outside']});
  await A.grant('reader', 'approval_settings.read');
  const root = {tenant_id: A.T, scope_id: A.R};
  const deps = createWorkspaceConsole(h.w, h.verify, {visibility: 'RELEASED_ONLY'});
  const product = createWorkspaceConsoleRoute(deps);
  const local = createWorkspaceConsoleRoute(createWorkspaceConsole(h.w, h.verify));
  const request = async (op, who, body) => ({
    method: 'POST', path: '/api/v1/workspace/' + op, authorization: await h.bearer(who), body,
  });
  const call = async (op, who = 'member', body = root, route = product) => route(await request(op, who, body));
  // Do not echo a payload, even if a denial were to leak data.
  function denied(actual, status, code, reason) {
    const body = {code, effect_refs: [], ...(reason ? {reason} : {})};
    assert.ok(isDeepStrictEqual(actual, {status, body}), 'expected a closed ' + status + ' ' + code + ' refusal');
  }
  function catalog(response, statusVisible) {
    assert.equal(response.status, 200);
    const c = response.body;
    assert.equal(c.visibility, 'RELEASED_ONLY');
    assert.equal(Object.hasOwn(c.ops, 'status'), statusVisible);
    assert.ok(Object.values(c.ops).every(o => o.outcome === 'SUPPORTED'));
    assert.ok(Object.values(c.screens).every(s => s.group !== 'B04'));
    assert.ok(!Object.hasOwn(c.ops, 'b04_books'));
    const views = shownScreens(c);
    const overview = views.find(v => v.screen.id === 'overview');
    assert.ok(overview);
    assert.equal(views.find(v => v.screen.id === 'approval')?.view.link, '#approval-settings');
    assert.equal(overview.view.read, statusVisible ? 'status' : undefined);
    for (const v of views) {
      assert.notEqual(v.screen.group, 'B04');
      const {reads} = readsToLoad(v.view, c);
      assert.equal(reads.includes('status'), statusVisible);
      assert.ok(reads.every(op => c.ops[op]?.kind === 'read' && !op.startsWith('b04_')));
    }
    for (const [, , screen, op, action] of paths) {
      assert.ok(!Object.hasOwn(c.screens, screen) && !Object.hasOwn(c.ops, op));
      assert.ok(views.every(v => !v.authority.includes(action)));
    }
  }
  const before = await h.census();
  assert.deepEqual(shownScreens(null), []);
  catalog(await call('catalog'), true);
  const status = await call('status');
  assert.equal(status.status, 200);
  assert.deepEqual(Object.keys(status.body), ['rows']);
  assert.equal(status.body.rows.length, 1);
  const row = status.body.rows[0];
  assert.ok(row.tenant_id === A.T && row.scope_id === A.R);
  assert.deepEqual(Object.keys(row).sort(), [
    'tenant_id', 'scope_id', 'tenant_name', 'tenant_state', 'tenant_version', 'scope_kind',
    'synthetic', 'environment_kind', 'synthetic_scope', 'production_allowed', 'outbound_allowed',
    'operational_activation',
  ].sort());
  console.log('Q08-01 PASS member status fields, overview and approval link, no B04 reads');

  for (const [who, place] of [
    ['outside', root], ['member', {tenant_id: A.T, scope_id: B.R}],
    ['member', {tenant_id: B.T, scope_id: B.R}],
  ]) {
    catalog(await call('catalog', who, place), false);
    denied(await call('status', who, place), 403, 'not_authorized');
  }
  // Probe cache must never cache someone's authority or their tenant.
  catalog(await call('catalog', 'outside', {tenant_id: B.T, scope_id: B.R}), true);
  catalog(await call('catalog'), true);
  console.log('Q08-02 PASS two tenants, mixed root, role switch and re-probe');

  for (const op of ['catalog', 'status']) {
    denied(await product({...await request(op, 'member', root), authorization: undefined}), 401, 'unauthenticated');
    denied(await call(op, 'member', {...root, action_key: 'PostJournal'}), 400, 'invalid_request');
  }
  const outage = createWorkspaceConsoleRoute({...deps, released: undefined});
  denied(await call('catalog', 'member', root, outage), 503, 'unavailable');
  console.log('Q08-03 PASS unauthenticated, extra fields and missing release probe');

  const bound = {bindSubject: true};
  const settings = createApprovalSettingsRoute({
    service: createApprovalSettingsService(createRestrictedSettingsStore(h.w, h.verify, bound),
      createRestrictedSettingsAuthority(h.w, h.verify, bound)),
    lifecycle: createRestrictedLifecycle(h.w, h.verify, undefined, bound),
  });
  const overview = async (who, body) => settings({
    method: 'POST', path: '/api/v1/approval-settings/overview', authorization: await h.bearer(who), body,
  });
  denied(await overview('member', root), 403, 'held');
  denied(await overview('outside', root), 403, 'held');
  denied(await overview('reader', {tenant_id: B.T, scope_id: B.R}), 403, 'held');
  const empty = await overview('reader', root);
  assert.ok(isDeepStrictEqual(empty, {status: 200, body: {
    actions: [], capabilities: ['approval_settings.read'], effect_refs: [],
  }}), 'authorized empty settings');
  console.log('Q08-06 PASS approval overview permission, authorized empty and cross-tenant denial');

  for (const [ref, , , op, , reason] of paths) {
    for (const who of ['member', 'outside']) denied(await call(op, who), 403, 'held', 'NOT_RELEASED');
    denied(await call(op, 'member', root, local), 403, 'held', reason);
    console.log('Q08-C' + ref, 'PASS unlisted, direct denial and isolated ALL reason', reason);
  }
  denied(await call('b04_books'), 403, 'held', 'NOT_RELEASED');
  denied(await call('b04_books', 'member', root, local), 409, 'held', 'B04_NOT_ON_CANONICAL');
  // Only the synthetic session binding is excluded by the existing harness.
  assert.deepEqual(h.delta(before, await h.census()), {});
  console.log('Q08-04 PASS missing books source, unchanged business and receipt row counts');
} finally {
  await h.w.end();
  await h.admin.end();
}
