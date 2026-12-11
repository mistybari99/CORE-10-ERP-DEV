"""B04 admission record under the MC04 final ruling 2026-12-11 (MC04-FINAL-B03EXIT-B04-20261211) section 4.

Reads governance/B04.json, governance/B03.json and governance/B03-PRE-B04-E2-TR.json at HEAD (stdlib only, no database). Checks that the
admission acknowledges the B03 legacy scoped technical exit (merged, not a candidate) and every catch-up obligation, that the global TR
admission block became the writer-local C029 record with the true TR statuses, that the per-command synthetic-positive / UI / OA / due plan
matches ruling section 6 for every one of the 79 commands and the 13 held contracts without claiming a PASS, and that the A6 / A7 records
carry this ruling, both standing decisions, the verified source, the DEMO marker properties and the scoped preview rule. It admits nothing."""
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import package_gate  # noqa: E402

FINAL_RULING = 'https://drive.google.com/file/d/1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI/view'
NONE_OA = 'none: no REAL-ONLY dependency (no OA subcheck)'

# Ruling section 6: the owning slice of each of the 79 command refs.
SLICES = {
    'S1': ['PostJournal', 'PublishChartOfAccounts', 'PublishFXRate', 'ReverseJournal'],
    'S2': ['ClosePeriod', 'ReopenPeriod'],
    'S3': ['AllocateOpenItem', 'RecognizeReceivable', 'ReverseTenderAllocation'],
    'S4': ['ReleaseReservation', 'ReserveStock', 'ReverseStockMovement'],
    'S5': ['ApproveCountAdjustment', 'ConfirmReceipt', 'DispatchStock', 'IssueStock', 'MoveStockWithinSite', 'RecordCount'],
    'S6': ['ApproveFEFOException', 'CloseRecall', 'ExtendRecallScope', 'OpenRecall', 'PackStock', 'PlaceQualityHold', 'PrepareRecallTraceSnapshot',
           'RecordDisposition', 'RecordInspection', 'RecordRecallDisposition', 'ReleaseQuality', 'TraceLotGenealogy', 'ValidateMaterialCompatibility'],
    'S7': ['ApproveSupplierQualification', 'AuthorizePurchase', 'CertifyGrowerDelivery', 'ClosePurchaseOrder', 'MatchSupplierInvoice', 'PublishRFQ',
           'RecognizeSupplierCreditNote', 'RecordPurchaseRequest', 'RecordReceiptEvidence', 'RecordSupplierQuote', 'RecordTradeDocument',
           'RegisterNonInvoiceSupplierCreditBasis', 'RegisterTradeShipment', 'ResolveAdvance', 'ReturnSupplierGoods'],
    'S8': ['ManageCashShift', 'RecordCashHandover', 'RecordCashTender', 'RecordManualBankTender', 'RecordPayrollPayment', 'RecordVerifiedCapture',
           'ResolveDiversion', 'ReversePayrollPayment'],
    'S9': ['AuthorizeRefund', 'ImportBankStatement', 'MatchBankStatement', 'MatchSettlement', 'RecordVerifiedRefund', 'SplitTender'],
    'S10': ['AllocateCost', 'AllocateLandedCost', 'ExecutePeriodAllocationSlot', 'PublishPeriodAllocationSchedule'],
    'S11': ['ApproveFundingPlan', 'AssignRestrictedFund', 'CloseRestrictedFund', 'PublishBudget', 'PublishCreditPolicy', 'RegisterBankInstrument',
            'ReleaseCommitment', 'ReserveHeadroom', 'ValidateRestrictedSpend'],
    'S12': ['DefineConsolidationPerimeter', 'GenerateConsolidatedClose', 'MatchIntercompany', 'PrepareAssetEffectBasis', 'PublishAssetBookVersion',
            'RecognizeAssetEffect'],
}
SLICE_OF = {c: s for s, cs in SLICES.items() for c in cs}
# Ruling section 6 real-only portions per slice (R2 S8 signing, R6 S10 live scheduler), narrowed per command where the slice set names a
# dependency the command does not have (review round 1 F9).
SLICE_OA = {'S1': ['OA-R1', 'OA-R3', 'OA-R5', 'OA-R7'], 'S2': [NONE_OA], 'S3': ['OA-R3', 'OA-R5'], 'S4': [NONE_OA], 'S5': [NONE_OA],
            'S6': ['OA-R1', 'OA-R4', 'OA-R5', 'OA-R7'], 'S7': ['OA-R1', 'OA-R3', 'OA-R4', 'OA-R5'], 'S8': ['OA-R2', 'OA-R3', 'OA-R4', 'OA-R5'],
            'S9': ['OA-R3', 'OA-R4', 'OA-R5'], 'S10': ['OA-R6'], 'S11': ['OA-R3', 'OA-R4', 'OA-R5', 'OA-R7'], 'S12': ['OA-R1', 'OA-R3', 'OA-R5', 'OA-R7']}
