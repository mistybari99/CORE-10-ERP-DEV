# B03 held work: status

- Branch: `b03/held-work`. Current base: canonical `ccr-8b686ba2-vitt45` at `565850d` (HW1 065 = PR57 `68f0824`, HW2 066 = PR58 `565850d`, both merged), merged one way into this branch (`1cf7baa`).
- Builder: the B03 held-work thread (not the Lead).
- Rules followed: no PR, no merge, no CI dispatch, no hosted action, no credentials, synthetic data only, Drive read-only.
- Shared files are delivered **only** as handoff patches under `b03/held-work/handoff/<item>/`. They were changed locally to run the suite and never committed.
- Migration numbers and slice names (HW3 = 067) are **provisional**; the Lead assigns the final ones (B04 S1-S3 are planned at 067-069).

## Current instruction: MC04 final ruling is on Drive (Owner 2026-12-11, second message)

The ruling `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (record MC04-FINAL-B03EXIT-B04-20261211, Drive `1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI`) was published after the HW3 checks and read in full. It supersedes the combined ruling's s5.4 global block and orders TR-A (manifest + pair + registry), TR-B (RPT source / cursor), TR-C (SIM / preview / commit), TR-D (INV interface, B04).

Plan on this branch (numbers provisional): **HW4 = TR-A (068)**, **HW5 = TR-B (069)**, **HW6 = TR-C (070)**. TR-D / TR-07 needs B04 INV T207 (ordering, not this thread). R1 parts use clearly labelled synthetic role-holders (SYNTHETIC_ACCEPTANCE, NOT QUALIFIED / NOT OPERATIONAL); REAL-ONLY parts stay HELD with their OA reason (OA-R1 qualified reviewer, OA-R5 real data, OA-R7 legal values).

### HW4 (provisional 068): TR-A — checkpoint

| Step | Result |
|---|---|
| fail-first: HW4 suite on a fresh DB 001-067 | FAIL as expected (HW4-00..07: functions missing) |
| HW4 suite on a fresh DB 001-068 | PASS (HW4-00..07, tr02_definition, setup_mode, setup_route) |
| neighbours changed by 068 | s1 S1-11, hw1, hw2, hw3 (RULE_DEFINITION pair native; formula_version_ref admitted): updated, each PASS |
| **full `tests/postgres.py`**, HW3 + HW4 + all patches | **exit 0** (2026-12-11 18:06 UTC). Every B03 key passes incl. `b03_hw4_postgres`. K-3 violations []. FK 0/684. Evidence: `reports/evidence/HW4_FULL_RUN.json` |
| gates (throwaway local worktree commit, never pushed) | `validate` True; `test_b02_gates` 132 OK; `package_gate self-test` 471/0; B02:exit / B03:admission PASS / PASS, held_items 84 |
| patch check | the eight HW4 patches apply on the HW3-patched base and reproduce the tested files byte for byte |

TR-01 and TR-02: **SYNTHETIC_RUNTIME_VERIFIED locally** (pending the Lead's independent review and exact-head CI; R1 = SYNTHETIC_ACCEPTANCE only). Details: `handoff/HW4/NOTES.md`, `reports/TR_STATUS.md`.

### HW5 (provisional 069): TR-B — checkpoint

| Step | Result |
|---|---|
| fail-first: HW5 suite on a fresh DB 001-068 | FAIL as expected (HW5-01 fails, then fatal: functions missing) |
| HW5 suite on a fresh DB 001-069 | PASS (HW5-01..07, setup_mode, setup_route, setup_sources) |
| neighbours changed by 069 | s1 S1-07, s1r R-01/02/04/07/08, hw1, hw2, hw3, hw4 (formula_ref admitted; the RPT producers exist): updated, each PASS |
| first gate pass | two findings, fixed: the C/74 writer renamed `api.refresh_scoped_projection` (059's dynamic DDL names the bare `refresh_projection`; the K-3 gate reads a bare name in every schema); a K-3 reason reworded so E3 does not count it as a HELD item. The FK pin moves 0/684 -> 0/685 (069 adds one FK) |
| **full `tests/postgres.py`**, HW3 + HW4 + HW5 + all patches, after the fixes | **exit 0** (2026-12-11T18:47Z UTC). Every B03 key passes incl. `b03_hw5_postgres`. K-3 violations []. FK 0/685. Evidence: `reports/evidence/HW5_FULL_RUN.json` |
| gates (throwaway local worktree commit, never pushed) | `validate` True; `test_b02_gates` 132 OK; `package_gate self-test` 471/0; B02:exit / B03:admission PASS / PASS, held_items 84 |
| patch check | the nine HW5 patches apply on the HW4-patched base and reproduce the tested files byte for byte |

TR-03: **SYNTHETIC_RUNTIME_VERIFIED locally** (pending the Lead's independent review and exact-head CI; R1 = SYNTHETIC_ACCEPTANCE only; the mandatory-source values are a labelled SYNTHETIC default, the legal values are OA-R7). Details: `handoff/HW5/NOTES.md`, `reports/TR_STATUS.md`.

### HW6 (provisional 070): TR-C — checkpoint

| Step | Result |
|---|---|
| fail-first: HW6 suite on a fresh DB 001-069 | FAIL as expected (HW6-00..06: functions missing; the setup steps pass) |
| HW6 suite on a fresh DB 001-070 | PASS (HW6-00..06, setup_mode, setup_route, setup_definition) |
| neighbours changed by 070 | hw3 (HW3-04/05/R04/R05), hw2 (HW2-07), configuration-engine (R03, A01, E01, H09, K01): updated, each PASS; configuration-engine 77 tests: P 53, H 11, N 13 not run, failed [] |
| **full `tests/postgres.py`**, HW3..HW6 + all patches | **exit 0** (2026-12-11 18:47 UTC, mirror tree with the same files). Every B03 key passes incl. `b03_hw6_postgres`. K-3 violations []. FK 0/686. Evidence: `reports/evidence/HW6_FULL_RUN.json` |
| first gate pass | one finding, fixed: the configuration-engine `sim_inventory` pin (INSERT ACL + policy on the four sim tables, the new typed-subject FK) and the FK pin 0/686 were updated from the receipt |
| gates (throwaway local worktree commit, never pushed) | `validate` True; `test_b02_gates` 132 OK; `package_gate self-test` 471/0; B02:exit / B03:admission PASS / PASS, held_items 84 |
| patch check | the seven HW6 patches apply on the HW5-patched base and reproduce the tested files byte for byte |

TR-04, TR-05, TR-06: **SYNTHETIC_RUNTIME_VERIFIED locally** (pending the Lead's independent review and exact-head CI; R1 = SYNTHETIC_ACCEPTANCE only). C/8 outside a synthetic isolation context stays HELD (`TRACKING_SYNTHETIC_ONLY`). Residuals: the authority epoch is scope-local; everything runs at the synthetic tenant root (no separate BUSINESS_OR_SITE readiness scope); the consumed-preview refusal is defense in depth. Details: `handoff/HW6/NOTES.md`, `reports/TR_STATUS.md`.

### Where TR stands after HW6

TR-01..TR-06 are SYNTHETIC_RUNTIME_VERIFIED locally. **TR-07 is BLOCKED** by ordering: B04 INV T207 storage must be admitted first (ruling TR-07 / TR-D; not this thread). **TR-08 is OPEN**: exact-head CI and the independent non-author review belong to the Lead. REAL-ONLY parts stay HELD: OA-R1 (qualified reviewer), OA-R5 (real data, real profile / pack catalog), OA-R7 (legal values).

---

## Earlier instruction (HW3): Owner 2026-12-11, CR-OWNER-SYNTHETIC-COMPLETE-20261211

The rule is written in MC04's ruling `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (Drive 10_AGENT_WORK_REPORTS). Its values, schemas and evaluator choices drive TR-01..TR-08 to synthetic PASS; until it exists, step 4 applies: "prepare the code paths and tests that do not depend on the missing values."

