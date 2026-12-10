# B03 held work: status

- Branch: `b03/held-work`, from canonical `ccr-8b686ba2-vitt45` at `6927d0f`.
- Builder: the B03 held-work thread (not the Lead).
- Owner instruction: 2026-12-11.
- Rules followed: no PR, no merge, no CI dispatch, no hosted action, no credentials, synthetic data only.
- Shared files are delivered **only** as handoff patches under `b03/held-work/handoff/<item>/`. They were changed locally to run the suite and restored before every commit.
- Migration numbers (065, 066) and slice names (HW1, HW2) are **provisional**; the Lead assigns the final ones.

## Governing rulings (checked at the start and at each item boundary)

| Ruling | Where | Effect |
|---|---|---|
| MC04 Q1/Q2 ruling (19:53), Q-2 ACCEPT-MODIFIED | Drive 1RD7w8piDh-rrr5JO5PpPiGJCQ3gz9zgS4KfuJ4TkiFU | basis for item 1 |
| MC04 tracking ruling 2026-12-08 10:14, s7.2 TR-01..TR-08 | Drive 1rXInFhC9ohs5ET6yeDNuGQ9dK2WuXhzJiLzUVluhKco | basis for item 2 |
| **MC04 combined ruling `CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11`** | Drive 1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY (10_AGENT_WORK_REPORTS) | **overrides**: s5.1 record `B03-PRE-B04-E2-TR`; s5.2 "do not register all by default"; s5.3 TR-02 needs `formula_version_ref`, not `formula_ref`; s5.4 TR checklist (B04 stays BLOCKED if TR cannot pass); s5.5 E1C is not a B04 prerequisite |

Boundary checks of the combined ruling:

| When | Result |
|---|---|
| start of item 1 | absent |
| item 1 -> 2 boundary | **found** (created 21:50Z, last modified 21:56Z), applied to item 1 before item 1 was committed |
| item 2 boundary (23:00Z) | unchanged (still modified 21:56Z) |
| item 2 -> 3 boundary (23:50Z) | unchanged (still modified 21:56Z) |

## Items

| Item | Status | Where |
|---|---|---|
| 1. E-2 family delta (HW1, 065) | **READY_FOR_INTEGRATION** as a HELD registry/writer guard. All five families stay HELD (combined s5.2). Not integrated, not CI-verified, not reviewed, not admitted. | `migrations/065_b03_e2_family_delta.sql`, `tests/b03-hw1-postgres.mjs`, `design/B03-PRE-B04-E2-TR.json`, `handoff/HW1/` |
| 2. TR-01..TR-08 (HW2, 066) | **READY_FOR_INTEGRATION** for what can be built without invention: the TR-01 pins and pure evaluator, and the TR-02 hold. **TR-02..TR-06 are BLOCKED by source gaps; TR-07 is a drafted interface; TR-08 is OPEN. B04 admission therefore stays BLOCKED** (combined s5.4). | `migrations/066_b03_tracking_prerequisites.sql`, `tests/b03-hw2-postgres.mjs`, `reports/TR_STATUS.md`, `design/TR-07_INTERFACE.json`, `handoff/HW2/` |
| 3. E1C / RD-082 | **LEFT HELD, no code.** Combined ruling s5.5: E1C is not a B04 admission prerequisite. RD-082 keeps its existing hold and re-entry (the opening/consent pair design stays on the earlier B03 branch). | this file |

## Item 1 detail (HW1)

- **Single admission point:** `pol.typed_definition_admission(family)` (immutable; definer-only). NULL would mean admitted; 065 admits nothing.
- **Callers:** C/301 `api.open_evidence_intent`, the C/278 request trigger `pol.require_native_request` and the definition trigger `pol.require_native_definition` all ask that one function.
- **Refusals:** each family is refused with 55000 `RULE_DEFINITION_FAMILY_NOT_ADMITTED` before any write, with its reason and re-entry text:
  - `formula_ref`: FORMULA_REF_SCHEMA_ABSENT;
  - TRADE_SCAN_SCHEME and TRADE_MEASUREMENT_METHOD: TYPED_FAMILY_CONSUMER_NOT_PROVEN (consumers C81/C84/C169 not built);
  - UNIT_AND_ALIASES and UNIT_ROLE_AND_PACKAGE: TYPED_FAMILY_CONSUMER_NOT_PROVEN (C032 not built).
- **Kept from the Q-2 design:** the exact Master schemas, the validators, the C/301 -> C/299 -> POL review -> C/278 chain and the K-3 handover. They are **proved only by an in-suite rehearsal**: the suite replaces the admission function inside its own database, runs the whole chain, and restores the shipped function, which then refuses again.
- **C/299:** stays HELD in the canonical registry (the RULE_DEFINITION pair is not recovered, combined s5.3).
- **Fail-first:** on 001–064 every HW1 test failed. On the first 065 draft (families open), HW1-00/03/R00/13 failed. With the final 065, the suite passes.

