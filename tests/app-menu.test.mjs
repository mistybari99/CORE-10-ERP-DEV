import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MENU, menuFor, screenState, taskOps, parseRoute, routeHash } from '../web/app-main.js';
import { APP_PLACEMENTS } from '../web/app-placements.js';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';
import { createLanguage, PROFILE_IDS } from '../web/language.js';

test('S3 all Center entries have a translated group, title and address', () => {
  assert.equal(new Set(MENU.map(row => row.id)).size, 135);
  const words = JSON.parse(readFileSync(new URL('../web/app-locales.json', import.meta.url)));
  for (const row of MENU) {
    // A screen may be ready before its operation reaches the server. Then the operation has a placement line, checked by app-placements.
    for (const op of row.ops) assert.ok(Object.hasOwn(CONSOLE_OPS, op) || APP_PLACEMENTS.some(p => p.op === op && p.menu.includes(row.id)), op);
    for (const profile of PROFILE_IDS) {
      const lang = createLanguage(words, profile);
      assert.ok(lang.has('ap.screen.' + row.id));
      assert.ok(lang.has('ap.group.' + row.group));
    }
    const b = '#/b/11111111-1111-4111-8111-111111111111';
    const base = row.id.startsWith('O') ? '#/o' : row.id.startsWith('S') ? b + '/s/22222222-2222-4222-8222-222222222222' : b;
    const hash = base + '/' + row.group.toLowerCase() + '/' + row.id;
    assert.equal(routeHash(parseRoute(hash)), hash);
  }
});
test('S3 packs stay designs and explore never grants a task', () => {
  const bakery = menuFor('b', 'T01').find(x => x.id === 'PB5');
  // Sending and receiving goods is a task of the server from 224 on, and the pack leads to both. A trial (PB7) is still a design.
  assert.equal(screenState({ ops: CONSOLE_OPS }, bakery), 'LIVE');
  assert.equal(screenState({ explore: { ops: CONSOLE_OPS } }, bakery), 'BUILT');
  for (const op of ['b04_dispatch_stock', 'b04_confirm_receipt']) assert.ok(taskOps({ ops: CONSOLE_OPS }, bakery).includes(op), op);
  assert.equal(screenState({ ops: CONSOLE_OPS }, menuFor('b', 'T01').find(x => x.id === 'PB7')), 'DESIGN');
  assert.ok(!menuFor('b', 'T10').includes(bakery));
  assert.equal(menuFor('b', null, true).length, 31);
  const purchase = MENU.find(x => x.id === 'B15');
  assert.equal(screenState({}, purchase), 'DESIGN');
  assert.equal(screenState({ explore: { ops: CONSOLE_OPS } }, purchase), 'BUILT');
  // The stored requests open the screen for reading. The held request alone does not.
  assert.equal(screenState({ ops: CONSOLE_OPS }, purchase), CONSOLE_OPS.purchase_requests ? 'LIVE' : 'BUILT');
  assert.equal(screenState({ ops: { b04_record_purchase_request: CONSOLE_OPS.b04_record_purchase_request } }, purchase), 'BUILT');
  assert.equal(screenState({ ops: { b04_record_purchase_request: { outcome: 'SUPPORTED' } } }, purchase), 'LIVE');
});
