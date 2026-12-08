# S3a handoff (migration 060, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/060_b03_private_unit_genesis.sql`: T/248 `mdm.unit` bound to the live synthetic isolation marker; the only producer is the
  private `api._publish_synthetic_unit` (definer-only, no K-1/K-5 row; D-10, D-28, D-33).
- `tests/b03-s3a-postgres.mjs` (U-01..U-07).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s3a-postgres.mjs` PASS on its own database (migrations through 060).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 057–063 (059 and 061 as revised for the
  MC04 ruling of 2026-12-08 16:08) and the shared-file patches of S0–S5 applied locally (migration sha256 checked unchanged after the run;
  `b03_prebuild_postgres` = all eight B03 suites `pass`). The same run's receipt passes `tools/b02_gates.validate` (with these patches), and
  `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 060 replaces no function created before it (`function_ownership.changed["060_b03_private_unit_genesis.sql"] == []`).
- Foreign keys: +2 (pin `fk_unvalidated_over_total` becomes `0/621`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "060": "S3a")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)

## HELD (refused before any write, with re-entry in the refusal text)
- Unit genesis outside the synthetic marker: 55000 `UNIT_GENESIS_FAMILY_NOT_ADMITTED` (MC04 Q-2).
- The 055 DefineAttribute `units` hold stays (`ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED`; lifting it replaces a 055 function, K-3 handover).

## NOT_RUN
- None for this slice.

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.
