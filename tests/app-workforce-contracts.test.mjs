// B6-0, Center H-21.19. Workforce designs are inspectable before B04 exit.
// No HR writers, posting or employee data. Review these boundaries when admitting a slice.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { CONSOLE_OPS } from '../src/workspace-console-route.ts';
import { MENU, opState, screenOps, screenState } from '../web/app-main.js';
import registry from '../web/preview-registry.json' with { type: 'json' };

// Independent projection from BP_Command_Fields.request_schema for BP_Commands domain HR:
// C060–065, 159–164, 223, 242–257, 289, 291. Preserve order, enum as choice, ? optional.
// This describes the fallback form only, never a payload or a substitute for server validation.
const schemas = {
  AssignCoverage: 'worker_id:uuid position_id:uuid site_id:uuid shift_id:uuid coverage_from:date-time coverage_to:date-time competency_id:uuid',
  RecordPunch: 'worker_id:uuid shift_id:uuid punch_kind:choice occurred_at:date-time device_ref:uuid? evidence_ids:array?',
  ApproveLeave: 'worker_id:uuid leave_type_id:uuid start_date:date end_date:date units:string request_id:uuid review_id:uuid request_digest:string partial_request_id:uuid?',
  FreezePayRun: 'payrun_id:uuid period_id:uuid attendance_cutoff:date-time rule_version_id:uuid review_receipt_id:uuid',
  AmendPayRun: 'payrun_id:uuid worker_id:uuid adjustment_lines:array reason:string evidence_ids:array',
  AccrueIncentive: 'worker_id:uuid rule_version_id:uuid earning_source_ids:array period_id:uuid',
  OpenRecruitment: 'business_id:uuid position_id:uuid headcount:integer approval_id:uuid close_date:date',
  RecordCandidateDecision: 'case_id:uuid applicant_ref:uuid decision:choice consent_ref:uuid? evidence_id:uuid? accepted_offer_id:uuid? review_id:uuid? original_offer_id:uuid? offer_terms_evidence_id:uuid? offer_terms_digest:string? valid_until:date-time? reason:string?',
  PublishCompensationVersion: 'worker_id:uuid contract_kind:string base_amount:string currency:string rule_version_id:uuid effective_from:date review_id:uuid',
  RecordTrainingEvidence: 'worker_id:uuid competency_key:string evidence_id:uuid completed_at:date-time valid_to:date-time?',
  StartExitClearance: 'worker_id:uuid exit_date:date reason:string review_id:uuid',
  ProposeFinalSettlement: 'exit_case_id:uuid period_id:uuid liability_ids:array advance_ids:array leave_balance_ref:uuid review_id:uuid',
  RecordWorkTime: 'worker_id:uuid project_id:uuid work_date:date minutes:integer activity_ref:uuid evidence_id:uuid started_at:date-time ended_at:date-time break_minutes:integer review_id:uuid?',
  RegisterWorker: 'business_id:uuid worker_code:string display_name:string employment_ref:uuid private_profile_ref:uuid? effective_from:date',
  PublishEmploymentVersion: 'worker_id:uuid contract_kind:string department_ref:uuid valid_from:date valid_to:date? employment_status:string reason:string review_id:uuid join_date:date? join_date_evidence_id:uuid?',
  AssignWorkerSite: 'worker_id:uuid site_id:uuid valid_from:date valid_to:date? position_id:uuid reason:string',
  LinkWorkerIdentity: 'worker_id:uuid principal_id:uuid alias_ref:uuid? review_id:uuid',
  RevokeWorkerIdentity: 'link_id:uuid reason:string effective_at:date-time',
  PublishShift: 'site_id:uuid shift_key:string revision:integer start_local:string end_local:string break_minutes:integer grace_minutes:integer standard_minutes:integer timezone:string effective_from:date',
  PublishWorkCalendar: 'scope_id:uuid revision:integer weekly_off_ref:uuid holiday_dates_ref:uuid effective_from:date review_id:uuid',
  DeriveAttendance: 'worker_id:uuid work_date:date shift_version_id:uuid punch_ids:array calendar_version_id:uuid correction_ids:array',
  ApproveOvertime: 'attendance_day_id:uuid eligible_minutes:integer approved_minutes:integer rule_version_id:uuid review_id:uuid',
  PublishLeavePolicy: 'scope_id:uuid leave_type:string revision:integer annual_units:string paid_basis:string accrual_rule_ref:uuid carry_rule_ref:uuid effective_from:date review_id:uuid',
  AccrueLeave: 'worker_id:uuid policy_version_id:uuid entitlement_period:string units:string as_of:date calculation_evidence_id:uuid',
  CarryLeaveBalance: 'worker_id:uuid policy_version_id:uuid from_year:integer to_year:integer unused_units:string as_of:date source_balance_snapshot_id:uuid calculation_evidence_id:uuid',
  CancelLeave: 'leave_entry_id:uuid reason:string review_id:uuid expected_version:integer',
  CalculatePayRun: 'business_id:uuid period_id:uuid rule_version_id:uuid mode:choice worker_ids:array input_cutoff:date-time payrun_id:uuid?',
  ApproveWorkforceAdvance: 'worker_id:uuid request_id:uuid amount:string currency:string recovery_rule_ref:uuid review_id:uuid',
  TransitionPayRun: 'payrun_id:uuid transition:choice reason:string expected_version:integer review_id:uuid',
  RequestPartialDayLeave: 'worker_id:uuid leave_policy_version_id:uuid calendar_version_id:uuid start_at:date-time end_at:date-time timezone:string leave_kind:choice reason:string',
  RecordPerformanceReview: 'worker_id:uuid period_id:uuid goal_version_ref:uuid review_evidence_id:uuid review_kind:choice proposed_compensation_version_ref:uuid? reason:string',
};

