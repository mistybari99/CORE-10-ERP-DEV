import assert from 'node:assert/strict';
import test from 'node:test';
import { MENU, readableName, typedName, routeHash, parseRoute, screenState, amountText } from '../web/app-main.js';
import registry from '../web/preview-registry.json' with { type:'json' };
import bundle from '../web/app-locales.json' with { type:'json' };
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';

// Prompt-derived checks. Master 07E37R/06 is external. Do not certify that document from these tests alone.
const id = '11111111-1111-4111-8111-111111111111';
const unsafe = /[a-f\d]{8}-[a-f\d]{4}-|\bUTC\b|\d\d:\d\d:\d\dZ|\b\w+_\w+\b/i;
const commands = new Set([...Object.keys(registry.commands), ...Object.values(CONSOLE_OPS).map(x=>x.action).filter(Boolean)]);
test('UX shell preserves the scope of each Center route', () => {
  for (const {id:screen,group} of MENU) {
    const level = screen.startsWith('O') ? 'o' : screen.startsWith('S') ? 's' : 'b';
    const route = {level,hub:group.toUpperCase(),screen};
    if (level !== 'o') route.business=id;
    if (level === 's') route.site=id;
    assert.deepEqual(parseRoute(routeHash(route)),route);
  }
});
test('UX navigation and design labels contain no internal action names, UUIDs or machine times', () => {
  for (const [k,msg] of Object.entries(bundle.messages)) {
    if (!/^ap\.(design|nav|group|setting|screen|mstate)\./.test(k)) continue;
    for (const mode of ['BN','ENG_BNG','EN']) {
      assert.doesNotMatch(msg[mode],unsafe);
      for (const word of msg[mode].split(/[^A-Za-z]+/)) assert.ok(!commands.has(word),k+' '+word);
    }
  }
});
test('UX data labels reject technical references and preserve Bangla numbers', () => {
  for (const raw of [id,'WH-01','2026-12-20T10:05:01Z','12:01 UTC','api.ui_owner_board','APPROVED_BY','T01',...commands])
    assert.equal(readableName(raw,false,commands),null,raw);
  for (const name of ['BakeHouse','McDonalds','Shop-2','East Branch-1']) assert.equal(readableName(name,false,commands),name);
  assert.equal(readableName('দোকান 12',true),'দোকান ১২');
  assert.equal(amountText('123456.75','BDT',true),'৳১,২৩,৪৫৬.৭৫');
});
test('A name typed by a person is shown as typed, and only a machine identifier or nothing is left out', () => {
  for (const name of ['Oil_5L','T20 biscuit','WH-1','FAC-2','Tin 2026-12-20']) assert.equal(typedName(name),name);
  assert.equal(typedName('Oil_5L',true),'Oil_৫L');
  for (const none of [null,undefined,5,'','  ',id,'Rice '+id]) assert.equal(typedName(none),null);
});
test('UX server activation switches an existing screen without a client release', () => {
  const row = MENU.find(x => x.id === 'B15');
  const op = 'b04_record_purchase_request';
  const meta = CONSOLE_OPS[op];
  assert.equal(screenState({explore:{ops:{[op]:meta}}},row),'BUILT');
  assert.equal(screenState({ops:{[op]:{...meta,outcome:'SUPPORTED'}}},row),'LIVE');
});
