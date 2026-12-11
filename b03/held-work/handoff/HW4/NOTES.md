# HW4 handoff: TR-A of the MC04 final ruling (TR-01 manifest supplement, TR-02 formula_version_ref registration)

- Branch: `b03/held-work`. Base: canonical `565850d` + HW3 (067) + the HW3 patches.
- Builder: the B03 held-work thread, not the Lead.
- Provisional: the number 068 and the slice name HW4. The Lead renumbers at integration.
- Ruling: `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (record MC04-FINAL-B03EXIT-B04-20261211, Drive `1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI`), s3 E-1, E-3, E-4, E-5, E-6, and "TR-01-08 disposition" (TR-A). Standing rule CR-OWNER-SYNTHETIC-COMPLETE-20261211.

## What ships on the branch (non-shared files, committed)

| File | What it is |
|---|---|
| `migrations/068_b03_hw4_tr_a_registration.sql` | TR-01 supplement `MC04-TR-MANIFEST-SYN-20261211-r1` (the ruling's six values, provenance `MC04_CORRECTION`, own schema id / digest / ancestry); r1 adapter `pol.tracking_coverage_outcome_r1` (ingress + native wrapper around the unchanged 066 evaluator); output-schema pin; exact pack binding validator; synthetic-only C/299 RULE_DEFINITION pair `mc04.rule-definition-pair.synthetic.r1` under successor key `RegisterRuleDefinitionEvidence`; `formula_version_ref` admitted at the single admission point. |
| `tests/b03-hw4-postgres.mjs` | Suite, receipt key `b03_hw4_postgres`: HW4-00..07, `tr02_definition`, `setup_mode`, `setup_route`. |
| `tests/b03-hw3-postgres.mjs` | Updated for the 068 state (cases marked `[068]`); the rehearsal now runs on the real manifest with a SYNTHETIC profile / pack binding. |
| `b03/held-work/reports/evidence/HW4_FULL_RUN.json` | Full `tests/postgres.py` receipt summary with HW4 applied. |

## Ruling choices applied

- **E-1**: the six values are the ruling's, typed JSON, `MC04_CORRECTION` (never presented as original G03 bytes). The 17-field 066 provenance, formula key and digest, and CP0023 G03_39 are unchanged. `supported_profile_pack_versions` default `[]` = refuse; the registration binds the actual ids of an immutable registered SYNTHETIC profile and pack. Limits are the ruling's conservative SYNTHETIC defaults under the reviewed hard ceilings; LIMIT_EXCEEDED is a wrapper reason, no result, no write.
- **E-3**: the archived byte-identical pair is not available to this thread, so this is the separately versioned synthetic-only pair schema (not labelled "recovered"). The 0.24r receipt/hash wire is kept. K-1 `RegisterEvidenceArtifact` stays HELD (K-1 rows are immutable); the authority is minted under the narrow successor key `RegisterRuleDefinitionEvidence` (K-1 SUPPORTED, K-5 MANDATORY). Every other pair keeps its exact 058 hold.
- **E-4 / R1**: the POL review is cast by two separately authenticated synthetic role-holders and recorded **SYNTHETIC_ACCEPTANCE, labelled NOT QUALIFIED / NOT OPERATIONAL**. The real qualified reviewer is **REAL-ONLY, HELD at OA-R1**. Independent non-author engineering review is still required (the Lead's review); it is not simulated.
- **E-5**: all 13 evaluator choices; HW4-02/03 test 1-6, 8-12 on the r1 adapter (7 and 13 through the strict schema and the HW6 chain).
- **E-6**: `pol.tracking_model_source()` pinned (zero-arg, IMMUTABLE, INVOKER, definer-only EXECUTE, search_path pg_catalog, body md5 + SHA-256) in HW4-07.

## Shared-file patches in this folder (apply in this order, after the HW3 patches)

| Patch | Why |
|---|---|
| `governance-k3.patch` | K-3: `migrations["068"]="HW4"`; `may_replace.HW4` (5 functions); handover HW2 -> HW4 for `pol.typed_definition_admission` (the only one listed by two slices; the other four are listed by HW4 alone) |
| `tests-postgres.patch` | adds the `hw4` suite after `hw3` |
| `b02-gates.patch` | `B03_SUITES` + `B03_CASES["hw4"]` |
| `ci-allowlist.patch` | `.github/workflows/b01.yml` allow-list: 068 and the HW4 suite |
| `b02-fixture.patch` | `tests/fixtures/b02_receipt_valid.json`: 068 in `checked_migrations` / `changed`, the `b03_hw4_*` keys (text insert, original layout kept) |
| `b03-s1.patch` | S1-11: the RULE_DEFINITION pair is now native (synthetic only): an incomplete request is `23514 evidence_artifact_request_invalid`, nothing written; the other pairs keep 55000 |
| `b03-hw1.patch` | HW1: C/299 RULE_DEFINITION refusal is now 23514 (incomplete request); the capability pair keeps the 058 hold |
| `b03-hw2.patch` | HW2-06: `formula_version_ref` admitted (null), manifest COMPLETE, C/278 without a grant 42501, nothing written |

The configuration-engine suite needed no HW4 change.

## Still HELD / not in HW4

- `formula_ref` (METRIC_COVERAGE) -> HW5 (TR-B). C/78, C/300 and the C/8 admission -> HW6 (TR-C). TR-07 (B04 INV T207) and TR-08 (CI, review) are outside this thread.
- REAL-ONLY: OA-R1 (qualified stock / food-safety / accounting reviewer), OA-R5 (real business data), OA-R7 (legal values). Nothing here claims them.
