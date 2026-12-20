import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';
import locales from '../web/app-locales.json' with { type:'json' };

test('S10 the current configuration catalog has translated labels', () => {
  for (const key of CONSOLE_OPS.resolve_effective_configuration.fields.setting_key) {
    for (const mode of ['BN','EN','ENG_BNG']) {
      const label = locales.messages['ap.setting.'+key][mode];
      assert.ok(label && !label.includes(key));
    }
  }
});
