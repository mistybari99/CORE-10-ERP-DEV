// work/integration/19_EFFECTIVE_CONSUMER_BINDINGS.json#/FT09/single_selected_availability_consumer
import test from 'node:test';
import assert from 'node:assert/strict';
import { isHeldActivationStatus } from '../web/availability.js';

const held = {
  action: 'TransitionActivationLane', wire_version: '0.15-e15-design',
  authorized_scope_id: '12345678-1234-4012-8123-123456789001', state: 'HELD',
  reason_key: 'platform.activation_lane.producer_held', evidence_links: [],
  executable: false, route: null, apply_action: null,
};
test('FT09 exposes only its selected read-only status to the browser', () => {
  assert.equal(isHeldActivationStatus(held), true);
  for (const change of [
    { action: 'ProvisionTenant' }, { wire_version: 'old' }, { authorized_scope_id: '' },
    { state: 'ACTIVE' }, { reason_key: 'unknown' }, { executable: true },
    { route: '/activate' }, { apply_action: 'Enable' }, { actor: 'Owner' }, { evidence_links: ['unverified'] },
  ]) assert.equal(isHeldActivationStatus({ ...held, ...change }), false);
  for (const item of [null, undefined, {}, [], { ...held, route: undefined }]) {
    assert.equal(isHeldActivationStatus(item), false);
  }
});