## Item 2 detail (HW2)

See `reports/TR_STATUS.md` for the TR-01..TR-08 table. In short:
- **TR-01:** `pol.tracking_model_source()` holds the exact pins, the selected formula record and fixtures, and the 17 manifest dispositions. `pol.tracking_coverage_outcome()` is the pure evaluator; it reproduces the source fixtures exactly.
- **TR-02:** `formula_version_ref` is HELD (TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED). Four of the 17 manifest values do not exist in the source, and inventing them is forbidden (s5.3).
- **TR-03:** BLOCKED. The T/366 snapshot needs a T/363 metric definition, whose formula_ref schema the Master lacks.
- **TR-04 and TR-06:** BLOCKED (055 PREVIEW_CHAIN_HELD stands).
- **TR-05:** fixture part only.
- **TR-07:** interface draft.
- **TR-08:** OPEN.

Fail-first: on 001–065, HW2-01..06 fail. On 001–066, HW2 passes.

## Test runs (local PG17 container, synthetic data only)

| Run | Result |
|---|---|
| HW1 suite on a fresh DB, 001–065 | PASS, 18 cases, failed [] |
| canonical S1 suite unchanged, 001–065 and 001–066 | PASS, failed [] |
| full `tests/postgres.py`, HW1 attempt 1 | FAIL: shared `b02-capability-method` census 6 vs 8 (the typed overloads). Fixed by the HW1 re-pin patch. |
| full `tests/postgres.py`, HW1 attempt 2 | exit 0, every B03 key passes, K-3 violations [], FK 0/684 |
| HW2 suite, HW1 suite, configuration-engine suite, each on its own fresh DB, 001–066 | PASS |
| full `tests/postgres.py`, HW2 attempt 1 | FAIL: configuration-engine H09 K-3 proxy (`sim.` and `pol.tracking_version` named outside G) |
| full `tests/postgres.py`, HW2 attempt 2 | FAIL: postgres.py sim inventory requires G's `sim` schema to hold no function. Fixed by moving the evaluator to `pol`; the H09 exception is narrowed to one name, `pol.tracking_model_source` (source data). |
| full `tests/postgres.py`, HW2 attempt 3 | exit 0, every B03 key passes including hw1 and hw2, K-3 violations [], sim functions 0, FK 0/684 |
| gate checks found after the item 1 push (they read git HEAD) | `pol.typed_definition_command` was missing from storage-sources support_tables; two handover reasons were read as HELD items (package gate B02 exit E3). Both fixed in the HW1 patches. |
| gate checks, final (throwaway local commits, never pushed): HW1 alone, and HW1+HW2 | `b02_gates.validate` True; `test_b02_gates` 132 OK; `package_gate self-test` 471/0; `package_gate show B02:exit B03:admission` same as canonical (both PASS) |
| **final full `tests/postgres.py` on the final files** | **exit 0** (2026-12-10 23:47 UTC). Every B03 key passes, including `b03_hw1_postgres` and `b03_hw2_postgres`. K-3 violations []; 066 changed only `pol.typed_definition_admission(p_family text)`. sim functions 0. FK 0/684. `b02_gates.validate` on this receipt returns True, in the throwaway worktree with byte-identical files. Evidence: `reports/evidence/HW2_FULL_RUN.json`. |

Not run here:
- `npm run typecheck` / `npm test` (`tools/verify.py`): no TypeScript or web file is changed.
- Hosted CI: not allowed by the instruction.

## Open for MC04 / Lead

These are bundled in the final report:
1. **formula_version_ref manifest values.** `readiness_rules`, `supported_profile_pack_versions`, `constraint_spec` and `runtime_compute_limits` are not in the source, and `model_input_schema` is prose only (TR-02).
2. **TR-03 metric definition.** The formula_ref / METRIC_COVERAGE schema is absent (`parameter_schema` null), and the RPT_SOURCE_MANIFEST producer is missing.
3. **C/299** RULE_DEFINITION_DOCUMENT / RULE_DEFINITION_INTENT pair recovery.
4. **Evaluator choices.** Confirm the reason-code enumeration, the AVAILABLE/PARTIAL rule and duplicate handling.
5. **Reviewers.** The independent non-author reviewer, and the qualified stock/food-safety and accounting reviewer.
6. **Lead review of the gate and suite changes:**
   - the chained K-3 handover in `tools/b02_gates.py`;
   - the one-name H09 exception in the configuration-engine suite;
   - the support-table entry with its mc04_review mark;
   - the capability census re-pin.
7. **UNIT interpretations** (held families): the chain-bound envelope, `entity_id`, and the key pattern.
8. **TR-07** interface clauses.
9. **TR-08:** exact-head CI and the MC04 combined readback.
