"""MC04-CL-R01. Real non-root clusters, including the error path."""
import os
import subprocess
import sys
import unittest
from pathlib import Path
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
