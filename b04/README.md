# CORE 10 ERP — B04 pre-build (isolated)

Branch: `b04/workspace`. Created 2026-12-10 from `origin/b03/workspace` at `c492456`. That commit holds the pre-built B03 slices 058–064.
The canonical branch `ccr-8b686ba2-vitt45` was merged in once, in one direction only, at `5aa7c36` (PR #53). Its tree is identical to
`5a7d550`, whose exact-head CI run 48544746008 succeeded. That merge is commit `1108f7c`.

Writer here: one separate Claude Code session, the B04 pre-build thread. It is not the Lead. The Lead is the only writer of the
canonical branch, decides when B04 is admitted, and assigns the final migration numbers.

## 1. Purpose (Owner instruction, 2026-12-10)

Build B04 now, in parallel and in isolation, while B03 finishes. When B03 exits and B04 is admitted, the Lead takes the finished
slices with review, CI and merge, instead of building them from scratch. This branch has no connection with the canonical branch
except the one-way sync in section 5.

B04 is "Transactional stock, money, procurement and treasury" (FIN, INV, PAY, PUR, TRE). Master R02: 136 tables, 79 commands,
9 owned workflows, 13 held contracts. Exit gate: exact balanced journal and quantity/cost reconciliations, concurrent reservations,
3-way match, rollback on injected failure, one effect per occurrence, manual payment without gateway. Recovery rule: disable posting
on mismatch; preserve receipts; reconcile and use approved reversal/correction, never delete ledger.

## 2. Owner's standing rule on decisions (verbatim, `governance/B02.json` owner_standing_instruction_2026_12_08)

Decision ID C10-OWNER-STANDING-2026-12-08-70361b8e188f.

> কোনো কিছুর তথ্য দিতে পারবো না, সব কিছু দেওয়া আছে। কোনো কিছুর জন্য তো অপশন দিয়ে লক করা যাবে না। সিদ্ধান্ত যখনই লাগবে তখন ওই সিদ্ধান্ত যেটার জন্য থাকবে ওইটাও থাকবে, উল্টোটাও থাকবে। আমি বাস্তব লাইফে যেটা ব্যবহার করবো সেটাই, ঠিক আছে? কোনো ধরনের আমি সিদ্ধান্ত দেবো না, কোনো কিছুর জন্য আর যেন না আটকায়।

What this means here:

- Never ask the Owner for information or a decision.
- A business choice becomes a setting with both directions. Until a value is set, the safest default applies: off, approval
  required, or UNKNOWN (never zero). No value is invented.
- Mandatory controls never become optional: native effect basis, independent review, balanced journal, append-only ledger, RLS,
  idempotency and replay, one effect per occurrence.
- A technical choice is decided here and written in `b04/DECISIONS.md`.
- A question that needs an MC04 ruling goes into `b04/reports/MC04_QUESTIONS.md`, bundled, each with a recommended answer. The
  affected part stays HELD (refused before any write, with its re-entry) and the rest continues.
- Gate PASS + exact-head CI + MC04 verification = approval. Hosted, deploy, production, real data, money, credentials, schedules and
  real root stay closed.

## 3. Sources, in order of precedence

1. MC04 rulings in Drive folder 10_AGENT_WORK_REPORTS:
   - the 16:08 B02 exit ruling (`14VG7xykYiavxW3eyT3iurHhdQxHA_eNh_6vvylSW_qs`): C1 forward-edge rule, C024, C029/TR-01..TR-08,
     C035, WF-CLOSE/COUNT/QUALITY, DEF-B02-07;
   - the B03 admission verification of 2026-12-09 (`1yIAjyfw4eRP3peSDkZXqF2FlFa6lgxGljvevduy44o4`): C006, C032, C035, C036 triggers;
   - the B03 pre-build Q1/Q2 ruling of 2026-12-08 19:53 (`1RD7w8piDh-rrr5JO5PpPiGJCQ3gz9zgS4KfuJ4TkiFU`): C22 ApproveOpening native
     INV/FIN posting stays B04; Q-2(c) isolated synthetic private producer precedent;
   - the B02 exit readback (`19K2OTmEPG9vFcQjQm1PlRxB5wOad0qdMW9KG_IId8QM`) and bounded readback 2
     (`1XJr6ZUovMKjjc61TIjYRYqlaSl2tDOUxe4vtn5bVQoU`): DoD 11 and DoD 16 carries to B04, 056(c) native cap semantics before the first
     B04 money writer, 40P01 recovery carry.
2. `governance/B02.json` and `governance/B03.json`: every carried or HELD record whose re-entry names B04
   (`downstream_admission_preconditions.before_b04_admission`, `package_gate.exit.held_reentry`, `package_gate.admission.carried_records`).
3. Master R02: `01_TABLE_DESIGN_CANDIDATE.json`, `02_COMMAND_DESIGN_CANDIDATE.json` and the execution pack, under
   `origin/img/workspace:img/sources/` with `SHA256SUMS`. Read them into a scratch folder outside the repo; never commit them here.
4. The thread contracts K-1..K-7 in `governance/B02.json` (`thread_contracts`). Extensions for B04 are proposals only: a K-3 slice
   map for 065 onward and K-6 key prefixes `b04.*`.

## 4. Build protocol and hard limits

Protocol, per slice, in the order of `b04/reports/SLICE_PLAN.md`:

1. Write the failing test first: `tests/b04-<slice>-postgres.mjs`, synthetic data only.
2. Then the migration: `migrations/067_b04_…sql` onward (067-078 since the sync on canonical 565850d, which holds the B03 065/066). Numbers are provisional; the Lead assigns the final ones.
3. Run the full `tests/postgres.py` and record the result honestly in `b04/reports/STATUS.md`. PASS means the named suite was run
   here, on a throwaway local PostgreSQL 17 with synthetic data, and exited 0.
4. Commit and push to `b04/workspace`. When a slice is complete, its handoff note says READY_FOR_INTEGRATION.

Rules: never invent a value, never fake a parent table, never lift a B02 or B03 hold. A forward link to a later package is
CLOSED_OPTIONAL_LINK (DB-enforced NULL, no FK, no fake parent) unless the readiness check names it HELD.

Hard limits:

- Push only to `b04/workspace`. Never push to `ccr-8b686ba2-vitt45` or any other branch. No pull request, no merge, no CI dispatch,
  no workflow change, no schedule.
- No Supabase, Cloudflare or other hosted action; no credentials; no real data.
- Google Drive is read-only, except this thread's own report documents in 10_AGENT_WORK_REPORTS.
- Shared files (`tests/postgres.py`, `tools/b02_gates.py`, `tests/fixtures/*`, `.github/workflows/*`, `governance/*.json`): change
  them only in the local working copy to run tests. Deliver every change as a patch under `b04/handoff/<slice>/`.
- Do not write "pass" without running the test, or "done" without finishing.

## 5. One-way sync

After each B03 slice merges in the canonical branch, merge the canonical branch into `b04/workspace`, one direction only, at its
latest commit whose exact-head CI succeeded. The canonical version wins for every B03 slice already merged there; the
`b03/workspace` version is kept for the rest. Then re-run the B04 suites and the full `tests/postgres.py`, and record the result in
`b04/reports/STATUS.md`. Never merge this branch into another branch.
