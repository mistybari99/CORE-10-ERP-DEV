# IMG workstream status

State: **READY_FOR_INTEGRATION** (IMG Lead, Claude Code session; 2026-12-08)

## Base
- One-way merge of canonical `ccr-8b686ba2-vitt45` at `513348f` (exact-head check run `verify` = success). Its child merge commit
  `2bc1889` has no exact-head CI run, so it was not used. The tree of 513348f equals 2bc1889.

## Done
- Branch `img/workspace` checked out; base merged; sources verified against `img/sources/SHA256SUMS` (all 7 OK).
- `img/inventory.md`: every IMG input in Master R02 (7 tables, 3 commands, CFG-50 dispatches, 09 contract / R130 / OD-08, CP0015-07 IMG-01..04,
  07E35R, PROTECTED_IMG route, lane, screens, gaps). `img/inventory_files.tsv` lists 267 files.
- `img/sql/01_img_tables.sql` and `02_img_writers.sql`: candidate SQL for the 7 Master tables plus `img.protected_setting`. It provides
  - 9 writers, a minimized read and the HELD activation stub;
  - registry rows;
  - FORCE RLS and append-only guards.
- `img/tests/img-postgres.mjs` (suite) and `img/tests/run.py` (harness on the pinned image).
- `img/master_corrections/` MC-IMG-01..15; `img/DECISIONS.md` D-IMG-01..22 and R-IMG-1..5; `img/INTEGRATION_PACKET.md`.

## Test counts (run here, PostgreSQL 17.12, image pinned by tests/postgres.py)
| Run | Report | Result |
|---|---|---|
| Fail-first (migrations 001–055 only, same suite `08bb8c7f…`) | `img/reports/fail_first.json` | 0 pass / 13 fail (expected; setup OK) |
| Full (001–055 + img/sql) | `img/reports/test_run.json` | **13 pass / 0 fail** (124 checks) |
| Regression: 5 existing B02 suites with img/sql applied | `img/reports/REGRESSION.md` | 3 pass unchanged (evidence 214, scoped 238, request-lifecycle 178 outcomes). 2 fail only on registry-count pins: guards work-class list +9; configuration-engine K01 total 39→48. Both pass without img/sql. Companion test updates are listed in INTEGRATION_PACKET §5. |

## HELD
- IMG_BRIDGE activation / IMG GO (no producer; stub returns 55000; bridge state PROPOSED only).
- rec.* rollback kinds and a protected artifact store.
- OPEN/NOT_RUN parity results.
- A rollback artifact verdict.
- Scoped RequestAction.
- Second-reviewer rule for protected settings (Owner choice).
- IMG UI and the `img.bridge` general-resolver family.
- Any real IMG data.

Details: INTEGRATION_PACKET §8.

## Next (CORE 10 Lead, not this workstream)
- Number the migration. Apply the companion test-pin updates (INTEGRATION_PACKET §5). Wire the suite into `tests/postgres.py`.
- Run the canonical CI. MC04 adopts the Master corrections.

## END-TO-END
**Yes, the whole protected flow runs end to end** on the pinned PostgreSQL, through the restricted application role with provider-signed
(synthetic ES256) subject binding. The flow:

1. baseline registration at the exact BUSINESS scope;
2. scope binding, proposed and then certified by another person;
3. three parity cases opened;
4. truthful parity evidence recorded (PASS, FAIL retained, PASS);
5. a ProposeBridge request approved by two independent reviewers;
6. that request adopted into a PROPOSED bridge with the whole parity set;
7. a minimized protected read;
8. revocation, after which everything is HELD again.

Tests IMG-01..IMG-07 cover this flow. IMG-06 proves the B09 exit: no cross-tenant reach and no copy. IMG_BRIDGE activation is **not** part of
the flow: it stays HELD by design (IMG-10).
