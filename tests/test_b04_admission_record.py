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
LATER_PARENT = {'ApproveFEFOException': 'B05',
                'CertifyGrowerDelivery': 'B07', 'RecordTradeDocument': 'B07', 'RegisterTradeShipment': 'B07', 'ResolveAdvance': 'B06',
                'RecordPayrollPayment': 'B06', 'ReversePayrollPayment': 'B06', 'RecordVerifiedCapture': 'B08', 'AuthorizeRefund': 'B05',
                'RecordVerifiedRefund': 'B05', 'SplitTender': 'B05', 'AllocateLandedCost': 'B07', 'ApproveFundingPlan': 'B07',
                'AssignRestrictedFund': 'B07', 'CloseRestrictedFund': 'B07', 'ValidateRestrictedSpend': 'B07', 'PrepareAssetEffectBasis': 'B06',
                'PublishAssetBookVersion': 'B06', 'RecognizeAssetEffect': 'B06'}
# Review round 2 MUST-2: the S6 recall held contracts get the S6 exact reviewed synthetic successor positive in B04; only the B05-linked
# delivery / return branch waits for B05 (ruling section 6 S6, section 3 'actual synthetic positives at B04 exit').
RECALL = {'CloseRecall', 'ExtendRecallScope', 'RecordRecallDisposition'}
NATIVE_POSITIVE = "PLANNED (no PASS from a plan): native writer, real DEMO positive through the system's own command, negative / held / rollback tests"
LATER_POSITIVE = ("PLANNED (no PASS from a plan): B04 storage / UI / interface and a tested refusal now; the real DEMO positive through the system's own "
                  "command at the re-entry of {}")
LATER_DELIVERABLE = ('B04 delivers storage, the screen with the action shown disabled with its re-entry reason, the interface and a tested refusal; '
                     'the native positive comes at the later owner ({})')
RECALL_POSITIVE = ("PLANNED (no PASS from a plan): the S6 versioned synthetic successor ({}) with a real DEMO positive through the system's own command "
                   'at the B04 S6 exit; only the B05-linked delivery / return branch waits for B05 (ruling section 6 S6)')
RECALL_DELIVERABLE = ('B04 S6 delivers storage, the screen, the interface and the versioned synthetic successor with its real DEMO positive ({}); only the '
                      'B05-linked delivery / return branch is shown disabled with its re-entry reason and refused (tested) until B05 (ruling section 6 S6)')
RECALL_LINKED = 'B05 linked deliveries / returns where needed (ruling section 6 S6)'
# Review round 2 MUST-3: the exact writer-local TR texts (ruling section 3: no lot / expiry / tracking-dependent writer active even in DEMO).
TR_S6 = ('Writer-local C029: TR proof (TR-A..TR-D) for the affected lot / expiry / tracking path before the writer is active, even in DEMO; '
         'unknown tracking is not untracked')
TR_UNTRACKED = ('Writer-local C029: explicitly eligible untracked source only (every lot_id NULL); a lot / expiry / tracking-dependent path, or an item '
                'whose tracking is unknown, is refused until the TR proof (TR-A..TR-D) for that path; unknown tracking is not untracked')
# Review round 2 SHOULD-1 / SHOULD-2: the exact ruling section 6 due trigger of every command (its predecessors, in order).
S1_ROUTES = 'after the S1 posting routes are merged'
CUSTODY_DUE = ('after S1 posting and the typed C299 cash custody evidence pair at its first own consumer (E-3); custody on actual synthetic tenders '
               'only, immutable count / handover, no unexplained adjustment (ruling section 6 S8)')