OA_OVERRIDE = {'PublishChartOfAccounts': ['OA-R1', 'OA-R5', 'OA-R7'],
               'ManageCashShift': ['OA-R3', 'OA-R5'], 'RecordCashHandover': ['OA-R3', 'OA-R5'], 'RecordCashTender': ['OA-R3', 'OA-R5'],
               'RecordManualBankTender': ['OA-R3', 'OA-R5'], 'ResolveDiversion': ['OA-R3', 'OA-R5'],
               'AllocateCost': [NONE_OA], 'AllocateLandedCost': [NONE_OA]}
# Ruling section 3 / 6: writer-local TR gate on every S6 writer and on the S4 / S5 / S7 stock paths (explicitly eligible untracked only).
TR_GATED = set(SLICES['S6']) | set(SLICES['S4']) | set(SLICES['S5']) | {'ReturnSupplierGoods', 'RecordReceiptEvidence'}
UNTRACKED_ONLY = TR_GATED - set(SLICES['S6'])
LATER_PARENT = {'ApproveFEFOException': 'B05', 'CloseRecall': 'B05', 'ExtendRecallScope': 'B05', 'RecordRecallDisposition': 'B05',
                'CertifyGrowerDelivery': 'B07', 'RecordTradeDocument': 'B07', 'RegisterTradeShipment': 'B07', 'ResolveAdvance': 'B06',
                'RecordPayrollPayment': 'B06', 'ReversePayrollPayment': 'B06', 'RecordVerifiedCapture': 'B08', 'AuthorizeRefund': 'B05',
                'RecordVerifiedRefund': 'B05', 'SplitTender': 'B05', 'AllocateLandedCost': 'B07', 'ApproveFundingPlan': 'B07',
                'AssignRestrictedFund': 'B07', 'CloseRestrictedFund': 'B07', 'ValidateRestrictedSpend': 'B07', 'PrepareAssetEffectBasis': 'B06',
                'PublishAssetBookVersion': 'B06', 'RecognizeAssetEffect': 'B06'}
# Ruling section 6 orderings inside B04 (the due trigger names its predecessor).
DUE_NAMES = {'AllocateOpenItem': 'S8', 'ReverseTenderAllocation': 'S8', 'ReserveStock': 'C21 / C22', 'ReleaseReservation': 'C21 / C22',
             'ReverseStockMovement': 'C21 / C22', 'AuthorizePurchase': 'S11', 'ClosePeriod': 'S9', 'ReopenPeriod': 'S9', 'PublishFXRate': 'C299',
             'DefineConsolidationPerimeter': 'DEF-B02-01', 'GenerateConsolidatedClose': 'DEF-B02-01', 'MatchIntercompany': 'DEF-B02-01',
             'MatchSettlement': 'S8', 'RecordDisposition': 'TR-D'}
