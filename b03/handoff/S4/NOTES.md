# S4 handoff (migration 063, provisional)

State: READY_FOR_INTEGRATION (B03 not admitted; the Lead takes this slice only after the B02 exit and a B03 admission gate PASS).

## Delivered on b03/workspace
- `migrations/063_b03_paper_capture_dedup_offline.sql`: T/280 `ops.paper_form_version` (bound to the live synthetic isolation marker;
  private producer `api._publish_synthetic_form_version`, D-34), T/274 `ops.dedup_case` (one row per occurrence pair, OPEN v1 → RESOLVED v2
  only, D-36), T/279 and T/278 (no producer; OD-A6 OFF, D-35). C/81 CaptureOccurrence and C/83 ResolveDuplicate (K-5 MANDATORY ×2;
  CAPTURED / RECORDED no-effect receipts), C/84 PublishFormVersion K-1 HELD, C/82 ReplayEnvelope not routed (no K-1 / K-5 row).
- `tests/b03-s4-postgres.mjs` (O-01..O-08); `tests/b03-s0-postgres.mjs` S0-05 checks the T/274 lifecycle and the not-routed action.

## Evidence (local, synthetic, throwaway PostgreSQL 17.12)
- Slice suite: `node tests/b03-s4-postgres.mjs` PASS on its own database (O-01..O-08).
- Full suite: `python3 tests/postgres.py` EXIT 0 with migrations 058–064 and the S0–S5 shared-file patches applied locally (all eight B03 suites `pass`; FK total 0/679); `tools/b02_gates.validate` on its receipt OK; `python3 -m unittest tests.test_b02_gates` OK (132).
- K-3: 063 replaces no function created before it (`function_ownership.changed["063_b03_paper_capture_dedup_offline.sql"] == []`).
- Foreign keys: +15 (pin `fk_unvalidated_over_total` becomes `0/654`).

## Shared-file patches (not committed to the shared files; README §4, D-13)
Apply in slice order, after the previous slice's patches (each patch is generated against the result of the one before it):
- `governance-k3.patch` (K-3 map: "063": "S4")
- `b02-gates-fk-pin.patch` (tools/b02_gates.py tenant suspension FK total)
- `b02-fixture.patch` (tests/fixtures/b02_receipt_valid.json: checked_migrations, changed, FK total)

## HELD (refused before any write, with re-entry in the refusal text)
- PublishFormVersion (C/84): every valid request 55000 `FORM_PRINT_MAPPING_HELD` (print_template_version_id required, no admitted print
  template registry: C049 / AP07); selected branch `FORM_SELECTED_BRANCH_HELD` (E-2, OD-A5 NONE).
- CaptureOccurrence: non-empty `evidence_ids` `CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED` (E-1, Q-1); REFERENCE values `CAPTURE_REFERENCE_NOT_ADMITTED`;
  sensitive values `CAPTURE_SENSITIVE_FACT_HELD` (D-37); forms exist only under the synthetic marker until C049 closes (D-34).
- ResolveDuplicate: evidence-backed decisions `DEDUP_EVIDENCE_PAIR_NOT_ADMITTED` (E-1); `UNRESOLVED` does not resolve (23514).
- ReplayEnvelope (C/82): not routed; T/279 / T/278 inserts `OFFLINE_ACTIONS_OFF` (OD-A6 safe default OFF; C033 / AP02).

## NOT_RUN
- Offline replay cases (stale replay, same hash → same receipt, C196 revoke): not routed in B03 (D-35); re-entry C033 / AP02 proof and the B02 pin handover.

## Not changed
No locale key, no workflow, no schedule, no hosted or paid service. Synthetic data only.

## MC04 ruling 2026-12-08 19:53 (revision on b03/workspace)
- 063: evidence re-entry S4 in the refusal texts, and one behaviour change (D-52): ResolveDuplicate with an empty evidence_ids resolves only SAME_OCCURRENCE proved by the typed identity facts; DISTINCT_OCCURRENCE is HELD 55000 DEDUP_DECISION_NOT_PROVEN, nothing written (`b03-s4` O-06). No FK or K-3 change.
- Base: canonical `85d5005` merged one way (`4d12200`); the shared-file patches were regenerated and, applied in slice order on `4d12200`, reproduce the local shared files exactly. State stays READY_FOR_INTEGRATION.
- Evidence: every slice suite PASS on its own database, then the full suite `python3 tests/postgres.py` EXIT 0 (nine B03 suites pass incl. the E1C candidate; FK total 0/679; function_ownership.changed empty for 058–064; b02_gates.validate OK; unittest OK 132).

## Canonical sync 2026-12-09 (`8622825`, PR #39, C017) and renumbering (D-54, D-55)
- Canonical `8622825` merged one way as `e1f443a`; it adds `057_single_site_writer.sql`. This slice's migration moved from 062 to 063
  (file name, suite, registry, K-3 map and handoff patches); no SQL logic changed. Numbers stay provisional; the Lead assigns the final ones.
- C017: this slice creates no site and no scope; it only reads them. S0-08 proves no B03 function inserts `org.site` or `iam.scope_registry`.
- Evidence: slice suite PASS on its own database (chain 001–064), then the full suite EXIT 0 on `e1f443a` (nine B03 suites pass,
  site_writer pass, FK 0/679, function_ownership.changed empty for 058–064, b02_gates.validate OK, unittest OK 132). The handoff patches,
  applied in slice order on `e1f443a`, reproduce the local shared files exactly. State unchanged.