DUE = {
    'native DefineFiscalPeriod support and the S1 posting routes in the S1 PR': ['PostJournal', 'PublishChartOfAccounts', 'ReverseJournal'],
    'after the C299 typed FX source evidence pair (explicit synthetic rate, no real rate; ruling section 6 S1)': ['PublishFXRate'],
    'after S1 posting; ClosePeriod / ReopenPeriod after the S9 reconciliation evidence producer if the close needs it (ruling section 6 S2)':
        ['ClosePeriod', 'ReopenPeriod'],
    'after the S8 verified synthetic tender (allocation revisit S8, ruling section 6 S3)': ['AllocateOpenItem'],
    'after the S8 verified synthetic tender and its allocation (ruling section 6 S3)': ['ReverseTenderAllocation'],
    S1_ROUTES: ['RecognizeReceivable', 'RecordCashTender', 'RecordManualBankTender', 'RecordPayrollPayment', 'RecordVerifiedCapture',
                'ReversePayrollPayment', 'ApproveFundingPlan', 'AssignRestrictedFund', 'CloseRestrictedFund', 'PublishBudget', 'PublishCreditPolicy',
                'ReleaseCommitment', 'ReserveHeadroom', 'ValidateRestrictedSpend', 'PrepareAssetEffectBasis', 'PublishAssetBookVersion',
                'RecognizeAssetEffect'],
    'S4 storage first, then the first native stock producer (S7 goods receipt or the C21 / C22 opening), then immediate S4 writer re-entry; no fake '
    'stock (ruling section 4, section 6 S4)': ['ReleaseReservation', 'ReserveStock', 'ReverseStockMovement'],
    'after S4 storage and the first native stock producer; C299 count evidence pair (ruling section 6 S5)':
        ['ApproveCountAdjustment', 'ConfirmReceipt', 'DispatchStock', 'IssueStock', 'MoveStockWithinSite', 'RecordCount'],
    'after the writer-local TR proof for the affected path (C029#B04-part)':
        ['ApproveFEFOException', 'CloseRecall', 'ExtendRecallScope', 'OpenRecall', 'PackStock', 'PlaceQualityHold', 'PrepareRecallTraceSnapshot',
         'RecordInspection', 'RecordRecallDisposition', 'ReleaseQuality', 'TraceLotGenealogy', 'ValidateMaterialCompatibility'],
    'S6 after TR-D (one writer; ruling section 6 S4 / S6)': ['RecordDisposition'],
    'after S1 posting; the typed evidence pairs (C299) for evidence writers':
        ['ApproveSupplierQualification', 'CertifyGrowerDelivery', 'ClosePurchaseOrder', 'MatchSupplierInvoice', 'PublishRFQ',
         'RecognizeSupplierCreditNote', 'RecordPurchaseRequest', 'RecordReceiptEvidence', 'RecordSupplierQuote', 'RecordTradeDocument',
         'RegisterNonInvoiceSupplierCreditBasis', 'RegisterTradeShipment', 'ResolveAdvance'],
    'after S4 storage and a native S7 goods receipt of the returned stock, and S1 posting; no fake stock (ruling section 6 S4 / S7)':
        ['ReturnSupplierGoods'],
    'after the S11 minimal native headroom precursor if required (ruling section 4, section 6 S7)': ['AuthorizePurchase'],
    CUSTODY_DUE: ['ManageCashShift', 'RecordCashHandover', 'ResolveDiversion'],
    'after the C299 typed synthetic bank statement evidence pair at its first own consumer (E-3) and S1 posting (ruling section 6 S9)':
        ['ImportBankStatement'],
    'after ImportBankStatement (typed synthetic statement), the S8 verified synthetic tender and S1 posting (ruling section 6 S9)':
        ['MatchBankStatement'],
    'after S8 verified synthetic tender and S1 posting': ['AuthorizeRefund', 'RecordVerifiedRefund', 'SplitTender'],
    'after the S8 tender and S1 posting (ruling section 6 S9)': ['MatchSettlement'],
    'after S1 posting and the typed method (C039)': ['AllocateCost', 'AllocateLandedCost', 'ExecutePeriodAllocationSlot', 'PublishPeriodAllocationSchedule'],
    'after S1 posting and the typed C299 bank instrument evidence pair at its first own consumer (E-3; ruling section 6 S11)':
        ['RegisterBankInstrument'],
    'after the DEF-B02-01 ChangeGroup native successor in the B02 catch-up, before S12 (WF-GROUP; ruling section 6 S12)':
        ['DefineConsolidationPerimeter'],
    'after DefineConsolidationPerimeter and the DEF-B02-01 ChangeGroup successor (ruling section 6 S12)': ['GenerateConsolidatedClose'],
    'after the DEF-B02-01 ChangeGroup successor and S1 posting in both entities (ruling section 6 S12)': ['MatchIntercompany'],
}
DUE_OF = {c: t for t, cs in DUE.items() for c in cs}
# Review round 2 SHOULD-3: C22 ApproveOpening, the ruling section 6 S12 native opening posting (B03 obligation E3-19), outside the 79 refs.
C22_DUE = ('after the C21 exact typed staging and source (E3-19); one atomic native movement + journal + receipt on the original lot / open-item / '
           'cost / cash basis; no second PostOpeningBatch (ruling section 6 S12)')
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
# Review round 2 MUST-3: any claim word, not only 'pass' (VERIFIED / ADMITTED / APPROVED / witnessed / passing / succeeded).
PASS_WORD = re.compile(r'\b(pass(es|ed|ing|_synthetic)?|verified|admitted|approved|witness(es|ed)?|succeeded)\b', re.I)
PLAN_ALLOWED = ('(no PASS from a plan)', 'no PASS from a plan', 'S8 verified synthetic tender', 'verified shipment manifest')
PR60 = {'merge': 'fc89fb402e3c29bf7a1b465326ca24bcc6611b3d', 'tree': '4a797a4012530186cff349498a8190d13e540c1d',
        'base': '565850d628c1948a4f2056575c8f5cab0e181e8c', 'head': '82620fbdf758da47c468f2385f760f6b6fb1711c', 'run': '48837586649',
        'job': '150168438996'}


