import assert from 'node:assert/strict';
import test from 'node:test';
import { bindSubjectIfRequired } from '../src/subject-assertion.ts';

// UI-F1 review round 1 F3: bindSubjectIfRequired goes on unbound ONLY for api.bind_subject's own not_configured refusal, maps only that
// function's refusal ('subject assertion refused', 42501, reason in DETAIL) to restricted_unauthenticated, and rethrows every other fault
// (a privilege or configuration fault is an outage, never "not signed in").
const BEARER = 'Bearer aaa.bbb.ccc';
const pgError = (code, message, detail) => Object.assign(new Error(message), { code, detail });
// A stub transaction: q.savepoint(fn) runs fn with a tagged-template "query" that resolves or rejects as given.
function tx(outcome) {
  const calls = [];
  const sp = (strings, ...values) => { calls.push({ sql: strings.join('?'), values }); return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome); };
  return { calls, q: { savepoint: fn => fn(sp) } };
}
const unauthenticated = e => e instanceof TypeError && e.message === 'restricted_unauthenticated';

test('no bearer: nothing is bound and the database is not asked', async () => {
  for (const auth of ['', 'Basic x', 'Bearer not-a-jws']) {
    const t = tx([{ subject: 's' }]);
    await bindSubjectIfRequired(t.q, auth, 's');
    assert.equal(t.calls.length, 0);
  }
});

test('the token binds exactly the verified subject, otherwise unauthenticated', async () => {
  const ok = tx([{ subject: 's' }]);
  await bindSubjectIfRequired(ok.q, BEARER, 's');
  assert.deepEqual(ok.calls.map(c => c.values), [['aaa.bbb.ccc']]);
  await assert.rejects(bindSubjectIfRequired(tx([{ subject: 'other' }]).q, BEARER, 's'), unauthenticated);
});

test('compatibility stage: only the not_configured refusal goes on unbound', async () => {
  await bindSubjectIfRequired(tx(pgError('42501', 'subject assertion refused', 'not_configured')).q, BEARER, 's');
});

test('a bind_subject refusal with any other reason is unauthenticated', async () => {
  for (const why of ['bad_signature', 'unknown_key', 'expired', 'refused'])
    await assert.rejects(bindSubjectIfRequired(tx(pgError('42501', 'subject assertion refused', why)).q, BEARER, 's'), unauthenticated);
});

test('any other fault is rethrown unchanged (outage, not "not signed in")', async () => {
  for (const fault of [pgError('42501', 'permission denied for function bind_subject', undefined),
                       pgError('42501', 'permission denied for schema api', undefined),
                       pgError('42501', 'subject is not verified in this transaction', 'not_configured'),
                       pgError('08006', 'connection failure', undefined),
                       pgError('57014', 'canceling statement due to statement timeout', undefined)])
    await assert.rejects(bindSubjectIfRequired(tx(fault).q, BEARER, 's'), e => e === fault);
});

// M1b Owner preview rule: the caller learns whether the subject was bound, so the release probe can hide what needs a bound subject.
test('bindSubjectIfRequired says whether the subject was bound: true only when bind_subject bound exactly that subject', async () => {
  assert.equal(await bindSubjectIfRequired(tx([{ subject: 's' }]).q, BEARER, 's'), true);
  assert.equal(await bindSubjectIfRequired(tx(pgError('42501', 'subject assertion refused', 'not_configured')).q, BEARER, 's'), false);
  for (const auth of ['', 'Basic x', 'Bearer not-a-jws']) assert.equal(await bindSubjectIfRequired(tx([{ subject: 's' }]).q, auth, 's'), false);
});
