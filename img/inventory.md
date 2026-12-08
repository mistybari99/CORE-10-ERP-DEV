# IMG inventory — every IMG-related input (Master R02)

Prepared by the IMG Lead, 2026-12-08. Read-only extraction; the Master is not edited.

## How this was produced

1. `img/sources/SHA256SUMS` verified (7/7 OK).
2. `r02/CORE10_CONTROLLED_BUILD_MASTER_HANDOVER_R02.zip` (sha256 `a5fc3760…7244`) was verified and materialized with its own tool
   (`tools/verify_handover.py --materialize <scratch dir>`): 671 files, `overlay_members 22`, `selected_pins 82`,
   `formal_master_lock HOLD`, `build_go NOT_GRANTED_BY_VERIFIER`, `runtime NOT_RUN`. The materialized view is a derived read-only reference.
3. Every text file was searched for `IMG`, `IMG_BRIDGE`, `img.`, `Islamiya/Islamia`, `ProposeBridge`, `RegisterBaselineEvidence`,
   `RecordParityEvidence`, `PROTECTED_IMG`, `R130`, `OD-08`. **267 files** match. The full machine list (path, match count, sha256 prefix,
   per-term counts) is `img/inventory_files.tsv`. 44 of them are under `history/` (superseded copies; the selected copy governs).
4. `execution_pack/01_TABLE_DESIGN_CANDIDATE.json` and `02_COMMAND_DESIGN_CANDIDATE.json` are byte-identical to
   `master/current/01_…` (`cae3bc34…`) and `master/current/02_…` (`e2870d32…`).
5. Drive snapshots (2026-12-06) and the repository were searched the same way.

Paths below are relative to the materialized Master root (`master/…`) unless they start with `img/`, `migrations/`, `tests/`, `tools/`.

## A. The seven `img.*` tables (B09) — `master/current/01_TABLE_DESIGN_CANDIDATE.json` (`cae3bc34…`)

| # | Table | Selected layer (layer sha256) | Scope | FK targets (all `(tenant_id, …)` composite, RESTRICT) | Key invariant |
|---|---|---|---|---|---|
| 1 | `img.protected_baseline_manifest` | base_tables (`f9662a58…`) | TENANT_SCOPED | sas.tenant | Protected read-only evidence; not permission to copy or mutate legacy data. Unique (tenant, legacy_key, source_sha). |
| 2 | `img.parity_case` | base_tables (`369490a0…`) | TENANT_SCOPED | baseline_manifest, sas.tenant | Exact version and environment; fail blocks route change. Unique (tenant, manifest, test_key). |
| 3 | `img.bridge_proposal` | base_tables (`4a416417…`) | TENANT_SCOPED | baseline_manifest, ops.evidence_artifact (mapping), pol.review_decision (approval_ref), sas.tenant; rollback_ref = registered kind resolver (`rec.backup_manifest`, `rec.restore_plan`, `ops.evidence_artifact`) | Separate Owner GO and parity before future bridge; no live route switch. |
| 4 | `img.protected_scope_binding` | 07E25R (`da44846d…`) | TENANT_PRIVATE | iam.scope_registry, org.business, baseline_manifest, pol.policy_version | Exact protected business and scope, same original manifest; no generic profile/pack grants data. binding_state PROPOSED/CERTIFIED/REVOKED. |
| 5 | `img.bridge_parity_binding` | 07E25R (`86c67da4…`) | TENANT_PRIVATE | bridge_proposal, parity_case, baseline_manifest, ops.command_receipt (test receipt) | Every parity case from same baseline and exact candidate release; include failed/OPEN/NOT_RUN; not eligible until actual proof and separate Owner acceptance. |
| 6 | `img.protected_configuration_receipt` | 07E25R (`0b152496…`) | TENANT_PRIVATE | iam.scope_registry, ops.command_receipt, scope_binding, baseline_manifest, iam.scope_decision (custodian decision) | Never an ordinary configuration receipt; no circular binding requirement for the first baseline. |
| 7 | `img.protected_configuration_source_member` | 07E25R (`afd4448c…`) | TENANT_PRIVATE | receipt, ops.artifact_provenance, and five optional img FKs | Exactly one non-null source-kind FK matching the discriminant; snapshot ref opaque; no fabricated rows. |

