# CORE 10 UI thread — status (branch `ui/workspace`)

## MC07 · migration 104 · stale page recovery · 16 December 2026 Dhaka

[Correction and fresh acceptance](MC07/104/README.md) on `d09b13b4795b20832e744fd44098007c7579e7be` extends the combined candidate without reapplying the earlier PRs. Reconstructed against #91 at `844a0f6`. All six UI items are ready for independent review. Exact-head qualification and integration stay with the active Lead.

## MC07 · W4 / 0010 · combined #67 and #86 · 16 December 2026 Dhaka

The [six corrections and test evidence](MC07/README.md) cover the existing UI scope on `240a588`. Implementation `4ca872846115bb8766ee5855bdd151ca6af4aa70` and final read alert `874b9e3c919c2e486cfb9ddef61e30745891bc40` are on `codex/mc07-ui-integration`. The [handoff](../handoff/MC07/README.md) reconstructs the separate numbered candidate on `9760520` after the #89 release tooling change. Lead 4 owns integration. All six findings await independent acceptance and applicable exact-head CI. Both package exits remain open. No release or activation.

## Q08_BOOKS_C231 · W4 author hand-back · CODEX_LOCAL · 2026-12-15

[Books contract and reproduction](../design/mc04/Q08-Books.md) · [preflight](Q08-Books/preflight.log) · [R02 C231](Q08-Books/source.log) · [test and image verification](Q08-Books/verification.log)

Author pre-check on clean `ui/workspace` base `240a588cf4b9e3258be822daf6a3756a7ec92feb` and verified rootless PG 17.12. The separate `codex/q08-books-c231` implementation is `6f9e26e6fec8a71e88b59166764ffe3962a45542` (tree `9fa7840c2b26daef3263ad62c67185e11ae0eb79`). Integrated testing used the four-file delta on a disposable archive of `92184ad294076a41c8a053e1d802e46a0ed7cd37`. The shared runner, release policy, registration, approval and publication rules are unchanged.

Before the fix [UB1-08](Q08-Books/red-browser.log) rendered 31 December at 7 PM in New York after publishing the approved 1 January plan. The [picker](Q08-Books/red-unit.log) printed a literal null in each language. Both errors are corrected. The [initial fixture run](Q08-Books/fixture-first.log) exposed the PostgreSQL driver's empty Result type and the registrar's missing-array refusal. We check the actual empty array length and assert both invalid registration refusals. The [first unit run](Q08-Books/coverage-first.log) caught a stale coverage manifest. Each candidate now generates and checks its own manifest. Failure logs retain the failed outputs with trailing blank-line spaces removed.

| Check and exact commands | Result |
| --- | --- |
| [Lane](Q08-Books/lane.log) and [Q08](Q08-Books/build.log) with npm run typecheck, npm test, coverage and build | Exit 0. 135/135 and 161/161 respectively. Shipped JS matches the source. |
| [Compatibility](Q08-Books/compatibility.log) on archived PR #67 head `dce902695a5ba999527391c0967e6af59873e21b` | Exit 0. Delta applies, 30 selected tests and all 159 passed including R01–R03. No write to that branch. |
| [Native](Q08-Books/native.log) UI-00, B04, B04-S1, S1 and S11 | Exit 0. 59 PASS. Retained F-09 and T-06 NOT_RUN for the held journal, actual spend and related producer paths. |
| [Browser regression](Q08-Books/regression-browser.log) UI-00, B04, B02-C/E and B03-A/B | Exit 0. 27 PASS including UE-06, time-bearing forms, layout and target sizes. |
| [Books](Q08-Books/books.log) and [clean repeat](Q08-Books/repeat.log) | Exit 0. UB1-06–08 twice on fresh clusters. One publication per run, exact plan, receipt, audit and four accounts. 18 day and layout checks per run. Restore equal including ACL, forced RLS and 1,381 validated foreign keys. Four supplemental Q08 checks passed using the actual RELEASED_ONLY route. |

**93 distinct cases passed and two stayed NOT_RUN** across the native and browser logs. The repeat is excluded. [Six workspace captures](../shots/Q08-Books) are synthetic UB1-08 candidate evidence for Control, with the viewport width in each filename. Existing gallery and earlier evidence are untouched.

Next is independent exact-head review. Lead retains the full Docker/provider suite, CI, integration and release gates. No hosted work, native producer admission, new journal posting, stock, transfer, purchase or receipt path, broader reviewer-role change or package exit. No remaining author edits planned.

## G-UI-02 · MC06-UI02-R03-20261215-01 · CODEX_LOCAL · 2026-12-15 Asia/Dhaka

