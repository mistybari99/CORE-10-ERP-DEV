"""Synthetic vectors only. No producer, database writer or release decision."""
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier
from uuid import UUID

from reconcile import Delivery, Invoice, Line, Reconciliation, Refused, Reverse, Scope


def uid(n):
    return str(UUID(int=n))


A = Scope(*map(uid, range(1, 10)))
ORDER = Line(A, version=3, ordered="100", unit_price="2.50", tracking="LOT", currency="XTS",
             tracking_version=uid(42))
AT = "2026-12-14T10:00:00Z"


def evidence(n=1, qty="80", **changes):
    return replace(Delivery(
        scope=A, version=3, artifact=uid(100+n), occurrence=uid(200+n),
        docket_line=uid(300+n), measured=qty, actual_at=AT, lot="LOT7",
        inspected=True, expired=False, condition="GOOD", serials=(),
        tracking_version=uid(42), quality_hold=False, recalled=False,
        verified=True, reviewed=True, title_confirmed=True,
        kind="LOT_RECEIPT_DOCUMENT", subject="APPROVED_PURCHASE_LINE",
        subject_id=A.po_line, certified_unit_cost="2.50",
    ), **changes)


def wire(e):
    line = dict(po_line_id=e.scope.po_line, qty_received=e.measured, uom_id=e.scope.uom,
                location_id=e.scope.location, condition=e.condition)
    if e.lot is not None:
        line["lot_code"] = e.lot
    if e.serials:
        line["serial_codes"] = list(e.serials)
    return dict(po_id=e.scope.po, receipt_lines=[line], actual_at=e.actual_at, evidence_ids=[e.artifact])


