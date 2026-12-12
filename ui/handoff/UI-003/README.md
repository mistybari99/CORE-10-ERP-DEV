# UI-003 · Evidence intents

Stage A checkpoint for G-UI-02 on `ui/workspace` at `464408cd75b28519d9a420dd66f8802063372e0b`. See the [released spec](../../design/mc04/UI-003.md), [local evidence](../../reports/G-UI-02/) and [screenshots](../../shots/UI-003/).

For this checkpoint in a disposable copy, apply UI-F1 first and the two cumulative patches here once. They include UI-002. Do not stack earlier runner or locale patches. Use the last released stage's handoff for the combined PR.

```sh
git apply ui/handoff/UI-F1/runtime-bind.patch
git apply ui/handoff/UI-003/tests-postgres.py.patch
git apply ui/handoff/UI-003/workspace-locales.json.patch
node ui/tools/coverage.mjs --check
npm run typecheck
npm test
python3 ui/reports/G-UI-01/native.py tests/b03-s1-postgres.mjs ui/tests/ui-003-postgres.mjs ui/tests/ui_003_browser.py
```

UI-12 CURRENT selects the place and UI-01 checks the exact grant. UI-06 and public 058 run in a single bound transaction. Only the writer can create or replay an intent. The receipt says RECORDED and carries the native intent number, receipt number and audit sequence. Confirmation is local. C299, opening import and other rule families remain HELD. No artifact handling, financial effects, new migration or grant. Screenshots and local evidence are for review in this lane. Lead owns integration and the full provider and CI gates.