// S_Screen_map, plus the current owner directory and the shared service pack entry.
const screens = {
  B47: 'RegisterWorker LinkWorkerIdentity PublishEmploymentVersion',
  B48: 'RecordPunch DeriveAttendance RecordWorkTime',
  B49: 'PublishShift PublishWorkCalendar AssignCoverage',
  B50: 'PublishLeavePolicy ApproveLeave AccrueLeave',
  B51: 'ApproveOvertime ApproveWorkforceAdvance',
  B52: 'PublishCompensationVersion CalculatePayRun FreezePayRun',
  B53: 'OpenRecruitment RecordTrainingEvidence RecordPerformanceReview',
  B54: 'StartExitClearance ProposeFinalSettlement',
  S05: 'AssignWorkerSite',
  O19: 'AccrueIncentive AmendPayRun CancelLeave CarryLeaveBalance RecordCandidateDecision RequestPartialDayLeave RevokeWorkerIdentity TransitionPayRun',
  PS1: 'RecordWorkTime',
};
const fields = Object.fromEntries(Object.entries(schemas).map(([action, schema]) => [
  action, schema.split(' ').map(token => {
    const [name, type] = token.split(':');
    return [name, type.replace(/\?$/, ''), type.endsWith('?') ? 3 : 1];
  }),
]));
const payments = {
  b04_record_payroll_payment: 'RecordPayrollPayment',
  b04_reverse_payroll_payment: 'ReversePayrollPayment',
};
const ops = Object.entries(CONSOLE_OPS);
const catalog = {
  ops: Object.fromEntries(ops.filter(([, spec]) => spec.outcome === 'SUPPORTED')),
  explore: { ops: Object.fromEntries(ops.filter(([, spec]) => spec.outcome !== 'SUPPORTED')) },
};

test('B6-0 workforce forms cover all 31 HR designs and their 201 fields', () => {
  assert.equal(Object.keys(fields).length, 31);
  assert.equal(Object.values(fields).flat().length, 201);
  assert.deepEqual(new Set(Object.values(screens).join(' ').split(' ')), new Set(Object.keys(fields)));
  for (const [action, expected] of Object.entries(fields)) {
    assert.deepEqual(registry.commands[action]?.fields, expected, action);
    assert.deepEqual(registry.commands[action].operations, [], action);
  }
});

