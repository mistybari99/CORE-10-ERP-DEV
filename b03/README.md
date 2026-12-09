# CORE 10 ERP — B03 pre-build (isolated)

Branch: `b03/workspace`. Created 2026-12-08 from the canonical branch `ccr-8b686ba2-vitt45` at `2bc1889`. At that commit all eight
B02 slices (A–H) are merged and CI passed.
Writer here: one separate Claude Code session, the B03 pre-build thread. It is not CLAUDE-B02-LEAD-01.
Integration into the canonical branch: only CLAUDE-B02-LEAD-01, and only after B02 exit and the B03 admission gate pass.

## 1. Purpose (Owner instruction, 2026-12-08)

Build B03 now, in isolation, while the Lead finishes B02 exit. When B03 is admitted, the Lead brings the finished slices in with
review, CI and merge instead of building them from scratch. This branch has no connection with the canonical branch until then.

## 2. Owner's standing rule on decisions (verbatim, 2026-12-08)

> কোনো কিছুর তথ্য দিতে পারবো না, সব কিছু দেওয়া আছে। কোনো কিছুর জন্য তো অপশন দিয়ে লক করা যাবে না। সিদ্ধান্ত যখনই লাগবে তখন ওই সিদ্ধান্ত যেটার জন্য থাকবে ওইটাও থাকবে, উল্টোটাও থাকবে। আমি বাস্তব লাইফে যেটা ব্যবহার করবো সেটাই, ঠিক আছে? কোনো ধরনের আমি সিদ্ধান্ত দেবো না, কোনো কিছুর জন্য আর যেন না আটকায়।

What this means here:

- Never ask the Owner for information or decisions.
- Every business choice is a configurable setting with both directions. OD-A1..A6 of B03 are among them: tracking per item group,
  late offline or paper entries, go-live and opening certifier, contact persons and consent, weighed goods, offline actions and
  paper books. No value is invented. Until a value is set, the safest default applies: off, approval required, or UNKNOWN (never zero).
- Mandatory controls never become optional.
- Technical questions: decide them and record them in `b03/DECISIONS.md`. A question that needs an MC04 ruling goes into
  `b03/reports/MC04_QUESTIONS.md` as one batched, final prompt the Owner can copy. Mark the affected part HELD and continue.

## 3. What to build, and from what

Follow these, in this order of precedence:

1. The MC04 Final Readiness Handoff, 2026-12-08 07:43 (Drive 1VchK5QPClKTIQW_efzFB74NsjprF0qh9LZCT_O6arKE).
2. The MC04 rulings of 10:14 (Drive 1rXInFhC9ohs5ET6yeDNuGQ9dK2WuXhzJiLzUVluhKco).
3. The Lead's B03 design-only bundle (Drive 1xf6wLhTW1AvaHXJDmpm-kLNEsvjaTlPmsSQVwjiPOj4). It contains the slice plan S0, S1,
   S1R, S2, S3a, S3b, S4 and S5, the acceptance map for the 16 commands and 3 held contracts, the AP04–AP07 deltas, the admission
   skeleton, and the material items E-1 and E-2.
4. The MC04 readiness Part 1 and Part 2 of 06:45 (Drive 1lN5_qDnUNC1EP0jpyK1Ah2R061nIvvq2ePHbBj40j-U,
   1aKigUi5YKN6dMkKHHZk35Hc6szxXiFRvKAE6dlcB9Os) and the MC04 consolidated report of 07:24
   (Drive 1QxFlYOVzfa9uCb9I6hVx6NlG1yCahCpho3MmeNgcTbg).
5. The Master R02 and its execution pack. These are in branch `img/workspace` under `img/sources/` (R02 sha256 a5fc3760…).
   Read them with git (for example, `git show origin/img/workspace:img/sources/...`) into a scratch folder outside the repo. Do not
   commit them here.
6. The thread contracts K-1..K-7 in `governance/B02.json` (`thread_contracts`). Extend them for B03 as proposals only: a K-3 slice
   map for 058 onward and K-6 key prefixes `b03.*`.

Step 0, before any code: check the Lead's bundle against the 06:45, 07:24 and 07:43 documents and the Master. The bundle says the
07:24 report was not read. Check whether E-1 and E-2 are already settled there. Write the result in `b03/reports/READINESS_CHECK.md`
and the batched MC04 prompt in `b03/reports/MC04_QUESTIONS.md`.

## 4. How to build (the same protocol as the Lead's build threads)

- Each slice gets one migration and one suite: `migrations/058_…sql` onward, in slice order, and `tests/b03-<slice>-postgres.mjs`.
  The numbers are provisional, because 056 is reserved for the Lead's Q-E2 change. The Lead assigns the final numbers.
  (Since the sync of `8622825` on 2026-12-09, 057 is canonical C017 and B03 uses 058–064; D-54.)
- Changes to shared files are delivered as an integration handoff under `b03/handoff/<slice>/` (patch plus notes) and are not
  committed to the shared files themselves. Shared files: `tests/postgres.py`, `tools/b02_gates.py`, `tests/fixtures/*`,
  `governance/*`, `web/locales.json`, `.github/workflows/*`, `docs/*`. You may change them in your local working copy to run the
  full suite.
- Write a failing test first, then the code. Use synthetic data only. Run the full suite (`tests/postgres.py`) and record the results.
- Parts that depend on E-1, E-2 or another open MC04 question stay HELD, as the bundle's "Safe HOLD" says: refused before any write
  and listed with their re-entry.
- Keep `b03/reports/STATUS.md` current with, per slice: built, tests pass/fail, HELD, next. When a slice is ready, its handoff
  says READY_FOR_INTEGRATION.

## 5. Sync

You may merge the canonical branch into this branch, one direction only, and only at a commit whose exact-head CI succeeded. Use it
to pick up 056 and the B02 exit records. Never merge this branch into another branch.

## 6. Hard limits

- Push only to `b03/workspace`. No pull request and no merge into another branch.
- No new GitHub workflow and no schedule.
- Synthetic data only. No real names, phone numbers, passwords, keys or tokens.
- Google Drive is read-only. No Supabase, Cloudflare, hosted environment, production, paid service or other connector.
- Do not write "pass" without running the test, or "done" without finishing.
