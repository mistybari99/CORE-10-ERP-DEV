"""Check the PR66 handoff offline. Only run_pg.patched_tree applies patches."""
import argparse
from contextlib import contextmanager
from hashlib import sha1, sha256
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
FILE = Path(__file__).with_name("manifest.json")
BASE = "804449655ef90c8b250fe6ceb6cecf401760f53c"
RUNNER = "b04/codex-local/run_pg.py"
COPIED = ("tests", "tools", "governance", "migrations", "b04/design", ".github/workflows")
HANDOFF = "b04/handoff"
GROUPS = [f"S{i}" for i in range(1, 13)] + ["G-FIN-01", "G-FIN-02"]
sys.path.insert(0, str(ROOT / "b04/codex-local"))


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def encode(data):
    return (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()


def digest(data):
    return sha256(data).hexdigest()


@contextmanager
def source():
    # Export only the accepted inputs. This excludes later design and evidence.
    archive = git("archive", BASE, "--", *COPIED, HANDOFF, RUNNER)
    with tempfile.TemporaryDirectory() as tmp, tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(tmp, filter="data")
        yield Path(tmp)


def inventory(tree):
    rows = []
    for name in GROUPS:
        for p in sorted((tree / HANDOFF / name).glob("*.patch")):
            data = p.read_bytes()
            old, new = data.decode().splitlines()[:2]
            target = old.removeprefix("--- a/")
            if old != "--- a/" + target or new != "+++ b/" + target:
                raise ValueError(f"unexpected patch header {p}")
            rows.append({"path": p.relative_to(tree).as_posix(), "sha256": digest(data),
                         "target": target})
    return rows


def validate_inputs(tree):
    # Compare real bytes with Git objects, independently of the supplied manifest.
    paths = (*COPIED, HANDOFF, RUNNER)
    objects = {}
    for line in git("ls-tree", "-r", BASE, "--", *paths).decode().splitlines():
        meta, name = line.split("\t")
        objects[name] = meta.split()[2]
    expected = {p for p in objects if p.startswith(HANDOFF + "/") and p.endswith(".patch")}
    found = {p.relative_to(tree).as_posix() for p in (tree / HANDOFF).rglob("*.patch")}
    if len(expected) != 64 or expected != found:
        raise ValueError(f"patch inventory mismatch {sorted(expected ^ found)}")
    # GOAL is the sole superseded input on the live lane. Reconstruction still
    # uses its original bytes. Never substitute a newer migration or runner.
    for name, oid in objects.items():
        if tree == ROOT and name == "b04/design/mc04/GOAL.md":
            continue
        path = tree / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"missing or indirect input {name}")
        data = path.read_bytes()
        if sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != oid:
            raise ValueError(f"changed input {name}")


def snapshot(tree):
    return {p.relative_to(tree).as_posix(): digest(p.read_bytes())
            for folder in COPIED for p in (tree / folder).rglob("*") if p.is_file()}


def verify_changes(before, after, targets):
    changed = {p for p in before.keys() | after.keys() if before.get(p) != after.get(p)}
    if before.keys() != after.keys() or changed != targets:
        raise ValueError(f"unexpected changes {sorted(changed ^ targets)}")


def build():
    git("merge-base", "--is-ancestor", BASE, "HEAD")
    validate_inputs(ROOT)
    import run_pg
    with source() as tree:
        validate_inputs(tree)
        rows = inventory(tree)
        if len(rows) != 64:
            raise ValueError("patch outside the reviewed sequence")
        before = snapshot(tree)
        with patch.object(run_pg, "ROOT", tree), run_pg.patched_tree() as candidate:
            after = snapshot(candidate)
        paths = {row["target"] for row in rows}
        verify_changes(before, after, paths)
        return {
            "source": BASE, "reviewed_head": "3243e345897da7ce94c7844b0888415c1d4966b4",
            "merge_base": git("merge-base", BASE, "565850d628c1948a4f2056575c8f5cab0e181e8c").decode().strip(),
            "runner": RUNNER, "runner_sha256": digest((tree / RUNNER).read_bytes()),
            "roots": COPIED, "input_sha256": digest(encode(before)),
            "candidate_sha256": digest(encode(after)), "zero_fuzz": True,
            "patches": rows,
            "targets": {p: {"base_sha256": before[p], "candidate_sha256": after[p],
                            "integration_owner": "Lead"} for p in paths},
            "required_pass": {
                "b04-s1": ["F-11", "F-12", "F-13", "F-14", "MC04-CL-R03", "MC04-CL-R03-expiry"],
                "b04-s11": [f"W-{n:02}" for n in range(8, 16)] +
                           [f"MC04-D33-{n:02}" for n in range(1, 6)],
                "b04-s7md": [f"MC04-S7MD-{n:02}" for n in range(1, 6)] + ["MC04-FIN02-R01"]
            },
            "suites": sorted(run_pg.B04 | run_pg.B03 | run_pg.B02 | {"b01", "k3"})
        }


def check(path, actual):
    if not path.is_file():
        raise ValueError(f"missing {path}")
    if path.read_bytes() != encode(actual):
        raise ValueError(f"manifest mismatch {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generate", action="store_true")
    args = parser.parse_args()
    result = build()
    if args.generate:
        FILE.write_bytes(encode(result))
    check(FILE, result)
    print(len(result["patches"]), "patches, zero fuzz,", len(result["targets"]),
          "targets, candidate", result["candidate_sha256"])
