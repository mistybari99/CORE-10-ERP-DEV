// Lead integration Q02b, review round 1 (SEC-1 / PDP-1) and round 2 (SEC-R2-1): the workspace console binds the caller the way the rest of
// the composed runtime does since UI-F1 (bindSubjectIfRequired). With no subject trust key pinned (the compatibility stage, and the hosted
// preview under ruling 8), api.bind_subject refuses with DETAIL not_configured and the console goes on UNBOUND with the subject the app's own
// verify() returned. What happens next is each api function's own guard, not a refusal of the unbound subject as such:
//   - the UI readers that call api._require_bound_subject (048) raise 55000 HELD, so a signed-in member sees a held screen (UI-B01);
//   - every function that relies on api._require_verified_subject (040) alone - the support read api.support_grants and the writers
//     request_action / review_action / transition_request (052), compose_profile (043), the 050 hierarchy writers, preview_activation (053),
//     grant_support / revoke_support (042) and request_effect_approval (041, through api._prove) - runs unbound: that guard is a no-op until
//     a key is pinned, and authority is still re-proved by the function itself (UI-B05 pins this).
// Only bind_subject's own refusal with any other reason is unauthenticated, and any other fault (e.g. a privilege fault) is not reported as
// "not signed in".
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
    if (text.includes('api.support_grants')) return Promise.resolve(scenario.support);
    if (text.includes('api.ui_require_demo_environment')) return Promise.resolve([{}]);
    if (text.includes('api.revoke_support')) return Promise.resolve(scenario.revoke);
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

test('UI-B05 no key pinned: the support read and a writer that rely on _require_verified_subject alone run unbound (compatibility stage)', async () => {
  const f = fakeSql({bind: pgError('42501', 'subject assertion refused', 'not_configured'),
    support: [{support_grant_id: 'g-1'}], revoke: [{receipt_id: 'r-1', replayed: false}]});
  const route = createWorkspaceConsoleRoute(createWorkspaceConsole(f.sql, async () => 'subject-1'));
  const read = await route({method: 'POST', path: '/api/v1/workspace/support', authorization: AUTH, body: {tenant_id: T, scope_id: S}});
  assert.equal(read.status, 200, JSON.stringify(read));
  const write = await route({method: 'POST', path: '/api/v1/workspace/revoke_support', authorization: AUTH,
    body: {tenant_id: T, scope_id: S, input: {support_grant_id: '12345678-1234-4012-8123-123456789003', reason: 'demo end'}, idempotency_key: 'revoke-support-0001'}});
  assert.equal(write.status, 200, JSON.stringify(write));
  assert.equal(write.body.status, 'COMMITTED');
  // the function itself decides: it is called, on the same transaction, after the refused bind; nothing else binds the subject
  assert.deepEqual(f.calls.filter(c => c.includes('api.bind_subject')).length, 2);
  assert.ok(f.calls.some(c => c.includes('api.support_grants')) && f.calls.some(c => c.includes('api.revoke_support')));
});

