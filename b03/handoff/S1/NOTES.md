# S1 handoff (migration 057, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/057_b03_effect_core_and_evidence_intent.sql`: T/273 `ops.committed_effect_slot`, T/412 `ops.effect_binding` (15 typed target
  columns, no FK, F-S1-1), T/457 `ops.configuration_consumption_effect`: FORCE RLS, append-only, every insert refused (no effect kind
  admitted, D-04). C/301 OpenEvidenceIntent (native, the two B02 kinds; RECORDED no-effect receipt; K-5 OPTIONAL). C/299
  RegisterEvidenceArtifact K-1 HELD (D-14). AP05-D1: no UPDATE/DELETE/TRUNCATE for the runtime roles (D-17).
- `tests/b03-s1-postgres.mjs` (S1-01..S1-14), `tests/lib-b03.mjs` (shared suite helpers).

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s1-postgres.mjs` PASS on its own database (migrations through 057).
- Full suite: `python3 tests/postgres.py` EXIT 0 on the b03/workspace working copy with migrations 057–063 (059 and 061 as revised for the
  MC04 ruling of 2026-12-08 16:08) and the shared-file patches of S0–S5 applied locally (migration sha256 checked unchanged after the run;
  `b03_prebuild_postgres` = all eight B03 suites `pass`). The same run's receipt passes `tools/b02_gates.validate` (with these patches), and
  `python3 -m unittest tests.test_b02_gates` is OK (132 tests).
- K-3: 057 replaces no function created before it (`function_ownership.changed["057_b03_effect_core_and_evidence_intent.sql"] == []`).
- Foreign keys: +9 (pin `fk_unvalidated_over_total` becomes `0/593`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- (first apply `b03/handoff/S0/tests-postgres.patch`, the generic B03 block in tests/postgres.py)
- `governance-k3.patch` (K-3 map: "057": "S1")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)
- `b02-suite-pins.patch` (D-26: B02 registry-row pins narrowed to handler_migration < 057)

## HELD (refused before any write, with re-entry in the refusal text)
- OpenEvidenceIntent: `OPENING_*` kinds (E-1, Q-1 b); RULE_DEFINITION intents for families with no C/278 producer (E-2, Q-2) — 55000 before authority.
- RegisterEvidenceArtifact: every pair 55000 `EVIDENCE_PAIR_NOT_ADMITTED` (E-1, Q-1).
- Every effect kind: 55000 `EFFECT_KIND_NOT_ADMITTED` (no B03 effect; B04 owns posting).

## NOT_RUN
- None for this slice.

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.
