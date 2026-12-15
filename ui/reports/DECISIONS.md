# UI lane decisions
## Q08_BOOKS_C231 · 2026-12-15

FROM_MASTER — [C231 and the read contract](../design/mc04/Q08-Books.md) apply at the tenant root. The integrated 084 writer preserves the approved day and 102 returns it unchanged. The chart count is nullable on read. A valid new registration requires an array of 1–500 accounts.

MC04_CORRECTION — on UI base `240a588cf4b9e3258be822daf6a3756a7ec92feb`, display an ISO calendar day exactly as approved. Only date-only effective_from bypasses timezone conversion. Translate unknown counts with the existing catalog in the row and picker. Valid measured counts retain their value. Never inject invalid charts into native storage to simulate a positive read.

CODEX_LOCAL — [evidence and holds](STATUS.md) cover independent fresh reads, refusal paths, the actual receipt and restored database. Keep the integrated manifest separate from the lane manifest. Submit the frozen candidate for nonauthor review and retain all producer and release conditions.

## G-UI-01 · UI-001 · 2026-12-12

FROM_MASTER — started from ui/workspace `17161eae824c0273b01d528bd07642b549f3d08a`, ancestor `34d89a3ba5454e1f9df72db039c57f5d76183e92`. The prior UI lane recorded decisions in STATUS. This file indexes the MC04 decisions alongside that history. [Exact spec](../design/mc04/UI-001.md). [Commands and evidence](G-UI-01/).

MC04_CORRECTION — current root and server window govern visible rows. Require an affirmative authority fact, current DEMO and confirmation before offering destructive actions. UI-14 exposes the typed reason only to its requester. Keep one receipt per action and row after refresh. UI-08 excludes expired and out-of-sequence reviews. 052 remains authoritative. Additional reviewer-role narrowing is HELD for the backend owner because 052 explicitly discloses the keys without enforcing them. No fabricated rule in the client. No shared writes at integration except via the [handoff](../handoff/B02-I/README.md).

CODEX_LOCAL — see [STATUS](STATUS.md) for the suite results and retest. Next released step is UI-002 only. Docker/provider integration and exact-head CI remain Lead gates.

## G-UI-01 · UI-002 · 2026-12-12

FROM_MASTER — [UI-002](../design/mc04/UI-002.md), lane base `17161eae824c0273b01d528bd07642b549f3d08a`, local prerequisite `f8979efb0eb083f292dad881848f8cc22b800f31`. UI-03 already lists scoped attribute versions, UI-12 returns the selected work context, UI-01 returns scoped facts, and the public resolver in migration 055 already accepts the exact read. No additional migration, grant, private helper, writer or idempotency contract is needed.

MC04_CORRECTION — the route checks the exact 055 key list, selector shape and pairing and explicit calendar instant. The form uses the selected context, or the session workspace when no place is selected. It requires a server time, scoped grant and verified DEMO. UI-06 runs inside the bound read transaction. The adapter fixes CURRENT and a null occurrence and allowlists only the resolver's state, public metadata, reason keys and references. The server supplies every result. The configuration view offers no historical dispatch. BLOCKED with HELD is 055's current tracking result. UNKNOWN has words and a neutral presentation, with no invented data to force a result.

[Combined handoff](../handoff/UI-002/README.md) and [test outcomes](STATUS.md). No change to B04. CODEX_LOCAL. Next is MC04 review, then a fresh release for the queued catch-up.

## PR #64 · MC04-UI-R01 · UE-06 · 2026-12-12

MC04_CORRECTION — At `2c59490`, the refreshed case already showed its native receipt after the resolve action disappeared. Waiting for that refresh reproduced the [old locator failure](G-UI-01/ue-06.log). Keep the application unchanged. Identify the row by both origins in either order, since 063 orders the pair by occurrence UUID. Check the committed receipt against the refreshed case and its visible receipt number and audit number. Return to Duplicate review in the same session and require the same receipt with one command in total.

UI-05 returns the state, decision and reason. Migration 063 restricts an open case to version 1 and a resolved case to version 2. Assert version 2 in both the native response and the rendered receipt. Verify the stored version and receipt link separately in the disposable database. The API and grants stay unchanged.
