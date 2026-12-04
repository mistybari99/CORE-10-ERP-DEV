"""Real local PostgreSQL observations for registered fixture provenance."""
import json
import sys
import subprocess
import hashlib
from tempfile import TemporaryDirectory
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "tools"))
from fixture_evidence import Cluster, prepare, observe, registered_oracle, exact_source

head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
parent = subprocess.check_output(["git", "rev-parse", "HEAD^"], cwd=root, text=True).strip()
for stale in (parent, "HEAD", head[:7]):
    try:
        exact_source(root, stale)
    except ValueError:
        pass
    else:
        raise AssertionError("moving, abbreviated or stale source was accepted")
with TemporaryDirectory(prefix="core10-registered-evidence-") as tmp:
    destination = Path(tmp) / "evidence"
    stdout = subprocess.check_output([sys.executable, "tools/fixture_evidence.py", "--commit", head,
                                      "--output", str(destination)], cwd=root, text=True)
    execution_bytes = (destination / "execution.json").read_bytes()
    assert json.loads(stdout) == {
        "kind": "engineering_fixture_execution.v1", "test_id": "S05C-0157", "result": "PASS",
        "native_aud_receipt_issued": False, "release_or_owner_acceptance": False,
        "execution_sha256": hashlib.sha256(execution_bytes).hexdigest(),
    }, "CLI must identify its factual engineering result and acceptance boundary"
oracle = registered_oracle(root)
fixture = (root / "tests/evidence_facts.sql").read_text()
with Cluster() as cluster:
    prepare(cluster, root, fixture)
    original = observe(cluster, root, oracle)
    assert original["result"] == "PASS" and original["actual"] == oracle["expected"]
    for name in ("tenant_id", "scope_id", "artifact_id"):
        selector = dict(oracle["selector"], **{name: "00000000-0000-4000-8000-000000000999"})
        inaccessible = observe(cluster, root, dict(oracle, selector=selector))
        assert inaccessible["result"] == "BLOCKED" and inaccessible["actual"] is None
    dump = cluster.call("pg_dump", "-U", "postgres", "--no-owner", "postgres")
    cluster.sql("CREATE DATABASE restored")
    cluster.sql(dump, "restored")
    assert observe(cluster, root, oracle, "restored") == original
    # Change the actual synthetic source bytes before their registration. Every
    # original producer hash stays internally consistent, but the oracle differs.
    changed = fixture.replace('"additionalProperties":false', '"additionalProperties":true')
    assert changed != fixture
    cluster.sql("CREATE DATABASE changed")
    prepare(cluster, root, changed, "changed")
    failure = observe(cluster, root, oracle, "changed")
    assert failure["result"] == "FAIL" and failure["actual"]["artifact_hash"] != oracle["expected"]["artifact_hash"]
    assert failure["actual"]["artifact_hash"] == failure["actual"]["recomputed_hash"]
    for db in ("postgres", "changed", "restored"):
        assert cluster.sql("SELECT result FROM aud.evidence_receipt ORDER BY id", db).strip() == "NOT_RUN"
        assert cluster.sql("SELECT count(*) FROM pol.capability", db).strip() == "0"
print(json.dumps({"original": original, "changed": failure, "wrong_tenant_scope_or_artifact": "BLOCKED",
    "restored": "identical", "stored_documentary_result": "NOT_RUN", "certified_capabilities": 0}, indent=2))
