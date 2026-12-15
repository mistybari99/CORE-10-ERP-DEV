# Q08_BOOKS_C231 · Books calendar date and chart count

W4 bounded UI candidate, 15 December 2026. The UI lane starts at `240a588cf4b9e3258be822daf6a3756a7ec92feb`. The integrated test input is an archive of `92184ad294076a41c8a053e1d802e46a0ed7cd37` with Q08 (#84) and numbered migrations 001–102. This customer-facing Books correction is separate from PR #67 and the earlier M008 preparation.

## FROM_MASTER

C231 PublishChartOfAccounts, B04, `0.4-semantic-audit-candidate`, UX 231 UI-PublishChartOfAccounts, S05C-0321. [Source verification](../../reports/Q08-Books/source.log) checks the selected command, request and result digests and exact test assignments. The request's `effective_from` is a date. In 084 the writer stores it as a date in `fin.account_plan`. The restricted 102 read returns that day as text on PLAN, with a separate creation timestamp. CHART.accounts is the array length and may be null if the array cannot be read. Registration validates 1–500 accounts. Missing and empty arrays must still be refused.

At the active tenant root the bound viewer needs DefineFiscalPeriod or PublishChartOfAccounts to read via POST `/api/v1/workspace/b04_books`. The existing Books screen is `b04_ledger`. The approved request supplies the publication values. Only its owner with current authority can use it. The route, writer, current release probe, evidence requirements and authority rules stay unchanged.

## MC04_CORRECTION

Show the date-only value exactly as on the approval. Continue localizing real instants, including timestamps under the same field name. Use the existing translated unknown value for a null chart count. Preserve measured values and selection eligibility. No new action, server, shared runner, gate, generated locale or migration change.

| Check | Expected evidence |
| --- | --- |
| Picker in BN, ENG_BNG, EN | Null and missing counts use the catalog without fallback. Preserve 0 and 4 and disable non-current options. Zero and unknown are defensive client inputs. |
| Q08-Books-01 to 04 | RELEASED_ONLY in a disposable synthetic database. Authorized empty result, hidden unauthorized catalog, measured chart, equal concurrent reads, no document bytes or business writes, denied membership, grants, tenant and scope, rejected extra field and invalid registrations. |
| UB1-01 to 08 | Real UI-13 reads and S1 writes. One approved publication, correct receipt and audit, refreshed PUBLISHED plan and four accounts. Reject stale or unauthorized use. Preserve the existing absent-producer and HELD paths. |
| UB1-08 | Compare the same saved day and the independently formatted creation time across six viewport and zone pairs in each profile. Check visible target heights and horizontal overflow with all cards open. Capture the workspace at 390 and 1280 CSS px. |
| Restore | Match the plan, receipt, audit, single publication, function privileges, forced RLS and validated foreign keys after dump and restore. |

## Applicability and limits

P03-T01–03, 09–16, 18, 21–28 and 30 apply to the changed presentation, restricted API, workflow, native replay and rollback, concurrent reads, regression and restoration. No change to configuration, inheritance, rules, override, recommendations or simulation (04–08, 17, 19–20). No scale, user acceptance or production certification claim (29, 31–32).

UX-T01–06, 08–09 are exercised for the affected context, layout, fields, selection, approval, warnings, outcome and touch targets. Customization (07) is unchanged. Full assistive-technology, usability targets (10), density and workflow certification remain outside this local correction. DoD 1–2, 5–7, 9–13 and 15, 17–23 are addressed for this display and its dependencies. DoD 3–4, 8, 14 and 16 introduce no configuration or override work. DoD 24–25 remain open for full acceptance.

## Reproduction

Use Node 24.22.3 with prepared lock-matching dependencies, rootless PostgreSQL 17.12, Python Playwright and Chromium. In a disposable lane copy apply UI-F1 and the two cumulative UI-002 patches in [lane order](../../handoff/UI-002/README.md). Check the lane coverage manifest, typecheck, test and build. For native runs apply **only** the four source/test paths below to a separate archive of the integrated input. Regenerate the disposable tree's own coverage manifest. Never stack the lane SQL on numbered Q08.

```sh
git diff --binary 240a588cf4b9e3258be822daf6a3756a7ec92feb HEAD -- web/workspace.js tests/ui-books-calendar.test.mjs ui/tests/ui_b04s1_browser.py ui/tests/q08-books.mjs > ../q08-ui.patch
git archive 92184ad294076a41c8a053e1d802e46a0ed7cd37 | tar -x -C ../q08-native
cd ../q08-native
git apply ../q08-ui.patch
node ui/tools/coverage.mjs
node ui/tools/coverage.mjs --check
npm run typecheck
npm test
node tools/build.mjs ../q08-build
UI_SHOT_DIR="$PWD/../q08-captures" python3 -B ../q08-books/ui/reports/Q08-Books/native.py ui/tests/ui_b04s1_browser.py ui/tests/q08-books.mjs
```

The examples assume a checkout named q08-books and empty sibling directories with prepared dependencies. [Native](../../reports/Q08-Books/native.log) and [browser](../../reports/Q08-Books/regression-browser.log) logs include the other exact suite commands. The supplemental Q08 test needs the actual integrated RELEASED_ONLY route. The browser harness retains the existing synthetic ALL catalog and chart evidence fixture. These captures are candidate evidence for Control. No hosted session, released appearance or provider validation is implied.