Ruling checks (Drive, title and full-text search, and everything modified since 12:20Z):

| When (UTC) | Step | Result |
|---|---|---|
| ~12:24 | start, after the canonical sync | absent |
| ~12:36 | before the full run | absent (only the Lead's request doc 02:20Z and the Owner paste-ready doc 12:19Z exist; the latter says item 1 "is not applied before the MC04 ruling arrives; until then the combined ruling 2026-12-11 (incl. s5.4 TR) still binds") |
| ~12:39 | during the full run | absent |
| ~12:57 | after the full run and gates, before the commit | absent (new on Drive: a UI screenshots folder only) |

**Outcome: HW3 is built (step 4). No TR item is at synthetic PASS, and no hold is lifted, because the ruling that supplies the values has not arrived.** The stop reason is "truly blocked" on that ruling.

## HW3 (provisional 067): what was prepared

| Part | TR | State |
|---|---|---|
| Manifest plug point `pol.tracking_manifest_supplied()` (shipped `{}`), resolver, TR-02 document validator | TR-01 / TR-02 | IMPLEMENTED_LOCAL; resolver reports INCOMPLETE with exactly 6 missing fields |
| `formula_version_ref` wired into the 065 typed chain | TR-02 | IMPLEMENTED_LOCAL, **HELD** at the 066 admission point (unchanged text) |
| C/8 `api.enable_tracking` commit path, behind `pol.tracking_chain_admission` (returns the exact 055 hold) and `pol.tracking_mandatory_source` (shipped UNKNOWN) | TR-06 | IMPLEMENTED_LOCAL, **HELD** (shipped behaviour unchanged) |
| Synthetic rehearsal of the full chain (labelled stand-in values, synthetic reviewers SYNTHETIC_ACCEPTANCE), then restore and re-prove the holds | TR-02 / TR-05 / TR-06 | SYNTHETIC_RUNTIME_VERIFIED as a rehearsal only; **not an acceptance** |
| C/78, C/300 producers; T/366 snapshot | TR-03 / TR-04 | not built: the values/producers are missing, not code |

Details: `handoff/HW3/NOTES.md`; TR table: `reports/TR_STATUS.md`.

### HW3 test runs (local PG17 container, synthetic only)

| Run | Result |
|---|---|
| fail-first: HW3 suite on a fresh DB without 067 | FAIL as expected: HW3-01..05 fail (functions missing), then fatal |
| HW3 suite on a fresh DB, 001-067 | PASS, failed [] (HW3-01..05, R01..R05, setup_mode, setup_route) |
| HW1, HW2 and exit suites, each on its own fresh DB, 001-067 | PASS |
| configuration-engine suite with 067, before its patch | 2 expected failures: R03 (`pol.tracking_version:INSERT` is now a definer write) and H09 (`enable_tracking` now has an admission call). Fixed by `handoff/HW3/b02-configuration-engine.patch` |
| `tests.test_b02_gates` after the governance edit, before the fixture | 1 expected error (`checked_migrations` lacked 067). Fixed by `handoff/HW3/b02-fixture.patch` |
| **full `tests/postgres.py`**, HW3 + all HW3 patches | **exit 0** (2026-12-11 12:52 UTC). Every B03 key passes, including `b03_hw3_postgres`. K-3 violations []. FK 0/684. Evidence: `reports/evidence/HW3_FULL_RUN.json` |
| gates (throwaway local worktree commit with byte-identical files, never pushed) | `b02_gates.validate(receipt)` True; `test_b02_gates` 132 OK; `package_gate self-test` 471/0; `package_gate show B02:exit B03:admission` PASS/PASS, held_items 84, same as canonical `565850d` |
| patch check | the six HW3 patches apply cleanly on `565850d` and reproduce the tested files byte for byte |

Not run: `npm run typecheck` / `npm test` (no TypeScript or web file changed); hosted CI (not allowed).

## What MC04's ruling must give (one bundled question)

1. The six manifest values for `formula_version_ref`, or the instruction to make each a SYNTHETIC setting with a stated default: `model_input_schema`, `output_schema`, `readiness_rules`, `supported_profile_pack_versions`, `constraint_spec`, `runtime_compute_limits`.
2. Admission of `formula_version_ref`, and the decision on the C/299 RULE_DEFINITION pair (recover it, or synthetic fixture).
3. The mandatory posting/custody source for C/8 (which scopes/dimensions are MANDATORY).
4. TR-03: the formula_ref / METRIC_COVERAGE schema and the RPT_SOURCE_MANIFEST producer, or REAL-ONLY with an OA reason.
5. TR-04: the C/78 RunScenario and C/300 CreateImpactPreview producer schemas, and a provenance kind for preview evidence.
6. Confirmation of the HW2 evaluator choices (reason codes, AVAILABLE/PARTIAL rule, duplicates).
7. Which items are REAL-ONLY (they stay visibly HELD with their OA reason).

---

# Earlier record (HW1 / HW2, 2026-12-10)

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
