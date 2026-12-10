# HW2 handoff: EnableTracking TR prerequisites (TR-01 pins and evaluator, TR-02 hold)

- Branch: `b03/held-work`.
- Base: canonical `6927d0f`, **with HW1 (065) applied first**.
- Builder: the B03 held-work thread, not the Lead.
- Provisional: the number 066 and the slice name HW2.

## What ships on the branch (non-shared files, committed)

| File | What it is |
|---|---|
| `migrations/066_b03_tracking_prerequisites.sql` | `pol.tracking_model_source()` (TR-01 exact pins, the selected formula record, the fixtures and the 17 manifest field dispositions). `pol.tracking_case_outcome()` and `pol.tracking_coverage_outcome()`: the pure evaluator of exactly the selected formula. It is in `pol` beside the other pure validators, not in G's `sim` schema, which `tests/postgres.py` requires to stay function-free. `pol.typed_definition_admission` replaced (K-3 HW1 -> HW2) to add the `formula_version_ref` hold. No table, no write path, no grant to the app role. |
| `tests/b03-hw2-postgres.mjs` | Suite, receipt key `b03_hw2_postgres`, cases HW2-01..HW2-07 |
| `b03/held-work/reports/TR_STATUS.md` | TR-01..TR-08, one row each, with the blocker |
| `b03/held-work/design/TR-07_INTERFACE.json` | The B04 interface contract record (design only) |

## Ruling basis

- MC04 tracking ruling 2026-12-08 s7.2 (TR-01..TR-08).
- MC04 combined ruling 2026-12-11:
  - s5.3: TR-02 needs `formula_version_ref` (07E36R /record7, context39, `TrackingCoverageOutcome@1.0-cp0023`), not `formula_ref`. "no invented formula parameter, fallback or broad registration".
  - s5.4: "If TR cannot prove all prerequisites, B04 admission remains BLOCKED."

## Why TR-02 is HELD, not built

07E40R/03 lists 17 `model_manifest_fields` for `formula_version_ref`. Four of them have **no value anywhere** in the selected source:
- `readiness_rules`
- `supported_profile_pack_versions`
- `constraint_spec`
- `runtime_compute_limits`

`model_input_schema` is prose only. The model contract itself is `HELD_MODEL_FAMILY_SCHEMA_AND_EVIDENCE_PAIR_REVIEW`.

Registering the family would therefore need invented values, which s5.3 forbids. So `formula_version_ref` is refused with 55000 TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED at C/301 and at C/278, before any write.

Re-entry:
1. Lane C supplies the four values and the input schema.
2. The independent model/schema and evidence-pair review.
3. The C/299 RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT pair is recovered.
4. One forward migration replaces `pol.typed_definition_admission` for this family alone (K-3).

## Evaluator choices that need MC04 confirmation

The source does not fix these, so they are proposed here.
- **Reason codes:** UNSUPPORTED reasons INVALID_INPUT, INVALID_RULE, DIMENSION_OUTSIDE_SELECTED, UNSUPPORTED_TYPE and CONFLICTING_DUPLICATE_CASE; PARTIAL reasons EMPTY_CASE_SET and NO_DETERMINATE_PAIR. The source asks only for a "privacy-safe enumerated status reason or null".
- **State rule:** AVAILABLE when every case is determinate and at least one is comparable; otherwise PARTIAL.
- **Duplicates:** an identical duplicate case counts once; a conflicting one is UNSUPPORTED.
- **Order:** `case_metadata` is ordered by `case_id COLLATE "C"`.

The source fixtures are reproduced exactly:
- `expected_by_case`;
- `expected_summary`;
- state PARTIAL;
- share 1/2, unreduced.

## Tests (local PG17, synthetic only)