// M1b Owner preview rule: the adapter's release probe. OP_FUNCTIONS names, for every op the adapter serves, the api.* functions that op calls;
// released() lists an op only when every one of them exists in THIS database and is executable by the application role, and, for a command
// or a gated read, only when this database passes the DEMO gate. It decides nothing else.
import {OP_FUNCTIONS} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS} from '../src/workspace-console-route.ts';
test('UI-B06 every SUPPORTED console op names the api functions it calls; no HELD op does; the names are exactly what each op calls', async () => {
  for (const [op, spec] of Object.entries(CONSOLE_OPS)) {
    if (spec.outcome === 'SUPPORTED') assert.ok(Array.isArray(OP_FUNCTIONS[op]) && OP_FUNCTIONS[op].length > 0, op);
    else assert.equal(OP_FUNCTIONS[op], undefined, op);
  }
  for (const op of Object.keys(OP_FUNCTIONS)) assert.equal(CONSOLE_OPS[op]?.outcome, 'SUPPORTED', op);
  // review round 1 F3: run every op against a recording database and compare the api functions it actually reaches with its named list.
  // An approval request names the writer that would use the approval (not called by the request itself): only those extras are allowed.
  const extras = {request_budget_approval: ['api.publish_budget'], request_reserve_approval: ['api.reserve_headroom'], request_credit_approval: ['api.publish_credit_policy'],
    request_opening_approval: ['api.approve_opening'], request_purchase_approval: ['api.authorize_purchase'], request_receipt_approval: ['api.record_receipt_evidence'],
    request_waste_approval: ['api.record_disposition'], request_count_approval: ['api.approve_count_adjustment'],
    request_supplier_payment_approval: ['api.record_manual_bank_tender'], request_advance_use_approval: ['api.allocate_open_item'],
    request_direct_purchase_approval: ['api.record_direct_purchase'], request_operating_expense_approval: ['api.record_operating_expense'],
    request_sale_return_approval: ['api.cancel_order'],
    request_part_return_approval: ['api.accept_return'], request_advance_refund_approval: ['api.record_verified_refund'],
  request_expense_move_approval:['api.reclassify_operating_expense'],
  request_cash_difference_approval:['api.manage_cash_shift'],
    request_expense_reversal_approval: ['api.reverse_operating_expense'], request_transfer_settlement_approval: ['api.settle_transfer'],
    request_supplier_return_approval: ['api.return_supplier_goods'], request_supplier_credit_approval: ['api.recognize_supplier_credit_note'], request_supplier_credit_back_approval: ['api.reverse_supplier_credit_note'], request_payment_back_approval: ['api.reverse_supplier_payment'], request_supplier_cash_approval: ['api.pay_supplier_in_cash'], request_transform_approval: ['api.transform_lot'], request_payment_off_bill_approval: ['api.reverse_tender_allocation'], request_yield_approval: ['api.record_yield'], request_yield_reversal_approval: ['api.reverse_yield']};
  for (const op of Object.keys(OP_FUNCTIONS)) {
    const seen = [];
    const row = {subject: 'subject-1', f: true, amount: '1', currency: 'XTS', effect_digest: 'd', request: {}, request_id: 'r', result: {}};
    const note = (text, values) => { seen.push(text + ' ' + JSON.stringify(values ?? [])); return Promise.resolve([row]); };
    const q = (strings, ...values) => note(strings.join('?'), values);
    q.unsafe = (text, values) => note(text, values);
    q.json = v => v;
    q.savepoint = fn => fn(q);
    const deps = createWorkspaceConsole({begin: fn => fn(q)}, async () => 'subject-1');
    const run = CONSOLE_OPS[op].kind === 'read' ? deps.read(op, AUTH, T, S, {}) : deps.command(op, AUTH, T, S, {}, 'k');
    await run.catch(() => {});
    const called = new Set(seen.flatMap(x => [...x.matchAll(/api\.([a-z_][a-z0-9_]*)\(/g)].map(m => 'api.' + m[1]))
      .filter(f => !['api.bind_subject', 'api.ui_require_demo_environment'].includes(f)));
    const named = new Set(OP_FUNCTIONS[op]);
    assert.deepEqual([...called].filter(f => !named.has(f)).sort(), [], op + ': every function it calls is named');
    assert.deepEqual([...named].filter(f => !called.has(f)).sort(), (extras[op] ?? []).sort(), op + ': every named function is called');
  }
});
function probeSql({functions, demo, bind = [{subject: 'subject-1'}], needsBinding = [], answers = {}}) {
  const calls = [];
  const q = (strings, ...values) => {
    const text = strings.join('?'); calls.push(text);
    if (text.includes('api.bind_subject')) return bind instanceof Error ? Promise.reject(bind) : Promise.resolve(bind);
    if (text.includes('pg_catalog.pg_proc')) return Promise.resolve(functions.map(f => ({f, bound: needsBinding.includes(f)})));
    if (text.includes('api.ui_require_demo_environment')) return demo ? Promise.resolve([{}]) : Promise.reject(pgError('55000', 'HELD: ENVIRONMENT_NOT_DEMO: not DEMO'));
    // M1b P1 rework: a read the catalog probe runs answers its rows, or the refusal or fault the test names for its function
    const f = /api\.([a-z_][a-z0-9_]*)\(/.exec(text)?.[1];
    if (f && functions.includes(f)) {
      calls.push(['values', f, ...values]);
      // as 067 does: ui_my_authority refuses a key list outside 1..64 keys as invalid input (23514), never as "not authorized"
      if (f === 'ui_my_authority' && !(Array.isArray(values[3]) && values[3].length >= 1 && values[3].length <= 64)) return Promise.reject(pgError('23514', 'ui_read_invalid'));
      return answers[f] instanceof Error ? Promise.reject(answers[f]) : Promise.resolve([]);
    }
    return Promise.reject(new Error('unexpected statement: ' + text));
  };
  q.savepoint = fn => fn(q);
  return {calls, sql: {begin: fn => fn(q)}};
}
test('UI-B07 released(): only ops whose every function is deployed; commands and the gated read only when the DEMO gate passes', async () => {
  const reads = ['ui_workspace_status', 'ui_staff_authority', 'ui_parties', 'resolve_effective_configuration'];
  const writers = ['grant_authority', 'register_party', 'ui_b04_effect_basis', 'request_effect_approval'];
  const all = [...reads, ...writers, 'ui_require_demo_environment'];
  const off = probeSql({functions: all, demo: false});
  const a = createWorkspaceConsole(off.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'});
  assert.equal(a.visibility, 'RELEASED_ONLY');
  assert.deepEqual([...await a.released(AUTH)].sort(), ['parties', 'staff', 'status']);
  const on = probeSql({functions: all, demo: true});
  const b = createWorkspaceConsole(on.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'});
  assert.deepEqual([...await b.released(AUTH)].sort(), ['delegate_authority', 'grant_authority', 'grant_authority_below_root', 'parties', 'register_party', 'resolve_effective_configuration', 'staff', 'status'],
    'a B04 approval request is not listed without its writer (publish_budget), even with the basis and request writers deployed');
  const noGate = probeSql({functions: [...reads, ...writers], demo: true});
  const c = createWorkspaceConsole(noGate.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'});
  assert.deepEqual([...await c.released(AUTH)].sort(), ['parties', 'staff', 'status'], 'no gate function: no command');
  assert.ok(!noGate.calls.some(x => x.includes('api.ui_require_demo_environment')));
  const unauth = createWorkspaceConsole(on.sql, async () => null, {visibility: 'RELEASED_ONLY'});
  await assert.rejects(unauth.released(AUTH), e => e instanceof TypeError && e.message === 'restricted_unauthenticated');
  // review round 1 F2: the subject binds normally; only the DEMO gate faults (not HELD): the probe fails, and the gate was really asked
  const gateFault = probeSql({functions: all, demo: true});
  const gateCalls = [];
  const fq = (strings, ...v) => { const text = strings.join('?'); gateCalls.push(text);
    if (text.includes('api.bind_subject')) return Promise.resolve([{subject: 'subject-1'}]);
    if (text.includes('pg_catalog.pg_proc')) return Promise.resolve(all.map(f => ({f, bound: false})));
    if (text.includes('api.ui_require_demo_environment')) return Promise.reject(pgError('42501', 'permission denied for function ui_require_demo_environment'));
    return Promise.reject(new Error('unexpected statement: ' + text)); };
  fq.savepoint = fn => fn(fq);
  gateFault.sql.begin = fn => fn(fq);
  await assert.rejects(createWorkspaceConsole(gateFault.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'}).released(AUTH), e => e.code === '42501',
    'a gate fault other than HELD is not read as "not DEMO" or as "DEMO": it fails');
  assert.ok(gateCalls.some(x => x.includes('api.bind_subject')) && gateCalls.some(x => x.includes('api.ui_require_demo_environment')), 'bound, then the gate was asked');
  const local = createWorkspaceConsole(on.sql, async () => 'subject-1');
  assert.equal(local.visibility, undefined, 'local composition keeps every op');
});
// M1b P1 rework (Owner, 2026-12-14 02:00 Asia/Dhaka): "Show a read if it actually answers for the signed-in user on this deployment." For the
// catalog (a place is given) every released read is run once for this caller at that place, inside a savepoint that is always rolled back;
// a read the database refuses with 42501 (not authorized) or 55000 (HELD) is not listed; any other error is a fault: the probe fails.
test('UI-B09 released() for the catalog: a read is listed only when it answers for this caller at this place; a refusal hides it; a fault fails', async () => {
  const functions = ['ui_workspace_status', 'ui_my_authority', 'ui_staff_authority', 'support_grants', 'ui_parties', 'grant_authority', 'ui_require_demo_environment'];
  const answers = {support_grants: pgError('42501', 'not authorized'), ui_parties: pgError('55000', 'HELD: SOMETHING_HELD: not here')};
  const f = probeSql({functions, demo: false, answers});
  const a = createWorkspaceConsole(f.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'});
  assert.deepEqual([...await a.released(AUTH)].sort(), ['my_authority', 'parties', 'staff', 'status', 'support'], 'without a place: deployment only');
  assert.equal(f.calls.filter(c => Array.isArray(c)).length, 0, 'without a place no read is run');
  assert.deepEqual([...await a.released(AUTH, {tenantId: T, scopeId: S})].sort(), ['my_authority', 'staff', 'status'], 'refused reads are not listed');
  const ran = f.calls.filter(c => Array.isArray(c));
  assert.deepEqual(ran.map(c => c[1]).sort(), ['support_grants', 'ui_my_authority', 'ui_parties', 'ui_staff_authority', 'ui_workspace_status']);
  for (const c of ran) assert.deepEqual(c.slice(2, 5), ['subject-1', T, S], c[1] + ': run for this caller at this place');
  const fault = probeSql({functions, demo: false, answers: {ui_parties: new Error('connection reset')}});
  await assert.rejects(createWorkspaceConsole(fault.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'}).released(AUTH, {tenantId: T, scopeId: S}),
    /connection reset/, 'a fault is an outage, never "not listed"');
  // review of the rework F1/F3: only the database's authority refusal (42501) and HELD (55000) hide a read. Invalid input (23514), a data
  // error (22xxx), an aborted transaction (25P02), a lock timeout (55P03) or a Node socket code is a fault: the probe fails (outage).
  for (const e of [pgError('23514', 'ui_read_invalid'), pgError('22P02', 'bad text'), pgError('25P02', 'aborted'), pgError('55P03', 'lock'),
    Object.assign(new Error('write EPIPE'), {code: 'EPIPE'})]) {
    const bad = probeSql({functions, demo: false, answers: {ui_parties: e}});
    await assert.rejects(createWorkspaceConsole(bad.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'}).released(AUTH, {tenantId: T, scopeId: S}),
      x => x === e, e.code + ' is a fault, not "not listed"');
  }
  // one read function serving several ops (items, units and barcodes all read ui_item_master) is run once per probe
  const shared = probeSql({functions: ['ui_item_master', 'ui_workspace_status']});
  assert.deepEqual([...await createWorkspaceConsole(shared.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'}).released(AUTH, {tenantId: T, scopeId: S})].sort(),
    ['barcodes', 'items', 'status', 'units']);
  assert.equal(shared.calls.filter(c => Array.isArray(c) && c[1] === 'ui_item_master').length, 1);
  // every probe read is rolled back: it runs inside a savepoint whose callback never returns normally
  let normal = 0;
  const rb = probeSql({functions, demo: false});
  const inner = rb.sql.begin;
  rb.sql.begin = fn => inner(q => { const sp = q.savepoint;
    q.savepoint = async g => { const before = rb.calls.length; const r = await sp(g); if (rb.calls.slice(before).some(c => Array.isArray(c))) normal++; return r; }; return fn(q); });
  await createWorkspaceConsole(rb.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'}).released(AUTH, {tenantId: T, scopeId: S});
  assert.equal(normal, 0, 'no savepoint that ran a probe read is released (committed)');
  assert.ok(rb.calls.filter(c => Array.isArray(c)).length >= 5, 'the reads did run');
});
test('UI-B08 released(): where this database cannot bind the subject (no trust key pinned), an op whose function needs a bound subject is not listed', async () => {
  const functions = ['ui_workspace_status', 'ui_staff_authority', 'support_grants', 'grant_authority', 'ui_require_demo_environment'];
  const needsBinding = ['ui_workspace_status', 'ui_staff_authority'];
  const unbound = probeSql({functions, demo: true, needsBinding, bind: pgError('42501', 'subject assertion refused', 'not_configured')});
  const a = createWorkspaceConsole(unbound.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'});
  assert.deepEqual([...await a.released(AUTH)].sort(), ['delegate_authority', 'grant_authority', 'grant_authority_below_root', 'support']);
  const bound = probeSql({functions, demo: true, needsBinding});
  const b = createWorkspaceConsole(bound.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'});
  assert.deepEqual([...await b.released(AUTH)].sort(), ['delegate_authority', 'grant_authority', 'grant_authority_below_root', 'staff', 'status', 'support']);
  for (const why of ['bad_signature', 'expired']) {
    const refused = probeSql({functions, demo: true, needsBinding, bind: pgError('42501', 'subject assertion refused', why)});
    await assert.rejects(createWorkspaceConsole(refused.sql, async () => 'subject-1', {visibility: 'RELEASED_ONLY'}).released(AUTH),
      e => e instanceof TypeError && e.message === 'restricted_unauthenticated', why);
  }
});
// Owner 2026-12-16 ("তাহলে আসল সফটওয়্যার এ দেখার স্ক্রিন এর ব্যবস্থা করো"): built() lists every op whose every api.* function is deployed and
// executable here, whether or not this database passes the DEMO gate or can bind the subject. It runs no read, no DEMO gate and no binding:
// one catalog query, so the listing itself cannot be held up by a read; each call is still refused by the database exactly as before.
test('UI-B10 built(): every op whose functions are deployed, commands and bound reads included; nothing is run for the caller', async () => {
  const functions = ['ui_workspace_status', 'ui_staff_authority', 'support_grants', 'ui_parties', 'grant_authority', 'register_party', 'ui_require_demo_environment'];
  const f = probeSql({functions, demo: false, needsBinding: ['ui_workspace_status', 'ui_staff_authority'], bind: pgError('42501', 'subject assertion refused', 'not_configured')});
  const a = createWorkspaceConsole(f.sql, async () => 'subject-1', {visibility: 'BUILT'});
  assert.equal(a.visibility, 'BUILT');
  assert.equal(a.released, undefined, 'no per-caller probe is offered');
  assert.deepEqual([...await a.built(AUTH)].sort(), ['delegate_authority', 'grant_authority', 'grant_authority_below_root', 'parties', 'register_party', 'staff', 'status', 'support']);
  assert.deepEqual(f.calls.filter(c => !(typeof c === 'string' && c.includes('pg_catalog.pg_proc'))), [], 'no binding, no DEMO gate, no read: only the deployment query');
  const missing = probeSql({functions: ['ui_workspace_status']});
  assert.deepEqual([...await createWorkspaceConsole(missing.sql, async () => 'subject-1', {visibility: 'BUILT'}).built(AUTH)], ['status'], 'an op with a function not deployed is not listed');
  await assert.rejects(createWorkspaceConsole(f.sql, async () => null, {visibility: 'BUILT'}).built(AUTH), e => e instanceof TypeError && e.message === 'restricted_unauthenticated');
  const broken = {begin: () => Promise.reject(new Error('connection reset'))};
  await assert.rejects(createWorkspaceConsole(broken, async () => 'subject-1', {visibility: 'BUILT'}).built(AUTH), /connection reset/, 'a fault is an outage');
});
