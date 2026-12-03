import assert from 'node:assert/strict';
import { before, test } from 'node:test';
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
