"""B03 exit record: the MC04 combined ruling (CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11) section 1 scoped proofs.

Reads governance/B03.json and the migrations from the committed HEAD (git show HEAD:<path>), like tools/package_gate.py, and checks that
package_gate.exit.scoped_proofs carries every required proof and that the proofs agree with the repository:
  C014  every table created by migrations 058-064 is listed with its migration and line;
  C017  every function defined in migrations 058-064 is listed, and every table it writes directly;
  C022  every foreign key declared in migrations 058-064 is listed;
  C008  the 16 B03 commands and all 64 routed B03 acceptance IDs are present;
  evidence_manifest  the sha256 of each B03 suite file equals the file at HEAD and every case has PASS or NOT_RUN;
and that open_exit_blockers marks a scoped proof DELIVERED only when the proof is present, while the exit-head CI and the combined MC04
verification stay OPEN and package_exit / exit_receipt stay unset. Records only; admits nothing. Stdlib only.
"""
import hashlib
import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SLICES = ('058', '059', '060', '061', '062', '063', '064')
REQUIRED = ('C007', 'C008', 'C009_C016_C018', 'C014', 'C017', 'C022', 'no_loss_trace', 'fe_matrix', 'evidence_manifest')
SUITES = ('tests/b03-s1-postgres.mjs', 'tests/b03-s1r-postgres.mjs', 'tests/b03-s2-postgres.mjs', 'tests/b03-s3a-postgres.mjs',
          'tests/b03-s3b-postgres.mjs', 'tests/b03-s4-postgres.mjs', 'tests/b03-s5-postgres.mjs', 'tests/b03-exit-postgres.mjs')
COMMANDS = ('ApproveOpening', 'CaptureOccurrence', 'OpenEvidenceIntent', 'PublishConversion', 'PublishFormVersion', 'PublishMasterAttribute',
            'RegisterBarcode', 'RegisterEvidenceArtifact', 'RegisterIdentityCrosswalk', 'RegisterItem', 'RegisterParty', 'RegisterPartyContact',
            'ReplayEnvelope', 'ResolveDuplicate', 'RetireMasterIdentity', 'StageOpening')


def git(*args, binary=False):
    out = subprocess.run(['git', '-C', str(ROOT), *args], capture_output=True, check=True)
    return out.stdout if binary else out.stdout.decode('utf-8')


def head_file(path, binary=False):
    return git('show', 'HEAD:' + path, binary=binary)


def slice_migrations():
    names = [n for n in git('ls-tree', '--name-only', 'HEAD', 'migrations/').split() if re.match(r'migrations/(\d{3})_', n)]
    return [n for n in names if n.split('/')[1][:3] in SLICES]


def strip_comments(s):
    s = re.sub(r'/\*.*?\*/', ' ', s, flags=re.S)
    return re.sub(r'--[^\n]*', '', s)


def created_tables(text):
    return {m.group(1).lower() for m in re.finditer(r'^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(',
                                                     strip_comments(text), re.I | re.M)}


