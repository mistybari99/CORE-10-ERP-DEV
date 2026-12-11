# Handoff B02-F — members and reviewer roles (UI thread → Lead)

Branch `ui/workspace`. LOCAL CANDIDATE: not reviewed and not integrated. B02 catch-up (governance/B03.json UI-B02-A: members, roles).
It builds on B02-A..B02-E, UI-00 and UI-F1.

## What the Lead does at integration
1. **Number the read migration** `ui/migrations/UI-10_reviewer_roles_reads.sql` (the next free number after UI-09's).
   - `api.ui_reviewer_roles(subject, tenant, scope)`. Rows by kind:
     - ROLE: the registered role keys (051 `iam.role_key`), with their kind.
     - ASSIGNMENT: the head (highest version) of `iam.role_assignment` for each role and person at this scope. It carries the operation
       (ASSIGN / REVOKE), the version that `api.assign_role_key` compares, the validity, `holds_role` (ASSIGN and valid now) and the
       REVOKE reason.
     - MEMBER: the current ACTIVE root members (the people a role can be given to). The writer checks membership again.
   - Gate: RegisterRoleKey or AssignRoleKey, at exactly this TENANT scope (`api._prove_scoped`, which inserts nothing).
   - Same rules as UI-01..UI-09: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored. No provider subject, payload hash or idempotency key in the rows.
2. **Apply `tests-postgres.py.patch`** in place of the B02-E one.
   - It is cumulative: UI-00, B02-A..B03-B, B02-D, B02-E and B02-F, eighteen suites, key `ui_slices`.
   - Superseded by the cumulative B02-G patch (`ui/handoff/B02-G/tests-postgres.py.patch`) when both are integrated together. The B04
     suites then come from `ui/handoff/UI-B04/tests-postgres.py.after-B02-G.patch`.
3. The writers are used as they are; no backend file changes:
   - 040 `api.add_member` (AddMember).
   - 051 `api.register_role_key` (RegisterRoleKey; kind REVIEWER only).
   - 051 `api.assign_role_key` (AssignRoleKey): ASSIGN with the head version and an optional end time; REVOKE with the head version and a
     reason. Giving a role to yourself stays refused by the writer (42501); the screen says it in plain words.

## What the screen does ("Reviewer roles", and one action on "Staff")
- **Who has which role**: one card per role and person, with the last change (Given / Taken back), whether they have it now, the
  version, from / until and the reason.
  - "Take this role back" needs a reason and the confirm tick. The version is filled from the row.
- **Roles**: each registered role. "Give this role" picks a current member from the server's list; the version is filled from the row.
- **Action**: create a reviewer role (role key; kind Reviewer).
- **Staff screen**: "Add a member" takes the person's id and an optional end time (AddMember).
- Every refusal token those writers raise has plain words in three languages. Unit test UI-C16 checks this against the migrations.

## Open question for the Lead (16)
AddMember takes a person id typed in. There is no invite flow or person search yet (invites are a separate B02 catch-up item). Should invites come before members are added by id, or is the id form enough for B02?

## Evidence (local)
- `ui/tests/ui-b02f-postgres.mjs`:
  - UF-01: read gate (a member without either role action and a non-member are refused); nothing written.
  - UF-02: register a role; replay; the same key again is a conflict; another kind is refused before the database.
  - UF-03: give (version 0 → 1); stale version refused; giving to yourself refused; take back (→ 2, ended); unknown role refused.
  - UF-04: add a member; replay; again is a conflict; a member without AddMember is refused; nothing written.
  - Red first: all four failed before the route and adapter existed.
- `ui/tests/ui_b02f_browser.py`:
  - UF-05: three languages; a member without authority is told once.
  - UF-06: give a role through the screen, take one back (reason + tick), add the newcomer on the Staff screen; each receipt stays in view.
  - UF-07: 320 / 360 / 390 px with no sideways scroll.
- Screenshots (Drive "UI screenshots 2026-12-11"): UI-B02-F_{BN,ENG_BNG,EN}-52-roles, UI-B02-F_EN-53-role-given,
  UI-B02-F_EN-54-role-taken-back, UI-B02-F_EN-55-member-added.
