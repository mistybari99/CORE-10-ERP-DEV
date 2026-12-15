# G-UI-02 · UI-004 combined handoff

Base `ui/workspace` at `464408cd75b28519d9a420dd66f8802063372e0b`. [UI-003](../../design/mc04/UI-003.md) and [UI-004](../../design/mc04/UI-004.md) share the existing B03 console, selected place and restricted session. See [acceptance and holds](../../reports/STATUS.md), [commands and exits](../../reports/G-UI-02/), [receipt screenshots](../../shots/UI-003/) and [projection screenshots](../../shots/UI-004/).

Apply the following **once** in a clean disposable copy of the delivery head with the prepared dependencies. The runner and locale patches include UI-002 and UI-003. Omit the earlier versions of these two patches. No change to UI-F1. The cumulative runner registers 30 UI suites. The generated catalog has 1,031 messages including [R03 local time guidance](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/67#issuecomment-7712284391).

```sh
git apply ui/handoff/UI-F1/runtime-bind.patch
git apply ui/handoff/UI-004/tests-postgres.py.patch
git apply ui/handoff/UI-004/workspace-locales.json.patch
node ui/tools/coverage.mjs --check
node --test --test-name-pattern='MC04-UI02-R0[12]|MC06-UI02-R03|MC04-UI00[34]|UI-C0[13]|UI-C11' tests/ui-workspace-route.test.mjs tests/ui-workspace-client.test.mjs
npm run typecheck
npm test
node tools/build.mjs ../ui004-build
```

For CODEX_LOCAL use the verified rootless PG17.12 environment from [preflight](../../reports/G-UI-02/preflight.log). The native helper uses a new private server per invocation and separate databases per suite. Browser runs require the prepared Chromium and Playwright. Leave `UI_SHOT_DIR` unset during ordinary regressions.

```sh
python3 ui/reports/G-UI-01/native.py tests/b03-s1-postgres.mjs tests/b03-s1r-postgres.mjs
python3 ui/reports/G-UI-01/native.py ui/handoff/UI-F1/runtime-bound-session.mjs
python3 ui/reports/G-UI-01/native.py ui/tests/ui-004-postgres.mjs ui/tests/ui-003-postgres.mjs ui/tests/ui-002-postgres.mjs ui/tests/ui-b02i-postgres.mjs ui/tests/ui-00-postgres.mjs
python3 ui/reports/G-UI-01/native.py ui/tests/ui_004_browser.py ui/tests/ui_b03b_browser.py ui/tests/ui_b02i_browser.py ui/tests/ui_002_browser.py ui/tests/ui_003_browser.py ui/tests/ui_b02h_browser.py ui/tests/ui_00_browser.py
```

The existing UI provisional migrations are applied by the native helper. Lead owns their numbering and integration in the shared chain before the registered suites run. No new migration, privilege, evidence storage, refresh job or producer. C301 returns the actual RECORDED receipt. C190 returns UNKNOWN with NO_METRIC_DEFINITION and no rows on 059. Positive snapshot acceptance stays HELD until Lead supplies 069 and TR-002A together and verifies actual native aggregates. The parser tests exercise a boundary only. Full Docker, provider and exact-head CI are deferred to Lead. MC04 reviews the exact lane PR before any workspace merge.
