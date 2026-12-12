# UI lane decisions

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

## G-UI-02 · UI-003 · 2026-12-12

FROM_MASTER — [UI-003](../design/mc04/UI-003.md), released in `464408cd75b28519d9a420dd66f8802063372e0b`. Migration 058 takes the seven 011 fields, computes its own flat hash and checks the grant, expiry, idempotency and admission. COMMITTED means the command was accepted. Its native receipt is RECORDED with empty effects and a null financial commit time. The adapter selects only identifiers, audit sequence and replay flag, and labels the recorded intent.

MC04_CORRECTION — use UI-12 CURRENT for the place. Missing or ambiguous selection disables the form. Use the exact selected grant fact and the UI-06 DEMO gate in addition to the writer's own proof. Keep each draft and attempt key bound to that place. Preserve typed text, including literal `@now`, by substituting the clock marker only for start fields. C299 needs an approved pair and separate admission. Opening and other families keep their 058 holds. [Author results](STATUS.md) · [handoff](../handoff/UI-003/README.md).