// Check both directions. An unlisted variant must not bypass a design's empty operations list.
function checkBindings(opMap, previews) {
  for (const [name, spec] of [...Object.entries(opMap), ...Object.entries(previews)]) {
    assert.ok(!Object.hasOwn(fields, spec.action) && !Object.hasOwn(fields, name), 'early workforce operation: ' + name);
    if (Object.values(payments).includes(spec.action)) assert.equal(payments[name], spec.action, 'unexpected payment alias: ' + name);
  }
  for (const [name, action] of Object.entries(payments)) {
    const spec = opMap[name];
    assert.equal(previews[name]?.action, action);
    assert.equal(spec?.action, action);
    assert.equal(spec.kind, 'command');
    assert.equal(spec.outcome, 'HELD', name);
    assert.equal(spec.reason, 'FORWARD_LINK_HELD', name);
  }
}

test('B6-0 no workforce operation, B04 payment and reversal stay held, including on mixed screens', () => {
  checkBindings(CONSOLE_OPS, registry.operations);
  for (const op of Object.keys(payments)) assert.equal(opState(catalog, op), 'BUILT');
  for (const id of Object.keys(screens).filter(id => id.startsWith('B'))) {
    const row = MENU.find(r => r.id === id);
    assert.equal(row.group, 'HR');
    assert.deepEqual(screenOps(catalog, row), id === 'B52' ? ['b04_record_payroll_payment'] : [], id);
    assert.equal(screenState(catalog, row), id === 'B52' ? 'BUILT' : 'DESIGN', id);
  }
});

test('B6-0 negative controls reject a server alias, a preview-only binding and premature payment', () => {
  const early = { action: 'AmendPayRun', kind: 'command', outcome: 'SUPPORTED' };
  assert.throws(() => checkBindings({ ...CONSOLE_OPS, adjust: early }, registry.operations), /early workforce operation: adjust/);
  assert.throws(() => checkBindings(CONSOLE_OPS, { ...registry.operations, preview: early }), /early workforce operation: preview/);
  const name = 'b04_reverse_payroll_payment';
  assert.throws(() => checkBindings({ ...CONSOLE_OPS, [name]: { ...CONSOLE_OPS[name], outcome: 'SUPPORTED' } },
    registry.operations), /b04_reverse_payroll_payment/);
});

// Use the repository's verified extract and migration lexer, not a second SQL parser.
// Check conventional top-level HR DDL and api.<command> entry points. Existing B04
// payment functions and mentions of future subjects in comments/strings are legitimate.
test('B6-0 pinned B06 depends on B04, no workforce tables or command entry points yet', () => {
  execFileSync('python3', ['-c', String.raw`
import json, re, sys
from pathlib import Path
from tools.package_gate import load_master, sql_lex
actions, payments = json.load(sys.stdin)
master = load_master()
package = master['packages']['B06']
assert package['depends_on'] == ['B04']
assert set(actions) <= set(package['actions']), set(actions) - set(package['actions'])
assert set(payments) <= set(master['packages']['B04']['actions'])
assert not set(payments).intersection(package['actions'])
tables = {t for t in package['tables'] if t.startswith('hr.')}
assert len(tables) == 44, sorted(tables)
for table in tables:
    assert ['tenant_id', 'sas.tenant'] in master['fk_cross'][table], table
edges = {k: v for k, v in master['fe_edges'].items() if v[2].startswith('hr.')}
assert len(edges) == 16 and all(target in tables for _, _, target in edges.values()), edges
assert edges['FE-018'] == ['pay.payroll_payment', 'payrun_id', 'hr.pay_run']
assert edges['FE-019'] == ['pay.payroll_payment', 'worker_id', 'hr.worker']

writers = {re.sub(r'(?<!^)([A-Z])', r'_\1', a).lower() for a in actions}
def early(sql):
    code, _ = sql_lex(sql, keep_idents=True)
    code = code.lower().replace('"', '')
    for match in re.finditer(r'\bcreate\s+(?:or\s+replace\s+)?(?:unlogged\s+)?'
                             r'(schema|table|procedure|function)\s+(?:if\s+not\s+exists\s+)?'
                             r'(?:(\w+)\s*\.\s*)?(\w+)', code):
        kind, schema, name = match.groups()
        if schema == 'hr' or (kind == 'schema' and name == 'hr'):
            yield match.group()
        elif kind in ('function', 'procedure') and schema in (None, 'api') and name in writers:
            yield match.group()
        elif kind == 'table' and not schema and 'hr.' + name in tables:
            yield match.group()

assert not list(early("-- CREATE TABLE hr.worker\nSELECT 'CREATE SCHEMA hr';"))
assert len(list(early('CREATE UNLOGGED TABLE IF NOT EXISTS "hr".worker(id uuid); '
                      'CREATE OR REPLACE FUNCTION api.freeze_pay_run();'))) == 2
files = sorted(Path('migrations').glob('*.sql'))
assert files
for path in files:
    findings = list(early(path.read_text()))
    assert not findings, (path, findings)
`], { input: JSON.stringify([Object.keys(fields), Object.values(payments)]) });
});