Existence of FK targets in this branch (after merge of `513348f`): sas.tenant, iam.scope_registry, ops.command_receipt (001);
ops.evidence_artifact, ops.artifact_provenance, aud.evidence_receipt (011); org.business (012); pol.policy_version (013);
iam.scope_decision (021); pol.review_decision (022). **Absent:** `rec.backup_manifest`, `rec.restore_plan` (other B09 REC tables).

Migration order in the Master (`master/closure/13_MIGRATION_DEPENDENCY_PLAN.csv`, `81616a41…`): components 11 (manifest), 25 (parity_case),
126 (scope_binding), 189 (configuration_receipt), 217 (bridge_proposal), 253 (bridge_parity_binding), 309 (source_member); all PLANNING_ONLY.
Structural FK audit rows: `master/closure/12_FULL_REFERENCE_AUDIT.csv` lines 710–716, 2074–2078 (`31d36997…`).

## B. The three IMG commands — `master/current/02_COMMAND_DESIGN_CANDIDATE.json` (`e2870d32…`)

All: domain IMG, contract `0.4-semantic-audit-candidate`, feature ENG-F39, actor "protected system custodian with separately scoped
permission", envelope TENANT_SCOPE, effects `none`, design_status `AUDIT_CANDIDATE_NOT_BUILT`, anchor decision OD-08.

| Command | Request | Result | pre → result state | Guard (E23R img.bridge) |
|---|---|---|---|---|
| `RegisterBaselineEvidence` | source_ref, source_sha, artifact_hash, legacy_id | manifest_id | read-only protected boundary → BASELINED | register immutable baseline FIRST; bridge proposal need not and cannot exist. Authority: IMG protected owner authority and baseline evidence review HOLD. |
| `RecordParityEvidence` | parity_case_id, test_receipt_id, artifact_hash, result ∈ PASS/FAIL/OPEN/NOT_RUN | parity_case_id | OPEN → RECORDED | resolve preexisting case, exact baseline, test environment, test receipt, measured result, artifact bytes; failed result retained; no route switch. Authority: IMG protected test authority HOLD. |
| `ProposeBridge` | baseline_manifest_id, mapping_artifact_id, rollback_ref, parity_case_ids[] (≤1000, unique) | bridge_id | BASELINED → PROPOSED | exact baseline, immutable mapping, rollback artifact, exact parity evidence of that baseline; proposal only; not its own input. Authority: IMG restricted mapping review HOLD. |

Configuration dispatches: `CFG-50-RegisterBaselineEvidence`, `CFG-50-RecordParityEvidence`, `CFG-50-ProposeBridge`, family `img.bridge`, mode
PROTECTED_MUTATION, route_scope PROTECTED_IMG (`master/configuration/07E36R/02_ALL_217_SELECTED_DISPATCHES.json` records 177–179,
`0bf28d6b…`; also `master/configuration/05_EXACT_DISPATCH_PROVENANCE_AND_ACCEPTANCE.json`, `0e6892b1…`; CP0015
`03_217_DISPATCH_WIRE_SOURCE_ACCEPTANCE.json`).

## C. Authority, policy and acceptance

* `master/configuration/09_PLATFORM_PROFILE_IMG_AUTHORITY_CONTRACT.json` (`0b954b82…`), section `img`: source requirement **R130**
  "LOCKED Original Islamia ERP Preservation / Delayed Integration Acceptance" (Owner directive 2026-11-12; features F39, F40, F49);
  six-step `design_sequence` (custodian → baseline → scope binding → parity → ProposeBridge → later IMG_BRIDGE under separate Owner
  acceptance); restrictions (193 original reports, branding, IDs protected; no generic profile, ordinary grant or dry fixture exposes IMG);
  six negatives (source hash mismatch; unrelated parity or missing rollback; ordinary grant protected read; central preview offered as parity;
  commercial lane enables bridge; owner acceptance absent). Section `seven_lanes`: TransitionActivationLane with `IMG_BRIDGE`; "IMG_BRIDGE
  requires authentic protected review"; route `null` (HELD).
