import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import test from 'node:test';
import {CONSOLE_OPS, createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

// Inspect the source tables separately. Once spread into the route, duplicate keys disappear.
function checkTables(tables, registry) {
  const owners = new Map();
  for (const [table, entries] of tables) {
    for (const [key, spec] of Object.entries(entries)) {
      assert.ok(!owners.has(key), `${key} declared by both ${owners.get(key)} and ${table}`);
      owners.set(key, table);
      assert.deepEqual(registry[key], spec, `${table}.${key} missing or changed in route`);
    }
  }
}

test('P3 domain operations reach the route exactly once with their original rules', async () => {
  const src = new URL('../src/', import.meta.url);
  const tables = new Map();
  const files = await readdir(src);
  for (const file of files) {
    if (!/^ops-.*\.ts$/.test(file)) continue;
    const exports = await import(new URL(file, src));
    for (const [name, table] of Object.entries(exports)) {
      if (name.endsWith('_OPS')) tables.set(file + '/' + name, table);
    }
  }
  // These four reads are registered directly in the route, including after the P3 split.
  const board = ['status', 'reviews', 'my_requests', 'hierarchy'];
  tables.set('board', Object.fromEntries(board.map(key => [key, {kind:'read', outcome:'SUPPORTED', fields:{}}])));
  checkTables(tables, CONSOLE_OPS);
  if (files.includes('ops-spec.ts')) {
    // P3 leaves only the four board reads outside the domain tables.
    const declared = [...tables.values()].flatMap(table => Object.keys(table));
    assert.deepEqual(declared.sort(), Object.keys(CONSOLE_OPS).sort());
  }
});

test('identical duplicate declarations and missing route entries are detectable', () => {
  const table = {items: CONSOLE_OPS.items};
  assert.throws(() => checkTables([['one', table], ['two', table]], table), /items declared by both/);
  assert.throws(() => checkTables([['one', table]], {}), /items missing/);
});

const place = {tenant_id:'12345678-1234-4012-8123-123456789001', scope_id:'12345678-1234-4012-8123-123456789002'};
for (const visibility of ['BUILT', 'RELEASED_ONLY']) {
  test(visibility + ' needs every declared read before exposing a command', async () => {
    const offered = new Set(Object.keys(CONSOLE_OPS));
    const probe = async () => offered;
    // A one-op probe can prove a writer exists but cannot prove its reads exist.
    const builtFor = async (_, key) => new Set(offered.has(key) ? [key] : []);
    const route = createWorkspaceConsoleRoute({visibility, built:probe, builtFor, released:probe});
    const post = op => route({method:'POST', path:'/api/v1/workspace/' + op, authorization:'Bearer synthetic', body:place});
    const all = await post('catalog');
    assert.equal(all.status, 200);
    // Exercise deployment filtering even before the first requiresRead operation lands.
    offered.delete('status');
    const withoutStatus = await post('catalog');
    assert.equal(withoutStatus.status, 200);
    assert.ok(!Object.hasOwn(withoutStatus.body.ops, 'status'));
    assert.ok(Object.hasOwn(withoutStatus.body.ops, 'hierarchy'));
    assert.equal((await post('status')).body.reason, 'NOT_RELEASED');
    offered.add('status');
    for (const [key, spec] of Object.entries(CONSOLE_OPS)) {
      assert.equal(Object.hasOwn(all.body.ops, key), spec.outcome === 'SUPPORTED', key);
      const {requiresRead, requiresReads} = spec;
      assert.ok(requiresRead === undefined || requiresReads === undefined, key + ' ambiguous dependencies');
      if (key === 'record_purchase_request_synthetic' && CONSOLE_OPS.purchase_requests?.fields.after_request_id) {
        assert.deepEqual(new Set(requiresReads), new Set(['manual_purchase_options', 'purchase_requests']));
      }
      if (requiresRead === undefined && requiresReads === undefined) continue;
      if (requiresReads !== undefined) assert.ok(Array.isArray(requiresReads), key);
      assert.equal(spec.kind, 'command', key);
      const reads = requiresReads ?? (Array.isArray(requiresRead) ? requiresRead : [requiresRead]);
      assert.ok(reads.length && new Set(reads).size === reads.length, key);
      for (const read of reads) {
        assert.equal(CONSOLE_OPS[read]?.kind, 'read', key + ' requires ' + read);
        assert.equal(CONSOLE_OPS[read].outcome, 'SUPPORTED', read);
        offered.delete(read);
        const partial = await post('catalog');
        assert.equal(partial.status, 200);
        assert.ok(!Object.hasOwn(partial.body.ops, key), key + ' exposed without ' + read);
        if (visibility === 'BUILT') assert.ok(Object.hasOwn(partial.body.explore.ops, key), key);
        const refused = await post(key);
        assert.equal(refused.status, 403, key);
        assert.equal(refused.body.reason, 'NOT_RELEASED', key);
        offered.add(read);
        const restored = await post('catalog');
        assert.equal(restored.status, 200);
        assert.ok(Object.hasOwn(restored.body.ops, key), key + ' missing after restoring ' + read);
      }
    }
  });
}
