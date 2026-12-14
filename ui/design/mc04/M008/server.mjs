// Disposable UI lane assembly only. Use the real release probe with a bound synthetic session.
import {once} from 'node:events';
import {uiHarness} from '../../../tests/lib-ui.mjs';
import {createWorkspaceConsole} from './snapshot.mjs';
import {createApp} from '../../../../src/server.ts';
import {composeRuntime} from '../../../../src/runtime.ts';
import {createRootScopeBackend} from '../../../../src/root-scope-backend.ts';

const [socketDir, database] = process.argv.slice(2);
const h = await uiHarness('q08ui', ['member'], {socketDir, database});
await h.setup({A: ['member']});
const token = await h.token('member');
const {issuer, audience, algorithm, publicKeys} = h.trust;
const runtime = composeRuntime({
  authIssuer: issuer, authAudience: audience, authAlgorithm: algorithm,
  authPublicKeys: JSON.stringify(publicKeys), browserAuthUrl: '/auth/v1',
}, {
  sql: h.w,
  auth: {getUser: async jwt => ({
    data: {user: jwt === token ? {id: h.S('member'), is_anonymous: false} : null}, error: null,
  })},
  createApp(parts, extras) {
    const backend = createRootScopeBackend(parts.trust, parts.sql, parts.auth, parts.queries);
    return createApp(parts, {
      ...extras,
      workspaceConsole: createWorkspaceConsole(h.w, backend.verifySubject, {visibility: 'RELEASED_ONLY'}),
    });
  },
});
const app = runtime.app.listen(0, '127.0.0.1');
await once(app, 'listening');
// Only the child process pipe receives the synthetic session. Never log its contents.
process.stdout.write(JSON.stringify({origin: 'http://127.0.0.1:' + app.address().port, token, id: h.S('member')}) + '\n');
process.stdin.resume();
await once(process.stdin, 'end');
app.close();
await runtime.close();
await h.admin.end();
