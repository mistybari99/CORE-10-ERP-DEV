#!/usr/bin/env python3
"""Builds b04/design/holds.json: per slice the Master tables in FK order and per command its K-1 kind and its exact HELD reason (D-22).
Every reason names a real blocker and a re-entry. B04_NOT_ADMITTED (formerly WRITER_NOT_BUILT) is used only where no specific ruling or
held source blocks the writer: B04 itself is not admitted, and the MC04 combined ruling 2026-12-11 (§0, §6) builds writers only after
admission (D-28)."""
import json, sys, collections
sys.path.insert(0, sys.argv[1])                              # core10-build-deps/scripts
import deps
m = deps.Model(sys.argv[2], sys.argv[3])                      # master dir, repo
B = m.pkg['B04']; owner = m.table_owner
todo = [t for t in B['table_refs'] if t not in m.created]
def fks(t):
    d = m.tables.get(t, {})
    if 'columns' in d: return [(','.join(f['columns']), f['target']) for f in d.get('foreign_keys', [])]
    return [(','.join(f['columns']), f['target']) for f in d.get('normalized_fk_design', [])]
MOVE = {}
SLICES = json.load(open(sys.argv[4]))                         # slice -> commands
def slice_of(t):
    if t in MOVE: return MOVE[t]
    s, n = t.split('.')
    if s == 'inv':
        if n.startswith(('serial', 'pack_', 'quality', 'lot_', 'fefo')) or 'recall' in n: return 'S6'
        if n.startswith(('transfer', 'stock_issue', 'bin_move', 'count_')): return 'S5'
        return 'S4'
    if s == 'pur': return 'S7'
    if s == 'pay': return 'S9' if n.startswith(('bank_statement', 'settlement', 'bank_match', 'tender_allocation', 'check_slice', 'payroll')) or 'refund' in n else 'S8'
    if s == 'tre': return 'S11'
    return 'S10' if n.startswith(('cost_', 'actual_cost', 'landed_cost', 'period_allocation', 'project_cost')) else 'S12'
def topo(ts):
    out, seen = [], set()
    def visit(t):
        if t in seen: return
        seen.add(t)
        for _, tg in fks(t):
            if tg in ts and tg != t: visit(tg)
        out.append(t)
    for t in sorted(ts): visit(t)
    return out
forward = sorted({tg for t in todo for _, tg in fks(t) if m.edge_kind(t, _, tg) == 'FORWARD'})
heldc = {h['action']: h for h in m.held if h.get('package') == 'B04'}
MONEY = {'amount', 'currency', 'approved_amount', 'gross', 'net', 'fee', 'credit_limit', 'approved_limit', 'reversal_amount', 'counted_amount', 'invoice_lines', 'credit_lines'}
def kind(c):
    x = m.commands[c]; props = set(x['request_schema'].get('properties', {}))
    return 'MONETARY' if props & MONEY or 'FIN' in str(x.get('effects')) else 'NONMONETARY'
