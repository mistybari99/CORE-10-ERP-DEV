# S5 handoff (migration 064, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/064_b03_opening_import_crosswalk.sql`: T/244 `mdm.opening_batch`, T/240 `mdm.import_row` (typed_facts checked, D-43),
  T/478 `mdm.legacy_identity_source_manifest`, T/239 `mdm.identity_crosswalk` (verified-mapping unique key), T/479
  `mdm.identity_crosswalk_typed_target` (one target matching the kind, bound to the parent canonical_ref by a composite FK, D-41; HR /
  ASSET excluded until B06, D-40). No producer for any of them (D-42). C/21 StageOpening, C/22 ApproveOpening (MONETARY), C/188
  RegisterIdentityCrosswalk: K-1 HELD, validated then refused before authority; no K-5 row.
- `tests/b03-s5-postgres.mjs` (O5-01..O5-08), written first and run red without 064.

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s5-postgres.mjs` PASS on its own database (O5-01..O5-08).
- Full suite: `python3 tests/postgres.py` EXIT 0 with migrations 058–064 and the S0–S5 shared-file patches applied locally (all eight B03 suites `pass`; FK total 0/679); `tools/b02_gates.validate` on its receipt OK; `python3 -m unittest tests.test_b02_gates` OK (132).
- K-3: 064 replaces no function created before it (`function_ownership.changed["064_b03_opening_import_crosswalk.sql"] == []`).
- Foreign keys: +25 (pin `fk_unvalidated_over_total` becomes `0/679`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "064": "S5")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)

## HELD (refused before any write, with re-entry in the refusal text)
- StageOpening (C/21): 55000 `OPENING_EVIDENCE_PAIR_NOT_ADMITTED` (artifact_id NOT NULL, no opening evidence pair; E-1, Q-1; C007/COV
  mapping, C008 review intent; OD-A3 INDEPENDENT_REVIEWER_REQUIRED).
- ApproveOpening (C/22): 55000 `OPENING_POSTING_HELD` (B04 posting; C035, C006); no T273 slot (bundle K-7 negative test).
- RegisterIdentityCrosswalk (C/188): 55000 `CROSSWALK_HELD` (held 0.26r). PrepareLegacyIdentitySourceManifest: held 0.26r, no route.
- T/479 HR / ASSET targets: B06 plus an additive reviewed enum migration (F-S5-1).

## NOT_RUN
- Accepted staging, import validation / quarantine, approval and crosswalk writes: every S5 writer is held; re-entry as above.

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- 064 text only: StageOpening re-entry (OPENING_IMPORT pair in design only; B03 admission + RD-082, then the exact StageOpening successor, VALIDATED or QUARANTINED, no economic effect); legacy manifest re-entry S5 or later.
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- Canonical `8622825` merged one way as `e1f443a`; it adds `057_single_site_writer.sql`. This slice's migration moved from 063 to 064
  (file name, suite, registry, K-3 map and handoff patches); no SQL logic changed. Numbers stay provisional; the Lead assigns the final ones.
- C017: this slice creates no site and no scope; it only reads them. S0-08 proves no B03 function inserts `org.site` or `iam.scope_registry`.
- Evidence: slice suite PASS on its own database (chain 001–064), then the full suite EXIT 0 on `e1f443a` (nine B03 suites pass,
  site_writer pass, FK 0/679, function_ownership.changed empty for 058–064, b02_gates.validate OK, unittest OK 132). The handoff patches,
  applied in slice order on `e1f443a`, reproduce the local shared files exactly. State unchanged.
