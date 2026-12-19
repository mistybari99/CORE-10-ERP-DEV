# Negative and positive cases for tools/ci_lanes.py (card U4 #147, Center H-21.7). Standard library only.
import importlib.util, re, subprocess, tempfile, unittest
from pathlib import Path
root = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('ci_lanes', root / 'tools/ci_lanes.py'); L = importlib.util.module_from_spec(spec); spec.loader.exec_module(L)

def workflow_allowlist():
    text = (root / '.github/workflows/b01.yml').read_text(encoding='utf-8')
    m = re.search(r"grep -vxE '([^']+)'", text)
    return re.compile('(?:' + m.group(1) + ')')

class LanePatterns(unittest.TestCase):
    def test_lane_files_admitted(self):
        for p in ['migrations/113_b04_eng_journal_dimension.sql', 'tests/b04-eng-journal-postgres.mjs', 'tests/b04-pur-invoice-postgres.mjs',
                  'tests/b04-pay-shift-postgres.mjs', 'tests/b05-recipe-postgres.mjs', 'b05/design/B5-0.json', 'tests/app-router.test.mjs',
                  'ui/tests/app_board_browser.py', 'web/app-main.js', 'web/app-locales.json', 'web/app.css', 'web/app-form.js', 'web/preview-registry.json',
                  'tools/gen-forms.mjs', 'src/ops-inv.ts', 'governance/B05.json']:
            self.assertTrue(L.lane(p), p)

    def test_outside_patterns_refused(self):
        for p in ['migrations/113_X.sql', 'migrations/1130_x.sql', 'migrations/../x.sql', 'tests/b04-s13-postgres.mjs', 'tests/b06-x.mjs',
                  'web/workspace.js', 'web/apps.js', 'web/app.html', 'web/app.js', 'web/app-x.json', 'web/app-x.css', 'web/approval-settings.js', 'tools/gen-x.py', '.github/workflows/new.yml', 'deploy2/x.sh',
                  'src/server.ts', 'governance/b05.json', 'governance/B05.yml', 'tests/app-x.sh', 'ui/tests/app-x.py', 'src/ops.ts']:
            self.assertFalse(L.lane(p), p)

    def test_workflow_carries_the_same_patterns(self):
        allow = workflow_allowlist()
        for pattern in L.LANE_PATTERNS: self.assertIn(pattern, allow.pattern)
        self.assertTrue(allow.fullmatch('tools/ci_lanes.py') and allow.fullmatch('tests/test_ci_lanes.py'))
        # The frozen console and L0 files stay exact entries (or refused): no pattern admits a new workflow or a new deploy-free secret path.
        self.assertIsNone(allow.fullmatch('.github/workflows/new.yml'))
        self.assertIsNone(allow.fullmatch('web/unknown.js'))
        self.assertIsNone(allow.fullmatch('tests/b06-anything-postgres.mjs'))

