// Lead integration Q02b, review round 1 (SEC-1 / PDP-1): the workspace console binds the caller the way the rest of the composed runtime does
// since UI-F1 (bindSubjectIfRequired). With no subject trust key pinned (the compatibility stage, and the hosted preview under ruling 8),
// api.bind_subject refuses with DETAIL not_configured: the console goes on unbound and the database's own refusal decides (the UI readers
// raise 55000 HELD), so a signed-in member sees a held screen, never "your sign-in has ended". Only bind_subject's own refusal with any
// other reason is unauthenticated, and any other fault (e.g. a privilege fault) is not reported as "not signed in".
import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const T = '12345678-1234-4012-8123-123456789001', S = '12345678-1234-4012-8123-123456789002';
const AUTH = 'Bearer aaa.bbb.ccc';
const pgError = (code, message, detail) => Object.assign(new Error(message), {code, detail});
const UNBOUND_HELD = pgError('55000', 'HELD: provider-signed subject binding is not configured');

// A stub postgres.Sql: begin(fn) runs fn with a tagged-template transaction; savepoint(fn) runs fn with the same one. bind_subject and
// the status reader answer as the scenario says; every statement is recorded.
function fakeSql(scenario) {
  const calls = [];
  const q = (strings, ...values) => {
    const text = strings.join('?');
    calls.push(text);
    if (text.includes('api.bind_subject')) return scenario.bind instanceof Error ? Promise.reject(scenario.bind) : Promise.resolve(scenario.bind);
    if (text.includes('api.ui_workspace_status')) return scenario.read instanceof Error ? Promise.reject(scenario.read) : Promise.resolve(scenario.read);
    return Promise.reject(new Error('unexpected statement: ' + text));
  };
  q.savepoint = fn => fn(q);
  return {calls, sql: {begin: fn => fn(q)}};
}
const status = async scenario => {
  const f = fakeSql(scenario);
  const route = createWorkspaceConsoleRoute(createWorkspaceConsole(f.sql, async () => 'subject-1'));
  const r = await route({method: 'POST', path: '/api/v1/workspace/status', authorization: AUTH, body: {tenant_id: T, scope_id: S}});
  return {r, calls: f.calls};
};

test('UI-B01 no key pinned: the read goes on unbound and the database refusal (HELD) reaches the screen, not 401', async () => {
  const {r, calls} = await status({bind: pgError('42501', 'subject assertion refused', 'not_configured'), read: UNBOUND_HELD});
  assert.equal(r.status, 409, JSON.stringify(r));
  assert.equal(r.body.code, 'held');
  assert.ok(calls.some(c => c.includes('api.ui_workspace_status')), 'the reader decides');
});

test('UI-B02 a key is pinned and the token binds the verified subject: the read runs bound', async () => {
  const {r, calls} = await status({bind: [{subject: 'subject-1'}], read: [{ok: true}]});
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.ok(calls[0].includes('api.bind_subject'));
});

test('UI-B03 bind_subject refuses for any other reason, or binds another subject: unauthenticated, and nothing is read', async () => {
  for (const why of ['bad_signature', 'unknown_key', 'expired']) {
    const {r, calls} = await status({bind: pgError('42501', 'subject assertion refused', why), read: [{ok: true}]});
    assert.equal(r.status, 401, why);
    assert.ok(!calls.some(c => c.includes('api.ui_workspace_status')), why);
  }
  const other = await status({bind: [{subject: 'someone-else'}], read: [{ok: true}]});
  assert.equal(other.r.status, 401);
});

test('UI-B04 a privilege fault on bind_subject is not reported as "not signed in"', async () => {
  const {r} = await status({bind: pgError('42501', 'permission denied for function bind_subject'), read: [{ok: true}]});
  assert.notEqual(r.status, 401, JSON.stringify(r));
  assert.notEqual(r.status, 200);
});
