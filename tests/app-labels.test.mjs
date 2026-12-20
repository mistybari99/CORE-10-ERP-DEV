import test from 'node:test';
import assert from 'node:assert/strict';
import registry from '../web/preview-registry.json' with {type:'json'};
import app from '../web/app-locales.json' with {type:'json'};
import workspace from '../web/workspace-locales.json' with {type:'json'};

test('every fallback field has a readable translation in the three profiles', () => {
  for (const {fields} of Object.values(registry.commands)) {
    for (const [name] of fields) {
      const msg = app.messages['ws.field.' + name] ?? workspace.messages['ws.field.' + name];
      for (const profile of ['BN','ENG_BNG','EN']) {
        assert.ok(msg?.[profile]?.trim(),name);
        assert.doesNotMatch(msg[profile],/_/);
      }
      if (app.messages['ws.field.' + name]) {
        assert.match(msg.BN,/[অ-হ]/);
        if (!workspace.messages['ws.field.' + name]) {
          assert.match(msg.ENG_BNG,/[অ-হ]/);
          assert.match(msg.ENG_BNG,/[A-Za-z]/);
        }
      }
    }
  }
});
