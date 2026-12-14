# B03 held work: status

## M009 projection integrity · 14 December 2026

Draft #72, code at `778fd04`. PostgreSQL 17.12 recorded 19 passes including setup and restore, with four mandatory groups still NOT_RUN. The 071 upgrade and reapplication preserved all four outputs. [Failing cases](evidence/M009/freshness/red-final.log) · [ambiguous sequence](evidence/M009/freshness/red-tie.log) · [passing rerun](evidence/M009/freshness/consistency.log) · [remaining review](../handoff/TR-002A/NOTES.md#m009-projection-integrity--14-december-2026). Local synthetic evidence only.

## MC06 M009 · CODEX_LOCAL · 2026-12-14

M009 original-writer follow-up on draft #72. Nine reporting-suite passes, four mandatory NOT_RUN groups, prior scoped policy positive HELD. [Crosswalk and reproduction](../handoff/TR-002A/NOTES.md#mc06-m009--codex_local--14-december-2026) · [logs](evidence/M009). Partial local evidence only. Next independent task is M010.

## G-TR-02 / TR-002A · G-TR-02A maintenance · CODEX_LOCAL partial

**Author pre-check** · PASS before implementation. One worktree and one writer, no independent review. Clean lane checkpoint `b03/held-work` at `b806c4f966846906dfa45f07263edcfd6077a8e9`. Both `git merge-base --is-ancestor b806c4f966846906dfa45f07263edcfd6077a8e9 HEAD` and `git merge-base --is-ancestor 47400cdc2efbb03c326014ff2f7f437392358d7e HEAD` exited 0. STATUS exists and the active goal matches. [Fresh rootless preflight](evidence/TR-002A/preflight.log) passed with UID 1000, PG 17.12, SQL postgres, 170012, no TCP, socket 0700, answer 21 and clean removal.

**FROM_MASTER** · [Pinned release](../design/mc04/TR-002A.md), STATUS, DECISIONS, HW5 and TR-001 handoffs inspected. HW3–6 then TR-001 applied in an isolated copy. All 19 TR-001 pins matched. Latest migration 071. 069 C/74 replay and C/190 decode stored bytes without qualifying the full 011/058 evidence chain. Preserve their wires, exact 051 proof, synthetic marker, 069 pinned metric/cutoff, idempotency and empty-result semantics. TR-001-04-positive stays held.

**MC04_CORRECTION** · MC04-TR002A-01…05. Fail first against 071, then add provisional 072, a new native suite, lane evidence and handoff patches. No shared file edits in this checkout, prior migration rewrite, simulation or stock changes. TR-002B/C and later work are queued.

**Local delivery for MC04 review** · The Owner narrowed G-TR-02A to reporting integrity and ordinary synthetic checks. Full G-TR-02 remains open. [Decisions](DECISIONS.md) and [handoff](../handoff/TR-002A/NOTES.md) include the exact commands, outcomes and review boundaries.

| Work | Local evidence |
| --- | --- |
| C/190 latest read and C/74 original replay | [Fail-first through 071](evidence/TR-002A/red.log) exited 1 for the missing validator. [Native 072 run](evidence/TR-002A/ordinary.log) exited 0 with five reporting and three setup checks passed, four groups NOT_RUN. |
| 071 history → 072 → reapplication | [Upgrade](evidence/TR-002A/history.log) exited 0. One COMPLETE, two PARTIAL and one UNKNOWN output matched. The combined checksum over 11 tables stayed identical. FK 0/686. |
| Ownership and build checks | First [K-3 finding](evidence/TR-002A/k3-first.log) corrected in the handoff. [K-3 rerun](evidence/TR-002A/k3.log) exited 0, two changed routines and no violations. [Syntax, typecheck and two selected contract tests](evidence/TR-002A/checks.log) exited 0. |

