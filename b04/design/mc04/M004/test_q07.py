"""Run unmodified Q07 suites and a separate receipt/restore check on private PG17.12."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "b04/codex-local"))
from run_pg import check_cases, cluster

Q07 = "0f30423eb0bd4c054341623d7db57eac78028a16"
TABLES = ("ops.command_receipt", "ops.occurrence", "ops.committed_effect_slot",
          "ops.effect_binding", "aud.audit_record", "tre.spend_commitment", "tre.commitment_event",
          "pur.receipt_evidence", "pur.receipt_line", "inv.lot_receipt_origin",
          "inv.serial_receipt_origin", "inv.movement", "inv.movement_reversal", "fin.cost_layer",
          "pur.invoice_match", "pur.invoice_receipt_allocation")


def require(condition, label):
    if not condition:
        raise RuntimeError(label)


def census(pg, db):
    digest = hashlib.sha256()
    for table in TABLES:
        data = pg.sql(f"SELECT to_jsonb(t)::text FROM {table} t ORDER BY 1", db)
        digest.update((table + "\n" + data + "\n").encode())
        if table.startswith(("pur.", "inv.", "fin.")):
            require(not data, "unexpected business row in " + table)
    counts = pg.sql("""SELECT action_key, count(*) FROM ops.command_receipt
        WHERE action_key IN ('ReserveHeadroom','ReleaseCommitment','RecordReceiptEvidence',
                             'ConfirmReceipt','ReverseStockMovement')
        GROUP BY 1 ORDER BY 1""", db)
    require(counts.splitlines() == ['ReleaseCommitment|4', 'ReserveHeadroom|8'],
            "missing treasury control or unexpected stock receipt/reversal")
    # Reconcile the existing native positive control, including the original
    # commitment behind each release, without creating any PUR/INV parent.
    linked = pg.sql("""WITH original AS (
        SELECT * FROM ops.command_receipt WHERE action_key IN ('ReserveHeadroom','ReleaseCommitment')
    ), verified AS (
        SELECT r.id FROM original r
        JOIN ops.occurrence o ON (o.tenant_id,o.id)=(r.tenant_id,r.occurrence_id)
        JOIN ops.committed_effect_slot s ON (s.tenant_id,s.occurrence_id)=(o.tenant_id,o.id)
        JOIN ops.effect_binding b ON (b.tenant_id,b.slot_id,b.id,b.target_kind)=
                                    (s.tenant_id,s.id,s.typed_binding_id,s.effect_kind)
        JOIN tre.commitment_event e ON (e.tenant_id,e.id,e.occurrence_id)=
                                       (s.tenant_id,b.commitment_event_id,s.occurrence_id)
        WHERE r.result_hash=api._payload_hash(r.result_projection)
          AND (o.actor_id,o.payload_hash,o.state)=(r.actor_id,r.payload_hash,'COMMITTED')
          AND r.result_projection->>'commitment_event_id'=e.id::text
          AND r.result_projection->>'commitment_id'=e.commitment_id::text
          AND s.effect_kind='TRE_COMMITMENT' AND s.effect_ref=e.id AND s.commit_hash=b.target_digest
          AND ((r.action_key='ReserveHeadroom' AND e.event_kind='ISSUE') OR
               (r.action_key='ReleaseCommitment' AND e.event_kind='RELEASE' AND EXISTS (
                 SELECT FROM tre.commitment_event i
                 WHERE (i.tenant_id,i.commitment_id)=(e.tenant_id,e.commitment_id)
                   AND i.event_kind='ISSUE' AND i.amount=e.amount)))
    ) SELECT count(*)=count(DISTINCT id) AND count(*)=(SELECT count(*) FROM original)
      FROM verified""", db)
    require(linked == "t", "native receipt, slot, binding or original amount mismatch")
    fk = pg.sql("SELECT count(*) FILTER (WHERE NOT convalidated), count(*) FROM pg_constraint WHERE contype='f'", db)
    require(fk.startswith('0|') and int(fk.split('|')[1]) > 0, "unvalidated foreign keys")
    return digest.hexdigest(), counts, fk


def check(tree, suite):
    name = "b04-s" + suite
    db = name.replace("-", "_")
    with cluster() as pg:
        pg.sql("CREATE DATABASE " + db)
        chain = subprocess.check_output([sys.executable, "-B", "tools/migrate.py"], cwd=tree, text=True)
        pg.sql(chain, db)
        require(pg.sql("SELECT max(sequence) FROM foundation.migration", db) == "100", "wrong Q07 chain")
        run = subprocess.run(["node", "tests/" + name + "-postgres.mjs", "local", str(pg.socket), db],
                             env=pg.env, cwd=tree, capture_output=True, text=True)
        require(run.returncode == 0, name + " failed " + run.stderr[-500:])
        report = json.loads(run.stdout)
        require(report[db + "_postgres"] == 'pass', name)
        cases = report["tests"]
        check_cases(name, cases)
        print(name, {k: t["status"] for k, t in cases.items()})
        guards = {
            "4": ("ReverseStockMovement", "STOCK_SOURCE_NOT_ADMITTED"),
            "5": ("ConfirmReceipt", "STOCK_SOURCE_NOT_ADMITTED"),
            "7": ("RecordReceiptEvidence", "EVIDENCE_PRODUCER_HELD"),
        }
        if suite in guards:
            action, reason = guards[suite]
            require(cases["T-03"]["observed"][action].startswith("55000:HELD: " + reason + ":"), action)
            print(action, "55000", reason, "no mutation")
        if suite != "11":
            return
        require(cases["FIN-M1B-TRE-01"]["status"] == "PASS", "historical replay")
        before = census(pg, db)
        dump = pg.dump(db)
        require('OWNER TO c10_definer' in dump and 'NOT VALID' not in dump
                and 'session_replication_role' not in dump, "unsafe dump")
        pg.sql("CREATE DATABASE restored")
        pg.sql(dump, "restored")
        require(census(pg, "restored") == before, "restore changed rows or FKs")
        require(pg.sql("SELECT foundation.live_synthetic_marker() IS NULL", "restored") == 't', "live marker")
        for table in TABLES:
            pg.sql(f"SET ROLE c10_app_writer; INSERT INTO {table} DEFAULT VALUES", "restored",
                   failure="permission denied")
        print("restore", len(TABLES), "tables equal", before,
              "receipt/slot/binding/original amounts match, marker inert, direct writes denied")


if __name__ == "__main__":
    modules = Path(sys.argv[1]).resolve()
    print("Q07 synthetic only", Q07)
    with tempfile.TemporaryDirectory() as temp:
        tree = Path(temp)
        archive = subprocess.check_output(["git", "archive", Q07], cwd=ROOT)
        subprocess.run(["tar", "-x", "-C", temp], input=archive, check=True)
        require((modules.parent / "package-lock.json").read_bytes() == (tree / "package-lock.json").read_bytes(),
                "different dependency lock")
        (tree / "node_modules").symlink_to(modules)
        for suite in ("7", "5", "4", "6", "10", "11"):
            check(tree, suite)
