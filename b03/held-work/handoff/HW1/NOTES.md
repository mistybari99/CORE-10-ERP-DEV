# HW1 handoff: E-2 family delta (registry and writer guard, all families HELD)

Branch `b03/held-work`, base canonical `6927d0f` (`ccr-8b686ba2-vitt45`). Builder: the B03 held-work thread, not the Lead.
The migration number 065 and the slice name HW1 are provisional. The Lead assigns the final number and slice letter.

## What ships on the branch (non-shared files, committed)

| File | What it is |
|---|---|
| `migrations/065_b03_e2_family_delta.sql` | E-2 registry and writer guard: exact source pins, schema validators, handler, the C/301 -> C/299 -> POL review -> C/278 chain for the typed families, and the single admission point `pol.typed_definition_admission`. **065 admits no family.** |
| `tests/b03-hw1-postgres.mjs` | Suite, receipt key `b03_hw1_postgres`, 18 cases (product state + clearly labelled re-entry rehearsal) |
| `b03/held-work/design/B03-PRE-B04-E2-TR.json` | Foundation-style re-entry record (local ID, combined ruling s5.1) |

## Ruling basis

- MC04 Q1/Q2 ruling (19:53), Q-2 ACCEPT-MODIFIED: the five-family whitelist, the native chain and the K-3 handover.
- MC04 combined ruling `MC04-COMBINED-B03EXIT-B04-20261211` s5.2: "Do not register all by default." Each family is eligible only after its schema, version, handler **and consumer** proof. B04 needs only the TR-qualified subset. Each unneeded or unproved family stays HELD with its exact due trigger.
- No consumer of any of the five families is proven, and TR does not need them (TR-02 needs `formula_version_ref`, s5.3). So every family is HELD.

| Family | Hold | Due trigger (re-entry) |
|---|---|---|
| formula_ref | FORMULA_REF_SCHEMA_ABSENT | the exact AP06-D2 schema (the Master `report.metric` record has `parameter_schema` null) and a proven RPT metric consumer |
| TRADE_SCAN_SCHEME | TYPED_FAMILY_CONSUMER_NOT_PROVEN | the first selected C81/C84/C169 branch that uses it |
| TRADE_MEASUREMENT_METHOD | TYPED_FAMILY_CONSUMER_NOT_PROVEN | the first selected C81/C84/C169 measured branch |
| UNIT_AND_ALIASES | TYPED_FAMILY_CONSUMER_NOT_PROVEN | C032, the first measured unit consumer (B04 first measured use) |
| UNIT_ROLE_AND_PACKAGE | TYPED_FAMILY_CONSUMER_NOT_PROVEN | C032, the pack/variant measured consumer |

Admitting one family later means one forward migration that replaces `pol.typed_definition_admission` for that family alone, with its consumer proof and failing tests first. That migration's slice needs a K-3 `may_replace` entry for the function.

## Tests (run locally on PG17, synthetic only)

- **Fail first, run 1.** On migrations 001-064, every HW1 case failed; only the setup cases passed.
- **Fail first, run 2.** On the earlier 065 draft, which opened the four families, HW1-00, HW1-03, HW1-R00 and HW1-13 failed.
- **Green.** On 001-065, all 18 HW1 cases pass.
- **Canonical S1 suite.** `tests/b03-s1-postgres.mjs` passes **unchanged** on 001-065: its S1-07 holds still hold.
- **Product-state cases:** HW1-00, HW1-01, HW1-02, HW1-03, HW1-12 and HW1-13.
- **Re-entry rehearsal cases:** HW1-R00 and HW1-R03..R11. Only in the disposable suite database, the owner replaces the admission function and proves the prepared chain end to end, exactly as a later forward migration would. HW1-13 then restores the shipped function and proves the holds again. **The rehearsal is technical evidence of the handler, not admission or product acceptance.**
- **Full suite, attempt 1:** `tests/postgres.py` with the patches applied **failed** in the shared `tests/b02-capability-method-postgres.mjs` census. It pins 6 definer-owned functions, but 065 adds the typed overloads of `api.request_method_definition` and `api.register_method_definition`, so the count is now 8. Fixed by the re-pin patch below. This is the same kind of re-pin as the Lead's G/H integration re-pins.
- **Full suite, attempt 2:** `tests/postgres.py` exits 0 with every patch below applied (2026-12-10 22:43 UTC, local PG17 container).
  - Every B03 key passes, including `b03_hw1_postgres`; `b03_s1r_not_run` is unchanged from canonical.
  - K-3: `function_ownership.violations` is `[]`; 065 changed `api.open_evidence_intent(...)`, `pol.require_native_definition()`, `pol.require_native_request()` and `pol.valid_definition_family(...)`.
  - FK pin: `0/684` (+5 at 065).
