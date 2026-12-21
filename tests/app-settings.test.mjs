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

test('Dhaka wall time accounts for the 2009 clock changes and refuses ambiguous inputs',async()=>{
  const {dhakaInstant} = await import('../web/app-main.js');
  assert.equal(dhakaInstant('2009-07-01T06:00').toISOString(),'2009-06-30T23:00:00.000Z');
  assert.equal(dhakaInstant('2001-01-01T06:00').toISOString(),'2001-01-01T00:00:00.000Z');
  assert.equal(dhakaInstant('2009-06-19T23:30'),null);
  assert.equal(dhakaInstant('2009-12-31T23:30'),null);
  assert.equal(dhakaInstant(''),null);
});
