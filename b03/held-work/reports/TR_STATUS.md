# TR-01..TR-08 status (EnableTracking re-entry), B03 held work HW2..HW6

## G-TR-02A · TR-002A · CODEX_LOCAL partial

[Reporting integrity maintenance](../handoff/TR-002A/NOTES.md) checks the selected HW5 snapshot and original receipt. The [ordinary run](evidence/TR-002A/ordinary.log) and [071 history comparison](evidence/TR-002A/history.log) passed within the scoped test set. Further authorized review is pending. No change to the TR-001-04-positive hold, C/78 input contract, TR-D, INV, TR-07 or TR-08.

## G-TR-01 · TR-001 · CODEX_LOCAL

Stage A and B results at lane base `06e9542542a645bdc1424b4f6d65d95d1707e412` are in [STATUS](STATUS.md) and the [handoff](../handoff/TR-001/NOTES.md). Provisional 071 adds full-chain authority evidence for C/300 and C/8, preserves authorized historical replay and holds unknown mandatory sources. The private T317 reader checks the exact BUSINESS or SITE, event time, policy and authorization. Native regressions and fail-closed cases passed.

**HELD** · [MC04-TR001-04-positive](DECISIONS.md) needs an admitted same-scope policy publication path. C/78 still accepts synthetic model input. No binding to the current native RPT manifest or coverage was proved. TR-002 is queued, TR-07 needs admitted INV T207 and the consumer proof, and TR-08 requires Lead evidence. No inventory activation or operational release.

## Prior record (MC04 final ruling MC04-FINAL-B03EXIT-B04-20261211, applied from HW4)

The MC04 final ruling (`CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`) gives the values, schemas and evaluator choices. Status words follow the evidence; "SYNTHETIC_RUNTIME_VERIFIED locally" means PG17 tests and the full suite pass on this branch, before the Lead's independent review and exact-head CI (TR-08), so no item is PASS_SYNTHETIC yet.

| Item | Slice | Status | Evidence / what remains |
|---|---|---|---|
| TR-01 manifest supplement, schemas, limits | HW4 (068) | **SYNTHETIC_RUNTIME_VERIFIED locally** | HW4-01..03, HW4-07; full run `HW4_FULL_RUN.json`. Remains: independent review, CI |
| TR-02 formula_version_ref registration | HW4 (068) | **SYNTHETIC_RUNTIME_VERIFIED locally** | HW4-04..06, tr02_definition: C/301 -> C/299 (synthetic-only r1 pair) -> POL review by 2 synthetic role-holders (SYNTHETIC_ACCEPTANCE, NOT QUALIFIED / NOT OPERATIONAL) -> C/278. Remains: review, CI |
| TR-03 formula_ref METRIC_COVERAGE, T363, T366 | HW5 (069) | **SYNTHETIC_RUNTIME_VERIFIED locally** | HW5-01..07: formula_ref registered (2 synthetic reviewers, SYNTHETIC_ACCEPTANCE), C/192 -> T/363, C/75 -> T/365, C/74 -> T/366 + T/364 with the server-derived RPT_SOURCE_MANIFEST pair (COMPLETE / PARTIAL / UNKNOWN), C/190 reads it; full run `HW5_FULL_RUN.json`. Mandatory source = labelled SYNTHETIC default (OA-R7). Remains: review, CI |
| TR-04 C/78, C/300 | HW6 (070) | **SYNTHETIC_RUNTIME_VERIFIED locally** | HW6-01 (C/78), HW6-03 (C/300 + server-derived IMPACT_PREVIEW_EVIDENCE pair, own receipt wire); full run `HW6_FULL_RUN.json`. Remains: review, CI |
| TR-05 acceptance (G03_39 A/B/C through C/78) | HW6 (070) | **SYNTHETIC_RUNTIME_VERIFIED locally** | HW6-02: fixtures A/B/C through C/78 give PARTIAL 2/1/1, 1/2, native_effects 0, the ruling's dispositions. Remains: review, CI |
| TR-06 C/8 commit | HW6 (070) | **SYNTHETIC_RUNTIME_VERIFIED locally** | HW6-04/05: commits only from a COMPLETE preview with a current authority epoch, once per preview; stale 40001, PARTIAL 23514, consumed 23505; concurrency gives one version, zero business mutations. Outside a synthetic context C/8 stays HELD (TRACKING_SYNTHETIC_ONLY). Remains: review, CI |
| TR-07 B04 INV T207 | B04 | BLOCKED (ordering) | needs B04 INV storage admitted first (ruling TR-07, TR-D) |
| TR-08 release evidence | Lead | OPEN | exact-head CI, independent non-author review |

REAL-ONLY, visibly HELD (not TR synthetic blockers, ruling "R1/R5/R7 ... are OA subchecks"):
- **OA-R1**: actual qualified stock / food-safety / accounting reviewer. Only SYNTHETIC_ACCEPTANCE exists.
- **OA-R5**: real business data, real profile / pack catalog contents.
- **OA-R7**: legally authoritative values (none used).

---

# Earlier record (HW2 + HW3, before the final ruling)

Record: B03-PRE-B04-E2-TR (`b03/held-work/design/B03-PRE-B04-E2-TR.json`).

