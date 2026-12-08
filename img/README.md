# CORE 10 ERP — IMG workstream (isolated)

Branch: `img/workspace`. Created 2026-12-08 from the canonical branch `ccr-8b686ba2-vitt45` at `288fdca` (B02 slices A–F and H merged).
Owner: MD ALAMIN (mistybari99). Lead of this workstream: one separate Claude Code session, the IMG Lead (not CLAUDE-B02-LEAD-01). Integration into the canonical
branch: only CLAUDE-B02-LEAD-01, later.

## 0. R2 branch (Owner instruction, 2026-12-08 19:54; MC04 ruling 2026-12-08 16:08)

This is branch `img/workspace-r2`, created from `81905c1` (the sealed tip of `img/workspace`). For this one branch the Owner
instruction of 2026-12-08 19:54 replaces the "only this branch" rule of §4:

- Work only in `img/workspace-r2`, only under `img/`. `img/workspace` stays sealed at `81905c1` and is never changed.
- Base: canonical `ccr-8b686ba2-vitt45` at `85d5005` (pure merge of PR #34; tree equals `0366943`, exact-head CI `48049831733`
  succeeded), merged once, one direction only.
- Purpose: apply MC04 Part B (MC-IMG-02/07/08/09/10/11/13/15 AMEND, Part B3 protected settings), so that at B09 admission only the
  rebase and verification remain.
