"""Design checks only. Uses synthetic projections, never issues evidence or approvals."""
import copy
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[3]
PACK = json.loads(Path(__file__).with_name("FIN03-A.json").read_text())
BASE = "804449655ef90c8b250fe6ceb6cecf401760f53c"
# Freeze the proposed inventories independently of the editable pack.
COMMON_FIELDS = ("tenant_id scope_id supplier_id issuer_principal_id actual_at valid_to "
                 "source_version_key source_document_key source_document_digest").split()
SIGNED_FIELDS = {
    "C134": COMMON_FIELDS + ["qualification_key", "valid_from", "assertions"],
    "C133": COMMON_FIELDS + ["entity_id", "rfq_id", "currency", "delivery_at", "terms", "lines"],
}
SIGNED = dict(tenant="t", supplier="s", scope="site", issuer="issuer", revision=1,
              rfq="rfq", item="item", line="L", unit="u", price="1.25", qty="4",
              currency="base", digest="signed", delivery=55, valid_to=40)
SAMPLE = dict(SIGNED, time=20, close_at=30, role_current=True, qualified=True, restricted=False,
              invited=True, reviewer="peer", review_target="exact", basis="independent",
              matches=1, prior=False)


def project(row):
    # Event times are ordered ticks in the example, never a new time policy.
    if not row["rfq"] or row["rfq"] != SIGNED["rfq"] or not row["invited"]:
        return "parent"
    if any(row[k] != SIGNED[k] for k in ("tenant", "supplier", "scope", "issuer", "revision")):
        return "subject"
    if not row["role_current"] or not row["qualified"] or row["restricted"]:
        return "eligibility"
    if (not 5 <= row["time"] < min(row["close_at"], row["valid_to"])
            or not row["time"] < row["delivery"] <= 60):
        return "validity"
    if (not row["reviewer"] or row["reviewer"] in ("actor", row["issuer"])
            or row["review_target"] != "exact" or row["basis"] != "independent"):
        return "review"
    if row["prior"]:
        return "duplicate"
    if (row["matches"] != 1 or any(row[k] != SIGNED[k] for k in ("line", "item", "unit"))
            or not 0 < Decimal(row["qty"]) <= Decimal(SIGNED["qty"])):
        return "line"
    price = Decimal(row["price"])
    if not 0 < price <= Decimal("1.5") or (price * Decimal(row["qty"])).normalize().as_tuple().exponent < -6:
        return "amount"
    if any(row[k] != v for k, v in SIGNED.items()):
        return "content"
    return "candidate"


