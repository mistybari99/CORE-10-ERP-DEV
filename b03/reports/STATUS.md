# B03 pre-build status

State: IN_PROGRESS (B03 not admitted; isolated pre-build on `b03/workspace`). Updated 2026-12-09, after the one-way sync of canonical `8622825` (PR #39, C017) and the renumbering of the B03 migrations to 058–064 (D-54, D-55; numbers still provisional, the Lead assigns the final ones).

Evidence words: PASS means the named suite was run here, on a throwaway local PostgreSQL 17.12 with synthetic data, and exited 0.
Nothing here is hosted, admitted or integrated.

MC04 ruling 2026-12-08 19:53 (top precedence; design ruling only, nothing admitted, no hold lifted): Q-1 and Q-2 ACCEPT-MODIFIED
(D-48..D-53). Candidate code for what it accepts is under `b03/candidate/` (not a migration), proved by `b03-e1c` in its own armed throwaway
database and refused 55000 before any write anywhere else. Every Q-1 / Q-2 refusal in 058–064 carries the ruling's re-entry; C/83 no longer
resolves DISTINCT_OCCURRENCE without evidence (D-52). E-2: all five families stay HELD (no certified schema bodies here; D-53,
`b03/design/e_reentry.json`). MC04 ruling 16:08: R-06, C029, A5, C1, IMG applied (D-44..D-47). No MC04 question is open.

| Step / slice | Built | Tests | HELD | Next |
|---|---|---|---|---|
| Sync | `9082e35` merged as `a6fd204`; canonical `85d5005` (PR #34 merge, tree `0366943`, CI 48049831733) merged one way as `4d12200`; canonical `8622825` (PR #39 merge, tree = `7e797d9`, CI 48161497454; adds 057 C017 single site writer) merged one way as `e1f443a` (no B03 file touched) | B03 migrations renumbered 057–063 → 058–064 (D-54); handoff patches regenerated; applied in order on `e1f443a` they reproduce all seven local shared files exactly | — | — |
| Step 0 | READINESS_CHECK.md, MC04_QUESTIONS.md, DECISIONS.md, design/registry.json, design/forward_edges.json | NOT_RUN (documents) | E-2 families and every E-1 pair until admission (Q-1, Q-2, Q-3 all answered) | B03 admission packet (with RD-082 and B03-REENTRY-E2) |
| S0 | readiness suite (S0-01..S0-08: B02 base with 057 last, E-1 / E-2 still open, registry, DB = registry, A5 four columns, C1 86 forward edges, C017 single site writer and no B03 site/scope writer) | `b03-s0` PASS (058–063 and 058–064); S0-07 run red against the pushed 060 (FE-081, FE-087) | — | READY_FOR_INTEGRATION |
| S1 (058) | T/273, T/412, T/457 held; C/301 OpenEvidenceIntent; C/299 K-1 HELD | `b03-s1` PASS; full suite PASS | effect kinds (15 effect_binding targets HELD, C1); OPENING_* intents (E-1); RULE_DEFINITION intents without a producer (E-2); every evidence pair (E-1) | READY_FOR_INTEGRATION |
| S1R (059) | T/363–T/366 (zero rows); C/190 read (UNKNOWN only); C/74 private job | `b03-s1r` PASS; full suite PASS | C/192, C/75 (E-2); RPT_SOURCE_MANIFEST pair (E-1); NOT_RUN: real-row freshness cases | READY_FOR_INTEGRATION |
| S2 (060, revised) | parties, roles, attribute versions; contact table without producer; no consent table (FE-081); R-06 setting OD-R06 | `b03-s2` PASS (P-01..P-12); full suite PASS | RegisterPartyContact (FE-081, CONTACT_CONSENT_HELD / CONSENT_REF_HELD); RecordConsent; registration_ref (R-06, ABSENT_UNVERIFIED); attribute_values, contact_ref, alias; changed attribute branch; NOT_RUN: accepted publication with a real 052 review | READY_FOR_INTEGRATION |
| S3a (061) | T/248 unit under the synthetic marker; private publisher | `b03-s3a` PASS; full suite PASS | unit genesis outside the marker (Q-2); 055 units hold kept | READY_FOR_INTEGRATION |
| S3b (062, text revised) | item, variant (no producer), conversion, barcode, retirement (no producer) | `b03-s3b` PASS; full suite PASS | tracking-dependent item writes (C029, TR-01..TR-08); variant/pack (C032); scheme branch (Q-2); retirement (E-1) | READY_FOR_INTEGRATION |
| S4 (063) | T/280 forms (synthetic marker), T/274 dedup case, T/279, T/278 (no producer); C/81 Capture, C/83 Resolve; C/84 K-1 HELD; C/82 not routed | `b03-s4` PASS; full suite PASS | PublishFormVersion (C049 print template); evidence ids (re-entry S4); DISTINCT_OCCURRENCE without evidence (D-52); REFERENCE and sensitive values; offline replay (OD-A6 OFF) | READY_FOR_INTEGRATION |
| S5 (064) | T/244, T/240, T/478, T/239, T/479 (no producer); StageOpening, ApproveOpening, RegisterIdentityCrosswalk K-1 HELD | `b03-s5` PASS (red first without 064); full suite PASS | StageOpening (E-1, Q-1); ApproveOpening (B04); crosswalk and legacy manifest (held 0.26r); HR / ASSET targets (B06) | READY_FOR_INTEGRATION |

| E-1 candidate (no migration) | `b03/candidate/e1_evidence_pairs.sql`: OPENING_IMPORT intent kind + digest, the two pairs, typed columns, forward-only witness, binder for the new revisions, two private writers; `b03/design/e_reentry.json` | `b03-e1c` PASS (C-01..C-07), red first without the candidate | consent writer (FE-081, B05); retirement (S3b), occurrence/dedup (S4), legacy manifest (S5+); RegisterEvidenceArtifact K-1; every write until B03 admission + RD-082 | CANDIDATE (not for integration until admitted) |
Full suite (`python3 tests/postgres.py`), 2026-12-09, on `e1f443a` + the renumbered B03 working files (058–064) + the S0–S5 shared-file
patches applied locally: EXIT 0; all nine B03 suites `pass` (S0, S1, S1R, S2, S3a, S3b, S4, S5, E1C); `site_writer_postgres` (canonical C017) passes
with B03 applied: `org.site` and SITE-scope writers = `api._create_native_site` only, callers `api.create_site`, `api.provision_business_hierarchy`;
receipt FK total 0/679; `function_ownership.checked_migrations` ends 057, 058..064 and `changed` is empty for 058–064, no violations;
`tools/b02_gates.validate` on its receipt: OK; `python3 -m unittest tests.test_b02_gates`: OK (132). The sha256 of 058–064, the candidate,
the B03 suites and the registry was checked unchanged after the run. Each slice suite was also run on its own database first (all PASS).
Earlier full runs (on `4d12200` with 057–063) are superseded.

Previous evidence (superseded): Full suite (`python3 tests/postgres.py`), after the 19:53 revision, on `4d12200` + the B03 working files + the S0–S5 shared-file patches
applied locally: EXIT 0; all nine B03 suites `pass` (S0, S1, S1R, S2, S3a, S3b, S4, S5 and the candidate E1C); receipt FK total 0/679;
`function_ownership.changed` empty for 058–064; `tools/b02_gates.validate` on its receipt: OK; `python3 -m unittest tests.test_b02_gates`: OK
(132). The sha256 of 058–064, the candidate, the B03 suites and the registry was checked unchanged after the run. Each slice suite was also
run on its own database first (all PASS; `b03-e1c` red first without the candidate). Earlier runs (before 19:53) are superseded.

Foreign keys (`fk_unvalidated_over_total`): 0/584 at 056 and at 057 (C017 adds no FK); 593, 605, 619, 621, 639, 654, 679 after 058..064 (060 lost the consent FKs).

Shared files changed only locally, delivered as patches under `b03/handoff/<slice>/` (D-13, D-26): `tests/postgres.py`,
`governance/B02.json` (K-3), `tools/b02_gates.py` (FK total), `tests/fixtures/b02_receipt_valid.json`, B02 suites (registry pins, H09).