**Author post-check** · `git diff --cached --check` and the local scope and evidence comparison exited 0. The 17 paths contain one forward migration, one synthetic suite, the lane spec, reports, logs and handoff only. The staged SQL, test, upgrade driver and K-3 patch matched the tested copy. The C/74 writer from its cursor lock onward matched 069 byte for byte. No existing grant or policy edits. All logged private clusters removed. The base, goal blob and local canonical reference were unchanged. No independent review claimed.

**Pending authorized review** · Stored-history fault cases, post-wait and current authority, copied marker, concurrent operations, restricted restore, ACL/RLS, complete dependent regressions and gate integration. Full Docker/provider and exact-head CI remain Lead-owned. No amendment to the held policy parent or queued stages. This local checkpoint has no hosted PR or merge.

## G-TR-01 / TR-001 · CODEX_LOCAL

**Author pre-check before implementation** · PASS at `06e9542542a645bdc1424b4f6d65d95d1707e412`, clean checkout of `b03/held-work`. No independent checker used. One local worktree, handover WIP none. In order, `git merge-base --is-ancestor e5812c445fa23e10cdc5d0eeaa50fdd690082a5b HEAD` and `test -f b03/held-work/reports/STATUS.md` exited 0. MC04-ENV-ROOTLESS-r1 passed under UID 1000 (private PG 17.12, no TCP, socket 0700, SQL postgres / 170012 / 21, clean stop and removal). See [preflight](evidence/TR-001/preflight.log).

**FROM_MASTER** · Read [pinned task](../design/mc04/TR-001.md), STATUS, TR_STATUS, TR-07_INTERFACE and HW3–6 handoffs. Last migration 070. The ordered patch stack in a mirror matched the HW6 input hashes. Original HW6 and HW3 passed through 070 (exit 0). HW4–6 prior evidence remains historical. Migration 051 uses the shared barrier, leaf-only ALLOW and ancestor DENY. Preserve 055 selector and interval constraints, 066 formula, 069 mandatory default, 070 C/78, C/300 and C/8 signatures, payloads, receipt hashes, 15-minute TTL, COMPLETE-only, expected versions and one use. The 031 policy membership check and 051 tenant-root membership rule require a real below-root parent probe.

**MC04_CORRECTION** · TR-AUTH-SCOPE-r1. Test MC04-TR001-01…06 against 070 first, then add provisional 071 and run native regressions. Write set limited to the forward migration, new Node suite, this lane's spec, reports, evidence and TR-001 handoff patches. No shared edits in this checkout. Canonical, inventory, TR-002 and later stages excluded.

### Stage checkpoints · TR-001

[Decisions and held dependency](DECISIONS.md) · [TR-001 handoff with all commands, exit codes and case evidence](../handoff/TR-001/NOTES.md). The older handover below records prior work.

| Stage | Command on a disposable patched copy | Exit and evidence |
| --- | --- | --- |
| Before 071 | `python3 -B ../native.py tr001` | 1 [expected failures](evidence/TR-001/red.log). 070 allowed an unpinned commit, a membership-stale commit and unknown mandatory REQUIRED. |
| First regression | `python3 -B ../native.py tr001 hw6 hw3 config` | 1 [HW6-05, HW3-R04 and H09](evidence/TR-001/regression-red.log). Repaired fixture assumptions through handoff patches. |
| A · scope and authority freshness | `python3 -B b03/held-work/handoff/TR-001/native.py tr001` | 0 [14 PASS, 1 NOT_RUN](evidence/TR-001/stage-A.log), including setup and the restricted restore probe. |
| B · new databases through 071 | `python3 -B b03/held-work/handoff/TR-001/native.py hw4 hw5 hw6 tr001` | 0 [HW4 11 PASS, HW5 10 PASS, HW6 10 PASS, TR-001 14 PASS and 1 NOT_RUN](evidence/TR-001/stage-B.log). G03_39 PARTIAL 2/1/1, share 1/2, zero effects. |
| Dependencies | `python3 -B b03/held-work/handoff/TR-001/native.py k3 hw3 config` | 0 [K-3 violations empty, HW3 12 PASS, config 53 P and 11 H passed, 13 previous N NOT_RUN](evidence/TR-001/dependent.log). |

