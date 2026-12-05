// Runs only inside the disposable PostgreSQL network namespace, with a local GoTrue.
import assert from 'node:assert/strict';
import { chmod, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { createServer as socketServer, connect } from 'node:net';
import { AuthClient, isAuthSessionMissingError } from '@supabase/auth-js';
import { decodeJwt, jwtVerify, createLocalJWKSet } from 'jose';
import postgres from 'postgres';
import { createRootScopeBackend } from '../src/root-scope-backend.ts';
import { createApp } from '../src/server.ts';
import { semanticHash } from '../src/contract.ts';
import { prepareProviderReview } from './provider-review.mjs';
import { prepareProviderAvailability } from './provider-availability.mjs';

import { verifyResolveAuthority } from './resolve-authority-provider.mjs';

const origin = 'http://127.0.0.1:9999';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const sql = postgres({ path: '/var/run/postgresql/.s.PGSQL.5432', database: 'postgres',
  username: 'postgres', ssl: false, max: 1, connect_timeout: 5, onnotice: () => {} });
const localClient = { url: origin, autoRefreshToken: false, persistSession: false, detectSessionInUrl: false };
const reviewDatabase = 'b02_provider_review';
const availabilityDatabase = 'b02_provider_availability';
const availabilitySql = postgres({path:'/var/run/postgresql/.s.PGSQL.5432',database:availabilityDatabase,
  username:'postgres',ssl:false,max:3,connect_timeout:5,onnotice:()=>{}});
const reviewSql = postgres({ path: '/var/run/postgresql/.s.PGSQL.5432', database: reviewDatabase,
  username: 'postgres', ssl: false, max: 1, connect_timeout: 5, onnotice: () => {} });
const client = new AuthClient({ ...localClient, storageKey: 'fixture-interactive' });
const auth = new AuthClient({ ...localClient, storageKey: 'fixture-resource-server' });
const effects = () => sql`SELECT (SELECT count(*) FROM ops.command_receipt) AS receipts,
  (SELECT count(*) FROM ops.occurrence) AS occurrences, (SELECT count(*) FROM int.outbox) AS outbox,
  (SELECT count(*) FROM int.inbox) AS inbox, (SELECT count(*) FROM iam.membership) AS memberships`;
let stage = 'runtime';
try {
  assert.equal(process.version, 'v24.22.3');
  const before = await effects();
  const keys = await (await fetch(origin + '/.well-known/jwks.json')).json();
  const trust = { issuer: origin, audience: 'authenticated', algorithm: 'ES256', publicKeys: keys };
  stage = 'signup';
  // Created for this run by the test driver; both ordinary clients sign in separately.
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const {ordinary:credentials,restricted} = JSON.parse(input);
  assert.ok((await client.signUp(credentials)).error === null);
  stage = 'signin';
  const session = await client.signInWithPassword(credentials);
  assert.ok(session.error === null);
  const token = session.data.session.access_token;
  const subject = session.data.user.id;
  const authorization = 'Bearer ' + token;
  stage = 'provider-active';
  assert.equal((await auth.getUser(token)).data.user?.id, subject);
  const beforeLogout = await jwtVerify(token, createLocalJWKSet(keys),
    { algorithms: ['ES256'], issuer: trust.issuer, audience: trust.audience, requiredClaims: ['session_id', 'exp', 'sub'] });
  assert.equal(beforeLogout.payload.sub, subject);
  stage = 'platform-review-current';
  const observeReview = await prepareProviderReview(reviewSql, reviewDatabase, subject, trust, auth);
  const initialReview = await observeReview(authorization, true);
  stage = 'held-status-fixture';
  const restrictedClient = new AuthClient({...localClient,storageKey:'fixture-restricted-signup'});
  const signup = await restrictedClient.signUp(restricted);
  assert.equal(signup.error,null);
  assert.ok(signup.data.user && signup.data.user.id !== subject);
  const availability=await prepareProviderAvailability(availabilitySql,availabilityDatabase,signup.data.user.id,subject);
  await availability.businessEffects();

  const discard = new Error('rollback local membership');
  try {
    await sql.begin(async tx => {
      const backend = createRootScopeBackend(trust, tx, auth);
      stage = 'mapped-subject';
      assert.equal(await backend.verifySubject(authorization), subject);
      assert.equal(await backend.resolveRootMembership(subject, id(3), id(5)), null);
      const actor = randomUUID(), membership = randomUUID();
      const app = createApp({ trust, sql: tx, auth });
      await new Promise((resolve, reject) => app.once('error', reject).listen(0, '127.0.0.1', resolve));
      async function checkSession(expected, bearer = authorization, http = app, status = 200) {
        const reply = await fetch('http://127.0.0.1:' + http.address().port + '/api/v1/session',
          { headers: { Authorization: bearer, 'X-Role': 'Owner', 'X-Authenticated-User': subject } });
        assert.equal(reply.status, status);
        assert.equal(reply.headers.get('Cache-Control'), 'no-store');
        const body = await reply.json();
        assert.deepEqual(body, status === 200 ? { authenticated: expected, workspace: null, admitted_actions: [] } : { code: 'unavailable' });
      }
      async function sessionInChromium() {
        const browserApp = createApp({ trust, sql: tx, auth, browserAuth: { url: '/auth/v1' } });
        const restrictedApp = createApp({trust,sql:availabilitySql,auth,browserAuth:{url:'/auth/v1'},
          platformAvailability:availability.platformAvailability});
        // Transparent transport between the host browser and the isolated GoTrue
        // TCP listener. The browser's official client owns its own session.
        const providerSocket = socketServer(downstream => {
          const upstream = connect(9999, '127.0.0.1');
          downstream.on('error', () => upstream.destroy());
          upstream.on('error', () => downstream.destroy());
          downstream.pipe(upstream).pipe(downstream);
          downstream.on('close', () => upstream.destroy());
        });
        await new Promise((resolve, reject) => providerSocket.once('error', reject).listen('/session-browser/provider.sock', resolve));
        await new Promise((resolve, reject) => browserApp.once('error', reject).listen('/session-browser/shell.sock', resolve));
        await new Promise((resolve, reject) => restrictedApp.once('error', reject).listen('/session-browser/held.sock', resolve));
        try {
          await chmod('/session-browser/provider.sock', 0o666);
          await chmod('/session-browser/shell.sock', 0o666); // Host directory is private (0700).
          await chmod('/session-browser/held.sock',0o666);
          const deadline = Date.now() + 120000;
          let retired=false;
          while (!(await stat('/session-browser/done').catch(() => null))) {
            if (Date.now() >= deadline) throw new Error('local browser check timed out');
            if (!retired && await stat('/session-browser/retire-scope').catch(()=>null)) {
              await availability.retireScope();
              retired=true;
              await writeFile('/session-browser/scope-retired','');
            }
            await delay(50);
          }
        } finally {
          await new Promise(resolve => restrictedApp.close(resolve));
          await new Promise(resolve => browserApp.close(resolve));
          await new Promise(resolve => providerSocket.close(resolve));
        }
      }
      async function post(bearer) {
        const payload = { action_key: 'ResolveScope', scope_id: id(5) };
        const envelope = { command_id: id(71), tenant_id: id(3), action: 'ResolveScope', contract_version: '0.3-audit-candidate',
          idempotency_key: 's05c-0470', scope_id: id(5), occurred_at: '2026-12-03T00:00:00Z', correlation_id: id(72),
          payload_hash: semanticHash(payload), channel: 'WEB' };
        const result = await fetch('http://127.0.0.1:' + app.address().port + '/api/v1/commands/ResolveScope',
          { method: 'POST', headers: { Authorization: bearer, 'Content-Type': 'application/json' },
            body: JSON.stringify({ envelope, payload }) });
        assert.equal(result.status, 403);
        assert.equal(result.headers.get('Cache-Control'), 'no-store');
        return result.json();
      }
      try {
        stage = 'http-unregistered-session';
        await checkSession(false);
        await tx`INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state)
                 VALUES (${actor},1,now(),now(),${subject},'ACTIVE')`;
        await tx`INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,state)
                 VALUES (${membership},${id(3)},1,now(),now(),${actor},${id(5)},now(),'ACTIVE')`;
        assert.equal((await backend.resolveRootMembership(subject, id(3), id(5)))?.actor_id, actor);
        assert.equal(await backend.resolveRootMembership(subject, id(4), id(5)), null);
        assert.equal(await backend.resolveRootMembership(subject, id(3), id(85)), null);
        await tx`UPDATE iam.membership SET state='REVOKED' WHERE id=${membership}`;
        assert.equal(await backend.resolveRootMembership(subject, id(3), id(5)), null);
        await tx`UPDATE iam.membership SET state='ACTIVE' WHERE id=${membership}`;
        stage = 'http-registered-session';
        await checkSession(true);
        await checkSession(false, 'Bearer invalid-test-input');
        await tx`UPDATE iam.principal SET state='DISABLED' WHERE id=${actor}`;
        await checkSession(false);
        await tx`UPDATE iam.principal SET state='ACTIVE' WHERE id=${actor}`;
        await tx`UPDATE iam.membership SET state='REVOKED' WHERE id=${membership}`;
        // Authentication identifies the registered person independently of membership.
        await checkSession(true);
        await tx`UPDATE iam.membership SET state='ACTIVE' WHERE id=${membership}`;
        const noProvider = createApp({ trust, sql: tx });
        await new Promise(resolve => noProvider.listen(0,'127.0.0.1',resolve));
        try { await checkSession(false, authorization, noProvider); }
        finally { await new Promise(resolve => noProvider.close(resolve)); }
        stage = 'restricted-role';
        await assert.rejects(tx.savepoint(async restricted => {
          await restricted`SET LOCAL ROLE b01_untrusted`;
          await checkSession(false, authorization, app, 503);
          throw discard;
        }), error => error === discard);
        stage = 'resolve-authority';
        await verifyResolveAuthority({tx, backend, app, authorization, subject, actor, membership, tenant:id(3), scope:id(5)});
        stage = 'browser-registered-session';
        await sessionInChromium();
        stage = 'http-unauthorized-action';
        const active = await post(authorization);
        assert.equal(active.envelope.error_code, 'scope_denied');
        assert.deepEqual(active.envelope.effect_refs, []);
        const denied = { code: 'scope_denied', effect_refs: [] };
        assert.deepEqual(await post('Bearer invalid-test-input'), denied);
        stage = 'logout';
        assert.ok((await client.signOut({ scope: 'local' })).error === null);
        assert.ok(decodeJwt(token).exp > Math.floor(Date.now() / 1000));
        stage = 'provider-revoked';
        const revoked = await auth.getUser(token);
        assert.equal(revoked.data.user, null);
        assert.ok(revoked.error);
        assert.ok(isAuthSessionMissingError(revoked.error));
        assert.equal(revoked.error.status, 400);
        stage = 'signed-revoked-session';
        assert.equal(await backend.verifySubject(authorization), null);
        stage = 'http-revoked-session';
        await checkSession(false);
        assert.deepEqual(await post(authorization), denied);
      } finally {
        await new Promise(resolve => app.close(resolve));
      }
      throw discard;
    });
  } catch (error) {
    if (error !== discard) throw error;
  }
  stage = 'unchanged-effects';
  const revokedReview = await observeReview(authorization, false);
  assert.deepEqual(await effects(), before);
  console.log(JSON.stringify({ tested: 'S05C-0470', node: process.version, signup: true, signin: true,
    platform_review: { current: initialReview.qualified, after_logout: revokedReview.qualified,
      business_effects: revokedReview.businessEffects },
    held_browser: {checked:true,business_effects:await availability.businessEffects()},
    browserOwnedProviderSignInSessionReloadAndSignOut: true, registeredSessionAndTrilingualBrowser: true, activeProviderUserMatched: true, missingForeignRevokedMembershipDenied: true, signout: true,
    providerLogoutError: 'AuthSessionMissingError', providerLogoutSdkStatus: 400,
    unexpiredRevokedSessionDeniedByProviderAndApp: true, unchangedEffects: true }));
} catch {
  console.error('S05C-0470 failed at ' + stage);
  process.exitCode = 1;
} finally {
  await Promise.all([sql.end(), reviewSql.end(),availabilitySql.end()]);
}