class Rules(unittest.TestCase):
    def test_migration_gap_and_duplicate_refused(self):
        self.assertEqual(L.migration_errors(['001_a.sql', '002_b.sql', '003_c.sql']), [])
        self.assertTrue(L.migration_errors(['001_a.sql', '003_c.sql']))
        self.assertTrue(L.migration_errors(['001_a.sql', '002_b.sql', '002_c.sql']))
        self.assertTrue(L.migration_errors(['002_b.sql']))

    def test_repo_migrations_contiguous(self):
        self.assertEqual(L.migration_errors(sorted(p.name for p in (root / 'migrations').iterdir())), [])

    def test_unrun_lane_test_refused(self):
        runner = "node tests/b04-eng-journal-postgres.mjs ui/tests/app_board_browser.py"
        self.assertEqual(L.runner_errors(['tests/b04-eng-journal-postgres.mjs', 'ui/tests/app_board_browser.py', 'tests/app-router.test.mjs'], runner), [])
        self.assertTrue(L.runner_errors(['tests/b04-eng-stock-postgres.mjs'], runner))
        self.assertTrue(L.runner_errors(['ui/tests/app_site_browser.py'], runner))
        self.assertTrue(L.runner_errors(['tests/app-router.mjs'], runner))  # not *.test.mjs and not named by a runner
        self.assertTrue(L.runner_errors(['tests/app-a.mjs'], "node tests/xapp-a.mjs tests/app-a.mjs.bak"))  # whole name only
        self.assertTrue(L.runner_errors(['tests/b05-x-postgres.mjs'], "# tests/b05-x-postgres.mjs is run later\n// b05-x-postgres.mjs"))  # comments do not run
        self.assertEqual(L.runner_errors(['tests/b04-s1-postgres.mjs'], ''), [])  # exact-entry file: not this rule's business

    def test_existing_file_needs_exact_entry(self):
        explicit = L.explicit_entries((root / '.github/workflows/b01.yml').read_text(encoding='utf-8'))
        existed = lambda p: p in {'migrations/001_keys.sql', 'governance/B02-review-stage-integrity.json', 'migrations/038_site_and_support_lifecycle.sql'}
        self.assertTrue(L.existing_errors(['migrations/001_keys.sql'], existed, explicit))
        self.assertTrue(L.existing_errors(['governance/B02-review-stage-integrity.json'], existed, explicit))
        self.assertEqual(L.existing_errors(['migrations/038_site_and_support_lifecycle.sql'], existed, explicit), [])  # its own exact entry
        self.assertEqual(L.existing_errors(['migrations/113_new.sql', 'web/app-main.js'], existed, explicit), [])  # new files
        for pattern in L.LANE_PATTERNS: self.assertNotIn(pattern, explicit.pattern.split('|'))

    def test_governance_name_in_code_only(self):
        text = L.code_lines("# governance/B05.json is read later\nx = 1")
        self.assertFalse(L.named('B05.json', text))
        self.assertTrue(L.named('B05.json', L.code_lines("load('governance/B05.json')")))
        self.assertFalse(L.named('B05.json', 'load("governance/XB05.json")'))

    def test_unread_governance_refused(self):
        self.assertEqual(L.governance_errors(['governance/B05.json'], lambda path, stem: True), [])
        self.assertTrue(L.governance_errors(['governance/B05.json'], lambda path, stem: False))

    def test_rename_and_delete_seen_under_old_path(self):
        # Re-review of #193 (MUST 1, 2): a rename or deletion of a file present at the product commit is refused.
        with tempfile.TemporaryDirectory() as d:
            run = lambda *a: subprocess.run(['git', *a], cwd=d, check=True, capture_output=True, text=True).stdout
            run('init', '-q'); run('config', 'user.email', 't@local.invalid'); run('config', 'user.name', 't')
            for f, body in [('migrations/001_keys.sql', 'select 1;\n' * 20), ('governance/B02-x.json', '{"a": 1}\n' * 20)]:
                Path(d, f).parent.mkdir(parents=True, exist_ok=True); Path(d, f).write_text(body)
            run('add', '-A'); run('commit', '-qm', 'base'); base = run('rev-parse', 'HEAD').strip()
            run('mv', 'migrations/001_keys.sql', 'migrations/001_keyz.sql'); Path(d, 'migrations/001_keyz.sql').write_text('select 1;\n' * 20 + '-- x\n')
            run('rm', '-q', 'governance/B02-x.json'); run('commit', '-qm', 'head')
            touched, changed, added = L.diff_paths(run, base)
            self.assertIn('migrations/001_keys.sql', touched); self.assertIn('governance/B02-x.json', touched)
            self.assertNotIn('governance/B02-x.json', changed); self.assertEqual(added, ['migrations/001_keyz.sql'])
            existed = lambda p: p in {'migrations/001_keys.sql', 'governance/B02-x.json'}
            errs = L.existing_errors(touched, existed, re.compile('(?:none)'))
            self.assertEqual(len(errs), 2, errs)

if __name__ == '__main__': unittest.main()
