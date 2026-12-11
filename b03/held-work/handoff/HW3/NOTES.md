# HW3 handoff: tracking chain prepared behind its holds (TR-01/02 plug point, TR-02 chain wiring, TR-06 commit path)

- Branch: `b03/held-work`.
- Base: canonical `565850d` (065 HW1 and 066 HW2 merged as PR57/PR58).
- Builder: the B03 held-work thread, not the Lead.
- Provisional: the number 067 and the slice name HW3. B04 S1 is planned at 067, so the Lead renumbers this file at integration.
- Instruction: Owner 2026-12-11, standing rule CR-OWNER-SYNTHETIC-COMPLETE-20261211, step 4: "If the ruling is not there yet, prepare the code paths and tests that do not depend on the missing values."
- Ruling status: `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` was **not on Drive** at any check during this work (see `reports/STATUS.md`). The combined ruling 2026-12-11 (incl. s5.3 / s5.4) still binds. **No hold is lifted and no value is invented.**

## What ships on the branch (non-shared files, committed)

| File | What it is |
|---|---|
| `migrations/067_b03_hw3_tracking_chain_prep.sql` | The plug points, the resolver, the TR-02 validator, the TR-02 chain wiring and the TR-06 C/8 commit path. Every write path stays behind one admission point that returns the exact existing hold. |
| `tests/b03-hw3-postgres.mjs` | Suite, receipt key `b03_hw3_postgres`. Product-state cases HW3-01..05. Rehearsal cases HW3-R01..R05. |
| `b03/held-work/reports/evidence/HW3_FULL_RUN.json` | The full `tests/postgres.py` receipt with HW3 applied. |

## The plug points (where the MC04 ruling's values go)

| Plug point | Shipped | What the ruling replaces it with |
|---|---|---|
| `pol.tracking_manifest_supplied()` | `{}` | The six missing manifest values (`model_input_schema`, `output_schema`, `readiness_rules`, `supported_profile_pack_versions`, `constraint_spec`, `runtime_compute_limits`), each `{value, provenance: MC04_SUPPLIED or SYNTHETIC_SETTING, source}` |
| `pol.tracking_mandatory_source(tenant, scope, dimension, at)` | `'UNKNOWN'` | The mandatory posting/custody source (`MANDATORY` / `NOT_MANDATORY`) |
| `pol.tracking_chain_admission(step)` | the exact 055 `PREVIEW_CHAIN_HELD` text for `EnableTracking` | `NULL` (admitted) only when TR-01..TR-05 pass |
| `pol.typed_definition_admission(family)` (066, not replaced by HW3) | `formula_version_ref` HELD `TRACKING_MODEL_MANIFEST_NOT_SOURCE_DEFINED` | `NULL` for `formula_version_ref` once the manifest is COMPLETE and the C/299 pair is recovered |

Each is one forward-migration replacement (K-3 `may_replace`). The resolver refuses a supplied value that would replace a source-defined value or a chain-bound field, and it lets only MC04 (never a synthetic setting) replace a SOURCE_DERIVED reading.

## Shared-file patches in this folder (apply in this order, after 065 and 066)

| Patch | Why |
|---|---|
| `governance-k3.patch` | K-3: `migrations["067"]="HW3"`; `may_replace.HW3` (seven functions); `handover` steps HW1 -> HW3 for `pol.require_native_request` and `pol.require_native_definition` |
| `tests-postgres.patch` | adds the `hw3` suite after `hw2` |
| `b02-gates.patch` | `B03_SUITES` + `B03_CASES["hw3"]` |
| `b02-configuration-engine.patch` | R03: `definer_table_writes` now includes `pol.tracking_version:INSERT` (the native writer's grant). H09: `api.enable_tracking` now has a commit path, so the "no admission" check covers the three remaining stubs, and a new check pins the `enable_tracking` order: chain admission < authority mint < resource admission < key lock |
| `ci-allowlist.patch` | `.github/workflows/b01.yml` allow-list: the 067 migration and the HW3 suite |
| `b02-fixture.patch` | `tests/fixtures/b02_receipt_valid.json` regenerated from the HW3 full-run receipt |

## Rehearsal (synthetic only; proves the code paths, admits nothing)

The suite replaces the plug points inside its own database, runs the chain, restores the shipped functions byte for byte and proves the holds again (HW3-R05).
- Manifest values in the rehearsal are labelled `SYNTHETIC-HW3-REHEARSAL (not an MC04 value)`.
- The two POL reviews are by synthetic role-holders `rev1` / `rev2`, recorded as SYNTHETIC_ACCEPTANCE (CR-OWNER-SYNTHETIC-COMPLETE-20261211, R1 roles).
- C/8: there is no C/300 or C/78 producer, so the suite seeds `sim` rows as the database owner, inside one transaction, with the producer guard disabled and re-enabled. That is a fixture, not a producer.

## Not built (needs values, producers or authority, not code)

- C/78 RunScenario and C/300 CreateImpactPreview producers (055 PREVIEW_CHAIN_HELD unchanged; no Master command creates `sim.scenario` / `sim.assumption_set`).
- TR-03 T/366 source snapshot (059 EVIDENCE_PAIR_NOT_ADMITTED unchanged; the formula_ref / METRIC_COVERAGE schema is absent).
- An `ops.artifact_provenance` kind for preview evidence (none exists; the rehearsal points the preview at the registered definition's artifact).
- The C/299 RULE_DEFINITION pair (K-1 HELD, 058).

## Lessons recorded for the Lead

- **Volatility:** an IMMUTABLE plug point is folded into cached plans of pooled sessions, so a later `CREATE OR REPLACE` is not seen there. All HW3 plug points, the resolver, the validator and the chain admission point are STABLE. `pol.definition_family_source` stays IMMUTABLE (the HW1 suite asserts it), so it holds static pins only and names the resolver.
- **Receipt contract:** `ops.command_receipt.contract_version` cannot contain `@`; HW3 uses `EnableTracking/0.4-semantic-audit-candidate`.
- **Replay:** a replayed C/8 call still mints its authority (`iam.scope_decision` +1), as `define_attribute` does; nothing else changes.

## Tests (local PG17, synthetic only)

See `reports/STATUS.md` for the run table (fail-first, suite green, neighbours, full run, gates).
