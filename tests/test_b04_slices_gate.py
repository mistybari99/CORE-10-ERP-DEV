"""Strict gate of the receipt section b04_slices_postgres in tools/b02_gates.py (B04 slices from 067; Owner instruction 2026-12-11 17:58
item 3), in the mutation style of tests/test_b02_gates.py on the shared fixture tests/fixtures/b02_receipt_valid.json. Stdlib only; a
missing, failed, downgraded, dropped or unlisted case, a key-set change or a NOT_RUN case without a named re-entry must be refused."""
import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class B04SlicesReceiptGate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(ROOT / 'tools'))
        import b02_gates
        cls.gates = b02_gates
        cls.valid = json.loads((ROOT / 'tests/fixtures/b02_receipt_valid.json').read_text())

    def rejects(self, fn):
        r = copy.deepcopy(self.valid); fn(r)
        with self.assertRaises(ValueError):
            self.gates.validate(r)

    def first_case(self, suite, status='PASS'):
        return next(c for c, v in sorted(self.valid['b04_slices_postgres']['b04_%s_cases' % suite].items()) if v == status)

    def test_b04_valid_fixture_passes(self): self.assertTrue(self.gates.validate(self.valid))
    def test_b04_gate_registered(self): self.assertIn('b04_slices_postgres', self.gates.SPEC)
    def test_b04_suites_pinned(self): self.assertEqual(self.gates.B04_SUITES, ('s1', 's2', 's3'))
    def test_b04_gate_absent(self): self.rejects(lambda r: r.pop('b04_slices_postgres'))
    def test_b04_suite_not_pass(self): self.rejects(lambda r: r['b04_slices_postgres'].__setitem__('b04_s1_postgres', 'fail'))
    def test_b04_missing_key(self): self.rejects(lambda r: r['b04_slices_postgres'].pop('b04_s1_cases'))
    def test_b04_extra_key(self): self.rejects(lambda r: r['b04_slices_postgres'].__setitem__('b04_s9_postgres', 'pass'))
    def test_b04_failed_case(self): self.rejects(lambda r: r['b04_slices_postgres']['b04_s1_cases'].__setitem__(self.first_case('s1'), 'FAIL'))
    def test_b04_dropped_case(self): self.rejects(lambda r: r['b04_slices_postgres']['b04_s1_cases'].pop(self.first_case('s1')))
    def test_b04_unlisted_case(self): self.rejects(lambda r: r['b04_slices_postgres']['b04_s1_cases'].__setitem__('F-99', 'PASS'))
    def test_b04_pass_downgraded(self):
        c = self.first_case('s1')
        def f(r):
            r['b04_slices_postgres']['b04_s1_cases'][c] = 'NOT_RUN'; r['b04_slices_postgres']['b04_s1_not_run'][c] = ['later']
        self.rejects(f)
    def test_b04_not_run_without_reentry(self):
        c = self.first_case('s1', 'NOT_RUN')
        self.rejects(lambda r: r['b04_slices_postgres']['b04_s1_not_run'].__setitem__(c, []))
    def test_b04_not_run_keys_differ(self): self.rejects(lambda r: r['b04_slices_postgres']['b04_s1_not_run'].__setitem__(self.first_case('s1'), ['x']))
    def test_b04_k3_owner(self):
        gov = json.loads((ROOT / 'governance/B02.json').read_text())
        self.assertEqual(gov['thread_contracts']['K-3']['migrations'].get('067'), 'B04-S1')
        self.assertEqual(gov['thread_contracts']['K-3']['migrations'].get('068'), 'B04-S2')
        self.assertEqual(gov['thread_contracts']['K-3']['migrations'].get('069'), 'B04-S3')



class B04SchemasCovered(unittest.TestCase):
    """Every schema a B04 migration (from 067) creates is inside the shared restore owner/ACL/RLS census of tests/postgres.py and every
    core-schema list of deploy/release-check.py and deploy/supabase/fingerprint.sql, so a dump/restore or release rehearsal that loses
    its ownership, ACL or forced RLS fails (review of 068 round 1, SHOULD-1: fin was missing from the census)."""
    def test_b04_schemas_in_every_core_list(self):
        import re
        created = set()
        for m in sorted((ROOT / 'migrations').glob('*.sql')):
            if int(m.name[:3]) >= 67:
                text = m.read_text(encoding='utf-8')
                found = set(n.lower() for n in re.findall(r'(?i)\bCREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([A-Za-z_][A-Za-z0-9_]*)"?', text))
                # a schema created any other way (EXECUTE, quoted dynamic name) must not slip past this test
                self.assertEqual(len(re.findall(r'(?i)CREATE\s+SCHEMA', text)), len(re.findall(r'(?i)\bCREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?"?[A-Za-z_]', text)), m.name)
                created |= found
        self.assertIn('fin', created)
        pg = (ROOT / 'tests/postgres.py').read_text(encoding='utf-8')
        census = pg[pg.index('owner_census = """'):pg.index('def restricted_restore(')]
        lists = re.findall(r"nspname IN \(([^)]*)\)", census)
        self.assertEqual(len(lists), 2)
        rc = (ROOT / 'deploy/release-check.py').read_text(encoding='utf-8') + (ROOT / 'deploy/supabase/fingerprint.sql').read_text(encoding='utf-8')
        rc_lists = [l for l in re.findall(r"\(('foundation'[^)]*|'api','aud'[^)]*)\)", rc)]
        self.assertEqual(len(rc_lists), 8)   # 7 in release-check.py + 1 in fingerprint.sql; a new core-schema list is added here explicitly
        self.assertEqual(len(re.findall(r"'sim','rpt','mdm'", rc)), 8, 'a core-schema list outside the recognised shapes')
        for schema in sorted(created):
            for l in lists:
                self.assertIn("'%s'" % schema, l, 'tests/postgres.py owner_census misses ' + schema)
            for l in rc_lists:
                self.assertIn("'%s'" % schema, l, 'a release-check core-schema list misses ' + schema)


if __name__ == '__main__':
    unittest.main()
