# Handoff B02-H — where I work (UI thread → Lead)

Branch `ui/workspace`. LOCAL CANDIDATE: not reviewed and not integrated. B02 catch-up (governance/B03.json UI-B02-A: context switch,
scope check, delegation). It builds on B02-A..B02-G, UI-00 and UI-F1.

## What the Lead does at integration
1. **Number the read migration** `ui/migrations/UI-12_work_context_reads.sql` (the next free number after UI-11's).
   - `api.ui_work_context(subject, tenant, scope)`. Rows by kind:
     - CURRENT: the caller's latest 051 context selection, with the place's name.
     - PLACE: each current scope where the 051 resolver gives the caller an ALLOW fact for SwitchContext (inheritance is OFF, so a root
       grant lists the workspace only). It carries the ids `api.switch_context` takes and a name (workspace, company, business,
       `site · code`, place code).
     - MYGRANT: the caller's own current, delegable ALLOW grants (via `iam.grant_terms`): what they may pass on.
     - MEMBER: the other current members: who a grant may be passed to.
     - ACTION: the registered SUPPORTED action keys: the pick list of "May I do this here?".
   - Gate: the caller is a current member at exactly this TENANT root. The rows are the caller's own; the writers check everything again.
   - Same rules as UI-01..UI-11: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored, writes nothing. No provider subject, payload hash or idempotency key in the rows.
2. **Apply `tests-postgres.py.patch`** in place of the B02-G one.
   - It is cumulative: UI-00, B02-A..B03-B, B02-D, B02-E, B02-F, B02-G and B02-H, twenty-two suites, key `ui_slices`.
   - The B04 suites then come from `ui/handoff/UI-B04/tests-postgres.py.after-B02-H.patch`.
3. The writers are used as they are; no backend file changes. They are all 051:
   - `api.switch_context`: "Work here".
   - `api.resolve_scope`: "May I do this here?". It records a decision and returns allowed + the fact.
   - `api.grant_authority` with `parent_grant_id`: "Pass this on". The route sends ALLOW, SCOPE_ALL and the registered default fields only.
   - An amount check, and record / field / context-rule checks, are HELD by the writer (H3). The console has no amount field for them, so
     an amount is refused before the database (`invalid_request`).

## What the screen does ("Where I work", B02 group)
- **Where you work now**: the current place, its level, change number and time.
- **Places you may work in**: one card per place, by name. Each card has two actions:
  - "Work here": the receipt shows the new change number, and the current place changes.
  - "May I do this here?": pick a kind of work. The server answers yes or no, with the reason in plain words (e.g. "a grant at a higher
    level does not carry down here").
- **Your authority you may pass on**: one card per passable grant. "Pass this on" takes:
  - a member picked from the server's list;
  - from (now or a time) and until;
  - whether they may pass it on further.
  The work and the place are filled from the grant itself, so they cannot be changed. Longer than one's own is refused in plain words, and
  nothing is written.
- Every refusal token of the three writers has plain words in three languages. Unit test UI-C18 checks this against the migrations.
  The fact behind each answer (`reason_code`) also has words, derived from the `ws.fact.*` rows.

## Open question for the Lead (18)
The console gives grants at the workspace root only ("Give authority for one branch or site" stays HELD, SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED),
and inheritance is OFF. So without a site-level grant, a member's list of places holds the workspace only. In the tests and the demo, the
one site-level grant is FIXTURE setup. Should the Staff screen's grant form take a place now (051 already accepts `scope_id`)?

## Evidence (local)
- `ui/tests/ui-b02h-postgres.mjs`:
  - UW-01: read gate (members only; a non-member is refused); nothing written.
  - UW-02: a root grant lists the workspace only. With a site grant, the site is listed by name. Work there (receipt; current place;
    replay). A place without a grant is refused, and so is a site under the wrong business (rule named).
  - UW-03: allowed at the root; ANCESTOR_GRANT_NOT_INHERITED at the site. An unknown place is refused with its rule named; an amount is
    refused before the database.
  - UW-04: the owner gives staff a passable grant, and staff passes it to the clerk. Longer than one's own → delegation_exceeds_parent;
    a member who does not hold the grant cannot pass it on (not allowed). Refusals write nothing. The clerk then may work in the workspace.
  - Red first: all four failed before the route and adapter existed.
- `ui/tests/ui_b02h_browser.py`:
  - UW-05: three languages; the places by name with both actions; one's own grant with "Pass this on". A member without the authority
    sees "0 actions allowed" and nothing to pick.
  - UW-06: work at the main branch; ask about opening a site there (no, with the reason). Pass on to staff: too long is refused in
    words, within one's own dates it is done.
  - UW-07: 320 / 360 / 390 px with no sideways scroll.
- Screenshots (Drive "UI screenshots 2026-12-11"): UI-B02-H_{BN,ENG_BNG,EN}-59-workplace, UI-B02-H_EN-60-work-here,
  UI-B02-H_EN-61-passed-on.
