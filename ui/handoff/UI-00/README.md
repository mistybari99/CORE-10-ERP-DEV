# Handoff UI-00: DEMO environment, common layer and coverage (UI thread → Lead)

Branch `ui/workspace`. LOCAL CANDIDATE: not reviewed and not integrated. It applies MC04 `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`:
- §7 UI-00
- the UI acceptance
- §8 DEMO-ENV-r1

It builds on B02-A..B03-B and on UI-F1. Merge UI-F1's runtime patch together with these screens.

## What the Lead does at integration

### 1. Number the two read migrations
Give each the next free number after UI-05's.

- **`ui/migrations/UI-01_workspace_authority_reads.sql`** (changed in UI-00)
  - `api.ui_workspace_status` now also returns the DEMO-ENV-r1 fields:
    - `environment_kind`: `DEMO` only when the database's own `sas.live_synthetic_marker()` exists, otherwise `UNVERIFIED`.
    - `synthetic_scope`
    - `production_allowed`, `outbound_allowed`, `operational_activation`: always false.
  - Server-only: nothing from the request is read.
- **`ui/migrations/UI-06_demo_environment_gate.sql`** (new)
  - `api.ui_require_demo_environment()` raises `55000 HELD: ENVIRONMENT_NOT_DEMO` when there is no marker.
  - SECURITY DEFINER, owner `c10_definer`, EXECUTE only for `c10_app_writer`.

### 2. Adapter change (`src/workspace-console-postgres.ts`)
- Every workspace console command calls `api.ui_require_demo_environment()` in its own transaction, after `bindSubject` and before the writer.
- With no marker, nothing is written and the person sees "not a verified DEMO environment".
- Reads are not gated, so local work and reading continue (§8: "refuse hosted synthetic writes while local work continues").
- A client cannot claim DEMO. The route refuses any unknown input field as `invalid_request` (U0-03).

### 3. Apply `tests-postgres.py.patch` in place of the B03-B one
- It is cumulative: UI-00 and B02-A..B03-B, twelve suites, receipt key `ui_slices`.
- `tests/session_browser.py` and the UI browser suites need `CHROMIUM_PATH` where Chromium is not at `/usr/bin/chromium`.

### 4. `ui/reports/COVERAGE.json` and the unit test UI-C13
- The manifest is pinned to its inputs (`source_sha256`). UI-C13 fails when it is stale or when any route op has no screen, words or test.
- If a later change touches the route, the adapter, the screens, the catalog, the UI tests or the migrations, run `node ui/tools/coverage.mjs`.

## What the screens do now
- **Banner on every screen:** DEMO · SYNTHETIC · NOT OPERATIONAL, in three languages (`data-environment=DEMO`).
  - DEMO is shown only when all five server fields say so.
  - Otherwise the banner says UNVERIFIED and every action is disabled with the reason.
- **Offline:** a banner says nothing is sent, the action buttons are disabled, and what was typed stays.
- **Steps that cannot be undone** (end access, end support, merge duplicates):
  - They need the tick "I understand this cannot be undone". The tick is never sent to the server.
  - Without the tick nothing is posted. Ticking clears the warning.
- **Receipts:** after a row step, the receipt stays on the row even though the row no longer offers the step (finding UI-F11).

## Evidence (local, synthetic)
- `npm test` 123/123, including UI-C12 (DEMO fields, confirm, words, no hidden route) and UI-C13 (coverage manifest). Typecheck passes.
- `python3 ui/tests/run_pg.py`: all twelve UI suites pass (53 tests).
  - U0-01..04 were red first, with the adapter gate removed.
  - U0B-01..05:
    - every screen × BN / Eng-Bng / EN × 320 / 360 / 390 / 411 / 1280 px
    - no sideways scroll and no touch target under 44 px
    - offline: no POST
    - confirm: no POST without the tick, a commit with it
- Screenshots `UI-00_*` are in the Drive folder "UI screenshots 2026-12-11".
