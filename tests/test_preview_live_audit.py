"""Center H-21.14 (Owner yes E-124, G-8.2 named yes): the live preview audit.

Run: python3 -m unittest tests.test_preview_live_audit   (from the repository root; needs Python Playwright and CHROMIUM_PATH,
as tests/app-audit-screens.test.mjs does; no network, no secret, no hosted service).
1. .github/workflows/preview-live-audit.yml, static shape: triggers (workflow_run after "Protected DEV Worker deploy" completes, and
   manual dispatch), job gating repeated in the first step, the deployed canonical commit checked out, environment preview-audit,
   permissions contents/actions read and issues write only, actions pinned by full SHA, no ${{ }} inside run, the two secrets only in
   the audit step, the plain fail-closed message, no failure tolerance, one artifact path that holds only the audit output, the
   summary on one issue found by exact title, no rollback or deploy of any kind.
2. tools/preview_live_audit.py, its checks on synthetic pages (UUID outside the info icon, zero instead of 'no data yet', a 30 px
   button, sideways scroll, 'no permission' text, a clean page), its network guard (a non-GET command request is aborted and fails;
   reads proven in src/ and the password sign-in pass), the served-file commit check, and the full offline self-test of 135 screens
   x three languages x 390/1280 px against the local web/ files with routed fake responses.
"""
import importlib.util, json, os, re, subprocess, sys, tempfile, unittest
from pathlib import Path

root = Path(__file__).resolve().parents[1]
WORKFLOW = root / '.github/workflows/preview-live-audit.yml'
DRIVER = root / 'tools/preview_live_audit.py'
CANONICAL = 'ccr-8b686ba2-vitt45'
CHECKOUT = 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683'
UPLOAD = 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02'
IF = ("    if: github.event_name == 'workflow_dispatch' || (github.event.workflow_run.conclusion == 'success' && "
      "github.event.workflow_run.event == 'workflow_dispatch' && github.event.workflow_run.head_branch == 'ccr-8b686ba2-vitt45' && "
      "github.event.workflow_run.repository.id == 1482333914)\n")
STEPS = ['Check trigger, identity and the deployed commit', 'Check out the deployed canonical commit', 'Install pinned CI toolchain',
         'Audit the live preview (read-only)', 'Upload screenshots and result', 'Post the summary on the audit issue',
         'Fail the job unless the audit passed']


