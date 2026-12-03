import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK } from 'jose';
import { createApp } from '../src/server.ts';

test('an absolute browser login endpoint must match the trusted provider issuer', async () => {
  const { publicKey } = await generateKeyPair('ES256');
  const trust = { issuer: 'https://source.example.invalid/auth/v1', audience: 'authenticated',
    algorithm: 'ES256', publicKeys: { keys: [await exportJWK(publicKey)] } };
  const auth = { getUser() { throw new Error('configuration test makes no calls'); } };
  const app = url => createApp({trust, sql: {}, auth, browserAuth: {url}});
  for (const invalid of ['https://unrelated.example.invalid/auth/v1', 'https://source.example.invalid/elsewhere',
    'https://source.example.invalid/auth/v1?callback=external', 'http://source.example.invalid/auth/v1']) {
    assert.throws(() => app(invalid), TypeError);
  }
  assert.doesNotThrow(() => app(trust.issuer));
  assert.doesNotThrow(() => app('/auth/v1'));
});

test('the browser SDK transport stops redirects and refuses out-of-provider destinations before sending', async t => {
  const { createProviderFetch } = await import('../web/provider-fetch.js');
  let first = 0, followed = 0;
  const local = createServer((req, res) => {
    if (req.url === '/auth/v1/token') {
      first++;
      res.writeHead(307, {Location:'/auth/v1/final'}).end();
    } else {
      followed++;
      res.end();
    }
  });
  await new Promise(resolve => local.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => local.close(resolve)));
  const base = 'http://127.0.0.1:' + local.address().port;
  const send = createProviderFetch(base + '/auth/v1');
  // Opaque inert input, no password or credential is sent in these trials.
  const input = {method:'POST', body:'ordinary-redirect-fixture', redirect:'follow'};
  await assert.rejects(send(base + '/auth/v1/token',input), TypeError);
  await assert.rejects(send(base + '/unrelated',input), TypeError);
  await assert.rejects(send('https://unrelated.example.invalid/auth/v1/token',input), TypeError);
  assert.equal(first,1);
  assert.equal(followed,0);
});

test('the browser receives the same canonical absolute endpoint verified by the server', async t => {
  const { publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://source.example.invalid/auth/v1';
  const trust = { issuer, audience: 'authenticated', algorithm: 'ES256', publicKeys: { keys: [await exportJWK(publicKey)] } };
  const auth = { getUser() { throw new Error('config test does not contact a provider'); } };
  for (const spelling of ['https:source.example.invalid/auth/v1', 'https:/source.example.invalid/auth/v1', '/auth/v1']) {
    const server = createApp({trust, sql: {}, auth, browserAuth: {url: spelling}});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const html = await (await fetch('http://127.0.0.1:' + server.address().port)).text();
    const publicEndpoint = decodeURIComponent(html.match(/<meta name="core10-auth" content="([^"]+)"/)[1]);
    const shell = 'https://erp.example.invalid/';
    assert.equal(new URL(publicEndpoint, shell).href, spelling === '/auth/v1' ? shell + 'auth/v1' : issuer);
  }
});
