"""Verify original file pins, the two derived packets, and the exact C24 wire used by the tests."""
import hashlib
import json
from pathlib import Path
import sys
import unittest

from test_reconcile import evidence, wire
from reconcile import stock_request

PINS = {
    "finp": "97c018939dcfee8fa406bb3d8bd40d07bf2d2d9c891684439fccf2b54af9dd87",
    "ui": "c04be05f3deef5781fb7887bd2382fa9f9e3649ba4dd3ec792b26530e2f9123a",
    "physical": "e83375f1f34bf59ff3c74731acbe92250213193aaf3cd4844a9b5720f73e7587",
    "storage": "ab3907796ab175da3826d801ac4c0bd0ba46b6b7dcf4d3340b99da542fd85b49",
    "selection": "8f0e3d24c3e3dc5ad2e861f62dc806a12f127ae40e4d1033f252fe88a7f7012c",
}
INPUTS = Path("..")


def digest(record):
    canonical = json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


class Sources(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for key, expected in PINS.items():
            data = (INPUTS / f"source-{key}.json").read_bytes()
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("R02 source drift in " + key)
            setattr(cls, key, json.loads(data))
        cls.rows = {r["assignment_index"]: r for r in cls.finp["rows"]}

    def test_action_ux_and_evidence_join(self):
        for packet in [self.finp, self.ui]:
            self.assertEqual(packet["selected_root_sha256"], PINS["selection"])
            self.assertFalse(packet["unresolved_source_acceptance_or_engineering_ids"])
            sources = {s["acceptance_id"] for s in packet["source_specific_acceptance_rows"]}
            engineering = {s["test_id"] for s in packet["engineering_only_acceptance_rows"]}
            types = {s["test_id"] for s in packet["test_architecture_all_32"]}
            ux = {s["id"] for s in packet["ux_tests"]}
            dod = {s["id"] for s in packet["dod_register"]}
            self.assertEqual((len(types), len(ux), len(dod)), (32, 10, 25))
            for row in packet["rows"]:
                base, route = row["assignment"], row["ux_routing"]
                name = base["command"]
                if name not in ("ApproveOpening", "StageOpening", "AuthorizePurchase", "RecordReceiptEvidence",
                                "ConfirmReceipt", "OpenEvidenceIntent", "RegisterEvidenceArtifact"):
                    continue
                identity = (name, base["wire_version"], base["package"])
                self.assertEqual(identity, (route["command"], route["version"], route["package"]))
                selected, = (r for r in packet["selected_07E36R_assignment_rows"]
                             if (r["command"], r["wire_version"], r["package"]) == identity)
                command = row["original_command_candidate"]
                self.assertEqual(digest(command), selected["07e36r_selected_command_sha256"])
                for field in ("request", "result"):
                    sha = digest(command[field + "_schema"])
                    self.assertEqual(sha, base[field + "_sha256"])
                    self.assertEqual(sha, selected["07e36r_" + field + "_sha256"])
                for assignment in (base, selected):
                    self.assertLessEqual(set(assignment["source_acceptance_ids"]), sources)
                    self.assertLessEqual(set(assignment["engineering_acceptance_ids"]), engineering)
                    self.assertEqual(set(assignment["dod_clause_ids"]), dod)
                    self.assertEqual(set(assignment["prioritized_test_types"]) |
                                     set(assignment["remaining_test_types_require_explicit_applicability_review"]), types)
                self.assertEqual(set(route["tests"]), ux)
        self.assertEqual([self.rows[i]["ux_routing_index"] for i in (299, 301)], [300, 298])
        self.assertEqual(self.rows[22]["assignment"]["engineering_acceptance_ids"], ["P03-ENG-04"])
        self.assertLessEqual({"S05C-0213", "S05C-0214", "S05C-0222", "S05C-0234"},
                             set(self.rows[24]["assignment"]["source_acceptance_ids"]))

    def test_selected_successor_is_not_the_stock_only_wire(self):
        for index, branch in ((23, 4), (24, 5)):
            row = self.rows[index]
            name = row["assignment"]["command"]
            selected, = (r for r in self.selection["selected_actions"] if r["action"] == name)
            self.assertIn(selected, self.finp["selected_actions"])
            native, = (r["record"] for r in self.finp["selected_native_branch_rows"]
                       if r["source_index"] == branch)
            consumer, = (r["record"] for r in self.finp["selected_consumer_rows"]
                         if r["source_index"] == branch)
            self.assertEqual(digest(native["record"]), selected["wire_sha256"])
            self.assertEqual(consumer["wire_sha256"], selected["wire_sha256"])
            self.assertEqual(consumer["selected_version"], selected["version"])
            self.assertEqual(native["selection_rule"]["runtime_admission"], "DENY_NO_BUILD")
            self.assertTrue(native["selection_rule"]["parent_bypass_denied"])
            self.assertEqual(native["selection_rule"]["unaffected_parent"], row["assignment"]["wire_version"])
            self.assertEqual(digest(row["original_command_candidate"]), selected["original_parent_pin"]["record_sha256"])
        changed, = (r["record"] for r in self.finp["selected_native_branch_rows"] if r["source_index"] == 5)
        self.assertIn("accepted_slices", changed["record"]["result_schema"]["required"])
        self.assertEqual({s["kind"] for s in changed["canonical_effect_selection"]["conditional_slots"]},
                         {"INV_MOVEMENT", "FIN_JOURNAL"})
        self.assertLessEqual(set(changed["stores"]), {s["table"] for s in self.storage["stores"]})

    def test_original_physical_source_and_request(self):
        artifact = self.physical["predecessor"]["artifact"]
        self.assertEqual(artifact["subject_kind"], "APPROVED_PURCHASE_LINE")
        self.assertEqual(artifact["target"]["composite_fk"]["target"], "pur.purchase_line")
        self.assertEqual(self.physical["original"]["subject_kind"], "RECEIPT_LINE")
        source = self.rows[24]["original_command_candidate"]
        self.assertIn(digest(source), {a["record_sha256"] for a in self.physical["anchors"]})
        self.assertEqual(digest(self.physical), next(
            r["record"]["first_qualified_stock_delivery"]["record_sha256"]
            for r in self.finp["selected_native_branch_rows"] if r["source_index"] == 5))
        for serials in [(), ("S1",)]:
            sample = evidence(qty="1", serials=serials)
            self.assertEqual((sample.kind, sample.subject), (artifact["kind"], artifact["subject_kind"]))
            body = stock_request(sample)
            self.assertEqual(body, wire(sample))
            schema = source["request_schema"]
            self.assertEqual(set(body), set(schema["required"]))
            spec = schema["properties"]["receipt_lines"]["items"]
            self.assertLessEqual(set(spec["required"]), set(body["receipt_lines"][0]))
            self.assertLessEqual(set(body["receipt_lines"][0]), set(spec["properties"]))
            self.assertRegex(sample.measured, spec["properties"]["qty_received"]["pattern"])


if __name__ == "__main__":
    INPUTS = Path(sys.argv.pop(1))
    unittest.main()