def validate(pack):
    def require(ok, field):
        if not ok:
            raise ValueError(field)

    require(pack["source"] == BASE and pack["status"] == "DESIGN_CHECK_ONLY", "source or release")
    acceptance = pack["native_acceptance"]
    require(acceptance["status"] == "NOT_RUN" and all(acceptance.get(case) for case in
            ("positive", "negative", "replay", "concurrency", "rollback", "restore")), "native status")
    require(pack["R02"]["status"] == "R02_REFERENCES_ONLY", "R02")
    actions = pack["actions"]
    require(set(actions) == {"C134", "C133", "C132", "C23"}, "coverage")
    pairs = {"C134": ("SUPPLIER_QUALIFICATION_DOCUMENT/PARTY", "mdm.party", "party_id"),
             "C133": ("SUPPLIER_QUOTE_DOCUMENT/RFQ", "pur.rfq", "rfq_id")}
    wires = {"C134": "supplier_id scope_id qualification valid_to evidence_id review_id",
             "C133": "rfq_id supplier_id lines currency valid_to delivery_at evidence_id",
             "C132": "purchase_request_id supplier_ids lines close_at currency"}
    design = json.loads((ROOT / "b04/design/S7.json").read_text())
    sql = next((ROOT / "migrations").glob("073_*.sql")).read_text()
    for key, action in actions.items():
        require(action.get("status") == "HELD" and action.get("HELD"), key)
        info, native = action["FROM_MASTER"], action["native"]
        cmd = design["commands"][info["action"]]
        require(native["table"] in design["tables"] and native["kind"] == cmd["kind"]
                and native["handler"] == "api." + cmd["fn"] and native["route"] == "55000", key)
        require("CREATE FUNCTION " + native["handler"] + native["signature"] +
                "\nRETURNS TABLE " + native["returns"] in sql, key)
        require(f"('{info['action']}','{cmd['kind']}','{cmd['fn']}','073','HELD',false)" in sql, key)
        if key in wires:
            require(info["original_keys"] == wires[key].split() and
                    info["version"] == "0.4-semantic-audit-candidate", key)
        if key in pairs:
            p = action["proposal"]
            require(p["status"] == "MC04_REVIEW_REQUIRED" and p["producer"] == "C299"
                    and (p["pair"], p["subject"], p["key"]) == pairs[key]
                    and p.get("signed_fields") == SIGNED_FIELDS[key]
                    and p["receipt"] == "RECORDED" and p["effect_refs"] == [], key)
            require("CONSTRAINT " + native["table"].split(".")[1] + "_unadmitted CHECK (false)" in sql, key)
        else:
            require("proposal" not in action and action["D35"]["version"] ==
                    {"C23": "MC04-PUR-ORDER-r1", "C132": "MC04-PUR-RFQ-r1"}[key], key)

    listing = subprocess.check_output(["git", "ls-tree", "-r", BASE, "--", "migrations",
                                       "tools/package_gate.py", "b04/design/S7.json"], cwd=ROOT, text=True)
    needed = {6, 11, 25, 35, 41, 49, 51, 52, 55, 56, 58, 60, 61, 62, 65, 67, 73, 77, 79, 80, 81, 82}
    expected = {}
    for entry in listing.splitlines():
        meta, path = entry.split("\t")
        number = re.match(r"migrations/(\d+)_", path)
        if not number or int(number[1]) in needed:
            expected[path] = meta.split()[2]
    require(set(pack["pins"]) == expected.keys(), "pin inventory")
    for path, blob in expected.items():
        data = (ROOT / path).read_bytes()
        require(hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() == blob, path)
        require(pack["pins"][path] == {"blob": blob, "sha256": hashlib.sha256(data).hexdigest()}, path)
    gate = (ROOT / "tools/package_gate.py").read_text()
    for name in ("tables", "commands", "feature_06", "dod_12"):
        value = pack["R02"][name]
        require(re.fullmatch("[a-f0-9]{64}", value) and value in gate, name)


class Contract(unittest.TestCase):
    def test_projection(self):
        vectors = PACK["vectors"]
        self.assertGreaterEqual(len({v["name"] for v in vectors}), 36)
        for v in vectors:
            with self.subTest(case=v["name"]):
                self.assertLessEqual(set(v["change"]), SAMPLE.keys())
                self.assertEqual(project(SAMPLE | v["change"]), v["expect"])
        print(len(vectors), "supplier projections exercised")

    def test_source(self):
        validate(PACK)

    def test_signed_field_inventory(self):
        for key in ("C134", "C133"):
            fields = PACK["actions"][key]["proposal"]["signed_fields"]
            changes = {f"omit {field}": fields[:i] + fields[i+1:]
                       for i, field in enumerate(fields)}
            changes.update(duplicate=fields + [fields[0]], extra=fields + ["review_id"],
                           substitute=fields[:-1] + ["review_id"], missing=None)
            for case, replacement in changes.items():
                with self.subTest(action=key, case=case), self.assertRaises(ValueError):
                    altered = copy.deepcopy(PACK)
                    proposal = altered["actions"][key]["proposal"]
                    if replacement is None:
                        del proposal["signed_fields"]
                    else:
                        proposal["signed_fields"] = replacement
                    validate(altered)

    def test_reject_drift_and_self_release(self):
        for path, value in [
            (["status"], "RELEASED"), (["pins", "b04/design/S7.json", "sha256"], "0"*64),
            (["actions", "C134", "proposal", "status"], "APPROVED"),
            (["actions", "C133", "proposal", "pair"], "QUOTE_ACCEPTANCE"),
            (["actions", "C133", "native", "kind"], "NONMONETARY"),
            (["actions", "C132", "status"], "SUPPORTED"),
            (["actions", "C134", "FROM_MASTER", "original_keys"], ["supplier_id"]),
            (["actions", "C23"], {}), (["native_acceptance", "status"], "PASS")
        ]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                altered = copy.deepcopy(PACK)
                ptr = altered
                for key in path[:-1]:
                    ptr = ptr[key]
                ptr[path[-1]] = value
                validate(altered)


if __name__ == "__main__":
    unittest.main(verbosity=2)
