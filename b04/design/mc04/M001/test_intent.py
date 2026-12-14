"""M001 detached R1-A contract vectors. No native effect, authorization or registry."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import sys
import unittest
from uuid import UUID

from intent import target, approval, retry, inverse

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT / "b04/codex-local"))
from run_pg import cluster, migration_sql


def uid(n):
    return str(UUID(int=n))


def line(n, debit, credit):
    return dict(line_key=f"L{n}", account_id=uid(n), debit_base=debit, credit_base=credit,
                transaction_amount=credit if debit == "0" else debit, fx_rate="1", currency="XTS")


CREATE = dict(entity_id=uid(7), period_id=uid(8), evidence_ids=[uid(9)],
              lines=[line(1, "12.50000000", "0"), line(2, "0", "12.5")])
# Scenario input only. No business identity, grant, approval or eligibility inferred.
CONTEXT = dict(tenant=uid(10), scope=uid(11), actor=uid(12), source=uid(13), revision=1, currency="XTS",
               chart=uid(14), book=uid(15), policy=uid(16), settings=uid(17),
               assignment="a"*64, evidence={uid(9): "b"*64}, key="fixture-1",
               entity=uid(7), period=uid(8), eligible={uid(n): 1 for n in (1, 2, 3)})
REVIEW = dict(state="APPROVED", reviewer=uid(19), current=True, expires=20, tenant=uid(10),
              scope=uid(11), amount="12.5", currency="XTS", digest="c"*64, used=False, cap="20",
              requested_by=uid(12), policy=uid(16), action="PostJournal", quorum=True)


class Intent(unittest.TestCase):
    def test_amount(self):
        self.assertEqual(target(CREATE, CONTEXT)["amount"], "12.5")
        split = [line(1, "10.12345678", "0"), line(2, "0.87654322", "0"), line(3, "0", "11")]
        self.assertEqual(target(CREATE | {"lines": split}, CONTEXT)["amount"], "11")
        for value in ("1.00000001", "1000000000000000000", "1e2", "-1", "0", "1.000000000"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                target(CREATE | {"lines": [line(1, value, "0"), line(2, "0", value)]}, CONTEXT)

    def test_closed_shape(self):
        for change in ({"line_key": "L2"}, {"account_id": uid(100)}, {"dimension_ref": None},
                       {"currency": "USD"}, {"fx_rate": "2"}, {"debit_base": "11", "transaction_amount": "11"},
                       {"credit_base": "1"}, {"transaction_amount": "1"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                wire = deepcopy(CREATE)
                wire["lines"][0].update(change)
                target(wire, CONTEXT)
        for change in ({"review_id": uid(1)}, {"posting_basis_id": uid(1)}, {"lines": []},
                       {"entity_id": uid(1)}, {"evidence_ids": [uid(5)]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                target(CREATE | change, CONTEXT)
        with self.assertRaises(ValueError):
            target(CREATE, CONTEXT | {"eligible": {}})

    def test_replay(self):
        old = target(CREATE, CONTEXT)
        self.assertEqual(retry(old, old), "replay")
        fresh = target(CREATE, CONTEXT | {"key": "another", "source": uid(55)})
        self.assertEqual(retry(old, fresh), "distinct")
        for change in ({"key": "new"}, {"chart": uid(50)}, {"actor": uid(90)},
                       {"source": uid(51)}, {"revision": 2}, {"settings": uid(75)}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                retry(old, target(CREATE, CONTEXT | change))

    def test_review_after_wait(self):
        obj = target(CREATE, CONTEXT)
        approval(obj, REVIEW, "c"*64, now=19)
        for change in ({"expires": 19}, {"current": False}, {"tenant": uid(21)}, {"scope": uid(22)},
                       {"state": "ADOPTED"}, {"used": True}, {"amount": "12.50"}, {"currency": "USD"},
                       {"digest": "d"*64}, {"reviewer": uid(12)}, {"cap": "12.49"},
                       {"action": "ReverseJournal"}, {"policy": uid(21)}, {"quorum": False},
                       {"reviewer": None}, {"requested_by": uid(19)}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                approval(obj, REVIEW | change, "c"*64, now=19)

    def test_exact_binding(self):
        obj = target(CREATE, CONTEXT)
        with self.assertRaises(ValueError):
            approval(obj, REVIEW, "c"*64, now=20)
        for change in ({"lines": CREATE["lines"] * 501}, {"lines": CREATE["lines"][:1]},
                       {"evidence_ids": [uid(9), uid(9)]}, {"period_id": uid(6)}):
            with self.assertRaises(ValueError):
                target(CREATE | change, CONTEXT)
        bad = deepcopy(CREATE)
        bad["lines"][0]["transaction_amount"] = "12.5000000000001"
        with self.assertRaises(ValueError):
            target(bad, CONTEXT)

    def test_ordinary_reversal(self):
        post = target(CREATE, CONTEXT)
        original = dict(journal_id=uid(30), receipt_id=uid(31), slot_id=uid(32), version=1,
                        request_id=uid(33), dependent=False, reversed=False, reversal=False, lines=post["lines"])
        wire = dict(journal_id=uid(30), reason="correction", correction_period_id=uid(35), evidence_ids=[uid(9)])
        binding = dict(wire, receipt_id=uid(31), version=1, slot_id=uid(32), request_id=uid(34),
                       branch="ordinary", open=True, lines=deepcopy(post["lines"]), schema="M001-reverse-1")
        review = REVIEW | {"action": "ReverseJournal", "request_id": uid(34)}
        binding.update(approval=review, digest="c"*64)
        context = post | {"action":"ReverseJournal", "digest":"c"*64, "now":19}
        result = inverse(original, wire, [binding], context)
        for a, b in zip(post["lines"], result, strict=True):
            self.assertEqual(b, a | {"debit_base": a["credit_base"], "credit_base": a["debit_base"]})
        for change in ({"request_id": uid(33)}, {"state":"SUBMITTED"}, {"action":"PostJournal"},
                       {"digest":"d"*64}, {"reviewer":uid(12)}, {"current":False}, {"expires":19},
                       {"used":True}, {"cap":"12.49"}, {"policy":uid(77)}, {"scope":uid(76)}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                inverse(original,wire,[binding | {"approval": review | change}], context)
        with self.assertRaises(ValueError):
            inverse(original,wire,[binding | {"approval": None}], context)
        with self.assertRaises(ValueError):
            inverse(original,wire,[binding | {"digest":"b"*64}], context)
        for change in ({"dependent": True}, {"reversal": True}, {"reversed": True}, {"version": 2}):
            with self.assertRaises(ValueError):
                inverse(original | change, wire, [binding], context)
        for candidates in ([], [binding, binding], [binding | {"open": False}], [binding | {"branch": "FC11"}],
                           [binding | {"request_id": uid(33)}], [binding | {"reason": "other"}],
                           [binding | {"lines": []}], [binding | {"receipt_id": uid(71)}],
                           [binding | {"schema": "unreviewed"}]):
            with self.assertRaises(ValueError):
                inverse(original, wire, candidates, context)

    def test_postgres_golden(self):
        proposal = target(CREATE, CONTEXT)
        with cluster() as server:
            server.sql(migration_sql(ROOT / "migrations"))
            self.assertEqual(server.sql("SELECT max(sequence) FROM foundation.migration"), "82")
            # Read back the installed contracts. There is no approval writer in this test.
            installed = server.sql("""
                SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE n.nspname IN ('api','pol') AND p.proname IN ('_open_request','request_effect_approval',
                  '_enforce_native_effect','effect_approval_valid','_adopt_request','_payload_hash')
                ORDER BY p.proname""")
            self.assertEqual(len(installed.splitlines()), 6)
            print(installed)
            for name, clauses in {
                "effect_approval_valid": ["r.state='APPROVED'", "r.payload->>'amount'=p_amount",
                                          "r.payload->>'effect_digest'=p_effect_digest"],
                "_adopt_request": ["SET state='ADOPTED'", "pol.review_intent_consumption"],
                "_enforce_native_effect": ["pol.effect_approval_valid(", "INSERT INTO pol.effect_enforcement"],
            }.items():
                body = server.sql(f"SELECT prosrc FROM pg_proc WHERE proname='{name}'")
                for clause in clauses:
                    self.assertIn(clause, body)
            holds = server.sql("""SELECT conname FROM pg_constraint WHERE conname IN
                ('journal_unadmitted','journal_line_unadmitted','effect_binding_unadmitted_journal_id')
                AND convalidated ORDER BY conname""")
            self.assertEqual(len(holds.splitlines()), 3)
            print(holds)
            # PostgreSQL, not json.dumps, chooses the exact preimage.
            def codec(obj):
                data = json.dumps(obj).encode().hex()
                return server.sql("SELECT encode(convert_to(p::text,'UTF8'),'hex'),api._payload_hash(p)"
                                  f" FROM (SELECT convert_from(decode('{data}','hex'),'UTF8')::jsonb p) q")
            raw, digest = codec(proposal).split("|")
            self.assertEqual(sha256(bytes.fromhex(raw)).hexdigest(), digest)
            self.assertEqual(bytes.fromhex(raw), (HERE / "target.json").read_bytes().removesuffix(b"\n"))
            self.assertEqual(digest, (HERE / "target.sha256").read_text().strip())
            self.assertNotEqual(codec(proposal | {"key": "other"}).split("|")[1], digest)
            print("038 api._payload_hash", digest, len(bytes.fromhex(raw)), "bytes")


if __name__ == "__main__":
    unittest.main(verbosity=2)
