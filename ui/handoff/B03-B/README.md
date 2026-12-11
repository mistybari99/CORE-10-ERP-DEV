# Handoff B03-B — paper forms and capture, duplicate review, opening import status (UI thread → Lead)

Branch `ui/workspace` (base a5ca4b87, exact-head CI success). LOCAL CANDIDATE, not reviewed, not integrated. Builds on B02-A..B03-A.

## What the Lead does at integration
1. **Number the read migration.** `ui/migrations/UI-05_capture_duplicate_opening_reads.sql` → next free number after UI-04's.
   - `api.ui_paper_forms` — FORM rows (form version, key, revision, scope, name = `schema_version`, start, in force now by the 063
     `form_superseded` rule, capture possible for the caller = in force + `CaptureOccurrence` in the form's allowed actions + the caller's
     own proof at the form's scope, the form hash `api._payload_hash(field_schema)`, the typed fields) and CAPTURE rows (newest 200
     `CaptureOccurrence` receipts: origin, when it happened, CAPTURED / CONFLICT, the case it opened, non-sensitive facts).
     Gate: `CaptureOccurrence` at exactly this TENANT scope. Forms visible only under the live synthetic marker (063 RLS).
   - `api.ui_duplicate_cases` — one row per case (newest 200, open first): both entries (origin, time), the shared identity facts, state,
     decision, reason, and "may resolve" (OPEN and the caller's own `ResolveDuplicate` proof at the case's opening-receipt scope).
     Gate: `ResolveDuplicate` or `CaptureOccurrence` at exactly this TENANT scope.
   - `api.ui_opening_status` — BATCH and CROSSWALK rows (no source hash, artifact, row facts or legacy key). Always empty in B03.
     Gate: current tenant-root membership (as `api.ui_workspace_status`).
   - private helper `api._ui_form_facts(schema, values, only_identity)` (no grant): declared, non-sensitive fields in form order.
   - Same rules as UI-01..UI-04: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored; `_prove_scoped` proofs insert nothing.
2. **Apply `tests-postgres.py.patch` instead of the B03-A one** (cumulative: B02-A..B03-B, ten suites, receipt key `ui_slices`).
3. Writers used as they are (no new writer): `api.capture_occurrence`, `api.resolve_duplicate` (063). The adapter sends
   `evidence_ids: []` always (non-empty is HELD by the writer) and `form_schema_version_id = form_version_id`.

## Route decisions to confirm
- HELD in the route (never reach the database), each with its writer's own hold key: new form `FORM_PRINT_MAPPING_HELD`, capture with
  evidence `CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED`, offline replay `OFFLINE_ACTIONS_OFF` (ReplayEnvelope NOT ROUTED in the B03 matrix),
  "two different events" `DEDUP_DECISION_NOT_PROVEN`, opening staging `OPENING_EVIDENCE_PAIR_NOT_ADMITTED`, opening approval
  `OPENING_POSTING_HELD`, crosswalk `CROSSWALK_HELD`.
- The route takes `decision` = `SAME_OCCURRENCE` only (the row fills it); the reason is typed by the person.
- Held by the writer and shown before sending: a field the form marks sensitive (`CAPTURE_SENSITIVE_FACT_HELD`) and REFERENCE fields
  (`CAPTURE_REFERENCE_NOT_ADMITTED`) are shown disabled with the plain reason and never sent.

## Finding fixed inside the slice
The first version of the two list reads joined receipts, occurrences and forms in one statement; on fresh (never analysed) tables the
planner chose a cross product and evaluated the RLS-checked form lookup ~21 000 times (6.4 s for 2 cases / 29 occurrences in the demo).
Both lists are now driven by at most 200 rows of their own table with per-row id lookups (12 ms). Worth a look for other reads that join
RLS tables at integration.

## Tests
`npm test` 121/121 (UI-C11 added); `ui/tests/ui-b03b-postgres.mjs` UE-01..03; `ui/tests/ui_b03b_browser.py` UE-04..08 (Chromium, phone
widths, BN / Eng-Bng / EN). The form version is FIXTURE setup through `api._publish_synthetic_form_version`, as
`tests/b03-exit-postgres.mjs` does; captures and the duplicate decision go through the console route.
