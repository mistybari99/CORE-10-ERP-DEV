# UI-001 · B02-I handoff

CODEX_LOCAL synthetic candidate for the Lead. Apply UI-F1/runtime-bind.patch, then this cumulative tests-postgres.py.patch **instead of** B02-H, and workspace-locales.json.patch (equivalent to running `python3 ui/tools/workspace_locales.py`). Use the latest cumulative pair if a later slice is present. No UI-B04 patch on this base. The Lead assigns numbers to the provisional UI reads in order, including the narrowed UI-08 and UI-14. Keep ui/shots on the workspace only.

FROM_MASTER — 052 owns grants, actor independence, stage binding, deadline, version, receipt and replay. ReviewAction RETURN and ACKNOWLEDGE use those checks. The latter consumes one decision without adding an approval. Direct return and generic adoption stay held. Reviewer-role keys are disclosed only in 052 (line 64). Additional role matching is HELD for the backend owner and MC04, pending an approved binding rule.

MC04_CORRECTION — scope both reads to the selected root and omit expired or out-of-order review stages. Only the requester sees the typed request reason. Confirm both expiry paths. Display one receipt after a row moves or disappears. No changed numbered schema, grants or command wires.

See ../../reports/G-UI-01 for actual native runs, including the unmarked database, concurrent retry and dump/restore. UI-C20 and the live browser use the generated catalog. Run coverage generation and --check with that catalog present.