- **Gate checks, corrected after the item 1 push.** The first "validate True" (recorded in the item 1 commit `0ea01b7`) was **incomplete**. The support-table check and the package gate read **git HEAD**, and 065 was not yet committed when they ran. With 065 committed they found two real gaps, now fixed in these patches:
  1. `pol.typed_definition_command` was in neither the Master tables nor `governance/storage-sources.json` support_tables. Fixed by the new `storage-sources-support-table.patch`, with an mc04_review mark like 053's `pol.method_definition_command`.
  2. Package gate B02 exit E3: the two new handover reasons contained the word "HELD", so the gate counted them as HELD items without a re-entry record. Fixed by rewording them; the meaning is unchanged.
- **Gate checks, final.** Run in a throwaway local worktree: `0ea01b7` + exactly these HW1 patches, committed locally as a temporary commit, never pushed, then deleted.
  - `b02_gates.validate(receipt)` returns True;
  - `test_b02_gates`: 132 OK;
  - `package_gate.py self-test`: 471 cases, 0 failed;
  - `package_gate.py show B02:exit B03:admission` gives the **same output as canonical 6927d0f** (B02 exit PASS, B03 admission PASS).
- **Evidence scope.** The full run above used the earlier reason text and did not have the storage-sources patch. `tests/storage_contracts.py` reads storage-sources, so the final full run (HW1+HW2, in `reports/STATUS.md`) covers the final files.

## Shared-file patches (apply in this order, against 6927d0f)

| Patch | File | Change |
|---|---|---|
| `governance-k3.patch` | `governance/B02.json` | K-3: `065: HW1`. The handover of `pol.require_native_request` becomes a chain (E -> F, F -> HW1). New handover `pol.require_native_definition` F -> HW1. `may_replace.HW1` lists the six functions. The reasons cite the 19:53 Q-2 ruling, the combined ruling s5.2 and B03-PRE-B04-E2-TR. |
| `storage-sources-support-table.patch` | `governance/storage-sources.json` | support_tables: `pol.typed_definition_command` (065 line 578, package B03, writers = the typed overloads, test `tests/b03-hw1-postgres.mjs`, mc04_review mark). count 61 -> 62, mc04_review_count 34 -> 35. |
| `b02-gates-k3-chain.patch` | `tools/b02_gates.py` | A handover may be a list of at least two chained `{from, to, reason}` steps. Each step must go from an earlier slice to a later one, and the chain's slices must be exactly the listing slices, each once. Self-test cases are added: one accepted chain, six refused chains. FK pin comment `0/684` (+5 at 065). Capability census pin `_eq(8)` and the overload names. **This is a gate change: it needs Lead review.** |
| `b02-fixture.patch` | `tests/fixtures/b02_receipt_valid.json` | `function_ownership`: 065 added to `checked_migrations` and to `changed` (the four signatures above). FK pin `0/684`. Capability census re-pin (8, overload names). |
| `tests-postgres.patch` | `tests/postgres.py` | Adds `('hw1', 'tests/b03-hw1-postgres.mjs')` to the B03 suite loop. |
| `ci-allowlist.patch` | `.github/workflows/b01.yml` | Adds the exact paths `migrations/065_b03_e2_family_delta.sql` and `tests/b03-hw1-postgres.mjs`, plus a comment naming the ruling. No wildcard. |
| `b02-capability-census-repin.patch` | `tests/b02-capability-method-postgres.mjs` | Re-pin: `api_functions_owned_by_definer` 6 -> 8, and the app-writer list gains the two overload names. The matching pin in `tools/b02_gates.py` and in the fixture is part of the two patches above. |

There is no B03 S1 suite patch: the canonical S1 suite passes as it is.

Every patch was checked by applying it to a clean `6927d0f` worktree: the result is byte-identical to the validated HW1 files. The patches are plain unified diffs, applied with `git apply`.

## Open points for review

1. **Chain-bound envelope (UNIT families).** A document is the UNIT_PUBLISH request without its seven chain-bound fields. The chain binds them, and the full request is validated against the exact schema at request time and again at register time.
2. **Identity.** `entity_id` = `unit_id` (UNIT_AND_ALIASES) and `item_id` (UNIT_ROLE_AND_PACKAGE).
3. **Definition key pattern.** `^[A-Za-z0-9_.:-]{1,150}$` is narrower than the Master schema.
4. **Gate change.** The chained-handover change in `tools/b02_gates.py` is a gate change and needs the Lead's review.