[Typecheck, npm tests and package gate](evidence/TR-001/checks.log) all exited 0 with 101 tests and 471 gate cases passing. [B02 gate tests](evidence/TR-001/gates.log) exited 0, 132 OK. [Cross-check](evidence/TR-001/crosscheck.log) matched runtime case and re-entry maps to the patched gate and fixture and rejected five changed receipts.

**HELD** · Only new NOT_RUN is `MC04-TR001-04-positive`. Native BUSINESS and SITE creation and C/78 succeeded. The 031 review contract and 051 root-membership rule leave no qualified exact-scope policy parent. The actual registration and root-policy substitution probes failed closed at both scopes. Positive T317 event reads require an approved scoped publication path. No TR-D readiness claim.

**Author post-check · CODEX_LOCAL** · PASS on the scoped index against `06e9542`. `git diff --cached --check` exited 0. Exact allow-list of 28 paths verified, including the eight handoff patches. The migration, suite, helper, patches and applied targets matched all 19 SHA-256 values in the [stack transcript](evidence/TR-001/stack.log). Corrected trailing context in the gate patch and repeated zero-fuzz application, byte comparison and receipt checks. No change to the tested gate. All logged private clusters removed. Restore preserved ownership, ACLs, RLS policy census, receipt and evidence data, FK 0/686 and committed effects 0/0/0/0. Goal blob and original refs intact. No shared runtime, runner, gate, fixture, workflow, credential, deployment or canonical change in the diff. No independent review, hosted action or full provider run by this author.

**Next** · Owner creates one scoped PR to `b03/held-work` and requests MC04 CHECK. Lead retains integration, independent review and exact-head Docker/provider CI (DEFERRED_TO_LEAD). The next source-binding contract TR-002, actual INV T207 consumer and E2 are queued. TR-07 remains blocked and TR-08 open. R1–R7 stay held.

## HANDOVER (Owner 2026-12-12 01:15 Dhaka: Claude stops; ChatGPT (MC04) and Codex continue)

Written by the B03 held-work build thread (not the Lead). This thread does not write the Lead's Drive handoff doc: it is not the Lead, and it holds Drive read-only.

**State at handover**
- Branch `b03/held-work`, last commit `08798f7` (pushed; working tree clean). No PR, no merge, no CI run was started by this thread, so there is no CI run id to report. No hosted action.
- Base: canonical `ccr-8b686ba2-vitt45` at `565850d` (HW1 065 = PR57, HW2 066 = PR58, both merged), merged one way into this branch (`1cf7baa`).

**Done (each: fail-first, suite PASS, full `tests/postgres.py` exit 0, gates PASS, patches verified byte for byte)**

| Slice | Migration (PROVISIONAL) | Commit | What | Status |
|---|---|---|---|---|
| HW3 | `067_b03_hw3_tracking_chain_prep.sql` | `5c3f3da`, `0ac4a20` | tracking chain prepared behind its holds | IMPLEMENTED_LOCAL |
| HW4 | `068_b03_hw4_tr_a_registration.sql` | `d7ac936` | TR-A: TR-01 manifest supplement, TR-02 formula_version_ref registration | SYNTHETIC_RUNTIME_VERIFIED locally |
| HW5 | `069_b03_hw5_tr_b_rpt.sql` | `aa63b9e` | TR-B: TR-03 formula_ref METRIC_COVERAGE, C/192, C/75, C/74 (`api.refresh_scoped_projection`), C/190 | SYNTHETIC_RUNTIME_VERIFIED locally |
| HW6 | `070_b03_hw6_tr_c_preview_commit.sql` | `08798f7` | TR-C: TR-04 C/78 + C/300, TR-05 G03_39 A/B/C, TR-06 C/8 commit (synthetic only) | SYNTHETIC_RUNTIME_VERIFIED locally |

"SYNTHETIC_RUNTIME_VERIFIED locally" = local PG17, synthetic data only, before independent review and exact-head CI. R1 reviewers are synthetic role-holders (SYNTHETIC_ACCEPTANCE, NOT QUALIFIED / NOT OPERATIONAL).

