# Regression check: existing B02 suites with the IMG candidate SQL applied

Measured 2026-12-08 in the IMG Lead environment (PostgreSQL 17.12, the image pinned by `tests/postgres.py`). Method:
databases created from a template holding migrations 001–055 plus `img/sql/01_img_tables.sql` and `02_img_writers.sql`. Each existing
suite was run unchanged (img/sql at `01` = `390f7743…`, `02` = `ada25bfe…`; the final `01` = `00322c70…` differs only in one header
comment line) with `node tests/<suite> local <socket> <db>`. `tests/` was not modified.

| Suite | Exit | Result |
|---|---|---|
| `tests/b02-evidence-verification-postgres.mjs` | 0 | OK: 214 pinned outcomes |
| `tests/b02-scoped-authority-postgres.mjs` | 0 | OK: 238 pinned outcomes |
| `tests/b02-request-lifecycle-postgres.mjs` | 0 | OK: 178 pinned outcomes |
| `tests/b02-guards-postgres.mjs` | 1 | FAIL only on the pinned `sas.action_work_class` row list: +9 IMG rows (`…:000`), 0 missing |
| `tests/b02-configuration-engine-postgres.mjs` | 1 | 77 tests: P 52 pass / 1 fail (K01: `iam.grantable_action` total pinned 39, now 48), H 11 pass, N 13 not run (by design) |

Control (same suites on migrations 001–055 without img/sql): `b02-guards` exit 0; `b02-configuration-engine` exit 0, P 53 pass / 0 fail,
H 11 pass, N 13 not run (the N class is not run in either database). So the two failures are caused only by the 9 added registry rows.

Both failures are exact-count pins of the global registries, not behaviour. When the Lead numbers the IMG migration, the same
change must update `tests/b02-guards-postgres.mjs` (registry rows) and `tests/b02-configuration-engine-postgres.mjs` K01 (total 48). See
DECISIONS D-IMG-22 and INTEGRATION_PACKET §5. Suites not run here (full `tests/postgres.py`): see INTEGRATION_PACKET §4.

## R2 (branch `img/workspace-r2`, base `85d5005`, 2026-12-08)

The R1 measurement above is history. In R2 the regression check is the **full** `tests/postgres.py` with 057 and the companion patches
(`img/reports/full_postgres_r2.md`): exit 0, all existing receipt sections pass the strict gates. Exactly three suites pin the registry size
and needed companion updates: `b02-guards` (work-class rows +10), `b02-configuration-engine` K01 (39 + 10 = 49) and `b02-capability-method`
`grantable_rows` (39 + 10 = 49; this third pin was not measured in R1). The strict gates also pin the full-chain FK census (0/584 → 0/654).
Every other suite passes unchanged.
