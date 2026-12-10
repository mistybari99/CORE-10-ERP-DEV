# B04 pre-build status

PASS below means the named suite was run here, on a throwaway local PostgreSQL 17 (the pinned image) with synthetic data, and exited
0. Nothing here is admitted, merged or CI-verified. "READY" means READY_FOR_INTEGRATION as storage plus HELD commands: no B04 command
writes anything yet, because every one of them waits on an MC04 ruling or a later slice (see each handoff's NOT_RUN and HELD lists).

| Slice | Migration | Suite | Built | Tests | HELD | Next |
|---|---|---|---|---|---|---|
| Step 0 | — | — | README, READINESS_CHECK, SLICE_PLAN, MC04_QUESTIONS, DECISIONS | — | Q-1..Q-4 open | S1 |
| S1 FIN ledger core | 065 (provisional) | tests/b04-s1-postgres.mjs | 6 tables, 2 synthetic publishers, 4 HELD stubs | F-01..F-08 PASS, F-09 NOT_RUN (re-entry named) | PostJournal, ReverseJournal (Q-2), PublishChartOfAccounts (Q-1), PublishFXRate (C/299) | READY; handoff/S1 |
| S2 FIN period close / reopen | 066 (provisional) | tests/b04-s2-postgres.mjs | 2 tables, 2 HELD stubs | P-01..P-05 PASS, P-06 NOT_RUN (re-entry named) | ClosePeriod (reconciliation evidence), ReopenPeriod | READY; handoff/S2 |
| S3 FIN open items | 067 (provisional) | tests/b04-s3-postgres.mjs | 2 tables, 3 HELD stubs | own database: O-01..O-05 PASS, O-06 NOT_RUN | RecognizeReceivable, AllocateOpenItem, ReverseTenderAllocation | full suite next |
| S4..S12 | — | — | not started | — | see SLICE_PLAN | after S3 |

## Full suite (`tests/postgres.py`)

- Baseline on `1108f7c` (before any B04 file): PASS, exit 0, 12m59s.
- With S1 (065 and the S1 handoff patches applied locally): first run FAILED in `tests/b02-profile-activation-postgres.mjs`. Its
  no-ledger census lists `fin` among the ledger schemas "so a later one is counted", and pins the list as empty. The fix is
  `handoff/S1/b02-profile-ledger-schema.patch`, with the same value in the gate pin and the receipt fixture: `ledger_schemas: "fin"`,
  `ledger_rows` still 0. Rerun: PASS, exit 0, 13m02s; `b04_slices_postgres.b04_s1_postgres = pass`; `tools/b02_gates.validate` True;
  `function_ownership.changed` empty for 065; FK total 0/702; `python3 -m unittest tests.test_b02_gates` OK (132).
- With S1+S2 (066 and the S2 patches on top): PASS, exit 0, 13m20s; `b04_s2_postgres = pass`; `validate` True;
  `function_ownership.changed` empty for 065-066; FK total 0/711.
- The shared files (governance, gates, fixture, tests/postgres.py, the B02 suite) are NOT committed on this branch. They are delivered only
  as the patches under `b04/handoff/<slice>/`, so the committed branch alone does not run the B04 suites.
