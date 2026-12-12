"""MC04-CL-R01. Real non-root clusters, including the error path."""
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

import run_pg


class NativeTest(unittest.TestCase):
    def test_no_target_or_script_input(self):
        for arg in ("postgresql://remote/db", "--host=remote", "../../tests/x", "b04-s1;id"):
            result = subprocess.run([sys.executable, run_pg.__file__, arg], capture_output=True)
            self.assertEqual(result.returncode, 2, arg)
        with patch.dict(os.environ, {"CORE10_PG_BIN": "relative"}):
            with self.assertRaises(ValueError):
                run_pg.runtime()

    def test_required_cases_cannot_be_absent_or_deferred(self):
        passed = {"status": "PASS"}
        original = {f"F-{n}": passed for n in range(11, 15)}
        required = original | {"MC04-CL-R03": passed, "MC04-CL-R03-expiry": passed}
        for key in required:
            remaining = {k: v for k, v in required.items() if k != key}
            with self.assertRaises(RuntimeError):
                run_pg.check_cases("b04-s1", remaining)
            with self.assertRaises(RuntimeError):
                run_pg.check_cases("b04-s1", remaining | {
                    key: {"status": "NOT_RUN", "observed": {"not_run_reentry": ["later"]}}})
        with self.assertRaises(RuntimeError):
            run_pg.check_cases("b04-s1", required | {
                "other": {"status": "NOT_RUN", "observed": {"not_run_reentry": "invalid"}}})
        run_pg.check_cases("b04-s1", required)

    def test_manual_demand_requires_all_five_passes_and_treasury_boundary(self):
        required = {f"MC04-S7MD-{i:02}": {"status": "PASS"} for i in range(1, 6)}
        required["MC04-FIN02-R01"] = {"status": "PASS"}
        run_pg.check_cases("b04-s7md", required)
        for key in required:
            others = {k:v for k,v in required.items() if k != key}
            with self.assertRaises(RuntimeError):
                run_pg.check_cases("b04-s7md", others)
            with self.assertRaises(RuntimeError):
                run_pg.check_cases("b04-s7md", others | {
                    key: {"status": "NOT_RUN", "observed": {"not_run_reentry": ["later"]}}})

    def test_isolated_and_cleaned(self):
        with patch.dict(os.environ, {"PGHOST": "remote", "PGSERVICE": "dirty", "PGOPTIONS": "-c bad=1"}):
            with run_pg.cluster() as first:
                first.sql("CREATE TABLE sample AS SELECT 21 AS n")
                with self.assertRaisesRegex(RuntimeError, "injected"):
                    with run_pg.cluster() as second:
                        self.assertNotEqual(first.socket, second.socket)
                        self.assertEqual(second.sql("SELECT to_regclass('sample') IS NULL"), "t")
                        self.assertEqual(second.socket.stat().st_mode & 0o777, 0o700)
                        self.assertFalse(any(k in second.env for k in ("PGHOST", "PGSERVICE", "PGOPTIONS")))
                        raise RuntimeError("injected")
                self.assertFalse(second.socket.parent.exists())
                first.sql("CREATE DATABASE copy")
                first.sql(first.dump("postgres"), "copy")
                self.assertEqual(first.sql("SELECT n FROM sample", "copy"), "21")
                with self.assertRaises(ValueError):
                    first.sql("SELECT 1", "host=remote")
                with self.assertRaises(ValueError):
                    first.dump("-f/tmp/bad")
            self.assertFalse(first.socket.parent.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