def load_driver():
    spec = importlib.util.spec_from_file_location('preview_live_audit', DRIVER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class WorkflowShape(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text()
        self.code = '\n'.join(l for l in self.text.splitlines() if not l.lstrip().startswith('#')) + '\n'
        jobs = self.code.split('\njobs:\n', 1)[1]
        self.jobs = dict(re.findall(r'^  ([\w-]+):\n((?:    .*\n|\n)*)', jobs, re.M))

    def steps(self):
        body = self.jobs['audit'].split('    steps:\n', 1)[1]
        return ['      - name: ' + b for b in body.split('      - name: ')[1:]]

    def step(self, name):
        found = [s for s in self.steps() if s.startswith('      - name: ' + name + '\n')]
        self.assertEqual(len(found), 1, name)
        return found[0]

    def run_block(self, step):
        return step.split('        run: |\n', 1)[1] if 'run: |\n' in step else ''

    def test_name_and_triggers(self):
        self.assertIn('\nname: Preview live audit\n', '\n' + self.code)
        on = re.search(r'^on:\n((?:  .*\n|\n)+?)(?=^\S)', self.code, re.M).group(1)
        self.assertEqual(re.findall(r'^  (\w+):', on, re.M), ['workflow_run', 'workflow_dispatch'])
        self.assertIn('  workflow_run:\n    workflows: ["Protected DEV Worker deploy"]\n    types: [completed]\n', on)
        self.assertIn('  workflow_dispatch:\n', on)
        self.assertNotIn('inputs', on)   # no dispatch input: the commit is read by API, never typed
        for word in ('push', 'pull_request', 'pull_request_target', 'schedule', 'workflow_call', 'repository_dispatch', 'cron', 'branches'):
            self.assertNotRegex(self.code, rf'^\s*{word}\s*:', word)
        # the triggering workflow's name is exactly the deploy workflow's name
        deploy = (root / '.github/workflows/protected-dev-worker-deploy.yml').read_text()
        self.assertIn('\nname: Protected DEV Worker deploy\n', deploy)

    def test_permissions_and_concurrency(self):
        self.assertEqual(re.findall(r'^\s*permissions:.*$', self.code, re.M), ['permissions:'])
        self.assertIn('\npermissions:\n  contents: read\n  actions: read\n  issues: write\nconcurrency:\n', self.code)
        self.assertEqual(re.findall(r':\s*write\b', self.code), [': write'])
        self.assertIn('\nconcurrency:\n  group: preview-live-audit\n  cancel-in-progress: false\n', self.code)
        self.assertNotIn('id-token', self.code)

    def test_one_gated_job_in_its_environment(self):
        self.assertEqual(list(self.jobs), ['audit'])
        job = self.jobs['audit']
        self.assertEqual(re.findall(r'^    (\w[\w-]*):', job, re.M), ['if', 'runs-on', 'environment', 'timeout-minutes', 'steps'])
        self.assertTrue(job.startswith(IF + '    runs-on: ubuntu-24.04\n    environment: preview-audit\n    timeout-minutes: '), job[:400])
        self.assertEqual(self.code.count('environment:'), 1)
        self.assertEqual([s.split('\n')[0][14:] for s in self.steps()], STEPS)

    def test_gate_step_repeats_the_gating(self):
        gate = self.step(STEPS[0])
        self.assertIn('        id: gate\n', gate)
        for line in ('RUN_CONCLUSION: ${{ github.event.workflow_run.conclusion }}', 'RUN_EVENT: ${{ github.event.workflow_run.event }}',
                     'RUN_HEAD_BRANCH: ${{ github.event.workflow_run.head_branch }}', 'RUN_HEAD_SHA: ${{ github.event.workflow_run.head_sha }}',
                     'RUN_REPO_ID: ${{ github.event.workflow_run.repository.id }}', 'RUN_ID: ${{ github.event.workflow_run.id }}',
                     'RUN_PATH: ${{ github.event.workflow_run.path }}', 'GH_TOKEN: ${{ github.token }}'):
            self.assertIn('          ' + line + '\n', gate, line)
        run = self.run_block(gate)
        self.assertTrue(run.startswith('          set -euo pipefail\n'))
        for line in ('test "$GITHUB_REPOSITORY_ID" = 1482333914', 'test "$GITHUB_REF" = refs/heads/ccr-8b686ba2-vitt45',
                     'test "$RUNNER_ENVIRONMENT" = github-hosted', 'test "$RUN_CONCLUSION" = success', 'test "$RUN_EVENT" = workflow_dispatch',
                     'test "$RUN_HEAD_BRANCH" = ccr-8b686ba2-vitt45', 'test "$RUN_REPO_ID" = 1482333914',
                     'test "$RUN_PATH" = .github/workflows/protected-dev-worker-deploy.yml', '[[ "$commit" =~ ^[0-9a-f]{40}$ ]]'):
            self.assertIn(line, run, line)
        # dispatch: canonical's current head is read by API, never from an input; workflow_run: the deployed head_sha, on canonical
        self.assertIn('gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/ccr-8b686ba2-vitt45" --jq .object.sha', run)
        self.assertIn('commit="$RUN_HEAD_SHA"', run)
        self.assertIn('Deployed commit ([0-9a-f]{40})', run)
        self.assertIn('printf \'commit=%s\\ndeployed=%s\\n\' "$commit" "$deployed" >> "$GITHUB_OUTPUT"', run)

    def test_checkout_is_the_deployed_canonical_commit(self):
        step = self.step(STEPS[1])
        self.assertIn('        uses: ' + CHECKOUT + '\n        with:\n          ref: ${{ steps.gate.outputs.commit }}\n'
                      '          persist-credentials: false\n', step)
        self.assertNotRegex(self.code, r'github\.event\.pull_request|head_ref|github\.head_ref')
        tools = self.run_block(self.step(STEPS[2]))
        self.assertEqual(tools, '          set -euo pipefail\n          test "$(git rev-parse HEAD)" = "$COMMIT"\n'
                                '          bash .github/ci/b01-tools.sh\n')
        self.assertIn('          COMMIT: ${{ steps.gate.outputs.commit }}\n', self.step(STEPS[2]))

    def test_actions_pinned_by_full_sha(self):
        uses = re.findall(r'uses:\s*(\S+)', self.code)
        self.assertEqual(uses, [CHECKOUT, UPLOAD])

    def test_no_expression_inside_run(self):
        for step in self.steps():
            self.assertNotIn('${{', self.run_block(step), step[:80])

    def test_secrets_only_in_the_audit_step(self):
        self.assertEqual(re.findall(r'secrets\.(\w+)', self.code), ['PREVIEW_AUDIT_EMAIL', 'PREVIEW_AUDIT_PASSWORD'])
        audit = self.step(STEPS[3])
        self.assertIn('          PREVIEW_AUDIT_EMAIL: ${{ secrets.PREVIEW_AUDIT_EMAIL }}\n', audit)
        self.assertIn('          PREVIEW_AUDIT_PASSWORD: ${{ secrets.PREVIEW_AUDIT_PASSWORD }}\n', audit)
        for step in self.steps():
            if step != audit:
                self.assertNotIn('secrets', step, step[:80])
                self.assertNotIn('PREVIEW_AUDIT_', step, step[:80])
        self.assertNotIn('toJSON', self.code)
        self.assertNotRegex(self.code, r'secrets\s*\[')
        self.assertNotIn('GH_TOKEN', audit)   # the audit step holds no GitHub token

    def test_fails_closed_without_secrets(self):
        run = self.run_block(self.step(STEPS[3]))
        self.assertTrue(run.startswith('          set -euo pipefail\n          if test -z "${PREVIEW_AUDIT_EMAIL:-}" || test -z "${PREVIEW_AUDIT_PASSWORD:-}"; then\n'
                                       "            echo 'preview-audit environment secrets missing'\n            exit 1\n          fi\n"), run[:300])
        self.assertIn('python3 tools/preview_live_audit.py live --expected-commit "$COMMIT" --deployed-commit "$DEPLOYED" --out out/preview-audit', run)
        self.assertNotRegex(run, r'\becho\b.*PREVIEW_AUDIT_PASSWORD|\bprintf\b.*PREVIEW_AUDIT|set -x|DEBUG')

    def test_no_failure_tolerance(self):
        for word in ('continue-on-error', 'always()', 'failure()', 'cancelled()', '|| true', 'set +e', '|| :', 'set -x'):
            self.assertNotIn(word, self.code, word)
        for step in self.steps():
            if 'run: |' in step:
                self.assertTrue(self.run_block(step).startswith('          set -euo pipefail\n'), step[:80])
            self.assertNotRegex(step, r'(?m)^        if:', step[:80])   # no step is skipped by a condition

    def test_artifact_holds_only_the_audit_output(self):
        step = self.step(STEPS[4])
        self.assertIn('        uses: ' + UPLOAD + '\n        with:\n          name: preview-live-audit\n          path: out/preview-audit/\n'
                      '          if-no-files-found: error\n          retention-days: 30\n', step)
        self.assertNotIn('include-hidden-files', self.code)
        self.assertEqual(re.findall(r'path:\s*(\S+)', self.code), ['out/preview-audit/'])
        self.assertEqual(load_driver().OUT_DIR, 'out/preview-audit')
        for word in ('.har', 'trace', 'storage', 'video', '~', '$HOME', 'RUNNER_TEMP'):
            self.assertNotIn(word, step, word)

    def test_summary_on_one_issue_found_by_exact_title(self):
        step = self.step(STEPS[5])
        run = self.run_block(step)
        self.assertIn('          GH_TOKEN: ${{ github.token }}\n', step)
        self.assertIn("title='[preview-live-audit] results'", run)
        self.assertIn('select(.title == $title and .pull_request == null', run)
        self.assertIn('-F body=@out/preview-audit/summary.md', run)
        self.assertIn('"repos/$GITHUB_REPOSITORY/issues/$issue/comments"', run)
        self.assertNotRegex(run, r'pulls|/pulls/|gh pr ')
        self.assertEqual(load_driver().ISSUE_TITLE, '[preview-live-audit] results')

    def test_never_deploys_rolls_back_or_dispatches(self):
        for word in ('CLOUDFLARE', 'wrangler', 'rollback_version_id', '/deployments', 'dispatches', 'gh workflow', 'api.cloudflare.com',
                     'SUPABASE', '/merges', 'git push', '/pulls'):
            self.assertNotIn(word, self.code, word)
        # the only GitHub writes: create the one audit issue (once) and comment on it; nothing is edited, closed or deleted
        self.assertEqual(re.findall(r'-X (\w+) "([^"]+)"', self.code),
                         [('POST', 'repos/$GITHUB_REPOSITORY/issues'), ('POST', 'repos/$GITHUB_REPOSITORY/issues/$issue/comments')])
        self.assertNotRegex(self.code, r'-X (PATCH|PUT|DELETE)|--method')
        self.assertEqual(self.run_block(self.step(STEPS[6])),
                         '          set -euo pipefail\n          python3 tools/preview_live_audit.py verdict out/preview-audit/result.json\n')


FAKE_GH = r"""#!/usr/bin/env python3
import json, os, subprocess, sys
args = sys.argv[1:]
if args[:1] != ['api']: sys.exit(2)
data = json.load(open(os.environ['FAKE_GH_DATA']))
if args[1] not in data: sys.exit(1)
jq = args[args.index('--jq') + 1] if '--jq' in args else '.'
sys.stdout.buffer.write(subprocess.run(['jq', '-r', jq], input=json.dumps(data[args[1]]).encode(), capture_output=True, check=True).stdout)
"""


class GateBehaviour(unittest.TestCase):
    """The workflow's real gate step against a fake GitHub API: what it checks out and which deployed commit it reads."""
    REPO, H, C, D = 'mistybari99/CORE-10-ERP-DEV', 'a' * 40, 'c' * 40, 'd' * 40

    def gate(self):
        block = WORKFLOW.read_text().split('      - name: ' + STEPS[0] + '\n', 1)[1].split('\n      - name: ', 1)[0]
        return '\n'.join(l[10:] for l in block.split('        run: |\n', 1)[1].splitlines()) + '\n'

    def world(self, runs, jobs, logs, compare='ahead', audited=None):
        r = f'repos/{self.REPO}'
        data = {f'{r}/git/ref/heads/{CANONICAL}': {'object': {'sha': self.H}},
                f'{r}/compare/{audited or self.C}...{self.H}': {'status': compare},
                f'{r}/actions/workflows/protected-dev-worker-deploy.yml/runs?branch={CANONICAL}&event=workflow_dispatch&status=success&per_page=50':
                    {'workflow_runs': [{'id': i, 'repository': {'id': 1482333914}, 'head_branch': CANONICAL, 'conclusion': 'success'} for i in runs]}}
        for run, named in jobs.items():
            data[f'{r}/actions/runs/{run}/jobs?per_page=100'] = {'jobs': [{'name': n, 'id': run * 10 + k, 'conclusion': c}
                                                                         for k, (n, c) in enumerate(named)]}
        for job, text in logs.items():
            data[f'{r}/actions/jobs/{job}/logs'] = text
        return data

    def run_gate(self, data, event='workflow_run', **over):
        with tempfile.TemporaryDirectory() as d:
            Path(d, 'gh').write_text(FAKE_GH); Path(d, 'gh').chmod(0o755)
            Path(d, 'data.json').write_text(json.dumps(data))
            env = {'PATH': d + ':/usr/bin:/bin', 'FAKE_GH_DATA': str(Path(d, 'data.json')), 'GITHUB_OUTPUT': str(Path(d, 'out')),
                   'GITHUB_REPOSITORY': self.REPO, 'GITHUB_REPOSITORY_ID': '1482333914', 'GITHUB_REF': 'refs/heads/' + CANONICAL,
                   'RUNNER_ENVIRONMENT': 'github-hosted', 'GH_TOKEN': 'unused', 'GITHUB_EVENT_NAME': event}
            if event == 'workflow_run':
                env.update(RUN_CONCLUSION='success', RUN_EVENT='workflow_dispatch', RUN_HEAD_BRANCH=CANONICAL, RUN_HEAD_SHA=self.C,
                           RUN_REPO_ID='1482333914', RUN_ID='50', RUN_PATH='.github/workflows/protected-dev-worker-deploy.yml')
            env.update(over)
            r = subprocess.run(['bash', '-c', self.gate()], env=env, capture_output=True, text=True)
            out = Path(d, 'out')
            r.outputs = dict(l.split('=', 1) for l in out.read_text().splitlines()) if out.exists() else {}
            return r

    def log(self, *shas):
        return ''.join(f'2026-12-21T10:00:0{i}.0000000Z Deployed commit {s}\n' for i, s in enumerate(shas)) + '2026-12-21T10:00:09.0Z done\n'

    def test_after_a_deploy_run_it_audits_that_runs_commit(self):
        data = self.world([60, 50, 40], {50: [('deploy', 'success'), ('rollback', 'skipped')]}, {500: self.log(self.C)})
        r = self.run_gate(data)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.outputs, {'commit': self.C, 'deployed': self.C})

    def test_dispatch_audits_canonical_head_and_skips_preview_off(self):
        data = self.world([70, 60], {70: [('preview-off', 'success')], 60: [('deploy', 'success')]}, {600: self.log(self.D)}, audited=self.H,
                          compare='identical')
        r = self.run_gate(data, event='workflow_dispatch')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.outputs, {'commit': self.H, 'deployed': self.D})

    def test_a_rollback_or_an_unclear_log_leaves_the_deployed_commit_unknown(self):
        data = self.world([70, 60], {70: [('rollback', 'success')], 60: [('deploy', 'success')]}, {600: self.log(self.D)}, audited=self.H,
                          compare='identical')
        self.assertEqual(self.run_gate(data, event='workflow_dispatch').outputs, {'commit': self.H, 'deployed': 'unknown'})
        data = self.world([50], {50: [('deploy', 'success')]}, {500: self.log(self.C, self.D)})
        self.assertEqual(self.run_gate(data).outputs, {'commit': self.C, 'deployed': 'unknown'})

    def test_refusals(self):
        ok = self.world([50], {50: [('deploy', 'success')]}, {500: self.log(self.C)})
        for over in ({'RUN_CONCLUSION': 'failure'}, {'RUN_EVENT': 'push'}, {'RUN_HEAD_BRANCH': 'card/x'}, {'RUN_REPO_ID': '1'},
                     {'RUN_PATH': '.github/workflows/b01.yml'}, {'RUN_HEAD_SHA': 'c' * 39}, {'GITHUB_REPOSITORY_ID': '1'},
                     {'GITHUB_REF': 'refs/heads/card/x'}, {'RUNNER_ENVIRONMENT': 'self-hosted'}, {'RUN_ID': '51'}):
            r = self.run_gate(ok, **over)
            self.assertNotEqual(r.returncode, 0, over)
            self.assertEqual(r.outputs, {}, over)
        self.assertNotEqual(self.run_gate(ok, event='push').returncode, 0)
        diverged = self.world([50], {50: [('deploy', 'success')]}, {500: self.log(self.C)}, compare='diverged')
        self.assertNotEqual(self.run_gate(diverged).returncode, 0)   # a commit that is not on canonical is never checked out


