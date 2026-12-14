# Reproducing M008 locally

Run as a non-root user with the existing locked dependencies, Node 24, Python Playwright, Chromium and the G-UI-01 runner's PostgreSQL 17.12 binaries. The runner uses a throwaway Unix socket database per suite. Only the browser's local synthetic session lookup replaces a provider.

Use a private disposable directory with sibling `m008-p1` and `m008-check` folders. From an authorized read-only source of the [P1 commit](https://github.com/mistybari99/CORE-10-ERP-DEV/tree/1d9cd58bf6930016e1ebe02d8f5afa099c9a3992), export these paths into the empty `m008-p1` folder, preserving bytes and paths. The original run used read-only GitHub file retrieval and checked each Git blob. No checkout or modification of the default branch is needed.

```sh
git archive 1d9cd58bf6930016e1ebe02d8f5afa099c9a3992 \
  src/workspace-console-route.ts src/workspace-console-postgres.ts \
  src/subject-assertion.ts src/contract.ts src/server.ts src/approval-settings-route.ts \
  web/workspace.js web/language.js governance/B04.json | tar -x -C "$scratch/m008-p1"
```

From this task branch, set `scratch` to that same private directory and `modules` to the absolute path of the existing locked `node_modules`. Only the disposable copy receives the existing handoffs and the exact P1 files.

```sh
git archive HEAD | tar -x -C "$scratch/m008-check"
cd "$scratch/m008-check"
ln -s "$modules" node_modules
git apply ui/handoff/UI-F1/runtime-bind.patch
git apply ui/handoff/UI-002/tests-postgres.py.patch
git apply ui/handoff/UI-002/workspace-locales.json.patch
d=ui/design/mc04/M008
node "$d/inventory.mjs"
node --test tests/ui-workspace-*.test.mjs tests/approval-settings*.test.mjs
python3 ui/reports/G-UI-01/native.py ui/tests/ui_00_browser.py ui/tests/ui_b02a_browser.py
```

Run the readiness check separately. It must report **exit 1** on this pin. A missing or changed snapshot is an input error and cannot substitute for the five observed blockers.

```sh
node "$d/readiness.mjs"
```

Then exercise the pinned server, adapter and browser code over the lane's isolated migrations. No B04 chain or approximate B04 data is loaded.

```sh
cp ../m008-p1/src/workspace-console-*.ts ../m008-p1/src/subject-assertion.ts src/
cp ../m008-p1/web/workspace.js web/
for f in ../m008-p1/src/* ../m008-p1/web/*; do cmp "$f" "${f#../m008-p1/}" || exit 1; done
python3 ui/reports/G-UI-01/native.py "$d/reads.mjs" "$d/browser.py"
```

## Observed on 14 December 2026

| Scope | Result |
| --- | --- |
| [Product readiness](readiness.log) before acceptance tests | Exit 1, five unresolved paths. Integrated positives NOT_RUN. |
| [Source inventory](inventory.log) | Exit 0, 79 names across three lists and 25 obligation IDs. |
| UI lane regression before P1 assembly | 44/44 unit tests. U0B-01–05 and UB-01–05 passed on Chromium 156. The existing browser suites use local ALL mode. |
| [P1 policy in isolated assembly](local.log) | Exit 0, restricted PostgreSQL, Q08-01–06 and all five command denials. All 15 viewport/profile combinations passed. Repeat passed. |

The clean archive used staged test tree `7b6798be3522a47d677934ffa961714bc5440013` before adding this report and the final log. The two existing browser suites ran separately on the same lane base with the three handoffs. These are local results only. No full Docker, provider, hosted, CI, package exit or gallery result.
