# B04 pre-build status

PASS below means the named suite was run here, on a throwaway local PostgreSQL 17 (the pinned image) with synthetic data, and exited
0. Nothing here is admitted, merged or CI-verified.

| Slice | Migration | Suite | Built | Tests | HELD | Next |
|---|---|---|---|---|---|---|
| Step 0 | — | — | README, READINESS_CHECK, SLICE_PLAN, MC04_QUESTIONS, DECISIONS | — | Q-1..Q-4 open | S1 |
| S1 FIN ledger core | 065 (provisional) | tests/b04-s1-postgres.mjs | not started | — | see SLICE_PLAN S1 | failing test first |

## Full suite (`tests/postgres.py`)

- Baseline on `1108f7c` (before any B04 file): running.
