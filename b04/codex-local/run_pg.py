"""Run named synthetic suites only on our own disposable PostgreSQL 17.12."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from migrate import migration_sql

B04 = {f"b04-s{i}" for i in range(1, 13)} | {"b04-s7md"}
B03 = {"b03-" + s for s in "s1 s1r s2 s3a s3b s4 s5 exit hw1 hw2".split()}
B02 = {"b02-" + s for s in ("business-hierarchy", "scoped-authority", "request-lifecycle", "effect-basis")}


def runtime():
    if os.getuid() == 0 or os.getuid() != os.geteuid():
        raise ValueError("requires the same non-root OS owner")
    where = os.environ.get("CORE10_PG_BIN")
    marker = Path.home() / ".core10/pg17-bin"
    if not where and marker.is_file():
        where = marker.read_text().strip()
    if not where and shutil.which("initdb"):
        where = str(Path(shutil.which("initdb")).resolve().parent)
    if not where:
        where = subprocess.check_output(["pg_config", "--bindir"], text=True).strip()
    if not Path(where).is_absolute() or any(c in where for c in "\n\r:"):
        raise ValueError("expected one absolute PostgreSQL directory")
    env = {"PATH": where + os.pathsep + os.environ["PATH"], "LC_ALL": "C"}
    if os.environ.get("LD_LIBRARY_PATH"):
        env["LD_LIBRARY_PATH"] = os.environ["LD_LIBRARY_PATH"]
    for tool in ("initdb", "postgres", "pg_ctl", "pg_isready", "psql", "pg_dump"):
        version = subprocess.check_output([Path(where) / tool, "--version"], text=True, env=env)
        if not re.match(rf"^{tool} \(PostgreSQL\) 17\.12(?:\s|$)", version):
            raise ValueError(version)
    return env


class Server:
    def __init__(self, parent):
        self.env = runtime()
        self.env["PGPASSFILE"] = str(parent / "unused-passfile")
        self.socket = parent / "socket"
        self.socket.mkdir(mode=0o700)

    def call(self, *args, input=None, failure=None):
        r = subprocess.run(args, input=input, text=True, capture_output=True, env=self.env)
        if failure:
            if not r.returncode or failure not in r.stderr:
                raise RuntimeError(f"expected {failure!r}, got {r.returncode} {r.stderr}")
        elif r.returncode:
            raise RuntimeError(f"{args[0]} exit {r.returncode}: {r.stderr}")
        return r.stdout.strip()

    def connection(self, db):
        if not re.fullmatch("[a-z][a-z0-9_]{0,62}", db):
            raise ValueError("unsafe database name")
        return ["-h", self.socket, "-U", "postgres", "-d", db]

    def sql(self, query, db="postgres", failure=None):
        return self.call("psql", "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1",
                         *self.connection(db), input=query, failure=failure)

    def dump(self, db):
        return self.call("pg_dump", "-w", *self.connection(db)) + "\n"


@contextmanager
def cluster():
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="b04pg-") as tmp:
        parent = Path(tmp)
        server = Server(parent)
        data = parent / "data"
        data.mkdir(mode=0o700)
        server.call("initdb", "-D", data, "-U", "postgres", "--encoding=UTF8", "--locale=C",
                    "--auth-local=trust", "--auth-host=reject")
        ctl = ["pg_ctl", "-w", "-D", data]
        pidfile = data / "postmaster.pid"
        try:
            opts = f"-c listen_addresses='' -k {server.socket} -c unix_socket_permissions=0700"
            server.call(*ctl, "-l", parent / "pg.log", "-o", opts, "start")
            pid = int(pidfile.read_text().splitlines()[0])
            for p in (parent, data, server.socket, Path(f"/proc/{pid}")):
                if p.stat().st_uid != os.getuid():
                    raise RuntimeError(f"unexpected owner of {p}")
            server.call("pg_isready", *server.connection("postgres"))
            row = server.sql("""SELECT current_user, current_setting('server_version_num'),
                current_setting('listen_addresses'), current_setting('unix_socket_permissions'),
                inet_server_addr() IS NULL, 3*7, current_setting('data_directory')""")
            if row != f"postgres|170012||0700|t|21|{data}":
                raise RuntimeError(row)
            yield server
        finally:
            if pidfile.exists():
                server.call(*ctl, "-m", "fast", "stop")


@contextmanager
def patched_tree():
    # Patch copies only. Node resolves the repository's existing dependencies.
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="b04tests-") as tmp:
        tree = Path(tmp)
        for name in ("tests", "tools", "governance", "migrations", "b04/design", ".github/workflows"):
            shutil.copytree(ROOT / name, tree / name, ignore=shutil.ignore_patterns("__pycache__"))
        for name in ("node_modules", "src", "package.json", "web", "docs"):
            (tree / name).symlink_to(ROOT / name)
        folders = [f"S{i}" for i in range(1, 13)] + ["G-FIN-01", "G-FIN-02"]
        for folder in folders:
            patches = sorted((ROOT / "b04/handoff" / folder).glob("*.patch"))
            if not patches:
                raise FileNotFoundError(folder)
            for path in patches:
                subprocess.run(["patch", "--batch", "--forward", "--fuzz=0", "--quiet", "-p1"],
                               input=path.read_bytes(), cwd=tree, check=True)
        print("Applied private handoff copies", *folders, flush=True)
        yield tree


def restore(server, db):
    sql = server.sql
    target = db + "_restore"
    dump = server.dump(db)
    if "OWNER TO c10_definer" not in dump or "NOT VALID" in dump or "session_replication_role" in dump:
        raise RuntimeError("unexpected dump ownership or constraint state")
    sql(f"CREATE DATABASE {target}")
    sql(dump, target)
    tables = ("fin.fiscal_period", "fin.account_plan", "ops.command_receipt", "ops.occurrence",
              "pol.review_intent_consumption", "ops.committed_effect_slot", "ops.effect_binding",
              "tre.spend_commitment", "tre.commitment_event", "aud.audit_record")
    if db == "b04_s7md":
        tables += ("pur.manual_demand", "pur.purchase_request", "pur.purchase_request_line",
                   "tre.budget_envelope", "pol.effect_enforcement", "pol.action_request", "pol.review_decision",
                   "mdm.item", "mdm.unit", "org.site", "org.site_lifecycle", "iam.scope_decision")
    if db == "b03_exit":
        tables += ("mdm.party", "mdm.party_role", "mdm.party_contact", "mdm.item", "mdm.item_variant",
                   "mdm.unit", "mdm.conversion", "mdm.barcode_alias", "mdm.attribute_version",
                   "mdm.identity_crosswalk", "mdm.opening_batch", "ops.dedup_case", "ops.paper_form_version",
                   "ops.offline_envelope", "ops.offline_dependency", "rpt.source_snapshot", "rpt.projection_cursor")
        zero = """SELECT (SELECT count(*) FROM ops.command_receipt WHERE committed_at IS NOT NULL)
            + (SELECT count(*) FROM ops.committed_effect_slot) + (SELECT count(*) FROM ops.effect_binding)
            + (SELECT count(*) FROM ops.configuration_consumption_effect)"""
        for copy in (db, target):
            if sql(zero, copy) != "0" or sql("SELECT EXISTS(SELECT FROM ops.command_receipt) AND EXISTS(SELECT FROM ops.occurrence)", copy) != "t":
                raise RuntimeError("B03 exit receipt/effect census")
    rows = " UNION ALL ".join(f"SELECT '{t}:'||row_to_json(r)::text x FROM {t} r" for t in tables)
    census = f"""SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
        {rows}
        UNION ALL SELECT concat(p.oid::regprocedure, p.proowner, p.proacl, p.prosecdef, p.proconfig, p.prosrc)
          FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname IN ('api','pol','iam','ops','tre','fin','int','aud','sas','foundation','org','pro','sim','rpt','mdm','pur')
            -- Match tests/postgres.py owner_census. pg_dump does not dump ACLs
            -- on internal range/multirange constructors.
            AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass
                            AND d.objid=p.oid AND d.deptype='i')
        UNION ALL SELECT concat(c.oid::regclass,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity)
          FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE c.relkind='r' AND n.nspname IN ('api','pol','iam','ops','tre','fin','int','aud','sas','foundation','org','pro','sim','rpt','mdm','pur')
        UNION ALL SELECT row_to_json(p)::text FROM pg_policies p
        UNION ALL SELECT pg_get_triggerdef(oid, true) FROM pg_trigger WHERE NOT tgisinternal
          AND tgrelid::regclass::text ~ '^(ops|fin|tre|pur)[.]'
        ) q"""
    fk = "SELECT count(*) FILTER (WHERE NOT convalidated)||'/'||count(*) FROM pg_constraint WHERE contype='f'"
    digest = sql(census, db)
    fks = sql(fk, db)
    if not digest or sql(census, target) != digest or fks != "0/1394" or sql(fk, target) != fks:
        from collections import Counter
        details = census.replace("md5(string_agg(x,'|' ORDER BY x))", "left(x,180)||':'||md5(x)")
        before = Counter(sql(details,db).splitlines())
        after = Counter(sql(details,target).splitlines())
        print("census differences", (before-after).most_common(6), (after-before).most_common(6))
        raise RuntimeError(f"restore mismatch: {digest} {sql(census,target)} {fks} {sql(fk,target)}")
    if sql("""SELECT foundation.live_synthetic_marker() IS NULL AND NOT EXISTS (
        SELECT FROM pg_roles WHERE rolname LIKE 'c10_%' AND (rolsuper OR rolbypassrls))""", target) != "t":
        raise RuntimeError("unsafe restored roles or live synthetic marker")
    for table in tables:
        sql(f"SET ROLE c10_app_writer; INSERT INTO {table} DEFAULT VALUES", target, failure="permission denied")
    sql("SET ROLE c10_app_reader; SELECT * FROM api.workspaces('no-such-subject')", target,
        failure="subject is not verified in this transaction")
    print(target, "owners/ACL/RLS/policies/triggers/rows equal", digest, "FK", fks,
          "restricted writes denied, marker inert")


def check_cases(name, cases):
    required = {
        "b04-s1": {"F-11", "F-12", "F-13", "F-14", "MC04-CL-R03", "MC04-CL-R03-expiry"},
        "b04-s7md": {f"MC04-S7MD-{n:02}" for n in range(1, 6)} | {"MC04-FIN02-R01"},
        "b04-s11": {f"W-{n:02}" for n in range(8, 16)} | {f"MC04-D33-{n:02}" for n in range(1, 6)},
    }.get(name, set())
    passed = {k for k, v in cases.items() if v.get("status") == "PASS"}
    if not passed or required - passed:
        raise RuntimeError(f"{name} missing required passes: {sorted(required - passed)}")
    for key, case in cases.items():
        if key in passed:
            continue
        reentry = case.get("observed", {}).get("not_run_reentry")
        if (case.get("status") != "NOT_RUN" or not isinstance(reentry, list) or not reentry
                or not all(isinstance(item, str) and item.strip() for item in reentry)):
            raise RuntimeError(f"{name} {key} failed or missing re-entry")


def run_suite(server, tree, name):
    db = name.replace("-", "_")
    server.sql(f"CREATE DATABASE {db}")
    server.sql(migration_sql(tree / "migrations"), db)
    print(db, "migrations", server.sql("SELECT max(sequence) FROM foundation.migration", db), flush=True)
    if name == "b01":
        files = ("fixtures", "database", "retry", "outbox")
        server.sql("".join((tree / "tests" / (file + ".sql")).read_text() for file in files), db)
        print(*files, "exit 0")
        return
    if name == "b02-effect-basis":
        arm = ["node", "tests/lib-synthetic-root.mjs", str(server.socket), db]
        print(*arm, flush=True)
        marker = json.loads(subprocess.check_output(arm, cwd=tree, env=server.env, text=True))["marker"]
        if len(marker) != 36 or server.sql("SELECT foundation.live_synthetic_marker()", db) != marker:
            raise RuntimeError("missing synthetic isolation marker")
        print("synthetic marker verified")
    args = ["node", f"tests/{name}-postgres.mjs", "local", str(server.socket), db]
    print(*args, flush=True)
    result = subprocess.run(args, cwd=tree, env=server.env, capture_output=True, text=True)
    print(f"node exit {result.returncode} {result.stderr.strip()}".rstrip())
    if not result.stdout.strip().startswith("{"):
        raise RuntimeError(result.stdout[-2000:] or "missing suite output")
    report = json.loads(result.stdout)
    if name in B04 | B03:
        cases = report["tests"]
        print(json.dumps({k: v["status"] for k, v in cases.items()}))
        if name == 'b04-s1':
            print('F-11', json.dumps(cases['F-11']))
        for k, v in cases.items():
            if v["status"] == "FAIL" or k.startswith("MC04-"):
                print(k, json.dumps(v))
        check_cases(name, cases)
        if report[db + "_postgres"] != "pass":
            raise RuntimeError(f"{db} failed {report.get('failed')}")
    if name == "b02-effect-basis" and report.get("effect_basis_postgres") != "pass":
        raise RuntimeError("effect-basis receipt failed")
    if result.returncode or not report:
        raise RuntimeError(f"{name} failed")
    if name in ("b04-s1", "b04-s11", "b04-s7md", "b03-exit"):
        restore(server, db)


def check_ownership(server, tree):
    sys.path[:0] = [str(tree / "tests"), str(tree / "tools")]
    import b02_gates
    from postgres import function_ownership
    chain = {int(p.name[:3]): p.read_text() for p in (tree / "migrations").glob("*.sql")}
    b02_gates.check_function_ownership(b02_gates._governance(), chain)
    result = function_ownership(server.sql, tree / "migrations")
    print(json.dumps(result), flush=True)
    fixture = json.loads((tree / "tests/fixtures/b02_receipt_valid.json").read_text())
    if result["violations"] or result != fixture["function_ownership"]:
        raise RuntimeError("K-3 violations or handoff fixture mismatch")
    # The support-table gate reads git HEAD. Give it the exact migration and
    # handoff files tested here in a disposable local repository. Shared paths
    # in the delivery checkout stay untouched, including its Git index.
    gate_env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    for args in (["init", "--quiet", "--template=", "-b", "local-handoff"],
                 ["add", "--", "migrations", "governance", "tools", "tests", "b04/design"],
                 ["-c", "user.name=CODEX_LOCAL", "-c", "user.email=synthetic@invalid.example",
                  "commit", "--quiet", "--no-gpg-sign", "-m", "Temporary B04 handoff verification"]):
        subprocess.run(["git", *args], cwd=tree, env=gate_env, check=True)
    print("K-3 / support-table checks on temporary patched Git snapshot", flush=True)
    subprocess.run([sys.executable, "-B", "-m", "unittest", "discover", "-s", "tests",
                    "-p", "test_b02_gates.py"], cwd=tree, env=gate_env, check=True)


def interrupted(signum, frame):
    raise SystemExit(128 + signum)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("suite", nargs="+", choices=sorted(B03 | B04 | B02 | {"b01", "k3"}))
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, interrupted)
    with patched_tree() as tree:
        for name in args.suite:
            with cluster() as server:
                if name == "k3":
                    check_ownership(server, tree)
                else:
                    run_suite(server, tree, name)
            print(name, "clean stop and removal", flush=True)


if __name__ == "__main__":
    main()
