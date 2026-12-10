# B03 held work: status

- Branch: `b03/held-work`, from canonical `ccr-8b686ba2-vitt45` at `6927d0f`.
- Builder: the B03 held-work thread (not the Lead).
- Owner instruction: 2026-12-11.
- Rules followed: no PR, no merge, no CI dispatch, no hosted action, no credentials, synthetic data only.
- Shared files are delivered **only** as handoff patches under `b03/held-work/handoff/<item>/`. They were changed locally to run the suite and then restored.
- Migration numbers (065, 066) are **provisional**; the Lead assigns the final ones.

## Governing rulings (checked at the start and at each item boundary)

| Ruling | Where | Effect |
|---|---|---|
| MC04 Q1/Q2 ruling (19:53), Q-2 ACCEPT-MODIFIED | Drive 1RD7w8piDh-rrr5JO5PpPiGJCQ3gz9zgS4KfuJ4TkiFU | basis for item 1 |
| MC04 tracking ruling 2026-12-08 10:14, s7.2 TR-01..TR-08 | Drive 1rXInFhC9ohs5ET6yeDNuGQ9dK2WuXhzJiLzUVluhKco | basis for item 2 |
| **MC04 combined ruling `CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11`** | Drive 1SQycHZexcv0cUsH-LhPlMSm2laTR65WLMJYz2FfQtTY (10_AGENT_WORK_REPORTS) | **overrides**: s5.1 record `B03-PRE-B04-E2-TR`; s5.2 "do not register all by default"; s5.3 TR-02 needs `formula_version_ref`, not `formula_ref`; s5.4 TR checklist; s5.5 E1C is not a B04 prerequisite |

The combined ruling was **not** present when item 1 started. It was found at the item 1 → 2 boundary check and applied to item 1 before item 1 was committed.

## Items

| Item | Status | Evidence |
|---|---|---|
| 1. E-2 family delta (HW1) | **READY_FOR_INTEGRATION**, shipped as a HELD registry/writer guard. All five families stay HELD per combined s5.2. Not integrated, not CI-verified, not reviewed, not admitted. | migration `065_b03_e2_family_delta.sql`; suite `tests/b03-hw1-postgres.mjs`; record `design/B03-PRE-B04-E2-TR.json`; `handoff/HW1/` |
| 2. TR-01..TR-08 (HW2) | see `reports/TR_STATUS.md` (item 2 section below) | migration `066` (provisional), suite `tests/b03-hw2-postgres.mjs`, `handoff/HW2/` |
| 3. E1C / RD-082 | **LEFT HELD** by the combined ruling s5.5 (not a B04 admission prerequisite). No code. | this file |

## Item 1 detail

- **Single admission point:** `pol.typed_definition_admission(family)` (immutable; definer-only). NULL would mean admitted; 065 admits nothing.
- **Callers:** C/301 `api.open_evidence_intent`, the C/278 request trigger `pol.require_native_request` and the definition trigger `pol.require_native_definition` all ask that one function.
- **Refusals:** each family is refused with 55000 `RULE_DEFINITION_FAMILY_NOT_ADMITTED` before any write, with its reason and re-entry text:
  - `formula_ref`: FORMULA_REF_SCHEMA_ABSENT (it is not the tracking `formula_version_ref`, combined s5.3);
  - TRADE_SCAN_SCHEME and TRADE_MEASUREMENT_METHOD: TYPED_FAMILY_CONSUMER_NOT_PROVEN (consumers C81/C84/C169 not built);
  - UNIT_AND_ALIASES and UNIT_ROLE_AND_PACKAGE: TYPED_FAMILY_CONSUMER_NOT_PROVEN (C032 not built).
- **Kept from the Q-2 design:** the exact schemas from the Master, the validators, the C/301 -> C/299 -> POL review -> C/278 chain and the K-3 handover. They are **proved by rehearsal only**: the suite replaces the admission function inside its own database, runs the whole chain, and restores the shipped function, which then refuses again.
- **C/299:** stays HELD in the canonical registry (the RULE_DEFINITION pair is not recovered, combined s5.3).
- **K-3:** migration 065 -> slice HW1. The governance patch chains the handover of `pol.require_native_request` (E -> F -> HW1) and adds F -> HW1 for `pol.require_native_definition`. `tools/b02_gates.py` accepts a list of handover steps (with a self-test).
- **Fail-first:**
  - The HW1 suite on 001–064 had every test FAIL.
  - The new HELD tests also failed on the first version of 065 (families open): HW1-00, HW1-03, HW1-R00 and HW1-13.
  - With the final 065, the suite PASSes.
- **Shared re-pin:** `tests/b02-capability-method-postgres.mjs` pinned a census of 6 definer-owned functions. Migration 065 adds the typed overloads of `api.request_method_definition` and `api.register_method_definition`, so the census is now 8 and the app-writer list has two more names. That is a handoff patch, in the same way as the Lead's earlier G/H re-pins.

### Item 1 test runs (local PG17 container, synthetic only)

| Run | Result |
|---|---|
| `tests/b03-hw1-postgres.mjs` on a fresh DB (001–065) | PASS, 18 cases, failed [] |
| canonical `tests/b03-s1-postgres.mjs` unchanged on a fresh DB (001–065) | PASS, failed [] |
| full `tests/postgres.py`, attempt 1 | FAIL in the shared `b02-capability-method` census (6 vs 8). Fixed by the re-pin patch. |
| full `tests/postgres.py`, attempt 2 | **exit 0**. All B03 keys pass, including `b03_hw1_postgres`. K-3 violations []. FK `0/684`. `b02_gates.validate` returns True; `test_b02_gates` 132 OK. |

## Open for MC04 / Lead (bundled in the final report)

See `reports/TR_STATUS.md` and the final report. In short:
- the formula_ref schema is absent;
- four formula_version_ref manifest values are not in the source;
- the TR-03 metric definition is missing;
- C/299 RULE_DEFINITION pair recovery;
- the independent and qualified reviewers;
- the chained-handover gate change;
- the UNIT chain-bound interpretations;
- the TR-07 clauses;
- TR-08 CI and the MC04 readback.
