"""MC06 R1-A correction against C46 and ordinary C47."""
from copy import deepcopy
import unittest

import intent
from test_intent import CONTEXT, CREATE, REVIEW, uid


class Correction(unittest.TestCase):
    def test_original_decimal_grammar(self):
        for text in ("00", "01", "00.1", "01.00", ".1", "1.", "1e3", "+1", "1\n", 1, True):
            for scale in (8, 12):
                with self.subTest(text=text, scale=scale), self.assertRaises(ValueError):
                    intent.numeric(text, scale)

    def test_line_key(self):
        for key in ("a b", "é", "x\n", "_?", "x\\x", "x"*161, [], None):
            wire = deepcopy(CREATE)
            wire["lines"][0]["line_key"] = key
            with self.subTest(key=key), self.assertRaises(ValueError):
                intent.target(wire, CONTEXT)
        wire["lines"][0]["line_key"] = "A9_b.:/-"
        intent.target(wire, CONTEXT)

    def test_non_objects_and_invalid_ids_even_if_source_matches(self):
        for obj in (None, 3, list(CREATE), {"lines": []}):
            with self.subTest(obj=obj), self.assertRaises(ValueError):
                intent.target(obj, CONTEXT)
        for key in ("period", "entity"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                intent.target(CREATE | {key+"_id": "not-uuid"}, CONTEXT | {key: "not-uuid"})
        for malformed in (None, 1, list(CREATE["lines"][0]), {"account_id": True}):
            with self.subTest(line=malformed), self.assertRaises(ValueError):
                intent.target(CREATE | {"lines": [malformed, CREATE["lines"][1]]}, CONTEXT)
        for value in (None, 1, [], uid(1).replace("-", "")):
            wire = deepcopy(CREATE)
            wire["lines"][0]["account_id"] = value
            with self.subTest(account=value), self.assertRaises(ValueError):
                intent.target(wire, CONTEXT)

    def test_evidence(self):
        ids = [uid(i) for i in range(1001)]
        for evidence in ([None], ["bad"], [1], [[]], [uid(9)]*2, ids, "wrong"):
            facts = {x: "a"*64 for x in evidence if not isinstance(x, list)}
            with self.subTest(count=len(evidence)), self.assertRaises(ValueError):
                intent.target(CREATE | {"evidence_ids": evidence}, CONTEXT | {"evidence": facts})
        intent.target(CREATE | {"evidence_ids": ids[:1000]},
                      CONTEXT | {"evidence": {x: "a"*64 for x in ids[:1000]}})

    def test_currency_comes_from_entity(self):
        wire = deepcopy(CREATE)
        for row in wire["lines"]:
            row["currency"] = "BDT"
        ctx = CONTEXT | {"currency": "BDT"}
        self.assertEqual(intent.target(wire, ctx)["currency"], "BDT")
        with self.assertRaises(ValueError):
            intent.target(CREATE, ctx)

    def test_original_apply_and_result(self):
        basis, digest = uid(43), "d"*64
        apply = CREATE | {"posting_basis_id": basis, "posting_basis_digest": digest}
        approved = intent.target(CREATE, CONTEXT)
        self.assertEqual(intent.apply_target(apply, CONTEXT, basis, digest, approved), approved)
        for change in ({"posting_basis_id": uid(44)}, {"posting_basis_digest": "a"*64},
                       {"review_id": uid(12)}, {"lines": list(reversed(CREATE["lines"]))}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                intent.apply_target(apply | change, CONTEXT, basis, digest, approved)
        with self.assertRaises(ValueError):
            intent.apply_target(apply, CONTEXT | {"revision": 2}, basis, digest, approved)

    def test_reversal_rejects_malformed_matching_projection(self):
        wire = dict(journal_id=uid(7), correction_period_id=uid(10), reason="r", evidence_ids=[])
        original = dict(journal_id=uid(7), receipt_id=uid(8), slot_id=uid(9), version=1,
                        request_id=uid(11), dependent=False, reversed=False, reversal=False, lines=CREATE["lines"])
        binding = dict(receipt_id=uid(8), slot_id=uid(9), version=1, request_id=uid(12),
                       schema="M001-reverse-1", open=True, branch="ordinary", lines=CREATE["lines"])
        context = intent.target(CREATE, CONTEXT) | dict(action="ReverseJournal", digest="c"*64, now=19)
        binding.update(approval=REVIEW | dict(action="ReverseJournal", request_id=uid(12)), digest="c"*64)
        self.assertEqual(len(intent.inverse(original, wire, [binding | wire], context)), 2)
        for change in ({"reason": ["x"]}, {"evidence_ids": ["bad"]}, {"correction_period_id": 3},
                       {"evidence_ids": [uid(9)]*2}, {"journal_id": "not-uuid"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                intent.inverse(original | {"journal_id": change.get("journal_id", uid(7))},
                               wire | change, [binding | wire | change], context)


if __name__ == "__main__":
    unittest.main(verbosity=2)
