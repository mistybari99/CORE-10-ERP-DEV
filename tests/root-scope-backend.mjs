// Run by the isolated PostgreSQL suite after it seeds the membership fixtures.
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import postgres from 'postgres';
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
  assert.deepEqual(await effects(), before);
  console.error('Signed subject, current root, wrong scope, revocation, denied role and unchanged effects verified');
} finally {
  await sql.end();
}