UI_OVERRIDE = {'RecordPayrollPayment': 'UI-B04-S9', 'ReversePayrollPayment': 'UI-B04-S9'}
# Ruling section 6: the owner slice of each held-contract successor.
HELD_OWNER = {'AttributeVerifiedRefundRemainder@0.24r-held-direct': ('S9', 'B05'),
              'CorrectVerifiedRefundAttribution@0.26r-held-direct-response-normalized': ('S9', 'B05'),
              'CertifyFinancialSourceLine@0.24r-held-direct': ('S12', 'B06 / B07'),
              'CorrectFinancialSourceAttribution@0.26r-held-direct-response-normalized': ('S12', 'B06 / B07'),
              'CloseRecall@0.24r-held-direct': ('S6', 'B05'), 'ExtendRecallScope@0.24r-held-direct': ('S6', 'B05'),
              'RecordRecallDisposition@0.24r-held-direct': ('S6', 'B05'),
              'CorrectProcurementSpendAttribution@0.26r-held-direct-response-normalized': ('S11', 'S7'),
              'PrepareSupplierClaimRecognitionBasis@0.26r-held-direct-response-normalized': ('S7', 'S12'),
              'RecordSupplierClaimEvidence@0.26r-held-direct-response-normalized': ('S7', 'S12'),
              'RecognizeCertifiedSupplierClaim@0.26r-held-direct-response-normalized': ('S7', 'S12'),
              'PublishAssetDepreciationSlot@0.24r-held-direct': ('S12', 'B06'),
              'PublishVerifiedShipmentManifest@0.24r-held-direct': ('S7', 'B07')}
MARKER = {'name': 'DEMO-ENV-r1', 'environment_kind': 'DEMO', 'synthetic_scope': True, 'production_allowed': False, 'outbound_allowed': False,
          'operational_activation': False, 'default': 'DENY'}
PASS_WORD = re.compile(r'\bpass(es|ed|_synthetic)?\b', re.I)


def head_json(path):
    return json.loads(subprocess.run(['git', 'show', 'HEAD:' + path], cwd=ROOT, check=True, capture_output=True, text=True).stdout)


def git_ok(*args):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True).returncode == 0


def no_pass_claim(text, allowed=()):
    for a in allowed:
        text = text.replace(a, '')
    return PASS_WORD.findall(text) == []


