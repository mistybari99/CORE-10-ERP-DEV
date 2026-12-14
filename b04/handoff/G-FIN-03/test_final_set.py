"""Detached G2A vectors. No ERP schema, public writer or deployable dispatcher."""
from pathlib import Path
import sys
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "codex-local"))
from run_pg import cluster

# Toy keys and test digests only. Deliberately independent of native hash conventions.
START = """
BEGIN;
INSERT INTO basis VALUES (1, 10, 'manual-1', 'summary-1');
INSERT INTO journal VALUES (1, 10, 20, 'manual-1', 'summary-1', 'lines-1');
INSERT INTO item VALUES (20, 31, 12.50), (20, 32, -12.50);
INSERT INTO enforcement VALUES (1, 10, 'manual-1', 'summary-1');
INSERT INTO slot VALUES (1,10,40,50,'FIN','FIN_JOURNAL',20,'lines-1','manual-1',1);
INSERT INTO binding VALUES (1,50,40,'FIN_JOURNAL',20,'lines-1');
INSERT INTO receipt VALUES (1,10,'PostJournal','0.15-e14-design','MANUAL',20,
  ARRAY[31,32], '[{"kind":"ops.committed_effect_slot","id":40}]');
"""
COUNT = """SELECT (SELECT count(*) FROM basis), (SELECT count(*) FROM enforcement),
 (SELECT count(*) FROM journal), (SELECT count(*) FROM item), (SELECT count(*) FROM slot),
 (SELECT count(*) FROM binding), (SELECT count(*) FROM receipt)"""
READ = """SELECT row_to_json(r)::text FROM receipt r JOIN basis b USING (tenant,occ)
 WHERE b.source='manual-1' AND b.summary='summary-1' AND r.tenant=1 AND r.occ=10"""
EXTRA = """INSERT INTO slot VALUES (1,10,41,51,'FIN','FIN_JOURNAL',20,'lines-1','manual-1',2);
 INSERT INTO binding VALUES (1,51,41,'FIN_JOURNAL',20,'lines-1');"""
BAD = {
    "missing slot": "DELETE FROM slot;",
    "late extra slot": EXTRA,
    "missing receipt": "DELETE FROM receipt;",
    "duplicate receipt": "INSERT INTO receipt SELECT * FROM receipt;",
    "extra reference": """UPDATE receipt SET refs=refs || refs;""",
    "wrong ref": """UPDATE receipt SET refs='[{"kind":"ops.committed_effect_slot","id":41}]';""",
    "missing refs": "UPDATE receipt SET refs='[]';",
    "unrelated kind": "UPDATE slot SET kind='INV_MOVEMENT';",
    "other owner": "UPDATE slot SET domain='PAY';",
    "foreign slot": "UPDATE slot SET tenant=2;",
    "foreign occurrence": "UPDATE slot SET occ=11;",
    "wrong target": "UPDATE slot SET target=21;",
    "wrong source": "UPDATE slot SET source='manual-2';",
    "wrong ordinal": "UPDATE slot SET ordinal=2;",
    "orphan binding": "INSERT INTO binding SELECT 1,51,41,kind,target,digest FROM binding;",
    "duplicate binding": "INSERT INTO binding SELECT * FROM binding;",
    "missing binding": "DELETE FROM binding;",
    "foreign binding": "UPDATE binding SET tenant=2;",
    "repoint binding": "UPDATE binding SET slot_id=41;",
    "broken reverse": "UPDATE slot SET binding_id=51;",
    "binding kind": "UPDATE binding SET kind='TRE_COMMITMENT';",
    "mismatched journal": "UPDATE binding SET target=21;",
    "forged digest": "UPDATE binding SET digest='bad'; UPDATE slot SET digest='bad';",
    "missing enforcement": "DELETE FROM enforcement;",
    "approval mismatch": "UPDATE basis SET summary='wrong';",
    "missing line": "DELETE FROM item WHERE id=32;",
    "unbalanced": "UPDATE item SET amount=11 WHERE id=31;",
    "wrong result": "UPDATE receipt SET line_ids=ARRAY[31,31];",
    "wrong action": "UPDATE receipt SET action='ReserveHeadroom';",
    "wrong version": "UPDATE receipt SET version='future';",
    "wrong branch": "UPDATE receipt SET branch='OTHER';",
}


class FinalSet(unittest.TestCase):
    def test_commit_and_restore(self):
        with cluster() as server:
            server.sql("CREATE DATABASE vectors")
            def sql(statement, **kw):
                return server.sql(statement, "vectors", **kw)
            sql((HERE / "vector.sql").read_text())
            for name, mutation in BAD.items():
                with self.subTest(case=name):
                    # Error must be at COMMIT. A malformed test or earlier
                    # constraint failure must never count as a denial.
                    output = sql(START + mutation + " SELECT 'before commit'; COMMIT;",
                                 failure="vector_final_set")
                    self.assertEqual(output, "before commit")
                    self.assertEqual(sql(COUNT), "0|0|0|0|0|0|0")
            sql(START + "COMMIT;")
            saved = sql(READ)
            self.assertTrue(saved)
            for db in ("vectors", "restored"):
                if db == "restored":
                    server.sql("CREATE DATABASE restored")
                    server.sql(server.dump("vectors"), db)
                for mutation in (EXTRA, "INSERT INTO binding SELECT * FROM binding;"):
                    server.sql("BEGIN;" + mutation + "COMMIT;", db, failure="vector_final_set")
                # Retry only the exact fixture origin/summary. Identical retries
                # are read-only and a second attempted write cannot commit.
                server.sql(START + "COMMIT;", db, failure="vector_final_set")
                self.assertEqual(server.sql(READ, db), saved)
                self.assertEqual(server.sql(READ.replace("summary-1", "other"), db), "")
                self.assertEqual(server.sql(READ.replace("manual-1", "other"), db), "")
                self.assertEqual(server.sql(COUNT, db), "1|1|1|2|1|1|1")
            print(len(BAD), "deferred denials, zero residual rows, late inserts refused, exact readback on restore")


if __name__ == "__main__":
    unittest.main(verbosity=2)
