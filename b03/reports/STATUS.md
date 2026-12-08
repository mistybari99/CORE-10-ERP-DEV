# B03 pre-build status

State: IN_PROGRESS (B03 not admitted; isolated pre-build on `b03/workspace`). Updated 2026-12-08.

Evidence words: PASS means the named suite was run here, on a throwaway local PostgreSQL 17.12 with synthetic data, and exited 0.
Nothing here is hosted, admitted or integrated.

| Step / slice | Built | Tests | HELD | Next |
|---|---|---|---|---|
| Sync | `9082e35` merged as `a6fd204` | n/a | — | — |
| Step 0 | READINESS_CHECK.md, MC04_QUESTIONS.md, DECISIONS.md, design/registry.json | NOT_RUN (documents) | E-1 (Q-1), E-2 + UNIT genesis (Q-2), C029 item writer (Q-3) | — |
| S0 | readiness suite, registry, `tests/postgres.py` B03 block (handoff patch) | `b03-s0` PASS (with 057–061, 057–062, 057–063) | — | READY_FOR_INTEGRATION |
| S1 (057) | T/273, T/412, T/457 held; C/301 OpenEvidenceIntent; C/299 K-1 HELD | `b03-s1` PASS; full suite PASS | effect kinds; OPENING_* intents (E-1); RULE_DEFINITION intents without a producer (E-2); every evidence pair (E-1) | READY_FOR_INTEGRATION |
| S1R (058) | T/363–T/366 (zero rows); C/190 read (UNKNOWN only); C/74 private job | `b03-s1r` PASS; full suite PASS | C/192, C/75 (E-2); RPT_SOURCE_MANIFEST pair (E-1); NOT_RUN: real-row freshness cases | READY_FOR_INTEGRATION |
| S2 (059) | parties, roles, contacts, attribute versions; consent table held | `b03-s2` PASS; full suite PASS | attribute_values, contact_ref, alias, consent_ref, RecordConsent, changed attribute branch; NOT_RUN: accepted publication with a real 052 review | READY_FOR_INTEGRATION |
| S3a (060) | T/248 unit under the synthetic marker; private publisher | `b03-s3a` PASS; full suite PASS | unit genesis outside the marker (Q-2); 055 units hold kept | READY_FOR_INTEGRATION |
| S3b (061) | item, variant (no producer), conversion, barcode, retirement (no producer) | `b03-s3b` PASS; full suite PASS | RegisterItem HELD_FOR_ADMISSION (C029, Q-3); variant/pack (C032); scheme branch (Q-2); retirement (E-1) | READY_FOR_INTEGRATION |
| S4 (062) | T/280 forms (synthetic marker), T/274 dedup case, T/279, T/278 (no producer); C/81 Capture, C/83 Resolve; C/49 K-1 HELD; C/33 not routed | `b03-s4` PASS (alone, with 062 and with 063); full suite RUNNING | PublishFormVersion (C049 print template); evidence ids (E-1); REFERENCE and sensitive values; offline replay (OD-A6 OFF) | full suite, then handoff |
| S5 (063) | T/244, T/240, T/478, T/239, T/479 (no producer); StageOpening, ApproveOpening, RegisterIdentityCrosswalk K-1 HELD | `b03-s5` PASS (red first without 063); full suite not yet run | StageOpening (E-1, Q-1); ApproveOpening (B04); crosswalk and legacy manifest (held 0.26r); HR / ASSET targets (B06) | after S4: copy 063, full suite, handoff |

Full suite (`python3 tests/postgres.py`):
- migrations 057–061 with the S0–S3b shared-file patches: EXIT 0; `tools/b02_gates.validate` on its receipt: OK; `python3 -m unittest tests.test_b02_gates`: OK (132).
  The run used the committed migration files (receipt sha256 equal); the S0 suite and the registry were refined while that run was in
  progress, so the S0 suite was re-run alone afterwards on 057–061 and 057–062 (PASS) and runs again in the 057–062 full suite.
- migrations 057–062: RUNNING.

Shared files changed only locally, delivered as patches under `b03/handoff/<slice>/` (D-13, D-26): `tests/postgres.py`,
`governance/B02.json` (K-3), `tools/b02_gates.py` (FK total), `tests/fixtures/b02_receipt_valid.json`, B02 suites (registry pins, H09).