class B04AdmissionRecord(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = head_json('governance/B04.json')
        cls.adm = cls.doc['package_gate']['admission']
        cls.b03 = head_json('governance/B03.json')['package_gate']['exit_receipt']
        cls.tr = head_json('governance/B03-PRE-B04-E2-TR.json')['tr']['items']
        cls.plan = cls.doc['synthetic_completion_plan']
        cls.blockers = cls.doc['admission_blockers_not_detected_by_the_gate']

    def test_acknowledges_the_legacy_transition_and_every_obligation(self):
        ack = self.adm['predecessor_transition']
        self.assertEqual(sorted(ack), ['B03'])
        self.assertEqual(ack['B03']['receipt_scope'], 'LEGACY_SCOPED_TECHNICAL_EXIT')
        self.assertEqual(ack['B03']['receipt_sha256'], package_gate.LEGACY_TECHNICAL_EXITS['B03']['receipt_sha256'])
        self.assertEqual(ack['B03']['catch_up_obligations'], [o['id'] for o in self.b03['predecessor_bridge']['catch_up_obligations']])

    def test_b03_receipt_is_merged_not_a_candidate(self):
        # review round 1 MUST-1: MET only with the pure merge commit of the receipt PR, an ancestor of this head on the canonical line
        text = self.blockers['B03_EXIT_RECEIPT']
        m = re.match(r'MET: merged by PR #60 at ([0-9a-f]{40}) ', text)
        self.assertTrue(m, text)
        merge = m.group(1)
        self.assertTrue(git_ok('merge-base', '--is-ancestor', merge, 'HEAD'), merge)
        shown = subprocess.run(['git', 'show', merge + ':governance/B03.json'], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        self.assertEqual(package_gate.snapshot_digest(json.loads(shown)['package_gate']['exit_receipt']),
                         package_gate.LEGACY_TECHNICAL_EXITS['B03']['receipt_sha256'])
        self.assertIn('Superseded wording (kept): ', text)

    def test_not_admitted_by_this_record(self):
        self.assertEqual(self.doc['status'], 'NOT_ADMITTED')
        self.assertNotIn('admission_receipt', self.doc)

    def test_note_keeps_migration_numbers_provisional(self):
        # review round 1 MUST-2: 067-078 are provisional; 067 is not reserved (ruling section 4)
        note = self.doc['note']
        self.assertIn('B04 migration numbers 067-078 are provisional', note)
        self.assertIn('067 is not reserved', note)
        self.assertNotIn('B04 migration numbers start at 067, assigned', note)

    def test_a6_ruling_standing_decisions_and_verified_source(self):
        v = self.adm['owner_decision_verification']
        self.assertEqual((v['ruling'], v['verified_by'], v['scope']), (FINAL_RULING, 'MC04', 'B04 synthetic package admission'))
        self.assertEqual(v['standing_decisions'], ['C10-OWNER-STANDING-2026-12-08-70361b8e188f', 'CR-OWNER-SYNTHETIC-COMPLETE-20261211'])
        cv = v['combined_verification']
        self.assertEqual(cv['record'], 'MC04-FINAL-B03EXIT-B04-20261211')
        for word in ('conditional', 'NOT YET VERIFIED', 'NOT PASS', 'not reused'):
            self.assertIn(word, cv['verdict'], word)
        self.assertEqual(cv['verified_source'], {'canonical': '565850d628c1948a4f2056575c8f5cab0e181e8c', 'tree': '8a6bbab951c5a046ed6137e9d2f7d25baf121ac0',
                                                 'ci_run': 48690976456, 'ci_job': 149665968900})
        self.assertTrue(cv['owner_vote'].startswith('none'))
        self.assertRegex(self.doc['basis']['final_ruling_sha256_text_export'], r'^[0-9a-f]{64}$')
        self.assertTrue(v['prior_ruling'].startswith('https://drive.google.com/file/d/1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY'))

    def test_c029_is_writer_local_with_the_true_tr_statuses(self):
        c = self.adm['carried_records']['C029#B04-part']
        self.assertEqual(c['state'], 'HELD')
        self.assertIn('Writer-local', c['re_entry'])
        for cmd in sorted(UNTRACKED_ONLY):
            self.assertIn(cmd, c['re_entry'], cmd)
        m = re.search(r'Current TR statuses: (.*?) \(none PASS\)\.', c['reason'])
        self.assertTrue(m, c['reason'])
        quoted = dict(x.split(' ', 1) for x in m.group(1).split(', '))
        self.assertEqual(quoted, {k: v['status'].split(' ')[0] for k, v in self.tr.items()})
        self.assertTrue(no_pass_claim(c['reason'], ('(TR-A..TR-D, TR-01..TR-08 PASS_SYNTHETIC)', '(none PASS)')), c['reason'])
        self.assertTrue(any(e.startswith('superseded wording (kept): reason: ') for e in c['evidence']))
        carried = self.adm['carried_records']['C029']
        self.assertEqual(carried['state'], 'HELD')
        self.assertTrue(any('C029#B04-part' in e and FINAL_RULING + '#3' in e and e.startswith('superseded for B04 admission') for e in carried['evidence']))

    def test_blockers_reconciled_and_history_kept(self):
        bl = self.blockers
        self.assertTrue(bl['TR-01..TR-08'].startswith('Superseded as an admission blocker'))
        self.assertTrue(no_pass_claim(bl['TR-01..TR-08'].split(' Superseded wording (kept): ')[0], ('No TR item is PASS',)), bl['TR-01..TR-08'])
        for k in ('TR-01..TR-08', 'B03_EXIT_RECEIPT', 'MC04_COMBINED_VERIFICATION'):
            self.assertIn(' Superseded wording (kept): ', bl[k], k)
        self.assertTrue(bl['MC04_COMBINED_VERIFICATION'].startswith('MET:'))
        self.assertIn('conditional', bl['MC04_COMBINED_VERIFICATION'])
        self.assertIn('Not an admission blocker under the MC04 final ruling', bl['B03-PRE-B04-E2-TR'])
        for word in ('strict PG17', 'exit B02', 'exit B03', 'admission B04', 'mandatory', 'exact-head CI', 'tree equality', 'pure merge'):
            self.assertIn(word, bl['INDEPENDENT_REVIEW_AND_EXACT_HEAD_CI'], word)

    def test_every_command_matches_ruling_section_6(self):
        cmds = self.plan['commands']
        self.assertEqual(sorted(cmds), sorted(self.adm['command_tests']))
        self.assertEqual(sorted(cmds), sorted(SLICE_OF))
        self.assertEqual(len(cmds), 79)
        for cmd, e in cmds.items():
            self.assertEqual(e['slice'], SLICE_OF[cmd], cmd)
            self.assertEqual(e['classification'], 'BUILD-NOW', cmd)
            self.assertTrue(e['synthetic_positive'].startswith('PLANNED (no PASS from a plan)'), cmd)
            self.assertEqual(e['ui'], UI_OVERRIDE.get(cmd, 'UI-B04-' + e['slice']), cmd)
            self.assertEqual(e['oa_subchecks'], OA_OVERRIDE.get(cmd, SLICE_OA[e['slice']]), cmd)
            self.assertTrue(isinstance(e.get('due_trigger'), str) and len(e['due_trigger']) > 20, cmd)
            if cmd in DUE_NAMES:
                self.assertIn(DUE_NAMES[cmd], e['due_trigger'], cmd)
            if cmd in TR_GATED:
                self.assertIn('C029', e.get('tr_gate', ''), cmd)
                self.assertIn('unknown tracking is not untracked', e['tr_gate'], cmd)
            else:
                self.assertNotIn('tr_gate', e, cmd)
            if cmd in UNTRACKED_ONLY:
                self.assertIn('explicitly eligible untracked', e['tr_gate'], cmd)
            if cmd in LATER_PARENT:
                self.assertTrue(e.get('later_parent', '').startswith(LATER_PARENT[cmd]), cmd)
                self.assertIn('tested refusal', e['b04_exit_deliverable'], cmd)
                self.assertIn(LATER_PARENT[cmd], e['synthetic_positive'], cmd)
            else:
                self.assertNotIn('later_parent', e, cmd)
        for cmd in UI_OVERRIDE:
            self.assertIn('ruling section 7', cmds[cmd]['ownership_note'])
        self.assertIn('TR-D', cmds['RecordDisposition']['ownership_note'])

    def test_no_pass_claimed_anywhere_in_the_plan(self):
        text = json.dumps(self.plan)
        self.assertTrue(no_pass_claim(text, ('(no PASS from a plan)', 'no PASS from a plan')), PASS_WORD.findall(text))

    def test_every_held_contract_has_a_section_6_successor(self):
        hc = self.doc['held_contract_plan']
        self.assertEqual(sorted(hc), sorted(HELD_OWNER))
        for k, e in hc.items():
            self.assertEqual(e['state'], 'HELD', k)
            self.assertTrue(e['re_entry'].startswith('Its own exact held-contract admission'), k)
            s = e['successor']
            self.assertEqual((s['classification'], s['owner_slice'], s['linked']), ('BUILD-NOW',) + HELD_OWNER[k], k)
            self.assertEqual(s['ui'], 'UI-B04-' + s['owner_slice'], k)
            self.assertTrue(s['synthetic_positive'].startswith('PLANNED (no PASS from a plan)'), k)
            self.assertTrue(s['oa_subchecks'] and all(re.fullmatch(r'OA-R[1-7]', x) for x in s['oa_subchecks']), k)
            self.assertIn('stays denied', s['denied_versions'], k)
            self.assertIn(FINAL_RULING + '#6', s['ruling'], k)
        self.assertTrue(no_pass_claim(json.dumps([e['successor'] for e in hc.values()]), ('(no PASS from a plan)',)))

    def test_a7_demo_marker_and_preview(self):
        dp = self.doc['demo_and_preview']
        self.assertEqual({k: dp['demo_marker'][k] for k in MARKER}, MARKER)
        for k in ('fail_closed', 'not_proof', 'not_a_bypass', 'production_rejects'):
            self.assertTrue(isinstance(dp['demo_marker'][k], str) and dp['demo_marker'][k], k)
        pv = dp['preview']
        self.assertEqual((pv['supabase_project'], pv['worker'], pv['previews_enabled'], pv['paid_actions']),
                         ('oveezwznpqmdehufupbf', 'core10-erp-dev-owner-preview', False, 0))
        for k in ('access', 'commits', 'migrations', 'data', 'readback_and_rollback', 'new_resources'):
            self.assertTrue(isinstance(pv[k], str) and pv[k], k)
        for word in ('production', 'real data', 'real money', 'credentials', 'real root', 'IMG', 'schedules', 'external providers',
                     'paid services', 'new resources'):
            self.assertIn(word, dp['absent'], word)
        text = json.dumps(dp).lower()
        for bad in ('production_allowed=true', 'previews_enabled true', '"previews_enabled": true', 'outbound_allowed=true'):
            self.assertNotIn(bad, text, bad)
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