def bill_for(invoice_id, billed, price, target="receive"):
    return Invoice(invoice_id, billed, price, target, A, "XTS")


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.book = Reconciliation(ORDER)

    def add(self, key="receive", fact=None, **overrides):
        fact = fact or evidence()
        return self.book.observe(key, fact, wire(fact) | overrides)

    def test_three_way_dispute_and_replay(self):
        first = self.add()
        self.assertEqual((first.accepted, first.open_qty, first.accepted_value), ("80", "20", "200"))
        bill = bill_for(uid(401), "100", "2.50")
        result = self.book.observe("invoice", bill)
        self.assertEqual((result.matched, result.disputed, result.matched_value), ("80", "20", "200"))
        self.assertEqual(self.add(), first)
        self.assertEqual(self.book.observe("invoice", bill), result)
        self.assertEqual(self.book.current(), result)
        self.assertEqual(len(self.book.history()), 2)

    def test_partial_tolerance_and_rollback(self):
        self.book = Reconciliation(replace(ORDER, ordered="10"))
        self.assertEqual(self.add(fact=evidence(qty="4")).open_qty, "6")
        before = self.book.history()
        with self.assertRaisesRegex(Refused, "overdelivery"):
            self.add("next", evidence(2, "7"))
        self.assertEqual(self.book.history(), before)
        self.assertEqual(self.add("next", evidence(2, "6")).open_qty, "0")

    def test_reversal_must_follow_original_allocations(self):
        self.add()
        self.book.observe("bill", bill_for(uid(402), "80", "2.50"))
        with self.assertRaisesRegex(Refused, "allocated"):
            self.book.observe("wrong-order", Reverse("receive"))
        self.book.observe("credit", Reverse("bill"))
        result = self.book.observe("undo", Reverse("receive"))
        self.assertEqual((result.accepted, result.open_qty, result.accepted_value), ("0", "100", "0"))
        self.assertEqual(self.book.observe("undo", Reverse("receive")), result)
        for original in ("missing", "receive", "undo"):
            with self.assertRaises(Refused):
                self.book.observe("bad", Reverse(original))
        self.assertEqual(self.add().accepted, "80")  # original immutable observation
        self.assertEqual(self.book.current().accepted, "0")
        self.assertEqual(Reconciliation.restore(ORDER, self.book.history(), self.book.fingerprint()).current(), result)

    def test_late_delivery_does_not_reallocate_disputed_invoice(self):
        self.add()
        self.book.observe("first-bill", bill_for(uid(400), "100", "2.5"))
        after = self.add("late", evidence(2, "20"))
        self.assertEqual((after.matched, after.disputed), ("80", "20"))

    def test_unrelated_allocations_do_not_block_exact_reversal(self):
        self.add()
        self.add("other", evidence(2, "10"))
        self.book.observe("first-bill", bill_for(uid(400), "80", "2.5"))
        result = self.book.observe("undo-other", Reverse("other"))
        self.assertEqual((result.matched, result.open_qty), ("80", "20"))

    def test_wire_values_must_match_evidence(self):
        e = evidence()
        for patch in ({"po_id": uid(91)}, {"actual_at": "2026-12-14T09:00:00Z"},
                      {"evidence_ids": []}, {"evidence_ids": [e.artifact, e.artifact]},
                      {"evidence_ids": [uid(98)]}, {"recipient": "client-selected"},
                      {"nonstock_acceptances": []}, {"receipt_lines": []}):
            with self.subTest(patch=patch), self.assertRaises(Refused):
                self.add(**patch)
        for field, value in [("qty_received", "79"), ("condition", "DAMAGED"),
                             ("location_id", uid(19)), ("uom_id", uid(8)), ("lot_code", "WRONG"),
                             ("po_line_id", uid(99)), ("serial_codes", []), ("inspection_ref", uid(91))]:
            line = wire(e)["receipt_lines"][0]
            with self.subTest(field=field), self.assertRaises(Refused):
                self.add(receipt_lines=[line | {field: value}])
        self.assertEqual(self.book.history(), ())

    def test_foreign_and_unqualified_proof(self):
        for field in Scope.__dataclass_fields__:
            with self.subTest(field=field), self.assertRaises(Refused):
                self.add(fact=evidence(scope=replace(A, **{field: uid(99)})))
        for patch in (dict(version=4), dict(version=True), dict(kind="GENERIC"),
                      dict(subject="RECEIPT_LINE"), dict(subject_id=uid(94)), dict(verified=False),
                      dict(expired=True), dict(expired=None), dict(lot=None), dict(lot=""),
                      dict(inspected=None), dict(reviewed=False), dict(title_confirmed=False),
                      dict(condition="UNKNOWN"), dict(artifact="unknown"), dict(actual_at="now"),
                      dict(actual_at="2026-02-30T10:00:00Z")):
            with self.subTest(patch=patch), self.assertRaises(Refused):
                self.add(fact=evidence(**patch))
        self.assertEqual(self.book.history(), ())

    def test_no_implicit_tracking_fallback(self):
        for value in (None, "UNKNOWN", "UNTRACKED", "SERIAL"):
            with self.assertRaises(Refused):
                Reconciliation(replace(ORDER, tracking=value))

    def test_tracking_source_and_c032_closure(self):
        with self.assertRaises(Refused):
            Reconciliation(replace(ORDER, scope=replace(A, variant=uid(80))))
        for fields in (dict(tracking_version=None), dict(tracking_version=uid(43)),
                       dict(quality_hold=None), dict(recalled=None), dict(recalled=True)):
            with self.subTest(fields=fields), self.assertRaises(Refused):
                self.add(fact=evidence(**fields))
        self.assertEqual(self.book.history(), ())
        held = self.add(fact=evidence(quality_hold=True))
        self.assertEqual((held.quarantined, held.accepted), ("80", "0"))

    def test_quality_hold_and_damage_never_eligible_for_match(self):
        self.add(fact=evidence(qty="10", inspected=False))
        self.add("damaged", evidence(2, "20", condition="DAMAGED"))
        result = self.book.observe("bill", bill_for(uid(430), "30", "2.5"))
        self.assertEqual((result.quarantined, result.accepted, result.matched, result.disputed),
                         ("30", "0", "0", "30"))
        self.assertEqual(result.open_qty, "70")

    def test_source_dedup_is_independent_of_replay_key(self):
        self.add()
        for field in ("artifact", "occurrence", "docket_line"):
            with self.subTest(field=field), self.assertRaisesRegex(Refused, "duplicate delivery"):
                self.add("duplicate", evidence(2, "5", **{field: getattr(evidence(), field)}))
        with self.assertRaisesRegex(Refused, "conflicting replay"):
            self.add(fact=evidence(qty="60"))
        with self.assertRaises(Refused):
            self.add(fact=evidence(verified=False))
        self.assertEqual(len(self.book.history()), 1)

    def test_duplicate_invoice_never_consumes_quantity_twice(self):
        self.add()
        original = bill_for(uid(400), "50", "2.50")
        self.book.observe("first", original)
        with self.assertRaisesRegex(Refused, "duplicate invoice"):
            self.book.observe("second", original)
        with self.assertRaisesRegex(Refused, "price variance"):
            self.book.observe("second", bill_for(uid(401), "10", "2.51"))
        result = self.book.observe("third", bill_for(uid(402), "60", "2.50"))
        self.assertEqual((result.matched, result.disputed), ("80", "30"))

    def test_exact_scale_unknown_and_zero(self):
        for qty in (0, 1.1, True, "0", "-1", "0.0", ".1", "2.", "01", "1e1", "1\n", "১",
                    "0.0000000000001", "1" + "0" * 26):
            with self.subTest(qty=qty), self.assertRaises(Refused):
                self.add(fact=evidence(qty=qty))
        with self.assertRaisesRegex(Refused, "unrepresentable"):
            self.add(fact=evidence(qty="0.000000000001"))
        self.assertEqual(self.book.history(), ())
        self.assertIsNone(self.add(fact=evidence(certified_unit_cost=None)).accepted_value)
        self.book = Reconciliation(replace(ORDER, unit_price="0"))
        self.assertEqual(self.add(fact=evidence(certified_unit_cost="0")).accepted_value, "0")

    def test_serial_count_and_identity(self):
        with self.assertRaises(Refused):
            self.add(fact=evidence(qty="1", serials=("A",)))
        self.book = Reconciliation(replace(ORDER, tracking="LOT_SERIAL"))
        for qty, serials in [("1", ()), ("1.1", ("A",)), ("2", ("A", "A")),
                             ("1", ("a",)), ("2", ("A",)), ("1", (" A",))]:
            with self.subTest(qty=qty, serials=serials), self.assertRaises(Refused):
                self.add(fact=evidence(qty=qty, serials=serials))
        self.add(fact=evidence(qty="2", serials=("A", "B")))
        with self.assertRaisesRegex(Refused, "duplicate serial"):
            self.add("new", evidence(2, "1", serials=("B",)))
        self.assertEqual(self.book.current().accepted, "2")

    def test_same_key_race_and_conflicting_occurrences(self):
        def race(facts):
            gate = Barrier(len(facts))
            def attempt(pair):
                gate.wait(timeout=5)
                try:
                    return self.add(*pair).accepted
                except Refused as error:
                    return str(error)
            with ThreadPoolExecutor(max_workers=len(facts)) as pool:
                return sorted(pool.map(attempt, facts))

        self.assertEqual(race([("same", evidence())] * 8), ["80"] * 8)
        self.assertEqual(len(self.book.history()), 1)
        self.book = Reconciliation(ORDER)
        self.assertEqual(race([("a", evidence()), ("b", evidence(2))]), ["80", "overdelivery"])
        self.book = Reconciliation(replace(ORDER, tracking="LOT_SERIAL"))
        attempts = [(str(n), evidence(n, "1", serials=("Z",))) for n in (1, 2)]
        self.assertEqual(race(attempts), ["1", "duplicate serial"])
        self.assertEqual(self.book.current().accepted, "1")

    def test_concurrent_invoice_claims_share_one_ceiling(self):
        self.add()
        barrier = Barrier(6)

        def match(n):
            barrier.wait(timeout=5)
            return self.book.observe(f"bill{n}", bill_for(uid(700+n), "25", "2.5"))

        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(match, range(6)))
        end = self.book.current()
        self.assertEqual((end.matched, end.disputed, end.matched_value), ("80", "70", "200"))
        self.assertEqual(len(self.book.history()), 7)

    def test_unknown_or_independent_cost_does_not_become_price(self):
        self.add(fact=evidence(qty="4", certified_unit_cost="1.975"))
        result = self.book.observe("bill", bill_for(uid(401), "4", "2.5"))
        self.assertEqual((result.accepted_value, result.matched_value), ("7.9", "10"))
        result = self.add("more", evidence(2, "2", certified_unit_cost=None))
        self.assertIsNone(result.accepted_value)
        self.assertEqual(self.book.observe("undo", Reverse("more")).accepted_value, "7.9")

    def test_limits_exact_without_float_coercion(self):
        for invalid in ("1.000000001", "1" + "0" * 30, "-0.01", "1e2"):
            with self.assertRaises(Refused):
                Reconciliation(replace(ORDER, unit_price=invalid))
        largest = "9" * 26 + "." + "9" * 12
        self.book = Reconciliation(replace(ORDER, ordered=largest))
        first = self.add(fact=evidence(qty=largest, certified_unit_cost="10000"))
        self.assertEqual(first.accepted_value, "9" * 30 + "." + "9" * 8)
        self.assertEqual(first.open_qty, "0")
        self.book = Reconciliation(replace(ORDER, ordered=largest))
        with self.assertRaisesRegex(Refused, "unrepresentable"):
            self.add(fact=evidence(qty=largest, certified_unit_cost="10001"))
        self.assertEqual(self.book.history(), ())

    def test_history_restore_rejects_drift(self):
        self.add()
        self.add("second", evidence(2, "10"))
        old, new = self.book.history()
        digest = self.book.fingerprint()
        restored = Reconciliation.restore(ORDER, (old, new), digest)
        self.assertEqual(restored.history(), self.book.history())
        self.assertEqual(restored.observe("receive", old.fact, wire(old.fact)), old.totals)
        self.assertEqual(restored.current(), new.totals)
        for bad in [(new, old), (old,), (old, old), (replace(old, fact=replace(old.fact, lot="LOT8")), new),
                    (old, replace(new, totals=old.totals))]:
            with self.subTest(keys=[x.key for x in bad]), self.assertRaises(Refused):
                Reconciliation.restore(ORDER, bad, digest)

    def test_invoice_requires_original_scope_currency_and_target(self):
        self.add()
        bill = bill_for(uid(410), "10", "2.50")
        for bad in [replace(bill, delivery_key="absent"), replace(bill, currency="XXX"),
                    replace(bill, scope=replace(A, entity=uid(888))), replace(bill, billed="-1")]:
            with self.assertRaises(Refused):
                self.book.observe("bad", bad)
        self.assertEqual(len(self.book.history()), 1)

    def test_restore_original_allocation_instead_of_current_available(self):
        self.add()
        self.book.observe("a", bill_for(uid(410), "60", "2.50"))
        self.book.observe("b", bill_for(uid(411), "30", "2.50"))
        result = self.book.observe("reverse-a", Reverse("a"))
        self.assertEqual((result.matched, result.disputed), ("20", "10"))
        result = self.book.observe("c", bill_for(uid(412), "60", "2.50"))
        self.assertEqual((result.matched, result.disputed), ("80", "10"))
        result = self.book.observe("reverse-b", Reverse("b"))
        self.assertEqual((result.matched, result.disputed), ("60", "0"))

    def test_atomic_quantity_and_value_overflow(self):
        self.add(fact=evidence(qty="1"))
        self.book.observe("bill", bill_for(uid(450), "9" * 26, "2.5"))
        before = self.book.fingerprint()
        with self.assertRaisesRegex(Refused, "quantity overflow"):
            self.book.observe("next", bill_for(uid(451), "2", "2.5"))
        self.assertEqual(self.book.fingerprint(), before)
        self.assertEqual(self.book.current().disputed, str(10**26 - 2))

        self.book = Reconciliation(ORDER)
        self.add(fact=evidence(qty="1", certified_unit_cost="9" * 30))
        before = self.book.fingerprint()
        with self.assertRaisesRegex(Refused, "unrepresentable"):
            self.add("extra", evidence(2, "1", certified_unit_cost="1"))
        self.assertEqual(self.book.fingerprint(), before)
        self.assertEqual(self.add("extra", evidence(2, "1", certified_unit_cost="0")).accepted, "2")

    def test_serial_boundary(self):
        self.book = Reconciliation(replace(ORDER, tracking="LOT_SERIAL", ordered="1001"))
        serials = tuple(f"ITEM-{i}" for i in range(1001))
        with self.assertRaises(Refused):
            self.add(fact=evidence(qty="1001", serials=serials))
        self.assertEqual(self.add(fact=evidence(qty="1000", serials=serials[:1000])).open_qty, "1")

    def test_all_small_order_splits_and_disputes(self):
        for ordered in range(1, 11):
            for accepted in range(1, ordered + 1):
                for billed in range(1, 12):
                    self.book = Reconciliation(replace(ORDER, ordered=str(ordered)))
                    self.add(fact=evidence(qty=str(accepted)))
                    result = self.book.observe("bill", bill_for(uid(415), str(billed), "2.5"))
                    self.assertEqual(int(result.open_qty) + int(result.accepted), ordered)
                    self.assertEqual(int(result.matched) + int(result.disputed), billed)
                    self.assertEqual(int(result.matched), min(accepted, billed))


if __name__ == "__main__":
    unittest.main()
