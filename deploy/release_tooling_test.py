"""Self-test of the Protected DEV release tooling (no network, no database, no credentials).
Run: python3 -m unittest deploy/release_tooling_test.py   (from the repository root; also run by .github/workflows/b01.yml).
1. render_increment.py: a single increment renders byte-identically to the pinned units handed to MC04 on 2026-12-09, and a range
   N-M renders ONE unit that asserts the exact 001..N-1 ledger once, carries the exact migration bytes N..M in order with their ledger
   rows, holds the temporary c10_definer grant once and revokes it before the final 'exactly M' ledger check.
2. protected-dev-worker-deploy.yml: manual dispatch only, the one Worker, the canonical head with exact-head b01 CI success, the token
   only in the deploy/rollback steps, a recorded version id for rollback."""
import re, subprocess, sys, tempfile, unittest
from hashlib import sha256
from pathlib import Path
root = Path(__file__).resolve().parents[1]
RENDER = root/'deploy/supabase/render_increment.py'
WORKFLOW = root/'.github/workflows/protected-dev-worker-deploy.yml'
MIGRATIONS = sorted((root/'migrations').glob('*.sql'))

def render(arg):
    with tempfile.TemporaryDirectory() as d:
        out = Path(d)/'unit.sql'
        printed = subprocess.run([sys.executable, str(RENDER), arg, str(out)], check=True, capture_output=True, text=True).stdout.split()
        data = out.read_bytes()
    assert printed == [sha256(data).hexdigest(), str(len(data.decode()))], printed
    return data

class RenderIncrement(unittest.TestCase):
    def test_single_increment_unchanged(self):
        # pinned 2026-12-09 at c4cda21 (handover to MC04, Drive 1TKMOp-hS_LmzEG5ktkw0BSw_MloDG52y)
        for n, digest in ((39, '09985e46c1812ee5ef618379abafdee5d14e27916c6acde2db2460ecfff5304e'),
                          (48, 'b99a32f08034a26d865756e585deed0155ccd02c5ff16dfab457273aa73d5f18'),
                          (57, 'bc3200d8606bd6d8e10e9820a5687014b87440025a776cacc94f75937b82573a')):
            self.assertEqual(sha256(render(str(n))).hexdigest(), digest, n)

    def check_range(self, first, last):
        unit = render(f'{first}-{last}').decode()
        lines = unit.splitlines()
        self.assertFalse(any(l.lstrip().startswith('\\') for l in lines))
        self.assertEqual(sum(l == 'SELECT pg_advisory_xact_lock(63010, 1);' for l in lines), 1)
        self.assertIn(f"<> {first-1} OR (SELECT max(sequence) FROM foundation.migration) <> {first-1} THEN RAISE EXCEPTION 'expected exactly {first-1} migrations'", unit)
        for i, f in enumerate(MIGRATIONS[:first-1], 1):   # the prior ledger is asserted exactly once, by name and checksum
            self.assertEqual(unit.count(f"sequence={i} AND name='{f.name}' AND sha256='{sha256(f.read_bytes()).hexdigest()}'"), 1, f.name)
        grant = unit.index('GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;')
        revoke = unit.index('REVOKE c10_definer FROM CURRENT_USER;')
        self.assertEqual((unit.count('GRANT c10_definer TO CURRENT_USER'), unit.count('REVOKE c10_definer FROM CURRENT_USER;')), (1, 1))
        pos = grant
        for f in MIGRATIONS[first-1:last]:   # exact bytes in order, each followed by its own ledger row
            n = int(f.name[:3]); text = f.read_text('utf-8')
            self.assertEqual(unit.count(text), 1, f.name)
            body = unit.index(f'-- ===== {f.name}\n' + text, pos)
            row = unit.index(f"INSERT INTO foundation.migration(sequence,name,sha256) VALUES ({n},'{f.name}','{sha256(f.read_bytes()).hexdigest()}');", body)
            self.assertGreater(body, pos); pos = row
        self.assertLess(pos, revoke)
        self.assertEqual(unit.count('INSERT INTO foundation.migration('), last-first+1)
        post = unit.index('DO $post$', revoke)
        self.assertIn(f"<> {last} OR (SELECT max(sequence) FROM foundation.migration) <> {last} THEN RAISE EXCEPTION 'unknown migration in database'", unit[post:])
        self.assertIn('temporary c10_definer grant not revoked', unit[post:])
        return unit

    def test_release_batches_2026_12_09(self):
        # Owner 2026-12-09 22:08: two atomic batches, each under the connector's ~1 MB limit
        for first, last in ((39, 48), (49, 57)):
            self.assertLess(len(self.check_range(first, last).encode()), 1_000_000)

    def test_range_of_one_equals_single(self):
        self.assertEqual(render('45-45'), render('45'))

    def test_bad_ranges_refused(self):
        for arg in ('36', '48-39', '39-99', 'x'):
            with tempfile.TemporaryDirectory() as d:
                r = subprocess.run([sys.executable, str(RENDER), arg, str(Path(d)/'u.sql')], capture_output=True, text=True)
                self.assertNotEqual(r.returncode, 0, arg); self.assertFalse((Path(d)/'u.sql').exists(), arg)

