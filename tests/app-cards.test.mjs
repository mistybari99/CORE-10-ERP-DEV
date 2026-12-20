import test from 'node:test';
import assert from 'node:assert/strict';
import { availableCommands, countFigure } from '../web/app-main.js';
test('S7 board counts command routes only once, without held entries or partial totals', () => {
  const cmd = { kind:'command', outcome:'SUPPORTED' };
  const cat = { ops: { read: { ...cmd, kind:'read' }, save: cmd, blocked: { ...cmd, outcome:'HELD' } }, explore: { ops: { other:cmd } } };
  assert.deepEqual(availableCommands([cat, cat]), { kind:'count', n:1 });
  assert.deepEqual(availableCommands([cat, null]), { kind:'off' });
  assert.deepEqual(availableCommands([{ ops:{} }]), { kind:'none' });
});

test('a full page with no qualifying requests cannot prove the whole queue empty', () => {
  const mine = row => row.kind === 'MINE';
  const rows = Array.from({length:200}, () => ({kind:'LAPSED'}));
  assert.deepEqual(countFigure([{rows}],mine,200),{kind:'unknown',partial:false,capped:true});
  assert.deepEqual(countFigure([{rows},'off'],mine,200),{kind:'unknown',partial:true,capped:true});
  assert.deepEqual(countFigure([{rows:rows.slice(1)}],mine,200),{kind:'none',n:0,partial:false});
});
