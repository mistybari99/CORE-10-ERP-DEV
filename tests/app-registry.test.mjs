import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';

const read = file => JSON.parse(readFileSync(new URL('../web/' + file, import.meta.url)));
const registry = read('preview-registry.json');
test('S4 deterministic fallback covers 310 designs and every command variant, without granting access', () => {
  execFileSync(process.execPath, ['tools/gen-preview.mjs', '--check']);
  assert.equal(registry.source.layout, 'fallback');
  assert.equal(Object.keys(registry.commands).length, 310);
  assert.deepEqual(registry.groups, ['CONTEXT_READBACK','REQUIRED_INPUT','CONDITIONAL_INPUT','OPTIONAL_DETAILS']);
  const labels = read('preview-locales.json');
  for (const [name, spec] of Object.entries(CONSOLE_OPS)) {
    const op = registry.operations[name];
    if (spec.kind === 'read') { assert.equal(op, undefined); continue; }
    assert.equal(op.action, spec.action);
    assert.equal(op.outcome, undefined);
    for (const lang of ['BN','ENG_BNG','EN']) assert.ok(labels['ws.op.' + name][lang]);
    for (const field of Object.keys(spec.fields)) assert.ok(op.fields.some(([k]) => k === field));
  }
  for (const [name, design] of Object.entries(registry.commands)) {
    for (const op of design.operations) assert.equal(registry.operations[op].action, name);
    for (const [key,type,group] of design.fields) assert.ok(key && type && registry.groups[group]);
  }
  assert.ok(registry.commands.RegisterItem.operations.includes('register_item_alias'));
  assert.ok(registry.operations.create_site.fields.some(([k,,g]) => k === 'business_id' && g === 0));
});
