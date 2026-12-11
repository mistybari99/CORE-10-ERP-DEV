# Handoff B02-B — support access, workspace suspension, resource mode (UI thread → Lead)

Branch `ui/workspace` (base a5ca4b87, exact-head CI success). LOCAL CANDIDATE, not reviewed, not integrated. Builds on B02-A.

## What the Lead does at integration
1. **Number the read migration.** `ui/migrations/UI-02_workspace_lifecycle_reads.sql` → next free number after UI-01's
   (read-only `api.ui_tenant_lifecycle` — the workspace's own suspension/resume history from `sas.tenant_lifecycle`; `api.ui_resource_mode` —
   the mode in force and what OPTIONAL / MANDATORY / EXPORT work gets now, through the writers' own `sas.resource_admission`, no provider or
   project reference). Same rules as UI-01: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ
   COMMITTED, gate = current tenant-root membership at exactly this scope.
2. **Apply `tests-postgres.py.patch` instead of the B02-A one** (it is cumulative: B02-A and B02-B suites, receipt key `ui_slices`).
3. Support access uses the merged writers as they are: `api.support_grants` (read, GrantSupport or RevokeSupport), `api.grant_support`
   (≤ 72 h, the tenant's consent evidence, needs the support lifecycle mode configured), `api.revoke_support`. No new writer.
4. Suspend and resume are **HELD in the route** (never reach the database): `SuspendTenant` is not grantable (`iam.grantable_action`) and
   resume is the platform branch (`api.resume_tenant` via `_platform_tenant_actor`). The screen shows both disabled with the plain reason.

## Route change (UI-owned file)
`classifyRefusal` now passes a writer's own refusal token (`^[a-z][a-z0-9_]{2,80}$`, e.g. `support_expiry_outside_policy`) as `reason` for
refused_invalid / conflict, so the screen can say which rule refused in plain words (`ws.reason.*`, 22 tokens, all three languages).
Any other database text (constraint names, values, detail) is still never passed on (UI-R06).

## Tests
`npm test` (UI-R06, UI-C05, UI-C07 added/changed); `ui/tests/ui-b02b-postgres.mjs` UB2-01..05; `ui/tests/ui_b02b_browser.py` UB2-06..10.