class DeployWorkflow(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text()
        self.code = '\n'.join(l.split(' #')[0] for l in self.text.splitlines() if not l.lstrip().startswith('#'))

    def test_manual_dispatch_only(self):
        on = re.search(r'^on:\n((?:  .*\n|\n)+?)(?=^\S)', self.code, re.M).group(1)
        self.assertEqual(re.findall(r'^  (\w+):', on, re.M), ['workflow_dispatch'])
        for word in ('push', 'pull_request', 'pull_request_target', 'schedule', 'workflow_run', 'workflow_call',
                     'repository_dispatch', 'cron'):
            self.assertNotRegex(self.code, rf'\b{word}\b\s*:', word)   # no trigger key anywhere
        self.assertNotRegex(self.code, r'\bcron\b', 'cron')

    def test_one_worker_one_account(self):
        self.assertEqual(set(re.findall(r'core10-[a-z0-9-]+', self.code)), {'core10-erp-dev-owner-preview'})
        self.assertNotRegex(self.code, r'--name\s+(?!core10-erp-dev-owner-preview)')
        self.assertNotRegex(self.code, r'wrangler (?!deploy|rollback|--version)\S+')   # no secret/route/domain/kv/d1 commands

    def test_deploy_keeps_dashboard_settings(self):
        cfg = (root/'deploy/worker/wrangler.jsonc').read_text()
        self.assertIn('"keep_vars": true', cfg)
        self.assertNotRegex(cfg, r'"(routes|route|vars|kv_namespaces|d1_databases|r2_buckets|services|triggers)"\s*:')

    def test_canonical_head_and_exact_ci(self):
        for needle in ('test "$GITHUB_REF" = refs/heads/ccr-8b686ba2-vitt45', 'test "$GITHUB_SHA" = "$COMMIT"',
                       'git/ref/heads/ccr-8b686ba2-vitt45', 'actions/workflows/b01.yml/runs?head_sha=$COMMIT',
                       'test "$GITHUB_REPOSITORY_ID" = 1482333914'):
            self.assertIn(needle, self.code)

    def test_token_only_where_needed(self):
        uses = [m.start() for m in re.finditer(r'secrets\.CLOUDFLARE_API_TOKEN', self.code)]
        self.assertEqual(len(uses), 2)
        self.assertEqual(re.findall(r'secrets\.(\w+)', self.code), ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_TOKEN'])
        steps = re.split(r'\n      - name: ', self.code)
        holders = [s.split('\n')[0] for s in steps if 'secrets.CLOUDFLARE_API_TOKEN' in s]
        self.assertEqual(holders, ['Deploy core10-erp-dev-owner-preview', 'Roll back core10-erp-dev-owner-preview'])
        self.assertIn('persist-credentials: false', self.code)
        self.assertRegex(self.code, r'permissions:\n  contents: read\n  actions: read\n')

    def test_rollback_needs_recorded_version(self):
        self.assertIn("[[ \"$VERSION_ID\" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]", self.code)
        self.assertIn('npx wrangler rollback "$VERSION_ID" --name core10-erp-dev-owner-preview', self.code)

    def test_hashes_and_version_printed(self):
        for needle in ('node build-assets.mjs', 'npx wrangler deploy --dry-run --outdir dist', 'sha256sum dist/worker.js',
                       'WRANGLER_OUTPUT_FILE_PATH', 'version_id', 'cmp dist/worker.js deployed/worker.js'):
            self.assertIn(needle, self.code)

if __name__ == '__main__':
    unittest.main()