**In progress / WIP:** none. Nothing uncommitted.

**Not done, and why**
- TR-07: BLOCKED by ordering. B04 INV T207 storage must be admitted first (ruling TR-07 / TR-D). Not this thread.
- TR-08: OPEN. Exact-head CI and an independent non-author review. These belong to the Lead.
- REAL-ONLY, HELD: OA-R1 (qualified stock / food-safety / accounting reviewer), OA-R5 (real business data, real profile / pack catalog), OA-R7 (legally authoritative values; HW5 uses a labelled SYNTHETIC mandatory-source default).

**Exact next step (Lead / integrator)**
1. Decide the final migration numbers. **Conflict:** B04 S1-S3 are planned at 067-069, and this branch uses 067-070 provisionally. Renaming a migration changes the names in `governance/B02.json` K-3 `migrations`, the CI allow-list, `tests/postgres.py` (suite list only), the fixture `checked_migrations` / `changed` keys, and the `[0NN]` notes in the suites. If the numbers change, re-run the full suite, then regenerate the fixture from the new receipt.
2. On canonical `565850d`, take the commits above (or merge `b03/held-work`), then apply the shared-file patches **in this order**, each folder's patches in the order of its NOTES table:
   - `handoff/HW3/`: governance-k3, tests-postgres, b02-gates, b02-configuration-engine, ci-allowlist, b02-fixture
   - `handoff/HW4/`: governance-k3, tests-postgres, b02-gates, ci-allowlist, b02-fixture, b03-s1, b03-hw1, b03-hw2
   - `handoff/HW5/`: governance-k3, tests-postgres, b02-gates, ci-allowlist, b02-fixture, b03-s1, b03-s1r, b03-hw1, b03-hw2
   - `handoff/HW6/`: governance-k3, tests-postgres, b02-gates, ci-allowlist, b02-fixture, b02-configuration-engine, b03-hw2

   Apply them with `patch -p1 < <file>`. Each patch is made against the state left by the previous ones; they were checked to apply cleanly and reproduce the tested files byte for byte.
3. Run the full suite and the gates (below), then an independent non-author review, then exact-head CI (TR-08).

**How to run the tests**
- Full: `python3 tests/postgres.py > receipt.json` (needs Docker and the local PG17 image; takes about 15-40 minutes; exit 0 expected). Every B03 key `b03_<slice>_postgres` must be `pass`, `function_ownership.violations` must be `[]`, and FK must be `0/686` after HW6.
- One suite: on a database migrated through the whole chain, run `node tests/b03-hw6-postgres.mjs local <unix-socket-dir> <db>`. The same form works for hw3, hw4 and hw5.
- Gates, on a commit holding the patched files:
  - `python3 -c "import json,sys; sys.path.insert(0,'tools'); import b02_gates as g; print(g.validate(json.load(open('receipt.json'))))"`
  - `python3 -m unittest tests.test_b02_gates` (132 OK)
  - `python3 tools/package_gate.py self-test` (471 cases, 0 failed)
  - `python3 tools/package_gate.py show B02:exit B03:admission` (PASS / PASS, held_items 84)
- Fixture: insert the new keys as text, keeping the file's original layout. Do not re-dump the whole file with `json.dumps`, because that rewrites its layout. See the HW4-HW6 `b02-fixture.patch` files for the exact shape.
- Evidence: `reports/evidence/HW{3,4,5,6}_FULL_RUN.json`.

**Open questions for MC04 / the Lead**
1. Final migration numbers, and their order against B04 S1-S3 (see the conflict above).
2. Accept or refine the disclosed HW6 residuals:
   - the authority epoch is scope-local;
   - everything runs at the synthetic tenant root, with no separate BUSINESS_OR_SITE readiness scope;
   - the consumed-preview refusal is defense in depth.
3. When TR-07 can start: B04 INV T207 admission.
4. Who supplies the REAL-ONLY items: OA-R1, OA-R5 and OA-R7.

---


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