* `07e32r_effective_planning_policy` **OD-08 IMG_SOURCE_AND_PARITY** (same file and `master/closure/07E32R/02_CANONICAL_DECISION_RULES.json`,
  `326eecbc…`): protected namespace only; baseline before parity and bridge; ordinary tenant cannot see protected IMG; missing original
  snapshot blocks bridge; parity failure keeps existing system intact; no synthetic baseline represented as original. Authority BLUEPRINT_ONLY,
  runtime NOT_RUN.
* **CP0015** `master/integration/BLC02F/admitted-for-review/CP0015/07_AUTHORITY_FINANCIAL_IMG_POLICY_BINDINGS.json` (`58900397…`):
  `protected_img` block (same R130/sequence/restrictions), physical tables `img.protected_baseline_manifest`, `img.protected_scope_binding`,
  future acceptance **IMG-01** (baseline before bridge; no proposal prerequisite), **IMG-02** (parity from other manifest rejected; no eligible
  bridge), **IMG-03** (all PASS but owner acceptance absent → no activation), **IMG-04** (normal profile requests protected report → deny raw
  source/field exposure); all FUTURE_BUILD_TEST_NOT_EXECUTED.
* **07E35R** `master/closure/07E35R/03_PROTECTED_ACTIVATION_ATTESTATION.json` (`11122e7d…`): defines `sas.tenant_activation_attestation` for
  CFG-49 ConfigureProviderConnection / PublishChannelPage only (runtime DENY_NO_BUILD). **It contains no IMG_BRIDGE binding** (see MC-IMG-12).
* **PROTECTED_IMG separate GO contexts**: `master/integration/BLC02F/CP0023/09_ACCEPTANCE_CROSSWALK.json` (`14376b2a…`) route
  `PROTECTED_IMG` → packages B08, B09, B11, B12, contract `CP0023/05_GOVERNANCE_AND_ACTIVATION.json` (`706463b2…`), runtime RUNTIME_NOT_RUN;
  that contract's `authority_and_img/OD-08`: "Protected IMG read, writes, identifiers and scope excluded from generic search, data snapshots,
  analysts, support and activation." `master/experience/07E38R/03_SURFACE_PURPOSE_ROUTING.json` rows 108–110: three CONTROL surfaces with
  purpose guard `PROTECTED_IMG_AUTHORITY_AND_SELECTED_SCOPE`. `master/experience/07E38R/05_SETTINGS_PURPOSE_ROUTING.json`,
  `07E39R/03_ALL_SURFACE_NAVIGATION_STATE_BINDINGS.json` carry the same scope.

## D. Package, workflow, lane

* **B09** "Backup, restore, portability and protected boundary" (`master/engineering/04_CURRENT_BUILD_DAG_AND_AUTHORIZATION.json` [9],
  `7577c99d…`): domains REC, IMG; depends on B08; scope "implement only neutral protected boundary controls and synthetic bridge contracts.
  No IMG live connection."; **exit gate** "… protected neutral data isolation, no protected data copying."; recovery "Real IMG parity remains
  separately gated." 13 actions (3 IMG), 20 tables (7 img). Status FUTURE_BUILD_NOT_AUTHORIZED.
* B02 exit gate (same file [2]) and `governance/B02.json:48`: "no implicit IMG inheritance". B10 [10]: "IMG test uses boundary-only fixtures".
  B12 [12]: "explicit hold on live provider/paid/IMG/PaperOps".
* **WF-BACKUP** (`master/engineering/03_ALL_32_WORKFLOW_PACKAGE_CONTRACTS.json` [26], `82ddaf95…`): "Protected IMG remains isolated
  pending its authorized last integration and evidence." Workflow [0] negative: neutral sweets business inherits no protected IMG data,
  reports or branding. Workflow [30] negative: profile setup cannot leak protected IMG source.
