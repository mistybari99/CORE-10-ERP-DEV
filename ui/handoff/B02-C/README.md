# Handoff B02-C — configuration settings, profile activation preview (UI thread → Lead)

Branch `ui/workspace` (base a5ca4b87, exact-head CI success). LOCAL CANDIDATE, not reviewed, not integrated. Builds on B02-A and B02-B.

## What the Lead does at integration
1. **Number the read migration.** `ui/migrations/UI-03_configuration_and_profile_reads.sql` → next free number after UI-02's.
   - `api.ui_attribute_schemas` — the workspace's attribute definitions (055 `pol.attribute_schema`), each with the version in effect now
     from the resolver's own `api._resolve_attribute_schema` (the screen shows which version is in effect, it does not decide it).
     Gate: `ResolveEffectiveConfiguration` at exactly this TENANT scope (`api._prove_scoped`, inserts nothing); admission
     `sas.resource_admission('ResolveEffectiveConfiguration')`; audit tenant context set and restored as the 055 writers do.
   - `api.ui_profile_catalog` — businesses, profile versions, pack versions, method versions and activation plans (state, result, reasons,
     previewed) for the profile screen. Gate: any of `ComposeProfile`, `PreviewActivation`, `ActivateProfile` at this scope. No manifest body,
     preview hash, payload hash or idempotency key.
   - Same rules as UI-01/UI-02: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED.
2. **Apply `tests-postgres.py.patch` instead of the B02-B one** (cumulative: B02-A, B02-B and B02-C suites, receipt key `ui_slices`).
   The B02-A `tests-session_browser.py.patch` is unchanged and still applies.
3. Writers used as they are (no new writer): `api.define_attribute` (055; the console sends `units` and `rule_handler` as NULL),
   `api.compose_profile`, `api.preview_activation` (043/053).

## Route decisions to confirm
- `preview_activation` is a **command** (it stores the preview and moves the plan to PREVIEWED), so it carries an idempotency key and
  returns a receipt-style summary (eligible / not eligible actions, open obligations count, reactivation mode, capabilities added/removed).
- **HELD in the route** (never reach the database), each with a plain reason in three languages:
  `ActivateProfile` → `PROFILE_ACTIVATION_PROOF_HELD` (the console's own name for kept hold 043 B-15: no proof can PASS yet);
  reference-type attribute → `ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED`; attribute with units → `ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED`;
  `EnableTracking` and reset → `PREVIEW_CHAIN_HELD`; publishing a setting value → `PUBLISH_SET_SOURCE_MEMBER_HELD`.
- The retry refusal (40001/40P01) now also carries the writer's own token (e.g. `stale_expected_version`), as conflict and refused_invalid do.
- New route rule `text[]` (1..1000 unique trimmed values) for `allowed_values`.

## Tests
`npm test` 118/118 (UI-R06 cases, UI-R08, UI-C07..C09); `ui/tests/ui-b02c-postgres.mjs` UC-01..04; `ui/tests/ui_b02c_browser.py` UC-05..09
(Chromium, phone widths, BN / Eng-Bng / EN). `ui/tests/run_pg.py` (all six UI suites) EXIT 0.
