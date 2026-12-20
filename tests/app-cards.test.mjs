import test from 'node:test';
import assert from 'node:assert/strict';
import { availableCommands } from '../web/app-main.js';
test('S7 board counts command routes only once, without held entries or partial totals', () => {
  const cmd = { kind:'command', outcome:'SUPPORTED' };
  const cat = { ops: { read: { ...cmd, kind:'read' }, save: cmd, blocked: { ...cmd, outcome:'HELD' } }, explore: { ops: { other:cmd } } };
  assert.deepEqual(availableCommands([cat, cat]), { kind:'count', n:1 });
  assert.deepEqual(availableCommands([cat, null]), { kind:'off' });
  assert.deepEqual(availableCommands([{ ops:{} }]), { kind:'none' });
});
