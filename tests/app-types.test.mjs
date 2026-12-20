import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE_TYPES, menuFor, screenState, screenOps, MENU } from '../web/app-main.js';
test('S8 profile hints show applicable pack designs without granting or activating them', () => {
  assert.equal(PROFILE_TYPES.length, 12);
  assert.ok(menuFor('b','T01').some(x => x.id === 'PB1'));
  assert.ok(!menuFor('b','IMG').some(x => x.id.startsWith('P')));
  assert.ok(menuFor('b','T04').some(x => x.id === 'PRG'));
  assert.ok(menuFor('b','DAIRY').some(x => x.id === 'PD1'));
});
test('S8 a new server command switches its screen on without a UI release', () => {
  for (const [id, action] of [['PB1','PublishRecipeBOM'],['B31','CommitOrder'],['PB5','ConfirmReceipt']]) {
    const row = MENU.find(r => r.id === id);
    const ops = { future_operation: { action, kind:'command', outcome:'SUPPORTED' } };
    assert.equal(screenState({}, row), 'DESIGN');
    assert.notEqual(screenState({ explore:{ ops } }, row), 'LIVE');
    assert.equal(screenState({ ops }, row), 'LIVE');
    assert.deepEqual(screenOps({ ops }, row), ['future_operation']);
  }
});

test('S12b lot and dispatch screens follow the server preview inventory', () => {
  for (const [id,action] of [['PB4','TraceLotGenealogy'],['PB5','DispatchStock']]) {
    const row = MENU.find(x => x.id === id);
    const op = {kind:'command',action,outcome:'HELD'};
    assert.equal(screenState({},row),'DESIGN');
    assert.equal(screenState({explore:{ops:{held:op}}},row),'BUILT');
    assert.equal(screenState({ops:{released:{...op,outcome:'SUPPORTED'}}},row),'LIVE');
  }
});