Author pre-check matched [the R03 decision](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#issuecomment-7712284391) on `codex/g-ui-02` at `c17a55ab3e4ccfea93198515ff0bf156779fe60c`. A002 completed and released review custody. Existing W4 writer resumed this correction alone. [Live lane](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/240a588cf4b9e3258be822daf6a3756a7ec92feb/ui/design/mc04/GOAL.md) differs from the original `464408cd75b28519d9a420dd66f8802063372e0b` base only in GOAL.md. No rebase. [Rootless preflight](G-UI-02/r03-preflight.log), [source pins](G-UI-02/r03-source.log) and [decision](DECISIONS.md) cover C301 and the preserved R01/R02 scope.

| Check | Author result |
| --- | --- |
| Fail first | [Five unit failures](G-UI-02/r03-red-unit.log), [first Chromium failure](G-UI-02/r03-red-browser.log), [separate cases](G-UI-02/r03-red-zones.log), all exit 1 before the correction. New York 2027-03-14 02:30 and 2027-11-07 01:30 each sent a command and displayed a receipt. February 30 produced only the generic missing-field warning. |
| Client | [Focused](G-UI-02/r03-target.log) 27/27 including R01/R02, scheduled start, optional typed DATETIME, skipped date and half-hour shifts. [Typecheck, 156/156 tests and build](G-UI-02/r03-checks.log) passed. [Cumulative catalog](G-UI-02/r03-catalog.log) and [clean handoff](G-UI-02/r03-handoff.log) passed with 1,031 messages and 177/177 operations. |
| Browser | [Main](G-UI-02/r03-browser.log) and [shared callers](G-UI-02/r03-shared-browser.log) passed, 57 cases across 15 Chromium suites including B02-H and UE-06. Gap, overlap and invalid calendar × BN/ENG_BNG/EN had zero commands and receipts, with unchanged audit counts. Each of four valid controls stored the exact wire and UTC expiry once and replayed the original receipt without a second audit or effect. [Fresh captures](G-UI-02/r03-screens.log) checked 30 PNGs at five widths in scratch. Earlier screenshots and logs retained. |
| PostgreSQL | [Core and restore](G-UI-02/r03-pg.log) and [shared suites](G-UI-02/r03-shared-pg.log) passed 86 cases across 18 suites, including 058/059, UI-F1, negative, concurrency, restricted roles, RLS, ACL, FK and dump/restore checks. [Case counts](G-UI-02/r03-counts.log) exclude the capture rerun. The first index scan flagged three synthetic form UUIDs in the shared PG log. Consistent labels replace those values. [Rescan](G-UI-02/r03-scan.log) uses the unchanged scanner. |

Next is independent exact-head review on #67. The 059 group retains five NOT_RUN cases (CURRENT, LAGGING, drilldown, grant revocation and stale cursor). Combined producer, broader C190, C299, opening, reviewer-role and history holds remain. No B04 admission or hosted work. Lead retains Docker/provider, CI, integration and release. No workspace or canonical push.

## M007 · MC04-UI02-R02 · CODEX_LOCAL · 2026-12-14

Original G-UI-02 worktree and [open correction](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#pullrequestreview-6321688469) matched `249188329aa36a3f1a8fff7925ce8c647c820861` on `codex/g-ui-02`. Reviewed base `464408cd75b28519d9a420dd66f8802063372e0b`. [Live UI goal](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/c672a49dc64fe66de5bb036e5cf905353394df0e/ui/design/mc04/GOAL.md) keeps this correction on the same PR. [Source, boundaries and limits](DECISIONS.md). Prior commits and evidence preserved.

| Check | Result |
|---|---|
| Wire and display | [Fail-first](G-UI-02/r02-red.log) exit 1 for LOT, EXPIRY, SYNTH_DIM and malformed input. [Retest](G-UI-02/r02-target.log) exit 0, 19/19 including R01, exact native outputs through display and a nonzero sequence above JS safe integer precision. |
| Database | [Initial probe](G-UI-02/r02-instant.log) exit 1 identified the rounding at the maximum timestamp. [Rootless PG17.12](G-UI-02/r02-pg.log) exit 0 with measured limits, 059, UI-004 through UI-001, UI-00, UI-F1, ACL/RLS/FK and restore checks. Native 059 still answers UNKNOWN with no rows or writes. |
| UI and build | [Chromium](G-UI-02/r02-browser.log) exit 0 for UI-004, UI-003, B03-B including UE-06, B02-I, UI-002, B02-H and UI-00. [Checks](G-UI-02/r02-checks.log) and [clean handoff](G-UI-02/r02-handoff.log) exit 0 with 177/177 registered operations, typecheck, 152/152 tests and build. [Scan](G-UI-02/r02-scan.log) exit 0. |

Next is independent re-CHECK. Native combined 069 / TR-002A acceptance and five 059 producer cases remain NOT_RUN. No authority, migration, shared file, CI, release or prior screen change. Lead retains full provider, Docker and exact-head CI. No merge.

## G-UI-02 · PR #67 · MC04-UI02-R01 · CODEX_LOCAL · 2026-12-13

Author pre-check matched [the open MC04 review](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#pullrequestreview-6316517540), base `ui/workspace` at `464408cd75b28519d9a420dd66f8802063372e0b` and delivery head `add23f3b2ca6e7d0b17f4d09a6d35a6417f998fb`. Preserved both commits. [C190 decisions](DECISIONS.md) follow the wire facts supplied in the review. No other lane fetch, new writer, grant or migration.

| Check | Author evidence |
|---|---|
| MC04-UI004-03 | [Fail-first](G-UI-02/r01-red.log) exit 1 reproduced the three rejected shapes and the missing ratio checks. [First retest](G-UI-02/r01-parser.log) caught a Bengali term. [Final retest](G-UI-02/r01-parser-final.log) exit 0, 13/13 targeted checks including contradictory responses, BN, ENG_BNG and EN without fallback, missing counts, zero eligible and zero covered. |
| Native and restore | [059](G-UI-02/r01-native.log) and [restricted suites](G-UI-02/r01-pg.log) exit 0. Actual C190 still returns UNKNOWN / NO_METRIC_DEFINITION without writes. UI-004, UI-003, UI-002, UI-001, UI-00 and UI-F1 pass. Restores preserve ACLs, RLS, FKs and row digests. Both routes refuse a copied marker. |
| Browser | [Chromium](G-UI-02/r01-browser.log) exit 0 for UI-004, UI-003, B03-B including UE-06, B02-I, UI-002, B02-H and UI-00. UE-06 observed a native COMMITTED receipt with RESOLVED / SAME_OCCURRENCE. |
| Build and handoff | [Checks](G-UI-02/r01-checks.log) exit 0 for coverage 177/177, typecheck, 146/146 units and build. [Clean archive](G-UI-02/r01-handoff.log) with [updated patches](../handoff/UI-004/README.md) reproduced 1,030 messages byte for byte and passed all units. [Leak scan](G-UI-02/r01-scan.log) exit 0. |

No temporary edits to shared files remain. Native 069 / TR-002A positive acceptance is HELD and NOT_RUN until Lead supplies the combined tree. Five 059 producer scenarios remain NOT_RUN. Existing holds, full Docker/provider and exact-head CI gates are unchanged. Next is MC04 CHECK of the updated draft PR. No merge.

## G-UI-02 · UI-004 · CODEX_LOCAL · 2026-12-12

Author pre-check PASS. Started from `ui/workspace` at `464408cd75b28519d9a420dd66f8802063372e0b`. [Stage B spec](../design/mc04/UI-004.md) followed the local UI-003 checkpoint `91c907b2b9740e8b01b59f3926bd1d0d54c7ac0f`. Checked 059 C190, R-05/06, the UI-01/06/12 selected place and grant path, 055 lookup, native harness and UI-003 patches. Reused the [rootless preflight](G-UI-02/preflight.log). No 069 producer, new migration, writer or grant. [Decisions](DECISIONS.md) · [combined handoff](../handoff/UI-004/README.md) · [commands, outputs and exits](G-UI-02/).

| Acceptance | Local result |
|---|---|
| MC04-UI004-01 | [Native 059](G-UI-02/native-059.log) R-00 through R-08 pass. [Restricted C190](G-UI-02/pg-004.log) exit 0. Default 50 and bounds 1 and 500 match the native reply for the selected scope and key. UNKNOWN, NO_METRIC_DEFINITION, empty rows, null cursor and no persistent changes. |
| MC04-UI004-02 | [Red route](G-UI-02/red-unit-004.log) and [red PG](G-UI-02/red-pg-004.log) exit 1 before implementation. Missing or revoked grant, wrong tenant or scope, absent or copied DEMO marker, invalid key or size, cursor, extra scope and command key refused. [Combined PG and dump/restore](G-UI-02/regression-pg-004.log) exit 0 for UI-004, UI-003, UI-002, UI-001 and UI-00. Function privileges, forced RLS, table ACLs, FK validation and restored row digests match. |
| MC04-UI004-03 | [Route and parser](G-UI-02/route-004.log) exit 0. Unit coverage for UNKNOWN, HELD, PARTIAL, COMPLETE, missing function and malformed results. Positive 069 / TR-002A integration HELD. R-NOT-RUN preserves five producer-dependent cases. |
| MC04-UI004-04 | [Red browser](G-UI-02/red-browser-004.log) exit 1 before the screen. [Final Chromium](G-UI-02/browser-004-final.log) exit 0. One explicit read at a selected site, no invented count, receipt or success indicator. [15 screenshots](../shots/UI-004/) across BN, ENG_BNG and EN at 320, 360, 390, 411 and 1280 px with 44 px targets. |
| MC04-UI004-05 | [First unit run](G-UI-02/unit-004.log) flagged two Bengali terms. Corrected both labels. [Checks](G-UI-02/checks-004.log) exit 0 for locale generation, coverage 177/177 (104 held, 59 API gaps), typecheck, 137/137 units and build. [UI-F1](G-UI-02/runtime-004.log), [UE-06 and UI-001–003 browser regressions](G-UI-02/regression-004.log), [clean archive with cumulative patches](G-UI-02/handoff-004.log) and [leak scan](G-UI-02/scan-004.log) exit 0. |

Author post-check only. Both released stages complete locally. Temporary runtime, shared runner and generated catalog edits reversed. The only changes outside `ui/` are the workspace console adapter, route, client and their two unit suites. No canonical, deployment, workflow, shared authority, numbered migration or previous screenshot change.

Next is MC04 CHECK on the single delivery PR to `ui/workspace`. Lead owns full pinned Docker, provider and exact-head CI. The native helper does not run the container-dependent provider suite. C299, file handling, opening and other rule families, historical mode, reviewer-role matching and queued screens remain HELD. B04 remains NOT_RUN on this base without 077. No package exit or merge.

## G-UI-02 · UI-003 · CODEX_LOCAL · 2026-12-12

Author pre-check PASS on clean `ui/workspace` at `464408cd75b28519d9a420dd66f8802063372e0b`. Verified merged ancestor `d71277a27c63c787f3268b3d44b5c19a861d274c`, STATUS, active goal and [rootless PG17.12 preflight](G-UI-02/preflight.log). Reviewed G-UI-01, corrected UE-06, UI-F1, UI-002, UI-01/06/12, 011 and 058, the bound route, S1 and the UI harness. [Stage A spec](../design/mc04/UI-003.md) · [decisions](DECISIONS.md) · [handoff](../handoff/UI-003/README.md). One writer. No migration or new privilege. The provider, full Docker and CI checks remain with Lead.

| Acceptance | Local result |
|---|---|
| MC04-UI003-01 | [Native 058](G-UI-02/native-058.log) S1-00 through S1-14 pass. [Restricted route and restore](G-UI-02/pg-003-restore.log) exit 0. APPROVAL, method_version_ref and an explicit capability each produced one occurrence, intent, recorded receipt and audit. Same-key concurrent requests returned the same identifiers. Native hash matched. No committed effect. |
| MC04-UI003-02 | [Red unit](G-UI-02/red-unit-003.log) and [red PG](G-UI-02/red-pg-003.log) exit 1 before the route. Missing or copied marker, wrong tenant or scope, absent grant, invalid input, expired intent and held branches refused. Restored rows, owner census, ACLs, forced RLS and validated FKs match. |
| MC04-UI003-03 | [Red browser](G-UI-02/red-browser-003.log) exit 1 before the screen. [Chromium](G-UI-02/browser-003-final.log) exit 0 at a selected site. Confirmation, offline, missing facts, pending, duplicate submit and original receipt on retry after a lost response. [15 receipt screenshots](../shots/UI-003/) in BN, ENG_BNG and EN across 320, 360, 390, 411 and 1280 px with 44 px targets. |
| MC04-UI003-04 | [First unit check](G-UI-02/unit-003.log) caught two avoided Bengali terms. Corrected the text. [Checks](G-UI-02/checks-003.log) typecheck, 134/134 units, 176/176 registered operations and build exit 0. [Fresh handoff](G-UI-02/handoff-003.log) matches generated catalog. [Browser regression](G-UI-02/regression-003.log) exit 0 covers UE-06, UI-001, UI-002, workplace and UI-00. |

HELD — no C299 registration, artifact handling, opening or other rule-family admission. Next released stage is UI-004. No reviewer-role narrowing, history, B04 or canonical change.

## PR #64 · MC04-UI-R01 · UE-06 · CODEX_LOCAL · 2026-12-12

Author retest PASS for the [review of `2c59490`](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/64#pullrequestreview-6312135129). [Diagnosis](DECISIONS.md) and [commands, observations and exits](G-UI-01/ue-06.log). The original assertion missed the receipt when refresh removed the action. The corrected test checks the resolved row, the native receipt and a return visit. No application changes.

UE-06 passed **5/5** on fresh rootless PostgreSQL 17.12 clusters in Chromium, including the [previously failing group](G-UI-01/regression-browser2.log). Each run sent one `resolve_duplicate`, returned `COMMITTED`, and showed the same receipt after refresh and navigation. The read confirmed `RESOLVED`, `SAME_OCCURRENCE`, the supplied reason and no further action. All ten browser suites exercised here and UE-01..03 passed. Unit tests 132/132, typecheck, build and coverage check 172/172 passed.

The [earlier runs at `80a309a`](https://github.com/mistybari99/CORE-10-ERP-DEV/blob/80a309a2d7cf471eb4c4c9c54e9a4109d035ba1c/ui/reports/G-UI-01/ue-06.log) captured version 2. The five runs above also assert the case and version on screen. A read-only SQL check during one run matched case `32b6cdf4` to recorded receipt `27a7807c`, both occurrences, the decision, reason, version 2 and state.

Additional reviewer-role matching in 052 and historical configuration remain HELD. B04 remains NOT_RUN because migration 077 is absent. Lead's Docker, provider and exact-head CI gates remain open.

## G-UI-01 · GOAL_CHECKPOINT_COMPLETE · CODEX_LOCAL · 2026-12-12

UI-001 and UI-002 complete locally. Single Owner PR target **ui/workspace**. [Combined patches and review notes](../handoff/UI-002/README.md) · [decisions](DECISIONS.md) · [evidence](G-UI-01/). No push or external action. Author checks only. MC04 independent review and Lead's full Docker/provider and exact-head CI gates remain open. B04 NOT_RUN, migration 077 absent. No canonical changes.

### UI-002 · Effective configuration

FROM_MASTER — author pre-check PASS. Base `17161eae824c0273b01d528bd07642b549f3d08a`. [Stage B spec](../design/mc04/UI-002.md) started after local UI-001 commit `f8979efb0eb083f292dad881848f8cc22b800f31`. Inspected 055, UI-01/03/06/12, B02-C and the configuration-engine acceptance suite. Existing public 055 supports this read, so no migration or new grant. Write set is UI console route, adapter, screen, locale source, tests, manifest and handoff evidence. MC04_CORRECTION — exact selectors and instant, current scope, DEMO and grant checks, fixed CURRENT with null occurrence, output limited to native public fields. Historical stays HELD.

| Acceptance | CODEX_LOCAL observations |
|---|---|
| MC04-UI002-01/02 | [Red unit](G-UI-01/red-unit-B.log), [PG](G-UI-01/red-pg-B.log) and [browser](G-UI-01/red-browser-B.log) each exited 1 before implementation. [Restricted PG](G-UI-01/pg-B.log) exit 0. Active and inherited results, no marker, wrong scope/tenant, unknown UUID, missing grant, malformed pair/time, historical and idempotency denials. No persistent changes from reads. |
| MC04-UI002-03 | Before the first definition, NO_CURRENT_EFFECT. Other families return UNSUPPORTED. At a granted site or business tracking returns BLOCKED with HELD and TRACKING_MANDATORY_SOURCE_ABSENT. No success receipt or guessed values. UNKNOWN is translated but 055 has no current branch returning it. |
| MC04-UI002-04 | [Configuration](G-UI-01/shots-B.log) and [requests](G-UI-01/shots-A.log) exit 0. Chromium exercised BN, ENG_BNG, EN at 320/360/390/411/1280, no sideways scrolling, targets at least 44 px. [24 validated full-width phone PNGs](G-UI-01/shots.log) in [UI-002](../shots/UI-002/) and [B02-I](../shots/B02-I/). Captured after pending cleared. |
| MC04-UI002-05 | [Native runs](G-UI-01/native-B.log) exit 0 including UC-01..04, UQ-01..05, UI-002, ACL, RLS, FK, restore, simulation inventory and direct SQL denials. Original 055 suite 53 positive + 11 held PASS, 13 explicitly NOT_RUN, 0 failures. Existing H08 and tracking/assignment re-entry gates remain with Lead. [Browser regression](G-UI-01/regression-B.log) B02-C, B02-H and UI-00 passed. |

[Unit run](G-UI-01/unit-B.log) initially failed UI-C12 because its screen traversal missed read forms. Extended the traversal to check every lookup against its registered read and exact fields. [Final npm test](G-UI-01/unit-final.log) 132/132, [npm run typecheck](G-UI-01/typecheck-B.log), [build](G-UI-01/build-B.log), [coverage generation](G-UI-01/coverage-final.log) and [--check](G-UI-01/check-final.log) all exit 0. Coverage 172/172 registered operations, 101 held and 61 registry gaps. [Fresh staged copy](G-UI-01/handoff-check.log) verified UI-F1 and both cumulative patches, 26 suite registrations, byte-identical generated catalog, no private function in the manifest, typecheck and 132/132 tests. Shared files are clean. Use the patches for testing and build.

Post-check scope is the UI lane only. [Initial combined scan](G-UI-01/scan-B.log) returned 1 for three generic-key matches in regression-pg.log. All three were synthetic form UUIDs from ui/tests/ui-b03b-postgres.mjs lines 42–43. Only their values in the evidence were redacted, preserving repeated IDs and all test assertions. The scanner and policy are unchanged. [Final scan](G-UI-01/scan-final.log) exit 0, no leaks. The temporary runtime, test registration and locale changes were reversed and checked against the lane base. No shared SQL, gate, workflow or deploy diff. Next is Owner PR and MC04 CHECK. No automatic release for 058/059, hierarchy, capability, devices, assignments or B04.

## G-UI-01 · UI-001 · CODEX_LOCAL · 2026-12-12

Author pre-check PASS (no independent reviewer). Single local writer, clean ui/workspace at `17161eae824c0273b01d528bd07642b549f3d08a`. [Spec and IDs](../design/mc04/UI-001.md), [decisions](DECISIONS.md). FROM_MASTER — WIP `34d89a3ba5454e1f9df72db039c57f5d76183e92` is an ancestor. Prior accepted baseline `9533e00` and the partial UQ handover below were inspected. No existing completion or separate lane DECISIONS file. Reviewed UI-F1, B02-H, coverage, UI-06/08/14, 041, 052, route/adapter and browser/PG harness. No new numbered migration. Bound subject, exact authority, current stage/window, version, replay and receipt remain native. Write set limited to UI screens, provisional reads, UI tests, evidence and handoff. [Rootless preflight](G-UI-01/preflight.log) passed once before edits. Temporary runtime and runner patches applied in that order.

MC04_CORRECTION — [B02-I](../handoff/B02-I/README.md) finishes My requests, scoped expiration, withdrawal and the two review decisions. Direct return, generic adoption and backend reviewer-role narrowing remain HELD. [Logs](G-UI-01/) contain commands, actual output and exit codes. Copy native.py there to ../work/native.py relative to checkout to replay logged commands. All PG databases are fresh, isolated and synthetic. No Docker UI runner claim.

| Acceptance | CODEX_LOCAL evidence |
|---|---|
| MC04-UI001-01 | red-C20 exit 1, then UI-C20 PASS in unit-A. Reused the existing transition field. |
| MC04-UI001-02/03 | red-UQ and red-browser-A exit 1. Corrected the test's expected marker refusal to the existing 409. UQ-01..05 PASS including native replays, denial, concurrent same key, restore, ACL, RLS and FK checks. browser-A and recheck-A PASS for all four actions and persistent receipts. |
| MC04-UI001-04 | [12 Chromium captures](../shots/B02-I/) of the workspace panel at 320/360/390/411, plus desktop 1280 tested. Three languages, 44 px targets and no overflow. |
| MC04-UI001-05 | `node ui/tools/coverage.mjs` then `--check` 171/171, 62 gaps. `npm run typecheck`, `npm test` 130/130, `node tools/build.mjs ../work/build-A` and `python3 tools/scan.py` exit 0. native-A includes F1-01..04, runtime composition and 178 pinned lifecycle outcomes. regression-pg, regression-00 and regression-browser1 exit 0. regression-browser2 exit 1 on UE-06 only. The old locator in ui_b03b_browser.py:161 waits inside the action that disappears on refresh. retry-b03b passed all five unchanged in isolation. All 22 applicable previous suites passed across those runs. |

B04 NOT_RUN (077 absent). Full Docker/provider suite and exact-head CI DEFERRED_TO_LEAD. No package exit. Owner creates one lane PR after both stages, MC04 checks it. Next released step UI-002.

## HANDOVER (2026-12-12, Owner handover to MC04 / Codex; the UI thread is paused)

**Done and pushed (READY_FOR_INTEGRATION, tested):** UI-00, B02-A..H catch-up, B03-A/B, UI-F1 handoff, B04-S11 budgets (PROVISIONAL),
B04-S1 books (PROVISIONAL), B04 held screens (PROVISIONAL). Last tested commit **`9533e00`**: on canonical every UI suite 87/87 PASS (b04
suites skipped there), `npm test` 129/129, typecheck, coverage 164/164 (gap 63), `tools/scan.py` no leaks, build OK; on a never-pushed
local merge with `b04/workspace` `af3476a`: U4-01..07, UB1-01..08, UB4-01..05 PASS.

**WIP (the commit after `9533e00`, NOT TESTED as a whole): slice B02-I "My requests" (052 TransitionRequest + ReviewAction RETURN /
ACKNOWLEDGE).** In it:
- `ui/migrations/UI-14_my_requests_reads.sql` (new read `api.ui_my_requests`, unnumbered; the Lead numbers it).
- Route ops `my_requests`, `withdraw_request`, `expire_request`, `review_return`, `review_acknowledge`; held `return_request`
  (REVIEWER_RETURNS_REQUEST) and `adopt_request` (ADOPTED_BY_ITS_OWN_STEP); adapter entries; screen `requests` and the two new review
  decisions in `web/workspace.js`.
- `ui/tests/ui-b02i-postgres.mjs` UQ-01..04: was red first (all FAIL), now **PASS** (database + route only).
- **Not done yet:** the three-language words (add a "B02-I" block to `ui/tools/workspace_locales_b02e.py`: `ws.screen.requests`,
  `ws.intro.requests`, `ws.lapsedRequests`, ops withdraw_request / expire_request / return_request / adopt_request / review_return /
  review_acknowledge, fields window_passed / decision_reason / transition / transition_id, values RETURNED / RETURN / ACKNOWLEDGE /
  WITHDRAW / EXPIRE, holds REVIEWER_RETURNS_REQUEST / ADOPTED_BY_ITS_OWN_STEP, reasons request_transition_invalid /
  request_transition_not_allowed / request_not_expired / request_withdrawn / request_expired; avoid the BN terms the release check
  rejects), then `python3 ui/tools/workspace_locales.py`; a unit test UI-C20 in `tests/ui-workspace-client.test.mjs`; a browser suite
  `ui/tests/ui_b02i_browser.py` (three languages, phone widths, screenshots `{lang}-65-my-requests`); the live demo
  (`ui/tests/ui-live-server.mjs`); `node ui/tools/coverage.mjs`; handoff `ui/handoff/B02-I` with the cumulative `tests/postgres.py` patch
  (add `ui-b02i-postgres` / `ui_b02i_browser` suites); then the full run. Until then `npm test` may fail UI-C01/UI-C13 (missing words,
  coverage out of date).

**Exact next step:** finish B02-I as listed above, then the next catch-up from MC04 §7 (remaining functions in `ui/reports/COVERAGE.json
→ registry_gap`: 055 resolve_effective_configuration read, 058/059 evidence UI-B03-1, 050 hierarchy preflight/locale policy, 053
capability/method definitions, 054 revalidate_device, 043 retire_pack / capability assignment). Watch `b04/workspace` (now `af3476a`) for
new B04 writers (S2+) and screen them PROVISIONAL the same way as S1.

**How to run the tests:** `npm test`; `npx tsc --noEmit -p .`; one suite: `python3 ui/tests/run_pg.py ui/tests/<suite>` (local throwaway
PostgreSQL; browser suites need `CHROMIUM_PATH=/opt/pw-browsers/chromium`, screenshots with `UI_SHOT_DIR=<dir>`); all suites:
`python3 ui/tests/run_pg.py`. b04 suites run only where migration 077 exists (merge `b04/workspace` into a LOCAL branch, never pushed).
`node ui/tools/coverage.mjs` then `--check`; `python3 tools/scan.py`; build: `node tools/build.mjs <empty dir>`.

**Handoff patches to apply (Lead, in order):** `ui/handoff/UI-F1` (runtime subject binding); the cumulative
`ui/handoff/B02-H/tests-postgres.py.after-*.patch` (registers every canonical UI suite); `ui/handoff/UI-B04` (B04 screens, applied only
with the B04 writers: `tests-postgres.py.after-B02-H.patch` adds the b04 suites; remove PROVISIONAL per its README). The UI-xx read
migrations under `ui/migrations/` (UI-01..UI-12, UI-14) and `ui/migrations/b04/` (UI-07, UI-13) are unnumbered: the Lead numbers them.

**Open questions (for the Lead / MC04):** Q18 grants below the workspace root (branch/site grants HELD in the console); platform-operator
writers (044/045/046/047) are not tenant screens: who owns their UI; UI-F13 (effect approvals have no idempotency key); UI-F1 runtime
binding fix; when canonical gets an exact-head CI success the base moves from `a5ca4b87`.

Updated: 2026-12-11 (UI-B04-S1 books PROVISIONAL; B02-H where I work; B02-G devices; B02-F members and reviewer roles; B02-E business and sites; B04 PROVISIONAL). Role: UI thread (not the Lead). No PR, merge, CI dispatch, workflow change, hosted action, credential or real data.
Base: `a5ca4b87` (PR #58 head, exact-head CI run 48690976456 success; tree identical to canonical `565850d`).
MC04 ruling `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (Drive): **read in full and applied** — §7 UI plan (UI-00, B02/B03
catch-up, UI-B04-S1..S12), the UI acceptance (coverage manifest, viewports 320/360/390/411 + desktop, 44 px targets, confirm, offline) and
§8 DEMO-ENV-r1 (server-only marker fields, default deny, fail closed; a browser header, query, storage, domain or role is never proof).

## Slices

| Slice | Screens | Status | Evidence (local) |
|---|---|---|---|
| B02-A | Workspace overview (tenant, state, level, DEMO banner, own authority); Staff & authority (grants with from/until/state, members, give, revoke, held branch/site control); link to existing Approval settings | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 113/113 (at B02-A); typecheck; `ui/tests/run_pg.py` → UA-01..04 PASS, UB-01..05 PASS (Chromium, 320/360/390 px, BN / Eng-Bng / EN); full merged `tests/postgres.py` see below |
| B02-B | Support access (list, give ≤ 72 h with consent record, end from the row); workspace suspension (history; suspend/resume shown HELD with reason); resource mode (mode in force, what each kind of work gets now) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 115/115; typecheck; `ui/tests/run_pg.py` → UA-01..04, UB2-01..05, UB-01..05, UB2-06..10 all PASS (Chromium, 320/360/390 px, three languages); handoff `ui/handoff/B02-B` |
| B02-C | Configuration settings (extra fields for parties / item variants, version in effect, add a field or new version; reference, unit, tracking, publish and reset shown HELD); profile activation preview (catalog, plans with result and plain reasons, put together, check what turning on would change; turning on HELD) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 118/118; typecheck; scan no leaks; build OK; `ui/tests/run_pg.py` → all six UI suites PASS (UA, UB, UB2, UC-01..09); handoff `ui/handoff/B02-C` |
| B03-A | Parties & roles (organisations with a role; person, other name, contact, extra field HELD); items (base unit, tracking shown UNKNOWN; variant, alias, retirement HELD); units & conversions (exact factors, in effect now; new unit HELD: test units only); barcodes (plain branch; scheme, pack, variant HELD) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 120/120; typecheck; `ui/tests/run_pg.py` → all eight UI suites PASS (UA, UB, UB2, UC, UD-01..09); handoff `ui/handoff/B03-A` |
| B03-B | Paper forms & capture (forms with typed fields, in force, capture from the form's own fields; private and link fields, new form, photo/scan, offline HELD); duplicate review (both entries, what they share, mark as one event with a reason; "two different events" HELD); opening import (nothing imported, said plainly; bring in, post, match old numbers HELD) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 121/121; typecheck; scan no leaks; build OK; `ui/tests/run_pg.py` → all ten UI suites PASS (UA, UB, UB2, UC, UD, UE-01..08; EXIT 0); handoff `ui/handoff/B03-B` |
| UI-F1 | Runtime fix handoff: the composed runtime binds the caller's token before the session and workspace reads (`bindSubject:'when_required'`) | **READY_FOR_INTEGRATION** (handoff patch, Lead merges with the screens) | `ui/handoff/UI-F1/runtime-bind.patch` (`git apply --check` clean on `ui/workspace`); red first: F1-01/02/04 FAIL (session 503) unpatched; patched F1-01..04 PASS, `tests/runtime-compose.mjs` pass, `npm test` 121/121, typecheck |
| UI-00 | MC04 §7/§8 common layer: DEMO banner from the server's DEMO-ENV-r1 fields on every screen (UNVERIFIED otherwise, actions disabled); commands refused `ENVIRONMENT_NOT_DEMO` by the server without the marker (UI-06); offline banner, nothing sent offline; confirm tick on steps that cannot be undone (end access, end support, merge duplicates); receipt stays on the row after the step; 44 px targets; coverage manifest | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 123/123 (UI-C12, UI-C13); typecheck; scan no leaks; build OK; `ui/tests/run_pg.py` → all twelve UI suites PASS, 53 tests (U0-01..04 red first without the gate; U0B-01..05: every screen × BN/Eng-Bng/EN × 320/360/390/411/1280 px, no sideways scroll, no target under 44 px); `ui/reports/COVERAGE.json` 55/55 ops covered, 27 HELD |
| B02-D | Reviews (B02 catch-up): the requests waiting for the caller's decision (amount, approvals so far of how many, until when); approve with a reason, reject with a reason and the confirm tick; the receipt stays after the request leaves the list | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 124/124; typecheck; `ui/tests/run_pg.py` on canonical → 14 UI suites PASS, 59 tests, EXIT 0 (UR-01..03 approve, replay, independence, already decided, stale version, payload / route mismatch with nothing written, reject; UR-04..06 three languages, 320/360/390 px); handoff `ui/handoff/B02-D` |
| B02-E | Business and sites (B02 catch-up): legal companies, businesses, sites (state + version as the site writer computes them), places; add a company / business; open a site; add a place; pause (plan record), reopen (check + settling records), close (tick); pause / reopen / archive a business; evidence records picked from the server's list | **READY_FOR_INTEGRATION** (local candidate; see UI-F17: four 050 actions cannot be granted in a real tenant today) | `npm test` 125/125 (UI-C15: every refusal token of the 050/051/038/042 writers has words); typecheck; `ui/tests/ui-b02e-postgres.mjs` UH-01..04 PASS (red first: all four FAILED before route + adapter); `ui/tests/ui_b02e_browser.py` UH-05..07 PASS (red first: UH-05 FAILED on the repeated refusal, fixed as UI-F16); handoff `ui/handoff/B02-E` |
| B02-F | Members and reviewer roles (B02 catch-up): who has which reviewer role (last change, has it now, version, from / until, reason); take a role back (reason + tick); the registered roles with "give this role" to a current member picked from the server's list; create a reviewer role; add a member by person id on the Staff screen | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 126/126 (UI-C16: every refusal token of AddMember / RegisterRoleKey / AssignRoleKey has words); typecheck; `ui/tests/ui-b02f-postgres.mjs` UF-01..04 PASS (red first: all four FAILED before route + adapter); `ui/tests/ui_b02f_browser.py` UF-05..07 PASS; handoff `ui/handoff/B02-F` |
| B02-G | Devices (B02 catch-up): enrolled devices with state, own device, fingerprint start, from / until; end a device (reason + tick; unsent work kept for review, nothing wiped); add a device of your own (the person comes from the server) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 127/127 (UI-C17: every refusal token of EnrollDevice / RevokeDevice has words; the holder is filled from the server); typecheck; `ui/tests/ui-b02g-postgres.mjs` UG-01..04 PASS (red first: all four FAILED before route + adapter); `ui/tests/ui_b02g_browser.py` UG-05..07 PASS; handoff `ui/handoff/B02-G` |
| B02-H | Where I work (B02 catch-up): the current place; the places one may work in, by name, with "Work here" and "May I do this here?" (the server's yes / no and the reason in words); one's own passable authority with "Pass this on" to a member picked from the server's list (work and place fixed, no longer than one's own) | **READY_FOR_INTEGRATION** (local candidate; see open question 18) | `npm test` 128/128 (UI-C18: every refusal token of SwitchContext / ResolveScope / GrantAuthority has words; places and grants are filled from the server); typecheck; `ui/tests/ui-b02h-postgres.mjs` UW-01..04 PASS (red first: all four FAILED before route + adapter); `ui/tests/ui_b02h_browser.py` UW-05..07 PASS; handoff `ui/handoff/B02-H` |
| B04-S11 | Budgets and credit (PROVISIONAL): budgets with what is still free, money set aside, credit limits, approval requests; ask for approval (server computes the digest), two other people approve on Reviews, use the approval once; let go of set-aside money (reason + tick); spending it HELD | **READY_FOR_INTEGRATION — PROVISIONAL** (until the S11 writers reach canonical; tested on the never-pushed local merge `ui/b04-local`) | `ui/tests/ui-b04-postgres.mjs` U4-01..07 PASS (red first: U4-02 FAILS without the C1E01 mapping); `ui/tests/ui_b04_browser.py` UB4-01..05 PASS; on canonical both report **skipped** and every S11 step is HELD `B04_NOT_ON_CANONICAL`; handoff `ui/handoff/UI-B04` |
| B04-S1 | Books (PROVISIONAL): accounting periods per company; ask for approval of exactly a period or a list of accounts (the next change number comes from the server), two other people approve on Reviews, the requester uses it once (nothing typed); the registered lists with their accounts; lists in use; accounts; "add a new list of accounts" HELD (EVIDENCE_PRODUCER_HELD), journal and exchange-rate steps HELD | **READY_FOR_INTEGRATION — PROVISIONAL** (until the S1 writers of 067 reach canonical; tested on the never-pushed local merge `ui/b04-local` with `b04/workspace` `af3476a`) | `npm test` 129/129 (UI-C19: S1 refusal words; `date` field; approvals used only as approved, by the requester, once); `ui/tests/ui-b04s1-postgres.mjs` UB1-01..05 PASS (red first: all five FAILED before UI-13, route and adapter); `ui/tests/ui_b04s1_browser.py` UB1-06..08 PASS; UB4-01..05 and U4-01..07 still PASS on the new merge; on canonical the suites report **skipped** and every S1 step is HELD `B04_NOT_ON_CANONICAL`; handoff `ui/handoff/UI-B04` |
| B04 held | Journal and exchange rate (on Books), period close, open items, stock, transfer, quality, purchase, tenders, bank, costing, group (UI-B04-S1..S10, S12): PROVISIONAL mark; all 72 not-built B04 steps shown disabled with the writer's own hold key in plain words | **READY_FOR_INTEGRATION — PROVISIONAL** (held steps; each becomes a working step when its writer lands: the S1 period and chart writers landed in `af3476a` and are now screened) | U4-05 (all 72 HELD before the database, nothing written); UB4-04 (three languages); UB4-05 (320/360/390 px) |

Status words: PROVISIONAL means built on writers that are not on canonical (B04); the screen says so. READY_FOR_INTEGRATION means the UI thread's local tests pass on synthetic data; it is not INTEGRATED, not reviewed and not hosted.

## How the screens decide nothing
Every list is a server read and every action one server command (`/api/v1/workspace/<op>` → one `api.*` function that re-proves the
caller's authority). HELD and REAL_ONLY controls are shown disabled with the plain reason; a control the caller has no authority for is
shown disabled with the caller's own authority fact. Receipts are shown only after the server returns one (a request the writer recorded
but held is shown as held, never as done). One idempotency key per attempt: a second tap, a retry or a language switch can only replay.

## Findings (for the Lead / MC04)
- **UI-F21 (UI thread's own test, fixed):** `ui/tests/ui_b04_browser.py` UB4-03 failed once on the local merge with "element is not
  attached": the picture was taken while a re-read after a step was re-drawing the screen. The picture helper now waits until nothing is
  loading and takes it once more if the screen was replaced; UB4-01..05 then PASSED (5/5).
- **UI-F20 (UI thread's own route, fixed):** a 23P01 refusal (exclusion; the S1 writer's `fiscal_period_overlap`) answered `503
  unavailable`. It is now `422 refused_invalid` with the rule named, like 23514. Found by UB1-02 before it shipped.
- **UI-F19 (UI thread's own test, fixed):** `ui/tests/ui_b02b_browser.py` UB2-07 looked for one receipt anywhere on the screen after the
  language switch; the grant receipt can still be in view, so it found two (strict match). It now reads the end-support receipt by its form.
- **UI-F18 (UI thread's own file, fixed):** `python3 tools/scan.py` on pushed `25f59a7` reported 25 `generic-api-key` hits, all in
  `ui/reports/COVERAGE.json`: the field names `"key": "ws.op.b04_…"` and `"api": "api.ui_b04_…"` looked like keys to gitleaks. They are
  message ids and function names, not secrets. The manifest now names them `message` and `database_function`; the scan reports no leaks.
- **UI-F17 (backend, B02-E; not changed here):** `ProvisionLegalEntity`, `ProvisionBusiness`, `ConfigureLocation`,
  `TransitionBusinessLifecycle` (and `PublishLocalePolicy`, `ProvisionBusinessHierarchy`) have no `iam.grantable_action` row. GrantAuthority
  cannot grant them and the 051 resolver says `ACTION_NOT_REGISTERED`, but the 050 writers' `api._mint` accepts a grant row inserted
  directly (the suites do this as fixture setup). The screen shows the server's fact ("This action is not registered"). Register or hold:
  the Lead's / Owner's call (R-03).
- **UI-F16 (all screens, fixed):** when a screen's read was refused, the same "not allowed" alert appeared once per sub-list (four times
  on Business and sites). Now it is said once and the sub-lists are not drawn.
- **UI-F15 (receipts, lists):** a reviewed request leaves the reviewer's queue when the screen reads again, and its receipt went with it.
  Fixed: a receipt whose row left the list stays in view as its own card (UB4-02 / UR-05 red first: the receipt was detached).
- **UI-F14 (reviews, what is approved):** an effect-approval request stores only the action, amount, currency and a digest. The reviewer
  cannot see which budget, period, purpose, envelope or party is being approved, and the requester must type the same values again to use
  the approval. Proposal for the Lead: store a typed, non-sensitive summary of the request with it (or a server read that returns it), so
  the reviewer sees what they approve and the use form can be filled from it.
- **UI-F13 (money approvals, retries):** `api.request_effect_approval` (041) takes no idempotency key, so a retried tap opens a second
  request. The screen sends one attempt per tap; the second request is harmless (it needs its own two reviews) but is noise for reviewers.
- **C1E01 refusals:** the console answered `503 unavailable` for an approval that did not match (C1E01 `enforcement_held:*`). Now
  `409 not_approved {reason: APPROVAL_INVALID | APPROVAL_REQUIRED | …}` with plain words (UI-C14).
- **UI-F11 (UI-00, receipts):** after a row step (end access / end support / merge) the list reloads, the row no longer offers the step and
  its receipt vanished with it, so the person never saw the receipt. Fixed: the receipt stays on the row (U0B-05 red first).
- **UI-F12 (registry gap, MC04 acceptance "no hidden route"):** `ui/reports/COVERAGE.json → registry_gap` lists every `api.*` function in
  the numbered chain that no Worker route calls (80 today: B02 business hierarchy 050, sites, role keys, requests/reviews 052, devices 054,
  configuration resolve/publish 055, evidence 058/059, B03 contact/attribute/retire/form/opening writers, and platform-operator writers).
  The tenant-facing ones are the B02/B03 catch-up screens still to build; platform-operator writers are not tenant screens.
- **UI-F1 (runtime, B02 040) — handoff written (`ui/handoff/UI-F1`):** once a subject trust key is pinned (`iam.subject_trust_key`, needed for any writer), the composed runtime's
  `/api/v1/session` answers 503 and the workspace list fails: `api.session_registered` and `api.workspace_overview` require a bound subject,
  but `createRestrictedRootQueries` / `createRestrictedLifecycle` (as `src/runtime.ts` wires them, without `bindSubject`) do not bind. The UI
  live fixture (`ui/tests/ui-live-server.mjs`) composes the same pieces with binding on, and says so. Not changed by the UI thread
  (shared runtime behaviour; `RootQueries.registered` receives only the subject, so the fix needs the token passed through).
- **UI-F2 (B02 048 grant interval):** `api.grant_authority` refuses `valid_from` more than 5 s before its own clock. A phone time picker has
  minute precision, so the screen offers "Start: now", fixed once per attempt from the server clock (HTTP `Date` header), and "Pick a time"
  for later starts. A device clock far off can still be refused (plain message, nothing written).
- **UI-F3 (B02-B support):** giving support access needs two ids typed in: the support person's principal id and the consent record
  (evidence artifact) id. No read lists support principals or a workspace's consent artifacts for a member, so the screen cannot offer a
  pick list without a new read (and which principals are "support" is a platform decision). Plain refusals cover a wrong id.
- **UI-F5 (B02-C configuration):** the sensitivity label of an attribute is a typed key (e.g. `internal`); no read or registry lists the
  allowed labels, so the screen cannot offer a pick list. Units and reference targets have no admitted registry yet, so those field kinds
  stay HELD. The list read is gated on ResolveEffectiveConfiguration (the resolver's own action), not on DefineAttribute.
- **UI-F6 (B02-C profile):** turning a profile on cannot complete (kept hold 043 B-15: no proof can PASS); the screen names this hold
  `PROFILE_ACTIVATION_PROOF_HELD`. "Check what turning it on would change" stores a preview, so the console treats it as a command.
- **UI-F7 (B03-A vocabularies):** role key, item kind, rounding rule and barcode type are typed keys: no registry lists the allowed values,
  so the screens ask for them typed (with an example and the form the writer accepts) and the writer's refusal is shown in plain words.
- **UI-F8 (B03-A units):** there is no workspace unit writer (061 private genesis, FIXTURE ONLY in the B03 matrix); the demo's four units
  are fixture setup, and "Add a unit" is shown disabled under the console's own hold name `UNIT_REGISTRY_NOT_ADMITTED`.
- **UI-F9 (B03-B forms):** a paper form has no human name in 063 (`form_key` is a UUID), so the screens name it by `schema_version` and
  revision; field labels are the form's `label_key`s, shown in words only when the catalog has `ws.formLabel.<label_key>` (else the field
  key). A form-label registry belongs with C049 (form / print mapping).
- **UI-F10 (B03-B reads, performance):** joining receipts, occurrences and RLS-checked forms in one statement went to a cross product on
  fresh tables (6.4 s in the demo). UI-05 drives each list from its own table with per-row lookups (12 ms). Other reads may deserve the
  same look at integration.
- **UI-F4 (B02-B suspension):** the history read shows nothing until the platform suspends a workspace; the suspension and resume
  controls stay disabled (HELD) as the writers stand.

## DEMO environment (MC04 §8 DEMO-ENV-r1) as applied
- `api.ui_workspace_status` (UI-01) returns `environment_kind` ('DEMO' only under the database's own `sas.live_synthetic_marker()`, else
  'UNVERIFIED'), `synthetic_scope`, and `production_allowed`, `outbound_allowed`, `operational_activation` (always false here).
- The screen shows DEMO only when all five fields say so (`isDemoEnvironment`); otherwise UNVERIFIED and every action disabled.
- The server refuses every command without the marker (`api.ui_require_demo_environment`, UI-06, HELD `ENVIRONMENT_NOT_DEMO`), so a
  browser cannot claim DEMO (U0-03: a client environment field is `invalid_request`). Reads stay open (local work continues).
- Hosted: no hosted synthetic write is made by the UI thread; the Lead's hosted attestation decides.

## Open questions
14. UI-F17: register the 050 hierarchy actions in `iam.grantable_action` (then GrantAuthority can give them), or hold them?
15. UI-09 lists the tenant's evidence records (id, media type, capture time only) to anyone holding a hierarchy or site action, so the
    site and business lifecycle forms can pick them. Agree, or should evidence lists have their own read capability (UI-B03-1)?
12. UI-08 gate: the review queue needs `ReviewAction` at the tenant root and shows every waiting request of the workspace the caller did
    not ask for and has not decided (the writer decides again). Agree, or should it be narrowed to the caller's reviewer roles?
16. B02-F AddMember takes a typed person id; there is no invite flow or person search yet. Invites first, or is the id form enough for B02?
17. B02-G: the device fingerprint is typed. Should the browser make a device key itself (WebCrypto) and send only the fingerprint?
18. B02-H: grants are given at the workspace root only (branch / site grant HELD) and inheritance is OFF, so a member's places are the workspace only unless a site grant exists (FIXTURE in tests and demo). Should the Staff grant form take a place now?
13. UI-07: B04 budgets and credit are readable by any holder of one of the four S11 actions. Should there be a read capability?
1. Read gates: the staff list requires GrantAuthority or RevokeAuthority at the scope. Should list reads have their own read capabilities?
4. Language: `web/workspace-locales.json` is an engineering draft (468 messages); native/domain review is the Owner's.
5. Suspension history read gate: every current root member may see why and since when the workspace is suspended (UI-02). Agree?
6. UI-F3: should a support-principal and consent-record pick list exist (new read), or stay typed ids?
7. UI-F5: should attribute sensitivity labels come from a registry (pick list), and is ResolveEffectiveConfiguration the right list gate?
8. UI-F6: confirm the hold key name `PROFILE_ACTIVATION_PROOF_HELD` for 043 B-15, and that preview is recorded as a command.
9. UI-F7: should role keys, item kinds, rounding rules and barcode types come from registries (pick lists)? Until then they stay typed.
10. UI-F8: confirm the console hold name `UNIT_REGISTRY_NOT_ADMITTED` and the read gates of UI-04 (the writers' own actions).
11. UI-05 gates: forms and captures on `CaptureOccurrence`; duplicate cases on `ResolveDuplicate` or `CaptureOccurrence`; opening status for
    every member. Agree? And UI-F9: name forms by `schema_version` until C049 gives forms a name and label registry?

## Full merged suite (`tests/postgres.py`) on this branch
See the latest line below (filled after each run).
- 2026-12-11, commit `92b7be8` (B02-A): `python3 tests/postgres.py` (unchanged shared file, Chromium) → **EXIT 0**, every merged suite
  passing with the UI files present.
- 2026-12-11, commit `d5bac75` (B03-B, latest): `python3 tests/postgres.py` (unchanged shared file, Chromium) → **EXIT 0**. The ten UI
  suites were run separately the same day with `ui/tests/run_pg.py` → EXIT 0 (they join `tests/postgres.py` only through the handoff patch).
- MC04 ruling checked again after B03-B: still not on Drive.
- 2026-12-11, commit `25f59a7` (B02-D + B04 PROVISIONAL, latest pushed): `python3 tests/postgres.py` (unchanged shared file, Chromium) →
  **EXIT 0** (every merged suite passing; Postgres 17.12). The UI suites are run with `ui/tests/run_pg.py` (see each slice row).
- 2026-12-11, B02-E + B02-F (this commit): all UI suites with `ui/tests/run_pg.py` on canonical → 71 of 73 PASS, 2 FAILED, both
  from B02-F itself: UB-03 counted 3 current RevokeAuthority grants but the B02-F demo manager holds one too (expectation now 4, with
  the reason), and UF-06 took its last screenshot while the list was being read again (now waits until it settles). Both suites
  rerun → UB-01..05 and UF-05..07 PASS. The b04 suites report skipped on canonical, as before. `npm test` 126/126, typecheck,
  `tools/scan.py` no leaks (after UI-F18), `tools/build.mjs` OK.
- 2026-12-11, UI-B04-S1 (this commit): every UI suite with `ui/tests/run_pg.py` on canonical → **EXIT 0**, 87 of 87 tests PASS; the
  four b04 suites (U4, UB1-01..05, UB4, UB1-06..08) report skipped on canonical, as they must. `npm test` 129/129, typecheck, coverage
  164/164 (gap 63), `tools/scan.py` no leaks, build OK.
- 2026-12-11, B02-H: every UI suite with `ui/tests/run_pg.py` on canonical → 85 of 86 PASS in the full run; UB2-07 (B02-B
  support, not changed by B02-H) failed once on a test race: after the language switch, the earlier grant receipt was still in view, so the
  check for "the" receipt found two. The test now checks the end receipt itself (UI-F19); `ui_b02b_browser.py` then PASSED twice in a row
  (5/5 each), so **86 of 86** PASS. b04 suites skipped on canonical. `npm test` 128/128, typecheck, coverage current, `tools/scan.py` no
  leaks, build OK.
- 2026-12-11, B02-G: every UI suite with `ui/tests/run_pg.py` on canonical → **EXIT 0**, 80 of 80 tests PASS (00,
  B02-A..G, B03-A/B; b04 suites skipped on canonical). `npm test` 127/127, typecheck, coverage 155/155, `tools/scan.py` no leaks.
- 2026-12-11, local B04 merge (`ui/b04-local` = `4502fde` + `b04/workspace` `af3476a`, never pushed): U4-01..07, UB4-01..05 and UW-05..07
  PASS before the Books work (the screens still work with the new 067); then UB1-01..08 PASS, and UB4-01..05 PASS again after UB4-04
  moved to the new held step. In the combined run UB4-03 failed once on a picture race (UI-F21); after the fix UB4-01..05 PASS.
- 2026-12-11, local B04 merge (`ui/b04-local` = `1cb434a` + `b04/workspace` `1d628da`, never pushed): U4-01..07, UB4-01..05, UH-01..04,
  UF-01..07 all PASS: the B04 screens still work after B02-E / B02-F.

## Base and B04 sources (checked 2026-12-11)
- Canonical `ccr-8b686ba2-vitt45` moved `565850d` → `fc89fb4` (PR #60: B03 exit receipt; governance, gate tool and its test only: no
  migration, no app or web file). No exact-head CI run was found for `fc89fb4`, so `ui/workspace` stays on its verified base `a5ca4b87`.
  Nothing in `fc89fb4` touches a UI file.
- Checked again after B02-F: canonical is now `48b0445` (PR #59, B04 admission: `governance/B04.json` still NOT_ADMITTED, B02/B03
  governance records, `tools/package_gate.py`, `.github/workflows/b01.yml` and record tests; no migration, no app or web file). The only
  check on that exact head is "Supabase Preview" (skipped); no CI workflow run was found, so `ui/workspace` stays on `a5ca4b87`.
  `governance/B04.json` maps each B04 command's UI to UI-B04-S1..S12, the same slices the B04 screens use.
- `b04/workspace` moved `1d628da` → `af3476a` (B04 S1-W1, D-36: native DefineFiscalPeriod and PublishChartOfAccounts in 067). They are
  screened as Books (PROVISIONAL, row B04-S1). Earlier: `1d628da` had no new writer since S11. `claude/b04-admission` (`b9837f4`) adds `governance/B04.json`
  (status NOT_ADMITTED) and the admission record test; it contains no B04 writer.
- `governance/B03.json` (in `fc89fb4`) names the UI catch-up obligations. Mapping to these slices:
  - **UI-00** → UI-00.
  - **UI-B02-A** → B02-A staff and authority; B02-D reviews; B02-E business / site / location; B02-F members (AddMember) and reviewer roles; B02-G devices; B02-H where I work, scope check and passing authority on (051). Still to
    screen: invites (no writer yet), branch / site grants (HELD, question 18).
  - **UI-B02-B** → B02-C configuration and profile. Still to screen: rule / version publish and review, hierarchy changes.
  - **UI-B02-C** → B02-B support, suspension and resource mode; the coverage manifest. Still to screen: release, diagnostics, owner
    summary, export settings.
  - **UI-B03-1** (evidence 058/059) → not yet.
  - **UI-B03-2** → B03-A parties. Contact and attribute are HELD in the console today; consent is not yet screened.
  - **UI-B03-3** → B03-A items, units and barcodes.
  - **UI-B03-4** → B03-B forms, capture and duplicates.
  - **UI-B03-5** → B03-B opening status.
  - **UI-B03-TR** → not yet.
  - The remaining functions are listed in `ui/reports/COVERAGE.json → registry_gap` (63 after UI-B04-S1: `api.request_action` is used now).
