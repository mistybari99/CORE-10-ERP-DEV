"""Run the registered local PostgreSQL fixture provenance observation on an exact Git commit."""
import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

from migrate import migration_sql

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7"
DOCKER = ["docker", "--host=unix:///var/run/docker.sock"]
ORACLE = "tests/data/fixture-provenance-v1.json"
RECORDER_FILES = ("tools/fixture_evidence.py", "tools/migrate.py")
INPUTS = (*RECORDER_FILES, ORACLE, "tools/fixture_provenance.sql", "tests/fixtures.sql", "tests/evidence_facts.sql")


def utc():
    return datetime.now(timezone.utc).isoformat()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def cli(args, **kwargs):
    # Do not inherit database clients, Docker contexts, credentials or Git overrides.
    return subprocess.run(args, check=True, capture_output=True, env={"PATH": os.environ["PATH"]},
                          timeout=90, **kwargs).stdout


class Cluster:
    """Network-disconnected synthetic database, reachable only via this container's exec."""
    def __enter__(self):
        self.container = cli([*DOCKER, "run", "--pull=never", "--rm", "-d", "--network", "none",
                              "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
                              IMAGE, "-c", "listen_addresses="], text=True).strip()
        try:
            for _ in range(120):
                try:
                    self.call("pg_isready", "-U", "postgres")
                    if self.call("cat", "/proc/1/comm").strip() == "postgres":
                        break
                except subprocess.CalledProcessError:
                    pass
                time.sleep(0.25)
            else:
                raise RuntimeError("disposable database startup timed out")
            mode = cli([*DOCKER, "inspect", "--format", "{{.HostConfig.NetworkMode}}", self.container], text=True).strip()
            if mode != "none" or self.sql("SHOW listen_addresses").strip():
                raise RuntimeError("disposable database network isolation not observed")
            return self
        except BaseException:
            self.__exit__(None, None, None)
            raise

    def __exit__(self, *_):
        cli([*DOCKER, "stop", "--time", "2", self.container])

    def call(self, *args, stdin=None):
        return cli([*DOCKER, "exec", "-i", self.container, *args], input=stdin, text=True)

    def sql(self, script, db="postgres", *options):
        return self.call("psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", db, *options, stdin=script)


def registered_oracle(root):
    return json.loads((root / ORACLE).read_bytes())


def prepare(cluster, root, fixture, db="postgres"):
    cluster.sql(migration_sql(root / "migrations"), db)
    cluster.sql((root / "tests/fixtures.sql").read_text(), db)
    cluster.sql(r"\set seed_evidence true" + "\n" + fixture, db)


def observe(cluster, root, oracle, db="postgres"):
    options = []
    for key in ("tenant_id", "scope_id", "artifact_id"):
        options.extend(("-v", key + "=" + oracle["selector"][key]))
    rows = cluster.sql((root / "tools/fixture_provenance.sql").read_text(), db, *options).splitlines()
    if len(rows) != 1:
        return {"result": "BLOCKED", "actual": None, "reason": "Missing or ambiguous original scoped evidence"}
    actual = json.loads(rows[0])
    return {"result": "PASS" if actual == oracle["expected"] else "FAIL", "actual": actual}


def exact_source(root, commit):
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("a full Git commit is required")
    def git(*args):
        return cli(["git", "-C", str(root), *args])
    if git("rev-parse", "--verify", "HEAD^{commit}").decode().strip() != commit:
        raise ValueError("requested commit differs from the checked-out HEAD")
    tree = git("rev-parse", "--verify", commit + "^{tree}").decode().strip()
    archive = git("-c", "tar.umask=0002", "archive", "--format=tar", commit)
    if not archive:
        raise ValueError("missing source archive")
    return tree, archive


def readback(root, commit, destination, execution_sha256):
    """Check bytes against an already-pinned execution digest and exact checked-out target."""
    tree, archive = exact_source(root, commit)
    encoded = (destination / "execution.json").read_bytes()
    if digest(encoded) != execution_sha256:
        raise ValueError("execution digest differs from its supplied pin")
    receipt = json.loads(encoded)
    if (receipt["kind"] != "engineering_fixture_execution.v1" or receipt["commit"] != commit
            or receipt["tree"] != tree or receipt["source_archive_sha256"] != digest(archive)
            or (destination / "source.tar").read_bytes() != archive
            or digest((destination / "fixture-target-manifest.json").read_bytes()) != receipt["fixture_target_manifest_sha256"]):
        raise ValueError("execution target or retained artifacts differ")
    return receipt


