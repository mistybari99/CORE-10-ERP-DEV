"""Exercise the M001 candidate in a clean 001–082 database, never a shared database."""
from copy import deepcopy
import json
import subprocess
import unittest

from test_intent import CREATE, HERE, ROOT, cluster, line, migration_sql, uid


def literal(obj):
    return "convert_from(decode('%s','hex'),'UTF8')::jsonb" % json.dumps(obj).encode().hex()


class Candidate(unittest.TestCase):
    def test_candidate(self):
        with cluster() as pg:
            pg.sql("CREATE DATABASE candidate")
            def run(sql, failure=None):
                return pg.sql(sql, "candidate", failure=failure)

            run(migration_sql(ROOT / "migrations"))
            candidate = HERE / "candidate.sql"
            if candidate.exists():
                run(candidate.read_text())
            def shape(wire, currency="XTS", failure=None):
                return run(f"SELECT fin._manual_shape({literal(wire)},'{currency}')", failure)
            self.assertEqual(json.loads(shape(CREATE))["amount"], "12.5")
            split = [line(1, "10.12345678", "0"), line(2, "0.87654322", "0"), line(3, "0", "11")]
            normalized = json.loads(shape(CREATE | {"lines": split}))
            self.assertEqual(normalized["amount"], "11")
            self.assertEqual([r["ordinal"] for r in normalized["lines"]], [1, 2, 3])
            local = deepcopy(CREATE)
            for row in local["lines"]:
                row["currency"] = "BDT"
            self.assertEqual(json.loads(shape(local, "BDT"))["currency"], "BDT")
            rejected = [local, None, [], {}, CREATE | {"posting_basis_id": uid(2)},
                        CREATE | {"period_id": "not a uuid"}, CREATE | {"evidence_ids": [uid(9)]*2},
                        CREATE | {"evidence_ids": [uid(i) for i in range(1001)]},
                        CREATE | {"lines": [CREATE["lines"][0]]}, CREATE | {"lines": [None, {}]}]
            for amount in ("01", "00.1", "1.00000001", "1000000000000000000", "0", "-2"):
                rejected.append(CREATE | {"lines": [line(1, amount, "0"), line(2, "0", amount)]})
            for change in ({"line_key": "L2"}, {"line_key": "é"}, {"line_key": "x\n"},
                           {"credit_base": "2"}, {"transaction_amount": 12.5}, {"fx_rate": "01"},
                           {"transaction_amount": "1"}, {"account_id": None}, {"dimension_ref": None}):
                wire = deepcopy(CREATE)
                wire["lines"][0].update(change)
                rejected.append(wire)
            for wire in rejected:
                shape(wire, failure="manual_wire_invalid")
            print("C46 native normalization and denials", len(rejected))
            reversal = {"journal_id": uid(31), "correction_period_id": uid(32),
                        "reason": "Reclassify", "evidence_ids": [uid(33)]}
            def invert(wire, original=CREATE, failure=None):
                return run(f"SELECT fin._manual_inverse({literal(wire)},{literal(original)},'XTS')", failure)
            projection = json.loads(invert(reversal))
            self.assertEqual(projection["target"], reversal)
            self.assertEqual(projection["amount"], "12.5")
            original = json.loads(shape(CREATE))["lines"]
            self.assertEqual(projection["lines"],
                             [r | {"credit_base": r["debit_base"], "debit_base": r["credit_base"]}
                              for r in original])
            bad = [None, [], {}, reversal | {"review_id": uid(34)}, reversal | {"journal_id": None},
                   reversal | {"reason": ""}, reversal | {"reason": 4}, reversal | {"reason": "a"*4001},
                   reversal | {"correction_period_id": "x"}, reversal | {"evidence_ids": [uid(1)]*2},
                   reversal | {"evidence_ids": [None]}, reversal | {"evidence_ids": {}},
                   reversal | {"evidence_ids": [uid(i) for i in range(1001)]}]
            for wire in bad:
                invert(wire, failure="manual_reversal_invalid")
            invert(reversal, local, "manual_wire_invalid")
            lookup = f"SELECT fin._manual_reversal_source('{uid(20)}',{literal(reversal)})"
            run(lookup, "manual_original_held")
            run(f"SELECT fin._manual_reviewers('{uid(20)}','{uid(21)}','{uid(22)}','{uid(23)}')",
                "manual_reviewer_held")
            run(f"SELECT fin._manual_reversal_review('unbound','{uid(20)}',{literal(reversal)})",
                "provider-signed subject binding is not configured")
            run("SET ROLE c10_app_writer; " + lookup, "permission denied")
            print("C47 exact inverse, missing original, private ACL and denials", len(bad))
            run("SET ROLE c10_app_writer; SELECT fin._manual_shape('{}','XTS')", "permission denied")
            run(f"SELECT fin._manual_resolve('{uid(20)}','{uid(21)}',{literal(CREATE)})",
                "manual_source_held")
            run(f"SELECT fin._manual_request('unbound','{uid(20)}','{uid(21)}',{literal(CREATE)},'k')",
                "provider-signed subject binding is not configured")
            run(f"SELECT fin._manual_apply_guard('unbound','{uid(20)}',{literal(CREATE)})",
                "provider-signed subject binding is not configured")
            self.assertEqual(run("""SELECT count(*) FROM pg_proc
                WHERE pronamespace='fin'::regnamespace AND proname LIKE '_manual_%'
                AND (prosecdef OR has_function_privilege('c10_app_writer',oid,'EXECUTE'))"""), "0")
            self.assertEqual(run("""SELECT count(*) FROM pg_constraint WHERE convalidated
                AND conname IN ('journal_unadmitted','journal_line_unadmitted',
                                'effect_binding_unadmitted_journal_id')"""), "3")
            self.assertEqual(run("""SELECT count(*) FROM iam.grantable_action WHERE state='HELD'
                AND action_key IN ('PostJournal','ReverseJournal')"""), "2")
            check = """
            SELECT count(*),bool_and(relrowsecurity AND relforcerowsecurity AND
                NOT has_table_privilege('c10_app_writer',oid,'INSERT,UPDATE,DELETE'))
            FROM pg_class WHERE relnamespace='fin'::regnamespace AND relkind='r'
             AND relname IN ('manual_eligibility','manual_origin','manual_intent','manual_intent_line')"""
            self.assertEqual(run(check), "4|t")
            for name in ("manual_eligibility", "manual_origin", "manual_intent", "manual_intent_line"):
                run(f"DELETE FROM fin.{name} WHERE false", f"{name} identity is immutable")
            self.assertEqual(run("SELECT count(*) FROM pg_constraint WHERE NOT convalidated"), "0")
            counts = """SELECT (SELECT count(*) FROM fin.journal),(SELECT count(*) FROM fin.manual_intent),
               (SELECT count(*) FROM pol.effect_enforcement),(SELECT count(*) FROM ops.command_receipt)"""
            self.assertEqual(run(counts), "0|0|0|0")
            pg.sql("CREATE DATABASE restored")
            pg.sql(pg.dump("candidate"), "restored")
            self.assertEqual(pg.sql(check, "restored"), "4|t")
            pg.sql("DELETE FROM fin.manual_intent WHERE false", "restored",
                   failure="manual_intent identity is immutable")
            self.assertEqual(pg.sql(counts, "restored"), "0|0|0|0")
            pg.sql(lookup, "restored", failure="manual_original_held")
            self.assertEqual(pg.sql(f"SELECT fin._manual_shape({literal(CREATE)},'XTS')", "restored"),
                             shape(CREATE))
            print("PG17 restore, forced RLS, denied direct writes, unchanged native holds")
            # Exercise the reviewer predicate on an admitted 041 route. Never
            # seed an approval or allow PostJournal to acquire a grant.
            subprocess.run(["node", HERE / "reviewers.mjs", "local", pg.socket, "candidate"],
                           cwd=ROOT, env=pg.env, timeout=90, check=True)
            self.assertEqual(run("SELECT count(*) FROM fin.journal"), "0")
            self.assertEqual(run("SELECT count(*) FROM pol.effect_enforcement"), "0")


if __name__ == "__main__":
    unittest.main(verbosity=2)
