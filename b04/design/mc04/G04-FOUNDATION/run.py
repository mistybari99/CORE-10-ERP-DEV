"""Exercise the chart correction on the 001-102 synthetic database, with TR regressions."""
from argparse import ArgumentParser
from contextlib import redirect_stdout
from hashlib import sha1, sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT / "b04/codex-local"))
import run_pg

CHART = "migrations/084_b04_fin_ledger_core.sql"
S1 = "tests/b04-s1-postgres.mjs"
REQUIRED = {"G04-" + name for name in ("revision", "adoption", "plan", "account", "replay", "window")}
TR = ["b03-hw3", "b03-hw4", "b03-hw5", "b03-hw6", "b03-tr001"]


def stage(tree, snapshot):
    # Only work on copies. Combine the common prefix from the lane with
    # pinned Q08 sources. Never overwrite either original migration chain.
    (tree / "migrations").rename(tree / "lane")
    (tree / "migrations").mkdir()
    for line in (HERE / "inputs.sha1").read_text().splitlines():
        digest, path = line.split()
        src = ROOT if path.startswith("migrations/") and int(Path(path).name[:3]) <= 66 else snapshot
        data = (src / path).read_bytes()
        if sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != digest:
            raise ValueError(f"unexpected Git blob for {path}")
        (tree / path).write_bytes(data)
    if len(list((tree / "migrations").glob("*.sql"))) != 102:
        raise ValueError("expected 102 migrations")
    source = (tree / S1).read_text()
    end = "await finish('b04_s1_postgres');\n"
    if not source.endswith(end):
        raise ValueError("S1 completion hook missing")
    hook = """const {chartExpiry}=await import('./expiry.mjs');
await chartExpiry({admin,A,S,as,uuid,key,approved,approveT,publish,entity,DEF_A,test,nw,empty,refusal,one,sleep,AUTH});
"""
    (tree / S1).write_text(source[:-len(end)] + hook + end)
    shutil.copyfile(HERE / "expiry.mjs", tree / "tests/expiry.mjs")


def forward(tree):
    source = (tree / CHART).read_text()
    start = source.index("CREATE FUNCTION api.publish_chart_of_accounts(")
    body = source[start:source.index("END $$;", start)+len("END $$;")] + "\n"
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "writer.sql"
        path.write_text(body)
        result = subprocess.run(["patch", "--batch", "--forward", "--fuzz=0", "--quiet", "--output=-", str(path)],
                                cwd=tmp, text=True, input=(HERE / "forward.patch").read_text(),
                                capture_output=True, check=True)
    return "BEGIN;\n" + (HERE / "guard.sql").read_text() + result.stdout + "COMMIT;\n"


def run_suite(pg, tree, name, db, restored=False):
    args = ["node", "tests/" + name + "-postgres.mjs", "local", str(pg.socket), db]
    if restored:
        args.append("--restored")
    r = subprocess.run(args, cwd=tree, env=pg.env, text=True, capture_output=True, timeout=300)
    print(*args, "exit", r.returncode, flush=True)
    if r.stderr.strip():
        print(r.stderr.strip())
    result = json.loads(r.stdout)
    cases = result["tests"]
    print(json.dumps({k: v["status"] for k, v in cases.items()}))
    for k, v in cases.items():
        if k.startswith("G04-") or v["status"] != "PASS":
            print(k, json.dumps(v, sort_keys=True))
    run_pg.check_cases(name, cases)
    passed = {k for k, v in cases.items() if v["status"] == "PASS"}
    if name == "b04-s1" and (REQUIRED - passed or cases["F-09"]["status"] != "NOT_RUN"):
        raise RuntimeError("incomplete chart evidence")
    if restored and "MC04-TR001-05-copy" not in passed:
        raise RuntimeError("missing TR copy proof")
    if r.returncode or result[name.replace("-", "_") + "_postgres"] != "pass":
        raise RuntimeError("suite failed")


