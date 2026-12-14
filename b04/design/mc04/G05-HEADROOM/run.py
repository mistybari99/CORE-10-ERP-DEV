"""Exercise the pinned Q07 writer bodies on the B04 lane's private PG17 harness."""
from argparse import ArgumentParser
from hashlib import sha256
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

GUARD = "migrations/100_b04_tre_marker_guard.sql"
SUITE = "tests/b04-s11-postgres.mjs"
PURCHASE = "tests/b04-s7md-postgres.mjs"
PINS = {
    GUARD: "76c447275bc9b41d6162b5a82bbb779c44c7c00b41a2998f2da8871a47d5d69c",
    SUITE: "53179bb1acc4b547f2643370b3068ed3c0e957a3a9a9a6a42cfd18cfbf27cbf4",
    PURCHASE: "41f9a4a581532749eabdb0d38212d6350d44e5086444e9e12238d29ae8d84e14",
}
CASES = {"G05-reserve-" + x for x in ("purpose", "budget", "enforcement", "receipt")} | {
    "G05-release-purpose", "G05-release-receipt", "G05-replay-ReserveHeadroom",
    "G05-replay-ReleaseCommitment", "G05-historical",
    "G05-commit-ReserveHeadroom", "G05-commit-ReleaseCommitment",
}


def read_pinned(root, name):
    data = (root / name).read_bytes()
    if sha256(data).hexdigest() != PINS[name]:
        raise ValueError(f"wrong Q07 input: {name}")
    return data.decode()


def forward_sql(guard):
    # Transform a disposable, hash-verified template. Never modify 100.
    with TemporaryDirectory() as tmp:
        template = Path(tmp) / "q07-template.sql"
        template.write_text(guard)
        writers = subprocess.run(["patch", "--batch", "--forward", "--quiet", "--fuzz=0",
                                  "--output=-", str(template)], cwd=tmp,
                                 input=(HERE / "forward.patch").read_text(), text=True,
                                 capture_output=True, check=True)
    return "BEGIN;\n" + (HERE / "guards.sql").read_text() + writers.stdout + "\nCOMMIT;"


def writer_access(server, db):
    return server.sql("""SELECT p.oid::regprocedure, p.proowner::regrole, p.proacl, p.prosecdef, p.proconfig
         FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND
         p.proname IN ('reserve_headroom','release_commitment') ORDER BY 1""", db)


def check_guards(server, db):
    acl = server.sql("""SELECT count(*), bool_and(
         p.proowner='c10_definer'::regrole AND p.prosecdef=(p.proname='_check_current_commitment')
         AND NOT has_function_privilege('c10_app_writer',p.oid,'EXECUTE')
         AND NOT has_function_privilege('c10_app_reader',p.oid,'EXECUTE')
         AND NOT has_function_privilege('public',p.oid,'EXECUTE'))
         FROM pg_proc p WHERE p.oid IN (
            'tre._require_current_headroom(text,uuid,uuid,text,uuid,uuid,timestamptz)'::regprocedure,
            'api._check_current_commitment()'::regprocedure)""", db)
    trigger = server.sql("""SELECT count(*) FROM pg_trigger
         WHERE tgrelid='tre.commitment_event'::regclass AND tgname='final_current_commitment'
           AND tgdeferrable AND tginitdeferred AND tgenabled='O'""", db)
    if acl != "2|t" or trigger != "1":
        raise RuntimeError(f"unexpected guard access or trigger status: {acl}, {trigger}")
    print(db, "two private guards, definer ownership, restricted ACL, deferred trigger verified")


def add_purchase_variant(tree):
    # 077 sees an unresolved purpose. Q07 explicitly rejects the dead
    # marker *before* purpose lookup. Check both layers in this private copy.
    source = read_pinned(tree, PURCHASE)
    old = "    await deny(o,ok,'deadMarker',()=>reserve(),unresolved);"
    if source.count(old) != 1:
        raise ValueError("missing 077 purchase regression")
    current = """    const {markerProof} = await import('./purchase-q07.mjs');
    await markerProof({admin,tenant:A.T,request:q.purpose_ref,reserve:()=>reserve(),nw,ok,o});"""
    (tree / PURCHASE).write_text(source.replace(old, current))
    shutil.copyfile(HERE / "purchase-q07.mjs", tree / "tests/purchase-q07.mjs")


