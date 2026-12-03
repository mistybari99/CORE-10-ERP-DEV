// Run by the isolated PostgreSQL suite after it seeds the membership fixtures.
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import postgres from 'postgres';
import { createApp } from '../src/server.ts';
import { semanticHash } from '../src/contract.ts';
import { createRootScopeBackend } from '../src/root-scope-backend.ts';

const socket = join(process.argv[2], '.s.PGSQL.5432');
assert.ok((await stat(socket)).isSocket());
const sql = postgres({
  path: socket, database: 'postgres', username: 'postgres', password: '',
  ssl: false, max: 1, connect_timeout: 5, onnotice: () => {},
});
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const trust = { issuer: 'urn:fixture:erp', audience: 'urn:fixture:api', algorithm: 'ES256' };
const key = await generateKeyPair(trust.algorithm);
const config = { ...trust, publicKeys: { keys: [await exportJWK(key.publicKey)] } };
const claims = { iss: trust.issuer, aud: trust.audience, sub: 'synthetic-b01',
  exp: Math.floor(Date.now() / 1000) + 300, role: 'Owner' };
const token = await new SignJWT(claims).setProtectedHeader({ alg: trust.algorithm }).sign(key.privateKey);
const expected = {
  actor_id: id(1), scope_id: id(5),
  scope: { tenant_id: id(3), legal_entity_id: null, business_id: null, site_id: null, location_id: null },
};

async function effects() {
  const [counts] = await sql`SELECT
    (SELECT count(*) FROM ops.command_receipt) AS receipts,
    (SELECT count(*) FROM ops.occurrence) AS occurrences,
    (SELECT count(*) FROM int.outbox) AS outbox,
    (SELECT count(*) FROM int.inbox) AS inbox`;
  return counts;
}

// ENG-F01 / CFG-06-ResolveScope: verified subject → PostgreSQL membership →
// transient wire response. Receiving a membership cannot supply a grant.
async function withLocalApp(connection, exercise) {
  const app = createApp({ trust: config, sql: connection });
  await new Promise((resolve, reject) => app.once('error', reject).listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + app.address().port + '/api/v1/commands/ResolveScope';
  try {
    await exercise(async (bearer, tenant = id(3)) => {
      const payload = { action_key: 'ResolveScope', scope_id: id(5) };
      const envelope = {
        command_id: id(71), tenant_id: tenant, action: 'ResolveScope',
        contract_version: '0.3-audit-candidate', idempotency_key: 'local-scope',
        scope_id: id(5), occurred_at: '2026-12-03T00:00:00Z',
        correlation_id: id(72), payload_hash: semanticHash(payload), channel: 'WEB',
      };
      const response = await fetch(url, {
        method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
        body: JSON.stringify({ envelope, payload }),
      });
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      return { status: response.status, body: await response.json() };
    });
  } finally {
    await new Promise(resolve => app.close(resolve));
  }
}

function assertScopeFailure({ status, body }, expectedStatus) {
  const retry = expectedStatus === 503;
  assert.equal(status, expectedStatus);
  assert.equal(body.envelope.status, retry ? 'RETRYABLE_FAILURE' : 'REJECTED');
  assert.equal(body.envelope.error_code, retry ? 'unavailable' : 'scope_denied');
  assert.deepEqual(body.envelope.effect_refs, []);
}

try {
  const [{ listen_addresses }] = await sql`SHOW listen_addresses`;
  assert.equal(listen_addresses, '');
  const before = await effects();
  const backend = createRootScopeBackend(config, sql);
  const subject = await backend.verifySubject('Bearer ' + token);
  assert.equal(subject, claims.sub);
  assert.deepEqual(await backend.resolveRootMembership(subject, id(3), id(5)), expected);
  assert.equal(await backend.resolveRootMembership(subject, id(4), id(5)), null);
  assert.equal(await backend.resolveRootMembership(subject, id(3), id(85)), null);
  assert.equal(await backend.resolveRootMembership('other-synthetic-actor', id(3), id(5)), null);
  assert.equal(await backend.verifySubject(undefined), null);

  await sql.begin(async tx => {
    const inTransaction = createRootScopeBackend(config, tx);
    await tx`UPDATE iam.membership SET state = 'REVOKED' WHERE id = ${id(801)}`;
    assert.equal(await inTransaction.resolveRootMembership(subject, id(3), id(5)), null);
    await tx`UPDATE iam.membership SET state = 'ACTIVE' WHERE id = ${id(801)}`;
    assert.deepEqual(await inTransaction.resolveRootMembership(subject, id(3), id(5)), expected);
  });

  // The positive read above is a synthetic fixture observer. The application has no grant.
  await assert.rejects(sql.begin(async tx => {
    await tx`SET LOCAL ROLE b01_untrusted`;
    return createRootScopeBackend(config, tx).resolveRootMembership(subject, id(3), id(5));
  }), { message: 'membership_lookup_unavailable' });
  await withLocalApp(sql, async post => {
    assertScopeFailure(await post(token), 403);
    assertScopeFailure(await post(token, id(4)), 403);
    const anonymous = await post('invalid-synthetic-bearer');
    assert.deepEqual(anonymous, { status: 403, body: { code: 'scope_denied', effect_refs: [] } });
  });
  // With no permission to read the relation a verified subject reaches the
  // retryable path. The same HTTP service still denies an unverified subject.
  const restricted = await sql.reserve();
  try {
    await restricted`SET ROLE b01_untrusted`;
    await withLocalApp(restricted, async post => {
      assertScopeFailure(await post(token), 503);
      assert.deepEqual(await post('invalid-synthetic-bearer'), {
        status: 403, body: { code: 'scope_denied', effect_refs: [] },
      });
    });
  } finally {
    try {
      await restricted`RESET ROLE`;
    } finally {
      restricted.release();
    }
  }
  assert.deepEqual(await effects(), before);
  console.error('Signed subject, current root, wrong scope, revocation, denied role and unchanged effects verified');
} finally {
  await sql.end();
}