class DriverStatic(unittest.TestCase):
    def setUp(self):
        self.d = load_driver()
        self.source = DRIVER.read_text()

    def test_no_recording_of_any_kind(self):
        for word in ('record_har', 'record_video', 'tracing', 'storage_state', 'set -x', 'print(password', 'PWDEBUG'):
            self.assertNotIn(word, self.source, word)

    def test_reads_are_derived_from_the_server_source(self):
        node = subprocess.run(['node', '--input-type=module', '-e', "import('./src/workspace-console-route.ts').then(m=>console.log(JSON.stringify("
                               "Object.entries(m.CONSOLE_OPS).filter(([,o])=>o.kind==='read').map(([k])=>k))))"],
                              cwd=root, capture_output=True, text=True, check=True)
        reads = set(json.loads(node.stdout))
        self.assertEqual(self.d.read_ops(root), reads)
        self.assertNotIn('catalog', reads)   # the catalog is the route's own read (createWorkspaceConsoleRoute), added by the guard
        self.assertNotIn('create_site', self.d.read_ops(root))
        self.assertEqual(self.d.SETTINGS_READS, ('overview', 'support-lifecycle'))

    def test_static_paths_from_the_server(self):
        paths = self.d.static_paths(root)
        self.assertEqual(paths['/app-main.js'], 'app-main.js')
        self.assertEqual(paths['/shell.js'], 'shell.js')
        self.assertNotIn('/', paths)   # the root page carries the injected provider tag; it is not compared byte for byte

    def test_redaction(self):
        self.assertEqual(self.d.redact('x s3cr3t-pass y audit@example.invalid', ['s3cr3t-pass', 'audit@example.invalid']), 'x [redacted] y [redacted]')
        self.assertEqual(self.d.redact('nothing', ['']), 'nothing')
        tree = self.d.redact_tree({'a': ['pa"ss\\word here'], 'n': 3}, ['pa"ss\\word'])
        self.assertEqual(tree, {'a': ['[redacted] here'], 'n': 3})
        self.assertNotIn('ss', json.dumps(tree))

    def test_verdict(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'result.json'
            path.write_text(json.dumps({'summary': {'verdict': 'PASS'}}))
            self.assertEqual(self.d.main(['verdict', str(path)]), 0)
            path.write_text(json.dumps({'summary': {'verdict': 'FAIL'}}))
            self.assertEqual(self.d.main(['verdict', str(path)]), 1)

    def test_live_refuses_without_secrets(self):
        env = {k: v for k, v in os.environ.items() if not k.startswith('PREVIEW_AUDIT_')}
        with tempfile.TemporaryDirectory() as tmp:
            out = subprocess.run([sys.executable, str(DRIVER), 'live', '--expected-commit', '0' * 40, '--deployed-commit', '0' * 40,
                                  '--out', tmp], cwd=root, env=env, capture_output=True, text=True)
            self.assertEqual(out.returncode, 2)
            self.assertIn('preview-audit environment secrets missing', out.stdout + out.stderr)
            self.assertEqual(list(Path(tmp).iterdir()), [])


CLEAN = '''<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>
body{margin:0;font:16px sans-serif} a,button{display:inline-block;min-width:44px;min-height:44px}</style></head><body>
<section id="app"><h2>Stock</h2><p class="ap-kpi">No data yet</p><p>3 tasks</p>
<span class="ap-infobox"><button class="ap-info" type="button">i</button><p class="ap-infotext" hidden><small>11111111-1111-4111-8111-111111111111 2026-12-01T00:00:00Z UTC create_site</small></p></span>
<a href="#/o">Home</a></section></body></html>'''
CFG = {'no_permission': ['You have no permission to see this yet.'], 'commands': ['CreateSite']}


class DriverChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright
        cls.d = load_driver()
        cls.pw = sync_playwright().start()
        cls.browser = cls.d.launch(cls.pw)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def measure(self, html, width=390):
        page = self.browser.new_page(viewport={'width': width, 'height': 844})
        try:
            page.set_content(html)
            return self.d.measure(page, CFG)
        finally:
            page.close()

    def checks(self, html, width=390):
        return sorted({c for c, _ in self.measure(html, width)})

    def test_clean_page_passes(self):
        self.assertEqual(self.measure(CLEAN), [])
        self.assertEqual(self.measure(CLEAN, 1280), [])

    def test_uuid_outside_the_info_icon_fails(self):
        self.assertEqual(self.checks(CLEAN.replace('<p>3 tasks</p>', '<p>Site 22222222-2222-4222-8222-222222222222</p>')), ['no_internal_text'])
        for leak in ('Updated 2026-12-01T10:00:00Z', 'at 10:00 UTC', 'use create_site', 'Run CreateSite'):
            self.assertEqual(self.checks(CLEAN.replace('<p>3 tasks</p>', '<p>' + leak + '</p>')), ['no_internal_text'], leak)

    def test_zero_where_no_data_yet_belongs_fails(self):
        for zero in ('0', '০', '৳0', '0.00', '৳ ০'):
            self.assertEqual(self.checks(CLEAN.replace('No data yet', zero)), ['no_data_not_zero'], zero)

    def test_small_button_fails(self):
        page = CLEAN.replace('<a href="#/o">Home</a>', '<button type="button" style="min-width:0;min-height:0;width:30px;height:30px;padding:0">x</button>')
        self.assertEqual(self.checks(page), ['tap_targets_44px'])

    def test_sideways_scroll_fails(self):
        self.assertEqual(self.checks(CLEAN.replace('<h2>Stock</h2>', '<h2>Stock</h2><div style="width:900px;height:10px"></div>')), ['no_sideways_scroll'])
        self.assertEqual(self.checks(CLEAN.replace('<h2>Stock</h2>', '<h2>Stock</h2><div style="width:900px;height:10px"></div>'), 1280), [])

    def test_no_permission_text_fails(self):
        self.assertEqual(self.checks(CLEAN.replace('<p>3 tasks</p>', '<p>You have no permission to see this yet.</p>')), ['owner_has_permission'])
        self.assertEqual(self.checks(CLEAN.replace('<p>3 tasks</p>', '<p>এই তথ্য দেখার অনুমতি এখনো আপনার নেই।</p>')), ['owner_has_permission'])

    def guarded_page(self, reads=frozenset({'hierarchy', 'status'})):
        served = []
        def forward(route):
            served.append((route.request.method, route.request.url))
            route.fulfill(status=200, content_type='application/json' if '/api/' in route.request.url or '/auth/' in route.request.url
                          else 'text/html', body='{}' if '/api/' in route.request.url or '/auth/' in route.request.url else '<p>x</p>')
        guard = self.d.Guard('https://preview.invalid', set(reads), forward)
        page = self.browser.new_page()
        page.route('**/*', guard.handle)
        page.goto('https://preview.invalid/')
        return page, guard, served

    def post(self, page, path):
        return page.evaluate('''async path => { try { const r = await fetch(path, {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: '{}'}); return r.status; } catch { return 'aborted'; } }''', path)

    def test_non_get_command_request_is_aborted_and_fails(self):
        page, guard, served = self.guarded_page()
        try:
            self.assertEqual(self.post(page, '/api/v1/workspace/create_site'), 'aborted')
            self.assertEqual(self.post(page, '/api/v1/approval-settings/propose'), 'aborted')
            self.assertEqual(self.post(page, '/api/v1/commands/ResolveScope'), 'aborted')
            self.assertEqual(self.post(page, '/auth/v1/logout'), 'aborted')
            self.assertEqual(page.evaluate("fetch('/api/v1/workspace/hierarchy',{method:'PUT'}).then(r=>r.status,()=>'aborted')"), 'aborted')
            self.assertEqual([w['detail'] for w in guard.writes], ['POST /api/v1/workspace/create_site', 'POST /api/v1/approval-settings/propose',
                             'POST /api/v1/commands/ResolveScope', 'POST /auth/v1/logout', 'PUT /api/v1/workspace/hierarchy'])
            self.assertFalse(any('create_site' in url or 'propose' in url for _, url in served))
        finally:
            page.close()

    def test_proven_reads_and_the_password_sign_in_pass(self):
        page, guard, served = self.guarded_page()
        try:
            for path in ('/api/v1/workspace/catalog', '/api/v1/workspace/hierarchy', '/api/v1/approval-settings/overview',
                         '/api/v1/approval-settings/support-lifecycle', '/auth/v1/token?grant_type=password'):
                self.assertEqual(self.post(page, path), 200, path)
            self.assertEqual(self.post(page, '/auth/v1/token?grant_type=refresh_token'), 'aborted')
            self.assertEqual(self.post(page, '/api/v1/workspace/my_authority'), 'aborted')   # not in this guard's read list
            self.assertEqual(len(guard.writes), 2)
        finally:
            page.close()

    def test_asset_check_compares_served_files(self):
        from hashlib import sha256
        local = {'/app.css': b'body{}', '/app-main.js': b'export {}'}
        for altered, expect in ((False, []), (True, ['/app.css'])):
            def forward(route, altered=altered):
                path = route.request.url.split('preview.invalid', 1)[1]
                body = local.get(path, b'<p>x</p>')
                route.fulfill(status=200, body=b'body{color:red}' if altered and path == '/app.css' else body)
            guard = self.d.Guard('https://preview.invalid', set(), forward)
            page = self.browser.new_page()
            try:
                page.route('**/*', guard.handle)
                page.goto('https://preview.invalid/')
                self.assertEqual(self.d.asset_mismatches(page, {p: sha256(b).hexdigest() for p, b in local.items()}), expect)
            finally:
                page.close()


class SelfTest(unittest.TestCase):
    def run_self_test(self, *extra):
        tmp = tempfile.mkdtemp()
        out = subprocess.run([sys.executable, str(DRIVER), 'self-test', '--out', tmp, *extra], cwd=root, capture_output=True, text=True)
        result = json.loads((Path(tmp) / 'result.json').read_text())
        return out, result, Path(tmp)

    def test_full_offline_audit_passes(self):
        out, result, tmp = self.run_self_test()
        self.assertEqual(out.returncode, 0, out.stdout[-3000:] + out.stderr[-3000:])
        s = result['summary']
        self.assertEqual(s['verdict'], 'PASS')
        self.assertEqual(s['screens'], 135)
        self.assertEqual(s['passes'], 6)   # three languages x 390 and 1280
        self.assertEqual(sum(s['states'].values()), 135)
        self.assertEqual(s['writes_attempted'], 0)
        self.assertEqual(s['commit']['result'], 'PASS')
        self.assertIsNone(s['commit']['worker_reported_commit'])
        self.assertEqual(set(result['checks']), {'screen_opens', 'badge_matches_server', 'owner_has_permission', 'no_internal_text',
                                                 'no_data_not_zero', 'no_sideways_scroll', 'tap_targets_44px'})
        self.assertEqual(len(result['checks']['screen_opens']), 135)
        self.assertEqual(set(next(iter(result['checks']['screen_opens'].values()))), {f'{l}/{w}' for l in ('BN', 'ENG_BNG', 'EN') for w in (390, 1280)})
        # only the result, the summary and screenshots; no password, token, HAR, trace or storage state
        names = sorted(str(p.relative_to(tmp)) for p in tmp.rglob('*') if p.is_file())
        self.assertIn('result.json', names)
        self.assertIn('summary.md', names)
        self.assertTrue(all(n in ('result.json', 'summary.md') or re.fullmatch(r'screenshots/[A-Za-z0-9_-]+\.png', n) for n in names), names)
        self.assertGreater(len(names), 100)
        for name in ('result.json', 'summary.md'):
            text = (tmp / name).read_text()
            for word in ('synthetic-audit-password', 'access_token', 'refresh_token', 'Bearer', 'eyJ'):
                self.assertNotIn(word, text, (name, word))
        self.assertNotIn('synthetic-audit-password', out.stdout + out.stderr)
        summary = (tmp / 'summary.md').read_text()
        self.assertIn('PASS', summary)
        self.assertLess(len(summary), 4000)

    def test_a_write_attempt_fails_the_audit(self):
        out, result, _ = self.run_self_test('--fault', 'write', '--only', 'EN/390')
        self.assertEqual(out.returncode, 1)
        self.assertEqual(result['summary']['verdict'], 'FAIL')
        self.assertGreater(result['summary']['writes_attempted'], 0)

    def test_a_served_file_from_another_commit_fails_the_commit_check(self):
        out, result, _ = self.run_self_test('--fault', 'commit', '--only', 'EN/390')
        self.assertEqual(out.returncode, 1)
        self.assertEqual(result['summary']['commit']['result'], 'FAIL')
        self.assertEqual(result['summary']['verdict'], 'FAIL')

    def test_the_cloudflare_access_login_stops_the_audit(self):
        out, result, tmp = self.run_self_test('--fault', 'access', '--only', 'EN/390')
        self.assertEqual(out.returncode, 1)
        self.assertEqual(result['summary']['verdict'], 'ERROR')
        self.assertIn('Cloudflare Access login', result['summary']['fatal'])
        self.assertFalse((tmp / 'screenshots').exists())


if __name__ == '__main__':
    unittest.main()