Sources:
- MC04 tracking ruling 2026-12-08 10:14, s7.2;
- MC04 combined ruling `MC04-COMBINED-B03EXIT-B04-20261211`, s5.3 and s5.4.

Builder: the B03 held-work thread, not the Lead.
- HW2 (066) is merged into canonical (PR58 `565850d`).
- HW3 (067, provisional) is on `b03/held-work` only: not integrated, not reviewed, not CI-verified, not admitted.

Standing rule CR-OWNER-SYNTHETIC-COMPLETE-20261211 (Owner 2026-12-11) applies only through the MC04 ruling `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`. **That ruling was not on Drive at any check during HW3.** HW3 therefore prepared the code paths and tests that do not depend on the missing values (instruction step 4), and every hold keeps its exact text.

The status words follow the evidence:
- **IMPLEMENTED_LOCAL**: code and tests exist and pass locally on PG17 (synthetic).
- **HELD**: refused 55000 before any write, with its re-entry.
- **BLOCKED**: cannot be built without a missing source value, reviewer or authority.

**No TR item is PASS, not even synthetic PASS.** Under CR-OWNER-SYNTHETIC-COMPLETE-20261211, the R1 reviewers may be synthetic role-holders (SYNTHETIC_ACCEPTANCE) and the missing values may become SYNTHETIC settings. That happens only with the values, schemas and evaluator choices the MC04 ruling gives, and that ruling is absent. The HW3 rehearsals use clearly labelled stand-ins only to prove the code paths; they are not an acceptance.

| Item | What exists | Status | What blocks synthetic PASS |
|---|---|---|---|
| TR-01 source/selection | 066 (canonical): exact pins, the selected formula record, the fixtures, the 17 manifest dispositions, the pure evaluator. **HW3:** the plug point `pol.tracking_manifest_supplied()` (shipped empty) and the resolver `pol.tracking_manifest_resolved()` (reports exactly 6 missing fields; refuses any value that would replace a source-defined or chain-bound field). | IMPLEMENTED_LOCAL; resolver state INCOMPLETE | The six values: `model_input_schema`, `output_schema`, `readiness_rules`, `supported_profile_pack_versions`, `constraint_spec`, `runtime_compute_limits`. They come from the MC04 ruling (MC04_SUPPLIED) or become SYNTHETIC settings **as the ruling says**. |
| TR-02 qualified formula genesis | **HW3:** `formula_version_ref` is wired into the whole typed chain (C/301 -> C/299 pair -> POL review -> C/278) with its document validator `pol.tracking_manifest_violation`. The single admission point (066) still refuses it 55000 TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED before any write. Rehearsal HW3-R03 runs the full chain with labelled synthetic values and synthetic reviewers (SYNTHETIC_ACCEPTANCE), then the shipped hold is proved again. | HELD; chain rehearsed (synthetic) | TR-01 values, the ruling's admission decision for `formula_version_ref`, and its decision on the C/299 RULE_DEFINITION pair (K-1 HELD 058). |
| TR-03 native source snapshot | Nothing new. T/366 stays 059 EVIDENCE_PAIR_NOT_ADMITTED. | BLOCKED | The formula_ref / METRIC_COVERAGE schema (`parameter_schema` null) and the RPT_SOURCE_MANIFEST producer. |
| TR-04 read-only preview chain | Nothing new. C/300 stays 055 PREVIEW_CHAIN_HELD; no C/78 exists. | BLOCKED | TR-02, TR-03, the C/78 / C/300 producer schemas, and a provenance kind for preview evidence. |
| TR-05 acceptance | Fixture reproduction (066). **HW3** rehearsal R04: preview -> commit, PARTIAL coverage recorded, UNKNOWN refused, policy mismatch, stale/required expected_version, replay, mandatory guard. | PARTIAL evidence only | The native preview (TR-04) and the qualified stock/food-safety and accounting reviewer (synthetic role-holder allowed only once the ruling says so). |
| TR-06 native commit | **HW3:** the C/8 `api.enable_tracking` commit path, behind `pol.tracking_chain_admission('EnableTracking')`, which returns exactly the 055 hold. Shipped behaviour is unchanged (HW3-04). Rehearsal R04 writes one immutable T/317 row with receipt and audit, then the hold is proved again. | HELD; commit path rehearsed (synthetic) | TR-01..TR-05, and the mandatory posting/custody source for `pol.tracking_mandatory_source` (shipped UNKNOWN). |
| TR-07 B04 interface | Interface record `b03/held-work/design/TR-07_INTERFACE.json`. No code (the consumer predicate belongs to INV/B04). | INTERFACE_DRAFTED | TR-06 and the B04 owner. |
| TR-08 release evidence | This file, the re-entry record, the HW1/HW2/HW3 handoff notes and the full-run receipts. | OPEN | Exact-head CI, review, the MC04 readback. |

## Consequence (combined ruling s5.4)

"If TR cannot prove all prerequisites, B04 admission remains BLOCKED (not partial-admitted, not deferred wholesale to B07)."

The source gaps above (TR-01/02 manifest values, TR-03 metric schema) are therefore B04 admission blockers. They go to MC04 / Lane C as one bundled question. Unaffected isolated pre-build work can continue.
