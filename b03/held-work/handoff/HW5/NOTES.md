# HW5 handoff: TR-B of the MC04 final ruling (TR-03: formula_ref METRIC_COVERAGE, C/192 T/363, C/75 T/365, C/74 T/366 + T/364)

- Branch: `b03/held-work`. Base: canonical `565850d` + HW3 (067) + HW4 (068) and their patches.
- Builder: the B03 held-work thread, not the Lead.
- Provisional: the number 069 and the slice name HW5. The Lead renumbers at integration.
- Ruling: `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (record MC04-FINAL-B03EXIT-B04-20261211, Drive `1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI`), s3 E-2 `MC04-METRIC-COVERAGE-SYN-20261211-r1` and TR-03 (TR-B). Standing rule CR-OWNER-SYNTHETIC-COMPLETE-20261211.

## What ships on the branch (non-shared files, committed)

| File | What it is |
|---|---|
| `migrations/069_b03_hw5_tr_b_rpt.sql` | `formula_ref` as a typed family (strict METRIC_COVERAGE parameter object, definition key `metric_key:dimension_key`, native parents = registered `formula_version_ref` versions of the same tenant / registration scope), admitted at the single admission point; C/192 `PublishMetricDefinition` -> T/363; C/75 `PublishReport` -> T/365; C/74 `RefreshProjection` (`api.refresh_scoped_projection`) -> T/366 snapshot + T/364 cursor with a server-derived `RPT_SOURCE_MANIFEST` / `SERVER_DERIVED` evidence pair on its own receipt wire `mc04.rpt-source-manifest.synthetic.r1`; C/190 reads the latest snapshot; labelled SYNTHETIC mandatory-source default; K-1 rows (069 SUPPORTED NONMONETARY) and K-5 MANDATORY rows for the three producers. |
| `tests/b03-hw5-postgres.mjs` | Suite, receipt key `b03_hw5_postgres`: HW5-01..07, `setup_mode`, `setup_route`, `setup_sources`. |
| `tests/b03-hw4-postgres.mjs`, `tests/b03-hw3-postgres.mjs` | Updated for the 069 state (cases marked `[069]`). |
| `b03/held-work/reports/evidence/HW5_FULL_RUN.json` | Full `tests/postgres.py` receipt summary with HW5 applied. |

## Ruling choices applied

- **E-2**: the METRIC_COVERAGE schema is the ruling's versioned technical correction, labelled as such; it is **not** presented as CP0025 content (CP0025 `parameter_schema` stays null in the source). `formula_ref` (RPT) and `formula_version_ref` (tracking SIM) stay separate families.
- **TR-03 outcomes**: COMPLETE only when every required source is covered and the mandatory source is known; PARTIAL when the eligible set is known and incomplete; UNKNOWN with no counts when the mandatory source is missing. NOT_APPLICABLE is never produced (B03 has no native proof of an empty applicable set).
- **Source manifest**: server-derived only. `ops.bind_evidence_source` binds the pair to a `RefreshProjection` receipt; C/299 keeps refusing an uploaded RPT manifest.
- **Mandatory source**: `pol.tracking_mandatory_default` is a labelled SYNTHETIC default (LOT / EXPIRY MANDATORY; SERIAL / BATCH NOT_MANDATORY; every other dimension UNKNOWN), read only inside a live synthetic isolation context. The legal / stock values are **REAL-ONLY, HELD at OA-R7**.
- **R1**: the POL review in the registration is cast by two separately authenticated synthetic role-holders, recorded **SYNTHETIC_ACCEPTANCE, NOT QUALIFIED / NOT OPERATIONAL**. The real qualified reviewer is **REAL-ONLY, HELD at OA-R1**.

## Shared-file patches in this folder (apply in this order, after the HW4 patches)

| Patch | Why |
|---|---|
| `governance-k3.patch` | K-3: `migrations["069"]="HW5"`; `may_replace.HW5` (13 functions); handovers HW3 -> HW5 for `pol.require_native_request`, `pol.require_native_definition`, `pol.definition_family_source`, `pol.typed_definition_violation`, `pol.typed_definition_key`, and HW4 -> HW5 for `pol.typed_definition_admission` (the functions listed by two slices; the rest are listed by HW5 alone) |
| `tests-postgres.patch` | adds the `hw5` suite after `hw4` |
| `b02-gates.patch` | `B03_SUITES` + `B03_CASES["hw5"]`; the pinned `fk_unvalidated_over_total` 0/684 -> **0/685** (069 adds one FK: `ops.artifact_typed_subject` -> `rpt.report_definition`) |
| `ci-allowlist.patch` | `.github/workflows/b01.yml` allow-list: 069 and the HW5 suite |
| `b02-fixture.patch` | `tests/fixtures/b02_receipt_valid.json`: 069 in `checked_migrations` / `changed`, the `b03_hw5_*` keys (text insert, original layout kept); the two restore records 0/684 -> 0/685 |
| `b03-s1.patch` | S1-07: `formula_ref` is admitted (opens with a grant, 42501 without); the four other Q-2 families keep their hold |
| `b03-s1r.patch` | R-01/R-02/R-04/R-07/R-08: the RPT producers exist; owner inserts are `<TABLE>_NATIVE_ONLY`, the `_unadmitted` CHECKs are retired, the cursor advances in place (monotonic), K-1 / K-5 rows |
| `b03-hw1.patch` | HW1: `formula_ref` admitted through C/301; a document outside its schema and an unknown approval are refused, nothing written |
| `b03-hw2.patch` | HW2-06/07: `formula_ref` admitted; T/366 is `SOURCE_SNAPSHOT_NATIVE_ONLY` for an owner insert |

The configuration-engine suite needed no HW5 change.

Two gate findings fixed before the commit (found by `b02_gates.validate` and `package_gate show`, not by the full run):
- The C/74 writer is named `api.refresh_scoped_projection`, not `api.refresh_projection`: 059's dynamic DDL names the bare literal `refresh_projection` (for the private job `rpt.refresh_projection`), and the K-3 gate resolves a bare name in every schema.
- The K-3 handover reason for `pol.definition_family_source` says "hold arm", not the upper-case hold word, so `package_gate` E3 does not read it as a new HELD item (held_items stays 84).

## Residuals (disclosed)

- The synthetic default for the mandatory source is a stand-in; the real legal / stock rule is OA-R7.
- The snapshot covers the authorized native rows of this synthetic tenant only; no real data (OA-R5).

## Still HELD / not in HW5

- C/78, C/300 and the C/8 admission -> HW6 (TR-C). TR-07 (B04 INV T207) and TR-08 (CI, independent review) are outside this thread.
- REAL-ONLY: OA-R1 (qualified reviewer), OA-R5 (real business data), OA-R7 (legal values). Nothing here claims them.