- MC04 Part B is binding and ranks above this README. A verbatim copy is in `img/sources/mc04/MC04_2026-12-08_PART_B.md` (the source
  document was read once through the Drive connector on the Owner's explicit instruction; full-document SHA-256 `33f99007…c92d`).
- Still: no pull request, no merge into any other branch, no workflow, synthetic data only. All other §4 limits apply unchanged.

## 1. Why this branch exists (Owner instruction, 2026-12-08)

The protected IMG part is built, corrected and tested here, separately. This branch has no connection with the canonical branch until
it is complete. After that, the CORE 10 Lead brings the finished work into the main system.

IMG = Islamiya Misty Ghar, one of the Owner's own businesses. In the Master, the protected IMG boundary is package B09
("Backup, restore, portability and protected boundary").

## 2. Owner's standing rule on decisions (verbatim, 2026-12-08)

> কোনো কিছুর তথ্য দিতে পারবো না, সব কিছু দেওয়া আছে। কোনো কিছুর জন্য তো অপশন দিয়ে লক করা যাবে না। সিদ্ধান্ত যখনই লাগবে তখন ওই সিদ্ধান্ত যেটার জন্য থাকবে ওইটাও থাকবে, উল্টোটাও থাকবে। আমি বাস্তব লাইফে যেটা ব্যবহার করবো সেটাই, ঠিক আছে? কোনো ধরনের আমি সিদ্ধান্ত দেবো না, কোনো কিছুর জন্য আর যেন না আটকায়।

What this means for the work here:

- Do not ask the Owner for information or decisions. Everything available is in `img/sources/` and in this branch.
- Technical decisions: you make them. Record each in `img/DECISIONS.md` with its reason and source pointer.
- Business choices (amount limits, durations, who approves, which behaviour a business uses): never invent a value and never ask.
  Make each one a configurable setting where both directions exist (on/off, this/that). Until a value is set, the safest state is
  the default: off, approval required, or UNKNOWN (never zero). The Owner chooses inside the system when he uses it.
- Mandatory controls are not decisions and never become optional: security, tenant isolation, truthful accounting, independent
  approval where required, provenance, and the protected-data rules.
- Nothing stops while waiting for the Owner.

## 3. Scope

1. Find every IMG-related input in the Master (`img/sources/r02/…R02.zip`). This covers the seven `img.*` tables of B09,
   RegisterBaselineEvidence, ProposeBridge and RecordParityEvidence, the IMG_BRIDGE activation lane,
   `09_PLATFORM_PROFILE_IMG_AUTHORITY_CONTRACT`, CP0015 `07_AUTHORITY_FINANCIAL_IMG_POLICY_BINDINGS`,
   07E35R `03_PROTECTED_ACTIVATION_ATTESTATION`, the PROTECTED_IMG_SEPARATE_GO contexts, and every other place that mentions IMG.
   List them in `img/inventory.md`.
2. Correct errors, gaps and contradictions as proposals in `img/master_corrections/` (exact old → new, reason, source pointer and
   hash). The Master itself is not edited.
3. Build unnumbered candidate SQL in `img/sql/` on top of this branch's `migrations/`. The seven `img.*` tables refer only to
   tables that already exist here (B01/B02 and the early OPS tables). Failing test first, then code, synthetic data only. Prove:
   - protected data does not reach another tenant and is not copied (B09 exit);
   - the baseline manifest works;
   - the bridge proposal works, with independent review;
   - the parity case works;
   - the scope binding works.

   IMG_BRIDGE stays HELD; nothing is activated.
4. Run the tests in your own environment. Use the Postgres that `tests/postgres.py` uses; if that is not possible, use
   PostgreSQL 17 and say so. Results go in `img/reports/`.
5. Keep `img/reports/STATUS.md` current: what is done, test counts (pass/fail), what is HELD, what is next, and an END-TO-END
   section saying whether the whole flow runs.
6. At the end, write `img/INTEGRATION_PACKET.md`: which files go to which package, the test list, the decisions list, the Master
   corrections and what is still HELD. Then mark STATUS as READY_FOR_INTEGRATION.

## 4. Hard limits

- Write only in this branch, only under `img/`. No push to another branch, no pull request, no merge.
- The one-writer rule of CORE 10 (CLAUDE-B02-LEAD-01 is the sole writer) covers the canonical branch and its slice branches. In this
  branch the IMG Lead is the only writer, and only under `img/`. Where a CORE 10 skill or document says otherwise, this README wins
  for this branch.
- Do not use Google Drive, Supabase, Cloudflare or any other connector; every source you need is in `img/sources/`.
- Do not change `migrations/`, `governance/`, `tools/`, `tests/`, `src/`, `web/`, `deploy/` or `.github/` yourself. The only way
  these paths change here is by merging the canonical branch `ccr-8b686ba2-vitt45` into this branch, one direction only, and only at a
  commit whose exact-head CI run succeeded. Start by doing that once, so the base includes all merged B02 slices; repeat it when you
  need a newer base. Never merge this branch into any other branch.
- The branch name `img/codex-workspace` is an old name for the first commit of this branch. Do not use it.
- No GitHub workflow, no schedule.
- Synthetic data only. No real IMG data, no real names or phone numbers, no passwords, keys or tokens.
- No Supabase, Cloudflare, hosted environment, production, paid service or outside connection.
- Do not write "pass" without running the test, or "done" without finishing.

## 5. Sources (`img/sources/`, hashes in `SHA256SUMS`)

| File | What it is | SHA-256 (pin) |
|---|---|---|
| `r02/CORE10_CONTROLLED_BUILD_MASTER_HANDOVER_R02.zip` | The complete Master R02 (nested archives inside) | a5fc3760… |
| `execution_pack/CORE10_BUILD_EXECUTION_PACK_R02.zip` | Build execution pack (packages, DAG, workflows) | 585d500c… |
| `execution_pack/01_TABLE_DESIGN_CANDIDATE.json` | 483 table designs | cae3bc34… |
| `execution_pack/02_COMMAND_DESIGN_CANDIDATE.json` | 310 command designs | e2870d32… |
| `drive_snapshots/*_snapshot_2026-12-06.md` | Decision Book, Owner rules R01–R25 and Blueprint as of 2026-12-06 | see SHA256SUMS |

Decisions made after 2026-12-06 are recorded verbatim in `governance/B02.json` in this branch (for example
`foundation_closure_register` and `downstream_admission_preconditions`).

## 6. Integration (later, not your task)

When STATUS says READY_FOR_INTEGRATION, the Claude analyst runs the tests here and checks them. The CORE 10 Lead then brings the
work into the canonical branch with migration numbers, review and CI. MC04 adopts the Master corrections. Nothing from this branch is
merged directly.