R = {
 'STOCK': ('STOCK_SOURCE_NOT_ADMITTED', '{c} moves, reserves, issues or reverses stock and no stock can exist: no stock movement producer is admitted (opening import C22 is HELD; RecordReceiptEvidence is HELD in B04-S7) and the INV_MOVEMENT / INV_RESERVATION effect kinds are not opened on 058', 'the first admitted stock movement producer with its INV effect kind K-3 handover on 058, and the Q-2(i) native journal route for any FIN effect (MC04 combined ruling 2026-12-11)'),
 'LOT': ('LOT_BRANCH_HELD', '{c} stands on stock lots and the lot branch is HELD (C029): inv.stock_lot has no producer and every lot_id stays NULL', 'TR-01..TR-08 technical PASS and B04 admission (MC04 combined ruling 2026-12-11 §5, C029)'),
 'HELDC': ('HELD_CONTRACT', '{c} is held ({st}); no route or grant is admitted', 'MC04 admission of the held contract route and grant'),
 'NOROUTE': ('HELD_CONTRACT_NO_ROUTE', '{c} is a Master held contract ({st}) kept under 07E35R DENY_NO_BUILD: no route, grant or K-1 row', 'its exact held-contract admission (MC04 combined ruling 2026-12-11 A5)'),
 'FWD': ('FORWARD_LINK_HELD', '{c} requires {tg} owned by {pk}, which is not built', 'the owning package {pk} with the exact same-tenant FK and its native writer (MC04 combined ruling 2026-12-11 Q-4)'),
 'POST': ('POSTING_NOT_ADMITTED', '{c} produces a FIN journal, payable, receivable or allocation effect; it may post only through the private api._post_native_journal in its own locked transaction with its typed native basis (MC04 combined ruling 2026-12-11 Q-2(i)), and no journal producer is admitted', 'B04 admission: the native journal route, the owning writer and its effect kind K-3 handover on 058'),
 'TENDER': ('TENDER_NOT_ADMITTED', '{c} acts on a verified pay.tender, clearing item or bank evidence and no tender writer is admitted', 'the B04-S8 tender writers (RecordManualBankTender / RecordCashTender) with the PAY_TENDER effect kind K-3 handover on 058 and the Q-2(i) native journal route'),
 'PROVIDER': ('PROVIDER_BRANCH_HELD', '{c} needs a verified provider message or connection (int.provider_connection, B08)', 'B08 provider connection admission'),
 'EVID': ('EVIDENCE_PRODUCER_HELD', '{c} requires an ops.evidence_artifact and its producer C/299 RegisterEvidenceArtifact is HELD (058, D-14)', 'an admitted evidence artifact producer (C/299) for this evidence kind'),
 'CASH': ('CASH_CUSTODY_NOT_ADMITTED', '{c} records cash custody, count or handover and needs a verified cash tender and custodian evidence (C/299 HELD) with FIN cash effects (Q-2(i) native journal route, not admitted)', 'B04-S8 RecordCashTender with the Q-2(i) native journal route and an admitted custody evidence kind'),
 'DEMAND': ('DEMAND_SOURCE_HELD', '{c} requires demand_ref, and every Master demand kind belongs to a later package that is not built (rpt.demand_proposal B07, com.customer_order B05, mfg.work_order B05, job.project B06); its request lines, needed_at and reason also have no Master storage in pur.purchase_request (there is no purchase request line table)', 'the first owning package of a demand kind with its exact same-tenant reference (MC04 combined ruling 2026-12-11 Q-4), and an MC04 / Lane C Master correction that adds purchase request line storage'),
 'PRSRC': ('PURCHASE_REQUEST_SOURCE_HELD', '{c} requires an existing pur.purchase_request and its only producer RecordPurchaseRequest is HELD (DEMAND_SOURCE_HELD)', 'the RecordPurchaseRequest writer, once its demand source and line storage exist'),
 'POGAP': ('MASTER_CONTRACT_GAP', '{c} must write pur.purchase_order.entity_id and pur.purchase_line.description (both NOT NULL), and its Master request carries no entity, no purchase request and no line description; service_ref and project_spend_basis also point to later packages (B06)', 'an MC04 / Lane C Master correction that names the source of the order entity and the line description (no value is invented, R02)'),
 'NOTBUILT': ('B04_NOT_ADMITTED', '{c} has its storage in this slice and no specific ruling or held source blocks it, but B04 is not admitted (MC04 combined ruling 2026-12-11 §0, CONDITIONAL GO) and a writer is built only in the admitted slice (§6)', 'B04 admission; then the {c} writer in its admitted slice (bound subject, K-1 SUPPORTED, receipt, audit, replay, injected rollback, restore)'),
}
CAT = {
 'ReserveStock': 'STOCK', 'ReleaseReservation': 'STOCK', 'ReverseStockMovement': 'STOCK', 'RecordDisposition': 'LOT',
 'ApproveCountAdjustment': 'STOCK', 'ConfirmReceipt': 'STOCK', 'DispatchStock': 'STOCK', 'IssueStock': 'STOCK', 'MoveStockWithinSite': 'STOCK', 'RecordCount': 'EVID',
 'OpenRecall': 'LOT', 'PackStock': 'LOT', 'PlaceQualityHold': 'LOT', 'RecordInspection': 'LOT', 'ReleaseQuality': 'LOT', 'TraceLotGenealogy': 'LOT',
 'ValidateMaterialCompatibility': 'LOT', 'ApproveFEFOException': 'FWD:com.customer_order', 'RecordRecallDisposition': 'NOROUTE', 'CloseRecall': 'NOROUTE', 'ExtendRecallScope': 'NOROUTE',
 'PrepareRecallTraceSnapshot': 'LOT',
 'ApproveSupplierQualification': 'EVID', 'AuthorizePurchase': 'POGAP', 'CertifyGrowerDelivery': 'FWD:agr.grower_contract', 'ClosePurchaseOrder': 'POST',
 'MatchSupplierInvoice': 'POST', 'PublishRFQ': 'PRSRC', 'RecordReceiptEvidence': 'EVID', 'RecordSupplierQuote': 'EVID', 'RecordTradeDocument': 'FWD:agr.agreement_version',
 'RegisterTradeShipment': 'FWD:agr.agreement_version', 'ResolveAdvance': 'FWD:hr.worker', 'ReturnSupplierGoods': 'STOCK', 'RecognizeSupplierCreditNote': 'NOROUTE',
 'RecordPurchaseRequest': 'DEMAND', 'RegisterNonInvoiceSupplierCreditBasis': 'EVID',
 'RecordCashHandover': 'CASH', 'RecordCashTender': 'POST', 'RecordManualBankTender': 'POST', 'RecordVerifiedCapture': 'PROVIDER', 'ResolveDiversion': 'CASH', 'ManageCashShift': 'CASH',
 'AuthorizeRefund': 'FWD:com.return_case', 'ImportBankStatement': 'EVID', 'MatchSettlement': 'TENDER', 'RecordPayrollPayment': 'FWD:hr.pay_run', 'RecordVerifiedRefund': 'FWD:com.return_case',
 'ReversePayrollPayment': 'FWD:hr.pay_run', 'SplitTender': 'FWD:com.customer_order', 'MatchBankStatement': 'TENDER',
 'AllocateCost': 'POST', 'AllocateLandedCost': 'FWD:agr.agreement_version', 'ExecutePeriodAllocationSlot': 'POST', 'PublishPeriodAllocationSchedule': 'POST',
 'ApproveFundingPlan': 'FWD:sim.forecast_version', 'AssignRestrictedFund': 'FWD:agr.agreement_version', 'CloseRestrictedFund': 'FWD:agr.agreement_version',
 'PublishCreditPolicy': 'NOTBUILT', 'RegisterBankInstrument': 'EVID', 'ReleaseCommitment': 'NOTBUILT', 'ReserveHeadroom': 'NOTBUILT', 'PublishBudget': 'NOTBUILT',
 'ValidateRestrictedSpend': 'FWD:agr.agreement_version',
 'DefineConsolidationPerimeter': 'HELDC', 'GenerateConsolidatedClose': 'POST', 'MatchIntercompany': 'POST', 'RecognizeAssetEffect': 'FWD:ast.asset',
 'PrepareAssetEffectBasis': 'FWD:ast.asset', 'PublishAssetBookVersion': 'FWD:ast.asset',
}
G_SCHEMAS = {'sim'}   # B02 055 configuration engine: CREATE SCHEMA sim
cmds = {}
for s, cs in SLICES.items():
    for c in cs:
        cat = CAT[c]; tg = cat.split(':', 1)[1] if ':' in cat else ''; cat = cat.split(':')[0]
        code, why, re_ = R[cat]
        st = heldc.get(c, {}).get('status', 'HELD in the Master')
        if c == 'DefineConsolidationPerimeter' and c not in heldc: st = 'WF-GROUP / DEF-B02-01 must be ruled before DefineConsolidationPerimeter'
        pk = owner.get(tg, '?')
        # D-29: a target in a schema that B02 already owns as a configuration-engine G object (sim, 055) is named without the
        # schema dot, so the HELD text does not read as a K-3 reference to a G object (b02-configuration-engine H09).
        tgt = f"{tg.split('.', 1)[1]} in schema {tg.split('.', 1)[0]}" if tg.split('.', 1)[0] in G_SCHEMAS else tg
        cmds[c] = {'kind': kind(c), 'category': cat, 'code': code, 'why': why.format(c=c, tg=tgt, pk=pk, st=st), 'reentry': re_.format(c=c, pk=pk)}
