# Handoff UI-B04 — B04 screens, PROVISIONAL (UI thread → Lead)

Branch `ui/workspace`. **PROVISIONAL**: built against the B04 writers on `b04/workspace` (head `af3476a`; migrations 067–078), which are
not on canonical. The B04 screens were tested only on a LOCAL branch that merges `b04/workspace`. That branch was never pushed.
Every B04 screen carries the PROVISIONAL mark until its writers reach canonical. Not reviewed, not integrated.

## What works on canonical today (no B04 migrations)
- The B04 screens are listed under their own group with the PROVISIONAL mark and the plain reason.
- Every B04 step answers **HELD** before the database:
  - not-built steps with the writer's own hold key (for example `POSTING_NOT_ADMITTED`);
  - the S11 and S1 steps, and the budgets-and-credit and books reads, with `B04_NOT_ON_CANONICAL` (the adapter maps a missing function, 42883, to that hold;
    never a generic failure).
- `ui/tests/run_pg.py` applies `ui/migrations/b04/*` and runs the `*b04*` suites only where migration `077_*` exists. Elsewhere it reports
  them as **skipped**, never as passed.

## What the Lead does when the B04 writers reach canonical
1. **Number the read migration** `ui/migrations/b04/UI-07_b04_treasury_reads.sql` after 078 (and after UI-08). It is applied only after the
   B04 chain.
   - `api.ui_b04_treasury(subject, tenant, scope)`. Gate: any of PublishBudget, ReserveHeadroom, ReleaseCommitment or PublishCreditPolicy
     at exactly the TENANT scope. Rows:
     - ENTITY (name, base currency)
     - PERIOD
     - BUDGET (version, is current, approved, open commitments, still free, as `tre.open_commitments` computes them)
     - COMMITMENT (amount, remaining by `tre.commitment_remaining`, the budget of its ISSUE event)
     - CREDIT (party name, limit, validity)
     - APPROVAL: effect-approval requests of the three money actions — state, final APPROVE review id, used (an enforcement names it),
       the caller's own.
   - `api.ui_b04_effect_basis(subject, tenant, scope, action, request)`. Proves the action, then normalises the request exactly as the
     writer reads it:
     - budget: currency = the entity's base, version = next;
     - reservation: entity and currency from the budget;
     - credit: scope = the workspace root, version = next.
     It then computes the digest with the writer's OWN digest function (`tre.publish_budget_digest`, `tre.reserve_headroom_digest`,
     `tre.credit_policy_digest`). Writes nothing.
   - Same rules as UI-01..UI-08: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject,
     READ COMMITTED, audit tenant context set and restored.
   - **UI-13** `ui/migrations/b04/UI-13_b04_books_reads.sql` (number it after UI-07): `api.ui_b04_books(subject, tenant, scope)`.
     Gate: DefineFiscalPeriod or PublishChartOfAccounts at exactly the TENANT scope. Rows:
     - ENTITY (name, base currency, the next chart revision = plans already published, which the writer compares again under its lock);
     - PERIOD (company · first – last day, state);
     - CHART (registered `account_definition_ref` charts of schema `b04.chart_of_accounts.r1`: version key, how many accounts, window);
     - PLAN (published plans: chart, revision, in effect from);
     - ACCOUNT (company · code, kind, currency);
     - APPROVAL: the 052 requests of the two actions — state, the approved payload, the final APPROVE review id, used (ADOPTED), the
       caller's own.
     Plus `api._ui_b04_json(bytea)` (private, definer only): the chart document's account count, NULL for bytes that are not JSON.
2. **Apply `tests-postgres.py.after-B02-H.patch`** on top of the B02-H patch (which replaces the B02-G one; it is cumulative). It adds `ui-b04-postgres.mjs`, `ui_b04_browser.py`,
   `ui-b04s1-postgres.mjs` and `ui_b04s1_browser.py`.
3. **Remove the PROVISIONAL mark** from `b04_treasury` once S11 is on canonical, and from `b04_ledger` (Books) once S1 is
   (`provisional: true` in `web/workspace.js`). The held
   screens keep it until their own writers land.

## How a money step goes (S11: budget, set money aside, credit limit)
1. **Ask for approval.** The server computes the amount, currency and digest of exactly this step (`ui_b04_effect_basis`) and opens an
   effect-approval request (041 `api.request_effect_approval`). The receipt names the request.
