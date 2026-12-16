# MC07 · 0010 / W4 combined UI candidate

Integration stays with the active Lead under the current baton. The Lead 4 hand-back continues on the two original PRs. Use this one delta from `ui/workspace` at `240a588cf4b9e3258be822daf6a3756a7ec92feb`. Both preserved PRs and all listed repairs are already represented. Do not stack #67, #86, their older generator patches or any repair again.

## Source ledger

| Input | Frozen identity | Disposition |
| --- | --- | --- |
| #67 | `dce902695a5ba999527391c0967e6af59873e21b` | Apply changes since `464408cd75b28519d9a420dd66f8802063372e0b`. Keep the four newer lane instructions. Retain C190 native instant, R01–03, integer, date and time validation. |
| Integer companion | `aa755d8e8c9229caaab12dd198b07ec61e634bfeb81def005988c9a75825ea90` | Apply code and generator only. Regenerate the catalog from source. |
| Keyboard08 | `f637accfe63abd1c82757fa1dc7d20a1d88913129509dcd4cab3e96d3563e4fe` | First editable control, linked error and translated field names. |
| C18 | `2b39690bfdfb83a1481ac2c202e14b7de88357ff489dc1f6e95170e664d1b34a` | Code, kind and selected item description. Keep explicit optional clearing. |
| C83 | `aeea1fa19b0b3251d47707114f12cbe9023cc1237a1645ca4787b70acade1a9e` | Retain the original refusal with the case ID and suppress stale resubmission. |
| #86 | `532d0577f84b9da1cd6cca62c70a1d8b2b2c9ec9` | Keep calendar days distinct from instants, preserve approvals, native tests and provenance. Combine reports and regenerate coverage. |
| Books correction | `83123f55d7369b4b8c133e46982d6c81ec159fc064a376265589610b609fe1ea` | Unknown versus zero in rows and picker. Preserve the provisional notice. |

## Check the UI lane

Use a separate disposable archive of the candidate. Apply only `ui/handoff/UI-F1/runtime-bind.patch` and `ui/handoff/UI-004/tests-postgres.py.patch` there. Run `python3 -B ui/tools/workspace_locales.py` and `node ui/tools/coverage.mjs --check`. The cumulative locale patches from older handoffs predate the combined generator. Leave shared files in the actual checkout untouched.

## Reconstruct the numbered test tree

The lane and numbered tree are two views of one UI delivery. The tracked coverage belongs to the lane with its existing handoffs applied. The [numbered manifest](numbered.sha256) pins all 25 changed UI source and test paths plus both generated files on `844a0f6527147cb91866b29ae6ad5da2db7d7c04`. Six inputs overlap. The live fixture merges cleanly. [Reconciliation](reconcile.patch) handles the other five including the catalog gate and its test. It retains the newer subject binding, visibility, selected place, authority lookup and existing B04 controls. Never apply lane SQL, the older runtime patches or this reconciliation directly to a checkout.

Use a clean checkout of this candidate with both pinned Git commits present, Python 3.12, GNU patch, the repository Node version, its prepared dependencies and local rootless PG 17.12. The helper creates a new sibling directory, checks the outputs and stops on any mismatch. No branch is updated. A changed integration base requires Lead to reconcile and retest.

```sh
runner="$PWD/ui/handoff/MC07/native.py"
deps="$(realpath node_modules)"
test -d "$deps"
python3 -B ui/handoff/MC07/prepare.py ../mc07-numbered
cd ../mc07-numbered
ln -s "$deps" node_modules
npm run typecheck
npm test
node tools/build.mjs ../mc07-build
python3 -B ui/tests/mc07/browser.py
python3 -B "$runner" tests/b03-s4w-postgres.mjs ui/tests/ui-b03b-postgres.mjs ui/tests/mc07/unit-page.mjs ui/tests/q08-books.mjs ui/tests/ui-b04s1-postgres.mjs
python3 -B "$runner" ui/tests/mc07/live.py ui/tests/ui_b03b_browser.py ui/tests/ui_b04s1_browser.py
python3 -B "$runner" ui/tests/ui_b03a_browser.py ui/tests/ui_b04_browser.py
```

The numbered runner verifies 104 migrations. Migration 104 changes native C81/C83 replay. Keep the 16 S4W cases with this candidate. The browser fault matrix uses real Chromium controls with synthetic responses. The live suite starts the repository server and uses isolated synthetic databases. It limits one unit read, fails two post-command reads, returns the earlier list on the first retry and delays a request without creating fake native successes. Set `UI_SHOT_DIR` to a private writable capture directory. See [test records](../../reports/MC07/) for the additional cases. Full qualification, independent acceptance and release remain with Lead and Control.
