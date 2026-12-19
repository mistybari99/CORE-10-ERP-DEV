// Card S1 (#152): the Owner's app platform (web/app-main.js). Routes, server-decided states, real reads only, texts in three profiles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRoute, routeHash, opState, hubOps, hubState, businessesOf, HUBS } from '../web/app-main.js';
import { validateBundle, createLanguage, PROFILE_IDS } from '../web/language.js';

const WEB = name => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8');
const B = '11111111-1111-4111-8111-111111111111', S = '22222222-2222-4222-8222-222222222222';

test('S1-01 routes (H-21.1): #/o, #/b/{id}, #/b/{id}/s/{id}, /{module}, /{module}/f/{op}; anything else is the owner board', () => {
  assert.deepEqual(parseRoute(''), { level: 'o' });
  assert.deepEqual(parseRoute('#/o'), { level: 'o' });
  assert.deepEqual(parseRoute('#/b/' + B), { level: 'b', business: B });
  assert.deepEqual(parseRoute('#/b/' + B + '/s/' + S), { level: 's', business: B, site: S });
  assert.deepEqual(parseRoute('#/b/' + B + '/money'), { level: 'b', business: B, hub: 'MONEY' });
  assert.deepEqual(parseRoute('#/b/' + B + '/s/' + S + '/stock/f/b04_record_count'), { level: 's', business: B, site: S, hub: 'STOCK', op: 'b04_record_count' });
  for (const bad of ['#/b/not-a-uuid', '#/x', '#/b/AAAAAAAA-1111-4111-8111-111111111111', '#/b//s/']) assert.equal(parseRoute(bad).level, 'o', bad);
  assert.deepEqual(parseRoute('#/b/' + B + '/nothing'), { level: 'b', business: B });
  assert.deepEqual(parseRoute('#/b/' + B + '/money/f/DROP;'), { level: 'b', business: B, hub: 'MONEY' });
  for (const h of ['#/o', '#/b/' + B, '#/b/' + B + '/s/' + S, '#/b/' + B + '/s/' + S + '/stock/f/b04_record_count', '#/b/' + B + '/people'])
    assert.equal(routeHash(parseRoute(h)), h);
});

test('S1-02 states come from the catalog only: LIVE when the server lists the task, BUILT when only explore lists it', () => {
  const catalog = { ops: { register_item: { outcome: 'SUPPORTED', reason: null }, register_unit: { outcome: 'HELD', reason: 'X' } }, screens: { items: { ops: ['register_item'] } },
    explore: { ops: { register_item_variant: { outcome: 'HELD', reason: 'X' }, b04_post_journal: { outcome: 'SUPPORTED', reason: null } },
      screens: { items: { ops: ['register_item', 'register_item_variant'] }, b04_ledger: { ops: ['b04_post_journal'] } } } };
  assert.equal(opState(catalog, 'register_item'), 'LIVE');
  assert.equal(opState(catalog, 'register_item_variant'), 'BUILT');
  assert.equal(opState(catalog, 'register_unit'), 'BUILT'); // listed but HELD: never shown as live (review of #196)
  assert.equal(opState(catalog, 'nothing'), null);
  assert.equal(hubState(catalog, 'BUSINESS'), 'LIVE');
  assert.equal(hubState(catalog, 'MONEY'), 'BUILT');
  assert.equal(hubState(catalog, 'SALES'), 'DESIGN');
  assert.equal(hubState(null, 'BUSINESS'), 'DESIGN'); // no catalog: nothing is claimed live
  assert.deepEqual(hubOps(catalog, 'BUSINESS'), [{ screen: 'items', ops: ['register_item', 'register_item_variant'] }]);
});

test('S1-03 businesses and sites only from the hierarchy rows; nothing invented', () => {
  const ws = { tenant_id: B, scope_id: S, name: 'Demo', scope_kind: 'TENANT' };
  const rows = [{ kind: 'BUSINESS', id: B, label: 'Bakery', state: 'ACTIVE' }, { kind: 'SITE', id: S, parent_id: B, label: 'Main shop', state: 'ACTIVE' },
    { kind: 'SITE', id: '33333333-3333-4333-8333-333333333333', parent_id: 'other', label: 'x' }, { kind: 'ENTITY', id: B, label: 'Co' }];
  const list = businessesOf([{ workspace: ws, rows }]);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Bakery');
  assert.deepEqual(list[0].sites.map(s => s.name), ['Main shop']);
  assert.deepEqual(businessesOf([{ workspace: ws, rows: null }]), []);
});

test('S1-04 the app bundle passes the language checks in all three profiles; every hub, chip and screen name resolves', () => {
  const app = JSON.parse(WEB('app-locales.json'));
  assert.deepEqual(validateBundle(app), []);
  const ws = JSON.parse(WEB('workspace-locales.json'));
  const merged = { ...app, terms: { ...ws.terms, ...app.terms }, messages: { ...ws.messages, ...app.messages } };
  for (const id of PROFILE_IDS) {
    const lang = createLanguage(merged, id);
    for (const h of HUBS) { assert.ok(lang.has('ap.hub.' + h.id)); for (const s of h.screens) assert.ok(lang.has('ws.screen.' + s), s); }
    for (const st of ['LIVE', 'BUILT', 'DESIGN']) assert.ok(lang.has('ap.mstate.' + st));
    for (const k of ['ws.explore.why', 'ws.explore.when', 'ws.explore.notDeployed', 'ws.explore.realOnly', 'ws.holdUnnamed',
      'ws.explore.unlock.HELD', 'ws.explore.unlock.NOT_DEPLOYED', 'ws.explore.unlock.REAL_ONLY']) assert.ok(lang.has(k), k);
  }
  assert.equal(createLanguage(merged, 'BN').t('ap.count.sites', { n: 12 }), '১২টি শাখা'); // Bangla digits in Bangla mode
});

test('S1-05 the old console opens only in the hidden test mode; the app never writes', () => {
  const shell = WEB('shell.js'), app = WEB('app-main.js'), html = WEB('index.html');
  assert.match(shell, /new URLSearchParams\(globalThis\.location\.search\)\.has\('console'\)/);
  assert.match(shell, /consoleMode \? import\('\.\/workspace\.js'\) : import\('\.\/app-main\.js'\)/);
  // Review of #196: a hash change must not re-run the access check in app mode, and the hidden settings panel reads nothing there.
  assert.match(shell, /addEventListener\('popstate',\(\)=>\{ if \(catalogs && consoleMode\) void checkAccess\(\); \}\)/);
  assert.match(shell, /approvalSettings\.connect\(consoleMode && listed && auth \?/);
  assert.match(html, /<section id="app" class="ap" aria-label="CORE 10" hidden><\/section>/);
  assert.doesNotMatch(app, /idempotency_key|method: 'POST'|\.post\('(?!catalog|hierarchy)/); // reads only: catalog and hierarchy
  assert.doesNotMatch(app, /import[^;]*workspace\.js/); // the app never loads the console
});