- **Fail first:** on 001-065, HW2-01..HW2-06 failed (the functions did not exist). HW2-07 passed by design: it guards holds that already stand.
- **Green:** on 001-066, HW2 passes with failed [] (HW2-01..07 and setup_mode).
- **HW1 on 001-066:** passes, failed [].
- **Canonical S1 on 001-066:** passes, failed [].
- **Full suite, attempt 1** (evaluator then in `sim`): failed in the shared configuration-engine suite at H09. `k3_foreign_refs = [pol.tracking_model_source, sim.tracking_coverage_outcome]`.
- **Full suite, attempt 2** (with a two-name H09 exception): failed at the `tests/postgres.py` sim inventory assertion `functions == 0`. G's `sim` schema must hold no function.
- **Fix:** the evaluator moved to `pol`. The H09 exception is narrowed to **one** exact name, `pol.tracking_model_source`, whose source text names `pol.tracking_version` only because the selected source does (G03_39 `/exact_projection/binding`). After the move:
  - HW2 fail-first on 001-065: HW2-01..06 fail;
  - HW2 green on 001-066;
  - HW1, S1 and the configuration-engine suite pass, each on a fresh DB.
- **Full suite, attempt 3:** `tests/postgres.py` exits 0 (2026-12-10 23:26 UTC). Every B03 key passes, including `b03_hw1_postgres` and `b03_hw2_postgres`. K-3 violations []. 066 changed exactly `pol.typed_definition_admission(p_family text)`. sim inventory functions 0. FK `0/684`.
- **Gate checks** (throwaway local worktree: HEAD + all HW1 and HW2 files committed as a temporary local commit, never pushed):
  - `b02_gates.validate(receipt)` returns True;
  - `test_b02_gates`: 132 OK;
  - `package_gate.py self-test`: 471/0;
  - `package_gate.py show B02:exit B03:admission` gives the same output as canonical `6927d0f`.
- **Final full run** on the final files (after the storage-sources patch and the reason reword): see `reports/STATUS.md` and `reports/evidence/HW2_FULL_RUN.json`.

## Shared-file patches (apply after the HW1 patches, against 6927d0f + HW1)

These patches stack on HW1: each one is a unified diff from HW1's patched file to the HW1+HW2 file. The exception is `b02-configuration-engine-k3-proxy.patch`, which is against canonical because HW1 does not touch that file. Checked: canonical + HW1 patches + HW2 patches gives files byte-identical to the validated ones.

| Patch | File | Change |
|---|---|---|
| `governance-k3.patch` | `governance/B02.json` | K-3 `066: HW2`; `may_replace.HW2 = ["pol.typed_definition_admission"]` |
| `tests-postgres.patch` | `tests/postgres.py` | adds `('hw2', 'tests/b03-hw2-postgres.mjs')` to the B03 suite loop |
| `ci-allowlist.patch` | `.github/workflows/b01.yml` | the exact paths of 066 and the HW2 suite, plus a comment naming the rulings |
| `b02-fixture.patch` | `tests/fixtures/b02_receipt_valid.json` | `function_ownership`: 066 checked; changed = `pol.typed_definition_admission(p_family text)` (from the run). FK pin unchanged `0/684` (066 adds no FK). |
| `b02-gates-fk-comment.patch` | `tools/b02_gates.py` | FK pin comment only: `+0 at 066`. |
| `b02-configuration-engine-k3-proxy.patch` | `tests/b02-configuration-engine-postgres.mjs` | H09 (a K-3 proxy: no function outside G's 055 set may mention a G object) gets one exact-name exception, `pol.tracking_model_source`. The function names `pol.tracking_version` only as source data, copied from G03_39 `/exact_projection/binding`. It is immutable, invoker and definer-only, with no write statement (HW2-05). **This relaxes a shared guard by one exact name, so it needs Lead and G-owner review.** |

## Open points

1. The four manifest values and the input schema (Lane C / MC04).
2. TR-03: the T/363 metric definition needs a `formula_ref` / METRIC_COVERAGE schema that the Master lacks (`parameter_schema` null), and the RPT_SOURCE_MANIFEST producer.
3. C/299 RULE_DEFINITION pair recovery.
4. The evaluator choices above.
5. The one-name H09 exception: needs the Lead and G-owner decision.
6. The independent non-author reviewer and the qualified stock/food-safety and accounting reviewer (TR-01/05/07).
