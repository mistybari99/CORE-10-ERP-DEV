"""Verify /35 and C134 against the actual held lane storage on PG17."""
import json
import subprocess
from pathlib import Path
import sys
import unittest

from test_purchase import Q, T, DEC, ACTOR, uid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT / "b04/codex-local"))
from run_pg import cluster, migration_sql


def literal(value):
    return "convert_from(decode('%s','hex'),'UTF8')::jsonb" % json.dumps(value).encode().hex()


class NativeBoundary(unittest.TestCase):
    def test_c134(self):
        with cluster() as server:
            server.sql("CREATE DATABASE supply")
            def run(sql, failure=None):
                return server.sql(sql, "supply", failure=failure)
            run(migration_sql(ROOT / "migrations"))
            sql = HERE / "qualification.sql"
            if sql.exists():
                run(sql.read_text())
            apply = Q | {"review_id": DEC}
            def check(wire, mode, reason=None):
                return run(f"SELECT pur._qualification_intent({literal(wire)},{mode})",reason)
            self.assertEqual(json.loads(check(Q,"false")), Q)
            self.assertEqual(json.loads(check(apply,"true")), Q)
            check(Q, "true", "qualification_wire_invalid")
            check(apply, "false", "qualification_wire_invalid")
            for change in ({"supplier_id":None},{"scope_id":"bad"},{"qualification":"a b"},
                           {"qualification":111},{"qualification":"q"*161},{"review_id":False},
                           {"evidence_id":[]},{"state":"ACTIVE"},{"issuer_id":uid(11)},
                           {"valid_to":"infinity"},{"valid_to":"2027-02-29T00:00:00Z"},
                           {"valid_to":"2027-04-01T00:00:00"}):
                check(apply | change,"true","qualification_wire_invalid")
            run(f"SELECT pur._qualification_source('{T}','{ACTOR}',{literal(apply)})",
                "supplier_evidence_held")
            run(f"SET ROLE c10_app_writer; SELECT pur._qualification_source('{T}','{ACTOR}',{literal(apply)})",
                "permission denied")
            holds = """SELECT string_agg(action_key||'/'||subject_kind,',' ORDER BY action_key)
                FROM iam.grantable_action WHERE state='HELD' AND action_key IN
                ('RegisterEvidenceArtifact','ApproveSupplierQualification','PublishRFQ',
                 'RecordSupplierQuote','AuthorizePurchase')"""
            self.assertEqual(run(holds), "ApproveSupplierQualification/NONMONETARY,AuthorizePurchase/MONETARY,"
                             "PublishRFQ/MONETARY,RecordSupplierQuote/MONETARY,RegisterEvidenceArtifact/NONMONETARY")
            invariant = """SELECT (SELECT count(*) FROM pur.supplier_qualification),
                (SELECT count(*) FROM pur.supplier_quote),(SELECT count(*) FROM ops.evidence_artifact),
                (SELECT count(*) FROM pol.effect_enforcement),(SELECT count(*) FROM ops.command_receipt),
                (SELECT count(*) FROM pg_constraint WHERE NOT convalidated),
                (SELECT count(*) FROM pg_constraint WHERE conname IN
                   ('supplier_qualification_unadmitted','supplier_quote_unadmitted') AND convalidated)"""
            self.assertEqual(run(invariant), "0|0|0|0|0|0|2")
            acl = """SELECT relrowsecurity AND relforcerowsecurity
              AND NOT has_table_privilege('c10_app_writer',oid,'INSERT,UPDATE,DELETE')
              AND NOT EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='pur'::regnamespace
                              AND p.proname IN ('_qualification_intent','_qualification_source','_qualification_party')
                              AND (p.prosecdef OR has_function_privilege('c10_app_writer',p.oid,'EXECUTE')
                                 OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE')
                                 OR has_function_privilege('public',p.oid,'EXECUTE')))
              FROM pg_class WHERE oid='pur.qualification_source'::regclass"""
            self.assertEqual(run(acl),"t")
            attempt = "DELETE FROM pur.qualification_source WHERE false"
            run(attempt, "qualification_source identity is immutable")
            server.sql("CREATE DATABASE restored")
            server.sql(server.dump("supply"),"restored")
            self.assertEqual(server.sql(invariant,"restored"),run(invariant))
            self.assertEqual(server.sql(holds,"restored"),run(holds))
            self.assertEqual(server.sql(acl,"restored"),"t")
            server.sql(attempt,"restored",failure="qualification_source identity is immutable")
            print("C134 /35 exact intent/apply, 14 wire denials, missing source and ACL denial, restore, five holds")
            subprocess.run(["node", HERE / "supplier.mjs", "local", server.socket, "supply"],
                           cwd=ROOT, env=server.env, timeout=90, check=True)
            self.assertEqual(run(holds),server.sql(holds,"restored"))
            self.assertEqual(run("""SELECT (SELECT count(*) FROM pur.qualification_source),
                (SELECT count(*) FROM pur.supplier_qualification),(SELECT count(*) FROM pur.supplier_quote),
                (SELECT count(*) FROM pol.effect_enforcement)"""),"0|0|0|0")


if __name__ == "__main__":
    unittest.main(verbosity=2)
