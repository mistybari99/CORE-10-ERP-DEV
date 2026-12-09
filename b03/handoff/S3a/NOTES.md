# S3a handoff (migration 061, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/061_b03_private_unit_genesis.sql`: T/248 `mdm.unit` bound to the live synthetic isolation marker; the only producer is the
  private `api._publish_synthetic_unit` (definer-only, no K-1/K-5 row; D-10, D-28, D-33).
- `tests/b03-s3a-postgres.mjs` (U-01..U-07).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s3a-postgres.mjs` PASS on its own database (migrations through 061).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 058–064 (060 and 062 as revised for the
  MC04 ruling of 2026-12-08 16:08) and the shared-file patches of S0–S5 applied locally (migration sha256 checked unchanged after the run;
  `b03_prebuild_postgres` = all eight B03 suites `pass`). The same run's receipt passes `tools/b02_gates.validate` (with these patches), and
  `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 061 replaces no function created before it (`function_ownership.changed["061_b03_private_unit_genesis.sql"] == []`).
- Foreign keys: +2 (pin `fk_unvalidated_over_total` becomes `0/621`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "061": "S3a")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)

## HELD (refused before any write, with re-entry in the refusal text)
- Unit genesis outside the synthetic marker: 55000 `UNIT_GENESIS_FAMILY_NOT_ADMITTED` (MC04 Q-2).
- The 055 DefineAttribute `units` hold stays (`ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED`; lifting it replaces a 055 function, K-3 handover).

## NOT_RUN
- None for this slice.

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- 061 text only: UNIT_GENESIS_FAMILY_NOT_ADMITTED names the two proposed private UNIT keys and the C/301 -> C/299 -> POL -> C/278 chain; the header no longer says the marker CHECK is dropped later (Q-2(c): never relaxed).
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- Canonical `8622825` merged one way as `e1f443a`; it adds `057_single_site_writer.sql`. This slice's migration moved from 060 to 061
  (file name, suite, registry, K-3 map and handoff patches); no SQL logic changed. Numbers stay provisional; the Lead assigns the final ones.
- C017: this slice creates no site and no scope; it only reads them. S0-08 proves no B03 function inserts `org.site` or `iam.scope_registry`.
- Evidence: slice suite PASS on its own database (chain 001–064), then the full suite EXIT 0 on `e1f443a` (nine B03 suites pass,
  site_writer pass, FK 0/679, function_ownership.changed empty for 058–064, b02_gates.validate OK, unittest OK 132). The handoff patches,
  applied in slice order on `e1f443a`, reproduce the local shared files exactly. State unchanged.