2. **Two other people approve it** on the Reviews screen (B02-D, `api.review_action`). The requester cannot.
3. **Use it once.** The writer is sent the request as normalised in step 1, plus the review:
   - `api.publish_budget` and `api.publish_credit_policy` take `review_id`;
   - `api.reserve_headroom` finds its approval by digest.
   Any other value is refused **not approved** (C1E01 `APPROVAL_INVALID`, nothing written). The console now maps C1E01 to
   `409 not_approved {reason}` with its own plain words. It used to answer `503 unavailable`.
4. **Let go of set-aside money** (`api.release_commitment`, RELEASE only): a reason and the confirm tick.
   CONSUME (actual spend) is HELD `ACTUAL_SPEND_NOT_ADMITTED`.

## How a books step goes (S1: accounting period, list of accounts; 067 D-36)
1. **Ask for approval** of exactly the period (company, first and last day) or the chart revision (company, the next change number shown
   by the server, a registered chart, in effect from). This is a 052 `api.request_action` (NONMONETARY request). Before calling it, the
   adapter checks that the S1 writer exists (`to_regprocedure`), because the request writer is on canonical and would otherwise accept a
   request no writer can use.
2. **Two other people approve it** on the Reviews screen (`api.review_action`). It is listed there as "Accounting period" or "List of
   accounts".
3. **Use it once**, requester only: `api.define_fiscal_period` / `api.publish_chart_of_accounts` with every value taken from the approved
   request plus its final review. Nothing is typed. A used approval is a conflict (`request_already_adopted`).
- **Add a new list of accounts** stays HELD `EVIDENCE_PRODUCER_HELD`: registering a chart needs C/299 RegisterEvidenceArtifact (058,
  HELD). In tests and the demo the chart is FIXTURE setup (`ui/tests/lib-ui-chart.mjs`, the B04 slice's own way).
- New route field rule `date` (a calendar day that exists: `2027-02-30` is refused before the database, because the request writer
  takes any payload). New client field type `date`.
- UI-F20: a 23P01 refusal (exclusion, e.g. `fiscal_period_overlap`) is now `422 refused_invalid {reason}`. It used to answer `503 unavailable`.

## Route decisions to confirm
- 72 B04 commands are HELD in the route with their writer's exact key (`ui/reports/COVERAGE.json`). 11 screens group them: ledger,
  period close, open items, stock, transfer, quality, purchase, tenders, bank, costing, group.
- The four held contracts that have no route stay off the screens.

## Evidence (local, on `ui/b04-local` = `ui/workspace` + merge of `b04/workspace`, never pushed)
- `ui/tests/ui-b04-postgres.mjs` U4-01..07 all PASS:
  - gates;
  - the budget flow through two reviews;
  - an approval used twice, and a different amount, refused with nothing written;
  - reserve, then release and release again;
  - the credit limit;
  - all 72 held commands, with nothing written;
  - a reject;
  - without UI-07, HELD `B04_NOT_ON_CANONICAL`.
- Red first: without the C1E01 mapping, U4-02 FAILS (`unavailable`).
- `ui/tests/ui_b04_browser.py` UB4-01..05 all PASS: three languages, phone widths, approve with the receipt kept, a refused and an accepted use of an approval, held screens.
- `ui/tests/ui-b04s1-postgres.mjs` UB1-01..05 all PASS (red first: all five FAILED before UI-13, route and adapter):
  - gates; the period flow through two reviews; a used approval, a day that does not exist and an overlapping period refused with
    nothing written;
  - the chart: published as revision 0 with its 4 accounts; a second approval naming revision 0 refused (`chart_revision_not_next`);
  - registering a chart HELD; a member without the action, and another member using the requester's approval, refused;
  - without UI-13 and the writers, HELD `B04_NOT_ON_CANONICAL`.
- `ui/tests/ui_b04s1_browser.py` UB1-06..08 all PASS: three languages; use the chart approval (nothing typed) and see the accounts; ask
  for an April period and see it on a reviewer's queue; 320 / 360 / 390 px.
- UB4-04 now checks "add a new list of accounts" in place of "set the chart of accounts" (that is a supported step now).
- Findings: UI-F13, UI-F14, UI-F15, UI-F20, UI-F21 (see `ui/reports/STATUS.md`).
