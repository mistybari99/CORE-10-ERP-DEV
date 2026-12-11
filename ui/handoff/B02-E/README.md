# Handoff B02-E — business and sites (UI thread → Lead)

Branch `ui/workspace`. LOCAL CANDIDATE: not reviewed and not integrated. B02 catch-up (governance/B03.json UI-B02-A: org / business /
site / location). It builds on B02-A..B02-D, UI-00 and UI-F1.

## What the Lead does at integration
1. **Number the read migration** `ui/migrations/UI-09_business_hierarchy_reads.sql` (next free number after UI-08's).
   - `api.ui_business_hierarchy(subject, tenant, scope)`. Rows by kind:
     - ENTITY: the legal companies.
     - BUSINESS: the businesses, with the entity of their current association, state and version.
     - SITE: state and version exactly as 042 `api._site_event` computes them (last event; sequence number, 0 before any).
     - LOCATION: the locations.
     - PROFILE: the READY / PUBLISHED profile versions that ProvisionBusiness accepts.
     - EVIDENCE: the tenant's evidence records, newest 200, by id, media type and capture time only. There is no body and no object
       reference. The site and business lifecycle writers take these ids.
   - Gate: any one of ProvisionLegalEntity, ProvisionBusiness, TransitionBusinessLifecycle, ConfigureLocation, CreateSite, PauseSite,
     ResumeSite or CloseSite, at exactly this TENANT scope (`api._prove_scoped`, which inserts nothing).
   - Same rules as UI-01..UI-08: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored.
2. **Apply `tests-postgres.py.patch`** in place of the B02-D one.
   - It is cumulative: UI-00, B02-A..B03-B, B02-D and B02-E, sixteen suites, key `ui_slices`.
   - Superseded by the cumulative B02-F patch (`ui/handoff/B02-F/tests-postgres.py.patch`) when both are integrated together. The B04
     suites then come from `ui/handoff/UI-B04/tests-postgres.py.after-B02-F.patch`.
3. The writers are used as they are; no backend file changes:
   - 050 `api.provision_legal_entity`: the caller's idempotency key is the setup key. `registration_ref` is always NULL (R-06 HELD).
   - 050 `api.provision_business`.
   - 050 `api.configure_location`.
   - 050 `api.transition_business_lifecycle`.
   - 051 `api.command_create_site`, `api.command_pause_site`, `api.command_resume_site`, `api.command_close_site`.

## What the screen does ("Business and sites", B02 group)
- **Sites** are listed with their state and version.
  - An open site can get a place, be paused (reason + the record of the plan for stock and staff) or be closed.
  - A paused site can be reopened (the record of the check + at least one settling record) or closed.
  - Closing asks for the confirm tick.
- **Businesses**:
  - Open a site under a business.
  - Pause, reopen or archive the business. This needs its version (filled from the row), a reason, the check record and settling
    records, and the confirm tick.
- **Legal companies** are listed with their currency and country code. **Places** are listed under their site.
- **Actions**: add a legal company; add a business (company, profile, language, currency, time zone, start time).
- Evidence records are picked from the server's list. Nothing is computed in the browser.
- Every refusal token those writers raise has plain words in three languages. Unit test UI-C15 checks this against the migrations.

## Finding for the Lead (UI-F17, backend, not changed here)
`ProvisionLegalEntity`, `ProvisionBusiness`, `ConfigureLocation` and `TransitionBusinessLifecycle` have no `iam.grantable_action` row.
`PublishLocalePolicy` and `ProvisionBusinessHierarchy` have none either. As a result:
- `api.grant_authority` cannot grant these actions.
- The 051 resolver (`iam.resolve_scope_fact`, used by `api.ui_my_authority` and `api._prove_scoped`) reports them as `ACTION_NOT_REGISTERED`.
- Yet the 050 writers prove them with the 040 `api._mint`, which accepts a grant row inserted directly. The UI suites do this as FIXTURE
  setup, as `tests/b02-business-hierarchy-postgres.mjs` does.

The screen shows the server's fact honestly. Those four action cards say "This action is not registered" and the caller's authority
count leaves them out. In a real tenant nobody can be given them today. Deciding is the Lead's / Owner's call: register them (R-03
registry) or hold them. The UI needs no change either way.

## Evidence (local)
- `ui/tests/ui-b02e-postgres.mjs`:
  - UH-01: read gate; nothing written.
  - UH-02: company and business; replay; refusals for a different currency and an unknown time zone.
  - UH-03: site open / place / pause / second pause refused / stale version refused / reopen / close; site under an unknown business refused.
  - UH-04: business pause with a stale version refused, then done; a member without CreateSite is refused; a missing field is refused
    before the database; nothing written.
  - Red first: all four failed before the route and adapter existed.
- `ui/tests/ui_b02e_browser.py`:
  - UH-05: three languages; a member without authority is told once (UI-F16).
  - UH-06: open a site through the screen; nothing is sent while a field is missing; reopen the paused site with records picked from the list.
  - UH-07: 320 / 360 / 390 px with no sideways scroll.
- UI-F16 (all screens): when the screen's read is refused, the refusal is said once, not once per sub-list.
