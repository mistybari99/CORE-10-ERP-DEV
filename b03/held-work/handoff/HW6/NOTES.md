# HW6 handoff: TR-C of the MC04 final ruling (TR-04 C/78 + C/300, TR-05 G03_39 acceptance, TR-06 C/8 commit admitted synthetic only)

- Branch: `b03/held-work`. Base: canonical `565850d` + HW3 (067) + HW4 (068) + HW5 (069) and their patches.
- Builder: the B03 held-work thread, not the Lead.
- Provisional: the number 070 and the slice name HW6. The Lead renumbers at integration.
- Ruling: `CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11` (record MC04-FINAL-B03EXIT-B04-20261211, Drive `1TgG-tGTG9YBu3iPm19cNXgcs4D8UIfuNY_HHmA9pPLI`), TR-04, TR-05, TR-06 (TR-C). Standing rule CR-OWNER-SYNTHETIC-COMPLETE-20261211.

## What ships on the branch (non-shared files, committed)

| File | What it is |
|---|---|
| `migrations/070_b03_hw6_tr_c_preview_commit.sql` | C/78 `api.run_scenario` (sim.scenario / assumption_set / simulation_run from the registered formula_version_ref definition, through the r1 adapter); C/300 `api.create_impact_preview` (sim.impact_preview + a server-derived `IMPACT_PREVIEW_EVIDENCE` / `SERVER_DERIVED` evidence pair on its own receipt wire `mc04.impact-preview.synthetic.r1`, typed subject = the simulation run); `pol.tracking_authority_epoch` (scope-local authority epoch); C/8 `api.enable_tracking` admitted (synthetic only) with three new refusals: preview not COMPLETE (23514 `tracking_preview_not_complete`), authority epoch moved (40001 `tracking_preview_stale`), preview already consumed (23505 `tracking_preview_consumed`, plus a unique index on `pol.tracking_version (tenant_id, preview_id)`); sim.* rows only through the two producers (guard); K-1 rows RunScenario / CreateImpactPreview (070 SUPPORTED NONMONETARY) and K-5 MANDATORY rows. |
| `tests/b03-hw6-postgres.mjs` | Suite, receipt key `b03_hw6_postgres`: HW6-00..06, `setup_mode`, `setup_route`, `setup_definition`. |
| `tests/b03-hw3-postgres.mjs` | Updated for the 070 state (cases marked `[070]`): the admission is open, the shipped C/8 refuses with `TRACKING_SYNTHETIC_ONLY` outside a synthetic context, a PARTIAL preview is refused, a COMPLETE one commits. |
| `b03/held-work/reports/evidence/HW6_FULL_RUN.json` | Full `tests/postgres.py` receipt summary with HW6 applied. |

## Ruling choices applied

- **TR-04**: C/78 and C/300 are native producers; the preview evidence is server-derived (never a C/299 upload) and bound by `ops.bind_evidence_source` to the preview receipt. No sim object is named outside the producers (H09); the run is bound through the typed-subject FK.
- **TR-05**: G03_39 fixtures A / B / C through C/78 give PARTIAL 2/1/1, 1/2 with `native_effects` 0 and the ruling's dispositions (HW6-02).
- **TR-06**: C/8 commits only from a COMPLETE preview whose authority epoch is still current, once per preview (HW6-04); replay returns the same result; concurrency leaves exactly one version and zero business mutations (HW6-05).
- **R1**: the registration's POL review is cast by two synthetic role-holders, recorded **SYNTHETIC_ACCEPTANCE, NOT QUALIFIED / NOT OPERATIONAL**. The real qualified reviewer is **REAL-ONLY, HELD at OA-R1**.

## Shared-file patches in this folder (apply in this order, after the HW5 patches)

| Patch | Why |
|---|---|
| `governance-k3.patch` | K-3: `migrations["070"]="HW6"`; `may_replace.HW6` (6 functions); handovers HW3 -> HW6 for `pol.guard_configuration_insert` and `api.enable_tracking`, HW5 -> HW6 for `ops.bind_evidence_source` and `ops.evidence_result_hash` |
| `tests-postgres.patch` | adds the `hw6` suite after `hw5` |
| `b02-gates.patch` | `B03_SUITES` + `B03_CASES["hw6"]`; `fk_unvalidated_over_total` 0/685 -> **0/686** (070 adds `ops.artifact_typed_subject` -> `sim.simulation_run`); the configuration-engine `sim_inventory` pin adds INSERT (ACL + `c10_definer_insert` policy) on the four sim tables and that FK |
| `ci-allowlist.patch` | `.github/workflows/b01.yml` allow-list: 070 and the HW6 suite |
| `b02-fixture.patch` | `tests/fixtures/b02_receipt_valid.json`: 070 in `checked_migrations` / `changed`, the `b03_hw6_*` keys (text insert, original layout kept); restore records 0/685 -> 0/686; `configuration_engine_postgres.sim_inventory` from the receipt |
| `b02-configuration-engine.patch` | HOLD entries TRACKING_SYNTHETIC / PREVIEW_SYNTHETIC; R03 definer writes include INSERT on the four sim tables; K01 CreateImpactPreview row; H09 preview order check (marker < mint < admission < key lock) and the `api.run_scenario` foreign-ref exception (prosecdef, owned by c10_definer); A01 / E01 expect the synthetic-only holds and the full C/300 shape |
| `b03-hw2.patch` | HW2-07: C/8 without authority 42501, nothing written; C/300 with the legacy `{scope_id}` shape 23514 `impact_preview_request_invalid`, nothing written |

## How it was run

The full `tests/postgres.py` ran in a mirror tree (a copy of this working tree without `.git`) holding exactly the committed files plus these patches, in parallel with the HW5 re-run (each in its own isolated PostgreSQL container). The gates ran afterwards in a throwaway local worktree commit with the patched files; only the gate pins in `tools/b02_gates.py` and the fixture changed after the run; `tests/postgres.py` imports `b02_gates` for the K-3 check but does not use those pins, and it does not read the fixture.

## Residuals (disclosed)

- The authority epoch is scope-local: it counts revisions, grants and revocations at the preview's scope only, not at ancestor scopes.
- Everything runs at the tenant root of the synthetic tenant; a separate BUSINESS_OR_SITE readiness scope is not enforced on its own.
- The consumed-preview refusal is defense in depth: an identical target already hits `effective_from_not_later` first; the unique index holds either way.

## Still HELD / not in HW6

- TR-07 (B04 INV T207): BLOCKED by ordering; B04 INV storage must be admitted first (ruling TR-D).
- TR-08 (exact-head CI, independent non-author review): the Lead's.
- REAL-ONLY: OA-R1 (qualified reviewer), OA-R5 (real business data, real profile / pack catalog), OA-R7 (legal values). C/8 outside a synthetic isolation context stays HELD (`TRACKING_SYNTHETIC_ONLY`, REAL-ONLY R5 / R6).