def defined_functions(text):
    return {m.group(1).lower() for m in re.finditer(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(',
                                                     strip_comments(text), re.I)}


def reference_count(text):
    return len(re.findall(r'\bREFERENCES\s+[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*', strip_comments(text), re.I))


class B03ExitScopedProofs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads(head_file('governance/B03.json'))
        cls.exit = cls.doc['package_gate']['exit']
        cls.proofs = cls.exit.get('scoped_proofs')
        cls.migrations = {n: head_file(n) for n in slice_migrations()}

    def test_00_never_exited_or_admitted_by_this_record(self):
        self.assertIsNot(self.doc.get('package_exit'), True)
        self.assertNotIn('exit_receipt', self.doc['package_gate'])
        self.assertEqual(self.doc.get('status'), 'ADMITTED')

    def test_01_every_scoped_proof_is_present(self):
        self.assertIsInstance(self.proofs, dict, 'package_gate.exit.scoped_proofs is missing')
        missing = [k for k in REQUIRED if not isinstance(self.proofs.get(k), dict) or not self.proofs[k]]
        self.assertEqual(missing, [], 'scoped proofs missing: %s' % missing)
        for k in REQUIRED:
            p = self.proofs[k]
            self.assertTrue(p.get('method') and p.get('summary'), k + ' has no method or summary')
            for src in p.get('sources', []):
                self.assertRegex(src.get('sha256', ''), r'^[0-9a-f]{64}$', k + ' source without sha256')

    def test_02_C014_every_created_table(self):
        self.assertEqual(len(self.migrations), 7)
        created = set().union(*(created_tables(t) for t in self.migrations.values()))
        rows = {r['table']: r for r in self.proofs['C014']['rows']}
        self.assertEqual(sorted(created - set(rows)), [], 'C014 misses tables created by 058-064')
        for t in created:
            self.assertIn(rows[t]['migration'], self.migrations, t)
            self.assertIsInstance(rows[t]['line'], int, t)
            self.assertTrue(rows[t].get('master_layer') or rows[t].get('support_table'), t + ' has neither a Master layer nor a support listing')

    def test_03_C017_every_function_and_direct_write(self):
        defined = set().union(*(defined_functions(t) for t in self.migrations.values()))
        rows = {r['function']: r for r in self.proofs['C017']['rows']}
        self.assertEqual(sorted(defined - set(rows)), [], 'C017 misses functions defined in 058-064')
        for f, r in rows.items():
            for t, kinds in r['writes'].items():
                self.assertTrue(kinds and r['target_owner'].get(t), '%s writes %s without a native owner' % (f, t))
            if r.get('k3_cross_package_write'):
                self.assertTrue(r.get('k3_disposition'), f + ' writes another package table without a disposition')

    def test_04_C022_every_foreign_key(self):
        declared = sum(reference_count(t) for t in self.migrations.values())
        rows = self.proofs['C022']['rows']
        self.assertEqual(len(rows), declared, 'C022 lists %d FKs, the migrations declare %d' % (len(rows), declared))
        self.assertTrue(all(r['migration'] in self.migrations and r['target'] for r in rows))
        self.assertRegex(self.proofs['C022']['restored_census'], r'^0/\d+$')

    def test_05_C008_commands_and_acceptance_ids(self):
        rows = {r['action']: r for r in self.proofs['C008']['rows']}
        self.assertEqual(sorted(rows), sorted(COMMANDS))
        ids = {i for r in rows.values() for i in r['acceptance_ids']}
        self.assertEqual(len(ids), 64, 'expected the 64 routed B03 acceptance IDs')
        for r in rows.values():
            self.assertIn(r['state'], ('EVIDENCED', 'HELD', 'NOT_ROUTED'))
            self.assertTrue(r['version'])
        den = self.proofs['C008']['denominators']
        self.assertEqual((den['current']['acceptance_rows'], den['current']['base_commands']), (651, 310))
        self.assertEqual((den['historical']['source_cases'], den['historical']['candidate_actions']), (520, 268))

    def test_06_evidence_manifest_hashes_and_cases(self):
        man = self.proofs['evidence_manifest']
        files = {s['file']: s for s in man['suites']}
        self.assertEqual(sorted(files), sorted(SUITES))
        for f, s in files.items():
            self.assertEqual(s['sha256'], hashlib.sha256(head_file(f, binary=True)).hexdigest(), f + ' changed since the manifest')
            self.assertTrue(s['cases'], f + ' has no per-case outcome')
            self.assertTrue(all(v in ('PASS', 'NOT_RUN') for v in s['cases'].values()), f)
        self.assertEqual(man['exit_head_ci'], 'PENDING')

    def test_07_other_proofs_have_rows(self):
        self.assertEqual(len(self.proofs['C007']['rows']), 6)
        self.assertEqual(len(self.proofs['C009_C016_C018']['dod_rows']), 25)
        nl = self.proofs['no_loss_trace']
        self.assertEqual((len(nl['EN']), len(nl['X']), len(nl['NE']), nl['item_rows_total']), (75, 16, 21, 612))
        self.assertTrue(self.proofs['fe_matrix']['rows'])

    def test_08_blockers_follow_the_proofs(self):
        blk = self.exit['open_exit_blockers']
        for k in ('EXIT_HEAD_CI', 'MC04_COMBINED_VERIFICATION'):
            self.assertEqual(blk[k]['state'], 'OPEN', k)
        for k, b in blk.items():
            if b['state'] == 'DELIVERED':
                key = b['proof_location'].split('scoped_proofs.')[-1].split(' ')[0]
                self.assertIn(key, self.proofs, k + ' marked DELIVERED without its proof')


if __name__ == '__main__':
    unittest.main()
