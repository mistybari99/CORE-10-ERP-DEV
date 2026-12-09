# S1R handoff (migration 059, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/059_b03_rpt_read_core.sql`: T/363..T/366 rpt tables with zero rows (producer guards), C/190 ReadScopedProjection
  (K-1 SUPPORTED, K-5 MANDATORY; coverage UNKNOWN `NO_METRIC_DEFINITION`, never zero; writes nothing), C/74 RefreshProjection private
  unscheduled job (D-20, D-21). Additive UNIQUE on `pol.registered_definition (tenant_id, id, family_key)` (D-19).
- `tests/b03-s1r-postgres.mjs` (R-01..R-08).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s1r-postgres.mjs` PASS on its own database (migrations through 059).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 058–064 (060 and 062 as revised for the
  MC04 ruling of 2026-12-08 16:08) and the shared-file patches of S0–S5 applied locally (migration sha256 checked unchanged after the run;
  `b03_prebuild_postgres` = all eight B03 suites `pass`). The same run's receipt passes `tools/b02_gates.validate` (with these patches), and
  `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 059 replaces no function created before it (`function_ownership.changed["059_b03_rpt_read_core.sql"] == []`).
- Foreign keys: +12 (pin `fk_unvalidated_over_total` becomes `0/605`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "059": "S1R")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)

## HELD (refused before any write, with re-entry in the refusal text)
- PublishMetricDefinition (C/192), PublishReport (C/75): not built (E-2, Q-2).
- T/366 source manifest: `RPT_SOURCE_MANIFEST` pair (E-1).

## NOT_RUN
- Contiguous events → CURRENT, gap → LAGGING, same-snapshot drilldown, revoke between pages, stale cursor on real rows: need a formula_ref definition (re-entry Q-2).

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- 059 text only: formula_ref re-entry (AP06-D2, pinned schema/version, admission), C192 / C75 HELD, RPT_SOURCE_MANIFEST a separate RefreshProjection producer.
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- Canonical `8622825` merged one way as `e1f443a`; it adds `057_single_site_writer.sql`. This slice's migration moved from 058 to 059
  (file name, suite, registry, K-3 map and handoff patches); no SQL logic changed. Numbers stay provisional; the Lead assigns the final ones.
- C017: this slice creates no site and no scope; it only reads them. S0-08 proves no B03 function inserts `org.site` or `iam.scope_registry`.
- Evidence: slice suite PASS on its own database (chain 001–064), then the full suite EXIT 0 on `e1f443a` (nine B03 suites pass,
  site_writer pass, FK 0/679, function_ownership.changed empty for 058–064, b02_gates.validate OK, unittest OK 132). The handoff patches,
  applied in slice order on `e1f443a`, reproduce the local shared files exactly. State unchanged.