* **IMG_BRIDGE lane**: `master/activation/18_ACTIVATION_CONTROL_CONTRACT.json` (`6537c78a…`), `09_SAAS_AND_BUSINESS_EFFECTS.md`
  (`7379b586…`, "Defaults external switches OFF"), `02_READINESS_ACTIVATION_MATRIX.csv` row 11 (`5b3a1eba…`: "Neutral isolation, contract/
  version negotiation, simulated bridge, separate identity … DISABLED_UNTIL_AUTHORIZED"), held registry
  `master/closure/02_UNIFIED_HELD_DESIGN_REGISTRY.json` `platform_route_candidate` (`ff70ae02…`: IMG_BRIDGE carries no adapter_version_id;
  AUTHORIZE/ENABLE require approval_id).
* In this branch: `migrations/020_activation_policy.sql:8` (lane enum includes IMG_BRIDGE), `tests/b02-exit-postgres.mjs` (no lane row in any
  state), `tests/b02-commercial-lifecycle-postgres.mjs` (`IMG_BRIDGE: false`), `tools/b02_gates.py` `_LANES`, `tests/fixtures/b02_receipt_valid.json`.

## E. Other IMG mentions (selected sources)

* Held candidate `PrepareLegacyIdentitySourceManifest@0.26r-held-legacy-manifest` (`02_UNIFIED_HELD_DESIGN_REGISTRY.json` direct_candidates[15]):
  "Protected IMG namespace requires separate original source authorization and parity evidence. No synthetic original membership."
* Setting key `img.bridge` in the prior ResolveEffectiveConfiguration enum (`02_UNIFIED_HELD_DESIGN_REGISTRY.json`
  configuration_controls[0..1]); **not** among the 59 keys implemented by `migrations/055_configuration_engine.sql` (MC-IMG-11).
* Profile/pack applicability rows mentioning IMG: `master/configuration/07_PROFILE_APPLICABILITY_MATRIX.csv`, CP0015
  `04_664_PROFILE_PACK_VERSION_APPLICABILITY.csv` (IMG applicability is protected-route only).
* Feature/test assignments ENG-F39 (`master/engineering/06_FEATURE_LEVEL_TEST_AND_DOD_ASSIGNMENTS.json`,
  `07E36R/01_CURRENT_FEATURE_EVIDENCE_ASSIGNMENTS.json`), release/hold gates `master/engineering/14_RELEASE_AND_HOLD_GATES.csv`, R130 repair
  candidate `master/acceptance/07_R130_PROTECTED_SOURCE_AND_TRACE_REPAIR_CANDIDATE.json`, archived anchors
  `master/acceptance/02_EXACT_ARCHIVED_SOURCE_ANCHORS.json`, source model `master/source/MASTER_OPERATING_SOURCE_MODEL.json`.
* Screens: `master/current/03_SCREEN_DESIGN_CANDIDATE.json` (UI-RegisterBaselineEvidence, UI-ProposeBridge, UI-RecordParityEvidence; DESIGN_ONLY),
  language keys `master/language/05_RESOURCE_KEY_COVERAGE_PLAN.json`. UI is not built here (HELD; see STATUS).
* Drive snapshots 2026-12-06: Decision Book lines 110 and 523 ("Preserve … protected Islamia Misty Ghar operations", "Protect existing
  Islamia Misty Ghar operations and all confidential business data"); Blueprint line 311 ("production/IMG/provider/paid actions remain
  distinct"); Owner instructions R01–R25 line 75 (old ERP/repository is not an active design source).

## F. What is not in the sources (and therefore not invented)

* No real IMG source, Git baseline, data, report list or identity is present anywhere in the sources, and none is created here
  (R130 "No actual Git baseline or repository created now"). All tests use synthetic bytes.
* No producer exists in the Master for: an OPEN `img.parity_case`, `img.protected_scope_binding` rows, the bridge review decision, and the
  IMG_BRIDGE lane transition. How each gap is handled is in `img/master_corrections/` and `img/DECISIONS.md`.
