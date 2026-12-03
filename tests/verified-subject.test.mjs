import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { AuthSessionMissingError } from '@supabase/auth-js';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createSubjectVerifier } from '../src/verified-subject.ts';

// S05C-0002 (3853bf72006632252c451633f594923ba5a9f5e1c14fdd526ef12fcfd23ce263):
// identity comes from the verified subject; membership and grants are separate reads.
const issuer = 'urn:core10:test:erp-identity';
const audience = 'urn:core10:test:erp-api';
const subject = 'synthetic-principal-01';
let signingKey, otherKey, secondAlgorithmKey, trust, verify;

before(async () => {
  const primary = await generateKeyPair('ES256');
  const alternate = await generateKeyPair('ES384');
  signingKey = primary.privateKey;
  otherKey = (await generateKeyPair('ES256')).privateKey;
  secondAlgorithmKey = alternate.privateKey;
  trust = {
    issuer, audience, algorithm: 'ES256',
    publicKeys: { keys: [
      { ...await exportJWK(primary.publicKey), kid: 'primary' },
      { ...await exportJWK(alternate.publicKey), kid: 'alternate' },
    ] },
  };
  verify = createSubjectVerifier(trust);
});

function sign(overrides = {}, key = signingKey, header = { alg: 'ES256', kid: 'primary' }) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: issuer, aud: audience, sub: subject, exp: now + 300, ...overrides };
  return new SignJWT(claims).setProtectedHeader(header).sign(key);
}

test('S05C-0002 returns only the signed subject and respects ordinary bearer syntax', async () => {
  const token = await sign({ role: 'Owner', workspace: 'synthetic', aud: [audience, 'other-service'] });
  assert.equal(await verify('bEaReR  ' + token), subject);
  const noRoles = await sign({ sub: 'opaque:দোকান-02' });
  assert.equal(await verify('Bearer ' + noRoles), 'opaque:দোকান-02');
  const longestSubject = '🙂'.repeat(4000);
  assert.equal(await verify('Bearer ' + await sign({ sub: longestSubject })), longestSubject);
});

test('S05C-0002 refuses missing credentials, malformed credentials and a different signer', async () => {
  for (const header of [undefined, '', 'Bearer', 'Basic fixture', 'Bearer malformed']) {
    assert.equal(await verify(header), null);
  }
  const other = await sign({}, otherKey);
  assert.equal(await verify('Bearer ' + other), null);
});

test('S05C-0002 enforces the configured issuer, audience, algorithm and subject', async () => {
  for (const claims of [
    { iss: 'urn:core10:test:preview-edge' }, { iss: undefined },
    { aud: 'urn:core10:test:other-app' }, { aud: undefined }, { aud: [] },
    { sub: undefined }, { sub: '  ' }, { sub: 12 },
    { sub: 'x'.repeat(4001) }, { sub: 'a\u0000b' }, { sub: '\uD800' },
  ]) {
    assert.equal(await verify('Bearer ' + await sign(claims)), null);
  }
  const nonSelected = await sign({}, secondAlgorithmKey, { alg: 'ES384', kid: 'alternate' });
  assert.equal(await verify('Bearer ' + nonSelected), null);
});

test('S05C-0002 requires expiration and checks the server clock on each use', async () => {
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [{ exp: undefined }, { exp: now }, { exp: now - 60 }, { nbf: now + 120 }]) {
    assert.equal(await verify('Bearer ' + await sign(claims)), null);
  }
  assert.equal(await verify('Bearer ' + await sign({ nbf: now - 1 })), subject);
});

test('incomplete trust configuration cannot produce a verifier', () => {
  for (const field of ['issuer', 'audience', 'algorithm']) {
    assert.throws(() => createSubjectVerifier({ ...trust, [field]: '' }));
  }
  assert.throws(() => createSubjectVerifier({ ...trust, publicKeys: { keys: [] } }));
});

test('the local trust configuration accepts only public key material', () => {
  const publicKey = trust.publicKeys.keys[0];
  for (const field of ['k', 'd', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'priv']) {
    const publicKeys = { keys: [{ ...publicKey, [field]: 'synthetic-placeholder' }] };
    assert.throws(() => createSubjectVerifier({ ...trust, publicKeys }));
  }
});

test('S05C-0470 checks the current provider session on each use of a signed user token', async () => {
  const userId = '00000000-0000-4000-8000-000000000470';
  const sessionId = '00000000-0000-4000-8000-000000000471';
  const token = await sign({ sub: userId, session_id: sessionId });
  const bearer = 'Bearer ' + token;
  let result = { data: { user: { id: userId, is_anonymous: false } }, error: null };
  let reads = 0;
  const current = createSubjectVerifier(trust, { getUser: async jwt => {
    assert.ok(jwt === token, 'pass the exact validated token to the configured issuer');
    reads++;
    return result;
  } });
  assert.equal(await current(bearer), userId);
  for (const user of [{ id: sessionId, is_anonymous: false }, { id: userId, is_anonymous: true }, null]) {
    result = { data: { user }, error: null };
    assert.equal(await current(bearer), null);
  }
  result = { data: { user: null }, error: { status: 403, code: 'session_not_found' } };
  assert.equal(await current(bearer), null);
  // The official SDK maps the provider's session_not_found into this class.
  result = { data: { user: null }, error: new AuthSessionMissingError() };
  assert.equal(await current(bearer), null);
  for (const status of [400, 429, 503]) {
    result = { data: { user: null }, error: { status } };
    await assert.rejects(current(bearer), /identity_provider_unavailable/);
  }
  assert.equal(reads, 9);
  for (const session_id of [undefined, '', '00000000-0000-0000-0000-000000000000']) {
    assert.equal(await current('Bearer ' + await sign({ sub: userId, session_id })), null);
  }
  assert.equal(await current('Bearer ' + await sign({ sub: userId, session_id: sessionId }, otherKey)), null);
  assert.equal(reads, 9);
});

test('a stalled provider check ends with no effects and a later request succeeds', { timeout: 8700 }, async () => {
  const { createApp } = await import('../src/server.ts');
  const userId = '00000000-0000-4000-8000-000000000470';
  const token = await sign({ sub: userId, session_id: '00000000-0000-4000-8000-000000000471' });
  let checks = 0;
  let lookups = 0;
  let firstSignal;
  const app = createApp({
    verifySubject: createSubjectVerifier(trust, {
      getUser: async (_jwt, signal) => {
        if (++checks === 1) {
          firstSignal = signal;
          return new Promise(() => {});
        }
        return { data: { user: { id: userId, is_anonymous: false } }, error: null };
      },
    }),
    async resolveRootMembership() { lookups++; return null; },
  });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  try {
    const post = () => fetch('http://127.0.0.1:' + app.address().port + '/api/v1/commands/ResolveScope', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(7500),
    });
    const held = await post();
    assert.equal(held.status, 503);
    assert.equal(firstSignal.aborted, true);
    assert.equal(held.headers.get('Cache-Control'), 'no-store');
    const { envelope } = await held.json();
    assert.equal(envelope.status, 'RETRYABLE_FAILURE');
    assert.deepEqual(envelope.effect_refs, []);
    const resumed = await post();
    assert.equal(resumed.status, 400);
    assert.deepEqual(await resumed.json(), { code: 'invalid_envelope', effect_refs: [] });
    assert.equal(checks, 2);
    assert.equal(lookups, 0);
  } finally {
    app.closeAllConnections();
    await new Promise(resolve => app.close(resolve));
  }
});