def run(q07, baseline, purchase):
    guard = read_pinned(q07, GUARD)
    suite = read_pinned(q07, SUITE)
    end = "  }});\n"
    if not suite.endswith(end):
        raise ValueError("missing S11 test hook")
    hook = """    const {expiryCases} = await import('./expiry.mjs');
    await expiryCases({admin,A,EA,PF,pubOk,reserveReq,approve,rsv,rel,openOf,key,test,nw,empty,refusal,one,uuid,AUTH,as,S});
"""
    with run_pg.patched_tree() as tree, run_pg.cluster() as server:
        (tree / SUITE).write_text(suite[:-len(end)] + hook + end)
        shutil.copyfile(HERE / "expiry.mjs", tree / "tests/expiry.mjs")
        db = "b04_s7md" if purchase else "b04_s11"
        server.sql("CREATE DATABASE " + db)
        server.sql(run_pg.migration_sql(tree / "migrations"), db)
        print("B04 lane through", server.sql("SELECT max(sequence) FROM foundation.migration", db),
              "plus Q07 guard", PINS[GUARD], flush=True)
        server.sql(guard, db)
        before = writer_access(server, db)
        if not baseline:
            sql = forward_sql(guard)
            server.sql(sql, db)
            if len(before.splitlines()) != 2 or writer_access(server, db) != before:
                raise RuntimeError("writer signature, owner or ACL drift")
            check_guards(server, db)
            print("private forward SQL", sha256(sql.encode()).hexdigest(), flush=True)
        if purchase:
            add_purchase_variant(tree)
        suite_path = PURCHASE if purchase else SUITE
        args = ["node", suite_path, "local", str(server.socket), db]
        result = subprocess.run(args, cwd=tree, env=server.env, capture_output=True, text=True, timeout=300)
        print(f"{db} exit {result.returncode} {result.stderr.strip()}".rstrip(), flush=True)
        if not result.stdout.startswith("{"):
            raise RuntimeError(result.stdout[-1000:])
        report = json.loads(result.stdout)
        tests = report["tests"]
        print(json.dumps({k:v["status"] for k,v in tests.items()}, sort_keys=True))
        for name, case in tests.items():
            if name.startswith("G05-") or case["status"] != "PASS":
                print(name, json.dumps(case, sort_keys=True))
            if name == "MC04-FIN02-R01":
                print(name, json.dumps({k:case["observed"].get(k) for k in
                    ("deadMarker", "issued", "openBefore", "openAfter", "revokedReplay")}))
        expected = {"MC04-FIN02-R01"} if purchase else CASES | {"FIN-M1B-TRE-01"} | {f"W-{i:02}" for i in range(1,16)} | {
            f"T-{i:02}" for i in range(1,6)}
        missing = expected - {k for k,v in tests.items() if v["status"] == "PASS"}
        if missing:
            raise RuntimeError(f"missing required passes: {sorted(missing)}")
        run_pg.check_cases(db.replace("_", "-"), tests)
        if result.returncode or report[db + "_postgres"] != "pass":
            raise RuntimeError(db + " failed")
        run_pg.restore(server, db)
        if not baseline:
            check_guards(server, db + "_restore")
    print("private cluster stopped")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("q07", type=Path, help="directory containing the two pinned Q07 inputs")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--baseline", action="store_true", help="run fail-first without the candidate")
    mode.add_argument("--purchase", action="store_true", help="run S7MD on the same candidate")
    mode.add_argument("--emit", action="store_true", help="render the candidate for independent review")
    args = parser.parse_args()
    if args.emit:
        sys.stdout.write(forward_sql(read_pinned(args.q07, GUARD)))
    else:
        run(args.q07.resolve(), args.baseline, args.purchase)
