# CORE 10 UI thread — status (branch `ui/workspace`)

Updated: 2026-12-11. Role: UI thread (not the Lead). No PR, merge, CI dispatch, workflow change, hosted action, credential or real data.
Base: `a5ca4b87` (PR #58 head, exact-head CI run 48690976456 success; tree identical to canonical `565850d`).
MC04 ruling `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (Drive): **read in full and applied** — §7 UI plan (UI-00, B02/B03
catch-up, UI-B04-S1..S12), the UI acceptance (coverage manifest, viewports 320/360/390/411 + desktop, 44 px targets, confirm, offline) and
§8 DEMO-ENV-r1 (server-only marker fields, default deny, fail closed; a browser header, query, storage, domain or role is never proof).

## Slices

| Slice | Screens | Status | Evidence (local) |
|---|---|---|---|
| B02-A | Workspace overview (tenant, state, level, DEMO banner, own authority); Staff & authority (grants with from/until/state, members, give, revoke, held branch/site control); link to existing Approval settings | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 113/113 (at B02-A); typecheck; `ui/tests/run_pg.py` → UA-01..04 PASS, UB-01..05 PASS (Chromium, 320/360/390 px, BN / Eng-Bng / EN); full merged `tests/postgres.py` see below |
| B02-B | Support access (list, give ≤ 72 h with consent record, end from the row); workspace suspension (history; suspend/resume shown HELD with reason); resource mode (mode in force, what each kind of work gets now) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 115/115; typecheck; `ui/tests/run_pg.py` → UA-01..04, UB2-01..05, UB-01..05, UB2-06..10 all PASS (Chromium, 320/360/390 px, three languages); handoff `ui/handoff/B02-B` |
| B02-C | Configuration settings (extra fields for parties / item variants, version in effect, add a field or new version; reference, unit, tracking, publish and reset shown HELD); profile activation preview (catalog, plans with result and plain reasons, put together, check what turning on would change; turning on HELD) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 118/118; typecheck; scan no leaks; build OK; `ui/tests/run_pg.py` → all six UI suites PASS (UA, UB, UB2, UC-01..09); handoff `ui/handoff/B02-C` |
| B03-A | Parties & roles (organisations with a role; person, other name, contact, extra field HELD); items (base unit, tracking shown UNKNOWN; variant, alias, retirement HELD); units & conversions (exact factors, in effect now; new unit HELD: test units only); barcodes (plain branch; scheme, pack, variant HELD) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 120/120; typecheck; `ui/tests/run_pg.py` → all eight UI suites PASS (UA, UB, UB2, UC, UD-01..09); handoff `ui/handoff/B03-A` |
| B03-B | Paper forms & capture (forms with typed fields, in force, capture from the form's own fields; private and link fields, new form, photo/scan, offline HELD); duplicate review (both entries, what they share, mark as one event with a reason; "two different events" HELD); opening import (nothing imported, said plainly; bring in, post, match old numbers HELD) | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 121/121; typecheck; scan no leaks; build OK; `ui/tests/run_pg.py` → all ten UI suites PASS (UA, UB, UB2, UC, UD, UE-01..08; EXIT 0); handoff `ui/handoff/B03-B` |
| UI-F1 | Runtime fix handoff: the composed runtime binds the caller's token before the session and workspace reads (`bindSubject:'when_required'`) | **READY_FOR_INTEGRATION** (handoff patch, Lead merges with the screens) | `ui/handoff/UI-F1/runtime-bind.patch` (`git apply --check` clean on `ui/workspace`); red first: F1-01/02/04 FAIL (session 503) unpatched; patched F1-01..04 PASS, `tests/runtime-compose.mjs` pass, `npm test` 121/121, typecheck |
| UI-00 | MC04 §7/§8 common layer: DEMO banner from the server's DEMO-ENV-r1 fields on every screen (UNVERIFIED otherwise, actions disabled); commands refused `ENVIRONMENT_NOT_DEMO` by the server without the marker (UI-06); offline banner, nothing sent offline; confirm tick on steps that cannot be undone (end access, end support, merge duplicates); receipt stays on the row after the step; 44 px targets; coverage manifest | **READY_FOR_INTEGRATION** (local candidate) | `npm test` 123/123 (UI-C12, UI-C13); typecheck; scan no leaks; build OK; `ui/tests/run_pg.py` → all twelve UI suites PASS, 53 tests (U0-01..04 red first without the gate; U0B-01..05: every screen × BN/Eng-Bng/EN × 320/360/390/411/1280 px, no sideways scroll, no target under 44 px); `ui/reports/COVERAGE.json` 55/55 ops covered, 27 HELD |
| B04 | ledger, period close, open items, stock, purchase, payments, treasury (UI-B04-S1..S12) | **IN_PROGRESS — PROVISIONAL** (built on a local, never-pushed merge of `b04/workspace`; marked PROVISIONAL until its writers reach canonical) | see B04 section below |

Status words: READY_FOR_INTEGRATION means the UI thread's local tests pass on synthetic data; it is not INTEGRATED, not reviewed and not hosted.

## How the screens decide nothing
Every list is a server read and every action one server command (`/api/v1/workspace/<op>` → one `api.*` function that re-proves the
caller's authority). HELD and REAL_ONLY controls are shown disabled with the plain reason; a control the caller has no authority for is
shown disabled with the caller's own authority fact. Receipts are shown only after the server returns one (a request the writer recorded
but held is shown as held, never as done). One idempotency key per attempt: a second tap, a retry or a language switch can only replay.

## Findings (for the Lead / MC04)
- **UI-F11 (UI-00, receipts):** after a row step (end access / end support / merge) the list reloads, the row no longer offers the step and
  its receipt vanished with it, so the person never saw the receipt. Fixed: the receipt stays on the row (U0B-05 red first).
- **UI-F12 (registry gap, MC04 acceptance "no hidden route"):** `ui/reports/COVERAGE.json → registry_gap` lists every `api.*` function in
  the numbered chain that no Worker route calls (80 today: B02 business hierarchy 050, sites, role keys, requests/reviews 052, devices 054,
  configuration resolve/publish 055, evidence 058/059, B03 contact/attribute/retire/form/opening writers, and platform-operator writers).
  The tenant-facing ones are the B02/B03 catch-up screens still to build; platform-operator writers are not tenant screens.
- **UI-F1 (runtime, B02 040) — handoff written (`ui/handoff/UI-F1`):** once a subject trust key is pinned (`iam.subject_trust_key`, needed for any writer), the composed runtime's
  `/api/v1/session` answers 503 and the workspace list fails: `api.session_registered` and `api.workspace_overview` require a bound subject,
  but `createRestrictedRootQueries` / `createRestrictedLifecycle` (as `src/runtime.ts` wires them, without `bindSubject`) do not bind. The UI
  live fixture (`ui/tests/ui-live-server.mjs`) composes the same pieces with binding on, and says so. Not changed by the UI thread
  (shared runtime behaviour; `RootQueries.registered` receives only the subject, so the fix needs the token passed through).
- **UI-F2 (B02 048 grant interval):** `api.grant_authority` refuses `valid_from` more than 5 s before its own clock. A phone time picker has
  minute precision, so the screen offers "Start: now", fixed once per attempt from the server clock (HTTP `Date` header), and "Pick a time"
  for later starts. A device clock far off can still be refused (plain message, nothing written).
- **UI-F3 (B02-B support):** giving support access needs two ids typed in: the support person's principal id and the consent record
  (evidence artifact) id. No read lists support principals or a workspace's consent artifacts for a member, so the screen cannot offer a
  pick list without a new read (and which principals are "support" is a platform decision). Plain refusals cover a wrong id.
- **UI-F5 (B02-C configuration):** the sensitivity label of an attribute is a typed key (e.g. `internal`); no read or registry lists the
  allowed labels, so the screen cannot offer a pick list. Units and reference targets have no admitted registry yet, so those field kinds
  stay HELD. The list read is gated on ResolveEffectiveConfiguration (the resolver's own action), not on DefineAttribute.
- **UI-F6 (B02-C profile):** turning a profile on cannot complete (kept hold 043 B-15: no proof can PASS); the screen names this hold
  `PROFILE_ACTIVATION_PROOF_HELD`. "Check what turning it on would change" stores a preview, so the console treats it as a command.
- **UI-F7 (B03-A vocabularies):** role key, item kind, rounding rule and barcode type are typed keys: no registry lists the allowed values,
  so the screens ask for them typed (with an example and the form the writer accepts) and the writer's refusal is shown in plain words.
- **UI-F8 (B03-A units):** there is no workspace unit writer (061 private genesis, FIXTURE ONLY in the B03 matrix); the demo's four units
  are fixture setup, and "Add a unit" is shown disabled under the console's own hold name `UNIT_REGISTRY_NOT_ADMITTED`.
- **UI-F9 (B03-B forms):** a paper form has no human name in 063 (`form_key` is a UUID), so the screens name it by `schema_version` and
  revision; field labels are the form's `label_key`s, shown in words only when the catalog has `ws.formLabel.<label_key>` (else the field
  key). A form-label registry belongs with C049 (form / print mapping).
- **UI-F10 (B03-B reads, performance):** joining receipts, occurrences and RLS-checked forms in one statement went to a cross product on
  fresh tables (6.4 s in the demo). UI-05 drives each list from its own table with per-row lookups (12 ms). Other reads may deserve the
  same look at integration.
- **UI-F4 (B02-B suspension):** the history read shows nothing until the platform suspends a workspace; the suspension and resume
  controls stay disabled (HELD) as the writers stand.

## DEMO environment (MC04 §8 DEMO-ENV-r1) as applied
- `api.ui_workspace_status` (UI-01) returns `environment_kind` ('DEMO' only under the database's own `sas.live_synthetic_marker()`, else
  'UNVERIFIED'), `synthetic_scope`, and `production_allowed`, `outbound_allowed`, `operational_activation` (always false here).
- The screen shows DEMO only when all five fields say so (`isDemoEnvironment`); otherwise UNVERIFIED and every action disabled.
- The server refuses every command without the marker (`api.ui_require_demo_environment`, UI-06, HELD `ENVIRONMENT_NOT_DEMO`), so a
  browser cannot claim DEMO (U0-03: a client environment field is `invalid_request`). Reads stay open (local work continues).
- Hosted: no hosted synthetic write is made by the UI thread; the Lead's hosted attestation decides.

## Open questions
1. Read gates: the staff list requires GrantAuthority or RevokeAuthority at the scope. Should list reads have their own read capabilities?
4. Language: `web/workspace-locales.json` is an engineering draft (468 messages); native/domain review is the Owner's.
5. Suspension history read gate: every current root member may see why and since when the workspace is suspended (UI-02). Agree?
6. UI-F3: should a support-principal and consent-record pick list exist (new read), or stay typed ids?
7. UI-F5: should attribute sensitivity labels come from a registry (pick list), and is ResolveEffectiveConfiguration the right list gate?
8. UI-F6: confirm the hold key name `PROFILE_ACTIVATION_PROOF_HELD` for 043 B-15, and that preview is recorded as a command.
9. UI-F7: should role keys, item kinds, rounding rules and barcode types come from registries (pick lists)? Until then they stay typed.
10. UI-F8: confirm the console hold name `UNIT_REGISTRY_NOT_ADMITTED` and the read gates of UI-04 (the writers' own actions).
11. UI-05 gates: forms and captures on `CaptureOccurrence`; duplicate cases on `ResolveDuplicate` or `CaptureOccurrence`; opening status for
    every member. Agree? And UI-F9: name forms by `schema_version` until C049 gives forms a name and label registry?

## Full merged suite (`tests/postgres.py`) on this branch
See the latest line below (filled after each run).
- 2026-12-11, commit `92b7be8` (B02-A): `python3 tests/postgres.py` (unchanged shared file, Chromium) → **EXIT 0**, every merged suite
  passing with the UI files present.
- 2026-12-11, commit `d5bac75` (B03-B, latest): `python3 tests/postgres.py` (unchanged shared file, Chromium) → **EXIT 0**. The ten UI
  suites were run separately the same day with `ui/tests/run_pg.py` → EXIT 0 (they join `tests/postgres.py` only through the handoff patch).
- MC04 ruling checked again after B03-B: still not on Drive.
