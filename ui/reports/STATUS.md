# CORE 10 UI thread — status (branch `ui/workspace`)

Updated: 2026-12-11. Role: UI thread (not the Lead). No PR, merge, CI dispatch, workflow change, hosted action, credential or real data.
Base: `a5ca4b87` (PR #58 head, exact-head CI run 48690976456 success; tree identical to canonical `565850d`).
MC04 ruling `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`: **not on Drive yet** (checked at each slice boundary). Until it
exists the DEMO banner comes only from the database's own synthetic marker (`sas.live_synthetic_marker()`), never from the browser.

## Slices

| Slice | Screens | Status | Evidence (local) |
|---|---|---|---|
| B02-A | Workspace overview (tenant, state, level, DEMO banner, own authority); Staff & authority (grants with from/until/state, members, give, revoke, held branch/site control); link to existing Approval settings | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 113/113; typecheck; `ui/tests/run_pg.py` → UA-01..04 PASS, UB-01..05 PASS (Chromium, 320/360/390 px, BN / Eng-Bng / EN); full merged `tests/postgres.py` see below |
| B02-B | Support access (72 h, revoke); tenant suspension / resume; resource mode | NEXT | — |
| B02-C | Configuration settings; profile activation preview | planned | — |
| B03-A/B | Parties & roles; items & variants; units & conversions; barcodes; paper forms & capture; duplicate review; opening import status | planned | — |
| B04 | ledger, period close, open items, stock, purchase, payments, treasury | waits for B04 writers | — |

Status words: READY_FOR_INTEGRATION means the UI thread's local tests pass on synthetic data; it is not INTEGRATED, not reviewed and not hosted.

## How the screens decide nothing
Every list is a server read and every action one server command (`/api/v1/workspace/<op>` → one `api.*` function that re-proves the
caller's authority). HELD and REAL_ONLY controls are shown disabled with the plain reason; a control the caller has no authority for is
shown disabled with the caller's own authority fact. Receipts are shown only after the server returns one (a request the writer recorded
but held is shown as held, never as done). One idempotency key per attempt: a second tap, a retry or a language switch can only replay.

## Findings (for the Lead / MC04)
- **UI-F1 (runtime, B02 040):** once a subject trust key is pinned (`iam.subject_trust_key`, needed for any writer), the composed runtime's
  `/api/v1/session` answers 503 and the workspace list fails: `api.session_registered` and `api.workspace_overview` require a bound subject,
  but `createRestrictedRootQueries` / `createRestrictedLifecycle` (as `src/runtime.ts` wires them, without `bindSubject`) do not bind. The UI
  live fixture (`ui/tests/ui-live-server.mjs`) composes the same pieces with binding on, and says so. Not changed by the UI thread
  (shared runtime behaviour; `RootQueries.registered` receives only the subject, so the fix needs the token passed through).
- **UI-F2 (B02 048 grant interval):** `api.grant_authority` refuses `valid_from` more than 5 s before its own clock. A phone time picker has
  minute precision, so the screen offers "Start: now", fixed once per attempt from the server clock (HTTP `Date` header), and "Pick a time"
  for later starts. A device clock far off can still be refused (plain message, nothing written).

## Open questions (bundled into the final MC04 prompt)
1. DEMO environment marker: is `sas.live_synthetic_marker()` the marker to show, or will MC04 name another?
2. Read gates: the staff list requires GrantAuthority or RevokeAuthority at the scope. Should list reads have their own read capabilities?
3. UI-F1: wire `bindSubject` into the runtime session/workspace reads (Lead).
4. Language: `web/workspace-locales.json` is an engineering draft; native/domain review is the Owner's.

## Full merged suite (`tests/postgres.py`) on this branch
See the latest line below (filled after each run).