def snapshot_db(pg, db):
    # Both census and ACL checks are repeated on a dump restored from scratch.
    fk = pg.sql("SELECT count(*) FILTER (WHERE NOT convalidated),count(*) FROM pg_constraint WHERE contype='f'", db)
    acl = pg.sql("""SELECT p.proowner='c10_definer'::regrole AND NOT p.prosecdef
        AND NOT has_function_privilege('c10_app_writer',p.oid,'EXECUTE')
        AND NOT has_function_privilege('c10_app_reader',p.oid,'EXECUTE')
        AND NOT has_function_privilege('public',p.oid,'EXECUTE')
        FROM pg_proc p WHERE p.pronamespace='fin'::regnamespace AND p.proname='_require_chart_authority'""", db)
    if fk != "0|1381" or acl != "t":
        raise RuntimeError((fk, acl))
    tables = ("fin.account_plan", "fin.account", "fin.fiscal_period", "pol.review_intent_consumption",
              "pol.action_request", "pol.review_decision", "pol.tracking_version", "pol.policy_version",
              "sim.impact_preview", "sim.simulation_run", "ops.evidence_artifact", "ops.artifact_provenance",
              "ops.artifact_typed_subject", "ops.occurrence", "ops.command_receipt", "iam.authority_grant",
              "iam.authority_revision", "aud.audit_record")
    rows = " UNION ALL ".join(f"SELECT '{t}:'||row_to_json(r)::text FROM {t} r" for t in tables)
    census = pg.sql("""SELECT md5(string_agg(v,'|' ORDER BY v)) FROM (
        SELECT concat(oid::regprocedure,proowner,proacl,prosecdef,proconfig,prosrc) v FROM pg_proc
          WHERE pronamespace IN ('fin'::regnamespace,'api'::regnamespace)
        UNION ALL SELECT concat(oid::regclass,relowner,relacl,relrowsecurity,relforcerowsecurity) FROM pg_class
          WHERE relkind='r' AND relnamespace IN ('fin'::regnamespace,'pol'::regnamespace,'ops'::regnamespace)
        UNION ALL SELECT row_to_json(p)::text FROM pg_policies p
        UNION ALL SELECT pg_get_triggerdef(oid,true) FROM pg_trigger WHERE NOT tgisinternal
        UNION ALL """ + rows + ") q", db)
    return fk, census


def run(snapshot, mode):
    with run_pg.patched_tree() as tree:
        stage(tree, snapshot)
        sql = None if mode == "baseline" else forward(tree)
        if sql:
            print("forward SHA256", sha256(sql.encode()).hexdigest(), flush=True)
        with run_pg.cluster() as pg:
            pg.sql("CREATE DATABASE fixture")
            pg.sql(run_pg.migration_sql(tree / "migrations"), "fixture")
            access = """SELECT oid,proowner,proacl,prosecdef,proconfig FROM pg_proc WHERE
                oid='api.publish_chart_of_accounts(text,uuid,jsonb,text)'::regprocedure"""
            before = pg.sql(access, "fixture")
            if pg.sql("SELECT count(*) FROM foundation.migration", "fixture") != "102":
                raise RuntimeError("incomplete migration chain")
            if sql:
                pg.sql(sql, "fixture")
                if not before or pg.sql(access, "fixture") != before:
                    raise RuntimeError("chart writer access changed")
            for name in TR if mode == "tr" else ["b04-s1"]:
                db = name.replace("-", "_")
                pg.sql("CREATE DATABASE " + db + " TEMPLATE fixture")
                run_suite(pg, tree, name, db)
                if name in ("b04-s1", "b03-tr001") and sql:
                    expected = snapshot_db(pg, db)
                    target = db + "_restore"
                    pg.sql("CREATE DATABASE " + target)
                    pg.sql(pg.dump(db), target)
                    if snapshot_db(pg, target) != expected or pg.sql(
                            "SELECT foundation.live_synthetic_marker() IS NULL", target) != "t":
                        raise RuntimeError("restore mismatch or live marker on copy")
                    for table in ["fin.account", "fin.account_plan", "pol.review_intent_consumption"]:
                        pg.sql(f"SET ROLE c10_app_writer; INSERT INTO {table} DEFAULT VALUES",
                               target, failure="permission denied")
                    print(target, "equal ACL/RLS, definitions and history, FK", *expected, flush=True)
                    if name == "b03-tr001":
                        run_suite(pg, tree, name, target, True)
        print("private cluster stopped")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("mode", choices=["baseline","candidate","tr","emit"])
    args = parser.parse_args()
    if args.mode == "emit":
        with redirect_stdout(sys.stderr), run_pg.patched_tree() as tree:
            stage(tree, args.snapshot)
            rendered = forward(tree)
        sys.stdout.write(rendered)
    else:
        run(args.snapshot, args.mode)