def run(root, commit, destination):
    tree, archive = exact_source(root, commit)
    with TemporaryDirectory(prefix="core10-fixture-source-") as scratch:
        source = Path(scratch)
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as tar:
            tar.extractall(source, filter="data")
        # The command uses the checked-out Python recorder and migration renderer.
        # SQL, oracle and fixtures below come directly from the archived commit.
        for name in RECORDER_FILES:
            if (root / name).read_bytes() != (source / name).read_bytes():
                raise ValueError("executing recorder differs from requested commit")
        oracle = registered_oracle(source)
        manifest = {name: digest((source / name).read_bytes()) for name in INPUTS}
        migrations = sorted((source / "migrations").glob("*.sql"))
        manifest.update({str(p.relative_to(source)): digest(p.read_bytes()) for p in migrations})
        manifest_data = json.dumps(manifest, sort_keys=True, indent=2).encode() + b"\n"
        # Reserve an exclusive evidence directory before executing the observation.
        destination.mkdir(mode=0o700, exist_ok=False)
        started = utc()
        measurement = time.monotonic()
        observation = {"result": "BLOCKED", "actual": None}
        observed_version = None
        ledger = []
        try:
            with Cluster() as cluster:
                observed_version = cluster.sql("SHOW server_version").strip()
                prepare(cluster, source, (source / "tests/evidence_facts.sql").read_text())
                ledger = cluster.sql("SELECT name||':'||sha256 FROM foundation.migration ORDER BY sequence").splitlines()
                if ledger != [p.name + ":" + manifest[str(p.relative_to(source))] for p in migrations]:
                    raise RuntimeError("installed migration manifest mismatch")
                observation = observe(cluster, source, oracle)
        except (OSError, subprocess.SubprocessError, RuntimeError, ValueError) as error:
            # Retain the unavailable result; don't serialize provider output or arbitrary SQL.
            observation = {"result": "BLOCKED", "actual": None, "reason": type(error).__name__}
        receipt = {"kind": "engineering_fixture_execution.v1", "execution_id": str(uuid4()), "test_id": oracle["test_id"],
                   "test_revision": oracle["revision"], "environment": "LOCAL_DISPOSABLE_POSTGRES",
                   "runner": "tools/fixture_evidence.py", "database_actor": "isolated fixture observer / postgres",
                   "source_root": "8f0e3d24c3e3dc5ad2e861f62dc806a12f127ae40e4d1033f252fe88a7f7012c",
                   "commit": commit, "tree": tree, "source_archive_sha256": digest(archive),
                   "fixture_target_manifest_sha256": digest(manifest_data), "installed_migration_count": len(ledger),
                   "postgres_image": IMAGE, "postgres_version": observed_version,
                   "started_at": started, "finished_at": utc(), "duration_ms": round((time.monotonic()-measurement)*1000),
                   "scope": oracle["selector"], "expected": oracle["expected"], **observation,
                   "native_aud_receipt_issued": False, "release_or_owner_acceptance": False}
        encoded = json.dumps(receipt, sort_keys=True, indent=2).encode() + b"\n"
        for name, data in (("source.tar", archive), ("fixture-target-manifest.json", manifest_data), ("execution.json", encoded)):
            target = destination / name
            with target.open("xb") as out:
                out.write(data)
            if digest(target.read_bytes()) != digest(data):
                raise OSError("execution artifact readback mismatch")
        return receipt["result"], digest(encoded)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="Exact checked-out local commit")
    parser.add_argument("--output", type=Path, required=True, help="New private local evidence directory")
    args = parser.parse_args()
    result, sha = run(ROOT, args.commit, args.output)
    receipt = readback(ROOT, args.commit, args.output, sha)
    fields = ("kind", "test_id", "result", "native_aud_receipt_issued", "release_or_owner_acceptance")
    summary = {field: receipt[field] for field in fields}
    print(json.dumps({**summary, "execution_sha256": sha}))
    raise SystemExit(0 if result == "PASS" else 1)
