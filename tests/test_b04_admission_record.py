"""B04 admission record under the MC04 final ruling 2026-12-11 (MC04-FINAL-B03EXIT-B04-20261211) section 4.

Reads governance/B04.json and governance/B03.json at HEAD (stdlib only, no database). Checks that the admission acknowledges the B03
legacy scoped technical exit and every catch-up obligation, that the global TR admission block became the writer-local C029 record, that
the per-command synthetic-positive / UI / OA plan covers every command without claiming a PASS, and that the A6 / A7 records carry this
ruling, both standing decisions, the DEMO marker and the scoped preview rule. It admits nothing."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import package_gate  # noqa: E402

FINAL_RULING = 'https://drive.google.com/file/d/1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI/view'


def head_json(path):
    return json.loads(subprocess.run(['git', 'show', 'HEAD:' + path], cwd=ROOT, check=True, capture_output=True, text=True).stdout)


class B04AdmissionRecord(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = head_json('governance/B04.json')
        cls.adm = cls.doc['package_gate']['admission']
        cls.b03 = head_json('governance/B03.json')['package_gate']['exit_receipt']

    def test_acknowledges_the_legacy_transition_and_every_obligation(self):
        ack = self.adm['predecessor_transition']
        self.assertEqual(sorted(ack), ['B03'])
        self.assertEqual(ack['B03']['receipt_scope'], 'LEGACY_SCOPED_TECHNICAL_EXIT')
        self.assertEqual(ack['B03']['receipt_sha256'], package_gate.LEGACY_TECHNICAL_EXITS['B03']['receipt_sha256'])
        self.assertEqual(ack['B03']['catch_up_obligations'], [o['id'] for o in self.b03['predecessor_bridge']['catch_up_obligations']])

    def test_not_admitted_by_this_record(self):
        self.assertEqual(self.doc['status'], 'NOT_ADMITTED')
        self.assertNotIn('admission_receipt', self.doc)

    def test_a6_ruling_and_standing_decisions(self):
        v = self.adm['owner_decision_verification']
        self.assertEqual((v['ruling'], v['verified_by'], v['scope']), (FINAL_RULING, 'MC04', 'B04 synthetic package admission'))
        self.assertEqual(v['standing_decisions'], ['C10-OWNER-STANDING-2026-12-08-70361b8e188f', 'CR-OWNER-SYNTHETIC-COMPLETE-20261211'])
        self.assertEqual(v['combined_verification']['record'], 'MC04-FINAL-B03EXIT-B04-20261211')
        self.assertTrue(v['prior_ruling'].startswith('https://drive.google.com/file/d/1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY'))

    def test_c029_is_writer_local_and_tr_not_claimed(self):
        c = self.adm['carried_records']['C029#B04-part']
        self.assertEqual(c['state'], 'HELD')
        self.assertIn('Writer-local', c['re_entry'])
        self.assertIn('none PASS', c['reason'])
        self.assertTrue(any(e.startswith('superseded wording (kept): reason: ') for e in c['evidence']))
        self.assertEqual(self.adm['carried_records']['C029']['state'], 'HELD')
        bl = self.doc['admission_blockers_not_detected_by_the_gate']
        self.assertTrue(bl['TR-01..TR-08'].startswith('Superseded as an admission blocker'))
        self.assertTrue(bl['B03_EXIT_RECEIPT'].startswith('MET:') and bl['MC04_COMBINED_VERIFICATION'].startswith('MET:'))

    def test_every_command_has_a_plan_and_none_claims_pass(self):
        plan = self.doc['synthetic_completion_plan']['commands']
        self.assertEqual(sorted(plan), sorted(self.adm['command_tests']))
        self.assertEqual(len(plan), 79)
        for cmd, e in plan.items():
            self.assertEqual(e['classification'], 'BUILD-NOW', cmd)
            self.assertTrue(e['synthetic_positive'].startswith('PLANNED'), cmd)
            self.assertNotIn('PASS', json.dumps(e).replace('no PASS', ''), cmd)
            self.assertRegex(e['ui'], r'^UI-B04-S(1[0-2]|[1-9])$', cmd)
            self.assertEqual(e['ui'], 'UI-B04-' + e['slice'], cmd)
            self.assertTrue(all(x.startswith('OA-R') for x in e['oa_subchecks']) or e['oa_subchecks'] == ['none (software complete without a real dependency)'], cmd)
        for cmd in ('RecordDisposition', 'OpenRecall', 'PackStock', 'TraceLotGenealogy'):
            self.assertIn('tr_gate', plan[cmd], cmd)

    def test_a7_demo_marker_and_preview(self):
        dp = self.doc['demo_and_preview']
        self.assertTrue(dp['demo_marker'].startswith('DEMO-ENV-r1'))
        self.assertIn('core10-erp-dev-owner-preview', dp['preview'])
        self.assertIn('previews_enabled false', dp['preview'])
        self.assertEqual(set(self.adm['mandatory_controls'].values()), {'ON'})
        self.assertEqual(self.adm['authorized_schedules'], {})

    def test_counts_preserved(self):
        c = self.doc['counts']
        self.assertEqual((c['tables'], c['commands'], c['forward_fk_edges'], c['forward_fk_held'], c['forward_fk_closed_optional'], c['carried_due'],
                          c['carried_from_b03_verbatim'], c['carried_new_b04'], c['held_contracts'], c['workflows'], c['earlier_parents']),
                         (136, 79, 31, 20, 11, 184, 137, 47, 13, 15, 22))
        self.assertEqual(len(self.adm['carried_records']), 184)
        self.assertEqual(len(self.adm['forward_fk_dispositions']), 31)

    def test_gate_admission_b04_passes_at_head(self):
        r = subprocess.run([sys.executable, 'tools/package_gate.py', 'admission', 'B04'], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout[-800:])


if __name__ == '__main__':
    unittest.main()
