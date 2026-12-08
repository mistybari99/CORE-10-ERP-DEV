# B03 pre-build status

State: IN_PROGRESS (B03 not admitted; isolated pre-build on `b03/workspace`). Updated 2026-12-08, after the MC04 ruling of 16:08.

Evidence words: PASS means the named suite was run here, on a throwaway local PostgreSQL 17.12 with synthetic data, and exited 0.
Nothing here is hosted, admitted or integrated.

MC04 ruling 2026-12-08 16:08 (top precedence): R-06, C029, A5, C1 and IMG applied (D-44..D-47). 059 and 061 (pushed, provisional, never
integrated) were revised; every B03 suite and the full suite were re-run on the revised files. Q-3 is answered; Q-1 and Q-2 stay OPEN.

| Step / slice | Built | Tests | HELD | Next |
|---|---|---|---|---|
| Sync | `9082e35` merged as `a6fd204` | n/a | — | — |
| Step 0 | READINESS_CHECK.md, MC04_QUESTIONS.md, DECISIONS.md, design/registry.json, design/forward_edges.json | NOT_RUN (documents) | E-1 (Q-1), E-2 + UNIT genesis (Q-2); Q-3 answered (C029) | send Q-1 / Q-2 |
| S0 | readiness suite (S0-01..S0-07: B02 base, E-1 / E-2 still open, registry, DB = registry, A5 four columns, C1 86 forward edges) | `b03-s0` PASS (057–062 and 057–063); S0-07 run red against the pushed 059 (FE-081, FE-087) | — | READY_FOR_INTEGRATION |
| S1 (057) | T/273, T/412, T/457 held; C/301 OpenEvidenceIntent; C/299 K-1 HELD | `b03-s1` PASS; full suite PASS | effect kinds (15 effect_binding targets HELD, C1); OPENING_* intents (E-1); RULE_DEFINITION intents without a producer (E-2); every evidence pair (E-1) | READY_FOR_INTEGRATION |
| S1R (058) | T/363–T/366 (zero rows); C/190 read (UNKNOWN only); C/74 private job | `b03-s1r` PASS; full suite PASS | C/192, C/75 (E-2); RPT_SOURCE_MANIFEST pair (E-1); NOT_RUN: real-row freshness cases | READY_FOR_INTEGRATION |
| S2 (059, revised) | parties, roles, attribute versions; contact table without producer; no consent table (FE-081); R-06 setting OD-R06 | `b03-s2` PASS (P-01..P-12); full suite PASS | RegisterPartyContact (FE-081, CONTACT_CONSENT_HELD / CONSENT_REF_HELD); RecordConsent; registration_ref (R-06, ABSENT_UNVERIFIED); attribute_values, contact_ref, alias; changed attribute branch; NOT_RUN: accepted publication with a real 052 review | READY_FOR_INTEGRATION |
| S3a (060) | T/248 unit under the synthetic marker; private publisher | `b03-s3a` PASS; full suite PASS | unit genesis outside the marker (Q-2); 055 units hold kept | READY_FOR_INTEGRATION |
| S3b (061, text revised) | item, variant (no producer), conversion, barcode, retirement (no producer) | `b03-s3b` PASS; full suite PASS | tracking-dependent item writes (C029, TR-01..TR-08); variant/pack (C032); scheme branch (Q-2); retirement (E-1) | READY_FOR_INTEGRATION |
| S4 (062) | T/280 forms (synthetic marker), T/274 dedup case, T/279, T/278 (no producer); C/81 Capture, C/83 Resolve; C/84 K-1 HELD; C/82 not routed | `b03-s4` PASS; full suite PASS | PublishFormVersion (C049 print template); evidence ids (E-1); REFERENCE and sensitive values; offline replay (OD-A6 OFF) | READY_FOR_INTEGRATION |
| S5 (063) | T/244, T/240, T/478, T/239, T/479 (no producer); StageOpening, ApproveOpening, RegisterIdentityCrosswalk K-1 HELD | `b03-s5` PASS (red first without 063); full suite PASS | StageOpening (E-1, Q-1); ApproveOpening (B04); crosswalk and legacy manifest (held 0.26r); HR / ASSET targets (B06) | READY_FOR_INTEGRATION |

Full suite (`python3 tests/postgres.py`):
- migrations 057–063 (059 and 061 revised for the ruling) with the S0–S5 shared-file patches applied locally: EXIT 0; all eight B03 suites
  `pass`; receipt FK total 0/679; `function_ownership.changed` empty for 057–063; `tools/b02_gates.validate` on its receipt: OK;
  `python3 -m unittest tests.test_b02_gates`: OK (132). Migration sha256 checked unchanged after the run.
- Earlier evidence (superseded by the line above, because 059 changed): 057–061 EXIT 0 before the ruling.

Foreign keys (`fk_unvalidated_over_total`): 0/584 at 056; 593, 605, 619, 621, 639, 654, 679 after 057..063 (059 lost the consent FKs).

Shared files changed only locally, delivered as patches under `b03/handoff/<slice>/` (D-13, D-26): `tests/postgres.py`,
`governance/B02.json` (K-3), `tools/b02_gates.py` (FK total), `tests/fixtures/b02_receipt_valid.json`, B02 suites (registry pins, H09).
