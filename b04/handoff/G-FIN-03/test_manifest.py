"""FIN03-P01..04. Exercise actual accepted inputs and the lane's own runner."""
import copy
import tempfile
from pathlib import Path
import unittest

import manifest as m


class ManifestTest(unittest.TestCase):
    def test_exact_reconstruction(self):
        first, second = m.build(), m.build()
        self.assertEqual(len(first["patches"]), 64)
        self.assertEqual(len(first["targets"]), 11)
        self.assertEqual(m.encode(first), m.encode(second))
        self.assertEqual(m.FILE.read_bytes(), m.encode(first))
        self.assertNotEqual(first["input_sha256"], first["candidate_sha256"])
        print("two private reconstructions", first["candidate_sha256"], second["candidate_sha256"])

    def test_stale_source_and_patch(self):
        with m.source() as tree:
            inventory = m.inventory(tree)
            patch = tree / inventory[0]["path"]
            data = patch.read_bytes()
            patch.unlink()
            with self.assertRaisesRegex(ValueError, "inventory"):
                m.validate_inputs(tree)
            patch.write_bytes(data + b"\n")
            with self.assertRaisesRegex(ValueError, "changed"):
                m.validate_inputs(tree)
            patch.write_bytes(data)
            (tree / inventory[0]["target"]).write_text("wrong base")
            with self.assertRaisesRegex(ValueError, "changed"):
                m.validate_inputs(tree)

    def test_bad_manifest(self):
        actual = m.build()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "manifest.json"
            with self.assertRaisesRegex(ValueError, "missing"):
                m.check(path, actual)
            for field in ("source", "candidate_sha256", "patches", "targets"):
                with self.subTest(field=field):
                    bad = copy.deepcopy(actual)
                    if field == "patches":
                        bad[field][0:2] = reversed(bad[field][0:2])
                    elif field == "targets":
                        bad[field].pop(next(iter(bad[field])))
                    else:
                        bad[field] = "0" * 40
                    path.write_bytes(m.encode(bad))
                    with self.assertRaisesRegex(ValueError, "mismatch"):
                        m.check(path, actual)

    def test_unexpected_change(self):
        with self.assertRaisesRegex(ValueError, "unexpected"):
            m.verify_changes({"a": "old"}, {"a": "new", "x.orig": "extra"}, {"a"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
