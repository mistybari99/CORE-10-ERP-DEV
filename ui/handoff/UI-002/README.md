# G-UI-01 · Lane PR handoff for UI-001 and UI-002

[Draft PR #64](https://github.com/mistybari99/CORE-10-ERP-DEV/pull/64) targets **ui/workspace** at `17161eae824c0273b01d528bd07642b549f3d08a`. The delivery branch is `codex/g-ui-01`.

## Changes for review

- UI-001 finishes My requests and the two review decisions. [B02-I](../B02-I/README.md) explains the narrowed reads, current grants, confirmations and receipts. 052's additional reviewer-role matching remains HELD for the backend owner.
- UI-002 adds a single authenticated, DEMO-only read on Configuration settings. It sends a setting key, selectors and an explicit instant to public 055 using the caller's selected scope. 055 rechecks authority. The UI shows native state, reasons, version, policy epoch and allowed references. No new schema, historical view, command or effect.
- MC04-UI-R01 corrects the UE-06 browser check only. [Evidence](../../reports/G-UI-01/ue-06.log) includes the disappearing action, the committed receipt on the refreshed case, a read-only check of its stored version and the original regression group.
- [STATUS](../../reports/STATUS.md) links the local results, failure records and retests. Screenshots under ui/shots are workspace-only. Lead excludes these from canonical.

## Reproduce the combined candidate

Use a disposable copy of the lane head. The runner and locale patches here are cumulative against the unchanged shared files. Use this pair **instead of** every earlier runner/locale patch, including B02-H and B02-I. The shared files in the lane remain unchanged. The generated catalog must be present to run the UI, unit tests, coverage or build.

```sh
git apply ui/handoff/UI-F1/runtime-bind.patch
git apply ui/handoff/UI-002/tests-postgres.py.patch
git apply ui/handoff/UI-002/workspace-locales.json.patch
node ui/tools/coverage.mjs --check
npm run typecheck
npm test
python3 ui/reports/G-UI-01/native.py ui/tests/ui_b03b_browser.py
```

The locale patch equals the output of `python3 ui/tools/workspace_locales.py`. The combined runner registers 26 non-B04 UI suites. Do not stack UI-B04 here. The Lead numbers the existing provisional UI migrations in file order during integration. For a native run in the prepared environment use the checked-in [runner](../../reports/G-UI-01/native.py) from the checkout root with the exact suite paths in [native-B.log](../../reports/G-UI-01/native-B.log) or [shots-B.log](../../reports/G-UI-01/shots-B.log). The local runner uses the prepared non-root 17.12 server and Chromium. It has no Docker or provider coverage.

The native configuration-engine suite retains 13 explicit NOT_RUN entries including H08. The UI uses the released workspace catalog in three profiles. Lead retains ownership of any K-6 mapping into web/locales.json and the package gate. Exact-head CI, Docker/provider verification, integration and independent review remain outstanding.