def head_json(path):
    return json.loads(subprocess.run(['git', 'show', 'HEAD:' + path], cwd=ROOT, check=True, capture_output=True, text=True).stdout)


def git_ok(*args):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True).returncode == 0


def git_out(*args):
    return subprocess.run(['git', *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def b03_receipt_problems(text):
    """Review round 2 MUST-1: MET only with the actual PR #60 merge: two parents (canonical base, reviewed head), the cited tree is the merge
    tree and the reviewed head's tree (pure merge), an ancestor of HEAD, the pinned receipt digest at that commit, and the CI run cited."""
    m = re.match(r'MET: merged by PR #60 at ([0-9a-f]{40}) \(tree ([0-9a-f]{40}); ', text)
    if not m:
        return ['no MET citation']
    merge, tree = m.groups()
    bad = []
    if (merge, tree) != (PR60['merge'], PR60['tree']):
        bad.append('not the PR #60 merge %s / tree %s' % (PR60['merge'], PR60['tree']))
    if not git_ok('cat-file', '-e', merge + '^{commit}'):
        return bad + ['unknown commit']
    if git_out('rev-list', '--parents', '-n1', merge).split()[1:] != [PR60['base'], PR60['head']]:
        return bad + ['not a two-parent merge of the canonical base and the reviewed head']
    if not (git_out('rev-parse', merge + '^{tree}') == tree == git_out('rev-parse', merge + '^2^{tree}')):
        bad.append('cited tree is not the merge tree of a pure merge')
    if not git_ok('merge-base', '--is-ancestor', merge, 'HEAD'):
        bad.append('not an ancestor of HEAD')
    shown = json.loads(git_out('show', merge + ':governance/B03.json'))
    if package_gate.snapshot_digest(shown['package_gate']['exit_receipt']) != package_gate.LEGACY_TECHNICAL_EXITS['B03']['receipt_sha256']:
        bad.append('receipt digest differs')
    for word in ('run ' + PR60['run'], 'job ' + PR60['job'], PR60['head']):
        if word not in text:
            bad.append('missing ' + word)
    return bad


PR59 = {'merge': '48b04451e23a84648a626d47538fcba55f2e4ad0', 'head': 'b9837f440725afb3b836cc6225d898083738d3f2', 'run': '48845153814',
        'job': '150195419665'}
PR74 = {'merge': 'b1929ecb99a18dac9dc5e69782ef0f08b8d9e414', 'head': 'a4e3c5e23aa42a82ce5bb2871ccb13578226c3b4'}
# Keys the receipt PR itself writes; everything else in the record must equal the record at the receipt commit.
RECEIPT_WRITES = ('status', 'note', 'admission_receipt')
RECEIPT_SCOPE = 'B04 synthetic package admission only (ADMITTED_SYNTHETIC)'


def admission_receipt_problems(doc):
    """Q05: the admission receipt cites a commit that is HEAD or an ancestor of it, with its exact tree; the B04 record at that commit is the
    NOT_ADMITTED record admitted here (only status, note, the receipt and the review / CI blocker text differ); package_gate admission B04
    passes at that commit; the CI is an exact-head b01 workflow_dispatch success on that commit carrying the gate markers; the record chain
    names the reviewed record PRs; ruling, decision and scope are the MC04 final ruling's."""
    r = doc.get('admission_receipt')
    if not isinstance(r, dict):
        return ['no admission_receipt']
    bad = []
    commit = r.get('commit', '')
    if not re.fullmatch(r'[0-9a-f]{40}', commit) or not git_ok('cat-file', '-e', commit + '^{commit}'):
        return ['unknown commit']
    if not git_ok('merge-base', '--is-ancestor', commit, 'HEAD'):
        bad.append('receipt commit is not HEAD or an ancestor of it')
    if r.get('tree') != git_out('rev-parse', commit + '^{tree}'):
        bad.append('cited tree is not the tree of the receipt commit')
    then = json.loads(git_out('show', commit + ':governance/B04.json'))
    if then.get('status') != 'NOT_ADMITTED' or 'admission_receipt' in then:
        bad.append('the record at the receipt commit is not the NOT_ADMITTED record')
    now = json.loads(json.dumps(doc))
    for d in (then, now):
        for k in RECEIPT_WRITES:
            d.pop(k, None)
        d['admission_blockers_not_detected_by_the_gate'].pop('INDEPENDENT_REVIEW_AND_EXACT_HEAD_CI', None)
    if then != now:
        bad.append('the B04 record differs from the record at the receipt commit')
    ci = r.get('ci') or {}
    if (ci.get('workflow'), ci.get('event'), ci.get('conclusion'), ci.get('head_sha')) != ('.github/workflows/b01.yml', 'workflow_dispatch',
                                                                                         'success', commit):
        bad.append('CI is not an exact-head b01 workflow_dispatch success on the receipt commit')
    if not (isinstance(ci.get('run'), int) and isinstance(ci.get('job'), int)):
        bad.append('CI run / job missing')
    markers = ci.get('log_markers') or []
    for want in ('B04 admission at %s: PASS' % commit[:12], 'B02 exit at %s: PASS' % commit[:12], 'B03 exit at %s: PASS' % commit[:12],
                 'Reviewed commit %s tree %s' % (commit, r.get('tree'))):
        if not any(m.startswith(want) for m in markers):
            bad.append('missing log marker ' + want)
    if r.get('ruling') != FINAL_RULING:
        bad.append('not the MC04 final ruling')
    if r.get('decision_id') != 'C10-OWNER-STANDING-2026-12-08-70361b8e188f':
        bad.append('not the standing decision')
    if r.get('scope', '').split(';')[0] != RECEIPT_SCOPE:
        bad.append('scope is not synthetic-only')
    chain = r.get('record_chain') or []
    got = {(c.get('pr'), c.get('merge'), c.get('reviewed_head')) for c in chain}
    if not {(59, PR59['merge'], PR59['head']), (74, PR74['merge'], PR74['head'])} <= got:
        bad.append('record chain does not name PR #59 and PR #74 with their merges and reviewed heads')
    for c in chain:
        if not git_ok('merge-base', '--is-ancestor', str(c.get('merge')), commit):
            bad.append('record PR %s merge is not an ancestor of the receipt commit' % c.get('pr'))
    if (r.get('gate') or {}).get('admission_B04') != 'PASS':
        bad.append('the gate result is not recorded')
    elif not gate_passes_at(commit):
        bad.append('package_gate admission B04 does not pass at the receipt commit')
    return bad


_GATE_AT = {}


def gate_passes_at(commit):
    """Run that commit's own tools/package_gate.py admission B04 in a detached temporary worktree (read-only use of the repository)."""
    if commit not in _GATE_AT:
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            wt = str(Path(tmp) / 'wt')
            subprocess.run(['git', 'worktree', 'add', '--detach', '-q', wt, commit], cwd=ROOT, check=True, capture_output=True)
            try:
                rc = subprocess.run([sys.executable, 'tools/package_gate.py', 'admission', 'B04'], cwd=wt, capture_output=True).returncode
            finally:
                subprocess.run(['git', 'worktree', 'remove', '--force', wt], cwd=ROOT, capture_output=True)
        _GATE_AT[commit] = rc == 0
    return _GATE_AT[commit]


def find_key(o, key):
    if isinstance(o, dict):
        for k, v in o.items():
            if k == key and isinstance(v, dict) and 'state' in v:
                return v
            r = find_key(v, key)
            if r is not None:
                return r
    return None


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
        cls.b03_doc = head_json('governance/B03.json')

    def test_acknowledges_the_legacy_transition_and_every_obligation(self):
        ack = self.adm['predecessor_transition']
        self.assertEqual(sorted(ack), ['B03'])
        self.assertEqual(ack['B03']['receipt_scope'], 'LEGACY_SCOPED_TECHNICAL_EXIT')
        self.assertEqual(ack['B03']['receipt_sha256'], package_gate.LEGACY_TECHNICAL_EXITS['B03']['receipt_sha256'])
        self.assertEqual(ack['B03']['catch_up_obligations'], [o['id'] for o in self.b03['predecessor_bridge']['catch_up_obligations']])

    def test_b03_receipt_is_merged_not_a_candidate(self):
        # review round 1 MUST-1: MET only with the pure merge commit of the receipt PR, an ancestor of this head on the canonical line
        text = self.blockers['B03_EXIT_RECEIPT']
        self.assertEqual(b03_receipt_problems(text), [], text)
        self.assertIn('Superseded wording (kept): ', text)
        # review round 2 MUST-1 negative cases: the unmerged candidate head (same tree, single parent) and a wrong tree are refused
        cand = text.replace(PR60['merge'], PR60['head'], 1)
        self.assertTrue(b03_receipt_problems(cand), cand)
        self.assertTrue(b03_receipt_problems(text.replace(PR60['tree'], '0' * 40, 1)))

    def test_review_and_ci_blocker_is_met_by_the_receipt(self):
        # Q05: the blocker is MET only by the admission receipt; the earlier NOT MET wording is kept as history
        text = self.blockers['INDEPENDENT_REVIEW_AND_EXACT_HEAD_CI']
        receipt = self.doc['admission_receipt']
        self.assertTrue(text.startswith('MET: admission_receipt at %s ' % receipt['commit']), text)
        self.assertIn('run %s' % receipt['ci']['run'], text)
        self.assertIn('Superseded wording (kept): NOT MET in this record', text)

    def test_admitted_synthetic_by_the_receipt(self):
        # Q05 (CORE10_LEAD_INTEGRATION_PLAN section 8 item 7; MC04 final ruling section 4(4)): ADMITTED_SYNTHETIC only with a receipt whose
        # commit is on this line, whose tree is cited exactly, whose B04 record is the admitted one, and whose CI is exact-head dispatch success
        self.assertEqual(self.doc['status'], 'ADMITTED_SYNTHETIC')
        self.assertEqual(admission_receipt_problems(self.doc), [])

    def test_admission_receipt_negative_cases(self):
        good = json.loads(json.dumps(self.doc))
        cases = {
            'unknown commit': lambda d: d['admission_receipt'].__setitem__('commit', 'f' * 40),
            'wrong tree': lambda d: d['admission_receipt'].__setitem__('tree', '0' * 40),
            'CI on another head': lambda d: d['admission_receipt']['ci'].__setitem__('head_sha', PR59['head']),
            'CI not a dispatch': lambda d: d['admission_receipt']['ci'].__setitem__('event', 'pull_request'),
            'CI not success': lambda d: d['admission_receipt']['ci'].__setitem__('conclusion', 'failure'),
            'no B04 admission marker': lambda d: d['admission_receipt']['ci'].__setitem__('log_markers', []),
            'other ruling': lambda d: d['admission_receipt'].__setitem__('ruling', 'https://example.invalid/'),
            'other decision': lambda d: d['admission_receipt'].__setitem__('decision_id', 'C10-DEC-0001'),
            'record chain dropped': lambda d: d['admission_receipt'].__setitem__('record_chain', []),
            'scope widened': lambda d: d['admission_receipt'].__setitem__('scope', 'B04 package admission'),
            'gate not recorded': lambda d: d['admission_receipt'].__setitem__('gate', {}),
            'record differs from the receipt commit': lambda d: d['counts'].__setitem__('tables', 137),
        }
        for name, mutate in cases.items():
            d = json.loads(json.dumps(good))
            mutate(d)
            self.assertTrue(admission_receipt_problems(d), name)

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
            self.assertEqual(e['ui'], UI_OVERRIDE.get(cmd, 'UI-B04-' + e['slice']), cmd)
            self.assertEqual(e['oa_subchecks'], OA_OVERRIDE.get(cmd, SLICE_OA[e['slice']]), cmd)
            self.assertEqual(e.get('due_trigger'), DUE_OF[cmd], cmd)
            if cmd in TR_GATED:
                self.assertEqual(e.get('tr_gate'), TR_UNTRACKED if cmd in UNTRACKED_ONLY else TR_S6, cmd)
            else:
                self.assertNotIn('tr_gate', e, cmd)
            if cmd in LATER_PARENT:
                self.assertTrue(e.get('later_parent', '').startswith(LATER_PARENT[cmd]), cmd)
                self.assertEqual(e['synthetic_positive'], LATER_POSITIVE.format(e['later_parent']), cmd)
                self.assertEqual(e['b04_exit_deliverable'], LATER_DELIVERABLE.format(e['later_parent']), cmd)
            elif cmd in RECALL:
                self.assertNotIn('later_parent', e, cmd)
                hc = self.doc['held_contract_plan'][e['held_successor']]['successor']
                self.assertEqual(hc['owner_slice'], e['slice'], cmd)
                self.assertEqual(e['held_successor'], cmd + '@0.24r-held-direct', cmd)
                self.assertEqual(e['linked_later_part'], RECALL_LINKED, cmd)
                self.assertEqual(e['synthetic_positive'], RECALL_POSITIVE.format('held_contract_plan.' + e['held_successor'] + '.successor'), cmd)
                self.assertEqual(e['b04_exit_deliverable'], RECALL_DELIVERABLE.format(hc['what']), cmd)
            else:
                self.assertNotIn('later_parent', e, cmd)
                self.assertNotIn('b04_exit_deliverable', e, cmd)
                self.assertEqual(e['synthetic_positive'], NATIVE_POSITIVE, cmd)
        for cmd in UI_OVERRIDE:
            self.assertIn('ruling section 7', cmds[cmd]['ownership_note'])
        self.assertIn('TR-D', cmds['RecordDisposition']['ownership_note'])
        # review round 2 NIT-1 (plan): the 07E35R denied version stays denied
        self.assertIn('DENY_NO_BUILD', cmds['RecognizeSupplierCreditNote']['note'])
        self.assertIn('stays denied', cmds['RecognizeSupplierCreditNote']['note'])

    def test_c22_opening_posting_is_planned(self):
        # review round 2 SHOULD-3: ruling section 6 S12 / section 7 'opening posting'; B03 obligation E3-19; lot basis under the C029 gate
        x = self.plan['extra_native_support']['ApproveOpening']
        self.assertEqual((x['slice'], x['classification'], x['synthetic_positive'], x['ui'], x['oa_subchecks'], x['tr_gate'], x['due_trigger']),
                         ('S12', 'BUILD-NOW', NATIVE_POSITIVE, 'UI-B04-S12', SLICE_OA['S12'], TR_UNTRACKED, C22_DUE))
        for word in ('C22', 'E3-19', 'C035#B04-part', 'not one of the 79'):
            self.assertIn(word, x['source'], word)
        self.assertNotIn('ApproveOpening', self.adm['command_tests'])
        self.assertIn('ApproveOpening', self.adm['carried_records']['C029#B04-part']['re_entry'])

    def test_no_pass_claimed_anywhere_in_the_plan(self):
        text = json.dumps(self.plan)
        self.assertTrue(no_pass_claim(text, PLAN_ALLOWED), PASS_WORD.findall(text))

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
            self.assertEqual(s['oa_subchecks'], SLICE_OA[s['owner_slice']], k)
            # review round 2 SHOULD-5: the S6 recall successors are lot / recall writers under the writer-local TR gate
            if s['owner_slice'] == 'S6':
                self.assertEqual(s.get('tr_gate'), TR_S6, k)
            else:
                self.assertNotIn('tr_gate', s, k)
            self.assertIn('stays denied', s['denied_versions'], k)
            self.assertIn(FINAL_RULING + '#6', s['ruling'], k)
        self.assertTrue(no_pass_claim(json.dumps([e['successor'] for e in hc.values()]), PLAN_ALLOWED))

    def test_a7_demo_marker_and_preview(self):
        dp = self.doc['demo_and_preview']
        self.assertEqual({k: dp['demo_marker'][k] for k in MARKER}, MARKER)
        # review round 2 SHOULD-3 / SHOULD-5 / NIT-1: the ruling section 8 / 9 terms are asserted, not only non-empty text
        marker_terms = {
            'binding': ('database environment fingerprint', 'immutable DB instance / installation ID', 'reviewed deployment commit', 'epoch',
                        'existing trusted reviewed workflow', 'no new real root trust', 'transaction boundary'),
            'ci_marker': ('separate local isolated CI test marker',),
            'k3_compatibility': ('061', 'reviewed K3', 'no fixture helper publicly exposed'),
            'fail_closed': ('missing', 'mismatched', 'expired', 'revoked', 'untrusted instance', 'production host', 'stale deployment epoch',
                            'no safe existing attestation', 'refused'),
            'not_proof': ('browser header', 'query', 'localStorage', 'domain suffix', 'client role', 'copied database value',
                          'environment variable alone'),
            'not_a_bypass': ('IAM', 'tenant ACTIVE', 'current grant', 'independent approval', 'native writer'),
            'production_rejects': ('production rejects synthetic identity', 'never promoted'),
        }
        for k, words in marker_terms.items():
            for w in words:
                self.assertIn(w, dp['demo_marker'][k], (k, w))
        pv = dp['preview']
        self.assertEqual((pv['supabase_project'], pv['worker'], pv['previews_enabled'], pv['paid_actions']),
                         ('oveezwznpqmdehufupbf', 'core10-erp-dev-owner-preview', False, 0))
        preview_terms = {
            'access': ('existing Access protection only', 'no new domain'),
            'commits': ('exact-head CI', 'independent review', 'existing reviewed workflows'),
            'migrations': ('atomic', 'readback'),
            'data': ('verified immutable synthetic subject flag', 'tenant scope', 'server marker', 'not the suffix alone',
                     'Owner preview identity may view', 'not a synthetic qualified approver', 'no raw SQL'),
            'readback_and_rollback': ('applied versions', 'schema / ACL / RLS / FK / census / marker identity', 'previews_enabled=false',
                                      'version preview 404', 'credential-free', 'keep the old version', 'quiesce writes', 'no destructive rollback',
                                      'disable the affected route', 'prior compatible Worker / schema', 'forward repair preserving receipts',
                                      'Drive checkpoint'),
            'new_resources': ('none', 'no new project'),
        }
        for k, words in preview_terms.items():
            for w in words:
                self.assertIn(w, pv[k], (k, w))
        for k in ('binding', 'fail_closed', 'data', 'readback_and_rollback'):
            self.assertIn(k, dp['superseded_wording_kept'], k)
        for word in ('production', 'real data', 'real money', 'credentials', 'real root', 'IMG', 'schedules', 'external providers',
                     'paid services', 'new resources'):
            self.assertIn(word, dp['absent'], word)
        text = json.dumps(dp).lower()
        for bad in ('production_allowed=true', 'previews_enabled true', '"previews_enabled": true', 'outbound_allowed=true'):
            self.assertNotIn(bad, text, bad)
        self.assertEqual(set(self.adm['mandatory_controls'].values()), {'ON'})
        # review round 2 SHOULD-2: the blanket no-hosted wording is superseded by section 9 for the preview updates only (kept as history)
        note, _, kept = self.doc['mandatory_controls_note'].partition(' Superseded wording (kept): ')
        self.assertNotIn('hosted / deploy', note)
        self.assertIn('ruling section 9', note)
        self.assertIn('No real root, IMG, hosted / deploy / production', kept)
        self.assertEqual(self.adm['authorized_schedules'], {})

    def test_c012_c020_c001_c049_follow_the_final_ruling(self):
        cr = self.adm['carried_records']
        # review round 2 MUST-3: C020 CLOSED per section 8 (as in the merged B03 exit record), stale DEFERRED text kept as history
        c020 = cr['C020']
        self.assertEqual(c020['state'], 'CLOSED')
        self.assertTrue(c020['evidence'][0].startswith(FINAL_RULING + '#8: C020 correct CLOSED'), c020['evidence'][0])
        self.assertTrue(any(e.startswith('superseded (kept): DEFERRED_WITH_REASON; reason: MC04 ruling 2026-12-09') for e in c020['evidence']))
        self.assertEqual(find_key(self.b03_doc['package_gate']['exit']['held_reentry'], 'mc04_admission_verification_2026_12_09.prior_text.C020')['state'],
                         'CLOSED')
        c012 = cr['C012']
        self.assertEqual(c012['state'], 'DEFERRED_WITH_REASON')
        self.assertTrue(any(e.startswith(FINAL_RULING + '#8: C012 correct DEFERRED_WITH_REASON, BUILD-NOW governance only') for e in c012['evidence']))
        # review round 2 SHOULD-1: the Q-A / Q-B answers (trigger includes DEMO) replace 'put to MC04'
        for key, q, item in (('C001', 'Q-A', 'E3-13'), ('C049', 'Q-B', 'E3-21')):
            c = cr[key]
            self.assertEqual(c['state'], 'HELD', key)
            for w in (FINAL_RULING + '#3 ' + q, 'including DEMO', item):
                self.assertIn(w, c['reason'], (key, w))
            self.assertNotIn('put to MC04', c['reason'], key)
            self.assertTrue(any(e.startswith('superseded wording (kept): reason: ') and 'put to MC04' in e for e in c['evidence']), key)
        self.assertIn('PublishFormVersion', cr['C049']['reason'])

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