order = list(SLICES)
while True:   # a table that points to a table of a later slice moves to that slice (D-23), until no edge points forward inside B04
    late = [(t, tg) for t in todo for c, tg in fks(t) if tg in todo and order.index(slice_of(tg)) > order.index(slice_of(t))]
    if not late: break
    for t, tg in late: MOVE[t] = max(slice_of(t), slice_of(tg), key=order.index)
print('MOVED', MOVE)
# Row-level Master invariants as named CHECKs (D-24), each with a valid sample row and one violating row per check for the suite.
EXTRA = {
 'inv.stock_account': {'checks': {'one_owner': 'num_nonnulls(title_entity_id, external_owner_party_id) = 1'},
     'valid': {'title_entity_id': 'gen_random_uuid()', 'external_owner_party_id': 'NULL'},
     'bad': {'one_owner': {'external_owner_party_id': 'gen_random_uuid()'}}},
 'inv.custody_record': {'checks': {'qty_positive': 'qty > 0', 'release_after_receipt': 'released_at IS NULL OR released_at >= received_at'},
     'valid': {'qty': '1', 'released_at': 'NULL'},
     'bad': {'qty_positive': {'qty': '0'}, 'release_after_receipt': {'released_at': "now() - interval '1 day'"}}},
 'inv.movement': {'checks': {'qty_positive': 'qty > 0', 'one_endpoint': 'num_nonnulls(from_account_id, to_account_id) >= 1',
                             'endpoints_differ': 'from_account_id IS NULL OR to_account_id IS NULL OR from_account_id <> to_account_id',
                             'not_own_reversal': 'original_movement_id IS NULL OR original_movement_id <> id'},
     'valid': {'qty': '1', 'from_account_id': 'gen_random_uuid()', 'to_account_id': 'NULL', 'original_movement_id': 'NULL'},
     'bad': {'qty_positive': {'qty': '0'}, 'one_endpoint': {'from_account_id': 'NULL'}, 'endpoints_differ': {'from_account_id': "'00000000-0000-4000-8000-000000000001'", 'to_account_id': "'00000000-0000-4000-8000-000000000001'"},
             'not_own_reversal': {'original_movement_id': '$id'}}},
 'inv.reservation': {'checks': {'qty_positive': 'qty > 0'}, 'valid': {'qty': '1'}, 'bad': {'qty_positive': {'qty': '0'}}},
 'inv.reservation_event': {'checks': {
        'qty_positive': 'qty > 0',
        'first_is_reserve': "event_ordinal <> 0 OR (event_kind = 'RESERVE' AND previous_event_id IS NULL AND before_remaining = 0 AND after_remaining = qty)",
        'later_reduces': "event_ordinal = 0 OR (event_ordinal > 0 AND previous_event_id IS NOT NULL AND event_kind <> 'RESERVE' AND qty <= before_remaining AND after_remaining = before_remaining - qty)",
        'movement_only_on_consume': "(event_kind = 'CONSUME') = (movement_id IS NOT NULL)"},
     'valid': {'event_ordinal': '0', 'event_kind': "'RESERVE'", 'previous_event_id': 'NULL', 'qty': '5', 'before_remaining': '0', 'after_remaining': '5', 'movement_id': 'NULL'},
     'bad': {'qty_positive': {'qty': '0', 'after_remaining': '0'},
             'first_is_reserve': {'event_kind': "'RELEASE'"}, 'later_reduces': {'event_ordinal': '1', 'event_kind': "'RELEASE'", 'previous_event_id': 'gen_random_uuid()', 'qty': '2', 'before_remaining': '5', 'after_remaining': '4'},
             'movement_only_on_consume': {'movement_id': 'gen_random_uuid()'}}},
}
hold = {'S4': 'no stock movement producer is admitted; lots C029', 'S5': 'no stock source; transfer and count writers wait for stock', 'S6': 'lot branch C029; recall held contracts get no route (A5)',
        'S7': 'procurement: demand source and purchase request lines held (Q-4, Master gap), purchase order entity and line description Master gap; posting Q-2(i); forward links Q-4; RecognizeSupplierCreditNote no route (A5)', 'S8': 'tenders: posting Q-2(i); provider B08; cash custody evidence; no wallet method (C038)', 'S9': 'bank evidence C/299; refunds and payroll forward links Q-4',
        'S10': 'costing posts through the native journal route (Q-2(i)), not admitted', 'S11': 'treasury writers not built; forecast / agreement forward links Q-4', 'S12': 'consolidation WF-GROUP; assets B06; tax B07; posting Q-2(i)'}
slices = {}
for s in SLICES:
    ts = [t for t in todo if slice_of(t) == s]
    slices[s] = {'tables': topo(set(ts)), 'commands': SLICES[s], 'hold': hold[s]}
json.dump({'extra': EXTRA, 'moved': MOVE, 'forward_targets': forward, 'built_b04': [t for t in B['table_refs'] if t in m.created], 'table_hold': {}, 'slices': slices, 'commands': cmds},
          open(sys.argv[5], 'w'), indent=1)
print({k: len(v['tables']) for k, v in slices.items()}, collections.Counter(v['category'] for v in cmds.values()))
