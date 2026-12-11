# Handoff B02-D — the review queue (UI thread → Lead)

Branch `ui/workspace`. LOCAL CANDIDATE: not reviewed and not integrated. B02 catch-up (MC04 §7): a "Reviews" screen over the merged
B02 review writer. It builds on B02-A..B03-B, UI-00 and UI-F1.

## What the Lead does at integration
1. **Number the read migration** `ui/migrations/UI-08_review_queue.sql` (next free number after UI-06's).
   - `api.ui_review_queue(subject, tenant, scope)`: REQUEST rows of this workspace in state SUBMITTED/PENDING that have a PENDING stage, that
     the caller did not ask for and has not decided yet, newest 200. Columns: the request id, action key, amount and currency (effect-approval
     requests only), state, and exactly what `api.review_action` compares again (request version, stage key, stage id, route version =
     `coalesce(genesis_route_id, policy_version_id)`, payload hash), required reviewers, approvals so far, review window end, created.
   - Gate: `ReviewAction` at exactly this TENANT scope. Whether the caller may decide a given request is decided again by the writer.
   - Every request (036 `_open_request`, 052 `RequestAction`) has a review intent binding, so `api.review_action` reviews effect-approval
     requests too (the B04 money approvals are reviewed on this screen).
   - Same rules as UI-01..UI-06: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored.
2. **Apply `tests-postgres.py.patch`** in place of the UI-00 one (cumulative: UI-00, B02-A..B03-B, B02-D; fourteen suites, key `ui_slices`).
3. Writer used as it is: `api.review_action` (052), evidence ids always `[]` (no evidence picker yet), the idempotency key per attempt.

## What the screen does
- Each waiting request with its amount, how many approvals it has of how many, and until when it can be decided.
- **Approve** (a reason) and **Reject** (a reason and the confirm tick). The receipt stays in view after the request leaves the list (UI-F15).
- The requester never sees their own request there; if they try, the server refuses (`reviewer_not_independent`).

## Evidence (local)
- `ui/tests/ui-b02d-postgres.mjs` UR-01..03 (gates; approve, replay, independence, already decided, stale version, payload and route
  mismatch with nothing written; reject); `ui/tests/ui_b02d_browser.py` (three languages, phone widths, approve with receipt).
- Findings: UI-F13 (no idempotency key on `api.request_effect_approval`), UI-F14 (a reviewer sees only the action, amount and currency).