// Runs inside Chromium. Navigate through the actual links, including the two contexts
// for RecordWorkTime. A live sibling on the site or owner screen confers no authority.
async function exercise({ catalog, screens, fields, lang }) {
  const { mountApp } = await import('/app-main.js');
  const root = document.querySelector('#app');
  const business = '11111111-1111-4111-8111-111111111111';
  const site = '22222222-2222-4222-8222-222222222222';
  const tenant = '33333333-3333-4333-8333-333333333333';
  const app = mountApp(root);
  const denied = [];
  const rows = [
    { kind: 'BUSINESS', id: business, label: 'Services', state: 'ACTIVE', subkind: 'T09' },
    { kind: 'SITE', id: site, parent_id: business, label: 'Shop', state: 'ACTIVE' },
  ];
  await app.setProfile(lang);
  app.connect({
    workspaces: [{ tenant_id: tenant, scope_id: tenant, scope_kind: 'TENANT', name: 'Demo' }],
    post: async op => {
      if (op === 'catalog') return { status: 200, body: catalog };
      if (catalog.ops[op]?.kind !== 'read') {
        denied.push(op);
        throw Error('Unexpected command: ' + op);
      }
      return { status: 200, body: { rows: op === 'hierarchy' ? rows : [] } };
    },
  });
  // connect starts loading asynchronously. Wait for this session's owner board,
  // independently of how quickly a second fetch of the labels completes.
  const deadline = performance.now() + 10000;
  while (!root.querySelector('.ap-asof')) {
    if (performance.now() > deadline) throw Error('Workforce fixture did not load the owner board');
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  const messages = async path => (await (await fetch(path)).json()).messages;
  const labels = { ...await messages('/workspace-locales.json'), ...await messages('/app-locales.json') };
  const t = key => labels[key][lang];
  const base = '#/b/' + business;
  const hubs = { B: base + '/hr/', O: '#/o/system/', S: base + '/s/' + site + '/people/', P: base + '/packs/' };
  const open = hash => {
    history.replaceState(null, '', hash);
    dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const check = (ok, reason) => {
    if (!ok) throw Error([lang, innerWidth, location.hash, reason].join(' '));
  };
  const afterNavigation = () => new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
  let visited = 0;
  for (const [screen, actions] of Object.entries(screens)) {
    const path = hubs[screen[0]] + screen;
    const names = actions.split(' ');
    if (screen === 'B52') names.push('b04_record_payroll_payment');
    if (screen === 'O19') names.push('b04_reverse_payroll_payment');
    for (const action of names) {
      open(path);
      const links = root.querySelectorAll('a[href$="/f/' + action + '"]');
      check(links.length === 1 && links[0].getClientRects().length, 'missing or duplicated link ' + action);
      const expectedLink = path + (screen === 'O19' && Object.hasOwn(catalog.explore.ops, action) ? '/' + tenant : '') + '/f/' + action;
      check(links[0].hash === expectedLink, 'wrong scope for ' + action);
      const navigated = afterNavigation();
      links[0].click();
      await navigated;
      const form = root.querySelector('.ap-sheet form');
      const design = Object.hasOwn(fields, action);
      const expected = design ? 'DESIGN' : 'BUILT';
      check(form?.querySelector('.ap-chip')?.innerText === t('ap.mstate.' + expected), 'wrong availability');
      const groups = [...form.querySelectorAll('fieldset')];
      check(groups.length === 4, 'missing form group');
      if (design) {
        check(root.querySelector('.ap-sheet').ariaLabel === t('ap.design.' + action), 'wrong title');
        check(form.querySelectorAll('input,select,textarea').length === fields[action].length, 'field count');
        for (const [i, [name, type, group]] of fields[action].entries()) {
          const control = groups[group].querySelector('#ap-field-' + i);
          check(control?.labels[0]?.innerText === t('ws.field.' + name), name + ' label or group');
          check((control.ariaRequired === 'true') === (group === 1), name + ' required');
          if (['uuid', 'array', 'choice'].includes(type)) {
            check(control.tagName === 'SELECT', name + ' raw input');
            if (control.options.length === 1) check(control.disabled, name + ' empty picker');
          }
        }
      }
      const submit = form.querySelector('button[type=submit]');
      check(submit?.innerText === t('ap.check') && !submit.disabled, 'expected check button');
      submit.click();
      const result = form.querySelector('[role=status]');
      const explanation = design ? t('ap.designWhy') : ['ap.form.notLive', 'ws.hold.FORWARD_LINK_HELD', 'ws.explore.unlock.HELD'].map(t).join(' ');
      check(result?.innerText === explanation && result.getClientRects().length, 'missing explanation');
      check(!root.innerText.includes(action) && !/\w+_\w+|[a-f0-9]{8}-[a-f0-9]{4}-/i.test(root.innerText), 'internal identifier');
      check(document.documentElement.scrollWidth <= innerWidth, 'horizontal overflow');
      for (const el of form.querySelectorAll('input,select,textarea,button')) {
        const box = el.getBoundingClientRect();
        check(box.width >= 44 && box.height >= 44, 'small control ' + (el.id || el.className));
      }
      visited++;
    }
  }
  await new Promise(resolve => requestAnimationFrame(resolve));
  return { visited, denied };
}

test('B6-0 Chromium: 32 workforce routes and two held payments explain without writing in all profiles', () => {
  // Keep the owner directory small while retaining a real live grant next to AssignWorkerSite.
  const scoped = {
    ops: Object.fromEntries(Object.entries(catalog.ops).filter(([op, spec]) =>
      spec.kind === 'read' || op === 'grant_authority_below_root')),
    explore: { ops: Object.fromEntries(Object.keys(payments).map(op => [op, catalog.explore.ops[op]])) },
  };
  execFileSync('python3', ['-c', String.raw`
import json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
script, data = json.load(sys.stdin)
errors = []
def serve(route):
    url = route.request.url
    name = url.removeprefix('https://workforce.invalid/')
    if route.request.method == 'GET' and '/' not in name:
        if not name:
            html = Path('web/index.html').read_text().replace('src="/shell.js"', '')
            return route.fulfill(content_type='text/html', body=html)
        if name.endswith(('.css', '.js', '.json')):
            return route.fulfill(path='web/' + name)
    errors.append(url)
    route.abort()

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH', '/usr/bin/chromium'))
    page = browser.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    for lang in ('BN', 'ENG_BNG', 'EN'):
        for width in (390, 1280):
            page.set_viewport_size(dict(width=width, height=844))
            page.goto('https://workforce.invalid/')
            result = page.evaluate(script, dict(data, lang=lang))
            assert result == dict(visited=34, denied=[]), (lang, width, result)
            assert not errors, errors
            if os.getenv('APP_SHOTS'):
                page.screenshot(path=str(Path(os.environ['APP_SHOTS']) / f'workforce-{lang}-{width}.png'))
            page.goto('about:blank')
    browser.close()
`], { input: JSON.stringify([exercise.toString(), { catalog: scoped, screens, fields }]), timeout: 180000 });
});
