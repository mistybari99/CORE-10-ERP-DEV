# S3b handoff (migration 062, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/062_b03_item_conversion_barcode.sql`: T/241 `mdm.item`, T/242 `mdm.item_variant` (no producer), T/238 `mdm.conversion`,
  T/237 `mdm.barcode_alias`, T/243 `mdm.master_retirement` (no producer). C/18 RegisterItem, C/19 PublishConversion, C/169 RegisterBarcode
  (K-5 MANDATORY ×3), C/170 RetireMasterIdentity K-1 HELD (D-09, D-11, D-29..D-32).
- `tests/b03-s3b-postgres.mjs` (I-01..I-10).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s3b-postgres.mjs` PASS on its own database (migrations through 062).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 058–064 (060 and 062 as revised for the
  MC04 ruling of 2026-12-08 16:08) and the shared-file patches of S0–S5 applied locally (migration sha256 checked unchanged after the run;
  `b03_prebuild_postgres` = all eight B03 suites `pass`). The same run's receipt passes `tools/b02_gates.validate` (with these patches), and
  `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 062 replaces no function created before it (`function_ownership.changed["062_b03_item_conversion_barcode.sql"] == []`).
- Foreign keys: +18 (pin `fk_unvalidated_over_total` becomes `0/639`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "062": "S3b")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)

## HELD (refused before any write, with re-entry in the refusal text)
- RegisterItem: MC04 C029 ruling (D-47): base writer proceeds; no tracking-dependent item write until TR-01..TR-08; `variant_attributes` (C032), `alias` (T/239, Q-1); tracking resolves UNKNOWN, never inferred.
- RegisterBarcode: selected scheme branch `BARCODE_SCHEME_BRANCH_HELD` (Q-2, OD-A5 NONE); pack branch `BARCODE_PACK_BRANCH_HELD` (C032).
- RetireMasterIdentity: `RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED` (E-1, Q-1). T/242 variant: `VARIANT_BRANCH_HELD` (C032).

## NOT_RUN
- None for this slice.

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- 062 text only: retirement re-entry S3b (native MDM owner, resolver, typed FK, successor, reviewed crosswalk, pair delta); TRADE_SCAN_SCHEME re-entry.
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- Canonical `8622825` merged one way as `e1f443a`; it adds `057_single_site_writer.sql`. This slice's migration moved from 061 to 062
  (file name, suite, registry, K-3 map and handoff patches); no SQL logic changed. Numbers stay provisional; the Lead assigns the final ones.
- C017: this slice creates no site and no scope; it only reads them. S0-08 proves no B03 function inserts `org.site` or `iam.scope_registry`.
- Evidence: slice suite PASS on its own database (chain 001–064), then the full suite EXIT 0 on `e1f443a` (nine B03 suites pass,
  site_writer pass, FK 0/679, function_ownership.changed empty for 058–064, b02_gates.validate OK, unittest OK 132). The handoff patches,
  applied in slice order on `e1f443a`, reproduce the local shared files exactly. State unchanged.
