# IMG workstream status

State: **READY_FOR_INTEGRATION_R2** (IMG Lead, Claude Code session; 2026-12-08). Integration waits for B09 admission (MC04 option ii).

## Branch and base
- `img/workspace-r2`, from `81905c1`. `img/workspace` is untouched and stays sealed at `81905c1`. No pull request; no merge into any other
  branch (Owner instruction 2026-12-08 19:54, recorded in img/README.md §0).
- One-way merge of canonical `ccr-8b686ba2-vitt45` at `85d5005` (merge `e0d382c`). Before any change, the 13 R1 tests were re-run on this base:
  13/13 (`r2_base_rerun.json`).

## Done (MC04 ruling 2026-12-08 16:08, Part B binding)
- AMEND items MC-IMG-02, 07, 08, 09, 10, 11, 13 (+ Part B3), 15 applied in `img/sql`; ADOPT items 01, 03, 04, 05, 06 (+ exact environment),
  12, 14 kept. Failing tests were written first. Per item: `MC04_NOTE_R2.md`.
- Records: R2 section in every `img/master_corrections/MC-IMG-nn.md`; `img/DECISIONS.md` D-IMG-23..35 and the residual risks after R2;
  `img/INTEGRATION_PACKET.md` R2; companion patches and the migration build script in `img/handoff/`.

## Verification (in the Owner's order; pinned image, PostgreSQL 17.12)
| # | Run | Report | Result |
|---|---|---|---|
| 0 | 13 R1 tests on the new base 001–056 + R1 SQL | `r2_base_rerun.json` | 13 / 13 pass |
| 1 | Fail-first: new suite on 001–056 **without** img | `fail_first.json` | 0 / 16 pass (setup OK: every failure is missing IMG code) |
| 1b | New suite on 001–056 + **R1** SQL | `r2_red_on_r1_sql.json` | 2 / 16 pass (the R2 tests fail on R1 code) |
| 2 | All IMG tests: 001–056 + R2 img/sql | `test_run.json` | **16 / 16 pass** |
| 3 | Full `tests/postgres.py`, 001–057 + five companion patches (local only) | `full_postgres_r2.md`, `full_postgres_r2_receipt.json` | **exit 0**; strict gates `validate` True; `tests.test_b02_gates` 132 OK |
| 3b | npm typecheck, npm test, tests/browser.py | `full_postgres_r2.md` | exit 0 |
| 3c | deploy/release-check.py | `full_postgres_r2.md` | database part identical to canonical; Worker host fails identically on untouched `85d5005` (environment) |
| 3d | tools/scan.py (gitleaks) | `full_postgres_r2.md` | not run: pinned image blocked by the network policy |

## HELD (with re-entry)
- ProposeBridge writer: registry HELD, refuses `55000` before authority. Re-entry: B09 scoped protected RequestAction lifecycle (MC-IMG-07)
  and a versioned release parity manifest (MC-IMG-09), then registry SUPPORTED.
- Required parity set from a versioned release manifest (B09 release-manifest producer).
- REC backup/restore and a protected artifact namespace (B09 `rec.*`; R-IMG-4).
- Rollback PASS verdict (rollback stays CANDIDATE_ONLY evidence).
- OPEN / NOT_RUN parity results (049 admits no evidence for them).
- IMG_BRIDGE activation / IMG GO (07E35R attestation, Owner GO).
- IMG UI and language keys; no general-resolver path for `img.bridge` (MC-IMG-11).
- Any real IMG data (synthetic only).

## Next (at B09, not this workstream)
Rebase on the B09 base, `bash img/handoff/build_migration.sh <NNN>`, `git apply img/handoff/*.patch` (renumber if not 057), re-measure the
counts, run the canonical CI.
