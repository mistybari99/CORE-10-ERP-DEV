// Self-test of verified TLS on the Protected DEV batch path (Q03): deploy/supabase/remote-tls.mjs and apply-simple.mjs --remote.
// Run: node --test deploy/supabase/remote-tls-test.mjs   (also run by deploy/release_tooling_test.py). No database, no credentials and
// no network beyond 127.0.0.1: openssl makes throwaway authorities and server certificates in a temporary folder, and a minimal
// PostgreSQL-protocol endpoint answers the SSLRequest, completes TLS as a server, records whether a startup message ever arrived and
// then refuses it with a FATAL error whose text proves the client verified the server and finished the handshake.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { execFileSync, spawn } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { verifiedTls, SUPABASE_CA } from './remote-tls.mjs';

const APPLY = fileURLToPath(new URL('./apply-simple.mjs', import.meta.url));
const ROOT_FINGERPRINT = '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA';
const ROOT_FILE_SHA256 = '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7';
const VERIFIED = 'rehearsal endpoint: TLS verified';

const dir = mkdtempSync(join(tmpdir(), 'c10-tls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ossl = (...a) => execFileSync('openssl', a, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
const read = name => readFileSync(join(dir, name), 'utf8');
function authority(name) {
  ossl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.pem`,
       '-days', '2', '-subj', `/CN=${name}`, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
}
function server(name, ca, san) {
  ossl('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`);
  writeFileSync(join(dir, `${name}.ext`), `subjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n`);
  ossl('x509', '-req', '-in', `${name}.csr`, '-CA', `${ca}.pem`, '-CAkey', `${ca}.key`, '-CAcreateserial', '-out', `${name}.pem`, '-days', '2', '-extfile', `${name}.ext`);
}
authority('rehearsal-ca'); authority('other-ca');
server('localhost-cert', 'rehearsal-ca', 'DNS:localhost');
server('other-name-cert', 'rehearsal-ca', 'DNS:db.other.invalid');

function errorResponse(message) {
  const body = Buffer.concat([...[['S', 'FATAL'], ['V', 'FATAL'], ['C', '28000'], ['M', message]].map(([k, v]) => Buffer.from(k + v + '\0')), Buffer.from('\0')]);
  const head = Buffer.alloc(5); head.write('E'); head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
// answer: 'S' (TLS offered) or 'N' (no TLS, to prove the client never falls back to plaintext)
async function endpoint(cert, answer = 'S') {
  const seen = { sslRequests: 0, direct: 0, secure: 0, startups: 0, plaintext: 0 };
  const serve = sock => {
    const t = new tls.TLSSocket(sock, { isServer: true, key: read(`${cert}.key`), cert: read(`${cert}.pem`), ALPNProtocols: ['postgresql'] });
    t.on('error', () => {});
    t.once('secure', () => { seen.secure++; t.once('data', () => { seen.startups++; t.end(errorResponse(VERIFIED)); }); });
  };
  const srv = net.createServer(sock => {
    sock.on('error', () => {});
    sock.once('data', d => {
      if (d[0] === 0x16) { seen.direct++; sock.pause(); sock.unshift(d); return serve(sock); }   // a TLS ClientHello first (direct negotiation)
      if (d.length !== 8 || d.readInt32BE(4) !== 80877103) { seen.plaintext++; return sock.destroy(); }
      seen.sslRequests++;
      sock.write(answer);
      if (answer !== 'S') { sock.once('data', () => { seen.plaintext++; sock.destroy(); }); return; }
      serve(sock);
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { port: srv.address().port, seen, close: () => new Promise(r => srv.close(r)) };
}
async function attempt(port, ssl) {
  const sql = postgres({ host: 'localhost', port, user: 'probe', database: 'probe', password: 'not-a-secret', max: 1, connect_timeout: 5,
                         onnotice: () => {}, ssl, require_auth: 'scram-sha-256', prepare: false });
  try { await sql.unsafe('SELECT 1').simple(); return null; }
  catch (e) { return e; }
  finally { await sql.end({ timeout: 1 }); }
}

test('the pinned authority is exactly the Supabase Root 2021 CA', () => {
  const pem = readFileSync(SUPABASE_CA, 'utf8');
  assert.equal(createHash('sha256').update(pem).digest('hex'), ROOT_FILE_SHA256);
  assert.equal(pem.match(/-----BEGIN CERTIFICATE-----/g).length, 1);
  const x = new X509Certificate(pem);
  assert.equal(x.fingerprint256, ROOT_FINGERPRINT);
  assert.equal(x.subject, x.issuer);
  assert.match(x.subject, /^CN=Supabase Root 2021 CA$/m);
  assert.equal(x.ca, true);
  assert.equal(x.validTo, 'Apr 26 10:56:53 2031 GMT');
});

test('verifiedTls: one authority, rejectUnauthorized, the host name checked; nothing else accepted', () => {
  const ca = read('rehearsal-ca.pem');
  const o = verifiedTls(ca, 'aws-0-ap-southeast-1.pooler.supabase.com');
  assert.deepEqual(Object.keys(o).sort(), ['ca', 'checkServerIdentity', 'minVersion', 'rejectUnauthorized', 'servername']);
  assert.equal(o.ca, ca); assert.equal(o.rejectUnauthorized, true); assert.equal(o.servername, 'aws-0-ap-southeast-1.pooler.supabase.com');
  assert.equal(o.checkServerIdentity, tls.checkServerIdentity); assert.equal(o.minVersion, 'TLSv1.2'); assert.ok(Object.isFrozen(o));
  for (const host of ['127.0.0.1', '::1', '', 'Upper.example', 'a..b', 'host name', undefined, 'x.example/'])
    assert.throws(() => verifiedTls(ca, host), /DNS host name/, String(host));
  for (const bad of ['', 'require', ca.replace('CERTIFICATE', 'PRIVATE KEY'), undefined, Buffer.from(ca)])
    assert.throws(() => verifiedTls(bad, 'localhost'), /PEM certificate authority/);
});

test('the right authority and host name: the handshake completes and only then is the startup sent', async () => {
  const ep = await endpoint('localhost-cert');
  try {
    const e = await attempt(ep.port, verifiedTls(read('rehearsal-ca.pem'), 'localhost'));
    assert.equal(e?.message, VERIFIED);
    assert.deepEqual(ep.seen, { sslRequests: 1, direct: 0, secure: 1, startups: 1, plaintext: 0 });
  } finally { await ep.close(); }
});

for (const [name, cert, ca, code] of [
  ['another authority', 'localhost-cert', 'other-ca', /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN)$/],
  ['the pinned Supabase authority (a server it did not issue)', 'localhost-cert', null, /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN)$/],
  ['the right authority but another host name', 'other-name-cert', 'rehearsal-ca', /^ERR_TLS_CERT_ALTNAME_INVALID$/],
]) test(`refused before any startup: ${name}`, async () => {
  const ep = await endpoint(cert);
  try {
    const e = await attempt(ep.port, verifiedTls(ca ? read(`${ca}.pem`) : readFileSync(SUPABASE_CA, 'utf8'), 'localhost'));
    assert.match(String(e?.code), code, String(e?.message));
    assert.equal(ep.seen.startups, 0); assert.equal(ep.seen.secure, 0); assert.equal(ep.seen.plaintext, 0);
  } finally { await ep.close(); }
});

test('a server without TLS is refused; the client never falls back to plaintext', async () => {
  const ep = await endpoint('localhost-cert', 'N');
  try {
    const e = await attempt(ep.port, verifiedTls(read('rehearsal-ca.pem'), 'localhost'));
    assert.equal(e?.code, 'SSL_NOT_SUPPORTED');
    assert.deepEqual(ep.seen, { sslRequests: 1, direct: 0, secure: 0, startups: 0, plaintext: 0 });
  } finally { await ep.close(); }
});

// The environment asks for no verification (PGSSLMODE=disable, NODE_TLS_REJECT_UNAUTHORIZED=0, PGCHANNELBINDING=disable, and with direct
// negotiation PGSSLNEGOTIATION=direct, all read by postgres.js 4.2.0 or Node); the client is given another authority and must refuse.
// PGSSLROOTCERT names the real issuer only against a future library that reads it: 4.2.0 reads sslrootcert from a connection URL
// alone, and the batch path never uses a URL (review round 2, r2-n1).
// review tls-4/F4: also with direct TLS negotiation (PGSSLNEGOTIATION is read from the environment); process.env is restored key by key.
for (const negotiation of ['postgres', 'direct']) test(`the environment cannot weaken it (${negotiation} negotiation)`, async () => {
  const ep = await endpoint('localhost-cert');
  const keys = ['PGSSLMODE', 'PGSSLROOTCERT', 'PGSSLNEGOTIATION', 'PGCHANNELBINDING', 'NODE_TLS_REJECT_UNAUTHORIZED'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    Object.assign(process.env, { PGSSLMODE: 'disable', PGSSLROOTCERT: join(dir, 'rehearsal-ca.pem'), PGCHANNELBINDING: 'disable',
                                 NODE_TLS_REJECT_UNAUTHORIZED: '0', ...(negotiation === 'direct' ? { PGSSLNEGOTIATION: 'direct' } : {}) });
    const e = await attempt(ep.port, verifiedTls(read('other-ca.pem'), 'localhost'));
    assert.match(String(e?.code), /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN)$/, String(e?.message));
    assert.deepEqual(ep.seen, { sslRequests: negotiation === 'direct' ? 0 : 1, direct: negotiation === 'direct' ? 1 : 0, secure: 0, startups: 0, plaintext: 0 });
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    await ep.close();
  }
});

function cli(env) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [APPLY, '--remote', join(dir, 'unit.sql')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('close', code => resolve({ code, out, err }));
  });
}

test('apply-simple --remote against a server the Supabase authority did not issue: NOT CONNECTED, nothing sent', async () => {
  writeFileSync(join(dir, 'unit.sql'), 'SELECT 1;\n');
  const ep = await endpoint('localhost-cert');
  try {
    // the hostile environment again: the command line path takes its authority only from the pinned file
    const r = await cli({ PATH: process.env.PATH, PGHOST: 'localhost', PGPORT: String(ep.port), PGUSER: 'probe', PGDATABASE: 'probe',
                          PGPASSWORD: 'not-a-secret', PGSSLMODE: 'disable', PGSSLROOTCERT: join(dir, 'rehearsal-ca.pem'), NODE_TLS_REJECT_UNAUTHORIZED: '0',
                          NODE_EXTRA_CA_CERTS: join(dir, 'rehearsal-ca.pem') });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /apply-simple: NOT CONNECTED - /);
    assert.doesNotMatch(r.out + r.err, /COMMITTED|OUTCOME UNKNOWN/);
    assert.deepEqual(ep.seen, { sslRequests: 1, direct: 0, secure: 0, startups: 0, plaintext: 0 });
  } finally { await ep.close(); }
});

test('apply-simple --remote refuses an address instead of a host name, before connecting', async () => {
  const ep = await endpoint('localhost-cert');
  try {
    const r = await cli({ PATH: process.env.PATH, PGHOST: '127.0.0.1', PGPORT: String(ep.port), PGUSER: 'probe', PGDATABASE: 'probe', PGPASSWORD: 'x' });
    assert.equal(r.code, 1); assert.match(r.err, /verified TLS needs a DNS host name/);
    assert.deepEqual(ep.seen, { sslRequests: 0, direct: 0, secure: 0, startups: 0, plaintext: 0 });
  } finally { await ep.close(); }
});
